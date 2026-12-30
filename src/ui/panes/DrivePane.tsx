import { Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CardDrive } from '@/ui/panes/CardDrive.tsx';
import { DropDownMenuButton } from '@/ui/components/DropDownMenuButton.tsx';
import { HiOutlineEllipsisVertical, HiOutlineDocumentPlus, HiOutlineArrowDownTray, HiOutlineArrowPath } from 'solid-icons/hi';
import { machine } from '@/shell/context.ts';
import { switchModel } from '@/shell/lifecycle.ts';
import {
  ejectDisk, loadFile, insertBlankDisk, saveDisk,
  ejectPlusDDisk, insertBlankPlusDDisk, savePlusDDisk,
  ejectBetaDiskDisk, insertBlankBetaDiskDisk, saveBetaDiskDisk, flipDisk,
  addBuiltinDrive, removeBuiltinDrive, setBuiltinDriveModel,
} from '@/shell/media.ts';
import { applyDisplaySettings } from '@/shell/settings.ts';
import {
  driveAStatus, driveBStatus,
  currentDiskName, currentDiskNameB, currentDiskInfo, currentDiskInfoB,
  currentDiskNameC, currentDiskNameD, currentDiskInfoC, currentDiskInfoD,
  driveCStatus, driveDStatus, diskSideA, diskSideB,
} from '@/state/disk-state.ts';
import { currentModel } from '@/state/machine-state.ts';
import {
  diskSoundA, setDiskSoundA, diskSoundB, setDiskSoundB,
  writeProtectA, setWriteProtectA, writeProtectB, setWriteProtectB,
  driveBForceReady, setDriveBForceReady, diskRealTiming, setDiskRealTiming,
  diskSoundC, setDiskSoundC, diskSoundD, setDiskSoundD,
  writeProtectC, setWriteProtectC, writeProtectD, setWriteProtectD,
  plusDEnabled, betaDiskEnabled, tapeTurbo, setTapeTurbo,
  persistSetting, resetSettingsGroup, driveCountFor, setDriveCountFor, driveModelsFor,
} from '@/store/settings.ts';
import { isPlusDCapable, isBetaDiskCapable, hasBuiltinBetaDisk } from '@/models.ts';
import { machineCaps, machineDescriptor } from '@/state/machine-caps.ts';
import { DISK_FORMATS, formatLabel, createBlankDisk } from '@/media/floppy/dsk.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { createBlankHfe } from '@/media/floppy/hfe.ts';
import { formattedDragonDisk } from '@/media/floppy/dragon-disk.ts';
import { blankCocoDisk, formattedCocoDisk } from '@/media/floppy/coco-disk.ts';
import { blankC64Disk, blankC64Disk71, c64DiskImage } from '@/media/floppy/c64-disk.ts';
import { blankD81 } from '@/media/floppy/c64-d81.ts';
import { blankLdfDisk } from '@/media/floppy/ldf-image.ts';
import { blankFatImage } from '@/media/floppy/fat-image.ts';
import { blankSsd } from '@/media/floppy/ssd.ts';
import { blankMsxDisk } from '@/media/floppy/msx-disk.ts';
import { blankAdfs } from '@/media/floppy/adfs.ts';
import type { DriveStatus } from '@/state/disk-state.ts';
import { openFile } from '@/ui/file-picker.ts';
import { settingEnabled } from '@/shell/settings.ts';

const LED_COLORS: Record<DriveStatus['led'], string> = {
  off:   '#111',
  motor: '#2266ee',
  seek:  '#ddaa00',
  read:  '#22bb44',
  write: '#dd2222',
};

function renderDiskInfoStr(img: DskImage, showProtection = true): string {
  const n = '<span class="reg-name">';
  const e = '</span>';
  // A bit-level GCR disk (the 1541's) has no sector table to count: its
  // format line says what it is.
  if (img.tracks.length === 0) return `${n}Format${e}   ${img.diskFormat}`;
  const t0 = img.tracks[0]?.[0];
  const spt = t0 ? t0.sectors.length : 0;
  const sectorSize = t0?.sectors[0] ? (128 << t0.sectors[0].n) : 0;
  // A flippy disk's two sides are independent 180K filesystems, so report a
  // single side's capacity rather than the combined 360K of the whole DSK.
  const effectiveSides = img.flippy ? 1 : img.numSides;
  const capacityKB = (effectiveSides * img.numTracks * spt * sectorSize) / 1024;
  const tooltip = `${img.numSides} side${img.numSides > 1 ? 's' : ''}, ${img.numTracks} tracks, ${spt} sectors/track`;
  const lines = [
    `${n}Format${e}   <span title="${tooltip}">${img.diskFormat} (${capacityKB} KB)</span>`,
  ];
  // The Protect row reports +3 DSK copy-protection detection; it's meaningless
  // for raw +D images (always "None"), so the +D drives suppress it.
  if (showProtection) lines.push(`${n}Protect${e}  ${img.protection || 'None'}`);
  return lines.join('\n');
}

