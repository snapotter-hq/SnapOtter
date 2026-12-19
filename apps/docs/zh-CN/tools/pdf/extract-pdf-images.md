---
description: "以原始分辨率提取 PDF 中嵌入的图片。"
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: 9c3bcc7186f0
i18n_hash_version: 2
---

# 从 PDF 提取图片 {#extract-pdf-images}

把 PDF 内部保存的图片对象导出为独立的图片文件，保持发行方嵌入时的分辨率。这与[PDF 转图片](/zh-CN/tools/pdf/pdf-to-image)不同：那个工具按你选择的 DPI 将整页栅格化，而这个工具返回原始图片，不保留页面版式。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

接受带有 PDF 文件和可选 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 必需 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| pages | string | 否 | `"all"` | 要读取的页面：`all`，或像 `1-3, 5, 8-10` 这样的列表 |
| minSize | integer | 否 | `0` | 跳过比该像素数更窄或更矮的图片（0-16383）。0 保留所有尺寸 |
| format | string | 否 | `"original"` | `original` 保留 PDF 中存储的字节。`png` 或 `jpg` 会重新编码每张图片 |

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## 说明 {#notes}

- 一张图片在文件中常常是多个图片对象，因为软蒙版（透明度）是第二个对象。蒙版会合并到图片的 alpha 通道，所以每张可见图片只输出一次。
- 放在多个页面上的同一张图片只提取一次。`duplicates` 统计被跳过的重复次数。
- `original` 在字节本身可用时保留发行方的数据。CMYK 流、索引颜色、软蒙版以及查看器无法打开的流格式会被解码并写成 PNG。
- 提取到多张图片时输出为 ZIP。只有一张图片时直接返回该图片文件。
- 每张图片上限为 1 亿像素，一次运行在 1000 张图片或 512 MB 图片数据时停止。
- 此工具需要服务器镜像中的 PyMuPDF。官方镜像已包含它；自定义构建缺少时 API 返回 `503 ENGINE_UNAVAILABLE`。
