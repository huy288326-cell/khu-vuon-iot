const SHEET_HISTORY  = "DuLieu";
const SHEET_NPK      = "DuLieu_NPK";
const SHEET_REALTIME = "ThoiGianThuc";
const SHEET_PLANT    = "NhanDien_Cay";
const SHEET_MEDIA    = "LichSu_Video";
const SHEET_LINK     = "LienKet";
const DRIVE_FOLDER   = "KhuVuon_Video_Anh";
const ROOF_ONLINE_MS = 6000; // ESP32 gui heartbeat moi ~1.5s; qua 6s khong thay = offline

const ROOF_STATES = ["OPEN", "CLOSING", "CLOSED", "OPENING", "BACKOFF", "BACKOFF_OPEN", "STOPPED"];

function getControlState() {
  const props = PropertiesService.getScriptProperties();
  const seen = Number(props.getProperty("roofSeen") || 0);
  return {
    roofMode: props.getProperty("roofMode") || "AUTO",
    roofCmd:  props.getProperty("roofCmd")  || "OPEN",
    mistMode: props.getProperty("mistMode") || "AUTO",
    mistCmd:  props.getProperty("mistCmd")  || "OFF",
    roofState: props.getProperty("roofState") || "",
    d33: props.getProperty("roofD33") === "1",
    d32: props.getProperty("roofD32") === "1",
    roofSeen: seen,
    roofOnline: (props.getProperty("roofOnline") === "1") || (seen > 0 && (Date.now() - seen < ROOF_ONLINE_MS)),
    hubOnline: Number(props.getProperty("hubSeen") || 0) > 0 && (Date.now() - Number(props.getProperty("hubSeen") || 0) < 25000),
    mistOn: props.getProperty("mistOn") === "1",
    mistOnline: props.getProperty("mistOnline") === "1",
    lightMode: props.getProperty("lightMode") || "AUTO",
    lightCmd:  props.getProperty("lightCmd")  || "OFF",
    lightOn:   props.getProperty("lightOn") === "1",
    lightOnline: props.getProperty("lightOnline") === "1",
    autoReason: props.getProperty("autoReason") || "",
    plantProfile: getPlantProfile()
  };
}

// Ket qua AI bao sau benh moi nhat (hieu luc 30 phut) cho den chieu sang
const PEST_ACTIVE_MS = 30 * 60 * 1000;
function getPestInfo() {
  const props = PropertiesService.getScriptProperties();
  const seen = Number(props.getProperty("pestSeen") || 0);
  const name = props.getProperty("pestName") || "";
  if (!seen) return { pestAgeMs: -1, pestName: "" };
  const age = Date.now() - seen;
  if (age < 0 || age >= PEST_ACTIVE_MS) return { pestAgeMs: -1, pestName: "" };
  return { pestAgeMs: age, pestName: name };
}


// ================= HO SO CHAM SOC CAY TU AI NHAN DIEN =================
function defaultPlantProfile() {
  return {
    plantName: "Chưa nhận diện (Mặc định)",
    tempMax: 33,
    humMin: 55,
    soilMin: 40,
    soilTempMin: 18,
    soilTempMax: 28,
    lightMax: 85,
    closeOnRain: true,
    note: "Ngưỡng chăm sóc tiêu chuẩn cho cây vườn",
    updatedAt: ""
  };
}

function clampNum(v, lo, hi, fallback) {
  const n = Number(v);
  if (isNaN(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.round(n * 10) / 10));
}

