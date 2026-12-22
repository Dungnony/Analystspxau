# Hướng dẫn sử dụng XAU Pro v3.9.0 (Price Action scalping)

Tài liệu này giải thích **cách nhìn từng phần trên màn hình** và **quy trình vào lệnh scalping** theo phương pháp Price Action mà app đang dùng. Ảnh chụp lấy từ TradingView thật (OANDA:XAUUSD, khung M5).

> Xem [kết quả v3.9.0](KIEM-THU-3.9.md). Ảnh có chú thích bên dưới thuộc bản cũ. Xem giao diện v3.9 với dữ liệu minh họa trên [Android](../dist/phone-preview.png) và [Chrome](../dist/hud-preview.png). Bảng đa khung cho phép chọn từng hàng để xem LIMIT và dự báo cùng khung.

---

## 1. Mở app

**Extension (máy tính):**
1. `chrome://extensions` → bật *Developer mode* → **Load unpacked** → chọn thư mục dự án. Đã cài bản cũ thì bấm ↻ (Reload).
2. Mở chart **XAUUSD** trên TradingView (`tradingview.com/chart`) → nhấn **F5** một lần.
3. Bảng **XAU PRO** hiện ở góc phải. Kéo thanh tiêu đề để di chuyển; bấm biểu tượng extension để ẩn/hiện.

**Điện thoại (Android):** cài file `dist/XAU-Pro-v3.9.0.apk` (đè lên bản cũ, giữ nguyên lịch sử Thống kê). Giao diện giống extension, xem mục 6.

> Bản 3.9.0 phát hành không kèm khóa riêng. Nếu cài mới, bạn có thể nhập thông tin Gemini và Zalo trong Cài đặt.

---

## 2. Tab 🎯 Tín hiệu: nhìn từ trên xuống

![Tab Tín hiệu](img/hud-1-tin-hieu-chu-thich.png)

| # | Phần | Ý nghĩa và cách dùng |
|---|---|---|
| 1 | **Giá live** | Giá OANDA:XAUUSD từ luồng WebSocket của TradingView, nhảy theo từng tick. Chấm tròn bên trái: 🟢 bình thường · 🟡 thị trường đóng cửa · 🔴 mất luồng giá (nhấn F5). |
| 2 | **Phiên + tin đỏ** | Phiên hiện tại (🔥 London/New York là lúc thanh khoản cao) và tin đỏ USD sắp tới. Khi sát tin đỏ (±20 phút), app tự khóa lệnh. |
| 3 | **Các tab** | Tín hiệu · Phân tích · Thống kê · ⚙ Cài đặt. |
| 4 | **Khung vào lệnh** | Scalping dùng **M5** (khuyên dùng) hoặc **M1**. *Auto* = tự theo khung đang mở trên chart. |
| 5 | **SL $5-10 · TP ≤ $20** | Nhắc luật rủi ro: SL luôn trong $5-10, TP xa nhất $20. |
| 6 | **3 ô xu hướng H4 · H1 · M5** | Đọc từ trái sang phải (top-down). **Xanh** = tăng, **đỏ** = giảm, **vàng** = đi ngang. Chữ nhỏ là cấu trúc đỉnh/đáy: `HH-HL` (đỉnh cao hơn, đáy cao hơn = tăng), `LH-LL` (giảm), `phá đỉnh/đáy` = giá vừa vượt đỉnh/đáy swing gần nhất. **Chỉ vào lệnh khi H4 và H1 cùng màu**, cùng chiều với lệnh. |
| 7 | **Dòng PRICE ACTION + nhãn lệnh** | Tên mẫu nến vừa xuất hiện và lệnh cần đặt: **BUY STOP / SELL STOP** (có kèo) · **CHỜ · nghiêng MUA/BÁN** (xu hướng rõ nhưng chưa có mẫu nến) · **CHỜ · H4/H1 lệch pha** (đứng ngoài) · **TẠM NGƯNG · TIN ĐỎ**. |
| 8 | **Điểm /100** | Độ mạnh kèo: mẫu nến + vị trí + xu hướng + phiên. Không phải xác suất thắng. Khi chưa có kèo tối đa 60/100. |
| 9 | **Thanh MUA / BÁN** | Điểm của từng phe: H4 (2), H1 (2), khung vào lệnh (1), mẫu nến (1-3), vị trí (1-3). |
| 10 | **HT · KC · EMA20** | Hỗ trợ gần nhất, kháng cự gần nhất và EMA20 của khung vào lệnh: những chỗ đáng chờ mẫu nến. |
| 11 | **Lý do** | Dòng 1: tên mẫu nến và vị trí (hoặc lý do bỏ qua). Dòng kế: xu hướng H4/H1. Dòng nghiêng cuối: kết quả backtest của khung đang xem. |
| 12 | **Entry / SL / TP** | Khi có kèo: *Entry · BUY STOP (hủy sau 2 nến)*. SL ghi cả pips và số đô. **Lệnh 1** chốt ở TP1 = 1R trên M5 và 0,9R trên các khung khác, **Lệnh 2** ở TP2 = 2R, mỗi lệnh có lot riêng. Khi chưa có kèo, các số này mờ đi, chỉ để tham khảo. |

