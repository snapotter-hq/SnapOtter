---
description: "SnapOtter が収集する匿名の利用データ、その送信タイミング、デスクトップの初回セットアップでの選択の仕組み、そして管理者がインスタンス全体の製品分析をオフにする方法を説明します。"
i18n_source_hash: c4234a7a9ccd
i18n_provenance: human
i18n_output_hash: 0cce8151dc78
i18n_hash_version: 2
---

# SnapOtter が収集するもの {#what-snapotter-collects}

Anonymous Product Analytics は、すべてのインスタンスでデフォルトでオンになっています。サーバー版では初回起動時のプロンプトはありません。管理者は Settings > System > Privacy でインスタンス全体についてオフにでき、その場合 PostHog と Sentry への分析およびクラッシュレポートの通信はすべて停止します。デスクトップアプリでは、初回セットアップ時にあらかじめチェックが入った **匿名の使用状況とクラッシュレポートを共有する** チェックボックスで確認します。セットアップを始める前にチェックを残すか外すかを選んでください。チェックを外すと、ランタイムは `SNAPOTTER_ANALYTICS_DEFAULT=off` で起動し、分析はオフの状態から始まり、設定でオンに戻すまで PostHog や Sentry には何も送信されません。

分析がオンの場合、SnapOtter は PostHog に対して、どのツールとパイプラインが実行されたか、所要時間、成功したかどうか、エラーコード、ファイル数を送信します。あわせて、インスタンスの匿名 ID、バージョン、CPU アーキテクチャ、オペレーティングシステム、インストール形態、GPU の有無も送信します。クラッシュレポートは、ファイル名、パス、メールアドレス、引用符で囲まれた値を取り除いたうえで Sentry に送られます。ファイルそのもの、ファイル名やパス、ファイルの内容、OCR の出力や抽出されたテキスト、画像メタデータ、アカウント情報は一切送信しません。分析とクラッシュレポートの送信先は PostHog と Sentry の 2 つだけで、分析をオフにするとサーバーはどちらにも何も送信しません。分析とは別の通信は切り離されています。下で説明するデスクトップの更新確認、ユーザーが選んでダウンロードするランタイムと更新、Hugging Face からダウンロードされる任意の AI モデルとバンドル、そしてイベント一覧で説明する SnapOtter の公開ウェブサイトです。 サーバーとブラウザーのすべてのイベントには、アプリのバージョン、デプロイモード、インスタンスの匿名 ID も付きます。

## 送信するイベント(有効な場合) {#events-we-send-when-enabled}

