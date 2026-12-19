---
description: "CSV, TSV 또는 Excel 데이터를 SQL CREATE TABLE 및 INSERT 문으로 변환합니다."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 75880e42d35d
i18n_hash_version: 2
---

# CSV / Excel에서 SQL로 {#csv-to-sql}

CSV, TSV 또는 Excel 워크시트를 바로 실행할 수 있는 SQL로 변환합니다. 출력에는 CREATE TABLE 문(선택 사항)과 일괄 처리된 INSERT 문이 포함되며, PostgreSQL, MySQL 또는 SQLite에 맞게 인용됩니다.

## API 엔드포인트 {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

스프레드시트 하나와 선택적 JSON settings 문자열이 포함된 multipart 폼 데이터를 받습니다.

## 매개변수 {#parameters}

| 매개변수 | 유형 | 기본값 | 설명 |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | 생성하고 데이터를 삽입할 테이블 |
| `dialect` | string | `"postgres"` | postgres, mysql, sqlite |
| `createTable` | boolean | `true` | CREATE TABLE 문 출력 |
| `rowsPerInsert` | integer | `100` | INSERT당 행 수(1-1000) |
| `sheet` | integer | `1` | XLSX 입력의 워크시트 번호 |

## 요청 예시 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## 출력 예시 {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## 참고 {#notes}

- .csv, .tsv, .xlsx를 지원합니다. 통합 문서의 경우 sheet로 워크시트를 선택합니다.
- 식별자는 PostgreSQL과 SQLite에서는 "로, MySQL에서는 백틱으로 인용합니다. 이름 안의 인용 부호는 두 번 씁니다.
- 값의 작은따옴표는 두 번 씁니다. MySQL은 백슬래시도 이스케이프하고 NUL 바이트를 \0으로 씁니다. PostgreSQL과 SQLite는 텍스트에 NUL을 저장할 수 없으므로 해당 파일은 거부됩니다.
- 형식 추론은 보수적입니다. 모든 값이 정수이면 INTEGER 또는 BIGINT, 소수이면 NUMERIC, ISO 날짜이면 DATE 또는 TIMESTAMP, 그 외에는 TEXT입니다.
- 빈 셀은 NULL이 되고, Excel 날짜는 추론 전에 ISO 8601 타임스탬프가 되며, 중복 열 헤더는 거부됩니다.
