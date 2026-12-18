import { createZodDto } from 'nestjs-zod';
import { z } from 'zod/v4';

const dateStringSchema = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: 'Invalid date string',
  });

export const AuditLogQuerySchema = z.object({
  barangayId: z.string().trim().min(1).optional(),
  actorRole: z.enum(['operator', 'admin', 'superadmin']).optional(),
  actorId: z.string().trim().min(1).optional(),
  action: z.string().trim().min(1).optional(),
  entityType: z.string().trim().min(1).optional(),
  entityId: z.string().trim().min(1).optional(),
  from: dateStringSchema.optional(),
  to: dateStringSchema.optional(),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export class AuditLogQueryDto extends createZodDto(AuditLogQuerySchema) {}
