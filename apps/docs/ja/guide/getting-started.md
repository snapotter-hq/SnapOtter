---
description: "Docker で 1 つのコマンドから SnapOtter をインストールし、サインインして最初のツールを開きます。GPU アクセラレーション、小規模なマシン、Docker Compose、ソースからのビルドも扱います。"
i18n_source_hash: 41ee5df22e69
i18n_provenance: human
i18n_output_hash: 8fd36a4f6677
i18n_hash_version: 2
i18n_stale: true
---

# はじめに {#getting-started}

::: tip インストール前に試す
[demo.snapotter.com](https://demo.snapotter.com) で UI 全体を確認できます。登録もインストールも不要です。
:::

## クイックスタート {#quick-start}

次のコマンドを 1 つ実行します。


```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data snapotter/snapotter:latest
```

その後 [http://localhost:1349](http://localhost:1349) を開き、`admin` / `admin` でサインインします。初回ログイン時にパスワードの変更を求められます。

次はツールを開きます。サイドバーから選ぶか、[リサイズ](http://localhost:1349/image/resize)に直接移動して画像をドロップし、結果をダウンロードしてください。

インストールはこれだけです。この 1 つのコンテナだけで、必要なものがすべて動きます。[`DATABASE_URL`](/ja/guide/configuration#env-database-url) を設定しない場合、独自の PostgreSQL と Redis をループバックインターフェースで起動し（組み込みモード）、すべてのデータを `SnapOtter-data` ボリュームに保存します。SnapOtter を手早く試したり、ホームラボでセルフホストしたりするのに最適な方法です。組み込みモードは root（デフォルト）で動作し、`DATABASE_URL` または `REDIS_URL` を設定するとサービス単位で無効になります。マネージド PostgreSQL を外に出したまま Redis だけをここで動かせます。本番環境では、PostgreSQL と Redis を別々のコンテナで動かす [Docker Compose スタック](#docker-compose)を使ってください。

ジョブの結果はデータボリュームに保存されないため、コンテナが置き換えられると (たとえばイメージのアップグレード時に) 消え、ダウンロードリンクも使えなくなります。保持する方法はデプロイガイドの[ジョブ出力の保持](/ja/guide/deployment#keeping-job-output)で説明しています。

::: tip RAM 4 GB 以下で動かす場合
Raspberry Pi、古いノート PC、小規模な VPS では、ジョブを 1 つずつ実行し、上のコマンドに `-e CONCURRENT_JOBS=1 -e MAX_WORKER_THREADS=2` を追加して画像スレッドプールを制限し、重い AI バンドルは入れないでください。ほかに設定しておきたい制限と、制約のあるハードウェアで期待できる動作は[低リソース環境のセットアップ](/ja/guide/low-resource#tuning-knobs)にまとめています。
:::

::: tip 匿名のプロダクト分析
SnapOtter には匿名のプロダクト分析がデフォルトで含まれています。無効にするには、**Settings → System → Privacy** を開き、**Anonymous Product Analytics** をオフにします。インスタンス全体で即座に停止します。

環境変数 `SNAPOTTER_TELEMETRY=0`（`false` と `off` も使えます）を設定すると、再ビルドなしでインスタンスのすべてのテレメトリを無効にできます。

エラー監視には [Sentry](https://sentry.io) を使用しています。Sentry はオープンソースプログラムを通じて SnapOtter をスポンサーしています。

収集される内容の詳細は、[SnapOtter が収集する情報](/ja/guide/telemetry)を参照してください。
:::

## GPU アクセラレーション {#gpu-acceleration}

NVIDIA GPU があると、負荷の高い AI ツールが大幅に速くなります。アップスケール（約 47 倍）、顔の補正（約 12 倍）、文字起こし、背景除去（それぞれ約 4 倍）が対象です。OCR、顔検出、写真の復元は CPU ベースのままなので、GPU を使っても速くなりません。同じイメージで両方に対応します。`--gpus all` を追加してください。


```bash
docker run -d --name SnapOtter -p 1349:1349 --gpus all -v SnapOtter-data:/data snapotter/snapotter:latest
```

ホストに [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) が必要です。CUDA が利用できない場合、SnapOtter は自動的に CPU にフォールバックします。VA-API、Quick Sync、OpenCL による Intel/AMD の iGPU アクセラレーションは、現在 AI 推論ではサポートされていません。

- GPU と CPU の詳しい処理時間は[ハードウェア要件](/ja/guide/deployment#full-ai-tools-on-nvidia-cuda)に、ウォームスタートとコールドスタートの数値は [Docker イメージのベンチマーク](/ja/guide/docker-tags#benchmarks)にあります。
- AI ツールがそれでも CPU で動作する場合は、[GPU アクセラレーションの確認](/ja/guide/deployment#verify-gpu-acceleration)を参照してください。
- Compose を使う場合は、デプロイガイドの [NVIDIA CUDA クイックスタート](/ja/guide/deployment#quick-start-nvidia-cuda)を参照してください。

## そのほかのインストール方法 {#other-ways-to-install}

### Compose による単一コンテナ {#single-container-compose}

クイックスタートと同じ組み込みモードのコンテナを Compose ファイルにしたものです。管理や変更がしやすくなります。`docker-compose.yml` として保存し、`docker compose up -d` を実行してください。


```yaml
services:
  snapotter:
    image: snapotter/snapotter:latest
    container_name: SnapOtter
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace  # keeps job results across upgrades
    environment:
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=admin  # you're asked to change it on first login
    restart: unless-stopped
    # mem_limit: 4g
    # cpus: 2

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
```

`docker run` コマンドと同様に、これは SnapOtter を試す場合や小規模なインストール向けです。[設定](/ja/guide/configuration)のすべての項目は `environment` の下に記述します。

SELinux が有効な Podman で使う場合は、[Podman と SELinux](/ja/guide/deployment#podman-selinux) を参照してください。

### Docker Compose（本番環境） {#docker-compose}

このページの簡略化した Compose の例をコピーするのではなく、リリースごとにメンテナンスおよびテストされている本番用ファイルを使ってください。


```bash
install -d -m 700 snapotter && cd snapotter
curl --proto '=https' --tlsv1.2 -fsSLo docker-compose.yml \
  https://raw.githubusercontent.com/snapotter-hq/SnapOtter/v2.4.0/docker/docker-compose.yml

# Keep generated service credentials out of shell history and world-readable files.
umask 077
POSTGRES_PASSWORD="$(openssl rand -hex 32)"
REDIS_PASSWORD="$(openssl rand -hex 32)"
printf 'POSTGRES_PASSWORD=%s\nREDIS_PASSWORD=%s\n' \
  "$POSTGRES_PASSWORD" "$REDIS_PASSWORD" > .env

docker compose -f docker-compose.yml pull
docker compose -f docker-compose.yml up -d --no-build
```

[http://localhost:1349](http://localhost:1349) を開き、`admin` / `admin` でサインインします。

標準の [`docker/docker-compose.yml`](https://github.com/snapotter-hq/SnapOtter/blob/v2.4.0/docker/docker-compose.yml) には、4 つのランタイムボリューム、ヘルスチェック、リソース制限、永続的な Redis 設定、固定されたデータベース/キャッシュイメージ、最新のコンテナハードニングがすべて含まれています。初回ログイン後すぐに、デフォルトの管理者パスワードを変更してください。再現性のあるデプロイにするには、`latest` に追従するのではなく、検証済みのリリースタグまたはダイジェストに SnapOtter アプリケーションイメージを固定してください。

すべての環境変数は[設定](/ja/guide/configuration)を、シークレット、ネットワークポリシー、バックアップについては[セキュリティとハードニング](/ja/guide/security)を参照してください。

### GitHub Container Registry {#ghcr}

Docker Hub と GHCR のどちらでも、リリースごとに同じイメージが公開されます。GHCR から取得するには、イメージ名を入れ替えます。


```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data ghcr.io/snapotter-hq/snapotter:latest
```

### ソースからのビルド {#build-from-source}

**前提条件:** Node.js 22.22+、pnpm 9+、Docker（Postgres と Redis 用）、Python 3.11+（AI 機能用）、Git。


```bash
git clone https://github.com/snapotter-hq/SnapOtter.git
cd SnapOtter
docker compose -f docker-compose.dev.yml up -d   # start Postgres + Redis
pnpm install
pnpm dev
```

- フロントエンド: [http://localhost:1351](http://localhost:1351)
- バックエンド: [http://localhost:13490](http://localhost:13490)

## できること {#what-you-can-do}

### ファイル処理（200以上のツール） {#file-processing-200-tools}

| モダリティ | 数 | ツールの例 |
|----------|-------|---------------|
| **画像** | 123 | 写真を抽出, リサイズ、切り抜き、圧縮、変換、背景除去、アップスケール、OCR、透かし、コラージュ、カラー化、GIF ツール、フォーマットプリセット, 注釈 |
| **動画** | 64 | トリミング、切り抜き、圧縮、変換、結合、音声抽出、自動字幕、動画から GIF へ、リサイズ、手ぶれ補正、フォーマットプリセット |
| **音声** | 58 | トリミング、結合、変換、正規化、ノイズ低減、文字起こし、ピッチシフト、フェード、着信音メーカー、フォーマットプリセット |
| **PDF・ドキュメント** | 41 | 結合、分割、圧縮、OCR、透かし、墨消し、回転、保護、修復 |
| **その他のファイル** | 35 | CSV から JSON へ、JSON から XML へ、CSV の結合、CSV の分割、ZIP の作成、ZIP の展開、グラフメーカー、YAML/JSON、フォント変換、比率計算、Base64、Word から PDF へ、Excel から PDF へ、フォーマットプリセット |

### パイプライン {#pipelines}

ツールをつなげて複数ステップのワークフローを作り、1 枚の画像またはバッチ全体に適用できます。

1. サイドバーで **Pipelines** を開きます。
2. ステップを追加します（任意のツール、任意の設定）。
3. 1 つのファイル、またはバッチ全体に対して一度に実行します。
4. 後で再利用できるようにパイプラインを保存します。

パイプラインはデフォルトで 20 ステップまで可能です。[`MAX_PIPELINE_STEPS=0`](/ja/guide/configuration#env-max-pipeline-steps) を設定すると、制限なしになります。

### ファイルライブラリ {#file-library}

処理したファイルはすべて **Files** ライブラリに保存できます。SnapOtter は完全なバージョン履歴を記録するため、元のアップロードから最終出力までのすべての処理ステップをたどれます。

保存は明示的な操作です。ライブラリに保存した結果は削除するまで保持され、処理後に保存しなかった結果は 72 時間後に自動的に消去されます（[`FILE_MAX_AGE_HOURS`](/ja/guide/configuration#env-file-max-age-hours) で設定可能）。

### REST API と API キー {#rest-api-api-keys}

すべてのツールは HTTP 経由で利用できます。


```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_<your-api-key>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800,"height":600,"fit":"cover"}'
```

API キーは **Settings → API Keys** で生成します。すべてのエンドポイントは [REST API リファレンス](/ja/api/rest)を、インタラクティブなリファレンスは [http://localhost:1349/api/docs](http://localhost:1349/api/docs) を参照してください。

### マルチユーザーとチーム {#multi-user-teams}

ロールベースのアクセス制御で、複数のユーザーを有効にできます。

- **Admin**: フルアクセス。ユーザー、チーム、設定、すべてのファイル、パイプライン、API キーを管理できます
- **User**: ツールを使用し、自分のファイル、パイプライン、API キーを管理できます

**Settings → Teams** でチームを作成して、ユーザーをグループ化します。

[`AUTH_ENABLED=true`](/ja/guide/configuration#env-auth-enabled) を設定します（ログインなしの個人利用の場合は `false`）。

### 言語 {#languages}

インターフェースは21言語で利用でき、アラビア語の右から左への表示にも対応しています。各ユーザーは設定、フッターの地球儀セレクター、またはログインページで言語を選べます。管理者は設定 → システムでインスタンス全体のデフォルトを設定します。対応言語の一覧は翻訳ガイドにあります。

### プラットフォーム {#platforms}

アプリイメージは x86-64 と arm64 でネイティブに動作します。Intel および AMD のサーバー、Apple Silicon の Mac、64 ビット ARM ホストに対応しています。32 ビット ARM（armv7）はサポートされていません。マシンを選ぶ前に、デプロイガイドのハードウェア要件を確認してください。

## スマートフォンで使う {#use-it-from-your-phone}

SnapOtter はモバイルブラウザで動作し、アプリとしてインストールすることもできます。スマートフォンでインスタンスを開き、次の操作を行います。

- **iPhone / iPad (Safari):** 共有をタップし、**ホーム画面に追加**を選びます。
- **Android (Chrome):** ブラウザのメニューを開き、**アプリをインストール**をタップします。

インストールしたアプリは独自のウィンドウで開き、そのままインスタンスに接続します。

注意点が 1 つあります。ブラウザがインストールのプロンプトを表示するのは HTTPS の場合のみです。LAN 上のプレーンな HTTP アドレスでもブラウザのタブでは問題なく使えますが、実際にインストールするには、証明書付きのリバースプロキシの背後にインスタンスを置いてください（[デプロイガイド](/ja/guide/deployment)を参照）。

スマートフォンやタブレットでは、画像ツールのアップロードボタンの横に **写真を撮る** ボタンが表示されます。レシートやホワイトボードを撮影すると、そのままツールに取り込まれます。
