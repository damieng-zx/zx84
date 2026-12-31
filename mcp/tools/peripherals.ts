import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Spectrum } from '../../src/machines/spectrum/spectrum.ts';
import { lightSensorWiring } from '../../src/machines/spectrum/peripherals/light-sensor.ts';
import { variantForModel, variantLabel } from '../../src/machines/spectrum/peripherals/multiface.ts';
import { isPlusDCapable, isBetaDiskCapable, isUspeechCapable } from '../../src/models.ts';
import { hex8 as h8, hex16 as h16 } from '../../src/utils/hex.ts';
import { state, initMachine } from '../state.ts';
import { activeAtari, activeCbm64, activeCbmDriveHost, activeColecovision, activeCpc, activeEinstein, activeElectron, activeMsx, activeMtx, activeSg1000, activeSpectrum, activeVectrex } from '../concrete.ts';
import { text } from '../format.ts';
import { SF7000_ROM } from '../../src/machines/sg1000/add-ons.ts';
import { isSc3000 } from '../../src/machines/sg1000/models.ts';
import { CBM_DRIVE_MODELS, CBM_DRIVE_ROM_SOURCES } from '../../src/machines/shared/cbm/drive/drive-unit.ts';
import { fetchRomSource, fetchMFRom, fetchVTXRom, fetchPlusDRom, fetchPlusDSystemFile, fetchBetaDiskRom, fetchMsxDiskRom, fetchUspeechRom, fetchSp0256Rom } from '../rom-fetch.ts';

