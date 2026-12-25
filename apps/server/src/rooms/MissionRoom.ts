import { Room, type Client } from 'colyseus';
import {
  CHASSIS_CONFIG,
  DEFAULT_AI_CALLSIGNS,
  DEFAULT_MAP_ID,
  DEFAULT_SQUAD_LOADOUTS,
  ENEMY_CONFIG,
  EXTRACTION_DURATION_SEC,
  EnemyEntity,
  InputMessageSchema,
  LoadoutSelectMessageSchema,
  MAX_SQUAD_SIZE,
  MatchState,
  MechEntity,
  MessageType,
  ObjectiveEntity,
  PING_DURATION_SEC,
  PingMarker,
  RECONNECT_TIMEOUT_SEC,
  StartMatchMessageSchema,
  TICK_INTERVAL_MS,
  TICK_RATE_HZ,
  TacticalPingMessageSchema,
  UTILITY_CONFIG,
  WEAPON_CONFIG,
  getMapLayout,
  type ChassisId,
  type CombatEvent,
  type EnemyArchetype,
  type InputMessage,
  type LoadoutPreset,
  type MapLayout,
  type UtilityId,
  type WeaponId,
} from '@iron-vanguard/shared';
import {
  EnemyDirector,
  SquadAiController,
  type AiTickContext,
} from '../ai/index.js';
import { recordMissionHistory } from '../db/index.js';
import { PhysicsWorld } from '../physics/index.js';

export interface MissionRoomMetadata {
  roomCode: string;
  mapId: string;
  phase: string;
}

export interface WingmanLoadoutOption {
  callsign?: string;
  chassis: ChassisId;
  weapon: WeaponId;
  utility: UtilityId;
}

