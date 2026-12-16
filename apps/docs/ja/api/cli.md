---
description: "セルフホストの SnapOtter サーバー向けコマンドラインクライアント。インストール、設定、コマンド、JSON モード、終了コード。"
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 5b042402dfb7
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

セルフホストの SnapOtter サーバー向けコマンドラインクライアントです。ファイルをツールにアップロードし、ジョブを追跡して（同期の `200` またはキュー投入の `202`）、結果を保存します。そのため、スクリプトや CI ジョブで curl を使って multipart リクエストを組み立てる必要はありません。

この CLI は公開 API の上に乗る薄いクライアントです。画像、メディア、ドキュメントのエンジンは含みません。

## インストール {#install}

このパッケージは npm に公開されていません。チェックアウトから実行するか、ビルド後にリンクしてください。

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

Node 22.22 以降が必要です。

## 設定 {#configure}

SnapOtter の Settings > API Keys で API キーを作成します。`POST /api/auth/login` で取得したセッショントークンも使えます。

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

ファイルは `0600` のパーミッションで `~/.config/snapotter/config.json` に書き込まれます。Windows では `XDG_CONFIG_HOME` または `%USERPROFILE%\.config` に従います。場所は `--config` または `SNAPOTTER_CONFIG` で変更できます。

フラグは環境変数より優先され、環境変数はファイルより優先されます。

| 設定 | フラグ | 環境変数 |
|---|---|---|
| サーバー URL | `--url` | `SNAPOTTER_URL` |
| API キー | `--api-key` | `SNAPOTTER_API_KEY` |

CI での実行では設定ファイルをまったく使わずに済みます。

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## 使い方 {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

ツール ID をそのままコマンドとして使うこともできるため、`snapotter resize photo.jpg` は `snapotter run resize photo.jpg` と同じです。

設定は 1 つの JSON オブジェクトで、インラインまたは `@file` として渡します。`snapotter tools` はこのビルドが認識している ID を一覧表示します。CLI がサーバーより古い場合は、`--path image/new-tool` で生のパスを渡してください。

`-o` を指定しない場合、結果はサーバーが選んだファイル名でカレントディレクトリに保存されます。`--force` を渡さない限り、既存のファイルは上書きされません。

進行状況は stderr に出力されます。成功時、stdout には保存されたファイルの絶対パスだけが出力されるため、`out=$(snapotter resize photo.jpg -s '{"width":100}')` が使えます。

### パイプライン {#pipelines}

API のパイプラインエンドポイントは同じアップロードを受け付けるため、`run` で操作できます。

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### キューに入ったジョブ {#queued-jobs}

時間のかかるツールや、同期応答の時間枠を過ぎたツールは `202` を返します。CLI はジョブが完了するまで `GET /api/v1/jobs/:jobId` をポーリングします。この待機の上限は `--timeout`（既定 300 秒）、各 HTTP リクエストの上限は `--request-timeout`（既定 120 秒）で指定します。

待機がタイムアウトしても、ジョブはまだ実行中の可能性があります。エラーにはジョブ ID が含まれます。

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### JSON モード {#json-mode}

`--json` は stdout に 1 つのオブジェクトを出力し、進行状況の表示を抑制します。エラーも終了コードを含む JSON として返されます。

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

成功時の形式：

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

エラー時の形式：

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## 終了コード {#exit-codes}

| コード | 意味 |
|---|---|
| 0 | 成功 |
| 1 | 予期しないエラー |
| 2 | 使用方法のエラー（不正なフラグ、ファイルがない、不明なツール） |
| 3 | 設定エラー（URL または API キーがない） |
| 4 | 認証に失敗 |
| 5 | サーバーまたはネットワークのエラー |
| 6 | ジョブが失敗した、またはキャンセルされた |
| 7 | ジョブの追跡中にタイムアウト |

## 制限事項 {#limits}

- ツールが複数を受け付けない限り、1 回の呼び出しにつき 1 ファイルです。ツール ID の後にすべてのファイルを渡すと、CLI はそれぞれを別々の `file` パートとして送信します。
- バッチ（`/batch`）とファイルライブラリの操作にはまだ対応していません。
- アップロード前にファイル全体がメモリに読み込まれるため、非常に大きな動画は当面 `curl` で送信することをおすすめします。
