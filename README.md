# XAUUSD Pro Analyzer · Android 3.10.2 / Chrome 3.10.2

**BTC/USD (Android và Chrome).** Mở BTC/USD từ bảng XAU/USD, chọn M1, M5, M15 hoặc H1. Hai bản dùng chung mã và giá Coinbase spot. Tín hiệu LIMIT có Entry, SL, TP1 và TP2. Trên Android có thể chuyển mức giá sang MT5 để tự nhập lệnh; giá broker có thể khác.

**MT5 PC 3.9.9** bổ sung nhật ký cảnh báo EA và đối chiếu với lịch sử khớp thực của broker. [Tải gói MT5 PC](dist/XAU-Pro-MT5-PC-v3.9.9.zip) · [Hướng dẫn xem báo cáo](docs/MT5-JOURNAL-3.9.9.md)

**Chọn theo thiết bị.** Để nhận gợi ý ngay trên MT5 Windows, chỉ cần MT5, Node.js 22 trở lên và gói MT5 PC 3.9.9 ở trên. Trên Android, cài [APK 3.10.2](dist/XAU-Pro-v3.10.2.apk). Nếu dùng TradingView trong Chrome, giải nén [tiện ích 3.10.2](dist/XAU-Pro-Chrome-v3.10.2.zip) và chọn **Load unpacked**. [Cấu hình PA + SMC và kết quả backtest](docs/MT5-PA-SMC-3.9.8.md)

Các kết quả thử nghiệm trước đây nằm trong [kho backtest lịch sử](dist/lich-su-backtest.zip). [Báo cáo bản 3.9.1](docs/BAN-GIAO-3.9.1.md)

📘 **Hướng dẫn sử dụng có ảnh chú thích từng phần màn hình:** [docs/HUONG-DAN.md](docs/HUONG-DAN.md)

## 1. Hướng dẫn cài đặt / Nâng cấp lên Chrome, Edge, Brave
1. Giải nén file `dist/XAU-Pro-Chrome-v3.10.2.zip`.
2. Mở trình duyệt truy cập `chrome://extensions/`, bật **Developer mode** (góc trên bên phải).
3. Nếu đã cài từ thư mục dự án này, bấm **Reload** để giữ dữ liệu. Khi cài mới, nhấn **Load unpacked** và chọn thư mục vừa giải nén có `manifest.json`.
4. Mở biểu đồ **XAUUSD** trên TradingView (`/chart/`) và nhấn **F5 (Tải lại trang)** một lần để luồng hook WebSocket gốc của TradingView bắt nến & giá theo từng tick.

Sau mỗi lần sửa code: vào `chrome://extensions/` bấm ↻ (Reload) trên extension, rồi **F5** trang TradingView.

## 2. Dữ liệu real-time
- Giá cập nhật theo tick. Tuổi báo giá hiện cạnh tên sản phẩm. Sau 10 giây thiếu giá mới, app tạm dừng tín hiệu cho đến khi dữ liệu đồng bộ lại.
- Bảng đa khung hiển thị M1, M5, M15, M30, H1 và H4. Bấm một hàng để xem tín hiệu và các mức của riêng khung đó. Phân tích chạy mỗi giây khi có dữ liệu. Dự báo dùng giá đóng nến cùng khung.
- Điện thoại dùng XAUUSDT có hiệu chỉnh theo spot. Nến H4 được ghép từ H1 theo phiên New York. Mức LIMIT đã chạm hoặc hết hạn được chặn khi lưu. Nếu mất kết nối, nhật ký dùng nến M1 để chấm bù và đánh dấu phần thiếu dữ liệu.

