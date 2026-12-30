/**
 * TOSEC file-name parser.
 *
 * TOSEC names every image to one convention (the TOSEC Naming Convention,
 * tosecdev.org): a title, then round-bracket fields in a fixed order, then
 * square-bracket dump flags:
 *
 *   Title v1.0 (demo) (1983)(Publisher)(system)(video)(country)(language)
 *     (copyright)(devstatus)(media)(label)[cr][f][h][m][p][t][tr][o][u][v][b][a][!][more info]
 *
 * Only the date and publisher fields are mandatory. A field that does not
 * apply is left out rather than left empty, so after the publisher the
 * optional fields are recognised by their values, not their positions. The
 * one field allowed before the date is the demo marker, which is separated
 * from the title by a space ("Title (demo) (2000)(…)").
 *
 * Pure and headless: used by the catalogue builders under `tools/` and by
 * tests.
 */

/** A square-bracket dump flag. `n` is the variant number ("[a2]" → 2), `note`
 *  the text after it ("[h Karrsoft]" → "Karrsoft"). */
export interface TosecDumpFlag {
  readonly code: TosecDumpCode;
  readonly n?: number;
  readonly note?: string;
}

/** The TOSEC dump-info codes, in the convention's order. */
export type TosecDumpCode =
  | 'cr' | 'f' | 'h' | 'm' | 'p' | 't' | 'tr' | 'o' | 'u' | 'v' | 'b' | 'a' | '!';

const DUMP_CODES: readonly TosecDumpCode[] = ['cr', 'tr', 'f', 'h', 'm', 'p', 't', 'o', 'u', 'v', 'b', 'a', '!'];

export interface TosecName {
  /** The title, version included ("Mine Storm v2.00"). */
  readonly title: string;
  /** The demo marker's text ("demo", "demo-playable", …), when present. */
  readonly demo?: string;
  /** The date as written: "1983", "198x", "19xx", "2003-05", "2003-05-12". */
  readonly date: string;
  /** The first year the date pins down, or null for "19xx"/"198x". */
  readonly year: number | null;
  /** Publishers, split on " - "; empty when TOSEC records it as unknown ("-"). */
  readonly publishers: readonly string[];
  /** Copyright status: PD, FW, SW, CW, GW, … (field present only when not
   *  commercial). */
  readonly copyright?: string;
  /** Development status: alpha, beta, preview, pre-release, proto. */
  readonly devStatus?: string;
  /** Round-bracket fields that are none of the above (system, video,
   *  country, language, media, label), in order. */
  readonly other: readonly string[];
  /** The dump flags, in order. */
  readonly flags: readonly TosecDumpFlag[];
  /** Square-bracket fields that are not dump flags ("[lightpen]"). */
  readonly moreInfo: readonly string[];
}

const DATE = /^(\d{2}[\dx]{2})(-[\dx]{2}(-[\dx]{2})?)?$/;
const COPYRIGHT = new Set(['CW', 'CW-R', 'FW', 'GW', 'GW-R', 'LW', 'PD', 'SW', 'SW-R']);
const DEV_STATUS = new Set(['alpha', 'beta', 'preview', 'pre-release', 'proto']);
const DEMO = /^demo(-[a-z]+)?$/;

/** Split a bracket body into a dump flag, or null when it is "more info". */
function dumpFlag(body: string): TosecDumpFlag | null {
  for (const code of DUMP_CODES) {
    if (!body.startsWith(code)) continue;
    const rest = body.slice(code.length);
    const m = /^(\d*)(?: (.+))?$/.exec(rest);
    if (!m) continue;
    const flag: { code: TosecDumpCode; n?: number; note?: string } = { code };
    if (m[1]) flag.n = Number(m[1]);
    if (m[2]) flag.note = m[2];
    return flag;
  }
  return null;
}

/**
 * Parse a TOSEC file name (with or without its extension). Returns null when
 * the name does not follow the convention (no date field) — TOSEC's own
 * "ZZZ-UNK-" unidentified files, for instance.
 */
