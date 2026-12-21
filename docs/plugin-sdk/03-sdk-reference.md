# SDK Reference — `sdk.*`

Component của plugin nhận `sdk: PluginSdk` qua `usePluginSdkFor(pluginId)`
hoặc `usePluginSdk()` (nếu render trong `<PluginProvider>`). Đây là TOÀN BỘ
bề mặt plugin được phép chạm ra ngoài chính nó — không import gì khác từ
`@tauri-apps/*` hay `@/lib/*` nội bộ của app.

```tsx
import { usePluginSdkFor } from '@/platform';

export function MyToolView() {
  const sdk = usePluginSdkFor('my-tool');
  // sdk.storage, sdk.secrets, sdk.clipboard, sdk.files, sdk.http,
  // sdk.native, sdk.service, sdk.openExternal, sdk.notify, sdk.updates, sdk.env, sdk.log
}
```

Mọi lời gọi dưới đây, nếu manifest chưa khai quyền tương ứng, ném lỗi ngay
(`PluginPermissionError`/`PluginHostError`/`PluginCommandError`) — bắt các
lỗi này trong development bằng cách xem console, không phải bằng try/catch
phòng thủ trong code (đây là lỗi cấu hình manifest, không phải lỗi runtime
cần xử lý mượt).

## `sdk.id`, `sdk.sdkVersion`, `sdk.permissions`

Chỉ đọc. `id` là id plugin (khớp `manifest.id`), `permissions` là danh sách
quyền đã khai — hữu ích nếu component muốn tự ẩn UI của một tính năng chưa
có quyền thay vì để nó ném lỗi khi bấm.

## `sdk.env`

```ts
sdk.env.isTauri  // đang chạy trong Tauri hay trình duyệt thường (dev/test)
sdk.env.isMac
sdk.env.modKey   // '⌘' hoặc 'Ctrl' — dùng để hiển thị phím tắt
```

Không cần quyền — không tiết lộ gì hơn `navigator.userAgent`.

## `sdk.storage` — quyền `storage`

Đồng bộ, giá trị dạng chuỗi, namespace tự động theo `devtool:<pluginId>:<key>`.

```ts
sdk.storage.get('selectedId')          // string | null
sdk.storage.set('selectedId', 'abc')
sdk.storage.remove('selectedId')
sdk.storage.key('selectedId')          // khoá đầy đủ đã gắn namespace
```

**Không dùng trực tiếp trong component React** — dùng
`usePluginState` thay thế (xem bên dưới), nó bọc `sdk.storage` thành một
`useState` có ghi nhớ, đúng convention toàn bộ app dùng.

### `usePluginState(sdk, key, initial, options?)`

```tsx
import { usePluginState } from '@/platform';

const [selectedId, setSelectedId] = usePluginState(sdk, 'selectedId', '');
```

Hành vi y hệt `usePersistentState` nội bộ (đọc đồng bộ lúc dựng, ghi có
debounce, xả khi cửa sổ ẩn/đóng) — chỉ khác ở việc khoá được gắn namespace
theo plugin và quyền `storage` được kiểm.

`options.legacyKey`: nếu tool của bạn từng lưu ở một khoá KHÁC trước khi
chuyển sang SDK (ví dụ đang port từ code cũ), truyền khoá cũ vào đây — di
trú chạy đúng một lần lúc dựng, chỉ khi khoá mới còn trống. **Bắt buộc**
mỗi khi đổi vị trí lưu trữ để không âm thầm vứt dữ liệu người dùng — xem
`docs/decisions/architecture/platform-plugin-architecture.md` mục "Di trú dữ liệu người
dùng" cho ba khuôn mẫu di trú đầy đủ.

## `sdk.secrets` — quyền `secrets`

Bất đồng bộ, tách hẳn khỏi `sdk.storage` — kho riêng, mã hoá (AES-256-GCM,
khoá trong keychain OS trên Tauri thật; bộ nhớ trong trang trên bản web, mất khi tải lại).
Dùng cho token, mật khẩu, seed TOTP — bất cứ thứ gì không nên nằm chung mặt
phẳng khoá với cấu hình thường.

