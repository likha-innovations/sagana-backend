import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { LoggerService } from '../../core/logger/logger.service';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PredictionsClientService } from './predictions-client.service';
import { PredictionsService } from './predictions.service';

const validPayload = {
  temperature: { left: 40, middle: 42, right: 41 },
  oxygen: 15.2,
  co2: 800,
  moisture: { left: 55, right: 55 },
  ambient: { temperature: 28, humidity: 70 },
};

describe('PredictionsService', () => {
  const compostBatch = { findFirst: jest.fn() };
  const sensorReading = { findMany: jest.fn() };
  const batchPrediction = { create: jest.fn() };
  const compostingPhase = { updateMany: jest.fn(), create: jest.fn() };
  const notification = { findFirst: jest.fn() };
  const notificationsService = { create: jest.fn() };
  const tx = { compostingPhase };
  const prisma = {
    compostBatch,
    sensorReading,
    batchPrediction,
    compostingPhase,
    notification,
    $transaction: (fn: (value: typeof tx) => unknown) => fn(tx),
  };
  const client = { predictBatch: jest.fn() };
  const loggerWarn = jest.fn();
  const logger = { warn: loggerWarn } as unknown as LoggerService;

  const service = new PredictionsService(
    prisma as unknown as PrismaService,
    client as unknown as PredictionsClientService,
    notificationsService as unknown as NotificationsService,
    logger,
  );

  beforeEach(() => jest.resetAllMocks());

  it('throws NotFoundException when batch is missing or machine removed', async () => {
    compostBatch.findFirst.mockResolvedValue(null);
    await expect(service.runForBatch('CB1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects completed batches with BadRequestException', async () => {
    compostBatch.findFirst.mockResolvedValue({
      id: 'CB1',
      status: 'completed',
      completionDate: new Date('2026-11-30T00:00:00Z'),
      startDate: new Date('2026-11-15T00:00:00Z'),
      machine: { id: 'M1', name: 'SAGANA-1', barangayId: 'BR1' },
      compostingPhases: [],
    });

    await expect(service.runForBatch('CB1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(sensorReading.findMany).not.toHaveBeenCalled();
  });

  it('throws BadRequestException when no valid sensor readings exist', async () => {
    compostBatch.findFirst.mockResolvedValue({
      id: 'CB1',
      status: 'active',
      completionDate: null,
      startDate: new Date('2026-11-15T00:00:00Z'),
      machine: { id: 'M1', name: 'SAGANA-1', barangayId: 'BR1' },
      compostingPhases: [],
    });
    sensorReading.findMany.mockResolvedValue([]);

    await expect(service.runForBatch('CB1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(client.predictBatch).not.toHaveBeenCalled();
  });

  it('runs Rule 1 (24h), transitions to Cooling with follow-up Rule 2, and advances phase', async () => {
    const startDate = new Date('2026-11-01T00:00:00Z');
    compostBatch.findFirst.mockResolvedValue({
      id: 'CB1',
      status: 'active',
      completionDate: null,
      startDate,
      machine: { id: 'M1', name: 'SAGANA-1', barangayId: 'BR1' },
      compostingPhases: [{ phaseName: 'Thermophilic Phase', status: 'active' }],
    });
    sensorReading.findMany.mockResolvedValue([
      { recordedAt: new Date('2026-11-15T10:00:00Z'), payload: validPayload },
    ]);
    client.predictBatch
      .mockResolvedValueOnce({
        predicted_phase: 'cooling',
        batch_id: 'CB1',
        machine_id: null,
        confidence_score: 0.9,
        status: 'valid',
        reason: 'prediction_generated',
        estimated_cooling_days_remaining: null,
        is_stabilized: false,
      })
      .mockResolvedValueOnce({
        predicted_phase: 'cooling',
        batch_id: 'CB1',
        machine_id: null,
        confidence_score: 0.94,
        status: 'valid',
        reason: 'prediction_generated',
        estimated_cooling_days_remaining: 4.1,
        is_stabilized: false,
      });
    batchPrediction.create.mockImplementation(({ data }) =>
      Promise.resolve(data),
    );

    const saved = await service.runForBatch('CB1');

    expect(sensorReading.findMany).toHaveBeenCalledTimes(2);
    expect(
      sensorReading.findMany.mock.calls[1][0].where.recordedAt.gte,
    ).toEqual(startDate);
    expect(client.predictBatch).toHaveBeenCalledTimes(2);
    expect(saved.estimatedCoolingDaysRemaining).toBe(4.1);
    expect(compostingPhase.updateMany).toHaveBeenCalledWith({
      where: { batchId: 'CB1', status: 'active' },
      data: { status: 'completed' },
    });
    expect(compostingPhase.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        batchId: 'CB1',
        phaseName: 'Cooling Phase',
        status: 'active',
      }),
    });
    expect(notificationsService.create).toHaveBeenCalledWith({
      barangayId: 'BR1',
      machineId: 'M1',
      batchId: 'CB1',
      type: 'batch',
      severity: 'info',
      title: 'SAGANA-1: Cooling Phase',
      message: 'SAGANA-1 entered Cooling Phase (~5 days remaining).',
      metadata: expect.objectContaining({
        eventType: 'BATCH_PHASE_CHANGED',
        batchId: 'CB1',
        predictedPhase: 'cooling',
        phaseName: 'Cooling Phase',
      }),
    });
  });

  it('keeps initial valid Cooling result when full-history follow-up is non-valid', async () => {
    const startDate = new Date('2026-11-01T00:00:00Z');
    compostBatch.findFirst.mockResolvedValue({
      id: 'CB1',
      status: 'active',
      completionDate: null,
      startDate,
      machine: { id: 'M1', name: 'SAGANA-1', barangayId: 'BR1' },
      compostingPhases: [{ phaseName: 'Thermophilic Phase', status: 'active' }],
    });
    sensorReading.findMany.mockResolvedValue([
      { recordedAt: new Date('2026-11-15T10:00:00Z'), payload: validPayload },
    ]);
    client.predictBatch
      .mockResolvedValueOnce({
        predicted_phase: 'cooling',
        batch_id: 'CB1',
        machine_id: null,
        confidence_score: 0.9,
        status: 'valid',
        reason: 'prediction_generated',
        estimated_cooling_days_remaining: null,
        is_stabilized: false,
      })
      .mockResolvedValueOnce({
        predicted_phase: null,
        batch_id: 'CB1',
        machine_id: null,
        confidence_score: null,
        status: 'guarded',
        reason: 'insufficient_history',
        estimated_cooling_days_remaining: null,
        is_stabilized: false,
      });
    batchPrediction.create.mockImplementation(({ data }) =>
      Promise.resolve(data),
    );

    const saved = await service.runForBatch('CB1');

    expect(client.predictBatch).toHaveBeenCalledTimes(2);
    expect(saved.status).toBe('valid');
    expect(saved.predictedPhase).toBe('cooling');
    expect(compostingPhase.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        batchId: 'CB1',
        phaseName: 'Cooling Phase',
        status: 'active',
      }),
    });
    expect(loggerWarn).toHaveBeenCalledTimes(1);
    expect(notificationsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'batch',
        severity: 'info',
        title: 'SAGANA-1: Cooling Phase',
        message: 'SAGANA-1 entered Cooling Phase.',
        metadata: expect.objectContaining({
          eventType: 'BATCH_PHASE_CHANGED',
          phaseName: 'Cooling Phase',
        }),
      }),
    );
  });

  it('blocks backwards phase transition and saves guarded predictions without changing phase', async () => {
    const startDate = new Date('2026-11-01T00:00:00Z');
    compostBatch.findFirst.mockResolvedValue({
      id: 'CB1',
      status: 'active',
      completionDate: null,
      startDate,
      machine: { id: 'M1', name: 'SAGANA-1', barangayId: 'BR1' },
      compostingPhases: [{ phaseName: 'Cooling Phase', status: 'active' }],
    });
    sensorReading.findMany.mockResolvedValue([
      { recordedAt: new Date('2026-11-15T10:00:00Z'), payload: validPayload },
    ]);
    client.predictBatch.mockResolvedValue({
      predicted_phase: 'thermophilic',
      batch_id: 'CB1',
      machine_id: null,
      confidence_score: 0.62,
      status: 'guarded',
      reason: 'low_confidence',
      estimated_cooling_days_remaining: null,
      is_stabilized: false,
    });
    batchPrediction.create.mockImplementation(({ data }) =>
      Promise.resolve(data),
    );

    const saved = await service.runForBatch('CB1');

    expect(
      sensorReading.findMany.mock.calls[0][0].where.recordedAt.gte,
    ).toEqual(startDate);
    expect(saved.status).toBe('guarded');
    expect(compostingPhase.create).not.toHaveBeenCalled();
    expect(notificationsService.create).not.toHaveBeenCalled();
  });

  it('creates at most one batch_stabilized notification', async () => {
    compostBatch.findFirst.mockResolvedValue({
      id: 'CB1',
      status: 'active',
      completionDate: null,
      startDate: new Date('2026-11-01T00:00:00Z'),
      machine: { id: 'M1', name: 'SAGANA-5', barangayId: 'BR1' },
      compostingPhases: [{ phaseName: 'Cooling Phase', status: 'active' }],
    });
    sensorReading.findMany.mockResolvedValue([
      { recordedAt: new Date('2026-11-15T10:00:00Z'), payload: validPayload },
    ]);
    client.predictBatch.mockResolvedValue({
      predicted_phase: 'cooling',
      batch_id: 'CB1',
      machine_id: null,
      confidence_score: 0.95,
      status: 'valid',
      reason: 'prediction_generated',
      estimated_cooling_days_remaining: 0,
      is_stabilized: true,
    });
    batchPrediction.create.mockImplementation(({ data }) =>
      Promise.resolve(data),
    );
    notification.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'NT_EXISTING' });

    await service.runForBatch('CB1');
    await service.runForBatch('CB1');

    expect(notificationsService.create).toHaveBeenCalledTimes(1);
    expect(notificationsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        barangayId: 'BR1',
        machineId: 'M1',
        batchId: 'CB1',
        type: 'batch',
        metadata: expect.objectContaining({ eventType: 'BATCH_STABILIZED' }),
      }),
    );
  });
});
