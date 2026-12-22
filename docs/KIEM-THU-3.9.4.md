# Backtest M5 và đối chiếu broker · 3.9.4

Khuyến nghị giữ cấu hình 3.9.3 cho demo. Mỗi lệnh chia đôi khối lượng, TP1 1R, TP2 2R, dời phần còn lại về giá vào sau TP1. Chi phí khứ hồi giả định 0,50 USD/oz. Một kèo mỗi lúc, dừng nhận kèo sau hai lệnh thua trong ngày. Tín hiệu dùng M5 và mô phỏng khớp dùng M1.

## Thử tăng điểm tối thiểu

So sánh ngưỡng hiện hành 66 với ngưỡng 90 bằng cách chạy lại toàn bộ mô phỏng ở mỗi ngưỡng. Trong bảng, thắng là lệnh đóng có R dương sau spread. Sụt giảm tính theo thứ tự đóng lệnh.

| Mẫu | Ngưỡng | Thắng / đóng | Tỷ lệ | Tổng R | Sụt giảm |
|---|---:|---:|---:|---:|---:|
| Spot, tháng 2–12/2024 | 66 | 59/91 | 64,8% | +24,39 | 5,49 |
| Spot, tháng 2–12/2024 | 90 | 55/79 | 69,6% | +29,30 | 4,87 |
| Spot, tháng 2–12/2025 | 66 | 162/275 | 58,9% | +26,69 | 9,30 |
| Spot, tháng 2–12/2025 | 90 | 145/237 | 61,2% | +39,06 | 8,14 |
| XAUUSDT, 01/01–15/12/2026 | 66 | 130/242 | 53,7% | +11,76 | 10,82 |
| XAUUSDT, 01/01–15/12/2026 | 90 | 101/197 | 51,3% | −2,24 | 13,47 |

Mẫu 2024 gợi ý thử ngưỡng cao hơn. Năm 2025 và 2026 được dùng để kiểm tra lại cùng ngưỡng. Cả ba giai đoạn đều đã xuất hiện trong các đợt đánh giá trước. Nguồn XAUUSDT 2026 cũng khác nguồn spot. Cần dùng các tín hiệu demo mới để kiểm tra khả năng áp dụng với giá của broker.

## Chi phí phát sinh trên các lệnh đã khớp

Trên 242 lệnh của cấu hình 66 năm 2026, tăng tổng chi phí từ 0,50 lên 0,70 USD/oz sau khi đã chọn lệnh làm tổng R giảm từ +11,76 xuống +4,45, R trung bình giảm từ +0,049 xuống +0,018 và sụt giảm tăng từ 10,82R lên 11,74R. Tỷ lệ thắng vẫn là 53,7%. Phép thử cộng chi phí cố định, chưa mô phỏng tác động của spread biến động lên thời điểm chạm entry/SL/TP.

Trong thử nghiệm 3.9.3, nếu biết chi phí 0,70 ngay khi xét tín hiệu, bộ lọc chi phí sẽ loại thêm lệnh. Khi đó còn 127 lệnh đóng và tổng −7,96R. Hai phép thử trả lời hai câu hỏi khác nhau.

## Dùng bản mới

Trong **Nhật ký demo M5**, dòng **Khớp thực broker** hiển thị số tín hiệu có đủ giá vào, giá ra và commission trên tổng số tín hiệu của nhóm hiện tại, số có lãi và R trung bình. Cả dòng nhập tay và file broker đều dùng khoảng entry–SL kế hoạch để chuẩn hóa R. Spread đã nằm trong giá khớp. Các ticket cùng một tín hiệu được tổng hợp theo lot trước khi tính một kết quả cho tín hiệu đó. Thiếu commission thì dòng đó chưa tham gia số trung bình. Swap và phí khác ngoài commission chưa được tính. Nếu chỉ một phần nhỏ tín hiệu có dữ liệu, số trung bình chỉ đại diện cho phần đó. Cập nhật trên cùng thiết bị giữ nhóm demo hiện tại.

## Chạy lại

```sh
node tools/backtest.mjs --tf 5m --source histdata --csv dist/ban-giao/spot-2024.csv --from 2024-02-01 --until 2025-01-01 --one --max-loss-day 2 --spread 0.50 --min-conf 66
node tools/backtest.mjs --tf 5m --source xau-csv --csv dist/retest-3.9-20261216/xau-plus-dec15.csv --execution-m1 dist/ban-giao/XAUUSDT-M1.csv --from 2026-01-01 --until 2026-12-16 --one --max-loss-day 2 --spread 0.50 --min-conf 66 --realized-cost 0.70
```

Đổi ngưỡng sang 90 để kiểm tra cấu hình thử. Với spot 2025, dùng tệp spot-2025.csv và khoảng 2025-02-01 đến trước 2026-01-01. Gói bàn giao chứa bảy tệp JSON gồm cấu hình, kết quả và từng lệnh.
