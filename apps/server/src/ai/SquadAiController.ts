import {
  CHASSIS_CONFIG,
  PING_DURATION_SEC,
  UTILITY_CONFIG,
  WEAPON_CONFIG,
  clamp,
  dist,
  distSq,
  hasLineOfSight,
  normalize,
  type AiOrderState,
  type ChassisId,
  type EnemyEntity,
  type InputMessage,
  type MapLayout,
  type MatchState,
  type MechEntity,
  type ObjectiveEntity,
  type PingMarker,
  type UtilityId,
  type Vec2,
  type WeaponId,
} from '@iron-vanguard/shared';
import {
  clampMoveVector,
  computeSeparation,
  safeAtan2,
  safeFinite,
  steerAroundObstacles,
} from './steering.js';
import type { AiTickContext } from './types.js';

const HOLD_FORMATION_OFFSETS: readonly Vec2[] = [
  { x: 0, y: -42 },
  { x: 46, y: 26 },
  { x: -46, y: 26 },
  { x: 0, y: 46 },
];

const EXTRACTION_OFFSETS: readonly Vec2[] = [
  { x: -42, y: -26 },
  { x: 42, y: -26 },
  { x: -42, y: 34 },
  { x: 42, y: 34 },
];

interface CombatTarget {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  isObjective: boolean;
  archetype?: string;
}

export class SquadAiController {
  private readonly seqByMech = new Map<string, number>();
  private holdOverrideUntil = 0;
  private flankOrderUntil = 0;

  public reset(): void {
    this.seqByMech.clear();
    this.holdOverrideUntil = 0;
    this.flankOrderUntil = 0;
  }

  public onPingIssued(ping: PingMarker, state: MatchState): void {
    const pingType = ping.type;
    const expiresAt =
      ping.expiresAt > state.elapsedTime
        ? ping.expiresAt
        : state.elapsedTime + PING_DURATION_SEC;

    if (pingType === 'HOLD') {
      this.holdOverrideUntil = expiresAt;
      this.flankOrderUntil = 0;
    } else if (pingType === 'FLANK') {
      this.flankOrderUntil = expiresAt;
      this.holdOverrideUntil = 0;
    } else {
      this.holdOverrideUntil = 0;
      this.flankOrderUntil = 0;
    }

    const regroupAnchor = this.findRegroupAnchor(ping.issuerId, state);

    for (const mech of state.mechs.values()) {
      if (!mech.isAi) continue;

      const offset =
        HOLD_FORMATION_OFFSETS[mech.slotIndex % HOLD_FORMATION_OFFSETS.length] ?? {
          x: 0,
          y: 0,
        };

      switch (pingType) {
        case 'HOLD':
          mech.aiState = 'HOLD';
          mech.aiTargetX = safeFinite(ping.x, mech.x) + offset.x;
          mech.aiTargetY = safeFinite(ping.y, mech.y) + offset.y;
          mech.aiTargetEntityId = '';
          break;

        case 'FLANK':
          mech.aiState = 'FLANK';
          mech.aiTargetX = safeFinite(ping.x, mech.x);
          mech.aiTargetY = safeFinite(ping.y, mech.y);
          mech.aiTargetEntityId = ping.targetEntityId || '';
          break;

        case 'FOCUS_FIRE':
          mech.aiState = 'FOCUS_FIRE';
          mech.aiTargetEntityId = ping.targetEntityId || '';
          mech.aiTargetX = safeFinite(ping.x, mech.x);
          mech.aiTargetY = safeFinite(ping.y, mech.y);
          break;

        case 'REGROUP':
        default:
          mech.aiState = 'FOLLOW';
          mech.aiTargetEntityId = '';
          mech.aiTargetX = regroupAnchor ? regroupAnchor.x : safeFinite(ping.x, mech.x);
          mech.aiTargetY = regroupAnchor ? regroupAnchor.y : safeFinite(ping.y, mech.y);
          break;
      }
    }
  }

