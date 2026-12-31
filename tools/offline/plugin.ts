import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import type { firmwareManifest } from './firmware.ts';
import sizes from './sizes.json';
import { version } from '../../package.json';

/** Follow the emitted imports so the cost of e.g. a shared keyboard and
 * its stylesheet is counted once across the models which use it. */
export function offlineManifest(): Plugin {
  return {
    name: 'zx84-offline',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        // Run the headless registry in Node only, outside the browser bundle.
        const catalogue: ReturnType<typeof firmwareManifest> = JSON.parse(execFileSync(process.execPath,
          ['--import', 'tsx', 'tools/offline/list.ts'], { encoding: 'utf8' }));
        const bytes: Record<string, number> = {};
        for (const url of catalogue.firmware) {
          const size = (sizes as Record<string, number>)[url];
          if (!size) this.error(`Missing size for ${url}. Run pnpm exec tsx tools/offline/measure.ts`);
          bytes[url] = size;
        }
        const common = new Set<string>();
        const families = new Map<string, Set<string>>();
        for (const { kind } of Object.values(catalogue.models)) families.set(kind, new Set());
        const hash = createHash('sha256');
        function include(path: string, data: string | Uint8Array) {
          bytes[path] = Buffer.byteLength(data);
          hash.update(data);
        }
        for (const file of ['favicon.ico', 'favicon.svg', 'apple-touch-icon.png', 'mascot.svg']) {
          include('/' + file, readFileSync('public/' + file));
          common.add('/' + file);
        }
        function collect(file: string, into: Set<string>) {
          if (into.has('/' + file)) return;
          into.add('/' + file);
          const chunk = bundle[file];
          if (chunk?.type !== 'chunk') return;
          for (const dep of chunk.imports) collect(dep, into);
          for (const css of chunk.viteMetadata?.importedCss ?? []) into.add('/' + css);
          for (const asset of chunk.viteMetadata?.importedAssets ?? []) into.add('/' + asset);
        }
        for (const [file, item] of Object.entries(bundle)) {
          if (file === 'index.html') {
            include('/', item.type === 'asset' ? item.source : item.code);
            common.add('/');
          } else if (file.startsWith('assets/')) {
            include('/' + file, item.type === 'asset' ? item.source : item.code);
            if (item.type !== 'chunk' || !(item.isEntry || item.isDynamicEntry)) continue;
            const kind = item.facadeModuleId?.match(/\/src\/machines\/([^/]+)\//)?.[1];
            collect(file, (kind && families.get(kind)) || common);
          }
        }
        if (!common.has('/')) this.error('Missing offline entry page');
        // Keep standalone assets (e.g. CSS font URLs) available to every model.
        const assigned = new Set([...families.values()].flatMap(set => [...set]));
        for (const path of Object.keys(bytes)) if (path.startsWith('/') && !assigned.has(path)) common.add(path);
        const models: Record<string, string[]> = {};
        for (const [id, { kind, files }] of Object.entries(catalogue.models)) {
          models[id] = [...[...families.get(kind)!].filter(path => !common.has(path)), ...files];
        }
        // Only the transport changes. The ordered file list and existing byte
        // counts let the browser restore each original URL without decoding JS.
        const paths = [...assigned].filter(path => !common.has(path) && /\.(js|css)$/.test(path)).sort();
        const source = Buffer.concat(paths.map(path => {
          const item = bundle[path.slice(1)];
          return Buffer.from(item.type === 'chunk' ? item.code : item.source);
        }));
        const digest = createHash('sha256').update(source).digest();
        const fileName = `offline-machines-${digest.toString('hex').slice(0, 16)}.txt`;
        this.emitFile({ type: 'asset', fileName, source });
        const pack = { url: '/' + fileName, integrity: 'sha256-' + digest.toString('base64'), files: paths };
        const manifest = { version, assets: [...common], models, bytes, optional: catalogue.optional, pack };
        const id = hash.update(JSON.stringify(manifest)).digest('hex');
        this.emitFile({ type: 'asset', fileName: 'offline.json', source: JSON.stringify({ id, ...manifest }) });
      },
    },
  };
}
