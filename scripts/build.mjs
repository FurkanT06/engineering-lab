import { build } from 'esbuild';
import { readFile, writeFile, readdir, mkdir, rm, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const generated = join(root, '.generated');
await mkdir(generated, { recursive: true });

async function walk(directory) {
  const out = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) out.push(...await walk(path));
    else if (entry.isFile()) out.push(path);
  }
  return out.sort();
}

const sourceRoots = ['engines', 'worker', 'public', 'scripts', 'cli', 'tests', 'docs', 'fixtures', '.github'];
const sourceFiles = ['package.json', 'package-lock.json', 'README.md', '.gitignore'];
for (const directory of sourceRoots) for (const path of await walk(join(root, directory))) sourceFiles.push(relative(root, path));
sourceFiles.sort();
const hash = createHash('sha256');
for (const path of sourceFiles) { hash.update(path); hash.update('\0'); hash.update(await readFile(join(root, path))); hash.update('\0'); }
const fingerprint = hash.digest('hex');
await writeFile(join(generated, 'source-files.txt'), sourceFiles.join('\n') + '\n');
const archive = join(generated, 'engineering-lab-source.tar.gz');
const packed = spawnSync(process.env.LAB_TAR || 'tar', ['--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner', '-czf', archive, '-T', join(generated, 'source-files.txt')], { cwd: root, encoding: 'utf8' });
if (packed.status !== 0) throw new Error(`Source packaging requires GNU tar. On macOS, install GNU tar and set LAB_TAR=gtar. ${packed.error?.message || packed.stderr}`);

const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml' };
const assets = {};
for (const directory of ['public', 'engines', 'docs', 'fixtures']) {
  for (const path of await walk(join(root, directory))) {
    const key = '/' + (directory === 'public' ? relative(join(root, directory), path) : relative(root, path));
    assets[key] = { type: types[extname(path)] ?? 'text/plain; charset=utf-8', body: await readFile(path, 'utf8') };
  }
}
assets['/downloads/engineering-lab-source.tar.gz'] = { type: 'application/gzip', encoding: 'base64', body: (await readFile(archive)).toString('base64') };
assets['/source-manifest.json'] = { type: 'application/json; charset=utf-8', body: JSON.stringify({ version: '1.0.0', sourceFingerprint: fingerprint, algorithm: 'SHA-256 of sorted path, NUL, file bytes, NUL', files: sourceFiles }, null, 2) };
await writeFile(join(generated, 'assets.mjs'), `export const metadata = ${JSON.stringify({ sourceFingerprint: fingerprint })};\nexport const assets = ${JSON.stringify(assets)};\n`);
await rm(join(root, 'dist'), { recursive: true, force: true });
await mkdir(join(root, 'dist/server'), { recursive: true });
await mkdir(join(root, 'dist/.openai'), { recursive: true });
await build({ entryPoints: [join(root, 'worker/index.mjs')], outfile: join(root, 'dist/server/index.js'), bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: false, legalComments: 'none' });
try { await copyFile(join(root, '.openai/hosting.json'), join(root, 'dist/.openai/hosting.json')); }
catch (error) {
  if (error.code !== 'ENOENT') throw error;
  await writeFile(join(root, 'dist/.openai/hosting.json'), JSON.stringify({ d1: null, r2: null }));
}
console.log(JSON.stringify({ built: 'dist/server/index.js', sourceFingerprint: fingerprint, embeddedAssets: Object.keys(assets).length, downloadableSourceBytes: (await readFile(archive)).byteLength }));
