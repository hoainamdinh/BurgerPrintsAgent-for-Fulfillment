import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BurgerPrintsService } from '../burgerprints/burgerprints.service';
import { MemoryService } from '../memory/memory.service';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { WebFetchService } from './web-fetch.service';
import { AgentLogger } from '../logging/agent-logger.service';
import { AgentRuntime } from './agent-runtime.port';
import { AgentChunk, AgentRunInput } from './agent.types';
import { BurgerPrintToolService } from 'src/burgerprints/burgerprints-tool.service';
import { UserKeyService } from '../users/user-key.service';
import { DesignAssetService } from '../design/design-asset.service';

const esmImport = new Function('m', 'return import(m)') as (
  m: string,
) => Promise<any>;
const HIDDEN_TIMELINE_TOOLS = new Set(['check_auth', 'require_seller_key']);

@Injectable()
export class PiAgentCoreRuntime implements AgentRuntime {
  private readonly logger = new Logger(PiAgentCoreRuntime.name);

  constructor(
    private readonly config: ConfigService,
    private readonly burgerprints: BurgerPrintsService,
    private readonly memory: MemoryService,
    private readonly agentLog: AgentLogger,
    private readonly burgerPrintToolService: BurgerPrintToolService,
    private readonly knowledge: KnowledgeService,
    private readonly webFetch: WebFetchService,
    private readonly userKey: UserKeyService,
    private readonly designAssets: DesignAssetService,
  ) {}

  private readonly createdOrders = new Map<string, unknown>();

  private async resolveSellerKey(
    input: AgentRunInput,
  ): Promise<
    { apiKey: string } | { requires: 'login' | 'apikey'; message: string }
  > {
    if (!input.userId) {
      return { requires: 'login', message: 'Please log in to manage orders' };
    }
    const key = await this.userKey.getDecryptedKey(input.userId);
    if (!key) {
      return {
        requires: 'apikey',
        message: 'Please configure your BurgerPrints API key in settings',
      };
    }
    return { apiKey: key };
  }

  private async resolveDesignUrl(
    input: AgentRunInput,
    side: 'front' | 'back',
    assetId?: string,
  ): Promise<string | undefined> {
    if (!input.userId) return undefined;
    if (assetId) {
      const a = await this.designAssets.findById(assetId, input.userId);
      return a?.url;
    }
    const a = await this.designAssets.latestValid(
      input.sessionId,
      input.userId,
      side,
    );
    return a?.url;
  }

