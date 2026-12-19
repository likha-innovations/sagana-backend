import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { LoggerService } from '../../core/logger/logger.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { PredictionsClientService } from './predictions-client.service';
import { PredictionsService } from './predictions.service';

const DAY_MS = 86_400_000;

@Injectable()
export class PredictionSchedulerService {
  private isRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: PredictionsClientService,
    private readonly predictionsService: PredictionsService,
    private readonly logger: LoggerService,
  ) {}

  @Cron('*/15 * * * *')
  async handleDuePredictions(): Promise<void> {
    if (this.isRunning || !this.client.isConfigured()) {
      return;
    }

    this.isRunning = true;
    try {
      const nowMs = Date.now();
      const activeBatches = await this.prisma.compostBatch.findMany({
        where: {
          status: 'active',
          completionDate: null,
          machine: { removedAt: null },
        },
        select: {
          id: true,
          startDate: true,
          predictions: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { createdAt: true },
          },
        },
      });

      const dueBatches = activeBatches.filter((batch) => {
        const anchor = batch.predictions[0]?.createdAt ?? batch.startDate;
        return nowMs - anchor.getTime() >= DAY_MS;
      });

      // Run sequentially to avoid concurrent CPU spikes on the AI service.
      for (const batch of dueBatches) {
        try {
          await this.predictionsService.runForBatch(batch.id);
        } catch (err) {
          this.logger.warn(
            `Scheduled prediction failed for batch ${batch.id}: ${err instanceof Error ? err.message : String(err)}`,
            PredictionSchedulerService.name,
          );
        }
      }
    } finally {
      this.isRunning = false;
    }
  }
}
