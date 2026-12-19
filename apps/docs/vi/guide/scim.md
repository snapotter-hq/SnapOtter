---
description: "Thiết lập cung cấp tài khoản SCIM 2.0 để đồng bộ người dùng và nhóm từ nhà cung cấp danh tính của bạn sang SnapOtter. Bao gồm Okta, Azure AD / Entra ID, và các tích hợp tùy chỉnh."
i18n_source_hash: 23d21f09c0e0
i18n_provenance: machine
i18n_output_hash: 0ed41a101452
i18n_hash_version: 2
---

# Cung cấp tài khoản SCIM {#scim-provisioning}

SnapOtter triển khai SCIM 2.0 (System for Cross-domain Identity Management) để tự động cung cấp người dùng và nhóm. Nhà cung cấp danh tính của bạn có thể tạo, cập nhật, vô hiệu hóa và kích hoạt lại tài khoản người dùng cũng như đồng bộ tư cách thành viên nhóm một cách tự động.

::: tip Tính năng dành cho doanh nghiệp
Cung cấp tài khoản SCIM yêu cầu giấy phép **enterprise** với tính năng `scim`. Tính năng này không có sẵn trong gói team. Nếu không có tính năng này, tất cả các endpoint SCIM (ngoại trừ discovery) trả về 403.
:::

## Điều kiện tiên quyết {#prerequisites}

- Một phiên bản SnapOtter đang chạy, có thể truy cập tại một URL công khai
- Một khóa giấy phép enterprise với tính năng `scim`
- Tài khoản SnapOtter `admin` tích hợp với đầy đủ quyền có hiệu lực. Vai trò tùy chỉnh được ủy quyền hoặc khóa API quản trị viên thiếu bất kỳ quyền quản trị viên nào đều không thể tạo hoặc thu hồi mã thông báo SCIM chung.
- Quyền truy cập admin vào cài đặt cung cấp tài khoản của nhà cung cấp danh tính của bạn

## Bắt đầu nhanh {#quick-start}

1. Tạo một token bearer SCIM:

```bash
curl -X POST https://photos.example.com/api/v1/enterprise/scim/token \
  -H "Cookie: snapotter-session=YOUR_SESSION" \
  -H "Content-Type: application/json"
```

Phản hồi chứa token. Hãy lưu lại ngay lập tức; nó không thể được truy xuất lại.

```json
{
  "token": "so_scim_v2_a1b2c3d4e5f6...",
  "message": "Save this token - it cannot be retrieved again"
}
```

2. Trong nhà cung cấp danh tính của bạn, cấu hình cung cấp tài khoản SCIM với:
   - **Base URL**: `https://photos.example.com/api/v1/scim/v2`
   - **Authentication**: Bearer token (dán token từ bước 1)

## Xác thực {#authentication}

Các endpoint SCIM sử dụng một token Bearer chuyên dụng, tách biệt với phiên người dùng và khóa API.

### Tạo một token {#generating-a-token}

`POST /api/v1/enterprise/scim/token` tạo mã thông báo SCIM mới. Vì mã thông báo có thể cung cấp và thay đổi người dùng trên toàn bộ phiên bản nên điểm cuối này yêu cầu vai trò `admin` tích hợp sẵn với bộ quyền quản trị viên hiệu quả hoàn chỉnh. Giữ `users:manage` trong vai trò tùy chỉnh là không đủ.

Token được trả về ở dạng văn bản thuần túy đúng một lần. SnapOtter chỉ lưu trữ một hash scrypt. Nếu bạn mất token, hãy thu hồi nó và tạo một token mới.

Chỉ có một token SCIM hoạt động tại một thời điểm. Việc tạo một token mới sẽ thay thế token trước đó.