- instance_started: 起動ごとに 1 回、アプリのバージョン、CPU アーキテクチャ、オペレーティングシステム、デプロイモード（`deploy_mode`: `embedded`、`external`、`native`、`desktop`）、GPU の有無。デスクトップではアプリシェルが報告するホスト情報も送信します。ホストのオペレーティングシステム（`host_os`）、ホストの CPU アーキテクチャ（`host_arch`、エミュレートされたランタイムも見えるようにシェルが報告するホストの CPU）、インストール形式（`install_format`: `exe-nsis`、`dmg`、`appimage`、`deb`）、ランタイムバックエンド（`runtime_backend`: `wsl2`、`vz-vfkit`、`bwrap`）、整数 GB の RAM（`host_ram_gb`）と CPU 数（`host_cpus`）、空きディスク容量（`host_free_disk_gb`）を区分の下限値として送ります（0、10、25、50、100、250、500、1000、2000 GB）。
- auth_login と auth_login_failed: パスワードまたは OIDC のログインが成功したか失敗したか。パスワード失敗時は固定の失敗理由も付きます（ユーザー名やメールアドレスは決して送りません）。
- tool_used: ツールID、ステータス、所要時間、カテゴリ、AIツールかどうか、失敗時のエラーコード、1つの段階を個別に報告するツールのステップ名（Passport Photo の解析ステップ）。
- pipeline_executed: ステップ数、ツールID、バッチフラグ、ファイル数、所要時間、ステータス。
- ai_bundle_action: バンドルID、アクション（`install_started`、`installed`、`install_failed`、`uninstalled`、`reset_environment`、`imported`）、所要時間、インストールが失敗した場合は固定リストから選ばれる失敗カテゴリ（`oom`、`network`、`disk`、`checksum`、`cpu_unsupported`、`timeout`、`other`）。インストーラーの出力、パス、エラーメッセージは送信されません。
- デスクトップのセットアップ: セットアップまたは起動の試行が始まったとき、準備完了に達したとき、または失敗したときに `desktop_setup_started`、`desktop_setup_completed`、`desktop_setup_failed` を送信します。トリガー（`setup`、`upgrade`、`launch`、`retry`、`wake`）、所要時間、失敗した段階（`failed_stage`: `prereq`、`download`、`verify_sig`、`extract`、`vm_boot`、`health_timeout`、`disk_low`）、snake_case の固定エラーコード、Windows の WSL 状態（`ready`、`unsupported_arm`、`missing_virt`、`missing_wsl`）、ホスト情報（`host_os`、`install_format`、`runtime_backend`）が含まれます。
- デスクトップの前提条件と更新: 前提条件カードの操作が終わると `desktop_prereq_action` を送信し、前提条件（`apparmor_policy`、`wsl_install`、`wsl_memory`、`wsl_update`、`wsl_reboot`、`blocked`）、結果（`completed`、`reboot_required`、`declined`、`failed`）、失敗時のエラーコードを含めます。更新確認が終わると `desktop_update_checked` を送信し、トリガー（`auto`、`manual`）、結果（`up_to_date`、`available`、`failed`、`unavailable`）、任意の署名済み `target_version`、ホスト情報を含めます。ダウンロード、インストール、拒否が終わると `desktop_update_action` を送信し、操作（`declined`、`download_started`、`download_completed`、`download_failed`、`install_started`、`install_completed`、`install_failed`）、任意の `target_version`、ホスト情報を含めます。アプリはこれらのイベントを自分でPostHogに送信するため、完了しなかったセットアップも集計されます。コンピューターがオフラインの間はディスクに保存されます。含まれるのは固定の列挙値、識別子形式のコード、バージョンだけで、パス、ファイル名、メッセージ、更新プログラムの生のエラーは送信されません。
- デスクトップアプリの起動: アプリを開くたびに`desktop_launched`を送信し、初回起動かどうか（`first_run`）と前回の終わり方（`previous_exit`: `none`, `clean`, `crash`, `killed`, `reboot`, `update`）を含めます。すべてのデスクトップイベントには、OSのバージョン（`os_version`）、CPUアーキテクチャ、アプリ・ランタイム・Webビューのバージョン（`shell_version`, `engine_version`, `webview_version`）も含まれます。
- feedback_submitted と onboarding_survey_submitted: 送信されたフィードバックと初回セットアップのアンケート回答。送信元、アンケートID、プロンプトのバリエーションが付きます。連絡先の名前、メールアドレス、会社名は、連絡許可のチェックボックスをオンにした場合にのみ送られます。
- フロントエンドの使用状況: 開いたツールページ（`tool_opened`）、追加されたファイル（`file_added`、数のみ）、ツールの開始（`tool_started`）、ダウンロード（`result_downloaded`）、保存（`result_saved`）、検索（`search`、結果数のみ）、バッチ処理（`batch_processed`）、AI バンドルの案内とリクエスト（`ai_bundle_prompted`、`ai_bundle_requested`）、エラーバウンダリが捕捉した React のクラッシュ（`tool_client_error`）、エディターの起動、エディターツールの使用、エディター書き出しの状態と失敗理由（`editor_opened`、`editor_tool_used`、`editor_exported`）、パイプラインの起動、ステップ追加、保存、テンプレート選択（`pipeline_opened`、`pipeline_step_added`、`pipeline_saved`、`pipeline_template_selected`）、スタータージョブのクリック（`starter_job_clicked`）とツール候補、ホームページでのファイルドロップ（`home_file_dropped`）とツール候補（`home_tool_suggestion_clicked`）、自動化プロンプトの表示と承認、スポンサーのクリック。
- フィードバックのプロンプト: プロンプトが表示または閉じられたとき（`feedback_prompt_shown`、`feedback_prompt_dismissed`）、送信元、アンケートID、バリエーション、閉じ方の種類（`close`、`dont_ask_again`、`snooze`）。
- 低下した実行: アップロード完了後に実行の同期レスポンスが失敗し、ブラウザーが非同期ストリーミングに切り替えたときの `tool_run_degraded`。ツールID、バッチフラグ、きっかけ（`socket`、`timeout`、`http-<status>` 例: `http-502`）、すでに進捗が見えていたかどうかが付きます。
- ページビュー: ルート変更時の `$pageview`、`$pageleave`、`$web_vitals`。送信前にクエリ文字列、フラグメント、キャンペーンパラメーター、広告クリックIDは取り除かれます。
- SnapOtter の公開ウェブサイト: snapotter.com、docs.snapotter.com、demo.snapotter.com は当社のマーケティングとドキュメントのサイトで、あなたのインスタンスとは別です。ランディングとドキュメントのサイトはページビュー、クリック、入力をマスクしたセッションリプレイ、ヒートマップ、デッドクリック、ウェブバイタルのために PostHog を使い、ファーストパーティ Cookie を使用して同意バナーは出しません。3 サイトとも Cookie を使わない Cloudflare Web Analytics も利用します。ランディングページは `landing_cta_clicked` として、クリックされたボタン、配置場所、リンク、ページの言語を記録します。
- クラッシュレポート: エラータイプ、マスク済みのエラーメッセージ（ファイル名、パス、メールアドレス、引用符で囲まれた値を除去）、ファイルのベース名を含むソーススタック、そして AI ツールの場合はファイルのベース名のみを含む Python トレースバック。
- デスクトップアプリのクラッシュレポート: アプリ自体がクラッシュした場合、応答しなくなった場合、ランタイムのセットアップや起動ができない場合は、ランタイムが停止していてもアプリが自分でSentryにレポートを送信します。レポートに含まれるのは、障害の種類、エラーコード、関数のアドレス、上記のバージョン、決まった語句で表したアプリの直前の動作です。ログの本文、パス、ファイル名、アプリのメモリのコピーは含まれません。

