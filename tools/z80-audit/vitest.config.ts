// Only for the audit's demonstration tests (the one marked UNSETTLED fails):
//   pnpm exec vitest run --config tools/z80-audit/vitest.config.ts
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } },
  test: { root: fileURLToPath(new URL('../..', import.meta.url)), include: ['tools/z80-audit/*.audit.ts'] },
});
