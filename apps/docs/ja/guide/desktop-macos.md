---
i18n_source_hash: 62bbbc7af468
i18n_provenance: human
i18n_output_hash: 4a3c1ad4cd1a
i18n_hash_version: 2
---
# Mac 版 SnapOtter {#snapotter-for-mac}

SnapOtter のデスクトップアプリは、Docker イメージと同じツールを、Docker なしで自分の Mac 上で実行します。Apple の Virtualization フレームワークが提供する小さな Linux 仮想マシンの中で SnapOtter を動かし、そこと通信できるのは SnapOtter のウィンドウだけです。Apple シリコン（M1 以降）向けにビルドされており、macOS 14 以降が必要です。macOS 26 でテスト済みです。Intel Mac には対応していません。

## インストール {#install}

1. [ダウンロードページ](https://snapotter.com/download)からディスクイメージをダウンロードし（直接リンク: `https://dl.snapotter.com/latest/SnapOtter.dmg`）、開いて、SnapOtter を Applications にドラッグします。
2. SnapOtter を開きます。初回起動ではランタイム（約 0.9 GB）をダウンロードし、署名とチェックサムを確認してから、約 5.1 GB に展開します。当社のテスト用 Mac では、ダウンロード後の展開に M2 Max で 24 秒、M4 MacBook Air で 39 秒かかりました。ディスクの空き容量は約 11 GB 必要です。

アプリは新しいバージョンを確認します。SnapOtter メニューで無効にできます（[Updates](#updates) を参照）。

セットアップ画面には **Share anonymous usage and crash reports** のチェックボックスがあります。ファイル名、ファイルの内容、個人情報は送信されず、あとから Settings で変更できます。

### Gatekeeper {#gatekeeper}

アプリは Apple Developer ID で署名され、Apple による公証を受けているため、他の Mac アプリと同じように開けます。署名 ID は "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)" です。確認するには `codesign -dv --verbose=2 /Applications/SnapOtter.app` を実行し、`Authority` と `TeamIdentifier` の行を見てください。インターネットからダウンロードしたアプリを開いてよいか、macOS が一度確認してくることがあります。アプリを確認できないと表示された場合は、ダウンロードが破損または改ざんされている可能性が高いです。削除してもう一度ダウンロードし、[検証](#verify)してください。

### ダウンロードの検証 {#verify}

各リリースには、インストーラーと並んで `SHA256SUMS` ファイルがあります。ファイル名がチェックサムファイルと一致するように、ダウンロードページのバージョン付きリンクを使ってください:

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

結果を、`SHA256SUMS` にあるそのファイルの行と比較してください。チェックサムファイルは [minisign](https://jedisct1.github.io/minisign/)（`SHA256SUMS.minisig`）でも署名されており、公開鍵は、リポジトリ内の [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) にある `current` を base64 デコードした値の 2 行目です。公証は Apple 独自のチェックなので、ディスクイメージ自体には minisign 署名がありません。

## 起動と終了 {#startup-and-shutdown}

セットアップ後、SnapOtter は M2 Max のコールドスタートから約 6〜7 秒で使える状態になります（M4 Air では 11 秒）。最近実行していた場合は約 5〜6 秒です（Air では 8 秒）。Cmd+Q で終了すると、約 3 秒ですべてが安全に停止します。Mac のシャットダウンや再起動でも同様です。

停電や強制再起動が起きると、直前の数秒分の変更が失われることがあります。しばらく前に完了したファイルは安全です。

## ファイルを開く {#open-files}

SnapOtter は、ツールが対応するファイル形式について Finder の **Open With** メニューに表示されます。対応するファイルをこの方法で開くか、`open -a SnapOtter.app <file>` で開くか、Dock の SnapOtter アイコンにドラッグすると、ウィンドウが手前に表示され、ファイルが対応するツールに読み込まれます。SnapOtter のウィンドウにファイルをドラッグした場合は、代わりにツールのドロップ領域が使われます。

## メモリと AI ツール {#memory-and-ai}

SnapOtter は仮想マシンに Mac のメモリの半分を割り当てます。下限は 4.5 GB、上限は 8 GB です:

| お使いの Mac | SnapOtter の VM |
|---|---|
| 8 GB | 4.5 GB |
| 16 GB 以上 | 8 GB |

VM が使ったメモリは、SnapOtter を終了するまで VM に残ります。8 GB の Mac では、使い終わったら SnapOtter を終了してください。

AI ツールは Mac のプロセッサー上で動作します。Apple は仮想マシンに GPU へのアクセスを与えていないため、動作はしますが、グラフィックスカードより遅くなります。最高品質のテキスト認識（OCR）は 4.5 GB のサイズで動作するので、対応しているすべての Mac で使えます。

## ディスク容量 {#disk-space}

ファイルと AI モデルは、1 つのディスクイメージ `~/Library/Application Support/SnapOtter/vm/data.img` にまとまっています。Finder では 256 GB と表示されますが、実際に使うのは SnapOtter が書き込んだ分だけです。「情報を見る」で「ディスク上」の値を確認してください。初回起動後は約 430 MiB で、OCR モデルをインストールすると約 860 MiB になります。SnapOtter でファイルを削除すると、その分の容量は Mac に戻ります。SnapOtter のシェル設定（保存されたポートやアップデートの確認など）は `~/Library/Application Support/SnapOtter/shell.json` に、保存されたブラウザーデータ（署名、テンプレート、エディターの自動保存）は `~/Library/WebKit/com.snapotter.desktop` にあります。

SnapOtter が確認するのは、ディスクイメージではなく Mac の空き容量です。実際に不足するのはそちらだからです。空きが 5 GB を下回ると警告を表示します。2 GB を下回ると、書き込みが失敗し始める前に VM を停止し、空き容量を確保して **Try again** を選ぶと再び起動します。

## バックアップ {#backups}

SnapOtter は `vm/` フォルダーを Time Machine の対象から除外しているため、保存したライブラリはバックアップされません。残したいものはダウンロードするか、別の方法でコピーしてください。

## ネットワーク {#network}

仮想マシンはインターネットに接続できます。AI モデルのダウンロードに必要なためです。Mac の外部から SnapOtter にアクセスすることはできません。

## アップデート {#updates}

SnapOtter は、起動の 1 分後に `dl.snapotter.com` で新しいバージョンを確認し、その後は 1 日に 1 回確認します。リクエストに識別子は含まれず、分析とは別の仕組みです。SnapOtter メニューの **Check for Updates Automatically** で無効にでき、**Check for Updates…** からはいつでも手動で確認できます。新しいバージョンがある場合、SnapOtter はダウンロードの前に確認します。ダウンロードの署名を確認し、アプリを置き換えて再起動します。ジョブやアップロードなど、処理がまだ実行中の場合は、再起動の前にもう一度確認します。

## 保存場所 {#where-things-live}

| 内容 | 場所 |
|---|---|
| アプリ | `/Applications/SnapOtter.app` |
| ランタイム、ファイル、設定 | `~/Library/Application Support/SnapOtter/`（ディスクイメージは `vm/` フォルダー内） |
| ログ | `~/Library/Application Support/SnapOtter/logs/` |

## トラブルシューティング {#troubleshooting}

- 初回起動時の **"SnapOtter can't be opened"**: [Gatekeeper](#gatekeeper) を参照してください。
- **"Port 1349 is in use"**: そのポートを使っているプログラムを閉じて **Try again** をクリックするか、**Use a different port** をクリックしてください。ポートを変えると、テーマ、言語、保存した署名、エディターの自動保存など、ウィンドウが保持している設定がリセットされます。
- **それ以外の場合**: エラーカードには、ユーザー名とホームフォルダーを含めない **Copy diagnostics** と、ランタイムをもう一度ダウンロードしてファイルは残す **Repair runtime** があります。

## アンインストール {#uninstall}

1. SnapOtter を終了します。
2. Applications から SnapOtter をゴミ箱にドラッグします。
3. データも削除するには、アプリをゴミ箱にドラッグする前に SnapOtter メニューの **SnapOtter のデータを削除…** を選択するか、終了後に `~/Library/Application Support/SnapOtter`、`~/Library/WebKit/com.snapotter.desktop`、`~/Library/Caches/com.snapotter.desktop`、`~/Library/Preferences/com.snapotter.desktop.plist` を削除してください。アプリをゴミ箱に入れるだけでは、データは残ります。
