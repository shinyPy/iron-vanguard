import type { RectAABB, Vec2 } from '../utils/geometry.js';

export interface MapObstacle extends RectAABB {
  id: string;
  kind: 'wall' | 'bunker' | 'pillar';
}

export interface ExtractionZone {
  x: number;
  y: number;
  radius: number;
}

export interface RelaySpawn {
  id: string;
  label: string;
  x: number;
  y: number;
  maxHp: number;
  radius: number;
}

export interface MapLayout {
  id: string;
  name: string;
  description: string;
  width: number;
  height: number;
  gridSize: number;
  obstacles: MapObstacle[];
  squadSpawns: Vec2[];
  enemySpawns: Vec2[];
  relays: RelaySpawn[];
  extractionZone: ExtractionZone;
}

export const DEFAULT_MAP_ID = 'iron_foundry';

export const MAP_LAYOUTS: Record<string, MapLayout> = {
  iron_foundry: {
    id: 'iron_foundry',
    name: 'SECTOR 07 // IRON FOUNDRY',
    description:
      'Industrial smelting complex. Neutralize three enemy relay towers and hold the northern extraction pad.',
    width: 2400,
    height: 1800,
    gridSize: 80,
    obstacles: [
      // Southern cover barriers near squad staging
      { id: 'obs-s1', x: 760, y: 1320, width: 180, height: 48, kind: 'bunker' },
      { id: 'obs-s2', x: 1460, y: 1320, width: 180, height: 48, kind: 'bunker' },

      // West industrial flank blocks
      { id: 'obs-w1', x: 340, y: 960, width: 140, height: 220, kind: 'wall' },
      { id: 'obs-w2', x: 640, y: 780, width: 110, height: 110, kind: 'pillar' },
      { id: 'obs-w3', x: 420, y: 480, width: 180, height: 60, kind: 'bunker' },

      // Central foundry core (creates flanking lanes around center)
      { id: 'obs-c1', x: 1020, y: 920, width: 360, height: 72, kind: 'wall' },
      { id: 'obs-c2', x: 1080, y: 600, width: 240, height: 72, kind: 'bunker' },
      { id: 'obs-c3', x: 900, y: 740, width: 70, height: 120, kind: 'pillar' },
      { id: 'obs-c4', x: 1430, y: 740, width: 70, height: 120, kind: 'pillar' },

      // East industrial flank blocks
      { id: 'obs-e1', x: 1920, y: 960, width: 140, height: 220, kind: 'wall' },
      { id: 'obs-e2', x: 1650, y: 780, width: 110, height: 110, kind: 'pillar' },
      { id: 'obs-e3', x: 1800, y: 480, width: 180, height: 60, kind: 'bunker' },

      // Northern approach cover before extraction pad
      { id: 'obs-n1', x: 820, y: 360, width: 160, height: 50, kind: 'bunker' },
      { id: 'obs-n2', x: 1420, y: 360, width: 160, height: 50, kind: 'bunker' },
    ],
    squadSpawns: [
      { x: 1120, y: 1560 },
      { x: 1280, y: 1560 },
      { x: 1040, y: 1640 },
      { x: 1360, y: 1640 },
    ],
    enemySpawns: [
      { x: 220, y: 220 },
      { x: 1200, y: 140 },
      { x: 2180, y: 220 },
      { x: 180, y: 880 },
      { x: 2220, y: 880 },
      { x: 1200, y: 480 },
    ],
    relays: [
      {
        id: 'relay-west',
        label: 'RELAY ALPHA (WEST)',
        x: 380,
        y: 680,
        maxHp: 350,
        radius: 32,
      },
      {
        id: 'relay-north',
        label: 'RELAY BRAVO (CORE)',
        x: 1200,
        y: 780,
        maxHp: 400,
        radius: 32,
      },
      {
        id: 'relay-east',
        label: 'RELAY CHARLIE (EAST)',
        x: 2020,
        y: 680,
        maxHp: 350,
        radius: 32,
      },
    ],
    extractionZone: {
      x: 1200,
      y: 230,
      radius: 135,
    },
  },
};

export function getMapLayout(mapId: string): MapLayout {
  return MAP_LAYOUTS[mapId] ?? MAP_LAYOUTS[DEFAULT_MAP_ID]!;
}
