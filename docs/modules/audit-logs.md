# Audit Logs

The **Audit Logs Module** provides a lean, append-only accountability trail ("who did what and when") for critical mutations across the system. Logs are written automatically on the backend via `@Audit()` and `AuditInterceptor`, and exposed read-only through `GET /audit-logs`.

---

## 🏗️ Architecture & Data Flow

```mermaid
flowchart TD
    subgraph WritePath ["✍️ Automatic Write Path (Backend-Only)"]
        MutClient["Client Mutation<br/>(POST / PATCH / DELETE)"]
        Guard["ClerkAuthGuard<br/>(Hydrates req.user)"]
        Ctrl["@Audit() Controller Method"]
        Interceptor["AuditInterceptor<br/>(Runs on success only, strips secrets)"]
        SvcWrite["AuditLogsService.log()"]
    end

    subgraph ReadPath ["🔍 Read Path (Admin & Superadmin)"]
        AdminClient["Admin / Superadmin UI"]
        ReadCtrl["GET /audit-logs<br/>(@AdminOnly)"]
        SvcRead["AuditLogsService.findAll()<br/>(Enforces role & barangay scope)"]
    end

    DB[(PostgreSQL<br/>audit_logs table)]

    MutClient --> Guard --> Ctrl --> Interceptor --> SvcWrite --> DB
    AdminClient --> ReadCtrl --> SvcRead --> DB
```

---

## 🗄️ Database Model (`audit_logs`)

Stored in PostgreSQL via Prisma **without foreign key constraints** on `actorId` or `barangayId`. Keeping them as plain indexed string columns ensures deleting a user or barangay never fails or erases historical `actorId`/`barangayId` values (queries still enrich active users/barangays and return `null` for deleted ones):

| Field | Type | Attributes | Description |
| :--- | :--- | :--- | :--- |
| `id` | `String` | `@id @default(cuid())` | Unique audit log identifier (`audit_log_id`; `AD-<8 chars>` generated via `src/core/utils/ids.ts`, `@default(cuid())` fallback in Prisma) |
| `actorId` | `String?` | Indexed, Nullable | Immutable Clerk User ID of the actor (retained if user is deleted) |
| `actorRole` | `String` | | Role snapshot at the time of action (`operator \| admin \| superadmin`) |
| `barangayId` | `String?` | Indexed, Nullable | Target barangay ID (`null` for global superadmin actions; retained if deleted) |
| `action` | `String` | | Verb-noun action key (e.g. `machine.update`, `batch.create`) |
| `entityType` | `String` | | Target resource type (`machine \| batch \| user \| barangay \| feedstock`) |
| `entityId` | `String?` | Nullable | Target record ID |
| `description` | `String` | | Human-readable summary for activity feeds |
| `details` | `Json?` | Nullable | Optional sanitized request payload when extra context is needed |
| `createdAt` | `DateTime` | `@default(now())` | Creation timestamp |

### Indexes
- `@@index([barangayId, actorRole, createdAt(sort: Desc)])` — Accelerates barangay admin and role-filtered feeds.
- `@@index([actorId, createdAt(sort: Desc)])` — Accelerates historical lookups by actor ID (including deleted users).
- `@@index([entityType, entityId, createdAt(sort: Desc)])` — Accelerates per-machine, per-batch, or per-user timelines.
- `@@index([createdAt(sort: Desc)])` — Accelerates global superadmin chronological pagination.

---

## 📍 REST API Endpoint (`GET /audit-logs`)

Append-only: only `GET /audit-logs` is exposed (`POST`, `PATCH`, and `DELETE` are intentionally absent). Protected by `@AdminOnly()`.

### Role & Barangay Scoping

| Caller Role | Allowed Scope |
| :--- | :--- |
| **`operator`** | Blocked (`403 Forbidden`) |
| **`admin`** | Locked to `req.user.barangayId` and `actorRole IN ('operator', 'admin')` (client-supplied `barangayId` is ignored; `actorRole=superadmin` returns empty) |
| **`superadmin`** | Unrestricted across all barangays and roles (`barangayId=global` filters `barangay_id IS NULL`) |

### Query Parameters

| Param | Type | Description |
| :--- | :--- | :--- |
| `barangayId` | `string` | Superadmin only: filter by barangay ID, or `"global"` for unscoped actions |
| `actorRole` | `operator \| admin \| superadmin` | Filter by actor role (`superadmin` hidden from barangay admins) |
| `actorId` | `string` | Filter by actor Clerk User ID |
| `action` | `string` | Filter by action key (e.g. `machine.update`) |
| `entityType` | `string` | Filter by entity type (`machine`, `batch`, `user`, `barangay`, `feedstock`) |
| `from` / `to` | `ISO DateTime` | Filter `createdAt` range |
| `limit` / `offset` | `number` | Pagination (`limit` 1–200 default `50`; `offset` default `0`) |

**Response (`data`):** `{ items, total, limit, offset }`, ordered newest first, with `actor` (`id`, `firstName`, `lastName`, `email`, `role`) and `barangay` (`id`, `name`) included.

---

## ✅ Audited Critical Endpoints

Only critical state-changing operations are decorated with `@Audit(...)`. Read-only `GET` routes, notification read/click endpoints, raw MQTT telemetry ticks, `POST /barangays/validate-code`, and webhooks are intentionally excluded.

| Route | Action Key | `entityType` | Captures `details`? |
| :--- | :--- | :--- | :--- |
| `POST /barangays/code/rotate` | `barangay.code_rotate` | `barangay` | No |
| `POST /batches` | `batch.create` | `batch` | Yes |
| `POST /batches/:id/finish` | `batch.finish` | `batch` | Yes |
| `POST /machines/register` | `machine.register` | `machine` | Yes |
| `PATCH /machines/:id` | `machine.update` | `machine` | Yes |
| `DELETE /machines/:id` | `machine.remove` | `machine` | No |
| `POST /telemetry/devices/:deviceId/command` | `machine.command` | `machine` | Yes |
| `PATCH /operators/:id/status` | `operator.status_update` | `user` | Yes |
| `DELETE /operators/:id` | `operator.delete` | `user` | No |
| `POST /admin/change-password` | `admin.change_password` | `user` | No (secrets never logged) |
| `POST /me/barangay-code` | `operator.barangay_assign` | `barangay` | No |
| `POST /superadmin/admins` | `admin.create` | `user` | Yes (passwords stripped) |
| `DELETE /superadmin/admins/:id` | `admin.delete` | `user` | No |

---

## 🛠️ Developer Usage

### Standard HTTP Endpoints (`@Audit()`)
Attach `@Audit(...)` from `src/core/decorators/audit.decorator.ts` to any new critical mutation controller method:

```typescript
@Patch(':id')
@Audit({
  action: 'machine.update',
  entityType: 'machine',
  description: 'Updated machine settings or automation',
  includeBody: true, // NEVER set true on password/token/credential routes
})
```

### Non-HTTP / Custom Flows (`AuditLogsService.log()`)
For background or multi-step flows outside HTTP controllers, inject `AuditLogsService` and call `this.auditLogsService.log(...)` directly. `AuditLogsService.log()` catches and logs DB errors as warnings so auditing never breaks primary operations.

---

## 📬 Bruno Collection
Requests are documented under [bruno/audit-logs/](../../bruno/audit-logs/):
- `List Audit Logs.bru`
