import React, { useEffect, useRef, useState } from 'react';
import type { Room } from '@colyseus/sdk';
import { LogOut, Volume2, VolumeX } from 'lucide-react';
import {
  CHASSIS_CONFIG,
  UTILITY_CONFIG,
  getMapLayout,
  type ChassisId,
  type MatchState,
  type UtilityId,
} from '@iron-vanguard/shared';
import { SegmentedGauge } from './components/SegmentedGauge.js';
import { cn, hexNumberToCss } from './utils.js';

export interface HudOverlayProps {
  room: Room<MatchState>;
  localSessionId: string;
  muted: boolean;
  onToggleMute: () => void;
  onExitToMenu: () => void;
}

interface MechHudData {
  id: string;
  slotIndex: number;
  sessionId: string;
  callsign: string;
  isAi: boolean;
  chassis: ChassisId;
  utility: UtilityId;
  x: number;
  y: number;
  aimAngle: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  alive: boolean;
  respawnTimer: number;
  dashCooldown: number;
  dashMaxCooldown: number;
  abilityCooldown: number;
  abilityMaxCooldown: number;
  aiState: string;
  kills: number;
  damageDealt: number;
  healingDone: number;
}

interface ObjectiveHudData {
  id: string;
  type: string;
  label: string;
  x: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  status: string;
}

interface EnemyMinimapData {
  x: number;
  y: number;
  archetype: string;
}

interface PingMinimapData {
  x: number;
  y: number;
  type: string;
  expiresAt: number;
}

interface HudSnapshot {
  roomCode: string;
  mapId: string;
  phase: string;
  elapsedTime: number;
  waveNumber: number;
  relaysDestroyed: number;
  relaysTotal: number;
  extractionProgress: number;
  extractionDuration: number;
  mechs: MechHudData[];
  objectives: ObjectiveHudData[];
  enemies: EnemyMinimapData[];
  pings: PingMinimapData[];
}

function captureSnapshot(state: MatchState | undefined): HudSnapshot | null {
  if (!state) return null;

  const mechs: MechHudData[] = [];
  state.mechs?.forEach((m) => {
    mechs.push({
      id: m.id,
      slotIndex: m.slotIndex,
      sessionId: m.sessionId,
      callsign: m.callsign,
      isAi: m.isAi,
      chassis: (m.chassis as ChassisId) || 'tank',
      utility: (m.utility as UtilityId) || 'aegis_shield',
      x: m.x,
      y: m.y,
      aimAngle: m.aimAngle,
      hp: m.hp,
      maxHp: m.maxHp,
      shield: m.shield,
      maxShield: m.maxShield,
      alive: m.alive,
      respawnTimer: m.respawnTimer,
      dashCooldown: m.dashCooldown,
      dashMaxCooldown: m.dashMaxCooldown,
      abilityCooldown: m.abilityCooldown,
      abilityMaxCooldown: m.abilityMaxCooldown,
      aiState: m.aiState,
      kills: m.kills,
      damageDealt: m.damageDealt,
      healingDone: m.healingDone,
    });
  });
  mechs.sort((a, b) => a.slotIndex - b.slotIndex);

  const objectives: ObjectiveHudData[] = [];
  state.objectives?.forEach((obj) => {
    objectives.push({
      id: obj.id,
      type: obj.type,
      label: obj.label,
      x: obj.x,
      y: obj.y,
      radius: obj.radius,
      hp: obj.hp,
      maxHp: obj.maxHp,
      status: obj.status,
    });
  });

  const enemies: EnemyMinimapData[] = [];
  state.enemies?.forEach((e) => {
    if (e.alive) {
      enemies.push({ x: e.x, y: e.y, archetype: e.archetype });
    }
  });

  const elapsedTime = Number.isFinite(state.elapsedTime) ? state.elapsedTime : 0;
  const pings: PingMinimapData[] = [];
  state.pings?.forEach((p) => {
    if (p.expiresAt >= elapsedTime) {
      pings.push({
        x: p.x,
        y: p.y,
        type: p.type,
        expiresAt: p.expiresAt,
      });
    }
  });

  return {
    roomCode: state.roomCode || '------',
    mapId: state.mapId || 'iron_foundry',
    phase: state.phase || 'active',
    elapsedTime,
    waveNumber: state.waveNumber ?? 0,
    relaysDestroyed: state.relaysDestroyed ?? 0,
    relaysTotal: state.relaysTotal ?? 3,
    extractionProgress: state.extractionProgress ?? 0,
    extractionDuration: state.extractionDuration ?? 30,
    mechs,
    objectives,
    enemies,
    pings,
  };
}

