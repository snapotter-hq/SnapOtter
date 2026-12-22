---
description: "SnapOtter가 수집하는 익명 사용 데이터, 전송 시점, 데스크톱 첫 설정 선택이 동작하는 방식, 그리고 관리자가 인스턴스 전체의 제품 분석을 끄는 방법을 설명합니다."
i18n_source_hash: c4234a7a9ccd
i18n_provenance: human
i18n_output_hash: 6aac8ec1ec5e
i18n_hash_version: 2
---

# SnapOtter가 수집하는 정보 {#what-snapotter-collects}

Anonymous Product Analytics는 모든 인스턴스에서 기본적으로 켜져 있습니다. 서버 설치에는 첫 실행 시 묻는 창이 없습니다. 관리자는 Settings > System > Privacy에서 인스턴스 전체에 대해 이를 끌 수 있고, 그러면 PostHog와 Sentry로 향하는 모든 분석 및 충돌 보고 트래픽이 중단됩니다. 데스크톱 앱은 첫 설정 중에 미리 체크된 **익명 사용 현황 및 충돌 보고서 공유** 상자로 묻습니다. 설정을 시작하기 전에 체크된 상태로 두거나 체크를 해제하세요. 체크를 해제하면 런타임이 `SNAPOTTER_ANALYTICS_DEFAULT=off`로 시작되어 분석이 꺼진 상태로 시작하며, 설정에서 다시 켤 때까지 PostHog나 Sentry로 아무것도 전송되지 않습니다.

분석이 켜져 있으면 SnapOtter는 PostHog에 어떤 도구와 파이프라인이 실행되었는지, 소요 시간, 성공 여부, 오류 코드, 파일 수를 보내며, 인스턴스의 익명 ID, 버전, CPU 아키텍처, 운영 체제, 설치 유형, GPU 보유 여부도 함께 보냅니다. 오류 보고서는 파일 이름, 경로, 이메일, 따옴표로 묶인 값을 제거한 상태로 Sentry에 전송됩니다. 파일 자체, 파일 이름이나 경로, 파일 내용, OCR 출력이나 추출된 텍스트, 이미지 메타데이터, 계정 정보는 절대 보내지 않습니다. 분석과 오류 보고서의 전송 대상은 PostHog와 Sentry 두 곳뿐이며, 분석을 끄면 서버는 두 곳 모두에 아무것도 보내지 않습니다. 분석 밖의 요청은 따로 있습니다. 아래에서 설명하는 데스크톱 업데이트 확인, 사용자가 선택해 다운로드하는 런타임과 업데이트, Hugging Face에서 다운로드하는 선택적 AI 모델과 번들, 그리고 이벤트 목록에서 다루는 공개 SnapOtter 웹사이트입니다. 모든 서버 및 브라우저 이벤트에는 앱 버전, 배포 모드, 인스턴스의 익명 ID도 함께 포함됩니다.

## 전송하는 이벤트(활성화된 경우) {#events-we-send-when-enabled}

