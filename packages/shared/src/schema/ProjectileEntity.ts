import { schema, t, type SchemaType } from '@colyseus/schema';

export const ProjectileEntity = schema(
  {
    id: t.string().default(''),
    ownerId: t.string().default(''),
    ownerTeam: t.string().default('squad'),
    weaponId: t.string().default('autocannon'),

    x: t.float32().default(0),
    y: t.float32().default(0),
    vx: t.float32().default(0),
    vy: t.float32().default(0),
    angle: t.float32().default(0),

    damage: t.float32().default(18),
    radius: t.float32().default(4),
    isHealing: t.boolean().default(false),
    isPiercing: t.boolean().default(false),
    ttl: t.float32().default(1),
    maxTtl: t.float32().default(1),
  },
  'ProjectileEntity'
);

export type ProjectileEntity = SchemaType<typeof ProjectileEntity>;
