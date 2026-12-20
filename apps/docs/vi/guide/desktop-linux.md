---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: db06a0e341ef
i18n_hash_version: 2
---
# SnapOtter cho Linux {#snapotter-for-linux}

Ứng dụng desktop của SnapOtter chạy các công cụ giống như image Docker ngay trên máy tính của bạn, không cần Docker. Ứng dụng được xây dựng cho Linux Intel và AMD 64-bit và đã được kiểm thử trên Ubuntu 24.04.

## Cài đặt {#install}

Có ba cách cài đặt, và cả ba đều cho cùng một ứng dụng. `.deb` và AppImage có trên [trang tải xuống](https://snapotter.com/download), còn liên kết trực tiếp là `https://dl.snapotter.com/latest/snapotter_amd64.deb` và `https://dl.snapotter.com/latest/SnapOtter.AppImage`. Các ví dụ bên dưới có số phiên bản; hãy dùng tên của tệp bạn đã lưu.

- **`.deb` (khuyến nghị)** cho Ubuntu, Debian và các bản phân phối họ hàng:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **Kho apt** nếu bạn muốn `apt upgrade` giữ SnapOtter luôn mới. Đây là tùy chọn: cài `.deb` sẽ không tự thêm kho này. Trên Ubuntu 24.04, Debian 12 trở lên:

  ```bash
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo curl -fsSL https://dl.snapotter.com/apt/snapotter.asc -o /etc/apt/keyrings/snapotter.asc
  sudo tee /etc/apt/sources.list.d/snapotter.sources >/dev/null <<'EOF'
  Types: deb
  URIs: https://dl.snapotter.com/apt
  Suites: stable
  Components: main
  Architectures: amd64
  Signed-By: /etc/apt/keyrings/snapotter.asc
  EOF
  sudo apt update
  sudo apt install snapotter
  ```

  Khóa này chỉ xác nhận cho kho này, vì `Signed-By` gắn nó với đúng một nguồn. Để ngừng dùng kho, hãy xóa `/etc/apt/sources.list.d/snapotter.sources` và `/etc/apt/keyrings/snapotter.asc`.

- **AppImage** cho các bản phân phối khác. Cấp quyền thực thi và chạy nó:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  Nếu nó báo `No suitable fusermount binary found`, hãy cài FUSE 3 (`sudo apt install fuse3` trên Ubuntu). Hoặc chạy với `--appimage-extract-and-run`, lệnh này giải nén khoảng 270 MB vào `/tmp` mỗi lần bạn khởi động.

## Lần chạy đầu tiên {#first-run}

Lần khởi động đầu tiên sẽ tải runtime của SnapOtter (khoảng 2,5 GB), kiểm tra chữ ký và checksum, rồi giải nén thành khoảng 7,5 GB. Hãy để trống khoảng 15 GB. Các lần khởi động sau mất vài giây và không cần mạng.

Ứng dụng kiểm tra phiên bản mới. Bạn có thể tắt việc này trong menu SnapOtter (xem [Cập nhật](#updates)).

Màn hình thiết lập có hộp kiểm **Share anonymous usage and crash reports**. Nó không gửi tên tệp, nội dung tệp hay thông tin cá nhân, và bạn có thể đổi lại sau trong Cài đặt.

### Quyền cấp một lần (AppImage trên Ubuntu 24.04 trở lên) {#sandbox-permission}

SnapOtter xử lý tệp của bạn bên trong một sandbox (`bwrap`, từ dự án bubblewrap). Ubuntu 24.04 trở lên hạn chế loại sandbox mà nó cần, nên phải có thứ gì đó cấp quyền này.

- `.deb` đi kèm bản sao `bwrap` riêng tại `/usr/lib/snapotter/bwrap` và hồ sơ AppArmor tại `/usr/share/snapotter/snapotter-bwrap.apparmor`. Trên các hệ thống hạn chế sandbox (Ubuntu 24.04 trở lên), gói sao chép hồ sơ vào `/etc/apparmor.d/snapotter-bwrap` và tự nạp cho bạn.
- AppImage không thể tự cài tệp lên toàn hệ thống, nên nó hỏi một lần. Nhấp **Add the permission** và nhập mật khẩu. Từ terminal, bạn có thể làm tương tự bằng:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  Nó dùng `pkexec` để đặt một bản sao `bwrap` tại `/usr/local/lib/snapotter/bwrap` và, khi AppArmor của hệ thống chấp nhận hồ sơ, cài hồ sơ vào `/etc/apparmor.d/snapotter-bwrap-local`. Hồ sơ chỉ nêu đúng tệp đó, nên `/usr/bin/bwrap` vẫn bị hạn chế như trước.

Trên các bản phân phối không hạn chế sandbox, cả hai bước đều không cần thiết.

## Mở tệp {#open-files}

SnapOtter xuất hiện trong menu **Open With** của trình quản lý tệp cho các loại tệp mà công cụ của nó chấp nhận. Mở tệp được hỗ trợ theo cách đó, hoặc truyền tệp trên dòng lệnh bằng `snapotter <file>` hoặc `./SnapOtter-<version>.AppImage <file>`, sẽ đưa cửa sổ đang chạy lên trước và tải tệp vào công cụ phù hợp. Kéo tệp vào cửa sổ SnapOtter sẽ đặt tệp vào vùng tải lên của công cụ đang mở.

## Xác minh bản tải xuống {#verify}

Mỗi bản phát hành có một tệp `SHA256SUMS` cạnh các trình cài đặt, và `.deb` cùng AppImage có chữ ký minisign. Hãy dùng các liên kết có số phiên bản từ [trang tải xuống](https://snapotter.com/download), vì tệp checksum liệt kê tên tệp kèm phiên bản (`snapotter_<version>_amd64.deb`, không phải bí danh `latest/`).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

Để kiểm tra chính tệp checksum, hãy cài [minisign](https://jedisct1.github.io/minisign/) và chạy:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

Khóa công khai là dòng thứ hai của giá trị `current` đã giải mã base64 trong [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) của kho mã nguồn. Ứng dụng dùng cùng khóa này để kiểm tra runtime và các bản cập nhật. Bạn có thể xác minh trực tiếp `.deb` hoặc AppImage theo cách tương tự, dùng `<file>.minisig`.

## Cập nhật {#updates}

SnapOtter kiểm tra `dl.snapotter.com` để tìm phiên bản mới sau khi khởi động một phút rồi mỗi ngày một lần. Yêu cầu này không mang định danh nào và tách biệt với phân tích: tắt nó bằng **Check for Updates Automatically** trong menu SnapOtter, và dùng **Check for Updates…** bất cứ lúc nào bạn muốn. Khi có phiên bản mới, SnapOtter hỏi trước khi tải bất cứ thứ gì. AppImage tự cập nhật: SnapOtter kiểm tra chữ ký của bản tải, thay tệp AppImage rồi khởi động lại, và hỏi lại trước nếu còn việc đang chạy. Bản cài bằng `.deb` không thể tự thay thế nếu không có quyền root, nên SnapOtter báo cho bạn về phiên bản mới và mở trang tải xuống.

## Các thành phần nằm ở đâu {#where-things-live}

| Mục | Vị trí |
|---|---|
| Runtime, tệp của bạn, cài đặt | `~/.local/share/snapotter/` (tệp và cơ sở dữ liệu của bạn nằm trong thư mục `data/` của nó) |
| Nhật ký | `~/.local/share/snapotter/logs/` |
| Tệp bạn tải xuống từ ứng dụng | thư mục Downloads của bạn |

Nếu `XDG_DATA_HOME` được đặt, thư mục sẽ là `$XDG_DATA_HOME/snapotter/`.

## Sắp hết dung lượng đĩa {#low-disk}

SnapOtter theo dõi dung lượng trống ở nơi dữ liệu của bạn nằm. Dưới 5 GB, nó hiện cảnh báo. Dưới 2 GB, nó dừng runtime trước khi việc ghi bắt đầu lỗi, và khởi động lại khi bạn đã giải phóng dung lượng và chọn **Try again**.

## GPU {#gpu}

Việc dùng GPU được bật mặc định. Khi đã cài trình điều khiển NVIDIA, SnapOtter tự giao GPU cho các công cụ AI, và nếu không có thì chạy chúng trên CPU. Để buộc dùng CPU, hãy thoát SnapOtter, đặt `"gpu": "off"` trong `~/.local/share/snapotter/shell.json`, rồi khởi động lại.

## Sandbox bảo vệ những gì, và không bảo vệ những gì {#sandbox-limits}

- Chỉ cửa sổ của chính SnapOtter mới dùng được ứng dụng. Nó chỉ lắng nghe trên `127.0.0.1`, từ chối yêu cầu từ các trang web trong trình duyệt của bạn, và nhận khóa phiên mới mỗi lần khởi chạy.
- Runtime ở chế độ chỉ đọc bên trong sandbox, nên một tệp độc hại không thể thay đổi các chương trình mở những tệp sau đó.
- Nó không bảo vệ trước các chương trình khác mà bạn chạy bằng chính tài khoản của mình. Chúng vốn đã đọc được tệp của bạn. Chúng cũng đọc được khóa phiên của ứng dụng đang chạy (từ `/proc/<pid>/environ`) và mật khẩu cơ sở dữ liệu trong `~/.local/share/snapotter/data/.embedded-db-secrets`.
- Các tiến trình của sandbox giữ nguyên tư cách thành viên nhóm của người dùng bạn. Điều này chỉ quan trọng với các chế độ xem chỉ đọc của `/sys` và `resolv.conf` mà sandbox chia sẻ với máy chủ.

## Khắc phục sự cố {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): chạy `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap`, hoặc cài lại gói.
- **"The permission couldn't be added"** (AppImage): thử lại, và kiểm tra xem tác nhân xác thực polkit có đang chạy không. Không có nó, `pkexec` không thể hỏi mật khẩu của bạn.
- **"Port 1349 is in use"**: đóng chương trình đang dùng cổng đó rồi nhấp **Try again**, hoặc nhấp **Use a different port**. Cổng mới sẽ đặt lại các tùy chọn mà cửa sổ lưu giữ, như giao diện, ngôn ngữ, chữ ký đã lưu và tự động lưu của trình chỉnh sửa.
- **Mọi trường hợp khác**: thẻ lỗi có **Copy diagnostics**, lược bỏ tên người dùng và thư mục home của bạn, và **Repair runtime**, tải lại runtime và giữ nguyên tệp của bạn.

## Gỡ cài đặt {#uninstall}

Để xóa môi trường chạy, tệp và cài đặt của bạn ngay trong ứng dụng, hãy chọn **Xóa dữ liệu SnapOtter…** trong menu SnapOtter. Ứng dụng sẽ hỏi xác nhận, dừng SnapOtter, xóa dữ liệu và bộ nhớ cửa sổ, rồi mở lại màn hình thiết lập.

Gỡ ứng dụng theo một trong hai cách bên dưới vẫn để lại tệp của bạn trong `~/.local/share/snapotter/`. Hãy xóa thư mục đó nếu bạn không muốn giữ chúng.

- **`.deb`:** gói có tên `snapotter` (tệp đã tải là `snapotter_<version>_amd64.deb`). Chạy:

  ```bash
  sudo apt remove snapotter
  ```

  Lệnh này gỡ ứng dụng, bản sao `bwrap` của nó và hồ sơ AppArmor của nó.
- **AppImage:** chạy nó một lần với `--remove-sandbox-helper`. Nó hỏi mật khẩu của bạn, rồi xóa `/usr/local/lib/snapotter/bwrap` và `/etc/apparmor.d/snapotter-bwrap-local`. Sau đó, hãy xóa tệp AppImage. Nếu xóa tệp trước, cả hai thứ kia sẽ bị bỏ lại, vì không còn gì khác gỡ chúng.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
