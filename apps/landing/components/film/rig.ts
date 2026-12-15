/*
 * The room photo's camera, recovered from the phone lying on the desk (its screen is a rectangle of known shape), and
 * the laptop's measurements. Units are centimetres, with the desk top at y = 0 and the camera straight above x = 0.
 * Plain math, no three.js, so the film can place Nori and frame its shots before the 3D laptop has loaded.
 */

/** The room pictures are 1280 × 720; everything is placed in their pixels ("photo px"). */
export const PHOTO_W = 1280;
export const PHOTO_H = 720;
/** Focal length in photo px, downward tilt (radians) and height above the desk (cm). */
export const CAMERA = { f: 1614.83, pitch: 0.196181, height: 43.462 };
/** Vertical field of view in degrees, for three.js. */
export const FOV = (2 * Math.atan(PHOTO_H / 2 / CAMERA.f) * 180) / Math.PI;

const c = Math.cos(CAMERA.pitch);
const s = Math.sin(CAMERA.pitch);

/** World point (cm) → photo px. */
export function project(x: number, y: number, z: number) {
  const dy = y - CAMERA.height;
  const right = x;
  const up = c * dy - s * z;
  const fwd = -s * dy - c * z;
  return { x: PHOTO_W / 2 + (CAMERA.f * right) / fwd, y: PHOTO_H / 2 - (CAMERA.f * up) / fwd };
}

/** Photo px → the point at height y (cm) above the desk that the pixel looks at. */
export function onDesk(u: number, v: number, y = 0): [number, number, number] {
  const a = (u - PHOTO_W / 2) / CAMERA.f;
  const b = -(v - PHOTO_H / 2) / CAMERA.f;
  // Ray direction: right * a + up * b + forward.
  const dx = a;
  const dy = b * c - s;
  const dz = -b * s - c;
  const t = (y - CAMERA.height) / dy;
  return [dx * t, y, dz * t];
}

/** A large 16–17" laptop: width, depth, base thickness, lid thickness (cm), and how far back the open lid leans. */
export const LAPTOP = { w: 38, d: 26.4, base: 1.6, lid: 0.55, lean: 22 };
/** The back edge of the base, chosen so the hinge sits a little behind the middle of the desk. */
export const HINGE_Z = onDesk(640, 536, LAPTOP.base)[2];
/** The lid's own height (it covers the base when closed) and the display's size and place on it. */
export const LID_H = LAPTOP.d - LAPTOP.lid;
export const SCREEN = { w: LAPTOP.w - 1.6, h: (LAPTOP.w - 1.6) / 1.561, top: 0.55 };

/** The lid's angle about the hinge: 0 open (leaning back), 1 closed. Degrees from vertical. */
export function lidTilt(closed: number) {
  return -LAPTOP.lean + (90 + LAPTOP.lean) * closed;
}

/** A point on the display, from screenshot percent (0–100), with the lid at `closed`. World cm. */
export function screenPoint(px: number, py: number, closed = 0): [number, number, number] {
  const tilt = (lidTilt(closed) * Math.PI) / 180;
  // In the lid's own frame: x across, up along the lid from the hinge, out of the display.
  const lx = (px / 100 - 0.5) * SCREEN.w;
  const up = LID_H - SCREEN.top - (py / 100) * SCREEN.h;
  const out = LAPTOP.lid / 2 + 0.02;
  const py0 = LAPTOP.base + LAPTOP.lid / 2;
  const pz0 = HINGE_Z + LAPTOP.lid / 2;
  // Rotation about x by tilt: up (0,1,0) → (0, cos, sin), out (0,0,1) → (0, -sin, cos).
  return [lx, py0 + up * Math.cos(tilt) - out * Math.sin(tilt), pz0 + up * Math.sin(tilt) + out * Math.cos(tilt)];
}

/** The open display's bounding box in photo px, for the camera's zoom into it. */
export const SCREEN_RECT = (() => {
  const pts = [screenPoint(0, 0), screenPoint(100, 0), screenPoint(100, 100), screenPoint(0, 100)].map(([x, y, z]) => project(x, y, z));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
})();

/** The laptop's outline in photo px (open lid top to the base's front edge), for framing the desk shots. */
export const LAPTOP_RECT = (() => {
  const top = project(0, ...screenPoint(50, 0).slice(1) as [number, number]).y - 6;
  const front = project(0, 0, HINGE_Z + LAPTOP.d).y;
  const left = project(-LAPTOP.w / 2, 0, HINGE_Z + LAPTOP.d).x;
  const right = project(LAPTOP.w / 2, 0, HINGE_Z + LAPTOP.d).x;
  return { x: left, y: top, w: right - left, h: front - top };
})();

/** Where Nori sits on the closed lid: its middle, on top. Photo px. */
export const LID_SEAT = (() => {
  const p = project(0, LAPTOP.base + LAPTOP.lid, HINGE_Z + LAPTOP.d * 0.42);
  return { x: p.x, y: p.y };
})();

/** The phone already on the desk in the picture: its glass, corner by corner (photo px), and its top's height (cm). */
export const PHONE_QUAD: [number, number][] = [[945, 551], [1021, 549], [1081, 605], [993, 608]];
export const PHONE_TOP = 0.8;
