import {
  circleIntersectsAABB,
  clamp,
  distSq,
  normalize,
  resolveCircleAABB,
  segmentIntersectsAABB,
  type MapLayout,
  type RectAABB,
  type Vec2,
} from '@iron-vanguard/shared';

export function safeFinite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

export function safeAtan2(dy: number, dx: number, fallback = 0): number {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    return safeFinite(fallback, 0);
  }
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) {
    return safeFinite(fallback, 0);
  }
  const angle = Math.atan2(dy, dx);
  return Number.isFinite(angle) ? angle : safeFinite(fallback, 0);
}

export function normalizeAngle(angle: number): number {
  let a = safeFinite(angle, 0);
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function rotateTowardAngle(
  current: number,
  target: number,
  maxDelta: number
): number {
  const diff = normalizeAngle(target - current);
  if (Math.abs(diff) <= maxDelta) {
    return normalizeAngle(target);
  }
  return normalizeAngle(current + Math.sign(diff) * maxDelta);
}

export function clampMoveVector(x: number, y: number): Vec2 {
  const sx = safeFinite(x, 0);
  const sy = safeFinite(y, 0);
  const len = Math.hypot(sx, sy);
  if (len <= 1e-6) {
    return { x: 0, y: 0 };
  }
  if (len > 1) {
    return {
      x: clamp(sx / len, -1, 1),
      y: clamp(sy / len, -1, 1),
    };
  }
  return {
    x: clamp(sx, -1, 1),
    y: clamp(sy, -1, 1),
  };
}

function inflateRect(rect: RectAABB, margin: number): RectAABB {
  return {
    x: rect.x - margin,
    y: rect.y - margin,
    width: rect.width + margin * 2,
    height: rect.height + margin * 2,
  };
}

function segmentBlockedByObstacles(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  obstacles: readonly RectAABB[],
  margin: number
): boolean {
  for (const obs of obstacles) {
    if (segmentIntersectsAABB(x1, y1, x2, y2, inflateRect(obs, margin))) {
      return true;
    }
  }
  return false;
}

function pointWithinBounds(
  x: number,
  y: number,
  margin: number,
  map: MapLayout
): boolean {
  return (
    x >= margin &&
    x <= map.width - margin &&
    y >= margin &&
    y <= map.height - margin
  );
}

export function isPointClearOfObstacles(
  x: number,
  y: number,
  radius: number,
  map: MapLayout
): boolean {
  if (!pointWithinBounds(x, y, radius + 4, map)) {
    return false;
  }
  for (const obs of map.obstacles) {
    if (circleIntersectsAABB(x, y, radius + 4, obs)) {
      return false;
    }
  }
  return true;
}

/**
 * Computes an obstacle-avoiding movement direction using multi-whisker ray probes,
 * tangential wall sliding, and map boundary repulsion so units never get stuck on walls.
 */
export function steerAroundObstacles(
  x: number,
  y: number,
  radius: number,
  desiredX: number,
  desiredY: number,
  map: MapLayout,
  probeDistance = 88,
  preferredTurnSign = 1
): Vec2 {
  const desired = normalize(safeFinite(desiredX, 0), safeFinite(desiredY, 0));
  if (desired.x === 0 && desired.y === 0) {
    return { x: 0, y: 0 };
  }

  const clearance = radius + 6;
  const baseAngle = Math.atan2(desired.y, desired.x);
  const probeEndX = x + desired.x * probeDistance;
  const probeEndY = y + desired.y * probeDistance;

  let steerX = desired.x;
  let steerY = desired.y;

  const centerBlocked =
    !pointWithinBounds(probeEndX, probeEndY, clearance, map) ||
    segmentBlockedByObstacles(x, y, probeEndX, probeEndY, map.obstacles, clearance);

  if (centerBlocked) {
    const sign = preferredTurnSign >= 0 ? 1 : -1;
    const offsetsRad = [
      sign * 0.48,
      -sign * 0.48,
      sign * 0.96,
      -sign * 0.96,
      sign * 1.45,
      -sign * 1.45,
      sign * 1.95,
      -sign * 1.95,
    ];

    let found = false;
    for (const offset of offsetsRad) {
      const candidateAngle = baseAngle + offset;
      const cx = Math.cos(candidateAngle);
      const cy = Math.sin(candidateAngle);
      const len = probeDistance * 0.85;
      const ex = x + cx * len;
      const ey = y + cy * len;
      if (
        pointWithinBounds(ex, ey, clearance, map) &&
        !segmentBlockedByObstacles(x, y, ex, ey, map.obstacles, clearance)
      ) {
        steerX = cx;
        steerY = cy;
        found = true;
        break;
      }
    }

    if (!found) {
      // Fallback: tangential slide perpendicular to desired vector
      steerX = -desired.y * sign;
      steerY = desired.x * sign;
    }
  }

  // Add smooth repulsion & tangential slide from any immediately adjacent obstacles
  const touchMargin = radius + 16;
  for (const obs of map.obstacles) {
    const closestX = clamp(x, obs.x, obs.x + obs.width);
    const closestY = clamp(y, obs.y, obs.y + obs.height);
    const dx = x - closestX;
    const dy = y - closestY;
    const dSq = dx * dx + dy * dy;
    if (dSq < touchMargin * touchMargin && dSq > 1e-6) {
      const d = Math.sqrt(dSq);
      const nx = dx / d;
      const ny = dy / d;
      const weight = (touchMargin - d) / touchMargin;
      // Push away from wall normal
      steerX += nx * weight * 1.35;
      steerY += ny * weight * 1.35;

      // Add tangential slide component aligned with desired direction
      const tx1 = -ny;
      const ty1 = nx;
      const dot = tx1 * desired.x + ty1 * desired.y;
      const tSign = dot >= 0 ? 1 : -1;
      steerX += tx1 * tSign * weight * 0.65;
      steerY += ty1 * tSign * weight * 0.65;
    }
  }

  // Soft boundary repulsion so units stay comfortably inside the arena
  const edgeMargin = radius + 24;
  if (x < edgeMargin) steerX += ((edgeMargin - x) / edgeMargin) * 1.2;
  if (x > map.width - edgeMargin) {
    steerX -= ((x - (map.width - edgeMargin)) / edgeMargin) * 1.2;
  }
  if (y < edgeMargin) steerY += ((edgeMargin - y) / edgeMargin) * 1.2;
  if (y > map.height - edgeMargin) {
    steerY -= ((y - (map.height - edgeMargin)) / edgeMargin) * 1.2;
  }

  return normalize(steerX, steerY);
}

export interface PositionedEntity {
  id: string;
  x: number;
  y: number;
  radius: number;
}

/**
 * Computes soft separation force away from neighboring entities to prevent stacking.
 */
export function computeSeparation(
  selfId: string,
  x: number,
  y: number,
  selfRadius: number,
  neighbors: readonly PositionedEntity[],
  extraSpacing = 24
): Vec2 {
  let sx = 0;
  let sy = 0;
  for (const other of neighbors) {
    if (other.id === selfId) continue;
    const minDist = selfRadius + other.radius + extraSpacing;
    const dSq = distSq(other.x, other.y, x, y);
    if (dSq < minDist * minDist) {
      if (dSq > 1e-6) {
        const d = Math.sqrt(dSq);
        const strength = (minDist - d) / minDist;
        sx += ((x - other.x) / d) * strength;
        sy += ((y - other.y) / d) * strength;
      } else {
        sx += 0.5;
        sy += 0.5;
      }
    }
  }
  return { x: sx, y: sy };
}

/**
 * Clamps and resolves a mobile entity's position against map bounds and obstacles.
 */
export function resolveEntityPosition(
  x: number,
  y: number,
  radius: number,
  map: MapLayout
): Vec2 {
  let rx = clamp(safeFinite(x, map.width * 0.5), radius, map.width - radius);
  let ry = clamp(safeFinite(y, map.height * 0.5), radius, map.height - radius);

  for (const obs of map.obstacles) {
    const resolved = resolveCircleAABB(rx, ry, radius, obs);
    rx = resolved.x;
    ry = resolved.y;
  }

  return {
    x: clamp(rx, radius, map.width - radius),
    y: clamp(ry, radius, map.height - radius),
  };
}
