/* ============================================================================
 * MAI CHE TU DONG + THU CONG - ESP32 + A4988 + NEMA14
 * ----------------------------------------------------------------------------
 * So do chan (theo anh "So Do Mai Che.png"):
 *   GPIO25 -> EN   (LOW = bat driver, HIGH = nha driver)
 *   GPIO26 -> STEP (moi xung = 1 buoc)
 *   GPIO27 -> DIR  (chieu quay)
 *   GPIO33 <- D33  cong tac hanh trinh MO   (NO -> GND, INPUT_PULLUP)
 *   GPIO32 <- D32  cong tac hanh trinh DONG (NO -> GND, INPUT_PULLUP)
 *   GPIO0  nut BOOT tren ESP32
 *   VIN 5V -> VDD | +12V -> VMOT (>= 2A) | GND chung
 *   MS1/MS2/MS3 de ho -> full step (200 buoc/vong), RST noi tat SLP
 *
 * Quy uoc chieu:
 *   DIR HIGH = TIEN = huong D33 (MO)
 *   DIR LOW  = LUI  = huong D32 (DONG)
 *
 * Hoat dong (cham la DUNG NGAY):
 *   MO mai che: chay TIEN (DIR HIGH) den khi cham D33 -> dung ngay.
 *   DONG mai che: chay LUI (DIR LOW) den khi cham D32 -> dung ngay.
 *   Khi da cham cong tac, lenh cung chieu se khong chay tiep.
 *
 * Dieu khien:
 *   - Web noi bo: http://<IP_ESP32>/ (mai che + phun suong + bom nuoc + bom phan)
 *   - Web Google Sheets (Apps Script action=getControl: roofMode/roofCmd)
 *   - UDP Broadcast cong 4210 tu bo dieu khien chinh ({"rain":true/false})
 *   - Nut BOOT (GPIO0) va Serial Monitor
 *
 * Phun suong & may bom (ESP8266 Phun_Suong cu khong con su dung):
 *   GPIO18 -> IN relay phun suong        (ACTIVE HIGH: HIGH = BAT)
 *   GPIO19 -> IN relay dong co bom nuoc  (ACTIVE HIGH: HIGH = BAT)
 *   GPIO23 -> IN relay dong co bom phan  (ACTIVE HIGH: HIGH = BAT)
 *   Nhan lenh MSG_HUB_CMD_MIST / MSG_HUB_CMD_PUMP qua ESP-NOW tu ESP32 Chinh va
 *   tra MSG_MIST_STATE / MSG_PUMP_STATE.
 * ============================================================================ */

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <Preferences.h>
#include <esp_now.h>
#include <esp_idf_version.h>
#if __has_include("secrets.h")
#include "secrets.h"
#else
#include "secrets.example.h"
#endif

// ---------------------------- CHAN PHAN CUNG ---------------------------------
constexpr uint8_t PIN_EN          = 25;
constexpr uint8_t PIN_STEP        = 26;
constexpr uint8_t PIN_DIR         = 27;
constexpr uint8_t PIN_LIMIT_OPEN  = 33;  // D33 = MO
constexpr uint8_t PIN_LIMIT_CLOSE = 32;  // D32 = DONG
constexpr uint8_t PIN_BTN         = 0;   // Nut BOOT

// ---------------------------- CHAN PHUN SUONG & BOM --------------------------
// (ESP8266 Phun_Suong cu khong con su dung: gop chung vao mach Mai_Che ESP32)
constexpr uint8_t PIN_MIST        = 18;  // GPIO18 -> bat/tat phun suong
constexpr uint8_t PIN_WATER_PUMP  = 19;  // GPIO19 -> bat/tat dong co may bom nuoc
constexpr uint8_t PIN_FERT_PUMP   = 23;  // GPIO23 -> bat/tat dong co bom bon phan
constexpr bool    OUT_ACTIVE_HIGH = true;  // true: HIGH = BAT; doi false neu relay kich muc THAP
constexpr uint8_t OUT_ON_LEVEL    = OUT_ACTIVE_HIGH ? HIGH : LOW;
constexpr uint8_t OUT_OFF_LEVEL   = OUT_ACTIVE_HIGH ? LOW  : HIGH;

constexpr bool LIMIT_ACTIVE_LEVEL = LOW;  // NO noi GND + INPUT_PULLUP
constexpr bool DIR_OPEN_LEVEL     = HIGH;  // quay ve phia D33 (MO)
constexpr bool DIR_CLOSE_LEVEL    = LOW;   // quay ve phia D32 (DONG)

// ---------------------------- THONG SO DONG CO -------------------------------
constexpr uint32_t STEP_US_MIN      = 2200;   // ~455 buoc/giay: cham, em, it on (full-step)
constexpr uint32_t STEP_US_START    = 5000;   // khoi dong mem
constexpr uint32_t RAMP_STEPS       = 240;    // so buoc tang toc (tuong duong ~0.9 s)
constexpr uint32_t STEP_ISR_HZ        = 1000000; // 1 tick = 1 us
constexpr uint32_t STEP_ISR_PERIOD_US = 50;      // ISR moi 50 us (20 kHz)
constexpr uint32_t DIR_SETTLE_US    = 10;
constexpr uint32_t DRIVER_SETTLE_MS = 5;
constexpr uint32_t LIMIT_DEBOUNCE_MS = 10;    // dung ngay khi cham

constexpr uint32_t CLOSE_TIMEOUT_MS   = 40000;  // dong qua lau -> dung an toan
constexpr uint32_t OPEN_TIMEOUT_MS    = 40000;  // mo qua lau -> dung an toan
constexpr uint32_t OPPOSITE_HELD_MS   = 4000;   // chan con lai bi giu qua lau -> sai chieu

// Sau khi cham limit: ngat EN ngay, roi chay nguoc lai vai buoc de nha cong tac.
// D32 (dong) chi nha rat ngan; D33 (mo) giu 250 buoc.
constexpr uint32_t BACKOFF_STEPS_D32  = 6;      // so buoc nha cong tac D32
constexpr uint32_t BACKOFF_STEPS_D33  = 6;      // so buoc nha cong tac D33
constexpr uint32_t BACKOFF_STEP_US    = 3000;   // toc do khi nha (cham, chac)
constexpr uint32_t BACKOFF_SETTLE_MS  = 120;    // nghi sau khi ngat EN truoc khi lui

// ---------------------------- MANG & API -------------------------------------
const char *DEFAULT_WIFI_SSID = KV_WIFI_SSID;
const char *DEFAULT_WIFI_PASS = KV_WIFI_PASS;
const char *GOOGLE_SCRIPT_URL =
    "https://script.google.com/macros/s/"
    "AKfycbzX-9G3QOfxkoMPGMQaOGReEtEFJuv05bhfZ4Zt48Ycy88tdrw5-WvKsVpRkL9r2A5r2A/exec";

constexpr uint16_t UDP_PORT_MAI_CHE  = 4210;
constexpr uint32_t SHEET_POLL_MS     = 1500;
constexpr uint32_t UDP_STALE_MS      = 15000;
constexpr uint32_t WIFI_RECONNECT_MS = 15000;

