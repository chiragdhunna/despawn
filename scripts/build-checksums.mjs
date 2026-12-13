import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';

const outputs = [
  'adapters/cloudflare/dist',
  'adapters/node/dist',
  'apps/owner/dist',
  'apps/viewer/dist',
];

async function files(root, directory) {
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  const paths = await Promise.all(
    entries.map(async (entry) => {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) return files(root, path);
      if (entry.isFile()) return [path];
      throw new Error(`Unexpected build output: ${path}`);
    }),
  );
  return paths.flat();
}

const root = process.argv[2] ?? '.';
const directories = await Promise.all(outputs.map((directory) => files(root, directory)));
for (const [index, paths] of directories.entries()) {
  if (paths.length === 0) throw new Error(`No files built in ${outputs[index]}`);
}
for (const path of directories.flat().sort()) {
  const checksum = createHash('sha256')
    .update(await readFile(join(root, path)))
    .digest('hex');
  process.stdout.write(`${checksum}  ${path}\n`);
}