  public update(ctx: AiTickContext): void {
    const { state, map } = ctx;
    if (state.phase === 'victory' || state.phase === 'defeat') {
      return;
    }

    const aliveMechs: MechEntity[] = [];
    for (const mech of state.mechs.values()) {
      if (mech.alive) {
        aliveMechs.push(mech);
      }
    }
    if (aliveMechs.length === 0) return;

    const aliveEnemies: EnemyEntity[] = [];
    for (const enemy of state.enemies.values()) {
      if (enemy.alive) {
        aliveEnemies.push(enemy);
      }
    }

    const activeRelays: ObjectiveEntity[] = [];
    let extractionObj: ObjectiveEntity | undefined;
    for (const obj of state.objectives.values()) {
      if (obj.type === 'relay_tower' && obj.status === 'active' && obj.hp > 0) {
        activeRelays.push(obj);
      } else if (obj.type === 'extraction_zone') {
        extractionObj = obj;
      }
    }

    const leader = this.findSquadLeader(aliveMechs);
    const hasHoldOverride = this.hasActiveHoldOverride(state);

    for (const mech of aliveMechs) {
      if (!mech.isAi) continue;

      const input = this.computeMechInput(
        mech,
        state,
        map,
        leader,
        aliveMechs,
        aliveEnemies,
        activeRelays,
        extractionObj,
        hasHoldOverride
      );

      ctx.submitMechInput(mech.id, input);
    }
  }