// ---------------------------- MQTT TUC THOI ----------------------------------
const char *MQTT_HOST        = "broker.emqx.io";
constexpr uint16_t MQTT_PORT = 1883;
const char *MQTT_TOPIC_CMD   = "khu-vuon-iot/huy288326/roof/cmd";
const char *MQTT_TOPIC_STATE = "khu-vuon-iot/huy288326/roof/state";
constexpr uint32_t MQTT_RETRY_MS = 4000;
constexpr uint32_t MQTT_STATE_MS = 500;
// Broker tu phat ban offline nay khi ESP32 mat ket noi (Last Will).
const char *MQTT_WILL_PAYLOAD =
    "{\"online\":false,\"state\":\"OFFLINE\",\"cmd\":\"\",\"d33\":false,\"d32\":false}";

// ---------------------------- TRANG THAI -------------------------------------
enum ControlMode : uint8_t { MODE_AUTO = 0, MODE_MANUAL = 1 };
enum RoofState : uint8_t {
  ROOF_OPEN = 0,
  ROOF_CLOSING,
  ROOF_CLOSED,
  ROOF_OPENING,
  ROOF_STOPPED
};

struct LimitInput {
  uint8_t pin;
  bool raw;
  bool stable;
  uint32_t sinceMs;
};

Preferences prefs;
WebServer   server(80);
WiFiUDP     udp;
// [HUB GD1] Da chuyen tu MQTT truc tiep sang ESP-NOW voi ESP32 Chinh

String wifiSsid, wifiPass;
ControlMode g_mode      = MODE_AUTO;
RoofState   g_roofState = ROOF_OPEN;

bool     g_lastRainSignal = false;
bool     g_hasRainSignal  = false;
bool     g_stopLatch      = false;  // sau STOP/loi: cho su kien moi moi chay lai
bool     g_mistOn         = false;  // trang thai thuc te phun suong (GPIO18)
bool     g_waterPumpOn    = false;  // trang thai thuc te bom nuoc (GPIO19)
bool     g_fertPumpOn     = false;  // trang thai thuc te bom bon phan (GPIO23)
uint32_t g_lastUdpMs      = 0;
uint32_t g_lastSheetMs    = 0;
uint32_t g_lastWifiTryMs  = 0;
bool     g_apActive       = false;
String   g_lastSheetCmd   = "";

LimitInput g_limOpen  = {PIN_LIMIT_OPEN, false, false, 0};
LimitInput g_limClose = {PIN_LIMIT_CLOSE, false, false, 0};

uint32_t g_phaseStartMs  = 0;
uint32_t g_stepCount     = 0;
uint32_t g_stepUs        = STEP_US_MIN;
uint32_t g_openHeldSinceMs  = 0;
uint32_t g_closeHeldSinceMs = 0;

// Xung STEP do timer phan cung sinh ra -> khong bi WiFi/MQTT lam giat.
hw_timer_t      *g_stepTimer      = nullptr;
volatile bool    g_stepActive     = false;
volatile bool    g_stepPulseHigh  = false;
volatile uint32_t g_accUs         = 0;
volatile uint32_t g_isrStepCount  = 0;
volatile uint32_t g_curIntervalUs = STEP_US_START;
volatile uint8_t g_isrLimitPin    = PIN_LIMIT_OPEN;
volatile uint8_t g_isrLimitHits   = 0;
volatile bool    g_rampEnabled    = true;

// Trang thai nha cong tac sau khi cham limit.
bool     g_backoffRunning   = false;
RoofState g_backoffTarget   = ROOF_STOPPED;
uint32_t g_backoffRemain    = 0;

bool     g_btnDown     = false;
bool     g_btnLongDone = false;
uint32_t g_btnDownMs   = 0;

String roofStateCode();  // khai bao truoc, dung trong pollSheets

// ---------------------------- DIEU KHIEN DONG CO -----------------------------
void driverEnable(bool on) {
  digitalWrite(PIN_EN, on ? LOW : HIGH);
}

void setDirection(bool closeRoof) {
  bool level = closeRoof ? DIR_CLOSE_LEVEL : DIR_OPEN_LEVEL;
  digitalWrite(PIN_DIR, level ? HIGH : LOW);
  delayMicroseconds(DIR_SETTLE_US);
}

void updateLimit(LimitInput &l) {
  bool raw = (digitalRead(l.pin) == LIMIT_ACTIVE_LEVEL);
  uint32_t now = millis();
  if (raw != l.raw) {
    l.raw = raw;
    l.sinceMs = now;
  }
  if ((now - l.sinceMs) >= LIMIT_DEBOUNCE_MS) l.stable = raw;
}

uint32_t stepIntervalUs(uint32_t n) {
  if (n > RAMP_STEPS) n = RAMP_STEPS;
  return STEP_US_START - ((STEP_US_START - STEP_US_MIN) * n) / RAMP_STEPS;
}

// ISR timer phan cung: sinh xung STEP chinh xac, khong phu thuoc loop/WiFi.
void IRAM_ATTR onStepTimer() {
  if (!g_stepActive) return;

  if (g_stepPulseHigh) {
    digitalWrite(PIN_STEP, LOW);
    g_stepPulseHigh = false;
  }

  g_accUs += STEP_ISR_PERIOD_US;
  if (g_accUs < g_curIntervalUs) return;

  g_accUs -= g_curIntervalUs;
  digitalWrite(PIN_STEP, HIGH);
  g_stepPulseHigh = true;
  g_isrStepCount++;

  // Ket thuc buoc nha khi du so buoc.
  if (g_backoffRunning && g_isrStepCount >= g_backoffRemain) {
    g_stepActive = false;
    digitalWrite(PIN_STEP, LOW);
    g_stepPulseHigh = false;
    return;
  }

  // Dung ngay khi cham cong tac hanh trinh dung chieu (3 lan lien tiep).
  bool lim = (digitalRead(g_isrLimitPin) == LIMIT_ACTIVE_LEVEL);
  if (lim) {
    if (++g_isrLimitHits >= 3) {
      g_stepActive = false;
      digitalWrite(PIN_STEP, LOW);
      g_stepPulseHigh = false;
      digitalWrite(PIN_EN, HIGH);   // ngat driver ngay trong ISR
    }
  } else {
    g_isrLimitHits = 0;
  }

  if (g_rampEnabled) g_curIntervalUs = stepIntervalUs(g_isrStepCount);
}

void endMotion() {
  g_stepActive    = false;
  g_stepPulseHigh = false;
  if (g_stepTimer) timerStop(g_stepTimer);
  digitalWrite(PIN_STEP, LOW);
}

