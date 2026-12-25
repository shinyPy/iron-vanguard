import { Database } from 'bun:sqlite';
import { desc, eq } from 'drizzle-orm';
import { drizzle, type BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite';
import { z } from 'zod';
import {
  DEFAULT_AI_CALLSIGNS,
  DEFAULT_SQUAD_LOADOUTS,
  PilotProfileSchema,
  type PilotProfile,
} from '@iron-vanguard/shared';
import * as schema from './schema.js';
import { missionHistory, pilotProfiles } from './schema.js';

export * from './schema.js';

export interface MissionHistoryRow {
  id: number;
  roomCode: string;
  mapId: string;
  victory: boolean;
  durationSec: number;
  kills: number;
  relaysDestroyed: number;
  createdAt: number;
}

export interface MissionHistoryInput {
  roomCode: string;
  mapId: string;
  victory: boolean;
  durationSec: number;
  kills: number;
  relaysDestroyed: number;
}

const MissionHistoryInputSchema = z.object({
  roomCode: z.string().trim().min(1).max(32),
  mapId: z.string().trim().min(1).max(64),
  victory: z.boolean(),
  durationSec: z.number().finite().nonnegative(),
  kills: z.number().int().nonnegative(),
  relaysDestroyed: z.number().int().nonnegative(),
});

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

let sqliteClient: Database | null = null;
let db: BunSQLiteDatabase<typeof schema> | null = null;

function createDefaultProfile(id: string): PilotProfile {
  return {
    id,
    callsign: 'VANGUARD-1',
    playerLoadout: { ...DEFAULT_SQUAD_LOADOUTS[0]! },
    wingmenLoadouts: [
      {
        callsign: DEFAULT_AI_CALLSIGNS[1] ?? 'SPECTRE-AI',
        ...DEFAULT_SQUAD_LOADOUTS[1]!,
      },
      {
        callsign: DEFAULT_AI_CALLSIGNS[2] ?? 'AEGIS-AI',
        ...DEFAULT_SQUAD_LOADOUTS[2]!,
      },
      {
        callsign: DEFAULT_AI_CALLSIGNS[3] ?? 'VIPER-AI',
        ...DEFAULT_SQUAD_LOADOUTS[3]!,
      },
    ],
    missionsPlayed: 0,
    missionsWon: 0,
    totalKills: 0,
  };
}

function ensureDatabase(): BunSQLiteDatabase<typeof schema> {
  if (!db) {
    initDatabase();
  }
  return db!;
}

export function initDatabase(dbPath = './iron-vanguard.db'): void {
  if (sqliteClient) {
    try {
      sqliteClient.close();
    } catch {
      // Ignore close errors on re-initialization
    }
    sqliteClient = null;
    db = null;
  }

  sqliteClient = new Database(dbPath, { create: true });

  if (dbPath !== ':memory:') {
    sqliteClient.exec('PRAGMA journal_mode = WAL;');
  }

  sqliteClient.exec(`
    CREATE TABLE IF NOT EXISTS pilot_profiles (
      id TEXT PRIMARY KEY NOT NULL,
      callsign TEXT NOT NULL,
      player_loadout_json TEXT NOT NULL,
      wingmen_loadouts_json TEXT NOT NULL,
      missions_played INTEGER NOT NULL DEFAULT 0,
      missions_won INTEGER NOT NULL DEFAULT 0,
      total_kills INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mission_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      room_code TEXT NOT NULL,
      map_id TEXT NOT NULL,
      victory INTEGER NOT NULL DEFAULT 0,
      duration_sec INTEGER NOT NULL DEFAULT 0,
      kills INTEGER NOT NULL DEFAULT 0,
      relays_destroyed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
  `);

  db = drizzle(sqliteClient, { schema });
}

export function getOrCreateProfile(id: string): PilotProfile {
  const database = ensureDatabase();
  const cleanId = id.trim() || 'default-pilot';

  const existing = database
    .select()
    .from(pilotProfiles)
    .where(eq(pilotProfiles.id, cleanId))
    .get();

  if (existing) {
    try {
      const parsed = PilotProfileSchema.safeParse({
        id: existing.id,
        callsign: existing.callsign,
        playerLoadout: JSON.parse(existing.playerLoadoutJson),
        wingmenLoadouts: JSON.parse(existing.wingmenLoadoutsJson),
        missionsPlayed: existing.missionsPlayed,
        missionsWon: existing.missionsWon,
        totalKills: existing.totalKills,
      });
      if (parsed.success) {
        return parsed.data;
      }
    } catch {
      // Fall through to recreate valid default profile if JSON was corrupted
    }
  }

  const fallback = createDefaultProfile(cleanId);
  return saveProfile(fallback);
}

export function saveProfile(profile: PilotProfile): PilotProfile {
  const database = ensureDatabase();
  const validated = PilotProfileSchema.parse(profile);
  const now = Date.now();

  database
    .insert(pilotProfiles)
    .values({
      id: validated.id,
      callsign: validated.callsign,
      playerLoadoutJson: JSON.stringify(validated.playerLoadout),
      wingmenLoadoutsJson: JSON.stringify(validated.wingmenLoadouts),
      missionsPlayed: validated.missionsPlayed,
      missionsWon: validated.missionsWon,
      totalKills: validated.totalKills,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: pilotProfiles.id,
      set: {
        callsign: validated.callsign,
        playerLoadoutJson: JSON.stringify(validated.playerLoadout),
        wingmenLoadoutsJson: JSON.stringify(validated.wingmenLoadouts),
        missionsPlayed: validated.missionsPlayed,
        missionsWon: validated.missionsWon,
        totalKills: validated.totalKills,
        updatedAt: now,
      },
    })
    .run();

  return validated;
}

export function recordMissionHistory(entry: MissionHistoryInput): void {
  const database = ensureDatabase();
  const validated = MissionHistoryInputSchema.parse(entry);

  database
    .insert(missionHistory)
    .values({
      roomCode: validated.roomCode,
      mapId: validated.mapId,
      victory: validated.victory ? 1 : 0,
      durationSec: Math.round(validated.durationSec),
      kills: validated.kills,
      relaysDestroyed: validated.relaysDestroyed,
      createdAt: Date.now(),
    })
    .run();
}

export function getMissionHistory(limit = 20): MissionHistoryRow[] {
  const database = ensureDatabase();
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));

  const rows = database
    .select()
    .from(missionHistory)
    .orderBy(desc(missionHistory.createdAt), desc(missionHistory.id))
    .limit(safeLimit)
    .all();

  return rows.map((row) => ({
    id: row.id,
    roomCode: row.roomCode,
    mapId: row.mapId,
    victory: row.victory !== 0,
    durationSec: row.durationSec,
    kills: row.kills,
    relaysDestroyed: row.relaysDestroyed,
    createdAt: row.createdAt,
  }));
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...CORS_HEADERS,
    },
  });
}

