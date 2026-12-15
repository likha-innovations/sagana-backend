#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const INTERNAL_SCOPE_RE =
  /^[-*]\s+\*\*(ci|build|deps|chore|docs|test|style|agents|script|dev)(?:,[^*]*)?:\*\*/i;
const NOISE_TEXT_RE = /coderabbit|review comments/i;
const USER_FACING_SECTIONS = new Set([
  'added',
  'fixed',
  'changed',
  'performance',
  'reverted',
]);

function normalizeBulletKey(line) {
  return line
    .replace(/\s*\(\[[0-9a-f]{7,40}\]\([^)]+\)\)\s*$/i, '')
    .replace(/\s*\(`?[0-9a-f]{7,40}`?\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isInternalBullet(line) {
  return INTERNAL_SCOPE_RE.test(line) || NOISE_TEXT_RE.test(line);
}

export function cleanReleaseNotes(rawBody) {
  const lines = rawBody.replace(/\r\n/g, '\n').split('\n');
  const headerLines = [];
  const sections = [];
  let currentSection = null;

  for (const line of lines) {
    const headingMatch = line.match(/^###\s+(.+)$/);
    if (headingMatch) {
      currentSection = { title: headingMatch[1].trim(), lines: [] };
      sections.push(currentSection);
      continue;
    }

    if (!currentSection) {
      headerLines.push(line);
    } else {
      currentSection.lines.push(line);
    }
  }

  const internalBullets = [];
  const seenInternal = new Set();
  const keptSections = [];

  for (const section of sections) {
    const isUserFacing = USER_FACING_SECTIONS.has(section.title.toLowerCase());
    const seen = new Set();
    const keptLines = [];
    let bulletCount = 0;

    for (const line of section.lines) {
      const trimmed = line.trim();
      if (/^[-*]\s+/.test(trimmed)) {
        const key = normalizeBulletKey(trimmed);
        if (seen.has(key)) continue;
        seen.add(key);

        if (isUserFacing && isInternalBullet(trimmed)) {
          if (!seenInternal.has(key)) {
            seenInternal.add(key);
            internalBullets.push(trimmed);
          }
          continue;
        }

        bulletCount += 1;
        keptLines.push(line);
      } else {
        keptLines.push(line);
      }
    }

    const hasContent =
      bulletCount > 0 || keptLines.some((l) => l.trim().length > 0);
    if (hasContent && (bulletCount > 0 || !isUserFacing)) {
      keptSections.push({ title: section.title, lines: keptLines });
    }
  }

  if (keptSections.length === 0 && internalBullets.length > 0) {
    keptSections.push({ title: 'Maintenance', lines: internalBullets });
  }

  const out = [];
  const header = headerLines.join('\n').trim();
  if (header) out.push(header);

  for (const section of keptSections) {
    const body = section.lines.join('\n').trim();
    if (!body) continue;
    out.push(`### ${section.title}\n\n${body}`);
  }

  return out.join('\n\n').trim();
}

function stripOuterCodeFence(text) {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:markdown|md)?\n([\s\S]*?)\n```$/i);
  return match ? match[1].trim() : trimmed;
}

async function polishWithGemini(cleanedMarkdown, { repo, tag, apiKey, model }) {
  const prompt = [
    `Rewrite the GitHub release notes for ${repo || 'this repository'} ${tag || ''}.`.trim(),
    'Rules:',
    '- Produce clear, concise, user-readable release notes.',
    '- Merge semantically duplicate or follow-up bullets into one clear bullet.',
    '- Use only non-empty sections from: ### Highlights (1-2 sentence overview), ### Added, ### Changed, ### Fixed, ### Performance.',
    '- Exclude internal CI, build, dependency, and code-review noise.',
    '- Stay strictly grounded in the provided changes; do not invent any changes.',
    '- Return raw Markdown only (no surrounding ```markdown fences).',
    '',
    'Source release notes:',
    cleanedMarkdown,
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2 },
        }),
        signal: controller.signal,
      },
    );

    if (!res.ok) {
      throw new Error(`Gemini API HTTP ${res.status}`);
    }

    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || '')
      .join('')
      .trim();

    if (!text) {
      throw new Error('Gemini API returned empty content');
    }

    return stripOuterCodeFence(text);
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const dryRun = process.env.DRY_RUN === 'true';
  const tag = (process.env.RELEASE_TAG || '').trim();
  const repo = (process.env.GITHUB_REPOSITORY || '').trim();
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const model = (process.env.GEMINI_MODEL || 'gemini-flash-latest').trim();

  if (!dryRun && !tag) {
    console.warn('RELEASE_TAG is empty; skipping release notes polish.');
    return;
  }

  const rawBody = dryRun
    ? (process.env.DRY_RUN_BODY ?? fs.readFileSync(0, 'utf8'))
    : execFileSync(
        'gh',
        ['release', 'view', tag, '--json', 'body', '--jq', '.body'],
        { encoding: 'utf8' },
      );

  const cleanedMarkdown = cleanReleaseNotes(rawBody);
  if (!cleanedMarkdown) {
    console.warn('Cleaned release notes are empty; skipping update.');
    return;
  }

  let finalBody = cleanedMarkdown;

  if (apiKey) {
    try {
      const polished = await polishWithGemini(cleanedMarkdown, {
        repo,
        tag,
        apiKey,
        model,
      });
      finalBody = [
        polished,
        '',
        '<details>',
        '<summary>Full commit changelog</summary>',
        '',
        cleanedMarkdown,
        '',
        '</details>',
      ].join('\n');
    } catch (err) {
      console.warn(
        `Gemini polish failed (${err instanceof Error ? err.message : String(err)}); using deterministic cleaned notes.`,
      );
    }
  } else {
    console.warn('GEMINI_API_KEY not set; using deterministic cleaned notes.');
  }

  if (dryRun) {
    process.stdout.write(`${finalBody}\n`);
    return;
  }

  const tmpFile = path.join(
    os.tmpdir(),
    `release-notes-${process.pid}-${Date.now()}.md`,
  );
  try {
    fs.writeFileSync(tmpFile, `${finalBody}\n`, 'utf8');
    execFileSync('gh', ['release', 'edit', tag, '--notes-file', tmpFile], {
      stdio: 'inherit',
    });
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
