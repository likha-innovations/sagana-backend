import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { LoggerService } from '../../core/logger/logger.service';
import { createWithUniqueIdRetry, generateId } from '../../core/utils/ids';
import { MqttService } from '../../infrastructure/mqtt/mqtt.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { TelemetryGateway } from './telemetry.gateway';
import { PublishCommandDto } from './dto/publish-command.dto';
import {
  extractSensorMetrics,
  pickLiveStatePayload,
  pickSensorPayload,
} from './sensor-payload.util';

// Topic patterns
const BACKFILL_TOPIC_REGEX = /^sagana\/devices\/([^/]+)\/telemetry\/backfill$/;
const TELEMETRY_TOPIC_REGEX = /^sagana\/devices\/([^/]+)\/telemetry$/;
const STATUS_TOPIC_REGEX = /^sagana\/devices\/([^/]+)\/status$/;
const EVENT_TOPIC_REGEX = /^sagana\/devices\/([^/]+)\/events$/;

const MIN_VALID_BACKFILL_MS = Date.UTC(2023, 10, 14); // 2023-11-14 UTC
const MAX_FUTURE_SKEW_MS = 5 * 60_000;

const DEFAULT_HOT_PATH_INTERVAL_MS = 60_000;
const DEFAULT_COLD_PATH_INTERVAL_MS = 900_000;

@Injectable()
export class TelemetryService implements OnModuleInit, OnModuleDestroy {
  private readonly lastHotPathByMachineId = new Map<string, number>();
  private readonly lastColdPathByBatchId = new Map<string, number>();
  private readonly pendingSnapshotByBatchId = new Map<
    string,
    Prisma.InputJsonObject
  >();