export function register(server: McpServer): void {
  server.registerTool(
    'multiface',
    { description: 'Enable/disable Multiface peripheral, load its ROM, or press the NMI button. Actions: "on", "off", "nmi", "status".', inputSchema: { action: z.enum(['on', 'off', 'nmi', 'status']).describe('Action to perform') } },
    async ({ action }) => {
      const spec = activeSpectrum();
      if (!spec) return text('Multiface is a Spectrum peripheral — not available on the CPC.');
      const mf = spec.multiface;

      if (action === 'status') {
        return text(
          `Multiface: ${mf.enabled ? 'ON' : 'OFF'}  variant=${mf.variant}  ` +
          `romLoaded=${mf.romLoaded}  pagedIn=${mf.pagedIn}\n` +
          `Model: ${spec.model}  → ${variantLabel(variantForModel(spec.model))}`
        );
      }

      if (action === 'off') {
        if (mf.pagedIn) {
          mf.pageOut(spec.memory);
          spec.memory.applyBanking();
        }
        mf.enabled = false;
        return text('Multiface disabled');
      }

      if (action === 'on') {
        const variant = variantForModel(spec.model);
        mf.variant = variant;
        mf.enabled = true;
        if (!mf.romLoaded) {
          try {
            const data = await fetchMFRom(variant);
            mf.loadROM(data);
            return text(`Multiface enabled: ${variantLabel(variant)} ROM loaded (${data.length} bytes, byte@66=${h8(data[0x66])})`);
          } catch (err) {
            mf.enabled = false;
            return text(`Failed to load ${variantLabel(variant)} ROM: ${err}`);
          }
        }
        return text(`Multiface enabled: ${variantLabel(variant)} (ROM already loaded)`);
      }

      // action === 'nmi'
      if (!mf.enabled) return text('Multiface not enabled. Use action=on first.');
      if (!mf.romLoaded) return text('Multiface ROM not loaded. Use action=on first.');

      const prevPC = spec.cpu.pc;
      mf.pressButton(spec.memory, spec.cpu, spec.memory.slot0Bank);
      return text(
        `NMI triggered. PC: ${h16(prevPC)} → ${h16(spec.cpu.pc)}\n` +
        `pagedIn=${mf.pagedIn}  [0x66]=${h8(spec.memory.readByte(0x66))}  [0x67]=${h8(spec.memory.readByte(0x67))}  [0x68..6A]=${h8(spec.memory.readByte(0x68))}${h8(spec.memory.readByte(0x69))}${h8(spec.memory.readByte(0x6A))}\n` +
        `SP=${h16(spec.cpu.sp)}  IFF1=${spec.cpu.iff1}  IFF2=${spec.cpu.iff2}`
      );
    },
  );

  server.registerTool(
    'lightgun',
    {
      description: 'Plug in and use a light gun on a Spectrum (not the Timex models), CPC, MSX or Atari 8-bit. "fit" plugs one in. On the CPC and MSX: gunstick. On the Atari: xg1 (light gun) or cx75 (light pen). On a Spectrum: magnum-aux (128K AUX socket, AY register 14), magnum-ear (tape socket, port 0xFE bit 6), defender (joystick port 0x1F), gunstick-sinclair (port 0xEFFE), gunstick-kempston (port 0x1F) or none; do it before the software looks for the gun. "aim" points it at a pixel of the 256x192 display on a Spectrum, or of the whole picture (as the screenshot tool shows it) on the others, or away from the screen when x and y are left out. "shoot" aims (when x and y are given), pulls the trigger for N frames, lets go and runs a few frames more. "status" shows the gun and what each port would read now. The gun stays until the machine is rebuilt.',
      inputSchema: {
        action: z.enum(['fit', 'aim', 'shoot', 'status']).describe('Action to perform'),
        gun: z.enum(['magnum-aux', 'magnum-ear', 'defender', 'gunstick-sinclair', 'gunstick-kempston', 'gunstick', 'xg1', 'cx75', 'none']).optional().describe('Gun to plug in (fit)'),
        x: z.number().optional().describe('Column to aim at. Spectrum: 0-255, or -48 to 303 with the border'),
        y: z.number().optional().describe('Line to aim at. Spectrum: 0-191, or -48 to 239 with the border'),
        frames: z.number().int().positive().max(500).default(10).describe('Frames to hold the trigger (shoot)'),
      },
    },
    async ({ action, gun, x, y, frames }) => {
      const spec = activeSpectrum();
      if (!spec) return joystickPortGun(action, gun, x, y, frames);
      const g = spec.lightSensor;
      if (action === 'fit') {
        if (gun === undefined) return text('Say which gun to plug in: magnum-aux, magnum-ear, defender, gunstick-sinclair, gunstick-kempston or none.');
        const wiring = lightSensorWiring(gun, spec.model);
        if (gun !== 'none' && wiring === null) return text(`The ${spec.model} has nowhere to plug in ${gun}.`);
        g.wiring = wiring;
      } else if (action !== 'status') {
        if (action === 'shoot' && g.wiring === null) return text('No light gun plugged in. Use action=fit first.');
        if (action === 'aim' || (x !== undefined && y !== undefined)) aimSpectrumSensor(spec, x, y);
        if (action === 'shoot') {
          g.setTrigger(true);
          for (let i = 0; i < frames; i++) spec.tick();
          g.setTrigger(false);
          for (let i = 0; i < 10; i++) spec.tick();
        }
      }
      const light = spec.sensorSeesLight();
      return text(
        `Light gun: ${g.wiring ?? 'none'}  aim=${spectrumAim(spec)}  trigger=${g.triggerPulled ? 'pulled' : 'released'}  light=${light ? 'yes' : 'no'}\n` +
        `Pins now: aux=${h8(g.auxPins(light))}  ear=${g.earLevel(light)}  kempston=${h8(g.kempstonByte(light))}  sinclair=${h8(0xFF & ~g.sinclairBits(light))}`
      );
    },
  );

  /** The `lightgun` tool on a machine whose gun has a joystick plug. */
  function joystickPortGun(action: string, gun: string | undefined, x: number | undefined, y: number | undefined, frames: number) {
    const machine = activeCpc() ?? activeMsx() ?? activeAtari();
    const types = machine?.descriptor.ui.lightSensorTypes?.map(t => t.id) ?? [];
    if (!machine || types.length === 0) return text('No light gun or pen fits this machine.');
    if (action === 'fit') {
      if (gun === undefined || (gun !== 'none' && !types.includes(gun))) return text(`Say what to plug in: ${types.join(', ')} or none.`);
      if ('lightGun' in machine) machine.lightGun.fit(gun);
      else machine.gunstick.fitted = gun !== 'none';
    }
    const sensor = 'lightGun' in machine ? machine.lightGun : machine.gunstick;
    const { frameWidth: w, frameHeight: h } = machine;
    if (action === 'aim' || (action === 'shoot' && x !== undefined && y !== undefined)) {
      sensor.aim(x === undefined || y === undefined ? null : { x: (x + 0.5) / w, y: (y + 0.5) / h });
    }
    if (action === 'shoot') {
      if (!sensor.fitted) return text('No light gun plugged in. Use action=fit first.');
      sensor.setTrigger(true);
      for (let i = 0; i < frames; i++) machine.tick();
      sensor.setTrigger(false);
      for (let i = 0; i < 10; i++) machine.tick();
    }
    const at = sensor.onScreen ? `(${Math.floor(sensor.aimX * w)}, ${Math.floor(sensor.aimY * h)}) of ${w}x${h}` : 'away from the screen';
    const beam = 'lightGun' in machine ? `  PENH=${h8(machine.antic.penH)}  PENV=${h8(machine.antic.penV)}` : '';
    return text(`Light gun: ${sensor.fitted ? 'plugged in' : 'none'}  aim=${at}  trigger=${sensor.triggerPulled ? 'pulled' : 'released'}${beam}`);
  }

  /** Point the Spectrum's gun or pen at a display pixel, or away from the screen. */
  function aimSpectrumSensor(spec: Spectrum, x: number | undefined, y: number | undefined): void {
    const { ula } = spec;
    spec.lightSensor.aim(x === undefined || y === undefined ? null : {
      x: (ula.borderLeft + x + 0.5) / ula.logicalWidth,
      y: (ula.borderTop + y + 0.5) / ula.screenHeight,
    });
  }

  /** Where the Spectrum's gun or pen points, in display pixels. */
  function spectrumAim({ lightSensor: g, ula }: Spectrum): string {
    return g.onScreen
      ? `(${Math.floor(g.aimX * ula.logicalWidth) - ula.borderLeft}, ${Math.floor(g.aimY * ula.screenHeight) - ula.borderTop})`
      : 'away from the screen';
  }

  server.registerTool(
    'lightpen',
    {
      description: 'Plug in and aim a light pen: the Vectrex\'s, or either dk\'tronics pen on a Spectrum (not the Timex models). "fit" plugs it in. On the Vectrex give port: 2 for Art Master, Animaction, Melody Master and Mail Plane, 1 for Engine Analyzer, 0 to unplug it. On the Spectrum give pen: expansion (port 0x3F bit 0, software v4.0/v4.1), ear (tape socket, port 0xFE bit 6, MK2/3 software) or none. "aim" holds it to a pixel (of the 640x800 screen on the Vectrex, of the 256x192 display on the Spectrum), or takes it away when x and y are left out. It has no switch: software sees it whenever the beam draws under it, and picks with a key or button. "status" shows where it is and what it reports.',
      inputSchema: {
        action: z.enum(['fit', 'aim', 'status']).describe('Action to perform'),
        port: z.number().int().min(0).max(2).optional().describe('Vectrex controller port (fit): 1, 2, or 0 to unplug'),
        pen: z.enum(['expansion', 'ear', 'none']).optional().describe('Spectrum pen to plug in (fit)'),
        x: z.number().min(-48).max(639).optional().describe('Screen column to aim at'),
        y: z.number().min(-48).max(799).optional().describe('Screen row to aim at, from the top'),
      },
    },
    async ({ action, port, pen: spectrumPen, x, y }) => {
      const spec = activeSpectrum();
      if (spec) {
        const g = spec.lightSensor;
        if (action === 'fit') {
          if (spectrumPen === undefined) return text('Say which pen to plug in: expansion, ear or none.');
          const wiring = lightSensorWiring({ expansion: 'dktronics-port', ear: 'dktronics-ear', none: 'none' }[spectrumPen], spec.model);
          if (spectrumPen !== 'none' && wiring === null) return text(`The ${spec.model} has nowhere to plug in a light pen.`);
          g.wiring = wiring;
        } else if (action === 'aim') {
          aimSpectrumSensor(spec, x, y);
        }
        const light = spec.sensorSeesLight();
        return text(`Light pen: ${g.wiring ?? 'none'}  aim=${spectrumAim(spec)}  sees light=${light ? 'yes' : 'no'}`);
      }
      const m = activeVectrex();
      if (!m) return text('The light pens are Vectrex and Spectrum accessories — not available on this machine.');
      if (action === 'fit') {
        if (port === undefined) return text('Say which port: 1, 2, or 0 to unplug it.');
        m.plugLightPen(port === 0 ? null : port === 1 ? 0 : 1);
      } else if (action === 'aim') {
        const here = x !== undefined && y !== undefined;
        m.services.input.lightSensor.aim(here ? { x: (x + 0.5) / m.frameWidth, y: (y + 0.5) / m.frameHeight } : null);
      }
      const pen = m.lightPen;
      const at = pen.onScreen
        ? `(${Math.floor((pen.x + 1) * m.frameWidth / 2)}, ${Math.floor(m.frameHeight / 2 - pen.y * m.frameWidth / 2)})`
        : 'away from the screen';
      return text(`Light pen: ${pen.port === null ? 'not plugged in' : `port ${pen.port + 1}`}  aim=${at}  sees light=${pen.low ? 'yes' : 'no'}  button lines=${h8(m.psg.buttonLines)}`);
    },
  );

  server.registerTool(
    'specdrum',
    { description: 'Fit/remove the Cheetah SpecDrum 8-bit DAC (port 0xDF, write-only; any Spectrum model). No ROM or reset needed. Status reports the last DAC code written.', inputSchema: { action: z.enum(['on', 'off', 'status']).describe('Action to perform') } },
    async ({ action }) => {
      const spec = activeSpectrum();
      if (!spec) return text('The SpecDrum is a Spectrum peripheral — not available on this machine.');
      const drum = spec.specdrum;

      if (action === 'on') spec.setSpecdrumFitted(true);
      else if (action === 'off') spec.setSpecdrumFitted(false);

      return text(
        `SpecDrum: ${drum.enabled ? 'ON' : 'OFF'}  dacCode=${h8(drum.dac.code)}  signed=${drum.signedLevel.toFixed(3)}  ` +
        `writesThisFrame=${spec.activity.specdrumWrites}  volume=${(spec.mixer.auxGain * 100).toFixed(0)}%`
      );
    },
  );

  server.registerTool(
    'saa1099',
    { description: 'Fit/remove the SAA1099 sound card (register select on port 0x01FF, data on 0x00FF; any Spectrum but the Timex models). No ROM or reset needed, but the chip is only clocked once software sends 0xF6 to port 0xFFFD. chip_state shows its registers.', inputSchema: { action: z.enum(['on', 'off', 'status']).describe('Action to perform') } },
    async ({ action }) => {
      const spec = activeSpectrum();
      if (!spec) return text('The SAA1099 card is a Spectrum peripheral — not available on this machine.');
      if (action !== 'status') spec.setSaaCardFitted(action === 'on');
      const card = spec.saaCard;
      if (action === 'on' && !card.fitted) return text(`The SAA1099 card cannot be fitted to a Timex machine (current: ${spec.model}).`);
      return text(
        `SAA1099 card: ${card.fitted ? 'ON' : 'OFF'}  clock=${card.clocked ? 'running' : 'stopped'}  ` +
        `writesThisFrame=${spec.activity.saaWrites}  volume=${(spec.mixer.boardGain * 100).toFixed(0)}%`
      );
    },
  );

  server.registerTool(
    'uspeech',
    { description: 'Enable/disable the Currah µSpeech speech synthesiser (16K/48K/128K/+2). Loads its ROM and the SP0256-AL2 allophone ROM and resets; the unit pages in on the frame interrupt. Status shows the speech chip\'s LRQ state and the last allophone sent. Actions: "on", "off", "status".', inputSchema: { action: z.enum(['on', 'off', 'status']).describe('Action to perform') } },
    async ({ action }) => {
      const spec = activeSpectrum();
      if (!spec) return text('The Currah µSpeech is a Spectrum peripheral — not available on this machine.');
      const u = spec.currah;

      if (action === 'status') {
        return text(
          `Currah µSpeech: ${u.enabled ? 'ON' : 'OFF'}  romLoaded=${u.romLoaded}  speechRomLoaded=${u.speechRomLoaded}  pagedIn=${u.pagedIn}\n` +
          `SP0256: ready=${u.chip.ready}  idle=${u.chip.idle}  pitch=${u.highPitch ? 'high' : 'low'}  ` +
          `commandsAccepted=${u.accepted}  lastAllophone=${u.lastCommand < 0 ? '-' : h8(u.lastCommand)}\n` +
          `Model: ${spec.model}  RAMTOP=${h16(spec.memory.readByte(0x5CB2) | (spec.memory.readByte(0x5CB3) << 8))}`
        );
      }

      if (action === 'off') {
        u.pageOut(spec.memory);
        u.enabled = false;
        spec.reset();
        return text('Currah µSpeech removed. Machine reset.');
      }

      // action === 'on'
      if (!isUspeechCapable(spec.model)) return text(`The µSpeech fits the 16K/48K/128K/+2 only (current: ${spec.model}). Use the model tool to switch.`);
      try {
        if (!u.romLoaded) u.loadROM(await fetchUspeechRom());
        if (!u.speechRomLoaded) u.loadSpeechROM(await fetchSp0256Rom());
      } catch (err) {
        return text(`Failed to load the µSpeech ROMs: ${err}`);
      }
      u.enabled = true;
      spec.reset();
      return text('Currah µSpeech enabled. Machine reset; its ROM pages in on the first interrupt (RAMTOP drops by 256 bytes for its speech buffer).');
    },
  );

  server.registerTool(
    'einsteinspeech',
    {
      description: 'Plug in, remove, or inspect the J&K speech synthesiser on the user I/O socket of a Tatung Einstein TC-01 (SP0256-AL2 on port B of the PIO, 0x32/0x33). Loads the allophone ROM; no reset is needed. Status shows whether it is speaking (PB6) and the last sound taken.',
      inputSchema: { action: z.enum(['on', 'off', 'status']).describe('Action to perform') },
    },
    async ({ action }) => {
      const unit = activeEinstein()?.speech;
      if (!unit) return text('The speech synthesiser is a Tatung Einstein TC-01 peripheral.');
      if (action === 'on' && !unit.chip.romLoaded) {
        try {
          unit.loadRom(await fetchSp0256Rom());
        } catch (err) {
          return text(`Failed to load the SP0256-AL2 ROM: ${err}`);
        }
      }
      if (action !== 'status') activeEinstein()?.setSpeech(action === 'on');
      return text(`Einstein speech synthesiser: ${unit.fitted ? 'ON' : 'OFF'}` + (unit.fitted
        ? `  speaking=${!unit.chip.idle}  soundWaiting=${!unit.chip.ready}  soundsTaken=${unit.accepted}  last=${unit.lastSound < 0 ? '-' : unit.lastSound}`
        : ''));
    },
  );

  server.registerTool(
    'vtx5000',
    { description: 'Enable/disable the VTX-5000 Viewdata/Prestel modem (48K only). Loads the ROM overlay and resets the machine.', inputSchema: { action: z.enum(['on', 'off', 'status']).describe('Action to perform') } },
    async ({ action }) => {
      const spec = activeSpectrum();
      if (!spec) return text('The VTX-5000 is a Spectrum peripheral — not available on the CPC.');
      const vtx = spec.vtx5000;

      if (action === 'status') {
        return text(
          `VTX-5000: ${vtx.enabled ? 'ON' : 'OFF'}  romLoaded=${vtx.romLoaded}  romSize=${vtx.romSize}\n` +
          `8251: vtxRomPaged=${vtx.vtxRomPaged}  status=${h8(vtx.readStatus())}  dsr=${vtx.dsr}\n` +
          `Model: ${spec.model}  (only supported on 48K)\n` +
          `[0x0000]=${h8(spec.memory.readByte(0x0000))}  [0x1FFF]=${h8(spec.memory.readByte(0x1FFF))}  [0x2000]=${h8(spec.memory.readByte(0x2000))}`
        );
      }

      if (action === 'off') {
        vtx.enabled = false;
        spec.memory.applyBanking();
        spec.cpu.pc = 0;
        return text('VTX-5000 disabled. Memory restored to Spectrum ROM. PC=0000');
      }

      // action === 'on'
      if (spec.model !== 'zx48k') return text('VTX-5000 only supported on 48K model. Use model tool to switch.');
      vtx.enabled = true;
      if (!vtx.romLoaded) {
        try {
          const data = await fetchVTXRom();
          vtx.loadROM(data);
        } catch (err) {
          vtx.enabled = false;
          return text(`Failed to load VTX-5000 ROM: ${err}`);
        }
      }
      // reset() will call vtx.applyROM() internally since enabled+romLoaded are both true
      spec.reset();
      return text(
        `VTX-5000 enabled (ROM: ${vtx.romSize} bytes). Machine reset.\n` +
        `[0x0000]=${h8(spec.memory.readByte(0x0000))}  [0x1FFF]=${h8(spec.memory.readByte(0x1FFF))}  [0x2000]=${h8(spec.memory.readByte(0x2000))}\n` +
        `PC=${h16(spec.cpu.pc)}`
      );
    },
  );

  server.registerTool(
    'plusd',
    { description: 'Enable/disable the MGT +D disk interface (48K/128K/+2). Loads the G+DOS ROM and resets so the +D boots. Actions: "on", "off", "status".', inputSchema: { action: z.enum(['on', 'off', 'status']).describe('Action to perform') } },
    async ({ action }) => {
      const spec = activeSpectrum();
      if (!spec) return text('The +D is a Spectrum peripheral — not available on the CPC.');
      const pd = spec.mgtPlusD;

      if (action === 'status') {
        return text(
          `MGT +D: ${pd.enabled ? 'ON' : 'OFF'}  romLoaded=${pd.romLoaded}  pagedIn=${pd.pagedIn}  systemFallback=${pd.canSupplySystem}\n` +
          `WD1772: track=${pd.fdc.currentTrack} drive=${pd.fdc.currentUnit} side=${pd.fdc.side} status=${h8(pd.fdc.readStatus())}\n` +
          `Model: ${spec.model}\n` +
          `[0x0000]=${h8(spec.memory.readByte(0x0000))} [0x1FFF]=${h8(spec.memory.readByte(0x1FFF))} [0x2000]=${h8(spec.memory.readByte(0x2000))}  PC=${h16(spec.cpu.pc)}`
        );
      }

      if (action === 'off') {
        if (pd.pagedIn) pd.pageOut(spec.memory);
        pd.enabled = false;
        spec.reset();
        return text('MGT +D disabled. Machine reset.');
      }

      // action === 'on'
      if (!isPlusDCapable(spec.model)) return text(`+D supported on zx48k/zx128k/zx128kplus2 only (current: ${spec.model}). Use the model tool to switch.`);
      pd.enabled = true;
      if (!pd.romLoaded) {
        try {
          const data = await fetchPlusDRom();
          pd.loadROM(data);
        } catch (err) {
          pd.enabled = false;
          return text(`Failed to load +D ROM: ${err}`);
        }
      }
      // Optional: the G+DOS system file disks without one of their own boot from.
      if (pd.systemFile === null) {
        try { pd.loadSystemFile(await fetchPlusDSystemFile()); } catch { /* boots as hardware does */ }
      }
      spec.reset(); // pages the +D shadow ROM in so G+DOS boots
      return text(
        `MGT +D enabled (ROM ${pd.rom.length} bytes, ` +
        `${pd.canSupplySystem ? 'fallback G+DOS system file ready' : 'no fallback system file'}). Machine reset.\n` +
        `pagedIn=${pd.pagedIn}  [0x0000]=${h8(spec.memory.readByte(0x0000))} [0x1FFF]=${h8(spec.memory.readByte(0x1FFF))}  PC=${h16(spec.cpu.pc)}`
      );
    },
  );

  server.registerTool(
    'betadisk',
    { description: 'Enable/disable the Beta Disk interface / TR-DOS (48K/128K/+2). Loads the 16KB TR-DOS ROM; it maps itself in via the 0x3Dxx trap. Mutually exclusive with the +D and Interface 1. Actions: "on", "off", "status".', inputSchema: { action: z.enum(['on', 'off', 'status']).describe('Action to perform') } },
    async ({ action }) => {
      const spec = activeSpectrum();
      if (!spec) return text('The Beta Disk is a Spectrum peripheral — not available on the CPC.');
      const bd = spec.betaDisk;

      if (action === 'status') {
        return text(
          `Beta Disk: ${bd.enabled ? 'ON' : 'OFF'}  romLoaded=${bd.romLoaded}  pagedIn=${bd.pagedIn}\n` +
          `WD1793: track=${bd.fdc.currentTrack} drive=${bd.fdc.currentUnit} side=${bd.fdc.side} status=${h8(bd.fdc.readStatus())}\n` +
          `Model: ${spec.model}  PC=${h16(spec.cpu.pc)}`
        );
      }

      if (action === 'off') {
        if (bd.pagedIn) bd.pageOut(spec.memory);
        bd.enabled = false;
        spec.reset();
        return text('Beta Disk disabled. Machine reset.');
      }

      // action === 'on'
      if (!isBetaDiskCapable(spec.model)) return text(`Beta Disk supported on zx48k/zx128k/zx128kplus2 only (current: ${spec.model}). Use the model tool to switch.`);
      // Mutually exclusive with the +D / Interface 1 (all overlay slot 0).
      if (spec.mgtPlusD.pagedIn) spec.mgtPlusD.pageOut(spec.memory);
      spec.mgtPlusD.enabled = false;
      if (spec.interface1.pagedIn) spec.interface1.pageOut(spec.memory);
      spec.interface1.enabled = false;
      bd.enabled = true;
      if (!bd.romLoaded) {
        try {
          const data = await fetchBetaDiskRom();
          bd.loadROM(data);
        } catch (err) {
          bd.enabled = false;
          return text(`Failed to load TR-DOS ROM: ${err}`);
        }
      }
      spec.reset(); // TR-DOS pages in on the 0x3Dxx trap once BASIC enters it
      return text(
        `Beta Disk enabled (TR-DOS ROM ${bd.rom.length} bytes). Machine reset.\n` +
        `Enter TR-DOS with: RANDOMIZE USR 15616\n` +
        `pagedIn=${bd.pagedIn}  PC=${h16(spec.cpu.pc)}`
      );
    },
  );

  server.registerTool(
    'c64drive',
    {
      description: 'Fit, remove, or inspect the Commodore disk drives of the 64, 128, Plus/4 or C16 (the 128 defaults to a 1571): up to four, devices 8 to 11, each its own 6502 running the DOS ROM. A 1541 (the default; .d64/.g64 disks: 6522 pair, GCR heads), a 1541-II (the same drive with the later, corrected DOS ROM), a 1571 (the same with two heads and a 2 MHz mode: .d71 as well), a 1581 (.d81 3.5" disks: 6526 and WD1770) or, on a Plus/4 or C16 and only as device 8 or 9, a 1551 (the 1541\'s disks at 2 MHz, on the expansion port instead of the serial bus). "on" with model fits one drive; with models (a list of one to four, device 8 first) it fits that set, and a drive already in its place with the same model keeps its disk. Mount disks with the load tool (drive "0"-"3" or "A"-"D" picks the device), LOAD"$",8 to list one, and read a drive with chip_state chip "drive" (device 8) or "drive9", "drive10", "drive11".',
      inputSchema: {
        action: z.enum(['on', 'off', 'status']).describe('Action to perform'),
        model: z.enum(CBM_DRIVE_MODELS).optional().describe('One drive of this model for "on" (default: the one already set up, else 1541)'),
        models: z.array(z.enum(CBM_DRIVE_MODELS)).min(1).max(4).optional().describe('The drives for "on", device 8 first'),
      },
    },
    async ({ action, model, models }) => {
      const host = activeCbmDriveHost();
      if (!host) return text('The disk drives are Commodore 64, 128, Plus/4, C16 and PET peripherals.');
      const describe = (): string => {
        if (host.drives.length === 0) return 'Commodore disk drives: OFF';
        return host.drives.map((d, i) => [
          `Device ${8 + i}: ${d.model} drive  dosRom=${d.hasRom ? 'loaded' : 'MISSING'}  PC=${h16(d.cpu.pc)}`,
          `  disk: ${d.loaded ? `${d.mediaName || 'unnamed'}${d.writeProtected ? ' (write protected)' : ''}${d.dirty ? ' (modified)' : ''}` : 'none'}`,
          `  track ${d.currentTrack}  motor ${d.motorOn ? 'on' : 'off'}  LED ${d.ledOn ? 'on' : 'off'}`,
        ].join('\n')).join('\n');
      };
      if (action === 'status') return text(describe());
      if (action === 'off') {
        host.installDrive(null);
        return text('Disk drives removed.');
      }
      const want = models ?? [model ?? host.driveModels[0] ?? host.iec.defaultModel];
      const misfit = want.findIndex((w, i) => !host.iec.canFit(w, i));
      if (misfit >= 0) return text(`A ${want[misfit]} cannot be device ${8 + misfit} here: a 1551 needs a Plus/4 or C16, and is device 8 or 9; a 2031 needs a PET, and a PET takes nothing else.`);
      try {
        host.fitDrives(want);
        for (const m of new Set(want)) {
          if (host.drives.some(d => d.model === m && !d.hasRom)) {
            host.installDriveRom(m, await fetchRomSource(CBM_DRIVE_ROM_SOURCES[m]));
          }
        }
      } catch (err) {
        return text(`Failed to load a DOS ROM: ${err}`);
      }
      return text(describe());
    },
  );

  server.registerTool(
    'c64sid',
    {
      description: 'Show or choose the SID of the Commodore 64 or 128: the original MOS 6581 (S-curve filter, a DC level that the volume register scales, so volume-only sample playback is audible) or the later 8580 of the C64C (centred, linear filter, no DC level). Takes effect at once and keeps the registers; read the chip with chip_state chip "sid".',
      inputSchema: {
        model: z.enum(['6581', '8580']).optional().describe('The chip to fit (omit to show the current one)'),
      },
    },
    async ({ model }) => {
      const c64 = activeCbm64();
      if (!c64) return text('The SID model is a Commodore 64 and 128 option.');
      if (model) c64.sid.setModel(model);
      return text(`C64 SID: MOS ${c64.sid.model}`);
    },
  );

  server.registerTool(
    'sf7000',
    {
      description: 'Fit, remove, or inspect the SF-7000 on a Sega SC-3000: a 3" disk drive (uPD765A) and 64K of RAM in the cartridge slot, in place of the BASIC cartridge. Fitting it loads its start-up ROM and resets the machine, which then starts from the disk; mount one with the load tool.',
      inputSchema: {
        action: z.enum(['on', 'off', 'status']).describe('Action to perform'),
      },
    },
    async ({ action }) => {
      const m = activeSg1000();
      if (!m || !isSc3000(m.model)) return text('The SF-7000 is an SC-3000 peripheral.');
      const unit = m.sf7000;
      if (action === 'status') {
        return text(`SF-7000: ${unit.fitted ? 'ON' : 'OFF'}` + (unit.fitted
          ? `  0000-3FFF=${unit.romPaged ? 'ROM' : 'RAM'} motor=${unit.motorOn}  A: ${unit.fdc.getDiskImage(0) ? 'disk' : 'empty'}  fdc track=${unit.fdc.getUnitTrack(0)}`
          : ''));
      }
      if (action === 'on' && !unit.rom) {
        try {
          unit.loadRom(await fetchRomSource(SF7000_ROM));
        } catch (err) {
          return text(`Failed to load the SF-7000 ROM: ${err}`);
        }
      }
      m.setSf7000(action === 'on');
      if (action === 'off') m.loadROM(state.romData);   // BASIC goes back in the slot
      m.reset();
      return text(`SF-7000 ${action === 'on' ? 'fitted' : 'removed'}. Machine reset.`);
    },
  );

  server.registerTool(
    'msxdisk',
    {
      description: 'Fit, remove, or inspect the MSX floppy disk interface (WD2793 + Disk BASIC ROM in slot 3, drives A:/B:). Fitting it loads the Disk BASIC ROM and resets the machine so the BIOS finds it; mount disks with the load tool.',
      inputSchema: {
        action: z.enum(['on', 'off', 'status']).describe('Action to perform'),
      },
    },
    async ({ action }) => {
      const msx = activeMsx();
      if (!msx) return text('The floppy disk interface is an MSX peripheral.');
      const di = msx.diskIf;
      if (action === 'status') {
        const drive = (u: number) => msx.fdc.getDiskImage(u) ? 'disk' : 'empty';
        return text(
          `MSX disk interface: ${msx.floppyEnabled ? 'ON' : 'OFF'}  romLoaded=${di.romLoaded}` +
          (di.romLoaded ? ` (${di.romSize} bytes, ${di.layout} layout)` : '') + '\n' +
          `A: ${drive(0)}  B: ${drive(1)}  selected=${di.selectedDrive} motor=${di.motorOn}  ` +
          `fdc track=${msx.fdc.getUnitTrack(di.selectedDrive)}`,
        );
      }
      if (action === 'off') {
        if (msx.config.hasFDC) return text('This MSX has its disk controller built in.');
        msx.setFloppyEnabled(false);
        msx.reset();
        return text('MSX disk interface removed. Machine reset.');
      }
      if (!di.romLoaded) {
        try {
          msx.loadDiskRom(await fetchMsxDiskRom());
        } catch (err) {
          return text(`Failed to load the MSX Disk BASIC ROM: ${err}`);
        }
      }
      msx.setFloppyEnabled(true);
      msx.reset();
      return text(
        `MSX disk interface fitted (Disk BASIC ROM ${di.romSize} bytes, ${di.layout} register layout). Machine reset.\n` +
        `PC=${h16(msx.cpu.pc)}`,
      );
    },
  );

  server.registerTool(
    'mtx80column',
    {
      description: 'Enable, disable, or inspect the Memotech FDX 6845-based 80-column display.',
      inputSchema: {
        action: z.enum(['on', 'off', 'status']).describe('Action to perform'),
      },
    },
    async ({ action }) => {
      const mtx = activeMtx();
      if (!mtx) return text('The FDX 80-column display is a Memotech MTX peripheral.');
      if (action === 'status') {
        return text(
          `FDX 80-column display: ${mtx.column80.enabled ? 'ON' : 'OFF'}  ` +
          `${mtx.frameWidth}x${mtx.frameHeight}  ` +
          `CRTC R12:R13=${h8(mtx.column80.crtc.regs[12])}:${h8(mtx.column80.crtc.regs[13])}`,
        );
      }
      mtx.set80ColumnEnabled(action === 'on');
      return text(`FDX 80-column display ${action === 'on' ? 'enabled' : 'disabled'}.`);
    },
  );

  server.registerTool(
    'mtx512kram',
    {
      description: 'Enable, disable, or inspect the Memotech 512 KiB SDX/FDX RAM expansion.',
      inputSchema: {
        action: z.enum(['on', 'off', 'status']).describe('Action to perform'),
      },
    },
    async ({ action }) => {
      const mtx = activeMtx();
      if (!mtx) return text('The 512 KiB RAM expansion is for the Memotech MTX.');
      if (action === 'status') {
        return text(
          `512 KiB RAM expansion: ${mtx.memory.ramExpansion512kEnabled ? 'ON' : 'OFF'}  ` +
          `total=${mtx.memory.ramSizeBytes / 1024} KiB  model=${mtx.model}`,
        );
      }
      mtx.set512kRamEnabled(action === 'on');
      mtx.reset();
      return text(
        `512 KiB RAM expansion ${action === 'on' ? 'enabled' : 'disabled'}; ` +
        `${mtx.memory.ramSizeBytes / 1024} KiB total. Machine reset.`,
      );
    },
  );

  server.registerTool(
    'colecoports',
    {
      description: 'Choose or inspect what is plugged into the ColecoVision: the memory expansion (auto, none, ram24k, or sgm for the Super Game Module) and the controllers (auto goes by the cartridge). With turn_x and turn_y, turns the roller, ball or wheel by that many steps, right and down positive.',
      inputSchema: {
        expansion: z.enum(['auto', 'none', 'ram24k', 'sgm']).optional().describe('Memory expansion to fit; a change restarts the console'),
        controllers: z.enum(['auto', 'none', 'hand', 'super-action', 'roller', 'wheel']).optional().describe('Controllers to plug in'),
        turn_x: z.number().int().optional().describe('Steps to turn right (negative: left)'),
        turn_y: z.number().int().optional().describe('Steps to roll down (negative: up)'),
      },
    },
    async ({ expansion, controllers, turn_x, turn_y }) => {
      const cv = activeColecovision();
      if (!cv) return text('This is for the ColecoVision.');
      const was = cv.memory.expansion;
      if (expansion) cv.setExpansion(expansion);
      if (controllers) cv.setControllers(controllers);
      if (turn_x || turn_y) cv.controllers.turn(turn_x ?? 0, turn_y ?? 0);
      const now = cv.memory.expansion;
      return text(`Expansion: ${now}${now === was ? '' : ' (machine reset)'}  controllers: ${cv.controllers.kind}`);
    },
  );

  server.registerTool(
    'mtxcpm',
    {
      description: 'Enable, disable, or inspect the Memotech MTX512/RS128 CP/M hardware profile.',
      inputSchema: {
        action: z.enum(['on', 'off', 'status']).describe('Action to perform'),
      },
    },
    async ({ action }) => {
      const mtx = activeMtx();
      if (!mtx) return text('The CP/M hardware profile is for the Memotech MTX.');
      if (action === 'status') {
        return text(
          `MTX CP/M system: ${mtx.cpmSystemEnabled ? 'ON' : 'OFF'}  ` +
          `model=${mtx.model}  80-column=${mtx.column80.enabled ? 'ON' : 'OFF'}`,
        );
      }
      if (action === 'on' && mtx.model === 'mtx500') {
        return text('MTX CP/M requires an MTX512 or RS128. Use the model tool to switch first.');
      }
      mtx.setCpmSystemEnabled(action === 'on');
      if (action === 'on' && !mtx.services.disks.drives[0].loaded) {
        const request = mtx.services.disks.bootDisk;
        if (!request) return text('MTX CP/M system disk is not configured.');
        try {
          const response = await fetch(request.source);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const data = new Uint8Array(await response.arrayBuffer());
          mtx.services.disks.insert('a', request.parse(data), '');
        } catch (err) {
          mtx.setCpmSystemEnabled(false);
          return text(`Failed to load the public MTX CP/M system disk: ${err}`);
        }
      }
      if (
        action === 'off' &&
        mtx.services.disks.drives[0].loaded &&
        mtx.services.disks.drives[0].mediaName === ''
      ) {
        mtx.services.disks.eject('a');
      }
      mtx.reset();
      return text(
        `MTX CP/M system ${action === 'on' ? 'enabled' : 'disabled'}. ` +
        `${action === 'on' ? 'System disk mounted in drive B:. ' : ''}Machine reset.`,
      );
    },
  );

  server.registerTool(
    'electronexp',
    {
      description: 'Fit, remove, or inspect the Acorn Electron expansions (the model must be electron). The Plus 1 adds the cartridge slot, printer port and analogue joysticks; the Plus 3 adds the WD1770 disc interface with ADFS and two drives; dfs swaps the Plus 3\'s ADFS ROM for the ACP 1770 DFS so .ssd/.dsd discs work. Each loads a ROM at build time, so fitting one rebuilds the machine (and, with nothing mounted, resets it). Fitting the Plus 3 is what makes `load` accept .adf/.adl/.ssd/.dsd/.img/.hfe/.scp discs; fitting the Plus 1 is what makes it accept .rom cartridges.',
      inputSchema: {
        plus1: z.boolean().optional().describe('Fit (true) or remove (false) the Plus 1'),
        plus3: z.boolean().optional().describe('Fit (true) or remove (false) the Plus 3'),
        dfs: z.boolean().optional().describe('Run the Plus 3\'s drives as DFS (true) or ADFS (false)'),
      },
    },
    async ({ plus1, plus3, dfs }) => {
      const m = activeElectron();
      if (!m) return text('The Plus 1 and Plus 3 are Acorn Electron expansions — switch to the electron model first.');
      // Read the state off whichever machine is live: initMachine below replaces
      // it, so re-narrow rather than closing over the old instance.
      const describe = (machine = activeElectron()!): string => {
        const drives = machine.plus3Fitted
          ? `  drives=${machine.driveCount}  filing system=${machine.dfsFitted ? 'DFS' : 'ADFS'}`
          : '';
        return `Electron: Plus 1 ${machine.plus1Fitted ? 'ON' : 'OFF'}${machine.plus1Fitted ? ` (cartridge: ${machine.cartridgeName || 'none'})` : ''}  Plus 3 ${machine.plus3Fitted ? 'ON' : 'OFF'}${drives}`;
      };
      if (plus1 === undefined && plus3 === undefined && dfs === undefined) return text(describe(m));
      const wantPlus1 = plus1 ?? m.plus1Fitted;
      const wantPlus3 = plus3 ?? m.plus3Fitted;
      // DFS needs the Plus 3 (it swaps its ADFS ROM); without it the flag is
      // meaningless, so the machine's own rules settle what sticks.
      const wantDfs = dfs ?? m.dfsFitted;
      if (wantPlus1 === m.plus1Fitted && wantPlus3 === m.plus3Fitted && (!wantPlus3 || wantDfs === m.dfsFitted)) {
        return text(`Already set. ${describe(m)}`);
      }
      const msg = await initMachine('electron', {
        electronPlus1: wantPlus1,
        electronPlus3: wantPlus3,
        electronDfs: wantDfs,
      });
      return text(`${describe()}\n${msg}`);
    },
  );

  server.registerTool(
    'ocr',
    { description: 'Read text from the active display. ZX80/ZX81 decode their 32x24 display file; bitmap machines use OCR. mode: auto (default) | 32x24 | 51x24 (CP/M Plus) | 64x24 (Tasword) | 64x24h, 85x24h, 128x24h (Timex hi-res, 512 pixels across) | 128x32 (the Osborne 1\'s whole page, not only the 52 columns on screen).', inputSchema: { mode: z.enum(['auto', '32x24', '51x24', '64x24', '64x24h', '85x24h', '128x24h', '128x32']).optional().describe('Cell grid (default: auto-detect).') } },
    async ({ mode }) => text(state.spec.services.debug.ocr(mode ?? 'auto')),
  );
}