function DiskInfo(props: {
  label: string;
  name: string;
  diskInfo: DskImage | null;
  status: DriveStatus;
  soundEnabled: boolean;
  writeProtected: boolean;
  forceReady?: boolean;
  newItems: { value: string; label: string }[];
  onNewDisk: (value: string) => void;
  onSave: () => void;
  onEject: () => void;
  onInsert: () => void;
  onToggleSound: () => void;
  onToggleWriteProtect: () => void;
  onToggleForceReady?: () => void;
  /** Active side of a flippy disk (0 = A, 1 = B); flip handler to turn it over. */
  side?: number;
  onFlip?: () => void;
  showProtection?: boolean;
  /** Show the global "Turbo while loading" toggle in this drive's menu (+3 /
   *  CPC drives, whose FDC reads engage disk turbo). */
  showTurbo?: boolean;
  /** Show the global "Realistic timing" toggle (machines with
   *  `ui.diskTiming`: the drives can run on mechanical time). */
  showRealTiming?: boolean;
  /** On a group's first drive: the "Drive count" sub-menu (1..max fitted). */
  driveCount?: { max: number; current: number; onChange: (count: number) => void };
  /** Machines whose drives are set up one at a time: this drive's Model
   *  sub-menu, and Add / Remove drive (each absent when it cannot apply, at
   *  the drive limit and for the last drive). */
  driveSetup?: {
    models: readonly { value: string; label: string; title?: string }[];
    current: string;
    onModel: (model: string) => void;
    onAdd?: () => void;
    onRemove?: () => void;
  };
}) {
  /** In a sentence: "drive A:", "drive 8", or a name of its own such as "DSK1". */
  const driveName = () => (/^[a-z]{2,}\d$/i.test(props.label) ? props.label : `drive ${props.label.replace(/^drive /i, '')}`);
  return (
    <div class="disk-section">
      <div class="drive-header">
        <span class="disk-label">{props.label}</span>
        <span class="drive-led" style={{ background: LED_COLORS[props.status.led] }} title={props.status.led} />
        <span class="drive-track-info">
          <span class="reg-name">Track</span>{' '}{props.status.track}
          {'  '}
          <span class="reg-name">Sector</span>{' '}{props.status.sector}
        </span>
        <DropDownMenuButton
          icon={<HiOutlineDocumentPlus />}
          title={`New disk in ${driveName()}`}
          size="sm"
          items={props.newItems}
          onSelect={(value) => props.onNewDisk(value)}
        />
        <button
          class="btn btn-sm ddmenu-btn"
          classList={{ 'btn-dirty': props.status.dirty }}
          title={props.status.dirty ? `Save ${driveName()} (unsaved changes)` : `Save ${driveName()}`}
          disabled={!props.diskInfo}
          onClick={() => props.onSave()}
        >
          <HiOutlineArrowDownTray />
        </button>
        <DropDownMenuButton
          icon={<HiOutlineEllipsisVertical />}
          title={`${driveName().replace(/^d(?=rive )/, 'D')} options`}
          size="sm"
          items={[
            { value: 'sound', label: 'Drive sounds', checked: props.soundEnabled },
            { value: 'wp', label: 'Write protect', checked: props.writeProtected },
            ...(props.onToggleForceReady
              ? [{ value: 'force-ready', label: 'Present when empty', checked: props.forceReady }]
              : []),
            ...(props.showTurbo
              ? [{ value: '__sep', label: '', separator: true },
                 { value: 'turbo', label: 'Turbo while loading', checked: tapeTurbo() }]
              : []),
            ...(props.showRealTiming
              ? [{ value: 'real-timing', label: 'Realistic timing', checked: diskRealTiming() }]
              : []),
            ...(props.driveCount
              ? [{ value: '__sep-count', label: '', separator: true },
                 {
                   value: 'count', label: 'Drive count',
                   children: Array.from({ length: props.driveCount.max }, (_, i) => ({
                     value: `count-${i + 1}`, label: String(i + 1), checked: props.driveCount!.current === i + 1,
                   })),
                 }]
              : []),
            ...(props.driveSetup
              ? [{ value: '__sep-setup', label: '', separator: true },
                 {
                   value: 'model', label: 'Model',
                   children: props.driveSetup.models.map(m => ({
                     value: `model-${m.value}`, label: m.label, checked: props.driveSetup!.current === m.value,
                   })),
                 },
                 ...(props.driveSetup.onAdd ? [{ value: 'add-drive', label: 'Add drive' }] : []),
                 ...(props.driveSetup.onRemove ? [{ value: 'remove-drive', label: 'Remove drive' }] : [])]
              : []),
          ]}
          onSelect={(value) => {
            if (value === 'sound') props.onToggleSound();
            else if (value.startsWith('model-')) props.driveSetup?.onModel(value.slice(6));
            else if (value === 'add-drive') props.driveSetup?.onAdd?.();
            else if (value === 'remove-drive') props.driveSetup?.onRemove?.();
            else if (value === 'wp') props.onToggleWriteProtect();
            else if (value === 'force-ready') props.onToggleForceReady?.();
            else if (value.startsWith('count-')) props.driveCount?.onChange(parseInt(value.slice(6), 10));
            else if (value === 'real-timing') {
              setDiskRealTiming(!diskRealTiming());
              persistSetting('disk-real-timing', diskRealTiming() ? 'on' : 'off');
              machine?.services.disks?.setRealTiming?.(diskRealTiming());
            }
            else if (value === 'turbo') {
              setTapeTurbo(!tapeTurbo());
              persistSetting('tape-turbo-load', tapeTurbo() ? 'on' : 'off');
              applyDisplaySettings();
            }
          }}
        />
      </div>
      <div class="disk-slot">
        <div
          class="disk-name"
          classList={{ 'disk-name-clickable': !props.name }}
          onClick={() => !props.name && props.onInsert()}
        >
          <span class="disk-name-text" title={props.name || ''}>
            {props.name
              ? (props.diskInfo?.flippy ? `${props.name} — Side ${props.side ? 'B' : 'A'}` : props.name)
              : 'No disk inserted'}
          </span>
          <Show when={props.name && props.diskInfo?.flippy && props.onFlip}>
            <button
              class="tape-eject"
              title={`Flip disk ${props.label} (turn over to Side ${props.side ? 'A' : 'B'})`}
              onClick={(e) => { e.stopPropagation(); props.onFlip!(); }}
            >
              <HiOutlineArrowPath size={14} />
            </button>
          </Show>
          <Show when={props.name}>
            <button class="tape-eject" title={`Eject disk ${props.label}`} onClick={(e) => { e.stopPropagation(); props.onEject(); }}>
              <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor">
                <path d="M8 2L2 10h12L8 2zM2 12v2h12v-2H2z"/>
              </svg>
            </button>
          </Show>
        </div>
      </div>
      <Show when={props.diskInfo}>
        <pre class="disk-info-output" innerHTML={renderDiskInfoStr(props.diskInfo!, props.showProtection ?? true)} />
      </Show>
    </div>
  );
}

