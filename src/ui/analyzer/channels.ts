/** Which channels the analyzer shows, out of those the running machine has. */

import type { AudioChannel } from '@/machines/machine.ts';

/** The sides, their mix, the sound chip's channels, or those and all the rest. */
export type ChannelMode = 'stereo' | 'mono' | 'chip' | 'all';

export interface ChannelSource {
  readonly name: string;
  /** A number is one of the machine's separate channels. */
  readonly source: 'left' | 'right' | 'mono' | number;
}

const STEREO: readonly ChannelSource[] = [{ name: 'LEFT', source: 'left' }, { name: 'RIGHT', source: 'right' }];
const MONO: readonly ChannelSource[] = [{ name: 'MONO', source: 'mono' }];

/** The choices for a machine with these channels, labelled with their names. */
export function channelModes(channels: readonly AudioChannel[]): { value: ChannelMode; label: string }[] {
  const chip = channels.filter(c => c.chip);
  const modes: { value: ChannelMode; label: string }[] = [
    { value: 'stereo', label: 'Stereo' }, { value: 'mono', label: 'Mono' },
  ];
  if (chip.length > 0) modes.push({ value: 'chip', label: joinNames(chip) });
  // A lone channel is what mono already shows.
  if (channels.length > Math.max(1, chip.length)) modes.push({ value: 'all', label: joinNames(channels) });
  return modes;
}

/** The mode to show for the saved one, which may be from a machine with more. */
export function resolveMode(saved: string, channels: readonly AudioChannel[]): ChannelMode {
  const offered = channelModes(channels).map(m => m.value);
  const wanted: ChannelMode[] = saved === 'chip' ? ['chip', 'all', 'mono']
    : saved === 'all' ? ['all', 'chip', 'mono']
    : saved === 'mono' ? ['mono'] : ['stereo'];
  return wanted.find(m => offered.includes(m))!;
}

export function channelSources(mode: ChannelMode, channels: readonly AudioChannel[]): readonly ChannelSource[] {
  if (mode === 'stereo') return STEREO;
  if (mode === 'mono') return MONO;
  return channels.map((c, source) => ({ name: c.name, source })).filter((_, i) => mode === 'all' || channels[i].chip);
}

/** 'A-B-C-Beeper', 'Tone 1-2-3-Noise': a word that repeats is given once. */
function joinNames(channels: readonly AudioChannel[]): string {
  let last = '';
  return channels.map(({ name }) => {
    const [word, ...rest] = name.split(' ').map(w => (w.length > 3 ? w[0] + w.slice(1).toLowerCase() : w));
    const repeated = rest.length > 0 && word === last;
    last = word;
    return repeated ? rest.join(' ') : [word, ...rest].join(' ');
  }).join('-');
}
