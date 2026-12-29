import {
  AnimationState,
  ArmorTier,
  BgWallId,
  CharacterEquipment,
  ChestStorage,
  ClaimZone,
  EnemyEntity,
  FurnaceState,
  InventorySlot,
  TileId,
  ToolKind,
  WeatherKind,
} from './types';

export interface TileMutationPayload {
  tx: number;
  ty: number;
  tile: TileId;
  bgWall: BgWallId;
}

export interface PlayerSyncPayload {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  animState: AnimationState;
  animTime: number;
  aimAngle: number;
  actionType: string;
  actionProgress: number;
  bowCharge: number;
  hurtTimer: number;
  hp: number;
  maxHp: number;
  hotbarIndex: number;
  heldItemId: string;
  heldSpriteKey: string;
  equippedKind: ToolKind | '';
  headArmor: ArmorTier;
  chestArmor: ArmorTier;
  legsArmor: ArmorTier;
  inBush: boolean;
}

export interface InventorySyncPayload {
  name?: string;
  x: number;
  y: number;
  hp: number;
  hunger: number;
  thirst: number;
  level: number;
  xp: number;
  kills: number;
  hotbarIndex: number;
  equipment: CharacterEquipment;
  inventory: (InventorySlot | null)[];
}

export interface SavedPlayerRecord {
  playerId: string;
  name: string;
  x: number;
  y: number;
  hp: number;
  hunger: number;
  thirst: number;
  level: number;
  xp: number;
  kills: number;
  hotbarIndex: number;
  equipment: CharacterEquipment;
  inventory: (InventorySlot | null)[];
}

export interface ChestSyncPayload {
  key: string;
  label?: string;
  slots: (InventorySlot | null)[];
  deleted?: boolean;
}

export interface FurnaceSyncPayload {
  key: string;
  state?: FurnaceState;
  deleted?: boolean;
}

export interface ClaimSyncPayload {
  op: 'upsert' | 'delete';
  claim?: ClaimZone;
  id?: number;
}

export interface EnemyHitPayload {
  id: number;
  damage: number;
  kx: number;
  ky: number;
}

export interface ChunkDiscoveryPayload {
  cx: number;
  chests: ChestStorage[];
  enemies: EnemyEntity[];
}

export interface RemotePlayerState extends PlayerSyncPayload {
  sessionId: string;
  playerId: string;
  name: string;
  lastUpdatedAt: number;
}

export interface WorldInitSyncPayload {
  sessionId: string;
  playerId: string;
  seed: number;
  worldGenVersion: number;
  day: number;
  timeOfDay: number;
  weather: WeatherKind;
  isNewPlayer: boolean;
  playerRecord: SavedPlayerRecord;
  tileMutations: TileMutationPayload[];
  chests: ChestStorage[];
  furnaces: FurnaceState[];
  claims: ClaimZone[];
  enemies: EnemyEntity[];
}
