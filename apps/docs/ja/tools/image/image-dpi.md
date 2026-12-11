---
description: "画像の印刷解像度（DPI）を設定または確認します。"
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: bf6f3788c659
i18n_hash_version: 2
---

# 画像 DPI の設定 {#image-dpi}

画像に保存されている印刷解像度を設定します。または、新しい解像度でも物理的なサイズが変わらないようにピクセルをリサンプリングします。レスポンスには、変更前にファイルが持っていた密度も含まれます。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

画像ファイルと JSON の `settings` フィールドを含む multipart フォームデータを受け付けます。

## パラメーター {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| dpi | integer | No | `300` | 1 インチあたりのドット数で表した印刷解像度（1-2400） |
| mode | string | No | `"metadataOnly"` | `metadataOnly` はタグのみを変更します。`resample` は印刷サイズが変わらないようにピクセルをスケールします |

### モード {#modes}

- `metadataOnly` は新しい密度タグを書き込み、ピクセルには一切触れません。印刷サイズは変わりますが、ピクセル数は変わりません。
- `resample` は新しい解像度でも物理サイズを保つようにピクセルをスケールします。入力に密度がない場合、保持すべき物理サイズが存在しないため、ツールはリサンプリングせずにタグだけを書き込みます。

72 DPI のタグが付いた 3000 x 2000 の JPEG は、41.7 x 27.8 インチで印刷されます。これを 300 DPI にリサンプリングすると 12,500 x 8,333 ピクセルが必要になり、上限の 67,108,864 ピクセルを超えるため、実用的なのは解像度を下げる方向です。そのファイルを 36 DPI にリサンプリングすると 1,500 x 1,000 ピクセルになり、印刷サイズは同じままです。

PNG、JPEG、TIFF は密度を保存できます。WebP、GIF、AVIF、JXL は値を黙って破棄するため、ツールはこれらを `DPI_UNSUPPORTED_FORMAT` で拒否します。

複数ページの TIFF は `metadataOnly` モードですべてのページが保持されます。密度タグはファイル全体で共通のため、ページが複数ある場合 `resample` は拒否され、リクエストは `INVALID_SETTINGS` で失敗します。

アニメーション APNG は、密度を変更するとアニメーションが 1 フレームに平坦化されてしまうため拒否されます。先に静止画の PNG に変換してください。

## リクエスト例 {#example-request}

ピクセルには触れずに、タグを 300 DPI に設定します。

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## レスポンス例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` は、入力に密度がなかった場合 `null` になります。
- `resampled` が `true` になるのは、`mode` が `resample` でピクセルがスケールされた場合のみです。

## 補足 {#notes}

- `metadataOnly` は安全なデフォルトです。ピクセルを変更せず、画像を再圧縮することもありません。
- リサンプリングでも 1 辺 16,383 ピクセルの上限と出力ピクセル数の上限が適用され、スケール後の画像がどちらかを超える場合は `RESULT_TOO_LARGE` で失敗します。
- 密度の最大値は 2400 DPI です。
- 出力は入力と同じ形式になります。
