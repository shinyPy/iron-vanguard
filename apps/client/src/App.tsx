import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Room } from '@colyseus/sdk';
import {
  DEFAULT_MAP_ID,
  MessageType,
  type MatchState,
  type PilotProfile,
} from '@iron-vanguard/shared';
import { GameClient, GameViewport } from './game/index.js';
import { MainMenu } from './ui/MainMenu.js';
import { MechGarage, type SlotTab } from './ui/MechGarage.js';
import { LobbyScreen } from './ui/LobbyScreen.js';
import { HudOverlay } from './ui/HudOverlay.js';
import {
  getOrCreatePilotId,
  loadPilotProfile,
  postMissionHistory,
  readCachedProfile,
  savePilotProfile,
} from './ui/utils.js';

type AppScreen = 'menu' | 'garage' | 'lobby' | 'game';

export const App: React.FC = () => {
  const pilotId = useMemo(() => getOrCreatePilotId(), []);
  const gameClient = useMemo(() => new GameClient(), []);

  const [screen, setScreen] = useState<AppScreen>('menu');
  const [garageInitialSlot, setGarageInitialSlot] = useState<SlotTab>(0);
  const [profile, setProfile] = useState<PilotProfile>(() =>
    readCachedProfile(pilotId)
  );
  const [profileSource, setProfileSource] = useState<'server' | 'local'>('local');
  const [room, setRoom] = useState<Room<MatchState> | null>(null);
  const [muted, setMuted] = useState(false);
  const [busyAction, setBusyAction] = useState<'solo' | 'create' | 'join' | null>(
    null
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const recordedMatchRef = useRef<string | null>(null);
  const profileRef = useRef(profile);
  profileRef.current = profile;

  // Load pilot profile from server (with localStorage fallback)
  useEffect(() => {
    let active = true;
    loadPilotProfile(pilotId).then(({ profile: loaded, source }) => {
      if (!active) return;
      setProfile(loaded);
      setProfileSource(source);
    });
    return () => {
      active = false;
    };
  }, [pilotId]);

  // Monitor active room phase transitions & unexpected disconnect
  useEffect(() => {
    if (!room) return;

    const handleState = (state: MatchState | undefined) => {
      if (!state) return;
      if (state.phase && state.phase !== 'lobby') {
        setScreen((prev) => (prev === 'lobby' ? 'game' : prev));
      }

      if (
        (state.phase === 'victory' || state.phase === 'defeat') &&
        recordedMatchRef.current !== room.roomId
      ) {
        recordedMatchRef.current = room.roomId;

        let localKills = 0;
        let totalSquadKills = 0;
        state.mechs?.forEach((m) => {
          totalSquadKills += m.kills ?? 0;
          if (m.sessionId === room.sessionId) {
            localKills = m.kills ?? 0;
          }
        });

        const victory = state.phase === 'victory';
        const current = profileRef.current;
        const updatedProfile: PilotProfile = {
          ...current,
          missionsPlayed: current.missionsPlayed + 1,
          missionsWon: current.missionsWon + (victory ? 1 : 0),
          totalKills: current.totalKills + localKills,
        };

        setProfile(updatedProfile);
        void savePilotProfile(updatedProfile).then(({ profile: saved, source }) => {
          setProfile(saved);
          setProfileSource(source);
        });

        void postMissionHistory({
          roomCode: state.roomCode || room.roomId,
          mapId: state.mapId || DEFAULT_MAP_ID,
          victory,
          durationSec: Math.round(state.elapsedTime ?? 0),
          kills: totalSquadKills,
          relaysDestroyed: state.relaysDestroyed ?? 0,
        });
      }
    };

    if (room.state) {
      handleState(room.state);
    }

    const handleLeave = () => {
      setRoom((current) => (current === room ? null : current));
      setScreen((prev) => (prev === 'lobby' || prev === 'game' ? 'menu' : prev));
    };

    room.onStateChange(handleState);
    room.onLeave(handleLeave);

    return () => {
      room.onStateChange.remove(handleState);
      room.onLeave.remove(handleLeave);
    };
  }, [room]);

  const leaveActiveRoom = useCallback(async () => {
    if (room) {
      try {
        await room.leave(true);
      } catch {
        // Ignore leave errors if already disconnected
      }
    }
    setRoom(null);
    recordedMatchRef.current = null;
    setScreen('menu');
  }, [room]);

  const deploySoloWithProfile = useCallback(
    async (activeProfile: PilotProfile) => {
      setErrorMessage(null);
      setBusyAction('solo');
      try {
        const joined = await gameClient.connectSolo({
          callsign: activeProfile.callsign,
          loadout: activeProfile.playerLoadout,
          wingmenLoadouts: activeProfile.wingmenLoadouts,
          mapId: DEFAULT_MAP_ID,
        });
        recordedMatchRef.current = null;
        setRoom(joined);
        setScreen('game');
        if (!joined.state || joined.state.phase === 'lobby') {
          joined.send(MessageType.START_MATCH, { mapId: DEFAULT_MAP_ID });
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Unable to reach game server.';
        setErrorMessage(`Solo deployment failed: ${msg}`);
        setScreen('menu');
      } finally {
        setBusyAction(null);
      }
    },
    [gameClient]
  );

  const handleQuickSoloDeploy = useCallback(() => {
    void deploySoloWithProfile(profileRef.current);
  }, [deploySoloWithProfile]);

  const handleCreateCoopLobby = useCallback(async () => {
    setErrorMessage(null);
    setBusyAction('create');
    try {
      const current = profileRef.current;
      const created = await gameClient.createCoopRoom({
        callsign: current.callsign,
        loadout: current.playerLoadout,
        wingmenLoadouts: current.wingmenLoadouts,
        mapId: DEFAULT_MAP_ID,
      });
      recordedMatchRef.current = null;
      setRoom(created);
      setScreen('lobby');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to create co-op lobby.';
      setErrorMessage(`Lobby creation failed: ${msg}`);
    } finally {
      setBusyAction(null);
    }
  }, [gameClient]);

  const handleJoinCoopLobby = useCallback(
    async (roomCode: string) => {
      setErrorMessage(null);
      setBusyAction('join');
      try {
        const current = profileRef.current;
        const joined = await gameClient.joinRoomByCode(roomCode, {
          callsign: current.callsign,
          loadout: current.playerLoadout,
        });
        recordedMatchRef.current = null;
        setRoom(joined);
        if (joined.state && joined.state.phase !== 'lobby') {
          setScreen('game');
        } else {
          setScreen('lobby');
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Room not found or squad is full.';
        setErrorMessage(`Failed to join room ${roomCode}: ${msg}`);
      } finally {
        setBusyAction(null);
      }
    },
    [gameClient]
  );

  const handleSaveGarageProfile = useCallback(
    async (updated: PilotProfile): Promise<'server' | 'local'> => {
      const { profile: saved, source } = await savePilotProfile(updated);
      setProfile(saved);
      setProfileSource(source);
      return source;
    },
    []
  );

  const handleUpdateCallsign = useCallback((nextCallsign: string) => {
    const updated: PilotProfile = {
      ...profileRef.current,
      callsign: nextCallsign,
    };
    setProfile(updated);
    void savePilotProfile(updated).then(({ profile: saved, source }) => {
      setProfile(saved);
      setProfileSource(source);
    });
  }, []);

  if (screen === 'garage') {
    return (
      <MechGarage
        profile={profile}
        initialSlot={garageInitialSlot}
        onSaveProfile={handleSaveGarageProfile}
        onDeploySolo={(updated) => {
          void deploySoloWithProfile(updated);
        }}
        onBack={() => setScreen('menu')}
      />
    );
  }

  if (screen === 'lobby' && room) {
    return (
      <LobbyScreen
        room={room}
        localSessionId={room.sessionId}
        onLeaveLobby={() => {
          void leaveActiveRoom();
        }}
      />
    );
  }

  if (screen === 'game' && room) {
    return (
      <div className="relative h-full w-full overflow-hidden bg-[#0a0d10]">
        <GameViewport
          room={room}
          localSessionId={room.sessionId}
          muted={muted}
          onExitToMenu={() => {
            void leaveActiveRoom();
          }}
        />
        <HudOverlay
          room={room}
          localSessionId={room.sessionId}
          muted={muted}
          onToggleMute={() => setMuted((m) => !m)}
          onExitToMenu={() => {
            void leaveActiveRoom();
          }}
        />
      </div>
    );
  }

  return (
    <MainMenu
      profile={profile}
      profileSource={profileSource}
      busyAction={busyAction}
      errorMessage={errorMessage}
      onQuickSoloDeploy={handleQuickSoloDeploy}
      onCreateCoopLobby={() => {
        void handleCreateCoopLobby();
      }}
      onJoinCoopLobby={(code) => {
        void handleJoinCoopLobby(code);
      }}
      onOpenGarage={(slot = 0) => {
        setErrorMessage(null);
        setGarageInitialSlot(slot);
        setScreen('garage');
      }}
      onUpdateCallsign={handleUpdateCallsign}
    />
  );
};

export default App;
