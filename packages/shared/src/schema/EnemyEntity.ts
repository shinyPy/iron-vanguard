import { schema, t, type SchemaType } from '@colyseus/schema';

export const EnemyEntity = schema(
  {
    id: t.string().default(''),
    archetype: t.string().default('swarm_drone'),

    x: t.float32().default(0),
    y: t.float32().default(0),
    vx: t.float32().default(0),
    vy: t.float32().default(0),
    aimAngle: t.float32().default(0),

    hp: t.float32().default(55),
    maxHp: t.float32().default(55),
    armor: t.float32().default(0),
    radius: t.float32().default(13),
    alive: t.boolean().default(true),

    targetId: t.string().default(''),
    state: t.string().default('pursue'),
    lastHitTime: t.float32().default(-100),
  },
  'EnemyEntity'
);

export type EnemyEntity = SchemaType<typeof EnemyEntity>;
