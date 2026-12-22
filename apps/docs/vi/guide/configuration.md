---
description: "Tất cả biến môi trường của SnapOtter cùng giá trị mặc định. Cấu hình xác thực, lưu trữ, mô hình AI, analytics và nhiều hơn nữa."
i18n_source_hash: f3ba5485485e
i18n_provenance: human
i18n_output_hash: 4c6d64422b07
i18n_hash_version: 2
---

# Cấu hình {#configuration}

Mọi cấu hình đều được thực hiện thông qua biến môi trường. Mỗi biến đều có một giá trị mặc định hợp lý, nên SnapOtter hoạt động ngay mà không cần đặt biến nào.

## Biến môi trường {#environment-variables}

### Máy chủ {#server}

| Biến | Mặc định | Mô tả |
|---|---|---|
| `PORT` | `1349` | Cổng mà máy chủ lắng nghe. |
| `HOST` | `0.0.0.0` | Địa chỉ IP mà máy chủ lắng nghe. Trên mạng bridge (mặc định cho `docker run` và Compose), hãy giữ `0.0.0.0` (hoặc `::`), nếu không các cổng đã publish sẽ ngừng hoạt động. Trên bản cài đặt native hoặc container dùng mạng host, `127.0.0.1` giữ API tách khỏi mạng; hãy đặt một reverse proxy phía trước để truy cập từ xa. [Chế độ nhúng](#embedded-mode) chỉ hoạt động với `0.0.0.0`, `::` hoặc `127.0.0.1`, vì bước kiểm tra khởi động của nó gọi đến `127.0.0.1`. Với bất kỳ địa chỉ nào khác, kể cả `::1`, container không bao giờ được xem là đã khởi động, và một lần crash sau đó sẽ dừng container thay vì khởi động lại máy chủ. Bất cứ giá trị nào không phải địa chỉ IP, kể cả `localhost`, đều làm máy chủ dừng ngay khi khởi động. |
| `BASE_PATH` | (trống) | Đường dẫn triển khai công khai, ví dụ `/snapotter`. Để trống hoặc `/` sẽ phục vụ ở gốc của tên miền. Được áp dụng khi chạy; không cần build lại image. |
| `RATE_LIMIT_PER_MIN` | `1000` | Số yêu cầu tối đa mỗi phút trên mỗi IP. Đặt là 0 để tắt giới hạn tần suất. |
| `API_KEYS_RATE_LIMIT_PER_MIN` | `30` | Số yêu cầu tối đa mỗi phút trên mỗi IP tới các endpoint quản lý khóa API (liệt kê, tạo, thu hồi). Các khóa đang dùng cho lệnh gọi công cụ không bị ảnh hưởng. Đặt là `0` để không giới hạn. |
| `BATCH_RATE_LIMIT_PER_MIN` | `20` | Số yêu cầu theo lô tối đa mỗi phút trên mỗi IP tới `/api/v1/tools/{section}/{toolId}/batch`. Một lô chứa nhiều tệp nên có giới hạn riêng. Đặt là `0` để không giới hạn. |
| `CORS_ORIGIN` | (trống) | Danh sách các origin được phép cho CORS, phân tách bằng dấu phẩy, hoặc để trống để chỉ cho phép cùng origin. |
| `LOG_LEVEL` | `info` | Mức độ chi tiết của log. Một trong: `fatal`, `error`, `warn`, `info`, `debug`, `trace`. |
| `TRUST_PROXY` | `loopback,linklocal,uniquelocal` | Những peer nào được phép đặt IP máy khách thông qua `X-Forwarded-For`. Mặc định chỉ tin một peer thuộc mạng riêng, nên reverse proxy trên mạng Docker hoặc LAN được tin cậy còn header giả mạo từ máy khách công khai thì không. Chỉ đặt `true` khi có một proxy do bạn kiểm soát đứng phía trước ở một địa chỉ công khai. |
| `SNAPOTTER_ANALYTICS_DEFAULT` | `on` | Đặt `off` để khởi động instance mới với "Anonymous Product Analytics" đã tắt, nên nó không gửi gì ngay từ lần khởi động đầu tiên. Biến này chỉ điền giá trị cho cài đặt khi chưa có ai chọn. Khi cài đặt đã được lưu, dù bởi quản trị viên hay bởi biến này, việc thay đổi biến không còn tác dụng gì; quản trị viên vẫn có thể bật analytics trong Settings > System > Privacy. |

### Xác thực {#authentication}

Các giá trị boolean bên dưới chỉ chấp nhận `true` và `false`, trừ `AUTH_ENABLED` cũng chấp nhận `optional`, `sso`. Bất cứ giá trị nào khác, `1` hay `yes` hay `on`, đều không qua được bước kiểm tra và máy chủ thoát trước khi bắt đầu lắng nghe.

| Biến | Mặc định | Mô tả |
|---|---|---|
| `AUTH_ENABLED` | `true` | Yêu cầu đăng nhập. Đặt là `false` để chạy mà không có tài khoản nào. Khách truy cập sau đó chạy với vai trò ẩn danh đã cấu hình, mặc định là admin, vì vậy chỉ giữ mặc định này trên một mạng đáng tin cậy. Đặt là `optional` để ứng dụng luôn mở mà không cần đăng nhập, trong khi mục đăng nhập trên thanh trên cùng vẫn cho quản trị viên đăng nhập và đăng xuất. Kết hợp với `ANONYMOUS_ROLE` hạn chế, chẳng hạn user, để khách ẩn danh không thể thay đổi cài đặt phiên bản.  Đặt `sso` để tắt đăng nhập bằng mật khẩu cục bộ và chuyển trang đăng nhập thẳng đến nhà cung cấp OIDC hoặc SAML đã cấu hình; cần đặt `OIDC_ENABLED` hoặc `SAML_ENABLED` thành true, và biến đăng nhập khẩn cấp có giới hạn thời gian bên dưới là cách duy nhất để quay lại nếu nhà cung cấp gặp sự cố. |
| `SSO_BREAK_GLASS_UNTIL` | (trống) | Cửa sổ khôi phục cho `AUTH_ENABLED=sso`. Đặt thành dấu thời gian ISO 8601 trong tương lai kèm múi giờ, chẳng hạn `2026-12-31T18:00:00Z`, để tài khoản quản trị có thể đăng nhập bằng mật khẩu cục bộ cho đến thời điểm đó tại `/login?local=1`. Tài khoản không phải quản trị vẫn bị chặn. Cửa sổ tự hết hạn, cần khởi động lại để thay đổi và ghi cảnh báo khi khởi động và mỗi lần dùng, nên không thể thành lối vòng tránh vĩnh viễn âm thầm. Để trống khi nhà cung cấp hoạt động. |
| `ANONYMOUS_ROLE` | `admin` | Vai trò mà người dùng ẩn danh giả lập nhận được khi xác thực đang tắt. Giá trị mặc định `admin` giữ toàn quyền cho mọi yêu cầu, hành vi trước đây. Một vai trò hạn chế như `user` có thể chạy công cụ nhưng không thể thay đổi cài đặt phiên bản hay quản lý người dùng. Phiên bản không đăng nhập là một người dùng dùng chung duy nhất, nên thư viện tệp dùng chung, quy trình đã lưu, lịch trình, khóa API, lịch sử tác vụ và hủy tác vụ bị giữ lại. Tùy chọn vẫn là một hàng dùng chung. Ai cần quy trình đã lưu, lịch trình, khóa API, lịch sử tác vụ hoặc hủy tác vụ nên bật xác thực. Vai trò phải tồn tại và giữ `tools:use` cùng `files:own`, nếu không khách truy cập sẽ không chạy được gì. |
| `DEFAULT_USERNAME` | `admin` | Tên người dùng cho tài khoản quản trị ban đầu. Chỉ dùng ở lần chạy đầu tiên. |
| `DEFAULT_PASSWORD` | `admin` | Mật khẩu cho tài khoản quản trị ban đầu. Hãy đổi nó sau lần đăng nhập đầu tiên. |
| `MAX_USERS` | `0` (không giới hạn) | Số tài khoản người dùng đã đăng ký tối đa. Đặt là 0 để không giới hạn. |
| `SESSION_DURATION_HOURS` | `168` | Thời hạn phiên đăng nhập tính bằng giờ (mặc định là 7 ngày). |
| `SKIP_MUST_CHANGE_PASSWORD` | `false` | Đặt là `true` để bỏ qua lời nhắc buộc đổi mật khẩu ở lần đăng nhập đầu tiên. |
| `LOGIN_ATTEMPT_LIMIT` | `30` | Số yêu cầu đăng nhập tối đa mỗi phút trên mỗi IP. Các lần thử tiếp theo nhận `429` cho đến khi hết phút. Các lần thất bại lặp lại với cùng một tên người dùng thường chạm `LOGIN_THROTTLE_MAX_FAILURES` trước. Quản trị viên có thể ghi đè giá trị này trong Settings > System. Đặt là `0` để không giới hạn. Bản build từ mã nguồn bắt đầu ở 10. |
| `LOGIN_THROTTLE_MAX_FAILURES` | `10` | Số lần đăng nhập bằng mật khẩu thất bại mà một tên người dùng có thể có trong `LOGIN_THROTTLE_WINDOW_S` trước khi các lần thử tiếp theo cho tên đó nhận `429`, bất kể đến từ IP nào. Các lần thử được cho phép lại khi những lần thất bại cũ nhất rời khỏi khoảng thời gian này. Đặt là 0 để tắt cơ chế giới hạn. |
| `LOGIN_THROTTLE_WINDOW_S` | `900` | Độ dài của khoảng thời gian đó, tính bằng giây. Phải ít nhất là 1; máy chủ từ chối khởi động với giá trị 0. |

### Lưu trữ {#storage}

| Biến | Mặc định | Mô tả |
|---|---|---|
| `STORAGE_MODE` | `local` | `local` hoặc `s3`. S3 và MinIO cần giấy phép có tính năng s3_storage cùng các biến `S3_*` bên dưới. |
| `DATABASE_URL` | `postgres://snapotter:snapotter@localhost:5432/snapotter` | Chuỗi kết nối PostgreSQL, và là kết nối phục vụ mọi yêu cầu. Từ 2.3.0 trở đi, hãy đặt thêm `DATABASE_MIGRATION_URL` và biến này trở thành vai trò runtime có đặc quyền tối thiểu, chỉ nắm DML trên các bảng của ứng dụng và không có gì khác. Ngăn xếp Compose trỏ nó đến dịch vụ `postgres`; để trống nó để PostgreSQL trong container khởi động; `REDIS_URL` quyết định Redis riêng. Để kết nối qua unix socket, hãy nêu thư mục socket trong `host`, như `postgres://user:pass@localhost/snapotter?host=/var/run/postgresql`, và mount thư mục đó vào container. |
| `DATABASE_MIGRATION_URL` | (trống) | Kết nối có đặc quyền, chỉ dùng trong lúc khởi động để chạy migration và cấp quyền cho vai trò runtime, sau đó đóng trước yêu cầu đầu tiên. Để trống thì SnapOtter chạy với một vai trò duy nhất, với `DATABASE_URL` đảm nhiệm cả hai việc. Xem [Vai trò đặc quyền tối thiểu](/vi/guide/database#least-privilege-roles). |
| `REDIS_URL` | `redis://localhost:6379` | Chuỗi kết nối Redis (dùng cho hàng đợi công việc BullMQ). Compose trỏ biến này đến dịch vụ `redis` của nó. Với unix socket, dùng `unix:///run/redis/redis.sock?db=5` (thêm `&password=...` nếu Redis cần) và mount socket vào container. |
| `WORKSPACE_PATH` | `./tmp/workspace` | Thư mục cho các tệp tạm trong lúc xử lý. Được dọn dẹp tự động. Image đặt `/tmp/workspace`. |
| `FILES_STORAGE_PATH` | `./data/files` | Thư mục cho các tệp người dùng lâu dài (hình ảnh đã tải lên, kết quả đã lưu). Image đặt `/data/files`. |
| `MAX_STORAGE_PER_USER_MB` | `5000` | Giới hạn tính bằng megabyte cho dung lượng mỗi người dùng lưu trong thư viện Files. Một lần lưu vượt quá giới hạn sẽ bị từ chối kèm dung lượng đã dùng và giới hạn. Hạn mức đặt cho người dùng sẽ ghi đè giá trị này. Đặt là 0 để không giới hạn. |

### Lưu trữ đối tượng S3 {#s3-object-storage}

Chỉ được đọc khi `STORAGE_MODE=s3`. Thiếu bất kỳ biến nào trong ba biến bắt buộc và quá trình khởi động thất bại, kèm tên biến bạn đã bỏ sót.

| Biến | Mặc định | Mô tả |
|---|---|---|
| `S3_BUCKET` | (trống) | Bucket chứa các tệp tải lên và đầu ra. Bắt buộc. |
| `S3_ACCESS_KEY_ID` | (trống) | Access key. Bắt buộc. Trong container bạn có thể mount nó thay thế, thông qua `S3_ACCESS_KEY_ID_FILE`. |
| `S3_SECRET_ACCESS_KEY` | (trống) | Secret key. Bắt buộc. Cùng quy ước tệp: `S3_SECRET_ACCESS_KEY_FILE`. |
| `S3_REGION` | `us-east-1` | Region của bucket. |
| `S3_ENDPOINT` | (trống) | Endpoint tùy chỉnh cho MinIO, R2, Backblaze và các kho tương thích S3 khác. Để trống nghĩa là AWS. |
| `S3_FORCE_PATH_STYLE` | `false` | Đặt là `true` cho MinIO và bất cứ thứ gì khác muốn `endpoint/bucket/key` thay vì địa chỉ kiểu virtual-host. |
| `S3_PREFIX` | (trống) | Tiền tố khóa, để một bucket có thể chứa nhiều instance. |

### Mã hóa khi lưu trữ {#encryption-at-rest}

| Biến | Mặc định | Mô tả |
|---|---|---|
| `DATA_ENCRYPTION_KEY` | (trống) | 64 ký tự hex (32 byte). Mã hóa các cài đặt nhạy cảm được lưu trong cơ sở dữ liệu. Bất cứ giá trị nào không phải 64 ký tự hex đều bị từ chối khi khởi động. |
| `DATA_ENCRYPTION_KEY_PREVIOUS` | (trống) | Khóa mà bạn đang chuyển đổi khỏi, cùng định dạng. Đặt cả hai trong lúc xoay khóa để các dòng hiện có vẫn giải mã được, rồi bỏ biến này đi. |

### Chế độ nhúng {#embedded-mode}

Chạy image mà không có `DATABASE_URL` và `REDIS_URL` thì nó tự khởi động PostgreSQL 17 và Redis của riêng nó bên trong container, gắn vào loopback, với toàn bộ dữ liệu trên volume `/data`. Mỗi dịch vụ theo biến riêng của nó: trỏ `DATABASE_URL` đến PostgreSQL được quản lý và để trống `REDIS_URL` để chỉ giữ Redis trong container, hoặc ngược lại. Đây là hình dạng mà nền tảng có volume SMB cần, như Azure Container Apps, nơi PostgreSQL không thể đặt thư mục dữ liệu nhưng Redis không có giới hạn đó; quá trình khởi động từ chối thư mục dữ liệu trên SMB/CIFS bằng lỗi nêu tên `DATABASE_URL`. Cách này khôi phục trải nghiệm một lệnh `docker run` cho khởi động nhanh, homelab và nâng cấp từ 1.x. Đây là con đường tiện lợi, không phải một triển khai production: với production, hãy chạy ngăn xếp Compose 3 container với PostgreSQL và Redis riêng biệt. Chế độ nhúng yêu cầu chạy container bằng root và không tương thích với các runtime UID tùy ý (OpenShift, Kubernetes `runAsNonRoot`); hãy dùng Compose ở những nơi đó.

| Biến | Mặc định | Mô tả |
|---|---|---|
| `EMBEDDED` | `auto` | Khởi động cơ sở dữ liệu trong container mà URL của nó chưa được đặt: nếu không đặt cả hai, cả hai sẽ chạy; nếu đặt một cái, dịch vụ còn lại vẫn chạy tại đây. Đặt là `0` để tắt (khi đó ứng dụng thất bại nhanh nếu không có `DATABASE_URL`/`REDIS_URL` bên ngoài được đặt, thay vì âm thầm khởi động cơ sở dữ liệu trong container). |
| `REDIS_MAXMEMORY` | `512mb` | Giới hạn bộ nhớ cho Redis nhúng (chỉ ở chế độ nhúng). Hạ thấp nó trên các máy chủ bị hạn chế bộ nhớ như Raspberry Pi. |
| `EMBEDDED_PG_PORT` | `5432` | Cổng loopback cho PostgreSQL nhúng (chỉ ở chế độ nhúng). Chỉ đổi nó khi container dùng chung một mạng mà cổng 5432 đã bị chiếm, chẳng hạn `--network host`. Nó phải khác `EMBEDDED_REDIS_PORT` và lớn hơn 1023, vì PostgreSQL chạy dưới một người dùng không có đặc quyền, không thể bind vào cổng đặc quyền trên mạng host. |
| `EMBEDDED_REDIS_PORT` | `6379` | Tương tự, cho Redis nhúng, vốn cũng chạy dưới một người dùng không có đặc quyền. |
| `EMBEDDED_DB_PASSWORDS` | (trống) | Đặt là `1` để tạo mật khẩu ngẫu nhiên cho các vai trò PostgreSQL nhúng và Redis ở lần khởi động kế tiếp, được lưu trong `/data/.embedded-db-secrets`. Từ đó, đăng nhập qua TCP cần các mật khẩu này. Trên một volume được tạo lần đầu bởi 2.3.0 trở đi, superuser của PostgreSQL hoàn toàn không thể đăng nhập qua TCP; trên volume cũ hơn, chủ sở hữu cơ sở dữ liệu là superuser, và mật khẩu của nó chính là thứ bảo vệ nó. Hãy dùng biến này bất cứ khi nào có chương trình khác dùng chung mạng của container, chẳng hạn với `--network host`. Nó luôn bật đối với volume đó: mật khẩu được dùng ở mọi lần khởi động ngay cả khi bạn bỏ đặt biến này, và việc xóa `/data/.embedded-db-secrets` chỉ cho bạn mật khẩu mới, hoặc một lần khởi động thất bại nếu biến chưa được đặt. Nếu container không khởi động được vì một trong các tệp đó bị hỏng, hãy xóa tệp đó bằng `docker run --rm -v <volume>:/data --entrypoint rm snapotter/snapotter:<your tag> -r /data/.embedded-db-secrets/<name>` rồi khởi động lại container; lần khởi động kế tiếp sẽ tạo tệp mới. Biến nhận `1`, `0` hoặc để trống, và bất kỳ giá trị nào khác đều làm dừng quá trình khởi động. |
| `EMBEDDED_REDIS_TIMEOUT_S` | `180` | Số giây quá trình khởi động chờ Redis nhúng trả lời `PING` trước khi bỏ cuộc. Khi hết thời gian, container dừng lại và ghi log lý do, thay vì bị treo. Số giây nguyên từ 1 đến 999999; không có giá trị không giới hạn, vì chờ mãi mãi chính là lỗi mà giới hạn này tồn tại để ngăn chặn. Chỉ tăng nó nếu một máy chủ chậm làm nó bị kích hoạt. |
| `EMBEDDED_POSTGRES_TIMEOUT_S` | `600` | Tương tự, cho PostgreSQL nhúng. Đồng hồ bắt đầu sau khi `initdb` ở lần khởi động đầu tiên hoàn tất, nên nó bao gồm việc khởi động máy chủ và khôi phục sau crash thay vì việc tạo cơ sở dữ liệu ban đầu. |

Nâng cấp từ 1.x: đặt `snapotter.db` cũ của bạn tại `/data/snapotter.db` trong volume và chế độ nhúng sẽ nhập nó vào PostgreSQL nhúng ở lần khởi động đầu tiên. Việc nhập chỉ chạy một lần; các lần khởi động sau bỏ qua.

Lưu ý về telemetry: chế độ nhúng thừa hưởng mặc định analytics của image như mọi cấu hình khác. Image được phát hành đi kèm analytics đã bật; để tắt nó, hãy build với `--build-arg SNAPOTTER_ANALYTICS=off`, đặt `SNAPOTTER_ANALYTICS_DEFAULT=off` trước lần khởi động đầu tiên, hoặc dùng tùy chọn từ chối của quản trị viên trong ứng dụng.

### Giới hạn xử lý {#processing-limits}

| Biến | Mặc định | Mô tả |
|---|---|---|
| `MAX_UPLOAD_SIZE_MB` | `0` (không giới hạn) | Dung lượng tệp tối đa cho mỗi lần tải lên, tính bằng megabyte. Đặt là 0 để không giới hạn. Image được phát hành đi kèm `0`; bản build từ mã nguồn bắt đầu ở 100. |
| `MAX_BATCH_SIZE` | `0` (không giới hạn) | Số tệp tối đa trong một yêu cầu batch. Đặt là 0 để không giới hạn. Image được phát hành đi kèm `0`; bản build từ mã nguồn bắt đầu ở 100. |
| `MAX_URLS_PER_REQUEST` | `50` | Số URL tối đa mà một yêu cầu nhập từ URL (`/api/v1/fetch-urls`) có thể tải. Yêu cầu vượt quá sẽ nhận `400` nêu rõ giới hạn. Đặt là 0 để không giới hạn. |
| `AUDIT_LOG_MAX_LIMIT` | `100` | Trang lớn nhất mà `GET /api/v1/audit-log` chấp nhận. Yêu cầu vượt quá sẽ nhận `400` nêu rõ giới hạn. Tăng giá trị này để xuất hàng loạt, hoặc đặt thành 0 để không giới hạn. |
| `CONCURRENT_JOBS` | `0` (tự động) | Số công việc batch chạy song song. Đặt là 0 để tự phát hiện dựa trên số lõi CPU khả dụng. |
| `MAX_MEGAPIXELS` | `0` (không có giới hạn của ứng dụng) | Độ phân giải hình ảnh tối đa được phép tính bằng megapixel. Đặt là 0 để bỏ giới hạn riêng của SnapOtter. Bộ giải mã ảnh vẫn từ chối mọi ảnh trên khoảng 268 MP (16383 x 16383 pixel), nên giá trị trên 268 không có thêm tác dụng. |
| `MAX_OCR_INPUT_PIXELS` | `40000000` | Hình ảnh lớn nhất, tính bằng pixel, mà OCR hình ảnh chấp nhận. Tệp tải lên lớn hơn sẽ nhận `400` trước khi công việc được đưa vào hàng đợi, và lỗi nêu rõ giới hạn cùng kích thước hình ảnh. Đặt là 0 để bỏ giới hạn riêng của OCR; bộ giải mã ảnh vẫn từ chối mọi ảnh trên khoảng 268 MP. |
| `MAX_INPAINT_INPUT_PIXELS` | `40000000` | Hình ảnh hoặc mặt nạ lớn nhất, tính bằng pixel, mà Object Eraser chấp nhận để inpaint. Tệp tải lên lớn hơn sẽ nhận `400` kèm `IMAGE_TOO_LARGE` trước khi công việc được đưa vào hàng đợi, và công việc trong hàng đợi vượt quá giới hạn sẽ bị worker từ chối. Đặt là 0 để bỏ giới hạn riêng của inpaint; bộ giải mã ảnh vẫn từ chối mọi ảnh trên khoảng 268 MP. |
| `MAX_OCR_PDF_PAGES` | `50` | Số trang tối đa mà một yêu cầu OCR PDF có thể chọn. Lựa chọn lớn hơn sẽ nhận `400` nêu rõ giới hạn. Đặt thành 0 để không giới hạn số trang; giới hạn byte đầu ra và thời hạn công việc vẫn áp dụng. |
| `PDF_EDITOR_MAX_PAGES` | `2000` | Số trang tối đa mà trình chỉnh sửa PDF mở hoặc lưu. Tài liệu lớn hơn nhận `413`. Đặt là 0 để không giới hạn số trang. |
| `PDF_EDITOR_MAX_OBJECTS` | `20000` | Số đối tượng chỉnh sửa tối đa (hộp văn bản, chú thích, vùng biên tập, v.v.) mà một lần lưu của trình chỉnh sửa PDF có thể mang. Đặt là 0 để không giới hạn. |
| `PDF_EDITOR_MAX_ASSET_MB` | `50` | Tệp lớn nhất, tính bằng MB, bạn có thể thêm vào một phiên trình chỉnh sửa PDF: một hình ảnh, một PDF để chèn, hoặc một tệp đính kèm. Chứng chỉ dùng để ký luôn bị giới hạn ở 100 KB. Đặt là 0 để không giới hạn. |
| `PDF_EDITOR_MAX_OPS_MB` | `16` | Tài liệu chỉnh sửa lớn nhất, tính bằng MB, mà một lần lưu của trình chỉnh sửa PDF có thể gửi. Tài liệu lớn hơn nhận `413`. Tối thiểu là 1. |
| `PDF_EDITOR_MAX_SESSIONS_PER_USER` | `10` | Số phiên trình chỉnh sửa PDF tối đa mà một người dùng có thể giữ mở cùng lúc. Mở thêm một phiên nữa sẽ nhận `429` cho đến khi một phiên được đóng hoặc hết hạn. Khi tắt xác thực, giới hạn áp dụng chung cho tất cả mọi người. Đặt là 0 để không giới hạn. |
| `PDF_EDITOR_MAX_ASSETS_PER_SESSION` | `200` | Số tệp (hình ảnh, PDF, tệp đính kèm, chứng chỉ) tối đa mà một phiên trình chỉnh sửa PDF có thể giữ. Đặt là 0 để không giới hạn. |
| `PDF_EDITOR_SESSION_TTL_HOURS` | `24` | Thời gian một phiên trình chỉnh sửa PDF nhàn rỗi giữ bản đã tải lên và các tệp đã thêm. Mỗi thao tác trong trình chỉnh sửa sẽ gia hạn nó. |
| `PDF_EDITOR_FONT_DIRS` | `/usr/share/fonts/truetype/noto:/usr/share/fonts/opentype/noto` | Các thư mục, phân tách bằng dấu hai chấm, mà trình chỉnh sửa PDF tìm phông Noto của nó. Phông chưa được cài sẽ chuyển sang phông chuẩn gần nhất và trình chỉnh sửa cảnh báo về điều đó. |
| `MAX_CPU_UPSCALE_MP` | `4` | Đầu vào lớn nhất, tính bằng megapixel, mà tính năng phóng to bằng AI nhận trên máy chủ không có GPU. Đầu ra sau khi phóng to cũng bị giới hạn ở 16 lần giá trị này (mặc định là 64 MP), nên hệ số phóng đại cao sẽ hạ giới hạn đầu vào thấp hơn nữa. Ảnh lớn hơn sẽ được thu nhỏ cho vừa trước khi phóng to; nếu việc đó khiến kết quả không lớn hơn ảnh gốc, yêu cầu sẽ bị từ chối. Lanczos bỏ qua giới hạn đầu vào nhưng không bỏ qua giới hạn đầu ra. Đặt là 0 để không giới hạn, việc này cần rất nhiều RAM: RealESRGAN luôn tạo một bộ đệm 4x bên trong. |
| `MAX_WORKSPACE_SIZE_GB` | `0` (không giới hạn) | Giới hạn tính bằng GB cho tổng dung lượng các tệp tải lên và kết quả đã lưu trong không gian làm việc. Khi vượt quá, các lần tải lên và yêu cầu công cụ nhận 503 cho đến khi các tệp hết hạn sau `FILE_MAX_AGE_HOURS`. Đặt là 0 để không giới hạn; bộ nhớ cục bộ vẫn từ chối ghi bằng 503 khi ổ đĩa còn dưới 0,5 GB trống. Image được phát hành đi kèm `0`; bản build từ mã nguồn bắt đầu ở 10. |
| `MAX_WORKER_THREADS` | `0` (tự động) | Số worker thread tối đa cho xử lý hình ảnh. Đặt là 0 để tự phát hiện dựa trên số lõi CPU khả dụng. |
| `PROCESSING_TIMEOUT_S` | `0` (không giới hạn) | Timeout cho mỗi lần gọi vào Python sidecar chạy các công cụ AI, tính bằng giây. Đặt là 0 để không có timeout. Nó không giới hạn các công việc hình ảnh, PDF hay phương tiện; việc đó do `JOB_TIMEOUT_FAST_S` và `JOB_TIMEOUT_LONG_S` đảm nhiệm. |
| `AI_SIDECAR_IDLE_TIMEOUT` | `600` | Số giây Python AI sidecar và runtime OCR chính xác ở trạng thái nghỉ trước khi thoát và giải phóng bộ nhớ (khoảng 1,3 GB và 0,7 GB khi đã khởi động nóng). Tiến trình Python dành cho các công cụ tài liệu dùng cùng khoảng thời gian này. Mỗi tiến trình sẽ khởi động lại ở yêu cầu kế tiếp, nên lần gọi đầu tiên sau khi thoát do nghỉ phải chịu chi phí khởi động thư viện, mất vài giây. Đặt là 0 để giữ chúng luôn chạy. Giá trị mặc định khớp với `AI_SESSION_IDLE_TIMEOUT`, nên các mô hình đã tải không bị gỡ sớm hơn mức cài đặt đó quy định. Nếu bạn tăng `AI_SESSION_IDLE_TIMEOUT`, hãy tăng biến này cho khớp. |
| `AI_SESSION_IDLE_TIMEOUT` | `0` (tự động) | Số giây một mô hình AI đã tải được giữ trong bộ nhớ đệm của sidecar sau lần dùng cuối. Giá trị tự động là 600. Được Python sidecar đọc, sidecar này cũng bỏ mọi mô hình trong bộ nhớ đệm khi thoát sau `AI_SIDECAR_IDLE_TIMEOUT`. |
| `AI_SESSION_CACHE_BYTES` | `0` (tự động) | Ngân sách bộ nhớ cho các mô hình AI được lưu đệm, tính bằng byte. Giá trị tự động là 40% bộ nhớ GPU, và hoàn toàn không lưu đệm trên máy chủ chỉ có CPU. Đặt giá trị này trên máy chủ CPU để lưu đệm mô hình trong RAM; đặt là 1 để tắt lưu đệm trên máy chủ GPU. Được Python sidecar đọc. |
| `MAX_AI_JOBS_PER_USER` | `5` | Số tác vụ AI một tệp mà một người dùng có thể có đang chờ hoặc đang chạy cùng lúc. Các tác vụ thêm nhận `429` cho đến khi một tác vụ hoàn tất. Nhóm AI chạy một tác vụ mỗi lần, nên giới hạn này ngăn một người dùng chiếm giữ nó. Các lần chạy AI theo lô và theo pipeline không được tính. Đặt là 0 để không giới hạn. |
| `JOB_TIMEOUT_FAST_S` | `120` | Hạn chót cho một công việc trên các pool nhanh (công cụ hình ảnh và tài liệu), tính bằng giây. Công việc chạy lâu hơn sẽ thất bại với lỗi timeout. Đặt là 0 để không giới hạn. |
| `JOB_TIMEOUT_LONG_S` | `7200` | Hạn chót cho một công việc trên các pool dài (công cụ AI và phương tiện, cùng mọi công cụ được đánh dấu là chạy lâu), tính bằng giây. Đặt là 0 để không giới hạn. PDF OCR Balanced và Best tự kéo dài hạn chót của chúng theo số trang (2 và 5 phút mỗi trang), tối đa 6 giờ, nên một PDF lớn không cần tăng biến này. |
| `SYNC_WAIT_MS` | `8000` | Thời gian một yêu cầu công cụ chờ công việc của nó trước khi API ngừng chờ và trả về `202` kèm một job id để theo dõi qua SSE, tính bằng mili giây. Nó không dừng công việc. Đặt là 0 để chờ công việc dù nó mất bao lâu. |
| `MAX_PIPELINE_STEPS` | `20` | Số bước tối đa trong một pipeline. Đặt là 0 để không giới hạn. |
| `MAX_PIPELINE_STEP_PIXELS` | `67108864` | Đầu ra lớn nhất mà một bước pipeline có thể yêu cầu, tính bằng chiều rộng nhân chiều cao theo pixel (mặc định là 8192 x 8192). Một bước có cài đặt yêu cầu nhiều hơn sẽ bị từ chối trước khi pipeline chạy. Đặt là 0 để không giới hạn. |
| `MAX_CANVAS_PIXELS` | `0` (không giới hạn) | Kích thước canvas tối đa tính bằng pixel cho hình ảnh đầu ra. Đặt là 0 để không giới hạn. |
| `MAX_RESIZE_OUTPUT_PIXELS` | `67108864` | Đầu ra lớn nhất mà công cụ Resize có thể tạo, tính bằng chiều rộng nhân chiều cao theo pixel (mặc định là 8192 x 8192). Đầu ra lớn hơn sẽ nhận `400` nêu rõ giới hạn. Đặt là 0 để không giới hạn pixel; giới hạn 16383 mỗi cạnh vẫn áp dụng, nên 0 chỉ đạt tối đa khoảng 268 MP. Chạy pipeline cũng kiểm tra `MAX_PIPELINE_STEP_PIXELS`, vì vậy hãy tăng cả hai khi một bước yêu cầu nhiều hơn. |
| `CONTENT_AWARE_MAX_PIXELS` | `25000000` | Chiều rộng nhân chiều cao tối đa, tính bằng pixel, mà Thay đổi kích thước theo nội dung chấp nhận làm đầu vào hoặc đầu ra (25 MP theo mặc định). Đầu vào hoặc đích lớn hơn sẽ nhận `400` nêu rõ giới hạn đã cấu hình. Khắc đường nối tốn kém hơn nhiều so với thay đổi kích thước thường, nên giá trị này thấp hơn `MAX_RESIZE_OUTPUT_PIXELS`. Đặt 0 để không giới hạn pixel; giới hạn 16383 mỗi cạnh và giới hạn phóng to 2x vẫn áp dụng. |
| `CONTENT_AWARE_TIMEOUT_S_PER_MP` | `80` | Số giây cộng vào thời gian chờ của Thay đổi kích thước theo nội dung cho mỗi megapixel nguồn, với mức tối thiểu 120 s. Thông báo hết thời gian nêu rõ megapixel của ảnh, ngân sách kết quả và cài đặt này. Đặt 0 để không có thời gian chờ cho mỗi ảnh; thời hạn của tác vụ dài (`JOB_TIMEOUT_LONG_S`) vẫn áp dụng. |
| `MAX_SVG_SIZE_MB` | `50` | SVG lớn nhất được chấp nhận trước khi làm sạch, tính bằng megabyte. `0` hoạt động khác ở đây so với các dòng xung quanh. Nó loại bỏ hoàn toàn giới hạn kích thước trước khi phân tích thay vì nâng nó lên, nên hãy để biến này được đặt. |
| `MAX_LOGO_SIZE_KB` | `2048` | Hình ảnh hình mờ lớn nhất mà Watermark Image chấp nhận, tính bằng kilobyte. Tệp lớn hơn nhận `400` nêu kích thước và giới hạn. Đặt thành 0 để không giới hạn. |
| `MAX_SPLIT_GRID` | `100` | Số cột hoặc hàng lớn nhất mà Image Split chấp nhận trên mỗi trục. Lưới lớn hơn nhận `400` nêu giới hạn. Một yêu cầu vẫn bị giới hạn ở 400 ô bất kể giá trị này. Đặt thành 0 để không giới hạn trục. |
| `MAX_PDF_PAGES` | `0` (không giới hạn) | Số trang PDF tối đa cho chuyển đổi PDF sang hình ảnh. Đặt là 0 để không giới hạn. |
| `MAX_VIDEO_DURATION_S` | `0` (không giới hạn) | Video dài nhất mà các công cụ video chấp nhận, tính bằng giây. Các tệp dài hơn bị từ chối trước khi xử lý, kèm thời lượng và giới hạn trong thông báo lỗi. Đặt là 0 để không giới hạn. |
| `MAX_AUDIO_DURATION_S` | `0` (không giới hạn) | Tương tự, cho các công cụ âm thanh. |
| `STEM_MAX_DURATION_S` | `1200` | Bản nhạc dài nhất mà Stem Separation chấp nhận, tính bằng giây (mặc định 20 phút). Demucs giữ toàn bộ bản nhạc trong bộ nhớ nhiều lần, nên mức dùng bộ nhớ tăng theo độ dài. Bản nhạc dài hơn sẽ nhận mã `400` nêu rõ giới hạn. Đặt 0 để không giới hạn, và đảm bảo container có đủ bộ nhớ cho việc đó. |
| `MAX_VIDEO_BITRATE_KBPS` | `0` (không giới hạn) | Bitrate tổng thể cao nhất mà các công cụ video chấp nhận, tính bằng kilobit mỗi giây. Đặt là 0 để không giới hạn. |
| `REVERSE_VIDEO_MAX_DURATION_S` | `300` | Clip dài nhất mà Đảo ngược Video chấp nhận, tính bằng giây. Bộ lọc đảo ngược đệm toàn bộ clip trước khi ghi khung hình, nên một lần tải lên dài tốn bộ nhớ vượt xa kích thước tệp. Clip dài hơn nhận `400` ghi rõ thời lượng clip và giới hạn đã cấu hình. Đặt là 0 để không giới hạn riêng cho đảo ngược; `MAX_VIDEO_DURATION_S` và hạn chót của tác vụ vẫn áp dụng. |
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Clip dài nhất mà Phóng to video chấp nhận, tính bằng giây. Mỗi khung hình chạy qua trình phóng to AI, nên chi phí tăng theo độ dài clip. Clip dài hơn nhận `400` ghi rõ độ dài của nó và giới hạn. Đặt là 0 để không giới hạn; `MAX_VIDEO_DURATION_S` và hạn chót của tác vụ vẫn áp dụng. |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Số khung hình nhiều nhất mà Phóng to video chấp nhận trong một clip, đếm sau khi giải mã. Các khung hình nằm trên đĩa dưới dạng tệp PNG trong khi tác vụ chạy. Đặt là 0 để không giới hạn. |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Khung hình đầu ra lớn nhất mà Phóng to video tạo ra, tính bằng chiều rộng nhân chiều cao (mặc định khoảng 4K). Hệ số phóng to vượt quá mức này nhận `400`. Đặt là 0 để không giới hạn. |
| `PREVIEW_TIMEOUT_S` | `300` | Giới hạn thời gian để mã hóa một đoạn xem trước trong trình duyệt của tệp video hoặc âm thanh, tính bằng giây. Bản xem trước tài liệu dùng `LIBREOFFICE_TIMEOUT_S` thay thế. Đặt là 0 để không giới hạn. |
| `LIBREOFFICE_TIMEOUT_S` | `120` | Giới hạn thời gian cho một lần chuyển đổi bằng LibreOffice (Word, Excel và PowerPoint sang PDF, các bộ chuyển đổi tài liệu và bản xem trước tài liệu), tính bằng giây. Đặt là `0` để không giới hạn. |
| `GS_TIMEOUT_S` | `120` | Giới hạn thời gian cho một lượt Ghostscript khi chuyển đổi PDF trong Grayscale PDF, PDF/A Convert và Compress PDF, tính bằng giây. Đặt là `0` để không giới hạn. Giới hạn thời gian của tác vụ cũng áp dụng (`JOB_TIMEOUT_FAST_S` cho Grayscale PDF và PDF/A Convert). |
| `GIF_BG_MAX_FRAMES` | `150` | Số khung hình tối đa trong một ảnh động mà Remove GIF Background chấp nhận. Ảnh động dài hơn nhận `400` nêu số khung hình. Đặt là 0 để không giới hạn khung hình; một ngân sách pixel riêng vẫn được áp dụng. |
| `SUBPROCESS_MEMORY_LIMIT_MB` | `0` (tắt) | Giới hạn không gian địa chỉ, tính bằng megabyte, cho mỗi tiến trình hỗ trợ sau: ffmpeg, ffprobe, Ghostscript, qpdf, LibreOffice, pandoc và pdfcpu trong các engine media và tài liệu, cùng với, đối với ảnh, exiftool, các bộ giải mã và mã hóa HEIF, JPEG XL và JPEG 2000, bộ giải mã RAW và bộ giải mã dự phòng ffmpeg. ImageMagick không bị giới hạn vì nó có giới hạn bộ nhớ riêng, AI sidecar cũng vậy. Tiến trình vượt giới hạn sẽ bị kill thay vì đẩy cả container vào bộ kill do hết bộ nhớ. Giới hạn này áp dụng cho bộ nhớ ảo, không phải bộ nhớ thường trú, nên hãy đặt cao hơn nhiều so với mức một tiến trình thực sự dùng. Bộ mã hóa JPEG XL cần nhiều nhất: một ảnh 24 MP cần khoảng 1,8 GB và thất bại ở 1 GB, và thêm thread hay CPU cũng không thay đổi nhiều. Khi giới hạn được đặt, bộ mã hóa HEIF bị giữ ở hai worker thread, giúp một lần mã hóa 24 MP giảm xuống khoảng 0,8 GB, đổi lại mã hóa chậm hơn. Hãy bắt đầu ở `2048` và chỉ hạ thấp sau khi đã thử với các tệp lớn nhất của bạn. Đặt là 0 để tắt và dựa vào giới hạn bộ nhớ của container. |
| `MAX_SETTINGS_PAYLOAD_KB` | `64` | Kích thước lớn nhất của trường `settings` mà một yêu cầu công cụ có thể mang, tính bằng kilobyte, đếm theo byte UTF-8. Yêu cầu vượt giới hạn sẽ nhận `400`. Đặt là 0 để không giới hạn. Cài đặt công cụ thực tế nhỏ hơn 64 KB rất nhiều, nên chỉ tăng giá trị này nếu một client gửi cài đặt lớn bất thường. |
| `MAX_SUBTITLE_SIZE_MB` | `1` | Tệp phụ đề lớn nhất (`.srt`, `.vtt`, `.ass`) mà Burn Subtitles và Embed Subtitles chấp nhận, tính bằng megabyte. Tệp lớn hơn nhận `400` nêu kích thước tệp và giới hạn. Đặt là 0 để không giới hạn. Một tệp phụ đề phim dài thường nhỏ hơn 1 MB rất nhiều. |
| `MAX_CONVERSION_INPUT_SIZE_MB` | `10` | Đầu vào lớn nhất mà YAML sang JSON, JSON sang YAML và XML to CSV chấp nhận, tính bằng megabyte. Tệp lớn hơn nhận `400` nêu giới hạn đã cấu hình. Đặt là 0 để không giới hạn riêng cho chuyển đổi; giới hạn tải lên chung (`MAX_UPLOAD_SIZE_MB`) vẫn áp dụng. |
| `MAX_CHART_DATA_POINTS` | `100` | Số điểm dữ liệu tối đa mà Chart Maker vẽ từ một đầu vào CSV hoặc JSON. Đầu vào lớn hơn nhận `400` nêu giới hạn đã cấu hình. Đặt là 0 để không giới hạn; SVG lớn dần theo số điểm, nên chỉ nâng đến mức máy chủ của bạn có thể tạo PNG. |
| `MAX_METADATA_TAG_LENGTH` | `10000` | Giá trị dài nhất mà Edit Metadata ghi vào một thẻ đơn (nghệ sĩ, mô tả, từ khóa, v.v.), tính bằng ký tự. Giá trị dài hơn nhận `400` nêu thẻ và giới hạn. Đặt là 0 để không giới hạn. Hãy tăng giá trị này nếu bạn lưu chú thích hoặc mô tả dài. Giá trị thẻ cũng phải nằm trong `MAX_SETTINGS_PAYLOAD_KB` và giới hạn trên mỗi đối số của hệ điều hành (128 KB trên Linux). |

### Công cụ AI {#ai-tools}

Các biến này do Python sidecar đọc. Đặt chúng trong môi trường container (hoặc trong `.env` đối với các tệp Compose đã phát hành) rồi khởi động lại.

| Variable | Mặc định | Mô tả |
|---|---|---|
| `SNAPOTTER_GPU` | (trống) | Đặt là `0`, `false` hoặc `no` để giữ mọi công cụ AI chạy trên CPU ngay cả khi có GPU. Giá trị khác, hoặc để trống, sẽ cho phép SnapOtter dùng GPU mà nó phát hiện được. Dùng khi GPU nhỏ hết bộ nhớ giữa chừng một tác vụ, hoặc khi sự cố driver làm các lần chạy GPU thất bại. Biến này có thể quan trọng hơn với bản cài native và LXC, vốn nay dùng GPU khi có pip cuDNN wheel. Chạy trên CPU chậm hơn, và `MAX_CPU_UPSCALE_MP` áp dụng cho việc phóng to ảnh. |
| `SD15_INPAINT_DIR` | `$MODELS_PATH/sd15-inpainting` | Thư mục chứa mô hình inpainting Stable Diffusion 1.5 (bố cục diffusers) mà Xóa đối tượng dùng ở chế độ chất lượng cao. Gói tính năng `inpaint-hq` đặt nó ở đây, nên chỉ đổi khi bạn để mô hình ở nơi khác. `MODELS_PATH` do SnapOtter đặt thành `ai/models` bên trong thư mục dữ liệu. |
| `SD15_INPAINT_STEPS` | `28` | Số bước khử nhiễu cho mỗi lần xóa. Nhiều bước hơn có thể thêm chi tiết và tốn thời gian tương ứng. |
| `SD15_INPAINT_STRENGTH` | `0.95` | Mức độ mô hình được phép vẽ lại vùng đã che, từ 0 đến 1. Giá trị thấp giữ lại nhiều điểm ảnh gốc hơn (vùng này trước hết được lấp từ xung quanh, rồi tinh chỉnh nhẹ). Giá trị cao cho phép mô hình vẽ lại tự do hơn, và `1` bỏ qua vùng xung quanh và vẽ từ nhiễu, dễ tạo ra một vật thể mới hơn. |
| `SD15_INPAINT_GUIDANCE` | `7.0` | Mức độ mô hình bám theo các prompt. Giá trị cao bám sát nghĩa đen hơn; giá trị rất cao có thể trông gắt. |
| `SD15_INPAINT_PROMPT` | (trống) | Văn bản mô tả thứ cần vẽ vào vùng đã xóa. Để trống cho kết quả tốt nhất khi xóa vật thể, vì khi đó mô hình tiếp nối phần xung quanh. |
| `SD15_INPAINT_NEGATIVE` | `object, person, text, watermark, artifact, blurry, distorted, extra limbs` | Văn bản mô tả thứ cần tránh đưa vào vùng đã xóa. Mặc định giúp tránh vẽ một vật thể mới vào khoảng trống. |
| `SD15_INPAINT_SEED` | `0` | Hạt giống ngẫu nhiên. Seed cố định giúp cùng một ảnh và mặt nạ luôn được xóa theo cùng một cách. Đổi seed để có kết quả khác. |
| `AI_PRELOAD_BUNDLES` | (trống) | Cài các gói tính năng AI này khi khởi động, không cần đăng nhập quản trị. Đặt `all` hoặc danh sách id phân tách bằng dấu phẩy từ [bảng gói](/vi/api/ai#feature-bundles). Một id không xác định sẽ dừng quá trình khởi động, và gói đã cài đặt sẽ được bỏ qua ở lần khởi động tiếp theo. Để cài một lần trên máy chủ đang chạy, hãy chạy `snapotter-features preload --bundles all` trong vùng chứa. |

### Worker AI từ xa {#remote-ai-worker}

Một máy chủ nhỏ, như NAS hoặc mini PC, có thể giao việc suy luận AI cho một máy riêng có GPU. Máy đó chạy image SnapOtter dưới vai trò worker AI: nó cung cấp các công cụ AI qua HTTP và giữ các mô hình đã tải trong bộ nhớ giữa các yêu cầu. Nó không chạy giao diện web, Postgres hay Redis. Tệp chỉ rời máy chủ SnapOtter của bạn trong thời gian một tác vụ và được xóa trên worker trước khi kết quả được gửi lại. Các công cụ tài liệu luôn chạy trên chính máy chủ SnapOtter. OCR chính xác cũng chạy trên worker khi worker có runtime OCR chính xác riêng được cài cho cùng phiên bản SnapOtter.

Đặt các biến này trên máy chủ SnapOtter gửi tác vụ đến worker:

| Biến | Mặc định | Mô tả |
|---|---|---|
| `AI_REMOTE_URL` | (trống) | Địa chỉ của worker AI, ví dụ `http://gpu-box.lan:13590`. Để trống sẽ chạy mọi công cụ AI trên máy chủ này. Chỉ chấp nhận URL http và https không có thông tin đăng nhập, chuỗi truy vấn hay fragment. Các công cụ AI có bundle được cài trên worker sẽ hiển thị là đã cài ở đây, nên không cần cài bundle trên máy chủ này nữa. |
| `AI_REMOTE_TOKEN` | (trống) | Khóa bí mật dùng chung được gửi tới worker kèm mỗi yêu cầu. Bắt buộc khi `AI_REMOTE_URL` trỏ tới bất kỳ địa chỉ nào khác địa chỉ loopback. Dùng cùng giá trị với worker, ví dụ tạo bằng `openssl rand -hex 32`. Cũng được chấp nhận dưới dạng `AI_REMOTE_TOKEN_FILE` cho secret của Docker và Kubernetes. |
| `AI_REMOTE_CONNECT_TIMEOUT_MS` | `15000` | Thời gian chờ, tính bằng mili giây, để worker chấp nhận kết nối trước khi bỏ qua nó cho tác vụ đó. Giá trị mặc định đủ thời gian cho một worker được đánh thức từ chế độ ngủ bằng Wake-on-LAN. |
| `AI_REMOTE_FALLBACK` | `local` | Điều gì xảy ra khi worker không trả lời kịp. `local` chạy tác vụ trên máy chủ này nếu bundle của nó được cài ở đây. `none` khiến tác vụ thất bại với lỗi 503. Với cả hai cài đặt, tác vụ có bundle chỉ được cài trên worker sẽ thất bại khi không kết nối được tới worker. |

Đặt các biến này trên worker:

| Biến | Mặc định | Mô tả |
|---|---|---|
| `SNAPOTTER_ROLE` | (trống) | Đặt thành `ai-worker` để khởi động container dưới dạng worker AI thay vì ứng dụng SnapOtter. Worker bỏ qua bước thiết lập cơ sở dữ liệu, vẫn áp dụng `PUID` và `PGID`, chuẩn bị môi trường AI rồi khởi động máy chủ worker. Bất kỳ giá trị nào khác sẽ dừng container kèm lỗi. |
| `AI_REMOTE_TOKEN` | (trống) | Cùng khóa bí mật dùng chung như trên máy chủ SnapOtter. Worker từ chối khởi động nếu thiếu nó, vì worker lắng nghe trên mọi giao diện mạng. |
| `AI_REMOTE_PORT` | `13590` | Cổng mà worker lắng nghe. |
| `AI_REMOTE_HOST` | `0.0.0.0` | Địa chỉ mà worker lắng nghe bên trong container. Đặt `127.0.0.1` để chỉ chấp nhận kết nối từ cùng máy, khi đó cũng không cần token. |
| `AI_REMOTE_MAX_REQUEST_BYTES` | `536870912` | Kích thước yêu cầu lớn nhất, tính bằng byte, mà worker chấp nhận, bao gồm cả tệp đầu vào. Yêu cầu lớn hơn sẽ nhận lỗi 413. |
| `AI_REMOTE_MAX_OCR_QUEUE` | `8` | Số yêu cầu Accurate OCR được phép chờ sau yêu cầu đang chạy trên worker. Vượt quá mức này, worker trả `503` trước khi lưu trữ bản tải lên và máy chủ quay về runtime của riêng nó khi `AI_REMOTE_FALLBACK` cho phép. Đặt thành 0 để không giới hạn hàng đợi. |
| `AI_PRELOAD_BUNDLES` | (trống) | Cài các bundle tính năng AI này trên worker trước khi nó nhận yêu cầu, không cần cơ sở dữ liệu hay đăng nhập quản trị. Đặt `all`, hoặc danh sách ID phân tách bằng dấu phẩy từ [bảng bundle](/vi/api/ai#feature-bundles). Các bundle đã cài sẽ được bỏ qua. Worker bỏ qua `ocr`, vì runtime OCR chính xác có trình cài đặt riêng mà thiết lập này không chạy. |

Để khởi động worker trên máy có GPU NVIDIA, hãy tải `docker/docker-compose-ai-worker.yml` từ bản phát hành bạn đang chạy, đặt `AI_REMOTE_TOKEN` và `AI_PRELOAD_BUNDLES` vào tệp `.env` bên cạnh nó, rồi khởi động bằng `docker compose -f docker-compose-ai-worker.yml up -d`. Sau đó đặt `AI_REMOTE_URL` và cùng `AI_REMOTE_TOKEN` trên máy chủ SnapOtter và khởi động lại máy chủ. Worker trả lời `GET /livez` mà không cần token, và kiểm tra tình trạng của nó dùng chính điểm này.

**OCR chính xác trên worker.** `AI_PRELOAD_BUNDLES` của worker bỏ qua `ocr`, vì gói chính xác có trình cài đặt có chữ ký riêng. Hãy cài một lần bằng image SnapOtter cùng bản phát hành với worker, trên ổ dữ liệu của worker, khi worker đang dừng:

```bash
docker compose -f docker-compose-ai-worker.yml --profile ocr-install up -d --wait ocr-install
docker exec SnapOtter-ai-worker-ocr snapotter-features preload --bundles ocr
docker compose -f docker-compose-ai-worker.yml --profile ocr-install rm -sf ocr-install
```

Container dùng một lần chạy ứng dụng thông thường với cơ sở dữ liệu tích hợp trong lúc trình cài đặt làm việc, và gói nằm lại trên ổ dữ liệu dùng chung. Khởi động lại worker sau khi cài xong; `/v1/capabilities` sẽ báo `ocrRuntime.available: true`. Runtime gắn với phiên bản SnapOtter, nên hãy lặp lại bước này sau khi nâng cấp worker.

Worker giao tiếp bằng HTTP không mã hóa. Hãy giữ nó trong mạng tin cậy hoặc VPN, hoặc đặt một reverse proxy có TLS phía trước, và đừng bao giờ công khai cổng của nó ra Internet.

**Wake-on-LAN.** Worker ngủ giữa các tác vụ có thể được đánh thức bởi yêu cầu đầu tiên. Bật Wake-on-LAN trong firmware và hệ điều hành của worker, rồi để router hoặc một tiện ích nhỏ gửi magic packet khi có lưu lượng tới địa chỉ của worker. SnapOtter chờ worker trả lời tối đa `AI_REMOTE_CONNECT_TIMEOUT_MS`. Hãy tăng giá trị này nếu máy của bạn cần lâu hơn để thức dậy, và giữ `AI_REMOTE_FALLBACK` ở `local` nếu các tác vụ vẫn cần chạy khi worker đang ngủ hoặc tắt.

### Engine {#engines}

SnapOtter tìm từng binary xử lý trên `$PATH` bên trong container, nên các biến này để trống trừ khi bạn mount một bản build của riêng mình.

| Biến | Mặc định | Mô tả |
|---|---|---|
| `FFMPEG_PATH` | (trống) | Đường dẫn đến binary `ffmpeg` đứng sau các công cụ video và âm thanh. |
| `FFPROBE_PATH` | (trống) | Đường dẫn đến `ffprobe`, công cụ đọc các tệp phương tiện trước khi chúng được xử lý. Trỏ nó đến cùng bản build với `FFMPEG_PATH`. |
| `QPDF_PATH` | (trống) | Đường dẫn đến `qpdf`, được các công cụ PDF dùng và để kiểm tra các PDF đã tải lên. |
| `SOFFICE_PATH` | (trống) | Đường dẫn đến `soffice` của LibreOffice, dùng cho chuyển đổi tài liệu văn phòng. |
| `PDFCPU_PATH` | (trống) | Đường dẫn đến `pdfcpu`, được một số công cụ PDF dùng. |
| `GS_PATH` | (trống) | Đường dẫn đến `gs` của Ghostscript, được các công cụ PDF và PDF OCR dùng. |
| `PANDOC_PATH` | (trống) | Đường dẫn đến `pandoc`, dùng cho chuyển đổi tài liệu. |
| `TESSERACT_PATH` | (trống) | Đường dẫn đến `tesseract`, dùng cho các công cụ OCR và OCR PDF. |
| `CAIRE_PATH` | (trống) | Đường dẫn đến `caire`, dùng cho thay đổi kích thước theo nội dung. |
| `SNAPOTTER_FONT_FILE` | (trống) | Tệp phông chữ cho văn bản được vẽ lên video (ghi cứng phụ đề, watermark video). Để trống thì dùng phông chữ đầu tiên mà image tìm thấy. |
| `SNAPOTTER_FONT_FAMILY` | (trống) | Tên họ phông chữ của `SNAPOTTER_FONT_FILE`. Để trống nghĩa là `Sans`. |
| `SNAPOTTER_HW_ACCEL` | (trống) | Họ bộ mã hóa video phần cứng, `nvenc` hoặc `vaapi`. Để trống thì mã hóa bằng phần mềm. |

`SNAPOTTER_HW_ACCEL` cần một ffmpeg được build với họ bộ mã hóa đó, và ffmpeg trong image không có cả hai. Với binary của chính image, cài đặt này chuyển về mã hóa bằng phần mềm và ghi điều đó trong log khởi động. Để dùng nó, hãy mount bản build ffmpeg của riêng bạn, trỏ `FFMPEG_PATH` và `FFPROBE_PATH` đến nó, và cấp thiết bị GPU cho container. Với `nvenc`, cũng hãy đặt `NVIDIA_DRIVER_CAPABILITIES=compute,utility,video`: image chỉ yêu cầu `compute,utility`, và thiếu `video` thì runtime NVIDIA không mount thư viện mã hóa, nên bộ mã hóa được liệt kê nhưng mọi lần mã hóa đều thất bại. Một override đường dẫn không tồn tại hoặc không thể thực thi cũng được nêu tên trong log khởi động, và mọi công việc cần binary đó đều thất bại cho đến khi bạn sửa đường dẫn hoặc bỏ đặt nó.

Các tệp Compose được phát hành truyền tất cả các biến này từ `.env`, nên đặt chúng ở đó là đủ.

### Dọn dẹp {#cleanup}

| Biến | Mặc định | Mô tả |
|---|---|---|
| `FILE_MAX_AGE_HOURS` | `72` | Thời gian giữ các kết quả xử lý chưa lưu (tệp tải lên thô và đầu ra của công cụ) trước khi tự động xóa. Các tệp bạn lưu rõ ràng vào thư viện Files không bị ảnh hưởng và tồn tại cho đến khi bạn xóa chúng. |
| `CLEANUP_INTERVAL_MINUTES` | `60` | Tần suất chạy công việc dọn dẹp. |
| `JOBS_RETENTION_DAYS` | `30` | Số ngày một bản ghi tác vụ đã kết thúc (hoàn tất, thất bại hoặc bị hủy) được giữ trước khi đợt dọn dẹp lưu trữ, chạy mỗi 6 giờ, xóa nó. Quản trị viên có thể ghi đè giá trị này trong Settings > System. Người dùng và nhóm đang bị giữ pháp lý vẫn giữ bản ghi của họ. Đặt là 0 để giữ vĩnh viễn. |
| `AUDIT_RETENTION_DAYS` | `0` (vĩnh viễn) | Số ngày các mục nhật ký kiểm toán được giữ. Áp dụng cùng quy tắc ghi đè và giữ pháp lý. Không có gì bị xóa khi nhật ký kiểm toán chống can thiệp đang bật. Đặt là 0 để giữ vĩnh viễn. |

### Giấy phép doanh nghiệp {#enterprise-license}

| Biến | Mặc định | Mô tả |
|---|---|---|
| `SNAPOTTER_LICENSE_KEY` | (trống) | Khóa giấy phép mở khóa các tính năng doanh nghiệp, chẳng hạn SAML, SCIM và lưu trữ S3. Được đọc khi khởi động, nên hãy khởi động lại sau khi thay đổi. Khóa không hợp lệ hoặc đã hết hạn sẽ ghi một cảnh báo vào nhật ký và máy chủ chạy mà không có các tính năng đó. Trong container, bạn có thể gắn nó thay thế qua `SNAPOTTER_LICENSE_KEY_FILE` (xem [Docker secrets](/vi/guide/security#docker-secrets)). |

### Giao diện {#appearance}

| Biến | Mặc định | Mô tả |
|---|---|---|
| `DEFAULT_THEME` | `light` | Chủ đề mặc định cho các phiên mới. `light`, `dark` hoặc `system`. |
| `DEFAULT_LOCALE` | `en` | Ngôn ngữ giao diện mặc định. |
| `DEFAULT_TOOL_VIEW` | `sidebar` | Bố cục công cụ mặc định. `sidebar` hoặc `fullscreen`. |
| `DISABLED_TOOLS` | (trống) | ID công cụ phân tách bằng dấu phẩy sẽ bị ẩn ở lần khởi động đầu tiên, ví dụ `resize,crop,convert`. Chỉ đặt giá trị Cài đặt > Công cụ ở lần khởi động đầu tiên, nên thay đổi sau đó của quản trị viên sẽ được ưu tiên; để trống không vô hiệu hóa gì. ID không xác định bị bỏ qua kèm cảnh báo khi khởi động. Vô hiệu hóa một công cụ cơ sở cũng vô hiệu hóa các cài đặt trước chuyển đổi và nén của nó. |
| `DISABLE_AI_TOOLS` | `false` | Đặt thành `true` để ẩn mọi công cụ AI khỏi lưới và tìm kiếm, từ chối tuyến API của chúng và bỏ qua chúng trong pipeline và lượt chạy hàng loạt. Được đọc khi khởi động, vì vậy hãy khởi động lại sau khi thay đổi. Khi bật, Cài đặt > Tính năng AI ngừng cung cấp cài đặt; quản trị viên không thể ghi đè từ Cài đặt > Công cụ. |

### Quyền Docker {#docker-permissions}

| Biến | Mặc định | Mô tả |
|---|---|---|
| `PUID` | `999` | Chạy tiến trình container với UID này. Đặt cho khớp với người dùng máy chủ của bạn khi dùng bind mount (`id -u`). Cần hệ thống tệp gốc có thể ghi; xem [hướng dẫn bảo mật](/vi/guide/security#why-read-only-is-not-set). Nếu không áp dụng được ID này, container sẽ dừng với một lỗi thay vì khởi động với 999. |
| `PGID` | `999` | Chạy tiến trình container với GID này. Đặt cho khớp với nhóm máy chủ của bạn khi dùng bind mount (`id -g`). Cần hệ thống tệp gốc có thể ghi; xem [hướng dẫn bảo mật](/vi/guide/security#why-read-only-is-not-set). Nếu không áp dụng được ID này, container sẽ dừng với một lỗi thay vì khởi động với 999. |

## Ví dụ Docker {#docker-example}

```yaml
services:
  SnapOtter:
    image: snapotter/snapotter:latest
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace
    environment:
      - AUTH_ENABLED=true
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=changeme
      - DATABASE_URL=postgres://snapotter:snapotter@postgres:5432/snapotter
      - REDIS_URL=redis://redis:6379
      - MAX_UPLOAD_SIZE_MB=200
      - CONCURRENT_JOBS=4
      - FILE_MAX_AGE_HOURS=12
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped

  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: snapotter
      POSTGRES_PASSWORD: snapotter     # Change this for non-local deployments
      POSTGRES_DB: snapotter
    volumes:
      - SnapOtter-pgdata:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U snapotter -d snapotter"]
      interval: 10s
      timeout: 5s
      retries: 12

  redis:
    image: redis:8-alpine
    command: ["redis-server", "--maxmemory-policy", "noeviction", "--appendonly", "yes"]
    volumes:
      - SnapOtter-redisdata:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 12

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

## Volume {#volumes}

Ngăn xếp Docker Compose dùng bốn volume:

- `/data` (app) - Mô hình AI, Python venv và tệp người dùng. Mount volume này để giữ các tệp đã tải lên và AI bundle đã cài qua các lần khởi động lại.
- `/tmp/workspace` (app) - Lưu trữ tạm cho các tệp đang được xử lý. Volume này có thể là tạm thời, nhưng mount nó giúp tránh làm đầy lớp ghi được của container.
- `SnapOtter-pgdata` (postgres) - Thư mục dữ liệu PostgreSQL. Nó chứa toàn bộ dữ liệu quan hệ (người dùng, cài đặt, pipeline, công việc, nhật ký kiểm toán). Sao lưu qua `pg_dump` hoặc snapshot volume.
- `SnapOtter-redisdata` (redis) - Tệp append-only của Redis cho hàng đợi công việc bền vững.
