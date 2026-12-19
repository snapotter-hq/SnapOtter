---
description: "自动擦除图片中的文字水印，可使用保存为预设的固定区域，或通过 OCR 检测文字，再用 LaMa 图像修复填补空白。"
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: aaeb7203345c
i18n_hash_version: 2
---

# 移除文字水印 {#remove-text-watermark}

为你自动生成擦除蒙版，并使用与对象擦除相同的 LaMa 图像修复进行填补。无需手动涂抹，因此可以对整批图片运行，也可以通过 API 调用。

指定水印位置有两种方式，二者可以组合使用：

- **固定区域。** 以图片比例表示的矩形，例如右下角。同一区域会随每张照片的尺寸缩放，所以一个已保存的预设就能覆盖水印始终出现在同一位置的供应商图片。
- **检测。** OCR 找到文字，只擦除这些文字。设置了区域时，检测只在区域内进行，这样可以避开画面其他位置的产品标签。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**处理方式：** 异步（返回 202，通过 SSE 轮询 `/api/v1/jobs/{jobId}/progress` 获取状态）

**模型包：** `object-eraser-colorize`（1-2 GB），必需。`balanced` 和 `best` 检测器还需要 `ocr` 包。`fast` 检测器使用镜像内自带的 Tesseract。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| file | file | 是 | - | 图片文件（multipart） |
| regions | array | 否 | `[]` | 最多 8 个矩形 `{x, y, width, height}`，每个值为 0 到 1 的图片比例，从左上角起算。除非开启 `detect`，否则必须提供 |
| detect | boolean | 否 | `false` | `false` 按所画区域擦除。`true` 用 OCR 查找文字并只擦除这些文字；若给定了区域，则只在区域内查找 |
| sensitivity | integer | 否 | `50` | 0-100。数值越高，检测器把握较低的文字也会被擦除。适用于 `fast` 检测器，它会为每个词给出置信度 |
| padding | integer | 否 | `20` | 0-100。擦除前在每个文字框四周增加的边距，按文字框高度的百分比计算，用来覆盖柔和边缘和抗锯齿 |
| detector | string | 否 | `"fast"` | `fast`、`balanced` 或 `best` |
| language | string | 否 | `"en"` | `auto`、`en`、`de`、`fr`、`es`、`zh`、`ja`、`ko` 或 `ar`。`fast` 支持 `en`、`de`、`fr`、`es`、`zh` 和 `ja` |
| outputFormat | string | 否 | `"png"` | `png`、`jpeg`、`webp` 或 `avif` |
| quality | integer | 否 | `95` | `jpeg`、`webp` 和 `avif` 的输出质量（1-100）。PNG 始终为无损 |

## 请求示例 {#example-request}

每张照片右下角都有固定水印：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

仅在底部条带内检测：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## 响应 {#response}

### 初始响应（202 Accepted） {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### 最终结果（通过 SSE） {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## 预设与批量处理 {#presets-and-batches}

在工具页面上，**预设** 会把区域和其他所有设置以一个名称保存下来。由于区域是图片的比例值，在一张照片上创建的预设适用于任何其他尺寸。添加多个文件即可批量运行，也可以在 n8n 等工作流中对每个文件调用一次该端点。

## 注意事项 {#notes}

- 需要 **object-eraser-colorize** 功能包。未安装时返回 `409`，代码为 `FEATURE_NOT_INSTALLED`。缺少 OCR 包时，`balanced` 和 `best` 会返回 `503`。
- 检测不到任何文字时，图片原样返回，结果中带有 `warning`。
- 检测到的文本框只要至少一半面积位于区域内，就算在该区域内。跨越区域边缘的单词，大部分落在区域内时会被保留。
- 检测会先读取整张图片一次，之后再按区域过滤。非常淡或风格化严重的水印可能被 OCR 漏掉，对这类水印请降低灵敏度阈值（调高 `sensitivity`）或使用固定区域。
- 动画 GIF、WebP、APNG 文件以及多页 TIFF 会被拒绝，返回 `400`，代码为 `MULTI_FRAME_UNSUPPORTED`。请先把文件拆分为单独的图片。
- 使用快速的 LaMa 图像修复。对象擦除中的高质量扩散模式在此不提供。