## 収集しないもの {#what-we-never-collect}

- ファイル名またはパス
- ファイルの内容
- OCR の出力テキスト
- 画像メタデータ(EXIF)
- 抽出されたドキュメントのテキスト
- アカウント情報

PostHog は、あらゆるサーバーと同様に、各リクエストの送信元 IP アドレスを確認します。ブラウザーの分析はあなたのインスタンス自身の `/ingest` プロキシを通るため、PostHog が見るのはエンドユーザーではなくインスタンスのアドレスです。サーバーイベントは代わりにプレースホルダーを送信します。当社の PostHog プロジェクトは、見えたアドレスを保存せずに破棄します。

## アップデート通知 {#update-notices}

分析がオンの間、サーバーは数時間ごとに、インスタンスの匿名 ID とバージョンを使って、最新の SnapOtter リリースがどれかを PostHog に問い合わせます。新しいリリースがあると、管理者にリリースノートへのリンク付きの通知が表示されます。閉じると、次のリリースまで非表示になります。インストールやダウンロードが自動で行われることはなく、分析がオフのときはサーバーは問い合わせを行いません。

デスクトップアプリの動作は異なります。PostHog には一切問い合わせません。代わりに、起動の 1 分後とその後は 1 日 1 回、識別子を含まない単純なリクエストで `dl.snapotter.com` に新しいバージョンがあるか確認します。この確認には専用のスイッチがあり、SnapOtter メニューの **Check for Updates Automatically** です。既定でオンで、分析のスイッチとは別です。オフにすると、**Check for Updates…** を選んだときだけ確認します。ユーザーが指示するまで、ダウンロードもインストールも行われません。 分析がオンのとき、アプリは確認結果と更新操作を上記のデスクトップイベントとして報告します。分析がオフでも確認は実行されますが、何も報告されません。

## オフにする方法 {#turning-it-off}

管理者: Settings > System > Privacy で "Anonymous Product Analytics" をオフにします。インスタンス全体で直ちに停止し、PostHog と Sentry にはそれ以降何も送信されません。デスクトップアプリでは、初回セットアップ時に **匿名の使用状況とクラッシュレポートを共有する** のチェックを外すと、ランタイム起動前に同じ効果があります。何も送信できないイメージをビルドするには、ビルド引数 `SNAPOTTER_ANALYTICS=off` を設定します。サーバーの環境変数に同じ `SNAPOTTER_ANALYTICS=off` を設定した場合も、再ビルドなしで実行時のキルスイッチとして機能します。`SNAPOTTER_TELEMETRY=off` と `ANALYTICS_ENABLED=false` も同様です（これらの変数では 0 と false も有効です）。公開されている Docker Compose ファイルはこれらをコンテナに渡します。分析をオフにしても、上で説明したデスクトップの更新確認や、あなたが開始したダウンロード（更新、Hugging Face からの任意の AI モデルやバンドルなど）は止まりません。

デスクトップアプリでこれをオフにできる場所はSettings > System > Privacyだけです。アプリはランタイムの停止中も選択を記憶し、何も送信せず、送信待ちのレポートを削除します。この設定はセットアップの完了後に使えます。それより前にも何も送信したくない場合は、SnapOtterを開く前に、お使いのユーザーアカウントに環境変数`SNAPOTTER_TELEMETRY=off`を設定してください。

新しいインスタンスを分析がオフの状態で開始するには、最初の起動前にサーバーの環境変数に `SNAPOTTER_ANALYTICS_DEFAULT=off` を追加します。Docker Compose では、アプリサービスの `environment:` に記述してください。`.env` だけに設定してもコンテナには届きません。
