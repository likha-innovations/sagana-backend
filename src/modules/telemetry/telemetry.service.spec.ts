import { Test, TestingModule } from '@nestjs/testing';
import { TelemetryService } from './telemetry.service';
import { LoggerService } from '../../core/logger/logger.service';
import { MqttService } from '../../infrastructure/mqtt/mqtt.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { TelemetryGateway } from './telemetry.gateway';

describe('TelemetryService', () => {
  let service: TelemetryService;
  let mqttService: any;
  let gateway: any;

  beforeEach(async () => {
    mqttService = {
      onMessage: jest.fn(),
      publish: jest.fn().mockResolvedValue(undefined),
    };

    gateway = {
      broadcastTelemetry: jest.fn(),
    };

    const prismaMock: any = {
      $queryRaw: jest.fn(),
      user: {
        findUnique: jest.fn(),
      },
      machine: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      sensorReading: {
        create: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      notification: {
        create: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({
            id: 'notif_1',
            isRead: false,
            readAt: null,
            createdAt: new Date(),
            ...data,
          }),
        ),
      },
    };
    prismaMock.$transaction = jest
      .fn()
      .mockImplementation((cb) => cb(prismaMock));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TelemetryService,
        {
          provide: MqttService,
          useValue: mqttService,
        },
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
        {
          provide: LoggerService,
          useValue: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
        },
        {
          provide: TelemetryGateway,
          useValue: {
            broadcastTelemetry: jest.fn(),
            broadcastStatus: jest.fn(),
            broadcastAutomationLog: jest.fn(),
            broadcastNotification: jest.fn(),
            broadcastMachineUpdated: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<TelemetryService>(TelemetryService);
    gateway = module.get<TelemetryGateway>(TelemetryGateway);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should register onMessage listener on module init', () => {
    service.onModuleInit();
    expect(mqttService.onMessage).toHaveBeenCalled();
  });

  it('should publish a command to a device topic in caller barangay', async () => {
    const prisma = (service as any).prisma;
    prisma.user.findUnique.mockResolvedValue({ barangayId: 'brgy_1' });
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      barangayId: 'brgy_1',
      removedAt: null,
    });

    const result = await service.sendCommandToDevice(
      'user_1',
      'AA:BB:CC:DD:EE:FF',
      {
        action: 'calibrate',
        payload: { offset: 0.5 },
      },
    );

    expect(mqttService.publish).toHaveBeenCalledWith(
      'sagana/devices/AA:BB:CC:DD:EE:FF/commands',
      { action: 'calibrate', payload: { offset: 0.5 } },
    );
    expect(result.success).toBe(true);
    expect(result.macAddress).toBe('AA:BB:CC:DD:EE:FF');
  });

  it('should reject sendCommandToDevice for a machine in another barangay', async () => {
    const prisma = (service as any).prisma;
    prisma.user.findUnique.mockResolvedValue({ barangayId: 'brgy_1' });
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_2',
      barangayId: 'brgy_2',
      removedAt: null,
    });

    await expect(
      service.sendCommandToDevice('user_1', 'AA:BB:CC:DD:EE:FF', {
        action: 'restart',
      }),
    ).rejects.toThrow('You do not have permission to control this machine.');
    expect(mqttService.publish).not.toHaveBeenCalled();
  });

  it('should reject sendCommandToDevice for a removed or missing machine', async () => {
    const prisma = (service as any).prisma;
    prisma.user.findUnique.mockResolvedValue({ barangayId: 'brgy_1' });
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      barangayId: 'brgy_1',
      removedAt: new Date(),
    });

    await expect(
      service.sendCommandToDevice('user_1', 'AA:BB:CC:DD:EE:FF', {
        action: 'restart',
      }),
    ).rejects.toThrow('Machine not found');
    expect(mqttService.publish).not.toHaveBeenCalled();
  });

  it('should split incoming telemetry into sensors-only sensorReading and machine.liveState', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      batches: [{ id: 'batch_1', status: 'active' }],
    });
    prisma.machine.update.mockResolvedValue({});
    prisma.sensorReading.create.mockResolvedValue({});

    const telemetryPayload = Buffer.from(
      JSON.stringify({
        bme280: { temp: 34.2, humidity: 62.0, pressure: 1013.2 },
        ds18b20: { probe1: 42.1, probe2: 43.0, probe3: 41.5 },
        scd41: { co2: 610, co2_ppm: 610 },
        o2: 17.5,
        moisture: { sensor1: 55.0, sensor2: 58.0 },
        doors: { middle_door_closed: true },
        actuators: { blower_running: true },
        automation: { aeration_remaining_ms: 120000 },
      }),
    );

    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry',
      telemetryPayload,
    );

    expect(prisma.machine.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { macAddress: 'AA:BB:CC:DD:EE:FF' },
        data: expect.objectContaining({
          liveState: expect.objectContaining({
            doors: { middle_door_closed: true },
            actuators: { blower_running: true },
            automation: { aeration_remaining_ms: 120000 },
          }),
        }),
      }),
    );

    expect(prisma.sensorReading.create).toHaveBeenCalledWith({
      data: {
        id: expect.stringMatching(/^RD[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/),
        batchId: 'batch_1',
        payload: {
          oxygen: 17.5,
          co2: 610,
          ambient: { temperature: 34.2, humidity: 62.0 },
          temperature: { left: 42.1, middle: 43.0, right: 41.5 },
          moisture: { left: 55.0, right: 58.0 },
        },
      },
    });
  });

  it('should throttle hot path (1 min) and cold path (15 min) telemetry intervals', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      batches: [{ id: 'batch_1', status: 'active' }],
    });

    const nowSpy = jest.spyOn(Date, 'now');
    const t0 = 1_700_000_000_000;
    const payload = Buffer.from(JSON.stringify({ o2: 18.0 }));

    // t = 0: first reading runs both hot path and cold path
    nowSpy.mockReturnValue(t0);
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry',
      payload,
    );
    expect(gateway.broadcastTelemetry).toHaveBeenCalledTimes(1);
    expect(prisma.sensorReading.create).toHaveBeenCalledTimes(1);

    // t = 20s: neither hot path (60s) nor cold path (900s) should run
    nowSpy.mockReturnValue(t0 + 20_000);
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry',
      payload,
    );
    expect(gateway.broadcastTelemetry).toHaveBeenCalledTimes(1);
    expect(prisma.sensorReading.create).toHaveBeenCalledTimes(1);

    // t = 61s: hot path runs, cold path skipped
    nowSpy.mockReturnValue(t0 + 61_000);
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry',
      payload,
    );
    expect(gateway.broadcastTelemetry).toHaveBeenCalledTimes(2);
    expect(prisma.sensorReading.create).toHaveBeenCalledTimes(1);

    // t = 15m: both hot path and cold path run
    nowSpy.mockReturnValue(t0 + 900_000);
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry',
      payload,
    );
    expect(gateway.broadcastTelemetry).toHaveBeenCalledTimes(3);
    expect(prisma.sensorReading.create).toHaveBeenCalledTimes(2);

    nowSpy.mockRestore();
  });

  it('should flush anomalies immediately and pending snapshots on module destroy', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      batches: [{ id: 'batch_1', status: 'active' }],
    });
    gateway.broadcastNotification = jest.fn();

    const nowSpy = jest.spyOn(Date, 'now');
    const t0 = 1_700_000_000_000;

    // t = 0: initial cold path save
    nowSpy.mockReturnValue(t0);
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry',
      Buffer.from(JSON.stringify({ o2: 18.0 })),
    );
    expect(prisma.sensorReading.create).toHaveBeenCalledTimes(1);

    // t = 20s: anomaly (>75°C) flushes immediately even inside 15-min window
    nowSpy.mockReturnValue(t0 + 20_000);
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry',
      Buffer.from(JSON.stringify({ temperature: 78.5 })),
    );
    expect(prisma.sensorReading.create).toHaveBeenCalledTimes(2);

    // t = 40s: normal reading buffered as pending, flushed onModuleDestroy
    nowSpy.mockReturnValue(t0 + 40_000);
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry',
      Buffer.from(JSON.stringify({ o2: 17.2 })),
    );
    expect(prisma.sensorReading.create).toHaveBeenCalledTimes(2);

    await service.onModuleDestroy();
    expect(prisma.sensorReading.create).toHaveBeenCalledTimes(3);

    nowSpy.mockRestore();
  });

  it('should ingest discrete automation events and broadcast them', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      batches: [{ id: 'batch_1', status: 'active' }],
    });

    const eventPayload = Buffer.from(
      JSON.stringify({
        type: 'blower_on',
        message:
          'The air blower has been turned on and will be running for 5 minutes.',
        metadata: { durationMinutes: 5 },
      }),
    );

    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/events',
      eventPayload,
    );

    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: {
        id: expect.stringMatching(/^NT[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/),
        barangayId: 'brgy_1',
        machineId: 'machine_1',
        batchId: 'batch_1',
        type: 'automation',
        severity: 'info',
        title: 'Composter 1: Aeration Blower Started',
        message:
          'The air blower has been turned on and will be running for 5 minutes.',
        metadata: {
          durationMinutes: 5,
          macAddress: 'AA:BB:CC:DD:EE:FF',
          eventType: 'blower_on',
        },
      },
    });

    expect(gateway.broadcastAutomationLog).toHaveBeenCalledWith(
      expect.objectContaining({
        machineId: 'machine_1',
        type: 'blower_on',
        macAddress: 'AA:BB:CC:DD:EE:FF',
      }),
    );
  });

  it('should auto-synthesize event message if omitted in payload', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      batches: [],
    });

    const eventPayload = Buffer.from(
      JSON.stringify({
        type: 'sprinkler_off',
        targetMoisture: 60,
      }),
    );

    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/events',
      eventPayload,
    );

    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: {
        id: expect.stringMatching(/^NT[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/),
        barangayId: 'brgy_1',
        machineId: 'machine_1',
        batchId: null,
        type: 'automation',
        severity: 'info',
        title: 'Composter 1: Sprinkler Dosing Stopped',
        message: 'The sprinkler has been turned off as it already reached 60%.',
        metadata: {
          type: 'sprinkler_off',
          targetMoisture: 60,
          macAddress: 'AA:BB:CC:DD:EE:FF',
          eventType: 'sprinkler_off',
        },
      },
    });
  });

  it.each([
    [{}, 'blower_on'],
    [{ speed: '0' }, 'blower_on'],
    [{ speed: 0 }, 'blower_off'],
    [{ state: 'OFF' }, 'blower_off'],
  ])('classifies blower_cycle_on with %j as %s', async (metadata, expected) => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      batches: [{ id: 'batch_1', status: 'active' }],
    });

    const eventPayload = Buffer.from(
      JSON.stringify({
        type: 'blower_cycle_on',
        metadata,
      }),
    );

    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/events',
      eventPayload,
    );

    expect(prisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'automation',
          metadata: expect.objectContaining({
            eventType: expected,
          }),
        }),
      }),
    );
  });

  it('should atomically persist Device Twin configuration on AERATION_CONFIG command', async () => {
    const prisma = (service as any).prisma;
    prisma.user.findUnique.mockResolvedValue({ barangayId: 'brgy_1' });
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      barangayId: 'brgy_1',
      removedAt: null,
    });
    prisma.$queryRaw.mockResolvedValue([
      { id: 'machine_1', configuration: { initial: true } },
    ]);
    prisma.machine.update.mockResolvedValue({
      id: 'machine_1',
      barangayId: 'brgy_1',
    });

    await service.sendCommandToDevice('user_1', 'AA:BB:CC:DD:EE:FF', {
      action: 'AERATION_CONFIG',
      payload: { mode: 'custom', onMinutes: 5, offMinutes: 15 },
    });

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.machine.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'machine_1' },
        data: expect.objectContaining({
          configuration: expect.objectContaining({
            initial: true,
            aeration: expect.objectContaining({
              mode: 'custom',
              onMinutes: 5,
              offMinutes: 15,
            }),
          }),
        }),
      }),
    );
    expect(gateway.broadcastMachineUpdated).toHaveBeenCalledWith({
      machineId: 'machine_1',
      barangayId: 'brgy_1',
    });
  });

  it('should create and broadcast a warning notification when machine transitions to offline', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      status: 'active',
    });

    const statusPayload = Buffer.from(JSON.stringify({ status: 'offline' }));
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/status',
      statusPayload,
    );

    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        barangayId: 'brgy_1',
        machineId: 'machine_1',
        type: 'machine',
        severity: 'warning',
        title: 'Composter 1 Offline',
        message: 'Composter 1 has disconnected or gone offline.',
      }),
    });

    expect(gateway.broadcastNotification).toHaveBeenCalledWith(
      'brgy_1',
      expect.objectContaining({
        barangayId: 'brgy_1',
        type: 'machine',
        severity: 'warning',
      }),
    );
  });

  it('should create and broadcast an info notification when machine transitions from offline to online', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      status: 'offline',
    });

    const statusPayload = Buffer.from(JSON.stringify({ status: 'online' }));
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/status',
      statusPayload,
    );

    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        barangayId: 'brgy_1',
        machineId: 'machine_1',
        type: 'machine',
        severity: 'info',
        title: 'Composter 1 Back Online',
        message: 'Composter 1 has reconnected and resumed telemetry streaming.',
      }),
    });

    expect(gateway.broadcastNotification).toHaveBeenCalledWith(
      'brgy_1',
      expect.objectContaining({
        barangayId: 'brgy_1',
        type: 'machine',
        severity: 'info',
      }),
    );
  });

  it('should push AERATION_CONFIG to device on reconnect when configuration.aeration exists', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      status: 'offline',
      configuration: {
        aeration: { mode: 'custom', onMinutes: 10, offMinutes: 5 },
      },
    });
    prisma.machine.update.mockResolvedValue({});

    const statusPayload = Buffer.from(JSON.stringify({ status: 'online' }));
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/status',
      statusPayload,
    );

    expect(mqttService.publish).toHaveBeenCalledWith(
      'sagana/devices/AA:BB:CC:DD:EE:FF/commands',
      expect.objectContaining({
        action: 'AERATION_CONFIG',
        payload: expect.objectContaining({ onMinutes: 10, offMinutes: 5 }),
      }),
    );
  });

  it('should NOT push AERATION_CONFIG on reconnect when configuration.aeration is absent', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      status: 'offline',
      configuration: null,
    });
    prisma.machine.update.mockResolvedValue({});

    const statusPayload = Buffer.from(JSON.stringify({ status: 'online' }));
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/status',
      statusPayload,
    );

    const aerationPublish = (mqttService.publish as jest.Mock).mock.calls.find(
      (args: unknown[]) =>
        typeof args[1] === 'object' &&
        args[1] !== null &&
        (args[1] as Record<string, unknown>).action === 'AERATION_CONFIG',
    );
    expect(aerationPublish).toBeUndefined();
  });

  it('should not duplicate notifications if status has not changed', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      status: 'offline',
    });

    const statusPayload = Buffer.from(JSON.stringify({ status: 'offline' }));
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/status',
      statusPayload,
    );

    expect(prisma.notification.create).not.toHaveBeenCalled();
    expect(gateway.broadcastNotification).not.toHaveBeenCalled();
  });

  it('should create and broadcast a critical notification on emergency stop event', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      batches: [{ id: 'batch_1', status: 'active' }],
    });

    const eventPayload = Buffer.from(
      JSON.stringify({
        type: 'emergency_stop',
      }),
    );

    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/events',
      eventPayload,
    );

    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        barangayId: 'brgy_1',
        type: 'automation',
        severity: 'critical',
        title: 'Emergency Stop Triggered',
      }),
    });

    expect(gateway.broadcastNotification).toHaveBeenCalledWith(
      'brgy_1',
      expect.objectContaining({
        barangayId: 'brgy_1',
        type: 'automation',
        severity: 'critical',
      }),
    );
  });

  it('should create and broadcast a warning notification when physical collection button is pressed outside collection screen', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      batches: [{ id: 'batch_1', status: 'active' }],
    });

    const eventPayload = Buffer.from(
      JSON.stringify({
        type: 'collection_screen_required',
        message: 'Open Collection screen first.',
      }),
    );

    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/events',
      eventPayload,
    );

    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        barangayId: 'brgy_1',
        machineId: 'machine_1',
        type: 'machine',
        severity: 'warning',
        title: 'Composter 1: Collection Screen Required',
        message:
          'To lift or lower the floor of Composter 1, open the Collection or Rejection process screen in the app first.',
      }),
    });

    expect(gateway.broadcastNotification).toHaveBeenCalledWith(
      'brgy_1',
      expect.objectContaining({
        barangayId: 'brgy_1',
        type: 'machine',
        severity: 'warning',
        title: 'Composter 1: Collection Screen Required',
      }),
    );
  });

  it('should create and broadcast info notifications for top lid and middle door events without mac in message', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      batches: [{ id: 'batch_1', status: 'active' }],
    });

    const doorEvents = [
      {
        type: 'top_lid_opened',
        expectedTitle: 'Composter 1 Top Lid Opened',
        message: 'Feedstock top lid opened',
      },
      {
        type: 'top_lid_closed',
        expectedTitle: 'Composter 1 Top Lid Closed',
        message: 'Feedstock top lid closed',
      },
      {
        type: 'middle_door_opened',
        expectedTitle: 'Composter 1 Middle Door Opened',
        message: 'Compost middle door opened',
      },
      {
        type: 'middle_door_closed',
        expectedTitle: 'Composter 1 Middle Door Closed',
        message: 'Compost middle door closed',
      },
    ];

    for (const evt of doorEvents) {
      prisma.notification.create.mockClear();
      gateway.broadcastNotification.mockClear();

      const payload = Buffer.from(
        JSON.stringify({
          type: evt.type,
          message: evt.message,
        }),
      );

      await service.handleIncomingMqttMessage(
        'sagana/devices/AA:BB:CC:DD:EE:FF/events',
        payload,
      );

      expect(prisma.notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          barangayId: 'brgy_1',
          machineId: 'machine_1',
          type: 'machine',
          severity: 'info',
          title: evt.expectedTitle,
          message: `Composter 1: ${evt.message}`,
        }),
      });

      expect(gateway.broadcastNotification).toHaveBeenCalledWith(
        'brgy_1',
        expect.objectContaining({
          barangayId: 'brgy_1',
          type: 'machine',
          severity: 'info',
          title: evt.expectedTitle,
        }),
      );
    }
  });

  it('should create and broadcast a critical sensor notification when temperature exceeds threshold', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
    });

    const telemetryPayload = Buffer.from(
      JSON.stringify({
        temperature: 82.5,
        humidity: 60,
      }),
    );

    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry',
      telemetryPayload,
    );

    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        barangayId: 'brgy_1',
        type: 'sensor',
        severity: 'critical',
        title: 'High Temperature Alert',
      }),
    });

    expect(gateway.broadcastNotification).toHaveBeenCalledWith(
      'brgy_1',
      expect.objectContaining({
        barangayId: 'brgy_1',
        type: 'sensor',
        severity: 'critical',
      }),
    );
  });

  it('should not allow event metadata to override macAddress and eventType in notification metadata', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      batches: [{ id: 'batch_1', status: 'active' }],
    });

    const maliciousPayload = Buffer.from(
      JSON.stringify({
        type: 'emergency_stop',
        message: 'E-stop pressed',
        metadata: {
          macAddress: 'SPOOFED_MAC',
          eventType: 'SPOOFED_TYPE',
          customField: 'valid_data',
        },
      }),
    );

    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/events',
      maliciousPayload,
    );

    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        metadata: expect.objectContaining({
          macAddress: 'AA:BB:CC:DD:EE:FF',
          eventType: 'emergency_stop',
          customField: 'valid_data',
        }),
      }),
    });
  });

  it('should keep DB routing fields authoritative when telemetry payload includes spoofing keys', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      batches: [],
    });
    prisma.machine.update.mockResolvedValue({});

    const payload = Buffer.from(
      JSON.stringify({
        machineId: 'spoofed_machine',
        macAddress: '00:00:00:00:00:00',
        name: 'Spoofed Composter',
        barangayId: null,
        timestamp: '1999-01-01T00:00:00.000Z',
        o2: 18.2,
      }),
    );

    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry',
      payload,
    );

    expect(gateway.broadcastTelemetry).toHaveBeenCalledWith(
      expect.objectContaining({
        machineId: 'machine_1',
        macAddress: 'AA:BB:CC:DD:EE:FF',
        name: 'Composter 1',
        barangayId: 'brgy_1',
        o2: 18.2,
      }),
    );
    const broadcasted = (gateway.broadcastTelemetry as jest.Mock).mock
      .calls[0][0];
    expect(broadcasted.timestamp).not.toBe('1999-01-01T00:00:00.000Z');
  });

  it.each([
    [
      'structured temperature object',
      { temperature: { left: 82, middle: 84, right: 80 } },
      82,
    ],
    [
      'ds18b20 probe payload',
      { ds18b20: { probe1: 80, probe2: 82, probe3: 84 } },
      82,
    ],
  ])(
    'should detect >75°C anomalies and flush cold path on %s',
    async (_label, sensorData, expectedTemp) => {
      const prisma = (service as any).prisma;
      prisma.machine.findUnique.mockResolvedValue({
        id: 'machine_1',
        name: 'Composter 1',
        barangayId: 'brgy_1',
        batches: [{ id: 'batch_1', status: 'active' }],
      });
      prisma.machine.update.mockResolvedValue({});
      prisma.sensorReading.create.mockResolvedValue({});

      const nowSpy = jest.spyOn(Date, 'now');
      const t0 = 1_700_000_000_000;

      // t = 0: initial normal cold-path save
      nowSpy.mockReturnValue(t0);
      await service.handleIncomingMqttMessage(
        'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry',
        Buffer.from(JSON.stringify({ o2: 18.0 })),
      );
      expect(prisma.sensorReading.create).toHaveBeenCalledTimes(1);

      // t = 10s: structured high-temp reading should bypass 15-min throttle and alert
      nowSpy.mockReturnValue(t0 + 10_000);
      await service.handleIncomingMqttMessage(
        'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry',
        Buffer.from(JSON.stringify(sensorData)),
      );

      expect(prisma.sensorReading.create).toHaveBeenCalledTimes(2);
      expect(prisma.notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          barangayId: 'brgy_1',
          machineId: 'machine_1',
          type: 'sensor',
          severity: 'critical',
          title: 'High Temperature Alert',
          message: `Composter 1 recorded core temperature of ${expectedTemp}°C exceeding threshold.`,
          metadata: {
            temperature: expectedTemp,
            macAddress: 'AA:BB:CC:DD:EE:FF',
          },
        }),
      });
      expect(gateway.broadcastNotification).toHaveBeenCalledWith(
        'brgy_1',
        expect.objectContaining({
          type: 'sensor',
          severity: 'critical',
        }),
      );

      nowSpy.mockRestore();
    },
  );

  it('saves offline backfill reading with original recordedAt and skips duplicates', async () => {
    const prisma = (service as any).prisma;
    const gateway = (service as any).telemetryGateway;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      removedAt: null,
      batches: [{ id: 'batch_1' }],
    });
    prisma.sensorReading.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'RD_EXISTING' });
    prisma.sensorReading.create.mockResolvedValue({});

    const epochSec = 1733540400;
    const payload = Buffer.from(
      JSON.stringify({
        offline: true,
        recordedAt: epochSec,
        ds18b20: { probe1: 45.2, probe2: 44.1, probe3: 43.0 },
        scd41: { co2: 680 },
      }),
    );

    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry/backfill',
      payload,
    );
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry/backfill',
      payload,
    );

    expect(prisma.sensorReading.create).toHaveBeenCalledTimes(1);
    expect(prisma.sensorReading.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        batchId: 'batch_1',
        recordedAt: new Date(epochSec * 1000),
      }),
    });
    expect(prisma.machine.update).not.toHaveBeenCalled();
    expect(gateway.broadcastTelemetry).not.toHaveBeenCalled();
  });

  it('falls back to current server time when backfill recordedAt is 0', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      removedAt: null,
      batches: [{ id: 'batch_1' }],
    });
    prisma.sensorReading.findFirst.mockResolvedValue(null);
    prisma.sensorReading.create.mockResolvedValue({});

    const beforeMs = Date.now();
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry/backfill',
      Buffer.from(JSON.stringify({ offline: true, recordedAt: 0, o2: 19.2 })),
    );
    const afterMs = Date.now();

    const created = prisma.sensorReading.create.mock.calls[0][0].data;
    expect(created.recordedAt).toBeInstanceOf(Date);
    expect(created.recordedAt.getTime()).toBeGreaterThanOrEqual(beforeMs);
    expect(created.recordedAt.getTime()).toBeLessThanOrEqual(afterMs);
  });

  it('skips backfill readings whose recordedAt is outside the matched batch lifetime', async () => {
    const prisma = (service as any).prisma;
    const epochSec = 1733540400; // 2024-12-07T03:00:00Z
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      removedAt: null,
      batches: [
        {
          id: 'batch_new',
          startDate: new Date((epochSec + 3600) * 1000),
          completionDate: null,
        },
      ],
    });

    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/telemetry/backfill',
      Buffer.from(
        JSON.stringify({
          offline: true,
          recordedAt: epochSec,
          o2: 19.5,
        }),
      ),
    );

    expect(prisma.machine.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          batches: expect.objectContaining({
            where: expect.objectContaining({
              startDate: { lte: new Date(epochSec * 1000) },
            }),
          }),
        }),
      }),
    );
    expect(prisma.sensorReading.create).not.toHaveBeenCalled();
  });

  it('syncs blower_on/blower_off liveState with aligned defaults, durationSeconds, speed, and aerationUpdatedAt', async () => {
    const prisma = (service as any).prisma;
    prisma.machine.findUnique.mockResolvedValue({
      id: 'machine_1',
      name: 'Composter 1',
      barangayId: 'brgy_1',
      removedAt: null,
      liveState: { doors: { top_lid_closed: true } },
      batches: [{ id: 'batch_1', status: 'active' }],
    });

    // blower_on with no duration -> defaults to 5 min (300_000 ms)
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/events',
      Buffer.from(JSON.stringify({ type: 'blower_on', speed: 75 })),
    );

    expect(prisma.machine.update).toHaveBeenLastCalledWith({
      where: { macAddress: 'AA:BB:CC:DD:EE:FF' },
      data: expect.objectContaining({
        liveState: expect.objectContaining({
          doors: { top_lid_closed: true },
          updatedAt: expect.any(String),
          aerationUpdatedAt: expect.any(String),
          actuators: expect.objectContaining({
            blower_running: true,
            blower_speed_percent: 75,
          }),
          automation: expect.objectContaining({
            aeration_remaining_ms: 300_000,
          }),
        }),
      }),
    });

    // blower_off with durationSeconds -> uses 180s (180_000 ms); without duration -> defaults to 15 min
    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/events',
      Buffer.from(JSON.stringify({ type: 'blower_off', durationSeconds: 180 })),
    );
    expect(prisma.machine.update).toHaveBeenLastCalledWith({
      where: { macAddress: 'AA:BB:CC:DD:EE:FF' },
      data: expect.objectContaining({
        liveState: expect.objectContaining({
          actuators: expect.objectContaining({
            blower_running: false,
            blower_speed_percent: 0,
          }),
          automation: expect.objectContaining({
            aeration_remaining_ms: 180_000,
          }),
        }),
      }),
    });

    await service.handleIncomingMqttMessage(
      'sagana/devices/AA:BB:CC:DD:EE:FF/events',
      Buffer.from(JSON.stringify({ type: 'blower_off' })),
    );
    expect(prisma.machine.update).toHaveBeenLastCalledWith({
      where: { macAddress: 'AA:BB:CC:DD:EE:FF' },
      data: expect.objectContaining({
        liveState: expect.objectContaining({
          automation: expect.objectContaining({
            aeration_remaining_ms: 900_000,
          }),
        }),
      }),
    });
  });
});