void beginMotion(bool closeRoof, uint32_t stepUs, RoofState state) {
  endMotion();
  g_backoffRunning = false;
  driverEnable(true);
  delay(DRIVER_SETTLE_MS);
  setDirection(closeRoof);
  g_stepUs      = stepUs;
  g_roofState   = state;
  g_phaseStartMs = millis();
  g_stepCount   = 0;
  g_isrStepCount = 0;
  g_accUs        = 0;
  g_curIntervalUs = STEP_US_START;
  g_rampEnabled  = true;
  g_isrLimitPin  = closeRoof ? PIN_LIMIT_CLOSE : PIN_LIMIT_OPEN;
  g_isrLimitHits = 0;
  g_openHeldSinceMs  = 0;
  g_closeHeldSinceMs = 0;
  g_stepActive = true;
  timerRestart(g_stepTimer);
  timerStart(g_stepTimer);
}

// Cham limit -> da ngat EN o noi goi. Ham nay lui lai de nha cong tac.
void beginBackoff(bool fromCloseLimit) {
  g_backoffRunning = true;
  g_backoffTarget  = fromCloseLimit ? ROOF_CLOSED : ROOF_OPEN;
  uint32_t backoffSteps = fromCloseLimit ? BACKOFF_STEPS_D32 : BACKOFF_STEPS_D33;
  g_backoffRemain  = backoffSteps;

  bool moveClose = !fromCloseLimit;  // cham D32 thi lui ve phia MO, va nguoc lai
  endMotion();
  driverEnable(false);               // ngat EN ngay
  delay(BACKOFF_SETTLE_MS);

  driverEnable(true);
  setDirection(moveClose);
  g_isrStepCount  = 0;
  g_accUs         = 0;
  g_curIntervalUs = BACKOFF_STEP_US;
  g_rampEnabled   = false;
  g_isrLimitPin   = moveClose ? PIN_LIMIT_CLOSE : PIN_LIMIT_OPEN;
  g_isrLimitHits  = 0;
  g_stepActive    = true;
  timerRestart(g_stepTimer);
  timerStart(g_stepTimer);
  Serial.printf("[MAI CHE] Nha %s: lui %lu buoc...\n",
                fromCloseLimit ? "D32" : "D33",
                (unsigned long)backoffSteps);
}

void stopRoof(RoofState newState) {
  endMotion();
  driverEnable(false);
  g_stepCount = g_isrStepCount;
  g_roofState = newState;
  Serial.printf("[MAI CHE] Dung -> trang thai %d (da chay %lu buoc)\n",
                (int)g_roofState, (unsigned long)g_stepCount);
}

void startCloseRoof() {
  if (g_backoffRunning) return;
  if (g_roofState == ROOF_CLOSING) return;

  g_stopLatch = false;

  if (g_roofState == ROOF_OPENING) {
    endMotion();
    driverEnable(false);
    delay(150);
  }

  if (g_limClose.stable) {
    driverEnable(false);
    g_roofState = ROOF_CLOSED;
    Serial.println("[MAI CHE] D32 dang cham -> da DONG, khong chay tiep.");
    return;
  }

  beginMotion(true, STEP_US_MIN, ROOF_CLOSING);
  Serial.println("[MAI CHE] -> DANG DONG (huong D32)...");
}

void startOpenRoof() {
  if (g_backoffRunning) return;
  if (g_roofState == ROOF_OPENING) return;

  g_stopLatch = false;

  if (g_roofState == ROOF_CLOSING) {
    endMotion();
    driverEnable(false);
    delay(150);
  }

  if (g_limOpen.stable) {
    driverEnable(false);
    g_roofState = ROOF_OPEN;
    Serial.println("[MAI CHE] D33 dang cham -> da MO, khong chay tiep.");
    return;
  }

  beginMotion(false, STEP_US_MIN, ROOF_OPENING);
  Serial.println("[MAI CHE] <- DANG MO (huong D33)...");
}

void updateStepper() {
  updateLimit(g_limOpen);
  updateLimit(g_limClose);

  if (g_backoffRunning) {
    if (!g_stepActive) {
      endMotion();
      driverEnable(false);
      g_backoffRunning = false;
      g_stepCount = g_isrStepCount;
      g_roofState = g_backoffTarget;
      Serial.printf("[MAI CHE] Nha xong -> trang thai %d\n", (int)g_roofState);
    }
    return;
  }

  uint32_t nowHeld = millis();
  if (g_limOpen.stable) {
    if (g_openHeldSinceMs == 0) g_openHeldSinceMs = nowHeld;
  } else {
    g_openHeldSinceMs = 0;
  }
  if (g_limClose.stable) {
    if (g_closeHeldSinceMs == 0) g_closeHeldSinceMs = nowHeld;
  } else {
    g_closeHeldSinceMs = 0;
  }

  switch (g_roofState) {
    case ROOF_CLOSING:
      if (g_limClose.stable || !g_stepActive) {
        endMotion();
        driverEnable(false);           // ngat EN ngay khi cham D32
        g_stepCount = g_isrStepCount;
        Serial.printf("[MAI CHE] Cham D32 -> NGAT EN (%lu buoc).\n",
                      (unsigned long)g_stepCount);
        beginBackoff(true);            // lui ve phia MO de nha D32
        return;
      }
      if (g_openHeldSinceMs != 0 &&
          (nowHeld - g_openHeldSinceMs) >= OPPOSITE_HELD_MS) {
        endMotion();
        driverEnable(false);
        g_roofState = ROOF_STOPPED;
        g_stopLatch = true;
        Serial.println("[MAI CHE] CANH BAO: D33 (MO) van bi giu khi dang DONG -> sai chieu hoac ket. DUNG.");
        return;
      }
      if (millis() - g_phaseStartMs >= CLOSE_TIMEOUT_MS) {
        endMotion();
        driverEnable(false);
        g_roofState = ROOF_STOPPED;
        g_stopLatch = true;
        Serial.println("[MAI CHE] CANH BAO: dong qua lau chua cham D32 -> DUNG.");
        return;
      }
      return;

    case ROOF_OPENING:
      if (g_limOpen.stable || !g_stepActive) {
        endMotion();
        driverEnable(false);           // ngat EN ngay khi cham D33
        g_stepCount = g_isrStepCount;
        Serial.printf("[MAI CHE] Cham D33 -> NGAT EN (%lu buoc).\n",
                      (unsigned long)g_stepCount);
        beginBackoff(false);           // lui ve phia DONG de nha D33
        return;
      }
      if (g_closeHeldSinceMs != 0 &&
          (nowHeld - g_closeHeldSinceMs) >= OPPOSITE_HELD_MS) {
        endMotion();
        driverEnable(false);
        g_roofState = ROOF_STOPPED;
        g_stopLatch = true;
        Serial.println("[MAI CHE] CANH BAO: D32 (DONG) van bi giu khi dang MO -> sai chieu hoac ket. DUNG.");
        return;
      }
      if (millis() - g_phaseStartMs >= OPEN_TIMEOUT_MS) {
        endMotion();
        driverEnable(false);
        g_roofState = ROOF_STOPPED;
        g_stopLatch = true;
        Serial.println("[MAI CHE] CANH BAO: mo qua lau chua cham D33 -> DUNG.");
        return;
      }
      return;

    default:
      return;
  }
}

