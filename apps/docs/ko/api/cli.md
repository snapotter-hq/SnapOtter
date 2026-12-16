---
description: "자체 호스팅 SnapOtter 서버용 명령줄 클라이언트. 설치, 구성, 명령, JSON 모드 및 종료 코드."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 53b66342b712
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

자체 호스팅 SnapOtter 서버용 명령줄 클라이언트입니다. 파일을 도구에 업로드하고, 작업을 추적하며(동기 `200` 또는 대기열 `202`), 결과를 저장하므로 스크립트와 CI 작업에서 curl로 multipart 요청을 직접 조립할 필요가 없습니다.

이 CLI는 공개 API 위에서 동작하는 얇은 클라이언트입니다. 이미지, 미디어, 문서 엔진은 포함하지 않습니다.

## 설치 {#install}

이 패키지는 npm에 게시되지 않았습니다. 체크아웃에서 실행하거나 빌드 후 링크하세요.

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

Node 22.22 이상이 필요합니다.

## 구성 {#configure}

SnapOtter의 Settings > API Keys에서 API 키를 만드세요. `POST /api/auth/login`로 받은 세션 토큰도 사용할 수 있습니다.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

파일은 `0600` 권한으로 `~/.config/snapotter/config.json`에 기록됩니다. Windows에서는 `XDG_CONFIG_HOME` 또는 `%USERPROFILE%\.config`을 따릅니다. `--config` 또는 `SNAPOTTER_CONFIG`로 위치를 변경할 수 있습니다.

플래그가 환경 변수보다 우선하고, 환경 변수가 파일보다 우선합니다.

| 설정 | 플래그 | 환경 변수 |
|---|---|---|
| 서버 URL | `--url` | `SNAPOTTER_URL` |
| API 키 | `--api-key` | `SNAPOTTER_API_KEY` |

CI 실행에서는 구성 파일을 아예 사용하지 않아도 됩니다.

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## 사용법 {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

도구 ID 자체를 명령으로 쓸 수도 있으므로 `snapotter resize photo.jpg`은 `snapotter run resize photo.jpg`와 같습니다.

설정은 하나의 JSON 객체이며, 인라인으로 또는 `@file` 형태로 전달합니다. `snapotter tools`은 이 빌드가 아는 ID를 나열합니다. CLI가 서버보다 오래된 경우 `--path image/new-tool`로 원시 경로를 전달하세요.

`-o` 없이 실행하면 결과는 서버가 정한 파일 이름으로 현재 디렉터리에 저장됩니다. `--force`를 전달하지 않으면 기존 파일은 덮어쓰지 않습니다.

진행 상황은 stderr로 출력됩니다. 성공하면 stdout에는 저장된 파일의 절대 경로만 출력되므로 `out=$(snapotter resize photo.jpg -s '{"width":100}')`이 동작합니다.

### 파이프라인 {#pipelines}

API의 파이프라인 엔드포인트도 같은 업로드를 받으므로 `run`로 실행할 수 있습니다.

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### 대기열 작업 {#queued-jobs}

오래 걸리는 도구와 동기 응답 시간 창이 만료된 도구는 `202`로 응답합니다. CLI는 작업이 끝날 때까지 `GET /api/v1/jobs/:jobId`을 폴링합니다. `--timeout`로 이 대기 시간을(기본 300초), `--request-timeout`로 각 HTTP 요청 시간을(기본 120초) 제한하세요.

대기 시간이 초과되어도 작업은 아직 실행 중일 수 있습니다. 오류에 작업 ID가 포함됩니다.

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### JSON 모드 {#json-mode}

`--json`은 stdout에 객체 하나를 출력하고 진행 상황 표시를 끕니다. 오류도 종료 코드를 포함한 JSON으로 반환됩니다.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

성공 시 형식:

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

오류 시 형식:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## 종료 코드 {#exit-codes}

| 코드 | 의미 |
|---|---|
| 0 | 성공 |
| 1 | 예기치 않은 오류 |
| 2 | 사용법 오류(잘못된 플래그, 파일 없음, 알 수 없는 도구) |
| 3 | 구성 오류(URL 또는 API 키 없음) |
| 4 | 인증 실패 |
| 5 | 서버 또는 네트워크 오류 |
| 6 | 작업이 실패했거나 취소됨 |
| 7 | 작업 추적 중 시간 초과 |

## 제한 사항 {#limits}

- 도구가 여러 파일을 받지 않는 한 호출당 파일 하나입니다. 도구 ID 뒤에 모든 파일을 전달하면 CLI가 각각을 별도의 `file` 파트로 보냅니다.
- 일괄 처리(`/batch`) 및 파일 라이브러리 작업은 아직 지원되지 않습니다.
- 업로드 전에 파일 전체를 메모리로 읽으므로, 매우 큰 동영상은 당분간 `curl`로 보내는 것이 좋습니다.