## 3. Luật Price Action scalping (v3.4, mặc định)
Dựa trên phương pháp Price Action (TraderViet / TradingSetupsReview): đọc xu hướng từ trên xuống, chỉ vào lệnh ở vùng giá có mẫu nến xác nhận.
1. **Xu hướng H4 và H1 phải cùng chiều.** Xu hướng xác định bằng đỉnh/đáy swing (HH-HL = tăng, LH-LL = giảm, giá vượt đỉnh/đáy swing gần nhất = "phá đỉnh/đáy") kết hợp EMA20 và độ dốc của nó.
2. **Vị trí:** mẫu nến phải chạm vùng hỗ trợ/kháng cự, đỉnh/đáy swing H1/H4 hoặc khung vào lệnh, EMA20 hoặc số tròn $25.
3. **Mẫu nến (nến đã đóng):** pin bar, nhấn chìm, outside bar, đảo chiều 3 nến, phá vỡ nến hẹp NR4/NR7, hồi 3 nến rồi đi tiếp. Đảo chiều 2 nến, phá vỡ inside bar và nến xu hướng thất bại **chỉ hiển thị để tham khảo** vì lỗ trong backtest.
4. **Vào lệnh bằng BUY STOP / SELL STOP** cách đỉnh/đáy nến tín hiệu một chút: lệnh chỉ khớp khi giá đi đúng hướng. Không khớp sau 2 nến hoặc giá phá SL trước thì hủy.
5. **Rủi ro scalping:** M5 chỉ nhận ATR từ 2 đến dưới 5 USD. SL sau mẫu nến, giữ trong **$5-10** (hẹp hơn $5 thì nới ra $5, cần hơn $10 thì **bỏ kèo**). TP1 = **0,75R trên M5** và 0,9R trên các khung khác, TP2 = 2R, tối đa **$20**. Vẫn chia 2 lệnh như bên dưới.
6. **Bộ lọc chất lượng (v3.7, bật sẵn):** chỉ vào lệnh khi (a) **H1 đủ mạnh**: cả đỉnh-đáy swing lẫn EMA20 dốc cùng chiều lệnh; (b) nến tín hiệu **đóng đúng phía EMA20** của khung vào lệnh (trên EMA20 với lệnh mua); (c) **không phải phiên cuối Mỹ** (12:00-19:00 New York, khoảng 23h-6h sáng VN). Mẫu nến bị lọc vẫn hiện ở lý do kèm câu giải thích.

### Lưu trữ kết quả v3.7 (bộ lọc chất lượng + TP1 0.9R)
> **Đính chính (v3.7.1): con số 60% dưới đây KHÔNG đúng trên giá vàng thật.** Nó đo trên PAXG (token vàng, ít người khớp lệnh). Chạy lại trên **XAUUSDT**, nguồn bám OANDA sát hơn nhiều, cùng luật, 1 năm:
>
> | M5, 20/12/2025 - 10/12/2026 | Kèo | Thắng (TP1) | R/kèo | PF | Sụt tối đa |
> |---|---|---|---|---|---|
> | PAXG | 519 | 60.7% | +0.16R | 1.38 | 9R |
> | **XAUUSDT, luật v3.7** | 481 | **54.9%** | **+0.04R** | 1.08 | **24R** |
> | XAUUSDT, không lọc, TP1 0.9R | 935 | 55.0% | +0.02R | 1.05 | 38R |
> | XAUUSDT, không lọc, TP1 1R (luật v3.6) | 890 | 52.4% | +0.03R | 1.06 | 34R |
>
> Trên vàng thật bộ lọc không nâng tỉ lệ thắng, chỉ giảm một nửa số kèo và giảm sụt vốn. Chia 4 phần theo thời gian: 53%, 58%, 58%, 50% (phần cuối lỗ 0.10R/kèo). Hãy dùng các số này, không dùng bảng PAXG. Chạy lại: `node tools/backtest.mjs --tf 5m --days 355 --one --max-loss-day 2 --source xauusdt`.

Backtest PAXG, spread $0.30, 1 kèo cùng lúc + nghỉ sau 2 lệnh thua/ngày, cách tính thận trọng như bên dưới:

| Khung | Giai đoạn | Kèo đã đóng | Thắng (TP1) | R/kèo sau spread | PF | Sụt tối đa |
|---|---|---|---|---|---|---|
| **M5 v3.7** | 2 năm | 1032 (~42/tháng) | **60.1%** | **+0.14R** | 1.35 | **10R** |
| M5 v3.7 · năm 1 | 12/2024-12/2025 | 497 | 59.4% | +0.13R | | |
| M5 v3.7 · năm 2 | 12/2025-12/2026 | 535 | 60.7% | +0.16R | | |
| M5 v3.6 (không lọc, TP1 1R) | 2 năm | 1851 | 54.6% | +0.07R | 1.15 | 29R |
| M5 có lọc nhưng TP1 1R | 2 năm | 1004 | 57.7% | +0.16R | 1.35 | 10R |
| M1 v3.7 | 60 ngày | 146 | 54.8% | +0.03R | 1.07 | 7R |
| M15 v3.7 | 1 năm | 154 | 51.3% | −0.02R | 0.96 | 20R |

- Tỉ lệ thắng 60% có được nhờ **2 việc**: bộ lọc (54.6% → 57.7%, lợi nhuận/kèo gấp đôi, sụt vốn giảm 3 lần) và **TP1 gần hơn một chút** (0.9R thay 1R: 57.7% → 60.1%, đổi lại mỗi lần thắng ít hơn 10%).
- Chia 8 quý trong 2 năm: thấp nhất 56% (quý đầu, −0.04R), cao nhất 68%. Chuỗi thua dài nhất 9 lệnh. Số kèo giảm khoảng một nửa (~2-3 kèo/ngày giao dịch).
- **Cảnh báo:** bộ lọc được chọn bằng chính 2 năm dữ liệu này (đã kiểm tra từng năm riêng, nhưng cả 2 năm đều được nhìn khi chọn). Thực tế sau này có thể thấp hơn, khoảng 56-58%. Chỉ M5 đạt mức 60%; M15 không cải thiện.

Kết quả luật v3.4-v3.6 (trước bộ lọc), để so sánh. Backtest (PAXG, spread $0.30, vào bằng lệnh stop, khớp bị nhảy giá thì tính theo giá mở, SL và TP cùng một nến thì tính SL):

| Khung | Giai đoạn | Kèo đã đóng | Thắng ≥1:1 | R/kèo sau spread | Lệnh 1:1 | Lệnh 1:2 |
|---|---|---|---|---|---|---|
| **M5** | 2 năm (12/2024-12/2026) | 4973 | 53.7% | **+0.05R** | +0.02R | +0.08R |
| M5 · năm 1 (không dùng để chọn luật) | 12/2024-11/2025 | 2189 | 52.9% | +0.01R | +0.00R | +0.02R |
| M5 · năm 2 | 12/2025-12/2026 | 2784 | 54.3% | +0.08R | +0.04R | +0.12R |
| M15 | 1 năm | 513 | 52.2% | +0.04R | | |
| M1 | 60 ngày | 1583 | 53.8% | +0.04R | | |

**Đọc kết quả cho đúng:** lợi thế có nhưng **mỏng** và phụ thuộc giai đoạn: năm 1 gần hòa vốn, năm 2 dương rõ. Sụt giảm tối đa trong 2 năm khoảng **−63R** dù chỉ giữ 1 lệnh một lúc (chuỗi thua dài nhất 12 lệnh), nên **rủi ro mỗi kèo nên ≤ 0.5% vốn**. Luật cũ (SMC v3.2) trên M5 lỗ −0.02R/kèo. Khi ATR M5 > $10 (thị trường rất mạnh), hầu hết mẫu nến cần SL > $10 nên app sẽ ít ra kèo và hiện cảnh báo: chuyển M1 hoặc đứng ngoài. Không phải lời khuyên đầu tư.

Lệnh LIMIT ở chế độ scalping cũng dùng SL $5-10, TP2 ≤ $20 (vùng rộng hơn $10 thì SL nằm trong vùng, có ghi chú). Backtest M5 1 năm khi **đặt LIMIT thẳng tại vùng**: **lỗ ở mọi hạng** (A −0.10R, B −0.15R, C −0.16R/lệnh, 5584 lệnh khớp). Vì vậy phần này đổi tên thành **"Vùng chờ mẫu nến"**: dùng để biết chỗ chờ, không đặt lệnh mù; khi có mẫu nến tại vùng, app báo BUY/SELL STOP.

