# Installers and local integration

[Version 0.5.40](../docs/releases/0.5.40.md#english) includes a Windows x64 installer, a universal macOS package and an [Ubuntu 24.04 amd64 X11 preview](../docs/UBUNTU.md). All three bundle the application runtime and offline semantic-search resources. Windows and macOS include an optional Codex plugin connector.

Live quota requires a signed-in Codex desktop app on Windows or macOS, or a signed-in Codex CLI on Ubuntu. Companion chat and model-based memory maintenance use quota through Codex. The packaged widget needs no separate Node.js installation or API key.

- [Download and installation](../docs/INSTALLATION.md)
- [Build commands and verification](../docs/BUILDING.md)
- [English README](../README.md) · [简体中文 README](../README.zh-CN.md)

## Layout

| Directory or file | Purpose |
| --- | --- |
| `windows/` | Windows installer compiler setup, packaging, lifecycle integration, and isolated installer checks |
| `linux/` | Debian packaging, X11 checks, AppArmor profile and uninstall scripts |
| `integration/` | Shared local plugin payload and explicit connection launcher |
| `check-versions.cjs` | Require matching root and Mac release versions |
| `test/` | Release-version guard checks |
| `../macos/scripts/build-installer.cjs` | Universal macOS package construction |

Windows installers go to `release/installers/`, Mac packages to `macos/release/<version>/installers/` and Ubuntu previews to `release/linux/`.

Connecting the local plugin is a user action performed by the installed connector; building or packaging must not install the plugin into the developer's personal Codex profile. Automated installer and lifecycle checks use isolated profiles or disposable CI runners.

The packages are unsigned. The Mac app has an ad-hoc signature and no Apple notarization. Check the published filenames against [SHA256SUMS](https://github.com/Feeesack/codex-maid-widget/releases/download/v0.5.40/SHA256SUMS). Keep generated outputs and private runtime files outside source control.
