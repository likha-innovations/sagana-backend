import { z } from 'zod/v4';

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  CLERK_SECRET_KEY: z.string().startsWith('sk_'),
  CLERK_PUBLISHABLE_KEY: z.string().startsWith('pk_'),
  CLERK_WEBHOOK_SIGNING_SECRET: z
    .string()
    .optional()
    .transform((val) => (val?.trim() ? val.trim() : undefined))
    .refine((val) => !val || val.startsWith('whsec_'), {
      message: 'CLERK_WEBHOOK_SIGNING_SECRET must start with whsec_',
    }),
  PORT: z.coerce.number().default(3000),
  NODE_ENV: z
    .enum(['development', 'test', 'staging', 'production'])
    .default('development'),
  ENABLE_DEV_AUTH_BYPASS: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((val) => val === true || val === 'true')
    .default(false),

  // MQTT Broker (HiveMQ)
  MQTT_HOST: z.string().default('localhost'),
  MQTT_PORT: z.coerce.number().default(8883),
  MQTT_PROTOCOL: z.enum(['mqtt', 'mqtts', 'ws', 'wss']).default('mqtts'),
  MQTT_USERNAME: z.string().optional(),
  MQTT_PASSWORD: z.string().optional(),
  MQTT_CLIENT_ID: z.string().default('sagana_backend'),

  // Admin Web & Email (Resend)
  ADMIN_WEB_URL: z.string().url().default('http://localhost:3001'),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z
    .string()
    .default('Sagana <noreply@sagana.likhainnovations.tech>'),

  // Telemetry Hot Path (WebSocket live updates) & Cold Path (DB persistence) intervals in ms
  TELEMETRY_HOT_PATH_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(0)
    .default(60_000),
  TELEMETRY_COLD_PATH_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(0)
    .default(900_000),

  // Sagana AI Service (Optional in local dev; required for batch predictions)
  SAGANA_AI_URL: z
    .string()
    .optional()
    .transform((val) =>
      val?.trim() ? val.trim().replace(/\/+$/, '') : undefined,
    )
    .refine((val) => !val || z.string().url().safeParse(val).success, {
      message: 'SAGANA_AI_URL must be a valid URL',
    }),
  SAGANA_AI_API_KEY: z
    .string()
    .optional()
    .transform((val) => (val?.trim() ? val.trim() : undefined)),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function validate(config: Record<string, unknown>): EnvConfig {
  const result = envSchema.safeParse(config);

  if (!result.success) {
    const formatted = z.prettifyError(result.error);
    console.error('❌ Environment validation failed:\n', formatted);
    process.exit(1);
  }

  return result.data;
}
