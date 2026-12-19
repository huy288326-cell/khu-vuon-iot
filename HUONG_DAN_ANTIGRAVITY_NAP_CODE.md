# HƯỚNG DẪN CHO ANTIGRAVITY: BIÊN DỊCH, NẠP CODE & TRIỂN KHAI (GIAI ĐOẠN 1)

> **Tệp hướng dẫn thực thi dành cho Google Antigravity Agent**  
> **Thư mục nguồn:** `/Users/nguyenut/Downloads/DU_AN_KHU_VUON_HUB_GD1`  
> **Kiến trúc:** Web (`index.html`) ↔ **ESP32 Chính (`Bo_Dieu_Khien_Chinh`)** (MQTT + Google Apps Script) ↔ **ESP32 Mái che + Phun sương + Bơm (`Mai_Che`)** & **ESP32-C3 Đèn chiếu sáng (`Den_Chieu_Sang`)** qua **ESP-NOW 2 chiều**. Board `Mai_Che` dùng chung cho **mái che**, **phun sương (GPIO18)**, **động cơ bơm nước (GPIO19)** và **động cơ bơm phân (GPIO23)**; ESP8266 `Phun_Suong` cũ **không còn sử dụng**. Chế độ `AUTO` tính ngưỡng chăm sóc theo kết quả **AI nhận diện cây** (`NhanDien_Cay`); đèn tự bật khi ánh sáng `< 35%` (tắt `≥ 45%`) hoặc khi AI báo sâu bệnh + ánh sáng `< 50%` (hiệu lực 30 phút).

---

## 1. Danh sách tệp trong gói Giai đoạn 1

| STT | Tệp | Vai trò | Bo mạch / Nền tảng đích |
| :-: | :--- | :--- | :--- |
| 1 | `Bo_Dieu_Khien_Chinh/Bo_Dieu_Khien_Chinh.ino` | Hub trung tâm (MQTT Gateway + ESP-NOW Master + AI Auto Care) | ESP32 (`esp32:esp32:esp32`) |
| 2 | `Phun_Suong/Phun_Suong.ino` | *(Cũ — không còn sử dụng)* Node Phun sương ESP8266; đã gộp vào `Mai_Che` | NodeMCU 1.0 ESP-12E (tham chiếu) |
| 3 | `Mai_Che/Mai_Che.ino` | ESP32 dùng chung: Mái che (A4988) + Phun sương (GPIO18) + Bơm nước (GPIO19) + Bơm phân (GPIO23); nhận lệnh ESP-NOW từ ESP32 Chính | ESP32 (`esp32:esp32:esp32`) |
| 4 | `Bo_Dieu_Khien_Chinh/Google_Apps_Script.gs` | Backend trích xuất ngưỡng chăm sóc AI & đồng bộ trạng thái | Google Apps Script (giữ nguyên Deployment URL cũ) |
| 5 | `Web/index.html` | Giao diện điều khiển nối trực tiếp ESP32 Chính (`hub/cmd`, `hub/state`) | GitHub Pages (`khu-vuon-iot`) |
| 6 | `Den_Chieu_Sang/Den_Chieu_Sang.ino` | Node Đèn chiếu sáng nhận lệnh ESP-NOW từ ESP32 Chính (relay GPIO3, active HIGH) | ESP32-C3 (`esp32:esp32:esp32c3:CDCOnBoot=cdc`) |

---

## 2. Quy tắc bắt buộc cho Antigravity khi thực thi

1. **KHÔNG tự ý đổi chân phần cứng (pinout)**, Wi-Fi mặc định (khai báo trong `secrets.h` cùng thư mục sketch, KHÔNG commit lên GitHub), hay URL Google Apps Script đã cấu hình sẵn.
2. **Nạp tuần tự từng bo mạch một**: Trước mỗi lần nạp, hỏi người dùng cắm đúng bo mạch tương ứng (hoặc kiểm tra cổng serial mới xuất hiện qua `arduino-cli board list`), xác nhận đúng cổng `/dev/cu.*` rồi mới chạy `upload`.
3. **Biên dịch kiểm lỗi trước khi nạp**: Luôn chạy `arduino-cli compile` thành công (exit code `0`) cho cả 3 firmware trước khi yêu cầu cắm mạch nạp.
4. **Kiểm tra Serial Monitor sau mỗi lần nạp** (baud `115200`, 5–8 giây) để xác nhận mạch khởi động sạch, không bootloop, và ghi nhận **kênh Wi-Fi (`Kenh: X`)**.

