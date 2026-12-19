/* ============================================================================
 * Den_Chieu_Sang.ino — NODE DEN CHIEU SANG ESP-NOW (ESP32-C3 / ESP32-S3)
 * [GIAI DOAN 1 - NHAN LENH TRUC TIEP TU ESP32 CHINH (Bo_Dieu_Khien_Chinh)]
 * ----------------------------------------------------------------------------
 * Phan cung:
 *   - Board  : ESP32-C3 (mac dinh) / ESP32-S3 — WiFi 2.4GHz
 *   - GPIO3  : -> IN module relay dieu khien den chieu sang
 *       + ACTIVE HIGH: GPIO3 = HIGH -> relay dong -> DEN BAT
 *                      GPIO3 = LOW  -> relay nha -> DEN TAT
 *       (Doi RELAY_ACTIVE_LOW = true neu module relay kich muc THAP)
 *   - LUC BOOT: giu GPIO3 = LOW (den TAT) truoc khi cau hinh OUTPUT
 *
 * Lien ket voi ESP32 Chinh:
 *   - ESP-NOW 2 chieu (do tre ~2-5ms, khong can nhap tay MAC):
 *       + Nhan goi MSG_HUB_CMD_LIGHT (OFF / ON / TOGGLE / PING)
 *       + Gui phan hoi MSG_LIGHT_STATE (mode, on, relay, channel, rssi) ve Hub
 *   - Dong bo kenh Wi-Fi: ket noi cung router Wi-Fi voi ESP32 Chinh
 *   - Web noi bo http://<IP_ESP32>/ de bao tri (BAT/TAT/TOGGLE, DOI WIFI)
 *   - Serial 115200: ON | OFF | TOGGLE | AUTO | MANUAL | STATUS
 *
 * Tự động (AUTO) chay tren ESP32 Chinh theo cam bien anh sang + ket qua AI
 * (NhanDien_Cay); node nay chi thuc thi lenh ON/OFF va bao trang thai.
 * ============================================================================ */

#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>
#include <esp_now.h>
#include <esp_idf_version.h>
#if __has_include("secrets.h")
#include "secrets.h"
#else
#include "secrets.example.h"
#endif

// ---------------------------- CHAN PHAN HARDWARE -----------------------------
constexpr uint8_t PIN_RELAY        = 3;
constexpr bool    RELAY_ACTIVE_LOW = false;  // false: IN=HIGH -> relay dong (kich muc CAO)
constexpr uint8_t RELAY_ON_LEVEL   = RELAY_ACTIVE_LOW ? LOW : HIGH;
constexpr uint8_t RELAY_OFF_LEVEL  = RELAY_ACTIVE_LOW ? HIGH : LOW;

// ---------------------------- CAU HINH WI-FI ---------------------------------
const char *DEFAULT_WIFI_SSID = KV_WIFI_SSID;
const char *DEFAULT_WIFI_PASS = KV_WIFI_PASS;
constexpr uint32_t WIFI_RECONNECT_MS = 15000UL;
constexpr uint32_t HEARTBEAT_MS      = 1500UL;
constexpr uint32_t HUB_TIMEOUT_MS    = 10000UL;

// ---------------------------- GIAO THUC ESP-NOW CHUNG -----------------------
constexpr uint32_t KV_ESPNOW_MAGIC = 0x4B563031UL; // "KV01"
enum KvMsgType : uint8_t {
  MSG_HUB_CMD_MIST  = 1,
  MSG_MIST_STATE    = 2,
  MSG_HUB_CMD_ROOF  = 3,
  MSG_ROOF_STATE    = 4,
  MSG_HUB_CMD_LIGHT = 5,
  MSG_LIGHT_STATE   = 6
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

static const uint8_t KV_BCAST_MAC[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};

Preferences prefs;
WebServer   server(80);

String wifiSsid, wifiPass;

// ---------------------------- TRANG THAI -------------------------------------
uint8_t  g_mode       = 0;       // 0 = AUTO, 1 = MANUAL (chi de bao/dong bo)
bool     g_lightOn    = false;   // trang thai relay thuc te
bool     g_espNowReady = false;
uint32_t g_txSeq       = 0;
uint32_t g_lastHubSeq  = 0;
uint32_t g_lastHubRxMs = 0;
uint32_t g_lastHbMs    = 0;
uint32_t g_lastWifiTryMs = 0;
bool     g_wifiWasConnected = false;

volatile bool    g_hasHubPkt = false;
KvEspNowPacket   g_hubPkt;

void sendLightStateEspNow();

// ---------------------------- DIEU KHIEN RELAY ------------------------------
void applyRelay() {
  digitalWrite(PIN_RELAY, g_lightOn ? RELAY_ON_LEVEL : RELAY_OFF_LEVEL);
}

void setLight(bool on, const char *source) {
  if (g_lightOn != on) {
    g_lightOn = on;
    applyRelay();
    Serial.printf("[DEN] %s (%s) | GPIO%u=%s\n",
                  g_lightOn ? "BAT DEN" : "TAT DEN", source,
                  PIN_RELAY, (digitalRead(PIN_RELAY) == HIGH) ? "HIGH" : "LOW");
  }
  sendLightStateEspNow();
}

// ---------------------------- ESP-NOW ---------------------------------------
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
  if (pkt.magic != KV_ESPNOW_MAGIC || pkt.msgType != MSG_HUB_CMD_LIGHT) return;
  memcpy((void *)&g_hubPkt, &pkt, sizeof(pkt));
  g_hasHubPkt = true;
}

