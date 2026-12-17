---
description: "Demucs で曲をボーカル、ドラム、ベース、その他のステムに分離し、ZIP 内の個別ファイルとして出力します。"
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: 43c024d5ffc4
i18n_hash_version: 2
---

# ステム分離 {#stem-separation}

曲を、リミックスやサンプリング、歌ってみた用に使えるステムに分離します。2 ステムモードではボーカルとそれ以外（アカペラとインストゥルメンタル）が得られます。4 ステムモードではドラム、ベース、other、ボーカルが得られます。分離は Demucs を使ってお使いのサーバー上で実行されるため、トラックがネットワーク外に出ることはありません。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

1 つの音声ファイルと、任意の JSON 文字列 `settings` を含む multipart フォームデータを受け付けます。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"two-stem"` | `two-stem` は `vocals` と `accompaniment` を返します。`four-stem` は `drums`、`bass`、`other`、`vocals` を返します。 |
| model | string | No | `"htdemucs"` | `htdemucs` は標準モデルです。`htdemucs_ft` は 4 つのファインチューニング済みモデルを実行し、約 4 倍の時間がかかりますが、分離がわずかにきれいになります。 |
| outputFormat | string | No | `"mp3"` | すべてのステムの形式: `mp3`（320 kbps）、`wav`（16 ビット）、または `flac`（16 ビット）。 |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Example Response {#example-response}

これは非同期ツールです。API はただちに `202 Accepted` を返します:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

進捗は `GET /api/v1/jobs/{jobId}/progress` の SSE で確認できます。ジョブが完了すると、SSE ストリームが `downloadUrl` を含む最終結果を配信します。ダウンロードは `<file>_stems.zip` という名前の ZIP で、`song_vocals.wav` や `song_drums.wav` のようにステームごとに 1 ファイルが入っています。ジョブの結果では、ステム名が `resultPayload.stems` に一覧されます。

## Notes {#notes}

- **stem-separation** 機能バンドルのインストールが必要です。バンドルが利用できない場合は、コード `FEATURE_NOT_INSTALLED` とともに `409` を返し、不足している `feature`、`featureName`、`estimatedSize` も返します。バンドルは約 2〜3 GB で、両方のモデルの重みを含むため、リクエスト時には何もダウンロードされません。
- CPU での分離は遅く、曲の長さの数倍かかります。`htdemucs_ft` ではその約 4 倍です。NVIDIA GPU を使うと大幅に速くなります。
- サーバーがデコードできる入力であれば、どれでも使えます。分離処理自体は 44.1 kHz のステレオで実行されるため、モノラルの入力ではステムごとに同一の 2 チャンネルになります。その後、各ステムは入力のサンプルレートに戻されます（MP3 のステムは最大 48 kHz）。
- `STEM_MAX_DURATION_S`（デフォルトは 20 分）より長いトラックは `400` で拒否されます。モデルがトラック全体をメモリ上に何倍も保持するためです。この値を上げる、または 0 にして無制限にするのは、コンテナに十分なメモリがある場合に限ってください。
- ステムには、ほかの楽器のかすかな音が残ることがあります。これはモデルの仕組みによるもので、ファイルの不具合ではありません。
- ステム分離は常にローカルの AI サイドカーで実行され、リモートの AI ワーカーにはオフロードされません。