  private computeMechInput(
    mech: MechEntity,
    state: MatchState,
    map: MapLayout,
    leader: MechEntity | undefined,
    aliveMechs: readonly MechEntity[],
    aliveEnemies: readonly EnemyEntity[],
    activeRelays: readonly ObjectiveEntity[],
    extractionObj: ObjectiveEntity | undefined,
    hasHoldOverride: boolean
  ): InputMessage {
    const chassisCfg =
      CHASSIS_CONFIG[mech.chassis as ChassisId] ?? CHASSIS_CONFIG.tank;
    const weaponCfg =
      WEAPON_CONFIG[mech.weapon as WeaponId] ?? WEAPON_CONFIG.autocannon;
    const utilityCfg =
      UTILITY_CONFIG[mech.utility as UtilityId] ?? UTILITY_CONFIG.aegis_shield;

    const isSupportRole = mech.chassis === 'support' || weaponCfg.isHealing;

    // 1. Update FSM transitions
    let woundedAlly: MechEntity | undefined;
    if (isSupportRole) {
      const hpThreshold = mech.aiState === 'REVIVE_SUPPORT' ? 0.78 : 0.7;
      woundedAlly = this.findMostWoundedAlly(mech, aliveMechs, hpThreshold);
      if (woundedAlly && mech.aiState !== 'HOLD') {
        mech.aiState = 'REVIVE_SUPPORT';
        mech.aiTargetEntityId = woundedAlly.id;
        mech.aiTargetX = woundedAlly.x;
        mech.aiTargetY = woundedAlly.y;
      } else if (!woundedAlly && mech.aiState === 'REVIVE_SUPPORT') {
        mech.aiState = 'FOLLOW';
        mech.aiTargetEntityId = '';
      }
    }

    if (mech.aiState === 'FOCUS_FIRE') {
      const focusTarget = this.resolveTargetById(
        mech.aiTargetEntityId,
        state
      );
      if (!focusTarget) {
        const distToPoint = dist(mech.x, mech.y, mech.aiTargetX, mech.aiTargetY);
        const enemyNearPoint = aliveEnemies.some(
          (e) => distSq(e.x, e.y, mech.aiTargetX, mech.aiTargetY) < 260 * 260
        );
        if (distToPoint < 180 && !enemyNearPoint) {
          mech.aiState = 'FOLLOW';
          mech.aiTargetEntityId = '';
        }
      }
    } else if (mech.aiState === 'FLANK') {
      const distToFlank = dist(mech.x, mech.y, mech.aiTargetX, mech.aiTargetY);
      if (
        distToFlank < 75 ||
        (this.flankOrderUntil > 0 && state.elapsedTime > this.flankOrderUntil)
      ) {
        mech.aiState = 'FOLLOW';
        mech.aiTargetEntityId = '';
      }
    }

    const aiState = (mech.aiState as AiOrderState) || 'FOLLOW';

    // 2. Select combat target (or healing target for repair_beam)
    let healTarget: MechEntity | undefined;
    if (weaponCfg.isHealing) {
      healTarget =
        woundedAlly ?? this.findMostWoundedAlly(mech, aliveMechs, 0.95);
    }

    const hostileTarget = this.selectHostileTarget(
      mech,
      aiState,
      weaponCfg.range,
      state,
      map,
      aliveEnemies,
      activeRelays
    );

    // 3. Determine desired movement vector
    let desiredMoveX = 0;
    let desiredMoveY = 0;
    let goalDist = 0;

    const extractOverride =
      state.phase === 'extracting' &&
      !hasHoldOverride &&
      aiState !== 'HOLD' &&
      aiState !== 'REVIVE_SUPPORT';

    if (aiState === 'HOLD') {
      const tx = clamp(safeFinite(mech.aiTargetX, mech.x), mech.radius + 12, map.width - mech.radius - 12);
      const ty = clamp(safeFinite(mech.aiTargetY, mech.y), mech.radius + 12, map.height - mech.radius - 12);
      const dx = tx - mech.x;
      const dy = ty - mech.y;
      goalDist = Math.hypot(dx, dy);
      if (goalDist > 26) {
        const dir = normalize(dx, dy);
        desiredMoveX = dir.x;
        desiredMoveY = dir.y;
      }
    } else if (aiState === 'REVIVE_SUPPORT' && woundedAlly) {
      const dx = woundedAlly.x - mech.x;
      const dy = woundedAlly.y - mech.y;
      goalDist = Math.hypot(dx, dy);
      const hasLosToAlly = hasLineOfSight(
        mech.x,
        mech.y,
        woundedAlly.x,
        woundedAlly.y,
        map.obstacles
      );
      const idealHealDist = weaponCfg.range * 0.65;
      if (!hasLosToAlly || goalDist > idealHealDist) {
        const dir = normalize(dx, dy);
        desiredMoveX = dir.x;
        desiredMoveY = dir.y;
      } else if (goalDist < 70) {
        const away = normalize(-dx, -dy);
        desiredMoveX = away.x * 0.5;
        desiredMoveY = away.y * 0.5;
      }
    } else if (extractOverride) {
      const exX = extractionObj ? extractionObj.x : map.extractionZone.x;
      const exY = extractionObj ? extractionObj.y : map.extractionZone.y;
      const exRadius = extractionObj
        ? extractionObj.radius
        : map.extractionZone.radius;
      const offset =
        EXTRACTION_OFFSETS[mech.slotIndex % EXTRACTION_OFFSETS.length] ?? {
          x: 0,
          y: 0,
        };
      const tx = exX + offset.x;
      const ty = exY + offset.y;
      const dx = tx - mech.x;
      const dy = ty - mech.y;
      goalDist = Math.hypot(dx, dy);

      if (goalDist > Math.max(40, exRadius * 0.45)) {
        const dir = normalize(dx, dy);
        desiredMoveX = dir.x;
        desiredMoveY = dir.y;
      } else if (hostileTarget) {
        // Gentle strafe inside extraction zone while holding
        const strafe = this.computeRoleCombatSpacing(
          mech,
          chassisCfg.preferredRange,
          hostileTarget,
          state.elapsedTime,
          map
        );
        desiredMoveX = strafe.x * 0.45;
        desiredMoveY = strafe.y * 0.45;
      }
    } else if (aiState === 'FLANK') {
      const tx = clamp(safeFinite(mech.aiTargetX, mech.x), mech.radius + 16, map.width - mech.radius - 16);
      const ty = clamp(safeFinite(mech.aiTargetY, mech.y), mech.radius + 16, map.height - mech.radius - 16);
      const dx = tx - mech.x;
      const dy = ty - mech.y;
      goalDist = Math.hypot(dx, dy);
      const dir = normalize(dx, dy);
      // Arc wide laterally until close to the flank point
      const side = mech.slotIndex % 2 === 0 ? 1 : -1;
      const arcWeight = goalDist > 160 ? 0.42 : 0.1;
      desiredMoveX = dir.x - dir.y * side * arcWeight;
      desiredMoveY = dir.y + dir.x * side * arcWeight;
    } else if (aiState === 'FOCUS_FIRE') {
      const focusTarget =
        this.resolveTargetById(mech.aiTargetEntityId, state) ?? hostileTarget;
      if (focusTarget) {
        const spacing = this.computeRoleCombatSpacing(
          mech,
          chassisCfg.preferredRange,
          focusTarget,
          state.elapsedTime,
          map
        );
        desiredMoveX = spacing.x;
        desiredMoveY = spacing.y;
        goalDist = dist(mech.x, mech.y, focusTarget.x, focusTarget.y);
      } else {
        const dx = mech.aiTargetX - mech.x;
        const dy = mech.aiTargetY - mech.y;
        goalDist = Math.hypot(dx, dy);
        if (goalDist > 60) {
          const dir = normalize(dx, dy);
          desiredMoveX = dir.x;
          desiredMoveY = dir.y;
        }
      }
    } else {
      // FOLLOW state: stay in role formation around leader and maintain combat spacing
      const formationAnchor = this.computeFollowAnchor(
        mech,
        leader,
        hostileTarget,
        activeRelays,
        map
      );
      const toAnchorX = formationAnchor.x - mech.x;
      const toAnchorY = formationAnchor.y - mech.y;
      const anchorDist = Math.hypot(toAnchorX, toAnchorY);
      goalDist = anchorDist;

      if (anchorDist > 260) {
        // Regroup tightly if too far from leader
        const dir = normalize(toAnchorX, toAnchorY);
        desiredMoveX = dir.x;
        desiredMoveY = dir.y;
      } else if (
        hostileTarget &&
        dist(mech.x, mech.y, hostileTarget.x, hostileTarget.y) <
          Math.max(weaponCfg.range, chassisCfg.preferredRange) + 180
      ) {
        const combatMove = this.computeRoleCombatSpacing(
          mech,
          chassisCfg.preferredRange,
          hostileTarget,
          state.elapsedTime,
          map
        );
        const anchorDir = anchorDist > 65 ? normalize(toAnchorX, toAnchorY) : { x: 0, y: 0 };
        const anchorWeight = anchorDist > 150 ? 0.55 : 0.25;
        desiredMoveX = combatMove.x * (1 - anchorWeight) + anchorDir.x * anchorWeight;
        desiredMoveY = combatMove.y * (1 - anchorWeight) + anchorDir.y * anchorWeight;
      } else if (anchorDist > 42) {
        const dir = normalize(toAnchorX, toAnchorY);
        desiredMoveX = dir.x;
        desiredMoveY = dir.y;
      }
    }

    // 4. Obstacle avoidance steering + friendly separation
    const sep = computeSeparation(mech.id, mech.x, mech.y, mech.radius, aliveMechs, 26);
    const combinedX = desiredMoveX + sep.x * 0.7;
    const combinedY = desiredMoveY + sep.y * 0.7;

    let finalMoveX = 0;
    let finalMoveY = 0;
    if (Math.hypot(combinedX, combinedY) > 0.08) {
      const turnSign = mech.slotIndex % 2 === 0 ? 1 : -1;
      const steered = steerAroundObstacles(
        mech.x,
        mech.y,
        mech.radius,
        combinedX,
        combinedY,
        map,
        92,
        turnSign
      );
      const speedScale =
        aiState === 'HOLD' && goalDist < 48 ? clamp(goalDist / 48, 0.25, 1) : 1;
      finalMoveX = steered.x * speedScale;
      finalMoveY = steered.y * speedScale;
    }

    const clampedMove = clampMoveVector(finalMoveX, finalMoveY);

    // 5. Aiming & Firing
    let aimAngle = safeFinite(mech.aimAngle, 0);
    let primaryFire = false;

    if (weaponCfg.isHealing && healTarget) {
      const d = dist(mech.x, mech.y, healTarget.x, healTarget.y);
      aimAngle = safeAtan2(healTarget.y - mech.y, healTarget.x - mech.x, aimAngle);
      if (
        d <= weaponCfg.range + healTarget.radius &&
        hasLineOfSight(mech.x, mech.y, healTarget.x, healTarget.y, map.obstacles)
      ) {
        primaryFire = true;
      }
    } else if (hostileTarget && !weaponCfg.isHealing) {
      const d = dist(mech.x, mech.y, hostileTarget.x, hostileTarget.y);
      // Mild velocity lead for moving enemies
      const travelTime =
        weaponCfg.projectileSpeed > 0
          ? clamp(d / weaponCfg.projectileSpeed, 0, 0.35)
          : 0;
      const leadX = hostileTarget.x + hostileTarget.vx * travelTime * 0.6;
      const leadY = hostileTarget.y + hostileTarget.vy * travelTime * 0.6;
      aimAngle = safeAtan2(leadY - mech.y, leadX - mech.x, aimAngle);

      if (
        d <= weaponCfg.range + hostileTarget.radius &&
        hasLineOfSight(
          mech.x,
          mech.y,
          hostileTarget.x,
          hostileTarget.y,
          map.obstacles
        )
      ) {
        primaryFire = true;
      }
    } else if (Math.hypot(clampedMove.x, clampedMove.y) > 0.1) {
      aimAngle = safeAtan2(clampedMove.y, clampedMove.x, aimAngle);
    }

    // 6. Tactical Dash & Utility usage
    const dash = this.shouldDash(
      mech,
      clampedMove,
      goalDist,
      hostileTarget,
      aliveEnemies
    );
    const secondaryAbility = this.shouldUseUtility(
      mech,
      utilityCfg.radius,
      primaryFire,
      hostileTarget,
      aliveMechs,
      aliveEnemies
    );

    const seq = (this.seqByMech.get(mech.id) ?? 0) + 1;
    this.seqByMech.set(mech.id, seq);

    return {
      seq,
      moveX: clampedMove.x,
      moveY: clampedMove.y,
      aimAngle: safeFinite(aimAngle, 0),
      primaryFire,
      secondaryAbility,
      dash,
    };
  }

