import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const OVERRIDES_PATH = resolve(import.meta.dirname, 'src/data/koreanCharacterOverrides.json');
const MAX_BODY_BYTES = 4096;
const MAX_NAME_LEN = 80;

/** Dev-only endpoint (`POST /__dev/name-override`) so the operator can edit character names straight to git. */
function devCharacterNameOverridePlugin(): Plugin {
  return {
    name: 'anicastmap-dev-name-override',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/name-override', async (req, res) => {
        const send = (status: number, body: Record<string, unknown>) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify(body));
        };
        if (req.method !== 'POST') return send(405, { error: 'Method Not Allowed' });
        try {
          let raw = '';
          let bytes = 0;
          for await (const chunk of req) {
            const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
            bytes += buf.length;
            if (bytes > MAX_BODY_BYTES) return send(413, { error: 'Payload too large' });
            raw += buf.toString('utf8');
          }
          const parsed = JSON.parse(raw) as { characterId?: unknown; ko?: unknown };
          const id = parsed.characterId;
          if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
            return send(400, { error: 'Invalid characterId' });
          }
          let nextKo: string | null = null;
          if (parsed.ko !== null && parsed.ko !== undefined) {
            if (typeof parsed.ko !== 'string') return send(400, { error: 'Invalid name' });
            const cleaned = parsed.ko.replace(/[\u0000-\u001f\u007f]/g, '').trim();
            if (cleaned.length > MAX_NAME_LEN) return send(400, { error: 'Name too long' });
            nextKo = cleaned || null;
          }

          let current: Record<string, string> = {};
          try {
            const existing = JSON.parse(await readFile(OVERRIDES_PATH, 'utf8')) as unknown;
            if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
              current = existing as Record<string, string>;
            }
          } catch {
            current = {};
          }

          const key = String(id);
          if (nextKo) current[key] = nextKo;
          else delete current[key];

          const sorted = Object.fromEntries(
            Object.entries(current).sort(([a], [b]) => Number(a) - Number(b)),
          );
          await writeFile(OVERRIDES_PATH, `${JSON.stringify(sorted, null, 2)}\n`, 'utf8');
          return send(200, { ok: true, characterId: id, ko: nextKo });
        } catch (err) {
          return send(500, { error: err instanceof Error ? err.message : 'Write failed' });
        }
      });
    },
  };
}

export default defineConfig({
  build: { rollupOptions: { output: { manualChunks(id) {
    // Static datasets (presets, Korean name tables) change far less often than app code: own cache entry.
    if (id.includes('/src/data/searchIndex.ts')) return 'search-index';
    if (id.includes('/src/data/koreanNamesById.ts')) return 'korean-names';
    if (id.includes('/src/data/')) return 'data';
    if (!id.includes('node_modules')) return;
    if (/\/(react|react-dom|scheduler|zustand)\//.test(id)) return 'vendor-react';
    if (/\/(framer-motion|motion-dom|motion-utils)\//.test(id)) return 'vendor-motion';
    if (/\/d3-[^/]+\//.test(id)) return 'vendor-graph';
  } } } },
  plugins: [react(), tailwindcss(), devCharacterNameOverridePlugin()],
});
