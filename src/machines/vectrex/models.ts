/**
 * Vectrex models.
 *
 *  - `vectrex`  the GCE Vectrex (1982; Milton Bradley from 1983): a 1.5 MHz
 *               6809, 1K of RAM, a 6522 VIA driving the vector monitor's
 *               analogue board and an AY-3-8912, with Mine Storm built in.
 */

export type VectrexModel = 'vectrex';

export function isVectrexModel(model: string): model is VectrexModel {
  return model === 'vectrex';
}

export interface VectrexModelInfo {
  /** Name shown in the UI. */
  readonly label: string;
  /** System-ROM images on the ROM host, concatenated in order: Mine Storm
   *  ($E000) then the executive ($F000). */
  readonly romSources: readonly string[];
  /** Label for the system-ROM entry in the ROM pane. */
  readonly romLabel: string;
}

const MODEL_INFO: Record<VectrexModel, VectrexModelInfo> = {
  vectrex: {
    label: 'Vectrex',
    romSources: ['vectrex/minestorm-gce-1982.rom', 'vectrex/exec-gce-1982.rom'],
    romLabel: 'System ROM (Mine Storm + executive)',
  },
};

export function vectrexModelInfo(model: string): VectrexModelInfo {
  return MODEL_INFO[isVectrexModel(model) ? model : 'vectrex'];
}
