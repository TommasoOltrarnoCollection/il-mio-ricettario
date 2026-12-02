import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';

const path = import.meta.resolve('@imagemagick/magick-wasm/magick.wasm');
const bytes = await readFile(new URL(path));
const expected = '9d4d47d8cce4317c8dd2c05a57d896d71d99af454ac5d2ab51b43058cee417ae';
if (createHash('sha256').update(bytes).digest('hex') !== expected) {
  throw new Error('ImageMagick WASM does not match the reviewed dependency');
}
await writeFile(new URL('../supabase/functions/antonino/magick.wasm', import.meta.url),bytes);
