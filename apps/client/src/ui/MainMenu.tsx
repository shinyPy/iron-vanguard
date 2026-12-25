import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Crosshair,
  Play,
  Users,
  Wrench,
} from 'lucide-react';
import {
  CHASSIS_CONFIG,
  DEFAULT_MAP_ID,
  MAP_LAYOUTS,
  UTILITY_CONFIG,
  WEAPON_CONFIG,
  type PilotProfile,
} from '@iron-vanguard/shared';
import { MechPreviewCanvas } from './components/MechPreviewCanvas.js';
import { hexNumberToCss } from './utils.js';

export interface MainMenuProps {
  profile: PilotProfile;
  profileSource: 'server' | 'local';
  busyAction: 'solo' | 'create' | 'join' | null;
  errorMessage: string | null;
  onQuickSoloDeploy: () => void;
  onCreateCoopLobby: () => void;
  onJoinCoopLobby: (roomCode: string) => void;
  onOpenGarage: (slotIndex?: 0 | 1 | 2 | 3) => void;
  onUpdateCallsign: (callsign: string) => void;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  profile,
  profileSource,
  busyAction,
  errorMessage,
  onQuickSoloDeploy,
  onCreateCoopLobby,
  onJoinCoopLobby,
  onOpenGarage,
  onUpdateCallsign,
}) => {
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [callsignDraft, setCallsignDraft] = useState(profile.callsign);

  useEffect(() => {
    setCallsignDraft(profile.callsign);
  }, [profile.callsign]);

  const mapInfo = MAP_LAYOUTS[DEFAULT_MAP_ID]!;

  const commitCallsign = () => {
    const cleaned = callsignDraft.trim().toUpperCase().slice(0, 24);
    if (cleaned && cleaned !== profile.callsign) {
      onUpdateCallsign(cleaned);
    } else {
      setCallsignDraft(profile.callsign);
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomCodeInput.trim().toUpperCase();
    if (cleaned.length > 0) {
      onJoinCoopLobby(cleaned);
    }
  };

  const squadSlots = [
    {
      slotIndex: 0 as const,
      code: '01',
      role: 'PILOT',
      callsign: profile.callsign,
      isAi: false,
      chassis: profile.playerLoadout.chassis,
      weapon: profile.playerLoadout.weapon,
      utility: profile.playerLoadout.utility,
    },
    ...profile.wingmenLoadouts.map((w, idx) => ({
      slotIndex: (idx + 1) as 1 | 2 | 3,
      code: `0${idx + 2}`,
      role: 'AI WINGMAN',
      callsign: w.callsign,
      isAi: true,
      chassis: w.chassis,
      weapon: w.weapon,
      utility: w.utility,
    })),
  ];

  return (
    <div className="cockpit-grid relative flex h-screen w-screen overflow-hidden text-slate-100">
      <div className="cockpit-scanlines pointer-events-none fixed inset-0 z-10" />

      {/* Asymmetric Command Deck: Left 40% Command Column | Right 60% Live 2x2 Squad Bay */}
      <div className="relative z-20 mx-auto grid h-full w-full max-w-[1440px] grid-cols-1 lg:grid-cols-12">
        {/* LEFT COMMAND COLUMN (~40% -> 5 cols) */}
        <aside className="flex flex-col justify-between border-b border-slate-400/15 bg-[#0c1014]/92 px-7 py-6 lg:col-span-5 lg:border-b-0 lg:border-r">
          {/* Top: Stenciled Wordmark + Inline Callsign */}
          <div>
            <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.28em] text-[#ff6b1a]">
              <span className="inline-block h-2 w-2 bg-[#ff6b1a]" />
              VANGUARD COMMAND DECK // 04-MECH OPS
            </div>

            <h1 className="mt-2 text-4xl font-black uppercase tracking-[0.14em] text-slate-50 leading-none">
              IRON VANGUARD
            </h1>
            <div className="mt-2 h-[2px] w-24 bg-[#ff6b1a]" />

            {/* Inline Editable Pilot Callsign Strip */}
            <div className="mt-5 flex items-center justify-between border-y border-slate-400/18 bg-[#11161b]/90 px-3 py-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.22em] text-slate-400">
                CALLSIGN
              </span>
              <input
                type="text"
                value={callsignDraft}
                onChange={(e) =>
                  setCallsignDraft(e.target.value.toUpperCase().slice(0, 24))
                }
                onBlur={commitCallsign}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                aria-label="Pilot Callsign"
                className="w-48 bg-transparent text-right text-sm font-black uppercase tracking-[0.18em] text-[#22d3ee] focus:outline-none focus:text-white"
              />
            </div>

            {errorMessage && (
              <div className="mt-3 flex items-center gap-2 border border-red-500/50 bg-red-950/50 px-3 py-2 text-[11px] text-red-200">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
                <span className="truncate">{errorMessage}</span>
              </div>
            )}
          </div>

          {/* Center: Primary Launch Triggers */}
          <div className="my-5 flex flex-col gap-3.5">
            {/* Giant Chamfered DEPLOY SOLO Trigger */}
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={onQuickSoloDeploy}
              className="chamfer group relative flex w-full items-center justify-between bg-[#ff6b1a] px-6 py-5 text-left text-[#0a0d10] transition-all hover:bg-[#ff7d35] active:translate-y-[1px] disabled:opacity-50 cursor-pointer"
            >
              <div>
                <div className="text-[10px] font-black uppercase tracking-[0.26em] text-[#0a0d10]/75">
                  1 PILOT + 3 AI WINGMEN // INSTANT DROP
                </div>
                <div className="mt-0.5 text-xl font-black uppercase tracking-[0.16em]">
                  {busyAction === 'solo' ? 'LAUNCHING PODS...' : 'DEPLOY SOLO'}
                </div>
              </div>
              <Play className="h-7 w-7 fill-[#0a0d10] transition-transform group-hover:translate-x-1" />
            </button>

            {/* Compact CO-OP SQUAD Bar */}
            <div className="border border-slate-400/18 bg-[#11161b]/90 p-3">
              <div className="mb-2.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.22em] text-slate-400">
                <span className="flex items-center gap-1.5 text-[#22d3ee]">
                  <Users className="h-3.5 w-3.5" />
                  CO-OP SQUAD UPLINK
                </span>
                <span>UP TO 4 PILOTS</span>
              </div>

              <div className="flex items-stretch gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={onCreateCoopLobby}
                  className="chamfer-sm shrink-0 bg-[#22d3ee] px-4 py-2.5 text-[11px] font-black uppercase tracking-[0.16em] text-[#0a0d10] transition-colors hover:bg-[#5ce1f6] disabled:opacity-50 cursor-pointer"
                >
                  {busyAction === 'create' ? 'HOSTING...' : 'HOST LOBBY'}
                </button>

                <form onSubmit={handleJoinSubmit} className="flex flex-1 gap-1.5">
                  <input
                    type="text"
                    value={roomCodeInput}
                    onChange={(e) =>
                      setRoomCodeInput(e.target.value.toUpperCase().slice(0, 8))
                    }
                    placeholder="CODE"
                    maxLength={8}
                    className="tactical-num min-w-0 flex-1 border border-slate-400/20 bg-[#0a0d10] px-2.5 text-center text-xs font-black uppercase tracking-[0.25em] text-slate-100 placeholder:text-slate-600 focus:border-[#ff6b1a] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={
                      busyAction !== null || roomCodeInput.trim().length === 0
                    }
                    className="chamfer-sm border border-slate-400/30 bg-[#1a222b] px-3.5 text-[11px] font-bold uppercase tracking-[0.16em] text-slate-100 transition-colors hover:border-[#ff6b1a] hover:text-[#ff6b1a] disabled:opacity-40 cursor-pointer"
                  >
                    {busyAction === 'join' ? '...' : 'JOIN'}
                  </button>
                </form>
              </div>
            </div>

            {/* MECH HANGAR Trigger */}
            <button
              type="button"
              onClick={() => onOpenGarage(0)}
              className="chamfer-sm flex w-full items-center justify-between border border-slate-400/25 bg-[#11161b]/95 px-5 py-3.5 text-left transition-all hover:border-[#ff6b1a]/80 hover:bg-[#171f27] cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <Wrench className="h-4 w-4 text-[#ff6b1a]" />
                <span className="text-xs font-black uppercase tracking-[0.2em] text-slate-100">
                  MECH HANGAR
                </span>
              </div>
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">
                REFIT 4 UNITS →
              </span>
            </button>
          </div>

          {/* Bottom: Compact 1-Line Service Record + Controls Cue */}
          <div className="space-y-2 border-t border-slate-400/18 pt-3">
            <div className="tactical-num flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.16em]">
              <div className="flex items-center gap-3 text-slate-300">
                <span>
                  OPS <strong className="text-slate-50">{profile.missionsPlayed}</strong>
                </span>
                <span className="text-slate-600">/</span>
                <span>
                  WINS <strong className="text-[#34d399]">{profile.missionsWon}</strong>
                </span>
                <span className="text-slate-600">/</span>
                <span>
                  KILLS <strong className="text-[#ff6b1a]">{profile.totalKills}</strong>
                </span>
              </div>
              <span className="flex items-center gap-1.5 text-[10px] text-slate-400">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    profileSource === 'server' ? 'bg-[#34d399]' : 'bg-[#f59e0b]'
                  }`}
                />
                {profileSource === 'server' ? 'SYNCED' : 'LOCAL'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 text-[10px] uppercase tracking-wider text-slate-500">
              <span>[WASD] MOVE</span>
              <span>[LMB] FIRE</span>
              <span>[SPACE] DASH</span>
              <span>[Q/E] UTIL</span>
              <span className="text-[#ff6b1a]/90">[MMB/ALT] ORDERS</span>
            </div>
          </div>
        </aside>

        {/* RIGHT SQUAD BAY (~60% -> 7 cols) */}
        <section className="flex flex-col justify-between px-7 py-6 lg:col-span-7 overflow-y-auto">
          <div className="flex items-center justify-between border-b border-slate-400/18 pb-3">
            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.22em] text-slate-200">
              <Crosshair className="h-4 w-4 text-[#ff6b1a]" />
              ACTIVE SQUAD BAY
            </div>
            <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#22d3ee]">
              {mapInfo.name}
            </div>
          </div>

          {/* 2x2 Live Squad Grid */}
          <div className="my-4 grid flex-1 grid-cols-1 gap-3.5 sm:grid-cols-2">
            {squadSlots.map((slot) => {
              const chassisCfg = CHASSIS_CONFIG[slot.chassis];
              const weaponCfg = WEAPON_CONFIG[slot.weapon];
              const utilityCfg = UTILITY_CONFIG[slot.utility];
              const accentHex = hexNumberToCss(chassisCfg.colorPrimary);

              return (
                <button
                  key={slot.code}
                  type="button"
                  onClick={() => onOpenGarage(slot.slotIndex)}
                  className="chamfer group relative flex flex-col justify-between border border-slate-400/18 bg-[#11161b]/88 p-4 text-left transition-all hover:border-[#ff6b1a]/75 hover:bg-[#151c24] cursor-pointer"
                >
                  {/* Top Bar */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="tactical-num text-[10px] font-black text-slate-500">
                          {slot.code}
                        </span>
                        <span
                          className={`text-[10px] font-bold uppercase tracking-[0.18em] ${
                            slot.isAi ? 'text-[#f59e0b]' : 'text-[#22d3ee]'
                          }`}
                        >
                          {slot.role}
                        </span>
                      </div>
                      <div className="mt-0.5 text-sm font-black uppercase tracking-[0.12em] text-slate-50">
                        {slot.callsign}
                      </div>
                    </div>
                    <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 transition-colors group-hover:text-[#ff6b1a]">
                      REFIT
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </span>
                  </div>

                  {/* Center Live Procedural Mech Canvas */}
                  <div className="my-1 flex items-center justify-center">
                    <MechPreviewCanvas
                      chassis={slot.chassis}
                      weapon={slot.weapon}
                      utility={slot.utility}
                      size={132}
                      animated
                    />
                  </div>

                  {/* Bottom Spec Strip */}
                  <div className="border-t border-slate-400/15 pt-2.5">
                    <div className="flex items-center justify-between text-[11px] font-bold uppercase">
                      <span style={{ color: accentHex }}>{chassisCfg.name}</span>
                      <span className="tactical-num text-slate-400">
                        {chassisCfg.maxHp} HP / {chassisCfg.maxShield} SHD
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
                      <span className="truncate pr-2">{weaponCfg.name}</span>
                      <span className="shrink-0 text-[#22d3ee]/90">
                        {utilityCfg.name.split(' ')[0]}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.2em] text-slate-500">
            <span>CLICK ANY UNIT BAY TO CONFIGURE CHASSIS & ARMAMENT</span>
            <span>OBJ: 3 RELAYS → EXTRACTION</span>
          </div>
        </section>
      </div>
    </div>
  );
};
