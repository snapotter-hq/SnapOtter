---
description: "すべての SnapOtter 環境変数とデフォルト値。認証、ストレージ、AI モデル、分析などを設定します。"
i18n_source_hash: 512c56d91e2d
i18n_provenance: human
i18n_output_hash: 8feffc2c73d5
i18n_hash_version: 2
---

# 設定 {#configuration}

すべての設定は環境変数を通じて行います。各変数には妥当なデフォルト値があるため、SnapOtter は何も設定しなくてもそのまま動作します。

## 環境変数 {#environment-variables}

### サーバー {#server}

| 変数 | デフォルト | 説明 |
|---|---|---|
| `PORT` | `1349` | サーバーがリッスンするポート。 |
| `HOST` | `0.0.0.0` | サーバーが待ち受ける IP アドレスです。ブリッジネットワーク（`docker run` と Compose のデフォルト）では `0.0.0.0`（または `::`）のままにしてください。そうしないと公開ポートが機能しなくなります。ネイティブインストールやホストネットワーク上のコンテナでは、`127.0.0.1` にすると API がネットワークに公開されません。リモートアクセスには前段にリバースプロキシを置いてください。[組み込みモード](#embedded-mode)は `0.0.0.0`、`::` または `127.0.0.1` でのみ動作します。起動チェックが `127.0.0.1` を呼び出すためです。それ以外のアドレス（`::1` を含む）では、コンテナは起動済みと見なされず、後でクラッシュするとサーバーを再起動する代わりにコンテナが停止します。IP アドレスではない値（`localhost` を含む）を指定すると、起動時にサーバーが停止します。 |
| `BASE_PATH` | (空) | 公開デプロイ用のパス（例: `/snapotter`）。空または `/` の場合、ドメインのルートで配信されます。実行時に適用されるため、イメージの再ビルドは不要です。 |
| `RATE_LIMIT_PER_MIN` | `1000` | IP ごとの 1 分あたりの最大リクエスト数。レート制限を無効にするには 0 に設定します。 |
| `API_KEYS_RATE_LIMIT_PER_MIN` | `30` | API キー管理エンドポイント（一覧、作成、失効）への IP ごとの 1 分あたりの最大リクエスト数。ツール呼び出しに使用中のキーは影響を受けません。制限なしにするには `0` に設定します。 |
| `BATCH_RATE_LIMIT_PER_MIN` | `20` | `/api/v1/tools/{section}/{toolId}/batch` への IP ごとの 1 分あたりの最大バッチリクエスト数。バッチは多数のファイルを運ぶため、独自の上限があります。制限なしにするには `0` に設定します。 |
| `CORS_ORIGIN` | (空) | CORS で許可するオリジンのカンマ区切りリスト。空の場合は同一オリジンのみ。 |
| `LOG_LEVEL` | `info` | ログの詳細度。`fatal`、`error`、`warn`、`info`、`debug`、`trace` のいずれか。 |
| `TRUST_PROXY` | `loopback,linklocal,uniquelocal` | `X-Forwarded-For` でクライアント IP を設定できるピアを指定します。デフォルトはプライベートネットワークのピアだけを信じるため、Docker ネットワークや LAN 上のリバースプロキシは信頼され、公開クライアントが偽装したヘッダーは信頼されません。公開アドレスで自分が管理するプロキシを前段に置いている場合にのみ `true` に設定してください。 |
| `SNAPOTTER_ANALYTICS_DEFAULT` | `on` | `off` を設定すると、新しいインスタンスを「Anonymous Product Analytics」をオフにした状態で開始し、最初の起動から何も送信しません。この変数は、まだ誰もこの設定を選んでいない間だけ設定値を埋めます。管理者またはこの変数によって設定が一度保存されると、変数を変更しても何も起きません。管理者は引き続き Settings > System > Privacy で分析をオンにできます。 |

### 認証 {#authentication}

以下のブール値は `true` と `false` のみを受け付けますが、`AUTH_ENABLED` だけは `optional`, `sso` も受け付けます。`1`、`yes`、`on` などそれ以外の値は検証に失敗し、サーバーはリッスンを開始する前に終了します。

| 変数 | デフォルト | 説明 |
|---|---|---|
| `AUTH_ENABLED` | `true` | ログインを必須にします。アカウントをまったく持たずに実行するには `false` に設定します。その場合、訪問者は設定された匿名ロール（既定は admin）で実行されるため、既定値は信頼できるネットワークに限定してください。アプリをログインなしで開いたままにし、上部バーのログイン項目から管理者がサインインとサインアウトをできるようにするには `optional` に設定します。匿名の訪問者がインスタンス設定を変更できないよう、制限付きの `ANONYMOUS_ROLE`（例: user）と組み合わせてください。  `sso` に設定すると、ローカルパスワードログインを無効にし、ログインページを設定済みの OIDC または SAML プロバイダーへ直接送ります。`OIDC_ENABLED` または `SAML_ENABLED` が true である必要があり、プロバイダーが壊れた場合に戻る唯一の方法は下の期間限定の緊急アクセス変数です。 |
| `SSO_BREAK_GLASS_UNTIL` | (空) | `AUTH_ENABLED=sso` の復旧ウィンドウです。タイムゾーン付きの将来の ISO 8601 タイムスタンプ（例: `2026-12-31T18:00:00Z`）を設定すると、その時刻まで管理者アカウントが `/login?local=1` でローカルパスワードを使ってサインインできます。管理者以外のアカウントはブロックされたままです。ウィンドウは自動的に期限切れになり、変更には再起動が必要で、起動時と使用のたびに警告を記録するため、黙った恒久的な回避策にはなりません。プロバイダーが動作したら空にしてください。 |
| `ANONYMOUS_ROLE` | `admin` | 認証が無効な間、合成の匿名ユーザーに与えるロールです。既定の `admin` は従来どおりすべてのリクエストに完全なアクセスを与えます。`user` のような制限付きロールはツールを実行できますが、インスタンス設定の変更やユーザー管理はできません。ログインなしのインスタンスは 1 つの共有ユーザーなので、共有ファイルライブラリ、保存済みパイプライン、スケジュール、API キー、ジョブ履歴、ジョブのキャンセルは提供されません。設定は 1 つの共有行のままです。保存済みパイプライン、スケジュール、API キー、ジョブ履歴、ジョブのキャンセルが必要な場合は認証を有効にしてください。ロールは存在し、`tools:use` と `files:own` を保持している必要があります。そうでないと訪問者は何も実行できません。 |
| `DEFAULT_USERNAME` | `admin` | 初期 admin アカウントのユーザー名。初回起動時のみ使用されます。 |
| `DEFAULT_PASSWORD` | `admin` | 初期 admin アカウントのパスワード。初回ログイン後に変更してください。 |
| `MAX_USERS` | `0` (無制限) | 登録済みユーザーアカウントの最大数。無制限にするには 0 に設定します。 |
| `SESSION_DURATION_HOURS` | `168` | ログインセッションの有効期間（時間単位、デフォルトは 7 日）。 |
| `SKIP_MUST_CHANGE_PASSWORD` | `false` | 初回ログイン時の強制パスワード変更プロンプトをスキップするには `true` に設定します。 |
| `LOGIN_ATTEMPT_LIMIT` | `30` | IP ごとの 1 分あたりの最大ログインリクエスト数。それ以降の試行には、その 1 分が経過するまで `429` が返されます。1 つのユーザー名に対する失敗の繰り返しは、通常は先に `LOGIN_THROTTLE_MAX_FAILURES` に達します。管理者は Settings > System で上書きできます。制限なしにするには `0` に設定します。ソースからのビルドは 10 で始まります。 |
| `LOGIN_THROTTLE_MAX_FAILURES` | `10` | 1 つのユーザー名が `LOGIN_THROTTLE_WINDOW_S` の間に許容されるパスワードログインの失敗回数です。超えると、どの IP からでもそのユーザー名への以降の試行には `429` が返されます。最も古い失敗がウィンドウから外れるにつれて、再び通るようになります。0 に設定するとスロットルが無効になります。 |
| `LOGIN_THROTTLE_WINDOW_S` | `900` | そのウィンドウの長さ（秒単位）。1 以上である必要があり、0 ではサーバーが起動を拒否します。 |

### ストレージ {#storage}

| 変数 | デフォルト | 説明 |
|---|---|---|
| `STORAGE_MODE` | `local` | `local` または `s3`。S3 と MinIO には s3_storage 機能を含むライセンスに加えて、以下の `S3_*` 変数が必要です。 |
| `DATABASE_URL` | `postgres://snapotter:snapotter@localhost:5432/snapotter` | PostgreSQL 接続文字列であり、すべてのリクエストが処理される接続です。2.3.0 以降では `DATABASE_MIGRATION_URL` も設定すると、こちらはアプリのテーブルに対する DML のみを持つ最小権限のランタイムロールになります。Compose スタックではこれを自身の `postgres` サービスに向けます。未設定のままにするとコンテナ内の PostgreSQL が起動します。`REDIS_URL` は Redis を別個に決めます。unix ソケットで接続するには、`host` にソケットのディレクトリを `postgres://user:pass@localhost/snapotter?host=/var/run/postgresql` のように指定し、そのディレクトリをコンテナにマウントします。 |
| `DATABASE_MIGRATION_URL` | (空) | 特権接続で、起動時にのみマイグレーションの実行とランタイムロールへの権限付与に使用され、最初のリクエストの前に切断されます。空のままにすると SnapOtter は単一ロールで動作し、`DATABASE_URL` が両方の役割を担います。[最小権限ロール](/ja/guide/database#least-privilege-roles)を参照してください。 |
| `REDIS_URL` | `redis://localhost:6379` | Redis 接続文字列（BullMQ ジョブキューに使用）。Compose ではこれを自身の `redis` サービスに向けます。unix ソケットの場合は `unix:///run/redis/redis.sock?db=5` を使い（Redis にパスワードが必要なら `&password=...` を追加）、ソケットをコンテナにマウントします。 |
| `WORKSPACE_PATH` | `./tmp/workspace` | 処理中の一時ファイル用ディレクトリ。自動的にクリーンアップされます。イメージでは `/tmp/workspace` が設定されます。 |
| `FILES_STORAGE_PATH` | `./data/files` | 永続的なユーザーファイル（アップロードした画像、保存した結果）用ディレクトリ。イメージでは `/data/files` が設定されます。 |
| `MAX_STORAGE_PER_USER_MB` | `5000` | 各ユーザーが Files ライブラリに保持できる量の上限（メガバイト単位）。上限を超える保存は、使用量と上限値を示して拒否されます。ユーザーに設定されたクォータがある場合はそちらが優先されます。無制限にするには 0 に設定します。 |

### S3 オブジェクトストレージ {#s3-object-storage}

`STORAGE_MODE=s3` のときにのみ読み取られます。必須の 3 つのうちどれか 1 つでも欠けていると起動は失敗し、設定し忘れた変数名が表示されます。

| 変数 | デフォルト | 説明 |
|---|---|---|
| `S3_BUCKET` | (空) | アップロードと出力を保持するバケット。必須。 |
| `S3_ACCESS_KEY_ID` | (空) | アクセスキー。必須。コンテナ内では、代わりに `S3_ACCESS_KEY_ID_FILE` でマウントすることもできます。 |
| `S3_SECRET_ACCESS_KEY` | (空) | シークレットキー。必須。同じファイル方式が使えます: `S3_SECRET_ACCESS_KEY_FILE`。 |
| `S3_REGION` | `us-east-1` | バケットのリージョン。 |
| `S3_ENDPOINT` | (空) | MinIO、R2、Backblaze など S3 互換ストア向けのカスタムエンドポイント。空の場合は AWS を指します。 |
| `S3_FORCE_PATH_STYLE` | `false` | `true` に設定します。対象は MinIO など、仮想ホスト形式ではなく `endpoint/bucket/key` を必要とするものです。 |
| `S3_PREFIX` | (空) | キーのプレフィックス。1 つのバケットで複数のインスタンスを扱えるようになります。 |

### 保存データの暗号化 {#encryption-at-rest}

| 変数 | デフォルト | 説明 |
|---|---|---|
| `DATA_ENCRYPTION_KEY` | (空) | 64 文字の 16 進数（32 バイト）。データベースに保存された機密設定を暗号化します。64 文字の 16 進数でないものは起動時に拒否されます。 |
| `DATA_ENCRYPTION_KEY_PREVIOUS` | (空) | ローテーションで置き換える前のキー。形式は同じです。ローテーション中は両方を設定して既存の行を復号できるようにし、その後こちらを削除します。 |

### 組み込みモード {#embedded-mode}

`DATABASE_URL` も `REDIS_URL` も指定せずにイメージを実行すると、コンテナ内で独自の PostgreSQL 17 と Redis を起動し、ループバックにバインドして、すべてのデータを `/data` ボリューム上に置きます。各サービスはそれぞれの変数に従います。`DATABASE_URL` をマネージド PostgreSQL に向けて `REDIS_URL` を未設定のままにすると、Redis だけがコンテナ内で動きます（逆も同様です）。Azure Container Apps のように永続ボリュームが SMB マウントのプラットフォームでは、PostgreSQL はデータディレクトリを置けませんが Redis にはその制限がないため、この形が必要です。SMB/CIFS 上のデータディレクトリは、`DATABASE_URL` を示すエラーで起動時に拒否されます。これにより、クイックスタート、ホームラボ、1.x からのアップグレード向けに、ワンコマンドの `docker run` 体験が復活します。これは利便性のための手段であり、本番デプロイではありません。本番環境では、PostgreSQL と Redis を分離した 3 コンテナの Compose スタックを実行してください。組み込みモードはコンテナを root として実行する必要があり、任意 UID のランタイム（OpenShift、Kubernetes `runAsNonRoot`）とは互換性がありません。その場合は Compose を使用してください。

| 変数 | デフォルト | 説明 |
|---|---|---|
| `EMBEDDED` | `auto` | URL が未設定のデータベースをコンテナ内で起動します。両方とも未設定なら両方が起動し、片方だけ設定すると、もう一方のサービスはここで動きます。無効にするには `0` に設定します（その場合、外部の `DATABASE_URL`/`REDIS_URL` が設定されていなければ、アプリはコンテナ内データベースを黙って起動する代わりに即座に失敗します）。 |
| `REDIS_MAXMEMORY` | `512mb` | 組み込み Redis のメモリ上限（組み込みモードのみ）。Raspberry Pi のようなメモリ制約のあるホストでは下げてください。 |
| `EMBEDDED_PG_PORT` | `5432` | 組み込みの PostgreSQL が使うループバックポートです（組み込みモードのみ）。`--network host` のように、5432 がすでに使われているネットワークをコンテナが共有している場合にのみ変更してください。PostgreSQL はホストネットワーク上で特権ポートにバインドできない非特権ユーザーとして動作するため、この値は `EMBEDDED_REDIS_PORT` と異なり、かつ 1023 より大きくなければなりません。 |
| `EMBEDDED_REDIS_PORT` | `6379` | 同上で、組み込みの Redis 用です。Redis も非特権ユーザーとして動作します。 |
| `EMBEDDED_DB_PASSWORDS` | (空) | `1` に設定すると、次回の起動時に組み込みの PostgreSQL のロールと Redis 用のランダムなパスワードを生成し、`/data/.embedded-db-secrets` に保存します。以降、TCP でのログインにはこれらのパスワードが必要になります。2.3.0 以降で初めて作成されたボリュームでは、PostgreSQL のスーパーユーザーは TCP 経由で一切ログインできません。それより古いボリュームではデータベースの所有者がスーパーユーザーであり、それを守るのはそのパスワードです。`--network host` のように他のプログラムがコンテナのネットワークを共有する場合は、常にこの変数を使ってください。この設定はそのボリュームでは有効なままです。この変数を未設定に戻してもパスワードは毎回の起動で使われ、`/data/.embedded-db-secrets` を削除しても新しいパスワードが作られるだけで、変数が未設定の場合は起動が失敗します。これらのファイルのいずれかが破損してコンテナが起動しない場合は、`docker run --rm -v <volume>:/data --entrypoint rm snapotter/snapotter:<your tag> -r /data/.embedded-db-secrets/<name>` でそのファイルを削除し、コンテナを再度起動してください。次回の起動時に新しいファイルが作られます。この変数は `1`、`0` または空を受け付け、それ以外の値では起動が停止します。 |
| `EMBEDDED_REDIS_TIMEOUT_S` | `180` | 組み込み Redis が `PING` に応答するまで起動時に待機する秒数。タイムアウトすると、ハングする代わりにコンテナが停止し、理由をログに記録します。1 から 999999 までの整数で、無制限の値はありません。永久に待ち続けることが、この上限を設けている理由そのものだからです。遅いホストで引っかかる場合にのみ引き上げてください。 |
| `EMBEDDED_POSTGRES_TIMEOUT_S` | `600` | 組み込み PostgreSQL についても同様です。計測は初回起動の `initdb` 完了後に始まるため、初回のデータベース作成ではなく、サーバー起動とクラッシュリカバリを対象とします。 |

1.x からのアップグレード: 古い `snapotter.db` をボリューム内の `/data/snapotter.db` に配置すると、組み込みモードが初回起動時にそれを組み込み PostgreSQL へインポートします。インポートは一度だけ実行され、以降の起動ではスキップされます。

テレメトリに関する注記: 組み込みモードは、他の設定と同様にイメージの分析デフォルトを継承します。公開イメージは分析がオンの状態で提供されます。無効にするには、`--build-arg SNAPOTTER_ANALYTICS=off` でビルドするか、最初の起動前に `SNAPOTTER_ANALYTICS_DEFAULT=off` を設定するか、アプリ内の admin オプトアウトを使用してください。

### 処理制限 {#processing-limits}

| 変数 | デフォルト | 説明 |
|---|---|---|
| `MAX_UPLOAD_SIZE_MB` | `0` (無制限) | アップロードあたりの最大ファイルサイズ（メガバイト単位）。無制限にするには 0 に設定します。公開イメージは `0` で出荷されます。ソースからのビルドは 100 で始まります。 |
| `MAX_BATCH_SIZE` | `0` (無制限) | 単一バッチリクエスト内の最大ファイル数。無制限にするには 0 に設定します。公開イメージは `0` で出荷されます。ソースからのビルドは 100 で始まります。 |
| `MAX_URLS_PER_REQUEST` | `50` | URL インポートの 1 リクエスト（`/api/v1/fetch-urls`）で取得できる URL の最大数。これを超えるリクエストには上限を示す `400` が返ります。無制限にするには 0 に設定します。 |
| `AUDIT_LOG_MAX_LIMIT` | `100` | `GET /api/v1/audit-log` が受け付ける最大ページサイズ。これを超えるリクエストは上限を示す `400` を返します。一括エクスポートのために引き上げるか、上限なしにするには 0 に設定します。 |
| `CONCURRENT_JOBS` | `0` (自動) | 並列実行されるバッチジョブの数。利用可能な CPU コア数に基づいて自動検出するには 0 に設定します。 |
| `MAX_MEGAPIXELS` | `0` (アプリ側の制限なし) | 許可される最大画像解像度（メガピクセル単位）。SnapOtter 独自の制限を外すには 0 に設定します。それでも画像デコーダーは約 268 MP（16383 x 16383 ピクセル）を超えるものを拒否するため、268 を超える値を設定しても追加の効果はありません。 |
| `MAX_OCR_INPUT_PIXELS` | `40000000` | 画像 OCR が受け付ける最大画像サイズ（ピクセル単位）。これを超えるアップロードはジョブがキューに入る前に `400` を受け取り、エラーには上限と画像の寸法が示されます。OCR 固有の上限を外すには 0 に設定します。それでも画像デコーダーは約 268 MP を超えるものを拒否します。 |
| `MAX_INPAINT_INPUT_PIXELS` | `40000000` | Object Eraser がインペインティングで受け付ける最大の画像またはマスクサイズ（ピクセル単位）。これを超えるアップロードはジョブがキューに入る前に `IMAGE_TOO_LARGE` 付きの `400` を受け取り、上限を超えるキュー内のジョブはワーカーが拒否します。インペインティング固有の上限を外すには 0 に設定します。それでも画像デコーダーは約 268 MP を超えるものを拒否します。 |
| `MAX_OCR_PDF_PAGES` | `50` | PDF OCR リクエストが選択できる最大ページ数です。それを超える選択は制限を明示した `400` を受け取ります。ページ制限をなくすには 0 に設定します。出力バイト上限とジョブの期限は引き続き適用されます。 |
| `PDF_EDITOR_MAX_PAGES` | `2000` | Most pages the PDF editor opens or saves. A larger document gets a `413`. Set to 0 for no page limit. |
| `PDF_EDITOR_MAX_OBJECTS` | `20000` | Most edit objects (text boxes, annotations, redactions and so on) one PDF editor save may carry. Set to 0 for no limit. |
| `PDF_EDITOR_MAX_ASSET_MB` | `50` | Largest file, in MB, you can add to a PDF editor session: an image, a PDF to insert, or an attachment. Certificates for signing are always capped at 100 KB. Set to 0 for no limit. |
| `PDF_EDITOR_MAX_OPS_MB` | `16` | Largest edit document, in MB, one PDF editor save may send. A larger one gets a `413`. At least 1. |
| `PDF_EDITOR_MAX_SESSIONS_PER_USER` | `10` | Most PDF editor sessions one user can hold open at once. Opening another gets a `429` until one is closed or expires. With auth off, the cap applies to everyone together. Set to 0 for no limit. |
| `PDF_EDITOR_MAX_ASSETS_PER_SESSION` | `200` | Most files (images, PDFs, attachments, certificates) one PDF editor session can hold. Set to 0 for no limit. |
| `PDF_EDITOR_SESSION_TTL_HOURS` | `24` | How long an idle PDF editor session keeps its uploaded copy and added files. Each action in the editor extends it. |
| `PDF_EDITOR_FONT_DIRS` | `/usr/share/fonts/truetype/noto:/usr/share/fonts/opentype/noto` | Colon-separated directories the PDF editor searches for its Noto fonts. A font that isn't installed falls back to the closest standard font and the editor warns about it. |
| `MAX_CPU_UPSCALE_MP` | `4` | GPU のないホストで AI アップスケーリングが受け付ける最大の入力サイズ（メガピクセル単位）。アップスケール後の出力もこの値の 16 倍（デフォルトでは 64 MP）に制限されるため、拡大率が高いと入力の上限はさらに下がります。それより大きな画像は、アップスケーリングの前に収まるよう縮小されます。その結果が元の画像より大きくならない場合は、代わりにリクエストが拒否されます。Lanczos は入力の上限は適用されませんが、出力の上限は適用されます。制限なしにするには 0 に設定しますが、多くの RAM が必要です。RealESRGAN は内部で常に 4 倍のバッファを作成します。 |
| `MAX_WORKSPACE_SIZE_GB` | `0` (無制限) | ワークスペース内のアップロードと保存済み結果の合計サイズの上限（GB 単位）。上限を超えると、`FILE_MAX_AGE_HOURS` の後にファイルが期限切れになるまで、アップロードとツールのリクエストには 503 が返されます。無制限にするには 0 に設定します。ローカルストレージでは、ディスクの空き容量が 0.5 GB を下回ると 503 で書き込みが拒否されます。公開イメージは `0` で出荷されます。ソースからのビルドは 10 で始まります。 |
| `MAX_WORKER_THREADS` | `0` (自動) | 画像処理の最大ワーカースレッド数。利用可能な CPU コア数に基づいて自動検出するには 0 に設定します。 |
| `PROCESSING_TIMEOUT_S` | `0` (制限なし) | AI ツールを実行する Python サイドカーへの各呼び出しのタイムアウト（秒）です。0 に設定すると制限なしになります。画像、PDF、メディアのジョブには上限を設けません。それは `JOB_TIMEOUT_FAST_S` と `JOB_TIMEOUT_LONG_S` が担います。 |
| `AI_SIDECAR_IDLE_TIMEOUT` | `600` | Python AI サイドカーと高精度 OCR ランタイムがアイドル状態のまま待機し、終了してメモリを解放する（ウォーム状態でそれぞれ約 1.3 GB と 0.7 GB）までの秒数です。ドキュメントツール用の Python プロセスも同じ時間を使います。それぞれ次のリクエストで再び起動するため、アイドル終了後の最初の AI 呼び出しでは、ライブラリの起動コストとして数秒かかります。0 に設定すると実行し続けます。デフォルト値は `AI_SESSION_IDLE_TIMEOUT` と同じなので、読み込まれたモデルがその設定より早く破棄されることはありません。`AI_SESSION_IDLE_TIMEOUT` を引き上げる場合は、この値も合わせて引き上げてください。 |
| `AI_SESSION_IDLE_TIMEOUT` | `0` (自動) | 読み込まれた AI モデルが最後の使用後にサイドカーにキャッシュされたままになる秒数です。自動の場合は 600 です。Python サイドカーが読み取り、サイドカーは `AI_SIDECAR_IDLE_TIMEOUT` の後に終了する際にキャッシュ済みのモデルもすべて破棄します。 |
| `AI_SESSION_CACHE_BYTES` | `0` (自動) | キャッシュする AI モデルのメモリ予算（バイト単位）。自動の場合は GPU メモリの 40% で、CPU のみのホストではキャッシュは一切行われません。CPU ホストで RAM にモデルをキャッシュするには設定してください。GPU ホストでキャッシュを無効にするには 1 に設定します。Python サイドカーが読み取ります。 |
| `MAX_AI_JOBS_PER_USER` | `5` | 1 人のユーザーが同時にキュー待ちまたは実行中にできる単一ファイルの AI ジョブ数。それを超えると、1 つが完了するまで `429` が返されます。AI プールは一度に 1 つのジョブを実行するため、1 人のユーザーがプールを占有するのを防ぎます。バッチとパイプラインの AI 実行はカウントされません。無制限にするには 0 に設定します。 |
| `JOB_TIMEOUT_FAST_S` | `120` | 高速プール（画像およびドキュメントツール）での 1 つのジョブの期限（秒）です。それより長く実行されたジョブはタイムアウトエラーで失敗します。0 に設定すると制限なしになります。 |
| `JOB_TIMEOUT_LONG_S` | `7200` | ロングプール（AI およびメディアツールと、長時間実行としてマークされたすべてのツール）での 1 つのジョブの期限（秒）です。0 に設定すると制限なしになります。Balanced と Best の PDF OCR は、ページ数に応じて自身の期限を最大 6 時間まで延長する（1 ページあたりそれぞれ 2 分と 5 分）ため、大きな PDF のためにこの値を引き上げる必要はありません。 |
| `SYNC_WAIT_MS` | `8000` | API が待機をやめ、SSE で追跡するためのジョブ ID とともに `202` を返すまでに、ツールのリクエストがジョブを待つ時間（ミリ秒）です。ジョブ自体は停止しません。0 に設定すると、ジョブにどれだけ時間がかかっても待ちます。 |
| `MAX_PIPELINE_STEPS` | `20` | パイプライン内の最大ステップ数。制限なしにするには 0 に設定します。 |
| `MAX_PIPELINE_STEP_PIXELS` | `67108864` | パイプラインの 1 ステップが要求できる最大の出力サイズで、幅 × 高さのピクセル数です（デフォルトは 8192 x 8192）。設定がそれ以上を要求するステップは、パイプラインの実行前に拒否されます。制限なしにするには 0 に設定します。 |
| `MAX_CANVAS_PIXELS` | `0` (制限なし) | 出力画像の最大キャンバスサイズ（ピクセル単位）。制限なしにするには 0 に設定します。 |
| `MAX_RESIZE_OUTPUT_PIXELS` | `67108864` | Resize ツールが出力できる最大サイズで、幅 × 高さのピクセル数です（デフォルトは 8192 x 8192）。これを超える出力には上限を示す `400` が返ります。ピクセル数の上限なしにするには 0 に設定します。1 辺 16383 の上限は引き続き適用されるため、0 でも最大で約 268 MP です。パイプラインの実行時は `MAX_PIPELINE_STEP_PIXELS` も確認されるため、ステップがより大きなサイズを要求する場合は両方を引き上げてください。 |
| `CONTENT_AWARE_MAX_PIXELS` | `25000000` | コンテンツ対応リサイズが入力または出力として受け付ける最大の幅×高さ（ピクセル、既定 25 MP）。より大きな入力やターゲットには、設定された上限を示す `400` を返します。シーム彫刻は通常のリサイズよりはるかに高コストなため、この値は `MAX_RESIZE_OUTPUT_PIXELS` より低くなっています。ピクセル上限をなくすには 0 を設定します。1 辺 16383 の上限と 2 倍の拡大上限は引き続き適用されます。 |
| `CONTENT_AWARE_TIMEOUT_S_PER_MP` | `80` | コンテンツ対応リサイズのタイムアウトにソース 1 メガピクセルあたり加える秒数（下限 120 秒）。タイムアウトのメッセージには画像のメガピクセル数、結果の予算、この設定が表示されます。画像ごとのタイムアウトをなくすには 0 を設定します。長時間ジョブの期限（`JOB_TIMEOUT_LONG_S`）は引き続き適用されます。 |
| `MAX_SVG_SIZE_MB` | `50` | サニタイズ前に受け付ける SVG の最大サイズ（メガバイト単位）。ここでの `0` は前後の行とは動作が異なります。上限を引き上げるのではなく、解析前のサイズ上限そのものを取り除くため、この項目は設定したままにしてください。 |
| `MAX_LOGO_SIZE_KB` | `2048` | Watermark Image が受け付けるウォーターマーク画像の最大サイズ（キロバイト単位）。これを超えるファイルにはサイズと上限を示す `400` が返ります。上限なしにするには 0 に設定します。 |
| `MAX_SPLIT_GRID` | `100` | Image Split が各軸で受け付ける列数または行数の上限です。これを超えるグリッドには上限を示す `400` が返ります。この値にかかわらず、1 回のリクエストは 400 タイルまでに制限されます。軸の上限なしにするには 0 に設定します。 |
| `MAX_PDF_PAGES` | `0` (無制限) | PDF-to-image 変換での PDF の最大ページ数。無制限にするには 0 に設定します。 |
| `MAX_VIDEO_DURATION_S` | `0` (無制限) | 動画ツールが受け付ける最長の動画の長さ（秒単位）。これより長いファイルは処理前に拒否され、エラーに動画の長さと上限値が含まれます。無制限にするには 0 に設定します。 |
| `MAX_AUDIO_DURATION_S` | `0` (無制限) | 同様に、音声ツールの上限です。 |
| `STEM_MAX_DURATION_S` | `1200` | ステム分離が受け付ける最長のトラックの長さを秒単位で指定します（デフォルトは 20 分）。Demucs はトラック全体をメモリ上に何倍も保持するため、長さに応じてメモリ使用量が増えます。これより長いトラックには、上限を示す `400` が返されます。0 にすると無制限になります。その場合は、コンテナに十分なメモリがあることを確認してください。 |
| `MAX_VIDEO_BITRATE_KBPS` | `0` (無制限) | 動画ツールが受け付ける全体の最大ビットレート（キロビット毎秒）。無制限にするには 0 に設定します。 |
| `REVERSE_VIDEO_MAX_DURATION_S` | `300` | 動画の逆再生が受け付ける最長のクリップ（秒単位）。逆再生フィルターはフレームを書き出す前にクリップ全体をバッファーするため、長いアップロードはファイルサイズに見合わないメモリを消費します。これより長いクリップには `400` が返り、クリップの長さと設定された上限が示されます。逆再生専用の上限をなくすには 0 に設定します。`MAX_VIDEO_DURATION_S` とジョブの期限は引き続き適用されます。 |
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | 動画アップスケールが受け付ける最長のクリップ（秒単位）。各フレームが AI アップスケーラーを通るため、コストはクリップの長さに応じて増えます。これより長いクリップには `400` が返り、クリップの長さと上限が示されます。上限をなくすには 0 に設定します。`MAX_VIDEO_DURATION_S` とジョブの期限は引き続き適用されます。 |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | 1 本のクリップで動画アップスケールが受け付ける最大フレーム数（デコード後に数えます）。ジョブの実行中、フレームは PNG ファイルとしてディスクに置かれます。上限をなくすには 0 に設定します。 |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | 動画アップスケールが出力する最大のフレームサイズ（幅×高さ、デフォルトは約 4K）。これを超える倍率には `400` が返ります。上限をなくすには 0 に設定します。 |
| `PREVIEW_TIMEOUT_S` | `300` | 動画または音声ファイルのブラウザ内プレビュークリップを 1 つエンコードする際の制限時間（秒単位）。ドキュメントのプレビューには代わりに `LIBREOFFICE_TIMEOUT_S` が使われます。制限なしにするには 0 に設定します。 |
| `LIBREOFFICE_TIMEOUT_S` | `120` | LibreOffice の 1 回の変換（Word、Excel、PowerPoint から PDF への変換、ドキュメントコンバーター、ドキュメントのプレビュー）の制限時間（秒単位）。制限なしにするには `0` に設定します。 |
| `GS_TIMEOUT_S` | `120` | Grayscale PDF、PDF/A Convert、Compress PDF で PDF を変換する際の Ghostscript 1 回の処理の制限時間（秒単位）。制限なしにするには `0` に設定します。ジョブの制限時間も適用されます（Grayscale PDF と PDF/A Convert では `JOB_TIMEOUT_FAST_S`）。 |
| `GIF_BG_MAX_FRAMES` | `150` | Remove GIF Background が 1 つのアニメーションで受け付ける最大フレーム数。これより長いアニメーションには、フレーム数を示す `400` が返されます。フレーム数の制限をなくすには 0 に設定します。別途ピクセル予算は引き続き適用されます。 |
| `SUBPROCESS_MEMORY_LIMIT_MB` | `0` (オフ) | 次のヘルパープロセスそれぞれに対するアドレス空間の上限（メガバイト単位）です。対象は、メディアエンジンとドキュメントエンジンの ffmpeg、ffprobe、Ghostscript、qpdf、LibreOffice、pandoc、pdfcpu、さらに画像向けの exiftool、HEIF、JPEG XL、JPEG 2000 のデコーダーとエンコーダー、RAW デコーダー、ffmpeg フォールバックデコーダーです。ImageMagick は独自のメモリ制限を持つため対象外で、AI サイドカーも対象外です。上限を超えたプロセスは、コンテナ全体をメモリ不足キラーに追い込む代わりに強制終了されます。制限するのは常駐メモリではなく仮想メモリなので、プロセスが実際に使う量より十分に高く設定してください。JPEG XL エンコーダーが最も多く必要とします。24 MP の画像で約 1.8 GB が必要で、1 GB では失敗しました。スレッド数や CPU 数を増やしても、これはほとんど変わりません。上限を設定している間、HEIF エンコーダーはワーカースレッド 2 つに制限されます。これにより 24 MP のエンコードは約 0.8 GB に収まりますが、エンコードは遅くなります。`2048` から始め、最大のファイルでテストしたうえでのみ下げてください。0 に設定すると無効になり、コンテナのメモリ制限に任せます。 |
| `MAX_SETTINGS_PAYLOAD_KB` | `64` | ツールのリクエストに含めることができる `settings` フィールドの最大サイズ（キロバイト、UTF-8 のバイト数で計算）です。上限を超えるリクエストには `400` が返されます。0 に設定すると制限なしになります。実際のツール設定は 64 KB よりはるかに小さいため、クライアントが異常に大きな設定を送信する場合にのみこの値を引き上げてください。 |
| `MAX_SUBTITLE_SIZE_MB` | `1` | Burn Subtitles と Embed Subtitles が受け付ける字幕ファイル（`.srt`、`.vtt`、`.ass`）の最大サイズ（メガバイト単位）。これより大きいファイルには、ファイルサイズと上限値を示す `400` が返されます。制限なしにするには 0 に設定します。長編映画の字幕ファイルは通常 1 MB をはるかに下回ります。 |
| `MAX_CONVERSION_INPUT_SIZE_MB` | `10` | YAML から JSON、JSON から YAML、XML to CSV が受け付ける入力の最大サイズ（メガバイト単位）。これより大きいファイルには、設定された上限値を示す `400` が返されます。変換固有の制限なしにするには 0 に設定します。共通のアップロード上限（`MAX_UPLOAD_SIZE_MB`）は引き続き適用されます。 |
| `MAX_CHART_DATA_POINTS` | `100` | Chart Maker が 1 つの CSV または JSON 入力から描画するデータポイントの最大数です。これより多い入力には、設定された上限値を示す `400` が返されます。制限なしにするには 0 に設定します。SVG はデータポイント数に応じて大きくなるため、サーバーが PNG を描画できる範囲でのみ上げてください。 |
| `MAX_METADATA_TAG_LENGTH` | `10000` | Edit Metadata が 1 つのタグ（アーティスト、説明、キーワードなど）に書き込める最長の値（文字数）。これより長い値には、タグ名と上限値を示す `400` が返されます。制限なしにするには 0 に設定します。長いキャプションや説明を保存する場合は引き上げてください。タグの値は `MAX_SETTINGS_PAYLOAD_KB` とオペレーティングシステムの引数ごとの上限（Linux では 128 KB）にも収まる必要があります。 |

### AI ツール {#ai-tools}

これらは Python サイドカーが読み込みます。コンテナの環境変数（公開されている Compose ファイルでは `.env`）に設定し、再起動してください。

| 変数 | デフォルト | 説明 |
|---|---|---|
| `SNAPOTTER_GPU` | (空) | `0`、`false`、`no` のいずれかに設定すると、GPU があってもすべての AI ツールが CPU で動作します。それ以外の値や空のままの場合は、SnapOtter が検出した GPU を使用します。小さな GPU がジョブの途中でメモリ不足になる場合や、ドライバーの問題で GPU での実行が失敗する場合に使ってください。ネイティブインストールと LXC インストールでは影響が出やすく、これらは pip の cuDNN wheel がある場合に GPU を使うようになりました。CPU での実行は遅くなります。`MAX_CPU_UPSCALE_MP` はアップスケールに適用されます。 |
| `SD15_INPAINT_DIR` | `$MODELS_PATH/sd15-inpainting` | 消しゴム（オブジェクト削除）の高品質モードが使う Stable Diffusion 1.5 インペイントモデル（diffusers 形式）を置くフォルダです。`inpaint-hq` フィーチャーバンドルがここに配置するため、モデルを別の場所に置く場合にのみ変更してください。`MODELS_PATH` は SnapOtter がデータディレクトリ配下の `ai/models` に設定します。 |
| `SD15_INPAINT_STEPS` | `28` | 1 回の消去あたりのノイズ除去ステップ数です。ステップを増やすとディテールが増えることがありますが、それに比例して時間もかかります。 |
| `SD15_INPAINT_STRENGTH` | `0.95` | モデルがマスクした領域をどこまで描き直してよいかを 0 から 1 で指定します。値が低いほど元のピクセルが多く残ります（領域はまず周囲から埋められ、その後軽く仕上げられます）。値が高いほどモデルが自由に描き直し、`1` では周囲を無視してノイズから描くため、新しいオブジェクトを作り出しやすくなります。 |
| `SD15_INPAINT_GUIDANCE` | `7.0` | モデルがプロンプトにどれだけ強く従うかです。値が高いほどプロンプトに文字どおり従い、非常に高い値では不自然に見えることがあります。 |
| `SD15_INPAINT_PROMPT` | (空) | 消去した領域に何を描くかを記述するテキストです。モデルが周囲を延長するため、削除には空のままが最も適しています。 |
| `SD15_INPAINT_NEGATIVE` | `object, person, text, watermark, artifact, blurry, distorted, extra limbs` | 消去した領域に入れたくないものを記述するテキストです。デフォルトでは、空いた部分に新しいオブジェクトを描かないように誘導します。 |
| `SD15_INPAINT_SEED` | `0` | 乱数シードです。シードを固定すると、同じ画像とマスクは毎回同じように消去されます。別の結果を得るには値を変更してください。 |
| `AI_PRELOAD_BUNDLES` | (空) | 管理者ログインなしで、起動時にこれらの AI フィーチャーバンドルをインストールします。`all` または[バンドル一覧](/ja/api/ai#feature-bundles)の id をカンマ区切りで指定します。不明な id は起動を停止し、インストール済みのバンドルは次回の起動時にスキップされます。稼働中のサーバーで一度だけインストールするには、コンテナ内で `snapotter-features preload --bundles all` を実行します。 |

### リモート AI ワーカー {#remote-ai-worker}

NAS やミニ PC のような小型サーバーは、AI 推論を GPU を搭載した別のマシンに任せられます。そのマシンは SnapOtter イメージを AI ワーカーとして実行します。AI ツールを HTTP で提供し、読み込んだモデルをリクエスト間でメモリに保持します。Web インターフェース、Postgres、Redis は動作しません。ファイルが SnapOtter サーバーの外に出るのはジョブの実行中だけで、結果を返す前にワーカー上で削除されます。ドキュメントツールは常に SnapOtter サーバー自体で動作します。高精度 OCR は、同じ SnapOtter バージョン用の高精度 OCR ランタイムがワーカーにインストールされている場合、ワーカーでも動作します。

ワーカーにジョブを送る SnapOtter サーバーで設定します:

| 変数 | デフォルト | 説明 |
|---|---|---|
| `AI_REMOTE_URL` | (空) | AI ワーカーのアドレスです。例: `http://gpu-box.lan:13590`。空の場合、すべての AI ツールをこのサーバーで実行します。認証情報、クエリ文字列、フラグメントを含まない http と https の URL のみ受け付けます。ワーカーにバンドルがインストールされている AI ツールはここでもインストール済みと表示されるため、このサーバーにバンドルを入れる必要はありません。 |
| `AI_REMOTE_TOKEN` | (空) | リクエストごとにワーカーへ送る共有シークレットです。`AI_REMOTE_URL` がループバックアドレス以外を指す場合は必須です。ワーカーと同じ値を使ってください。例えば `openssl rand -hex 32` で生成した値です。Docker や Kubernetes のシークレット用に `AI_REMOTE_TOKEN_FILE` としても指定できます。 |
| `AI_REMOTE_CONNECT_TIMEOUT_MS` | `15000` | ワーカーが接続を受け付けるまで待つ時間 (ミリ秒) です。これを過ぎるとそのジョブではワーカーを諦めます。既定値は、Wake-on-LAN でスリープから復帰するワーカーに十分な時間を確保します。 |
| `AI_REMOTE_FALLBACK` | `local` | ワーカーが時間内に応答しない場合の動作です。`local` は、バンドルがこのサーバーにインストールされていればジョブをここで実行します。`none` はジョブを 503 エラーで失敗させます。どちらの設定でも、バンドルがワーカーにしかインストールされていないジョブは、ワーカーに到達できない間は失敗します。 |

ワーカーで設定します:

| 変数 | デフォルト | 説明 |
|---|---|---|
| `SNAPOTTER_ROLE` | (空) | `ai-worker` に設定すると、コンテナを SnapOtter アプリではなく AI ワーカーとして起動します。ワーカーはデータベースのセットアップを省略しますが、`PUID` と `PGID` は適用し、AI 環境を準備してからワーカーサーバーを起動します。それ以外の値ではコンテナがエラーで停止します。 |
| `AI_REMOTE_TOKEN` | (空) | SnapOtter サーバーと同じ共有シークレットです。ワーカーはすべてのネットワークインターフェースで待ち受けるため、これがないと起動を拒否します。 |
| `AI_REMOTE_PORT` | `13590` | ワーカーが待ち受けるポートです。 |
| `AI_REMOTE_HOST` | `0.0.0.0` | コンテナ内でワーカーが待ち受けるアドレスです。`127.0.0.1` に設定すると同じマシンからの接続だけを受け付け、トークンも不要になります。 |
| `AI_REMOTE_MAX_REQUEST_BYTES` | `536870912` | ワーカーが受け付ける最大リクエストサイズ (バイト) で、入力ファイルを含みます。これを超えるリクエストには 413 エラーを返します。 |
| `AI_REMOTE_MAX_OCR_QUEUE` | `8` | worker 上で実行中の 1 件の後ろに待機できる Accurate OCR リクエストの数です。これを超えると worker はアップロードをステージする前に `503` を返し、`AI_REMOTE_FALLBACK` が許可していればサーバーは自身のランタイムにフォールバックします。0 にするとキューに上限を設けません。 |
| `AI_PRELOAD_BUNDLES` | (空) | ワーカーがリクエストを受け付ける前に、これらの AI 機能バンドルをインストールします。データベースや管理者ログインは不要です。`all`、または[バンドル一覧](/ja/api/ai#feature-bundles)の ID をカンマ区切りで指定します。インストール済みのバンドルはスキップします。高精度 OCR ランタイムには専用のインストーラーがあり、この設定では実行されないため、ワーカーは `ocr` をスキップします。 |

NVIDIA GPU 搭載マシンでワーカーを起動するには、使用しているリリースから `docker/docker-compose-ai-worker.yml` をダウンロードし、同じ場所の `.env` ファイルに `AI_REMOTE_TOKEN` と `AI_PRELOAD_BUNDLES` を書き、`docker compose -f docker-compose-ai-worker.yml up -d` で起動します。次に SnapOtter サーバーで `AI_REMOTE_URL` と同じ `AI_REMOTE_TOKEN` を設定して再起動します。ワーカーは `GET /livez` にトークンなしで応答し、ヘルスチェックはこれを使います。

**ワーカーでの高精度 OCR。** ワーカーの `AI_PRELOAD_BUNDLES` は `ocr` をスキップします。高精度パックには専用の署名付きインストーラーがあるためです。ワーカーを停止した状態で、ワーカーと同じリリースの SnapOtter イメージを使い、ワーカーのデータボリューム上で一度インストールします:

```bash
docker compose -f docker-compose-ai-worker.yml --profile ocr-install up -d --wait ocr-install
docker exec SnapOtter-ai-worker-ocr snapotter-features preload --bundles ocr
docker compose -f docker-compose-ai-worker.yml --profile ocr-install rm -sf ocr-install
```

一時コンテナーはインストーラーの実行中、組み込みデータベース付きの通常のアプリを動かし、パックは共有データボリュームに残ります。インストール完了後にワーカーを再起動すると、`/v1/capabilities` が `ocrRuntime.available: true` を返します。ランタイムは SnapOtter のバージョンに紐付くため、ワーカーをアップグレードしたらこの手順をやり直してください。

ワーカーは暗号化されていない HTTP で通信します。信頼できるネットワークか VPN 内に置くか、TLS 対応のリバースプロキシを前段に置いてください。ポートをインターネットに公開してはいけません。

**Wake-on-LAN.** ジョブの合間にスリープするワーカーは、最初のリクエストで起こせます。ワーカーのファームウェアと OS で Wake-on-LAN を有効にし、ワーカーのアドレス宛てのトラフィックが来たらルーターや小さな補助ツールからマジックパケットを送るようにしてください。SnapOtter はワーカーの応答を最大 `AI_REMOTE_CONNECT_TIMEOUT_MS` 待ちます。マシンの復帰に時間がかかる場合は値を増やし、ワーカーがスリープ中や電源オフでもジョブを実行したい場合は `AI_REMOTE_FALLBACK` を `local` のままにしてください。

### エンジン {#engines}

SnapOtter は各処理バイナリをコンテナ内の `$PATH` から探すため、独自にビルドしたものを持ち込まない限り、これらは空のままで問題ありません。

| 変数 | デフォルト | 説明 |
|---|---|---|
| `FFMPEG_PATH` | （空） | ビデオおよびオーディオ ツールが使用する `ffmpeg` バイナリのパス。 |
| `FFPROBE_PATH` | （空） | メディア ファイルを処理前に読み取る `ffprobe` のパス。`FFMPEG_PATH` と同じビルドを指定してください。 |
| `QPDF_PATH` | （空） | `qpdf` のパス。PDF ツールと、アップロードされた PDF のチェックに使用されます。 |
| `SOFFICE_PATH` | （空） | LibreOffice の `soffice` のパス。オフィス ドキュメントの変換に使用されます。 |
| `PDFCPU_PATH` | （空） | `pdfcpu` のパス。一部の PDF ツールで使用されます。 |
| `GS_PATH` | （空） | PDF ツールと PDF OCR が使用する Ghostscript の `gs` へのパスです。 |
| `PANDOC_PATH` | （空） | ドキュメント変換で使用する `pandoc` へのパスです。 |
| `TESSERACT_PATH` | （空） | OCR ツールと PDF OCR で使用する `tesseract` へのパスです。 |
| `CAIRE_PATH` | （空） | コンテンツに応じたリサイズで使用する `caire` へのパスです。 |
| `SNAPOTTER_FONT_FILE` | （空） | 動画に描画するテキスト（字幕の焼き込み、動画の透かし）に使うフォントファイルです。空の場合は、イメージが最初に見つけたフォントを使用します。 |
| `SNAPOTTER_FONT_FAMILY` | （空） | `SNAPOTTER_FONT_FILE` のフォントファミリー名です。空の場合は `Sans` になります。 |
| `SNAPOTTER_HW_ACCEL` | （空） | ハードウェア ビデオ エンコーダーのファミリー。`nvenc` または `vaapi`。空の場合はソフトウェア エンコードになります。 |

`SNAPOTTER_HW_ACCEL` には、そのエンコーダー ファミリーでビルドされた ffmpeg が必要ですが、イメージ内の ffmpeg はどちらも備えていません。イメージ同梱のバイナリを使う場合、この設定はソフトウェア エンコードにフォールバックし、起動ログでその旨が通知されます。使用するには、独自にビルドした ffmpeg をマウントし、`FFMPEG_PATH` と `FFPROBE_PATH` をそこに向け、コンテナに GPU デバイスを渡してください。`nvenc` の場合はさらに `NVIDIA_DRIVER_CAPABILITIES=compute,utility,video` を設定します。イメージは `compute,utility` のみを要求するため、`video` がないと NVIDIA ランタイムがエンコード ライブラリをマウントせず、エンコーダーは一覧に表示されるもののすべてのエンコードが失敗します。存在しない、または実行できないパスを上書きした場合も起動ログで通知され、パスを修正するか設定を解除するまで、そのバイナリを必要とするすべてのジョブが失敗します。

公開されている Compose ファイルはこれらすべてを `.env` から渡すため、そこで設定すれば十分です。

### クリーンアップ {#cleanup}

| 変数 | デフォルト | 説明 |
|---|---|---|
| `FILE_MAX_AGE_HOURS` | `72` | 未保存の処理結果（生のアップロードとツール出力）を自動削除するまで保持する期間。Files ライブラリに明示的に保存したファイルは影響を受けず、削除するまで保持されます。 |
| `CLEANUP_INTERVAL_MINUTES` | `60` | クリーンアップジョブを実行する頻度。 |
| `JOBS_RETENTION_DAYS` | `30` | 完了したジョブ記録（完了、失敗、キャンセル済み）が、6 時間ごとに実行される保持期間の清掃で削除されるまで保持される日数。管理者は Settings > System で上書きできます。リーガルホールド中のユーザーとチームの記録は保持されます。永久に保持するには 0 に設定します。 |
| `AUDIT_RETENTION_DAYS` | `0` (無期限) | 監査ログのエントリが保持される日数。上書きとリーガルホールドのルールは同じです。改ざん耐性のある監査ログが有効な間は何も削除されません。永久に保持するには 0 に設定します。 |

### エンタープライズライセンス {#enterprise-license}

| 変数 | デフォルト | 説明 |
|---|---|---|
| `SNAPOTTER_LICENSE_KEY` | (空) | SAML、SCIM、S3 ストレージなどのエンタープライズ機能を有効にするライセンスキーです。起動時に読み込まれるため、変更後は再起動してください。無効または期限切れのキーは警告をログに記録し、サーバーはそれらの機能なしで動作します。コンテナでは、代わりに `SNAPOTTER_LICENSE_KEY_FILE` を使ってマウントすることもできます（[Docker シークレット](/ja/guide/security#docker-secrets)を参照）。 |

### 外観 {#appearance}

| 変数 | デフォルト | 説明 |
|---|---|---|
| `DEFAULT_THEME` | `light` | 新規セッションのデフォルトテーマ。`light`、`dark`、`system` のいずれか。 |
| `DEFAULT_LOCALE` | `en` | デフォルトのインターフェース言語。 |
| `DEFAULT_TOOL_VIEW` | `sidebar` | デフォルトのツールレイアウト。`sidebar` または `fullscreen`。 |
| `DISABLED_TOOLS` | (空) | 初回起動時に非表示にするツール ID のカンマ区切りリスト（例: `resize,crop,convert`）。設定 > ツールの値を設定するのは初回起動時のみで、その後に管理者が変更した内容が優先されます。空の場合、何も無効になりません。不明な ID は起動時の警告とともに無視されます。基本ツールを無効にすると、その変換および圧縮プリセットも無効になります。 |
| `DISABLE_AI_TOOLS` | `false` | グリッドと検索からすべての AI ツールを隠し、API ルートを拒否し、パイプラインとバッチ実行でスキップするには `true` に設定します。起動時に読み込むため、変更後は再起動してください。有効な間、設定 > AI 機能 はインストールの提供を停止します。管理者は 設定 > ツール から上書きできません。 |

### Docker 権限 {#docker-permissions}

| 変数 | デフォルト | 説明 |
|---|---|---|
| `PUID` | `999` | コンテナプロセスをこの UID として実行します。バインドマウントの場合はホストユーザーに合わせて設定します（`id -u`）。書き込み可能なルートファイルシステムが必要です。[セキュリティガイド](/ja/guide/security#why-read-only-is-not-set)を参照してください。ID を適用できない場合、コンテナは 999 として起動せず、エラーで停止します。 |
| `PGID` | `999` | コンテナプロセスをこの GID として実行します。バインドマウントの場合はホストグループに合わせて設定します（`id -g`）。書き込み可能なルートファイルシステムが必要です。[セキュリティガイド](/ja/guide/security#why-read-only-is-not-set)を参照してください。ID を適用できない場合、コンテナは 999 として起動せず、エラーで停止します。 |

## Docker の例 {#docker-example}

```yaml
services:
  SnapOtter:
    image: snapotter/snapotter:latest
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace
    environment:
      - AUTH_ENABLED=true
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=changeme
      - DATABASE_URL=postgres://snapotter:snapotter@postgres:5432/snapotter
      - REDIS_URL=redis://redis:6379
      - MAX_UPLOAD_SIZE_MB=200
      - CONCURRENT_JOBS=4
      - FILE_MAX_AGE_HOURS=12
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped

  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: snapotter
      POSTGRES_PASSWORD: snapotter     # Change this for non-local deployments
      POSTGRES_DB: snapotter
    volumes:
      - SnapOtter-pgdata:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U snapotter -d snapotter"]
      interval: 10s
      timeout: 5s
      retries: 12

  redis:
    image: redis:8-alpine
    command: ["redis-server", "--maxmemory-policy", "noeviction", "--appendonly", "yes"]
    volumes:
      - SnapOtter-redisdata:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 12

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

## ボリューム {#volumes}

Docker Compose スタックは 4 つのボリュームを使用します:

- `/data` (app) - AI モデル、Python venv、ユーザーファイル。アップロードしたファイルとインストール済みの AI バンドルを再起動を越えて保持するには、これをマウントします。
- `/tmp/workspace` (app) - 処理中のファイルの一時ストレージ。エフェメラルでも構いませんが、マウントするとコンテナの書き込み可能レイヤーが埋まるのを防げます。
- `SnapOtter-pgdata` (postgres) - PostgreSQL データディレクトリ。すべてのリレーショナルデータ（ユーザー、設定、パイプライン、ジョブ、監査ログ）を保持します。`pg_dump` またはボリュームスナップショットでバックアップします。
- `SnapOtter-redisdata` (redis) - 永続的なジョブキュー用の Redis 追記専用ファイル。
