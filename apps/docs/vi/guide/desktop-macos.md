---
i18n_source_hash: 3f1030cf4668
i18n_provenance: human
i18n_output_hash: 31efc6eb82fa
i18n_hash_version: 2
---
# SnapOtter cho Mac {#snapotter-for-mac}

Ứng dụng desktop của SnapOtter chạy các công cụ giống như image Docker ngay trên chiếc Mac của bạn, không cần Docker. Nó chạy SnapOtter bên trong một máy ảo Linux nhỏ do framework Virtualization của Apple cung cấp, và chỉ cửa sổ SnapOtter mới nói chuyện được với nó. Ứng dụng được xây dựng cho Apple silicon (M1 trở lên) và cần macOS 14 trở lên. Đã được kiểm thử trên macOS 26. Mac dùng chip Intel không được hỗ trợ.

## Cài đặt {#install}

1. Tải ảnh đĩa từ [trang tải xuống](https://snapotter.com/download) (liên kết trực tiếp: `https://dl.snapotter.com/latest/SnapOtter.dmg`), mở nó và kéo SnapOtter vào Applications.
2. Mở SnapOtter. Lần khởi động đầu tiên sẽ tải runtime (khoảng 1 GB), kiểm tra chữ ký và checksum, rồi giải nén thành khoảng 4,5 GB. Trên các máy Mac thử nghiệm của chúng tôi, việc giải nén mất 24 giây trên M2 Max và 39 giây trên M4 MacBook Air, sau khi tải xong. Hãy để trống khoảng 11 GB dung lượng đĩa.

Ứng dụng kiểm tra phiên bản mới. Bạn có thể tắt việc này trong menu SnapOtter (xem [Cập nhật](#updates)).

Màn hình thiết lập có hộp kiểm **Share anonymous usage and crash reports**. Nó không gửi tên tệp, nội dung tệp hay thông tin cá nhân, và bạn có thể đổi lại sau trong Cài đặt.

### Gatekeeper {#gatekeeper}

Ứng dụng được ký bằng Apple Developer ID và được Apple công chứng (notarize), nên nó mở như mọi ứng dụng Mac khác. Danh tính ký là "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)". Để kiểm tra, hãy chạy `codesign -dv --verbose=2 /Applications/SnapOtter.app` và đọc các dòng `Authority` và `TeamIdentifier`. macOS có thể hỏi bạn xác nhận một lần rằng bạn muốn mở ứng dụng tải từ internet. Nếu nó báo không thể xác minh ứng dụng, nhiều khả năng bản tải đã bị hỏng hoặc bị chỉnh sửa. Hãy xóa nó, tải lại, và [xác minh nó](#verify).

### Xác minh bản tải xuống {#verify}

Mỗi bản phát hành có một tệp `SHA256SUMS` cạnh các trình cài đặt. Hãy dùng liên kết có số phiên bản từ trang tải xuống, để tên tệp khớp với tệp checksum:

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

So sánh kết quả với dòng của tệp đó trong `SHA256SUMS`. Tệp checksum cũng được ký bằng [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); khóa công khai là dòng thứ hai của giá trị `current` đã giải mã base64 trong [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) của kho mã nguồn. Công chứng là cơ chế kiểm tra riêng của Apple, nên bản thân ảnh đĩa không có chữ ký minisign.

## Khởi động và tắt {#startup-and-shutdown}

Sau khi thiết lập, SnapOtter sẵn sàng sau khoảng 6 đến 7 giây khi khởi động nguội trên M2 Max (11 giây trên M4 Air), và khoảng 5 đến 6 giây (8 giây trên Air) khi nó vừa chạy gần đây. Thoát bằng Cmd+Q sẽ dừng mọi thứ gọn gàng trong khoảng 3 giây. Tắt máy hoặc khởi động lại Mac cũng cho kết quả tương tự.

Nếu mất điện hoặc bạn buộc khởi động lại, bạn có thể mất các thay đổi trong vài giây cuối. Những tệp bạn đã hoàn tất từ trước vẫn an toàn.

## Mở tệp {#open-files}

SnapOtter xuất hiện trong menu **Open With** của Finder cho các loại tệp mà công cụ của nó chấp nhận. Mở tệp được hỗ trợ theo cách đó, bằng `open -a SnapOtter.app <file>`, hoặc kéo tệp vào biểu tượng SnapOtter trên Dock sẽ đưa cửa sổ lên trước và tải tệp vào công cụ phù hợp. Kéo tệp vào cửa sổ SnapOtter sẽ dùng vùng thả của công cụ thay vào đó.

## Bộ nhớ và công cụ AI {#memory-and-ai}

SnapOtter cấp cho máy ảo của nó một nửa bộ nhớ của Mac, tối thiểu 4,5 GB và tối đa 8 GB:

| Mac của bạn | VM của SnapOtter |
|---|---|
| 8 GB | 4,5 GB |
| 16 GB trở lên | 8 GB |

Bộ nhớ mà VM đã dùng sẽ ở lại với nó cho đến khi bạn thoát SnapOtter. Trên Mac 8 GB, hãy thoát SnapOtter khi dùng xong.

Các công cụ AI chạy trên bộ xử lý của Mac. Apple không cho máy ảo truy cập GPU, nên chúng vẫn hoạt động nhưng chậm hơn so với card đồ họa. Nhận dạng văn bản (OCR) ở chất lượng cao nhất chạy được với mức 4,5 GB, nên nó hoạt động trên mọi máy Mac được hỗ trợ.

## Dung lượng đĩa {#disk-space}

Tệp và mô hình AI của bạn nằm trong một ảnh đĩa duy nhất, `~/Library/Application Support/SnapOtter/vm/data.img`. Finder hiển thị nó là 256 GB, nhưng nó chỉ chiếm dung lượng mà SnapOtter đã ghi. Hãy dùng Get Info và xem "on disk". Sau lần khởi động đầu, nó khoảng 430 MiB, và cài các mô hình OCR sẽ đưa nó lên khoảng 860 MiB. Xóa tệp trong SnapOtter sẽ trả dung lượng lại cho Mac của bạn. Cài đặt lớp vỏ của SnapOtter, như cổng đã lưu và kiểm tra cập nhật, nằm trong `~/Library/Application Support/SnapOtter/shell.json`, và dữ liệu trình duyệt đã lưu (chữ ký, mẫu, tự động lưu của trình chỉnh sửa) nằm trong `~/Library/WebKit/com.snapotter.desktop`.

SnapOtter kiểm tra dung lượng trống của Mac, không phải của ảnh đĩa, vì đó là con số sẽ cạn. Dưới 5 GB trống, nó hiện cảnh báo. Dưới 2 GB, nó dừng VM trước khi việc ghi bắt đầu lỗi, và khởi động lại khi bạn đã giải phóng dung lượng và chọn **Try again**.

## Sao lưu {#backups}

SnapOtter loại trừ thư mục `vm/` của nó khỏi Time Machine, nên thư viện đã lưu của bạn không được sao lưu. Hãy tải xuống mọi thứ bạn muốn giữ, hoặc sao chép ra ngoài bằng cách khác.

## Mạng {#network}

Máy ảo có thể truy cập internet, thứ nó cần để tải các mô hình AI. Không có gì bên ngoài Mac của bạn truy cập được SnapOtter.

## Cập nhật {#updates}

SnapOtter kiểm tra `dl.snapotter.com` để tìm phiên bản mới sau khi khởi động một phút rồi mỗi ngày một lần. Yêu cầu này không mang định danh nào và tách biệt với phân tích: tắt nó bằng **Check for Updates Automatically** trong menu SnapOtter, và dùng **Check for Updates…** bất cứ lúc nào bạn muốn. Khi có phiên bản mới, SnapOtter hỏi trước khi tải bất cứ thứ gì. Nó kiểm tra chữ ký của bản tải, thay ứng dụng và khởi động lại. Nếu vẫn còn việc đang chạy, như một tác vụ hay một lượt tải lên, nó hỏi lại trước khi khởi động lại.

## Các thành phần nằm ở đâu {#where-things-live}

| Mục | Vị trí |
|---|---|
| Ứng dụng | `/Applications/SnapOtter.app` |
| Runtime, tệp của bạn, cài đặt | `~/Library/Application Support/SnapOtter/` (ảnh đĩa nằm trong thư mục `vm/` của nó) |
| Nhật ký | `~/Library/Application Support/SnapOtter/logs/` |

## Khắc phục sự cố {#troubleshooting}

- **"SnapOtter can't be opened"** ở lần khởi chạy đầu: xem [Gatekeeper](#gatekeeper).
- **"Port 1349 is in use"**: đóng chương trình đang dùng cổng đó rồi nhấp **Try again**, hoặc nhấp **Use a different port**. Cổng mới sẽ đặt lại các tùy chọn mà cửa sổ lưu giữ, như giao diện, ngôn ngữ, chữ ký đã lưu và tự động lưu của trình chỉnh sửa.
- **Mọi trường hợp khác**: thẻ lỗi có **Copy diagnostics**, lược bỏ tên người dùng và thư mục home của bạn, và **Repair runtime**, tải lại runtime và giữ nguyên tệp của bạn.

## Gỡ cài đặt {#uninstall}

1. Thoát SnapOtter.
2. Kéo SnapOtter từ Applications vào Trash.
3. Để xóa luôn dữ liệu của bạn, hãy chọn **Xóa dữ liệu SnapOtter…** trong menu SnapOtter trước khi kéo ứng dụng vào Trash, hoặc xóa `~/Library/Application Support/SnapOtter`, `~/Library/WebKit/com.snapotter.desktop`, `~/Library/Caches/com.snapotter.desktop` và `~/Library/Preferences/com.snapotter.desktop.plist` sau khi thoát. Chỉ kéo ứng dụng vào Trash sẽ để chúng nguyên tại chỗ.
