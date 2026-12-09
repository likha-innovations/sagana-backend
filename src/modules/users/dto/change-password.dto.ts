import { z } from 'zod/v4';
import { createZodDto } from 'nestjs-zod';

export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1).optional(),
  newPassword: z.string().min(8),
});

export class ChangePasswordDto extends createZodDto(ChangePasswordSchema) {}
