// ============================================================================
// BO DIEU KHIEN CHINH - ESP32 + OLED I2C + DHT11 + dat + mua + anh sang
// ----------------------------------------------------------------------------
// PHAN CUNG:
//   - Bo mach : ESP32 (ESP32-D0WD-V3)
//   - OLED    : SSD1306 0.96" 128x64, SDA GPIO21, SCL GPIO22
//   - DHT11   : GPIO4
//   - Do am dat  (analog) : GPIO35 (ADC1_CH7)
//   - Cam bien mua (AO)   : GPIO32 (ADC1_CH4)
//   - Anh sang / LDR (AO) : GPIO34 (ADC1_CH6)
//   - Nut nhan : GPIO13 -> GND, INPUT_PULLUP
//       + Nhan ngan (~0.1 s) : BAT / TAT OLED
//       + Nhan giu >= 3 s : vao CHE DO SETUP (dung doc cam bien, chay web cai dat)
//           + Web: SSID / mat khau WiFi moi + chu ky doc + chu ky gui (luu vao Flash)
//           + Nhấn LUU: OLED "DANG LUU" -> "DA LUU" -> dem 3-2-1 -> thoat, doc lai
//           + Nhan ngan khi dang dem: quay lai man hinh SETUP
//           + Nhan giu 3s trong SETUP: thoat setup khong luu
//       + KHONG BAO GIO xoa bo dem SRAM khi vao setup / doi WiFi.
//
// GUI DU LIEU:
//   - HTTP POST JSON -> Google Apps Script
//   - Header: Content-Type: application/json
//   - WiFiClientSecure + client.setInsecure()
//   - Che do nhanh: POST nhan 302 la coi nhu da ghi Sheet thanh cong.
//   - JSON: {"temp":float,"hum":float,"soil":int,"rain":"...","sky":"..."}
//
// LOGIC (millis(), khong delay() chan chuong trinh):
//   - Co WiFi: doc moi CHU_KY_DOC (mac dinh 1 s); gui ngay khi trang thai doi,
//     hoac dinh ky sau CHU_KY_GUI (mac dinh 60 s).
//   - Mat WiFi: CHI doc 1 lan/60 s, luu vao SRAM (vong cung 48 ban ghi, ghi de cu nhat).
//     Co lai WiFi -> day toan bo SRAM len Google Sheets ngay.
//   - Cau hinh (SSID, mat khau, 2 chu ky) luu trong Preferences (Flash), doc lai khi boot.
// ============================================================================

#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <DHT.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <Preferences.h>
#include <PubSubClient.h>
#include <esp_now.h>
#include <esp_idf_version.h>
#include <math.h>
#include "esp_wifi.h"   // esp_wifi_set_mode(): doi mode WiFi khong bi loi netstack tren core 3.x
#if __has_include("secrets.h")
#include "secrets.h"
#else
#include "secrets.example.h"
#endif

// ---------------------------------------------------------------------------
// 1. CHAN PHAN CUNG
// ---------------------------------------------------------------------------
const uint8_t CHAN_ANH_SANG  = 34;
const uint8_t CHAN_DO_AM_DAT = 35;
const uint8_t CHAN_MUA       = 32;
const uint8_t CHAN_DHT11     = 4;
const uint8_t PIN_NUT_CAI_DAT = 13;

#define LOAI_DHT DHT11
DHT dht11(CHAN_DHT11, LOAI_DHT);

// ---------------------------------------------------------------------------
// 2. OLED
// ---------------------------------------------------------------------------
#define OLED_WIDTH   128
#define OLED_HEIGHT  64
#define OLED_RESET   -1
#define OLED_ADDRESS 0x3C
Adafruit_SSD1306 oled(OLED_WIDTH, OLED_HEIGHT, &Wire, OLED_RESET);

// ---------------------------------------------------------------------------
// 3. CAU HINH GUI DU LIEU
// ---------------------------------------------------------------------------
const char *GOOGLE_SCRIPT_URL =
    "https://script.google.com/macros/s/"
    "AKfycbzX-9G3QOfxkoMPGMQaOGReEtEFJuv05bhfZ4Zt48Ycy88tdrw5-WvKsVpRkL9r2A5r2A/exec";

const unsigned long CHU_KY_DOC_MAC_DINH        = 1000;   // mac dinh doc 1 giay/lan
const unsigned long CHU_KY_GUI_MAC_DINH        = 60000;  // mac dinh gui 60 giay/lan
const unsigned long CHU_KY_DOC_KHI_MAT_WIFI_MS = 60000;  // mat WiFi: 1 phut doc 1 lan
const unsigned long CHU_KY_THU_WIFI_MS     = 15000;  // thu lai WiFi moi 15 giay
const unsigned long TIMEOUT_KET_NOI_MS     = 20000;  // 1 lan thu ket noi toi da 20 giay
const unsigned long GIAN_CACH_GUI_MS       = 150;    // nghi giua 2 lan gui (xuat hang doi nhanh)
const unsigned long NUT_GIU_MS             = 3000;   // GIU 3 GIAY moi vao setup
const uint8_t       SO_MAU_TRUNG_BINH      = 8;

// CHE DO GUI NHANH:
//   false (mac dinh) -> POST xong nhan 302 la COI NHU THANH CONG, khong GET tiep.
//                       Google da chay doPost (ghi vao Sheet) truoc khi tra 302,
//                       nen chi can 1 lan bat tay TLS -> nhanh hon khoang 1-2 giay.
//   true             -> van GET theo header Location de log HTTP 200 + "Success"
//                       nhu cu (them 1 lan bat tay TLS, cham hon).
const bool KIEM_TRA_PHAN_HOI = false;

// Chieu doc cam bien anh sang (LDR):
//   true  -> ADC THAP = TROI SANG   (LDR noi xuong GND / module dao dau ra)
//   false -> ADC CAO  = TROI SANG   (LDR noi len VCC)
// Doi gia tri nay neu man hinh bao nguoc voi thuc te.
const bool DAO_CHIEU_ANH_SANG = true;

// Nguong doi ADC -> phan tram (moc thap / cao cua dai do)
const float MV_ANH_SANG_TOI = 200;    // ADC ~0.2 V
const float MV_ANH_SANG_SANG = 3000;  // ADC ~3.0 V
// Mac dinh phu hop cam bien do am dat cap nguon 3.3V (ngoai khong khi ~2150-2250 mV -> 0%)
// Co the hieu chuan 1 cham tu Web (luu vao Flash Preferences)
const float MV_DAT_KHO_MAC_DINH = 2200.0f;
const float MV_DAT_AM_MAC_DINH  = 1150.0f;
float g_mvDatKho = MV_DAT_KHO_MAC_DINH;
float g_mvDatAm  = MV_DAT_AM_MAC_DINH;
float g_lastSoilMv = 0.0f;
const float MV_MUA_KHO = 3200;        // ADC cao   = kho (khong mua)
const float MV_MUA_UOT = 1000;        // ADC thap  = uot (co mua)

// Nguong trang thai
const float NGUONG_SANG_PCT  = 40.0f;  // >= 40 %  -> Troi sang
const float NGUONG_MUA_PCT   = 30.0f;  // >= 30 %  -> Co mua
const float NGUONG_DAT_AM_PCT = 40.0f; // >= 40 %  -> Dat am

// Nguong bien dong (gui ngay)
const float NGUONG_LECH_NHIET = 1.0f;  // do C
const float NGUONG_LECH_AM     = 3.0f; // %
const float NGUONG_LECH_DAT    = 5.0f; // %

// ---------------------------------------------------------------------------
// 4. BIEN TOAN CUC
// ---------------------------------------------------------------------------
Preferences prefs;
WebServer server(80);
WiFiUDP udpMaiChe;
const uint16_t UDP_PORT_MAI_CHE = 4210;
bool coMuaTruocDo = false;
bool daGuiUdpLanDau = false;
unsigned long lanGuiUdpCuoi = 0;
String wifiSsid, wifiPassword;

// Chu ky co the cai dat qua web, luu trong Flash (Preferences)
unsigned long chuKyDocMs = CHU_KY_DOC_MAC_DINH;
unsigned long chuKyGuiMs = CHU_KY_GUI_MAC_DINH;

struct BanGhi {
  float nhietDo;     // do C
  float doAmKK;      // %
  float doAmDat;     // %
  float anhSang;     // %
  bool  coMua;       // trang thai mua
  bool  troiSang;    // trang thai troi
  uint32_t stt;      // so thu tu lan doc
};

const uint8_t MAX_HANG_CHO = 48;
BanGhi hangCho[MAX_HANG_CHO];
uint8_t hangDau = 0, soHang = 0;

BanGhi moiNhat = {NAN, NAN, 0, 0, false, false, 0};  // du lieu doc duoc moi nhat
BanGhi mocGui;                                       // du lieu cua lan GUI THANH CONG gan nhat
bool    coMocGui = false;
uint32_t soLanDoc = 0;

unsigned long lanDocCuoi = 0;
unsigned long lanGuiThanhCong = 0;
unsigned long lanGuiThuCuoi = 0;
unsigned long lanThuWiFiCuoi = 0;
unsigned long choGuiLaiMs = GIAN_CACH_GUI_MS;  // gian cach giua 2 lan gui (tang gap doi khi loi)

// OLED: co the BAT/TAT bang nut nhan ngan
bool oledOK = false;
bool oledBat = true;

// Trang thai che do setup / thong bao
enum TrangThai {
  TRANG_THUONG = 0,   // doc cam bien binh thuong
  TRANG_SETUP,        // dang mo web cai dat (dung hoan toan viec doc)
  TRANG_DANG_LUU,     // da bam LUU -> dang ghi Flash, OLED "DANG LUU..."
  TRANG_DA_LUU,       // da luu xong -> OLED "DA LUU" + dem 3-2-1
};
TrangThai trangThai = TRANG_THUONG;
unsigned long batDauDem = 0;         // thoi diem bat dau dem 3-2-1
int   demGiocu = 4;                  // de in lai moi khi doi so (3,2,1)

bool nutDangNhan = false, daXuLyGiu = false;
bool nutKhaDung = true;   // false = chan nut dang bi keo LOW san (day sai/nut ket) -> bo qua nut
bool dangKetNoiWiFi = false;
bool apDangChay = false;          // AP setup dang phat hay khong
bool wifiDaKetNoiTruoc = false;   // de phat hiện thoi diem WiFi vua ket noi lai
unsigned long lucNhan = 0;
unsigned long lucXuLyNutCuoi = 0;

int  maHttpCuoi = 0;
bool lanGuiCuoiOK = false;

// Kieu du lieu ESP-NOW & AI Profile khai bao truoc cac ham de Arduino preprocessor tao prototype hop le
constexpr uint32_t KV_ESPNOW_MAGIC = 0x4B563031UL; // "KV01"
enum KvMsgType : uint8_t {
  MSG_HUB_CMD_MIST = 1,
  MSG_MIST_STATE   = 2,
  MSG_HUB_CMD_ROOF = 3,
  MSG_ROOF_STATE   = 4,
  MSG_HUB_CMD_LIGHT = 5,
  MSG_LIGHT_STATE   = 6,
  MSG_HUB_CMD_PUMP = 7,
  MSG_PUMP_STATE   = 8
};
enum PumpCmdCode : uint8_t {
  PUMP_CMD_ALL_OFF      = 0,
  PUMP_CMD_WATER_ON     = 1,
  PUMP_CMD_WATER_OFF    = 2,
  PUMP_CMD_WATER_TOGGLE = 3,
  PUMP_CMD_FERT_ON      = 4,
  PUMP_CMD_FERT_OFF     = 5,
  PUMP_CMD_FERT_TOGGLE  = 6,
  PUMP_CMD_PING         = 7
};
enum MistCmdCode : uint8_t {
  MIST_CMD_OFF      = 0,
  MIST_CMD_ON       = 1,
  MIST_CMD_TOGGLE   = 2,
  MIST_CMD_SYNC_OFF = 3,
  MIST_CMD_SYNC_ON  = 4,
  MIST_CMD_PING     = 5
};
enum RoofCmdCode : uint8_t {
  ROOF_CMD_OPEN  = 0,
  ROOF_CMD_CLOSE = 1,
  ROOF_CMD_STOP  = 2,
  ROOF_CMD_PING  = 5
};
enum LightCmdCode : uint8_t {
  LIGHT_CMD_OFF    = 0,
  LIGHT_CMD_ON     = 1,
  LIGHT_CMD_TOGGLE = 2,
  LIGHT_CMD_PING   = 5
};

