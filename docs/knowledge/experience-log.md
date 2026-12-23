# Experience log

## [2026-09-13] api-client Sidebar — kéo thả request/folder KHÔNG BAO GIỜ hoạt động trong app desktop thật, dù đã "fix" đúng logic trước đó
- Nguyên nhân: fix trước đó cùng ngày (df02f84) sửa đúng logic phân vùng before/after/inside
  khi hover folder, và được xác nhận qua test (jsdom, sự kiện giả lập) LẪN qua một tab Chrome
  thường (chuột thật) — cả hai đều "chứng minh" đúng. Nhưng đó không phải môi trường thật: app
  desktop chạy trong Tauri webview với `dragDropEnabled` bật (mặc định, cần cho tính năng kéo
  file từ Finder vào ChecksumTool/QRCodeTool/ImageBase64Tool — xem `useTauriFileDrop.ts`, code cũ
  đã tự ghi rõ "Tauri intercepts native file drops before the webview, so the browser's HTML5
  `ondrop` never receives them"). Khi bật, TOÀN BỘ sự kiện kéo-thả HTML5 chuẩn
  (dragstart/dragover/drop) trong TRANG không bao giờ tới được webview — không phải riêng file
  từ Finder, mà MỌI drag session HTML5, kể cả kéo-thả nội bộ trong Sidebar. Đây là xung đột kết
  cấu giữa hai tính năng dùng cùng một cơ chế OS-level, không phải lỗi logic.
- Số lần thử: 1/1 (viết lại toàn bộ cơ chế, không phải sửa logic)
- Kết quả: Đã fix (xác nhận qua chuột thật trên browser + test; xác nhận trực quan trên app
  desktop thật CHƯA thực hiện được vì màn hình khoá — xem ghi chú)
- Cách fix: viết lại Sidebar.tsx từ HTML5 draggable/dragstart/dragover/drop sang pointer events
  thuần (pointerdown/pointermove/pointerup/pointercancel), gắn listener ở `window` khi vượt
  ngưỡng 4px di chuyển (tránh nhầm click thường thành kéo), dùng `document.elementFromPoint` +
  data attribute (`data-tree-row`/`data-row-id`/`data-container`/`data-depth`) để hit-test hàng
  đang hover thay cho target của dragover. Giữ nguyên toàn bộ logic phân vùng before/after/inside
  đã đúng từ trước, chỉ đổi CÁCH KÍCH HOẠT nó. Thêm bẫy: `commitDrop` đọc qua ref (không phải
  đóng trực tiếp state `dragId`/`dropTarget`) vì listener của pointer event là closure thuần tạo
  một lần lúc pointerdown, không phải React callback tái tạo mỗi lần state đổi — nếu đóng trực
  tiếp sẽ luôn thấy `dragId=null` (giá trị lúc BẮT ĐẦU kéo, trước khi kéo thật sự bắt đầu).
- Bài học chung (rất quan trọng cho Tauri app): **verify một tính năng UI bằng browser tab
  thường (hay cả jsdom) KHÔNG chứng minh nó hoạt động trong app desktop thật** khi tính năng đó
  dùng một cơ chế OS-level (native HTML5 drag-and-drop, geolocation, clipboard, notification...)
  mà framework desktop (ở đây: Tauri) có thể can thiệp/độc quyền cho mục đích riêng của nó. Khi
  một tính năng "kéo thả" trong app Tauri có vẻ đúng logic nhưng người dùng báo "vẫn không hoạt
  động", luôn nghi ngờ ĐẦU TIÊN vào xung đột `dragDropEnabled` (hay tương đương) trước khi đi sâu
  vào logic — tìm bằng `grep onDragDropEvent`/`useTauriFileDrop` xem app có tính năng OS
  drag-drop nào khác đang dùng chung window hay không.


## [2026-09-13] Settings page — khoảng trống 2 bên quá lớn khi cửa sổ mở rộng
- Nguyên nhân: `Settings.tsx`'s content pane bọc mỗi mục trong
  `mx-auto max-w-2xl` (672px) cố định — quyết định có chủ đích từ trước
  (miêu tả theo kiểu DBX, ưu tiên độ rộng dễ đọc hơn là co giãn hết cỡ),
  nhưng ở cửa sổ rộng để lại khoảng trống hai bên card lớn hơn chính bản
  thân card.
- Số lần thử: 1/1
- Kết quả: Đã fix
- Cách fix: nới `max-w-2xl` → `max-w-[60rem]` (960px, theo đúng con số
  người dùng đề xuất) — vẫn là một giá trị CỐ ĐỊNH (không co giãn theo %
  cửa sổ), giữ đúng tinh thần đọc-được ban đầu, chỉ đỡ trống hơn ở độ rộng
  cửa sổ thường gặp.
- Bài học chung: một max-width cố định cho mục đích đọc-được (readability
  cap) vẫn có thể cần điều chỉnh SỐ, không phải cách tiếp cận, khi con số cụ
  thể đã lỗi thời so với độ phân giải màn hình phổ biến hiện tại — không
  phải mọi "khoảng trống ở cửa sổ rộng" đều là bug cần bỏ hẳn cap (xem thêm
  case KeyValueEditor/RequestPanel cùng ngày, nơi cap ở cấp SECTION mới là
  vấn đề thật — ở đây cap tồn tại đúng chỗ, chỉ cần nới con số).


## [2026-09-13] api-client Environments dialog — không tận dụng chiều rộng cửa sổ + callout luôn hiện đầy đủ
- Nguyên nhân: `EnvironmentEditor.tsx` dùng `DialogContent size="full"`, nhưng trong `Dialog`
  dùng chung, `full` là `max-w-5xl` (1024px) CỐ ĐỊNH — không theo % chiều rộng cửa sổ (chính
  comment có sẵn trong `dialog.tsx` đã ghi rõ: "On a 1920px window `full` left nearly half the
  screen unused"). Component đã có sẵn tier `size="viewport"` (`max-w-[94vw]`) nhưng
  EnvironmentEditor chưa dùng tới. Song song: callout giải thích thứ tự ưu tiên
  Collection/Global/Collection Variables (~480 ký tự) luôn hiện đầy đủ, không thể thu gọn —
  ở popup hẹp 1024px nó xuống 3 dòng, đẩy nội dung thật (danh sách environment/bảng biến)
  xuống dưới mỗi lần mở dialog, kể cả với người dùng đã đọc rồi.
- Số lần thử: 1/1
- Kết quả: Đã fix
- Cách fix: đổi `size="full"` → `size="viewport"`. Thu callout thành 1 dòng tóm tắt thứ tự ưu
  tiên (`Collection env → Global env → Collection Variables`) kèm nút "Learn more"/"Show less"
  để mở/đóng đoạn giải thích đầy đủ theo yêu cầu (state cục bộ `explainerOpen`, mặc định đóng,
  không persist — mỗi lần mở dialog lại thu gọn, vì đây là lời giải thích một-lần-đọc, không
  phải trạng thái người dùng cần nhớ qua các phiên).
- Bài học chung: khi một dialog/popup "không tối ưu không gian" trong app đã có sẵn hệ thống
  size tier cho dialog dùng chung, luôn kiểm tra xem tier hiện tại có thật sự phản ứng theo cửa
  sổ hay là một giá trị rem/px cố định bị đặt tên gây hiểu lầm ("full" nghe như "chiếm hết",
  nhưng thực chất là một cap cố định) — component `dialog.tsx` đã tự ghi chú rõ điều này trước
  đó, chỉ cần đọc đúng chỗ thay vì đoán.


## [2026-09-13] api-client RequestPanel — bảng Query/Headers/Assertions không dùng hết chiều rộng panel khi xếp chồng (stacked)
- Nguyên nhân: `RequestPanel.tsx` bọc tab Params trong `max-w-5xl` và tab Tests
  trong `max-w-3xl` — cố ý từ trước để chặn cột VALUE của `KeyValueEditor`
  (vốn `minmax(0,1fr)`, giãn hết khoảng trống) biến một giá trị ngắn như
  `profile` thành ô input rộng 600px khi layout xếp chồng (tab Request chiếm
  trọn chiều rộng cửa sổ). Nhưng cách chặn ở cấp SECTION khiến cả khối (bảng +
  phần trống bên cạnh) bị giới hạn theo, để lại một khối trống lớn vô nghĩa
  bên cạnh bảng thay vì bảng được dùng nốt phần rộng đó.
- Số lần thử: 1/1 — nhưng đã ĐI SAI HƯỚNG một lần trong lúc làm: bước đầu định
  đổi `minmax(0,1fr)` thành `minmax(0,16rem)`/`minmax(0,40rem)` (bỏ hẳn `1fr`)
  cho cột Name/Value, rồi dựng Playwright đo pixel thật mới phát hiện: khi
  KHÔNG còn track nào là `1fr` (track linh hoạt duy nhất hấp thụ khoảng trống
  thừa), bảng không còn tự giãn ra để dùng hết bề rộng có sẵn nữa — nó chỉ
  co giãn CÙNG NHAU dựa trên thuật toán "Maximize Tracks" của CSS Grid (chia
  đều khoảng trống cho tới khi một track chạm mức trần), tức nếu tổng khoảng
  trống > tổng hai mức trần thì phần dư vẫn bị bỏ hoang — y hệt vấn đề ban
  đầu chỉ nhỏ hơn. Đo bằng `getBoundingClientRect()` thật qua Playwright
  (dựng file HTML cô lập rồi cả app thật, cả chế độ side-by-side lẫn xếp
  chồng) xác nhận: bỏ `max-w-5xl`/`max-w-3xl` ở cấp section VẪN GIỮ
  `minmax(0,16rem)`/`minmax(0,40rem)` ở cấp cột — tổ hợp này đúng ý muốn, vì
  thuật toán CSS Grid tự phân bổ khoảng trống thừa cho các track CHƯA chạm
  trần trước, mỗi cột chỉ dừng lại khi chạm đúng mức trần của NÓ.
- Kết quả: Đã fix
- Cách fix: bỏ `max-w-5xl`/`max-w-3xl` ở `RequestPanel.tsx` (để section dùng
  hết chiều rộng panel); đổi cột Name/Value/Resolved của `KeyValueEditor` và
  cột Expression/Value của bảng Assertions từ `minmax(0,1fr)` (không giới hạn)
  sang `minmax(0,16rem)`/`minmax(0,40rem)`/`minmax(0,20rem)`/`minmax(0,28rem)`
  (giới hạn TỪNG CỘT, sàn vẫn là 0 nên hẹp lại bình thường ở pane hẹp).
- Bài học chung: khi một bug về CSS Grid "không dùng hết không gian" hay
  "một ô giãn quá cỡ" có vẻ hiển nhiên trên giấy, đừng suy luận suông về
  thuật toán "Maximize Tracks"/`fr` vs track cố định — hai cách viết
  `minmax(0,1fr)` (linh hoạt, hấp thụ khoảng trống thừa) và
  `minmax(0,<độ dài cố định>)` (chỉ là TRẦN, không tự hấp thụ khoảng trống nếu
  không còn track `fr` nào khác) trông giống nhau nhưng cho kết quả bố cục
  hoàn toàn khác khi container rộng hơn tổng các mức trần. Đo bằng
  `getBoundingClientRect()` qua Playwright (kể cả dựng một trang HTML cô lập
  tối giản để cô lập biến số) rẻ hơn nhiều so với đoán sai rồi phải sửa lại.


## [2026-09-13] api-client Sidebar — kéo thả request/folder để sắp xếp: không thể thả TRƯỚC/SAU một folder
- Nguyên nhân: `onDragOver` của mỗi `Row` (`Sidebar.tsx`) ép cứng `where = 'inside'` bất cứ khi
  nào hover lên một row `container` (folder hoặc collection), không có logic chia vùng theo vị
  trí con trỏ như với request (`before`/`after` theo nửa trên/nửa dưới). Hệ quả: một
  request/folder không bao giờ có thể đứng làm SIBLING ngay trước/sau một folder — nó luôn bị
  nhét VÀO TRONG folder đó, dù `store.moveItem`/`copyItem` đã hỗ trợ sẵn `'before'`/`'after'`
  với target là folder từ trước (bug thuần UI, không phải store).
- Số lần thử: 1/1
- Kết quả: Đã fix
- Cách fix: chia row của folder (không áp dụng cho collection — xem lý do dưới) thành 3 vùng
  dọc theo vị trí con trỏ, giống VS Code Explorer: 25% trên = `before`, 25% dưới = `after`, 50%
  giữa = `inside`. Row của collection (depth 0) vẫn giữ `where = 'inside'` cố định, vì
  `moveItem`/`copyItem` LUÔN append thẳng vào collection bất kể `where` (một collection không
  bao giờ là phần tử trong `items[]` của ai để mà sắp xếp trước/sau) — cho collection một chỉ
  báo before/after sẽ là nói dối về việc thả thực sự làm gì.
- Bài học chung: khi một UI kéo-thả phân biệt theo LOẠI target (ở đây: container vs. leaf) chỉ
  bằng một nhánh if/else ép cứng một giá trị, kiểm tra xem nhánh đó có đang bỏ sót cả một chế độ
  tương tác hợp lệ (ở đây: sắp xếp sibling quanh một container) hay không — logic tầng dưới
  (store) có thể đã hỗ trợ sẵn, và phần UI mới là chỗ chặn. jsdom không có `DragEvent`/không hỗ
  trợ `scrollIntoView`; test kéo-thả cần tự dựng event qua `createEvent` của
  `@testing-library/dom` rồi gán tay `clientY`/`altKey` (constructor `Event` bỏ qua các field
  này), và polyfill `scrollIntoView` trước khi render.

## [2026-09-07] api-client Runner — chạy CSV 100k dòng: state React giữ lịch sử biến run O(n) thành O(n²)
- Nguyên nhân: `RunnerDialog.tsx` giữ toàn bộ lịch sử thực thi trong React state
  (`setRecords(prev => [...prev, record])` sau MỖI request) và tính lại thống kê bằng
  `useMemo(() => summarize(records), [records])`. Ở quy mô demo (vài chục iteration) không ai
  thấy gì; với data file 100k dòng (mỗi dòng = 1 iteration) thì mỗi record tốn O(n) copy mảng +
  O(n) quét lại thống kê + O(n) cho `records.filter(r => r.iter === viewIter)` và
  `iterStatsMap` — tổng O(n²), UI đứng hình từ trước khi run xong. Cạnh đó `parseDataFile` chạy
  đồng bộ trên main thread lúc chọn file, và iteration rail render `Array.from({length: iters})`
  tức tối đa 100k nút DOM cùng lúc.
- Số lần thử: 1/1 — nhưng chỉ vì đã tính phép nhân trước khi sửa: thử phương án "throttle lời
  gọi setRecords" trên giấy thì vẫn ra O(n²) (mỗi lần flush vẫn copy cả mảng, mà SỐ LẦN flush
  lại tỉ lệ với thời gian chạy, tức tỉ lệ với n), nên bỏ, chuyển hẳn sang ref.
- Kết quả: Đã fix
- Cách fix: tách "nơi CHỨA dữ liệu" khỏi "nơi KÍCH HOẠT render" — lịch sử nằm trong
  `recordsRef` (append O(1)) + `byIterRef: Map<iter, RunRecord[]>` (tra cứu O(1) đúng iteration
  đang xem), thống kê cộng dồn O(1)/record bằng `fold()`/`RunStatsAcc` (`runnerStats.ts`), và
  một state `tick` bump theo nhịp 120ms là thứ duy nhất gây re-render. Thêm: parse file > 200k
  ký tự trong Web Worker (`datafile.worker.ts`), virtualize iteration rail, mặc định tắt "Save
  responses" khi file > 2.000 dòng.
- Bài học chung: với danh sách tăng dần theo thời gian chạy (log, kết quả batch, stream
  message), throttle lời gọi setState là KHÔNG đủ — chừng nào state còn *chứa* cả mảng thì mỗi
  lần publish vẫn là O(độ dài hiện tại), và số lần publish tỉ lệ với n, nên tổng vẫn bậc hai.
  Cách duy nhất khiến chi phí render độc lập với n là để dữ liệu trong ref, giữ sẵn index theo
  đúng chiều mà UI truy vấn (ở đây là iteration), cộng dồn mọi số liệu tổng hợp O(1) mỗi phần
  tử, và chỉ dùng state như một tín hiệu "có thay đổi". Trước khi tối ưu loại này, hãy nhân tay
  (chi phí mỗi lần) × (số lần) — phương án nghe có vẻ hợp lý như "throttle" có thể vẫn là O(n²).

## [2026-09-07] api-client Runner — virtualization dùng chiều cao dòng cố định: dòng 2 dòng chữ tràn khỏi ô 44px
- Nguyên nhân: khi virtualize iteration rail, các dòng được đặt `position: absolute` tại
  `top: i * ITER_ROW_H` với `ITER_ROW_H = 44`, nhưng markup thật của một dòng có data label là
  `py-2` (16px) + dòng `text-xs` (~16px) + dòng `text-[11px]` (~16.5px) ≈ 48.5px. Không có lỗi
  runtime, không lỗi type — chỉ là các dòng chồng nhẹ lên nhau, và càng cuộn xa sai lệch càng
  tích lũy so với vị trí thanh cuộn.
- Số lần thử: 1/1 — phát hiện bằng cách cộng tay chiều cao thật từ class Tailwind của dòng
  (padding + line-height từng dòng chữ) rồi so với hằng số, trong lúc tự review diff.
- Kết quả: Đã fix
- Cách fix: `leading-tight` + `overflow-hidden` cho dòng, và tách hai hằng số theo chế độ:
  `ITER_ROW_H = 36` (run thường, 1 dòng chữ) và `ITER_ROW_H_DATA = 48` (có nhãn dữ liệu, 2
  dòng); component tự chọn theo việc có `dataRows` hay không, và mọi phép tính cuộn/spacer đều
  dùng cùng biến đó.
- Bài học chung: mọi virtualization theo chiều cao cố định là một *hợp đồng ngầm* giữa hằng số
  JS và class CSS của dòng — không có gì trong TypeScript/build kiểm tra hợp đồng đó. Khi viết
  loại component này, phải cộng tay chiều cao thật (padding + line-height × số dòng chữ) chứ
  đừng ước lượng, ghi công thức ngay cạnh hằng số, và nếu dòng có thể có 1 hay 2 dòng chữ thì
  phải có hằng số riêng cho từng dạng — chứ không lấy một số "đủ lớn" cho cả hai.

## [2026-08-27] API Client — {{token}} showed red in collection/folder Headers & Auth despite the variable having a value
- Nguyên nhân: `Sidebar.tsx` build một map `envVars` cho tham số `vars` của
  `NodeSettingsDialog` (dialog Settings của collection/folder — tab Headers,
  Auth) nhưng map đó CHỈ gồm biến của `store.activeEnv` (environment đang
  active theo TAB đang mở) — hoàn toàn thiếu **Collection Variables** của
  chính collection đang sửa. Tệ hơn: tab **Headers** của dialog này gọi
  `<KeyValueEditor rows={headers} onChange={setHeaders} .../>` mà KHÔNG hề
  truyền prop `vars` — tức {{token}} trong Headers luôn hiện đỏ (unknown)
  bất kể có định nghĩa ở đâu, một lỗi sót từ khi feature "Bruno-style
  collection/folder headers" được thêm (phase trước trong cùng session này) —
  code build/tsc pass sạch vì `vars` là prop optional trên `KeyValueEditor`
  (`vars?: VarMap`), nên thiếu nó không phải lỗi type.
- Số lần thử: 1/1 — lần theo đúng đường đi highlighting thật:
  `InlineCodeField` → `var-support.ts`'s `varExtensions` (`m[1] in vars` quyết
  định class `cm-var`/`cm-var-unknown`) → ngược lên từng nơi truyền `vars`
  xuống `KeyValueEditor`/`AuthEditor`, thay vì đoán nguyên nhân.
