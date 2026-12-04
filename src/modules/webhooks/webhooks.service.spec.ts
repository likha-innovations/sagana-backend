import {
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { createClerkClient } from '@clerk/backend';
import { verifyWebhook } from '@clerk/backend/webhooks';
import { LoggerService } from '../../core/logger/logger.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { UsersService } from '../users/users.service';
import { WebhooksService } from './webhooks.service';

jest.mock('@clerk/backend', () => ({
  createClerkClient: jest.fn(),
}));

jest.mock('@clerk/backend/webhooks', () => ({
  verifyWebhook: jest.fn(),
}));

describe('WebhooksService', () => {
  let service: WebhooksService;
  let prismaService: {
    user: {
      findUnique: jest.Mock;
      upsert: jest.Mock;
      updateMany: jest.Mock;
      deleteMany: jest.Mock;
    };
    barangay: {
      findUnique: jest.Mock;
    };
  };
  let configService: {
    get: jest.Mock;
  };
  let usersService: {
    handleClerkAdminDeleted: jest.Mock;
  };

  beforeEach(async () => {
    prismaService = {
      user: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
        updateMany: jest.fn(),
        deleteMany: jest.fn(),
      },
      barangay: {
        findUnique: jest.fn(),
      },
    };
    configService = {
      get: jest.fn((key: string) =>
        key === 'CLERK_WEBHOOK_SIGNING_SECRET' ? 'whsec_test_123' : undefined,
      ),
    };
    usersService = {
      handleClerkAdminDeleted: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WebhooksService,
        { provide: PrismaService, useValue: prismaService },
        {
          provide: LoggerService,
          useValue: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
        },
        { provide: ConfigService, useValue: configService },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();

    service = module.get<WebhooksService>(WebhooksService);
    jest.mocked(verifyWebhook).mockReset();
  });

  it('throws InternalServerErrorException when signing secret is missing', async () => {
    configService.get.mockReturnValue(undefined);
    const prev = process.env.CLERK_WEBHOOK_SIGNING_SECRET;
    delete process.env.CLERK_WEBHOOK_SIGNING_SECRET;

    try {
      await expect(
        service.handleClerkWebhook(Buffer.from('{}'), {}),
      ).rejects.toThrow(InternalServerErrorException);
    } finally {
      if (prev !== undefined) {
        process.env.CLERK_WEBHOOK_SIGNING_SECRET = prev;
      }
    }
  });

  it('throws BadRequestException when rawBody is missing', async () => {
    await expect(service.handleClerkWebhook(undefined, {})).rejects.toThrow(
      BadRequestException,
    );
  });

  it('throws BadRequestException when verifyWebhook fails', async () => {
    jest.mocked(verifyWebhook).mockRejectedValue(new Error('Invalid sig'));

    await expect(
      service.handleClerkWebhook(Buffer.from('{"type":"user.created"}'), {
        'svix-id': 'msg_1',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('upserts admin user on user.created and user.updated', async () => {
    prismaService.barangay.findUnique.mockResolvedValue({ id: 'brgy_176' });
    prismaService.user.upsert.mockResolvedValue({ id: 'user_admin_1' });

    jest.mocked(verifyWebhook).mockResolvedValue({
      type: 'user.created',
      data: {
        id: 'user_admin_1',
        first_name: 'Ana',
        last_name: 'Reyes',
        primary_email_address_id: 'email_1',
        email_addresses: [
          { id: 'email_1', email_address: 'ana@barangay.gov.ph' },
        ],
        public_metadata: {
          role: 'admin',
          barangayId: 'brgy_176',
          status: 'pending',
        },
      },
    } as never);

    const createdResult = await service.handleClerkWebhook(
      Buffer.from('{"type":"user.created"}'),
      { 'svix-id': 'msg_1' },
    );

    expect(createdResult).toEqual({
      received: true,
      action: 'synced',
      userId: 'user_admin_1',
    });
    expect(prismaService.user.upsert).toHaveBeenCalledWith({
      where: { id: 'user_admin_1' },
      update: {
        firstName: 'Ana',
        lastName: 'Reyes',
        email: 'ana@barangay.gov.ph',
        role: 'admin',
        barangayId: 'brgy_176',
        status: 'pending',
      },
      create: {
        id: 'user_admin_1',
        firstName: 'Ana',
        lastName: 'Reyes',
        email: 'ana@barangay.gov.ph',
        role: 'admin',
        barangayId: 'brgy_176',
        status: 'pending',
      },
    });

    prismaService.user.updateMany.mockResolvedValue({ count: 1 });
    jest.mocked(verifyWebhook).mockResolvedValue({
      type: 'user.updated',
      data: {
        id: 'user_admin_1',
        first_name: 'Ana',
        last_name: 'Santos',
        primary_email_address_id: 'email_1',
        email_addresses: [
          { id: 'email_1', email_address: 'ana@barangay.gov.ph' },
        ],
        public_metadata: {
          role: 'admin',
          barangayId: 'brgy_176',
          status: 'active',
        },
      },
    } as never);

    const updatedResult = await service.handleClerkWebhook(
      Buffer.from('{"type":"user.updated"}'),
      { 'svix-id': 'msg_2' },
    );

    expect(prismaService.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user_admin_1', status: { not: 'deleting' } },
      data: {
        firstName: 'Ana',
        lastName: 'Santos',
        email: 'ana@barangay.gov.ph',
        role: 'admin',
        barangayId: 'brgy_176',
        status: 'active',
      },
    });
    expect(updatedResult).toEqual({
      received: true,
      action: 'synced',
      userId: 'user_admin_1',
    });
  });

  it('ignores stale user.updated events when admin is deleting or missing in Clerk', async () => {
    prismaService.user.updateMany.mockResolvedValue({ count: 0 });
    prismaService.user.findUnique.mockResolvedValue({ status: 'deleting' });
    jest.mocked(verifyWebhook).mockResolvedValue({
      type: 'user.updated',
      data: {
        id: 'user_deleting_admin',
        first_name: 'Deleting',
        last_name: 'Admin',
        primary_email_address_id: 'email_1',
        email_addresses: [
          { id: 'email_1', email_address: 'deleting@barangay.gov.ph' },
        ],
        public_metadata: { role: 'admin' },
      },
    } as never);

    const deletingRes = await service.handleClerkWebhook(
      Buffer.from('{"type":"user.updated"}'),
      { 'svix-id': 'msg_deleting' },
    );
    expect(deletingRes).toEqual({
      received: true,
      action: 'ignored',
      userId: 'user_deleting_admin',
    });
    expect(createClerkClient).not.toHaveBeenCalled();

    configService.get.mockImplementation((key: string) =>
      key === 'CLERK_WEBHOOK_SIGNING_SECRET'
        ? 'whsec_test_123'
        : key === 'CLERK_SECRET_KEY'
          ? 'sk_test_123'
          : undefined,
    );
    prismaService.user.findUnique.mockResolvedValue(null);
    const getUser = jest.fn().mockRejectedValue({ status: 404 });
    jest.mocked(createClerkClient).mockReturnValue({
      users: { getUser },
    } as never);

    jest.mocked(verifyWebhook).mockResolvedValue({
      type: 'user.updated',
      data: {
        id: 'user_deleted_admin',
        first_name: 'Deleted',
        last_name: 'Admin',
        primary_email_address_id: 'email_1',
        email_addresses: [
          { id: 'email_1', email_address: 'deleted@barangay.gov.ph' },
        ],
        public_metadata: {
          role: 'admin',
        },
      },
    } as never);

    const result = await service.handleClerkWebhook(
      Buffer.from('{"type":"user.updated"}'),
      { 'svix-id': 'msg_stale' },
    );

    expect(getUser).toHaveBeenCalledWith('user_deleted_admin');
    expect(result).toEqual({
      received: true,
      action: 'ignored',
      userId: 'user_deleted_admin',
    });
    expect(prismaService.user.upsert).not.toHaveBeenCalled();
  });

  it('ignores user.updated when Clerk user is no longer an admin', async () => {
    configService.get.mockImplementation((key: string) =>
      key === 'CLERK_WEBHOOK_SIGNING_SECRET'
        ? 'whsec_test_123'
        : key === 'CLERK_SECRET_KEY'
          ? 'sk_test_123'
          : undefined,
    );
    prismaService.user.updateMany.mockResolvedValue({ count: 0 });
    prismaService.user.findUnique.mockResolvedValue(null);
    jest.mocked(createClerkClient).mockReturnValue({
      users: {
        getUser: jest.fn().mockResolvedValue({
          id: 'user_demoted',
          publicMetadata: { role: 'operator' },
          emailAddresses: [],
        }),
      },
    } as never);
    jest.mocked(verifyWebhook).mockResolvedValue({
      type: 'user.updated',
      data: {
        id: 'user_demoted',
        public_metadata: { role: 'admin' },
        email_addresses: [],
      },
    } as never);

    const result = await service.handleClerkWebhook(
      Buffer.from('{"type":"user.updated"}'),
      { 'svix-id': 'msg_demoted' },
    );

    expect(result).toEqual({
      received: true,
      action: 'ignored',
      userId: 'user_demoted',
    });
    expect(prismaService.user.upsert).not.toHaveBeenCalled();
  });

  it('syncs missing admin on user.updated when Clerk confirms live admin state', async () => {
    configService.get.mockImplementation((key: string) =>
      key === 'CLERK_WEBHOOK_SIGNING_SECRET'
        ? 'whsec_test_123'
        : key === 'CLERK_SECRET_KEY'
          ? 'sk_test_123'
          : undefined,
    );
    prismaService.user.updateMany.mockResolvedValue({ count: 0 });
    prismaService.user.findUnique.mockResolvedValue(null);
    prismaService.barangay.findUnique.mockResolvedValue({ id: 'brgy_176' });
    prismaService.user.upsert.mockResolvedValue({ id: 'user_promoted_admin' });
    jest.mocked(createClerkClient).mockReturnValue({
      users: {
        getUser: jest.fn().mockResolvedValue({
          id: 'user_promoted_admin',
          firstName: 'Liza',
          lastName: 'Cruz',
          primaryEmailAddressId: 'email_1',
          emailAddresses: [
            { id: 'email_1', emailAddress: 'liza@barangay.gov.ph' },
          ],
          publicMetadata: {
            role: 'admin',
            barangayId: 'brgy_176',
            status: 'active',
          },
        }),
      },
    } as never);
    jest.mocked(verifyWebhook).mockResolvedValue({
      type: 'user.updated',
      data: {
        id: 'user_promoted_admin',
        first_name: 'Liza',
        last_name: 'Cruz',
        primary_email_address_id: 'email_1',
        email_addresses: [
          { id: 'email_1', email_address: 'liza@barangay.gov.ph' },
        ],
        public_metadata: { role: 'admin', barangayId: 'brgy_176' },
      },
    } as never);

    const result = await service.handleClerkWebhook(
      Buffer.from('{"type":"user.updated"}'),
      { 'svix-id': 'msg_promoted' },
    );

    expect(result).toEqual({
      received: true,
      action: 'synced',
      userId: 'user_promoted_admin',
    });
    expect(prismaService.user.upsert).toHaveBeenCalledWith({
      where: { id: 'user_promoted_admin' },
      update: {
        firstName: 'Liza',
        lastName: 'Cruz',
        email: 'liza@barangay.gov.ph',
        role: 'admin',
        barangayId: 'brgy_176',
        status: 'active',
      },
      create: {
        id: 'user_promoted_admin',
        firstName: 'Liza',
        lastName: 'Cruz',
        email: 'liza@barangay.gov.ph',
        role: 'admin',
        barangayId: 'brgy_176',
        status: 'active',
      },
    });
  });

  it('ignores non-admin users on user.created and user.updated', async () => {
    jest.mocked(verifyWebhook).mockResolvedValue({
      type: 'user.created',
      data: {
        id: 'user_op_1',
        email_addresses: [{ id: 'e1', email_address: 'op@example.com' }],
        public_metadata: { role: 'operator' },
      },
    } as never);

    const result = await service.handleClerkWebhook(
      Buffer.from('{"type":"user.created"}'),
      { 'svix-id': 'msg_3' },
    );

    expect(result).toEqual({ received: true, action: 'ignored' });
    expect(prismaService.user.upsert).not.toHaveBeenCalled();
  });

  it('delegates user.deleted to handleClerkAdminDeleted and returns cascaded operator IDs', async () => {
    jest.mocked(verifyWebhook).mockResolvedValue({
      type: 'user.deleted',
      data: { id: 'user_admin_1', deleted: true },
    } as never);

    usersService.handleClerkAdminDeleted.mockResolvedValue({
      deleted: true,
      deletedOperatorIds: ['user_op_1'],
    });
    const deleted = await service.handleClerkWebhook(
      Buffer.from('{"type":"user.deleted"}'),
      { 'svix-id': 'msg_4' },
    );
    expect(usersService.handleClerkAdminDeleted).toHaveBeenCalledWith(
      'user_admin_1',
    );
    expect(deleted).toEqual({
      received: true,
      action: 'deleted',
      userId: 'user_admin_1',
      deletedOperatorIds: ['user_op_1'],
    });

    usersService.handleClerkAdminDeleted.mockResolvedValue({
      deleted: false,
      deletedOperatorIds: [],
    });
    const ignored = await service.handleClerkWebhook(
      Buffer.from('{"type":"user.deleted"}'),
      { 'svix-id': 'msg_5' },
    );
    expect(ignored).toEqual({
      received: true,
      action: 'ignored',
      userId: 'user_admin_1',
    });
  });
});
