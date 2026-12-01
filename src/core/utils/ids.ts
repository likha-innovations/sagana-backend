import { randomInt } from 'crypto';

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function generateId(prefix: string, length = 6): string {
  const randomPart = Array.from(
    { length },
    () => ALPHABET[randomInt(ALPHABET.length)],
  ).join('');
  return `${prefix}${randomPart}`;
}

export function generateBatchId(date: Date = new Date()): string {
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return generateId(`CB${yy}${mm}`, 6);
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

export async function createWithUniqueIdRetry<T>(
  operation: () => Promise<T>,
  maxAttempts = 10,
): Promise<T> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (error: unknown) {
      if (!isUniqueConstraintError(error) || attempt === maxAttempts) {
        throw error;
      }
    }
  }
  throw new Error('Failed to generate unique ID');
}
