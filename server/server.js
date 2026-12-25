/**
 * server.js — Render.com Permanent Cloud Relay cho ESP32-S3 CAM OV5640
 *
 * - ESP32-S3 kết nối ra ngoài tới:  wss://<render-url>/esp?token=KHUVUON2026
 * - Web GitHub Pages kết nối tới:   wss://<render-url>/ws  (xem trực tiếp ~10 FPS không đệm trễ)
 *   + Dự phòng:                     GET /stream (MJPEG), GET /frame, GET /capture
 *   + Điều khiển & AI:              GET /status, POST /detect, POST /snapshot, POST /analyze, POST /flip, POST /auto
 */

const http = require("http");
const { WebSocketServer, WebSocket } = require("ws");

const PORT = process.env.PORT || 10000;
const ESP_TOKEN = process.env.ESP_TOKEN || "KHUVUON2026";
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || "").trim();

const GEMINI_IMAGE_MODELS = [
  "gemini-2.5-flash-image",
  "gemini-3.1-flash-image-preview",
  "gemini-3.1-flash-lite-image",
  "gemini-3-pro-image-preview"
];
const GEMINI_VISION_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite"
];

function readBodyBuffer(req, maxBytes = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        return reject(new Error("Ảnh tải lên quá lớn (>4MB)."));
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function runGeminiEnhanceOnBuffer(jpegBuf) {
  if (!GEMINI_API_KEY) {
    return { ok: false, error: "Chưa cấu hình GEMINI_API_KEY trên máy chủ Render." };
  }
  const t0 = Date.now();
  const base64Jpeg = jpegBuf.toString("base64");

  // TẦNG 1: Thử gọi trực tiếp Gemini Image Restoration (trả về ảnh đã xóa sọc & làm nét)
  const restorePrompt =
    "Restore and enhance this raw OV5640 camera photograph: " +
    "1) Completely remove all vertical fixed-pattern sensor banding/stripes across the entire image. " +
    "2) Eliminate ISO luminance grain, hot pixels, chroma color noise blotches, and JPEG compression artifacts. " +
    "3) Naturally correct white balance, lift muddy shadows softly, prevent glare, and restore crisp sharpness on text, leaf veins, insects, and edges. " +
    "STRICT FIDELITY RULE: Keep 100% of every object, plant, leaf, position, geometry, and every letter/number exact and faithful. Do NOT invent, add, remove, or alter any content.";

  let imageQuotaBlocked = false;
  for (const model of GEMINI_IMAGE_MODELS) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{
            parts: [
              { text: restorePrompt },
              { inline_data: { mime_type: "image/jpeg", data: base64Jpeg } }
            ]
          }],
          generationConfig: { responseModalities: ["IMAGE", "TEXT"] }
        })
      });
      if (r.status === 429) {
        imageQuotaBlocked = true;
        break; // Key free-tier có quota=0 cho toàn bộ model xuất ảnh -> chuyển ngay sang Tầng 2 không tốn thời gian chờ!
      }
      if (!r.ok) {
        if (r.status === 400 || r.status === 401 || r.status === 403) break;
        continue;
      }
      const data = await r.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const imgPart = parts.find((p) => (p.inlineData && p.inlineData.data) || (p.inline_data && p.inline_data.data));
      if (imgPart) {
        const idat = imgPart.inlineData || imgPart.inline_data;
        return {
          ok: true,
          mode: "gemini-image",
          model,
          mimeType: idat.mimeType || idat.mime_type || "image/png",
          imageBase64: idat.data,
          note: `Gemini (${model}) đã tái tạo, xóa sọc dọc & làm nét ảnh trực tiếp.`,
          ms: Date.now() - t0
        };
      }
    } catch (e) {}
  }

  // TẦNG 2: Dùng Gemini Vision phân tích trực tiếp độ sọc dọc, mức nhiễu, ánh sáng & độ mờ để hiệu chuẩn Engine Ultra AI
  const guidePrompt =
    "Bạn là chuyên gia ISP xử lý ảnh cảm biến CMOS OV5640. Hãy quan sát thật kỹ ảnh chụp này để đánh giá mức độ lỗi ảnh (sọc dọc cảm biến, nhiễu hạt/màu vùng tối, độ mờ chữ/lá, dư sáng/thiếu sáng, ám màu) và trả về DUY NHẤT 1 đối tượng JSON hợp lệ để hệ thống Ultra AI khử sọc & làm nét chuẩn xác nhất: " +
    '{"stripe_level":0-10,"noise_level":0-10,"blur_level":0-10,"exposure_bias":-0.5..0.5,"wb_shift":"neutral|warm|cool|green","note":"1 câu tiếng Việt ngắn gọn mô tả lỗi đã phát hiện và hướng xử lý"}';

  for (const vModel of GEMINI_VISION_MODELS) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(vModel)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{
            parts: [
              { text: guidePrompt },
              { inline_data: { mime_type: "image/jpeg", data: base64Jpeg } }
            ]
          }],
          generationConfig: { temperature: 0.1, responseMimeType: "application/json" }
        })
      });
      if (!r.ok) continue;
      const data = await r.json();
      const rawTxt = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const b0 = rawTxt.indexOf("{"), b1 = rawTxt.lastIndexOf("}");
      if (b0 >= 0 && b1 > b0) {
        const p = JSON.parse(rawTxt.slice(b0, b1 + 1));
        const clamp = (v, lo, hi, def) => {
          const n = Number(v);
          return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
        };
        return {
          ok: true,
          mode: "gemini-guided",
          model: vModel,
          imageQuotaBlocked,
          params: {
            stripe_level: clamp(p.stripe_level, 0, 10, 8),
            noise_level: clamp(p.noise_level, 0, 10, 8),
            blur_level: clamp(p.blur_level, 0, 10, 7),
            exposure_bias: clamp(p.exposure_bias, -0.45, 0.45, 0.05),
            wb_shift: ["neutral", "warm", "cool", "green"].includes(p.wb_shift) ? p.wb_shift : "neutral"
          },
          note: String(p.note || "Gemini AI đã hiệu chuẩn xóa sọc dọc, khử nhiễu sâu và làm nét."),
          ms: Date.now() - t0
        };
      }
    } catch (e) {}
  }

  return {
    ok: true,
    mode: "ultra-local",
    model: "Ultra-ISP",
    imageQuotaBlocked,
    params: { stripe_level: 9, noise_level: 8, blur_level: 7, exposure_bias: 0.05, wb_shift: "neutral" },
    note: "Đã áp dụng cấu hình Ultra xóa sọc dọc & khử nhiễu sâu tối đa.",
    ms: Date.now() - t0
  };
}

