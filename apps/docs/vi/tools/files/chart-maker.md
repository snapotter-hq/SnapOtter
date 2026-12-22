---
description: "Tạo biểu đồ cột, đường hoặc tròn từ dữ liệu CSV hoặc JSON."
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: 9d5a19d7598b
i18n_hash_version: 2
---

# Tạo biểu đồ {#chart-maker}

Tạo biểu đồ cột, đường hoặc tròn từ dữ liệu CSV hoặc JSON. Trả về một ảnh PNG của biểu đồ đã kết xuất.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

Nhận dữ liệu multipart form với một tệp CSV hoặc JSON và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| kind | string | Không | `"bar"` | Loại biểu đồ: `bar`, `line`, `pie` |
| title | string | Không | - | Tiêu đề biểu đồ (tối đa 120 ký tự) |
| width | integer | Không | `960` | Chiều rộng biểu đồ tính bằng pixel (320-2048) |
| height | integer | Không | `540` | Chiều cao biểu đồ tính bằng pixel (240-1536) |

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Ghi chú {#notes}

- Tải lên tệp `.csv` hoặc `.json`. Định dạng dữ liệu được đọc từ nội dung tệp, nên tệp CSV có tên `.json` vẫn được xử lý.
- Cột giá trị là cột ngoài cùng bên phải có số trong hơn một nửa số hàng. Cột ngoài cùng bên phải chứa giá trị âm sẽ bị bỏ qua, vì giá trị biểu đồ không thể âm.
- Cột nhãn là cột ngoài cùng bên trái không có số trong hơn một nửa số hàng.
- Khi mọi cột đều là số, cột đầu tiên dùng cho nhãn và cột cuối cùng dùng cho giá trị.
- Một cột số duy nhất được vẽ biểu đồ với các hàng được đánh số 1, 2, 3.
- Hàng đầu tiên được coi là hàng tiêu đề khi không có ô nào trong đó là số.
- Đầu vào JSON có thể là một mảng các đối tượng (`label` và `value` nếu có, nếu không các cột được phát hiện như với CSV), một đối tượng ánh xạ tên sang số, hoặc một mảng được bọc trong một thuộc tính như `{"data": [...]}`.
- Các số được viết để hiển thị, như `"1,200"` và `$40`, được đọc là số.
- Tối đa 100 điểm dữ liệu theo mặc định, tăng bằng `MAX_CHART_DATA_POINTS` (0 bỏ giới hạn). Tất cả giá trị phải bằng 0 hoặc lớn hơn.
- Đầu ra luôn là một ảnh PNG bất kể định dạng đầu vào.
