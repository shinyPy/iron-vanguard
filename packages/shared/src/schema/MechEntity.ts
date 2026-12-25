import { schema, t, type SchemaType } from '@colyseus/schema';

export const MechEntity = schema(
  {
    id: t.string().default(''),
    slotIndex: t.uint8().default(0),
    sessionId: t.string().default(''),
    callsign: t.string().default('VANGUARD'),
    isAi: t.boolean().default(false),
    isLeader: t.boolean().default(false),

    chassis: t.string().default('tank'),
    weapon: t.string().default('autocannon'),
    utility: t.string().default('aegis_shield'),

    x: t.float32().default(0),
    y: t.float32().default(0),
    vx: t.float32().default(0),
    vy: t.float32().default(0),
    aimAngle: t.float32().default(0),

    hp: t.float32().default(200),
    maxHp: t.float32().default(200),
    shield: t.float32().default(100),
    maxShield: t.float32().default(100),
    armor: t.float32().default(15),
    radius: t.float32().default(18),
    alive: t.boolean().default(true),
    respawnTimer: t.float32().default(0),

    dashCooldown: t.float32().default(0),
    dashMaxCooldown: t.float32().default(3),
    isDashing: t.boolean().default(false),
    abilityCooldown: t.float32().default(0),
    abilityMaxCooldown: t.float32().default(10),
    fireCooldown: t.float32().default(0),
    overclockTimer: t.float32().default(0),

    aiState: t.string().default('FOLLOW'),
    aiTargetX: t.float32().default(0),
    aiTargetY: t.float32().default(0),
    aiTargetEntityId: t.string().default(''),

    kills: t.uint16().default(0),
    damageDealt: t.float32().default(0),
    healingDone: t.float32().default(0),
    lastHitTime: t.float32().default(-100),
  },
  'MechEntity'
);

export type MechEntity = SchemaType<typeof MechEntity>;
