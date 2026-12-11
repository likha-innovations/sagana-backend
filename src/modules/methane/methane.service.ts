import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import type { RequestUser } from '../../core/types/auth.types';
import { resolveUserBarangayScope } from '../../core/utils/barangay-scope';
import {
  calculateMethaneAvoided,
  getMethaneFactors,
  roundTo,
} from './methane-calculator.util';
import type { MethaneQueryDto } from './dto/methane-query.dto';

@Injectable()
export class MethaneService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(user: RequestUser, query: MethaneQueryDto) {
    const scope = await resolveUserBarangayScope(
      this.prisma,
      user,
      query.barangayId,
      {
        requiredForUser: true,
        notFoundMessage: 'Authenticated user not found',
      },
    );

    const where: Prisma.CompostBatchWhereInput = {
      machine: {
        removedAt: null,
        ...(scope.barangayId ? { barangayId: scope.barangayId } : {}),
        ...(query.machineId ? { id: query.machineId } : {}),
      },
      ...(query.status === 'completed'
        ? { OR: [{ completionDate: { not: null } }, { status: 'completed' }] }
        : query.status === 'active'
          ? { completionDate: null, status: 'active' }
          : {}),
      ...(query.startDate || query.endDate
        ? {
            startDate: {
              ...(query.startDate ? { gte: new Date(query.startDate) } : {}),
              ...(query.endDate ? { lte: new Date(query.endDate) } : {}),
            },
          }
        : {}),
    };

    const records = await this.prisma.compostBatch.findMany({
      where,
      include: {
        machine: {
          select: { id: true, name: true, barangayId: true },
        },
        feedstocks: {
          include: {
            feedstock: { select: { category: true } },
          },
        },
      },
      orderBy: { startDate: 'desc' },
    });

    let totalRawGreensKg = 0;
    let totalRawFeedstockKg = 0;

    const batches = records.map((batch) => {
      const rawGreensKg = batch.feedstocks.reduce((sum, item) => {
        if (item.feedstock.category.toLowerCase() === 'green') {
          return sum + item.weight;
        }
        return sum;
      }, 0);

      totalRawGreensKg += rawGreensKg;
      totalRawFeedstockKg += batch.totalWeight;

      const calc = calculateMethaneAvoided(rawGreensKg, query.baseline);

      return {
        batchId: batch.id,
        machineId: batch.machine.id,
        machineName: batch.machine.name,
        barangayId: batch.machine.barangayId,
        status: batch.completionDate ? 'completed' : batch.status,
        startDate: batch.startDate,
        completionDate: batch.completionDate,
        greensWeightKg: calc.greensWeightKg,
        totalWeightKg: roundTo(batch.totalWeight, 4),
        avoidedCh4Kg: calc.avoidedCh4Kg,
        avoidedCo2eKg: calc.avoidedCo2eKg,
      };
    });

    const summaryCalc = calculateMethaneAvoided(
      totalRawGreensKg,
      query.baseline,
    );

    return {
      barangayId: scope.barangayId,
      baseline: query.baseline,
      methodology: {
        standard: 'IPCC 2006 Volume 5 (Waste) Tier 1 / AR6 GWP100',
        parameters: getMethaneFactors(query.baseline),
      },
      summary: {
        batchCount: batches.length,
        totalGreensKg: summaryCalc.greensWeightKg,
        totalFeedstockKg: roundTo(totalRawFeedstockKg, 4),
        avoidedCh4Kg: summaryCalc.avoidedCh4Kg,
        avoidedCo2eKg: summaryCalc.avoidedCo2eKg,
      },
      batches,
    };
  }
}
