# XAU Pro 3.9.3 · M5 và nhật ký khớp lệnh

## Nhập lịch sử demo

1. Mở tab biểu đồ M5 đang ghi demo trên thiết bị đã nhận tín hiệu. Trong nhật ký Demo M5, mở **Nhập lịch sử broker từ file**.
2. Xuất lịch sử vị thế đã đóng của một tài khoản thành CSV, TSV hoặc bảng HTML với tiêu đề tiếng Anh. Dùng file dưới 8 MB, UTF-8 hoặc UTF-16 có BOM. File mẫu đi kèm minh họa các cột cần dùng. Ticket mẫu chỉ ghép nếu thiết bị có tín hiệu tương ứng.
3. Nhập một tên tài khoản cố định. Điền độ lệch UTC của máy chủ cho giai đoạn xuất, ví dụ +02:00. Với thời gian ISO có Z hoặc độ lệch riêng trên từng dòng, ứng dụng dùng múi giờ trong dòng. Chia file theo giai đoạn khi broker đổi giờ mùa hè.
4. Kiểm tra số ounce mỗi lot theo hợp đồng broker. Đánh dấu ô commission USD nếu tài khoản báo phí bằng USD. Với vị thế, cột Commission cần chứa tổng phí vào và ra. Khi đủ dữ liệu, R thực được tính từ giá vào, giá ra bình quân theo khối lượng và commission, chia cho khoảng entry–SL kế hoạch. Spread đã nằm trong giá khớp thực. Swap và các phí ngoài commission chưa được cộng.
5. Bấm **Xem trước**, kiểm tra ticket, chiều, khối lượng, giá và thời điểm tín hiệu. Bỏ chọn các mục không đúng rồi bấm **Nhập giao dịch đã chọn**. Mở tín hiệu ở mục đối chiếu để xem ticket và giá thoát bình quân.

Bộ nhập nhận bảng vị thế kiểu MT4/MT5 hoặc bảng deal có ID deal, ID vị thế và hướng in/out rõ ràng. Deal chỉ được gộp khi tổng lot vào và ra cân bằng. Thuật toán ghép XAUUSD/GOLD theo chiều, thời hạn tín hiệu và độ lệch giá tối đa bằng số nhỏ hơn giữa 1 USD và 15% khoảng entry–SL. Chỉ tín hiệu khớp duy nhất được đưa vào danh sách chọn. Nhật ký giữ dữ liệu đã nhập tay và nhận biết ticket đã nhập trên cùng tài khoản. File được xử lý ngay trên thiết bị.

## Kiểm tra chiến lược

M5 đặt TP1 ở 1R và TP2 ở 2R, mỗi phần một nửa khối lượng. Sau TP1, phần còn lại dời SL về giá vào. ATR M5 từ 2 đến dưới 5 USD. Mô phỏng giữ một kèo mỗi lúc, nghỉ sau hai lệnh thua trong ngày và dùng nến M1 để chấm khớp. Spread khứ hồi giả định 0,50 USD/oz. Mẫu có chi phí từ 10% khoảng entry–SL trở lên bị chặn. SELL LIMIT M5 chỉ theo dõi.

| Dữ liệu | Lệnh có lãi / đã đóng | Đạt TP2 | R sau spread | Sụt giảm tối đa |
|---|---:|---:|---:|---:|
| XAUUSD spot, tháng 2–12/2024 | 59/91 (64,8%) | 37,4% | +24,39R | 5,49R |
| XAUUSD spot, tháng 2–12/2025 | 162/275 (58,9%) | 29,1% | +26,69R | 9,30R |
| XAUUSDT, 01/01–15/12/2026 | 130/242 (53,7%) | 31,8% | +11,76R | 10,82R |

Mẫu 2026 đã dùng để tinh chỉnh. Ở chi phí 0,70 USD/oz, bộ lọc cũng thay đổi tập tín hiệu được nhận. Kết quả trên cùng giai đoạn còn 60/127 lệnh có lãi (47,2%), tổng −7,96R và sụt giảm 19,68R. Mô phỏng dùng chi phí cố định, chưa tái tạo đầy đủ trượt giá, tin tức hoặc bid/ask theo tick của broker. Bốn file JSON đi kèm chứa cấu hình và kết quả từng lệnh.

Bản mới bắt đầu nhóm 100 tín hiệu mới cho thống kê demo, giữ các tín hiệu cũ trong danh sách đối chiếu. Nhật ký tiếp tục mô phỏng TP1 0,75R và TP1 1R trên cùng tín hiệu để so sánh. Đọc hàng **1R** khi đối chiếu chiến lược 3.9.3. Nên đánh giá R trung bình thực của nhóm mới sau commission và tỷ lệ tín hiệu ghép được trước khi thay đổi cấu hình.