// ---------------------------- TIN HIEU MUA -----------------------------------
void applyAutoRain(bool isRaining, const char *source) {
  bool changed = (!g_hasRainSignal) || (g_lastRainSignal != isRaining);
  g_lastRainSignal = isRaining;
  g_hasRainSignal  = true;

  if (changed) g_stopLatch = false;
  if (g_mode != MODE_AUTO) return;
  if (g_stopLatch) return;

  if (isRaining) {
    if (g_roofState != ROOF_CLOSED && g_roofState != ROOF_CLOSING) {
      Serial.printf("[AUTO/%s] MUA -> DONG mai che\n", source);
      startCloseRoof();
    }
  } else {
    if (g_roofState != ROOF_OPEN && g_roofState != ROOF_OPENING) {
      Serial.printf("[AUTO/%s] TANH -> MO mai che\n", source);
      startOpenRoof();
    }
  }
}

void checkUdpSignal() {
  int pktSize = udp.parsePacket();
  if (pktSize <= 0) return;

  char buf[192];
  int len = udp.read(buf, sizeof(buf) - 1);
  if (len <= 0) return;
  buf[len] = '\0';

  String payload(buf);
  g_lastUdpMs = millis();

  if (payload.indexOf("\"rain\":true") >= 0) {
    applyAutoRain(true, "UDP");
  } else if (payload.indexOf("\"rain\":false") >= 0) {
    applyAutoRain(false, "UDP");
  }
}

// ---------------------------- GOOGLE SHEETS ----------------------------------
String jsonStringValue(const String &json, const char *key) {
  String needle = String("\"") + key + "\"";
  int k = json.indexOf(needle);
  if (k < 0) return "";
  int colon = json.indexOf(':', k + needle.length());
  if (colon < 0) return "";
  int q1 = json.indexOf('"', colon + 1);
  if (q1 < 0) return "";
  int q2 = json.indexOf('"', q1 + 1);
  if (q2 < 0) return "";
  return json.substring(q1 + 1, q2);
}

int httpGetBody(const String &url, String &body) {
  String current = url;
  for (uint8_t hop = 0; hop < 3; hop++) {
    WiFiClientSecure client;
    client.setInsecure();
    HTTPClient http;
    http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
    http.setReuse(false);
    http.setTimeout(8000);

    if (!http.begin(client, current)) return -1;
    int code = http.GET();

    if (code == 301 || code == 302 || code == 303 || code == 307 ||
        code == 308) {
      String location = http.getLocation();
      http.end();
      if (location.isEmpty()) return code;
      current = location;
      continue;
    }

    if (code == 200) body = http.getString();
    http.end();
    return code;
  }
  return -2;
}

// [HUB GD1] pollSheets() da duoc thay bang ESP-NOW tu ESP32 Chinh

String roofStateText() {
  switch (g_roofState) {
    case ROOF_OPEN:    return "ĐANG MỞ (chạm D33)";
    case ROOF_CLOSING: return "ĐANG ĐÓNG...";
    case ROOF_CLOSED:  return "ĐÃ ĐÓNG (chạm D32)";
    case ROOF_OPENING: return "ĐANG MỞ...";
    default:           return "ĐÃ DỪNG";
  }
}

String roofStateCode() {
  switch (g_roofState) {
    case ROOF_OPEN:    return "OPEN";
    case ROOF_CLOSING: return "CLOSING";
    case ROOF_CLOSED:  return "CLOSED";
    case ROOF_OPENING: return "OPENING";
    default:           return "STOPPED";
  }
}

bool roofIsMoving() {
  return g_roofState == ROOF_CLOSING || g_roofState == ROOF_OPENING;
}

// ---------------------------- MQTT TUC THOI ----------------------------------

