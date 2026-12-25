import { z } from 'zod';
import {
  CHASSIS_IDS,
  PING_TYPES,
  UTILITY_IDS,
  WEAPON_IDS,
} from '../config/constants.js';

export const MessageType = {
  // Client -> Server
  INPUT: 'INPUT',
  TACTICAL_PING: 'TACTICAL_PING',
  LOADOUT_SELECT: 'LOADOUT_SELECT',
  START_MATCH: 'START_MATCH',

  // Server -> Client
  COMBAT_EVENT: 'COMBAT_EVENT',
} as const;

export type MessageTypeKey = (typeof MessageType)[keyof typeof MessageType];

export const InputMessageSchema = z.object({
  seq: z.number().int().nonnegative().optional().default(0),
  moveX: z.number().finite().min(-1).max(1),
  moveY: z.number().finite().min(-1).max(1),
  aimAngle: z.number().finite(),
  primaryFire: z.boolean(),
  secondaryAbility: z.boolean(),
  dash: z.boolean(),
});

export type InputMessage = z.infer<typeof InputMessageSchema>;

export const TacticalPingMessageSchema = z.object({
  type: z.enum(PING_TYPES),
  x: z.number().finite(),
  y: z.number().finite(),
  targetEntityId: z.string().max(64).optional(),
});

export type TacticalPingMessage = z.infer<typeof TacticalPingMessageSchema>;

export const LoadoutSelectMessageSchema = z.object({
  chassis: z.enum(CHASSIS_IDS),
  weapon: z.enum(WEAPON_IDS),
  utility: z.enum(UTILITY_IDS),
  callsign: z.string().trim().min(1).max(24).optional(),
  slotIndex: z.number().int().min(0).max(3).optional(),
});

export type LoadoutSelectMessage = z.infer<typeof LoadoutSelectMessageSchema>;

export const StartMatchMessageSchema = z.object({
  mapId: z.string().min(1).max(64).optional(),
});

export type StartMatchMessage = z.infer<typeof StartMatchMessageSchema>;

export const CombatEventSchema = z.object({
  kind: z.enum([
    'fire',
    'hit',
    'explosion',
    'heal',
    'dash',
    'ability',
    'ping',
    'relay_destroyed',
    'extraction_complete',
  ]),
  x: z.number().finite(),
  y: z.number().finite(),
  targetX: z.number().finite().optional(),
  targetY: z.number().finite().optional(),
  weaponId: z.string().optional(),
  entityId: z.string().optional(),
  value: z.number().finite().optional(),
});

export type CombatEvent = z.infer<typeof CombatEventSchema>;

export const PilotProfileSchema = z.object({
  id: z.string().min(1),
  callsign: z.string().trim().min(1).max(24),
  playerLoadout: z.object({
    chassis: z.enum(CHASSIS_IDS),
    weapon: z.enum(WEAPON_IDS),
    utility: z.enum(UTILITY_IDS),
  }),
  wingmenLoadouts: z
    .array(
      z.object({
        callsign: z.string().trim().min(1).max(24),
        chassis: z.enum(CHASSIS_IDS),
        weapon: z.enum(WEAPON_IDS),
        utility: z.enum(UTILITY_IDS),
      })
    )
    .length(3),
  missionsPlayed: z.number().int().nonnegative().default(0),
  missionsWon: z.number().int().nonnegative().default(0),
  totalKills: z.number().int().nonnegative().default(0),
});

export type PilotProfile = z.infer<typeof PilotProfileSchema>;