- Kết quả: Đã fix — thêm hàm `varsForCollection(collections, selectedEnv,
  collectionId)` trong `store.ts` (khác với `collectCollectionVars`/
  `resolveEnvForRequest` ở chỗ nhận thẳng **collection id đã biết chắc chắn**
  thay vì phải dò ngược từ một request id, vì một node collection/folder tự nó
  không có request id nào để tra) — trả về Collection Variables của ĐÚNG
  collection đang sửa (`target.collectionId`, không phải "collection đang
  active") hợp nhất với environment đang chọn NẾU nó là global hoặc thuộc
  cùng collection đó (đúng cùng quy tắc "collection env chỉ hiệu lực với
  collection của nó" đã áp dụng chỗ khác). Expose qua
  `store.getVarsForCollection(collectionId)`; `Sidebar.tsx` dùng nó thay
  `envVars` cũ; `NodeSettingsDialog.tsx`'s Headers tab được bổ sung
  `vars={vars}` (trước đó thiếu hẳn).
- Bài học chung: một prop optional (`vars?: VarMap`) là chỗ dễ bị BỎ SÓT ở
  một call site mới thêm (Headers tab) mà không ai để ý — vì thiếu nó không
  gây lỗi type/runtime, chỉ âm thầm tắt một tính năng (highlighting). Khi thêm
  một tab/editor MỚI dùng lại `KeyValueEditor`/`AuthEditor` trong một khu vực
  đã có sẵn var-highlighting ở tab khác cùng dialog, phải rà xem tab mới có
  được truyền đúng `vars` như các tab anh em hay không — không thể chỉ tin
  `tsc`/build xanh. Đồng thời, đây là một biến thể khác của nguyên tắc "resolve
  theo id, không theo tab đang active" (đã ghi nhận ở các entry khác): lần này
  không phải request id mà là collection id của chính node đang mở dialog.

## [2026-08-27] API Client — a long collection name broke the Environment dialog's layout
- Nguyên nhân: hai chỗ trong `EnvironmentEditor.tsx` hiện badge tên collection
  (`activeCollection.name`) với class `shrink-0` và KHÔNG có `truncate`/`max-w` —
  một flex item `shrink-0` không bao giờ co lại, nên tên collection dài (không
  giới hạn độ dài khi tạo collection) khiến badge nới rộng ra đúng bằng độ dài
  chuỗi, đẩy phần còn lại của hàng (ô nhập tên environment, các nút
  Active/Duplicate/Export/Delete) tràn ra ngoài panel — "layout bị bể" đúng như
  người dùng mô tả. Cùng lúc đó, `Section`'s title (bên danh sách trái) cũng
  hiện `activeCollection?.name` qua `<SectionLabel className="truncate">` —
  nhưng KHÔNG có ellipsis xuất hiện dù có class `truncate`: `SectionLabel` tự
  bọc `children` trong một `<span>` RIÊNG không có `truncate`/`min-w-0`; class
  `truncate`/`min-w-0` truyền vào chỉ nằm trên `Tag` bọc ngoài (một flex
  container) — text-overflow: ellipsis không áp dụng xuyên qua một phần tử con
  lồng bên trong, nó chỉ hoạt động khi chính phần tử có `overflow:hidden` là
  nơi chứa trực tiếp nội dung inline. Kết quả: overflow bị cắt CỨNG không có
  "…", không tràn ra ngoài cột 240px cố định nên không "bể" rõ như 2 badge kia,
  nhưng vẫn là cùng một lỗi gốc.
- Số lần thử: 1/1 — phát hiện bằng cách đọc lại đúng cấu trúc JSX + suy luận
  CSS flexbox/text-overflow thay vì đoán, rồi grep toàn bộ codebase xem
  `SectionLabel` có chỗ nào khác từng dựa vào `truncate` không (chỉ đúng 1 chỗ
  — `HistoryView.tsx` chỉ dùng `min-w-0` không `truncate`, các chỗ còn lại đều
  caption tĩnh ngắn) trước khi sửa để tránh phá layout những nơi khác.
- Kết quả: Đã fix — (1) hai badge tên collection đổi `shrink-0` (không co)
  thành `max-w-[…] shrink truncate` + thêm `title={...}` để hover xem đầy đủ
  tên; ô `Input` tên environment cạnh đó thêm `min-w-0 flex-1` để co giãn đúng
  thay vì giữ `w-full` mặc định (vốn không tự co khi hàng bị ép hẹp). (2) Sửa
  gốc trong `section-label.tsx`: thêm `min-w-0 truncate` vào chính `<span>`
  chứa `children` (không chỉ ở `Tag` bọc ngoài) — an toàn ngược cho toàn bộ ~25
  chỗ dùng `SectionLabel` khác vì `truncate`/`min-w-0` không có tác dụng quan
  sát được trừ khi nội dung thực sự tràn.
- Bài học chung: `truncate`/`min-w-0` chỉ có tác dụng đúng khi đặt lên phần tử
  TRỰC TIẾP chứa text tràn (giống cách `EnvRow`'s `<span className="min-w-0
  flex-1 truncate">{env.name}</span>` đã làm đúng ngay trong cùng file) — một
  component dùng chung nào tự bọc `children` trong một `<span>`/`<div>` nội bộ
  (như `SectionLabel`) sẽ vô hiệu hoá `truncate` truyền từ ngoài vào trừ khi
  bản thân component đó cũng áp `truncate` lên đúng phần tử bọc text. Và bất kỳ
  badge/pill nào hiện dữ liệu do người dùng tự đặt tên (project, collection,
  environment...) — độ dài không có giới hạn ở tầng nhập liệu — đều cần
  `truncate` + `max-w` + `title` ngay từ đầu, không phải chỉ khi có báo lỗi.

## [2026-08-27] API Client — "CORS" was one instance of a wider pattern: transport errors that read like a familiar term but come from a different layer
- Nguyên nhân: sau khi fix xong case CORS/Origin (entry ngay dưới), người dùng hỏi tiếp "còn lỗi
  nào tương tự có thể gặp" và "copy cURL từ Chrome/Edge/Safari có bị ảnh hưởng không" — tức cùng
  một dạng câu hỏi, khái quát hoá từ 1 case cụ thể sang cả họ vấn đề. Rà lại `request.ts`'s
  `netFetch` (đi qua `@tauri-apps/plugin-http`) thấy còn 2 lớp lỗi transport dễ đọc nhầm y hệt
  kiểu CORS: (1) lỗi TLS certificate (self-signed/expired/hostname-mismatch) hiện ra như một câu
  lỗi Rust/reqwest khó hiểu, không phải "khoá không hợp lệ" rõ ràng; (2) "too many redirects" khi
  vượt `maxRedirects` — dễ tưởng server lỗi thay vì do giới hạn client tự đặt. Đồng thời rà
  `curl.ts`'s `tokenize()` xác nhận: parser chỉ hiểu bash/POSIX quoting, nên dán cURL dạng
  Windows cmd.exe (copy từ DevTools chọn nhầm "Copy as cURL (cmd)") sẽ mis-parse do khác cơ chế
  line-continuation (`^` thay vì `\`) — một dạng nhầm lẫn thuật ngữ tương tự (cùng gọi là "cURL"
  nhưng 2 định dạng khác nhau).
- Số lần thử: 1/1 — cả 3 phát hiện đều xác nhận từ đọc source thật trước khi code: `.d.ts` của
  `@tauri-apps/plugin-http` xác nhận `danger: DangerousSettings` đã tồn tại sẵn (không cần đoán
  hay thêm Tauri command mới); `curl.ts`'s `tokenize()` đọc trực tiếp để xác nhận nó chỉ xử lý
  `\`/`'`/`"`, không có nhánh nào xử lý `^`.
- Kết quả: Đã thêm (xem `docs/decisions/architecture/transport-error-hints.md` để biết đầy đủ lý do thiết kế):
  `RequestSettings.verifyTls` (setting mới, mặc định `true`, nối vào `danger` option có sẵn của
  plugin-http) + `looksLikeCertError`/`looksLikeRedirectLoop` (heuristic trong `ResponsePanel.tsx`,
  cùng khuôn với `looksLikeCorsRejection` đã có) + `looksLikeCmdFormat`/`hasSessionCredentials`
  (heuristic trong `curl.ts`, hiện Callout ngay trong `ImportCurlDialog.tsx` khi đang dán). Cả 4
  đều chỉ hiện gợi ý, không tự sửa, và tự tắt khi setting liên quan đã bị người dùng chủ động đổi
  khỏi mặc định (tránh lặp lại lời khuyên vô ích khi họ đã biết và đã thử).
- Bài học chung: một câu hỏi khái quát hoá ("còn lỗi tương tự nào khác") sau khi fix xong 1 case
  cụ thể là tín hiệu nên chủ động rà toàn bộ layer liên quan (ở đây là "mọi lỗi transport/parse có
  thể đọc nhầm bằng thuật ngữ quen thuộc") thay vì chỉ trả lời đúng câu hỏi hẹp — nhóm chúng lại
  thành 1 quyết định thiết kế chung (gợi ý không tự sửa, tự tắt khi setting đã lệch mặc định) thay
  vì xử lý rời rạc từng case sẽ nhất quán hơn cho người dùng và dễ maintain hơn cho code sau này.

## [2026-08-27] API Client — user-reported "CORS" in the desktop app is the target server rejecting a missing `Origin` header, not a browser CORS block
- Nguyên nhân: người dùng báo "bị chặn CORS" khi chạy **bản desktop** (Tauri), nơi
  `request.ts`'s `netFetch` đã đi qua `@tauri-apps/plugin-http`'s `fetch` (chạy network call từ
  Rust) đúng như thiết kế — về lý thuyết không có khái niệm CORS ở đây vì không phải trình duyệt
  thực hiện fetch. Người dùng xác nhận: lỗi không phải "Failed to fetch" chung chung, mà là chính
  server đích trả về 403 với nội dung nhắc tới CORS/Origin trong body. Tức là: **server đích tự
  kiểm tra header `Origin`** (một số API làm vậy như một lớp phòng thủ, dù không phải trình
  duyệt) — và Tauri (native HTTP client) không tự thêm `Origin` như một tab trình duyệt thật vẫn
  làm, nên request bị server từ chối vì thiếu header đó.
- Số lần thử: 1/1 — nghi vấn ban đầu (trước khi hỏi người dùng) là plugin-http có thể ÂM THẦM
  lọc bỏ các "forbidden header" (Origin/Referer/Cookie/Host) theo đúng WHATWG Fetch spec, vì
  source của plugin dùng `new Request(input, init)` (browser-native) để chuẩn hoá header trước
  khi gửi qua IPC — dựng `Request` với guard "request" đúng là sẽ bỏ các header đó. Đọc thẳng
  `node_modules/@tauri-apps/plugin-http/dist-js/index.js` để xác minh: code build một `Headers`
  KHÔNG có guard (`new Headers(init.headers)`, không đi qua `Request`) làm nguồn header chính,
  chỉ dùng `req.headers` (bản đã bị `Request` lọc) để BỔ SUNG header trình duyệt tự thêm (như
  Content-Type mặc định) khi CHƯA có sẵn — nên forbidden header người dùng tự đặt (Origin,
  Referer...) **không bị mất**. Kết luận: đây không phải bug của plugin/app — người dùng chỉ cần
  tự thêm header `Origin` (Headers tab) khớp giá trị API đích yêu cầu.
- Kết quả: Không sửa gì ở tầng transport (không cần, đã đúng). Thêm 1 gợi ý chủ động trong
  `ResponsePanel.tsx`: `looksLikeCorsRejection(response)` — heuristic nhận diện response 4xx có
  body/header nhắc tới CORS/Origin/access-control, và nếu request hiện tại **chưa có** header
  `Origin` riêng thì hiện `Callout` giải thích đúng nguyên nhân (desktop app không tự thêm
  Origin như trình duyệt) + gợi ý thêm header đó. Không tự động chèn header (tránh đoán sai giá
  trị App đích mong đợi).
- Bài học chung: khi người dùng báo lỗi bằng thuật ngữ trình duyệt quen thuộc ("CORS") trong một
  app KHÔNG chạy trong trình duyệt, đừng vội tin tên gọi đó đúng nghĩa gốc — hỏi thẳng "lỗi hiện
  ở đâu, nội dung chính xác là gì" trước khi sửa. Ở đây "CORS" chỉ là từ khoá trong thông điệp
  lỗi của SERVER ĐÍCH, không phải cơ chế CORS thật của trình duyệt — hai thứ đọc giống nhau
  nhưng nguyên nhân và cách sửa hoàn toàn khác nhau (sửa code app vs. thêm 1 header).

## [2026-08-27] API Client — a collection-scoped environment leaked into another collection's request when run via the Runner
- Nguyên nhân: `environment-inheritance.md` (quyết định trước) đã cố ý tách khỏi mẫu "resolve
  theo request id" khi thêm `activeEnvMismatched`/`activeEnv` trong `store.ts` — 2 giá trị này
  chỉ resolve theo `activeCollectionId`, tức collection của **tab đang mở**
  (`activeRequestId`), không phải collection của **request thực sự đang được thực thi**. Với
  1 request gửi bằng nút Send, 2 khái niệm này luôn trùng nhau (request đang gửi chính là
  request đang mở) nên không lộ bug. Nhưng `ApiClient.tsx`'s `runRequest` (dùng bởi Runner khi
  chạy 1 collection/folder qua right-click → Run) nhận `req` là **bất kỳ** request nào trong
  cây được chạy — có thể hoàn toàn khác collection với tab đang active — mà vẫn truyền thẳng
  `store.activeEnv` (đã resolve theo tab) vào `executeRequest`. Kết quả: chạy Runner trên
  collection B trong khi tab đang mở thuộc collection A và có 1 environment scope-theo-A đang
  chọn ⇒ environment của A bị áp nhầm vào mọi request của B trong lượt chạy đó — đúng loại bug
  mà `collectCollectionVars`/`getCollectionVars` (Collection Variables) đã né được từ trước
  bằng cách resolve theo request id, nhưng lúc đó không áp dụng lại cho environment.
- Số lần thử: 1/1 — phát hiện bằng cách so sánh trực tiếp `getCollectionVars(id)`/
  `getInherited(id)` (đã đúng, resolve theo id) với cách `store.activeEnv` được truyền cho
  `runRequest` (sai, resolve theo tab) trong cùng 1 lệnh gọi `executeRequest`.
- Kết quả: Đã fix — thêm `resolveEnvForRequest`/`getEnvForRequest(id)` trong `store.ts` (cùng
  khuôn với `collectCollectionVars`/`getCollectionVars`): global env luôn áp dụng, env
  scope-theo-collection chỉ áp dụng khi collection sở hữu **request id được truyền vào** khớp,
  không phải "collection đang active". `runRequest` chuyển sang dùng hàm này thay vì
  `store.activeEnv`. Đồng thời sửa `persistResult` để nhận **đúng object environment đã áp
  dụng cho lượt chạy đó** làm tham số thay vì tự đọc lại `store.activeEnv` — nếu không, việc
  ghi ngược biến do script set (`dt.setEnvVar`) vẫn có thể lưu nhầm vào environment của tab
  đang mở dù nó không phải environment thực sự vừa được dùng để chạy request đó. `activeEnv`/
  `activeEnvMismatched` (theo tab) được giữ nguyên vì UI (dropdown chọn environment, cảnh báo
  "Inactive here" ở `RequestTabs.tsx`) đúng là cần phản ánh theo tab đang mở, không phải theo
  từng request trong 1 lượt Runner.
- Bài học chung: khi một giá trị "theo id" (collection vars, inherited script/auth, và giờ là
  environment) có 2 điểm dùng — (1) UI của tab đang mở, và (2) thực thi 1 request bất kỳ có thể
  không thuộc tab đang mở (Runner, gọi hàng loạt) — chỉ sửa đúng 1 điểm (`getCollectionVars`
  resolve theo id) không tự động kéo theo điểm còn lại (`activeEnv` vẫn resolve theo tab) được
  fix theo. Khi thêm một cơ chế kế thừa mới theo collection/folder, phải rà lại **toàn bộ** danh
  sách "theo id" hiện có (`getInherited`, `getCollectionVars`, và bất kỳ hàm `get*ForRequest`
  nào sau này) để đảm bảo cùng một quy tắc áp dụng nhất quán ở mọi nơi resolve theo request id,
  không chỉ nơi vừa được thêm mới.

## [2026-08-20] container tool — bollard 0.21's `SystemDataUsageResponse` silently drops the per-item lists the raw Docker API returns
- Nguyên nhân: cần hiển thị dung lượng (Size) từng volume ở VolumesView. Kế hoạch ban đầu là
  tái dùng `container_system_df` (đã có sẵn, gọi `bollard::Docker::df()`) — Docker Engine API
  thật `/system/df` trả về cả `LayersSize`, `Images[]`, `Containers[]`, `Volumes[]` (mỗi phần
  tử volume có `UsageData.Size`), và `Docker`'s `SystemDataUsageResponse` FE type trong
  `types.ts` (viết từ trước, không do session này tạo) đã giả định đúng shape đó
  (`LayersSize?`, `Images?: ImageSummary[]`, ...). Nhưng `bollard-stubs 1.53.1-rc.29.3.1` (bản
  bollard 0.21 dùng) định nghĩa `SystemDataUsageResponse` KHÁC hẳn: chỉ có 4 field tổng hợp
  (`ImageUsage`/`ContainerUsage`/`VolumeUsage`/`BuildCacheUsage`, mỗi field là
  `{ActiveCount, TotalCount, Reclaimable, TotalSize}`) — không có field `Volumes`/`Images`
  nào chứa danh sách từng phần tử. serde bỏ qua field lạ trong JSON khi deserialize (không
  báo lỗi), nên nếu daemon Docker thật vẫn trả `Volumes: [...]` trong JSON, nó bị ÂM THẦM
  vứt bỏ ngay tại bước deserialize — không có exception, không cảnh báo, kết quả Rust chỉ là
  `None`/rỗng ở field không tồn tại đó. Vì `containerApi.systemDf` chưa được gọi ở bất kỳ đâu
  trong FE trước session này (`OverviewView.tsx` dùng `systemInfo`, không dùng `systemDf`),
  bug shape-mismatch này chưa từng bị phát hiện dù đã tồn tại từ trước.
- Số lần thử: 1/1 — phát hiện chủ động bằng cách đọc thẳng source `bollard-stubs` trong
  `~/.cargo/registry` (`grep -n "pub struct SystemDataUsageResponse"`) trước khi viết code
  dựa theo field name đoán từ tài liệu Docker API hoặc từ TS type có sẵn, đúng lúc nhận ra TS
  type cũ không khớp gì với Rust struct thật.
- Kết quả: Đã fix — bỏ hẳn hướng lấy Size volume qua `container_system_df`. Thêm command mới
  `volume_sizes` (chỉ `#[cfg(unix)]`) gọi thẳng `/system/df?type=volume` qua HTTP thô trên
  cùng Unix socket mà `bollard::Docker` đang dùng — tái sử dụng `hyperlocal`/`hyper-util`/
  `http-body-util` (đã có sẵn dạng transitive dep qua feature "pipe" của bollard, chỉ cần khai
  báo lại làm dependency trực tiếp trong `Cargo.toml`, không kéo thêm version mới nào — xem
  diff `Cargo.lock` chỉ +5 dòng) — rồi tự đọc `Volumes[].Name`/`Volumes[].UsageData.Size` từ
  `serde_json::Value` thô thay vì ép vào struct bollard đã biết là thiếu field. Đồng thời sửa
  luôn TS type `SystemDataUsageResponse` cho khớp shape THẬT (4 field tổng hợp) — dù vẫn chưa
  nơi nào dùng — để không để lại type sai làm bẫy cho lần sau.
- Bài học chung: một dependency dùng chung một cái tên "giống hệt" tài liệu API public
  (`SystemDataUsageResponse`, `docker system df`) không có nghĩa là field bên trong khớp với
  tài liệu đó — client library có thể chỉ map một tập con field mà tác giả binding thấy cần,
  và serde IM LẶNG bỏ field JSON không khớp thay vì báo lỗi. Trước khi viết code Rust dựa theo
  field name của một struct từ crate ngoài (đặc biệt struct ứng với JSON của API bên thứ ba),
  luôn `grep` thẳng source đã tải về trong `~/.cargo/registry` để xác nhận field thật, đừng
  suy đoán từ tên struct hay từ một TS type có sẵn — TS type đó có thể ĐÃ SAI từ trước và
  chưa ai phát hiện chỉ vì chưa có chỗ nào thực sự gọi tới nó.

## [2026-08-20] container tool — a `<p>` wrapping block-level content silently corrupts the DOM instead of erroring
- Nguyên nhân: `DetailField` (component dùng chung cho ContainerDetailsDialog/
  ImageDetailsDialog, hiển thị một cặp nhãn/giá trị) ban đầu bọc `value` trong `<p
  className="text-xs break-words">{value}</p>`. Với các trường text thuần (Created, Status…)
  không sao, nhưng "All tags"/"Exposed ports" truyền vào một `<div className="flex flex-wrap
  gap-1">` chứa nhiều `<Badge>` — tức nội dung block-level lồng trong `<p>`. HTML spec không
  cho phép `<p>` chứa flow content như `<div>`; trình duyệt tự động ĐÓNG `<p>` sớm ngay trước
  `<div>` con và đẩy phần còn lại ra ngoài — không phải lỗi JS, không cảnh báo React runtime
  rõ ràng nào bắt buộc phải thấy ngay (React 18 chỉ log hydration warning khi SSR, ứng dụng
  Tauri này thuần CSR nên có thể không log gì cả) — chỉ lộ ra khi NHÌN THẬT layout render (căn
  lề vỡ, badge tràn ra ngoài vị trí đáng lẽ).
- Số lần thử: 1/1 — phát hiện bằng cách tự đọc lại JSX vừa viết theo đúng nghĩa đen của cấu
  trúc thẻ (đặt câu hỏi "component con nào có thể render ra div/block-level rồi lồng vào đây
  không") thay vì chỉ tin tưởng `npm run build` xanh — TypeScript/Vite hoàn toàn không bắt
  được lớp lỗi này vì nó hợp lệ về mặt cú pháp JSX, chỉ sai về ngữ nghĩa HTML.
- Kết quả: Đã fix — đổi `<p>` bọc ngoài `value` thành `<div>` trong `DetailRows.tsx`.
- Bài học chung: bất kỳ component dùng chung nào nhận `value: ReactNode` (không phải
  `string`) và tự bọc nó trong `<p>` đều là một quả bom hẹn giờ — sớm muộn sẽ có caller
  truyền vào JSX (Badge, div, list) mà `<p>` không được chứa hợp lệ. Ưu tiên bọc bằng `<div>`
  trừ khi bản thân component đã ép kiểu `value` về `string`/`ReactNode` thuần văn bản; và khi
  review code hiển thị dữ liệu tuỳ ý, luôn tự hỏi phần tử bọc ngoài có hợp lệ với MỌI loại nội
  dung caller có thể truyền vào hay không, chứ không chỉ với case đầu tiên mình test bằng mắt.

## [2026-08-20] container tool — `cargo check` on Linux CAN be unblocked by installing GTK/WebKit dev libs as root
- Nguyên nhân: một entry log trước đó (redis-tool, cùng ngày) khẳng định "sandbox này không
  dựng được toàn bộ Tauri app trên Linux vì thiếu GTK/WebKit system libs" và né tránh bằng
  cách viết crate scratch riêng ngoài `src-tauri`. Khi thêm tính năng mới cho container tool
  (multi-select bulk actions, compose "Down", sort cột, mở rộng `~` cho socket path trong
  `container_tool.rs`), `cargo check` thất bại ngay ở bước build `gdk-sys` với lỗi pkg-config
  không tìm thấy `gdk-3.0`.
- Số lần thử: 1/1 — trước khi chấp nhận lại giới hạn "không compile được", đã thử
  `apt-get install -y libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev
  librsvg2-dev libsoup-3.0-dev` (session chạy với uid=0/root, có `apt-get`/`sudo`) trước khi
  bỏ cuộc.
- Kết quả: Đã fix — `cargo check` compile sạch toàn bộ crate (kể cả `container_tool.rs`,
  `redis_tool.rs`, `rabbit.rs`, `kafka.rs`, ...) không còn lỗi/cảnh báo.
- Cách fix: cài các Tauri Linux build deps chuẩn (GTK3, WebKit2GTK 4.1, libayatana-appindicator3,
  librsvg2, libsoup-3.0) bằng `apt-get` trước khi chạy `cargo check`/`cargo build`. `npm run
  build` (frontend) không cần bước này — nó luôn chạy được độc lập.
- Bài học chung: đừng coi một giới hạn môi trường ghi trong log trước là vĩnh viễn đúng cho
  mọi session — nếu session hiện tại chạy quyền root và có `apt-get`, hãy thử cài system
  dependency còn thiếu (chi phí một lần cài, ~1-2 phút) trước khi né tránh bằng cách không
  compile-test code Rust thật. Xác minh bằng compile thật luôn đáng tin hơn đọc code tĩnh,
  đặc biệt với thay đổi Rust có thể có lỗi type/borrow không lộ ra khi chỉ đọc diff.

## [2026-08-14] api-client — placeholder/hint rendering broken across CodeSurface editors
- Nguyên nhân: `CodeSurface` (`code-editor-base.tsx`, dùng cho JsonEditor/JavaScriptEditor/
  TextEditor — tức Body JSON, Script pre/post-request, Tests, GraphQL query/variables) tự vẽ
  placeholder bằng một `<div>` absolutely-positioned (`left-9 top-2`) đè lên editor, thay vì
  dùng extension `placeholder()` có sẵn của CodeMirror. Hệ quả: (1) placeholder nhiều dòng
  (vd body JSON `'{\n  "key": "value"\n}'`, script snippet có `\n`) bị whitespace-normal của
  div gộp hết `\n` thành khoảng trắng, hiện thành một dòng dính chữ; (2) vị trí `left-9`
  đoán mò không khớp với vị trí caret thật của CodeMirror (đặc biệt khi có lint gutter chiếm
  thêm chỗ), nên khi field trống và đang focus, placeholder giả và caret thật chồng lên nhau
  lệch nhau, nhìn như chữ bị vỡ/đè lên nhau. Cùng lúc đó, `jsonParseLinter()` (dùng cho
  JsonEditor) coi document rỗng ("") là JSON không hợp lệ, nên field JSON trống — chưa gõ gì
  — đã hiện marker lỗi đỏ ở gutter ngay từ đầu, cộng dồn vào cảm giác "vỡ layout". Trong khi
  đó `InlineCodeField` (URL bar) đã làm đúng bằng `placeholder()` thật của
  `@codemirror/view` — hai cơ chế implement khác nhau cho cùng một khái niệm "placeholder"
  trong cùng codebase, một cái đúng một cái tự chế, không ai đối chiếu.
- Số lần thử: 1/5
- Kết quả: Đã fix
- Cách fix: bỏ hẳn `<div>` placeholder tự chế trong `CodeSurface`, dùng
  `placeholder as cmPlaceholder` từ `@codemirror/view` (giống hệt `InlineCodeField`), thêm
  style `.cm-placeholder` dùng chung vào `codeTheme()` (`code-theme.ts`) để mọi editor nhất
  quán. Bọc `jsonParseLinter()` trong `code-editor.tsx` để trả về `[]` khi
  `view.state.doc.length === 0`, tránh báo lỗi trên field JSON còn trống.
- Bài học chung: khi một component "tự chế" lại một cơ chế mà thư viện cốt lõi (ở đây là
  CodeMirror) đã cung cấp sẵn (placeholder, gutter, v.v.), luôn có nguy cơ nó bỏ sót các case
  thư viện đã xử lý đúng (multi-line, alignment với caret thật, resize theo nội dung...).
  Nếu trong cùng codebase đã có một chỗ khác dùng đúng cơ chế gốc của thư viện cho cùng một
  nhu cầu (ở đây là `InlineCodeField`), đó là tín hiệu mạnh nên đối chiếu và thống nhất theo
  cách làm đúng thay vì giữ bản tự chế.

## [2026-08-14] api-client — sandbox worker "degraded" state was permanent for the whole session
- Nguyên nhân: `scriptHost.ts`'s `getWorker()` cached `workerUsable = false` forever after a
  single `Worker` construction/load failure (a transient bundling hiccup, a CSP block, a
  browser quirk — anything, one-shot). Every script after that point — including a genuine
  infinite loop — ran unsandboxed on the main thread with no timeout/interrupt for the rest
  of the session, since a synchronous loop can only be stopped by `Worker.terminate()`.
- Số lần thử: 1/5
- Kết quả: Đã fix
- Cách fix: added a 30s reprobe window (`REPROBE_INTERVAL_MS`) — `workerUsable === false` is
  now re-checked periodically instead of being final; `getWorker()` retries construction once
  the window elapses. Also exposed `isScriptSandboxDegraded()`/`subscribeSandboxStatus()` so
  the UI (`StatusBar.tsx`) can show a visible warning while running unsandboxed, instead of the
  degradation being silent.
- Bài học chung: any "if X fails once, disable the safety mechanism for the rest of the
  session" pattern is a latent single-point-of-failure — a one-time construction/load failure
  is not evidence the resource will never work again. Prefer a bounded retry/reprobe window,
  and if the safety mechanism can't be restored, at least surface that fact in the UI rather
  than letting the degradation be invisible.

## [2026-08-14] api-client — activeEnvId not scoped to the active collection could silently apply the wrong (or no) variables
- Nguyên nhân: `store.ts` kept a single global `activeEnvId`; nothing cleared or re-validated
  it when the user switched to a request in a different collection, so a collection-A-scoped
  environment could stay "active" while sending requests in collection B — `executeRequest`
  would happily substitute {{}} tokens from an environment that had nothing to do with the
  request being sent, with no indication in the UI that anything was off.
- Số lần thử: 1/5
- Kết quả: Đã fix
- Cách fix: `store.ts`'s `activeEnv` memo now resolves to `null` (not the mismatched
  environment) whenever the selected environment is scoped to a collection different from
  `activeCollectionId`; the raw selection (`activeEnvId`/`selectedEnv`) is preserved so the UI
  can still show it. `RequestTabs.tsx` surfaces this as a warning icon + an "Inactive here"
  group in the environment picker instead of leaving the mismatch invisible.
- Bài học chung: when a single piece of global state (like "the active X") interacts with a
  second piece of state that can independently change scope (like "the active collection"),
  always ask what happens when they drift apart — silently keeping the stale selection "active"
  and never re-validating it against the new scope is an easy, easy-to-miss trap.

## [2026-07-11] onboarding-flow — 2 dialog tự mở chồng nhau ở lần cài mới
- Nguyên nhân: `OnboardingFlow` (global, tự hiện cho user mới) và `ToolGuideModal` per-tool
  "what's new" (tự hiện khi mở 1 tool lần đầu) đều lắng nghe điều kiện độc lập nhau. Với
  user cài mới, cả 2 điều kiện đúng cùng lúc ngay ở lần render đầu tiên → 2 Radix Dialog
  chồng lên nhau (2 lớp overlay, focus-trap rối).
- Số lần thử: 1/5
- Kết quả: Đã fix
- Cách fix: thêm điều kiện chặn ở `useEffect` auto-show per-tool guide trong `AppContent`
  (`src/App.tsx`) — không tự mở guide per-tool khi `useOnboarding().show === true`; effect
  phụ thuộc thêm vào `onboardingShowing` nên tự chạy lại ngay khi onboarding đóng.
- Bài học chung: khi có ≥2 cơ chế "tự mở dialog theo điều kiện riêng" trong cùng 1 app,
  luôn phải rà lại kịch bản chúng đúng đồng thời (đặc biệt ở trạng thái "mới nhất" — cài
  mới, lần đầu — vì đó là lúc nhiều điều kiện "lần đầu" cùng true nhất).

## [2026-07-11] onboarding-flow — pre-check tool bị stale khi reopen từ Settings
- Nguyên nhân: `OnboardingFlow` là component mount 1 lần duy nhất cho vòng đời app (không
  unmount/remount theo `show`), nhưng state `selected`/`step` lại được khởi tạo bằng
  `useState(() => ...)` — chỉ chạy ở lần mount đầu tiên. Mở lại từ Settings sau khi user đã
  đổi feature toggle không làm state này refresh, và step luôn kẹt ở giá trị cũ (vd 'done'
  nếu vừa hoàn tất lần trước).
- Số lần thử: 1/5
- Kết quả: Đã fix
- Cách fix: thêm `useEffect` phụ thuộc `[show]` để re-sync `step` (nhảy thẳng 'tools' nếu
  `completed === true`, tức đây là lần reopen chứ không phải lần đầu) và `selected` (tính
  lại từ `isFeatureEnabled`/`isFavorite` hiện tại) mỗi khi dialog chuyển sang `show === true`.
- Bài học chung: với component "singleton" mount suốt vòng đời app nhưng có UI dạng
  dialog ẩn/hiện nhiều lần (không unmount), KHÔNG dùng lazy initializer của `useState` cho
  state cần tươi mỗi lần mở lại — phải dùng `useEffect` theo dõi tín hiệu "vừa mở" để re-sync.

## [2026-08-14] diff-tool — phím tắt nhảy chunk (Alt+↑/↓) không bao giờ chạy
- Nguyên nhân: `DiffMergeView.tsx` tự bind `keymap.of([{key:'Alt-ArrowDown', run: goToNextChunk}, ...])`
  để nhảy giữa các đoạn thay đổi, nhưng `codemirror`'s `basicSetup` (được include TRƯỚC
  keymap này trong mảng extensions) đã sẵn bind `Alt-ArrowUp/Down` cho `moveLineUp`/
  `moveLineDown` qua `@codemirror/commands`'s `defaultKeymap`. CodeMirror duyệt các
  `keymap.of(...)` theo đúng thứ tự xuất hiện trong extensions array (cùng precedence) —
  binding liệt kê trước thắng, nên `moveLineUp/Down` luôn chạy trước và "nuốt" mất phím,
  `goToNextChunk`/`goToPreviousChunk` không bao giờ được gọi tới dù code hoàn toàn hợp lệ
  và build/tsc pass sạch (bug loại này build không bắt được, chỉ lộ ra khi bấm thử tay).
- Số lần thử: 1/5 (phát hiện qua rà soát chủ động `basicSetup`'s source, không phải qua bug
  report — session trước đó ship code này mà không biết đã có xung đột).
- Kết quả: Đã fix
- Cách fix: đổi phím sang `F7`/`Shift-F7` (không đụng bất kỳ binding nào khác trong
  `basicSetup`/`@codemirror/commands`/`@codemirror/search`), đồng thời ghi lại bảng đầy đủ
  các phím `basicSetup` đã chiếm sẵn vào `docs/ai/CLAUDE.md` để tránh lặp lại.
- Bài học chung: trước khi tự bind một phím tắt mới vào bất kỳ editor nào dùng
  `codemirror`'s `basicSetup` (hầu hết editor trong app này), PHẢI kiểm tra
  `defaultKeymap`/`searchKeymap`/`closeBracketsKeymap`/`foldKeymap`/`completionKeymap`/
  `lintKeymap` xem phím đó đã bị chiếm chưa — basicSetup bao gồm nhiều hơn vẻ ngoài của nó
  (toggle comment, move/duplicate line, select-next-occurrence, delete line, jump-matching-
  bracket, search panel đều đã có sẵn). Loại conflict này im lặng hoàn toàn: không lỗi
  runtime, không lỗi build, editor vẫn "hoạt động" — chỉ là chạy nhầm lệnh khác, nên
  reviewer/AI code review dựa trên đọc code tĩnh rất dễ bỏ sót, phải test tay bằng phím
  thật hoặc đọc kỹ thứ tự extensions + tài liệu upstream.

## [2026-08-20] redis-tool — serde internally-tagged enum panics at runtime (not compile time) on a tuple/newtype variant of a primitive
- Nguyên nhân: `redis_tool.rs`'s `RedisReply` enum (mirrors `redis::Value` for the CLI Console
  và key-editor mutations, gửi qua Tauri IPC dưới dạng JSON) ban đầu dùng
  `#[serde(tag = "kind")]` (internally tagged) với các variant kiểu tuple chứa giá trị nguyên
  thủy — `Int(i64)`, `Bulk(String)`, `Array(Vec<RedisReply>)`, `Error(String)`. `cargo check`
  compile sạch không báo lỗi gì. Chỉ khi thực sự serialize (`serde_json::to_string`) mới panic
  runtime: `"cannot serialize tagged newtype variant RedisReply::Int containing an integer"`.
  Lý do: serde's internally-tagged representation yêu cầu nội dung mỗi variant phải tự
  serialize thành JSON object (map) để gắn thêm field tag vào — một variant tuple chứa
  primitive/String/Vec thì không serialize ra object được, nên serde từ chối ở runtime thay vì
  báo lỗi ở compile time (derive macro không biết trước output shape của field type).
- Số lần thử: 1/5 (phát hiện chủ động bằng cách viết crate scratch riêng ngoài `src-tauri` để
  compile-test logic Redis thật — sandbox này không dựng được toàn bộ Tauri app trên Linux vì
  thiếu GTK/WebKit system libs — và viết `#[test]` gọi `serde_json::to_string` thật cho từng
  variant trước khi tin tưởng shape JSON khớp với type TypeScript phía frontend).
- Kết quả: Đã fix
- Cách fix: đổi sang adjacently-tagged: `#[serde(tag = "kind", content = "data")]` — hoạt động
  với MỌI variant shape (tuple, newtype primitive, struct), ra `{"kind":"Int","data":5}` thay
  vì lỗi. Đồng thời phát hiện thêm: `#[serde(rename_all = "camelCase")]` đặt ở CẤP ENUM chỉ đổi
  tên variant tag (`String` → `"string"`), KHÔNG tự động áp dụng xuống field bên trong struct
  variant (`ttl_ms` vẫn ra `"ttl_ms"`, không phải `"ttlMs"`) — phải thêm `rename_all` riêng cho
  từng struct variant (`KeyValue::String { .. }`, `::Hash { .. }`, v.v.) mới đổi được tên field.
  Verify cả hai bằng test thật (`serde_json::to_string`) trước khi khớp type TS, không suy đoán
  từ đọc doc.
- Bài học chung: derive `Serialize` compile được KHÔNG có nghĩa là serialize được — với enum
  gắn tag (internally/adjacently tagged) và với `rename_all`, chỉ có chạy thật
  `serde_json::to_string` trên từng variant mới lộ ra shape JSON thật. Khi Rust struct/enum có
  tag phải khớp 1-1 với type ở phía TypeScript/frontend (Tauri IPC, hay bất kỳ ranh giới JSON
  nào), luôn viết một test nhỏ in ra JSON thật của từng variant trước khi viết type phía kia,
  thay vì đoán theo tên field/derive attribute.

## [2026-09-15] artifact_installer.rs — serde tagged enum không tự "mặc định biến thể X khi thiếu tag" cho backward compat
- Nguyên nhân: cần đọc được CẢ `index.json` cũ (mảng phẳng `InstalledPluginRecord`, không có
  trường phân biệt nào) LẪN `index.json` mới (`InstalledArtifactRecord`, internally-tagged
  `#[serde(tag = "kind")]`, hai biến thể `Plugin`/`Service`) — mà một bản ghi cũ thiếu hẳn
  trường `kind`. `#[serde(tag = "kind")]` của serde derive yêu cầu trường tag PHẢI có mặt để
  chọn biến thể; không có cách khai báo "vắng tag thì mặc định biến thể Plugin" bằng attribute
  thuần, kể cả kết hợp `#[serde(default)]` (default chỉ áp dụng cho FIELD bên trong một biến thể
  đã được chọn, không áp dụng cho việc CHỌN biến thể).
- Số lần thử: 1/5 (subagent tauri-react-engineer nhận diện đúng giới hạn ngay từ đầu, không thử
  attribute trước khi viết Deserialize tay).
- Kết quả: Đã fix
- Cách fix: viết `impl<'de> Deserialize<'de> for InstalledArtifactRecord` thủ công — deserialize
  trước vào `serde_json::Value` trung gian, `.get("kind")` rồi `.unwrap_or("plugin")`, sau đó mới
  `serde_json::from_value` vào đúng biến thể. `Serialize` vẫn dùng derive bình thường (chiều ghi
  luôn ghi tường minh `kind`, không cần custom). Test bắt buộc dùng ĐÚNG hình dạng JSON mà code
  cũ (`plugin_installer.rs`) thật sự ghi ra (`serde_json::to_string_pretty` từ type cũ), không
  phải JSON gõ tay — vì migration test dùng dữ liệu tự bịa dễ khớp "tình cờ" mà bỏ sót một field
  thật sự tồn tại trong dữ liệu người dùng.
- Bài học chung: serde's tagged-enum derive luôn giả định trường tag CÓ MẶT và hợp lệ. Bất cứ khi
  nào một schema có tag phải đọc ngược được dữ liệu cũ TỪ TRƯỚC KHI có tag (di trú thêm một
  discriminator vào một danh sách/enum đã tồn tại), câu trả lời gần như chắc chắn là
  `impl Deserialize` thủ công qua `serde_json::Value` trung gian, không phải cố ép bằng attribute
  — và luôn seed test bằng bytes do CHÍNH code cũ tạo ra, không phải JSON viết tay theo trí nhớ
  về hình dạng của nó.

## [2026-11-02] editor_fs.rs — `create_dir_all` đi xuyên symlink có sẵn, tạo thư mục bên ngoài workspace trước khi kịp kiểm tra
- Nguyên nhân: lệnh tạo file lồng nhau (`a/b/c.txt`, như VS Code) ban đầu ghép đường dẫn từ
  các component đã validate (không `..`, không `/`), gọi `std::fs::create_dir_all(parent)`
  rồi MỚI canonicalize `parent` để kiểm tra nằm trong root. Nếu `a` đã tồn tại sẵn là một
  symlink trỏ ra ngoài root, `create_dir_all` đi theo nó và tạo `b` ở bên ngoài — kiểm tra
  sau đó có trả `denied` thì thư mục ngoài root cũng đã bị tạo rồi. Validate từng component
  là chưa đủ: component sạch vẫn có thể là một symlink có sẵn trên đĩa.
- Số lần thử: 1/5 (bắt được khi tự review trước khi chạy test; thêm test
  `linkdir/sub/new.txt` khẳng định không có thư mục nào được tạo xuyên qua link).
- Kết quả: Đã fix
- Cách fix: tạo từng cấp một. Với mỗi component trung gian: nếu đã tồn tại thì canonicalize
  và kiểm tra containment (và phải là thư mục) TRƯỚC khi đi tiếp; nếu chưa có thì
  `create_dir` đúng một cấp. Lá (file/thư mục mới) tạo bằng `create_new`/`create_dir` để
  không ghi đè.
- Bài học chung: với mọi ranh giới "chỉ được đụng bên trong thư mục X", kiểm tra phải đứng
  TRƯỚC mọi side effect, ở từng bước mà hệ điều hành có thể đi theo symlink. Các hàm tiện ích
  "làm cả chuỗi" (`create_dir_all`, `remove_dir_all` trên đường dẫn đã resolve, `copy` đệ
  quy) gộp nhiều bước resolve lại thành một — không có chỗ chen kiểm tra vào giữa. Kiểm tra
  sau khi gọi chỉ phát hiện, không ngăn được.

## [2026-11-02] tooling — thêm plugin mới làm đỏ 3 test đếm + 1 test trùng tên khác hoa/thường
- Nguyên nhân: (1) `src/fileNameCase.test.ts` cấm hai module chỉ khác hoa/thường —
  `editor/QuickOpen.tsx` (component) cạnh `editor/quickOpen.ts` (ranking) vỡ trên macOS/Windows
  vốn không phân biệt hoa thường. (2) Ngoài `registry.test.ts` (bảng pin), số plugin còn bị
  khoá cứng ở `platform/registry.installer.test.ts` (`expect(before).toBe(N)`) và số mục
  sidebar ở `lib/toolGroups.test.ts` (`toHaveLength(N)`).
- Số lần thử: 1/5
- Kết quả: Đã fix (đổi `quickOpen.ts` → `fileRanking.ts`; tăng hai con số; thêm plugin vào bốn
  bảng pin của `registry.test.ts`).
- Ghi chú môi trường: `cargo check` toàn crate trên Linux cần `libwebkit2gtk-4.1-dev`
  `libgtk-3-dev` `librsvg2-dev` `libsoup-3.0-dev`, một thư mục `dist/` tồn tại (macro
  `generate_context!` kiểm `frontendDist`), và placeholder
  `src-tauri/binaries/devtool-svc-echo-<triple>` (build.rs chỉ tự tạo placeholder cho
  `devtool-mcp-server`). Code Rust thuần (không kiểu Tauri) như `editor_fs.rs` có thể test
  nhanh bằng một crate tạm `#[path = ".../editor_fs.rs"] mod editor_fs;`.
- Bài học chung: thêm plugin = chạy TOÀN BỘ `npx vitest run`, không chỉ test của plugin —
  repo có nhiều test "đếm/pin" cố ý đỏ khi tập plugin đổi. Và đặt tên file component khác hẳn
  tên module logic cùng thư mục (`QuickOpen.tsx` + `fileRanking.ts`), đừng chỉ khác chữ hoa.

## [2026-11-02] guard tests — `motion.test.tsx` không thấy file mới cho tới khi commit; focus vào editor đang `hidden` bị nuốt
- Nguyên nhân: (1) test "mọi `ring-[3px]` đi kèm `ring-focus`" lấy danh sách file bằng
  `git ls-files`, nên file **chưa được `git add`** bị bỏ qua hoàn toàn: lần đầu chạy toàn bộ
  suite (file còn untracked) xanh, sau khi commit mới đỏ vì `Explorer.tsx` có một
  `ring-2 ring-focus` (đếm 1 width vs 2 color). (2) ⌘N lần đầu (chưa có tab nào) gọi
  `view.focus()` ngay khi tạo tab — lúc đó container của CodeMirror vẫn đang `hidden`
  (`display: none`) vì React chưa render lại, focus vào phần tử ẩn không có tác dụng, chữ gõ
  ngay sau đó rơi mất. Chỉ lộ ra qua ảnh chụp Playwright (tab đầu không có chữ), test jsdom
  không bắt được.
- Số lần thử: 1/5 mỗi lỗi
- Kết quả: Đã fix (`ring-[3px] ring-focus` cho ô nhập tên; `store.focusEditor()` focus trong
  `requestAnimationFrame`).
- Bài học chung: (1) chạy lại toàn bộ `npx vitest run` SAU `git add -A` — guard dựa trên
  `git ls-files` âm thầm bỏ qua file mới. (2) Bất cứ thao tác DOM nào (focus, scroll, đo kích
  thước) ngay sau một thay đổi state làm phần tử từ ẩn thành hiện phải chờ tới sau lần render
  (rAF / effect), không làm đồng bộ trong handler. Kiểm tra luồng bàn phím thật bằng trình
  duyệt thật, không chỉ jsdom.

## [2026-11-03] Text Editor — đường kẻ thụt lề (`@replit/codemirror-indentation-markers`) có trong DOM nhưng không hiện
- Nguyên nhân: package vẽ marker bằng `.cm-indent-markers::before` với `z-index: -1`. `.cm-line`
  chỉ `position: relative` (không tạo stacking context), nên pseudo-element rơi xuống stacking
  context gần nhất phía trên — ở tận khung app — và bị nền `bg-bg` của pane editor (nằm giữa)
  vẽ đè lên. Computed style hoàn toàn đúng (gradient, màu, kích thước), chỉ là bị che.
  Thêm nữa, truyền `var(--…)` làm màu cho package cũng hỏng âm thầm: nó nối màu vào chuỗi
  gradient và có màu mặc định riêng cho light (`#F0F1F2`, gần như trùng nền sáng của app).
- Số lần thử: 2/5 (lần 1 chỉ đổi màu, vẫn không thấy; lần 2 soi `getComputedStyle(el, '::before')`
  + chụp phóng to mới thấy là bị che).
- Kết quả: Đã fix — `EditorView.baseTheme({ '.cm-content': { isolation: 'isolate' } })` tạo
  stacking context trong suốt ngay trên các dòng; màu dùng giá trị literal của VS Code
  (`#d3d3d3`/`#939393` light, `#404040`/`#707070` dark).
- Bài học chung: phần tử `z-index` âm chỉ hiện nếu không có nền nào nằm giữa nó và stacking
  context của nó — khi nhúng extension CodeMirror (hay bất kỳ widget nào) dùng `z-index: -1`
  vào layout có nhiều lớp nền, luôn tạo `isolation: isolate` ở container gần nhất. Khi "style
  đúng mà không thấy", kiểm tra stacking context và chụp ảnh phóng to trước khi đổi màu/kích
  thước. (Cùng phiên: `tsc` của `npm run build` kiểm cả file `*.test.ts` — vitest chạy xanh
  không có nghĩa build xanh; plugin XML của Prettier mặc định không re-indent gì vì
  `xmlWhitespaceSensitivity: 'strict'`.)

## [2026-11-03] tests — `@codemirror/merge` trong jsdom ném `textRange(...).getClientRects is not a function`
- Nguyên nhân: `MergeView` (dùng cho xem diff snapshot của Local History) đo hình học của
  `Range` ngay khi dựng; jsdom không cài `Range.prototype.getClientRects` /
  `getBoundingClientRect`. Lỗi bắn từ callback đo của CodeMirror nên hiện thành log lỗi chứ
  không làm test đỏ ngay — dễ bị bỏ qua cho tới khi nó biến thành "unhandled error".
- Số lần thử: 1/5
- Kết quả: Đã fix trong `WorkspaceEditor.test.tsx` bằng stub hai hàm đó (cùng chỗ stub
  `scrollIntoView`).
- Bài học chung: component nào dựng editor CodeMirror phức tạp (merge view, tooltip, panel) trong
  test jsdom thì cần stub geometry của cả `Element` lẫn `Range`; đọc kỹ stderr của vitest kể cả
  khi số test xanh. (Cùng phiên: `codecMcpBridge.decryptError.test.ts` đỏ một lần khi chạy cả
  suite rồi xanh 5/5 khi chạy riêng và xanh ở lần chạy suite kế tiếp — test có sẵn, phụ thuộc
  ciphertext ngẫu nhiên của crypto-js, không liên quan thay đổi editor.)

## [2026-11-03] CI — SonarCloud quality gate đỏ vì "Reliability D / Security C on New Code" dù không có bug thật nghiêm trọng
- Nguyên nhân: quality gate của repo đòi rating **A** cho Reliability và Security trên code mới,
  và với rating theo impact của SonarCloud, A nghĩa là **không có issue nào** thuộc loại đó, ở bất
  kỳ mức độ nào. Một `Math.random()` làm fallback tạo id (không phải bí mật) đủ để Security
  xuống C; các issue "reliability" nhẹ như hàm `async` không có `await` (S7503), `sort()` không
  hàm so sánh (S2871 — mức HIGH, kéo xuống D), regex có thể backtrack (S8786), phần tử có
  `onClick` mà không có phím tương ứng (S1082/S6848) cộng lại thành D. Issue maintainability
  (độ phức tạp, props readonly…) không nằm trong gate.
- Số lần thử: 1/5 (lấy danh sách bằng API công khai
  `https://sonarcloud.io/api/issues/search?componentKeys=DianaSensei_developer-desktop-utils&pullRequest=<n>&impactSoftwareQualities=RELIABILITY,SECURITY`, sửa hết 43 issue, gate xanh ở lần quét kế tiếp).
- Kết quả: Đã fix (xem commit "fix SonarCloud reliability and security findings").
- Bài học chung: trước khi mở PR lớn trong repo này, coi các mẫu sau là lỗi luôn: `Math.random`
  ở bất cứ đâu dính tới id/khoá (dùng `crypto`), `async` không `await` (trả `Promise` tường minh),
  `sort()` không comparator, regex có lượng từ lồng/chồng lấn hay `\s` dưới cờ `/m` (giới hạn độ
  dài, tách mẫu, hoặc quét tay), phần tử không phải nút mà nhận click (thêm role + tabIndex + phím).
  Lọc API theo `impactSoftwareQualities` để chỉ thấy đúng những gì làm gate đỏ.

## [2026-11-03] CI — PR xanh hết check vẫn "blocked": CodeQL thiếu một cấu hình vì job theo ngôn ngữ bị skip trên PR
- Nguyên nhân: `codeql.yml` chỉ chạy từng ngôn ngữ (`actions` / `javascript-typescript` / `rust`)
  khi PR có sửa file của ngôn ngữ đó. Code scanning so PR với **mọi cấu hình (category) đang có
  trên main** — main luôn có đủ 3 vì push lên main chạy hết. PR không sửa `.github/` thiếu
  `/language:actions` → check "CodeQL" ra **neutral** ("1 configuration not found") → luật
  code scanning trong ruleset không đánh giá được → PR `mergeable_state: blocked`, auto-merge
  không bao giờ chạy; #204, #207, #208 đều phải merge tay bằng quyền owner.
- Số lần thử: 1/5 (đối chiếu check run CodeQL neutral giống hệt nhau ở #204/#207/#208).
- Kết quả: Đã fix — bỏ job `changes` và các `if:` lọc theo ngôn ngữ; cả 3 job phân tích chạy
  trên mọi PR (vẫn giữ `paths-ignore` cho docs).
- Bài học chung: khi code scanning là luật bắt buộc để merge, **đừng tối ưu bằng cách bỏ bớt
  ngôn ngữ trên PR** — tập cấu hình của PR phải bằng tập trên nhánh đích. Một check "neutral"
  của CodeQL trên PR là dấu hiệu sẽ bị chặn merge, không phải "bỏ qua được". (Còn để ý: PR chỉ
  sửa tài liệu không kích hoạt workflow vì `paths-ignore`; nếu một PR như vậy cũng bị chặn thì
  cần chạy CodeQL cả khi chỉ đổi docs.)

## [2026-11-03] Time Tracker — nhắc việc chạy toàn app nhưng không được ghi task sau lưng tab đang mở
- Nguyên nhân (thiết kế, bắt trước khi thành bug): `TaskReminders` mount ở `App.tsx` để nhắc
  việc kêu dù đang ở tool nào, nên đọc task thẳng từ storage. Nút "Xong" trên thẻ nhắc nếu ghi
  storage trực tiếp sẽ bị `ClockifyProvider` (nếu đang mount) ghi đè ở lần sửa kế tiếp:
  `usePersistentState` giữ bản trong bộ nhớ và không đồng bộ giữa các instance.
- Cách làm: `clockify/taskBus.ts` — provider đăng ký handler khi mount; runtime gọi
  `completeTaskInSuite(id)`, chỉ tự ghi storage khi không có suite nào mount. Provider phát
  `emitTasksChanged()` sau mỗi lần ghi để runtime đọc lại ngay (không chờ poll 30s). "Mở" từ
  thẻ nhắc đi qua `requestOpen()` + `peekPendingOpen()` (đọc trong render không tiêu thụ, effect
  mới `take`) vì StrictMode gọi initializer của `useState` hai lần.
- Đồng thời: board Tasks dùng pointer events chứ không HTML5 drag (xem mục 2026-09-13 —
  Tauri nuốt mọi drag HTML5 trong webview). Bản đầu viết bằng `draggable`/`onDrop`, test jsdom
  xanh, sẽ hỏng trên app thật; sửa trước khi commit nhờ đọc log này.
- Bài học chung: state bền mà hai nơi cùng giữ (một tool + một runtime nền) phải có đúng MỘT
  người ghi; nơi còn lại chỉ đọc và nhờ người ghi qua một kênh nhỏ.

## [2026-11-03] Shell — thanh tab workspace không cuộn, tab đang mở + nút "+" bị đẩy ra ngoài màn hình
- Nguyên nhân: header web (`App.tsx`, nhánh `!showMergedTitlebar`) bọc `WorkspaceBar` trong
  `div.flex.items-center` KHÔNG có `min-w-0`. Flex item mặc định `min-width: auto` nên không co
  nhỏ hơn nội dung: danh sách tab (`overflow-x-auto`) rộng bằng toàn bộ tab (1442px trong cửa
  sổ 1400px), không bao giờ cuộn, logic "cuộn tab đang mở vào tầm nhìn", fade hai mép và menu
  "tất cả tab" không bao giờ kích hoạt; tổ tiên `overflow-hidden` cắt mất tab cuối, nút "+" và
  nút trợ giúp. jsdom không layout nên test không thể bắt.
- Cách fix: nhóm trái `min-w-0 flex-1`, nhóm phải `shrink-0`. Kiểm bằng Playwright: mở 11 tool,
  đo `clientWidth` của tablist và từng tổ tiên.
- Bài học chung: một `overflow-x-auto` chỉ cuộn khi MỌI tổ tiên flex giữa nó và phần tử có độ rộng
  xác định đều có `min-w-0` (hoặc `overflow` khác `visible`). Khi thanh cuộn ngang "không chạy",
  đi ngược cây đo `clientWidth` để tìm mắt xích đầu tiên rộng hơn cha.
- Cùng đợt: tab workspace vẫn kéo-thả bằng HTML5 `draggable` (không chạy trong Tauri, xem
  2026-09-13) → chuyển sang pointer events như Explorer/board Tasks.

## [2026-11-03] Shell — giữ tool sống qua tab (ToolHost): bẫy listener toàn cục và URL của tool nền
- Bối cảnh: trước đây mỗi lần điều hướng là unmount tool (ExperimentalGate và vài tool còn dựa
  vào điều đó). Chuyển sang giữ mount các tab đang mở (ẩn bằng `hidden`) để làm việc song song.
- Bẫy 1 — listener `window` của tool nền vẫn chạy: ⌘S của Text Editor đang ẩn sẽ lưu file khi
  người dùng ở JSON; ⌘V quick-paste của mọi tool ẩn đều nhận paste. Fix: `ToolActivityContext`
  + `useToolActiveRef()`; hook dùng chung (`useQuickPaste`, `useInputHistory`, `useImagePaste`,
  `ToolHeaderActions`) tự kiểm; 6 tool có listener riêng thêm guard. `data-claims-shortcuts` của
  API Client (đánh dấu bằng DOM) cũng chỉ bật khi active, nếu không ⌘1–9 chết ở mọi tool khác.
- Bẫy 2 — `useSearchParams` của tool nền đọc URL của tool đang ở trước. Fix: mỗi tool render qua
  `<Routes location={vịTríCuốiCủaNó}>`; về lại tool bằng đường dẫn trơn (sidebar) thì khôi phục
  query cũ (`/base64` → `/base64?tab=jwt`).
- Bẫy 3 — React không "dời" được một cây con giữa hai khung split mà không remount. Fix: mọi tool
  là anh em trong MỘT hàng flex; vào khung trái/phải/ẩn chỉ đổi `order`/`flex-basis`/`hidden`.
- Bài học chung: khi đổi một giả định vòng đời ("điều hướng = unmount"), grep mọi
  `window.addEventListener`, `document.querySelector` và `useSearchParams` — đó là nơi code ngầm
  dựa vào giả định cũ.

## [2026-11-04] Responsive — breakpoint viewport sai khi tool nằm trong khung split view
- Bối cảnh: yêu cầu "app và mọi tool phải responsive". Audit tự động (Playwright: mọi tool ×
  1280/1024/800×600/640/390, đo phần tử vượt mép khung tool mà không nằm trong vùng cuộn ngang)
  tìm ra: tab Encode·Hash·Encrypt tràn ở ≤1024, nút/thanh công cụ tràn ở 390, và nhiều tool hai
  cột/sidebar cố định bị bóp méo (không tràn nên audit tràn không bắt — phải xem ảnh).
- Bẫy: tool dùng `sm:/md:/lg:` (viewport). Từ khi có split view, một tool chỉ được nửa cửa sổ
  nhưng breakpoint vẫn tính theo cửa sổ → bố cục "rộng" trong khung hẹp. Fix: `@container` trên
  wrapper tool (ToolHost) + đổi 37 chỗ sang container variant (`sm→@lg`, `md→@2xl`, `lg→@4xl`,
  `xl→@6xl`, trừ hao sidebar). Ngoại lệ: dialog/popover portal ra `body` không có container cha —
  container variant ở đó KHÔNG BAO GIỜ khớp, nên giữ breakpoint viewport (PipelineTemplateBar).
- Gốc rễ chung hơn: `SplitPane` tự xếp dọc khi hẹp, `Segmented` tự cuộn ngang, `SettingRow` tự xuống
  dòng — sửa ở component dùng chung bao được nhiều tool một lúc hơn là vá từng tool.
- Bài học: audit "tràn" chỉ bắt được một nửa; layout bị bóp (cột 120px chữ xuống từng từ) phải
  nhìn ảnh. Ghép ảnh thành contact sheet (PIL) để duyệt 20+ tool một lượt.

## [2026-12-22] UI — nút `h-6` vẫn cao 34px: tailwind-merge không biết token tự đặt
- Triệu chứng: khoảng 35 nút "nhỏ" (`<Button size="sm" className="h-6 …">`) vẫn cao 34px, làm header
  của pane cao thấp khác nhau giữa các tool.
- Nguyên nhân: `cn()` dùng `twMerge` mặc định, chỉ biết thang mặc định của Tailwind. `h-ctl`/`h-ctl-lg`
  là token tự đặt nên không bị coi là cùng nhóm với `h-6`; cả hai class cùng ở lại và class đứng sau
  trong file CSS (`.h-ctl`) thắng. `text-dense` cũng bị hiểu nhầm là màu chữ.
- Cách fix: `extendTailwindMerge` khai báo `ctl`, `ctl-lg` (spacing) và `dense` (text) trong
  `src/lib/utils.ts`; test ở `src/lib/cn.test.ts`.
- Bài học chung: thêm token vào `tailwind.config` thì thêm luôn vào `cn()`. Khi `className` truyền vào
  "không ăn", xem class cuối cùng trên phần tử trước khi thêm `!important` hay một class mạnh hơn.