![Phần dưới tab Tín hiệu](img/hud-2-lenh-cho-chu-thich.png)

| # | Phần | Ý nghĩa và cách dùng |
|---|---|---|
| 13 | **Vốn / Rủi ro %** | Nhập vốn và % rủi ro mỗi kèo → app tính lot **mỗi lệnh** (2 lệnh). ⚠️ = lot tối thiểu 0.01 × 2 đã vượt mức rủi ro bạn chọn (rê chuột để xem số tiền thật). |
| 14 | **Nút** | ⚡ **Quét**: phân tích lại ngay (bình thường đã tự quét mỗi 1 giây). 📸 **AI Vision**: gửi ảnh chart + dữ liệu cho Gemini, AI cũng phải theo luật H4/H1 và SL $5-10. 📌 **Lưu**: ghi kèo vào Thống kê. **Copy** / **Zalo**: gửi thông số 2 lệnh. |
| 15 | **Vùng chờ mẫu nến (LIMIT tham khảo)** | Hỗ trợ gần (thẻ BUY) và kháng cự gần (thẻ SELL), có hạng A/B/C (A = thuận H4 và khung vào lệnh) và ★ độ mạnh vùng. **Đừng đặt LIMIT thẳng tại đây:** backtest M5 lỗ ở mọi hạng (−0.10R đến −0.16R/lệnh). Dùng để biết **chỗ chờ**: khi giá tới vùng ("⚡ đang chạm"), app kêu chuông. Đợi mẫu nến đóng cửa tại vùng, app sẽ báo BUY/SELL STOP ở mục 7. |
| – | **Thanh trạng thái** (cuối tab) | Nguồn dữ liệu (⚡ LIVE TV = TradingView thật) và giờ cập nhật: **giờ này đổi mỗi 1 giây**. Nếu đứng yên lâu, nhấn F5. |

**Dòng 🔮 (mới ở v3.6)** ngay dưới 3 ô xu hướng: `🔮 1 giờ tới (80%): 3773 – 3847`, là vùng giữa phân vị 10 và 90 trong các mẫu lịch sử. Bấm vào để mở tab 🔮 Dự báo (mục 4b).

### Bao lâu cập nhật một lần?
- **Giá** (mục 1) và **khoảng cách tới lệnh chờ**: theo từng tick (nhiều lần mỗi giây).
- **Toàn bộ phân tích**: mỗi **1 giây**. Nếu TradingView không gửi giá quá 1.5 giây, extension đọc giá trên trang mỗi giây; app điện thoại tự hỏi lại giá nếu luồng giá im quá 4 giây.
- **Tín hiệu vào lệnh**: chỉ đổi khi một nến **đóng cửa** (M5 = 5 phút). Đây là cố ý: mẫu nến chỉ có giá trị khi nến đã đóng, nên kèo không nhảy qua lại lúc nến đang chạy.

---

## 3. Quy trình vào lệnh scalping (Price Action)

1. **Chọn khung M5.** Nhìn mục 6: **H4 và H1 có cùng màu không?**
   - Cùng xanh → chỉ tìm lệnh **MUA**. Cùng đỏ → chỉ tìm **BÁN**.
   - Khác màu hoặc vàng → **đứng ngoài** (app ghi "CHỜ · H4/H1 lệch pha").