  private computeRoleCombatSpacing(
    mech: MechEntity,
    preferredRange: number,
    target: CombatTarget,
    elapsedTime: number,
    map: MapLayout
  ): Vec2 {
    const dx = target.x - mech.x;
    const dy = target.y - mech.y;
    const d = Math.hypot(dx, dy);
    const toTarget = normalize(dx, dy);
    const hasLos = hasLineOfSight(mech.x, mech.y, target.x, target.y, map.obstacles);

    // If blocked by an obstacle, advance/strafe to acquire line of sight
    if (!hasLos) {
      const side = mech.slotIndex % 2 === 0 ? 1 : -1;
      return normalize(
        toTarget.x - toTarget.y * side * 0.55,
        toTarget.y + toTarget.x * side * 0.55
      );
    }

    const strafeDir =
      Math.sin(elapsedTime * 1.4 + mech.slotIndex * 1.7) >= 0 ? 1 : -1;
    const perpX = -toTarget.y * strafeDir;
    const perpY = toTarget.x * strafeDir;

    switch (mech.chassis) {
      case 'sniper': {
        // Keep standoff range; kite away if enemy gets close
        if (d < preferredRange * 0.72) {
          return normalize(-toTarget.x + perpX * 0.35, -toTarget.y + perpY * 0.35);
        }
        if (d > preferredRange * 1.15) {
          return normalize(toTarget.x + perpX * 0.2, toTarget.y + perpY * 0.2);
        }
        return { x: perpX * 0.35, y: perpY * 0.35 };
      }

      case 'tank': {
        // Push frontline aggressively toward preferredRange
        if (d > preferredRange * 0.9) {
          return normalize(toTarget.x + perpX * 0.15, toTarget.y + perpY * 0.15);
        }
        if (d < preferredRange * 0.45) {
          return normalize(-toTarget.x * 0.4 + perpX * 0.4, -toTarget.y * 0.4 + perpY * 0.4);
        }
        return { x: perpX * 0.3, y: perpY * 0.3 };
      }

      case 'flanker': {
        // Close distance and continuously strafe/circle the target
        if (d > preferredRange * 1.15) {
          return normalize(toTarget.x + perpX * 0.5, toTarget.y + perpY * 0.5);
        }
        if (d < preferredRange * 0.6) {
          return normalize(-toTarget.x * 0.5 + perpX * 0.9, -toTarget.y * 0.5 + perpY * 0.9);
        }
        return normalize(perpX * 0.95 + toTarget.x * 0.15, perpY * 0.95 + toTarget.y * 0.15);
      }

      case 'support':
      default: {
        // Maintain mid-range distance from hostiles
        if (d < preferredRange * 0.7) {
          return normalize(-toTarget.x + perpX * 0.4, -toTarget.y + perpY * 0.4);
        }
        if (d > preferredRange * 1.25) {
          return normalize(toTarget.x * 0.7 + perpX * 0.3, toTarget.y * 0.7 + perpY * 0.3);
        }
        return { x: perpX * 0.3, y: perpY * 0.3 };
      }
    }
  }

