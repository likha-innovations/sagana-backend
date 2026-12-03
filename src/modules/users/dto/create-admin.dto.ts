import { z } from 'zod/v4';
import { createZodDto } from 'nestjs-zod';

export const CreateAdminSchema = z.object({
  email: z.string().email(),
  barangayId: z.string().min(1),
  password: z.string().min(8).optional(),
  firstName: z.string().trim().min(1).optional(),
  lastName: z.string().trim().min(1).optional(),
});

export class CreateAdminDto extends createZodDto(CreateAdminSchema) {}
