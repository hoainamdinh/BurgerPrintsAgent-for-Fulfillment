import { Module } from '@nestjs/common';
import { BurgerPrintsModule } from '../burgerprints/burgerprints.module';
import { MemoryModule } from '../memory/memory.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { UsersModule } from '../users/users.module';
import { DesignModule } from '../design/design.module';
import { AGENT_RUNTIME } from './agent-runtime.port';
import { GeminiAgentRuntime } from './gemini.runtime';
import { WebFetchService } from './web-fetch.service';

/**
 * Provide AgentRuntime = GeminiAgentRuntime (Vercel AI SDK Gemini Native agent).
 * In tests the AGENT_RUNTIME provider is overridden with a test-double.
 */
@Module({
  imports: [
    BurgerPrintsModule,
    MemoryModule,
    KnowledgeModule,
    UsersModule,
    DesignModule,
  ],
  providers: [
    WebFetchService,
    { provide: AGENT_RUNTIME, useClass: GeminiAgentRuntime },
  ],
  exports: [AGENT_RUNTIME],
})
export class AgentModule {}
