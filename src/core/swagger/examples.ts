import { ApiResponse } from '@nestjs/swagger';

const timestamp = '2026-10-10T00:00:00.000Z';

export const successExample = (data: unknown) => ({
  success: true,
  data,
  timestamp,
});

export const ApiErrorExample = (
  status: number,
  description: string,
  message: string,
) =>
  ApiResponse({
    status,
    description,
    content: {
      'application/json': {
        example: { success: false, statusCode: status, message, timestamp },
      },
    },
  });

export const barangayExample = { id: 'BRG4K9P2M', name: 'Sample Barangay' };

export const profileExample = {
  id: 'user_2bX9K4M2P7Q1',
  barangayId: 'BRG4K9P2M',
  firstName: 'Juan',
  lastName: 'Dela Cruz',
  fullName: 'Juan Dela Cruz',
  birthday: null,
  email: 'juan@example.com',
  role: 'operator',
  status: 'active',
  verificationStatus: 'unverified',
  createdAt: timestamp,
  barangay: { ...barangayExample, status: 'active', createdAt: timestamp },
};

export const machineExample = {
  id: 'M7K9P2X',
  barangayId: 'BRG4K9P2M',
  macAddress: 'AA:BB:CC:DD:EE:FF',
  name: 'Composter 1',
  status: 'active',
  wifiSsid: 'SaganaNet',
  lastSeen: null,
  createdAt: timestamp,
  removedAt: null,
};

export const barangayCodeBody = {
  type: 'object' as const,
  required: ['code'],
  properties: {
    code: {
      type: 'string' as const,
      example: 'ABC123',
      description:
        'Six letters or digits; whitespace is trimmed and letters are case-insensitive.',
    },
  },
};
