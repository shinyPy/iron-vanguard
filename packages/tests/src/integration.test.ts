import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Client, type Room } from '@colyseus/sdk';
import {
  DEFAULT_MAP_ID,
  MatchState,
  MessageType,
  dist,
  getMapLayout,
  hasLineOfSight,
  normalize,
  segmentIntersectsAABB,
  type MapLayout,
  type MechEntity,
  type ObjectiveEntity,
  type PilotProfile,
} from '@iron-vanguard/shared';
import { startServer, type StartedGameServer } from '@iron-vanguard/server';
import {
  assertFiniteState,
  getEnemiesArray,
  getMechBySession,
  getMechsArray,
  getObjectivesArray,
  sendInput,
  sleep,
  waitForCondition,
  waitForState,
} from './helpers.js';

const TEST_PORT = 2599;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
const HTTP_URL = `http://127.0.0.1:${TEST_PORT}`;

/**
 * Computes a simple obstacle-avoiding movement vector toward (targetX, targetY)
 * for headless bot clients during the full-mission stability test.
 */
function steerToward(
  mech: MechEntity,
  targetX: number,
  targetY: number,
  map: MapLayout
): { moveX: number; moveY: number } {
  const dx = targetX - mech.x;
  const dy = targetY - mech.y;
  const d = Math.hypot(dx, dy);
  if (d < 8) return { moveX: 0, moveY: 0 };

  const baseAngle = Math.atan2(dy, dx);
  const probeDist = Math.min(90, d);
  const candidateOffsets = [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35, Math.PI / 2, -Math.PI / 2];

  for (const offset of candidateOffsets) {
    const angle = baseAngle + offset;
    const px = mech.x + Math.cos(angle) * probeDist;
    const py = mech.y + Math.sin(angle) * probeDist;
    if (px < 40 || px > map.width - 40 || py < 40 || py > map.height - 40) {
      continue;
    }
    let blocked = false;
    for (const obs of map.obstacles) {
      // Inflate obstacle slightly by mech radius
      const pad = mech.radius + 8;
      if (
        segmentIntersectsAABB(mech.x, mech.y, px, py, {
          x: obs.x - pad,
          y: obs.y - pad,
          width: obs.width + pad * 2,
          height: obs.height + pad * 2,
        })
      ) {
        blocked = true;
        break;
      }
    }
    if (!blocked) {
      const dir = normalize(Math.cos(angle), Math.sin(angle));
      return { moveX: dir.x, moveY: dir.y };
    }
  }

  const fallback = normalize(dx, dy);
  return { moveX: fallback.x, moveY: fallback.y };
}

