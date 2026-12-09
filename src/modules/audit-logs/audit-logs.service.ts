import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { LoggerService } from '../../core/logger/logger.service';
import type { RequestUser } from '../../core/types/auth.types';
import type { AuditLogQueryDto } from './dto/audit-log-query.dto';

export interface CreateAuditLogInput {
  actorId?: string | null;
  actorRole: string;
  barangayId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  description: string;
  details?: Prisma.InputJsonValue | null;
}

@Injectable()
export class AuditLogsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  async log(input: CreateAuditLogInput): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: input.actorId ?? null,
          actorRole: input.actorRole,
          barangayId: input.barangayId ?? null,
          action: input.action,
          entityType: input.entityType,
          entityId: input.entityId ?? null,
          description: input.description,
          ...(input.details !== undefined && input.details !== null
            ? { details: input.details }
            : {}),
        },
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to write audit log (${input.action}): ${message}`,
        AuditLogsService.name,
      );
    }
  }

  async findAll(user: RequestUser, query: AuditLogQueryDto) {
    const emptyResult = {
      items: [],
      total: 0,
      limit: query.limit,
      offset: query.offset,
    };

    const where: Prisma.AuditLogWhereInput = {};

    if (user.role !== 'superadmin') {
      if (!user.barangayId || query.actorRole === 'superadmin') {
        return emptyResult;
      }
      where.barangayId = user.barangayId;
      where.actorRole = query.actorRole ?? { in: ['operator', 'admin'] };
    } else {
      if (query.barangayId === 'global') {
        where.barangayId = null;
      } else if (query.barangayId) {
        where.barangayId = query.barangayId;
      }
      if (query.actorRole) {
        where.actorRole = query.actorRole;
      }
    }

    if (query.actorId) {
      where.actorId = query.actorId;
    }
    if (query.action) {
      where.action = query.action;
    }
    if (query.entityType) {
      where.entityType = query.entityType;
    }
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    }

    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.offset,
        take: query.limit,
        include: {
          actor: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              role: true,
            },
          },
          barangay: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return {
      items,
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }
}
