/**
 * What people type in Vietnamese to find a tool. Tool names and keywords are
 * English in every language, so without these "mã hoá" or "so sánh" finds
 * nothing. Marks are optional when searching (lib/toolSearch.ts), so write
 * each phrase once, with its marks.
 */
export const TOOL_ALIASES: Record<string, string[]> = {
  '2fa': ['mã xác thực', 'xác thực hai lớp', 'xác thực hai bước', 'mật khẩu dùng một lần'],
  'api-client': ['gọi api', 'gửi request', 'yêu cầu http', 'kiểm thử api', 'thử api'],
  base64: ['mã hoá', 'giải mã', 'băm', 'mật khẩu', 'chữ ký', 'khoá', 'chứng chỉ', 'kiểm tra tệp', 'ảnh sang base64'],
  'claude-manager': ['phiên claude', 'chi phí', 'mức dùng', 'tài khoản claude'],
  'color-picker': ['màu sắc', 'chọn màu', 'bảng màu', 'mã màu', 'đổi màu'],
  'cron-generator': ['lịch chạy', 'đặt lịch', 'lập lịch', 'hẹn giờ', 'chạy định kỳ'],
  'data-converter': ['chuyển đổi dữ liệu', 'đổi định dạng', 'chuyển định dạng', 'json sang yaml'],
  deduplicate: ['xoá trùng', 'loại trùng', 'lọc trùng', 'bỏ trùng lặp', 'dòng trùng'],
  diff: ['so sánh', 'khác nhau', 'đối chiếu', 'khác biệt'],
  generator: ['tạo dữ liệu', 'dữ liệu mẫu', 'dữ liệu giả', 'ngẫu nhiên', 'tạo uuid', 'sinh dữ liệu', 'số ngẫu nhiên'],
  json: ['định dạng json', 'làm đẹp json', 'xem json', 'kiểm tra json', 'nén json'],
  'lucky-wheel': ['vòng quay', 'may mắn', 'quay số', 'bốc thăm', 'chọn ngẫu nhiên'],
  markdown: ['xem trước', 'soạn tài liệu'],
  'mock-server': ['giả lập api', 'máy chủ giả', 'giả lập máy chủ', 'server giả'],
  network: ['mạng', 'tra cứu tên miền', 'tên miền', 'địa chỉ ip', 'cổng đang mở', 'cổng mạng', 'tiến trình'],
  qrcode: ['mã qr', 'tạo mã qr', 'quét mã', 'đọc mã qr', 'mã vạch'],
  regex: ['biểu thức chính quy', 'thử regex', 'khớp mẫu', 'tìm và thay thế'],
  'sql-formatter': ['định dạng sql', 'câu truy vấn', 'làm đẹp sql', 'câu lệnh sql'],
  'task-tracker': ['chấm công', 'theo dõi thời gian', 'công việc', 'việc cần làm', 'nhắc việc', 'lịch họp', 'ghi chú họp', 'bấm giờ', 'dự án'],
  'text-counter': ['đếm ký tự', 'đếm chữ', 'đếm từ', 'đếm dòng', 'số từ'],
  'text-editor': ['soạn thảo', 'trình soạn thảo', 'mở tệp', 'mở file', 'mở thư mục', 'sửa file', 'viết code'],
  'text-transform': ['đổi chữ', 'viết hoa', 'viết thường', 'chữ hoa', 'chữ thường', 'nối dòng', 'tách dòng', 'số điện thoại', 'xử lý văn bản'],
  'unix-time': ['ngày giờ', 'thời gian', 'đổi giờ', 'múi giờ', 'dấu thời gian', 'đổi thời gian', 'khoảng cách ngày'],
  settings: ['cài đặt', 'thiết lập', 'tuỳ chỉnh', 'cấu hình'],
};

/** Settings sections by what people look for in them, in both languages.
 *  Their names are matched too, so they are not repeated here. */
export const SETTINGS_SECTION_ALIASES: Record<string, string[]> = {
  appearance: ['theme', 'dark mode', 'light mode', 'language', 'font size', 'accent color', 'chế độ tối', 'chế độ sáng', 'ngôn ngữ', 'cỡ chữ', 'màu nhấn', 'đổi ngôn ngữ', 'tiếng việt', 'tiếng anh'],
  tools: ['enable tool', 'disable tool', 'reorder tools', 'hidden tools', 'bật tool', 'tắt tool', 'ẩn tool', 'sắp xếp tool'],
  shortcuts: ['hotkeys', 'keybindings', 'phím nóng', 'tổ hợp phím'],
  backup: ['export settings', 'import settings', 'restore data', 'xuất cài đặt', 'nhập cài đặt', 'chuyển máy'],
  extensions: ['plugins', 'marketplace', 'install plugin', 'update plugins', 'cài tiện ích', 'cài plugin', 'cập nhật tiện ích', 'cập nhật plugin', 'chợ tiện ích'],
  mcp: ['ai client', 'claude code', 'cursor', 'codex', 'kết nối ai'],
  permissions: ['privacy', 'quyền truy cập'],
  about: ['version', 'check for updates', 'changelog', 'phiên bản', 'cập nhật ứng dụng', 'kiểm tra cập nhật', 'nhật ký thay đổi'],
  config: ['advanced', 'limits', 'nâng cao', 'giới hạn'],
};

/**
 * Tools that are not part of the app but can be installed. A search for one
 * of them otherwise ends in "nothing found". Only words that point at the
 * job; what the marketplace offers today is read there.
 */
export const EXTENSION_WORDS = [
  'redis', 'kafka', 'rabbitmq', 'docker', 'podman', 'containers', 'message queue', 'message broker', 'topic', 'consumer',
  'cache', 'database', 'hàng đợi', 'bộ nhớ đệm', 'cơ sở dữ liệu',
];
