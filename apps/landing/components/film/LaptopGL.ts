/*
 * The film's laptop and the phone's lock screen, drawn with three.js over the room photo. The 3D camera is the photo's
 * own camera (rig.ts), and the film's 2D camera moves become a crop of that view (setViewOffset), so the laptop stays
 * locked to the desk at every zoom. Rendering happens only when the film's state changes.
 */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import {
  CAMERA, FOV, HINGE_Z, LAPTOP, LID_H, PHONE_QUAD, PHONE_TOP, PHOTO_H, PHOTO_W, SCREEN, lidTilt, onDesk,
} from "./rig";

export type LaptopState = {
  /** The stage's size in CSS px. */
  w: number;
  h: number;
  /** The part of the photo the stage shows, in photo px. */
  view: { x: number; y: number; w: number; h: number };
  /** 0 open, 1 closed. */
  closed: number;
  /** What the display shows, and how bright it is (0 off, 1 on). */
  screen: string;
  brightness: number;
  /** The pointer on the display: screenshot percent, how pressed (0–1) and the click ring (0–1). */
  cursor: { x: number; y: number; press: number; ring: number; show: number } | null;
  /** The "Autopilot is on" message on the display, 0–1. */
  toast: number;
  /** The phone's lock screen, 0 dark to 1 lit. */
  phone: number;
  /** How much of each light the room has: evening, night, sunrise (they add up to about 1). */
  light: { evening: number; night: number; dawn: number };
};

const DISPLAY_W = 2400;
const DISPLAY_H = Math.round(DISPLAY_W / 1.561);

