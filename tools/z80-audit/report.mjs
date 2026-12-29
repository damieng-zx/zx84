// Merge shard output: node report.mjs <files...>
import { readFileSync } from 'node:fs';
const all = {}; const cov = new Set(); let steps = 0, cases = 0;
const [verbose, ...files] = process.argv.slice(2);
for (const f of files) {
  const j = JSON.parse(readFileSync(f, 'utf8'));
  steps += j.steps; cases += j.cases; j.covered.forEach((c) => cov.add(c));
  for (const [k, v] of Object.entries(j.found)) { if (all[k]) all[k].n += v.n; else all[k] = v; }
}
console.log(`${cases} cases, ${steps} instructions compared, ${cov.size} distinct opcodes, ${Object.keys(all).length} mismatch classes`);
const byField = {};
for (const [k, v] of Object.entries(all)) { const [op, f] = k.split('|'); (byField[f] ??= []).push([op, v]); }
for (const [f, l] of Object.entries(byField)) {
  l.sort((a, b) => b[1].n - a[1].n);
  console.log(`\n== ${f}: ${l.length} opcodes: ${l.slice(0, 60).map(([o, v]) => `${o}(${v.n})`).join(', ')}`);
  for (const [o, v] of l.slice(0, +verbose)) console.log(`   ${o}\n     ours ${v.ours}\n     chip ${v.chip}\n     ${v.ctx}`);
}
