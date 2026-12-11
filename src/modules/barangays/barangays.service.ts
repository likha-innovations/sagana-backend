import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { RequestUser } from '../../core/types/auth.types';
import { resolveUserBarangayScope } from '../../core/utils/barangay-scope';
import { createWithUniqueIdRetry, generateId } from '../../core/utils/ids';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  BARANGAY_CODE_MAX_ATTEMPTS,
  generateBarangayCode,
  isUniqueConstraintError,
  normalizeBarangayCode,
} from './barangay-code';

const superAdminBarangaySelect = {
  id: true,
  name: true,
  code: true,
  status: true,
  createdAt: true,
  _count: {
    select: {
      users: true,
      machines: true,
    },
  },
} as const;

function presentSuperAdminBarangay(barangay: {
  id: string;
  name: string;
  code: string | null;
  status: string;
  createdAt: Date;
  _count: { users: number; machines: number };
}) {
  return {
    id: barangay.id,
    name: barangay.name,
    code: barangay.code,
    status: barangay.status,
    createdAt: barangay.createdAt,
    userCount: barangay._count.users,
    machineCount: barangay._count.machines,
  };
}

@Injectable()
export class BarangaysService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    return await this.prisma.barangay.findMany({
      select: {
        id: true,
        name: true,
      },
      orderBy: {
        name: 'asc',
      },
    });
  }

  async create(input: { name: string; status?: 'active' | 'inactive' }) {
    const existing = await this.prisma.barangay.findFirst({
      where: { name: { equals: input.name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Barangay name already exists');
    }

    return createWithUniqueIdRetry(() =>
      this.prisma.barangay.create({
        data: {
          id: generateId('B-', 4),
          name: input.name,
          code: generateBarangayCode(),
          status: input.status ?? 'active',
        },
        select: {
          id: true,
          name: true,
          code: true,
          status: true,
          createdAt: true,
        },
      }),
    );
  }

  async listForSuperAdmin(status?: 'active' | 'inactive') {
    const barangays = await this.prisma.barangay.findMany({
      where: status ? { status } : {},
      select: superAdminBarangaySelect,
      orderBy: { createdAt: 'desc' },
    });
    return barangays.map(presentSuperAdminBarangay);
  }

  async findOneForSuperAdmin(id: string) {
    const barangay = await this.prisma.barangay.findUnique({
      where: { id },
      select: superAdminBarangaySelect,
    });
    if (!barangay) {
      throw new NotFoundException('Barangay not found');
    }
    return presentSuperAdminBarangay(barangay);
  }

  async update(
    id: string,
    input: { name?: string; status?: 'active' | 'inactive' },
  ) {
    const existing = await this.prisma.barangay.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Barangay not found');
    }

    if (input.name !== undefined) {
      const duplicate = await this.prisma.barangay.findFirst({
        where: {
          id: { not: id },
          name: { equals: input.name, mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException('Barangay name already exists');
      }
    }

    const updated = await this.prisma.barangay.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
      select: superAdminBarangaySelect,
    });

    return presentSuperAdminBarangay(updated);
  }

  async remove(id: string) {
    return this.prisma.$transaction(async (tx) => {
      const barangay = await tx.barangay.findUnique({
        where: { id },
        select: {
          id: true,
          _count: {
            select: {
              users: true,
              machines: true,
            },
          },
        },
      });
      if (!barangay) {
        throw new NotFoundException('Barangay not found');
      }
      if (barangay._count.users > 0 || barangay._count.machines > 0) {
        throw new ConflictException(
          'Cannot delete barangay with assigned users or machines',
        );
      }

      await tx.notification.deleteMany({ where: { barangayId: id } });
      await tx.barangay.delete({ where: { id } });

      return { id, deleted: true };
    });
  }

  async validateCode(input: unknown) {
    const code = normalizeBarangayCode(input);
    const barangay = await this.prisma.barangay.findFirst({
      where: { code, status: 'active' },
      select: { id: true, name: true },
    });
    if (!barangay) throw new BadRequestException('Invalid barangay code');
    return barangay;
  }

  private async adminBarangayId(
    userOrId: string | RequestUser,
    requestedBarangayId?: string,
  ) {
    const scope = await resolveUserBarangayScope(
      this.prisma,
      userOrId,
      requestedBarangayId,
      { requiredForUser: true },
    );
    if (!scope.barangayId) {
      throw new BadRequestException(
        'barangayId query parameter is required for superadmin',
      );
    }
    return scope.barangayId;
  }

  async getCode(userOrId: string | RequestUser, requestedBarangayId?: string) {
    const id = await this.adminBarangayId(userOrId, requestedBarangayId);
    return this.prisma.barangay.findUniqueOrThrow({
      where: { id },
      select: { code: true },
    });
  }

  async rotateCode(
    userOrId: string | RequestUser,
    requestedBarangayId?: string,
  ) {
    const id = await this.adminBarangayId(userOrId, requestedBarangayId);
    const barangay = await this.prisma.barangay.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!barangay) throw new NotFoundException('Barangay not found');

    for (let attempt = 0; attempt < BARANGAY_CODE_MAX_ATTEMPTS; attempt++) {
      const code = generateBarangayCode();
      try {
        const result = await this.prisma.barangay.updateMany({
          where: { id, OR: [{ code: null }, { code: { not: code } }] },
          data: { code },
        });
        if (result.count) return { barangayId: id, code };
      } catch (error: unknown) {
        if (!isUniqueConstraintError(error)) throw error;
      }
    }

    throw new InternalServerErrorException(
      'Failed to generate unique barangay code',
    );
  }
}
