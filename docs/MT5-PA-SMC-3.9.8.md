# Gợi ý XAU/USD M5 trong MT5 trên Windows

## Cài và chạy

1. Giải nén toàn bộ XAU-Pro-MT5-PC-v3.9.8.zip vào một thư mục. Máy cần Node.js 22 trở lên. Nhấp đúp **mt5/Start-XauPro.cmd** và giữ cửa sổ mở khi dùng. Bộ phân tích chạy trên địa chỉ loopback của chính PC, nhận OHLC và bid/ask từ EA.
2. Trong MT5 chọn **File → Open Data Folder → MQL5 → Experts**. Chép **mt5/XauProAdvisor.mq5** vào đây, mở bằng MetaEditor và nhấn **F7**. Kiểm tra biên dịch thành công, rồi chọn **Refresh** trong mục Expert Advisors của Navigator. Đây là EA hiển thị gợi ý. Script XauProExport cũ vẫn dùng riêng để xuất lịch sử.
3. Trong **Tools → Options → Expert Advisors**, bật **Allow WebRequest for listed URL** và thêm chính xác **http://127.0.0.1:18765**. EA sử dụng WebRequest trên biểu đồ đang chạy; MetaTrader Strategy Tester không hỗ trợ hàm này. [Tài liệu WebRequest của MetaQuotes](https://www.mql5.com/en/docs/network/webrequest)
4. Kéo EA vào biểu đồ **XAU/USD, M5** của broker. Điền **BrokerUtcOffsetMinutes** theo độ lệch hiện tại của máy chủ, ví dụ 120 cho UTC+2 hoặc 180 cho UTC+3. Đổi giá trị khi broker chuyển giờ mùa hè. Máy tính cần đúng giờ. EA kiểm tra tiền cơ sở XAU và tiền định giá USD theo thông số hợp đồng.
5. Ban đầu nên chạy trên tài khoản demo. Nhãn **WAIT** có lý do đi kèm. Khi đủ điều kiện, EA hiện chiều STOP, Entry, SL, hai TP, mẫu nến, yếu tố SMC và tỷ lệ lịch sử ngay trên biểu đồ. Popup mặc định bật. Mỗi nến có tối đa một lần cảnh báo cho tài khoản và mã đó. Bạn tự quyết định đặt lệnh.
6. Để nhận thông báo trong MT5 Mobile, cấu hình MetaQuotes ID trong **Tools → Options → Notifications** trên PC, gửi **Test** thành công, rồi bật **PushToMobile** trong EA. PC và MT5 cần tiếp tục chạy. [Tài liệu SendNotification](https://www.mql5.com/en/docs/network/sendnotification)

## Đọc tín hiệu

EA quét mỗi 5 giây. Price Action phải cho BUY STOP hoặc SELL STOP và SMC phải xác nhận cùng chiều bằng quét thanh khoản hoặc vùng Order Block/Fair Value Gap ở giá đóng của nến M5 đã hoàn tất. Mức điểm PA tối thiểu là 66. ATR, SL, TP1 1R, TP2 2R và thời hạn lệnh dùng cùng engine với app. EA bỏ qua giá cũ, spread vượt 0,50 USD/oz, entry đã qua hoặc mã đang có vị thế/lệnh chờ. Lịch tin không tham gia bộ lọc MT5.

Tỷ lệ lịch sử gộp các lệnh PA + SMC **cùng chiều** trong hai mẫu spot tháng 2–12/2024 và tháng 2–12/2025. Mặc định cần ít nhất 30 lệnh đóng, tỷ lệ có lãi sau chi phí đạt 55% và tổng R dương. Có thể đổi **MinHistoricalWinPct**. BUY có 33/53 lệnh có lãi (62,3%); SELL có 10/18 (55,6%), chưa đủ mẫu. Tại phiên bản này SELL sẽ hiện chờ kể cả khi giảm ngưỡng phần trăm. Con số trên biểu đồ mô tả nhóm lịch sử, không phải xác suất đã hiệu chuẩn của tín hiệu kế tiếp.

## Kết quả mô phỏng trên M1

| Dữ liệu và bộ lọc | Có lãi / đóng | Tổng sau chi phí 0,50 USD/oz | Sụt giảm tối đa |
|---|---:|---:|---:|
| Spot 2024 · PA + SMC | 9/15 | +4,31R | 3,22R |
| Spot 2025 · PA + SMC | 34/56 | +7,75R | 5,52R |
| XAUUSDT 01/01–15/12/2026 · PA + SMC | 19/38 | −4,45R | 11,00R |
| Cùng kỳ 2026 · thêm bộ lọc lịch sử mặc định | 10/19 | +0,57R | 3,24R |

Nhóm năm 2026 không dùng để tính tỷ lệ hiển thị. 19 lệnh quá ít để kết luận lợi thế bền vững. Backtest xét tín hiệu theo nến M5, khớp theo M1, giữ một kèo và nghỉ sau hai lệnh thua trong ngày. EA xét báo giá trực tiếp, dùng H4 của broker và theo dõi lệnh đang mở; kỷ luật nghỉ sau hai lệnh thua do người giao dịch thực hiện. Giờ nến, spread, tin tức, trượt giá và quyết định vào lệnh có thể làm kết quả thực khác.

Trên Android và Chrome, bật **Cài đặt → Price Action + xác nhận SMC cùng chiều** rồi lưu. Cấu hình PA cũ vẫn là mặc định. Bộ lọc tỷ lệ lịch sử và cảnh báo MT5 thuộc EA. Nhóm 100 tín hiệu đang ghi được cố định cấu hình; đổi chế độ giữa nhóm sẽ tạm dừng ghi mới cho nhóm đó.

Đã kiểm tra bộ phân tích và định dạng gợi ý bằng nến lịch sử thật, đường HTTP cục bộ, lọc spread, giá cũ và ngưỡng lịch sử. Môi trường bàn giao thiếu MetaEditor thực thi nên chưa biên dịch EA thành EX5 hoặc xác minh popup/push trên terminal của broker.
