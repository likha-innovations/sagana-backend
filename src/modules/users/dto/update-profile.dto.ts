import { createZodDto } from 'nestjs-zod';
import { z } from 'zod/v4';

const updateProfileSchema = z.object({
  firstName: z.string().trim().min(2).optional(),
  lastName: z.string().trim().min(2).optional(),
  birthday: z.string().trim().optional(),
});

export class UpdateProfileDto extends createZodDto(updateProfileSchema) {}
