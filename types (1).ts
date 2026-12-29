import {
  BiomeId,
  EnemyEntity,
  GameMode,
  PlayerState,
  TileId,
  WorldProp,
} from '../game/types';

/**
 * Minimal read-only observation adapter returned by WildreachEngine.getWildAIAdapter().
 * Only observes player actions and collects gameplay learning data.
 */
export interface WildAIAdapter {
  getMode(): GameMode;
  getSeed(): number;
  getDay(): number;
  getBiome(): BiomeId;
  getPlayer(): Readonly<PlayerState>;
  getProps(): readonly WorldProp[];
  getEnemies(): readonly EnemyEntity[];
  getWorldSlot(): string;
  getNightDarkness(): number;
  setPlayerEventHook(hook: ((evt: WildAIPlayerEvent) => void) | null): void;
}

export type WildAIPlayerEvent =
  | {
      type: 'craft';
      recipeId: string;
      outputId: string;
      outputCount: number;
      station?: 'workbench' | 'furnace' | 'campfire';
    }
  | {
      type: 'build';
      tx: number;
      ty: number;
      tileId: TileId;
      ok: boolean;
      reason?: string;
    }
  | {
      type: 'consume';
      itemId: string;
      hpBefore: number;
      hungerBefore: number;
      thirstBefore: number;
    }
  | {
      type: 'select_hotbar';
      index: number;
      itemId: string | null;
    }
  | {
      type: 'death';
      cause: string;
    };

export interface WildAIGameState {
  mode: GameMode;
  seed: number;
  day: number;
  nightDarkness: number;
  biome: BiomeId;
  player: {
    x: number;
    y: number;
    tx: number;
    ty: number;
    hp: number;
    maxHp: number;
    hunger: number;
    thirst: number;
    kills: number;
    blocksMined: number;
    equippedItemId: string | null;
  };
  nearbyEnemies: Array<{ id: number; kind: string; dist: number }>;
  nearbyProps: Array<{ id: number; kind: string; dist: number }>;
}

export type WildAILearningCategory =
  | 'gather'
  | 'craft'
  | 'build'
  | 'combat'
  | 'survival'
  | 'explore'
  | 'inventory'
  | 'encounter';

export interface WildAILearningContext {
  worldKey: string;
  biome: BiomeId;
  day: number;
  isNight: boolean;
  hpRatio: number;
  hunger: number;
  thirst: number;
  nearbyEnemies: number;
  equippedItemId: string | null;
  tx: number;
  ty: number;
}

export interface WildAILearningObservation {
  id: number;
  timestamp: number;
  source: 'player' | 'ai';
  category: WildAILearningCategory;
  action: string;
  outcome: 'success' | 'failure' | 'neutral';
  details: Record<string, string | number | boolean | null>;
  context: WildAILearningContext;
}

export interface WildAILearningStrategy {
  id: string;
  category: WildAILearningCategory;
  title: string;
  recommendation: string;
  confidence: number;
  sampleCount: number;
  updatedAt: number;
}

export interface WildAISurvivalProfile {
  healHpThreshold: number;
  eatHungerThreshold: number;
  drinkThirstThreshold: number;
  preferredHealItems: string[];
  preferredFoodItems: string[];
  preferredDrinkItems: string[];
  sampleCount: number;
}

export interface WildAIWorldLearningStat {
  worldKey: string;
  observationsCount: number;
  crafts: number;
  builds: number;
  gathers: number;
  kills: number;
  deaths: number;
  lastBiome: BiomeId;
  lastSeenAt: number;
}

export interface WildAILearningSnapshot {
  observing: boolean;
  storageKey: string;
  storageBytes: number;
  persisted: boolean;
  totalPlayerObservations: number;
  totalAiObservations: number;
  worldsSeenCount: number;
  currentWorldKey: string | null;
  influencesApplied: number;
  lastInfluence: { category: WildAILearningCategory; summary: string; timestamp: number } | null;
  lastAnalyzedAt: number | null;
  survivalProfile: WildAISurvivalProfile;
  strategies: WildAILearningStrategy[];
  topCrafts: Array<{ recipeId: string; outputId: string; count: number; score: number }>;
  topGatherProps: Array<{ propKind: string; count: number; topTool: string | null }>;
  topWeapons: Array<{ itemId: string; uses: number; kills: number; retreats: number; score: number }>;
  recentObservations: WildAILearningObservation[];
  worldStats: WildAIWorldLearningStat[];
}

export interface WildAIDiagnosticsSnapshot {
  observing: boolean;
  learning: WildAILearningSnapshot;
}
