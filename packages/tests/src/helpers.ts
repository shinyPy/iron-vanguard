import { expect } from 'bun:test';
import type { Room } from '@colyseus/sdk';
import {
  MessageType,
  type EnemyEntity,
  type InputMessage,
  type MatchState,
  type MechEntity,
  type ObjectiveEntity,
  type ProjectileEntity,
} from '@iron-vanguard/shared';

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 5000,
  intervalMs = 25,
  label = 'condition'
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await sleep(intervalMs);
  }
  if (!predicate()) {
    throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
  }
}

export async function waitForState(
  room: Room<any, MatchState>,
  predicate: (state: MatchState) => boolean,
  timeoutMs = 5000,
  label = 'room state'
): Promise<MatchState> {
  await waitForCondition(
    () => Boolean(room.state) && predicate(room.state),
    timeoutMs,
    25,
    label
  );
  return room.state;
}

export function getMechsArray(state: MatchState): MechEntity[] {
  const list: MechEntity[] = [];
  state.mechs.forEach((mech: MechEntity) => {
    list.push(mech);
  });
  return list;
}

export function getEnemiesArray(state: MatchState): EnemyEntity[] {
  const list: EnemyEntity[] = [];
  state.enemies.forEach((enemy: EnemyEntity) => {
    list.push(enemy);
  });
  return list;
}

export function getProjectilesArray(state: MatchState): ProjectileEntity[] {
  const list: ProjectileEntity[] = [];
  state.projectiles.forEach((proj: ProjectileEntity) => {
    list.push(proj);
  });
  return list;
}

export function getObjectivesArray(state: MatchState): ObjectiveEntity[] {
  const list: ObjectiveEntity[] = [];
  state.objectives.forEach((obj: ObjectiveEntity) => {
    list.push(obj);
  });
  return list;
}

export function getMechBySession(
  state: MatchState,
  sessionId: string
): MechEntity | undefined {
  for (const mech of getMechsArray(state)) {
    if (mech.sessionId === sessionId) {
      return mech;
    }
  }
  return undefined;
}

export function sendInput(
  room: Room<any, MatchState>,
  partial: Partial<InputMessage> = {}
): void {
  const payload: InputMessage = {
    seq: partial.seq ?? 0,
    moveX: partial.moveX ?? 0,
    moveY: partial.moveY ?? 0,
    aimAngle: partial.aimAngle ?? 0,
    primaryFire: partial.primaryFire ?? false,
    secondaryAbility: partial.secondaryAbility ?? false,
    dash: partial.dash ?? false,
  };
  room.send(MessageType.INPUT, payload);
}

/**
 * Verifies every entity in MatchState has finite, non-NaN coordinates and vitals.
 */
export function assertFiniteState(state: MatchState): void {
  expect(Number.isFinite(state.elapsedTime)).toBe(true);
  expect(Number.isFinite(state.extractionProgress)).toBe(true);

  for (const mech of getMechsArray(state)) {
    expect(Number.isFinite(mech.x)).toBe(true);
    expect(Number.isFinite(mech.y)).toBe(true);
    expect(Number.isFinite(mech.vx)).toBe(true);
    expect(Number.isFinite(mech.vy)).toBe(true);
    expect(Number.isFinite(mech.aimAngle)).toBe(true);
    expect(Number.isFinite(mech.hp)).toBe(true);
    expect(Number.isFinite(mech.maxHp)).toBe(true);
    expect(Number.isFinite(mech.shield)).toBe(true);
    expect(Number.isFinite(mech.maxShield)).toBe(true);
    expect(mech.hp).toBeGreaterThanOrEqual(0);
    expect(mech.shield).toBeGreaterThanOrEqual(0);
  }

  for (const enemy of getEnemiesArray(state)) {
    expect(Number.isFinite(enemy.x)).toBe(true);
    expect(Number.isFinite(enemy.y)).toBe(true);
    expect(Number.isFinite(enemy.vx)).toBe(true);
    expect(Number.isFinite(enemy.vy)).toBe(true);
    expect(Number.isFinite(enemy.aimAngle)).toBe(true);
    expect(Number.isFinite(enemy.hp)).toBe(true);
    expect(Number.isFinite(enemy.maxHp)).toBe(true);
    expect(enemy.hp).toBeGreaterThanOrEqual(0);
  }

  for (const proj of getProjectilesArray(state)) {
    expect(Number.isFinite(proj.x)).toBe(true);
    expect(Number.isFinite(proj.y)).toBe(true);
    expect(Number.isFinite(proj.vx)).toBe(true);
    expect(Number.isFinite(proj.vy)).toBe(true);
    expect(Number.isFinite(proj.angle)).toBe(true);
    expect(Number.isFinite(proj.damage)).toBe(true);
    expect(Number.isFinite(proj.ttl)).toBe(true);
  }

  for (const obj of getObjectivesArray(state)) {
    expect(Number.isFinite(obj.x)).toBe(true);
    expect(Number.isFinite(obj.y)).toBe(true);
    expect(Number.isFinite(obj.hp)).toBe(true);
    expect(Number.isFinite(obj.maxHp)).toBe(true);
    expect(Number.isFinite(obj.progress)).toBe(true);
  }
}
