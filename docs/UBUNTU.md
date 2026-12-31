# Ubuntu 24.04 LTS preview · amd64

[简体中文](#简体中文) · [Build](#build-and-check) · [Installation](#installation) · [Desktop test](#desktop-test)

This preview uses the root Electron app. It runs in a standalone window with an X11 display. On a Wayland desktop it requests XWayland when `DISPLAY` is available. Native Wayland positioning, Codex window attachment, automatic follow and automatic active-conversation detection are outside this preview. Select a conversation manually. Imported follow and attachment preferences are preserved but inactive on Linux.

Download the [0.5.40 Ubuntu preview](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/codex-maid-widget_0.5.40-rc1_amd64.deb) and [SHA256SUMS](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/SHA256SUMS). The preview is unsigned. Verify the source as well as the checksum. See the [release notes](releases/0.5.40.md#english) for the scope of testing.

The release filename uses `-rc1`. The Debian version inside the package is `0.5.40~rc1` so that a future stable package of the same version sorts higher. Local builds and CI retain `~rc1` in the filename.

## Build and check

Use an Ubuntu 24.04 amd64 build machine with Node.js 24, npm, Git, standard coreutils and `dpkg-deb`. Start at the repository root. The first build downloads the pinned Electron runtime if it is not already cached. The model preparation command downloads and verifies the pinned model files. The preview uses CPU inference.

```sh
ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci
node distribution/check-versions.cjs
node scripts/prepare-chat-semantic.cjs --download
node --test --test-concurrency=1 test/*.test.cjs
npm run build:linux
(cd release/linux && sha256sum --check *.deb.sha256)
```

For a Git checkout, export `SOURCE_DATE_EPOCH="$(git log -1 --format=%ct)"` before building to use the commit timestamp for Debian packaging. The build writes the package and its matching checksum under `release/linux/`. A packaged install includes Electron, native CPU dependencies and model weights and does not require a separate Node.js installation for the widget.

## Installation

For a release download, put the package and `SHA256SUMS` in the same directory. Run these commands there. Continue only if the package check reports `OK` and the version is `0.5.40~rc1`.

```sh
pkg='codex-maid-widget_0.5.40-rc1_amd64.deb'
grep -F "  $pkg" SHA256SUMS | sha256sum --check &&
  test "$(dpkg-deb --field "$pkg" Version)" = '0.5.40~rc1' &&
  sudo apt install "./$pkg" &&
  codex-maid-widget --demo
```

For a local build, run `sha256sum --check *.deb.sha256` in `release/linux/`. If it passes, install only the matching package with `sudo apt install ./codex-maid-widget_0.5.40~rc1_amd64.deb`. Start the app as your regular desktop user.

- The demo shows synthetic quota and usage. Right-click the character to open settings. Drag to reposition it. The tray can hide, reset and quit the widget.
- To turn off full mouse click-through without hovering over the widget, use the tray checkbox or `Ctrl+Alt+Shift+M`. If the shortcut is unavailable, open settings and turn off **Click through** there.
- If the desktop has no StatusNotifier/AppIndicator tray, run `codex-maid-widget --settings` or choose the Settings action in the desktop launcher. The settings window includes Show, Reset and Quit. Press `Ctrl+Q` there to quit. Launching the app again reveals a hidden widget. Quit the demo before starting normal mode.
- Start **Codex Maid Widget** in the application menu or run `codex-maid-widget` for normal use. Live quota needs a signed-in Codex CLI. The widget first looks in absolute directories in `PATH`, then `~/.local/bin`, `/usr/local/bin`, `/usr/bin` and `/snap/bin`. Desktop launchers may see a different `PATH` than your shell. To specify a CLI, quit the widget and run `CODEX_MAID_CODEX_PATH="/full/path/to/codex" codex-maid-widget`. A CLI installed through npm may also need Node.js in its own environment.
- Local usage comes from the selected Codex home, normally `~/.codex`. Set `CODEX_HOME` to override it and `CODEX_MAID_HOME` to override the widget profile, normally `~/.codex-maid-widget`. Use absolute paths and quote paths containing spaces. Normal mode inherits the existing app's data and networking behavior. See [data locations](INSTALLATION.md#data-location-and-interpretation).
- The package installs an AppArmor profile for the fixed executable under `/opt/codex-maid-widget/`. It allows Chromium to create a sandbox on Ubuntu systems that restrict unprivileged user namespaces. The helper executable has no setuid bit. Project notices are in `/usr/share/doc/codex-maid-widget/copyright`. Keep the system-wide restrictions enabled. A source checkout runs from a different path, so use the installed package for desktop checks.
- If dragging or restoring position fails on a Wayland session, check that XWayland is available and the desktop exports `DISPLAY`, or choose an Xorg session. Tray availability and shortcut registration depend on the desktop and its extensions.

Quit the app and use `sudo apt purge codex-maid-widget` to remove the installation and AppArmor profile. The package leaves your home directory and Codex data in place.

## Desktop test

On a disposable Ubuntu 24.04 system with the preview already installed, run these commands from the source root. Only dependency installation needs elevated privileges.

```sh
sudo apt install dbus-daemon desktop-file-utils fonts-noto-cjk libglib2.0-bin openbox python3-dbus python3-gi \
  scrot x11-utils xauth xcompmgr xdotool xvfb
npm run check:linux
ELECTRON_RUN_AS_NODE=1 /usr/bin/codex-maid-widget "$PWD/distribution/linux/check-runtime.cjs"
```

The check starts the installed launcher in a private Xvfb display, D-Bus session and temporary home. It exercises pointer re-entry, bubble page controls, drag and relaunch, and real Electron tray events through a test StatusNotifier host. It uses synthetic CLI replies and local logs, then checks keyboard recovery and quitting without a tray host. To save screenshots from the demo, use `CODEX_MAID_TEST_OUTPUT="$PWD/tmp/ubuntu" npm run check:linux`. The second command checks the packaged Sharp and ONNX CPU libraries by indexing the same synthetic archive in two fresh processes. The Linux index uses a child process so each restart can load the native binding in a fresh process. A virtual X11 check does not cover physical GPU rendering, GNOME extensions, native Wayland or live account access.

## 简体中文

目标系统为 **Ubuntu 24.04 LTS amd64**。这是独立悬浮窗预览版。使用 X11，在 Wayland 桌面检测到 `DISPLAY` 时请求 XWayland。原生 Wayland 的全局定位、跟随 Codex 启停、固定在 Codex 窗口内和自动识别活动对话暂未支持。可手动选择对话。来自其他平台的跟随和窗口内显示偏好会保留，在 Linux 下不生效。

下载 [0.5.40 预览版](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/codex-maid-widget_0.5.40-rc1_amd64.deb)和 [SHA256SUMS](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/SHA256SUMS)。发布文件名使用 `-rc1`，包内版本仍为 `0.5.40~rc1`。本地与 CI 构建的文件名保留 `~rc1`。预览包未签名，请先确认来源，再核对文件完整性。验证范围见[本版说明](releases/0.5.40.md)。

1. **构建**　从仓库根目录执行上方[构建命令](#build-and-check)。需要 Node.js 24、npm、Git、coreutils 和 `dpkg-deb`。首次构建会下载 Electron 和经校验的模型权重。安装后的挂件自带运行环境。
2. **安装与体验**　将下载的预览包与校验文件放在同一目录，执行[安装命令](#installation)。确认校验结果为 OK 且包内版本正确后再安装。使用普通用户运行 `codex-maid-widget --demo` 体验合成数据，右键人物打开设置，拖动人物调整位置。
3. **恢复与退出**　无需悬停，使用托盘选项或 `Ctrl+Alt+Shift+M` 即可切换鼠标穿透。没有托盘或快捷键被占用时，运行 `codex-maid-widget --settings`，关闭“鼠标穿透”。设置窗口的应用菜单可以显示挂件、重置位置和退出，也可在设置窗口按 `Ctrl+Q` 退出。再次启动可显示隐藏的挂件。
4. **读取本地数据**　退出演示后，从应用菜单启动，或运行 `codex-maid-widget`。真实额度需要已登录的 Codex CLI。桌面环境的 `PATH` 可能与终端不同。找不到 CLI 时，可使用 `CODEX_MAID_CODEX_PATH="/完整路径/codex" codex-maid-widget`。挂件还会检查 `~/.local/bin`、`/usr/local/bin`、`/usr/bin` 和 `/snap/bin`。使用 npm 安装的 CLI 可能需要单独配置 Node.js。
5. **目录与权限**　默认读取 `~/.codex` 中的本地用量，挂件配置保存在 `~/.codex-maid-widget`。可分别用 `CODEX_HOME` 和 `CODEX_MAID_HOME` 指定其他目录。建议使用绝对路径，含空格时加引号。软件包为固定安装位置提供 AppArmor 配置，以便 Chromium 创建沙箱。请保持系统的用户命名空间限制开启。项目许可声明位于 `/usr/share/doc/codex-maid-widget/copyright`。
6. **桌面验证与卸载**　[自动测试](#desktop-test)使用独立的虚拟 X11 桌面、会话总线、临时用户目录和合成数据。第二条验证命令用包内 Electron 检查原生库、索引重启和向量复用。退出后运行 `sudo apt purge codex-maid-widget` 删除程序和 AppArmor 配置。用户目录中的配置、形象和 Codex 数据会保留。
