# Changelog

All notable changes to the SAGANA Backend API will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.7.0](https://github.com/likha-innovations/sagana-backend/compare/v0.6.2...v0.7.0) (2026-12-19)


### Added

* **predictions:** integrate Sagana AI batch predictions, 24h scheduler, and latestPrediction ([bd175c3](https://github.com/likha-innovations/sagana-backend/commit/bd175c3fbfacaabae6f512848be1febf2dfbfc0c))
* **predictions:** integrate Sagana AI batch predictions, 24h scheduler, and latestPrediction ([957ca76](https://github.com/likha-innovations/sagana-backend/commit/957ca760afd8b7c0cc5a9952dd6269c887bb6560))
* **predictions:** notify barangay operators on phase changes ([f8e4f85](https://github.com/likha-innovations/sagana-backend/commit/f8e4f85a4e03bec75bc0136a4f1541904d8fa0a0))


### Fixed

* align the schema that removes created_at in the payload ([68f1bbb](https://github.com/likha-innovations/sagana-backend/commit/68f1bbb29e7fb229b5c1093d7d240261c85ab821))
* **predictions:** guard cooling follow-up and delete-machines FK ([e1d3838](https://github.com/likha-innovations/sagana-backend/commit/e1d3838d401b9364c31f3d08cb85490a26f970f1))


### Changed

* **predictions:** rename saganaAi schemas and types to prediction ([1731318](https://github.com/likha-innovations/sagana-backend/commit/1731318c5adbb9e780cf27d81b53e43f2d788fd7))

## [0.6.2](https://github.com/likha-innovations/sagana-backend/compare/v0.6.1...v0.6.2) (2026-12-18)


### Fixed

* **auth:** reject deleted accounts with 401 and disconnect sockets ([f8b3b7c](https://github.com/likha-innovations/sagana-backend/commit/f8b3b7c964b8775bb618aa193c3fbf051b6e9027))
* **auth:** reject deleted accounts with 401 and disconnect sockets ([e83a077](https://github.com/likha-innovations/sagana-backend/commit/e83a07751debbbe7504c53596c3e194e34f7aa9a))
* **auth:** reject deleted accounts with 401 and disconnect sockets ([7e06922](https://github.com/likha-innovations/sagana-backend/commit/7e06922ab7bdc93c711bb4c3bffa036b4de6ffd3))

## [0.6.1](https://github.com/likha-innovations/sagana-backend/compare/v0.6.0...v0.6.1) (2026-12-18)


### Fixed

* **users:** ban and unban admins in Clerk on suspend and restore ([6bfa5f2](https://github.com/likha-innovations/sagana-backend/commit/6bfa5f2e786afb158a9cc5e03543d56d2df0db52))
* **users:** ban and unban admins in Clerk on suspend and restore ([949adc7](https://github.com/likha-innovations/sagana-backend/commit/949adc711900e3e1bf26379942e7ae2e9cbadee4))
* **users:** block status toggle on pending admins ([12ff570](https://github.com/likha-innovations/sagana-backend/commit/12ff57013950ac32b7243050355e02f69992636d))
* **users:** block status toggle on pending admins ([3b298c0](https://github.com/likha-innovations/sagana-backend/commit/3b298c013ae0f04d40f951f5807d3f435999ec5c))
* **users:** clarify 409 message for pending admin status toggle ([32281f4](https://github.com/likha-innovations/sagana-backend/commit/32281f4b34d297f41db51504f1d2c7e4bb9c4b1b))

## [0.6.0](https://github.com/likha-innovations/sagana-backend/compare/v0.5.0...v0.6.0) (2026-12-18)


### Added

* add superadmin management endpoints and db migration workflow ([4e87067](https://github.com/likha-innovations/sagana-backend/commit/4e87067515580fd54c7da58e8ec6d3876c972494))
* **audit-logs:** add optional entityId query filter ([95ba452](https://github.com/likha-innovations/sagana-backend/commit/95ba45217cbdad854a89d8d29b4b56e343179838)), closes [#137](https://github.com/likha-innovations/sagana-backend/issues/137)
* **auth:** block suspended accounts in auth and admin guards ([7377165](https://github.com/likha-innovations/sagana-backend/commit/737716599c7815e78ea274f51c38eb5dd0be7b0b))
* **machines:** add superadmin machine allocation and enrich responses ([abb2679](https://github.com/likha-innovations/sagana-backend/commit/abb2679cf666a23eca69dd91a42aac95123425fc)), closes [#136](https://github.com/likha-innovations/sagana-backend/issues/136)
* **prisma:** add user archivedAt and machine actor relations ([9bf8960](https://github.com/likha-innovations/sagana-backend/commit/9bf8960056562086221f40a63a6e90deda5647b9))
* **superadmin:** add admin management, machine allocation, and audit entityId filter ([6e2cf0b](https://github.com/likha-innovations/sagana-backend/commit/6e2cf0bca3fc150f7661391f6348a2028c1f39bb))
* **users:** add superadmin admin edit, status, and reset-password endpoints ([0c10e04](https://github.com/likha-innovations/sagana-backend/commit/0c10e04568dd4c57b656d1b5cd75b10d7c24c4c1)), closes [#134](https://github.com/likha-innovations/sagana-backend/issues/134)


### Fixed

* **machines:** use case-insensitive MAC lookup and atomic restore ([2cc59fe](https://github.com/likha-innovations/sagana-backend/commit/2cc59fec6fd55a13434d34b876b3be3d96500e3c))
* **superadmin:** harden auth, machine provisioning, and prod db migrate ([4ad4487](https://github.com/likha-innovations/sagana-backend/commit/4ad448799217cdf760e8c98fffcdb9329523cd4d))
* **telemetry:** block suspended sockets and add disconnectUser ([a4404b0](https://github.com/likha-innovations/sagana-backend/commit/a4404b013f3bf5e902a308a41850542ca660bb72))
* **users:** harden admin sync, socket disconnect, and pending reset session check ([d4edc1a](https://github.com/likha-innovations/sagana-backend/commit/d4edc1a7bdf92df7094d43c9a08e638b8e0cfc0d))


### Changed

* **machines:** remove machine actor columns in favor of audit logs ([76b936b](https://github.com/likha-innovations/sagana-backend/commit/76b936b43cfeeb374f55aa4565454d73ff0b58da))
* **superadmin:** trim redundant guard check, Clerk getUser calls, and MAC regex ([90c4eb4](https://github.com/likha-innovations/sagana-backend/commit/90c4eb4b9b4ba7b5f1724a5f2692a7f5422ee67f))

## [0.5.0](https://github.com/likha-innovations/sagana-backend/compare/v0.4.0...v0.5.0) (2026-12-11)


### Added

* **audit-logs:** use AD-prefixed 8-char IDs ([acc1422](https://github.com/likha-innovations/sagana-backend/commit/acc14226acc8b1408e76e85cddfb8aaf20419b2b))
* **barangays:** add superadmin barangay CRUD endpoints ([f0c0cc3](https://github.com/likha-innovations/sagana-backend/commit/f0c0cc367e20f77e9373c941252c12640ab42f86))
* **barangays:** add superadmin create barangay endpoint ([825d633](https://github.com/likha-innovations/sagana-backend/commit/825d633c3c94c4687b99c9f6b59f583dec62ed20))
* **emissions:** add admin-only barangay methane avoidance calculation ([35ef24d](https://github.com/likha-innovations/sagana-backend/commit/35ef24dca5dea7092958116d42ed69b650e35f0d))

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
