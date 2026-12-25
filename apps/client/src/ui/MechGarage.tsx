import React, { useMemo, useState } from 'react';
import { ArrowLeft, Check, Play, Save } from 'lucide-react';
import {
  CHASSIS_CONFIG,
  CHASSIS_IDS,
  UTILITY_CONFIG,
  UTILITY_IDS,
  WEAPON_CONFIG,
  WEAPON_IDS,
  type ChassisId,
  type PilotProfile,
  type UtilityId,
  type WeaponId,
} from '@iron-vanguard/shared';
import { MechPreviewCanvas } from './components/MechPreviewCanvas.js';
import { SegmentedGauge } from './components/SegmentedGauge.js';
import { cn, hexNumberToCss } from './utils.js';

export type SlotTab = 0 | 1 | 2 | 3;

export interface MechGarageProps {
  profile: PilotProfile;
  initialSlot?: SlotTab;
  onSaveProfile: (updated: PilotProfile) => Promise<'server' | 'local'>;
  onDeploySolo: (updated: PilotProfile) => void;
  onBack: () => void;
}

const SLOT_LABELS: readonly string[] = [
  '01 PILOT',
  '02 WINGMAN',
  '03 WINGMAN',
  '04 WINGMAN',
];

const UTILITY_SHORT_EFFECT: Record<UtilityId, string> = {
  aegis_shield: '+75 SHIELD TO SQUAD (170M)',
  overclock: '1.5× FIRE RATE & DASH BURST',
  nano_pulse: '+60 HP RADIAL HEAL (220M)',
  emp_blast: '55 DMG SHOCKWAVE (180M)',
};

