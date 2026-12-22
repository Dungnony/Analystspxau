# Nhật ký EA và đối chiếu khớp thật · MT5 PC 3.9.9

1. Giải nén toàn bộ ZIP. Cài EA như [hướng dẫn MT5](MT5-PA-SMC-3.9.8.md). Cập nhật **mt5/XauProAdvisor.mq5** trong **MQL5/Experts** và **mt5/XauProExport.mq5** trong **MQL5/Scripts**. Biên dịch cả hai bằng F7 trong MetaEditor rồi gắn lại EA mới lên biểu đồ vàng M5. Giữ cửa sổ **mt5/Start-XauPro.cmd** mở khi theo dõi.
2. Mỗi lần EA phát gợi ý đủ điều kiện, nó lưu một CSV vào **File → Open Data Folder → MQL5/Files/XauProSignals**. Mỗi tài khoản, máy chủ và mã có thư mục riêng. Tên file là thời điểm nến UTC theo mili giây. EA ghi trước khi gọi popup/push, kể cả khi bạn tắt popup. Bản ghi chứng minh EA đã tạo gợi ý; trạng thái điện thoại đã nhận push phải kiểm tra riêng.
3. Sau khi giao dịch đóng hết, chạy **XauProExport** trên đúng mã và tài khoản, chọn khoảng ngày bao gồm cả lúc mở lẫn lúc đóng. Giữ riêng từng kỳ nếu broker đổi múi giờ. Script ghi file lịch sử tại **MQL5/Files**.
4. Mở **mt5/SignalReport.html** trong thư mục ZIP đã giải nén bằng Chrome hoặc Edge. Chọn một hoặc nhiều CSV cảnh báo của cùng thư mục, chọn CSV lịch sử, nhập độ lệch UTC của máy chủ rồi bấm **Xem báo cáo**. Có thể chỉ chọn các cảnh báo để xem nhật ký. Công cụ xử lý file cục bộ trên máy.

Bảng hiển thị thời điểm phát, thời điểm hết hạn, bid/ask và spread, mẫu Price Action, xác nhận SMC, tỷ lệ lịch sử, Entry/SL/TP, ID vị thế đã ghép, giá khớp vào/ra bình quân theo lot, độ lệch giá vào và R sau commission. Ghép dựa trên chiều, thời gian và giá; ngưỡng giá là số nhỏ hơn giữa 1 USD/oz và 15% khoảng Entry–SL. Nếu nhiều tín hiệu cùng phù hợp, vị thế được liệt kê ở phần bỏ qua. Có thể xuất lại lịch sử sau rồi chạy lại báo cáo.

“Hết hạn, chưa ghép” nghĩa là đã qua thời hạn cảnh báo và chưa tìm thấy vị thế phù hợp trong file đã chọn. Người dùng có thể bỏ qua tín hiệu, vị thế còn mở hoặc khoảng xuất còn thiếu. Số tín hiệu có lãi và R trung bình chỉ tính trên các cảnh báo ghép được có đủ giá và commission USD. Spread đã nằm trong giá khớp, swap và phí riêng ngoài commission chưa được tính.

Bản PC này bổ sung nhật ký, dùng cùng bộ phân tích và ngưỡng với 3.9.8. Bài thử đã xác minh ghép cặp, loại trùng, từ chối sai tài khoản hoặc ghép mơ hồ, và hiển thị R trên Chrome bằng file mẫu. Môi trường đóng gói chưa có MetaEditor nên vẫn cần xác minh bước biên dịch và chạy trên terminal của broker.