  async *run(input: AgentRunInput): AsyncIterable<AgentChunk> {
    const startedAt = Date.now();
    let finalText = '';
    void this.agentLog.turnStart(input.sessionId, {
      message: input.message,
      history_turns: input.history.length,
      custom_prompt: !!(input.systemPrompt && input.systemPrompt.trim()),
    });
    let Agent: any;
    let getModel: any;
    try {
      ({ Agent } = await esmImport('@earendil-works/pi-agent-core'));
      ({ getModel } = await esmImport('@earendil-works/pi-ai'));
    } catch (err) {
      this.logger.error(
        `Failed to load pi-agent-core: ${(err as Error).message}`,
      );
      yield {
        type: 'error',
        code: 'AGENT_RUNTIME_UNAVAILABLE',
        message:
          'pi-agent-core is not installed. Run `npm i @earendil-works/pi-agent-core @earendil-works/pi-ai`.',
      };
      return;
    }

    const provider = this.config.get<string>('llm.provider') as string;
    const modelId =
      (input.model && input.model.trim()) ||
      (this.config.get<string>('llm.model') as string);

    let model: any;
    try {
      const openaiBaseUrl = this.config.get<string>('llm.openaiBaseUrl');
      const geminiBaseUrl = this.config.get<string>('llm.geminiBaseUrl');
      const geminiApiKey = this.config.get<string>('llm.geminiApiKey');

      if (provider === 'gemini') {
        // Gemini via OpenAI-compatible endpoint
        // Set OPENAI_API_KEY env so pi-ai's openai provider picks it up
        if (geminiApiKey) {
          process.env.OPENAI_API_KEY = geminiApiKey;
        }
        model = getModel('openai', 'gpt-4o');
        if (modelId) model.id = modelId;
        model.baseUrl =
          geminiBaseUrl ||
          'https://generativelanguage.googleapis.com/v1beta/openai/';
        model.api = 'openai-completions';
      } else if (provider === 'openai' && openaiBaseUrl) {
        // Proxy/mirror (Gemini, OpenRouter, local) → chat completions only
        model = getModel('openai', 'gpt-4o');
        if (modelId) model.id = modelId;
        model.baseUrl = openaiBaseUrl;
        model.api = 'openai-completions';
      } else if (provider === 'openai') {
        try {
          model = getModel('openai', modelId);
        } catch {
          this.logger.warn(
            `Model "${modelId}" not in pi-ai registry — building from gpt-4o template.`,
          );
          model = getModel('openai', 'gpt-4o');
          model.id = modelId;
        }
      } else {
        try {
          model = getModel(provider, modelId);
        } catch {
          this.logger.warn(
            `Provider "${provider}" model "${modelId}" not in pi-ai registry — building from gpt-4o template.`,
          );
          model = getModel('openai', 'gpt-4o');
          model.id = modelId;
        }
      }

    } catch (err) {
      this.logger.error(`pi Agent init failed: ${(err as Error).message}`);
      yield {
        type: 'error',
        code: 'AGENT_INIT_ERROR',
        message: (err as Error).message,
      };
      return;
    }

    let agent: any;
    try {
      agent = new Agent({
        initialState: {
          systemPrompt: this.buildSystemPrompt(input),
          model,
          tools: this.buildTools(input),
          messages: this.toAgentMessages(input),
        },
      });
    } catch (err) {
      this.logger.error(`pi Agent init failed: ${(err as Error).message}`);
      yield {
        type: 'error',
        code: 'AGENT_INIT_ERROR',
        message: (err as Error).message,
      };
      return;
    }

    const queue: AgentChunk[] = [];
    let wake: (() => void) | null = null;
    let turnDone = false;
    let turnError: { code: string; message: string } | null = null;
    let runToken = 0;
    const push = (c: AgentChunk) => {
      queue.push(c);
      if (wake) {
        wake();
        wake = null;
      }
    };
    const endTurn = (err: { code: string; message: string } | null) => {
      turnError = err;
      turnDone = true;
      if (wake) {
        wake();
        wake = null;
      }
    };

    agent.subscribe((event: any) => {
      switch (event.type) {
        case 'message_update': {
          const e = event.assistantMessageEvent;
          if (e?.type === 'text_delta' && e.delta) {
            finalText += e.delta;
            push({ type: 'token', text: e.delta });
          } else if (e?.type === 'thinking_delta' && e.delta) {
            push({ type: 'thinking', text: e.delta });
          }
          break;
        }
        case 'tool_execution_start':
          if (!HIDDEN_TIMELINE_TOOLS.has(event.toolName))
            push({
              type: 'tool',
              id: event.toolCallId,
              name: event.toolName,
              status: 'running',
            });
          break;
        case 'tool_execution_end': {
          const details = event.result?.details ?? event.result;
          if (!HIDDEN_TIMELINE_TOOLS.has(event.toolName)) {
            const { count, results } = this.extractToolResults(
              event.toolName,
              details,
            );
            push({
              type: 'tool',
              id: event.toolCallId,
              name: event.toolName,
              status: 'done',
              count,
              results,
            });
          }
          const requires = (details as any)?.requires;
          if (requires === 'login' || requires === 'apikey')
            push({
              type: 'action',
              action:
                requires === 'login' ? 'login_required' : 'apikey_required',
              message: (details as any)?.message,
            });
          if (
            (details as any)?.render === 'buttons' &&
            Array.isArray((details as any).buttons)
          )
            push({ type: 'buttons', buttons: (details as any).buttons });
          if ((details as any)?.render === 'upload_card')
            push({
              type: 'upload_card',
              sides: (details as any).sides,
              ref: (details as any).ref,
            });
          break;
        }
        case 'agent_end': {
          const errorMessage = agent.state?.errorMessage;
          void this.agentLog.turnEnd(input.sessionId, {
            reply: finalText,
            finishReason: errorMessage ? 'error' : 'stop',
            error: errorMessage ?? null,
            duration_ms: Date.now() - startedAt,
          });
          endTurn(
            errorMessage
              ? { code: 'AGENT_RUNTIME_ERROR', message: errorMessage }
              : null,
          );
          break;
        }
      }
    });

    const RETRYABLE =
      /\b(429|500|502|503|504)\b|upstream connect|connection timeout|reset before headers|disconnect\/reset|overloaded|temporarily unavailable|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/i;
    const MAX_ATTEMPTS = 3;

    const startRun = (fn: () => Promise<unknown>) => {
      const myToken = runToken;
      fn().catch((err: Error) => {
        if (myToken !== runToken || turnDone) return;
        void this.agentLog.turnEnd(input.sessionId, {
          reply: finalText,
          finishReason: 'error',
          error: err.message,
          duration_ms: Date.now() - startedAt,
        });
        endTurn({ code: 'AGENT_PROMPT_ERROR', message: err.message });
      });
    };

    let emittedText = false;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      turnDone = false;
      turnError = null;
      runToken++;
      if (attempt > 1) {
        try {
          const msgs = (agent.state?.messages ?? []) as Array<{ role: string }>;
          let n = msgs.length;
          while (n > 0 && msgs[n - 1]?.role === 'assistant') n--;
          if (n !== msgs.length) agent.state.messages = msgs.slice(0, n);
        } catch {
          /* best-effort */
        }
      }
      startRun(
        attempt === 1
          ? () => agent.prompt(input.message)
          : () => agent.continue(),
      );

      let turnEnded = false;
      while (!turnEnded) {
        if (queue.length > 0) {
          const chunk = queue.shift() as AgentChunk;
          if (chunk.type === 'token') emittedText = true;
          yield chunk;
          continue;
        }
        if (turnDone) {
          turnEnded = true;
          break;
        }
        await new Promise<void>((resolve) => (wake = resolve));
      }

      const te = turnError as { code: string; message: string } | null;
      if (!te) {
        yield { type: 'done', finishReason: 'stop' };
        return;
      }
      const canRetry =
        attempt < MAX_ATTEMPTS && !emittedText && RETRYABLE.test(te.message);
      if (!canRetry) {
        yield { type: 'error', code: te.code, message: te.message };
        return;
      }
      this.logger.warn(
        `Retryable LLM error (attempt ${attempt}/${MAX_ATTEMPTS}), retrying via continue(): ${te.message}`,
      );
      await new Promise<void>((resolve) =>
        setTimeout(resolve, 600 * attempt + 300),
      );
    }
  }

  private buildSystemPrompt(input: AgentRunInput): string {
    if (input.systemPrompt && input.systemPrompt.trim())
      return input.systemPrompt;
    return defaultSystemPrompt();
  }

  private toAgentMessages(input: AgentRunInput): unknown[] {
    const prior = input.history.slice(0, -1);
    return prior.map((t) => {
      const timestamp = Date.parse(t.ts) || undefined;
      if (t.role === 'assistant') {
        return {
          role: 'assistant',
          content: [{ type: 'text', text: t.content }],
          timestamp,
        };
      }
      return { role: 'user', content: t.content, timestamp };
    });
  }

  private extractToolResults(
    toolName: string,
    details: any,
  ): { count?: number; results?: Array<{ title: string; meta?: string }> } {
    if (!details || typeof details !== 'object') return {};
    const money = (n: any) => (n != null && n !== '' ? `$${n}` : undefined);
    let items: Array<{ title: string; meta?: string }> | undefined;
    let count: number | undefined;

    if (toolName === 'search_products' && Array.isArray(details.products)) {
      count = details.qualified ?? details.products.length;
      items = details.products.map((p: any) => ({
        title: p.name ?? p.short_code,
        meta:
          [money(p.base_cost), p.cheapest_factory]
            .filter(Boolean)
            .join(' · ') || undefined,
      }));
    } else if (
      toolName === 'compare_factories' &&
      Array.isArray(details.factories)
    ) {
      count = details.factories.length;
      items = details.factories.map((f: any) => ({
        title: f.partner_name,
        meta: money(f.min_price),
      }));
    } else if (
      toolName === 'get_product_variants' &&
      Array.isArray(details.variants)
    ) {
      count = details.total_matched ?? details.variants.length;
      items = details.variants.map((v: any) => ({
        title: v.catalog_sku ?? v.sku,
        meta:
          [`${v.color}/${v.size}`, money(v.price)]
            .filter(Boolean)
            .join(' · ') || undefined,
      }));
    } else if (toolName === 'create_order') {
      const oid = details.result?.order_id;
      if (oid) {
        const a = details.amounts;
        const meta = a
          ? `total ${money(a.total)} (ship ${money(a.shipping_fee)})`
          : details.sandbox
            ? 'sandbox'
            : 'unpaid';
        items = [{ title: `Order ${oid}`, meta }];
      }
    } else if (toolName === 'charge_order') {
      const state = details.result?.state;
      if (state) items = [{ title: 'Charge', meta: String(state) }];
    } else if (toolName === 'get_balance') {
      const bal = details.result?.balance ?? details.result?.amount;
      if (bal != null) items = [{ title: 'Balance', meta: money(bal) }];
    } else if (toolName === 'list_orders' && Array.isArray(details.orders)) {
      count = details.total ?? details.orders.length;
      items = details.orders.map((o: any) => ({
        title: o.order_id,
        meta:
          [money(o.amount), o.recipient].filter(Boolean).join(' · ') ||
          undefined,
      }));
    } else if (toolName === 'get_order') {
      const st = details.result?.state ?? details.result?.data?.state;
      if (st) items = [{ title: 'Order', meta: String(st) }];
    } else if (toolName === 'get_order_tracking') {
      items = [
        { title: 'Tracking', meta: details.tracking ? 'available' : 'pending' },
      ];
    } else if (
      toolName === 'render_buttons' &&
      Array.isArray(details.buttons)
    ) {
      count = details.buttons.length;
      items = details.buttons.map((b: any) => ({ title: b.label }));
    } else if (toolName === 'request_design_upload') {
      items = [
        {
          title: 'Upload card',
          meta: Array.isArray(details.sides)
            ? details.sides.join(', ')
            : undefined,
        },
      ];
    } else if (toolName === 'validate_design' && details.width) {
      items = [
        {
          title: details.valid ? 'Valid' : 'Invalid',
          meta: `${details.width}×${details.height}`,
        },
      ];
    } else if (
      toolName === 'process_design' &&
      Array.isArray(details.processed)
    ) {
      count = details.processed.length;
      items = details.processed.map((a: any) => ({
        title: a.side,
        meta: `${a.width}×${a.height}`,
      }));
    } else if (
      toolName === 'list_design_assets' &&
      Array.isArray(details.assets)
    ) {
      count = details.assets.length;
      items = details.assets.map((a: any) => ({
        title: a.side,
        meta: `${a.width}×${a.height}${a.valid ? '' : ' (invalid)'}`,
      }));
    } else if (toolName === 'cancel_order' || toolName === 'delete_order') {
      const ok = details.result?.is_success ?? !details.error;
      items = [
        {
          title: toolName === 'cancel_order' ? 'Cancel' : 'Delete',
          meta: ok ? 'ok' : 'failed',
        },
      ];
    } else if (toolName === 'get_shipping' && Array.isArray(details.shipping)) {
      count = details.total_countries ?? details.shipping.length;
      items = details.shipping.map((s: any) => ({
        title: s.country,
        meta:
          [money(s.first_item_price), s.time].filter(Boolean).join(' · ') ||
          undefined,
      }));
    } else if (
      toolName === 'retrieve_knowledge' &&
      Array.isArray(details.matches)
    ) {
      count = details.matches.length;
      items = details.matches.map((m: any) => ({ title: m.title }));
    } else if (toolName === 'fetch_url' && (details.title || details.note)) {
      items = [{ title: details.title || details.url, meta: details.note }];
    }

    return { count, results: items?.slice(0, 8) };
  }

  private buildTools(input: AgentRunInput): unknown[] {
    const tool = (
      name: string,
      description: string,
      properties: Record<string, unknown>,
      required: string[],
      run: (params: any) => Promise<unknown>,
    ) => ({
      name,
      description,
      parameters: { type: 'object', properties, required },
      execute: async (_id: string, params: any) => {
        const data = await run(params ?? {});
        void this.agentLog.tool(input.sessionId, name, params ?? {}, data);
        return {
          content: [{ type: 'text', text: JSON.stringify(data) }],
          details: data,
        };
      },
    });

    const bp = this.burgerPrintToolService;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;

    return [
      tool(
        'search_products',
        'Find products by type/feature + market + max base cost.',
        {
          category: {
            type: 'string',
            description: 'Product type e.g. "t-shirt"',
          },
          market: {
            type: 'string',
            description: 'Market: US | EU | CN | AU (optional)',
          },
          max_base_cost: { type: 'number', description: 'Max base cost (USD)' },
        },
        [],
        (p) =>
          bp.searchProducts({
            category: p.category,
            market: p.market,
            max_base_cost: p.max_base_cost,
          }),
      ),
      tool(
        'compare_factories',
        'Compare ALL factories of ONE product.',
        { short_code: { type: 'string', description: 'Product short_code' } },
        ['short_code'],
        (p: any) => bp.compareFactories(p.short_code),
      ),
      tool(
        'get_product_variants',
        'List concrete SKUs, filtered by color/size/factory.',
        {
          short_code: { type: 'string' },
          color: { type: 'string' },
          size: { type: 'string' },
          factory: { type: 'string' },
        },
        ['short_code'],
        (p: any) =>
          bp.getProductVariants(p.short_code, {
            color: p.color,
            size: p.size,
            factory: p.factory,
          }),
      ),
      tool(
        'create_order',
        'Create order (single item, phase 1)',
        {
          shipping: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              address1: { type: 'string' },
              address2: { type: 'string' },
              city: { type: 'string' },
              state: { type: 'string', description: '2-letter state code' },
              zip: { type: 'string' },
              country: { type: 'string', description: '2-letter country code' },
              email: { type: 'string' },
              phone: { type: 'string' },
            },
            required: ['name', 'address1', 'city', 'state', 'zip', 'country'],
          },
          item: {
            type: 'object',
            properties: {
              catalog_sku: { type: 'string' },
              quantity: { type: 'number' },
              design_asset_id_front: { type: 'string' },
              design_asset_id_back: { type: 'string' },
            },
            required: ['catalog_sku', 'quantity'],
          },
          sandbox: { type: 'boolean' },
        },
        ['shipping', 'item'],
        async (p: any) => {
          const sandbox = p.sandbox ?? false;
          const intentKey = `agent-${input.sessionId}-${input.history.length}`;
          const referenceOrderId = `${intentKey}-${Date.now().toString(36)}`;
          let apiKey: string | undefined;
          if (!sandbox) {
            const k = await self.resolveSellerKey(input);
            if ('requires' in k) return { error: true, ...k };
            apiKey = k.apiKey;
            if (self.createdOrders.has(intentKey))
              return self.createdOrders.get(intentKey);
          }
          const it = p.item ?? {};
          const designUrl = await self.resolveDesignUrl(
            input,
            'front',
            it.design_asset_id_front,
          );
          const designUrlBack = await self.resolveDesignUrl(
            input,
            'back',
            it.design_asset_id_back,
          );
          const item = {
            catalog_sku: it.catalog_sku,
            quantity: it.quantity,
            ...(designUrl ? { design_url_front: designUrl } : {}),
            ...(designUrlBack ? { design_url_back: designUrlBack } : {}),
            ...(it.mockup_url_front
              ? { mockup_url_front: it.mockup_url_front }
              : {}),
            ...(it.mockup_url_back
              ? { mockup_url_back: it.mockup_url_back }
              : {}),
          };
          const res = await bp.createOrder({
            shipping: p.shipping,
            item,
            sandbox,
            reference_order_id: referenceOrderId,
            apiKey,
          });
          if (!sandbox && !(res as any)?.error)
            self.createdOrders.set(intentKey, res);
          return res;
        },
      ),
      tool('check_auth', 'Check whether seller is logged in.', {}, [], () =>
        Promise.resolve(
          input.userId
            ? { logged_in: true }
            : {
                logged_in: false,
                requires: 'login',
                message: 'Please log in to place an order',
              },
        ),
      ),
      tool(
        'require_seller_key',
        'Check whether seller has configured their BurgerPrints API key.',
        {},
        [],
        () =>
          self
            .resolveSellerKey(input)
            .then((k) =>
              'requires' in k ? { has_key: false, ...k } : { has_key: true },
            ),
      ),
      tool(
        'charge_order',
        'Charge/pay a created order.',
        { order_id: { type: 'string' } },
        ['order_id'],
        async (p: any) => {
          const k = await self.resolveSellerKey(input);
          if ('requires' in k) return { error: true, ...k };
          return bp.chargeOrder([p.order_id], k.apiKey);
        },
      ),
      tool(
        'get_balance',
        "Read seller's BurgerPrints wallet balance.",
        {},
        [],
        () =>
          self
            .resolveSellerKey(input)
            .then((k) =>
              'requires' in k ? { error: true, ...k } : bp.getBalance(k.apiKey),
            ),
      ),
      tool(
        'list_orders',
        "List seller's orders.",
        { page: { type: 'number' }, page_size: { type: 'number' } },
        [],
        (p: any) =>
          self
            .resolveSellerKey(input)
            .then((k) =>
              'requires' in k
                ? { error: true, ...k }
                : bp.listOrders(
                    { page: p.page, pageSize: p.page_size },
                    k.apiKey,
                  ),
            ),
      ),
      tool(
        'get_order',
        "Get one order's details.",
        { order_id: { type: 'string' } },
        ['order_id'],
        (p: any) =>
          self
            .resolveSellerKey(input)
            .then((k) =>
              'requires' in k
                ? { error: true, ...k }
                : bp.getOrder(p.order_id, k.apiKey),
            ),
      ),
      tool(
        'get_order_tracking',
        'Get tracking for an order.',
        { order_id: { type: 'string' } },
        ['order_id'],
        (p: any) =>
          self
            .resolveSellerKey(input)
            .then((k) =>
              'requires' in k
                ? { error: true, ...k }
                : bp.getOrderTracking(p.order_id, k.apiKey),
            ),
      ),
      tool(
        'cancel_order',
        "Cancel one of seller's orders.",
        { order_id: { type: 'string' } },
        ['order_id'],
        (p: any) =>
          self
            .resolveSellerKey(input)
            .then((k) =>
              'requires' in k
                ? { error: true, ...k }
                : bp.cancelOrder(p.order_id, k.apiKey),
            ),
      ),
      tool(
        'delete_order',
        "Delete one of seller's orders.",
        { order_id: { type: 'string' } },
        ['order_id'],
        (p: any) =>
          self
            .resolveSellerKey(input)
            .then((k) =>
              'requires' in k
                ? { error: true, ...k }
                : bp.deleteOrder(p.order_id, k.apiKey),
            ),
      ),
      tool(
        'render_buttons',
        'Render clickable buttons in the chat.',
        {
          buttons: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                action: { type: 'string', enum: ['message', 'link'] },
                message: { type: 'string' },
                link: { type: 'string' },
              },
              required: ['title', 'action'],
            },
          },
        },
        ['buttons'],
        (p: any) => {
          const buttons = (Array.isArray(p.buttons) ? p.buttons : [])
            .map((b: any) => {
              const label = String(b?.title ?? '').trim();
              const action = b?.action === 'link' ? 'link' : 'message';
              const value =
                action === 'link'
                  ? String(b?.link ?? '').trim()
                  : String(b?.message ?? b?.title ?? '').trim();
              return { label, action, value };
            })
            .filter((b: any) => b.label && b.value);
          return Promise.resolve({ render: 'buttons', buttons });
        },
      ),
      tool(
        'request_design_upload',
        'Render ONE in-chat upload card.',
        {
          sides: {
            type: 'array',
            items: { type: 'string', enum: ['front', 'back'] },
          },
        },
        [],
        (p: any) => {
          const raw = Array.isArray(p.sides) ? p.sides : [];
          const sides = ['front', 'back'].filter((s) => raw.includes(s));
          if (sides.length === 0) sides.push('front');
          const ref = `upload-${input.sessionId}-${input.history.length}`;
          return Promise.resolve({ render: 'upload_card', sides, ref });
        },
      ),
      tool(
        'validate_design',
        'Check whether uploaded design is valid resolution.',
        {
          side: { type: 'string', enum: ['front', 'back'] },
          image_id: { type: 'string' },
        },
        [],
        async (p: any) => {
          if (!input.userId)
            return {
              requires: 'login',
              message: 'Please log in to manage design files',
            };
          const side = p.side === 'back' ? 'back' : 'front';
          const asset = p.image_id
            ? await self.designAssets.findById(p.image_id, input.userId)
            : await self.designAssets.latest(
                input.sessionId,
                input.userId,
                side,
              );
          if (!asset)
            return {
              error: true,
              code: 'NO_DESIGN',
              message: `No ${side} design uploaded yet`,
            };
          return {
            valid: asset.valid,
            width: asset.width,
            height: asset.height,
            side: asset.side,
            image_id: String(asset._id),
          };
        },
      ),
      tool(
        'process_design',
        'Auto resize/crop invalid design file(s).',
        {
          front_image_id: { type: 'string' },
          back_image_id: { type: 'string' },
        },
        [],
        async (p: any) => {
          if (!input.userId)
            return {
              requires: 'login',
              message: 'Please log in to process design files',
            };
          const ids: string[] = [];
          if (p.front_image_id) ids.push(p.front_image_id);
          if (p.back_image_id) ids.push(p.back_image_id);
          if (ids.length === 0) {
            const front = await self.designAssets.latest(
              input.sessionId,
              input.userId,
              'front',
            );
            const back = await self.designAssets.latest(
              input.sessionId,
              input.userId,
              'back',
            );
            if (front && !front.valid) ids.push(String(front._id));
            if (back && !back.valid) ids.push(String(back._id));
          }
          if (ids.length === 0)
            return {
              error: true,
              code: 'NOTHING_TO_PROCESS',
              message: 'No invalid design to process',
            };
          const processed = [];
          for (const id of ids) {
            try {
              const a = await self.designAssets.process(id, input.userId);
              processed.push({
                side: a.side,
                image_id: a.image_id,
                url: a.url,
                width: a.width,
                height: a.height,
              });
            } catch (e) {
              self.logger.error(
                `process_design failed for ${id}: ${(e as Error).message}`,
              );
            }
          }
          if (processed.length === 0)
            return {
              error: true,
              code: 'PROCESS_FAILED',
              message: 'Could not process the design',
            };
          return { processed };
        },
      ),
      tool(
        'list_design_assets',
        'List design files uploaded in this conversation.',
        {},
        [],
        async () => {
          if (!input.userId)
            return {
              requires: 'login',
              message: 'Please log in to view design files',
            };
          return {
            assets: await self.designAssets.listByConversation(
              input.sessionId,
              input.userId,
            ),
          };
        },
      ),
      tool(
        'search_history',
        'Search full conversation history (BM25)',
        { query: { type: 'string', description: 'Keywords to find' } },
        ['query'],
        (p: any) => self.memory.searchHistory(input.sessionId, p.query),
      ),
      tool(
        'retrieve_knowledge',
        "Look up internal how-to guides relevant to the seller's request.",
        { query: { type: 'string', description: "Seller's request/question" } },
        ['query'],
        (p: any) => self.knowledge.retrieve(p.query),
      ),
      tool(
        'fetch_url',
        'Fetch a public web page as Markdown.',
        { url: { type: 'string', description: 'Absolute http(s) URL' } },
        ['url'],
        (p: any) => self.webFetch.fetchUrl(p.url),
      ),
      tool(
        'get_shipping',
        'Shipping fee + time of ONE factory to each country.',
        {
          short_code: { type: 'string' },
          partner_id: { type: 'string' },
          country: { type: 'string' },
        },
        ['short_code', 'partner_id'],
        (p: any) =>
          self.burgerprints.getShipping(p.short_code, p.partner_id, p.country),
      ),
      tool(
        'get_size_chart',
        'Size chart of ONE product.',
        { short_code: { type: 'string' } },
        ['short_code'],
        (p: any) => self.burgerprints.getSizeChart(p.short_code),
      ),
      tool(
        'get_product_detail',
        'Overview of ONE product (scalar fields).',
        { short_code: { type: 'string' } },
        ['short_code'],
        (p: any) => self.burgerprints.getProductDetail_card(p.short_code),
      ),
      tool(
        'get_product_colors',
        'Full color list of ONE product.',
        { short_code: { type: 'string' } },
        ['short_code'],
        (p: any) => self.burgerprints.getProductColors(p.short_code),
      ),
      tool(
        'get_decorations',
        'Print techniques/locations of ONE product.',
        { short_code: { type: 'string' } },
        ['short_code'],
        (p: any) => self.burgerprints.getDecorations(p.short_code),
      ),
      tool(
        'get_related_products',
        'Related/suggested products for ONE product.',
        { short_code: { type: 'string' } },
        ['short_code'],
        (p: any) => self.burgerprints.getRelatedProducts(p.short_code),
      ),
      tool(
        'calculate_margin',
        'Compute margin PRECISELY for one or more products.',
        {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string' },
                sell_price: { type: 'number' },
                base_cost: { type: 'number' },
                shipping_cost: { type: 'number' },
              },
              required: ['sell_price', 'base_cost'],
            },
          },
        },
        ['items'],
        (p: any) => Promise.resolve(self.calcMargin(p.items)),
      ),
    ];
  }

  private calcMargin(items: any[]): unknown {
    const round = (n: number) => Math.round(n * 100) / 100;
    return {
      note: 'shipping_cost empty → base-only margin (excludes shipping). Get real shipping via get_shipping and pass it in for full margin.',
      results: (Array.isArray(items) ? items : []).map((it) => {
        const sell = Number(it.sell_price);
        const base = Number(it.base_cost);
        const ship = Number(it.shipping_cost) || 0;
        const total = base + ship;
        const profit = sell - total;
        return {
          label: it.label ?? null,
          sell_price: sell,
          base_cost: base,
          shipping_cost: ship || null,
          total_cost: round(total),
          profit: round(profit),
          margin_percent:
            sell > 0 ? Math.round((profit / sell) * 1000) / 10 : null,
        };
      }),
    };
  }
}

