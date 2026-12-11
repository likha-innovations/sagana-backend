import { createZodDto } from 'nestjs-zod';
import { z } from 'zod/v4';

export const MethaneQuerySchema = z
  .object({
    barangayId: z.string().trim().min(1).optional(),
    machineId: z.string().trim().min(1).optional(),
    status: z.enum(['active', 'completed']).optional(),
    startDate: z.iso.datetime().optional(),
    endDate: z.iso.datetime().optional(),
    baseline: z
      .enum(['managed_landfill', 'unmanaged_dumpsite'])
      .default('managed_landfill'),
  })
  .refine(
    (value) =>
      !value.startDate || !value.endDate || value.startDate <= value.endDate,
    'Invalid date range',
  );

export class MethaneQueryDto extends createZodDto(MethaneQuerySchema) {}
