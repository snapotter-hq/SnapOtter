---
description: "新しい中間フレームを生成して動画のフレームレートを上げます。"
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: cb0c2baf0578
i18n_hash_version: 2
---

# 動画フレーム補間 {#interpolate-video}

動き推定で新しい中間フレームを生成し、動画のフレームレートを上げます。30 fps のクリップは各フレームを複製するのではなく、実際の 60 fps になります。CPU 負荷が高く、[FPS 変更](/ja/tools/video/change-fps) よりはるかに時間がかかります。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

動画ファイルと JSON の `settings` フィールドを含む multipart フォームデータを受け取ります。

## Parameters {#parameters}

| パラメータ | 型 | 必須 | デフォルト | 説明 |
|-----------|------|----------|---------|-------------|
| mode | string | No | `fps` | `fps` は絶対的な目標レートを設定します。`multiplier` は元のレートを掛けます |
| fps | number | No | `60` | 目標フレームレート (1-240)。`mode` が `fps` のときに使います |
| multiplier | number | No | `2` | 元レートの倍率。`2` または `4`。`mode` が `multiplier` のときに使います |
| quality | string | No | `standard` | `standard` または `high`。`high` は動き探索を広げ、CPU 時間がかなり増えます |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Notes {#notes}

- 出力は元のコンテナと音声を維持します。音声トラックはコピーされるため、長さと同期は変わりません。
- 動き推定はオクルージョンや急なカットが苦手で、輪郭がにじむことがあります。`high` は探索を広げますが、それを解消はしません。
- 倍率には読み取れる元フレームレートが必要です。レートがない、または `0/0` のファイルは 400 を返し、目標レートを求めます。
- このツールは長時間ジョブとして実行されます。10 分の 1080p クリップを 2x にすると何分もかかることがあります。
