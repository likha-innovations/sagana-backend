import { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { AuditInterceptor } from './audit.interceptor';
import { TransformResponseInterceptor } from './transform-response.interceptor';
import type { AuditMetadata } from '../decorators/audit.decorator';
import type { AuditLogsService } from '../../modules/audit-logs/audit-logs.service';

describe('AuditInterceptor', () => {
  let reflector: { getAllAndOverride: jest.Mock };
  let auditLogsService: { log: jest.Mock };
  let interceptor: AuditInterceptor;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() };
    auditLogsService = { log: jest.fn().mockResolvedValue(undefined) };
    interceptor = new AuditInterceptor(
      reflector as unknown as Reflector,
      auditLogsService as unknown as AuditLogsService,
    );
  });

  function createHttpContext(
    request: Record<string, unknown>,
  ): ExecutionContext {
    return {
      getType: () => 'http',
      getHandler: () => jest.fn(),
      getClass: () => jest.fn(),
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;
  }

  it('skips endpoints without @Audit() metadata', async () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    const context = createHttpContext({ user: { id: 'u1', role: 'admin' } });
    const next: CallHandler = { handle: () => of({ ok: true }) };

    await lastValueFrom(interceptor.intercept(context, next));

    expect(auditLogsService.log).not.toHaveBeenCalled();
  });

  it('logs decorated endpoints with actor, nested user.id, barangay, and sanitized details', async () => {
    const meta: AuditMetadata = {
      action: 'admin.create',
      entityType: 'user',
      description: 'Created barangay admin',
      includeBody: true,
    };
    reflector.getAllAndOverride.mockReturnValue(meta);

    const context = createHttpContext({
      user: {
        id: 'super_1',
        role: 'superadmin',
        barangayId: null,
        status: 'active',
      },
      params: {},
      query: {},
      body: {
        email: 'admin@example.com',
        barangayId: 'brgy_1',
        password: 'plain-password',
        apiToken: 'secret-token',
      },
    });
    const next: CallHandler = {
      handle: () =>
        of({
          user: { id: 'user_new_1', barangayId: 'brgy_1' },
          temporaryPassword: 'Temp123!',
          emailSent: true,
        }),
    };

    await lastValueFrom(interceptor.intercept(context, next));

    expect(auditLogsService.log).toHaveBeenCalledWith({
      actorId: 'super_1',
      actorRole: 'superadmin',
      barangayId: 'brgy_1',
      action: 'admin.create',
      entityType: 'user',
      entityId: 'user_new_1',
      description: 'Created barangay admin',
      details: {
        email: 'admin@example.com',
        barangayId: 'brgy_1',
      },
    });
  });

  it('unwraps TransformResponseInterceptor envelope in combined interceptor chain', async () => {
    const meta: AuditMetadata = {
      action: 'admin.create',
      entityType: 'user',
      description: 'Created barangay admin',
      includeBody: true,
    };
    reflector.getAllAndOverride.mockReturnValue(meta);

    const context = createHttpContext({
      user: {
        id: 'super_1',
        role: 'superadmin',
        barangayId: null,
        status: 'active',
      },
      params: {},
      query: {},
      body: {
        email: 'admin@example.com',
        barangayId: 'brgy_99',
      },
    });

    const transformInterceptor = new TransformResponseInterceptor();
    const wrappedNext: CallHandler = {
      handle: () =>
        transformInterceptor.intercept(context, {
          handle: () =>
            of({
              user: { id: 'user_wrapped_1' },
              barangayId: 'brgy_99',
            }),
        }),
    };

    await lastValueFrom(interceptor.intercept(context, wrappedNext));

    expect(auditLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: 'user_wrapped_1',
        barangayId: 'brgy_99',
      }),
    );
  });

  it('resolves barangayId from handler result for barangay actions and ignores arbitrary query.barangayId', async () => {
    const assignMeta: AuditMetadata = {
      action: 'operator.barangay_assign',
      entityType: 'barangay',
      description: 'Assigned operator to barangay',
    };
    reflector.getAllAndOverride.mockReturnValue(assignMeta);

    const assignCtx = createHttpContext({
      user: {
        id: 'op_1',
        role: 'operator',
        barangayId: null,
        status: 'active',
      },
      params: {},
      query: { barangayId: 'spoofed_brgy' },
      body: { code: 'ABC123' },
    });
    await lastValueFrom(
      interceptor.intercept(assignCtx, {
        handle: () => of({ id: 'brgy_176', name: 'Barangay 176' }),
      }),
    );

    expect(auditLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        barangayId: 'brgy_176',
        entityId: 'brgy_176',
        entityType: 'barangay',
      }),
    );

    const rotateMeta: AuditMetadata = {
      action: 'barangay.code_rotate',
      entityType: 'barangay',
      description: 'Rotated barangay registration code',
    };
    reflector.getAllAndOverride.mockReturnValue(rotateMeta);

    const rotateCtx = createHttpContext({
      user: {
        id: 'super_1',
        role: 'superadmin',
        barangayId: null,
        status: 'active',
      },
      params: {},
      query: { barangayId: 'spoofed_brgy' },
      body: {},
    });
    await lastValueFrom(
      interceptor.intercept(rotateCtx, {
        handle: () => of({ barangayId: 'brgy_200', code: 'NEW999' }),
      }),
    );

    expect(auditLogsService.log).toHaveBeenLastCalledWith(
      expect.objectContaining({
        barangayId: 'brgy_200',
        entityId: 'brgy_200',
      }),
    );
  });

  it('prefers data.machineId over deviceId param for machine commands', async () => {
    const meta: AuditMetadata = {
      action: 'machine.command',
      entityType: 'machine',
      entityIdParam: 'deviceId',
      description: 'Sent command to machine',
      includeBody: true,
    };
    reflector.getAllAndOverride.mockReturnValue(meta);

    const context = createHttpContext({
      user: {
        id: 'op_1',
        role: 'operator',
        barangayId: 'brgy_1',
        status: 'active',
      },
      params: { deviceId: 'AA:BB:CC:DD:EE:FF' },
      query: {},
      body: { action: 'restart' },
    });
    await lastValueFrom(
      interceptor.intercept(context, {
        handle: () =>
          of({
            success: true,
            machineId: 'M7K9P2X',
            macAddress: 'AA:BB:CC:DD:EE:FF',
          }),
      }),
    );

    expect(auditLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: 'M7K9P2X',
        barangayId: 'brgy_1',
      }),
    );
  });

  it('omits details when includeBody is false', async () => {
    const meta: AuditMetadata = {
      action: 'admin.change_password',
      entityType: 'user',
      description: 'Changed admin password',
      includeBody: false,
    };
    reflector.getAllAndOverride.mockReturnValue(meta);

    const context = createHttpContext({
      user: {
        id: 'admin_1',
        role: 'admin',
        barangayId: 'brgy_1',
        status: 'active',
      },
      params: { id: 'admin_1' },
      query: {},
      body: {
        currentPassword: 'old',
        newPassword: 'new',
      },
    });
    const next: CallHandler = { handle: () => of({ id: 'admin_1' }) };

    await lastValueFrom(interceptor.intercept(context, next));

    expect(auditLogsService.log).toHaveBeenCalledWith({
      actorId: 'admin_1',
      actorRole: 'admin',
      barangayId: 'brgy_1',
      action: 'admin.change_password',
      entityType: 'user',
      entityId: 'admin_1',
      description: 'Changed admin password',
    });
  });
});
