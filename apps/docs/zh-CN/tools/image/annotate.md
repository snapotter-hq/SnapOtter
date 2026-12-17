---
description: "在图片上绘制箭头、形状、文字标注、高亮和模糊区域。"
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: 2663f620bdcd
i18n_hash_version: 2
---

# 图片标注 {#annotate}

用箭头、矩形、圆形、直线、文字、手绘线条、高亮和模糊区域为图片添加标注。打开后直接进入绘图画布，默认工具是红色箭头，几秒钟就能给截图做好标注。

## 使用画布 {#using-the-canvas}

上传图片，选择工具，然后在图片上拖动进行绘制。画布复用了图片编辑器的绘图舞台，因此在应用之前，对象都可以继续编辑。

| 工具 | 快捷键 | 绘制内容 |
|------|----------|---------------|
| 箭头 | `A` | 从按下位置到松开位置的箭头 |
| 矩形 | `R` | 矩形 |
| 圆形 | `O` 或 `E` | 椭圆。按住 Shift 可绘制正圆 |
| 直线 | `L` | 直线。按住 Shift 可吸附为水平或垂直线 |
| 文字 | `T` | 点击后输入 |
| 画笔 | `D` | 手绘线条 |
| 高亮 | `H` | 半透明的马克笔线条 |
| 模糊 | `B` | 模糊区域，用于遮挡敏感信息 |
| 选择 | `V` | 选择、移动并调整已放置对象的大小 |

撤销是 `Ctrl+Z`（macOS 上为 `Cmd+Z`），重做是 `Ctrl+Shift+Z` 或 `Ctrl+Y`。`Delete` 或 `Backspace` 可删除选中的对象。在文本框中输入时，快捷键会被忽略。

### 面板控件 {#panel-controls}

- **颜色：** 一排色板加自定义取色器。默认为红色（`#EF4444`）。
- **形状填充：** `Outline`、`Tint` 或 `Solid`，适用于矩形和圆形。
- **线宽：** 线条粗细。默认为 4 px。
- **字号：** 用于文字工具。
- **模糊大小**和**模糊强度：** 用于模糊工具。
- **撤销**、**重做**、**删除选中**、**全部清除**和**适应视图**。
- **输出格式：** `Same as original`、PNG、JPEG、WebP、AVIF 或 TIFF，有损格式带有**质量**滑块。

在至少绘制一处标注之前，**应用标注**一直处于禁用状态。

### 应用之后 {#after-you-apply}

服务器会以原图的完整分辨率把标注渲染到图片上，结果会在前后对比视图中打开。点击**调整设置**即可回到画布，对象仍保留在原位，修改后可再次应用。离开该工具时，画布会被清空。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/image/annotate`

接受 multipart 表单数据，包含一个图片 `file` 和一个 JSON `settings` 字段。你还可以再发送一个 `file` 部分：一张透明 PNG，会合成到图片之上（参见[叠加模式](#overlay-mode)）。

## 参数 {#parameters}

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|-----------|------|----------|---------|-------------|
| annotations | array | 否 | `[]` | 最多 200 个标注项，按顺序绘制（见下文） |
| format | string | 否 | `"auto"` | `auto` 表示保留输入格式。否则可选 `png`、`jpeg`、`jpg`、`webp`、`avif` 或 `tiff` |
| quality | number | 否 | `95` | 有损格式的输出质量（1 到 100） |

### 标注项 {#annotation-items}

坐标和尺寸以源图片的像素为单位。

| 字段 | 类型 | 默认值 | 说明 |
|-------|------|---------|-------------|
| type | string | - | 必填。`arrow`、`rect`、`ellipse`、`line`、`text` 或 `blur` |
| x, y | number | `0` | 左上角（`arrow` 和 `line` 的起点；`text` 的文字原点）。0 到 50000 |
| width, height | number | `100` | 形状或模糊区域的尺寸。1 到 50000 |
| x2, y2 | number | - | `arrow` 和 `line` 的终点。省略时，终点为 `x + width`、`y` |
| points | number[] | - | 坐标的扁平列表。对于 `arrow` 和 `line`，前四个值（`x1, y1, x2, y2`）会覆盖其他位置字段。最多 2000 个值 |
| text | string | - | `text` 项的文字，最多 1000 个字符 |
| color | string | `"#EF4444"` | 线条、箭头或文字的颜色，十六进制格式（`#RRGGBB`） |
| fill | string | - | `rect` 和 `ellipse` 的填充色。省略时形状仅有轮廓。对箭头而言，只为箭头头部着色 |
| strokeWidth | number | `4` | 线条粗细（1 到 100） |
| fontSize | number | `28` | 文字大小，单位为像素（8 到 300） |
| opacity | number | `1` | 从 `0.05` 到 `1` |
| blurSigma | number | `12` | `blur` 项的模糊强度（1 到 100） |

## 请求示例 {#example-request}

一个箭头、一个框选区域和一条说明文字：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

模糊一个区域，例如电子邮件地址：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### 叠加模式 {#overlay-mode}

再发送第二个 `file` 部分（透明 PNG），即可把你自己的绘图图层合成到图片之上。叠加层会被拉伸到图片尺寸，因此宽高比应与图片一致。网页画布就是用这种方式提交绘图的。你可以将它与 `annotations` 结合使用。

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## 响应示例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## 说明 {#notes}

- 各项按给定顺序绘制：先把模糊区域应用到原始像素上，再在其上绘制其他项。模糊不会弄糊叠在其上的箭头或文字。
- 动画 GIF、WebP 和 APNG 输入会保留所有帧，每一帧都会应用相同的标注。
- 文字使用服务器默认的无衬线字体，并在图片右边缘换行。渲染后会过大的文字会被拒绝并返回 400。请使用更小的字号或更短的文字。
- 模糊在输出文件中是不可逆的：被覆盖的像素无法从结果中恢复。
- 当 `format` 设置为 `auto` 时，输出与输入格式一致。HEIC、RAW、PSD 和 SVG 输入会先解码再处理。
