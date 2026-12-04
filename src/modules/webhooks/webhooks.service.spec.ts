import {
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { verifyWebhook } from '@clerk/backend/webhooks';
import { LoggerService } from '../../core/logger/logger.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { UsersService } from '../users/users.service';
import { WebhooksService } from './webhooks.service';

jest.mock('@clerk/backend/webhooks', () => ({
  verifyWebhook: jest.fn(),
}));

describe('WebhooksService', () => {
  let service: WebhooksService;
  let prismaService: {
    user: {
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
        upsert: jest.fn(),
        updateMany: jest.fn(),
        deleteMany: jest.fn(),
      },
      barangay: {
        findUnique: jest.fn(),
      },
    };
    configService = {
      get: jest.fn().mockReturnValue('whsec_test_123'),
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
      where: { id: 'user_admin_1' },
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

  it('ignores stale user.updated events for deleted or missing admins', async () => {
    prismaService.user.updateMany.mockResolvedValue({ count: 0 });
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

    expect(result).toEqual({
      received: true,
      action: 'ignored',
      userId: 'user_deleted_admin',
    });
    expect(prismaService.user.upsert).not.toHaveBeenCalled();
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
