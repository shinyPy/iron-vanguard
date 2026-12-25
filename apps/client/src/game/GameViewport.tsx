import type { Room } from '@colyseus/sdk';
import {
  MessageType,
  TICK_INTERVAL_MS,
  normalize,
  type InputMessage,
  type MatchState,
  type PingType,
  type TacticalPingMessage,
} from '@iron-vanguard/shared';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AudioEngine } from './AudioEngine.js';
import { PixiRenderer } from './PixiRenderer.js';

export interface GameViewportProps {
  room: Room<MatchState>;
  localSessionId: string;
  muted?: boolean;
  onExitToMenu?: () => void;
}

interface PingWheelState {
  open: boolean;
  screenX: number;
  screenY: number;
  worldX: number;
  worldY: number;
  hovered: PingType | null;
}

interface QuadrantMeta {
  type: PingType;
  code: string;
  label: string;
  sublabel: string;
  accentHex: string;
  wedgeGradient: string;
  positionClass: string;
  activeClass: string;
  idleClass: string;
}

const CHAMFER_SM = 'polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px)';
const CHAMFER_OCT = 'polygon(10px 0, calc(100% - 10px) 0, 100% 10px, 100% calc(100% - 10px), calc(100% - 10px) 100%, 10px 100%, 0 calc(100% - 10px), 0 10px)';

const PING_QUADRANTS: readonly QuadrantMeta[] = [
  {
    type: 'HOLD',
    code: '01',
    label: 'HOLD',
    sublabel: 'LOCK SECTOR',
    accentHex: '#22d3ee',
    wedgeGradient: 'conic-gradient(from -45deg, rgba(34,211,238,0.28) 0deg 90deg, transparent 90deg 360deg)',
    positionClass: 'top-2 left-1/2 -translate-x-1/2',
    activeClass: 'bg-[#0a1920]/95 text-[#22d3ee] shadow-[0_0_24px_rgba(34,211,238,0.45)] scale-105',
    idleClass: 'bg-[#0a0d10]/90 text-slate-300 hover:text-[#22d3ee]',
  },
  {
    type: 'FLANK',
    code: '02',
    label: 'FLANK',
    sublabel: 'WIDE SWEEP',
    accentHex: '#ff6b1a',
    wedgeGradient: 'conic-gradient(from 45deg, rgba(255,107,26,0.3) 0deg 90deg, transparent 90deg 360deg)',
    positionClass: 'right-2 top-1/2 -translate-y-1/2',
    activeClass: 'bg-[#1f1208]/95 text-[#ff6b1a] shadow-[0_0_24px_rgba(255,107,26,0.45)] scale-105',
    idleClass: 'bg-[#0a0d10]/90 text-slate-300 hover:text-[#ff6b1a]',
  },
  {
    type: 'REGROUP',
    code: '03',
    label: 'REGROUP',
    sublabel: 'ON LEADER',
    accentHex: '#34d399',
    wedgeGradient: 'conic-gradient(from 135deg, rgba(52,211,153,0.28) 0deg 90deg, transparent 90deg 360deg)',
    positionClass: 'bottom-2 left-1/2 -translate-x-1/2',
    activeClass: 'bg-[#081c15]/95 text-[#34d399] shadow-[0_0_24px_rgba(52,211,153,0.45)] scale-105',
    idleClass: 'bg-[#0a0d10]/90 text-slate-300 hover:text-[#34d399]',
  },
  {
    type: 'FOCUS_FIRE',
    code: '04',
    label: 'FOCUS FIRE',
    sublabel: 'KILL TARGET',
    accentHex: '#ef4444',
    wedgeGradient: 'conic-gradient(from 225deg, rgba(239,68,68,0.3) 0deg 90deg, transparent 90deg 360deg)',
    positionClass: 'left-2 top-1/2 -translate-y-1/2',
    activeClass: 'bg-[#200a0a]/95 text-[#ef4444] shadow-[0_0_24px_rgba(239,68,68,0.45)] scale-105',
    idleClass: 'bg-[#0a0d10]/90 text-slate-300 hover:text-[#ef4444]',
  },
] as const;

function pickQuadrant(dx: number, dy: number): PingType | null {
  if (Math.hypot(dx, dy) < 22) return null;
  if (Math.abs(dy) >= Math.abs(dx)) {
    return dy < 0 ? 'HOLD' : 'REGROUP';
  }
  return dx > 0 ? 'FLANK' : 'FOCUS_FIRE';
}

