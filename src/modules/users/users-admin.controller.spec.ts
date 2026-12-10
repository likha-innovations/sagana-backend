import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import { verifyToken } from '@clerk/backend';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AppController } from '../../app.controller';
import { ClerkAuthGuard } from '../../core/guards/clerk-auth.guard';
import { TransformResponseInterceptor } from '../../core/interceptors/transform-response.interceptor';
import { ZodValidationPipe } from 'nestjs-zod';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { LoggerService } from '../../core/logger/logger.service';
import { BatchesController } from '../batches/batches.controller';
import { BatchesService } from '../batches/batches.service';
import { MachinesController } from '../machines/machines.controller';
import { MachinesService } from '../machines/machines.service';
import { UsersAdminController } from './users-admin.controller';
import { UsersOperatorController } from './users-operator.controller';
import { UsersService } from './users.service';

jest.mock('@clerk/backend', () => ({
  verifyToken: jest.fn(),
  createClerkClient: jest.fn(() => ({
    users: {
      deleteUser: jest.fn().mockResolvedValue({ deleted: true }),
      updateUser: jest.fn().mockResolvedValue({}),
    },
  })),
}));

describe('Admin authorization', () => {
  let app: INestApplication;
  const users: Record<
    string,
    { id: string; role: string; barangayId: string | null }
  > = {
    admin: { id: 'admin', role: 'admin', barangayId: 'b1' },
    operator: { id: 'operator', role: 'operator', barangayId: 'b1' },
    unassigned: { id: 'unassigned', role: 'admin', barangayId: null },
  };
  const operators = [
    {
      id: 'one',
      role: 'operator',
      barangayId: 'b1',
      barangay: { id: 'b1', name: 'Barangay 1' },
    },
    {
      id: 'two',
      role: 'operator',
      barangayId: 'b2',
      barangay: { id: 'b2', name: 'Barangay 2' },
    },
  ];
  const prisma = {
    user: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(users[where.id] ?? null),
      ),
      findFirst: jest.fn(
        ({
          where,
        }: {
          where: { id: string; role?: string; barangayId?: string };
        }) =>
          Promise.resolve(
            operators.find(
              (user) =>
                user.id === where.id &&
                (!where.barangayId || user.barangayId === where.barangayId) &&
                (!where.role || user.role === where.role),
            ) ?? null,
          ),
      ),
      findMany: jest.fn(
        ({ where }: { where: { barangayId: string; role: string } }) =>
          Promise.resolve(
            operators.filter(
              (user) =>
                user.barangayId === where.barangayId &&
                user.role === where.role,
            ),
          ),
      ),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: { barangayId?: string; status?: string };
        }) => {
          const target =
            users[where.id] ?? operators.find((op) => op.id === where.id);
          return Promise.resolve({ ...target, ...data });
        },
      ),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const batches = {
    history: jest
      .fn()
      .mockResolvedValue({ readings: [], sensors: [], hasMore: false }),
  };
  const machines = { findAll: jest.fn().mockResolvedValue([]) };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }])],
      controllers: [
        AppController,
        UsersOperatorController,
        UsersAdminController,
        BatchesController,
        MachinesController,
      ],
      providers: [
        UsersService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: LoggerService,
          useValue: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
        },
        { provide: BatchesService, useValue: batches },
        { provide: MachinesService, useValue: machines },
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
    jest.mocked(verifyToken).mockImplementation((token) => {
      if (token === 'invalid')
        return Promise.reject(new Error('Invalid token'));
      return Promise.resolve({ sub: token } as never);
    });
  });
  afterAll(async () => app.close());

  it('returns only same-barangay operators in the existing response envelope', async () => {
    const response = await request(app.getHttpServer())
      .get('/operators')
      .auth('admin', { type: 'bearer' })
      .expect(200);
    expect(response.body.data).toEqual([
      {
        ...operators[0],
        firstName: null,
        lastName: null,
        fullName: null,
      },
    ]);
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: { role: 'operator', barangayId: 'b1' },
      include: {
        barangay: {
          select: { id: true, name: true, status: true, createdAt: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  });
  it.each(['operator', 'missing', 'unassigned'])(
    'denies %s',
    async (userId) => {
      await request(app.getHttpServer())
        .get('/operators')
        .auth(userId, { type: 'bearer' })
        .expect(403);
      expect(prisma.user.findMany).not.toHaveBeenCalled();

      await request(app.getHttpServer())
        .patch('/operators/one')
        .auth(userId, { type: 'bearer' })
        .send({ firstName: 'Juan' })
        .expect(403);

      await request(app.getHttpServer())
        .patch('/operators/one/status')
        .auth(userId, { type: 'bearer' })
        .send({ status: 'suspended' })
        .expect(403);

      await request(app.getHttpServer())
        .delete('/operators/one')
        .auth(userId, { type: 'bearer' })
        .expect(403);
    },
  );

  it('updates operator profile when requested by admin for same-barangay operator', async () => {
    const response = await request(app.getHttpServer())
      .patch('/operators/one')
      .auth('admin', { type: 'bearer' })
      .send({
        firstName: 'Juan',
        lastName: 'Dela Cruz',
        birthday: '1995-05-05',
      })
      .expect(200);

    expect(response.body.data).toMatchObject({
      id: 'one',
      firstName: 'Juan',
      lastName: 'Dela Cruz',
      fullName: 'Juan Dela Cruz',
      birthday: '1995-05-05T00:00:00.000Z',
    });
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'one' },
        data: {
          firstName: 'Juan',
          lastName: 'Dela Cruz',
          birthday: new Date('1995-05-05'),
        },
      }),
    );
  });

  it('rejects invalid operator profile payloads with 400', async () => {
    await request(app.getHttpServer())
      .patch('/operators/one')
      .auth('admin', { type: 'bearer' })
      .send({ firstName: 'A' })
      .expect(400);
  });

  it('returns 404 when updating profile of operator from another barangay or missing operator', async () => {
    await request(app.getHttpServer())
      .patch('/operators/two')
      .auth('admin', { type: 'bearer' })
      .send({ firstName: 'Juan' })
      .expect(404);

    await request(app.getHttpServer())
      .patch('/operators/missing_op')
      .auth('admin', { type: 'bearer' })
      .send({ firstName: 'Juan' })
      .expect(404);
  });

  it('updates operator status when requested by admin for same-barangay operator', async () => {
    const response = await request(app.getHttpServer())
      .patch('/operators/one/status')
      .auth('admin', { type: 'bearer' })
      .send({ status: 'suspended' })
      .expect(200);

    expect(response.body.data.status).toBe('suspended');
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'one' },
        data: { status: 'suspended' },
      }),
    );
  });

  it('rejects invalid status payloads with 400', async () => {
    await request(app.getHttpServer())
      .patch('/operators/one/status')
      .auth('admin', { type: 'bearer' })
      .send({ status: 'invalid_status' })
      .expect(400);
  });

  it('returns 404 when updating operator from another barangay', async () => {
    await request(app.getHttpServer())
      .patch('/operators/two/status')
      .auth('admin', { type: 'bearer' })
      .send({ status: 'suspended' })
      .expect(404);
  });

  it('deletes same-barangay operator when requested by admin', async () => {
    const response = await request(app.getHttpServer())
      .delete('/operators/one')
      .auth('admin', { type: 'bearer' })
      .expect(200);

    expect(response.body.data).toEqual({
      id: 'one',
      barangayId: 'b1',
      deleted: true,
    });
    expect(prisma.user.deleteMany).toHaveBeenCalledWith({
      where: { id: 'one', role: 'operator', barangayId: 'b1' },
    });
  });

  it('returns 404 when deleting operator from another barangay', async () => {
    await request(app.getHttpServer())
      .delete('/operators/two')
      .auth('admin', { type: 'bearer' })
      .expect(404);
  });
  it('requires a valid token', async () => {
    await request(app.getHttpServer()).get('/operators').expect(401);
    await request(app.getHttpServer())
      .get('/operators')
      .auth('invalid', { type: 'bearer' })
      .expect(401);
    await request(app.getHttpServer())
      .patch('/operators/one')
      .send({ firstName: 'Juan' })
      .expect(401);
    await request(app.getHttpServer())
      .patch('/operators/one')
      .auth('invalid', { type: 'bearer' })
      .send({ firstName: 'Juan' })
      .expect(401);
  });
  it('does not expose the old admin-prefixed route', async () => {
    await request(app.getHttpServer())
      .get('/admin/operators')
      .auth('admin', { type: 'bearer' })
      .expect(404);
  });
  it('requires authentication and rate-limits barangay assignment attempts', async () => {
    await request(app.getHttpServer())
      .post('/me/barangay-code')
      .send({ code: 'bad' })
      .expect(401);
    for (let i = 0; i < 10; i++) {
      await request(app.getHttpServer())
        .post('/me/barangay-code')
        .auth('operator', { type: 'bearer' })
        .send({ code: 'bad' })
        .expect(400);
    }
    await request(app.getHttpServer())
      .post('/me/barangay-code')
      .auth('operator', { type: 'bearer' })
      .send({ code: 'bad' })
      .expect(429);
  });
  it('does not trust an admin role in the token when the database role is operator', async () => {
    jest
      .mocked(verifyToken)
      .mockResolvedValue({ sub: 'operator', role: 'admin' } as never);
    await request(app.getHttpServer())
      .get('/operators')
      .auth('operator', { type: 'bearer' })
      .expect(403);
  });
  it.each(['admin', 'operator'])(
    'keeps profile and sensor history accessible to %s',
    async (userId) => {
      await request(app.getHttpServer())
        .get('/me')
        .auth(userId, { type: 'bearer' })
        .expect(200);
      await request(app.getHttpServer())
        .patch('/me')
        .auth(userId, { type: 'bearer' })
        .send({ firstName: 'Updated' })
        .expect(200);
      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: userId },
          data: { firstName: 'Updated' },
        }),
      );
      await request(app.getHttpServer())
        .get('/machines')
        .auth(userId, { type: 'bearer' })
        .expect(200);
      await request(app.getHttpServer())
        .get('/machines/m1/readings')
        .auth(userId, { type: 'bearer' })
        .expect(200);
      expect(batches.history).toHaveBeenCalledWith(
        userId,
        { machineId: 'm1' },
        expect.any(Object),
      );
    },
  );
  it('keeps the health route public', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
  });
});
