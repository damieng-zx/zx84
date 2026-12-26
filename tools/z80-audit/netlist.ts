/**
 * Headless switch-level simulation of the NMOS Z80, for auditing our core.
 *
 * Reads the chip description (transistors, pull-ups, net names) from a local
 * Z80Explorer clone given by path. None of that data is copied here: it is
 * CC BY-NC-SA 4.0 and must stay outside this repository.
 *
 * Model: a net is high or low. Nets joined by conducting transistors form a
 * group which takes one value: ground beats power beats a pull-up/driven pin,
 * and an undriven group keeps the charge of its most heavily loaded member.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const GND = 1;
const PWR = 2;

export class Netlist {
  readonly names = new Map<string, number>();
  private readonly n: number;
  private readonly state: Uint8Array;
  /** 0 = undriven, 1 = held low from outside, 2 = held high (pull-up or pin). */
  private readonly drive: Uint8Array;
  private readonly on: Uint8Array;
  private readonly tc1: Uint16Array;
  private readonly tc2: Uint16Array;
  private readonly gateStart: Uint32Array;
  private readonly gateList: Uint16Array;
  private readonly chanStart: Uint32Array;
  private readonly chanList: Uint16Array;
  private readonly mark: Uint32Array;
  private readonly queued: Uint32Array;
  private stamp = 0;
  private wave = 0;
  private list: Uint16Array;
  private next: Uint16Array;
  private listLen = 0;
  private nextLen = 0;
  private readonly group: Uint16Array;
  private groupLen = 0;

  constructor(explorerDir: string) {
    const chip = join(explorerDir, 'resource', 'chip');
    // Parsed as text on purpose: these are data files, never evaluated.
    for (const file of ['nodenames.js', 'netnames.js']) {
      for (const m of readFileSync(join(chip, file), 'utf8').matchAll(/^\s*(\w+)\s*:\s*(\d+)\s*,/gm)) {
        this.names.set(m[1], +m[2]);
      }
    }
    const trans: [number, number, number][] = [];
    let max = 0;
    for (const m of readFileSync(join(chip, 'transdefs.js'), 'utf8')
      .matchAll(/\['t\d+',(\d+),(\d+),(\d+),\[[^\]]*\],\[[^\]]*\],(true|false)/g)) {
      if (m[4] === 'true') continue; // a pull-up drawn as a transistor
      const t: [number, number, number] = [+m[1], +m[2], +m[3]];
      trans.push(t);
      max = Math.max(max, ...t);
    }
    this.n = max + 1;
    this.state = new Uint8Array(this.n);
    this.drive = new Uint8Array(this.n);
    this.on = new Uint8Array(trans.length);
    this.tc1 = Uint16Array.from(trans, (t) => t[1]);
    this.tc2 = Uint16Array.from(trans, (t) => t[2]);
    const gates: number[][] = Array.from({ length: this.n }, () => []);
    const chans: number[][] = Array.from({ length: this.n }, () => []);
    trans.forEach(([g, a, b], i) => {
      gates[g].push(i);
      chans[a].push(i);
      if (b !== a) chans[b].push(i);
    });
    [this.gateStart, this.gateList] = pack(gates);
    [this.chanStart, this.chanList] = pack(chans);
    for (const m of readFileSync(join(chip, 'segdefs.js'), 'utf8').matchAll(/^\[\s*(\d+),'([+-])'/gm)) {
      if (m[2] === '+' && +m[1] < this.n) this.drive[+m[1]] = 2;
    }
    this.mark = new Uint32Array(this.n);
    this.queued = new Uint32Array(this.n);
    this.list = new Uint16Array(this.n);
    this.next = new Uint16Array(this.n);
    this.group = new Uint16Array(this.n);
    this.state[PWR] = 1;
  }

  net(name: string): number {
    const id = this.names.get(name);
    if (id === undefined) throw new Error(`no net called ${name}`);
    return id;
  }

  get(id: number): number { return this.state[id]; }

  bus(ids: readonly number[]): number {
    let v = 0;
    for (let i = 0; i < ids.length; i++) v |= this.state[ids[i]] << i;
    return v;
  }

  set(id: number, high: boolean): void {
    const d = high ? 2 : 1;
    if (this.drive[id] === d) return;
    this.drive[id] = d;
    this.list[0] = id;
    this.listLen = 1;
    this.settle();
  }

  settleAll(): void {
    this.listLen = 0;
    for (let i = 3; i < this.n; i++) {
      if (this.gateStart[i] !== this.gateStart[i + 1] || this.chanStart[i] !== this.chanStart[i + 1]) {
        this.list[this.listLen++] = i;
      }
    }
    this.settle();
  }

  private settle(): void {
    for (let guard = 0; this.listLen > 0; guard++) {
      if (guard > 1000) throw new Error('netlist does not settle');
      this.wave++;
      this.nextLen = 0;
      for (let i = 0; i < this.listLen; i++) this.recalc(this.list[i]);
      const t = this.list; this.list = this.next; this.next = t;
      this.listLen = this.nextLen;
    }
  }

  private queue(id: number): void {
    if (id <= PWR || this.queued[id] === this.wave) return;
    this.queued[id] = this.wave;
    this.next[this.nextLen++] = id;
  }

  private recalc(id: number): void {
    const { state, group, on, chanStart, chanList, tc1, tc2, mark, drive, gateStart, gateList } = this;
    const stamp = ++this.stamp;
    let gnd = false;
    let pwr = false;
    this.groupLen = 1;
    group[0] = id;
    mark[id] = stamp;
    for (let i = 0; i < this.groupLen; i++) {
      const n = group[i];
      for (let k = chanStart[n], e = chanStart[n + 1]; k < e; k++) {
        const t = chanList[k];
        if (on[t] === 0) continue;
        const o = tc1[t] === n ? tc2[t] : tc1[t];
        if (o === GND) gnd = true;
        else if (o === PWR) pwr = true;
        else if (mark[o] !== stamp) { mark[o] = stamp; group[this.groupLen++] = o; }
      }
    }
    let v = -1;
    if (gnd) v = 0;
    else if (pwr) v = 1;
    else {
      let best = -1;
      let charge = 0;
      for (let i = 0; i < this.groupLen; i++) {
        const n = group[i];
        if (drive[n] !== 0) { v = drive[n] - 1; break; }
        const load = gateStart[n + 1] - gateStart[n];
        if (load > best) { best = load; charge = state[n]; }
      }
      if (v < 0) v = charge;
    }
    for (let i = 0; i < this.groupLen; i++) {
      const n = group[i];
      if (state[n] === v) continue;
      state[n] = v;
      for (let k = gateStart[n], e = gateStart[n + 1]; k < e; k++) {
        const t = gateList[k];
        if (on[t] === v) continue;
        on[t] = v;
        this.queue(tc1[t]);
        this.queue(tc2[t]);
      }
    }
  }

  save(): { state: Uint8Array; drive: Uint8Array; on: Uint8Array } {
    return { state: this.state.slice(), drive: this.drive.slice(), on: this.on.slice() };
  }

  restore(s: { state: Uint8Array; drive: Uint8Array; on: Uint8Array }): void {
    this.state.set(s.state);
    this.drive.set(s.drive);
    this.on.set(s.on);
  }
}

function pack(lists: number[][]): [Uint32Array, Uint16Array] {
  const start = new Uint32Array(lists.length + 1);
  lists.forEach((l, i) => { start[i + 1] = start[i] + l.length; });
  return [start, Uint16Array.from(lists.flat())];
}