```ts
await sdk.secrets.get('apiToken')       // string | null
await sdk.secrets.set('apiToken', 'xxx')
await sdk.secrets.delete('apiToken')
await sdk.secrets.keys()                // string[]
```

Hoặc dùng hook `useSecretState(sdk, key)` nếu cần binding React.

## `sdk.clipboard` — quyền `clipboard:read` / `clipboard:write`

```ts
await sdk.clipboard.readText()          // string | null
await sdk.clipboard.writeText('...')
await sdk.clipboard.readImage()         // data URL PNG | null
await sdk.clipboard.writeImage(blobOrDataUrl)
```

## `sdk.files` — quyền `files:read` / `files:write`

```ts
const paths = await sdk.files.pickOpen({ multiple: true, filters: [{ name: 'JSON', extensions: ['json'] }] });
const folders = await sdk.files.pickOpen({ directory: true });   // chọn thư mục thay vì file
const path = await sdk.files.pickSave({ defaultPath: 'export.json' });
const text = await sdk.files.readText(path);
await sdk.files.writeText(path, contents, { append: true });
const bytes = await sdk.files.readBytes(path);
await sdk.files.writeBytes(path, data);
```

Kéo-thả file cấp cửa sổ (Tauri chặn trước webview, `ondrop` HTML không bao
giờ nhận được) — gác sau `files:read`:

```ts
const unlisten = await sdk.native.onFileDrop((event) => {
  // event.type: 'enter' | 'over' | 'drop' | 'leave'
  // event.paths chỉ có ở pha 'drop'
});
// PHẢI gọi unlisten() lúc unmount
```

## `sdk.http.fetch` — quyền `http` (kèm `hosts`)

```ts
const res = await sdk.http.fetch('https://api.example.com/data', {
  method: 'POST',
  maxRedirections: 0,       // riêng của Tauri, fetch trình duyệt không có
  danger: { acceptInvalidCerts: true },  // cho endpoint tự ký, dùng cẩn thận
});
```

`fetch` tương thích chuẩn Web API, tự động đi qua `tauri-plugin-http` khi
chạy trong app thật (bỏ qua CORS/cookie sandbox của webview — đó là lý do
nó tồn tại), rơi về `fetch` trình duyệt trên bản web/test. Host của `input`
phải khớp `manifest.hosts` (`hostAllowed()`), không thì ném `PluginHostError`
— kiểm TRƯỚC khi request thật sự bay đi.

## `sdk.native` — quyền `native` (kèm `commands`)

Dành cho lệnh Rust biên dịch sẵn vào app chính (không phải Tier B sidecar
— xem `sdk.service` cho việc đó).

```ts
const result = await sdk.native.invoke<MyType>('my_command', { arg: 1 });

const unlisten = await sdk.native.listen<MyPayload>('my-event', (payload) => {
  // xử lý sự kiện Rust phát ra
});
// PHẢI gọi unlisten() lúc unmount

const channel = await sdk.native.channel<MyChunk>((chunk) => {
  // nhận dữ liệu streaming từ một lệnh Rust dùng Channel<T>
}, 'my-stream-label');
// truyền `channel` làm tham số cho invoke tới lệnh Rust nhận Channel
```

**Dữ liệu lớn — body nhị phân.** Tham số thứ hai có thể là `Uint8Array` /
`ArrayBuffer` thay cho object, kèm `options.headers` cho phần metadata; lệnh
Rust nhận nó qua `tauri::ipc::Request` (`request.body()` là
`InvokeBody::Raw`, `request.headers()`). Chiều ngược lại, lệnh trả về
`tauri::ipc::Response` thì `invoke` resolve ra `ArrayBuffer`. Dùng cho mọi thứ
cỡ MB trở lên (Text Editor đọc/ghi file tới 200 MB như vậy) — JSON hoá một
chuỗi vài trăm MB qua cầu IPC vừa chậm vừa tốn bộ nhớ gấp nhiều lần. Header
chỉ được chứa ASCII: mã hoá giá trị bằng `encodeURIComponent`.

