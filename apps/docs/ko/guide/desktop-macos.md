---
i18n_source_hash: 62bbbc7af468
i18n_provenance: human
i18n_output_hash: 6c74f0669208
i18n_hash_version: 2
---
# Mac용 SnapOtter {#snapotter-for-mac}

SnapOtter 데스크톱 앱은 Docker 이미지와 같은 도구를 Docker 없이 내 Mac에서 실행합니다. Apple의 Virtualization 프레임워크가 제공하는 작은 Linux 가상 머신 안에서 SnapOtter를 실행하며, 이 가상 머신과 통신할 수 있는 것은 SnapOtter 창뿐입니다. Apple 실리콘(M1 이상)용으로 빌드되었고 macOS 14 이상이 필요합니다. macOS 26에서 테스트했습니다. Intel Mac은 지원하지 않습니다.

## 설치 {#install}

1. [다운로드 페이지](https://snapotter.com/download)에서 디스크 이미지를 내려받아(직접 링크: `https://dl.snapotter.com/latest/SnapOtter.dmg`) 열고, SnapOtter를 Applications로 끌어다 놓습니다.
2. SnapOtter를 엽니다. 처음 실행하면 런타임(약 0.9 GB)을 내려받고, 서명과 체크섬을 확인한 뒤 약 5.1 GB로 풉니다. 테스트용 Mac에서는 내려받은 뒤 풀기에 M2 Max에서 24초, M4 MacBook Air에서 39초가 걸렸습니다. 디스크 여유 공간이 약 11 GB 필요합니다.

앱은 새 버전을 확인합니다. SnapOtter 메뉴에서 끌 수 있습니다([Updates](#updates) 참고).

설정 화면에 **Share anonymous usage and crash reports** 체크박스가 있습니다. 파일 이름, 파일 내용, 개인 정보는 전송되지 않으며, 나중에 Settings에서 바꿀 수 있습니다.

### Gatekeeper {#gatekeeper}

앱은 Apple Developer ID로 서명되고 Apple의 공증(notarization)을 받았으므로 다른 Mac 앱처럼 열립니다. 서명 ID는 "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)"입니다. 확인하려면 `codesign -dv --verbose=2 /Applications/SnapOtter.app`를 실행하고 `Authority`와 `TeamIdentifier` 줄을 읽어 보세요. 인터넷에서 내려받은 앱을 열어도 되는지 macOS가 한 번 확인을 요청할 수 있습니다. 앱을 확인할 수 없다는 메시지가 나오면 다운로드가 손상되었거나 변조되었을 가능성이 큽니다. 삭제하고 다시 내려받은 다음 [확인](#verify)하세요.

### 다운로드 확인 {#verify}

각 릴리스에는 설치 파일 옆에 `SHA256SUMS` 파일이 있습니다. 파일 이름이 체크섬 파일과 일치하도록 다운로드 페이지의 버전이 붙은 링크를 사용하세요:

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

결과를 `SHA256SUMS`에 있는 해당 파일의 줄과 비교하세요. 체크섬 파일은 [minisign](https://jedisct1.github.io/minisign/)(`SHA256SUMS.minisig`)으로도 서명되어 있으며, 공개 키는 저장소의 [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json)에 있는 `current`를 base64 디코딩한 값의 두 번째 줄입니다. 공증은 Apple 자체의 검사이므로 디스크 이미지 자체에는 minisign 서명이 없습니다.

## 시작과 종료 {#startup-and-shutdown}

설정을 마치면 M2 Max에서 완전히 처음 시작할 때 약 6~7초(M4 Air에서는 11초) 만에 SnapOtter를 사용할 수 있고, 최근에 실행한 적이 있으면 약 5~6초(Air에서는 8초) 걸립니다. Cmd+Q로 종료하면 약 3초 안에 모든 것이 깔끔하게 멈춥니다. Mac을 종료하거나 다시 시작할 때도 마찬가지입니다.

전원이 갑자기 꺼지거나 강제로 다시 시작하면 마지막 몇 초 동안의 변경 사항을 잃을 수 있습니다. 조금 전에 끝낸 파일은 안전합니다.

## 파일 열기 {#open-files}

SnapOtter는 도구가 지원하는 파일 형식에 대해 Finder의 **Open With** 메뉴에 나타납니다. 지원되는 파일을 이 방식으로 열거나 `open -a SnapOtter.app <file>`로 열거나 Dock의 SnapOtter 아이콘으로 끌어다 놓으면 창이 앞으로 나오고 파일이 알맞은 도구에 로드됩니다. SnapOtter 창에 파일을 끌어다 놓으면 대신 도구의 드롭 영역이 사용됩니다.

## 메모리와 AI 도구 {#memory-and-ai}

SnapOtter는 가상 머신에 Mac 메모리의 절반을 할당하며, 최소 4.5 GB에서 최대 8 GB입니다:

| 내 Mac | SnapOtter의 VM |
|---|---|
| 8 GB | 4.5 GB |
| 16 GB 이상 | 8 GB |

VM이 사용한 메모리는 SnapOtter를 종료할 때까지 VM에 남아 있습니다. 8 GB Mac에서는 사용을 마치면 SnapOtter를 종료하세요.

AI 도구는 Mac의 프로세서에서 실행됩니다. Apple은 가상 머신이 GPU에 접근하지 못하게 하므로 동작은 하지만 그래픽 카드보다 느리게 실행됩니다. 최고 품질의 텍스트 인식(OCR)은 4.5 GB 크기에서도 동작하므로 지원되는 모든 Mac에서 사용할 수 있습니다.

## 디스크 공간 {#disk-space}

내 파일과 AI 모델은 하나의 디스크 이미지 `~/Library/Application Support/SnapOtter/vm/data.img`에 들어 있습니다. Finder에는 256 GB로 표시되지만 실제로는 SnapOtter가 쓴 만큼만 차지합니다. 정보 가져오기에서 "디스크상 크기"를 확인하세요. 처음 시작한 뒤에는 약 430 MiB이고, OCR 모델을 설치하면 약 860 MiB가 됩니다. SnapOtter에서 파일을 삭제하면 공간이 Mac에 반환됩니다. 저장된 포트와 업데이트 확인 같은 SnapOtter 셸 설정은 `~/Library/Application Support/SnapOtter/shell.json`에 있고, 저장된 브라우저 데이터(서명, 템플릿, 편집기 자동 저장)는 `~/Library/WebKit/com.snapotter.desktop`에 있습니다.

SnapOtter는 디스크 이미지가 아니라 Mac의 여유 공간을 확인합니다. 실제로 부족해지는 쪽이 그쪽이기 때문입니다. 여유 공간이 5 GB 미만이면 경고를 표시합니다. 2 GB 미만이면 쓰기가 실패하기 시작하기 전에 VM을 멈추고, 공간을 확보한 뒤 **Try again**을 선택하면 다시 시작합니다.

## 백업 {#backups}

SnapOtter는 `vm/` 폴더를 Time Machine에서 제외하므로 저장한 라이브러리는 백업되지 않습니다. 보관하려는 항목은 내려받거나 다른 방법으로 복사해 두세요.

## 네트워크 {#network}

가상 머신은 AI 모델을 내려받는 데 필요하므로 인터넷에 접속할 수 있습니다. Mac 밖에서는 아무도 SnapOtter에 접근할 수 없습니다.

## 업데이트 {#updates}

SnapOtter는 시작하고 1분 뒤에 `dl.snapotter.com`에서 새 버전을 확인하고, 이후 하루에 한 번 확인합니다. 요청에는 식별자가 없으며 분석과는 별개입니다. SnapOtter 메뉴의 **Check for Updates Automatically**로 끌 수 있고, **Check for Updates…**로 언제든 직접 확인할 수 있습니다. 새 버전이 있으면 SnapOtter는 내려받기 전에 먼저 묻습니다. 내려받은 파일의 서명을 확인하고 앱을 교체한 뒤 다시 시작합니다. 작업이나 업로드처럼 아직 실행 중인 것이 있으면 다시 시작하기 전에 한 번 더 묻습니다.

## 파일 위치 {#where-things-live}

| 항목 | 위치 |
|---|---|
| 앱 | `/Applications/SnapOtter.app` |
| 런타임, 내 파일, 설정 | `~/Library/Application Support/SnapOtter/` (디스크 이미지는 `vm/` 폴더에 있음) |
| 로그 | `~/Library/Application Support/SnapOtter/logs/` |

## 문제 해결 {#troubleshooting}

- 처음 실행할 때 **"SnapOtter can't be opened"**: [Gatekeeper](#gatekeeper)를 참고하세요.
- **"Port 1349 is in use"**: 해당 포트를 사용하는 프로그램을 닫고 **Try again**을 클릭하거나, **Use a different port**를 클릭하세요. 포트를 바꾸면 테마, 언어, 저장한 서명, 편집기 자동 저장 등 창이 기억하는 환경설정이 초기화됩니다.
- **그 밖의 경우**: 오류 카드에는 사용자 이름과 홈 폴더를 제외하는 **Copy diagnostics**와, 런타임을 다시 내려받고 내 파일은 유지하는 **Repair runtime**이 있습니다.

## 제거 {#uninstall}

1. SnapOtter를 종료합니다.
2. Applications에서 SnapOtter를 휴지통으로 끌어다 놓습니다.
3. 데이터도 삭제하려면 앱을 휴지통으로 끌어다 놓기 전에 SnapOtter 메뉴에서 **SnapOtter 데이터 삭제…**를 선택하거나, 종료한 뒤 `~/Library/Application Support/SnapOtter`, `~/Library/WebKit/com.snapotter.desktop`, `~/Library/Caches/com.snapotter.desktop`, `~/Library/Preferences/com.snapotter.desktop.plist`를 삭제하세요. 앱만 휴지통으로 옮기면 데이터는 그대로 남습니다.
