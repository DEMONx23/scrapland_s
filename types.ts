export type BiomeId = 'forest' | 'desert' | 'snow' | 'underground';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export type GameMode = 'TITLE' | 'PLAYING' | 'PAUSED' | 'GAME_OVER';

export type PanelId =
  | 'none'
  | 'inventory'
  | 'crafting'
  | 'building'
  | 'furnace'
  | 'chest'
  | 'map'
  | 'territory'
  | 'settings';

export type AnimationState =
  | 'idle'
  | 'walk'
  | 'run'
  | 'jump'
  | 'fall'
  | 'land'
  | 'mine'
  | 'chop'
  | 'melee'
  | 'bow'
  | 'gun'
  | 'throw'
  | 'hurt'
  | 'death'
  | 'climb'
  | 'build'
  | 'heal'
  | 'crouch'
  | 'reload';

export type ArmorTier = 'none' | 'leather' | 'iron' | 'frost' | 'obsidian';

export enum TileId {
  Air = 0,
  Grass = 1,
  Dirt = 2,
  Stone = 3,
  Sand = 4,
  Sandstone = 5,
  Snow = 6,
  Ice = 7,
  DeepRock = 10,
  OreCoal = 11,
  OreCopper = 12,
  OreIron = 13,
  OreGold = 14,
  OreCrystal = 15,
  Water = 16,
  Lava = 17,
  Platform = 18,
  // Building Foundations
  FoundationWood = 19,
  FoundationStone = 20,
  FoundationBrick = 21,
  FoundationMetal = 22,
  // Building Walls (solid foreground blocks or doors)
  WallWood = 23,
  WallStone = 24,
  WallBrick = 25,
  WallMetal = 26,
  // Floors & Ceilings
  FloorWood = 27,
  FloorStone = 28,
  CeilingWood = 29,
  CeilingStone = 30,
  // Doors, Windows, Stairs, Ladders
  DoorWoodClosed = 31,
  DoorWoodOpen = 32,
  DoorMetalClosed = 33,
  DoorMetalOpen = 34,
  WindowWood = 35,
  WindowStone = 36,
  StairsWood = 37,
  StairsStone = 38,
  Ladder = 39,
  // Stations & Furniture
  Chest = 40,
  Workbench = 41,
  Furnace = 42,
  Campfire = 43,
  Torch = 44,
  ClaimBeacon = 45,
  Spikes = 46,
  Turret = 47,
  OreSulfur = 48,
}

export enum BgWallId {
  None = 0,
  Dirt = 1,
  Stone = 2,
  Sandstone = 3,
  Ice = 4,
  DeepRock = 6,
  Wood = 7,
  StoneBrick = 8,
  Metal = 9,
}

export type PropKind =
  | 'pine_tree'
  | 'oak_tree'
  | 'bush'
  | 'berry_bush'
  | 'flower_gold'
  | 'flower_red'
  | 'tall_grass'
  | 'cactus'
  | 'dry_shrub'
  | 'desert_rock'
  | 'frozen_tree'
  | 'ice_crystal'
  | 'stalagmite'
  | 'stalactite'
  | 'glow_crystal'
  | 'cave_mushroom'
  | 'fallen_log'
  | 'forest_rock'
  | 'iron_ore_node'
  | 'sulfur_ore_node'
  | 'gold_ore_node'
  | 'copper_ore_node'
  | 'coal_ore_node'
  | 'loot_barrel'
  | 'mushroom'
  | 'dead_tree'
  | 'hospital_sign'
  | 'airport_radar'
  | 'harbor_crane'
  | 'big_bush'
  | 'hanging_vines'
  | 'hanging_grass';

export interface WorldProp {
  id: number;
  kind: PropKind;
  tx: number;
  ty: number; // ground tile y (prop grows upward from ty, or downward for stalactite)
  variant: number;
  scale: number;
  hp: number;
  maxHp: number;
  swayOffset: number;
  hitShake: number;
}

export interface WorldChunk {
  cx: number;
  tiles: Uint8Array;
  bgWalls: Uint8Array;
  variants: Uint8Array;
  explored: Uint8Array;
  surfaceY: Int16Array;
  modified: boolean;
}

export interface PublicZone {
  minTx: number;
  maxTx: number;
  minTy: number;
  maxTy: number;
  label: string;
}