`node tools/backtest.mjs --rules v32` vẫn chạy được luật SMC cũ để so sánh.

### Kỷ luật vốn (v3.5, bật sẵn)
Lợi thế mỏng nên phần quyết định là quản lý vốn. App tự chặn kèo theo 3 luật (sửa ở ⚙ Cài đặt):
- **Chỉ 1 kèo cùng lúc:** đang có lệnh chờ khớp hoặc đang chạy thì kèo mới hiện "ĐANG CÓ LỆNH · bỏ qua", không báo, không tự lưu.
- **Nghỉ sau 2 lệnh thua trong ngày** (0 = tắt). Ngày giao dịch tính từ 17:00 New York (~4-5h sáng VN). Đủ số thì HUD hiện "⛔ NGHỈ", tab Thống kê hiện "Hôm nay thua X/2 lệnh".
- **Rủi ro mặc định 0.5%/kèo** (trước là 1%; ai đã lưu 1% thì giữ nguyên đến khi tự sửa).

Backtest M5 2 năm với luật kỷ luật (`--one --max-loss-day N`):

| Luật | R/kèo | Sụt giảm tối đa | Chuỗi thua dài nhất |
|---|---|---|---|
| Chỉ 1 kèo cùng lúc | +0.06R | 63R | 12 |
| + nghỉ sau **2** lệnh thua/ngày (mặc định) | **+0.07R** (1850 kèo, thắng 54.6%, PF 1.15) | **29R** | 8 |
| + nghỉ sau 3 lệnh thua/ngày | — | 46R | — |
| + nghỉ sau 4 lệnh thua/ngày | — | 47R | — |

Nghỉ sau 2 lệnh thua giảm sụt vốn tối đa khoảng một nửa mà lợi nhuận mỗi kèo không giảm. Với 0.5%/kèo, 29R ≈ sụt 15% tài khoản.

### 🔮 Dự báo từ dữ liệu quá khứ (v3.6)
Tab **🔮 Dự báo** (extension) / **Dự báo** (app) đọc lịch sử XAUUSDT hoặc PAXG theo nguồn dự báo (M1: 7 ngày, M5: 60 ngày, M15: 180 ngày, H1: 2 năm), rồi:
1. Mô tả mỗi nến quá khứ bằng động lượng, vị trí so với EMA20/50, vị trí trong biên 50 nến, độ biến động, thân nến và giờ trong ngày.
2. Tìm **60 lần giống hiện tại nhất** (không chồng lên nhau, chỉ những lần đã biết kết quả).
3. Xem sau đó giá đi đâu (quy đổi theo ATR hiện tại) → **vùng giá 50% / 80%** cho 4 mốc thời gian (M5: 15 phút, 30 phút, 1 giờ, 2 giờ), biểu đồ quạt, tỉ lệ "chạm TP $10/$20 trước SL $10" cho BUY và SELL, 5 lần giống nhất, biên độ nến theo giờ VN.
4. **Tự thử lại trên quá khứ** (mỗi lần chỉ dùng dữ liệu trước đó) và hiện độ tin cậy thật.

Tab Tín hiệu có thêm dòng `🔮 1 giờ tới (80%): x – y`. Nút AI gửi kèm phần dự báo cho Gemini.

Kết quả thử lại (`node tools/forecast-eval.mjs`, PAXG, 12/2026):

| Khung | Lịch sử | Dự báo | Đúng hướng | Giá thật nằm trong vùng 80% | Vào lệnh khi app ≥55% (SL/TP $10) |
|---|---|---|---|---|---|
| M5 | 60 ngày (như app) | 1 giờ | 52.2% (1184 lần) | **80.2%** | thắng 46.8%, −0.06R |
| M5 | 1 năm | 1 giờ | 51.1% (1528 lần) | **79.5%** | thắng 53.5%, +0.07R |
| M15 | 180 ngày | 2 giờ | 48.5% (1175 lần) | **80.3%** | thắng 43.5%, −0.13R |
| H1 | 2 năm | 8 giờ | 49.9% (1993 lần) | 74.7% | thắng 46.1%, −0.08R |

