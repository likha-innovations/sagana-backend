import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { LoggerService } from '../../core/logger/logger.service';
import { TelemetryGateway } from '../telemetry/telemetry.gateway';
import { createClerkClient } from '@clerk/backend';
import { randomBytes } from 'node:crypto';
import { normalizeBarangayCode } from '../barangays/barangay-code';
import type { RequestUser } from '../../core/types/auth.types';
import { resolveUserBarangayScope } from '../../core/utils/barangay-scope';
import { buildAdminInviteEmail } from '../../core/email';
import {
  displaySettings,
  operatorSettings,
  type UpdateSettingsDto,
} from './dto/user-settings.dto';

function settingsFor(user: RequestUser) {
  if (user.status !== 'active')
    throw new ForbiddenException('Active account required');
  switch (user.role) {
    case 'operator':
      return operatorSettings;
    case 'admin':
    case 'superadmin':
      return displaySettings;
    default:
      throw new ForbiddenException('Unsupported account role');
  }
}

const barangayProfile = {
  select: { id: true, name: true, status: true, createdAt: true },
} as const;

function presentUser<
  T extends { firstName?: string | null; lastName?: string | null },
>(user: T) {
  const firstName = user.firstName ?? null;
  const lastName = user.lastName ?? null;
  const fullName = [firstName, lastName].filter(Boolean).join(' ') || null;
  return { ...user, firstName, lastName, fullName };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    @Optional() private readonly telemetryGateway?: TelemetryGateway,
  ) {}

  async getSettings(user: RequestUser) {
    const schema = settingsFor(user);
    const row = await this.prisma.userSettings.findUnique({
      where: { userId: user.id },
      select: { settings: true },
    });
    return schema.parse(row?.settings ?? {});
  }

  async updateSettings(user: RequestUser, patch: UpdateSettingsDto) {
    const schema = settingsFor(user);
    if (patch.notifications && user.role !== 'operator') {
      throw new ForbiddenException(
        'Notification preferences require operator access',
      );
    }
    // Merge inside the upsert so concurrent switches cannot overwrite each other.
    const [row] = await this.prisma.$queryRaw<{ settings: unknown }[]>`
      INSERT INTO user_settings (user_id, settings)
      VALUES (${user.id}, ${JSON.stringify(patch)}::jsonb)
      ON CONFLICT (user_id) DO UPDATE SET settings =
        user_settings.settings || EXCLUDED.settings ||
        CASE WHEN EXCLUDED.settings ? 'notifications' THEN
          jsonb_build_object('notifications',
            COALESCE(user_settings.settings -> 'notifications', '{}'::jsonb)
            || (EXCLUDED.settings -> 'notifications'))
        ELSE '{}'::jsonb END
      RETURNING settings
    `;
    return schema.parse(row.settings);
  }

  async getProfile(userId: string) {
    this.logger.log(`Fetching profile for user ${userId}`, UsersService.name);
    let user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { barangay: barangayProfile },
    });

    if (!user) {
      this.logger.log(
        `User ${userId} not found in database, syncing from Clerk...`,
        UsersService.name,
      );
      try {
        const clerk = createClerkClient({
          secretKey: process.env.CLERK_SECRET_KEY,
        });
        const clerkUser = await clerk.users.getUser(userId);
        const email = clerkUser.emailAddresses?.[0]?.emailAddress || '';
        const publicMetadata = clerkUser.publicMetadata || {};
        const unsafeMetadata = clerkUser.unsafeMetadata || {};

        const clerkFirst = clerkUser.firstName?.trim() || null;
        const clerkLast = clerkUser.lastName?.trim() || null;
        const fallbackParts =
          clerkFirst || clerkLast
            ? []
            : (
                clerkUser.fullName ||
                (unsafeMetadata.fullName as string | undefined) ||
                ''
              )
                .trim()
                .split(/\s+/)
                .filter(Boolean);
        const firstName = clerkFirst || fallbackParts[0] || null;
        const lastName = clerkLast || fallbackParts.slice(1).join(' ') || null;

        const birthdayRaw = (publicMetadata.birthday ||
          unsafeMetadata.birthday) as string | null;
        const birthday = birthdayRaw ? new Date(birthdayRaw) : null;

        const status =
          (typeof publicMetadata.status === 'string' &&
            publicMetadata.status) ||
          'active';

        const role =
          publicMetadata.role === 'superadmin' ||
          publicMetadata.role === 'admin'
            ? publicMetadata.role
            : 'operator';

        let barangayId: string | null = null;
        if (role === 'admin' && typeof publicMetadata.barangayId === 'string') {
          const candidate = publicMetadata.barangayId.trim();
          if (candidate) {
            const barangay = await this.prisma.barangay.findUnique({
              where: { id: candidate },
              select: { id: true },
            });
            if (barangay) {
              barangayId = barangay.id;
            }
          }
        }

        user = await this.prisma.user.upsert({
          where: { id: userId },
          update: {
            firstName,
            lastName,
            email,
            birthday,
            status,
            ...(role !== 'operator' ? { role } : {}),
            ...(role === 'superadmin'
              ? { barangayId: null }
              : barangayId
                ? { barangayId }
                : {}),
          },
          create: {
            id: userId,
            firstName,
            lastName,
            email,
            birthday,
            status,
            role,
            barangayId,
          },
          include: { barangay: barangayProfile },
        });
      } catch (err: unknown) {
        const clerkErr = err as {
          status?: number;
          errors?: Array<{ code?: string }>;
        };
        const isNotFound =
          clerkErr?.status === 404 ||
          clerkErr?.errors?.[0]?.code === 'resource_not_found';
        if (isNotFound) {
          this.logger.warn(
            `Clerk user ${userId} no longer exists during profile sync`,
            UsersService.name,
          );
          throw new UnauthorizedException('Account no longer exists');
        }
        this.logger.warn(
          `Failed to auto-sync user ${userId} from Clerk: ${String(err)}`,
          UsersService.name,
        );
        throw new NotFoundException('User profile not found');
      }
    }

    return presentUser(user);
  }

  async updateProfile(
    userId: string,
    data: {
      firstName?: string;
      lastName?: string;
      birthday?: string;
    },
  ) {
    this.logger.log(`Updating profile for user ${userId}`, UsersService.name);

    await this.getProfile(userId);

    return this.applyProfileUpdate(userId, data);
  }

  async updateOperatorProfile(
    userOrId: string | RequestUser,
    operatorId: string,
    data: {
      firstName?: string;
      lastName?: string;
      birthday?: string;
    },
  ) {
    const scope = await resolveUserBarangayScope(
      this.prisma,
      userOrId,
      undefined,
      { requiredForUser: true },
    );

    const operator = await this.prisma.user.findFirst({
      where: {
        id: operatorId,
        role: 'operator',
        ...(scope.isSuperAdmin
          ? {}
          : { barangayId: scope.barangayId as string }),
      },
      select: { id: true },
    });

    if (!operator) {
      throw new NotFoundException('Operator not found in your barangay');
    }

    this.logger.log(
      `Updating operator profile for user ${operatorId}`,
      UsersService.name,
    );

    return this.applyProfileUpdate(operatorId, data);
  }

  private async applyProfileUpdate(
    userId: string,
    data: {
      firstName?: string;
      lastName?: string;
      birthday?: string;
    },
  ) {
    const updateData: {
      firstName?: string;
      lastName?: string;
      birthday?: Date | null;
    } = {};

    if (data.firstName !== undefined) {
      updateData.firstName = data.firstName;
    }
    if (data.lastName !== undefined) {
      updateData.lastName = data.lastName;
    }
    if (data.birthday !== undefined) {
      updateData.birthday = data.birthday ? new Date(data.birthday) : null;
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: updateData,
      include: { barangay: barangayProfile },
    });

    if (
      (data.firstName !== undefined || data.lastName !== undefined) &&
      process.env.CLERK_SECRET_KEY &&
      !userId.startsWith('dev_')
    ) {
      try {
        const clerk = createClerkClient({
          secretKey: process.env.CLERK_SECRET_KEY,
        });
        await clerk.users.updateUser(userId, {
          ...(data.firstName !== undefined
            ? { firstName: data.firstName }
            : {}),
          ...(data.lastName !== undefined ? { lastName: data.lastName } : {}),
        });
      } catch (err) {
        this.logger.warn(
          `Failed to sync profile name to Clerk for ${userId}: ${err}`,
          UsersService.name,
        );
      }
    }

    return presentUser(updated);
  }

  async getOperators(
    userOrId: string | RequestUser,
    requestedBarangayId?: string,
  ) {
    const scope = await resolveUserBarangayScope(
      this.prisma,
      userOrId,
      requestedBarangayId,
      { requiredForUser: true },
    );
    const operators = await this.prisma.user.findMany({
      where: {
        role: 'operator',
        ...(scope.barangayId ? { barangayId: scope.barangayId } : {}),
      },
      include: { barangay: barangayProfile },
      orderBy: { createdAt: 'desc' },
    });
    return operators.map(presentUser);
  }

  async updateOperatorStatus(
    userOrId: string | RequestUser,
    operatorId: string,
    status: 'active' | 'suspended',
  ) {
    const scope = await resolveUserBarangayScope(
      this.prisma,
      userOrId,
      undefined,
      {
        requiredForUser: true,
      },
    );

    const operator = await this.prisma.user.findFirst({
      where: {
        id: operatorId,
        role: 'operator',
        ...(scope.isSuperAdmin
          ? {}
          : { barangayId: scope.barangayId as string }),
      },
    });

    if (!operator) {
      throw new NotFoundException('Operator not found in your barangay');
    }

    const updated = await this.prisma.user.update({
      where: { id: operatorId },
      data: { status },
      include: { barangay: barangayProfile },
    });
    return presentUser(updated);
  }

  async deleteOperator(userOrId: string | RequestUser, operatorId: string) {
    const scope = await resolveUserBarangayScope(
      this.prisma,
      userOrId,
      undefined,
      { requiredForUser: true },
    );

    const operator = await this.prisma.user.findFirst({
      where: {
        id: operatorId,
        role: 'operator',
        ...(scope.isSuperAdmin
          ? {}
          : { barangayId: scope.barangayId as string }),
      },
      select: { id: true, barangayId: true },
    });

    if (!operator) {
      throw new NotFoundException('Operator not found in your barangay');
    }

    await this.deleteClerkUserIfPresent(operatorId);

    await this.prisma.user.deleteMany({
      where: {
        id: operatorId,
        role: 'operator',
        ...(scope.isSuperAdmin
          ? {}
          : { barangayId: scope.barangayId as string }),
      },
    });

    return {
      id: operatorId,
      barangayId: operator.barangayId,
      deleted: true,
    };
  }

  async assignBarangay(userId: string, input: unknown) {
    const code = normalizeBarangayCode(input);
    await this.getProfile(userId);
    return this.prisma.$transaction(async (tx) => {
      const [barangay] = await tx.$queryRaw<{ id: string; name: string }[]>`
        SELECT barangay_id AS id, name FROM barangays
        WHERE code = ${code} AND status = 'active' FOR SHARE
      `;
      if (!barangay) throw new BadRequestException('Invalid barangay code');
      const updated = await tx.user.updateMany({
        where: { id: userId, barangayId: null },
        data: { barangayId: barangay.id },
      });
      if (!updated.count) {
        const current = await tx.user.findUnique({
          where: { id: userId },
          select: { barangayId: true },
        });
        if (current?.barangayId !== barangay.id)
          throw new ConflictException('Barangay already assigned');
      }
      return barangay;
    });
  }

  async createAdmin(input: {
    email: string;
    barangayId: string;
    password?: string;
    firstName?: string;
    lastName?: string;
  }) {
    const barangay = await this.prisma.barangay.findUnique({
      where: { id: input.barangayId },
      select: { id: true, name: true },
    });
    if (!barangay) {
      throw new NotFoundException('Barangay not found');
    }

    const temporaryPassword =
      input.password || `${randomBytes(9).toString('base64url')}!A1`;
    const clerk = createClerkClient({
      secretKey: process.env.CLERK_SECRET_KEY,
    });

    let clerkUserId: string;
    try {
      const created = await clerk.users.createUser({
        emailAddress: [input.email],
        password: temporaryPassword,
        ...(input.firstName ? { firstName: input.firstName } : {}),
        ...(input.lastName ? { lastName: input.lastName } : {}),
        publicMetadata: {
          role: 'admin',
          barangayId: barangay.id,
          status: 'pending',
        },
      });
      clerkUserId = created.id;
    } catch (err: unknown) {
      const clerkErr = err as {
        status?: number;
        errors?: Array<{ code?: string; message?: string }>;
      };
      const first = clerkErr?.errors?.[0];
      if (first?.code === 'form_identifier_exists') {
        throw new ConflictException('Email is already registered');
      }
      if (clerkErr?.status === 422 || first?.message) {
        throw new BadRequestException(
          first?.message || 'Invalid admin user payload',
        );
      }
      throw err;
    }

    let user;
    try {
      user = await this.prisma.user.upsert({
        where: { id: clerkUserId },
        update: {
          email: input.email,
          firstName: input.firstName ?? null,
          lastName: input.lastName ?? null,
          role: 'admin',
          barangayId: barangay.id,
          status: 'pending',
        },
        create: {
          id: clerkUserId,
          email: input.email,
          firstName: input.firstName ?? null,
          lastName: input.lastName ?? null,
          role: 'admin',
          barangayId: barangay.id,
          status: 'pending',
        },
        include: { barangay: barangayProfile },
      });
    } catch (err) {
      try {
        await clerk.users.deleteUser(clerkUserId);
      } catch (cleanupErr) {
        this.logger.warn(
          `Failed to roll back Clerk user ${clerkUserId} after DB error: ${cleanupErr}`,
          UsersService.name,
        );
      }
      throw err;
    }

    const emailSent = await this.sendAdminInviteEmail(
      input.email,
      temporaryPassword,
      barangay.name,
      input.firstName,
    );

    return { user: presentUser(user), temporaryPassword, emailSent };
  }

  async listAdmins() {
    const admins = await this.prisma.user.findMany({
      where: { role: 'admin' },
      include: { barangay: barangayProfile },
      orderBy: { createdAt: 'desc' },
    });
    return admins.map(presentUser);
  }

  async updateAdmin(
    adminId: string,
    data: { firstName: string; lastName: string },
  ) {
    const admin = await this.prisma.user.findFirst({
      where: { id: adminId, role: 'admin' },
      select: { id: true },
    });
    if (!admin) {
      throw new NotFoundException('Admin not found');
    }

    if (process.env.CLERK_SECRET_KEY && !adminId.startsWith('dev_')) {
      const clerk = createClerkClient({
        secretKey: process.env.CLERK_SECRET_KEY,
      });
      await clerk.users.updateUser(adminId, {
        firstName: data.firstName,
        lastName: data.lastName,
      });
    }

    const updated = await this.prisma.user.update({
      where: { id: adminId },
      data: {
        firstName: data.firstName,
        lastName: data.lastName,
      },
      include: { barangay: barangayProfile },
    });

    return presentUser(updated);
  }

  async updateAdminStatus(adminId: string, status: 'active' | 'suspended') {
    const admin = await this.prisma.user.findFirst({
      where: { id: adminId, role: 'admin' },
      select: { id: true, status: true },
    });
    if (!admin) {
      throw new NotFoundException('Admin not found');
    }
    if (admin.status === 'pending') {
      throw new ConflictException(
        'Cannot suspend or restore a pending admin. Wait for password activation to complete, or delete the account if it is an unused invite (deleting a barangay’s sole admin also deletes its operators).',
      );
    }

    const clerk =
      process.env.CLERK_SECRET_KEY && !adminId.startsWith('dev_')
        ? createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY })
        : null;

    if (clerk) {
      // ponytail: updateUserMetadata merges publicMetadata natively without a separate getUser call
      await clerk.users.updateUserMetadata(adminId, {
        publicMetadata: { status },
      });
      if (status === 'suspended' && clerk.users?.banUser) {
        await clerk.users.banUser(adminId);
      } else if (status === 'active' && clerk.users?.unbanUser) {
        await clerk.users.unbanUser(adminId);
      }
    }

    const updated = await this.prisma.user.update({
      where: { id: adminId },
      data: {
        status,
        archivedAt: status === 'suspended' ? new Date() : null,
      },
      include: { barangay: barangayProfile },
    });

    if (status === 'suspended') {
      if (clerk) {
        await this.revokeActiveClerkSessions(clerk, adminId);
      }
      this.telemetryGateway?.disconnectUser(adminId);
    }

    return presentUser(updated);
  }

  async resetAdminPassword(adminId: string) {
    const admin = await this.prisma.user.findFirst({
      where: { id: adminId, role: 'admin' },
      include: { barangay: barangayProfile },
    });
    if (!admin) {
      throw new NotFoundException('Admin not found');
    }
    if (admin.status === 'suspended') {
      throw new ConflictException(
        'Cannot reset password for a suspended admin. Restore the account first.',
      );
    }

    const temporaryPassword = `${randomBytes(9).toString('base64url')}!A1`;

    if (process.env.CLERK_SECRET_KEY && !adminId.startsWith('dev_')) {
      const clerk = createClerkClient({
        secretKey: process.env.CLERK_SECRET_KEY,
      });
      await clerk.users.updateUser(adminId, {
        password: temporaryPassword,
      });
      await clerk.users.updateUserMetadata(adminId, {
        publicMetadata: { status: 'pending' },
      });
      await this.revokeActiveClerkSessions(clerk, adminId, {
        throwOnError: true,
      });
    }

    await this.prisma.user.update({
      where: { id: adminId },
      data: { status: 'pending' },
    });

    const emailSent = await this.sendAdminInviteEmail(
      admin.email,
      temporaryPassword,
      admin.barangay?.name ?? 'your barangay',
      admin.firstName ?? undefined,
    );

    return {
      emailSent,
      temporaryPassword,
    };
  }

  private async revokeActiveClerkSessions(
    clerk: ReturnType<typeof createClerkClient>,
    userId: string,
    options?: { throwOnError?: boolean },
  ) {
    if (!clerk.sessions?.getSessionList || !clerk.sessions?.revokeSession) {
      return;
    }
    try {
      const limit = 100;
      let offset = 0;
      const sessionIds = new Set<string>();
      while (true) {
        const list = await clerk.sessions.getSessionList({
          userId,
          status: 'active',
          limit,
          offset,
        });
        const page = list?.data ?? [];
        for (const s of page) {
          sessionIds.add(s.id);
        }
        if (page.length < limit) break;
        offset += page.length;
      }
      await Promise.all(
        [...sessionIds].map((id) => clerk.sessions.revokeSession(id)),
      );
    } catch (err) {
      this.logger.warn(
        `Failed to revoke active Clerk sessions for ${userId}: ${err}`,
        UsersService.name,
      );
      if (options?.throwOnError) {
        throw err;
      }
    }
  }

  async deleteAdmin(adminId: string) {
    const result = await this.cascadeDeleteAdmin(adminId, true);

    if (!result.found) {
      throw new NotFoundException('Admin not found');
    }

    return {
      id: adminId,
      barangayId: result.barangayId,
      deleted: true,
      deletedOperatorIds: result.deletedOperatorIds,
    };
  }

  async handleClerkAdminDeleted(adminId: string) {
    const result = await this.cascadeDeleteAdmin(adminId, false);
    return {
      deleted: result.found,
      deletedOperatorIds: result.deletedOperatorIds,
    };
  }

  private async cascadeDeleteAdmin(
    adminId: string,
    deleteAdminInClerk: boolean,
  ): Promise<{
    found: boolean;
    barangayId: string | null;
    deletedOperatorIds: string[];
  }> {
    const plan = await this.prisma.$transaction(async (tx) => {
      const admin = await tx.user.findUnique({
        where: { id: adminId },
        select: { id: true, role: true, barangayId: true },
      });

      if (!admin || admin.role !== 'admin') {
        return {
          found: false,
          barangayId: null,
          operatorIdsToDelete: [] as string[],
        };
      }

      let lockedAdmin = admin;
      if (admin.barangayId) {
        await tx.$queryRaw`
          SELECT barangay_id FROM barangays
          WHERE barangay_id = ${admin.barangayId} FOR UPDATE
        `;
        const refetched = await tx.user.findUnique({
          where: { id: adminId },
          select: { id: true, role: true, barangayId: true },
        });
        if (!refetched || refetched.role !== 'admin') {
          return {
            found: false,
            barangayId: null,
            operatorIdsToDelete: [] as string[],
          };
        }
        lockedAdmin = refetched;
      }

      await tx.user.updateMany({
        where: { id: adminId, role: 'admin' },
        data: { status: 'deleting' },
      });

      let operatorIdsToDelete: string[] = [];
      if (lockedAdmin.barangayId) {
        const remainingAdmins = await tx.user.count({
          where: {
            role: 'admin',
            barangayId: lockedAdmin.barangayId,
            id: { not: adminId },
            status: { not: 'deleting' },
          },
        });
        const operators =
          remainingAdmins === 0
            ? await tx.user.findMany({
                where: {
                  role: 'operator',
                  barangayId: lockedAdmin.barangayId,
                },
                select: { id: true },
              })
            : await tx.user.findMany({
                where: {
                  role: 'operator',
                  barangayId: lockedAdmin.barangayId,
                  status: 'deleting',
                },
                select: { id: true },
              });
        operatorIdsToDelete = operators.map((op) => op.id);
      }

      return {
        found: true,
        barangayId: lockedAdmin.barangayId ?? null,
        operatorIdsToDelete,
      };
    });

    if (!plan.found) {
      return { found: false, barangayId: null, deletedOperatorIds: [] };
    }

    for (const operatorId of plan.operatorIdsToDelete) {
      await this.prisma.user.updateMany({
        where: { id: operatorId, role: 'operator' },
        data: { status: 'deleting' },
      });
      await this.deleteClerkUserIfPresent(operatorId);
      await this.prisma.user.deleteMany({
        where: { id: operatorId, role: 'operator' },
      });
      this.telemetryGateway?.disconnectUser(operatorId);
    }

    if (deleteAdminInClerk) {
      await this.deleteClerkUserIfPresent(adminId);
    }

    await this.prisma.user.deleteMany({
      where: { id: adminId, role: 'admin' },
    });
    this.telemetryGateway?.disconnectUser(adminId);

    return {
      found: true,
      barangayId: plan.barangayId,
      deletedOperatorIds: plan.operatorIdsToDelete,
    };
  }

  private async deleteClerkUserIfPresent(userId: string) {
    if (!process.env.CLERK_SECRET_KEY || userId.startsWith('dev_')) {
      return;
    }

    const clerk = createClerkClient({
      secretKey: process.env.CLERK_SECRET_KEY,
    });
    try {
      await clerk.users.deleteUser(userId);
    } catch (err: unknown) {
      const clerkErr = err as {
        status?: number;
        errors?: Array<{ code?: string }>;
      };
      const isNotFound =
        clerkErr?.status === 404 ||
        clerkErr?.errors?.[0]?.code === 'resource_not_found';
      if (!isNotFound) {
        throw err;
      }
      this.logger.warn(
        `Clerk user ${userId} already missing during deletion; cleaning up PostgreSQL row`,
        UsersService.name,
      );
    }
  }

  async changeAdminPassword(
    user: RequestUser | string,
    currentPassword: string | undefined,
    newPassword: string,
  ) {
    const userId = typeof user === 'string' ? user : user.id;
    if (typeof user !== 'string' && user.role !== 'admin') {
      throw new ForbiddenException('Admin access required');
    }
    const clerk = createClerkClient({
      secretKey: process.env.CLERK_SECRET_KEY,
    });

    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true },
    });
    const isPending = existing?.status === 'pending';

    if (!isPending && !currentPassword) {
      throw new BadRequestException('Current password is required');
    }

    if (isPending && !currentPassword && !userId.startsWith('dev_')) {
      const sessionId = typeof user === 'string' ? undefined : user.sessionId;
      if (!sessionId) {
        throw new UnauthorizedException(
          'Active session required to complete password reset',
        );
      }
      let sessionStatus: string | undefined;
      try {
        const session = await clerk.sessions.getSession(sessionId);
        sessionStatus = session?.status;
      } catch {
        throw new UnauthorizedException(
          'Session has been revoked; sign in with your temporary password',
        );
      }
      if (sessionStatus !== 'active') {
        throw new UnauthorizedException(
          'Session has been revoked; sign in with your temporary password',
        );
      }
    }

    let clerkUser: Awaited<ReturnType<typeof clerk.users.getUser>> | null =
      null;
    if (currentPassword) {
      try {
        await clerk.users.verifyPassword({ userId, password: currentPassword });
      } catch {
        // Recovery path: Clerk activation already succeeded on an earlier attempt, but local row is still pending
        if (isPending) {
          clerkUser = await clerk.users.getUser(userId);
          if (clerkUser.publicMetadata?.status === 'active') {
            try {
              await clerk.users.verifyPassword({
                userId,
                password: newPassword,
              });
              const activated = await this.prisma.user.updateMany({
                where: { id: userId, status: 'pending' },
                data: { status: 'active' },
              });
              if (activated.count !== 1) {
                throw new ForbiddenException(
                  'Account is no longer pending activation',
                );
              }
              const reconciled = await this.prisma.user.findUniqueOrThrow({
                where: { id: userId },
                include: { barangay: barangayProfile },
              });
              return presentUser(reconciled);
            } catch {
              // Fall through to incorrect password error
            }
          }
        }
        throw new BadRequestException('Current password is incorrect');
      }
    }

    try {
      clerkUser ??= await clerk.users.getUser(userId);
      await clerk.users.updateUser(userId, {
        password: newPassword,
        ...(isPending
          ? {
              publicMetadata: {
                ...(clerkUser.publicMetadata || {}),
                status: 'active',
              },
            }
          : {}),
      });
    } catch (err: unknown) {
      const clerkErr = err as {
        status?: number;
        errors?: Array<{ message?: string }>;
      };
      if (clerkErr?.status === 422 || clerkErr?.errors?.[0]?.message) {
        throw new BadRequestException(
          clerkErr.errors?.[0]?.message ||
            'Password does not meet requirements',
        );
      }
      throw err;
    }

    let updated;
    if (isPending) {
      const activated = await this.prisma.user.updateMany({
        where: { id: userId, status: 'pending' },
        data: { status: 'active' },
      });
      if (activated.count !== 1) {
        throw new ForbiddenException('Account is no longer pending activation');
      }
      updated = await this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        include: { barangay: barangayProfile },
      });
    } else {
      updated = await this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        include: { barangay: barangayProfile },
      });
    }
    return presentUser(updated);
  }

  private async sendAdminInviteEmail(
    to: string,
    temporaryPassword: string,
    barangayName: string,
    firstName?: string,
  ): Promise<boolean> {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      this.logger.warn(
        `RESEND_API_KEY not set; skipping invite email to ${to}`,
        UsersService.name,
      );
      return false;
    }

    const loginUrl = process.env.ADMIN_WEB_URL || 'http://localhost:3001';
    const from =
      process.env.EMAIL_FROM || 'Sagana <noreply@sagana.likhainnovations.tech>';

    try {
      const rendered = buildAdminInviteEmail({
        email: to,
        temporaryPassword,
        barangayName,
        loginUrl,
        firstName,
      });

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          ...(rendered.attachments.length > 0
            ? { attachments: rendered.attachments }
            : {}),
        }),
      });
      if (!res.ok) {
        const errorBody = await res.text().catch(() => '');
        this.logger.warn(
          `Failed to send admin invite email (${res.status}): ${errorBody}`,
          UsersService.name,
        );
        return false;
      }
      return true;
    } catch (err) {
      this.logger.warn(
        `Failed to send admin invite email: ${err}`,
        UsersService.name,
      );
      return false;
    }
  }
}
