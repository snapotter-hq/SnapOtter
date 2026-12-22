---
description: "在 PowerPoint 和 OpenDocument 演示文稿格式之间转换。"
i18n_source_hash: 08ba415d39ac
i18n_provenance: human
i18n_output_hash: 395ff35f7db7
---

# 转换演示文稿 {#convert-presentation}

在 PowerPoint（PPTX）和 OpenDocument 演示文稿（ODP）格式之间转换演示文稿。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/files/convert-presentation`

接受包含 PowerPoint/ODP 文件和 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| format | string | 是 | - | 输出格式：`pptx`、`odp` |

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/convert-presentation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@slides.pptx" \
  -F 'settings={"format": "odp"}'
```

## 响应示例 {#example-response}

返回 `202 Accepted`。通过 `/api/v1/jobs/{jobId}/progress` 处的 SSE 跟踪进度。

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## 说明 {#notes}

- 接受的输入格式：`.pptx`、`.ppt`、`.odp`。
- 转换由服务器上以无头模式运行的 LibreOffice 处理。
- 动画和过渡效果在不同格式之间可能无法保留。
- 输出格式必须与输入格式不同。
