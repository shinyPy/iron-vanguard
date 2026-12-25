import {
  ENEMY_CONFIG,
  clamp,
  dist,
  distSq,
  hasLineOfSight,
  normalize,
  type EnemyArchetype,
  type EnemyEntity,
  type MapLayout,
  type MatchState,
  type MechEntity,
  type Vec2,
} from '@iron-vanguard/shared';
import {
  computeSeparation,
  isPointClearOfObstacles,
  resolveEntityPosition,
  rotateTowardAngle,
  safeAtan2,
  safeFinite,
  steerAroundObstacles,
} from './steering.js';
import type { AiTickContext } from './types.js';

const MAX_ALIVE_ENEMIES = 18;
const TURRET_TELEGRAPH_SEC = 0.85;
const TURRET_TURN_RATE_RAD_PER_SEC = 2.4;

interface TelegraphState {
  remaining: number;
  lockedAngle: number;
}

export class EnemyDirector {
  private waveTimer = 1.5;
  private spawnCooldown = 0;
  private spawnCursor = 0;
  private readonly spawnQueue: EnemyArchetype[] = [];
  private readonly fireCooldowns = new Map<string, number>();
  private readonly turretTelegraphs = new Map<string, TelegraphState>();
  private readonly strafeSeed = new Map<string, number>();

  public reset(state: MatchState, _map: MapLayout): void {
    this.waveTimer = 1.5;
    this.spawnCooldown = 0;
    this.spawnCursor = 0;
    this.spawnQueue.length = 0;
    this.fireCooldowns.clear();
    this.turretTelegraphs.clear();
    this.strafeSeed.clear();
    state.waveNumber = 0;
  }

  public update(ctx: AiTickContext): void {
    const { state, map, dt } = ctx;
    if (state.phase !== 'active' && state.phase !== 'extracting') {
      return;
    }

    const safeDt = clamp(safeFinite(dt, 0.05), 0, 0.25);

    const aliveMechs: MechEntity[] = [];
    for (const mech of state.mechs.values()) {
      if (mech.alive) {
        aliveMechs.push(mech);
      }
    }

    const aliveEnemies: EnemyEntity[] = [];
    const activeIds = new Set<string>();
    for (const enemy of state.enemies.values()) {
      if (enemy.alive) {
        aliveEnemies.push(enemy);
        activeIds.add(enemy.id);
      }
    }

    // Prune stale per-enemy bookkeeping
    for (const id of this.fireCooldowns.keys()) {
      if (!activeIds.has(id)) this.fireCooldowns.delete(id);
    }
    for (const id of this.turretTelegraphs.keys()) {
      if (!activeIds.has(id)) this.turretTelegraphs.delete(id);
    }
    for (const id of this.strafeSeed.keys()) {
      if (!activeIds.has(id)) this.strafeSeed.delete(id);
    }

    // 1. Wave scheduling & spawning
    this.updateWaveSpawning(ctx, aliveMechs, aliveEnemies, safeDt);

    // 2. Per-enemy AI behavior
    for (const enemy of aliveEnemies) {
      this.updateEnemyBehavior(
        enemy,
        ctx,
        aliveMechs,
        aliveEnemies,
        map,
        safeDt
      );
    }
  }

