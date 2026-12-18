import { ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { LoggerService } from '../../core/logger/logger.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { MqttService } from '../../infrastructure/mqtt/mqtt.service';
import { TelemetryGateway } from '../telemetry/telemetry.gateway';
import { MachinesService } from './machines.service';

describe('MachinesService', () => {
  let service: MachinesService;
  let prisma: {
    user: { findUnique: jest.Mock };
    machine: { findFirst: jest.Mock; update: jest.Mock };
    compostBatch: { findFirst: jest.Mock };
    sensorReading: { findFirst: jest.Mock };
    notification: {
      findFirst: jest.Mock;
      create: jest.Mock;
      deleteMany: jest.Mock;
    };
  };
  let logger: { log: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let mqttService: { publish: jest.Mock };
  let telemetryGateway: {
    broadcastMachineRemoved: jest.Mock;
    broadcastNotification: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          barangayId: 'brgy_1',
          firstName: 'Juan',
          lastName: 'Dela Cruz',
        }),
      },
      machine: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'M123456',
          barangayId: 'brgy_1',
          macAddress: 'AA:BB:CC:DD:EE:FF',
          name: 'Composter 1',
          removedAt: null,
        }),
        update: jest.fn().mockResolvedValue({
          id: 'M123456',
          barangayId: 'brgy_1',
          macAddress: 'AA:BB:CC:DD:EE:FF',
          status: 'inactive',
        }),
      },
      compostBatch: { findFirst: jest.fn().mockResolvedValue(null) },
      sensorReading: { findFirst: jest.fn().mockResolvedValue(null) },
      notification: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: 'NT123456',
          type: 'machine',
          severity: 'warning',
          title: 'Composter 1 Removed',
          message: 'Composter 1 was removed by Juan Dela Cruz.',
          metadata: { status: 'removed' },
          createdAt: new Date('2026-12-18T06:00:00.000Z'),
        }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    mqttService = { publish: jest.fn().mockResolvedValue(undefined) };
    telemetryGateway = {
      broadcastMachineRemoved: jest.fn(),
      broadcastNotification: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MachinesService,
        { provide: PrismaService, useValue: prisma },
        { provide: LoggerService, useValue: logger },
        { provide: MqttService, useValue: mqttService },
        { provide: TelemetryGateway, useValue: telemetryGateway },
      ],
    }).compile();

    service = module.get<MachinesService>(MachinesService);
  });

  describe('remove', () => {
    it('soft-deletes machine, publishes FACTORY_RESET, and broadcasts removal', async () => {
      const result = await service.remove('user_1', 'M123456');

      expect(result).toEqual({
        success: true,
        message: 'Machine removed successfully',
      });
      expect(prisma.machine.update).toHaveBeenCalledWith({
        where: { id: 'M123456' },
        data: { removedAt: expect.any(Date), status: 'inactive' },
      });
      expect(mqttService.publish).toHaveBeenCalledWith(
        'sagana/devices/AA:BB:CC:DD:EE:FF/commands',
        { action: 'FACTORY_RESET' },
      );
      expect(telemetryGateway.broadcastMachineRemoved).toHaveBeenCalledWith({
        machineId: 'M123456',
        barangayId: 'brgy_1',
      });
      expect(prisma.notification.deleteMany).toHaveBeenCalledWith({
        where: { machineId: 'M123456', type: 'manual_override' },
      });
      expect(prisma.notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          barangayId: 'brgy_1',
          machineId: 'M123456',
          type: 'machine',
          title: 'Composter 1 Removed',
          message: 'Composter 1 was removed by Juan Dela Cruz.',
        }),
      });
      expect(telemetryGateway.broadcastNotification).toHaveBeenCalledWith(
        'brgy_1',
        expect.objectContaining({
          id: 'NT123456',
          title: 'Composter 1 Removed',
          message: 'Composter 1 was removed by Juan Dela Cruz.',
        }),
      );
    });

    it('succeeds and broadcasts removal even if MQTT publish fails while disconnected', async () => {
      mqttService.publish.mockRejectedValueOnce(
        new Error('MQTT client is not connected'),
      );

      const result = await service.remove('user_1', 'M123456');

      expect(result).toEqual({
        success: true,
        message: 'Machine removed successfully',
      });
      expect(prisma.machine.update).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('FACTORY_RESET'),
        MachinesService.name,
      );
      expect(telemetryGateway.broadcastMachineRemoved).toHaveBeenCalledWith({
        machineId: 'M123456',
        barangayId: 'brgy_1',
      });
      expect(prisma.notification.deleteMany).toHaveBeenCalledWith({
        where: { machineId: 'M123456', type: 'manual_override' },
      });
      expect(prisma.notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          barangayId: 'brgy_1',
          machineId: 'M123456',
          type: 'machine',
          title: 'Composter 1 Removed',
          message: 'Composter 1 was removed by Juan Dela Cruz.',
        }),
      });
      expect(telemetryGateway.broadcastNotification).toHaveBeenCalledWith(
        'brgy_1',
        expect.objectContaining({
          id: 'NT123456',
          title: 'Composter 1 Removed',
          message: 'Composter 1 was removed by Juan Dela Cruz.',
        }),
      );
    });

    it('rejects removal with 409 Conflict when an active batch exists', async () => {
      prisma.compostBatch.findFirst.mockResolvedValueOnce({ id: 'CB2612AB' });

      await expect(service.remove('user_1', 'M123456')).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.machine.update).not.toHaveBeenCalled();
      expect(mqttService.publish).not.toHaveBeenCalled();
    });
  });

  describe('getOverview', () => {
    it('anchors aeration targetEndTime to aerationUpdatedAt rather than later lastSeen updates', async () => {
      const aerationAt = '2026-12-10T08:00:00.000Z';
      prisma.machine.findFirst.mockResolvedValueOnce({
        id: 'M123456',
        barangayId: 'brgy_1',
        macAddress: 'AA:BB:CC:DD:EE:FF',
        name: 'Composter 1',
        removedAt: null,
        lastSeen: new Date('2026-12-10T08:30:00.000Z'),
        configuration: {},
        liveState: {
          aerationUpdatedAt: aerationAt,
          updatedAt: '2026-12-10T08:15:00.000Z',
          doors: { top_lid_closed: true, middle_door_closed: false },
          actuators: { blower_running: true, blower_speed_percent: 100 },
          automation: { aeration_remaining_ms: 300_000 },
        },
      });

      const overview = await service.getOverview('user_1', 'M123456');

      expect(overview.doors).toEqual({
        topLidClosed: true,
        middleDoorClosed: false,
      });
      expect(overview.automations[0]).toEqual(
        expect.objectContaining({
          kind: 'aeration',
          enabled: true,
          remainingMs: 300_000,
          targetEndTime: '2026-12-10T08:05:00.000Z',
        }),
      );
    });
  });
});
