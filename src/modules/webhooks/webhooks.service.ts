import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClerkClient } from '@clerk/backend';
import { verifyWebhook } from '@clerk/backend/webhooks';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { LoggerService } from '../../core/logger/logger.service';
import { UsersService } from '../users/users.service';

export interface ClerkWebhookResult {
  received: true;
  action: 'synced' | 'deleted' | 'ignored';
  userId?: string;
  deletedOperatorIds?: string[];
}

@Injectable()
export class WebhooksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
  ) {}

  async handleClerkWebhook(
    rawBody: Buffer | undefined,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<ClerkWebhookResult> {
    const signingSecret =
      this.configService.get<string>('CLERK_WEBHOOK_SIGNING_SECRET') ??
      process.env.CLERK_WEBHOOK_SIGNING_SECRET;

    if (!signingSecret) {
      throw new InternalServerErrorException(
        'CLERK_WEBHOOK_SIGNING_SECRET is not configured',
      );
    }

    if (!rawBody || rawBody.length === 0) {
      throw new BadRequestException('Missing raw request body');
    }

    const webHeaders = new Headers();
    for (const [key, value] of Object.entries(headers)) {
      if (typeof value === 'string') {
        webHeaders.set(key, value);
      } else if (Array.isArray(value)) {
        webHeaders.set(key, value.join(', '));
      }
    }

    const webRequest = new Request('http://localhost/webhooks/clerk', {
      method: 'POST',
      headers: webHeaders,
      body: new Uint8Array(rawBody),
    });

    let evt: Awaited<ReturnType<typeof verifyWebhook>>;
    try {
      evt = await verifyWebhook(webRequest, { signingSecret });
    } catch (err) {
      this.logger.warn(
        `Clerk webhook verification failed: ${err}`,
        WebhooksService.name,
      );
      throw new BadRequestException('Invalid webhook signature');
    }

    if (evt.type === 'user.created' || evt.type === 'user.updated') {
      const publicMetadata = (evt.data.public_metadata ?? {}) as Record<
        string,
        unknown
      >;

      if (publicMetadata.role !== 'admin') {
        return { received: true, action: 'ignored' };
      }

      const primaryEmail = evt.data.email_addresses?.find(
        (entry) => entry.id === evt.data.primary_email_address_id,
      )?.email_address;
      const email =
        primaryEmail ?? evt.data.email_addresses?.[0]?.email_address ?? '';

      const firstName = evt.data.first_name?.trim() || null;
      const lastName = evt.data.last_name?.trim() || null;

      let barangayId: string | null = null;
      if (
        typeof publicMetadata.barangayId === 'string' &&
        publicMetadata.barangayId.trim()
      ) {
        const barangay = await this.prisma.barangay.findUnique({
          where: { id: publicMetadata.barangayId.trim() },
          select: { id: true },
        });
        if (barangay) {
          barangayId = barangay.id;
        }
      }

      const status =
        typeof publicMetadata.status === 'string' &&
        publicMetadata.status.trim()
          ? publicMetadata.status.trim()
          : undefined;

      const adminData = {
        firstName,
        lastName,
        ...(email ? { email } : {}),
        role: 'admin' as const,
        ...(barangayId ? { barangayId } : {}),
        ...(status ? { status } : {}),
      };

      if (evt.type === 'user.updated') {
        const updated = await this.prisma.user.updateMany({
          where: { id: evt.data.id, status: { not: 'deleting' } },
          data: adminData,
        });

        if (updated.count === 0) {
          const existing = await this.prisma.user.findUnique({
            where: { id: evt.data.id },
            select: { status: true },
          });
          if (existing?.status === 'deleting') {
            return { received: true, action: 'ignored', userId: evt.data.id };
          }

          const secretKey =
            this.configService.get<string>('CLERK_SECRET_KEY') ??
            process.env.CLERK_SECRET_KEY;
          if (!secretKey) {
            return { received: true, action: 'ignored', userId: evt.data.id };
          }

          let clerkUser: Awaited<
            ReturnType<ReturnType<typeof createClerkClient>['users']['getUser']>
          >;
          try {
            clerkUser = await createClerkClient({ secretKey }).users.getUser(
              evt.data.id,
            );
          } catch (err: unknown) {
            const clerkErr = err as {
              status?: number;
              errors?: Array<{ code?: string }>;
            };
            const isNotFound =
              clerkErr?.status === 404 ||
              clerkErr?.errors?.[0]?.code === 'resource_not_found';
            if (isNotFound) {
              return { received: true, action: 'ignored', userId: evt.data.id };
            }
            throw err;
          }

          const livePublicMetadata = (clerkUser.publicMetadata ?? {}) as Record<
            string,
            unknown
          >;
          if (livePublicMetadata.role !== 'admin') {
            return { received: true, action: 'ignored', userId: evt.data.id };
          }

          const livePrimaryEmail = clerkUser.emailAddresses?.find(
            (entry) => entry.id === clerkUser.primaryEmailAddressId,
          )?.emailAddress;
          const liveEmail =
            livePrimaryEmail ??
            clerkUser.emailAddresses?.[0]?.emailAddress ??
            '';
          const liveFirstName = clerkUser.firstName?.trim() || null;
          const liveLastName = clerkUser.lastName?.trim() || null;

          let liveBarangayId: string | null = null;
          if (
            typeof livePublicMetadata.barangayId === 'string' &&
            livePublicMetadata.barangayId.trim()
          ) {
            const barangay = await this.prisma.barangay.findUnique({
              where: { id: livePublicMetadata.barangayId.trim() },
              select: { id: true },
            });
            if (barangay) {
              liveBarangayId = barangay.id;
            }
          }

          const liveStatus =
            typeof livePublicMetadata.status === 'string' &&
            livePublicMetadata.status.trim()
              ? livePublicMetadata.status.trim()
              : undefined;

          const liveAdminData = {
            firstName: liveFirstName,
            lastName: liveLastName,
            ...(liveEmail ? { email: liveEmail } : {}),
            role: 'admin' as const,
            ...(liveBarangayId ? { barangayId: liveBarangayId } : {}),
            ...(liveStatus ? { status: liveStatus } : {}),
          };

          await this.prisma.user.upsert({
            where: { id: evt.data.id },
            update: liveAdminData,
            create: {
              id: evt.data.id,
              firstName: liveFirstName,
              lastName: liveLastName,
              email: liveEmail,
              role: 'admin',
              barangayId: liveBarangayId,
              status: liveStatus ?? 'active',
            },
          });
        }
      } else {
        await this.prisma.user.upsert({
          where: { id: evt.data.id },
          update: adminData,
          create: {
            id: evt.data.id,
            firstName,
            lastName,
            email,
            role: 'admin',
            barangayId,
            status: status ?? 'active',
          },
        });
      }

      this.logger.log(
        `Synced admin user ${evt.data.id} via ${evt.type}`,
        WebhooksService.name,
      );
      return { received: true, action: 'synced', userId: evt.data.id };
    }

    if (evt.type === 'user.deleted') {
      const id = evt.data.id;
      if (!id) {
        return { received: true, action: 'ignored' };
      }

      const result = await this.usersService.handleClerkAdminDeleted(id);

      if (result.deleted) {
        this.logger.log(
          `Hard-deleted admin user ${id} via user.deleted (cascaded ${result.deletedOperatorIds.length} operators)`,
          WebhooksService.name,
        );
      }

      return {
        received: true,
        action: result.deleted ? 'deleted' : 'ignored',
        userId: id,
        ...(result.deletedOperatorIds.length > 0
          ? { deletedOperatorIds: result.deletedOperatorIds }
          : {}),
      };
    }

    return { received: true, action: 'ignored' };
  }
}
