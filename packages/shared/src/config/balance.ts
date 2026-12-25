import {
  type ChassisId,
  type EnemyArchetype,
  type UtilityId,
  type WeaponId,
} from './constants.js';

export interface ChassisConfig {
  id: ChassisId;
  name: string;
  roleLabel: string;
  description: string;
  maxHp: number;
  maxShield: number;
  armor: number;
  moveSpeed: number;
  radius: number;
  dashSpeed: number;
  dashDuration: number;
  dashCooldown: number;
  preferredRange: number;
  defaultWeapon: WeaponId;
  defaultUtility: UtilityId;
  colorPrimary: number;
  colorAccent: number;
}

export interface WeaponConfig {
  id: WeaponId;
  name: string;
  description: string;
  damage: number;
  fireRate: number; // shots per second
  projectileSpeed: number;
  projectileRadius: number;
  range: number;
  pellets: number;
  spreadRad: number;
  isHealing: boolean;
  isPiercing: boolean;
  color: number;
}

export interface UtilityConfig {
  id: UtilityId;
  name: string;
  description: string;
  cooldown: number;
  duration: number;
  radius: number;
  power: number;
  color: number;
}

export interface EnemyConfig {
  id: EnemyArchetype;
  name: string;
  maxHp: number;
  armor: number;
  moveSpeed: number;
  radius: number;
  attackRange: number;
  preferredRange: number;
  damage: number;
  fireRate: number;
  projectileSpeed: number;
  projectileRadius: number;
  scoreValue: number;
  colorPrimary: number;
  colorAccent: number;
}

export const CHASSIS_CONFIG: Record<ChassisId, ChassisConfig> = {
  tank: {
    id: 'tank',
    name: 'Bastion MK-IV',
    roleLabel: 'HEAVY VANGUARD',
    description: 'Frontline breacher with reinforced plating and high shield capacity.',
    maxHp: 260,
    maxShield: 140,
    armor: 25,
    moveSpeed: 155,
    radius: 22,
    dashSpeed: 420,
    dashDuration: 0.22,
    dashCooldown: 4.0,
    preferredRange: 210,
    defaultWeapon: 'autocannon',
    defaultUtility: 'aegis_shield',
    colorPrimary: 0x3b82f6,
    colorAccent: 0x93c5fd,
  },
  sniper: {
    id: 'sniper',
    name: 'Spectre-IX',
    roleLabel: 'LONG-RANGE RECON',
    description: 'Precision fire-support frame engineered to eliminate priority targets from standoff range.',
    maxHp: 135,
    maxShield: 90,
    armor: 8,
    moveSpeed: 195,
    radius: 17,
    dashSpeed: 520,
    dashDuration: 0.2,
    dashCooldown: 3.0,
    preferredRange: 480,
    defaultWeapon: 'railgun',
    defaultUtility: 'overclock',
    colorPrimary: 0xa855f7,
    colorAccent: 0xd8b4fe,
  },
  support: {
    id: 'support',
    name: 'Aegis-VII',
    roleLabel: 'FIELD MEDIC / TECH',
    description: 'Tactical sustain chassis equipped to restore squad integrity and stabilize objectives.',
    maxHp: 170,
    maxShield: 130,
    armor: 14,
    moveSpeed: 185,
    radius: 18,
    dashSpeed: 460,
    dashDuration: 0.2,
    dashCooldown: 3.2,
    preferredRange: 280,
    defaultWeapon: 'repair_beam',
    defaultUtility: 'nano_pulse',
    colorPrimary: 0x10b981,
    colorAccent: 0x6ee7b7,
  },
  flanker: {
    id: 'flanker',
    name: 'Viper-03',
    roleLabel: 'ASSAULT SKIRMISHER',
    description: 'High-mobility interceptor built to flank cover lines and shred targets up close.',
    maxHp: 140,
    maxShield: 85,
    armor: 10,
    moveSpeed: 245,
    radius: 16,
    dashSpeed: 620,
    dashDuration: 0.18,
    dashCooldown: 2.0,
    preferredRange: 150,
    defaultWeapon: 'plasma_shotgun',
    defaultUtility: 'emp_blast',
    colorPrimary: 0xf59e0b,
    colorAccent: 0xfde68a,
  },
};

