---
description: "Đưa video về một tỷ lệ khung hình mạng xã hội bằng thanh màu đơn sắc, nền mờ hoặc cắt xén."
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: b811bc381357
i18n_hash_version: 2
---

# Thêm viền tỷ lệ {#aspect-pad}

Đưa video vào một tỷ lệ khung hình mục tiêu. Công cụ có thể thêm thanh màu đơn sắc, lấp khoảng trống bằng bản sao mờ của video hoặc cắt khung hình theo hình dạng mục tiêu.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

Chấp nhận dữ liệu biểu mẫu multipart với một tệp video và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| target | string | Không | `"9:16"` | Tỷ lệ khung hình mục tiêu: `16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `3:4` hoặc `custom` |
| ratioW | integer | Không | `1` | Chiều rộng tỷ lệ tùy chỉnh (1-100), dùng khi `target` là `custom` |
| ratioH | integer | Không | `1` | Chiều cao tỷ lệ tùy chỉnh (1-100), dùng khi `target` là `custom` |
| fill | string | Không | `"pad"` | Cách đạt tỷ lệ mục tiêu: `pad`, `blur` hoặc `crop` |
| color | string | Không | `"#000000"` | Màu hex cho các thanh khi `fill` là `pad` (ví dụ `"#000000"` cho màu đen) |
| blur | number | Không | `20` | Sigma làm mờ Gaussian cho nền khi `fill` là `blur` (2-50) |

## Bộ đặt sẵn và chế độ lấp {#presets-and-fill-modes}

Bốn bộ đặt sẵn bao phủ các định dạng mạng xã hội phổ biến. Đầu ra giữ nguyên độ phân giải của nguồn, nên khung vẽ mở rộng (hoặc bị cắt) quanh video thay vì kết xuất ở kích thước pixel cố định.

| Bộ đặt sẵn | Cách dùng phổ biến |
|--------|-------------|
| `9:16` | Reels, TikTok, Shorts, Tin |
| `4:5` | Bài đăng bảng tin Instagram |
| `1:1` | Bài đăng bảng tin vuông |
| `16:9` | YouTube và video ngang khác |

Với hình dạng khác, đặt `target` thành `custom` và truyền `ratioW` cùng `ratioH` dưới dạng số nguyên từ 1 đến 100. Ví dụ, `ratioW: 21` và `ratioH: 9` cho khung siêu rộng 21:9.

Cài đặt `fill` quyết định điều gì xảy ra với khoảng trống giữa video và tỷ lệ mục tiêu:

| Chế độ | Kết quả |
|------|--------|
| `pad` | Giữ khung hình ở kích thước gốc và thêm thanh màu đơn sắc `color` xung quanh. |
| `blur` | Giữ khung hình ở kích thước gốc trên bản sao video đã làm mờ và phóng to. `blur` đặt độ mạnh làm mờ, từ 2 đến 50. |
| `crop` | Phóng video để phủ kín hình dạng mục tiêu và cắt phần thừa. Khung vẽ là tỷ lệ mục tiêu lớn nhất vừa trong nguồn, nên việc cắt không bao giờ phóng to video. |

Ví dụ, để cắt một clip ngang cho bài đăng bảng tin Instagram:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Ví dụ yêu cầu {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Ghi chú {#notes}

- Nếu nguồn đã khớp với tỷ lệ mục tiêu, không có thanh nào để thêm và đầu ra giữ nguyên kích thước của nguồn.
- Dùng `9:16` cho các định dạng mạng xã hội dọc/khổ đứng (TikTok, Reels, Shorts) và `4:5` cho bài đăng bảng tin Instagram, vốn cho nhiều không gian dọc hơn 1:1 mà không cần chiều cao của cả một Reel.
- Track âm thanh được sao chép mà không mã hóa lại, và đầu ra giữ nguyên vùng chứa của đầu vào.
- Để có đệm làm mờ thay vì màu đơn sắc, đặt `fill` thành `blur`.