  constructor(
    private readonly mqttService: MqttService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly telemetryGateway: TelemetryGateway,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  private resolveBackfillRecordedAt(rawRecordedAt: unknown): Date {
    if (
      typeof rawRecordedAt === 'number' &&
      Number.isFinite(rawRecordedAt) &&
      rawRecordedAt > 0
    ) {
      const epochMs =
        rawRecordedAt < 1e12 ? rawRecordedAt * 1000 : rawRecordedAt;
      if (
        epochMs >= MIN_VALID_BACKFILL_MS &&
        epochMs <= Date.now() + MAX_FUTURE_SKEW_MS
      ) {
        return new Date(epochMs);
      }
    }
    return new Date();
  }

  private async handleBackfillTelemetry(
    macAddress: string,
    rawString: string,
  ): Promise<void> {
    let parsedData: Record<string, unknown> = {};
    try {
      parsedData = JSON.parse(rawString) as Record<string, unknown>;
    } catch {
      this.logger.warn(
        `Invalid JSON in backfill telemetry from MAC=${macAddress}. Ignoring.`,
        TelemetryService.name,
      );
      return;
    }

    const recordedAt = this.resolveBackfillRecordedAt(parsedData.recordedAt);

    const machine = await this.prisma.machine.findUnique({
      where: { macAddress },
      select: {
        id: true,
        removedAt: true,
        batches: {
          where: {
            startDate: { lte: recordedAt },
            OR: [
              { completionDate: null, status: 'active' },
              { completionDate: { gte: recordedAt } },
            ],
          },
          orderBy: { startDate: 'desc' },
          select: { id: true, startDate: true, completionDate: true },
          take: 1,
        },
      },
    });

    if (!machine || machine.removedAt) {
      if (machine?.removedAt) {
        await this.mqttService.publish(
          `sagana/devices/${macAddress}/commands`,
          { action: 'FACTORY_RESET' },
        );
      }
      this.logger.warn(
        `Received backfill from ${machine?.removedAt ? 'removed' : 'unknown'} MAC: ${macAddress}. Ignoring.`,
        TelemetryService.name,
      );
      return;
    }

    const targetBatch = machine.batches?.[0];
    if (!targetBatch) return;

    if (
      (targetBatch.startDate && recordedAt < new Date(targetBatch.startDate)) ||
      (targetBatch.completionDate &&
        recordedAt > new Date(targetBatch.completionDate))
    ) {
      return;
    }

    const existing = await this.prisma.sensorReading.findFirst?.({
      where: { batchId: targetBatch.id, recordedAt },
      select: { id: true },
    });
    if (existing) return;

    const sensorPayload = pickSensorPayload(
      parsedData,
    ) as Prisma.InputJsonObject;
    await createWithUniqueIdRetry(() =>
      this.prisma.sensorReading.create({
        data: {
          id: generateId('RD'),
          batchId: targetBatch.id,
          payload: sensorPayload,
          recordedAt,
        },
      }),
    );

    this.logger.log(
      `📦 [Backfill] Saved offline reading for batch=${targetBatch.id} (recordedAt=${recordedAt.toISOString()})`,
      TelemetryService.name,
    );
  }

  private getHotPathIntervalMs(): number {
    const raw = this.configService?.get<number>(
      'TELEMETRY_HOT_PATH_INTERVAL_MS',
    );
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
      ? raw
      : DEFAULT_HOT_PATH_INTERVAL_MS;
  }

  private getColdPathIntervalMs(): number {
    const raw = this.configService?.get<number>(
      'TELEMETRY_COLD_PATH_INTERVAL_MS',
    );
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
      ? raw
      : DEFAULT_COLD_PATH_INTERVAL_MS;
  }

  private shouldRunHotPath(machineId: string, now: number): boolean {
    const intervalMs = this.getHotPathIntervalMs();
    if (intervalMs === 0) return true;
    const lastSentAt = this.lastHotPathByMachineId.get(machineId);
    return lastSentAt === undefined || now - lastSentAt >= intervalMs;
  }

  private async shouldSaveColdPath(
    batchId: string,
    now: number,
  ): Promise<boolean> {
    const intervalMs = this.getColdPathIntervalMs();
    if (intervalMs === 0) return true;
    let lastSavedAt = this.lastColdPathByBatchId.get(batchId);
    if (lastSavedAt === undefined) {
      const latest = await this.prisma.sensorReading.findFirst?.({
        where: { batchId },
        orderBy: { recordedAt: 'desc' },
        select: { recordedAt: true },
      });
      if (!latest?.recordedAt) return true;
      lastSavedAt = latest.recordedAt.getTime();
      this.lastColdPathByBatchId.set(batchId, lastSavedAt);
    }
    return now - lastSavedAt >= intervalMs;
  }

  onModuleInit() {
    this.mqttService.onMessage((topic, payload) => {
      void this.handleIncomingMqttMessage(topic, payload);
    });
  }

  async onModuleDestroy() {
    const pending = Array.from(this.pendingSnapshotByBatchId.entries());
    this.pendingSnapshotByBatchId.clear();
    for (const [batchId, payload] of pending) {
      try {
        await createWithUniqueIdRetry(() =>
          this.prisma.sensorReading.create({
            data: {
              id: generateId('RD'),
              batchId,
              payload,
            },
          }),
        );
      } catch (err) {
        this.logger.warn(
          `Failed to flush pending telemetry for batch=${batchId}: ${err instanceof Error ? err.message : err}`,
          TelemetryService.name,
        );
      }
    }
  }

  async handleIncomingMqttMessage(topic: string, payload: Buffer) {
    try {
      const rawString = payload.toString();
      if (!rawString) return;

      // 1. Device online / offline status (from LWT or status topic)
      const statusMatch = STATUS_TOPIC_REGEX.exec(topic);
      if (statusMatch) {
        const macAddress = statusMatch[1];
        let statusData: { status?: string } = {};
        try {
          statusData = JSON.parse(rawString) as { status?: string };
        } catch {
          statusData = { status: rawString };
        }

        const machine = await this.prisma.machine.findUnique({
          where: { macAddress },
          select: {
            id: true,
            name: true,
            barangayId: true,
            status: true,
            removedAt: true,
            configuration: true,
            batches: {
              where: { status: 'active' },
              select: { id: true },
              take: 1,
            },
          },
        });

        if (!machine || machine.removedAt) {
          if (machine?.removedAt && statusData.status === 'online') {
            await this.mqttService.publish(
              `sagana/devices/${macAddress}/commands`,
              { action: 'FACTORY_RESET' },
            );
          }
          this.logger.warn(
            `Received status from ${machine?.removedAt ? 'removed' : 'unknown'} MAC: ${macAddress}. Ignoring.`,
            TelemetryService.name,
          );
          return;
        }

        const isOnline = statusData.status === 'online';
        const machineStatus = isOnline ? 'active' : 'offline';
        const previousStatus = machine.status;

        await this.prisma.machine.update({
          where: { macAddress },
          data: {
            status: machineStatus,
            lastSeen: isOnline ? new Date() : undefined,
          },
        });

        this.logger.log(
          `📡 [Device Status] MAC=${macAddress} (id=${machine.id}): ${machineStatus} (was ${previousStatus})`,
          TelemetryService.name,
        );

        if (isOnline && machine.name) {
          await this.mqttService.publish(
            `sagana/devices/${macAddress}/commands`,
            { action: 'SET_NAME', name: machine.name },
          );
        }

        // Device Twin: push saved aeration config on reconnect
        const aerationConfig = (
          machine.configuration as Record<string, unknown> | null
        )?.aeration as Record<string, unknown> | undefined;
        if (
          isOnline &&
          aerationConfig &&
          Object.keys(aerationConfig).length > 0
        ) {
          await this.mqttService.publish(
            `sagana/devices/${macAddress}/commands`,
            { action: 'AERATION_CONFIG', payload: aerationConfig },
          );
          this.logger.log(
            `📡 [Device Twin] Pushed AERATION_CONFIG to ${macAddress} on reconnect`,
            TelemetryService.name,
          );
        }

        const moistureConfig = (
          machine.configuration as Record<string, unknown> | null
        )?.moisture as Record<string, unknown> | undefined;
        if (
          isOnline &&
          moistureConfig &&
          Object.keys(moistureConfig).length > 0
        ) {
          await this.mqttService.publish(
            `sagana/devices/${macAddress}/commands`,
            { action: 'MOISTURE_CONFIG', payload: moistureConfig },
          );
          this.logger.log(
            `📡 [Device Twin] Pushed MOISTURE_CONFIG to ${macAddress} on reconnect`,
            TelemetryService.name,
          );
        }

        // Device Twin: sync active batch state so firmware only publishes telemetry when composting
        if (isOnline) {
          const hasActiveBatch = (machine.batches?.length ?? 0) > 0;
          await this.mqttService.publish(
            `sagana/devices/${macAddress}/commands`,
            { action: 'BATCH_STATE', payload: { active: hasActiveBatch } },
          );
        }

        this.telemetryGateway.broadcastStatus({
          machineId: machine.id,
          macAddress,
          status: machineStatus,
          barangayId: machine.barangayId,
        });

        // Generate and broadcast alert only on state transition to avoid spamming
        const hasTransitioned = previousStatus !== machineStatus;

        if (hasTransitioned && machine.barangayId) {
          if (!isOnline) {
            const notif = await createWithUniqueIdRetry(() =>
              this.prisma.notification.create({
                data: {
                  id: generateId('NT'),
                  barangayId: machine.barangayId,
                  machineId: machine.id,
                  type: 'machine',
                  severity: 'warning',
                  title: `${machine.name || 'Machine'} Offline`,
                  message: `${machine.name || 'Machine'} has disconnected or gone offline.`,
                  metadata: { macAddress, status: machineStatus },
                },
              }),
            );
            this.telemetryGateway.broadcastNotification(machine.barangayId, {
              id: notif.id,
              barangayId: notif.barangayId,
              machineId: notif.machineId,
              batchId: notif.batchId,
              type: notif.type,
              severity: notif.severity,
              title: notif.title,
              message: notif.message,
              metadata: notif.metadata,
              isRead: notif.isRead,
              readAt: notif.readAt ? notif.readAt.toISOString() : null,
              createdAt: notif.createdAt.toISOString(),
            });
          } else if (previousStatus === 'offline') {
            const notif = await createWithUniqueIdRetry(() =>
              this.prisma.notification.create({
                data: {
                  id: generateId('NT'),
                  barangayId: machine.barangayId,
                  machineId: machine.id,
                  type: 'machine',
                  severity: 'info',
                  title: `${machine.name || 'Machine'} Back Online`,
                  message: `${machine.name || 'Machine'} has reconnected and resumed telemetry streaming.`,
                  metadata: { macAddress, status: machineStatus },
                },
              }),
            );
            this.telemetryGateway.broadcastNotification(machine.barangayId, {
              id: notif.id,
              barangayId: notif.barangayId,
              machineId: notif.machineId,
              batchId: notif.batchId,
              type: notif.type,
              severity: notif.severity,
              title: notif.title,
              message: notif.message,
              metadata: notif.metadata,
              isRead: notif.isRead,
              readAt: notif.readAt ? notif.readAt.toISOString() : null,
              createdAt: notif.createdAt.toISOString(),
            });
          }
        }
        return;
      }

      // 2. Automation event stream (discrete state changes: blower, sprinkler, e-stop)
      const eventMatch = EVENT_TOPIC_REGEX.exec(topic);
      if (eventMatch) {
        const macAddress = eventMatch[1];
        let eventPayload: Record<string, unknown> = {};
        try {
          eventPayload = JSON.parse(rawString) as Record<string, unknown>;
        } catch {
          eventPayload = { raw: rawString };
        }

        const machine = await this.prisma.machine.findUnique({
          where: { macAddress },
          include: {
            batches: {
              where: { status: 'active' },
              take: 1,
            },
          },
        });

        if (!machine || machine.removedAt) {
          this.logger.warn(
            `Received event from ${machine?.removedAt ? 'removed' : 'unknown'} MAC: ${macAddress}. Ignoring.`,
            TelemetryService.name,
          );
          return;
        }

        const activeBatch = machine.batches[0];
        let type = (eventPayload.type as string) || 'unknown';
        const metaObj =
          (eventPayload.metadata as Record<string, unknown>) ?? eventPayload;

        // Normalize legacy or raw firmware state transition event types
        if (
          type === 'aeration_state_change' ||
          type === 'blower_cycle_on' ||
          type === 'blower_cycle_rest'
        ) {
          const rawSpeed =
            typeof metaObj.speed === 'number'
              ? metaObj.speed
              : typeof eventPayload.speed === 'number'
                ? eventPayload.speed
                : undefined;
          const stateStr = (
            typeof metaObj.state === 'string'
              ? metaObj.state
              : typeof eventPayload.state === 'string'
                ? eventPayload.state
                : ''
          ).toUpperCase();
          const isOff =
            type === 'blower_cycle_rest' ||
            stateStr.includes('OFF') ||
            stateStr.includes('IDLE') ||
            rawSpeed === 0;
          type = isOff ? 'blower_off' : 'blower_on';
        } else if (
          type === 'moisture_dosing_start' ||
          type === 'sprinkler_pulse_on'
        ) {
          type = 'sprinkler_on';
        } else if (
          type === 'moisture_recovery_reached' ||
          type === 'sprinkler_pulse_rest'
        ) {
          type = 'sprinkler_off';
        } else if (type === 'estop_activated' || type === 'e_stop') {
          type = 'emergency_stop';
        }

        // Format user-friendly message, replacing generic transition descriptions
        const rawMsg =
          typeof eventPayload.message === 'string' ? eventPayload.message : '';
        const isGenericMessage =
          !rawMsg ||
          rawMsg.toLowerCase().includes('state transition') ||
          rawMsg.toLowerCase().includes('pulse') ||
          rawMsg.toLowerCase().includes('dosing sequence') ||
          rawMsg.toLowerCase().includes('hysteresis') ||
          rawMsg.toLowerCase().includes('test button');

        const message = isGenericMessage
          ? this.formatAutomationMessage(type, { ...metaObj, ...eventPayload })
          : rawMsg;

        const metadata =
          (eventPayload.metadata as Prisma.InputJsonObject) ??
          (eventPayload as Prisma.InputJsonObject);

        // Emergency stop and alarms trigger critical notifications; doors trigger machine events
        const isCritical =
          type === 'emergency_stop' || type === 'e_stop' || type === 'alarm';
        const isDoorEvent =
          type === 'top_lid_opened' ||
          type === 'top_lid_closed' ||
          type === 'middle_door_opened' ||
          type === 'middle_door_closed';
        const isCollectionNotice = type === 'collection_screen_required';

        const notifType =
          isDoorEvent || isCollectionNotice ? 'machine' : 'automation';
        const severity = isCritical
          ? 'critical'
          : isCollectionNotice
            ? 'warning'
            : 'info';
        const title = this.formatAutomationTitle(
          machine.name || 'Machine',
          type,
        );
        const notifMessage = isCollectionNotice
          ? `To lift or lower the floor of ${machine.name || 'this machine'}, open the Collection or Rejection process screen in the app first.`
          : isCritical || isDoorEvent
            ? `${machine.name || 'Machine'}: ${message}`
            : message;

        let notif: {
          id: string;
          barangayId: string;
          machineId: string | null;
          batchId: string | null;
          type: string;
          severity: string;
          title: string;
          message: string;
          metadata: unknown;
          isRead: boolean;
          readAt: Date | null;
          createdAt: Date;
        } | null = null;

        if (machine.barangayId) {
          notif = await createWithUniqueIdRetry(() =>
            this.prisma.notification.create({
              data: {
                id: generateId('NT'),
                barangayId: machine.barangayId,
                machineId: machine.id,
                batchId: activeBatch?.id ?? null,
                type: notifType,
                severity,
                title,
                message: notifMessage,
                metadata: {
                  ...(metadata as Record<string, unknown>),
                  macAddress,
                  eventType: type,
                },
              },
            }),
          );

          // Only broadcast to notification bell feed if critical, security/door event, or collection screen reminder
          if (isCritical || isDoorEvent || isCollectionNotice) {
            this.telemetryGateway.broadcastNotification(machine.barangayId, {
              id: notif.id,
              barangayId: notif.barangayId,
              machineId: notif.machineId,
              batchId: notif.batchId,
              type: notif.type,
              severity: notif.severity,
              title: notif.title,
              message: notif.message,
              metadata: notif.metadata,
              isRead: notif.isRead,
              readAt: notif.readAt ? notif.readAt.toISOString() : null,
              createdAt: notif.createdAt.toISOString(),
            });
          }
        }

        if (type === 'blower_on' || type === 'blower_off') {
          const prevLive =
            (machine.liveState as Record<string, unknown> | null) ?? {};
          const prevActuators =
            (prevLive.actuators as Record<string, unknown> | null) ?? {};
          const prevAutomation =
            (prevLive.automation as Record<string, unknown> | null) ?? {};
          const nextBlowerOn = type === 'blower_on';
          const mergedMeta = { ...metaObj, ...eventPayload };
          const rawMinutes =
            typeof mergedMeta.durationMinutes === 'number' &&
            Number.isFinite(mergedMeta.durationMinutes) &&
            mergedMeta.durationMinutes > 0
              ? mergedMeta.durationMinutes
              : typeof mergedMeta.durationSeconds === 'number' &&
                  Number.isFinite(mergedMeta.durationSeconds) &&
                  mergedMeta.durationSeconds > 0
                ? mergedMeta.durationSeconds / 60
                : null;
          const durationMinutes = rawMinutes ?? (nextBlowerOn ? 5 : 15);
          const rawSpeed =
            typeof mergedMeta.speed === 'number' &&
            Number.isFinite(mergedMeta.speed) &&
            mergedMeta.speed > 0
              ? mergedMeta.speed
              : null;
          const nowDate = new Date();
          const nowIso = nowDate.toISOString();

          await this.prisma.machine.update({
            where: { macAddress },
            data: {
              lastSeen: nowDate,
              liveState: {
                ...prevLive,
                updatedAt: nowIso,
                aerationUpdatedAt: nowIso,
                actuators: {
                  ...prevActuators,
                  blower_running: nextBlowerOn,
                  blower_speed_percent: nextBlowerOn ? (rawSpeed ?? 100) : 0,
                },
                automation: {
                  ...prevAutomation,
                  aeration_remaining_ms: Math.round(durationMinutes * 60_000),
                },
              },
            },
          });
        }

        this.logger.log(
          `⚡ [Automation Event] MAC=${macAddress} (machineId=${machine.id}): ${type} - ${message}`,
          TelemetryService.name,
        );

        this.telemetryGateway.broadcastAutomationLog({
          id: notif?.id ?? `auto-${Date.now()}`,
          machineId: machine.id,
          batchId: activeBatch?.id ?? null,
          type,
          message,
          metadata: {
            ...(metadata as Record<string, unknown>),
            macAddress,
            eventType: type,
          },
          createdAt: notif
            ? notif.createdAt.toISOString()
            : new Date().toISOString(),
          macAddress,
          barangayId: machine.barangayId,
        });

        return;
      }

      // 3. Offline buffered telemetry backfill stream
      const backfillMatch = BACKFILL_TOPIC_REGEX.exec(topic);
      if (backfillMatch) {
        await this.handleBackfillTelemetry(backfillMatch[1], rawString);
        return;
      }

      // 4. Sensor telemetry stream
      const telemetryMatch = TELEMETRY_TOPIC_REGEX.exec(topic);
      if (!telemetryMatch) return;

      const macAddress = telemetryMatch[1];

      let parsedData: Record<string, unknown> = {};
      try {
        parsedData = JSON.parse(rawString) as Record<string, unknown>;
      } catch {
        parsedData = { raw: rawString };
      }

      // Look up machine by MAC and any active batch for sensor reading association
      const machine = await this.prisma.machine.findUnique({
        where: { macAddress },
        select: {
          id: true,
          name: true,
          barangayId: true,
          removedAt: true,
          batches: {
            where: { status: 'active' },
            select: { id: true },
            take: 1,
          },
        },
      });

      if (!machine || machine.removedAt) {
        if (machine?.removedAt) {
          await this.mqttService.publish(
            `sagana/devices/${macAddress}/commands`,
            { action: 'FACTORY_RESET' },
          );
        }
        this.logger.warn(
          `Received telemetry from ${machine?.removedAt ? 'removed' : 'unknown'} MAC: ${macAddress}. Ignoring.`,
          TelemetryService.name,
        );
        return;
      }

      const now = Date.now();
      const runHotPath = this.shouldRunHotPath(machine.id, now);
      const activeBatch = machine.batches?.[0];
      const { temperature: temp } = extractSensorMetrics(parsedData);
      const isAnomaly = temp !== null && temp > 75;
      const runColdPath = activeBatch
        ? isAnomaly || (await this.shouldSaveColdPath(activeBatch.id, now))
        : false;

      if (activeBatch) {
        const sensorPayload = pickSensorPayload(
          parsedData,
        ) as Prisma.InputJsonObject;
        if (runColdPath) {
          await createWithUniqueIdRetry(() =>
            this.prisma.sensorReading.create({
              data: {
                id: generateId('RD'),
                batchId: activeBatch.id,
                payload: sensorPayload,
              },
            }),
          );
          this.lastColdPathByBatchId.set(activeBatch.id, now);
          this.pendingSnapshotByBatchId.delete(activeBatch.id);
        } else {
          this.pendingSnapshotByBatchId.set(activeBatch.id, sensorPayload);
        }
      }

      if (runHotPath || runColdPath) {
        // Update lastSeen, liveState (doors/actuators/automation), and broadcast live telemetry
        const liveState = pickLiveStatePayload(parsedData);
        await this.prisma.machine.update({
          where: { macAddress },
          data: {
            lastSeen: new Date(),
            status: 'active',
            ...(liveState
              ? { liveState: liveState as Prisma.InputJsonObject }
              : {}),
          },
        });

        const enrichedPayload = {
          ...parsedData,
          machineId: machine.id,
          macAddress,
          name: machine.name,
          barangayId: machine.barangayId,
          timestamp: new Date().toISOString(),
        };

        this.logger.log(
          `📥 [Telemetry Ingest] MAC=${macAddress} (id=${machine.id}) [hot=${runHotPath}, cold=${runColdPath}]: ${rawString}`,
          TelemetryService.name,
        );

        this.telemetryGateway.broadcastTelemetry(enrichedPayload);
        this.lastHotPathByMachineId.set(machine.id, now);
      }

      // Trigger critical sensor notification if temperature exceeds safety threshold (75°C)
      if (isAnomaly && machine.barangayId) {
        const notif = await createWithUniqueIdRetry(() =>
          this.prisma.notification.create({
            data: {
              id: generateId('NT'),
              barangayId: machine.barangayId,
              machineId: machine.id,
              type: 'sensor',
              severity: 'critical',
              title: 'High Temperature Alert',
              message: `${machine.name || 'Machine'} recorded core temperature of ${temp}°C exceeding threshold.`,
              metadata: { temperature: temp, macAddress },
            },
          }),
        );
        this.telemetryGateway.broadcastNotification(machine.barangayId, {
          id: notif.id,
          barangayId: notif.barangayId,
          machineId: notif.machineId,
          batchId: notif.batchId,
          type: notif.type,
          severity: notif.severity,
          title: notif.title,
          message: notif.message,
          metadata: notif.metadata,
          isRead: notif.isRead,
          readAt: notif.readAt ? notif.readAt.toISOString() : null,
          createdAt: notif.createdAt.toISOString(),
        });
      }
    } catch (err) {
      this.logger.error(
        `Failed to process MQTT message from topic ${topic}: ${err instanceof Error ? err.message : err}`,
        TelemetryService.name,
      );
    }
  }

  async sendCommandToDevice(
    userId: string,
    macAddress: string,
    command: PublishCommandDto,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { barangayId: true },
    });

