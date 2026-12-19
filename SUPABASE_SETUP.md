# Cấu hình quản lý User cho VBI NEW PRO

## Kiến trúc đã thêm
- Supabase Auth: xác thực email/mật khẩu.
- `vbi_profiles`: vai trò admin/user và trạng thái hoạt động.
- `vbi_device_sessions`: một phiên thiết bị đang hoạt động cho mỗi User.
- `vbi_login_history`: lịch sử đăng nhập, đăng xuất, khóa tài khoản và từ chối thiết bị thứ hai.
- Supabase Edge Function `vbi-user-admin`: tạo User, khóa/mở khóa, thu hồi phiên, xem lịch sử.
- Frontend chặn khởi tạo app cho đến khi xác thực thành công.

## Bước 1 — Tạo Supabase project
Tạo project tại https://supabase.com/ và mở SQL Editor. Chạy toàn bộ nội dung file `supabase/schema.sql`.

## Bước 2 — Tắt tự đăng ký công khai
Trong Authentication → Settings (hoặc Sign In / Providers tùy giao diện), tắt tùy chọn cho phép người dùng tự đăng ký (Allow new users to sign up). User chỉ được tạo qua Edge Function quản trị.

## Bước 3 — Tạo Admin đầu tiên
1. Vào Authentication → Users → Add user.
2. Tạo user bằng email Admin và mật khẩu mạnh.
3. Chạy SQL (thay email bằng email thực tế):

```sql
update public.vbi_profiles
set role = 'admin'
where email = 'admin@example.com';
```

## Bước 4 — Cấu hình website
Trong Project Settings → API, lấy Project URL và anon/public key.
Điền vào `assets/js/supabase-config.js`:
- `url`: Project URL.
- `anonKey`: anon/public key.

Không bao giờ đưa `service_role` key vào website hoặc GitHub.

## Bước 5 — Deploy Edge Function
Deploy function có tên `vbi-user-admin` từ thư mục `supabase/functions/vbi-user-admin`.
Có thể dùng Supabase CLI:

```bash
supabase functions deploy vbi-user-admin
```

Function dùng các biến môi trường chuẩn của Supabase: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. Chỉ service chạy phía máy chủ được phép đọc service role key.

## Bước 6 — Kiểm tra
- Đăng nhập Admin: thấy nút “Quản lý User”.
- Tạo User bằng email và mật khẩu tối thiểu 8 ký tự.
- User đăng nhập ở thiết bị A: được phép.
- Đăng nhập cùng User ở thiết bị B khi A còn hoạt động: bị từ chối.
- Đăng xuất A: B có thể đăng nhập.
- Admin khóa User: phiên bị thu hồi; heartbeat sẽ buộc User đăng xuất trong tối đa khoảng 30 giây.
- Lịch sử hiển thị đăng nhập thành công, đăng xuất, thiết bị thứ hai bị từ chối.

## Lưu ý về giới hạn bảo mật hiện tại
GitHub Pages là hosting tĩnh. Ngân hàng câu hỏi hiện nằm trong các file JSON của repository, nên các file đó vẫn có thể được đọc trực tiếp nếu repository/public assets công khai. Đăng nhập kiểm soát giao diện, không biến JSON công khai thành dữ liệu bí mật. Nếu cần ngăn người chưa đăng nhập tải ngân hàng câu hỏi, cần chuyển dữ liệu câu hỏi sang bảng/API Supabase có RLS hoặc dùng backend riêng trước khi phát hành chính thức.

## Giới hạn một thiết bị
Phiên thiết bị được kiểm tra phía máy chủ qua RPC và heartbeat 30 giây. Khi ứng dụng bị đóng đột ngột hoặc mất mạng, phiên cũ được xem là hết hạn sau 90 giây không heartbeat. Admin có thể thu hồi phiên ngay trong bảng quản trị.
