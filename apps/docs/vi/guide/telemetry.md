---
description: "SnapOtter thu thập những dữ liệu sử dụng ẩn danh nào, khi nào chúng được gửi, lựa chọn thiết lập lần đầu trên máy tính hoạt động ra sao và cách quản trị viên tắt phân tích sản phẩm trên toàn bộ phiên bản."
i18n_source_hash: 0a99bee4b394
i18n_provenance: human
i18n_output_hash: 8105ba82006c
i18n_hash_version: 2
---

# SnapOtter thu thập những gì {#what-snapotter-collects}

Anonymous Product Analytics được bật theo mặc định trên mọi phiên bản. Bản cài máy chủ không có lời nhắc ở lần chạy đầu tiên: quản trị viên có thể tắt nó cho toàn bộ phiên bản tại Settings > System > Privacy, và việc đó dừng mọi lưu lượng phân tích và báo cáo sự cố tới PostHog và Sentry. Ứng dụng máy tính hỏi trong lúc thiết lập lần đầu bằng một ô đã được tích sẵn **Chia sẻ báo cáo sử dụng và sự cố ẩn danh**. Hãy để nguyên hoặc bỏ tích trước khi bắt đầu thiết lập; bỏ tích sẽ khởi động môi trường chạy với `SNAPOTTER_ANALYTICS_DEFAULT=off`, vì vậy phân tích bắt đầu ở trạng thái tắt và không có gì được gửi tới PostHog hay Sentry cho đến khi bạn bật lại trong Cài đặt.

Khi phân tích được bật, SnapOtter gửi cho PostHog biết công cụ và pipeline nào được chạy, mất bao lâu, có thành công hay không, mã lỗi và số lượng tệp, cùng với ID ẩn danh của phiên bản, phiên bản phần mềm, kiến trúc CPU, hệ điều hành, loại cài đặt và việc có GPU hay không. Báo cáo sự cố được gửi đến Sentry sau khi đã loại bỏ tên tệp, đường dẫn, email và các giá trị trong dấu ngoặc kép. SnapOtter không bao giờ gửi tệp của bạn, tên hay đường dẫn của chúng, nội dung của chúng, kết quả OCR hoặc văn bản đã trích xuất, siêu dữ liệu ảnh, hay danh tính tài khoản của bạn. PostHog và Sentry là hai nơi duy nhất nhận dữ liệu phân tích và báo cáo sự cố, và khi phân tích tắt thì máy chủ không gửi gì đến cả hai. Các yêu cầu nằm ngoài phân tích được tách riêng: kiểm tra cập nhật của ứng dụng máy tính mô tả bên dưới, môi trường chạy và bản cập nhật bạn chọn tải xuống, mô hình và gói AI tùy chọn tải từ Hugging Face, và các trang web công khai của SnapOtter được nêu trong danh sách sự kiện.

## Các sự kiện chúng tôi gửi (khi được bật) {#events-we-send-when-enabled}

