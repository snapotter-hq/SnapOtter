---
description: "在照片中找到页面边缘，校正透视，并将页面保存为平整的扫描件。"
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: 920c86b21a8c
i18n_hash_version: 2
---

# 扫描文档 {#document-scanner}

将用手机拍摄的页面照片转换为平整的扫描件。该工具会找到页面边缘，消除透视变形，并将页面以端正的矩形返回。你也可以自行设置页面的四个角。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

接受包含图片文件和 JSON `settings` 字段的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| corners | array | 否 | - | 页面的四个角。每个角是一个对象 `{ "x": number, "y": number }`，取值范围为 0 到 100，表示占画面的百分比。未设置 `corners` 时，工具会自动查找页面边缘 |
| mode | string | 否 | `"color"` | 输出颜色：`color`、`grayscale` 或 `black-white` |
| maxDimension | integer | 否 | `2400` | 扫描件最长边的像素数（400-6000）。较小的页面保持原尺寸 |

### 模式 {#modes}

| 模式 | 结果 |
|------|--------|
| `color` | 保留照片的颜色 |
| `grayscale` | 将页面转换为灰度 |
| `black-white` | 将每个像素转换为黑色或白色。工具根据页面计算分界点，因此在灰色或黄色背景上文字也能保持清晰 |

## 请求示例 {#example-request}

自动查找页面边缘：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

自行设置页面的四个角，以占画面的百分比表示：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` 和 `height` 是扫描件的尺寸，单位为像素。
- 工具找到页面边缘时，`detected` 为 `true`。工具未找到页面边缘时，以及你设置了 `corners` 时，该值为 `false`。
- `corners` 是工具实际使用的四个角，顺序为左上、右上、右下、左下。这些值是 0 到 1 之间的画面比例，而不是百分比。若要将它们再次用作 `corners` 设置，请将每个值乘以 100。

## 注意事项 {#notes}

- 当页面位于亮度不同的纯色背景前时，自动检测效果最佳，例如放在深色桌面上的白纸。
- 工具未找到页面边缘时，会使用整个画面。请求不会失败，并且 `detected` 为 `false`。要获得更好的结果，请自行设置 `corners`。
- 四个角可以按任意顺序给出。工具会将它们按左上、右上、右下、左下的顺序排列。
- 四个角必须是不同的点，并且必须构成凸多边形。每条边至少为画面的 2%，且该形状必须覆盖至少 2% 的画面。否则请求会失败并返回 `400` 错误。
- 输出尺寸由照片中的页面边缘决定。工具会缩小扫描件，直到其最长边不超过 `maxDimension`。工具不会放大扫描件。
- 如果扫描件的像素数超过 [`MAX_RESIZE_OUTPUT_PIXELS`](/zh-CN/guide/configuration#env-max-resize-output-pixels)，请求会失败并返回 `400` 错误。
- 检测前会先应用 EXIF 方向信息，因此角的坐标值对应的是摆正后的照片。
- 透明区域会变为白色。输出格式与输入格式相同。
