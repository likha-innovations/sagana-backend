import request from 'supertest';
import { createE2eApp, type E2eAppContext } from './helpers/e2e-app';

describe('AppController (e2e)', () => {
  let ctx: E2eAppContext;

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('/ (GET)', async () => {
    const response = await request(ctx.app.getHttpServer())
      .get('/')
      .expect(200);

    expect(response.body).toMatchObject({
      success: true,
      data: {
        status: 'ok',
        message: 'Sagana Backend API is running',
      },
    });
    expect(typeof response.body.data.uptime).toBe('number');
    expect(response.body.timestamp).toBeDefined();
  });

  it('/health (GET)', async () => {
    const response = await request(ctx.app.getHttpServer())
      .get('/health')
      .expect(200);

    expect(response.body).toMatchObject({
      success: true,
      data: {
        status: 'ok',
      },
    });
    expect(typeof response.body.data.uptime).toBe('number');
    expect(response.body.timestamp).toBeDefined();
  });
});
