import { createZodDto } from 'nestjs-zod';
import { z } from 'zod/v4';

export const UpdateAdminSchema = z.object({
  firstName: z
    .string()
    .trim()
    .min(2, 'First name must be at least 2 characters'),
  lastName: z.string().trim().min(2, 'Last name must be at least 2 characters'),
});

export class UpdateAdminDto extends createZodDto(UpdateAdminSchema) {}
