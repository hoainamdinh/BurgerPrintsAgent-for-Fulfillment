import { envValidationSchema } from '../../src/config/env.validation';

const baseEnv = {
  REDIS_URL: 'redis://localhost:6379',
  LLM_PROVIDER: 'anthropic',
  ANTHROPIC_API_KEY: 'k',
  BURGERPRINTS_API_BASE_URL: 'https://api.example.com/v2',
  BURGERPRINTS_API_KEY: 'k',
  R2_ACCOUNT_ID: 'acct',
  R2_ACCESS_KEY_ID: 'access',
  R2_SECRET_ACCESS_KEY: 'secret',
  R2_BUCKET: 'bucket',
  R2_ENDPOINT: 'https://example.com',
  R2_PUBLIC_BASE_URL: 'https://example.com',
  ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef',
  MONGODB_URI: 'mongodb://localhost:27017/test',
  JWT_SECRET: 'testsecret',
};

describe('env validation schema', () => {
  it('pass với env hợp lệ + default được điền', () => {
    const { error, value } = envValidationSchema.validate(baseEnv);
    expect(error).toBeUndefined();
    expect(value.PORT).toBe(3000);
    expect(value.SESSION_TTL_SECONDS).toBe(3600);
  });

  it('fail và nêu đích danh khi thiếu REDIS_URL (SC-006)', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { REDIS_URL, ...env } = baseEnv;
    const { error } = envValidationSchema.validate(env);
    expect(error).toBeDefined();
    expect(error!.message).toContain('REDIS_URL');
  });

  it('fail khi thiếu ANTHROPIC_API_KEY mà provider=anthropic', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { ANTHROPIC_API_KEY, ...env } = baseEnv;
    const { error } = envValidationSchema.validate(env);
    expect(error).toBeDefined();
    expect(error!.message).toContain('ANTHROPIC_API_KEY');
  });

  it('yêu cầu OPENAI_API_KEY khi provider=openai', () => {
    const env = { ...baseEnv, LLM_PROVIDER: 'openai', ANTHROPIC_API_KEY: '' };
    const { error } = envValidationSchema.validate(env);
    expect(error).toBeDefined();
    expect(error!.message).toContain('OPENAI_API_KEY');
  });

  it('fail khi LLM_PROVIDER không hợp lệ', () => {
    const env = { ...baseEnv, LLM_PROVIDER: 'invalid' };
    const { error } = envValidationSchema.validate(env);
    expect(error).toBeDefined();
    expect(error!.message).toContain('LLM_PROVIDER');
  });

  it('yêu cầu GEMINI_API_KEY khi provider=gemini', () => {
    const env = {
      ...baseEnv,
      LLM_PROVIDER: 'gemini' as const,
      GEMINI_API_KEY: '',
    };
    const { error } = envValidationSchema.validate(env);
    expect(error).toBeDefined();
    expect(error!.message).toContain('GEMINI_API_KEY');
  });
});