export const WEAPON_CONFIG: Record<WeaponId, WeaponConfig> = {
  autocannon: {
    id: 'autocannon',
    name: 'M42 Rotary Autocannon',
    description: 'Sustained high-velocity kinetic rounds with reliable suppression.',
    damage: 18,
    fireRate: 6.5,
    projectileSpeed: 760,
    projectileRadius: 4,
    range: 460,
    pellets: 1,
    spreadRad: 0.05,
    isHealing: false,
    isPiercing: false,
    color: 0xfbbf24,
  },
  railgun: {
    id: 'railgun',
    name: 'XR-9 Hypervelocity Railgun',
    description: 'Armor-piercing electromagnetic slug that punches through multiple hostiles.',
    damage: 78,
    fireRate: 0.9,
    projectileSpeed: 1350,
    projectileRadius: 5,
    range: 720,
    pellets: 1,
    spreadRad: 0.005,
    isHealing: false,
    isPiercing: true,
    color: 0x38bdf8,
  },
  repair_beam: {
    id: 'repair_beam',
    name: 'N-7 Nanite Repair Emitter',
    description: 'Projects restorative nanite bolts that repair allied hulls and shields.',
    damage: 22,
    fireRate: 4.5,
    projectileSpeed: 680,
    projectileRadius: 6,
    range: 360,
    pellets: 1,
    spreadRad: 0.02,
    isHealing: true,
    isPiercing: false,
    color: 0x34d399,
  },
  plasma_shotgun: {
    id: 'plasma_shotgun',
    name: 'S-12 Plasma Scattergun',
    description: 'Devastating close-quarters 5-bolt plasma spread.',
    damage: 16,
    fireRate: 1.6,
    projectileSpeed: 640,
    projectileRadius: 4.5,
    range: 260,
    pellets: 5,
    spreadRad: 0.26,
    isHealing: false,
    isPiercing: false,
    color: 0xf97316,
  },
};

export const UTILITY_CONFIG: Record<UtilityId, UtilityConfig> = {
  aegis_shield: {
    id: 'aegis_shield',
    name: 'Aegis Barrier Surge',
    description: 'Instantly restores 75 shield points to self and nearby allies.',
    cooldown: 10,
    duration: 3.0,
    radius: 170,
    power: 75,
    color: 0x60a5fa,
  },
  overclock: {
    id: 'overclock',
    name: 'Reactor Overclock',
    description: 'Boosts fire rate and dash recovery for a short burst.',
    cooldown: 12,
    duration: 4.5,
    radius: 0,
    power: 1.5,
    color: 0xc084fc,
  },
  nano_pulse: {
    id: 'nano_pulse',
    name: 'Nano-Repair Pulse',
    description: 'Emits a radial wave restoring 60 HP to all allies within 220m.',
    cooldown: 11,
    duration: 1.0,
    radius: 220,
    power: 60,
    color: 0x34d399,
  },
  emp_blast: {
    id: 'emp_blast',
    name: 'EMP Shockwave',
    description: 'Discharges a 180m electromagnetic blast dealing 55 damage to nearby enemies.',
    cooldown: 9,
    duration: 1.5,
    radius: 180,
    power: 55,
    color: 0xf59e0b,
  },
};

export const ENEMY_CONFIG: Record<EnemyArchetype, EnemyConfig> = {
  swarm_drone: {
    id: 'swarm_drone',
    name: 'Swarm Drone',
    maxHp: 55,
    armor: 0,
    moveSpeed: 215,
    radius: 13,
    attackRange: 190,
    preferredRange: 110,
    damage: 10,
    fireRate: 1.8,
    projectileSpeed: 460,
    projectileRadius: 3.5,
    scoreValue: 100,
    colorPrimary: 0xef4444,
    colorAccent: 0xfca5a5,
  },
  heavy_walker: {
    id: 'heavy_walker',
    name: 'Heavy Walker',
    maxHp: 240,
    armor: 18,
    moveSpeed: 95,
    radius: 24,
    attackRange: 340,
    preferredRange: 230,
    damage: 24,
    fireRate: 0.9,
    projectileSpeed: 500,
    projectileRadius: 6,
    scoreValue: 350,
    colorPrimary: 0xdc2626,
    colorAccent: 0xf97316,
  },
  artillery_turret: {
    id: 'artillery_turret',
    name: 'Artillery Turret',
    maxHp: 180,
    armor: 12,
    moveSpeed: 0,
    radius: 20,
    attackRange: 640,
    preferredRange: 520,
    damage: 38,
    fireRate: 0.45,
    projectileSpeed: 420,
    projectileRadius: 9,
    scoreValue: 275,
    colorPrimary: 0xb91c1c,
    colorAccent: 0xfef08a,
  },
};
