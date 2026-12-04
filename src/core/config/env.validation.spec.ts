import { validate } from './env.validation';

describe('env.validation', () => {
  const baseConfig = {
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
    CLERK_SECRET_KEY: 'sk_test_123',
    CLERK_PUBLISHABLE_KEY: 'pk_test_123',
  };

  it('validates config and applies default values for NODE_ENV and ENABLE_DEV_AUTH_BYPASS', () => {
    const parsed = validate(baseConfig);
    expect(parsed.NODE_ENV).toBe('development');
    expect(parsed.ENABLE_DEV_AUTH_BYPASS).toBe(false);
  });

  it('parses valid NODE_ENV and parses ENABLE_DEV_AUTH_BYPASS boolean transform', () => {
    const parsed = validate({
      ...baseConfig,
      NODE_ENV: 'production',
      ENABLE_DEV_AUTH_BYPASS: 'true',
    });
    expect(parsed.NODE_ENV).toBe('production');
    expect(parsed.ENABLE_DEV_AUTH_BYPASS).toBe(true);
  });

  it('accepts valid CLERK_WEBHOOK_SIGNING_SECRET and treats empty string as undefined', () => {
    const withSecret = validate({
      ...baseConfig,
      CLERK_WEBHOOK_SIGNING_SECRET: 'whsec_test_123',
    });
    expect(withSecret.CLERK_WEBHOOK_SIGNING_SECRET).toBe('whsec_test_123');

    const withEmpty = validate({
      ...baseConfig,
      CLERK_WEBHOOK_SIGNING_SECRET: '   ',
    });
    expect(withEmpty.CLERK_WEBHOOK_SIGNING_SECRET).toBeUndefined();
  });

  it('exits when CLERK_WEBHOOK_SIGNING_SECRET has an invalid prefix', () => {
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      expect(() =>
        validate({
          ...baseConfig,
          CLERK_WEBHOOK_SIGNING_SECRET: 'invalid_secret',
        }),
      ).toThrow('process.exit');
      expect(exitSpy).toHaveBeenCalledWith(1);
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});
