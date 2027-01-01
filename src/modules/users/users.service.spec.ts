import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service';
import { UpdateSettingsDto } from './dto/user-settings.dto';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { LoggerService } from '../../core/logger/logger.service';
import { createClerkClient } from '@clerk/backend';
import { TelemetryGateway } from '../telemetry/telemetry.gateway';
import * as emailModule from '../../core/email/admin-invite.template';

jest.mock('@clerk/backend', () => ({ createClerkClient: jest.fn() }));

describe('UsersService', () => {
  let service: UsersService;
  let loggerService: { log: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let telemetryGateway: { disconnectUser: jest.Mock };
  let prismaService: {
    userSettings: { findUnique: jest.Mock };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    user: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      upsert: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      deleteMany: jest.Mock;
      count: jest.Mock;
    };
    barangay: { findUnique: jest.Mock };
  };

  describe('settings', () => {
    const operator = {
      id: 'alice',
      role: 'operator',
      status: 'active',
      barangayId: null,
    };
    const defaults = { theme: 'light', language: 'en' };
    it('reads only the current account and supplies defaults without a write', async () => {
      await expect(service.getSettings(operator)).resolves.toEqual({
        ...defaults,
        notifications: { inApp: true, push: true },
      });
      expect(prismaService.userSettings.findUnique).toHaveBeenCalledWith({
        where: { userId: 'alice' },
        select: { settings: true },
      });
      expect(prismaService.$queryRaw).not.toHaveBeenCalled();
    });

    it.each(['admin', 'superadmin'])(
      'filters reads and rejects mixed notification writes for %s',
      async (role) => {
        const user = { ...operator, role };
        prismaService.userSettings.findUnique.mockResolvedValue({
          settings: { notifications: { inApp: false } },
        });
        await expect(service.getSettings(user)).resolves.toEqual(defaults);
        await expect(
          service.updateSettings(user, {
            theme: 'dark',
            notifications: { push: false },
          }),
        ).rejects.toMatchObject({ status: 403 });
        expect(prismaService.$queryRaw).not.toHaveBeenCalled();
        prismaService.$queryRaw.mockResolvedValue([
          { settings: { theme: 'dark', notifications: { push: false } } },
        ]);
        await expect(
          service.updateSettings(user, { theme: 'dark' }),
        ).resolves.toEqual({ ...defaults, theme: 'dark' });
      },
    );

    it.each([
      { role: 'unknown' },
      { status: 'unindexed' },
      { role: 'admin', status: 'pending' },
    ])('denies %j', async (fields) => {
      const user = { ...operator, ...fields };
      await expect(service.getSettings(user)).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        service.updateSettings(user, { language: 'tl' }),
      ).rejects.toMatchObject({ status: 403 });
    });

    it('writes only the supplied switch including explicit false', async () => {
      const patch = { notifications: { push: false } };
      prismaService.$queryRaw.mockResolvedValue([{ settings: patch }]);
      await expect(
        service.updateSettings(operator, UpdateSettingsDto.create(patch)),
      ).resolves.toEqual({
        ...defaults,
        notifications: { push: false, inApp: true },
      });
      expect(prismaService.$queryRaw).toHaveBeenCalledWith(
        expect.any(Array),
        'alice',
        JSON.stringify(patch),
      );
    });

    it.each([
      {},
      { notifications: {} },
      { notifications: { push: 'false' } },
      { notifications: { other: true } },
      { theme: 'blue' },
      { language: 'fr' },
      { userId: 'bob', theme: 'dark' },
      { role: 'operator', language: 'en' },
    ])('rejects %j', (value) => {
      expect(() => UpdateSettingsDto.create(value)).toThrow();
    });
  });

  beforeEach(async () => {
    prismaService = {
      userSettings: { findUnique: jest.fn() },
      $transaction: jest.fn((cb) => cb(prismaService)),
      $queryRaw: jest.fn().mockResolvedValue([]),
      user: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        upsert: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn(),
        count: jest.fn(),
      },
      barangay: {
        findUnique: jest.fn(),
      },
    };

    loggerService = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    telemetryGateway = { disconnectUser: jest.fn() };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        {
          provide: PrismaService,
          useValue: prismaService,
        },
        {
          provide: LoggerService,
          useValue: loggerService,
        },
        {
          provide: TelemetryGateway,
          useValue: telemetryGateway,
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getOperators', () => {
    it('should query prisma for users with role operator', async () => {
      const mockOperators = [
        {
          id: 'user_1',
          role: 'operator',
          firstName: 'Juan',
          lastName: 'Dela Cruz',
        },
      ];
      prismaService.user.findUnique.mockResolvedValue({
        barangayId: 'brgy_176',
      });
      prismaService.user.findMany.mockResolvedValue(mockOperators);

      const result = await service.getOperators('admin');
      expect(result).toEqual([
        {
          ...mockOperators[0],
          fullName: 'Juan Dela Cruz',
        },
      ]);
      expect(prismaService.user.findMany).toHaveBeenCalledWith({
        where: { role: 'operator', barangayId: 'brgy_176' },
        include: {
          barangay: {
            select: { id: true, name: true, status: true, createdAt: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      });
    });

    it('rejects an admin with no assigned barangay', async () => {
      prismaService.user.findUnique.mockResolvedValue({ barangayId: null });
      await expect(service.getOperators('admin')).rejects.toMatchObject({
        status: 403,
      });
      expect(prismaService.user.findMany).not.toHaveBeenCalled();
    });
  });

  describe('profile synchronization', () => {
    it('provisions admin role and assigned barangay when present in publicMetadata', async () => {
      prismaService.user.findUnique.mockResolvedValue(null);
      prismaService.barangay.findUnique.mockResolvedValue({ id: 'b1' });
      prismaService.user.upsert.mockResolvedValue({
        id: 'admin_1',
        role: 'admin',
        barangayId: 'b1',
      });
      jest.mocked(createClerkClient).mockReturnValue({
        users: {
          getUser: jest.fn().mockResolvedValue({
            emailAddresses: [{ emailAddress: 'admin@example.com' }],
            publicMetadata: { role: 'admin', barangayId: 'b1' },
            unsafeMetadata: {},
            firstName: 'Admin',
            lastName: 'User',
          }),
        },
      } as never);
      await service.getProfile('admin_1');
      const args = prismaService.user.upsert.mock.calls[0][0];
      expect(args.create.firstName).toBe('Admin');
      expect(args.create.lastName).toBe('User');
      expect(args.create.role).toBe('admin');
      expect(args.create.barangayId).toBe('b1');
      expect(args.update.role).toBe('admin');
      expect(args.update.barangayId).toBe('b1');
      expect(args.include.barangay.select).not.toHaveProperty('code');
    });

    it('rejects client-side unsafeMetadata role attempt and forces operator', async () => {
      prismaService.user.findUnique.mockResolvedValue(null);
      prismaService.user.upsert.mockResolvedValue({
        id: 'user_1',
        role: 'operator',
        barangayId: null,
      });
      jest.mocked(createClerkClient).mockReturnValue({
        users: {
          getUser: jest.fn().mockResolvedValue({
            emailAddresses: [{ emailAddress: 'user@example.com' }],
            publicMetadata: {},
            unsafeMetadata: { role: 'admin', barangayId: 'b2' },
            fullName: 'Test User',
          }),
        },
      } as never);
      await service.getProfile('user_1');
      const args = prismaService.user.upsert.mock.calls[0][0];
      expect(args.create.role).toBe('operator');
      expect(args.create.barangayId).toBeNull();
      expect(args.update).not.toHaveProperty('role');
      expect(args.update).not.toHaveProperty('barangayId');
    });

    it('safely handles non-existent publicMetadata.barangayId by falling back to null', async () => {
      prismaService.user.findUnique.mockResolvedValue(null);
      prismaService.barangay.findUnique.mockResolvedValue(null);
      prismaService.user.upsert.mockResolvedValue({
        id: 'admin_2',
        role: 'admin',
        barangayId: null,
      });
      jest.mocked(createClerkClient).mockReturnValue({
        users: {
          getUser: jest.fn().mockResolvedValue({
            emailAddresses: [{ emailAddress: 'admin2@example.com' }],
            publicMetadata: { role: 'admin', barangayId: 'nonexistent_brgy' },
            unsafeMetadata: {},
            fullName: 'Admin Two',
          }),
        },
      } as never);
      await service.getProfile('admin_2');
      const args = prismaService.user.upsert.mock.calls[0][0];
      expect(args.create.role).toBe('admin');
      expect(args.create.barangayId).toBeNull();
    });

    it('defaults to operator when publicMetadata is empty', async () => {
      prismaService.user.findUnique.mockResolvedValue(null);
      prismaService.user.upsert.mockResolvedValue({
        id: 'user_3',
        role: 'operator',
        barangayId: null,
      });
      jest.mocked(createClerkClient).mockReturnValue({
        users: {
          getUser: jest.fn().mockResolvedValue({
            emailAddresses: [{ emailAddress: 'user3@example.com' }],
            publicMetadata: {},
            unsafeMetadata: {},
            fullName: 'Normal User',
          }),
        },
      } as never);
      await service.getProfile('user_3');
      const args = prismaService.user.upsert.mock.calls[0][0];
      expect(args.create.role).toBe('operator');
      expect(args.create.barangayId).toBeNull();
    });

    it('provisions superadmin role with null barangayId and ignores unsafeMetadata.status', async () => {
      prismaService.user.findUnique.mockResolvedValue(null);
      prismaService.user.upsert.mockResolvedValue({
        id: 'super_1',
        role: 'superadmin',
        barangayId: null,
        status: 'active',
      });
      jest.mocked(createClerkClient).mockReturnValue({
        users: {
          getUser: jest.fn().mockResolvedValue({
            emailAddresses: [{ emailAddress: 'super@example.com' }],
            publicMetadata: { role: 'superadmin', barangayId: 'b1' },
            unsafeMetadata: { status: 'suspended' },
            firstName: 'Super',
            lastName: 'Admin',
          }),
        },
      } as never);
      await service.getProfile('super_1');
      const args = prismaService.user.upsert.mock.calls[0][0];
      expect(args.create.role).toBe('superadmin');
      expect(args.create.barangayId).toBeNull();
      expect(args.create.status).toBe('active');
      expect(args.update.role).toBe('superadmin');
      expect(args.update.barangayId).toBeNull();
    });

    it('throws UnauthorizedException when Clerk returns 404 during JIT sync', async () => {
      prismaService.user.findUnique.mockResolvedValue(null);
      jest.mocked(createClerkClient).mockReturnValue({
        users: {
          getUser: jest.fn().mockRejectedValue({ status: 404 }),
        },
      } as never);

      await expect(service.getProfile('user_deleted')).rejects.toThrow(
        'Account no longer exists',
      );
    });

    it('throws NotFoundException on non-404 Clerk failure during JIT sync', async () => {
      prismaService.user.findUnique.mockResolvedValue(null);
      jest.mocked(createClerkClient).mockReturnValue({
        users: {
          getUser: jest.fn().mockRejectedValue(new Error('Clerk unavailable')),
        },
      } as never);

      await expect(service.getProfile('user_err')).rejects.toThrow(
        'User profile not found',
      );
    });
  });

  describe('updateProfile', () => {
    it('updates allowed profile fields without accepting barangayId', async () => {
      const existingUser = {
        id: 'user_1',
        firstName: 'Juan Carlos',
        lastName: 'Dela Cruz',
        birthday: new Date('1990-01-01'),
        barangayId: 'brgy_original',
      };
      prismaService.user.findUnique.mockResolvedValue(existingUser);
      prismaService.user.update.mockResolvedValue({
        ...existingUser,
        firstName: 'Maria Clara',
        birthday: new Date('1995-05-05'),
      });

      const updated = await service.updateProfile('user_1', {
        firstName: 'Maria Clara',
        birthday: '1995-05-05',
      });

      expect(prismaService.user.update).toHaveBeenCalledWith({
        where: { id: 'user_1' },
        data: {
          firstName: 'Maria Clara',
          birthday: new Date('1995-05-05'),
        },
        include: {
          barangay: {
            select: { id: true, name: true, status: true, createdAt: true },
          },
        },
      });
      expect(updated.fullName).toBe('Maria Clara Dela Cruz');
      const updatePayload = prismaService.user.update.mock.calls[0][0].data;
      expect(updatePayload).not.toHaveProperty('barangayId');
    });

    it('ignores extraneous barangayId parameter if forced into service', async () => {
      const existingUser = {
        id: 'user_1',
        firstName: 'Juan',
        lastName: 'Dela Cruz',
        barangayId: 'brgy_original',
      };
      prismaService.user.findUnique.mockResolvedValue(existingUser);
      prismaService.user.update.mockResolvedValue(existingUser);

      await (
        service.updateProfile as unknown as (
          id: string,
          data: unknown,
        ) => Promise<unknown>
      )('user_1', {
        firstName: 'Juan',
        barangayId: 'malicious_brgy',
      });

      const updatePayload = prismaService.user.update.mock.calls[0][0].data;
      expect(updatePayload).not.toHaveProperty('barangayId');
    });

    it('syncs updated firstName/lastName to Clerk when CLERK_SECRET_KEY is set', async () => {
      const prevKey = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_dummy';
      const updateUser = jest.fn().mockResolvedValue({});
      jest.mocked(createClerkClient).mockReturnValue({
        users: { updateUser },
      } as never);

      const existingUser = {
        id: 'user_1',
        firstName: 'Juan',
        lastName: 'Dela Cruz',
        barangayId: 'brgy_1',
      };
      prismaService.user.findUnique.mockResolvedValue(existingUser);
      prismaService.user.update.mockResolvedValue({
        ...existingUser,
        firstName: 'Juan Carlos',
      });

      try {
        await service.updateProfile('user_1', { firstName: 'Juan Carlos' });
        expect(updateUser).toHaveBeenCalledWith('user_1', {
          firstName: 'Juan Carlos',
        });
      } finally {
        if (prevKey === undefined) delete process.env.CLERK_SECRET_KEY;
        else process.env.CLERK_SECRET_KEY = prevKey;
      }
    });

    it('skips Clerk sync for dev_ bypass users', async () => {
      const prevKey = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_dummy';
      const updateUser = jest.fn();
      jest.mocked(createClerkClient).mockReturnValue({
        users: { updateUser },
      } as never);

      const existingUser = {
        id: 'dev_operator',
        firstName: 'Dev',
        lastName: 'Operator',
        barangayId: 'brgy_1',
      };
      prismaService.user.findUnique.mockResolvedValue(existingUser);
      prismaService.user.update.mockResolvedValue(existingUser);

      try {
        await service.updateProfile('dev_operator', { firstName: 'New' });
        expect(updateUser).not.toHaveBeenCalled();
      } finally {
        if (prevKey === undefined) delete process.env.CLERK_SECRET_KEY;
        else process.env.CLERK_SECRET_KEY = prevKey;
      }
    });
  });

  describe('superadmin & password activation', () => {
    it('createAdmin creates pending admin in Clerk + Postgres and returns temporaryPassword', async () => {
      prismaService.barangay.findUnique.mockResolvedValue({
        id: 'b1',
        name: 'Barangay 1',
      });
      const createUser = jest.fn().mockResolvedValue({ id: 'clerk_admin_1' });
      jest.mocked(createClerkClient).mockReturnValue({
        users: { createUser },
      } as never);
      prismaService.user.upsert.mockResolvedValue({
        id: 'clerk_admin_1',
        email: 'a@example.com',
        role: 'admin',
        barangayId: 'b1',
        status: 'pending',
        firstName: 'Ada',
        lastName: 'Admin',
      });

      const res = await service.createAdmin({
        email: 'a@example.com',
        barangayId: 'b1',
        firstName: 'Ada',
        lastName: 'Admin',
      });

      expect(createUser).toHaveBeenCalledWith(
        expect.objectContaining({
          emailAddress: ['a@example.com'],
          publicMetadata: {
            role: 'admin',
            barangayId: 'b1',
            status: 'pending',
          },
        }),
      );
      expect(res.temporaryPassword).toBeTruthy();
      expect(res.emailSent).toBe(false);
      expect(res.user.status).toBe('pending');
    });

    it('createAdmin returns emailSent=false and logs warning if email rendering throws', async () => {
      const prevResendKey = process.env.RESEND_API_KEY;
      process.env.RESEND_API_KEY = 're_test_dummy';

      prismaService.barangay.findUnique.mockResolvedValue({
        id: 'b1',
        name: 'Barangay 1',
      });
      const createUser = jest.fn().mockResolvedValue({ id: 'clerk_admin_2' });
      jest.mocked(createClerkClient).mockReturnValue({
        users: { createUser },
      } as never);
      prismaService.user.upsert.mockResolvedValue({
        id: 'clerk_admin_2',
        email: 'render-fail@example.com',
        role: 'admin',
        barangayId: 'b1',
        status: 'pending',
        firstName: 'Ada',
        lastName: 'Admin',
      });

      const renderSpy = jest
        .spyOn(emailModule, 'buildAdminInviteEmail')
        .mockImplementation(() => {
          throw new Error('render failed');
        });

      try {
        const res = await service.createAdmin({
          email: 'render-fail@example.com',
          barangayId: 'b1',
          firstName: 'Ada',
          lastName: 'Admin',
        });

        expect(res.user.id).toBe('clerk_admin_2');
        expect(res.temporaryPassword).toBeTruthy();
        expect(res.emailSent).toBe(false);
        expect(loggerService.warn).toHaveBeenCalledWith(
          expect.stringContaining('Failed to send admin invite email'),
          UsersService.name,
        );
      } finally {
        renderSpy.mockRestore();
        if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
        else process.env.RESEND_API_KEY = prevResendKey;
      }
    });

    it('changeAdminPassword verifies currentPassword, updates Clerk, and activates admin', async () => {
      const verifyPassword = jest.fn().mockResolvedValue({ verified: true });
      const getUser = jest.fn().mockResolvedValue({
        publicMetadata: {
          role: 'admin',
          barangayId: 'b1',
          status: 'pending',
        },
      });
      const updateUser = jest.fn().mockResolvedValue({});
      jest.mocked(createClerkClient).mockReturnValue({
        users: { verifyPassword, getUser, updateUser },
      } as never);
      prismaService.user.findUnique.mockResolvedValue({ status: 'pending' });
      prismaService.user.updateMany.mockResolvedValue({ count: 1 });
      prismaService.user.findUniqueOrThrow.mockResolvedValue({
        id: 'clerk_admin_1',
        role: 'admin',
        barangayId: 'b1',
        status: 'active',
      });

      const res = await service.changeAdminPassword(
        {
          id: 'clerk_admin_1',
          role: 'admin',
          barangayId: 'b1',
          status: 'pending',
        },
        'TempPass123!',
        'NewStrongPass123!',
      );

      expect(verifyPassword).toHaveBeenCalledWith({
        userId: 'clerk_admin_1',
        password: 'TempPass123!',
      });
      expect(updateUser).toHaveBeenCalledWith('clerk_admin_1', {
        password: 'NewStrongPass123!',
        publicMetadata: { role: 'admin', barangayId: 'b1', status: 'active' },
      });
      expect(res.status).toBe('active');
    });

    it('createAdmin deletes Clerk user if local upsert fails', async () => {
      prismaService.barangay.findUnique.mockResolvedValue({
        id: 'b1',
        name: 'Barangay 1',
      });
      const createUser = jest.fn().mockResolvedValue({ id: 'clerk_orphan' });
      const deleteUser = jest.fn().mockResolvedValue({});
      jest.mocked(createClerkClient).mockReturnValue({
        users: { createUser, deleteUser },
      } as never);
      prismaService.user.upsert.mockRejectedValue(new Error('DB write failed'));

      await expect(
        service.createAdmin({ email: 'orphan@example.com', barangayId: 'b1' }),
      ).rejects.toThrow('DB write failed');
      expect(deleteUser).toHaveBeenCalledWith('clerk_orphan');
    });

    it('changeAdminPassword reconciles pending DB row when Clerk already activated', async () => {
      const verifyPassword = jest
        .fn()
        .mockRejectedValueOnce(new Error('Invalid temp password'))
        .mockResolvedValueOnce({ verified: true });
      const getUser = jest.fn().mockResolvedValue({
        publicMetadata: { role: 'admin', barangayId: 'b1', status: 'active' },
      });
      const updateUser = jest.fn();
      jest.mocked(createClerkClient).mockReturnValue({
        users: { verifyPassword, getUser, updateUser },
      } as never);
      prismaService.user.findUnique.mockResolvedValue({ status: 'pending' });
      prismaService.user.updateMany.mockResolvedValue({ count: 1 });
      prismaService.user.findUniqueOrThrow.mockResolvedValue({
        id: 'clerk_admin_1',
        role: 'admin',
        barangayId: 'b1',
        status: 'active',
      });

      const res = await service.changeAdminPassword(
        {
          id: 'clerk_admin_1',
          role: 'admin',
          barangayId: 'b1',
          status: 'pending',
        },
        'OldTempPass123!',
        'NewStrongPass123!',
      );

      expect(updateUser).not.toHaveBeenCalled();
      expect(prismaService.user.updateMany).toHaveBeenCalledWith({
        where: { id: 'clerk_admin_1', status: 'pending' },
        data: { status: 'active' },
      });
      expect(res.status).toBe('active');
    });

    it('changeAdminPassword leaves non-pending status unchanged', async () => {
      const verifyPassword = jest.fn().mockResolvedValue({ verified: true });
      const getUser = jest.fn().mockResolvedValue({
        publicMetadata: {
          role: 'admin',
          barangayId: 'b1',
          status: 'suspended',
        },
      });
      const updateUser = jest.fn().mockResolvedValue({});
      jest.mocked(createClerkClient).mockReturnValue({
        users: { verifyPassword, getUser, updateUser },
      } as never);
      prismaService.user.findUnique.mockResolvedValue({ status: 'suspended' });
      prismaService.user.findUniqueOrThrow.mockResolvedValue({
        id: 'clerk_admin_1',
        role: 'admin',
        barangayId: 'b1',
        status: 'suspended',
      });

      const res = await service.changeAdminPassword(
        {
          id: 'clerk_admin_1',
          role: 'admin',
          barangayId: 'b1',
          status: 'suspended',
        },
        'OldPass123!',
        'NewStrongPass123!',
      );

      expect(updateUser).toHaveBeenCalledWith('clerk_admin_1', {
        password: 'NewStrongPass123!',
      });
      expect(prismaService.user.update).not.toHaveBeenCalled();
      expect(res.status).toBe('suspended');
    });

    it('changeAdminPassword activates pending admin without currentPassword', async () => {
      const verifyPassword = jest.fn();
      const getUser = jest.fn().mockResolvedValue({
        publicMetadata: {
          role: 'admin',
          barangayId: 'b1',
          status: 'pending',
        },
      });
      const updateUser = jest.fn().mockResolvedValue({});
      const getSession = jest.fn().mockResolvedValue({ status: 'active' });
      jest.mocked(createClerkClient).mockReturnValue({
        users: { verifyPassword, getUser, updateUser },
        sessions: { getSession },
      } as never);
      prismaService.user.findUnique.mockResolvedValue({ status: 'pending' });
      prismaService.user.updateMany.mockResolvedValue({ count: 1 });
      prismaService.user.findUniqueOrThrow.mockResolvedValue({
        id: 'clerk_admin_1',
        role: 'admin',
        barangayId: 'b1',
        status: 'active',
      });

      const res = await service.changeAdminPassword(
        {
          id: 'clerk_admin_1',
          role: 'admin',
          barangayId: 'b1',
          status: 'pending',
          sessionId: 'sess_active_1',
        },
        undefined,
        'NewStrongPass123!',
      );

      expect(getSession).toHaveBeenCalledWith('sess_active_1');
      expect(verifyPassword).not.toHaveBeenCalled();
      expect(updateUser).toHaveBeenCalledWith('clerk_admin_1', {
        password: 'NewStrongPass123!',
        publicMetadata: { role: 'admin', barangayId: 'b1', status: 'active' },
      });
      expect(res.status).toBe('active');
    });

    it('changeAdminPassword rejects pending admin when session is revoked or missing', async () => {
      const getSession = jest.fn().mockResolvedValue({ status: 'revoked' });
      jest.mocked(createClerkClient).mockReturnValue({
        users: {},
        sessions: { getSession },
      } as never);
      prismaService.user.findUnique.mockResolvedValue({ status: 'pending' });

      await expect(
        service.changeAdminPassword(
          {
            id: 'clerk_admin_1',
            role: 'admin',
            barangayId: 'b1',
            status: 'pending',
            sessionId: 'sess_revoked_1',
          },
          undefined,
          'NewStrongPass123!',
        ),
      ).rejects.toMatchObject({ status: 401 });

      await expect(
        service.changeAdminPassword(
          {
            id: 'clerk_admin_1',
            role: 'admin',
            barangayId: 'b1',
            status: 'pending',
          },
          undefined,
          'NewStrongPass123!',
        ),
      ).rejects.toMatchObject({ status: 401 });
    });

    it('changeAdminPassword requires currentPassword for non-pending admin', async () => {
      prismaService.user.findUnique.mockResolvedValue({ status: 'active' });

      await expect(
        service.changeAdminPassword(
          {
            id: 'clerk_admin_1',
            role: 'admin',
            barangayId: 'b1',
            status: 'active',
          },
          undefined,
          'NewStrongPass123!',
        ),
      ).rejects.toThrow('Current password is required');
    });

    it('getOperators allows superadmin global or filtered access', async () => {
      prismaService.user.findMany.mockResolvedValue([]);
      await service.getOperators({
        id: 's1',
        role: 'superadmin',
        barangayId: null,
        status: 'active',
      });
      expect(prismaService.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { role: 'operator' } }),
      );
    });
  });

  describe('deleteAdmin', () => {
    it('hard-deletes admin from Clerk and PostgreSQL', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const deleteUser = jest.fn().mockResolvedValue({ deleted: true });
      jest.mocked(createClerkClient).mockReturnValue({
        users: { deleteUser },
      } as never);

      prismaService.user.findUnique.mockResolvedValue({
        id: 'user_admin_1',
        role: 'admin',
        barangayId: null,
      });
      prismaService.user.deleteMany.mockResolvedValue({ count: 1 });

      try {
        const res = await service.deleteAdmin('user_admin_1');
        expect(deleteUser).toHaveBeenCalledWith('user_admin_1');
        expect(prismaService.user.deleteMany).toHaveBeenCalledWith({
          where: { id: 'user_admin_1', role: 'admin' },
        });
        expect(telemetryGateway.disconnectUser).toHaveBeenCalledWith(
          'user_admin_1',
        );
        expect(res).toEqual({
          id: 'user_admin_1',
          barangayId: null,
          deleted: true,
          deletedOperatorIds: [],
        });
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('throws NotFoundException when user is missing or not an admin', async () => {
      prismaService.user.findUnique.mockResolvedValue(null);
      await expect(service.deleteAdmin('missing')).rejects.toMatchObject({
        status: 404,
      });

      prismaService.user.findUnique.mockResolvedValue({
        id: 'user_op_1',
        role: 'operator',
      });
      await expect(service.deleteAdmin('user_op_1')).rejects.toMatchObject({
        status: 404,
      });
      expect(prismaService.user.deleteMany).not.toHaveBeenCalled();
    });

    it('cleans up PostgreSQL row when Clerk returns 404', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const deleteUser = jest.fn().mockRejectedValue({ status: 404 });
      jest.mocked(createClerkClient).mockReturnValue({
        users: { deleteUser },
      } as never);

      prismaService.user.findUnique.mockResolvedValue({
        id: 'user_admin_1',
        role: 'admin',
        barangayId: null,
      });
      prismaService.user.deleteMany.mockResolvedValue({ count: 1 });

      try {
        const res = await service.deleteAdmin('user_admin_1');
        expect(prismaService.user.deleteMany).toHaveBeenCalledWith({
          where: { id: 'user_admin_1', role: 'admin' },
        });
        expect(telemetryGateway.disconnectUser).toHaveBeenCalledWith(
          'user_admin_1',
        );
        expect(res).toEqual({
          id: 'user_admin_1',
          barangayId: null,
          deleted: true,
          deletedOperatorIds: [],
        });
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('cascades operator deletions when deleting the last admin of a barangay', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const deleteUser = jest.fn().mockResolvedValue({ deleted: true });
      jest.mocked(createClerkClient).mockReturnValue({
        users: { deleteUser },
      } as never);

      prismaService.user.findUnique.mockResolvedValue({
        id: 'user_admin_1',
        role: 'admin',
        barangayId: 'brgy_176',
      });
      prismaService.user.count.mockResolvedValue(0);
      prismaService.user.findMany.mockResolvedValue([
        { id: 'user_op_1' },
        { id: 'user_op_2' },
      ]);
      prismaService.user.deleteMany.mockResolvedValue({ count: 1 });

      try {
        const res = await service.deleteAdmin('user_admin_1');
        expect(prismaService.$transaction).toHaveBeenCalledTimes(1);
        expect(prismaService.$queryRaw).toHaveBeenCalledTimes(1);
        expect(prismaService.user.updateMany).toHaveBeenCalledWith({
          where: { id: 'user_admin_1', role: 'admin' },
          data: { status: 'deleting' },
        });
        expect(prismaService.user.count).toHaveBeenCalledWith({
          where: {
            role: 'admin',
            barangayId: 'brgy_176',
            id: { not: 'user_admin_1' },
            status: { not: 'deleting' },
          },
        });
        expect(deleteUser).toHaveBeenCalledWith('user_op_1');
        expect(deleteUser).toHaveBeenCalledWith('user_op_2');
        expect(deleteUser).toHaveBeenCalledWith('user_admin_1');
        expect(prismaService.user.deleteMany).toHaveBeenCalledWith({
          where: { id: 'user_op_1', role: 'operator' },
        });
        expect(prismaService.user.deleteMany).toHaveBeenCalledWith({
          where: { id: 'user_op_2', role: 'operator' },
        });
        expect(prismaService.user.deleteMany).toHaveBeenCalledWith({
          where: { id: 'user_admin_1', role: 'admin' },
        });
        expect(telemetryGateway.disconnectUser).toHaveBeenCalledWith(
          'user_op_1',
        );
        expect(telemetryGateway.disconnectUser).toHaveBeenCalledWith(
          'user_op_2',
        );
        expect(telemetryGateway.disconnectUser).toHaveBeenCalledWith(
          'user_admin_1',
        );
        expect(res).toEqual({
          id: 'user_admin_1',
          barangayId: 'brgy_176',
          deleted: true,
          deletedOperatorIds: ['user_op_1', 'user_op_2'],
        });
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('does not delete operators when another admin remains in the barangay', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const deleteUser = jest.fn().mockResolvedValue({ deleted: true });
      jest.mocked(createClerkClient).mockReturnValue({
        users: { deleteUser },
      } as never);

      prismaService.user.findUnique.mockResolvedValue({
        id: 'user_admin_1',
        role: 'admin',
        barangayId: 'brgy_176',
      });
      prismaService.user.count.mockResolvedValue(1);
      prismaService.user.findMany.mockResolvedValue([]);
      prismaService.user.deleteMany.mockResolvedValue({ count: 1 });

      try {
        const res = await service.deleteAdmin('user_admin_1');
        expect(prismaService.user.findMany).toHaveBeenCalledWith({
          where: {
            role: 'operator',
            barangayId: 'brgy_176',
            status: 'deleting',
          },
          select: { id: true },
        });
        expect(deleteUser).toHaveBeenCalledTimes(1);
        expect(deleteUser).toHaveBeenCalledWith('user_admin_1');
        expect(res).toEqual({
          id: 'user_admin_1',
          barangayId: 'brgy_176',
          deleted: true,
          deletedOperatorIds: [],
        });
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('reconciles operators marked deleting on retry even when a new admin exists and Clerk returns 404', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const deleteUser = jest
        .fn()
        .mockRejectedValueOnce({ status: 404 })
        .mockResolvedValue({ deleted: true });
      jest.mocked(createClerkClient).mockReturnValue({
        users: { deleteUser },
      } as never);

      prismaService.user.findUnique.mockResolvedValue({
        id: 'user_admin_1',
        role: 'admin',
        barangayId: 'brgy_176',
      });
      prismaService.user.count.mockResolvedValue(1);
      prismaService.user.findMany.mockResolvedValue([{ id: 'user_op_stale' }]);
      prismaService.user.deleteMany.mockResolvedValue({ count: 1 });

      try {
        const res = await service.deleteAdmin('user_admin_1');
        expect(deleteUser).toHaveBeenCalledWith('user_op_stale');
        expect(deleteUser).toHaveBeenCalledWith('user_admin_1');
        expect(prismaService.user.deleteMany).toHaveBeenCalledWith({
          where: { id: 'user_op_stale', role: 'operator' },
        });
        expect(res).toEqual({
          id: 'user_admin_1',
          barangayId: 'brgy_176',
          deleted: true,
          deletedOperatorIds: ['user_op_stale'],
        });
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });
  });

  describe('handleClerkAdminDeleted', () => {
    it('cascades operators without re-deleting admin in Clerk', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const deleteUser = jest.fn().mockResolvedValue({ deleted: true });
      jest.mocked(createClerkClient).mockReturnValue({
        users: { deleteUser },
      } as never);

      prismaService.user.findUnique.mockResolvedValue({
        id: 'user_admin_1',
        role: 'admin',
        barangayId: 'brgy_176',
      });
      prismaService.user.count.mockResolvedValue(0);
      prismaService.user.findMany.mockResolvedValue([{ id: 'user_op_1' }]);
      prismaService.user.deleteMany.mockResolvedValue({ count: 1 });

      try {
        const res = await service.handleClerkAdminDeleted('user_admin_1');
        expect(deleteUser).toHaveBeenCalledTimes(1);
        expect(deleteUser).toHaveBeenCalledWith('user_op_1');
        expect(res).toEqual({
          deleted: true,
          deletedOperatorIds: ['user_op_1'],
        });
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('returns deleted=false when user is not an admin', async () => {
      prismaService.user.findUnique.mockResolvedValue({
        id: 'user_op_1',
        role: 'operator',
        barangayId: 'brgy_176',
      });

      const res = await service.handleClerkAdminDeleted('user_op_1');
      expect(res).toEqual({ deleted: false, deletedOperatorIds: [] });
      expect(prismaService.user.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('deleteOperator', () => {
    it('hard-deletes same-barangay operator from Clerk and PostgreSQL', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const deleteUser = jest.fn().mockResolvedValue({ deleted: true });
      jest.mocked(createClerkClient).mockReturnValue({
        users: { deleteUser },
      } as never);

      prismaService.user.findFirst.mockResolvedValue({
        id: 'user_op_1',
        barangayId: 'brgy_176',
      });
      prismaService.user.deleteMany.mockResolvedValue({ count: 1 });

      try {
        const res = await service.deleteOperator(
          {
            id: 'admin_1',
            role: 'admin',
            barangayId: 'brgy_176',
            status: 'active',
          },
          'user_op_1',
        );
        expect(prismaService.user.findFirst).toHaveBeenCalledWith({
          where: {
            id: 'user_op_1',
            role: 'operator',
            barangayId: 'brgy_176',
          },
          select: { id: true, barangayId: true },
        });
        expect(deleteUser).toHaveBeenCalledWith('user_op_1');
        expect(prismaService.user.deleteMany).toHaveBeenCalledWith({
          where: {
            id: 'user_op_1',
            role: 'operator',
            barangayId: 'brgy_176',
          },
        });
        expect(res).toEqual({
          id: 'user_op_1',
          barangayId: 'brgy_176',
          deleted: true,
        });
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('throws NotFoundException when operator is missing or in another barangay', async () => {
      prismaService.user.findFirst.mockResolvedValue(null);
      await expect(
        service.deleteOperator(
          {
            id: 'admin_1',
            role: 'admin',
            barangayId: 'brgy_176',
            status: 'active',
          },
          'user_op_other',
        ),
      ).rejects.toMatchObject({ status: 404 });
      expect(prismaService.user.deleteMany).not.toHaveBeenCalled();
    });

    it('allows superadmin to delete operator across barangays', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      delete process.env.CLERK_SECRET_KEY;
      prismaService.user.findFirst.mockResolvedValue({
        id: 'user_op_2',
        barangayId: 'brgy_2',
      });
      prismaService.user.deleteMany.mockResolvedValue({ count: 1 });

      try {
        const res = await service.deleteOperator(
          {
            id: 'superadmin_1',
            role: 'superadmin',
            barangayId: null,
            status: 'active',
          },
          'user_op_2',
        );
        expect(prismaService.user.findFirst).toHaveBeenCalledWith({
          where: { id: 'user_op_2', role: 'operator' },
          select: { id: true, barangayId: true },
        });
        expect(prismaService.user.deleteMany).toHaveBeenCalledWith({
          where: { id: 'user_op_2', role: 'operator' },
        });
        expect(res).toEqual({
          id: 'user_op_2',
          barangayId: 'brgy_2',
          deleted: true,
        });
      } finally {
        if (prevSecret !== undefined) {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('cleans up PostgreSQL row when Clerk returns 404', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const deleteUser = jest.fn().mockRejectedValue({ status: 404 });
      jest.mocked(createClerkClient).mockReturnValue({
        users: { deleteUser },
      } as never);

      prismaService.user.findFirst.mockResolvedValue({
        id: 'user_op_1',
        barangayId: 'brgy_176',
      });
      prismaService.user.deleteMany.mockResolvedValue({ count: 1 });

      try {
        const res = await service.deleteOperator(
          {
            id: 'admin_1',
            role: 'admin',
            barangayId: 'brgy_176',
            status: 'active',
          },
          'user_op_1',
        );
        expect(prismaService.user.deleteMany).toHaveBeenCalledWith({
          where: {
            id: 'user_op_1',
            role: 'operator',
            barangayId: 'brgy_176',
          },
        });
        expect(res).toEqual({
          id: 'user_op_1',
          barangayId: 'brgy_176',
          deleted: true,
        });
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });
  });

  describe('updateOperatorProfile', () => {
    it('updates same-barangay operator name and birthday and syncs name to Clerk', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const updateUser = jest.fn().mockResolvedValue({});
      jest.mocked(createClerkClient).mockReturnValue({
        users: { updateUser },
      } as never);

      prismaService.user.findFirst.mockResolvedValue({ id: 'user_op_1' });
      prismaService.user.update.mockResolvedValue({
        id: 'user_op_1',
        role: 'operator',
        barangayId: 'brgy_176',
        firstName: 'Juan',
        lastName: 'Dela Cruz',
        birthday: new Date('1995-05-05'),
      });

      try {
        const res = await service.updateOperatorProfile(
          {
            id: 'admin_1',
            role: 'admin',
            barangayId: 'brgy_176',
            status: 'active',
          },
          'user_op_1',
          {
            firstName: 'Juan',
            lastName: 'Dela Cruz',
            birthday: '1995-05-05',
          },
        );

        expect(prismaService.user.findFirst).toHaveBeenCalledWith({
          where: {
            id: 'user_op_1',
            role: 'operator',
            barangayId: 'brgy_176',
          },
          select: { id: true },
        });
        expect(prismaService.user.update).toHaveBeenCalledWith({
          where: { id: 'user_op_1' },
          data: {
            firstName: 'Juan',
            lastName: 'Dela Cruz',
            birthday: new Date('1995-05-05'),
          },
          include: {
            barangay: {
              select: { id: true, name: true, status: true, createdAt: true },
            },
          },
        });
        expect(updateUser).toHaveBeenCalledWith('user_op_1', {
          firstName: 'Juan',
          lastName: 'Dela Cruz',
        });
        expect(res.fullName).toBe('Juan Dela Cruz');
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('throws NotFoundException when operator is missing or in another barangay', async () => {
      prismaService.user.findFirst.mockResolvedValue(null);

      await expect(
        service.updateOperatorProfile(
          {
            id: 'admin_1',
            role: 'admin',
            barangayId: 'brgy_176',
            status: 'active',
          },
          'user_op_other',
          { firstName: 'Juan' },
        ),
      ).rejects.toMatchObject({ status: 404 });
      expect(prismaService.user.update).not.toHaveBeenCalled();
    });

    it('allows superadmin to update operator across barangays', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      delete process.env.CLERK_SECRET_KEY;
      prismaService.user.findFirst.mockResolvedValue({ id: 'user_op_2' });
      prismaService.user.update.mockResolvedValue({
        id: 'user_op_2',
        role: 'operator',
        barangayId: 'brgy_999',
        firstName: 'Maria',
        lastName: 'Santos',
      });

      try {
        const res = await service.updateOperatorProfile(
          {
            id: 'superadmin_1',
            role: 'superadmin',
            barangayId: null,
            status: 'active',
          },
          'user_op_2',
          { firstName: 'Maria' },
        );

        expect(prismaService.user.findFirst).toHaveBeenCalledWith({
          where: { id: 'user_op_2', role: 'operator' },
          select: { id: true },
        });
        expect(res.fullName).toBe('Maria Santos');
      } finally {
        if (prevSecret !== undefined) {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('skips Clerk updateUser when only birthday is updated', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const updateUser = jest.fn();
      jest.mocked(createClerkClient).mockReturnValue({
        users: { updateUser },
      } as never);

      prismaService.user.findFirst.mockResolvedValue({ id: 'user_op_1' });
      prismaService.user.update.mockResolvedValue({
        id: 'user_op_1',
        role: 'operator',
        barangayId: 'brgy_176',
        firstName: 'Juan',
        lastName: 'Dela Cruz',
        birthday: new Date('1995-05-05'),
      });

      try {
        await service.updateOperatorProfile(
          {
            id: 'admin_1',
            role: 'admin',
            barangayId: 'brgy_176',
            status: 'active',
          },
          'user_op_1',
          { birthday: '1995-05-05' },
        );
        expect(updateUser).not.toHaveBeenCalled();
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });
  });

  describe('superadmin admin management', () => {
    it('updateAdmin updates Postgres and syncs firstName/lastName to Clerk', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const updateUser = jest.fn().mockResolvedValue({});
      jest.mocked(createClerkClient).mockReturnValue({
        users: { updateUser },
      } as never);

      prismaService.user.findFirst.mockResolvedValue({ id: 'user_admin_1' });
      prismaService.user.update.mockResolvedValue({
        id: 'user_admin_1',
        role: 'admin',
        firstName: 'Ana',
        lastName: 'Reyes',
        email: 'ana@example.com',
      });

      try {
        const res = await service.updateAdmin('user_admin_1', {
          firstName: 'Ana',
          lastName: 'Reyes',
        });

        expect(prismaService.user.findFirst).toHaveBeenCalledWith({
          where: { id: 'user_admin_1', role: 'admin' },
          select: { id: true },
        });
        expect(updateUser).toHaveBeenCalledWith('user_admin_1', {
          firstName: 'Ana',
          lastName: 'Reyes',
        });
        expect(res.fullName).toBe('Ana Reyes');
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('updateAdmin throws NotFoundException when admin does not exist', async () => {
      prismaService.user.findFirst.mockResolvedValue(null);

      await expect(
        service.updateAdmin('missing_admin', {
          firstName: 'Ana',
          lastName: 'Reyes',
        }),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('updateAdminStatus suspends admin, sets archivedAt, syncs Clerk, and revokes sessions', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const updateUserMetadata = jest.fn().mockResolvedValue({});
      const banUser = jest.fn().mockResolvedValue({});
      const getSessionList = jest.fn().mockResolvedValue({
        data: [{ id: 'sess_1' }, { id: 'sess_2' }],
      });
      const revokeSession = jest.fn().mockResolvedValue({});
      jest.mocked(createClerkClient).mockReturnValue({
        users: { updateUserMetadata, banUser },
        sessions: { getSessionList, revokeSession },
      } as never);

      prismaService.user.findFirst.mockResolvedValue({ id: 'user_admin_1' });
      prismaService.user.update.mockResolvedValue({
        id: 'user_admin_1',
        role: 'admin',
        status: 'suspended',
        archivedAt: new Date('2026-12-17T06:00:00.000Z'),
        firstName: 'Ana',
        lastName: 'Reyes',
      });

      try {
        const res = await service.updateAdminStatus(
          'user_admin_1',
          'suspended',
        );

        expect(prismaService.user.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'user_admin_1' },
            data: {
              status: 'suspended',
              archivedAt: expect.any(Date),
            },
          }),
        );
        expect(updateUserMetadata).toHaveBeenCalledWith('user_admin_1', {
          publicMetadata: { status: 'suspended' },
        });
        expect(banUser).toHaveBeenCalledWith('user_admin_1');
        expect(revokeSession).toHaveBeenCalledTimes(2);
        expect(telemetryGateway.disconnectUser).toHaveBeenCalledWith(
          'user_admin_1',
        );
        expect(res.status).toBe('suspended');
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('updateAdmin propagates Clerk error without updating Postgres', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const updateUser = jest
        .fn()
        .mockRejectedValue(new Error('Clerk unavailable'));
      jest.mocked(createClerkClient).mockReturnValue({
        users: { updateUser },
      } as never);
      prismaService.user.findFirst.mockResolvedValue({ id: 'user_admin_1' });

      try {
        await expect(
          service.updateAdmin('user_admin_1', {
            firstName: 'Ana',
            lastName: 'Reyes',
          }),
        ).rejects.toThrow('Clerk unavailable');
        expect(prismaService.user.update).not.toHaveBeenCalled();
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('updateAdminStatus propagates Clerk error before mutating Postgres', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const updateUserMetadata = jest
        .fn()
        .mockRejectedValue(new Error('Clerk metadata failed'));
      jest.mocked(createClerkClient).mockReturnValue({
        users: { updateUserMetadata },
      } as never);
      prismaService.user.findFirst.mockResolvedValue({ id: 'user_admin_1' });

      try {
        await expect(
          service.updateAdminStatus('user_admin_1', 'suspended'),
        ).rejects.toThrow('Clerk metadata failed');
        expect(prismaService.user.update).not.toHaveBeenCalled();
        expect(telemetryGateway.disconnectUser).not.toHaveBeenCalled();
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('updateAdminStatus restores admin and clears archivedAt', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      delete process.env.CLERK_SECRET_KEY;

      prismaService.user.findFirst.mockResolvedValue({ id: 'user_admin_1' });
      prismaService.user.update.mockResolvedValue({
        id: 'user_admin_1',
        role: 'admin',
        status: 'active',
        archivedAt: null,
        firstName: 'Ana',
        lastName: 'Reyes',
      });

      try {
        const res = await service.updateAdminStatus('user_admin_1', 'active');

        expect(prismaService.user.update).toHaveBeenCalledWith(
          expect.objectContaining({
            data: { status: 'active', archivedAt: null },
          }),
        );
        expect(res.archivedAt).toBeNull();
      } finally {
        if (prevSecret !== undefined) {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
      }
    });

    it('updateAdminStatus rejects pending admin with ConflictException', async () => {
      prismaService.user.findFirst.mockResolvedValue({
        id: 'user_admin_1',
        status: 'pending',
      });

      await expect(
        service.updateAdminStatus('user_admin_1', 'suspended'),
      ).rejects.toMatchObject({
        status: 409,
        message: expect.stringMatching(
          /password activation.*sole admin.*operators/i,
        ),
      });
      expect(prismaService.user.update).not.toHaveBeenCalled();
    });

    it('updateAdminStatus unbans admin in Clerk when restoring to active', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const updateUserMetadata = jest.fn().mockResolvedValue({});
      const unbanUser = jest.fn().mockResolvedValue({});
      jest.mocked(createClerkClient).mockReturnValue({
        users: { updateUserMetadata, unbanUser },
      } as never);
      prismaService.user.findFirst.mockResolvedValue({
        id: 'user_admin_1',
        status: 'suspended',
      });
      prismaService.user.update.mockResolvedValue({
        id: 'user_admin_1',
        role: 'admin',
        status: 'active',
        archivedAt: null,
        firstName: 'Ana',
        lastName: 'Reyes',
      });

      try {
        await service.updateAdminStatus('user_admin_1', 'active');

        expect(updateUserMetadata).toHaveBeenCalledWith('user_admin_1', {
          publicMetadata: { status: 'active' },
        });
        expect(unbanUser).toHaveBeenCalledWith('user_admin_1');
      } finally {
        if (prevSecret === undefined) delete process.env.CLERK_SECRET_KEY;
        else process.env.CLERK_SECRET_KEY = prevSecret;
      }
    });

    it('resetAdminPassword updates Clerk, sets status pending, and sends email', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      const prevResend = process.env.RESEND_API_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      delete process.env.RESEND_API_KEY;

      const updateUser = jest.fn().mockResolvedValue({});
      const updateUserMetadata = jest.fn().mockResolvedValue({});
      const getSessionList = jest.fn().mockResolvedValue({ data: [] });
      const revokeSession = jest.fn();
      jest.mocked(createClerkClient).mockReturnValue({
        users: { updateUser, updateUserMetadata },
        sessions: { getSessionList, revokeSession },
      } as never);

      prismaService.user.findFirst.mockResolvedValue({
        id: 'user_admin_1',
        email: 'ana@example.com',
        firstName: 'Ana',
        role: 'admin',
        barangay: { id: 'brgy_176', name: 'Barangay 176' },
      });
      prismaService.user.update.mockResolvedValue({
        id: 'user_admin_1',
        status: 'pending',
      });
      jest.spyOn(emailModule, 'buildAdminInviteEmail').mockReturnValue({
        subject: 'Invite',
        html: '<p>Invite</p>',
        text: 'Invite',
      });

      try {
        const res = await service.resetAdminPassword('user_admin_1');

        expect(updateUser).toHaveBeenCalledWith('user_admin_1', {
          password: expect.any(String),
        });
        expect(updateUserMetadata).toHaveBeenCalledWith('user_admin_1', {
          publicMetadata: { status: 'pending' },
        });
        expect(prismaService.user.update).toHaveBeenCalledWith({
          where: { id: 'user_admin_1' },
          data: { status: 'pending' },
        });
        expect(res).toEqual({
          emailSent: false,
          temporaryPassword: expect.any(String),
        });
      } finally {
        if (prevSecret === undefined) {
          delete process.env.CLERK_SECRET_KEY;
        } else {
          process.env.CLERK_SECRET_KEY = prevSecret;
        }
        if (prevResend !== undefined) {
          process.env.RESEND_API_KEY = prevResend;
        }
      }
    });

    it('resetAdminPassword throws NotFoundException when admin is missing', async () => {
      prismaService.user.findFirst.mockResolvedValue(null);

      await expect(
        service.resetAdminPassword('missing_admin'),
      ).rejects.toMatchObject({
        status: 404,
      });
    });

    it('resetAdminPassword rejects suspended admin with ConflictException', async () => {
      prismaService.user.findFirst.mockResolvedValue({
        id: 'user_admin_1',
        status: 'suspended',
        role: 'admin',
        barangay: { id: 'brgy_176', name: 'Barangay 176' },
      });

      await expect(
        service.resetAdminPassword('user_admin_1'),
      ).rejects.toMatchObject({
        status: 409,
      });
      expect(prismaService.user.update).not.toHaveBeenCalled();
    });

    it('updateAdminStatus paginates Clerk session revocation across multiple pages', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const updateUserMetadata = jest.fn().mockResolvedValue({});
      const page1 = Array.from({ length: 100 }, (_, i) => ({
        id: `sess_${i + 1}`,
      }));
      const page2 = [{ id: 'sess_101' }];
      const getSessionList = jest
        .fn()
        .mockResolvedValueOnce({ data: page1 })
        .mockResolvedValueOnce({ data: page2 });
      const revokeSession = jest.fn().mockResolvedValue({});
      jest.mocked(createClerkClient).mockReturnValue({
        users: { updateUserMetadata },
        sessions: { getSessionList, revokeSession },
      } as never);
      prismaService.user.findFirst.mockResolvedValue({ id: 'user_admin_1' });
      prismaService.user.update.mockResolvedValue({
        id: 'user_admin_1',
        role: 'admin',
        status: 'suspended',
        archivedAt: new Date(),
        barangay: null,
      });

      try {
        await service.updateAdminStatus('user_admin_1', 'suspended');

        expect(getSessionList).toHaveBeenCalledTimes(2);
        expect(getSessionList).toHaveBeenNthCalledWith(1, {
          userId: 'user_admin_1',
          status: 'active',
          limit: 100,
          offset: 0,
        });
        expect(getSessionList).toHaveBeenNthCalledWith(2, {
          userId: 'user_admin_1',
          status: 'active',
          limit: 100,
          offset: 100,
        });
        expect(revokeSession).toHaveBeenCalledTimes(101);
      } finally {
        if (prevSecret === undefined) delete process.env.CLERK_SECRET_KEY;
        else process.env.CLERK_SECRET_KEY = prevSecret;
      }
    });

    it('resetAdminPassword propagates Clerk session revocation error without setting pending', async () => {
      const prevSecret = process.env.CLERK_SECRET_KEY;
      process.env.CLERK_SECRET_KEY = 'sk_test_123';
      const updateUser = jest.fn().mockResolvedValue({});
      const updateUserMetadata = jest.fn().mockResolvedValue({});
      const getSessionList = jest
        .fn()
        .mockRejectedValue(new Error('Clerk session API unavailable'));
      const revokeSession = jest.fn();
      jest.mocked(createClerkClient).mockReturnValue({
        users: { updateUser, updateUserMetadata },
        sessions: { getSessionList, revokeSession },
      } as never);
      prismaService.user.findFirst.mockResolvedValue({
        id: 'user_admin_1',
        email: 'ana@example.com',
        status: 'active',
        role: 'admin',
        barangay: { id: 'brgy_176', name: 'Barangay 176' },
      });

      try {
        await expect(
          service.resetAdminPassword('user_admin_1'),
        ).rejects.toThrow('Clerk session API unavailable');
        expect(prismaService.user.update).not.toHaveBeenCalled();
      } finally {
        if (prevSecret === undefined) delete process.env.CLERK_SECRET_KEY;
        else process.env.CLERK_SECRET_KEY = prevSecret;
      }
    });

    it('changeAdminPassword throws ForbiddenException when suspended while activation is in flight', async () => {
      const getUser = jest.fn().mockResolvedValue({
        publicMetadata: {
          role: 'admin',
          barangayId: 'b1',
          status: 'pending',
        },
      });
      const updateUser = jest.fn().mockResolvedValue({});
      const getSession = jest.fn().mockResolvedValue({ status: 'active' });
      jest.mocked(createClerkClient).mockReturnValue({
        users: { getUser, updateUser },
        sessions: { getSession },
      } as never);
      prismaService.user.findUnique.mockResolvedValue({ status: 'pending' });
      prismaService.user.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.changeAdminPassword(
          {
            id: 'clerk_admin_1',
            role: 'admin',
            barangayId: 'b1',
            status: 'pending',
            sessionId: 'sess_active_1',
          },
          undefined,
          'NewStrongPass123!',
        ),
      ).rejects.toMatchObject({ status: 403 });
    });
  });
});
