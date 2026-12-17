// Run after pack:win. Verify and upload the two executables and their block maps
// before submitting the manifest through the website release center.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { validateManifest, releaseAssetUrl } = require('../update-policy.cjs');
const { parseBlockMap } = require('../differential-update.cjs');
const { version } = require('../package.json');
const release = require('../release-notes.json');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');

async function makePortableBlockMap(filename) {
  const installerTools = createRequire(require.resolve('electron-builder/package.json'));
  const builder = path.dirname(installerTools.resolve('app-builder-lib/package.json'));
  const { buildBlockMap } = require(path.join(builder, 'out/targets/blockmap/blockmap.js'));
  await buildBlockMap(filename, 'gzip', filename + '.blockmap');
}

async function packageInfo(installer) {
  const url = releaseAssetUrl(version, installer);
  const filename = path.join(dist, new URL(url).pathname.split('/').at(-1));
  if (!installer) await makePortableBlockMap(filename);
  const { size } = fs.statSync(filename);
  const map = fs.readFileSync(filename + '.blockmap');
  parseBlockMap(map, size);
  const hash = createHash('sha256');
  let first = true;
  for await (const chunk of fs.createReadStream(filename)) {
    if (first && chunk.subarray(0,2).toString() !== 'MZ') throw new Error('Not a Windows executable: ' + filename);
    first = false;
    hash.update(chunk);
  }
  return { url, size, sha256: hash.digest('hex'),
    blockMap: { size:map.length, sha256:createHash('sha256').update(map).digest('hex') } };
}

async function main() {
  if (release.version !== version) throw new Error('Release notes do not match package version');
  const [portable, installer] = await Promise.all([packageInfo(false), packageInfo(true)]);
  const platforms = { 'win32-x64': portable, 'win32-x64-setup': installer };
  const manifest = { schema:1, version, publishedAt:new Date().toISOString(), notes:release.notes, platforms };
  validateManifest(manifest);
  validateManifest(manifest, {installer:true});
  const destination = path.resolve(root,'dist/desktop-update.json');
  fs.writeFileSync(destination, JSON.stringify(manifest,null,2) + '\n');
  console.log(JSON.stringify({version,destination,platforms}));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