function syncWriteProtect(unit: number, value: boolean): void {
  machine?.services.disks?.setWriteProtect('abcd'[unit] ?? 'a', value);
}

function syncForceReady(unit: number, value: boolean): void {
  machine?.services.disks?.setForceReady?.(unit === 0 ? 'a' : 'b', value);
}

function syncPlusDWriteProtect(unit: number, value: boolean): void {
  machine?.services.disks?.setWriteProtect(`plusd:${unit}`, value);
}

// Two containers for the same set of formats: a plain DSK/EDSK file, or a
// track-level HFE (bit-cell) image that saves back as .hfe.
const PLUS3_NEW_ITEMS = [
  { value: 'dsk', label: 'DSK image', children: DISK_FORMATS.map((fmt, i) => ({ value: `dsk-${i}`, label: formatLabel(fmt) })) },
  { value: 'hfe', label: 'HFE image', children: DISK_FORMATS.map((fmt, i) => ({ value: `hfe-${i}`, label: formatLabel(fmt) })) },
];

/** Create the blank image for a `dsk-N` / `hfe-N` menu value, or null if unknown. */
function blankForNewDiskValue(value: string): { image: DskImage; label: string } | null {
  const hfe = value.startsWith('hfe-');
  const fmt = DISK_FORMATS[parseInt(value.slice(4))];
  if (!fmt) return null;
  return { image: hfe ? createBlankHfe(fmt) : createBlankDisk(fmt), label: formatLabel(fmt) };
}

// The Lynx saves raw .ldf sector dumps, so its built-in drives offer blank
// Lynx disks instead of the +3 DSK/HFE set. Both geometries are 10 × 512-byte
// sectors; the 200K is single sided 40 track, the 800K double sided 80 track.
const LYNX_GEOMETRIES = [
  { label: 'Blank 800K DS/80T', tracks: 80, sides: 2 },
  { label: 'Blank 200K SS/40T', tracks: 40, sides: 1 },
];
const LYNX_NEW_ITEMS = [
  { value: 'ldf', label: 'LDF image', children: LYNX_GEOMETRIES.map((g, i) => ({ value: `ldf-${i}`, label: g.label })) },
];

// The BBC saves raw Acorn DFS sector dumps (10 × 256-byte sectors), so its
// drives offer blank DFS discs: .ssd single sided, .dsd double sided.
const DFS_GEOMETRIES = [
  { label: 'Blank 100K SS/40T', tracks: 40, sides: 1 },
  { label: 'Blank 200K SS/80T', tracks: 80, sides: 1 },
  { label: 'Blank 200K DS/40T', tracks: 40, sides: 2 },
  { label: 'Blank 400K DS/80T', tracks: 80, sides: 2 },
] as const;
// The Electron's Plus 3 saves raw ADFS sector dumps (16 x 256-byte sectors):
// .ads 160K S, .adm 320K M and .adl 640K L.
const ADFS_GEOMETRIES = [
  { label: 'Blank 640K DS/80T (L)', tracks: 80, sides: 2 },
  { label: 'Blank 320K SS/80T (M)', tracks: 80, sides: 1 },
  { label: 'Blank 160K SS/40T (S)', tracks: 40, sides: 1 },
] as const;
const ADFS_NEW_ITEMS = [
  { value: 'adfs', label: 'ADFS image', children: ADFS_GEOMETRIES.map((g, i) => ({ value: `adfs-${i}`, label: g.label })) },
];
// Raw FAT12 sector dumps (.img, the Enterprise's EXDOS disks): blank disks
// come pre-formatted, as a FORMAT would leave them.
const FAT_GEOMETRIES = [
  { label: 'Blank 720K DS/80T', tracks: 80, sides: 2 },
  { label: 'Blank 360K DS/40T', tracks: 40, sides: 2 },
] as const;
const FAT_NEW_ITEMS = [
  { value: 'fat', label: 'IMG image', children: FAT_GEOMETRIES.map((g, i) => ({ value: `fat-${i}`, label: g.label })) },
];
const DFS_NEW_ITEMS = [
  { value: 'dfs', label: 'DFS image', children: DFS_GEOMETRIES.map((g, i) => ({ value: `dfs-${i}`, label: g.label })) },
];
// The 1541 formats its own disks, so a blank one is just a formatted D64.
const C64_NEW_ITEMS = [
  { value: 'd64-0', label: 'Blank 170K D64 (formatted)' },
];
// The 1571 formats both sides, and reads the 1541's single-sided disks too.
const C64_D71_NEW_ITEMS = [
  { value: 'd71-0', label: 'Blank 340K D71 (formatted)' },
  ...C64_NEW_ITEMS,
];
// The 1581 reads 3.5" disks: a blank one is a formatted D81.
const C64_D81_NEW_ITEMS = [
  { value: 'd81-0', label: 'Blank 800K D81 (formatted)' },
];

