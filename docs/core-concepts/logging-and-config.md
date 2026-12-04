# Logging & Environment Configuration

---

## Custom File & Console Logger

Sagana Backend uses [`LoggerService`](../../src/core/logger/logger.service.ts), extending NestJS `ConsoleLogger`.

### Log Sinks
Logs write to stdout and append to files in `logs/`:

| Log File | Log Levels Written | Purpose |
| :--- | :--- | :--- |
| **`logs/bootstrap.log`** | `bootstrap` | Server startup and module initialization. |
| **`logs/app.log`** | `log`, `warn`, `debug`, `verbose` | Application lifecycle and request events. |
| **`logs/error.log`** | `error` | Exceptions, failed validations, and unhandled errors. |

### Timestamp & Timezone Formatting
Log entries use **Tab-Separated Values (TSV)** in the `Asia/Manila` timezone:
```tsv
8/17/26, 7:25:30 PM	UsersService	Fetching profile for user user_2xABC123
```

---

## Environment Validation (Zod)

[`env.validation.ts`](../../src/core/config/env.validation.ts) validates required environment variables at startup:

```typescript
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

  // Telemetry intervals in ms
  TELEMETRY_HOT_PATH_INTERVAL_MS: z.coerce.number().int().min(0).default(60_000),
  TELEMETRY_COLD_PATH_INTERVAL_MS: z.coerce.number().int().min(0).default(900_000),
});
```

If a required variable is missing or invalid, the server exits immediately at startup with a formatted error.

::: tip Quoting in `.env` files vs Render
`dotenv` strips surrounding `"` / `'` in local `.env*` files (keep quotes only if a value contains `#`), whereas hosting dashboards like **Render → Environment** store quotes literally—always paste values like `whsec_...` **without quotes** in Render.
:::
