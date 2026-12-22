# Bàn giao XAU Pro 3.9.1

M5 dùng TP1 0,75R, TP2 2R và chốt mỗi lần một nửa vị thế. Nếu chỉ đạt TP1 rồi phần còn lại về hòa vốn, cả vị thế thu khoảng 0,375R trước chi phí. Các khung khác dùng TP1 0,9R.

| Nguồn và giai đoạn, theo UTC | Đạt TP1 / lệnh đóng | Tỷ lệ | Tổng sau chi phí | Sụt giảm tối đa |
|---|---:|---:|---:|---:|
| XAUUSD spot, 01/02–31/12/2024 | 107/183 | 58,5% | +8,06R | 10,58R |
| XAUUSD spot, 01/02–31/12/2025 | 279/432 | 64,6% | +39,97R | 11,77R |
| XAUUSDT, 01/01–14/12/2026 | 192/316 | 60,8% | +19,20R | 15,95R |

Nến đóng M5 quyết định tín hiệu, M1 chấm khớp. Mô phỏng chi phí khứ hồi 0,30 USD/oz. Hai khoảng kiểm tra bổ sung 15–31/01/2024 và 15–31/01/2025 lần lượt đạt 3/5 và 8/12. Số lệnh còn ít. Kết quả 2026 đã tham gia lựa chọn TP1. Ở mức TP1 1R trước đây, cùng dữ liệu 2026 đạt 171/302 và +35,45R. Mục tiêu gần hơn tăng tần suất chạm TP1 đồng thời giảm tổng R trong phép thử.

## Cài đặt và chi phí

Trên Android, mở APK để cập nhật. Trên Chrome, giải nén ZIP extension vào thư mục cài hiện tại, bấm Reload và tải lại trang TradingView. Nhật ký tự ghi PA M5 được thống kê riêng theo phiên bản.

Trong Cài đặt, nhập chi phí **khứ hồi trên mỗi ounce**, quy đổi từ spread, commission và trượt giá theo broker. Giá trị ban đầu 0,30 USD/oz là giả định. Khi ước tính đạt 10% khoảng cách entry–SL, app chặn tín hiệu mới. Ngưỡng này do người phát triển chọn. Một kèo có SL 6 USD bị chặn khi chi phí từ 0,60 USD. Phí ước tính được lưu với kèo để tính R sau phí. Spread Swissquote hiển thị trên điện thoại khi dữ liệu còn mới là giá tham chiếu của nguồn đó.

Trên mẫu 2026, khi nhập 0,60 USD/oz, bộ lọc còn 191 lệnh đã đóng, 107 đạt TP1, tổng +0,39R. Khi nhập 1,00 USD/oz, bộ lọc chặn hết. Kết quả phụ thuộc vào ước tính người dùng nhập. Mô phỏng chưa có dữ liệu khớp thực của broker hoặc thứ tự từng tick trong phút.

SELL LIMIT M5 hiện là vùng theo dõi. Các thao tác lưu lệnh mới, sao chép và gửi Zalo từ thẻ vùng bán đã khóa. Lệnh đã ghi trước khi cập nhật vẫn được theo dõi. Thử nghiệm trước đây đặt trực tiếp vùng bán đạt 263/553 và −51,70R.

## Kiểm tra lại

Gói ZIP kèm kết quả từng lệnh, mã kiểm thử và các tệp dữ liệu. Trong thư mục replay, dùng Node.js.

```powershell
node tools/regression.mjs
node tools/sync-test.mjs
node tools/backtest.mjs --source xau-csv --csv dist/retest-3.9-20261216/xau-plus-dec15.csv --execution-m1 dist/ban-giao/XAUUSDT-M1.csv --tf 5m --from 2026-01-01 --until 2026-12-15 --one --max-loss-day 2 --spread 0.30
node tools/backtest.mjs --source histdata --csv dist/ban-giao/spot-2025.csv --tf 5m --from 2025-02-01 --until 2026-01-01 --one --max-loss-day 2 --spread 0.30
```
