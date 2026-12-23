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
const defaultNotes = version === '0.3.1957' ? [
  "Windows 客户端修复京东广告报表上传失败后托盘菜单消失的问题。试点账号可查看同步状态并立即重试。",
  "已授权店铺的报表改为分段上传，合并校验通过后才更新数据。保留原有授权和暂停设置。"
] : version === '0.3.1956' ? [
  "Windows 客户端新增京东广告报表自动回传，仅向获授权的试点账号开放。首次开启须在客户端确认店铺和数据范围。",
  "开启后每 5 分钟同步一次，可从系统托盘暂停或立即回传。退出账号或客户端后停止。"
] : version === '0.3.1955' ? [
  "改价提醒显示采集价和实际采集时间。沿用当天早些时候的报价时，弹窗会特别标明。",
  "本轮重新采集后，即使价格没有变化，待处理提醒也会更新采集时间。"
] : [
  '日常业务页面在线更新，不再随每次网站发布下载安装包。',
  '客户端在空闲时准备更新，请保存工作后再确认重启安装。',
];
const notes = defaultNotes;
fs.writeFileSync(packageFile, JSON.stringify(packageInfo, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'release-notes.json'), JSON.stringify({ version, notes }, null, 2) + '\n');