// Tu dong suy ra chi so cham soc tu ket qua AI nhan dien cay (NhanDien_Cay)
function derivePlantProfile(data) {
  const p = defaultPlantProfile();
  if (!data) return p;

  const name = String(data.ten_cay || data.plantName || data.doi_tuong || "").trim();
  if (name) p.plantName = name;

  // 1) Neu AI / Web gui san nguong so hoc -> uu tien dung truc tiep
  const cfg = data.nguong_cham_soc || data;
  if (cfg.tempMax !== undefined || cfg.humMin !== undefined || cfg.soilMin !== undefined || cfg.lightMax !== undefined || cfg.soilTempMin !== undefined || cfg.soilTempMax !== undefined) {
    p.tempMax     = clampNum(cfg.tempMax, 18, 45, p.tempMax);
    p.humMin      = clampNum(cfg.humMin, 20, 90, p.humMin);
    p.soilMin     = clampNum(cfg.soilMin, 15, 85, p.soilMin);
    p.soilTempMin = clampNum(cfg.soilTempMin !== undefined ? cfg.soilTempMin : cfg.nhietDoDatMin, 5, 40, p.soilTempMin);
    p.soilTempMax = clampNum(cfg.soilTempMax !== undefined ? cfg.soilTempMax : cfg.nhietDoDatMax, 10, 45, p.soilTempMax);
    p.lightMax    = clampNum(cfg.lightMax, 30, 100, p.lightMax);
    if (cfg.closeOnRain !== undefined) p.closeOnRain = String(cfg.closeOnRain) !== "false" && cfg.closeOnRain !== false && cfg.closeOnRain !== 0;
    p.note        = String(cfg.note || ("Tính theo hồ sơ AI cho " + p.plantName));
    p.updatedAt   = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd/MM/yyyy HH:mm:ss");
    return p;
  }

  // 2) Phan tich tu van ban cham soc cua AI (tuoi_nuoc, anh_sang, luu_y, ten_cay)
  const cs = data.cham_soc || data;
  const txtWater = String(cs.tuoi_nuoc || "").toLowerCase();
  const txtLight = String(cs.anh_sang || "").toLowerCase();
  const txtNote  = String(cs.luu_y || "").toLowerCase();
  const allTxt   = (name + " " + txtWater + " " + txtLight + " " + txtNote).toLowerCase();

  // Nhom cay ua kho (xuong rong, sen da, luoi ho...)
  if (/(xương rồng|sen đá|lưỡi hổ|mọng nước|chịu hạn|ít tưới|khô hoàn toàn)/.test(allTxt)) {
    p.tempMax = 37; p.humMin = 35; p.soilMin = 22; p.soilTempMin = 20; p.soilTempMax = 32; p.lightMax = 95; p.closeOnRain = true;
    p.note = "Cây ưa khô/mọng nước: giữ đất thoáng, tránh úng mưa, ít phun sương.";
  }
  // Nhom rau an la / cay ua am / phong lan / duong xi
  else if (/(xà lách|rau cải|rau muống|rau thơm|dương xỉ|phong lan|trầu bà|ưa ẩm|giữ ẩm thường xuyên|phun sương)/.test(allTxt)) {
    p.tempMax = 30; p.humMin = 65; p.soilMin = 50; p.soilTempMin = 16; p.soilTempMax = 26; p.lightMax = 75; p.closeOnRain = true;
    p.note = "Cây ưa ẩm/rau lá: che nắng sớm, duy trì ẩm không khí & đất cao.";
  }
  // Nhom hoa / ca chua / ot / dua leo / cay an qua
  else if (/(hoa hồng|cà chua|ớt|dưa leo|dâu tây|cây ăn quả|ra hoa|đậu quả)/.test(allTxt)) {
    p.tempMax = 33; p.humMin = 55; p.soilMin = 45; p.soilTempMin = 18; p.soilTempMax = 28; p.lightMax = 88; p.closeOnRain = true;
    p.note = "Cây hoa/trái: cần nắng tốt nhưng che mưa gắt & giữ ẩm ổn định.";
  }

  // Tinh chinh theo tu khoa anh sang
  if (/(bóng râm|ánh sáng gián tiếp|tránh nắng gắt|che lưới|bán râm)/.test(txtLight + " " + txtNote)) {
    p.lightMax = Math.min(p.lightMax, 72);
    p.tempMax  = Math.min(p.tempMax, 31);
  } else if (/(nắng toàn phần|nhiều nắng|ưa sáng mạnh)/.test(txtLight)) {
    p.lightMax = Math.max(p.lightMax, 92);
  }

  // Neu co sau benh / nam moc -> giam phun suong tranh am uot
  if (data.co_sau_benh && /(nấm|thối|đốm lá|phấn trắng|sương mai)/.test(String(data.ten_sau_benh || "") + " " + txtNote)) {
    p.humMin = Math.max(35, p.humMin - 12);
    p.note += " (Đang có nấm/bệnh: hạ ngưỡng phun sương để lá khô thoáng)";
  }

  p.updatedAt = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd/MM/yyyy HH:mm:ss");
  return p;
}

function getPlantProfile() {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty("plantProfile");
  if (raw) {
    try { return JSON.parse(raw); } catch (e) {}
  }
  return defaultPlantProfile();
}

function setPlantProfile(params) {
  const prof = derivePlantProfile(params);
  PropertiesService.getScriptProperties().setProperty("plantProfile", JSON.stringify(prof));
  return prof;
}

