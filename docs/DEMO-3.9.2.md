# Nhật ký demo M5 · XAU Pro 3.9.2

Cài bản cập nhật và mở **Thống kê → Demo M5**. Giữ ứng dụng chạy trên M5, bật tự ghi tín hiệu. Trên Chrome dùng một tab biểu đồ vàng có báo giá đang cập nhật. Nhật ký riêng trên mỗi thiết bị. Chọn một thiết bị làm mẫu chính.

## Cách lấy 100 tín hiệu

Ứng dụng nhận tối đa 100 tín hiệu Price Action M5 mới thực sự được tự ghi. Tín hiệu phải vượt qua bộ lọc của app. Mẫu bắt đầu từ số 0 trên bản này. Nguồn giá và cấu hình ở tín hiệu đầu tiên được cố định. Nếu đổi nguồn, phí hoặc bộ lọc, phần thống kê sẽ báo tạm dừng ghi mới. Tín hiệu bị bỏ lỡ khi tắt app không được điền lại.

Mỗi tín hiệu tạo hai vị thế mô phỏng cùng entry, SL, TP2, thời hạn và chi phí. Một vị thế dùng TP1 0,75R, một vị thế dùng TP1 1R. Hai phần trong mỗi vị thế bằng nhau. Khi đạt TP1, phần còn lại về hòa vốn. App tính tỷ lệ đạt TP1, R trung bình sau chi phí ước tính và sụt giảm lớn nhất từ các kèo đóng theo thời gian của từng phương án. Chỉ những cặp đã đóng cả hai và đủ dữ liệu mới vào bảng. Kèo chờ hủy vẫn chiếm một tín hiệu trong bộ đếm 100. Gián đoạn quan sát hơn 15 giây khi cặp còn mở sẽ gắn cờ thiếu tick.

## Đối chiếu với broker

Chọn tín hiệu theo thời điểm và chiều giao dịch. Phần mềm lưu giá tín hiệu, entry kế hoạch, bid, ask, nguồn và thời gian của báo giá nếu có đủ hai phía và còn mới trong 20 giây. Trên Chrome đây là dữ liệu nguồn biểu đồ TradingView. Trên Android, Swissquote là giá tham chiếu. Nếu nguồn thiếu dữ liệu, ô ghi rõ tình trạng đó.

Nhập bid/ask broker tại lúc có tín hiệu, giá khớp vào và commission khứ hồi tính theo USD/oz. Có thể bổ sung hai giá thoát thực tế sau khi đóng lệnh. Với hai phần khối lượng bằng nhau, app tính R thực từ giá khớp vào, trung bình hai giá thoát và commission, chia cho khoảng entry–SL kế hoạch. Spread đã nằm trong giá khớp thực. Chênh lệch giá vào so với entry kế hoạch được hiển thị riêng, số dương là bất lợi. Chi phí nhập trong Cài đặt dùng cho hai mô phỏng. Số liệu broker được lưu cục bộ, người dùng nhập từ tài khoản demo của mình.

## Vùng bán M5

SELL LIMIT M5 giữ chế độ chỉ theo dõi. Lưu lệnh mới, sao chép và gửi Zalo từ thẻ vùng bán đều bị chặn. Tín hiệu SELL STOP đã xác nhận vẫn hoạt động theo bộ lọc của chiến lược. Bản này dùng cùng luật Price Action M5 với 3.9.1.

## Kiểm tra

Các bài thử trên dữ liệu giả lập bao gồm hai TP trên cùng giá, giới hạn 100, chống ghi trùng, chi phí, loại kèo thiếu tick và báo giá cũ. Bài thử giao diện nhập một giao dịch broker, xác nhận có R thực sau commission. Kết quả tương lai xuất hiện dần khi app chạy trên dữ liệu mới.
