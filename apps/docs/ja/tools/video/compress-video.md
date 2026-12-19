---
description: "品質を制御しながら、または目標のファイルサイズへ動画ファイルを縮小します。"
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: d46407f5d5f7
i18n_hash_version: 2
---

# Compress Video {#compress-video}

設定可能な圧縮強度と任意の解像度ダウンスケールで動画ファイルを縮小します。または、アップロード上限に収まるよう目標のファイルサイズに圧縮します。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

動画ファイルと JSON の `settings` フィールドを含む multipart フォームデータを受け付けます。これは非同期エンドポイントで、即座に `202 Accepted` を返し、進捗は `GET /api/v1/jobs/{jobId}/progress` の SSE でストリーミングされます。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | 圧縮モード: `quality` または `targetSize` |
| quality | string | No | `"balanced"` | 圧縮強度: `light`、`balanced`、`strong`。モードが `quality` のときに使用 |
| resolution | string | No | `"original"` | 出力解像度: `original`、`1080p`、`720p`、`480p` |
| targetSizeKb | number | No | - | 目標ファイルサイズ（KB、1 KB = 1000 バイト）。モードが `targetSize` のときに必須 |

## Example Request {#example-request}

品質レベルと解像度を指定して圧縮:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

10 MB の目標に圧縮:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Notes {#notes}

- `light` プリセットはほぼ元のままの品質を保ちます。`strong` プリセットは視覚的な忠実度を犠牲にして積極的にファイルサイズを削減します。
- 解像度のダウンスケール（例: 4K から 720p）は圧縮と組み合わさり、大幅なサイズ削減につながります。
- ジョブが完了するまで、進捗の更新は `GET /api/v1/jobs/{jobId}/progress` の SSE で確認できます。
- `targetSize` モードでは、目標と検出した動画の再生時間から動画ビットレートを算出し、音声トラックの分を差し引いて H.264 MP4 でエンコードします。結果を測定し、まだ目標を超えていれば低いビットレートで一度だけ再試行します。その場合ジョブ結果に `targetKb` と `targetMet: true` が追加されます。
- ターゲットモードは常に H.264 MP4 を書き出します。`quality` は無視され、`resolution` は引き続き適用されます。
- Web インターフェースには Discord（10 MB）、WhatsApp（16 MB）、メール（25 MB）のプリセットがあり、`targetSizeKb` を 10000、16000、25000 で送信します。
- 視聴に耐える画質を確保できないほど小さい目標は、スライドショーを返す代わりに `TARGET_SIZE_EXCEEDED` で拒否されます。再生時間を検出できない動画は `MEDIA_UNDECODABLE` で失敗します。
