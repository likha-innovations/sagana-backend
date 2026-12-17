import { createZodDto } from 'nestjs-zod';
import { z } from 'zod/v4';

export const DEVICE_ID_REGEX =
  /^(([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;

export const RegisterMachineSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(30, 'Name must be 30 characters or fewer')
    .optional(),
  macAddress: z
    .string()
    .min(1, 'Device identifier is required')
    .regex(DEVICE_ID_REGEX, 'Invalid MAC address or device identifier format'),
  wifiSsid: z.string().min(1, 'WiFi SSID is required'),
});

export class RegisterMachineDto extends createZodDto(RegisterMachineSchema) {}
