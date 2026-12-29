import { afterEach, expect, it, vi } from 'vitest';
import { initMachine, state } from '../../mcp/state.ts';
import { mountMediaBytes } from '../../mcp/loader.ts';
import { fetchROM } from '../../mcp/rom-fetch.ts';
import { register } from '../../mcp/tools/io.ts';
import { register as registerMachine } from '../../mcp/tools/machine.ts';
import type { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';

vi.mock('../../mcp/rom-fetch.ts', () => ({
  fetchROM: vi.fn(async () => new Uint8Array(32768)),
}));

afterEach(() => state.spec?.destroy());

type Handler = (args: Record<string, unknown>) => Promise<{ content: { text: string }[] }>;

function tool(register: (server: never) => void, name: string): Handler {
  const tools = new Map<string, Handler>();
  register({ registerTool: (id: string, _: unknown, fn: Handler) => tools.set(id, fn) } as never);
  return tools.get(name)!;
}

const ramKb = () => (state.spec as unknown as SamCoupeMachine).memory.ramKb;

it('fits the RAM a snapshot was saved with, without a new machine, unless the ROM differs', async () => {
  await initMachine('sam-coupe', { samRam: '512k' });
  const saved = await state.spec.services.snapshots!.save('samstate');
  const wrong = new Uint8Array(32768);
  wrong[16384] = 1;
  vi.mocked(fetchROM).mockResolvedValueOnce(wrong);
  await initMachine('sam-coupe', { samRam: '256k' });
  expect(await mountMediaBytes(state.spec, saved, 'test.samstate')).toContain('different ROM');
  expect(ramKb()).toBe(256);
  await initMachine('sam-coupe', { samRam: '256k' });
  const live = state.spec;
  expect(await mountMediaBytes(live, saved, 'test.samstate')).toContain('Loaded SAM');
  expect(state.spec).toBe(live);
  expect(ramKb()).toBe(512);
});

it('selects, reports and keeps the RAM size through the model tool', async () => {
  await initMachine('zx48k');
  const model = tool(registerMachine, 'model');
  await model({ target: 'sam-coupe' });
  expect(ramKb()).toBe(512);
  await model({ samRam: '256k' });
  expect(ramKb()).toBe(256);
  expect((await model({})).content[0].text).toContain('sam-coupe (256K RAM)');
  await model({ target: 'sam-coupe' });
  expect(ramKb()).toBe(256);
});

it('reports a character the SAM cannot type instead of silently dropping it', async () => {
  await initMachine('sam-coupe');
  await expect(tool(register, 'type')({ text: '€' })).rejects.toThrow('Cannot type "€"');
});
