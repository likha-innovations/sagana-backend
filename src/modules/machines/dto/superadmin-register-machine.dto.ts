import { createZodDto } from 'nestjs-zod';
import { z } from 'zod/v4';

const MAC_OR_UUID_REGEX =
  /^(([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;

export const SuperadminRegisterMachineSchema = z.object({
  macAddress: z
    .string()
    .trim()
    .min(1, 'Device identifier is required')
    .transform((val) => {
      const colonNormalized = val.replace(/-/g, ':');
      return /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(colonNormalized)
        ? colonNormalized.toUpperCase()
        : val;
    })
    .refine((val) => MAC_OR_UUID_REGEX.test(val), {
      message: 'Invalid MAC address or device identifier format',
    }),
  barangayId: z.string().trim().min(1, 'Barangay ID is required'),
});

export class SuperadminRegisterMachineDto extends createZodDto(
  SuperadminRegisterMachineSchema,
) {}
