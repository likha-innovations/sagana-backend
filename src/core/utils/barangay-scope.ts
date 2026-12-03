import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { RequestUser } from '../types/auth.types';

export interface BarangayScope {
  isSuperAdmin: boolean;
  barangayId: string | null;
}

/**
 * Resolves tenant scope: `superadmin` may inspect a requested barangay or all (`null`),
 * while `admin` and `operator` are strictly locked to their assigned `barangayId`.
 */
export function resolveBarangayScope(
  user: RequestUser,
  requestedBarangayId?: string,
  requiredForUser = true,
): string | null {
  if (user.role === 'superadmin') {
    return requestedBarangayId?.trim() || null;
  }
  if (!user.barangayId) {
    if (requiredForUser) {
      throw new ForbiddenException(
        user.role === 'admin'
          ? 'Admin barangay required'
          : 'Barangay assignment required',
      );
    }
    return null;
  }
  return user.barangayId;
}

/**
 * Resolves tenant scope from either a `RequestUser` or a `userId` string (for unit tests/callers).
 */
export async function resolveUserBarangayScope(
  prisma: PrismaService,
  userOrId: string | RequestUser,
  requestedBarangayId?: string,
  options?: { requiredForUser?: boolean; notFoundMessage?: string },
): Promise<BarangayScope> {
  const required = options?.requiredForUser ?? false;
  if (typeof userOrId !== 'string') {
    if (userOrId.status === 'unindexed' && options?.notFoundMessage) {
      throw new NotFoundException(options.notFoundMessage);
    }
    if (userOrId.role === 'superadmin') {
      return {
        isSuperAdmin: true,
        barangayId: requestedBarangayId?.trim() || null,
      };
    }
    return {
      isSuperAdmin: false,
      barangayId: resolveBarangayScope(userOrId, requestedBarangayId, required),
    };
  }

  const user = await prisma.user.findUnique({
    where: { id: userOrId },
    select: { role: true, barangayId: true },
  });
  if (!user) {
    if (options?.notFoundMessage) {
      throw new NotFoundException(options.notFoundMessage);
    }
    if (required) {
      throw new ForbiddenException('Admin barangay required');
    }
    return { isSuperAdmin: false, barangayId: null };
  }
  if (user.role === 'superadmin') {
    return {
      isSuperAdmin: true,
      barangayId: requestedBarangayId?.trim() || null,
    };
  }
  if (!user.barangayId && required) {
    throw new ForbiddenException('Admin barangay required');
  }
  return { isSuperAdmin: false, barangayId: user.barangayId ?? null };
}
