# Kiểm thử APK và tiện ích PC 3.9.6

Kiểm tra trực tiếp các tệp trong bộ bàn giao. APK có versionCode 396, versionName 3.9.6 và chữ ký v2/v3 hợp lệ. SHA-256 của APK là `A13DE60DB0A0E91271F2D748C3ED94A56DE76D3F075BC65333970EAF90E0915A`. SHA-256 của ZIP Chrome là `98B92090B22DD95A4C16C9D687D69A06419C0A6057CEDE2CC551714E1480BE98`.

| Phép thử | Kết quả quan sát |
|---|---|
| Cài APK trên Pixel 9 Pro ảo, Android 17 API 37 | Hai lần cài và khởi động lạnh thành công, khoảng 3,7 và 4,2 giây trên máy thử. |
| Điều hướng Android | Mở Phân tích, Biểu đồ, Dự báo, Thống kê và Cài đặt. Mở nhật ký, đưa app xuống nền bằng Home và trở lại được. |
| Báo giá Android | Nhận tick WebSocket, hiển thị nguồn Swissquote khi hiệu chỉnh thành công. Tắt mạng làm xuất hiện cảnh báo giá trễ. Lần thử ngắt Wi-Fi và dữ liệu ghi nhận “Trễ · 11s”; bật lại ghi nhận “WS · 0s” với cùng PID. |
| Nhập file trên APK | Mở bộ chọn file hệ thống, chọn CSV thật từ Downloads và trở về app. Bộ nhập yêu cầu tên tài khoản. Sau khi điền, app đọc ticket và báo không có tín hiệu phù hợp trong nhật ký thử trống. |
| Gián đoạn khi thử | App về Home một lần. Android ghi PACKAGE UPDATED do cập nhật com.google.android.webview. Khởi động lại và lặp lại chuỗi thao tác thành công. Một phép thử dùng chế độ máy bay bị treo ở công cụ ADB; phép thử mạng ở trên chạy trên phiên máy ảo sạch. |
| Tiện ích trên PC Windows | Giải nén đúng ZIP, nạp vào Chromium bằng hồ sơ tạm. Kiểm tra chèn giao diện, chuyển năm tab và ô chọn file trên trang biểu đồ mô phỏng; trên trang TradingView XAUUSD công khai, giao diện hiển thị giá. |
| Kiểm thử chức năng | Bộ kiểm thử đồng bộ sáu khung, vòng đời lệnh, nhật ký demo, chống ghi trùng và bộ nhập broker đều đạt. Chrome headless xác nhận nhập dữ liệu MT5 mẫu có tín hiệu phù hợp và cập nhật thống kê commission. |

Trong các phép thử này chưa tái hiện lỗi của XAU Pro cần sửa. Phạm vi Android là máy ảo x86_64. Các phép thử chưa xác nhận hoạt động trên điện thoại vật lý, theo dõi nền nhiều giờ khi khóa màn hình, gửi qua dịch vụ cần khóa riêng, hay thực thi script trong terminal MT5.
