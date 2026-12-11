import { INestApplication } from '@nestjs/common';
import { APP_GUARD, APP_PIPE } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { verifyToken } from '@clerk/backend';
import { ZodValidationPipe } from 'nestjs-zod';
import request from 'supertest';
import { ClerkAuthGuard } from '../../core/guards/clerk-auth.guard';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { BarangaysController } from './barangays.controller';
import { BarangaysSuperAdminController } from './barangays-superadmin.controller';
import { BarangaysService } from './barangays.service';
import { CreateBarangaySchema } from './dto/create-barangay.dto';
import { UpdateBarangaySchema } from './dto/update-barangay.dto';

jest.mock('@clerk/backend', () => ({ verifyToken: jest.fn() }));

describe('Barangay code endpoints', () => {
  let app: INestApplication;
  const prisma = {
    $transaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) =>
      cb(prisma),
    ),
    user: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(
          where.id === 'superadmin'
            ? { role: 'superadmin', barangayId: null }
            : where.id === 'admin'
              ? { role: 'admin', barangayId: 'b1' }
              : { role: 'operator', barangayId: 'b1' },
        ),
      ),
    },
    notification: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    barangay: {
      create: jest.fn(
        ({
          data,
        }: {
          data: { id: string; name: string; code: string; status: string };
        }) =>
          Promise.resolve({
            ...data,
            createdAt: new Date('2026-10-10T00:00:00.000Z'),
          }),
      ),
      delete: jest.fn().mockResolvedValue({ id: 'B-7K9P' }),
      findFirst: jest.fn().mockResolvedValue({ id: 'b1', name: 'Barangay 1' }),
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'B-7K9P',
          name: 'Barangay 181',
          code: 'ABC123',
          status: 'active',
          createdAt: new Date('2026-10-10T00:00:00.000Z'),
          _count: { users: 0, machines: 0 },
        },
      ]),
      findUnique: jest.fn().mockResolvedValue({
        id: 'B-7K9P',
        name: 'Barangay 181',
        code: 'ABC123',
        status: 'active',
        createdAt: new Date('2026-10-10T00:00:00.000Z'),
        _count: { users: 0, machines: 0 },
      }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ code: 'ABC123' }),
      update: jest.fn().mockResolvedValue({
        id: 'B-7K9P',
        name: 'Barangay 181 Updated',
        code: 'ABC123',
        status: 'inactive',
        createdAt: new Date('2026-10-10T00:00:00.000Z'),
        _count: { users: 0, machines: 0 },
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };

  beforeEach(async () => {
    jest
      .mocked(verifyToken)
      .mockImplementation((token) => Promise.resolve({ sub: token } as never));
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }])],
      controllers: [BarangaysController, BarangaysSuperAdminController],
      providers: [
        BarangaysService,
        { provide: PrismaService, useValue: prisma },
        { provide: APP_GUARD, useClass: ClerkAuthGuard },
        { provide: APP_PIPE, useClass: ZodValidationPipe },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterEach(async () => app.close());

  it('validates publicly without returning the code', async () => {
    const result = await request(app.getHttpServer())
      .post('/barangays/validate-code')
      .send({ code: 'abc123' })
      .expect(201);
    expect(result.body).toEqual({ id: 'b1', name: 'Barangay 1' });
  });

  it('restricts code viewing and rotation to admins', async () => {
    await request(app.getHttpServer()).get('/barangays/code').expect(401);
    await request(app.getHttpServer())
      .get('/barangays/code')
      .auth('operator', { type: 'bearer' })
      .expect(403);
    await request(app.getHttpServer())
      .post('/barangays/code/rotate')
      .auth('operator', { type: 'bearer' })
      .expect(403);
    await request(app.getHttpServer())
      .get('/barangays/code')
      .auth('admin', { type: 'bearer' })
      .expect(200, { code: 'ABC123' });
    await request(app.getHttpServer())
      .post('/barangays/code/rotate')
      .auth('admin', { type: 'bearer' })
      .expect(201);
  });

  it('does not expose the old admin-prefixed routes', async () => {
    await request(app.getHttpServer())
      .get('/barangays/admin/code')
      .auth('admin', { type: 'bearer' })
      .expect(404);
    await request(app.getHttpServer())
      .post('/barangays/admin/code/rotate')
      .auth('admin', { type: 'bearer' })
      .expect(404);
  });

  it('rate-limits code attempts', async () => {
    for (let i = 0; i < 10; i++)
      await request(app.getHttpServer())
        .post('/barangays/validate-code')
        .send({ code: 'ABC123' })
        .expect(201);
    await request(app.getHttpServer())
      .post('/barangays/validate-code')
      .send({ code: 'ABC123' })
      .expect(429);
  });

  it('restricts POST /superadmin/barangays to superadmin and validates payload', async () => {
    await request(app.getHttpServer())
      .post('/superadmin/barangays')
      .send({ name: 'Barangay 181' })
      .expect(401);
    await request(app.getHttpServer())
      .post('/superadmin/barangays')
      .auth('operator', { type: 'bearer' })
      .send({ name: 'Barangay 181' })
      .expect(403);
    await request(app.getHttpServer())
      .post('/superadmin/barangays')
      .auth('admin', { type: 'bearer' })
      .send({ name: 'Barangay 181' })
      .expect(403);

    prisma.barangay.findFirst.mockResolvedValueOnce(null);
    const created = await request(app.getHttpServer())
      .post('/superadmin/barangays')
      .auth('superadmin', { type: 'bearer' })
      .send({ name: 'Barangay 181' })
      .expect(201);
    expect(created.body.id).toMatch(/^B-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/);
    expect(created.body.name).toBe('Barangay 181');
    expect(created.body.status).toBe('active');
    expect(created.body.code).toMatch(/^[A-Z0-9]{6}$/);

    expect(CreateBarangaySchema.safeParse({ name: '   ' }).success).toBe(false);
    expect(
      CreateBarangaySchema.safeParse({ name: 'B1', status: 'archived' })
        .success,
    ).toBe(false);
  });

  it('supports superadmin-only GET, GET :id, PATCH :id, and DELETE :id on /superadmin/barangays', async () => {
    await request(app.getHttpServer()).get('/superadmin/barangays').expect(401);
    await request(app.getHttpServer())
      .get('/superadmin/barangays')
      .auth('admin', { type: 'bearer' })
      .expect(403);
    await request(app.getHttpServer())
      .patch('/superadmin/barangays/B-7K9P')
      .auth('operator', { type: 'bearer' })
      .send({ status: 'inactive' })
      .expect(403);
    await request(app.getHttpServer())
      .delete('/superadmin/barangays/B-7K9P')
      .auth('admin', { type: 'bearer' })
      .expect(403);

    const listRes = await request(app.getHttpServer())
      .get('/superadmin/barangays')
      .auth('superadmin', { type: 'bearer' })
      .expect(200);
    expect(listRes.body).toHaveLength(1);
    expect(listRes.body[0].id).toBe('B-7K9P');

    await request(app.getHttpServer())
      .get('/superadmin/barangays/B-7K9P')
      .auth('superadmin', { type: 'bearer' })
      .expect(200);

    prisma.barangay.findFirst.mockResolvedValueOnce(null);
    const patchRes = await request(app.getHttpServer())
      .patch('/superadmin/barangays/B-7K9P')
      .auth('superadmin', { type: 'bearer' })
      .send({ name: 'Barangay 181 Updated', status: 'inactive' })
      .expect(200);
    expect(patchRes.body.status).toBe('inactive');

    await request(app.getHttpServer())
      .delete('/superadmin/barangays/B-7K9P')
      .auth('superadmin', { type: 'bearer' })
      .expect(200, { id: 'B-7K9P', deleted: true });

    expect(UpdateBarangaySchema.safeParse({}).success).toBe(false);
    expect(UpdateBarangaySchema.safeParse({ status: 'archived' }).success).toBe(
      false,
    );
  });
});