---

## 3. Bước 0 — Chuẩn bị `arduino-cli`, Core và Thư viện (macOS)

Antigravity chạy các lệnh sau trong Terminal để đảm bảo đủ trình biên dịch và thư viện:

```bash
# 1. Kiểm tra hoặc cài đặt arduino-cli
which arduino-cli || brew install arduino-cli

# 2. Khởi tạo cấu hình và thêm URL board ESP32 + ESP8266
arduino-cli config init --overwrite
arduino-cli config add board_manager.additional_urls \
  https://espressif.github.io/arduino-esp32/package_esp32_index.json \
  https://arduino.esp8266.com/stable/package_esp8266com_index.json
arduino-cli core update-index

# 3. Cài đặt core ESP32 (3.x) và ESP8266 (3.x)
arduino-cli core install esp32:esp32
arduino-cli core install esp8266:esp8266

# 4. Cài đặt các thư viện bắt buộc
arduino-cli lib install "PubSubClient"
arduino-cli lib install "Adafruit SSD1306"
arduino-cli lib install "Adafruit GFX Library"
arduino-cli lib install "DHT sensor library"
arduino-cli lib install "Adafruit Unified Sensor"
```

> **Wi-Fi cá nhân:** mỗi thư mục sketch (`Bo_Dieu_Khien_Chinh`, `Mai_Che`, `Den_Chieu_Sang`) có `secrets.example.h`. Sao chép thành `secrets.h` rồi điền `KV_WIFI_SSID` / `KV_WIFI_PASS` trước khi biên dịch. Tệp `secrets.h` đã nằm trong `.gitignore`, không đưa lên GitHub.

---

## 4. Bước 1 — Biên dịch kiểm tra cả 3 firmware trước khi nạp

```bash
BASE="/Users/nguyenut/Downloads/DU_AN_KHU_VUON_HUB_GD1"

# 1) Compile ESP32 Chính (Hub Trung Tâm)
arduino-cli compile --fqbn esp32:esp32:esp32 "$BASE/Bo_Dieu_Khien_Chinh"

# 2) (Cũ, không bắt buộc) Compile ESP8266 Phun Sương — đã thay bằng Mai_Che
# arduino-cli compile --fqbn esp8266:esp8266:nodemcuv2:xtal=160 "$BASE/Phun_Suong"

# 3) Compile ESP32 Mái Che + Phun sương + Bơm (A4988 + NEMA14, GPIO18/19/23)
arduino-cli compile --fqbn esp32:esp32:esp32 "$BASE/Mai_Che"

# 4) Compile ESP32-C3 Đèn chiếu sáng (relay GPIO3, bật USB CDC để đọc Serial qua cáp USB)
arduino-cli compile --fqbn esp32:esp32:esp32c3:CDCOnBoot=cdc "$BASE/Den_Chieu_Sang"
```

> **Lưu ý nếu gặp lỗi biên dịch:**
> - Nếu `Mai_Che.ino` báo lỗi tại `timerBegin(STEP_ISR_HZ)`: nguyên nhân là đang dùng **ESP32 Core 2.x** thay vì **Core 3.x**. Hãy nâng cấp `esp32:esp32` lên bản `3.x` (`arduino-cli core upgrade esp32:esp32`).
> - Nếu thiếu thư viện `Adafruit_BusIO`: chạy `arduino-cli lib install "Adafruit BusIO"`.
> - Nếu sửa lỗi biên dịch, **giữ nguyên struct `KvEspNowPacket`** (`magic = 0x4B563031UL`, `__attribute__((packed))`) đồng nhất ở các tệp `.ino`.

---

## 5. Bước 2 — Nạp lần lượt từng bo mạch & Kiểm tra Serial

Trước mỗi mạch, tìm cổng USB đang cắm:

```bash
arduino-cli board list
# Hoặc xem trực tiếp thiết bị serial trên macOS:
ls /dev/cu.usb* /dev/cu.SLAB* /dev/cu.wchusb* 2>/dev/null
```

