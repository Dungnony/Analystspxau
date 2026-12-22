# Kiểm tra M5 · 3.9.5

Giữ TP1 1R, TP2 2R, mỗi phần nửa khối lượng, ngưỡng 66 và spread giả định 0,50 USD/oz. Chiến lược nhận một kèo mỗi lúc và dừng nhận kèo sau hai lệnh thua trong ngày.

## Sửa cách ghi nhận hòa vốn

Ví dụ một lệnh BUY đã khớp ở 4.000, SL 3.995, TP1 4.005, TP2 4.010. Nến tiếp theo có giá cao nhất 4.006, thấp nhất 3.999 và đóng ở 4.000. Giá đã đạt TP1 rồi quay về entry trước khi nến kết thúc. Bản mới đóng nửa sau tại hòa vốn ngay trong nến đó, ghi +0,50R trước spread cho cả kèo. Trước đây nhật ký có thể để nửa sau mở sang nến kế tiếp. Luật tương ứng áp dụng cho SELL, cho quá trình khôi phục nhật ký từ nến M1 và cho nhóm tick có giá cuối trên Chrome. Khi chỉ có giá cao/thấp, thứ tự chạm vẫn có thể chưa xác định.

## Chạy lại từ dữ liệu giá

| Dữ liệu | Có lãi / đã đóng | Tổng R sau spread | Sụt giảm tối đa | Tổng R nếu chi phí thực là 0,70 trên cùng lệnh |
|---|---:|---:|---:|---:|
| Spot, tháng 2–12/2024 | 59/91 (64,8%) | +24,39 | 5,49 | +21,53 |
| Spot, tháng 2–12/2025 | 162/275 (58,9%) | +26,69 | 9,30 | +18,14 |
| XAUUSDT, 01/01–15/12/2026 | 130/242 (53,7%) | +11,76 | 10,82 | +4,45 |
| Spot, 15–31/01/2024 | 1/2 | +0,36 | 1,08 | — |
| Spot, 15–31/01/2025 | 3/5 | +2,09 | 1,09 | — |

So sánh với 3.9.4 trên ba mẫu chính cho cùng danh sách tín hiệu, trạng thái cuối và thời điểm đóng. Hai đoạn tháng 1 nằm ngoài ba cửa sổ chính và quy mô chỉ bảy lệnh đóng. Dữ liệu 2026 từng được dùng khi tinh chỉnh. Nến M1 và chi phí cố định chưa mô phỏng toàn bộ chênh lệch bid/ask, trượt giá hay thứ tự mọi tick của broker. Tiếp tục đối chiếu các tín hiệu demo mới và R sau commission từ lịch sử broker trước khi đổi bộ lọc.

Gói phát hành kèm năm tệp JSON có cấu hình, danh sách lệnh và thống kê. Có thể chạy lại bằng các lệnh trong [báo cáo 3.9.4](KIEM-THU-3.9.4.md) với cùng dữ liệu, thêm `--realized-cost 0.70` cho ba mẫu chính. Hai mẫu bổ sung dùng `--from YYYY-01-15 --until YYYY-02-01` trên nguồn histdata từng năm.
