/**
 * build-catalog.ts — generate the ZX84 game-library catalog from the local
 * SQLite copy of ZXDB. This is the second of two commands:
 *
 *   pnpm run catalog:db      # fetch-zxdb.ts: GitHub → tools/zxdb.sqlite
 *   pnpm run catalog:json    # this script:   tools/zxdb.sqlite → catalog.json(.gz)
 *   pnpm run deploy:catalog  # upload catalog.json.gz to R2 (zx84/library/)
 *
 * Reads the SQLite via Node's built-in `node:sqlite` (Node ≥ 22.5) — no runtime
 * or build dependencies. Point at a different DB with `--file`.
 *
 * Output: tools/out/catalog.json and tools/out/catalog.json.gz, plus a printed
 * size/row summary. `deploy:catalog` then publishes it to the host referenced by
 * DEFAULT_CATALOG_URL in src/library/catalog.ts.
 *
 * Scope: ZX-Spectrum, Pentagon 128, Scorpion, Timex TC2048 and Tx2068 entries marked
 * Available that have a playable tape (.tzx/.tap), +3 disk (.dsk), MGT +D disk (.mgt/.img),
 * microdrive (.mdr/.mdv), snapshot, ROM cartridge (.rom, ZX Interface 2,
 * 16K/48K only), Timex 2068 dock cartridge (.dck) or Beta Disk (.trd/.scl)
 * download, excluding x-rated entries (entries.is_xrated). A .trd/.scl is kept only when the entry or the download
 * itself is tagged Pentagon or Scorpion: ZXDB files hundreds of unrelated
 * Russian disk dumps under plain 48K/128K, which are not the clones' titles.
 * Books/hardware/magazines fall out naturally — they have no such download.
 * Titles whose distribution is denied (availabletype D, or S = still for sale) are
 * listed too, with their details and screen but never a file link: `x` marks them,
 * and the client shows them as not playable.
 * Screens: one native .scr (or a raster) per entry in `s`, and separately one
 * multicolour .mlt in `sm` (a bitmap plus an attribute per 8x1 line, used by
 * Timex hi-colour programs and by ordinary games with multicolour effects). They
 * are kept apart so a client that predates .mlt keeps showing the `s` it knows.
 * A tape or snapshot of a Timex machine type (its own, else its entry's) goes in the
 * Timex slots, `tf` / `tn` for a TC2048 and `tx` / `txn` for a Tx2068 (the TS2068 and
 * TC2068), or in both when it runs on both. It never goes in the generic 48K ones, so
 * a Timex file can neither replace the plain 48K file of the same title nor be
 * mistaken for one: the client plays it on a Timex only. An entry of a Timex type is
 * read for its Timex files only. ZXDB's own tags are not all right: see timexFit.
 * A dock cartridge (.dck, `dk`) is for a 2068 whatever its type says: nothing else
 * takes one.
 * Languages: a file is in its own ZXDB language, or its title's when it has none. A
 * slot holds one file, English preferred, so a title's files in another language can
 * lose out: `l` lists every language the title can be played in, and `v` holds the
 * files for each one the default slots do not already serve.
 * Peripherals: `h` lists the ones a title requires or supports, joysticks aside, from
 * ZXDB's `relations` and the few additions in src/library/zxdb-peripherals.ts.
 * The compact schema matches
 * RawCatalog/RawGame in src/library/catalog.ts (short keys; genre, publisher, language
 * & peripheral are indices into shared dictionaries).
 */

import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileLanguages, languageNames } from '../src/library/zxdb-languages.ts';
import {
  OTHER_LIGHT_PENS, REMARKED_LINKS, REMARKED_ULAPLUS, ULAPLUS_TAG, peripheralGroup, type PeripheralGroup,
} from '../src/library/zxdb-peripherals.ts';

// ── CLI config ────────────────────────────────────────────────────────────

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const HERE = dirname(fileURLToPath(import.meta.url));
// Default: the SQLite that `pnpm run catalog:db` writes next to this script.
const DB_FILE = resolve(HERE, arg('file', 'zxdb.sqlite'));
// Which machine family to include (matched with SQL LIKE against machinetypes.text).
const MACHINE_LIKE = arg('machine', 'ZX-Spectrum%');
// ZXDB machinetype ids of the Russian clones, included alongside the family above.
const MT_PENTAGON = 14;
const MT_SCORPION = 15;
// ZXDB machinetype ids of the Timex machines: the Timex Computer 2048, the Tx2068
// (TS2068 and TC2068), and the dual for a file that runs on either.
const MT_TC2048 = 11;
const MT_TX2068 = 12;
const MT_TC2048_TX2068 = 13;
const MT_NEXT = 27;
const isTimexMt = (mt: number | null | undefined): boolean => mt === MT_TC2048 || mt === MT_TX2068 || mt === MT_TC2048_TX2068;

