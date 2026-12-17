---
description: "围绕主体裁剪棚拍产品照片并逐图提升曝光,裁剪使用 AI 背景移除。"
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: 4ba08b929e1f
i18n_hash_version: 2
---

# Product Photo Finish {#product-photo-finish}

在棚拍产品照片中找出主体,按边距围绕主体裁剪,并逐图提升曝光。它适用于在纯色影棚背景上拍摄的一切照片:裁剪跟随主体而不是背景,因此渐变背景、柔和阴影以及触及画面边缘的道具都不会像 Smart Crop 的 Auto Trim 那样造成干扰。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**处理方式:** 异步(返回 202,通过 SSE 轮询 `/api/v1/jobs/{jobId}/progress` 获取状态)

**模型包:** `background-removal` (4-5 GB), 每张图像都需要

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| file | file | 是 | - | 图像文件(multipart) |
| margin | integer | 否 | `6` | 主体周围保留的空白,按主体尺寸的百分比计算,分摊到两侧(0-50)。默认每侧保留 3%。含义与 Smart Crop 裁切模式中的边距相同 |
| liftStrength | number | 否 | `1` | 曝光提升的倍数(0-2)。`0` 表示不改变曝光,`1` 为校准后的规则 |
| backdrop | string | 否 | `"keep"` | `keep` 在裁剪结果中保留原背景。`color` 将主体合成到 `backgroundColor` 上 |
| backgroundColor | string | 否 | `"#ffffff"` | `backdrop` 为 `color` 时使用的六位十六进制颜色 |
| outputFormat | string | 否 | `"png"` | `png`、`jpeg`、`webp` 或 `avif` |
| quality | integer | 否 | `95` | `jpeg`、`webp` 和 `avif` 的输出质量(1-100)。PNG 始终为无损 |

## 请求示例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
```

## 响应 {#response}

### 初始响应(202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### 最终结果(通过 SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## 工作原理 {#how-it-works}

1. 背景移除会生成全分辨率蒙版。包围所有 alpha 不低于 40 的像素的方框即为主体。较柔和的像素(例如阴影)保留在方框之外。
2. 方框按 `margin` 扩展并从原照片中裁出,因此边距是真实的背景,而不是填充出来的画布。
3. 在缩小后的图像上测量边缘中位数和中心平均亮度。
4. 在全分辨率下应用伽马提亮:`g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`。暗色主体获得最强的提亮,明亮的瓷器几乎不变。`liftStrength` 用于缩放伽马偏离 1 的幅度。
5. 边缘中位数低于 60 的背景被视为黑色,绝不提亮。会做一次小幅黑点拉动,幅度为到背景亮度的四分之一且不超过 20,使黑色更深,同时保留少许灰度。
6. 当 `backdrop` 设为 `color` 时,主体会被合成到所选颜色上。

## 说明 {#notes}

- 需要 **background-removal** 功能包。如果未安装,则返回 `409`,代码为 `FEATURE_NOT_INSTALLED`。
- 图像中找不到主体时,任务会因输入错误而失败。
- 动画 GIF、WebP、APNG 以及多页 TIFF 会被拒绝,返回 `400` 和代码 `MULTI_FRAME_UNSUPPORTED`,因为该工具一次只处理一张图像。请先把文件拆分成单独的图像。
- 当输出格式为 PNG 且 `backdrop` 为 `keep` 时,16 位 PNG 或 TIFF 会保持 16 位。使用纯色背景,或输出 JPEG、WebP、AVIF 时,结果为 8 位。
- 除边距、提升强度、背景和输出格式之外,其他参数都按每张图像推导。默认值是依据一组手工修图的棚拍照片校准的,因此请通过 `liftStrength` 按需调整。
