---
description: "使用纯色条、模糊填充或裁剪，将视频调整为社交媒体宽高比。"
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: 6e92dc03b086
i18n_hash_version: 2
---

# Aspect Pad {#aspect-pad}

将视频调整为目标的宽高比。工具可以添加纯色条，用视频的模糊副本填充多余空间，或将画面裁剪为目标形状。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

接受包含一个视频文件和一个 JSON `settings` 字段的 multipart 表单数据。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| target | string | No | `"9:16"` | 目标宽高比：`16:9`、`9:16`、`1:1`、`4:5`、`4:3`、`3:4` 或 `custom` |
| ratioW | integer | No | `1` | 自定义比例宽度（1-100），当 `target` 为 `custom` 时使用 |
| ratioH | integer | No | `1` | 自定义比例高度（1-100），当 `target` 为 `custom` 时使用 |
| fill | string | No | `"pad"` | 达到目标比例的方式：`pad`、`blur` 或 `crop` |
| color | string | No | `"#000000"` | 当 `fill` 为 `pad` 时，填充条的十六进制颜色（例如 `"#000000"` 表示黑色） |
| blur | number | No | `20` | 当 `fill` 为 `blur` 时，背景的高斯模糊 sigma（2-50） |

## 预设和填充模式 {#presets-and-fill-modes}

四个预设涵盖常见的社交媒体格式。输出保留源分辨率，因此画布围绕视频扩展（或裁剪），而不是按固定像素尺寸渲染。

| 预设 | 常见用途 |
|--------|-------------|
| `9:16` | Reels、TikTok、Shorts、快拍 |
| `4:5` | Instagram 动态帖子 |
| `1:1` | 方形动态帖子 |
| `16:9` | YouTube 及其他横屏视频 |

对于其他任何形状，将 `target` 设为 `custom`，并将 `ratioW` 和 `ratioH` 作为 1 到 100 的整数传入。例如，`ratioW: 21` 和 `ratioH: 9` 会生成 21:9 超宽画面。

`fill` 设置决定如何处理视频与目标比例之间的空间：

| 模式 | 结果 |
|------|--------|
| `pad` | 保持画面原始大小，并在周围添加 `color` 颜色的纯色条。 |
| `blur` | 保持画面原始大小，叠加在视频的模糊放大副本之上。`blur` 设置模糊强度，范围为 2 到 50。 |
| `crop` | 放大视频以覆盖目标形状，并裁剪溢出的部分。画布是能容纳在源内的最大目标比例，因此裁剪永远不会放大视频。 |

例如，要将横屏片段裁剪为 Instagram 动态帖子：

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Notes {#notes}

- 如果源已经符合目标比例，就没有需要添加的条，输出保持源的尺寸。
- 竖屏/纵向社交媒体格式（TikTok、Reels、Shorts）请使用 `9:16`，Instagram 动态帖子请使用 `4:5`，它比 1:1 提供更多纵向空间，又不需要完整 Reel 的高度。
- 音频轨道直接复制而不重新编码，输出保留输入容器。
- 若要使用模糊填充而不是纯色，请将 `fill` 设为 `blur`。