/** Tx2068 entries whose TC2048-tagged tape runs on both machines. ZXDB tags 54 tapes of
 *  its Tx2068 entries TC2048; run on the emulated machines, all work on a 2068, and only
 *  these entries' work on a TC2048 as well. */
const TX2068_ENTRIES_ALSO_TC2048 = new Set([
  4000001, 4000026, 4000054, 4000220, 4000223, 4000234, 4000237,
  4000243, 4000245, 4000246, 4000247, 4000255, 4000260, 4000266,
]);
/** TimexPLAY: ZXDB calls it a TC2048 program, but it needs a 2068. */
const TC2048_ENTRIES_NEEDING_TX2068 = new Set([33351]);

/** The Timex machines a file runs on, from its own machine type or else its entry's;
 *  null when that type is not a Timex. */
function timexFit(d: DownRow): { tc2048: boolean; tx2068: boolean } | null {
  const mt = d.mt ?? d.emt;
  if (!isTimexMt(mt)) return null;
  if (mt === MT_TC2048_TX2068) return { tc2048: true, tx2068: true };
  if (mt === MT_TX2068) return { tc2048: false, tx2068: true };
  // Tagged TC2048 under an entry for the 2068: a mistake in ZXDB (see above).
  if (d.emt === MT_TX2068) return { tc2048: TX2068_ENTRIES_ALSO_TC2048.has(d.id), tx2068: true };
  if (TC2048_ENTRIES_NEEDING_TX2068.has(d.id)) return { tc2048: false, tx2068: true };
  return { tc2048: true, tx2068: false };
}
// RawGame.c bits: which clone(s) the entry (or one of its files) is tagged for.
const CLONE_PENTAGON = 1;
const CLONE_SCORPION = 2;
const OUT_DIR = resolve(HERE, 'out');

// ── Row shapes ────────────────────────────────────────────────────────────

interface MetaRow { id: number; title: string; year: number | null; genre: string | null; publisher: string | null; mt: number | null; avail: string; lang: string | null; }
interface DownRow { id: number; link: string; ft: number; mt: number | null; emt: number | null; rel: number | null; lang: string | null; elang: string | null; }

// Compact output schema — keep in sync with src/library/catalog.ts. Each media
// format retains one preferred file for its native machine class.
interface RawMedia {
  a?: string;                 // 16K/16K-48K tape (.tzx preferred)
  f?: string;                 // 48K tape (.tzx preferred)
  k?: string;                 // 128K tape
  d?: string;                 // +3 disk (side A / disk 1 when multi-side)
  b?: string;                 // Beta Disk image (.trd preferred, else .scl): Pentagon/Scorpion
  ds?: [string, string][];    // extra disk sides: [file_link, label]
  m?: string; mk?: string;    // MGT +D disk (48K / 128K class)
  u?: string; uk?: string;    // Interface 1 microdrive (48K / 128K class)
  tf?: string;                // Timex TC2048 tape (.tzx preferred)
  tn?: string;                // Timex TC2048 snapshot (.szx > .z80 > .sna)
  tx?: string;                // Timex 2068 tape, the same file as `tf` when it runs on both
  txn?: string;               // Timex 2068 snapshot
  dk?: string;                // Timex 2068 dock cartridge (.dck)
  n16?: string;               // 16K/16K-48K snapshot (.szx > .z80 > .sna)
  n?: string;                 // 48K snapshot
  nk?: string;                // 128K snapshot
  r?: string;                 // Interface 2 ROM cartridge (16K/48K only)
}
interface RawVariant extends RawMedia { l: number; }   // l: the one language these files are for
interface RawGame extends RawMedia {
  i: number;                  // ZXDB entry id
  t: string;
  y?: number; g?: number; p?: number; s?: string;
  sm?: string;                // multicolour .mlt screen (a client that can read it prefers it to a raster `s`)
  c?: number;                 // clone tags, bitmask: 1 = Pentagon, 2 = Scorpion
  l?: number[];               // languages it can be played in, absent when ZXDB names none
  v?: RawVariant[];           // files for the languages the slots above do not serve
  h?: number[];               // peripherals it requires or supports, absent when none
  x?: DeniedClass;            // distribution denied: no media slots, this is the smallest machine it runs on
}
type DeniedClass = 16 | 48 | 128 | 3;   // 3 = +3 only
interface RawCatalog { genres: string[]; publishers: string[]; languages: string[]; peripherals: [PeripheralGroup, string][]; games: RawGame[]; }

