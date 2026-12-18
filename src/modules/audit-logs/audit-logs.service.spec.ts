import { Test, TestingModule } from '@nestjs/testing';
import { z } from 'zod/v4';
import { AuditLogsService } from './audit-logs.service';
import { AuditLogQuerySchema } from './dto/audit-log-query.dto';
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
    user: {
      findMany: jest.Mock;
    };
    barangay: {
      findMany: jest.Mock;
    };
  };
  let logger: { warn: jest.Mock };

  beforeEach(async () => {
    prisma = {
      auditLog: {
        create: jest.fn().mockResolvedValue({ id: 'AD-4K9P2M7X' }),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      barangay: {
        findMany: jest.fn().mockResolvedValue([]),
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
          id: expect.stringMatching(
            /^AD-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/,
          ),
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

    it('retries on P2002 unique constraint collision and succeeds without warning', async () => {
      prisma.auditLog.create
        .mockRejectedValueOnce(
          Object.assign(new Error('P2002'), { code: 'P2002' }),
        )
        .mockResolvedValueOnce({ id: 'AD-8N3Q5R9W' });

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

      expect(prisma.auditLog.create).toHaveBeenCalledTimes(2);
      expect(logger.warn).not.toHaveBeenCalled();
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

    it('enriches active actors/barangays and preserves actorId when user is deleted', async () => {
      prisma.auditLog.findMany.mockResolvedValue([
        {
          id: 'AD-4K9P2M7X',
          actorId: 'user_deleted',
          actorRole: 'operator',
          barangayId: 'brgy_1',
          action: 'batch.create',
          entityType: 'batch',
          entityId: 'CB1',
          description: 'Created compost batch',
        },
        {
          id: 'AD-8N3Q5R9W',
          actorId: 'user_active',
          actorRole: 'admin',
          barangayId: 'brgy_1',
          action: 'machine.update',
          entityType: 'machine',
          entityId: 'M1',
          description: 'Updated machine settings or automation',
        },
      ]);
      prisma.auditLog.count.mockResolvedValue(2);
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'user_active',
          firstName: 'Maria',
          lastName: 'Santos',
          email: 'maria@example.com',
          role: 'admin',
        },
      ]);
      prisma.barangay.findMany.mockResolvedValue([
        { id: 'brgy_1', name: 'Barangay 1' },
      ]);

      const result = await service.findAll(adminUser, {
        actorId: 'user_deleted',
        limit: 50,
        offset: 0,
      });

      expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ actorId: 'user_deleted' }),
        }),
      );
      expect(result.items).toEqual([
        expect.objectContaining({
          id: 'AD-4K9P2M7X',
          actorId: 'user_deleted',
          actor: null,
          barangay: { id: 'brgy_1', name: 'Barangay 1' },
        }),
        expect.objectContaining({
          id: 'AD-8N3Q5R9W',
          actorId: 'user_active',
          actor: {
            id: 'user_active',
            firstName: 'Maria',
            lastName: 'Santos',
            email: 'maria@example.com',
            role: 'admin',
          },
          barangay: { id: 'brgy_1', name: 'Barangay 1' },
        }),
      ]);
    });

    it('parses from/to date strings into Date filters for Prisma', async () => {
      await service.findAll(superAdminUser, {
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-10T23:59:59.000Z',
        limit: 50,
        offset: 0,
      });

      expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            createdAt: {
              gte: new Date('2026-12-01T00:00:00.000Z'),
              lte: new Date('2026-12-10T23:59:59.000Z'),
            },
          },
        }),
      );
    });

    it('filters by entityId for superadmin and preserves barangay scope for admin', async () => {
      await service.findAll(superAdminUser, {
        entityId: 'user_admin_1',
        limit: 50,
        offset: 0,
      });

      expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { entityId: 'user_admin_1' },
        }),
      );

      await service.findAll(adminUser, {
        entityId: 'user_op_1',
        limit: 50,
        offset: 0,
      });

      expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            barangayId: 'brgy_1',
            actorRole: { in: ['operator', 'admin'] },
            entityId: 'user_op_1',
          },
        }),
      );
    });
  });

  describe('AuditLogQuerySchema', () => {
    it('converts to JSON Schema for Swagger without throwing and rejects invalid dates', () => {
      expect(() => z.toJSONSchema(AuditLogQuerySchema)).not.toThrow();
      expect(
        AuditLogQuerySchema.safeParse({ from: 'not-a-date' }).success,
      ).toBe(false);
    });
  });
});
