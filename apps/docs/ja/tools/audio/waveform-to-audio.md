---
description: "波形画像から音声エンベロープを再構築します。"
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: 160a87abdfa4
i18n_hash_version: 2
---

# 波形から音声 {#waveform-to-audio}

波形画像を音に戻します。結果は画像の振幅エンベロープに従い、元の録音ではありません。波形画像は時間ごとの音量を保ち、元の位相と周波数成分を失います。そのためこのツールは、そのエンベロープで形作った新しいトーンまたはノイズを書き出します。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

画像ファイルと JSON の `settings` フィールドを含む multipart フォームデータを受け取ります。

## パラメータ {#parameters}

| パラメータ | 型 | 必須 | 既定値 | 説明 |
|-----------|------|----------|---------|-------------|
| duration | number | いいえ | `5` | 出力の長さ（秒、0.5〜120） |
| carrier | string | いいえ | `"tone"` | `tone` または `noise`。エンベロープが形作る信号 |
| frequency | number | いいえ | `220` | トーン周波数（Hz、40〜12000）。ノイズでは無視 |
| gainDb | number | いいえ | `0` | ゲイン（dB、-30〜24） |
| channelMode | string | いいえ | `"mono"` | `mono` は波形1つを読みます。`stereo` は上下に並んだ波形2つを読み、上を左、下を右にします |

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## レスポンス例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## メモ {#notes}

- 最もインクの多い行をベースラインとみなし、画像の列ごとに振幅を1つ取り、その列を出力の長さに広げます。
- 背景は単色が最適です。背景色は画像の四隅から取ります。読み取れる波形がない画像は、無音ファイルではなく 400 を返します。
- 出力は常に 44.1 kHz の 16 ビット PCM WAV です。モノは1チャンネル、ステレオは上下に並んだ波形2つを想定します。
- これは画像の可聴化であり、復元ではありません。元の音が必要なときは元の音声ファイルを使ってください。
