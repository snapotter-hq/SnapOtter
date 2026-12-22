---
description: "AI を使用して、被写体をシャープに保ちながら背景をぼかします。"
i18n_source_hash: b48c76c97662
i18n_provenance: human
i18n_output_hash: 2a99717681af
i18n_hash_version: 2
---

# 背景ぼかし {#blur-background}

被写体をシャープに保ちながら画像の背景をぼかします。AI モデルが被写体を切り出し、元の背景にぼかしを適用して、シャープな被写体を上に合成します。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/image/blur-background`

画像ファイルと JSON の `settings` フィールドを含むマルチパートフォームデータを受け付けます。

## パラメーター {#parameters}

| パラメータ | 型 | 必須 | デフォルト | 説明 |
|-----------|------|----------|---------|-------------|
| intensity | integer | いいえ | `50` | ぼかしの強度 (1 ～ 100) |
| feather | integer | いいえ | `0` | エッジのぼかし半径 (0 ～ 20) |
| format | string | いいえ | `"png"` | 出力形式: `png` または `webp` |

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/blur-background \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"intensity": 75, "feather": 3}'
```

## レスポンス例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

進捗は `GET /api/v1/jobs/{jobId}/progress` の SSE で追跡できます。ジョブが完了すると、SSE ストリームがダウンロード URL 付きの `completed` イベントを発行します。

## 注意事項 {#notes}

- これは `202 Accepted` を返し、非同期で処理する AI 対応ツールです。SSE エンドポイントに接続して進捗の更新と最終結果を受け取ってください。
- **background-removal** 機能バンドルのインストールが必要です。バンドルが利用できない場合は `409` を返します。
- 強度の値が高いほど、より強いぼかし効果が得られます。80 を超える値は、ボケのような際立った分離を作り出します。
- HEIC、RAW、PSD、SVG の入力は処理前に自動的にデコードされます。
