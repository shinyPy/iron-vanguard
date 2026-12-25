import { Client, type Room } from '@colyseus/sdk';
import {
  DEFAULT_MAP_ID,
  MatchState,
  type ChassisId,
  type LoadoutPreset,
  type UtilityId,
  type WeaponId,
} from '@iron-vanguard/shared';

export interface WingmanLoadoutOption {
  callsign: string;
  chassis: ChassisId;
  weapon: WeaponId;
  utility: UtilityId;
}

export interface ConnectSoloOptions {
  callsign: string;
  loadout: LoadoutPreset;
  wingmenLoadouts?: WingmanLoadoutOption[];
  mapId?: string;
}

export interface CreateCoopRoomOptions {
  callsign: string;
  loadout: LoadoutPreset;
  wingmenLoadouts?: WingmanLoadoutOption[];
  mapId?: string;
}

export interface JoinRoomByCodeOptions {
  callsign: string;
  loadout: LoadoutPreset;
}

function resolveDefaultWsUrl(): string {
  const envUrl = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_WS_URL;
  if (envUrl && envUrl.trim().length > 0) {
    return envUrl.trim();
  }
  if (typeof window !== 'undefined' && window.location?.hostname) {
    return `ws://${window.location.hostname}:2567`;
  }
  return 'ws://localhost:2567';
}

function waitForInitialState(
  room: Room<MatchState>,
  timeoutMs = 3000
): Promise<Room<MatchState>> {
  const state = room.state as Partial<MatchState> | undefined;
  if (state && state.roomCode && typeof state.mechs?.forEach === 'function') {
    return Promise.resolve(room);
  }

  return new Promise<Room<MatchState>>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(room);
    };

    const timer = setTimeout(finish, timeoutMs);
    room.onStateChange.once(() => {
      finish();
    });
    room.onLeave.once(() => {
      finish();
    });
  });
}

export class GameClient {
  readonly endpoint: string;
  private readonly client: Client;

  constructor(endpoint?: string) {
    this.endpoint = endpoint ?? resolveDefaultWsUrl();
    this.client = new Client(this.endpoint);
  }

  async connectSolo(opts: ConnectSoloOptions): Promise<Room<MatchState>> {
    const room = await this.client.create<MatchState>(
      'mission',
      {
        solo: true,
        callsign: opts.callsign,
        loadout: opts.loadout,
        wingmenLoadouts: opts.wingmenLoadouts,
        mapId: opts.mapId ?? DEFAULT_MAP_ID,
      },
      MatchState
    );
    return waitForInitialState(room as unknown as Room<MatchState>);
  }

  async createCoopRoom(opts: CreateCoopRoomOptions): Promise<Room<MatchState>> {
    const room = await this.client.create<MatchState>(
      'mission',
      {
        solo: false,
        callsign: opts.callsign,
        loadout: opts.loadout,
        wingmenLoadouts: opts.wingmenLoadouts,
        mapId: opts.mapId ?? DEFAULT_MAP_ID,
      },
      MatchState
    );
    return waitForInitialState(room as unknown as Room<MatchState>);
  }

  async joinRoomByCode(
    roomCode: string,
    opts: JoinRoomByCodeOptions
  ): Promise<Room<MatchState>> {
    const cleaned = roomCode.trim();
    const normalizedCode = cleaned.toUpperCase();
    if (!normalizedCode) {
      throw new Error('Room code is required.');
    }

    try {
      const room = await this.client.join<MatchState>(
        'mission',
        {
          roomCode: normalizedCode,
          callsign: opts.callsign,
          loadout: opts.loadout,
        },
        MatchState
      );
      return waitForInitialState(room as unknown as Room<MatchState>);
    } catch (primaryError) {
      // Fallback: allow joining directly by Colyseus roomId if user pasted raw ID
      try {
        const room = await this.client.joinById<MatchState>(
          cleaned,
          {
            callsign: opts.callsign,
            loadout: opts.loadout,
          },
          MatchState
        );
        return waitForInitialState(room as unknown as Room<MatchState>);
      } catch {
        throw primaryError;
      }
    }
  }

  async reconnect(reconnectionToken: string): Promise<Room<MatchState>> {
    const room = await this.client.reconnect<MatchState>(reconnectionToken, MatchState);
    return waitForInitialState(room as unknown as Room<MatchState>);
  }
}
