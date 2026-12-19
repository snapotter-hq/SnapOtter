---
description: "MP3、WAV、OGG、FLAC、M4A 形式の間で、または目標のファイルサイズへ音声を変換します。"
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: 85d1d71bb6bf
i18n_hash_version: 2
---

# 音声を変換 {#convert-audio}

MP3、WAV、OGG、FLAC、M4A などの一般的な形式の間で、出力ビットレートとサンプルレートを設定して音声ファイルを変換します。または、アップロード上限に収まるよう目標のファイルサイズに圧縮します。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

音声ファイルと JSON の `settings` フィールドを含むマルチパートフォームデータを受け付けます。

## パラメータ {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| format | string | No | `"mp3"` | 出力形式: `mp3`、`wav`、`ogg`、`flac`、`m4a` |
| mode | string | No | `"bitrate"` | 変換モード: `bitrate` または `targetSize` |
| bitrateKbps | integer | No | `192` | 出力ビットレート（kbps、32〜320）。モードが `bitrate` のときに使用 |
| targetSizeKb | number | No | - | 目標ファイルサイズ（KB、1 KB = 1000 バイト）。モードが `targetSize` のときに必須。`mp3` と `m4a` のみがこれを満たせます |
| sampleRate | integer | No | 元のレート | 出力サンプルレート（Hz）: `8000`、`16000`、`22050`、`32000`、`44100`、`48000`、または `96000`。96000 は mp3 以外の形式で利用できます。mp3 は最大 48000 です。省略すると元のレートが維持されます |

## リクエスト例 {#example-request}

192 kbps の MP3 に変換:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

5 MB の目標に圧縮:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## レスポンス例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## 注意事項 {#notes}

- サポートされる入力形式には MP3、WAV、OGG、FLAC、AAC、M4A、WMA、AIFF、OPUS が含まれます。
- ビットレートは非可逆形式（MP3、OGG、M4A）にのみ適用されます。WAV や FLAC などの可逆形式ではこの設定は無視されます。
- MP3 出力でサポートされるサンプルレートは最大 48000 Hz です。96000 Hz のオプションは WAV、OGG、FLAC、M4A にのみ適用されます。
- MP3 のビットレートはサンプルレートによって上限が設けられます。8000 Hz では最大 64 kbps、16000 Hz または 22050 Hz では最大 160 kbps です。上限を超えるリクエストは、暗黙的に引き下げられるのではなく拒否されます。
- 出力ファイル名は元の名前を保持し、新しい拡張子が付きます。
- `targetSize` モードでは、目標と検出した音声の再生時間から固定ビットレートを算出し、出力が目標以下に収まるようにします。ジョブ結果には `targetKb`、`targetMet: true`、選択された `bitrateKbps` が追加されます。
- ターゲットモードには `mp3` または `m4a` の出力が必要です。これらはサイズがビットレートに従う固定ビットレートエンコーダーです。`wav`、`flac`、`ogg` は `AUDIO_TARGET_FORMAT_UNSUPPORTED` で拒否されます。
- ターゲットモードは 32 kbps を下回りません。この下限でクリップに対して小さすぎる目標は `AUDIO_TARGET_UNREACHABLE` で拒否され、メッセージに音声が到達できる最小サイズが示されます。再生時間を検出できない場合、リクエストは `AUDIO_DURATION_UNKNOWN` で失敗します。
- MP3 のターゲットモードでは、出力サンプルレートが低い場合に算出されたビットレートが形式の上限まで下げられます（8000 Hz で 64 kbps、16000 または 22050 Hz で 160 kbps）。その場合ファイルは小さくなるだけです。