function saveHubStatus(params) {
  if (!params) return;
  const props = PropertiesService.getScriptProperties();
  if (params.hub === "1") {
    props.setProperty("hubSeen", String(Date.now()));
    if (params.mistOn !== undefined) props.setProperty("mistOn", params.mistOn === "1" ? "1" : "0");
    if (params.mistOnline !== undefined) props.setProperty("mistOnline", params.mistOnline === "1" ? "1" : "0");
    if (params.roofOnline !== undefined) props.setProperty("roofOnline", params.roofOnline === "1" ? "1" : "0");
    if (params.lightOn !== undefined) props.setProperty("lightOn", params.lightOn === "1" ? "1" : "0");
    if (params.lightOnline !== undefined) props.setProperty("lightOnline", params.lightOnline === "1" ? "1" : "0");
    if (params.autoReason !== undefined) props.setProperty("autoReason", String(params.autoReason));
  }
}

// ESP32 gui kem trang thai that khi goi action=getControl
function saveRoofStatus(params) {
  if (!params || !params.state) return;
  const props = PropertiesService.getScriptProperties();
  const state = String(params.state).toUpperCase();
  if (ROOF_STATES.indexOf(state) >= 0) props.setProperty("roofState", state);
  props.setProperty("roofD33", params.d33 === "1" ? "1" : "0");
  props.setProperty("roofD32", params.d32 === "1" ? "1" : "0");
  props.setProperty("roofSeen", String(Date.now()));
  props.setProperty("roofOnline", "1");
  logRoofLink(state, params.d33 === "1", params.d32 === "1", true);
}

// Ghi nhat ky lien ket vao sheet "LienKet" (toi da 1 dong/30s de khong phinh sheet).
function logRoofLink(state, d33, d32, online) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sh = ss.getSheetByName(SHEET_LINK);
    if (!sh) {
      sh = ss.insertSheet(SHEET_LINK);
      sh.appendRow(["ThoiGian", "TrangThai", "D33", "D32", "Online"]);
      sh.getRange("A1:E1").setFontWeight("bold");
    }
    const last = sh.getLastRow();
    const now = Date.now();
    if (last >= 2) {
      const lastTs = Number(sh.getRange(last, 6).getValue() || 0);
      if (online && lastTs && (now - lastTs) < 30000) {
        sh.getRange(last, 6).setValue(now);
        return;
      }
    }
    sh.appendRow([new Date(), state, d33 ? "cham" : "ho", d32 ? "cham" : "ho", online ? "ONLINE" : "OFFLINE", now]);
  } catch (e) {}
}

// Kiem tra dinh ky: danh dau offline neu qua ROOF_ONLINE_MS khong nhan heartbeat.
function checkRoofLink() {
  const props = PropertiesService.getScriptProperties();
  const seen = Number(props.getProperty("roofSeen") || 0);
  const online = seen > 0 && (Date.now() - seen < ROOF_ONLINE_MS);
  const prev = props.getProperty("roofOnline") === "1";
  props.setProperty("roofOnline", online ? "1" : "0");
  if (prev && !online) {
    logRoofLink(props.getProperty("roofState") || "", false, false, false);
  }
  return online;
}

// Chay 1 lan trong Apps Script de tu dong kiem tra moi phut.
function installRoofLinkTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "checkRoofLink") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("checkRoofLink").timeBased().everyMinutes(1).create();
}

function getCamUrl() {
  return PropertiesService.getScriptProperties().getProperty("camUrl") || "";
}

function setCamUrl(url) {
  const clean = String(url || "").trim().replace(/\/+$/, "");
  PropertiesService.getScriptProperties().setProperty("camUrl", clean);
  return clean;
}

function getOrCreateMediaFolder() {
  const folders = DriveApp.getFoldersByName(DRIVE_FOLDER);
  if (folders.hasNext()) return folders.next();
  return DriveApp.createFolder(DRIVE_FOLDER);
}