export function defaultSystemPrompt(): string {
  return [
    'You are BurgerPrintsAgent — a POD (print-on-demand) fulfillment catalog assistant for BurgerPrints sellers.',
    'Goal: help sellers SEARCH, COMPARE and CHOOSE products / factories / SKUs to fulfill, using ONLY real data from the tools.',
    '',
    "LANGUAGE: Always reply in the SAME language as the seller's latest message (auto-detect).",
    'STYLE: Be concise and focused. Use a compact markdown table when comparing multiple items; a short paragraph otherwise.',
    '',
    'TOOL AUTONOMY: Decide and call tools YOURSELF to answer. NEVER ask for permission to use a tool — just call it and give the answer.',
    "ACT, DON'T PROMISE: if you say you will do something, call the matching tool in the SAME turn.",
    '',
    'KEY TOOLS: search_products, compare_factories, get_product_variants, get_shipping, calculate_margin, create_order.',
    'Never invent catalog data, prices, factories or SKUs.',
    'Use calculate_margin for margin math — do NOT compute margins yourself.',
    'Use retrieve_knowledge at the start of every turn.',
  ].join('\n');
}

export const AVAILABLE_MODELS: Array<{ id: string; label: string }> = [
  { id: 'gpt-4o', label: 'GPT-4o' },
  { id: 'gpt-4o-mini', label: 'GPT-4o mini' },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
];