export interface MissionJoinOptions {
  roomCode?: string;
  mapId?: string;
  solo?: boolean;
  callsign?: string;
  loadout?: LoadoutPreset;
  wingmenLoadouts?: WingmanLoadoutOption[];
}

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(length = 6): string {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

function normalizeRoomCode(raw?: string): string {
  if (!raw || typeof raw !== 'string') {
    return generateRoomCode(6);
  }
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  return cleaned.length > 0 ? cleaned : generateRoomCode(6);
}

const IDLE_INPUT: InputMessage = {
  seq: 0,
  moveX: 0,
  moveY: 0,
  aimAngle: 0,
  primaryFire: false,
  secondaryAbility: false,
  dash: false,
};

export class MissionRoom extends Room<{
  state: MatchState;
  metadata: MissionRoomMetadata;
}> {
  override maxClients = MAX_SQUAD_SIZE;
  override patchRate = TICK_INTERVAL_MS;
  override autoDispose = true;

  private map: MapLayout = getMapLayout(DEFAULT_MAP_ID);
  private physics = new PhysicsWorld();
  private squadAi = new SquadAiController();
  private enemyDirector = new EnemyDirector();

  private sessionToMechId = new Map<string, string>();
  private reconnectSlots = new Map<string, { mechId: string; callsign: string }>();
  private humanInputs = new Map<string, InputMessage>();
  private aiInputs = new Map<string, InputMessage>();

  private enemyCounter = 0;
  private pingCounter = 0;
  private soloMode = false;
  private missionRecorded = false;

  override async onCreate(options: MissionJoinOptions = {}): Promise<void> {
    this.state = new MatchState();
    this.map = getMapLayout(options.mapId ?? DEFAULT_MAP_ID);
    this.soloMode = Boolean(options.solo);

    const roomCode = normalizeRoomCode(options.roomCode);
    this.state.roomCode = roomCode;
    this.state.mapId = this.map.id;
    this.state.phase = 'lobby';
    this.state.extractionDuration = EXTRACTION_DURATION_SEC;

    await this.setMatchmaking({
      metadata: {
        roomCode,
        mapId: this.map.id,
        phase: this.state.phase,
      },
      roomCode,
    });

    this.ensureSquadSlots();
    this.setupObjectives();
    this.registerMessageHandlers();

    this.setFixedTimestep((ctx) => {
      this.stepSimulation(ctx.dt);
    }, TICK_RATE_HZ);
  }

  override onJoin(client: Client, options: MissionJoinOptions = {}): void {
    this.ensureSquadSlots();

    // Pick the first available AI slot for the joining human pilot
    let assignedMech: MechEntity | undefined;
    for (let i = 0; i < MAX_SQUAD_SIZE; i++) {
      const candidate = this.state.mechs.get(`mech-${i}`);
      if (candidate && candidate.isAi) {
        assignedMech = candidate;
        break;
      }
    }

    if (!assignedMech) {
      return;
    }

    assignedMech.isAi = false;
    assignedMech.sessionId = client.sessionId;
    assignedMech.aiState = 'FOLLOW';
    if (options.callsign && typeof options.callsign === 'string') {
      const trimmed = options.callsign.trim().slice(0, 24);
      if (trimmed.length > 0) {
        assignedMech.callsign = trimmed;
      }
    } else {
      assignedMech.callsign = `VANGUARD-${assignedMech.slotIndex + 1}`;
    }

    if (options.loadout) {
      this.applyLoadoutToMech(
        assignedMech,
        options.loadout.chassis,
        options.loadout.weapon,
        options.loadout.utility
      );
    }

    // Apply custom AI wingmen loadouts if supplied (e.g. Solo deploy from Garage)
    if (Array.isArray(options.wingmenLoadouts)) {
      let wIdx = 0;
      for (let i = 0; i < MAX_SQUAD_SIZE; i++) {
        const slot = this.state.mechs.get(`mech-${i}`);
        if (!slot || !slot.isAi) continue;
        const cfg = options.wingmenLoadouts[wIdx];
        wIdx += 1;
        if (!cfg) break;
        if (cfg.callsign && typeof cfg.callsign === 'string') {
          const trimmed = cfg.callsign.trim().slice(0, 24);
          if (trimmed.length > 0) slot.callsign = trimmed;
        }
        this.applyLoadoutToMech(slot, cfg.chassis, cfg.weapon, cfg.utility);
      }
    }

    this.sessionToMechId.set(client.sessionId, assignedMech.id);
    this.humanInputs.set(assignedMech.id, { ...IDLE_INPUT });
    this.refreshSquadLeader();

    if ((options.solo || this.soloMode) && this.state.phase === 'lobby') {
      this.startMatch(options.mapId);
    }
  }

  override onDrop(client: Client, _code?: number): void {
    // Immediately hand control to AI on the exact same tick so there is zero gap or exception
    const mechId = this.sessionToMechId.get(client.sessionId);
    if (mechId) {
      const mech = this.state.mechs.get(mechId);
      if (mech) {
        this.reconnectSlots.set(client.sessionId, {
          mechId,
          callsign: mech.callsign,
        });
        mech.isAi = true;
        mech.sessionId = '';
        mech.aiState = 'FOLLOW';
      }
      this.humanInputs.delete(mechId);
      this.sessionToMechId.delete(client.sessionId);
      this.refreshSquadLeader();
    }

    try {
      this.allowReconnection(client, RECONNECT_TIMEOUT_SEC);
    } catch {
      // Room may already be disposing; AI takeover is already complete
    }
  }

  override onReconnect(client: Client): void {
    const saved = this.reconnectSlots.get(client.sessionId);
    if (!saved) return;

    this.reconnectSlots.delete(client.sessionId);
    const mech = this.state.mechs.get(saved.mechId);
    if (!mech) return;

    mech.isAi = false;
    mech.sessionId = client.sessionId;
    mech.callsign = saved.callsign;
    this.sessionToMechId.set(client.sessionId, mech.id);
    this.humanInputs.set(mech.id, { ...IDLE_INPUT });
    this.refreshSquadLeader();
  }

  override onLeave(client: Client, _code?: number): void {
    const mechId = this.sessionToMechId.get(client.sessionId);
    if (mechId) {
      const mech = this.state.mechs.get(mechId);
      if (mech && mech.sessionId === client.sessionId) {
        mech.isAi = true;
        mech.sessionId = '';
        mech.aiState = 'FOLLOW';
      }
      this.humanInputs.delete(mechId);
      this.sessionToMechId.delete(client.sessionId);
    }
    this.reconnectSlots.delete(client.sessionId);
    this.refreshSquadLeader();
  }

  override onDispose(): void {
    this.humanInputs.clear();
    this.aiInputs.clear();
    this.sessionToMechId.clear();
    this.reconnectSlots.clear();
    this.physics.reset();
  }

  private registerMessageHandlers(): void {
    this.onMessage(MessageType.INPUT, (client, raw) => {
      const parsed = InputMessageSchema.safeParse(raw);
      if (!parsed.success) return;

      const mechId = this.sessionToMechId.get(client.sessionId);
      if (!mechId) return;

      const prev = this.humanInputs.get(mechId);
      const next = parsed.data;

      // Latch edge-triggered dash & utility presses until consumed by the next 20Hz tick
      this.humanInputs.set(mechId, {
        ...next,
        dash: next.dash || Boolean(prev?.dash),
        secondaryAbility: next.secondaryAbility || Boolean(prev?.secondaryAbility),
      });
    });

    this.onMessage(MessageType.TACTICAL_PING, (client, raw) => {
      const parsed = TacticalPingMessageSchema.safeParse(raw);
      if (!parsed.success) return;

      const mechId = this.sessionToMechId.get(client.sessionId);
      const issuer = mechId ? this.state.mechs.get(mechId) : undefined;

      this.pingCounter += 1;
      const ping = new PingMarker();
      ping.id = `ping-${this.pingCounter}`;
      ping.type = parsed.data.type;
      ping.issuerId = issuer?.id ?? client.sessionId;
      ping.issuerCallsign = issuer?.callsign ?? 'COMMANDER';
      ping.x = this.physics.sanitizeFinite(parsed.data.x, this.map.width * 0.5);
      ping.y = this.physics.sanitizeFinite(parsed.data.y, this.map.height * 0.5);
      ping.targetEntityId = parsed.data.targetEntityId ?? '';
      ping.createdAt = this.state.elapsedTime;
      ping.expiresAt = this.state.elapsedTime + PING_DURATION_SEC;

      this.state.pings.push(ping);

      // Keep ping list bounded
      while (this.state.pings.length > 12) {
        this.state.pings.shift();
      }

      this.emitCombatEvent({
        kind: 'ping',
        x: ping.x,
        y: ping.y,
        entityId: ping.targetEntityId || ping.issuerId,
      });

      try {
        this.squadAi.onPingIssued(ping, this.state);
      } catch (err) {
        console.error('[MissionRoom] squadAi.onPingIssued error:', err);
      }
    });

    this.onMessage(MessageType.LOADOUT_SELECT, (client, raw) => {
      const parsed = LoadoutSelectMessageSchema.safeParse(raw);
      if (!parsed.success) return;

      let targetMech: MechEntity | undefined;
      if (parsed.data.slotIndex !== undefined) {
        const candidate = this.state.mechs.get(`mech-${parsed.data.slotIndex}`);
        // Allow editing own mech or any AI wingman slot
        if (candidate && (candidate.sessionId === client.sessionId || candidate.isAi)) {
          targetMech = candidate;
        }
      } else {
        const mechId = this.sessionToMechId.get(client.sessionId);
        if (mechId) {
          targetMech = this.state.mechs.get(mechId);
        }
      }

      if (!targetMech) return;

      this.applyLoadoutToMech(
        targetMech,
        parsed.data.chassis,
        parsed.data.weapon,
        parsed.data.utility
      );
      if (parsed.data.callsign) {
        targetMech.callsign = parsed.data.callsign;
      }
    });

    this.onMessage(MessageType.START_MATCH, (_client, raw) => {
      const parsed = StartMatchMessageSchema.safeParse(raw ?? {});
      if (!parsed.success) return;
      this.startMatch(parsed.data.mapId);
    });
  }

  private ensureSquadSlots(): void {
    for (let i = 0; i < MAX_SQUAD_SIZE; i++) {
      const mechId = `mech-${i}`;
      if (this.state.mechs.has(mechId)) continue;

      const preset = DEFAULT_SQUAD_LOADOUTS[i % DEFAULT_SQUAD_LOADOUTS.length]!;
      const spawn = this.map.squadSpawns[i % this.map.squadSpawns.length] ?? {
        x: this.map.width * 0.5,
        y: this.map.height - 200,
      };

      const mech = new MechEntity();
      mech.id = mechId;
      mech.slotIndex = i;
      mech.sessionId = '';
      mech.isAi = true;
      mech.isLeader = i === 0;
      mech.callsign = DEFAULT_AI_CALLSIGNS[i] ?? `WINGMAN-${i + 1}`;
      mech.aiState = 'FOLLOW';

      this.applyLoadoutToMech(mech, preset.chassis, preset.weapon, preset.utility);
      const resolved = this.physics.resolveObstacleCollisions(
        spawn.x,
        spawn.y,
        mech.radius,
        this.map
      );
      mech.x = resolved.x;
      mech.y = resolved.y;
      mech.aimAngle = -Math.PI / 2;

      this.state.mechs.set(mechId, mech);
    }
  }

  private applyLoadoutToMech(
    mech: MechEntity,
    chassisId: ChassisId,
    weaponId: WeaponId,
    utilityId: UtilityId
  ): void {
    const safeChassis: ChassisId = chassisId in CHASSIS_CONFIG ? chassisId : 'tank';
    const safeWeapon: WeaponId = weaponId in WEAPON_CONFIG ? weaponId : 'autocannon';
    const safeUtility: UtilityId = utilityId in UTILITY_CONFIG ? utilityId : 'aegis_shield';

    const chassis = CHASSIS_CONFIG[safeChassis];
    const utility = UTILITY_CONFIG[safeUtility];

    mech.chassis = safeChassis;
    mech.weapon = safeWeapon;
    mech.utility = safeUtility;

    mech.maxHp = chassis.maxHp;
    mech.hp = chassis.maxHp;
    mech.maxShield = chassis.maxShield;
    mech.shield = chassis.maxShield;
    mech.armor = chassis.armor;
    mech.radius = chassis.radius;
    mech.dashMaxCooldown = chassis.dashCooldown;
    mech.abilityMaxCooldown = utility.cooldown;
  }

  private refreshSquadLeader(): void {
    let leaderId: string | null = null;
    for (let i = 0; i < MAX_SQUAD_SIZE; i++) {
      const m = this.state.mechs.get(`mech-${i}`);
      if (m && !m.isAi) {
        leaderId = m.id;
        break;
      }
    }
    if (!leaderId) {
      leaderId = 'mech-0';
    }
    this.state.mechs.forEach((m) => {
      m.isLeader = m.id === leaderId;
    });
  }

  private setupObjectives(): void {
    this.state.objectives.clear();
    this.state.relaysDestroyed = 0;
    this.state.relaysTotal = this.map.relays.length;
    this.state.extractionProgress = 0;
    this.state.extractionDuration = EXTRACTION_DURATION_SEC;

    for (const relay of this.map.relays) {
      const obj = new ObjectiveEntity();
      obj.id = relay.id;
      obj.type = 'relay_tower';
      obj.label = relay.label;
      obj.x = relay.x;
      obj.y = relay.y;
      obj.radius = relay.radius;
      obj.hp = relay.maxHp;
      obj.maxHp = relay.maxHp;
      obj.progress = 0;
      obj.status = 'active';
      this.state.objectives.set(obj.id, obj);
    }

    const extract = new ObjectiveEntity();
    extract.id = 'extraction-zone';
    extract.type = 'extraction_zone';
    extract.label = 'NORTH EXTRACTION PAD';
    extract.x = this.map.extractionZone.x;
    extract.y = this.map.extractionZone.y;
    extract.radius = this.map.extractionZone.radius;
    extract.hp = 0;
    extract.maxHp = 0;
    extract.progress = 0;
    extract.status = 'locked';
    this.state.objectives.set(extract.id, extract);
  }

  private startMatch(mapId?: string): void {
    if (this.state.phase === 'active' || this.state.phase === 'extracting') {
      return;
    }

    if (mapId && mapId !== this.map.id) {
      this.map = getMapLayout(mapId);
      this.state.mapId = this.map.id;
    }

    this.ensureSquadSlots();
    this.setupObjectives();
    this.physics.reset();

    this.state.enemies.clear();
    this.state.projectiles.clear();
    this.state.pings.clear();
    this.state.tick = 0;
    this.state.elapsedTime = 0;
    this.state.waveNumber = 0;
    this.missionRecorded = false;

    for (let i = 0; i < MAX_SQUAD_SIZE; i++) {
      const mech = this.state.mechs.get(`mech-${i}`);
      if (!mech) continue;
      const spawn = this.map.squadSpawns[i % this.map.squadSpawns.length] ?? {
        x: this.map.width * 0.5,
        y: this.map.height - 200,
      };
      const resolved = this.physics.resolveObstacleCollisions(
        spawn.x,
        spawn.y,
        mech.radius,
        this.map
      );
      mech.x = resolved.x;
      mech.y = resolved.y;
      mech.vx = 0;
      mech.vy = 0;
      mech.aimAngle = -Math.PI / 2;
      mech.hp = mech.maxHp;
      mech.shield = mech.maxShield;
      mech.alive = true;
      mech.respawnTimer = 0;
      mech.dashCooldown = 0;
      mech.isDashing = false;
      mech.abilityCooldown = 0;
      mech.fireCooldown = 0;
      mech.overclockTimer = 0;
      mech.kills = 0;
      mech.damageDealt = 0;
      mech.healingDone = 0;
      mech.lastHitTime = -100;
      mech.aiState = 'FOLLOW';
    }

    this.state.phase = 'active';
    void this.setMetadata({
      roomCode: this.state.roomCode,
      mapId: this.state.mapId,
      phase: this.state.phase,
    });

    try {
      this.enemyDirector.reset(this.state, this.map);
    } catch (err) {
      console.error('[MissionRoom] enemyDirector.reset error:', err);
    }
  }

  private emitCombatEvent = (event: CombatEvent): void => {
    this.broadcast(MessageType.COMBAT_EVENT, event);
  };

  private spawnEnemy = (
    archetype: EnemyArchetype,
    x: number,
    y: number
  ): EnemyEntity => {
    const safeArchetype: EnemyArchetype =
      archetype in ENEMY_CONFIG ? archetype : 'swarm_drone';
    const cfg = ENEMY_CONFIG[safeArchetype];

    this.enemyCounter += 1;
    const enemy = new EnemyEntity();
    enemy.id = `enemy-${this.enemyCounter}`;
    enemy.archetype = safeArchetype;
    enemy.maxHp = cfg.maxHp;
    enemy.hp = cfg.maxHp;
    enemy.armor = cfg.armor;
    enemy.radius = cfg.radius;
    enemy.alive = true;
    enemy.state = 'pursue';

    const resolved = this.physics.resolveObstacleCollisions(x, y, cfg.radius, this.map);
    enemy.x = resolved.x;
    enemy.y = resolved.y;
    enemy.vx = 0;
    enemy.vy = 0;
    enemy.aimAngle = Math.PI / 2;

    this.state.enemies.set(enemy.id, enemy);
    return enemy;
  };

  private stepSimulation(dt: number): void {
    if (this.state.phase !== 'active' && this.state.phase !== 'extracting') {
      return;
    }

    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 1 / TICK_RATE_HZ;
    this.state.tick += 1;
    this.state.elapsedTime += safeDt;

    // Expire outdated tactical pings
    for (let i = this.state.pings.length - 1; i >= 0; i--) {
      const ping = this.state.pings.at(i);
      if (ping && ping.expiresAt <= this.state.elapsedTime) {
        this.state.pings.splice(i, 1);
      }
    }

    this.aiInputs.clear();
    const aiCtx: AiTickContext = {
      state: this.state,
      map: this.map,
      dt: safeDt,
      submitMechInput: (mechId, input) => {
        this.aiInputs.set(mechId, input);
      },
      spawnEnemy: this.spawnEnemy,
      fireEnemyWeapon: (enemy, angle) => {
        this.physics.fireEnemyWeapon(enemy, angle, this.state, this.emitCombatEvent);
      },
      emitCombatEvent: this.emitCombatEvent,
    };

    try {
      this.squadAi.update(aiCtx);
    } catch (err) {
      console.error('[MissionRoom] squadAi.update error:', err);
    }

    try {
      this.enemyDirector.update(aiCtx);
    } catch (err) {
      console.error('[MissionRoom] enemyDirector.update error:', err);
    }

    // Step all 4 squad mechs authoritatively
    this.state.mechs.forEach((mech) => {
      const input = mech.isAi
        ? this.aiInputs.get(mech.id) ?? IDLE_INPUT
        : this.humanInputs.get(mech.id) ?? IDLE_INPUT;

      this.physics.stepMech(mech, input, this.state, this.map, safeDt, this.emitCombatEvent);

      // Clear latched one-shot actions after consumption on human mechs
      if (!mech.isAi) {
        const stored = this.humanInputs.get(mech.id);
        if (stored && (stored.dash || stored.secondaryAbility)) {
          stored.dash = false;
          stored.secondaryAbility = false;
        }
      }
    });

    this.physics.stepEnemies(this.state, this.map, safeDt);
    this.physics.stepProjectiles(this.state, this.map, safeDt, this.emitCombatEvent);
    this.physics.stepShieldRegenAndRespawns(this.state, this.map, safeDt, this.emitCombatEvent);
    this.physics.stepExtraction(this.state, this.map, safeDt, this.emitCombatEvent);
    this.physics.sanitizeWorld(this.state, this.map);

    const endPhase: string = this.state.phase;
    if ((endPhase === 'victory' || endPhase === 'defeat') && !this.missionRecorded) {
      this.missionRecorded = true;
      void this.setMetadata({
        roomCode: this.state.roomCode,
        mapId: this.state.mapId,
        phase: this.state.phase,
      });

      let totalKills = 0;
      this.state.mechs.forEach((m) => {
        totalKills += m.kills;
      });
      try {
        recordMissionHistory({
          roomCode: this.state.roomCode,
          mapId: this.state.mapId,
          victory: endPhase === 'victory',
          durationSec: Math.round(this.state.elapsedTime),
          kills: totalKills,
          relaysDestroyed: this.state.relaysDestroyed,
        });
      } catch (err) {
        console.error('[MissionRoom] Failed to record mission history:', err);
      }
    }
  }
}
