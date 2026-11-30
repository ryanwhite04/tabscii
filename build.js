import { createReadStream } from 'node:fs';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const source = path.join(root, 'src');
const output = path.join(root, 'dist');
const soundfontRevision = '044fab8e1456bfafc5776e86dfd6bb8697149aef';
const soundfontUrl = `https://cdn.jsdelivr.net/gh/gleitz/midi-js-soundfonts@${soundfontRevision}/FluidR3_GM/acoustic_grand_piano-mp3.js`;

function within(directory, name) {
  const result = path.resolve(directory, name);
  const relative = path.relative(directory, result);
  if (relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw new Error(`Path is outside its directory: ${name}`);
  }
  return result;
}

async function copyFile(from, to = from) {
  await mkdir(path.dirname(path.join(output, to)), { recursive: true });
  await cp(path.join(source, from), path.join(output, to));
}

async function copyTextFiles(directory, destination) {
  await mkdir(destination, { recursive: true });
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      await copyTextFiles(path.join(directory, entry.name), path.join(destination, entry.name));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.txt')) {
      await cp(path.join(directory, entry.name), path.join(destination, entry.name));
    }
  }
}

async function filterCatalog(name, directory) {
  const filename = path.join(output, 'json', `${name}.json`);
  const catalog = JSON.parse(await readFile(filename, 'utf8'));
  let removed = 0;
  async function filter(group) {
    if (group.options) {
      const results = await Promise.all(group.options.map(async option => {
        try {
          const file = within(path.join(output, 'files', directory), decodeURIComponent(option.value));
          if (!file.toLowerCase().endsWith('.txt') || !(await stat(file)).isFile()) return null;
          return option;
        } catch {
          return null;
        }
      }));
      removed += results.filter(option => option === null).length;
      group.options = results.filter(Boolean);
    }
    if (group.optgroups) {
      await Promise.all(group.optgroups.map(filter));
      group.optgroups = group.optgroups.filter(group => group.options?.length || group.optgroups?.length);
    }
  }
  await filter(catalog);
  await writeFile(filename, `${JSON.stringify(catalog, null, 2)}\n`);
  if (removed) console.log(`Catalog ${name}: omitted ${removed} unavailable entries.`);
}

function parseSoundfont(text) {
  // MIDI.js wrappers initialize other empty objects before the actual samples.
  const assignment = /MIDI\.Soundfont\.[A-Za-z_0-9]+\s*=\s*/.exec(text);
  const start = text.indexOf('{', assignment ? assignment.index + assignment[0].length : 0);
  const end = text.lastIndexOf('}');
  if (start === -1 || end < start) throw new Error('Soundfont has no sample object.');
  // Upstream's object literal has a final trailing comma, unlike JSON.
  const samples = JSON.parse(text.slice(start, end + 1).replace(/,\s*}$/, '}'));
  const values = Object.values(samples);
  if (!values.length || values.some(value => typeof value !== 'string' || !value.startsWith('data:audio/'))) {
    throw new Error('Soundfont contains invalid audio samples.');
  }
  return samples;
}

async function bundlePiano() {
  const cache = path.join(root, '.cache', `piano-${soundfontRevision}.json`);
  let samples;
  try {
    samples = parseSoundfont(await readFile(cache, 'utf8'));
  } catch {
    console.log('Downloading the pinned FluidR3_GM piano soundfont...');
    const response = await fetch(soundfontUrl, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`Piano download failed: HTTP ${response.status}`);
    samples = parseSoundfont(await response.text());
    await mkdir(path.dirname(cache), { recursive: true });
    await writeFile(cache, JSON.stringify(samples));
  }
  const destination = path.join(output, 'assets', 'soundfonts');
  await mkdir(destination, { recursive: true });
  await writeFile(path.join(destination, 'acoustic_grand_piano.json'), JSON.stringify(samples));
  await writeFile(path.join(output, 'SOUNDFONT-ATTRIBUTION.txt'), [
    'FluidR3_GM piano samples, rendered for MIDI.js by the MIDI.js Soundfonts project.',
    'Source soundfont: FluidR3_GM.sf2. Sample license: Creative Commons Attribution 3.0.',
    'Sample source and attribution: https://github.com/gleitz/midi-js-soundfonts',
    'License: https://creativecommons.org/licenses/by/3.0/',
    `Pinned source: ${soundfontUrl}`,
    'Tabscii extracts the sample object from its JavaScript wrapper into JSON; audio samples are unchanged.',
    '',
  ].join('\n'));
}

async function build() {
  // The only recursive deletion target is the fixed build directory inside this repo.
  if (path.relative(root, output) !== 'dist') throw new Error('Invalid build directory');
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });

  for (const filename of [
    'index.html', 'index.css', 'index.js', 'string.js', 'audio.js', 'transport.js', '_redirects',
    'components/load-select/index.js',
  ]) await copyFile(filename);
  await cp(path.join(source, 'icons'), path.join(output, 'icons'), { recursive: true });
  for (const name of ['instruments', 'themes', 'tabscii', 'classtab']) {
    await copyFile(`json/${name}.json`);
  }
  await copyTextFiles(path.join(source, 'files'), path.join(output, 'files'));
  await Promise.all([
    filterCatalog('tabscii', 'tabscii'),
    filterCatalog('classtab', 'classtab'),
  ]);

  const ace = path.join(root, 'node_modules', 'ace-builds');
  const aceOutput = path.join(output, 'assets', 'ace-builds', 'src-noconflict');
  await mkdir(aceOutput, { recursive: true });
  const aceSource = path.join(ace, 'src-min-noconflict');
  let entries;
  try { entries = await readdir(aceSource); } catch {
    throw new Error('Ace is missing. Run npm ci before npm run build.');
  }
  for (const filename of entries) {
    if (filename === 'ace.js' || /^(theme-|mode-|worker-).+\.js$/.test(filename)) {
      await cp(path.join(aceSource, filename), path.join(aceOutput, filename));
    }
  }
  await cp(path.join(ace, 'LICENSE'), path.join(output, 'ACE-LICENSE.txt'));
  await bundlePiano();
  console.log('Built Tabscii in dist (text tabs, catalogs, pinned Ace and piano).');
}

async function serve() {
  const port = Number(process.env.PORT || 4181);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
  const host = process.env.HOST || '0.0.0.0';
  const types = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.woff': 'font/woff', '.woff2': 'font/woff2',
  };
  const server = createServer(async (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      const file = within(output, pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, ''));
      const info = await stat(file);
      if (!info.isFile()) throw new Error('Not a file');
      response.writeHead(200, {
        'Content-Type': types[path.extname(file)] || 'application/octet-stream',
        'Content-Length': info.size,
        'Cache-Control': 'no-store',
      });
      if (request.method === 'HEAD') response.end();
      else {
        const stream = createReadStream(file);
        // A rebuild can replace a file after stat() and before it is streamed.
        stream.on('error', () => response.destroy());
        stream.pipe(response);
      }
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  console.log(`Tabscii: http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`);
}

try {
  if (process.argv.includes('--preview')) {
    await stat(path.join(output, 'index.html'));
    await serve();
  } else {
    await build();
    if (process.argv.includes('--serve')) await serve();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
