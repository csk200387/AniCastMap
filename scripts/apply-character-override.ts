/**
 * Deterministic CLI for editing `src/data/koreanCharacterOverrides.json`.
 * Used by both operators and the GitHub Actions name-resolution agent so the JSON stays
 * validated, sanitized, and numerically sorted.
 *
 * Usage:
 *   npx tsx scripts/apply-character-override.ts set <characterId> "<koreanName>"
 *   npx tsx scripts/apply-character-override.ts delete <characterId>
 *   npx tsx scripts/apply-character-override.ts list
 */
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const OVERRIDES_PATH = resolve(import.meta.dirname, '../src/data/koreanCharacterOverrides.json');
const MAX_NAME_LEN = 80;

async function readOverrides(): Promise<Record<string, string>> {
  try {
    const raw = JSON.parse(await readFile(OVERRIDES_PATH, 'utf8')) as unknown;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as Record<string, string>;
    }
  } catch {
    // Missing or unreadable file starts empty.
  }
  return {};
}

async function writeOverrides(map: Record<string, string>): Promise<void> {
  const sorted = Object.fromEntries(
    Object.entries(map).sort(([a], [b]) => Number(a) - Number(b)),
  );
  await writeFile(OVERRIDES_PATH, `${JSON.stringify(sorted, null, 2)}\n`, 'utf8');
}

function parseId(raw: string | undefined): number {
  const id = Number(raw);
  if (!raw || !/^\d+$/.test(raw) || !Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`Invalid characterId: ${String(raw)}`);
  }
  return id;
}

function cleanName(raw: string | undefined): string {
  if (!raw) throw new Error('Korean name is required');
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!cleaned) throw new Error('Korean name cannot be blank');
  if (cleaned.length > MAX_NAME_LEN) throw new Error(`Name exceeds ${MAX_NAME_LEN} chars`);
  if (/https?:\/\//i.test(cleaned)) throw new Error('Name cannot contain URLs');
  return cleaned;
}

async function main(): Promise<void> {
  const [cmd, arg1, arg2] = process.argv.slice(2);
  const overrides = await readOverrides();

  if (cmd === 'list') {
    console.log(JSON.stringify(overrides, null, 2));
    return;
  }

  if (cmd === 'set') {
    const id = parseId(arg1);
    const ko = cleanName(arg2);
    const prev = overrides[String(id)];
    overrides[String(id)] = ko;
    await writeOverrides(overrides);
    console.log(`SET ${id}: ${prev ?? '(default)'} -> ${ko}`);
    return;
  }

  if (cmd === 'delete') {
    const id = parseId(arg1);
    const prev = overrides[String(id)];
    delete overrides[String(id)];
    await writeOverrides(overrides);
    console.log(`DELETE ${id}: ${prev ?? '(not set)'}`);
    return;
  }

  console.error('Usage: apply-character-override.ts <set <id> <name> | delete <id> | list>');
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