  private updateWaveSpawning(
    ctx: AiTickContext,
    aliveMechs: readonly MechEntity[],
    aliveEnemies: EnemyEntity[],
    dt: number
  ): void {
    const { state, map } = ctx;
    if (map.enemySpawns.length === 0) return;

    const isExtracting = state.phase === 'extracting';
    this.waveTimer -= dt;

    // Intensified pressure during extraction: pull next wave early if field thins out
    if (
      isExtracting &&
      this.spawnQueue.length === 0 &&
      aliveEnemies.length < 7 &&
      this.waveTimer > 2.0
    ) {
      this.waveTimer = 2.0;
    }

    if (this.waveTimer <= 0 && this.spawnQueue.length === 0) {
      state.waveNumber += 1;
      const wave = state.waveNumber;
      this.enqueueWave(wave, isExtracting, aliveEnemies);
      this.waveTimer = isExtracting ? 9.0 : Math.max(11.0, 16.5 - wave * 0.6);
    }

    if (
      this.spawnQueue.length > 0 &&
      aliveEnemies.length < MAX_ALIVE_ENEMIES
    ) {
      this.spawnCooldown -= dt;
      if (this.spawnCooldown <= 0) {
        const archetype = this.spawnQueue.shift();
        if (archetype) {
          const spawnPos = this.pickSpawnPosition(
            archetype,
            map,
            aliveMechs,
            aliveEnemies
          );
          const spawned = ctx.spawnEnemy(archetype, spawnPos.x, spawnPos.y);
          aliveEnemies.push(spawned);
          this.fireCooldowns.set(spawned.id, 0.75);
          this.strafeSeed.set(spawned.id, (this.spawnCursor % 7) * 0.9);
          this.spawnCooldown = isExtracting ? 0.45 : 0.75;
        }
      }
    }
  }

  private enqueueWave(
    wave: number,
    isExtracting: boolean,
    aliveEnemies: readonly EnemyEntity[]
  ): void {
    const currentTurrets = aliveEnemies.filter(
      (e) => e.archetype === 'artillery_turret'
    ).length;

    const droneCount = clamp(
      3 + wave + (isExtracting ? 2 : 0),
      3,
      9
    );
    const walkerCount = clamp(
      Math.floor((wave + 1) / 2) + (isExtracting ? 1 : 0),
      1,
      4
    );
    const desiredNewTurrets =
      wave >= 2 || isExtracting
        ? Math.max(0, Math.min(3 - currentTurrets, Math.floor(wave / 2) + (isExtracting ? 1 : 0)))
        : 0;

    for (let i = 0; i < droneCount; i++) {
      this.spawnQueue.push('swarm_drone');
    }
    for (let i = 0; i < walkerCount; i++) {
      this.spawnQueue.push('heavy_walker');
    }
    for (let i = 0; i < desiredNewTurrets; i++) {
      this.spawnQueue.push('artillery_turret');
    }
  }

  private pickSpawnPosition(
    archetype: EnemyArchetype,
    map: MapLayout,
    aliveMechs: readonly MechEntity[],
    aliveEnemies: readonly EnemyEntity[]
  ): Vec2 {
    const spawns = map.enemySpawns;
    const cfg = ENEMY_CONFIG[archetype];
    const startIdx = this.spawnCursor % spawns.length;
    this.spawnCursor += 1;

    let bestSpawn = spawns[startIdx] ?? { x: map.width * 0.5, y: 180 };
    let bestScore = -Infinity;

    for (let i = 0; i < spawns.length; i++) {
      const candidate = spawns[(startIdx + i) % spawns.length];
      if (!candidate) continue;

      let minMechDist = Infinity;
      for (const mech of aliveMechs) {
        const d = dist(candidate.x, candidate.y, mech.x, mech.y);
        if (d < minMechDist) minMechDist = d;
      }

      // Prefer spawns at a fair distance from squad (not right on top of a player)
      let score = Math.min(minMechDist, 900);
      if (minMechDist < 240) score -= 600;

      // Avoid stacking turrets on the same spawn pad
      if (archetype === 'artillery_turret') {
        const turretNearby = aliveEnemies.some(
          (e) =>
            e.archetype === 'artillery_turret' &&
            distSq(e.x, e.y, candidate.x, candidate.y) < 120 * 120
        );
        if (turretNearby) score -= 500;
      }

      if (score > bestScore) {
        bestScore = score;
        bestSpawn = candidate;
      }
    }

    // Small deterministic jitter around spawn pad so units don't overlap on exact pixel
    const angle = (this.spawnCursor * 2.39996) % (Math.PI * 2);
    const jitter = archetype === 'artillery_turret' ? 12 : 26;
    const jx = bestSpawn.x + Math.cos(angle) * jitter;
    const jy = bestSpawn.y + Math.sin(angle) * jitter;

    if (isPointClearOfObstacles(jx, jy, cfg.radius, map)) {
      return { x: jx, y: jy };
    }
    return resolveEntityPosition(bestSpawn.x, bestSpawn.y, cfg.radius, map);
  }

