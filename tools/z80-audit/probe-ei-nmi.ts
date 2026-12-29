/** Half-clock view of the interrupt flip-flops when an NMI follows EI, DI or NOP. */
import { Chip } from './chip.ts';
const c = new Chip(process.argv[2]);
const nets = ['iff1', 'iff2', 'iff_wr', '_iff_wr_req', 'int_ack', 'nmi_ack', 'instr3', 'pla97', 'decode_inhibit'].filter((n) => c.net.names.has(n));
for (const [label, pre, op] of [['DI : EI, NMI', 0xF3, 0xFB], ['EI : DI, NMI', 0xFB, 0xF3], ['EI : NOP, NMI', 0xFB, 0x00], ['EI NOP : EI, NMI', 0xFB, 0xFB], ['DI : EI, no NMI', 0xF3, 0xFB]] as const) {
  c.mem.fill(0); c.mem.set([0x31, 0, 0x80, pre, 0, 0, op, 0, 0]);
  c.mem.set([0xED, 0x57, 0], 0x66);
  c.reset();
  while (!(c.accesses.at(-1)?.kind === 'M1' && c.accesses.at(-1)!.addr === 6)) c.tick();
  if (!label.includes('no NMI')) c.pin('_nmi', false);
  console.log(`${label}\n   ${nets.join(' ')}`);
  for (let i = 0; i < 9; i++) { const s = c.tick(); console.log(`   ${s.m1 ? 'M1 ' : '   '}M${s.m}T${s.t} ${s.ab.toString(16).padStart(4, '0')}  ${nets.map((n) => c.net.get(c.net.net(n))).join('   ')}`); }
}
