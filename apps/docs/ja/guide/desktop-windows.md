---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: 651fd1348056
i18n_hash_version: 2
---
# Windows 版 SnapOtter {#snapotter-for-windows}

SnapOtter のデスクトップアプリは、Docker イメージと同じツールを、Docker なしで自分の PC 上で実行します。Windows に付属する Windows Subsystem for Linux である WSL 2 の中で SnapOtter を動かし、そこと通信できるのは SnapOtter のウィンドウだけです。64 ビットの Intel および AMD の PC 向けにビルドされており、Windows 10 22H2（ビルド 19045）でテスト済みです。

## 要件 {#requirements}

- x64 PC 上の Windows 11、または Windows 10 バージョン 2004（ビルド 19041）以降。Arm 版 Windows にはまだ対応していません。
- WSL 2。インストールされていない場合は、SnapOtter がインストールを提案します（[初回起動](#first-run)を参照）。
- ハードウェア仮想化が有効であること（Intel VT-x または AMD-V）。ほとんどの PC では最初から有効です。
- 初回セットアップ用に約 16 GB のディスク空き容量: 2.7 GB のダウンロード、展開後の 8.4 GB、作業用の 5 GB の余裕です。
- 8 GB 以上の RAM。テキスト認識（OCR）と AI ツールを使うには、WSL に 4.5 GB 以上が必要です。

## インストール {#install}

1. [ダウンロードページ](https://snapotter.com/download)からインストーラーをダウンロードし（直接リンク: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`）、開きます。インストールは現在のユーザーだけが対象で、管理者権限は求められません。
2. スタートメニューから SnapOtter を開きます。

### SmartScreen {#smartscreen}

インストーラーは Azure Artifact Signing で署名されています。Windows SmartScreen は発行元ごと、ファイルごとに評判を蓄積するため、新しいリリースの間は「Windows によって PC が保護されました」や「認識されないアプリ」と表示されることがあります。その場合は、インストーラーを右クリックして **Properties** を開き、**Digital Signatures** タブで署名が有効で、署名者が CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. であることを確認してください。そのうえで **More info** と **Run anyway** を選びます。ファイルが当社の公開したものであることを確かめるには、先に[ダウンロードを検証](#verify)してください。

### ダウンロードの検証 {#verify}

各リリースには、インストーラーと並んで `SHA256SUMS` ファイルがあります。ダウンロードページにはバージョン付きのインストーラーへのリンクがあり、その名前はチェックサムファイルと一致します。PowerShell で次を実行します:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

結果を、`SHA256SUMS` にあるそのファイルの行と比較してください。チェックサムファイルは [minisign](https://jedisct1.github.io/minisign/)（`SHA256SUMS.minisig`）でも署名されており、公開鍵は、リポジトリ内の [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) にある `current` を base64 デコードした値の 2 行目です。

## 初回起動 {#first-run}

初回起動では、PC を確認してから、SnapOtter のランタイム（約 2.7 GB）をダウンロードし、署名とチェックサムを確認して展開します。当社のテスト用ノート PC（RAM 16 GB の Intel Core i7-8550U）では、高速なローカルネットワークで初回起動全体に約 4 分かかりました。所要時間の大部分はダウンロード速度で決まります。

アプリは新しいバージョンを確認します。SnapOtter メニューで無効にできます（[Updates](#updates) を参照）。

セットアップ画面には **Share anonymous usage and crash reports** のチェックボックスがあります。ファイル名、ファイルの内容、個人情報は送信されず、あとから Settings で変更できます。

WSL がまだインストールされていない場合、SnapOtter は **Install WSL** カードを表示します。インストールには管理者の許可が必要で、そのあと再起動が必要です。**Restart now** を選ぶか、自分で再起動する場合は **Later** を選んでください。再びサインインすると SnapOtter がもう一度開き、中断したところから続行します。

## 起動と終了 {#startup-and-shutdown}

セットアップ後、テスト用ノート PC では約 30 秒で SnapOtter が使える状態になります。ウィンドウを閉じると、約 5 秒ですべてが安全に停止します。

## ファイルを開く {#open-files}

SnapOtter は、ツールが対応するファイル形式について Windows の **Open With** メニューに表示されます。対応するファイルをこの方法で開くと、SnapOtter のウィンドウが手前に表示され、ファイルが対応するツールに読み込まれます。SnapOtter がすでに実行中の場合も同様です。SnapOtter のウィンドウにファイルをドラッグすると、開いているツールのアップロード領域に入ります。

## メモリと AI ツール {#memory-and-ai}

WSL のメモリ上限は 1 つで、すべての Linux ディストリビューションと Docker Desktop で共有されます。上限は `%USERPROFILE%\.wslconfig` で設定し、デフォルトでは RAM の半分です。WSL のメモリが 4.5 GB 未満の場合、SnapOtter は OCR と AI ツールが動作しないことを知らせるカードを表示します。次のどちらかを選べます:

- **WSL にもっとメモリを使わせる。** SnapOtter が `.wslconfig` を変更するのは、WSL が再起動されることを理解したというチェックボックスをオンにした場合だけです。この再起動により、他の Linux ディストリビューションと Docker Desktop が一時的に停止します。SnapOtter は先に、ファイルのバックアップをその隣に保存します（`.wslconfig.snapotter-<time>.bak`）。
- **OCR と AI なしで続行する。** それ以外はすべて動作します。

自分で変更するには、`%USERPROFILE%\.wslconfig` の `[wsl2]` に `memory=` を設定してから、`wsl --shutdown` を実行します:

```ini
[wsl2]
memory=6GB
```

OCR は、WSL が 12 GB を使えた 16 GB のテスト用ノート PC で動作しました。

## Windows での見え方 {#what-youll-see}

- **SnapOtter** という名前の Linux ディストリビューションが、Windows Terminal のプロファイル一覧と、エクスプローラーの **Linux** の下に表示されます。ここに SnapOtter のランタイムとファイルが入っています。そのままにしておいてください。削除すると SnapOtter のライブラリも削除されます。
- SnapOtter が操作するのは、自分専用のディストリビューションだけです。メモリのカードで同意した WSL の再起動を除き、他のディストリビューションの起動、停止、変更は行いません。
- このディストリビューションは C: ドライブにアクセスできず、Windows のプログラムも起動できません。SnapOtter がどちらも無効にしています。

## ディスク容量 {#disk-space}

SnapOtter のディストリビューションは、すべてを 1 つの仮想ディスク `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx` に保存し、SnapOtter を使うにつれてそのサイズが増えます。SnapOtter はこのディスクをスパースに設定するため、中のファイルを削除すると Windows に容量が戻ります。ただし WSL がこれを許すのはディスクが使用中でないときだけなので、別のディストリビューションや Docker Desktop が WSL を動かし続けている場合は、WSL が初めてほかに使われていない状態になったときに実行されます。WSL はスパースディスクを実験的な機能としています。

## アップデート {#updates}

SnapOtter は、起動の 1 分後に `dl.snapotter.com` で新しいバージョンを確認し、その後は 1 日に 1 回確認します。リクエストに識別子は含まれず、分析とは別の仕組みです。SnapOtter メニューの **Check for Updates Automatically** で無効にでき、**Check for Updates…** からはいつでも手動で確認できます。新しいバージョンがある場合、SnapOtter はダウンロードの前に確認します。ダウンロードの署名を確認してインストーラーを実行し、完了すると SnapOtter が再び起動します。ジョブやアップロードなど、処理がまだ実行中の場合は、先にもう一度確認します。ライブラリは SnapOtter のディストリビューションに残ります。

## ディスク空き容量の不足 {#low-disk}

SnapOtter は、データを保存しているドライブの空き容量を確認します。5 GB を下回ると警告を表示します。2 GB を下回ると、書き込みが失敗し始める前にランタイムを停止し、空き容量を確保して **Try again** を選ぶと再び起動します。

## 保存場所 {#where-things-live}

| 内容 | 場所 |
|---|---|
| アプリ、ログ、設定 | `%LOCALAPPDATA%\SnapOtter\` |
| ランタイムとファイル | `%LOCALAPPDATA%\SnapOtter\wsl\` にある WSL ディスク |
| アプリからダウンロードしたファイル | ダウンロードフォルダー |

## 守るもの、守らないもの {#security-limits}

- アプリを使えるのは SnapOtter 自身のウィンドウだけです。アプリは `127.0.0.1` のみで待ち受け、ブラウザー上のウェブページからのリクエストを拒否し、起動のたびに新しいセッションキーを発行します。
- PC 上の他の Windows ユーザーアカウントは、そのキーなしでは使えません。また、WSL のディストリビューションは作成したユーザーのものです。
- 自分のユーザーとして実行している他のプログラムに対する防御はありません。それらはすでにあなたのファイルを読み取れるうえ、`wsl -d SnapOtter` で SnapOtter のディストリビューションを開けるため、ランタイム、ライブラリ、実行中のアプリのセッションキー、データベースのパスワードにアクセスできます。

## トラブルシューティング {#troubleshooting}

- インストーラーを開いたときの **"Windows protected your PC"**: [SmartScreen](#smartscreen) を参照してください。
- **"Update Windows to run SnapOtter"**: SnapOtter には Windows 10 バージョン 2004（ビルド 19041）以降が必要です。最新の Windows 更新プログラムをインストールしてから、もう一度 SnapOtter を開いてください。
- **"SnapOtter doesn't run on Windows on Arm yet"**: アプリには x64 PC が必要です。別のコンピューターで [Docker](/ja/guide/getting-started) を使えば、SnapOtter を実行できます。
- **"Turn on virtualization to run SnapOtter"**: PC のファームウェア設定で再起動し（電源投入直後に F2、F10、Del、Esc のいずれかであることが多いです）、Intel Virtualization Technology（VT-x）、AMD-V、または SVM Mode をオンにしてから、もう一度 SnapOtter を開いてください。すでにオンの場合は、「Windows の機能の有効化または無効化」を開き、Virtual Machine Platform にチェックが入っているか確認してください。
- 再起動後も **"WSL still isn't ready"**: 管理者として PowerShell を開き、`wsl --install --no-distribution` を実行します。Windows から求められたら再起動し、もう一度 SnapOtter を開いてください。
- **"WSL localhost forwarding is off"**: `%USERPROFILE%\.wslconfig` に `localhostForwarding=false` があるため、ウィンドウが WSL 内の SnapOtter に接続できません。次の行に変更し、`wsl --shutdown` を実行してから、**Check again** を選んでください。

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: [メモリと AI ツール](#memory-and-ai)を参照してください。
- **"Port 1349 is in use"**: そのポートを使っているプログラムを閉じて **Try again** をクリックするか、**Use a different port** をクリックしてください。ポートを変えると、テーマ、言語、保存した署名、エディターの自動保存など、ウィンドウが保持している設定がリセットされます。
- **それ以外の場合**: エラーカードには、ユーザー名とホームフォルダーを含めない **Copy diagnostics** と、ランタイムをもう一度ダウンロードしてファイルは残す **Repair runtime** があります。

## アンインストール {#uninstall}

アプリをインストールしたままランタイム、ファイル、設定を削除するには、SnapOtter メニューの **SnapOtter のデータを削除…** を選択します。確認を求め、SnapOtter を停止し、SnapOtter のディストリビューションとそのディスクを削除して、セットアップ画面を再び開きます。他のディストリビューションには影響しません。

**Settings > Apps** を開き、**SnapOtter** を選んで **Uninstall** を選択します。アンインストーラーは、アプリケーションデータを削除するかどうかを尋ねます:

- ライブラリを残すには、チェックボックスをオフのままにします。SnapOtter のディストリビューションとそのディスクは残り、SnapOtter を再インストールすると再び使われます。
- すべて削除するには、チェックボックスをオンにします。SnapOtter のディストリビューションとそのディスクも削除されます。他のディストリビューションには影響しません。