struct __attribute__((packed)) KvEspNowPacket {
  uint32_t magic;
  uint8_t  msgType;
  uint8_t  cmd;
  uint8_t  val1;
  uint8_t  val2;
  uint8_t  val3;
  uint8_t  reserved;
  uint32_t seq;
  int16_t  arg1;
  int16_t  arg2;
};

struct PlantCareProfile {
  String plantName   = "Mặc định";
  float  tempMax     = 33.0f;
  float  humMin      = 55.0f;
  float  soilMin     = 40.0f;
  float  lightMax    = 85.0f;
  bool   closeOnRain = true;
};

// ---------------------------------------------------------------------------
// 5. TIEN ICH ADC / QUY DOI
// ---------------------------------------------------------------------------
struct KQADC { int raw; float mv; };

KQADC docADC(uint8_t pin) {
  // Doc 12 mau va loai bo 2 mau cuc dai + 2 mau cuc tieu (trimmed mean) de chong nhieu ADC
  constexpr uint8_t N = 12;
  int rawArr[N];
  float mvArr[N];
  for (uint8_t i = 0; i < N; i++) {
    rawArr[i] = analogRead(pin);
    mvArr[i]  = analogReadMilliVolts(pin);
    delayMicroseconds(200);
  }
  for (uint8_t i = 1; i < N; i++) {
    int rk = rawArr[i]; float mk = mvArr[i];
    int j = i - 1;
    while (j >= 0 && mvArr[j] > mk) {
      rawArr[j + 1] = rawArr[j];
      mvArr[j + 1]  = mvArr[j];
      j--;
    }
    rawArr[j + 1] = rk;
    mvArr[j + 1]  = mk;
  }
  uint32_t rawSum = 0;
  float mvSum = 0;
  for (uint8_t i = 2; i < N - 2; i++) {
    rawSum += rawArr[i];
    mvSum  += mvArr[i];
  }
  return { (int)(rawSum / (N - 4)), mvSum / (N - 4) };
}

float gioiHanPct(float v) { return constrain(v, 0.0f, 100.0f); }

// mv thap -> 0 %, mv cao -> 100 %
float phanTramThuan(float mv, float thap, float cao) {
  if (cao <= thap) return 0;
  return gioiHanPct((mv - thap) * 100.0f / (cao - thap));
}

// mv cao -> 0 %, mv thap -> 100 %
float phanTramNguoc(float mv, float cao, float thap) {
  if (cao <= thap) return 0;
  return gioiHanPct((cao - mv) * 100.0f / (cao - thap));
}

// ---------------------------------------------------------------------------
// 6. OLED
// ---------------------------------------------------------------------------
void oledVeTrangThongThong() {
  oled.println("-- CAM BIEN --");
  if (isnan(moiNhat.nhietDo) || isnan(moiNhat.doAmKK)) {
    oled.println("T: --.-C  H: --.-%");
  } else {
    oled.printf("T: %.1fC  H: %.1f%%\n", moiNhat.nhietDo, moiNhat.doAmKK);
  }
  oled.printf("Dat: %.0f%%   Sang: %.0f%%\n", moiNhat.doAmDat, moiNhat.anhSang);
  oled.printf("Mua: %-5s Troi: %s\n",
              moiNhat.coMua ? "CO" : "KHONG",
              moiNhat.troiSang ? "SANG" : "TOI");
  oled.printf("#%lu  Cho: %u/%u\n", (unsigned long)moiNhat.stt, soHang, MAX_HANG_CHO);
  if (WiFi.status() != WL_CONNECTED) oled.println("WiFi: MAT KET NOI");
  else oled.printf("WiFi: %ddBm\n", WiFi.RSSI());
}

void oledHienThi(bool batBuoc = false) {
  if (!oledOK || !oledBat) return;

  static unsigned long lanVeCuoi = 0;
  unsigned long now = millis();
  if (!batBuoc && lanVeCuoi != 0 && (now - lanVeCuoi) < 500) return;
  lanVeCuoi = now;

  oled.ssd1306_command(SSD1306_DISPLAYON);
  oled.clearDisplay();
  oled.setTextColor(SSD1306_WHITE);
  oled.setTextSize(1);
  oled.setCursor(0, 0);

  if (trangThai == TRANG_DANG_LUU) {
    oled.println("DANG LUU CAI DAT...");
    oled.println();
    oled.println("Vui long doi...");
    oled.display();
    return;
  }
  if (trangThai == TRANG_DA_LUU) {
    int con = 3 - (int)((now - batDauDem) / 1000);
    if (con < 0) con = 0;
    oled.println("DA LUU CAI DAT!");
    oled.println();
    oled.printf("Dong sau %d...\n", con);
    oled.println("Nhan G13: ve SETUP");
    oled.display();
    return;
  }
  if (trangThai == TRANG_SETUP) {
    oled.println("CHE DO SETUP");
    if (apDangChay) {
      oled.println("AP: ESP32-CaiDat");
      oled.println("IP: 192.168.4.1");
    } else {
      oled.println("AP: THAT BAI!");
      oled.println("Thu lai sau 2s...");
    }
    oled.println();
    oled.printf("Doc: %lus  Gui: %lus\n", chuKyDocMs / 1000, chuKyGuiMs / 1000);
    oled.println("Giu G13 3s: thoat");
    oled.display();
    return;
  }

  oledVeTrangThongThong();
  if (maHttpCuoi != 0)
    oled.printf("HTTP: %d %s\n", maHttpCuoi, lanGuiCuoiOK ? "OK" : "LOI");
  oled.display();
}

void oledThongBao(const char *dong1, const char *dong2) {
  if (!oledOK || !oledBat) return;
  oled.ssd1306_command(SSD1306_DISPLAYON);
  oled.clearDisplay();
  oled.setTextColor(SSD1306_WHITE);
  oled.setTextSize(1);
  oled.setCursor(0, 0);
  oled.println(dong1);
  oled.println();
  oled.println(dong2);
  oled.display();
}

void oledBatNguon(bool bat) {
  oledBat = bat;
  if (!oledOK) return;
  if (bat) {
    oled.ssd1306_command(SSD1306_DISPLAYON);
    oledHienThi(true);
  } else {
    oled.ssd1306_command(SSD1306_DISPLAYOFF);
  }
}

// Co hop le & bo loc EMA chong so lieu ao / chan ADC tha noi
bool g_dhtHopLe  = false;
bool g_datHopLe  = false;
bool g_muaHopLe  = false;
bool g_sangHopLe = false;
unsigned long g_lanDhtHopLeMs = 0;
float g_emaDat  = -1.0f;
float g_emaSang = -1.0f;

// ---------------------------------------------------------------------------
// 7. DOC CAM BIEN
// ---------------------------------------------------------------------------
void docCamBien() {
  KQADC a = docADC(CHAN_ANH_SANG);
  KQADC s = docADC(CHAN_DO_AM_DAT);
  KQADC r = docADC(CHAN_MUA);

  // Kiem tra chan ADC co bi dut day / cham GND / cham VCC hay khong
  g_sangHopLe = (a.mv >= 30.0f && a.mv <= 3270.0f);
  g_datHopLe  = (s.mv >= 50.0f && s.mv <= 3250.0f);
  g_muaHopLe  = (r.mv >= 50.0f && r.mv <= 3270.0f);
  g_lastSoilMv = s.mv;

  float anhSangRaw = DAO_CHIEU_ANH_SANG
                       ? phanTramNguoc(a.mv, MV_ANH_SANG_SANG, MV_ANH_SANG_TOI)
                       : phanTramThuan(a.mv, MV_ANH_SANG_TOI, MV_ANH_SANG_SANG);
  float doAmDatRaw = phanTramNguoc(s.mv, g_mvDatKho, g_mvDatAm);
  float doUot      = phanTramNguoc(r.mv, MV_MUA_KHO, MV_MUA_UOT);

  // Loc muot EMA (alpha = 0.25) de tranh nhay so 42% -> 54% gay kich hoat nham
  if (g_sangHopLe) {
    g_emaSang = (g_emaSang < 0.0f) ? anhSangRaw : (g_emaSang * 0.75f + anhSangRaw * 0.25f);
  }
  if (g_datHopLe) {
    g_emaDat = (g_emaDat < 0.0f) ? doAmDatRaw : (g_emaDat * 0.75f + doAmDatRaw * 0.25f);
  }
  float anhSang = (g_emaSang >= 0.0f) ? g_emaSang : anhSangRaw;
  float doAmDat = (g_emaDat >= 0.0f)  ? g_emaDat  : doAmDatRaw;

  float t = dht11.readTemperature(false, true);
  float h = dht11.readHumidity();

  // Chi chap nhan DHT trong dai vat ly hop ly (0..60 C, 5..100 %); mat qua 15s -> bao NAN
  if (!isnan(t) && !isnan(h) && t >= 0.0f && t <= 60.0f && h >= 5.0f && h <= 100.0f) {
    moiNhat.nhietDo = t;
    moiNhat.doAmKK  = h;
    g_dhtHopLe      = true;
    g_lanDhtHopLeMs = millis();
  } else {
    if (g_lanDhtHopLeMs == 0 || (millis() - g_lanDhtHopLeMs > 15000UL)) {
      moiNhat.nhietDo = NAN;
      moiNhat.doAmKK  = NAN;
      g_dhtHopLe      = false;
    }
    Serial.println("[DHT] Doc that bai / ngoai dai hop ly");
  }

  moiNhat.anhSang  = anhSang;
  moiNhat.doAmDat  = doAmDat;
  moiNhat.coMua    = g_muaHopLe ? (doUot >= NGUONG_MUA_PCT) : false;
  moiNhat.troiSang = g_sangHopLe ? (anhSang >= NGUONG_SANG_PCT) : true;
  moiNhat.stt      = ++soLanDoc;

  Serial.printf("[DOC] #%lu | ADC sang=%d (%.2f V) dat=%d (%.2f V) mua=%d (%.2f V)\n",
                (unsigned long)moiNhat.stt,
                a.raw, a.mv / 1000.0f,
                s.raw, s.mv / 1000.0f,
                r.raw, r.mv / 1000.0f);
  Serial.printf("[DOC] T=%s H=%s | dat=%.1f%% sang=%.1f%% | mua=%s | troi=%s\n",
                isnan(moiNhat.nhietDo) ? "--" : String(moiNhat.nhietDo, 1).c_str(),
                isnan(moiNhat.doAmKK)  ? "--" : String(moiNhat.doAmKK, 1).c_str(),
                doAmDat, anhSang,
                moiNhat.coMua ? "Co mua" : "Khong mua",
                moiNhat.troiSang ? "Troi sang" : "Troi toi");

  oledHienThi();
}

// ---------------------------------------------------------------------------
// 8. SO SANH / QUYET DINH GUI
// ---------------------------------------------------------------------------
bool lech(float a, float b, float nguong) {
  if (isnan(a) || isnan(b)) return false;
  return fabsf(a - b) >= nguong;
}

bool coBienDong(const BanGhi &a, const BanGhi &b) {
  if (a.coMua    != b.coMua)    return true;  // mua <-> khong mua
  if (a.troiSang != b.troiSang) return true;  // sang <-> toi
  if ((a.doAmDat >= NGUONG_DAT_AM_PCT) != (b.doAmDat >= NGUONG_DAT_AM_PCT)) return true;  // am <-> kho
  if (lech(a.nhietDo, b.nhietDo, NGUONG_LECH_NHIET)) return true;
  if (lech(a.doAmKK,  b.doAmKK,  NGUONG_LECH_AM))    return true;
  if (lech(a.doAmDat, b.doAmDat, NGUONG_LECH_DAT))   return true;
  return false;
}

