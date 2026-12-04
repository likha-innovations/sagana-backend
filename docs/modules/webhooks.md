# Clerk Webhooks (Admin Sync)

The **Webhooks Module** ([`src/modules/webhooks/`](../../src/modules/webhooks/webhooks.module.ts)) provides an authenticated-by-signature endpoint (`POST /webhooks/clerk`) that keeps **barangay admin** accounts in PostgreSQL synchronized with changes made directly in the Clerk Dashboard.

---

## 🎯 Design Rationale

1. **Admin-Only Scope (`public_metadata.role === 'admin'`):**
   - `user.created` and `user.updated` events are processed **only** when `public_metadata.role === 'admin'`.
   - Operator and superadmin events are ignored (`200 OK` with `action: "ignored"`), leaving the mobile operator onboarding flow (`POST /me/barangay-code`, `PATCH /me`, and lazy JIT sync in `ClerkAuthGuard` / `UsersService.getProfile`) completely untouched.
   - This prevents race conditions during mobile signup (where `POST /me/barangay-code` runs milliseconds after Clerk user creation) and ensures Clerk edits never overwrite PostgreSQL-owned operator fields (`barangayId`, `status`, `birthday`).
2. **Hard-Delete & Last-Admin Cascade on `user.deleted`:**
   - Because Clerk's `user.deleted` payload contains only `{ id, deleted: true }` (without `public_metadata` or `barangayId`), [`WebhooksService`](../../src/modules/webhooks/webhooks.service.ts) delegates to [`UsersService.handleClerkAdminDeleted`](../../src/modules/users/users.service.ts):
     - Looks up the user in PostgreSQL; if missing or `role !== 'admin'`, ignores the event (`200 OK`, `action: "ignored"`).
     - If `admin.barangayId` is set and **no other admin remains** in that barangay (`count === 0`), cascade-deletes all operators in `admin.barangayId` from both **Clerk** and **PostgreSQL**.
     - Hard-deletes the admin row from PostgreSQL (`deleteMany({ where: { id, role: 'admin' } })`), keeping Svix retries idempotent.
3. **Why `rawBody: true` Is Required:**
   - [`src/main.ts`](../../src/main.ts) enables `NestFactory.create(AppModule, { bufferLogs: true, rawBody: true })` so NestJS preserves the exact unparsed request bytes on `req.rawBody`.
   - Clerk (via Svix) computes the `svix-signature` HMAC over the exact wire bytes; re-serializing `req.body` would break signature verification.

---

## 🧭 Webhook Processing Flow

```mermaid
flowchart TD
    Clerk["Clerk / Svix Delivery"] --> Post["POST /webhooks/clerk (@Public)"]
    Post --> SecretCheck{"CLERK_WEBHOOK_SIGNING_SECRET configured?"}
    SecretCheck -->|NO| Err500["500 Internal Server Error"]
    SecretCheck -->|YES| RawCheck{"req.rawBody present?"}
    RawCheck -->|NO| Err400A["400 Missing raw request body"]
    RawCheck -->|YES| Verify["verifyWebhook via @clerk/backend/webhooks"]
    Verify -->|Invalid signature| Err400B["400 Invalid webhook signature"]
    Verify -->|Valid| Switch{"evt.type"}

    Switch -->|"user.created / user.updated"| RoleCheck{"public_metadata.role === 'admin'?"}
    RoleCheck -->|NO| Ignored["200 OK (action: ignored)"]
    RoleCheck -->|YES| Upsert["prisma.user.upsert (sync email, name, barangayId, status)"]
    Upsert --> Synced["200 OK (action: synced)"]

    Switch -->|"user.deleted"| DeleteAdmin["prisma.user.deleteMany where id and role = 'admin'"]
    DeleteAdmin -->|"count > 0"| Deleted["200 OK (action: deleted)"]
    DeleteAdmin -->|"count === 0"| Ignored

    Switch -->|"Other events"| Ignored
```

---

## 📍 Endpoint Specification

### `POST /webhooks/clerk`

* **Auth:** `@Public()` — bypasses `ClerkAuthGuard` (verified solely via Svix headers and `CLERK_WEBHOOK_SIGNING_SECRET`).
* **Required Headers:** `svix-id`, `svix-timestamp`, `svix-signature`
* **Success Responses (`200 OK`):**

```json
{
  "success": true,
  "data": {
    "received": true,
    "action": "synced",
    "userId": "user_2bX9K4M2P7Q1"
  },
  "timestamp": "2026-12-04T04:00:00.000Z"
}
```

