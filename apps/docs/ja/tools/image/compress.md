---
description: "品質レベル、または目標ファイルサイズによって画像のファイルサイズを削減します。"
i18n_source_hash: 78419f49d52c
i18n_provenance: human
i18n_output_hash: 1b908d635e48
i18n_hash_version: 2
---

# 画像圧縮 {#compress}

品質レベルまたはキロバイト単位の目標ファイルサイズを指定して画像のファイルサイズを削減します。目標サイズに正確に合わせるため、反復的な二分探索を使用します。

目標サイズはアップロードフォームと同様に 1 KB を 1000 バイトとして数えるため、20 KB の目標で 20,000 バイトを超えるファイルが返ることはありません。品質設定のある形式では、ツールはまず品質を下げ、その後画像を段階的に縮小して最終的な幅と高さを `resizedTo` で返します。アニメーション PNG (APNG) には品質設定がないため、目標サイズモードではまずフレーム数を減らし（間引いたフレームの遅延時間を残したフレームに統合して総再生時間を維持）、そのあとで初めてフレームを縮小します。GIF も品質設定がないため直接縮小されます。最小の段階でも目標に届かない場合、リクエストはその旨を示すメッセージとともに失敗します。

最小サイズモードは逆の働きをします。アップロードフォームによっては、小さすぎるファイルを拒否します。`mode` を `minSize` に、`minSizeKb` を下限に設定すると、ツールは下限をすでに満たすファイルはそのまま保持し、次に品質を上げ、次に寸法の制限内でアップスケールし、最後に JPEG にコメントセグメントを付加して埋めます。レスポンスは、入力がすでに十分な大きさだった場合は `minSizeAlreadyAbove`、アップスケールした場合は `minSizeUpscaledTo`、埋めた場合は `minSizePadded` を報告します。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/image/compress`

画像ファイルとJSONの `settings` フィールドを含むmultipartフォームデータを受け付けます。

## パラメータ {#parameters}

| パラメータ | 型 | 必須 | デフォルト | 説明 |
|-----------|------|----------|---------|-------------|
| mode | string | いいえ | `"quality"` | 圧縮モード: `quality`、`targetSize`、または `minSize` |
| quality | number | いいえ | `80` | 品質レベル（1〜100）。モードが `quality` のときに使用されます。 |
| targetSizeKb | number | いいえ | - | 目標ファイルサイズ（キロバイト）。モードが `targetSize` のときに使用されます。 |
| minSizeKb | number | いいえ | - | 下限ファイルサイズ（KB、1 KB = 1000 バイト）。モードが `minSize` のときは必須です。 |

## リクエスト例 {#example-request}

品質60に圧縮:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

目標サイズ200 KBに圧縮:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## レスポンス例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## 補足 {#notes}

- `quality` モードでは、値が低いほどファイルが小さくなり、圧縮アーティファクトが多くなります。ウェブ用途では80が良いデフォルトです。
- `targetSize` モードでは、エンジンが目標を超えない範囲でできるだけ近づけるよう反復圧縮を行います。品質設定を持たないアニメーション PNG (APNG) では、総再生時間を変えずにフレーム数を減らしてから（間引いた遅延を残ったフレームに統合）、それでも収まらない場合にのみフレームを縮小します。`resizedTo` が返されるのは寸法を縮小した場合のみです。
- `minSize` モードでは、ツールはファイルを少なくとも `minSizeKb` まで大きくします。すでに下限以上のファイルは変更されずに返されます。どの設定でも下限に届かない場合、リクエストは `MIN_SIZE_UNREACHABLE` で失敗します。
- 出力形式は入力形式に一致します。圧縮は各形式のネイティブなエンコード（例: JPEGファイルにはJPEG品質、WebPファイルにはWebP品質）に適用されます。
- デフォルトの品質（80）で問題ない場合は、`quality` パラメータを完全に省略できます。