export type ItemCategory =
  | 'tool'
  | 'weapon'
  | 'armor'
  | 'resource'
  | 'building'
  | 'consumable'
  | 'ammo'
  | 'station';

export type ItemRarity = 'common' | 'uncommon' | 'rare' | 'epic';

export type ToolKind =
  | 'pickaxe'
  | 'axe'
  | 'sword'
  | 'bow'
  | 'gun'
  | 'grenade'
  | 'upgrade';

export interface ItemDef {
  id: string;
  name: string;
  category: ItemCategory;
  rarity: ItemRarity;
  maxStack: number;
  description: string;
  spriteKey: string;
  toolKind?: ToolKind;
  damage?: number;
  miningPower?: number;
  chopPower?: number;
  fireRate?: number; // seconds
  range?: number; // pixels
  ammoId?: string;
  placeTile?: TileId;
  placeBgWall?: BgWallId;
  healHp?: number;
  healHunger?: number;
  healThirst?: number;
  armorSlot?: 'head' | 'chest' | 'legs';
  armorTier?: ArmorTier;
  defense?: number;
  maxDurability?: number;
  materialTier?: number; // 1 wood, 2 stone, 3 brick, 4 metal
  projectileSpeed?: number;
  spread?: number; // radians
  pellets?: number; // shotgun multi-shot count
  raidPower?: number; // structural damage inside protected claims
  blastRadius?: number; // radius in tiles
  plantCrop?: 'wheat';
  fuelSeconds?: number;
  magSize?: number; // rounds per magazine for firearms
  reloadTime?: number; // reload duration in seconds
  canScope?: boolean; // supports zoomed optical sniper scope
}

export interface InventorySlot {
  itemId: string;
  count: number;
  durability?: number;
  magAmmo?: number;
}

export interface RecipeIngredient {
  itemId: string;
  count: number;
}

export interface CraftingRecipe {
  id: string;
  outputId: string;
  outputCount: number;
  category: 'tools' | 'weapons' | 'armor' | 'survival' | 'stations' | 'ammo';
  station?: 'workbench' | 'furnace' | 'campfire';
  ingredients: RecipeIngredient[];
}

export interface BuildOption {
  id: string;
  itemId: string;
  name: string;
  group: 'structure' | 'access' | 'station' | 'defense';
  tier: number;
  upgradesTo?: TileId;
  upgradeCost?: RecipeIngredient[];
}

export interface CharacterEquipment {
  head: string | null;
  chest: string | null;
  legs: string | null;
}

export interface PlayerState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  facing: 1 | -1;
  onGround: boolean;
  onLadder: boolean;
  inWater: boolean;
  inLava: boolean;
  hp: number;
  maxHp: number;
  hunger: number;
  maxHunger: number;
  thirst: number;
  maxThirst: number;
  stamina: number;
  maxStamina: number;
  xp: number;
  maxXp: number;
  level: number;
  animState: AnimationState;
  animTime: number;
  actionTimer: number;
  actionDuration: number;
  actionType: 'mine' | 'chop' | 'melee' | 'bow' | 'gun' | 'throw' | 'build' | 'heal' | null;
  aimAngle: number;
  hurtTimer: number;
  landTimer: number;
  invulnTimer: number;
  coyoteTimer: number;
  jumpBufferTimer: number;
  stepTimer: number;
  bowCharge: number;
  reloading: boolean;
  reloadTimer: number;
  equipment: CharacterEquipment;
  hotbarIndex: number;
  inventory: (InventorySlot | null)[];
  respawnX: number;
  respawnY: number;
  kills: number;
  blocksMined: number;
  blocksPlaced: number;
  temperature?: number; // 0 (freezing) .. 100 (warm), default ~68
  oxygen?: number;
  maxOxygen?: number;
}

export type EnemyKind =
  | 'moss_stalker'
  | 'dune_scorpion'
  | 'frost_golem'
  | 'cave_crawler';

export interface EnemyEntity {
  id: number;
  kind: EnemyKind;
  name: string;
  biome: BiomeId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  facing: 1 | -1;
  onGround: boolean;
  hp: number;
  maxHp: number;
  damage: number;
  speed: number;
  animState: AnimationState;
  animTime: number;
  attackCooldown: number;
  hurtTimer: number;
  patrolDir: 1 | -1;
  patrolTimer: number;
  alerted: boolean;
  deadTimer: number;
  hitFlash: number;
}

