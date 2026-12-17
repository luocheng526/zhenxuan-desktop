const { spawnSync } = require('node:child_process');
const path = require('node:path');

const entry = path.join(path.dirname(require.resolve('electron-builder/package.json')),
  require('electron-builder/package.json').bin['electron-builder']);
// Keeping the release compression consistent lets successive installers reuse their compressed blocks.
const result = spawnSync(process.execPath, [entry, '--win', 'portable', 'nsis', '--x64', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_BUILDER_COMPRESSION_LEVEL: '3' },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