Possible `action` values: `"synced"`, `"deleted"`, `"ignored"`.

* **Error Responses:**
  * `400 Bad Request`: Missing `req.rawBody` or invalid `svix-signature`.
  * `500 Internal Server Error`: `CLERK_WEBHOOK_SIGNING_SECRET` is not configured.

---

## 📋 Event Handling Matrix

| Clerk Event | Filter Condition | PostgreSQL Operation | Idempotency / Retry Behavior |
| :--- | :--- | :--- | :--- |
| **`user.created`** | `public_metadata.role === 'admin'` | `prisma.user.upsert` (validates `barangayId` against `barangays` table; defaults `status` to `'active'` if omitted) | Safe on Svix retries and when `POST /superadmin/admins` already created the row |
| **`user.updated`** | `public_metadata.role === 'admin'` | `prisma.user.updateMany` (updates existing rows only; ignores stale updates for deleted admins so they are never recreated) | Safe on Svix retries and when `POST /admin/change-password` updates `status` |
| **`user.deleted`** | Admin exists in PostgreSQL (`role === 'admin'`) | Hard-deletes admin in PostgreSQL; if no other admin remains in `admin.barangayId`, cascade-deletes that barangay's operators from Clerk + PostgreSQL | Safe on retries; returns `action: "ignored"` if already deleted or non-admin |
| **Any other event** | — | None | Returns `200 OK` (`action: "ignored"`) |

---

## 🛠️ Setup & Operations

Clerk isolates **Development** and **Production** into separate instances. Each instance must have its own webhook endpoint and `CLERK_WEBHOOK_SIGNING_SECRET`.

### Local Development (Per-Developer Relay)

Normal local development with `ENABLE_DEV_AUTH_BYPASS=true` does **not** require `CLERK_WEBHOOK_SIGNING_SECRET`. When you want to test Clerk Dashboard edits/deletes against your local database:

1. **Generate a personal relay token** (run once and save it):
   ```powershell
   pnpm dlx clerk@latest webhooks token
   ```
2. **Start your local listener** (prints your personal `https://webhooks.clerk.com/in/...` relay URL):
   ```powershell
   pnpm dlx clerk@latest webhooks listen --token "<your-saved-token>" --forward-to http://localhost:3000/webhooks/clerk
   ```
3. **Register in Clerk Dashboard (Development instance):**
   - Go to **Configure → Webhooks → Add Endpoint**.
   - Paste your personal relay URL (each collaborator can register their own endpoint without conflict).
   - Subscribe to `user.created`, `user.updated`, and `user.deleted`.
4. **Save the Dev Signing Secret in `.env.local`** (gitignored):
   ```env
   CLERK_WEBHOOK_SIGNING_SECRET=whsec_...
   ```
5. **Restart the backend** (`pnpm start:local`) so `ConfigModule` loads the secret.

### Production (Render)

1. Deploy `sagana-backend` to Render so `POST /webhooks/clerk` is publicly reachable.
2. In **Clerk Dashboard**, switch to the **Production** instance → **Configure → Webhooks → Add Endpoint**.
3. Set **Endpoint URL** to `https://<your-prod-api-domain>/webhooks/clerk` and subscribe to `user.created`, `user.updated`, and `user.deleted`.
4. Copy the Production **Signing Secret** (`whsec_...`) and add `CLERK_WEBHOOK_SIGNING_SECRET` in **Render → Environment** (without quotes).
5. Send a test event from the endpoint's **Testing** tab in Clerk Dashboard and confirm `200 OK`.

---

## 🩺 Troubleshooting

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| **`400 Invalid webhook signature`** | Wrong `whsec_...` (e.g., Dev secret in Prod, or quotes around value in Render UI) | Copy the exact `whsec_...` from the matching Clerk instance without quotes and restart |
| **`500 CLERK_WEBHOOK_SIGNING_SECRET is not configured`** | Env var missing or empty | Set `CLERK_WEBHOOK_SIGNING_SECRET` in `.env.local` or Render Environment |
| **`200 OK` with `action: "ignored"` on `user.created` test** | Clerk's default sample payload has no `public_metadata.role = "admin"` | Expected for non-admin payloads; test with `public_metadata: { "role": "admin" }` or via `POST /superadmin/admins` |
| **No events arriving locally** | `clerk webhooks listen` is not running | Start `clerk webhooks listen` alongside `pnpm start:local` |
