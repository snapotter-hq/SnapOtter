---
description: "単色のバー、ぼかしの塗りつぶし、またはクロップで動画をソーシャルのアスペクト比に合わせます。"
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: a04788cf479f
i18n_hash_version: 2
---

# Aspect Pad {#aspect-pad}

動画を目標のアスペクト比に合わせます。単色のバーを追加する、余白を動画のぼかしコピーで埋める、フレームを目標の形状にクロップする、のいずれかを選べます。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

動画ファイルと JSON の `settings` フィールドを含む multipart フォームデータを受け付けます。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| target | string | No | `"9:16"` | 目標のアスペクト比: `16:9`、`9:16`、`1:1`、`4:5`、`4:3`、`3:4`、または `custom` |
| ratioW | integer | No | `1` | カスタム比率の幅（1〜100）。`target` が `custom` のときに使用します |
| ratioH | integer | No | `1` | カスタム比率の高さ（1〜100）。`target` が `custom` のときに使用します |
| fill | string | No | `"pad"` | 目標比率に合わせる方法: `pad`、`blur`、または `crop` |
| color | string | No | `"#000000"` | `fill` が `pad` のときのバーの Hex カラー（例: 黒は `"#000000"`） |
| blur | number | No | `20` | `fill` が `blur` のときの背景のガウスぼかしシグマ（2〜50） |

## プリセットと塗りつぶしモード {#presets-and-fill-modes}

4 つのプリセットが一般的なソーシャル形式をカバーします。出力は元の解像度を保つため、固定のピクセルサイズでレンダリングするのではなく、動画の周囲でキャンバスが広がります（またはクロップされます）。

| プリセット | 一般的な用途 |
|--------|-------------|
| `9:16` | Reels、TikTok、Shorts、ストーリーズ |
| `4:5` | Instagram のフィード投稿 |
| `1:1` | 正方形のフィード投稿 |
| `16:9` | YouTube などの横長動画 |

その他の形状には、`target` を `custom` に設定し、`ratioW` と `ratioH` を 1〜100 の整数で指定します。たとえば `ratioW: 21` と `ratioH: 9` で 21:9 のウルトラワイドになります。

`fill` 設定は、動画と目標比率の間のスペースをどう扱うかを決めます:

| モード | 結果 |
|------|--------|
| `pad` | フレームを元のサイズのままにして、周囲に `color` の単色バーを追加します。 |
| `blur` | フレームを元のサイズのまま、ぼかして拡大した動画コピーの上に重ねます。`blur` でぼかしの強さを 2〜50 の範囲で設定します。 |
| `crop` | 動画を拡大して目標の形状を覆い、はみ出た部分をクロップします。キャンバスは元の動画内に収まる最大の目標比率なので、クロップで動画が拡大されることはありません。 |

たとえば、横長のクリップを Instagram のフィード投稿用にクロップするには:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Notes {#notes}

- 元の動画がすでに目標比率と一致している場合、追加するバーはなく、出力は元のサイズを保ちます。
- 縦型・ポートレートのソーシャルメディア形式（TikTok、Reels、Shorts）には `9:16` を、Instagram のフィード投稿には `4:5` を使用してください。1:1 より縦のスペースが広く、Reel 全体の高さまでは必要ない場合に適しています。
- 音声トラックは再エンコードせずにコピーされ、出力は入力のコンテナを保ちます。
- 単色ではなくぼかしの塗りつぶしにする場合は、`fill` を `blur` に設定します。
