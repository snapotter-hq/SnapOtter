---
description: "从 PDF 中永久移除指定文本或你绘制的任意区域（经验证的真正涂黑）。"
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: 4092104a2489
i18n_hash_version: 2
---

# Redact PDF {#redact-pdf}

使用经验证的真正涂黑从 PDF 中永久移除指定的文本，或你标记的页面上的任意区域。被涂黑的内容会从文件中彻底移除，而不仅仅是被黑框覆盖。

在应用中，点击 **Draw areas** 打开页面，并在所有需要移除的内容上拖出方框：文本、图片、扫描内容、签名。拖动方框可移动它，拖动其角可调整大小。标记的区域一次只作用于一个文件。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

接受包含一个 PDF 文件和一个 JSON `settings` 字段的 multipart 表单数据。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| terms | string[] | 二选一：`terms` 或 `areas` | `[]` | 要涂黑的文本字符串（最多 50 个词条，每个最多 200 个字符） |
| areas | object[] | 二选一：`terms` 或 `areas` | `[]` | 要涂黑的区域，最多 200 个。每个区域为 `{page, x, y, w, h}`：`page` 从 0 开始，`x`、`y`、`w`、`h` 是按页面显示效果计算的比例（原点在左上角，已应用页面旋转和裁剪框） |
| fill | string | No | `"black"` | 留下的方框颜色：`black` 或 `white` |
| caseSensitive | boolean | No | `false` | 匹配是否区分大小写 |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

按位置涂黑一个区域（这里是第 1 页顶部附近的一个方框）：

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Notes {#notes}

- 接受的输入格式：`.pdf`。
- 这是一个快速（同步）工具，直接返回结果。
- 这会执行真正的涂黑：匹配到的文本会从 PDF 内容流中移除，而不仅仅是在视觉上遮盖。
- 响应中的 `found` 字段表示涂黑了多少处词条；`areas` 表示应用了多少个区域。
- 区域下的文本和图片内容都会被移除：区域内的文本从页面中删除，该处的图片像素被清空。结果会被重新打开并检查，如果区域内仍有任何文本可被提取，请求就会失败。
- 单次请求最多可涂黑 50 个词条和 200 个区域。请求至少需要二者之一。
