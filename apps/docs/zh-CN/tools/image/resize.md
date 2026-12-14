---
description: "按像素、百分比、选定 DPI 下的物理尺寸或使用适配模式调整图片尺寸。"
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: ea25682b8f6e
i18n_hash_version: 2
---

# 调整图片尺寸 {#resize}

通过指定精确的像素尺寸、选定 DPI 下以厘米、毫米或英寸为单位的物理尺寸、百分比缩放系数，或控制图片如何适配目标尺寸的适配模式来调整图片尺寸。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/image/resize`

接受包含一个图片文件和一个 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 是否必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| width | number | 否 | - | 当 `unit` 为 `px` 时的目标宽度（像素，最大 16383），否则为所选单位下的物理尺寸 |
| height | number | 否 | - | 当 `unit` 为 `px` 时的目标高度（像素，最大 16383），否则为所选单位下的物理尺寸 |
| unit | string | 否 | `"px"` | `width` 和 `height` 的单位：`px`、`cm`、`mm` 或 `in`。物理单位会按 `dpi` 转换为像素，且不能与 `percentage` 或 `preset` 组合使用 |
| dpi | integer | 否 | `300` | 用于转换物理单位并写入输出的打印分辨率，范围 1 到 2400 |
| fit | string | 否 | `"contain"` | 图片如何适配尺寸：`contain`、`cover`、`fill`、`inside`、`outside` |
| withoutEnlargement | boolean | 否 | `false` | 若图片小于目标尺寸则阻止放大 |
| percentage | number | 否 | - | 按百分比缩放（例如 50 表示缩至一半） |
| preset | string | 否 | - | 下方列表中的社交媒体画布 ID。会设置宽度和高度，并把 `fit` 默认设为 `cover`。 |
| background | string | 否 | - | `fit: "contain"` 时用于填充的六位十六进制颜色（例如 `"#ffffff"`）。不设置时，支持 alpha 的格式保持透明，JPEG 用黑色填充。 |

必须至少提供 `width`、`height`、`percentage` 或 `preset` 之一。预设已经决定了尺寸，因此不能与 `width`、`height` 或 `percentage` 一起发送。

### 适配模式 {#fit-modes}

- **contain** - 调整尺寸以适配于给定尺寸之内，保持宽高比（可能留有空白）
- **cover** - 调整尺寸以覆盖给定尺寸，保持宽高比（可能裁剪）
- **fill** - 拉伸以精确匹配尺寸（忽略宽高比）
- **inside** - 类似 `contain`，但只缩小，绝不放大
- **outside** - 类似 `cover`，但只缩小，绝不放大

### 社交媒体预设 {#social-media-presets}

`preset` 指定一个平台画布，并提供其精确的宽度和高度，因此你不必自己计算像素。只给出预设时，会通过裁剪来填满画布（`fit: "cover"`）。设置 `fit: "contain"` 则改为留边（letterbox），并用 `background` 选择填充颜色。API 会拒绝未知的预设 ID。

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

### 物理尺寸 {#physical-sizes}

将 `unit` 设为 `cm`、`mm` 或 `in`，即可将 `width` 和 `height` 作为打印尺寸而不是像素网格来指定。每一边都会按 `dpi` 使用 `Math.round` 转换为像素，因此 300 DPI 下的 3.5 厘米为 413 px。只需指定一个维度，另一个维度会像像素模式一样按源图宽高比推导。

物理模式会将 16383 像素的边长限制和总像素上限应用于转换后的尺寸，而不是你发送的数值。它会把 DPI 写入输出的密度标签，使文件按所需尺寸打印。`dpi` 默认为 300，接受 1 到 2400 的整数。

物理尺寸不能与 `percentage` 或 `preset` 组合使用。它也不适用于动画 APNG、多页 TIFF，以及无法存储密度标签的输出格式（WebP、GIF、AVIF、JXL）。请先将文件转换为 PNG、JPEG 或 TIFF，或按像素调整尺寸。

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

按百分比调整尺寸：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

调整为打印尺寸：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## 说明 {#notes}

- 任一轴向的最大尺寸为 16383 像素（Sharp/libvips 限制）。
- 输出格式与输入格式一致。HEIC、RAW、PSD 和 SVG 输入会在处理前自动解码。
- 调整尺寸前会自动应用 EXIF 方向。
- `withoutEnlargement` 标志对于批处理很有用，因为其中某些图片可能已经小于目标尺寸。