let espSocket = null;
let espConnectedAt = 0;
let latestFrame = null;
let latestPreview = null;
let latestCapture = null;
let nextBinaryIsCapture = false;
let nextBinaryIsPreview = false;
let latestFrameAt = 0;
let lastFramePullAt = 0;
let espStreamActive = false;

let fpsCounter = 0;
let fpsWindowStart = Date.now();
let measuredFps = 0;

let latestStatus = {
  ip: "Cloud Relay",
  sensor: "OV5640 (5MP)",
  model_used: "--",
  stream_fps: 0,
  streaming: false,
  esp_online: false,
  has_result: false,
  last_error: "",
  last_detection: "Chưa nhận diện",
  la_cay: false,
  doi_tuong: "Chưa có dữ liệu",
  ten_cay: "Chưa nhận diện",
  ten_khoa_hoc: "",
  loai_quan_sat: "--",
  do_tin_cay: 0,
  dac_diem_nhan_dang: "Bấm 'Nhận diện Cây & Sâu AI' để quét.",
  cham_soc: { tuoi_nuoc: "--", anh_sang: "--", dat_va_phan_bon: "--", luu_y: "--" },
  co_sau_benh: false,
  muc_do: "Không có",
  ten_sau_benh: "Chưa kiểm tra",
  so_luong_sau: 0,
  trieu_chung: "--",
  cach_xu_ly: "--",
  result: "Chưa nhận diện"
};

const viewerSockets = new Set();
const mjpegResponses = new Set();

// Hàng đợi chờ phản hồi lệnh từ ESP32 (/detect, /snapshot, /flip...)
let nextCmdId = 1;
const pendingCmds = new Map();

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function hasActiveDemand() {
  return (
    viewerSockets.size > 0 ||
    mjpegResponses.size > 0 ||
    Date.now() - lastFramePullAt < 6000
  );
}