  private computeFollowAnchor(
    mech: MechEntity,
    leader: MechEntity | undefined,
    hostileTarget: CombatTarget | undefined,
    activeRelays: readonly ObjectiveEntity[],
    map: MapLayout
  ): Vec2 {
    if (!leader || leader.id === mech.id) {
      // No human leader or self is leader: push toward nearest active relay or extraction
      const nearestRelay = this.findNearestRelay(mech.x, mech.y, activeRelays);
      if (nearestRelay) {
        return { x: nearestRelay.x, y: nearestRelay.y };
      }
      return { x: map.extractionZone.x, y: map.extractionZone.y };
    }

    // Orient formation relative to leader's aim or nearest threat
    const forwardAngle = hostileTarget
      ? safeAtan2(hostileTarget.y - leader.y, hostileTarget.x - leader.x, leader.aimAngle)
      : safeFinite(leader.aimAngle, -Math.PI / 2);
    const fx = Math.cos(forwardAngle);
    const fy = Math.sin(forwardAngle);
    const rx = -fy;
    const ry = fx;

    let forwardOffset = 0;
    let lateralOffset = 0;

    switch (mech.chassis) {
      case 'tank':
        forwardOffset = 88;
        lateralOffset = (mech.slotIndex % 2 === 0 ? -1 : 1) * 28;
        break;
      case 'sniper':
        forwardOffset = -125;
        lateralOffset = (mech.slotIndex % 2 === 0 ? -1 : 1) * 55;
        break;
      case 'support':
        forwardOffset = -68;
        lateralOffset = (mech.slotIndex % 2 === 0 ? 1 : -1) * 48;
        break;
      case 'flanker':
      default:
        forwardOffset = 25;
        lateralOffset = (mech.slotIndex % 2 === 0 ? 1 : -1) * 105;
        break;
    }

    return {
      x: clamp(leader.x + fx * forwardOffset + rx * lateralOffset, 40, map.width - 40),
      y: clamp(leader.y + fy * forwardOffset + ry * lateralOffset, 40, map.height - 40),
    };
  }

