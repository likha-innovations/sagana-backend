import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { LoggerService } from '../../core/logger/logger.service';
import {
  buildBatchPredictionRequest,
  buildHourlyReadings,
} from './prediction-payload.util';
import { PredictionsClientService } from './predictions-client.service';

function makePayload(overrides: Record<string, unknown> = {}) {
  return {
    temperature: { left: 40, middle: 42, right: 41 },
    oxygen: 15.2,
    co2: 800,
    moisture: { left: 55.1, right: 56.2 },
    ambient: { temperature: 28.5, humidity: 70 },
    ...overrides,
  };
}

describe('prediction-payload.util', () => {
  it('averages moisture.left/right, drops incomplete rows, and keeps latest per UTC hour', () => {
    const rows = [
      {
        recordedAt: new Date('2026-11-15T18:10:00.000Z'),
        payload: makePayload({ co2: 500 }),
      },
      {
        recordedAt: new Date('2026-11-15T18:50:00.000Z'),
        payload: makePayload({ co2: 650 }),
      },
      {
        recordedAt: new Date('2026-11-15T19:15:00.000Z'),
        payload: makePayload({ ambient: { humidity: 70 } }),
      },
      {
        recordedAt: new Date('2026-11-15T20:05:00.000Z'),
        payload: makePayload({ co2: 720 }),
      },
    ];

    const readings = buildHourlyReadings(rows);
    expect(readings).toHaveLength(2);
    expect(readings[0]).toEqual({
      timestamp_utc: '2026-11-15T18:50:00.000Z',
      temperature_left: 40,
      temperature_middle: 42,
      temperature_right: 41,
      oxygen: 15.2,
      co2: 650,
      moisture: 55.65,
      ambient_temperature_c: 28.5,
    });
    expect(readings[1].timestamp_utc).toBe('2026-11-15T20:05:00.000Z');
  });

  it('filters out readings before batch startDate and returns null when empty', () => {
    const startDate = new Date('2026-11-15T19:00:00.000Z');
    const beforeOnly = [
      {
        recordedAt: new Date('2026-11-15T18:00:00.000Z'),
        payload: makePayload(),
      },
    ];
    expect(
      buildBatchPredictionRequest('CB1', startDate, beforeOnly),
    ).toBeNull();

    const valid = buildBatchPredictionRequest('CB1', startDate, [
      ...beforeOnly,
      {
        recordedAt: new Date('2026-11-15T19:30:00.000Z'),
        payload: makePayload(),
      },
    ]);
    expect(valid).toEqual({
      batch_id: 'CB1',
      batch_start_date_utc: '2026-11-15T19:00:00.000Z',
      reading_interval_minutes: 60,
      readings: [
        expect.objectContaining({ timestamp_utc: '2026-11-15T19:30:00.000Z' }),
      ],
    });
  });
});

describe('PredictionsClientService', () => {
  const logger = { error: jest.fn() } as unknown as LoggerService;
  const makeConfig = (values: Record<string, string | undefined>) =>
    ({ get: (key: string) => values[key] }) as unknown as ConfigService;

  const sampleRequest = {
    batch_id: 'CB1',
    batch_start_date_utc: '2026-11-15T18:00:00.000Z',
    reading_interval_minutes: 60,
    readings: [
      {
        timestamp_utc: '2026-11-15T18:00:00.000Z',
        temperature_left: 40,
        temperature_middle: 42,
        temperature_right: 41,
        oxygen: 15.2,
        co2: 650,
        moisture: 55.65,
        ambient_temperature_c: 28.5,
      },
    ],
  };

  const sampleResponse = {
    predicted_phase: 'cooling',
    batch_id: 'CB1',
    machine_id: null,
    confidence_score: 0.91,
    status: 'valid',
    reason: 'prediction_generated',
    estimated_cooling_days_remaining: 3.5,
    is_stabilized: false,
    created_at: '2026-11-30T18:55:00.000Z',
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('throws ServiceUnavailableException when AI env vars are missing', async () => {
    const client = new PredictionsClientService(makeConfig({}), logger);
    expect(client.isConfigured()).toBe(false);
    await expect(client.predictBatch(sampleRequest)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('parses valid 200 response', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify(sampleResponse), { status: 200 }),
      );
    const client = new PredictionsClientService(
      makeConfig({
        SAGANA_AI_URL: 'https://ai.example.com',
        SAGANA_AI_API_KEY: 'secret',
      }),
      logger,
    );

    const result = await client.predictBatch(sampleRequest);
    expect(result).toEqual(sampleResponse);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('retries once on 503 and succeeds on second attempt', async () => {
    jest.spyOn(global, 'setTimeout').mockImplementation((fn: () => void) => {
      fn();
      return 0 as unknown as NodeJS.Timeout;
    });
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response('warming', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(sampleResponse), { status: 200 }),
      );

    const client = new PredictionsClientService(
      makeConfig({
        SAGANA_AI_URL: 'https://ai.example.com',
        SAGANA_AI_API_KEY: 'secret',
      }),
      logger,
    );

    const result = await client.predictBatch(sampleRequest);
    expect(result.predicted_phase).toBe('cooling');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('throws BadGatewayException on 422', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response('validation failed', { status: 422 }));
    const client = new PredictionsClientService(
      makeConfig({
        SAGANA_AI_URL: 'https://ai.example.com',
        SAGANA_AI_API_KEY: 'secret',
      }),
      logger,
    );

    await expect(client.predictBatch(sampleRequest)).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });

  it('maps fetch timeout or network failure to ServiceUnavailableException', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('ETIMEDOUT'));
    const client = new PredictionsClientService(
      makeConfig({
        SAGANA_AI_URL: 'https://ai.example.com',
        SAGANA_AI_API_KEY: 'secret',
      }),
      logger,
    );

    await expect(client.predictBatch(sampleRequest)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
