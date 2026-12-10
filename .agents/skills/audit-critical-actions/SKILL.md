---
name: audit-critical-actions
description: >-
  Use whenever creating or modifying a NestJS controller endpoint or service
  mutation in sagana-backend that performs a critical action (machine or
  automation settings, hardware commands, batch lifecycle, user/operator/admin
  management, barangay management) so it is properly wired into AuditLog via
  @Audit() or AuditLogsService.
---

# Audit Critical Actions (`sagana-backend`)

## 1. Decision Rule: Audit vs. Skip

- **MUST audit:**
  - **Machines & telemetry:** registration, updates/automation settings, removal, MQTT commands.
  - **Batches:** create, finish/complete, status or phase overrides.
  - **Users:** operator status updates, operator/admin deletion, admin creation, password changes, barangay assignment.
  - **Barangays:** create, update, registration code rotation.
- **MUST NOT audit:**
  - `GET` / read-only endpoints.
  - Notification read/click endpoints (`PATCH /notifications/:id/read`, `read-all`).
  - High-frequency raw MQTT telemetry ingestion.
  - Public read/validation checks (`POST /barangays/validate-code`) or webhooks.

## 2. Standard Pattern (HTTP Controllers)

Add `@Audit(...)` from `src/core/decorators/audit.decorator.ts` on the controller method:

```ts
@Patch(':id')
@Audit({
  action: 'machine.update',
  entityType: 'machine',
  description: 'Updated machine settings or automation',
  includeBody: true,
})
```

- **`action`:** `<entity>.<verb>` in snake_case (e.g., `machine.update`, `batch.create`, `operator.status_update`).
- **`entityType`:** `'machine' | 'batch' | 'user' | 'barangay' | 'feedstock'`.
- **`entityIdParam`:** Set when the route parameter is not `:id` (e.g., `entityIdParam: 'deviceId'`).
- **`includeBody`:** Set `true` only when payload context adds value (automation settings, status change, command payload). **NEVER** set `includeBody: true` on password, auth, token, or secret endpoints (`includeBody: false`).

## 3. Escape Hatch (Non-HTTP / Custom Flows)

For background jobs or multi-step flows where controller response/body is insufficient, inject `AuditLogsService` (`src/modules/audit-logs/audit-logs.service.ts`) and call:

```ts
await this.auditLogsService.log({
  actorId: user.id,
  actorRole: user.role,
  barangayId,
  action: '...',
  entityType: '...',
  entityId,
  description: '...',
  details, // optional
});
```

## 4. Invariants

- **Append-only:** Never add `POST`, `PATCH`, or `DELETE` endpoints to `AuditLogsController` (`/audit-logs`). Auditing is backend-written only.
- **Scoping:** `GET /audit-logs` must keep `admin` locked to their own `barangayId` and `actorRole IN ('operator', 'admin')`, while `superadmin` can query all barangays and roles.

## 5. Verification Checklist

1. Confirm `@Audit(...)` is present on every new or modified critical mutation endpoint.
2. Confirm `includeBody` is `false` (or omitted) on any credential/password/token endpoint.
3. Run `pnpm test` to verify controller/interceptor specs pass.
