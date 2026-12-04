import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface EmailAttachment {
  filename: string;
  content: string;
  content_id: string;
}

const ASSET_CACHE = new Map<string, string>();

const ASSETS_DIR = resolve(process.cwd(), 'assets');

function loadAssetBase64(filename: string): string | null {
  const cached = ASSET_CACHE.get(filename);
  if (cached) return cached;

  const fullPath = resolve(ASSETS_DIR, filename);
  if (!existsSync(fullPath)) return null;

  try {
    const base64 = readFileSync(fullPath).toString('base64');
    ASSET_CACHE.set(filename, base64);
    return base64;
  } catch {
    return null;
  }
}

export function buildInlineAssetAttachment(
  filename: string,
  contentId: string,
): EmailAttachment | null {
  const content = loadAssetBase64(filename);
  if (!content) return null;

  return {
    filename,
    content,
    content_id: contentId,
  };
}
