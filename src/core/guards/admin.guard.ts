import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest<Request>().user;
    if (user?.role !== 'admin' && user?.role !== 'superadmin') {
      throw new ForbiddenException('Admin access required');
    }
    if (user.status === 'suspended') {
      throw new ForbiddenException('Account is suspended');
    }
    if (user.role === 'admin' && user.status === 'pending') {
      throw new ForbiddenException('Password change required');
    }
    return true;
  }
}