export interface SurvivorEntity {
  id: number;
  name: string;
  role: string;
  outfitColor: string;
  scarfColor: string;
  hairColor: string;
  armorTier: ArmorTier;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  onGround: boolean;
  homeX: number;
  patrolTargetX: number;
  waitTimer: number;
  animState: AnimationState;
  animTime: number;
  hp: number;
  maxHp: number;
  greeting: string;
  weaponSprite: string;
  // Autonomous AI survivor fields (optional for older saves)
  aiState?: 'patrol' | 'gather' | 'build' | 'upgrade' | 'attack' | 'roam';
  alwaysHostile?: boolean;
  aggro?: boolean;
  baseTx?: number;
  baseTy?: number;
  wood?: number;
  stone?: number;
  iron?: number;
  buildStage?: number;
  upgradeStage?: number;
  buildTimer?: number;
  gatherTimer?: number;
  attackCooldown?: number;
  hurtTimer?: number;
  hitFlash?: number;
  deadTimer?: number;
  damage?: number;
  targetPropTx?: number;
  personality?: 'gatherer' | 'builder' | 'explorer' | 'hunter' | 'fighter' | 'trader' | 'defensive';
}

export interface ProjectileEntity {
  id: number;
  kind: 'arrow' | 'bolt' | 'bullet' | 'grenade' | 'satchel' | 'c4' | 'turret_bolt' | 'rocket' | 'launcher_grenade' | 'flame';
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  life: number;
  maxLife?: number;
  fromPlayer: boolean;
  rotation: number;
  radius: number;
  raidPower?: number;
  blastRadius?: number;
  isRaid?: boolean;
  stuck?: boolean;
  prevX?: number;
  prevY?: number;
  isSniper?: boolean;
}

export interface DroppedItem {
  id: number;
  itemId: string;
  count: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  bobOffset: number;
  life: number;
}

export interface ClaimZone {
  id: number;
  name: string;
  tx: number;
  ty: number;
  radiusTiles: number;
  owner: string;
  level: number;
}

export interface ChestStorage {
  key: string; // `${tx},${ty}`
  slots: (InventorySlot | null)[];
  label?: string;
}

export interface FurnaceState {
  key: string; // `${tx},${ty}`
  input: InventorySlot | null;
  fuel: InventorySlot | null;
  output: InventorySlot | null;
  progress: number; // 0..1
  burnRemaining: number; // seconds left on current fuel unit
  burnMax: number; // max burn seconds for bar display
  active: boolean;
  lastUpdatedAt: number; // epoch ms for elapsed-time offline smelting
}

export interface CropTile {
  key: string; // `${tx},${ty}` (air tile directly above soil)
  tx: number;
  ty: number;
  kind: 'wheat';
  stage: number; // 0..3 (3 = ripe)
  growthProgress: number; // seconds accumulated
  lastUpdatedAt: number;
}

export interface DeathBag {
  id: number;
  x: number;
  y: number;
  slots: (InventorySlot | null)[];
  createdAt: number;
}

export type WildlifeKind = 'deer' | 'rabbit' | 'wolf' | 'bear';

export interface WildlifeEntity {
  id: number;
  kind: WildlifeKind;
  name: string;
  biome: BiomeId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  facing: 1 | -1;
  onGround: boolean;
  hp: number;
  maxHp: number;
  damage: number;
  speed: number;
  hostile: boolean;
  aiState: 'idle' | 'wander' | 'flee' | 'chase';
  timer: number;
  attackCooldown: number;
  hurtTimer: number;
  hitFlash: number;
  animTime: number;
}

export type WeatherKind = 'clear' | 'rain' | 'storm' | 'snow' | 'fog';

export interface SmeltingRecipe {
  inputId: string;
  outputId: string;
  outputCount: number;
  duration: number; // seconds per unit
}

export interface InteractionPrompt {
  id?: string;
  key: string;
  label: string;
  x: number; // screen or world x
  y: number;
  tx: number;
  ty: number;
  action: 'door' | 'campfire' | 'workbench' | 'furnace' | 'chest' | 'death_bag' | 'crop' | 'claim' | 'survivor' | 'upgrade';
  entityId?: number;
}

export interface GraphicsPresetConfig {
  id: GraphicsQuality;
  label: string;
  maxParticles: number;
  lightScale: number; // fraction of screen res for lightmap
  enableParallaxHaze: boolean;
  enableGlowHalos: boolean;
  enableWaterShimmer: boolean;
  enableWeatherParticles: boolean;
  enableDynamicShadows: boolean;
  enableScreenShake: boolean;
  targetFpsCap: number;
}

