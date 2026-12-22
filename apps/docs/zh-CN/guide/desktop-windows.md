---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: e561aed1bb9d
i18n_hash_version: 2
---
# SnapOtter Windows 版 {#snapotter-for-windows}

SnapOtter 桌面应用在你自己的电脑上运行与 Docker 镜像相同的工具，无需 Docker。它在 WSL 2（Windows 自带的 Windows Subsystem for Linux）中运行 SnapOtter，只有 SnapOtter 窗口可以与之通信。它面向 64 位 Intel 和 AMD 电脑构建，并在 Windows 10 22H2（build 19045）上测试过。

## 系统要求 {#requirements}

- x64 电脑上的 Windows 11，或 Windows 10 version 2004（build 19041）及更高版本。暂不支持 Arm 版 Windows。
- WSL 2。如果尚未安装，SnapOtter 会主动提出替你安装（参见[首次运行](#first-run)）。
- 已开启硬件虚拟化（Intel VT-x 或 AMD-V）。大多数电脑默认已开启。
- 首次设置需要约 16 GB 的可用磁盘空间：2.7 GB 的下载、解压后的 8.4 GB，以及 5 GB 的工作空间。
- 8 GB 或更多内存。文字识别（OCR）和 AI 工具要求 WSL 至少有 4.5 GB。

## 安装 {#install}

1. 从[下载页面](https://snapotter.com/download)下载安装程序（直接链接：`https://dl.snapotter.com/latest/SnapOtter-Setup.exe`）并打开。它只为当前用户安装，不需要管理员权限。
2. 从“开始”菜单打开 SnapOtter。

### SmartScreen {#smartscreen}

安装程序使用 Azure Artifact Signing 签名。Windows SmartScreen 按发布者和文件分别积累信誉，所以新版本发布初期，它仍可能提示 "Windows protected your PC" 或 "unrecognized app"。如果出现这种情况，请右键单击安装程序，打开 **Properties**，在 **Digital Signatures** 选项卡中确认签名有效且签名者是 CHOCOLATE WAFERS GENERAL TRADING PTE. LTD.。然后依次选择 **More info** 和 **Run anyway**。为确保该文件就是我们发布的文件，请先[验证下载文件](#verify)。

### 验证下载文件 {#verify}

每个版本在安装包旁边都有一个 `SHA256SUMS` 文件。下载页面链接的是带版本号的安装程序，其名称与校验和文件一致。在 PowerShell 中运行：

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

把结果与 `SHA256SUMS` 中该文件对应的那一行进行比较。校验和文件同样使用 [minisign](https://jedisct1.github.io/minisign/) 签名（`SHA256SUMS.minisig`）；公钥是仓库中 [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) 里的 `current` 经 base64 解码后的第二行。

## 首次运行 {#first-run}

首次启动会先检查你的电脑，然后下载 SnapOtter 的运行时（约 2.7 GB），校验其签名和校验和，并解压。在我们的测试笔记本（Intel Core i7-8550U，16 GB 内存）上，在高速局域网下整个首次运行用了约 4 分钟。其中大部分时间取决于你的下载速度。

应用会检查新版本。你可以在 SnapOtter 菜单中关闭它（参见[更新](#updates)）。

设置界面上有一个 **Share anonymous usage and crash reports** 复选框。它不会发送文件名、文件内容或个人信息，之后你也可以在 Settings 中更改。

如果尚未安装 WSL，SnapOtter 会显示一张 **Install WSL** 卡片。安装需要管理员权限，之后还需要重启。选择 **Restart now**，或选择 **Later** 自行重启。重新登录后，SnapOtter 会再次打开，并从中断的地方继续。

## 启动与关闭 {#startup-and-shutdown}

完成设置后，在测试笔记本上约 30 秒即可就绪。关闭窗口会在约 5 秒内干净地停止所有进程。

## 打开文件 {#open-files}

对于工具支持的文件类型，SnapOtter 会出现在 Windows 的 **Open With** 菜单中。以这种方式打开支持的文件会将 SnapOtter 窗口带到前台，并把文件加载到匹配的工具中，即使 SnapOtter 已经在运行。将文件拖到 SnapOtter 窗口上会放入当前打开工具的上传区域。

## 内存与 AI 工具 {#memory-and-ai}

WSL 只有一个内存上限，由你所有的 Linux 发行版和 Docker Desktop 共用。它在 `%USERPROFILE%\.wslconfig` 中设置，默认是内存的一半。如果 WSL 的内存不足 4.5 GB，SnapOtter 会显示一张卡片，说明 OCR 和 AI 工具将无法运行。你可以：

- **Let WSL use more memory**。只有当你勾选“我明白这会重启 WSL”的复选框后，SnapOtter 才会修改 `.wslconfig`。该重启会短暂停止你的其他 Linux 发行版和 Docker Desktop。SnapOtter 会先在该文件旁边保存一份备份（`.wslconfig.snapotter-<time>.bak`）。
- **Continue without OCR and AI**。其他所有功能都能正常使用。

如果想自己修改，请在 `%USERPROFILE%\.wslconfig` 的 `[wsl2]` 下设置 `memory=`，然后运行 `wsl --shutdown`：

```ini
[wsl2]
memory=6GB
```

OCR 在 16 GB 的测试笔记本上运行正常，当时 WSL 可以使用 12 GB。

## 你在 Windows 中会看到什么 {#what-youll-see}

- 一个名为 **SnapOtter** 的 Linux 发行版会出现在 Windows Terminal 的配置文件列表中，以及文件资源管理器的 **Linux** 下。它保存着 SnapOtter 运行时和你的文件。请保留它：删除它会同时删除你的 SnapOtter 资料库。
- SnapOtter 只会操作它自己的发行版。除了你在内存卡片上同意的那次 WSL 重启之外，它不会启动、停止或更改你的其他发行版。
- 该发行版无法访问你的 C: 盘，也不能启动 Windows 程序。SnapOtter 为它关闭了这两项。

## 磁盘空间 {#disk-space}

SnapOtter 发行版把所有内容保存在一块虚拟磁盘 `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx` 上，它会随着你使用 SnapOtter 而增长。SnapOtter 把这块磁盘标记为稀疏磁盘，因此删除其中的文件后，Windows 会收回相应空间。WSL 只允许在磁盘未被使用时这样做，所以如果其他发行版或 Docker Desktop 一直让 WSL 保持运行，这一操作会在 WSL 首次空闲时进行。WSL 将稀疏磁盘称为实验性功能。

## 更新 {#updates}

SnapOtter 在启动一分钟后检查 `dl.snapotter.com` 是否有新版本，之后每天检查一次。该请求不带任何标识符，并且与分析相互独立：在 SnapOtter 菜单中用 **Check for Updates Automatically** 即可关闭，你也可以随时使用 **Check for Updates…**。有新版本时，SnapOtter 会先询问你，然后才下载任何内容。它会校验下载文件的签名并运行安装程序，完成后 SnapOtter 会重新启动。如果仍有任务或上传在运行，会先再次询问。你的资料库会保留在 SnapOtter 发行版中。

## 磁盘空间不足 {#low-disk}

SnapOtter 会检查存放其数据的驱动器上的可用空间。低于 5 GB 时会显示警告。低于 2 GB 时，它会在写入开始失败之前停止运行时，待你释放空间并选择 **Try again** 后再重新启动。

## 数据存放位置 {#where-things-live}

| 内容 | 位置 |
|---|---|
| 应用、日志和设置 | `%LOCALAPPDATA%\SnapOtter\` |
| 运行时和你的文件 | `%LOCALAPPDATA%\SnapOtter\wsl\` 中的 WSL 磁盘 |
| 从应用中下载的文件 | 你的“下载”文件夹 |

## 它能保护什么，不能保护什么 {#security-limits}

- 只有 SnapOtter 自己的窗口可以使用该应用。它只监听 `127.0.0.1`，会拒绝来自浏览器中网页的请求，并且每次启动都会生成新的会话密钥。
- 电脑上的其他 Windows 用户账户没有该密钥就无法使用它，而且 WSL 发行版归创建它的用户所有。
- 它不能防范你以自己的用户身份运行的其他程序。这些程序本来就能读取你的文件，还能用 `wsl -d SnapOtter` 打开 SnapOtter 发行版，从而获得运行时、你的资料库、正在运行的应用的会话密钥以及数据库密码。

## 故障排除 {#troubleshooting}

- 打开安装程序时出现 **"Windows protected your PC"**：参见 [SmartScreen](#smartscreen)。
- **"Update Windows to run SnapOtter"**：SnapOtter 需要 Windows 10 version 2004（build 19041）或更高版本。请安装最新的 Windows 更新，然后重新打开 SnapOtter。
- **"SnapOtter doesn't run on Windows on Arm yet"**：该应用需要 x64 电脑。你仍然可以在另一台电脑上通过 [Docker](/zh-CN/guide/getting-started) 运行 SnapOtter。
- **"Turn on virtualization to run SnapOtter"**：重启并进入电脑的固件设置（通常是开机后立即按 F2、F10、Del 或 Esc），开启 Intel Virtualization Technology (VT-x)、AMD-V 或 SVM Mode，然后重新打开 SnapOtter。如果已经开启，请打开“启用或关闭 Windows 功能”，检查是否勾选了“虚拟机平台”。
- 重启后出现 **"WSL still isn't ready"**：以管理员身份打开 PowerShell，运行 `wsl --install --no-distribution`，如果 Windows 要求重启就重启，然后重新打开 SnapOtter。
- **"WSL localhost forwarding is off"**：你的 `%USERPROFILE%\.wslconfig` 中有 `localhostForwarding=false`，所以窗口无法访问 WSL 内的 SnapOtter。请把它改成下面的内容，运行 `wsl --shutdown`，然后选择 **Check again**。

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**：参见[内存与 AI 工具](#memory-and-ai)。
- **"Port 1349 is in use"**：关闭占用该端口的程序并点击 **Try again**，或点击 **Use a different port**。更换端口会重置窗口保存的偏好设置，例如主题、语言、已保存的签名和编辑器的自动保存。
- **其他问题**：错误卡片上有 **Copy diagnostics**（会去掉你的用户名和主目录）和 **Repair runtime**（会重新下载运行时并保留你的文件）。

## 卸载 {#uninstall}

若要在应用已安装时移除 SnapOtter 的运行时、文件和设置，请从 SnapOtter 菜单中选择 **移除 SnapOtter 数据…**。它会请求确认，停止 SnapOtter，移除 SnapOtter 发行版及其磁盘，然后重新打开设置界面。你的其他发行版不受影响。

打开 **Settings > Apps**，选择 **SnapOtter**，然后选择 **Uninstall**。卸载程序会询问是否删除应用程序数据：

- 不勾选该复选框可保留你的资料库。SnapOtter 发行版及其磁盘会保留，重新安装 SnapOtter 后会自动接上它们。
- 勾选则会移除所有内容，包括 SnapOtter 发行版及其磁盘。你的其他发行版不受影响。