  private updateEnemyBehavior(
    enemy: EnemyEntity,
    ctx: AiTickContext,
    aliveMechs: readonly MechEntity[],
    aliveEnemies: readonly EnemyEntity[],
    map: MapLayout,
    dt: number
  ): void {
    const archetype = (enemy.archetype as EnemyArchetype) || 'swarm_drone';
    const cfg = ENEMY_CONFIG[archetype] ?? ENEMY_CONFIG.swarm_drone;

    const currentCooldown = Math.max(
      0,
      (this.fireCooldowns.get(enemy.id) ?? 0) - dt
    );
    this.fireCooldowns.set(enemy.id, currentCooldown);

    if (aliveMechs.length === 0) {
      enemy.vx = 0;
      enemy.vy = 0;
      enemy.state = 'idle';
      return;
    }

    const target = this.findBestTargetMech(enemy, aliveMechs, map);
    enemy.targetId = target.id;

    const dx = target.x - enemy.x;
    const dy = target.y - enemy.y;
    const targetDist = Math.hypot(dx, dy);
    const angleToTarget = safeAtan2(dy, dx, enemy.aimAngle);
    const hasLos = hasLineOfSight(
      enemy.x,
      enemy.y,
      target.x,
      target.y,
      map.obstacles
    );

    if (archetype === 'artillery_turret') {
      this.updateArtilleryTurret(
        enemy,
        ctx,
        cfg.attackRange,
        cfg.fireRate,
        targetDist,
        angleToTarget,
        hasLos,
        currentCooldown,
        dt
      );
      return;
    }

    // Mobile archetypes: swarm_drone & heavy_walker
    enemy.aimAngle = angleToTarget;

    const toTarget = normalize(dx, dy);
    let desiredX = 0;
    let desiredY = 0;

    if (archetype === 'swarm_drone') {
      const seed = this.strafeSeed.get(enemy.id) ?? 0;
      const weave = Math.sin(ctx.state.elapsedTime * 3.1 + seed) * 0.45;
      const perpX = -toTarget.y;
      const perpY = toTarget.x;

      if (!hasLos || targetDist > cfg.preferredRange) {
        enemy.state = 'pursue';
        desiredX = toTarget.x + perpX * weave;
        desiredY = toTarget.y + perpY * weave;
      } else {
        enemy.state = 'attack';
        // Orbit closely around target
        const orbitSign = seed % 2 < 1 ? 1 : -1;
        const radial = targetDist < cfg.preferredRange * 0.65 ? -0.4 : 0.1;
        desiredX = toTarget.x * radial + perpX * orbitSign * 0.9;
        desiredY = toTarget.y * radial + perpY * orbitSign * 0.9;
      }
    } else {
      // heavy_walker: steady advance toward nearest squad mech
      if (!hasLos || targetDist > cfg.preferredRange) {
        enemy.state = 'pursue';
        desiredX = toTarget.x;
        desiredY = toTarget.y;
      } else {
        enemy.state = 'attack';
        // Slow deliberate advance while firing
        desiredX = toTarget.x * 0.35;
        desiredY = toTarget.y * 0.35;
      }
    }

    const sep = computeSeparation(
      enemy.id,
      enemy.x,
      enemy.y,
      enemy.radius,
      aliveEnemies,
      14
    );
    const combinedX = desiredX + sep.x * 0.75;
    const combinedY = desiredY + sep.y * 0.75;

    if (Math.hypot(combinedX, combinedY) > 0.05 && cfg.moveSpeed > 0) {
      const turnSign = (this.strafeSeed.get(enemy.id) ?? 0) % 2 < 1 ? 1 : -1;
      const steered = steerAroundObstacles(
        enemy.x,
        enemy.y,
        enemy.radius,
        combinedX,
        combinedY,
        map,
        74,
        turnSign
      );
      const speedScale =
        archetype === 'heavy_walker' && enemy.state === 'attack' ? 0.45 : 1.0;
      enemy.vx = steered.x * cfg.moveSpeed * speedScale;
      enemy.vy = steered.y * cfg.moveSpeed * speedScale;
    } else {
      enemy.vx = 0;
      enemy.vy = 0;
    }

    // Fire weapon when in range and line-of-sight
    if (
      targetDist <= cfg.attackRange + target.radius &&
      hasLos &&
      currentCooldown <= 0
    ) {
      ctx.fireEnemyWeapon(enemy, safeFinite(enemy.aimAngle, 0));
      const baseInterval = cfg.fireRate > 0 ? 1 / cfg.fireRate : 1.0;
      this.fireCooldowns.set(enemy.id, baseInterval);
    }
  }

