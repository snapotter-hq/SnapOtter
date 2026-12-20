---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 880093777d61
i18n_hash_version: 2
---
# Linux용 SnapOtter {#snapotter-for-linux}

SnapOtter 데스크톱 앱은 Docker 이미지와 같은 도구를 Docker 없이 내 컴퓨터에서 실행합니다. 64비트 Intel 및 AMD Linux용으로 빌드되었고 Ubuntu 24.04에서 테스트했습니다.

## 설치 {#install}

설치 방법은 세 가지이며 모두 같은 앱입니다. `.deb`와 AppImage는 [다운로드 페이지](https://snapotter.com/download)에서 받을 수 있고, 직접 링크는 `https://dl.snapotter.com/latest/snapotter_amd64.deb`와 `https://dl.snapotter.com/latest/SnapOtter.AppImage`입니다. 아래 예시에는 버전 번호가 들어 있으니, 저장한 파일의 이름으로 바꿔 사용하세요.

- **`.deb` (권장)**: Ubuntu, Debian 및 그 파생 배포판용:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **apt 저장소**: `apt upgrade`로 SnapOtter를 최신 상태로 유지하려는 경우에 사용합니다. 선택 사항이며, `.deb`를 설치해도 저장소는 추가되지 않습니다. Ubuntu 24.04, Debian 12 이상에서:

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

  `Signed-By`가 이 키를 이 하나의 소스에만 연결하므로, 키는 이 저장소만 보증합니다. 저장소 사용을 중단하려면 `/etc/apt/sources.list.d/snapotter.sources`와 `/etc/apt/keyrings/snapotter.asc`를 삭제하세요.

- **AppImage**: 다른 배포판용입니다. 실행 권한을 주고 실행합니다:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  `No suitable fusermount binary found`라는 메시지가 나오면 FUSE 3를 설치하세요(Ubuntu에서는 `sudo apt install fuse3`). 또는 `--appimage-extract-and-run` 옵션으로 실행할 수 있는데, 이 경우 시작할 때마다 약 270 MB가 `/tmp`에 풀립니다.

## 첫 실행 {#first-run}

처음 실행하면 SnapOtter 런타임(약 2.5 GB)을 내려받고, 서명과 체크섬을 확인한 뒤 약 7.5 GB로 풉니다. 여유 공간이 약 15 GB 필요합니다. 이후 실행은 몇 초면 끝나며 네트워크가 필요 없습니다.

앱은 새 버전을 확인합니다. SnapOtter 메뉴에서 끌 수 있습니다([Updates](#updates) 참고).

설정 화면에 **Share anonymous usage and crash reports** 체크박스가 있습니다. 파일 이름, 파일 내용, 개인 정보는 전송되지 않으며, 나중에 Settings에서 바꿀 수 있습니다.

### 한 번만 필요한 권한(Ubuntu 24.04 이상의 AppImage) {#sandbox-permission}

SnapOtter는 샌드박스(bubblewrap 프로젝트의 `bwrap`) 안에서 파일을 처리합니다. Ubuntu 24.04 이상은 필요한 종류의 샌드박스를 제한하므로, 이를 허용하는 단계가 필요합니다.

- `.deb`에는 `bwrap`의 자체 사본이 `/usr/lib/snapotter/bwrap`에, AppArmor 프로파일이 `/usr/share/snapotter/snapotter-bwrap.apparmor`에 들어 있습니다. 샌드박스를 제한하는 시스템(Ubuntu 24.04 이상)에서는 패키지가 프로파일을 `/etc/apparmor.d/snapotter-bwrap`에 복사하고 불러옵니다.
- AppImage는 스스로 시스템 전체에 파일을 설치할 수 없으므로 한 번 물어봅니다. **Add the permission**을 클릭하고 비밀번호를 입력하세요. 터미널에서는 다음 명령으로 같은 작업을 할 수 있습니다:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  이 명령은 `pkexec`를 사용해 `bwrap` 사본을 `/usr/local/lib/snapotter/bwrap`에 두고, 이 시스템의 AppArmor가 프로파일을 허용하면 `/etc/apparmor.d/snapotter-bwrap-local`에 설치합니다. 프로파일은 그 파일 하나만 지정하므로 `/usr/bin/bwrap`의 제한은 이전과 같습니다.

샌드박스를 제한하지 않는 배포판에서는 두 단계 모두 필요 없습니다.

## 파일 열기 {#open-files}

SnapOtter는 도구가 지원하는 파일 형식에 대해 파일 관리자의 **Open With** 메뉴에 나타납니다. 지원되는 파일을 이 방식으로 열거나 명령줄에서 `snapotter <file>` 또는 `./SnapOtter-<version>.AppImage <file>`로 전달하면 실행 중인 창이 앞으로 나오고 파일이 알맞은 도구에 로드됩니다. SnapOtter 창에 파일을 끌어다 놓으면 열린 도구의 업로드 영역에 추가됩니다.

## 다운로드 확인 {#verify}

각 릴리스에는 설치 파일 옆에 `SHA256SUMS` 파일이 있고, `.deb`와 AppImage에는 minisign 서명이 있습니다. 체크섬 파일에는 버전이 붙은 파일 이름이 나열되므로(`latest/` 별칭이 아니라 `snapotter_<version>_amd64.deb`), [다운로드 페이지](https://snapotter.com/download)의 버전이 붙은 링크를 사용하세요.

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

체크섬 파일 자체를 확인하려면 [minisign](https://jedisct1.github.io/minisign/)을 설치하고 다음을 실행하세요:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

공개 키는 저장소의 [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json)에 있는 `current`를 base64 디코딩한 값의 두 번째 줄입니다. 앱도 같은 키로 런타임과 업데이트를 확인합니다. `.deb`나 AppImage도 `<file>.minisig`를 사용해 같은 방법으로 직접 확인할 수 있습니다.

## 업데이트 {#updates}

SnapOtter는 시작하고 1분 뒤에 `dl.snapotter.com`에서 새 버전을 확인하고, 이후 하루에 한 번 확인합니다. 요청에는 식별자가 없으며 분석과는 별개입니다. SnapOtter 메뉴의 **Check for Updates Automatically**로 끌 수 있고, **Check for Updates…**로 언제든 직접 확인할 수 있습니다. 새 버전이 있으면 SnapOtter는 내려받기 전에 먼저 묻습니다. AppImage는 스스로 업데이트합니다. SnapOtter가 내려받은 파일의 서명을 확인하고 AppImage 파일을 교체한 뒤 다시 시작하며, 작업이 아직 실행 중이면 먼저 한 번 더 묻습니다. `.deb`로 설치한 경우에는 root 권한 없이 스스로 교체할 수 없으므로, SnapOtter가 새 버전이 있음을 알리고 다운로드 페이지를 엽니다.

## 파일 위치 {#where-things-live}

| 항목 | 위치 |
|---|---|
| 런타임, 내 파일, 설정 | `~/.local/share/snapotter/` (내 파일과 데이터베이스는 `data/` 폴더에 있음) |
| 로그 | `~/.local/share/snapotter/logs/` |
| 앱에서 내려받은 파일 | 다운로드 폴더 |

`XDG_DATA_HOME`가 설정되어 있으면 폴더는 대신 `$XDG_DATA_HOME/snapotter/`입니다.

## 디스크 공간 부족 {#low-disk}

SnapOtter는 데이터가 있는 곳의 여유 공간을 살핍니다. 5 GB 미만이면 경고를 표시합니다. 2 GB 미만이면 쓰기가 실패하기 시작하기 전에 런타임을 멈추고, 공간을 확보한 뒤 **Try again**을 선택하면 다시 시작합니다.

## GPU {#gpu}

GPU 사용은 기본적으로 켜져 있습니다. NVIDIA 드라이버가 설치되어 있으면 SnapOtter가 AI 도구에 GPU를 자동으로 넘기고, 없으면 CPU에서 실행합니다. CPU를 강제하려면 SnapOtter를 종료하고 `~/.local/share/snapotter/shell.json`에 `"gpu": "off"`를 설정한 뒤 다시 시작하세요.

## 샌드박스가 보호하는 것과 보호하지 않는 것 {#sandbox-limits}

- 앱을 사용할 수 있는 것은 SnapOtter 자체 창뿐입니다. 앱은 `127.0.0.1`에서만 연결을 받고, 브라우저의 웹 페이지에서 오는 요청을 거부하며, 실행할 때마다 새 세션 키를 발급합니다.
- 런타임은 샌드박스 안에서 읽기 전용이므로, 악의적인 파일이 이후에 열리는 파일을 처리하는 프로그램을 바꿀 수 없습니다.
- 내 사용자 권한으로 실행하는 다른 프로그램은 막지 못합니다. 그런 프로그램은 이미 내 파일을 읽을 수 있습니다. 실행 중인 앱의 세션 키(`/proc/<pid>/environ`에서)와 `~/.local/share/snapotter/data/.embedded-db-secrets`에 있는 데이터베이스 비밀번호도 읽을 수 있습니다.
- 샌드박스의 프로세스는 내 사용자의 그룹 소속을 유지합니다. 이것이 의미가 있는 것은 샌드박스가 호스트와 공유하는 `/sys`와 `resolv.conf`의 읽기 전용 보기뿐입니다.

## 문제 해결 {#troubleshooting}

- **"The sandbox permission is missing"**(`.deb`): `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap`를 실행하거나 패키지를 다시 설치하세요.
- **"The permission couldn't be added"**(AppImage): 다시 시도하고, polkit 인증 에이전트가 실행 중인지 확인하세요. `pkexec`는 인증 에이전트가 없으면 비밀번호를 물어볼 수 없습니다.
- **"Port 1349 is in use"**: 해당 포트를 사용하는 프로그램을 닫고 **Try again**을 클릭하거나, **Use a different port**를 클릭하세요. 포트를 바꾸면 테마, 언어, 저장한 서명, 편집기 자동 저장 등 창이 기억하는 환경설정이 초기화됩니다.
- **그 밖의 경우**: 오류 카드에는 사용자 이름과 홈 폴더를 제외하는 **Copy diagnostics**와, 런타임을 다시 내려받고 내 파일은 유지하는 **Repair runtime**이 있습니다.

## 제거 {#uninstall}

앱 안에서 런타임, 파일, 설정을 삭제하려면 SnapOtter 메뉴에서 **SnapOtter 데이터 삭제…**를 선택합니다. 확인을 요청한 뒤 SnapOtter를 중지하고 데이터와 창 저장소를 삭제하며 설정 화면을 다시 엽니다.

아래의 두 방법 중 어느 것으로 앱을 제거하든 내 파일은 `~/.local/share/snapotter/`에 남습니다. 필요 없다면 그 폴더를 삭제하세요.

- **`.deb`:** 패키지 이름은 `snapotter`입니다(내려받은 파일은 `snapotter_<version>_amd64.deb`). 다음을 실행하세요:

  ```bash
  sudo apt remove snapotter
  ```

  앱, 함께 들어 있는 `bwrap` 사본, AppArmor 프로파일이 제거됩니다.
- **AppImage:** `--remove-sandbox-helper`로 한 번 실행하세요. 비밀번호를 묻고 나서 `/usr/local/lib/snapotter/bwrap`와 `/etc/apparmor.d/snapotter-bwrap-local`를 삭제합니다. 그런 다음 AppImage 파일을 삭제하세요. 파일을 먼저 삭제하면 이 둘을 지워 줄 것이 없으므로 둘 다 남습니다.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
