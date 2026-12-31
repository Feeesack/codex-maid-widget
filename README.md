# Codex Maid Widget

**English** | [简体中文](README.zh-CN.md)

Contact: [feeesack9449@gmail.com](mailto:feeesack9449@gmail.com)

A small desktop companion for Codex. It shows your remaining quota and local token usage, and gives a little “duang” when a turn finishes. If you've wandered off to your phone, that might be your cue to come back.

<img src="assets/icons/app-128.png" width="72" alt="Codex Maid Widget application icon">

**Happy New Year!** Thank you for trying the widget, reporting bugs and contributing fixes.

## Download and install 0.5.40

[Release page](https://github.com/Feeesack/codex-maid-widget/releases/tag/v0.5.40) · [Release notes](docs/releases/0.5.40.md#english) · [SHA256SUMS](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/SHA256SUMS) · [Changelog](CHANGELOG.md)

In 0.5.40, you can resize the bubble independently of the character and see the five-hour and weekly quotas on separate arcs. An optional progress indicator follows your current companion chat. Quota refreshes now skip plugin marketplace sync and clean up their own child processes to reduce leftover Git processes.

| Platform | Download | First launch |
| --- | --- | --- |
| Windows x64 | [Codex-Maid-Widget-0.5.40-windows-x64-setup.exe](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/Codex-Maid-Widget-0.5.40-windows-x64-setup.exe) | Run the installer and open the widget from Start. |
| macOS 13 or later, Apple Silicon and Intel | [Codex-Maid-Widget-0.5.40-macOS-universal.pkg](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/Codex-Maid-Widget-0.5.40-macOS-universal.pkg) | Install the package and open the widget from Applications. |
| Ubuntu 24.04 LTS amd64, experimental X11 preview | [codex-maid-widget_0.5.40-rc1_amd64.deb](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/codex-maid-widget_0.5.40-rc1_amd64.deb) | Install with `sudo apt install ./codex-maid-widget_0.5.40-rc1_amd64.deb`. Run `codex-maid-widget --demo` as a regular user. |

**Before installing**, download the installer and `SHA256SUMS` from the same release. In the download directory, run the command for your system and compare the full hash with the line for that filename. Stop if the values differ.

- Windows PowerShell — `Get-FileHash -Algorithm SHA256 .\Codex-Maid-Widget-0.5.40-windows-x64-setup.exe`
- macOS — `shasum -a 256 Codex-Maid-Widget-0.5.40-macOS-universal.pkg`
- Ubuntu — `sha256sum codex-maid-widget_0.5.40-rc1_amd64.deb`

Checksums help detect damaged downloads. Check the repository and release tag as well. The Windows and Ubuntu installers are unsigned. The Mac app uses an ad-hoc signature. The package has no Developer ID signature or Apple notarization.

**For live quota**, install Codex separately and sign in. On Windows and macOS, start with the Codex desktop app. On Ubuntu, make the signed-in Codex CLI available to the desktop launcher. The widget includes its own runtime. You can use it without a source checkout or a separate Node.js installation. Open Settings with the gear or right-click the character. Choose **简体中文 / English** under **Interface language**. Chinese is the default.

**Ubuntu preview** runs in a standalone X11 window. Select a conversation manually. It can request XWayland when available. Native Wayland positioning, automatic conversation detection, following Codex startup and attaching to the Codex window are unsupported. Without a tray, run `codex-maid-widget --settings` to show, reset or quit the widget. The Debian version is `0.5.40~rc1`. See the [Ubuntu guide](docs/UBUNTU.md) for setup, recovery and removal.

## See it in action

These screenshots show the 0.3.48 Windows interface with **synthetic demo data**. Account names, conversation names, quota values and repository counts are examples. The current settings and companion-chat interfaces have changed. Click an image to view it at full size.

| Quota and the new dragon girl | Conversation context and Git | Multiple account countdowns |
| --- | --- | --- |
| [<img src="docs/screenshots/release-0.3.48-quota.png" width="270" alt="New dragon girl with quota and reset countdown, demo data">](docs/screenshots/release-0.3.48-quota.png) | [<img src="docs/screenshots/release-0.3.48-conversation.png" width="270" alt="Context usage, uncommitted files and compaction count, demo data">](docs/screenshots/release-0.3.48-conversation.png) | [<img src="docs/screenshots/release-0.3.48-accounts.png" width="270" alt="Separate reset countdowns for fictional accounts">](docs/screenshots/release-0.3.48-accounts.png) |

| Arrange and hide bubble pages | Appearance, corner peeking and audio | Built-in and imported characters |
| --- | --- | --- |
| [<img src="docs/screenshots/release-0.3.48-pages.png" width="270" alt="Bubble-page order, visibility and startup default settings">](docs/screenshots/release-0.3.48-pages.png) | [<img src="docs/screenshots/release-0.3.48-appearance.png" width="270" alt="Appearance settings with independent bottom and side hiding sliders and sound selection">](docs/screenshots/release-0.3.48-appearance.png) | [<img src="docs/screenshots/release-0.3.48-characters.png" width="270" alt="Character library with the two new dragon-girl poses and original characters">](docs/screenshots/release-0.3.48-characters.png) |

## Features

- Quota percentages and reset countdowns, with support for multiple quota buckets. Updates happen automatically, or when you click refresh.
- Local token totals for today, this week, and the most recently completed turn.
- A bounce and optional short sound when the widget sees a newly completed turn: “duang.” You can also click the character or use a shortcut to trigger it yourself.
- On Windows and macOS, automatic startup alongside Codex. A login helper waits in the background, opens the widget when Codex starts, and closes it after Codex fully quits. You can turn this off in settings.
- Four built-in characters, a local image library, custom phrases, and bubble colors that match the character.
- Set the bubble size from 80% to 140% under Bubble & display. The companion stays in place when there is room. Near an edge, the widget shifts to keep its controls visible. On small desktops, the bubble shrinks first. The companion scales down only if its own canvas needs more room. Both return to your chosen sizes when space allows.
- Optional text and image chat through your signed-in Codex account, with streamed replies, interruption, model selection and a dedicated companion project. Chat and model-based maintenance consume account quota; no separate API key is needed.
- Persistent persona, user-preference and fact records, checkpoint archives with original images, offline history search and controlled handoff to a new conversation. Archive titles, tags, favorites and hidden state use separate metadata, preserving original records.
- Seven chat-management pages: current chat, usage, archive history, memory, handoff and maintenance, dream maintenance, and project/model settings. Native chat token records are separate from the widget's device-wide log totals; missing measurements remain unknown.
- A readable chat bubble and expandable writing card that preserve the same input field, draft, selection and input-method composition. Enter adds a line, Ctrl/Cmd+Enter sends, and Escape collapses the card.
- Five settings categories, bilingual navigation and draft preservation. Chat reconciliation reports progress and specific errors; compatible capacity proofs can survive program or CLI upgrades without replaying an unknown request or silently switching threads.
- A reset forecast page that prioritizes explicit Tibo signals and real target countdowns, with secondary 24/48-hour odds, the last confirmed reset and freshness status, using data from [codex-reset.com](https://codex-reset.com/). Community forecasts do not guarantee a reset or replace your real account quota.
- Reset reminders read bounded public announcement and observation data from `codex-reset.com`, show source citations, announcement/observation deadlines and stale/offline state, and keep announcement, observation, Tibo self-report and real quota confirmation separate. Each observed account gets a five-hour expiry reminder with widget text, four bounces in one second and one short sound; reminders deduplicate, can be disabled, and never block startup when the network is unavailable.
- Dragging with a fixed character size, bottom-corner snapping, mirrored layouts, size and opacity settings, always-on-top, click-through, and remembered window placement. The character turns as you drag it across the screen's midpoint.
- Optional display inside the Codex window. On Windows, the character is attached to the main window and moves, minimizes and restores with it. On macOS, a separate widget window follows Codex's bounds and visibility.
- Optional head peeking at the two bottom corners. Drag inward to reveal the whole character; release near a bottom corner to let it settle back.
- Bubble auto-collapse after 3, 5, 10, 30 or 60 seconds, or keep it visible. The default is 5 seconds; saved choices are retained on upgrade.
- Always-on breathing, bouncing, rolling numbers, and a shimmer on quota values. Sound is optional.
- An optional local MCP plugin so Codex can read widget status, refresh quota, show or hide the widget, trigger a bounce, or open settings.
- The conversation page shows the selected conversation's name and project, context usage, Git uncommitted-file count and recorded compaction count. Turn to the page or click its bubble to read; there is no extra conversation polling. Choose from up to 30 recent eligible local conversations. Windows and macOS also support automatic detection. Compaction counts combine automatic and manual operations confirmed by local checkpoints; incomplete history is marked. The Git number counts uncommitted worktree files, including untracked files, rather than commits waiting to be pushed.
- The account page records accounts observed on this device, with profile nicknames, available workspace names and editable local aliases. Missing nicknames are explicitly marked; email addresses are not used as nicknames. Display metadata stays local and out of MCP. The top arc shows the remaining five-hour quota. The lower arc shows the remaining weekly quota. A weekly-only account gets one continuous ring. Check the two reset times beside the ring. A hollow outline means the deadline has passed and a fresh reading is needed. A reset reminder shows widget text, four bounces in one second and one short sound. Historical estimates require login to confirm; sound and reminders can be disabled. This is a local record of observed accounts, not an account switcher or simultaneous live connection to all accounts.
- Press and release have separate animations and matching audio. Rapid clicks continue from the displayed pose; dragging holds the pressed pose until release. Five sound choices and a mute-aware preview are available in settings.
- Bubble pages can be reordered, hidden and assigned a startup default. SortableJS handles card dragging, with keyboard ordering also supported. Previous/next arrows follow the configured visible order in both directions.
- Size and opacity preview continuously while dragging. Corner-peeking settings provide independent bottom and side hiding sliders from 0% to 200%, defaulting to 50% and 100%; saved choices are retained. Motion animates mirroring, and Hugeicons supplies the toolbar and page-editor controls.

Quota percentages come from the account currently signed in to Codex. Token totals add up the available session logs from **all accounts on this device**, with the week starting on Monday in local time. The widget marks missing or incomplete records. These are local usage counts, not a bill or an account total across devices.

## Controls

In Bubble & display, set the bubble size to 80%–140% independently of the character. The top segment of the account ring shows the five-hour window. The bottom segment shows the weekly window. The lit portions show remaining quota.

Use the tray menu to show companion chat progress for the current session. On Linux the same option appears in the Settings window menu. It starts off and displays only five fixed states for chats initiated by the companion. No conversation text or command output is sent to this indicator. Turn it off in the menu or use `Ctrl+Alt+J` when the shortcut is available.

| Action | Control |
| --- | --- |
| Move | Drag the character or bubble |
| Refresh | Click the bubble or refresh button |
| Change bubble view | Use the arrows to cycle through quota, conversation, accounts, today, week, last turn, phrases, reset forecast, IP purity and optional companion chat. Order and visibility are configurable. |
| Companion chat | Enable the chat page in Settings, create or resume its project, then open the edit button or chat-management window |
| Write / send | Enter adds a line; Ctrl+Enter on Windows and Ubuntu or Cmd+Enter on Mac sends; Escape collapses the writing card |
| Bounce / interaction | Click the character or heart; press `Q` or Space while focused |
| Settings | Gear, right-click, or tray/menu bar |
| Show / hide | Windows and Ubuntu `Ctrl+Alt+M`; Mac `Control+Option+M` |
| Bounce | Windows and Ubuntu `Ctrl+Alt+Q`; Mac `Control+Option+Q` |
| Toggle click-through | Windows and Ubuntu `Ctrl+Alt+Shift+M`; Mac `Control+Option+Shift+M` |
| Restore position / quit | Tray/menu bar menu |

If another app uses the same shortcut, you can use the tray/menu bar instead. Hover over the character to show a bubble that has been automatically hidden.

### Window display and corner peeking

Both options are off by default. On Windows, enable **Stay inside the Codex window** (**固定在 Codex 窗口内**) in settings to keep the character within Codex's bounds. It remains an independent top-level window owned by the Codex main window, following its movement and minimize/restore state while accepting normal text input. Other applications cover it according to normal window ordering. Turning the option off restores the saved desktop position and always-on-top preference.

On macOS, the equivalent option is labelled **Show only inside the Codex window** (**仅在 Codex 窗口内显示**). It uses a separate window and hides when another app is active or Codex is minimized. Mac Spaces and full-screen behavior still need hands-on validation.

Enable **Peek from a bottom corner** (**底角吸附时只露头部**) to tuck the character behind the side and bottom edges at either bottom corner. Dragging inward gradually brings the full character into view; dragging outward keeps it following the pointer. Releasing near a bottom corner snaps it back with a short settling animation. Other edges do not attract the widget. This works in desktop mode and inside Codex.

### Automatic startup on Windows and macOS

Open the widget once after installation to register the login helper for your user account. **Follow Codex desktop** is on by default: the helper starts when you log in, waits for Codex, then opens the widget. Sending Codex to the background doesn't count as quitting it. If you quit the widget yourself, it stays closed until a new Codex desktop session starts.

Turning off the follow setting removes the helper's login registration. If the operating system blocks background startup, the settings page will report it. Check Startup Apps on Windows or Login Items & Extensions on macOS.

### Optional Codex tools on Windows and macOS

- **Windows:** select “Connect Codex plugin” at the end of installation, or use its Start menu shortcut.
- **macOS:** choose **Connect Codex tools…** (**连接 Codex 工具…**) from the widget's menu bar menu, or use the installed connection launcher.

This registers a local plugin through the official Codex CLI. After connecting, restart Codex and start a new chat. Keep the widget running while using its tools. The connector uses the installer's bundled runtime, so no separate Node.js installation is needed. It only changes the connection setup when you choose to run it.

Before uninstalling a connected widget, use **Disconnect Codex plugin** in the Windows Start menu, or **Codex-Maid-Widget-断开 Codex.command** in Mac Applications. This removes the widget's local plugin, keeps your images and settings, and leaves other plugins alone. Restart Codex afterwards. The Windows uninstaller also offers this step; for silent uninstallation, disconnect first.

## Data and privacy

Quota and device-wide usage displays read the local Codex app-server and numeric metadata from local session records; those displays do not send model prompts. The app asks for no separate API key and has no application analytics.

The **IP purity** page contacts `ippure.com` and `my.ippure.com` in an isolated browser session on first display or refresh. Those services can see your public IP address and browser or network fingerprints. Hide the page in Settings to disable the check. The local control interface reports only the check status, time and result availability.

Companion chat is optional and uses your signed-in ChatGPT account through Codex. Sending a message transmits its text, attached images and the relevant project memory to the model service. Checkpoint and dream maintenance also make model requests and consume account quota. After creating a companion project, review the dream mode in its maintenance page: automatic mode can run when its idle, quota and maintenance conditions are met; choose manual mode if you want to start those jobs yourself. The displayed dream budget is an estimate, not a guaranteed charge limit.

Companion archives, original images, memory revisions, retrieval indexes and its native token ledger stay in the project directory you choose. Model requests can include the bounded context selected from that project. Hidden reasoning is not archived, and the usage ledger does not store message bodies. Different logins on the same device share that companion project.

For account nicknames and workspace names, the packaged app can use existing local sign-in credentials within its main process to make read-only requests to fixed official profile endpoints. It does not refresh sign-in or store credentials in account records, logs, control responses or MCP output. Display names and aliases stay local. Profile lookup failure does not prevent quota reading.

Imported images still use their filenames as the default local names. Those names, including any labels you edit, stay out of MCP tool results; tools use fixed built-in labels or “自定义形象” (custom character).

Settings, imported character images, and local integration files live in `~/.codex-maid-widget`. The optional control interface listens only on loopback, uses a new random token each time the widget starts, and accepts a fixed set of widget actions. It can't run arbitrary commands or fetch URLs.

Please remove account details, credentials, personal paths, and conversation content before posting an issue or screenshot. To report a security issue, see [SECURITY.md](SECURITY.md).

## Build from source

Use **Node.js 24** and the [build tools for the target platform](docs/BUILDING.md). The lockfiles pin dependency versions. Follow the [Ubuntu build and test guide](docs/UBUNTU.md#build-and-check) for the Debian package.

For Windows, run these commands from the repository root.

```powershell
npm ci
node scripts/prepare-chat-semantic.cjs --download
npm test
npm run build
node distribution/windows/build.cjs
```

For macOS, run these commands on a Mac.

```sh
cd macos
npm ci
node scripts/prepare-chat-semantic.cjs --download
npm test
npm run build:installer
```

The root and macOS manifests must agree on the release version. See the [packaging guide](distribution/README.md) and [contribution notes](CONTRIBUTING.md).

## Testing

Local Windows checks covered the 0.5.40 app, background helper, live quota, local controls and bundled MCP communication. Settings and imported characters survived the upgrade. No Git processes from quota queries remained after three observed automatic refreshes. Separate tests covered early process exits, display scaling, corner snapping and synthetic chat events. The widget leaves pre-existing processes and directories alone.

See the [release notes](docs/releases/0.5.40.md#english) and [GitHub Actions](https://github.com/Feeesack/codex-maid-widget/actions) for native macOS and Ubuntu builds and automated checks. Hands-on testing is still needed for Mac Spaces, full screen, Retina, multiple displays, audio and login sessions, as well as physical GPU rendering, GNOME extensions and XWayland on Ubuntu. Live account behavior on both platforms also needs a device check.

## Acknowledgements and licenses

- Thanks to [ICsuki](https://github.com/Feeesack/codex-maid-widget/pull/9) for independent bubble sizing and the split quota ring.
- Thanks to [Here-aperon](https://github.com/Feeesack/codex-maid-widget/pull/11) for suggesting optional progress feedback. This version shows five fixed states for companion chats.
- Thanks to the reporter of [#10](https://github.com/Feeesack/codex-maid-widget/issues/10) and to 王虾米 for the patch that skips marketplace sync during quota checks.
- Thanks to everyone who requested and contributed Ubuntu support in [#3](https://github.com/Feeesack/codex-maid-widget/issues/3).
- The original mint maid, lilac dragon maid and app icon artwork were generated with **GPTimage2.5**, as stated by the project author. These materials use [CC BY 4.0](licenses/CC-BY-4.0.txt); credit **Codex Maid Widget contributors** and link to this repository when reusing them. The user supplied the two 小龙娘 images and authorized their names and built-in use in this project; no additional copyright or reuse license is asserted for them. See [asset provenance](docs/asset-provenance.md) and [artwork scope](ARTWORK_LICENSE.md).
- Thanks to the maintainers and contributors of [MeteorNOX/DeepSeek-Balance-Whale-Widget](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget), the DeepSeek/DSH whale widget. Its companion, speech bubble, drag-and-snap behavior and interactions inspired this project. The new dragon-girl expressions take inspiration from its round cheeks, large eyes and slightly lowered brows while keeping this project's GPT dragon-girl features. DSH Duck sound sources and their separate rights scope are recorded in [audio provenance](docs/interaction-audio.md).
- [Yang-huai406/Codex-Whale-Public](https://github.com/Yang-huai406/Codex-Whale-Public) was another reference for a Codex desktop companion. The visibility recovery module adapts its MIT-licensed implementation and retains the license notice. The interface, artwork and quota reader are separate.
- [Hugeicons](https://github.com/hugeicons/hugeicons), [Motion](https://github.com/motiondivision/motion) and [SortableJS](https://github.com/SortableJS/Sortable) provide the free UI icon subset, mirror animation and page ordering. Pinned assets and their MIT notices are bundled locally. Interaction audio also includes CC0 [Kenney](https://kenney.nl/assets/interface-sounds) samples and the project's synthesized chirp; see [audio provenance](docs/interaction-audio.md).
- This app uses [Electron](https://www.electronjs.org/), [Node.js](https://nodejs.org/), [Inno Setup](https://jrsoftware.org/isinfo.php), and the Codex app-server and plugin interfaces. Their licenses remain with their respective authors.
- The bundled OpenAI mark comes from the [official OpenAI Agents repository](https://github.com/openai/openai-agents-python/blob/main/docs/assets/logo.svg). It is not covered by this project's artwork license, and its inclusion grants no trademark rights or endorsement.

The original code is licensed under [MIT](LICENSE). See [NOTICE](NOTICE) and [asset provenance](docs/asset-provenance.md) for artwork and third-party notices. This is a community project, unaffiliated with OpenAI.
