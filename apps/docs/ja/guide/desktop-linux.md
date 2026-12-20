---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 7289772c361d
i18n_hash_version: 2
---
# Linux 版 SnapOtter {#snapotter-for-linux}

SnapOtter のデスクトップアプリは、Docker イメージと同じツールを、Docker なしで自分のコンピューター上で実行します。64 ビットの Intel および AMD の Linux 向けにビルドされており、Ubuntu 24.04 でテスト済みです。

## インストール {#install}

インストール方法は 3 つあり、どれも同じアプリです。`.deb` と AppImage は[ダウンロードページ](https://snapotter.com/download)から入手でき、直接リンクは `https://dl.snapotter.com/latest/snapotter_amd64.deb` と `https://dl.snapotter.com/latest/SnapOtter.AppImage` です。以下の例にはバージョン番号が含まれています。保存したファイルの名前に読み替えてください。

- **`.deb`（推奨）**: Ubuntu、Debian とその派生ディストリビューション向け:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **apt リポジトリ**: `apt upgrade` で SnapOtter を最新に保ちたい場合に使います。これは任意の方法で、`.deb` をインストールしてもリポジトリは追加されません。Ubuntu 24.04、Debian 12 以降の場合:

  ```bash
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo curl -fsSL https://dl.snapotter.com/apt/snapotter.asc -o /etc/apt/keyrings/snapotter.asc
  sudo tee /etc/apt/sources.list.d/snapotter.sources >/dev/null <<'EOF'
  Types: deb
  URIs: https://dl.snapotter.com/apt
  Suites: stable
  Components: main
  Architectures: amd64
  Signed-By: /etc/apt/keyrings/snapotter.asc
  EOF
  sudo apt update
  sudo apt install snapotter
  ```

  `Signed-By` がこの鍵をこの 1 つのソースだけに結び付けるため、鍵が保証するのはこのリポジトリだけです。リポジトリの利用をやめるには、`/etc/apt/sources.list.d/snapotter.sources` と `/etc/apt/keyrings/snapotter.asc` を削除してください。

- **AppImage**: その他のディストリビューション向けです。実行権限を付けて起動します:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  `No suitable fusermount binary found` と表示された場合は、FUSE 3 をインストールしてください（Ubuntu では `sudo apt install fuse3`）。または `--appimage-extract-and-run` を付けて実行します。この場合、起動するたびに約 270 MB が `/tmp` に展開されます。

## 初回起動 {#first-run}

初回起動では、SnapOtter のランタイム（約 2.5 GB）をダウンロードし、署名とチェックサムを確認してから、約 7.5 GB に展開します。空き容量は約 15 GB 必要です。2 回目以降の起動は数秒で済み、ネットワークも不要です。

アプリは新しいバージョンを確認します。SnapOtter メニューで無効にできます（[Updates](#updates) を参照）。

セットアップ画面には **Share anonymous usage and crash reports** のチェックボックスがあります。ファイル名、ファイルの内容、個人情報は送信されず、あとから Settings で変更できます。

### 一度だけ必要な権限（Ubuntu 24.04 以降の AppImage） {#sandbox-permission}

SnapOtter は、サンドボックス（bubblewrap プロジェクトの `bwrap`）の内部でファイルを処理します。Ubuntu 24.04 以降では、必要な種類のサンドボックスが制限されているため、その権限を付与する手順が必要です。

- `.deb` には `bwrap` の専用コピーが `/usr/lib/snapotter/bwrap` に、AppArmor プロファイルが `/usr/share/snapotter/snapotter-bwrap.apparmor` に含まれています。サンドボックスを制限するシステム（Ubuntu 24.04 以降）では、パッケージがプロファイルを `/etc/apparmor.d/snapotter-bwrap` にコピーして読み込みます。
- AppImage は単独ではシステム全体にファイルをインストールできないため、一度だけ確認が出ます。**Add the permission** をクリックしてパスワードを入力してください。ターミナルからは次のコマンドで同じことができます:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  これは `pkexec` を使って `bwrap` のコピーを `/usr/local/lib/snapotter/bwrap` に置き、このシステムの AppArmor がプロファイルを受け入れる場合は `/etc/apparmor.d/snapotter-bwrap-local` にインストールします。プロファイルが指定するのはそのファイル 1 つだけなので、`/usr/bin/bwrap` の制限は従来のままです。

サンドボックスを制限していないディストリビューションでは、どちらの手順も不要です。

## ファイルを開く {#open-files}

SnapOtter は、ツールが対応するファイル形式についてファイルマネージャーの **Open With** メニューに表示されます。対応するファイルをこの方法で開くか、`snapotter <file>` または `./SnapOtter-<version>.AppImage <file>` でコマンドラインから渡すと、実行中のウィンドウが手前に表示され、ファイルが対応するツールに読み込まれます。SnapOtter のウィンドウにファイルをドラッグすると、開いているツールのアップロード領域に入ります。

## ダウンロードの検証 {#verify}

各リリースには、インストーラーと並んで `SHA256SUMS` ファイルがあり、`.deb` と AppImage には minisign 署名が付いています。チェックサムファイルにはバージョン付きのファイル名が記載されているため（`latest/` という別名ではなく `snapotter_<version>_amd64.deb`）、[ダウンロードページ](https://snapotter.com/download)のバージョン付きリンクを使ってください。

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

チェックサムファイル自体を検証するには、[minisign](https://jedisct1.github.io/minisign/) をインストールして次を実行します:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

公開鍵は、リポジトリ内の [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) にある `current` を base64 デコードした値の 2 行目です。アプリも同じ鍵を使って、ランタイムとアップデートを検証します。`.deb` や AppImage も、`<file>.minisig` を使って同じ方法で直接検証できます。

## アップデート {#updates}

SnapOtter は、起動の 1 分後に `dl.snapotter.com` で新しいバージョンを確認し、その後は 1 日に 1 回確認します。リクエストに識別子は含まれず、分析とは別の仕組みです。SnapOtter メニューの **Check for Updates Automatically** で無効にでき、**Check for Updates…** からはいつでも手動で確認できます。新しいバージョンがある場合、SnapOtter はダウンロードの前に確認します。AppImage は自分自身を更新します。SnapOtter がダウンロードの署名を確認して AppImage ファイルを置き換え、再起動します。処理がまだ実行中の場合は、先にもう一度確認します。`.deb` でインストールした場合は root 権限なしで自分を置き換えられないため、SnapOtter は新しいバージョンがあることを知らせ、ダウンロードページを開きます。

## 保存場所 {#where-things-live}

| 内容 | 場所 |
|---|---|
| ランタイム、ファイル、設定 | `~/.local/share/snapotter/`（ファイルとデータベースは `data/` フォルダー内） |
| ログ | `~/.local/share/snapotter/logs/` |
| アプリからダウンロードしたファイル | ダウンロードフォルダー |

`XDG_DATA_HOME` が設定されている場合、フォルダーは代わりに `$XDG_DATA_HOME/snapotter/` になります。

## ディスク空き容量の不足 {#low-disk}

SnapOtter は、データの保存先の空き容量を監視しています。5 GB を下回ると警告を表示します。2 GB を下回ると、書き込みが失敗し始める前にランタイムを停止し、空き容量を確保して **Try again** を選ぶと再び起動します。

## GPU {#gpu}

GPU の利用はデフォルトでオンです。NVIDIA ドライバーがインストールされていれば、SnapOtter は AI ツールに自動的に GPU を割り当て、なければ CPU で実行します。CPU を強制するには、SnapOtter を終了し、`~/.local/share/snapotter/shell.json` に `"gpu": "off"` を設定してから、もう一度起動してください。

## サンドボックスが守るもの、守らないもの {#sandbox-limits}

- アプリを使えるのは SnapOtter 自身のウィンドウだけです。アプリは `127.0.0.1` のみで待ち受け、ブラウザー上のウェブページからのリクエストを拒否し、起動のたびに新しいセッションキーを発行します。
- ランタイムはサンドボックス内では読み取り専用なので、悪意のあるファイルが、以降に開くファイルを処理するプログラムを書き換えることはできません。
- 自分のユーザーとして実行している他のプログラムに対する防御はありません。それらはすでにあなたのファイルを読み取れます。実行中のアプリのセッションキー（`/proc/<pid>/environ` から）や、`~/.local/share/snapotter/data/.embedded-db-secrets` にあるデータベースのパスワードも読み取れます。
- サンドボックス内のプロセスは、ユーザーのグループ所属を引き継ぎます。これが関係するのは、サンドボックスがホストと共有する `/sys` と `resolv.conf` の読み取り専用ビューだけです。

## トラブルシューティング {#troubleshooting}

- **"The sandbox permission is missing"**（`.deb`）: `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap` を実行するか、パッケージを再インストールしてください。
- **"The permission couldn't be added"**（AppImage）: もう一度試し、polkit の認証エージェントが動作していることを確認してください。`pkexec` は、認証エージェントがないとパスワードを求められません。
- **"Port 1349 is in use"**: そのポートを使っているプログラムを閉じて **Try again** をクリックするか、**Use a different port** をクリックしてください。ポートを変えると、テーマ、言語、保存した署名、エディターの自動保存など、ウィンドウが保持している設定がリセットされます。
- **それ以外の場合**: エラーカードには、ユーザー名とホームフォルダーを含めない **Copy diagnostics** と、ランタイムをもう一度ダウンロードしてファイルは残す **Repair runtime** があります。

## アンインストール {#uninstall}

アプリ内からランタイム、ファイル、設定を削除するには、SnapOtter メニューの **SnapOtter のデータを削除…** を選択します。確認を求め、SnapOtter を停止し、データとウインドウのストレージを削除して、セットアップ画面を再び開きます。

下のどちらの方法でアプリを削除しても、ファイルは `~/.local/share/snapotter/` に残ります。不要な場合はそのフォルダーを削除してください。

- **`.deb`:** パッケージ名は `snapotter` です（ダウンロードしたファイルは `snapotter_<version>_amd64.deb`）。次を実行します:

  ```bash
  sudo apt remove snapotter
  ```

  これでアプリ、同梱の `bwrap` のコピー、AppArmor プロファイルが削除されます。
- **AppImage:** `--remove-sandbox-helper` を付けて一度実行します。パスワードを求められ、`/usr/local/lib/snapotter/bwrap` と `/etc/apparmor.d/snapotter-bwrap-local` が削除されます。そのあとで AppImage ファイルを削除してください。先にファイルを削除すると、他にこの 2 つを削除する手段がないため、どちらも残ってしまいます。

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
