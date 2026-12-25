import {
  CHASSIS_CONFIG,
  ENEMY_CONFIG,
  MECH_RESPAWN_TIME_SEC,
  SHIELD_REGEN_DELAY_SEC,
  SHIELD_REGEN_RATE_PER_SEC,
  UTILITY_CONFIG,
  WEAPON_CONFIG,
  circleIntersectsAABB,
  clamp,
  dist,
  normalize,
  resolveCircleAABB,
  segmentIntersectsAABB,
  type ChassisId,
  type CombatEvent,
  type EnemyArchetype,
  type EnemyEntity,
  type InputMessage,
  type MapLayout,
  type MatchState,
  type MechEntity,
  type ObjectiveEntity,
  type UtilityId,
  type WeaponId,
} from '@iron-vanguard/shared';
import { ProjectileEntity } from '@iron-vanguard/shared';

export interface DashRuntime {
  remaining: number;
  dirX: number;
  dirY: number;
}

export class PhysicsWorld {
  private dashStates = new Map<string, DashRuntime>();
  private piercingHits = new Map<string, Set<string>>();
  private projectileCounter = 0;

  reset(): void {
    this.dashStates.clear();
    this.piercingHits.clear();
    this.projectileCounter = 0;
  }

  nextProjectileId(): string {
    this.projectileCounter += 1;
    return `proj-${this.projectileCounter}`;
  }

  sanitizeFinite(value: number, fallback = 0): number {
    return Number.isFinite(value) ? value : fallback;
  }

  resolveObstacleCollisions(
    x: number,
    y: number,
    radius: number,
    map: MapLayout
  ): { x: number; y: number } {
    let cx = this.sanitizeFinite(x, map.width * 0.5);
    let cy = this.sanitizeFinite(y, map.height * 0.5);
    const safeRadius = Math.max(1, this.sanitizeFinite(radius, 16));

    // Two resolution passes prevent corner clipping between adjacent obstacles
    for (let pass = 0; pass < 2; pass++) {
      for (const obs of map.obstacles) {
        const resolved = resolveCircleAABB(cx, cy, safeRadius, obs);
        cx = resolved.x;
        cy = resolved.y;
      }
      cx = clamp(cx, safeRadius, map.width - safeRadius);
      cy = clamp(cy, safeRadius, map.height - safeRadius);
    }

    return {
      x: this.sanitizeFinite(cx, map.width * 0.5),
      y: this.sanitizeFinite(cy, map.height * 0.5),
    };
  }