function getOrderBadge(aiState: string): { label: string; colorClass: string } {
  switch (aiState) {
    case 'HOLD':
      return { label: 'HOLD', colorClass: 'text-[#22d3ee] border-[#22d3ee]/45' };
    case 'FLANK':
      return { label: 'FLANK', colorClass: 'text-[#ff6b1a] border-[#ff6b1a]/45' };
    case 'FOCUS_FIRE':
      return { label: 'FOCUS', colorClass: 'text-[#ef4444] border-[#ef4444]/45' };
    case 'REVIVE_SUPPORT':
      return { label: 'HEAL', colorClass: 'text-[#34d399] border-[#34d399]/45' };
    default:
      return { label: 'FOLLOW', colorClass: 'text-slate-300 border-slate-500/40' };
  }
}

function formatTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const HudOverlay: React.FC<HudOverlayProps> = ({
  room,
  localSessionId,
  muted,
  onToggleMute,
  onExitToMenu,
}) => {
  const [hud, setHud] = useState<HudSnapshot | null>(() =>
    room.state ? captureSnapshot(room.state) : null
  );
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let lastUpdate = 0;
    const sync = (state: MatchState, force = false) => {
      const now = performance.now();
      if (!force && now - lastUpdate < 60) {
        return;
      }
      lastUpdate = now;
      setHud(captureSnapshot(state));
    };

    if (room.state) {
      sync(room.state, true);
    }

    const onState = (state: MatchState) => {
      sync(state, state.phase === 'victory' || state.phase === 'defeat');
    };

    room.onStateChange(onState);

    return () => {
      room.onStateChange.remove(onState);
    };
  }, [room]);

  // Draw crisp chamfered tactical radar minimap with subtle sweep line
  useEffect(() => {
    const canvas = minimapCanvasRef.current;
    if (!canvas || !hud) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const map = getMapLayout(hud.mapId);
    const w = canvas.width;
    const h = canvas.height;
    const sx = w / map.width;
    const sy = h / map.height;

    ctx.clearRect(0, 0, w, h);

    // Matte radar floor
    ctx.fillStyle = '#080b0e';
    ctx.fillRect(0, 0, w, h);

    // Subtle drafting grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
    ctx.lineWidth = 1;
    for (let gx = 0; gx <= map.width; gx += 300) {
      ctx.beginPath();
      ctx.moveTo(gx * sx, 0);
      ctx.lineTo(gx * sx, h);
      ctx.stroke();
    }
    for (let gy = 0; gy <= map.height; gy += 300) {
      ctx.beginPath();
      ctx.moveTo(0, gy * sy);
      ctx.lineTo(w, gy * sy);
      ctx.stroke();
    }

    // Subtle radar sweep beam
    const sweepAngle = (hud.elapsedTime * 1.1) % (Math.PI * 2);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(sweepAngle);
    const sweepGrad = ctx.createLinearGradient(0, 0, w * 0.55, 0);
    sweepGrad.addColorStop(0, 'rgba(34, 211, 238, 0.16)');
    sweepGrad.addColorStop(1, 'rgba(34, 211, 238, 0.0)');
    ctx.strokeStyle = sweepGrad;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(w * 0.55, 0);
    ctx.stroke();
    ctx.restore();

    // Obstacles
    ctx.fillStyle = '#1e2630';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    for (const obs of map.obstacles) {
      ctx.fillRect(obs.x * sx, obs.y * sy, obs.width * sx, obs.height * sy);
      ctx.strokeRect(obs.x * sx, obs.y * sy, obs.width * sx, obs.height * sy);
    }

    // Extraction Zone
    const ez = map.extractionZone;
    ctx.beginPath();
    ctx.arc(ez.x * sx, ez.y * sy, Math.max(6, ez.radius * sx), 0, Math.PI * 2);
    ctx.fillStyle =
      hud.phase === 'extracting'
        ? 'rgba(52, 211, 153, 0.24)'
        : 'rgba(34, 211, 238, 0.09)';
    ctx.fill();
    ctx.strokeStyle = hud.phase === 'extracting' ? '#34d399' : '#22d3ee';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Relay Towers
    for (const obj of hud.objectives) {
      if (obj.type !== 'relay_tower') continue;
      const ox = obj.x * sx;
      const oy = obj.y * sy;
      const destroyed = obj.status === 'completed';

      ctx.fillStyle = destroyed ? '#334155' : '#ff6b1a';
      ctx.fillRect(ox - 3.5, oy - 3.5, 7, 7);
      if (!destroyed) {
        ctx.strokeStyle = '#fde68a';
        ctx.lineWidth = 1;
        ctx.strokeRect(ox - 3.5, oy - 3.5, 7, 7);
      }
    }

    // Hostiles
    for (const enemy of hud.enemies) {
      ctx.beginPath();
      const radius = enemy.archetype === 'heavy_walker' ? 2.8 : 2;
      ctx.arc(enemy.x * sx, enemy.y * sy, radius, 0, Math.PI * 2);
      ctx.fillStyle = '#ef4444';
      ctx.fill();
    }

    // Active Tactical Pings
    for (const ping of hud.pings) {
      const px = ping.x * sx;
      const py = ping.y * sy;
      ctx.beginPath();
      ctx.arc(px, py, 6.5, 0, Math.PI * 2);
      ctx.strokeStyle =
        ping.type === 'FOCUS_FIRE'
          ? '#ef4444'
          : ping.type === 'FLANK'
            ? '#ff6b1a'
            : ping.type === 'REGROUP'
              ? '#34d399'
              : '#22d3ee';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Squad Mechs
    for (const mech of hud.mechs) {
      if (!mech.alive) continue;
      const mx = mech.x * sx;
      const my = mech.y * sy;
      const isLocal = mech.sessionId === localSessionId && !mech.isAi;
      const cfg = CHASSIS_CONFIG[mech.chassis] ?? CHASSIS_CONFIG.tank;

      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(mx + Math.cos(mech.aimAngle) * 7, my + Math.sin(mech.aimAngle) * 7);
      ctx.strokeStyle = isLocal ? '#fde047' : '#e2e8f0';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(mx, my, isLocal ? 3.8 : 3, 0, Math.PI * 2);
      ctx.fillStyle = isLocal ? '#facc15' : hexNumberToCss(cfg.colorPrimary);
      ctx.fill();
    }
  }, [hud, localSessionId]);

  if (!hud) {
    return null;
  }

  const localMech =
    hud.mechs.find((m) => m.sessionId === localSessionId && !m.isAi) ??
    hud.mechs[0];
  const localUtilityCfg = localMech
    ? UTILITY_CONFIG[localMech.utility] ?? UTILITY_CONFIG.aegis_shield
    : UTILITY_CONFIG.aegis_shield;

  const isGameOver = hud.phase === 'victory' || hud.phase === 'defeat';
  const totalSquadKills = hud.mechs.reduce((acc, m) => acc + m.kills, 0);
  const extractionPct =
    hud.extractionDuration > 0
      ? Math.min(100, (hud.extractionProgress / hud.extractionDuration) * 100)
      : 0;

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-3.5 select-none">
      {/* TOP BAR: Center Sleek Objective Strip + Right Chamfered Radar */}
      <div className="relative flex items-start justify-between">
        {/* Left empty balancer */}
        <div className="hidden w-44 md:block" />

        {/* TOP-CENTER: Sleek Single-Line Objective Strip */}
        <div className="chamfer-sm flex items-center gap-4 border border-slate-400/20 bg-[#0a0d10]/82 px-4 py-2 backdrop-blur-sm">
          {hud.phase === 'extracting' ? (
            <div className="flex items-center gap-3">
              <span className="text-[11px] font-black uppercase tracking-[0.2em] text-[#34d399]">
                EXTRACTION
              </span>
              <div className="h-2 w-28 bg-slate-800">
                <div
                  className="h-full bg-[#34d399] transition-all duration-150"
                  style={{ width: `${extractionPct}%` }}
                />
              </div>
              <span className="tactical-num text-[11px] font-black text-slate-100">
                {Math.min(hud.extractionDuration, hud.extractionProgress).toFixed(0)}/
                {hud.extractionDuration}S
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2.5">
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">
                RELAYS
              </span>
              <div className="flex items-center gap-1.5">
                {Array.from({ length: hud.relaysTotal }).map((_, idx) => {
                  const destroyed = idx < hud.relaysDestroyed;
                  return (
                    <span
                      key={idx}
                      className={cn(
                        'inline-block h-3 w-3 border transition-colors',
                        destroyed
                          ? 'border-[#34d399] bg-[#34d399]'
                          : 'border-[#ff6b1a] bg-[#ff6b1a]/20'
                      )}
                    />
                  );
                })}
              </div>
              <span className="tactical-num text-[11px] font-black text-[#ff6b1a]">
                {hud.relaysDestroyed}/{hud.relaysTotal}
              </span>
            </div>
          )}

          <span className="h-3.5 w-px bg-slate-400/20" />

          <span className="tactical-num text-[11px] font-bold uppercase tracking-[0.16em] text-slate-300">
            WAVE <strong className="text-slate-50">{hud.waveNumber}</strong>
          </span>

          <span className="h-3.5 w-px bg-slate-400/20" />

          <span className="tactical-num text-[11px] font-bold uppercase tracking-[0.16em] text-slate-400">
            {hud.roomCode}
          </span>

          <span className="h-3.5 w-px bg-slate-400/20" />

          <div className="pointer-events-auto flex items-center gap-1">
            <button
              type="button"
              onClick={onToggleMute}
              title={muted ? 'Unmute Audio' : 'Mute Audio'}
              className="p-1 text-slate-400 transition-colors hover:text-slate-100 cursor-pointer"
            >
              {muted ? (
                <VolumeX className="h-3.5 w-3.5 text-[#ef4444]" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={onExitToMenu}
              title="Abort to Command"
              className="p-1 text-slate-400 transition-colors hover:text-[#ef4444] cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* TOP-RIGHT: Crisp Chamfered Tactical Radar Minimap */}
        <div className="chamfer-sm border border-slate-400/22 bg-[#0a0d10]/85 p-1.5 backdrop-blur-sm">
          <canvas
            ref={minimapCanvasRef}
            width={184}
            height={138}
            className="block"
          />
          <div className="tactical-num mt-1 flex items-center justify-between px-1 text-[9px] font-bold uppercase tracking-[0.18em] text-slate-400">
            <span>RADAR</span>
            <span className="text-[#ef4444]">{hud.enemies.length} HOSTILES</span>
          </div>
        </div>
      </div>

      {/* BOTTOM BAR: Left Squad Telemetry Strips | Center Minimal Combat Dock */}
      <div className="flex items-end justify-between gap-4">
        {/* BOTTOM-LEFT: Tight 4-Mech Squad Telemetry Strips */}
        <div className="flex w-72 flex-col gap-1.5">
          {hud.mechs.map((mech) => {
            const isLocal = mech.sessionId === localSessionId && !mech.isAi;
            const hpPct = (mech.hp / Math.max(1, mech.maxHp)) * 100;
            const shieldPct = (mech.shield / Math.max(1, mech.maxShield)) * 100;
            const order = getOrderBadge(mech.aiState);

            return (
              <div
                key={mech.id}
                className={cn(
                  'border-l-2 bg-[#0a0d10]/80 px-2.5 py-1.5 backdrop-blur-sm',
                  isLocal ? 'border-l-[#ff6b1a]' : 'border-l-slate-500/60',
                  !mech.alive && 'opacity-55'
                )}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate text-slate-100">
                      {mech.callsign}
                    </span>
                    {!mech.alive && (
                      <span className="tactical-num text-[#ef4444]">
                        {Math.ceil(mech.respawnTimer)}S
                      </span>
                    )}
                  </div>

                  {mech.isAi ? (
                    <span
                      className={cn(
                        'shrink-0 border px-1 text-[9px] font-black tracking-[0.14em]',
                        order.colorClass
                      )}
                    >
                      {order.label}
                    </span>
                  ) : (
                    <span className="shrink-0 text-[9px] font-black tracking-[0.14em] text-[#22d3ee]">
                      {isLocal ? 'YOU' : 'PILOT'}
                    </span>
                  )}
                </div>

                {/* Split HP + Cyan Shield Bars */}
                <div className="mt-1 flex items-center gap-1">
                  <div className="h-1.5 flex-[2] bg-slate-800/90">
                    <div
                      className={cn(
                        'h-full transition-all duration-100',
                        hpPct > 55
                          ? 'bg-[#34d399]'
                          : hpPct > 25
                            ? 'bg-[#f59e0b]'
                            : 'bg-[#ef4444]'
                      )}
                      style={{ width: `${Math.max(0, Math.min(100, hpPct))}%` }}
                    />
                  </div>
                  <div className="h-1.5 flex-1 bg-slate-800/90">
                    <div
                      className="h-full bg-[#22d3ee] transition-all duration-100"
                      style={{
                        width: `${Math.max(0, Math.min(100, shieldPct))}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* BOTTOM-CENTER: Minimal Combat Dock */}
        <div className="flex flex-col items-center gap-1.5">
          {localMech && (
            <div className="chamfer-sm flex items-center gap-4 border border-slate-400/20 bg-[#0a0d10]/82 px-4 py-2 backdrop-blur-sm">
              {/* DASH */}
              <div className="w-28 space-y-1">
                <div className="tactical-num flex items-center justify-between text-[9px] font-black uppercase tracking-[0.16em]">
                  <span className="text-slate-300">[SPACE] DASH</span>
                  <span
                    className={
                      localMech.dashCooldown <= 0.05
                        ? 'text-[#34d399]'
                        : 'text-slate-500'
                    }
                  >
                    {localMech.dashCooldown <= 0.05
                      ? 'RDY'
                      : `${localMech.dashCooldown.toFixed(1)}S`}
                  </span>
                </div>
                <SegmentedGauge
                  value={
                    localMech.dashMaxCooldown - Math.max(0, localMech.dashCooldown)
                  }
                  max={localMech.dashMaxCooldown}
                  segments={10}
                  activeColorClass="bg-[#ff6b1a]"
                  heightClass="h-1.5"
                />
              </div>

              <span className="h-6 w-px bg-slate-400/18" />

              {/* UTILITY */}
              <div className="w-36 space-y-1">
                <div className="tactical-num flex items-center justify-between text-[9px] font-black uppercase tracking-[0.16em]">
                  <span className="truncate text-slate-300">
                    [Q/E] {localUtilityCfg.name.split(' ')[0]}
                  </span>
                  <span
                    className={
                      localMech.abilityCooldown <= 0.05
                        ? 'text-[#22d3ee]'
                        : 'text-slate-500'
                    }
                  >
                    {localMech.abilityCooldown <= 0.05
                      ? 'RDY'
                      : `${localMech.abilityCooldown.toFixed(1)}S`}
                  </span>
                </div>
                <SegmentedGauge
                  value={
                    localMech.abilityMaxCooldown -
                    Math.max(0, localMech.abilityCooldown)
                  }
                  max={localMech.abilityMaxCooldown}
                  segments={12}
                  activeColorClass="bg-[#22d3ee]"
                  heightClass="h-1.5"
                />
              </div>

              <span className="hidden h-6 w-px bg-slate-400/18 sm:block" />

              <div className="hidden text-[10px] font-black uppercase tracking-[0.18em] text-[#ff6b1a] sm:block">
                [ALT / MMB] ORDERS
              </div>
            </div>
          )}
        </div>

        {/* Right spacer to keep combat dock centered */}
        <div className="hidden w-72 md:block" />
      </div>

      {/* VICTORY / DEFEAT STENCIL AFTER-ACTION DEBRIEF */}
      {isGameOver && (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[#0a0d10]/85 p-6 backdrop-blur-sm">
          <div className="chamfer-lg w-full max-w-xl border border-slate-400/30 bg-[#11161b] p-7 shadow-2xl">
            <div className="border-b border-slate-400/18 pb-4">
              <div className="text-[10px] font-bold uppercase tracking-[0.28em] text-slate-400">
                AFTER-ACTION TELEMETRY // ROOM {hud.roomCode}
              </div>
              <h2
                className={cn(
                  'mt-1 text-3xl font-black uppercase tracking-[0.18em]',
                  hud.phase === 'victory' ? 'text-[#34d399]' : 'text-[#ef4444]'
                )}
              >
                {hud.phase === 'victory'
                  ? 'MISSION ACCOMPLISHED'
                  : 'SQUAD ELIMINATED'}
              </h2>
            </div>

            {/* Key Metrics Strip */}
            <div className="tactical-num my-4 grid grid-cols-4 gap-2 border-b border-slate-400/18 pb-4 text-center">
              <div>
                <div className="text-[9px] uppercase tracking-[0.2em] text-slate-500">
                  TIME
                </div>
                <div className="mt-0.5 text-lg font-black text-slate-100">
                  {formatTime(hud.elapsedTime)}
                </div>
              </div>
              <div>
                <div className="text-[9px] uppercase tracking-[0.2em] text-slate-500">
                  RELAYS
                </div>
                <div className="mt-0.5 text-lg font-black text-[#ff6b1a]">
                  {hud.relaysDestroyed}/{hud.relaysTotal}
                </div>
              </div>
              <div>
                <div className="text-[9px] uppercase tracking-[0.2em] text-slate-500">
                  WAVE
                </div>
                <div className="mt-0.5 text-lg font-black text-[#22d3ee]">
                  {hud.waveNumber}
                </div>
              </div>
              <div>
                <div className="text-[9px] uppercase tracking-[0.2em] text-slate-500">
                  KILLS
                </div>
                <div className="mt-0.5 text-lg font-black text-[#34d399]">
                  {totalSquadKills}
                </div>
              </div>
            </div>

            {/* Squad Performance Rows */}
            <div className="space-y-1.5">
              {hud.mechs.map((m) => (
                <div
                  key={m.id}
                  className="tactical-num flex items-center justify-between border border-slate-400/14 bg-[#0b0f13] px-3.5 py-2 text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="font-black uppercase text-slate-100">
                      {m.callsign}
                    </span>
                    <span
                      className={cn(
                        'text-[9px] font-bold uppercase tracking-[0.18em]',
                        m.isAi ? 'text-[#f59e0b]' : 'text-[#22d3ee]'
                      )}
                    >
                      {m.isAi ? 'AI' : 'PILOT'}
                    </span>
                  </div>
                  <div className="flex items-center gap-4 text-[11px] font-bold text-slate-300">
                    <span>
                      <strong className="text-[#ff6b1a]">{m.kills}</strong> KILLS
                    </span>
                    <span>
                      <strong className="text-slate-100">
                        {Math.round(m.damageDealt)}
                      </strong>{' '}
                      DMG
                    </span>
                    {m.healingDone > 0 && (
                      <span>
                        <strong className="text-[#34d399]">
                          {Math.round(m.healingDone)}
                        </strong>{' '}
                        HEAL
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={onExitToMenu}
                className="chamfer-sm bg-[#ff6b1a] px-6 py-3 text-xs font-black uppercase tracking-[0.22em] text-[#0a0d10] transition-colors hover:bg-[#ff7d35] cursor-pointer"
              >
                RETURN TO COMMAND
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
