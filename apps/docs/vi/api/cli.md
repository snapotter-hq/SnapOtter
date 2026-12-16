---
description: "Ứng dụng dòng lệnh cho máy chủ SnapOtter tự lưu trữ. Cài đặt, cấu hình, lệnh, chế độ JSON và mã thoát."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 258948462c70
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

Ứng dụng dòng lệnh cho máy chủ SnapOtter tự lưu trữ. Nó tải tệp lên một công cụ, theo dõi tác vụ (đồng bộ `200` hoặc xếp hàng `202`) và lưu kết quả, để script và tác vụ CI không phải tự dựng yêu cầu multipart bằng curl.

CLI là một client mỏng dựa trên API công khai. Nó không đi kèm các engine xử lý hình ảnh, media hay tài liệu.

## Cài đặt {#install}

Gói này không được phát hành trên npm. Hãy chạy từ một bản checkout, hoặc link sau khi build.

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

Yêu cầu Node 22.22 trở lên.

## Cấu hình {#configure}

Tạo khóa API trong SnapOtter tại Settings > API Keys. Token phiên lấy từ `POST /api/auth/login` cũng dùng được.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

Tệp được ghi vào `~/.config/snapotter/config.json` với quyền `0600`. Trên Windows, vị trí theo `XDG_CONFIG_HOME` hoặc `%USERPROFILE%\.config`. Thay đổi vị trí bằng `--config` hoặc `SNAPOTTER_CONFIG`.

Cờ được ưu tiên hơn biến môi trường, và biến môi trường được ưu tiên hơn tệp:

| Thiết lập | Cờ | Biến môi trường |
|---|---|---|
| URL máy chủ | `--url` | `SNAPOTTER_URL` |
| Khóa API | `--api-key` | `SNAPOTTER_API_KEY` |

Các lần chạy CI có thể bỏ qua hoàn toàn tệp cấu hình:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## Sử dụng {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

ID công cụ cũng có thể là lệnh, nên `snapotter resize photo.jpg` tương đương `snapotter run resize photo.jpg`.

Thiết lập là một đối tượng JSON duy nhất, viết trực tiếp hoặc dưới dạng `@file`. `snapotter tools` liệt kê các ID mà bản build này biết. Nếu CLI cũ hơn máy chủ, hãy truyền đường dẫn thô bằng `--path image/new-tool`.

Nếu không có `-o`, kết quả được lưu vào thư mục hiện tại với tên tệp do máy chủ chọn. Tệp có sẵn sẽ không bị ghi đè trừ khi truyền `--force`.

Tiến trình được ghi ra stderr. Khi thành công, stdout chỉ chứa đường dẫn tuyệt đối của tệp đã lưu, nên `out=$(snapotter resize photo.jpg -s '{"width":100}')` hoạt động được.

### Pipeline {#pipelines}

Endpoint pipeline của API nhận cùng kiểu tải lên, nên `run` có thể điều khiển nó:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Tác vụ trong hàng đợi {#queued-jobs}

Các công cụ chạy lâu, và bất kỳ công cụ nào hết khung thời gian đồng bộ, sẽ trả về `202`. CLI thăm dò `GET /api/v1/jobs/:jobId` cho đến khi tác vụ kết thúc. Dùng `--timeout` để giới hạn thời gian chờ đó (mặc định 300 giây) và `--request-timeout` cho mỗi yêu cầu HTTP (mặc định 120 giây).

Khi hết thời gian chờ, tác vụ có thể vẫn đang chạy. Lỗi trả về kèm ID tác vụ:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### Chế độ JSON {#json-mode}

`--json` in ra một đối tượng duy nhất trên stdout và ẩn tiến trình. Lỗi cũng được trả về dưới dạng JSON, kèm mã thoát bên trong.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Dạng khi thành công:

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

Dạng khi lỗi:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Mã thoát {#exit-codes}

| Mã | Ý nghĩa |
|---|---|
| 0 | Thành công |
| 1 | Lỗi không mong đợi |
| 2 | Lỗi cách dùng (cờ sai, thiếu tệp, công cụ không xác định) |
| 3 | Lỗi cấu hình (không có URL hoặc khóa API) |
| 4 | Xác thực thất bại |
| 5 | Lỗi máy chủ hoặc mạng |
| 6 | Tác vụ thất bại hoặc đã bị hủy |
| 7 | Hết thời gian khi theo dõi tác vụ |

## Giới hạn {#limits}

- Mỗi lần gọi một tệp, trừ khi công cụ nhận nhiều hơn; truyền mọi tệp sau ID công cụ và CLI sẽ gửi chúng thành các phần `file` riêng biệt.
- Thao tác hàng loạt (`/batch`) và thư viện tệp chưa được hỗ trợ.
- Toàn bộ tệp được đọc vào bộ nhớ trước khi tải lên, nên hiện tại video rất lớn nên được gửi bằng `curl`.
