---
description: "Real-ESRGANで動画を2倍または4倍に拡大します。フレームごとに処理し、元の音声を保持します。"
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: 3f15dea7c932
i18n_hash_version: 2
---

# 動画アップスケール {#upscale-video}

動画を元の2倍または4倍に拡大します。各フレームは、[画像アップスケール](/ja/tools/image/upscale)ツールと同じ Real-ESRGAN モデルで処理され、動画は元のフレームレートで再構築され、元の音声がそのままコピーされます。GPU が必要です。

## 要件 {#requirements}

- 設定 > AI 機能からインストールする「Upscale & Enhance」AI 機能。
- AI サイドカーから使える NVIDIA GPU。CPU のみのサーバーでは、クリップごとに何時間もかかるジョブを始めるのではなく、ツールが起動を拒否します（HTTP 400）。Web ページではアップロードの前にその旨が表示されます。「画像アップスケール」ツールは CPU でも動作します。
- 動画のアップスケールは常にサーバー自身のサイドカーで実行され、[リモート AI ワーカー](/ja/guide/configuration)では実行されません。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

動画ファイルと JSON の `settings` フィールドを含む multipart フォームデータを受け取ります。

## Parameters {#parameters}

| パラメータ | 型 | 必須 | デフォルト | 説明 |
|-----------|------|----------|---------|-------------|
| scale | number | No | `2` | アップスケール倍率。`2` または `4` |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Limits {#limits}

すべての上限は環境変数で、`0` にするとその上限は無効になります。

| 変数 | デフォルト | 制限対象 |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | クリップの長さ（秒） |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | デコード後の総フレーム数 |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | 出力フレームごとの幅×高さ（約 4K） |

上限を超えるクリップは、ジョブが始まる前に 400 を返します。ジョブの実行中、フレームは PNG ファイルとしてディスクに置かれるため、一時ディレクトリの空きディスク容量を考えたうえで上限を引き上げてください。`MAX_VIDEO_DURATION_S` とジョブのタイムアウトも引き続き適用されます。

## Notes {#notes}

- 出力は元のコンテナとフレームレートを維持します。すべての音声ストリームは再エンコードせずにコピーされるため、同期はずれません。字幕ストリームとデータストリームは引き継がれません。
- 出力は 8 ビットの H.264（またはコンテナ標準のコーデック）です。HDR や 10 ビットのソースは 8 ビットの SDR になります。
- 進捗はフレームごとに報告されます。モデルはクリップごとに 1 回読み込まれ、ウォーム状態のサイドカーは次のクリップのために読み込んだままにします。
- 読み取れるフレームレートがないソースは 400 を返します。