  stepMech(
    mech: MechEntity,
    input: InputMessage,
    state: MatchState,
    map: MapLayout,
    dt: number,
    emitCombatEvent: (event: CombatEvent) => void
  ): void {
    if (!mech.alive) {
      mech.vx = 0;
      mech.vy = 0;
      mech.isDashing = false;
      this.dashStates.delete(mech.id);
      return;
    }

    const chassisId = (mech.chassis as ChassisId) in CHASSIS_CONFIG ? (mech.chassis as ChassisId) : 'tank';
    const chassis = CHASSIS_CONFIG[chassisId];

    // Cooldowns & timers
    const overclockActive = mech.overclockTimer > 0;
    const dashRecoveryRate = overclockActive ? UTILITY_CONFIG.overclock.power : 1;

    if (mech.overclockTimer > 0) {
      mech.overclockTimer = Math.max(0, mech.overclockTimer - dt);
    }
    if (mech.dashCooldown > 0) {
      mech.dashCooldown = Math.max(0, mech.dashCooldown - dt * dashRecoveryRate);
    }
    if (mech.abilityCooldown > 0) {
      mech.abilityCooldown = Math.max(0, mech.abilityCooldown - dt);
    }
    if (mech.fireCooldown > 0) {
      mech.fireCooldown = Math.max(0, mech.fireCooldown - dt);
    }

    // Sanitize input
    const moveX = clamp(this.sanitizeFinite(input.moveX, 0), -1, 1);
    const moveY = clamp(this.sanitizeFinite(input.moveY, 0), -1, 1);
    const aimAngle = this.sanitizeFinite(input.aimAngle, mech.aimAngle);
    mech.aimAngle = aimAngle;

    // Dash activation
    let dashState = this.dashStates.get(mech.id);
    if (input.dash && !dashState && mech.dashCooldown <= 0) {
      const moveNorm = normalize(moveX, moveY);
      const dirX = moveNorm.x !== 0 || moveNorm.y !== 0 ? moveNorm.x : Math.cos(aimAngle);
      const dirY = moveNorm.x !== 0 || moveNorm.y !== 0 ? moveNorm.y : Math.sin(aimAngle);

      dashState = {
        remaining: chassis.dashDuration,
        dirX: this.sanitizeFinite(dirX, 1),
        dirY: this.sanitizeFinite(dirY, 0),
      };
      this.dashStates.set(mech.id, dashState);
      mech.isDashing = true;
      mech.dashCooldown = chassis.dashCooldown;
      mech.dashMaxCooldown = chassis.dashCooldown;

      emitCombatEvent({
        kind: 'dash',
        x: mech.x,
        y: mech.y,
        entityId: mech.id,
      });
    }

    // Compute velocity
    if (dashState) {
      mech.vx = dashState.dirX * chassis.dashSpeed;
      mech.vy = dashState.dirY * chassis.dashSpeed;
      dashState.remaining -= dt;
      if (dashState.remaining <= 0) {
        this.dashStates.delete(mech.id);
        mech.isDashing = false;
      }
    } else {
      mech.isDashing = false;
      const dir = normalize(moveX, moveY);
      const speedMult = overclockActive ? 1.15 : 1.0;
      mech.vx = dir.x * chassis.moveSpeed * speedMult;
      mech.vy = dir.y * chassis.moveSpeed * speedMult;
    }

    // Integrate & resolve collisions
    const nextX = mech.x + mech.vx * dt;
    const nextY = mech.y + mech.vy * dt;
    const resolved = this.resolveObstacleCollisions(nextX, nextY, mech.radius, map);
    mech.x = resolved.x;
    mech.y = resolved.y;

    // Secondary utility ability
    if (input.secondaryAbility && mech.abilityCooldown <= 0) {
      this.triggerUtilityAbility(mech, state, emitCombatEvent);
    }

    // Primary weapon firing
    if (input.primaryFire && mech.fireCooldown <= 0) {
      this.fireMechWeapon(mech, state, emitCombatEvent);
    }
  }

  private fireMechWeapon(
    mech: MechEntity,
    state: MatchState,
    emitCombatEvent: (event: CombatEvent) => void
  ): void {
    const weaponId = (mech.weapon as WeaponId) in WEAPON_CONFIG ? (mech.weapon as WeaponId) : 'autocannon';
    const weapon = WEAPON_CONFIG[weaponId];
    const rateMult = mech.overclockTimer > 0 ? UTILITY_CONFIG.overclock.power : 1;
    mech.fireCooldown = 1 / Math.max(0.1, weapon.fireRate * rateMult);

    const pellets = Math.max(1, weapon.pellets);
    const muzzleDist = mech.radius + 6;
    const muzzleX = mech.x + Math.cos(mech.aimAngle) * muzzleDist;
    const muzzleY = mech.y + Math.sin(mech.aimAngle) * muzzleDist;
    const maxTtl = Math.max(0.05, weapon.range / Math.max(1, weapon.projectileSpeed));

    for (let i = 0; i < pellets; i++) {
      let spreadOffset = 0;
      if (pellets > 1) {
        const t = i / (pellets - 1) - 0.5;
        spreadOffset = t * weapon.spreadRad + (Math.random() - 0.5) * 0.03;
      } else if (weapon.spreadRad > 0) {
        spreadOffset = (Math.random() - 0.5) * weapon.spreadRad;
      }

      const angle = this.sanitizeFinite(mech.aimAngle + spreadOffset, 0);
      const proj = new ProjectileEntity();
      proj.id = this.nextProjectileId();
      proj.ownerId = mech.id;
      proj.ownerTeam = 'squad';
      proj.weaponId = weapon.id;
      proj.x = this.sanitizeFinite(muzzleX, mech.x);
      proj.y = this.sanitizeFinite(muzzleY, mech.y);
      proj.angle = angle;
      proj.vx = Math.cos(angle) * weapon.projectileSpeed;
      proj.vy = Math.sin(angle) * weapon.projectileSpeed;
      proj.damage = weapon.damage;
      proj.radius = weapon.projectileRadius;
      proj.isHealing = weapon.isHealing;
      proj.isPiercing = weapon.isPiercing;
      proj.ttl = maxTtl;
      proj.maxTtl = maxTtl;

      state.projectiles.set(proj.id, proj);
    }

    emitCombatEvent({
      kind: 'fire',
      x: muzzleX,
      y: muzzleY,
      weaponId: weapon.id,
      entityId: mech.id,
    });
  }

