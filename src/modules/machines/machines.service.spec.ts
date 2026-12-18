import { ConflictException, NotFoundException } from '@nestjs/common';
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
    barangay: { findUnique: jest.Mock };
    machine: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    compostBatch: { findFirst: jest.Mock };
    sensorReading: { findFirst: jest.Mock };
    notification: { findFirst: jest.Mock };
  };
  let logger: { log: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let mqttService: { publish: jest.Mock };
  let telemetryGateway: {
    broadcastMachineRemoved: jest.Mock;
    broadcastMachineAdded: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ barangayId: 'brgy_1' }),
      },
      barangay: {
        findUnique: jest.fn(),
      },
      machine: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue({
          id: 'M123456',
          barangayId: 'brgy_1',
          macAddress: 'AA:BB:CC:DD:EE:FF',
          name: 'Composter 1',
          removedAt: null,
        }),
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn(),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue({
          id: 'M123456',
          barangayId: 'brgy_1',
          macAddress: 'AA:BB:CC:DD:EE:FF',
          status: 'inactive',
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      compostBatch: { findFirst: jest.fn().mockResolvedValue(null) },
      sensorReading: { findFirst: jest.fn().mockResolvedValue(null) },
      notification: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    mqttService = { publish: jest.fn().mockResolvedValue(undefined) };
    telemetryGateway = {
      broadcastMachineRemoved: jest.fn(),
      broadcastMachineAdded: jest.fn(),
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

  describe('findAll and registerForSuperAdmin', () => {
    it('findAll includes barangay details', async () => {
      prisma.machine.findMany.mockResolvedValueOnce([
        {
          id: 'M123',
          barangayId: 'brgy_1',
          macAddress: 'AA:BB:CC:DD:EE:FF',
          name: 'SAGANA-EEFF',
          status: 'offline',
          barangay: { id: 'brgy_1', name: 'Barangay 176' },
        },
      ]);

      const res = await service.findAll({
        id: 'super_1',
        role: 'superadmin',
        barangayId: null,
        status: 'active',
      });

      expect(res[0]).toEqual(
        expect.objectContaining({
          barangay: { id: 'brgy_1', name: 'Barangay 176' },
        }),
      );
    });

    it('registerForSuperAdmin creates machine and broadcasts', async () => {
      prisma.barangay.findUnique.mockResolvedValueOnce({
        id: 'brgy_176',
        name: 'Barangay 176',
      });
      prisma.machine.findFirst.mockResolvedValueOnce(null);
      prisma.machine.create.mockResolvedValueOnce({
        id: 'M999999',
        barangayId: 'brgy_176',
        macAddress: 'AA:BB:CC:DD:EE:FF',
        name: 'SAGANA-EEFF',
        wifiSsid: null,
        status: 'offline',
        createdAt: new Date('2026-12-17T06:00:00.000Z'),
        barangay: { id: 'brgy_176', name: 'Barangay 176' },
      });

      const res = await service.registerForSuperAdmin({
        macAddress: 'AA:BB:CC:DD:EE:FF',
        barangayId: 'brgy_176',
      });

      expect(prisma.machine.findFirst).toHaveBeenCalledWith({
        where: {
          macAddress: { equals: 'AA:BB:CC:DD:EE:FF', mode: 'insensitive' },
        },
      });
      expect(prisma.machine.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            barangayId: 'brgy_176',
            macAddress: 'AA:BB:CC:DD:EE:FF',
          }),
        }),
      );
      expect(telemetryGateway.broadcastMachineAdded).toHaveBeenCalledTimes(1);
      expect(res.barangay).toEqual({ id: 'brgy_176', name: 'Barangay 176' });
    });

    it('registerForSuperAdmin throws 404 when barangay does not exist', async () => {
      prisma.barangay.findUnique.mockResolvedValueOnce(null);

      await expect(
        service.registerForSuperAdmin({
          macAddress: 'AA:BB:CC:DD:EE:FF',
          barangayId: 'missing_brgy',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('registerForSuperAdmin throws 409 when active machine MAC already exists (case-insensitive)', async () => {
      prisma.barangay.findUnique.mockResolvedValueOnce({
        id: 'brgy_176',
        name: 'Barangay 176',
      });
      prisma.machine.findFirst.mockResolvedValueOnce({
        id: 'M_EXISTING',
        macAddress: 'aa:bb:cc:dd:ee:ff',
        removedAt: null,
      });

      await expect(
        service.registerForSuperAdmin({
          macAddress: 'AA:BB:CC:DD:EE:FF',
          barangayId: 'brgy_176',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('registerForSuperAdmin throws 409 on concurrent restore race when updateMany updates 0 rows', async () => {
      prisma.barangay.findUnique.mockResolvedValueOnce({
        id: 'brgy_176',
        name: 'Barangay 176',
      });
      prisma.machine.findFirst.mockResolvedValueOnce({
        id: 'M_REMOVED',
        barangayId: 'brgy_176',
        removedAt: new Date('2026-12-16T00:00:00.000Z'),
      });
      prisma.machine.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        service.registerForSuperAdmin({
          macAddress: 'AA:BB:CC:DD:EE:FF',
          barangayId: 'brgy_176',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('registerForSuperAdmin rejects restoring a removed machine into a different barangay', async () => {
      prisma.barangay.findUnique.mockResolvedValueOnce({
        id: 'brgy_200',
        name: 'Barangay 200',
      });
      prisma.machine.findFirst.mockResolvedValueOnce({
        id: 'M_REMOVED',
        barangayId: 'brgy_176',
        removedAt: new Date('2026-12-16T00:00:00.000Z'),
      });

      await expect(
        service.registerForSuperAdmin({
          macAddress: 'AA:BB:CC:DD:EE:FF',
          barangayId: 'brgy_200',
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.machine.updateMany).not.toHaveBeenCalled();
    });

    it('register normalizes lowercase MAC and matches existing uppercase allocation', async () => {
      prisma.user.findUnique.mockResolvedValueOnce({ barangayId: 'brgy_176' });
      prisma.machine.findFirst.mockResolvedValueOnce({
        id: 'M_PREALLOC',
        barangayId: 'brgy_176',
        macAddress: 'AA:BB:CC:DD:EE:FF',
        name: 'SAGANA-EEFF',
      });
      prisma.machine.update.mockResolvedValueOnce({
        id: 'M_PREALLOC',
        barangayId: 'brgy_176',
        macAddress: 'AA:BB:CC:DD:EE:FF',
        name: 'SAGANA-EEFF',
        wifiSsid: 'SaganaNet',
        status: 'offline',
        createdAt: new Date('2026-12-17T06:00:00.000Z'),
      });

      const res = await service.register('user_1', {
        macAddress: 'aa:bb:cc:dd:ee:ff',
        wifiSsid: 'SaganaNet',
      });

      expect(prisma.machine.findFirst).toHaveBeenCalledWith({
        where: {
          macAddress: { equals: 'AA:BB:CC:DD:EE:FF', mode: 'insensitive' },
        },
      });
      expect(prisma.machine.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'M_PREALLOC' },
        }),
      );
      expect(prisma.machine.create).not.toHaveBeenCalled();
      expect(res.id).toBe('M_PREALLOC');
    });
  });
});
