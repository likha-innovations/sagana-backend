import { createZodDto } from 'nestjs-zod';
import { z } from 'zod/v4';

export const UpdateBarangaySchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(120).optional(),
    status: z.enum(['active', 'inactive']).optional(),
  })
  .refine(
    (value) => value.name !== undefined || value.status !== undefined,
    'At least one field (name or status) must be provided',
  );

export class UpdateBarangayDto extends createZodDto(UpdateBarangaySchema) {}
