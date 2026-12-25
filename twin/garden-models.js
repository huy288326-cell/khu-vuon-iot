/**
 * garden-models.js
 * Procedural CAD-grade 3D Smart Garden matching the REAL physical prototype:
 * - Left vertical electronics column (X:-1.52..-0.48, Y:0..1.02) capped by brown wood-grain lid
 * - Lower white stepped catch tray resting on Y=0 (Y:0..0.22), open & mostly empty with
 *   grey liner sheet, brown cardboard cap riser, and trace sand/soil dust
 * - TRUE OPEN PASS-THROUGH GAP (Y:0.22..0.60, X:-0.48..+1.28, Z:-0.88..+0.88) — completely
 *   see-through from front (+Z), back (-Z), right (+X), AND open front-center hole from top (+Y)!
 * - Cantilevered upper deck (Y:0.60..1.02) with stepped white rim, rear-right mini fan wing,
 *   rectangular side cutout window, shallow 3-tier soil bed inside rear half of upper deck,
 *   dangling twisted red/white wire + silicone tube + DS18B20 probe across the open gap
 * - Twin horizontal chrome linear rods protruding past BOTH walls + black GT2 belt + NEMA14 +
 *   translucent crinkled PE plastic sliding sheet
 * Preserves ALL 7 subsystemIds and ALL 34 exact partIds with DoubleSide + shared clippingPlanes.
 */

import * as THREE from "three";
import { createGardenMaterials } from "./garden-materials.js?v=school1";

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

function addMesh(parent, geo, mat, pos = [0, 0, 0], rot = [0, 0, 0], opts = {}) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(pos[0], pos[1], pos[2]);
  mesh.rotation.set(rot[0], rot[1], rot[2]);
  mesh.castShadow = opts.castShadow !== false;
  mesh.receiveShadow = opts.receiveShadow !== false;
  if (opts.noRaycast) mesh.userData.noRaycast = true;
  if (opts.name) mesh.name = opts.name;
  parent.add(mesh);
  return mesh;
}

function addBox(parent, w, h, d, mat, pos = [0, 0, 0], rot = [0, 0, 0], opts = {}) {
  return addMesh(parent, new THREE.BoxGeometry(w, h, d), mat, pos, rot, opts);
}

function addCyl(parent, rt, rb, h, segs, mat, pos = [0, 0, 0], rot = [0, 0, 0], opts = {}) {
  return addMesh(parent, new THREE.CylinderGeometry(rt, rb, h, segs), mat, pos, rot, opts);
}

function makeHollowBox(w, h, d, t, mat, opts = {}) {
  const g = new THREE.Group();
  const { openFront = false, openTop = false, openBack = false, openBottom = false } = opts;
  addBox(g, t, h, d, mat, [-w / 2 + t / 2, 0, 0]);
  addBox(g, t, h, d, mat, [w / 2 - t / 2, 0, 0]);
  if (!openBottom) addBox(g, w - 2 * t, t, d, mat, [0, -h / 2 + t / 2, 0]);
  if (!openTop) addBox(g, w - 2 * t, t, d, mat, [0, h / 2 - t / 2, 0]);
  const innerH = h - (openTop ? t : 2 * t);
  const innerY = openTop ? t / 2 : 0;
  if (!openBack) addBox(g, w - 2 * t, innerH, t, mat, [0, innerY, -d / 2 + t / 2]);
  if (!openFront) addBox(g, w - 2 * t, innerH, t, mat, [0, innerY, d / 2 - t / 2]);
  return g;
}

function createLeafGeometry(length = 0.22, width = 0.12, arch = 0.042) {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(width * 0.65, length * 0.22, width * 0.58, length * 0.72, 0, length);
  shape.bezierCurveTo(-width * 0.58, length * 0.72, -width * 0.65, length * 0.22, 0, 0);
  const geo = new THREE.ShapeGeometry(shape, 8);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const u = Math.max(0, Math.min(1, -z / length));
    const v = Math.abs(x) / (width * 0.5);
    pos.setY(i, Math.sin(u * Math.PI) * arch - u * u * arch * 0.65 + v * 0.01);
  }
  geo.computeVertexNormals();
  return geo;
}

function createPinRow(parent, count, pitch, matMetal, matPlastic, pos = [0, 0, 0], rot = [0, 0, 0]) {
  const g = new THREE.Group();
  g.position.set(pos[0], pos[1], pos[2]);
  g.rotation.set(rot[0], rot[1], rot[2]);
  addBox(g, count * pitch, 0.014, 0.014, matPlastic, [0, 0.007, 0]);
  const pinGeo = new THREE.BoxGeometry(0.004, 0.028, 0.004);
  for (let i = 0; i < count; i++) {
    const x = (i - (count - 1) / 2) * pitch;
    addMesh(g, pinGeo, matMetal, [x, 0.014, 0]);
  }
  parent.add(g);
  return g;
}

function addCable(parent, points, radius, mat) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  const geo = new THREE.TubeGeometry(curve, Math.max(12, points.length * 6), radius, 7, false);
  return addMesh(parent, geo, mat, [0, 0, 0], [0, 0, 0], { castShadow: false });
}

function tagSubtree(obj, partId, subsystemId) {
  obj.userData.partId = partId;
  obj.userData.subsystemId = subsystemId;
  obj.traverse((child) => {
    child.userData.partId = partId;
    child.userData.subsystemId = subsystemId;
  });
}

const SUBSYSTEM_IDS = [
  "structure-soil",
  "main-controller",
  "auto-roof",
  "mist-system",
  "npk-ec-probe",
  "ai-camera",
  "ai-voice",
];

const SYSTEM_EXPLODE = {
  "structure-soil": [0, -0.28, 0],
  "main-controller": [-0.88, 0.24, 0.62],
  "auto-roof": [0, 0.78, 0],
  "mist-system": [0.92, 0.22, -0.45],
  "npk-ec-probe": [0.22, 0.30, 0.85],
  "ai-camera": [0.78, 0.56, 0.45],
  "ai-voice": [0.95, 0.06, 0.65],
};