- instance_started: một lần mỗi lần khởi động, phiên bản ứng dụng, kiến trúc CPU, hệ điều hành, chế độ triển khai (`embedded`, `external`, `native` hoặc `desktop`) và việc có GPU hay không. Trên máy tính, gói này còn gửi thông tin máy chủ do vỏ ứng dụng báo cáo: hệ điều hành máy chủ (`host_os`), định dạng cài đặt (`install_format`: `exe-nsis`, `dmg`, `appimage` hoặc `deb`), backend môi trường chạy (`runtime_backend`: `wsl2`, `vz-vfkit` hoặc `bwrap`), RAM theo GB nguyên (`host_ram_gb`) và số CPU (`host_cpus`), cùng dung lượng đĩa trống (`host_free_disk_gb`) dưới dạng cận dưới của một khoảng (0, 10, 25, 50, 100, 250, 500, 1000 hoặc 2000 GB).
- auth_login và auth_login_failed: đăng nhập bằng mật khẩu hoặc OIDC thành công hay thất bại, kèm lý do thất bại cố định khi sai mật khẩu (không bao giờ gửi tên đăng nhập hoặc email).
- tool_used: id công cụ, trạng thái, thời lượng, danh mục, có phải là công cụ AI hay không, mã lỗi khi thất bại, và tên bước đối với công cụ báo cáo riêng một giai đoạn (bước phân tích của Passport Photo).
- pipeline_executed: số bước, id công cụ, cờ batch, số lượng tệp, thời lượng, trạng thái.
- ai_bundle_action: id gói, hành động (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment`, `imported`), thời lượng và, khi cài đặt thất bại, một loại lỗi từ danh sách cố định (`oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout`, `other`). Đầu ra của trình cài đặt, đường dẫn và thông báo lỗi không bao giờ được gửi.
- feedback_submitted và onboarding_survey_submitted: phản hồi đã gửi và câu trả lời khảo sát thiết lập lần đầu, kèm nguồn, id khảo sát và biến thể lời mời. Tên liên hệ, email và công ty chỉ được gửi nếu bạn tích vào ô cho phép liên hệ.
- Sử dụng frontend: những trang công cụ nào được mở (`tool_opened`), tệp được thêm (`file_added`, chỉ số lượng), công cụ được khởi động (`tool_started`), lượt tải xuống (`result_downloaded`), lượt lưu (`result_saved`), tìm kiếm (`search`, chỉ số lượng kết quả), batch được xử lý (`batch_processed`), lời mời và yêu cầu gói AI (`ai_bundle_prompted`, `ai_bundle_requested`), sự cố React được biên lỗi bắt (`tool_client_error`), mở trình chỉnh sửa, dùng công cụ trình chỉnh sửa, trạng thái và lý do thất bại khi xuất từ trình chỉnh sửa (`editor_opened`, `editor_tool_used`, `editor_exported`), mở pipeline, thêm bước, lưu và chọn mẫu (`pipeline_opened`, `pipeline_step_added`, `pipeline_saved`, `pipeline_template_selected`), nhấp vào tác vụ bắt đầu (`starter_job_clicked`) và gợi ý công cụ, thả tệp (`home_file_dropped`) và gợi ý công cụ (`home_tool_suggestion_clicked`) ở trang chủ, hiển thị và chấp nhận lời mời tự động hóa, và nhấp vào nhà tài trợ.
- Lời mời phản hồi: khi lời mời được hiển thị hoặc đóng (`feedback_prompt_shown`, `feedback_prompt_dismissed`), kèm nguồn, id khảo sát, biến thể và kiểu đóng (`close`, `dont_ask_again` hoặc `snooze`).
- Lần chạy suy giảm: `tool_run_degraded` khi phản hồi đồng bộ của một lần chạy thất bại sau khi tải lên hoàn tất và trình duyệt chuyển sang truyền phát bất đồng bộ, kèm id công cụ, cờ batch, nguyên nhân (`socket`, `timeout` hoặc `http-<status>` như `http-502`) và việc tiến độ đã hiển thị trước đó hay chưa.
- Lượt xem trang: `$pageview`, `$pageleave` và `$web_vitals` khi đổi tuyến. Chuỗi truy vấn, mảnh neo, tham số chiến dịch và id nhấp quảng cáo được loại bỏ trước khi gửi.
- Trang web công khai của SnapOtter: snapotter.com, docs.snapotter.com và demo.snapotter.com là các trang tiếp thị và tài liệu của riêng chúng tôi, tách khỏi phiên bản của bạn. Các trang giới thiệu và tài liệu dùng PostHog cho lượt xem trang, lượt nhấp, phát lại phiên có che dữ liệu nhập, bản đồ nhiệt, nhấp chết và chỉ số web, với cookie bên thứ nhất và không có biểu ngữ đồng ý; cả ba cũng dùng Cloudflare Web Analytics không cookie. Trang giới thiệu ghi `landing_cta_clicked` với nút nào được nhấp, vị trí của nút, liên kết và ngôn ngữ trang.
- Báo cáo sự cố: loại lỗi, thông báo lỗi đã được lược bỏ thông tin nhạy cảm (bỏ tên tệp, đường dẫn, email và các giá trị trong dấu ngoặc kép), một stack nguồn với tên cơ sở của tệp, và với các công cụ AI là một traceback Python chỉ chứa tên cơ sở của tệp.

## Những gì chúng tôi không bao giờ thu thập {#what-we-never-collect}

- Tên tệp hoặc đường dẫn
- Nội dung tệp
- Văn bản kết quả OCR
- Siêu dữ liệu ảnh (EXIF)
- Văn bản trích xuất từ tài liệu
- Danh tính tài khoản của bạn

PostHog thấy địa chỉ IP mà mỗi yêu cầu đến từ đó, như bất kỳ máy chủ nào. Phân tích trên trình duyệt đi qua proxy `/ingest` của chính phiên bản bạn, nên PostHog thấy địa chỉ của phiên bản chứ không phải của người dùng cuối; sự kiện máy chủ gửi một giá trị giữ chỗ thay cho nó. Dự án PostHog của chúng tôi loại bỏ địa chỉ nhìn thấy thay vì lưu trữ.

## Thông báo cập nhật {#update-notices}

Khi phân tích đang bật, máy chủ hỏi PostHog vài giờ một lần xem bản phát hành SnapOtter nào là mới nhất, dùng ID ẩn danh của phiên bản và phiên bản phần mềm của nó. Khi có bản phát hành mới hơn, quản trị viên thấy một thông báo kèm liên kết đến ghi chú phát hành. Nếu bạn bỏ qua, thông báo sẽ ẩn cho đến bản phát hành kế tiếp. Không có gì được cài đặt hay tải xuống thay bạn, và khi phân tích tắt thì máy chủ không bao giờ hỏi.

Ứng dụng máy tính hoạt động khác. Nó không bao giờ hỏi PostHog. Thay vào đó, một phút sau khi khởi động và sau đó mỗi ngày một lần, nó kiểm tra `dl.snapotter.com` xem có phiên bản mới hơn không, bằng một yêu cầu thường không mang định danh nào. Việc kiểm tra này có công tắc riêng, **Check for Updates Automatically** trong menu SnapOtter, được bật theo mặc định và tách biệt với công tắc phân tích. Tắt nó đi thì SnapOtter chỉ kiểm tra khi bạn chọn **Check for Updates…**. Không có gì được tải xuống hay cài đặt cho đến khi bạn đồng ý.

## Tắt tính năng này {#turning-it-off}

Quản trị viên: Settings > System > Privacy, tắt "Anonymous Product Analytics". Việc gửi dừng ngay lập tức, trên toàn bộ phiên bản, và không còn gì được gửi tới PostHog hay Sentry. Trong ứng dụng máy tính, bỏ tích ô **Chia sẻ báo cáo sử dụng và sự cố ẩn danh** trong lúc thiết lập lần đầu có tác dụng tương tự trước khi môi trường chạy khởi động. Để tạo một image không bao giờ gửi dữ liệu, hãy đặt build arg `SNAPOTTER_ANALYTICS=off`. `SNAPOTTER_TELEMETRY=off` trong môi trường của máy chủ có tác dụng tương tự khi chạy mà không cần build lại. Tắt phân tích không dừng kiểm tra cập nhật của ứng dụng máy tính nêu trên hay các lượt tải xuống bạn tự bắt đầu, như bản cập nhật và mô hình hoặc gói AI tùy chọn từ Hugging Face.

Để một phiên bản mới khởi động với analytics đã tắt sẵn, hãy thêm `SNAPOTTER_ANALYTICS_DEFAULT=off` vào môi trường của máy chủ trước lần khởi động đầu tiên. Với Docker Compose, hãy đặt nó trong `environment:` của dịch vụ ứng dụng, vì chỉ đặt trong `.env` thì giá trị không đến được container.
