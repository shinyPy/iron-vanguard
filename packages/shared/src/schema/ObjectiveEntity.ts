import { schema, t, type SchemaType } from '@colyseus/schema';

export const ObjectiveEntity = schema(
  {
    id: t.string().default(''),
    type: t.string().default('relay_tower'),
    label: t.string().default(''),

    x: t.float32().default(0),
    y: t.float32().default(0),
    radius: t.float32().default(32),

    hp: t.float32().default(350),
    maxHp: t.float32().default(350),
    progress: t.float32().default(0),
    status: t.string().default('active'),
  },
  'ObjectiveEntity'
);

export type ObjectiveEntity = SchemaType<typeof ObjectiveEntity>;
