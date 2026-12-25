import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const pilotProfiles = sqliteTable('pilot_profiles', {
  id: text('id').primaryKey(),
  callsign: text('callsign').notNull(),
  playerLoadoutJson: text('player_loadout_json').notNull(),
  wingmenLoadoutsJson: text('wingmen_loadouts_json').notNull(),
  missionsPlayed: integer('missions_played').notNull().default(0),
  missionsWon: integer('missions_won').notNull().default(0),
  totalKills: integer('total_kills').notNull().default(0),
  updatedAt: integer('updated_at').notNull(),
});

export const missionHistory = sqliteTable('mission_history', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  roomCode: text('room_code').notNull(),
  mapId: text('map_id').notNull(),
  victory: integer('victory').notNull().default(0),
  durationSec: integer('duration_sec').notNull().default(0),
  kills: integer('kills').notNull().default(0),
  relaysDestroyed: integer('relays_destroyed').notNull().default(0),
  createdAt: integer('created_at').notNull(),
});

export type PilotProfileRecord = typeof pilotProfiles.$inferSelect;
export type MissionHistoryRecord = typeof missionHistory.$inferSelect;
