---
description: "Giảm kích thước tệp ảnh theo mức chất lượng hoặc theo kích thước tệp mục tiêu."
i18n_source_hash: 78419f49d52c
i18n_provenance: human
i18n_output_hash: 4379dc1547d2
i18n_hash_version: 2
---

# Nén ảnh {#compress}

Giảm kích thước tệp ảnh bằng cách chỉ định mức chất lượng hoặc kích thước tệp mục tiêu tính bằng kilobyte. Công cụ dùng tìm kiếm nhị phân lặp để đạt mục tiêu kích thước một cách chính xác.

Kích thước mục tiêu tính 1 KB bằng 1000 byte, giống như các biểu mẫu tải lên, nên mục tiêu 20 KB không bao giờ trả về quá 20.000 byte. Với các định dạng có thiết lập chất lượng, công cụ giảm chất lượng trước rồi thu nhỏ ảnh từng bước và trả về chiều rộng, chiều cao cuối cùng trong `resizedTo`. PNG động (APNG) không có thiết lập chất lượng nên chế độ kích thước mục tiêu sẽ giữ lại ít khung hình hơn trước (gộp thời gian trễ của các khung hình bị bỏ vào các khung hình được giữ để tổng thời lượng không đổi), sau đó mới thu nhỏ khung hình; GIF cũng không có thiết lập chất lượng nên được thu nhỏ trực tiếp. Nếu ngay cả bước nhỏ nhất cũng không đạt mục tiêu, yêu cầu sẽ thất bại kèm thông báo cho biết điều đó.

Chế độ kích thước tối thiểu hoạt động theo chiều ngược lại. Một số biểu mẫu tải lên từ chối tệp quá nhỏ. Đặt `mode` thành `minSize` và `minSizeKb` thành mức tối thiểu: công cụ giữ nguyên tệp đã đạt mức đó, sau đó tăng chất lượng, rồi phóng to trong giới hạn kích thước, và cuối cùng chèn một đoạn chú thích vào JPEG để bù dung lượng. Phản hồi báo `minSizeAlreadyAbove` khi đầu vào đã đủ lớn, `minSizeUpscaledTo` khi đã phóng to, và `minSizePadded` khi đã bù dung lượng.

## Điểm cuối API {#api-endpoint}

`POST /api/v1/tools/image/compress`

Chấp nhận dữ liệu form multipart với một tệp ảnh và một trường JSON `settings`.

## Tham số {#parameters}

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|-----------|------|----------|---------|-------------|
| mode | string | Không | `"quality"` | Chế độ nén: `quality`, `targetSize`, hoặc `minSize` |
| quality | number | Không | `80` | Mức chất lượng (1-100). Dùng khi chế độ là `quality`. |
| targetSizeKb | number | Không | - | Kích thước tệp mục tiêu tính bằng kilobyte. Dùng khi chế độ là `targetSize`. |
| minSizeKb | number | Không | - | Kích thước tệp tối thiểu tính bằng KB (1 KB = 1000 byte). Bắt buộc khi chế độ là `minSize`. |

## Ví dụ yêu cầu {#example-request}

Nén về chất lượng 60:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

Nén về kích thước mục tiêu 200 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## Ví dụ phản hồi {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## Ghi chú {#notes}

- Ở chế độ `quality`, giá trị thấp hơn tạo tệp nhỏ hơn với nhiều nhiễu nén hơn. Giá trị 80 là mặc định tốt cho dùng trên web.
- Ở chế độ `targetSize`, engine thực hiện nén lặp để đạt gần mục tiêu nhất có thể mà không vượt quá. Với PNG động (APNG) vốn không có thiết lập chất lượng, engine giảm số lượng khung hình trước mà vẫn giữ nguyên tổng thời lượng (gộp độ trễ của khung hình bị bỏ vào khung hình giữ lại), rồi mới thu nhỏ khung hình; `resizedTo` chỉ được trả về khi kích thước ảnh bị thu nhỏ.
- Ở chế độ `minSize`, công cụ tăng tệp lên ít nhất `minSizeKb`. Tệp đã đạt hoặc vượt mức tối thiểu được trả về nguyên vẹn. Nếu không cài đặt nào đạt được mức tối thiểu, yêu cầu thất bại với `MIN_SIZE_UNREACHABLE`.
- Định dạng đầu ra khớp với định dạng đầu vào. Việc nén áp dụng cho mã hóa gốc của định dạng (ví dụ chất lượng JPEG cho tệp JPEG, chất lượng WebP cho tệp WebP).
- Nếu chất lượng mặc định (80) chấp nhận được, bạn có thể bỏ hoàn toàn tham số `quality`.
