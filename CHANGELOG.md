# Changelog

All notable changes to the SAGANA Backend API will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.5.0](https://github.com/likha-innovations/sagana-backend/compare/v0.4.0...v0.5.0) (2026-12-11)


### Added

* **audit-logs:** use AD-prefixed 8-char IDs ([3ea69e1](https://github.com/likha-innovations/sagana-backend/commit/3ea69e1de78a8d30eac35d7fadf2129b6aace4d5))
* **audit-logs:** use AD-prefixed 8-char IDs ([acc1422](https://github.com/likha-innovations/sagana-backend/commit/acc14226acc8b1408e76e85cddfb8aaf20419b2b))
* **barangays:** add superadmin barangay CRUD endpoints ([f5668c2](https://github.com/likha-innovations/sagana-backend/commit/f5668c2aa6f93ad0f9d978dba2eecda1707f8b14))
* **barangays:** add superadmin barangay CRUD endpoints ([f0c0cc3](https://github.com/likha-innovations/sagana-backend/commit/f0c0cc367e20f77e9373c941252c12640ab42f86))
* **barangays:** add superadmin create barangay endpoint ([b96a5cb](https://github.com/likha-innovations/sagana-backend/commit/b96a5cbac96d835cd97736c3aa64e39da546498c))
* **barangays:** add superadmin create barangay endpoint ([825d633](https://github.com/likha-innovations/sagana-backend/commit/825d633c3c94c4687b99c9f6b59f583dec62ed20))
* **emissions:** add admin-only barangay methane avoidance calculation ([7fe6938](https://github.com/likha-innovations/sagana-backend/commit/7fe693809a196313468cb16fe569612eb913f4ef))
* **emissions:** add admin-only barangay methane avoidance calculation ([35ef24d](https://github.com/likha-innovations/sagana-backend/commit/35ef24dca5dea7092958116d42ed69b650e35f0d))


### Fixed

* **ci:** address CodeRabbit review comments on release workflows ([520b202](https://github.com/likha-innovations/sagana-backend/commit/520b20213a0a428e37c3abbd3f16a6c95ff643be))

## [0.4.0] - 2026-12-11

### Added
- **Role-Scoped Audit Logging (#110)**: Added `audit_logs` table with immutable `actorId`, `@Audit()` decorator, global `AuditInterceptor`, scoped `GET /audit-logs` endpoint, Bruno request, and VitePress docs/skill.
- **Operator Profile Management & Pending Admin Activation (#109, #111)**: Added `PATCH /operators/:id` for operator profile updates and made `currentPassword` optional for pending admin activation.
- **Offline Telemetry Backfill & Dev Startup (#112)**: Added offline telemetry backfill with `recordedAt` deduplication, probe-only temperature averaging, overview `doors` exposure, and `start:dev` auto Docker/Postgres startup script.
- Request context hydration in `ClerkAuthGuard`: populates `request.user` with `RequestUser` (`id`, `role`, `barangayId`, `status`) at the authentication boundary (#59).
- `@CurrentUser()` parameter decorator in `src/core/decorators/current-user.decorator.ts` supporting full user injection or single-field extraction.
- Global typing augmentation in `src/core/types/auth.types.ts` for Express `Request.user`.
- Compost batch creation and sensor reading endpoints for active composting cycles.
- **Hierarchical RBAC & Superadmin Provisioning (#102)**: Added hierarchical role guards, barangay scope helper with `barangayId` query scoping across modules, superadmin admin provisioning, password activation (`POST /admin/change-password`), and `dev_superadmin` dev-auth bypass.
- **Clerk Admin Webhooks & User Deletion (#105)**: Added Clerk admin webhook ingestion and user delete endpoints with cascade deletion of barangay operators when the last admin is deleted.
- **Branded Admin Invite Emails (#103)**: Added branded HTML admin invite email template with inline banner assets and guarded template/asset error handling.
- **Notifications & Consolidated Automation Logs (#71, #73, #86)**: Added `notifications` entity with composite indexes, REST API, Bruno collection, deduplicated offline/back-online alerts, door and physical collection button warnings, and consolidated blower/sprinkler automation logs with machine-scoped filtering.
- **Device Twin & Aeration Sync (#86, #89)**: Added `machines.configuration` device twin, `serverTime` and `targetEndTime` in machine overview for client clock/countdown sync, and automatic `AERATION_CONFIG` push on MQTT reconnect.
- **JSON Sensor Readings & Hot/Cold Telemetry Path (#94)**: Replaced `telemetry_logs` with JSON-based `sensor_readings` and `machines.live_state`, added hot-path WebSocket / cold-path DB intervals, positional sensor payloads, `BATCH_STATE` firmware sync, prefixed IDs (`ids.ts`), `batchId` pagination (#63), and anomaly/shutdown pending flush (#90).
- **Socket.IO Barangay Rooms (#68)**: Authenticated WebSocket connections and scoped broadcasts to barangay rooms.
- **User Name Split (#100)**: Split `User.name` into `first_name` and `last_name` with backfill migration, Clerk sync, and computed `fullName`.
- **Database & Seed Tooling (#69, #95, #101)**: Added barangay seeding, hourly scientific sensor/automation seed data protecting real records, and `db:migrate:deploy` / `db:migrate:status` scripts.

### Changed
- `AdminGuard` refactored to perform synchronous in-memory role verification against `request.user.role`, eliminating redundant database lookups on admin endpoints (#59).
- Exported `UsersService` from `UsersModule` to support JIT synchronization in auth guard.
- **BREAKING (#86)**: Removed `/api` global route prefix and moved Swagger UI documentation to `/docs`.
- **BREAKING (#94, #98)**: Dropped redundant `machineId` and `macAddress` from `sensor_readings` and removed `userId` from `CompostBatch` and `Notification`.
- **Machine Re-Provisioning (#94)**: Allowed registering a machine without `name` to preserve its existing name on re-provisioning; defaulted newly registered machines to `offline` until MQTT connects.
- **Documentation (#96, #104)**: Synced VitePress docs with RBAC, barangay scoping, schema, notifications, and architecture updates.
- **User Schema Cleanup (#113)**: Dropped unused `verification_status` column from `users`.

### Fixed
- **Admin Delete & Webhook Races (#105)**: Serialized admin cascade delete with webhook sync and prevented stale `user.updated` events from recreating deleted admins.
- **Admin Provisioning Reliability (#102)**: Handled Clerk rollback and pending activation retries.
- **Telemetry & Machine Safety (#68, #71, #88, #94)**: Scoped REST/WebSocket device commands and `join_barangay` to caller's barangay, blocked removing machines with active compost batches, ignored removed machines on telemetry ingestion with `FACTORY_RESET`, bounded `rotateCode` retries, and scoped `attachLatestReadings` to active batches only.
- **Automation & Config Atomicity (#86)**: Preserved legacy automation logs, fixed blower filters, and serialized aeration config updates.
- **Audit Log Swagger Bootstrap (#114)**: Replaced `z.coerce.date()` in `AuditLogQueryDto` with JSON-Schema-safe date strings to fix Zod v4 OpenAPI startup errors.
- **Telemetry Backfill & Aeration Countdown Sync (#112)**: Scoped offline backfill to batch lifetime, restored 1-minute hot-path interval default, and anchored aeration `targetEndTime` to `aerationUpdatedAt` and blower events.

---

## [0.3.0] - 2026-11-03

### Changed
- **BREAKING**: Unified machine mutation request DTOs from `snake_case` to standard `camelCase`:
  - `RegisterMachineDto` now expects `macAddress` and `wifiSsid` (previously `mac_address` and `wifi_ssid`).
  - `UpdateMachineDto` now expects `name` and `wifiSsid` (previously `wifi_ssid`).
- Aligned machine soft-delete status to assign `inactive` instead of offline.

### Fixed
- Prevented silent drop of unknown profile update properties in user controller validation.

---

## [0.2.0] - 2026-10-25

### Added
- **EMQX MQTT Broker Integration**: Ingest real-time sensor streams from topic `sagana/devices/+/telemetry` and status transitions from `sagana/devices/+/status`.
- **Socket.IO Telemetry Gateway**: Real-time event broadcasting to mobile clients (`status`, `machine_added`, `machine_updated`, `machine_removed`, `telemetry`).
- Bidirectional MQTT command dispatch (`sagana/devices/<mac>/commands`) for remote machine renaming and operational actions.
- Machine management endpoints: update name/Wi-Fi (`PATCH /machines/:id`) and soft-delete (`DELETE /machines/:id`).
- Machine re-provisioning flow allowing previously registered devices to reconnect cleanly after NVS wipe.
- Feedstocks catalog endpoint (`GET /feedstocks`) returning active organic waste materials.

### Fixed
- Fixed Prisma JSON casting for dynamic sensor telemetry payloads in `telemetry_logs`.
- Initialized new machines to `offline` until first hardware MQTT ping is received.

---

## [0.1.0] - 2026-10-12

### Added
- **Database Architecture (ERD v2)**: Prisma 7 ORM with Neon PostgreSQL native adapter covering `barangays`, `users`, `machines`, `compost_batches`, `feedstocks`, `sensors`, and `telemetry_logs`.
- **Authentication & User Management**:
  - Global `ClerkAuthGuard` validating Bearer JWTs across protected endpoints.
  - Just-In-Time (JIT) Clerk user synchronization to PostgreSQL on initial login.
  - Svix webhook ingestion endpoint (`POST /webhooks/clerk`) for user lifecycle synchronization.
- **Barangay Scoping**: `GET /barangays` public directory endpoint and barangay-scoped access controls.
- **Developer Tooling**: Swagger UI documentation (`/api/docs`), Compodoc schemas, structured `LoggerService`, and global exception filters with standardized response envelopes.