  private selectHostileTarget(
    mech: MechEntity,
    aiState: AiOrderState,
    weaponRange: number,
    state: MatchState,
    map: MapLayout,
    aliveEnemies: readonly EnemyEntity[],
    activeRelays: readonly ObjectiveEntity[]
  ): CombatTarget | undefined {
    // 1. Explicit FOCUS_FIRE target takes top priority
    if (aiState === 'FOCUS_FIRE' && mech.aiTargetEntityId) {
      const focused = this.resolveTargetById(mech.aiTargetEntityId, state);
      if (focused) {
        return focused;
      }
    }

    const detectRange = Math.max(weaponRange + 260, 560);
    let bestTarget: CombatTarget | undefined;
    let bestScore = Infinity;

    for (const enemy of aliveEnemies) {
      const d = dist(mech.x, mech.y, enemy.x, enemy.y);
      if (d > detectRange) continue;

      const hasLos = hasLineOfSight(mech.x, mech.y, enemy.x, enemy.y, map.obstacles);
      let score = d;
      if (!hasLos) score += 280;
      if (d > weaponRange + enemy.radius) score += 160;

      // Snipers prefer high-value targets (artillery_turret / heavy_walker)
      if (mech.chassis === 'sniper') {
        if (enemy.archetype === 'artillery_turret') score -= 120;
        else if (enemy.archetype === 'heavy_walker') score -= 60;
      }

      if (score < bestScore) {
        bestScore = score;
        bestTarget = {
          id: enemy.id,
          x: enemy.x,
          y: enemy.y,
          vx: enemy.vx,
          vy: enemy.vy,
          radius: enemy.radius,
          isObjective: false,
          archetype: enemy.archetype,
        };
      }
    }

    // Also evaluate active relay towers in range/LOS
    for (const relay of activeRelays) {
      const d = dist(mech.x, mech.y, relay.x, relay.y);
      if (d > weaponRange + 180) continue;

      const hasLos = hasLineOfSight(mech.x, mech.y, relay.x, relay.y, map.obstacles);
      let score = d + 90; // Slight preference for immediate enemy threats over stationary relays
      if (!hasLos) score += 280;
      if (d > weaponRange + relay.radius) score += 160;

      if (score < bestScore) {
        bestScore = score;
        bestTarget = {
          id: relay.id,
          x: relay.x,
          y: relay.y,
          vx: 0,
          vy: 0,
          radius: relay.radius,
          isObjective: true,
        };
      }
    }

    return bestTarget;
  }

