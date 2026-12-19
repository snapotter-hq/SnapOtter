---
description: "将签名裁剪到墨迹范围，设置精确的像素框大小，并把文件控制在 KB 上限以内。"
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: 50cd39aa9573
i18n_hash_version: 2
---

# 表单签名 {#signature-for-forms}

把签名的照片或扫描件变成适合在线表单的、干净且尺寸正确的图片。该工具会用阈值把扫描件分成墨迹和纸张，裁掉空白边距，把墨迹放进你选定的框内，并将结果压缩到大小上限以内。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

接受包含图片文件和 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| width | integer | No | `140` | 签名框的宽度，单位为像素 |
| height | integer | No | `60` | 签名框的高度，单位为像素 |
| background | string | No | `"white"` | `white` 保留不透明的白色背景；`transparent` 只保留墨迹并强制输出 PNG |
| format | string | No | `"png"` | `png` 或 `jpeg`。透明背景始终返回 PNG |
| maxSizeKb | number | No | `10` | 工具可返回的最大文件大小，单位为 KB（1 KB = 1000 字节），最大 10240 |
| threshold | integer | No | `180` | 1 到 254 之间的分界值。比它更暗的像素算作墨迹 |

### 工具的处理过程 {#what-the-tool-does}

- 把透明部分铺到白色上，将图片转换为灰度，并以 `threshold` 为阈值进行二值化。
- 找到墨迹范围，并裁掉周围的纸张。
- 在不拉伸的前提下，把裁剪后的墨迹放进 `width` x `height` 的框内，因此宽高比保持不变。框内其余部分保持白色或透明。
- 在不缩小框的情况下，把结果压缩到 `maxSizeKb` 以内。

## 请求示例 {#example-request}

140 x 60 框中的透明 PNG，小于 10 KB：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` 报告墨迹放入输出之前的范围。
- 当 JPEG 请求因透明背景被改为 PNG 时，`formatChanged` 为 `true`。

## 说明 {#notes}

- 如果在 `threshold` 下没有任何像素足够暗，请求会以 `NO_SIGNATURE_INK` 失败。请调高阈值，或上传更深的扫描件。
- 如果不缩小框就无法压到 `maxSizeKb` 以内，请求会以 `TARGET_SIZE_UNREACHABLE` 失败。请调高 `maxSizeKb`，或使用更小的框。
- `jpeg` 请求如果带有 `background: "transparent"`，会返回 PNG，并把 `formatChanged` 设为 `true`。
