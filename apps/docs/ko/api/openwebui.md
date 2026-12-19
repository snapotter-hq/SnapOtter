---
description: "OpenWebUI 또는 다른 OpenAPI 도구 서버를 SnapOtter에 연결하고 채팅 클라이언트에서 어떤 엔드포인트가 작동하는지 확인합니다."
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: b186fe8f905e
i18n_hash_version: 2
---

# OpenWebUI와 OpenAPI 도구 서버 {#openwebui-and-openapi-tool-servers}

SnapOtter는 전체 OpenAPI 3.1 문서를 두 개의 공개 URL에서 제공합니다.

| 형식 | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

둘 다 같은 API를 설명합니다. OpenWebUI와 대부분의 OpenAPI 도구 서버는 JSON 형식을 가져옵니다.

## OpenWebUI 연결 {#connect-openwebui}

1. SnapOtter에서 설정을 열고 API 키에서 API 키를 만듭니다. 키는 `si_`로 시작하며 한 번만 표시됩니다.
2. OpenWebUI에서 설정 > 통합(관리자 섹션), 다음으로 도구를 엽니다. Connectors(또는 External Tool Servers) 옆의 더하기를 클릭하고 OpenAPI 커넥터를 추가합니다.
3. 기본 URL을 `http://<snapotter-host>:1349`로 설정합니다. 고급 섹션에서 openapi.json URL 또는 경로를 /api/v1/openapi.json으로 설정합니다.
4. 인증을 Bearer로 설정하고 `si_...` 키를 붙여넣습니다.
5. 저장하고 연결을 확인한 뒤 도구를 활성화하고 채팅을 시작합니다.

SnapOtter가 `/snapotter` 같은 `BASE_PATH` 아래에서 실행되면 접두사를 기본 URL에 넣고 (`http://host/snapotter`) openapi.json 경로는 /api/v1/openapi.json로 둡니다. 사양의 `servers` 항목은 `BASE_PATH`를 따르므로 도구 서버의 요청은 접두사 아래에 남습니다.

OpenWebUI와 SnapOtter가 별도 컨테이너에서 실행되면 `localhost`는 OpenWebUI 컨테이너를 가리킵니다. 두 컨테이너가 모두 확인할 수 있는 호스트 이름(예: Compose 서비스 이름 (`http://snapotter:1349`) 또는 LAN 주소)을 사용하세요. API가 호스트 브라우저에서는 접근되지만 OpenWebUI에서는 접근되지 않는다면 보통 이 때문입니다.

## 채팅 클라이언트에서 작동하는 것 {#what-works-from-a-chat-client}

읽기 전용 및 JSON 입력 경로는 OpenAPI를 통해 작동하며, API 키가 호출할 수 있는 관리 및 메타데이터 엔드포인트도 마찬가지입니다. 예로는 `GET /api/v1/config/auth`, `GET /api/v1/features`, `GET /api/v1/tools/popular`, `GET /api/v1/meme-templates/list`가 있습니다. 키의 사용자와 역할이 어느 것이 성공할지 결정합니다.

## 순수 OpenAPI로 작동하지 않는 것 {#what-does-not-work-over-raw-openapi}

거의 모든 도구 경로는 바이너리 `file` 파트가 있는 `multipart/form-data`를 받습니다. 일반 OpenAPI 도구 실행기는 모델 응답에서 JSON 인수를 만들며 바이너리 파일 업로드를 생성할 수 없으므로 "resize this image" 같은 프롬프트에는 보낼 것이 없습니다. 파일이 필요한 배치 및 파이프라인 단계도 같은 한계에 부딪히고, 오래 실행되는 도구는 나중에 끝나는 작업과 함께 `202 Accepted`를 반환합니다. 비동기 계약은 [Progress Tracking](/ko/api/rest#progress-tracking)을 참고하세요.

먼저 파일을 라이브러리에 업로드해도 한계가 저절로 사라지지 않습니다. `fileId` 양식 필드는 도구 호출에 기존 라이브러리 항목을 선택하지만 도구 경로는 여전히 파일 파트가 있는 multipart 요청을 요구합니다.

파일 워크플로에는 대신 다음 경로 중 하나를 사용하세요.

- **자체 MCP 서버.** 로컬 경로, 라이브러리 `fileId` 또는 URL을 받아 업로드, 비동기 대기, 다운로드를 내부에서 처리합니다. [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710)에서 요청되었습니다.
- **자체 도구 또는 스크립트.** API 키와 함께 multipart 요청을 보내고 작업이 끝나면 `downloadUrl`을 가져옵니다. [REST API Reference](/ko/api/rest#using-tools)에 요청 형식이 있습니다.

## 문제 해결 {#troubleshooting}

- 모든 호출에서 `401`은 키가 없거나 만료되었거나 해당 경로에 대한 권한이 없음을 뜻합니다.
- 사양 URL에서 `404`은 보통 잘못된 호스트나 포트, 또는 `BASE_PATH` 접두사 누락을 뜻합니다.
- 가져오기에 성공한 뒤 도구 목록이 비어 있으면 보통 도구 서버가 API 호스트에 도달하지 못한 것이지 사양이 불완전한 것이 아닙니다. 사양은 모든 경로를 나열합니다.

`/api/docs`의 대화형 참조는 같은 소스 문서를 사용하므로 거기에 없는 것은 제공되는 사양에도 없습니다.
