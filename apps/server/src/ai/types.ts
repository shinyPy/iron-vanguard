import type {
  CombatEvent,
  EnemyArchetype,
  EnemyEntity,
  InputMessage,
  MapLayout,
  MatchState,
} from '@iron-vanguard/shared';

export interface AiTickContext {
  state: MatchState;
  map: MapLayout;
  dt: number;
  submitMechInput: (mechId: string, input: InputMessage) => void;
  spawnEnemy: (archetype: EnemyArchetype, x: number, y: number) => EnemyEntity;
  fireEnemyWeapon: (enemy: EnemyEntity, angle: number) => void;
  emitCombatEvent: (event: CombatEvent) => void;
}
