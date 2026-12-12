---
description: "依品質層級或目標檔案大小縮減圖片檔案大小。"
i18n_source_hash: 78419f49d52c
i18n_provenance: human
i18n_output_hash: f89b7cdd194a
i18n_hash_version: 2
---

# 壓縮影像 {#compress}

透過指定品質層級或以 KB 為單位的目標檔案大小來縮減圖片檔案大小。此工具使用迭代式二元搜尋以精準達到大小目標。

目標大小以 1 KB 等於 1000 位元組計算，與上傳表單的做法一致，因此 20 KB 的目標永遠不會回傳超過 20,000 位元組的檔案。對於支援品質設定的格式，工具會先降低品質，再逐步縮小影像，並在 `resizedTo` 中回報最終的寬度與高度。動態 PNG（APNG）沒有品質設定，因此目標大小模式會先減少保留的影格數（將捨棄影格的延遲合併到保留影格中，以維持總時長不變），之後才會縮小影格尺寸；GIF 同樣沒有品質設定，會直接縮小尺寸。若連最小的縮放步驟都無法達到目標，請求會失敗並附上相應提示。

最小大小模式的作用正好相反。有些上傳表單會拒絕過小的檔案。將 `mode` 設為 `minSize`，並將 `minSizeKb` 設為下限：工具會保留已達到下限的檔案，其次提高品質，再在尺寸限制內放大，最後替 JPEG 附加註解區段來補足大小。當輸入本來就夠大時，回應會回報 `minSizeAlreadyAbove`；放大時回報 `minSizeUpscaledTo`；補足時回報 `minSizePadded`。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/image/compress`

接受包含圖片檔案與 JSON `settings` 欄位的 multipart 表單資料。

## 參數 {#parameters}

| 參數 | 類型 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| mode | string | 否 | `"quality"` | 壓縮模式：`quality`、`targetSize` 或 `minSize` |
| quality | number | 否 | `80` | 品質層級（1-100）。當模式為 `quality` 時使用。 |
| targetSizeKb | number | 否 | - | 以 KB 為單位的目標檔案大小。當模式為 `targetSize` 時使用。 |
| minSizeKb | number | 否 | - | 下限檔案大小，單位為 KB（1 KB = 1000 位元組）。當模式為 `minSize` 時必填。 |

## 範例請求 {#example-request}

壓縮至品質 60：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

壓縮至目標大小 200 KB：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## 範例回應 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## 備註 {#notes}

- 在 `quality` 模式下，數值越低，檔案越小，但壓縮失真也越多。值為 80 是網頁使用的良好預設。
- 在 `targetSize` 模式下，引擎會執行迭代壓縮，在不超過目標的前提下盡可能逼近目標。對於沒有品質設定的動態 PNG（APNG），它會先在維持總時長不變的前提下減少影格數（將捨棄的延遲合併到保留影格中），之後才會縮小影格尺寸；僅在縮小尺寸時才會回報 `resizedTo`。
- 在 `minSize` 模式下，工具會把檔案增大到至少 `minSizeKb`。已達到或超過下限的檔案會原樣回傳。如果沒有任何設定能達到下限，請求會以 `MIN_SIZE_UNREACHABLE` 失敗。
- 輸出格式與輸入格式相符。壓縮套用於該格式的原生編碼（例如 JPEG 檔案用 JPEG 品質，WebP 檔案用 WebP 品質）。
- 若預設品質（80）可接受，可完全省略 `quality` 參數。
