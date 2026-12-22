---
description: "Chỉnh sửa PDF ngay trong trình duyệt. Sửa văn bản, thêm nội dung, chú thích, điền và tạo biểu mẫu, ký, biên tập (redact), sắp xếp lại trang và so sánh các phiên bản, tất cả được xử lý trên máy chủ của riêng bạn."
i18n_source_hash: 3c9db1d2b295
i18n_provenance: machine
i18n_output_hash: 06975523cac7
i18n_hash_version: 2
---

# PDF Editor {#pdf-editor}

PDF Editor mở một tệp PDF trong không gian chỉnh sửa đầy đủ tại `/pdf-editor`. Bạn có thể sửa văn bản đã có trên trang, thêm văn bản và hình ảnh, đánh dấu tài liệu, điền hoặc tạo biểu mẫu, ký, biên tập vĩnh viễn (redact) và sắp xếp lại các trang. Giống mọi công cụ khác của SnapOtter, tệp được xử lý trên máy chủ của bạn. Trình duyệt vẽ các trang và thu thập các chỉnh sửa của bạn, còn máy chủ tạo ra tệp PDF bạn tải xuống.

Về giao diện HTTP, xem [PDF Editor trong tài liệu tham khảo REST API](/vi/api/rest#pdf-editor).

## Mở một tệp PDF {#open}

Bất kỳ cách nào sau đây đều bắt đầu một phiên chỉnh sửa:

- **Thanh điều hướng trên cùng**: chọn **PDF Editor** (trên điện thoại là thanh dưới cùng), rồi thả một tệp PDF vào trang, chọn một tệp từ thiết bị của bạn, hoặc dùng **Open from library** khi thư viện tệp được bật.
- **Công cụ**: mở công cụ **PDF Editor** và chọn **Open PDF editor**.
- **Tệp**: chọn một tệp PDF trong thư viện và chọn **Open in PDF Editor**. Khi đó **Save to library** sẽ thêm một phiên bản mới của tệp đó thay vì một bản sao riêng, và phiên bản trước vẫn nằm trong lịch sử của nó.
- **Kết quả của một công cụ**: sau khi một công cụ PDF hoàn tất với một tệp PDF duy nhất (merge, compress, OCR và các công cụ tương tự), chọn **Edit in PDF Editor** để tiếp tục trên đầu ra của nó. Nếu trình chỉnh sửa đang giữ các chỉnh sửa chưa lưu, nó sẽ hỏi trước khi thay thế.

Một tệp PDF được bảo vệ bằng mật khẩu sẽ yêu cầu mật khẩu và thử lại nếu bạn nhập sai. Trình chỉnh sửa tải tệp lên một lần và giữ một bản làm việc trên máy chủ trong suốt phiên, nên một tệp PDF lớn không bị gửi lại ở mỗi lần lưu.

## Xem và điều hướng {#view}

- Các trang cuộn liên tục và chỉ được kết xuất khi xuất hiện trong khung nhìn, nên tài liệu dài vẫn nhẹ.
- Thu phóng bằng thanh công cụ, thao tác chụm ngón tay trên màn hình cảm ứng hoặc bàn phím. Vừa chiều rộng, vừa trang và kích thước thực nằm trong menu thu phóng. **Rotate view** xoay phần hiển thị mà không thay đổi tệp.
- Thanh trạng thái hiển thị số trang và mức thu phóng. Nhập một số vào đó để chuyển đến một trang.
- Chọn và sao chép văn bản trực tiếp từ trang. **Search** (Ctrl/Cmd+F) liệt kê mọi kết quả với tùy chọn phân biệt hoa thường và khớp nguyên từ, đồng thời tô sáng chúng trên trang.
- Bảng bên có các tab **Pages** (hình thu nhỏ), **Bookmarks**, **Search**, **Comments**, **Attachments**, **Layers**, **Signatures** và **Redactions**. Layers bật tắt nội dung tùy chọn (chỉ để xem).
- **Print** trong menu lưu in trạng thái hiện tại do máy chủ kết xuất, bao gồm cả các chỉnh sửa.

## Sửa văn bản có sẵn {#edit-text}

Chọn **Edit text** và nhấp vào một dòng văn bản. Gõ đè lên đó, rồi nhấn Enter để áp dụng hoặc Esc để hủy. Bảng thuộc tính thay đổi phông chữ, cỡ chữ, màu, chữ đậm và chữ nghiêng của đoạn văn bản đã sửa.

Việc chỉnh sửa diễn ra theo từng span, tức một đoạn văn bản liền mạch trong cùng một phông chữ và cỡ chữ. Nó không tự dàn lại đoạn văn: nếu văn bản mới dài hơn bản gốc, nó sẽ tràn ra và trình chỉnh sửa cảnh báo rằng nó chồng lên nội dung phía sau. Với những bản viết lại dài hơn, hãy xóa span đó và thêm một hộp văn bản.

Khi bạn lưu, máy chủ xóa các glyph gốc và ghi văn bản mới:

- Nó dùng lại phông chữ nhúng của chính tệp PDF khi phông chữ đó có đủ mọi ký tự bạn đã gõ.
- Nếu không, nó chọn phông gần nhất trong bộ Noto đi kèm (sans, serif, mono) và hiển thị ghi chú **font fallback** trên span.
- Các span từ lớp văn bản OCR cũng vẽ lại những chữ đã quét nằm bên dưới.

**Find and replace** (Ctrl/Cmd+H, hoặc Cmd+Option+F trên Mac) chạy cùng thao tác sửa đó trên toàn bộ tài liệu. Một kết quả khớp đi qua văn bản có kiểu khác nhau sẽ bị bỏ qua, và ghi chú khi lưu cho biết số lượng.

## Thêm nội dung {#add-content}

| Công cụ | Nó thêm gì |
|---|---|
| **Add text** | Một hộp văn bản với phông chữ, cỡ chữ, màu, đậm, nghiêng, gạch chân, căn lề, giãn dòng, nền, viền, xoay và độ mờ. Văn bản từ phải sang trái và văn bản CJK được định hình đúng. |
| **Add image** | PNG, JPEG, WebP hoặc SVG (được raster hóa). Di chuyển, đổi kích thước, xoay, cắt và đặt độ mờ. |
| **Whiteout** | Một hộp tô màu đặt trên nội dung. Nó che những gì nằm dưới trên trang nhưng **không** xóa chúng. Dùng [biên tập (redaction)](#redact) cho mọi nội dung nhạy cảm. |
| **Link** | Một vùng nhấp được trỏ đến địa chỉ web (`http`, `https`, `mailto`) hoặc một trang khác. Các liên kết có sẵn có thể được sửa hoặc xóa. |
| **Crop pages** | Đặt khung cắt cho một trang, mọi trang hoặc một phạm vi. Không có gì bị xóa: nội dung nằm ngoài vùng cắt vẫn còn trong tệp. |

Hộp văn bản có thể được lưu dưới dạng nội dung trang hoặc dưới dạng chú thích FreeText, vốn vẫn chỉnh sửa được trong các trình đọc PDF khác.

## Chú thích và bình luận {#annotate}

Mọi đánh dấu đều là chú thích PDF gốc, nên các trình đọc khác cũng hiển thị chúng.

- **Highlight, underline, strikethrough, squiggly**: chọn văn bản rồi chọn công cụ (hoặc chọn công cụ trước rồi chọn văn bản).
- **Sticky note**, **freehand** (bút và bút dạ quang có sẵn, kèm cục tẩy cho nét vẽ), **shapes** (hình chữ nhật, elip, đường thẳng, mũi tên, polyline, đa giác, đám mây) và **stamps** (mẫu có sẵn như Approved, Draft và Confidential, văn bản tùy chỉnh hoặc một hình ảnh).
- **Measure**: đặt tỉ lệ từ một khoảng cách đã biết, rồi đo khoảng cách, chu vi và diện tích. Kết quả được lưu dưới dạng chú thích đo lường cùng nhãn của nó.
- **Bảng Comments**: liệt kê mọi chú thích kèm tác giả, ngày, trạng thái và các phản hồi, và nhảy đến chú thích đó. Các phản hồi và thay đổi trạng thái (accepted, rejected, completed, cancelled) được lưu vào tệp.
- Các chú thích đã có sẵn trong PDF đều chọn được. Di chuyển, đổi kích thước, đổi kiểu, sửa hoặc xóa chúng như các chú thích mới.

## Điền và tạo biểu mẫu {#forms}

Một tệp PDF có trường biểu mẫu sẽ hiển thị một biểu ngữ và tô sáng các trường. Nhấp vào một trường để điền: văn bản (một dòng, nhiều dòng, comb), hộp kiểm, nút radio, danh sách thả xuống và hộp danh sách. Giá trị được lưu theo tên trường cùng các giá trị xuất thật của tệp.

Công cụ **Form** tạo, sửa và xóa các trường: văn bản, hộp kiểm, nhóm radio, danh sách thả xuống, hộp danh sách, ô giữ chỗ chữ ký và nút. Mỗi trường có tên, chú giải, cờ bắt buộc và chỉ đọc, giá trị mặc định, các tùy chọn (nhãn hiển thị và giá trị được lưu) và cài đặt phông chữ. Xóa một nút của nhóm radio chỉ xóa nút đó. Một trường mới dùng lại tên đã có sẽ dùng chung giá trị, và trình chỉnh sửa sẽ cảnh báo bạn.

Script và phép tính của trường không chạy (xem [giới hạn](#limits)).

## Ký {#sign}

Có hai loại chữ ký, và chúng là hai thứ khác nhau.

**Chữ ký trực quan.** Vẽ, gõ hoặc tải lên một chữ ký, chữ viết tắt hoặc ngày hôm nay, rồi nhấp vào trang để đặt. Đó là một hình ảnh trên trang, không phải chữ ký mật mã. Các chữ ký đã lưu chỉ nằm trong trình duyệt này. Nhấp vào một trường chữ ký trống sẽ mở bảng chữ ký cho trường đó.

**Chữ ký bằng chứng chỉ.** Chọn **Sign with a certificate**, tải lên tệp `.p12` hoặc `.pfx` (tối đa 100 KB) cùng mật khẩu của nó, rồi chọn vị trí đặt: một trường chữ ký trống có sẵn, một ô mới bạn vẽ, hoặc ẩn. Lý do, địa điểm và thông tin liên hệ là tùy chọn. Chữ ký được thêm vào ở bước cuối cùng của lần lưu, nên mọi thứ khác trong tài liệu đã được chốt trước. Chứng chỉ và mật khẩu của nó chỉ được dùng cho đúng lần lưu đó và không bao giờ được lưu trữ, cũng không bao giờ được ghi vào bản nháp khôi phục.

Bảng **Signatures** liệt kê các chữ ký đã có trong một tệp PDF: người ký, thời điểm ký, nội dung còn nguyên vẹn hay không, có thay đổi nào sau khi ký hay không, và chữ ký có bao phủ toàn bộ tài liệu hay không. Nó đọc dữ liệu của chính tệp. Nó không kiểm tra chứng chỉ có liên kết đến một cơ quan tin cậy hay không và không bao giờ gửi yêu cầu mạng (không tra cứu thu hồi hay dấu thời gian).

Lưu một tệp PDF đã mang chữ ký số sẽ ghi lại tệp, điều này làm mất hiệu lực của chữ ký đó. Trình chỉnh sửa yêu cầu bạn xác nhận trước.

## Biên tập (Redact) {#redact}

Biên tập xóa nội dung vĩnh viễn khi bạn lưu. Đánh dấu những gì cần xóa, xem lại danh sách trong bảng **Redactions**, rồi lưu. Trình chỉnh sửa yêu cầu xác nhận một lần khi đã có dấu đánh dấu.

Bạn có thể đánh dấu bằng cách:

- **Vẽ một vùng.** Mọi thứ mà ô chạm vào đều bị xóa.
- **Chọn văn bản.** Chỉ những ký tự được chọn bị xóa, nên các dòng lân cận có khoảng cách dòng sát vẫn còn nguyên.
- **Redact all matches** trong Search. Máy chủ tìm lại trong tệp tại thời điểm lưu và có thể tìm thấy nhiều hơn hoặc ít hơn vài kết quả so với số lượng trình chỉnh sửa đã hiển thị.

Những gì một lần biên tập xóa đi:

- Văn bản, điểm ảnh của hình ảnh và nét đồ họa vector nằm dưới mỗi dấu đánh dấu. Ô được tô bằng màu bạn chọn, kèm văn bản phủ tùy chọn.
- Chú thích, trường biểu mẫu và liên kết chạm vào một dấu đánh dấu.
- Với biên tập theo tìm kiếm, mọi lần xuất hiện của cụm từ trong bình luận, địa chỉ liên kết, giá trị biểu mẫu, dấu trang, tệp đính kèm, cùng thuộc tính của tài liệu và siêu dữ liệu XMP.

Những gì nó không làm:

- Nó không xóa siêu dữ liệu mà bạn không nhắc đến trong tìm kiếm. Bật **Also remove document metadata** để xóa tiêu đề, tác giả, chủ đề và từ khóa của tệp đã lưu.
- Nó không thay đổi bản gốc trên thiết bị hoặc trong thư viện của bạn. Hãy lưu một bản sao và giữ bản gốc ở nơi an toàn.
- Một chỉnh sửa văn bản bên trong vùng đã biên tập sẽ bị bỏ, và ghi chú khi lưu cho biết điều đó.

Chỉ dùng [Whiteout](#add-content) để che phủ cho đẹp. Văn bản nằm dưới hộp whiteout vẫn còn trong tệp.

## Trang {#pages}

Bảng **Pages** làm việc trên hình thu nhỏ: kéo để sắp xếp lại, chọn nhiều trang (nhấp, Shift hoặc Ctrl/Cmd, nhấn giữ trên màn hình cảm ứng), xoay, xóa, nhân đôi, chèn một trang trống (cùng kích thước, A4, Letter hoặc tùy chỉnh), chèn trang từ một tệp PDF hoặc hình ảnh khác, thay một trang, hoặc trích phần đã chọn sang một tệp PDF mới. Xóa một trang cũng xóa các chỉnh sửa của nó trong cùng một bước hoàn tác.

## Cài đặt tài liệu {#document}

- **Bookmarks**: thêm từ trang hiện tại, đổi tên, kéo để sắp xếp lại và lồng nhau, xóa.
- **Page labels** (số La Mã, tiền tố, v.v.) và **metadata** (tiêu đề, tác giả, chủ đề, từ khóa).
- **Attachments**: xem và tải xuống các tệp nhúng, thêm tệp, xóa chúng.

## Đầu trang, chân trang, số Bates và hình mờ {#page-marks}

Mỗi mục có một hộp thoại với bản xem trước trực tiếp và phạm vi trang.

- **Header và footer** với văn bản bên trái, giữa và bên phải. Các token `{page}`, `{pages}`, `{date}` và `{title}` điền số trang, tổng số trang, ngày lưu và tiêu đề tài liệu. Có thể bỏ qua trang đầu.
- **Bates numbering** với tiền tố, hậu tố, số bắt đầu, số chữ số và một trong sáu vị trí ở góc hoặc cạnh.
- **Watermark** bằng văn bản hoặc hình ảnh: độ mờ, xoay, căn giữa hoặc lát gạch, nằm trên hoặc dưới nội dung trang.

Những thứ này được vẽ vào tệp đã lưu như nội dung trang. Chúng không phải chú thích có thể gỡ bỏ.

## Lưu và xuất {#export}

**Save** tải xuống tệp PDF đã chỉnh sửa. Menu bên cạnh có **Save to library**, **Download** và **Print**. Lưu vào thư viện từ một tệp bạn đã mở từ Files sẽ thêm một phiên bản mới của tệp đó.

Các tùy chọn xuất, được áp dụng khi lưu:

- **Flatten** chú thích và trường biểu mẫu thành nội dung trang.
- **Remove metadata**.
- **Linearize** để xem web nhanh.
- **Password protect**: mật khẩu mở, mật khẩu chủ sở hữu và quyền (in, sao chép, sửa đổi, chú thích, điền biểu mẫu).
- Với PDF/A, dùng [PDF/A Converter](/vi/tools/pdf/pdfa-convert) trên kết quả.

Các ghi chú từ lần lưu gần nhất (phông chữ dự phòng, một kết quả khớp bị bỏ qua, một chữ ký không còn hợp lệ) được liệt kê từ số lượng cảnh báo trên thanh trạng thái.

## PDF quét: làm cho chỉnh sửa được {#ocr}

Khi một tệp PDF là bản quét, trình chỉnh sửa đưa ra **Make editable**. Chọn ngôn ngữ OCR và nó nhận dạng văn bản rồi tải lại kết quả làm tài liệu gốc mới. Việc này đặt lại lịch sử hoàn tác của bạn, và trình chỉnh sửa cảnh báo bạn trước khi bắt đầu. Sau đó, các từ đã nhận dạng có thể được sửa như mọi văn bản khác. OCR cần engine OCR trên máy chủ của bạn, cùng engine mà công cụ [OCR PDF](/vi/tools/pdf/ocr-pdf) dùng.

## So sánh {#compare}

Chọn **Compare with another PDF** trên thanh trên cùng, rồi chọn một tệp PDF thứ hai từ thiết bị của bạn. Nó ở lại trong trình duyệt của bạn và không bao giờ được tải lên, và tệp được bảo vệ bằng mật khẩu sẽ yêu cầu mật khẩu. Tài liệu đang mở được so sánh ở trạng thái lúc mở, không có các chỉnh sửa chưa lưu của bạn. Hai tài liệu cuộn và thu phóng cùng nhau cạnh nhau, từng trang một. **Differences** phủ lên một bản so sánh điểm ảnh màu đỏ, và danh sách **Changes** hiển thị các thay đổi văn bản ở mức từ và nhảy đến từng thay đổi. Khi số trang khác nhau, các trang không có trang tương ứng được tính là đã thay đổi.

## Bản nháp và khôi phục {#drafts}

Công việc của bạn được lưu vào IndexedDB của trình duyệt khoảng một giây rưỡi sau mỗi thay đổi: tệp gốc, các chỉnh sửa và những hình ảnh bạn đã thêm. Nếu tab bị đóng, trình duyệt gặp sự cố hoặc phiên trên máy chủ hết hạn, trang bắt đầu của PDF Editor sẽ đề nghị khôi phục, và trình chỉnh sửa tự khởi động lại phiên từ bản gốc đã lưu.

- Bản nháp chỉ nằm trong trình duyệt này, mỗi tệp một bản, và trang bắt đầu liệt kê năm bản gần nhất.
- Một tài liệu có tổng bản gốc cộng tệp đã thêm hơn 150 MB sẽ không có bản nháp.
- Chứng chỉ và mật khẩu chứng chỉ không bao giờ được ghi vào bản nháp.
- Đóng mà không lưu thì bản nháp bị xóa.
- Các phiên trên máy chủ bị xóa khi bạn đóng tab, và hết hạn sau [`PDF_EDITOR_SESSION_TTL_HOURS`](/vi/guide/configuration#processing-limits) không hoạt động.

Hoàn tác và làm lại bao phủ mọi thao tác, và lịch sử được giữ sau các lần lưu.

## Di động {#mobile}

Trên điện thoại, các tính năng tương tự nằm sau một thanh dưới cùng mở ra các bảng cho công cụ, trang, bảng điều khiển và thuộc tính. Chụm để thu phóng và kéo bằng hai ngón để di chuyển. Một ngón vẽ khi một công cụ vẽ đang bật và cuộn trong các trường hợp khác. Việc chọn bằng cảm ứng có tay cầm lớn hơn, và nhấn giữ một đối tượng sẽ mở menu của nó (sao chép, nhân đôi, xóa, bình luận, thứ tự).

## Phím tắt {#shortcuts}

Ctrl là Cmd trên Mac. Phím tắt bị bỏ qua khi bạn đang nhập vào một trường hoặc khi một hộp thoại đang mở.

| Phím tắt | Thao tác |
|---|---|
| Ctrl+Z | Hoàn tác |
| Ctrl+Shift+Z hoặc Ctrl+Y | Làm lại |
| Ctrl+F | Tìm trong tài liệu |
| Ctrl+H (Cmd+Option+F trên Mac) | Tìm và thay thế |
| Page Down, Page Up | Trang tiếp theo, trang trước |
| Home, End | Trang đầu, trang cuối |
| `+` hoặc `=`, `-` | Phóng to, thu nhỏ |
| `0` | Vừa trang |
| Ctrl+Alt+1 | Kích thước thực |
| Ctrl+Alt+2 | Vừa chiều rộng |
| Tab, Shift+Tab | Chọn đối tượng tiếp theo, trước đó trên trang (công cụ Select) |
| Enter | Sửa đối tượng đã chọn, chẳng hạn một hộp văn bản |
| Phím mũi tên | Di chuyển vùng chọn 1 point (10 khi giữ Shift) |
| Delete hoặc Backspace | Xóa vùng chọn |
| Ctrl+C, Ctrl+X, Ctrl+V | Sao chép, cắt, dán. Dán một hình ảnh từ khay nhớ tạm của hệ thống sẽ thêm nó như một hình ảnh |
| Ctrl+D | Nhân đôi vùng chọn |
| Ctrl+A | Chọn mọi đối tượng trên trang (công cụ Select) |
| Esc | Bỏ vùng chọn, đóng một menu hoặc hủy hình đang vẽ |
| Enter (khi đang vẽ hình hoặc phép đo) | Hoàn tất hình |
| Backspace (khi đang vẽ) | Xóa điểm cuối cùng |
| Enter, Delete, Esc (công cụ Form) | Sửa, xóa hoặc bỏ chọn trường đã chọn |
| Shift khi kéo | Giữ tỉ lệ, hoặc bắt góc xoay theo bước 15 độ |
| Ctrl khi kéo | Tắt chế độ bắt dính |
| Alt khi kéo (công cụ Select) | Buộc dùng khung chọn thay vì chọn văn bản |

## Giới hạn và những gì không được hỗ trợ {#limits}

- **Chỉnh sửa văn bản ở mức span.** Không có dàn lại đoạn văn. Chỉnh sửa dài nghĩa là dùng một hộp văn bản mới.
- **JavaScript của biểu mẫu không chạy.** Các trường tính toán, xác thực và hành động vẫn nằm trong tệp nhưng không được thực thi. Giá trị bạn gõ được lưu nguyên trạng.
- **Biểu mẫu XFA không thể điền.** Trình chỉnh sửa hiển thị các trường AcroForm của tài liệu khi có, và cho biết khi chỉ có XFA.
- **Độ tin cậy của chữ ký không được xác minh.** Bảng Signatures chỉ báo cáo tính toàn vẹn và việc sửa đổi, không kiểm tra chuỗi chứng chỉ, thu hồi hay dấu thời gian, và không truy cập mạng.
- **Một số tính năng của tài liệu không giữ lại sau khi lưu.** JavaScript cấp tài liệu, `/OpenAction`, PDF portfolio và ngày của tệp đính kèm bị bỏ. Named destination được ghi thành đích đến trang tường minh. Bookmark, nhãn trang, siêu dữ liệu, XMP, nội dung tùy chọn, tùy chọn hiển thị và tệp nhúng được giữ lại.
- **PDF có gắn thẻ (tagged).** Các thẻ cấu trúc có thể không còn khớp với các trang đã sửa, và ghi chú khi lưu cho biết điều đó. Khắc phục khả năng truy cập nằm ngoài phạm vi.
- **Văn bản chèn vào dùng phông chữ đi kèm.** Văn bản bạn thêm hoặc gõ lại chỉ có thể dùng phông chữ nhúng gốc (cho các span có sẵn) hoặc các phông máy chủ có: Noto Sans, Serif, Mono và Sans CJK, cùng Ả Rập, Do Thái, Devanagari, Bengali và Thái, và các phông chuẩn Helvetica, Times và Courier. Một phông chưa được cài sẽ chuyển sang phông gần nhất kèm thông báo.
- **Giới hạn** về số trang, số đối tượng, kích thước tệp đã thêm và số phiên đang mở do quản trị viên của bạn đặt. Số trang mặc định bị giới hạn ở 2,000.
- Cộng tác theo thời gian thực không được hỗ trợ.

## Ghi chú tự lưu trữ {#self-hosting}

- **Phông chữ.** Image bao gồm bộ phông Noto mà trình chỉnh sửa dùng, được cài tại `/usr/share/fonts`. Nếu bạn tự build image, hãy cài Noto Sans, Noto Serif, Noto Sans Mono, các họ CJK và các phông chữ viết nêu trên, hoặc trỏ `PDF_EDITOR_FONT_DIRS` đến các thư mục chứa chúng. Phông bị thiếu sẽ chuyển sang phông chuẩn kèm cảnh báo, và không làm lần lưu thất bại.
- **Ký.** Việc ký bằng chứng chỉ và xác thực chữ ký chạy trong môi trường Python của máy chủ, có sẵn trong image.
- **OCR.** Make editable dùng cùng engine OCR với các công cụ OCR.
- **Giới hạn và phiên.** Các biến `PDF_EDITOR_*` trong [Cấu hình](/vi/guide/configuration#processing-limits) đặt giới hạn về trang, đối tượng, tệp đã thêm và tài liệu chỉnh sửa, số phiên một người dùng được giữ mở, thời gian một phiên nhàn rỗi tồn tại và nơi tìm phông chữ.
- **Quyền.** Trình chỉnh sửa nằm sau cùng quy tắc truy cập công cụ như các công cụ PDF khác, nên một vai trò không có quyền với công cụ PDF Editor không thể mở hoặc lưu.
- **Lưu trữ.** Các phiên và tệp đã thêm của chúng nằm trong object storage bạn đã cấu hình và được tác vụ dọn dẹp xóa khi hết hạn.
