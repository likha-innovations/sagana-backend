export interface ExtractedSensorMetrics {
  temperature: number | null;
  moisture: number | null;
  oxygen: number | null;
  co2: number | null;
}

export interface ExtractedSensorDetails {
  temperature: {
    left: number | null;
    middle: number | null;
    right: number | null;
  };
  ambient: {
    temperature: number | null;
    humidity: number | null;
  };
  moisture: {
    left: number | null;
    right: number | null;
  };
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
  const tempObj = asRecord(payload.temperature);
  const moistureObj = asRecord(payload.moisture);
  const scd41 = asRecord(payload.scd41);

  const pileTemps = tempObj
    ? [tempObj.left, tempObj.middle, tempObj.right]
    : [ds18b20?.probe1, ds18b20?.probe2, ds18b20?.probe3];

  const temperature =
    asNumber(payload.temperature) ?? averageNumbers(pileTemps);

  const moisture =
    asNumber(payload.moisture) ??
    averageNumbers([moistureObj?.left, moistureObj?.right]) ??
    averageNumbers([moistureObj?.sensor1, moistureObj?.sensor2]);

  const oxygen = asNumber(payload.oxygen) ?? asNumber(payload.o2);

  const co2 =
    asNumber(payload.co2) ?? asNumber(scd41?.co2) ?? asNumber(scd41?.co2_ppm);

  return { temperature, moisture, oxygen, co2 };
}

export function extractSensorDetails(
  rawPayload: unknown,
): ExtractedSensorDetails {
  const payload = asRecord(rawPayload);
  const ds18b20 = asRecord(payload?.ds18b20);
  const bme280 = asRecord(payload?.bme280);
  const ambient = asRecord(payload?.ambient);
  const tempObj = asRecord(payload?.temperature);
  const moistureObj = asRecord(payload?.moisture);

  return {
    temperature: {
      left: asNumber(tempObj?.left) ?? asNumber(ds18b20?.probe1),
      middle: asNumber(tempObj?.middle) ?? asNumber(ds18b20?.probe2),
      right: asNumber(tempObj?.right) ?? asNumber(ds18b20?.probe3),
    },
    ambient: {
      temperature: asNumber(ambient?.temperature) ?? asNumber(bme280?.temp),
      humidity: asNumber(ambient?.humidity) ?? asNumber(bme280?.humidity),
    },
    moisture: {
      left: asNumber(moistureObj?.left) ?? asNumber(moistureObj?.sensor1),
      right: asNumber(moistureObj?.right) ?? asNumber(moistureObj?.sensor2),
    },
  };
}

const LIVE_STATE_KEYS = ['doors', 'actuators', 'automation'] as const;

export function pickSensorPayload(
  rawPayload: unknown,
): Record<string, unknown> {
  const payload = asRecord(rawPayload);
  if (!payload) return {};
  const result: Record<string, unknown> = {};

  if ('oxygen' in payload || 'o2' in payload) {
    result.oxygen = payload.oxygen ?? payload.o2 ?? null;
  }

  const scd41 = asRecord(payload.scd41);
  if ('co2' in payload || scd41) {
    result.co2 = payload.co2 ?? scd41?.co2 ?? scd41?.co2_ppm ?? null;
  }

  const ambient = asRecord(payload.ambient);
  const bme280 = asRecord(payload.bme280);
  if (ambient || bme280) {
    result.ambient = {
      temperature: ambient?.temperature ?? bme280?.temp ?? null,
      humidity: ambient?.humidity ?? bme280?.humidity ?? null,
    };
  }

  const tempObj = asRecord(payload.temperature);
  const ds18b20 = asRecord(payload.ds18b20);
  if (tempObj || ds18b20) {
    result.temperature = {
      left: tempObj?.left ?? ds18b20?.probe1 ?? null,
      middle: tempObj?.middle ?? ds18b20?.probe2 ?? null,
      right: tempObj?.right ?? ds18b20?.probe3 ?? null,
    };
  } else if ('temperature' in payload) {
    result.temperature = payload.temperature;
  }

  const moistureObj = asRecord(payload.moisture);
  if (moistureObj) {
    result.moisture = {
      left: moistureObj.left ?? moistureObj.sensor1 ?? null,
      right: moistureObj.right ?? moistureObj.sensor2 ?? null,
    };
  } else if ('moisture' in payload) {
    result.moisture = payload.moisture;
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
  const nowIso = new Date().toISOString();
  result.updatedAt = nowIso;

  const automation = asRecord(payload.automation);
  const actuators = asRecord(payload.actuators);
  if (
    asNumber(automation?.aeration_remaining_ms) !== null ||
    asNumber(actuators?.blower_remaining_ms) !== null
  ) {
    result.aerationUpdatedAt = nowIso;
  }

  return result;
}
