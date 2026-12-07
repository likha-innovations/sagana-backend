import request from 'supertest';
import {
  createE2eApp,
  resetDatabase,
  seedBaseData,
  type E2eAppContext,
} from './helpers/e2e-app';

jest.mock('@clerk/backend', () => ({
  verifyToken: jest.fn((token: string) => Promise.resolve({ sub: token })),
  createClerkClient: jest.fn(),
}));

describe('Core Flows: Telemetry, Notifications & Webhooks (e2e)', () => {
  let ctx: E2eAppContext;
  let seeded: Awaited<ReturnType<typeof seedBaseData>>;

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    await resetDatabase(ctx.prisma);
    seeded = await seedBaseData(ctx.prisma);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('publishes MQTT command for a machine in the caller barangay', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post(`/telemetry/devices/${seeded.machineA.macAddress}/command`)
      .set('Authorization', `Bearer ${seeded.operatorA.id}`)
      .send({ action: 'restart', payload: {} })
      .expect(201);

    expect(res.body.data).toMatchObject({
      success: true,
      macAddress: seeded.machineA.macAddress,
      action: 'restart',
    });
    expect(ctx.mqttMock.publish).toHaveBeenCalledWith(
      `sagana/devices/${seeded.machineA.macAddress}/commands`,
      expect.stringContaining('"action":"restart"'),
    );
  });

  it('blocks MQTT command for a machine in another barangay', async () => {
    await request(ctx.app.getHttpServer())
      .post(`/telemetry/devices/${seeded.machineB.macAddress}/command`)
      .set('Authorization', `Bearer ${seeded.operatorA.id}`)
      .send({ action: 'restart', payload: {} })
      .expect(403);

    expect(ctx.mqttMock.publish).not.toHaveBeenCalled();
  });

  it('persists notifications and tracks unread count through read-all', async () => {
    await request(ctx.app.getHttpServer())
      .post('/notifications')
      .set('Authorization', `Bearer ${seeded.operatorA.id}`)
      .send({
        type: 'system',
        severity: 'info',
        title: 'E2E Test',
        message: 'Check DB',
      })
      .expect(201);

    const beforeRead = await request(ctx.app.getHttpServer())
      .get('/notifications/unread-count')
      .set('Authorization', `Bearer ${seeded.operatorA.id}`)
      .expect(200);
    expect(beforeRead.body.data).toMatchObject({ unreadCount: 1 });

    await request(ctx.app.getHttpServer())
      .patch('/notifications/read-all')
      .set('Authorization', `Bearer ${seeded.operatorA.id}`)
      .expect(200);

    const afterRead = await request(ctx.app.getHttpServer())
      .get('/notifications/unread-count')
      .set('Authorization', `Bearer ${seeded.operatorA.id}`)
      .expect(200);
    expect(afterRead.body.data).toMatchObject({ unreadCount: 0 });
  });

  it('rejects Clerk webhooks with invalid Svix signature', async () => {
    await request(ctx.app.getHttpServer())
      .post('/webhooks/clerk')
      .set('svix-id', 'msg_invalid')
      .set('svix-timestamp', `${Math.floor(Date.now() / 1000)}`)
      .set('svix-signature', 'v1,invalid')
      .send({ type: 'user.created', data: {} })
      .expect(400);
  });
});