void sendLightStateEspNow() {
  if (!g_espNowReady) return;
  KvEspNowPacket pkt{};
  pkt.magic   = KV_ESPNOW_MAGIC;
  pkt.msgType = MSG_LIGHT_STATE;
  pkt.cmd     = g_mode;
  pkt.val1    = g_lightOn ? 1 : 0;
  pkt.val2    = (digitalRead(PIN_RELAY) == RELAY_ON_LEVEL) ? 1 : 0;
  pkt.val3    = (uint8_t)WiFi.channel();
  pkt.seq     = ++g_txSeq;
  pkt.arg1    = (int16_t)(WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0);
  pkt.arg2    = 0;
  esp_now_send(KV_BCAST_MAC, (const uint8_t *)&pkt, sizeof(pkt));
}

bool initEspNowLight() {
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
  peer.channel = 0; // tu dong theo kenh Wi-Fi STA hien tai
  peer.encrypt = false;
  esp_now_add_peer(&peer);
  g_espNowReady = true;
  Serial.printf("[ESP-NOW] Den chieu sang san sang | Kenh: %d | MAC: %s\n",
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

  // Bo qua goi tin lap seq (tru PING)
  if (pkt.cmd != LIGHT_CMD_PING && pkt.seq != 0 && pkt.seq == g_lastHubSeq) {
    sendLightStateEspNow();
    return;
  }
  if (pkt.seq != 0) g_lastHubSeq = pkt.seq;

  // Dong bo mode hien thi theo Hub (val1: 0=AUTO, 1=MANUAL)
  if (pkt.val1 == 0) g_mode = 0;
  else if (pkt.val1 == 1) g_mode = 1;

  switch (pkt.cmd) {
    case LIGHT_CMD_OFF:
      Serial.println("[ESP-NOW] Hub -> TAT DEN");
      setLight(false, "ESP-NOW Hub OFF");
      break;
    case LIGHT_CMD_ON:
      Serial.println("[ESP-NOW] Hub -> BAT DEN");
      setLight(true, "ESP-NOW Hub ON");
      break;
    case LIGHT_CMD_TOGGLE:
      Serial.println("[ESP-NOW] Hub -> DAO TRANG THAI DEN (TOGGLE)");
      setLight(!g_lightOn, "ESP-NOW Hub TOGGLE");
      break;
    case LIGHT_CMD_PING:
    default:
      sendLightStateEspNow();
      break;
  }
}

// ---------------------------- WI-FI -----------------------------------------
void manageWiFi() {
  bool connected = (WiFi.status() == WL_CONNECTED);
  if (connected && !g_wifiWasConnected) {
    g_wifiWasConnected = true;
    Serial.printf("[WIFI] Da ket noi: %s | IP: %s | Kenh: %d\n",
                  wifiSsid.c_str(), WiFi.localIP().toString().c_str(), WiFi.channel());
    initEspNowLight();
    sendLightStateEspNow();
  } else if (!connected) {
    if (g_wifiWasConnected) {
      g_wifiWasConnected = false;
      Serial.println("[WIFI] Mat ket noi router -> ESP-NOW van duy tri & cho Hub");
    }
    if (millis() - g_lastWifiTryMs >= WIFI_RECONNECT_MS) {
      g_lastWifiTryMs = millis();
      Serial.printf("[WIFI] Thu ket noi lai \"%s\"...\n", wifiSsid.c_str());
      WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
    }
  }
}

// ---------------------------- WEB NOI BO (BAO TRI) ---------------------------
void handleRoot() {
  bool hubOnline = (g_lastHubRxMs > 0) && (millis() - g_lastHubRxMs < HUB_TIMEOUT_MS);
  String h = "<!DOCTYPE html><html lang='vi'><head><meta charset='utf-8'>"
             "<meta name='viewport' content='width=device-width,initial-scale=1'>"
             "<title>Node Den Chieu Sang ESP-NOW</title><style>"
             "body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;padding:18px;max-width:440px;margin:auto}"
             ".card{background:#1e293b;border-radius:14px;padding:16px;margin-bottom:14px}"
             "button{padding:10px 14px;border:0;border-radius:10px;font-weight:700;margin:4px;cursor:pointer}"
             ".on{background:#fbbf24;color:#451a03}.off{background:#ef4444;color:#fff}.alt{background:#38bdf8;color:#082f49}"
             "input{width:100%;padding:10px;border-radius:10px;border:1px solid #334155;background:#0f172a;color:#fff;margin:4px 0;box-sizing:border-box}"
             "</style></head><body><h2>&#128161; Node Den Chieu Sang (ESP-NOW)</h2><div class='card'>";
  h += "Den: <b>" + String(g_lightOn ? "DANG BAT" : "DA TAT") + "</b><br>";
  h += "Che do: <b>" + String(g_mode == 0 ? "TU DONG (theo Hub)" : "THU CONG") + "</b><br>";
  h += "Ket noi ESP32 Chinh: <b>" + String(hubOnline ? "&#128994; ONLINE (ESP-NOW)" : "&#128993; Dang cho Hub") + "</b><br>";
  h += "Relay GPIO3 (kich muc " + String(RELAY_ACTIVE_LOW ? "THAP" : "CAO") + "): <b>" +
       String(digitalRead(PIN_RELAY) == RELAY_ON_LEVEL ? "BAT" : "TAT") + " (GPIO3=" +
       String(digitalRead(PIN_RELAY) == HIGH ? "HIGH" : "LOW") + ")</b><br>";
  h += "Kenh Wi-Fi: <b>" + String(WiFi.channel()) + "</b> | IP: <b>" + (WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : "Chua ket noi") + "</b><br>";
  h += "MAC: <code>" + WiFi.macAddress() + "</code></div>";
  h += "<div class='card'>"
       "<button class='on' onclick=\"fetch('/cmd?c=on').then(()=>location.reload())\">BAT DEN</button>"
       "<button class='off' onclick=\"fetch('/cmd?c=off').then(()=>location.reload())\">TAT DEN</button>"
       "<button class='alt' onclick=\"fetch('/cmd?c=toggle').then(()=>location.reload())\">DAO TRANG THAI</button>"
       "</div><div class='card'><form method='POST' action='/wifi'>"
       "<input name='s' placeholder='WiFi SSID' value='" + wifiSsid + "'>"
       "<input name='p' type='password' placeholder='Mat khau WiFi'>"
       "<button class='alt' type='submit'>Luu WiFi & Ket noi lai</button>"
       "</form></div></body></html>";
  server.send(200, "text/html; charset=utf-8", h);
}

void handleStatus() {
  bool hubOnline = (g_lastHubRxMs > 0) && (millis() - g_lastHubRxMs < HUB_TIMEOUT_MS);
  String json = "{";
  json += "\"mode\":\"" + String(g_mode == 0 ? "AUTO" : "MANUAL") + "\",";
  json += "\"on\":" + String(g_lightOn ? "true" : "false") + ",";
  json += "\"relayHigh\":" + String(digitalRead(PIN_RELAY) == HIGH ? "true" : "false") + ",";
  json += "\"relayOn\":" + String(digitalRead(PIN_RELAY) == RELAY_ON_LEVEL ? "true" : "false") + ",";
  json += "\"hubOnline\":" + String(hubOnline ? "true" : "false") + ",";
  json += "\"channel\":" + String(WiFi.channel()) + ",";
  json += "\"ip\":\"" + (WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : "") + "\",";
  json += "\"wifi\":\"" + wifiSsid + "\",";
  json += "\"uptime\":" + String(millis() / 1000UL);
  json += "}";
  server.send(200, "application/json; charset=utf-8", json);
}

void handleCmd() {
  String c = server.arg("c");
  c.toUpperCase();
  if (c == "ON") {
    g_mode = 1;
    prefs.putUChar("mode", g_mode);
    setLight(true, "Web noi bo");
  } else if (c == "OFF") {
    g_mode = 1;
    prefs.putUChar("mode", g_mode);
    setLight(false, "Web noi bo");
  } else if (c == "TOGGLE") {
    setLight(!g_lightOn, "Web noi bo");
  } else if (c == "AUTO") {
    g_mode = 0;
    prefs.putUChar("mode", g_mode);
    sendLightStateEspNow();
  } else if (c == "MANUAL") {
    g_mode = 1;
    prefs.putUChar("mode", g_mode);
    sendLightStateEspNow();
  }
  server.send(200, "application/json", "{\"ok\":true,\"on\":" + String(g_lightOn ? "true" : "false") + "}");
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
    g_lastWifiTryMs = millis();
    WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  }
  server.sendHeader("Location", "/");
  server.send(302, "text/plain", "Saved");
}