### 5.1. Nạp ESP32 Chính (`Bo_Dieu_Khien_Chinh`)
```bash
PORT_HUB="<điền_cổng_cu_của_ESP32_Chính>"
arduino-cli upload -p "$PORT_HUB" --fqbn esp32:esp32:esp32 "$BASE/Bo_Dieu_Khien_Chinh"
```
**Tiêu chí đạt trên Serial `115200`:**
- Hiện `[OLED] OK`, kết nối Wi-Fi thành công.
- Hiện `[HUB ESP-NOW] San sang | Kenh: <X> | MAC: ...` (ghi nhớ số kênh `<X>`).
- Hiện `[HUB MQTT] Da ket noi broker.emqx.io (San sang nhan lenh tu Web)`.

### 5.2. (Cũ — không còn sử dụng) ESP8266 Phun Sương (`Phun_Suong`)
> Đã bỏ ESP8266; phun sương + bơm nước + bơm phân chuyển sang board ESP32 `Mai_Che` (xem 5.3).

### 5.3. Nạp ESP32 Mái Che + Phun sương + Bơm (`Mai_Che`)
```bash
PORT_ROOF="<điền_cổng_cu_của_ESP32_Mái_Che>"
arduino-cli upload -p "$PORT_ROOF" --fqbn esp32:esp32:esp32 "$BASE/Mai_Che"
```
**Chân phần cứng:**
- Mái che: `GPIO25` EN, `GPIO26` STEP, `GPIO27` DIR, `GPIO33` D33 (MỞ), `GPIO32` D32 (ĐÓNG).
- **Phun sương: `GPIO18`** — active HIGH (`HIGH` = bật, `LOW` = tắt).
- **Động cơ bơm nước: `GPIO19`** — active HIGH.
- **Động cơ bơm phân: `GPIO23`** — active HIGH.
- Nếu relay kích mức thấp, đổi `OUT_ACTIVE_HIGH = false` trong `Mai_Che.ino`.

**Tiêu chí đạt trên Serial `115200`:**
- Hiện `[ESP-NOW] Mai che + phun suong san sang | Kenh: <X>`.
- Hiện `Phun suong=GPIO18 | Bom nuoc=GPIO19 | Bom phan=GPIO23 (ACTIVE HIGH)`.
- Khi gửi lệnh từ Web/ESP32 Chính: hiện `[ESP-NOW] Hub -> MO/DONG mai che`, `[ESP-NOW] Hub -> BAT/TAT phun suong`.
- Lệnh tại chỗ: Serial `MIST ON|OFF`, `WATER ON|OFF`, `FERT ON|OFF`, `STATUS`; hoặc Web nội bộ `http://<IP_ESP32>/`.
- `Mai_Che` gửi heartbeat `MSG_MIST_STATE` lên Hub (cùng `g_lastHubRxMs`), Web hiện `Phun sương ESP-NOW: 🟢 Online`.

### 5.4. Nạp ESP32-C3 Đèn chiếu sáng (`Den_Chieu_Sang`)
```bash
PORT_LIGHT="<điền_cổng_cu_của_ESP32-C3>"
arduino-cli upload -p "$PORT_LIGHT" --fqbn esp32:esp32:esp32c3:CDCOnBoot=cdc "$BASE/Den_Chieu_Sang"
```
**Tiêu chí đạt trên Serial `115200`:**
- Hiện `[WIFI] Da ket noi: <SSID> | IP: ... | Kenh: <X>` (dùng USB CDC nên mở đúng cổng `/dev/cu.usbmodem*`).
- Hiện `[ESP-NOW] Den chieu sang san sang | Kenh: <X>` — **trùng kênh `<X>` với ESP32 Chính**.
- Relay nối **GPIO3 – IN, active HIGH** (HIGH = đèn BẬT, LOW = đèn TẮT); lúc boot chân được kéo LOW để đèn tắt an toàn. Nếu module relay kích mức THẤP, đổi `RELAY_ACTIVE_LOW = true` trong `Den_Chieu_Sang.ino`.
- Sau khi ESP32 Chính chạy firmware mới: thẻ **Đèn chiếu sáng** trên Web hiện `🟢 Online`, bấm **Bật đèn / Tắt đèn** thì relay đổi trạng thái tức thì và Hub nhận `MSG_LIGHT_STATE`.
- Kênh dự phòng tại chỗ: mở `http://<IP_ESP32-C3>/` hoặc Serial `ON | OFF | TOGGLE | STATUS`.