describe('Iron Vanguard Integration Suite', () => {
  let started: StartedGameServer;
  const unhandledRejections: unknown[] = [];

  const onUnhandledRejection = (reason: unknown) => {
    unhandledRejections.push(reason);
  };

  beforeAll(async () => {
    process.on('unhandledRejection', onUnhandledRejection);
    started = await startServer(TEST_PORT, {
      dbPath: ':memory:',
      greet: false,
      gracefullyShutdown: false,
    });
  });

  afterAll(async () => {
    process.off('unhandledRejection', onUnhandledRejection);
    if (started) {
      await started.shutdown();
    }
  });

  test('1. Solo Mode & Tactical Ping Test', async () => {
    const client = new Client(WS_URL);
    const room: Room<any, MatchState> = await client.create<MatchState>(
      'mission',
      {
        solo: true,
        callsign: 'SOLO-LEAD',
      },
      MatchState
    );
    room.onMessage(MessageType.COMBAT_EVENT, () => {});

    try {
      // If server didn't auto-start in solo mode, trigger START_MATCH
      await waitForState(room, (s) => s.mechs.size === 4, 5000, '4 squad mechs');
      if (room.state.phase === 'lobby') {
        room.send(MessageType.START_MATCH, {});
      }
      await waitForState(
        room,
        (s) => s.phase === 'active' && s.tick >= 2,
        5000,
        'active solo match'
      );

      const mechs = getMechsArray(room.state);
      expect(mechs.length).toBe(4);

      const humans = mechs.filter((m) => !m.isAi);
      const aiWingmen = mechs.filter((m) => m.isAi);
      expect(humans.length).toBe(1);
      expect(aiWingmen.length).toBe(3);
      expect(humans[0]!.sessionId).toBe(room.sessionId);

      // Record initial distances of the 3 AI wingmen to (900, 1200)
      const targetX = 900;
      const targetY = 1200;
      const initialDistances = new Map<string, number>();
      for (const ai of aiWingmen) {
        initialDistances.set(ai.id, dist(ai.x, ai.y, targetX, targetY));
      }

      // Send tactical HOLD ping
      room.send(MessageType.TACTICAL_PING, {
        type: 'HOLD',
        x: targetX,
        y: targetY,
      });

      // Wait for AI wingmen to transition to HOLD state
      await waitForState(
        room,
        (s) => {
          const ais = getMechsArray(s).filter((m) => m.isAi);
          return ais.length === 3 && ais.every((m) => m.aiState === 'HOLD');
        },
        2000,
        'AI wingmen entering HOLD state'
      );

      // Let simulation run ~1.8 seconds so wingmen maneuver toward the HOLD point
      await sleep(1800);

      assertFiniteState(room.state);

      let movedCloserCount = 0;
      for (const ai of getMechsArray(room.state).filter((m) => m.isAi)) {
        expect(ai.aiState).toBe('HOLD');
        const beforeDist = initialDistances.get(ai.id)!;
        const afterDist = dist(ai.x, ai.y, targetX, targetY);
        if (afterDist < beforeDist - 25) {
          movedCloserCount += 1;
        }
      }
      expect(movedCloserCount).toBe(3);
    } finally {
      await room.leave(true);
    }
  }, 15000);

  test('2. Co-Op & Mid-Match AI Takeover Test', async () => {
    const roomCode = 'COOP42';
    const clients = Array.from({ length: 4 }, () => new Client(WS_URL));
    const rooms: Room<any, MatchState>[] = [];

    try {
      // Host creates the room with shared roomCode, 3 peers join via same roomCode
      const hostRoom = await clients[0]!.create<MatchState>(
        'mission',
        { roomCode, callsign: 'COOP-1' },
        MatchState
      );
      hostRoom.onMessage(MessageType.COMBAT_EVENT, () => {});
      rooms.push(hostRoom);

      for (let i = 1; i < 4; i++) {
        const joined = await clients[i]!.joinOrCreate<MatchState>(
          'mission',
          { roomCode, callsign: `COOP-${i + 1}` },
          MatchState
        );
        joined.onMessage(MessageType.COMBAT_EVENT, () => {});
        rooms.push(joined);
      }

      // Confirm all 4 joined the exact same room instance
      for (const r of rooms) {
        expect(r.roomId).toBe(hostRoom.roomId);
      }

      // Verify all 4 mechs are human-controlled
      await waitForState(
        hostRoom,
        (s) => {
          const list = getMechsArray(s);
          return list.length === 4 && list.every((m) => !m.isAi && m.sessionId !== '');
        },
        5000,
        '4 human mechs in co-op lobby'
      );

      // Start the match
      hostRoom.send(MessageType.START_MATCH, {});
      await waitForState(
        hostRoom,
        (s) => s.phase === 'active' && s.tick >= 2,
        5000,
        'co-op match active'
      );

      // All 4 clients send movement + primaryFire inputs
      for (let i = 0; i < rooms.length; i++) {
        sendInput(rooms[i]!, {
          seq: 1,
          moveX: i % 2 === 0 ? 0.5 : -0.5,
          moveY: -1,
          aimAngle: -Math.PI / 2,
          primaryFire: true,
        });
      }

      await sleep(200);
      assertFiniteState(hostRoom.state);

      // Identify client 3's mech before abrupt disconnect
      const droppingRoom = rooms[3]!;
      const droppedSessionId = droppingRoom.sessionId;
      const droppedMechBefore = getMechBySession(hostRoom.state, droppedSessionId);
      expect(droppedMechBefore).toBeDefined();
      const droppedMechId = droppedMechBefore!.id;
      expect(droppedMechBefore!.isAi).toBe(false);

      // Disable SDK auto-reconnect and abruptly drop the connection (unconsented)
      droppingRoom.reconnection.enabled = false;
      const dropStart = Date.now();
      await droppingRoom.leave(false);

      // Verify within 1-2 ticks (~150-300ms) the mech transitions to AI with empty sessionId
      await waitForCondition(
        () => {
          const mech = hostRoom.state.mechs.get(droppedMechId);
          return Boolean(mech && mech.isAi === true && mech.sessionId === '');
        },
        600,
        20,
        'seamless AI takeover on abrupt disconnect'
      );

      const takeoverMs = Date.now() - dropStart;
      expect(takeoverMs).toBeLessThan(600);

      // Keep simulation ticking briefly and verify the AI-controlled mech stays alive & active
      await sleep(300);
      const takenOverMech = hostRoom.state.mechs.get(droppedMechId);
      expect(takenOverMech).toBeDefined();
      expect(takenOverMech!.isAi).toBe(true);
      expect(takenOverMech!.sessionId).toBe('');
      expect(takenOverMech!.alive).toBe(true);
      expect(hostRoom.state.mechs.size).toBe(4);
      assertFiniteState(hostRoom.state);
      expect(unhandledRejections.length).toBe(0);
    } finally {
      for (const r of rooms) {
        try {
          r.reconnection.enabled = false;
          await r.leave(true);
        } catch {
          // Already disconnected
        }
      }
    }
  }, 15000);

  test('3. Objective Loop & Stability / Load Test', async () => {
    const roomCode = 'OBJ999';
    const map = getMapLayout(DEFAULT_MAP_ID);
    const clients = Array.from({ length: 4 }, () => new Client(WS_URL));
    const rooms: Room<any, MatchState>[] = [];

    try {
      // Spawn a 4-bot squad armed with autocannons + overclock for rapid relay destruction
      const hostRoom = await clients[0]!.create<MatchState>(
        'mission',
        {
          roomCode,
          callsign: 'BOT-1',
          loadout: { chassis: 'flanker', weapon: 'autocannon', utility: 'overclock' },
        },
        MatchState
      );
      hostRoom.onMessage(MessageType.COMBAT_EVENT, () => {});
      rooms.push(hostRoom);

      for (let i = 1; i < 4; i++) {
        const r = await clients[i]!.joinOrCreate<MatchState>(
          'mission',
          {
            roomCode,
            callsign: `BOT-${i + 1}`,
            loadout: {
              chassis: i === 2 ? 'support' : 'flanker',
              weapon: 'autocannon',
              utility: i === 2 ? 'nano_pulse' : 'overclock',
            },
          },
          MatchState
        );
        r.onMessage(MessageType.COMBAT_EVENT, () => {});
        rooms.push(r);
      }

      await waitForState(
        hostRoom,
        (s) => s.mechs.size === 4 && getMechsArray(s).every((m) => !m.isAi),
        5000,
        '4 bot clients ready'
      );

      hostRoom.send(MessageType.START_MATCH, { mapId: DEFAULT_MAP_ID });
      await waitForState(
        hostRoom,
        (s) => s.phase === 'active',
        5000,
        'objective mission active'
      );

      // Drive the 4 headless bots at 20Hz through all 3 relay towers and into extraction
      let seq = 0;
      let sawEnemies = false;
      let sawProjectiles = false;
      let reachedExtracting = false;
      let extractionProgressAdvanced = false;
      const startTime = Date.now();
      const maxRunMs = 28000;
      let extractingHoldStart = 0;

      while (Date.now() - startTime < maxRunMs) {
        const state = hostRoom.state;
        assertFiniteState(state);

        if (state.enemies.size > 0) sawEnemies = true;
        if (state.projectiles.size > 0) sawProjectiles = true;
        if (state.phase === 'extracting') {
          reachedExtracting = true;
          if (state.extractionProgress > 0.5) {
            extractionProgressAdvanced = true;
            if (extractingHoldStart === 0) {
              extractingHoldStart = Date.now();
            }
            // Hold extraction under active combat for ~2.5s to stress test stability
            if (Date.now() - extractingHoldStart >= 2500) {
              break;
            }
          }
        }
        if (state.phase === 'victory') {
          reachedExtracting = true;
          extractionProgressAdvanced = true;
          break;
        }

        // Pick next active relay tower, or extraction zone once all relays are destroyed
        const objectives = getObjectivesArray(state);
        const activeRelays = objectives.filter(
          (o: ObjectiveEntity) => o.type === 'relay_tower' && o.status === 'active'
        );
        const extractionObj = objectives.find(
          (o: ObjectiveEntity) => o.type === 'extraction_zone'
        );

        const targetObj = activeRelays[0] ?? extractionObj;
        const enemies = getEnemiesArray(state).filter((e) => e.alive);

        seq += 1;
        for (const r of rooms) {
          const mech = getMechBySession(state, r.sessionId);
          if (!mech || !mech.alive) continue;

          let moveX = 0;
          let moveY = 0;
          let aimAngle = mech.aimAngle;
          let primaryFire = false;
          let dash = false;
          let secondaryAbility = false;

          if (targetObj) {
            const distToObj = dist(mech.x, mech.y, targetObj.x, targetObj.y);
            const hasLosToObj = hasLineOfSight(
              mech.x,
              mech.y,
              targetObj.x,
              targetObj.y,
              map.obstacles
            );

            if (targetObj.type === 'relay_tower') {
              // Move toward relay until well inside autocannon range with clear LOS
              if (distToObj > 220 || !hasLosToObj) {
                const steer = steerToward(mech, targetObj.x, targetObj.y, map);
                moveX = steer.moveX;
                moveY = steer.moveY;
                dash = distToObj > 320 && mech.dashCooldown <= 0;
              }
              if (hasLosToObj && distToObj <= 420) {
                aimAngle = Math.atan2(targetObj.y - mech.y, targetObj.x - mech.x);
                primaryFire = true;
                secondaryAbility = mech.abilityCooldown <= 0;
              } else if (enemies.length > 0) {
                // Shoot nearest enemy with LOS while traveling
                const nearestEnemy = enemies
                  .slice()
                  .sort(
                    (a, b) =>
                      dist(mech.x, mech.y, a.x, a.y) - dist(mech.x, mech.y, b.x, b.y)
                  )[0];
                if (
                  nearestEnemy &&
                  dist(mech.x, mech.y, nearestEnemy.x, nearestEnemy.y) < 420
                ) {
                  aimAngle = Math.atan2(
                    nearestEnemy.y - mech.y,
                    nearestEnemy.x - mech.x
                  );
                  primaryFire = true;
                }
              }
            } else {
              // Extraction zone: move inside the pad and fire at incoming enemies
              if (distToObj > targetObj.radius * 0.55) {
                const steer = steerToward(mech, targetObj.x, targetObj.y, map);
                moveX = steer.moveX;
                moveY = steer.moveY;
                dash = distToObj > 260 && mech.dashCooldown <= 0;
              }
              if (enemies.length > 0) {
                const nearestEnemy = enemies
                  .slice()
                  .sort(
                    (a, b) =>
                      dist(mech.x, mech.y, a.x, a.y) - dist(mech.x, mech.y, b.x, b.y)
                  )[0];
                if (nearestEnemy) {
                  aimAngle = Math.atan2(
                    nearestEnemy.y - mech.y,
                    nearestEnemy.x - mech.x
                  );
                  primaryFire = true;
                  secondaryAbility = mech.abilityCooldown <= 0;
                }
              }
            }
          }

          sendInput(r, {
            seq,
            moveX,
            moveY,
            aimAngle,
            primaryFire,
            dash,
            secondaryAbility,
          });
        }

        await sleep(50);
      }

      assertFiniteState(hostRoom.state);
      expect(sawEnemies).toBe(true);
      expect(sawProjectiles).toBe(true);
      expect(hostRoom.state.relaysDestroyed).toBe(3);
      expect(reachedExtracting).toBe(true);
      expect(extractionProgressAdvanced).toBe(true);
      expect(unhandledRejections.length).toBe(0);
    } finally {
      for (const r of rooms) {
        try {
          r.reconnection.enabled = false;
          await r.leave(true);
        } catch {
          // Ignore already closed
        }
      }
    }
  }, 35000);

  test('4. REST API Persistence Test (/api/health & /api/profiles/:id)', async () => {
    // GET /api/health
    const healthRes = await fetch(`${HTTP_URL}/api/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      ok: boolean;
      service: string;
      timestamp: number;
    };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.service).toBe('iron-vanguard');

    // PUT /api/profiles/test-pilot
    const payload: PilotProfile = {
      id: 'test-pilot',
      callsign: 'IRON-TESTER',
      playerLoadout: {
        chassis: 'sniper',
        weapon: 'railgun',
        utility: 'overclock',
      },
      wingmenLoadouts: [
        {
          callsign: 'BASTION-1',
          chassis: 'tank',
          weapon: 'autocannon',
          utility: 'aegis_shield',
        },
        {
          callsign: 'MEDIC-2',
          chassis: 'support',
          weapon: 'repair_beam',
          utility: 'nano_pulse',
        },
        {
          callsign: 'STRIKER-3',
          chassis: 'flanker',
          weapon: 'plasma_shotgun',
          utility: 'emp_blast',
        },
      ],
      missionsPlayed: 5,
      missionsWon: 4,
      totalKills: 128,
    };

    const putRes = await fetch(`${HTTP_URL}/api/profiles/test-pilot`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(putRes.status).toBe(200);
    const putJson = (await putRes.json()) as PilotProfile;
    expect(putJson.id).toBe('test-pilot');
    expect(putJson.callsign).toBe('IRON-TESTER');
    expect(putJson.playerLoadout.chassis).toBe('sniper');
    expect(putJson.wingmenLoadouts.length).toBe(3);

    // GET /api/profiles/test-pilot
    const getRes = await fetch(`${HTTP_URL}/api/profiles/test-pilot`);
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as PilotProfile;
    expect(getJson).toEqual(payload);
  });
});