// CoCo disks are JVC sector dumps (.dsk); the FD-500's drives are 35-track
// single-sided 5¼". A disk can come out of the box (DSKINI formats it) or
// already formatted, as DSKINI0 leaves one.
const VDK_NEW_ITEMS = [
  { value: 'vdk', label: 'VDK image', children: [
    { value: 'vdk-formatted', label: 'Blank 180K SS/40T (DragonDOS)' },
    { value: 'vdk-unformatted', label: 'Blank disk (use DSKINIT)' },
  ] },
];

const COCO_NEW_ITEMS = [
  { value: 'coco', label: 'JVC image', children: [
    { value: 'coco-formatted', label: 'Blank 156K SS/35T (formatted)' },
    { value: 'coco-unformatted', label: 'Blank 156K SS/35T (unformatted)' },
  ] },
];

// MSX-DOS disks are saved as raw .dsk sector dumps; the blank set is the
// 3.5" pair a 1DD/2DD MSX1 drive formats, each with a valid FAT12 volume.
const MSX_BLANKS = [
  { label: 'Blank 720K DS/80T', id: 0xF9 },
  { label: 'Blank 360K SS/80T', id: 0xF8 },
] as const;
const MSX_NEW_ITEMS = [
  { value: 'msx', label: 'MSX-DOS image', children: MSX_BLANKS.map((g, i) => ({ value: `msx-${i}`, label: g.label })) },
];

/** Resolve an `ldf-N` menu value to its geometry, or null for any other value. */
function lynxBlankForValue(value: string): { tracks: number; sides: number } | null {
  if (!value.startsWith('ldf-')) return null;
  const g = LYNX_GEOMETRIES[parseInt(value.slice(4))];
  return g ? { tracks: g.tracks, sides: g.sides } : null;
}

/** Blank image for a built-in drive's "New disk" menu, whichever format it is. */
function blankForValue(value: string): { image: DskImage; label: string } | null {
  if (value === 'd64-0') return { image: c64DiskImage(blankC64Disk()), label: 'blank.d64' };
  if (value === 'd71-0') return { image: c64DiskImage(blankC64Disk71()), label: 'blank.d71' };
  if (value === 'd81-0') return { image: blankD81(), label: 'blank.d81' };
  const ldf = lynxBlankForValue(value);
  if (ldf) {
    return {
      image: blankLdfDisk(ldf.tracks, ldf.sides),
      label: `Blank ${ldf.tracks === 40 ? '200K' : '800K'}`,
    };
  }
  if (value === 'vdk-formatted') return { image: formattedDragonDisk(), label: 'blank.vdk' };
  if (value === 'vdk-unformatted') return { image: blankCocoDisk(), label: 'blank.vdk' };
  if (value === 'coco-formatted') return { image: formattedCocoDisk(), label: 'blank.dsk' };
  if (value === 'coco-unformatted') return { image: blankCocoDisk(), label: 'blank.dsk' };
  if (value.startsWith('msx-')) {
    const g = MSX_BLANKS[parseInt(value.slice(4))];
    return g ? { image: blankMsxDisk(g.id), label: g.label } : null;
  }
  if (value.startsWith('adfs-')) {
    const g = ADFS_GEOMETRIES[parseInt(value.slice(5))];
    return g ? { image: blankAdfs(g.tracks, g.sides === 2), label: g.label } : null;
  }
  if (value.startsWith('fat-')) {
    const g = FAT_GEOMETRIES[parseInt(value.slice(4))];
    return g ? { image: blankFatImage(g.tracks, g.sides), label: g.label } : null;
  }
  if (value.startsWith('dfs-')) {
    const g = DFS_GEOMETRIES[parseInt(value.slice(4))];
    return g ? { image: blankSsd(g.tracks, g.sides === 2), label: g.label } : null;
  }
  return blankForNewDiskValue(value);
}