export const GameViewport: React.FC<GameViewportProps> = ({
  room,
  localSessionId,
  muted = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<PixiRenderer | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);

  const [pingWheel, setPingWheel] = useState<PingWheelState>({
    open: false,
    screenX: 0,
    screenY: 0,
    worldX: 0,
    worldY: 0,
    hovered: null,
  });
  const pingWheelRef = useRef<PingWheelState>(pingWheel);
  pingWheelRef.current = pingWheel;

  // Mutable input state refs for zero-overhead 20Hz loop
  const keysRef = useRef<Set<string>>(new Set());
  const mouseClientRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const primaryFireRef = useRef(false);
  const pendingDashRef = useRef(false);
  const pendingAbilityRef = useRef(false);
  const seqRef = useRef(0);

  const sendCurrentInput = useCallback(
    (forceDash = false, forceAbility = false) => {
      const renderer = rendererRef.current;
      if (!renderer) return;

      const keys = keysRef.current;
      let dx = 0;
      let dy = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) dy -= 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) dy += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) dx -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) dx += 1;

      const move = normalize(dx, dy);

      const worldMouse = renderer.screenToWorld(
        mouseClientRef.current.x,
        mouseClientRef.current.y
      );
      const localPos = renderer.getLocalMechWorldPos();
      let aimAngle = 0;
      if (localPos) {
        const angle = Math.atan2(worldMouse.y - localPos.y, worldMouse.x - localPos.x);
        if (Number.isFinite(angle)) {
          aimAngle = angle;
        }
      }

      const dash = forceDash || pendingDashRef.current;
      const secondaryAbility = forceAbility || pendingAbilityRef.current;
      pendingDashRef.current = false;
      pendingAbilityRef.current = false;

      const payload: InputMessage = {
        seq: ++seqRef.current,
        moveX: move.x,
        moveY: move.y,
        aimAngle,
        primaryFire: primaryFireRef.current && !pingWheelRef.current.open,
        secondaryAbility,
        dash,
      };

      try {
        room.send(MessageType.INPUT, payload);
      } catch {
        // Ignore send errors while disconnecting
      }
    },
    [room]
  );

  const dispatchPing = useCallback(
    (type: PingType, worldX: number, worldY: number) => {
      const renderer = rendererRef.current;
      let px = worldX;
      let py = worldY;
      let targetEntityId: string | undefined;

      if (type === 'FOCUS_FIRE' && renderer) {
        const nearest = renderer.findNearestEnemy(worldX, worldY, 240);
        if (nearest) {
          targetEntityId = nearest.id;
          px = nearest.x;
          py = nearest.y;
        }
      }

      const payload: TacticalPingMessage = {
        type,
        x: Number.isFinite(px) ? px : 0,
        y: Number.isFinite(py) ? py : 0,
        ...(targetEntityId ? { targetEntityId } : {}),
      };

      try {
        room.send(MessageType.TACTICAL_PING, payload);
        audioRef.current?.play('ping', 0.9);
      } catch {
        // Ignore send errors while disconnecting
      }
    },
    [room]
  );

  const openPingWheelAt = useCallback((clientX: number, clientY: number) => {
    const container = containerRef.current;
    const renderer = rendererRef.current;
    if (!container || !renderer) return;

    const rect = container.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    const clampedX = Math.max(165, Math.min(rect.width - 165, localX));
    const clampedY = Math.max(165, Math.min(rect.height - 175, localY));
    const world = renderer.screenToWorld(clientX, clientY);

    primaryFireRef.current = false;
    setPingWheel({
      open: true,
      screenX: clampedX,
      screenY: clampedY,
      worldX: world.x,
      worldY: world.y,
      hovered: null,
    });
  }, []);

  const closePingWheel = useCallback(
    (commitHovered: boolean) => {
      const current = pingWheelRef.current;
      if (!current.open) return;
      if (commitHovered && current.hovered) {
        dispatchPing(current.hovered, current.worldX, current.worldY);
      }
      setPingWheel((prev) => ({ ...prev, open: false, hovered: null }));
    },
    [dispatchPing]
  );

  // Sync mute state
  useEffect(() => {
    audioRef.current?.setMuted(Boolean(muted));
  }, [muted]);

  // Mount PixiRenderer & AudioEngine
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const audio = new AudioEngine();
    audio.setMuted(Boolean(muted));
    audioRef.current = audio;

    const renderer = new PixiRenderer({
      container,
      room,
      localSessionId,
      audio,
    });
    rendererRef.current = renderer;
    void renderer.init();

    return () => {
      renderer.destroy();
      rendererRef.current = null;
      audio.dispose();
      audioRef.current = null;
    };
  }, [room, localSessionId]);

  // 20Hz input ticker & event listeners
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const intervalId = window.setInterval(() => {
      sendCurrentInput();
    }, TICK_INTERVAL_MS);

    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      audioRef.current?.unlock();

      if (e.key === 'Alt') {
        e.preventDefault();
        if (!e.repeat && !pingWheelRef.current.open) {
          openPingWheelAt(mouseClientRef.current.x, mouseClientRef.current.y);
        }
        return;
      }

      if (e.code === 'Escape' && pingWheelRef.current.open) {
        e.preventDefault();
        closePingWheel(false);
        return;
      }

      keysRef.current.add(e.code);

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        pendingDashRef.current = true;
        sendCurrentInput(true, false);
      } else if ((e.code === 'KeyQ' || e.code === 'KeyE') && !e.repeat) {
        e.preventDefault();
        pendingAbilityRef.current = true;
        sendCurrentInput(false, true);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt') {
        e.preventDefault();
        closePingWheel(true);
        return;
      }
      keysRef.current.delete(e.code);
    };

    const handlePointerMove = (e: PointerEvent) => {
      mouseClientRef.current = { x: e.clientX, y: e.clientY };
      const rect = container.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      rendererRef.current?.setMouseScreenPos(localX, localY);

      if (pingWheelRef.current.open) {
        const dx = localX - pingWheelRef.current.screenX;
        const dy = localY - pingWheelRef.current.screenY;
        const nextHover = pickQuadrant(dx, dy);
        if (nextHover !== pingWheelRef.current.hovered) {
          setPingWheel((prev) => ({ ...prev, hovered: nextHover }));
        }
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      audioRef.current?.unlock();
      mouseClientRef.current = { x: e.clientX, y: e.clientY };

      if (e.button === 1) {
        e.preventDefault();
        openPingWheelAt(e.clientX, e.clientY);
        return;
      }

      if (e.button === 0) {
        if (pingWheelRef.current.open) {
          return;
        }
        primaryFireRef.current = true;
        sendCurrentInput();
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (e.button === 1) {
        e.preventDefault();
        closePingWheel(true);
        return;
      }
      if (e.button === 0) {
        primaryFireRef.current = false;
      }
    };

    const handleAuxClick = (e: MouseEvent) => {
      if (e.button === 1) {
        e.preventDefault();
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const handleBlur = () => {
      keysRef.current.clear();
      primaryFireRef.current = false;
      closePingWheel(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('blur', handleBlur);
    container.addEventListener('pointermove', handlePointerMove);
    container.addEventListener('pointerdown', handlePointerDown);
    container.addEventListener('auxclick', handleAuxClick);
    container.addEventListener('contextmenu', handleContextMenu);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('blur', handleBlur);
      container.removeEventListener('pointermove', handlePointerMove);
      container.removeEventListener('pointerdown', handlePointerDown);
      container.removeEventListener('auxclick', handleAuxClick);
      container.removeEventListener('contextmenu', handleContextMenu);
    };
  }, [sendCurrentInput, openPingWheelAt, closePingWheel]);

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-[#0b0e14] select-none cursor-crosshair"
    >
      {/* Diegetic Heavy-Industrial Radial Tactical Reticle */}
      {pingWheel.open && (() => {
        const activeMeta = PING_QUADRANTS.find((q) => q.type === pingWheel.hovered) ?? null;
        const centerAccent = activeMeta?.accentHex ?? '#22d3ee';
        return (
          <div
            className="pointer-events-auto absolute z-30 font-mono tabular-nums"
            style={{
              left: `${pingWheel.screenX}px`,
              top: `${pingWheel.screenY}px`,
              transform: 'translate(-50%, -50%)',
            }}
          >
            <div className="relative h-72 w-72">
              {/* Outer matte gunmetal radar housing */}
              <div
                className="pointer-events-none absolute inset-0 rounded-full border bg-[#0a0d10]/85 backdrop-blur-[2px] shadow-[0_0_50px_rgba(0,0,0,0.9)]"
                style={{ borderColor: activeMeta ? `${centerAccent}88` : 'rgba(148,163,184,0.28)' }}
              />

              {/* Directional wedge illumination */}
              {activeMeta && (
                <div
                  className="pointer-events-none absolute inset-1 rounded-full transition-opacity duration-75"
                  style={{ background: activeMeta.wedgeGradient }}
                />
              )}

              {/* Inner precision reticle rings */}
              <div className="pointer-events-none absolute inset-4 rounded-full border border-dashed border-slate-600/45" />
              <div className="pointer-events-none absolute inset-12 rounded-full border border-slate-700/60" />

              {/* Diagonal quadrant sector dividers (45deg / 135deg) */}
              <div className="pointer-events-none absolute inset-3 flex items-center justify-center">
                <div className="h-px w-full rotate-45 bg-slate-500/30" />
              </div>
              <div className="pointer-events-none absolute inset-3 flex items-center justify-center">
                <div className="h-px w-full -rotate-45 bg-slate-500/30" />
              </div>

              {/* Cardinal reticle ticks */}
              <div className="pointer-events-none absolute top-0 left-1/2 h-2.5 w-0.5 -translate-x-1/2 bg-slate-400/70" />
              <div className="pointer-events-none absolute bottom-0 left-1/2 h-2.5 w-0.5 -translate-x-1/2 bg-slate-400/70" />
              <div className="pointer-events-none absolute left-0 top-1/2 h-0.5 w-2.5 -translate-y-1/2 bg-slate-400/70" />
              <div className="pointer-events-none absolute right-0 top-1/2 h-0.5 w-2.5 -translate-y-1/2 bg-slate-400/70" />

              {/* Sharp chamfered center telemetry readout */}
              <div
                className="pointer-events-none absolute left-1/2 top-1/2 h-[74px] w-[74px] -translate-x-1/2 -translate-y-1/2 p-[1px]"
                style={{
                  clipPath: CHAMFER_OCT,
                  backgroundColor: activeMeta ? centerAccent : 'rgba(148,163,184,0.45)',
                }}
              >
                <div
                  className="flex h-full w-full flex-col items-center justify-center bg-[#0a0d10] px-1 text-center"
                  style={{ clipPath: CHAMFER_OCT }}
                >
                  <span
                    className="text-[8px] font-bold tracking-[0.2em] uppercase"
                    style={{ color: centerAccent }}
                  >
                    {activeMeta ? `CMD ${activeMeta.code}` : 'SQUAD'}
                  </span>
                  <span className="mt-0.5 text-[10px] font-bold tracking-wider text-slate-100 leading-tight">
                    {activeMeta ? activeMeta.label : 'ORDER'}
                  </span>
                  <span className="mt-0.5 text-[7px] tracking-widest text-slate-500">
                    {Math.round(pingWheel.worldX)},{Math.round(pingWheel.worldY)}
                  </span>
                </div>
              </div>

              {/* 4 Chamfered Directional Order Plates */}
              {PING_QUADRANTS.map((q) => {
                const isHovered = pingWheel.hovered === q.type;
                return (
                  <button
                    key={q.type}
                    type="button"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      dispatchPing(q.type, pingWheel.worldX, pingWheel.worldY);
                      closePingWheel(false);
                    }}
                    className={`absolute ${q.positionClass} w-[104px] p-[1px] transition-transform duration-75`}
                    style={{
                      clipPath: CHAMFER_SM,
                      backgroundColor: isHovered ? q.accentHex : `${q.accentHex}55`,
                    }}
                  >
                    <div
                      className={`px-2 py-1.5 text-center transition-colors duration-75 ${
                        isHovered ? q.activeClass : q.idleClass
                      }`}
                      style={{ clipPath: CHAMFER_SM }}
                    >
                      <div className="flex items-center justify-center gap-1 text-[10px] font-bold tracking-[0.14em]">
                        <span
                          className="inline-block h-1.5 w-1.5"
                          style={{ backgroundColor: q.accentHex }}
                        />
                        <span>{q.label}</span>
                      </div>
                      <div className="mt-0.5 text-[8px] tracking-[0.12em] text-slate-400">
                        {q.sublabel}
                      </div>
                    </div>
                  </button>
                );
              })}

              {/* Compact bottom control cue */}
              <div
                className="pointer-events-none absolute -bottom-7 left-1/2 -translate-x-1/2 whitespace-nowrap bg-[#0a0d10]/90 px-2.5 py-0.5 text-[9px] tracking-[0.16em] text-slate-400 border border-slate-700/60"
                style={{ clipPath: CHAMFER_SM }}
              >
                <span className="text-[#ff6b1a] font-bold">RELEASE / CLICK</span> DISPATCH
                <span className="mx-1.5 text-slate-600">|</span>
                <span className="text-slate-300 font-bold">ESC</span> CANCEL
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