  fireEnemyWeapon(
    enemy: EnemyEntity,
    angle: number,
    state: MatchState,
    emitCombatEvent: (event: CombatEvent) => void
  ): void {
    if (!enemy.alive) return;

    const archetype =
      (enemy.archetype as EnemyArchetype) in ENEMY_CONFIG
        ? (enemy.archetype as EnemyArchetype)
        : 'swarm_drone';
    const cfg = ENEMY_CONFIG[archetype];
    const safeAngle = this.sanitizeFinite(angle, enemy.aimAngle);
    enemy.aimAngle = safeAngle;

    const muzzleDist = enemy.radius + 6;
    const muzzleX = enemy.x + Math.cos(safeAngle) * muzzleDist;
    const muzzleY = enemy.y + Math.sin(safeAngle) * muzzleDist;
    const range = Math.max(cfg.attackRange * 1.25, 240);
    const maxTtl = Math.max(0.1, range / Math.max(1, cfg.projectileSpeed));

    const proj = new ProjectileEntity();
    proj.id = this.nextProjectileId();
    proj.ownerId = enemy.id;
    proj.ownerTeam = 'enemy';
    proj.weaponId = archetype;
    proj.x = this.sanitizeFinite(muzzleX, enemy.x);
    proj.y = this.sanitizeFinite(muzzleY, enemy.y);
    proj.angle = safeAngle;
    proj.vx = Math.cos(safeAngle) * cfg.projectileSpeed;
    proj.vy = Math.sin(safeAngle) * cfg.projectileSpeed;
    proj.damage = cfg.damage;
    proj.radius = cfg.projectileRadius;
    proj.isHealing = false;
    proj.isPiercing = false;
    proj.ttl = maxTtl;
    proj.maxTtl = maxTtl;

    state.projectiles.set(proj.id, proj);

    emitCombatEvent({
      kind: 'fire',
      x: muzzleX,
      y: muzzleY,
      weaponId: archetype,
      entityId: enemy.id,
    });
  }

  private triggerUtilityAbility(
    mech: MechEntity,
    state: MatchState,
    emitCombatEvent: (event: CombatEvent) => void
  ): void {
    const utilId = (mech.utility as UtilityId) in UTILITY_CONFIG ? (mech.utility as UtilityId) : 'aegis_shield';
    const util = UTILITY_CONFIG[utilId];

    mech.abilityCooldown = util.cooldown;
    mech.abilityMaxCooldown = util.cooldown;

    switch (utilId) {
      case 'aegis_shield': {
        state.mechs.forEach((ally) => {
          if (!ally.alive) return;
          if (dist(mech.x, mech.y, ally.x, ally.y) <= util.radius) {
            const before = ally.shield;
            ally.shield = Math.min(ally.maxShield, ally.shield + util.power);
            const restored = Math.max(0, ally.shield - before);
            mech.healingDone += restored;
          }
        });
        emitCombatEvent({
          kind: 'ability',
          x: mech.x,
          y: mech.y,
          weaponId: utilId,
          entityId: mech.id,
          value: util.radius,
        });
        break;
      }

      case 'overclock': {
        mech.overclockTimer = util.duration;
        emitCombatEvent({
          kind: 'ability',
          x: mech.x,
          y: mech.y,
          weaponId: utilId,
          entityId: mech.id,
          value: util.duration,
        });
        break;
      }

      case 'nano_pulse': {
        let totalHealed = 0;
        state.mechs.forEach((ally) => {
          if (!ally.alive) return;
          if (dist(mech.x, mech.y, ally.x, ally.y) <= util.radius) {
            const before = ally.hp;
            ally.hp = Math.min(ally.maxHp, ally.hp + util.power);
            const healed = Math.max(0, ally.hp - before);
            totalHealed += healed;
            if (healed > 0) {
              emitCombatEvent({
                kind: 'heal',
                x: ally.x,
                y: ally.y,
                entityId: ally.id,
                value: healed,
              });
            }
          }
        });
        mech.healingDone += totalHealed;
        emitCombatEvent({
          kind: 'ability',
          x: mech.x,
          y: mech.y,
          weaponId: utilId,
          entityId: mech.id,
          value: util.radius,
        });
        break;
      }

      case 'emp_blast': {
        state.enemies.forEach((enemy) => {
          if (!enemy.alive) return;
          if (dist(mech.x, mech.y, enemy.x, enemy.y) <= util.radius) {
            this.applyDamageToEnemy(enemy, util.power, mech, state.elapsedTime, emitCombatEvent);
          }
        });
        state.objectives.forEach((obj) => {
          if (obj.type !== 'relay_tower' || obj.status !== 'active') return;
          if (dist(mech.x, mech.y, obj.x, obj.y) <= util.radius + obj.radius) {
            this.applyDamageToRelay(obj, util.power, mech, state, emitCombatEvent);
          }
        });
        emitCombatEvent({
          kind: 'explosion',
          x: mech.x,
          y: mech.y,
          weaponId: utilId,
          entityId: mech.id,
          value: util.radius,
        });
        emitCombatEvent({
          kind: 'ability',
          x: mech.x,
          y: mech.y,
          weaponId: utilId,
          entityId: mech.id,
          value: util.radius,
        });
        break;
      }
    }
  }

