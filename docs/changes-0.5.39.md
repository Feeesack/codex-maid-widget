# 0.5.39 额度查询跳过插件市场同步

继续处理 [挂件 #10](https://github.com/Feeesack/codex-maid-widget/issues/10)。[Codex 上游 #47735](https://github.com/openai/codex/issues/47735) 报告，即使短时运行的 `app-server` 正常退出，进行中的插件市场克隆仍可能继续。挂件反复启动额度查询会增加触发机会。

Windows 与 macOS 仅为额度查询的 `app-server` 追加 `-c features.plugins=false`，保留 `-c analytics.enabled=false`。覆盖仅对本次进程生效，无需编辑用户配置，不影响 Codex 桌面端和聊天服务的插件设置。感谢王虾米提供补丁。

仍按当前登录状态逐次读取额度，保留 [0.5.38 的进程树和进程组清理](changes-0.5.38.md)。不会删除既有暂存目录或停止其他进程。若 CLI 忽略覆盖、根进程提前退出或后代脱离进程组，仍可能出现残留。

## 回归验证

- 在根目录和 `macos/` 分别使用 Node 24 运行 `node --test --test-concurrency=1 test/codex-data.test.cjs`。在根目录运行 `node --test --test-concurrency=1 test/cli-fallback.test.cjs test/codex-transport.test.cjs`，检查候选切换及 Windows 命令包装器是否保留两组独立参数。
- Windows 实测 CLI `0.167.0-alpha.3.2` 和 `0.179.0`。对每个版本，用独立数据目录和仅指向本机的 Git 市场分别运行默认、禁用、禁用、默认四轮。默认两轮均触发市场查询和克隆，禁用两轮均未启动 Git。配置文件均保持不变。
- 真实登录验证按本轮额度进程的父子关系检查 Git 是否残留，并核对新鲜的非演示额度。真实市场可能没有待更新内容，不能单凭一次零残留推断参数有效。