```ts
await sdk.native.invoke('my_save', new TextEncoder().encode(text), {
  headers: { 'x-path': encodeURIComponent(path) },
});
const buf = await sdk.native.invoke<ArrayBuffer>('my_read', { path });
```

`invoke` khớp CẢ hai điều kiện trước khi cho qua: có quyền `native` VÀ tên
lệnh khớp một mục (hoặc tiền tố một mục) trong `commands`. `channel()`/
`listen()` chỉ kiểm quyền `native` — không có tên lệnh cụ thể để đối chiếu
allowlist ở bước mở kênh (allowlist áp dụng ở chính lời `invoke` sẽ dùng
kênh đó).

**Lưu ý**: nếu plugin của bạn KHÔNG cần lệnh Rust biên dịch sẵn (chỉ cần
sidecar riêng), đừng khai quyền `native` — dùng `sdk.service` thay thế.
Ngoại lệ hợp lệ duy nhất cho `native` ở một plugin có `service`: cầu nối
MCP dùng chung (`mcp_respond`) — xem cách `redis-client`/`container-manager`/
`rabbit-client` giữ cả hai quyền.

## `sdk.service` — quyền `service` (kèm `service` descriptor)

Gọi sidecar Tier B của chính plugin. Xem
[04-tier-b-sidecars.md](./04-tier-b-sidecars.md) cho toàn bộ thiết kế phía
Rust; ở đây là nửa client.

```ts
// Một-lần
const configs = await sdk.service.call<Config[]>('list-configs');
const saved = await sdk.service.call<Config>('save-config', { config });

// Stream (nhiều sự kiện cho một lời gọi — Pub/Sub, tail log, ...)
const subscription = await sdk.service.stream<MyEvent>(
  'watch-changes',
  (event) => { /* xử lý mỗi sự kiện */ },
  { filter: 'abc' },
);
// ...
await subscription.stop();
```

`method` phải nằm trong `manifest.service.methods`, không thì ném
`PluginServiceError` ngay ở client, không chạm tới sidecar. Xem
04-tier-b-sidecars.md cho khuôn mẫu đúng của một stream vô hạn cần
"dừng tay" (registry nội bộ + method `unsubscribe` riêng) — `subscription.stop()`
chỉ gỡ đăng ký PHÍA HOST, không tự động báo cho sidecar biết.

## `sdk.openExternal` — quyền `open-url`

```ts
await sdk.openExternal('https://example.com');
```

Mở bằng trình duyệt mặc định của hệ điều hành, không mở trong webview của
app.

## `sdk.notify` — quyền `notifications` (SDK ≥ 1.2.0)

```ts
const shown = await sdk.notify({ title: 'Sprint review', body: 'Họp sau 10 phút' });
if (!shown) showInAppBanner(); // OS chặn, hoặc môi trường không có thông báo
```

Thông báo hệ thống (Notification Center / Action Center / libnotify) qua
`tauri-plugin-notification`; bản web dùng Web Notification API. Lần đầu hệ điều
hành hỏi người dùng; bị từ chối thì mọi lần gọi trả `false` chứ không ném lỗi —
luôn có đường lui hiển thị trong app. Audit chỉ ghi độ dài tiêu đề, không ghi
nội dung (tên task có thể nhạy cảm). Không có callback khi bấm vào thông báo
trên desktop: đừng thiết kế luồng phụ thuộc vào nó.

## `sdk.updates` — không cần quyền (SDK ≥ 1.3.0)

```ts
const s = await sdk.updates.check();   // { installed: '0.4.0', latest: '0.5.0', available: true }
if (s.available) await sdk.updates.install();
```