::: warning Phát hành lại mã thông báo sau khi nâng cấp
Mã thông báo SCIM cũ chưa được phiên bản sẽ bị từ chối. Sau khi nâng cấp lên bản phát hành phát hành mã thông báo `so_scim_v2_...`, hãy tạo mã thông báo mới và cập nhật nhà cung cấp danh tính của bạn trước khi tiếp tục cấp phép.
:::

### Thu hồi một token {#revoking-a-token}

`DELETE /api/v1/enterprise/scim/token` thu hồi mã thông báo SCIM hiện tại. Nó có yêu cầu quản trị tích hợp đầy đủ giống như việc tạo mã thông báo.

### Giới hạn tốc độ {#rate-limiting}

Các endpoint SCIM bị giới hạn tốc độ ở mức 1000 yêu cầu mỗi phút cho mỗi token. Vượt quá giới hạn này sẽ trả về HTTP 429.

## Tài nguyên được hỗ trợ {#supported-resources}

| Tài nguyên SCIM | Khái niệm SnapOtter | Tạo | Đọc | Cập nhật | Xóa |
|---|---|---|---|---|---|
| User | Tài khoản người dùng | Có | Có | Có | Xóa mềm |
| Group | Team | Có | Có | Có | Có |

::: warning 
Các Group SCIM ánh xạ tới **teams** của SnapOtter, không phải vai trò. SCIM không thể đặt vai trò của người dùng. Tất cả người dùng được tạo qua SCIM đều được gán vai trò `user`. Để thay đổi vai trò của người dùng, hãy sử dụng giao diện admin của SnapOtter.
:::

## Các thao tác với người dùng {#user-operations}

### Tạo người dùng {#create-user}

`POST /api/v1/scim/v2/Users`

Tạo một tài khoản người dùng mới với `authProvider` đặt thành `scim` và vai trò `user`. Người dùng được gán vào team Default. Nếu `active` là `false`, vai trò được đặt thành `disabled` thay vào đó.

Thuộc tính bắt buộc: `userName`. Tùy chọn: `externalId`, `emails`, `active` (mặc định `true`).

### Liệt kê và lọc người dùng {#list-and-filter-users}

`GET /api/v1/scim/v2/Users`

Trả về một danh sách người dùng được phân trang. Hỗ trợ các tham số truy vấn `startIndex` và `count` (tối đa 200 kết quả mỗi trang).

Việc lọc chỉ hỗ trợ `eq` (bằng), trên các thuộc tính sau:

- `userName eq "jane"`
- `externalId eq "ext-12345"`

Các toán tử lọc và thuộc tính khác trả về HTTP 400.

### Lấy người dùng {#get-user}

`GET /api/v1/scim/v2/Users/:id`

Trả về một người dùng duy nhất theo ID người dùng SnapOtter của họ.

### Thay thế người dùng {#replace-user}

`PUT /api/v1/scim/v2/Users/:id`

Thay thế các thuộc tính của người dùng. Hỗ trợ `userName`, `externalId`, `emails`, và `active`. Cả `userName` và `externalId` đều được kiểm tra xung đột với những người dùng SCIM khác. Tên người dùng đã bị người dùng khác chiếm dụng trả về 409 với `detail: "userName already taken"`; `externalId` đã bị người dùng khác chiếm dụng trả về 409 với `detail: "externalId already assigned to another user"`. Cả hai đều mang `scimType: "uniqueness"`.

### Vá người dùng {#patch-user}

`PATCH /api/v1/scim/v2/Users/:id`

Cập nhật một phần bằng SCIM PatchOp. Các thao tác được hỗ trợ:

| Thao tác | Đường dẫn |
|---|---|
| `replace` | `active`, `userName`, `externalId`, `emails`, `emails[type eq "work"].value`, `name.formatted`, `displayName` |
| `add` | Giống như `replace` |
| `remove` | `externalId`, `emails` |

Các đường dẫn `name.formatted` và `displayName` được chấp nhận để tương thích nhưng không có tác động lâu dài (SnapOtter không lưu trữ một tên hiển thị riêng biệt).

