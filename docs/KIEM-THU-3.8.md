# XAU Pro 3.8.0 · Kiểm thử M5

**106 trong 169 lệnh đã đóng chạm TP1 (62,7%) trong giai đoạn kiểm tra riêng. Tổng sau spread là −0,14R.** Kết quả này chưa cho thấy lợi nhuận ổn định. Tỷ lệ chạm TP1 tăng chủ yếu vì mục tiêu gần hơn.

## Thay đổi

- Price Action M5 chốt nửa đầu tại 0,6R. Nửa còn lại giữ mục tiêu 2R và dời điểm dừng về giá vào sau TP1. Nếu nửa sau hòa thì tổng gộp là +0,30R. Nếu cả hai chạm mục tiêu thì tổng gộp là +1,30R. Một lần dừng lỗ trước TP1 là −1R. Một R bằng mức rủi ro ban đầu của cả hai nửa.
- Các khung PA khác giữ 0,9R. Các lệnh cũ vẫn dùng mức đã lưu. Kết quả dưới đây chỉ áp dụng cho PA M5 tự động. Không bao gồm Gemini, lệnh thủ công hoặc LIMIT.
- M5 yêu cầu đủ 25 nến H1 đã đóng và kiểm tra nến M5 mới nhất có liền mạch. Hai giao diện chặn cảnh báo trùng, lệnh STOP đã vượt điểm kích hoạt tại thời điểm kiểm tra và lệnh hết hạn.
- Tab **Thống kê** tách dòng **PA M5 v3.8 · tự ghi** trên các lệnh còn trong nhật ký. Tỷ lệ tính trên lệnh đã đóng. R hiển thị trong nhật ký là R trước phí. Bản Chrome giữ tối đa 100 mục, điện thoại giữ 200.

## Kết quả năm 2026 theo UTC

| Mẫu | TP1 | Chạm TP1 / đã đóng | Tỷ lệ | TP2 | Tổng sau spread | Sụt tối đa |
|---|---:|---:|---:|---:|---:|---:|
| Chọn cấu hình 01/01–31/08 | 0,9R | 168/304 | 55,3% | 29,9% | +16,92R | 9,36R |
| Chọn cấu hình 01/01–31/08 | 0,6R | 226/347 | 65,1% | 24,8% | +17,13R | 8,58R |
| Kiểm tra riêng 01/09–14/12 | 0,9R | 74/147 | 50,3% | 23,8% | −11,64R | 23,63R |
| Kiểm tra riêng 01/09–14/12 | 0,6R | 106/169 | 62,7% | 23,1% | −0,14R | 15,71R |
| Toàn kỳ 01/01–14/12 | 0,9R | 242/451 | 53,7% | 27,9% | +5,28R | 23,63R |
| Toàn kỳ 01/01–14/12 | 0,6R | 332/516 | 64,3% | 24,2% | +16,98R | 15,71R |

So sánh hai mức TP1 trên cùng trình mô phỏng đã sửa quy tắc chặn trùng và làm tròn giá. Số lệnh thay đổi vì thời điểm đóng lệnh và thời gian được phép nhận tín hiệu tiếp theo thay đổi. Mẫu tháng 1–8 dùng để so sánh TP1 ở 0,9R, 0,8R, 0,7R, 0,65R và 0,6R. Mẫu tháng 9–12 được giữ riêng khi chọn TP1 lần này. Phiên bản trước của dự án đã từng báo cáo trên một phần giai đoạn đó.

| Tháng kiểm tra | Chạm TP1 / đã đóng | Tỷ lệ | R sau spread |
|---|---:|---:|---:|
| 09 | 38/50 | 76,0% | +13,05R |
| 10 | 30/52 | 57,7% | −5,58R |
| 11 | 25/46 | 54,3% | −5,63R |
| 01–14/12 | 13/21 | 61,9% | −1,98R |

Các tháng được nhóm theo ngày tạo tín hiệu. Trong 169 lệnh, 39 lệnh đạt TP2, 67 lệnh chốt TP1 rồi hòa nửa sau, 63 lệnh dừng lỗ. 59 lệnh chờ bị hủy được loại khỏi mẫu. Tổng gộp +7,80R. Khi tăng spread giả định từ 0,30 lên 0,50 USD, tổng giảm từ −0,14R xuống −5,44R.

## Dữ liệu và giới hạn

Dữ liệu [Binance XAUUSDT](https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=5m&startTime=1788220800000&limit=1500) gồm 106.175 nến M5 liên tục, có dữ liệu tháng 12/2025 để khởi tạo chỉ báo. Dùng giá hợp đồng XAUUSDT gốc, không có lịch sử hiệu chỉnh giá spot từng thời điểm. Giá XAUUSD của sàn khác và kết quả trên TradingView có thể khác.

Lọc giờ giao dịch theo lịch tuần, gộp H4 theo New York. Mỗi lúc giữ tối đa một lệnh, nghỉ sau hai lần SL trong ngày giao dịch. Mô phỏng làm tròn mức giá đến cent và chặn lệnh cùng chiều, cùng khung, cách giá vào dưới 2,20 USD khi lệnh trước còn mở hoặc chưa đủ 30 phút từ lúc tạo.

Mô phỏng theo nến M5, không có thứ tự từng giao dịch trong nến. Khi cả SL và TP đều bị chạm, mô hình ưu tiên SL. Không ghi TP ngay trong nến khớp STOP. Không mô phỏng tin tức, độ trễ, trượt giá thực tế, hoa hồng hay phí qua đêm. Kết quả lịch sử không đảm bảo tỷ lệ tương lai.

## Chạy lại từ thư mục dự án

```powershell
node tools/regression.mjs
node tools/backtest.mjs --source xau-csv --csv dist/XAUUSDT-5m-20261215.csv --tf 5m --from 2026-09-01 --until 2026-12-15 --one --max-loss-day 2 --spread 0.30
```

Mốc cuối không bao gồm ngày 15/12. Thêm `--tp1 0.9` để chạy đối chứng. Đổi ngày bắt đầu thành `2026-01-01` để xem toàn kỳ. CSV có SHA-256 `75624ad748a97fba4297ff28822916c96aff71887e11bff6abf9b1afa9554dce`.
