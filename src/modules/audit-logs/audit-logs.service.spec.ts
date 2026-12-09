import { Test, TestingModule } from '@nestjs/testing';
import { AuditLogsService } from './audit-logs.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { LoggerService } from '../../core/logger/logger.service';
import type { RequestUser } from '../../core/types/auth.types';

describe('AuditLogsService', () => {
  let service: AuditLogsService;
  let prisma: {
    auditLog: {
      create: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
    };
  };
  let logger: { warn: jest.Mock };

  beforeEach(async () => {
    prisma = {
      auditLog: {
        create: jest.fn().mockResolvedValue({ id: 'AL123456' }),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    logger = { warn: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuditLogsService,
        { provide: PrismaService, useValue: prisma },
        { provide: LoggerService, useValue: logger },
      ],
    }).compile();

    service = module.get<AuditLogsService>(AuditLogsService);
  });

  describe('log', () => {
    it('creates an audit log with expected payload', async () => {
      await service.log({
        actorId: 'user_1',
        actorRole: 'operator',
        barangayId: 'brgy_1',
        action: 'batch.create',
        entityType: 'batch',
        entityId: 'CB2612ABC',
        description: 'Created compost batch',
      });

      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: {
          actorId: 'user_1',
          actorRole: 'operator',
          barangayId: 'brgy_1',
          action: 'batch.create',
          entityType: 'batch',
          entityId: 'CB2612ABC',
          description: 'Created compost batch',
        },
      });
    });

    it('swallows Prisma errors and logs a warning instead of throwing', async () => {
      prisma.auditLog.create.mockRejectedValue(new Error('DB connection lost'));

      await expect(
        service.log({
          actorId: 'user_1',
          actorRole: 'admin',
          barangayId: 'brgy_1',
          action: 'machine.update',
          entityType: 'machine',
          description: 'Updated machine settings or automation',
        }),
      ).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to write audit log'),
        'AuditLogsService',
      );
    });
  });

  describe('findAll', () => {
    const adminUser: RequestUser = {
      id: 'admin_1',
      role: 'admin',
      barangayId: 'brgy_1',
      status: 'active',
    };

    const superAdminUser: RequestUser = {
      id: 'super_1',
      role: 'superadmin',
      barangayId: null,
      status: 'active',
    };

    it('locks admin queries to their own barangay and operator/admin roles', async () => {
      await service.findAll(adminUser, {
        barangayId: 'brgy_other',
        limit: 50,
        offset: 0,
      });

      expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            barangayId: 'brgy_1',
            actorRole: { in: ['operator', 'admin'] },
          },
          orderBy: { createdAt: 'desc' },
          skip: 0,
          take: 50,
        }),
      );
    });

    it('returns empty result when admin requests superadmin role logs', async () => {
      const result = await service.findAll(adminUser, {
        actorRole: 'superadmin',
        limit: 50,
        offset: 0,
      });

      expect(result).toEqual({
        items: [],
        total: 0,
        limit: 50,
        offset: 0,
      });
      expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
    });

    it('returns empty result when admin has no assigned barangay', async () => {
      const result = await service.findAll(
        { ...adminUser, barangayId: null },
        { limit: 50, offset: 0 },
      );

      expect(result).toEqual({
        items: [],
        total: 0,
        limit: 50,
        offset: 0,
      });
      expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
    });

    it('allows superadmin to see all barangays and roles by default', async () => {
      await service.findAll(superAdminUser, { limit: 25, offset: 10 });

      expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {},
          skip: 10,
          take: 25,
        }),
      );
    });

    it('allows superadmin to filter by global (null barangayId) and superadmin role', async () => {
      await service.findAll(superAdminUser, {
        barangayId: 'global',
        actorRole: 'superadmin',
        limit: 50,
        offset: 0,
      });

      expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            barangayId: null,
            actorRole: 'superadmin',
          },
        }),
      );
    });
  });
});
