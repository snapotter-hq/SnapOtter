---
description: "在 PDF 的任意位置添加文本框、矩形和线条。"
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: 475acf0ff4a4
i18n_hash_version: 2
---

# 批注 PDF {#annotate-pdf}

向 PDF 的页面添加新的文本、矩形和线条。在应用中，点击 **添加文本和形状**，选择一个工具，然后在页面上拖动。选中某个项目即可修改其文本、字体、字号、颜色、填充或线宽。

此工具只会添加新内容，不支持编辑 PDF 中已有的文本。若要移除已有文本，请使用 [Redact PDF](/zh-CN/tools/pdf/redact-pdf)。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

接受包含一个 PDF 文件和一个 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| items | object[] | 是 | - | 要绘制的 1-200 个项目。每个项目的 `kind` 为 `text`、`rect` 或 `line`，另有下方的放置字段 |

每个项目都带有放置信息，使用与 [Sign PDF](/zh-CN/tools/pdf/sign-pdf) 相同的页面比例：

| 字段 | 类型 | 说明 |
|-------|------|-------------|
| page | integer | 从零开始的 PDF 页面索引 |
| x, y | number | 左上角，按页面显示效果计算的比例（已应用页面旋转和裁剪框） |
| w, h | number | 宽度和高度，按页面的比例 |

文本项目（`kind: "text"`）：

| 字段 | 类型 | 默认值 | 说明 |
|-------|------|---------|-------------|
| text | string | - | 最多 2000 个字符。仅限拉丁字母、数字和常见标点 |
| fontSize | number | `12` | 字号，单位为磅，4-144。超出文本框的文本会缩小直到能放下 |
| font | string | `"helv"` | `helv`（无衬线）、`tiro`（衬线）或 `cour`（等宽） |
| bold | boolean | `false` | 使用粗体 |
| color | string | `"#000000"` | 十六进制颜色 |

矩形项目（`kind: "rect"`）：`color`（轮廓，默认 `#000000`）、`fill`（十六进制颜色或 `null`，默认 `null`）和 `strokeWidth`（单位为磅，0-24，默认 `2`）。

线条项目（`kind: "line"`）：`color`、`strokeWidth`（单位为磅，0.25-24，默认 `2`）和 `flip`。线条从其框的左上角延伸到右下角；`flip: true` 则使其从左下角延伸到右上角。

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## 说明 {#notes}

- 接受的输入格式：`.pdf`。
- 这是一个快速（同步）工具，直接返回结果。
- 项目会写入页面内容，因此之后无法在 PDF 查看器中编辑。
- 文本使用标准 PDF 字体，因此不依赖服务器上安装的字体。拉丁范围之外的字符会被拒绝并返回 400。
- 支持旋转的页面和裁剪框有偏移的页面：放置信息是查看器所显示页面的比例。
