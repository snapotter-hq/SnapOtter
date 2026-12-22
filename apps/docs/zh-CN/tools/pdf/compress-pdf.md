---
description: "通过压缩嵌入的图像来缩减 PDF 文件大小。"
i18n_source_hash: 2e2ab70a68ed
i18n_provenance: human
i18n_output_hash: c96018e728d8
---

# 压缩 PDF {#compress-pdf}

通过对嵌入的图像进行降采样来缩减 PDF 文件大小。可在质量滑块和目标文件大小之间选择。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/pdf/compress-pdf`

接受包含一个 PDF 文件和一个 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| mode | string | 否 | `"quality"` | 压缩模式：`quality` 或 `targetSize` |
| quality | integer | 否 | `75` | 压缩质量，1-100（值越高压缩越少）。在 `quality` 模式下使用 |
| targetSizeKb | number | 否 | - | 以千字节为单位的目标文件大小。在 `targetSize` 模式下使用 |

## 请求示例 {#example-request}

按质量压缩：

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/compress-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

压缩到目标大小：

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/compress-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 500}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 5200000,
  "processedSize": 1800000
}
```

## 说明 {#notes}

- 在 `quality` 模式下，值越低生成的文件越小，但图像退化越严重。
- 在 `targetSize` 模式下，二分查找会找到能够容纳所请求大小的最高 DPI。
- 如果压缩会使文件变大，则原始字节将原样返回。
- 文本和矢量内容不受影响；只有嵌入的栅格图像会被降采样。