**Đọc cho đúng:** **hướng** giá vàng ngắn hạn **không đoán được** từ quá khứ (≈ 50%, như tung đồng xu), nên app ghi "Độ tin cậy hướng: thấp" và không đưa ra BUY/SELL từ phần này. Phần dùng được là **vùng giá**: giá thật nằm trong vùng 80% đúng khoảng 80% số lần. Dùng nó để biết TP $20 có thực tế trong 1-2 giờ không, và đặt SL ngoài vùng nhiễu. Vào lệnh theo tỉ lệ thắng ≥55% của phần dự báo **lỗ** ở 3/4 khung: đừng dùng nó thay cho tín hiệu Price Action.

## 3b. Luật tín hiệu SMC v3.2 (luật cũ, để so sánh)
Kiểm tra trên M15 (1 năm) và H1 (2 năm), ở cả nửa đầu và nửa sau của dữ liệu:
- **Không vào lệnh ngược xu hướng H4:** nhóm này lỗ ở mọi giai đoạn.
- **Chênh lệch điểm mua/bán phải ≥ 2.5** (trước là 1.3): tín hiệu yếu lỗ ở mọi giai đoạn.
- **Lệnh LIMIT tại POI chỉ để theo dõi** (👀), không còn là tín hiệu vào lệnh: lỗ ở mọi giai đoạn.
- Nút AI Vision cũng tuân theo 2 luật đầu.

Kết quả bản v3.2 (PAXG, spread $0.30): M5 -0.02R/kèo · M15 +0.02R · H1 +0.06R · H4 +0.10R. Lợi thế nhỏ, chỉ đáng kể ở H1/H4; HUD ghi chú kết quả theo khung đang xem. Không phải lời khuyên đầu tư.

### Lịch sử mô hình hai lệnh v3.3.1
Mỗi kèo (market hay lệnh chờ) được chia thành **2 lệnh bằng nhau, cùng Entry, cùng SL**:
- **Lệnh 1:** TP ở R:R 1:1.
- **Lệnh 2:** TP ở R:R 1:2. Khi lệnh 1 chốt, dời SL lệnh 2 về Entry.

Khối lượng hiển thị là lot **mỗi lệnh** (tổng rủi ro 2 lệnh = % rủi ro bạn chọn). Vốn nhỏ thì lot tối thiểu 0.01 × 2 có thể vượt mức rủi ro: HUD hiện ⚠️ và số tiền rủi ro thực tế.

Backtest từng lệnh (PAXG, spread $0.30, R tính trên rủi ro của chính lệnh đó):

| Khung | Lệnh 1 (1:1) | Lệnh 2 (1:2) | Cả 2 lệnh |
|---|---|---|---|
| M15 (1 năm) | −0.01R | +0.05R | +0.02R |
| H1 (2 năm) | +0.03R | +0.09R | +0.06R |
| H4 (3 năm) | +0.09R | +0.12R | +0.10R |

Lệnh 1:2 cho kết quả tốt hơn lệnh 1:1 ở mọi khung đã test.

### Gửi kèo qua Zalo
1. Trong Zalo, tìm **Zalo Bot Manager** → *Tạo bot* (tên bắt đầu bằng "Bot") → Zalo gửi **Bot Token** cho bạn.
2. Nhắn 1 tin bất kỳ (vd: `hi`) cho bot vừa tạo.
3. Extension: ⚙ → dán token → **Lấy chat ID** → **Gửi thử** → **Lưu cấu hình**. App APK: Cài đặt → mục Zalo, các bước giống vậy.
4. Bật *Tự gửi qua Zalo* để nhận: kèo mới, giá chạm vùng lệnh chờ (hạng A/B), khớp / TP / SL của lệnh đã lưu.