export const MechGarage: React.FC<MechGarageProps> = ({
  profile,
  initialSlot = 0,
  onSaveProfile,
  onDeploySolo,
  onBack,
}) => {
  const [draft, setDraft] = useState<PilotProfile>(() => ({
    ...profile,
    playerLoadout: { ...profile.playerLoadout },
    wingmenLoadouts: profile.wingmenLoadouts.map((w) => ({ ...w })),
  }));
  const [activeTab, setActiveTab] = useState<SlotTab>(initialSlot);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'server' | 'local'>('idle');

  const activeSlot = useMemo(() => {
    if (activeTab === 0) {
      return {
        callsign: draft.callsign,
        chassis: draft.playerLoadout.chassis,
        weapon: draft.playerLoadout.weapon,
        utility: draft.playerLoadout.utility,
        isAi: false,
      };
    }
    const wingman = draft.wingmenLoadouts[activeTab - 1]!;
    return {
      callsign: wingman.callsign,
      chassis: wingman.chassis,
      weapon: wingman.weapon,
      utility: wingman.utility,
      isAi: true,
    };
  }, [draft, activeTab]);

  const chassisCfg = CHASSIS_CONFIG[activeSlot.chassis];
  const weaponCfg = WEAPON_CONFIG[activeSlot.weapon];
  const utilityCfg = UTILITY_CONFIG[activeSlot.utility];
  const computedDps = Math.round(
    weaponCfg.damage * weaponCfg.pellets * weaponCfg.fireRate
  );

  const buildSanitized = (): PilotProfile => ({
    ...draft,
    callsign: draft.callsign.trim() || 'VANGUARD-1',
    wingmenLoadouts: draft.wingmenLoadouts.map((w, idx) => ({
      ...w,
      callsign: w.callsign.trim() || `WINGMAN-${idx + 1}`,
    })),
  });

  const updateActiveSlot = (patch: {
    callsign?: string;
    chassis?: ChassisId;
    weapon?: WeaponId;
    utility?: UtilityId;
  }) => {
    setSaveState('idle');
    setDraft((prev) => {
      if (activeTab === 0) {
        return {
          ...prev,
          callsign: patch.callsign ?? prev.callsign,
          playerLoadout: {
            chassis: patch.chassis ?? prev.playerLoadout.chassis,
            weapon: patch.weapon ?? prev.playerLoadout.weapon,
            utility: patch.utility ?? prev.playerLoadout.utility,
          },
        };
      }
      return {
        ...prev,
        wingmenLoadouts: prev.wingmenLoadouts.map((w, idx) =>
          idx === activeTab - 1
            ? {
                callsign: patch.callsign ?? w.callsign,
                chassis: patch.chassis ?? w.chassis,
                weapon: patch.weapon ?? w.weapon,
                utility: patch.utility ?? w.utility,
              }
            : w
        ),
      };
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const source = await onSaveProfile(buildSanitized());
      setSaveState(source);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAndDeploy = async () => {
    const sanitized = buildSanitized();
    setSaving(true);
    try {
      await onSaveProfile(sanitized);
    } finally {
      setSaving(false);
    }
    onDeploySolo(sanitized);
  };

  const statRows = [
    {
      label: 'HULL',
      value: chassisCfg.maxHp,
      max: 260,
      display: `${chassisCfg.maxHp}`,
      color: 'bg-[#34d399]',
    },
    {
      label: 'SHIELD',
      value: chassisCfg.maxShield,
      max: 150,
      display: `${chassisCfg.maxShield}`,
      color: 'bg-[#22d3ee]',
    },
    {
      label: 'ARMOR',
      value: chassisCfg.armor,
      max: 28,
      display: `${chassisCfg.armor}`,
      color: 'bg-slate-300',
    },
    {
      label: 'SPEED',
      value: chassisCfg.moveSpeed,
      max: 250,
      display: `${chassisCfg.moveSpeed}`,
      color: 'bg-[#f59e0b]',
    },
    {
      label: weaponCfg.isHealing ? 'HEAL/S' : 'FIREPOWER',
      value: computedDps,
      max: 145,
      display: `${computedDps}`,
      color: weaponCfg.isHealing ? 'bg-[#34d399]' : 'bg-[#ff6b1a]',
    },
    {
      label: 'RANGE',
      value: weaponCfg.range,
      max: 720,
      display: `${weaponCfg.range}M`,
      color: 'bg-purple-400',
    },
  ];

  return (
    <div className="cockpit-grid relative flex h-screen w-screen flex-col overflow-hidden text-slate-100">
      <div className="cockpit-scanlines pointer-events-none fixed inset-0 z-10" />

      <div className="relative z-20 mx-auto flex h-full w-full max-w-[1440px] flex-col px-6 py-4">
        {/* TOP 4-SLOT STRIP + INLINE CALLSIGN */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-400/18 pb-3">
          <div className="flex items-center gap-1.5">
            {([0, 1, 2, 3] as SlotTab[]).map((tab) => {
              const selected = activeTab === tab;
              const slotCallsign =
                tab === 0
                  ? draft.callsign
                  : draft.wingmenLoadouts[tab - 1]!.callsign;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={cn(
                    'chamfer-sm relative flex flex-col border px-4 py-2 text-left transition-all cursor-pointer',
                    selected
                      ? 'border-[#ff6b1a] bg-[#ff6b1a]/15 text-slate-50'
                      : 'border-slate-400/18 bg-[#11161b]/90 text-slate-400 hover:border-slate-400/40 hover:text-slate-200'
                  )}
                >
                  <span
                    className={cn(
                      'text-[9px] font-black uppercase tracking-[0.22em]',
                      selected ? 'text-[#ff6b1a]' : 'text-slate-500'
                    )}
                  >
                    {SLOT_LABELS[tab]}
                  </span>
                  <span className="max-w-[116px] truncate text-xs font-black uppercase tracking-wider">
                    {slotCallsign}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Inline Callsign Input for Selected Slot */}
          <div className="flex items-center gap-2 border border-slate-400/20 bg-[#0d1217] px-3 py-1.5">
            <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
              UNIT ID
            </span>
            <input
              type="text"
              value={activeSlot.callsign}
              onChange={(e) =>
                updateActiveSlot({
                  callsign: e.target.value.toUpperCase().slice(0, 24),
                })
              }
              maxLength={24}
              aria-label="Unit Callsign"
              className="w-40 bg-transparent text-right text-xs font-black uppercase tracking-[0.18em] text-[#22d3ee] focus:outline-none focus:text-white"
            />
          </div>
        </header>

        {/* CENTER WORKSTATION: Left Blueprint Stage | Right Direct Selector Matrix */}
        <main className="my-4 grid min-h-0 flex-1 grid-cols-1 gap-5 lg:grid-cols-12">
          {/* LEFT: LIVE ROTATING BLUEPRINT STAGE + SEGMENTED GAUGES (5 cols) */}
          <section className="chamfer flex flex-col justify-between border border-slate-400/18 bg-[#0e1318]/92 p-5 lg:col-span-5">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.22em] text-slate-500">
                  {activeSlot.isAi ? 'AUTONOMOUS WINGMAN' : 'COMMAND MECH'}
                </div>
                <div className="text-base font-black uppercase tracking-[0.14em] text-slate-50">
                  {chassisCfg.name}
                </div>
              </div>
              <span
                className="text-[10px] font-black uppercase tracking-[0.2em]"
                style={{ color: hexNumberToCss(chassisCfg.colorPrimary) }}
              >
                {chassisCfg.roleLabel}
              </span>
            </div>

            {/* Live Blueprint Canvas */}
            <div className="relative my-2 flex flex-1 items-center justify-center border-y border-slate-400/12 py-2">
              <MechPreviewCanvas
                chassis={activeSlot.chassis}
                weapon={activeSlot.weapon}
                utility={activeSlot.utility}
                size={215}
                animated
              />
              <div className="tactical-num pointer-events-none absolute bottom-1.5 left-0 text-[10px] uppercase tracking-widest text-slate-500">
                DASH {chassisCfg.dashCooldown.toFixed(1)}S
              </div>
              <div className="tactical-num pointer-events-none absolute bottom-1.5 right-0 text-[10px] uppercase tracking-widest text-slate-500">
                UTIL {utilityCfg.cooldown}S
              </div>
            </div>

            {/* 6 Segmented Tactical Stat Gauges */}
            <div className="space-y-2.5 pt-2">
              {statRows.map((stat) => (
                <div
                  key={stat.label}
                  className="grid grid-cols-12 items-center gap-2"
                >
                  <span className="col-span-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
                    {stat.label}
                  </span>
                  <div className="col-span-7">
                    <SegmentedGauge
                      value={stat.value}
                      max={stat.max}
                      segments={16}
                      activeColorClass={stat.color}
                      heightClass="h-2"
                    />
                  </div>
                  <span className="tactical-num col-span-2 text-right text-[11px] font-black text-slate-100">
                    {stat.display}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* RIGHT: DIRECT SELECTOR MATRIX (7 cols) */}
          <section className="flex flex-col justify-between gap-3.5 overflow-y-auto lg:col-span-7">
            {/* CHASSIS (4) */}
            <div>
              <div className="mb-2 flex items-center justify-between text-[10px] font-black uppercase tracking-[0.24em] text-slate-400">
                <span>01 // CHASSIS FRAME</span>
                <span className="text-slate-600">SELECT 1 OF 4</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {CHASSIS_IDS.map((id) => {
                  const cfg = CHASSIS_CONFIG[id];
                  const selected = activeSlot.chassis === id;
                  const accent = hexNumberToCss(cfg.colorPrimary);
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => updateActiveSlot({ chassis: id })}
                      className={cn(
                        'chamfer-sm flex flex-col justify-between border px-3.5 py-2.5 text-left transition-all cursor-pointer',
                        selected
                          ? 'border-[#ff6b1a] bg-[#ff6b1a]/12'
                          : 'border-slate-400/18 bg-[#11161b]/90 hover:border-slate-400/45'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black uppercase tracking-wider text-slate-100">
                          {cfg.name}
                        </span>
                        <span
                          className="h-2.5 w-2.5 shrink-0"
                          style={{ backgroundColor: accent }}
                        />
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[10px] uppercase tracking-wider">
                        <span className="text-slate-400">{cfg.roleLabel}</span>
                        <span className="tactical-num font-bold text-slate-300">
                          {cfg.maxHp}/{cfg.maxShield} · {cfg.moveSpeed}M/S
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* PRIMARY WEAPON (4) */}
            <div>
              <div className="mb-2 flex items-center justify-between text-[10px] font-black uppercase tracking-[0.24em] text-slate-400">
                <span>02 // PRIMARY WEAPON</span>
                <span className="text-slate-600">LMB TRIGGER</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {WEAPON_IDS.map((id) => {
                  const cfg = WEAPON_CONFIG[id];
                  const selected = activeSlot.weapon === id;
                  const dps = Math.round(cfg.damage * cfg.pellets * cfg.fireRate);
                  const tag = cfg.isHealing
                    ? 'HEAL'
                    : cfg.isPiercing
                      ? 'PIERCE'
                      : cfg.pellets > 1
                        ? `${cfg.pellets}× SPREAD`
                        : 'KINETIC';
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => updateActiveSlot({ weapon: id })}
                      className={cn(
                        'chamfer-sm flex flex-col justify-between border px-3.5 py-2.5 text-left transition-all cursor-pointer',
                        selected
                          ? 'border-[#ff6b1a] bg-[#ff6b1a]/12'
                          : 'border-slate-400/18 bg-[#11161b]/90 hover:border-slate-400/45'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-black uppercase tracking-wider text-slate-100">
                          {cfg.name}
                        </span>
                        <span
                          className={cn(
                            'shrink-0 text-[9px] font-black uppercase tracking-widest',
                            cfg.isHealing
                              ? 'text-[#34d399]'
                              : cfg.isPiercing
                                ? 'text-[#22d3ee]'
                                : 'text-[#f59e0b]'
                          )}
                        >
                          {tag}
                        </span>
                      </div>
                      <div className="tactical-num mt-1 flex items-center justify-between text-[10px] font-bold uppercase text-slate-400">
                        <span>
                          {cfg.isHealing ? 'HPS' : 'DPS'}{' '}
                          <strong className="text-slate-200">{dps}</strong>
                        </span>
                        <span>
                          RNG <strong className="text-slate-200">{cfg.range}M</strong>
                        </span>
                        <span>
                          ROF <strong className="text-slate-200">{cfg.fireRate}/S</strong>
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* UTILITY MODULE (4) */}
            <div>
              <div className="mb-2 flex items-center justify-between text-[10px] font-black uppercase tracking-[0.24em] text-slate-400">
                <span>03 // UTILITY MODULE</span>
                <span className="text-slate-600">Q / E TRIGGER</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {UTILITY_IDS.map((id) => {
                  const cfg = UTILITY_CONFIG[id];
                  const selected = activeSlot.utility === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => updateActiveSlot({ utility: id })}
                      className={cn(
                        'chamfer-sm flex flex-col justify-between border px-3.5 py-2.5 text-left transition-all cursor-pointer',
                        selected
                          ? 'border-[#22d3ee] bg-[#22d3ee]/12'
                          : 'border-slate-400/18 bg-[#11161b]/90 hover:border-slate-400/45'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-black uppercase tracking-wider text-slate-100">
                          {cfg.name}
                        </span>
                        <span className="tactical-num shrink-0 text-[10px] font-bold text-[#22d3ee]">
                          {cfg.cooldown}S CD
                        </span>
                      </div>
                      <div className="mt-1 truncate text-[10px] uppercase tracking-wider text-slate-400">
                        {UTILITY_SHORT_EFFECT[id]}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        </main>

        {/* BOTTOM ACTION BAR */}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-400/18 pt-3">
          <button
            type="button"
            onClick={onBack}
            className="chamfer-sm flex items-center gap-2 border border-slate-400/25 bg-[#11161b] px-4 py-2.5 text-xs font-black uppercase tracking-[0.18em] text-slate-300 transition-colors hover:border-slate-300 hover:text-white cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            BACK
          </button>

          <div className="flex items-center gap-3">
            {saveState !== 'idle' && (
              <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-[#34d399]">
                <Check className="h-3.5 w-3.5" />
                {saveState === 'server' ? 'SYNCED TO SERVER' : 'SAVED LOCALLY'}
              </span>
            )}

            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="chamfer-sm flex items-center gap-2 border border-[#22d3ee]/60 bg-[#22d3ee]/12 px-5 py-2.5 text-xs font-black uppercase tracking-[0.18em] text-[#22d3ee] transition-colors hover:bg-[#22d3ee]/22 disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-4 w-4" />
              {saving ? 'SAVING...' : 'SAVE LOADOUT'}
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => {
                void handleSaveAndDeploy();
              }}
              className="chamfer-sm flex items-center gap-2 bg-[#ff6b1a] px-6 py-2.5 text-xs font-black uppercase tracking-[0.18em] text-[#0a0d10] transition-colors hover:bg-[#ff7d35] disabled:opacity-50 cursor-pointer"
            >
              <Play className="h-4 w-4 fill-[#0a0d10]" />
              DEPLOY SOLO
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
};
