---
description: "按质量级别或目标文件大小减小图片文件体积。"
i18n_source_hash: 78419f49d52c
i18n_provenance: human
i18n_output_hash: 8936c7a90c6c
i18n_hash_version: 2
---

# 压缩图片 {#compress}

通过指定质量级别或以千字节为单位的目标文件大小来减小图片文件体积。该工具使用迭代二分搜索来精确命中目标大小。

目标大小按 1 KB 等于 1000 字节计算，与上传表单的做法一致，因此 20 KB 的目标永远不会返回超过 20,000 字节的文件。对于支持质量设置的格式，工具会先降低质量，再逐步缩小图片，并在 `resizedTo` 中返回最终的宽度和高度。动态 PNG（APNG）没有质量设置，因此目标大小模式会先减少保留的帧数（将丢弃帧的延迟合并到保留帧中以保持总时长不变），之后才会缩小画面尺寸；GIF 同样没有质量设置，会直接缩小尺寸。如果连最小的缩放步骤都无法达到目标，请求会失败并给出相应提示。

最小大小模式的作用正好相反。有些上传表单会拒绝过小的文件。把 `mode` 设为 `minSize`，并把 `minSizeKb` 设为下限：工具会保留已经达到下限的文件，其次提高质量，再在尺寸限制内放大，最后给 JPEG 追加注释段来补足大小。当输入本来就足够大时，响应会报告 `minSizeAlreadyAbove`；放大时报告 `minSizeUpscaledTo`；补足时报告 `minSizePadded`。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/image/compress`

接受 multipart 表单数据，包含一个图片文件和一个 JSON `settings` 字段。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| mode | string | 否 | `"quality"` | 压缩模式：`quality`、`targetSize` 或 `minSize` |
| quality | number | 否 | `80` | 质量级别（1-100）。在 mode 为 `quality` 时使用。 |
| targetSizeKb | number | 否 | - | 目标文件大小，单位千字节。在 mode 为 `targetSize` 时使用。 |
| minSizeKb | number | 否 | - | 下限文件大小，单位为 KB（1 KB = 1000 字节）。在 mode 为 `minSize` 时必填。 |

## 请求示例 {#example-request}

压缩到质量 60：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

压缩到目标大小 200 KB：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## 注意事项 {#notes}

- 在 `quality` 模式下，较低的值会产生更小的文件，但压缩伪影更多。值为 80 对网页用途来说是一个不错的默认值。
- 在 `targetSize` 模式下，引擎会执行迭代压缩，在不超过目标的前提下尽可能接近目标大小。对于没有质量设置的动态 PNG（APNG），它会先在保持总时长不变的前提下减少帧数（将丢弃的延迟合并到保留帧中），之后才会缩小画面尺寸；只有在缩小尺寸时才会返回 `resizedTo`。
- 在 `minSize` 模式下，工具会把文件增大到至少 `minSizeKb`。已经达到或超过下限的文件会原样返回。如果没有任何设置能达到下限，请求会以 `MIN_SIZE_UNREACHABLE` 失败。
- 输出格式与输入格式一致。压缩应用于该格式的原生编码（例如 JPEG 文件使用 JPEG 质量，WebP 文件使用 WebP 质量）。
- 如果默认质量（80）可以接受，你可以完全省略 `quality` 参数。
