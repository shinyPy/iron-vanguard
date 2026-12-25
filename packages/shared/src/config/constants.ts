export const TICK_RATE_HZ = 20;
export const TICK_INTERVAL_MS = 1000 / TICK_RATE_HZ; // 50ms
export const MAX_SQUAD_SIZE = 4;
export const EXTRACTION_DURATION_SEC = 30;
export const PING_DURATION_SEC = 8;
export const RECONNECT_TIMEOUT_SEC = 30;
export const SHIELD_REGEN_DELAY_SEC = 4.0;
export const SHIELD_REGEN_RATE_PER_SEC = 18;
export const MECH_RESPAWN_TIME_SEC = 12;

export const CHASSIS_IDS = ['tank', 'sniper', 'support', 'flanker'] as const;
export type ChassisId = (typeof CHASSIS_IDS)[number];

export const WEAPON_IDS = [
  'autocannon',
  'railgun',
  'repair_beam',
  'plasma_shotgun',
] as const;
export type WeaponId = (typeof WEAPON_IDS)[number];

export const UTILITY_IDS = [
  'aegis_shield',
  'overclock',
  'nano_pulse',
  'emp_blast',
] as const;
export type UtilityId = (typeof UTILITY_IDS)[number];

export const PING_TYPES = ['HOLD', 'FLANK', 'FOCUS_FIRE', 'REGROUP'] as const;
export type PingType = (typeof PING_TYPES)[number];

export const AI_ORDER_STATES = [
  'FOLLOW',
  'HOLD',
  'FLANK',
  'FOCUS_FIRE',
  'REVIVE_SUPPORT',
] as const;
export type AiOrderState = (typeof AI_ORDER_STATES)[number];

export const ENEMY_ARCHETYPES = [
  'swarm_drone',
  'heavy_walker',
  'artillery_turret',
] as const;
export type EnemyArchetype = (typeof ENEMY_ARCHETYPES)[number];

export const OBJECTIVE_TYPES = ['relay_tower', 'extraction_zone'] as const;
export type ObjectiveType = (typeof OBJECTIVE_TYPES)[number];

export const OBJECTIVE_STATUSES = ['locked', 'active', 'completed'] as const;
export type ObjectiveStatus = (typeof OBJECTIVE_STATUSES)[number];

export const MATCH_PHASES = [
  'lobby',
  'deploying',
  'active',
  'extracting',
  'victory',
  'defeat',
] as const;
export type MatchPhase = (typeof MATCH_PHASES)[number];

export interface LoadoutPreset {
  chassis: ChassisId;
  weapon: WeaponId;
  utility: UtilityId;
}

export const DEFAULT_SQUAD_LOADOUTS: readonly LoadoutPreset[] = [
  { chassis: 'tank', weapon: 'autocannon', utility: 'aegis_shield' },
  { chassis: 'sniper', weapon: 'railgun', utility: 'overclock' },
  { chassis: 'support', weapon: 'repair_beam', utility: 'nano_pulse' },
  { chassis: 'flanker', weapon: 'plasma_shotgun', utility: 'emp_blast' },
] as const;

export const DEFAULT_AI_CALLSIGNS: readonly string[] = [
  'BASTION-AI',
  'SPECTRE-AI',
  'AEGIS-AI',
  'VIPER-AI',
] as const;
