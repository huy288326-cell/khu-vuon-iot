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

let espSocket = null;
let espConnectedAt = 0;
let latestFrame = null;
let latestCapture = null;
let nextBinaryIsCapture = false;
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

  if (pathname === "/frame" || pathname === "/capture") {
    if (pathname === "/frame") {
      lastFramePullAt = Date.now();
      syncEspStreamState();
    }
    const imgBuf = pathname === "/capture" ? (latestCapture || latestFrame) : latestFrame;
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

  // Các lệnh POST điều khiển ESP32-S3 từ xa
  if (req.method === "POST") {
    try {
      let cmdObj = null;
      let timeoutMs = 15000;
      if (pathname === "/detect") {
        const resArg = parsed.searchParams.get("res");
        cmdObj = resArg ? { cmd: "detect", res: resArg } : { cmd: "detect" };
        timeoutMs = 70000;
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
        if (nextBinaryIsCapture) {
          nextBinaryIsCapture = false;
          latestCapture = buf;
          latestFrame = buf;
          latestFrameAt = Date.now();
          console.log(`[ESP] Da nhan anh chup do phan giai cao: ${(buf.length / 1024).toFixed(1)} KB`);
        } else {
          broadcastFrame(buf);
        }
      }
      return;
    }
    try {
      const msg = JSON.parse(data.toString("utf8"));
      if (msg.type === "capture_next") {
        nextBinaryIsCapture = true;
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
  console.log(`Khu Vuon Cam Relay running on port ${PORT}`);
});
