import { ConflictException } from '@nestjs/common';
import { BarangaysService } from './barangays.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';

describe('Barangay codes', () => {
  const prisma = {
    user: { findUnique: jest.fn() },
    barangay: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const service = new BarangaysService(prisma as unknown as PrismaService);

  beforeEach(() => jest.resetAllMocks());

  it('normalizes mixed-case codes without losing leading zeroes', async () => {
    prisma.barangay.findFirst.mockResolvedValue({
      id: 'b1',
      name: 'Barangay 1',
    });
    await expect(service.validateCode('0aB123')).resolves.toEqual({
      id: 'b1',
      name: 'Barangay 1',
    });
    expect(prisma.barangay.findFirst).toHaveBeenCalledWith({
      where: { code: '0AB123', status: 'active' },
      select: { id: true, name: true },
    });
  });

  it('rejects malformed, inactive, and unknown codes', async () => {
    await expect(service.validateCode('ABC-12')).rejects.toThrow(
      'Invalid barangay code',
    );
    prisma.barangay.findFirst.mockResolvedValue(null);
    await expect(service.validateCode('ABC123')).rejects.toThrow(
      'Invalid barangay code',
    );
  });

  it('returns only the admin barangay code', async () => {
    prisma.user.findUnique.mockResolvedValue({ barangayId: 'b1' });
    prisma.barangay.findUniqueOrThrow.mockResolvedValue({ code: 'ABC123' });
    await expect(service.getCode('admin')).resolves.toEqual({ code: 'ABC123' });
    expect(prisma.barangay.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'b1' },
      select: { code: true },
    });
  });

  it('requires the admin to have a barangay', async () => {
    prisma.user.findUnique.mockResolvedValue({ barangayId: null });
    await expect(service.getCode('admin')).rejects.toMatchObject({
      status: 403,
    });
  });

  it('retries a duplicate and rotates to a different code', async () => {
    prisma.user.findUnique.mockResolvedValue({ barangayId: 'b1' });
    prisma.barangay.findUnique.mockResolvedValue({ id: 'b1' });
    prisma.barangay.updateMany
      .mockRejectedValueOnce({ code: 'P2002' })
      .mockResolvedValueOnce({ count: 1 });
    const { code } = await service.rotateCode('admin');
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    expect(prisma.barangay.updateMany).toHaveBeenCalledTimes(2);
    expect(prisma.barangay.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'b1', OR: [{ code: null }, { code: { not: code } }] },
      data: { code },
    });
  });

  it('throws 404 without looping when the admin barangay does not exist', async () => {
    prisma.user.findUnique.mockResolvedValue({ barangayId: 'missing' });
    prisma.barangay.findUnique.mockResolvedValue(null);
    await expect(service.rotateCode('admin')).rejects.toMatchObject({
      status: 404,
      message: 'Barangay not found',
    });
    expect(prisma.barangay.updateMany).not.toHaveBeenCalled();
  });

  it('throws 500 after max attempts on repeated unique collisions', async () => {
    prisma.user.findUnique.mockResolvedValue({ barangayId: 'b1' });
    prisma.barangay.findUnique.mockResolvedValue({ id: 'b1' });
    prisma.barangay.updateMany.mockRejectedValue({ code: 'P2002' });
    await expect(service.rotateCode('admin')).rejects.toMatchObject({
      status: 500,
      message: 'Failed to generate unique barangay code',
    });
    expect(prisma.barangay.updateMany).toHaveBeenCalledTimes(5);
  });

  it('throws 500 after max attempts when updateMany never updates a row', async () => {
    prisma.user.findUnique.mockResolvedValue({ barangayId: 'b1' });
    prisma.barangay.findUnique.mockResolvedValue({ id: 'b1' });
    prisma.barangay.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.rotateCode('admin')).rejects.toMatchObject({
      status: 500,
      message: 'Failed to generate unique barangay code',
    });
    expect(prisma.barangay.updateMany).toHaveBeenCalledTimes(5);
  });

  it('creates a barangay with B-XXXX ID and 6-char code', async () => {
    prisma.barangay.findFirst.mockResolvedValue(null);
    prisma.barangay.create.mockImplementation(
      ({
        data,
      }: {
        data: { id: string; name: string; code: string; status: string };
      }) =>
        Promise.resolve({
          ...data,
          createdAt: new Date('2026-10-10T00:00:00.000Z'),
        }),
    );

    const created = await service.create({ name: 'Barangay 181' });

    expect(created.id).toMatch(/^B-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/);
    expect(created.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(created.name).toBe('Barangay 181');
    expect(created.status).toBe('active');
    expect(prisma.barangay.findFirst).toHaveBeenCalledWith({
      where: { name: { equals: 'Barangay 181', mode: 'insensitive' } },
      select: { id: true },
    });
  });

  it('retries barangay creation on P2002 unique collision', async () => {
    prisma.barangay.findFirst.mockResolvedValue(null);
    prisma.barangay.create
      .mockRejectedValueOnce({ code: 'P2002' })
      .mockResolvedValueOnce({
        id: 'B-7K9P',
        name: 'Barangay 181',
        code: 'ABC123',
        status: 'active',
        createdAt: new Date('2026-10-10T00:00:00.000Z'),
      });

    const created = await service.create({ name: 'Barangay 181' });

    expect(prisma.barangay.create).toHaveBeenCalledTimes(2);
    expect(created.id).toBe('B-7K9P');
  });

  it('throws 409 ConflictException when barangay name already exists', async () => {
    prisma.barangay.findFirst.mockResolvedValue({ id: 'brgy_176' });

    await expect(service.create({ name: 'Barangay 176' })).rejects.toThrow(
      new ConflictException('Barangay name already exists'),
    );
    expect(prisma.barangay.create).not.toHaveBeenCalled();
  });
});
