import * as Joi from 'joi';

/**
 * Joi schema validate env khi bootstrap. Fail-fast nếu thiếu/không hợp lệ,
 * thông báo nêu đích danh biến (FR-009, SC-006). Key LLM là conditional theo provider.
 * Khi USE_IN_MEMORY_SERVICES=true, các service bên ngoài (Redis, Mongo, JWT, BP API, R2)
 * được optional để chạy local dev/test.
 */
const isInMemory = process.env.USE_IN_MEMORY_SERVICES === 'true';

export const envValidationSchema = Joi.object({
  PORT: Joi.number().port().default(3000),
  USE_IN_MEMORY_SERVICES: Joi.boolean()
    .truthy('true')
    .falsy('false')
    .default(false),

  REDIS_URL: isInMemory
    ? Joi.string()
        .uri({ scheme: ['redis', 'rediss'] })
        .optional()
        .allow('')
    : Joi.string()
        .uri({ scheme: ['redis', 'rediss'] })
        .required(),
  MONGODB_URI: isInMemory
    ? Joi.string()
        .uri({ scheme: ['mongodb', 'mongodb+srv'] })
        .optional()
        .allow('')
    : Joi.string()
        .uri({ scheme: ['mongodb', 'mongodb+srv'] })
        .required(),

  JWT_SECRET: isInMemory
    ? Joi.string().optional().allow('')
    : Joi.string().required(),
  JWT_ACCESS_EXPIRES_IN: Joi.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: Joi.string().default('7d'),

  GOOGLE_CLIENT_ID: Joi.string().optional().allow(''),
  GOOGLE_CLIENT_SECRET: Joi.string().optional().allow(''),
  GOOGLE_CALLBACK_URL: Joi.string().uri().optional().allow(''),
  FRONTEND_URL: Joi.string().uri().optional().allow(''),

  SESSION_TTL_SECONDS: Joi.number().integer().positive().default(3600),
  MAX_CONTEXT_TURNS: Joi.number().integer().positive().default(30),

  LLM_PROVIDER: Joi.string().valid('anthropic', 'openai', 'gemini').required(),
  LLM_MODEL: Joi.string().optional().allow(''),
  ANTHROPIC_API_KEY: Joi.string().when('LLM_PROVIDER', {
    is: 'anthropic',
    then: Joi.required(),
    otherwise: Joi.optional().allow(''),
  }),
  OPENAI_API_KEY: Joi.string().when('LLM_PROVIDER', {
    is: 'openai',
    then: Joi.required(),
    otherwise: Joi.optional().allow(''),
  }),
  GEMINI_API_KEY: Joi.string().when('LLM_PROVIDER', {
    is: 'gemini',
    then: Joi.required(),
    otherwise: Joi.optional().allow(''),
  }),
  OPENAI_BASE_URL: Joi.string().uri().optional().allow(''),
  GEMINI_BASE_URL: Joi.string().uri().optional().allow(''),

  BURGERPRINTS_API_BASE_URL: isInMemory
    ? Joi.string().uri().optional().allow('')
    : Joi.string().uri().required(),
  BURGERPRINTS_API_KEY: isInMemory
    ? Joi.string().optional().allow('')
    : Joi.string().required(),
  CATALOG_CACHE_TTL_SECONDS: Joi.number().integer().positive().default(300),

  // Cloudflare R2 (design/mockup image hosting)
  R2_ACCOUNT_ID: isInMemory
    ? Joi.string().optional().allow('')
    : Joi.string().required(),
  R2_ACCESS_KEY_ID: isInMemory
    ? Joi.string().optional().allow('')
    : Joi.string().required(),
  R2_SECRET_ACCESS_KEY: isInMemory
    ? Joi.string().optional().allow('')
    : Joi.string().required(),
  R2_BUCKET: isInMemory
    ? Joi.string().optional().allow('')
    : Joi.string().required(),
  R2_ENDPOINT: isInMemory
    ? Joi.string().uri().optional().allow('')
    : Joi.string().uri().required(),
  R2_PUBLIC_BASE_URL: isInMemory
    ? Joi.string().uri().optional().allow('')
    : Joi.string().uri().required(),
  UPLOAD_MAX_BYTES: Joi.number().integer().positive().default(10485760),

  // Seller API-key encryption (AES-256-GCM)
  ENCRYPTION_KEY: isInMemory
    ? Joi.string().min(16).optional().allow('')
    : Joi.string().min(16).required(),
})
  // Báo tất cả lỗi cùng lúc thay vì dừng ở lỗi đầu tiên
  .options({ abortEarly: false });