export function buildSmartGardenModel({ clippingPlanes = [] } = {}) {
  const { materials: M, dynamicTextures } = createGardenMaterials(clippingPlanes);
  const rng = mulberry32(202612);

  const rootGroup = new THREE.Group();
  rootGroup.name = "smart-garden-root";

  const subsystemGroups = new Map();
  for (const id of SUBSYSTEM_IDS) {
    const grp = new THREE.Group();
    grp.name = `sub-${id}`;
    grp.userData.subsystemId = id;
    rootGroup.add(grp);
    subsystemGroups.set(id, grp);
  }

  const partMap = new Map();

  function registerPart(partId, subsystemId, obj, subExplode = [0, 0, 0]) {
    const sysVec = SYSTEM_EXPLODE[subsystemId] || [0, 0, 0];
    obj.name = partId;
    obj.userData.partId = partId;
    obj.userData.subsystemId = subsystemId;
    obj.userData.basePosition = obj.position.clone();
    obj.userData.systemExplodeVec = new THREE.Vector3(sysVec[0], sysVec[1], sysVec[2]);
    obj.userData.subExplodeVec = new THREE.Vector3(subExplode[0], subExplode[1], subExplode[2]);
    tagSubtree(obj, partId, subsystemId);
    subsystemGroups.get(subsystemId).add(obj);
    partMap.set(partId, obj);
    return obj;
  }

  // Exact structural layout matching the 5 uploaded prototype photos:
  //   Left electronics column (solid Y:0..1.02): X [-1.52..-0.48], Z [-0.88..+0.88]
  //   Lower white catch tray (Y:0..0.22):        X [-0.48..+1.32], Z [-0.88..+1.06] (stepped front!)
  //   OPEN PASS-THROUGH GAP (empty!):            X [-0.48..+1.28], Y [0.22..0.60], Z [-0.88..+0.88]
  //   Upper cantilevered deck (Y:0.60..1.02):    X [-0.48..+1.36], Z [-0.88..+0.88]
  //     - Shallow 3-tier soil bed inside rear half of upper deck: X [-0.42..+0.96], Z [-0.80..-0.02], Y [0.62..0.86]
  //     - Front half of upper deck (Z: -0.02..+0.82) is COMPLETELY OPEN top-to-bottom down to lower tray!
  const wallT = 0.05;
  const elecLeft = -1.52;
  const elecRight = -0.48;
  const elecCX = (elecLeft + elecRight) / 2; // -1.00
  const elecW = elecRight - elecLeft; // 1.04

  const bayLeft = -0.48;
  const bayRight = 1.36;
  const bayCX = (bayLeft + bayRight) / 2; // +0.44
  const bayW = bayRight - bayLeft; // 1.84

  const boxZ0 = -0.88;
  const boxZ1 = 0.88;
  const boxD = boxZ1 - boxZ0; // 1.76
  const topY = 1.02;
  const deckBotY = 0.60; // Bottom of cantilevered upper deck -> OPEN GAP Y: 0.22..0.60!
  const trayTopY = 0.22; // Rim top of separate lower white catch tray

  // Soil trough occupies REAR half of upper cantilevered deck (Z: -0.80..-0.02),
  // leaving the front-center pass-through cavity (Z: -0.02..+0.82) genuinely see-through!
  const soilX0 = -0.42;
  const soilX1 = 0.96;
  const soilW = soilX1 - soilX0; // 1.38
  const soilCX = (soilX0 + soilX1) / 2; // +0.27
  const soilZ0 = -0.80;
  const soilZ1 = 0.00;
  const soilD = soilZ1 - soilZ0; // 0.80
  const soilCZ = (soilZ0 + soilZ1) / 2; // -0.40

  const anim = {
    swayPlants: [],
    pestLeafPos: new THREE.Vector3(0.68, 1.00, -0.22),
    roofSlideGroup: null,
    nemaPulley: null,
    beltRollerRight: null,
    fanBlades: null,
    limitOpenLed: null,
    limitCloseLed: null,
    mistParticles: null,
    mistData: [],
    ulnLedMats: [],
    pumpGroup: null,
    waterVolume: null,
    npkLeds: [],
    npkBeams: [],
    rainDrops: null,
    rainData: [],
    rainGlowMat: null,
    aiScanGroup: null,
    aiReticle: null,
    voiceRings: [],
    voiceHalo: null,
    soilParticles: null,
    soilParticleBase: [],
    oledTimer: 0,
    voiceTimer: 0,
    roofProgress: 0,
  };

  // =========================================================================
  // 1. SUBSYSTEM: structure-soil
  //    TRUE C-frame cantilevered white ABS enclosure with wide-open middle gap!
  // =========================================================================

  // 1a. garden-frame
  {
    const g = new THREE.Group();

    // Rubberized base pads under left column & lower tray
    for (const [fx, fz] of [[-1.38, -0.74], [-1.38, 0.74], [-0.58, -0.74], [-0.58, 0.74], [1.18, -0.72], [1.18, 0.88], [-0.28, 0.92]]) {
      addCyl(g, 0.052, 0.058, 0.032, 12, M.rubberBlack, [fx, 0.016, fz]);
    }

    // --- A. LEFT SOLID ELECTRONICS TOWER (Y: 0.032..1.02, X: -1.52..-0.48) ---
    // Floor plate
    addBox(g, elecW, 0.045, boxD, M.absOffWhite, [elecCX, 0.055, 0]);
    // Outer left wall (solid full height)
    addBox(g, wallT, topY - 0.03, boxD, M.absWhite, [elecLeft + wallT / 2, 0.03 + (topY - 0.03) / 2, 0]);
    // Front wall (solid full height)
    addBox(g, elecW, topY - 0.03, wallT, M.absWhite, [elecCX, 0.03 + (topY - 0.03) / 2, boxZ1 - wallT / 2]);
    // Back wall (solid full height)
    addBox(g, elecW, topY - 0.03, wallT, M.absWhite, [elecCX, 0.03 + (topY - 0.03) / 2, boxZ0 + wallT / 2]);
    // Inner structural divider wall (supports cantilevered upper deck from left side!)
    addBox(g, wallT, topY - 0.03, boxD, M.absOffWhite, [elecRight - wallT / 2, 0.03 + (topY - 0.03) / 2, 0]);
    // Top rim lip framing brown wood lid
    addBox(g, elecW + 0.04, 0.035, 0.07, M.absOffWhite, [elecCX, topY + 0.005, boxZ1 - 0.01]);
    addBox(g, elecW + 0.04, 0.035, 0.07, M.absOffWhite, [elecCX, topY + 0.005, boxZ0 + 0.01]);

    // Front-left team plaque
    addBox(g, 0.78, 0.19, 0.022, M.darkMetal, [elecCX, 0.30, boxZ1 + 0.012]);
    addMesh(g, new THREE.PlaneGeometry(0.72, 0.155), M.plaque, [elecCX, 0.30, boxZ1 + 0.025]);

    // Black 12V power adapter block strapped to front-left outer edge (seen clearly in real photos!)
    const psu = new THREE.Group();
    psu.position.set(elecRight - 0.02, 0.56, boxZ1 + 0.075);
    addBox(psu, 0.18, 0.30, 0.13, M.rubberBlack, [0, 0, 0]);
    addBox(psu, 0.025, 0.025, 0.02, M.ledEmerald, [0.055, 0.10, 0.068]);
    addCable(psu, [[0, 0.15, 0], [0.02, 0.32, -0.02], [-0.08, 0.36, -0.10]], 0.011, M.rubberBlack);
    addCable(psu, [[0, -0.15, 0], [0.02, -0.34, 0.04], [0.16, -0.50, 0.12]], 0.011, M.rubberBlack);
    g.add(psu);

    // White wall-style rocker switch mounted neatly on left-outer tower wall
    const sw = new THREE.Group();
    sw.position.set(elecLeft - 0.032, 0.56, 0.42);
    addBox(sw, 0.064, 0.22, 0.15, M.switchWhite, [0, 0, 0]);
    addBox(sw, 0.038, 0.095, 0.068, M.absOffWhite, [-0.026, 0.02, 0], [0, 0, 0.14]);
    addBox(sw, 0.015, 0.015, 0.028, M.ledRed, [-0.04, -0.055, 0]);
    g.add(sw);

    // --- B. SEPARATE LOWER WHITE CATCH TRAY (Y: 0.032..0.22) ---
    // Sits cleanly underneath the open pass-through gap, protruding slightly forward to Z=+1.06!
    const trayZ1 = 1.06;
    const trayD = trayZ1 - boxZ0; // 1.94
    const trayCZ = (boxZ0 + trayZ1) / 2; // +0.09
    // Tray floor plate
    addBox(g, bayW - 0.02, 0.042, trayD, M.absOffWhite, [bayCX - 0.01, 0.053, trayCZ]);
    // Tray front stepped/notched lip (exact real bumper silhouette from photos!)
    addBox(g, 0.36, 0.18, wallT, M.absWhite, [bayLeft + 0.18, 0.13, trayZ1 - wallT / 2]);
    addBox(g, 0.32, 0.18, wallT, M.absWhite, [bayRight - 0.18, 0.13, trayZ1 - wallT / 2]);
    addBox(g, 1.16, 0.17, wallT, M.absWhite, [bayCX - 0.01, 0.125, trayZ1 + 0.04]);
    addBox(g, wallT, 0.17, 0.09, M.absWhite, [bayLeft + 0.36, 0.125, trayZ1]);
    addBox(g, wallT, 0.17, 0.09, M.absWhite, [bayRight - 0.36, 0.125, trayZ1]);
    addBox(g, wallT, 0.18, trayD, M.absWhite, [bayRight - 0.025, 0.13, trayCZ]);
    addBox(g, bayW - 0.02, 0.18, wallT, M.absWhite, [bayCX - 0.01, 0.13, boxZ0 + wallT / 2]);

    // Inside lower catch tray (authentic close-up details visible straight through open gap!):
    addBox(g, 0.68, 0.014, 0.40, M.absOffWhite, [bayLeft + 0.44, 0.088, -0.34], [0, 0.04, 0]);
    addCyl(g, 0.095, 0.105, 0.09, 14, M.cardboard, [bayCX - 0.06, 0.135, 0.08]);
    addBox(g, 0.28, 0.014, 0.18, M.cardboard, [bayCX - 0.04, 0.187, 0.08], [0.06, 0.24, -0.05]);
    addBox(g, 0.60, 0.008, 0.54, M.soilRoots, [bayCX + 0.42, 0.086, 0.26], [0, 0.2, 0], { receiveShadow: true, castShadow: false });

    // Square recessed drain well with 4 small white vertical posts in front-right catch tray corner!
    const well = new THREE.Group();
    well.position.set(bayRight - 0.46, 0.082, 0.58);
    // Raised bevel rim frame around square well
    addBox(well, 0.28, 0.018, 0.032, M.absWhite, [0, 0.008, -0.124]);
    addBox(well, 0.28, 0.018, 0.032, M.absWhite, [0, 0.008, 0.124]);
    addBox(well, 0.032, 0.018, 0.22, M.absWhite, [-0.124, 0.008, 0]);
    addBox(well, 0.032, 0.018, 0.22, M.absWhite, [0.124, 0.008, 0]);
    // Dark recessed center drain hole
    addCyl(well, 0.046, 0.046, 0.014, 16, M.chipBlack, [0, 0.004, 0]);
    // 4 small white vertical standoff posts at well corners
    for (const [px, pz] of [[-0.086, -0.086], [0.086, -0.086], [-0.086, 0.086], [0.086, 0.086]]) {
      addCyl(well, 0.016, 0.018, 0.072, 10, M.absWhite, [px, 0.042, pz]);
    }
    g.add(well);

    // Subtle white corner plug caps on tray floor matching real photos
    addCyl(g, 0.032, 0.032, 0.022, 12, M.absWhite, [bayRight - 0.14, 0.085, 0.72]);
    addCyl(g, 0.032, 0.032, 0.022, 12, M.absWhite, [bayRight - 0.14, 0.085, -0.66]);

    // Soft UV / grow purple-blue LED light strip tucked under upper cantilevered deck illuminating lower catch tray!
    addBox(g, 1.18, 0.016, 0.048, M.uvGrowStrip, [bayCX - 0.04, deckBotY - 0.006, 0.42]);
    const uvLight = new THREE.PointLight(0x521bff, 1.8, 2.4, 1.6);
    uvLight.position.set(bayCX - 0.04, deckBotY - 0.08, 0.40);
    uvLight.name = "uv-grow-light";
    g.add(uvLight);
    anim.uvLight = uvLight;

    // Slim rear-right corner support strut connecting lower tray -> cantilevered upper deck
    // ONLY 0.10 wide at far rear-right edge so front, back, AND right sides stay WIDE OPEN!
    addBox(g, 0.08, deckBotY - trayTopY + 0.02, 0.08, M.absOffWhite, [bayRight - 0.04, (deckBotY + trayTopY) / 2, boxZ0 + 0.04]);

    // --- C. UPPER CANTILEVERED DECK (Y: 0.60..1.02) ---
    // Notice: NO solid front wall or back wall below Y=0.60! Huge open gap Y:0.22..0.60!
    // Front cantilevered skirt (Y: 0.60..1.02) with stepped center rib matching real photo!
    addBox(g, bayW, 0.42, wallT, M.absWhite, [bayCX, 0.81, boxZ1 - wallT / 2]);
    // Stepped outward front molding block in middle (just like media_1797858466929_fbdaba1a.jpg)
    addBox(g, 0.72, 0.34, 0.06, M.absWhite, [bayCX - 0.08, 0.80, boxZ1 + 0.02]);
    // Neat mounted flange plate & grommet on underside of upper front skirt for chrome drain/mist spout
    addBox(g, 0.14, 0.024, 0.09, M.darkMetal, [bayCX + 0.16, deckBotY + 0.002, boxZ1 - 0.025]);
    addCyl(g, 0.036, 0.036, 0.036, 12, M.rubberBlack, [bayCX + 0.16, deckBotY - 0.014, boxZ1 - 0.025]);
    // Short chrome drain/mist spout exiting cleanly downward from rubber grommet into open gap
    addCyl(g, 0.022, 0.022, 0.14, 12, M.steel, [bayCX + 0.16, deckBotY - 0.095, boxZ1 - 0.025]);
    addCyl(g, 0.014, 0.014, 0.155, 10, M.darkMetal, [bayCX + 0.16, deckBotY - 0.095, boxZ1 - 0.025]);

    // Back cantilevered skirt (Y: 0.60..1.02) — HUGE rectangular pass-through hole directly underneath!
    addBox(g, bayW, 0.42, wallT, M.absWhite, [bayCX, 0.81, boxZ0 + wallT / 2]);

    // Right cantilevered side wall (Y: 0.60..1.02) — completely OPEN underneath down to lower tray!
    addBox(g, wallT, 0.42, boxD, M.absWhite, [bayRight - wallT / 2, 0.81, 0]);

    // Stepped top rim bezel around upper deck opening
    addBox(g, bayW + 0.04, 0.036, 0.075, M.absOffWhite, [bayCX, topY + 0.005, boxZ1 - 0.01]);
    addBox(g, bayW + 0.04, 0.036, 0.075, M.absOffWhite, [bayCX, topY + 0.005, boxZ0 + 0.01]);
    addBox(g, 0.075, 0.036, boxD, M.absOffWhite, [bayRight - 0.01, topY + 0.005, 0]);

    // Narrow bottom support shelf ONLY under the REAR soil trough (Z: -0.84..0.00)!
    // Leaves Z: 0.00..+0.84 COMPLETELY OPEN bottom-to-top so looking from above you see STRAIGHT DOWN
    // into the lower white tray (matching top-down photo media_1797858466954_fd6811ae.jpg!)
    addBox(g, soilW + 0.08, 0.032, soilD + 0.06, M.absOffWhite, [soilCX, deckBotY + 0.016, soilCZ]);
    // Inner low retaining lip holding the 3-tier soil bed inside the rear half
    addBox(g, soilW + 0.06, 0.25, 0.032, M.absOffWhite, [soilCX, deckBotY + 0.14, soilZ1 + 0.016]);
    addBox(g, 0.032, 0.25, soilD + 0.06, M.absOffWhite, [soilX1 + 0.016, deckBotY + 0.14, soilCZ]);

    // Red/white decorative LED/power wire taped neatly along outer right upper rim (matching real photo!)
    addCable(g, [[elecRight, 0.90, boxZ1 + 0.03], [bayCX, 0.90, boxZ1 + 0.055], [bayRight + 0.02, 0.90, boxZ1 - 0.02]], 0.008, M.ledRed);
    addCable(g, [[elecRight, 0.87, boxZ1 + 0.03], [bayCX, 0.87, boxZ1 + 0.055], [bayRight + 0.02, 0.87, boxZ1 - 0.02]], 0.007, M.switchWhite);

    // --- D. DANGLING PASS-THROUGH WIRES & TUBE ACROSS THE OPEN GAP! ---
    // Twisted red/white probe harness curving through open gap from left tower -> lower tray -> upper rear deck
    addCable(g, [[-0.48, 0.48, -0.18], [-0.12, 0.28, -0.08], [0.28, 0.25, -0.06], [0.58, 0.44, -0.10], [0.52, 0.64, -0.18]], 0.010, M.ledRed);
    addCable(g, [[-0.48, 0.46, -0.20], [-0.10, 0.26, -0.10], [0.30, 0.23, -0.08], [0.60, 0.42, -0.12], [0.54, 0.64, -0.20]], 0.008, M.switchWhite);
    // Clear silicone mist tube hanging gracefully across the pass-through gap
    addCable(g, [[bayRight + 0.18, 0.42, -0.24], [1.10, 0.26, -0.26], [0.68, 0.30, -0.16], [0.54, 0.62, -0.22]], 0.013, M.siliconeTube);

    // --- E. REAR-RIGHT COOLING FAN EXTENSION POCKET (mini 40mm black fan above ESP32-S3 CAM!) ---
    const fanBox = new THREE.Group();
    fanBox.position.set(bayRight + 0.10, 0.82, -0.52);
    fanBox.add(makeHollowBox(0.22, 0.34, 0.38, 0.024, M.absOffWhite, { openTop: true }));
    // Mini black 40mm square cooling fan sitting HORIZONTALLY on top of pocket over ESP32-S3 CAM!
    addBox(fanBox, 0.18, 0.048, 0.18, M.enclosureDark, [0, 0.16, 0]);
    addCyl(fanBox, 0.072, 0.072, 0.026, 18, M.chipBlack, [0, 0.172, 0]);
    const blades = new THREE.Group();
    blades.position.set(0, 0.186, 0);
    addCyl(blades, 0.028, 0.028, 0.022, 12, M.darkMetal, [0, 0, 0]);
    for (let i = 0; i < 7; i++) {
      const pivot = new THREE.Group();
      pivot.rotation.y = (i / 7) * Math.PI * 2;
      addBox(pivot, 0.024, 0.008, 0.062, M.enclosureGray, [0, 0, 0.046], [0, 0, 0.38]);
      blades.add(pivot);
    }
    fanBox.add(blades);
    anim.fanBlades = blades;
    // Wire guard ring above horizontal fan
    addMesh(fanBox, new THREE.TorusGeometry(0.076, 0.006, 6, 18), M.steel, [0, 0.198, 0], [Math.PI / 2, 0, 0]);
    // Recessed ESP32-S3 CAM PCB silhouette peeking beneath fan inside pocket
    addBox(fanBox, 0.14, 0.016, 0.22, M.pcbDark, [0, 0.04, 0]);
    addBox(fanBox, 0.068, 0.02, 0.072, M.rfShield, [0, 0.056, -0.02]);
    g.add(fanBox);

    // Small side shelf at rear-right edge of lower tray for clear PET water bottle (clear of AI Voice kiosk)
    addBox(g, 0.40, 0.038, 0.42, M.absOffWhite, [bayRight + 0.22, 0.035, -0.06]);

    registerPart("garden-frame", "structure-soil", g, [0, -0.16, 0]);
  }

  // 1b. soil-drainage (compact shallow bottom layer inside UPPER rear deck: Y = 0.63..0.70)
  {
    const g = new THREE.Group();
    addBox(g, soilW, 0.07, soilD, M.soilDrainage, [soilCX, 0.665, soilCZ]);
    addCyl(g, 0.026, 0.026, soilW - 0.14, 12, M.drainPipe, [soilCX, 0.66, soilCZ - 0.16], [0, 0, Math.PI / 2]);
    const pebbleGeo = new THREE.DodecahedronGeometry(0.026, 0);
    const greyInst = new THREE.InstancedMesh(pebbleGeo, M.pebbleGrey, 28);
    const clayInst = new THREE.InstancedMesh(pebbleGeo, M.pebbleClay, 22);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 28; i++) {
      dummy.position.set(soilX0 + 0.08 + rng() * (soilW - 0.16), 0.64 + rng() * 0.05, soilZ0 + 0.08 + rng() * (soilD - 0.16));
      dummy.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
      dummy.scale.set(0.8 + rng() * 0.8, 0.5 + rng() * 0.5, 0.8 + rng() * 0.8);
      dummy.updateMatrix();
      greyInst.setMatrixAt(i, dummy.matrix);
    }
    for (let i = 0; i < 22; i++) {
      dummy.position.set(soilX0 + 0.08 + rng() * (soilW - 0.16), 0.64 + rng() * 0.05, soilZ0 + 0.08 + rng() * (soilD - 0.16));
      dummy.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
      const s = 0.65 + rng() * 0.55;
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      clayInst.setMatrixAt(i, dummy.matrix);
    }
    greyInst.instanceMatrix.needsUpdate = true;
    clayInst.instanceMatrix.needsUpdate = true;
    g.add(greyInst, clayInst);
    registerPart("soil-drainage", "structure-soil", g, [0, -0.34, 0]);
  }

  // 1c. soil-bed-roots (Y = 0.70..0.79 inside upper rear deck)
  {
    const g = new THREE.Group();
    addBox(g, soilW, 0.09, soilD, M.soilRoots, [soilCX, 0.745, soilCZ]);
    addBox(g, soilW - 0.02, 0.010, soilD - 0.02, M.enclosureGray, [soilCX, 0.702, soilCZ]);
    const rootSpots = [[-0.14, -0.46], [0.28, -0.52], [0.68, -0.26]];
    for (const [rx, rz] of rootSpots) {
      for (let b = 0; b < 5; b++) {
        const ang = (b / 5) * Math.PI * 2 + rng() * 0.5;
        const reach = 0.11 + rng() * 0.13;
        addCable(
          g,
          [
            [rx, 0.79, rz],
            [rx + Math.cos(ang) * reach * 0.55, 0.75, rz + Math.sin(ang) * reach * 0.55],
            [rx + Math.cos(ang + 0.25) * reach, 0.71, rz + Math.sin(ang + 0.25) * reach],
          ],
          0.006 + rng() * 0.003,
          M.rootFiber
        );
      }
    }
    const pCount = 42;
    const pPos = new Float32Array(pCount * 3);
    const pCol = new Float32Array(pCount * 3);
    const pal = [new THREE.Color(0x38bdf8), new THREE.Color(0xa78bfa), new THREE.Color(0xf472b6), new THREE.Color(0xfb923c)];
    for (let i = 0; i < pCount; i++) {
      const px = soilX0 + 0.08 + rng() * (soilW - 0.16);
      const py = 0.71 + rng() * 0.075;
      const pz = soilZ0 + 0.08 + rng() * (soilD - 0.16);
      pPos[i * 3] = px; pPos[i * 3 + 1] = py; pPos[i * 3 + 2] = pz;
      anim.soilParticleBase.push({ x: px, y: py, z: pz, ph: rng() * Math.PI * 2 });
      const c = pal[i % pal.length];
      pCol[i * 3] = c.r; pCol[i * 3 + 1] = c.g; pCol[i * 3 + 2] = c.b;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
    pGeo.setAttribute("color", new THREE.BufferAttribute(pCol, 3));
    const pts = new THREE.Points(pGeo, new THREE.PointsMaterial({
      size: 0.036, vertexColors: true, transparent: true, opacity: 0.85, clippingPlanes, depthWrite: false,
    }));
    pts.userData.noRaycast = true;
    g.add(pts);
    anim.soilParticles = pts;
    registerPart("soil-bed-roots", "structure-soil", g, [0, -0.10, 0]);
  }

  // 1d. soil-bed-top (Y = 0.79..0.86 inside upper rear deck) + lush compact seedlings & hero pest leaf
  {
    const g = new THREE.Group();
    addBox(g, soilW, 0.07, soilD, M.soilTop, [soilCX, 0.825, soilCZ]);

    const leafGeo = createLeafGeometry(0.20, 0.11, 0.042);
    const smallLeafGeo = createLeafGeometry(0.14, 0.08, 0.03);
    const heroPestLeafGeo = createLeafGeometry(0.28, 0.16, 0.046);

    function addPlant(x, z, { height = 0.30, kind = "herb", leafCount = 7, heroPest = false } = {}) {
      const p = new THREE.Group();
      p.position.set(x, 0.86, z);
      const stemCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3((rng() - 0.5) * 0.03, height * 0.5, (rng() - 0.5) * 0.03),
        new THREE.Vector3((rng() - 0.5) * 0.05, height, (rng() - 0.5) * 0.05),
      ]);
      addMesh(p, new THREE.TubeGeometry(stemCurve, 9, 0.015, 6, false), M.stem);
      for (let i = 0; i < leafCount; i++) {
        const frac = 0.25 + (i / leafCount) * 0.72;
        const pt = stemCurve.getPoint(frac);
        addMesh(
          p,
          kind === "lettuce" ? leafGeo : smallLeafGeo,
          i % 3 === 0 ? M.leafBright : M.leaf,
          [pt.x, pt.y, pt.z],
          [0.28 + (1 - frac) * 0.34, i * 2.399 + rng() * 0.3, (rng() - 0.5) * 0.15]
        );
      }
      if (kind === "tomato") {
        addCyl(p, 0.01, 0.012, height + 0.14, 6, M.woodCut, [0.04, (height + 0.14) / 2, -0.02]);
        for (let t = 0; t < 3; t++) {
          const ang = t * 2.1 + 0.3;
          addMesh(p, new THREE.SphereGeometry(0.03, 10, 8), t === 1 ? M.tomatoGreen : M.tomatoRed, [Math.cos(ang) * 0.075, height * (0.45 + t * 0.14), Math.sin(ang) * 0.075]);
        }
      } else if (kind === "chili") {
        for (let c = 0; c < 3; c++) {
          const ang = c * 1.9 + 0.4;
          const ch = addCyl(p, 0.005, 0.015, 0.075, 8, M.chiliRed, [Math.cos(ang) * 0.075, height * (0.48 + c * 0.1), Math.sin(ang) * 0.075], [0.22, ang, 0.14]);
          ch.rotation.x = Math.PI + 0.22;
        }
      }
      if (heroPest) {
        addMesh(p, heroPestLeafGeo, M.leafPest, [0.02, 0.14, 0.02], [0.20, 0.38, -0.05], { name: "hero-pest-leaf" });
      }
      g.add(p);
      anim.swayPlants.push({ group: p, phase: rng() * Math.PI * 2, amp: 0.02 + rng() * 0.012 });
    }

    addPlant(-0.14, -0.46, { height: 0.32, kind: "tomato", leafCount: 8 });
    addPlant(0.28, -0.52, { height: 0.28, kind: "chili", leafCount: 7 });
    addPlant(-0.18, -0.18, { height: 0.18, kind: "lettuce", leafCount: 6 });
    // Hero plant directly under OV5640 AI camera frustum
    addPlant(0.68, -0.22, { height: 0.30, kind: "chili", leafCount: 7, heroPest: true });

    registerPart("soil-bed-top", "structure-soil", g, [0, 0.22, 0]);
  }

  // =========================================================================
  // 2. SUBSYSTEM: main-controller (Left Solid Tower under Brown Wood Lid)
  // =========================================================================

  // 2a. main-box (wood lid + wood divider w/ slot + 2-tier cardboard shelves +
  //     Buck 7-seg + red relay + 2x green perfboards + horizontal black beam + red power LED!)
  {
    const g = new THREE.Group();
    // Warm brown beveled wood-grain lid panel covering left electronics bay
    addBox(g, elecW + 0.04, 0.036, boxD - 0.04, M.wood, [elecCX, topY + 0.018, 0]);
    addBox(g, elecW + 0.05, 0.012, boxD - 0.03, M.woodCut, [elecCX, topY + 0.004, 0]);
    addBox(g, 0.08, 0.018, 0.14, M.enclosureDark, [elecRight - 0.05, topY + 0.034, 0.18]);
    // Tiny glowing red power LED indicator on left electronics bay top edge (shines softly through PE sheet!)
    addMesh(g, new THREE.SphereGeometry(0.022, 10, 10), M.redPwrLed, [elecCX + 0.22, topY + 0.044, 0.56]);

    // Vertical brown wood-grain inner divider wall with rectangular front slot for twisted red/white wires
    addBox(g, 0.034, topY - 0.14, boxD - 0.36, M.woodCut, [elecRight - 0.06, 0.52, -0.10]);
    addBox(g, 0.034, 0.26, 0.24, M.woodCut, [elecRight - 0.06, 0.22, 0.72]);

    // LOWER TIER cardboard shelf (Y=0.38) sitting above the orange-lid plastic jar (with hole for silicone tube!)
    addBox(g, elecW - 0.12, 0.020, boxD - 0.18, M.cardboard, [elecCX, 0.38, 0]);
    addCyl(g, 0.045, 0.045, 0.026, 12, M.enclosureDark, [elecCX + 0.28, 0.38, 0.48]);

    // UPPER TIER cardboard shelf (Y=0.68) supporting Buck, relay & 2x green perfboards
    addBox(g, elecW - 0.12, 0.020, boxD - 0.20, M.cardboard, [elecCX, 0.68, 0]);
    // Horizontal black support beam spanning upper bay holding LDR & NEMA14 side
    addBox(g, 0.06, 0.05, boxD - 0.16, M.rubberBlack, [elecCX + 0.30, 0.72, 0]);

    // Perforated green perfboard #1 (main ESP32 + A4988 carrier, rear upper tier)
    addBox(g, 0.64, 0.016, 0.52, M.perfboard, [elecCX - 0.06, 0.71, -0.32]);
    // Perforated green perfboard #2 (USB-C ESP32 + OLED carrier, front upper tier)
    addBox(g, 0.64, 0.016, 0.48, M.perfboard, [elecCX - 0.06, 0.71, 0.28]);

    // Blue DC-DC Buck converter with 3-digit blue 7-seg LED + 2 silver electrolytic caps + 470 inductor!
    const buck = new THREE.Group();
    buck.position.set(elecCX + 0.18, 0.74, -0.58);
    addBox(buck, 0.34, 0.020, 0.20, M.pcbBlue, [0, -0.018, 0]);
    addMesh(buck, new THREE.PlaneGeometry(0.16, 0.08), M.buckDisplay, [-0.04, 0.024, 0.0], [-Math.PI / 2, 0, 0]);
    addBox(buck, 0.18, 0.030, 0.10, M.chipBlack, [-0.04, 0.008, 0.0]);
    // Square 470 power inductor
    addBox(buck, 0.078, 0.038, 0.078, M.enclosureDark, [0.10, 0.012, -0.02]);
    // 2 silver aluminum electrolytic capacitors
    addCyl(buck, 0.026, 0.026, 0.068, 12, M.steel, [0.12, 0.022, 0.065]);
    addCyl(buck, 0.026, 0.026, 0.068, 12, M.steel, [-0.14, 0.022, -0.06]);
    g.add(buck);

    // Red relay module wrapped in black tape beside Buck converter
    const relay = new THREE.Group();
    relay.position.set(elecCX - 0.24, 0.74, -0.60);
    addBox(relay, 0.24, 0.016, 0.16, M.relayRed, [0, -0.012, 0]);
    addBox(relay, 0.12, 0.095, 0.10, M.dhtBlue, [-0.04, 0.04, 0]);
    addBox(relay, 0.14, 0.06, 0.11, M.rubberBlack, [0.06, 0.025, 0]);
    g.add(relay);

    // Curved red/white/blue Dupont jumper wire bundles between upper & lower tiers
    addCable(g, [[-1.22, 0.74, 0.12], [-1.18, 0.88, -0.10], [-1.06, 0.75, -0.28]], 0.008, M.ledRed);
    addCable(g, [[-1.12, 0.74, 0.16], [-1.00, 0.90, -0.04], [-0.90, 0.75, -0.24]], 0.008, M.switchWhite);
    addCable(g, [[-0.96, 0.74, 0.18], [-0.84, 0.84, 0.02], [-0.78, 0.75, -0.22]], 0.008, M.ledCyan);
    addCable(g, [[-1.30, 0.70, 0.24], [-1.36, 0.56, 0.18], [-1.28, 0.44, 0.06]], 0.008, M.ledRed);

    registerPart("main-box", "main-controller", g, [-0.12, 0.34, 0]);
  }

  // 2b. main-esp32 (seated on rear upper-tier green perfboard!)
  {
    const g = new THREE.Group();
    g.position.set(elecCX - 0.12, 0.74, -0.32);
    addBox(g, 0.34, 0.016, 0.20, M.pcbDark, [0, 0, 0]);
    addBox(g, 0.13, 0.026, 0.115, M.rfShield, [-0.07, 0.020, 0]);
    addBox(g, 0.042, 0.018, 0.11, M.pcbBlack, [-0.155, 0.016, 0]);
    addBox(g, 0.05, 0.026, 0.055, M.steel, [0.15, 0.016, 0]);
    createPinRow(g, 11, 0.024, M.brass, M.chipBlack, [0, -0.018, 0.088]);
    createPinRow(g, 11, 0.024, M.brass, M.chipBlack, [0, -0.018, -0.088]);
    addBox(g, 0.016, 0.012, 0.016, M.ledEmerald, [0.09, 0.014, 0.045]);
    addBox(g, 0.016, 0.012, 0.016, M.ledRed, [0.09, 0.014, -0.045]);
    registerPart("main-esp32", "main-controller", g, [-0.18, 0.14, -0.18]);
  }

  // 2c. main-oled
  {
    const g = new THREE.Group();
    g.position.set(elecCX, 0.68, boxZ1 + 0.008);
    addBox(g, 0.44, 0.22, 0.028, M.enclosureDark, [0, 0, -0.006]);
    addBox(g, 0.40, 0.19, 0.014, M.pcbBlue, [0, 0, 0.004]);
    addBox(g, 0.36, 0.16, 0.014, M.chipBlack, [0, -0.004, 0.010]);
    addMesh(g, new THREE.PlaneGeometry(0.33, 0.148), M.oledMat, [0, -0.004, 0.019]);
    createPinRow(g, 4, 0.028, M.brass, M.chipBlack, [0, 0.082, 0.0], [Math.PI / 2, 0, 0]);
    registerPart("main-oled", "main-controller", g, [0, 0.16, 0.38]);
  }

  // 2d. main-setup-btn
  {
    const g = new THREE.Group();
    g.position.set(elecCX + 0.31, 0.68, boxZ1 + 0.015);
    addCyl(g, 0.040, 0.040, 0.045, 16, M.brass, [0, 0, 0], [Math.PI / 2, 0, 0]);
    addCyl(g, 0.026, 0.026, 0.032, 16, M.ledEmerald, [0, 0, 0.026], [Math.PI / 2, 0, 0]);
    addBox(g, 0.072, 0.072, 0.022, M.pcbGreen, [0, 0, -0.03]);
    registerPart("main-setup-btn", "main-controller", g, [0.24, 0.12, 0.32]);
  }

  // 2e. sensor-dht11 (mounted on inner divider wall inside left bay)
  {
    const g = new THREE.Group();
    g.position.set(elecRight - 0.085, 0.72, -0.10);
    g.rotation.y = -Math.PI / 2;
    g.add(makeHollowBox(0.14, 0.19, 0.085, 0.012, M.dhtBlue, { openFront: true }));
    for (let i = 0; i < 4; i++) {
      addBox(g, 0.11, 0.010, 0.016, M.dhtBlue, [0, -0.055 + i * 0.038, 0.038]);
    }
    addBox(g, 0.08, 0.11, 0.014, M.pcbGreen, [0, 0.008, -0.012]);
    addBox(g, 0.055, 0.06, 0.016, M.rfShield, [0, 0.016, 0.004]);
    createPinRow(g, 3, 0.024, M.brass, M.chipBlack, [0, -0.108, -0.006]);
    registerPart("sensor-dht11", "main-controller", g, [0.06, 0.18, 0.08]);
  }

  // 2f. sensor-soil-moist (plunged into upper rear soil trough)
  {
    const g = new THREE.Group();
    g.position.set(-0.28, 0.85, -0.34);
    addBox(g, 0.08, 0.09, 0.026, M.enclosureDark, [0, 0.09, 0]);
    addBox(g, 0.06, 0.24, 0.013, M.pcbBlack, [0, -0.06, 0]);
    addBox(g, 0.016, 0.18, 0.015, M.copper, [-0.014, -0.07, 0]);
    addBox(g, 0.016, 0.18, 0.015, M.copper, [0.014, -0.07, 0]);
    addCable(g, [[0, 0.13, 0], [-0.14, 0.16, 0.02], [-0.22, 0.05, 0.06]], 0.008, M.rubberBlack);
    registerPart("sensor-soil-moist", "main-controller", g, [-0.10, 0.24, -0.08]);
  }

  // 2g. sensor-rain (MH-RD raindrop plate protruding at outer rear-left top edge next to brown wood lid!)
  {
    const g = new THREE.Group();
    g.position.set(-1.38, 1.07, -0.94);
    addBox(g, 0.09, 0.026, 0.14, M.darkMetal, [0, -0.03, 0.07]);
    const plate = new THREE.Group();
    plate.rotation.set(-0.34, 0, 0);
    addBox(plate, 0.26, 0.018, 0.22, M.pcbBlue, [0, 0, 0]);
    addMesh(plate, new THREE.PlaneGeometry(0.24, 0.20), M.rainPlate, [0, 0.011, 0], [-Math.PI / 2, 0, 0]);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8, transparent: true, opacity: 0, clippingPlanes, side: THREE.DoubleSide, depthWrite: false,
    });
    anim.rainGlowMat = glowMat;
    addMesh(plate, new THREE.PlaneGeometry(0.27, 0.23), glowMat, [0, 0.015, 0], [-Math.PI / 2, 0, 0], { noRaycast: true });
    g.add(plate);
    registerPart("sensor-rain", "main-controller", g, [-0.24, 0.24, -0.24]);
  }

  // 2h. sensor-ldr (blue LDR sensor module mounted on horizontal black beam inside upper bay!)
  {
    const g = new THREE.Group();
    g.position.set(elecCX + 0.30, 0.77, 0.48);
    addBox(g, 0.10, 0.016, 0.14, M.pcbBlue, [0, 0, 0]);
    addBox(g, 0.032, 0.030, 0.032, M.dhtBlue, [-0.015, 0.02, -0.03]);
    addCyl(g, 0.022, 0.022, 0.016, 12, M.fpcOrange, [0, 0.024, 0.068], [Math.PI / 2, 0, 0]);
    registerPart("sensor-ldr", "main-controller", g, [-0.12, 0.30, 0.24]);
  }

  // =========================================================================
  // 3. SUBSYSTEM: auto-roof
  //    2 horizontal chrome linear rods protruding past BOTH walls + black GT2
  //    timing belt + NEMA14 pulley + D33/D32 limit switches + crinkled PE sheet
  // =========================================================================
  const railY = 1.16;
  const railZFront = 0.72;
  const railZBack = -0.72;

  // 3a. roof-rails-screw
  {
    const g = new THREE.Group();
    for (const [bx, bz] of [[elecLeft + 0.04, railZFront], [elecLeft + 0.04, railZBack], [bayRight - 0.04, railZFront], [bayRight - 0.04, railZBack]]) {
      addBox(g, 0.11, 0.18, 0.12, M.absOffWhite, [bx, 1.08, bz]);
      addBox(g, 0.12, 0.04, 0.14, M.darkMetal, [bx, railY, bz]);
    }
    const rodLen = 3.36;
    const rodCX = -0.08;
    addCyl(g, 0.020, 0.020, rodLen, 16, M.steel, [rodCX, railY, railZFront], [0, 0, Math.PI / 2]);
    addCyl(g, 0.020, 0.020, rodLen, 16, M.steel, [rodCX, railY, railZBack], [0, 0, Math.PI / 2]);
    for (const ex of [rodCX - rodLen / 2, rodCX + rodLen / 2]) {
      addCyl(g, 0.024, 0.024, 0.042, 12, M.rubberBlack, [ex, railY, railZFront], [0, 0, Math.PI / 2]);
      addCyl(g, 0.024, 0.024, 0.042, 12, M.rubberBlack, [ex, railY, railZBack], [0, 0, Math.PI / 2]);
    }
    // Black GT2 timing belt running parallel to front rod
    const beltZ = railZFront - 0.11;
    addBox(g, 2.86, 0.014, 0.026, M.beltBlack, [-0.08, railY + 0.042, beltZ]);
    addBox(g, 2.86, 0.014, 0.026, M.beltBlack, [-0.08, railY - 0.042, beltZ]);
    const idler = new THREE.Group();
    idler.position.set(1.34, railY, beltZ);
    addCyl(idler, 0.045, 0.045, 0.042, 16, M.aluminum, [0, 0, 0], [Math.PI / 2, 0, 0]);
    addCyl(idler, 0.018, 0.018, 0.056, 10, M.steel, [0, 0, 0], [Math.PI / 2, 0, 0]);
    g.add(idler);
    anim.beltRollerRight = idler;
    addBox(g, 0.08, 0.14, 0.06, M.darkMetal, [1.34, 1.09, beltZ - 0.02]);
    registerPart("roof-rails-screw", "auto-roof", g, [0, -0.04, 0]);
  }

  // 3b. roof-canopy — 180° FLIP-OVER BOOK-PAGE HINGE around X = -0.46, Y = 1.21!
  //   Closed (roofProgress = 0): pivot.rotation.z = 0       -> lays over right garden bay
  //   Mid    (roofProgress = 0.5): pivot.rotation.z = PI/2  -> stands straight up vertically
  //   Open   (roofProgress = 1): pivot.rotation.z = PI      -> flipped flat on top of left wood lid!
  const hingeX = -0.46;
  const hingeY = railY + 0.05;
  {
    const g = new THREE.Group();
    const hingePivot = new THREE.Group();
    hingePivot.position.set(hingeX, hingeY, 0);
    const sheetW = 1.82;
    const sheetD = 1.48;
    // Hinge axle rod along Z sitting cleanly just above the chrome linear rails
    addCyl(hingePivot, 0.018, 0.018, sheetD + 0.08, 12, M.steel, [0, 0, 0], [Math.PI / 2, 0, 0]);
    // Sheet & slim frame extend along +X from hinge (0 .. +sheetW)
    addBox(hingePivot, sheetW, 0.012, sheetD, M.plasticSheet, [sheetW / 2, 0.008, 0], [0, 0, 0], { noRaycast: true, castShadow: false });
    addBox(hingePivot, sheetW + 0.02, 0.024, 0.030, M.aluminum, [sheetW / 2, 0.008, railZFront]);
    addBox(hingePivot, sheetW + 0.02, 0.024, 0.030, M.aluminum, [sheetW / 2, 0.008, railZBack]);
    for (const rx of [0.02, sheetW / 2, sheetW - 0.02]) {
      addBox(hingePivot, 0.026, 0.024, sheetD + 0.03, M.aluminum, [rx, 0.008, 0]);
    }
    // 2 brass hinge knuckles & belt pickup lug on hinge spine
    addBox(hingePivot, 0.08, 0.048, 0.058, M.brass, [0.06, -0.015, railZFront - 0.11]);
    addBox(hingePivot, 0.08, 0.042, 0.052, M.brass, [0.06, -0.015, -0.45]);
    g.add(hingePivot);
    anim.roofSlideGroup = hingePivot;
    registerPart("roof-canopy", "auto-roof", g, [0.22, 0.44, 0]);
  }

  // 3c. roof-nema14
  {
    const g = new THREE.Group();
    const beltZ = railZFront - 0.11;
    g.position.set(-1.50, railY, beltZ);
    addBox(g, 0.24, 0.026, 0.18, M.darkMetal, [0.02, -0.10, -0.06]);
    addBox(g, 0.18, 0.16, 0.16, M.enclosureDark, [0, 0, -0.15]);
    addBox(g, 0.19, 0.034, 0.18, M.aluminum, [0, -0.06, -0.15]);
    const pulley = new THREE.Group();
    addCyl(pulley, 0.046, 0.046, 0.046, 16, M.aluminum, [0, 0, 0], [Math.PI / 2, 0, 0]);
    addBox(pulley, 0.016, 0.088, 0.048, M.ledEmerald, [0, 0, 0]);
    g.add(pulley);
    anim.nemaPulley = pulley;
    registerPart("roof-nema14", "auto-roof", g, [-0.42, 0.22, 0.14]);
  }

  // 3d. roof-esp32-a4988 (seated on rear upper-tier perfboard beside main-esp32!)
  {
    const g = new THREE.Group();
    g.position.set(elecCX + 0.14, 0.74, -0.26);
    addBox(g, 0.30, 0.016, 0.28, M.pcbGreen, [0, -0.02, 0]);
    addBox(g, 0.14, 0.016, 0.18, M.pcbDark, [-0.07, 0.0, 0]);
    addBox(g, 0.09, 0.022, 0.08, M.rfShield, [-0.07, 0.016, -0.02]);
    addBox(g, 0.11, 0.016, 0.14, M.pcbPurple, [0.08, 0.0, 0.01]);
    addBox(g, 0.06, 0.042, 0.06, M.aluminum, [0.08, 0.028, 0.01]);
    addCyl(g, 0.022, 0.022, 0.055, 12, M.enclosureDark, [0.09, 0.024, -0.085]);
    addBox(g, 0.016, 0.014, 0.016, M.ledLime, [0.01, 0.012, 0.09]);
    registerPart("roof-esp32-a4988", "auto-roof", g, [-0.14, 0.18, -0.26]);
  }

  // 3e. roof-limit-open
  {
    const g = new THREE.Group();
    g.position.set(-1.38, railY + 0.02, railZFront + 0.055);
    addBox(g, 0.11, 0.065, 0.055, M.enclosureDark, [0, 0, 0]);
    addBox(g, 0.12, 0.01, 0.02, M.steel, [0.04, 0.042, 0], [0, 0, 0.2]);
    const ledMat = M.ledEmerald.clone();
    anim.limitOpenLed = ledMat;
    addMesh(g, new THREE.SphereGeometry(0.018, 10, 10), ledMat, [0, 0.008, 0.036]);
    registerPart("roof-limit-open", "auto-roof", g, [-0.22, 0.24, 0.22]);
  }

  // 3f. roof-limit-close
  {
    const g = new THREE.Group();
    g.position.set(1.26, railY + 0.02, railZFront + 0.055);
    addBox(g, 0.11, 0.065, 0.055, M.enclosureDark, [0, 0, 0]);
    addBox(g, 0.12, 0.01, 0.02, M.steel, [-0.04, 0.042, 0], [0, 0, -0.2]);
    const ledMat = M.ledAmber.clone();
    anim.limitCloseLed = ledMat;
    addMesh(g, new THREE.SphereGeometry(0.018, 10, 10), ledMat, [0, 0.008, 0.036]);
    registerPart("roof-limit-close", "auto-roof", g, [0.22, 0.24, 0.22]);
  }

  // =========================================================================
  // 4. SUBSYSTEM: mist-system
  // =========================================================================

  // 4a. mist-tank-pump (clear plastic JAR with ORANGE screw lid & yellow label INSIDE lower-left bay!)
  {
    const g = new THREE.Group();
    g.position.set(elecCX + 0.28, 0.08, 0.48);
    // Clear cylindrical plastic jar body
    addCyl(g, 0.165, 0.165, 0.020, 22, M.glassClear, [0, 0.010, 0], [0, 0, 0], { noRaycast: true });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.21, 24, 1, true), M.glassClear);
    body.position.y = 0.12;
    body.castShadow = false;
    body.userData.noRaycast = true;
    g.add(body);
    // Yellow wrap-around label around plastic jar
    const label = new THREE.Mesh(new THREE.CylinderGeometry(0.168, 0.168, 0.135, 24, 1, true), M.jarYellowLabel);
    label.position.y = 0.11;
    label.userData.noRaycast = true;
    g.add(label);
    // Iconic ribbed ORANGE screw lid sitting cleanly beneath lower cardboard shelf cutout!
    addCyl(g, 0.155, 0.158, 0.056, 22, M.jarOrangeCap, [0, 0.246, 0]);
    // Clear water volume inside jar
    const water = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.145, 20), M.water);
    water.position.y = 0.095;
    water.castShadow = false;
    g.add(water);
    anim.waterVolume = water;
    // Mini submersible DC pump inside jar bottom
    const pump = new THREE.Group();
    pump.position.set(-0.02, 0.065, 0);
    addCyl(pump, 0.048, 0.052, 0.09, 14, M.darkMetal, [0, 0, 0]);
    addCyl(pump, 0.014, 0.014, 0.06, 10, M.brass, [0, 0.065, 0]);
    g.add(pump);
    anim.pumpGroup = pump;
    // Clear silicone tube rising straight up through cutout in lower cardboard shelf -> nozzle rail
    addCable(g, [[0, 0.16, 0], [0, 0.30, 0], [0.06, 0.56, -0.06], [0.30, 0.72, -0.34], [0.68, 0.96, -0.82]], 0.012, M.siliconeTube);
    registerPart("mist-tank-pump", "mist-system", g, [-0.18, -0.14, 0.28]);
  }

  // 4b. mist-nozzle-rail (tucked below rear chrome rail over upper planted trough)
  {
    const g = new THREE.Group();
    addCyl(g, 0.015, 0.015, 1.56, 12, M.steel, [soilCX + 0.06, 1.04, -0.56], [0, 0, Math.PI / 2]);
    for (const cx of [-0.30, 0.96]) {
      addBox(g, 0.036, 0.12, 0.036, M.darkMetal, [cx, 1.09, -0.56]);
    }
    const nozzleXs = [-0.22, 0.14, 0.50, 0.86];
    const sprayPositions = [];
    for (const nx of nozzleXs) {
      addBox(g, 0.042, 0.034, 0.034, M.brass, [nx, 1.04, -0.56]);
      addCyl(g, 0.016, 0.011, 0.052, 10, M.brass, [nx, 1.00, -0.53], [0.42, 0, 0]);
      sprayPositions.push({ x: nx, y: 0.97, z: -0.51 });
    }
    const count = 260;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const origin = sprayPositions[i % sprayPositions.length];
      const life = rng();
      const spread = 0.04 + life * 0.24;
      const ang = rng() * Math.PI * 2;
      anim.mistData.push({
        ox: origin.x, oy: origin.y, oz: origin.z,
        dx: Math.cos(ang) * spread, dz: 0.16 + Math.sin(ang) * spread,
        life, speed: 0.6 + rng() * 0.5,
      });
      pos[i * 3] = origin.x; pos[i * 3 + 1] = origin.y - life * 0.36; pos[i * 3 + 2] = origin.z + life * 0.22;
    }
    const mGeo = new THREE.BufferGeometry();
    mGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const mask = document.createElement("canvas");
    mask.width = mask.height = 32;
    const brush = mask.getContext("2d");
    const fade = brush.createRadialGradient(16,16,0,16,16,16);
    fade.addColorStop(0,"#fff");
    fade.addColorStop(1,"#fff0");
    brush.fillStyle = fade;
    brush.fillRect(0,0,32,32);
    const mistPts = new THREE.Points(mGeo, new THREE.PointsMaterial({
      map: new THREE.CanvasTexture(mask), color: 0x74efff, size: 0.26, transparent: true, opacity: 0, clippingPlanes, depthWrite: false,
    }));
    mistPts.userData.noRaycast = true;
    mistPts.visible = false;
    g.add(mistPts);
    anim.mistParticles = mistPts;
    registerPart("mist-nozzle-rail", "mist-system", g, [0, 0.34, -0.18]);
  }

  // 4c. mist-nodemcu (seated on upper-tier front green perfboard #2!)
  {
    const g = new THREE.Group();
    g.position.set(elecCX - 0.14, 0.74, 0.30);
    addBox(g, 0.28, 0.016, 0.18, M.pcbDark, [0, 0, 0]);
    addBox(g, 0.10, 0.022, 0.09, M.rfShield, [-0.05, 0.018, 0]);
    addBox(g, 0.04, 0.02, 0.045, M.steel, [0.12, 0.016, 0]);
    createPinRow(g, 8, 0.024, M.brass, M.chipBlack, [0, -0.018, 0.074]);
    createPinRow(g, 8, 0.024, M.brass, M.chipBlack, [0, -0.018, -0.074]);
    addBox(g, 0.014, 0.012, 0.014, M.ledCyan, [0.06, 0.014, 0.036]);
    registerPart("mist-nodemcu", "mist-system", g, [-0.26, 0.24, 0.22]);
  }

  // 4d. mist-uln2803 (VERTICAL green perfboard on lower left wall: DIP-18 ULN2803 + black headers +
  //     4-channel ultrasonic mist driver board w/ 4 copper toroid inductors & 4 white JST sockets!)
  {
    const g = new THREE.Group();
    g.position.set(elecLeft + 0.085, 0.52, -0.14);
    g.rotation.y = Math.PI / 2;
    // Vertical green perfboard
    addBox(g, 0.54, 0.26, 0.016, M.perfboard, [0, 0, 0]);
    // DIP-18 ULN2803 Darlington driver IC + dual black female headers
    addBox(g, 0.044, 0.14, 0.024, M.chipBlack, [-0.18, 0.04, 0.018]);
    addBox(g, 0.024, 0.21, 0.026, M.chipBlack, [-0.08, 0.0, 0.020]);
    addBox(g, 0.024, 0.21, 0.026, M.chipBlack, [0.06, 0.0, 0.020]);
    // 4-channel ultrasonic mist driver daughterboard mounted at bottom edge
    const mistDrv = new THREE.Group();
    mistDrv.position.set(0.08, -0.075, 0.032);
    addBox(mistDrv, 0.34, 0.11, 0.014, M.pcbGreen, [0, 0, 0]);
    // 4 copper toroid inductors + 4 white JST sockets
    for (let i = 0; i < 4; i++) {
      const ix = -0.11 + i * 0.074;
      addMesh(mistDrv, new THREE.TorusGeometry(0.018, 0.008, 8, 12), M.copper, [ix, -0.01, 0.018]);
      addCyl(mistDrv, 0.014, 0.014, 0.018, 10, M.chipBlack, [ix, -0.01, 0.016], [Math.PI / 2, 0, 0]);
      addBox(mistDrv, 0.036, 0.024, 0.022, M.jstWhite, [ix, -0.052, 0.016]);
      const lMat = M.ledEmerald.clone();
      anim.ulnLedMats.push(lMat);
      addMesh(mistDrv, new THREE.SphereGeometry(0.008, 8, 8), lMat, [ix, 0.032, 0.014]);
    }
    g.add(mistDrv);
    registerPart("mist-uln2803", "mist-system", g, [-0.30, 0.12, -0.08]);
  }

  // =========================================================================
  // 5. SUBSYSTEM: npk-ec-probe
  //    PTFE optical block + 7x9 PCB sitting cleanly on upper rear soil trough
  //    (X=0.22, Z=-0.22), while DS18B20 probe hangs visibly into the open gap!
  // =========================================================================
  const npkX = 0.22;
  const npkZ = -0.22;

  // 5a. npk-ptfe-chamber
  {
    const g = new THREE.Group();
    g.position.set(npkX, 0.94, npkZ);
    addBox(g, 0.34, 0.018, 0.26, M.aluminum, [0, -0.088, 0]);
    g.add(makeHollowBox(0.28, 0.16, 0.22, 0.028, M.ptfeWhite, { openFront: false }));
    addBox(g, 0.20, 0.10, 0.014, M.ptfeInner, [0, -0.01, -0.01]);
    addCyl(g, 0.05, 0.05, 0.022, 16, M.glassClear, [0, -0.08, 0.01], [0, 0, 0], { noRaycast: true });
    addMesh(g, new THREE.TorusGeometry(0.052, 0.008, 8, 16), M.brass, [0, -0.074, 0.01], [Math.PI / 2, 0, 0]);
    for (const [sx, sz] of [[-0.12, -0.075], [0.12, -0.075], [-0.12, 0.075], [0.12, 0.075]]) {
      addCyl(g, 0.007, 0.007, 0.11, 6, M.brass, [sx, 0.135, sz]);
    }
    registerPart("npk-ptfe-chamber", "npk-ec-probe", g, [0, -0.10, 0.18]);
  }

  // 5b. npk-leds-3wave
  {
    const g = new THREE.Group();
    g.position.set(npkX - 0.07, 0.96, npkZ + 0.01);
    addBox(g, 0.02, 0.06, 0.13, M.pcbDark, [-0.022, 0.01, 0], [0, 0, 0.35]);
    const specs = [
      { z: -0.04, mat: M.npk470Mat, col: 0x3b82f6 },
      { z: 0.0, mat: M.npk625Mat, col: 0xf97316 },
      { z: 0.04, mat: M.npk890Mat, col: 0xdc2626 },
    ];
    for (const sp of specs) {
      const lMat = sp.mat.clone();
      addCyl(g, 0.013, 0.015, 0.032, 10, lMat, [0, 0.008, sp.z], [0, 0, -0.95]);
      const bMat = new THREE.MeshBasicMaterial({
        color: sp.col, transparent: true, opacity: 0.12, side: THREE.DoubleSide,
        depthWrite: false, blending: THREE.AdditiveBlending, clippingPlanes,
      });
      const cone = addMesh(g, new THREE.ConeGeometry(0.04, 0.14, 14, 1, true), bMat, [0.05, -0.032, sp.z * 0.5], [0, 0, 2.25], { castShadow: false, receiveShadow: false, noRaycast: true });
      cone.userData.noRaycast = true;
      anim.npkLeds.push(lMat);
      anim.npkBeams.push(bMat);
    }
    registerPart("npk-leds-3wave", "npk-ec-probe", g, [-0.22, 0.08, 0.24]);
  }

  // 5c. npk-bpw34-mcp6002
  {
    const g = new THREE.Group();
    g.position.set(npkX + 0.07, 0.96, npkZ + 0.01);
    addBox(g, 0.016, 0.065, 0.11, M.pcbGreen, [0.015, 0.008, 0], [0, 0, -0.35]);
    addBox(g, 0.014, 0.036, 0.042, M.glassClear, [0, 0.008, -0.012], [0, 0, -0.35]);
    addBox(g, 0.006, 0.022, 0.024, M.steel, [0.004, 0.008, -0.012], [0, 0, -0.35]);
    addBox(g, 0.014, 0.024, 0.028, M.chipBlack, [0.024, 0.012, 0.026], [0, 0, -0.35]);
    registerPart("npk-bpw34-mcp6002", "npk-ec-probe", g, [0.22, 0.08, 0.24]);
  }

  // 5d. npk-pcb-7x9 (detailed green perfboard with 3 copper MOSFET/LED pads, blue resistors & orange ceramic caps!)
  const pcbGroupPos = new THREE.Vector3(npkX, 1.16, npkZ + 0.04);
  const pcbTiltX = -0.62;
  {
    const g = new THREE.Group();
    g.position.copy(pcbGroupPos);
    g.rotation.set(pcbTiltX, 0, 0);
    addBox(g, 0.44, 0.33, 0.014, M.pcbGreen, [0, 0, 0]);
    addMesh(g, new THREE.PlaneGeometry(0.436, 0.326), M.npkPcbFront, [0, 0, 0.008]);
    addMesh(g, new THREE.PlaneGeometry(0.436, 0.326), M.npkPcbBack, [0, 0, -0.008], [0, Math.PI, 0]);
    // 3 square copper driver pads (for 470 / 625 / 890nm LEDs) + blue resistors + orange ceramic caps!
    for (let i = 0; i < 3; i++) {
      const px = -0.10 + i * 0.085;
      addBox(g, 0.056, 0.052, 0.010, M.copper, [px, -0.075, 0.013]);
      addBox(g, 0.018, 0.014, 0.012, M.chipBlack, [px, -0.075, 0.018]);
      // Blue metal-film resistor beside each pad
      addCyl(g, 0.007, 0.007, 0.036, 8, M.resistorBlue, [px + 0.02, -0.02, 0.016], [0, 0, Math.PI / 2]);
      // Orange ceramic disc capacitor
      addCyl(g, 0.012, 0.012, 0.008, 10, M.ceramicCap, [px + 0.04, 0.06 - i * 0.035, 0.016], [Math.PI / 2, 0, 0]);
    }
    // Twisted red/white output wires exiting lower edge
    addCable(g, [[-0.08, -0.10, 0.016], [-0.04, -0.18, 0.01], [0.06, -0.22, -0.04]], 0.007, M.ledRed);
    addCable(g, [[-0.06, -0.10, 0.016], [-0.02, -0.18, 0.01], [0.08, -0.22, -0.04]], 0.006, M.switchWhite);
    for (const [cx, cy] of [[-0.19, 0.135], [0.19, 0.135], [-0.19, -0.135], [0.19, -0.135]]) {
      addCyl(g, 0.011, 0.011, 0.02, 6, M.brass, [cx, cy, 0.004], [Math.PI / 2, 0, 0]);
    }
    registerPart("npk-pcb-7x9", "npk-ec-probe", g, [0, 0.22, 0.18]);
  }

  // 5e. npk-esp32c3
  {
    const g = new THREE.Group();
    g.position.copy(pcbGroupPos);
    g.rotation.set(pcbTiltX, 0, 0);
    const local = new THREE.Group();
    local.position.set(-0.13, 0.015, 0.03);
    addBox(local, 0.098, 0.15, 0.012, M.pcbDark, [0, 0, 0]);
    addBox(local, 0.064, 0.064, 0.018, M.rfShield, [0, 0.02, 0.014]);
    addBox(local, 0.036, 0.03, 0.018, M.steel, [0, -0.068, 0.012]);
    g.add(local);
    registerPart("npk-esp32c3", "npk-ec-probe", g, [-0.22, 0.34, 0.30]);
  }

  // 5f. npk-ads1115
  {
    const g = new THREE.Group();
    g.position.copy(pcbGroupPos);
    g.rotation.set(pcbTiltX, 0, 0);
    const local = new THREE.Group();
    local.position.set(0.10, 0.05, 0.03);
    addBox(local, 0.11, 0.092, 0.012, M.pcbBlue, [0, 0, 0]);
    addBox(local, 0.026, 0.032, 0.012, M.chipBlack, [0, 0, 0.01]);
    g.add(local);
    registerPart("npk-ads1115", "npk-ec-probe", g, [0.22, 0.36, 0.28]);
  }

  // 5g. npk-ec-ds18b20 (EC prongs seated in soil + DS18B20 routed through rubber grommet cleanly into open gap!)
  {
    const g = new THREE.Group();
    g.position.set(0.56, 0.85, -0.08);
    addBox(g, 0.16, 0.065, 0.09, M.enclosureDark, [0, 0.04, 0]);
    addCyl(g, 0.010, 0.007, 0.24, 10, M.steel, [-0.044, -0.09, 0]);
    addCyl(g, 0.010, 0.007, 0.24, 10, M.steel, [-0.005, -0.09, 0]);
    // Rubber pass-through grommet on underside of soil shelf (local Y = -0.25)
    addCyl(g, 0.024, 0.024, 0.032, 12, M.rubberBlack, [0.04, -0.25, 0.05]);
    // Cable drops cleanly straight through grommet into open gap with clear air gap above catch tray
    addCable(g, [[0.04, 0.02, 0.02], [0.04, -0.25, 0.05], [0.04, -0.34, 0.09], [0.02, -0.41, 0.11]], 0.007, M.rubberBlack);
    addCyl(g, 0.015, 0.015, 0.12, 12, M.rfShield, [0.02, -0.46, 0.11], [0.08, 0, 0]);
    registerPart("npk-ec-ds18b20", "npk-ec-probe", g, [0.32, 0.16, 0.16]);
  }

  // =========================================================================
  // 6. SUBSYSTEM: ai-camera (front-right corner mast looking at hero pest leaf)
  // =========================================================================
  const camHeadPos = new THREE.Vector3(1.16, 1.38, 0.44);
  const camTarget = anim.pestLeafPos;

  // 6a. cam-mast-housing
  {
    const g = new THREE.Group();
    addBox(g, 0.11, 0.032, 0.11, M.darkMetal, [1.26, 1.045, 0.78]);
    addCyl(g, 0.022, 0.026, 0.36, 12, M.aluminum, [1.26, 1.22, 0.78]);
    addCable(g, [[1.26, 1.38, 0.78], [1.22, 1.40, 0.62], [camHeadPos.x, camHeadPos.y, camHeadPos.z]], 0.018, M.darkMetal);
    addMesh(g, new THREE.SphereGeometry(0.034, 12, 12), M.brass, [camHeadPos.x, camHeadPos.y, camHeadPos.z]);

    const head = new THREE.Group();
    head.position.copy(camHeadPos);
    head.lookAt(camTarget);
    head.add(makeHollowBox(0.21, 0.17, 0.24, 0.018, M.enclosureCream, { openFront: true }));
    addBox(head, 0.23, 0.018, 0.09, M.darkMetal, [0, 0.084, 0.14], [0.14, 0, 0]);
    addBox(head, 0.17, 0.14, 0.012, M.glassClear, [0, 0, 0.115], [0, 0, 0], { noRaycast: true });
    g.add(head);

    const dist = camHeadPos.distanceTo(camTarget);
    const scanGrp = new THREE.Group();
    scanGrp.position.copy(camHeadPos);
    scanGrp.lookAt(camTarget);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xa3e635, transparent: true, opacity: 0, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending, clippingPlanes,
    });
    const frustum = new THREE.Mesh(new THREE.ConeGeometry(0.20, dist, 4, 1, true), coneMat);
    frustum.rotation.set(-Math.PI / 2, Math.PI / 4, 0);
    frustum.position.set(0, 0, dist / 2 + 0.08);
    frustum.userData.noRaycast = true;
    scanGrp.add(frustum);
    scanGrp.userData.coneMat = coneMat;

    const ret = new THREE.Mesh(
      new THREE.RingGeometry(0.12, 0.14, 4),
      new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, clippingPlanes })
    );
    ret.position.set(0, 0, dist);
    ret.rotation.z = Math.PI / 4;
    ret.userData.noRaycast = true;
    scanGrp.add(ret);
    anim.aiScanGroup = scanGrp;
    anim.aiReticle = ret;
    g.add(scanGrp);
    registerPart("cam-mast-housing", "ai-camera", g, [-0.10, 0.06, -0.08]);
  }

  // 6b. cam-esp32s3-ov5640
  {
    const g = new THREE.Group();
    g.position.copy(camHeadPos);
    g.lookAt(camTarget);
    addBox(g, 0.14, 0.12, 0.014, M.pcbDark, [0, 0, -0.036]);
    addBox(g, 0.075, 0.075, 0.018, M.rfShield, [0, 0.008, -0.016]);
    addBox(g, 0.095, 0.08, 0.034, M.darkMetal, [0, 0, -0.068]);
    addCable(g, [[0, 0.038, -0.018], [0, 0.052, 0.028], [0, 0.014, 0.056]], 0.008, M.fpcOrange);
    addCyl(g, 0.032, 0.036, 0.048, 18, M.brass, [0, 0, 0.08], [Math.PI / 2, 0, 0]);
    addCyl(g, 0.022, 0.022, 0.022, 18, M.enclosureDark, [0, 0, 0.102], [Math.PI / 2, 0, 0]);
    addCyl(g, 0.015, 0.015, 0.012, 18, M.ledCyan, [0, 0, 0.112], [Math.PI / 2, 0, 0]);
    registerPart("cam-esp32s3-ov5640", "ai-camera", g, [0.18, 0.16, 0.28]);
  }

  // =========================================================================
  // 7. SUBSYSTEM: ai-voice ("Hey Coconut" kiosk resting clearly beside front-right)
  // =========================================================================
  const voicePos = new THREE.Vector3(1.88, 0.0, 0.94);
  const voiceYaw = -0.42;

  // 7a. voice-esp32s3-core
  {
    const g = new THREE.Group();
    g.position.copy(voicePos);
    g.rotation.y = voiceYaw;
    addCyl(g, 0.22, 0.24, 0.045, 22, M.darkMetal, [0, 0.022, 0]);
    const haloMat = M.ledEmerald.clone();
    anim.voiceHalo = haloMat;
    addMesh(g, new THREE.TorusGeometry(0.215, 0.010, 8, 28), haloMat, [0, 0.048, 0], [Math.PI / 2, 0, 0]);
    const body = makeHollowBox(0.42, 0.68, 0.32, 0.028, M.enclosureDark, { openFront: true });
    body.position.set(0, 0.38, 0);
    g.add(body);
    addBox(g, 0.44, 0.02, 0.34, M.aluminum, [0, 0.72, 0]);
    addBox(g, 0.02, 0.68, 0.02, M.ledEmerald, [-0.20, 0.38, 0.16]);
    addBox(g, 0.02, 0.68, 0.02, M.ledEmerald, [0.20, 0.38, 0.16]);
    addBox(g, 0.36, 0.022, 0.26, M.enclosureGray, [0, 0.39, -0.01]);
    addBox(g, 0.22, 0.18, 0.014, M.pcbDark, [0, 0.52, -0.07]);
    addBox(g, 0.09, 0.085, 0.018, M.rfShield, [-0.045, 0.54, -0.05]);
    addBox(g, 0.036, 0.036, 0.012, M.chipBlack, [0.045, 0.55, -0.055]);
    registerPart("voice-esp32s3-core", "ai-voice", g, [0.08, 0.04, -0.10]);
  }

  // 7b. voice-st7789-tft
  {
    const g = new THREE.Group();
    g.position.copy(voicePos);
    g.rotation.y = voiceYaw;
    const bay = new THREE.Group();
    bay.position.set(0, 0.55, 0.155);
    addBox(bay, 0.37, 0.29, 0.028, M.enclosureGray, [0, 0, 0]);
    addBox(bay, 0.33, 0.25, 0.012, M.chipBlack, [0, 0, 0.014]);
    addMesh(bay, new THREE.PlaneGeometry(0.31, 0.232), M.voiceTftMat, [0, 0, 0.022]);
    g.add(bay);
    registerPart("voice-st7789-tft", "ai-voice", g, [0, 0.22, 0.30]);
  }

  // 7c. voice-i2s-audio
  {
    const g = new THREE.Group();
    g.position.copy(voicePos);
    g.rotation.y = voiceYaw;
    addMesh(g, new THREE.PlaneGeometry(0.36, 0.30), M.speakerGrille, [0, 0.22, 0.158]);
    addCyl(g, 0.11, 0.095, 0.058, 20, M.darkMetal, [0, 0.22, 0.068], [Math.PI / 2, 0, 0]);
    addCyl(g, 0.095, 0.04, 0.042, 20, M.rubberBlack, [0, 0.22, 0.098], [Math.PI / 2, 0, 0]);
    addCyl(g, 0.044, 0.044, 0.038, 16, M.copper, [0, 0.22, 0.04], [Math.PI / 2, 0, 0]);
    addCyl(g, 0.072, 0.072, 0.052, 18, M.chipBlack, [0, 0.22, -0.01], [Math.PI / 2, 0, 0]);
    for (const mx of [-0.10, 0.10]) {
      addCyl(g, 0.022, 0.022, 0.014, 12, M.rfShield, [mx, 0.732, 0.06]);
    }
    for (let i = 0; i < 3; i++) {
      const rMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x34d399 : 0xa3e635, transparent: true, opacity: 0,
        side: THREE.DoubleSide, depthWrite: false, clippingPlanes,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.14, 28), rMat);
      ring.position.set(0, 0.32, 0.19);
      ring.userData.noRaycast = true;
      ring.visible = false;
      g.add(ring);
      anim.voiceRings.push({ mesh: ring, mat: rMat, phase: i * 0.33 });
    }
    registerPart("voice-i2s-audio", "ai-voice", g, [0.20, -0.08, 0.28]);
  }

  // =========================================================================
  // 8. RAIN SIMULATION VFX
  // =========================================================================
  {
    const rainCount = 200;
    const rPos = new Float32Array(rainCount * 6);
    for (let i = 0; i < rainCount; i++) {
      const x = -1.6 + rng() * 3.3;
      const y = 1.4 + rng() * 1.3;
      const z = -1.0 + rng() * 2.0;
      anim.rainData.push({ x, y, z, speed: 3.1 + rng() * 1.2 });
      rPos[i * 6] = x; rPos[i * 6 + 1] = y; rPos[i * 6 + 2] = z;
      rPos[i * 6 + 3] = x; rPos[i * 6 + 4] = y - 0.16; rPos[i * 6 + 5] = z;
    }
    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute("position", new THREE.BufferAttribute(rPos, 3));
    const rainLines = new THREE.LineSegments(rGeo, new THREE.LineBasicMaterial({
      color: 0x7dd3fc, transparent: true, opacity: 0.72, clippingPlanes, depthWrite: false,
    }));
    rainLines.visible = false;
    rainLines.userData.noRaycast = true;
    rootGroup.add(rainLines);
    anim.rainDrops = rainLines;
  }

  rootGroup.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(rootGroup);

  // =========================================================================
  // 9. REAL-TIME SIMULATION UPDATE
  // =========================================================================
  function updateSimulation(dt = 0.016, elapsed = 0, simState = {}) {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const rainOn = Boolean(simState.rain);
    const mistOn = Boolean(simState.mist);
    const npkOn = Boolean(simState.npkScan);
    const aiCamOn = Boolean(simState.aiCamScan);
    const voiceOn = Boolean(simState.voiceActive);

    const roofTarget =
      typeof simState.roofOpen === "number"
        ? Math.max(0, Math.min(1, simState.roofOpen))
        : simState.roofOpen ? 1 : 0;
    const prevRoof = anim.roofProgress;
    anim.roofProgress = roofTarget;
    if (Math.abs(roofTarget - anim.roofProgress) < 0.001) anim.roofProgress = roofTarget;

    // 180° FLIP-OVER BOOK-PAGE ROOF PIVOT (0 = closed over right bay, PI/2 = vertical, PI = flipped over left wood lid!)
    if (anim.roofSlideGroup) {
      anim.roofSlideGroup.rotation.z = anim.roofProgress * Math.PI;
    }
    const spin = (anim.roofProgress - prevRoof) * 24;
    if (anim.nemaPulley) anim.nemaPulley.rotation.z += spin;
    if (anim.beltRollerRight) anim.beltRollerRight.rotation.z += spin;

    if (anim.fanBlades) {
      anim.fanBlades.rotation.y += safeDt * (mistOn ? 16 : 7.5);
    }
    // Soft UV purple-blue grow light glows strongest when canopy is closed over right garden bay
    if (anim.uvLight) {
      anim.uvLight.intensity = simState.light ? 5.6 : 0;
      M.uvGrowStrip.emissiveIntensity = simState.light ? 3 : 0;
      M.uvGrowStrip.color.setHex(simState.light ? 0x7c6bff : 0x525766);
    }

    if (anim.limitOpenLed) {
      anim.limitOpenLed.emissiveIntensity = simState.openLimit ? 2.1 + Math.sin(elapsed * 8) * 0.4 : 0.12;
    }
    if (anim.limitCloseLed) {
      anim.limitCloseLed.emissiveIntensity = simState.closeLimit ? 2.1 + Math.sin(elapsed * 8) * 0.4 : 0.12;
    }

    if (anim.rainDrops) {
      anim.rainDrops.visible = rainOn;
      if (rainOn) {
        const attr = anim.rainDrops.geometry.attributes.position;
        const arr = attr.array;
        const roofClosed = anim.roofProgress < 0.5;
        const sheetMinX = roofClosed ? hingeX - 0.02 : -999;
        const sheetMaxX = roofClosed ? hingeX + 1.84 : -999;
        const streakLen = 0.16;
        for (let i = 0; i < anim.rainData.length; i++) {
          const d = anim.rainData[i];
          d.y -= d.speed * safeDt;
          const onSheet = roofClosed && d.z >= -0.82 && d.z <= 0.82 && d.x >= sheetMinX && d.x <= sheetMaxX;
          const onWood = d.z >= -0.90 && d.z <= 0.90 && d.x >= elecLeft && d.x <= elecRight;
          const inTray = d.z >= -0.88 && d.z <= 1.06 && d.x >= bayLeft && d.x <= bayRight;
          const floorY = onSheet ? hingeY + 0.055 : onWood ? topY + 0.055 : inTray ? 0.09 : 0.02;
          if (d.y - streakLen < floorY) {
            d.y = Math.max(floorY + 0.95, 2.25) + (i % 7) * 0.08;
          }
          const topVertY = d.y;
          const botVertY = Math.max(d.y - streakLen, floorY);
          arr[i * 6] = d.x; arr[i * 6 + 1] = topVertY; arr[i * 6 + 2] = d.z;
          arr[i * 6 + 3] = d.x; arr[i * 6 + 4] = botVertY; arr[i * 6 + 5] = d.z;
        }
        attr.needsUpdate = true;
      }
    }
    if (anim.rainGlowMat) {
      anim.rainGlowMat.opacity = rainOn ? 0.34 + 0.14 * Math.sin(elapsed * 6) : 0;
    }

    if (anim.mistParticles) {
      anim.mistParticles.visible = mistOn;
      if (mistOn) {
        anim.mistParticles.material.opacity = 0.66;
        const attr = anim.mistParticles.geometry.attributes.position;
        const arr = attr.array;
        for (let i = 0; i < anim.mistData.length; i++) {
          const p = anim.mistData[i];
          p.life += p.speed * safeDt;
          if (p.life > 1) p.life -= 1;
          const t = p.life;
          arr[i * 3] = p.ox + p.dx * t * 1.2;
          arr[i * 3 + 1] = p.oy + t * (1.42 - t * 1.15) + p.dx * 0.63;
          arr[i * 3 + 2] = p.oz + p.dz * t * 2.1;
        }
        attr.needsUpdate = true;
      }
    }
    if (anim.pumpGroup) {
      anim.pumpGroup.position.x = -0.02 + (mistOn ? Math.sin(elapsed * 55) * 0.004 : 0);
    }
    if (anim.waterVolume) {
      anim.waterVolume.scale.set(1, 1 + Math.sin(elapsed * (mistOn ? 7 : 1.6)) * (mistOn ? 0.02 : 0.006), 1);
    }
    for (let i = 0; i < anim.ulnLedMats.length; i++) {
      anim.ulnLedMats[i].emissiveIntensity = mistOn ? 1.6 + 0.7 * Math.sin(elapsed * 10 + i * 1.1) : 0.12;
    }

    const activeBand = Math.floor(elapsed * 1.8) % 3;
    for (let i = 0; i < anim.npkLeds.length; i++) {
      const isLit = npkOn && i === activeBand;
      anim.npkLeds[i].emissiveIntensity = isLit ? 3.2 : !npkOn ? 0.35 + 0.15 * Math.sin(elapsed * 1.5 + i) : 0.14;
      anim.npkBeams[i].opacity = isLit ? 0.42 + 0.16 * Math.sin(elapsed * 14) : npkOn ? 0.04 : 0.08;
    }

    if (anim.aiScanGroup && anim.aiReticle) {
      anim.aiScanGroup.userData.coneMat.opacity = aiCamOn ? 0.16 + 0.06 * Math.sin(elapsed * 5.2) : 0;
      anim.aiReticle.material.opacity = aiCamOn ? 0.85 : 0;
      if (aiCamOn) {
        const s = 0.96 + 0.10 * Math.sin(elapsed * 6);
        anim.aiReticle.scale.set(s, s, 1);
        anim.aiReticle.rotation.z = Math.PI / 4 + Math.sin(elapsed * 2.4) * 0.14;
      }
    }

    if (anim.voiceHalo) {
      anim.voiceHalo.emissiveIntensity = voiceOn ? 1.8 + 0.8 * Math.sin(elapsed * 7) : 0.45;
    }
    for (const r of anim.voiceRings) {
      r.mesh.visible = voiceOn;
      if (voiceOn) {
        const ph = (elapsed * 1.3 + r.phase) % 1;
        const sc = 0.65 + ph * 2.0;
        r.mesh.scale.set(sc, sc, 1);
        r.mesh.position.z = 0.19 + ph * 0.36;
        r.mat.opacity = (1 - ph) * 0.62;
      }
    }

    if (anim.soilParticles) {
      const attr = anim.soilParticles.geometry.attributes.position;
      const arr = attr.array;
      for (let i = 0; i < anim.soilParticleBase.length; i++) {
        const b = anim.soilParticleBase[i];
        arr[i * 3 + 1] = b.y + Math.sin(elapsed * 1.2 + b.ph) * 0.01;
      }
      attr.needsUpdate = true;
    }

    for (const p of anim.swayPlants) {
      const boost = mistOn || rainOn ? 1.8 : 1.0;
      p.group.rotation.z = Math.sin(elapsed * 1.35 + p.phase) * p.amp * boost;
      p.group.rotation.x = Math.cos(elapsed * 0.95 + p.phase) * p.amp * 0.6 * boost;
    }

    const oledKey = JSON.stringify(simState.device);
    if (oledKey !== anim.lastOled) {
      anim.lastOled = oledKey;
      dynamicTextures.oledScreen.draw(simState.device);
      dynamicTextures.oledScreen.texture.needsUpdate = true;
    }
    anim.voiceTimer += safeDt;
    if (anim.voiceTimer > (voiceOn ? 0.06 : 0.22)) {
      anim.voiceTimer = 0;
      dynamicTextures.voiceTft.draw({ elapsed, voiceActive: voiceOn });
      dynamicTextures.voiceTft.texture.needsUpdate = true;
    }
  }

  return {
    rootGroup,
    subsystemGroups,
    partMap,
    bounds,
    updateSimulation,
  };
}