  private updateArtilleryTurret(
    enemy: EnemyEntity,
    ctx: AiTickContext,
    attackRange: number,
    fireRate: number,
    targetDist: number,
    angleToTarget: number,
    hasLos: boolean,
    currentCooldown: number,
    dt: number
  ): void {
    enemy.vx = 0;
    enemy.vy = 0;

    const telegraph = this.turretTelegraphs.get(enemy.id);
    if (telegraph) {
      telegraph.remaining -= dt;
      // Track smoothly during the first half of telegraph, then lock angle before firing
      if (telegraph.remaining > TURRET_TELEGRAPH_SEC * 0.45) {
        enemy.aimAngle = rotateTowardAngle(
          enemy.aimAngle,
          angleToTarget,
          TURRET_TURN_RATE_RAD_PER_SEC * dt
        );
        telegraph.lockedAngle = enemy.aimAngle;
      }

      if (telegraph.remaining <= 0) {
        enemy.state = 'attack';
        ctx.fireEnemyWeapon(enemy, safeFinite(telegraph.lockedAngle, 0));
        this.turretTelegraphs.delete(enemy.id);
        this.fireCooldowns.set(enemy.id, fireRate > 0 ? 1 / fireRate : 2.2);
      } else {
        enemy.state = 'telegraph';
      }
      return;
    }

    // Slowly orient toward target
    enemy.aimAngle = rotateTowardAngle(
      enemy.aimAngle,
      angleToTarget,
      TURRET_TURN_RATE_RAD_PER_SEC * dt
    );

    if (targetDist <= attackRange && hasLos && currentCooldown <= 0) {
      this.turretTelegraphs.set(enemy.id, {
        remaining: TURRET_TELEGRAPH_SEC,
        lockedAngle: enemy.aimAngle,
      });
      enemy.state = 'telegraph';
    } else {
      enemy.state = targetDist <= attackRange ? 'aim' : 'idle';
    }
  }

  private findBestTargetMech(
    enemy: EnemyEntity,
    aliveMechs: readonly MechEntity[],
    map: MapLayout
  ): MechEntity {
    let best = aliveMechs[0]!;
    let bestScore = Infinity;

    for (const mech of aliveMechs) {
      const d = dist(enemy.x, enemy.y, mech.x, mech.y);
      const hasLos = hasLineOfSight(
        enemy.x,
        enemy.y,
        mech.x,
        mech.y,
        map.obstacles
      );
      const score = hasLos ? d : d + 180;
      if (score < bestScore) {
        bestScore = score;
        best = mech;
      }
    }

    return best;
  }
}