export type MovementControlMode = 'buttons' | 'joystick';
export type GameLanguage = 'en' | 'ar';

export interface ControlOffsets {
  leftBtnX: number;
  leftBtnY: number;
  rightBtnX: number;
  rightBtnY: number;
  jumpBtnX: number;
  jumpBtnY: number;
  actionBtnX: number;
  actionBtnY: number;
  buildBtnX: number;
  buildBtnY: number;
  interactBtnX?: number;
  interactBtnY?: number;
  shootBtnX?: number;
  shootBtnY?: number;
  reloadBtnX?: number;
  reloadBtnY?: number;
  scopeBtnX?: number;
  scopeBtnY?: number;
  dropBtnX?: number;
  dropBtnY?: number;
  climbUpBtnX?: number;
  climbUpBtnY?: number;
  climbDownBtnX?: number;
  climbDownBtnY?: number;
  // Legacy grouped fields kept optional for backward compatibility with older saved settings
  leftPadX?: number;
  leftPadY?: number;
  rightPadX?: number;
  rightPadY?: number;
  utilityPadX?: number;
  utilityPadY?: number;
}

export interface WorldSaveMeta {
  slotId: string;
  name: string;
  day: number;
  biome: BiomeId;
  level: number;
  savedAt: number;
}

export interface GameSettings {
  graphics: GraphicsQuality;
  volume: number;
  sfxVolume: number;
  musicVolume: number;
  muted: boolean;
  showTouchControls: boolean;
  autoTouchDetect: boolean;
  movementControlMode: MovementControlMode;
  forceLandscape: boolean;
  controlScale: number; // 0.7..1.4
  controlOpacity: number; // 0.35..1.0
  controlOffsets: ControlOffsets;
  uiScale: number; // 0.85..1.15
  language: GameLanguage;
  screenShake: boolean;
}

export interface TerritorySnapshot {
  activeClaim: ClaimZone | null;
  allClaims: ClaimZone[];
  structuresInside: number;
  inProtectedZone: boolean;
}

export interface EngineSnapshot {
  mode: GameMode;
  day: number;
  timeOfDay: number; // 0..1 (0.25 dawn, 0.5 noon, 0.75 dusk, 0 midnight)
  biome: BiomeId;
  fps: number;
  hp: number;
  maxHp: number;
  hunger: number;
  maxHunger: number;
  thirst: number;
  maxThirst: number;
  stamina: number;
  maxStamina: number;
  xp: number;
  maxXp: number;
  level: number;
  defense: number;
  kills: number;
  blocksMined: number;
  blocksPlaced: number;
  hotbarIndex: number; // -1 when unequipped
  inventory: (InventorySlot | null)[];
  equipment: CharacterEquipment;
  activePrompt: InteractionPrompt | null;
  nearbyPrompts: InteractionPrompt[];
  territory: TerritorySnapshot;
  nearStations: { workbench: boolean; furnace: boolean; campfire: boolean };
  toastMessage: string | null;
  toastKind: 'info' | 'loot' | 'damage' | 'level';
  toastTime: number;
  survivorDialogue: { name: string; role: string; text: string } | null;
  settings: GameSettings;
  hasSave: boolean;
  savedWorlds: WorldSaveMeta[];
  activeWorldSlot: string;
  playerTile: { tx: number; ty: number };
  worldSize: { width: number; height: number };
  enemiesNearby: number;
  upgradeMode: boolean;
  activeBuildTile: TileId | null;
  deathCause: string;
  weather: WeatherKind;
  temperature: number;
  activeFurnace: FurnaceState | null;
  activeChest: { key: string; title: string; isDeathBag: boolean; slots: (InventorySlot | null)[] } | null;
  reloadProgress: number; // 0..1 when reloading
  activeMag: { ammo: number; max: number; reserve: number } | null;
  isScoped: boolean;
  hasScopeWeapon: boolean;
  onPlatform: boolean;
  nearLadder: boolean;
  oxygen: number;
  maxOxygen: number;
  inWaterHead: boolean;
  multiplayer?: {
    status: 'offline' | 'connecting' | 'online';
    onlinePlayers: number;
    playerName: string;
    roomId?: string;
    isPrivate?: boolean;
  };
}