Cho plugin tự kiểm tra và đề nghị cập nhật **chính nó** khi đang mở. `check()`
chỉ đọc bản ghi cài đặt của plugin và catalog của market nó được cài từ (cài
từ URL dán tay thì đọc lại URL đó); plugin có sẵn trong app trả về
`installed: null` vì cập nhật cùng app. `install()` không cài gì: nó mở hộp
thoại cài đặt của shell (cùng bước xem trước bản mới, quyền, hosts và xác nhận
như Settings → Extensions), người dùng bấm cài rồi khởi động lại. Trả về
`false` nếu plugin không có nguồn cài để cập nhật.

Plugin chạy trên app cũ hơn không có `sdk.updates`: kiểm tra
`'updates' in sdk` trước khi gọi, và khi thiếu thì chỉ người dùng tới Settings
→ Extensions. Lưu dữ liệu trước khi gọi `install()`: sau khi cài, app khởi
động lại.

## `sdk.log`

```ts
sdk.log('đã kết nối', `tới ${host}:${port}`);
```

Ghi một dòng vào audit log kênh `lifecycle`, không cần quyền nào. Dùng cho
các mốc quan trọng trong vòng đời plugin (kết nối thành công, bắt đầu một
phiên làm việc dài) — không phải để log mọi tương tác UI.

## Các hook/service dùng chung khác (export qua `@/platform`)

| Export | Dùng khi |
|---|---|
| `usePluginSdkFor(id)` | Lấy `sdk` trong một component KHÔNG nằm trong `<PluginProvider>` (đa số trường hợp — mỗi plugin tự quản component gốc của nó). |
| `usePluginSdk()` / `usePluginSdkOptional()` | Lấy `sdk` qua context, nếu component nằm trong `<PluginProvider>` do chính plugin dựng (cho cây con nhiều tầng). |
| `getPluginSdk(id)` | Lấy `sdk` NGOÀI React (store ở phạm vi module, chạy một lần lúc import) — xem cách `liveConnections.ts`-kiểu module dùng nó. |
| `usePluginConfig()`, `useLiveConnection()`, `usePluginMcpBridgeActive()` | Ba dịch vụ có hình dạng React, xuất qua cùng cửa `@/platform` vì không thể là thuộc tính phẳng của object `sdk`. |
| `pluginAudit.recent()` | Đọc nhật ký audit gần đây (Settings → Extensions dùng cái này để hiện bảng "đã làm gì"). |

**Plugin cài từ URL** không `import` được `@/platform` hay `@/design-system` — đọc các hook
trên qua `window.__DEVTOOL_VENDOR__.platform`, và bộ component UI qua
`window.__DEVTOOL_VENDOR__.ui` (SDK ≥ 1.1.0). Xem
[05-external-install.md](05-external-install.md#ui-dùng-bộ-component-của-app-chủ--__devtool_vendor__ui-sdk--110).

## `useToolActivity()` / `useToolActiveRef()` — tool đang ở trước hay đang chạy nền

Từ SDK 1.2.0, tool đang mở trong tab nền (hoặc khung còn lại của split view)
vẫn được **giữ mount** chứ không unmount khi người dùng chuyển tab. Mọi listener
gắn vào `window`/`document` (phím tắt, paste, file drop) phải tự kiểm:

```ts
const activeRef = useToolActiveRef();
useEffect(() => {
  const onKey = (e: KeyboardEvent) => {
    if (!activeRef.current) return; // tool khác đang ở trước
    // ...
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}, [activeRef]);
```

`useToolActivity()` trả `{ active, visible }`: `visible` true khi tool đang hiện
(kể cả khung không focus của split view), `active` khi nó giữ bàn phím.

## Kiểm quyền không phải kiểm boolean đơn giản

Toàn bộ `ensure()` nội bộ của SDK vừa kiểm quyền vừa GHI AUDIT trong cùng
một bước — kể cả khi lời gọi bị từ chối. Đừng tự viết code kiểm
`sdk.permissions.includes('http')` rồi mới gọi `sdk.http.fetch` — cứ gọi
thẳng và để SDK tự chặn/ghi log; kiểm tay trước chỉ tạo ra hai đường code
phải giữ đồng bộ cho không lợi ích gì thêm.
