/**
 * The MCP server's MachineHost — the operator's-panel callbacks a machine may
 * invoke (SPI `attachHost`). Machines must function with no host attached, but
 * attaching one enables the flows that call back out: a snapshot taken on a
 * different model asks for a rebuild (host.requestModel), which the MCP honours
 * by re-running initMachine and reporting the mount for a replay.
 */

import type { MachineHost } from '../src/machines/machine.ts';
import { initMachine } from './state.ts';

export function createMcpHost(): MachineHost {
  return {
    // Headless: status lines come back as tool results; nothing is pushed.
    setStatus: () => {},
    // initMachine validates the target firmware before replacing state.spec.
    // The caller then replays the mount on the replacement board.
    requestModel: async (model, _reason, validateRom) => {
      await initMachine(model, { validateRom });
      return true;
    },
    // No media persistence headless — the session is the lifetime.
    persistMedia: () => {},
  };
}
