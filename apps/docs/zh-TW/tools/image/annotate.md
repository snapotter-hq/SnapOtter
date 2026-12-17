---
description: "在圖片上繪製箭頭、形狀、文字標註、螢光標示和模糊區域。"
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: 84c5c3d5bde1
i18n_hash_version: 2
---

# 圖片標註 {#annotate}

用箭頭、矩形、圓形、直線、文字、手繪線條、螢光標示和模糊區域為圖片加上標註。開啟後直接進入繪圖畫布，預設工具是紅色箭頭，幾秒鐘就能替螢幕截圖做好標註。

## 使用畫布 {#using-the-canvas}

上傳圖片，選擇工具，然後在圖片上拖曳進行繪製。畫布重複使用圖片編輯器的繪圖舞台，因此在套用之前，物件都可以繼續編輯。

| 工具 | 快速鍵 | 繪製內容 |
|------|----------|---------------|
| 箭頭 | `A` | 從按下位置到放開位置的箭頭 |
| 矩形 | `R` | 矩形 |
| 圓形 | `O` 或 `E` | 橢圓。按住 Shift 可繪製正圓 |
| 直線 | `L` | 直線。按住 Shift 可吸附為水平或垂直線 |
| 文字 | `T` | 點擊後輸入 |
| 畫筆 | `D` | 手繪線條 |
| 螢光筆 | `H` | 半透明的螢光筆線條 |
| 模糊 | `B` | 模糊區域，用於遮蔽敏感資訊 |
| 選取 | `V` | 選取、移動並調整已放置物件的大小 |

復原是 `Ctrl+Z`（macOS 上為 `Cmd+Z`），重做是 `Ctrl+Shift+Z` 或 `Ctrl+Y`。`Delete` 或 `Backspace` 可刪除選取的物件。在文字欄位中輸入時，快速鍵會被忽略。

### 面板控制項 {#panel-controls}

- **顏色：** 一排色票加上自訂色彩選取器。預設為紅色（`#EF4444`）。
- **形狀填滿：** `Outline`、`Tint` 或 `Solid`，適用於矩形和圓形。
- **線寬：** 線條粗細。預設為 4 px。
- **字體大小：** 用於文字工具。
- **模糊大小**和**模糊強度：** 用於模糊工具。
- **復原**、**重做**、**刪除選取**、**全部清除**和**符合檢視**。
- **輸出格式：** `Same as original`、PNG、JPEG、WebP、AVIF 或 TIFF，有損格式附有**品質**滑桿。

在至少繪製一個標註之前，**套用標註**會維持停用狀態。

### 套用之後 {#after-you-apply}

伺服器會以原圖的完整解析度把標註算繪到圖片上，結果會在前後對比檢視中開啟。點擊**調整設定**即可回到畫布，物件仍保留在原位，修改後可再次套用。離開此工具時，畫布會被清空。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/image/annotate`

接受 multipart 表單資料，包含一個圖片 `file` 和一個 JSON `settings` 欄位。你還可以再傳送一個 `file` 部分：一張透明 PNG，會合成到圖片之上（請參閱[疊加模式](#overlay-mode)）。

## 參數 {#parameters}

| 參數 | 類型 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| annotations | array | 否 | `[]` | 最多 200 個標註項目，依序繪製（見下文） |
| format | string | 否 | `"auto"` | `auto` 表示保留輸入格式。否則可選 `png`、`jpeg`、`jpg`、`webp`、`avif` 或 `tiff` |
| quality | number | 否 | `95` | 有損格式的輸出品質（1 到 100） |

### 標註項目 {#annotation-items}

座標和尺寸以來源圖片的像素為單位。

| 欄位 | 類型 | 預設值 | 說明 |
|-------|------|---------|-------------|
| type | string | - | 必填。`arrow`、`rect`、`ellipse`、`line`、`text` 或 `blur` |
| x, y | number | `0` | 左上角（`arrow` 和 `line` 的起點；`text` 的文字原點）。0 到 50000 |
| width, height | number | `100` | 形狀或模糊區域的尺寸。1 到 50000 |
| x2, y2 | number | - | `arrow` 和 `line` 的終點。省略時，終點為 `x + width`、`y` |
| points | number[] | - | 座標的扁平清單。對於 `arrow` 和 `line`，前四個值（`x1, y1, x2, y2`）會覆寫其他位置欄位。最多 2000 個值 |
| text | string | - | `text` 項目的文字，最多 1000 個字元 |
| color | string | `"#EF4444"` | 線條、箭頭或文字的顏色，十六進位格式（`#RRGGBB`） |
| fill | string | - | `rect` 和 `ellipse` 的填滿顏色。省略時形狀僅有外框。對箭頭而言，只會為箭頭頭部上色 |
| strokeWidth | number | `4` | 線條粗細（1 到 100） |
| fontSize | number | `28` | 文字大小，單位為像素（8 到 300） |
| opacity | number | `1` | 從 `0.05` 到 `1` |
| blurSigma | number | `12` | `blur` 項目的模糊強度（1 到 100） |

## 請求範例 {#example-request}

一個箭頭、一個框選區域和一段說明文字：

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

模糊一個區域，例如電子郵件地址：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### 疊加模式 {#overlay-mode}

再傳送第二個 `file` 部分（透明 PNG），即可把你自己的繪圖圖層合成到圖片之上。疊加層會被拉伸到圖片尺寸，因此長寬比應與圖片一致。網頁畫布就是用這種方式提交繪圖的。你可以將它與 `annotations` 搭配使用。

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## 回應範例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## 備註 {#notes}

- 各項目依給定順序繪製：先把模糊區域套用到原始像素上，再在其上繪製其他項目。模糊不會弄糊疊在其上的箭頭或文字。
- 動畫 GIF、WebP 和 APNG 輸入會保留所有影格，每一個影格都會套用相同的標註。
- 文字使用伺服器預設的無襯線字型，並在圖片右邊緣換行。算繪後會過大的文字會被拒絕並回傳 400。請使用較小的字體大小或較短的文字。
- 模糊在輸出檔案中是不可逆的：被覆蓋的像素無法從結果中還原。
- 當 `format` 設定為 `auto` 時，輸出與輸入格式一致。HEIC、RAW、PSD 和 SVG 輸入會先解碼再處理。