- instance_started: 부팅할 때마다 한 번, 앱 버전, CPU 아키텍처, 운영 체제, 배포 모드(`deploy_mode`: `embedded`, `external`, `native`, `desktop`), GPU 보유 여부. 데스크톱에서는 앱 셸이 보고하는 호스트 정보도 보냅니다. 호스트 운영 체제(`host_os`), 호스트 CPU 아키텍처(`host_arch`, 에뮬레이션된 런타임도 보이도록 셸이 보고하는 호스트 CPU), 설치 형식(`install_format`: `exe-nsis`, `dmg`, `appimage`, `deb`), 런타임 백엔드(`runtime_backend`: `wsl2`, `vz-vfkit`, `bwrap`), 정수 GB 단위 RAM(`host_ram_gb`)과 CPU 수(`host_cpus`), 사용 가능한 디스크 공간(`host_free_disk_gb`)을 구간의 하한 값으로 보냅니다(0, 10, 25, 50, 100, 250, 500, 1000, 2000GB).
- auth_login 및 auth_login_failed: 비밀번호 또는 OIDC 로그인이 성공했는지 실패했는지, 그리고 비밀번호 실패 시 고정된 실패 이유(사용자 이름이나 이메일은 절대 보내지 않음).
- tool_used: 도구 id, 상태, 소요 시간, 카테고리, AI 도구 여부, 실패 시 오류 코드, 한 단계를 따로 보고하는 도구의 단계 이름(Passport Photo의 분석 단계).
- pipeline_executed: 단계 수, 도구 id, 배치 플래그, 파일 수, 소요 시간, 상태.
- ai_bundle_action: 번들 id, 작업 (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment`, `imported`), 소요 시간, 설치에 실패한 경우 고정 목록의 실패 범주 (`oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout`, `other`). 설치 프로그램 출력, 경로, 오류 메시지는 전송되지 않습니다.
- 데스크톱 설정: 설정 또는 부팅 시도가 시작되거나 준비 완료에 도달하거나 실패할 때 `desktop_setup_started`, `desktop_setup_completed`, `desktop_setup_failed`를 보냅니다. 트리거(`setup`, `upgrade`, `launch`, `retry`, `wake`), 지속 시간, 실패한 단계(`failed_stage`: `prereq`, `download`, `verify_sig`, `extract`, `vm_boot`, `health_timeout`, `disk_low`), snake_case 형식의 고정 오류 코드, Windows WSL 상태(`ready`, `unsupported_arm`, `missing_virt`, `missing_wsl`), 호스트 정보(`host_os`, `install_format`, `runtime_backend`)가 포함됩니다.
- 데스크톱 사전 요구 사항 및 업데이트: 사전 요구 사항 카드 작업이 끝날 때 `desktop_prereq_action`을 보내며, 사전 요구 사항(`apparmor_policy`, `wsl_install`, `wsl_memory`, `wsl_update`, `wsl_reboot`, `blocked`), 결과(`completed`, `reboot_required`, `declined`, `failed`), 실패 시 오류 코드가 포함됩니다. 업데이트 확인이 끝날 때 `desktop_update_checked`를 보내며, 트리거(`auto`, `manual`), 결과(`up_to_date`, `available`, `failed`, `unavailable`), 선택적 서명된 `target_version`, 호스트 정보가 포함됩니다. 다운로드, 설치 또는 거절이 끝날 때 `desktop_update_action`을 보내며, 작업(`declined`, `download_started`, `download_completed`, `download_failed`, `install_started`, `install_completed`, `install_failed`), 선택적 `target_version`, 호스트 정보가 포함됩니다. 앱이 이 이벤트를 PostHog에 직접 보내므로 끝내 완료되지 않은 설정도 집계되며, 컴퓨터가 오프라인인 동안에는 디스크에 보관합니다. 고정된 열거 값, 식별자 형태의 코드, 버전만 포함하며 경로, 파일 이름, 메시지, 업데이터의 원시 오류는 보내지 않습니다.
- 데스크톱 앱 실행: 앱을 열 때마다 `desktop_launched`를 보내며, 첫 실행인지 여부(`first_run`)와 이전 실행이 어떻게 끝났는지(`previous_exit`: `none`, `clean`, `crash`, `killed`, `reboot`, `update`)가 포함됩니다. 모든 데스크톱 이벤트에는 운영 체제 버전(`os_version`), CPU 아키텍처, 앱과 런타임과 웹 뷰의 버전(`shell_version`, `engine_version`, `webview_version`)도 포함됩니다.
- feedback_submitted 및 onboarding_survey_submitted: 제출된 피드백과 첫 설정 설문 응답, 출처, 설문 id, 프롬프트 변형 포함. 연락처 이름, 이메일, 회사는 연락 허용 상자를 체크한 경우에만 전송됩니다.
- 프런트엔드 사용: 어떤 도구 페이지가 열리는지(`tool_opened`), 추가된 파일(`file_added`, 개수만), 도구 시작(`tool_started`), 다운로드(`result_downloaded`), 저장(`result_saved`), 검색(`search`, 결과 수만), 배치 처리(`batch_processed`), AI 번들 안내와 요청(`ai_bundle_prompted`, `ai_bundle_requested`), 오류 경계가 잡은 React 충돌(`tool_client_error`), 편집기 열기, 편집기 도구 사용, 편집기 내보내기 상태와 실패 이유(`editor_opened`, `editor_tool_used`, `editor_exported`), 파이프라인 열기, 단계 추가, 저장, 템플릿 선택(`pipeline_opened`, `pipeline_step_added`, `pipeline_saved`, `pipeline_template_selected`), 시작 작업 클릭(`starter_job_clicked`)과 도구 추천, 홈 페이지 파일 드롭(`home_file_dropped`)과 도구 추천(`home_tool_suggestion_clicked`), 자동화 안내 표시와 수락, 스폰서 클릭.
- 피드백 안내: 안내가 표시되거나 닫힐 때(`feedback_prompt_shown`, `feedback_prompt_dismissed`), 출처, 설문 id, 변형, 닫기 종류(`close`, `dont_ask_again`, `snooze`).
- 성능이 저하된 실행: 업로드가 끝난 뒤 실행의 동기 응답이 실패해 브라우저가 비동기 스트리밍으로 전환될 때 `tool_run_degraded`. 도구 id, 배치 플래그, 트리거(`socket`, `timeout`, 또는 `http-502` 같은 `http-<status>`), 이미 진행 상황이 보였는지 여부가 포함됩니다.
- 페이지 조회: 경로가 바뀔 때 `$pageview`, `$pageleave`, `$web_vitals`. 보내기 전에 쿼리 문자열, 프래그먼트, 캠페인 매개변수, 광고 클릭 id가 제거됩니다.
- 공개 SnapOtter 웹사이트: snapotter.com, docs.snapotter.com, demo.snapotter.com은 우리의 마케팅 및 문서 사이트이며 사용자의 인스턴스와 별개입니다. 랜딩과 문서 사이트는 페이지 조회, 클릭, 입력이 마스킹된 세션 재생, 히트맵, 데드 클릭, 웹 바이탈을 위해 PostHog를 사용하며, 자사 쿠키를 쓰고 동의 배너는 표시하지 않습니다. 세 사이트 모두 쿠키 없는 Cloudflare Web Analytics도 사용합니다. 랜딩 페이지는 `landing_cta_clicked`로 클릭한 버튼, 위치, 링크, 페이지 언어를 기록합니다.
- 크래시 리포트: 오류 유형, 민감 정보가 제거된 오류 메시지(파일 이름, 경로, 이메일, 따옴표로 묶인 값 제거), 파일 기본 이름이 포함된 소스 스택, 그리고 AI 도구의 경우 파일 기본 이름만 포함된 Python 트레이스백.
- 데스크톱 앱 충돌 보고서: 앱 자체가 충돌하거나 응답을 멈추거나 런타임을 설정 또는 시작하지 못하면, 런타임이 꺼져 있어도 앱이 직접 Sentry에 보고서를 보냅니다. 보고서에는 실패 유형, 오류 코드, 함수 주소, 위의 버전, 정해진 단어로 적은 앱의 마지막 단계가 포함됩니다. 로그 텍스트, 경로, 파일 이름, 앱 메모리 사본은 절대 포함되지 않습니다.

## 절대 수집하지 않는 정보 {#what-we-never-collect}

- 파일 이름 또는 경로
- 파일 내용
- OCR 출력 텍스트
- 이미지 메타데이터(EXIF)
- 추출된 문서 텍스트
- 계정 정보

PostHog는 모든 서버와 마찬가지로 각 요청이 들어온 IP 주소를 확인합니다. 브라우저 분석은 사용자의 인스턴스 자체 `/ingest` 프록시를 거치므로 PostHog는 최종 사용자가 아닌 인스턴스의 주소를 봅니다. 서버 이벤트는 그 자리에 자리 표시자를 보냅니다. 당사의 PostHog 프로젝트는 본 주소를 저장하지 않고 폐기합니다.

## 업데이트 알림 {#update-notices}

분석이 켜져 있는 동안 서버는 몇 시간마다 인스턴스의 익명 ID와 버전을 사용해 PostHog에 가장 최신 SnapOtter 릴리스가 무엇인지 묻습니다. 더 새로운 릴리스가 있으면 관리자에게 릴리스 노트 링크가 포함된 알림이 표시됩니다. 알림을 닫으면 다음 릴리스까지 숨겨집니다. 대신 설치되거나 다운로드되는 것은 없으며, 분석이 꺼져 있으면 서버는 묻지 않습니다.

데스크톱 앱은 다르게 동작합니다. PostHog에는 전혀 묻지 않습니다. 대신 시작하고 1분 뒤, 그 후로는 하루에 한 번 식별자 없는 단순한 요청으로 `dl.snapotter.com`에서 새 버전이 있는지 확인합니다. 이 확인에는 별도의 스위치가 있습니다. SnapOtter 메뉴의 **Check for Updates Automatically**이며, 기본값은 켜짐이고 분석 스위치와는 별개입니다. 끄면 **Check for Updates…**를 선택할 때만 확인합니다. 사용자가 지시하기 전에는 아무것도 다운로드하거나 설치하지 않습니다. 분석이 켜져 있으면 앱은 확인 결과와 모든 업데이트 작업을 위의 데스크톱 이벤트로 보고합니다. 분석이 꺼져 있어도 확인은 계속 실행되며 아무것도 보고되지 않습니다.

## 끄는 방법 {#turning-it-off}

관리자: Settings > System > Privacy에서 "Anonymous Product Analytics"를 끄세요. 인스턴스 전체에서 즉시 중단되며, 이후 PostHog나 Sentry로는 아무것도 전송되지 않습니다. 데스크톱 앱에서는 첫 설정 중에 **익명 사용 현황 및 충돌 보고서 공유** 상자의 체크를 해제하면 런타임이 시작되기 전에 같은 효과가 있습니다. 데이터를 절대 보낼 수 없는 이미지를 빌드하려면 `SNAPOTTER_ANALYTICS=off` 빌드 인수를 설정하세요.서버 환경에서 같은 `SNAPOTTER_ANALYTICS=off` 표기를 사용하면 다시 빌드하지 않고 런타임 킬 스위치로도 작동하며, `SNAPOTTER_TELEMETRY=off`와 `ANALYTICS_ENABLED=false`도 함께 쓸 수 있습니다(이 변수에는 0과 false도 유효합니다). 게시된 Docker Compose 파일은 이 변수들을 컨테이너로 전달합니다. 분석을 꺼도 위에서 설명한 데스크톱 업데이트 확인이나 사용자가 직접 시작한 다운로드(업데이트, Hugging Face의 선택적 AI 모델 또는 번들 등)는 멈추지 않습니다.

데스크톱 앱에서 이를 끌 수 있는 곳은 Settings > System > Privacy뿐입니다. 앱은 런타임이 멈춰 있는 동안에도 선택을 기억하고, 아무것도 보내지 않으며, 대기 중이던 보고서를 삭제합니다. 이 설정은 초기 설정이 끝난 뒤에 사용할 수 있습니다. 그 전에도 아무것도 보내지 않으려면 SnapOtter를 열기 전에 사용자 계정에 환경 변수 `SNAPOTTER_TELEMETRY=off`를 설정하세요.

분석이 이미 꺼진 상태로 새 인스턴스를 시작하려면 서버를 처음 부팅하기 전에 서버 환경에 `SNAPOTTER_ANALYTICS_DEFAULT=off`를 추가하세요. Docker Compose에서는 앱 서비스의 `environment:` 아래에 넣으세요. `.env`에만 설정하면 컨테이너에 전달되지 않습니다.
