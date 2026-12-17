const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const packageFile = path.join(root, 'package.json');
const distributable = '甄选未来.app';
const sparkleVersion = '2.10.1';
const sparkleSHA = '1a856d2a9edb8e628de88121d7be04cf0e2167f8641650b78fca00b14244cf27';
const dmgVersion = version => 'ZhenxuanFuture-' + version + '-mac-universal.dmg';
const run = (program, args, options = {}) => execFileSync(program, args, { cwd: root, stdio: 'inherit', ...options });

function prepareSparkle(directory) {
  const archive = path.join(directory, 'sparkle.tar.xz');
  const release = 'https://github.com/sparkle-project/Sparkle/releases/download/' + sparkleVersion + '/Sparkle-' + sparkleVersion + '.tar.xz';
  run('/usr/bin/curl', ['-fsSL', '--retry', '3', '--max-time', '90', '-o', archive, release]);
  const hash = createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
  if (hash !== sparkleSHA) throw new Error('Sparkle 发行包校验失败');
  run('/usr/bin/tar', ['-xf', archive, '-C', directory]);
  const framework = path.join(directory, 'Sparkle.framework');
  if (!fs.existsSync(path.join(framework, 'Headers', 'Sparkle.h'))) throw new Error('Sparkle.framework is missing');
  const helper = path.join(directory, 'zhenxuan-sparkle');
  run('/usr/bin/xcrun', ['clang', '-fobjc-arc', '-fblocks', '-mmacosx-version-min=13.0',
    '-arch', 'arm64', '-arch', 'x86_64', '-F' + directory, '-framework', 'Sparkle', '-framework', 'AppKit',
    '-Wl,-rpath,@executable_path/../Frameworks', path.join(root, 'mac', 'sparkle-installer.m'), '-o', helper]);
  return { framework, helper, license: path.join(directory, 'LICENSE') };
}

function buildApp({ version, publicKey, sparkle, destination, smoke, architecture = '--universal' }) {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(publicKey || '') || !/^0\.3\.\d+$/.test(version)) {
    throw new Error('Sparkle 发布公钥或版本号无效');
  }
  const original = fs.readFileSync(packageFile);
  const config = JSON.parse(original);
  config.version = version;
  config.sparkleUpdates = true;
  delete config.macPreview;
  if (smoke) {
    config.sparkleSmoke = smoke;
    config.build.appId = 'cn.xingmai.zhenxuan.sparkle-smoke';
  }
  const env = { ...process.env };
  for (const key of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID']) {
    delete env[key];
  }
  const cli = path.join(path.dirname(require.resolve('electron-builder/package.json')), 'cli.js');
  try {
    fs.writeFileSync(packageFile, JSON.stringify(config, null, 2) + '\n');
    run(process.execPath, [cli, '--mac', 'dir', architecture, '--publish', 'never',
      '-c.directories.output=' + destination, '-c.mac.identity=-', '-c.mac.hardenedRuntime=false', '-c.mac.notarize=false'], { env });
  } finally { fs.writeFileSync(packageFile, original); }
  const target = path.join(destination, architecture === '--universal' ? 'mac-universal' : 'mac-arm64', distributable);
  const contents = path.join(target, 'Contents');
  run('/usr/bin/ditto', [sparkle.framework, path.join(contents, 'Frameworks', 'Sparkle.framework')]);
  fs.copyFileSync(sparkle.license, path.join(contents, 'Resources', 'Sparkle-LICENSE.txt'));
  const helper = path.join(contents, 'MacOS', 'zhenxuan-sparkle');
  fs.copyFileSync(sparkle.helper, helper);
  fs.chmodSync(helper, 0o755);
  const plist = path.join(contents, 'Info.plist');
  for (const [key, value] of [
    ['SUPublicEDKey', 'string ' + publicKey],
    ['SUEnableAutomaticChecks', 'bool false'],
    ['SUVerifyUpdateBeforeExtraction', 'bool true'],
    ['SUAllowsKeyRotationBeforeExtraction', 'bool false'],
  ]) run('/usr/libexec/PlistBuddy', ['-c', 'Add :' + key + ' ' + value, plist]);
  run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', target]);
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', target]);
  return target;
}

function makeDmg(app, destination, contents = []) {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'zx-mac-dmg-'));
  try {
    run('/usr/bin/ditto', [app, path.join(staging, distributable)]);
    fs.symlinkSync('/Applications', path.join(staging, 'Applications'));
    for (const file of contents) fs.copyFileSync(file, path.join(staging, path.basename(file)));
    run('/usr/bin/hdiutil', ['create', '-ov', '-format', 'UDZO', '-fs', 'HFS+', '-volname', '甄选未来',
      '-srcfolder', staging, destination]);
  } finally { fs.rmSync(staging, { recursive: true, force: true }); }
}

function main() {
  const version = process.argv[2] || require(packageFile).version;
  const publicKey = process.env.ZX_SPARKLE_PUBLIC_KEY || fs.readFileSync(path.join(root, 'mac', 'release-public-key.txt'), 'utf8').trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(publicKey || '')) throw new Error('需要设置 Sparkle 公钥 ZX_SPARKLE_PUBLIC_KEY');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'zx-sparkle-build-'));
  try {
    const sparkle = prepareSparkle(scratch);
    const app = buildApp({ version, publicKey, sparkle, destination: path.join(scratch, 'build') });
    const dist = path.join(root, 'dist');
    fs.mkdirSync(dist, { recursive: true });
    makeDmg(app, path.join(dist, dmgVersion(version)));
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
}
if (require.main === module) main();

module.exports = { root, run, prepareSparkle, buildApp, makeDmg, dmgVersion };
