---
description: "Word 문서를 Markdown으로 변환하며 이미지는 media 폴더에 보관합니다."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: 1b07c90b708e
i18n_hash_version: 2
---

# Word를 Markdown으로 {#word-to-markdown}

Word 문서(DOCX)를 위키, 문서 사이트, Git 저장소에 둘 수 있는 Markdown으로 바꿉니다.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

`.docx` 파일이 포함된 multipart 폼 데이터를 받습니다.

## Parameters {#parameters}

이 도구에는 설정할 매개변수가 없습니다. Word 문서를 업로드하면 Markdown이 반환됩니다.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## 받게 되는 결과 {#what-you-get-back}

이미지가 없는 문서는 `.md` 파일 하나로 반환됩니다. 이미지가 있는 문서는 `<name>.md`와 `media/` 폴더를 담은 `.zip`으로 반환됩니다. Markdown의 이미지 링크는 상대 경로이므로 폴더를 파일 옆에 두세요.

제목, 목록, 굵게, 기울임, 링크, 코드 블록, 표가 Markdown으로 변환됩니다. 변환은 서버의 Pandoc에서 실행됩니다.

## Notes {#notes}

- 허용 입력 형식: `.docx`.
- 손상되었거나 읽을 수 없는 DOCX는 빈 파일을 반환하는 대신 `400`와 코드 `DOCUMENT_UNREADABLE`로 거부됩니다.
- 반대 방향은 [Markdown을 Word로](./markdown-to-docx)가 `.md` 파일을 읽습니다.
- [PDF를 Markdown으로](../pdf/pdf-to-markdown)는 PDF에 같은 작업을 합니다.
