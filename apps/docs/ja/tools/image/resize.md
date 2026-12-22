---
description: "ピクセル、パーセンテージ、選択した DPI での物理サイズ、またはフィットモードで画像をリサイズします。"
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: 0a8739af7af1
i18n_hash_version: 2
---

# 画像リサイズ {#resize}

正確なピクセル寸法、選択した DPI でのセンチメートル・ミリメートル・インチ単位の物理サイズ、パーセンテージによる拡大縮小率、または画像をターゲット寸法にどう適応させるかを制御するフィットモードを指定して、画像をリサイズします。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/image/resize`

画像ファイルと JSON の `settings` フィールドを含むマルチパートフォームデータを受け付けます。

## パラメーター {#parameters}

| パラメーター | 型 | 必須 | デフォルト | 説明 |
|-----------|------|----------|---------|-------------|
| width | number | いいえ | - | `unit` が `px` の場合はピクセル単位のターゲット幅（最大 16383）、それ以外は選択した単位の物理サイズ |
| height | number | いいえ | - | `unit` が `px` の場合はピクセル単位のターゲット高さ（最大 16383）、それ以外は選択した単位の物理サイズ |
| unit | string | いいえ | `"px"` | `width` と `height` の単位: `px`、`cm`、`mm`、`in`。物理単位は `dpi` でピクセルに変換され、`percentage` や `preset` とは組み合わせられません |
| dpi | integer | いいえ | `300` | 物理単位の変換に使用され、出力に書き込まれる印刷解像度（1〜2400） |
| fit | string | いいえ | `"contain"` | 画像を寸法にどう合わせるか: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | いいえ | `false` | 画像がターゲットより小さい場合に拡大を防ぐ |
| percentage | number | いいえ | - | パーセンテージでスケールする（例: 半分のサイズなら 50） |
| preset | string | いいえ | - | 下記の一覧にあるソーシャルメディアのキャンバス ID。幅と高さを設定し、`fit` のデフォルトを `cover` にします。 |
| background | string | いいえ | - | `fit: "contain"` の余白に使う 6 桁の 16 進カラー（例: `"#ffffff"`）。指定しない場合、アルファ対応形式は透明のままで、JPEG は黒で埋められます。 |

`width`、`height`、`percentage`、`preset` のうち少なくとも 1 つを指定する必要があります。プリセットがサイズを決めるため、`width`、`height`、`percentage` と同時には送信できません。

### フィットモード {#fit-modes}

- **contain** - アスペクト比を保持したまま寸法内に収まるようリサイズ（余白が残る場合あり）
- **cover** - アスペクト比を保持したまま寸法を覆うようにリサイズ（切り抜かれる場合あり）
- **fill** - 寸法に正確に一致するよう引き伸ばす（アスペクト比を無視）
- **inside** - `contain` と同様だが、縮小のみで拡大はしない
- **outside** - `cover` と同様だが、縮小のみで拡大はしない

### ソーシャルメディアプリセット {#social-media-presets}

`preset` はプラットフォームのキャンバスを名前で指定し、その正確な幅と高さを提供するため、ピクセル数を自分で計算する必要がありません。プリセットだけを指定すると、トリミングでキャンバスを埋めます（`fit: "cover"`）。代わりにレターボックスにするには `fit: "contain"` を指定し、`background` でパディングの色を選びます。API は不明なプリセット ID を拒否します。

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

### 物理サイズ {#physical-sizes}

`unit` を `cm`、`mm`、`in` に設定すると、`width` と `height` をピクセルグリッドではなく印刷サイズとして指定できます。各辺は `dpi` で `Math.round` によりピクセルに変換されるため、300 DPI の 3.5 cm は 413 px になります。一方の寸法を指定すると、もう一方はピクセルモードと同様に元画像のアスペクト比に従います。

物理モードでは、16383 ピクセルの辺の上限と合計ピクセル上限を、送信した数値ではなく変換後のサイズに適用します。DPI を出力の密度タグに書き込むため、ファイルは指定したサイズで印刷されます。`dpi` のデフォルトは 300 で、1〜2400 の整数を受け付けます。

物理サイズは `percentage` や `preset` と組み合わせられません。また、アニメーション APNG、複数ページの TIFF、密度タグを保存できない出力形式（WebP、GIF、AVIF、JXL）では拒否されます。先にファイルを PNG、JPEG、TIFF に変換するか、ピクセルでリサイズしてください。

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

パーセンテージでリサイズ:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

印刷サイズにリサイズ:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## レスポンス例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## 注意事項 {#notes}

- どちらの軸も最大寸法は 16383 ピクセルです（Sharp/libvips の制限）。
- 出力フォーマットは入力フォーマットに一致します。HEIC、RAW、PSD、SVG の入力は処理前に自動的にデコードされます。
- リサイズ前に EXIF の向きが自動適用されます。
- `withoutEnlargement` フラグは、一部の画像がすでにターゲットより小さい可能性があるバッチ処理で便利です。
