import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';
import {
  AUDIT_METADATA_KEY,
  type AuditMetadata,
} from '../decorators/audit.decorator';
import { AuditLogsService } from '../../modules/audit-logs/audit-logs.service';

const SENSITIVE_KEY_PATTERN = /password|token|secret|authorization|cookie/i;

const asRecord = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;

const asString = (v: unknown): string | null =>
  typeof v === 'string' && v.trim().length > 0 ? v : null;

function sanitizeDetails(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeDetails);
  const rec = asRecord(value);
  if (!rec) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (!SENSITIVE_KEY_PATTERN.test(k) && v !== undefined) {
      out[k] = sanitizeDetails(v);
    }
  }
  return out;
}

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const meta = this.reflector.getAllAndOverride<AuditMetadata>(
      AUDIT_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!meta) {
      return next.handle();
    }

    const req = context.switchToHttp().getRequest<Request>();

    return next.handle().pipe(
      tap((response: unknown) => {
        if (!req.user) return;

        const raw = asRecord(response);
        const wrapped = raw && 'success' in raw ? asRecord(raw.data) : null;
        const data = wrapped ?? raw;
        const body = asRecord(req.body);
        const machine = asRecord(data?.machine);
        const user = asRecord(data?.user);

        const barangayId =
          asString(data?.barangayId) ??
          asString(machine?.barangayId) ??
          (meta.entityType === 'barangay' ? asString(data?.id) : null) ??
          asString(body?.barangayId) ??
          req.user.barangayId ??
          null;

        const entityId =
          asString(data?.id) ??
          asString(user?.id) ??
          asString(data?.machineId) ??
          asString(req.params?.[meta.entityIdParam ?? 'id']) ??
          asString(req.params?.deviceId) ??
          (meta.entityType === 'barangay' ? barangayId : null) ??
          null;

        const sanitized = meta.includeBody
          ? asRecord(sanitizeDetails(body))
          : null;
        const details =
          sanitized && Object.keys(sanitized).length > 0
            ? (sanitized as Prisma.InputJsonObject)
            : undefined;

        void this.auditLogsService.log({
          actorId: req.user.id,
          actorRole: req.user.role,
          barangayId,
          action: meta.action,
          entityType: meta.entityType,
          entityId,
          description: meta.description,
          ...(details !== undefined ? { details } : {}),
        });
      }),
    );
  }
}
