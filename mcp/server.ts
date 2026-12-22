/**
 * MCP Server for ZX84 emulator.
 *
 * Wraps the emulator as a persistent MCP tool server so clients can interact
 * with a headless machine without rebuilding the harness for every call.
 *
 * Usage:
 *   pnpm exec tsx mcp/server.ts [--model zx80|zx81|zx48k|zx128k|zx128kplus3|...] [--fast]
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MachineModel } from '../src/models.ts';
import { initMachine, session } from './state.ts';
import { resolveMcpModel } from './models.ts';

import { register as registerMachine } from './tools/machine.ts';
import { register as registerMemory } from './tools/memory.ts';
import { register as registerBreakpoints } from './tools/breakpoints.ts';
import { register as registerTraps } from './tools/traps.ts';
import { register as registerIo } from './tools/io.ts';
import { register as registerMedia } from './tools/media.ts';
import { register as registerTrace } from './tools/trace.ts';
import { register as registerPeripherals } from './tools/peripherals.ts';
import { register as registerSymbols } from './tools/symbols.ts';
import { register as registerBasic } from './tools/basic.ts';
import { register as registerBeam } from './tools/beam.ts';
import { register as registerChips } from './tools/chips.ts';

/** The app's version, from package.json — the same single source vite injects as
 *  `__APP_VERSION__`. The MCP server used to hard-code its own and drift. */
function appVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    return JSON.parse(readFileSync(resolve(here, '..', 'package.json'), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
}

const server = new McpServer({
  name: 'zx84',
  version: appVersion(),
});

registerMachine(server);
registerMemory(server);
registerBreakpoints(server);
registerTraps(server);
registerIo(server);
registerMedia(server);
registerTrace(server);
registerPeripherals(server);
registerSymbols(server);
registerBasic(server);
registerBeam(server);
registerChips(server);

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let startModel: MachineModel = 'zx48k';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--model' && i + 1 < args.length) {
      const m = args[++i];
      startModel = resolveMcpModel(m) ?? startModel;
    } else if (args[i] === '--fast') {
      session.fast = true;
    }
  }

  await initMachine(startModel);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((e) => {
  process.stderr.write(`MCP server error: ${e}\n`);
  process.exit(1);
});