// Moc so sanh: uu tien ban ghi moi nhat dang cho gui, neu khong co thi moc gui thanh cong
BanGhi *mocSoSanh() {
  if (soHang > 0) return &hangCho[(hangDau + soHang - 1) % MAX_HANG_CHO];
  if (coMocGui)   return &mocGui;
  return nullptr;
}

void themHangCho(const BanGhi &b) {
  if (soHang < MAX_HANG_CHO) {
    hangCho[(hangDau + soHang) % MAX_HANG_CHO] = b;
    soHang++;
  } else {
    // Hang day: ghi de ban ghi cu nhat
    hangCho[hangDau] = b;
    hangDau = (hangDau + 1) % MAX_HANG_CHO;
  }
}

// Goi sau moi lan doc cam bien
void quyetDinhGui() {
  BanGhi *moc = mocSoSanh();
  unsigned long now = millis();

  bool guiNgay = (moc == nullptr) || coBienDong(moiNhat, *moc);
  bool duDinhKy = (now - lanGuiThanhCong) >= chuKyGuiMs;

  if (guiNgay) {
    themHangCho(moiNhat);
    Serial.println("[GUI] Ly do: Gui ngay do du lieu thay doi");
    return;
  }
  if (duDinhKy) {
    themHangCho(moiNhat);
    Serial.printf("[GUI] Ly do: Gui dinh ky sau %lu giay\n", chuKyGuiMs / 1000);
  }
}

// ---------------------------------------------------------------------------
// 9. DONG GOI JSON + GUI HTTP POST
// ---------------------------------------------------------------------------
// Chuoi JSON dung UTF-8 (tieng Viet co dau) - Google Apps Script JSON.parse doc dung.
String taoJson(const BanGhi &b) {
  float t = isnan(b.nhietDo) ? 0.0f : b.nhietDo;
  float h = isnan(b.doAmKK)  ? 0.0f : b.doAmKK;
  long  soil = lroundf(gioiHanPct(b.doAmDat));

  String json = "{\"temp\":" + String(t, 1) +
                ",\"hum\":"  + String(h, 1) +
                ",\"soil\":" + String(soil) +
                ",\"rain\":\"" + (b.coMua ? "Có mưa" : "Không mưa") + "\"" +
                ",\"sky\":\""  + (b.troiSang ? "Trời sáng" : "Trời tối") + "\"}";
  return json;
}

bool guiBanGhi(const BanGhi &b) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[HTTP] Khong gui: WiFi chua ket noi");
    return false;
  }

  String json = taoJson(b);
  String body;
  int code = 0;

  Serial.println("----------------------------------------------");
  Serial.printf("[HTTP] #%lu JSON gui di: %s\n", (unsigned long)b.stt, json.c_str());

  // ---------------------------------------------------------------------
  // BUOC 1: POST JSON len Apps Script.
  // Apps Script tra ve 302 Found tro toi script.googleusercontent.com.
  // Neu de HTTPClient tu follow (STRICT/ FORCE), no se tai su dung socket TLS
  // vua nhan 302 -> Google tra 400 Bad Request. Vi vay ta doc header Location
  // roi tu GET lai bang MOT KET NOI MOI (dung chuan RFC 7231: 302 + POST -> GET).
  // ---------------------------------------------------------------------
  {
    WiFiClientSecure client;
    client.setInsecure();               // bo qua kiem tra CA cua Google

    HTTPClient http;
    http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
    http.setTimeout(12000);
    http.setReuse(false);

    if (!http.begin(client, GOOGLE_SCRIPT_URL)) {
      Serial.println("[HTTP] http.begin() that bai");
      maHttpCuoi = -1;
      lanGuiCuoiOK = false;
      return false;
    }
    http.addHeader("Content-Type", "application/json");

    code = http.POST(json);
    Serial.printf("[HTTP] Buoc 1 (POST) Response Code: %d\n", code);

    if (code <= 0) {
      Serial.printf("[HTTP] Loi ket noi: %s\n", http.errorToString(code).c_str());
      http.end();
      maHttpCuoi = code;
      lanGuiCuoiOK = false;
      return false;
    }

    if (KIEM_TRA_PHAN_HOI && (code == 301 || code == 302 || code == 303 ||
                              code == 307 || code == 308)) {
      String location = http.getLocation();
      http.end();

      if (location.isEmpty()) {
        Serial.println("[HTTP] Khong doc duoc header Location");
        maHttpCuoi = code;
        lanGuiCuoiOK = false;
        return false;
      }
      Serial.printf("[HTTP] Redirect -> %s\n", location.c_str());

      // BUOC 2: GET ket qua tren ket noi moi (chi bat khi KIEM_TRA_PHAN_HOI = true)
      WiFiClientSecure client2;
      client2.setInsecure();
      HTTPClient http2;
      http2.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
      http2.setTimeout(12000);
      http2.setReuse(false);

      if (!http2.begin(client2, location)) {
        Serial.println("[HTTP] Buoc 2 http.begin() that bai");
        maHttpCuoi = -1;
        lanGuiCuoiOK = false;
        return false;
      }
      code = http2.GET();
      Serial.printf("[HTTP] Buoc 2 (GET) Response Code: %d\n", code);
      if (code > 0) body = http2.getString();
      else          Serial.printf("[HTTP] Loi: %s\n", http2.errorToString(code).c_str());
      http2.end();
    } else {
      // Che do nhanh: doc than phan hoi POST roi dong ket noi.
      // 302 tu Google nghia la doPost da chay xong (da ghi vao Sheet).
      if (code > 0) body = http.getString();
      http.end();
    }
  }

  body.trim();
  Serial.printf("[HTTP] Response Code: %d\n", code);
  if (KIEM_TRA_PHAN_HOI) {
    Serial.printf("[HTTP] Response Body: %s\n", body.length() ? body.c_str() : "(rong)");
  }

  maHttpCuoi = code;
  // 2xx/3xx deu la thanh cong: Google tra 302 sau khi da ghi du lieu
  bool ok = (code >= 200 && code < 400);
  lanGuiCuoiOK = ok;

  if (ok) Serial.println("[HTTP] => GUI THANH CONG");
  else    Serial.println("[HTTP] => GUI THAT BAI, se thu lai");
  Serial.println("----------------------------------------------");

  return ok;
}

void xuLyGui(unsigned long now) {
  if (soHang == 0) return;
  if (WiFi.status() != WL_CONNECTED) return;
  if (lanGuiThuCuoi != 0 && (now - lanGuiThuCuoi) < choGuiLaiMs) return;

  lanGuiThuCuoi = now;

  BanGhi b = hangCho[hangDau];
  if (guiBanGhi(b)) {
    hangDau = (hangDau + 1) % MAX_HANG_CHO;
    soHang--;
    mocGui = b;
    coMocGui = true;
    lanGuiThanhCong = millis();
    choGuiLaiMs = GIAN_CACH_GUI_MS;          // thanh cong: gui lai binh thuong
    oledHienThi(true);
  } else {
    // That bai: gian cach tang gap doi, toi da 30 giay
    choGuiLaiMs *= 2;
    if (choGuiLaiMs > 30000) choGuiLaiMs = 30000;
    Serial.printf("[HTTP] Se thu lai sau %lu giay\n", choGuiLaiMs / 1000);
  }
}

// ---------------------------------------------------------------------------
// 10. WIFI (khong chan chuong trinh)
// ---------------------------------------------------------------------------
void duyTriWiFi(unsigned long now) {
  if (WiFi.status() == WL_CONNECTED) {
    dangKetNoiWiFi = false;
    return;
  }
  if (wifiSsid.isEmpty()) return;

  if (dangKetNoiWiFi) {
    // Dang trong qua trinh ket noi
    if ((now - lanThuWiFiCuoi) >= TIMEOUT_KET_NOI_MS) {
      Serial.println("[WiFi] Het thoi gian cho - thu lai");
      WiFi.disconnect(true);
      dangKetNoiWiFi = false;
      lanThuWiFiCuoi = now - CHU_KY_THU_WIFI_MS;  // cho phep thu lai ngay
    }
    return;
  }

  if (lanThuWiFiCuoi != 0 && (now - lanThuWiFiCuoi) < CHU_KY_THU_WIFI_MS) return;

  lanThuWiFiCuoi = now;
  dangKetNoiWiFi = true;
  // Che do STA da duoc dat luc boot va sau khi thoat setup (tatAP).
  WiFi.begin(wifiSsid.c_str(), wifiPassword.c_str());
  Serial.printf("[WiFi] Dang ket noi toi \"%s\"...\n", wifiSsid.c_str());
}

// ---------------------------------------------------------------------------
// 11. WEB SERVER CAI DAT (AP mode)
// ---------------------------------------------------------------------------
String htmlTrang() {
  String h =
      "<!doctype html><html lang='vi'><meta charset='utf-8'>"
      "<meta name='viewport' content='width=device-width,initial-scale=1'>"
      "<title>ESP32 Setup</title>"
      "<style>body{margin:0;background:#101827;color:#e5eefc;font:16px system-ui,Arial}"
      ".wrap{max-width:520px;margin:0 auto;padding:20px 16px}"
      ".card{background:#19263a;border:1px solid #2b3d58;border-radius:16px;padding:18px;margin:14px 0}"
      "h1{font-size:22px;margin:0 0 6px}h2{font-size:16px;margin:0 0 12px;color:#8ed8ff}"
      ".muted{color:#9db0c9;font-size:13px}"
      "label{display:block;margin:12px 0 5px;color:#b8c9df}"
      "input{width:100%;padding:11px;border-radius:10px;border:1px solid #415674;background:#0d1726;color:#fff;font-size:16px;box-sizing:border-box}"
      "button{width:100%;margin-top:16px;padding:12px;border:0;border-radius:10px;background:#18b981;color:#062218;font-weight:700;font-size:16px}"
      "</style><body><main class='wrap'>"
      "<div class='card'><h1>ESP32 - SETUP</h1>"
      "<div class='muted'>Cau hinh WiFi va chu ky gui du lieu</div>"
      "<p class='muted'>AP: <b>ESP32-CaiDat</b> | IP: <b>192.168.4.1</b></p></div>"
      "<div class='card'><h2>Cau hinh</h2>"
      "<form method='POST' action='/save'>"
      "<label>Ten WiFi (SSID)</label><input name='ssid' value='" + wifiSsid + "' required>"
      "<label>Mat khau WiFi</label><input name='pass' type='text' value='" + wifiPassword + "'>"
      "<label>Chu ky DOC camera (giay)</label><input name='read' type='number' min='1' max='3600' value='" + String(chuKyDocMs / 1000) + "'>"
      "<label>Chu ky GUI len Google Sheet (giay)</label><input name='send' type='number' min='5' max='3600' value='" + String(chuKyGuiMs / 1000) + "'>"
      "<button>LUU CAI DAT</button></form></div>"
      "<div class='card'><h2>Trang thai</h2>"
      "<div class='muted'>WiFi dang luu: " + wifiSsid + "</div>"
      "<div class='muted'>Doc: " + String(chuKyDocMs / 1000) + "s | Gui: " + String(chuKyGuiMs / 1000) + "s</div>"
      "<div class='muted'>Ban ghi trong SRAM: " + String(soHang) + " / " + String(MAX_HANG_CHO) + "</div>"
      "<div class='muted'>HTTP gan nhat: " + String(maHttpCuoi) + "</div>"
      "</div></main></body></html>";
  return h;
}

