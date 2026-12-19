jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
}));

import { ForbiddenException } from '@nestjs/common';
import type { LoggerService } from '../../core/logger/logger.service';
import type { RequestUser } from '../../core/types/auth.types';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { BatchesService } from '../batches/batches.service';
import { PredictionSchedulerService } from './prediction-scheduler.service';
import type { PredictionsClientService } from './predictions-client.service';
import { PredictionsController } from './predictions.controller';
import type { PredictionsService } from './predictions.service';

describe('PredictionSchedulerService', () => {
  const compostBatch = { findMany: jest.fn() };
  const prisma = { compostBatch };
  const client = { isConfigured: jest.fn() };
  const predictionsService = { runForBatch: jest.fn() };
  const logger = { warn: jest.fn() };

  beforeEach(() => jest.resetAllMocks());

  it('runs only batches >= 24h from last prediction or startDate sequentially', async () => {
    const scheduler = new PredictionSchedulerService(
      prisma as unknown as PrismaService,
      client as unknown as PredictionsClientService,
      predictionsService as unknown as PredictionsService,
      logger as unknown as LoggerService,
    );
    const now = Date.now();
    client.isConfigured.mockReturnValue(true);
    compostBatch.findMany.mockResolvedValue([
      {
        id: 'DUE_FIRST',
        startDate: new Date(now - 25 * 3_600_000),
        predictions: [],
      },
      {
        id: 'NOT_DUE_YET',
        startDate: new Date(now - 48 * 3_600_000),
        predictions: [{ createdAt: new Date(now - 10 * 3_600_000) }],
      },
      {
        id: 'DUE_AGAIN',
        startDate: new Date(now - 72 * 3_600_000),
        predictions: [{ createdAt: new Date(now - 25 * 3_600_000) }],
      },
    ]);
    predictionsService.runForBatch
      .mockRejectedValueOnce(new Error('temporary error'))
      .mockResolvedValueOnce({ id: 'PR1' });

    await scheduler.handleDuePredictions();

    expect(predictionsService.runForBatch).toHaveBeenCalledTimes(2);
    expect(predictionsService.runForBatch).toHaveBeenNthCalledWith(
      1,
      'DUE_FIRST',
    );
    expect(predictionsService.runForBatch).toHaveBeenNthCalledWith(
      2,
      'DUE_AGAIN',
    );
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('skips when AI client is not configured', async () => {
    const scheduler = new PredictionSchedulerService(
      prisma as unknown as PrismaService,
      client as unknown as PredictionsClientService,
      predictionsService as unknown as PredictionsService,
      logger as unknown as LoggerService,
    );
    client.isConfigured.mockReturnValue(false);

    await scheduler.handleDuePredictions();

    expect(compostBatch.findMany).not.toHaveBeenCalled();
  });
});

describe('PredictionsController', () => {
  it('checks batch access before triggering prediction', async () => {
    const batchesService = {
      get: jest.fn().mockResolvedValue({ id: 'CB1' }),
    };
    const predictionsService = {
      runForBatch: jest.fn().mockResolvedValue({ id: 'PR1', batchId: 'CB1' }),
    };
    const controller = new PredictionsController(
      batchesService as unknown as BatchesService,
      predictionsService as unknown as PredictionsService,
    );
    const user = { userId: 'u1', role: 'admin' } as RequestUser;

    const result = await controller.trigger(user, 'CB1');

    expect(batchesService.get).toHaveBeenCalledWith(user, 'CB1');
    expect(predictionsService.runForBatch).toHaveBeenCalledWith('CB1');
    expect(result).toEqual({ id: 'PR1', batchId: 'CB1' });
  });

  it('does not trigger prediction if batch access check fails', async () => {
    const batchesService = {
      get: jest.fn().mockRejectedValue(new ForbiddenException()),
    };
    const predictionsService = {
      runForBatch: jest.fn(),
    };
    const controller = new PredictionsController(
      batchesService as unknown as BatchesService,
      predictionsService as unknown as PredictionsService,
    );

    await expect(
      controller.trigger({ userId: 'u1', role: 'admin' } as RequestUser, 'CB1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(predictionsService.runForBatch).not.toHaveBeenCalled();
  });
});
