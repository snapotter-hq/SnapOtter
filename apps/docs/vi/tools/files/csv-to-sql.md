---
description: "Chuyển dữ liệu CSV, TSV hoặc Excel thành câu lệnh SQL CREATE TABLE và INSERT."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 817e0b076aa1
i18n_hash_version: 2
---

# CSV / Excel sang SQL {#csv-to-sql}

Chuyển trang tính CSV, TSV hoặc Excel thành SQL có thể chạy ngay. Kết quả gồm câu lệnh CREATE TABLE (tùy chọn) và các câu lệnh INSERT theo lô, được trích dẫn cho PostgreSQL, MySQL hoặc SQLite.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Nhận dữ liệu biểu mẫu multipart với một bảng tính và chuỗi JSON settings tùy chọn.

## Tham số {#parameters}

| Tham số | Kiểu | Mặc định | Mô tả |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Bảng cần tạo và chèn dữ liệu |
| `dialect` | string | `"postgres"` | postgres, mysql hoặc sqlite |
| `createTable` | boolean | `true` | Xuất câu lệnh CREATE TABLE |
| `rowsPerInsert` | integer | `100` | Số hàng mỗi INSERT (1-1000) |
| `sheet` | integer | `1` | Số trang tính cho đầu vào XLSX |

## Yêu cầu mẫu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Kết quả mẫu {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Ghi chú {#notes}

- Hỗ trợ .csv, .tsv và .xlsx. Với sổ làm việc, sheet chọn trang tính.
- Tên được trích dẫn bằng " cho PostgreSQL và SQLite, hoặc dấu huyền cho MySQL. Dấu ngoặc kép trong tên được nhân đôi.
- Dấu nháy đơn trong giá trị được nhân đôi. MySQL cũng thoát dấu gạch chéo ngược và ghi byte NUL thành \0. PostgreSQL và SQLite không lưu được NUL trong văn bản, nên tệp chứa NUL sẽ bị từ chối.
- Việc suy luận kiểu vẫn thận trọng: INTEGER hoặc BIGINT chỉ khi mọi giá trị là số nguyên, NUMERIC cho số thập phân, DATE hoặc TIMESTAMP cho ngày ISO, còn lại là TEXT.
- Ô trống thành NULL, ngày Excel thành dấu thời gian ISO 8601 trước khi suy luận, và tiêu đề cột trùng lặp bị từ chối.
