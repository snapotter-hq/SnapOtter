---
description: "添加带投影和背景框的样式化文字叠加。"
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: 2fc56e36fe45
i18n_hash_version: 2
---

# 文字叠加 {#text-overlay}

为图像添加带可选投影和半透明背景框的样式化文字。适用于照片上的标题、说明文字或注释。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

接受包含图像文件和 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| text | string | 是 | - | 要叠加的文字。没有固定长度上限；设置负载的大小是上限。 |
| fontSize | number | 否 | `48` | 字体大小（像素，8 到 200） |
| color | string | 否 | `"#FFFFFF"` | 文字颜色，十六进制格式（`#RRGGBB`） |
| position | string | 否 | `"bottom"` | 位置：`top`、`center`、`bottom`，或 `custom`（将文字放在 `x` 和 `y` 处） |
| x | number | 否 | `50` | 文字块水平中心，以图像宽度的百分比表示（0 到 100）。仅在 `position` 为 `custom` 时使用 |
| y | number | 否 | `50` | 文字块垂直中心，以图像高度的百分比表示（0 到 100）。仅在 `position` 为 `custom` 时使用 |
| wrap | boolean | 否 | `true` | 将长文字换行为多行 |
| maxWidth | number | 否 | `90` | 换行后每行的最大宽度，以图像宽度的百分比表示（10 到 100） |
| backgroundBox | boolean | 否 | `false` | 在文字后显示半透明背景矩形 |
| backgroundColor | string | 否 | `"#000000"` | 背景框颜色，十六进制格式（`#RRGGBB`） |
| shadow | boolean | 否 | `true` | 在文字后应用投影 |

## 示例请求 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

放置在自定义位置，并换行到图像宽度的一半：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

带背景框：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## 示例响应 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## 说明 {#notes}

- 使用 `top`、`center` 或 `bottom` 时，文字水平居中。`top` 和 `bottom` 与边缘保持等于字体大小的边距。
- 使用 `custom` 时，文字块以 `x` 和 `y` 为中心，并在能容纳时保持在图像内。
- 换行后的各行居中。单个宽于 `maxWidth` 的词会在字符之间断开。
- 投影使用 2px 偏移、3px 模糊，黑色不透明度为 70%。
- 背景框跨越整个图像宽度，不透明度为 70%，覆盖文字块，并在上下各加 0.4 倍字体大小的内边距。
- 文字使用服务器默认的无衬线字体渲染。
- 动画 GIF 和 WebP 输入的每一帧都会加上文字。
- 渲染后任一边超过 32767 像素的文字会被拒绝并返回 400。请使用更小的字体大小或更短的文字。
- 输出格式与输入格式一致。HEIC、RAW、PSD 和 SVG 输入在处理前会自动解码。
