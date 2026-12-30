/**
 * check-readme-machines.ts — compare the README's machine table and the machine
 * index (docs/machines/README.md) against the machine registry.
 *
 * The registry is the parts catalog; anything registered must be documented.
 *   pnpm exec tsx tools/check-readme-machines.ts
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { registry } from '../src/machines/registry.ts';

const ROOT = path.join(import.meta.dirname, '..');
const SHEETS = path.join(ROOT, 'docs', 'machines');
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const index = fs.readFileSync(path.join(SHEETS, 'README.md'), 'utf8');

// Registered model ids, in registry order.
const registered = registry.flatMap((entry) => entry.models as readonly string[]);

const sheetsOnDisk = fs.readdirSync(SHEETS)
  .filter((n) => n.endsWith('.md') && n !== 'TEMPLATE.md' && n !== 'README.md')
  .map((n) => n.replace(/\.md$/, ''));

// Both tables link every sheet on disk, and every link exists.
const problems: string[] = [];
function checkLinks(name: string, text: string, link: RegExp): void {
  const linked = new Set([...text.matchAll(link)].map((m) => m[1]));
  for (const sheet of sheetsOnDisk) {
    if (!linked.has(sheet)) problems.push(`${name} does not link the ${sheet} sheet`);
  }
  for (const sheet of linked) {
    if (!sheetsOnDisk.includes(sheet)) problems.push(`${name} links a missing sheet: ${sheet}`);
  }
}
checkLinks('README.md', readme, /\]\(docs\/machines\/([a-z0-9-]+)\.md\)/g);
checkLinks('docs/machines/README.md', index, /\]\(([a-z0-9-]+)\.md\)/g);

// The index gives every model id, in backquotes, and no id that is not registered.
const indexed = new Set(
  index.split('\n').filter((line) => line.startsWith('| ['))
    .flatMap((line) => [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1])),
);
const undocumented = registered.filter((id) => !indexed.has(id));
if (undocumented.length) problems.push(`docs/machines/README.md never mentions model id(s): ${undocumented.join(' ')}`);
const unknown = [...indexed].filter((id) => !registered.includes(id));
if (unknown.length) problems.push(`docs/machines/README.md lists unregistered model id(s): ${unknown.join(' ')}`);

console.log(`${registry.length} machine kind(s), ${registered.length} model id(s), ${sheetsOnDisk.length} sheet(s)`);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log('README and machine index cover every registered machine and sheet');
}
