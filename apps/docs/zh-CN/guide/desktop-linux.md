---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: d6ec68f61e55
i18n_hash_version: 2
---
# SnapOtter Linux 版 {#snapotter-for-linux}

SnapOtter 桌面应用在你自己的电脑上运行与 Docker 镜像相同的工具，无需 Docker。它面向 64 位 Intel 和 AMD Linux 构建，并在 Ubuntu 24.04 上测试过。

## 安装 {#install}

有三种安装方式，它们是同一个应用。`.deb` 和 AppImage 都可以从[下载页面](https://snapotter.com/download)获取，直接下载链接分别是 `https://dl.snapotter.com/latest/snapotter_amd64.deb` 和 `https://dl.snapotter.com/latest/SnapOtter.AppImage`。下面的示例里带有版本号，请使用你保存的文件名。

- **`.deb`（推荐）**，适用于 Ubuntu、Debian 及其衍生发行版：

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **apt 软件源**，如果你希望由 `apt upgrade` 让 SnapOtter 保持最新。它是可选的：安装 `.deb` 并不会添加它。适用于 Ubuntu 24.04、Debian 12 及更高版本：

  ```bash
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo curl -fsSL https://dl.snapotter.com/apt/snapotter.asc -o /etc/apt/keyrings/snapotter.asc
  sudo tee /etc/apt/sources.list.d/snapotter.sources >/dev/null <<'EOF'
  Types: deb
  URIs: https://dl.snapotter.com/apt
  Suites: stable
  Components: main
  Architectures: amd64
  Signed-By: /etc/apt/keyrings/snapotter.asc
  EOF
  sudo apt update
  sudo apt install snapotter
  ```

  这把密钥只为这个软件源担保，因为 `Signed-By` 把它绑定在这一个来源上。若要停止使用该软件源，请删除 `/etc/apt/sources.list.d/snapotter.sources` 和 `/etc/apt/keyrings/snapotter.asc`。

- **AppImage**，适用于其他发行版。先赋予可执行权限，再运行：

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  如果提示 `No suitable fusermount binary found`，请安装 FUSE 3（在 Ubuntu 上是 `sudo apt install fuse3`）。也可以用 `--appimage-extract-and-run` 运行，这样每次启动都会把约 270 MB 的内容解压到 `/tmp`。

## 首次运行 {#first-run}

首次启动会下载 SnapOtter 的运行时（约 2.5 GB），校验其签名和校验和，并解压到约 7.5 GB。请预留约 15 GB 的可用空间。之后的启动只需几秒钟，也不需要网络。

应用会检查新版本。你可以在 SnapOtter 菜单中关闭它（参见[更新](#updates)）。

设置界面上有一个 **Share anonymous usage and crash reports** 复选框。它不会发送文件名、文件内容或个人信息，之后你也可以在 Settings 中更改。

### 一次性授权（Ubuntu 24.04 及更高版本上的 AppImage） {#sandbox-permission}

SnapOtter 在沙盒中处理你的文件（`bwrap`，来自 bubblewrap 项目）。Ubuntu 24.04 及更高版本限制了它所需的那类沙盒，因此需要有人授予权限。

- `.deb` 在 `/usr/lib/snapotter/bwrap` 自带一份 `bwrap`，并在 `/usr/share/snapotter/snapotter-bwrap.apparmor` 附带 AppArmor 配置文件。在限制沙盒的系统（Ubuntu 24.04 及更高版本）上，软件包会把配置文件复制到 `/etc/apparmor.d/snapotter-bwrap` 并替你加载。
- AppImage 自己无法在系统范围内安装文件，所以会询问一次。点击 **Add the permission** 并输入你的密码。你也可以在终端中执行同样的操作：

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  它会使用 `pkexec` 把一份 `bwrap` 副本放到 `/usr/local/lib/snapotter/bwrap`，并在系统的 AppArmor 接受该配置文件时，把它安装到 `/etc/apparmor.d/snapotter-bwrap-local`。该配置文件只指向这一个文件，所以 `/usr/bin/bwrap` 仍保持原来的受限状态。

在不限制沙盒的发行版上，这两步都不需要。

## 打开文件 {#open-files}

对于工具支持的文件类型，SnapOtter 会出现在文件管理器的 **Open With** 菜单中。以这种方式打开支持的文件，或在命令行中使用 `snapotter <file>` 或 `./SnapOtter-<version>.AppImage <file>` 传入文件，都会将正在运行的窗口带到前台，并把文件加载到匹配的工具中。将文件拖到 SnapOtter 窗口上会放入当前打开工具的上传区域。

## 验证下载文件 {#verify}

每个版本在安装包旁边都有一个 `SHA256SUMS` 文件，`.deb` 和 AppImage 还带有 minisign 签名。请使用[下载页面](https://snapotter.com/download)上带版本号的链接，因为校验和文件列出的是带版本号的文件名（`snapotter_<version>_amd64.deb`，而不是 `latest/` 这个别名）。

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

要检查校验和文件本身，请安装 [minisign](https://jedisct1.github.io/minisign/) 并运行：

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

公钥是仓库中 [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) 里的 `current` 经 base64 解码后的第二行。应用也用同一把密钥来校验它的运行时和更新。你同样可以用 `<file>.minisig` 以相同方式直接验证 `.deb` 或 AppImage。

## 更新 {#updates}

SnapOtter 在启动一分钟后检查 `dl.snapotter.com` 是否有新版本，之后每天检查一次。该请求不带任何标识符，并且与分析相互独立：在 SnapOtter 菜单中用 **Check for Updates Automatically** 即可关闭，你也可以随时使用 **Check for Updates…**。有新版本时，SnapOtter 会先询问你，然后才下载任何内容。AppImage 会自行更新：SnapOtter 校验下载文件的签名，替换 AppImage 文件并重启，如果仍有任务在运行，会在重启前再次询问。`.deb` 安装没有 root 权限就无法替换自身，所以 SnapOtter 会告诉你有新版本，并打开下载页面。

## 数据存放位置 {#where-things-live}

| 内容 | 位置 |
|---|---|
| 运行时、你的文件、设置 | `~/.local/share/snapotter/`（你的文件和数据库位于其 `data/` 文件夹中） |
| 日志 | `~/.local/share/snapotter/logs/` |
| 从应用中下载的文件 | 你的“下载”文件夹 |

如果设置了 `XDG_DATA_HOME`，则改用 `$XDG_DATA_HOME/snapotter/` 这个文件夹。

## 磁盘空间不足 {#low-disk}

SnapOtter 会留意你数据所在位置的可用空间。低于 5 GB 时会显示警告。低于 2 GB 时，它会在写入开始失败之前停止运行时，待你释放空间并选择 **Try again** 后再重新启动。

## GPU {#gpu}

GPU 默认启用。安装了 NVIDIA 驱动后，SnapOtter 会自动把 GPU 交给 AI 工具使用，没有驱动时则在 CPU 上运行。若要强制使用 CPU，请退出 SnapOtter，在 `~/.local/share/snapotter/shell.json` 中设置 `"gpu": "off"`，然后重新启动。

## 沙盒能保护什么，不能保护什么 {#sandbox-limits}

- 只有 SnapOtter 自己的窗口可以使用该应用。它只监听 `127.0.0.1`，会拒绝来自浏览器中网页的请求，并且每次启动都会生成新的会话密钥。
- 运行时在沙盒内是只读的，因此恶意文件无法修改之后用来打开其他文件的程序。
- 它不能防范你以自己的用户身份运行的其他程序。这些程序本来就能读取你的文件，也能读取正在运行的应用的会话密钥（来自 `/proc/<pid>/environ`）以及 `~/.local/share/snapotter/data/.embedded-db-secrets` 中的数据库密码。
- 沙盒中的进程保留你的用户所属的组成员身份。这只会影响沙盒与主机共享的 `/sys` 和 `resolv.conf` 的只读视图。

## 故障排除 {#troubleshooting}

- **"The sandbox permission is missing"**（`.deb`）：运行 `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap`，或重新安装软件包。
- **"The permission couldn't be added"**（AppImage）：请重试，并确认 polkit 认证代理正在运行。没有它，`pkexec` 就无法向你询问密码。
- **"Port 1349 is in use"**：关闭占用该端口的程序并点击 **Try again**，或点击 **Use a different port**。更换端口会重置窗口保存的偏好设置，例如主题、语言、已保存的签名和编辑器的自动保存。
- **其他问题**：错误卡片上有 **Copy diagnostics**（会去掉你的用户名和主目录）和 **Repair runtime**（会重新下载运行时并保留你的文件）。

## 卸载 {#uninstall}

若要直接在应用中删除运行时、你的文件和设置，请从 SnapOtter 菜单中选择 **移除 SnapOtter 数据…**。它会请求确认，停止 SnapOtter，删除其数据和窗口存储，然后重新打开设置界面。

通过下面任一方式移除应用后，你的文件仍会留在 `~/.local/share/snapotter/` 中。如果不想保留，请删除该文件夹。

- **`.deb`**：软件包名为 `snapotter`（下载的文件是 `snapotter_<version>_amd64.deb`）。运行：

  ```bash
  sudo apt remove snapotter
  ```

  这会移除应用、它自带的 `bwrap` 副本和它的 AppArmor 配置文件。
- **AppImage**：用 `--remove-sandbox-helper` 运行一次。它会询问你的密码，然后删除 `/usr/local/lib/snapotter/bwrap` 和 `/etc/apparmor.d/snapotter-bwrap-local`。之后再删除 AppImage 文件。如果先删除文件，这两个路径会被遗留下来，因为没有其他东西会移除它们。

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