  applyDamageToMech(
    mech: MechEntity,
    rawDamage: number,
    elapsedTime: number,
    emitCombatEvent: (event: CombatEvent) => void
  ): void {
    if (!mech.alive) return;
    const damage = Math.max(0, this.sanitizeFinite(rawDamage, 0));
    if (damage <= 0) return;

    mech.lastHitTime = elapsedTime;

    let remaining = damage;
    if (mech.shield > 0) {
      const absorbed = Math.min(mech.shield, remaining);
      mech.shield = Math.max(0, mech.shield - absorbed);
      remaining -= absorbed;
    }

    if (remaining > 0) {
      const armorMitigation = 100 / (100 + Math.max(0, mech.armor));
      const hpDamage = remaining * armorMitigation;
      mech.hp = Math.max(0, this.sanitizeFinite(mech.hp - hpDamage, 0));
    }

    if (mech.hp <= 0) {
      mech.hp = 0;
      mech.shield = 0;
      mech.alive = false;
      mech.vx = 0;
      mech.vy = 0;
      mech.isDashing = false;
      mech.respawnTimer = MECH_RESPAWN_TIME_SEC;
      this.dashStates.delete(mech.id);

      emitCombatEvent({
        kind: 'explosion',
        x: mech.x,
        y: mech.y,
        entityId: mech.id,
        value: damage,
      });
    } else {
      emitCombatEvent({
        kind: 'hit',
        x: mech.x,
        y: mech.y,
        entityId: mech.id,
        value: damage,
      });
    }
  }

  applyDamageToEnemy(
    enemy: EnemyEntity,
    rawDamage: number,
    attacker: MechEntity | undefined,
    elapsedTime: number,
    emitCombatEvent: (event: CombatEvent) => void
  ): void {
    if (!enemy.alive) return;
    const damage = Math.max(0, this.sanitizeFinite(rawDamage, 0));
    if (damage <= 0) return;

    const armorMitigation = 100 / (100 + Math.max(0, enemy.armor));
    const effective = damage * armorMitigation;
    const before = enemy.hp;
    enemy.hp = Math.max(0, this.sanitizeFinite(enemy.hp - effective, 0));
    enemy.lastHitTime = elapsedTime;

    if (attacker) {
      attacker.damageDealt += Math.max(0, before - enemy.hp);
    }

    if (enemy.hp <= 0) {
      enemy.hp = 0;
      enemy.alive = false;
      if (attacker) {
        attacker.kills += 1;
      }
      emitCombatEvent({
        kind: 'explosion',
        x: enemy.x,
        y: enemy.y,
        entityId: enemy.id,
        value: effective,
      });
    } else {
      emitCombatEvent({
        kind: 'hit',
        x: enemy.x,
        y: enemy.y,
        entityId: enemy.id,
        value: effective,
      });
    }
  }