Nút **Zalo** cạnh Copy (và trên từng thẻ lệnh chờ) gửi kèo đó ngay. Chưa cài bot thì: extension copy kèo và mở Zalo Web để dán; app APK mở thẳng app Zalo để chọn người nhận. Token chỉ lưu trên máy bạn. Bản web (PWA) gửi được nhưng không lấy được chat ID (Zalo chặn trình duyệt): lấy chat ID bằng extension hoặc APK.

### Mới ở v3.3
- **Lệnh chờ (limit) tại vùng hỗ trợ / kháng cự.** Vùng được gộp từ: đỉnh/đáy swing (khung đang xem + H4), Order Block và FVG, đỉnh/đáy hôm qua (PDH/PDL), đỉnh/đáy phiên Á, mốc tâm lý $50. Vùng càng nhiều nguồn trùng nhau và càng nhiều lần giá bật lại thì càng nhiều ★. Mỗi khung có tối đa 1 BUY LIMIT (hỗ trợ gần) và 1 SELL LIMIT (kháng cự gần), cách giá 0.3-5 ATR. Entry ở mép vùng, SL cách mép kia 0.6 ATR, TP1 1:1, TP2 1:2, hiệu lực 6-72 giờ.
- **Xếp hạng lệnh chờ** theo backtest (`node tools/backtest.mjs --limits`, PAXG):

  | Hạng | Điều kiện | M15 (1 năm) | H1 (2 năm) | H4 (3 năm) |
  |---|---|---|---|---|
  | A | thuận H4 và thuận khung nhỏ | −0.06R | **+0.06R** (183 lệnh) | −0.06R |
  | B | thuận H4 | −0.14R | −0.11R | — |
  | C | ngược H4 | −0.13R | −0.17R | −0.16R |

  Chỉ hạng A trên H1 có lợi thế, và lợi thế này **mỏng**: đổi nhỏ cách tính độ mạnh vùng đã kéo nó xuống +0.02R trên cùng dữ liệu. Các hạng khác nên coi là vùng tham khảo; hạng C không khuyến nghị.
- Khi giá đã chạm vùng, thẻ lệnh chờ vẫn được giữ trên màn hình (ghi "Giá đã tới vùng") đến khi hết hạn, bị phá vùng, hoặc giá đi xa quá 1.5 ATR. Lệnh đã 📌 Lưu sẽ báo khi khớp, TP, SL (cả extension và app).
- **Tab 🔍 Phân tích:** kết luận, bậc thang hỗ trợ/kháng cự quanh giá, kịch bản chính/phụ, xu hướng, động lượng, biến động và phiên, thanh khoản, điểm từng phe.
- **Gemini tự chọn model:** để trống ô Model sẽ dùng `gemini-flash-latest`; nếu Google ngừng model đang dùng ("no longer available"), extension tự tìm model còn hoạt động và lưu lại.

## 4. App điện thoại (thư mục `mobile/`)
Trình duyệt điện thoại không chạy được extension, nên có bản web app cài lên màn hình chính, dùng chung thuật toán:
- Dữ liệu (v3.7.1): hợp đồng vàng XAUUSDT (Binance real-time), hiệu chỉnh mỗi 30 giây theo báo giá XAU/USD spot Swissquote (dự phòng: gold-api.com, TwelveData nếu có key); báo giá quá cũ bị loại. Nến H4 ghép theo giờ New York như TradingView. Không kết nối được XAUUSDT thì dùng PAXG. Đo 4 phút cạnh OANDA trên TradingView: lệch trung vị $0.16, 95% thời gian dưới $0.53. Biểu đồ: widget TradingView OANDA:XAUUSD.
- Có: tín hiệu + Entry/SL/TP, lệnh chờ tại hỗ trợ/kháng cự, phân tích chi tiết, tính lot, Thống kê winrate (chấm bù khi mở lại), chuông/rung/thông báo, giữ màn hình sáng, AI Gemini (có thể gửi ảnh chụp chart).
- Không có: tự khóa lệnh khi có tin đỏ (trình duyệt chặn lịch ForexFactory); bản web không báo được khi app đang đóng (bản APK bên dưới thì được).