  private resolveTargetById(
    entityId: string,
    state: MatchState
  ): CombatTarget | undefined {
    if (!entityId) return undefined;
    const enemy = state.enemies.get(entityId);
    if (enemy && enemy.alive) {
      return {
        id: enemy.id,
        x: enemy.x,
        y: enemy.y,
        vx: enemy.vx,
        vy: enemy.vy,
        radius: enemy.radius,
        isObjective: false,
        archetype: enemy.archetype,
      };
    }
    const obj = state.objectives.get(entityId);
    if (obj && obj.type === 'relay_tower' && obj.status === 'active' && obj.hp > 0) {
      return {
        id: obj.id,
        x: obj.x,
        y: obj.y,
        vx: 0,
        vy: 0,
        radius: obj.radius,
        isObjective: true,
      };
    }
    return undefined;
  }

  private shouldDash(
    mech: MechEntity,
    move: Vec2,
    goalDist: number,
    hostileTarget: CombatTarget | undefined,
    aliveEnemies: readonly EnemyEntity[]
  ): boolean {
    if (mech.dashCooldown > 0 || mech.isDashing) return false;
    if (Math.hypot(move.x, move.y) < 0.45) return false;

    const hpRatio = mech.maxHp > 0 ? mech.hp / mech.maxHp : 1;
    let nearestEnemyDist = Infinity;
    for (const enemy of aliveEnemies) {
      const d = dist(mech.x, mech.y, enemy.x, enemy.y);
      if (d < nearestEnemyDist) nearestEnemyDist = d;
    }

    // Emergency evade when wounded and enemy is close
    if ((hpRatio < 0.45 || mech.shield <= 5) && nearestEnemyDist < 135) {
      return true;
    }

    // Sniper kites away from close threats
    if (mech.chassis === 'sniper' && nearestEnemyDist < 175) {
      return true;
    }

    // Flanker dashes to close or flank
    if (
      mech.chassis === 'flanker' &&
      hostileTarget &&
      !hostileTarget.isObjective
    ) {
      const td = dist(mech.x, mech.y, hostileTarget.x, hostileTarget.y);
      if (td > 210 && td < 420) {
        return true;
      }
    }

    // Long repositioning sprint (e.g. HOLD / FLANK / extraction)
    if (goalDist > 420) {
      return true;
    }

    return false;
  }