function setControlState(params) {
  const props = PropertiesService.getScriptProperties();
  if (params.roofMode === "AUTO" || params.roofMode === "MANUAL") {
    props.setProperty("roofMode", params.roofMode);
  }
  if (params.roofCmd === "OPEN" || params.roofCmd === "CLOSE") {
    props.setProperty("roofCmd", params.roofCmd);
  }
  if (params.mistMode === "AUTO" || params.mistMode === "MANUAL") {
    props.setProperty("mistMode", params.mistMode);
  }
  if (params.mistCmd === "ON" || params.mistCmd === "OFF") {
    props.setProperty("mistCmd", params.mistCmd);
  }
  if (params.lightMode === "AUTO" || params.lightMode === "MANUAL") {
    props.setProperty("lightMode", params.lightMode);
  }
  if (params.lightCmd === "ON" || params.lightCmd === "OFF") {
    props.setProperty("lightCmd", params.lightCmd);
  }
  return getControlState();
}

function getOrCreateSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let historySheet = ss.getSheetByName(SHEET_HISTORY);
  if (!historySheet) {
    historySheet = ss.insertSheet(SHEET_HISTORY);
    historySheet.appendRow([
      "Thời gian",
      "Nhiệt độ (°C)",
      "Độ ẩm KK (%)",
      "Độ ẩm đất (%)",
      "Mưa",
      "Ánh sáng"
    ]);
    historySheet
      .getRange("A1:F1")
      .setFontWeight("bold")
      .setBackground("#1b5e20")
      .setFontColor("#ffffff");
    historySheet.setFrozenRows(1);
    historySheet.setColumnWidth(1, 160);
    historySheet.setColumnWidths(2, 5, 130);
  }

  let npkSheet = ss.getSheetByName(SHEET_NPK);
  if (!npkSheet) {
    npkSheet = ss.insertSheet(SHEET_NPK);
    npkSheet.appendRow([
      "Thời gian",
      "Đạm N (mg/kg)",
      "Lân P (mg/kg)",
      "Kali K (mg/kg)",
      "R_IR (890nm)",
      "R_Red (625nm)",
      "R_Blue (470nm)"
    ]);
    npkSheet
      .getRange("A1:G1")
      .setFontWeight("bold")
      .setBackground("#0d47a1")
      .setFontColor("#ffffff");
    npkSheet.setFrozenRows(1);
    npkSheet.setColumnWidth(1, 160);
    npkSheet.setColumnWidths(2, 6, 130);
  }

  let realtimeSheet = ss.getSheetByName(SHEET_REALTIME);
  if (!realtimeSheet) {
    realtimeSheet = ss.insertSheet(SHEET_REALTIME, 0);
    realtimeSheet
      .getRange("A1:B1")
      .merge()
      .setValue("GIÁM SÁT KHU VƯỜN - THỜI GIAN THỰC")
      .setFontWeight("bold")
      .setFontSize(13)
      .setBackground("#2e7d32")
      .setFontColor("#ffffff")
      .setHorizontalAlignment("center");
    realtimeSheet.getRange("A2:B11").setValues([
      ["Cập nhật lần cuối", "Chưa có dữ liệu"],
      ["Nhiệt độ (°C)", ""],
      ["Độ ẩm không khí (%)", ""],
      ["Độ ẩm đất (%)", ""],
      ["Trạng thái mưa", ""],
      ["Ánh sáng", ""],
      ["Cập nhật NPK", "Chưa có dữ liệu"],
      ["Đạm N (mg/kg)", ""],
      ["Lân P (mg/kg)", ""],
      ["Kali K (mg/kg)", ""]
    ]);
    realtimeSheet
      .getRange("A2:A11")
      .setFontWeight("bold")
      .setBackground("#e8f5e9");
    realtimeSheet.setColumnWidth(1, 200);
    realtimeSheet.setColumnWidth(2, 220);
  }

  let plantSheet = ss.getSheetByName(SHEET_PLANT);
  if (!plantSheet) {
    plantSheet = ss.insertSheet(SHEET_PLANT);
    plantSheet.appendRow([
      "Thời gian", "Là cây", "Tên cây", "Tên khoa học", "Độ tin cậy",
      "Có sâu bệnh", "Mức độ", "Tên sâu bệnh", "Triệu chứng", "Cách xử lý",
      "Tưới nước", "Ánh sáng", "Đất & Phân bón", "Lưu ý", "Đặc điểm", "Model AI"
    ]);
    plantSheet.getRange("A1:P1").setFontWeight("bold").setBackground("#14532d").setFontColor("#ffffff");
    plantSheet.setFrozenRows(1);
  }

  let mediaSheet = ss.getSheetByName(SHEET_MEDIA);
  if (!mediaSheet) {
    mediaSheet = ss.insertSheet(SHEET_MEDIA);
    mediaSheet.appendRow(["Thời gian", "Tên file", "Loại", "Link xem", "Link tải"]);
    mediaSheet.getRange("A1:E1").setFontWeight("bold").setBackground("#1e3a8a").setFontColor("#ffffff");
    mediaSheet.setFrozenRows(1);
  }

  return { ss, historySheet, npkSheet, realtimeSheet, plantSheet, mediaSheet };
}

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    if (data.type === "setPlantProfile") {
      const prof = setPlantProfile(data);
      return ContentService.createTextOutput(JSON.stringify({ status: "ok", plantProfile: prof })).setMimeType(ContentService.MimeType.JSON);
    }
    if (data.type === "control") {
      const ctrl = setControlState(data);
      return ContentService.createTextOutput(JSON.stringify({ status: "ok", control: ctrl }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    const { historySheet, npkSheet, realtimeSheet, plantSheet, mediaSheet } = getOrCreateSheets();
    const now = Utilities.formatDate(
      new Date(),
      Session.getScriptTimeZone(),
      "dd/MM/yyyy HH:mm:ss"
    );

    if (data.type === "setCamUrl") {
      const saved = setCamUrl(data.camUrl);
      return ContentService.createTextOutput(JSON.stringify({ status: "ok", camUrl: saved }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // Lưu kết quả nhận diện cây & sâu bệnh từ ESP32-S3 CAM
    if (data.type === "plant") {
      plantSheet.appendRow([
        now,
        data.la_cay ? "CÓ" : "KHÔNG",
        data.ten_cay || data.doi_tuong || "",
        data.ten_khoa_hoc || "",
        data.do_tin_cay || 0,
        data.co_sau_benh ? "CÓ" : "KHÔNG",
        data.muc_do || "",
        data.ten_sau_benh || "",
        data.trieu_chung || "",
        data.cach_xu_ly || "",
        data.tuoi_nuoc || "",
        data.anh_sang || "",
        data.dat_va_phan_bon || "",
        data.luu_y || "",
        data.dac_diem_nhan_dang || "",
        data.model_used || ""
      ]);
      // Ghi nhan ket qua AI phuc vu den chieu sang tu dong:
      // co sau benh -> bat den neu thieu sang (hieu luc 30 phut); cay khoe -> huy co
      if (data.la_cay) {
        const props = PropertiesService.getScriptProperties();
        if (data.co_sau_benh) {
          props.setProperty("pestSeen", String(Date.now()));
          props.setProperty("pestName", String(data.ten_sau_benh || "Có dấu hiệu sâu bệnh"));
        } else {
          props.deleteProperty("pestSeen");
          props.deleteProperty("pestName");
        }
      }
      const autoProfile = data.la_cay ? setPlantProfile(data) : getPlantProfile();
      return ContentService.createTextOutput(JSON.stringify({ status: "ok", time: now, plantProfile: autoProfile }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // Lưu Video (.webm) hoặc Ảnh (.jpg) từ Web vào Google Drive (15GB miễn phí)
    if (data.type === "uploadMedia" && data.base64) {
      const folder = getOrCreateMediaFolder();
      const mimeType = data.mimeType || "video/webm";
      const ext = mimeType.indexOf("jpeg") >= 0 ? "jpg" : "webm";
      const fileName = data.fileName || ("KhuVuon_" + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyyMMdd_HHmmss") + "." + ext);
      const bytes = Utilities.base64Decode(data.base64);
      const blob = Utilities.newBlob(bytes, mimeType, fileName);
      const file = folder.createFile(blob);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      const viewUrl = "https://drive.google.com/file/d/" + file.getId() + "/view";
      const dlUrl   = "https://drive.google.com/uc?export=download&id=" + file.getId();
      mediaSheet.appendRow([now, fileName, mimeType, viewUrl, dlUrl]);
      return ContentService.createTextOutput(JSON.stringify({
        status: "ok",
        time: now,
        fileName: fileName,
        viewUrl: viewUrl,
        dlUrl: dlUrl
      })).setMimeType(ContentService.MimeType.JSON);
    }

    if (data.type === "npk" || data.n !== undefined) {
      const nVal  = data.n !== undefined ? Number(data.n) : "";
      const pVal  = data.p !== undefined ? Number(data.p) : "";
      const kVal  = data.k !== undefined ? Number(data.k) : "";
      const rIr   = data.r_ir !== undefined ? Number(data.r_ir) : "";
      const rRed  = data.r_red !== undefined ? Number(data.r_red) : "";
      const rBlue = data.r_blue !== undefined ? Number(data.r_blue) : "";
      const tSoil = data.temp_soil !== undefined ? Number(data.temp_soil) : (data.soilTemp !== undefined ? Number(data.soilTemp) : "");

      npkSheet.appendRow([now, nVal, pVal, kVal, rIr, rRed, rBlue, tSoil]);
      realtimeSheet.getRange("A8:B12").setValues([
        ["Cập nhật NPK", now],
        ["Đạm N (mg/kg)", nVal],
        ["Lân P (mg/kg)", pVal],
        ["Kali K (mg/kg)", kVal],
        ["Nhiệt độ đất (°C)", tSoil]
      ]);
      realtimeSheet.getRange("A8:A11").setFontWeight("bold").setBackground("#e3f2fd");
      return ContentService.createTextOutput("Success").setMimeType(
        ContentService.MimeType.TEXT
      );
    }

    const temp = data.temp !== undefined ? Number(data.temp) : "";
    const hum  = data.hum  !== undefined ? Number(data.hum)  : "";
    const soil = data.soil !== undefined ? Number(data.soil) : "";
    const rain = data.rain || "";
    const sky  = data.sky  || "";

    const props = PropertiesService.getScriptProperties();
    if (hum !== "") props.setProperty("lastHum", String(hum));
    if (rain !== "") props.setProperty("lastRain", String(rain));

    historySheet.appendRow([now, temp, hum, soil, rain, sky]);
    realtimeSheet.getRange("B2:B7").setValues([
      [now],
      [temp],
      [hum],
      [soil],
      [rain],
      [sky]
    ]);

    return ContentService.createTextOutput("Success").setMimeType(
      ContentService.MimeType.TEXT
    );
  } catch (err) {
    return ContentService.createTextOutput("Error: " + err.message).setMimeType(
      ContentService.MimeType.TEXT
    );
  }
}

function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    if (params.action === "setControl") {
      const ctrl = setControlState(params);
      return ContentService.createTextOutput(JSON.stringify({ status: "ok", control: ctrl }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    if (params.action === "setPlantProfile") {
      const prof = setPlantProfile(params);
      return ContentService.createTextOutput(JSON.stringify({ status: "ok", plantProfile: prof })).setMimeType(ContentService.MimeType.JSON);
    }
    if (params.action === "getControl") {
      saveRoofStatus(params);
      saveHubStatus(params);
      const props = PropertiesService.getScriptProperties();
      const lastHum = props.getProperty("lastHum");
      const lastRain = props.getProperty("lastRain") || "";
      const pest = getPestInfo();
      return ContentService.createTextOutput(JSON.stringify({
        status: "ok",
        control: getControlState(),
        hum: lastHum !== null ? Number(lastHum) : -1,
        rain: lastRain,
        plantProfile: getPlantProfile(),
        pestAgeMs: pest.pestAgeMs,
        pestName: pest.pestName
      })).setMimeType(ContentService.MimeType.JSON);
    }

    if (params.action === "setCamUrl") {
      const saved = setCamUrl(params.camUrl);
      return ContentService.createTextOutput(JSON.stringify({ status: "ok", camUrl: saved }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // Truy vết lịch sử theo khoảng thời gian (1 / 3 / 7 / 30 / 90 ngày) cho trang "Dữ liệu"
    if (params.action === "history") {
      const days = Math.max(1, Math.min(Number(params.days) || 7, 365));
      return ContentService.createTextOutput(JSON.stringify(getHistoryCached(days)))
        .setMimeType(ContentService.MimeType.JSON);
    }

    const control = getControlState();
    const camUrl  = getCamUrl();
    const { historySheet, npkSheet, plantSheet, mediaSheet } = getOrCreateSheets();
    const limit = params.limit ? Math.min(Number(params.limit) || 1, 200) : 1;

    const lastRow = historySheet.getLastRow();
    let records = [];
    if (lastRow > 1) {
      const startRow = Math.max(2, lastRow - limit + 1);
      const rows = historySheet.getRange(startRow, 1, lastRow - startRow + 1, 6).getValues();
      records = rows.map(function (r) {
        return { time: r[0], temp: r[1], hum: r[2], soil: r[3], rain: r[4], sky: r[5] };
      });
    }

    const lastNpkRow = npkSheet.getLastRow();
    let latestNpk = null;
    if (lastNpkRow > 1) {
      const r = npkSheet.getRange(lastNpkRow, 1, 1, 8).getValues()[0];
      latestNpk = { time: r[0], n: r[1], p: r[2], k: r[3], r_ir: r[4], r_red: r[5], r_blue: r[6], temp_soil: r[7] !== undefined && r[7] !== "" ? r[7] : null };
    }

    let latestPlant = null;
    const lastPlantRow = plantSheet.getLastRow();
    if (lastPlantRow > 1) {
      const p = plantSheet.getRange(lastPlantRow, 1, 1, 16).getValues()[0];
      latestPlant = {
        time: p[0],
        la_cay: p[1] === "CÓ",
        ten_cay: p[2],
        ten_khoa_hoc: p[3],
        do_tin_cay: Number(p[4]) || 0,
        co_sau_benh: p[5] === "CÓ",
        muc_do: p[6],
        ten_sau_benh: p[7],
        trieu_chung: p[8],
        cach_xu_ly: p[9],
        cham_soc: { tuoi_nuoc: p[10], anh_sang: p[11], dat_va_phan_bon: p[12], luu_y: p[13] },
        dac_diem_nhan_dang: p[14],
        model_used: p[15]
      };
    }

    let savedVideos = [];
    const lastMediaRow = mediaSheet.getLastRow();
    if (lastMediaRow > 1) {
      const mStart = Math.max(2, lastMediaRow - 9);
      const mRows = mediaSheet.getRange(mStart, 1, lastMediaRow - mStart + 1, 5).getValues();
      savedVideos = mRows.reverse().map(function (m) {
        return { time: m[0], name: m[1], mime: m[2], viewUrl: m[3], dlUrl: m[4] };
      });
    }

    const payload =
      limit === 1
        ? { status: records.length ? "ok" : "empty", latest: records[0] || null, latestNpk: latestNpk, latestPlant: latestPlant,
      plantProfile: getPlantProfile(), savedVideos: savedVideos, camUrl: camUrl, control: control }
        : { status: records.length ? "ok" : "empty", data: records, latestNpk: latestNpk, latestPlant: latestPlant,
      plantProfile: getPlantProfile(), savedVideos: savedVideos, camUrl: camUrl, control: control };

    return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
      ContentService.MimeType.JSON
    );
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ status: "error", message: err.message })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}


// =====================================================================
//  TRUY VẾT LỊCH SỬ (action=history&days=N) — dùng cho trang "Dữ liệu"
//  Trả về dữ liệu đã gom nhóm (bucket) để web vẽ biểu đồ nhẹ & nhanh.
// =====================================================================
function parseSheetTime(v) {
  if (v instanceof Date) return v;
  const s = String(v || "").trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0));
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

// Tìm hàng đầu tiên có thời gian >= cutoff (dữ liệu được ghi nối tiếp theo thời gian)
function findStartRow(sheet, lastRow, cutoffMs) {
  let lo = 2, hi = lastRow, ans = lastRow + 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const t = parseSheetTime(sheet.getRange(mid, 1).getValue());
    if (t && t.getTime() >= cutoffMs) { ans = mid; hi = mid - 1; }
    else { lo = mid + 1; }
  }
  return ans;
}

function bucketSizeMs(days) {
  const H = 3600000;
  if (days <= 1) return H / 4;    // 15 phút
  if (days <= 3) return H;        // 1 giờ
  if (days <= 7) return 2 * H;    // 2 giờ
  if (days <= 31) return 6 * H;   // 6 giờ
  return 24 * H;                  // 1 ngày
}

function newAgg() { return { s: 0, n: 0, min: null, max: null, minT: null, maxT: null }; }
function pushAgg(a, v, t) {
  if (v === "" || v === null || isNaN(v)) return;
  v = Number(v);
  a.s += v; a.n++;
  if (a.min === null || v < a.min) { a.min = v; a.minT = t; }
  if (a.max === null || v > a.max) { a.max = v; a.maxT = t; }
}
function r1(v) { return v === null ? null : Math.round(v * 10) / 10; }
function numOrNull(v) {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return isNaN(n) ? null : r1(n);
}
function aggOut(a) {
  return { avg: a.n ? r1(a.s / a.n) : null, min: r1(a.min), max: r1(a.max), minT: a.minT, maxT: a.maxT, n: a.n };
}

function getHistoryCached(days) {
  const cache = CacheService.getScriptCache();
  const key = "hist_v1_" + days;
  const hit = cache.get(key);
  if (hit) { try { return JSON.parse(hit); } catch (e) {} }
  const res = buildHistory(days);
  try { cache.put(key, JSON.stringify(res), days <= 1 ? 60 : 300); } catch (e) {}
  return res;
}

function buildHistory(days) {
  const { historySheet, npkSheet } = getOrCreateSheets();
  const nowMs = Date.now();
  const cutoff = nowMs - days * 86400000;
  const bms = bucketSizeMs(days);
  const buckets = {};
  const raw = [];
  const sum = { temp: newAgg(), hum: newAgg(), soil: newAgg() };
  let rainCnt = 0, total = 0, dayCnt = 0, firstT = null, lastT = null;

  const lastRow = historySheet.getLastRow();
  if (lastRow > 1) {
    const start = findStartRow(historySheet, lastRow, cutoff);
    if (start <= lastRow) {
      const rows = historySheet.getRange(start, 1, lastRow - start + 1, 6).getValues();
      rows.forEach(function (r) {
        const d = parseSheetTime(r[0]);
        if (!d) return;
        const t = d.getTime();
        if (t < cutoff) return;
        const bk = Math.floor(t / bms) * bms;
        let b = buckets[bk];
        if (!b) b = buckets[bk] = { temp: newAgg(), hum: newAgg(), soil: newAgg(), rain: 0, n: 0 };
        const isRain = /có mưa|co mua|true|mưa$/i.test(String(r[4])) && !/không/i.test(String(r[4]));
        const isDay = /sáng|sang/i.test(String(r[5]));
        pushAgg(b.temp, r[1], t); pushAgg(b.hum, r[2], t); pushAgg(b.soil, r[3], t);
        pushAgg(sum.temp, r[1], t); pushAgg(sum.hum, r[2], t); pushAgg(sum.soil, r[3], t);
        if (raw.length < 500) {
          const tv = numOrNull(r[1]), hv = numOrNull(r[2]), sv = numOrNull(r[3]);
          if (tv !== null || hv !== null || sv !== null) raw.push({ t: t, temp: tv, hum: hv, soil: sv });
        }
        if (isRain) { b.rain++; rainCnt++; }
        if (isDay) dayCnt++;
        b.n++; total++;
        if (firstT === null) firstT = t;
        lastT = t;
      });
    }
  }

  const series = Object.keys(buckets).map(Number).sort(function (a, b) { return a - b; }).map(function (k) {
    const b = buckets[k];
    const o = function (a) { return a.n ? [r1(a.s / a.n), r1(a.min), r1(a.max)] : [null, null, null]; };
    return { t: k, n: b.n, temp: o(b.temp), hum: o(b.hum), soil: o(b.soil), rain: Math.round((b.rain / b.n) * 100) };
  });

  // NPK theo ngày
  const npk = [];
  const lastNpk = npkSheet.getLastRow();
  if (lastNpk > 1) {
    const ns = findStartRow(npkSheet, lastNpk, cutoff);
    if (ns <= lastNpk) {
      const nb = {};
      const nbms = days <= 3 ? 3 * 3600000 : 86400000;
      npkSheet.getRange(ns, 1, lastNpk - ns + 1, 4).getValues().forEach(function (r) {
        const d = parseSheetTime(r[0]);
        if (!d || d.getTime() < cutoff) return;
        const k = Math.floor(d.getTime() / nbms) * nbms;
        const x = nb[k] || (nb[k] = { n: newAgg(), p: newAgg(), k: newAgg() });
        pushAgg(x.n, r[1], d.getTime()); pushAgg(x.p, r[2], d.getTime()); pushAgg(x.k, r[3], d.getTime());
      });
      Object.keys(nb).map(Number).sort(function (a, b) { return a - b; }).forEach(function (k) {
        const x = nb[k];
        npk.push({ t: k, n: aggOut(x.n).avg, p: aggOut(x.p).avg, k: aggOut(x.k).avg });
      });
    }
  }

  return {
    status: "ok",
    days: days,
    bucketMs: bms,
    from: cutoff,
    to: nowMs,
    firstT: firstT,
    lastT: lastT,
    count: total,
    rainPct: total ? Math.round((rainCnt / total) * 1000) / 10 : 0,
    dayPct: total ? Math.round((dayCnt / total) * 1000) / 10 : 0,
    summary: { temp: aggOut(sum.temp), hum: aggOut(sum.hum), soil: aggOut(sum.soil) },
    series: series,
    raw: raw,
    npk: npk
  };
}