**Chạy thử qua Wi-Fi:** `node mobile/serve.mjs` rồi mở địa chỉ `http://192.168.x.x:8080` in ra trên điện thoại (cùng Wi-Fi).
**Cài như app thật (cần HTTPS):** đưa thư mục `mobile/` lên một host tĩnh miễn phí (GitHub Pages, Netlify, Cloudflare Pages), mở link trên điện thoại → Chrome: menu ⋮ → *Cài đặt ứng dụng*; iPhone Safari: Chia sẻ → *Thêm vào MH chính*. Sau khi sửa `engine.js`/`pa.js`/`forecast.js`/`shared.js`/`gemini.js`, chạy lại `node mobile/serve.mjs` một lần để chép chúng vào `mobile/lib/`.

### App Android (file APK): khuyên dùng trên Android
Bản phát hành không chứa khóa Gemini hay token Zalo cá nhân. File cài `dist/XAU-Pro-v3.10.2.apk` (~200 KB). Giao diện giống bản web nhưng có thêm:
- **Chạy nền:** vẫn theo dõi giá, chấm TP/SL và báo kèo khi đã tắt màn hình (Cài đặt → bật *Chạy nền* → Lưu → cho phép thông báo và *Cho phép chạy nền*). Khi bật sẽ có thông báo cố định "Đang theo dõi XAUUSD".
- Tại tab Phân tích, nhấn **Mở MetaTrader 5**. Nếu có tín hiệu hợp lệ, app chép Entry, SL và hai TP vào bộ nhớ tạm trước khi chuyển ứng dụng. Bạn tự nhập lệnh trong MT5.
- Thông báo hệ thống, rung, giữ màn hình sáng, nút Back của Android, chọn ảnh chart cho AI.
- Không cần host hay mạng LAN: giao diện nằm sẵn trong APK, chỉ cần Internet để lấy giá.

**Cài lên điện thoại:** chép file APK sang điện thoại (Zalo/Drive/cáp USB) → mở file → cho phép *Cài ứng dụng không rõ nguồn gốc* nếu được hỏi → Cài đặt. Play Protect có thể cảnh báo "ứng dụng không xác định" vì app không qua Google Play: chọn *Vẫn cài đặt*.
Lưu ý khi chạy nền: thoát bằng nút Home, **đừng vuốt tắt app khỏi đa nhiệm** (sẽ dừng theo dõi). Một số máy (Xiaomi, Oppo, Samsung…) có thêm mục tự khởi chạy/tiết kiệm pin riêng: đặt XAU Pro thành *Không hạn chế*.

**Build lại APK** (sau khi sửa code), cần JDK 17+ và Android SDK (build-tools + platform 35), không cần Android Studio:
```
node android/build.mjs            # → dist/XAU-Pro-v3.10.2.apk
node android/build.mjs --debug    # bản debug, xem console qua chrome://inspect
```
Lần build đầu tạo khóa ký `android/xaupro-release.keystore`. **Giữ file này**: Android chỉ cho cài bản mới đè lên bản cũ khi cùng khóa ký; mất khóa thì phải gỡ app (mất lịch sử Thống kê) rồi cài lại.

## 5. Backtest (cần Node.js 18+)
Chạy chính thuật toán của extension trên dữ liệu lịch sử:
```
node tools/backtest.mjs                          # M15, 60 ngày, dữ liệu PAXG (Binance), không cần key
node tools/backtest.mjs --tf 5m --days 730       # Price Action scalping trên M5, 2 năm (~6 phút)
node tools/backtest.mjs --tf 1h --days 180
node tools/backtest.mjs --source csv --csv m15.csv   # file CSV: time,open,high,low,close (UTC)
node tools/backtest.mjs --rules v32              # chạy luật SMC cũ để so sánh (v31: cũ hơn nữa)
node tools/backtest.mjs --tf 1h --days 730 --limits   # backtest lệnh chờ tại hỗ trợ/kháng cự
node tools/backtest.mjs --tf 5m --days 730 --one --max-loss-day 2   # thêm luật kỷ luật như app
node tools/backtest.mjs --tf 5m --days 730 --one --max-loss-day 2 --no-quality --tp1 1   # luật v3.6 (không lọc, TP1 1R)
node tools/backtest.mjs --help                   # xem tất cả tùy chọn
node tools/forecast-eval.mjs --tf 5m             # thử lại phần 🔮 Dự báo (--tf 1h --days 730 --points 1500)
```
Có TwelveData key thì đặt biến môi trường `TWELVEDATA_KEY` để dùng dữ liệu XAU/USD thật. Bộ lọc tin đỏ không được mô phỏng.

