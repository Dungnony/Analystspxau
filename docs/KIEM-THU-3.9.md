# Kết quả M5 của XAU Pro 3.9.0

Trên 72.491 nến M5 của hợp đồng XAUUSDT từ 01/01 đến hết 14/12/2026 theo UTC, cấu hình phát hành đạt TP1 ở **171/302 lệnh đã đóng (56,6%)**. Mục tiêu 80% còn cách 23,4 điểm phần trăm. Có 95 lệnh chờ đã hủy, 0 lệnh mở cuối kỳ. Tỷ lệ đạt TP2 là 31,8%.

## Chọn mục tiêu chốt lời

R là khoảng cách từ giá vào đến SL ban đầu. Với hai phần bằng nhau, TP1 ở 1R rồi phần còn lại thoát hòa vốn cho +0,50R trên cả vị thế trước phí. Nếu cả hai phần đạt mục tiêu 1R và 2R thì tổng là +1,50R.

| Cấu hình M5 | Đạt TP1 / đã đóng | Tỷ lệ | Tổng sau spread | Sụt giảm tối đa |
|---|---:|---:|---:|---:|
| v3.8, TP1 0,60R | 332/516 | 64,3% | +16,98R | 15,71R |
| TP1 1R, trước lọc ATR | 229/445 | 51,5% | +7,23R | 16,80R |
| Lọc ATR, TP1 0,75R | 187/312 | 59,9% | +18,54R | 15,95R |
| **v3.9, lọc ATR, TP1 1R** | **171/302** | **56,6%** | **+35,45R** | **8,61R** |

Bản phát hành dùng TP1 1R cho M5 và 0,9R cho các khung khác. Bộ lọc mới trên M5 nhận ATR từ 2 đến dưới 5 USD. Chọn 1R vì tổng R sau spread và sụt giảm trong mẫu. Kết quả gộp là +50,51R, trung bình sau spread là +0,117R mỗi lệnh đã đóng, profit factor 1,26.

| TP1 sau lọc | 01/01–31/08 đạt TP1 | Tổng sau spread | 01/09–14/12 đạt TP1 | Tổng sau spread |
|---|---:|---:|---:|---:|
| 0,75R | 123/196 | +24,46R | 64/116 | −5,93R |
| 0,80R | 122/196 | +26,14R | 62/116 | −7,13R |
| 0,90R | 114/190 | +27,93R | 60/114 | −4,82R |
| 1,00R | 108/187 | +28,79R | 63/115 | +6,66R |

Cả hai giai đoạn đã được xem khi chọn tham số. Hiệu quả trên dữ liệu mới cần được đo riêng. Dữ liệu mô phỏng là nến hợp đồng XAUUSDT. Giá spot của từng broker, spread thực tế, trượt giá, phí giao dịch, phí qua đêm và tác động của tin tức có thể thay đổi kết quả.

## SELL LIMIT và dự báo

Chạy mô phỏng riêng việc đặt LIMIT trực tiếp ở vùng M5, cùng thời gian và spread. Riêng SELL LIMIT có 251/538 lệnh đã đóng đạt TP1 (46,7%), tổng −60,07R. Gộp BUY và SELL có 418/901 (46,4%), tổng −98,05R. Bảng đa khung hiển thị vùng tham khảo, thời điểm chạm và lệnh đã lưu. Người dùng quyết định vùng nào được ghi vào nhật ký. Mô phỏng này đặt trực tiếp theo vùng nên kết quả của thao tác lưu thủ công sẽ khác.

Dự báo dùng nến đã đóng của đúng khung, neo vùng dự kiến vào giá đóng. Hai biên của vùng 80% là phân vị 10 và 90 của các mẫu lịch sử. Tab dự báo hiển thị độ phủ đo được khi thử lại. Nhật ký được lưu riêng trên mỗi thiết bị.

## Chạy lại

Đặt thư mục làm việc tại gốc dự án. Dữ liệu đầu vào và kết quả từng lệnh nằm trong thư mục `dist`.

```powershell
node tools/regression.mjs
node tools/sync-test.mjs
node tools/backtest.mjs --source xau-csv --csv dist/XAUUSDT-5m-20261215.csv --tf 5m --from 2026-01-01 --until 2026-12-15 --one --max-loss-day 2 --spread 0.30 --json dist/XAU-Pro-v3.9.0-M5.json
```

Thêm `--tp1 0.75` để kiểm tra mức 0,75R. Thêm `--no-selective` để tắt bộ lọc ATR mới. Chạy riêng với `--limits` và đổi đường dẫn JSON để kiểm tra các vùng LIMIT. Mô phỏng dùng một kèo mỗi lần và dừng sau hai lệnh thua trong ngày. Nếu SL và TP cùng nằm trong nến khi thứ tự chưa rõ, mô phỏng ưu tiên kết quả bất lợi.

[Chi tiết từng lệnh Price Action](../dist/XAU-Pro-v3.9.0-M5.json) · [Chi tiết các lệnh LIMIT](../dist/XAU-Pro-v3.9.0-LIMIT-M5.json)
