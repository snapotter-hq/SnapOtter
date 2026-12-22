---
description: "브라우저나 API로 PDF를 편집합니다: 텍스트 변경, 주석, 양식 작성, 서명, 가림 처리, 페이지 재배열을 지원합니다."
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: b2961d917198
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

완전한 PDF 편집기입니다. 웹 앱에서는 `/pdf-editor`에서 열리며, 기존 텍스트 편집, 텍스트와 이미지 추가, 주석과 댓글, 양식 작성과 양식 제작, 시각적 서명과 인증서 서명, 가림 처리, 페이지 관리, 책갈피, 메타데이터, 머리글, 바닥글, 베이츠 번호, 워터마크, 내보내기 옵션, 두 PDF 비교를 지원합니다. 모든 기능, 키보드 단축키, 제한 사항은 [PDF Editor 가이드](/ko/guide/pdf-editor)를 참조하세요.

저장할 때마다 서버가 편집 문서를 바탕으로 PDF를 만들기 때문에, 다운로드되는 PDF가 브라우저에서 만들어지는 일은 없습니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

멀티파트 폼 데이터를 받습니다. 표준 `settings` 필드 대신 편집 내용을 `ops` JSON 필드로 보내는 커스텀 경로입니다.

## 매개변수 {#parameters}

| 매개변수 | 유형 | 필수 | 기본값 | 설명 |
|-----------|------|----------|---------|-------------|
| ops | JSON 문자열 또는 파일 파트 | 예 | - | 편집 문서(버전 1)입니다. 1 MB를 넘으면 파일 파트로 보내세요 |
| sessionId | string | `sessionId` 또는 `file` 중 하나 | - | `POST /api/v1/tools/pdf/edit-pdf/session`로 만든 편집기 세션 |
| file | file | `sessionId` 또는 `file` 중 하나 | - | 세션 없이 일회성 편집을 할 PDF입니다. 이미지, PDF, 인증서를 추가하는 편집에는 세션이 필요합니다 |
| password | string | 아니요 | - | 암호화된 `file`의 열기 비밀번호 |
| clientJobId | string | 아니요 | - | SSE로 진행률을 추적하기 위한 선택적 ID |
| fileId | string | 아니요 | - | 편집 결과를 저장할 선택적 파일 라이브러리 ID |
| saveMode | string | 아니요 | - | `new` 또는 `overwrite`이며 `fileId`와 함께 사용합니다 |

세션 경로, 전체 편집 문서 스키마, 예제는 [REST API 참조](/ko/api/rest#pdf-editor)에 있습니다.

## 요청 예시 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## 응답 예시 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

동기 대기 시간 안에 끝나지 않는 저장은 `202`와 함께 `jobId`, `progressUrl`을 반환합니다. `/api/v1/jobs/<jobId>/progress`에 연결해 완료 결과에서 같은 필드를 읽으세요.

## 참고 {#notes}

- 허용되는 입력 형식: `.pdf`.
- `warnings`는 저장이 정확히 수행하지 못한 항목을 나열합니다. 글꼴 대체나, 편집으로 인해 무효가 되는 기존 디지털 서명 등이 그 예입니다. 각 항목에는 `code`, 해당하는 `objectId`, 메시지가 있습니다.
- 한도(페이지, 개체, 편집 문서 크기, 추가 파일, 열린 세션)는 [구성](/ko/guide/configuration#processing-limits)의 `PDF_EDITOR_*` 변수에서 정합니다.