function canvas(w: number, h: number) {
  const el = document.createElement("canvas");
  el.width = w;
  el.height = h;
  return [el, el.getContext("2d")!] as const;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

/** The top of the base: keys, trackpad and speaker grilles, on transparent so the aluminium shows through. */
function deckTexture() {
  const W = 2048;
  const H = Math.round((W * (LAPTOP.d - 0.8)) / (LAPTOP.w - 0.8));
  const [el, g] = canvas(W, H);
  const u = W / (LAPTOP.w - 0.8); // px per cm
  // Key well.
  const kx = 5.2 * u;
  const kw = W - 2 * kx;
  const ky = 1.4 * u;
  const rows = [14, 14, 14, 13, 12, 10];
  const keyH = 1.5 * u;
  const gap = 0.3 * u;
  g.fillStyle = "rgba(40,40,44,0.35)";
  roundRect(g, kx - 0.3 * u, ky - 0.3 * u, kw + 0.6 * u, rows.length * (keyH + gap) + 0.4 * u, 0.5 * u);
  g.fill();
  rows.forEach((n, r) => {
    const y = ky + r * (keyH + gap);
    const h = r === 0 ? keyH * 0.62 : keyH;
    if (r === 5) {
      // Bottom row: modifiers, a long space bar, arrow keys.
      const widths = [1, 1, 1, 1.25, 5.6, 1.25, 1, 1, 1];
      const unit = (kw - gap * (widths.length - 1)) / widths.reduce((a, b) => a + b, 0);
      let x = kx;
      widths.forEach((wd) => {
        key(x, y, wd * unit, h);
        x += wd * unit + gap;
      });
      return;
    }
    const wide = r === 1 ? [1.5, 0] : r === 2 ? [1.7, 0] : r === 3 ? [2.3, 0] : [1, 0];
    const units = n - 1 + wide[0]!;
    const unit = (kw - gap * (n - 1)) / units;
    let x = kx;
    for (let i = 0; i < n; i++) {
      const wd = (i === 0 ? wide[0]! : 1) * unit;
      key(x, r === 0 ? y + keyH * 0.38 : y, wd, h);
      x += wd + gap;
    }
  });
  function key(x: number, y: number, w: number, h: number) {
    const grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, "#26272b");
    grad.addColorStop(1, "#121315");
    g.fillStyle = grad;
    roundRect(g, x, y, w, h, 0.22 * u);
    g.fill();
    g.strokeStyle = "rgba(255,255,255,0.07)";
    g.lineWidth = 2;
    g.stroke();
  }
  // Speaker grilles either side of the keys.
  g.fillStyle = "rgba(20,20,24,0.55)";
  for (const sx of [1.6 * u, W - 3.4 * u]) {
    for (let yy = ky; yy < ky + 9.2 * u; yy += 0.36 * u) {
      for (let xx = sx; xx < sx + 1.8 * u; xx += 0.36 * u) {
        g.beginPath();
        g.arc(xx, yy, 0.07 * u, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  // Trackpad.
  const tw = 14.6 * u;
  const th = 8.8 * u;
  const tx = (W - tw) / 2;
  const ty = H - th - 1.1 * u;
  g.fillStyle = "rgba(120,122,128,0.16)";
  roundRect(g, tx, ty, tw, th, 0.6 * u);
  g.fill();
  g.strokeStyle = "rgba(30,30,34,0.35)";
  g.lineWidth = 3;
  g.stroke();
  const tex = new THREE.CanvasTexture(el);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** A crisp macOS-style arrow pointer. */
function cursorTexture() {
  const [el, g] = canvas(256, 256);
  g.scale(256 / 24, 256 / 24);
  g.shadowColor = "rgba(0,0,0,0.45)";
  g.shadowBlur = 1.2;
  g.shadowOffsetY = 0.5;
  const path = new Path2D("M5.5 2.5v16.8l4.2-4.1 2.8 6.6 2.9-1.2-2.8-6.5h5.9Z");
  g.fillStyle = "#fff";
  g.fill(path);
  g.shadowColor = "transparent";
  g.lineJoin = "round";
  g.lineWidth = 1.3;
  g.strokeStyle = "#fff";
  g.stroke(path);
  const inner = new Path2D("M6.9 5.8v10.2l2.9-2.8 2.9 6.9 1.1-.5-2.9-6.8h4.1Z");
  g.fillStyle = "#0c0c0e";
  g.fill(inner);
  const tex = new THREE.CanvasTexture(el);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function toastTexture() {
  const [el, g] = canvas(1400, 180);
  g.fillStyle = "#0f1513";
  roundRect(g, 4, 4, 1392, 172, 86);
  g.fill();
  g.fillStyle = "#2fbf71";
  g.beginPath();
  g.arc(92, 90, 44, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = "#fff";
  g.lineWidth = 11;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.beginPath();
  g.moveTo(72, 91);
  g.lineTo(87, 106);
  g.lineTo(113, 76);
  g.stroke();
  g.fillStyle = "#fff";
  g.font = "600 64px system-ui, -apple-system, 'Segoe UI', sans-serif";
  g.textBaseline = "middle";
  g.fillText("Autopilot is on. Nori takes it from here.", 162, 92);
  const tex = new THREE.CanvasTexture(el);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** The phone's lock screen: wallpaper, the time and two notifications from Nori. Portrait, top at the far edge. */
function lockTexture(icon: HTMLImageElement | null) {
  const W = 720;
  const H = 1520;
  const [el, g] = canvas(W, H);
  const font = (weight: number, size: number) => `${weight} ${size}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  roundRect(g, 0, 0, W, H, 92);
  g.clip();
  const bg = g.createLinearGradient(0, 0, W * 0.5, H);
  bg.addColorStop(0, "#0e1a30");
  bg.addColorStop(0.55, "#1d2e52");
  bg.addColorStop(1, "#4b3c6e");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const halo = g.createRadialGradient(W * 0.75, H * 0.18, 0, W * 0.75, H * 0.18, W * 1.1);
  halo.addColorStop(0, "rgba(130,175,255,0.3)");
  halo.addColorStop(1, "rgba(130,175,255,0)");
  g.fillStyle = halo;
  g.fillRect(0, 0, W, H);
  // Camera hole.
  g.fillStyle = "#020203";
  g.beginPath();
  g.arc(W / 2, 46, 17, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "rgba(255,255,255,0.92)";
  g.textAlign = "center";
  g.font = font(600, 40);
  g.fillText("Tuesday, December 15", W / 2, 196);
  g.font = font(600, 236);
  g.fillText("9:41", W / 2, 420);
  const cards: [string, string][] = [
    ["Application sent", "Brex received Elena’s resume."],
    ["Needs your input", "Linear asked one question only you can answer."],
  ];
  cards.forEach(([title, body], i) => {
    const y = 880 + i * 246;
    g.fillStyle = "rgba(242,242,247,0.9)";
    roundRect(g, 30, y, W - 60, 228, 48);
    g.fill();
    g.save();
    roundRect(g, 58, y + 38, 84, 84, 20);
    g.clip();
    g.fillStyle = "#fbf4ea";
    g.fillRect(58, y + 38, 84, 84);
    // Nori, from the first frame of its idle sprite strip.
    if (icon) g.drawImage(icon, 0, 0, icon.height, icon.height, 60, y + 40, 80, 80);
    g.restore();
    g.textAlign = "left";
    g.fillStyle = "rgba(60,60,67,0.66)";
    g.font = font(500, 26);
    g.fillText("NORI", 168, y + 58);
    g.textAlign = "right";
    g.fillText("now", W - 64, y + 58);
    g.textAlign = "left";
    g.fillStyle = "#111";
    g.font = font(650, 36);
    g.fillText(title, 168, y + 106);
    g.fillStyle = "#2c2c2e";
    g.font = font(400, 31);
    let line = "";
    let ly = y + 150;
    for (const word of body.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (g.measureText(next).width > W - 64 - 168 && line) {
        g.fillText(line, 168, ly);
        line = word;
        ly += 36;
      } else line = next;
    }
    g.fillText(line, 168, ly);
  });
  g.fillStyle = "rgba(255,255,255,0.7)";
  roundRect(g, W / 2 - 110, H - 34, 220, 10, 5);
  g.fill();
  const tex = new THREE.CanvasTexture(el);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  return tex;
}

/** A flat rounded rectangle (x across, y along), UVs spanning it 0–1. */
function roundedPlate(w: number, l: number, r: number) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2 + r, -l / 2);
  s.lineTo(w / 2 - r, -l / 2);
  s.quadraticCurveTo(w / 2, -l / 2, w / 2, -l / 2 + r);
  s.lineTo(w / 2, l / 2 - r);
  s.quadraticCurveTo(w / 2, l / 2, w / 2 - r, l / 2);
  s.lineTo(-w / 2 + r, l / 2);
  s.quadraticCurveTo(-w / 2, l / 2, -w / 2, l / 2 - r);
  s.lineTo(-w / 2, -l / 2 + r);
  s.quadraticCurveTo(-w / 2, -l / 2, -w / 2 + r, -l / 2);
  return s;
}

function softSpot(inner: string, outer: string) {
  const [el, g] = canvas(256, 256);
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(el);
}

/** A soft dark rectangle for the contact shadow under the base. */
function contactShadow() {
  const [el, g] = canvas(512, 384);
  g.filter = "blur(18px)";
  g.fillStyle = "rgba(0,0,0,0.85)";
  roundRect(g, 46, 46, 420, 292, 30);
  g.fill();
  return new THREE.CanvasTexture(el);
}

export function createLaptop(el: HTMLCanvasElement, onFrame?: () => void) {
  const renderer = new THREE.WebGLRenderer({ canvas: el, alpha: true, antialias: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  RectAreaLightUniformsLib.init();
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  room.dispose();

  const camera = new THREE.PerspectiveCamera(FOV, PHOTO_W / PHOTO_H, 2, 2000);
  camera.position.set(0, CAMERA.height, 0);
  camera.rotation.x = -CAMERA.pitch;

  const { w: W, d: D, base: B, lid: T } = LAPTOP;
  const centerZ = HINGE_Z + D / 2;

  // Desk: receives the laptop's shadow; the photo shows through everywhere else.
  const desk = new THREE.Mesh(new THREE.PlaneGeometry(260, 160), new THREE.ShadowMaterial({ opacity: 0.32 }));
  desk.rotation.x = -Math.PI / 2;
  desk.position.set(0, 0, centerZ);
  desk.receiveShadow = true;
  scene.add(desk);

  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(W + 5, D + 5),
    new THREE.MeshBasicMaterial({ map: contactShadow(), transparent: true, opacity: 0.75, depthWrite: false }),
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.set(0, 0.02, centerZ + 0.3);
  scene.add(contact);

  // The display's light pooling on the desk in front of the laptop.
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(W * 1.5, D * 1.1),
    new THREE.MeshBasicMaterial({ map: softSpot("rgba(190,215,255,0.55)", "rgba(190,215,255,0)"), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  pool.rotation.x = -Math.PI / 2;
  pool.position.set(0, 0.03, centerZ + D * 0.35);
  scene.add(pool);

  const alu = new THREE.MeshPhysicalMaterial({ color: 0xb9bbbf, metalness: 1, roughness: 0.4, envMapIntensity: 0.8 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1d1e21, metalness: 0.7, roughness: 0.38 });

  const base = new THREE.Mesh(new RoundedBoxGeometry(W, B, D, 6, 0.6), alu);
  base.position.set(0, B / 2, centerZ);
  base.castShadow = base.receiveShadow = true;
  scene.add(base);

  const deck = new THREE.Mesh(
    new THREE.PlaneGeometry(W - 0.8, D - 0.8),
    new THREE.MeshStandardMaterial({ map: deckTexture(), transparent: true, metalness: 0.2, roughness: 0.55 }),
  );
  deck.rotation.x = -Math.PI / 2;
  deck.position.set(0, B + 0.004, centerZ);
  deck.receiveShadow = true;
  scene.add(deck);

  // A thumb notch at the front edge.
  const notch = new THREE.Mesh(new THREE.BoxGeometry(7, 0.12, 0.6), dark);
  notch.position.set(0, B - 0.05, HINGE_Z + D - 0.12);
  scene.add(notch);

  // Hinge: a dark barrel along the back, between the two lid mounts.
  const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, W - 6, 32), dark);
  hinge.rotation.z = Math.PI / 2;
  hinge.position.set(0, B + 0.05, HINGE_Z + 0.45);
  hinge.castShadow = true;
  scene.add(hinge);

  // Lid, pivoting on the hinge. In its own frame: x across, y up from the hinge, z out of the display.
  const lid = new THREE.Group();
  lid.position.set(0, B + T / 2, HINGE_Z + T / 2);
  scene.add(lid);

  const shell = new THREE.Mesh(new RoundedBoxGeometry(W, LID_H, T, 6, 0.26), alu);
  shell.position.set(0, LID_H / 2, 0);
  shell.castShadow = shell.receiveShadow = true;
  lid.add(shell);

  const bezel = new THREE.Mesh(
    new THREE.PlaneGeometry(W - 0.4, LID_H - 0.4),
    new THREE.MeshStandardMaterial({ color: 0x030304, metalness: 0, roughness: 0.55, envMapIntensity: 0.04 }),
  );
  bezel.position.set(0, LID_H / 2, T / 2 + 0.006);
  lid.add(bezel);

  const displayMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const display = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN.w, SCREEN.h), displayMat);
  const displayY = LID_H - SCREEN.top - SCREEN.h / 2;
  display.position.set(0, displayY, T / 2 + 0.012);
  lid.add(display);

  // Glass: a faint reflection of the room across the display.
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(SCREEN.w, SCREEN.h),
    new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.06, depthWrite: false }),
  );
  glass.position.set(0, displayY, T / 2 + 0.03);
  lid.add(glass);

  const cursorSize = SCREEN.w * 0.019;
  const cursor = new THREE.Mesh(
    new THREE.PlaneGeometry(cursorSize, cursorSize),
    new THREE.MeshBasicMaterial({ map: cursorTexture(), transparent: true, toneMapped: false, depthWrite: false }),
  );
  cursor.renderOrder = 3;
  lid.add(cursor);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.34, 0.42, 48),
    new THREE.MeshBasicMaterial({ color: 0x1b6cff, transparent: true, toneMapped: false, depthWrite: false }),
  );
  ring.renderOrder = 2;
  lid.add(ring);

  const toastW = SCREEN.w * 0.4;
  const toast = new THREE.Mesh(
    new THREE.PlaneGeometry(toastW, (toastW * 180) / 1400),
    new THREE.MeshBasicMaterial({ map: toastTexture(), transparent: true, toneMapped: false, depthWrite: false }),
  );
  toast.renderOrder = 2;
  lid.add(toast);

  const glow = new THREE.RectAreaLight(0xdfe9ff, 0, SCREEN.w, SCREEN.h);
  glow.position.set(0, displayY, T / 2 + 0.2);
  // A light shines along its own −z; turn it to face out of the display, toward the keyboard.
  glow.rotation.y = Math.PI;
  lid.add(glow);

  // The phone on the desk: a 3D phone laid exactly over the one in the photo (whose glass corners rig.ts gives), so it
  // stays sharp at any zoom and its lock screen can light up.
  const q = PHONE_QUAD.map(([u, v]) => new THREE.Vector3(...onDesk(u, v, PHONE_TOP)));
  const across = q[1]!.clone().sub(q[0]!).add(q[2]!.clone().sub(q[3]!)).multiplyScalar(0.5);
  const along = q[3]!.clone().sub(q[0]!).add(q[2]!.clone().sub(q[1]!)).multiplyScalar(0.5);
  const glassW = across.length();
  const glassL = along.length();
  const phoneCenter = q.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(0.25);
  const phone = new THREE.Group();
  phone.position.set(phoneCenter.x, 0, phoneCenter.z);
  phone.rotation.y = Math.atan2(-across.z, across.x);
  scene.add(phone);
  const bodyW = glassW + 0.8;
  const bodyL = glassL + 0.98;
  const bevel = 0.2;
  const bodyGeo = new THREE.ExtrudeGeometry(roundedPlate(bodyW - 2 * bevel, bodyL - 2 * bevel, 0.95), {
    depth: PHONE_TOP - 2 * bevel,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 5,
    curveSegments: 16,
  });
  bodyGeo.rotateX(-Math.PI / 2);
  bodyGeo.translate(0, bevel, 0);
  const body = new THREE.Mesh(bodyGeo, new THREE.MeshPhysicalMaterial({ color: 0x232428, metalness: 0.75, roughness: 0.32, clearcoat: 0.4 }));
  body.castShadow = body.receiveShadow = true;
  phone.add(body);
  const plate = (w: number, l: number, r: number) => {
    const geo = new THREE.ShapeGeometry(roundedPlate(w, l, r), 16);
    const uv = geo.attributes.uv!;
    const pos = geo.attributes.position!;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, (pos.getX(k) + w / 2) / w, (pos.getY(k) + l / 2) / l);
    geo.rotateX(-Math.PI / 2);
    return geo;
  };
  const glassTop = new THREE.Mesh(
    plate(bodyW - 0.3, bodyL - 0.3, 0.85),
    // The window light comes from behind at nearly the mirror angle; real glass there reads dark, so its glare is held down.
    new THREE.MeshPhysicalMaterial({ color: 0x0a0b0d, metalness: 0, roughness: 0.3, specularIntensity: 0.2, envMapIntensity: 0.05 }),
  );
  glassTop.position.y = PHONE_TOP + 0.004;
  phone.add(glassTop);
  const phoneMat = new THREE.MeshBasicMaterial({ map: lockTexture(null), transparent: true, opacity: 0, toneMapped: false, depthWrite: false });
  const lockScreen = new THREE.Mesh(plate(glassW, glassL, 0.72), phoneMat);
  lockScreen.position.y = PHONE_TOP + 0.009;
  lockScreen.renderOrder = 2;
  phone.add(lockScreen);
  const icon = new Image();
  icon.onload = () => {
    phoneMat.map?.dispose();
    phoneMat.map = lockTexture(icon);
    phoneMat.needsUpdate = true;
    schedule();
  };
  icon.src = "/nori/rows/idle.webp";
  const phoneGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(30, 30),
    new THREE.MeshBasicMaterial({ map: softSpot("rgba(150,180,255,0.6)", "rgba(150,180,255,0)"), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  phoneGlow.rotation.x = -Math.PI / 2;
  phoneGlow.position.set(phoneCenter.x, 0.04, phoneCenter.z);
  scene.add(phoneGlow);

  // Lights: the desk lamp on the left, the window behind, the room's fill.
  const lampAt = onDesk(125, 515, 0);
  const lamp = new THREE.PointLight(0xffb066, 0, 0, 0);
  lamp.position.set(lampAt[0], 24, lampAt[2] + 2);
  scene.add(lamp);
  const sun = new THREE.DirectionalLight(0xffffff, 0);
  sun.position.set(-60, 130, centerZ - 260);
  sun.target.position.set(0, 0, centerZ);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -45;
  sun.shadow.camera.right = 45;
  sun.shadow.camera.top = 45;
  sun.shadow.camera.bottom = -45;
  sun.shadow.camera.near = 50;
  sun.shadow.camera.far = 500;
  sun.shadow.radius = 6;
  sun.shadow.bias = -0.0004;
  scene.add(sun, sun.target);
  const lampKey = new THREE.DirectionalLight(0xffb066, 0);
  lampKey.position.set(lampAt[0] - 10, 60, lampAt[2] + 30);
  lampKey.target.position.set(0, 0, centerZ);
  lampKey.castShadow = true;
  lampKey.shadow.mapSize.set(1024, 1024);
  Object.assign(lampKey.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 10, far: 300 });
  lampKey.shadow.radius = 8;
  scene.add(lampKey, lampKey.target);
  const fill = new THREE.HemisphereLight(0xd8c8b8, 0x3a2414, 0);
  scene.add(fill);

  // Display images, loaded once and swapped.
  const loader = new THREE.TextureLoader();
  const textures = new Map<string, THREE.Texture>();
  function texture(src: string) {
    let t = textures.get(src);
    if (!t) {
      t = loader.load(src, () => schedule());
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = maxAniso;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      textures.set(src, t);
    }
    return t;
  }

  let state: LaptopState | null = null;
  let frame = 0;
  let size = { w: 0, h: 0, dpr: 0 };
  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  const col = (a: number, b: number, c: number, l: LaptopState["light"]) => {
    const ca = new THREE.Color(a);
    const cb = new THREE.Color(b);
    const cc = new THREE.Color(c);
    return ca.multiplyScalar(l.evening).add(cb.multiplyScalar(l.night)).add(cc.multiplyScalar(l.dawn));
  };

  function draw() {
    frame = 0;
    const st = state;
    if (!st) return;
    const dpr = Math.min(window.devicePixelRatio || 1, st.w < 740 ? 2 : 1.75);
    if (size.w !== st.w || size.h !== st.h || size.dpr !== dpr) {
      renderer.setPixelRatio(dpr);
      renderer.setSize(st.w, st.h, false);
      size = { w: st.w, h: st.h, dpr };
    }
    camera.setViewOffset(PHOTO_W, PHOTO_H, st.view.x, st.view.y, st.view.w, st.view.h);
    camera.updateProjectionMatrix();

    lid.rotation.x = (lidTilt(st.closed) * Math.PI) / 180;
    const map = texture(st.screen);
    if (displayMat.map !== map) {
      displayMat.map = map;
      displayMat.needsUpdate = true;
    }
    const on = st.brightness;
    displayMat.color.setScalar(0.03 + 0.9 * on);
    const L = st.light;
    const night = L.night;
    glow.intensity = on * (1 - st.closed) * mix(1.1, 2.6, night);
    (pool.material as THREE.MeshBasicMaterial).opacity = on * (1 - st.closed) * mix(0.35, 0.8, night) * (1 - L.dawn);

    const c = st.cursor;
    cursor.visible = !!c && c.show > 0.01;
    ring.visible = !!c && c.ring > 0.01;
    if (c) {
      const x = (c.x / 100 - 0.5) * SCREEN.w;
      const y = displayY + (0.5 - c.y / 100) * SCREEN.h;
      const s = 1 - 0.14 * c.press;
      // The arrow's tip is its texture's top-left area.
      cursor.position.set(x + cursorSize * 0.3 * s, y - cursorSize * 0.33 * s, T / 2 + 0.05);
      cursor.scale.setScalar(s);
      (cursor.material as THREE.MeshBasicMaterial).opacity = c.show;
      ring.position.set(x, y, T / 2 + 0.04);
      ring.scale.setScalar(0.6 + c.ring * 1.6);
      (ring.material as THREE.MeshBasicMaterial).opacity = (1 - c.ring) * 0.55 * Math.min(1, c.ring * 6);
    }
    toast.visible = st.toast > 0.01;
    toast.position.set(0, displayY - SCREEN.h * 0.38 + (1 - st.toast) * -0.4, T / 2 + 0.045);
    (toast.material as THREE.MeshBasicMaterial).opacity = st.toast;

    phoneMat.opacity = st.phone;
    lockScreen.visible = st.phone > 0.01;
    (phoneGlow.material as THREE.MeshBasicMaterial).opacity = st.phone * 0.9;

    lamp.intensity = mix(1.4, 1.2, night) * (1 - L.dawn * 0.75);
    lampKey.intensity = mix(0.55, 0.5, night) * (1 - L.dawn * 0.8);
    sun.color.copy(col(0xffb48a, 0x8090b8, 0xffd59c, L));
    sun.intensity = 0.8 * L.evening + 0.08 * night + 3.2 * L.dawn;
    fill.color.copy(col(0xcab3a6, 0x6a6a7e, 0xffe2c0, L));
    fill.intensity = 0.22 * L.evening + 0.18 * night + 1.2 * L.dawn;
    scene.environmentIntensity = 0.19 * L.evening + 0.11 * night + 0.6 * L.dawn;
    alu.color.copy(col(0xa8a099, 0x8f95a0, 0xd8d1c8, L));

    renderer.render(scene, camera);
    onFrame?.();
  }

  return {
    update(next: LaptopState) {
      state = next;
      schedule();
    },
    preload(srcs: string[]) {
      srcs.forEach(texture);
    },
    dispose() {
      cancelAnimationFrame(frame);
      textures.forEach((t) => t.dispose());
      pmrem.dispose();
      renderer.dispose();
    },
  };
}
