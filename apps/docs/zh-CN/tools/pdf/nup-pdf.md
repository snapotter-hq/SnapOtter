---
description: "在每张纸上排布多个 PDF 页面（2 合 1、4 合 1 等）。"
i18n_source_hash: 1035309b73d7
i18n_provenance: human
i18n_output_hash: 4745920a3a04
i18n_hash_version: 2
---

# 每张纸多页 (N-up) {#n-up-pdf}

在每张纸上排布多个页面以在打印时节省纸张，例如 2 合 1 或 4 合 1 版式。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/pdf/nup-pdf`

接受包含一个 PDF 文件和一个 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| perSheet | integer | 否 | `2` | 每张纸的页数：`2`、`3`、`4`、`8`、`9`、`12` 或 `16` |
| border | boolean | 否 | `true` | 在每一页周围绘制边框。设置为 `false` 可打印时不显示页面之间的线条 |
| margin | number | 否 | `0` | 每个已排版页面周围的间距，单位为点（0-72）。`0` 保持默认布局 |

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/nup-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"perSheet": 4}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 2300000
}
```

## 说明 {#notes}

- 页面按阅读顺序排布（从左到右，从上到下）。
- 输出页面大小与原始页面一致；各个页面会被缩小以适应网格。
- 一个 20 页的文档使用 `perSheet: 4` 会生成一个 5 页的输出。
- 设置 `"border": false` 可去掉每个已排版页面周围的边框。
- `margin` 会在纸张上的每个页面周围增加间距，单位为点。1 点等于 1/72 英寸，所以 `18` 会留出四分之一英寸的空隙。该值上限为 72 点。
