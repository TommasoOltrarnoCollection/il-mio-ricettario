import { readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';

for (const name of await readdir('dist/assets')) {
  if (/^(?:bread|pasta|dessert)(?:-thumb)?\.webp$/.test(name)) await unlink(join('dist/assets', name));
}
