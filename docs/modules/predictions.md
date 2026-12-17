# Batch Predictions (Sagana AI)

The Predictions module (`src/modules/predictions/`) integrates `sagana-backend` with the stateless `sagana-ai` service (`POST /predict/batch`) to classify composting phases, estimate remaining cooling days, and detect harvest stabilization.

---

## Payload & Scheduling Rules

### General Rule (24-Hour Per-Batch Cron)
- `PredictionSchedulerService` runs a global `@Cron('*/15 * * * *')` check via `@nestjs/schedule`.
- Eligible batches must satisfy: `status === 'active'`, `completionDate === null`, and `machine.removedAt === null`.
- A batch is due when `now - (lastPrediction.createdAt ?? batch.startDate) >= 24h`.
- Due batches execute sequentially (one at a time) to avoid concurrent CPU spikes on `sagana-ai`.
- Predictions stop automatically when a batch is completed or its machine is removed.

### Rule 1 (Mesophilic or Thermophilic)
- Queries `sensor_readings` from `max(batch.startDate, now - 24h)` to `now`.
- Downsamples to 1 reading per UTC hour bucket (keeping the latest valid reading per hour, ~24 readings / ~5 KB).

### Rule 2 (Cooling)
- Queries `sensor_readings` from `batch.startDate` to `now` (full Day 1 to current hourly history).
- Pure 60-minute cadence (`reading_interval_minutes: 60`) so Model 2 has the complete batch trajectory for cooling ETA curve fitting and Model 3 has continuous stabilization windows.

### Cooling Transition Follow-Up
- When a Rule 1 (24h) call predicts `cooling` for the first time, `PredictionsService` immediately runs a Rule 2 full-history (`batch.startDate` to `now`) call before saving so Model 2 produces a full-history ETA right away.

---

## Sensor Payload Mapping

Each reading in `readings[]` is mapped from `SensorReading.payload`:
- `timestamp_utc`: `recordedAt.toISOString()` (sorted ascending, deduplicated by UTC hour bucket)
- `temperature_left`, `temperature_middle`, `temperature_right`: `payload.temperature.{left,middle,right}` (°C, `-10..100`)
- `oxygen`: `payload.oxygen` (% O2, `0..100`)
- `co2`: `payload.co2` (ppm, `0..100000`)
- `moisture`: average of `moisture.left` and `moisture.right` rounded to 2 decimal places (%, `0..100`)
- `ambient_temperature_c`: `payload.ambient.temperature` (°C, `-10..60`)

Incomplete or out-of-range rows are dropped before sending.

---

## Persistence, Phases & Notifications

1. **Audit Storage (`batch_predictions`):** Every run is saved in `batch_predictions` (`PR`-prefixed ID), including `guarded` or `insufficient_data` responses.
2. **Forward-Only Phase Transitions (`composting_phases`):** When `status === 'valid'` and `predicted_phase` advances forward (`Mesophilic Phase` -> `Thermophilic Phase` -> `Cooling Phase`), the previous active phase is marked `completed` and the new phase is inserted as `active` in one transaction.
3. **One-Time Harvest Ready Alert:** When `is_stabilized === true`, `NotificationsService.create` sends at most one `type: 'batch'` (`metadata.eventType: 'BATCH_STABILIZED'`) notification per batch (persisted and broadcast over WebSocket).
4. **Batch API Exposure:** `GET /batches` and `GET /batches/:id` include `latestPrediction` (or `null` before the first prediction).

---

## Endpoints & Bruno QA

| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| **`POST`** | `/batches/:id/predict` | Admin / Superadmin | Manually runs prediction for an active batch (rejects completed batches with `400`). |

- **Bruno request:** `bruno/prediction/Trigger Prediction.bru` (set `token: dev_admin` in `Local.bru` when testing locally).

---

## Environment & Fallback Behavior

| Variable | Required | Notes |
| :--- | :--- | :--- |
| `SAGANA_AI_URL` | Optional | Base URL of `sagana-ai` (e.g. `https://ai.sagana.likhainnovations.tech`) |
| `SAGANA_AI_API_KEY` | Optional | Sent as `X-API-Key` header |

- **Timeout & Retry:** `PredictionsClientService` uses native `fetch` with a `60_000 ms` timeout and retries once after `10_000 ms` on HTTP `503` (Render cold start). Network errors and timeouts throw `503 ServiceUnavailableException`.
- **Cron Resilience:** Failed scheduled runs are logged without writing a `batch_predictions` row, so the batch automatically retries on the next 15-minute cron tick.
- **Mobile Fallback:** `GET /batches` reads only Postgres and never calls `sagana-ai`. If AI is unreachable, mobile keeps the last saved phase or falls back to `"Composting"` / `"Phase unavailable"`.
