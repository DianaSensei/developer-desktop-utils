import { defineMessages } from '@/lib/i18n';

export default defineMessages({
  vaultTitle: { vi: 'Không mở được kho bí mật', en: 'The secret vault could not be opened' },
  vaultBody: {
    vi: 'Mã 2FA, token và mật khẩu đã lưu chưa dùng được lúc này. Dữ liệu vẫn còn nguyên trên máy, các tool khác vẫn chạy bình thường.',
    en: 'Saved 2FA codes, tokens and passwords cannot be used right now. The data is still on this machine, and every other tool works as usual.',
  },
  vaultHint: {
    vi: 'Nếu hệ điều hành vừa hỏi quyền keychain, hãy bấm Thử lại rồi cho phép. Chỉ tạo kho mới khi bạn chắc không cần dữ liệu cũ.',
    en: 'If the system just asked for keychain access, press Try again and allow it. Create a new vault only when you no longer need the old data.',
  },
  later: { vi: 'Để sau', en: 'Later' },
  retry: { vi: 'Thử lại', en: 'Try again' },
  newVault: { vi: 'Tạo kho mới…', en: 'Create a new vault…' },
  resetTitle: { vi: 'Xoá kho bí mật cũ?', en: 'Delete the old vault?' },
  resetBody: {
    vi: 'Mọi mã 2FA, token và mật khẩu đã lưu trong DevTool sẽ bị xoá vĩnh viễn, rồi app tải lại với kho trống. Không hoàn tác được.',
    en: 'Every 2FA code, token and password saved in DevTool is deleted for good, then the app reloads with an empty vault. This cannot be undone.',
  },
  resetConfirm: { vi: 'Xoá và tạo kho mới', en: 'Delete and create new' },
  settingsTitle: { vi: 'File dữ liệu của app bị hỏng', en: 'The app’s data file was damaged' },
  settingsBackup: {
    vi: 'DevTool đã dùng bản sao từ lần mở app trước. Những thay đổi sau lần đó có thể không còn. File hỏng được giữ lại tên app-settings.damaged.json trong thư mục dữ liệu của app.',
    en: 'DevTool went back to the copy from the previous launch, so changes made since then may be missing. The damaged file was kept as app-settings.damaged.json in the app’s data folder.',
  },
  settingsLost: {
    vi: 'Không có bản sao nào để khôi phục nên app bắt đầu với dữ liệu trống. File hỏng được giữ lại tên app-settings.damaged.json trong thư mục dữ liệu của app.',
    en: 'There was no copy to go back to, so the app started empty. The damaged file was kept as app-settings.damaged.json in the app’s data folder.',
  },
  ok: { vi: 'Đã hiểu', en: 'OK' },
});
