import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import request from 'supertest';
import { verifyToken } from '@clerk/backend';
import { MachinesController } from './machines.controller';
import { MachinesService } from './machines.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { LoggerService } from '../../core/logger/logger.service';
import { ClerkAuthGuard } from '../../core/guards/clerk-auth.guard';
import { TransformResponseInterceptor } from '../../core/interceptors/transform-response.interceptor';
import { ZodValidationPipe } from 'nestjs-zod';

jest.mock('@clerk/backend', () => ({ verifyToken: jest.fn() }));

describe('Machine read access', () => {
  let app: INestApplication;
  const machines = [
    { id: 'neo2', barangayId: 'brgy_176', removedAt: null },
    { id: 'other', barangayId: 'brgy_177', removedAt: null },
    {
      id: 'removed',
      barangayId: 'brgy_176',
      removedAt: new Date(),
    },
  ];
  const matching = (where: Record<string, unknown>) =>
    machines.filter((machine) =>
      Object.entries(where).every(([key, value]) => machine[key] === value),
    );
  const prisma = {
    user: { findUnique: jest.fn() },
    machine: {
      findMany: jest.fn(({ where }) => matching(where)),
      findFirst: jest.fn(({ where }) => matching(where)[0] ?? null),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    sensorReading: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    compostBatch: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    telemetryLog: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    notification: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
    },
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [MachinesController],
      providers: [
        MachinesService,
        { provide: PrismaService, useValue: prisma },
        { provide: LoggerService, useValue: { log: jest.fn() } },
        { provide: APP_GUARD, useClass: ClerkAuthGuard },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ZodValidationPipe());
    app.useGlobalInterceptors(new TransformResponseInterceptor());
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(verifyToken).mockResolvedValue({ sub: 'account' } as never);
    prisma.user.findUnique.mockResolvedValue({ barangayId: 'brgy_176' });
  });

  afterAll(() => app.close());

  it('lists only same-barangay non-removed machines and ignores supplied scope', async () => {
    const response = await request(app.getHttpServer())
      .get('/machines?barangayId=brgy_177')
      .auth('valid', { type: 'bearer' })
      .expect(200);
    expect(response.body.data).toEqual([machines[0]]);
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'account' },
      select: { id: true, role: true, barangayId: true, status: true },
    });
    expect(prisma.machine.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { barangayId: 'brgy_176', removedAt: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    );
  });

  it('opens a matching machine', async () => {
    const response = await request(app.getHttpServer())
      .get('/machines/neo2')
      .auth('valid', { type: 'bearer' })
      .expect(200);
    expect(response.body.data).toEqual(machines[0]);
  });

  it('attaches latest readings from vertical sensor readings table when available', async () => {
    const recordedAt = new Date('2026-11-08T05:35:18.000Z');
    prisma.sensorReading.findFirst.mockResolvedValue({
      id: 'r1',
      recordedAt,
      payload: {
        temperature: 55.4,
        moisture: 62.1,
        o2: 15.3,
        co2: 680,
      },
    });

    const response = await request(app.getHttpServer())
      .get('/machines/neo2')
      .auth('valid', { type: 'bearer' })
      .expect(200);

    expect(response.body.data).toEqual({
      ...machines[0],
      latestReadings: {
        temperature: 55.4,
        moisture: 62.1,
        oxygen: 15.3,
        co2: 680,
        details: {
          temperature: { left: null, middle: null, right: null },
          ambient: { temperature: null, humidity: null },
          moisture: { left: null, right: null },
        },
        updatedAt: recordedAt.toISOString(),
      },
    });
  });

  it.each(['other', 'removed', 'missing'])(
    'hides inaccessible detail %s',
    async (id) => {
      await request(app.getHttpServer())
        .get(`/machines/${id}`)
        .auth('valid', { type: 'bearer' })
        .expect(404);
    },
  );

  it('returns no machines for an unassigned account', async () => {
    prisma.user.findUnique.mockResolvedValue({ barangayId: null });
    const response = await request(app.getHttpServer())
      .get('/machines')
      .auth('valid', { type: 'bearer' })
      .expect(200);
    expect(response.body.data).toEqual([]);
    await request(app.getHttpServer())
      .get('/machines/neo2')
      .auth('valid', { type: 'bearer' })
      .expect(404);
    expect(prisma.machine.findMany).not.toHaveBeenCalled();
    expect(prisma.machine.findFirst).not.toHaveBeenCalled();
  });

  it('returns an empty list for a barangay without machines', async () => {
    prisma.user.findUnique.mockResolvedValue({ barangayId: 'brgy_180' });
    const response = await request(app.getHttpServer())
      .get('/machines')
      .auth('valid', { type: 'bearer' })
      .expect(200);
    expect(response.body.data).toEqual([]);
  });

  it.each(['/machines', '/machines/neo2'])(
    'rejects missing profiles at %s',
    async (path) => {
      prisma.user.findUnique.mockResolvedValue(null);
      await request(app.getHttpServer())
        .get(path)
        .auth('valid', { type: 'bearer' })
        .expect(404);
    },
  );

  it.each(['/machines', '/machines/neo2'])(
    'requires valid authentication at %s',
    async (path) => {
      await request(app.getHttpServer()).get(path).expect(401);
      jest.mocked(verifyToken).mockRejectedValue(new Error('Invalid token'));
      await request(app.getHttpServer())
        .get(path)
        .auth('invalid', { type: 'bearer' })
        .expect(401);
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    },
  );

  describe('POST /machines/register', () => {
    it('registers a machine successfully with valid payload', async () => {
      prisma.user.findUnique.mockResolvedValue({ barangayId: 'brgy_176' });
      prisma.machine.findUnique.mockResolvedValue(null);
      prisma.machine.create.mockResolvedValue({
        id: 'new-machine-1',
        barangayId: 'brgy_176',
        macAddress: 'AA:BB:CC:DD:EE:FF',
        name: 'Composter Unit 1',
        wifiSsid: 'SaganaNet',
        status: 'active',
      });

      const response = await request(app.getHttpServer())
        .post('/machines/register')
        .auth('valid', { type: 'bearer' })
        .send({
          name: 'Composter Unit 1',
          macAddress: 'AA:BB:CC:DD:EE:FF',
          wifiSsid: 'SaganaNet',
        })
        .expect(201);

      expect(response.body.data).toMatchObject({
        id: 'new-machine-1',
        name: 'Composter Unit 1',
      });
    });

    it('rejects invalid payload with 400 Bad Request via ZodValidationPipe', async () => {
      await request(app.getHttpServer())
        .post('/machines/register')
        .auth('valid', { type: 'bearer' })
        .send({
          name: '',
          macAddress: 'invalid-mac',
          wifiSsid: '',
        })
        .expect(400);
    });
  });

  it('updates Wi-Fi using camelCase and rejects an empty update', async () => {
    prisma.machine.update.mockResolvedValue({
      ...machines[0],
      wifiSsid: 'NewNet',
    });
    const response = await request(app.getHttpServer())
      .patch('/machines/neo2')
      .auth('valid', { type: 'bearer' })
      .send({ wifiSsid: 'NewNet' })
      .expect(200);
    expect(response.body.data.wifiSsid).toBe('NewNet');
    expect(prisma.machine.update).toHaveBeenCalledWith({
      where: { id: 'neo2' },
      data: { wifiSsid: 'NewNet' },
    });
    await request(app.getHttpServer())
      .patch('/machines/neo2')
      .auth('valid', { type: 'bearer' })
      .send({ wifiSsid: '' })
      .expect(400);
  });

  describe('GET /machines/:id/overview', () => {
    it('returns machine overview with active batch and automations', async () => {
      prisma.user.findUnique.mockResolvedValue({ barangayId: 'brgy_176' });
      prisma.compostBatch.findFirst.mockResolvedValue({
        id: 'batch_neo2',
        totalWeight: 35.5,
      });
      prisma.sensorReading.findFirst.mockResolvedValue({
        recordedAt: new Date('2026-11-12T10:00:00Z'),
        payload: {
          actuators: {
            blower_running: true,
            pump_running: false,
          },
        },
      });

      const response = await request(app.getHttpServer())
        .get('/machines/neo2/overview')
        .auth('valid', { type: 'bearer' })
        .expect(200);

      expect(response.body.data).toMatchObject({
        machineId: 'neo2',
        batchId: 'batch_neo2',
        currentWeight: 35.5,
        automations: [
          { kind: 'aeration', enabled: true },
          { kind: 'sprinkler', enabled: false },
        ],
      });
    });
  });

  describe('GET /machines/:id/automation-logs', () => {
    it('returns list of automation logs for accessible machine', async () => {
      prisma.user.findUnique.mockResolvedValue({ barangayId: 'brgy_176' });
      prisma.notification.findMany.mockResolvedValue([
        {
          id: 'log_1',
          machineId: 'neo2',
          batchId: 'batch_neo2',
          type: 'automation',
          message:
            'The air blower has been turned on and will be running for 5 minutes.',
          metadata: { durationMinutes: 5, eventType: 'blower_on' },
          createdAt: new Date('2026-11-12T10:00:00Z'),
        },
      ]);

      const response = await request(app.getHttpServer())
        .get('/machines/neo2/automation-logs')
        .auth('valid', { type: 'bearer' })
        .expect(200);

      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0]).toMatchObject({
        id: 'log_1',
        machineId: 'neo2',
        type: 'blower_on',
      });
    });

    it('includes sprinkler aliases in the database filter before pagination', async () => {
      prisma.user.findUnique.mockResolvedValue({ barangayId: 'brgy_176' });
      prisma.notification.findMany.mockResolvedValue([]);

      await request(app.getHttpServer())
        .get(
          '/machines/neo2/automation-logs?type=sprinkler_on&offset=0&limit=10',
        )
        .auth('valid', { type: 'bearer' })
        .expect(200);

      expect(prisma.notification.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            machineId: 'neo2',
            type: 'automation',
            OR: expect.arrayContaining([
              { metadata: { path: ['eventType'], equals: 'sprinkler_on' } },
              {
                metadata: { path: ['eventType'], equals: 'sprinkler_pulse_on' },
              },
            ]),
          }),
          skip: 0,
          take: 10,
        }),
      );
    });

    it('filters by batchId and returns pagination metadata headers', async () => {
      prisma.user.findUnique.mockResolvedValue({ barangayId: 'brgy_176' });
      prisma.notification.findMany.mockResolvedValue([
        {
          id: 'log_2',
          machineId: 'neo2',
          batchId: 'CB2611K9P2M4',
          type: 'automation',
          message: 'Blower on',
          metadata: { eventType: 'blower_on' },
          createdAt: new Date('2026-11-12T14:00:00.000Z'),
        },
      ]);
      prisma.notification.count.mockResolvedValue(5);

      const response = await request(app.getHttpServer())
        .get(
          '/machines/neo2/automation-logs?batchId=CB2611K9P2M4&offset=0&limit=1',
        )
        .auth('valid', { type: 'bearer' })
        .expect(200);

      expect(prisma.notification.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            machineId: 'neo2',
            type: 'automation',
            batchId: 'CB2611K9P2M4',
          }),
          skip: 0,
          take: 1,
        }),
      );
      expect(response.headers['x-total-count']).toBe('5');
      expect(response.headers['x-has-more']).toBe('true');
      expect(response.headers['x-next-offset']).toBe('1');
    });
  });
});
