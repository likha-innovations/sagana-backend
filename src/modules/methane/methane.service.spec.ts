import { ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { RequestUser } from '../../core/types/auth.types';
import { MethaneService } from './methane.service';

const adminUser: RequestUser = {
  id: 'user_admin_1',
  role: 'admin',
  barangayId: 'brgy_176',
  status: 'active',
};

const unassignedAdmin: RequestUser = {
  id: 'user_admin_2',
  role: 'admin',
  barangayId: null,
  status: 'active',
};

const superAdmin: RequestUser = {
  id: 'user_super_1',
  role: 'superadmin',
  barangayId: null,
  status: 'active',
};

describe('MethaneService', () => {
  const prisma = {
    compostBatch: {
      findMany: jest.fn(),
    },
  };
  const service = new MethaneService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('locks barangay admins to their own barangayId even when query.barangayId is passed', async () => {
    prisma.compostBatch.findMany.mockResolvedValue([]);

    const result = await service.getSummary(adminUser, {
      barangayId: 'brgy_999',
      baseline: 'managed_landfill',
    });

    expect(prisma.compostBatch.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          machine: {
            removedAt: null,
            barangayId: 'brgy_176',
          },
        },
      }),
    );
    expect(result.barangayId).toBe('brgy_176');
    expect(result.summary).toEqual({
      batchCount: 0,
      totalGreensKg: 0,
      totalFeedstockKg: 0,
      avoidedCh4Kg: 0,
      avoidedCo2eKg: 0,
    });
  });

  it('throws ForbiddenException when an admin has no assigned barangay', async () => {
    await expect(
      service.getSummary(unassignedAdmin, { baseline: 'managed_landfill' }),
    ).rejects.toThrow(new ForbiddenException('Admin barangay required'));
  });

  it('allows superadmin to filter by barangayId or query all barangays', async () => {
    prisma.compostBatch.findMany.mockResolvedValue([]);

    const allResult = await service.getSummary(superAdmin, {
      baseline: 'managed_landfill',
    });
    expect(prisma.compostBatch.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { machine: { removedAt: null } },
      }),
    );
    expect(allResult.barangayId).toBeNull();

    const scopedResult = await service.getSummary(superAdmin, {
      barangayId: 'brgy_170',
      baseline: 'unmanaged_dumpsite',
    });
    expect(prisma.compostBatch.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { machine: { removedAt: null, barangayId: 'brgy_170' } },
      }),
    );
    expect(scopedResult.barangayId).toBe('brgy_170');
    expect(scopedResult.baseline).toBe('unmanaged_dumpsite');
  });

  it('sums only green feedstocks and applies status, machineId, and date filters', async () => {
    const start1 = new Date('2026-10-05T00:00:00.000Z');
    const completion1 = new Date('2026-10-15T00:00:00.000Z');
    const start2 = new Date('2026-10-01T00:00:00.000Z');

    prisma.compostBatch.findMany.mockResolvedValue([
      {
        id: 'CB1',
        totalWeight: 45,
        status: 'active',
        startDate: start1,
        completionDate: completion1,
        machine: { id: 'M1', name: 'Sagana 1', barangayId: 'brgy_176' },
        feedstocks: [
          { weight: 20, feedstock: { category: 'green' } },
          { weight: 10, feedstock: { category: 'green' } },
          { weight: 15, feedstock: { category: 'brown' } },
        ],
      },
      {
        id: 'CB2',
        totalWeight: 30,
        status: 'active',
        startDate: start2,
        completionDate: null,
        machine: { id: 'M1', name: 'Sagana 1', barangayId: 'brgy_176' },
        feedstocks: [
          { weight: 20, feedstock: { category: 'green' } },
          { weight: 10, feedstock: { category: 'brown' } },
        ],
      },
    ]);

    const result = await service.getSummary(adminUser, {
      machineId: 'M1',
      status: 'completed',
      startDate: '2026-10-01T00:00:00.000Z',
      endDate: '2026-10-31T23:59:59.999Z',
      baseline: 'managed_landfill',
    });

    expect(prisma.compostBatch.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          machine: {
            removedAt: null,
            barangayId: 'brgy_176',
            id: 'M1',
          },
          OR: [{ completionDate: { not: null } }, { status: 'completed' }],
          startDate: {
            gte: new Date('2026-10-01T00:00:00.000Z'),
            lte: new Date('2026-10-31T23:59:59.999Z'),
          },
        },
      }),
    );

    expect(result.summary).toEqual({
      batchCount: 2,
      totalGreensKg: 50,
      totalFeedstockKg: 75,
      avoidedCh4Kg: 2.05,
      avoidedCo2eKg: 55.76,
    });

    expect(result.batches).toEqual([
      {
        batchId: 'CB1',
        machineId: 'M1',
        machineName: 'Sagana 1',
        barangayId: 'brgy_176',
        status: 'completed',
        startDate: start1,
        completionDate: completion1,
        greensWeightKg: 30,
        totalWeightKg: 45,
        avoidedCh4Kg: 1.23,
        avoidedCo2eKg: 33.456,
      },
      {
        batchId: 'CB2',
        machineId: 'M1',
        machineName: 'Sagana 1',
        barangayId: 'brgy_176',
        status: 'active',
        startDate: start2,
        completionDate: null,
        greensWeightKg: 20,
        totalWeightKg: 30,
        avoidedCh4Kg: 0.82,
        avoidedCo2eKg: 22.304,
      },
    ]);
  });
});
