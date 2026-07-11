import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BurgerPrintsService } from '../burgerprints/burgerprints.service';
import { MemoryService } from '../memory/memory.service';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { WebFetchService } from './web-fetch.service';
import { AgentLogger } from '../logging/agent-logger.service';
import { AgentRuntime } from './agent-runtime.port';
import { AgentChunk, AgentRunInput, AgentButton } from './agent.types';
import { BurgerPrintToolService } from 'src/burgerprints/burgerprints-tool.service';
import { UserKeyService } from '../users/user-key.service';
import { DesignAssetService } from '../design/design-asset.service';
import { GoogleGenAI, Type, FunctionDeclaration } from '@google/genai';

const HIDDEN_TIMELINE_TOOLS = new Set(['check_auth', 'require_seller_key']);

@Injectable()
export class GeminiAgentRuntime implements AgentRuntime {
  private readonly logger = new Logger(GeminiAgentRuntime.name);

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

  private readonly createdOrders = new Map<string, any>();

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
    const sideName = side === 'back' ? 'back' : 'front';
    const asset = assetId
      ? await this.designAssets.findById(assetId, input.userId)
      : await this.designAssets.latest(input.sessionId, input.userId, sideName);
    return asset?.url;
  }

  async *run(input: AgentRunInput): AsyncIterable<AgentChunk> {
    const geminiApiKey = this.config.get<string>('llm.geminiApiKey');
    const ai = new GoogleGenAI({ apiKey: geminiApiKey });
    const modelId = input.model || this.config.get<string>('llm.model') || 'gemini-2.5-flash';

    const bp = this.burgerPrintToolService;

    // Define standard FunctionDeclarations for Gemini tool calling
    const functionDeclarations: FunctionDeclaration[] = [
      {
        name: 'search_products',
        description: 'Find products by type/feature + market + max base cost.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            category: { type: Type.STRING, description: 'Product type e.g. "t-shirt"' },
            market: { type: Type.STRING, description: 'Market: US | EU | CN | AU' },
            max_base_cost: { type: Type.NUMBER, description: 'Max base cost (USD)' },
          },
        },
      },
      {
        name: 'compare_factories',
        description: 'Compare ALL factories of ONE product.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            short_code: { type: Type.STRING, description: 'Product short_code' },
          },
          required: ['short_code'],
        },
      },
      {
        name: 'get_product_variants',
        description: 'List concrete SKUs, filtered by color/size/factory.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            short_code: { type: Type.STRING },
            color: { type: Type.STRING },
            size: { type: Type.STRING },
            factory: { type: Type.STRING },
          },
          required: ['short_code'],
        },
      },
      {
        name: 'create_order',
        description: 'Create order (single item, phase 1)',
        parameters: {
          type: Type.OBJECT,
          properties: {
            shipping: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                address1: { type: Type.STRING },
                address2: { type: Type.STRING },
                city: { type: Type.STRING },
                state: { type: Type.STRING, description: '2-letter state code' },
                zip: { type: Type.STRING },
                country: { type: Type.STRING, description: '2-letter country code' },
                email: { type: Type.STRING },
                phone: { type: Type.STRING },
              },
              required: ['name', 'address1', 'city', 'state', 'zip', 'country'],
            },
            item: {
              type: Type.OBJECT,
              properties: {
                catalog_sku: { type: Type.STRING },
                quantity: { type: Type.NUMBER },
                design_asset_id_front: { type: Type.STRING },
                design_asset_id_back: { type: Type.STRING },
              },
              required: ['catalog_sku', 'quantity'],
            },
            sandbox: { type: Type.BOOLEAN },
          },
          required: ['shipping', 'item'],
        },
      },
      {
        name: 'check_auth',
        description: 'Check whether seller is logged in.',
        parameters: { type: Type.OBJECT, properties: {} },
      },
      {
        name: 'require_seller_key',
        description: 'Check whether seller has configured their BurgerPrints API key.',
        parameters: { type: Type.OBJECT, properties: {} },
      },
      {
        name: 'charge_order',
        description: 'Charge/pay a created order.',
        parameters: {
          type: Type.OBJECT,
          properties: { order_id: { type: Type.STRING } },
          required: ['order_id'],
        },
      },
      {
        name: 'get_balance',
        description: "Read seller's BurgerPrints wallet balance.",
        parameters: { type: Type.OBJECT, properties: {} },
      },
      {
        name: 'list_orders',
        description: "List seller's orders.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            page: { type: Type.NUMBER },
            page_size: { type: Type.NUMBER },
          },
        },
      },
      {
        name: 'get_order',
        description: "Get one order's details.",
        parameters: {
          type: Type.OBJECT,
          properties: { order_id: { type: Type.STRING } },
          required: ['order_id'],
        },
      },
      {
        name: 'get_order_tracking',
        description: 'Get tracking for an order.',
        parameters: {
          type: Type.OBJECT,
          properties: { order_id: { type: Type.STRING } },
          required: ['order_id'],
        },
      },
      {
        name: 'cancel_order',
        description: "Cancel one of seller's orders.",
        parameters: {
          type: Type.OBJECT,
          properties: { order_id: { type: Type.STRING } },
          required: ['order_id'],
        },
      },
      {
        name: 'delete_order',
        description: "Delete one of seller's orders.",
        parameters: {
          type: Type.OBJECT,
          properties: { order_id: { type: Type.STRING } },
          required: ['order_id'],
        },
      },
      {
        name: 'render_buttons',
        description: 'Render clickable buttons in the chat.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            buttons: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  action: { type: Type.STRING },
                  message: { type: Type.STRING },
                  link: { type: Type.STRING },
                },
                required: ['title', 'action'],
              },
            },
          },
          required: ['buttons'],
        },
      },
      {
        name: 'request_design_upload',
        description: 'Render ONE in-chat upload card.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            sides: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
        },
      },
      {
        name: 'validate_design',
        description: 'Check whether uploaded design is valid resolution.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            side: { type: Type.STRING },
            image_id: { type: Type.STRING },
          },
        },
      },
      {
        name: 'process_design',
        description: 'Auto resize/crop invalid design file(s).',
        parameters: {
          type: Type.OBJECT,
          properties: {
            front_image_id: { type: Type.STRING },
            back_image_id: { type: Type.STRING },
          },
        },
      },
      {
        name: 'list_design_assets',
        description: 'List design files uploaded in this conversation.',
        parameters: { type: Type.OBJECT, properties: {} },
      },
      {
        name: 'search_history',
        description: 'Search full conversation history (BM25)',
        parameters: {
          type: Type.OBJECT,
          properties: { query: { type: Type.STRING, description: 'Keywords to find' } },
          required: ['query'],
        },
      },
      {
        name: 'retrieve_knowledge',
        description: "Look up internal how-to guides relevant to the seller's request.",
        parameters: {
          type: Type.OBJECT,
          properties: { query: { type: Type.STRING, description: "Seller's request/question" } },
          required: ['query'],
        },
      },
      {
        name: 'fetch_url',
        description: 'Fetch a public web page as Markdown.',
        parameters: {
          type: Type.OBJECT,
          properties: { url: { type: Type.STRING, description: 'Absolute http(s) URL' } },
          required: ['url'],
        },
      },
      {
        name: 'get_shipping',
        description: 'Shipping fee + time of ONE factory to each country.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            short_code: { type: Type.STRING },
            partner_id: { type: Type.STRING },
            country: { type: Type.STRING },
          },
          required: ['short_code', 'partner_id'],
        },
      },
      {
        name: 'get_size_chart',
        description: 'Size chart of ONE product.',
        parameters: {
          type: Type.OBJECT,
          properties: { short_code: { type: Type.STRING } },
          required: ['short_code'],
        },
      },
      {
        name: 'get_product_detail',
        description: 'Overview of ONE product (scalar fields).',
        parameters: {
          type: Type.OBJECT,
          properties: { short_code: { type: Type.STRING } },
          required: ['short_code'],
        },
      },
      {
        name: 'get_product_colors',
        description: 'Full color list of ONE product.',
        parameters: {
          type: Type.OBJECT,
          properties: { short_code: { type: Type.STRING } },
          required: ['short_code'],
        },
      },
      {
        name: 'get_decorations',
        description: 'Print techniques/locations of ONE product.',
        parameters: {
          type: Type.OBJECT,
          properties: { short_code: { type: Type.STRING } },
          required: ['short_code'],
        },
      },
      {
        name: 'get_related_products',
        description: 'Related/suggested products for ONE product.',
        parameters: {
          type: Type.OBJECT,
          properties: { short_code: { type: Type.STRING } },
          required: ['short_code'],
        },
      },
      {
        name: 'calculate_margin',
        description: 'Compute margin PRECISELY for one or more products.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  label: { type: Type.STRING },
                  sell_price: { type: Type.NUMBER },
                  base_cost: { type: Type.NUMBER },
                  shipping_cost: { type: Type.NUMBER },
                },
                required: ['sell_price', 'base_cost'],
              },
            },
          },
          required: ['items'],
        },
      },
    ];

    // Local function executor map
    const toolExecutors: Record<string, (args: any) => Promise<any>> = {
      search_products: async (p) => bp.searchProducts(p),
      compare_factories: async (p) => bp.compareFactories(p.short_code),
      get_product_variants: async (p) => bp.getProductVariants(p.short_code, p),
      create_order: async (p) => {
        const sandbox = p.sandbox ?? false;
        const intentKey = `agent-${input.sessionId}-${input.history.length}`;
        const referenceOrderId = `${intentKey}-${Date.now().toString(36)}`;
        let apiKey: string | undefined;
        if (!sandbox) {
          const k = await this.resolveSellerKey(input);
          if ('requires' in k) return { error: true, ...k };
          apiKey = k.apiKey;
          if (this.createdOrders.has(intentKey))
            return this.createdOrders.get(intentKey);
        }
        const it = p.item ?? {};
        const designUrl = await this.resolveDesignUrl(
          input,
          'front',
          it.design_asset_id_front,
        );
        const designUrlBack = await this.resolveDesignUrl(
          input,
          'back',
          it.design_asset_id_back,
        );
        const item = {
          catalog_sku: it.catalog_sku,
          quantity: it.quantity,
          ...(designUrl ? { design_url_front: designUrl } : {}),
          ...(designUrlBack ? { design_url_back: designUrlBack } : {}),
        };
        const res = await bp.createOrder({
          shipping: p.shipping,
          item,
          sandbox,
          reference_order_id: referenceOrderId,
          apiKey,
        });
        if (!sandbox && !(res as any)?.error)
          this.createdOrders.set(intentKey, res);
        return res;
      },
      check_auth: async () => {
        return input.userId
          ? { logged_in: true }
          : {
              logged_in: false,
              requires: 'login',
              message: 'Please log in to place an order',
            };
      },
      require_seller_key: async () => {
        const k = await this.resolveSellerKey(input);
        return 'requires' in k ? { has_key: false, ...k } : { has_key: true };
      },
      charge_order: async (p) => {
        const k = await this.resolveSellerKey(input);
        if ('requires' in k) return { error: true, ...k };
        return bp.chargeOrder([p.order_id], k.apiKey);
      },
      get_balance: async () => {
        const k = await this.resolveSellerKey(input);
        return 'requires' in k ? { error: true, ...k } : bp.getBalance(k.apiKey);
      },
      list_orders: async (p) => {
        const k = await this.resolveSellerKey(input);
        return 'requires' in k
          ? { error: true, ...k }
          : bp.listOrders({ page: p.page, pageSize: p.page_size }, k.apiKey);
      },
      get_order: async (p) => {
        const k = await this.resolveSellerKey(input);
        return 'requires' in k
          ? { error: true, ...k }
          : bp.getOrder(p.order_id, k.apiKey);
      },
      get_order_tracking: async (p) => {
        const k = await this.resolveSellerKey(input);
        return 'requires' in k
          ? { error: true, ...k }
          : bp.getOrderTracking(p.order_id, k.apiKey);
      },
      cancel_order: async (p) => {
        const k = await this.resolveSellerKey(input);
        return 'requires' in k
          ? { error: true, ...k }
          : bp.cancelOrder(p.order_id, k.apiKey);
      },
      delete_order: async (p) => {
        const k = await this.resolveSellerKey(input);
        return 'requires' in k
          ? { error: true, ...k }
          : bp.deleteOrder(p.order_id, k.apiKey);
      },
      render_buttons: async (p) => {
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
        return { render: 'buttons', buttons };
      },
      request_design_upload: async (p) => {
        const raw = Array.isArray(p.sides) ? p.sides : [];
        const sides = ['front', 'back'].filter((s) => raw.includes(s));
        if (sides.length === 0) sides.push('front');
        const ref = `upload-${input.sessionId}-${input.history.length}`;
        return { render: 'upload_card', sides, ref };
      },
      validate_design: async (p) => {
        if (!input.userId)
          return {
            requires: 'login',
            message: 'Please log in to manage design files',
          };
        const side = p.side === 'back' ? 'back' : 'front';
        const asset = p.image_id
          ? await this.designAssets.findById(p.image_id, input.userId)
          : await this.designAssets.latest(input.sessionId, input.userId, side);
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
      process_design: async (p) => {
        if (!input.userId)
          return {
            requires: 'login',
            message: 'Please log in to process design files',
          };
        const ids: string[] = [];
        if (p.front_image_id) ids.push(p.front_image_id);
        if (p.back_image_id) ids.push(p.back_image_id);
        if (ids.length === 0) {
          const front = await this.designAssets.latest(input.sessionId, input.userId, 'front');
          const back = await this.designAssets.latest(input.sessionId, input.userId, 'back');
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
            const a = await this.designAssets.process(id, input.userId);
            processed.push({
              side: a.side,
              image_id: a.image_id,
              url: a.url,
              width: a.width,
              height: a.height,
            });
          } catch (e) {
            this.logger.error(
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
      list_design_assets: async () => {
        if (!input.userId)
          return {
            requires: 'login',
            message: 'Please log in to view design files',
          };
        const list = await this.designAssets.listByConversation(input.sessionId, input.userId);
        return {
          assets: list,
        };
      },
      search_history: async (p) => {
        return this.memory.searchHistory(input.sessionId, p.query);
      },
      retrieve_knowledge: async (p) => {
        return this.knowledge.retrieve(p.query);
      },
      fetch_url: async (p) => this.webFetch.fetchUrl(p.url),
      get_shipping: async (p) => this.burgerprints.getShipping(p.short_code, p.partner_id, p.country),
      get_size_chart: async (p) => this.burgerprints.getSizeChart(p.short_code),
      get_product_detail: async (p) => {
        const k = await this.resolveSellerKey(input);
        const apiKey = 'apiKey' in k ? k.apiKey : undefined;
        return this.burgerprints.getProductDetail_card(p.short_code, apiKey);
      },
      get_product_colors: async (p) => {
        const k = await this.resolveSellerKey(input);
        const apiKey = 'apiKey' in k ? k.apiKey : undefined;
        return this.burgerprints.getProductColors(p.short_code, apiKey);
      },
      get_decorations: async (p) => this.burgerprints.getDecorations(p.short_code),
      get_related_products: async (p) => this.burgerprints.getRelatedProducts(p.short_code),
      calculate_margin: async (p) => this.calcMargin(p.items),
    };

    // Format history turns to Gemini format
    const contents: any[] = [];
    input.history.forEach((turn) => {
      contents.push({
        role: turn.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: turn.content }],
      });
    });
    // Add the current user query
    contents.push({
      role: 'user',
      parts: [{ text: input.message }],
    });

    try {
      let activeLoop = true;
      let iterations = 0;
      const systemInstruction = input.systemPrompt || this.buildSystemPrompt(input);

      while (activeLoop && iterations < 10) {
        iterations++;
        const responseStream = await ai.models.generateContentStream({
          model: modelId,
          contents,
          config: {
            systemInstruction,
            tools: [{ functionDeclarations }],
          },
        });

        let textBuffer = '';
        let functionCalls: any[] = [];
        let thoughtSignature: string | undefined = undefined;

        for await (const chunk of responseStream) {
          if (chunk.text) {
            textBuffer += chunk.text;
            yield { type: 'token', text: chunk.text };
          }
          if (chunk.functionCalls) {
            functionCalls = functionCalls.concat(chunk.functionCalls);
          }
          if (chunk.candidates?.[0]?.content?.parts) {
            for (const part of chunk.candidates[0].content.parts) {
              if (part.thoughtSignature) {
                thoughtSignature = part.thoughtSignature;
              }
            }
          }
        }

        if (functionCalls.length > 0) {
          // Add assistant message with tool calls to the contents history, preserving all properties (like thoughtSignature)
          contents.push({
            role: 'model',
            parts: functionCalls.map((fc) => {
              const part: any = { functionCall: fc };
              if (thoughtSignature) {
                part.thoughtSignature = thoughtSignature;
              }
              return part;
            }),
          });

          const toolResponseParts: any[] = [];

          for (const call of functionCalls) {
            const { name, args } = call;
            if (!HIDDEN_TIMELINE_TOOLS.has(name)) {
              yield {
                type: 'tool',
                id: name,
                name: name,
                status: 'running',
              };
            }

            let result: any;
            try {
              const executor = toolExecutors[name];
              if (executor) {
                result = await executor(args);
              } else {
                result = { error: true, message: `Tool ${name} not found` };
              }
            } catch (err) {
              this.logger.error(`Error executing tool ${name}: ${err.message}`);
              result = { error: true, message: err.message };
            }

            // Handle frontend rendering chunks & actions based on tool output
            if (result && typeof result === 'object' && 'requires' in result) {
              yield {
                type: 'action',
                action: result.requires === 'login' ? 'login_required' : 'apikey_required',
                message: result.message,
              };
            }

            if (name === 'request_design_upload' && result.render === 'upload_card') {
              yield {
                type: 'upload_card',
                sides: result.sides,
                ref: result.ref,
              };
            }

            if (name === 'render_buttons' && result.render === 'buttons') {
              yield {
                type: 'buttons',
                buttons: result.buttons,
              };
            }

            // Report tool completion status back to timeline
            if (!HIDDEN_TIMELINE_TOOLS.has(name)) {
              const resultsSummary: any[] = [];
              let count = 0;
              if (Array.isArray(result)) {
                count = result.length;
                result.slice(0, 3).forEach((item: any) => {
                  if (item?.name) resultsSummary.push({ title: item.name, meta: item.base_cost ? `$${item.base_cost}` : undefined });
                  else if (item?.title) resultsSummary.push({ title: item.title });
                });
              } else if (result && typeof result === 'object') {
                count = 1;
                if (result.error) {
                  resultsSummary.push({ title: `Error: ${result.message || 'Failed'}` });
                } else if (result.order_id) {
                  resultsSummary.push({ title: `Order ${result.order_id}`, meta: result.status });
                } else if (result.balance !== undefined) {
                  resultsSummary.push({ title: `Balance`, meta: `$${result.balance}` });
                } else if (result.processed) {
                  resultsSummary.push({ title: `Processed ${result.processed.length} designs` });
                }
              }

              yield {
                type: 'tool',
                id: name,
                name: name,
                status: 'done',
                count,
                results: resultsSummary,
              };
            }

            toolResponseParts.push({
              functionResponse: {
                name,
                response: { result },
              },
            });
          }

          // Add tool response to the contents history
          contents.push({
            role: 'user',
            parts: toolResponseParts,
          });
        } else {
          // If no tool call was generated, loop terminates
          activeLoop = false;
        }
      }

      yield { type: 'done', finishReason: 'completed' };
    } catch (error) {
      this.logger.error(`Gemini runtime execution failed: ${error.message}`);
      yield {
        type: 'error',
        code: 'EXECUTION_FAILED',
        message: error.message,
      };
    }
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

  private buildSystemPrompt(input: AgentRunInput): string {
    return [
      'You are BurgerPrintsAgent — a POD (print-on-demand) fulfillment catalog assistant for BurgerPrints sellers.',
      'Goal: help sellers SEARCH, COMPARE and CHOOSE products / factories / SKUs to fulfill, using ONLY real data from the tools.',
      '',
      "LANGUAGE: Always reply in the SAME language as the seller's latest message (auto-detect).",
      'STYLE: Be concise and focused. Use a compact markdown table when comparing multiple items; a short paragraph otherwise.',
      '',
      'CONTEXT SHIFTING (CRITICAL): If the seller changes the topic from a specific product (e.g., Gildan 18500) to a general question (e.g., asking for categories, searching general terms like "cotton shirt", comparing brands in general, or asking broad questions), you MUST reset the context. Do NOT reuse the previous product/variant filter, shortCode, or partnerId. Perform a completely fresh general query/search.',
      '',
      'COLOR RENDERING: When listing or comparing product colors (e.g. from get_product_colors), always format them as "ColorName (#HEX)" (e.g. "Black (#000000), White (#ffffff)") so the UI can parse and render them as interactive color circles.',
      '',
      'TOOL AUTONOMY: Decide and call tools YOURSELF to answer. NEVER ask for permission to use a tool — just call it and give the answer.',
      "ACT, DON'T PROMISE: if you say you will do something, call the matching tool in the SAME turn.",
      '',
      'KEY TOOLS: search_products, compare_factories, get_product_variants, get_shipping, calculate_margin, create_order.',
      'Never invent catalog data, prices, factories or SKUs.',
      'Use calculate_margin for margin math — do NOT compute margins yourself.',
    ].join('\n');
  }
}