  applyDamageToRelay(
    relay: ObjectiveEntity,
    rawDamage: number,
    attacker: MechEntity | undefined,
    state: MatchState,
    emitCombatEvent: (event: CombatEvent) => void
  ): void {
    if (relay.type !== 'relay_tower' || relay.status !== 'active') return;
    const damage = Math.max(0, this.sanitizeFinite(rawDamage, 0));
    if (damage <= 0) return;

    const before = relay.hp;
    relay.hp = Math.max(0, this.sanitizeFinite(relay.hp - damage, 0));
    relay.progress = clamp(1 - relay.hp / Math.max(1, relay.maxHp), 0, 1);

    if (attacker) {
      attacker.damageDealt += Math.max(0, before - relay.hp);
    }

    if (relay.hp <= 0) {
      relay.hp = 0;
      relay.progress = 1;
      relay.status = 'completed';
      state.relaysDestroyed = Math.min(state.relaysTotal, state.relaysDestroyed + 1);

      emitCombatEvent({
        kind: 'relay_destroyed',
        x: relay.x,
        y: relay.y,
        entityId: relay.id,
      });

      if (state.relaysDestroyed >= state.relaysTotal && state.phase === 'active') {
        state.phase = 'extracting';
        state.objectives.forEach((obj) => {
          if (obj.type === 'extraction_zone' && obj.status === 'locked') {
            obj.status = 'active';
          }
        });
      }
    } else {
      emitCombatEvent({
        kind: 'hit',
        x: relay.x,
        y: relay.y,
        entityId: relay.id,
        value: damage,
      });
    }
  }

  stepEnemies(state: MatchState, map: MapLayout, dt: number): void {
    state.enemies.forEach((enemy) => {
      if (!enemy.alive) return;
      enemy.vx = this.sanitizeFinite(enemy.vx, 0);
      enemy.vy = this.sanitizeFinite(enemy.vy, 0);
      enemy.aimAngle = this.sanitizeFinite(enemy.aimAngle, 0);

      const nextX = enemy.x + enemy.vx * dt;
      const nextY = enemy.y + enemy.vy * dt;
      const resolved = this.resolveObstacleCollisions(nextX, nextY, enemy.radius, map);
      enemy.x = resolved.x;
      enemy.y = resolved.y;
    });
  }

