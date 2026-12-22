---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: 39f349e3da18
i18n_hash_version: 2
---
# SnapOtter cho Windows {#snapotter-for-windows}

Ứng dụng desktop của SnapOtter chạy các công cụ giống như image Docker ngay trên PC của bạn, không cần Docker. Nó chạy SnapOtter bên trong WSL 2, tức Windows Subsystem for Linux đi kèm Windows, và chỉ cửa sổ SnapOtter mới nói chuyện được với nó. Ứng dụng được xây dựng cho PC Intel và AMD 64-bit và đã được kiểm thử trên Windows 10 22H2 (build 19045).

## Yêu cầu {#requirements}

- Windows 11, hoặc Windows 10 phiên bản 2004 (build 19041) trở lên, trên PC x64. Windows on Arm chưa được hỗ trợ.
- WSL 2. Nếu chưa cài, SnapOtter đề nghị cài giúp bạn (xem [Lần chạy đầu tiên](#first-run)).
- Ảo hóa phần cứng được bật (Intel VT-x hoặc AMD-V). Hầu hết PC đã bật sẵn.
- Khoảng 16 GB dung lượng đĩa trống cho lần thiết lập đầu: 2,7 GB tải xuống, 8,4 GB sau khi giải nén và 5 GB chỗ để làm việc.
- RAM từ 8 GB trở lên. Nhận dạng văn bản (OCR) và các công cụ AI cần WSL có tối thiểu 4,5 GB.

## Cài đặt {#install}

1. Tải trình cài đặt từ [trang tải xuống](https://snapotter.com/download) (liên kết trực tiếp: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) và mở nó. Nó chỉ cài cho người dùng của bạn và không yêu cầu quyền quản trị viên.
2. Mở SnapOtter từ menu Start.

### SmartScreen {#smartscreen}

Trình cài đặt được ký bằng Azure Artifact Signing. Windows SmartScreen xây dựng độ tin cậy theo từng nhà phát hành và từng tệp, nên khi một bản phát hành còn mới, nó vẫn có thể báo "Windows protected your PC" hoặc "unrecognized app". Nếu vậy, hãy nhấp chuột phải vào trình cài đặt, mở **Properties**, và trên tab **Digital Signatures** kiểm tra rằng chữ ký hợp lệ và người ký là CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. Sau đó chọn **More info** rồi **Run anyway**. Để chắc chắn tệp đúng là tệp chúng tôi đã phát hành, hãy [xác minh bản tải xuống](#verify) trước.

### Xác minh bản tải xuống {#verify}

Mỗi bản phát hành có một tệp `SHA256SUMS` cạnh các trình cài đặt. Trang tải xuống liên kết tới trình cài đặt có số phiên bản, tên của nó khớp với tệp checksum. Trong PowerShell:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

So sánh kết quả với dòng của tệp đó trong `SHA256SUMS`. Tệp checksum cũng được ký bằng [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); khóa công khai là dòng thứ hai của giá trị `current` đã giải mã base64 trong [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) của kho mã nguồn.

## Lần chạy đầu tiên {#first-run}

Lần khởi động đầu tiên kiểm tra PC của bạn, rồi tải runtime của SnapOtter (khoảng 2,7 GB), kiểm tra chữ ký và checksum, rồi giải nén. Trên laptop thử nghiệm của chúng tôi (Intel Core i7-8550U với 16 GB RAM), toàn bộ lần chạy đầu mất khoảng 4 phút trên mạng nội bộ nhanh. Tốc độ tải của bạn quyết định phần lớn thời gian đó.

Ứng dụng kiểm tra phiên bản mới. Bạn có thể tắt việc này trong menu SnapOtter (xem [Cập nhật](#updates)).

Màn hình thiết lập có hộp kiểm **Share anonymous usage and crash reports**. Nó không gửi tên tệp, nội dung tệp hay thông tin cá nhân, và bạn có thể đổi lại sau trong Cài đặt.

Nếu WSL chưa được cài, SnapOtter hiện thẻ **Install WSL**. Việc cài đặt yêu cầu quyền quản trị viên rồi cần khởi động lại. Chọn **Restart now**, hoặc **Later** để tự khởi động lại. Sau khi bạn đăng nhập lại, SnapOtter mở lại và tiếp tục từ chỗ đã dừng.

## Khởi động và tắt {#startup-and-shutdown}

Sau khi thiết lập, SnapOtter sẵn sàng sau khoảng 30 giây trên laptop thử nghiệm. Đóng cửa sổ sẽ dừng mọi thứ gọn gàng trong khoảng 5 giây.

## Mở tệp {#open-files}

SnapOtter xuất hiện trong menu **Open With** của Windows cho các loại tệp mà công cụ của nó chấp nhận. Mở tệp được hỗ trợ theo cách đó sẽ đưa cửa sổ SnapOtter lên trước và tải tệp vào công cụ phù hợp, kể cả khi SnapOtter đang chạy. Kéo tệp vào cửa sổ SnapOtter sẽ đặt tệp vào vùng tải lên của công cụ đang mở.

## Bộ nhớ và công cụ AI {#memory-and-ai}

WSL có một giới hạn bộ nhớ duy nhất, dùng chung cho mọi bản phân phối Linux của bạn và Docker Desktop. Giới hạn này được đặt trong `%USERPROFILE%\.wslconfig`, và mặc định là một nửa RAM của bạn. Nếu WSL có dưới 4,5 GB, SnapOtter hiện một thẻ cho biết OCR và các công cụ AI sẽ không chạy. Bạn có thể:

- **Cho WSL dùng nhiều bộ nhớ hơn.** SnapOtter chỉ thay đổi `.wslconfig` nếu bạn đánh dấu ô nói rằng bạn hiểu việc này khởi động lại WSL. Lần khởi động lại đó tạm dừng các bản phân phối Linux khác của bạn và Docker Desktop. SnapOtter lưu bản sao lưu của tệp ngay cạnh nó trước (`.wslconfig.snapotter-<time>.bak`).
- **Tiếp tục mà không có OCR và AI.** Mọi thứ khác vẫn hoạt động.

Để tự thay đổi, hãy đặt `memory=` trong mục `[wsl2]` của `%USERPROFILE%\.wslconfig`, rồi chạy `wsl --shutdown`:

```ini
[wsl2]
memory=6GB
```

OCR đã chạy được trên laptop thử nghiệm 16 GB, nơi WSL có thể dùng 12 GB.

## Bạn sẽ thấy gì trong Windows {#what-youll-see}

- Một bản phân phối Linux tên **SnapOtter** xuất hiện trong danh sách hồ sơ của Windows Terminal và dưới mục **Linux** trong File Explorer. Nó chứa runtime của SnapOtter và tệp của bạn. Hãy để nguyên: xóa nó sẽ xóa luôn thư viện SnapOtter của bạn.
- SnapOtter chỉ động đến bản phân phối của chính nó. Nó không khởi động, dừng hay thay đổi các bản phân phối khác của bạn, trừ lần khởi động lại WSL mà bạn đồng ý trên thẻ bộ nhớ.
- Bản phân phối này không thể truy cập ổ C: của bạn hay chạy chương trình Windows. SnapOtter tắt cả hai cho nó.

## Dung lượng đĩa {#disk-space}

Bản phân phối SnapOtter giữ mọi thứ trên một đĩa ảo duy nhất, `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx`, đĩa này lớn dần khi bạn dùng SnapOtter. SnapOtter đánh dấu đĩa đó là thưa (sparse), nên Windows lấy lại được dung lượng khi tệp bên trong bị xóa. WSL chỉ cho phép điều đó khi đĩa không được sử dụng, nên nếu một bản phân phối khác hoặc Docker Desktop giữ WSL luôn chạy, việc này xảy ra vào lần đầu WSL rảnh. WSL coi đĩa sparse là tính năng thử nghiệm.

## Cập nhật {#updates}

SnapOtter kiểm tra `dl.snapotter.com` để tìm phiên bản mới sau khi khởi động một phút rồi mỗi ngày một lần. Yêu cầu này không mang định danh nào và tách biệt với phân tích: tắt nó bằng **Check for Updates Automatically** trong menu SnapOtter, và dùng **Check for Updates…** bất cứ lúc nào bạn muốn. Khi có phiên bản mới, SnapOtter hỏi trước khi tải bất cứ thứ gì. Nó kiểm tra chữ ký của bản tải, chạy trình cài đặt, và SnapOtter khởi động lại khi xong. Nếu vẫn còn việc đang chạy, như một tác vụ hay một lượt tải lên, nó hỏi lại trước. Thư viện của bạn vẫn nằm trong bản phân phối SnapOtter.

## Sắp hết dung lượng đĩa {#low-disk}

SnapOtter kiểm tra dung lượng trống trên ổ chứa dữ liệu của nó. Dưới 5 GB, nó hiện cảnh báo. Dưới 2 GB, nó dừng runtime trước khi việc ghi bắt đầu lỗi, và khởi động lại khi bạn đã giải phóng dung lượng và chọn **Try again**.

## Các thành phần nằm ở đâu {#where-things-live}

| Mục | Vị trí |
|---|---|
| Ứng dụng, nhật ký và cài đặt | `%LOCALAPPDATA%\SnapOtter\` |
| Runtime và tệp của bạn | đĩa WSL trong `%LOCALAPPDATA%\SnapOtter\wsl\` |
| Tệp bạn tải xuống từ ứng dụng | thư mục Downloads của bạn |

## Nó bảo vệ những gì, và không bảo vệ những gì {#security-limits}

- Chỉ cửa sổ của chính SnapOtter mới dùng được ứng dụng. Nó chỉ lắng nghe trên `127.0.0.1`, từ chối yêu cầu từ các trang web trong trình duyệt của bạn, và nhận khóa phiên mới mỗi lần khởi chạy.
- Các tài khoản Windows khác trên PC không thể dùng nó nếu không có khóa đó, và các bản phân phối WSL thuộc về người dùng đã tạo ra chúng.
- Nó không bảo vệ trước các chương trình khác mà bạn chạy bằng chính tài khoản của mình. Chúng vốn đã đọc được tệp của bạn, và chúng có thể mở bản phân phối SnapOtter bằng `wsl -d SnapOtter`, từ đó lấy được runtime, thư viện của bạn, khóa phiên của ứng dụng đang chạy và mật khẩu cơ sở dữ liệu.

## Khắc phục sự cố {#troubleshooting}

- **"Windows protected your PC"** khi bạn mở trình cài đặt: xem [SmartScreen](#smartscreen).
- **"Update Windows to run SnapOtter"**: SnapOtter cần Windows 10 phiên bản 2004 (build 19041) trở lên. Hãy cài các bản cập nhật Windows mới nhất, rồi mở lại SnapOtter.
- **"SnapOtter doesn't run on Windows on Arm yet"**: ứng dụng cần PC x64. Bạn vẫn có thể chạy SnapOtter bằng [Docker](/vi/guide/getting-started) trên một máy tính khác.
- **"Turn on virtualization to run SnapOtter"**: khởi động lại vào cài đặt firmware của PC (thường là F2, F10, Del hoặc Esc ngay sau khi bật nguồn), bật Intel Virtualization Technology (VT-x), AMD-V hoặc SVM Mode, rồi mở lại SnapOtter. Nếu nó đã bật sẵn, hãy mở "Turn Windows features on or off" và kiểm tra Virtual Machine Platform.
- **"WSL still isn't ready"** sau khi khởi động lại: mở PowerShell với quyền quản trị viên, chạy `wsl --install --no-distribution`, khởi động lại nếu Windows yêu cầu, rồi mở lại SnapOtter.
- **"WSL localhost forwarding is off"**: `%USERPROFILE%\.wslconfig` của bạn có `localhostForwarding=false`, nên cửa sổ không thể truy cập SnapOtter bên trong WSL. Hãy đổi nó thành các dòng dưới đây, chạy `wsl --shutdown`, rồi chọn **Check again**.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: xem [Bộ nhớ và công cụ AI](#memory-and-ai).
- **"Port 1349 is in use"**: đóng chương trình đang dùng cổng đó rồi nhấp **Try again**, hoặc nhấp **Use a different port**. Cổng mới sẽ đặt lại các tùy chọn mà cửa sổ lưu giữ, như giao diện, ngôn ngữ, chữ ký đã lưu và tự động lưu của trình chỉnh sửa.
- **Mọi trường hợp khác**: thẻ lỗi có **Copy diagnostics**, lược bỏ tên người dùng và thư mục home của bạn, và **Repair runtime**, tải lại runtime và giữ nguyên tệp của bạn.

## Gỡ cài đặt {#uninstall}

Để xóa môi trường chạy, tệp và cài đặt khi ứng dụng còn được cài đặt, hãy chọn **Xóa dữ liệu SnapOtter…** trong menu SnapOtter. Ứng dụng sẽ hỏi xác nhận, dừng SnapOtter, xóa bản phân phối SnapOtter và đĩa của nó, rồi mở lại màn hình thiết lập. Các bản phân phối khác của bạn không bị động đến.

Mở **Settings > Apps**, chọn **SnapOtter** rồi chọn **Uninstall**. Trình gỡ cài đặt hỏi có xóa dữ liệu ứng dụng hay không:

- Để trống ô đánh dấu để giữ thư viện của bạn. Bản phân phối SnapOtter và đĩa của nó vẫn còn, và cài lại SnapOtter sẽ nhận lại chúng.
- Đánh dấu ô đó để xóa mọi thứ, gồm cả bản phân phối SnapOtter và đĩa của nó. Các bản phân phối khác của bạn không bị động đến.
