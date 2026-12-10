---
description: "Giảm kích thước tệp ảnh theo mức chất lượng hoặc theo kích thước tệp mục tiêu."
i18n_source_hash: 83bbc6cba054
i18n_provenance: human
i18n_output_hash: 83e68dbe377e
i18n_hash_version: 2
---

# Nén ảnh {#compress}

Giảm kích thước tệp ảnh bằng cách chỉ định mức chất lượng hoặc kích thước tệp mục tiêu tính bằng kilobyte. Công cụ dùng tìm kiếm nhị phân lặp để đạt mục tiêu kích thước một cách chính xác.

Kích thước mục tiêu tính 1 KB bằng 1000 byte, giống như các biểu mẫu tải lên, nên mục tiêu 20 KB không bao giờ trả về quá 20.000 byte. Công cụ giảm chất lượng trước. Nếu vẫn chưa đủ, công cụ thu nhỏ ảnh từng bước, và khi đó phản hồi có `resizedTo` kèm chiều rộng và chiều cao cuối cùng. Nếu ngay cả bước nhỏ nhất cũng không đạt mục tiêu, yêu cầu sẽ thất bại kèm thông báo cho biết điều đó.

Chế độ kích thước tối thiểu hoạt động theo chiều ngược lại. Một số biểu mẫu tải lên từ chối tệp quá nhỏ. Đặt `mode` thành `minSize` và `minSizeKb` thành mức tối thiểu: công cụ giữ nguyên tệp đã đạt mức đó, sau đó tăng chất lượng, rồi phóng to trong giới hạn kích thước, và cuối cùng chèn một đoạn chú thích vào JPEG để bù dung lượng. Phản hồi báo `minSizeAlreadyAbove` khi đầu vào đã đủ lớn, `minSizeUpscaledTo` khi đã phóng to, và `minSizePadded` khi đã bù dung lượng.

## API Endpoint {#api-endpoint}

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
- Ở chế độ `targetSize`, engine thực hiện nén lặp để đạt gần mục tiêu nhất có thể mà không vượt quá.
- Ở chế độ `minSize`, công cụ tăng tệp lên ít nhất `minSizeKb`. Tệp đã đạt hoặc vượt mức tối thiểu được trả về nguyên vẹn. Nếu không cài đặt nào đạt được mức tối thiểu, yêu cầu thất bại với `MIN_SIZE_UNREACHABLE`.
- Định dạng đầu ra khớp với định dạng đầu vào. Việc nén áp dụng cho mã hóa gốc của định dạng (ví dụ chất lượng JPEG cho tệp JPEG, chất lượng WebP cho tệp WebP).
- Nếu chất lượng mặc định (80) chấp nhận được, bạn có thể bỏ hoàn toàn tham số `quality`.
