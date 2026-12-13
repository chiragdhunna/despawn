import { cp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath, URL } from 'node:url';
import { build } from 'esbuild';

const local = (path) => fileURLToPath(new URL(path, import.meta.url));
const assets = local('./dist/public/');
await mkdir(assets, { recursive: true });
// The local Worker can hold the public directory open while browser assets are refreshed.
await Promise.all(
  ['app', 'v'].map((base) =>
    rm(local(`./dist/public/${base}/`), { recursive: true, force: true, maxRetries: 3 }),
  ),
);
await Promise.all([
  cp(local('../../apps/owner/dist/'), local('./dist/public/app/'), { recursive: true }),
  cp(local('../../apps/viewer/dist/'), local('./dist/public/v/'), { recursive: true }),
  build({
    entryPoints: [local('./src/worker.ts')],
    outfile: local('./dist/worker.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    external: ['cloudflare:workers'],
  }),
]);
