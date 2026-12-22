---
i18n_source_hash: 62bbbc7af468
i18n_provenance: human
i18n_output_hash: 44e1dd6d688b
i18n_hash_version: 2
---
# SnapOtter Mac 版 {#snapotter-for-mac}

SnapOtter 桌面应用在你自己的 Mac 上运行与 Docker 镜像相同的工具，无需 Docker。它在 Apple 的 Virtualization 框架提供的小型 Linux 虚拟机中运行 SnapOtter，只有 SnapOtter 窗口可以与之通信。它面向 Apple 芯片（M1 或更新机型）构建，需要 macOS 14 或更高版本，并在 macOS 26 上测试过。不支持 Intel Mac。

## 安装 {#install}

1. 从[下载页面](https://snapotter.com/download)下载磁盘映像（直接链接：`https://dl.snapotter.com/latest/SnapOtter.dmg`），打开它，把 SnapOtter 拖到“应用程序”中。
2. 打开 SnapOtter。首次启动会下载运行时（约 0.9 GB），校验其签名和校验和，并解压到约 5.1 GB。在我们的测试 Mac 上，下载完成后的解压在 M2 Max 上用了 24 秒，在 M4 MacBook Air 上用了 39 秒。请预留约 11 GB 的可用磁盘空间。

应用会检查新版本。你可以在 SnapOtter 菜单中关闭它（参见[更新](#updates)）。

设置界面上有一个 **Share anonymous usage and crash reports** 复选框。它不会发送文件名、文件内容或个人信息，之后你也可以在 Settings 中更改。

### Gatekeeper {#gatekeeper}

该应用使用 Apple Developer ID 签名并经过 Apple 公证，所以它的打开方式与其他 Mac 应用一样。签名身份是 "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)"。要检查它，请运行 `codesign -dv --verbose=2 /Applications/SnapOtter.app`，并查看 `Authority` 和 `TeamIdentifier` 这两行。macOS 可能会让你确认一次，是否要打开从互联网下载的应用。如果它提示无法验证该应用，说明下载文件很可能已损坏或被篡改。请删除它，重新下载，并[验证下载文件](#verify)。

### 验证下载文件 {#verify}

每个版本在安装包旁边都有一个 `SHA256SUMS` 文件。请使用下载页面上带版本号的链接，这样文件名才与校验和文件一致：

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

把结果与 `SHA256SUMS` 中该文件对应的那一行进行比较。校验和文件同样使用 [minisign](https://jedisct1.github.io/minisign/) 签名（`SHA256SUMS.minisig`）；公钥是仓库中 [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) 里的 `current` 经 base64 解码后的第二行。公证是 Apple 自己的检查，所以磁盘映像本身没有 minisign 签名。

## 启动与关闭 {#startup-and-shutdown}

完成设置后，在 M2 Max 上冷启动约 6 到 7 秒即可就绪（M4 Air 上为 11 秒），最近运行过的话约 5 到 6 秒（Air 上为 8 秒）。按 Cmd+Q 退出会在约 3 秒内干净地停止所有进程。关机或重启 Mac 也会如此。

如果断电或强制重启，你可能会丢失最后几秒的更改。早已完成的文件是安全的。

## 打开文件 {#open-files}

对于工具支持的文件类型，SnapOtter 会出现在 Finder 的 **Open With** 菜单中。以这种方式打开支持的文件、使用 `open -a SnapOtter.app <file>`，或将文件拖到 Dock 中的 SnapOtter 图标上，都会将窗口带到前台，并把文件加载到匹配的工具中。而将文件拖到 SnapOtter 窗口上时，会使用工具的拖放区域。

## 内存与 AI 工具 {#memory-and-ai}

SnapOtter 会把 Mac 一半的内存分给它的虚拟机，最少 4.5 GB，最多 8 GB：

| 你的 Mac | SnapOtter 的虚拟机 |
|---|---|
| 8 GB | 4.5 GB |
| 16 GB 或更多 | 8 GB |

虚拟机用过的内存会一直归它所有，直到你退出 SnapOtter。在 8 GB 的 Mac 上，用完后请退出 SnapOtter。

AI 工具运行在 Mac 的处理器上。Apple 不允许虚拟机访问 GPU，因此这些工具可以运行，但比在显卡上慢。文字识别（OCR）的最佳质量档位在 4.5 GB 的配置下也能运行，所以每一款受支持的 Mac 都能使用。

## 磁盘空间 {#disk-space}

你的文件和 AI 模型都存放在一个磁盘映像中，即 `~/Library/Application Support/SnapOtter/vm/data.img`。Finder 把它显示为 256 GB，但它实际只占用 SnapOtter 已写入的空间。请使用“显示简介”并查看“磁盘上”的大小。首次启动后约为 430 MiB，安装 OCR 模型后约为 860 MiB。在 SnapOtter 中删除文件会把空间还给你的 Mac。SnapOtter 的外壳设置（例如保存的端口和更新检查）保存在 `~/Library/Application Support/SnapOtter/shell.json` 中，保存的浏览器数据（签名、模板、编辑器自动保存）保存在 `~/Library/WebKit/com.snapotter.desktop` 中。

SnapOtter 检查的是 Mac 的可用空间，而不是磁盘映像的，因为真正会耗尽的是前者。可用空间低于 5 GB 时会显示警告。低于 2 GB 时，它会在写入开始失败之前停止虚拟机，待你释放空间并选择 **Try again** 后再重新启动。

## 备份 {#backups}

SnapOtter 会把它的 `vm/` 文件夹排除在“时间机器”之外，因此你保存的资料库不会被备份。请下载你想保留的内容，或用其他方式复制出来。

## 网络 {#network}

虚拟机可以访问互联网，下载 AI 模型时需要用到。Mac 之外的任何设备都无法访问 SnapOtter。

## 更新 {#updates}

SnapOtter 在启动一分钟后检查 `dl.snapotter.com` 是否有新版本，之后每天检查一次。该请求不带任何标识符，并且与分析相互独立：在 SnapOtter 菜单中用 **Check for Updates Automatically** 即可关闭，你也可以随时使用 **Check for Updates…**。有新版本时，SnapOtter 会先询问你，然后才下载任何内容。它会校验下载文件的签名，替换应用并重启。如果仍有任务或上传在运行，会在重启前再次询问。

## 数据存放位置 {#where-things-live}

| 内容 | 位置 |
|---|---|
| 应用 | `/Applications/SnapOtter.app` |
| 运行时、你的文件、设置 | `~/Library/Application Support/SnapOtter/`（磁盘映像位于其 `vm/` 文件夹中） |
| 日志 | `~/Library/Application Support/SnapOtter/logs/` |

## 故障排除 {#troubleshooting}

- 首次启动时出现 **"SnapOtter can't be opened"**：参见 [Gatekeeper](#gatekeeper)。
- **"Port 1349 is in use"**：关闭占用该端口的程序并点击 **Try again**，或点击 **Use a different port**。更换端口会重置窗口保存的偏好设置，例如主题、语言、已保存的签名和编辑器的自动保存。
- **其他问题**：错误卡片上有 **Copy diagnostics**（会去掉你的用户名和主目录）和 **Repair runtime**（会重新下载运行时并保留你的文件）。

## 卸载 {#uninstall}

1. 退出 SnapOtter。
2. 把 SnapOtter 从“应用程序”拖到废纸篓。
3. 如果也要删除你的数据，请在把应用拖进废纸篓之前，从 SnapOtter 菜单中选择 **移除 SnapOtter 数据…**，或在退出后移除 `~/Library/Application Support/SnapOtter`、`~/Library/WebKit/com.snapotter.desktop`、`~/Library/Caches/com.snapotter.desktop` 和 `~/Library/Preferences/com.snapotter.desktop.plist`。只把应用拖进废纸篓会保留这些数据。
