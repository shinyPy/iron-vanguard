import { schema, t, type SchemaType } from '@colyseus/schema';
import { EXTRACTION_DURATION_SEC } from '../config/constants.js';
import { DEFAULT_MAP_ID } from '../config/maps.js';
import { EnemyEntity } from './EnemyEntity.js';
import { MechEntity } from './MechEntity.js';
import { ObjectiveEntity } from './ObjectiveEntity.js';
import { PingMarker } from './PingMarker.js';
import { ProjectileEntity } from './ProjectileEntity.js';

export const MatchState = schema(
  {
    roomCode: t.string().default(''),
    mapId: t.string().default(DEFAULT_MAP_ID),
    phase: t.string().default('lobby'),
    tick: t.uint32().default(0),
    elapsedTime: t.float32().default(0),
    waveNumber: t.uint16().default(0),

    relaysDestroyed: t.uint8().default(0),
    relaysTotal: t.uint8().default(3),
    extractionProgress: t.float32().default(0),
    extractionDuration: t.float32().default(EXTRACTION_DURATION_SEC),

    mechs: t.map(MechEntity),
    enemies: t.map(EnemyEntity),
    projectiles: t.map(ProjectileEntity),
    objectives: t.map(ObjectiveEntity),
    pings: t.array(PingMarker),
  },
  'MatchState'
);

export type MatchState = SchemaType<typeof MatchState>;
