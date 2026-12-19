import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  createWithUniqueIdRetry,
  generateBatchId,
  generateId,
} from '../../core/utils/ids';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import type { RequestUser } from '../../core/types/auth.types';
import { resolveUserBarangayScope } from '../../core/utils/barangay-scope';
import { MqttService } from '../../infrastructure/mqtt/mqtt.service';
import { extractSensorMetrics } from '../telemetry/sensor-payload.util';

const include = {
  machine: { select: { name: true, macAddress: true } },
  feedstocks: { include: { feedstock: true } },
  compostingPhases: { orderBy: { timestamp: 'asc' as const } },
  predictions: { orderBy: { createdAt: 'desc' as const }, take: 1 },
};
type Batch = Prisma.CompostBatchGetPayload<{ include: typeof include }>;
type HistoryQuery = {
  startDate?: string;
  endDate?: string;
  offset: number;
  limit: number;
};

function present(batch: Batch) {
  const latest = batch.predictions?.[0] ?? null;
  return {
    id: batch.id,
    machineId: batch.machineId,
    status: batch.completionDate ? 'completed' : batch.status,
    startDate: batch.startDate,
    completionDate: batch.completionDate,
    totalWeight: batch.totalWeight,
    machineName: batch.machine.name,
    finalWeight: batch.finalWeight ?? null,
    compostingPhases: batch.compostingPhases,
    latestPrediction: latest
      ? {
          predictedPhase: latest.predictedPhase,
          confidenceScore: latest.confidenceScore,
          status: latest.status,
          reason: latest.reason,
          estimatedCoolingDaysRemaining: latest.estimatedCoolingDaysRemaining,
          isStabilized: latest.isStabilized,
          createdAt: latest.createdAt,
        }
      : null,
    feedstocks: batch.feedstocks.map((item) => ({
      id: item.id,
      feedstockId: item.feedstockId,
      name: item.feedstock.name,
      category: item.feedstock.category,
      weightKg: item.weight,
    })),
  };
}

@Injectable()
export class BatchesService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly mqttService?: MqttService,
  ) {}

  private async notifyBatchState(
    macAddress: string | undefined,
    active: boolean,
  ) {
    if (!this.mqttService || !macAddress) return;
    try {
      await this.mqttService.publish(`sagana/devices/${macAddress}/commands`, {
        action: 'BATCH_STATE',
        payload: { active },
      });
    } catch {
      // Non-fatal: reconnect sync will reconcile BATCH_STATE when device comes online
    }
  }

  private async scope(
    userOrId: string | RequestUser,
    requestedBarangayId?: string,
  ) {
    return resolveUserBarangayScope(
      this.prisma,
      userOrId,
      requestedBarangayId,
      { notFoundMessage: 'Authenticated user not found' },
    );
  }

  private async machine(userOrId: string | RequestUser, machineId: string) {
    const scope = await this.scope(userOrId);
    const machine =
      scope.isSuperAdmin || scope.barangayId
        ? await this.prisma.machine.findFirst({
            where: {
              id: machineId,
              ...(scope.barangayId ? { barangayId: scope.barangayId } : {}),
              removedAt: null,
            },
          })
        : null;
    if (!machine) throw new NotFoundException('Machine not found');
    return machine;
  }

  async list(userOrId: string | RequestUser, requestedBarangayId?: string) {
    const scope = await this.scope(userOrId, requestedBarangayId);
    if (!scope.isSuperAdmin && !scope.barangayId) return [];
    const batches = await this.prisma.compostBatch.findMany({
      where: {
        machine: {
          ...(scope.barangayId ? { barangayId: scope.barangayId } : {}),
          removedAt: null,
        },
      },
      include,
      orderBy: { startDate: 'desc' },
    });
    return batches.map(present);
  }

  private async find(userOrId: string | RequestUser, id: string) {
    const scope = await this.scope(userOrId);
    const batch =
      scope.isSuperAdmin || scope.barangayId
        ? await this.prisma.compostBatch.findFirst({
            where: {
              id,
              machine: {
                ...(scope.barangayId ? { barangayId: scope.barangayId } : {}),
                removedAt: null,
              },
            },
            include,
          })
        : null;
    if (!batch) throw new NotFoundException('Batch not found');
    return batch;
  }

  async get(userOrId: string | RequestUser, id: string) {
    return present(await this.find(userOrId, id));
  }

  async create(
    userId: string,
    input: { machineId: string; feedstocks: { id: string; weight: number }[] },
  ) {
    const machine = await this.machine(userId, input.machineId);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT machine_id FROM machines WHERE machine_id = ${machine.id} FOR UPDATE`;
      const current = await tx.compostBatch.findFirst({
        where: {
          machineId: machine.id,
          status: 'active',
          completionDate: null,
        },
      });
      if (current)
        throw new ConflictException('Machine already has an active batch');
      const count = await tx.feedstock.count({
        where: {
          id: { in: input.feedstocks.map((item) => item.id) },
          status: 'active',
        },
      });
      if (count !== input.feedstocks.length)
        throw new BadRequestException('Invalid or inactive feedstock');
      const startDate = new Date();
      return createWithUniqueIdRetry(() =>
        tx.compostBatch.create({
          data: {
            id: generateBatchId(startDate),
            machineId: machine.id,
            totalWeight: input.feedstocks.reduce(
              (sum, item) => sum + item.weight,
              0,
            ),
            startDate,
            feedstocks: {
              create: input.feedstocks.map((item) => ({
                id: generateId('BF'),
                feedstockId: item.id,
                weight: item.weight,
              })),
            },
          },
          include,
        }),
      );
    });
    await this.notifyBatchState(result.machine.macAddress, true);
    return present(result);
  }

  async finish(userId: string, id: string, finalWeight?: number) {
    const batch = await this.find(userId, id);
    const completed = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const updated = await tx.compostBatch.updateMany({
        where: { id: batch.id, status: 'active', completionDate: null },
        data: {
          status: 'completed',
          completionDate: now,
          finalWeight,
        },
      });
      if (updated.count !== 1)
        throw new ConflictException('Batch is not active');
      const result = await tx.compostBatch.findUniqueOrThrow({
        where: { id },
        include,
      });
      return result;
    });
    await this.notifyBatchState(completed.machine.macAddress, false);
    return present(completed);
  }

  async history(
    userId: string,
    scope: { machineId: string } | { batchId: string },
    query: HistoryQuery,
  ) {
    const batch =
      'batchId' in scope ? await this.find(userId, scope.batchId) : null;
    const machine = await this.machine(
      userId,
      batch ? batch.machineId : (scope as { machineId: string }).machineId,
    );
    const start = query.startDate ? new Date(query.startDate) : undefined;
    const end = query.endDate ? new Date(query.endDate) : undefined;
    const [sensors, readings] = await Promise.all([
      this.prisma.sensor.findMany({ where: { machineId: machine.id } }),
      this.prisma.sensorReading.findMany({
        where: {
          batch: { machineId: machine.id },
          ...(batch ? { batchId: batch.id } : {}),
          recordedAt: { gte: start, lte: end },
        },
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
        skip: query.offset,
        take: query.limit + 1,
      }),
    ]);
    return {
      sensors,
      readings: readings.slice(0, query.limit).map((reading) => ({
        ...extractSensorMetrics(reading.payload),
        id: `reading:${reading.id}`,
        machineId: machine.id,
        batchId: reading.batchId,
        recordedAt: reading.recordedAt,
      })),
      hasMore: readings.length > query.limit,
    };
  }
}
