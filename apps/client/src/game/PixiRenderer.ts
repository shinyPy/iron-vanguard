import type { Room } from '@colyseus/sdk';
import {
  CHASSIS_CONFIG,
  DEFAULT_MAP_ID,
  ENEMY_CONFIG,
  MessageType,
  WEAPON_CONFIG,
  clamp,
  dist,
  getMapLayout,
  type ChassisId,
  type CombatEvent,
  type EnemyArchetype,
  type EnemyEntity,
  type MapLayout,
  type MatchState,
  type MechEntity,
  type ObjectiveEntity,
  type PingMarker,
  type ProjectileEntity,
  type WeaponId,
} from '@iron-vanguard/shared';
import { Application, Container, Graphics, Text, type Ticker } from 'pixi.js';
import type { AudioEngine } from './AudioEngine.js';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  life: number;
  maxLife: number;
  drag: number;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: number;
  lineWidth: number;
  life: number;
  maxLife: number;
}

interface MechVisual {
  container: Container;
  shadow: Graphics;
  selectionRing: Graphics;
  hull: Graphics;
  turret: Graphics;
  bars: Graphics;
  label: Text;
  subLabel: Text;
  chassis: string;
  weapon: string;
  x: number;
  y: number;
  hullAngle: number;
  aimAngle: number;
  initialized: boolean;
  thrusterAccum: number;
}

interface EnemyVisual {
  container: Container;
  shadow: Graphics;
  body: Graphics;
  bars: Graphics;
  archetype: string;
  x: number;
  y: number;
  aimAngle: number;
  initialized: boolean;
}

interface ProjectileVisualState {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  initialized: boolean;
}

interface PingVisual {
  container: Container;
  graphics: Graphics;
  label: Text;
}

interface ObjectiveLabelEntry {
  text: Text;
}

