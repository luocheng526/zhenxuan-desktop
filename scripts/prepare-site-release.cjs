const fs = require('node:fs');
const path = require('node:path');

const version = process.argv[2];
if (!/^0\.[23]\.(0|[1-9]\d*)$/.test(version || '') || Number(version.split('.')[2]) > 65535) {
  throw new Error('桌面 App 版本号无效');
}
const root = path.resolve(__dirname, '..');
const packageFile = path.join(root, 'package.json');
const packageInfo = JSON.parse(fs.readFileSync(packageFile, 'utf8'));
packageInfo.version = version;
const defaultNotes = [
  '版本发布中心已发布新版本。安装后可继续使用甄选未来。',
  '连续落后 10 个桌面版发布版本时，App 会自动提醒。也可以随时点击右上角「App 更新」。',
];
const notes = defaultNotes;
fs.writeFileSync(packageFile, JSON.stringify(packageInfo, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'release-notes.json'), JSON.stringify({ version, notes }, null, 2) + '\n');
