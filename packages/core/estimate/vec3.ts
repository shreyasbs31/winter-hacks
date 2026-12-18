import type { Vec3 } from './index';

export const ZERO_VEC3: Vec3 = { x: 0, y: 0, z: 0 };

export function vecAdd(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vecSub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vecScale(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function vecDot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vecNorm(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function vecNormalize(v: Vec3): Vec3 | null {
  const n = vecNorm(v);
  if (!Number.isFinite(n) || n <= 1e-9) {
    return null;
  }
  return vecScale(v, 1 / n);
}

export function vecReject(v: Vec3, unitAxis: Vec3): Vec3 {
  const proj = vecDot(v, unitAxis);
  return vecSub(v, vecScale(unitAxis, proj));
}

export function angleBetweenDeg(a: Vec3, b: Vec3): number {
  const na = vecNorm(a);
  const nb = vecNorm(b);
  if (na <= 1e-9 || nb <= 1e-9) {
    return 0;
  }
  const cosRaw = vecDot(a, b) / (na * nb);
  const cosClamped = Math.max(-1, Math.min(1, cosRaw));
  return (Math.acos(cosClamped) * 180) / Math.PI;
}