Các thao tác `replace` không có giá trị (khi giá trị là một object không có `path`) cũng được hỗ trợ, với các khóa `userName`, `externalId`, `emails`, và `active`.

### Vô hiệu hóa người dùng (xóa mềm) {#deactivate-user-soft-delete}

`DELETE /api/v1/scim/v2/Users/:id`

SnapOtter không xóa cứng người dùng qua SCIM. Thay vào đó, DELETE thực hiện một quá trình vô hiệu hóa mềm:

1. Vai trò của người dùng được đổi từ giá trị hiện tại (ví dụ `editor`) thành `disabled:editor`, giữ nguyên vai trò gốc.
2. Mật khẩu của người dùng được xóa.
3. Tất cả các phiên đang hoạt động bị thu hồi.
4. Tất cả các khóa API bị thu hồi.

Người dùng không còn có thể đăng nhập hoặc sử dụng bất kỳ khóa API nào. Dữ liệu của họ (tệp, lịch sử) được giữ lại.

### Kích hoạt lại người dùng {#reactivate-user}

Để kích hoạt lại một người dùng đã bị vô hiệu hóa trước đó, hãy gửi một yêu cầu `PUT` hoặc `PATCH` với `active: true`. SnapOtter khôi phục vai trò gốc từ trước khi bị vô hiệu hóa (ví dụ `disabled:editor` trở lại thành `editor`). Nếu không thể xác định vai trò gốc, nó quay về `user`.

::: details Ví dụ: vô hiệu hóa và kích hoạt lại qua PATCH
```json
// Deactivate
{
  "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  "Operations": [
    { "op": "replace", "path": "active", "value": false }
  ]
}

// Reactivate
{
  "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  "Operations": [
    { "op": "replace", "path": "active", "value": true }
  ]
}
```
:::

## Các thao tác với nhóm {#group-operations}

Các Group SCIM ánh xạ tới các team của SnapOtter. Tạo một nhóm sẽ tạo một team. Tư cách thành viên nhóm kiểm soát người dùng thuộc về team nào.

### Tạo nhóm {#create-group}

`POST /api/v1/scim/v2/Groups`

Bắt buộc: `displayName`. Tùy chọn: `members` (mảng gồm `{ value: userId }`).

### Liệt kê và lọc nhóm {#list-and-filter-groups}

`GET /api/v1/scim/v2/Groups`

Việc lọc chỉ hỗ trợ `displayName eq "..."`. Được phân trang với `startIndex` và `count` (tối đa 200 kết quả mỗi trang).

### Lấy nhóm {#get-group}

`GET /api/v1/scim/v2/Groups/:id`

### Thay thế nhóm {#replace-group}

`PUT /api/v1/scim/v2/Groups/:id`

Thay thế tên nhóm và toàn bộ danh sách thành viên. Các thành viên hiện có không nằm trong danh sách mới sẽ được chuyển sang team Default.

### Vá nhóm {#patch-group}

`PATCH /api/v1/scim/v2/Groups/:id`

Hỗ trợ các thao tác sau:

| Thao tác | Đường dẫn | Tác động |
|---|---|---|
| `add` | `members` | Thêm người dùng vào team |
| `remove` | `members[value eq "userId"]` | Chuyển người dùng sang team Default |
| `replace` | `displayName` | Đổi tên team |
| `replace` | `members` | Thay thế toàn bộ thành viên (các thành viên bị loại bỏ chuyển sang team Default) |

### Xóa nhóm {#delete-group}

`DELETE /api/v1/scim/v2/Groups/:id`

Xóa team. Tất cả thành viên của team bị xóa được chuyển sang team Default. Người dùng không bị vô hiệu hóa hoặc xóa.

## Thiết lập IdP {#idp-setup}

### Okta {#okta}

