import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { LoggerService } from '../../core/logger/logger.service';
import { createWithUniqueIdRetry, generateId } from '../../core/utils/ids';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { buildBatchPredictionRequest } from './prediction-payload.util';
import { PredictionsClientService } from './predictions-client.service';

const DAY_MS = 86_400_000;

const PHASE_ORDER = ['mesophilic', 'thermophilic', 'cooling'] as const;
const PHASE_LABELS: Record<(typeof PHASE_ORDER)[number], string> = {
  mesophilic: 'Mesophilic Phase',
  thermophilic: 'Thermophilic Phase',
  cooling: 'Cooling Phase',
};

function getPhaseRank(phaseName: string | undefined): number {
  if (!phaseName) return -1;
  const lower = phaseName.toLowerCase();
  return PHASE_ORDER.findIndex((phase) => lower.includes(phase));
}

@Injectable()
export class PredictionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly client: PredictionsClientService,
    private readonly notificationsService: NotificationsService,
    private readonly logger: LoggerService,
  ) {}

  private async fetchReadingsSince(batchId: string, since: Date) {
    return this.prisma.sensorReading.findMany({
      where: {
        batchId,
        recordedAt: { gte: since },
      },
      orderBy: { recordedAt: 'asc' },
      select: { recordedAt: true, payload: true },
    });
  }

  async runForBatch(batchId: string) {
    const batch = await this.prisma.compostBatch.findFirst({
      where: {
        id: batchId,
        machine: { removedAt: null },
      },
      include: {
        machine: { select: { id: true, name: true, barangayId: true } },
        compostingPhases: { orderBy: { timestamp: 'asc' } },
      },
    });

    if (!batch) {
      throw new NotFoundException('Batch not found');
    }

    if (batch.status !== 'active' || batch.completionDate !== null) {
      throw new BadRequestException(
        'Cannot run prediction on a completed batch',
      );
    }

    const activePhase =
      batch.compostingPhases.findLast((p) => p.status === 'active') ??
      batch.compostingPhases[batch.compostingPhases.length - 1];
    const currentRank = getPhaseRank(activePhase?.phaseName);
    const isCooling = currentRank === 2;

    // Rule 2: Cooling needs full Day 1..now history for Model 2 ETA; Rule 1 uses last 24h.
    const twentyFourHoursAgo = new Date(Date.now() - DAY_MS);
    const windowStart =
      isCooling || batch.startDate > twentyFourHoursAgo
        ? batch.startDate
        : twentyFourHoursAgo;

    const rows = await this.fetchReadingsSince(batch.id, windowStart);
    const payload = buildBatchPredictionRequest(
      batch.id,
      batch.startDate,
      rows,
    );

    if (!payload) {
      throw new BadRequestException(
        'No valid sensor readings available for prediction',
      );
    }

    let response = await this.client.predictBatch(payload);

    // On first transition into Cooling, immediately re-run with full history so Model 2 has Day 1..now.
    if (
      !isCooling &&
      response.status === 'valid' &&
      response.predicted_phase === 'cooling'
    ) {
      try {
        const fullRows = await this.fetchReadingsSince(
          batch.id,
          batch.startDate,
        );
        const fullPayload = buildBatchPredictionRequest(
          batch.id,
          batch.startDate,
          fullRows,
        );
        if (fullPayload) {
          const fullResponse = await this.client.predictBatch(fullPayload);
          // ponytail: keep initial valid Cooling result instead of dropping phase advance on non-valid follow-up
          if (
            fullResponse.status === 'valid' &&
            fullResponse.predicted_phase === 'cooling'
          ) {
            response = fullResponse;
          } else {
            this.logger.warn(
              `Cooling follow-up for ${batch.id} returned ${fullResponse.status} (${fullResponse.reason}); keeping initial Cooling result`,
              PredictionsService.name,
            );
          }
        }
      } catch (err) {
        this.logger.warn(
          `Cooling follow-up prediction failed for ${batch.id}: ${err instanceof Error ? err.message : String(err)}`,
          PredictionsService.name,
        );
      }
    }

    const saved = await createWithUniqueIdRetry(() =>
      this.prisma.batchPrediction.create({
        data: {
          id: generateId('PR'),
          batchId: batch.id,
          predictedPhase: response.predicted_phase,
          confidenceScore: response.confidence_score,
          status: response.status,
          reason: response.reason,
          estimatedCoolingDaysRemaining:
            response.estimated_cooling_days_remaining,
          isStabilized: response.is_stabilized,
        },
      }),
    );

    if (response.status === 'valid' && response.predicted_phase !== null) {
      const nextRank = PHASE_ORDER.indexOf(response.predicted_phase);
      if (nextRank > currentRank) {
        const phaseName = PHASE_LABELS[response.predicted_phase];
        await this.prisma.$transaction(async (tx) => {
          await tx.compostingPhase.updateMany({
            where: { batchId: batch.id, status: 'active' },
            data: { status: 'completed' },
          });
          await createWithUniqueIdRetry(() =>
            tx.compostingPhase.create({
              data: {
                id: generateId('PH'),
                batchId: batch.id,
                phaseName,
                status: 'active',
              },
            }),
          );
        });

        const eta = response.estimated_cooling_days_remaining;
        const etaSuffix =
          response.predicted_phase === 'cooling' && eta !== null
            ? ` (~${eta < 1 ? eta.toFixed(1) : Math.ceil(eta)} days remaining)`
            : '';
        await this.notificationsService.create({
          barangayId: batch.machine.barangayId,
          machineId: batch.machine.id,
          batchId: batch.id,
          type: 'batch',
          severity: 'info',
          title: `${batch.machine.name}: ${phaseName}`,
          message: `${batch.machine.name} entered ${phaseName}${etaSuffix}.`,
          metadata: {
            eventType: 'BATCH_PHASE_CHANGED',
            batchId: batch.id,
            predictedPhase: response.predicted_phase,
            phaseName,
            predictionId: saved.id,
          },
        });
      }
    }

    if (response.is_stabilized) {
      const existingAlert = await this.prisma.notification.findFirst({
        where: {
          batchId: batch.id,
          type: 'batch',
          metadata: { path: ['eventType'], equals: 'BATCH_STABILIZED' },
        },
        select: { id: true },
      });
      if (!existingAlert) {
        await this.notificationsService.create({
          barangayId: batch.machine.barangayId,
          machineId: batch.machine.id,
          batchId: batch.id,
          type: 'batch',
          severity: 'info',
          title: `${batch.machine.name}: Compost Ready for Harvest`,
          message: `Batch ${batch.id} has stabilized and is ready for harvest.`,
          metadata: {
            eventType: 'BATCH_STABILIZED',
            batchId: batch.id,
            predictedPhase: response.predicted_phase,
            predictionId: saved.id,
          },
        });
      }
    }

    return saved;
  }
}
