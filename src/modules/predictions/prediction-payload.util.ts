import {
  extractSensorDetails,
  extractSensorMetrics,
} from '../telemetry/sensor-payload.util';
import type {
  PredictionBatchRequest,
  PredictionReading,
} from './dto/prediction.dto';

export interface SensorReadingRow {
  recordedAt: Date;
  payload: unknown;
}

function inRange(
  value: number | null,
  min: number,
  max: number,
): value is number {
  return (
    value !== null && Number.isFinite(value) && value >= min && value <= max
  );
}

function toReading(row: SensorReadingRow): PredictionReading | null {
  const details = extractSensorDetails(row.payload);
  const metrics = extractSensorMetrics(row.payload);

  const left = details.temperature.left;
  const middle = details.temperature.middle;
  const right = details.temperature.right;
  const oxygen = metrics.oxygen;
  const co2 = metrics.co2;
  const ambient = details.ambient.temperature;

  const moistLeft = details.moisture.left;
  const moistRight = details.moisture.right;
  const moisture =
    moistLeft !== null && moistRight !== null
      ? Math.round(((moistLeft + moistRight) / 2) * 100) / 100
      : metrics.moisture;

  if (
    !inRange(left, -10, 100) ||
    !inRange(middle, -10, 100) ||
    !inRange(right, -10, 100) ||
    !inRange(oxygen, 0, 100) ||
    !inRange(co2, 0, 100_000) ||
    !inRange(moisture, 0, 100) ||
    !inRange(ambient, -10, 60)
  ) {
    return null;
  }

  return {
    timestamp_utc: row.recordedAt.toISOString(),
    temperature_left: left,
    temperature_middle: middle,
    temperature_right: right,
    oxygen,
    co2,
    moisture,
    ambient_temperature_c: ambient,
  };
}

export function buildHourlyReadings(
  rows: SensorReadingRow[],
): PredictionReading[] {
  const sorted = [...rows].sort(
    (a, b) => a.recordedAt.getTime() - b.recordedAt.getTime(),
  );

  // Keep the latest valid reading per UTC hour bucket to satisfy the 1-hr cadence.
  const byHour = new Map<number, PredictionReading>();
  for (const row of sorted) {
    const reading = toReading(row);
    if (!reading) continue;
    const hourBucket = Math.floor(row.recordedAt.getTime() / 3_600_000);
    byHour.set(hourBucket, reading);
  }

  return Array.from(byHour.values());
}

export function buildBatchPredictionRequest(
  batchId: string,
  startDate: Date,
  rows: SensorReadingRow[],
): PredictionBatchRequest | null {
  const startMs = startDate.getTime();
  const eligible = rows.filter((row) => row.recordedAt.getTime() >= startMs);
  const readings = buildHourlyReadings(eligible);
  if (readings.length === 0) return null;

  return {
    batch_id: batchId,
    batch_start_date_utc: startDate.toISOString(),
    reading_interval_minutes: 60,
    readings,
  };
}
