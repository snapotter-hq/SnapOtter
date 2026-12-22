---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: bb1057a5eaee
i18n_hash_version: 2
---
# Windows용 SnapOtter {#snapotter-for-windows}

SnapOtter 데스크톱 앱은 Docker 이미지와 같은 도구를 Docker 없이 내 PC에서 실행합니다. Windows에 포함된 Windows Subsystem for Linux인 WSL 2 안에서 SnapOtter를 실행하며, 이와 통신할 수 있는 것은 SnapOtter 창뿐입니다. 64비트 Intel 및 AMD PC용으로 빌드되었고 Windows 10 22H2(빌드 19045)에서 테스트했습니다.

## 요구 사항 {#requirements}

- x64 PC의 Windows 11, 또는 Windows 10 버전 2004(빌드 19041) 이상. Arm 기반 Windows는 아직 지원하지 않습니다.
- WSL 2. 설치되어 있지 않으면 SnapOtter가 설치를 제안합니다([첫 실행](#first-run) 참고).
- 하드웨어 가상화 켜짐(Intel VT-x 또는 AMD-V). 대부분의 PC는 이미 켜져 있습니다.
- 첫 설정을 위한 약 16 GB의 디스크 여유 공간: 2.7 GB 다운로드, 풀었을 때의 8.4 GB, 작업용 여유 5 GB.
- 8 GB 이상의 RAM. 텍스트 인식(OCR)과 AI 도구를 사용하려면 WSL이 4.5 GB 이상을 가져야 합니다.

## 설치 {#install}

1. [다운로드 페이지](https://snapotter.com/download)에서 설치 프로그램을 내려받아(직접 링크: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) 엽니다. 현재 사용자에게만 설치되며 관리자 권한을 요구하지 않습니다.
2. 시작 메뉴에서 SnapOtter를 엽니다.

### SmartScreen {#smartscreen}

설치 프로그램은 Azure Artifact Signing으로 서명되어 있습니다. Windows SmartScreen은 게시자별, 파일별로 평판을 쌓기 때문에 새 릴리스가 나온 지 얼마 안 되었을 때는 "Windows가 PC를 보호했습니다" 또는 "인식할 수 없는 앱"이라고 표시될 수 있습니다. 그런 경우 설치 프로그램을 마우스 오른쪽 버튼으로 클릭해 **Properties**를 열고, **Digital Signatures** 탭에서 서명이 유효하고 서명자가 CHOCOLATE WAFERS GENERAL TRADING PTE. LTD.인지 확인하세요. 그런 다음 **More info**와 **Run anyway**를 선택합니다. 파일이 우리가 게시한 것이 맞는지 확실히 하려면 먼저 [다운로드를 확인](#verify)하세요.

### 다운로드 확인 {#verify}

각 릴리스에는 설치 파일 옆에 `SHA256SUMS` 파일이 있습니다. 다운로드 페이지는 버전이 붙은 설치 프로그램으로 연결되며, 그 이름은 체크섬 파일과 일치합니다. PowerShell에서:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

결과를 `SHA256SUMS`에 있는 해당 파일의 줄과 비교하세요. 체크섬 파일은 [minisign](https://jedisct1.github.io/minisign/)(`SHA256SUMS.minisig`)으로도 서명되어 있으며, 공개 키는 저장소의 [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json)에 있는 `current`를 base64 디코딩한 값의 두 번째 줄입니다.

## 첫 실행 {#first-run}

처음 실행하면 PC를 확인한 다음 SnapOtter 런타임(약 2.7 GB)을 내려받고, 서명과 체크섬을 확인한 뒤 풉니다. 테스트용 노트북(RAM 16 GB의 Intel Core i7-8550U)에서는 빠른 로컬 네트워크 환경에서 첫 실행 전체에 약 4분이 걸렸습니다. 대부분은 다운로드 속도에 따라 달라집니다.

앱은 새 버전을 확인합니다. SnapOtter 메뉴에서 끌 수 있습니다([Updates](#updates) 참고).

설정 화면에 **Share anonymous usage and crash reports** 체크박스가 있습니다. 파일 이름, 파일 내용, 개인 정보는 전송되지 않으며, 나중에 Settings에서 바꿀 수 있습니다.

WSL이 아직 설치되어 있지 않으면 SnapOtter가 **Install WSL** 카드를 표시합니다. 설치하려면 관리자 권한 승인이 필요하고, 이후 다시 시작해야 합니다. **Restart now**를 선택하거나, 직접 다시 시작하려면 **Later**를 선택하세요. 다시 로그인하면 SnapOtter가 다시 열리고 중단한 곳에서 이어서 진행합니다.

## 시작과 종료 {#startup-and-shutdown}

설정을 마치면 테스트용 노트북에서 약 30초 만에 SnapOtter를 사용할 수 있습니다. 창을 닫으면 약 5초 안에 모든 것이 깔끔하게 멈춥니다.

## 파일 열기 {#open-files}

SnapOtter는 도구가 지원하는 파일 형식에 대해 Windows의 **Open With** 메뉴에 나타납니다. 지원되는 파일을 이 방식으로 열면 SnapOtter 창이 앞으로 나오고 파일이 알맞은 도구에 로드됩니다. SnapOtter가 이미 실행 중인 경우에도 마찬가지입니다. SnapOtter 창에 파일을 끌어다 놓으면 열린 도구의 업로드 영역에 추가됩니다.

## 메모리와 AI 도구 {#memory-and-ai}

WSL에는 모든 Linux 배포판과 Docker Desktop이 함께 쓰는 메모리 제한이 하나 있습니다. 이 제한은 `%USERPROFILE%\.wslconfig`에서 설정하며, 기본값은 RAM의 절반입니다. WSL의 메모리가 4.5 GB 미만이면 SnapOtter는 OCR과 AI 도구가 실행되지 않는다는 카드를 표시합니다. 다음 중에서 선택할 수 있습니다:

- **WSL이 메모리를 더 쓰게 하기.** SnapOtter는 WSL이 다시 시작된다는 점을 이해했다는 체크박스를 선택한 경우에만 `.wslconfig`를 변경합니다. 이 재시작으로 다른 Linux 배포판과 Docker Desktop이 잠시 멈춥니다. SnapOtter는 먼저 그 파일의 백업을 옆에 저장합니다(`.wslconfig.snapotter-<time>.bak`).
- **OCR과 AI 없이 계속하기.** 나머지는 모두 동작합니다.

직접 바꾸려면 `%USERPROFILE%\.wslconfig`의 `[wsl2]` 아래에 `memory=`를 설정한 다음 `wsl --shutdown`를 실행하세요:

```ini
[wsl2]
memory=6GB
```

WSL이 12 GB를 쓸 수 있었던 16 GB 테스트용 노트북에서 OCR이 동작했습니다.

## Windows에서 보이는 것 {#what-youll-see}

- **SnapOtter**라는 Linux 배포판이 Windows Terminal의 프로필 목록과 파일 탐색기의 **Linux** 아래에 나타납니다. 이 배포판에 SnapOtter 런타임과 내 파일이 들어 있습니다. 그대로 두세요. 삭제하면 SnapOtter 라이브러리도 삭제됩니다.
- SnapOtter는 자기 배포판에만 손댑니다. 메모리 카드에서 동의한 WSL 재시작을 제외하면 다른 배포판을 시작하거나 멈추거나 변경하지 않습니다.
- 이 배포판은 C: 드라이브에 접근하거나 Windows 프로그램을 실행할 수 없습니다. SnapOtter가 둘 다 꺼 둡니다.

## 디스크 공간 {#disk-space}

SnapOtter 배포판은 모든 것을 가상 디스크 하나(`%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx`)에 보관하며, 이 디스크는 SnapOtter를 사용하면서 커집니다. SnapOtter는 이 디스크를 스파스(sparse)로 표시하므로, 그 안의 파일을 삭제하면 Windows가 공간을 돌려받습니다. 다만 WSL은 디스크가 사용 중이 아닐 때만 이를 허용하므로, 다른 배포판이나 Docker Desktop이 WSL을 계속 실행 중이면 WSL이 처음으로 다른 용도로 쓰이지 않는 상태가 되었을 때 이루어집니다. WSL은 스파스 디스크를 실험적 기능으로 분류합니다.

## 업데이트 {#updates}

SnapOtter는 시작하고 1분 뒤에 `dl.snapotter.com`에서 새 버전을 확인하고, 이후 하루에 한 번 확인합니다. 요청에는 식별자가 없으며 분석과는 별개입니다. SnapOtter 메뉴의 **Check for Updates Automatically**로 끌 수 있고, **Check for Updates…**로 언제든 직접 확인할 수 있습니다. 새 버전이 있으면 SnapOtter는 내려받기 전에 먼저 묻습니다. 내려받은 파일의 서명을 확인하고 설치 프로그램을 실행하며, 끝나면 SnapOtter가 다시 시작됩니다. 작업이나 업로드처럼 아직 실행 중인 것이 있으면 먼저 한 번 더 묻습니다. 라이브러리는 SnapOtter 배포판에 그대로 남습니다.

## 디스크 공간 부족 {#low-disk}

SnapOtter는 데이터가 있는 드라이브의 여유 공간을 확인합니다. 5 GB 미만이면 경고를 표시합니다. 2 GB 미만이면 쓰기가 실패하기 시작하기 전에 런타임을 멈추고, 공간을 확보한 뒤 **Try again**을 선택하면 다시 시작합니다.

## 파일 위치 {#where-things-live}

| 항목 | 위치 |
|---|---|
| 앱, 로그, 설정 | `%LOCALAPPDATA%\SnapOtter\` |
| 런타임과 내 파일 | `%LOCALAPPDATA%\SnapOtter\wsl\`에 있는 WSL 디스크 |
| 앱에서 내려받은 파일 | 다운로드 폴더 |

## 보호하는 것과 보호하지 않는 것 {#security-limits}

- 앱을 사용할 수 있는 것은 SnapOtter 자체 창뿐입니다. 앱은 `127.0.0.1`에서만 연결을 받고, 브라우저의 웹 페이지에서 오는 요청을 거부하며, 실행할 때마다 새 세션 키를 발급합니다.
- PC의 다른 Windows 사용자 계정은 그 키 없이는 사용할 수 없으며, WSL 배포판은 만든 사용자의 소유입니다.
- 내 사용자 권한으로 실행하는 다른 프로그램은 막지 못합니다. 그런 프로그램은 이미 내 파일을 읽을 수 있고 `wsl -d SnapOtter`로 SnapOtter 배포판을 열 수 있어서, 런타임, 라이브러리, 실행 중인 앱의 세션 키, 데이터베이스 비밀번호에 접근할 수 있습니다.

## 문제 해결 {#troubleshooting}

- 설치 프로그램을 열 때 **"Windows protected your PC"**: [SmartScreen](#smartscreen)을 참고하세요.
- **"Update Windows to run SnapOtter"**: SnapOtter에는 Windows 10 버전 2004(빌드 19041) 이상이 필요합니다. 최신 Windows 업데이트를 설치한 다음 SnapOtter를 다시 여세요.
- **"SnapOtter doesn't run on Windows on Arm yet"**: 앱에는 x64 PC가 필요합니다. 다른 컴퓨터에서 [Docker](/ko/guide/getting-started)로 SnapOtter를 실행할 수는 있습니다.
- **"Turn on virtualization to run SnapOtter"**: PC의 펌웨어 설정으로 다시 시작하고(전원을 켠 직후 F2, F10, Del 또는 Esc인 경우가 많습니다), Intel Virtualization Technology(VT-x), AMD-V 또는 SVM Mode를 켠 다음 SnapOtter를 다시 여세요. 이미 켜져 있다면 "Windows 기능 켜기/끄기"를 열어 Virtual Machine Platform이 선택되어 있는지 확인하세요.
- 다시 시작한 뒤에도 **"WSL still isn't ready"**: 관리자 권한으로 PowerShell을 열고 `wsl --install --no-distribution`를 실행한 다음, Windows가 요청하면 다시 시작하고 SnapOtter를 다시 여세요.
- **"WSL localhost forwarding is off"**: `%USERPROFILE%\.wslconfig`에 `localhostForwarding=false`가 있어서 창이 WSL 안의 SnapOtter에 연결할 수 없습니다. 아래 줄로 바꾸고 `wsl --shutdown`를 실행한 다음 **Check again**을 선택하세요.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: [메모리와 AI 도구](#memory-and-ai)를 참고하세요.
- **"Port 1349 is in use"**: 해당 포트를 사용하는 프로그램을 닫고 **Try again**을 클릭하거나, **Use a different port**를 클릭하세요. 포트를 바꾸면 테마, 언어, 저장한 서명, 편집기 자동 저장 등 창이 기억하는 환경설정이 초기화됩니다.
- **그 밖의 경우**: 오류 카드에는 사용자 이름과 홈 폴더를 제외하는 **Copy diagnostics**와, 런타임을 다시 내려받고 내 파일은 유지하는 **Repair runtime**이 있습니다.

## 제거 {#uninstall}

앱이 설치된 상태에서 런타임, 파일, 설정을 제거하려면 SnapOtter 메뉴에서 **SnapOtter 데이터 삭제…**를 선택합니다. 확인을 요청한 뒤 SnapOtter를 중지하고 SnapOtter 배포판과 그 디스크를 삭제하며 설정 화면을 다시 엽니다. 다른 배포판은 건드리지 않습니다.

**Settings > Apps**를 열고 **SnapOtter**를 선택한 다음 **Uninstall**을 선택합니다. 제거 프로그램이 애플리케이션 데이터를 삭제할지 묻습니다:

- 라이브러리를 유지하려면 체크박스를 선택하지 않은 채로 두세요. SnapOtter 배포판과 그 디스크는 남으며, SnapOtter를 다시 설치하면 그대로 이어서 사용합니다.
- 모두 삭제하려면 체크박스를 선택하세요. SnapOtter 배포판과 그 디스크를 포함해 전부 제거됩니다. 다른 배포판은 건드리지 않습니다.