// Bat AP CHI KHI vao setup - dung API Arduino thuan (khong tron esp_wifi_*,
// vi tron low-level lam netif AP khong khoi tao -> softAP bao OK nhung khong phat beacon).
void batAP(void) {
  Serial.println("[AP] Dang bat AP ESP32-CaiDat...");
  server.stop();
  WiFi.mode(WIFI_STA);
  WiFi.disconnect(true);
  delay(300);

  WiFi.mode(WIFI_AP);
  delay(400);
  IPAddress apIP(192,168,4,1), mask(255,255,255,0), gw(192,168,4,1);
  WiFi.softAPConfig(apIP, gw, mask);

  bool ok = false;
  for (int i = 0; i < 8 && !ok; i++) {
    ok = WiFi.softAP("ESP32-CaiDat", nullptr, 1, 0, 4);  // kenh 1, toi da 4 client
    if (!ok) { delay(400); Serial.println("[AP] Thu lai softAP..."); }
  }
  delay(500);
  apDangChay = ok;

  Serial.printf("[AP] Bat AP %s - IP=%s SSID=%s\n",
                ok ? "THANH CONG" : "THAT BAI",
                WiFi.softAPIP().toString().c_str(),
                WiFi.softAPSSID().c_str());
  if (!ok) Serial.println("[AP] Loi softAP - se tu thu lai trong loop");
}

void moWebServer() {
  server.on("/", HTTP_GET, []() {
    server.send(200, "text/html; charset=utf-8", htmlTrang());
  });

  server.on("/save", HTTP_POST, []() {
    String ssid = server.arg("ssid");
    String pass = server.arg("pass");
    long docS = server.arg("read").toInt();
    long guiS = server.arg("send").toInt();
    ssid.trim();

    if (ssid.isEmpty()) {
      server.send(400, "text/html; charset=utf-8",
                  "<p>Thieu ten WiFi.</p><p><a href='/'>Quay lai</a></p>");
      return;
    }
    if (docS < 1) docS = 1;
    if (docS > 3600) docS = 3600;
    if (guiS < 5) guiS = 5;
    if (guiS > 3600) guiS = 3600;

    // OLED: DANG LUU...
    trangThai = TRANG_DANG_LUU;
    oledHienThi(true);
    Serial.println("[Portal] DANG LUU CAI DAT...");

    // Luu THANG vao Flash (Preferences). Khong xoa SRAM.
    prefs.putString("ssid", ssid);
    prefs.putString("pass", pass);
    prefs.putULong("read", (unsigned long)docS * 1000);
    prefs.putULong("send", (unsigned long)guiS * 1000);
    prefs.end();

    wifiSsid = ssid;
    wifiPassword = pass;
    chuKyDocMs = (unsigned long)docS * 1000;
    chuKyGuiMs = (unsigned long)guiS * 1000;
    prefs.begin("cauhinh", false);   // mo lai de cac lan sau van doc duoc

    Serial.printf("[Portal] DA LUU: SSID=%s doc=%lus gui=%lus. SRAM giu nguyen %u ban ghi\n",
                  ssid.c_str(), docS, guiS, soHang);

    server.send(200, "text/html; charset=utf-8",
                "<p><b>DA LUU CAI DAT!</b></p>"
                "<p>OLED se hien thong bao va tu dong quay lai sau 3 giay.</p>"
                "<p>Hoac bam nut GPIO13 de quay lai ngay.</p>");

    // Chuyen sang trang DA LUU: hien thong bao + bat dau dem 3-2-1
    trangThai = TRANG_DA_LUU;
    batDauDem = millis();
    demGiocu = 4;
    oledHienThi(true);
  });

  server.begin();
  Serial.print("[Portal] AP IP: ");
  Serial.println(WiFi.softAPIP());
}

void vaoCheDoSetup() {
  Serial.println("[Setup] Vao che do SETUP - dung doc cam bien, giu nguyen SRAM");
  trangThai = TRANG_SETUP;
  batAP();                   // chi bat AP luc nay
  moWebServer();             // dang ky routes + server.begin()
  oledHienThi(true);
}

void tatAP(void) {
  Serial.println("[AP] Tat AP, chuyen lai STA");
  server.stop();
  WiFi.softAPdisconnect(true);
  delay(300);
  WiFi.mode(WIFI_STA);
  delay(300);
  apDangChay = false;
}

void ketThucSetup() {
  Serial.println("[Setup] Ket thuc setup - quay lai doc cam bien");
  tatAP();

  trangThai = TRANG_THUONG;
  lanThuWiFiCuoi = 0;
  dangKetNoiWiFi = false;
  wifiDaKetNoiTruoc = false;

  // Ket noi lai WiFi de day SRAM len Sheets
  if (!wifiSsid.isEmpty()) {
    WiFi.begin(wifiSsid.c_str(), wifiPassword.c_str());
    dangKetNoiWiFi = true;
    Serial.printf("[WiFi] Thu ket noi lai \"%s\"...\n", wifiSsid.c_str());
  }
  oledHienThi(true);
}

// ---------------------------------------------------------------------------
// 12. NUT NHAN (GPIO13, INPUT_PULLUP, nhan = LOW)
//   - TRANG_THUONG : nhan ngan = BAT/TAT OLED ; giu 3s = vao SETUP
//   - TRANG_SETUP  : giu 3s = thoat setup (khong luu)
//   - TRANG_DA_LUU : nhan ngan = ve lai man hinh SETUP (huy dem tu dong)
//   - Co debounce 60 ms va chan 2 lan xu ly trong 600 ms
// ---------------------------------------------------------------------------
void xuLyNut() {
  if (!nutKhaDung) return;

  static bool trangThaiOnDinh = false;
  static unsigned long lucDoiTrangThai = 0;

  bool nhan = (digitalRead(PIN_NUT_CAI_DAT) == LOW);
  unsigned long now = millis();

  if (nhan != trangThaiOnDinh) {
    if (lucDoiTrangThai == 0) lucDoiTrangThai = now;
    if ((now - lucDoiTrangThai) >= 60) {
      trangThaiOnDinh = nhan;
      lucDoiTrangThai = 0;
      nutDangNhan = nhan;

      if (nhan) {
        lucNhan = now;
        daXuLyGiu = false;
      } else if (!daXuLyGiu && (now - lucXuLyNutCuoi) >= 600) {
        // NHA NUT (nhan ngan)
        lucXuLyNutCuoi = now;
        if (trangThai == TRANG_DA_LUU) {
          // Ve lai man hinh SETUP, huy bo dem tu dong
          Serial.println("[NUT] Ve lai man hinh SETUP");
          trangThai = TRANG_SETUP;
          oledHienThi(true);
        } else if (trangThai == TRANG_THUONG) {
          // Bat / Tat OLED
          oledBatNguon(!oledBat);
          Serial.printf("[NUT] Nhan ngan -> OLED %s\n", oledBat ? "BAT" : "TAT");
        }
        // TRANG_SETUP / TRANG_DANG_LUU: nhan ngan bo qua
      }
    }
  } else {
    lucDoiTrangThai = 0;
  }

  // GIU 3 GIAY
  if (trangThaiOnDinh && !daXuLyGiu && (now - lucNhan) >= NUT_GIU_MS) {
    daXuLyGiu = true;
    if (trangThai == TRANG_THUONG) {
      vaoCheDoSetup();
    } else if (trangThai == TRANG_SETUP) {
      ketThucSetup();   // thoat setup khong luu, giu nguyen SRAM
    }
    // TRANG_DA_LUU: giu nut bo qua (de dem tu dong chay)
  }
}

// ---------------------------------------------------------------------------
// 13. SETUP
// ---------------------------------------------------------------------------
// Quet bus I2C de biet man hinh co duoc nhan dang khong
void quetI2C() {
  Serial.print("[I2C] Thiet bi tim thay tren bus:");
  uint8_t soThietBi = 0;
  for (uint8_t diaChi = 1; diaChi < 127; diaChi++) {
    Wire.beginTransmission(diaChi);
    if (Wire.endTransmission() == 0) {
      Serial.printf(" 0x%02X", diaChi);
      soThietBi++;
    }
  }
  if (soThietBi == 0) Serial.print(" (khong thay thiet bi nao)");
  Serial.println();
}


