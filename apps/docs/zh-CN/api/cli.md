---
description: "用于自托管 SnapOtter 服务器的命令行客户端。安装、配置、命令、JSON 模式和退出码。"
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 12e9afaa9fa2
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

用于自托管 SnapOtter 服务器的命令行客户端。它将文件上传到某个工具，跟踪任务（同步返回 `200` 或排队返回 `202`），并保存结果，因此脚本和 CI 任务无需再用 curl 拼装 multipart 请求。

该 CLI 是基于公共 API 的轻量客户端，不包含图像、媒体或文档引擎。

## 安装 {#install}

该软件包未发布到 npm。请从代码检出中运行，或在构建后进行链接。

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

需要 Node 22.22 或更高版本。

## 配置 {#configure}

在 SnapOtter 的 Settings > API Keys 中创建 API 密钥。通过 `POST /api/auth/login` 获取的会话令牌同样可用。

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

文件写入 `~/.config/snapotter/config.json`，权限为 `0600`。在 Windows 上则遵循 `XDG_CONFIG_HOME` 或 `%USERPROFILE%\.config`。可通过 `--config` 或 `SNAPOTTER_CONFIG` 更改位置。

命令行参数优先于环境变量，环境变量优先于配置文件：

| 设置 | 参数 | 环境变量 |
|---|---|---|
| 服务器 URL | `--url` | `SNAPOTTER_URL` |
| API 密钥 | `--api-key` | `SNAPOTTER_API_KEY` |

CI 运行可以完全不使用配置文件：

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## 使用 {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

工具 ID 也可以直接作为命令，因此 `snapotter resize photo.jpg` 等同于 `snapotter run resize photo.jpg`。

设置是一个 JSON 对象，可直接内联，也可写成 `@file`。`snapotter tools` 会列出此版本已知的 ID。如果 CLI 比服务器旧，请用 `--path image/new-tool` 传入原始路径。

不使用 `-o` 时，结果会以服务器选定的文件名保存到当前目录。除非传入 `--force`，否则不会覆盖已有文件。

进度输出到 stderr。成功时，stdout 只包含已保存文件的绝对路径，因此 `out=$(snapotter resize photo.jpg -s '{"width":100}')` 可以正常工作。

### 流水线 {#pipelines}

API 的流水线端点接受相同的上传，因此可以用 `run` 来调用：

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### 排队任务 {#queued-jobs}

耗时较长的工具，以及任何同步窗口已过期的工具，都会返回 `202`。CLI 会轮询 `GET /api/v1/jobs/:jobId`，直到任务结束。使用 `--timeout` 限制等待时间（默认 300 秒），使用 `--request-timeout` 限制每个 HTTP 请求（默认 120 秒）。

等待超时后，任务可能仍在运行。错误信息中包含任务 ID：

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### JSON 模式 {#json-mode}

`--json` 会在 stdout 上输出一个对象并隐藏进度。错误同样以 JSON 返回，其中包含退出码。

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

成功时的格式：

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

错误时的格式：

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## 退出码 {#exit-codes}

| 代码 | 含义 |
|---|---|
| 0 | 成功 |
| 1 | 意外错误 |
| 2 | 用法错误（参数无效、文件缺失、未知工具） |
| 3 | 配置错误（缺少 URL 或 API 密钥） |
| 4 | 身份验证失败 |
| 5 | 服务器或网络错误 |
| 6 | 任务失败或已取消 |
| 7 | 跟踪任务时超时 |

## 限制 {#limits}

- 除非工具接受多个文件，否则每次调用只处理一个文件；将所有文件放在工具 ID 之后，CLI 会将它们作为单独的 `file` 部分发送。
- 尚不支持批处理（`/batch`）和文件库操作。
- 上传前会将整个文件读入内存，因此目前超大视频最好用 `curl` 发送。