export async function handleApiRequest(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  const { pathname } = url;

  if (!pathname.startsWith('/api/')) {
    return null;
  }

  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: CORS_HEADERS,
    });
  }

  ensureDatabase();

  try {
    if (req.method === 'GET' && pathname === '/api/health') {
      return jsonResponse({
        ok: true,
        service: 'iron-vanguard',
        timestamp: Date.now(),
      });
    }

    const profileMatch = pathname.match(/^\/api\/profiles\/([^/]+)$/);
    if (profileMatch) {
      const profileId = decodeURIComponent(profileMatch[1]!);

      if (req.method === 'GET') {
        const profile = getOrCreateProfile(profileId);
        return jsonResponse(profile, 200);
      }

      if (req.method === 'PUT') {
        let rawBody: unknown;
        try {
          rawBody = await req.json();
        } catch {
          return jsonResponse({ error: 'Invalid JSON payload' }, 400);
        }

        const candidate =
          rawBody && typeof rawBody === 'object'
            ? { ...(rawBody as Record<string, unknown>), id: profileId }
            : rawBody;

        const parsed = PilotProfileSchema.safeParse(candidate);
        if (!parsed.success) {
          return jsonResponse(
            {
              error: 'Validation failed',
              issues: parsed.error.issues,
            },
            400
          );
        }

        const saved = saveProfile(parsed.data);
        return jsonResponse(saved, 200);
      }
    }

    if (pathname === '/api/missions') {
      if (req.method === 'GET') {
        const limitParam = url.searchParams.get('limit');
        const parsedLimit = limitParam ? Number(limitParam) : 20;
        const limit = Number.isFinite(parsedLimit) ? parsedLimit : 20;
        return jsonResponse({ missions: getMissionHistory(limit) }, 200);
      }

      if (req.method === 'POST') {
        let rawBody: unknown;
        try {
          rawBody = await req.json();
        } catch {
          return jsonResponse({ error: 'Invalid JSON payload' }, 400);
        }

        const parsed = MissionHistoryInputSchema.safeParse(rawBody);
        if (!parsed.success) {
          return jsonResponse(
            {
              error: 'Validation failed',
              issues: parsed.error.issues,
            },
            400
          );
        }

        recordMissionHistory(parsed.data);
        return jsonResponse({ ok: true }, 201);
      }
    }

    return jsonResponse({ error: 'Not Found' }, 404);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    return jsonResponse({ error: message }, 500);
  }
}
