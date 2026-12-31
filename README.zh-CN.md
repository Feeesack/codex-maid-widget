# Codex 女仆额度挂件

[English](README.md) | **简体中文**

联系邮箱：[feeesack9449@gmail.com](mailto:feeesack9449@gmail.com)

给 Codex 配一个桌面小伙伴，看看剩余额度和本机 token 用量。检测到一轮任务完成时，角色会“duang”地跳一下，提醒你放下手机，回来看看结果。

<img src="assets/icons/app-128.png" width="72" alt="Codex 女仆额度挂件应用图标">

**新年快乐！** 谢谢每一位试用挂件、反馈问题和贡献补丁的朋友。

## 下载与安装 0.5.40

[发布页](https://github.com/Feeesack/codex-maid-widget/releases/tag/v0.5.40) · [本版说明](docs/releases/0.5.40.md) · [SHA256SUMS 校验清单](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/SHA256SUMS) · [更新记录](CHANGELOG.md)

0.5.40 可以单独调整气泡大小，账号页用上下两段圆弧分别显示五小时和周剩余额度。你还可以选择显示当前桌宠聊天的进度。刷新额度时，挂件会跳过插件市场同步，回收本轮查询启动的子进程，减少 Git 进程残留。

| 平台 | 下载 | 首次启动 |
| --- | --- | --- |
| Windows x64 | [Codex-Maid-Widget-0.5.40-windows-x64-setup.exe](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/Codex-Maid-Widget-0.5.40-windows-x64-setup.exe) | 运行安装包，在开始菜单打开挂件。 |
| macOS 13 及以上，Apple 芯片与 Intel | [Codex-Maid-Widget-0.5.40-macOS-universal.pkg](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/Codex-Maid-Widget-0.5.40-macOS-universal.pkg) | 安装后，从“应用程序”打开挂件。 |
| Ubuntu 24.04 LTS amd64，X11 实验版 | [codex-maid-widget_0.5.40-rc1_amd64.deb](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/codex-maid-widget_0.5.40-rc1_amd64.deb) | 执行 `sudo apt install ./codex-maid-widget_0.5.40-rc1_amd64.deb` 安装。以普通用户运行 `codex-maid-widget --demo` 体验演示。 |

**安装前**，从同一发布页下载安装包和 `SHA256SUMS`。在下载目录中执行对应系统的命令，将结果与清单中同名文件的完整校验值比较。结果不一致时请勿安装。

- Windows PowerShell — `Get-FileHash -Algorithm SHA256 .\Codex-Maid-Widget-0.5.40-windows-x64-setup.exe`
- macOS — `shasum -a 256 Codex-Maid-Widget-0.5.40-macOS-universal.pkg`
- Ubuntu — `sha256sum codex-maid-widget_0.5.40-rc1_amd64.deb`

校验值能帮助发现下载损坏。请同时核对仓库来源和发布标签。Windows 与 Ubuntu 安装包未签名。Mac 应用使用 ad-hoc 签名，安装包没有 Developer ID 签名，也未经过 Apple 公证。

**读取真实额度**需要先安装并登录 Codex。Windows 与 macOS 用户可先打开 Codex 桌面应用。Ubuntu 用户需确保桌面启动器可以找到已登录的 Codex CLI。挂件自带运行环境，无需下载源码或另装 Node.js。点击齿轮或右键角色打开设置，在 **界面语言** 中可选 **简体中文 / English**，默认中文。

**Ubuntu 预览版**使用独立的 X11 悬浮窗，需手动选择对话。Wayland 桌面上有 XWayland 时会尝试使用。暂不支持原生 Wayland 定位、自动识别当前对话、跟随 Codex 启停或固定在 Codex 窗口内。没有托盘时，运行 `codex-maid-widget --settings` 可显示挂件、重置位置或退出。Debian 软件包内部版本为 `0.5.40~rc1`。安装、恢复与卸载步骤见 [Ubuntu 指南](docs/UBUNTU.md#简体中文)。

## 界面预览

以下为 0.3.48 Windows 界面的实际渲染截图，使用**合成演示数据**。账号名、对话名、额度及仓库计数均为示例；当前设置与桌宠聊天界面已有更新。点击图片可查看原图。

| 新小龙娘与额度倒计时 | 对话上下文与 Git 状态 | 多账号独立倒计时 |
| --- | --- | --- |
| [<img src="docs/screenshots/release-0.3.48-quota.png" width="270" alt="新小龙娘与额度、重置倒计时，演示数据">](docs/screenshots/release-0.3.48-quota.png) | [<img src="docs/screenshots/release-0.3.48-conversation.png" width="270" alt="上下文占用、未提交文件与压缩次数，演示数据">](docs/screenshots/release-0.3.48-conversation.png) | [<img src="docs/screenshots/release-0.3.48-accounts.png" width="270" alt="多账号独立重置倒计时，虚构账号">](docs/screenshots/release-0.3.48-accounts.png) |

| 气泡页面顺序与显隐 | 外观、探头宽度与音色 | 内置与导入形象库 |
| --- | --- | --- |
| [<img src="docs/screenshots/release-0.3.48-pages.png" width="270" alt="气泡页面顺序、显示与默认页设置">](docs/screenshots/release-0.3.48-pages.png) | [<img src="docs/screenshots/release-0.3.48-appearance.png" width="270" alt="底边与侧边藏入宽度滑块及音色选择">](docs/screenshots/release-0.3.48-appearance.png) | [<img src="docs/screenshots/release-0.3.48-characters.png" width="270" alt="形象库展示两种新小龙娘姿态与原有角色">](docs/screenshots/release-0.3.48-characters.png) |

## 能做什么

- 查看额度剩余百分比和重置倒计时，选择不同额度桶，自动刷新或手动点一下刷新。
- 查看今日、本周和本机最近完成一轮的 token 用量，不用另开统计页面。
- 偶尔“duang”一下：检测到新完成一轮时，角色会弹跳并播放一声短音效；点击角色或使用快捷键也能触发。音效可以关闭，刷手机时听见了，记得回来看看。
- Windows 与 macOS 可跟着 Codex 自启动。登录助手在后台等待，打开 Codex 时显示挂件，完全退出 Codex 后挂件也会退出。这个功能可以在设置中关闭。
- 在四个内置角色之间切换，或把自己的图片导入本机形象库。台词可以自己写，气泡颜色会随角色匹配。
- 在「气泡与显示」中单独调整气泡大小，范围为 80% 到 140%，默认 100%。空间足够时人物保持原位，靠近边缘时挂件会移入可见区域。桌面空间不足时先缩小气泡，人物画布仍放不下时再缩小整体。空间恢复后自动按原设置显示。
- 可选桌宠图文聊天：通过已登录的 Codex 账号发送，支持流式回答、中断、模型选择和专用聊天项目。聊天及模型维护会消耗账号额度，不需要另配 API key。
- 持久保存人设、用户偏好与事实档案，支持带原图的检查点归档、离线历史检索及受控换聊。归档标题、标签、收藏和隐藏状态写入独立元数据，原始记录保留。
- 聊天管理分为当前聊天、用量记录、归档历史、记忆档案、换聊与维护、做梦维护、项目与模型七页。聊天原生 token 账本与全设备日志用量分开，缺失计量保持未知。
- 聊天气泡和展开书写卡片共用输入框，保留草稿、选区、输入法组合状态及发送期间的新输入。Enter 换行，Ctrl/Cmd+Enter 发送，Escape 收起。
- 设置按五类导航，中英切换保留编辑草稿。聊天核对显示进度与具体错误；兼容的容量证明可在程序或 CLI 升级后恢复，不重发未知请求或擅自换聊。
- 重置预测页优先醒目显示 Tibo 明确信号与真实目标倒计时，24/48 小时概率作为次要信息，常驻上次重置时间与数据新鲜度，数据来自 [codex-reset.com](https://codex-reset.com/)。社区预测不保证重置，也不替代真实账号额度。
- 重置提醒接入 `codex-reset.com` 的受限公开公告与观察数据，显示来源引用、公告/观察截止时间和 stale/offline 状态；公告、观察、Tibo 自述与真实额度确认保持分层。每个本机观察账号的五小时窗口到期后，用挂件文字、一秒四次弹跳和一次短音提醒，去重且可关闭，历史估算标记为待登录确认，网络失败不阻塞启动。
- 拖动挂件时保持人物大小，支持底角吸附、左右镜像、大小、透明度、置顶和鼠标穿透。人物拖过屏幕中线就会转向，位置会保存，下次打开不用重新摆。
- 可选窗口内显示：Windows 可将人物固定在 Codex 主窗口内，随窗口移动、收起和展开；macOS 使用独立挂件窗口跟随 Codex 的范围和显隐。
- 可选“底角吸附时只露头部”：停在两个底角时探头，向内拽出时逐渐露出全身，松手靠近底角后平滑吸附。
- 气泡自动收起支持 3、5、10、30、60 秒或始终显示，默认 5 秒；升级时保留已保存的选择。
- 呼吸、弹跳、数字滚动和额度流光动画始终开启，音效可单独关闭。
- 装上可选的本地 MCP 插件后，可以让 Codex 查询状态、刷新额度、显示／隐藏挂件、让角色弹跳或打开设置。
- 对话页显示所选对话名称、项目、上下文使用进度、Git 未提交文件数与压缩次数。翻到该页或点击气泡时读取，不新增对话后台轮询；手选列表最多显示最近 30 条符合条件的本地对话。Windows 与 macOS 也支持自动识别。压缩次数是本地检查点确认的自动与手动合计，历史不完整时会标注。Git 数字为工作区未提交文件数，包括未跟踪文件，不是尚未推送的提交数。
- 第三页为账号管理：自动名称采用真正的资料昵称，确切工作空间名存在时附带显示；邮箱、账户名和 `@` 用户名只作辅助资料，不充当昵称。手动别名始终保留，清空别名可恢复自动。读取不到时明确显示“昵称未读取”，旧记录需重新登录观察才可补齐。经用户授权，可在本机进程内只读现有登录凭据向官方资料接口获取昵称和工作空间名，不刷新登录、不保存令牌；显示资料仅留本机、不进入 MCP。上弧显示五小时剩余额度，下弧显示周剩余额度，两边的重置倒计时分别列出。只返回周额度时显示完整圆环。空心轮廓表示已到预计重置时间，需要重新读取确认。五小时窗口到期时，挂件显示文字、一秒连续四次弹跳并播放一次短音。历史记录到期标注预计恢复、待登录确认；提醒和声音可关闭。
- 按下与抬起分别搭配动作和声音，连点从当前姿态自然续接，拖动时保持按下、松手后回弹。设置中提供五套音色与遵循静音开关的试听。
- 气泡页面支持拖拽排序、显隐与启动默认页，使用 SortableJS，并保留键盘排序。上一页／下一页箭头按设置中的可见顺序双向循环。
- 大小与不透明度支持拖动实时预览。底角探头可分别调节底边、侧边藏入宽度（0%–200%），默认 50% 和 100%，保留原有选择。Motion 负责镜像动画，Hugeicons 统一工具栏与页面编辑图标。

额度百分比对应当前登录的 Codex 账号。Token 用量则从本机各账号的可用会话日志中汇总，本周从本地时间周一零点算起；记录缺失或不完整时会标出来。这些数字只反映本机日志，不是金额账单，也不是账号在所有设备上的总用量。

## 日常操作

在「气泡与显示」中可将气泡单独缩放至 80%–140%。账号页分环的上段表示五小时窗口，下段表示周窗口，亮起的部分表示剩余额度。

从托盘选择「本次显示桌宠聊天进度」可显示当前桌宠聊天的五种状态。Linux 没有托盘时，可在设置窗口的应用菜单中开启。每次启动默认关闭。开启后可从同一菜单关闭，也可在快捷键可用时按 `Ctrl+Alt+J`。进度标签只接收固定的状态值，不显示聊天正文或后台命令。

| 操作 | 方式 |
| --- | --- |
| 移动 | 拖动角色或气泡 |
| 刷新 | 点击气泡或刷新按钮 |
| 切换气泡 | 使用箭头切换额度、对话、账号、今日、本周、最近一轮、台词、重置预测、IP 纯度及可选聊天。顺序与显隐可设置。 |
| 桌宠聊天 | 在设置中开启聊天页，建立或恢复聊天项目，再使用编辑按钮或聊天管理窗口 |
| 书写／发送 | Enter 换行；Windows 与 Ubuntu Ctrl+Enter、Mac Cmd+Enter 发送；Escape 收起书写卡片 |
| 弹跳／互动 | 点击角色或爱心；窗口获得焦点后按 `Q` 或空格 |
| 设置 | 齿轮、右键或托盘／菜单栏 |
| 显示／隐藏 | Windows 与 Ubuntu `Ctrl+Alt+M`；Mac `Control+Option+M` |
| 弹跳 | Windows 与 Ubuntu `Ctrl+Alt+Q`；Mac `Control+Option+Q` |
| 切换鼠标穿透 | Windows 与 Ubuntu `Ctrl+Alt+Shift+M`；Mac `Control+Option+Shift+M` |
| 重置位置／退出 | 托盘／菜单栏菜单 |

如果快捷键有冲突，可以用托盘／菜单栏操作。气泡自动收起后，把鼠标移到角色上就会重新显示。

### 窗口内显示与底角探头

这两个选项默认关闭。Windows 在设置中开启 **固定在 Codex 窗口内** 后，人物会保持在 Codex 窗口范围内，随主窗口移动、收起和展开。桌宠仍是独立顶层窗口，由 Codex 主窗口作为 owner 维持关系，可正常接收文字输入；其他应用按正常窗口层级遮挡。关闭后恢复已保存的桌面位置和置顶偏好。

macOS 对应选项名为 **仅在 Codex 窗口内显示**，使用独立窗口跟随，在切换到其他应用或 Codex 最小化时隐藏。Mac 的 Spaces 和全屏行为仍需人工实机验证。

开启 **底角吸附时只露头部** 后，人物停靠左下或右下角时会从侧边和下方收起。向内拖动时逐渐露出全身，向外拖动时继续跟随鼠标；松手靠近底角后，会通过短暂动画回位。其他边缘不再吸附。桌面模式与 Codex 窗口内模式都可使用。

### Windows 与 macOS 自动启动

安装后第一次打开挂件，会为当前用户登记登录助手。**跟随 Codex 桌面端**默认开启：系统登录后，助手会在后台等着，等 Codex 启动再打开挂件。只把 Codex 窗口关到后台，挂件不会跟着退出。如果从托盘手动退出挂件，这次 Codex 运行期间它会保持关闭，直到下次重新启动 Codex。

关闭跟随设置时，也会移除助手的登录登记。系统如果阻止后台启动，设置页会显示原因；也可以检查 Windows 的“启动应用”或 macOS 的“登录项与扩展”。

### 在 Windows 与 macOS 连接可选 Codex 工具

- **Windows：**安装结束时勾选“连接 Codex 插件”，或使用开始菜单中的连接快捷方式。
- **macOS：**在挂件菜单栏选择 **连接 Codex 工具…**，也可使用随安装包提供的连接启动器。

连接器会通过官方 Codex CLI 注册本地插件。连接完成后，重启 Codex 并新建聊天；使用工具时，请让挂件保持运行。连接器也使用安装包自带的运行环境，不用另装 Node.js。本机插件设置只会在你主动运行连接器时修改。

如果连接过插件，卸载挂件前请先运行 Windows 开始菜单中的 **Disconnect Codex plugin**，或 Mac“应用程序”中的 **Codex-Maid-Widget-断开 Codex.command**，然后重启 Codex。断开只移除挂件自己的本地插件，保留形象和设置，也不影响其他插件。Windows 卸载时也会询问是否先断开；静默卸载请提前手动断开。

## 数据与隐私

额度与全设备用量显示从本机 Codex app-server 和会话记录读取数值元数据，这些显示功能不发送模型提示词。挂件不需要单独的 API key，也没有应用分析统计。

首次显示或刷新 **IP 纯度** 页时，挂件会在隔离的浏览器会话中访问 `ippure.com` 与 `my.ippure.com`。这些服务可以看到你的公网 IP 和浏览器或网络指纹。在设置中隐藏该页即可停用检测。本地控制接口只返回检测状态、时间和结果是否可用。

桌宠聊天为可选功能，通过 Codex 使用已登录的 ChatGPT 账号。发送消息时，文字、附件图片和必要的项目记忆会发送到模型服务；检查点整理和做梦维护同样会调用模型、消耗账号额度。建立聊天项目后，请在维护页查看做梦模式：自动模式在空闲、额度与维护条件满足时可启动；希望自行启动时请选择手动模式。界面中的做梦预算是估算目标，不是绝对费用上限。

桌宠归档、原图、记忆修订、检索索引和聊天原生 token 账本存放在你选择的项目目录。模型请求可包含从该项目选取的有界上下文；隐藏思考不归档，用量账本不保存消息正文。同设备切换登录账号时仍共用该桌宠项目。

为显示账号昵称与工作空间名，打包应用可在主进程内使用现有本机登录凭据，向固定官方资料接口发起只读请求。它不刷新登录，不将凭据写入账号记录、日志、本地控制响应或 MCP。显示名称与账号别名仅留本机，资料读取失败不影响额度读取。

导入图片仍默认用文件名命名，自己改的名称也会照常保留在本地。MCP 工具不会带出这些名称，只返回固定的内置形象名或“自定义形象”。

设置、导入的形象和本地插件文件保存在 `~/.codex-maid-widget`。可选控制接口只监听本机回环地址，每次启动都会换一个随机令牌。接口只支持固定的挂件操作，不能执行任意命令或请求任意 URL。

提交问题或截图前，请先去掉账号信息、凭据、个人路径和聊天内容。安全问题的反馈方式见 [SECURITY.md](SECURITY.md)。

## 从源码构建

建议使用 **Node.js 24** 和[目标平台的构建工具](docs/BUILDING.md)。依赖版本已写入锁文件。Ubuntu 软件包的构建和测试步骤见 [Ubuntu 指南](docs/UBUNTU.md#简体中文)。

Windows 用户请在仓库根目录运行以下命令。

```powershell
npm ci
node scripts/prepare-chat-semantic.cjs --download
npm test
npm run build
node distribution/windows/build.cjs
```

macOS 用户请在 Mac 上运行以下命令。

```sh
cd macos
npm ci
node scripts/prepare-chat-semantic.cjs --download
npm test
npm run build:installer
```

根目录和 macOS 的版本清单必须一致。打包细节见 [distribution/README.md](distribution/README.md)，想参与开发可以看看 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 验证范围

Windows 本机验证了 0.5.40 主程序、后台助手、非演示额度、本地控制和随包 MCP 通信。升级保留了设置与导入形象。连续三轮自然刷新均未观察到本次查询遗留的 Git 进程。测试还覆盖了子进程提前退出、窗口缩放、边缘停靠和合成聊天事件。挂件不会清除先前遗留的进程或目录。

macOS 和 Ubuntu 的原生构建与自动化验证结果见[本版说明](docs/releases/0.5.40.md)和 [GitHub Actions](https://github.com/Feeesack/codex-maid-widget/actions)。Mac 的 Spaces、全屏、Retina、多屏、声音与登录会话，Ubuntu 的实体显卡、GNOME 扩展和 XWayland 兼容性，以及两端的真实账号体验仍需在目标设备上人工确认。

## 致谢与许可

- 感谢 [ICsuki](https://github.com/Feeesack/codex-maid-widget/pull/9) 贡献气泡独立缩放和双额度环。
- 感谢 [Here-aperon](https://github.com/Feeesack/codex-maid-widget/pull/11) 提出可选进度显示的建议。本版为桌宠聊天提供五种固定状态。
- 感谢 [#10](https://github.com/Feeesack/codex-maid-widget/issues/10) 的反馈者和提供补丁的王虾米，让额度查询可以跳过插件市场同步。
- 感谢在 [#3](https://github.com/Feeesack/codex-maid-widget/issues/3) 提出需求及为 Ubuntu 适配贡献补丁的朋友。
- 据项目作者说明，原有薄荷女仆、淡紫龙女仆和应用图标由 **GPTimage2.5** 生成，这些素材采用 [CC BY 4.0](licenses/CC-BY-4.0.txt)，复用时请署名 **Codex Maid Widget contributors** 并链接本仓库。新增两张「小龙娘」图片由用户提供，已授权在本项目内置使用及命名；这里不声明额外独立版权或再许可。具体范围见[素材来源](docs/asset-provenance.md)和[图片许可](ARTWORK_LICENSE.md)。
- 感谢 [MeteorNOX/DeepSeek-Balance-Whale-Widget](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget)（DeepSeek／DSH 小鲸鱼挂件）的维护者和贡献者。桌面陪伴、气泡、拖动吸附与互动设计参考了他们的项目。新小龙娘也参考其圆腮、大眼、略微低眉的视觉风格，同时保留本项目 GPT 小龙娘特征。「DSH 小黄鸭」音效来源与独立权利范围见[音频资料](docs/interaction-audio.md)。
- 也参考了 [Yang-huai406/Codex-Whale-Public](https://github.com/Yang-huai406/Codex-Whale-Public) 的 Codex 桌面伴随方案。显隐恢复模块适配其 MIT 实现并保留许可，界面、形象与额度读取分别实现。
- [Hugeicons](https://github.com/hugeicons/hugeicons)、[Motion](https://github.com/motiondivision/motion) 与 [SortableJS](https://github.com/SortableJS/Sortable) 分别提供免费图标子集、镜像动画与页面排序，固定版本素材与 MIT 许可随项目本地打包。互动音效还包括 CC0 的 [Kenney](https://kenney.nl/assets/interface-sounds) 素材与本项目合成啾啾声，见[音频资料](docs/interaction-audio.md)。
- 感谢 [Electron](https://www.electronjs.org/)、[Node.js](https://nodejs.org/)、[Inno Setup](https://jrsoftware.org/isinfo.php)，以及 Codex app-server 和插件接口。各项依赖保留各自的许可证。
- 随附的 OpenAI 标志来自 [OpenAI Agents 官方仓库](https://github.com/openai/openai-agents-python/blob/main/docs/assets/logo.svg)，不属于本项目图片许可的范围，不授予商标权，也不代表 OpenAI 为本项目背书。

本项目原创代码采用 [MIT](LICENSE) 许可。图片与第三方说明见 [NOTICE](NOTICE) 及[素材来源](docs/asset-provenance.md)。本项目由社区独立开发，不是 OpenAI 官方产品。