2. **Chờ giá về vị trí đẹp:** hỗ trợ/kháng cự, đỉnh/đáy cũ, EMA20 (mục 10).
3. **Chờ mẫu nến đóng cửa** tại đó. App tự nhận diện và hiện **BUY STOP** hoặc **SELL STOP** (mục 7), kèm chuông và tin Zalo nếu đã bật.
4. **Đặt 2 lệnh chờ STOP** (cùng Entry, cùng SL) theo đúng số ở mục 12:
   - BUY STOP = đặt **trên** đỉnh nến tín hiệu: chỉ khớp khi giá tiếp tục đi lên, tức xác nhận phe mua thắng.
   - Lệnh 1 chốt ở TP1 1R trên M5 hoặc 0,9R ở các khung còn lại. Lệnh 2: TP2 2R (tối đa $20).
5. **Hủy lệnh** nếu sau **2 nến** vẫn không khớp, hoặc giá chạm mức SL trước khi khớp (mẫu nến đã hỏng).
6. **Khi lệnh 1 chốt lời** → dời SL lệnh 2 về Entry. Kết quả xấu nhất của lệnh 2 lúc này là hòa.
7. **Không vào lệnh khi:**
   - đang **CHỜ** hoặc **TẠM NGƯNG · TIN ĐỎ**;
   - app báo **"Cần SL $X > $10"** (mẫu nến quá dài cho scalping);
   - app cảnh báo **ATR > $10** (thị trường quá mạnh). Lúc này chuyển sang M1 hoặc nghỉ.
8. **Bộ lọc chất lượng (v3.7, app tự áp dụng):** dù có mẫu nến, app vẫn **bỏ qua** và ghi lý do khi:
   - **"H1 chưa đủ mạnh"**: H1 phải có cả đỉnh-đáy (HH-HL hoặc LH-LL) lẫn EMA20 dốc cùng chiều lệnh;
   - **"Nến tín hiệu đóng dưới/trên EMA20"**: lệnh mua cần nến tín hiệu đóng trên EMA20 M5 (lệnh bán: dưới);
   - **"Phiên cuối Mỹ"**: 12:00-19:00 New York, khoảng 23h-6h sáng VN.
   M5 v3.9 lọc ATR từ 2 đến dưới 5 USD, yêu cầu đủ 25 nến H1 đã đóng và kiểm tra tính liên tục của nến M5 gần nhất.

### Các mẫu nến app nhận diện

| Mẫu | Hình dạng | Trạng thái |
|---|---|---|
| **Pin bar** | Râu dài ≥ 60% cây nến, thò ra khỏi 2 nến trước; thân nằm ở 1/3 đầu kia | ✅ giao dịch |
| **Nhấn chìm** | Thân nến sau bao trọn thân nến trước, ngược màu, đóng gần đỉnh/đáy | ✅ |
| **Outside bar** | Nến sau bao trọn cả râu nến trước (dạng mạnh của nhấn chìm) | ✅ |
| **Đảo chiều 3 nến** | Nến giữa tạo đáy/đỉnh thấp/cao nhất, nến thứ 3 đóng vượt qua nó | ✅ |
| **Phá vỡ NR4/NR7** | Nến hẹp nhất trong 4/7 nến, nến sau đóng vượt ra khỏi nó | ✅ |
| **Hồi 3 nến** | 3 nến hồi ngược xu hướng, rồi 1 nến đi tiếp xu hướng | ✅ |
| Đảo chiều 2 nến · Phá vỡ inside bar · Nến xu hướng thất bại | | ⚠️ chỉ hiển thị, **không** vào lệnh (lỗ trong backtest) |

---

## 4. Tab 🔍 Phân tích

![Tab Phân tích](img/hud-3-phan-tich-chu-thich.png)

| # | Phần | Ý nghĩa |
|---|---|---|
| 1 | **Kết luận** | Một câu tóm tắt nên làm gì lúc này. |
| 2 | **Bản đồ hỗ trợ / kháng cự** | Đỏ = kháng cự phía trên, xanh = hỗ trợ phía dưới, dòng "Giá hiện tại" ở giữa. Cột phải: khoảng cách (USD) tới giá. ★ = độ mạnh (nhiều nguồn trùng nhau + giá đã bật lại nhiều lần). Nguồn: đỉnh/đáy swing H4 và khung vào lệnh, PDH/PDL, phiên Á, mốc tâm lý, OB/FVG. |
| 3 | **Kịch bản** | Kịch bản chính (theo H4) và kịch bản phụ (khi nào kịch bản chính hỏng). |