  stepProjectiles(
    state: MatchState,
    map: MapLayout,
    dt: number,
    emitCombatEvent: (event: CombatEvent) => void
  ): void {
    const toRemove: string[] = [];

    state.projectiles.forEach((proj, projId) => {
      const prevX = proj.x;
      const prevY = proj.y;

      proj.x = this.sanitizeFinite(proj.x + proj.vx * dt, prevX);
      proj.y = this.sanitizeFinite(proj.y + proj.vy * dt, prevY);
      proj.ttl -= dt;

      // Expiration or arena boundary check
      if (
        proj.ttl <= 0 ||
        proj.x < 0 ||
        proj.x > map.width ||
        proj.y < 0 ||
        proj.y > map.height
      ) {
        toRemove.push(projId);
        return;
      }

      // Obstacle collision check (swept segment + circle endpoint)
      for (const obs of map.obstacles) {
        if (
          segmentIntersectsAABB(prevX, prevY, proj.x, proj.y, obs) ||
          circleIntersectsAABB(proj.x, proj.y, proj.radius, obs)
        ) {
          toRemove.push(projId);
          return;
        }
      }

      if (proj.ownerTeam === 'squad') {
        const attacker = state.mechs.get(proj.ownerId);

        if (proj.isHealing) {
          let healed = false;
          state.mechs.forEach((ally) => {
            if (healed || !ally.alive || ally.id === proj.ownerId) return;
            const hitDist = ally.radius + proj.radius + 4;
            if (dist(proj.x, proj.y, ally.x, ally.y) <= hitDist) {
              const hpBefore = ally.hp;
              const shieldBefore = ally.shield;
              if (ally.hp < ally.maxHp) {
                ally.hp = Math.min(ally.maxHp, ally.hp + proj.damage);
              } else {
                ally.shield = Math.min(ally.maxShield, ally.shield + proj.damage * 0.75);
              }
              const restored = (ally.hp - hpBefore) + (ally.shield - shieldBefore);
              if (attacker && restored > 0) {
                attacker.healingDone += restored;
              }
              emitCombatEvent({
                kind: 'heal',
                x: ally.x,
                y: ally.y,
                entityId: ally.id,
                value: Math.max(restored, proj.damage),
              });
              healed = true;
            }
          });
          if (healed) {
            toRemove.push(projId);
            return;
          }
          // Repair beam can also deal reduced damage to enemies if no ally is hit
          let hitEnemy = false;
          state.enemies.forEach((enemy) => {
            if (hitEnemy || !enemy.alive) return;
            if (dist(proj.x, proj.y, enemy.x, enemy.y) <= enemy.radius + proj.radius) {
              this.applyDamageToEnemy(enemy, proj.damage * 0.5, attacker, state.elapsedTime, emitCombatEvent);
              hitEnemy = true;
            }
          });
          if (hitEnemy) {
            toRemove.push(projId);
          }
          return;
        }

        // Standard / piercing squad projectile vs enemies
        let hitSet = proj.isPiercing ? this.piercingHits.get(projId) : undefined;
        if (proj.isPiercing && !hitSet) {
          hitSet = new Set<string>();
          this.piercingHits.set(projId, hitSet);
        }

        let consumed = false;
        state.enemies.forEach((enemy) => {
          if (consumed || !enemy.alive) return;
          if (hitSet?.has(enemy.id)) return;
          if (dist(proj.x, proj.y, enemy.x, enemy.y) <= enemy.radius + proj.radius) {
            this.applyDamageToEnemy(enemy, proj.damage, attacker, state.elapsedTime, emitCombatEvent);
            if (proj.isPiercing) {
              hitSet?.add(enemy.id);
            } else {
              consumed = true;
            }
          }
        });

        if (consumed) {
          toRemove.push(projId);
          return;
        }

        // Squad projectile vs active relay towers
        state.objectives.forEach((obj) => {
          if (consumed || obj.type !== 'relay_tower' || obj.status !== 'active') return;
          if (hitSet?.has(obj.id)) return;
          if (dist(proj.x, proj.y, obj.x, obj.y) <= obj.radius + proj.radius) {
            this.applyDamageToRelay(obj, proj.damage, attacker, state, emitCombatEvent);
            if (proj.isPiercing) {
              hitSet?.add(obj.id);
            } else {
              consumed = true;
            }
          }
        });

        if (consumed) {
          toRemove.push(projId);
        }
      } else {
        // Enemy projectile vs squad mechs
        let hit = false;
        state.mechs.forEach((mech) => {
          if (hit || !mech.alive) return;
          if (dist(proj.x, proj.y, mech.x, mech.y) <= mech.radius + proj.radius) {
            this.applyDamageToMech(mech, proj.damage, state.elapsedTime, emitCombatEvent);
            hit = true;
          }
        });
        if (hit) {
          toRemove.push(projId);
        }
      }
    });

    for (const id of toRemove) {
      state.projectiles.delete(id);
      this.piercingHits.delete(id);
    }

    // Prune dead enemies from state map
    const deadEnemies: string[] = [];
    state.enemies.forEach((enemy, id) => {
      if (!enemy.alive) {
        deadEnemies.push(id);
      }
    });
    for (const id of deadEnemies) {
      state.enemies.delete(id);
    }
  }