function syncEspStreamState() {
  if (!espSocket || espSocket.readyState !== WebSocket.OPEN) {
    espStreamActive = false;
    return;
  }
  const shouldStream = hasActiveDemand();
  if (shouldStream !== espStreamActive) {
    espStreamActive = shouldStream;
    try {
      espSocket.send(JSON.stringify({ cmd: "stream", on: shouldStream }));
      console.log(`[ESP] Chuyen trang thai phat video -> ${shouldStream ? "BAT" : "TAT"} (viewers=${viewerSockets.size + mjpegResponses.size})`);
    } catch (e) {}
  }
}

setInterval(syncEspStreamState, 2000);

// Giữ kết nối WebSocket sống & phát hiện socket ESP32 chết
setInterval(() => {
  if (espSocket && espSocket.readyState === WebSocket.OPEN) {
    if (espSocket.isAlive === false) {
      console.log("[ESP] Mat tin hieu heartbeat -> dong ket noi cu");
      espSocket.terminate();
      espSocket = null;
      latestStatus.esp_online = false;
      latestStatus.streaming = false;
      latestStatus.stream_fps = 0;
      return;
    }
    espSocket.isAlive = false;
    try { espSocket.ping(); } catch (e) {}
  }
}, 25000);

function sendCommandToEsp(cmdObj, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    if (!espSocket || espSocket.readyState !== WebSocket.OPEN) {
      return reject(new Error("Camera ESP32-S3 hiện chưa kết nối lên server."));
    }
    const id = nextCmdId++;
    const payload = JSON.stringify({ ...cmdObj, id });
    const timer = setTimeout(() => {
      pendingCmds.delete(id);
      reject(new Error("Quá thời gian chờ phản hồi từ ESP32-S3."));
    }, timeoutMs);

    pendingCmds.set(id, { resolve, reject, timer });
    try {
      espSocket.send(payload);
    } catch (err) {
      clearTimeout(timer);
      pendingCmds.delete(id);
      reject(err);
    }
  });
}

function broadcastFrame(jpegBuf) {
  latestFrame = jpegBuf;
  latestFrameAt = Date.now();

  fpsCounter++;
  const now = Date.now();
  if (now - fpsWindowStart >= 1500) {
    measuredFps = Math.round(((fpsCounter * 1000) / (now - fpsWindowStart)) * 10) / 10;
    latestStatus.stream_fps = measuredFps;
    latestStatus.streaming = true;
    fpsCounter = 0;
    fpsWindowStart = now;
  }

  // Phát tới toàn bộ trình duyệt WebSocket (bỏ qua client đang bị nghẽn đệm > 200KB để không trễ)
  for (const ws of viewerSockets) {
    if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 200 * 1024) {
      ws.send(jpegBuf, { binary: true }, () => {});
    }
  }

  // Phát tới trình duyệt MJPEG (nếu có)
  if (mjpegResponses.size > 0) {
    const hdr = Buffer.from(
      `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpegBuf.length}\r\n\r\n`,
      "ascii"
    );
    const tail = Buffer.from("\r\n", "ascii");
    for (const res of mjpegResponses) {
      if (res.writableEnded || res.destroyed) {
        mjpegResponses.delete(res);
        continue;
      }
      try {
        res.write(hdr);
        res.write(jpegBuf);
        res.write(tail);
      } catch (e) {
        mjpegResponses.delete(res);
      }
    }
  }
}

