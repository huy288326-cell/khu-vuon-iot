/**
 * garden-materials.js
 * Procedural PBR CanvasTexture materials for the 3D Smart Garden diorama.
 * Every sliceable material uses side: THREE.DoubleSide, clipShadows: true,
 * and shares the caller-supplied clippingPlanes array so multi-axis
 * cross-sections never flicker or recompile shaders.
 */

import * as THREE from "three";

// Deterministic PRNG so textures look crisp & repeatable across reloads.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  return { canvas, ctx };
}

function makeTexture(canvas, { repeatX = 1, repeatY = 1, srgb = true, anisotropy = 8 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = repeatX > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeatY > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (repeatX > 1 || repeatY > 1) tex.repeat.set(repeatX, repeatY);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createWoodTextures(seed = 11) {
  const rng = mulberry32(seed);
  const { canvas: c, ctx } = makeCanvas(512, 512);
  const { canvas: b, ctx: bctx } = makeCanvas(512, 512);

  ctx.fillStyle = "#6e472b";
  ctx.fillRect(0, 0, 512, 512);
  bctx.fillStyle = "#808080";
  bctx.fillRect(0, 0, 512, 512);

  const planks = 4;
  const ph = 512 / planks;
  for (let p = 0; p < planks; p++) {
    const y0 = p * ph;
    const toneShift = (rng() - 0.5) * 26;
    const r = Math.round(108 + toneShift);
    const g = Math.round(70 + toneShift * 0.72);
    const bl = Math.round(42 + toneShift * 0.5);
    ctx.fillStyle = `rgb(${r},${g},${bl})`;
    ctx.fillRect(0, y0, 512, ph);

    // Subtle wood grain waves
    for (let i = 0; i < 65; i++) {
      const gy = y0 + rng() * ph;
      const alpha = 0.06 + rng() * 0.14;
      const dark = rng() > 0.4;
      ctx.strokeStyle = dark
        ? `rgba(38,21,10,${alpha})`
        : `rgba(176,125,82,${alpha * 0.7})`;
      ctx.lineWidth = 1 + rng() * 2.2;
      ctx.beginPath();
      const freq = 0.008 + rng() * 0.012;
      const phase = rng() * Math.PI * 2;
      const amp = 1.5 + rng() * 4;
      for (let x = 0; x <= 512; x += 16) {
        const yy = gy + Math.sin(x * freq + phase) * amp;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();

      bctx.strokeStyle = dark ? `rgba(40,40,40,${alpha * 1.4})` : `rgba(210,210,210,${alpha})`;
      bctx.lineWidth = ctx.lineWidth;
      bctx.beginPath();
      for (let x = 0; x <= 512; x += 16) {
        const yy = gy + Math.sin(x * freq + phase) * amp;
        if (x === 0) bctx.moveTo(x, yy);
        else bctx.lineTo(x, yy);
      }
      bctx.stroke();
    }

    // Small knot occasionally
    if (rng() > 0.35) {
      const kx = 60 + rng() * 392;
      const ky = y0 + 22 + rng() * (ph - 44);
      const grad = ctx.createRadialGradient(kx, ky, 2, kx, ky, 22);
      grad.addColorStop(0, "rgba(35,19,9,0.7)");
      grad.addColorStop(0.55, "rgba(70,42,20,0.28)");
      grad.addColorStop(1, "rgba(70,42,20,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(kx, ky, 24, 10, (rng() - 0.5) * 0.25, 0, Math.PI * 2);
      ctx.fill();
    }

    // Plank seam
    ctx.fillStyle = "rgba(24,13,6,0.78)";
    ctx.fillRect(0, y0, 512, 3);
    bctx.fillStyle = "#181818";
    bctx.fillRect(0, y0, 512, 3);
  }

  return {
    map: makeTexture(c, { repeatX: 2, repeatY: 1, srgb: true }),
    bumpMap: makeTexture(b, { repeatX: 2, repeatY: 1, srgb: false }),
  };
}

function createBrushedMetalTextures(baseHex = "#b8c4c9", seed = 23) {
  const rng = mulberry32(seed);
  const { canvas: c, ctx } = makeCanvas(256, 256);
  const { canvas: r, ctx: rctx } = makeCanvas(256, 256);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);
  rctx.fillStyle = "#6a6a6a";
  rctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y++) {
    const shade = (rng() - 0.5) * 24;
    ctx.fillStyle = shade > 0 ? `rgba(255,255,255,${shade / 255})` : `rgba(0,0,0,${-shade / 255})`;
    ctx.fillRect(0, y, 256, 1);
    const rv = Math.round(92 + (rng() - 0.5) * 44);
    rctx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rctx.fillRect(0, y, 256, 1);
  }
  return {
    map: makeTexture(c, { repeatX: 2, repeatY: 2, srgb: true }),
    roughnessMap: makeTexture(r, { repeatX: 2, repeatY: 2, srgb: false }),
  };
}

function createSoilStratumTexture(mode = "top", seed = 31) {
  const rng = mulberry32(seed);
  const { canvas: c, ctx } = makeCanvas(512, 512);
  const { canvas: b, ctx: bctx } = makeCanvas(512, 512);

  if (mode === "top") {
    ctx.fillStyle = "#3a2719";
    ctx.fillRect(0, 0, 512, 512);
    bctx.fillStyle = "#707070";
    bctx.fillRect(0, 0, 512, 512);
    // Furrow bands
    for (let y = 0; y < 512; y++) {
      const wave = Math.sin((y / 512) * Math.PI * 10);
      ctx.fillStyle = wave > 0 ? `rgba(22,14,8,${wave * 0.22})` : `rgba(92,64,40,${-wave * 0.14})`;
      ctx.fillRect(0, y, 512, 1);
      const bv = Math.round(128 + wave * 34);
      bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bctx.fillRect(0, y, 512, 1);
    }
    // Organic humus granules & tiny mulch flecks
    for (let i = 0; i < 4200; i++) {
      const x = rng() * 512;
      const y = rng() * 512;
      const sz = 0.8 + rng() * 3.4;
      const pick = rng();
      if (pick < 0.12) ctx.fillStyle = `rgba(116,84,54,${0.4 + rng() * 0.35})`;
      else if (pick < 0.16) ctx.fillStyle = `rgba(88,118,62,${0.32 + rng() * 0.28})`;
      else if (pick < 0.2) ctx.fillStyle = `rgba(198,184,158,${0.3 + rng() * 0.2})`;
      else ctx.fillStyle = `rgba(${25 + rng() * 38},${16 + rng() * 24},${9 + rng() * 16},${0.55 + rng() * 0.35})`;
      ctx.beginPath();
      ctx.arc(x, y, sz, 0, Math.PI * 2);
      ctx.fill();
      const bval = Math.round(45 + rng() * 185);
      bctx.fillStyle = `rgb(${bval},${bval},${bval})`;
      bctx.fillRect(x, y, sz, sz);
    }
  } else if (mode === "roots") {
    ctx.fillStyle = "#523824";
    ctx.fillRect(0, 0, 512, 512);
    bctx.fillStyle = "#7a7a7a";
    bctx.fillRect(0, 0, 512, 512);
    // Clumps of loamy clay + mineral flecks
    for (let i = 0; i < 3200; i++) {
      const x = rng() * 512;
      const y = rng() * 512;
      const sz = 1.2 + rng() * 5;
      const p = rng();
      if (p < 0.18) ctx.fillStyle = `rgba(135,98,64,${0.35 + rng() * 0.3})`;
      else if (p < 0.23) ctx.fillStyle = `rgba(182,162,130,${0.32 + rng() * 0.25})`;
      else ctx.fillStyle = `rgba(${48 + rng() * 44},${32 + rng() * 26},${18 + rng() * 18},${0.5 + rng() * 0.35})`;
      ctx.beginPath();
      ctx.arc(x, y, sz, 0, Math.PI * 2);
      ctx.fill();
      const bval = Math.round(55 + rng() * 170);
      bctx.fillStyle = `rgb(${bval},${bval},${bval})`;
      bctx.beginPath();
      bctx.arc(x, y, sz * 0.9, 0, Math.PI * 2);
      bctx.fill();
    }
    // Delicate root filaments across layer cross-section
    for (let r = 0; r < 68; r++) {
      let x = rng() * 512;
      let y = rng() * 260;
      ctx.strokeStyle = `rgba(218,195,148,${0.48 + rng() * 0.36})`;
      ctx.lineWidth = 1.2 + rng() * 2.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 0; s < 10; s++) {
        x += (rng() - 0.5) * 44;
        y += 14 + rng() * 28;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  } else {
    // Drainage gravel / volcanic rock / LECA clay balls
    ctx.fillStyle = "#303335";
    ctx.fillRect(0, 0, 512, 512);
    bctx.fillStyle = "#303030";
    bctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 640; i++) {
      const x = rng() * 512;
      const y = rng() * 512;
      const rx = 5 + rng() * 14;
      const ry = 4 + rng() * 11;
      const rot = rng() * Math.PI;
      const kind = rng();
      let baseR, baseG, baseB;
      if (kind < 0.28) {
        // terracotta LECA clay ball
        baseR = 132 + rng() * 34;
        baseG = 72 + rng() * 24;
        baseB = 50 + rng() * 18;
      } else if (kind < 0.62) {
        // basalt grey gravel
        const g = 70 + rng() * 44;
        baseR = g; baseG = g + 2; baseB = g + 4;
      } else {
        // warm river pebble
        baseR = 108 + rng() * 38;
        baseG = 102 + rng() * 32;
        baseB = 90 + rng() * 28;
      }
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      const grad = ctx.createRadialGradient(-rx * 0.25, -ry * 0.25, 1, 0, 0, Math.max(rx, ry));
      grad.addColorStop(0, `rgb(${Math.min(255, baseR + 40)},${Math.min(255, baseG + 36)},${Math.min(255, baseB + 32)})`);
      grad.addColorStop(0.75, `rgb(${baseR},${baseG},${baseB})`);
      grad.addColorStop(1, `rgb(${Math.max(0, baseR - 42)},${Math.max(0, baseG - 40)},${Math.max(0, baseB - 38)})`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      bctx.save();
      bctx.translate(x, y);
      bctx.rotate(rot);
      const bg = bctx.createRadialGradient(0, 0, 1, 0, 0, Math.max(rx, ry));
      bg.addColorStop(0, "#ffffff");
      bg.addColorStop(1, "#222222");
      bctx.fillStyle = bg;
      bctx.beginPath();
      bctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      bctx.fill();
      bctx.restore();
    }
  }

  return {
    map: makeTexture(c, { repeatX: 2, repeatY: 1, srgb: true }),
    bumpMap: makeTexture(b, { repeatX: 2, repeatY: 1, srgb: false }),
  };
}

function createPolycarbonateTexture() {
  const { canvas, ctx } = makeCanvas(512, 512);
  ctx.fillStyle = "rgba(182, 236, 232, 0.28)";
  ctx.fillRect(0, 0, 512, 512);
  // Twin-wall internal ribs
  for (let x = 0; x < 512; x += 24) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
    ctx.fillRect(x, 0, 2, 512);
    ctx.fillStyle = "rgba(52, 211, 153, 0.14)";
    ctx.fillRect(x + 2, 0, 4, 512);
  }
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, "rgba(255,255,255,0.22)");
  grad.addColorStop(0.5, "rgba(56,189,248,0.06)");
  grad.addColorStop(1, "rgba(52,211,153,0.16)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);
  return makeTexture(canvas, { repeatX: 2, repeatY: 1, srgb: true });
}

function createNpkPcbTexture(isBack = false) {
  const { canvas, ctx } = makeCanvas(1024, 768);
  // Soldermask green
  ctx.fillStyle = isBack ? "#084c2e" : "#0b613b";
  ctx.fillRect(0, 0, 1024, 768);

  // Subtle copper ground pour hatch
  ctx.fillStyle = isBack ? "rgba(38,145,92,0.25)" : "rgba(34,132,86,0.2)";
  ctx.fillRect(28, 28, 968, 712);

  // White silkscreen border
  ctx.strokeStyle = "rgba(240,253,244,0.88)";
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, 988, 732);

  // Mounting hole corner fiducials
  const holes = [[42, 42], [982, 42], [42, 726], [982, 726]];
  for (const [hx, hy] of holes) {
    ctx.fillStyle = "#d9b45a";
    ctx.beginPath();
    ctx.arc(hx, hy, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#082819";
    ctx.beginPath();
    ctx.arc(hx, hy, 12, 0, Math.PI * 2);
    ctx.fill();
  }

  // Copper routing traces (front bright emerald-gold, back bright sky-copper)
  const traceColor = isBack ? "#34b374" : "#22c55e";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const drawTrace = (pts, width = 8, color = traceColor) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.stroke();
  };

  if (!isBack) {
    // Signal traces connecting ESP32-C3 -> ADS1115 -> MCP6002 -> BPW34 -> 3 LEDs
    drawTrace([[250, 220], [420, 220], [470, 270], [640, 270]], 7, "#38d986");
    drawTrace([[250, 260], [390, 260], [440, 310], [640, 310]], 7, "#38d986");
    drawTrace([[250, 340], [360, 340], [360, 500], [500, 500]], 8, "#fbbf24");
    drawTrace([[250, 390], [320, 390], [320, 560], [470, 560]], 8, "#60a5fa");
    drawTrace([[250, 440], [280, 440], [280, 610], [470, 610]], 8, "#fb7185");
    drawTrace([[540, 540], [640, 540], [720, 460], [720, 360]], 6, "#5eead4");
    drawTrace([[580, 580], [780, 580], [860, 500], [860, 380]], 6, "#5eead4");
    // Power bus 3V3 & GND thick traces
    drawTrace([[120, 670], [900, 670]], 16, "#eab308");
    drawTrace([[120, 100], [880, 100]], 14, "#15803d");
    drawTrace([[120, 100], [120, 670]], 14, "#15803d");
    drawTrace([[900, 100], [900, 670]], 14, "#eab308");

    // Silkscreen module outlines
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 6]);
    ctx.strokeRect(86, 150, 210, 330);   // ESP32-C3 zone
    ctx.strokeRect(610, 150, 240, 230);  // ADS1115 zone
    ctx.strokeRect(435, 445, 195, 175);  // MCP6002 TIA zone
    ctx.strokeRect(700, 440, 175, 180);  // BPW34 / optical port
    ctx.setLineDash([]);

    // Gold plated header pads
    const padRow = (x, y0, count, step) => {
      for (let i = 0; i < count; i++) {
        const y = y0 + i * step;
        ctx.fillStyle = "#e0bd62";
        ctx.beginPath();
        ctx.arc(x, y, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#08291a";
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    padRow(105, 185, 8, 36);
    padRow(275, 185, 8, 36);
    padRow(628, 185, 10, 18);
    padRow(830, 185, 10, 18);

    // Clear Vietnamese & engineering silkscreen typography
    ctx.fillStyle = "#f0fdf4";
    ctx.font = "bold 36px system-ui, sans-serif";
    ctx.fillText("NPK 7×9 OPTICAL PCB", 315, 76);
    ctx.font = "bold 24px monospace";
    ctx.fillStyle = "#bbf7d0";
    ctx.fillText("ESP32-C3", 128, 140);
    ctx.fillText("ADS1115", 666, 140);
    ctx.fillText("MCP6002", 472, 434);
    ctx.fillText("BPW34", 740, 430);
    ctx.font = "bold 19px monospace";
    ctx.fillStyle = "#fef08a";
    ctx.fillText("470nm   625nm   890nm", 140, 650);
    ctx.fillStyle = "rgba(240,253,244,0.8)";
    ctx.fillText("THPT VINH XUÂN • NHÓM 2 • 12B6 • REV 2.4", 295, 725);
    ctx.fillText("SDA  SCL  3V3  GND", 612, 650);
  } else {
    // Back copper routing + power plane buses
    drawTrace([[100, 160], [920, 160]], 20, "#f59e0b");
    drawTrace([[100, 620], [920, 620]], 22, "#38bdf8");
    for (let i = 0; i < 8; i++) {
      drawTrace([[150 + i * 95, 160], [150 + i * 95, 420], [210 + i * 80, 620]], 8, "#22c55e");
    }
    ctx.fillStyle = "rgba(240,253,244,0.85)";
    ctx.font = "bold 28px monospace";
    ctx.fillText("BOTTOM COPPER LAYER • GND/PWR PLANE", 190, 395);
    ctx.font = "bold 20px monospace";
    ctx.fillStyle = "#fde68a";
    ctx.fillText("NPK 7x9  |  2-LAYER FR4  |  1.6mm", 295, 445);
  }

  // Vias
  const rng = mulberry32(isBack ? 99 : 77);
  for (let i = 0; i < 65; i++) {
    const vx = 70 + rng() * 880;
    const vy = 70 + rng() * 620;
    ctx.fillStyle = "#e4c269";
    ctx.beginPath();
    ctx.arc(vx, vy, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#08291a";
    ctx.beginPath();
    ctx.arc(vx, vy, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  return makeTexture(canvas, { srgb: true });
}

function createOledScreenCanvas() {
  const { canvas, ctx } = makeCanvas(512, 256);
  const draw = (state = {}) => {
    const elapsed = state.elapsed || 0;
    const status = value => value == null ? "--" : value ? "BẬT" : "TẮT";
    const pulse = 0.55 + 0.45 * Math.sin(elapsed * 4.2);

    ctx.fillStyle = "#020b12";
    ctx.fillRect(0, 0, 512, 256);

    // OLED yellow top header band (classic SSD1306 dual-color)
    ctx.fillStyle = "#facc15";
    ctx.font = "bold 24px monospace";
    ctx.fillText("KHU VƯỜN THÔNG MINH", 16, 36);
    ctx.fillStyle = state.rain ? "#38bdf8" : "#34d399";
    ctx.beginPath();
    ctx.arc(478, 28, 9, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(14, 48);
    ctx.lineTo(498, 48);
    ctx.stroke();

    // OLED cyan data rows
    ctx.fillStyle = "#38bdf8";
    ctx.font = "bold 26px monospace";
    ctx.fillText("MÁI CHE   " + (state.roof || "--"), 18, 98);
    ctx.fillText("PHUN SƯƠNG   " + status(state.mist), 18, 151);
    ctx.fillText("ĐÈN UV   " + status(state.light), 18, 204);

    // Subtle heartbeat bar
    ctx.fillStyle = `rgba(56,189,248,${pulse.toFixed(2)})`;
    ctx.fillRect(420, 206, 72, 16);
  };
  draw();
  const texture = makeTexture(canvas, { srgb: true });
  return { texture, draw };
}

function createVoiceTftCanvas() {
  const { canvas, ctx } = makeCanvas(512, 384);
  const draw = (state = {}) => {
    const t = state.elapsed || 0;
    const active = Boolean(state.voiceActive);

    const bg = ctx.createLinearGradient(0, 0, 0, 384);
    bg.addColorStop(0, "#041612");
    bg.addColorStop(1, "#020b09");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 384);

    // Outer subtle emerald frame
    ctx.strokeStyle = active ? "#34d399" : "#155e4b";
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, 492, 364);

    // Top status pill
    ctx.fillStyle = active ? "rgba(52,211,153,0.22)" : "rgba(255,255,255,0.08)";
    ctx.fillRect(148, 24, 216, 38);
    ctx.fillStyle = active ? "#34d399" : "#9fb8ad";
    ctx.font = "bold 21px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(active ? "● ĐANG LẮNG NGHE" : "HEY COCONUT", 256, 50);

    // Friendly expressive AI Coconut eyes
    const eyeY = 148;
    const blink = Math.sin(t * 0.9) > 0.97 ? 0.18 : 1;
    const eyeH = (active ? 54 : 44) * blink;
    const eyeGlow = active ? "#6ee7b7" : "#34d399";
    ctx.shadowColor = eyeGlow;
    ctx.shadowBlur = active ? 22 : 10;
    ctx.fillStyle = eyeGlow;

    ctx.beginPath();
    ctx.roundRect(142, eyeY - eyeH / 2, 72, eyeH, 22);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(298, eyeY - eyeH / 2, 72, eyeH, 22);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Eye catchlight
    if (blink > 0.5) {
      ctx.fillStyle = "#ecfdf5";
      ctx.beginPath();
      ctx.arc(166, eyeY - 10, 8, 0, Math.PI * 2);
      ctx.arc(322, eyeY - 10, 8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Animated voice waveform bars
    const bars = 20;
    const startX = 76;
    const gap = 18.8;
    for (let i = 0; i < bars; i++) {
      const centerDist = 1 - Math.abs((i - (bars - 1) / 2) / ((bars - 1) / 2));
      const amp = active
        ? (22 + 54 * centerDist) * (0.45 + 0.55 * Math.abs(Math.sin(t * 8.2 + i * 0.55)))
        : 8 + 12 * centerDist * (0.5 + 0.5 * Math.sin(t * 2.1 + i * 0.4));
      ctx.fillStyle = i % 2 === 0 ? (active ? "#34d399" : "#1f7a5e") : (active ? "#a3e635" : "#22687e");
      ctx.beginPath();
      ctx.roundRect(startX + i * gap, 260 - amp / 2, 11, amp, 5);
      ctx.fill();
    }

    // Vietnamese subtitle line
    ctx.fillStyle = active ? "#ecfdf5" : "#9fb8ad";
    ctx.font = "bold 24px system-ui, sans-serif";
    ctx.fillText(
      active ? "“Đang bật phun sương…”" : "Nhấn để trò chuyện AI",
      256,
      340
    );
    ctx.textAlign = "left";
  };
  draw();
  const texture = makeTexture(canvas, { srgb: true });
  return { texture, draw };
}

function createRainSensorTexture() {
  const { canvas, ctx } = makeCanvas(256, 384);
  ctx.fillStyle = "#163a68";
  ctx.fillRect(0, 0, 256, 384);
  ctx.strokeStyle = "#f2c96b";
  ctx.lineWidth = 10;
  // Interdigitated comb pattern
  for (let i = 0; i < 8; i++) {
    const x = 22 + i * 28;
    if (i % 2 === 0) {
      ctx.beginPath();
      ctx.moveTo(x, 20);
      ctx.lineTo(x, 318);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(x, 66);
      ctx.lineTo(x, 364);
      ctx.stroke();
    }
  }
  ctx.fillStyle = "#d9b45a";
  ctx.fillRect(16, 14, 224, 18);
  ctx.fillRect(16, 352, 224, 18);
  // Label
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.font = "bold 18px monospace";
  ctx.fillText("MH-RD RAIN", 66, 30);
  return makeTexture(canvas, { srgb: true });
}

function createPlaqueTexture() {
  const { canvas, ctx } = makeCanvas(768, 192);
  const grad = ctx.createLinearGradient(0, 0, 768, 192);
  grad.addColorStop(0, "#062117");
  grad.addColorStop(1, "#0d3626");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 768, 192);
  ctx.strokeStyle = "#34d399";
  ctx.lineWidth = 6;
  ctx.strokeRect(10, 10, 748, 172);
  ctx.textAlign = "center";
  ctx.fillStyle = "#a3e635";
  ctx.font = "bold 28px system-ui, sans-serif";
  ctx.fillText("TRƯỜNG THPT VINH XUÂN", 384, 64);
  ctx.fillStyle = "#ecfdf5";
  ctx.font = "bold 44px system-ui, sans-serif";
  ctx.fillText("KHU VƯỜN THÔNG MINH", 384, 118);
  ctx.fillStyle = "#6ee7b7";
  ctx.font = "bold 24px system-ui, sans-serif";
  ctx.fillText("NHÓM 2 • LỚP 12B6 • 2026 – 2027", 384, 160);
  ctx.textAlign = "left";
  return makeTexture(canvas, { srgb: true });
}

function createTankScaleTexture() {
  const { canvas, ctx } = makeCanvas(512, 512);
  ctx.clearRect(0, 0, 512, 512);
  ctx.strokeStyle = "rgba(236, 253, 245, 0.72)";
  ctx.fillStyle = "rgba(236, 253, 245, 0.85)";
  ctx.lineWidth = 4;
  ctx.font = "bold 24px monospace";
  for (let i = 1; i <= 5; i++) {
    const y = 460 - i * 74;
    ctx.beginPath();
    ctx.moveTo(220, y);
    ctx.lineTo(290, y);
    ctx.stroke();
    ctx.fillText(`${i * 2}L`, 300, y + 8);
  }
  ctx.font = "bold 20px system-ui, sans-serif";
  ctx.fillStyle = "rgba(110, 231, 183, 0.82)";
  ctx.fillText("BÌNH PHUN SƯƠNG", 170, 54);
  return makeTexture(canvas, { srgb: true });
}

function createLeafTexture(withPestSpot = false) {
  const { canvas, ctx } = makeCanvas(256, 256);
  const grad = ctx.createLinearGradient(0, 256, 0, 0);
  grad.addColorStop(0, "#1d6328");
  grad.addColorStop(0.6, "#2c8a3a");
  grad.addColorStop(1, "#45ab4e");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  // Midrib & veins
  ctx.strokeStyle = "rgba(163, 230, 53, 0.45)";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(128, 256);
  ctx.lineTo(128, 12);
  ctx.stroke();
  ctx.lineWidth = 2.5;
  for (let i = 0; i < 6; i++) {
    const y = 215 - i * 32;
    ctx.beginPath();
    ctx.moveTo(128, y);
    ctx.quadraticCurveTo(82, y - 16, 24, y - 34);
    ctx.moveTo(128, y);
    ctx.quadraticCurveTo(174, y - 16, 232, y - 34);
    ctx.stroke();
  }

  if (withPestSpot) {
    // Subtle realistic leaf blight / pest lesion spot for AI camera detection
    const gx = 152;
    const gy = 104;
    const spot = ctx.createRadialGradient(gx, gy, 4, gx, gy, 42);
    spot.addColorStop(0, "rgba(62, 34, 14, 0.96)");
    spot.addColorStop(0.38, "rgba(138, 86, 28, 0.9)");
    spot.addColorStop(0.68, "rgba(214, 186, 46, 0.72)");
    spot.addColorStop(1, "rgba(70, 145, 58, 0)");
    ctx.fillStyle = spot;
    ctx.beginPath();
    ctx.ellipse(gx, gy, 44, 34, -0.25, 0, Math.PI * 2);
    ctx.fill();

    // Second tiny spot
    const spot2 = ctx.createRadialGradient(96, 152, 2, 96, 152, 18);
    spot2.addColorStop(0, "rgba(78, 46, 16, 0.92)");
    spot2.addColorStop(0.6, "rgba(202, 178, 54, 0.65)");
    spot2.addColorStop(1, "rgba(70, 145, 58, 0)");
    ctx.fillStyle = spot2;
    ctx.beginPath();
    ctx.arc(96, 152, 18, 0, Math.PI * 2);
    ctx.fill();
  }

  return makeTexture(canvas, { srgb: true });
}

function createSpeakerGrilleTexture() {
  const { canvas, ctx } = makeCanvas(256, 256);
  ctx.fillStyle = "#121a17";
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = "#040807";
  for (let y = 12; y < 256; y += 16) {
    const offset = ((y / 16) | 0) % 2 === 0 ? 0 : 8;
    for (let x = 8 + offset; x < 256; x += 16) {
      ctx.beginPath();
      ctx.arc(x, y, 4.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return makeTexture(canvas, { repeatX: 1, repeatY: 1, srgb: true });
}

function createPerfboardTexture(seed = 101) {
  const rng = mulberry32(seed);
  const { canvas, ctx } = makeCanvas(512, 512);
  ctx.fillStyle = "#115e38";
  ctx.fillRect(0, 0, 512, 512);
  // Subtle white border silkscreen
  ctx.strokeStyle = "rgba(240,253,244,0.6)";
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, 492, 492);
  // Grid of copper perforated solder pads (classic green perfboard)
  const step = 20;
  for (let y = 26; y <= 486; y += step) {
    for (let x = 26; x <= 486; x += step) {
      ctx.fillStyle = "#d9c27e";
      ctx.beginPath();
      ctx.arc(x, y, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#082919";
      ctx.beginPath();
      ctx.arc(x, y, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // A few solder bridges / tin traces
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 5;
  for (let i = 0; i < 18; i++) {
    const gx = 26 + Math.floor(rng() * 18) * step;
    const gy = 26 + Math.floor(rng() * 18) * step;
    ctx.beginPath();
    ctx.moveTo(gx, gy);
    if (rng() > 0.5) ctx.lineTo(gx + step * (1 + Math.floor(rng() * 3)), gy);
    else ctx.lineTo(gx, gy + step * (1 + Math.floor(rng() * 3)));
    ctx.stroke();
  }
  return makeTexture(canvas, { srgb: true });
}

function createPlasticSheetTexture() {
  const rng = mulberry32(137);
  const { canvas, ctx } = makeCanvas(512, 512);
  const { canvas: b, ctx: bctx } = makeCanvas(512, 512);
  ctx.fillStyle = "rgba(232, 242, 246, 0.36)";
  ctx.fillRect(0, 0, 512, 512);
  bctx.fillStyle = "#808080";
  bctx.fillRect(0, 0, 512, 512);

  // Soft diagonal crinkled PE film highlights & creases
  for (let i = 0; i < 28; i++) {
    const x0 = rng() * 512;
    const y0 = rng() * 512;
    const len = 80 + rng() * 220;
    const ang = -0.35 + (rng() - 0.5) * 0.9;
    const x1 = x0 + Math.cos(ang) * len;
    const y1 = y0 + Math.sin(ang) * len;
    const bright = rng() > 0.4;
    ctx.strokeStyle = bright ? "rgba(255,255,255,0.28)" : "rgba(180,205,215,0.20)";
    ctx.lineWidth = 4 + rng() * 10;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo((x0 + x1) * 0.5 + (rng() - 0.5) * 28, (y0 + y1) * 0.5 + (rng() - 0.5) * 28, x1, y1);
    ctx.stroke();

    bctx.strokeStyle = bright ? "rgba(225,225,225,0.5)" : "rgba(50,50,50,0.45)";
    bctx.lineWidth = 6 + rng() * 12;
    bctx.lineCap = "round";
    bctx.beginPath();
    bctx.moveTo(x0, y0);
    bctx.quadraticCurveTo((x0 + x1) * 0.5, (y0 + y1) * 0.5, x1, y1);
    bctx.stroke();
  }
  return {
    map: makeTexture(canvas, { repeatX: 1, repeatY: 1, srgb: true }),
    bumpMap: makeTexture(b, { repeatX: 1, repeatY: 1, srgb: false }),
  };
}

function createBuckDisplayTexture() {
  const { canvas, ctx } = makeCanvas(256, 128);
  ctx.fillStyle = "#080c14";
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = "#1e293b";
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 248, 120);
  // Crisp glowing blue 7-segment style voltage readout "12.0"
  ctx.fillStyle = "#38bdf8";
  ctx.shadowColor = "#38bdf8";
  ctx.shadowBlur = 16;
  ctx.font = "bold 76px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("12.0", 122, 68);
  ctx.shadowBlur = 0;
  ctx.font = "bold 20px monospace";
  ctx.fillStyle = "#7dd3fc";
  ctx.fillText("V", 226, 78);
  return makeTexture(canvas, { srgb: true });
}

function createAbsWhiteTexture(seed = 173) {
  const rng = mulberry32(seed);
  const { canvas, ctx } = makeCanvas(512, 512);
  ctx.fillStyle = "#e8ece9";
  ctx.fillRect(0, 0, 512, 512);
  // Very subtle matte injection-molded / cut-sheet ABS texture
  for (let i = 0; i < 1200; i++) {
    const x = rng() * 512;
    const y = rng() * 512;
    const v = 222 + Math.floor(rng() * 24);
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 1},0.32)`;
    ctx.fillRect(x, y, 2 + rng() * 4, 2 + rng() * 4);
  }
  return makeTexture(canvas, { repeatX: 2, repeatY: 2, srgb: true });
}

function createJarLabelTexture() {
  const { canvas, ctx } = makeCanvas(512, 256);
  ctx.fillStyle = "#f2c938";
  ctx.fillRect(0, 0, 512, 256);
  ctx.fillStyle = "#b45309";
  ctx.fillRect(0, 0, 512, 16);
  ctx.fillRect(0, 240, 512, 16);
  ctx.fillStyle = "#7c2d12";
  ctx.font = "bold 34px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("BÌNH CHỨA NƯỚC", 256, 74);
  ctx.fillStyle = "#14532d";
  ctx.font = "bold 46px system-ui, sans-serif";
  ctx.fillText("PHUN SƯƠNG", 256, 134);
  ctx.fillStyle = "#451a03";
  ctx.font = "bold 20px monospace";
  ctx.fillText("500–750mL • SIÊU ÂM 4 KÊNH", 256, 184);
  // Subtle barcode lines
  ctx.fillStyle = "#1c1917";
  for (let i = 0; i < 24; i++) {
    ctx.fillRect(156 + i * 8, 200, (i % 3 === 0 ? 4 : 2), 28);
  }
  return makeTexture(canvas, { srgb: true });
}

function createSolderPcbTexture(baseColor = "#0f3d29", seed = 55) {
  const rng = mulberry32(seed);
  const { canvas, ctx } = makeCanvas(256, 256);
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = "rgba(110, 231, 183, 0.25)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 24; i++) {
    const x = rng() * 256;
    const y = rng() * 256;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rng() - 0.5) * 90, y);
    ctx.lineTo(x + (rng() - 0.5) * 90, y + (rng() - 0.5) * 90);
    ctx.stroke();
  }
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = "#d9b45a";
    ctx.beginPath();
    ctx.arc(16 + rng() * 224, 16 + rng() * 224, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  return makeTexture(canvas, { srgb: true });
}

export function createGardenMaterials(clippingPlanes = []) {
  const baseClip = {
    clippingPlanes,
    clipShadows: true,
    side: THREE.DoubleSide,
  };

  const woodTex = createWoodTextures(11);
  const aluTex = createBrushedMetalTextures("#b8c7c4", 23);
  const darkAluTex = createBrushedMetalTextures("#2b3634", 29);
  const soilTopTex = createSoilStratumTexture("top", 31);
  const soilRootTex = createSoilStratumTexture("roots", 43);
  const soilDrainTex = createSoilStratumTexture("drainage", 61);
  const polyTex = createPolycarbonateTexture();
  const npkFrontTex = createNpkPcbTexture(false);
  const npkBackTex = createNpkPcbTexture(true);
  const rainTex = createRainSensorTexture();
  const plaqueTex = createPlaqueTexture();
  const tankScaleTex = createTankScaleTexture();
  const leafTex = createLeafTexture(false);
  const pestLeafTex = createLeafTexture(true);
  const grilleTex = createSpeakerGrilleTexture();
  const pcbGenericGreen = createSolderPcbTexture("#0f4f32", 55);
  const pcbGenericDark = createSolderPcbTexture("#1a262a", 67);
  const pcbBlue = createSolderPcbTexture("#113c88", 83);
  const pcbPurple = createSolderPcbTexture("#4b206e", 91);
  const perfboardTex = createPerfboardTexture(101);
  const plasticSheetTex = createPlasticSheetTexture();
  const buckDispTex = createBuckDisplayTexture();
  const absWhiteTex = createAbsWhiteTexture(173);
  const jarLabelTex = createJarLabelTexture();

  const oledScreen = createOledScreenCanvas();
  const voiceTft = createVoiceTftCanvas();

  const materials = {
    // Structural
    wood: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: woodTex.map,
      bumpMap: woodTex.bumpMap,
      bumpScale: 0.018,
      roughness: 0.78,
      metalness: 0.04,
    }),
    woodCut: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x8b5a34,
      roughness: 0.85,
      metalness: 0.02,
    }),
    absWhite: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: absWhiteTex,
      color: 0xf1f5f3,
      roughness: 0.48,
      metalness: 0.04,
    }),
    absOffWhite: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xd9e0dd,
      roughness: 0.54,
      metalness: 0.04,
    }),
    cardboard: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x9e7a52,
      roughness: 0.92,
      metalness: 0.0,
    }),
    perfboard: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: perfboardTex,
      roughness: 0.42,
      metalness: 0.16,
    }),
    plasticSheet: new THREE.MeshPhysicalMaterial({
      ...baseClip,
      map: plasticSheetTex.map,
      bumpMap: plasticSheetTex.bumpMap,
      bumpScale: 0.018,
      color: 0xe6f2f6,
      transparent: true,
      opacity: 0.44,
      roughness: 0.22,
      metalness: 0.02,
      depthWrite: false,
    }),
    buckDisplay: new THREE.MeshBasicMaterial({
      ...baseClip,
      map: buckDispTex,
    }),
    switchWhite: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xf6f8f7,
      roughness: 0.35,
      metalness: 0.05,
    }),
    beltBlack: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x15181a,
      roughness: 0.82,
      metalness: 0.05,
    }),
    jarOrangeCap: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xf97316,
      roughness: 0.34,
      metalness: 0.04,
    }),
    jarYellowLabel: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: jarLabelTex,
      roughness: 0.48,
      metalness: 0.02,
    }),
    jstWhite: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xf1f5f9,
      roughness: 0.45,
      metalness: 0.02,
    }),
    ceramicCap: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xc2410c,
      roughness: 0.38,
      metalness: 0.05,
    }),
    resistorBlue: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x0284c7,
      roughness: 0.42,
      metalness: 0.08,
    }),
    relayRed: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xb91c1c,
      roughness: 0.44,
      metalness: 0.06,
    }),
    uvGrowStrip: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x7c6bff,
      emissive: 0x624bff,
      emissiveIntensity: 1.65,
      roughness: 0.2,
    }),
    redPwrLed: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xff3b3b,
      emissive: 0xff2222,
      emissiveIntensity: 2.2,
      roughness: 0.16,
    }),
    aluminum: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: aluTex.map,
      roughnessMap: aluTex.roughnessMap,
      roughness: 0.36,
      metalness: 0.86,
    }),
    darkMetal: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: darkAluTex.map,
      roughnessMap: darkAluTex.roughnessMap,
      roughness: 0.42,
      metalness: 0.82,
    }),
    steel: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xd0dadb,
      roughness: 0.24,
      metalness: 0.94,
    }),
    brass: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xd6a64c,
      roughness: 0.28,
      metalness: 0.92,
    }),
    copper: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xc97442,
      roughness: 0.32,
      metalness: 0.9,
    }),
    plaque: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: plaqueTex,
      roughness: 0.32,
      metalness: 0.25,
      emissive: 0x0b3526,
      emissiveIntensity: 0.35,
    }),

    // Soil strata
    soilTop: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: soilTopTex.map,
      bumpMap: soilTopTex.bumpMap,
      bumpScale: 0.032,
      roughness: 0.96,
      metalness: 0.0,
    }),
    soilRoots: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: soilRootTex.map,
      bumpMap: soilRootTex.bumpMap,
      bumpScale: 0.025,
      roughness: 0.92,
      metalness: 0.0,
    }),
    soilDrainage: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: soilDrainTex.map,
      bumpMap: soilDrainTex.bumpMap,
      bumpScale: 0.04,
      roughness: 0.9,
      metalness: 0.05,
    }),
    rootFiber: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xc9aa72,
      roughness: 0.88,
      metalness: 0.0,
    }),
    pebbleGrey: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x5c6466,
      roughness: 0.85,
      metalness: 0.06,
    }),
    pebbleClay: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x9b543a,
      roughness: 0.88,
      metalness: 0.02,
    }),
    drainPipe: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x6b7c85,
      roughness: 0.55,
      metalness: 0.15,
    }),

    // Enclosures & optics
    enclosureGray: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x3b4846,
      roughness: 0.52,
      metalness: 0.18,
    }),
    enclosureDark: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x16221f,
      roughness: 0.45,
      metalness: 0.25,
    }),
    enclosureCream: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xc6d1ce,
      roughness: 0.48,
      metalness: 0.1,
    }),
    smokyLid: new THREE.MeshPhysicalMaterial({
      ...baseClip,
      color: 0x8adbc4,
      transparent: true,
      opacity: 0.24,
      roughness: 0.12,
      metalness: 0.05,
      transmission: 0.1,
      depthWrite: false,
    }),
    polycarbonate: new THREE.MeshPhysicalMaterial({
      ...baseClip,
      map: polyTex,
      color: 0xaeeae2,
      transparent: true,
      opacity: 0.42,
      roughness: 0.16,
      metalness: 0.05,
      depthWrite: false,
    }),
    glassClear: new THREE.MeshPhysicalMaterial({
      ...baseClip,
      color: 0xdffef6,
      transparent: true,
      opacity: 0.28,
      roughness: 0.08,
      metalness: 0.1,
      depthWrite: false,
    }),
    ptfeWhite: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xf4f7f5,
      roughness: 0.62,
      metalness: 0.02,
      emissive: 0xdff5ec,
      emissiveIntensity: 0.06,
    }),
    ptfeInner: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xe6f0ec,
      roughness: 0.5,
      metalness: 0.0,
      emissive: 0x99d9c2,
      emissiveIntensity: 0.08,
    }),
    tankGlass: new THREE.MeshPhysicalMaterial({
      ...baseClip,
      color: 0x34d399,
      transparent: true,
      opacity: 0.26,
      roughness: 0.14,
      metalness: 0.08,
      depthWrite: false,
    }),
    tankScale: new THREE.MeshBasicMaterial({
      ...baseClip,
      map: tankScaleTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    }),
    water: new THREE.MeshPhysicalMaterial({
      ...baseClip,
      color: 0x0ea5e9,
      emissive: 0x054f5e,
      emissiveIntensity: 0.28,
      transparent: true,
      opacity: 0.64,
      roughness: 0.12,
      metalness: 0.08,
      depthWrite: false,
    }),
    siliconeTube: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xd4f1ef,
      transparent: true,
      opacity: 0.62,
      roughness: 0.35,
      metalness: 0.02,
    }),
    rubberBlack: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x161918,
      roughness: 0.9,
      metalness: 0.02,
    }),
    speakerGrille: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: grilleTex,
      roughness: 0.58,
      metalness: 0.45,
    }),

    // Electronics & PCBs
    npkPcbFront: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: npkFrontTex,
      roughness: 0.36,
      metalness: 0.25,
    }),
    npkPcbBack: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: npkBackTex,
      roughness: 0.38,
      metalness: 0.25,
    }),
    pcbGreen: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: pcbGenericGreen,
      roughness: 0.38,
      metalness: 0.22,
    }),
    pcbDark: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: pcbGenericDark,
      roughness: 0.38,
      metalness: 0.24,
    }),
    pcbBlue: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: pcbBlue,
      roughness: 0.36,
      metalness: 0.24,
    }),
    pcbPurple: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: pcbPurple,
      roughness: 0.36,
      metalness: 0.24,
    }),
    pcbBlack: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x12191c,
      roughness: 0.42,
      metalness: 0.2,
    }),
    chipBlack: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x14171a,
      roughness: 0.34,
      metalness: 0.16,
    }),
    rfShield: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xc5ced1,
      roughness: 0.28,
      metalness: 0.92,
    }),
    fpcOrange: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xd97724,
      roughness: 0.42,
      metalness: 0.25,
    }),
    dhtBlue: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x268ad1,
      roughness: 0.4,
      metalness: 0.08,
    }),
    rainPlate: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: rainTex,
      roughness: 0.34,
      metalness: 0.45,
      emissive: 0x063963,
      emissiveIntensity: 0.1,
    }),
    oledMat: new THREE.MeshBasicMaterial({
      ...baseClip,
      map: oledScreen.texture,
    }),
    voiceTftMat: new THREE.MeshBasicMaterial({
      ...baseClip,
      map: voiceTft.texture,
    }),
    ledEmerald: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x34d399,
      emissive: 0x34d399,
      emissiveIntensity: 0.85,
      roughness: 0.2,
    }),
    ledLime: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xa3e635,
      emissive: 0xa3e635,
      emissiveIntensity: 0.4,
      roughness: 0.2,
    }),
    ledAmber: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.4,
      roughness: 0.2,
    }),
    ledRed: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xfb7185,
      emissive: 0xfb7185,
      emissiveIntensity: 0.35,
      roughness: 0.2,
    }),
    ledCyan: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x38bdf8,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.55,
      roughness: 0.2,
    }),

    // NPK 3-wavelength optical LEDs & beams
    npk470Mat: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x3b82f6,
      emissive: 0x2563eb,
      emissiveIntensity: 0.65,
      roughness: 0.16,
    }),
    npk625Mat: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xf97316,
      emissive: 0xea580c,
      emissiveIntensity: 0.5,
      roughness: 0.16,
    }),
    npk890Mat: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xb91c1c,
      emissive: 0x991b1b,
      emissiveIntensity: 0.45,
      roughness: 0.16,
    }),

    // Foliage & produce
    stem: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x2c6e2f,
      roughness: 0.78,
      metalness: 0.0,
    }),
    leaf: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: leafTex,
      roughness: 0.58,
      metalness: 0.02,
    }),
    leafBright: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: leafTex,
      color: 0xbef264,
      roughness: 0.56,
      metalness: 0.02,
    }),
    leafPest: new THREE.MeshStandardMaterial({
      ...baseClip,
      map: pestLeafTex,
      roughness: 0.6,
      metalness: 0.02,
    }),
    tomatoRed: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xe11d48,
      roughness: 0.28,
      metalness: 0.04,
    }),
    tomatoGreen: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0x65a30d,
      roughness: 0.34,
      metalness: 0.04,
    }),
    chiliRed: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xdc2626,
      roughness: 0.24,
      metalness: 0.05,
    }),
    flowerYellow: new THREE.MeshStandardMaterial({
      ...baseClip,
      color: 0xfacc15,
      emissive: 0x5c4700,
      emissiveIntensity: 0.15,
      roughness: 0.52,
    }),
  };

  return {
    materials,
    dynamicTextures: {
      oledScreen,
      voiceTft,
    },
    dispose() {
      const seen = new Set();
      Object.values(materials).forEach((m) => {
        if (!m || seen.has(m)) return;
        seen.add(m);
        if (m.map) m.map.dispose();
        if (m.bumpMap) m.bumpMap.dispose();
        if (m.roughnessMap) m.roughnessMap.dispose();
        m.dispose();
      });
    },
  };
}
