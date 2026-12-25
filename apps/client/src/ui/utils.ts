import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import {
  DEFAULT_AI_CALLSIGNS,
  DEFAULT_SQUAD_LOADOUTS,
  PilotProfileSchema,
  type PilotProfile,
} from '@iron-vanguard/shared';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

const PROFILE_STORAGE_KEY = 'iron_vanguard_pilot_profile_v1';
const PILOT_ID_STORAGE_KEY = 'iron_vanguard_pilot_id_v1';

export function getApiBaseUrl(): string {
  const envUrl = (
    import.meta as unknown as { env?: Record<string, string | undefined> }
  ).env?.VITE_API_URL;
  if (envUrl && envUrl.trim().length > 0) {
    return envUrl.replace(/\/$/, '');
  }
  const hostname =
    typeof window !== 'undefined' && window.location.hostname
      ? window.location.hostname
      : 'localhost';
  return `http://${hostname}:2567`;
}

export function getOrCreatePilotId(): string {
  try {
    const existing = localStorage.getItem(PILOT_ID_STORAGE_KEY);
    if (existing && existing.trim().length > 0) {
      return existing;
    }
    const generated = `pilot-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(PILOT_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return 'local-pilot';
  }
}

export function createDefaultPilotProfile(id: string): PilotProfile {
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

export function readCachedProfile(id: string): PilotProfile {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (raw) {
      const parsed = PilotProfileSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        return parsed.data;
      }
    }
  } catch {
    // Ignore storage errors
  }
  return createDefaultPilotProfile(id);
}

export function writeCachedProfile(profile: PilotProfile): void {
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage errors
  }
}

export async function loadPilotProfile(id: string): Promise<{
  profile: PilotProfile;
  source: 'server' | 'local';
}> {
  try {
    const res = await fetch(`${getApiBaseUrl()}/api/profiles/${encodeURIComponent(id)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const json: unknown = await res.json();
      const parsed = PilotProfileSchema.safeParse(json);
      if (parsed.success) {
        writeCachedProfile(parsed.data);
        return { profile: parsed.data, source: 'server' };
      }
    }
  } catch {
    // Fall back to local cache when offline or server not ready
  }
  return { profile: readCachedProfile(id), source: 'local' };
}

export async function savePilotProfile(profile: PilotProfile): Promise<{
  profile: PilotProfile;
  source: 'server' | 'local';
}> {
  const validated = PilotProfileSchema.parse(profile);
  writeCachedProfile(validated);

  try {
    const res = await fetch(
      `${getApiBaseUrl()}/api/profiles/${encodeURIComponent(validated.id)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validated),
      }
    );
    if (res.ok) {
      const json: unknown = await res.json();
      const parsed = PilotProfileSchema.safeParse(json);
      if (parsed.success) {
        writeCachedProfile(parsed.data);
        return { profile: parsed.data, source: 'server' };
      }
    }
  } catch {
    // Saved locally as fallback
  }

  return { profile: validated, source: 'local' };
}

export async function postMissionHistory(entry: {
  roomCode: string;
  mapId: string;
  victory: boolean;
  durationSec: number;
  kills: number;
  relaysDestroyed: number;
}): Promise<void> {
  try {
    await fetch(`${getApiBaseUrl()}/api/missions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
  } catch {
    // Best-effort telemetry upload
  }
}

export function hexNumberToCss(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}