1. Trong bảng điều khiển admin của Okta, mở ứng dụng SnapOtter của bạn (hoặc tạo một ứng dụng mới).
2. Đi tới tab **Provisioning** và nhấp **Configure API Integration**.
3. Chọn **Enable API Integration** và nhập:
   - **Base URL**: `https://photos.example.com/api/v1/scim/v2`
   - **API Token**: Token bearer SCIM được tạo ở trên
4. Nhấp **Test API Credentials**, sau đó **Save**.
5. Trong mục **Provisioning > To App**, bật:
   - **Create Users**
   - **Update User Attributes**
   - **Deactivate Users**
6. Trong mục **Push Groups**, cấu hình những nhóm Okta nào sẽ đồng bộ thành các team SnapOtter.

### Azure AD / Entra ID {#azure-ad-entra-id}

1. Trong cổng Azure, đi tới ứng dụng doanh nghiệp SnapOtter của bạn.
2. Đi tới **Provisioning** và đặt **Provisioning Mode** thành **Automatic**.
3. Trong mục **Admin Credentials**, nhập:
   - **Tenant URL**: `https://photos.example.com/api/v1/scim/v2`
   - **Secret Token**: Token bearer SCIM được tạo ở trên
4. Nhấp **Test Connection**, sau đó **Save**.
5. Trong mục **Mappings**, cấu hình ánh xạ thuộc tính người dùng và nhóm. Các giá trị mặc định thường hoạt động, nhưng hãy xác minh rằng `userName` ánh xạ tới `userPrincipalName` hoặc `mail` theo mong muốn.
6. Đặt **Provisioning Status** thành **On** và lưu.

Azure cung cấp người dùng và nhóm theo một chu kỳ đồng bộ cố định (thường là mỗi 40 phút).

## Các endpoint discovery {#discovery-endpoints}

Ba endpoint này có sẵn mà không cần xác thực và mô tả các khả năng của máy chủ SCIM:

| Endpoint | Mô tả |
|---|---|
| `GET /api/v1/scim/v2/ServiceProviderConfig` | Khả năng của máy chủ và các tính năng được hỗ trợ |
| `GET /api/v1/scim/v2/Schemas` | Định nghĩa schema cho User và Group |
| `GET /api/v1/scim/v2/ResourceTypes` | Các loại tài nguyên có sẵn (User, Group) |

`ServiceProviderConfig` công bố các khả năng sau:

| Tính năng | Được hỗ trợ |
|---|---|
| Patch | Có |
| Bulk | Không |
| Filter | Có (tối đa 200 kết quả, chỉ toán tử `eq`) |
| Change password | Không |
| Sort | Không |
| ETag | Không |

## Hạn chế {#limitations}

- **Lọc**: Chỉ hỗ trợ toán tử `eq`. Các bộ lọc phức tạp, toán tử `and`/`or`, `co` (chứa), và `sw` (bắt đầu bằng) không được triển khai.
- **Thao tác hàng loạt**: Không được hỗ trợ.
- **Sort và ETag**: Không được hỗ trợ.
- **Vai trò**: SCIM không thể gán vai trò SnapOtter. Tất cả người dùng được cung cấp đều nhận vai trò `user`.
- **MAX_USERS**: Giới hạn của biến môi trường `MAX_USERS` không được thực thi khi tạo người dùng SCIM. Nếu bạn cần giới hạn số lượng người dùng, hãy quản lý việc gán trong IdP của bạn.
- **Một token**: Chỉ một token SCIM có thể hoạt động tại một thời điểm. Nếu nhiều IdP cần quyền truy cập SCIM, chúng phải dùng chung token.
- **Nhóm là team**: Các Group SCIM tương ứng với team, không phải vai trò hay nhóm quyền.

## Khắc phục sự cố {#troubleshooting}

### 403 "SCIM provisioning requires an enterprise license with the scim feature" {#_403-scim-provisioning-requires-an-enterprise-license-with-the-scim-feature}

