import React, { useEffect, useState } from 'react';
import type { Room } from '@colyseus/sdk';
import { ArrowLeft, Check, Copy, Play } from 'lucide-react';
import {
  CHASSIS_CONFIG,
  DEFAULT_SQUAD_LOADOUTS,
  MAP_LAYOUTS,
  MessageType,
  UTILITY_CONFIG,
  WEAPON_CONFIG,
  type ChassisId,
  type MatchState,
  type UtilityId,
  type WeaponId,
} from '@iron-vanguard/shared';
import { MechPreviewCanvas } from './components/MechPreviewCanvas.js';
import { hexNumberToCss } from './utils.js';

export interface LobbyScreenProps {
  room: Room<MatchState>;
  localSessionId: string;
  onLeaveLobby: () => void;
}

interface LobbySlotSnapshot {
  slotIndex: number;
  id: string;
  sessionId: string;
  callsign: string;
  isAi: boolean;
  isLeader: boolean;
  chassis: ChassisId;
  weapon: WeaponId;
  utility: UtilityId;
}

export const LobbyScreen: React.FC<LobbyScreenProps> = ({
  room,
  localSessionId,
  onLeaveLobby,
}) => {
  const [roomCode, setRoomCode] = useState(room.state?.roomCode || '------');
  const [mapId, setMapId] = useState(room.state?.mapId || 'iron_foundry');
  const [slots, setSlots] = useState<LobbySlotSnapshot[]>([]);
  const [copied, setCopied] = useState(false);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const syncState = (state: MatchState | undefined) => {
      if (!state) return;
      setRoomCode(state.roomCode || '------');
      setMapId(state.mapId || 'iron_foundry');

      const nextSlots: LobbySlotSnapshot[] = [];
      state.mechs?.forEach((mech) => {
        nextSlots.push({
          slotIndex: mech.slotIndex,
          id: mech.id,
          sessionId: mech.sessionId,
          callsign: mech.callsign,
          isAi: mech.isAi,
          isLeader: mech.isLeader,
          chassis: (mech.chassis as ChassisId) || 'tank',
          weapon: (mech.weapon as WeaponId) || 'autocannon',
          utility: (mech.utility as UtilityId) || 'aegis_shield',
        });
      });
      nextSlots.sort((a, b) => a.slotIndex - b.slotIndex);
      setSlots(nextSlots);
    };

    if (room.state) {
      syncState(room.state);
    }

    const onState = (state: MatchState) => {
      syncState(state);
    };

    room.onStateChange(onState);

    return () => {
      room.onStateChange.remove(onState);
    };
  }, [room]);

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleDeploy = () => {
    setStarting(true);
    room.send(MessageType.START_MATCH, { mapId });
  };

  const mapLayout = MAP_LAYOUTS[mapId] ?? MAP_LAYOUTS.iron_foundry!;
  const humanCount = slots.filter((s) => !s.isAi).length;

  return (
    <div className="cockpit-grid relative flex h-screen w-screen flex-col overflow-hidden text-slate-100">
      <div className="cockpit-scanlines pointer-events-none fixed inset-0 z-10" />

      <div className="relative z-20 mx-auto flex h-full w-full max-w-[1440px] flex-col justify-between px-6 py-5">
        {/* TOP BAR: ABORT + THEATER + PROMINENT COPYABLE ROOM CODE */}
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-400/18 pb-4">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onLeaveLobby}
              className="chamfer-sm flex items-center gap-2 border border-slate-400/25 bg-[#11161b] px-4 py-2 text-xs font-black uppercase tracking-[0.18em] text-slate-300 transition-colors hover:border-red-400 hover:text-red-300 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
              ABORT
            </button>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.26em] text-[#ff6b1a]">
                DROP-POD STAGING BAY
              </div>
              <div className="text-base font-black uppercase tracking-[0.16em] text-slate-50">
                {mapLayout.name}
              </div>
            </div>
          </div>

          {/* Prominent Copyable Room Code */}
          <button
            type="button"
            onClick={handleCopyCode}
            className="chamfer-sm group flex items-center gap-4 border border-[#ff6b1a]/70 bg-[#ff6b1a]/12 px-5 py-2.5 text-left transition-colors hover:bg-[#ff6b1a]/20 cursor-pointer"
            title="Click to copy room code"
          >
            <div>
              <div className="text-[9px] font-bold uppercase tracking-[0.26em] text-[#ff6b1a]">
                CO-OP ROOM CODE
              </div>
              <div className="tactical-num text-2xl font-black tracking-[0.32em] text-slate-50 leading-none mt-0.5">
                {roomCode}
              </div>
            </div>
            <div className="flex items-center gap-1.5 border-l border-slate-400/20 pl-3 text-[10px] font-black uppercase tracking-[0.18em] text-slate-200">
              {copied ? (
                <>
                  <Check className="h-4 w-4 text-[#34d399]" />
                  <span className="text-[#34d399]">COPIED</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 text-[#ff6b1a]" />
                  <span>COPY</span>
                </>
              )}
            </div>
          </button>
        </header>

        {/* CENTER: 4 TALL DROP-POD BAYS SIDE-BY-SIDE */}
        <main className="my-5 grid min-h-0 flex-1 grid-cols-2 gap-4 lg:grid-cols-4">
          {[0, 1, 2, 3].map((slotIdx) => {
            const slot = slots.find((s) => s.slotIndex === slotIdx);
            const fallbackPreset =
              DEFAULT_SQUAD_LOADOUTS[slotIdx] ?? DEFAULT_SQUAD_LOADOUTS[0]!;
            const isHuman = Boolean(slot && !slot.isAi);
            const isLocal = Boolean(
              slot && slot.sessionId === localSessionId && !slot.isAi
            );

            const chassisId = slot?.chassis ?? fallbackPreset.chassis;
            const weaponId = slot?.weapon ?? fallbackPreset.weapon;
            const utilityId = slot?.utility ?? fallbackPreset.utility;
            const chassis = CHASSIS_CONFIG[chassisId] ?? CHASSIS_CONFIG.tank;
            const weapon = WEAPON_CONFIG[weaponId] ?? WEAPON_CONFIG.autocannon;
            const utility =
              UTILITY_CONFIG[utilityId] ?? UTILITY_CONFIG.aegis_shield;

            return (
              <div
                key={slotIdx}
                className={`chamfer flex flex-col justify-between border p-5 transition-all ${
                  isLocal
                    ? 'border-[#22d3ee]/80 bg-[#101820]/95'
                    : isHuman
                      ? 'border-slate-400/35 bg-[#11161b]/92'
                      : 'border-slate-400/16 bg-[#0d1115]/85'
                }`}
              >
                {/* Pod Header + Status Light */}
                <div>
                  <div className="flex items-center justify-between border-b border-slate-400/15 pb-2.5">
                    <span className="tactical-num text-xs font-black tracking-[0.2em] text-slate-500">
                      POD 0{slotIdx + 1}
                    </span>
                    <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em]">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          isHuman
                            ? 'bg-[#22d3ee] shadow-[0_0_8px_#22d3ee]'
                            : 'bg-[#f59e0b]'
                        }`}
                      />
                      <span
                        className={
                          isHuman ? 'text-[#22d3ee]' : 'text-[#f59e0b]'
                        }
                      >
                        {isHuman ? 'HUMAN ONLINE' : 'AI WINGMAN'}
                      </span>
                    </span>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2">
                    <div className="truncate text-base font-black uppercase tracking-[0.12em] text-slate-50">
                      {slot ? slot.callsign : `AUTO-AI 0${slotIdx + 1}`}
                    </div>
                    {isLocal && (
                      <span className="text-[10px] font-black uppercase tracking-[0.18em] text-[#22d3ee]">
                        [YOU]
                      </span>
                    )}
                  </div>
                </div>

                {/* Live Mech Preview */}
                <div className="my-2 flex flex-1 items-center justify-center">
                  <MechPreviewCanvas
                    chassis={chassisId}
                    weapon={weaponId}
                    utility={utilityId}
                    size={164}
                    animated={isHuman || Boolean(slot)}
                  />
                </div>

                {/* Spec Readout */}
                <div className="space-y-1.5 border-t border-slate-400/15 pt-3 text-[11px] uppercase">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">CHASSIS</span>
                    <span
                      className="font-black"
                      style={{ color: hexNumberToCss(chassis.colorPrimary) }}
                    >
                      {chassis.name}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">WEAPON</span>
                    <span className="truncate pl-2 font-bold text-slate-200">
                      {weapon.name.split(' ').slice(1).join(' ') || weapon.name}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">UTILITY</span>
                    <span className="font-bold text-[#22d3ee]">
                      {utility.name.split(' ')[0]}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </main>

        {/* HEAVY BOTTOM TRIGGER BAR */}
        <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-400/18 pt-4">
          <div className="tactical-num flex items-center gap-4 text-xs font-bold uppercase tracking-[0.18em] text-slate-400">
            <span>
              PILOTS <strong className="text-[#22d3ee]">{humanCount}/4</strong>
            </span>
            <span className="text-slate-600">//</span>
            <span>
              AI BACKFILL{' '}
              <strong className="text-[#f59e0b]">
                {Math.max(0, 4 - humanCount)}
              </strong>
            </span>
          </div>

          <button
            type="button"
            onClick={handleDeploy}
            disabled={starting}
            className="chamfer flex min-w-72 items-center justify-center gap-3 bg-[#ff6b1a] px-8 py-4 text-sm font-black uppercase tracking-[0.22em] text-[#0a0d10] transition-all hover:bg-[#ff7d35] active:translate-y-[1px] disabled:opacity-50 cursor-pointer"
          >
            <Play className="h-5 w-5 fill-[#0a0d10]" />
            {starting ? 'IGNITING THRUSTERS...' : 'LAUNCH DROP PODS'}
          </button>
        </footer>
      </div>
    </div>
  );
};