  stepShieldRegenAndRespawns(
    state: MatchState,
    map: MapLayout,
    dt: number,
    emitCombatEvent: (event: CombatEvent) => void
  ): void {
    let aliveCount = 0;
    let totalCount = 0;

    state.mechs.forEach((mech) => {
      totalCount += 1;
      if (mech.alive) {
        aliveCount += 1;
        if (
          mech.shield < mech.maxShield &&
          state.elapsedTime - mech.lastHitTime >= SHIELD_REGEN_DELAY_SEC
        ) {
          mech.shield = Math.min(mech.maxShield, mech.shield + SHIELD_REGEN_RATE_PER_SEC * dt);
        }
      } else {
        mech.respawnTimer = Math.max(0, mech.respawnTimer - dt);
        if (mech.respawnTimer <= 0) {
          const spawn = map.squadSpawns[mech.slotIndex % map.squadSpawns.length] ?? {
            x: map.width * 0.5,
            y: map.height - 200,
          };
          const resolved = this.resolveObstacleCollisions(spawn.x, spawn.y, mech.radius, map);
          mech.x = resolved.x;
          mech.y = resolved.y;
          mech.vx = 0;
          mech.vy = 0;
          mech.hp = mech.maxHp;
          mech.shield = mech.maxShield;
          mech.alive = true;
          mech.lastHitTime = state.elapsedTime;
          aliveCount += 1;
          emitCombatEvent({
            kind: 'heal',
            x: mech.x,
            y: mech.y,
            entityId: mech.id,
            value: mech.maxHp,
          });
        }
      }
    });

    if (totalCount > 0 && aliveCount === 0 && (state.phase === 'active' || state.phase === 'extracting')) {
      state.phase = 'defeat';
    }
  }

  stepExtraction(
    state: MatchState,
    map: MapLayout,
    dt: number,
    emitCombatEvent: (event: CombatEvent) => void
  ): void {
    if (state.phase !== 'extracting') return;

    const zone = map.extractionZone;
    let mechsInZone = 0;
    state.mechs.forEach((mech) => {
      if (mech.alive && dist(mech.x, mech.y, zone.x, zone.y) <= zone.radius) {
        mechsInZone += 1;
      }
    });

    let extractionObj: ObjectiveEntity | undefined;
    state.objectives.forEach((obj) => {
      if (obj.type === 'extraction_zone') {
        extractionObj = obj;
      }
    });

    if (mechsInZone > 0) {
      state.extractionProgress = Math.min(
        state.extractionDuration,
        state.extractionProgress + dt
      );
      if (extractionObj) {
        extractionObj.progress = clamp(
          state.extractionProgress / Math.max(1, state.extractionDuration),
          0,
          1
        );
      }

      if (state.extractionProgress >= state.extractionDuration) {
        if (extractionObj) {
          extractionObj.status = 'completed';
          extractionObj.progress = 1;
        }
        state.phase = 'victory';
        emitCombatEvent({
          kind: 'extraction_complete',
          x: zone.x,
          y: zone.y,
        });
      }
    }
  }

  sanitizeWorld(state: MatchState, map: MapLayout): void {
    state.mechs.forEach((mech) => {
      const resolved = this.resolveObstacleCollisions(mech.x, mech.y, mech.radius, map);
      mech.x = resolved.x;
      mech.y = resolved.y;
      mech.vx = this.sanitizeFinite(mech.vx, 0);
      mech.vy = this.sanitizeFinite(mech.vy, 0);
      mech.aimAngle = this.sanitizeFinite(mech.aimAngle, 0);
      mech.hp = clamp(this.sanitizeFinite(mech.hp, mech.maxHp), 0, mech.maxHp);
      mech.shield = clamp(this.sanitizeFinite(mech.shield, 0), 0, mech.maxShield);
    });

    state.enemies.forEach((enemy) => {
      if (!enemy.alive) return;
      const resolved = this.resolveObstacleCollisions(enemy.x, enemy.y, enemy.radius, map);
      enemy.x = resolved.x;
      enemy.y = resolved.y;
      enemy.vx = this.sanitizeFinite(enemy.vx, 0);
      enemy.vy = this.sanitizeFinite(enemy.vy, 0);
      enemy.aimAngle = this.sanitizeFinite(enemy.aimAngle, 0);
      enemy.hp = clamp(this.sanitizeFinite(enemy.hp, enemy.maxHp), 0, enemy.maxHp);
    });

    state.projectiles.forEach((proj) => {
      proj.x = this.sanitizeFinite(proj.x, 0);
      proj.y = this.sanitizeFinite(proj.y, 0);
      proj.vx = this.sanitizeFinite(proj.vx, 0);
      proj.vy = this.sanitizeFinite(proj.vy, 0);
      proj.angle = this.sanitizeFinite(proj.angle, 0);
    });
  }
}
