import { createZodDto } from 'nestjs-zod';
import { z } from 'zod/v4';

export const ListBarangaysQuerySchema = z.object({
  status: z.enum(['active', 'inactive']).optional(),
});

export class ListBarangaysQueryDto extends createZodDto(
  ListBarangaysQuerySchema,
) {}
