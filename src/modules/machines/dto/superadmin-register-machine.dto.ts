import { createZodDto } from 'nestjs-zod';
import { z } from 'zod/v4';
import {
  DEVICE_ID_REGEX,
  normalizeDeviceIdentifier,
} from './register-machine.dto';

export const SuperadminRegisterMachineSchema = z.object({
  macAddress: z
    .string()
    .trim()
    .min(1, 'Device identifier is required')
    .transform(normalizeDeviceIdentifier)
    .refine((val) => DEVICE_ID_REGEX.test(val), {
      message: 'Invalid MAC address or device identifier format',
    }),
  barangayId: z.string().trim().min(1, 'Barangay ID is required'),
});

export class SuperadminRegisterMachineDto extends createZodDto(
  SuperadminRegisterMachineSchema,
) {}
