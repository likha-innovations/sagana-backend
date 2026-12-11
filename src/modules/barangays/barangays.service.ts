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
