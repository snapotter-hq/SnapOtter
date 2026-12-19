---
description: "设置或查看图片的打印分辨率（DPI）。"
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: 67eafa635597
i18n_hash_version: 2
---

# 设置图片 DPI {#image-dpi}

设置图片中保存的打印分辨率，或对像素重新采样，使图片在新的分辨率下保持相同的物理尺寸。响应还会报告文件在更改前所带的密度。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

接受包含图片文件和 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| dpi | integer | No | `300` | 打印分辨率，单位为每英寸点数（1-2400） |
| mode | string | No | `"metadataOnly"` | `metadataOnly` 只更改标签；`resample` 会缩放像素，使打印尺寸保持不变 |

### 模式 {#modes}

- `metadataOnly` 会写入新的密度标签，不改动任何像素。打印尺寸会变化，像素数量不变。
- `resample` 会缩放像素，使物理尺寸在新的分辨率下保持不变。如果输入没有密度信息，就没有可保留的物理尺寸，因此工具只写入标签，不做重新采样。

标记为 72 DPI 的 3000 x 2000 JPEG 打印出来是 41.7 x 27.8 英寸。把它重新采样到 300 DPI 需要 12,500 x 8,333 像素，超过了 67,108,864 像素的上限，所以实用的方向是调低分辨率。把该文件重新采样到 36 DPI 会得到 1,500 x 1,000 像素，打印尺寸保持不变。

PNG、JPEG 和 TIFF 会保存密度。WebP、GIF、AVIF 和 JXL 会悄悄丢弃该值，因此工具会以 `DPI_UNSUPPORTED_FORMAT` 拒绝它们。

多页 TIFF 在 `metadataOnly` 模式下会保留每一页。多页文件不支持 `resample`，因为密度标签是全局的，请求会以 `INVALID_SETTINGS` 失败。

动画 APNG 会被拒绝，因为更改其密度会把动画压平成一帧。请先把它转换为静态 PNG。

## 请求示例 {#example-request}

把标签设为 300 DPI，不改动像素：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` 为 `null`，表示输入没有携带密度。
- `resampled` 为 `true`，仅当 `mode` 为 `resample` 且像素已被缩放时才会如此。

## 说明 {#notes}

- `metadataOnly` 是安全的默认值：它不会改变像素，也不会重新压缩图片。
- 重新采样同样遵守单边 16,383 像素的限制和输出像素上限，缩放后的图片只要超过其中任何一个，就会以 `RESULT_TOO_LARGE` 失败。
- 最大密度为 2400 DPI。
- 输出保持输入的格式。