const diary = require('./diary');
const log3d = diary.createLog();
const server = http.createServer(async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsed = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = parsed.pathname;

  if (pathname === "/" || pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({
      service: "khu-vuon-cam-relay",
      esp_online: Boolean(espSocket && espSocket.readyState === WebSocket.OPEN),
      viewers: viewerSockets.size + mjpegResponses.size,
      stream_fps: measuredFps,
      uptime_sec: Math.round(process.uptime())
    }));
    return;
  }

  if (pathname === "/diary" && req.method === "GET") {
    log3d.prune(Date.now());
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "https://huy288326-cell.github.io"
    });
    res.end(JSON.stringify({version:1,subscribed:log3d.subscribed,records:log3d.rows}));
    return;
  }

  if (pathname === "/status") {
    const online = Boolean(espSocket && espSocket.readyState === WebSocket.OPEN);
    const payload = {
      ...latestStatus,
      esp_online: online,
      viewers: viewerSockets.size + mjpegResponses.size,
      streaming: online && espStreamActive,
      stream_fps: online && espStreamActive ? measuredFps : 0
    };
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    });
    res.end(JSON.stringify(payload));
    return;
  }

  if (pathname === "/frame" || pathname === "/capture" || pathname === "/preview") {
    if (pathname === "/frame") {
      lastFramePullAt = Date.now();
      syncEspStreamState();
    }
    const imgBuf = pathname === "/preview"
      ? (latestPreview || latestCapture || latestFrame)
      : (pathname === "/capture" ? (latestCapture || latestFrame) : latestFrame);
    if (!imgBuf) {
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Chưa có khung hình từ ESP32-S3 CAM.");
      return;
    }
    res.writeHead(200, {
      "Content-Type": "image/jpeg",
      "Content-Length": imgBuf.length,
      "Cache-Control": "no-store, no-cache, must-revalidate"
    });
    res.end(imgBuf);
    return;
  }

  if (pathname === "/stream") {
    res.writeHead(200, {
      "Content-Type": "multipart/x-mixed-replace; boundary=frame",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "X-Accel-Buffering": "no",
      Connection: "close"
    });
    mjpegResponses.add(res);
    syncEspStreamState();
    if (latestFrame) {
      res.write(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${latestFrame.length}\r\n\r\n`);
      res.write(latestFrame);
      res.write("\r\n");
    }
    req.on("close", () => {
      mjpegResponses.delete(res);
      syncEspStreamState();
    });
    return;
  }

  // Các lệnh POST điều khiển ESP32-S3 từ xa & hậu kỳ Ultra AI (Gemini)
  if (req.method === "POST") {
    if (pathname === "/ai-enhance") {
      try {
        const bodyBuf = await readBodyBuffer(req);
        const imgBuf = (bodyBuf && bodyBuf.length > 500) ? bodyBuf : (latestCapture || latestFrame);
        if (!imgBuf || imgBuf.length < 200) {
          res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: "Chưa có ảnh chụp trên server để xử lý AI." }));
          return;
        }
        const out = await runGeminiEnhanceOnBuffer(imgBuf);
        res.writeHead(out.ok ? 200 : 500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(out));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    try {
      let cmdObj = null;
      let timeoutMs = 15000;
      if (pathname === "/detect") {
        const resArg = parsed.searchParams.get("res");
        cmdObj = resArg ? { cmd: "detect", res: resArg } : { cmd: "detect" };
        timeoutMs = 90000;
      } else if (pathname === "/analyze") {
        cmdObj = { cmd: "analyze" };
        timeoutMs = 65000;
      } else if (pathname === "/snapshot") {
        const resArg = parsed.searchParams.get("res");
        cmdObj = resArg ? { cmd: "snapshot", res: resArg } : { cmd: "snapshot" };
        timeoutMs = 35000;
      } else if (pathname === "/photores") {
        const resArg = parsed.searchParams.get("res") || "hd";
        cmdObj = { cmd: "photores", res: resArg };
        timeoutMs = 8000;
      } else if (pathname === "/flip") {
        cmdObj = { cmd: "flip", axis: parsed.searchParams.get("axis") || "h" };
        timeoutMs = 8000;
      } else if (pathname === "/auto") {
        cmdObj = { cmd: "auto", enable: parsed.searchParams.get("enable") || "0" };
        timeoutMs = 8000;
      } else if (pathname === "/focus") {
        cmdObj = { cmd: "focus" };
        timeoutMs = 10000;
      } else if (pathname === "/antiglare") {
        const en = parsed.searchParams.get("enable");
        cmdObj = en !== null ? { cmd: "antiglare", enable: en } : { cmd: "antiglare" };
        timeoutMs = 8000;
      }

      if (cmdObj) {
        const reply = await sendCommandToEsp(cmdObj, timeoutMs);
        res.writeHead(reply.ok === false ? 500 : 200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(reply.msg || "✅ Đã thực hiện lệnh trên ESP32-S3.");
        return;
      }
    } catch (err) {
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("❌ " + err.message);
      return;
    }
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
});

const wssEsp = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
const wssView = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

server.on("upgrade", (req, socket, head) => {
  const parsed = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (parsed.pathname === "/esp") {
    const token = parsed.searchParams.get("token") || "";
    if (ESP_TOKEN && token !== ESP_TOKEN) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wssEsp.handleUpgrade(req, socket, head, (ws) => wssEsp.emit("connection", ws, req));
  } else if (parsed.pathname === "/ws") {
    wssView.handleUpgrade(req, socket, head, (ws) => wssView.emit("connection", ws, req));
  } else {
    socket.destroy();
  }
});

wssEsp.on("connection", (ws) => {
  if (espSocket && espSocket !== ws) {
    try { espSocket.terminate(); } catch (e) {}
  }
  espSocket = ws;
  espSocket.isAlive = true;
  espConnectedAt = Date.now();
  espStreamActive = false;
  latestStatus.esp_online = true;
  console.log("[ESP] ESP32-S3 CAM da ket noi len Render Cloud!");

  ws.on("pong", () => { ws.isAlive = true; });

  ws.on("message", (data, isBinary) => {
    ws.isAlive = true;
    if (isBinary) {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (buf.length > 200 && buf[0] === 0xff && buf[1] === 0xd8) {
        if (nextBinaryIsPreview) {
          nextBinaryIsPreview = false;
          latestPreview = buf;
          latestFrame = buf;
          latestFrameAt = Date.now();
          console.log(`[ESP] Da nhan anh xem truoc: ${(buf.length / 1024).toFixed(1)} KB`);
          const tag = JSON.stringify({ type: "next_bin", kind: "preview" });
          for (const vws of viewerSockets) {
            if (vws.readyState === WebSocket.OPEN) {
              vws.send(tag, () => {});
              vws.send(buf, { binary: true }, () => {});
            }
          }
        } else if (nextBinaryIsCapture) {
          nextBinaryIsCapture = false;
          latestCapture = buf;
          latestFrame = buf;
          latestFrameAt = Date.now();
          console.log(`[ESP] Da nhan anh chup do phan giai cao: ${(buf.length / 1024).toFixed(1)} KB`);
          const tag = JSON.stringify({ type: "next_bin", kind: "capture" });
          for (const vws of viewerSockets) {
            if (vws.readyState === WebSocket.OPEN) {
              vws.send(tag, () => {});
              vws.send(buf, { binary: true }, () => {});
            }
          }
        } else {
          broadcastFrame(buf);
        }
      }
      return;
    }
    try {
      const msg = JSON.parse(data.toString("utf8"));
      if (msg.type === "preview_next") {
        nextBinaryIsPreview = true;
      } else if (msg.type === "capture_next") {
        nextBinaryIsCapture = true;
      } else if (msg.type === "stage") {
        latestStatus = {
          ...latestStatus,
          cam_stage: msg.stage || "idle",
          cam_stage_msg: msg.msg || "",
          stage_seq: msg.stage_seq || (latestStatus.stage_seq || 0) + 1,
          cam_too_dark: Boolean(msg.too_dark),
          cam_retry: msg.retry || 0,
          cam_brightness: msg.brightness !== undefined ? msg.brightness : latestStatus.cam_brightness
        };
        const outTxt = JSON.stringify(msg);
        for (const vws of viewerSockets) {
          if (vws.readyState === WebSocket.OPEN) vws.send(outTxt, () => {});
        }
      } else if (msg.type === "status" && msg.data) {
        latestStatus = { ...latestStatus, ...msg.data, esp_online: true };
      } else if (msg.type === "ack" && msg.id && pendingCmds.has(msg.id)) {
        const p = pendingCmds.get(msg.id);
        clearTimeout(p.timer);
        pendingCmds.delete(msg.id);
        p.resolve(msg);
      }
    } catch (e) {}
  });

  ws.on("close", () => {
    if (espSocket === ws) {
      espSocket = null;
      espStreamActive = false;
      latestStatus.esp_online = false;
      latestStatus.streaming = false;
      latestStatus.stream_fps = 0;
      measuredFps = 0;
      console.log("[ESP] ESP32-S3 CAM da ngat ket noi.");
    }
  });

  // Kiểm tra ngay xem có người đang mở web chờ xem không
  setTimeout(syncEspStreamState, 200);
});

wssView.on("connection", (ws) => {
  viewerSockets.add(ws);
  syncEspStreamState();
  if (latestFrame && ws.readyState === WebSocket.OPEN) {
    ws.send(latestFrame, { binary: true }, () => {});
  }
  ws.on("close", () => {
    viewerSockets.delete(ws);
    syncEspStreamState();
  });
  ws.on("error", () => {
    viewerSockets.delete(ws);
    syncEspStreamState();
  });
});

server.listen(PORT, () => {
  diary.start(log3d).catch(e=>console.warn('Diary unavailable',e.code));
  console.log(`Khu Vuon Cam Relay running on port ${PORT}`);
});
