# Codex Maid Widget for macOS

[English documentation](../README.md) · [简体中文文档](../README.zh-CN.md)

Contact: [feeesack9449@gmail.com](mailto:feeesack9449@gmail.com)

The [0.5.40 universal installer](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/Codex-Maid-Widget-0.5.40-macOS-universal.pkg) targets Apple Silicon and Intel on macOS 13 or newer. Verify it against [SHA256SUMS](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/SHA256SUMS) before installing. See the [release notes](../docs/releases/0.5.40.md#english) for platform coverage and the [changelog](../CHANGELOG.md) for earlier updates.

You can now resize the bubble independently of the character. The account ring shows the five-hour and weekly quotas separately. An optional companion-chat indicator displays five fixed progress labels and starts off each session. Quota refreshes run in a dedicated process group on macOS.

Shared features include conversation context/Git status, compaction totals, local account reset countdowns, paired press/release interactions and five sound choices including DSH Duck. The built-in list starts with 小龙娘-托腮 and 小龙娘-端庄, followed by the original mint maid and lilac dragon maid; 小龙娘-托腮 is the default for fresh settings and the fallback after removing the selected custom character. Existing valid selections and user-defined names are retained. See [audio sources and licensing](docs/interaction-audio.md).

Settings hide the corner-hiding sliders until peeking is enabled, preview changes while dragging and save on release. Bottom hiding defaults to 50% and side hiding to 100%; saved values are retained.

The renderer also supports live size/opacity previews, Motion-powered mirroring, Hugeicons controls, previous/next arrows and a page editor with SortableJS ordering, visibility and default selection.

- [Installation and plugin connection](../docs/INSTALLATION.md)
- [Build and validation details](../docs/BUILDING.md)
- [Artwork sources](docs/asset-provenance.md) and [artwork license](ARTWORK_LICENSE.md)

Run the checks from this directory on a Mac with Node.js 24 and the macOS command-line development tools.

```sh
npm ci
node scripts/prepare-chat-semantic.cjs --download
npm test
npm run smoke
npm run check:native
npm run check:follow
```

For a release build, fetch both architectures' locked dependencies and build the universal package.

```sh
node scripts/prepare-universal-dependencies.cjs
npm run build:installer
```

The installer and checksum are written to `release/<version>/installers/` under this Mac source tree. The app uses an ad-hoc signature. The package is unsigned and has no Apple notarization. Native login-helper registration tests run only on disposable GitHub Actions runners.

The optional **仅在 Codex 窗口内显示** setting follows Codex with a separate widget window. It hides when another app is active or Codex is minimized. Bottom-corner peeking, continuous dragging, mirrored layouts and the bubble timeout settings are shared. The default bubble timeout is 5 seconds, while upgrades retain saved choices.

The Mac workflow checks the universal package on Apple Silicon and Intel runners. Those checks do not replace hands-on Mac acceptance, including Spaces, full screen, multiple displays, Retina scaling, audio, and login sessions.

Companion chat uses the signed-in ChatGPT account through Codex and consumes quota. Messages, attached images and selected project memory are sent to the model service; checkpoint and automatic dream maintenance can also make model requests. Review the dream mode after creating a project and choose manual mode if you prefer to start those jobs yourself. Quota displays do not send model prompts, and no separate API key is needed. See [data and privacy](../README.md#data-and-privacy).

Original code and documentation use [MIT](LICENSE). The original mint maid, lilac dragon maid and application icon artwork use [CC BY 4.0](ARTWORK_LICENSE.md). The supplied 小龙娘 images have authorization for built-in use and naming in this project, with no additional copyright or reuse license asserted here. The OpenAI mark and other third-party materials remain excluded from the artwork grant; see [NOTICE](NOTICE).