// ============================================================================
// 13B. HUB TRUNG TAM: ESP-NOW (ESP8266 PHUN SUONG + ESP32 MAI CHE)
//      + MQTT GATEWAY (LIEN KET TRUC TIEP WEB) + AI AUTO CARE ENGINE
// ============================================================================
static const uint8_t KV_BCAST_MAC[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
static bool          g_hubEspNowReady = false;
static uint32_t      g_hubEspSeq      = 0;

// Trang thai dieu khien & phan hoi tu cac node con qua ESP-NOW
String g_roofMode     = "AUTO";
String g_roofCmd      = "OPEN";
String g_mistMode     = "AUTO";
String g_mistCmd      = "OFF";
String g_lightMode    = "AUTO";
String g_lightCmd     = "OFF";
String g_autoReason   = "Chờ dữ liệu cảm biến...";

uint8_t  g_roofActualState = 0; // 0=OPEN,1=CLOSING,2=CLOSED,3=OPENING,4=STOPPED
bool     g_roofD33         = false;
bool     g_roofD32         = false;
uint32_t g_roofLastRxMs    = 0;

bool     g_mistActualOn    = false;
bool     g_mistPressing    = false;
uint32_t g_mistLastRxMs    = 0;

bool     g_lightActualOn   = false;
uint32_t g_lightLastRxMs   = 0;

bool     g_waterPumpOn     = false;   // bom nuoc (Mai_Che GPIO19)
bool     g_fertPumpOn      = false;   // bom bon phan (Mai_Che GPIO23)
uint32_t g_pumpLastRxMs    = 0;

bool     g_autoRoofClosed  = false;
bool     g_autoMistOn      = false;
bool     g_autoLightOn     = false;
uint8_t  g_roofConfirmCnt  = 0;
uint8_t  g_mistConfirmCnt  = 0;
uint8_t  g_lightConfirmCnt = 0;
uint32_t g_camBoostUntilMs = 0;     // tro sang tam thoi 20s khi Camera AI bao toi (khong ghi de AUTO)
uint32_t g_aiPestUntilMs   = 0;      // >millis() = ket qua AI bao sau benh con hieu luc (30 phut)
String   g_aiPestName      = "";
uint32_t g_lastAutoEvalMs  = 0;
uint32_t g_lastEspPingMs   = 0;
uint32_t g_lastGasSyncMs   = 0;
uint32_t g_lastMqttPubMs   = 0;
uint32_t g_lastMqttTryMs   = 0;
uint32_t g_lastWebCmdMs    = 0;
bool     g_needSyncPlant   = false;

PlantCareProfile g_plant;

// Hang doi nhan ESP-NOW an toan (xu ly trong loop)
volatile bool  g_rxMistFlag = false;
KvEspNowPacket g_rxMistPkt;
volatile bool  g_rxRoofFlag = false;
KvEspNowPacket g_rxRoofPkt;
volatile bool  g_rxLightFlag = false;
KvEspNowPacket g_rxLightPkt;
volatile bool  g_rxPumpFlag = false;
KvEspNowPacket g_rxPumpPkt;

// MQTT Gateway ket noi truc tiep voi Web
const char *HUB_MQTT_HOST        = "broker.emqx.io";
constexpr uint16_t HUB_MQTT_PORT = 1883;
const char *HUB_TOPIC_CMD        = "khu-vuon-iot/huy288326/hub/cmd";
const char *HUB_TOPIC_STATE      = "khu-vuon-iot/huy288326/hub/state";
const char *LEGACY_ROOF_CMD      = "khu-vuon-iot/huy288326/roof/cmd";
const char *LEGACY_ROOF_STATE    = "khu-vuon-iot/huy288326/roof/state";
const char *LEGACY_MIST_CMD      = "khu-vuon-iot/huy288326/mist/cmd";
const char *LEGACY_MIST_STATE    = "khu-vuon-iot/huy288326/mist/state";

WiFiClient   hubMqttNet;
PubSubClient hubMqtt(hubMqttNet);
char         g_hubMqttId[32];

// --- Ham tien ich JSON nhe (khong phu thuoc phien ban ArduinoJson) ---
String hubJsonStr(const String &src, const char *key) {
  String pat = String("\"") + key + "\"";
  int p = src.indexOf(pat);
  if (p < 0) return "";
  p = src.indexOf(':', p + pat.length());
  if (p < 0) return "";
  p++;
  while (p < (int)src.length() && (src[p] == ' ' || src[p] == '\t')) p++;
  if (p >= (int)src.length() || src[p] != '"') return "";
  p++;
  String out;
  while (p < (int)src.length() && src[p] != '"') {
    if (src[p] == '\\' && p + 1 < (int)src.length()) p++;
    out += src[p++];
  }
  return out;
}

bool hubJsonFloat(const String &src, const char *key, float &outVal) {
  String pat = String("\"") + key + "\"";
  int p = src.indexOf(pat);
  if (p < 0) return false;
  p = src.indexOf(':', p + pat.length());
  if (p < 0) return false;
  p++;
  while (p < (int)src.length() && (src[p] == ' ' || src[p] == '\t' || src[p] == '"')) p++;
  int end = p;
  while (end < (int)src.length() && (isdigit(src[end]) || src[end] == '.' || src[end] == '-')) end++;
  if (end <= p) return false;
  outVal = src.substring(p, end).toFloat();
  return true;
}

bool hubJsonBool(const String &src, const char *key, bool fallback) {
  String pat = String("\"") + key + "\"";
  int p = src.indexOf(pat);
  if (p < 0) return fallback;
  p = src.indexOf(':', p + pat.length());
  if (p < 0) return fallback;
  String tail = src.substring(p + 1, min((int)src.length(), p + 12));
  tail.trim();
  if (tail.startsWith("true") || tail.startsWith("1")) return true;
  if (tail.startsWith("false") || tail.startsWith("0")) return false;
  return fallback;
}

String hubEscapeJson(const String &s) {
  String out;
  out.reserve(s.length() + 8);
  for (size_t i = 0; i < s.length(); i++) {
    char c = s[i];
    if (c == '"' || c == '\\') { out += '\\'; out += c; }
    else if (c == '\n' || c == '\r') out += ' ';
    else out += c;
  }
  return out;
}

const char *roofStateToCode(uint8_t s) {
  switch (s) {
    case 0: return "OPEN";
    case 1: return "CLOSING";
    case 2: return "CLOSED";
    case 3: return "OPENING";
    default: return "STOPPED";
  }
}

void luuHoSoCayVaoFlash() {
  prefs.putString("pName", g_plant.plantName);
  prefs.putFloat("pTemp", g_plant.tempMax);
  prefs.putFloat("pHum", g_plant.humMin);
  prefs.putFloat("pSoil", g_plant.soilMin);
  prefs.putFloat("pLight", g_plant.lightMax);
  prefs.putBool("pRain", g_plant.closeOnRain);
  prefs.putString("rMode", g_roofMode);
  prefs.putString("mMode", g_mistMode);
  prefs.putString("lMode", g_lightMode);
  prefs.putFloat("mvDatKho", g_mvDatKho);
  prefs.putFloat("mvDatAm",  g_mvDatAm);
}

void napHoSoCayTuFlash() {
  g_plant.plantName   = prefs.getString("pName", "Mặc định");
  g_plant.tempMax     = prefs.getFloat("pTemp", 33.0f);
  g_plant.humMin      = prefs.getFloat("pHum", 55.0f);
  g_plant.soilMin     = prefs.getFloat("pSoil", 40.0f);
  g_plant.lightMax    = prefs.getFloat("pLight", 85.0f);
  g_plant.closeOnRain = prefs.getBool("pRain", true);
  g_roofMode          = prefs.getString("rMode", "AUTO");
  g_mistMode          = prefs.getString("mMode", "AUTO");
  g_lightMode         = prefs.getString("lMode", "AUTO");
  g_mvDatKho          = prefs.getFloat("mvDatKho", MV_DAT_KHO_MAC_DINH);
  g_mvDatAm           = prefs.getFloat("mvDatAm",  MV_DAT_AM_MAC_DINH);
  if (g_mvDatKho <= g_mvDatAm + 100.0f) {
    g_mvDatKho = MV_DAT_KHO_MAC_DINH;
    g_mvDatAm  = MV_DAT_AM_MAC_DINH;
  }
}

// --- ESP-NOW MASTER (GUI LENH SANG ESP8266 PHUN SUONG & ESP32 MAI CHE) ---
#if ESP_IDF_VERSION_MAJOR >= 5
void onHubEspNowRecv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  (void)info;
#else
void onHubEspNowRecv(const uint8_t *mac, const uint8_t *data, int len) {
  (void)mac;
#endif
  if (len != (int)sizeof(KvEspNowPacket)) return;
  KvEspNowPacket pkt;
  memcpy(&pkt, data, sizeof(pkt));
  if (pkt.magic != KV_ESPNOW_MAGIC) return;
  if (pkt.msgType == MSG_MIST_STATE) {
    memcpy((void *)&g_rxMistPkt, &pkt, sizeof(pkt));
    g_rxMistFlag = true;
  } else if (pkt.msgType == MSG_ROOF_STATE) {
    memcpy((void *)&g_rxRoofPkt, &pkt, sizeof(pkt));
    g_rxRoofFlag = true;
  } else if (pkt.msgType == MSG_LIGHT_STATE) {
    memcpy((void *)&g_rxLightPkt, &pkt, sizeof(pkt));
    g_rxLightFlag = true;
  } else if (pkt.msgType == MSG_PUMP_STATE) {
    memcpy((void *)&g_rxPumpPkt, &pkt, sizeof(pkt));
    g_rxPumpFlag = true;
  }
}

bool khoiTaoHubEspNow() {
  if (g_hubEspNowReady) {
    esp_now_deinit();
    g_hubEspNowReady = false;
  }
  if (esp_now_init() != ESP_OK) {
    Serial.println("[HUB ESP-NOW] Khoi tao that bai!");
    return false;
  }
  esp_now_register_recv_cb(onHubEspNowRecv);
  esp_now_peer_info_t peer{};
  memcpy(peer.peer_addr, KV_BCAST_MAC, 6);
  peer.channel = 0; // tu dong theo kenh Wi-Fi STA hien tai
  peer.encrypt = false;
  esp_now_add_peer(&peer);
  g_hubEspNowReady = true;
  Serial.printf("[HUB ESP-NOW] San sang | Kenh: %d | MAC: %s\n",
                WiFi.channel(), WiFi.macAddress().c_str());
  return true;
}

void guiLenhPhunSuongEspNow(MistCmdCode cmd) {
  if (!g_hubEspNowReady) return;
  KvEspNowPacket pkt{};
  pkt.magic   = KV_ESPNOW_MAGIC;
  pkt.msgType = MSG_HUB_CMD_MIST;
  pkt.cmd     = (uint8_t)cmd;
  pkt.val1    = (g_mistMode == "AUTO") ? 0 : 1;
  pkt.seq     = ++g_hubEspSeq;
  esp_now_send(KV_BCAST_MAC, (const uint8_t *)&pkt, sizeof(pkt));
}

void guiLenhMaiCheEspNow(RoofCmdCode cmd) {
  if (!g_hubEspNowReady) return;
  KvEspNowPacket pkt{};
  pkt.magic   = KV_ESPNOW_MAGIC;
  pkt.msgType = MSG_HUB_CMD_ROOF;
  pkt.cmd     = (uint8_t)cmd;
  pkt.val1    = (g_roofMode == "AUTO") ? 0 : 1;
  pkt.seq     = ++g_hubEspSeq;
  esp_now_send(KV_BCAST_MAC, (const uint8_t *)&pkt, sizeof(pkt));
}

void guiLenhDenEspNow(LightCmdCode cmd) {
  if (!g_hubEspNowReady) return;
  KvEspNowPacket pkt{};
  pkt.magic   = KV_ESPNOW_MAGIC;
  pkt.msgType = MSG_HUB_CMD_LIGHT;
  pkt.cmd     = (uint8_t)cmd;
  pkt.val1    = (g_lightMode == "AUTO") ? 0 : 1;
  pkt.seq     = ++g_hubEspSeq;
  esp_now_send(KV_BCAST_MAC, (const uint8_t *)&pkt, sizeof(pkt));
}

void guiLenhPumpEspNow(PumpCmdCode cmd) {
  if (!g_hubEspNowReady) return;
  KvEspNowPacket pkt{};
  pkt.magic   = KV_ESPNOW_MAGIC;
  pkt.msgType = MSG_HUB_CMD_PUMP;
  pkt.cmd     = (uint8_t)cmd;
  pkt.seq     = ++g_hubEspSeq;
  esp_now_send(KV_BCAST_MAC, (const uint8_t *)&pkt, sizeof(pkt));
}

bool aiPestActiveNow() {
  return g_aiPestUntilMs != 0 && (int32_t)(g_aiPestUntilMs - millis()) > 0;
}

void pubHubMqttState(bool force = false);

void xuLyPhanHoiEspNow() {
  bool changed = false;
  if (g_rxMistFlag) {
    KvEspNowPacket pkt;
    noInterrupts();
    memcpy(&pkt, (const void *)&g_rxMistPkt, sizeof(pkt));
    g_rxMistFlag = false;
    interrupts();
    bool newOn = (pkt.val1 != 0);
    bool newPr = (pkt.val2 != 0);
    if (newOn != g_mistActualOn || newPr != g_mistPressing || g_mistLastRxMs == 0) changed = true;
    g_mistActualOn = newOn;
    g_mistPressing = newPr;
    g_mistLastRxMs = millis();
  }
  if (g_rxRoofFlag) {
    KvEspNowPacket pkt;
    noInterrupts();
    memcpy(&pkt, (const void *)&g_rxRoofPkt, sizeof(pkt));
    g_rxRoofFlag = false;
    interrupts();
    bool d33 = (pkt.val2 != 0);
    bool d32 = (pkt.val3 != 0);
    if (pkt.val1 != g_roofActualState || d33 != g_roofD33 || d32 != g_roofD32 || g_roofLastRxMs == 0) changed = true;
    g_roofActualState = pkt.val1;
    g_roofD33         = d33;
    g_roofD32         = d32;
    g_roofLastRxMs    = millis();
  }
  if (g_rxLightFlag) {
    KvEspNowPacket pkt;
    noInterrupts();
    memcpy(&pkt, (const void *)&g_rxLightPkt, sizeof(pkt));
    g_rxLightFlag = false;
    interrupts();
    bool newOn = (pkt.val1 != 0);
    if (newOn != g_lightActualOn || g_lightLastRxMs == 0) changed = true;
    g_lightActualOn = newOn;
    g_lightLastRxMs = millis();
  }
  if (g_rxPumpFlag) {
    KvEspNowPacket pkt;
    noInterrupts();
    memcpy(&pkt, (const void *)&g_rxPumpPkt, sizeof(pkt));
    g_rxPumpFlag = false;
    interrupts();
    bool wOn = (pkt.val1 != 0);
    bool fOn = (pkt.val2 != 0);
    if (wOn != g_waterPumpOn || fOn != g_fertPumpOn || g_pumpLastRxMs == 0) changed = true;
    g_waterPumpOn  = wOn;
    g_fertPumpOn   = fOn;
    g_pumpLastRxMs = millis();
  }
  if (changed) pubHubMqttState(true);
}

// --- BO NAO TU DONG CHAM SOC THEO DU LIEU AI NHAN DIEN CAY ---
void chayTuDongTheoAI(unsigned long now) {
  if (moiNhat.stt == 0) return; // cho doc cam bien lan dau tien
  if (now - g_lastAutoEvalMs < 2000UL) return;
  g_lastAutoEvalMs = now;

  String reason = "";

  // 1) MAI CHE TU DONG (chi kich hoat khi cam bien hop le & xac nhan lien tiep >= 3 chu ky = 6s)
  if (g_roofMode == "AUTO") {
    bool wantClose = g_autoRoofClosed;
    if (g_plant.closeOnRain && g_muaHopLe && moiNhat.coMua) {
      wantClose = true;
      reason = "Mưa -> Đóng mái che bảo vệ " + g_plant.plantName;
    } else if (g_dhtHopLe && g_sangHopLe && !isnan(moiNhat.nhietDo) && moiNhat.nhietDo >= g_plant.tempMax && moiNhat.anhSang >= g_plant.lightMax) {
      wantClose = true;
      reason = "Nắng nóng (" + String(moiNhat.nhietDo, 1) + "C/" + String(moiNhat.anhSang, 0) + "%) >= ngưỡng AI -> Đóng mái che";
    } else if ((!g_muaHopLe || !moiNhat.coMua) &&
               (!g_dhtHopLe || isnan(moiNhat.nhietDo) || moiNhat.nhietDo <= g_plant.tempMax - 2.0f || !g_sangHopLe || moiNhat.anhSang <= g_plant.lightMax - 12.0f)) {
      wantClose = false;
    }

    if (wantClose != g_autoRoofClosed) {
      if (++g_roofConfirmCnt >= 3) {
        g_roofConfirmCnt = 0;
        g_autoRoofClosed = wantClose;
        g_roofCmd = wantClose ? "CLOSE" : "OPEN";
        guiLenhMaiCheEspNow(wantClose ? ROOF_CMD_CLOSE : ROOF_CMD_OPEN);
        Serial.printf("[AI-AUTO] Mai che -> %s (%s)\n", g_roofCmd.c_str(), reason.c_str());
      }
    } else {
      g_roofConfirmCnt = 0;
    }
  }

  // 2) PHUN SUONG TU DONG (bo qua cam bien loi & xac nhan lien tiep >= 3 chu ky = 6s)
  if (g_mistMode == "AUTO") {
    bool wantMist = g_autoMistOn;
    if (g_muaHopLe && moiNhat.coMua) {
      wantMist = false;
      if (!reason.length()) reason = "Trời mưa -> Tắt phun sương";
    } else {
      bool dryAir  = g_dhtHopLe && !isnan(moiNhat.doAmKK)  && (moiNhat.doAmKK  < g_plant.humMin);
      bool hotAir  = g_dhtHopLe && !isnan(moiNhat.nhietDo) && (moiNhat.nhietDo >= g_plant.tempMax);
      bool drySoil = g_datHopLe && (moiNhat.doAmDat < g_plant.soilMin);

      bool okAir   = !g_dhtHopLe || isnan(moiNhat.doAmKK)  || (moiNhat.doAmKK  >= g_plant.humMin + 8.0f);
      bool okTemp  = !g_dhtHopLe || isnan(moiNhat.nhietDo) || (moiNhat.nhietDo <= g_plant.tempMax - 2.0f);
      bool okSoil  = !g_datHopLe || (moiNhat.doAmDat >= g_plant.soilMin + 8.0f);

      if (dryAir || hotAir || drySoil) {
        wantMist = true;
        String r2 = "AI(" + g_plant.plantName + "): ";
        if (dryAir) r2 += "Ẩm KK " + String(moiNhat.doAmKK, 0) + "%<" + String(g_plant.humMin, 0) + "% ";
        if (hotAir) r2 += "Nhiệt " + String(moiNhat.nhietDo, 1) + "C>=" + String(g_plant.tempMax, 0) + "C ";
        if (drySoil) r2 += "Ẩm đất " + String(moiNhat.doAmDat, 0) + "%<" + String(g_plant.soilMin, 0) + "% ";
        r2 += "-> Bật phun sương (ESP-NOW)";
        reason = reason.length() ? (reason + " | " + r2) : r2;
      } else if (okAir && okTemp && okSoil) {
        wantMist = false;
      }
    }

    if (wantMist != g_autoMistOn) {
      if (++g_mistConfirmCnt >= 3) {
        g_mistConfirmCnt = 0;
        g_autoMistOn = wantMist;
        g_mistCmd = wantMist ? "ON" : "OFF";
        guiLenhPhunSuongEspNow(wantMist ? MIST_CMD_ON : MIST_CMD_OFF);
        Serial.printf("[AI-AUTO] Phun suong (ESP-NOW) -> %s\n", g_mistCmd.c_str());
      }
    } else {
      g_mistConfirmCnt = 0;
    }
  }

  // 3) DEN CHIEU SANG TU DONG (ho tro tro sang tam 20s cho Camera AI + debounce 6s)
  if (g_lightMode == "AUTO") {
    bool camBoost = (g_camBoostUntilMs != 0 && (int32_t)(g_camBoostUntilMs - now) > 0);
    bool wantLight = g_autoLightOn;
    float lux = moiNhat.anhSang;
    bool pestBoost = g_sangHopLe && aiPestActiveNow() && (lux < 50.0f);
    String r3 = "";
    if (camBoost) {
      wantLight = true;
      r3 = "Trợ sáng tạm thời cho Camera AI";
    } else if (!g_sangHopLe) {
      wantLight = false;
    } else if (pestBoost) {
      wantLight = true;
      r3 = "AI báo sâu bệnh" + (g_aiPestName.length() ? " (" + g_aiPestName + ")" : "") +
           " + ánh sáng " + String(lux, 0) + "%<50% -> Bật đèn chiếu sáng";
    } else if (!g_autoLightOn) {
      wantLight = (lux < 35.0f);
      if (wantLight) r3 = "Ánh sáng " + String(lux, 0) + "%<35% -> Bật đèn chiếu sáng";
    } else if (lux >= 45.0f) {
      wantLight = false;
      r3 = "Ánh sáng " + String(lux, 0) + "%≥45% -> Tắt đèn chiếu sáng";
    } else {
      wantLight = true;
    }

    if (wantLight != g_autoLightOn) {
      if (camBoost || ++g_lightConfirmCnt >= 3) {
        g_lightConfirmCnt = 0;
        g_autoLightOn = wantLight;
        g_lightCmd = wantLight ? "ON" : "OFF";
        guiLenhDenEspNow(wantLight ? LIGHT_CMD_ON : LIGHT_CMD_OFF);
        Serial.printf("[AI-AUTO] Den chieu sang (ESP-NOW) -> %s (%s)\n", g_lightCmd.c_str(),
                      r3.length() ? r3.c_str() : "Dong bo trang thai");
      }
    } else {
      g_lightConfirmCnt = 0;
    }
    if (r3.length()) reason = reason.length() ? (reason + " | " + r3) : r3;
  }

  if (reason.length()) g_autoReason = reason;
  else g_autoReason = "Ổn định theo ngưỡng AI (" + g_plant.plantName + ")";
}

// --- MQTT GATEWAY: WEB <-> ESP32 CHINH ---
void pubHubMqttState(bool force) {
  if (!hubMqtt.connected()) return;
  unsigned long now = millis();
  if (!force && (now - g_lastMqttPubMs < 1500UL)) return;
  g_lastMqttPubMs = now;

  bool roofOnline = (g_roofLastRxMs > 0) && (now - g_roofLastRxMs < 8000UL);
  bool mistOnline = (g_mistLastRxMs > 0) && (now - g_mistLastRxMs < 8000UL);
  bool lightOnline = (g_lightLastRxMs > 0) && (now - g_lightLastRxMs < 8000UL);
  bool pumpOnline  = (g_pumpLastRxMs > 0) && (now - g_pumpLastRxMs < 8000UL);
  const char *rCode = roofStateToCode(g_roofActualState);

  String j = "{";
  j += "\"hubOnline\":true,\"ip\":\"" + WiFi.localIP().toString() + "\",\"ch\":" + String(WiFi.channel()) + ",";
  j += "\"temp\":" + String(isnan(moiNhat.nhietDo) ? 0.0f : moiNhat.nhietDo, 1) + ",";
  j += "\"hum\":" + String(isnan(moiNhat.doAmKK) ? 0.0f : moiNhat.doAmKK, 1) + ",";
  j += "\"soil\":" + String(moiNhat.doAmDat, 0) + ",";
  j += "\"soilMv\":" + String(g_lastSoilMv, 0) + ",\"soilValid\":" + String(g_datHopLe ? "true" : "false") + ",";
  j += "\"mvDatKho\":" + String(g_mvDatKho, 0) + ",\"mvDatAm\":" + String(g_mvDatAm, 0) + ",";
  j += "\"light\":" + String(moiNhat.anhSang, 0) + ",";
  j += "\"rain\":" + String(moiNhat.coMua ? "true" : "false") + ",";
  j += "\"roofMode\":\"" + g_roofMode + "\",\"roofCmd\":\"" + g_roofCmd + "\",";
  j += "\"roofState\":\"" + String(rCode) + "\",\"roofOnline\":" + String(roofOnline ? "true" : "false") + ",";
  j += "\"d33\":" + String(g_roofD33 ? "true" : "false") + ",\"d32\":" + String(g_roofD32 ? "true" : "false") + ",";
  j += "\"mistMode\":\"" + g_mistMode + "\",\"mistCmd\":\"" + g_mistCmd + "\",";
  j += "\"mistOn\":" + String(g_mistActualOn ? "true" : "false") + ",\"mistPressing\":" + String(g_mistPressing ? "true" : "false") + ",";
  j += "\"mistOnline\":" + String(mistOnline ? "true" : "false") + ",";
  j += "\"lightMode\":\"" + g_lightMode + "\",\"lightCmd\":\"" + g_lightCmd + "\",";
  j += "\"lightOn\":" + String(g_lightActualOn ? "true" : "false") + ",";
  j += "\"lightOnline\":" + String(lightOnline ? "true" : "false") + ",";
  j += "\"pumpOnline\":" + String(pumpOnline ? "true" : "false") + ",";
  j += "\"waterPumpOn\":" + String(g_waterPumpOn ? "true" : "false") + ",";
  j += "\"fertPumpOn\":" + String(g_fertPumpOn ? "true" : "false") + ",";
  j += "\"pestActive\":" + String(aiPestActiveNow() ? "true" : "false") + ",";
  j += "\"autoReason\":\"" + hubEscapeJson(g_autoReason) + "\",";
  j += "\"plantProfile\":{\"plantName\":\"" + hubEscapeJson(g_plant.plantName) + "\",";
  j += "\"tempMax\":" + String(g_plant.tempMax, 1) + ",\"humMin\":" + String(g_plant.humMin, 1) + ",";
  j += "\"soilMin\":" + String(g_plant.soilMin, 1) + ",\"lightMax\":" + String(g_plant.lightMax, 1) + ",";
  j += "\"closeOnRain\":" + String(g_plant.closeOnRain ? "true" : "false") + "}}";

  hubMqtt.publish(HUB_TOPIC_STATE, j.c_str(), true);

  // Mirror sang topic cu de tuong thich nguoc
  String mr = "{\"online\":" + String(roofOnline ? "true" : "false") +
              ",\"mode\":\"" + g_roofMode + "\",\"state\":\"" + String(rCode) +
              "\",\"cmd\":\"" + g_roofCmd + "\",\"d33\":" + String(g_roofD33 ? "true" : "false") +
              ",\"d32\":" + String(g_roofD32 ? "true" : "false") + "}";
  hubMqtt.publish(LEGACY_ROOF_STATE, mr.c_str(), false);

  String mm = "{\"online\":" + String(mistOnline ? "true" : "false") +
              ",\"mode\":\"" + g_mistMode + "\",\"cmd\":\"" + g_mistCmd +
              "\",\"on\":" + String(g_mistActualOn ? "true" : "false") +
              ",\"pressing\":" + String(g_mistPressing ? "true" : "false") +
              ",\"via\":\"ESP-NOW\"}";
  hubMqtt.publish(LEGACY_MIST_STATE, mm.c_str(), false);
}

void dongBoControlVaAI(bool force = false);

void onHubMqttMessage(char *topic, byte *payload, unsigned int length) {
  String msg;
  msg.reserve(length + 1);
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];
  Serial.printf("[HUB MQTT] %s -> %s\n", topic, msg.c_str());
  g_lastWebCmdMs = millis();

  // 1) Cap nhat che do / lenh Mai che
  String rm = hubJsonStr(msg, "roofMode");
  String rc = hubJsonStr(msg, "roofCmd");
  if (rm.length()) { rm.toUpperCase(); if (rm == "AUTO" || rm == "MANUAL") g_roofMode = rm; }
  if (rc.length()) {
    rc.toUpperCase();
    g_roofCmd = rc;
    if (g_roofMode == "MANUAL") {
      if (rc == "OPEN")  guiLenhMaiCheEspNow(ROOF_CMD_OPEN);
      else if (rc == "CLOSE") guiLenhMaiCheEspNow(ROOF_CMD_CLOSE);
      else if (rc == "STOP")  guiLenhMaiCheEspNow(ROOF_CMD_STOP);
    }
  }

  // 2) Cap nhat che do / lenh Phun suong -> chuyen thang ESP-NOW sang ESP8266
  String mm = hubJsonStr(msg, "mistMode");
  String mc = hubJsonStr(msg, "mistCmd");
  if (mm.length()) { mm.toUpperCase(); if (mm == "AUTO" || mm == "MANUAL") g_mistMode = mm; }
  if (mc.length()) {
    mc.toUpperCase();
    g_mistCmd = mc;
    if (mc == "TOGGLE")        guiLenhPhunSuongEspNow(MIST_CMD_TOGGLE);
    else if (mc == "SYNC_ON")  guiLenhPhunSuongEspNow(MIST_CMD_SYNC_ON);
    else if (mc == "SYNC_OFF") guiLenhPhunSuongEspNow(MIST_CMD_SYNC_OFF);
    else if (g_mistMode == "MANUAL") {
      if (mc == "ON")  guiLenhPhunSuongEspNow(MIST_CMD_ON);
      else if (mc == "OFF") guiLenhPhunSuongEspNow(MIST_CMD_OFF);
    }
  }

  // 3) Cap nhat che do / lenh Den chieu sang -> chuyen thang ESP-NOW sang node den
  String lm = hubJsonStr(msg, "lightMode");
  String lc = hubJsonStr(msg, "lightCmd");
  if (lm.length()) { lm.toUpperCase(); if (lm == "AUTO" || lm == "MANUAL") g_lightMode = lm; }
  if (lc.length()) {
    lc.toUpperCase();
    g_lightCmd = lc;
    if (lc == "TOGGLE") guiLenhDenEspNow(LIGHT_CMD_TOGGLE);
    else if (g_lightMode == "MANUAL") {
      if (lc == "ON") guiLenhDenEspNow(LIGHT_CMD_ON);
      else if (lc == "OFF") guiLenhDenEspNow(LIGHT_CMD_OFF);
    }
  }

  // 3b) Bom nuoc (GPIO19) & bom bon phan (GPIO23) tren Mai_Che -> ESP-NOW
  String wp = hubJsonStr(msg, "waterPumpCmd");
  String fp = hubJsonStr(msg, "fertPumpCmd");
  if (!fp.length()) fp = hubJsonStr(msg, "fertilizerCmd");
  if (wp.length()) {
    wp.toUpperCase();
    if (wp == "ON")          guiLenhPumpEspNow(PUMP_CMD_WATER_ON);
    else if (wp == "OFF")    guiLenhPumpEspNow(PUMP_CMD_WATER_OFF);
    else if (wp == "TOGGLE") guiLenhPumpEspNow(PUMP_CMD_WATER_TOGGLE);
  }
  if (fp.length()) {
    fp.toUpperCase();
    if (fp == "ON")          guiLenhPumpEspNow(PUMP_CMD_FERT_ON);
    else if (fp == "OFF")    guiLenhPumpEspNow(PUMP_CMD_FERT_OFF);
    else if (fp == "TOGGLE") guiLenhPumpEspNow(PUMP_CMD_FERT_TOGGLE);
  }
  if (msg.indexOf("\"allPumpsOff\":true") >= 0) guiLenhPumpEspNow(PUMP_CMD_ALL_OFF);

  // 3c) Camera AI bao anh qua toi -> tro sang tam thoi 20s ma khong ep mat che do AUTO
  if (msg.indexOf("\"tooDark\":true") >= 0 || hubJsonStr(msg, "camAlert") == "TOO_DARK") {
    float boostSec = 20.0f;
    hubJsonFloat(msg, "tempBoostSec", boostSec);
    boostSec = constrain(boostSec, 5.0f, 60.0f);
    g_camBoostUntilMs = millis() + (uint32_t)(boostSec * 1000.0f);
    g_lastAutoEvalMs = 0;
  }

  // 3d) Hieu chuan 1 cham cam bien do am dat (GPIO35) tu Web -> luu Flash
  if (msg.indexOf("\"calSoilDry\":true") >= 0 && g_lastSoilMv >= 200.0f) {
    g_mvDatKho = g_lastSoilMv;
    if (g_mvDatAm >= g_mvDatKho - 150.0f) g_mvDatAm = max(300.0f, g_mvDatKho - 900.0f);
    g_emaDat = 0.0f;
    luuHoSoCayVaoFlash();
    Serial.printf("[CAL-DAT] Luu moc KHO 0%% = %.0f mV (AM 100%% = %.0f mV)\n", g_mvDatKho, g_mvDatAm);
  }
  if (msg.indexOf("\"calSoilWet\":true") >= 0 && g_lastSoilMv >= 50.0f && g_lastSoilMv < g_mvDatKho - 100.0f) {
    g_mvDatAm = g_lastSoilMv;
    g_emaDat = 100.0f;
    luuHoSoCayVaoFlash();
    Serial.printf("[CAL-DAT] Luu moc AM 100%% = %.0f mV (KHO 0%% = %.0f mV)\n", g_mvDatAm, g_mvDatKho);
  }
  if (msg.indexOf("\"calSoilReset\":true") >= 0) {
    g_mvDatKho = MV_DAT_KHO_MAC_DINH;
    g_mvDatAm  = MV_DAT_AM_MAC_DINH;
    g_emaDat   = -1.0f;
    luuHoSoCayVaoFlash();
    Serial.printf("[CAL-DAT] Khoi phuc mac dinh KHO=%.0f mV AM=%.0f mV\n", g_mvDatKho, g_mvDatAm);
  }

  // 4) Cap nhat truc tiep ho so nguong cham soc cay AI tu Web
  String pName = hubJsonStr(msg, "plantName");
  float v = 0;
  bool profChanged = false;
  if (pName.length()) { g_plant.plantName = pName; profChanged = true; }
  if (hubJsonFloat(msg, "tempMax", v))  { g_plant.tempMax  = constrain(v, 18.0f, 45.0f); profChanged = true; }
  if (hubJsonFloat(msg, "humMin", v))   { g_plant.humMin   = constrain(v, 20.0f, 90.0f); profChanged = true; }
  if (hubJsonFloat(msg, "soilMin", v))  { g_plant.soilMin  = constrain(v, 15.0f, 85.0f); profChanged = true; }
  if (hubJsonFloat(msg, "lightMax", v)) { g_plant.lightMax = constrain(v, 30.0f, 100.0f); profChanged = true; }
  if (msg.indexOf("\"closeOnRain\"") >= 0) {
    g_plant.closeOnRain = hubJsonBool(msg, "closeOnRain", g_plant.closeOnRain);
    profChanged = true;
  }

  if (rm.length() || mm.length() || lm.length() || profChanged) {
    luuHoSoCayVaoFlash();
  }

  if (msg.indexOf("\"syncPlant\":true") >= 0) {
    g_needSyncPlant = true;
  }

  if (g_roofMode == "AUTO" || g_mistMode == "AUTO") {
    g_lastAutoEvalMs = 0; // tinh lai ngay theo nguong AI moi
  }
  pubHubMqttState(true);
}