![Xu hướng đa khung và mẫu nến](img/hud-4-xu-huong-mau-nen-chu-thich.png)

**4 · Các bảng chi tiết:**
- **Xu hướng đa khung (Price Action):** H4 (xu hướng chính), H1 (cấu trúc), khung vào lệnh, và kết luận top-down.
- **Mẫu nến Price Action:** mẫu nến trên cây nến vừa đóng. ✅ = đạt chuẩn; ✖ = bỏ qua, kèm lý do: ngược xu hướng, không ở vùng giá, SL > $10…
- **Động lượng** (RSI, khoảng cách tới EMA, 3 nến gần nhất).
- **Biến động & phiên:** ATR. Nếu ATR > $10 sẽ có cảnh báo vàng.
- **Thanh khoản:** quét đỉnh/đáy, vùng phiên Á, PDH/PDL.
- **Bảng điểm.**

---

## 4b. Tab 🔮 Dự báo (đọc dữ liệu quá khứ)

![Tab Dự báo](img/hud-7-du-bao.png)

Lần đầu mở tab, app tải 1-2 tháng nến quá khứ (M5: 60 ngày ≈ 12.000 nến, mất 2-10 giây), sau đó chỉ tải thêm nến mới. Dự báo tự cập nhật mỗi khi một nến đóng.

1. **Ô đầu:** vùng giá **80%** và **50%** cho mốc chính (M5: 1 giờ tới), giá trung vị. Nhãn **Độ tin cậy hướng** lấy từ kết quả tự thử lại: hiện tại luôn là **thấp**.
2. **Biểu đồ quạt:** đường trắng là giá gần đây, quạt vàng là vùng giá dự kiến (đậm = 50%, nhạt = 80%), nét đứt là trung vị.
3. **Vùng giá dự kiến** cho 4 mốc: % số lần giống hiện tại mà giá đi lên, mức di chuyển trung vị, vùng 80%.
4. **Nếu vào lệnh ngay, SL $10:** trong 60 lần giống nhất, BUY/SELL chạm TP $10 hoặc $20 trước SL bao nhiêu %. Dùng để xem **TP $20 có thực tế không** (thường chỉ ~30%).
5. **Thử lại trên quá khứ:** app tự dự báo lại hàng trăm thời điểm cũ (mỗi lần chỉ dùng dữ liệu trước đó) và chấm điểm. Đoán hướng đúng ~50% = **không đoán được hướng**. Giá thật nằm trong vùng 80% đúng ~80% số lần = **vùng giá đáng tin**.
6. **5 lần giống hiện tại nhất:** ngày giờ và sau đó 1 giờ giá đi bao nhiêu.
7. **Biên độ theo giờ:** nến trung bình của giờ này và 2 giờ tới (×1.7 = sôi động gấp 1.7 lần bình thường, ví dụ giờ mở phiên).

**Cách dùng đúng:** đừng vào lệnh theo phần này. Dùng nó để:
- Chọn TP: vùng 80% 1 giờ chỉ rộng ±$15 thì TP $20 khó tới, nên ưu tiên lệnh 1 (TP1).
- Biết giờ nào sôi động (biên độ ×1.5 trở lên): SL $5 dễ bị quét.
- Hỏi AI: nút AI tự gửi kèm phần dự báo cho Gemini.

---

## 5. Tab 📊 Thống kê và ⚙ Cài đặt

![Tab Thống kê](img/hud-5-thong-ke-chu-thich.png)

1. **Ô số liệu:** số kèo đã đóng/tổng, tỉ lệ thắng (chạm TP1), tỉ lệ đạt TP2, tổng lợi nhuận tính bằng R (1R = số tiền rủi ro của 1 kèo).
2. **Danh sách kèo**, tự chấm theo giá real-time:

| Nhãn | Nghĩa |
|---|---|
| CHỜ KHỚP STOP | Lệnh stop chưa khớp (tự hủy sau 2 nến) |
| CHỜ KHỚP LIMIT | Lệnh limit chưa khớp |
| ĐANG CHẠY | Đã khớp, chưa chạm TP/SL |
| L1 ĂN TP1 · L2 CHẠY | Lệnh 1 đã chốt, lệnh 2 đang chạy với SL ở Entry |
| L1 ĂN TP1 · L2 HÒA | Lệnh 2 về Entry: M5 v3.9 +0,50R trước phí, TP1 0,9R cho +0,45R |
| ĂN CẢ TP1 + TP2 | M5 v3.9 +1,50R trước phí, TP1 0,9R cho +1,45R |
| CHẠM SL (-1.0R) | Thua cả 2 lệnh |
| HẾT HẠN / HỦY | Lệnh chờ không khớp |

Phía trên danh sách có dòng **"Hôm nay thua X/2 lệnh"**: đủ số thì chuyển thành **→ NGHỈ** và app ngừng báo kèo tới phiên mới (17:00 New York, khoảng 4-5h sáng VN).

**⚙ Cài đặt:** Gemini API key và model (để trống = tự chọn), TwelveData key (không bắt buộc), Zalo Bot (token → *Lấy chat ID* → *Gửi thử*), các công tắc: tự gửi Zalo, lọc tin đỏ, tự lưu kèo. Bấm **Lưu cấu hình** sau khi sửa.

**Kỷ luật vốn (bật sẵn từ v3.5):**
- **Chỉ 1 kèo cùng lúc:** đang có lệnh chờ khớp/đang chạy thì kèo mới hiện "ĐANG CÓ LỆNH · bỏ qua", không báo chuông, không tự lưu, không gửi Zalo.
- **Nghỉ sau N lệnh thua trong ngày** (mặc định 2, nhập 0 để tắt): đủ N lệnh chạm SL thì tín hiệu hiện **"⛔ NGHỈ · đủ lệnh thua hôm nay"**.
- **Rủi ro mặc định 0.5%** mỗi kèo. Nếu trước đây bạn đã lưu 1% thì app giữ 1%: tự sửa về 0.5.

![Cài đặt](img/hud-6-cai-dat.png)

---

## 6. App điện thoại

App có thêm nút **Dự báo** ở thanh dưới (giống mục 4b) và dòng 🔮 dưới 3 ô xu hướng.

![App điện thoại](img/app-1-chu-thich.png)

Các phần giống extension:
1. Giá XAUUSD (XAUUSDT Binance, hiệu chỉnh mỗi 30 giây về giá vàng spot; thường lệch biểu đồ OANDA vài chục cent) và chọn khung.
2. 3 ô xu hướng **H4 · H1 · M5**.
3. Thẻ tín hiệu: nhãn lệnh, độ mạnh `PA xx/100`, dòng 🕯 tên mẫu nến, lý do.
4. Entry / SL / TP của 2 lệnh.

Dữ liệu app cũng phân tích lại mỗi 1 giây, giá nhảy theo từng tick. Bật **Chạy nền** trong Cài đặt để nhận thông báo khi tắt màn hình. Thoát bằng nút Home, đừng vuốt tắt app.

---

## 7. Kết quả backtest (đọc trước khi vào tiền thật)

**PA M5 v3.9.0** đạt TP1 ở 171/302 lệnh (56,6%) trên XAUUSDT từ 01/01 đến 14/12/2026. Tổng sau spread 0,30 USD là +35,45R. [Xem báo cáo](KIEM-THU-3.9.md).

Các bảng sau đây thuộc phiên bản cũ. Với TP1 0,9R, báo cáo v3.7.1 trên XAUUSDT từng ghi nhận 54,9% trên 481 lệnh.

**Bảng cũ đo trên PAXG (lạc quan hơn thực tế):**

| Khung | Giai đoạn | Kèo | Thắng (TP1) | Lợi nhuận/kèo | Sụt tối đa |
|---|---|---|---|---|---|
| **M5** | 2 năm | 1032 | **60.1%** | **+0.14R** | **10R** |
| M5 năm 1 | 12/2024-12/2025 | 497 | 59.4% | +0.13R | |
| M5 năm 2 | 12/2025-12/2026 | 535 | 60.7% | +0.16R | |
| M1 | 60 ngày | 146 | 54.8% | +0.03R | 7R |
| M15 | 1 năm | 154 | 51.3% | −0.02R | 20R |