## 6. Cấu trúc mã
- `tv_ws_hook.js`: đọc WebSocket TradingView + luồng dữ liệu phụ (chạy trong trang).
- `content.js`: giao diện HUD, Thống kê, cảnh báo.
- `background.js`: tải dữ liệu dự phòng, lịch tin, gọi Gemini.
- `engine.js`: thuật toán phân tích (dùng chung cho extension và backtest).
- `pa.js`: Price Action: xu hướng từ đỉnh/đáy swing + EMA20, mẫu nến, vị trí, SL/TP scalping.
- `forecast.js`: 🔮 dự báo từ dữ liệu quá khứ (tìm các lần giống hiện tại nhất, vùng giá 50/80%, tự thử lại), tải lịch sử, giao diện dùng chung extension + app.
- `shared.js`: giờ New York/killzone theo giờ mùa hè, giờ mở cửa thị trường, vòng đời lệnh TP/SL (market, limit, stop).
- `gemini.js`: gọi Gemini và áp luật v3.2 lên câu trả lời của AI (dùng chung extension + app).
- `zalo.js`: gửi tin qua Zalo Bot API (extension gọi qua background, APK gọi qua code Android).
- `mobile/`: app điện thoại (PWA). `android/`: vỏ Android (WebView + thông báo + chạy nền) và script build APK. `tools/backtest.mjs`: backtest. `tools/forecast-eval.mjs`: kiểm tra độ chính xác phần dự báo.

## 7. Các bản vá kỹ thuật từ v3.1
- **Chuẩn hóa vị trí Stop Loss sau vùng Order Block / FVG:** Đảm bảo SL của lệnh `BUY_LIMIT` luôn nằm dưới đáy `Bull OB/FVG` (và trên đỉnh `Bear OB/FVG` đối với `SELL_LIMIT`), khắc phục trường hợp đáy `Swing Low` gần nhất nằm cao hơn vùng Limit.
- **Sửa vòng đời lệnh chờ `LIMIT` trong Thống kê Winrate:** Lệnh `BUY_LIMIT` / `SELL_LIMIT` ở trạng thái `CHỜ KHỚP LIMIT` không bị hủy nhầm khi giá thị trường lúc khởi tạo đang cao hơn `TP1`; chỉ kích hoạt khi giá hồi về khớp `Entry`.
- **Chống ghi đè cache nến khác khung:** Khóa chặt bộ lọc khung thời gian WebSocket (`M1, M5, M15, M30, H1, H4`) để khi mở chart `D1/W1/3m` trên TradingView không ghi đè vào bộ nhớ đệm của `M15`, đồng thời tách timer xử lý đa biểu đồ (split-chart) và hỗ trợ đọc Symbol trên cả biểu đồ Heikin Ashi / Bar Replay.
- **Đọc giá tiêu đề đa ngôn ngữ (EN/VN) & Đồng bộ Toolbar không cần ghim Favorites:** Xử lý đúng cả định dạng dấu phẩy/chấm thập phân (`2,654.32` và `2654,32`) và nhận diện khung thời gian ngay cả khi thanh công cụ TradingView chỉ hiện 1 nút dropdown duy nhất.
- **An toàn hiển thị & Không báo lỗi đỏ `chrome://extensions`:** Escape ký tự `<` `>` từ nhận định AI (`RSI < 30`), ẩn bảng HUD bằng `visibility: hidden` không bóng mờ khi chụp `📸 AI Vision`, tự ẩn HUD ngoài trang `/chart/`, và bọc an toàn `chrome.runtime.lastError`.
