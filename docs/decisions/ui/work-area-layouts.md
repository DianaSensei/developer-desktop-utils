# Chia khung làm việc

## Vấn đề

Split view cũ chỉ có hai cột cho cả app: cửa sổ hẹp thì mỗi cột còn một dải, không xem được
ba tool cùng lúc, đổi workspace là mất, mở lại app thì mất khung bên trái. Trong từng tool,
hai khung nhập và kết quả chỉ tự xếp theo bề rộng, người dùng không đổi được.

## Đã chọn

- **Bảy cách chia cố định** (một khung, hai cột, hai hàng, chính + hai phụ, ba cột, ba hàng,
  bốn ô), không phải cây chia tự do: chọn một lần bấm, dễ nhớ, và tính được cách chia nào vừa
  cửa sổ. Mỗi cách là danh sách cột, mỗi cột có N hàng (`LAYOUT_SHAPE`).
- **Lưu theo workspace** (`devtool-pane-layouts`). Kích thước lưu riêng cho từng cách chia.
- **Cái người dùng chọn không bao giờ bị cửa sổ sửa.** `fitLayout` chọn cách vẽ cho khoảng
  trống hiện có (khung tối thiểu 340 × 200px), chỉ để vẽ. Cửa sổ rộng lại thì mọi thứ về như cũ.
  `SplitPane` theo cùng nguyên tắc: chỉ kẹp kích thước lúc vẽ.
- **URL vẫn thuộc về khung đang dùng.** `reconcile` suy ra các khung từ URL và các tab đang mở,
  nên mọi đường mở tool (sidebar, ⌘K, deep link) đều chạy mà không cần biết có chia khung.
- **Khung trống** gợi ý tool thay vì bắt mở đủ tab trước. Tool mở tiếp theo sẽ vào khung trống.
- **Settings không phải một khung**: nó phủ lên và trả lại các khung khi rời đi.

## File

- `src/lib/paneLayout.ts`: luật thuần, định dạng lưu, đọc bản cũ (+ `paneLayout.test.ts`)
- `src/contexts/SplitViewContext.tsx`: nối router, lưu, phím tắt, kéo tab
- `src/components/ToolHost.tsx`: đặt các khung · `PaneChrome.tsx`: thanh khung, vạch chia, khung trống
- `src/components/LayoutMenu.tsx`: nút trên header
- `src/components/ui/split-pane.tsx` + `src/hooks/useSplitLayout.ts`: hai khung bên trong một tool
