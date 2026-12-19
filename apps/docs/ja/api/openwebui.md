---
description: "OpenWebUI やその他の OpenAPI ツールサーバーを SnapOtter に接続し、チャットクライアントからどのエンドポイントが使えるかを確認します。"
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: ecb38ce02a88
i18n_hash_version: 2
---

# OpenWebUI と OpenAPI ツールサーバー {#openwebui-and-openapi-tool-servers}

SnapOtter は完全な OpenAPI 3.1 ドキュメントを 2 つの公開 URL で配信します。

| 形式 | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

どちらも同じ API を記述しています。OpenWebUI とほとんどの OpenAPI ツールサーバーは JSON 形式を取得します。

## OpenWebUI を接続する {#connect-openwebui}

1. SnapOtter で設定を開き、API キーで API キーを作成します。キーは `si_` で始まり、一度だけ表示されます。
2. OpenWebUI で設定 > 連携 (管理者セクション)、次にツールを開きます。Connectors（または External Tool Servers）の横のプラスをクリックし、OpenAPI コネクタを追加します。
3. ベース URL を `http://<snapotter-host>:1349` に設定します。詳細セクションで openapi.json の URL またはパスを /api/v1/openapi.json に設定します。
4. 認証を Bearer に設定し、`si_...` キーを貼り付けます。
5. 保存し、接続を確認し、ツールを有効にしてチャットを開始します。

SnapOtter が `/snapotter` のような `BASE_PATH` の下で動作する場合は、ベース URL にプレフィックスを含め (`http://host/snapotter`)、openapi.json のパスを /api/v1/openapi.json のままにします。スペックの `servers` エントリは `BASE_PATH` に従うため、ツールサーバーからのリクエストはプレフィックスの下に留まります。

OpenWebUI と SnapOtter が別々のコンテナで動作する場合、`localhost` は OpenWebUI コンテナを指します。両方のコンテナが解決できるホスト名（Compose のサービス名 (`http://snapotter:1349`) や LAN アドレスなど）を使用してください。API がホストのブラウザからは到達できて OpenWebUI からは到達できない場合、通常はこれが原因です。

## チャットクライアントから使えるもの {#what-works-from-a-chat-client}

読み取り専用および JSON 入力のルートは OpenAPI 経由で動作し、API キーが呼び出せる管理・メタデータのエンドポイントも同様です。例として `GET /api/v1/config/auth`、`GET /api/v1/features`、`GET /api/v1/tools/popular`、`GET /api/v1/meme-templates/list` があります。キーのユーザーとロールによって、どれが成功するかが決まります。

## 生の OpenAPI では使えないもの {#what-does-not-work-over-raw-openapi}

ほぼすべてのツールルートはバイナリの `file` パーツを含む `multipart/form-data` を受け取ります。汎用の OpenAPI ツールランナーはモデルの返答から JSON 引数を組み立て、バイナリのファイルアップロードを生成できないため、「resize this image」のようなプロンプトには送るものがありません。ファイルを必要とするバッチやパイプラインのステップも同じ制限に当たり、長時間実行するツールは後で完了するジョブとともに `202 Accepted` を返します。非同期の契約については [Progress Tracking](/ja/api/rest#progress-tracking) を参照してください。

先にファイルをライブラリへアップロードしても、制限自体は解消されません。`fileId` フォームフィールドはツール呼び出し用に既存のライブラリ項目を選びますが、ツールルートは依然としてファイルパーツを含む multipart リクエストを要求します。

ファイルのワークフローには、代わりに次のいずれかを使用してください。

- **自前の MCP サーバー。** ローカルパス、ライブラリの `fileId`、または URL を受け取り、アップロード、非同期の待機、ダウンロードを内部で処理します。[#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710) で要望されています。
- **自前のツールまたはスクリプト。** API キーを付けて multipart リクエストを送り、ジョブ完了後に `downloadUrl` を取得します。[REST API Reference](/ja/api/rest#using-tools) にリクエストの形があります。

## トラブルシューティング {#troubleshooting}

- すべての呼び出しで `401` が返る場合、キーがない、期限切れ、またはそのルートの権限がないことを意味します。
- スペック URL で `404` が返る場合、通常はホストかポートが間違っているか、`BASE_PATH` のプレフィックスが欠けています。
- 取得に成功した後にツール一覧が空の場合、通常はツールサーバーが API ホストに到達できていないのであり、スペックが不完全なわけではありません。スペックはすべてのルートを列挙しています。

`/api/docs` のインタラクティブなリファレンスも同じソースドキュメントを使うため、そこにないものは配信されるスペックにもありません。
