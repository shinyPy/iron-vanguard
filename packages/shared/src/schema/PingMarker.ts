import { schema, t, type SchemaType } from '@colyseus/schema';

export const PingMarker = schema(
  {
    id: t.string().default(''),
    type: t.string().default('HOLD'),
    issuerId: t.string().default(''),
    issuerCallsign: t.string().default(''),

    x: t.float32().default(0),
    y: t.float32().default(0),
    targetEntityId: t.string().default(''),
    createdAt: t.float32().default(0),
    expiresAt: t.float32().default(0),
  },
  'PingMarker'
);

export type PingMarker = SchemaType<typeof PingMarker>;