Giấy phép của bạn không bao gồm tính năng `scim`, hoặc không có giấy phép nào được cấu hình. SCIM yêu cầu một giấy phép gói enterprise. Hãy xác minh [`SNAPOTTER_LICENSE_KEY`](/vi/guide/configuration#env-snapotter-license-key) đã được đặt và giấy phép bao gồm tính năng `scim`.

### 401 "Bearer token required" {#_401-bearer-token-required}

Yêu cầu SCIM không bao gồm header `Authorization: Bearer <token>`. Hãy kiểm tra cấu hình cung cấp tài khoản của IdP của bạn.

### 401 "Invalid token" {#_401-invalid-token}

Mã thông báo không đúng định dạng, sử dụng định dạng không phiên bản đã ngừng hoạt động hoặc không khớp với hàm băm được lưu trữ. Tạo mã thông báo `so_scim_v2_...` hiện tại và cập nhật mã thông báo trong cài đặt cung cấp IdP của bạn.

### 401 "SCIM not configured" {#_401-scim-not-configured}

Chưa có token SCIM nào được tạo. Hãy sử dụng endpoint `POST /api/v1/enterprise/scim/token` để tạo một token.

### 409 "User already exists" / "userName already taken" / "externalId already assigned to another user" {#_409-user-already-exists-username-already-taken}

Thao tác tạo (`POST`) trả về 409 với `detail: "User already exists"` khi tên người dùng hoặc `externalId` đã được cấp phát. Điều này thường có nghĩa là IdP đang thử lại một thao tác tạo đã thành công, vì vậy hãy tra người dùng hiện có trước khi gửi lại.

Thao tác cập nhật (`PUT` hoặc `PATCH`) nêu rõ trường bị xung đột. Tên người dùng đã bị người dùng khác chiếm dụng trả về 409 với `detail: "userName already taken"`; `externalId` đã bị người dùng khác chiếm dụng trả về 409 với `detail: "externalId already assigned to another user"`. Cả hai đều mang `scimType: "uniqueness"`. Tìm người dùng đang giữ giá trị trùng lặp trong IdP của bạn và thay đổi hoặc xóa giá trị đó trước khi thử lại.

### 429 "SCIM rate limit exceeded" {#_429-scim-rate-limit-exceeded}

IdP đang gửi hơn 1000 yêu cầu mỗi phút. Điều này thường xảy ra trong lần đồng bộ ban đầu quy mô lớn. Hầu hết các IdP tự động thử lại sau khi cửa sổ giới hạn tốc độ được đặt lại. Nếu sự cố vẫn tiếp diễn, hãy kiểm tra khoảng thời gian đồng bộ cung cấp tài khoản của IdP của bạn.

### Người dùng bị hủy cung cấp nhưng không bị xóa khỏi giao diện {#users-deprovisioned-but-not-removed-from-the-ui}

SCIM DELETE là một quá trình vô hiệu hóa mềm. Người dùng bị vô hiệu hóa vẫn xuất hiện trong danh sách người dùng của admin với trạng thái đã tắt. Đây là thiết kế có chủ đích để dữ liệu của họ được bảo toàn. Vai trò của họ hiển thị là `disabled:<original-role>`.

### Bộ lọc `externalId` bỏ sót người dùng đăng nhập bằng OIDC hoặc SAML {#recover-scim-ids-in-oidc-or-saml-users}

Trước khi `externalId` của SCIM có cột riêng (`users.scim_external_id`), một thao tác `PUT` hoặc `PATCH` của SCIM trên một người dùng đã được liên kết qua đăng nhập OIDC hoặc SAML sẽ ghi id SCIM vào danh tính đăng nhập của người dùng đó. Bản di trú nâng cấp không thể phân biệt giá trị đó với một subject OIDC thật hoặc NameID SAML, nên nó để yên những người dùng đó. Với họ, `filter=externalId eq "..."` không trả về gì cho đến khi IdP gửi một cập nhật khác mang `externalId`.

Nếu bạn không muốn chờ IdP, nhật ký kiểm toán có thể xác nhận id. SCIM ghi một hàng `SCIM_USER_PROVISIONED` với `externalId` mà nó đã tạo cho mỗi người dùng. Khi bạn đã ở bản phát hành có cột `scim_external_id`, hãy mở `psql` kết nối đến cơ sở dữ liệu SnapOtter ([hướng dẫn khôi phục tài khoản](./account-recovery.md#older-images-and-fallbacks) chỉ cách cho cả hai thiết lập) và xem trước những người dùng có danh tính đăng nhập vẫn bằng id đó:

```sql
SELECT u.id, u.username, u.auth_provider, u.external_id AS scim_id
FROM users u
WHERE u.auth_provider IN ('oidc', 'saml')
  AND u.scim_external_id IS NULL
  AND btrim(u.external_id) <> ''
  AND EXISTS (
    SELECT 1 FROM audit_log a
    WHERE a.action = 'SCIM_USER_PROVISIONED'
      AND a.details->>'userId' = u.id
      AND a.details->>'externalId' = u.external_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM users o
    WHERE o.id <> u.id
      AND (o.scim_external_id = u.external_id
        OR (o.auth_provider IN ('oidc', 'saml') AND o.external_id = u.external_id))
  );
```

Nếu danh sách có vẻ đúng, hãy sao chép id vào cột SCIM. Chạy nó bên trong `BEGIN;` và kiểm tra các hàng được trả về trước khi `COMMIT;`:

```sql
UPDATE users u
SET scim_external_id = u.external_id, updated_at = now()
WHERE u.auth_provider IN ('oidc', 'saml')
  AND u.scim_external_id IS NULL
  AND btrim(u.external_id) <> ''
  AND EXISTS (
    SELECT 1 FROM audit_log a
    WHERE a.action = 'SCIM_USER_PROVISIONED'
      AND a.details->>'userId' = u.id
      AND a.details->>'externalId' = u.external_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM users o
    WHERE o.id <> u.id
      AND (o.scim_external_id = u.external_id
        OR (o.auth_provider IN ('oidc', 'saml') AND o.external_id = u.external_id))
  )
RETURNING u.id, u.username, u.scim_external_id;
```

Lần chạy thứ hai sẽ không khớp gì. Bản cập nhật giữ nguyên `external_id`, vì một số IdP (trong đó có Okta) gửi cùng một id cho cả `sub` của OIDC và `externalId` của SCIM, và với họ thì việc xóa nó sẽ phá vỡ đăng nhập OIDC. Một người dùng có `external_id` thực sự là id SCIM lạc đã không khớp subject. Khi bật `OIDC_AUTO_LINK_USERS` (hoặc `SAML_AUTO_LINK_USERS`), lần đăng nhập tiếp theo của họ với email đã xác minh sẽ liên kết lại họ theo cách nào đi nữa.

Một số người dùng vẫn nằm ngoài tầm với và lấy lại id từ cập nhật tiếp theo của IdP:

- những người dùng mà liên kết đăng nhập của họ đã thay thế id SCIM và không có lần ghi SCIM nào sau đó, vì `external_id` của họ không còn khớp với hàng kiểm toán
- những người dùng mà thời hạn lưu giữ nhật ký kiểm toán đã xóa mất hàng cung cấp của họ
- những người dùng mà IdP đã thay đổi `externalId` sau khi tạo họ (các hàng cập nhật ghi lại trường nào đã thay đổi, không ghi giá trị)
- hai người dùng cùng giữ một id, mà truy vấn bỏ qua để chỉ mục duy nhất không làm hỏng nó; bản xem trước không có mệnh đề cuối sẽ liệt kê họ, và việc ai sở hữu id là quyết định của bạn
