import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { LoggerService } from '../../core/logger/logger.service';
import { createClerkClient } from '@clerk/backend';
import { normalizeBarangayCode } from '../barangays/barangay-code';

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
  ) {}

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
      } catch (err) {
        this.logger.warn(
          `Failed to auto-sync user ${userId} from Clerk: ${err}`,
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

  async getOperators(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { barangayId: true },
    });
    if (!user?.barangayId)
      throw new ForbiddenException('Admin barangay required');
    const operators = await this.prisma.user.findMany({
      where: { role: 'operator', barangayId: user.barangayId },
      include: { barangay: barangayProfile },
      orderBy: { createdAt: 'desc' },
    });
    return operators.map(presentUser);
  }

  async updateOperatorStatus(
    userId: string,
    operatorId: string,
    status: 'active' | 'suspended',
  ) {
    const admin = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { barangayId: true },
    });
    if (!admin?.barangayId) {
      throw new ForbiddenException('Admin barangay required');
    }

    const operator = await this.prisma.user.findFirst({
      where: {
        id: operatorId,
        role: 'operator',
        barangayId: admin.barangayId,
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
}