// ==================== ESP-NOW SLAVE (LIEN KET ESP32 CHINH) ===================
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
enum RoofCmdCode : uint8_t {
  ROOF_CMD_OPEN  = 0,
  ROOF_CMD_CLOSE = 1,
  ROOF_CMD_STOP  = 2,
  ROOF_CMD_PING  = 5
};
enum MistCmdCode : uint8_t {
  MIST_CMD_OFF      = 0,
  MIST_CMD_ON       = 1,
  MIST_CMD_TOGGLE   = 2,
  MIST_CMD_SYNC_OFF = 3,
  MIST_CMD_SYNC_ON  = 4,
  MIST_CMD_PING     = 5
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

static const uint8_t KV_BCAST_MAC[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
static bool          g_espNowReady   = false;
static uint32_t      g_espNowTxSeq   = 0;
static uint32_t      g_lastHubSeq    = 0;
static uint32_t      g_lastHubRxMs   = 0;
static uint32_t      g_lastEspHbMs   = 0;
static volatile bool g_hasHubPkt     = false;
static KvEspNowPacket g_hubPkt;

void sendRoofStateEspNow() {
  if (!g_espNowReady) return;
  KvEspNowPacket pkt{};
  pkt.magic   = KV_ESPNOW_MAGIC;
  pkt.msgType = MSG_ROOF_STATE;
  pkt.cmd     = (uint8_t)g_mode;
  pkt.val1    = (uint8_t)g_roofState;
  pkt.val2    = g_limOpen.stable ? 1 : 0;
  pkt.val3    = g_limClose.stable ? 1 : 0;
  pkt.seq     = ++g_espNowTxSeq;
  pkt.arg1    = (int16_t)(WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0);
  pkt.arg2    = (int16_t)(g_backoffRunning ? 1 : 0);
  esp_now_send(KV_BCAST_MAC, (const uint8_t *)&pkt, sizeof(pkt));
}

// Gui trang thai phun suong ve Hub (val1 = dang BAT, val2 = pressing luon 0)
void sendMistStateEspNow() {
  if (!g_espNowReady) return;
  KvEspNowPacket pkt{};
  pkt.magic   = KV_ESPNOW_MAGIC;
  pkt.msgType = MSG_MIST_STATE;
  pkt.cmd     = g_mistOn ? 1 : 0;
  pkt.val1    = g_mistOn ? 1 : 0;
  pkt.val2    = 0;
  pkt.val3    = (uint8_t)WiFi.channel();
  pkt.seq     = ++g_espNowTxSeq;
  pkt.arg1    = (int16_t)(WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0);
  pkt.arg2    = 0;
  esp_now_send(KV_BCAST_MAC, (const uint8_t *)&pkt, sizeof(pkt));
}

// Gui trang thai 2 bom ve Hub: val1 = bom nuoc, val2 = bom phan
void sendPumpStateEspNow() {
  if (!g_espNowReady) return;
  KvEspNowPacket pkt{};
  pkt.magic   = KV_ESPNOW_MAGIC;
  pkt.msgType = MSG_PUMP_STATE;
  pkt.cmd     = 0;
  pkt.val1    = g_waterPumpOn ? 1 : 0;
  pkt.val2    = g_fertPumpOn ? 1 : 0;
  pkt.val3    = (uint8_t)WiFi.channel();
  pkt.seq     = ++g_espNowTxSeq;
  pkt.arg1    = (int16_t)(WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0);
  pkt.arg2    = 0;
  esp_now_send(KV_BCAST_MAC, (const uint8_t *)&pkt, sizeof(pkt));
}

// ---------------------------- DIEU KHIEN PHUN SUONG & BOM --------------------
void applyMistOutput() {
  digitalWrite(PIN_MIST, g_mistOn ? OUT_ON_LEVEL : OUT_OFF_LEVEL);
}

void setMistOutput(bool on, const char *source) {
  if (g_mistOn != on) {
    g_mistOn = on;
    applyMistOutput();
    Serial.printf("[PHUN SUONG] %s (%s) | GPIO%u=%s\n",
                  g_mistOn ? "BAT" : "TAT", source, PIN_MIST,
                  (digitalRead(PIN_MIST) == HIGH) ? "HIGH" : "LOW");
  }
  sendMistStateEspNow();
}

void setWaterPump(bool on, const char *source) {
  if (g_waterPumpOn != on) {
    g_waterPumpOn = on;
    digitalWrite(PIN_WATER_PUMP, g_waterPumpOn ? OUT_ON_LEVEL : OUT_OFF_LEVEL);
    Serial.printf("[BOM NUOC] %s (%s) | GPIO%u=%s\n",
                  g_waterPumpOn ? "BAT" : "TAT", source, PIN_WATER_PUMP,
                  (digitalRead(PIN_WATER_PUMP) == HIGH) ? "HIGH" : "LOW");
  }
  sendPumpStateEspNow();
}

void setFertPump(bool on, const char *source) {
  if (g_fertPumpOn != on) {
    g_fertPumpOn = on;
    digitalWrite(PIN_FERT_PUMP, g_fertPumpOn ? OUT_ON_LEVEL : OUT_OFF_LEVEL);
    Serial.printf("[BOM PHAN] %s (%s) | GPIO%u=%s\n",
                  g_fertPumpOn ? "BAT" : "TAT", source, PIN_FERT_PUMP,
                  (digitalRead(PIN_FERT_PUMP) == HIGH) ? "HIGH" : "LOW");
  }
  sendPumpStateEspNow();
}

#if ESP_IDF_VERSION_MAJOR >= 5
void onEspNowRecv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  (void)info;
#else
void onEspNowRecv(const uint8_t *mac, const uint8_t *data, int len) {
  (void)mac;
#endif
  if (len != (int)sizeof(KvEspNowPacket)) return;
  KvEspNowPacket pkt;
  memcpy(&pkt, data, sizeof(pkt));
  if (pkt.magic != KV_ESPNOW_MAGIC) return;
  if (pkt.msgType != MSG_HUB_CMD_ROOF && pkt.msgType != MSG_HUB_CMD_MIST &&
      pkt.msgType != MSG_HUB_CMD_PUMP) return;
  memcpy((void *)&g_hubPkt, &pkt, sizeof(pkt));
  g_hasHubPkt = true;
}

bool initEspNowRoof() {
  if (g_espNowReady) {
    esp_now_deinit();
    g_espNowReady = false;
  }
  if (esp_now_init() != ESP_OK) {
    Serial.println("[ESP-NOW] Khoi tao that bai!");
    return false;
  }
  esp_now_register_recv_cb(onEspNowRecv);
  esp_now_peer_info_t peer{};
  memcpy(peer.peer_addr, KV_BCAST_MAC, 6);
  peer.channel = 0; // theo kenh Wi-Fi STA hien tai
  peer.encrypt = false;
  esp_now_add_peer(&peer);
  g_espNowReady = true;
  Serial.printf("[ESP-NOW] Mai che + phun suong san sang | Kenh: %d | MAC: %s\n",
                WiFi.channel(), WiFi.macAddress().c_str());
  return true;
}

void processHubEspNow() {
  if (!g_hasHubPkt) return;
  KvEspNowPacket pkt;
  noInterrupts();
  memcpy(&pkt, (const void *)&g_hubPkt, sizeof(pkt));
  g_hasHubPkt = false;
  interrupts();

  g_lastHubRxMs = millis();
  bool isMist = (pkt.msgType == MSG_HUB_CMD_MIST);
  bool isPump = (pkt.msgType == MSG_HUB_CMD_PUMP);
  uint8_t pingCode = isMist ? (uint8_t)MIST_CMD_PING : (isPump ? (uint8_t)PUMP_CMD_PING : (uint8_t)ROOF_CMD_PING);
  if (pkt.cmd != pingCode && pkt.seq != 0 && pkt.seq == g_lastHubSeq) {
    if (isMist) sendMistStateEspNow();
    else if (isPump) sendPumpStateEspNow();
    else sendRoofStateEspNow();
    return;
  }
  if (pkt.seq != 0) g_lastHubSeq = pkt.seq;

  if (isPump) {
    switch (pkt.cmd) {
      case PUMP_CMD_ALL_OFF:
        Serial.println("[ESP-NOW] Hub -> TAT TAT CA BOM");
        setWaterPump(false, "ESP-NOW Hub ALL OFF");
        setFertPump(false, "ESP-NOW Hub ALL OFF");
        break;
      case PUMP_CMD_WATER_ON:
        setWaterPump(true, "ESP-NOW Hub WATER ON");
        break;
      case PUMP_CMD_WATER_OFF:
        setWaterPump(false, "ESP-NOW Hub WATER OFF");
        break;
      case PUMP_CMD_WATER_TOGGLE:
        setWaterPump(!g_waterPumpOn, "ESP-NOW Hub WATER TOGGLE");
        break;
      case PUMP_CMD_FERT_ON:
        setFertPump(true, "ESP-NOW Hub FERT ON");
        break;
      case PUMP_CMD_FERT_OFF:
        setFertPump(false, "ESP-NOW Hub FERT OFF");
        break;
      case PUMP_CMD_FERT_TOGGLE:
        setFertPump(!g_fertPumpOn, "ESP-NOW Hub FERT TOGGLE");
        break;
      case PUMP_CMD_PING:
      default:
        break;
    }
    sendPumpStateEspNow();
    return;
  }

  if (isMist) {
    switch (pkt.cmd) {
      case MIST_CMD_OFF:
        Serial.println("[ESP-NOW] Hub -> TAT phun suong");
        setMistOutput(false, "ESP-NOW Hub OFF");
        break;
      case MIST_CMD_ON:
        Serial.println("[ESP-NOW] Hub -> BAT phun suong");
        setMistOutput(true, "ESP-NOW Hub ON");
        break;
      case MIST_CMD_TOGGLE:
        Serial.println("[ESP-NOW] Hub -> DAO trang thai phun suong (TOGGLE)");
        setMistOutput(!g_mistOn, "ESP-NOW Hub TOGGLE");
        break;
      case MIST_CMD_SYNC_OFF:
        Serial.println("[ESP-NOW] Hub -> SYNC OFF phun suong");
        setMistOutput(false, "ESP-NOW Hub SYNC OFF");
        break;
      case MIST_CMD_SYNC_ON:
        Serial.println("[ESP-NOW] Hub -> SYNC ON phun suong");
        setMistOutput(true, "ESP-NOW Hub SYNC ON");
        break;
      case MIST_CMD_PING:
      default:
        break;
    }
    sendMistStateEspNow();
    return;
  }

  // Dong bo mode hien thi theo Hub
  if (pkt.val1 == 0) g_mode = MODE_AUTO;
  else if (pkt.val1 == 1) g_mode = MODE_MANUAL;

  switch (pkt.cmd) {
    case ROOF_CMD_OPEN:
      Serial.println("[ESP-NOW] Hub -> MO mai che");
      startOpenRoof();
      break;
    case ROOF_CMD_CLOSE:
      Serial.println("[ESP-NOW] Hub -> DONG mai che");
      startCloseRoof();
      break;
    case ROOF_CMD_STOP:
      Serial.println("[ESP-NOW] Hub -> DUNG mai che");
      stopRoof(ROOF_STOPPED);
      break;
    case ROOF_CMD_PING:
    default:
      break;
  }
  sendRoofStateEspNow();
}

void publishRoofState() { sendRoofStateEspNow(); }

void handleRoot() {
  String html =
    "<!DOCTYPE html><html lang='vi'><head><meta charset='UTF-8'>"
    "<meta name='viewport' content='width=device-width,initial-scale=1'>"
    "<title>Điều Khiển Mái Che</title><style>"
    "body{font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;margin:0;padding:20px;}"
    ".box{max-width:460px;margin:auto;background:#1e293b;padding:20px;border-radius:16px;border:1px solid #334155;}"
    "h2{margin:0 0 14px;font-size:1.25rem;text-align:center;}"
    ".row{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #334155;font-size:.95rem;}"
    ".btns{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:16px;}"
    "button,input{width:100%;padding:12px;border-radius:10px;border:none;font-size:.95rem;font-weight:600;cursor:pointer;}"
    ".auto{background:#0284c7;color:#fff;}.manual{background:#d97706;color:#fff;}"
    ".open{background:#16a34a;color:#fff;}.close{background:#dc2626;color:#fff;}"
    ".stop{background:#475569;color:#fff;grid-column:span 2;}"
    "input{background:#0f172a;color:#fff;border:1px solid #334155;margin-top:8px;box-sizing:border-box;font-weight:400;}"
    "</style></head><body><div class='box'>"
    "<h2>Điều Khiển Mái Che ESP32</h2>"
    "<div class='row'><span>Chế độ:</span><b id='mode'>--</b></div>"
    "<div class='row'><span>Trạng thái mái:</span><b id='state'>--</b></div>"
    "<div class='row'><span>Cảm biến mưa:</span><b id='rain'>--</b></div>"
    "<div class='row'><span>Hành trình ĐÓNG (D32):</span><b id='limClose'>--</b></div>"
    "<div class='row'><span>Hành trình MỞ (D33):</span><b id='limOpen'>--</b></div>"
    "<h2 style='margin-top:20px'>Phun Sương &amp; Bơm</h2>"
    "<div class='row'><span>Phun sương (GPIO18):</span><b id='mist'>--</b></div>"
    "<div class='row'><span>Bơm nước (GPIO19):</span><b id='water'>--</b></div>"
    "<div class='row'><span>Bơm phân (GPIO23):</span><b id='fert'>--</b></div>"
    "<div class='btns'>"
    "<button class='open' onclick=\"cmd('miston')\">BẬT phun sương</button>"
    "<button class='close' onclick=\"cmd('mistoff')\">TẮT phun sương</button>"
    "<button class='open' onclick=\"cmd('wateron')\">BẬT bơm nước</button>"
    "<button class='close' onclick=\"cmd('wateroff')\">TẮT bơm nước</button>"
    "<button class='open' onclick=\"cmd('ferton')\">BẬT bơm phân</button>"
    "<button class='close' onclick=\"cmd('fertoff')\">TẮT bơm phân</button>"
    "</div>"
    "<h2 style='margin-top:20px'>Kết Nối</h2>"
    "<div class='row'><span>WiFi IP:</span><b id='wifi'>--</b></div>"
    "<div class='btns'>"
    "<button class='auto' onclick=\"cmd('auto')\">Chế độ TỰ ĐỘNG</button>"
    "<button class='manual' onclick=\"cmd('manual')\">Chế độ THỦ CÔNG</button>"
    "<button class='open' onclick=\"cmd('open')\">MỞ MÁI CHE</button>"
    "<button class='close' onclick=\"cmd('close')\">ĐÓNG MÁI CHE</button>"
    "<button class='stop' onclick=\"cmd('stop')\">DỪNG KHẨN CẤP</button>"
    "</div>"
    "<form action='/wifi' method='POST' style='margin-top:18px'>"
    "<input name='s' placeholder='WiFi SSID' value='" + wifiSsid + "'>"
    "<input name='p' type='password' placeholder='Mật khẩu WiFi'>"
    "<button style='margin-top:10px;background:#334155;color:#fff' type='submit'>Lưu WiFi & Kết nối lại</button>"
    "</form></div>"
    "<script>"
    "function $(id){return document.getElementById(id);}"
    "function cmd(c){fetch('/cmd?c='+c).then(function(){refresh();});}"
    "function refresh(){fetch('/status',{cache:'no-store'}).then(function(r){return r.json();}).then(function(s){"
    "$('mode').textContent=(s.mode==='AUTO'?'TỰ ĐỘNG (theo mưa)':'THỦ CÔNG');"
    "$('state').textContent=s.stateText;"
    "$('rain').textContent=(s.rain===null?'Chờ tín hiệu...':(s.rain?'CÓ MƯA':'KHÔNG MƯA'));"
    "$('limClose').textContent=(s.limitClose?'ĐÃ CHẠM':'CHƯA CHẠM');"
    "$('limOpen').textContent=(s.limitOpen?'ĐÃ CHẠM':'CHƯA CHẠM');"
    "$('mist').textContent=(s.mistOn?'ĐANG BẬT':'ĐANG TẮT');"
    "$('water').textContent=(s.waterPumpOn?'ĐANG BẬT':'ĐANG TẮT');"
    "$('fert').textContent=(s.fertPumpOn?'ĐANG BẬT':'ĐANG TẮT');"
    "$('wifi').textContent=(s.wifi||('Chưa kết nối - AP: '+s.ap));"
    "}).catch(function(){});}"
    "setInterval(refresh,2000);refresh();"
    "</script></body></html>";
  server.send(200, "text/html; charset=utf-8", html);
}

void handleStatus() {
  String json = "{";
  json += "\"mode\":\"" + String(g_mode == MODE_AUTO ? "AUTO" : "MANUAL") + "\",";
  json += "\"state\":\"" + roofStateCode() + "\",";
  json += "\"stateText\":\"" + roofStateText() + "\",";
  json += "\"rain\":";
  json += g_hasRainSignal ? (g_lastRainSignal ? "true" : "false") : "null";
  json += ",\"limitOpen\":";
  json += g_limOpen.stable ? "true" : "false";
  json += ",\"limitClose\":";
  json += g_limClose.stable ? "true" : "false";
  json += ",\"mistOn\":";
  json += g_mistOn ? "true" : "false";
  json += ",\"waterPumpOn\":";
  json += g_waterPumpOn ? "true" : "false";
  json += ",\"fertPumpOn\":";
  json += g_fertPumpOn ? "true" : "false";
  json += ",\"wifi\":\"" +
          (WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : "") + "\",";
  json += "\"uptime\":" + String(millis() / 1000UL) + ",";
  json += "\"resetReason\":" + String((int)esp_reset_reason()) + ",";
  json += "\"freeHeap\":" + String((unsigned long)ESP.getFreeHeap()) + ",";
  json += "\"ap\":\"" + WiFi.softAPIP().toString() + "\"";
  json += "}";
  server.send(200, "application/json; charset=utf-8", json);
}

void handleCmd() {
  String c = server.arg("c");
  if (c == "auto") {
    g_mode = MODE_AUTO;
    g_stopLatch = false;
    g_lastSheetCmd = "";
    prefs.putUChar("mode", (uint8_t)g_mode);
    if (g_hasRainSignal) applyAutoRain(g_lastRainSignal, "LOCAL_WEB");
  } else if (c == "manual") {
    g_mode = MODE_MANUAL;
    prefs.putUChar("mode", (uint8_t)g_mode);
  } else if (c == "open") {
    g_mode = MODE_MANUAL;
    g_stopLatch = false;
    prefs.putUChar("mode", (uint8_t)g_mode);
    startOpenRoof();
  } else if (c == "close") {
    g_mode = MODE_MANUAL;
    g_stopLatch = false;
    prefs.putUChar("mode", (uint8_t)g_mode);
    startCloseRoof();
  } else if (c == "stop") {
    g_mode = MODE_MANUAL;
    g_stopLatch = true;
    prefs.putUChar("mode", (uint8_t)g_mode);
    stopRoof(ROOF_STOPPED);
  } else if (c == "miston") {
    setMistOutput(true, "Web noi bo");
  } else if (c == "mistoff") {
    setMistOutput(false, "Web noi bo");
  } else if (c == "misttoggle") {
    setMistOutput(!g_mistOn, "Web noi bo");
  } else if (c == "wateron") {
    setWaterPump(true, "Web noi bo");
  } else if (c == "wateroff") {
    setWaterPump(false, "Web noi bo");
  } else if (c == "watertoggle") {
    setWaterPump(!g_waterPumpOn, "Web noi bo");
  } else if (c == "ferton") {
    setFertPump(true, "Web noi bo");
  } else if (c == "fertoff") {
    setFertPump(false, "Web noi bo");
  } else if (c == "ferttoggle") {
    setFertPump(!g_fertPumpOn, "Web noi bo");
  }
  server.send(200, "text/plain; charset=utf-8", "OK");
}

void handleSaveWifi() {
  String s = server.arg("s");
  String p = server.arg("p");
  if (s.length() > 0) {
    wifiSsid = s;
    wifiPass = p;
    prefs.putString("ssid", wifiSsid);
    prefs.putString("pass", wifiPass);
    WiFi.disconnect(false, false);
    WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  }
  server.sendHeader("Location", "/");
  server.send(302, "text/plain", "Saved");
}

// ---------------------------- NUT NHAN & SERIAL -------------------------------
void handleButton() {
  bool pressed = (digitalRead(PIN_BTN) == LOW);
  uint32_t now = millis();
  if (pressed && !g_btnDown) {
    g_btnDown = true;
    g_btnLongDone = false;
    g_btnDownMs = now;
  } else if (pressed && g_btnDown && !g_btnLongDone && (now - g_btnDownMs) >= 2500) {
    g_btnLongDone = true;
    g_mode = (g_mode == MODE_AUTO) ? MODE_MANUAL : MODE_AUTO;
    g_stopLatch = false;
    g_lastSheetCmd = "";
    prefs.putUChar("mode", (uint8_t)g_mode);
    Serial.printf("[BTN] Chuyen che do -> %s\n",
                  g_mode == MODE_AUTO ? "TU DONG" : "THU CONG");
    if (g_mode == MODE_AUTO && g_hasRainSignal) applyAutoRain(g_lastRainSignal, "BTN");
  } else if (!pressed && g_btnDown) {
    if (!g_btnLongDone && (now - g_btnDownMs) > 40) {
      g_mode = MODE_MANUAL;
      g_stopLatch = false;
      prefs.putUChar("mode", (uint8_t)g_mode);
      if (g_roofState == ROOF_CLOSED || g_roofState == ROOF_CLOSING) {
        startOpenRoof();
      } else {
        startCloseRoof();
      }
    }
    g_btnDown = false;
  }
}

void handleSerial() {
  if (!Serial.available()) return;
  String cmd = Serial.readStringUntil('\n');
  cmd.trim();
  cmd.toUpperCase();
  if (cmd == "AUTO") {
    g_mode = MODE_AUTO;
    g_stopLatch = false;
    g_lastSheetCmd = "";
    prefs.putUChar("mode", (uint8_t)g_mode);
    Serial.println("[SERIAL] Che do: TU DONG");
    if (g_hasRainSignal) applyAutoRain(g_lastRainSignal, "SERIAL");
  } else if (cmd == "MANUAL") {
    g_mode = MODE_MANUAL;
    prefs.putUChar("mode", (uint8_t)g_mode);
    Serial.println("[SERIAL] Che do: THU CONG");
  } else if (cmd == "OPEN") {
    g_mode = MODE_MANUAL;
    g_stopLatch = false;
    startOpenRoof();
  } else if (cmd == "CLOSE") {
    g_mode = MODE_MANUAL;
    g_stopLatch = false;
    startCloseRoof();
  } else if (cmd == "STOP") {
    g_mode = MODE_MANUAL;
    g_stopLatch = true;
    stopRoof(ROOF_STOPPED);
  } else if (cmd == "MIST ON") {
    setMistOutput(true, "Serial");
    Serial.println("[SERIAL] Phun suong: BAT");
  } else if (cmd == "MIST OFF") {
    setMistOutput(false, "Serial");
    Serial.println("[SERIAL] Phun suong: TAT");
  } else if (cmd == "MIST TOGGLE") {
    setMistOutput(!g_mistOn, "Serial");
  } else if (cmd == "WATER ON") {
    setWaterPump(true, "Serial");
    Serial.println("[SERIAL] Bom nuoc: BAT");
  } else if (cmd == "WATER OFF") {
    setWaterPump(false, "Serial");
    Serial.println("[SERIAL] Bom nuoc: TAT");
  } else if (cmd == "WATER TOGGLE") {
    setWaterPump(!g_waterPumpOn, "Serial");
  } else if (cmd == "FERT ON") {
    setFertPump(true, "Serial");
    Serial.println("[SERIAL] Bom phan: BAT");
  } else if (cmd == "FERT OFF") {
    setFertPump(false, "Serial");
    Serial.println("[SERIAL] Bom phan: TAT");
  } else if (cmd == "FERT TOGGLE") {
    setFertPump(!g_fertPumpOn, "Serial");
  } else if (cmd == "STATUS") {
    Serial.printf("[STATUS] Mist(GPIO%u)=%s | WaterPump(GPIO%u)=%s | FertPump(GPIO%u)=%s | Ch=%u | HubRxAgo=%lums\n",
                  PIN_MIST, g_mistOn ? "ON" : "OFF",
                  PIN_WATER_PUMP, g_waterPumpOn ? "ON" : "OFF",
                  PIN_FERT_PUMP, g_fertPumpOn ? "ON" : "OFF",
                  WiFi.channel(),
                  g_lastHubRxMs ? (millis() - g_lastHubRxMs) : 0UL);
  }
}

// ---------------------------- SETUP & LOOP -----------------------------------
void setup() {
  Serial.begin(115200);
  delay(200);

  pinMode(PIN_EN, OUTPUT);
  pinMode(PIN_STEP, OUTPUT);
  pinMode(PIN_DIR, OUTPUT);
  pinMode(PIN_LIMIT_OPEN, INPUT_PULLUP);
  pinMode(PIN_LIMIT_CLOSE, INPUT_PULLUP);
  pinMode(PIN_BTN, INPUT_PULLUP);

  digitalWrite(PIN_STEP, LOW);
  setDirection(true);
  driverEnable(false);

  // Khoi tao 3 ngo ra phun suong / bom nuoc / bom bon phan: mac dinh TAT
  digitalWrite(PIN_MIST, OUT_OFF_LEVEL);
  pinMode(PIN_MIST, OUTPUT);
  digitalWrite(PIN_MIST, OUT_OFF_LEVEL);
  digitalWrite(PIN_WATER_PUMP, OUT_OFF_LEVEL);
  pinMode(PIN_WATER_PUMP, OUTPUT);
  digitalWrite(PIN_WATER_PUMP, OUT_OFF_LEVEL);
  digitalWrite(PIN_FERT_PUMP, OUT_OFF_LEVEL);
  pinMode(PIN_FERT_PUMP, OUTPUT);
  digitalWrite(PIN_FERT_PUMP, OUT_OFF_LEVEL);
  g_mistOn = false;
  g_waterPumpOn = false;
  g_fertPumpOn = false;

  // Timer phan cung sinh xung STEP -> dong co chay muot, khong giat do WiFi.
  g_stepTimer = timerBegin(STEP_ISR_HZ);
  timerAttachInterrupt(g_stepTimer, &onStepTimer);
  timerAlarm(g_stepTimer, STEP_ISR_PERIOD_US, true, 0);
  timerStop(g_stepTimer);

  // [HUB GD1] Dieu khien qua ESP-NOW tu ESP32 Chinh (Bo_Dieu_Khien_Chinh)

  g_limOpen.raw  = g_limOpen.stable  = (digitalRead(PIN_LIMIT_OPEN)  == LIMIT_ACTIVE_LEVEL);
  g_limClose.raw = g_limClose.stable = (digitalRead(PIN_LIMIT_CLOSE) == LIMIT_ACTIVE_LEVEL);
  uint32_t nowMs = millis();
  g_limOpen.sinceMs = nowMs;
  g_limClose.sinceMs = nowMs;

  prefs.begin("maiche", false);
  wifiSsid = prefs.getString("ssid", DEFAULT_WIFI_SSID);
  wifiPass = prefs.getString("pass", DEFAULT_WIFI_PASS);
  g_mode   = (ControlMode)prefs.getUChar("mode", (uint8_t)MODE_AUTO);

  if (g_limClose.stable && !g_limOpen.stable)      g_roofState = ROOF_CLOSED;
  else if (g_limOpen.stable && !g_limClose.stable) g_roofState = ROOF_OPEN;
  else                                             g_roofState = ROOF_STOPPED;

  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP("MaiChe_Setup", "12345678");
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());

  initEspNowRoof();
  udp.begin(UDP_PORT_MAI_CHE);
  server.on("/", handleRoot);
  server.on("/cmd", handleCmd);
  server.on("/status", handleStatus);
  server.on("/wifi", HTTP_POST, handleSaveWifi);
  server.begin();

  Serial.println("\n=== ESP32 MAI CHE + PHUN SUONG + BOM (A4988 + NEMA14) ===");
  Serial.printf("EN=GPIO%u | STEP=GPIO%u | DIR=GPIO%u\n", PIN_EN, PIN_STEP, PIN_DIR);
  Serial.printf("D33 MO=GPIO%u | D32 DONG=GPIO%u | NUT=GPIO%u\n",
                PIN_LIMIT_OPEN, PIN_LIMIT_CLOSE, PIN_BTN);
  Serial.printf("Phun suong=GPIO%u | Bom nuoc=GPIO%u | Bom phan=GPIO%u (%s)\n",
                PIN_MIST, PIN_WATER_PUMP, PIN_FERT_PUMP,
                OUT_ACTIVE_HIGH ? "ACTIVE HIGH" : "ACTIVE LOW");
  Serial.println("DIR HIGH=MO (D33) | DIR LOW=DONG (D32)");
  Serial.printf("Che do: %s\n", g_mode == MODE_AUTO ? "TU DONG" : "THU CONG");
  Serial.println("Lenh Serial: AUTO | MANUAL | OPEN | CLOSE | STOP | MIST ON/OFF | WATER ON/OFF | FERT ON/OFF | STATUS");
  Serial.printf("AP Setup: MaiChe_Setup (http://%s/)\n",
                WiFi.softAPIP().toString().c_str());
  Serial.print("Dang ket noi WiFi: ");
  Serial.println(wifiSsid);
}

void loop() {
  server.handleClient();
  updateStepper();
  processHubEspNow();
  if (millis() - g_lastEspHbMs >= 1500UL) { g_lastEspHbMs = millis(); sendRoofStateEspNow(); sendMistStateEspNow(); sendPumpStateEspNow(); }
  handleButton();
  handleSerial();

  if (WiFi.status() == WL_CONNECTED) {
    if (!g_apActive) {
      g_apActive = true;
      Serial.printf("[WiFi] Da ket noi! IP: http://%s/ | Kenh: %d\n",
                    WiFi.localIP().toString().c_str(), WiFi.channel());
      initEspNowRoof();
      sendRoofStateEspNow();
      sendMistStateEspNow();
      sendPumpStateEspNow();
    }
    // Du phong UDP 4210 neu qua 15s chua nhan goi ESP-NOW tu Hub
    if (g_lastHubRxMs == 0 || (millis() - g_lastHubRxMs > 15000UL)) {
      checkUdpSignal();
    }
  } else {
    g_apActive = false;
    if (millis() - g_lastWifiTryMs >= WIFI_RECONNECT_MS) {
      g_lastWifiTryMs = millis();
      WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
    }
  }
}