export function parseTosecName(fileName: string): TosecName | null {
  const name = fileName.replace(/\.[A-Za-z0-9]{1,4}$/, '');
  const firstParen = name.indexOf(' (');
  if (firstParen <= 0) return null;
  const title = name.slice(0, firstParen).trim();

  // Tokenise the rest into ( … ) and [ … ] groups. Text between groups other
  // than the single spaces the convention allows means a malformed name.
  const groups: { kind: '(' | '['; body: string }[] = [];
  let i = firstParen;
  while (i < name.length) {
    const ch = name[i];
    if (ch === ' ') { i++; continue; }
    if (ch !== '(' && ch !== '[') return null;
    const close = name.indexOf(ch === '(' ? ')' : ']', i + 1);
    if (close < 0) return null;
    groups.push({ kind: ch, body: name.slice(i + 1, close) });
    i = close + 1;
  }

  let g = 0;
  let demo: string | undefined;
  if (groups[g]?.kind === '(' && DEMO.test(groups[g].body)) demo = groups[g++].body;
  const dateGroup = groups[g];
  if (dateGroup?.kind !== '(' || !DATE.test(dateGroup.body)) return null;
  const date = dateGroup.body;
  g++;
  const pubGroup = groups[g];
  if (pubGroup?.kind !== '(') return null;
  g++;
  const publishers = pubGroup.body === '-' ? [] : pubGroup.body.split(' - ').map(s => s.trim()).filter(Boolean);

  let copyright: string | undefined;
  let devStatus: string | undefined;
  const other: string[] = [];
  const flags: TosecDumpFlag[] = [];
  const moreInfo: string[] = [];
  for (; g < groups.length; g++) {
    const { kind, body } = groups[g];
    if (kind === '(') {
      if (flags.length || moreInfo.length) return null; // round after square
      if (COPYRIGHT.has(body)) copyright = body;
      else if (DEV_STATUS.has(body)) devStatus = body;
      else other.push(body);
    } else {
      const flag = dumpFlag(body);
      if (flag) flags.push(flag);
      else moreInfo.push(body);
    }
  }

  const yearMatch = /^(\d{4})/.exec(date);
  return {
    title,
    ...(demo ? { demo } : {}),
    date,
    year: yearMatch ? Number(yearMatch[1]) : null,
    publishers,
    ...(copyright ? { copyright } : {}),
    ...(devStatus ? { devStatus } : {}),
    other,
    flags,
    moreInfo,
  };
}

/** True when the name carries the given dump flag. */
export function hasDumpFlag(name: TosecName, code: TosecDumpCode): boolean {
  return name.flags.some(f => f.code === code);
}

/** Lower is better: the clean dump first, then verified, alternates, and the
 *  rest, with bad dumps last. */
export function dumpRank(n: TosecName): number {
  if (hasDumpFlag(n, 'b')) return 100;
  let rank = 0;
  for (const f of n.flags) {
    switch (f.code) {
      case '!': rank -= 1; break;
      case 'a': rank += 2 + (f.n ?? 1) * 0.01; break;
      case 'o': rank += 5; break;
      case 'f': rank += 6; break;
      case 'h': rank += 10; break;
      case 't': rank += 12; break;
      default: rank += 8; break;
    }
  }
  return rank;
}

/** TOSEC dump flags, spelt out for the dump picker. */
const DUMP_FLAGS: Record<string, string> = {
  a: 'alternate', b: 'bad dump', f: 'fixed', h: 'hack', o: 'overdump', p: 'pirate', t: 'trained', '!': 'verified',
};

/** Square brackets in words: "[h Fred Taft][a2]" → "hack (Fred Taft),
 *  alternate". Those that are not dump flags ("[64k]") stay as written. */
export function describeDumpFlags(label: string): string {
  return [...label.matchAll(/\[([^\]]*)\]/g)].map(([, body]) => {
    const flag = DUMP_FLAGS[body[0]];
    if (!flag || !/^.\d*(\s|$)/.test(body)) return body;
    const note = body.replace(/^.\d*\s*/, '');
    return note ? `${flag} (${note})` : flag;
  }).join(', ');
}