  private shouldUseUtility(
    mech: MechEntity,
    utilityRadius: number,
    primaryFire: boolean,
    hostileTarget: CombatTarget | undefined,
    aliveMechs: readonly MechEntity[],
    aliveEnemies: readonly EnemyEntity[]
  ): boolean {
    if (mech.abilityCooldown > 0) return false;

    const radius = utilityRadius > 0 ? utilityRadius : 180;

    switch (mech.utility) {
      case 'aegis_shield': {
        const selfLowShield =
          mech.maxShield > 0 && mech.shield / mech.maxShield < 0.55;
        const nearbyEnemy = aliveEnemies.some(
          (e) => distSq(mech.x, mech.y, e.x, e.y) < 380 * 380
        );
        if (selfLowShield && nearbyEnemy) return true;

        for (const ally of aliveMechs) {
          if (ally.id === mech.id) continue;
          if (
            ally.maxShield > 0 &&
            ally.shield / ally.maxShield < 0.5 &&
            distSq(mech.x, mech.y, ally.x, ally.y) <= radius * radius &&
            nearbyEnemy
          ) {
            return true;
          }
        }
        return false;
      }

      case 'overclock': {
        return Boolean(
          primaryFire &&
            hostileTarget &&
            (hostileTarget.isObjective ||
              hostileTarget.archetype === 'heavy_walker' ||
              hostileTarget.archetype === 'artillery_turret' ||
              aliveEnemies.length >= 3)
        );
      }

      case 'nano_pulse': {
        for (const ally of aliveMechs) {
          if (
            ally.maxHp > 0 &&
            ally.hp / ally.maxHp < 0.7 &&
            distSq(mech.x, mech.y, ally.x, ally.y) <= radius * radius
          ) {
            return true;
          }
        }
        return false;
      }

      case 'emp_blast': {
        let enemiesInRadius = 0;
        for (const enemy of aliveEnemies) {
          if (distSq(mech.x, mech.y, enemy.x, enemy.y) <= (radius * 0.9) ** 2) {
            enemiesInRadius += 1;
            if (
              enemiesInRadius >= 2 ||
              enemy.archetype === 'heavy_walker' ||
              distSq(mech.x, mech.y, enemy.x, enemy.y) <= 115 * 115
            ) {
              return true;
            }
          }
        }
        return false;
      }

      default:
        return false;
    }
  }

  private findMostWoundedAlly(
    self: MechEntity,
    aliveMechs: readonly MechEntity[],
    hpThreshold: number
  ): MechEntity | undefined {
    let best: MechEntity | undefined;
    let lowestRatio = hpThreshold;

    for (const ally of aliveMechs) {
      if (ally.id === self.id) continue;
      if (ally.maxHp <= 0) continue;
      const ratio = ally.hp / ally.maxHp;
      if (ratio < lowestRatio) {
        lowestRatio = ratio;
        best = ally;
      }
    }
    return best;
  }

  private findSquadLeader(aliveMechs: readonly MechEntity[]): MechEntity | undefined {
    const humanLeader = aliveMechs.find((m) => !m.isAi && m.isLeader);
    if (humanLeader) return humanLeader;
    const anyHuman = aliveMechs.find((m) => !m.isAi);
    if (anyHuman) return anyHuman;
    const aiLeader = aliveMechs.find((m) => m.isLeader);
    if (aiLeader) return aiLeader;
    return aliveMechs[0];
  }

  private findRegroupAnchor(
    issuerId: string,
    state: MatchState
  ): MechEntity | undefined {
    if (issuerId) {
      const issuer = state.mechs.get(issuerId);
      if (issuer && issuer.alive) return issuer;
    }
    const alive: MechEntity[] = [];
    for (const m of state.mechs.values()) {
      if (m.alive) alive.push(m);
    }
    return this.findSquadLeader(alive);
  }

  private findNearestRelay(
    x: number,
    y: number,
    relays: readonly ObjectiveEntity[]
  ): ObjectiveEntity | undefined {
    let best: ObjectiveEntity | undefined;
    let bestDistSq = Infinity;
    for (const relay of relays) {
      const dSq = distSq(x, y, relay.x, relay.y);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = relay;
      }
    }
    return best;
  }

  private hasActiveHoldOverride(state: MatchState): boolean {
    if (this.holdOverrideUntil > state.elapsedTime) {
      return true;
    }
    for (let i = 0; i < state.pings.length; i++) {
      const ping = state.pings[i];
      if (ping && ping.type === 'HOLD' && ping.expiresAt > state.elapsedTime) {
        return true;
      }
    }
    return false;
  }
}
