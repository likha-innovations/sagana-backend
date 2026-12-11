import { createWithUniqueIdRetry, generateBatchId, generateId } from './ids';

const UNAMBIGUOUS_REGEX = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]+$/;

describe('ids utility', () => {
  it('generates prefixed IDs with 6 unambiguous alphanumeric characters', () => {
    const id = generateId('M');
    expect(id).toMatch(/^M[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
    expect(id).not.toMatch(/[0O1IL]/);
  });

  it('supports multi-char prefixes and custom length', () => {
    const id = generateId('BRG', 6);
    expect(id).toMatch(/^BRG[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
    expect(generateId('NT', 8).slice(2)).toMatch(UNAMBIGUOUS_REGEX);

    const auditId = generateId('AD-', 8);
    expect(auditId).toMatch(/^AD-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    expect(auditId).not.toMatch(/[0O1IL]/);
  });

  it('generates CB<YYMM><6-char> batch IDs from the provided date', () => {
    const id = generateBatchId(new Date('2026-11-15T10:00:00.000Z'));
    expect(id).toMatch(/^CB2611[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
  });

  it('retries on P2002 unique constraint errors and succeeds', async () => {
    let attempts = 0;
    const result = await createWithUniqueIdRetry(() => {
      attempts += 1;
      if (attempts < 3) {
        return Promise.reject(
          Object.assign(new Error('P2002'), { code: 'P2002' }),
        );
      }
      return Promise.resolve('ok');
    });

    expect(result).toBe('ok');
    expect(attempts).toBe(3);
  });

  it('does not retry on non-P2002 errors', async () => {
    let attempts = 0;
    await expect(
      createWithUniqueIdRetry(() => {
        attempts += 1;
        return Promise.reject(new Error('boom'));
      }),
    ).rejects.toThrow('boom');
    expect(attempts).toBe(1);
  });
});