void duyTriHubMqtt(unsigned long now) {
  if (WiFi.status() != WL_CONNECTED) return;
  if (hubMqtt.connected()) {
    hubMqtt.loop();
    pubHubMqttState(false);
    return;
  }
  if (now - g_lastMqttTryMs < 4000UL) return;
  g_lastMqttTryMs = now;
  const char *willMsg = "{\"hubOnline\":false}";
  if (hubMqtt.connect(g_hubMqttId, nullptr, nullptr, HUB_TOPIC_STATE, 0, true, willMsg)) {
    hubMqtt.subscribe(HUB_TOPIC_CMD);
    hubMqtt.subscribe(LEGACY_ROOF_CMD);
    hubMqtt.subscribe(LEGACY_MIST_CMD);
    Serial.println("[HUB MQTT] Da ket noi broker.emqx.io (San sang nhan lenh tu Web)");
    pubHubMqttState(true);
  }
}

// Dong bo ho so cay AI & trang thai dieu khien tu Google Apps Script (moi 12s)
void dongBoControlVaAI(bool force) {
  if (WiFi.status() != WL_CONNECTED) return;
  unsigned long now = millis();
  if (!force && (now - g_lastGasSyncMs < 12000UL)) return;
  g_lastGasSyncMs = now;

  bool roofOnline = (g_roofLastRxMs > 0) && (now - g_roofLastRxMs < 8000UL);
  bool mistOnline = (g_mistLastRxMs > 0) && (now - g_mistLastRxMs < 8000UL);

  String url = String(GOOGLE_SCRIPT_URL) + "?action=getControl&hub=1"
             + "&state=" + String(roofStateToCode(g_roofActualState))
             + "&d33=" + String(g_roofD33 ? "1" : "0")
             + "&d32=" + String(g_roofD32 ? "1" : "0")
             + "&roofOnline=" + String(roofOnline ? "1" : "0")
             + "&mistOnline=" + String(mistOnline ? "1" : "0")
             + "&mistOn=" + String(g_mistActualOn ? "1" : "0")
             + "&lightOnline=" + String((g_lightLastRxMs > 0 && (now - g_lightLastRxMs < 8000UL)) ? "1" : "0")
             + "&lightOn=" + String(g_lightActualOn ? "1" : "0");

  WiFiClientSecure cli;
  cli.setInsecure();
  cli.setTimeout(4000);
  HTTPClient http;
  http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  http.setTimeout(4500);
  if (http.begin(cli, url)) {
    int code = http.GET();
    if (code == 200) {
      String body = http.getString();
      // Cap nhat plantProfile tu AI nhan dien cay
      int idxProf = body.indexOf("\"plantProfile\"");
      if (idxProf >= 0) {
        String sub = body.substring(idxProf);
        String pName = hubJsonStr(sub, "plantName");
        float v = 0;
        bool changed = false;
        if (pName.length() && pName != g_plant.plantName) { g_plant.plantName = pName; changed = true; }
        if (hubJsonFloat(sub, "tempMax", v) && fabsf(v - g_plant.tempMax) > 0.05f)  { g_plant.tempMax  = v; changed = true; }
        if (hubJsonFloat(sub, "humMin", v)  && fabsf(v - g_plant.humMin) > 0.05f)   { g_plant.humMin   = v; changed = true; }
        if (hubJsonFloat(sub, "soilMin", v) && fabsf(v - g_plant.soilMin) > 0.05f)  { g_plant.soilMin  = v; changed = true; }
        if (hubJsonFloat(sub, "lightMax", v)&& fabsf(v - g_plant.lightMax) > 0.05f) { g_plant.lightMax = v; changed = true; }
        bool cr = hubJsonBool(sub, "closeOnRain", g_plant.closeOnRain);
        if (cr != g_plant.closeOnRain) { g_plant.closeOnRain = cr; changed = true; }
        if (changed) {
          luuHoSoCayVaoFlash();
          Serial.printf("[AI-SYNC] Cap nhat nguong cay: %s | T<=%.1f H>=%.0f Dat>=%.0f Sang<=%.0f\n",
                        g_plant.plantName.c_str(), g_plant.tempMax, g_plant.humMin, g_plant.soilMin, g_plant.lightMax);
          pubHubMqttState(true);
        }
      }
      // Trang thai sau benh moi nhat tu AI (hieu luc 30 phut) cho den chieu sang
      float pestAge = -1;
      if (hubJsonFloat(body, "pestAgeMs", pestAge) && pestAge >= 0 && pestAge < 1800000.0f) {
        g_aiPestUntilMs = millis() + (uint32_t)(1800000.0f - pestAge);
        g_aiPestName = hubJsonStr(body, "pestName");
      } else {
        g_aiPestUntilMs = 0;
        g_aiPestName = "";
      }
      // Neu khong co lenh MQTT moi trong 6s qua, dong bo mode/cmd du phong tu Sheets
      if (now - g_lastWebCmdMs > 6000UL) {
        String rm = hubJsonStr(body, "roofMode");
        String rc = hubJsonStr(body, "roofCmd");
        String mm = hubJsonStr(body, "mistMode");
        String mc = hubJsonStr(body, "mistCmd");
        String lm = hubJsonStr(body, "lightMode");
        String lc = hubJsonStr(body, "lightCmd");
        if (rm == "AUTO" || rm == "MANUAL") g_roofMode = rm;
        if (mm == "AUTO" || mm == "MANUAL") g_mistMode = mm;
        if (lm == "AUTO" || lm == "MANUAL") g_lightMode = lm;
        if (g_roofMode == "MANUAL" && rc.length() && rc != g_roofCmd) {
          g_roofCmd = rc;
          if (rc == "OPEN") guiLenhMaiCheEspNow(ROOF_CMD_OPEN);
          else if (rc == "CLOSE") guiLenhMaiCheEspNow(ROOF_CMD_CLOSE);
          else if (rc == "STOP") guiLenhMaiCheEspNow(ROOF_CMD_STOP);
        }
        if (g_mistMode == "MANUAL" && mc.length() && mc != g_mistCmd) {
          g_mistCmd = mc;
          if (mc == "ON") guiLenhPhunSuongEspNow(MIST_CMD_ON);
          else if (mc == "OFF") guiLenhPhunSuongEspNow(MIST_CMD_OFF);
        }
        if (g_lightMode == "MANUAL" && lc.length() && lc != g_lightCmd) {
          g_lightCmd = lc;
          if (lc == "ON") guiLenhDenEspNow(LIGHT_CMD_ON);
          else if (lc == "OFF") guiLenhDenEspNow(LIGHT_CMD_OFF);
        }
      }
    }
    http.end();
  }
}

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println();
  Serial.println("=== ESP32 SENSOR HUB - GUI GOOGLE SHEETS (POST JSON) ===");

  pinMode(PIN_NUT_CAI_DAT, INPUT_PULLUP);
  pinMode(CHAN_ANH_SANG, INPUT);
  pinMode(CHAN_DO_AM_DAT, INPUT);
  pinMode(CHAN_MUA, INPUT);

  // Ghi log trang thai nut luc boot (chi de chan doan, KHONG vo hieu nut).
  // Viec chong nhieu da xu ly trong xuLyNut (giu on dinh 60ms + khoa 600ms).
  delay(60);
  Serial.printf("[NUT] GPIO13 luc boot = %s (nut luu hoat dong)\n",
                digitalRead(PIN_NUT_CAI_DAT) == LOW ? "LOW" : "HIGH");

  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);

  dht11.begin();

  Wire.begin(21, 22);
  quetI2C();

  oledOK = oled.begin(SSD1306_SWITCHCAPVCC, OLED_ADDRESS);
  if (!oledOK) {
    Serial.println("[OLED] Khong tim thay man hinh o dia chi 0x3C");
  } else {
    // Dam bao man hinh bat + do tuong phan cao nhat
    oled.ssd1306_command(SSD1306_DISPLAYON);
    oled.ssd1306_command(SSD1306_SETCONTRAST);
    oled.ssd1306_command(0xCF);

    // Man hinh khoi dong: nen trang + chu den, de biet chan I2C con song
    oled.fillScreen(SSD1306_WHITE);
    oled.setTextColor(SSD1306_BLACK);
    oled.setTextSize(2);
    oled.setCursor(14, 24);
    oled.print("ESP32 OK");
    oled.display();
    delay(900);

    Serial.println("[OLED] OK - da khoi tao (man hinh luon bat)");
    oledHienThi(true);
  }

  prefs.begin("cauhinh", false);
  wifiSsid     = prefs.getString("ssid", KV_WIFI_SSID);
  wifiPassword = prefs.getString("pass", KV_WIFI_PASS);
  unsigned long docLuu = prefs.getULong("read", CHU_KY_DOC_MAC_DINH);
  unsigned long guiLuu = prefs.getULong("send", CHU_KY_GUI_MAC_DINH);
  if (docLuu < 1000) docLuu = 1000;
  if (docLuu > 3600000UL) docLuu = 3600000UL;
  if (guiLuu < 5000) guiLuu = 5000;
  if (guiLuu > 3600000UL) guiLuu = 3600000UL;
  chuKyDocMs = docLuu;
  chuKyGuiMs = guiLuu;

  Serial.printf("[CFG] WiFi: \"%s\" | Doc: %lus | Gui: %lus\n",
                wifiSsid.c_str(), chuKyDocMs / 1000, chuKyGuiMs / 1000);

  // Boot binh thuong: CHI STA, khong phat AP.
  // AP se duoc bat chi khi vao che do SETUP (giu nut 3s).
  WiFi.mode(WIFI_STA);
  delay(200);
  WiFi.begin(wifiSsid.c_str(), wifiPassword.c_str());
  apDangChay = false;
  dangKetNoiWiFi = true;
  lanThuWiFiCuoi = millis();
  oledBat = true;   // bat OLED mac dinh luc boot

  napHoSoCayTuFlash();
  snprintf(g_hubMqttId, sizeof(g_hubMqttId), "khuvuon-hub-%08X", (uint32_t)ESP.getEfuseMac());
  hubMqtt.setServer(HUB_MQTT_HOST, HUB_MQTT_PORT);
  hubMqtt.setCallback(onHubMqttMessage);
  hubMqtt.setBufferSize(2048);
  hubMqtt.setKeepAlive(10);
  khoiTaoHubEspNow();
  Serial.println("[READY] HUB TRUNG TAM SAN SANG (ESP-NOW + MQTT + AI AUTO CARE)");
}

