export interface ExtractedSensorMetrics {
  temperature: number | null;
  moisture: number | null;
  oxygen: number | null;
  co2: number | null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function averageNumbers(values: unknown[]): number | null {
  const nums = values.map(asNumber).filter((n): n is number => n !== null);
  if (nums.length === 0) return null;
  const sum = nums.reduce((acc, n) => acc + n, 0);
  return Math.round((sum / nums.length) * 10) / 10;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function extractSensorMetrics(
  rawPayload: unknown,
): ExtractedSensorMetrics {
  const payload = asRecord(rawPayload);
  if (!payload) {
    return { temperature: null, moisture: null, oxygen: null, co2: null };
  }

  const ds18b20 = asRecord(payload.ds18b20);
  const bme280 = asRecord(payload.bme280);
  const moistureObj = asRecord(payload.moisture);
  const scd41 = asRecord(payload.scd41);

  const temperature =
    asNumber(payload.temperature) ??
    averageNumbers([ds18b20?.probe1, ds18b20?.probe2, ds18b20?.probe3]) ??
    asNumber(bme280?.temp);

  const moisture =
    asNumber(payload.moisture) ??
    averageNumbers([moistureObj?.sensor1, moistureObj?.sensor2]);

  const oxygen = asNumber(payload.oxygen) ?? asNumber(payload.o2);

  const co2 =
    asNumber(payload.co2) ?? asNumber(scd41?.co2) ?? asNumber(scd41?.co2_ppm);

  return { temperature, moisture, oxygen, co2 };
}

const SENSOR_KEYS = [
  'bme280',
  'ds18b20',
  'scd41',
  'o2',
  'moisture',
  'temperature',
  'oxygen',
  'co2',
] as const;
const LIVE_STATE_KEYS = ['doors', 'actuators', 'automation'] as const;

export function pickSensorPayload(
  rawPayload: unknown,
): Record<string, unknown> {
  const payload = asRecord(rawPayload);
  if (!payload) return {};
  const result: Record<string, unknown> = {};
  for (const key of SENSOR_KEYS) {
    if (key in payload) {
      result[key] = payload[key];
    }
  }
  return result;
}

export function pickLiveStatePayload(
  rawPayload: unknown,
): Record<string, unknown> | null {
  const payload = asRecord(rawPayload);
  if (!payload) return null;
  const result: Record<string, unknown> = {};
  let hasAny = false;
  for (const key of LIVE_STATE_KEYS) {
    if (key in payload) {
      result[key] = payload[key];
      hasAny = true;
    }
  }
  if (!hasAny) return null;
  result.updatedAt = new Date().toISOString();
  return result;
}