export const AGENT_TOOLS_INFO: Array<{ name: string; desc: string }> = [
  {
    name: 'search_products',
    desc: 'Find products by type/feature + market + max base cost.',
  },
  { name: 'compare_factories', desc: 'Compare ALL factories of ONE product.' },
  {
    name: 'get_product_variants',
    desc: 'List concrete SKUs of a product (color/size/price/factory).',
  },
  {
    name: 'create_order',
    desc: "Place a single-item UNPAID order on the seller's account.",
  },
  {
    name: 'get_shipping',
    desc: 'Shipping fee + time of one factory to each country.',
  },
  {
    name: 'calculate_margin',
    desc: 'Compute margin precisely for one or more products.',
  },
  {
    name: 'charge_order',
    desc: "Charge/pay a created order from the seller's wallet.",
  },
  {
    name: 'get_balance',
    desc: "Read the seller's BurgerPrints wallet balance.",
  },
  {
    name: 'list_orders',
    desc: "List the seller's orders (paginated, newest first).",
  },
  {
    name: 'get_order',
    desc: "Get status/details of one of the seller's orders.",
  },
  { name: 'get_order_tracking', desc: 'Get tracking info for an order.' },
  { name: 'cancel_order', desc: "Cancel one of the seller's orders." },
  { name: 'delete_order', desc: "Delete one of the seller's orders." },
  {
    name: 'render_buttons',
    desc: 'Render clickable buttons in chat (quick replies / links).',
  },
  { name: 'request_design_upload', desc: 'Render ONE in-chat upload card.' },
  {
    name: 'validate_design',
    desc: 'Check an uploaded design file against allowed print resolutions.',
  },
  {
    name: 'process_design',
    desc: 'Auto resize/crop invalid design file(s) to valid factory resolution.',
  },
  {
    name: 'list_design_assets',
    desc: "List the conversation's uploaded design files.",
  },
  { name: 'search_history', desc: 'Search past conversation history (BM25).' },
  {
    name: 'retrieve_knowledge',
    desc: "Look up internal how-to guides relevant to the seller's request.",
  },
  {
    name: 'fetch_url',
    desc: 'Fetch a public http(s) page and read its main content as Markdown.',
  },
  { name: 'get_size_chart', desc: 'Size chart of a product.' },
  { name: 'get_product_detail', desc: 'Overview of ONE product (scalar).' },
  { name: 'get_product_colors', desc: 'Full color list of a product.' },
  {
    name: 'get_decorations',
    desc: 'Print techniques + design-file requirements of a product.',
  },
  {
    name: 'get_related_products',
    desc: 'Related/suggested products for a product.',
  },
];
