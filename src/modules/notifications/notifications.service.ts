import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import type { RequestUser } from '../../core/types/auth.types';
import { resolveUserBarangayScope } from '../../core/utils/barangay-scope';
import { LoggerService } from '../../core/logger/logger.service';
import { createWithUniqueIdRetry, generateId } from '../../core/utils/ids';
import { TelemetryGateway } from '../telemetry/telemetry.gateway';
import type { NotificationQueryDto } from './dto/notification-query.dto';
import type { CreateNotificationDto } from './dto/create-notification.dto';

export interface CreateNotificationInput {
  barangayId: string;
  machineId?: string | null;
  batchId?: string | null;
  type: string;
  severity?: string;
  title: string;
  message: string;
  metadata?: Prisma.InputJsonObject;
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    @Optional() private readonly telemetryGateway?: TelemetryGateway,
  ) {}

  private async scope(
    userOrId: string | RequestUser,
    requestedBarangayId?: string,
  ) {
    return resolveUserBarangayScope(
      this.prisma,
      userOrId,
      requestedBarangayId,
      { notFoundMessage: 'Authenticated user not found in database' },
    );
  }

  async findAll(
    userOrId: string | RequestUser,
    query: NotificationQueryDto,
    requestedBarangayId?: string,
  ) {
    const scope = await this.scope(userOrId, requestedBarangayId);
    if (!scope.isSuperAdmin && !scope.barangayId) return [];

    // Routine automation logs are reserved for machine settings automation logs view, not notification bell
    // Critical automation alerts (emergency stop, hardware alarm) remain in notification bell
    return this.prisma.notification.findMany({
      where: {
        ...(scope.barangayId ? { barangayId: scope.barangayId } : {}),
        NOT: {
          type: 'automation',
          severity: { not: 'critical' },
        },
        ...(query.unreadOnly ? { isRead: false } : {}),
      },
      orderBy: { createdAt: 'desc' },
      skip: query.offset,
      take: query.limit,
    });
  }

  async getUnreadCount(
    userOrId: string | RequestUser,
    requestedBarangayId?: string,
  ): Promise<{ unreadCount: number }> {
    const scope = await this.scope(userOrId, requestedBarangayId);
    if (!scope.isSuperAdmin && !scope.barangayId) return { unreadCount: 0 };

    // Exclude routine automation logs from the notification badge counter, while keeping critical alerts
    const unreadCount = await this.prisma.notification.count({
      where: {
        ...(scope.barangayId ? { barangayId: scope.barangayId } : {}),
        NOT: {
          type: 'automation',
          severity: { not: 'critical' },
        },
        isRead: false,
      },
    });

    return { unreadCount };
  }

  async markAsRead(
    userOrId: string | RequestUser,
    id: string,
  ): Promise<{ success: boolean; id: string }> {
    const scope = await this.scope(userOrId);
    if (!scope.isSuperAdmin && !scope.barangayId) {
      throw new NotFoundException('Notification not found');
    }

    const notification = await this.prisma.notification.findFirst({
      where: {
        id,
        ...(scope.barangayId ? { barangayId: scope.barangayId } : {}),
      },
    });

    if (!notification) {
      throw new NotFoundException('Notification not found');
    }

    const meta = notification.metadata as Record<string, unknown> | null;
    if (notification.type === 'manual_override' && meta?.active === true) {
      throw new BadRequestException(
        'Cannot clear an active manual override notification. Turn off manual mode first.',
      );
    }

    await this.prisma.notification.update({
      where: { id },
      data: {
        isRead: true,
        readAt: new Date(),
      },
    });

    return { success: true, id };
  }

  async markAllAsRead(
    userOrId: string | RequestUser,
    requestedBarangayId?: string,
  ): Promise<{ success: boolean; count: number }> {
    const scope = await this.scope(userOrId, requestedBarangayId);
    if (!scope.isSuperAdmin && !scope.barangayId)
      return { success: true, count: 0 };

    // ponytail: native Prisma updateMany avoids looping over individual records
    const result = await this.prisma.notification.updateMany({
      where: {
        ...(scope.barangayId ? { barangayId: scope.barangayId } : {}),
        NOT: [
          {
            type: 'automation',
            severity: { not: 'critical' },
          },
          {
            type: 'manual_override',
          },
        ],
        isRead: false,
      },
      data: {
        isRead: true,
        readAt: new Date(),
      },
    });

    return { success: true, count: result.count };
  }

  async create(input: CreateNotificationInput) {
    const notification = await createWithUniqueIdRetry(() =>
      this.prisma.notification.create({
        data: {
          id: generateId('NT'),
          barangayId: input.barangayId,
          machineId: input.machineId ?? null,
          batchId: input.batchId ?? null,
          type: input.type,
          severity: input.severity ?? 'info',
          title: input.title,
          message: input.message,
          metadata: input.metadata ?? {},
        },
      }),
    );

    this.logger.log(
      `🔔 [Notification Created] ID=${notification.id} Barangay=${input.barangayId} Severity=${notification.severity}: ${notification.title}`,
      NotificationsService.name,
    );

    // Broadcast over WebSocket to barangay room
    if (this.telemetryGateway) {
      this.telemetryGateway.broadcastNotification(input.barangayId, {
        id: notification.id,
        barangayId: notification.barangayId,
        machineId: notification.machineId,
        batchId: notification.batchId,
        type: notification.type,
        severity: notification.severity,
        title: notification.title,
        message: notification.message,
        metadata: notification.metadata as Record<string, unknown> | null,
        isRead: notification.isRead,
        readAt: notification.readAt
          ? new Date(notification.readAt).toISOString()
          : null,
        createdAt: (notification.createdAt
          ? new Date(notification.createdAt)
          : new Date()
        ).toISOString(),
      });
    }

    return notification;
  }

  async createForUser(userId: string, dto: CreateNotificationDto) {
    const { barangayId } = await this.scope(userId);
    if (!barangayId) {
      throw new BadRequestException(
        'User has no assigned barangay to broadcast notifications to',
      );
    }

    return this.create({
      barangayId,
      machineId: dto.machineId,
      batchId: dto.batchId,
      type: dto.type,
      severity: dto.severity,
      title: dto.title,
      message: dto.message,
      metadata: (dto.metadata as Prisma.InputJsonObject) ?? {},
    });
  }
}