---

## 6. Bước 3 — Triển khai Google Apps Script & Web GitHub Pages

1. **Google Apps Script**:
   - Mở dự án Google Apps Script hiện tại của bảng tính Khu Vườn.
   - Dán toàn bộ nội dung tệp `Bo_Dieu_Khien_Chinh/Google_Apps_Script.gs`.
   - Chọn **Deploy → Manage deployments → Edit (biểu tượng bút) → Version: New version → Deploy** *(tuyệt đối giữ nguyên Deployment URL cũ để các mạch không cần sửa URL)*.
2. **Web (`Web/index.html`)**:
   - Copy tệp `/Users/nguyenut/Downloads/DU_AN_KHU_VUON_HUB_GD1/Web/index.html` ghi đè vào `index.html` trong thư mục repo GitHub Pages (`khu-vuon-iot`) rồi commit & push:
     ```bash
     git add index.html
     git commit -m "feat: ket noi Web truc tiep ESP32 Chinh (Hub ESP-NOW + AI Auto Care)"
     git push
     ```

---

## 7. Bước 4 — Checklist nghiệm thu hệ thống sau khi nạp

- [ ] Mở Web Dashboard → thẻ **Quy tắc tự động theo cây AI nhận diện** hiện `🟢 ESP32 Chính Online`.
- [ ] Mục **Kiến trúc Hub Trung Tâm** hiện `Mái che (ESP-NOW): 🟢 Online`, `Phun sương (Mai_Che GPIO18): 🟢 Online` và thẻ **Bơm nước & bơm phân** hiện `🟢 ESP32 Mai_Che Online (ESP-NOW) | GPIO19: LOW | GPIO23: LOW`.
- [ ] Chuyển Mái che sang **Thủ công** → bấm **Đóng / Mở** → động cơ phản hồi gần như tức thì qua ESP32 Chính.
- [ ] Chuyển Phun sương sang **Thủ công** → bấm **Bật / Tắt** → `Mai_Che` bật/tắt `GPIO18` (HIGH = bật) tức thì; kiểm tra log `[PHUN SUONG] BAT/TAT`.
- [ ] Thẻ **Bơm nước & bơm phân** → bấm **Bật/Tắt bơm nước** (`GPIO19`) và **Bật/Tắt bơm phân** (`GPIO23`) → `Mai_Che` đổi mức HIGH/LOW tương ứng, trạng thái trên Web cập nhật (dự phòng: Web nội bộ `http://<IP_Mai_Che>/` hoặc Serial `WATER ON|OFF`, `FERT ON|OFF`).
- [ ] Chuyển cả hai về **Tự động** → bấm **🤖 Đồng bộ AI → ESP32** → xác nhận tên cây và 4 ngưỡng (`tempMax`, `humMin`, `soilMin`, `lightMax`) hiển thị đúng trên Web và log `[AI-SYNC]` trên Serial ESP32 Chính.
- [ ] Thẻ **Đèn chiếu sáng** hiện `🟢 ESP32-C3 Online (ESP-NOW)`; **Thủ công** bấm Bật/Tắt đèn thì relay GPIO3 đổi trạng thái; **Tự động** bật khi ánh sáng `< 35%`, tắt khi `≥ 45%`, và khi AI báo sâu bệnh + ánh sáng `< 50%` (hiệu lực 30 phút).

---

## 8. Prompt mẫu để giao việc trực tiếp cho Antigravity

Bạn chỉ cần dán đoạn này vào Antigravity:

> Đọc tệp `/Users/nguyenut/Downloads/DU_AN_KHU_VUON_HUB_GD1/HUONG_DAN_ANTIGRAVITY_NAP_CODE.md` và làm theo đúng từng bước: kiểm tra cài đặt `arduino-cli`, core ESP32 và các thư viện cần thiết; biên dịch kiểm lỗi trước cho firmware (`Bo_Dieu_Khien_Chinh`, `Mai_Che`, `Den_Chieu_Sang`); sau đó hướng dẫn mình cắm từng mạch để nạp lần lượt và đọc Serial 115200 xác nhận trùng kênh Wi-Fi + bắt tay ESP-NOW thành công.