// ---------------------------- SERIAL MONITOR --------------------------------
void handleSerial() {
  if (!Serial.available()) return;
  String cmd = Serial.readStringUntil('\n');
  cmd.trim();
  cmd.toUpperCase();
  if (cmd == "ON") {
    g_mode = 1;
    prefs.putUChar("mode", g_mode);
    setLight(true, "Serial");
  } else if (cmd == "OFF") {
    g_mode = 1;
    prefs.putUChar("mode", g_mode);
    setLight(false, "Serial");
  } else if (cmd == "TOGGLE") {
    setLight(!g_lightOn, "Serial");
  } else if (cmd == "AUTO") {
    g_mode = 0;
    prefs.putUChar("mode", g_mode);
    Serial.println("[SERIAL] Che do bao Hub: TU DONG");
  } else if (cmd == "MANUAL") {
    g_mode = 1;
    prefs.putUChar("mode", g_mode);
    Serial.println("[SERIAL] Che do bao Hub: THU CONG");
  } else if (cmd == "STATUS") {
    Serial.printf("[STATUS] Den=%s GPIO%u=%s | Mode=%s | Ch=%d | MAC=%s | HubRxAgo=%lums\n",
                  g_lightOn ? "ON" : "OFF", PIN_RELAY,
                  digitalRead(PIN_RELAY) == RELAY_ON_LEVEL ? "HIGH" : "LOW",
                  g_mode == 0 ? "AUTO" : "MANUAL",
                  WiFi.channel(), WiFi.macAddress().c_str(),
                  g_lastHubRxMs ? (millis() - g_lastHubRxMs) : 0UL);
  }
}

