---
description: "Kết nối OpenWebUI hoặc một máy chủ công cụ OpenAPI khác với SnapOtter và xem những điểm cuối nào hoạt động từ ứng dụng trò chuyện."
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: 0ffc30a84996
i18n_hash_version: 2
---

# OpenWebUI và máy chủ công cụ OpenAPI {#openwebui-and-openapi-tool-servers}

SnapOtter công bố tài liệu OpenAPI 3.1 đầy đủ tại hai URL công khai:

| Định dạng | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

Cả hai mô tả cùng một API. OpenWebUI và hầu hết máy chủ công cụ OpenAPI tải dạng JSON.

## Kết nối OpenWebUI {#connect-openwebui}

1. Trong SnapOtter, mở Cài đặt và tạo khóa API trong Khóa API. Khóa bắt đầu bằng `si_` và chỉ hiển thị một lần.
2. Trong OpenWebUI, mở Cài đặt > Tích hợp (phần quản trị) rồi Công cụ. Nhấn dấu cộng bên cạnh Connectors (hoặc External Tool Servers) và thêm trình kết nối OpenAPI.
3. Đặt URL cơ sở thành `http://<snapotter-host>:1349`. Trong phần Nâng cao, đặt URL hoặc đường dẫn openapi.json thành /api/v1/openapi.json.
4. Đặt xác thực thành Bearer và dán khóa `si_...`.
5. Lưu, xác minh kết nối, bật công cụ và bắt đầu trò chuyện.

Nếu SnapOtter chạy dưới `BASE_PATH` như `/snapotter`, hãy đặt tiền tố vào URL cơ sở (`http://host/snapotter`) và giữ đường dẫn openapi.json là /api/v1/openapi.json. Mục `servers` của đặc tả tuân theo `BASE_PATH`, nên các yêu cầu từ máy chủ công cụ vẫn nằm dưới tiền tố.

Khi OpenWebUI và SnapOtter chạy trong các container riêng, `localhost` trỏ tới container OpenWebUI. Dùng tên máy chủ mà cả hai container phân giải được, chẳng hạn tên dịch vụ Compose (`http://snapotter:1349`) hoặc địa chỉ LAN của bạn. Nếu API truy cập được từ trình duyệt trên máy chủ nhưng không từ OpenWebUI, thường là do nguyên nhân này.

## Những gì hoạt động từ ứng dụng trò chuyện {#what-works-from-a-chat-client}

Các tuyến chỉ đọc và có đầu vào JSON hoạt động qua OpenAPI, cùng với các điểm cuối quản trị và siêu dữ liệu mà khóa API được phép gọi. Ví dụ gồm `GET /api/v1/config/auth`, `GET /api/v1/features`, `GET /api/v1/tools/popular` và `GET /api/v1/meme-templates/list`. Người dùng và vai trò của khóa quyết định những điểm nào thành công.

## Những gì không hoạt động qua OpenAPI thô {#what-does-not-work-over-raw-openapi}

Gần như mọi tuyến công cụ nhận `multipart/form-data` với phần `file` nhị phân. Các trình chạy công cụ OpenAPI chung tạo đối số JSON từ câu trả lời của mô hình và không thể tạo tải tệp nhị phân, nên một lời nhắc như "resize this image" không có gì để gửi. Các bước hàng loạt và đường ống cần tệp gặp cùng giới hạn, và công cụ chạy lâu trả về `202 Accepted` với một tác vụ kết thúc sau. Xem [Progress Tracking](/vi/api/rest#progress-tracking) để biết hợp đồng bất đồng bộ.

Tải tệp lên thư viện trước không tự nó xóa bỏ giới hạn. Trường biểu mẫu `fileId` chọn một mục thư viện có sẵn cho lời gọi công cụ, nhưng tuyến công cụ vẫn yêu cầu yêu cầu multipart có phần tệp.

Với quy trình làm việc với tệp, hãy dùng một trong các cách sau:

- **Máy chủ MCP riêng.** Nó nhận đường dẫn cục bộ, `fileId` trong thư viện hoặc URL, và xử lý việc tải lên, chờ bất đồng bộ và tải xuống ở phía sau. Được yêu cầu trong [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710).
- **Công cụ hoặc script riêng.** Gửi yêu cầu multipart với khóa API, rồi lấy `downloadUrl` khi tác vụ xong. [REST API Reference](/vi/api/rest#using-tools) cho thấy dạng yêu cầu.

## Khắc phục sự cố {#troubleshooting}

- `401` ở mọi lời gọi nghĩa là khóa bị thiếu, hết hạn hoặc không có quyền cho tuyến đó.
- `404` ở URL đặc tả thường nghĩa là sai máy chủ hoặc cổng, hoặc thiếu tiền tố `BASE_PATH`.
- Danh sách công cụ trống sau khi tải thành công thường nghĩa là máy chủ công cụ không tiếp cận được máy chủ API, không phải đặc tả thiếu. Đặc tả liệt kê mọi tuyến.

Tài liệu tham chiếu tương tác tại `/api/docs` dùng cùng tài liệu nguồn, nên thứ gì thiếu ở đó cũng thiếu trong đặc tả được phục vụ.