- Trên PAXG chỉ M5 đạt khoảng 60%; trên XAUUSDT M5 chỉ khoảng 55%.
- Chuỗi thua dài nhất 9 lệnh. Với 0.5%/kèo, sụt 10R ≈ 5% tài khoản.
- Bộ lọc được chọn trên chính 2 năm dữ liệu này, nên thực tế có thể thấp hơn (khoảng 56-58%). Theo dõi tab Thống kê sau 50-100 kèo để biết con số thật của bạn.

**Luật cũ (v3.4-v3.6, không bộ lọc, TP1 1R)** để so sánh:

| Khung | Giai đoạn | Kèo | Thắng ≥1:1 | Lợi nhuận/kèo |
|---|---|---|---|---|
| **M5** | 2 năm | 4973 | 53.7% | **+0.05R** |
| M5 năm 1 (không dùng để chọn luật) | 12/2024-11/2025 | 2189 | 52.9% | +0.01R |
| M5 năm 2 | 12/2025-12/2026 | 2784 | 54.3% | +0.08R |
| M15 | 1 năm | 513 | 52.2% | +0.04R |
| M1 | 60 ngày | 1583 | 53.8% | +0.04R |

Cách hiểu:
- **+0.05R/kèo** nghĩa là trung bình mỗi kèo lời 5% số tiền rủi ro. Có lợi thế, nhưng rất mỏng.
- Năm 1 gần **hòa vốn**: có những giai đoạn dài phương pháp không kiếm được tiền.
- Chỉ giữ 1 lệnh một lúc vẫn có lúc **sụt 63R** và **thua liên tiếp 12 lệnh**. Với rủi ro 1%/kèo, đó là sụt khoảng 60% tài khoản. Vì vậy **rủi ro mỗi kèo ≤ 0.5%**.
- Thêm luật **nghỉ sau 2 lệnh thua/ngày** (mặc định của app): sụt tối đa giảm còn **29R**, chuỗi thua dài nhất 8, lợi nhuận +0.07R/kèo. Với 0.5%/kèo, 29R ≈ sụt 15% tài khoản.
- Lệnh 2 (TP 1:2) cho kết quả tốt hơn lệnh 1 (TP 1:1) ở mọi khung đã test.
- Luật SMC cũ trên M5 lỗ −0.02R/kèo, nên luật Price Action là một bước cải thiện.

Tự chạy lại: `node tools/backtest.mjs --tf 5m --days 730` (xem README mục 5).

---

## 8. Hỏi nhanh

- **Giá không nhảy / chấm đỏ:** nhấn F5 trang TradingView. Vẫn đỏ thì vào `chrome://extensions` bấm ↻ rồi F5 lại.
- **Ô H1 hiện "--":** luồng H1 chưa về (vài giây sau khi mở). Chart đang ở H1/H4 thì ô H1 được ẩn.
- **Cả ngày không có kèo:** bình thường khi H4/H1 lệch pha hoặc ATR > $10. Scalping theo luật nghĩa là phần lớn thời gian ngồi chờ.
- **Tab Dự báo báo "Không tải được dữ liệu quá khứ":** mạng chặn Binance. Thử lại sau hoặc đổi mạng (4G/Wi-Fi khác).
- **Dự báo nói "Hướng: không đoán được":** đúng là vậy. Kiểm tra trên 2 năm dữ liệu cho thấy hướng giá vàng ngắn hạn gần như ngẫu nhiên. App chỉ khẳng định vùng giá.
- **Hiện "⛔ NGHỈ" hoặc "ĐANG CÓ LỆNH":** đây là luật kỷ luật vốn chứ không phải lỗi. Đóng/hủy lệnh đang có trong Thống kê, hoặc chờ sang phiên mới; muốn tắt thì vào ⚙ Cài đặt (không khuyến khích).
- **Kèo hiện rồi biến mất:** lệnh STOP chỉ có hiệu lực 2 nến. Đã 📌 Lưu thì vẫn theo dõi trong Thống kê.
- **Muốn dùng luật cũ (SMC):** chỉ còn trong công cụ backtest (`--rules v32`), giao diện dùng Price Action.