// ---------------------------- SETUP & LOOP ----------------------------------
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\n=== NODE DEN CHIEU SANG ESP-NOW (ESP32-C3 / S3) ===");

  // An toan luc boot: dat muc TAT truoc khi cau hinh OUTPUT -> den TAT
  digitalWrite(PIN_RELAY, RELAY_OFF_LEVEL);
  pinMode(PIN_RELAY, OUTPUT);
  digitalWrite(PIN_RELAY, RELAY_OFF_LEVEL);
  g_lightOn = false;

  prefs.begin("den", false);
  wifiSsid = prefs.getString("ssid", DEFAULT_WIFI_SSID);
  wifiPass = prefs.getString("pass", DEFAULT_WIFI_PASS);
  g_mode   = prefs.getUChar("mode", 0);
  if (g_mode > 1) g_mode = 0;

  WiFi.setAutoReconnect(false);
  WiFi.mode(WIFI_STA);
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  g_lastWifiTryMs = millis();

  initEspNowLight();

  server.on("/", handleRoot);
  server.on("/status", handleStatus);
  server.on("/cmd", handleCmd);
  server.on("/wifi", HTTP_POST, handleSaveWifi);
  server.begin();

  Serial.printf("Relay GPIO%u: ACTIVE %s (%s=BAT, %s=TAT)\n", PIN_RELAY,
                RELAY_ACTIVE_LOW ? "LOW" : "HIGH",
                RELAY_ACTIVE_LOW ? "LOW" : "HIGH",
                RELAY_ACTIVE_LOW ? "HIGH" : "LOW");
  Serial.printf("WiFi: \"%s\" | Che do luu: %s\n", wifiSsid.c_str(), g_mode == 0 ? "AUTO" : "MANUAL");
  Serial.println("Lenh Serial: ON | OFF | TOGGLE | AUTO | MANUAL | STATUS");
}

void loop() {
  server.handleClient();
  processHubEspNow();
  manageWiFi();
  handleSerial();

  if (millis() - g_lastHbMs >= HEARTBEAT_MS) {
    g_lastHbMs = millis();
    sendLightStateEspNow();
  }
}
