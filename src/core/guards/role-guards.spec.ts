import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { SuperAdminGuard } from './superadmin.guard';
import { OperatorGuard } from './operator.guard';
import { resolveBarangayScope } from '../utils/barangay-scope';
import type { RequestUser } from '../types/auth.types';

const ctx = (user?: Partial<RequestUser>): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

describe('SuperAdminGuard & OperatorGuard & resolveBarangayScope', () => {
  it('SuperAdminGuard allows only superadmin', () => {
    const guard = new SuperAdminGuard();
    expect(guard.canActivate(ctx({ role: 'superadmin' }))).toBe(true);
    expect(() => guard.canActivate(ctx({ role: 'admin' }))).toThrow(
      ForbiddenException,
    );
    expect(() => guard.canActivate(ctx({ role: 'operator' }))).toThrow(
      ForbiddenException,
    );
  });

  it('OperatorGuard allows only operator', () => {
    const guard = new OperatorGuard();
    expect(guard.canActivate(ctx({ role: 'operator' }))).toBe(true);
    expect(() => guard.canActivate(ctx({ role: 'admin' }))).toThrow(
      ForbiddenException,
    );
    expect(() => guard.canActivate(ctx({ role: 'superadmin' }))).toThrow(
      ForbiddenException,
    );
  });

  it('resolveBarangayScope isolates admin/operator and allows global/filtered for superadmin', () => {
    const superadmin: RequestUser = {
      id: 's1',
      role: 'superadmin',
      barangayId: null,
      status: 'active',
    };
    const admin: RequestUser = {
      id: 'a1',
      role: 'admin',
      barangayId: 'b1',
      status: 'active',
    };
    const unassigned: RequestUser = {
      id: 'a2',
      role: 'admin',
      barangayId: null,
      status: 'active',
    };

    expect(resolveBarangayScope(superadmin)).toBeNull();
    expect(resolveBarangayScope(superadmin, 'b2')).toBe('b2');
    expect(resolveBarangayScope(admin, 'b2')).toBe('b1');
    expect(() => resolveBarangayScope(unassigned)).toThrow(ForbiddenException);
    expect(resolveBarangayScope(unassigned, undefined, false)).toBeNull();
  });
});
