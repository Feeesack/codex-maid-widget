# macOS 通用安装包

**0.5.40** 支持运行 macOS 13 及以上版本的 Apple Silicon 和 Intel 电脑。两种芯片使用同一份 [通用安装包](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/Codex-Maid-Widget-0.5.40-macOS-universal.pkg)。请对照 [SHA256SUMS](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/SHA256SUMS) 核对下载文件，再按照[安装说明](docs/INSTALLATION.md#macos)操作。应用使用临时签名，安装包未经 Developer ID 签名和 Apple 公证。

[本版说明](docs/releases/0.5.40.md)列出验证结果和已知限制。GitHub Actions 在两种架构上安装同一份包，检查应用启动、本地控制、MCP 和登录助手。Spaces、全屏、多显示器、Retina 缩放、声音、登录会话与真实账号仍需在个人电脑上体验。

[Mac 源码](macos/README.md)位于 `macos/`，Windows 与 Ubuntu 共用根目录源码。三端共用根目录 `package.json` 中的版本号。构建前运行 `node distribution/check-versions.cjs`，其余步骤见[构建指南](docs/BUILDING.md#macos-universal-package)。