// Blank +D geometries (all 10 × 512-byte sectors), offered as a plain MGT image
// or a track-level HFE that saves back as .hfe.
const PLUSD_GEOMETRIES = [
  { label: 'Blank 800K DS/80T', tracks: 80, sides: 2 },
  { label: 'Blank 400K DS/40T', tracks: 40, sides: 2 },
  { label: 'Blank 400K SS/80T', tracks: 80, sides: 1 },
  { label: 'Blank 200K SS/40T', tracks: 40, sides: 1 },
];
const PLUSD_NEW_ITEMS = [
  { value: 'mgt', label: 'MGT image', children: PLUSD_GEOMETRIES.map((g, i) => ({ value: `mgt-${i}`, label: g.label })) },
  { value: 'hfe', label: 'HFE image', children: PLUSD_GEOMETRIES.map((g, i) => ({ value: `hfe-${i}`, label: g.label })) },
];

/** Resolve a `mgt-N` / `hfe-N` +D menu value to its geometry and container. */
function plusDBlankForValue(value: string): { geom: { tracks: number; sides: number }; hfe: boolean } | null {
  const g = PLUSD_GEOMETRIES[parseInt(value.slice(4))];
  if (!g) return null;
  return { geom: { tracks: g.tracks, sides: g.sides }, hfe: value.startsWith('hfe-') };
}

/** Blank TR-DOS geometries offered in the Beta Disk "new disk" menu. */
const BETADISK_GEOMETRIES = [
  { label: 'Blank 640K DS/80T', tracks: 80, sides: 2 },
  { label: 'Blank 320K DS/40T', tracks: 40, sides: 2 },
  { label: 'Blank 320K SS/80T', tracks: 80, sides: 1 },
  { label: 'Blank 160K SS/40T', tracks: 40, sides: 1 },
];
const BETADISK_NEW_ITEMS = [
  { value: 'trd', label: 'TRD image', children: BETADISK_GEOMETRIES.map((g, i) => ({ value: `trd-${i}`, label: g.label })) },
  // SCL is a geometry-less file archive; it is conventionally unpacked to the
  // standard 640K 80-track DS disk, so a blank SCL offers just that.
  { value: 'scl', label: 'SCL image', children: [{ value: 'scl-0', label: 'Blank 640K DS/80T' }] },
];

/** Resolve a `trd-N` / `scl-N` Beta Disk menu value to its geometry + container. */
function betaDiskBlankForValue(value: string): { geom: { tracks: number; sides: number }; scl: boolean } | null {
  if (value.startsWith('scl')) return { geom: { tracks: 80, sides: 2 }, scl: true };
  const g = BETADISK_GEOMETRIES[parseInt(value.slice(4))];
  return g ? { geom: { tracks: g.tracks, sides: g.sides }, scl: false } : null;
}

function syncBetaDiskWriteProtect(unit: number, value: boolean): void {
  machine?.services.disks?.setWriteProtect(`beta:${unit}`, value);
}

