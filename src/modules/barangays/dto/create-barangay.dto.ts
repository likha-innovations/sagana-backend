import { createZodDto } from 'nestjs-zod';
import { z } from 'zod/v4';

export const CreateBarangaySchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  status: z.enum(['active', 'inactive']).default('active'),
});

export class CreateBarangayDto extends createZodDto(CreateBarangaySchema) {}