// ---------------------------------------------------------------------------
// 14. LOOP
// ---------------------------------------------------------------------------
float humUdpTruocDo = -999.0f;

void phatTinHieuMaiChe(bool coMua, float hum, unsigned long now) {
  if (WiFi.status() != WL_CONNECTED) return;
  bool humDoi = !isnan(hum) && (fabsf(hum - humUdpTruocDo) >= 1.0f);
  if (daGuiUdpLanDau && coMua == coMuaTruocDo && !humDoi && (now - lanGuiUdpCuoi) < 5000) return;

  IPAddress broadcastIp = WiFi.localIP();
  broadcastIp[3] = 255;
  float humGui = isnan(hum) ? -1.0f : hum;
  String msg = String("{\"rain\":") + (coMua ? "true" : "false") +
               ",\"hum\":" + String(humGui, 1) + "}";
  if (udpMaiChe.beginPacket(broadcastIp, UDP_PORT_MAI_CHE)) {
    udpMaiChe.print(msg);
    udpMaiChe.endPacket();
  }
  coMuaTruocDo = coMua;
  if (!isnan(hum)) humUdpTruocDo = hum;
  daGuiUdpLanDau = true;
  lanGuiUdpCuoi = now;
}

void loop() {
  unsigned long now = millis();
  xuLyNut();

  // Debug qua Serial: go 'S' de bat/tat che do SETUP (khong can bam nut)
  if (Serial.available() > 0) {
    char c = Serial.read();
    if (c == 'S' || c == 's') {
      if (trangThai == TRANG_THUONG) vaoCheDoSetup();
      else if (trangThai == TRANG_SETUP) ketThucSetup();
    }
  }

static unsigned long lanThuLaiAP = 0;

  // --- CHE DO SETUP: dung hoan toan viec doc cam bien, chi chay web ---
  if (trangThai == TRANG_SETUP) {
    server.handleClient();
    // Neu AP luc boot chua thanh cong, thu lai softAP (KHONG doi mode)
    if (!apDangChay && (now - lanThuLaiAP) >= 2000) {
      lanThuLaiAP = now;
      Serial.println("[Setup] Thu lai bat AP...");
      apDangChay = WiFi.softAP("ESP32-CaiDat");
      if (apDangChay) {
        server.begin();
        Serial.printf("[Setup] AP OK IP=%s\n", WiFi.softAPIP().toString().c_str());
      }
      oledHienThi(true);
    }
    oledHienThi();
    return;
  }

  // --- DANG LUU: giu nguyen man hinh, van phuc vu web de client nhan response ---
  if (trangThai == TRANG_DANG_LUU) {
    server.handleClient();
    oledHienThi();
    return;
  }

  // --- DA LUU: dem dung 3 giay roi tu dong quay lai doc du lieu ---
  if (trangThai == TRANG_DA_LUU) {
    server.handleClient();
    int con = 3 - (int)((now - batDauDem) / 1000);
    if (con != demGiocu) { demGiocu = con; oledHienThi(true); }
    if ((now - batDauDem) >= 3000) {
      Serial.println("[Setup] Het 3 giay -> tu dong quay lai");
      ketThucSetup();
    } else {
      oledHienThi();
    }
    return;
  }

  // --- TRANG_THUONG ---
  bool coWiFi = (WiFi.status() == WL_CONNECTED);
  duyTriWiFi(now);

  // Vua ket noi lai WiFi -> reset backoff, de day ngay du lieu SRAM len Sheets
  if (coWiFi && !wifiDaKetNoiTruoc) {
    Serial.printf("[WiFi] DA KET NOI LAI - day ngay %u ban ghi SRAM len Sheets\n", soHang);
    choGuiLaiMs = 0;
    lanGuiThuCuoi = 0;
    lanGuiThanhCong = now;   // reset luon bo dem gui dinh ky
    khoiTaoHubEspNow();
    guiLenhPhunSuongEspNow(MIST_CMD_PING);
    guiLenhMaiCheEspNow(ROOF_CMD_PING);
    guiLenhDenEspNow(LIGHT_CMD_PING);
    guiLenhPumpEspNow(PUMP_CMD_PING);
  }
  wifiDaKetNoiTruoc = coWiFi;

  // Chu ky doc: co WiFi = chuKyDocMs (cai dat); mat WiFi = 60 giay/lan
  unsigned long kyDoc = coWiFi ? chuKyDocMs : CHU_KY_DOC_KHI_MAT_WIFI_MS;
  if ((now - lanDocCuoi) >= kyDoc) {
    lanDocCuoi = now;
    docCamBien();
    // Khi mat WiFi: luu thang vao SRAM, khong tinh toan gui
    if (coWiFi) quyetDinhGui();
    else {
      themHangCho(moiNhat);
      Serial.printf("[OFFLINE] Mat WiFi - luu #%lu vao SRAM (%u/%u)\n",
                    (unsigned long)moiNhat.stt, soHang, MAX_HANG_CHO);
    }
  }

  // Xu ly phan hoi ESP-NOW & chay tu dong theo nguong AI (hoat dong ca khi mat Internet!)
  xuLyPhanHoiEspNow();
  chayTuDongTheoAI(now);
  if (now - g_lastEspPingMs >= 3000UL) {
    g_lastEspPingMs = now;
    guiLenhPhunSuongEspNow(MIST_CMD_PING);
    guiLenhMaiCheEspNow(ROOF_CMD_PING);
    guiLenhDenEspNow(LIGHT_CMD_PING);
    guiLenhPumpEspNow(PUMP_CMD_PING);
  }

  // Co WiFi: MQTT Hub <-> Web, dong bo AI/Sheets va du phong UDP 4210
  if (coWiFi) {
    duyTriHubMqtt(now);
    xuLyGui(now);
    if (g_needSyncPlant) { g_needSyncPlant = false; dongBoControlVaAI(true); }
    else dongBoControlVaAI(false);
    phatTinHieuMaiChe(moiNhat.coMua, moiNhat.doAmKK, now);
  }

  oledHienThi();
}