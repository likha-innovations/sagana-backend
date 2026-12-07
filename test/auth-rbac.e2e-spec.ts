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

describe('Auth, RBAC & Tenant Isolation (e2e)', () => {
  let ctx: E2eAppContext;
  let seeded: Awaited<ReturnType<typeof seedBaseData>>;

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  beforeEach(async () => {
    await resetDatabase(ctx.prisma);
    seeded = await seedBaseData(ctx.prisma);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('rejects unauthenticated requests to protected routes with 401', async () => {
    await request(ctx.app.getHttpServer()).get('/machines').expect(401);
  });

  it('allows @Public() GET /barangays without token and returns seeded barangays', async () => {
    const res = await request(ctx.app.getHttpServer())
      .get('/barangays')
      .expect(200);

    expect(res.body.success).toBe(true);
    const names = (res.body.data as Array<{ name: string }>).map((b) => b.name);
    expect(names).toEqual(
      expect.arrayContaining(['Barangay Alpha', 'Barangay Beta']),
    );
  });

  it('enforces @AdminOnly() on GET /barangays/code', async () => {
    await request(ctx.app.getHttpServer())
      .get('/barangays/code')
      .set('Authorization', `Bearer ${seeded.operatorA.id}`)
      .expect(403);

    const adminRes = await request(ctx.app.getHttpServer())
      .get('/barangays/code')
      .set('Authorization', `Bearer ${seeded.adminA.id}`)
      .expect(200);

    expect(adminRes.body.data).toMatchObject({ code: 'BRGY-AAA' });
  });

  it('isolates machines by caller barangay', async () => {
    const listRes = await request(ctx.app.getHttpServer())
      .get('/machines')
      .set('Authorization', `Bearer ${seeded.operatorA.id}`)
      .expect(200);

    const machineIds = (listRes.body.data as Array<{ id: string }>).map(
      (m) => m.id,
    );
    expect(machineIds).toEqual([seeded.machineA.id]);

    await request(ctx.app.getHttpServer())
      .get(`/machines/${seeded.machineB.id}`)
      .set('Authorization', `Bearer ${seeded.operatorA.id}`)
      .expect(404);
  });
});