/**
 * Native model bucket from ZXDB's machinetype_id. The 16K/48K dual remains in
 * the 16K slot: it can run on either 16K or 48K, and compatibility expansion is
 * handled by the client. Untagged downloads stay in the conservative 48K slot.
 * The Pentagon and Scorpion are 128K-class machines.
 */
function nativeBucket(mt: number | null | undefined): '16' | '48' | '128' {
  switch (mt) {
    case 1: case 2: return '16';
    case 4: case 5: case 7: case 8: case 9: case 10: case 14: case 15: case 27: return '128';
    default: return '48';
  }
}

/** The smallest machine a denied title runs on, from its entry's machinetype_id. It
 *  has no files to tell the client that. A 48K/128K dual (4) counts as 48K. */
function deniedClass(mt: number | null): DeniedClass {
  if (mt === 4) return 48;
  if (mt === 8 || mt === 9) return 3;
  return Number(nativeBucket(mt)) as DeniedClass;
}

// Snapshot format preference: .szx (3) > .z80 (2) > .sna (1); 0 = not a snapshot.
function snapRank(link: string): number {
  const l = link.toLowerCase();
  if (/\.szx(\.zip)?$/.test(l)) return 3;
  if (/\.z80(\.zip)?$/.test(l)) return 2;
  if (/\.sna(\.zip)?$/.test(l)) return 1;
  return 0;
}

// A disk filename denoting a distinct side/part to KEEP (e.g. "(SideA)",
// "(Disk1SideB)") — as opposed to a fix/alt re-dump to drop.
const DISK_PART = /\([^)]*(side\s*[ab12]|disk\s*[ab12]|disc\s*[ab12]|part\s*[12])[^)]*\)/i;
// Re-dump / variant markers: drop these when collapsing to one logical disk.
const DISK_ALT = /\((fixed|alt|crack|lightgun|trainer)|_\d+\.dsk\.zip$/i;

/** Human label for a side/part disk, derived from its filename parenthetical:
 *  "(SideA)" → "Side A", "(Disk1SideB)" → "Disk 1 Side B". */
function partLabel(base: string): string {
  const m = base.match(/\(([^)]*(?:side|disk|disc|part)[^)]*)\)/i);
  if (!m) return 'Disk';
  return m[1]
    .replace(/(side|disk|disc|part)/gi, w => ` ${w[0].toUpperCase()}${w.slice(1).toLowerCase()} `)
    .replace(/([a-z])(\d)/gi, '$1 $2').replace(/(\d)([a-z])/gi, '$1 $2')
    .replace(/\s+/g, ' ').trim();
}

/** Collapse an entry's disk links into a primary `d` plus any extra `ds` sides.
 *  Prefer English disks, then the original release (lowest release_seq) so budget
 *  re-issues don't win; then ≥2 side/part files ⇒ a multi-side set (keep all,
 *  labelled), otherwise one logical disk — prefer the cleanest dump over
 *  (fixed)/_2/(alt) re-dumps. */
function resolveDisks(all: { link: string; rel: number; en: boolean }[]): { d?: string; ds?: [string, string][] } {
  if (all.length === 0) return {};
  const pool = all.some(x => x.en) ? all.filter(x => x.en) : all;
  const minRel = Math.min(...pool.map(x => x.rel));
  const disks = pool.filter(x => x.rel === minRel).map(x => x.link);
  const parts = disks.filter(l => DISK_PART.test(basename(l)));
  if (parts.length >= 2) {
    const labelled = parts
      .map(l => [l, partLabel(basename(l))] as [string, string])
      .sort((a, b) => a[1].localeCompare(b[1]));
    const [first, ...rest] = labelled;
    return { d: first[0], ds: rest.length ? rest : undefined };
  }
  const clean = disks.filter(l => !DISK_ALT.test(basename(l)));
  const pick = (clean.length ? clean : disks).sort((a, b) => basename(a).length - basename(b).length)[0];
  return { d: pick };
}

