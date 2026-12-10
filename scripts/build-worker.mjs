import { createHash } from 'node:crypto';
import { copyFile, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const dist = 'dist';
async function filesIn(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesIn(path) : path;
  }));
  return nested.flat();
}
const template = await readFile('scripts/worker-template.js', 'utf8');
// Decorative demo photographs are optional; do not copy them into the device cache on first visit.
const files = (await filesIn(dist))
  .filter(path => !['sw.js', 'CNAME'].includes(relative(dist, path)) && !/\.webp$/i.test(path))
  .sort();
const hash = createHash('sha256').update(template);
const urls = [];
for (const path of files) {
  const url = relative(dist, path).split(sep).join('/');
  hash.update(url).update('\0').update(await readFile(path));
  // Bind the live consent document to the release digest. Fetch it over the network.
  // The private lab page is never precached: it is always fetched over the network.
  if (url !== 'mcp-consent.html' && !url.startsWith('ricettedaprovare/') && !/^assets\/lab-[^/]+\.(js|css)$/.test(url)) urls.push(url);
}
const source = template.replace('__BUILD_ID__', hash.digest('hex').slice(0, 20))
  .replace('/* BUILD_FILES */ []', JSON.stringify(urls));
await writeFile(join(dist, 'sw.js'), source);
console.log(`Offline build includes ${urls.length} files.`);

// Keep the approved domain in the package. The browser only precaches app resources.
if (process.argv.includes('--pages')) {
  await copyFile('CNAME', join(dist, 'CNAME'));
}
