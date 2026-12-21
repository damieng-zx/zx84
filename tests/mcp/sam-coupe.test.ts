import { afterEach, expect, it, vi } from 'vitest';
import { initMachine, state } from '../../mcp/state.ts';
import { mountMediaBytes } from '../../mcp/loader.ts';
import { fetchROM } from '../../mcp/rom-fetch.ts';
import { register } from '../../mcp/tools/io.ts';

vi.mock('../../mcp/rom-fetch.ts', () => ({
  fetchROM: vi.fn(async () => new Uint8Array(32768)),
}));

afterEach(() => state.spec?.destroy());

it('checks the destination ROM before replacing the live SAM, then replays on a match', async () => {
  await initMachine('sam-coupe-512');
  const saved = await state.spec.services.snapshots!.save('samstate');
  await initMachine('sam-coupe-256');
  const live = state.spec;
  const destroy = vi.spyOn(live, 'destroy');
  const wrong = new Uint8Array(32768);
  wrong[16384] = 1;
  vi.mocked(fetchROM).mockResolvedValueOnce(wrong);
  expect(await mountMediaBytes(live, saved, 'test.samstate')).toContain('different ROM');
  expect(destroy).not.toHaveBeenCalled();
  expect(state.spec).toBe(live);
  expect(state.model).toBe('sam-coupe-256');
  expect(await mountMediaBytes(live, saved, 'test.samstate')).toContain('Loaded SAM');
  expect(state.spec.model).toBe('sam-coupe-512');
  expect(destroy).toHaveBeenCalledTimes(1);
});

it('reports a character the SAM cannot type instead of silently dropping it', async () => {
  await initMachine('sam-coupe-256');
  type Handler = (args: { text: string }) => Promise<unknown>;
  const tools = new Map<string, Handler>();
  register({ registerTool: (name: string, _: unknown, fn: Handler) => tools.set(name, fn) } as never);
  await expect(tools.get('type')!({ text: '€' })).rejects.toThrow('Cannot type "€"');
});