function main(): void {
  const db = new DatabaseSync(DB_FILE, { readOnly: true });

  // Pre-flight: show the machine types we're matching so the operator can sanity
  // check the LIKE filter (ZXDB has many Spectrum variants plus ZX80/81/etc).
  const machines = db.prepare('SELECT text FROM machinetypes WHERE text LIKE ? OR id IN (?, ?, ?, ?, ?) ORDER BY id').all(MACHINE_LIKE, MT_PENTAGON, MT_SCORPION, MT_TC2048, MT_TC2048_TX2068, MT_TX2068) as { text: string }[];
  console.log(`machinetypes matching "${MACHINE_LIKE}": ${machines.map(m => m.text).join(', ') || '(none!)'}`);

  // Entry metadata: original release (release_seq 0), first publisher, genre.
  const meta = db.prepare(
    `SELECT e.id AS id, e.title AS title, r.release_year AS year,
            g.text AS genre, l.name AS publisher, e.machinetype_id AS mt,
            e.availabletype_id AS avail, e.language_id AS lang
       FROM entries e
       JOIN machinetypes m   ON m.id = e.machinetype_id AND (m.text LIKE ? OR m.id IN (?, ?, ?, ?, ?))
  LEFT JOIN releases r        ON r.entry_id = e.id AND r.release_seq = 0
  LEFT JOIN publishers p      ON p.entry_id = e.id AND p.release_seq = 0 AND p.publisher_seq = 1
  LEFT JOIN labels l          ON l.id = p.label_id
  LEFT JOIN genretypes g      ON g.id = e.genretype_id
      WHERE e.availabletype_id IN ('A', 'D', 'S')
        AND e.is_xrated = 0`,
  ).all(MACHINE_LIKE, MT_PENTAGON, MT_SCORPION, MT_TC2048, MT_TC2048_TX2068, MT_TX2068) as unknown as MetaRow[];

  // Candidate downloads: tape images (filetype 8: .tzx/.tap), +3 disk images
  // (filetype 11: .dsk), MGT +D images (.mgt/.img), Interface 1 microdrives
  // (.mdr/.mdv), Beta Disk images (.trd/.scl — narrowed to the clones in JS
  // below), ROM cartridges (filetype 17: .rom, for the ZX Interface 2 —
  // 16K/48K only), and screen images (filetype 1 = loading, 2 = running) —
  // either a native .scr dump or a raster .gif/.png/.jpg. SQLite has no built-in
  // REGEXP, so match by suffix with LOWER()+LIKE. One entry may have several
  // — we dedupe in JS below. A denied entry yields its screens only.
  const downs = db.prepare(
    `SELECT d.entry_id AS id, d.file_link AS link, d.filetype_id AS ft, d.machinetype_id AS mt, e.machinetype_id AS emt, d.release_seq AS rel, d.language_id AS lang, e.language_id AS elang
       FROM downloads d
       JOIN entries e        ON e.id = d.entry_id
       JOIN machinetypes m   ON m.id = e.machinetype_id AND (m.text LIKE ? OR m.id IN (?, ?, ?, ?, ?))
      WHERE (e.availabletype_id = 'A' OR (e.availabletype_id IN ('D', 'S') AND d.filetype_id IN (1, 2)))
        AND ( (d.filetype_id = 8  AND (LOWER(d.file_link) LIKE '%.tzx.zip' OR LOWER(d.file_link) LIKE '%.tap.zip'))
            OR (d.filetype_id = 11 AND LOWER(d.file_link) LIKE '%.dsk.zip')
            OR LOWER(d.file_link) LIKE '%.mgt.zip' OR LOWER(d.file_link) LIKE '%.img.zip'
            OR LOWER(d.file_link) LIKE '%.mdr.zip' OR LOWER(d.file_link) LIKE '%.mdv.zip'
            OR LOWER(d.file_link) LIKE '%.trd.zip' OR LOWER(d.file_link) LIKE '%.scl.zip'
           OR (d.filetype_id = 17 AND LOWER(d.file_link) LIKE '%.rom.zip')
           OR LOWER(d.file_link) LIKE '%.dck.zip'
           OR (d.filetype_id IN (1, 2) AND (LOWER(d.file_link) LIKE '%.scr'
                OR LOWER(d.file_link) LIKE '%.gif' OR LOWER(d.file_link) LIKE '%.png'
                OR LOWER(d.file_link) LIKE '%.jpg' OR LOWER(d.file_link) LIKE '%.jpeg'
                OR LOWER(d.file_link) LIKE '%.mlt'))
           OR LOWER(d.file_link) LIKE '%.szx' OR LOWER(d.file_link) LIKE '%.szx.zip'
           OR LOWER(d.file_link) LIKE '%.z80' OR LOWER(d.file_link) LIKE '%.z80.zip'
           OR LOWER(d.file_link) LIKE '%.sna' OR LOWER(d.file_link) LIKE '%.sna.zip' )`,
  ).all(MACHINE_LIKE, MT_PENTAGON, MT_SCORPION, MT_TC2048, MT_TC2048_TX2068, MT_TX2068) as unknown as DownRow[];

  const languageRows = db.prepare('SELECT id, text FROM languages').all() as { id: string; text: string }[];
  const languageTable = new Map(languageRows.map(r => [r.id, languageNames(r.text)]));
  const languagesOf = (d: DownRow) => fileLanguages(d.lang, d.elang, languageTable);

  // Which peripherals each program goes with: [group, name], by entry.
  const hardware = new Map((db.prepare(
    `SELECT e.id AS id, e.title AS title, g.text AS genre
       FROM entries e LEFT JOIN genretypes g ON g.id = e.genretype_id
      WHERE e.id BETWEEN 1000000 AND 1999999`,
  ).all() as { id: number; title: string; genre: string | null }[]).map(r => [r.id, r]));
  const links = db.prepare(
    `SELECT entry_id AS id, original_id AS hw FROM relations WHERE relationtype_id IN ('h', 't')`,
  ).all() as { id: number; hw: number }[];
  const ulaplus = db.prepare('SELECT entry_id AS id FROM members WHERE tag_id = ?').all(ULAPLUS_TAG) as { id: number }[];

  db.close();

  const peripheralsByEntry = new Map<number, Map<string, PeripheralGroup>>();
  const addPeripheral = (id: number, group: PeripheralGroup | null, name: string) => {
    if (group === null) return;
    const list = peripheralsByEntry.get(id);
    if (list) list.set(name, group); else peripheralsByEntry.set(id, new Map([[name, group]]));
  };
  for (const [id, hw] of [...links.map(l => [l.id, l.hw] as const), ...REMARKED_LINKS]) {
    const h = hardware.get(hw);
    if (h) addPeripheral(id, peripheralGroup(h.title, h.genre), h.title);
  }
  for (const id of OTHER_LIGHT_PENS) addPeripheral(id, 'Light pen', 'Other light pens');
  for (const id of [...ulaplus.map(r => r.id), ...REMARKED_ULAPLUS]) addPeripheral(id, 'Video', 'ULAplus');

  // Per entry: best 16K/48K/128K tape (each prefers .tzx over .tap), all +3
  // disk links (resolved to a primary + sides later), MGT/Interface 1 media by
  // 48K/128K class, snapshots, and one screen image (prefer a native .scr over a
  // raster, then a loading screen, ft 1, over an in-game one, ft 2).
  // Classify by file extension — snapshots share no single filetype_id.
  // Selection priority for each slot: English first, then the ORIGINAL release
  // (lowest release_seq) over budget re-issues (Erbe, Mastertronic, …), then the
  // per-media format rank (.tzx>.tap for tapes, .szx>.z80>.sna for snapshots).
  // Untagged release_seq sorts last; only the file's own language_id 'en' counts as
  // English here. Its title's language is not used: files left untagged are often
  // odd ones (instructions, reduced versions) that must not beat the tagged one.
  interface Pick { link: string; en: boolean; rel: number; rank: number; }
  interface Slot {
    tape16?: Pick; tape48?: Pick; tape128?: Pick;
    disks: { link: string; rel: number; en: boolean }[];
    mgt48?: Pick; mgt128?: Pick; microdrive48?: Pick; microdrive128?: Pick;
    snap16?: Pick; snap48?: Pick; snap128?: Pick; rom?: Pick; beta?: Pick;
    tapeTc?: Pick; snapTc?: Pick;      // Timex TC2048 tape / snapshot
    tapeTx?: Pick; snapTx?: Pick;      // Timex 2068 tape / snapshot
    dock?: Pick;                       // Timex 2068 dock cartridge
    clones: number;
    screen?: string; screenScore?: number;
    screenMlt?: string; screenMltScore?: number;
  }
  const better = (en: boolean, rel: number, rank: number, cur?: Pick) => {
    if (!cur) return true;
    if (en !== cur.en) return en;          // English beats non-English
    if (rel !== cur.rel) return rel < cur.rel;  // then the original release
    return rank > cur.rank;                // then the better format
  };

  const selectFiles = (rows: readonly DownRow[]): Slot => {
    const slot: Slot = { disks: [], clones: 0 };
    for (const d of rows) {
      if (d.link.toLowerCase().endsWith('.dck.zip')) {
        // Hot Z also comes as an EXROM cartridge, which does not start by itself.
        const pick = { link: d.link, en: d.lang === 'en', rel: d.rel ?? 999, rank: /exrom/i.test(basename(d.link)) ? 0 : 1 };
        if (better(pick.en, pick.rel, pick.rank, slot.dock)) slot.dock = pick;
        continue;
      }
      // An entry of a Timex type yields only Timex files.
      const timex = timexFit(d);
      if (isTimexMt(d.emt) && timex === null) continue;
      const l = d.link.toLowerCase();
      const rel = d.rel ?? 999;
      const en = d.lang === 'en';
      const snap = snapRank(l);
      const b = nativeBucket(d.mt);
      if (l.endsWith('.trd.zip') || l.endsWith('.scl.zip')) {
        // Beta Disk images are kept only for the clones (see the scope note above).
        const tag = d.mt === MT_PENTAGON || d.emt === MT_PENTAGON ? CLONE_PENTAGON
          : d.mt === MT_SCORPION || d.emt === MT_SCORPION ? CLONE_SCORPION : 0;
        if (tag) {
          slot.clones |= tag;
          const rank = l.endsWith('.trd.zip') ? 1 : 0;
          if (better(en, rel, rank, slot.beta)) slot.beta = { link: d.link, en, rel, rank };
        }
        continue;
      }
      // A file tagged for a clone marks its entry even when the entry itself is plain 48K/128K.
      if (d.mt === MT_PENTAGON) slot.clones |= CLONE_PENTAGON;
      else if (d.mt === MT_SCORPION) slot.clones |= CLONE_SCORPION;
      // A Timex file: tape and snapshot only, in slots of their own. Disks, cartridges
      // and microdrives are not offered for it; its screens (below) are like any other
      // entry's.
      if (timex !== null && d.ft !== 1 && d.ft !== 2) {
        if (l.endsWith('.tzx.zip') || l.endsWith('.tap.zip')) {
          const rank = l.endsWith('.tzx.zip') ? 1 : 0;
          if (timex.tc2048 && better(en, rel, rank, slot.tapeTc)) slot.tapeTc = { link: d.link, en, rel, rank };
          if (timex.tx2068 && better(en, rel, rank, slot.tapeTx)) slot.tapeTx = { link: d.link, en, rel, rank };
        } else if (snap > 0) {
          if (timex.tc2048 && better(en, rel, snap, slot.snapTc)) slot.snapTc = { link: d.link, en, rel, rank: snap };
          if (timex.tx2068 && better(en, rel, snap, slot.snapTx)) slot.snapTx = { link: d.link, en, rel, rank: snap };
        }
        continue;
      }
      if (l.endsWith('.dsk.zip')) {
        slot.disks.push({ link: d.link, rel, en });
      } else if (l.endsWith('.tzx.zip') || l.endsWith('.tap.zip')) {
        const rank = l.endsWith('.tzx.zip') ? 1 : 0;
        const cur = b === '16' ? slot.tape16 : b === '128' ? slot.tape128 : slot.tape48;
        if (better(en, rel, rank, cur)) {
          const t = { link: d.link, en, rel, rank };
          if (b === '16') slot.tape16 = t;
          else if (b === '128') slot.tape128 = t;
          else slot.tape48 = t;
        }
      } else if (l.endsWith('.mgt.zip') || l.endsWith('.img.zip')) {
        const cur = b === '128' ? slot.mgt128 : slot.mgt48;
        if (better(en, rel, 0, cur)) {
          if (b === '128') slot.mgt128 = { link: d.link, en, rel, rank: 0 };
          else slot.mgt48 = { link: d.link, en, rel, rank: 0 };
        }
      } else if (l.endsWith('.mdr.zip') || l.endsWith('.mdv.zip')) {
        const cur = b === '128' ? slot.microdrive128 : slot.microdrive48;
        if (better(en, rel, 0, cur)) {
          if (b === '128') slot.microdrive128 = { link: d.link, en, rel, rank: 0 };
          else slot.microdrive48 = { link: d.link, en, rel, rank: 0 };
        }
      } else if (l.endsWith('.rom.zip')) {
        // Interface 2 cartridges only fit the 16K/48K edge connector — drop any
        // row a 128K-class machinetype snuck in under (see isInterface2Capable).
        if (b !== '128' && better(en, rel, 0, slot.rom)) {
          slot.rom = { link: d.link, en, rel, rank: 0 };
        }
      } else if (snap > 0) {
        const cur = b === '16' ? slot.snap16 : b === '128' ? slot.snap128 : slot.snap48;
        if (better(en, rel, snap, cur)) {
          const s = { link: d.link, en, rel, rank: snap };
          if (b === '16') slot.snap16 = s;
          else if (b === '128') slot.snap128 = s;
          else slot.snap48 = s;
        }
      } else if ((d.ft === 1 || d.ft === 2) && l.endsWith('.mlt')) {
        // A multicolour screen: its own slot, a loading screen (ft 1) over an in-game one.
        const score = d.ft === 1 ? 1 : 0;
        if (score > (slot.screenMltScore ?? -1)) { slot.screenMlt = d.link; slot.screenMltScore = score; }
      } else if (d.ft === 1 || d.ft === 2) {
        // Prefer a native .scr (renders pixel-perfect) over a raster screenshot,
        // and a loading screen (ft 1) over an in-game one (ft 2) within each.
        const score = (l.endsWith('.scr') ? 100 : 10) + (d.ft === 1 ? 1 : 0);
        if (score > (slot.screenScore ?? -1)) { slot.screen = d.link; slot.screenScore = score; }
      }
    }
    return slot;
  };

  // The slots as catalog fields.
  const mediaFields = (f: Slot): RawMedia => {
    const { d, ds } = resolveDisks(f.disks);
    const m: RawMedia = {};
    if (f.tape16) m.a = f.tape16.link;
    if (f.tape48) m.f = f.tape48.link;
    if (f.tape128) m.k = f.tape128.link;
    if (d) m.d = d;
    if (ds) m.ds = ds;
    if (f.beta) m.b = f.beta.link;
    if (f.mgt48) m.m = f.mgt48.link;
    if (f.mgt128) m.mk = f.mgt128.link;
    if (f.microdrive48) m.u = f.microdrive48.link;
    if (f.microdrive128) m.uk = f.microdrive128.link;
    if (f.rom) m.r = f.rom.link;
    if (f.tapeTc) m.tf = f.tapeTc.link;
    if (f.snapTc) m.tn = f.snapTc.link;
    if (f.tapeTx) m.tx = f.tapeTx.link;
    if (f.snapTx) m.txn = f.snapTx.link;
    if (f.dock) m.dk = f.dock.link;
    if (f.snap16) m.n16 = f.snap16.link;
    if (f.snap48) m.n = f.snap48.link;
    if (f.snap128) m.nk = f.snap128.link;
    return m;
  };

  const downsByEntry = new Map<number, DownRow[]>();
  for (const d of downs) {
    const list = downsByEntry.get(d.id);
    if (list) list.push(d); else downsByEntry.set(d.id, [d]);
  }

  // Dictionaries for genre/publisher/language → small integer indices.
  const genres: string[] = [];
  const publishers: string[] = [];
  const languages: string[] = [];
  const peripherals: [PeripheralGroup, string][] = [];
  const genreIdx = new Map<string, number>();
  const pubIdx = new Map<string, number>();
  const langIdx = new Map<string, number>();
  const periphIdx = new Map<string, number>();
  const intern = (val: string | null, list: string[], idx: Map<string, number>): number | undefined => {
    if (!val) return undefined;
    let i = idx.get(val);
    if (i === undefined) { i = list.length; list.push(val); idx.set(val, i); }
    return i;
  };

  const peripheralsOf = (id: number): number[] => [...peripheralsByEntry.get(id) ?? []].map(([name, group]) => {
    let i = periphIdx.get(name);
    if (i === undefined) { i = peripherals.length; peripherals.push([group, name]); periphIdx.set(name, i); }
    return i;
  });

  const games: RawGame[] = [];
  for (const row of meta) {
    const denied = row.avail !== 'A';
    // Nothing here emulates a Next, and `x` has no value for a 2068 (ZXDB has no denied
    // Tx2068 title), so theirs are left out.
    if (denied && (row.mt === MT_NEXT || row.mt === MT_TX2068)) continue;
    const rows = downsByEntry.get(row.id) ?? [];
    const f = selectFiles(rows);
    const media = mediaFields(f);
    if (!denied && Object.keys(media).length === 0) continue;   // no playable file → skip
    const g: RawGame = { i: row.id, t: row.title };
    if (row.year) g.y = row.year;
    const gi = intern(row.genre, genres, genreIdx);
    if (gi !== undefined) g.g = gi;
    const pi = intern(row.publisher, publishers, pubIdx);
    if (pi !== undefined) g.p = pi;
    const h = peripheralsOf(row.id);
    if (h.length) g.h = h;
    if (denied) {
      g.x = deniedClass(row.mt);
      if (f.screen) g.s = f.screen;
      if (f.screenMlt) g.sm = f.screenMlt;
      const l = (languageTable.get(row.lang ?? '') ?? []).map(name => intern(name, languages, langIdx)!);
      if (l.length) g.l = l;
      if (row.mt === MT_PENTAGON) g.c = CLONE_PENTAGON;
      else if (row.mt === MT_SCORPION) g.c = CLONE_SCORPION;
      games.push(g);
      continue;
    }
    Object.assign(g, media);
    if (f.screen) g.s = f.screen;
    if (f.screenMlt) g.sm = f.screenMlt;
    const clones = f.clones | (row.mt === MT_PENTAGON ? CLONE_PENTAGON : row.mt === MT_SCORPION ? CLONE_SCORPION : 0);
    if (clones) g.c = clones;
    // Every language the title can be played in, picking again from only the files in
    // it. The result is stored when it is not what the default slots already hold.
    const l: number[] = [];
    const variants: RawVariant[] = [];
    for (const name of new Set(rows.flatMap(languagesOf))) {
      const inLanguage = mediaFields(selectFiles(rows.filter(r => languagesOf(r).includes(name))));
      if (Object.keys(inLanguage).length === 0) continue;       // only its screens are in it
      const li = intern(name, languages, langIdx)!;
      l.push(li);
      if (JSON.stringify(inLanguage) !== JSON.stringify(media)) variants.push({ l: li, ...inLanguage });
    }
    if (l.length) g.l = l;
    if (variants.length) g.v = variants;
    games.push(g);
  }

  // Stable order: alphabetical by title for predictable diffs / a nicer default list.
  games.sort((a, b) => a.t.localeCompare(b.t));

  const catalog: RawCatalog = { genres, publishers, languages, peripherals, games };
  const json = JSON.stringify(catalog);
  const gz = gzipSync(Buffer.from(json), { level: 9 });

  // Content hash → clients fetch the tiny version file each load and only
  // re-download the catalog when this changes (see fetchCatalog in catalog.ts).
  const version = createHash('sha256').update(json).digest('hex').slice(0, 12);

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(resolve(OUT_DIR, 'catalog.json'), json);
  writeFileSync(resolve(OUT_DIR, 'catalog.json.gz'), gz);
  writeFileSync(resolve(OUT_DIR, 'catalog-version.json'), JSON.stringify({ version }));

  const mb = (n: number) => (n / 1024 / 1024).toFixed(2);
  console.log(`games:      ${games.length}`);
  console.log(`distribution denied: ${games.filter(g => g.x).length}   with a screen: ${games.filter(g => g.x && (g.s || g.sm)).length}`);
  console.log(`with screen:${games.filter(g => g.s).length}   with multicolour .mlt screen: ${games.filter(g => g.sm).length}   .mlt only (no other screen): ${games.filter(g => g.sm && !g.s).length}`);
  console.log(`tapes 16/48/128: ${games.filter(g => g.a).length} / ${games.filter(g => g.f).length} / ${games.filter(g => g.k).length}`);
  console.log(`+3 disks: ${games.filter(g => g.d).length}   MGT 48/128: ${games.filter(g => g.m).length} / ${games.filter(g => g.mk).length}   microdrive 48/128: ${games.filter(g => g.u).length} / ${games.filter(g => g.uk).length}`);
  console.log(`snapshots 16/48/128: ${games.filter(g => g.n16).length} / ${games.filter(g => g.n).length} / ${games.filter(g => g.nk).length}   multi-side: ${games.filter(g => g.ds).length}`);
  console.log(`ROM cartridges: ${games.filter(g => g.r).length}`);
  console.log(`Timex TC2048 tapes/snapshots: ${games.filter(g => g.tf).length} / ${games.filter(g => g.tn).length}   titles with either: ${games.filter(g => g.tf || g.tn).length}`);
  console.log(`Timex 2068 tapes/snapshots: ${games.filter(g => g.tx).length} / ${games.filter(g => g.txn).length}   of them also for a TC2048: ${games.filter(g => g.tx && g.tx === g.tf).length}   dock cartridges: ${games.filter(g => g.dk).length}`);
  console.log(`Beta disks: ${games.filter(g => g.b).length}   Pentagon-tagged: ${games.filter(g => (g.c ?? 0) & CLONE_PENTAGON).length}   Scorpion-tagged: ${games.filter(g => (g.c ?? 0) & CLONE_SCORPION).length}`);
  console.log(`genres:     ${genres.length}   publishers: ${publishers.length}`);
  const perLanguage = languages.map((name, i) => ({ name, n: games.filter(g => g.l?.includes(i)).length })).sort((a, b) => b.n - a.n);
  console.log(`languages:  ${languages.length} (${perLanguage.map(p => `${p.name} ${p.n}`).join(', ')}, none given ${games.filter(g => !g.l).length})`);
  console.log(`titles with files kept for another language: ${games.filter(g => g.v).length}`);
  const perPeripheral = peripherals.map(([group, name], i) => ({ group, name, n: games.filter(g => g.h?.includes(i)).length }));
  console.log(`titles with a peripheral: ${games.filter(g => g.h).length}`);
  for (const group of new Set(peripherals.map(p => p[0]))) {
    console.log(`  ${group}: ${perPeripheral.filter(p => p.group === group).sort((a, b) => b.n - a.n).map(p => `${p.name} ${p.n}`).join(', ')}`);
  }
  console.log(`raw JSON:   ${mb(json.length)} MB`);
  console.log(`gzipped:    ${mb(gz.length)} MB`);
  console.log(`version:    ${version}`);
  console.log(`written to: ${OUT_DIR}`);
  console.log('next: pnpm run deploy:catalog  (uploads catalog.json.gz + catalog-version.json to R2)');
  // Decision gate (see plan): if gzip is much over ~3 MB, prefer the Worker+D1
  // search endpoint (Option B) over shipping this as a static file.
}

main();
