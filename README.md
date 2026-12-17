# 甄选未来桌面客户端

Windows 和 macOS 使用同一套 Electron 客户端。运行环境为 Node.js 24 和 pnpm 10。测试使用本地模拟服务。业务系统、用户数据、员工登录凭据和正式签名服务均不属于此项目。

```sh
pnpm install --frozen-lockfile --ignore-scripts
node node_modules/electron/install.js
pnpm test
```

Windows 下先用 `node scripts/prepare-site-release.cjs 0.3.1` 设置测试版本，再运行 `pnpm pack:win --publish never` 和 `node scripts/update-manifest.cjs`。macOS 下运行 `pnpm pack:mac 0.3.1`。正式版仍从公司原有更新通道获取。

工作流仅响应维护者发起的手动构建。每次构建输出临时草稿，客户端更新需要独立的版本审核和校验。请勿将登录信息、业务资料或私钥提交到此仓库。
