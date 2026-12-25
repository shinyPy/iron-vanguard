export interface Vec2 {
  x: number;
  y: number;
}

export interface RectAABB {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function distSq(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function normalize(x: number, y: number): Vec2 {
  const len = Math.hypot(x, y);
  if (len <= 1e-6) {
    return { x: 0, y: 0 };
  }
  return { x: x / len, y: y / len };
}

export function circleIntersectsAABB(
  cx: number,
  cy: number,
  radius: number,
  rect: RectAABB
): boolean {
  const closestX = clamp(cx, rect.x, rect.x + rect.width);
  const closestY = clamp(cy, rect.y, rect.y + rect.height);
  const dx = cx - closestX;
  const dy = cy - closestY;
  return dx * dx + dy * dy < radius * radius;
}

/**
 * Resolves circle overlap against a single AABB and returns the adjusted center.
 */
export function resolveCircleAABB(
  cx: number,
  cy: number,
  radius: number,
  rect: RectAABB
): Vec2 {
  const closestX = clamp(cx, rect.x, rect.x + rect.width);
  const closestY = clamp(cy, rect.y, rect.y + rect.height);
  const dx = cx - closestX;
  const dy = cy - closestY;
  const dSq = dx * dx + dy * dy;

  if (dSq >= radius * radius) {
    return { x: cx, y: cy };
  }

  if (dSq > 1e-8) {
    const d = Math.sqrt(dSq);
    const push = radius - d;
    return {
      x: cx + (dx / d) * push,
      y: cy + (dy / d) * push,
    };
  }

  // Circle center is inside the AABB: push out along the shortest axis
  const leftPen = cx - rect.x;
  const rightPen = rect.x + rect.width - cx;
  const topPen = cy - rect.y;
  const bottomPen = rect.y + rect.height - cy;
  const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);

  if (minPen === leftPen) return { x: rect.x - radius, y: cy };
  if (minPen === rightPen) return { x: rect.x + rect.width + radius, y: cy };
  if (minPen === topPen) return { x: cx, y: rect.y - radius };
  return { x: cx, y: rect.y + rect.height + radius };
}

/**
 * Slab method line-segment vs AABB intersection test.
 */
export function segmentIntersectsAABB(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rect: RectAABB
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-8) {
    if (x1 < rect.x || x1 > rect.x + rect.width) return false;
  } else {
    const invD = 1 / dx;
    let t1 = (rect.x - x1) * invD;
    let t2 = (rect.x + rect.width - x1) * invD;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  if (Math.abs(dy) < 1e-8) {
    if (y1 < rect.y || y1 > rect.y + rect.height) return false;
  } else {
    const invD = 1 / dy;
    let t1 = (rect.y - y1) * invD;
    let t2 = (rect.y + rect.height - y1) * invD;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  return true;
}

export function hasLineOfSight(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  obstacles: readonly RectAABB[]
): boolean {
  for (const obs of obstacles) {
    if (segmentIntersectsAABB(x1, y1, x2, y2, obs)) {
      return false;
    }
  }
  return true;
}