export function DrivePane() {
  async function handleInsertDisk(unit: number) {
    const extensions = machine?.services.media.accepts()
      .filter(type => type.target === 'a' || type.target === 'b')
      .map(type => type.ext) ?? ['.dsk', '.hfe', '.scp'];
    const results = await openFile({
      id: 'zx84-disk',
      extensions: [...new Set([...extensions, '.zip'])],
    });
    if (!results) return;
    await loadFile(results[0].data, results[0].name, unit);
  }

  async function handleInsertPlusDDisk(unit: number) {
    const results = await openFile({
      id: 'zx84-plusd-disk',
      extensions: ['.mgt', '.img', '.hfe', '.scp', '.zip'],
    });
    if (!results) return;
    await loadFile(results[0].data, results[0].name, unit);
  }

  async function handleInsertBetaDiskDisk(unit: number) {
    const results = await openFile({
      id: 'zx84-betadisk-disk',
      extensions: ['.trd', '.scl', '.hfe', '.scp', '.zip'],
    });
    if (!results) return;
    await loadFile(results[0].data, results[0].name, unit);
  }

  // The +D drives C:/D: only exist when the +D is enabled *and* fitted to a
  // capable model — switching to e.g. the +3 (not +D-capable) must hide them
  // even though the persisted plusDEnabled setting stays on.
  const plusDActive = () => plusDEnabled() && isPlusDCapable(currentModel());
  // The Beta Disk (drives A:/B:) is mutually exclusive with the +D and reuses
  // the same C/D drive-state signals; only the label and FDC differ.
  const betaDiskActive = () => (betaDiskEnabled() || hasBuiltinBetaDisk(currentModel())) && isBetaDiskCapable(currentModel());
  // Machines with a built-in floppy controller (Spectrum +3, disk CPCs, Einstein,
  // Lynx FD1793, BBC disc interface, MSX interface, Apple II Disk ][). Which of
  // them are only fitted as an add-on is the descriptor's `requires` gate, so the
  // pane never has to know which machine it is showing.
  const builtinDisk = () =>
    machineCaps().builtinDisk
    && settingEnabled(machineCaps().requires?.builtinDisk);
  // The Lynx's FD1793 addresses four drives; everything else here has two.
  const builtinFourDrives = () =>
    builtinDisk() && (machineCaps().builtinDrives ?? 2) > 2;
  // How many drives are fitted. The count is a hardware choice (the floppy
  // controller sees fewer drives), kept per machine kind, so changing it
  // rebuilds the machine; mounted disks carry over to the drives that remain.
  const driveKind = () => machineDescriptor().kind;
  const builtinMax = () => machineCaps().builtinDrives ?? 2;
  // Machines that list `driveModels` set their drives up one at a time: the
  // list of models is the drive list, so its length is the count.
  const driveSetupModels = () => machineCaps().driveModels
    ? driveModelsFor(driveKind(), machineCaps().defaultDriveModels ?? [])
    : null;
  const builtinCount = () => {
    const models = driveSetupModels();
    return models ? Math.min(builtinMax(), Math.max(1, models.length)) : driveCountFor(driveKind(), builtinMax(), machineCaps().defaultBuiltinDrives);
  };
  const driveLabel = (unit: number) => machineCaps().builtinDriveLabels?.[unit] ?? `${'ABCD'[unit]}:`;
  const driveSetupFor = (unit: number) => {
    const models = driveSetupModels();
    const options = machineCaps().driveModels;
    if (!models || !options) return undefined;
    return {
      models: options.filter(o => o.firstDrives === undefined || unit < o.firstDrives),
      current: models[unit] ?? options[0].value,
      onModel: (model: string) => setBuiltinDriveModel(unit, model),
      onAdd: models.length < builtinMax() ? () => addBuiltinDrive(unit) : undefined,
      onRemove: models.length > 1 ? () => removeBuiltinDrive(unit) : undefined,
    };
  };
  // The +D and Beta Disk interfaces each carry a fixed pair of drives.
  const pairCount = () => driveCountFor(driveKind(), 2);
  const activeCount = () => (builtinDisk() ? builtinCount() : pairCount());
  const countMenu = (max: number, current: number) => max < 2 ? undefined : {
    max, current,
    onChange: (count: number) => {
      if (count === current) return;
      setDriveCountFor(driveKind(), count);
      void switchModel(currentModel());
    },
  };
  // Native blank images use the same parsing and persistence path as a file.
  function newBuiltinDisk(value: string, unit: number) {
    const native = machineCaps().blankDisk;
    if (native && value === 'native-blank') {
      void loadFile(native.create(), native.name, unit);
      return;
    }
    const blank = blankForValue(value);
    if (blank) insertBlankDisk(blank.image, blank.label, unit);
  }

  // Use each drive's preferred blank format when extensions overlap.
  const builtinDiskItems = (unit = 0) => {
    const native = machineCaps().blankDisk;
    if (native) return [{ value: 'native-blank', label: native.label }];
    const accepts = machine?.services.media.accepts() ?? [];
    // A Commodore's drives are a 1541, 1541-II, 1551, 1571 or 1581 each, with a disk format of its own.
    const model = driveSetupModels()?.[unit];
    if (model === '1581') return C64_D81_NEW_ITEMS;
    if (model === '1571') return C64_D71_NEW_ITEMS;
    if (model === '1541' || model === '1541-II' || model === '1551') return C64_NEW_ITEMS;
    if (accepts.some(t => t.ext === '.ldf')) return LYNX_NEW_ITEMS;
    // A BBC Master has both filing systems.
    if (accepts.some(t => t.ext === '.ssd')) {
      return accepts.some(t => t.ext === '.adl') ? [...DFS_NEW_ITEMS, ...ADFS_NEW_ITEMS] : DFS_NEW_ITEMS;
    }
    const format = machine?.services.disks?.blankDiskFormat;
    if (format === 'vdk') return VDK_NEW_ITEMS;
    if (format === 'jvc') return COCO_NEW_ITEMS;
    if (accepts.some(t => t.ext === '.dmk')) return MSX_NEW_ITEMS;
    if (accepts.some(t => t.ext === '.adl')) return ADFS_NEW_ITEMS;
    // .img is a FAT sector dump, unless .mgt is taken too (then it is the +D's MGT).
    if (accepts.some(t => t.ext === '.img') && !accepts.some(t => t.ext === '.mgt')) return FAT_NEW_ITEMS;
    return PLUS3_NEW_ITEMS;
  };

  return (
    <Pane id="drive-panel" label="Drives" mono visible={builtinDisk() || plusDActive() || betaDiskActive() || !!machineCaps().cardDrive} onResetSettings={() => {
      // Eject any loaded disk in each drive — +3/CPC A:/B: and the +D/Beta's
      // shared C:/D: signals. Guarded so empty drives don't fire a toast. A RAM
      // card stays in: what is on it is kept nowhere else.
      if (currentDiskName()) ejectDisk(0);
      if (currentDiskNameB()) ejectDisk(1);
      // C:/D: are the Lynx's third/fourth built-in drives, or the +D/Beta's
      // shared pair — never both on one machine.
      if (currentDiskNameC()) builtinFourDrives() ? ejectDisk(2) : (betaDiskActive() ? ejectBetaDiskDisk(0) : ejectPlusDDisk(0));
      if (currentDiskNameD()) builtinFourDrives() ? ejectDisk(3) : (betaDiskActive() ? ejectBetaDiskDisk(1) : ejectPlusDDisk(1));
      const countBefore = activeCount();
      resetSettingsGroup('drive');
      // A drive list set up drive by drive applies live; a count rebuilds.
      if (machineCaps().driveModels) applyDisplaySettings();
      else if (activeCount() !== countBefore) void switchModel(currentModel());
      const disks = machine?.services.disks;
      if (disks) {
        // Only fitted drives have valid service IDs on this machine.
        for (const drive of disks.drives) {
          disks.setWriteProtect(drive.id, false);
          if (drive.id === 'b') disks.setForceReady?.('b', false);
        }
        disks.setRealTiming?.(false);
      }
    }}>
      <Show when={builtinDisk()}>
        <DiskInfo
          label={driveLabel(0)}
          name={currentDiskName()}
          diskInfo={currentDiskInfo()}
          status={driveAStatus()}
          soundEnabled={diskSoundA()}
          writeProtected={writeProtectA()}
          side={diskSideA()}
          onFlip={() => flipDisk(0)}
          showTurbo
          showRealTiming={machineCaps().diskTiming}
          driveCount={driveSetupModels() ? undefined : countMenu(builtinMax(), builtinCount())}
          driveSetup={driveSetupFor(0)}
          newItems={builtinDiskItems(0)}
          onNewDisk={value => newBuiltinDisk(value, 0)}
          onSave={() => saveDisk(0)}
          onEject={() => ejectDisk(0)}
          onInsert={() => handleInsertDisk(0)}
          onToggleSound={() => {
            setDiskSoundA(!diskSoundA());
            persistSetting('disk-sound-a', diskSoundA() ? 'on' : 'off');
          }}
          onToggleWriteProtect={() => {
            setWriteProtectA(!writeProtectA());
            persistSetting('write-protect-a', writeProtectA() ? 'on' : 'off');
            syncWriteProtect(0, writeProtectA());
          }}
        />
        <Show when={builtinCount() >= 2}>
        <DiskInfo
          label={driveLabel(1)}
          name={currentDiskNameB()}
          diskInfo={currentDiskInfoB()}
          status={driveBStatus()}
          soundEnabled={diskSoundB()}
          writeProtected={writeProtectB()}
          forceReady={driveBForceReady()}
          side={diskSideB()}
          onFlip={() => flipDisk(1)}
          showTurbo
          showRealTiming={machineCaps().diskTiming}
          driveSetup={driveSetupFor(1)}
          newItems={builtinDiskItems(1)}
          onNewDisk={value => newBuiltinDisk(value, 1)}
          onSave={() => saveDisk(1)}
          onEject={() => ejectDisk(1)}
          onInsert={() => handleInsertDisk(1)}
          onToggleSound={() => {
            setDiskSoundB(!diskSoundB());
            persistSetting('disk-sound-b', diskSoundB() ? 'on' : 'off');
          }}
          onToggleWriteProtect={() => {
            setWriteProtectB(!writeProtectB());
            persistSetting('write-protect-b', writeProtectB() ? 'on' : 'off');
            syncWriteProtect(1, writeProtectB());
          }}
          onToggleForceReady={machine?.services.disks?.setForceReady ? () => {
            setDriveBForceReady(!driveBForceReady());
            persistSetting('drive-b-force-ready', driveBForceReady() ? 'on' : 'off');
            syncForceReady(1, driveBForceReady());
          } : undefined}
        />
        </Show>
        <Show when={builtinFourDrives() && builtinCount() >= 3}>
          <DiskInfo
            label={driveLabel(2)}
            name={currentDiskNameC()}
            diskInfo={currentDiskInfoC()}
            status={driveCStatus()}
            soundEnabled={diskSoundC()}
            writeProtected={writeProtectC()}
            showTurbo
            driveSetup={driveSetupFor(2)}
            newItems={builtinDiskItems(2)}
            onNewDisk={value => newBuiltinDisk(value, 2)}
            onSave={() => saveDisk(2)}
            onEject={() => ejectDisk(2)}
            onInsert={() => handleInsertDisk(2)}
            onToggleSound={() => {
              setDiskSoundC(!diskSoundC());
              persistSetting('disk-sound-c', diskSoundC() ? 'on' : 'off');
            }}
            onToggleWriteProtect={() => {
              setWriteProtectC(!writeProtectC());
              persistSetting('write-protect-c', writeProtectC() ? 'on' : 'off');
              syncWriteProtect(2, writeProtectC());
            }}
          />
        </Show>
        <Show when={builtinFourDrives() && builtinCount() >= 4}>
          <DiskInfo
            label={driveLabel(3)}
            name={currentDiskNameD()}
            diskInfo={currentDiskInfoD()}
            status={driveDStatus()}
            soundEnabled={diskSoundD()}
            writeProtected={writeProtectD()}
            showTurbo
            driveSetup={driveSetupFor(3)}
            newItems={builtinDiskItems(3)}
            onNewDisk={value => newBuiltinDisk(value, 3)}
            onSave={() => saveDisk(3)}
            onEject={() => ejectDisk(3)}
            onInsert={() => handleInsertDisk(3)}
            onToggleSound={() => {
              setDiskSoundD(!diskSoundD());
              persistSetting('disk-sound-d', diskSoundD() ? 'on' : 'off');
            }}
            onToggleWriteProtect={() => {
              setWriteProtectD(!writeProtectD());
              persistSetting('write-protect-d', writeProtectD() ? 'on' : 'off');
              syncWriteProtect(3, writeProtectD());
            }}
          />
        </Show>
      </Show>
      <Show when={plusDActive()}>
        <DiskInfo
          label="C:"
          name={currentDiskNameC()}
          diskInfo={currentDiskInfoC()}
          status={driveCStatus()}
          soundEnabled={diskSoundC()}
          writeProtected={writeProtectC()}
          showProtection={false}
          driveCount={countMenu(2, pairCount())}
          newItems={PLUSD_NEW_ITEMS}
          onNewDisk={(value) => {
            const b = plusDBlankForValue(value);
            if (b) insertBlankPlusDDisk(0, b.geom, b.hfe);
          }}
          onSave={() => savePlusDDisk(0)}
          onEject={() => ejectPlusDDisk(0)}
          onInsert={() => handleInsertPlusDDisk(0)}
          onToggleSound={() => {
            setDiskSoundC(!diskSoundC());
            persistSetting('disk-sound-c', diskSoundC() ? 'on' : 'off');
          }}
          onToggleWriteProtect={() => {
            setWriteProtectC(!writeProtectC());
            persistSetting('write-protect-c', writeProtectC() ? 'on' : 'off');
            syncPlusDWriteProtect(0, writeProtectC());
          }}
        />
        <Show when={pairCount() >= 2}>
        <DiskInfo
          label="D:"
          name={currentDiskNameD()}
          diskInfo={currentDiskInfoD()}
          status={driveDStatus()}
          soundEnabled={diskSoundD()}
          writeProtected={writeProtectD()}
          showProtection={false}
          newItems={PLUSD_NEW_ITEMS}
          onNewDisk={(value) => {
            const b = plusDBlankForValue(value);
            if (b) insertBlankPlusDDisk(1, b.geom, b.hfe);
          }}
          onSave={() => savePlusDDisk(1)}
          onEject={() => ejectPlusDDisk(1)}
          onInsert={() => handleInsertPlusDDisk(1)}
          onToggleSound={() => {
            setDiskSoundD(!diskSoundD());
            persistSetting('disk-sound-d', diskSoundD() ? 'on' : 'off');
          }}
          onToggleWriteProtect={() => {
            setWriteProtectD(!writeProtectD());
            persistSetting('write-protect-d', writeProtectD() ? 'on' : 'off');
            syncPlusDWriteProtect(1, writeProtectD());
          }}
        />
        </Show>
      </Show>
      <Show when={betaDiskActive()}>
        <DiskInfo
          label="A:"
          name={currentDiskNameC()}
          diskInfo={currentDiskInfoC()}
          status={driveCStatus()}
          soundEnabled={diskSoundC()}
          writeProtected={writeProtectC()}
          showProtection={false}
          driveCount={countMenu(2, pairCount())}
          newItems={BETADISK_NEW_ITEMS}
          onNewDisk={(value) => {
            const b = betaDiskBlankForValue(value);
            if (b) insertBlankBetaDiskDisk(0, b.geom, b.scl);
          }}
          onSave={() => saveBetaDiskDisk(0)}
          onEject={() => ejectBetaDiskDisk(0)}
          onInsert={() => handleInsertBetaDiskDisk(0)}
          onToggleSound={() => {
            setDiskSoundC(!diskSoundC());
            persistSetting('disk-sound-c', diskSoundC() ? 'on' : 'off');
          }}
          onToggleWriteProtect={() => {
            setWriteProtectC(!writeProtectC());
            persistSetting('write-protect-c', writeProtectC() ? 'on' : 'off');
            syncBetaDiskWriteProtect(0, writeProtectC());
          }}
        />
        <Show when={pairCount() >= 2}>
        <DiskInfo
          label="B:"
          name={currentDiskNameD()}
          diskInfo={currentDiskInfoD()}
          status={driveDStatus()}
          soundEnabled={diskSoundD()}
          writeProtected={writeProtectD()}
          showProtection={false}
          newItems={BETADISK_NEW_ITEMS}
          onNewDisk={(value) => {
            const b = betaDiskBlankForValue(value);
            if (b) insertBlankBetaDiskDisk(1, b.geom, b.scl);
          }}
          onSave={() => saveBetaDiskDisk(1)}
          onEject={() => ejectBetaDiskDisk(1)}
          onInsert={() => handleInsertBetaDiskDisk(1)}
          onToggleSound={() => {
            setDiskSoundD(!diskSoundD());
            persistSetting('disk-sound-d', diskSoundD() ? 'on' : 'off');
          }}
          onToggleWriteProtect={() => {
            setWriteProtectD(!writeProtectD());
            persistSetting('write-protect-d', writeProtectD() ? 'on' : 'off');
            syncBetaDiskWriteProtect(1, writeProtectD());
          }}
        />
        </Show>
      </Show>
      <Show when={machineCaps().cardDrive}>{(slot) => <CardDrive slot={slot()} />}</Show>
    </Pane>
  );
}