    if (!user?.barangayId) {
      throw new ForbiddenException(
        'User is not associated with a barangay. Contact your administrator.',
      );
    }

    const machine = await this.prisma.machine.findUnique({
      where: { macAddress },
      select: { id: true, barangayId: true, removedAt: true },
    });

    if (!machine || machine.removedAt) {
      throw new NotFoundException('Machine not found');
    }

    if (machine.barangayId !== user.barangayId) {
      throw new ForbiddenException(
        'You do not have permission to control this machine.',
      );
    }

    const topic = `sagana/devices/${macAddress}/commands`;
    await this.mqttService.publish(topic, command);

    this.logger.log(
      `Dispatched command '${command.action}' to MAC ${macAddress}`,
      TelemetryService.name,
    );

    // Device Twin: Persist actuator configuration changes to database atomically
    const isAerationConfig = command.action === 'AERATION_CONFIG';
    const isMoistureConfig = command.action === 'MOISTURE_CONFIG';
    if ((isAerationConfig || isMoistureConfig) && command.payload) {
      const configKey = isAerationConfig ? 'aeration' : 'moisture';
      const updatedMachine = await this.prisma.$transaction(
        async (tx) => {
          // Serialize merges for this machine; a lock failure rejects the
          // request without retrying the command already published to MQTT.
          const [row] = await tx.$queryRaw<
            {
              id: string;
              configuration: Prisma.JsonValue;
              liveState?: Prisma.JsonValue;
            }[]
          >`
            SELECT "machine_id" AS id, "configuration", "live_state" AS "liveState"
            FROM "machines"
            WHERE "mac_address" = ${macAddress}
            FOR UPDATE
          `;
          if (!row) return null;

          const currentConfig =
            (row.configuration as Record<string, unknown> | null) ?? {};
          const payload = command.payload ?? {};
          const isManual = payload.mode === 'manual';
          const manualOn = isManual ? payload.manualOn === true : false;
          const nowIso = new Date().toISOString();
          const newConfig = {
            ...currentConfig,
            [configKey]: {
              ...((currentConfig[configKey] as Record<
                string,
                unknown
              > | null) ?? {}),
              ...payload,
              manualOn,
              updatedAt: nowIso,
            },
          };

          let nextLiveState: Prisma.InputJsonValue | undefined;
          if (isAerationConfig && !isManual) {
            const prevLive =
              (row.liveState as Record<string, unknown> | null) ?? {};
            const prevActuators =
              (prevLive.actuators as Record<string, unknown> | null) ?? {};
            const prevAutomation =
              (prevLive.automation as Record<string, unknown> | null) ?? {};
            const nextMode = payload.mode === 'custom' ? 'custom' : 'default';
            const offMin =
              nextMode === 'custom' &&
              typeof payload.offMinutes === 'number' &&
              Number.isFinite(payload.offMinutes) &&
              payload.offMinutes > 0
                ? payload.offMinutes
                : 4;

            nextLiveState = {
              ...prevLive,
              updatedAt: nowIso,
              aerationUpdatedAt: nowIso,
              actuators: {
                ...prevActuators,
                blower_running: false,
                blower_speed_percent: 0,
              },
              automation: {
                ...prevAutomation,
                aeration_mode: nextMode,
                aeration_remaining_ms: Math.round(offMin * 60_000),
              },
            } as Prisma.InputJsonValue;
          }

          return tx.machine.update({
            where: { id: row.id },
            data: {
              configuration: newConfig as Prisma.InputJsonValue,
              ...(nextLiveState ? { liveState: nextLiveState } : {}),
            },
            select: {
              id: true,
              barangayId: true,
              name: true,
              macAddress: true,
            },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
      );

      if (updatedMachine) {
        await this.syncManualOverrideNotification(
          updatedMachine.id,
          updatedMachine.barangayId,
          updatedMachine.name || 'Machine',
          updatedMachine.macAddress || macAddress,
          configKey,
          command.payload.mode === 'manual',
          command.payload.mode === 'manual' &&
            command.payload.manualOn === true,
        );

        this.telemetryGateway.broadcastMachineUpdated({
          machineId: updatedMachine.id,
          barangayId: updatedMachine.barangayId,
        });
      }
    }

    return {
      success: true,
      machineId: machine.id,
      macAddress,
      action: command.action,
      timestamp: new Date().toISOString(),
    };
  }

  private async syncManualOverrideNotification(
    machineId: string,
    barangayId: string | null,
    machineName: string,
    macAddress: string,
    kind: 'aeration' | 'moisture',
    active: boolean,
    manualOn: boolean,
  ) {
    if (
      !barangayId ||
      typeof this.prisma.notification?.findMany !== 'function'
    ) {
      return;
    }

    const existing = await this.prisma.notification.findMany({
      where: {
        machineId,
        type: 'manual_override',
        isRead: false,
      },
      orderBy: { createdAt: 'desc' },
    });

    const matching = existing.filter((n) => {
      const meta = n.metadata as Record<string, unknown> | null;
      return meta?.kind === kind;
    });

    if (active) {
      const label = kind === 'aeration' ? 'Aeration' : 'Moisture management';
      const stateText = manualOn ? 'ON' : 'OFF';
      const actionText = manualOn ? 'Turn off' : 'Turn on';
      const message = `${label} is in manual mode (${stateText}). Tap ${actionText} to toggle.`;
      const metadataPayload = {
        machineId,
        machineName,
        macAddress,
        kind,
        route: `/machines/${machineId}/${kind === 'moisture' ? 'moisture-settings' : 'aeration-settings'}`,
        active: true,
        manualOn,
        persistent: true,
      };

      if (matching.length > 0) {
        const updated = await this.prisma.notification.update({
          where: { id: matching[0].id },
          data: {
            message,
            metadata: metadataPayload,
          },
        });
        this.telemetryGateway.broadcastNotification(barangayId, {
          id: updated.id,
          barangayId,
          machineId,
          type: updated.type,
          severity: updated.severity,
          title: updated.title,
          message: updated.message,
          metadata: metadataPayload,
          createdAt: updated.createdAt.toISOString(),
        });
        return;
      }

      const notif = await createWithUniqueIdRetry(() =>
        this.prisma.notification.create({
          data: {
            id: generateId('NT'),
            barangayId,
            machineId,
            type: 'manual_override',
            severity: 'warning',
            title: `${machineName}: ${label} in manual mode`,
            message,
            metadata: metadataPayload,
          },
        }),
      );

      this.telemetryGateway.broadcastNotification(barangayId, {
        id: notif.id,
        barangayId,
        machineId,
        type: notif.type,
        severity: notif.severity,
        title: notif.title,
        message: notif.message,
        metadata: (notif.metadata as Record<string, unknown>) ?? {},
        createdAt: notif.createdAt.toISOString(),
      });
      return;
    }

    if (matching.length === 0) return;
    const ids = matching.map((n) => n.id);
    if (typeof this.prisma.notification?.deleteMany === 'function') {
      await this.prisma.notification.deleteMany({
        where: { id: { in: ids } },
      });
    } else {
      const now = new Date();
      await Promise.all(
        matching.map((n) => {
          const meta = (n.metadata as Record<string, unknown> | null) ?? {};
          return this.prisma.notification.update({
            where: { id: n.id },
            data: {
              isRead: true,
              readAt: now,
              metadata: {
                ...meta,
                active: false,
                persistent: false,
              },
            },
          });
        }),
      );
    }

    this.telemetryGateway.broadcastNotification(barangayId, {
      id: matching[0].id,
      barangayId,
      machineId,
      type: 'manual_override_cleared',
      severity: 'info',
      title: `${machineName}: Manual mode turned off`,
      message: '',
      metadata: { machineId, kind, active: false },
      createdAt: new Date().toISOString(),
    });
  }

  private formatAutomationTitle(
    machineName: string,
    eventType: string,
  ): string {
    const prefix = machineName ? `${machineName}: ` : '';
    switch (eventType) {
      case 'blower_on':
        return `${prefix}Aeration Blower Started`;
      case 'blower_off':
        return `${prefix}Aeration Blower Stopped`;
      case 'sprinkler_on':
        return `${prefix}Sprinkler Dosing Started`;
      case 'sprinkler_off':
        return `${prefix}Sprinkler Dosing Stopped`;
      case 'sprinkler_pulse_on':
        return `${prefix}Sprinkler Pulse Active`;
      case 'sprinkler_pulse_rest':
        return `${prefix}Sprinkler Pulse Resting`;
      case 'moisture_dosing_start':
        return `${prefix}Moisture Dosing Initiated`;
      case 'moisture_recovery_reached':
        return `${prefix}Target Moisture Reached`;
      case 'emergency_stop':
      case 'e_stop':
        return 'Emergency Stop Triggered';
      case 'top_lid_opened':
        return `${machineName || 'Machine'} Top Lid Opened`;
      case 'top_lid_closed':
        return `${machineName || 'Machine'} Top Lid Closed`;
      case 'middle_door_opened':
        return `${machineName || 'Machine'} Middle Door Opened`;
      case 'middle_door_closed':
        return `${machineName || 'Machine'} Middle Door Closed`;
      case 'actuator_extending':
        return `${prefix}Floor Raising`;
      case 'actuator_extended':
        return `${prefix}Floor Raised`;
      case 'actuator_retracting':
        return `${prefix}Floor Lowering`;
      case 'actuator_retracted':
        return `${prefix}Floor Lowered`;
      case 'collection_screen_required':
        return `${prefix}Collection Screen Required`;
      default:
        return `${prefix}Automation Event (${eventType})`;
    }
  }

  private formatAutomationMessage(
    type: string,
    payload: Record<string, unknown>,
  ): string {
    const rawDuration =
      payload.durationMinutes ??
      (typeof payload.durationSeconds === 'number'
        ? Math.round(payload.durationSeconds / 60)
        : undefined);
    const duration =
      typeof rawDuration === 'number' || typeof rawDuration === 'string'
        ? String(rawDuration)
        : undefined;

    const rawMoisture = payload.targetMoisture ?? payload.moistureTarget;
    const targetMoisture =
      typeof rawMoisture === 'number' || typeof rawMoisture === 'string'
        ? String(rawMoisture)
        : undefined;

    switch (type) {
      case 'blower_on':
        return `The air blower has been turned on and will be running for ${duration ?? '5'} minutes.`;
      case 'blower_off':
        return `The air blower has been turned off and will be turned off for ${duration ?? '15'} minutes.`;
      case 'sprinkler_on':
        return `The sprinkler has been turned on and will be running until moisture hits ${targetMoisture ?? '60'}%.`;
      case 'sprinkler_off':
        return `The sprinkler has been turned off as it already reached ${targetMoisture ?? '60'}%.`;
      case 'emergency_stop':
      case 'e_stop':
      case 'estop_activated': {
        const payloadMsg =
          typeof payload.message === 'string'
            ? payload.message.toLowerCase()
            : '';
        if (
          payload.actuator === 'sprinkler' ||
          payloadMsg.includes('sprinkler')
        ) {
          return 'The sprinkler has been stopped due to an emergency.';
        }
        return 'The air blower has been stopped due to an emergency.';
      }
      case 'top_lid_opened':
        return 'Feedstock top lid opened';
      case 'top_lid_closed':
        return 'Feedstock top lid closed';
      case 'middle_door_opened':
        return 'Compost middle door opened';
      case 'middle_door_closed':
        return 'Compost middle door closed';
      case 'actuator_extending':
        return 'Linear actuator raising floor';
      case 'actuator_extended':
        return 'Linear actuator floor raised';
      case 'actuator_retracting':
        return 'Linear actuator dropping floor';
      case 'actuator_retracted':
        return 'Linear actuator floor lowered';
      default:
        return `Automation event: ${type}`;
    }
  }
}