const PING_COLORS: Record<string, number> = {
  HOLD: 0x38bdf8,
  FLANK: 0xf59e0b,
  FOCUS_FIRE: 0xef4444,
  REGROUP: 0x10b981,
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(current: number, target: number, t: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * t;
}

export interface PixiRendererOptions {
  container: HTMLElement;
  room: Room<MatchState>;
  localSessionId: string;
  audio?: AudioEngine;
}

export class PixiRenderer {
  private readonly container: HTMLElement;
  private readonly room: Room<MatchState>;
  private readonly localSessionId: string;
  private readonly audio?: AudioEngine;

  private app: Application | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private unsubscribeCombatEvent: (() => void) | null = null;
  private initPromise: Promise<void> | null = null;
  private destroyed = false;

  // Scene graph
  private worldContainer = new Container();
  private floorLayer = new Graphics();
  private objectiveUnderlayLayer = new Graphics();
  private obstacleLayer = new Graphics();
  private lightingLayer = new Graphics();
  private trailLayer = new Graphics();
  private objectiveContainer = new Container();
  private enemyContainer = new Container();
  private mechContainer = new Container();
  private projectileLayer = new Graphics();
  private vfxLayer = new Graphics();
  private pingContainer = new Container();
  private cursorLayer = new Graphics();

  // Map & entity tracking
  private currentMapId = '';
  private currentMap: MapLayout = getMapLayout(DEFAULT_MAP_ID);
  private mechVisuals = new Map<string, MechVisual>();
  private enemyVisuals = new Map<string, EnemyVisual>();
  private projectileStates = new Map<string, ProjectileVisualState>();
  private pingVisuals = new Map<string, PingVisual>();
  private objectiveLabels = new Map<string, ObjectiveLabelEntry>();

  // Particles & shockwaves
  private particles: Particle[] = [];
  private shockwaves: Shockwave[] = [];

  // Camera & input state
  private cameraX = 1200;
  private cameraY = 1400;
  private cameraInitialized = false;
  private shakeIntensity = 0;
  private mouseScreenX = 0;
  private mouseScreenY = 0;
  private hasMousePos = false;
  private localTime = 0;

  constructor(options: PixiRendererOptions) {
    this.container = options.container;
    this.room = options.room;
    this.localSessionId = options.localSessionId;
    this.audio = options.audio;
  }

  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const app = new Application();
      await app.init({
        resizeTo: this.container,
        backgroundColor: 0x0b0e14,
        antialias: true,
        preference: 'webgl',
        autoDensity: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
      });

      if (this.destroyed) {
        app.destroy(true, { children: true });
        return;
      }

      this.app = app;
      app.canvas.style.display = 'block';
      app.canvas.style.width = '100%';
      app.canvas.style.height = '100%';
      this.container.appendChild(app.canvas);

      // Build scene graph
      this.lightingLayer.blendMode = 'add';
      this.worldContainer.addChild(
        this.floorLayer,
        this.objectiveUnderlayLayer,
        this.obstacleLayer,
        this.lightingLayer,
        this.trailLayer,
        this.objectiveContainer,
        this.enemyContainer,
        this.mechContainer,
        this.projectileLayer,
        this.vfxLayer,
        this.pingContainer
      );
      app.stage.addChild(this.worldContainer, this.cursorLayer);

      // Observe container resizes for PixiJS v8 resizeTo element target
      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => {
          if (this.app && !this.destroyed) {
            this.app.queueResize();
          }
        });
        this.resizeObserver.observe(this.container);
      }

      // Draw initial map
      const initialMapId = this.room.state?.mapId || DEFAULT_MAP_ID;
      this.rebuildMapGeometry(initialMapId);

      // Listen for server combat events
      this.unsubscribeCombatEvent = this.room.onMessage(
        MessageType.COMBAT_EVENT,
        (event: CombatEvent) => {
          if (!this.destroyed) {
            this.triggerCombatEvent(event);
          }
        }
      );

      // Main 60+ FPS render ticker
      app.ticker.add(this.onTick, this);
    })();

    return this.initPromise;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    if (this.unsubscribeCombatEvent) {
      this.unsubscribeCombatEvent();
      this.unsubscribeCombatEvent = null;
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    const cleanupApp = () => {
      if (!this.app) return;
      this.app.ticker.remove(this.onTick, this);
      if (this.app.canvas.parentElement === this.container) {
        this.container.removeChild(this.app.canvas);
      }
      this.app.destroy(true, { children: true });
      this.app = null;
    };

    if (this.app) {
      cleanupApp();
    } else if (this.initPromise) {
      void this.initPromise.then(() => {
        cleanupApp();
      });
    }

    this.mechVisuals.clear();
    this.enemyVisuals.clear();
    this.projectileStates.clear();
    this.pingVisuals.clear();
    this.objectiveLabels.clear();
    this.particles = [];
    this.shockwaves = [];
  }

  setMouseScreenPos(x: number, y: number): void {
    this.mouseScreenX = x;
    this.mouseScreenY = y;
    this.hasMousePos = true;
  }

  screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.container.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    return {
      x: localX - this.worldContainer.x,
      y: localY - this.worldContainer.y,
    };
  }

  getLocalMechWorldPos(): { x: number; y: number } | null {
    const state = this.room.state;
    if (!state?.mechs) return null;
    let found: { x: number; y: number } | null = null;
    state.mechs.forEach((mech, id) => {
      if (mech.sessionId === this.localSessionId) {
        const vis = this.mechVisuals.get(id);
        found = vis ? { x: vis.x, y: vis.y } : { x: mech.x, y: mech.y };
      }
    });
    return found;
  }

  findNearestEnemy(
    worldX: number,
    worldY: number,
    maxRange = 220
  ): { id: string; x: number; y: number } | null {
    const state = this.room.state;
    if (!state?.enemies) return null;
    let best: { id: string; x: number; y: number } | null = null;
    let bestDist = maxRange;

    state.enemies.forEach((enemy, id) => {
      if (!enemy.alive) return;
      const d = dist(worldX, worldY, enemy.x, enemy.y);
      if (d <= bestDist) {
        bestDist = d;
        best = { id, x: enemy.x, y: enemy.y };
      }
    });

    return best;
  }

  addScreenShake(amount: number): void {
    this.shakeIntensity = Math.min(22, this.shakeIntensity + amount);
  }

  triggerCombatEvent(event: CombatEvent): void {
    const dToCam = dist(event.x, event.y, this.cameraX, this.cameraY);
    const attenuation = clamp(1 - dToCam / 1400, 0.15, 1);
    this.audio?.playCombatEvent(event, attenuation);

    switch (event.kind) {
      case 'fire': {
        const weaponCfg = WEAPON_CONFIG[event.weaponId as WeaponId];
        const color = weaponCfg?.color ?? 0xfbbf24;
        const count = event.weaponId === 'plasma_shotgun' ? 8 : event.weaponId === 'railgun' ? 10 : 4;
        this.spawnBurst(event.x, event.y, color, count, 70, 210, 0.12, 0.24, 3);
        if (event.weaponId === 'railgun') {
          this.shockwaves.push({
            x: event.x,
            y: event.y,
            radius: 4,
            maxRadius: 34,
            color: 0x38bdf8,
            lineWidth: 2.5,
            life: 0.18,
            maxLife: 0.18,
          });
          if (dToCam < 450) this.addScreenShake(2.5);
        }
        break;
      }
      case 'hit': {
        this.spawnBurst(event.x, event.y, 0xfde047, 6, 60, 190, 0.12, 0.25, 2.5);
        if (dToCam < 300) {
          this.addScreenShake(1.6);
        }
        break;
      }
      case 'explosion': {
        this.spawnBurst(event.x, event.y, 0xf97316, 18, 90, 320, 0.25, 0.55, 4.5);
        this.spawnBurst(event.x, event.y, 0xfef08a, 10, 40, 160, 0.15, 0.35, 3);
        this.shockwaves.push({
          x: event.x,
          y: event.y,
          radius: 8,
          maxRadius: 85,
          color: 0xf97316,
          lineWidth: 4,
          life: 0.34,
          maxLife: 0.34,
        });
        if (dToCam < 850) {
          this.addScreenShake(8 * attenuation);
        }
        break;
      }
      case 'heal': {
        this.spawnBurst(event.x, event.y, 0x34d399, 8, 30, 100, 0.25, 0.5, 3);
        this.shockwaves.push({
          x: event.x,
          y: event.y,
          radius: 6,
          maxRadius: 36,
          color: 0x34d399,
          lineWidth: 2,
          life: 0.28,
          maxLife: 0.28,
        });
        break;
      }
      case 'dash': {
        this.spawnBurst(event.x, event.y, 0x38bdf8, 12, 50, 180, 0.16, 0.32, 3.5);
        this.shockwaves.push({
          x: event.x,
          y: event.y,
          radius: 8,
          maxRadius: 42,
          color: 0x60a5fa,
          lineWidth: 2.5,
          life: 0.22,
          maxLife: 0.22,
        });
        break;
      }
      case 'ability': {
        const radius = event.value && event.value > 20 ? event.value : 160;
        const color =
          event.weaponId === 'nano_pulse'
            ? 0x34d399
            : event.weaponId === 'emp_blast'
              ? 0xf59e0b
              : event.weaponId === 'overclock'
                ? 0xc084fc
                : 0x60a5fa;
        this.shockwaves.push({
          x: event.x,
          y: event.y,
          radius: 14,
          maxRadius: radius,
          color,
          lineWidth: 4,
          life: 0.45,
          maxLife: 0.45,
        });
        this.spawnBurst(event.x, event.y, color, 16, 70, 240, 0.25, 0.5, 3.5);
        if (dToCam < 700) {
          this.addScreenShake(4.5 * attenuation);
        }
        break;
      }
      case 'ping': {
        this.shockwaves.push({
          x: event.x,
          y: event.y,
          radius: 10,
          maxRadius: 90,
          color: 0x38bdf8,
          lineWidth: 3,
          life: 0.45,
          maxLife: 0.45,
        });
        break;
      }
      case 'relay_destroyed': {
        this.spawnBurst(event.x, event.y, 0xef4444, 34, 100, 420, 0.4, 0.9, 5.5);
        this.spawnBurst(event.x, event.y, 0x38bdf8, 20, 80, 290, 0.3, 0.7, 4);
        this.shockwaves.push(
          {
            x: event.x,
            y: event.y,
            radius: 12,
            maxRadius: 185,
            color: 0xef4444,
            lineWidth: 6,
            life: 0.55,
            maxLife: 0.55,
          },
          {
            x: event.x,
            y: event.y,
            radius: 6,
            maxRadius: 125,
            color: 0xfef08a,
            lineWidth: 3,
            life: 0.4,
            maxLife: 0.4,
          }
        );
        this.addScreenShake(15);
        break;
      }
      case 'extraction_complete': {
        this.shockwaves.push({
          x: event.x,
          y: event.y,
          radius: 20,
          maxRadius: 240,
          color: 0x10b981,
          lineWidth: 6,
          life: 0.75,
          maxLife: 0.75,
        });
        this.spawnBurst(event.x, event.y, 0x34d399, 28, 60, 260, 0.4, 0.9, 4.5);
        break;
      }
    }
  }

  private spawnBurst(
    x: number,
    y: number,
    color: number,
    count: number,
    minSpeed: number,
    maxSpeed: number,
    minLife: number,
    maxLife: number,
    size: number
  ): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = minSpeed + Math.random() * (maxSpeed - minSpeed);
      const maxLifeVal = minLife + Math.random() * (maxLife - minLife);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: size * (0.65 + Math.random() * 0.7),
        color,
        life: maxLifeVal,
        maxLife: maxLifeVal,
        drag: 3.5,
      });
    }
    if (this.particles.length > 500) {
      this.particles.splice(0, this.particles.length - 500);
    }
  }

  private rebuildMapGeometry(mapId: string): void {
    const resolvedId = mapId || DEFAULT_MAP_ID;
    if (this.currentMapId === resolvedId) return;
    this.currentMapId = resolvedId;
    this.currentMap = getMapLayout(resolvedId);

    const map = this.currentMap;
    const g = this.floorLayer;
    g.clear();

    // Base industrial floor plate
    g.rect(0, 0, map.width, map.height).fill(0x10151f);

    // Subtle recessed industrial plating panels
    const grid = map.gridSize || 80;
    for (let x = 0; x <= map.width; x += grid) {
      const isMajor = x % (grid * 4) === 0;
      g.moveTo(x, 0)
        .lineTo(x, map.height)
        .stroke({
          width: isMajor ? 1.5 : 1,
          color: isMajor ? 0x1e293b : 0x161f2e,
          alpha: isMajor ? 0.9 : 0.65,
        });
    }
    for (let y = 0; y <= map.height; y += grid) {
      const isMajor = y % (grid * 4) === 0;
      g.moveTo(0, y)
        .lineTo(map.width, y)
        .stroke({
          width: isMajor ? 1.5 : 1,
          color: isMajor ? 0x1e293b : 0x161f2e,
          alpha: isMajor ? 0.9 : 0.65,
        });
    }

    // Major sector intersection crosshairs
    for (let x = grid * 4; x < map.width; x += grid * 4) {
      for (let y = grid * 4; y < map.height; y += grid * 4) {
        g.moveTo(x - 7, y)
          .lineTo(x + 7, y)
          .moveTo(x, y - 7)
          .lineTo(x, y + 7)
          .stroke({ width: 1.5, color: 0x334155, alpha: 0.75 });
      }
    }

    // Squad staging pad markings (south)
    for (const sp of map.squadSpawns) {
      g.circle(sp.x, sp.y, 26).stroke({ width: 1.5, color: 0x1e3a5f, alpha: 0.7 });
      g.circle(sp.x, sp.y, 4).fill({ color: 0x38bdf8, alpha: 0.35 });
    }

    // Enemy spawn breach indicators
    for (const ep of map.enemySpawns) {
      g.circle(ep.x, ep.y, 28).stroke({ width: 1.5, color: 0x7f1d1d, alpha: 0.5 });
      g.moveTo(ep.x - 10, ep.y - 10)
        .lineTo(ep.x + 10, ep.y + 10)
        .moveTo(ep.x + 10, ep.y - 10)
        .lineTo(ep.x - 10, ep.y + 10)
        .stroke({ width: 1.5, color: 0x991b1b, alpha: 0.55 });
    }

    // Sector boundary double frame with hazard corners
    g.rect(0, 0, map.width, map.height).stroke({ width: 4, color: 0x334155, alpha: 0.95 });
    g.rect(12, 12, map.width - 24, map.height - 24).stroke({
      width: 1.5,
      color: 0xf59e0b,
      alpha: 0.45,
    });

    // Draw obstacles (beveled concrete cover blocks)
    const obs = this.obstacleLayer;
    obs.clear();
    for (const block of map.obstacles) {
      const { x, y, width, height, kind } = block;
      const bevel = kind === 'pillar' ? 10 : 7;

      // Ground drop shadow
      obs
        .roundRect(x + 7, y + 9, width, height, 3)
        .fill({ color: 0x05070a, alpha: 0.55 });

      // Main concrete slab
      const baseColor = kind === 'wall' ? 0x1f2937 : kind === 'bunker' ? 0x263244 : 0x2d3748;
      const topColor = kind === 'wall' ? 0x334155 : kind === 'bunker' ? 0x3b495e : 0x475569;

      obs.rect(x, y, width, height).fill(baseColor);

      // Raised inner beveled cap
      obs
        .rect(x + bevel, y + bevel, Math.max(4, width - bevel * 2), Math.max(4, height - bevel * 2))
        .fill(topColor);

      // Top-left bright bevel edge
      obs
        .moveTo(x, y + height)
        .lineTo(x, y)
        .lineTo(x + width, y)
        .stroke({ width: 2, color: 0x64748b, alpha: 0.65 });

      // Bottom-right dark bevel edge
      obs
        .moveTo(x + width, y)
        .lineTo(x + width, y + height)
        .lineTo(x, y + height)
        .stroke({ width: 2.5, color: 0x0f172a, alpha: 0.9 });

      // Tactical industrial accent details
      if (kind === 'bunker') {
        obs
          .rect(x + 6, y + 6, 12, 3)
          .fill({ color: 0xf59e0b, alpha: 0.65 })
          .rect(x + width - 18, y + height - 9, 12, 3)
          .fill({ color: 0xf59e0b, alpha: 0.65 });
      } else if (kind === 'pillar') {
        const cx = x + width / 2;
        const cy = y + height / 2;
        obs
          .circle(cx, cy, Math.min(width, height) * 0.22)
          .stroke({ width: 2, color: 0x94a3b8, alpha: 0.45 });
      } else {
        // Wall structural ribs
        const step = 48;
        if (width > height) {
          for (let rx = x + step; rx < x + width - 16; rx += step) {
            obs
              .moveTo(rx, y + 4)
              .lineTo(rx, y + height - 4)
              .stroke({ width: 1.5, color: 0x0f172a, alpha: 0.55 });
          }
        } else {
          for (let ry = y + step; ry < y + height - 16; ry += step) {
            obs
              .moveTo(x + 4, ry)
              .lineTo(x + width - 4, ry)
              .stroke({ width: 1.5, color: 0x0f172a, alpha: 0.55 });
          }
        }
      }
    }
  }

  private onTick(ticker: Ticker): void {
    if (this.destroyed || !this.app) return;
    const dt = Math.min(ticker.deltaMS / 1000, 0.05);
    this.localTime += dt;

    const state = this.room.state;
    if (!state) return;

    if (state.mapId && state.mapId !== this.currentMapId) {
      this.rebuildMapGeometry(state.mapId);
    }

    this.lightingLayer.clear();
    this.trailLayer.clear();
    this.objectiveUnderlayLayer.clear();
    this.projectileLayer.clear();
    this.vfxLayer.clear();

    this.updateObjectives(state, dt);
    this.updateMechs(state, dt);
    this.updateEnemies(state, dt);
    this.updateProjectiles(state, dt);
    this.updatePings(state);
    this.updateParticlesAndShockwaves(dt);
    this.updateCamera(state, dt);
    this.updateCursor();
  }

  private updateObjectives(state: MatchState, _dt: number): void {
    const g = this.objectiveUnderlayLayer;
    const activeIds = new Set<string>();

    // Always draw extraction zone pad from map layout, augmented by ObjectiveEntity state
    let extractionObj: ObjectiveEntity | null = null;
    state.objectives?.forEach((obj, id) => {
      activeIds.add(id);
      if (obj.type === 'extraction_zone') {
        extractionObj = obj;
      } else if (obj.type === 'relay_tower') {
        this.drawRelayTower(g, obj, id);
      }
    });

    // Draw extraction zone
    const ez = this.currentMap.extractionZone;
    const ex = extractionObj ? (extractionObj as ObjectiveEntity).x : ez.x;
    const ey = extractionObj ? (extractionObj as ObjectiveEntity).y : ez.y;
    const er = extractionObj ? (extractionObj as ObjectiveEntity).radius : ez.radius;
    const isExtracting = state.phase === 'extracting';
    const isVictory = state.phase === 'victory';
    const pulse = 0.5 + 0.5 * Math.sin(this.localTime * (isExtracting ? 5.5 : 2.2));
    const ezColor = isVictory ? 0x10b981 : isExtracting ? 0x38bdf8 : 0x475569;

    // Ground pad fill
    g.circle(ex, ey, er).fill({ color: ezColor, alpha: isExtracting ? 0.1 + pulse * 0.08 : 0.05 });
    g.circle(ex, ey, er).stroke({
      width: isExtracting ? 3 : 2,
      color: ezColor,
      alpha: isExtracting ? 0.85 : 0.4,
    });

    // Pulsing inner radar ring
    const ringR = er * (0.35 + ((this.localTime * (isExtracting ? 0.65 : 0.25)) % 0.65));
    g.circle(ex, ey, ringR).stroke({
      width: 2,
      color: ezColor,
      alpha: (1 - ringR / er) * (isExtracting ? 0.65 : 0.25),
    });

    // Rotating perimeter chevron ticks
    const tickCount = 12;
    const rotOffset = this.localTime * (isExtracting ? 0.6 : 0.15);
    for (let i = 0; i < tickCount; i++) {
      const a = rotOffset + (i / tickCount) * Math.PI * 2;
      g.moveTo(ex + Math.cos(a) * (er - 10), ey + Math.sin(a) * (er - 10))
        .lineTo(ex + Math.cos(a) * (er + 4), ey + Math.sin(a) * (er + 4))
        .stroke({ width: 2, color: ezColor, alpha: isExtracting ? 0.75 : 0.35 });
    }

    // Extraction progress arc
    const progressRatio =
      state.extractionDuration > 0
        ? clamp(state.extractionProgress / state.extractionDuration, 0, 1)
        : 0;
    if (progressRatio > 0.001) {
      const startAngle = -Math.PI / 2;
      const endAngle = startAngle + progressRatio * Math.PI * 2;
      g.arc(ex, ey, er + 10, startAngle, endAngle).stroke({
        width: 6,
        color: 0x34d399,
        alpha: 0.95,
      });
    }

    // Extraction zone label
    const ezLabelKey = '__extraction_zone__';
    activeIds.add(ezLabelKey);
    const ezText = isVictory
      ? 'EXTRACTION COMPLETE'
      : isExtracting
        ? `EXTRACTION PAD // ${Math.round(progressRatio * 100)}%`
        : 'EXTRACTION PAD [LOCKED]';
    this.ensureObjectiveLabel(ezLabelKey, ezText, ex, ey + er + 22, ezColor);

    // Cleanup stale objective labels
    for (const [id, entry] of this.objectiveLabels) {
      if (!activeIds.has(id)) {
        this.objectiveContainer.removeChild(entry.text);
        entry.text.destroy();
        this.objectiveLabels.delete(id);
      }
    }
  }

  private drawRelayTower(g: Graphics, obj: ObjectiveEntity, id: string): void {
    const { x, y, radius, hp, maxHp, status } = obj;
    const destroyed = status === 'completed' || hp <= 0;
    const pulse = 0.5 + 0.5 * Math.sin(this.localTime * 4.5 + x * 0.01);

    if (destroyed) {
      // Charred crater & wrecked struts
      g.circle(x, y, radius * 1.15).fill({ color: 0x090c10, alpha: 0.85 });
      g.circle(x, y, radius * 0.85).stroke({ width: 2, color: 0x334155, alpha: 0.65 });
      g.moveTo(x - 14, y - 14)
        .lineTo(x + 14, y + 14)
        .moveTo(x + 14, y - 14)
        .lineTo(x - 14, y + 14)
        .stroke({ width: 3, color: 0x475569, alpha: 0.7 });
      this.ensureObjectiveLabel(id, `${obj.label || 'RELAY'} [OFFLINE]`, x, y + radius + 18, 0x64748b);
      return;
    }

    // Active relay glow in additive lighting layer
    this.lightingLayer
      .circle(x, y, radius * (2.1 + pulse * 0.3))
      .fill({ color: 0xef4444, alpha: 0.14 + pulse * 0.08 });

    // Armored hexagonal plinth
    const hex: number[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      hex.push(x + Math.cos(a) * radius, y + Math.sin(a) * radius);
    }
    g.poly(hex)
      .fill(0x1e293b)
      .stroke({ width: 2.5, color: 0xf87171, alpha: 0.85 });

    // 4 emitter pylons
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + this.localTime * 0.5;
      g.moveTo(x + Math.cos(a) * 10, y + Math.sin(a) * 10)
        .lineTo(x + Math.cos(a) * (radius - 4), y + Math.sin(a) * (radius - 4))
        .stroke({ width: 3, color: 0x94a3b8, alpha: 0.9 });
    }

    // Glowing energy core
    g.circle(x, y, 10 + pulse * 3).fill({ color: 0xef4444, alpha: 0.9 });
    g.circle(x, y, 5).fill({ color: 0xfef08a, alpha: 0.95 });

    // Circular HP ring around tower
    const hpRatio = maxHp > 0 ? clamp(hp / maxHp, 0, 1) : 0;
    const ringRadius = radius + 9;
    g.circle(x, y, ringRadius).stroke({ width: 4, color: 0x0f172a, alpha: 0.85 });
    if (hpRatio > 0.001) {
      const startAngle = -Math.PI / 2;
      const endAngle = startAngle + hpRatio * Math.PI * 2;
      const hpColor = hpRatio > 0.5 ? 0xef4444 : hpRatio > 0.25 ? 0xf59e0b : 0xfef08a;
      g.arc(x, y, ringRadius, startAngle, endAngle).stroke({
        width: 4,
        color: hpColor,
        alpha: 0.95,
      });
    }

    this.ensureObjectiveLabel(id, obj.label || 'RELAY TOWER', x, y + radius + 22, 0xfca5a5);
  }

  private ensureObjectiveLabel(
    key: string,
    content: string,
    x: number,
    y: number,
    color: number
  ): void {
    let entry = this.objectiveLabels.get(key);
    if (!entry) {
      const text = new Text({
        text: content,
        style: {
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          fontSize: 10,
          fontWeight: '700',
          fill: color,
          letterSpacing: 1,
        },
      });
      text.anchor.set(0.5, 0.5);
      this.objectiveContainer.addChild(text);
      entry = { text };
      this.objectiveLabels.set(key, entry);
    }
    if (entry.text.text !== content) {
      entry.text.text = content;
    }
    entry.text.style.fill = color;
    entry.text.position.set(x, y);
  }

  private updateMechs(state: MatchState, dt: number): void {
    const seen = new Set<string>();
    const posSmooth = 1 - Math.exp(-18 * dt);
    const angleSmooth = 1 - Math.exp(-22 * dt);

    state.mechs?.forEach((mech, id) => {
      seen.add(id);
      let vis = this.mechVisuals.get(id);
      if (!vis) {
        vis = this.createMechVisual(mech);
        this.mechVisuals.set(id, vis);
        this.mechContainer.addChild(vis.container);
      }

      // Rebuild chassis/weapon geometry if loadout changed in lobby
      if (vis.chassis !== mech.chassis || vis.weapon !== mech.weapon) {
        vis.chassis = mech.chassis;
        vis.weapon = mech.weapon;
        this.drawMechHull(vis.hull, mech.chassis as ChassisId);
        this.drawMechTurret(vis.turret, mech.chassis as ChassisId, mech.weapon as WeaponId);
      }

      // Interpolate position (snap on large teleport/respawn)
      if (!vis.initialized || dist(vis.x, vis.y, mech.x, mech.y) > 220) {
        vis.x = mech.x;
        vis.y = mech.y;
        vis.aimAngle = mech.aimAngle;
        vis.hullAngle = mech.aimAngle;
        vis.initialized = true;
      } else {
        vis.x = lerp(vis.x, mech.x, posSmooth);
        vis.y = lerp(vis.y, mech.y, posSmooth);
        vis.aimAngle = lerpAngle(vis.aimAngle, mech.aimAngle, angleSmooth);
        const speedSq = mech.vx * mech.vx + mech.vy * mech.vy;
        const targetHull = speedSq > 100 ? Math.atan2(mech.vy, mech.vx) : mech.aimAngle;
        vis.hullAngle = lerpAngle(vis.hullAngle, targetHull, 1 - Math.exp(-11 * dt));
      }

      vis.container.position.set(vis.x, vis.y);
      vis.hull.rotation = vis.hullAngle;
      vis.turret.rotation = vis.aimAngle;

      const isLocal = mech.sessionId === this.localSessionId && !mech.isAi;
      const cfg = CHASSIS_CONFIG[mech.chassis as ChassisId] ?? CHASSIS_CONFIG.tank;

      // Alive vs downed visuals
      vis.hull.alpha = mech.alive ? 1 : 0.25;
      vis.turret.alpha = mech.alive ? 1 : 0.25;
      vis.shadow.alpha = mech.alive ? 0.55 : 0.15;

      // Hit flash tint
      const recentlyHit = state.elapsedTime - mech.lastHitTime < 0.11;
      vis.hull.tint = recentlyHit ? 0xffffff : 0xffffff;
      if (recentlyHit && mech.alive) {
        this.lightingLayer.circle(vis.x, vis.y, cfg.radius * 1.4).fill({ color: 0xffffff, alpha: 0.28 });
      }

      // Selection / local / overclock ring
      vis.selectionRing.clear();
      if (mech.alive) {
        if (isLocal) {
          vis.selectionRing
            .circle(0, 0, cfg.radius + 7)
            .stroke({ width: 1.5, color: 0x38bdf8, alpha: 0.7 });
        }
        if (mech.overclockTimer > 0) {
          const ocPulse = 0.5 + 0.5 * Math.sin(this.localTime * 12);
          vis.selectionRing
            .circle(0, 0, cfg.radius + 10 + ocPulse * 3)
            .stroke({ width: 2, color: 0xc084fc, alpha: 0.75 });
        }
        if (mech.shield > 1) {
          const shieldAlpha = clamp(mech.shield / Math.max(1, mech.maxShield), 0.15, 1) * 0.28;
          vis.selectionRing
            .circle(0, 0, cfg.radius + 3)
            .stroke({ width: 1.5, color: 0x38bdf8, alpha: shieldAlpha });
        }

        // Forward tactical light cone
        const coneLen = isLocal ? 250 : 175;
        const coneHalf = isLocal ? 0.42 : 0.34;
        const a1 = vis.aimAngle - coneHalf;
        const a2 = vis.aimAngle + coneHalf;
        this.lightingLayer
          .moveTo(vis.x, vis.y)
          .lineTo(vis.x + Math.cos(a1) * coneLen, vis.y + Math.sin(a1) * coneLen)
          .lineTo(vis.x + Math.cos(a2) * coneLen, vis.y + Math.sin(a2) * coneLen)
          .closePath()
          .fill({ color: cfg.colorAccent, alpha: isLocal ? 0.085 : 0.045 });

        // Thruster trails when moving or dashing
        const speed = Math.hypot(mech.vx, mech.vy);
        if (speed > 25 || mech.isDashing) {
          const backAngle = vis.hullAngle + Math.PI;
          const tailLen = mech.isDashing ? 34 : clamp(speed * 0.085, 8, 22);
          const bx = vis.x + Math.cos(backAngle) * (cfg.radius * 0.75);
          const by = vis.y + Math.sin(backAngle) * (cfg.radius * 0.75);
          const tx = bx + Math.cos(backAngle) * tailLen;
          const ty = by + Math.sin(backAngle) * tailLen;
          this.trailLayer
            .moveTo(bx, by)
            .lineTo(tx, ty)
            .stroke({
              width: mech.isDashing ? 11 : 6,
              color: mech.isDashing ? 0x38bdf8 : cfg.colorAccent,
              alpha: mech.isDashing ? 0.65 : 0.35,
            });

          vis.thrusterAccum += dt * (mech.isDashing ? 65 : 20);
          while (vis.thrusterAccum >= 1) {
            vis.thrusterAccum -= 1;
            const spread = (Math.random() - 0.5) * 0.5;
            const pSpeed = 40 + Math.random() * 60;
            this.particles.push({
              x: bx + (Math.random() - 0.5) * 6,
              y: by + (Math.random() - 0.5) * 6,
              vx: Math.cos(backAngle + spread) * pSpeed,
              vy: Math.sin(backAngle + spread) * pSpeed,
              size: mech.isDashing ? 3.5 : 2.2,
              color: mech.isDashing ? 0x38bdf8 : cfg.colorAccent,
              life: 0.22,
              maxLife: 0.22,
              drag: 4,
            });
          }
        }
      } else {
        // Downed respawn progress ring
        vis.selectionRing
          .circle(0, 0, cfg.radius + 6)
          .stroke({ width: 2, color: 0xef4444, alpha: 0.55 });
      }

      // Floating shield + HP bars
      this.drawMechBars(vis.bars, mech, cfg.radius);

      // Callsign & AI/Role tag
      const tag = mech.isAi ? `${mech.callsign} [AI]` : mech.callsign;
      if (vis.label.text !== tag) vis.label.text = tag;
      vis.label.style.fill = isLocal ? 0x38bdf8 : mech.isAi ? 0x94a3b8 : 0xe2e8f0;
      vis.label.position.set(0, -cfg.radius - 23);

      const sub = !mech.alive
        ? `REBOOT ${Math.ceil(mech.respawnTimer)}s`
        : mech.isAi && mech.aiState !== 'FOLLOW'
          ? mech.aiState
          : '';
      if (vis.subLabel.text !== sub) vis.subLabel.text = sub;
      vis.subLabel.visible = sub.length > 0;
      vis.subLabel.style.fill = !mech.alive
        ? 0xf87171
        : PING_COLORS[mech.aiState] ?? 0x34d399;
      vis.subLabel.position.set(0, cfg.radius + 14);
    });

    // Remove visuals for disconnected/removed mechs
    for (const [id, vis] of this.mechVisuals) {
      if (!seen.has(id)) {
        this.mechContainer.removeChild(vis.container);
        vis.container.destroy({ children: true });
        this.mechVisuals.delete(id);
      }
    }
  }

  private createMechVisual(mech: MechEntity): MechVisual {
    const container = new Container();
    const shadow = new Graphics();
    const selectionRing = new Graphics();
    const hull = new Graphics();
    const turret = new Graphics();
    const bars = new Graphics();

    const cfg = CHASSIS_CONFIG[mech.chassis as ChassisId] ?? CHASSIS_CONFIG.tank;
    shadow.circle(4, 6, cfg.radius * 0.95).fill({ color: 0x020408, alpha: 0.55 });

    this.drawMechHull(hull, mech.chassis as ChassisId);
    this.drawMechTurret(turret, mech.chassis as ChassisId, mech.weapon as WeaponId);

    const label = new Text({
      text: mech.callsign,
      style: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 10,
        fontWeight: '700',
        fill: 0xe2e8f0,
      },
    });
    label.anchor.set(0.5, 0.5);

    const subLabel = new Text({
      text: '',
      style: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 9,
        fontWeight: '700',
        fill: 0x38bdf8,
      },
    });
    subLabel.anchor.set(0.5, 0.5);

    container.addChild(shadow, selectionRing, hull, turret, bars, label, subLabel);

    return {
      container,
      shadow,
      selectionRing,
      hull,
      turret,
      bars,
      label,
      subLabel,
      chassis: mech.chassis,
      weapon: mech.weapon,
      x: mech.x,
      y: mech.y,
      hullAngle: mech.aimAngle,
      aimAngle: mech.aimAngle,
      initialized: false,
      thrusterAccum: 0,
    };
  }

  private drawMechHull(g: Graphics, chassis: ChassisId): void {
    g.clear();
    const cfg = CHASSIS_CONFIG[chassis] ?? CHASSIS_CONFIG.tank;
    const r = cfg.radius;
    const primary = cfg.colorPrimary;
    const accent = cfg.colorAccent;

    switch (chassis) {
      case 'tank': {
        // Heavy hexagonal armored hull + side treads/shoulders
        g.roundRect(-r * 0.9, -r * 0.95, r * 1.8, r * 0.42, 3)
          .fill(0x1e293b)
          .stroke({ width: 1.5, color: 0x475569 });
        g.roundRect(-r * 0.9, r * 0.53, r * 1.8, r * 0.42, 3)
          .fill(0x1e293b)
          .stroke({ width: 1.5, color: 0x475569 });
        g.poly([
          r * 1.0, 0,
          r * 0.55, -r * 0.8,
          -r * 0.65, -r * 0.8,
          -r * 1.0, -r * 0.35,
          -r * 1.0, r * 0.35,
          -r * 0.65, r * 0.8,
          r * 0.55, r * 0.8,
        ])
          .fill(primary)
          .stroke({ width: 2, color: accent });
        // Front armor chevron
        g.moveTo(r * 0.35, -r * 0.45)
          .lineTo(r * 0.72, 0)
          .lineTo(r * 0.35, r * 0.45)
          .stroke({ width: 2.5, color: accent });
        break;
      }
      case 'sniper': {
        // Sleek elongated chevron hull with rear stabilizing fins
        g.poly([
          r * 1.25, 0,
          -r * 0.35, -r * 0.85,
          -r * 1.05, -r * 0.6,
          -r * 0.65, 0,
          -r * 1.05, r * 0.6,
          -r * 0.35, r * 0.85,
        ])
          .fill(primary)
          .stroke({ width: 1.8, color: accent });
        // Spine accent
        g.moveTo(-r * 0.5, 0)
          .lineTo(r * 0.85, 0)
          .stroke({ width: 2, color: 0x38bdf8 });
        break;
      }
      case 'support': {
        // Cross-plated octagonal hull with glowing emerald medic cross
        g.poly([
          r * 0.9, -r * 0.38,
          r * 0.38, -r * 0.9,
          -r * 0.38, -r * 0.9,
          -r * 0.9, -r * 0.38,
          -r * 0.9, r * 0.38,
          -r * 0.38, r * 0.9,
          r * 0.38, r * 0.9,
          r * 0.9, r * 0.38,
        ])
          .fill(primary)
          .stroke({ width: 2, color: accent });
        // Cross plating
        g.rect(-r * 0.2, -r * 0.62, r * 0.4, r * 1.24).fill(0x064e3b);
        g.rect(-r * 0.62, -r * 0.2, r * 1.24, r * 0.4).fill(0x064e3b);
        g.rect(-r * 0.1, -r * 0.46, r * 0.2, r * 0.92).fill(accent);
        g.rect(-r * 0.46, -r * 0.1, r * 0.92, r * 0.2).fill(accent);
        break;
      }
      case 'flanker': {
        // Swept-wing aggressive delta triangle
        g.poly([
          r * 1.2, 0,
          -r * 0.2, -r * 1.05,
          -r * 0.95, -r * 0.75,
          -r * 0.55, 0,
          -r * 0.95, r * 0.75,
          -r * 0.2, r * 1.05,
        ])
          .fill(primary)
          .stroke({ width: 1.8, color: accent });
        // Twin rear thruster pods
        g.rect(-r * 0.95, -r * 0.48, r * 0.4, r * 0.22).fill(0x0f172a);
        g.rect(-r * 0.95, r * 0.26, r * 0.4, r * 0.22).fill(0x0f172a);
        break;
      }
    }
  }

  private drawMechTurret(g: Graphics, chassis: ChassisId, weapon: WeaponId): void {
    g.clear();
    const cfg = CHASSIS_CONFIG[chassis] ?? CHASSIS_CONFIG.tank;
    const weaponCfg = WEAPON_CONFIG[weapon] ?? WEAPON_CONFIG.autocannon;
    const r = cfg.radius;

    // Turret weapon barrel(s)
    switch (weapon) {
      case 'railgun': {
        // Long twin electromagnetic rails
        g.rect(2, -3.5, r * 1.55, 2.2).fill(0x94a3b8);
        g.rect(2, 1.3, r * 1.55, 2.2).fill(0x94a3b8);
        g.rect(4, -1.1, r * 1.4, 2.2).fill(weaponCfg.color);
        break;
      }
      case 'repair_beam': {
        // Nanite emitter prongs + glowing core
        g.rect(3, -5, r * 0.95, 2.5).fill(0x94a3b8);
        g.rect(3, 2.5, r * 0.95, 2.5).fill(0x94a3b8);
        g.circle(r * 0.7, 0, 3.8).fill(weaponCfg.color);
        break;
      }
      case 'plasma_shotgun': {
        // Wide twin heavy scatter barrels
        g.rect(2, -5.5, r * 1.0, 4).fill(0x475569).stroke({ width: 1, color: weaponCfg.color });
        g.rect(2, 1.5, r * 1.0, 4).fill(0x475569).stroke({ width: 1, color: weaponCfg.color });
        break;
      }
      case 'autocannon':
      default: {
        // Rotary dual barrel
        g.rect(3, -4, r * 1.15, 2.8).fill(0x64748b);
        g.rect(3, 1.2, r * 1.15, 2.8).fill(0x64748b);
        g.rect(r * 0.95, -4.5, 4, 9).fill(weaponCfg.color);
        break;
      }
    }

    // Central armored turret dome + visor
    g.circle(0, 0, r * 0.46)
      .fill(0x0f172a)
      .stroke({ width: 2, color: cfg.colorAccent });
    g.circle(r * 0.16, 0, r * 0.16).fill(weaponCfg.color);
  }

  private drawMechBars(g: Graphics, mech: MechEntity, radius: number): void {
    g.clear();
    if (!mech.alive) return;

    const barW = 40;
    const x0 = -barW / 2;
    const hpY = -radius - 11;
    const shieldY = -radius - 16;

    const hpRatio = mech.maxHp > 0 ? clamp(mech.hp / mech.maxHp, 0, 1) : 0;
    const shieldRatio = mech.maxShield > 0 ? clamp(mech.shield / mech.maxShield, 0, 1) : 0;

    // Shield bar (cyan)
    g.rect(x0, shieldY, barW, 3.5).fill({ color: 0x090d14, alpha: 0.85 });
    if (shieldRatio > 0) {
      g.rect(x0, shieldY, barW * shieldRatio, 3.5).fill(0x38bdf8);
    }

    // HP bar (green / amber / red)
    const hpColor = hpRatio > 0.6 ? 0x22c55e : hpRatio > 0.3 ? 0xf59e0b : 0xef4444;
    g.rect(x0, hpY, barW, 4.5).fill({ color: 0x090d14, alpha: 0.85 });
    if (hpRatio > 0) {
      g.rect(x0, hpY, barW * hpRatio, 4.5).fill(hpColor);
    }
  }

  private updateEnemies(state: MatchState, dt: number): void {
    const seen = new Set<string>();
    const posSmooth = 1 - Math.exp(-16 * dt);
    const angleSmooth = 1 - Math.exp(-18 * dt);

    state.enemies?.forEach((enemy, id) => {
      if (!enemy.alive) return;
      seen.add(id);

      let vis = this.enemyVisuals.get(id);
      if (!vis) {
        vis = this.createEnemyVisual(enemy);
        this.enemyVisuals.set(id, vis);
        this.enemyContainer.addChild(vis.container);
      }

      if (!vis.initialized || dist(vis.x, vis.y, enemy.x, enemy.y) > 220) {
        vis.x = enemy.x;
        vis.y = enemy.y;
        vis.aimAngle = enemy.aimAngle;
        vis.initialized = true;
      } else {
        vis.x = lerp(vis.x, enemy.x, posSmooth);
        vis.y = lerp(vis.y, enemy.y, posSmooth);
        vis.aimAngle = lerpAngle(vis.aimAngle, enemy.aimAngle, angleSmooth);
      }

      vis.container.position.set(vis.x, vis.y);
      vis.body.rotation = vis.aimAngle;

      // Hit flash
      const recentlyHit = state.elapsedTime - enemy.lastHitTime < 0.1;
      if (recentlyHit) {
        const cfg = ENEMY_CONFIG[enemy.archetype as EnemyArchetype] ?? ENEMY_CONFIG.swarm_drone;
        this.lightingLayer
          .circle(vis.x, vis.y, cfg.radius * 1.35)
          .fill({ color: 0xfef08a, alpha: 0.32 });
      }

      // Artillery telegraph laser/warning
      if (enemy.archetype === 'artillery_turret' && enemy.state === 'telegraph') {
        const pulse = 0.5 + 0.5 * Math.sin(this.localTime * 20);
        const len = 540;
        this.objectiveUnderlayLayer
          .moveTo(vis.x, vis.y)
          .lineTo(vis.x + Math.cos(vis.aimAngle) * len, vis.y + Math.sin(vis.aimAngle) * len)
          .stroke({ width: 2 + pulse * 2, color: 0xef4444, alpha: 0.4 + pulse * 0.4 });
      }

      // HP bar (show if damaged or heavy/artillery)
      vis.bars.clear();
      const cfg = ENEMY_CONFIG[enemy.archetype as EnemyArchetype] ?? ENEMY_CONFIG.swarm_drone;
      if (enemy.hp < enemy.maxHp || enemy.archetype !== 'swarm_drone') {
        const barW = cfg.radius * 2;
        const hpRatio = enemy.maxHp > 0 ? clamp(enemy.hp / enemy.maxHp, 0, 1) : 0;
        vis.bars.rect(-barW / 2, -cfg.radius - 10, barW, 4).fill({ color: 0x090d14, alpha: 0.85 });
        if (hpRatio > 0) {
          vis.bars.rect(-barW / 2, -cfg.radius - 10, barW * hpRatio, 4).fill(0xef4444);
        }
      }
    });

    for (const [id, vis] of this.enemyVisuals) {
      if (!seen.has(id)) {
        this.enemyContainer.removeChild(vis.container);
        vis.container.destroy({ children: true });
        this.enemyVisuals.delete(id);
      }
    }
  }

  private createEnemyVisual(enemy: EnemyEntity): EnemyVisual {
    const container = new Container();
    const shadow = new Graphics();
    const body = new Graphics();
    const bars = new Graphics();
    const archetype = enemy.archetype as EnemyArchetype;
    const cfg = ENEMY_CONFIG[archetype] ?? ENEMY_CONFIG.swarm_drone;
    const r = cfg.radius;

    shadow.circle(3, 5, r * 0.95).fill({ color: 0x020408, alpha: 0.5 });

    switch (archetype) {
      case 'heavy_walker': {
        // Bulky armored crimson octagonal walker with twin shoulder cannons
        body
          .rect(0, -r * 0.88, r * 1.15, 5)
          .fill(0x7f1d1d)
          .stroke({ width: 1, color: cfg.colorAccent })
          .rect(0, r * 0.88 - 5, r * 1.15, 5)
          .fill(0x7f1d1d)
          .stroke({ width: 1, color: cfg.colorAccent });
        body
          .poly([
            r * 0.95, -r * 0.35,
            r * 0.4, -r * 0.85,
            -r * 0.65, -r * 0.85,
            -r * 0.95, -r * 0.4,
            -r * 0.95, r * 0.4,
            -r * 0.65, r * 0.85,
            r * 0.4, r * 0.85,
            r * 0.95, r * 0.35,
          ])
          .fill(cfg.colorPrimary)
          .stroke({ width: 2, color: cfg.colorAccent });
        body.circle(0, 0, r * 0.42).fill(0x1f2937).stroke({ width: 1.5, color: 0xf97316 });
        body.circle(r * 0.18, 0, 3.5).fill(0xfef08a);
        break;
      }
      case 'artillery_turret': {
        // Anchored hexagonal bunker base + long siege cannon
        const hex: number[] = [];
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          hex.push(Math.cos(a) * r, Math.sin(a) * r);
        }
        body.poly(hex).fill(0x27272a).stroke({ width: 2, color: cfg.colorPrimary });
        body
          .rect(0, -5, r * 1.45, 10)
          .fill(0x7f1d1d)
          .stroke({ width: 1.5, color: cfg.colorAccent });
        body.circle(0, 0, r * 0.55).fill(cfg.colorPrimary).stroke({ width: 1.5, color: 0xfef08a });
        break;
      }
      case 'swarm_drone':
      default: {
        // Sharp twin-mandible dart
        body
          .poly([
            r * 1.25, 0,
            -r * 0.35, -r * 0.9,
            -r * 0.95, -r * 0.35,
            -r * 0.45, 0,
            -r * 0.95, r * 0.35,
            -r * 0.35, r * 0.9,
          ])
          .fill(cfg.colorPrimary)
          .stroke({ width: 1.5, color: cfg.colorAccent });
        body.circle(r * 0.25, 0, 3).fill(0xfef08a);
        break;
      }
    }

    container.addChild(shadow, body, bars);

    return {
      container,
      shadow,
      body,
      bars,
      archetype: enemy.archetype,
      x: enemy.x,
      y: enemy.y,
      aimAngle: enemy.aimAngle,
      initialized: false,
    };
  }

  private updateProjectiles(state: MatchState, dt: number): void {
    const g = this.projectileLayer;
    const seen = new Set<string>();

    state.projectiles?.forEach((proj: ProjectileEntity, id: string) => {
      seen.add(id);
      let st = this.projectileStates.get(id);
      if (!st) {
        st = { x: proj.x, y: proj.y, prevX: proj.x, prevY: proj.y, initialized: true };
        this.projectileStates.set(id, st);
      } else {
        st.prevX = st.x;
        st.prevY = st.y;
        // Extrapolate smoothly with velocity and softly correct toward authoritative server pos
        const predX = st.x + proj.vx * dt;
        const predY = st.y + proj.vy * dt;
        const blend = 1 - Math.exp(-22 * dt);
        st.x = lerp(predX, proj.x, blend);
        st.y = lerp(predY, proj.y, blend);
      }

      const isSquad = proj.ownerTeam === 'squad';
      const weaponCfg = WEAPON_CONFIG[proj.weaponId as WeaponId];
      const color = proj.isHealing
        ? 0x34d399
        : isSquad
          ? weaponCfg?.color ?? 0xfbbf24
          : 0xef4444;

      const tailScale = proj.isPiercing ? 0.048 : 0.028;
      const tailX = st.x - proj.vx * tailScale;
      const tailY = st.y - proj.vy * tailScale;

      // Glowing tracer tail
      this.trailLayer
        .moveTo(tailX, tailY)
        .lineTo(st.x, st.y)
        .stroke({
          width: Math.max(2, proj.radius * (proj.isPiercing ? 1.5 : 1.15)),
          color,
          alpha: 0.72,
        });

      // Core projectile head
      g.circle(st.x, st.y, proj.radius).fill(color);
      g.circle(st.x, st.y, proj.radius * 0.55).fill(0xffffff);

      // Additive glow halo
      this.lightingLayer
        .circle(st.x, st.y, proj.radius * 3.2)
        .fill({ color, alpha: 0.22 });
    });

    for (const id of this.projectileStates.keys()) {
      if (!seen.has(id)) {
        this.projectileStates.delete(id);
      }
    }
  }

  private updatePings(state: MatchState): void {
    const seen = new Set<string>();

    state.pings?.forEach((ping: PingMarker) => {
      if (ping.expiresAt > 0 && state.elapsedTime > ping.expiresAt) return;
      const id = ping.id || `${ping.type}-${ping.x}-${ping.y}`;
      seen.add(id);

      let vis = this.pingVisuals.get(id);
      if (!vis) {
        const container = new Container();
        const graphics = new Graphics();
        const label = new Text({
          text: ping.type.replace('_', ' '),
          style: {
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: 10,
            fontWeight: '700',
            fill: PING_COLORS[ping.type] ?? 0x38bdf8,
            letterSpacing: 1,
          },
        });
        label.anchor.set(0.5, 0.5);
        label.position.set(0, -34);
        container.addChild(graphics, label);
        this.pingContainer.addChild(container);
        vis = { container, graphics, label };
        this.pingVisuals.set(id, vis);
      }

      // If FOCUS_FIRE targets an alive enemy, track that enemy's position
      let px = ping.x;
      let py = ping.y;
      if (ping.targetEntityId) {
        const enemyVis = this.enemyVisuals.get(ping.targetEntityId);
        if (enemyVis) {
          px = enemyVis.x;
          py = enemyVis.y;
        }
      }

      vis.container.position.set(px, py);
      const color = PING_COLORS[ping.type] ?? 0x38bdf8;
      const remaining = ping.expiresAt > 0 ? Math.max(0, ping.expiresAt - state.elapsedTime) : 4;
      const fade = clamp(remaining / 1.2, 0.15, 1);
      const pulsePhase = (this.localTime * 1.4) % 1;

      const g = vis.graphics;
      g.clear();

      // Expanding sonar ring
      g.circle(0, 0, 12 + pulsePhase * 34).stroke({
        width: 2.5,
        color,
        alpha: (1 - pulsePhase) * 0.85 * fade,
      });

      // Inner rotating diamond reticle
      const r = 12;
      g.poly([0, -r, r, 0, 0, r, -r, 0]).stroke({ width: 2, color, alpha: 0.9 * fade });
      g.circle(0, 0, 3).fill({ color, alpha: fade });

      // Crosshair brackets
      const b = 18;
      g.moveTo(-b, -6)
        .lineTo(-b, -b)
        .lineTo(-6, -b)
        .moveTo(6, -b)
        .lineTo(b, -b)
        .lineTo(b, -6)
        .moveTo(b, 6)
        .lineTo(b, b)
        .lineTo(6, b)
        .moveTo(-6, b)
        .lineTo(-b, b)
        .lineTo(-b, 6)
        .stroke({ width: 1.5, color, alpha: 0.75 * fade });

      vis.label.alpha = fade;
    });

    for (const [id, vis] of this.pingVisuals) {
      if (!seen.has(id)) {
        this.pingContainer.removeChild(vis.container);
        vis.container.destroy({ children: true });
        this.pingVisuals.delete(id);
      }
    }
  }

  private updateParticlesAndShockwaves(dt: number): void {
    const g = this.vfxLayer;

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]!;
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      const damp = Math.exp(-p.drag * dt);
      p.vx *= damp;
      p.vy *= damp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      const alpha = clamp(p.life / p.maxLife, 0, 1);
      g.circle(p.x, p.y, p.size * (0.4 + 0.6 * alpha)).fill({
        color: p.color,
        alpha,
      });
    }

    // Update shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i]!;
      s.life -= dt;
      if (s.life <= 0) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      const t = 1 - s.life / s.maxLife;
      const eased = 1 - Math.pow(1 - t, 3);
      const radius = lerp(s.radius, s.maxRadius, eased);
      const alpha = clamp(1 - t, 0, 1) * 0.85;
      g.circle(s.x, s.y, radius).stroke({
        width: Math.max(1, s.lineWidth * (1 - t * 0.6)),
        color: s.color,
        alpha,
      });
    }
  }

  private updateCamera(state: MatchState, dt: number): void {
    if (!this.app) return;
    const viewW = this.app.screen.width;
    const viewH = this.app.screen.height;

    let targetX = this.currentMap.width / 2;
    let targetY = this.currentMap.height / 2;
    let found = false;

    state.mechs?.forEach((mech, id) => {
      if (mech.sessionId === this.localSessionId) {
        const vis = this.mechVisuals.get(id);
        targetX = vis ? vis.x : mech.x;
        targetY = vis ? vis.y : mech.y;
        found = true;
      }
    });

    if (!found) {
      state.mechs?.forEach((mech, id) => {
        if (!found && mech.alive) {
          const vis = this.mechVisuals.get(id);
          targetX = vis ? vis.x : mech.x;
          targetY = vis ? vis.y : mech.y;
          found = true;
        }
      });
    }

    // Subtle mouse look-ahead bias
    if (this.hasMousePos && found) {
      const offsetX = clamp((this.mouseScreenX - viewW / 2) * 0.14, -70, 70);
      const offsetY = clamp((this.mouseScreenY - viewH / 2) * 0.14, -55, 55);
      targetX += offsetX;
      targetY += offsetY;
    }

    if (!this.cameraInitialized && found) {
      this.cameraX = targetX;
      this.cameraY = targetY;
      this.cameraInitialized = true;
    } else {
      const camSmooth = 1 - Math.exp(-8 * dt);
      this.cameraX = lerp(this.cameraX, targetX, camSmooth);
      this.cameraY = lerp(this.cameraY, targetY, camSmooth);
    }

    // Damped screen shake
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeIntensity > 0.15) {
      shakeX = (Math.random() * 2 - 1) * this.shakeIntensity;
      shakeY = (Math.random() * 2 - 1) * this.shakeIntensity;
      this.shakeIntensity *= Math.exp(-10 * dt);
    } else {
      this.shakeIntensity = 0;
    }

    this.worldContainer.x = Math.round(viewW / 2 - this.cameraX + shakeX);
    this.worldContainer.y = Math.round(viewH / 2 - this.cameraY + shakeY);
  }

  private updateCursor(): void {
    const g = this.cursorLayer;
    g.clear();
    if (!this.hasMousePos) return;

    const x = this.mouseScreenX;
    const y = this.mouseScreenY;
    const r = 10;

    g.circle(x, y, r).stroke({ width: 1.5, color: 0x38bdf8, alpha: 0.75 });
    g.moveTo(x - r - 5, y)
      .lineTo(x - 4, y)
      .moveTo(x + 4, y)
      .lineTo(x + r + 5, y)
      .moveTo(x, y - r - 5)
      .lineTo(x, y - 4)
      .moveTo(x, y + 4)
      .lineTo(x, y + r + 5)
      .stroke({ width: 1.5, color: 0xe2e8f0, alpha: 0.85 });
    g.circle(x, y, 1.5).fill(0x38bdf8);
  }
}
