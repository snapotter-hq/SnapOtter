---
description: "通过透视变换将设计图放置到手机、笔记本电脑、海报、马克杯或 T 恤模板上，或放置到您自己的模板图片上。"
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: 236e840647a4
i18n_hash_version: 2
---

# Mockup Generator {#mockup-generator}

将设计图放置到产品模板上。设计图通过透视变换被扭曲到模板的屏幕或打印区域，然后与可选的阴影和背景合成。内置模板涵盖手机、平板、笔记本电脑、显示器、海报、马克杯和 T 恤。自定义模式接受您自己的模板图片以及打印区域的四个角。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

接受 multipart 表单数据，包含一个图片文件（设计图）和一个 JSON `settings` 字段。在自定义模式下，请发送两个图片文件：先是设计图，再是您的模板图片。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| template | string | 否 | `"iphone"` | 内置模板 id，或 `"custom"` |
| customCorners | array | 否 | 内缩 10% 的矩形 | 四个 `{x, y}` 点，每个值为 0-1，以模板图片的比例表示，从左上角起按顺时针排列。仅限自定义模式 |
| fit | string | 否 | `"cover"` | 设计图如何填充打印区域：`cover`、`contain` 或 `stretch` |
| backgroundType | string | 否 | `"transparent"` | `transparent`、`solid`、`linear-gradient` 或 `radial-gradient` |
| backgroundColor | string | 否 | `"#f3f4f6"` | 纯色背景的十六进制颜色 |
| gradientStops | array | 否 | 紫色渐变 | 两个或更多 `{color, position}` 色标（位置 0-100） |
| gradientAngle | number | 否 | `135` | 线性渐变角度（0-360） |
| padding | integer | 否 | `0` | 样机四周的间距，单位为像素（0-256） |
| shadowPreset | string | 否 | `"none"` | `none`、`subtle`、`medium` 或 `dramatic` |
| outputFormat | string | 否 | `"png"` | `png`、`jpeg` 或 `webp` |

内置模板 id： `iphone`、`iphone-dark`、`ipad`、`ipad-dark`、`macbook`、`macbook-dark`、`phone-tilted`、`monitor`、`poster-frame`、`poster-angled`、`mug`、`tshirt`。

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

自定义模板：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Notes {#notes}

- `designCorners` 给出设计图四个角在输出中的像素位置（左上、右上、右下、左下），已计入间距和阴影。
- 四个自定义角点必须按该顺序构成凸形。蝴蝶结形（bow-tie）或凹形会被拒绝并返回 400。
- 马克杯和 T 恤模板使用带有轻微明暗的平面打印区域。设计图不会沿马克杯的弧度包裹。
- 使用 `contain` 时，设备屏幕上未被覆盖的部分保持黑色，打印区域上未被覆盖的部分则显示产品。
- 输出尺寸取决于模板（或您的模板图片）加上间距和阴影，并受与 Resize 相同的输出限制约束。
