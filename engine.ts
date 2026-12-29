import {
  BUILD_COSTS,
  CHUNK_WIDTH,
  DAY_LENGTH_SECONDS,
  FUEL_SECONDS,
  GRAPHICS_PRESETS,
  GRAVITY,
  HOTBAR_SIZE,
  INVENTORY_SIZE,
  ITEMS,
  MAX_FALL_SPEED,
  PLAYER_JUMP_SPEED,
  PLAYER_MOVE_SPEED,
  PLAYER_RUN_SPEED,
  REACH_PX,
  SMELTING_RECIPES,
  TILE_META,
  TILE_SIZE,
  WORLD_HEIGHT,
  getSurfaceBiomeAtTileX,
} from './constants';
import { SoundEngine } from './audio';
import { drawEnemy, drawSkeletalHumanoid } from './skeletalAnim';
import { SpriteAtlas } from './spriteAtlas';
import {
  ArmorTier,
  BgWallId,
  BiomeId,
  ChestStorage,
  ClaimZone,
  CropTile,
  DeathBag,
  DroppedItem,
  EnemyEntity,
  EngineSnapshot,
  FurnaceState,
  GameMode,
  GameSettings,
  GraphicsQuality,
  InteractionPrompt,
  InventorySlot,
  ItemDef,
  PlayerState,
  ProjectileEntity,
  PublicZone,
  SurvivorEntity,
  TileId,
  WeatherKind,
  WildlifeEntity,
  WorldChunk,
  WorldProp,
  WorldSaveMeta,
} from './types';
import { VFXSystem } from './vfx';
import { ChunkIdAllocators, computeSurfaceY, generateChunk, generateWorld, getChunkPublicZones } from './worldGen';
import { MultiplayerStatus, WildreachMultiplayerClient } from './multiplayer';
import type { WorldInitSyncPayload } from './multiplayerTypes';
import type { WildAIAdapter, WildAIPlayerEvent } from '../wildai/types';

const SAVE_KEY = 'wildreach_save_v1';
const SETTINGS_KEY = 'wildreach_settings_v1';
const WORLDS_META_KEY = 'wildreach_worlds_meta_v1';

const DEFAULT_CONTROL_OFFSETS = {
  leftBtnX: 0,
  leftBtnY: 0,
  rightBtnX: 0,
  rightBtnY: 0,
  jumpBtnX: 0,
  jumpBtnY: 0,
  actionBtnX: 0,
  actionBtnY: 0,
  buildBtnX: 0,
  buildBtnY: 0,
  interactBtnX: 0,
  interactBtnY: 0,
  shootBtnX: 0,
  shootBtnY: 0,
  reloadBtnX: 0,
  reloadBtnY: 0,
  scopeBtnX: 0,
  scopeBtnY: 0,
  dropBtnX: 0,
  dropBtnY: 0,
  climbUpBtnX: 0,
  climbUpBtnY: 0,
  climbDownBtnX: 0,
  climbDownBtnY: 0,
};

function slotSaveKey(slotId: string): string {
  return slotId === 'world_1' ? SAVE_KEY : `wildreach_save_${slotId}`;
}

interface InputState {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jump: boolean;
  sprint: boolean;
  action: boolean;
  mouseX: number;
  mouseY: number;
  mouseDown: boolean;
  rightMouseDown: boolean;
  touchMoveX: number;
  touchMoveY: number;
  touchAction: boolean;
  touchAttack: boolean;
  touchMine: boolean;
  touchJumpHeld: boolean;
  touchShootActive: boolean;
  touchShootAimX: number;
  touchShootAimY: number;
  touchDropPlatform: boolean;
  touchClimbUp: boolean;
  touchClimbDown: boolean;
}

interface FlashLight {
  x: number;
  y: number;
  radius: number;
  r: number;
  g: number;
  b: number;
  life: number;
  maxLife: number;
}

export class WildreachEngine {
  public atlas: SpriteAtlas;
  public audio: SoundEngine;
  public vfx: VFXSystem;

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private lightCanvas: HTMLCanvasElement;
  private lightCtx: CanvasRenderingContext2D;
  private bloomCanvas: HTMLCanvasElement;
  private bloomCtx: CanvasRenderingContext2D;

  private onSnapshot: (snap: EngineSnapshot) => void;
  private rafId: number | null = null;
  private lastTime = 0;
  private accumulator = 0;
  private snapshotTimer = 0;
  private animClock = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;
  private lastFrameTimeMs = 16.6;
  private longFrameCount = 0;
  private worldGenVersion = 1;
  private tileMutationSeq = 0;
  private propsByChunk = new Map<number, WorldProp[]>();
  private propsCacheLen = -1;
  private propsCacheHeadId = -1;
  private propsCacheTailId = -1;
  private hiddenInteriorCache: { key: string; set: Set<string> } | null = null;
  private indoorSetCache: { key: string; set: Set<string> | null } | null = null;
  private wildAiEventHook: ((evt: WildAIPlayerEvent) => void) | null = null;

  private mode: GameMode = 'TITLE';
  private seed = 42071;
  private chunks = new Map<number, WorldChunk>();
  private spawnedChunks = new Set<number>();
  private publicZones: PublicZone[] = [];
  private waterWaves = new Map<number, { h: number; v: number; surfaceY: number }>();
  private wadingSplashCd = 0;
  private waterFlowTimer = 0;
  private waterFlowFlip = false;
  private props: WorldProp[] = [];
  private survivors: SurvivorEntity[] = [];
  private enemies: EnemyEntity[] = [];
  private wildlife: WildlifeEntity[] = [];
  private claims: ClaimZone[] = [];
  private projectiles: ProjectileEntity[] = [];
  private drops: DroppedItem[] = [];
  private flashes: FlashLight[] = [];
  private airDropTimer = 300;
  private airDropWarned = false;
  private nextVehicleId = 1;
  private airDrops: Array<{ id: number; x: number; y: number; swayPhase: number; vy: number; flareCd: number; landed: boolean }> = [];
  private helicopters: Array<{ id: number; zoneKey: string; x: number; y: number; homeX: number; baseY: number; patrolPhase: number; facing: 1 | -1; hp: number; maxHp: number; aggro: boolean; fireCd: number; burstLeft: number; hitFlash: number; deadTimer: number }> = [];
  private tanks: Array<{ id: number; zoneKey: string; x: number; y: number; homeX: number; minX: number; maxX: number; facing: 1 | -1; turretAngle: number; hp: number; maxHp: number; aggro: boolean; fireCd: number; hitFlash: number; deadTimer: number; movePhase: number }> = [];
  private chests = new Map<string, ChestStorage>();
  private furnaces = new Map<string, FurnaceState>();
  private crops = new Map<string, CropTile>();
  private deathBags: DeathBag[] = [];

  private nextPropId = 1;
  private nextEnemyId = 1;
  private nextWildId = 1;
  private nextProjId = 1;
  private nextDropId = 1;
  private nextClaimId = 2;
  private nextDeathBagId = 1;
  private nextSurvivorId = 1000;

  private tileDamage = new Map<string, number>();
  private lastHitTile: { tx: number; ty: number; at: number } | null = null;
  private burningTiles = new Map<string, number>();
  private turretCooldown = new Map<string, number>();
  private survivorHealCd = new Map<number, number>();
  private aiDoorCloseTimers = new Map<string, number>();
  private survivorCombatAi = new Map<number, { dodgeCd: number; dodgeTimer: number; dodgeDir: 1 | -1; coverTimer: number }>();
  private survivorRoamState = new Map<number, { timer: number; targetTx: number; active: boolean }>();
  private pendingPropRespawns: Array<{ prop: WorldProp; respawnAt: number }> = [];
  private hazardTickCd = 0;
  private underwaterBlend = 0;
  private inWaterHead = false;
  private bubbleCd = 0;
  private flameActiveTimer = 0;
  private entityBurnTimers = new Map<string, { rem: number; dps: number }>();
  private dropPlatformTimer = 0;
  private reloadDuration = 1.5;
  private reloadSlotIdx = -1;
  private playerInBush = false;
  private player!: PlayerState;

  private camX = 0;
  private camY = 0;
  private shakeTime = 0;
  private shakeMag = 0;

  private day = 1;
  private timeOfDay = 0.36; // bright crisp morning
  private weather: WeatherKind = 'clear';
  private weatherCycleTimer = 95;
  private weatherTimer = 0;
  private stationTickTimer = 0;
  private lightningFlash = 0;
  private activeFurnaceKey: string | null = null;
  private activeChestKey: string | null = null;
  private activeDeathBagId: number | null = null;
  private onPanelRequest: ((panel: 'furnace' | 'chest') => void) | null = null;

  private toastMessage: string | null = null;
  private toastKind: 'info' | 'loot' | 'damage' | 'level' = 'info';
  private toastTimer = 0;
  private survivorDialogue: { name: string; role: string; text: string } | null = null;
  private activePrompt: InteractionPrompt | null = null;
  private nearbyPrompts: InteractionPrompt[] = [];
  private activeBuildTile: TileId | null = null;
  private upgradeMode = false;
  private menuOpen = false;
  private deathCause = 'Wilderness Hazards';
  private autoSaveTimer = 0;
  private hasSave = false;
  private activeWorldSlot = 'world_1';
  private savedWorlds: WorldSaveMeta[] = [];
  private grantedArsenalV1 = false;
  private grantedArsenalV2 = false;

  private mp!: WildreachMultiplayerClient;
  private mpStatus: MultiplayerStatus = 'offline';
  private mpOnlinePlayers = 1;
  private applyingRemote = false;
  private pendingWorldSync: WorldInitSyncPayload | null = null;

  private isScoped = false;
  private scopeZoomBlend = 0;
  private scopeLookX = 0;
  private scopeLookY = 0;
  private scopedHasTarget = false;
  private scopedTargetX = 0;
  private scopedTargetY = 0;
  private baseCameraZoom = 1;
  private wasRightMouseDown = false;
  private hitMarkerTimer = 0;
  private shellCasings: Array<{
    x: number;
    y: number;
    vx: number;
    vy: number;
    rot: number;
    vr: number;
    life: number;
    tint: string;
  }> = [];

  private stars: Array<{ x: number; y: number; s: number; tw: number }> = [];
  private clouds: Array<{ x: number; y: number; w: number; h: number; spd: number }> = [];

  public cameraZoom = 1;
  private dpr = 1;

  public settings: GameSettings = {
    graphics: 'high',
    volume: 0.7,
    sfxVolume: 0.75,
    musicVolume: 0.4,
    muted: false,
    showTouchControls: false,
    autoTouchDetect: true,
    movementControlMode: 'buttons',
    forceLandscape: false,
    controlScale: 1,
    controlOpacity: 0.86,
    controlOffsets: { ...DEFAULT_CONTROL_OFFSETS },
    uiScale: 1,
    language: 'en',
    screenShake: true,
  };

  public input: InputState = {
    left: false,
    right: false,
    up: false,
    down: false,
    jump: false,
    sprint: false,
    action: false,
    mouseX: 0,
    mouseY: 0,
    mouseDown: false,
    rightMouseDown: false,
    touchMoveX: 0,
    touchMoveY: 0,
    touchAction: false,
    touchAttack: false,
    touchMine: false,
    touchJumpHeld: false,
    touchShootActive: false,
    touchShootAimX: 0,
    touchShootAimY: 0,
    touchDropPlatform: false,
    touchClimbUp: false,
    touchClimbDown: false,
  };

  constructor(canvas: HTMLCanvasElement, onSnapshot: (snap: EngineSnapshot) => void) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.lightCanvas = document.createElement('canvas');
    this.lightCtx = this.lightCanvas.getContext('2d')!;
    this.bloomCanvas = document.createElement('canvas');
    this.bloomCtx = this.bloomCanvas.getContext('2d')!;
    this.onSnapshot = onSnapshot;

    this.atlas = new SpriteAtlas();
    this.audio = new SoundEngine();
    this.vfx = new VFXSystem(600);
    this.mp = this.createMultiplayerClient();

    this.loadSettings();
    this.initSkyDecor();
    this.refreshSavedWorlds();
    this.hasSave = this.savedWorlds.length > 0 || !!localStorage.getItem(SAVE_KEY);
    this.initNewWorld(false);
    this.resize();
  }

  private createMultiplayerClient(): WildreachMultiplayerClient {
    return new WildreachMultiplayerClient({
      onStatusChange: (status, onlineCount) => {
        this.mpStatus = status;
        this.mpOnlinePlayers = onlineCount;
        this.emitSnapshot();
      },
      onWorldSync: (sync) => {
        this.pendingWorldSync = sync;
        if (this.mode === 'PLAYING') {
          this.applyWorldSync(sync);
        }
      },
      onTileUpdate: (mut) => {
        this.applyingRemote = true;
        try {
          if (mut.ty >= 0 && mut.ty < WORLD_HEIGHT) {
            const ch = this.ensureChunk(this.chunkCoord(mut.tx));
            const idx = mut.ty * CHUNK_WIDTH + this.localTileX(mut.tx);
            ch.tiles[idx] = mut.tile;
            ch.bgWalls[idx] = mut.bgWall;
            ch.modified = true;
            this.tileMutationSeq++;
            this.tileDamage.delete(this.tileKey(mut.tx, mut.ty));
          }
        } finally {
          this.applyingRemote = false;
        }
      },
      onChestUpdate: (payload) => {
        this.applyingRemote = true;
        try {
          if (payload.deleted) {
            this.chests.delete(payload.key);
          } else {
            this.chests.set(payload.key, {
              key: payload.key,
              label: payload.label,
              slots: payload.slots,
            });
          }
          this.emitSnapshot();
        } finally {
          this.applyingRemote = false;
        }
      },
      onFurnaceUpdate: (payload) => {
        this.applyingRemote = true;
        try {
          if (payload.deleted || !payload.state) {
            this.furnaces.delete(payload.key);
          } else {
            this.furnaces.set(payload.key, payload.state);
          }
          this.emitSnapshot();
        } finally {
          this.applyingRemote = false;
        }
      },
      onClaimUpdate: (payload) => {
        this.applyingRemote = true;
        try {
          if (payload.op === 'delete' && typeof payload.id === 'number') {
            this.claims = this.claims.filter((c) => c.id !== payload.id);
          } else if (payload.op === 'upsert' && payload.claim) {
            const idx = this.claims.findIndex((c) => c.id === payload.claim!.id);
            if (idx >= 0) this.claims[idx] = payload.claim;
            else this.claims.push(payload.claim);
          }
          this.emitSnapshot();
        } finally {
          this.applyingRemote = false;
        }
      },
      onEnemyHurtFx: (fx) => {
        this.vfx.burst(fx.x, fx.y, ['#d94141', '#ff7b7b', '#821c1c'], 8, 130, 4);
        this.vfx.floatText(fx.x, fx.y - 8, `-${Math.round(fx.damage)}`, '#ffd97d');
        if (fx.killed && fx.killerSessionId === this.mp.getSessionId()) {
          this.player.kills++;
          this.gainXp(fx.kind === 'frost_golem' ? 55 : 32);
          this.spawnDrop(fx.x, fx.y, 'leather', 1 + Math.floor(Math.random() * 2));
          if (fx.kind === 'frost_golem') {
            this.spawnDrop(fx.x, fx.y, 'crystal_shard', 2);
          } else if (fx.kind === 'cave_crawler') {
            this.spawnDrop(fx.x, fx.y, 'iron_ore', 2);
          } else {
            this.spawnDrop(fx.x, fx.y, 'berries', 1);
          }
          this.syncInventoryToServer(true);
        }
      },
      onPlayerDamaged: (payload) => {
        if (this.mode === 'PLAYING') {
          this.damagePlayer(payload.damage, payload.source);
        }
      },
      onWorldClock: (day, timeOfDay) => {
        if (this.mode === 'PLAYING') {
          this.day = day;
          this.timeOfDay = timeOfDay;
        }
      },
    });
  }

  public async enterWorld(
    continueSave: boolean,
    slotId?: string,
    worldName?: string,
    connectOptions?: { roomId?: string; isPrivate?: boolean; playerName?: string }
  ): Promise<void> {
    if (connectOptions?.playerName) {
      this.mp.setPlayerName(connectOptions.playerName);
    }
    const connected = await this.mp.connect({
      roomId: connectOptions?.roomId || 'public',
      isPrivate: connectOptions?.isPrivate,
      name: connectOptions?.playerName,
      timeoutMs: 2500,
    });
    if (connected && this.pendingWorldSync) {
      this.applyWorldSync(this.pendingWorldSync);
      return;
    }
    // Offline fallback: run seamless local Single-Player world
    if (continueSave) this.loadGame(slotId);
    else if (worldName) this.createNewWorldSlot(worldName);
    else this.createNewWorldSlot();
  }

  private applyWorldSync(sync: WorldInitSyncPayload): void {
    this.applyingRemote = true;
    try {
      this.nextPropId = 1;
      this.nextEnemyId = 1;
      this.nextWildId = 1;
      this.worldGenVersion = sync.worldGenVersion || 2;
      this.tileMutationSeq++;
      this.propsCacheLen = -1;
      this.hiddenInteriorCache = null;
      this.indoorSetCache = null;
      this.seed = sync.seed;
      this.day = Math.max(1, sync.day || 1);
      this.timeOfDay = typeof sync.timeOfDay === 'number' ? sync.timeOfDay : 0.36;
      this.weather = sync.weather || 'clear';

      this.chunks.clear();
      this.spawnedChunks.clear();
      this.publicZones = [];
      this.props = [];
      this.wildlife = [];
      this.survivors = [];
      this.projectiles = [];
      this.drops = [];
      this.flashes = [];
      this.tileDamage.clear();
      this.lastHitTile = null;
      this.burningTiles.clear();
      this.pendingPropRespawns = [];
      this.vfx.clear();

      const rec = sync.playerRecord;
      const spawnTx = Math.floor((rec.x || 960) / TILE_SIZE);
      const startCx = this.chunkCoord(spawnTx);
      for (let cx = Math.min(-3, startCx - 2); cx <= Math.max(3, startCx + 2); cx++) {
        this.ensureChunk(cx);
      }

      for (const mut of sync.tileMutations || []) {
        if (mut.ty >= 0 && mut.ty < WORLD_HEIGHT) {
          const ch = this.ensureChunk(this.chunkCoord(mut.tx));
          const idx = mut.ty * CHUNK_WIDTH + this.localTileX(mut.tx);
          ch.tiles[idx] = mut.tile;
          ch.bgWalls[idx] = mut.bgWall;
          ch.modified = true;
        }
      }

      this.chests.clear();
      for (const ch of sync.chests || []) {
        this.chests.set(ch.key, {
          key: ch.key,
          label: ch.label,
          slots: Array.isArray(ch.slots) ? ch.slots.map((s) => (s ? { ...s } : null)) : new Array(16).fill(null),
        });
      }

      this.furnaces.clear();
      for (const f of sync.furnaces || []) {
        this.furnaces.set(f.key, { ...f });
      }

      this.claims = (sync.claims || []).map((c) => ({ ...c }));
      this.enemies = (sync.enemies || []).map((e) => ({ ...e }));

      const surfY = (this.getSurfaceY(Math.floor(rec.x / TILE_SIZE)) - 3) * TILE_SIZE;
      this.player.x = Number.isFinite(rec.x) ? rec.x : 30 * TILE_SIZE;
      this.player.y = Number.isFinite(rec.y) ? rec.y : surfY;
      this.player.vx = 0;
      this.player.vy = 0;
      this.player.hp = Math.max(1, rec.hp || 100);
      this.player.hunger = rec.hunger ?? 100;
      this.player.thirst = rec.thirst ?? 100;
      this.player.level = Math.max(1, rec.level || 1);
      this.player.xp = rec.xp ?? 0;
      this.player.maxXp = Math.round(100 * Math.pow(1.28, this.player.level - 1));
      this.player.maxHp = 100 + (this.player.level - 1) * 10;
      this.player.kills = rec.kills ?? 0;
      this.player.hotbarIndex = typeof rec.hotbarIndex === 'number' ? rec.hotbarIndex : 0;
      this.player.equipment = rec.equipment ? { ...rec.equipment } : { head: null, chest: null, legs: null };

      const normalizedInv: (InventorySlot | null)[] = new Array(INVENTORY_SIZE).fill(null);
      if (Array.isArray(rec.inventory)) {
        for (let i = 0; i < Math.min(INVENTORY_SIZE, rec.inventory.length); i++) {
          const s = rec.inventory[i];
          normalizedInv[i] = s ? { ...s } : null;
        }
      }
      this.player.inventory = normalizedInv;
      this.player.reloading = false;
      this.player.reloadTimer = 0;
      this.reloadSlotIdx = -1;
      this.activeBuildTile = null;
      this.upgradeMode = false;
      this.isScoped = false;

      this.mode = 'PLAYING';
      this.audio.unlock();
      this.showToast(
        this.settings.language === 'ar'
          ? `متصل بالعالم المشترك (${this.mpOnlinePlayers} لاعب)`
          : `Joined shared world (${this.mpOnlinePlayers} online)`,
        'loot'
      );
      this.emitSnapshot();
    } finally {
      this.applyingRemote = false;
    }
  }

  private syncInventoryToServer(immediate = false): void {
    if (this.applyingRemote || !this.mp?.isConnected() || this.mode !== 'PLAYING' || !this.player) return;
    this.mp.sendInventorySync(
      {
        name: this.mp.playerName,
        x: this.player.x,
        y: this.player.y,
        hp: this.player.hp,
        hunger: this.player.hunger,
        thirst: this.player.thirst,
        level: this.player.level,
        xp: this.player.xp,
        kills: this.player.kills,
        hotbarIndex: this.player.hotbarIndex,
        equipment: { ...this.player.equipment },
        inventory: this.player.inventory.map((s) => (s ? { ...s } : null)),
      },
      immediate
    );
  }

  private syncChestToServer(key: string, deleted = false): void {
    if (this.applyingRemote || !this.mp?.isConnected() || this.mode !== 'PLAYING') return;
    if (deleted) {
      this.mp.sendChestUpdate({ key, slots: [], deleted: true });
      return;
    }
    const ch = this.chests.get(key);
    if (!ch) return;
    this.mp.sendChestUpdate({
      key: ch.key,
      label: ch.label,
      slots: ch.slots.map((s) => (s ? { ...s } : null)),
    });
  }

  private syncFurnaceToServer(key: string, deleted = false): void {
    if (this.applyingRemote || !this.mp?.isConnected() || this.mode !== 'PLAYING') return;
    if (deleted) {
      this.mp.sendFurnaceUpdate({ key, deleted: true });
      return;
    }
    const f = this.furnaces.get(key);
    if (!f) return;
    this.mp.sendFurnaceUpdate({ key, state: { ...f } });
  }

  private initSkyDecor(): void {
    this.stars = [];
    for (let i = 0; i < 145; i++) {
      this.stars.push({
        x: Math.random(),
        y: Math.random() * 0.62,
        s: Math.random() < 0.72 ? 1.5 : Math.random() < 0.94 ? 2.5 : 3.5,
        tw: Math.random() * Math.PI * 2,
      });
    }
    this.clouds = [];
    for (let i = 0; i < 16; i++) {
      this.clouds.push({
        x: Math.random() * 1800,
        y: 22 + Math.random() * 175,
        w: 85 + Math.random() * 145,
        h: 20 + Math.random() * 24,
        spd: 4 + Math.random() * 12,
      });
    }
  }

  private loadSettings(): void {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        this.settings = {
          ...this.settings,
          ...parsed,
          controlOffsets: {
            ...DEFAULT_CONTROL_OFFSETS,
            ...(parsed.controlOffsets || {}),
          },
        };
      }
      if (this.settings.autoTouchDetect && ('ontouchstart' in window || navigator.maxTouchPoints > 0)) {
        this.settings.showTouchControls = true;
      }
    } catch {
      // ignore
    }
    this.applySettings(false);
  }

  public applySettings(emit = true): void {
    if (!GRAPHICS_PRESETS[this.settings.graphics]) {
      this.settings.graphics = 'high';
    }
    if (this.settings.movementControlMode !== 'buttons' && this.settings.movementControlMode !== 'joystick') {
      this.settings.movementControlMode = 'buttons';
    }
    this.settings.controlScale = Math.max(0.7, Math.min(1.4, Number(this.settings.controlScale) || 1));
    this.settings.controlOpacity = Math.max(0.35, Math.min(1.0, Number(this.settings.controlOpacity) || 0.86));
    this.settings.uiScale = Math.max(0.85, Math.min(1.15, Number(this.settings.uiScale) || 1));
    this.settings.sfxVolume = Math.max(0, Math.min(1, Number.isFinite(this.settings.sfxVolume) ? this.settings.sfxVolume : 0.75));
    this.settings.musicVolume = Math.max(0, Math.min(1, Number.isFinite(this.settings.musicVolume) ? this.settings.musicVolume : 0.4));
    this.settings.volume = Math.max(0, Math.min(1, Number.isFinite(this.settings.volume) ? this.settings.volume : 0.7));
    if (this.settings.language !== 'en' && this.settings.language !== 'ar') {
      this.settings.language = 'en';
    }
    this.settings.controlOffsets = {
      ...DEFAULT_CONTROL_OFFSETS,
      ...(this.settings.controlOffsets || {}),
    };
    const preset = GRAPHICS_PRESETS[this.settings.graphics];
    this.vfx.setLimit(preset.maxParticles);
    this.audio.volume = this.settings.muted ? 0 : this.settings.volume * this.settings.sfxVolume;
    this.audio.muted = this.settings.muted;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore
    }
    if (emit) this.emitSnapshot();
  }

  public updateSettings(partial: Partial<GameSettings>): void {
    this.settings = {
      ...this.settings,
      ...partial,
      controlOffsets: partial.controlOffsets
        ? { ...this.settings.controlOffsets, ...partial.controlOffsets }
        : this.settings.controlOffsets,
    };
    this.applySettings();
  }

  public resetControlLayout(): void {
    this.settings = {
      ...this.settings,
      controlScale: 1,
      controlOpacity: 0.86,
      controlOffsets: { ...DEFAULT_CONTROL_OFFSETS },
    };
    this.applySettings();
    this.showToast(this.settings.language === 'ar' ? 'تمت إعادة ضبط الأزرار' : 'Controls reset to default');
  }

  public initNewWorld(startPlaying = true): void {
    this.nextPropId = 1;
    this.nextEnemyId = 1;
    this.nextWildId = 1;
    this.worldGenVersion = 2;
    this.tileMutationSeq++;
    this.propsCacheLen = -1;
    this.hiddenInteriorCache = null;
    this.indoorSetCache = null;
    const freshSeed = (((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0) % 900000) + 10000;
    const w = generateWorld(freshSeed, this.getIdAllocators(), this.worldGenVersion);
    this.seed = w.seed;
    this.chunks.clear();
    for (const ch of w.chunks) {
      this.chunks.set(ch.cx, ch);
    }
    this.spawnedChunks = new Set(w.spawnedChunks);
    this.publicZones = [...(w.publicZones || [])];
    this.waterWaves.clear();
    this.wadingSplashCd = 0;
    this.props = w.props;
    this.survivors = (w.survivors || []).filter((s) => s.role === 'Tunnel Guard');
    this.enemies = w.enemies;
    this.wildlife = w.wildlife || [];
    this.claims = (w.claims || []).filter(
      (c) => !['Elena', 'Rowan', 'Zara', 'Kael'].some((bot) => c.owner.includes(bot))
    );
    this.projectiles = [];
    this.drops = [];
    this.flashes = [];
    this.chests.clear();
    for (const ch of w.lootChests || []) {
      this.chests.set(ch.key, ch);
    }
    this.furnaces.clear();
    this.crops.clear();
    this.deathBags = [];
    this.activeFurnaceKey = null;
    this.activeChestKey = null;
    this.activeDeathBagId = null;
    this.tileDamage.clear();
    this.lastHitTile = null;
    this.turretCooldown.clear();
    this.survivorHealCd.clear();
    this.aiDoorCloseTimers.clear();
    this.survivorCombatAi.clear();
    this.pendingPropRespawns = [];
    this.hazardTickCd = 0;
    this.reloadSlotIdx = -1;
    this.vfx.clear();

    this.day = 1;
    this.timeOfDay = 0.36;
    this.weather = 'clear';
    this.weatherCycleTimer = 95;
    this.lightningFlash = 0;
    this.activeBuildTile = null;
    this.upgradeMode = false;
    this.survivorDialogue = null;
    this.isScoped = false;
    this.scopeZoomBlend = 0;
    this.scopeLookX = 0;
    this.scopeLookY = 0;
    this.scopedHasTarget = false;
    this.waterFlowTimer = 0;
    this.hitMarkerTimer = 0;
    this.shellCasings = [];
    this.grantedArsenalV1 = true;
    this.grantedArsenalV2 = true;
    this.burningTiles.clear();
    this.underwaterBlend = 0;
    this.inWaterHead = false;
    this.survivorRoamState.clear();
    this.airDropTimer = 300;
    this.airDropWarned = false;
    this.airDrops = [];
    this.helicopters = [];
    this.tanks = [];
    this.nextVehicleId = 1;
    this.syncMilitaryVehicles();

    const inv: (InventorySlot | null)[] = new Array(INVENTORY_SIZE).fill(null);
    const slotItem = (itemId: string, count = 1): InventorySlot => {
      const def = ITEMS[itemId];
      return {
        itemId,
        count,
        durability: def?.maxDurability,
        magAmmo: def?.toolKind === 'gun' && def.magSize ? def.magSize : undefined,
      };
    };

    // Rust-style start: zero items except 1 starter stone rock in slot 0
    inv[0] = slotItem('stone_pickaxe');

    this.player = {
      x: w.spawnX,
      y: w.spawnY,
      vx: 0,
      vy: 0,
      width: 22,
      height: 44,
      facing: 1,
      onGround: false,
      onLadder: false,
      inWater: false,
      inLava: false,
      hp: 100,
      maxHp: 100,
      hunger: 100,
      maxHunger: 100,
      thirst: 100,
      maxThirst: 100,
      stamina: 100,
      maxStamina: 100,
      oxygen: 100,
      maxOxygen: 100,
      xp: 0,
      maxXp: 100,
      level: 1,
      animState: 'idle',
      animTime: 0,
      actionTimer: 0,
      actionDuration: 0.3,
      actionType: null,
      aimAngle: 0,
      hurtTimer: 0,
      landTimer: 0,
      invulnTimer: 0,
      coyoteTimer: 0,
      jumpBufferTimer: 0,
      stepTimer: 0,
      bowCharge: 0,
      reloading: false,
      reloadTimer: 0,
      equipment: { head: null, chest: null, legs: null },
      hotbarIndex: 0, // Start holding starter rock
      inventory: inv,
      respawnX: w.spawnX,
      respawnY: w.spawnY,
      kills: 0,
      blocksMined: 0,
      blocksPlaced: 0,
    };

    if (this.worldGenVersion < 2) {
      this.bootstrapAiStarterBases();
    }
    this.camX = this.player.x - this.canvas.width * 0.5;
    this.camY = this.player.y - this.canvas.height * 0.56;
    this.revealExplored();

    if (startPlaying) {
      this.mode = 'PLAYING';
      this.showToast('Welcome to Wildreach — explore, build, and survive.');
    }
    this.emitSnapshot();
  }

  public startGame(): void {
    this.audio.unlock();
    this.mode = 'PLAYING';
    this.emitSnapshot();
  }

  public resumeGame(): void {
    this.audio.unlock();
    this.mode = 'PLAYING';
    this.emitSnapshot();
  }

  public pauseGame(): void {
    if (this.mode === 'PLAYING') {
      this.mode = 'PAUSED';
      this.flameActiveTimer = 0;
      this.audio.setFlameActive(false);
      this.emitSnapshot();
    }
  }

  public respawnPlayer(): void {
    const rndTx = Math.floor((Math.random() - 0.5) * 180) + Math.floor(this.player.x / TILE_SIZE);
    const surfTy = this.getSurfaceY(rndTx) || 30;
    const hasOwnClaim = this.claims.some((c) => c.owner === 'Ranger (You)');
    const claim = hasOwnClaim ? this.claims.find((c) => c.owner === 'Ranger (You)') : null;

    this.player.x = claim ? claim.tx * TILE_SIZE : rndTx * TILE_SIZE;
    this.player.y = claim ? (claim.ty - 2) * TILE_SIZE : (surfTy - 3) * TILE_SIZE;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.hp = this.player.maxHp;
    this.player.hunger = Math.max(75, this.player.hunger);
    this.player.thirst = Math.max(75, this.player.thirst);
    this.player.stamina = this.player.maxStamina;
    this.player.temperature = 68;
    this.player.invulnTimer = 2.0;
    this.player.hurtTimer = 0;
    this.player.reloading = false;
    this.player.reloadTimer = 0;
    this.reloadSlotIdx = -1;
    this.hazardTickCd = 0;
    this.player.animState = 'idle';

    // Rust-style rule: keep starter stone rock in slot 0, lose other loot items on death
    const starterRock = this.player.inventory[0]?.itemId === 'stone_pickaxe' || this.player.inventory[0]?.itemId === 'wood_pickaxe'
      ? this.player.inventory[0]
      : { itemId: 'stone_pickaxe', count: 1, durability: 250 };
    this.player.inventory = new Array(INVENTORY_SIZE).fill(null);
    this.player.inventory[0] = starterRock;
    this.player.hotbarIndex = 0;
    this.player.equipment = { head: null, chest: null, legs: null };
    this.activeBuildTile = null;
    this.upgradeMode = false;
    this.mode = 'PLAYING';

    this.showToast(
      claim
        ? (this.settings.language === 'ar' ? 'ترسبنت عند علمك (مع الحفاظ على حجر التعدين)' : 'Respawned at Claim Beacon (kept starter rock)')
        : (this.settings.language === 'ar' ? 'ترسبنت في نقطة عشوائية جديدة على سطح الأرض' : 'Respawned at random surface location'),
      'damage'
    );
    this.syncInventoryToServer(true);
    this.emitSnapshot();
  }

  public suicidePlayer(): void {
    if (this.mode !== 'PLAYING') return;
    this.player.hp = 0;
    this.deathCause = this.settings.language === 'ar' ? 'قتل النفس (انتحار)' : 'Suicide';
    const bagSlots = this.player.inventory.map((s, idx) => (idx === 0 ? null : (s ? { ...s } : null)));
    if (bagSlots.some((s) => !!s)) {
      this.deathBags.push({
        id: this.nextDeathBagId++,
        x: this.player.x + this.player.width / 2,
        y: this.player.y + this.player.height,
        slots: bagSlots,
        createdAt: Date.now(),
      });
    }
    this.mode = 'GAME_OVER';
    this.emitSnapshot();
  }

  private refreshSavedWorlds(): void {
    try {
      const raw = localStorage.getItem(WORLDS_META_KEY);
      let list: WorldSaveMeta[] = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) list = [];
      // Migrate legacy single save as world_1 if metadata is missing
      const legacy = localStorage.getItem(SAVE_KEY);
      if (legacy && !list.some((w) => w.slotId === 'world_1')) {
        try {
          const parsed = JSON.parse(legacy);
          list.unshift({
            slotId: 'world_1',
            name: 'Timberwatch Frontier',
            day: parsed.day || 1,
            biome: 'forest',
            level: parsed.player?.level || 1,
            savedAt: Date.now(),
          });
        } catch {
          // ignore
        }
      }
      list = list
        .filter((w) => !!localStorage.getItem(slotSaveKey(w.slotId)))
        .map((w) => ((w.biome as string) === 'corrupted' ? { ...w, biome: 'forest' as BiomeId } : w));
      this.savedWorlds = list;
      localStorage.setItem(WORLDS_META_KEY, JSON.stringify(list));
    } catch {
      this.savedWorlds = [];
    }
    this.hasSave = this.savedWorlds.length > 0 || !!localStorage.getItem(SAVE_KEY);
  }

  public getSavedWorlds(): WorldSaveMeta[] {
    return this.savedWorlds.map((w) => ({ ...w }));
  }

  public createNewWorldSlot(name?: string): void {
    const num = this.savedWorlds.length + 1;
    const slotId = `world_${Date.now()}`;
    const label = (name && name.trim()) ? name.trim().slice(0, 28) : `Wildreach #${num}`;
    this.activeWorldSlot = slotId;
    this.initNewWorld(true);
    this.saveGame(slotId, label);
  }

  public returnToTitle(): void {
    if (this.mode === 'PLAYING' || this.mode === 'PAUSED') {
      this.saveGame();
    }
    this.mode = 'TITLE';
    this.activeChestKey = null;
    this.activeFurnaceKey = null;
    this.menuOpen = false;
    this.showToast(this.settings.language === 'ar' ? 'تم العودة للقائمة الرئيسية' : 'Returned to main menu', 'loot');
    this.emitSnapshot();
  }

  public deleteWorldSave(slotId: string): void {
    try {
      localStorage.removeItem(slotSaveKey(slotId));
      this.savedWorlds = this.savedWorlds.filter((w) => w.slotId !== slotId);
      localStorage.setItem(WORLDS_META_KEY, JSON.stringify(this.savedWorlds));
      this.hasSave = this.savedWorlds.length > 0 || !!localStorage.getItem(SAVE_KEY);
      if (this.activeWorldSlot === slotId) {
        this.activeWorldSlot = this.savedWorlds[0]?.slotId || 'world_1';
      }
      this.showToast(this.settings.language === 'ar' ? 'تم حذف العالم' : 'World deleted');
      this.emitSnapshot();
    } catch {
      this.showToast('Could not delete world', 'damage');
    }
  }

  private rleEncode(arr: Uint8Array): number[] {
    const out: number[] = [];
    if (arr.length === 0) return out;
    let cur = arr[0];
    let run = 1;
    for (let i = 1; i < arr.length; i++) {
      if (arr[i] === cur && run < 65535) {
        run++;
      } else {
        out.push(cur, run);
        cur = arr[i];
        run = 1;
      }
    }
    out.push(cur, run);
    return out;
  }

  private rleDecode(data: number[], expectedLen: number): Uint8Array {
    const out = new Uint8Array(expectedLen);
    let pos = 0;
    for (let i = 0; i + 1 < data.length && pos < expectedLen; i += 2) {
      const val = data[i];
      const count = Math.min(expectedLen - pos, Math.max(0, data[i + 1]));
      out.fill(val, pos, pos + count);
      pos += count;
    }
    return out;
  }

  public saveGame(slotId?: string, name?: string): void {
    const targetSlot = slotId || this.activeWorldSlot || 'world_1';
    this.activeWorldSlot = targetSlot;
    try {
      const now = Date.now();
      for (const f of this.furnaces.values()) {
        this.catchUpFurnace(f, now);
      }
      const serializedChunks: Array<{
        cx: number;
        tiles: number[];
        bgWalls: number[];
        explored: number[];
        surfaceY: number[];
        modified: boolean;
      }> = [];
      for (const ch of this.chunks.values()) {
        const hasExp = ch.explored.some((v) => v !== 0);
        if (!ch.modified && !hasExp) continue;
        serializedChunks.push({
          cx: ch.cx,
          tiles: this.rleEncode(ch.tiles),
          bgWalls: this.rleEncode(ch.bgWalls),
          explored: this.rleEncode(ch.explored),
          surfaceY: Array.from(ch.surfaceY),
          modified: ch.modified,
        });
      }
      const payload = {
        saveVersion: 4,
        worldGenVersion: this.worldGenVersion,
        grantedArsenalV1: this.grantedArsenalV1,
        grantedArsenalV2: this.grantedArsenalV2,
        savedAt: now,
        seed: this.seed,
        day: this.day,
        timeOfDay: this.timeOfDay,
        weather: this.weather,
        chunks: serializedChunks,
        spawnedChunks: Array.from(this.spawnedChunks),
        props: this.props,
        claims: this.claims,
        survivors: this.survivors,
        wildlife: this.wildlife,
        chests: Array.from(this.chests.values()),
        furnaces: Array.from(this.furnaces.values()),
        crops: Array.from(this.crops.values()),
        deathBags: this.deathBags,
        pendingPropRespawns: this.pendingPropRespawns,
        player: this.player,
      };
      const key = slotSaveKey(targetSlot);
      const prevRaw = localStorage.getItem(key);
      if (prevRaw) {
        try {
          const prev = JSON.parse(prevRaw);
          if (!prev.saveVersion || prev.saveVersion < 2) {
            localStorage.setItem(`wildreach_backup_${targetSlot}`, prevRaw);
          }
        } catch {
          // ignore malformed old backup
        }
      }
      localStorage.setItem(key, JSON.stringify(payload));
      const existing = this.savedWorlds.find((w) => w.slotId === targetSlot);
      const meta: WorldSaveMeta = {
        slotId: targetSlot,
        name: name || existing?.name || (targetSlot === 'world_1' ? 'Timberwatch Frontier' : `Frontier ${this.savedWorlds.length + 1}`),
        day: this.day,
        biome: this.getCurrentBiome(),
        level: this.player.level || 1,
        savedAt: now,
      };
      this.savedWorlds = [meta, ...this.savedWorlds.filter((w) => w.slotId !== targetSlot)].slice(0, 6);
      localStorage.setItem(WORLDS_META_KEY, JSON.stringify(this.savedWorlds));
      this.hasSave = true;
      this.showToast(this.settings.language === 'ar' ? 'تم حفظ العالم' : 'World saved locally');
      this.emitSnapshot();
    } catch {
      this.showToast('Could not save world', 'damage');
    }
  }

  public loadGame(slotId?: string): void {
    const targetSlot = slotId || this.savedWorlds[0]?.slotId || 'world_1';
    try {
      const raw = localStorage.getItem(slotSaveKey(targetSlot));
      if (!raw) {
        this.initNewWorld(true);
        return;
      }
      const data = JSON.parse(raw);
      const isChunkSave = data && data.saveVersion >= 3 && Array.isArray(data.chunks) && !!data.player;
      const legacyHeight =
        data && Array.isArray(data.tiles) && data.tiles.length > 0
          ? data.tiles.length % WORLD_HEIGHT === 0
            ? WORLD_HEIGHT
            : data.tiles.length % 96 === 0
            ? 96
            : 0
          : 0;
      const isLegacyFlatSave = !isChunkSave && legacyHeight > 0 && !!data.player;

      if (!isChunkSave && !isLegacyFlatSave) {
        this.showToast(
          this.settings.language === 'ar' ? 'ملف الحفظ غير صالح — جاري إنشاء عالم جديد' : 'Save corrupted — starting new world',
          'damage'
        );
        this.initNewWorld(true);
        return;
      }

      this.activeWorldSlot = targetSlot;
      this.worldGenVersion = typeof data.worldGenVersion === 'number' ? data.worldGenVersion : 1;
      this.tileMutationSeq++;
      this.propsCacheLen = -1;
      this.hiddenInteriorCache = null;
      this.indoorSetCache = null;
      this.seed = typeof data.seed === 'number' ? data.seed : 42071;
      this.day = typeof data.day === 'number' ? Math.max(1, data.day) : 1;
      this.timeOfDay = typeof data.timeOfDay === 'number' ? data.timeOfDay : 0.36;
      this.weather = data.weather || 'clear';
      this.chunks.clear();
      this.spawnedChunks.clear();
      this.tileDamage.clear();
      this.lastHitTile = null;
      this.turretCooldown.clear();

      const chunkLen = CHUNK_WIDTH * WORLD_HEIGHT;
      if (isChunkSave) {
        if (Array.isArray(data.spawnedChunks)) {
          for (const sc of data.spawnedChunks) {
            if (typeof sc === 'number') this.spawnedChunks.add(sc);
          }
        }
        const rleCount = (arr: unknown): number => {
          if (!Array.isArray(arr)) return 0;
          let sum = 0;
          for (let i = 1; i < arr.length; i += 2) sum += Math.max(0, Number(arr[i]) || 0);
          return sum;
        };
        for (const sc of data.chunks) {
          if (typeof sc?.cx !== 'number') continue;
          const base = generateChunk(sc.cx, this.seed, this.getIdAllocators(), this.worldGenVersion).chunk;
          if (Array.isArray(sc.tiles)) {
            const savedLen = rleCount(sc.tiles);
            const decLen = savedLen > 0 && savedLen < chunkLen ? savedLen : chunkLen;
            const decTiles = this.rleDecode(sc.tiles, decLen);
            base.tiles.set(decTiles.subarray(0, Math.min(decTiles.length, chunkLen)), 0);
          }
          if (Array.isArray(sc.bgWalls)) {
            const savedLen = rleCount(sc.bgWalls);
            const decLen = savedLen > 0 && savedLen < chunkLen ? savedLen : chunkLen;
            const decBg = this.rleDecode(sc.bgWalls, decLen);
            base.bgWalls.set(decBg.subarray(0, Math.min(decBg.length, chunkLen)), 0);
          }
          // Sanitize any legacy purple biome tiles (8 = CorruptedTurf, 9 = CorruptedStone, bgWall 5 = Corrupted)
          for (let ti = 0; ti < base.tiles.length; ti++) {
            const tv = base.tiles[ti];
            if (tv === 8) base.tiles[ti] = TileId.Grass;
            else if (tv === 9) base.tiles[ti] = TileId.Stone;
            if (base.bgWalls[ti] === 5) base.bgWalls[ti] = BgWallId.Stone;
          }
          if (Array.isArray(sc.explored)) {
            const savedLen = rleCount(sc.explored);
            const decLen = savedLen > 0 && savedLen < chunkLen ? savedLen : chunkLen;
            const decExp = this.rleDecode(sc.explored, decLen);
            base.explored.set(decExp.subarray(0, Math.min(decExp.length, chunkLen)), 0);
          }
          if (Array.isArray(sc.surfaceY) && sc.surfaceY.length === CHUNK_WIDTH) {
            base.surfaceY = new Int16Array(sc.surfaceY);
          }
          base.modified = !!sc.modified;
          this.chunks.set(sc.cx, base);
          this.spawnedChunks.add(sc.cx);
        }
      } else {
        // Migrate legacy v1/v2 flat world arrays into infinite chunk format
        const flatH = legacyHeight || WORLD_HEIGHT;
        const legacyW = Math.floor(data.tiles.length / flatH);
        const oldTiles = new Uint8Array(data.tiles);
        const oldBg =
          Array.isArray(data.bgWalls) && data.bgWalls.length === data.tiles.length
            ? new Uint8Array(data.bgWalls)
            : new Uint8Array(data.tiles.length);
        const oldExp =
          Array.isArray(data.explored) && data.explored.length === data.tiles.length
            ? new Uint8Array(data.explored)
            : new Uint8Array(data.tiles.length);
        const numChunks = Math.ceil(legacyW / CHUNK_WIDTH);
        for (let cx = 0; cx < numChunks; cx++) {
          const ch = generateChunk(cx, this.seed, this.getIdAllocators(), this.worldGenVersion).chunk;
          const startX = cx * CHUNK_WIDTH;
          for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
            const gx = startX + lx;
            if (gx >= legacyW) continue;
            if (Array.isArray(data.surfaceY) && data.surfaceY.length === legacyW) {
              ch.surfaceY[lx] = data.surfaceY[gx];
            }
            for (let y = 0; y < flatH; y++) {
              const oi = y * legacyW + gx;
              const ni = y * CHUNK_WIDTH + lx;
              let t = oldTiles[oi];
              if (
                t === TileId.OreCoal ||
                t === TileId.OreCopper ||
                t === TileId.OreIron ||
                t === TileId.OreGold ||
                t === TileId.OreCrystal ||
                t === TileId.OreSulfur
              ) {
                t = y > 68 ? TileId.DeepRock : TileId.Stone;
              }
              if (t === 8) t = TileId.Grass;
              else if (t === 9) t = TileId.Stone;
              ch.tiles[ni] = t;
              ch.bgWalls[ni] = oldBg[oi] === 5 ? BgWallId.Stone : oldBg[oi];
              ch.explored[ni] = oldExp[oi];
            }
          }
          ch.modified = true;
          this.chunks.set(cx, ch);
          this.spawnedChunks.add(cx);
        }
      }

      this.publicZones = [];
      for (const cx of this.chunks.keys()) {
        this.publicZones.push(...getChunkPublicZones(cx, this.seed, this.worldGenVersion));
      }
      this.waterWaves.clear();
      this.wadingSplashCd = 0;
      this.airDropTimer = 300;
      this.airDropWarned = false;
      this.airDrops = [];
      this.helicopters = [];
      this.tanks = [];
      this.syncMilitaryVehicles();

      const rawProps: WorldProp[] = Array.isArray(data.props) ? data.props : [];
      this.props = rawProps
        .filter((pr) => (pr.kind as string) !== 'monolith')
        .map((pr) => {
          const k = pr.kind as string;
          if (k === 'corrupt_tree') return { ...pr, kind: 'oak_tree' as const };
          if (k === 'corrupt_spire') return { ...pr, kind: 'glow_crystal' as const };
          return pr;
        });
      this.nextPropId = this.props.reduce((m, pr) => Math.max(m, (pr.id || 0) + 1), 1);
      this.claims = Array.isArray(data.claims) ? data.claims : [];
      this.nextClaimId = this.claims.reduce((m, cl) => Math.max(m, (cl.id || 0) + 1), 2);
      if (Array.isArray(data.survivors) && data.survivors.length > 0) {
        this.survivors = data.survivors;
      }
      for (const s of this.survivors) {
        if (s.baseTx === undefined) {
          s.baseTx = Math.floor(s.homeX / TILE_SIZE);
          s.baseTy = this.getSurfaceY(s.baseTx) || Math.floor(s.y / TILE_SIZE) + 2;
        }
        if (s.wood === undefined) s.wood = 12;
        if (s.stone === undefined) s.stone = 4;
        if (s.iron === undefined) s.iron = 0;
        if (s.buildStage === undefined) s.buildStage = 0;
        if (s.upgradeStage === undefined) s.upgradeStage = 0;
        if (s.buildTimer === undefined) s.buildTimer = 2;
        if (s.gatherTimer === undefined) s.gatherTimer = 1;
        if (s.attackCooldown === undefined) s.attackCooldown = 0;
        if (s.hurtTimer === undefined) s.hurtTimer = 0;
        if (s.hitFlash === undefined) s.hitFlash = 0;
        if (s.deadTimer === undefined) s.deadTimer = 0;
        if (s.damage === undefined) s.damage = s.alwaysHostile ? 14 : 11;
        // Ensure AI survivor base interiors have background walls for proper interior blackout
        if ((s.buildStage || 0) >= 6 && s.baseTx !== undefined && s.baseTy !== undefined) {
          for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -3; dy <= -1; dy++) {
              if (this.getBgWall(s.baseTx + dx, s.baseTy + dy) === BgWallId.None) {
                this.setBgWall(s.baseTx + dx, s.baseTy + dy, BgWallId.Wood);
              }
            }
          }
        }
      }
      const wildSizes: Record<WildlifeEntity['kind'], { w: number; h: number }> = {
        rabbit: { w: 30, h: 24 },
        deer: { w: 44, h: 42 },
        wolf: { w: 44, h: 32 },
        bear: { w: 56, h: 44 },
      };
      this.wildlife = Array.isArray(data.wildlife)
        ? data.wildlife.map((w: WildlifeEntity) => {
            const sz = wildSizes[w.kind];
            if (!sz || (w.width >= sz.w && w.height >= sz.h)) return w;
            const dy = sz.h - w.height;
            return { ...w, width: sz.w, height: sz.h, y: w.y - dy };
          })
        : [];
      this.nextWildId = this.wildlife.reduce((m, w) => Math.max(m, (w.id || 0) + 1), 1);
      this.nextEnemyId = this.enemies.reduce((m, e) => Math.max(m, (e.id || 0) + 1), 1);
      this.chests.clear();
      if (Array.isArray(data.chests)) {
        for (const c of data.chests) {
          if (c && typeof c.key === 'string' && Array.isArray(c.slots)) {
            const cleanSlots = c.slots.map((sl: InventorySlot | null) =>
              sl && sl.itemId === 'rift_stone' ? { ...sl, itemId: 'stone' } : sl
            );
            this.chests.set(c.key, { key: c.key, slots: cleanSlots, label: c.label });
          }
        }
      }
      const now = Date.now();
      this.furnaces.clear();
      if (Array.isArray(data.furnaces)) {
        for (const f of data.furnaces) {
          if (f && typeof f.key === 'string') {
            const st: FurnaceState = {
              key: f.key,
              input: f.input || null,
              fuel: f.fuel || null,
              output: f.output || null,
              progress: typeof f.progress === 'number' ? f.progress : 0,
              burnRemaining: typeof f.burnRemaining === 'number' ? f.burnRemaining : 0,
              burnMax: typeof f.burnMax === 'number' ? f.burnMax : 1,
              active: !!f.active,
              lastUpdatedAt: typeof f.lastUpdatedAt === 'number' ? f.lastUpdatedAt : now,
            };
            this.catchUpFurnace(st, now);
            this.furnaces.set(st.key, st);
          }
        }
      }
      this.crops.clear();
      if (Array.isArray(data.crops)) {
        for (const cr of data.crops) {
          if (cr && typeof cr.key === 'string') {
            const crop: CropTile = { ...cr };
            const elapsed = Math.min(7200, Math.max(0, (now - (crop.lastUpdatedAt || now)) / 1000));
            crop.growthProgress += elapsed;
            crop.stage = Math.min(3, Math.floor(crop.growthProgress / 30));
            crop.lastUpdatedAt = now;
            this.crops.set(crop.key, crop);
          }
        }
      }
      this.deathBags = Array.isArray(data.deathBags) ? data.deathBags : [];
      this.nextDeathBagId = this.deathBags.reduce((m, b) => Math.max(m, (b.id || 0) + 1), 1);
      this.pendingPropRespawns = Array.isArray(data.pendingPropRespawns) ? data.pendingPropRespawns : [];
      this.activeFurnaceKey = null;
      this.activeChestKey = null;
      this.activeDeathBagId = null;
      this.player = data.player;
      if (typeof this.player.xp !== 'number') this.player.xp = 0;
      if (typeof this.player.maxXp !== 'number') this.player.maxXp = 100;
      if (typeof this.player.level !== 'number') this.player.level = 1;
      if (typeof this.player.hotbarIndex !== 'number') this.player.hotbarIndex = 0;
      if (typeof this.player.temperature !== 'number') this.player.temperature = 68;
      // Initialize magazine counts on any loaded firearms missing magAmmo & sanitize legacy rift_stone
      for (const sl of this.player.inventory) {
        if (!sl) continue;
        if (sl.itemId === 'rift_stone') sl.itemId = 'stone';
        const def = ITEMS[sl.itemId];
        if (def?.toolKind === 'gun' && def.magSize && sl.magAmmo === undefined) {
          sl.magAmmo = def.magSize;
        }
      }
      // Grant full weapons showcase (including Bolt Sniper + ammo) once on legacy saved worlds
      this.grantedArsenalV1 = !!data.grantedArsenalV1;
      if (!this.grantedArsenalV1) {
        const showcaseWeapons: Array<[string, number]> = [
          ['sniper_rifle', 1],
          ['assault_rifle', 1],
          ['smg', 1],
          ['shotgun', 1],
          ['heavy_revolver', 1],
          ['rust_pistol', 1],
          ['scout_rifle', 1],
          ['crossbow', 1],
          ['hunting_bow', 1],
          ['crystal_sword', 1],
          ['iron_sword', 1],
          ['wood_spear', 1],
          ['c4_charge', 5],
          ['satchel_charge', 6],
          ['grenade', 8],
        ];
        for (const [wid, cnt] of showcaseWeapons) {
          if (!this.hasItems(wid, 1)) {
            this.addItem(wid, cnt);
          }
        }
        if (this.getItemCount('bullet') < 160) this.addItem('bullet', 160);
        if (this.getItemCount('arrow') < 60) this.addItem('arrow', 60);
        this.grantedArsenalV1 = true;
      }
      // Grant V2 Heavy/Incendiary Arsenal once on existing saves
      this.grantedArsenalV2 = !!data.grantedArsenalV2;
      if (!this.grantedArsenalV2) {
        const v2Items: Array<[string, number]> = [
          ['rocket_launcher', 1],
          ['grenade_launcher', 1],
          ['flamethrower', 1],
          ['fire_torch', 1],
          ['rocket_ammo', 24],
          ['fuel_can', 160],
          ['grenade', 18],
          ['ladder', 24],
        ];
        for (const [wid, cnt] of v2Items) {
          if (!this.hasItems(wid, wid === 'rocket_ammo' || wid === 'fuel_can' ? 10 : 1)) {
            this.addItem(wid, cnt);
          }
        }
        this.grantedArsenalV2 = true;
      }
      if (typeof this.player.oxygen !== 'number') this.player.oxygen = 100;
      if (typeof this.player.maxOxygen !== 'number') this.player.maxOxygen = 100;
      this.burningTiles.clear();
      this.underwaterBlend = 0;
      this.inWaterHead = false;
      this.survivorRoamState.clear();
      this.isScoped = false;
      this.scopeZoomBlend = 0;
      this.scopeLookX = 0;
      this.scopeLookY = 0;
      this.scopedHasTarget = false;
      this.waterFlowTimer = 0;
      this.shellCasings = [];
      this.hitMarkerTimer = 0;
      this.player.reloading = false;
      this.player.reloadTimer = 0;
      this.reloadSlotIdx = -1;
      this.aiDoorCloseTimers.clear();
      this.survivorCombatAi.clear();
      if (this.worldGenVersion < 2) {
        this.bootstrapAiStarterBases();
      }
      this.hazardTickCd = 0;
      this.player.actionTimer = 0;
      this.player.actionType = null;
      this.mode = 'PLAYING';
      this.audio.unlock();
      this.showToast(this.settings.language === 'ar' ? 'تم تحميل العالم' : 'World loaded');
      this.emitSnapshot();
    } catch {
      this.initNewWorld(true);
    }
  }

  public setPanelRequestHandler(cb: ((panel: 'furnace' | 'chest') => void) | null): void {
    this.onPanelRequest = cb;
  }

  public closeStationPanels(): void {
    this.activeFurnaceKey = null;
    this.activeChestKey = null;
    this.activeDeathBagId = null;
    this.emitSnapshot();
  }

  public start(): void {
    if (this.rafId !== null) return;
    void this.mp.connect(2500);
    this.lastTime = performance.now();
    const tick = (now: number) => {
      const rawDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      this.lastFrameTimeMs = rawDt * 1000;
      if (this.lastFrameTimeMs > 25 && this.mode === 'PLAYING') {
        this.longFrameCount++;
      }
      const dt = Math.min(0.05, Math.max(0.001, rawDt));

      this.fpsAccum += rawDt;
      this.fpsFrames++;
      if (this.fpsAccum >= 0.5) {
        this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
        this.fpsAccum = 0;
        this.fpsFrames = 0;
      }

      if (this.mode === 'PLAYING' || this.mode === 'TITLE') {
        this.accumulator += dt;
        const fixedDt = 1 / 60;
        while (this.accumulator >= fixedDt) {
          this.update(fixedDt, this.mode === 'TITLE');
          this.accumulator -= fixedDt;
        }
      }

      this.render();

      if (this.mode === 'PLAYING' && (!this.menuOpen || this.activeFurnaceKey !== null)) {
        this.snapshotTimer += dt;
        if (this.snapshotTimer >= (this.activeFurnaceKey !== null ? 0.35 : 0.28)) {
          this.snapshotTimer = 0;
          this.emitSnapshot();
        }
      }

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.mp.disconnect();
  }

  public resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const maxDpr = this.settings.graphics === 'low' ? 1.25 : this.settings.graphics === 'medium' ? 1.5 : 2.0;
    this.dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const w = Math.max(320, parent.clientWidth);
    const h = Math.max(200, parent.clientHeight);
    // Responsive horizontal landscape zoom: reveal more of the world on shorter mobile landscape viewports
    const isLandscape = w >= h;
    if (isLandscape && h < 560) {
      this.baseCameraZoom = Math.max(0.7, Math.min(1, h / 540));
    } else if (isLandscape && w > 1200) {
      this.baseCameraZoom = Math.min(1.08, Math.max(0.92, h / 780));
    } else {
      this.baseCameraZoom = 1;
    }
    this.cameraZoom = this.baseCameraZoom * (1 - 0.48 * this.scopeZoomBlend);
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.ctx.setTransform(this.dpr * this.cameraZoom, 0, 0, this.dpr * this.cameraZoom, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
  }

  public getViewSize(): { w: number; h: number } {
    const scale = Math.max(0.22, this.dpr * this.cameraZoom);
    return { w: this.canvas.width / scale, h: this.canvas.height / scale };
  }

  private chunkCoord(tx: number): number {
    return Math.floor(tx / CHUNK_WIDTH);
  }

  private localTileX(tx: number): number {
    return ((tx % CHUNK_WIDTH) + CHUNK_WIDTH) % CHUNK_WIDTH;
  }

  private tileKey(tx: number, ty: number): string {
    return `${tx},${ty}`;
  }

  private getIdAllocators(): ChunkIdAllocators {
    return {
      nextPropId: () => this.nextPropId++,
      nextEnemyId: () => this.nextEnemyId++,
      nextWildlifeId: () => this.nextWildId++,
      nextSurvivorId: () => this.nextSurvivorId++,
    };
  }

  private ensureChunk(cx: number): WorldChunk {
    const existing = this.chunks.get(cx);
    if (existing) return existing;
    const res = generateChunk(cx, this.seed, this.getIdAllocators(), this.worldGenVersion);
    this.chunks.set(cx, res.chunk);
    if (!this.spawnedChunks.has(cx)) {
      this.spawnedChunks.add(cx);
      this.props.push(...res.props);
      this.propsCacheLen = -1;
      if (!this.mp?.isConnected()) {
        this.enemies.push(...res.enemies);
      } else if (!this.applyingRemote && this.mode === 'PLAYING') {
        this.mp.sendChunkDiscovery({
          cx,
          chests: res.lootChests || [],
          enemies: res.enemies || [],
        });
      }
      this.wildlife.push(...res.wildlife);
      this.publicZones.push(...res.publicZones);
      if (res.survivors && res.survivors.length > 0) {
        for (const bs of res.survivors) {
          if (!this.survivors.some((ex) => ex.id === bs.id)) {
            this.survivors.push(bs);
          }
        }
      }
      for (const ch of res.lootChests) {
        if (!this.chests.has(ch.key)) {
          this.chests.set(ch.key, ch);
        }
      }
    }
    return res.chunk;
  }

  private getPublicZoneBlockingClaim(tx: number, ty: number, radiusTiles = 12): PublicZone | null {
    const rLeft = tx - radiusTiles;
    const rRight = tx + radiusTiles;
    const rTop = ty - 10;
    const rBot = ty + 10;
    for (const z of this.publicZones) {
      if (tx >= z.minTx - 2 && tx <= z.maxTx + 2 && ty >= z.minTy - 4 && ty <= z.maxTy + 4) {
        return z;
      }
      if (rRight >= z.minTx && rLeft <= z.maxTx && rBot >= z.minTy && rTop <= z.maxTy) {
        return z;
      }
    }
    return null;
  }

  private getTile(tx: number, ty: number): TileId {
    if (ty < 0) return TileId.Air;
    if (ty >= WORLD_HEIGHT) return TileId.DeepRock;
    const ch = this.ensureChunk(this.chunkCoord(tx));
    return ch.tiles[ty * CHUNK_WIDTH + this.localTileX(tx)] as TileId;
  }

  private setTile(tx: number, ty: number, tile: TileId): void {
    if (ty < 0 || ty >= WORLD_HEIGHT) return;
    const ch = this.ensureChunk(this.chunkCoord(tx));
    const idx = ty * CHUNK_WIDTH + this.localTileX(tx);
    ch.tiles[idx] = tile;
    ch.modified = true;
    this.tileMutationSeq++;
    this.tileDamage.delete(this.tileKey(tx, ty));
    if (!this.applyingRemote && this.mp?.isConnected() && this.mode === 'PLAYING') {
      this.mp.sendTileUpdate({ tx, ty, tile, bgWall: ch.bgWalls[idx] as BgWallId });
    }
  }

  private getBgWall(tx: number, ty: number): BgWallId {
    if (ty < 0 || ty >= WORLD_HEIGHT) return BgWallId.None;
    const ch = this.ensureChunk(this.chunkCoord(tx));
    return ch.bgWalls[ty * CHUNK_WIDTH + this.localTileX(tx)] as BgWallId;
  }

  private setBgWall(tx: number, ty: number, bg: BgWallId): void {
    if (ty < 0 || ty >= WORLD_HEIGHT) return;
    const ch = this.ensureChunk(this.chunkCoord(tx));
    const idx = ty * CHUNK_WIDTH + this.localTileX(tx);
    ch.bgWalls[idx] = bg;
    ch.modified = true;
    this.tileMutationSeq++;
    if (!this.applyingRemote && this.mp?.isConnected() && this.mode === 'PLAYING') {
      this.mp.sendTileUpdate({ tx, ty, tile: ch.tiles[idx] as TileId, bgWall: bg });
    }
  }

  private getVariant(tx: number, ty: number): number {
    if (ty < 0 || ty >= WORLD_HEIGHT) return 0;
    const ch = this.ensureChunk(this.chunkCoord(tx));
    return ch.variants[ty * CHUNK_WIDTH + this.localTileX(tx)];
  }

  private getSurfaceY(tx: number): number {
    const ch = this.chunks.get(this.chunkCoord(tx));
    if (ch) return ch.surfaceY[this.localTileX(tx)];
    return computeSurfaceY(tx, this.seed);
  }

  private isExplored(tx: number, ty: number): boolean {
    if (ty < 0 || ty >= WORLD_HEIGHT) return false;
    const ch = this.chunks.get(this.chunkCoord(tx));
    if (!ch) return false;
    return ch.explored[ty * CHUNK_WIDTH + this.localTileX(tx)] !== 0;
  }

  private setExplored(tx: number, ty: number): void {
    if (ty < 0 || ty >= WORLD_HEIGHT) return;
    const ch = this.ensureChunk(this.chunkCoord(tx));
    ch.explored[ty * CHUNK_WIDTH + this.localTileX(tx)] = 1;
  }

  public triggerDropPlatform(): void {
    if (this.isOnPlatform()) {
      this.dropPlatformTimer = 0.24;
    }
  }

  public isOnPlatform(): boolean {
    if (!this.player) return false;
    const p = this.player;
    if (p.onLadder || p.inWater || !p.onGround) return false;
    const lTx = Math.floor((p.x + 3) / TILE_SIZE);
    const rTx = Math.floor((p.x + p.width - 3) / TILE_SIZE);
    const underTy = Math.floor((p.y + p.height + 3) / TILE_SIZE);
    let hasPlatform = false;
    for (let tx = lTx; tx <= rTx; tx++) {
      const m = TILE_META[this.getTile(tx, underTy)];
      if (m.solid) return false;
      if (m.platform) hasPlatform = true;
    }
    return hasPlatform;
  }

  public isNearLadder(): boolean {
    if (!this.player) return false;
    const p = this.player;
    const lTx = Math.floor((p.x + 2) / TILE_SIZE);
    const rTx = Math.floor((p.x + p.width - 2) / TILE_SIZE);
    const topTy = Math.floor((p.y + 4) / TILE_SIZE);
    const botTy = Math.floor((p.y + p.height + 6) / TILE_SIZE);
    for (let ty = topTy; ty <= botTy; ty++) {
      for (let tx = lTx; tx <= rTx; tx++) {
        if (this.getTile(tx, ty) === TileId.Ladder) return true;
      }
    }
    return false;
  }

  public showToast(msg: string, kind: 'info' | 'loot' | 'damage' | 'level' = 'info'): void {
    this.toastMessage = msg;
    this.toastKind = kind;
    this.toastTimer = kind === 'level' ? 3.4 : 2.6;
    this.emitSnapshot();
  }

  public gainXp(amount: number): void {
    if (!this.player || amount <= 0) return;
    this.player.xp += amount;
    let leveled = false;
    while (this.player.xp >= this.player.maxXp) {
      this.player.xp -= this.player.maxXp;
      this.player.level += 1;
      this.player.maxXp = Math.round(100 * Math.pow(1.28, this.player.level - 1));
      this.player.maxHp += 10;
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 28);
      leveled = true;
    }
    if (leveled) {
      this.audio.playHeal();
      this.vfx.burst(this.player.x + 11, this.player.y + 18, ['#f6c762', '#fff4bf', '#d99a2b'], 18, 120, 4.5, -45, 'circle');
      this.vfx.floatText(this.player.x + 11, this.player.y - 16, `LVL ${this.player.level}!`, '#ffd97d');
      this.showToast(
        this.settings.language === 'ar'
          ? `ارتقيت للمستوى ${this.player.level}! (+10 صحة قصوى)`
          : `Level Up! Reached Lv.${this.player.level} (+10 Max HP)`,
        'level'
      );
    }
  }

  public clearDialogue(): void {
    this.survivorDialogue = null;
    this.emitSnapshot();
  }

  public hasScopeWeaponEquipped(): boolean {
    if (this.activeBuildTile !== null || this.upgradeMode || !this.player) return false;
    const sl = this.player.hotbarIndex >= 0 ? this.player.inventory[this.player.hotbarIndex] : null;
    const def = sl ? ITEMS[sl.itemId] : undefined;
    return !!def?.canScope;
  }

  public toggleScope(): void {
    if (!this.hasScopeWeaponEquipped()) {
      if (this.isScoped) {
        this.isScoped = false;
        this.scopedHasTarget = false;
        this.emitSnapshot();
      }
      return;
    }
    if (this.player.reloading) return;
    this.isScoped = !this.isScoped;
    this.scopedHasTarget = false;
    if (this.isScoped) {
      // Default laser aim cleanly ahead until the player taps/points somewhere
      this.player.aimAngle = this.player.facing === 1 ? 0 : Math.PI;
    }
    this.audio.playPlace(true);
    this.emitSnapshot();
  }

  public setScopedAimScreen(screenX: number, screenY: number): void {
    if (!this.isScoped || !this.player) return;
    this.scopedHasTarget = true;
    this.scopedTargetX = this.camX + screenX / Math.max(0.22, this.cameraZoom);
    this.scopedTargetY = this.camY + screenY / Math.max(0.22, this.cameraZoom);
    const p = this.player;
    const dx = this.scopedTargetX - (p.x + p.width / 2);
    const dy = this.scopedTargetY - (p.y + 15);
    if (Math.hypot(dx, dy) > 6) {
      p.aimAngle = Math.atan2(dy, dx);
      p.facing = Math.cos(p.aimAngle) >= 0 ? 1 : -1;
    }
  }

  public selectHotbar(index: number): void {
    if (index < 0 || index >= HOTBAR_SIZE) return;
    // Pressing the already-equipped slot unequips it so hands are empty and it cannot be used
    this.player.hotbarIndex = this.player.hotbarIndex === index ? -1 : index;
    this.activeBuildTile = null;
    this.upgradeMode = false;
    if (!this.hasScopeWeaponEquipped()) this.isScoped = false;
    if (this.wildAiEventHook) {
      const eq = this.player.hotbarIndex >= 0 ? this.player.inventory[this.player.hotbarIndex] : null;
      this.wildAiEventHook({ type: 'select_hotbar', index: this.player.hotbarIndex, itemId: eq ? eq.itemId : null });
    }
    this.syncInventoryToServer();
    this.emitSnapshot();
  }

  public setMenuOpen(open: boolean): void {
    this.menuOpen = open;
    if (open) {
      this.input.left = false;
      this.input.right = false;
      this.input.up = false;
      this.input.down = false;
      this.input.mouseDown = false;
      this.input.rightMouseDown = false;
      this.input.touchMoveX = 0;
      this.input.touchMoveY = 0;
      this.input.touchAction = false;
      this.input.touchAttack = false;
      this.input.touchMine = false;
      this.input.touchJumpHeld = false;
      this.input.touchShootActive = false;
      this.input.touchShootAimX = 0;
      this.input.touchShootAimY = 0;
      this.input.touchDropPlatform = false;
      this.input.touchClimbUp = false;
      this.input.touchClimbDown = false;
    }
  }

  public setBuildTile(tileId: TileId | null): void {
    this.activeBuildTile = tileId;
    this.upgradeMode = false;
    if (tileId !== null) {
      this.isScoped = false;
      const name = TILE_META[tileId]?.name || 'Structure';
      this.showToast(
        this.settings.language === 'ar'
          ? `وضع البناء: ${name}`
          : `Build Mode: ${name}`
      );
    } else {
      this.emitSnapshot();
    }
  }

  public setUpgradeMode(on: boolean): void {
    this.upgradeMode = on;
    if (on) {
      this.activeBuildTile = null;
      this.isScoped = false;
    }
    this.emitSnapshot();
  }

  public renameClaim(claimId: number, newName: string): void {
    const c = this.claims.find((cl) => cl.id === claimId);
    if (c && newName.trim()) {
      c.name = newName.trim().slice(0, 28);
      this.mp?.sendClaimUpdate({ op: 'upsert', claim: { ...c } });
      this.showToast(`Territory renamed to ${c.name}`);
      this.emitSnapshot();
    }
  }

  public expandClaim(claimId: number): void {
    const c = this.claims.find((cl) => cl.id === claimId);
    if (!c) return;
    if (c.level >= 3) {
      this.showToast('Claim already at maximum level');
      return;
    }
    const blockedPublic = this.getPublicZoneBlockingClaim(c.tx, c.ty, c.radiusTiles + 6);
    if (blockedPublic) {
      this.showToast(
        this.settings.language === 'ar'
          ? `لا يمكن التوسيع داخل مكان عام (${blockedPublic.label})`
          : `Cannot expand into public area (${blockedPublic.label})`,
        'damage'
      );
      return;
    }
    if (!this.hasItems('wood', 20)) {
      this.showToast(this.settings.language === 'ar' ? 'يتطلب 20 خشب لتوسيع المنطقة' : 'Requires 20 Wood to expand territory');
      return;
    }
    this.consumeItems('wood', 20);
    c.level += 1;
    c.radiusTiles += 6;
    this.mp?.sendClaimUpdate({ op: 'upsert', claim: { ...c } });
    this.audio.playPlace(true);
    this.showToast(`Expanded ${c.name} perimeter to ${c.radiusTiles} tiles`);
    this.emitSnapshot();
  }

  public getItemCount(itemId: string): number {
    let total = 0;
    for (const s of this.player.inventory) {
      if (s && s.itemId === itemId) total += s.count;
    }
    return total;
  }

  public hasItems(itemId: string, count: number): boolean {
    return this.getItemCount(itemId) >= count;
  }

  public consumeItems(itemId: string, count: number): boolean {
    if (!this.hasItems(itemId, count)) return false;
    let rem = count;
    for (let i = 0; i < this.player.inventory.length && rem > 0; i++) {
      const s = this.player.inventory[i];
      if (!s || s.itemId !== itemId) continue;
      if (s.count <= rem) {
        rem -= s.count;
        this.player.inventory[i] = null;
      } else {
        s.count -= rem;
        rem = 0;
      }
    }
    this.syncInventoryToServer();
    return true;
  }

  public canFitItem(itemId: string): boolean {
    const def = ITEMS[itemId];
    if (!def) return false;
    for (const s of this.player.inventory) {
      if (!s) return true;
      if (def.maxStack > 1 && s.itemId === itemId && s.count < def.maxStack) return true;
    }
    return false;
  }

  public addItem(itemId: string, count = 1, durabilityOverride?: number): boolean {
    const def = ITEMS[itemId];
    if (!def) return false;
    let rem = count;
    // Stack onto existing slots first (only for stackable non-tool items)
    if (def.maxStack > 1 || durabilityOverride === undefined) {
      for (let i = 0; i < this.player.inventory.length && rem > 0; i++) {
        const s = this.player.inventory[i];
        if (s && s.itemId === itemId && s.count < def.maxStack) {
          const take = Math.min(rem, def.maxStack - s.count);
          s.count += take;
          rem -= take;
        }
      }
    }
    // Fill empty slots
    for (let i = 0; i < this.player.inventory.length && rem > 0; i++) {
      if (!this.player.inventory[i]) {
        const take = Math.min(rem, def.maxStack);
        this.player.inventory[i] = {
          itemId,
          count: take,
          durability: durabilityOverride !== undefined ? durabilityOverride : def.maxDurability,
          magAmmo: def.toolKind === 'gun' && def.magSize ? def.magSize : undefined,
        };
        rem -= take;
      }
    }
    if (rem < count) this.syncInventoryToServer();
    return rem < count;
  }

  public craftRecipe(recipeId: string, ingredients: { itemId: string; count: number }[], outputId: string, outputCount: number, station?: 'workbench' | 'furnace' | 'campfire'): void {
    const near = this.getNearStations();
    if (station && !near[station]) {
      this.showToast(`Move closer to a ${station} to craft this`);
      return;
    }
    for (const ing of ingredients) {
      if (!this.hasItems(ing.itemId, ing.count)) {
        this.showToast(`Missing ${ITEMS[ing.itemId]?.name || ing.itemId}`);
        return;
      }
    }
    for (const ing of ingredients) {
      this.consumeItems(ing.itemId, ing.count);
    }
    this.addItem(outputId, outputCount);
    this.gainXp(18);
    this.audio.playCraft();
    this.showToast(`Crafted ${outputCount}× ${ITEMS[outputId]?.name || recipeId}`, 'loot');
    this.vfx.floatText(this.player.x + this.player.width / 2, this.player.y - 12, `+${outputCount} ${ITEMS[outputId]?.name}`, '#9ef0b5');
    this.wildAiEventHook?.({ type: 'craft', recipeId, outputId, outputCount, station });
    this.syncInventoryToServer(true);
    this.emitSnapshot();
  }

  public useInventorySlot(slotIdx: number): void {
    if (slotIdx < 0 || slotIdx >= this.player.inventory.length) return;
    const slot = this.player.inventory[slotIdx];
    if (!slot) return;
    const def = ITEMS[slot.itemId];
    if (!def) return;

    if (def.category === 'consumable') {
      const hpBefore = this.player.hp;
      const hungerBefore = this.player.hunger;
      const thirstBefore = this.player.thirst;
      const consumedItemId = slot.itemId;
      if (def.healHp) this.player.hp = Math.min(this.player.maxHp, this.player.hp + def.healHp);
      if (def.healHunger) this.player.hunger = Math.min(this.player.maxHunger, this.player.hunger + def.healHunger);
      if (def.healThirst) this.player.thirst = Math.min(this.player.maxThirst, this.player.thirst + def.healThirst);
      slot.count -= 1;
      if (slot.count <= 0) this.player.inventory[slotIdx] = null;
      this.player.actionType = 'heal';
      this.player.actionDuration = 0.55;
      this.player.actionTimer = 0.55;
      this.audio.playHeal();
      this.vfx.burst(this.player.x + 11, this.player.y + 18, ['#6ee7b7', '#d1fae5'], 10, 75, 4, -40, 'circle');
      this.showToast(`Used ${def.name}`, 'loot');
      this.wildAiEventHook?.({ type: 'consume', itemId: consumedItemId, hpBefore, hungerBefore, thirstBefore });
      this.syncInventoryToServer();
      this.emitSnapshot();
    } else if (def.category === 'armor' && def.armorSlot) {
      const prev = this.player.equipment[def.armorSlot];
      this.player.equipment[def.armorSlot] = slot.itemId;
      this.player.inventory[slotIdx] = prev ? { itemId: prev, count: 1 } : null;
      this.audio.playPlace(true);
      this.showToast(`Equipped ${def.name}`);
      this.syncInventoryToServer(true);
      this.emitSnapshot();
    } else if (slotIdx < HOTBAR_SIZE) {
      this.selectHotbar(slotIdx);
    } else {
      // Swap into active hotbar slot (or slot 0 if unequipped)
      const targetHotbar = this.player.hotbarIndex >= 0 ? this.player.hotbarIndex : 0;
      const temp = this.player.inventory[targetHotbar];
      this.player.inventory[targetHotbar] = slot;
      this.player.inventory[slotIdx] = temp;
      this.player.hotbarIndex = targetHotbar;
      this.syncInventoryToServer();
      this.emitSnapshot();
    }
  }

  public swapInventorySlots(fromIdx: number, toIdx: number): void {
    if (
      fromIdx === toIdx ||
      fromIdx < 0 ||
      toIdx < 0 ||
      fromIdx >= this.player.inventory.length ||
      toIdx >= this.player.inventory.length
    ) {
      return;
    }
    const a = this.player.inventory[fromIdx];
    const b = this.player.inventory[toIdx];
    if (!a) return;
    if (b && a.itemId === b.itemId) {
      const def = ITEMS[a.itemId];
      const maxStack = def?.maxStack || 99;
      const space = maxStack - b.count;
      if (space > 0) {
        const take = Math.min(space, a.count);
        b.count += take;
        a.count -= take;
        if (a.count <= 0) this.player.inventory[fromIdx] = null;
        this.syncInventoryToServer();
        this.emitSnapshot();
        return;
      }
    }
    this.player.inventory[fromIdx] = b;
    this.player.inventory[toIdx] = a;
    this.syncInventoryToServer();
    this.emitSnapshot();
  }

  public dropInventorySlot(slotIdx: number): void {
    if (slotIdx < 0 || slotIdx >= this.player.inventory.length) return;
    const slot = this.player.inventory[slotIdx];
    if (!slot) return;
    const def = ITEMS[slot.itemId];
    this.spawnDrop(
      this.player.x + this.player.width / 2 + this.player.facing * 26,
      this.player.y + 18,
      slot.itemId,
      slot.count
    );
    this.player.inventory[slotIdx] = null;
    if (this.player.hotbarIndex === slotIdx) this.player.hotbarIndex = -1;
    this.showToast(`Dropped ${slot.count}× ${def?.name || slot.itemId}`);
    this.syncInventoryToServer(true);
    this.emitSnapshot();
  }

  public splitInventorySlot(slotIdx: number, amount: number): void {
    if (slotIdx < 0 || slotIdx >= this.player.inventory.length) return;
    const src = this.player.inventory[slotIdx];
    if (!src || src.count <= 1) return;
    const take = Math.max(1, Math.min(src.count - 1, Math.floor(amount)));
    const emptyIdx = this.player.inventory.findIndex((s) => !s);
    if (emptyIdx < 0) {
      this.showToast(this.settings.language === 'ar' ? 'لا توجد خانة فارغة للتقسيم' : 'No empty slot to split into', 'damage');
      return;
    }
    src.count -= take;
    this.player.inventory[emptyIdx] = { ...src, count: take };
    this.audio.playPickup();
    this.syncInventoryToServer();
    this.emitSnapshot();
  }

  public reloadWeapon(): void {
    const p = this.player;
    if (p.reloading) return;
    let targetIdx = p.hotbarIndex;
    let slot = targetIdx >= 0 ? p.inventory[targetIdx] : null;
    let def = slot ? ITEMS[slot.itemId] : undefined;
    if (!def || def.toolKind !== 'gun') {
      const idx = p.inventory.findIndex((s) => s && ITEMS[s.itemId]?.toolKind === 'gun');
      if (idx >= 0) {
        targetIdx = idx;
        slot = p.inventory[idx];
        def = ITEMS[slot!.itemId];
      }
    }
    if (!slot || !def || def.toolKind !== 'gun' || !def.magSize) return;
    const curMag = slot.magAmmo ?? def.magSize;
    if (curMag >= def.magSize) return;
    const ammoId = def.ammoId || 'bullet';
    if (!this.hasItems(ammoId, 1)) {
      this.showToast(
        this.settings.language === 'ar' ? 'لا يوجد رصاص في الحقيبة!' : 'Out of Brass Rounds!',
        'damage'
      );
      return;
    }
    this.reloadSlotIdx = targetIdx;
    this.reloadDuration = def.reloadTime || 1.45;
    p.reloading = true;
    p.reloadTimer = this.reloadDuration;
    this.isScoped = false;
    this.audio.playPlace(true);
    this.emitSnapshot();
  }

  public sortInventory(): void {
    // Merge stacks & sort backpack slots (8..INVENTORY_SIZE-1), keeping hotbar untouched
    const raw = this.player.inventory.slice(HOTBAR_SIZE).filter((s): s is InventorySlot => !!s);
    const merged: InventorySlot[] = [];
    for (const s of raw) {
      const def = ITEMS[s.itemId];
      const maxStack = def?.maxStack || 99;
      let rem = s.count;
      if (!s.durability && maxStack > 1) {
        for (const m of merged) {
          if (m.itemId === s.itemId && m.count < maxStack) {
            const take = Math.min(rem, maxStack - m.count);
            m.count += take;
            rem -= take;
          }
        }
      }
      while (rem > 0) {
        const take = Math.min(rem, maxStack);
        merged.push({ ...s, count: take });
        rem -= take;
      }
    }
    const catOrder: Record<string, number> = {
      weapon: 0,
      tool: 1,
      armor: 2,
      consumable: 3,
      ammo: 4,
      building: 5,
      station: 6,
      resource: 7,
    };
    merged.sort((a, b) => {
      const da = ITEMS[a.itemId];
      const db = ITEMS[b.itemId];
      const ca = catOrder[da?.category || 'resource'] ?? 9;
      const cb = catOrder[db?.category || 'resource'] ?? 9;
      if (ca !== cb) return ca - cb;
      return (da?.name || a.itemId).localeCompare(db?.name || b.itemId);
    });
    for (let i = HOTBAR_SIZE; i < INVENTORY_SIZE; i++) {
      this.player.inventory[i] = merged[i - HOTBAR_SIZE] || null;
    }
    this.audio.playPickup();
    this.showToast(this.settings.language === 'ar' ? 'تم ترتيب الحقيبة' : 'Backpack sorted');
    this.syncInventoryToServer();
    this.emitSnapshot();
  }

  public unequipArmor(slot: 'head' | 'chest' | 'legs'): void {
    const id = this.player.equipment[slot];
    if (!id) return;
    if (this.addItem(id, 1)) {
      this.player.equipment[slot] = null;
      this.syncInventoryToServer(true);
      this.emitSnapshot();
    } else {
      this.showToast('Inventory full', 'damage');
    }
  }

  public getDefense(): number {
    let d = 0;
    const { head, chest, legs } = this.player.equipment;
    if (head && ITEMS[head]?.defense) d += ITEMS[head].defense!;
    if (chest && ITEMS[chest]?.defense) d += ITEMS[chest].defense!;
    if (legs && ITEMS[legs]?.defense) d += ITEMS[legs].defense!;
    return d;
  }

  private getClaimAt(tx: number, ty: number): ClaimZone | null {
    return (
      this.claims.find(
        (c) => Math.abs(tx - c.tx) <= c.radiusTiles && Math.abs(ty - c.ty) <= 18
      ) || null
    );
  }

  private isProtectedFrom(tx: number, ty: number, actorOwner: string): ClaimZone | null {
    const c = this.getClaimAt(tx, ty);
    if (c && c.owner !== actorOwner) return c;
    return null;
  }

  private isDoorTile(t: TileId): boolean {
    return (
      t === TileId.DoorWoodClosed ||
      t === TileId.DoorWoodOpen ||
      t === TileId.DoorMetalClosed ||
      t === TileId.DoorMetalOpen
    );
  }

  public triggerInteract(targetPrompt?: InteractionPrompt): void {
    const p = targetPrompt || this.activePrompt;
    if (!p) return;
    if (p.action === 'door') {
      const protector = this.isProtectedFrom(p.tx, p.ty, 'Ranger (You)');
      if (protector) {
        this.showToast(
          this.settings.language === 'ar'
            ? `محمي بعلم ${protector.owner}`
            : `Protected by ${protector.owner}`,
          'damage'
        );
        return;
      }
      const cur = this.getTile(p.tx, p.ty);
      const isWood = cur === TileId.DoorWoodClosed || cur === TileId.DoorWoodOpen;
      const isMetal = cur === TileId.DoorMetalClosed || cur === TileId.DoorMetalOpen;
      if (isWood || isMetal) {
        const closedId = isWood ? TileId.DoorWoodClosed : TileId.DoorMetalClosed;
        const openId = isWood ? TileId.DoorWoodOpen : TileId.DoorMetalOpen;
        const targetId = cur === closedId ? openId : closedId;
        // Synchronize the entire vertical door stack (2+ tiles tall)
        let minY = p.ty;
        while (minY > 0 && (this.getTile(p.tx, minY - 1) === closedId || this.getTile(p.tx, minY - 1) === openId)) {
          minY--;
        }
        let maxY = p.ty;
        while (maxY < WORLD_HEIGHT - 1 && (this.getTile(p.tx, maxY + 1) === closedId || this.getTile(p.tx, maxY + 1) === openId)) {
          maxY++;
        }

        // Prevent closing a door from pushing the player up onto the roof
        if (targetId === closedId) {
          const pl = this.player;
          const doorLeft = p.tx * TILE_SIZE;
          const doorRight = (p.tx + 1) * TILE_SIZE;
          const doorTop = minY * TILE_SIZE;
          const doorBot = (maxY + 1) * TILE_SIZE;
          const overlaps =
            pl.x < doorRight &&
            pl.x + pl.width > doorLeft &&
            pl.y < doorBot &&
            pl.y + pl.height > doorTop;
          if (overlaps) {
            const pCenter = pl.x + pl.width / 2;
            const dCenter = doorLeft + TILE_SIZE / 2;
            const preferLeft = pCenter < dCenter;
            const isColumnFree = (tx: number) => {
              const t0 = Math.floor(pl.y / TILE_SIZE);
              const t1 = Math.floor((pl.y + pl.height - 1) / TILE_SIZE);
              for (let y = t0; y <= t1; y++) {
                if (TILE_META[this.getTile(tx, y)].solid) return false;
              }
              return true;
            };
            const leftFree = isColumnFree(p.tx - 1);
            const rightFree = isColumnFree(p.tx + 1);
            if (preferLeft && leftFree) {
              pl.x = doorLeft - pl.width - 1;
            } else if (!preferLeft && rightFree) {
              pl.x = doorRight + 1;
            } else if (leftFree) {
              pl.x = doorLeft - pl.width - 1;
            } else if (rightFree) {
              pl.x = doorRight + 1;
            } else {
              this.showToast(
                this.settings.language === 'ar'
                  ? 'ابتعد عن فتحة الباب لإغلاقه'
                  : 'Clear the doorway to close the door'
              );
              return;
            }
            pl.vx = 0;
          }
        }

        for (let y = minY; y <= maxY; y++) {
          this.setTile(p.tx, y, targetId);
        }
        this.audio.playPlace(targetId === openId);
      }
    } else if (p.action === 'campfire') {
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 18);
      this.player.stamina = this.player.maxStamina;
      this.audio.playHeal();
      this.vfx.burst(p.tx * TILE_SIZE + 16, p.ty * TILE_SIZE + 14, ['#ffbf5e', '#fff0a8'], 10, 60, 4, -70, 'circle');
      this.showToast('Warmed by campfire (+18 HP)');
    } else if (p.action === 'survivor') {
      const s = this.survivors.find((sv) => sv.id === p.entityId);
      if (s) {
        this.survivorDialogue = { name: s.name, role: s.role, text: s.greeting };
        this.audio.playPickup();
      }
    } else if (p.action === 'chest') {
      const protector = this.isProtectedFrom(p.tx, p.ty, 'Ranger (You)');
      if (protector) {
        this.showToast(this.settings.language === 'ar' ? `صندوق محمي بعلم ${protector.owner}` : `Chest protected by ${protector.owner}`, 'damage');
        return;
      }
      const key = `${p.tx},${p.ty}`;
      if (!this.chests.has(key)) {
        this.chests.set(key, { key, slots: new Array(16).fill(null) });
        this.syncChestToServer(key);
      }
      this.activeChestKey = key;
      this.activeDeathBagId = null;
      this.activeFurnaceKey = null;
      this.audio.playPickup();
      this.onPanelRequest?.('chest');
    } else if (p.action === 'furnace') {
      const protector = this.isProtectedFrom(p.tx, p.ty, 'Ranger (You)');
      if (protector) {
        this.showToast(this.settings.language === 'ar' ? `فرن محمي بعلم ${protector.owner}` : `Furnace protected by ${protector.owner}`, 'damage');
        return;
      }
      const key = `${p.tx},${p.ty}`;
      const f = this.getOrCreateFurnace(key);
      this.catchUpFurnace(f, Date.now());
      this.syncFurnaceToServer(key);
      this.activeFurnaceKey = key;
      this.activeChestKey = null;
      this.activeDeathBagId = null;
      this.audio.playPickup();
      this.onPanelRequest?.('furnace');
    } else if (p.action === 'death_bag' && p.entityId !== undefined) {
      const bag = this.deathBags.find((b) => b.id === p.entityId);
      if (bag) {
        this.activeDeathBagId = bag.id;
        this.activeChestKey = null;
        this.activeFurnaceKey = null;
        this.audio.playPickup();
        this.onPanelRequest?.('chest');
      }
    } else if (p.action === 'crop') {
      const key = `${p.tx},${p.ty}`;
      const crop = this.crops.get(key);
      if (crop && crop.stage >= 3) {
        this.crops.delete(key);
        this.spawnDrop(p.tx * TILE_SIZE + 16, p.ty * TILE_SIZE + 16, 'wheat', 3);
        this.spawnDrop(p.tx * TILE_SIZE + 16, p.ty * TILE_SIZE + 16, 'wheat_seed', 2);
        this.gainXp(8);
        this.audio.playPickup();
        this.showToast(this.settings.language === 'ar' ? 'تم حصاد القمح!' : 'Harvested ripe wheat!', 'loot');
      }
    }
    this.emitSnapshot();
  }

  private getOrCreateFurnace(key: string): FurnaceState {
    let f = this.furnaces.get(key);
    if (!f) {
      f = {
        key,
        input: null,
        fuel: null,
        output: null,
        progress: 0,
        burnRemaining: 0,
        burnMax: 1,
        active: false,
        lastUpdatedAt: Date.now(),
      };
      this.furnaces.set(key, f);
    }
    return f;
  }

  private catchUpFurnace(f: FurnaceState, now: number): void {
    const rawElapsed = (now - (f.lastUpdatedAt || now)) / 1000;
    const elapsed = Math.min(7200, Math.max(0, rawElapsed));
    f.lastUpdatedAt = now;
    if (!f.active || elapsed <= 0.01) return;

    let rem = elapsed;
    let safety = 0;
    while (rem > 0.01 && safety++ < 250) {
      const recipe = f.input ? SMELTING_RECIPES.find((r) => r.inputId === f.input!.itemId) : undefined;
      if (!recipe || !f.input || f.input.count <= 0) {
        f.progress = 0;
        f.active = false;
        break;
      }
      const outMax = ITEMS[recipe.outputId]?.maxStack || 99;
      if (f.output && (f.output.itemId !== recipe.outputId || f.output.count + recipe.outputCount > outMax)) {
        f.active = false;
        break;
      }
      // Fuel-free smelting: furnace heats and smelts cleanly without requiring wood or coal
      const needed = Math.max(0.05, (1 - f.progress) * recipe.duration);
      const step = Math.min(rem, needed);
      f.progress += step / recipe.duration;
      rem -= step;

      if (f.progress >= 0.999) {
        f.progress = 0;
        f.input.count -= 1;
        if (f.input.count <= 0) {
          f.input = null;
          f.active = false;
        }
        if (!f.output) {
          f.output = { itemId: recipe.outputId, count: recipe.outputCount };
        } else {
          f.output.count += recipe.outputCount;
        }
      }
    }
  }

  public furnaceLoadFromInventory(invIndex: number, target: 'input' | 'fuel', amount?: number): void {
    if (!this.activeFurnaceKey) return;
    const f = this.getOrCreateFurnace(this.activeFurnaceKey);
    this.catchUpFurnace(f, Date.now());
    const slot = this.player.inventory[invIndex];
    if (!slot || slot.count <= 0) return;
    const requested = amount !== undefined ? Math.min(slot.count, Math.max(1, Math.floor(amount))) : slot.count;

    if (target === 'fuel') {
      if (!FUEL_SECONDS[slot.itemId]) {
        this.showToast(this.settings.language === 'ar' ? 'الفرن يعمل تلقائياً بدون وقود' : 'Furnace smelts without needing fuel');
        return;
      }
      if (f.fuel && f.fuel.itemId !== slot.itemId) return;
      const maxS = ITEMS[slot.itemId]?.maxStack || 99;
      const canAdd = f.fuel ? Math.min(requested, maxS - f.fuel.count) : Math.min(requested, maxS);
      if (canAdd <= 0) return;
      f.fuel = f.fuel ? { itemId: slot.itemId, count: f.fuel.count + canAdd } : { itemId: slot.itemId, count: canAdd };
      slot.count -= canAdd;
      if (slot.count <= 0) this.player.inventory[invIndex] = null;
    } else {
      const recipe = SMELTING_RECIPES.find((r) => r.inputId === slot.itemId);
      if (!recipe) {
        this.showToast(this.settings.language === 'ar' ? 'هذه المادة لا تنصهر بالفرن' : 'This item cannot be smelted', 'damage');
        return;
      }
      if (f.input && f.input.itemId !== slot.itemId) return;
      const maxS = ITEMS[slot.itemId]?.maxStack || 99;
      const canAdd = f.input ? Math.min(requested, maxS - f.input.count) : Math.min(requested, maxS);
      if (canAdd <= 0) return;
      f.input = f.input ? { itemId: slot.itemId, count: f.input.count + canAdd } : { itemId: slot.itemId, count: canAdd };
      slot.count -= canAdd;
      if (slot.count <= 0) this.player.inventory[invIndex] = null;
      // Auto-start fuel-free smelting immediately when raw ore/meat/scrap is loaded
      f.active = true;
      f.lastUpdatedAt = Date.now();
    }
    this.audio.playPickup();
    this.syncFurnaceToServer(this.activeFurnaceKey);
    this.syncInventoryToServer();
    this.emitSnapshot();
  }

  public furnaceToggleActive(): void {
    if (!this.activeFurnaceKey) return;
    const f = this.getOrCreateFurnace(this.activeFurnaceKey);
    this.catchUpFurnace(f, Date.now());
    f.active = !f.active;
    if (f.active) {
      if (!f.input || f.input.count <= 0) {
        f.active = false;
        this.showToast(this.settings.language === 'ar' ? 'أضف مادة خام أولاً' : 'Add raw ore or meat first', 'damage');
      } else {
        f.lastUpdatedAt = Date.now();
        this.audio.playPlace(true);
      }
    }
    this.syncFurnaceToServer(this.activeFurnaceKey);
    this.emitSnapshot();
  }

  public furnaceTakeSlot(which: 'input' | 'fuel' | 'output'): void {
    if (!this.activeFurnaceKey) return;
    const f = this.getOrCreateFurnace(this.activeFurnaceKey);
    this.catchUpFurnace(f, Date.now());
    const item = f[which];
    if (!item || item.count <= 0) return;
    if (this.addItem(item.itemId, item.count)) {
      f[which] = null;
      if (which === 'input') f.progress = 0;
      this.audio.playPickup();
      this.syncFurnaceToServer(this.activeFurnaceKey);
      this.syncInventoryToServer();
    } else {
      this.showToast(this.settings.language === 'ar' ? 'الحقيبة ممتلئة' : 'Inventory is full', 'damage');
    }
    this.emitSnapshot();
  }

  private getActiveContainerSlots(): (InventorySlot | null)[] | null {
    if (this.activeDeathBagId !== null) {
      const bag = this.deathBags.find((b) => b.id === this.activeDeathBagId);
      return bag ? bag.slots : null;
    }
    if (this.activeChestKey) {
      const chest = this.chests.get(this.activeChestKey);
      return chest ? chest.slots : null;
    }
    return null;
  }

  public chestMoveToContainer(invIndex: number, amount?: number): void {
    const slots = this.getActiveContainerSlots();
    if (!slots) return;
    const src = this.player.inventory[invIndex];
    if (!src || src.count <= 0) return;
    const maxS = ITEMS[src.itemId]?.maxStack || 99;
    let remMove = amount !== undefined ? Math.min(src.count, Math.max(1, Math.floor(amount))) : src.count;
    let movedAny = false;

    // Try stacking onto existing matching container slots first
    if (maxS > 1 && src.durability === undefined) {
      for (const dst of slots) {
        if (dst && dst.itemId === src.itemId && dst.count < maxS && remMove > 0) {
          const move = Math.min(remMove, maxS - dst.count);
          dst.count += move;
          src.count -= move;
          remMove -= move;
          movedAny = true;
        }
      }
    }
    // Place remaining split count into an empty container slot
    if (remMove > 0) {
      const emptyIdx = slots.findIndex((s) => !s);
      if (emptyIdx >= 0) {
        slots[emptyIdx] = { ...src, count: remMove };
        src.count -= remMove;
        movedAny = true;
      }
    }
    if (src.count <= 0) this.player.inventory[invIndex] = null;
    if (movedAny) {
      this.audio.playPickup();
      if (this.activeChestKey && this.activeDeathBagId === null) {
        this.syncChestToServer(this.activeChestKey);
      }
      this.syncInventoryToServer();
    }
    this.emitSnapshot();
  }

  public chestMoveToInventory(containerIdx: number, amount?: number): void {
    const slots = this.getActiveContainerSlots();
    if (!slots) return;
    const src = slots[containerIdx];
    if (!src || src.count <= 0) return;
    const req = amount !== undefined ? Math.min(src.count, Math.max(1, Math.floor(amount))) : src.count;
    const def = ITEMS[src.itemId];
    if (!def) return;

    // Calculate exact transferable count before mutating so partial stacks are never lost
    let availSpace = 0;
    if (def.maxStack > 1 || src.durability === undefined) {
      for (const invSl of this.player.inventory) {
        if (invSl && invSl.itemId === src.itemId && invSl.count < def.maxStack) {
          availSpace += def.maxStack - invSl.count;
        }
      }
    }
    for (const invSl of this.player.inventory) {
      if (!invSl) availSpace += def.maxStack;
    }
    const moveCount = Math.min(req, availSpace);
    if (moveCount <= 0) {
      this.showToast(this.settings.language === 'ar' ? 'الحقيبة ممتلئة' : 'Inventory is full', 'damage');
      return;
    }
    this.addItem(src.itemId, moveCount, src.durability);
    if (src.magAmmo !== undefined) {
      const placed = this.player.inventory.find((s) => s && s.itemId === src.itemId && s.magAmmo === def.magSize);
      if (placed) placed.magAmmo = src.magAmmo;
    }
    src.count -= moveCount;
    if (src.count <= 0) slots[containerIdx] = null;
    this.audio.playPickup();
    if (this.activeChestKey && this.activeDeathBagId === null) {
      this.syncChestToServer(this.activeChestKey);
    }
    this.syncInventoryToServer();
    this.cleanupEmptyDeathBag();
    this.emitSnapshot();
  }

  public chestTakeAll(): void {
    const slots = this.getActiveContainerSlots();
    if (!slots) return;
    let moved = 0;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s) continue;
      if (this.addItem(s.itemId, s.count, s.durability)) {
        slots[i] = null;
        moved++;
      }
    }
    if (moved > 0) {
      this.audio.playPickup();
      if (this.activeChestKey && this.activeDeathBagId === null) {
        this.syncChestToServer(this.activeChestKey);
      }
      this.syncInventoryToServer();
    }
    this.cleanupEmptyDeathBag();
    this.emitSnapshot();
  }

  private cleanupEmptyDeathBag(): void {
    if (this.activeDeathBagId === null) return;
    const idx = this.deathBags.findIndex((b) => b.id === this.activeDeathBagId);
    if (idx >= 0 && this.deathBags[idx].slots.every((s) => !s)) {
      this.deathBags.splice(idx, 1);
      this.activeDeathBagId = null;
    }
  }

  public getCurrentBiome(): BiomeId {
    const tx = Math.floor((this.player.x + this.player.width / 2) / TILE_SIZE);
    const ty = Math.floor((this.player.y + this.player.height / 2) / TILE_SIZE);
    if (ty > this.getSurfaceY(tx) + 6) {
      return 'underground';
    }
    return getSurfaceBiomeAtTileX(tx);
  }

  private getNearStations(): { workbench: boolean; furnace: boolean; campfire: boolean } {
    const ptx = Math.floor((this.player.x + this.player.width / 2) / TILE_SIZE);
    const pty = Math.floor((this.player.y + this.player.height / 2) / TILE_SIZE);
    let workbench = false;
    let furnace = false;
    let campfire = false;
    for (let y = pty - 4; y <= pty + 4; y++) {
      for (let x = ptx - 4; x <= ptx + 4; x++) {
        const t = this.getTile(x, y);
        if (t === TileId.Workbench) workbench = true;
        if (t === TileId.Furnace) furnace = true;
        if (t === TileId.Campfire) campfire = true;
      }
    }
    return { workbench, furnace, campfire };
  }

  private update(dt: number, isTitlePreview: boolean): void {
    this.animClock += dt;
    this.timeOfDay += dt / DAY_LENGTH_SECONDS;
    if (this.timeOfDay >= 1) {
      this.timeOfDay -= 1;
      this.day += 1;
    }

    for (const c of this.clouds) {
      c.x += c.spd * dt;
      if (c.x > 1700) c.x = -c.w - 40;
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastMessage = null;
    }

    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);
    if (this.hitMarkerTimer > 0) this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - dt);

    // Update flashes
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      this.flashes[i].life += dt;
      if (this.flashes[i].life >= this.flashes[i].maxLife) this.flashes.splice(i, 1);
    }

    // Update props hit shake (spatial chunks around player only)
    this.ensurePropsSpatialIndex();
    const shakeCx = this.chunkCoord(Math.floor((this.player.x + this.player.width / 2) / TILE_SIZE));
    for (let cx = shakeCx - 2; cx <= shakeCx + 2; cx++) {
      const bucket = this.propsByChunk.get(cx);
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) {
        const pr = bucket[i];
        if (pr.hitShake > 0) pr.hitShake = Math.max(0, pr.hitShake - dt * 5);
      }
    }

    if (!isTitlePreview) {
      // Stream infinite chunks around player (-2..+2 chunks = 200-tile active horizon)
      const playerCx = this.chunkCoord(Math.floor((this.player.x + this.player.width / 2) / TILE_SIZE));
      for (let cx = playerCx - 2; cx <= playerCx + 2; cx++) {
        this.ensureChunk(cx);
      }

      this.updatePlayer(dt);
      if (this.mp?.isConnected()) {
        const eqSlot = this.player.hotbarIndex >= 0 ? this.player.inventory[this.player.hotbarIndex] : null;
        const eqDef = eqSlot ? ITEMS[eqSlot.itemId] : undefined;
        const actProg = this.player.actionTimer > 0 ? 1 - this.player.actionTimer / Math.max(0.05, this.player.actionDuration) : 0;
        this.mp.sendPlayerState({
          x: this.player.x,
          y: this.player.y,
          vx: this.player.vx,
          vy: this.player.vy,
          facing: this.player.facing,
          animState: this.player.animState,
          animTime: this.player.animTime,
          aimAngle: this.player.aimAngle,
          actionType: this.player.actionType || '',
          actionProgress: actProg,
          bowCharge: this.player.bowCharge,
          hurtTimer: this.player.hurtTimer,
          hp: this.player.hp,
          maxHp: this.player.maxHp,
          hotbarIndex: this.player.hotbarIndex,
          heldItemId: eqSlot?.itemId || '',
          heldSpriteKey: eqDef?.spriteKey || '',
          equippedKind: eqDef?.toolKind || '',
          headArmor: ((this.player.equipment.head && ITEMS[this.player.equipment.head]?.armorTier) || 'none') as ArmorTier,
          chestArmor: ((this.player.equipment.chest && ITEMS[this.player.equipment.chest]?.armorTier) || 'none') as ArmorTier,
          legsArmor: ((this.player.equipment.legs && ITEMS[this.player.equipment.legs]?.armorTier) || 'none') as ArmorTier,
          inBush: this.playerInBush,
        });
      }
      this.updateWaterPhysics(dt);
      this.updateBurningTiles(dt);
      this.updateEntityBurns(dt);
      this.updateProjectiles(dt);
      this.updateShellCasings(dt);
      this.updateDrops(dt);
      this.updateEnemies(dt);
      this.updateWildlife(dt);
      this.updateTurrets(dt);
      this.updateAirDrops(dt);
      this.updateHelicopters(dt);
      this.updateTanks(dt);
      this.updatePrompt();
      if (this.flameActiveTimer > 0) this.flameActiveTimer = Math.max(0, this.flameActiveTimer - dt);
      this.audio.setFlameActive(this.flameActiveTimer > 0 && this.mode === 'PLAYING');

      // Throttled simulation for furnaces, crops, temperature, and weather
      this.stationTickTimer += dt;
      if (this.stationTickTimer >= 1.0) {
        this.stationTickTimer = 0;
        const now = Date.now();
        for (const f of this.furnaces.values()) {
          if (f.active) this.catchUpFurnace(f, now);
        }
        const rainBoost = this.weather === 'rain' || this.weather === 'storm' ? 1.8 : 1.0;
        for (const crop of this.crops.values()) {
          if (crop.stage < 3) {
            crop.growthProgress += rainBoost;
            crop.stage = Math.min(3, Math.floor(crop.growthProgress / 30));
          }
          crop.lastUpdatedAt = now;
        }
        this.updateTemperatureTick();
        this.processPropRespawns(now);
        this.checkUnsupportedProps();
        this.sweepOrphanedBgWallsNearPlayer();
        this.syncMilitaryVehicles();
      }

      this.weatherCycleTimer -= dt;
      if (this.weatherCycleTimer <= 0) {
        const b = this.getCurrentBiome();
        const r = Math.random();
        if (b === 'snow') {
          this.weather = r < 0.45 ? 'snow' : r < 0.72 ? 'fog' : 'clear';
        } else {
          this.weather = r < 0.52 ? 'clear' : r < 0.78 ? 'rain' : r < 0.9 ? 'storm' : 'fog';
        }
        this.weatherCycleTimer = 65 + Math.random() * 55;
      }
      if (this.lightningFlash > 0) this.lightningFlash = Math.max(0, this.lightningFlash - dt * 3.5);
      if (this.weather === 'storm' && Math.random() < 0.0025) {
        this.lightningFlash = 0.75;
        this.audio.playExplosion();
      }

      this.autoSaveTimer += dt;
      if (this.autoSaveTimer >= 25) {
        this.autoSaveTimer = 0;
        this.saveGame();
      }
    } else {
      // Gentle living title screen preview drifting over the wild starting valley
      this.flameActiveTimer = 0;
      this.audio.setFlameActive(false);
      this.player.animTime += dt;
      this.player.animState = 'idle';
      this.camX = 30 * TILE_SIZE - this.getViewSize().w * 0.5 + Math.sin(this.animClock * 0.18) * 140;
      this.camY = 25 * TILE_SIZE - this.getViewSize().h * 0.5;
    }

    this.updateSurvivors(dt);
    this.updateAmbientWeather(dt);
    this.vfx.update(dt);
  }

  private queuePropRespawn(pr: WorldProp): void {
    const isShrub =
      pr.kind === 'bush' ||
      pr.kind === 'berry_bush' ||
      pr.kind === 'flower_gold' ||
      pr.kind === 'flower_red' ||
      pr.kind === 'tall_grass' ||
      pr.kind === 'dry_shrub' ||
      pr.kind === 'mushroom' ||
      pr.kind === 'cave_mushroom';
    const isOreOrCrystal =
      pr.kind.includes('ore_node') ||
      pr.kind === 'glow_crystal' ||
      pr.kind === 'ice_crystal';
    const delayMs =
      pr.kind === 'loot_barrel' ? 75_000 : isOreOrCrystal ? 70_000 : isShrub ? 35_000 : 55_000;
    this.pendingPropRespawns.push({
      prop: { ...pr, hp: pr.maxHp, hitShake: 0 },
      respawnAt: Date.now() + delayMs,
    });
  }

  private isNearBuilding(tx: number, ty: number, radius = 6): boolean {
    for (const c of this.claims) {
      const dx = tx - c.tx;
      const dy = ty - c.ty;
      if (Math.hypot(dx, dy) <= c.radiusTiles + 2) return true;
    }
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const nx = tx + dx;
        const ny = ty + dy;
        const tile = this.getTile(nx, ny);
        if (
          this.isBuildingStructureTile(tile) ||
          tile === TileId.Workbench ||
          tile === TileId.Furnace ||
          tile === TileId.Campfire ||
          tile === TileId.DoorWoodClosed ||
          tile === TileId.DoorWoodOpen ||
          tile === TileId.DoorMetalClosed ||
          tile === TileId.DoorMetalOpen ||
          tile === TileId.Chest ||
          tile === TileId.Turret
        ) {
          return true;
        }
        const bg = this.getBgWall(nx, ny);
        if (this.isBuildingBgWall(bg)) return true;
      }
    }
    return false;
  }

  private processPropRespawns(now: number): void {
    if (this.pendingPropRespawns.length === 0) return;
    const pCenterTx = Math.floor((this.player.x + this.player.width / 2) / TILE_SIZE);
    const pCenterTy = Math.floor((this.player.y + this.player.height / 2) / TILE_SIZE);
    for (let i = this.pendingPropRespawns.length - 1; i >= 0; i--) {
      const entry = this.pendingPropRespawns[i];
      if (now < entry.respawnAt) continue;
      const pr = entry.prop;
      // Do not respawn resources or props near constructed player or AI buildings
      if (this.isNearBuilding(pr.tx, pr.ty, 6)) {
        this.pendingPropRespawns.splice(i, 1);
        continue;
      }
      const isHanging = pr.kind === 'stalactite' || pr.kind === 'hanging_vines' || pr.kind === 'hanging_grass';
      const airTy = isHanging ? pr.ty + 1 : pr.ty - 1;
      const groundTile = this.getTile(pr.tx, pr.ty);
      const airTile = this.getTile(pr.tx, airTy);
      // Drop respawn permanently if terrain was built over or ground was dug away
      if (!TILE_META[groundTile].solid || airTile !== TileId.Air) {
        this.pendingPropRespawns.splice(i, 1);
        continue;
      }
      // If another prop already sits on this tile, skip
      if (this.props.some((existing) => existing.tx === pr.tx && existing.ty === pr.ty)) {
        this.pendingPropRespawns.splice(i, 1);
        continue;
      }
      // Defer gently if player is standing right on the spot
      if (Math.abs(pCenterTx - pr.tx) <= 1 && Math.abs(pCenterTy - airTy) <= 2) {
        entry.respawnAt = now + 5000;
        continue;
      }
      this.props.push({ ...pr, hp: pr.maxHp, hitShake: 0 });
      this.pendingPropRespawns.splice(i, 1);
      if (Math.abs(pCenterTx - pr.tx) <= 22) {
        this.vfx.burst(
          pr.tx * TILE_SIZE + 16,
          airTy * TILE_SIZE + 16,
          pr.kind.includes('ore_node') ? ['#ffe694', '#cbd5e1'] : ['#84c958', '#d1fae5'],
          5,
          65,
          2.5
        );
      }
    }
  }

  private updatePlayer(dt: number): void {
    const p = this.player;
    p.animTime += dt;
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
    if (p.hurtTimer > 0) p.hurtTimer = Math.max(0, p.hurtTimer - dt);
    if (p.landTimer > 0) p.landTimer = Math.max(0, p.landTimer - dt);
    if (this.hazardTickCd > 0) this.hazardTickCd = Math.max(0, this.hazardTickCd - dt);
    if (p.actionTimer > 0) {
      p.actionTimer = Math.max(0, p.actionTimer - dt);
      if (p.actionTimer === 0) p.actionType = null;
    }

    // Magazine reload timer update
    if (p.reloading) {
      const activeIsSameGun = p.hotbarIndex === this.reloadSlotIdx || p.hotbarIndex < 0;
      const curSlot = p.hotbarIndex >= 0 ? p.inventory[p.hotbarIndex] : null;
      const curDef = curSlot ? ITEMS[curSlot.itemId] : undefined;
      if (!activeIsSameGun && curDef?.toolKind !== 'gun') {
        p.reloading = false;
        p.reloadTimer = 0;
        this.reloadSlotIdx = -1;
      } else {
        p.reloadTimer = Math.max(0, p.reloadTimer - dt);
        if (p.reloadTimer <= 0) {
          const rSlot = this.reloadSlotIdx >= 0 ? p.inventory[this.reloadSlotIdx] : null;
          const rDef = rSlot ? ITEMS[rSlot.itemId] : undefined;
          if (rSlot && rDef && rDef.toolKind === 'gun' && rDef.magSize) {
            const ammoId = rDef.ammoId || 'bullet';
            const need = Math.max(0, rDef.magSize - (rSlot.magAmmo ?? 0));
            const avail = this.getItemCount(ammoId);
            const load = Math.min(need, avail);
            if (load > 0) {
              this.consumeItems(ammoId, load);
              rSlot.magAmmo = (rSlot.magAmmo ?? 0) + load;
            }
          }
          p.reloading = false;
          p.reloadTimer = 0;
          this.reloadSlotIdx = -1;
          this.audio.playCraft();
          this.syncInventoryToServer();
          this.emitSnapshot();
        }
      }
    }

    if (this.hitMarkerTimer > 0) this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - dt);

    // Tactical Sniper Scope toggle (Right-Click) + smooth FOV zoom & forward camera scout
    if (this.input.rightMouseDown && !this.wasRightMouseDown && this.hasScopeWeaponEquipped()) {
      this.toggleScope();
    }
    this.wasRightMouseDown = this.input.rightMouseDown;
    if (this.isScoped && (!this.hasScopeWeaponEquipped() || p.reloading)) {
      this.isScoped = false;
      this.scopedHasTarget = false;
    }
    const targetBlend = this.isScoped ? 1 : 0;
    this.scopeZoomBlend += (targetBlend - this.scopeZoomBlend) * Math.min(1, dt * 8.5);
    this.cameraZoom = this.baseCameraZoom * (1 - 0.48 * this.scopeZoomBlend);
    this.ctx.setTransform(this.dpr * this.cameraZoom, 0, 0, this.dpr * this.cameraZoom, 0, 0);

    // Dual aiming: when scoped, laser target is strictly locked so Shoot button taps NEVER alter aim!
    const { w: vw, h: vh } = this.getViewSize();
    const shootMag = Math.hypot(this.input.touchShootAimX, this.input.touchShootAimY);
    if (this.isScoped) {
      if (this.scopedHasTarget) {
        const dx = this.scopedTargetX - (p.x + p.width / 2);
        const dy = this.scopedTargetY - (p.y + 15);
        if (Math.hypot(dx, dy) > 6) {
          p.aimAngle = Math.atan2(dy, dx);
          p.facing = Math.cos(p.aimAngle) >= 0 ? 1 : -1;
        }
      } else if (!this.settings.showTouchControls) {
        const worldMouseX = this.camX + this.input.mouseX / Math.max(0.22, this.cameraZoom);
        const worldMouseY = this.camY + this.input.mouseY / Math.max(0.22, this.cameraZoom);
        p.aimAngle = Math.atan2(worldMouseY - (p.y + 15), worldMouseX - (p.x + p.width / 2));
        if (Math.abs(worldMouseX - (p.x + p.width / 2)) > 8) {
          p.facing = Math.cos(p.aimAngle) >= 0 ? 1 : -1;
        }
      }
    } else if (this.input.touchShootActive && shootMag > 0.14) {
      p.aimAngle = Math.atan2(this.input.touchShootAimY, this.input.touchShootAimX);
      p.facing = Math.cos(p.aimAngle) >= 0 ? 1 : -1;
      this.scopedHasTarget = false;
    } else if (!this.settings.showTouchControls || this.input.mouseDown) {
      const worldMouseX = this.camX + this.input.mouseX / Math.max(0.22, this.cameraZoom);
      const worldMouseY = this.camY + this.input.mouseY / Math.max(0.22, this.cameraZoom);
      p.aimAngle = Math.atan2(worldMouseY - (p.y + 15), worldMouseX - (p.x + p.width / 2));
      if (this.input.mouseDown || Math.abs(worldMouseX - (p.x + p.width / 2)) > 8) {
        p.facing = Math.cos(p.aimAngle) >= 0 ? 1 : -1;
      }
    }

    if (this.dropPlatformTimer > 0) this.dropPlatformTimer = Math.max(0, this.dropPlatformTimer - dt);

    // Unified horizontal movement combining keyboard, directional buttons, ladder climb, platform drop, and joystick
    let moveX = (this.input.right ? 1 : 0) - (this.input.left ? 1 : 0);
    if (Math.abs(this.input.touchMoveX) > 0.12) moveX = this.input.touchMoveX;
    const moveUp = this.input.up || this.input.touchMoveY < -0.35 || this.input.touchClimbUp;
    const moveDown =
      this.input.down ||
      this.input.touchMoveY > 0.45 ||
      this.input.touchClimbDown ||
      this.input.touchDropPlatform ||
      this.dropPlatformTimer > 0;

    const sprinting = (this.input.sprint || Math.abs(this.input.touchMoveX) > 0.86) && p.stamina > 4 && Math.abs(moveX) > 0.2;
    const speed = sprinting ? PLAYER_RUN_SPEED : PLAYER_MOVE_SPEED;
    if (sprinting) p.stamina = Math.max(0, p.stamina - 16 * dt);
    else p.stamina = Math.min(p.maxStamina, p.stamina + 20 * dt);

    if (moveX !== 0) {
      p.vx = moveX * speed;
      if (!this.input.mouseDown && !this.input.touchShootActive && !this.isScoped) p.facing = moveX > 0 ? 1 : -1;
      if (this.settings.showTouchControls && !this.input.mouseDown && !this.input.touchShootActive && !this.isScoped) {
        p.aimAngle = p.facing === 1 ? 0 : Math.PI;
      }
    } else {
      p.vx *= 0.72;
      if (Math.abs(p.vx) < 4) p.vx = 0;
    }

    // Check water / lava / ladder overlap
    const centerTx = Math.floor((p.x + p.width / 2) / TILE_SIZE);
    const feetTy = Math.floor((p.y + p.height - 4) / TILE_SIZE);
    const bodyTy = Math.floor((p.y + p.height / 2) / TILE_SIZE);
    const tBody = this.getTile(centerTx, bodyTy);
    const tFeet = this.getTile(centerTx, feetTy);

    const wasInWater = p.inWater;
    const headTy = Math.floor((p.y + 8) / TILE_SIZE);
    p.inWater = tBody === TileId.Water || tFeet === TileId.Water;
    p.inLava = tBody === TileId.Lava || tFeet === TileId.Lava;
    this.inWaterHead = this.getTile(centerTx, headTy) === TileId.Water;
    const targetUw = this.inWaterHead ? 1 : p.inWater ? 0.28 : 0;
    this.underwaterBlend += (targetUw - this.underwaterBlend) * Math.min(1, dt * 6.5);

    if (p.maxOxygen === undefined) p.maxOxygen = 100;
    if (p.oxygen === undefined) p.oxygen = p.maxOxygen;
    if (this.bubbleCd > 0) this.bubbleCd = Math.max(0, this.bubbleCd - dt);
    if (this.inWaterHead && this.mode === 'PLAYING') {
      p.oxygen = Math.max(0, p.oxygen - 9 * dt);
      if (this.bubbleCd <= 0) {
        this.bubbleCd = 0.22 + Math.random() * 0.2;
        this.vfx.emit(
          p.x + p.width / 2 + (Math.random() - 0.5) * 8,
          p.y + 8,
          (Math.random() - 0.5) * 18,
          -45 - Math.random() * 25,
          'rgba(210, 245, 255, 0.78)',
          2.6 + Math.random() * 2,
          0.9,
          -18,
          'circle'
        );
      }
      if (p.oxygen <= 0) {
        this.damagePlayer(9 * dt, this.settings.language === 'ar' ? 'الغرق' : 'Drowning');
      }
    } else {
      p.oxygen = Math.min(p.maxOxygen, p.oxygen + 32 * dt);
    }

    const leftTxLad = Math.floor((p.x + 2) / TILE_SIZE);
    const rightTxLad = Math.floor((p.x + p.width - 2) / TILE_SIZE);
    p.onLadder =
      tBody === TileId.Ladder ||
      tFeet === TileId.Ladder ||
      this.getTile(leftTxLad, bodyTy) === TileId.Ladder ||
      this.getTile(rightTxLad, bodyTy) === TileId.Ladder;

    if (!wasInWater && p.inWater && Math.abs(p.vy) > 60) {
      this.splashWater(p.x + p.width / 2, p.y + p.height - 6, Math.abs(p.vy), 2);
    } else if (wasInWater && !p.inWater && p.vy < -110) {
      this.splashWater(p.x + p.width / 2, p.y + p.height, Math.abs(p.vy) * 0.72, 1);
    }

    if (this.wadingSplashCd > 0) this.wadingSplashCd = Math.max(0, this.wadingSplashCd - dt);
    if (p.inWater && Math.abs(p.vx) > 55 && this.wadingSplashCd <= 0) {
      this.wadingSplashCd = 0.16;
      this.splashWater(p.x + p.width / 2, p.y + p.height - 6, Math.abs(p.vx) * 0.55, 1, true);
    }

    if (p.inLava) {
      this.damagePlayer(18 * dt, 'Molten Magma');
    }

    // Defense spikes contact (protected owners do not trigger own traps)
    if (tFeet === TileId.Spikes && p.invulnTimer <= 0) {
      const claim = this.getClaimAt(centerTx, feetTy);
      if (!claim || claim.owner !== 'Ranger (You)') {
        this.damagePlayer(8, 'Spike Trap');
        p.vy = -210;
      }
    }

    // Coyote time & jump buffering
    if (p.onGround) p.coyoteTimer = 0.11;
    else p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);

    if (this.input.jump || this.input.touchJumpHeld) {
      p.jumpBufferTimer = 0.12;
      this.input.jump = false;
    } else {
      p.jumpBufferTimer = Math.max(0, p.jumpBufferTimer - dt);
    }

    if (p.onLadder) {
      p.vy = 0;
      if (moveUp) p.vy = -165;
      else if (moveDown) p.vy = 165;
      if (p.jumpBufferTimer > 0) {
        p.vy = -PLAYER_JUMP_SPEED * 0.85;
        p.jumpBufferTimer = 0;
      }
    } else if (p.inWater) {
      // Physical fluid drag & buoyant swimming
      p.vx *= Math.max(0.75, 1 - dt * 2.8);
      p.vy += GRAVITY * 0.28 * dt;
      p.vy = Math.min(p.vy, 155);
      if (moveUp || p.jumpBufferTimer > 0) {
        p.vy = -225;
        p.jumpBufferTimer = 0;
      }
    } else {
      if (p.jumpBufferTimer > 0 && p.coyoteTimer > 0) {
        p.vy = -PLAYER_JUMP_SPEED;
        p.onGround = false;
        p.coyoteTimer = 0;
        p.jumpBufferTimer = 0;
        this.vfx.burst(p.x + p.width / 2, p.y + p.height, ['#cbd5e1', '#a89f91'], 5, 70, 3, 200);
      }
      p.vy = Math.min(MAX_FALL_SPEED, p.vy + GRAVITY * dt);
    }

    const wasOnGround = p.onGround;
    const prevVy = p.vy;
    this.moveWithCollisions(p, dt, moveDown);

    const standTile = this.getTile(
      Math.floor((p.x + p.width / 2) / TILE_SIZE),
      Math.floor((p.y + p.height + 2) / TILE_SIZE)
    );
    const stepMat: 'dirt' | 'stone' | 'wood' | 'snow' =
      standTile === TileId.FoundationWood ||
      standTile === TileId.WallWood ||
      standTile === TileId.FloorWood ||
      standTile === TileId.CeilingWood ||
      standTile === TileId.Platform ||
      standTile === TileId.StairsWood
        ? 'wood'
        : standTile === TileId.Snow || standTile === TileId.Ice
        ? 'snow'
        : standTile === TileId.Stone ||
          standTile === TileId.DeepRock ||
          standTile === TileId.FoundationStone ||
          standTile === TileId.FoundationBrick ||
          standTile === TileId.FoundationMetal ||
          standTile === TileId.FloorStone ||
          standTile === TileId.StairsStone
        ? 'stone'
        : 'dirt';

    // Landing feel & fall damage
    if (!wasOnGround && p.onGround) {
      p.landTimer = 0.18;
      this.audio.playStep(stepMat);
      this.vfx.burst(p.x + p.width / 2, p.y + p.height, ['#b5a593', '#8c7e6f'], 6, 85, 3, 260);
      if (prevVy > 650 && !p.inWater && !p.onLadder) {
        const fallDmg = Math.min(48, Math.round((prevVy - 610) * 0.16));
        this.damagePlayer(fallDmg, 'Severe Fall');
      }
    }

    // Footstep sound cadence
    if (p.onGround && Math.abs(p.vx) > 35) {
      p.stepTimer -= dt * (sprinting ? 1.45 : 1);
      if (p.stepTimer <= 0) {
        p.stepTimer = 0.34;
        this.audio.playStep(stepMat);
      }
    }

    // Survival hunger/thirst decay & campfire healing (gentle rate, never instant death spike)
    p.hunger = Math.max(0, p.hunger - dt * 0.2);
    p.thirst = Math.max(0, p.thirst - dt * 0.28);
    if (p.hunger <= 0 || p.thirst <= 0) {
      this.damagePlayer(dt * 1.4, p.hunger <= 0 ? 'Starvation' : 'Dehydration');
    }
    const stations = this.getNearStations();
    if (stations.campfire && p.hp < p.maxHp) {
      p.hp = Math.min(p.maxHp, p.hp + dt * 2.0);
    }

    // Active tool/weapon/build/dedicated touch action handling
    // When sniper scope is active, canvas click/tap (mouseDown) is locked to aiming only; ONLY the dedicated Shoot button fires!
    if (this.input.touchShootActive || this.input.touchAttack) {
      this.performPlayerAction('attack');
    } else if (this.input.touchMine) {
      this.performPlayerAction('mine');
    } else if (this.input.action || (!this.isScoped && this.input.mouseDown) || this.input.touchAction) {
      this.performPlayerAction();
    }

    // Resolve smooth skeletal animation state priority
    if (p.hurtTimer > 0) p.animState = 'hurt';
    else if (p.reloading) p.animState = 'reload';
    else if (p.actionTimer > 0 && p.actionType) {
      p.animState = p.actionType;
    } else if (p.onLadder && (moveUp || moveDown)) p.animState = 'climb';
    else if (p.landTimer > 0) p.animState = 'land';
    else if (!p.onGround && p.vy < -20) p.animState = 'jump';
    else if (!p.onGround && p.vy > 40) p.animState = 'fall';
    else if (Math.abs(p.vx) > PLAYER_MOVE_SPEED + 25) p.animState = 'run';
    else if (Math.abs(p.vx) > 15) p.animState = 'walk';
    else if (moveDown && p.onGround && !p.onLadder) p.animState = 'crouch';
    else p.animState = 'idle';

    // Smooth camera follow + wide tactical look-ahead when sniper laser mode is active
    const lookDist = 140 * this.scopeZoomBlend;
    const desiredLookX = Math.cos(p.aimAngle) * lookDist;
    const desiredLookY = Math.sin(p.aimAngle) * lookDist * 0.62;
    this.scopeLookX += (desiredLookX - this.scopeLookX) * Math.min(1, dt * 8);
    this.scopeLookY += (desiredLookY - this.scopeLookY) * Math.min(1, dt * 8);

    const targetCamX = p.x + p.width / 2 + this.scopeLookX - vw * 0.5;
    const targetCamY = p.y + p.height / 2 + this.scopeLookY - vh * 0.52;
    this.camX += (targetCamX - this.camX) * Math.min(1, dt * 8.5);
    this.camY += (targetCamY - this.camY) * Math.min(1, dt * 8.5);
    this.camY = Math.max(0, Math.min(WORLD_HEIGHT * TILE_SIZE - vh, this.camY));

    // Bush stealth check (spatial chunk buckets around player only)
    const pcx = p.x + p.width / 2;
    const pcy = p.y + p.height / 2;
    this.ensurePropsSpatialIndex();
    const pBushCx = this.chunkCoord(Math.floor(pcx / TILE_SIZE));
    let inBush = false;
    for (let cx = pBushCx - 1; cx <= pBushCx + 1 && !inBush; cx++) {
      const bucket = this.propsByChunk.get(cx);
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) {
        const pr = bucket[i];
        if (pr.kind !== 'big_bush') continue;
        const bx = pr.tx * TILE_SIZE + 16;
        const by = pr.ty * TILE_SIZE;
        if (pcx >= bx - 68 && pcx <= bx + 68 && pcy >= by - 112 && pcy <= by + 8) {
          inBush = true;
          break;
        }
      }
    }
    this.playerInBush = inBush;

    this.revealExplored();
  }

  private moveWithCollisions(
    ent: { x: number; y: number; vx: number; vy: number; width: number; height: number; onGround: boolean },
    dt: number,
    dropThrough = false
  ): void {
    // Horizontal pass (unbounded X across infinite chunks)
    ent.x += ent.vx * dt;

    const leftTx = Math.floor(ent.x / TILE_SIZE);
    const rightTx = Math.floor((ent.x + ent.width - 0.01) / TILE_SIZE);
    const topTy = Math.floor(ent.y / TILE_SIZE);
    const botTy = Math.floor((ent.y + ent.height - 0.01) / TILE_SIZE);

    for (let ty = topTy; ty <= botTy; ty++) {
      for (let tx = leftTx; tx <= rightTx; tx++) {
        if (TILE_META[this.getTile(tx, ty)].solid) {
          if (ent.vx > 0) ent.x = tx * TILE_SIZE - ent.width;
          else if (ent.vx < 0) ent.x = (tx + 1) * TILE_SIZE;
          ent.vx = 0;
        }
      }
    }

    // Vertical pass
    const prevBottom = ent.y + ent.height;
    ent.y += ent.vy * dt;
    ent.onGround = false;

    const l2 = Math.floor((ent.x + 1) / TILE_SIZE);
    const r2 = Math.floor((ent.x + ent.width - 1.01) / TILE_SIZE);
    const t2 = Math.floor(ent.y / TILE_SIZE);
    const b2 = Math.floor((ent.y + ent.height - 0.01) / TILE_SIZE);

    for (let ty = t2; ty <= b2; ty++) {
      for (let tx = l2; tx <= r2; tx++) {
        const meta = TILE_META[this.getTile(tx, ty)];
        if (meta.solid) {
          if (ent.vy > 0 && prevBottom <= ty * TILE_SIZE + 14) {
            ent.y = ty * TILE_SIZE - ent.height;
            ent.vy = 0;
            ent.onGround = true;
          } else if (ent.vy < 0 && ent.y >= (ty + 1) * TILE_SIZE - 14) {
            ent.y = (ty + 1) * TILE_SIZE;
            ent.vy = 0;
          }
        } else if (meta.platform && !dropThrough && ent.vy >= 0 && prevBottom <= ty * TILE_SIZE + 8) {
          ent.y = ty * TILE_SIZE - ent.height;
          ent.vy = 0;
          ent.onGround = true;
        }
      }
    }
  }

  private getTargetWorldPos(): { wx: number; wy: number; tx: number; ty: number } {
    const p = this.player;
    const cx = p.x + p.width / 2;
    const cy = p.y + 18;
    let wx: number;
    let wy: number;
    if (this.settings.showTouchControls && !this.input.mouseDown) {
      wx = cx + p.facing * 48;
      wy = cy + 6 + this.input.touchMoveY * 42;
    } else {
      wx = this.camX + this.input.mouseX / this.cameraZoom;
      wy = this.camY + this.input.mouseY / this.cameraZoom;
    }
    const dx = wx - cx;
    const dy = wy - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > REACH_PX) {
      wx = cx + (dx / dist) * REACH_PX;
      wy = cy + (dy / dist) * REACH_PX;
    }
    return { wx, wy, tx: Math.floor(wx / TILE_SIZE), ty: Math.floor(wy / TILE_SIZE) };
  }

  private performPlayerAction(override?: 'attack' | 'mine'): void {
    const p = this.player;
    if (p.actionTimer > 0) return;

    const target = this.getTargetWorldPos();

    // Dedicated Attack touch button: reuse melee/weapon pipeline cleanly
    if (override === 'attack') {
      let chosenIdx = p.hotbarIndex;
      let slot = chosenIdx >= 0 ? p.inventory[chosenIdx] : null;
      let def = slot ? ITEMS[slot.itemId] : undefined;
      if (!def || def.category !== 'weapon') {
        const idx = p.inventory.findIndex((s) => s && ITEMS[s.itemId]?.category === 'weapon');
        if (idx >= 0) {
          chosenIdx = idx;
          slot = p.inventory[idx];
          def = ITEMS[slot!.itemId];
        }
      }
      if (!def || def.toolKind === 'sword' || def.category !== 'weapon') {
        p.actionType = 'melee';
        p.actionDuration = def?.fireRate || 0.32;
        p.actionTimer = p.actionDuration;
        this.audio.playSwing();
        this.tryMeleeHit(def?.damage || 16, def?.range || 86);
        return;
      }
      // Fall through to weapon firing below using chosen weapon definition
      if (def.toolKind === 'bow') {
        if (!this.hasItems('arrow', 1)) {
          this.showToast(this.settings.language === 'ar' ? 'نفذت الأسهم!' : 'Out of arrows! Craft more in Crafting.');
          p.actionTimer = 0.25;
          return;
        }
        p.actionType = 'bow';
        p.actionDuration = def.fireRate || 0.44;
        p.actionTimer = p.actionDuration;
        this.consumeItems('arrow', 1);
        this.audio.playBow();
        const isBolt = def.id === 'crossbow';
        const spd = def.projectileSpeed || 610;
        const ang = p.aimAngle;
        this.projectiles.push({
          id: this.nextProjId++,
          kind: isBolt ? 'bolt' : 'arrow',
          x: p.x + p.width / 2 + Math.cos(ang) * 14,
          y: p.y + 16 + Math.sin(ang) * 14,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - (isBolt ? 8 : 35),
          damage: def.damage || 26,
          life: 2.2,
          fromPlayer: true,
          rotation: ang,
          radius: 5,
        });
        return;
      }
      if (def.toolKind === 'gun') {
        if (!slot) return;
        let shotAng = p.aimAngle;
        if (this.isScoped && this.scopedHasTarget) {
          const dx = this.scopedTargetX - (p.x + p.width / 2);
          const dy = this.scopedTargetY - (p.y + 15);
          if (Math.hypot(dx, dy) > 6) {
            shotAng = Math.atan2(dy, dx);
            p.aimAngle = shotAng;
            p.facing = Math.cos(shotAng) >= 0 ? 1 : -1;
          }
        }
        this.firePlayerGun(slot, def, shotAng);
        return;
      }
      if (def.toolKind === 'grenade') {
        if (!slot || chosenIdx < 0) return;
        p.actionType = 'throw';
        p.actionDuration = def.fireRate || 0.65;
        p.actionTimer = p.actionDuration;
        slot.count -= 1;
        if (slot.count <= 0) p.inventory[chosenIdx] = null;
        this.audio.playSwing();
        const isC4 = def.id === 'c4_charge';
        const isSatchel = def.id === 'satchel_charge';
        const isRaid = isC4 || isSatchel;
        const ang = p.facing === 1 ? -0.18 : Math.PI + 0.18;
        const fuse = isC4 ? 2.5 : isSatchel ? 2.2 : 1.4;
        const spd = isRaid ? 430 : 390;
        this.projectiles.push({
          id: this.nextProjId++,
          kind: isC4 ? 'c4' : isSatchel ? 'satchel' : 'grenade',
          x: p.x + p.width / 2,
          y: p.y + 14,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - (isRaid ? 110 : 150),
          damage: def.damage || 90,
          life: fuse,
          maxLife: fuse,
          fromPlayer: true,
          rotation: 0,
          radius: 7,
          raidPower: def.raidPower,
          blastRadius: def.blastRadius,
          isRaid,
          stuck: false,
        });
        return;
      }
    }

    // Dedicated Mine touch button: reuse mining pipeline with best available pickaxe/axe
    if (override === 'mine') {
      const slot = p.hotbarIndex >= 0 ? p.inventory[p.hotbarIndex] : null;
      let def = slot ? ITEMS[slot.itemId] : undefined;
      if (!def || (def.toolKind !== 'pickaxe' && def.toolKind !== 'axe')) {
        const idx = p.inventory.findIndex((s) => s && (ITEMS[s.itemId]?.toolKind === 'pickaxe' || ITEMS[s.itemId]?.toolKind === 'axe'));
        if (idx >= 0) def = ITEMS[p.inventory[idx]!.itemId];
      }
      const isAxe = def?.toolKind === 'axe';
      const bareHands = !def;
      p.actionType = isAxe ? 'chop' : 'mine';
      p.actionDuration = def?.fireRate || (bareHands ? 0.36 : 0.3);
      p.actionTimer = p.actionDuration;
      this.audio.playSwing();
      const tier = def?.id === 'crystal_pickaxe' ? 2 : def?.id === 'iron_pickaxe' ? 1 : 0;
      const mPow = !def ? 6 : (def.miningPower || 18);
      const cPow = !def ? 8 : (def.chopPower || 24);
      this.tryMineAt(target.tx, target.ty, target.wx, target.wy, mPow, cPow, tier, bareHands);
      return;
    }

    // Building menu placement override
    if (this.activeBuildTile !== null) {
      this.tryPlaceTile(target.tx, target.ty, this.activeBuildTile, false);
      return;
    }

    // Upgrade mode override (works even when hotbar hands are empty)
    if (this.upgradeMode) {
      this.tryUpgradeTile(target.tx, target.ty);
      return;
    }

    // Empty hands (explicitly unequipped -1): allow bare-handed punching & low-rate farming
    if (p.hotbarIndex < 0) {
      p.actionType = 'mine';
      p.actionDuration = 0.36;
      p.actionTimer = 0.36;
      this.audio.playSwing();
      const hitEnemy = this.tryMeleeHit(6, 52);
      if (!hitEnemy) {
        this.tryMineAt(target.tx, target.ty, target.wx, target.wy, 6, 8, 0, true);
      }
      return;
    }

    // Equipped upgrade tool check
    const slot = p.inventory[p.hotbarIndex];
    const def = slot ? ITEMS[slot.itemId] : undefined;
    if (def?.toolKind === 'upgrade') {
      this.tryUpgradeTile(target.tx, target.ty);
      return;
    }

    if (!slot || !def) {
      p.actionType = 'mine';
      p.actionDuration = 0.36;
      p.actionTimer = 0.36;
      this.audio.playSwing();
      const hitEnemy = this.tryMeleeHit(6, 52);
      if (!hitEnemy) {
        this.tryMineAt(target.tx, target.ty, target.wx, target.wy, 6, 8, 0, true);
      }
      return;
    }

    if (def.category === 'consumable') {
      this.useInventorySlot(p.hotbarIndex);
      return;
    }

    // Structures/blocks can ONLY be placed through Build Mode (never from inventory/hotbar)
    if (def.placeTile !== undefined) {
      this.showToast(
        this.settings.language === 'ar'
          ? 'استخدم وضع البناء لوضع المباني'
          : 'Use Build Mode to place structures'
      );
      p.actionTimer = 0.25;
      return;
    }

    const rate = def.fireRate || 0.34;
    p.actionDuration = rate;
    p.actionTimer = rate;

    if (def.toolKind === 'pickaxe') {
      p.actionType = 'mine';
      this.audio.playSwing();
      const hitEnemy = this.tryMeleeHit(def.damage || 10, 66);
      if (!hitEnemy) {
        const tier = def.id === 'crystal_pickaxe' ? 2 : def.id === 'iron_pickaxe' ? 1 : 0;
        this.tryMineAt(target.tx, target.ty, target.wx, target.wy, def.miningPower || 18, def.chopPower || 12, tier);
      }
    } else if (def.toolKind === 'axe') {
      p.actionType = 'chop';
      this.audio.playSwing();
      const hitEnemy = this.tryMeleeHit(def.damage || 14, 72);
      if (!hitEnemy) {
        this.tryMineAt(target.tx, target.ty, target.wx, target.wy, 12, def.chopPower || 28, 0);
      }
    } else if (def.toolKind === 'sword') {
      p.actionType = 'melee';
      this.audio.playSwing();
      this.tryMeleeHit(def.damage || 28, def.range || 86);
      if (def.id === 'fire_torch') {
        const hitX = target.tx;
        const hitY = target.ty;
        let ignited = false;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const tx = hitX + ox;
            const ty = hitY + oy;
            if (Math.hypot((tx + 0.5) * TILE_SIZE - (p.x + p.width / 2), (ty + 0.5) * TILE_SIZE - (p.y + 18)) > 118) continue;
            if (this.igniteWoodTile(tx, ty, 12)) ignited = true;
          }
        }
        this.vfx.burst(target.wx, target.wy, ['#ff5722', '#ffaa2b', '#fff0a6'], ignited ? 14 : 7, 130, 3.2, 120, 'spark');
        if (ignited) {
          this.showToast(this.settings.language === 'ar' ? '🔥 اشتعلت النيران في الخشب!' : 'Wood ignited!', 'loot');
        }
      }
    } else if (def.toolKind === 'bow') {
      if (!this.hasItems('arrow', 1)) {
        this.showToast('Out of arrows! Craft more in Crafting.');
        return;
      }
      p.actionType = 'bow';
      this.consumeItems('arrow', 1);
      this.audio.playBow();
      const isBolt = def.id === 'crossbow';
      const spd = def.projectileSpeed || 610;
      const sx = p.x + p.width / 2 + Math.cos(p.aimAngle) * 14;
      const sy = p.y + 16 + Math.sin(p.aimAngle) * 14;
      this.projectiles.push({
        id: this.nextProjId++,
        kind: isBolt ? 'bolt' : 'arrow',
        x: sx,
        y: sy,
        vx: Math.cos(p.aimAngle) * spd,
        vy: Math.sin(p.aimAngle) * spd - (isBolt ? 8 : 35),
        damage: def.damage || 26,
        life: 2.2,
        fromPlayer: true,
        rotation: p.aimAngle,
        radius: 5,
      });
    } else if (def.toolKind === 'gun') {
      this.firePlayerGun(slot, def, p.aimAngle);
    } else if (def.plantCrop === 'wheat') {
      const below = this.getTile(target.tx, target.ty + 1);
      const here = this.getTile(target.tx, target.ty);
      const cropKey = `${target.tx},${target.ty}`;
      if (here === TileId.Air && (below === TileId.Grass || below === TileId.Dirt) && !this.crops.has(cropKey)) {
        if (this.isProtectedFrom(target.tx, target.ty, 'Ranger (You)')) {
          this.showToast(this.settings.language === 'ar' ? 'منطقة محمية' : 'Protected territory', 'damage');
          return;
        }
        this.crops.set(cropKey, {
          key: cropKey,
          tx: target.tx,
          ty: target.ty,
          kind: 'wheat',
          stage: 0,
          growthProgress: 0,
          lastUpdatedAt: Date.now(),
        });
        slot.count -= 1;
        if (slot.count <= 0) p.inventory[p.hotbarIndex] = null;
        this.audio.playPlace(false);
        this.vfx.burst(target.tx * TILE_SIZE + 16, target.ty * TILE_SIZE + 26, ['#84c958', '#d4b464'], 5, 55, 2.5);
      } else {
        this.showToast(this.settings.language === 'ar' ? 'ازرع البذور فوق عشب أو تراب' : 'Plant seeds on open grass or dirt');
      }
    } else if (def.toolKind === 'grenade') {
      p.actionType = 'throw';
      slot.count -= 1;
      if (slot.count <= 0) p.inventory[p.hotbarIndex] = null;
      this.audio.playSwing();
      const isC4 = def.id === 'c4_charge';
      const isSatchel = def.id === 'satchel_charge';
      const isRaid = isC4 || isSatchel;
      const fuse = isC4 ? 2.5 : isSatchel ? 2.2 : 1.4;
      const spd = isRaid ? 430 : 390;
      this.projectiles.push({
        id: this.nextProjId++,
        kind: isC4 ? 'c4' : isSatchel ? 'satchel' : 'grenade',
        x: p.x + p.width / 2,
        y: p.y + 14,
        vx: Math.cos(p.aimAngle) * spd,
        vy: Math.sin(p.aimAngle) * spd - (isRaid ? 110 : 150),
        damage: def.damage || 90,
        life: fuse,
        maxLife: fuse,
        fromPlayer: true,
        rotation: 0,
        radius: 7,
        raidPower: def.raidPower,
        blastRadius: def.blastRadius,
        isRaid,
        stuck: false,
      });
    }
  }

  private tryMeleeHit(damage: number, range: number): boolean {
    const p = this.player;
    const cx = p.x + p.width / 2 + p.facing * 18;
    const cy = p.y + 20;
    let hitAny = false;
    for (const e of this.enemies) {
      if (e.deadTimer > 0) continue;
      const ex = e.x + e.width / 2;
      const ey = e.y + e.height / 2;
      if (Math.hypot(ex - cx, ey - cy) <= range) {
        this.damageEnemy(e, damage, p.facing * 210, -150);
        hitAny = true;
      }
    }
    for (const s of this.survivors) {
      if ((s.deadTimer || 0) > 0) continue;
      const sx = s.x + 11;
      const sy = s.y + 22;
      if (Math.hypot(sx - cx, sy - cy) <= range) {
        this.damageSurvivor(s, damage, p.facing * 210, -145);
        hitAny = true;
      }
    }
    for (let i = this.wildlife.length - 1; i >= 0; i--) {
      const w = this.wildlife[i];
      if (Math.hypot(w.x + w.width / 2 - cx, w.y + w.height / 2 - cy) <= range + Math.max(w.width, w.height) * 0.35) {
        this.damageWildlife(w, damage, p.facing * 180, -120);
        hitAny = true;
      }
    }
    return hitAny;
  }

  private firePlayerGun(slot: InventorySlot, def: ItemDef, baseAng: number): void {
    const p = this.player;
    if (p.reloading) {
      p.actionTimer = 0.15;
      return;
    }
    const magMax = def.magSize || 10;
    if (slot.magAmmo === undefined) slot.magAmmo = magMax;
    if ((slot.magAmmo ?? 0) <= 0) {
      if (this.hasItems(def.ammoId || 'bullet', 1)) {
        this.showToast(this.settings.language === 'ar' ? 'انتهى المخزن! جاري التلقيم...' : 'Empty mag — reloading!');
        this.reloadWeapon();
      } else {
        this.showToast(this.settings.language === 'ar' ? 'لا يوجد رصاص!' : 'Out of Brass Rounds!', 'damage');
      }
      p.actionTimer = 0.25;
      return;
    }

    const isSniper = !!def.canScope;
    const pellets = def.pellets || 1;
    const spread = isSniper ? 0 : def.spread || 0;
    const spd = def.projectileSpeed || 920;

    if (this.isScoped && this.scopedHasTarget) {
      const dx = this.scopedTargetX - (p.x + p.width / 2);
      const dy = this.scopedTargetY - (p.y + 15);
      if (Math.hypot(dx, dy) > 6) {
        baseAng = Math.atan2(dy, dx);
        p.aimAngle = baseAng;
        p.facing = Math.cos(baseAng) >= 0 ? 1 : -1;
      }
    }

    p.actionType = 'gun';
    p.actionDuration = def.fireRate || 0.25;
    p.actionTimer = p.actionDuration;
    slot.magAmmo = Math.max(0, (slot.magAmmo ?? magMax) - 1);

    const isRocket = def.id === 'rocket_launcher';
    const isGl = def.id === 'grenade_launcher';
    const isFlame = def.id === 'flamethrower';

    const sx = p.x + p.width / 2 + Math.cos(baseAng) * (isSniper ? 28 : isFlame ? 26 : 20);
    const sy = p.y + 15 + Math.sin(baseAng) * (isSniper ? 28 : isFlame ? 26 : 20);

    if (isRocket || isGl || isFlame) {
      const ang = baseAng + (Math.random() - 0.5) * spread * 2;
      if (isFlame) {
        // Continuous pressurized gas burner roar & nozzle glow (never gun sounds or brass casings!)
        this.flameActiveTimer = 0.17;
        this.audio.setFlameActive(true);
        this.addShake(0.05, 0.9);
        this.flashes.push({
          x: sx,
          y: sy,
          radius: 118,
          r: 255,
          g: 162,
          b: 64,
          life: 0,
          maxLife: 0.085,
        });
        // Blue-white igniter pilot jet spark right at the brass nozzle
        this.vfx.emit(
          sx,
          sy,
          Math.cos(baseAng) * 190,
          Math.sin(baseAng) * 190,
          '#82e3ff',
          3.4,
          0.09,
          0,
          'circle'
        );
        // Tight dual-puff overlapping napalm jet cone
        for (let k = 0; k < 2; k++) {
          const jAng = baseAng + (Math.random() - 0.5) * 0.19;
          const jSpd = (335 + Math.random() * 140) * (k === 0 ? 1 : 0.86);
          const maxL = 0.44 + Math.random() * 0.18;
          this.projectiles.push({
            id: this.nextProjId++,
            kind: 'flame',
            x: sx + Math.cos(jAng) * (k * 7),
            y: sy + Math.sin(jAng) * (k * 7),
            prevX: sx,
            prevY: sy,
            vx: Math.cos(jAng) * jSpd + p.vx * 0.28,
            vy: Math.sin(jAng) * jSpd - 10 + p.vy * 0.14,
            damage: def.damage || 12,
            life: maxL,
            maxLife: maxL,
            fromPlayer: true,
            rotation: jAng,
            radius: 7,
          });
        }
      } else if (isRocket) {
        this.audio.playRocketLaunch();
        this.flashes.push({
          x: sx,
          y: sy,
          radius: 190,
          r: 255,
          g: 185,
          b: 92,
          life: 0,
          maxLife: 0.13,
        });
        this.projectiles.push({
          id: this.nextProjId++,
          kind: 'rocket',
          x: sx,
          y: sy,
          prevX: sx,
          prevY: sy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          damage: def.damage || 165,
          raidPower: def.raidPower || 145,
          blastRadius: def.blastRadius || 2.9,
          isRaid: true,
          life: 3.4,
          fromPlayer: true,
          rotation: ang,
          radius: 7,
        });
        this.addShake(0.22, 9.5);
        this.vfx.burst(sx - Math.cos(ang) * 18, sy - Math.sin(ang) * 18, ['#ffaa33', '#cbd5e1', '#ff5722'], 12, 160, 4.2, -30);
      } else {
        this.audio.playGrenadeLaunch();
        this.flashes.push({
          x: sx,
          y: sy,
          radius: 135,
          r: 255,
          g: 210,
          b: 120,
          life: 0,
          maxLife: 0.1,
        });
        this.projectiles.push({
          id: this.nextProjId++,
          kind: 'launcher_grenade',
          x: sx,
          y: sy,
          prevX: sx,
          prevY: sy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 115,
          damage: def.damage || 115,
          raidPower: def.raidPower || 92,
          blastRadius: def.blastRadius || 2.4,
          isRaid: true,
          life: 2.3,
          fromPlayer: true,
          rotation: ang,
          radius: 6,
        });
        this.addShake(0.14, 5.2);
      }
      return;
    }

    this.audio.playGun(def.id);
    this.addShake(
      isSniper ? 0.14 : 0.09,
      isSniper ? 5.8 : def.id === 'shotgun' ? 6.8 : def.id === 'heavy_revolver' ? 5.5 : def.id === 'smg' ? 2.6 : 4
    );

    // Muzzle light + directional spark + gunsmoke puffs + brass casing ejection
    this.flashes.push({
      x: sx,
      y: sy,
      radius: isSniper ? 210 : pellets > 1 ? 165 : 135,
      r: isSniper ? 215 : 255,
      g: isSniper ? 240 : 215,
      b: isSniper ? 255 : 120,
      life: 0,
      maxLife: 0.1,
    });
    this.vfx.burst(
      sx,
      sy,
      isSniper ? ['#ffffff', '#9eeeff', '#ffe488'] : ['#ffe694', '#ffae3d'],
      isSniper ? 11 : pellets > 1 ? 10 : 6,
      isSniper ? 210 : 155,
      isSniper ? 3.2 : 2.6,
      70,
      'spark'
    );
    const smokeCount = isSniper ? 4 : 2;
    for (let sm = 0; sm < smokeCount; sm++) {
      this.vfx.emit(
        sx + Math.cos(baseAng) * 4,
        sy + Math.sin(baseAng) * 4,
        Math.cos(baseAng) * (35 + sm * 18) + (Math.random() - 0.5) * 26,
        Math.sin(baseAng) * (20 + sm * 10) - 24 - Math.random() * 20,
        'rgba(205, 214, 224, 0.45)',
        isSniper ? 5.5 : 3.8,
        0.48 + Math.random() * 0.25,
        -22,
        'circle'
      );
    }

    // Eject spinning brass shell casing from breech
    const breechX = p.x + p.width / 2 + Math.cos(baseAng) * 9;
    const breechY = p.y + 15 + Math.sin(baseAng) * 9;
    const ejectDir = p.facing === 1 ? -1 : 1;
    this.shellCasings.push({
      x: breechX,
      y: breechY,
      vx: ejectDir * (68 + Math.random() * 52) + p.vx * 0.2,
      vy: -128 - Math.random() * 68,
      rot: Math.random() * Math.PI * 2,
      vr: ejectDir * (14 + Math.random() * 12),
      life: 1.55,
      tint: isSniper ? '#ffe484' : pellets > 1 ? '#d9483b' : '#dfaa46',
    });
    if (this.shellCasings.length > 48) this.shellCasings.shift();

    for (let k = 0; k < pellets; k++) {
      const ang = baseAng + (Math.random() - 0.5) * spread * 2;
      this.projectiles.push({
        id: this.nextProjId++,
        kind: 'bullet',
        x: sx,
        y: sy,
        prevX: sx,
        prevY: sy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        damage: def.damage || 38,
        life: isSniper ? 3.2 : pellets > 1 ? 0.55 : 1.15,
        fromPlayer: true,
        rotation: ang,
        radius: isSniper ? 4.5 : 4,
        isSniper,
      });
    }
  }

  private tryMineAt(
    tx: number,
    ty: number,
    wx: number,
    wy: number,
    minePower: number,
    chopPower: number,
    toolTier: number,
    bareHands = false
  ): void {
    // Check props first (trees, bushes, cacti, crystals)
    for (let i = this.props.length - 1; i >= 0; i--) {
      const pr = this.props[i];
      const px = pr.tx * TILE_SIZE + 16;
      const py = pr.kind === 'stalactite' ? pr.ty * TILE_SIZE + 28 : pr.ty * TILE_SIZE - 32;
      const hitW = pr.kind.includes('tree') ? 36 : 28;
      const hitH = pr.kind.includes('tree') ? 96 : 48;
      if (Math.abs(wx - px) < hitW && Math.abs(wy - py) < hitH) {
        const isWoodProp =
          pr.kind.includes('tree') || pr.kind.includes('bush') || pr.kind === 'cactus' || pr.kind === 'fallen_log';
        const isOreNode =
          pr.kind === 'iron_ore_node' ||
          pr.kind === 'sulfur_ore_node' ||
          pr.kind === 'gold_ore_node' ||
          pr.kind === 'copper_ore_node' ||
          pr.kind === 'coal_ore_node';
        const isBarrel = pr.kind === 'loot_barrel';
        pr.hp -= isWoodProp ? chopPower : minePower;
        pr.hitShake = 1;
        this.audio.playHit(
          pr.kind.includes('crystal') ? 'crystal' : isOreNode || isBarrel ? 'metal' : isWoodProp ? 'wood' : 'stone'
        );
        const burstCols =
          pr.kind === 'iron_ore_node'
            ? ['#b8c7d9', '#f0f7ff', '#616f7d']
            : pr.kind === 'sulfur_ore_node'
            ? ['#f0d42c', '#fff9a6', '#756f5c']
            : pr.kind === 'gold_ore_node'
            ? ['#f0b829', '#fff3a1', '#636e7a']
            : pr.kind === 'copper_ore_node'
            ? ['#cf6f3c', '#ffba82', '#656d78']
            : pr.kind === 'coal_ore_node'
            ? ['#2b3038', '#525b69', '#7c8794']
            : isBarrel
            ? ['#2d5c8a', '#b83b2e', '#9fb0c2']
            : pr.kind.includes('crystal')
            ? ['#69ecff', '#d4fcff']
            : isWoodProp
            ? ['#7c4e2a', '#4d8739']
            : ['#87939e', '#59636c'];
        this.vfx.burst(wx, wy, burstCols, 6, 120, 4);
        if (pr.hp <= 0) {
          this.destroyPropAndDrop(i, true, bareHands);
        }
        return;
      }
    }

    const tile = this.getTile(tx, ty);
    const meta = TILE_META[tile];
    if (tile === TileId.Air || meta.liquid || ty >= WORLD_HEIGHT - 2) return;
    // Basic natural map blocks AND ClaimBeacon itself remain breakable even inside rival Claim protection zones
    const isNaturalBlock = tile <= TileId.OreCrystal || tile === TileId.OreSulfur;
    const canBreakInClaim = isNaturalBlock || tile === TileId.ClaimBeacon;
    const protector = canBreakInClaim ? null : this.isProtectedFrom(tx, ty, 'Ranger (You)');
    if (protector) {
      this.showToast(
        this.settings.language === 'ar'
          ? `لا يمكنك كسر المباني! محمي بعلم ${protector.owner}`
          : `Building protected by ${protector.owner}'s Claim`,
        'damage'
      );
      return;
    }
    if (toolTier < meta.minTier) {
      if (meta.minTier >= 2 || toolTier > 0) {
        this.showToast(`Needs a stronger pickaxe to mine ${meta.name}`);
        return;
      }
    }

    const key = this.tileKey(tx, ty);
    const dmg = (this.tileDamage.get(key) || 0) + minePower;
    this.tileDamage.set(key, dmg);
    this.lastHitTile = { tx, ty, at: this.animClock };
    this.audio.playHit(meta.sound);
    this.vfx.burst(
      tx * TILE_SIZE + 16,
      ty * TILE_SIZE + 16,
      meta.sound === 'wood' ? ['#a67142', '#6b4322'] : meta.sound === 'crystal' ? ['#69ecff', '#fff'] : meta.sound === 'metal' ? ['#d8e5f2', '#708294'] : ['#879199', '#5a636b'],
      6,
      115,
      3.5
    );
    this.addShake(0.05, 1.8);

    if (dmg >= meta.hp) {
      if (this.lastHitTile && this.lastHitTile.tx === tx && this.lastHitTile.ty === ty) {
        this.lastHitTile = null;
      }
      // If breaking a 2-tile tall door, break both halves cleanly so no orphan half remains
      if (this.isDoorTile(tile)) {
        const upSame = this.getTile(tx, ty - 1) === tile;
        const downSame = this.getTile(tx, ty + 1) === tile;
        this.setTile(tx, ty, TileId.Air);
        if (upSame) this.setTile(tx, ty - 1, TileId.Air);
        if (downSame) this.setTile(tx, ty + 1, TileId.Air);
      } else {
        this.setTile(tx, ty, TileId.Air);
      }
      this.player.blocksMined++;
      this.gainXp(meta.minTier >= 2 ? 16 : meta.minTier === 1 ? 10 : 5);
      if (tile === TileId.ClaimBeacon) {
        const removed = this.claims.find((c) => c.tx === tx && c.ty === ty);
        this.claims = this.claims.filter((c) => !(c.tx === tx && c.ty === ty));
        if (removed) this.mp?.sendClaimUpdate({ op: 'delete', id: removed.id });
        if (removed && removed.owner !== 'Ranger (You)') {
          this.showToast(
            this.settings.language === 'ar'
              ? `تم تدمير علم حماية ${removed.owner}!`
              : `${removed.owner}'s Claim Beacon destroyed!`,
            'loot'
          );
        }
      } else if (tile === TileId.Chest) {
        const key = `${tx},${ty}`;
        const ch = this.chests.get(key);
        if (ch) {
          for (const sl of ch.slots) {
            if (sl) this.spawnDrop(tx * TILE_SIZE + 16, ty * TILE_SIZE + 16, sl.itemId, sl.count);
          }
          this.chests.delete(key);
          this.syncChestToServer(key, true);
        }
      } else if (tile === TileId.Furnace) {
        const key = `${tx},${ty}`;
        const fn = this.furnaces.get(key);
        if (fn) {
          if (fn.input) this.spawnDrop(tx * TILE_SIZE + 16, ty * TILE_SIZE + 16, fn.input.itemId, fn.input.count);
          if (fn.fuel) this.spawnDrop(tx * TILE_SIZE + 16, ty * TILE_SIZE + 16, fn.fuel.itemId, fn.fuel.count);
          if (fn.output) this.spawnDrop(tx * TILE_SIZE + 16, ty * TILE_SIZE + 16, fn.output.itemId, fn.output.count);
          this.furnaces.delete(key);
          this.syncFurnaceToServer(key, true);
        }
      }
      if (meta.dropItem) {
        const baseCount = meta.dropCount || 1;
        if (bareHands) {
          if (baseCount > 1) {
            this.spawnDrop(tx * TILE_SIZE + 16, ty * TILE_SIZE + 16, meta.dropItem, Math.max(1, Math.floor(baseCount * 0.5)));
          } else if (Math.random() < 0.55) {
            this.spawnDrop(tx * TILE_SIZE + 16, ty * TILE_SIZE + 16, meta.dropItem, 1);
          }
        } else {
          this.spawnDrop(tx * TILE_SIZE + 16, ty * TILE_SIZE + 16, meta.dropItem, baseCount);
        }
      }
      this.checkUnsupportedProps();
      this.checkOrphanedBgWallsAround(tx, ty);
    }
  }

  private destroyPropAndDrop(index: number, fromPlayer = false, bareHands = false): void {
    const pr = this.props[index];
    if (!pr) return;
    this.props.splice(index, 1);

    const px = pr.tx * TILE_SIZE + 16;
    const isHanging = pr.kind === 'stalactite';
    const py = isHanging ? pr.ty * TILE_SIZE + 28 : pr.ty * TILE_SIZE - 18;
    const isWoodProp =
      pr.kind.includes('tree') || pr.kind.includes('bush') || pr.kind === 'cactus' || pr.kind === 'fallen_log';
    const isOreNode =
      pr.kind === 'iron_ore_node' ||
      pr.kind === 'sulfur_ore_node' ||
      pr.kind === 'gold_ore_node' ||
      pr.kind === 'copper_ore_node' ||
      pr.kind === 'coal_ore_node';
    const isBarrel = pr.kind === 'loot_barrel';

    if (fromPlayer) {
      this.queuePropRespawn(pr);
      this.player.blocksMined++;
      this.gainXp(isOreNode || isBarrel ? 16 : 10);
    } else {
      const burstCols =
        pr.kind === 'iron_ore_node'
          ? ['#b8c7d9', '#f0f7ff', '#616f7d']
          : pr.kind === 'sulfur_ore_node'
          ? ['#f0d42c', '#fff9a6', '#756f5c']
          : pr.kind === 'gold_ore_node'
          ? ['#f0b829', '#fff3a1', '#636e7a']
          : pr.kind === 'copper_ore_node'
          ? ['#cf6f3c', '#ffba82', '#656d78']
          : pr.kind === 'coal_ore_node'
          ? ['#2b3038', '#525b69', '#7c8794']
          : isBarrel
          ? ['#2d5c8a', '#b83b2e', '#9fb0c2']
          : pr.kind.includes('crystal')
          ? ['#69ecff', '#d4fcff']
          : isWoodProp
          ? ['#7c4e2a', '#4d8739', '#a67142']
          : ['#87939e', '#59636c'];
      this.vfx.burst(px, py, burstCols, isBarrel || isOreNode ? 10 : 8, 130, 4);
      const dist = Math.hypot(px - this.player.x, py - this.player.y);
      if (dist < 520) {
        this.audio.playHit(
          pr.kind.includes('crystal') ? 'crystal' : isOreNode || isBarrel ? 'metal' : isWoodProp ? 'wood' : 'stone'
        );
      }
    }

    const q = (n: number) => (bareHands ? Math.max(1, Math.round(n * 0.35)) : n);
    if (pr.kind.includes('tree') || pr.kind === 'cactus' || pr.kind === 'fallen_log') {
      this.spawnDrop(px, pr.ty * TILE_SIZE - 24, 'wood', q(pr.kind === 'cactus' ? 2 : pr.kind === 'fallen_log' ? 4 : 5));
    } else if (pr.kind === 'iron_ore_node') {
      this.spawnDrop(px, pr.ty * TILE_SIZE - 18, 'iron_ore', q(3));
      if (!bareHands || Math.random() < 0.45) this.spawnDrop(px, pr.ty * TILE_SIZE - 18, 'stone', 1);
    } else if (pr.kind === 'sulfur_ore_node') {
      this.spawnDrop(px, pr.ty * TILE_SIZE - 18, 'sulfur', q(3));
      if (!bareHands || Math.random() < 0.45) this.spawnDrop(px, pr.ty * TILE_SIZE - 18, 'stone', 1);
    } else if (pr.kind === 'gold_ore_node') {
      this.spawnDrop(px, pr.ty * TILE_SIZE - 18, 'gold_ore', q(3));
      if (!bareHands || Math.random() < 0.45) this.spawnDrop(px, pr.ty * TILE_SIZE - 18, 'stone', 1);
    } else if (pr.kind === 'copper_ore_node') {
      this.spawnDrop(px, pr.ty * TILE_SIZE - 18, 'copper_ore', q(3));
      if (!bareHands || Math.random() < 0.45) this.spawnDrop(px, pr.ty * TILE_SIZE - 18, 'stone', 1);
    } else if (pr.kind === 'coal_ore_node') {
      this.spawnDrop(px, pr.ty * TILE_SIZE - 18, 'coal', q(3));
      if (!bareHands || Math.random() < 0.45) this.spawnDrop(px, pr.ty * TILE_SIZE - 18, 'stone', 1);
    } else if (isBarrel) {
      const scrapCount = q(3 + Math.floor(Math.random() * 3));
      const clothCount = q(2 + Math.floor(Math.random() * 3));
      this.spawnDrop(px, pr.ty * TILE_SIZE - 18, 'scrap', scrapCount);
      this.spawnDrop(px, pr.ty * TILE_SIZE - 18, 'cloth', clothCount);
      const roll = Math.random();
      if (roll < 0.25) {
        this.spawnDrop(px, pr.ty * TILE_SIZE - 22, 'bullet', q(4 + Math.floor(Math.random() * 4)));
      } else if (roll < 0.48) {
        this.spawnDrop(px, pr.ty * TILE_SIZE - 22, 'gunpowder', q(2 + Math.floor(Math.random() * 3)));
      } else if (roll < 0.68) {
        this.spawnDrop(px, pr.ty * TILE_SIZE - 22, 'iron_ore', q(2));
      } else if (roll < 0.85) {
        this.spawnDrop(px, pr.ty * TILE_SIZE - 22, 'water_flask', 1);
      } else {
        this.spawnDrop(px, pr.ty * TILE_SIZE - 22, 'medkit', 1);
      }
    } else if (pr.kind === 'berry_bush' || pr.kind === 'mushroom') {
      this.spawnDrop(px, pr.ty * TILE_SIZE - 16, 'berries', q(pr.kind === 'mushroom' ? 2 : 3));
      if (pr.kind === 'berry_bush') {
        if (!bareHands || Math.random() < 0.5) this.spawnDrop(px, pr.ty * TILE_SIZE - 16, 'wood', 1);
        this.spawnDrop(px, pr.ty * TILE_SIZE - 16, 'fiber', q(2));
      }
    } else if (
      pr.kind === 'tall_grass' ||
      pr.kind === 'bush' ||
      pr.kind === 'big_bush' ||
      pr.kind === 'dry_shrub' ||
      pr.kind === 'hanging_vines' ||
      pr.kind === 'hanging_grass'
    ) {
      this.spawnDrop(px, pr.ty * TILE_SIZE - 14, 'fiber', q(pr.kind === 'big_bush' ? 5 : 2));
      if (Math.random() < (bareHands ? 0.3 : 0.55)) {
        this.spawnDrop(px, pr.ty * TILE_SIZE - 14, 'wheat_seed', 1);
      }
    } else if (pr.kind === 'glow_crystal' || pr.kind === 'ice_crystal') {
      this.spawnDrop(px, pr.ty * TILE_SIZE - 20, pr.kind === 'ice_crystal' ? 'ice' : 'crystal_shard', q(2));
    } else if (pr.kind === 'hospital_sign' || pr.kind === 'airport_radar' || pr.kind === 'harbor_crane') {
      this.spawnDrop(px, pr.ty * TILE_SIZE - 20, 'scrap', q(10));
      this.spawnDrop(px, pr.ty * TILE_SIZE - 20, 'iron_ingot', q(5));
    } else {
      this.spawnDrop(px, pr.ty * TILE_SIZE - 16, 'stone', q(2));
    }
  }

  private checkUnsupportedProps(): void {
    if (this.props.length === 0) return;
    for (let i = this.props.length - 1; i >= 0; i--) {
      const pr = this.props[i];
      // Only check loaded chunks so unloaded distant props aren't prematurely popped
      if (!this.chunks.has(this.chunkCoord(pr.tx))) continue;
      const supportTile = this.getTile(pr.tx, pr.ty);
      if (!TILE_META[supportTile].solid) {
        this.destroyPropAndDrop(i, false);
      }
    }
  }

  private isBuildingStructureTile(tile: TileId): boolean {
    return (
      this.isExteriorShellTile(tile) ||
      tile === TileId.FloorWood ||
      tile === TileId.FloorStone ||
      tile === TileId.StairsWood ||
      tile === TileId.StairsStone ||
      tile === TileId.Platform
    );
  }

  private collapseOrphanedBgWall(seedTx: number, seedTy: number, visitedGlobal?: Set<string>): number {
    const startBg = this.getBgWall(seedTx, seedTy);
    if (!this.isBuildingBgWall(startBg)) return 0;
    const startKey = this.tileKey(seedTx, seedTy);
    if (visitedGlobal?.has(startKey)) return 0;

    const comp: Array<[number, number, BgWallId]> = [];
    const seen = new Set<string>([startKey]);
    visitedGlobal?.add(startKey);
    const queue: Array<[number, number]> = [[seedTx, seedTy]];
    let hasStructure = false;
    const maxTiles = 520;

    while (queue.length > 0 && comp.length < maxTiles) {
      const [cx, cy] = queue.shift()!;
      const bg = this.getBgWall(cx, cy);
      if (!this.isBuildingBgWall(bg)) continue;
      comp.push([cx, cy, bg]);

      const fg = this.getTile(cx, cy);
      if (this.isBuildingStructureTile(fg)) hasStructure = true;

      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + ox;
        const ny = cy + oy;
        if (ny < 0 || ny >= WORLD_HEIGHT) continue;
        if (!this.chunks.has(this.chunkCoord(nx))) {
          hasStructure = true; // Avoid collapsing a building whose wall extends into an unloaded chunk
          continue;
        }
        const nFg = this.getTile(nx, ny);
        if (this.isBuildingStructureTile(nFg)) hasStructure = true;

        const nBg = this.getBgWall(nx, ny);
        if (!this.isBuildingBgWall(nBg)) continue;
        const nk = this.tileKey(nx, ny);
        if (seen.has(nk)) continue;
        seen.add(nk);
        visitedGlobal?.add(nk);
        queue.push([nx, ny]);
      }
    }

    // If still part of a live structure (or exceeds cap), keep it intact
    if (hasStructure || comp.length >= maxTiles || comp.length === 0) return 0;

    // Entire building destroyed -> collapse background wall with rich particle burst!
    let sumX = 0;
    let sumY = 0;
    let woodCount = 0;
    let metalCount = 0;
    for (const [bx, by, bg] of comp) {
      this.setBgWall(bx, by, BgWallId.None);
      const wx = bx * TILE_SIZE + 16;
      const wy = by * TILE_SIZE + 16;
      sumX += wx;
      sumY += wy;
      if (bg === BgWallId.Wood) woodCount++;
      else if (bg === BgWallId.Metal) metalCount++;

      // Dense falling debris & dust clouds per crumbling tile
      const isWood = bg === BgWallId.Wood;
      const isMetal = bg === BgWallId.Metal;
      const colors = isWood
        ? ['#7c512d', '#543319', '#a67449', '#c9a67a']
        : isMetal
        ? ['#526270', '#8fa4b8', '#2d3740', '#ffbe6b']
        : ['#788694', '#a1b0bf', '#49525c', '#d5dde3'];
      const perTile = comp.length > 40 ? 2 : 4;
      this.vfx.burst(wx, wy, colors, perTile, 145, isWood ? 3.8 : 4.2);
      if (Math.random() < (comp.length > 40 ? 0.35 : 0.7)) {
        this.vfx.emit(
          wx + (Math.random() - 0.5) * 18,
          wy + (Math.random() - 0.5) * 18,
          (Math.random() - 0.5) * 32,
          -18 - Math.random() * 28,
          isWood ? 'rgba(138, 114, 92, 0.58)' : 'rgba(150, 160, 170, 0.55)',
          7 + Math.random() * 5,
          0.65 + Math.random() * 0.45,
          -12,
          'circle'
        );
      }
    }

    const avgX = sumX / comp.length;
    const avgY = sumY / comp.length;
    if (Math.hypot(avgX - this.player.x, avgY - this.player.y) < 760) {
      const soundKind = metalCount > woodCount && metalCount >= comp.length * 0.4 ? 'metal' : woodCount >= comp.length * 0.4 ? 'wood' : 'stone';
      this.audio.playHit(soundKind);
      this.addShake(Math.min(0.28, 0.08 + comp.length * 0.004), Math.min(5.2, 1.8 + comp.length * 0.07));
    }
    return comp.length;
  }

  private checkOrphanedBgWallsAround(tx: number, ty: number): void {
    const visited = new Set<string>();
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        this.collapseOrphanedBgWall(tx + ox, ty + oy, visited);
      }
    }
  }

  private sweepOrphanedBgWallsNearPlayer(): void {
    const { w, h } = this.getViewSize();
    const startTx = Math.floor(this.camX / TILE_SIZE) - 2;
    const endTx = Math.ceil((this.camX + w) / TILE_SIZE) + 2;
    const startTy = Math.max(0, Math.floor(this.camY / TILE_SIZE) - 2);
    const endTy = Math.min(WORLD_HEIGHT - 1, Math.ceil((this.camY + h) / TILE_SIZE) + 2);
    const visited = new Set<string>();
    for (let y = startTy; y <= endTy; y++) {
      for (let x = startTx; x <= endTx; x++) {
        if (!this.isBuildingBgWall(this.getBgWall(x, y))) continue;
        this.collapseOrphanedBgWall(x, y, visited);
      }
    }
  }

  private isFlammableWoodTile(tile: TileId): boolean {
    return (
      tile === TileId.FoundationWood ||
      tile === TileId.WallWood ||
      tile === TileId.FloorWood ||
      tile === TileId.CeilingWood ||
      tile === TileId.DoorWoodClosed ||
      tile === TileId.DoorWoodOpen ||
      tile === TileId.WindowWood ||
      tile === TileId.StairsWood ||
      tile === TileId.Platform ||
      tile === TileId.Ladder ||
      tile === TileId.Chest ||
      tile === TileId.Workbench
    );
  }

  private igniteEntity(kind: 'e' | 's' | 'w', id: number, duration = 3.5, dps = 10): void {
    const key = `${kind}:${id}`;
    const prev = this.entityBurnTimers.get(key);
    this.entityBurnTimers.set(key, {
      rem: Math.max(prev?.rem || 0, duration),
      dps: Math.max(prev?.dps || 0, dps),
    });
  }

  private updateEntityBurns(dt: number): void {
    if (this.entityBurnTimers.size === 0) return;
    for (const [key, state] of Array.from(this.entityBurnTimers.entries())) {
      state.rem -= dt;
      if (state.rem <= 0) {
        this.entityBurnTimers.delete(key);
        continue;
      }
      const [kind, rawId] = key.split(':');
      const id = Number(rawId);
      const tickDmg = state.dps * dt;
      if (kind === 'e') {
        const e = this.enemies.find((x) => x.id === id);
        if (!e || e.deadTimer > 0) {
          this.entityBurnTimers.delete(key);
          continue;
        }
        e.hp -= tickDmg;
        if (Math.random() < Math.min(0.42, dt * 10)) {
          this.vfx.emit(e.x + Math.random() * e.width, e.y + Math.random() * e.height * 0.7, (Math.random() - 0.5) * 18, -38 - Math.random() * 24, '#ff7b1c', 3.4, 0.3, -30, 'circle');
        }
        if (e.hp <= 0) {
          this.damageEnemy(e, 1, 0, -40);
          this.entityBurnTimers.delete(key);
        }
      } else if (kind === 's') {
        const s = this.survivors.find((x) => x.id === id);
        if (!s || (s.deadTimer || 0) > 0) {
          this.entityBurnTimers.delete(key);
          continue;
        }
        s.hp -= tickDmg;
        if (Math.random() < Math.min(0.42, dt * 10)) {
          this.vfx.emit(s.x + Math.random() * 22, s.y + Math.random() * 30, (Math.random() - 0.5) * 18, -38 - Math.random() * 24, '#ff7b1c', 3.4, 0.3, -30, 'circle');
        }
        if (s.hp <= 0) {
          this.damageSurvivor(s, 1, 0, -40);
          this.entityBurnTimers.delete(key);
        }
      } else if (kind === 'w') {
        const w = this.wildlife.find((x) => x.id === id);
        if (!w) {
          this.entityBurnTimers.delete(key);
          continue;
        }
        w.hp -= tickDmg;
        if (Math.random() < Math.min(0.42, dt * 10)) {
          this.vfx.emit(w.x + Math.random() * w.width, w.y + Math.random() * w.height * 0.7, (Math.random() - 0.5) * 18, -38 - Math.random() * 24, '#ff7b1c', 3.4, 0.3, -30, 'circle');
        }
        if (w.hp <= 0) {
          this.damageWildlife(w, 1, 0, -40);
          this.entityBurnTimers.delete(key);
        }
      }
    }
  }

  private igniteWoodTile(tx: number, ty: number, duration = 12): boolean {
    const t = this.getTile(tx, ty);
    if (!this.isFlammableWoodTile(t)) return false;
    const key = this.tileKey(tx, ty);
    const prev = this.burningTiles.get(key) || 0;
    this.burningTiles.set(key, Math.max(prev, duration));
    return true;
  }

  private updateBurningTiles(dt: number): void {
    if (this.burningTiles.size === 0) return;
    const toSpread: Array<[number, number]> = [];
    for (const [key, rem] of Array.from(this.burningTiles.entries())) {
      const comma = key.indexOf(',');
      const tx = Number(key.slice(0, comma));
      const ty = Number(key.slice(comma + 1));
      const tile = this.getTile(tx, ty);
      if (!this.isFlammableWoodTile(tile) || rem <= 0) {
        this.burningTiles.delete(key);
        continue;
      }
      this.burningTiles.set(key, rem - dt);
      const wx = tx * TILE_SIZE + 16;
      const wy = ty * TILE_SIZE + 16;
      if (Math.random() < Math.min(0.45, dt * 11)) {
        this.vfx.emit(
          wx + (Math.random() - 0.5) * 20,
          wy + (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 22,
          -45 - Math.random() * 45,
          Math.random() < 0.5 ? '#ff6f1c' : '#ffd24d',
          4 + Math.random() * 2.5,
          0.35 + Math.random() * 0.25,
          -40,
          'circle'
        );
      }
      if (Math.random() < Math.min(0.18, dt * 4)) {
        this.vfx.emit(
          wx + (Math.random() - 0.5) * 16,
          wy - 10,
          (Math.random() - 0.5) * 18,
          -34 - Math.random() * 20,
          'rgba(55, 50, 48, 0.55)',
          5.5,
          0.7,
          -18,
          'circle'
        );
      }
      const meta = TILE_META[tile];
      const nextDmg = (this.tileDamage.get(key) || 0) + 12 * dt;
      if (nextDmg >= meta.hp) {
        this.tileDamage.delete(key);
        this.burningTiles.delete(key);
        if (this.isDoorTile(tile)) {
          let minY = ty;
          while (minY > 0 && this.getTile(tx, minY - 1) === tile) minY--;
          let maxY = ty;
          while (maxY < WORLD_HEIGHT - 1 && this.getTile(tx, maxY + 1) === tile) maxY++;
          for (let y = minY; y <= maxY; y++) {
            this.setTile(tx, y, TileId.Air);
            this.burningTiles.delete(this.tileKey(tx, y));
            this.tileDamage.delete(this.tileKey(tx, y));
          }
        } else {
          this.setTile(tx, ty, TileId.Air);
        }
        this.vfx.burst(wx, wy, ['#ff6f1c', '#453e3a', '#ffd24d'], 10, 120, 3.5);
        this.checkUnsupportedProps();
        this.checkOrphanedBgWallsAround(tx, ty);
        continue;
      }
      this.tileDamage.set(key, nextDmg);
      if (Math.random() < dt * 0.22) {
        const dirs = [[1, 0], [-1, 0], [0, -1], [0, 1]];
        const [ox, oy] = dirs[Math.floor(Math.random() * dirs.length)];
        toSpread.push([tx + ox, ty + oy]);
      }
    }
    for (const [sx, sy] of toSpread) {
      if (this.burningTiles.size < 64) {
        this.igniteWoodTile(sx, sy, 9 + Math.random() * 4);
      }
    }
  }

  /**
   * Ladder placement rule:
   * - Inside player's own Claim zone, ladders can be placed freely in open air.
   * - Outside own Claim zone, ladders CANNOT be placed in open air; they must attach
   *   to an adjacent solid wall (left/right) or stack directly onto a wall-mounted ladder column.
   */
  private canPlaceLadderAt(tx: number, ty: number): boolean {
    const claim = this.getClaimAt(tx, ty);
    if (claim && claim.owner === 'Ranger (You)') return true;
    const leftSolid = TILE_META[this.getTile(tx - 1, ty)].solid;
    const rightSolid = TILE_META[this.getTile(tx + 1, ty)].solid;
    if (leftSolid || rightSolid) return true;
    return this.getLadderWallSide(tx, ty) !== 'center';
  }

  private tryPlaceTile(tx: number, ty: number, tileId: TileId, consumeFromHotbar: boolean): void {
    // Raid ladders are allowed even inside rival/enemy claim zones so players can scale walls!
    const isRaidLadder = tileId === TileId.Ladder;
    let placeTx = tx;
    let existing = this.getTile(placeTx, ty);
    if (isRaidLadder && TILE_META[existing].solid) {
      const pCx = this.player.x + this.player.width / 2;
      const sideDir = pCx < (tx + 0.5) * TILE_SIZE ? -1 : 1;
      const snapTx = tx + sideDir;
      const snapTile = this.getTile(snapTx, ty);
      if (snapTile === TileId.Air || snapTile === TileId.Water) {
        placeTx = snapTx;
        existing = snapTile;
      }
    }
    const protector = isRaidLadder ? null : this.isProtectedFrom(placeTx, ty, 'Ranger (You)');
    if (protector) {
      this.showToast(
        this.settings.language === 'ar'
          ? `لا يمكنك البناء! محمي بعلم ${protector.owner}`
          : `Protected by ${protector.owner}'s Claim`,
        'damage'
      );
      return;
    }
    if (existing !== TileId.Air && existing !== TileId.Water) return;
    if (isRaidLadder && !this.canPlaceLadderAt(placeTx, ty)) {
      this.showToast(
        this.settings.language === 'ar'
          ? 'لا يمكن وضع الدرج في الفراغ! ضعه على حائط أو داخل منطقتك فقط'
          : 'Ladders must attach to a wall outside your own Claim!',
        'damage'
      );
      return;
    }
    tx = placeTx;

    // Prevent placing Claim Beacons inside or overlapping Public Landmarks or another owner's territory
    if (tileId === TileId.ClaimBeacon) {
      const publicZone = this.getPublicZoneBlockingClaim(tx, ty, 12);
      if (publicZone) {
        this.showToast(
          this.settings.language === 'ar'
            ? `لا يمكن وضع علم السيطرة في الأماكن العامة (${publicZone.label})`
            : `Cannot place Claim Flag in public area (${publicZone.label})`,
          'damage'
        );
        return;
      }
      const overlap = this.claims.find(
        (c) => Math.abs(tx - c.tx) < c.radiusTiles + 10 && Math.abs(ty - c.ty) < 20
      );
      if (overlap) {
        this.showToast(
          this.settings.language === 'ar'
            ? `قريب جداً من علم حماية ${overlap.owner}`
            : `Too close to ${overlap.owner}'s Claim Beacon`,
          'damage'
        );
        return;
      }
    }

    // Prevent floating ground-mounted stations / furniture without support beneath
    const needsFloorSupport =
      tileId === TileId.Chest ||
      tileId === TileId.Workbench ||
      tileId === TileId.Furnace ||
      tileId === TileId.Campfire ||
      tileId === TileId.ClaimBeacon ||
      tileId === TileId.Spikes ||
      tileId === TileId.Turret;
    if (needsFloorSupport) {
      const belowMeta = TILE_META[this.getTile(tx, ty + 1)];
      if (!belowMeta.solid && !belowMeta.platform) {
        this.showToast(
          this.settings.language === 'ar' ? 'ضع هذه القطعة فوق أرضية صلبة' : 'Place stations on solid ground or floors',
          'damage'
        );
        return;
      }
    }

    // For 2-tile tall doors, require vertical space AND no rival claim overlap on second tile
    const isDoor = tileId === TileId.DoorWoodClosed || tileId === TileId.DoorMetalClosed;
    const doorSecondTy =
      isDoor
        ? this.getTile(tx, ty - 1) === TileId.Air
          ? ty - 1
          : this.getTile(tx, ty + 1) === TileId.Air
          ? ty + 1
          : -1
        : -1;
    if (isDoor && (doorSecondTy < 0 || this.isProtectedFrom(tx, doorSecondTy, 'Ranger (You)'))) {
      this.showToast(this.settings.language === 'ar' ? 'الباب يحتاج مساحة مربعين للأعلى' : 'Door needs 2 tiles of vertical space');
      return;
    }

    // Prevent entombing player with solid block
    const meta = TILE_META[tileId];
    if (meta.solid) {
      const p = this.player;
      const overlapMain =
        tx * TILE_SIZE < p.x + p.width &&
        (tx + 1) * TILE_SIZE > p.x &&
        ty * TILE_SIZE < p.y + p.height &&
        (ty + 1) * TILE_SIZE > p.y;
      const overlapDoor2 =
        isDoor &&
        doorSecondTy >= 0 &&
        tx * TILE_SIZE < p.x + p.width &&
        (tx + 1) * TILE_SIZE > p.x &&
        doorSecondTy * TILE_SIZE < p.y + p.height &&
        (doorSecondTy + 1) * TILE_SIZE > p.y;
      if (overlapMain || overlapDoor2) return;
    }

    if (consumeFromHotbar) {
      if (this.player.hotbarIndex < 0) return;
      const slot = this.player.inventory[this.player.hotbarIndex];
      if (!slot || slot.count <= 0) return;
      slot.count -= 1;
      if (slot.count <= 0) this.player.inventory[this.player.hotbarIndex] = null;
    } else {
      const costs = BUILD_COSTS[tileId] || [];
      for (const c of costs) {
        if (!this.hasItems(c.itemId, c.count)) {
          this.showToast(`Need ${c.count}× ${ITEMS[c.itemId]?.name || c.itemId}`, 'damage');
          this.wildAiEventHook?.({ type: 'build', tx, ty, tileId, ok: false, reason: `missing_${c.itemId}` });
          return;
        }
      }
      for (const c of costs) this.consumeItems(c.itemId, c.count);
    }

    // Clear light surface vegetation props occupying placement tile
    this.props = this.props.filter(
      (pr) =>
        !(
          (pr.kind === 'tall_grass' || pr.kind === 'flower_gold' || pr.kind === 'flower_red' || pr.kind === 'mushroom' || pr.kind === 'dry_shrub') &&
          pr.tx === tx &&
          (pr.ty === ty + 1 || (isDoor && doorSecondTy >= 0 && pr.ty === doorSecondTy + 1))
        )
    );

    this.setTile(tx, ty, tileId);
    if (isDoor && doorSecondTy >= 0) {
      this.setTile(tx, doorSecondTy, tileId);
    }
    this.player.blocksPlaced++;
    this.gainXp(6);
    this.wildAiEventHook?.({ type: 'build', tx, ty, tileId, ok: true });
    this.player.actionType = 'build';
    this.player.actionDuration = 0.2;
    this.player.actionTimer = 0.2;
    this.audio.playPlace(false);
    this.vfx.burst(tx * TILE_SIZE + 16, ty * TILE_SIZE + 16, ['#f5d99d', '#cbd5e1'], 7, 90, 3.5);

    if (tileId === TileId.Chest) {
      const key = `${tx},${ty}`;
      if (!this.chests.has(key)) {
        this.chests.set(key, { key, slots: new Array(16).fill(null) });
        this.syncChestToServer(key);
      }
    }

    if (tileId === TileId.ClaimBeacon) {
      const newClaim: ClaimZone = {
        id: this.nextClaimId++,
        name: `Outpost ${this.nextClaimId - 1}`,
        tx,
        ty,
        radiusTiles: 14,
        owner: this.mp?.isConnected() ? this.mp.playerName : 'Ranger (You)',
        level: 1,
      };
      this.claims.push(newClaim);
      this.mp?.sendClaimUpdate({ op: 'upsert', claim: newClaim });
      this.player.respawnX = tx * TILE_SIZE;
      this.player.respawnY = (ty - 2) * TILE_SIZE;
      this.showToast('Territory claimed & respawn beacon set!');
    }
  }

  private tryUpgradeTile(tx: number, ty: number): void {
    const protector = this.isProtectedFrom(tx, ty, 'Ranger (You)');
    if (protector) {
      this.showToast(
        this.settings.language === 'ar'
          ? `لا يمكنك الترقية! محمي بعلم ${protector.owner}`
          : `Protected by ${protector.owner}'s Claim`,
        'damage'
      );
      this.player.actionTimer = 0.2;
      return;
    }
    const cur = this.getTile(tx, ty);
    const meta = TILE_META[cur];
    if (!meta.upgradesTo) {
      this.player.actionTimer = 0.2;
      return;
    }
    const next = meta.upgradesTo;
    const cost = BUILD_COSTS[next] || [{ itemId: 'stone', count: 2 }];
    for (const c of cost) {
      if (!this.hasItems(c.itemId, c.count)) {
        this.showToast(`Upgrade requires ${c.count}× ${ITEMS[c.itemId]?.name}`);
        this.player.actionTimer = 0.25;
        return;
      }
    }
    for (const c of cost) this.consumeItems(c.itemId, c.count);
    if (this.isDoorTile(cur)) {
      let minY = ty;
      while (minY > 0 && this.getTile(tx, minY - 1) === cur) minY--;
      let maxY = ty;
      while (maxY < WORLD_HEIGHT - 1 && this.getTile(tx, maxY + 1) === cur) maxY++;
      for (let y = minY; y <= maxY; y++) this.setTile(tx, y, next);
    } else {
      this.setTile(tx, ty, next);
    }
    this.player.actionType = 'build';
    this.player.actionDuration = 0.26;
    this.player.actionTimer = 0.26;
    this.audio.playPlace(true);
    this.vfx.burst(tx * TILE_SIZE + 16, ty * TILE_SIZE + 16, ['#ffe494', '#ffffff'], 10, 110, 4);
    this.vfx.floatText(tx * TILE_SIZE + 16, ty * TILE_SIZE, `Upgraded: ${TILE_META[next].name}`, '#ffe494');
  }

  private spawnDrop(x: number, y: number, itemId: string, count = 1): void {
    this.drops.push({
      id: this.nextDropId++,
      itemId,
      count,
      x,
      y,
      vx: (Math.random() - 0.5) * 140,
      vy: -175 - Math.random() * 80,
      bobOffset: Math.random() * Math.PI * 2,
      life: 0,
    });
  }

  private damageEnemy(e: EnemyEntity, amount: number, kx = 0, ky = 0): void {
    if (e.deadTimer > 0) return;
    if (this.mp?.isConnected() && this.mode === 'PLAYING') {
      e.hitFlash = 0.85;
      this.audio.playHurt();
      this.addShake(0.08, 3);
      this.mp.sendEnemyHit({ id: e.id, damage: amount, kx, ky });
      return;
    }
    e.hp -= amount;
    e.hitFlash = 0.85;
    e.hurtTimer = 0.18;
    e.alerted = true;
    e.vx = kx;
    e.vy = ky;
    this.vfx.burst(e.x + e.width / 2, e.y + e.height / 2, ['#d94141', '#ff7b7b', '#821c1c'], 8, 130, 4);
    this.vfx.floatText(e.x + e.width / 2, e.y - 8, `-${Math.round(amount)}`, '#ffd97d');
    this.audio.playHurt();
    this.addShake(0.08, 3);

    if (e.hp <= 0) {
      e.hp = 0;
      e.deadTimer = 0.01;
      this.player.kills++;
      this.gainXp(e.kind === 'frost_golem' ? 55 : 32);
      this.spawnDrop(e.x + e.width / 2, e.y + e.height / 2, 'leather', 1 + Math.floor(Math.random() * 2));
      if (e.kind === 'frost_golem') {
        this.spawnDrop(e.x + e.width / 2, e.y + e.height / 2, 'crystal_shard', 2);
      } else if (e.kind === 'cave_crawler') {
        this.spawnDrop(e.x + e.width / 2, e.y + e.height / 2, 'iron_ore', 2);
      } else {
        this.spawnDrop(e.x + e.width / 2, e.y + e.height / 2, 'berries', 1);
      }
    }
  }

  private damageSurvivor(s: SurvivorEntity, amount: number, kx = 0, ky = 0): void {
    if ((s.deadTimer || 0) > 0) return;
    s.hp -= amount;
    s.aggro = true;
    s.aiState = 'attack';
    s.hitFlash = 0.85;
    s.hurtTimer = 0.18;
    s.vx = kx;
    s.vy = ky;
    this.vfx.burst(s.x + 11, s.y + 20, ['#d94141', '#ff7b7b', '#ffd166'], 8, 130, 4);
    this.vfx.floatText(s.x + 11, s.y - 10, `-${Math.round(amount)}`, '#ff9e7d');
    this.audio.playHurt();
    this.addShake(0.08, 3);

    if (s.hp <= 0) {
      s.hp = 0;
      s.deadTimer = 45;
      s.aggro = false;
      this.player.kills++;
      this.gainXp(65);
      const dropX = s.x + 11;
      const dropY = s.y + 20;
      this.spawnDrop(dropX, dropY, 'wood', 6 + Math.floor(Math.random() * 6));
      this.spawnDrop(dropX, dropY, 'stone', 4 + Math.floor(Math.random() * 4));
      this.spawnDrop(dropX, dropY, 'iron_ore', 1 + Math.floor(Math.random() * 2));
      this.spawnDrop(dropX, dropY, 'leather', 2);
      if (Math.random() < 0.35) {
        this.spawnDrop(dropX, dropY, 'claim_beacon', 1);
      }
      this.showToast(
        this.settings.language === 'ar' ? `هزمت ${s.name}! (+65 XP)` : `Defeated ${s.name}! (+65 XP)`,
        'loot'
      );
      this.emitSnapshot();
    }
  }

  private damagePlayer(rawAmount: number, cause: string): void {
    if (this.mode !== 'PLAYING' || !Number.isFinite(rawAmount) || rawAmount <= 0) return;
    const p = this.player;
    if (p.invulnTimer > 0 && rawAmount >= 2) return;
    const mitigation = Math.min(0.65, this.getDefense() * 0.012);
    const mitigated = rawAmount * (1 - mitigation);
    // Preserve fractional DOT values so low per-frame damage never snaps up to 0.5/frame (30 HP/sec)
    const dmg = rawAmount >= 1 ? Math.max(0.5, mitigated) : mitigated;
    p.hp -= dmg;
    if (rawAmount >= 4) {
      p.hurtTimer = 0.22;
      p.invulnTimer = 0.55;
      this.audio.playHurt();
      this.addShake(0.14, 5.5);
      this.vfx.burst(p.x + p.width / 2, p.y + 18, ['#e04f4f', '#ff9999'], 8, 120, 4);
      this.vfx.floatText(p.x + p.width / 2, p.y - 6, `-${Math.round(dmg)}`, '#ff7b7b');
    } else if (this.hazardTickCd <= 0 && dmg >= 0.02) {
      this.hazardTickCd = 0.75;
      p.hurtTimer = 0.12;
      this.vfx.floatText(p.x + p.width / 2, p.y - 6, cause, '#fca5a5');
    }
    if (p.hp <= 0) {
      p.hp = 0;
      p.animState = 'death';
      this.deathCause = cause;
      // Preserve carried items & armor inside a persistent Death Pack so player respawns empty-handed cleanly
      const packed: (InventorySlot | null)[] = [];
      for (const sl of p.inventory) {
        if (sl && sl.count > 0) packed.push({ ...sl });
      }
      if (p.equipment.head) packed.push({ itemId: p.equipment.head, count: 1 });
      if (p.equipment.chest) packed.push({ itemId: p.equipment.chest, count: 1 });
      if (p.equipment.legs) packed.push({ itemId: p.equipment.legs, count: 1 });
      if (packed.length > 0) {
        this.deathBags.push({
          id: this.nextDeathBagId++,
          x: p.x + p.width / 2,
          y: p.y + p.height - 10,
          slots: packed.slice(0, 32),
          createdAt: Date.now(),
        });
      }
      this.flameActiveTimer = 0;
      this.audio.setFlameActive(false);
      this.mode = 'GAME_OVER';
      this.wildAiEventHook?.({ type: 'death', cause });
      this.emitSnapshot();
    }
  }

  private updateEnemies(dt: number): void {
    if (this.mp?.isConnected() && this.mode === 'PLAYING') {
      const synced: EnemyEntity[] = [];
      for (const se of this.mp.serverEnemies.values()) {
        const prev = this.enemies.find((x) => x.id === se.id);
        if (prev) {
          prev.x += (se.x - prev.x) * Math.min(1, dt * 16);
          prev.y += (se.y - prev.y) * Math.min(1, dt * 16);
          prev.vx = se.vx;
          prev.vy = se.vy;
          prev.facing = se.facing;
          prev.hp = se.hp;
          prev.animState = se.animState;
          prev.animTime = se.animTime;
          prev.hitFlash = se.hitFlash;
          prev.hurtTimer = se.hurtTimer;
          prev.deadTimer = se.deadTimer;
          prev.alerted = se.alerted;
          synced.push(prev);
        } else {
          synced.push({ ...se });
        }
      }
      this.enemies = synced;
      return;
    }
    const px = this.player.x + this.player.width / 2;
    const py = this.player.y + this.player.height / 2;
    const isNight = this.getNightDarkness() > 0.45;

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      e.animTime += dt;
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt * 5);
      if (e.hurtTimer > 0) e.hurtTimer = Math.max(0, e.hurtTimer - dt);
      if (e.attackCooldown > 0) e.attackCooldown = Math.max(0, e.attackCooldown - dt);

      if (e.deadTimer > 0) {
        e.deadTimer += dt;
        if (e.deadTimer > 0.6) this.enemies.splice(i, 1);
        continue;
      }

      const ex = e.x + e.width / 2;
      const ey = e.y + e.height / 2;
      const dist = Math.hypot(px - ex, py - ey);
      // Skip distant off-screen simulation for mobile performance
      if (dist > 1400) continue;

      const aggroRange = isNight ? 360 : 250;
      if (this.playerInBush) {
        if (dist < 28) e.alerted = true;
        else e.alerted = false;
      } else {
        if (dist < aggroRange) e.alerted = true;
        else if (dist > aggroRange * 1.45) e.alerted = false;
      }

      // Avoid entering protected claim zones weakly unless provoked
      const inClaim = this.claims.some((c) => Math.hypot(ex / TILE_SIZE - c.tx, ey / TILE_SIZE - c.ty) < c.radiusTiles * 0.5);

      if (e.hurtTimer <= 0) {
        const shouldRetreat = e.hp < e.maxHp * 0.24 && (e.kind === 'dune_scorpion' || e.kind === 'cave_crawler');
        if (shouldRetreat && dist < 240) {
          e.facing = px > ex ? -1 : 1;
          e.vx = e.facing * e.speed * 0.85;
          e.animState = 'run';
          const aheadTx = Math.floor((ex + e.facing * 22) / TILE_SIZE);
          const footTy = Math.floor((e.y + e.height - 8) / TILE_SIZE);
          if (e.onGround && TILE_META[this.getTile(aheadTx, footTy)].solid) {
            e.vy = -390;
          }
        } else if (e.alerted && !inClaim) {
          e.facing = px > ex ? 1 : -1;
          e.vx = e.facing * e.speed;
          e.animState = 'run';
          const aheadTx = Math.floor((ex + e.facing * 22) / TILE_SIZE);
          const lowSolid = TILE_META[this.getTile(aheadTx, Math.floor((e.y + e.height - 8) / TILE_SIZE))].solid;
          const highSolid = TILE_META[this.getTile(aheadTx, Math.floor((e.y + e.height - 34) / TILE_SIZE))].solid;
          const headClear = !TILE_META[this.getTile(aheadTx, Math.floor((e.y + e.height - 64) / TILE_SIZE))].solid;
          if (e.onGround && (lowSolid || highSolid) && headClear) {
            e.vy = highSolid ? -410 : -370; // hop up 1-2 tile terrain ledges
          }
        } else {
          e.patrolTimer -= dt;
          if (e.patrolTimer <= 0) {
            e.patrolTimer = 2 + Math.random() * 2.5;
            e.patrolDir = Math.random() < 0.5 ? 1 : -1;
          }
          e.facing = e.patrolDir;
          e.vx = e.patrolDir * e.speed * 0.42;
          e.animState = 'walk';
        }
      }

      e.vy = Math.min(MAX_FALL_SPEED, e.vy + GRAVITY * dt);
      this.moveWithCollisions(e, dt);

      // Check defense spikes under enemy
      if (this.getTile(Math.floor(ex / TILE_SIZE), Math.floor((e.y + e.height - 4) / TILE_SIZE)) === TileId.Spikes && e.hurtTimer <= 0) {
        this.damageEnemy(e, 12, -e.facing * 90, -130);
      }

      // Melee bite player
      if (dist < 28 && e.attackCooldown <= 0 && this.mode === 'PLAYING') {
        e.attackCooldown = 1.05;
        this.damagePlayer(e.damage, e.name);
      }
    }
  }

  private aiPlaceBaseTile(s: SurvivorEntity, tx: number, ty: number, tileId: TileId): boolean {
    if (ty < 3 || ty >= WORLD_HEIGHT - 3) return false;
    // Never build or overwrite inside another owner's claimed area
    if (this.isProtectedFrom(tx, ty, s.name)) return false;
    const cur = this.getTile(tx, ty);
    if (cur !== TileId.Air && cur !== TileId.Water && cur !== tileId) {
      if (TILE_META[cur].solid && tileId !== TileId.ClaimBeacon && tileId !== TileId.Campfire && tileId !== TileId.Workbench) {
        return false;
      }
    }
    this.setTile(tx, ty, tileId);
    if (tileId === TileId.DoorWoodClosed) {
      if (this.getTile(tx, ty - 1) === TileId.Air) this.setTile(tx, ty - 1, tileId);
    }
    if (tileId === TileId.CeilingWood && s.baseTx !== undefined && s.baseTy !== undefined) {
      for (let by = ty + 1; by < s.baseTy; by++) {
        this.setBgWall(tx, by, BgWallId.Wood);
      }
    }
    if (tileId === TileId.ClaimBeacon) {
      const hasClaim = this.claims.some((c) => c.owner === s.name);
      if (!hasClaim && !this.getPublicZoneBlockingClaim(tx, ty, 10)) {
        this.claims.push({
          id: this.nextClaimId++,
          name: `${s.name}'s Base`,
          tx,
          ty,
          radiusTiles: 10,
          owner: s.name,
          level: 1,
        });
      }
    }
    this.vfx.burst(tx * TILE_SIZE + 16, ty * TILE_SIZE + 16, ['#f5d99d', '#cbd5e1'], 6, 85, 3);
    if (Math.abs(tx * TILE_SIZE - this.player.x) < 420) {
      this.audio.playPlace(false);
    }
    return true;
  }

  private aiHash(s: SurvivorEntity, salt: number): number {
    let n = Math.imul((this.seed | 0) ^ Math.imul(s.id + 13, 374761393) ^ Math.imul((s.baseTx || 0) + 97, 668265263) ^ Math.imul(salt + 31, 2246822519), 3266489917);
    n ^= n >>> 15;
    n = Math.imul(n, 2246822519);
    n ^= n >>> 13;
    return (n >>> 0) / 4294967296;
  }

  private getAiBaseLayout(s: SurvivorEntity): {
    halfW: number;
    floors: number;
    floorH: number;
    doorSide: number;
    ladderX: number;
    tier: 'wood' | 'stone' | 'metal';
    roofStyle: 'battlements' | 'stepped' | 'watchtower';
    hasSpikesLeft: boolean;
    hasSpikesRight: boolean;
    extraStation: TileId;
  } {
    const halfW = 3 + Math.floor(this.aiHash(s, 1) * 3); // 3..5 => 7..11 tiles wide
    const floors = 1 + Math.floor(this.aiHash(s, 2) * 3); // 1..3 stories
    const floorH = 3 + (this.aiHash(s, 3) > 0.5 ? 1 : 0); // 3 or 4 tiles per story
    const doorSide = this.aiHash(s, 4) > 0.5 ? halfW : -halfW;
    const ladChoice = this.aiHash(s, 5);
    const ladderX = ladChoice < 0.33 ? -(halfW - 1) : ladChoice < 0.66 ? 0 : halfW - 1;
    const tierRoll = this.aiHash(s, 6);
    const tier: 'wood' | 'stone' | 'metal' = tierRoll < 0.42 ? 'wood' : tierRoll < 0.78 ? 'stone' : 'metal';
    const roofRoll = this.aiHash(s, 7);
    const roofStyle: 'battlements' | 'stepped' | 'watchtower' =
      roofRoll < 0.4 ? 'battlements' : roofRoll < 0.72 ? 'stepped' : 'watchtower';
    const hasSpikesLeft = this.aiHash(s, 8) > 0.4;
    const hasSpikesRight = this.aiHash(s, 9) > 0.4;
    const extraStation = this.aiHash(s, 10) > 0.5 ? TileId.Furnace : TileId.Campfire;
    return { halfW, floors, floorH, doorSide, ladderX, tier, roofStyle, hasSpikesLeft, hasSpikesRight, extraStation };
  }

  private getAiBasePlan(s: SurvivorEntity): { dx: number; dy: number; tile: TileId; costWood: number }[] {
    const L = this.getAiBaseLayout(s);
    const plan: { dx: number; dy: number; tile: TileId; costWood: number }[] = [];
    const oppSide = -L.doorSide;
    const inDir = L.doorSide > 0 ? -1 : 1;

    const foundTile = L.tier === 'metal' ? TileId.FoundationMetal : L.tier === 'stone' ? TileId.FoundationStone : TileId.FoundationWood;
    const wallTile = L.tier === 'metal' ? TileId.WallMetal : L.tier === 'stone' ? TileId.WallStone : TileId.WallWood;
    const winTile = L.tier === 'wood' ? TileId.WindowWood : TileId.WindowStone;
    const floorTile = L.tier === 'wood' ? TileId.FloorWood : TileId.FloorStone;
    const ceilTile = L.tier === 'wood' ? TileId.CeilingWood : TileId.CeilingStone;
    const doorTile = L.tier === 'metal' ? TileId.DoorMetalClosed : TileId.DoorWoodClosed;

    // 1. Claim beacon & randomized-width foundation
    plan.push({ dx: 0, dy: -1, tile: TileId.ClaimBeacon, costWood: 0 });
    for (let dx = -L.halfW; dx <= L.halfW; dx++) {
      plan.push({ dx, dy: 0, tile: foundTile, costWood: 1 });
    }

    const totalH = L.floors * L.floorH;
    // 2. Ground floor walls & doorway
    for (let dy = -L.floorH; dy <= -1; dy++) {
      const isWin = dy === -2 && this.aiHash(s, 20 - dy) > 0.25;
      plan.push({ dx: oppSide, dy, tile: isWin ? winTile : wallTile, costWood: 1 });
      if (dy === -1) {
        plan.push({ dx: L.doorSide, dy, tile: doorTile, costWood: 2 });
      } else if (dy <= -3) {
        plan.push({ dx: L.doorSide, dy, tile: wallTile, costWood: 1 });
      }
    }

    // 3. Intermediate floors, ladders & upper story walls
    for (let fl = 1; fl < L.floors; fl++) {
      const slabDy = -fl * L.floorH - 1;
      for (let dx = -L.halfW + 1; dx <= L.halfW - 1; dx++) {
        plan.push({ dx, dy: slabDy, tile: dx === L.ladderX ? TileId.Platform : floorTile, costWood: 1 });
      }
      for (let ld = slabDy + 1; ld <= slabDy + L.floorH; ld++) {
        plan.push({ dx: L.ladderX, dy: ld, tile: TileId.Ladder, costWood: 1 });
      }
      const topDy = -(fl + 1) * L.floorH - 1;
      for (let dy = topDy + 1; dy <= slabDy; dy++) {
        const isWin = dy === slabDy - 2 && this.aiHash(s, 40 + fl * 5 - dy) > 0.3;
        plan.push({ dx: oppSide, dy, tile: isWin ? winTile : wallTile, costWood: 1 });
        plan.push({ dx: L.doorSide, dy, tile: isWin ? winTile : wallTile, costWood: 1 });
      }
    }

    // 4. Roof slab & randomized roof silhouette
    const roofDy = -(totalH + L.floors);
    for (let dx = -L.halfW; dx <= L.halfW; dx++) {
      plan.push({ dx, dy: roofDy, tile: ceilTile, costWood: 1 });
    }
    if (L.roofStyle === 'battlements') {
      for (let dx = -L.halfW; dx <= L.halfW; dx += 2) {
        plan.push({ dx, dy: roofDy - 1, tile: wallTile, costWood: 1 });
      }
      plan.push({ dx: 0, dy: roofDy - 1, tile: TileId.Torch, costWood: 1 });
    } else if (L.roofStyle === 'stepped') {
      for (let dx = -L.halfW + 1; dx <= L.halfW - 1; dx++) {
        plan.push({ dx, dy: roofDy - 1, tile: wallTile, costWood: 1 });
      }
      for (let dx = -L.halfW + 2; dx <= L.halfW - 2; dx++) {
        plan.push({ dx, dy: roofDy - 2, tile: ceilTile, costWood: 1 });
      }
      plan.push({ dx: 0, dy: roofDy - 3, tile: TileId.Torch, costWood: 1 });
    } else {
      // Corner watchtower turret on top of roof
      const wtX = oppSide;
      const wtIn = wtX > 0 ? wtX - 2 : wtX + 2;
      const minW = Math.min(wtX, wtIn);
      const maxW = Math.max(wtX, wtIn);
      for (let y = roofDy - 3; y <= roofDy - 1; y++) {
        plan.push({ dx: minW, dy: y, tile: y === roofDy - 2 ? winTile : wallTile, costWood: 1 });
        plan.push({ dx: maxW, dy: y, tile: y === roofDy - 2 ? winTile : wallTile, costWood: 1 });
      }
      for (let dx = minW; dx <= maxW; dx++) {
        plan.push({ dx, dy: roofDy - 4, tile: ceilTile, costWood: 1 });
      }
      plan.push({ dx: Math.round((minW + maxW) / 2), dy: roofDy - 5, tile: TileId.Torch, costWood: 1 });
    }

    // 5. Interior stations & exterior defensive spikes
    const wbDx = oppSide + inDir * -1;
    if (Math.abs(wbDx) < L.halfW && wbDx !== 0) {
      plan.push({ dx: wbDx, dy: -1, tile: TileId.Workbench, costWood: 5 });
    }
    const stDx = L.doorSide + inDir * 2;
    if (Math.abs(stDx) < L.halfW && stDx !== 0 && stDx !== wbDx) {
      plan.push({ dx: stDx, dy: -1, tile: L.extraStation, costWood: 4 });
    }
    plan.push({ dx: 0, dy: -L.floorH, tile: TileId.Torch, costWood: 1 });
    if (L.hasSpikesLeft) plan.push({ dx: -L.halfW - 1, dy: -1, tile: TileId.Spikes, costWood: 2 });
    if (L.hasSpikesRight) plan.push({ dx: L.halfW + 1, dy: -1, tile: TileId.Spikes, costWood: 2 });
    return plan;
  }

  private bootstrapAiStarterBases(): void {
    // Disabled: Fake simulated player bases are removed
  }

  private hasLineOfSight(x1: number, y1: number, x2: number, y2: number): boolean {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    if (dist < 14) return true;
    const steps = Math.ceil(dist / 10);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = x1 + dx * t;
      const sy = y1 + dy * t;
      const tx = Math.floor(sx / TILE_SIZE);
      const ty = Math.floor(sy / TILE_SIZE);
      if (ty < 0 || ty >= WORLD_HEIGHT) continue;
      if (this.isRoomSealTile(this.getTile(tx, ty))) return false;
    }
    return true;
  }

  private updateSurvivors(dt: number): void {
    const p = this.player;
    const pCx = p.x + p.width / 2;
    const pCy = p.y + p.height / 2;

    for (const s of this.survivors) {
      // Authentic NPCs only: ignore any non-Tunnel-Guard simulated bots
      if (s.role !== 'Tunnel Guard') continue;
      if ((s.deadTimer || 0) > 0) continue;
      // Ensure defaults for older saved worlds
      if (s.baseTx === undefined) {
        s.baseTx = Math.floor(s.homeX / TILE_SIZE);
        s.baseTy = this.getSurfaceY(s.baseTx) || Math.floor(s.y / TILE_SIZE) + 2;
      }
      if (s.wood === undefined) s.wood = 10;
      if (s.stone === undefined) s.stone = 4;
      if (s.iron === undefined) s.iron = 0;
      if (s.buildStage === undefined) s.buildStage = 0;
      if (s.upgradeStage === undefined) s.upgradeStage = 0;
      if (s.buildTimer === undefined) s.buildTimer = 2;
      if (s.gatherTimer === undefined) s.gatherTimer = 1;
      if (s.attackCooldown === undefined) s.attackCooldown = 0;
      if (s.hurtTimer === undefined) s.hurtTimer = 0;
      if (s.hitFlash === undefined) s.hitFlash = 0;
      if (s.deadTimer === undefined) s.deadTimer = 0;
      if (s.damage === undefined) s.damage = s.alwaysHostile ? 14 : 11;

      if (s.deadTimer > 0) {
        s.deadTimer -= dt;
        if (s.deadTimer <= 0) {
          // Respawn AI survivor in a clearing near the player's current infinite region
          const ptx = Math.floor(pCx / TILE_SIZE);
          const dir = Math.random() < 0.5 ? -1 : 1;
          const newTx = ptx + dir * (28 + Math.floor(Math.random() * 48));
          s.baseTx = newTx;
          s.baseTy = this.getSurfaceY(newTx);
          s.homeX = newTx * TILE_SIZE;
          s.x = newTx * TILE_SIZE;
          s.y = (s.baseTy - 2) * TILE_SIZE;
          s.vx = 0;
          s.vy = 0;
          s.hp = s.maxHp;
          s.wood = 12;
          s.stone = 6;
          s.iron = 2;
          s.buildStage = 0;
          s.upgradeStage = 0;
          s.aggro = false;
          s.deadTimer = 0;
          this.claims = this.claims.filter((c) => c.owner !== s.name);
        }
        continue;
      }

      s.animTime += dt;
      s.hurtTimer = Math.max(0, s.hurtTimer - dt);
      s.hitFlash = Math.max(0, s.hitFlash - dt * 4.5);
      s.attackCooldown = Math.max(0, s.attackCooldown - dt);
      s.buildTimer = Math.max(0, s.buildTimer - dt);
      s.gatherTimer = Math.max(0, s.gatherTimer - dt);
      const healCd = Math.max(0, (this.survivorHealCd.get(s.id) || 0) - dt);
      this.survivorHealCd.set(s.id, healCd);

      let ai = this.survivorCombatAi.get(s.id);
      if (!ai) {
        ai = { dodgeCd: 0, dodgeTimer: 0, dodgeDir: 1, coverTimer: 0 };
        this.survivorCombatAi.set(s.id, ai);
      }
      ai.dodgeCd = Math.max(0, ai.dodgeCd - dt);
      ai.dodgeTimer = Math.max(0, ai.dodgeTimer - dt);
      ai.coverTimer = Math.max(0, ai.coverTimer - dt);

      const sCx = s.x + 11;
      const sCy = s.y + 22;
      const distPlayer = Math.hypot(pCx - sCx, pCy - sCy);
      const isHostile = !!s.aggro || !!s.alwaysHostile;

      // Defensive AI also aggros if player stands right inside their claimed base
      if (!s.aggro && !s.alwaysHostile) {
        const ownClaim = this.claims.find((c) => c.owner === s.name);
        if (ownClaim && Math.abs(Math.floor(pCx / TILE_SIZE) - ownClaim.tx) <= 4 && Math.abs(pCy - sCy) < 120) {
          s.aggro = true;
        }
      }

      // Drop aggro if player runs far away (only for non-alwaysHostile)
      if (s.aggro && !s.alwaysHostile && distPlayer > 620) {
        s.aggro = false;
      }

      const baseX = s.baseTx * TILE_SIZE;
      const baseTy = s.baseTy ?? this.getSurfaceY(s.baseTx);
      const plan = this.getAiBasePlan(s);
      const prevX = s.x;

      if (s.hurtTimer > 0) {
        s.animState = 'hurt';
        s.vx *= 0.88;
      } else if (!isHostile && s.hp < s.maxHp * 0.55 && healCd <= 0) {
        s.hp = Math.min(s.maxHp, s.hp + 12);
        this.survivorHealCd.set(s.id, 12);
        s.animState = 'heal';
        s.vx = 0;
        this.vfx.burst(sCx, s.y + 18, ['#6ee7b7', '#ffffff'], 6, 80, 3);
      } else if (isHostile && distPlayer < 360 && (!this.playerInBush || distPlayer < 32) && this.mode === 'PLAYING') {
        // ---- TACTICAL COMBAT STATE: Wall Line-of-Sight, Evasive Dodging, Cover & Peek ----
        s.aiState = 'attack';
        const dx = pCx - sCx;
        const dy = pCy - sCy;
        s.facing = dx >= 0 ? 1 : -1;
        const hasSight = !this.playerInBush && this.hasLineOfSight(sCx, s.y + 14, pCx, p.y + 18);
        const isRanged =
          s.weaponSprite.includes('bow') ||
          s.weaponSprite.includes('rifle') ||
          s.weaponSprite.includes('smg') ||
          s.weaponSprite.includes('shotgun');

        // 1. Detect incoming projectiles or player melee/shot & dodge reactively
        if (ai.dodgeCd <= 0 && ai.dodgeTimer <= 0) {
          let threatDir = 0;
          for (const pr of this.projectiles) {
            if (!pr.fromPlayer) continue;
            const dProj = Math.hypot(sCx - pr.x, sCy - pr.y);
            if (dProj > 220) continue;
            const dot = (sCx - pr.x) * pr.vx + (sCy - pr.y) * pr.vy;
            if (dot <= 0) continue;
            const speed = Math.max(1, Math.hypot(pr.vx, pr.vy));
            const perp = Math.abs((sCx - pr.x) * pr.vy - (sCy - pr.y) * pr.vx) / speed;
            if (perp < 44) {
              threatDir = pr.x < sCx ? 1 : -1;
              break;
            }
          }
          if (
            threatDir === 0 &&
            hasSight &&
            p.actionTimer > 0 &&
            distPlayer < 135 &&
            (sCx - pCx) * p.facing > 0 &&
            (p.actionType === 'melee' || p.actionType === 'gun' || p.actionType === 'bow' || p.actionType === 'throw')
          ) {
            threatDir = sCx >= pCx ? 1 : -1;
          }
          if (threatDir !== 0) {
            // Check if wall blocks preferred dodge direction; flip if needed
            const testTx = Math.floor((sCx + threatDir * 24) / TILE_SIZE);
            const bodyTy = Math.floor((s.y + 22) / TILE_SIZE);
            if (this.isRoomSealTile(this.getTile(testTx, bodyTy))) {
              threatDir = -threatDir;
            }
            ai.dodgeDir = threatDir > 0 ? 1 : -1;
            ai.dodgeTimer = 0.34;
            ai.dodgeCd = 1.6;
            if (s.onGround) s.vy = -345;
            this.vfx.burst(sCx, s.y + 38, ['#cbd5e1', '#94a3b8'], 4, 70, 2.5);
          }
        }

        if (!hasSight) {
          // Wall / closed door blocks sight: NEVER fire or melee into a wall!
          // Heal behind cover if hurt, or peek cautiously / retreat toward base cover.
          if (s.hp < s.maxHp * 0.72 && healCd <= 0) {
            s.hp = Math.min(s.maxHp, s.hp + 12);
            this.survivorHealCd.set(s.id, 11);
            s.animState = 'heal';
            s.vx = 0;
            this.vfx.burst(sCx, s.y + 18, ['#6ee7b7', '#ffffff'], 6, 80, 3);
          } else {
            const distFromBase = Math.abs(sCx - baseX);
            if (s.hp < s.maxHp * 0.45 && distFromBase > 42) {
              // Retreat inside / behind base cover
              s.facing = baseX >= s.x ? 1 : -1;
              s.vx = s.facing * 84;
              s.animState = 'walk';
            } else if (distFromBase < 90 && distPlayer < 220) {
              // Wait safely behind own walls/doorway rather than rushing blindly
              s.vx = 0;
              s.animState = 'idle';
            } else {
              // Reposition slightly around terrain obstacle
              const stepDir = Math.sin(this.animClock * 1.4 + s.id) >= 0 ? s.facing : (-s.facing as 1 | -1);
              s.vx = stepDir * 48;
              s.animState = 'walk';
            }
          }
        } else if (ai.dodgeTimer > 0) {
          // Active evasive dodge dash
          s.vx = ai.dodgeDir * 195;
          s.animState = 'run';
        } else {
          // Clear line of sight: tactical spacing + cover-and-peek between bursts
          const desiredDist = isRanged ? 185 : 46;
          if (ai.coverTimer > 0) {
            // Briefly pull back toward cover/safer distance after shooting or when wounded
            const retreatDir = Math.abs(sCx - baseX) < 260 ? (baseX >= s.x ? 1 : -1) : (-s.facing as 1 | -1);
            s.vx = retreatDir * 95;
            s.animState = 'walk';
          } else if (Math.abs(dx) > desiredDist) {
            s.vx = s.facing * (s.alwaysHostile ? 105 : 92);
            s.animState = 'run';
          } else if (isRanged && Math.abs(dx) < 95) {
            s.vx = -s.facing * 78;
            s.animState = 'walk';
          } else {
            s.vx = 0;
            s.animState = 'idle';
          }

          if (s.attackCooldown <= 0) {
            if (isRanged && distPlayer < 340) {
              const isGun =
                s.weaponSprite.includes('rifle') ||
                s.weaponSprite.includes('smg') ||
                s.weaponSprite.includes('shotgun');
              const ang = Math.atan2(dy - 4, dx);
              const spd = isGun ? 760 : 520;
              this.projectiles.push({
                id: this.nextProjId++,
                kind: isGun ? 'bullet' : 'arrow',
                x: sCx + Math.cos(ang) * 16,
                y: s.y + 16,
                vx: Math.cos(ang) * spd,
                vy: isGun ? Math.sin(ang) * spd : Math.sin(ang) * spd - 26,
                damage: s.damage,
                life: isGun ? 1.0 : 1.8,
                fromPlayer: false,
                rotation: ang,
                radius: isGun ? 4 : 5,
              });
              s.animState = isGun ? 'gun' : 'bow';
              s.attackCooldown = isGun ? 1.1 : 1.3;
              ai.coverTimer = s.hp < s.maxHp * 0.5 ? 0.65 : 0.36;
              if (isGun) {
                this.flashes.push({ x: sCx, y: s.y + 16, radius: 100, r: 255, g: 210, b: 120, life: 0, maxLife: 0.08 });
                this.audio.playGun();
              } else {
                this.audio.playBow();
              }
            } else if (distPlayer < 62) {
              s.animState = 'melee';
              s.attackCooldown = 0.88;
              ai.coverTimer = 0.28;
              this.audio.playSwing();
              this.damagePlayer(s.damage, s.name);
            }
          }
        }
      } else if (s.buildStage < plan.length && s.wood >= plan[s.buildStage].costWood) {
        // ---- BUILD STATE: return to baseTx and place next blueprint tile ----
        s.aiState = 'build';
        const step = plan[s.buildStage];
        const targetTx = s.baseTx + step.dx;
        const targetTy = baseTy + step.dy;
        const dx = targetTx * TILE_SIZE - s.x;

        if (Math.abs(dx) > 54) {
          s.facing = dx > 0 ? 1 : -1;
          s.vx = s.facing * 78;
          s.animState = 'walk';
        } else {
          s.vx = 0;
          s.facing = targetTx * TILE_SIZE >= s.x ? 1 : -1;
          s.animState = 'build';
          if (s.buildTimer <= 0) {
            this.aiPlaceBaseTile(s, targetTx, targetTy, step.tile);
            s.wood = Math.max(0, s.wood - step.costWood);
            s.buildStage++;
            s.buildTimer = 2.0 + Math.random() * 1.4;
          }
        }
      } else if (s.buildStage >= plan.length && (s.stone >= 4 || s.iron >= 4)) {
        // ---- UPGRADE STATE: upgrade wood → stone → brick → metal ----
        s.aiState = 'upgrade';
        const dx = baseX - s.x;
        if (Math.abs(dx) > 64) {
          s.facing = dx > 0 ? 1 : -1;
          s.vx = s.facing * 72;
          s.animState = 'walk';
        } else {
          s.vx = 0;
          s.animState = 'build';
          if (s.buildTimer <= 0) {
            let upgraded = false;
            for (const step of plan) {
              const tx = s.baseTx + step.dx;
              const ty = baseTy + step.dy;
              if (this.isProtectedFrom(tx, ty, s.name)) continue;
              const cur = this.getTile(tx, ty);
              const next = TILE_META[cur]?.upgradesTo;
              if (!next) continue;
              const needsIron = next === TileId.FoundationMetal || next === TileId.WallMetal;
              if (needsIron && s.iron >= 4) {
                s.iron -= 4;
                if (this.isDoorTile(cur)) {
                  let minY = ty;
                  while (minY > 0 && this.getTile(tx, minY - 1) === cur) minY--;
                  let maxY = ty;
                  while (maxY < WORLD_HEIGHT - 1 && this.getTile(tx, maxY + 1) === cur) maxY++;
                  for (let y = minY; y <= maxY; y++) this.setTile(tx, y, next);
                } else {
                  this.setTile(tx, ty, next);
                }
                upgraded = true;
              } else if (!needsIron && s.stone >= 4) {
                s.stone -= 4;
                this.setTile(tx, ty, next);
                upgraded = true;
              }
              if (upgraded) {
                s.upgradeStage++;
                this.vfx.burst(tx * TILE_SIZE + 16, ty * TILE_SIZE + 16, ['#ffe494', '#cbd5e1'], 8, 95, 3.5);
                if (Math.abs(tx * TILE_SIZE - p.x) < 420) this.audio.playPlace(true);
                break;
              }
            }
            s.buildTimer = upgraded ? 2.6 + Math.random() * 1.6 : 4.0;
            if (!upgraded) {
              s.stone = Math.min(s.stone, 2);
              s.iron = Math.min(s.iron, 2);
            }
          }
        }
      } else {
        // ---- ROAM & GATHER STATE: actively roam outside base (200-650px), chop real trees, mine real ore rocks ----
        let roam = this.survivorRoamState.get(s.id);
        if (!roam) {
          roam = { timer: 6 + (s.id % 4) * 3, targetTx: s.baseTx + (s.id % 2 === 0 ? 16 : -16), active: false };
          this.survivorRoamState.set(s.id, roam);
        }
        roam.timer -= dt;
        if (roam.timer <= 0) {
          roam.active = !roam.active;
          if (roam.active) {
            const roamDir = Math.random() < 0.5 ? 1 : -1;
            const roamDist = 10 + Math.floor(Math.random() * 14);
            roam.targetTx = s.baseTx + roamDir * roamDist;
            roam.timer = 11 + Math.random() * 8;
          } else {
            roam.targetTx = s.baseTx;
            roam.timer = 8 + Math.random() * 6;
          }
        }

        if (roam.active) {
          s.aiState = 'roam';
          const roamTargetX = roam.targetTx * TILE_SIZE;
          const dx = roamTargetX - s.x;
          if (Math.abs(dx) > 28) {
            s.facing = dx > 0 ? 1 : -1;
            s.vx = s.facing * 88;
            s.animState = 'walk';
          } else {
            roam.active = false;
            roam.timer = 6 + Math.random() * 5;
            s.vx = 0;
            s.animState = 'idle';
          }
        } else {
          s.aiState = 'gather';
          let bestProp: WorldProp | null = null;
          let bestDist = 99999;
          this.ensurePropsSpatialIndex();
          const sBaseCx = this.chunkCoord(s.baseTx);
          for (let cx = sBaseCx - 1; cx <= sBaseCx + 1; cx++) {
            const bucket = this.propsByChunk.get(cx);
            if (!bucket) continue;
            for (let i = 0; i < bucket.length; i++) {
              const pr = bucket[i];
              if (Math.abs(pr.tx - s.baseTx) > 24) continue;
              const useful =
                pr.kind.includes('tree') ||
                pr.kind.includes('ore_node') ||
                pr.kind.includes('rock') ||
                pr.kind === 'fallen_log';
              if (!useful) continue;
              const d = Math.abs(pr.tx * TILE_SIZE - s.x);
              if (d < bestDist) {
                bestDist = d;
                bestProp = pr;
              }
            }
          }

          const targetX = bestProp ? bestProp.tx * TILE_SIZE : baseX + Math.sin(this.animClock * 0.4 + s.id) * 200;
          const dx = targetX - s.x;

          if (Math.abs(dx) > 36) {
            s.facing = dx > 0 ? 1 : -1;
            s.vx = s.facing * 78;
            s.animState = 'walk';
          } else {
            s.vx = 0;
            s.facing = dx >= 0 ? 1 : -1;
            s.animState = bestProp?.kind.includes('tree') || bestProp?.kind === 'fallen_log' ? 'chop' : 'mine';
            if (s.gatherTimer <= 0) {
              if (bestProp) {
                bestProp.hitShake = 0.9;
                bestProp.hp -= 14;
                if (bestProp.kind.includes('tree') || bestProp.kind === 'fallen_log') {
                  s.wood += 4;
                  this.vfx.burst(bestProp.tx * TILE_SIZE + 16, s.y + 10, ['#7c4e2a', '#4d8739'], 5, 95, 3);
                  if (bestProp.hp <= 0) {
                    const idx = this.props.indexOf(bestProp);
                    if (idx >= 0) {
                      this.props.splice(idx, 1);
                      this.queuePropRespawn(bestProp);
                    }
                    s.wood += 8;
                  }
                } else {
                  s.stone += 4;
                  if (bestProp.kind.includes('ore_node')) s.iron += 3;
                  this.vfx.burst(bestProp.tx * TILE_SIZE + 16, s.y + 20, ['#87939e', '#cbd5e1', '#e6b83c'], 5, 90, 3);
                  if (bestProp.hp <= 0) {
                    const idx = this.props.indexOf(bestProp);
                    if (idx >= 0) {
                      this.props.splice(idx, 1);
                      this.queuePropRespawn(bestProp);
                    }
                    s.stone += 6;
                    s.iron += 4;
                  }
                }
              } else {
                // No prop left nearby — trigger outward roam to farm further afield!
                roam.active = true;
                roam.targetTx = s.baseTx + (Math.random() < 0.5 ? 20 : -20);
                roam.timer = 12;
              }
              s.gatherTimer = 1.4 + Math.random() * 0.9;
            }
          }
        }
      }

      // Auto-open own doorway if blocking horizontal movement (and schedule immediate auto-close behind AI)
      if (Math.abs(s.vx) > 10) {
        const checkTx = Math.floor((s.x + (s.vx > 0 ? 24 : -2)) / TILE_SIZE);
        const checkTy = Math.floor((s.y + 22) / TILE_SIZE);
        const frontTile = this.getTile(checkTx, checkTy);
        if ((frontTile === TileId.DoorWoodClosed || frontTile === TileId.DoorMetalClosed) && !this.isProtectedFrom(checkTx, checkTy, s.name)) {
          const openId = frontTile === TileId.DoorWoodClosed ? TileId.DoorWoodOpen : TileId.DoorMetalOpen;
          let minY = checkTy;
          while (minY > 0 && this.getTile(checkTx, minY - 1) === frontTile) minY--;
          let maxY = checkTy;
          while (maxY < WORLD_HEIGHT - 1 && this.getTile(checkTx, maxY + 1) === frontTile) maxY++;
          for (let y = minY; y <= maxY; y++) this.setTile(checkTx, y, openId);
          this.aiDoorCloseTimers.set(`${checkTx},${maxY}`, 0.48);
        }
      }

      s.vy = Math.min(MAX_FALL_SPEED, s.vy + GRAVITY * dt);
      const ent = { x: s.x, y: s.y, vx: s.vx, vy: s.vy, width: 22, height: 44, onGround: s.onGround };
      this.moveWithCollisions(ent, dt);

      // Smart hop over 1-2 block obstacles while moving
      if (Math.abs(s.vx) > 20 && Math.abs(ent.x - prevX) < 0.3 && ent.onGround) {
        ent.vy = -425;
      }

      s.x = ent.x;
      s.y = ent.y;
      s.vy = ent.vy;
      s.onGround = ent.onGround;
    }

    // Auto-close AI base doors cleanly once AI steps clear of doorway so rival players cannot slip inside
    for (const [doorKey, rem] of this.aiDoorCloseTimers.entries()) {
      const nextRem = rem - dt;
      const comma = doorKey.indexOf(',');
      const tx = parseInt(doorKey.slice(0, comma), 10);
      const maxY = parseInt(doorKey.slice(comma + 1), 10);
      const cur = this.getTile(tx, maxY);
      if (cur !== TileId.DoorWoodOpen && cur !== TileId.DoorMetalOpen) {
        this.aiDoorCloseTimers.delete(doorKey);
        continue;
      }
      if (nextRem > 0) {
        this.aiDoorCloseTimers.set(doorKey, nextRem);
        continue;
      }
      const doorLeft = tx * TILE_SIZE;
      const doorRight = (tx + 1) * TILE_SIZE;
      const survivorInDoor = this.survivors.some(
        (sv) => (sv.deadTimer || 0) <= 0 && sv.x + 22 > doorLeft - 4 && sv.x < doorRight + 4
      );
      if (survivorInDoor) {
        this.aiDoorCloseTimers.set(doorKey, 0.22);
        continue;
      }
      let minY = maxY;
      while (minY > 0 && this.getTile(tx, minY - 1) === cur) minY--;
      // Gently push player outside doorway if trying to squeeze through a rival AI door as it locks
      const rivalClaim = this.isProtectedFrom(tx, maxY, 'Ranger (You)');
      if (rivalClaim) {
        const doorTop = minY * TILE_SIZE;
        const doorBot = (maxY + 1) * TILE_SIZE;
        if (p.x < doorRight && p.x + p.width > doorLeft && p.y < doorBot && p.y + p.height > doorTop) {
          const outSide = tx >= rivalClaim.tx ? 1 : -1;
          p.x = outSide > 0 ? doorRight + 2 : doorLeft - p.width - 2;
          p.vx = outSide * 60;
        }
      }
      const closedId = cur === TileId.DoorWoodOpen ? TileId.DoorWoodClosed : TileId.DoorMetalClosed;
      for (let y = minY; y <= maxY; y++) {
        this.setTile(tx, y, closedId);
      }
      this.aiDoorCloseTimers.delete(doorKey);
    }
  }

  private updateTurrets(dt: number): void {
    const ptx = Math.floor(this.player.x / TILE_SIZE);
    const pty = Math.floor(this.player.y / TILE_SIZE);
    for (let y = Math.max(1, pty - 20); y < Math.min(WORLD_HEIGHT - 1, pty + 20); y++) {
      for (let x = ptx - 24; x <= ptx + 24; x++) {
        if (this.getTile(x, y) !== TileId.Turret) continue;
        const key = this.tileKey(x, y);
        const cd = (this.turretCooldown.get(key) || 0) - dt;
        if (cd > 0) {
          this.turretCooldown.set(key, cd);
          continue;
        }
        const tx = x * TILE_SIZE + 16;
        const ty = y * TILE_SIZE + 14;
        const targetEnemy = this.enemies.find(
          (e) => e.deadTimer === 0 && Math.hypot(e.x + e.width / 2 - tx, e.y + e.height / 2 - ty) < 280
        );
        const targetAi = !targetEnemy
          ? this.survivors.find(
              (s) => (s.deadTimer || 0) <= 0 && (s.aggro || s.alwaysHostile) && Math.hypot(s.x + 11 - tx, s.y + 22 - ty) < 280
            )
          : undefined;
        const target = targetEnemy
          ? { x: targetEnemy.x + targetEnemy.width / 2, y: targetEnemy.y + targetEnemy.height / 2 }
          : targetAi
          ? { x: targetAi.x + 11, y: targetAi.y + 22 }
          : null;
        if (target) {
          this.turretCooldown.set(key, 0.72);
          const ang = Math.atan2(target.y - ty, target.x - tx);
          this.projectiles.push({
            id: this.nextProjId++,
            kind: 'turret_bolt',
            x: tx,
            y: ty,
            vx: Math.cos(ang) * 680,
            vy: Math.sin(ang) * 680,
            damage: 22,
            life: 0.9,
            fromPlayer: true,
            rotation: ang,
            radius: 4,
          });
          this.flashes.push({ x: tx, y: ty, radius: 75, r: 255, g: 130, b: 90, life: 0, maxLife: 0.08 });
        }
      }
    }
  }

  private updateProjectiles(dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;

      if (pr.kind === 'satchel' || pr.kind === 'c4') {
        if (pr.stuck) {
          if (pr.kind === 'satchel' && Math.random() < 0.45) {
            this.vfx.burst(pr.x, pr.y - 7, ['#ff8c2e', '#fff08a'], 1, 45, 2, 120, 'spark');
          }
          if (pr.life <= 0) {
            this.detonate(pr.x, pr.y, pr.damage, pr.raidPower || 0, pr.blastRadius || 2.1, true);
            this.projectiles.splice(i, 1);
          }
          continue;
        }
        pr.vy += 700 * dt;
        pr.rotation += dt * 7;
        const nx = pr.x + pr.vx * dt;
        const ny = pr.y + pr.vy * dt;
        const hitTile = TILE_META[this.getTile(Math.floor(nx / TILE_SIZE), Math.floor(ny / TILE_SIZE))].solid;
        if (hitTile) {
          pr.stuck = true;
          pr.vx = 0;
          pr.vy = 0;
          pr.rotation = 0;
          this.vfx.burst(pr.x, pr.y, ['#d9b88c', '#cbd5e1'], 3, 45, 2);
        } else {
          pr.x = nx;
          pr.y = ny;
        }
        if (pr.life <= 0) {
          this.detonate(pr.x, pr.y, pr.damage, pr.raidPower || 0, pr.blastRadius || 2.1, true);
          this.projectiles.splice(i, 1);
        }
        continue;
      }

      if (pr.kind === 'arrow') pr.vy += 290 * dt;
      else if (pr.kind === 'bolt') pr.vy += 95 * dt;
      if (pr.kind === 'grenade' || pr.kind === 'launcher_grenade') {
        pr.vy += 760 * dt;
        pr.rotation += dt * 8;
      } else if (pr.kind === 'flame') {
        pr.vy -= 48 * dt;
        pr.vx *= Math.max(0.85, 1 - dt * 2.2);
        pr.rotation = Math.atan2(pr.vy, pr.vx);
      } else {
        pr.rotation = Math.atan2(pr.vy, pr.vx);
      }

      pr.prevX = pr.x;
      pr.prevY = pr.y;
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;

      if (pr.kind === 'rocket') {
        // Thick rocket smoke & bright ember tail
        if (Math.random() < 0.9) {
          this.vfx.emit(pr.x - Math.cos(pr.rotation) * 10, pr.y - Math.sin(pr.rotation) * 10, (Math.random() - 0.5) * 28, (Math.random() - 0.5) * 28, Math.random() < 0.4 ? '#ffaa2b' : 'rgba(220,226,232,0.58)', 4.5, 0.38, -14, 'circle');
        }
        const hitT = this.getTile(Math.floor(pr.x / TILE_SIZE), Math.floor(pr.y / TILE_SIZE));
        let impact = TILE_META[hitT].solid;
        if (!impact && pr.fromPlayer) {
          for (const e of this.enemies) {
            if (e.deadTimer === 0 && pr.x >= e.x - 4 && pr.x <= e.x + e.width + 4 && pr.y >= e.y - 4 && pr.y <= e.y + e.height + 4) { impact = true; break; }
          }
        }
        if (!impact && pr.fromPlayer) {
          for (const s of this.survivors) {
            if ((s.deadTimer || 0) === 0 && pr.x >= s.x - 4 && pr.x <= s.x + 26 && pr.y >= s.y - 4 && pr.y <= s.y + 48) { impact = true; break; }
          }
        }
        if (!impact && pr.fromPlayer) {
          for (const w of this.wildlife) {
            if (pr.x >= w.x - 4 && pr.x <= w.x + w.width + 4 && pr.y >= w.y - 4 && pr.y <= w.y + w.height + 4) { impact = true; break; }
          }
        }
        if (!impact && pr.fromPlayer) {
          for (const h of this.helicopters) {
            if (h.deadTimer <= 0 && pr.x >= h.x - 56 && pr.x <= h.x + 56 && pr.y >= h.y - 24 && pr.y <= h.y + 24) { impact = true; break; }
          }
        }
        if (!impact && pr.fromPlayer) {
          for (const t of this.tanks) {
            if (t.deadTimer <= 0 && pr.x >= t.x - 46 && pr.x <= t.x + 46 && pr.y >= t.y - 42 && pr.y <= t.y + 4) { impact = true; break; }
          }
        }
        if (!impact && !pr.fromPlayer) {
          const p = this.player;
          if (pr.x >= p.x - 4 && pr.x <= p.x + p.width + 4 && pr.y >= p.y - 4 && pr.y <= p.y + p.height + 4) {
            this.damagePlayer(pr.damage, 'Battle Tank');
            impact = true;
          }
        }
        if (impact || pr.life <= 0) {
          this.detonate(pr.x, pr.y, pr.damage, pr.raidPower || 145, pr.blastRadius || 2.9, true);
          this.projectiles.splice(i, 1);
        }
        continue;
      }

      if (pr.kind === 'launcher_grenade') {
        const hitT = this.getTile(Math.floor(pr.x / TILE_SIZE), Math.floor(pr.y / TILE_SIZE));
        let impact = TILE_META[hitT].solid;
        if (!impact && pr.fromPlayer) {
          for (const e of this.enemies) {
            if (e.deadTimer === 0 && pr.x >= e.x && pr.x <= e.x + e.width && pr.y >= e.y && pr.y <= e.y + e.height) { impact = true; break; }
          }
        }
        if (!impact && pr.fromPlayer) {
          for (const s of this.survivors) {
            if ((s.deadTimer || 0) === 0 && pr.x >= s.x && pr.x <= s.x + 22 && pr.y >= s.y && pr.y <= s.y + 44) { impact = true; break; }
          }
        }
        if (!impact && pr.fromPlayer) {
          for (const h of this.helicopters) {
            if (h.deadTimer <= 0 && pr.x >= h.x - 56 && pr.x <= h.x + 56 && pr.y >= h.y - 24 && pr.y <= h.y + 24) { impact = true; break; }
          }
        }
        if (!impact && pr.fromPlayer) {
          for (const t of this.tanks) {
            if (t.deadTimer <= 0 && pr.x >= t.x - 46 && pr.x <= t.x + 46 && pr.y >= t.y - 42 && pr.y <= t.y + 4) { impact = true; break; }
          }
        }
        if (!impact && !pr.fromPlayer) {
          const p = this.player;
          if (pr.x >= p.x - 4 && pr.x <= p.x + p.width + 4 && pr.y >= p.y - 4 && pr.y <= p.y + p.height + 4) {
            impact = true;
          }
        }
        if (impact || pr.life <= 0) {
          if (!pr.fromPlayer) {
            const p = this.player;
            const d = Math.hypot(p.x + p.width / 2 - pr.x, p.y + p.height / 2 - pr.y);
            if (d < 110) this.damagePlayer(pr.damage * (1 - d / 140), 'Battle Tank');
          }
          this.detonate(pr.x, pr.y, pr.damage, pr.fromPlayer ? pr.raidPower || 92 : 0, pr.blastRadius || 2.4, !!pr.fromPlayer);
          this.projectiles.splice(i, 1);
        }
        continue;
      }

      if (pr.kind === 'flame') {
        const lifeFrac = Math.max(0, pr.life / (pr.maxLife || 0.5));
        const coneR = 16 + (1 - lifeFrac) * 20;
        const ftx = Math.floor(pr.x / TILE_SIZE);
        const fty = Math.floor(pr.y / TILE_SIZE);
        const hitT = this.getTile(ftx, fty);
        if (this.isFlammableWoodTile(hitT)) {
          this.igniteWoodTile(ftx, fty, 14);
        }
        if (hitT === TileId.Water) {
          // Steam hiss off water surface
          this.vfx.emit(pr.x, pr.y, (Math.random() - 0.5) * 28, -36 - Math.random() * 22, 'rgba(220,238,248,0.55)', 5.5, 0.45, -18, 'circle');
          this.projectiles.splice(i, 1);
          continue;
        }
        if (TILE_META[hitT].solid) {
          // Lick & bounce fiery droplets off stone/metal surfaces
          this.vfx.burst(pr.prevX ?? pr.x, pr.prevY ?? pr.y, ['#ff9a24', '#ffd866', '#ff4d1c'], 3, 75, 2.6, 110, 'spark');
          this.projectiles.splice(i, 1);
          continue;
        }
        if (pr.life <= 0) {
          // Billowing dark smoke curl as flame dissipates at end of jet
          if (Math.random() < 0.65) {
            this.vfx.emit(pr.x, pr.y, (Math.random() - 0.5) * 24, -32 - Math.random() * 20, 'rgba(48, 44, 42, 0.45)', 7, 0.55, -20, 'circle');
          }
          this.projectiles.splice(i, 1);
          continue;
        }
        if (pr.fromPlayer) {
          for (const e of this.enemies) {
            if (e.deadTimer === 0 && Math.hypot(e.x + e.width / 2 - pr.x, e.y + e.height / 2 - pr.y) < coneR) {
              this.damageEnemy(e, pr.damage * dt * 8, pr.vx * 0.06, -18);
              this.igniteEntity('e', e.id, 3.6, 11);
            }
          }
          for (const s of this.survivors) {
            if ((s.deadTimer || 0) === 0 && Math.hypot(s.x + 11 - pr.x, s.y + 22 - pr.y) < coneR) {
              this.damageSurvivor(s, pr.damage * dt * 8, pr.vx * 0.06, -18);
              this.igniteEntity('s', s.id, 3.6, 11);
            }
          }
          for (const w of this.wildlife) {
            if (Math.hypot(w.x + w.width / 2 - pr.x, w.y + w.height / 2 - pr.y) < coneR + 4) {
              this.damageWildlife(w, pr.damage * dt * 8, pr.vx * 0.06, -18);
              this.igniteEntity('w', w.id, 3.2, 9);
            }
          }
          for (const t of this.tanks) {
            if (t.deadTimer <= 0 && Math.hypot(t.x - pr.x, t.y - 18 - pr.y) < coneR + 30) {
              this.damageTank(t, pr.damage * dt * 5);
            }
          }
        }
        continue;
      }

      // Swept segment ray-march for bullets so ultra-fast sniper shots hit the exact laser point with zero tunneling
      const segDx = pr.x - pr.prevX;
      const segDy = pr.y - pr.prevY;
      const segLen = Math.hypot(segDx, segDy);
      const subSteps = pr.kind === 'bullet' || pr.kind === 'turret_bolt' ? Math.max(1, Math.ceil(segLen / 6)) : 1;

      if (pr.kind === 'grenade') {
        const curTileAtProj = this.getTile(Math.floor(pr.x / TILE_SIZE), Math.floor(pr.y / TILE_SIZE));
        const hitTile = TILE_META[curTileAtProj].solid;
        if (curTileAtProj === TileId.Water) {
          this.splashWater(pr.x, pr.y, Math.min(340, Math.max(95, Math.hypot(pr.vx, pr.vy) * 0.42)), 1);
          pr.vx *= 0.86;
          pr.vy *= 0.86;
        }
        if (hitTile) {
          pr.vx *= -0.35;
          pr.vy *= -0.4;
        }
        if (pr.life <= 0) {
          this.detonate(pr.x, pr.y, pr.damage);
          this.projectiles.splice(i, 1);
        }
        continue;
      }

      let removed = false;
      for (let st = 1; st <= subSteps; st++) {
        const frac = st / subSteps;
        const sx = pr.prevX + segDx * frac;
        const sy = pr.prevY + segDy * frac;
        const curTileAtProj = this.getTile(Math.floor(sx / TILE_SIZE), Math.floor(sy / TILE_SIZE));
        if (curTileAtProj === TileId.Water) {
          if (st === 1) {
            const prevTileAtProj = this.getTile(Math.floor(pr.prevX / TILE_SIZE), Math.floor(pr.prevY / TILE_SIZE));
            if (prevTileAtProj !== TileId.Water) {
              const impact = Math.hypot(pr.vx, pr.vy) * 0.42;
              this.splashWater(sx, sy, Math.min(340, Math.max(95, impact)), 1);
            }
            pr.vx *= 0.86;
            pr.vy *= 0.86;
          }
        }
        if (TILE_META[curTileAtProj].solid) {
          this.vfx.burst(sx, sy, ['#ffe494', '#cbd5e1'], 4, 80, 3);
          this.projectiles.splice(i, 1);
          removed = true;
          break;
        }
        if (pr.fromPlayer) {
          let hit = false;
          for (const e of this.enemies) {
            if (e.deadTimer > 0) continue;
            if (sx >= e.x && sx <= e.x + e.width && sy >= e.y && sy <= e.y + e.height) {
              this.damageEnemy(e, pr.damage, pr.vx * 0.16, -90);
              hit = true;
              break;
            }
          }
          if (!hit) {
            for (const s of this.survivors) {
              if ((s.deadTimer || 0) > 0) continue;
              if (sx >= s.x && sx <= s.x + 22 && sy >= s.y && sy <= s.y + 44) {
                this.damageSurvivor(s, pr.damage, pr.vx * 0.16, -90);
                hit = true;
                break;
              }
            }
          }
          if (!hit) {
            for (const w of this.wildlife) {
              if (sx >= w.x - 4 && sx <= w.x + w.width + 4 && sy >= w.y - 4 && sy <= w.y + w.height + 4) {
                this.damageWildlife(w, pr.damage, pr.vx * 0.14, -85);
                hit = true;
                break;
              }
            }
          }
          if (!hit) {
            for (const h of this.helicopters) {
              if (h.deadTimer <= 0 && sx >= h.x - 56 && sx <= h.x + 56 && sy >= h.y - 24 && sy <= h.y + 24) {
                this.damageHelicopter(h, pr.damage);
                hit = true;
                break;
              }
            }
          }
          if (!hit) {
            for (const t of this.tanks) {
              if (t.deadTimer <= 0 && sx >= t.x - 46 && sx <= t.x + 46 && sy >= t.y - 42 && sy <= t.y + 4) {
                this.damageTank(t, pr.damage);
                hit = true;
                break;
              }
            }
          }
          if (hit) {
            this.hitMarkerTimer = 0.18;
            this.projectiles.splice(i, 1);
            removed = true;
            break;
          }
        } else {
          const p = this.player;
          if (sx >= p.x && sx <= p.x + p.width && sy >= p.y && sy <= p.y + p.height) {
            this.damagePlayer(pr.damage, 'Rival Survivor');
            this.projectiles.splice(i, 1);
            removed = true;
            break;
          }
        }
      }

      if (!removed && pr.life <= 0) {
        this.projectiles.splice(i, 1);
      }
    }
  }

  private updateShellCasings(dt: number): void {
    for (let i = this.shellCasings.length - 1; i >= 0; i--) {
      const c = this.shellCasings[i];
      c.life -= dt;
      if (c.life <= 0) {
        this.shellCasings.splice(i, 1);
        continue;
      }
      c.vy += 760 * dt;
      const nx = c.x + c.vx * dt;
      const ny = c.y + c.vy * dt;
      const tx = Math.floor(nx / TILE_SIZE);
      const ty = Math.floor(ny / TILE_SIZE);
      if (TILE_META[this.getTile(tx, ty)].solid) {
        c.vy *= -0.42;
        c.vx *= 0.65;
        c.vr *= 0.55;
        if (Math.abs(c.vy) < 28) c.vy = 0;
      } else {
        c.x = nx;
        c.y = ny;
      }
      c.rot += c.vr * dt;
    }
  }

  private detonate(
    wx: number,
    wy: number,
    damage: number,
    raidPower = 0,
    blastRadius = 2.2,
    isRaid = false
  ): void {
    this.audio.playExplosion();
    this.vfx.explosion(wx, wy);
    this.flashes.push({
      x: wx,
      y: wy,
      radius: isRaid ? 360 : 290,
      r: 255,
      g: isRaid ? 175 : 195,
      b: isRaid ? 75 : 95,
      life: 0,
      maxLife: isRaid ? 0.28 : 0.22,
    });
    this.addShake(isRaid ? 0.42 : 0.32, isRaid ? 14 : 11);

    const entityRange = Math.max(135, blastRadius * 56);
    for (const e of this.enemies) {
      if (e.deadTimer > 0) continue;
      const d = Math.hypot(e.x + e.width / 2 - wx, e.y + e.height / 2 - wy);
      if (d < entityRange) this.damageEnemy(e, damage * (1 - d / (entityRange + 30)), (e.x - wx) * 2.2, -260);
    }
    for (const s of this.survivors) {
      if ((s.deadTimer || 0) > 0) continue;
      const d = Math.hypot(s.x + 11 - wx, s.y + 22 - wy);
      if (d < entityRange) this.damageSurvivor(s, damage * (1 - d / (entityRange + 30)), (s.x - wx) * 2.2, -240);
    }
    for (const h of this.helicopters) {
      if (h.deadTimer > 0) continue;
      const d = Math.hypot(h.x - wx, h.y - wy);
      if (d < entityRange + 46) this.damageHelicopter(h, damage * 1.35 * (1 - d / (entityRange + 75)));
    }
    for (const t of this.tanks) {
      if (t.deadTimer > 0) continue;
      const d = Math.hypot(t.x - wx, t.y - 18 - wy);
      if (d < entityRange + 42) this.damageTank(t, damage * 1.45 * (1 - d / (entityRange + 72)));
    }

    const ctx = Math.floor(wx / TILE_SIZE);
    const cty = Math.floor(wy / TILE_SIZE);
    const rCeil = Math.ceil(blastRadius);
    for (let y = cty - rCeil; y <= cty + rCeil; y++) {
      for (let x = ctx - rCeil; x <= ctx + rCeil; x++) {
        if (y < 1 || y >= WORLD_HEIGHT - 2) continue;
        const dist = Math.hypot(x - ctx, y - cty);
        if (dist > blastRadius) continue;

        const t = this.getTile(x, y);
        if (t === TileId.Air) continue;
        if (t === TileId.Water) {
          if (y === Math.floor(wy / TILE_SIZE) || this.getTile(x, y - 1) === TileId.Air) {
            this.splashWater(x * TILE_SIZE + 16, y * TILE_SIZE + 8, 460, 3, true);
          }
          continue;
        }
        const m = TILE_META[t];
        if (m.liquid) continue;

        if (isRaid && raidPower > 0) {
          // Raid explosives (Satchel Charge / C4) bypass claim protection to damage & destroy rival buildings
          const falloff = Math.max(0.45, 1 - dist / (blastRadius + 1.1));
          const key = this.tileKey(x, y);
          const nextDmg = (this.tileDamage.get(key) || 0) + raidPower * falloff;
          if (nextDmg >= m.hp) {
            if (this.isDoorTile(t)) {
              const upSame = this.getTile(x, y - 1) === t;
              const downSame = this.getTile(x, y + 1) === t;
              this.setTile(x, y, TileId.Air);
              if (upSame) this.setTile(x, y - 1, TileId.Air);
              if (downSame) this.setTile(x, y + 1, TileId.Air);
            } else {
              this.setTile(x, y, TileId.Air);
            }
            if (t === TileId.ClaimBeacon) {
              const removed = this.claims.find((c) => c.tx === x && c.ty === y);
              this.claims = this.claims.filter((c) => !(c.tx === x && c.ty === y));
              if (removed) {
                this.showToast(
                  this.settings.language === 'ar'
                    ? `تم تدمير علم حماية ${removed.owner}!`
                    : `${removed.owner}'s Claim Beacon destroyed!`,
                  'loot'
                );
              }
            }
            if (m.dropItem && Math.random() < 0.55) {
              this.spawnDrop(x * TILE_SIZE + 16, y * TILE_SIZE + 16, m.dropItem, 1);
            }
          } else {
            this.tileDamage.set(key, nextDmg);
          }
        } else {
          // Normal grenades respect claim protection
          if (this.getClaimAt(x, y)) continue;
          if (m.hp < 120 && t !== TileId.ClaimBeacon) {
            this.setTile(x, y, TileId.Air);
            if (m.dropItem && Math.random() < 0.75) {
              this.spawnDrop(x * TILE_SIZE + 16, y * TILE_SIZE + 16, m.dropItem, 1);
            }
          }
        }
      }
    }
    this.checkUnsupportedProps();
    const bx0 = Math.floor(wx / TILE_SIZE - blastRadius - 1);
    const bx1 = Math.floor(wx / TILE_SIZE + blastRadius + 1);
    const by0 = Math.max(0, Math.floor(wy / TILE_SIZE - blastRadius - 1));
    const by1 = Math.min(WORLD_HEIGHT - 1, Math.floor(wy / TILE_SIZE + blastRadius + 1));
    const bgVisited = new Set<string>();
    for (let gy = by0; gy <= by1; gy++) {
      for (let gx = bx0; gx <= bx1; gx++) {
        this.collapseOrphanedBgWall(gx, gy, bgVisited);
      }
    }
  }

  private updateDrops(dt: number): void {
    const px = this.player.x + this.player.width / 2;
    const py = this.player.y + this.player.height / 2;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.life += dt;
      d.vy = Math.min(480, d.vy + GRAVITY * 0.75 * dt);
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vx *= 0.92;
      const dropFootTile = this.getTile(Math.floor(d.x / TILE_SIZE), Math.floor((d.y + 8) / TILE_SIZE));
      if (dropFootTile === TileId.Water) {
        if (d.vy > 125) {
          this.splashWater(d.x, d.y + 6, d.vy * 0.45, 1, true);
        }
        d.vy *= 0.72;
      } else if (TILE_META[dropFootTile].solid || TILE_META[dropFootTile].platform) {
        d.vy = 0;
        d.y = Math.floor((d.y + 8) / TILE_SIZE) * TILE_SIZE - 8;
      }

      // Only pull dropped loot toward the player if there is space in inventory/hotbar for it!
      const canFit = this.canFitItem(d.itemId);
      const dist = Math.hypot(px - d.x, py - d.y);
      if (canFit && dist < 88) {
        d.x += ((px - d.x) / Math.max(1, dist)) * 280 * dt;
        d.y += ((py - d.y) / Math.max(1, dist)) * 280 * dt;
      }
      if (canFit && dist < 24) {
        if (this.addItem(d.itemId, d.count)) {
          this.audio.playPickup();
          this.vfx.floatText(px, py - 18, `+${d.count} ${ITEMS[d.itemId]?.name || ''}`, '#b7f5ca');
          this.drops.splice(i, 1);
        }
      } else if (d.life > 120) {
        this.drops.splice(i, 1);
      }
    }
  }

  private updatePrompt(): void {
    const pCx = this.player.x + this.player.width / 2;
    const pCy = this.player.y + this.player.height / 2;
    const ptx = Math.floor(pCx / TILE_SIZE);
    const pty = Math.floor(pCy / TILE_SIZE);
    const ar = this.settings.language === 'ar';
    const items: Array<InteractionPrompt & { dist: number }> = [];
    const seenDoorCols = new Set<string>();

    // 1. Nearby neutral living survivors
    for (const s of this.survivors) {
      if ((s.deadTimer || 0) > 0 || s.aggro || s.alwaysHostile) continue;
      const d = Math.hypot(s.x + 11 - pCx, s.y + 22 - pCy);
      if (d < 72) {
        items.push({
          id: `survivor_${s.id}`,
          key: 'E',
          label: ar ? `تحدث مع ${s.name}` : `Talk: ${s.name}`,
          x: s.x + 11,
          y: s.y - 16,
          tx: Math.floor(s.x / TILE_SIZE),
          ty: Math.floor(s.y / TILE_SIZE),
          action: 'survivor',
          entityId: s.id,
          dist: d,
        });
      }
    }

    // 2. Nearby interactable blocks (Doors deduplicated per vertical stack, Chests, Furnaces, Campfires)
    for (let y = pty - 2; y <= pty + 2; y++) {
      for (let x = ptx - 2; x <= ptx + 2; x++) {
        const t = this.getTile(x, y);
        if (t === TileId.Air) continue;
        const d = Math.hypot(x * TILE_SIZE + 16 - pCx, y * TILE_SIZE + 16 - pCy);
        if (this.isDoorTile(t)) {
          if (this.isProtectedFrom(x, y, 'Ranger (You)')) continue;
          const isOpen = t === TileId.DoorWoodOpen || t === TileId.DoorMetalOpen;
          // Normalize to bottom tile of this door stack so a 2-tile door yields ONE dedicated button
          let maxY = y;
          while (maxY < WORLD_HEIGHT - 1 && this.getTile(x, maxY + 1) === t) maxY++;
          const doorKey = `${x},${maxY}`;
          if (seenDoorCols.has(doorKey)) continue;
          seenDoorCols.add(doorKey);
          const isMetal = t === TileId.DoorMetalClosed || t === TileId.DoorMetalOpen;
          items.push({
            id: `door_${doorKey}`,
            key: 'E',
            label: ar
              ? isOpen
                ? isMetal
                  ? 'إغلاق الباب الحديدي'
                  : 'إغلاق الباب'
                : isMetal
                ? 'فتح الباب الحديدي'
                : 'فتح الباب'
              : isOpen
              ? isMetal
                ? 'Close Metal Door'
                : 'Close Door'
              : isMetal
              ? 'Open Metal Door'
              : 'Open Door',
            x: x * TILE_SIZE + 16,
            y: maxY * TILE_SIZE - 8,
            tx: x,
            ty: maxY,
            action: 'door',
            dist: Math.hypot(x * TILE_SIZE + 16 - pCx, maxY * TILE_SIZE - pCy),
          });
        } else if (t === TileId.Chest && !this.isProtectedFrom(x, y, 'Ranger (You)')) {
          items.push({
            id: `chest_${x}_${y}`,
            key: 'E',
            label: ar ? 'فتح الصندوق' : 'Open Chest',
            x: x * TILE_SIZE + 16,
            y: y * TILE_SIZE - 10,
            tx: x,
            ty: y,
            action: 'chest',
            dist: d,
          });
        } else if (t === TileId.Furnace && !this.isProtectedFrom(x, y, 'Ranger (You)')) {
          items.push({
            id: `furnace_${x}_${y}`,
            key: 'E',
            label: ar ? 'استخدام الفرن' : 'Open Furnace',
            x: x * TILE_SIZE + 16,
            y: y * TILE_SIZE - 10,
            tx: x,
            ty: y,
            action: 'furnace',
            dist: d,
          });
        } else if (t === TileId.Campfire) {
          items.push({
            id: `campfire_${x}_${y}`,
            key: 'E',
            label: ar ? 'راحة عند النار' : 'Rest at Campfire',
            x: x * TILE_SIZE + 16,
            y: y * TILE_SIZE - 10,
            tx: x,
            ty: y,
            action: 'campfire',
            dist: d,
          });
        }
      }
    }

    // 3. Ripe crops nearby
    for (const cr of this.crops.values()) {
      if (cr.stage >= 3 && Math.abs(cr.tx - ptx) <= 2 && Math.abs(cr.ty - pty) <= 2) {
        items.push({
          id: `crop_${cr.tx}_${cr.ty}`,
          key: 'E',
          label: ar ? 'حصاد القمح' : 'Harvest Wheat',
          x: cr.tx * TILE_SIZE + 16,
          y: cr.ty * TILE_SIZE - 8,
          tx: cr.tx,
          ty: cr.ty,
          action: 'crop',
          dist: Math.hypot(cr.tx * TILE_SIZE + 16 - pCx, cr.ty * TILE_SIZE + 16 - pCy),
        });
      }
    }

    // 4. Fallen Death Packs nearby
    for (const bag of this.deathBags) {
      const d = Math.hypot(bag.x - pCx, bag.y - pCy);
      if (d < 74) {
        items.push({
          id: `bag_${bag.id}`,
          key: 'E',
          label: ar ? 'استرجاع أغراضك' : 'Recover Gear',
          x: bag.x,
          y: bag.y - 24,
          tx: Math.floor(bag.x / TILE_SIZE),
          ty: Math.floor(bag.y / TILE_SIZE),
          action: 'death_bag',
          entityId: bag.id,
          dist: d,
        });
      }
    }

    items.sort((a, b) => a.dist - b.dist);
    this.nearbyPrompts = items.slice(0, 6).map(({ dist: _d, ...prompt }) => prompt);
    this.activePrompt = this.nearbyPrompts[0] || null;
  }

  private updateAmbientWeather(dt: number): void {
    const preset = GRAPHICS_PRESETS[this.settings.graphics];
    if (!preset.enableWeatherParticles) return;
    this.weatherTimer -= dt;
    if (this.weatherTimer > 0) return;
    this.weatherTimer = this.settings.graphics === 'high' ? 0.08 : 0.16;

    const { w, h } = this.getViewSize();
    const biome = this.getCurrentBiome();
    const sx = this.camX + Math.random() * w;
    const sy = this.camY + Math.random() * h * 0.65;

    if (biome === 'snow') {
      this.vfx.emit(sx, this.camY - 6, -24 + Math.random() * 14, 52 + Math.random() * 35, '#edf6ff', 3.5, 4.2, 0, 'circle');
    } else if (biome === 'desert') {
      this.vfx.emit(this.camX - 8, sy, 90 + Math.random() * 60, 8 + Math.random() * 12, 'rgba(240, 200, 130, 0.55)', 3.5, 3.6, 0, 'circle');
    } else if (biome === 'forest') {
      this.vfx.emit(sx, sy, 14 + Math.random() * 18, 12 + Math.random() * 12, 'rgba(170, 224, 110, 0.65)', 2.8, 3.2, 0, 'square');
    } else if (biome === 'underground') {
      this.vfx.emit(sx, sy, (Math.random() - 0.5) * 14, -12, 'rgba(110, 225, 245, 0.45)', 2.5, 3.0, 0, 'circle');
    }

    // Subtle rising campfire & furnace embers/smoke inside current view
    const startTx = Math.floor(this.camX / TILE_SIZE);
    const endTx = Math.ceil((this.camX + w) / TILE_SIZE);
    const startTy = Math.max(0, Math.floor(this.camY / TILE_SIZE));
    const endTy = Math.min(WORLD_HEIGHT - 1, Math.ceil((this.camY + h) / TILE_SIZE));
    for (let y = startTy; y <= endTy; y++) {
      for (let x = startTx; x <= endTx; x++) {
        const t = this.getTile(x, y);
        if (t === TileId.Campfire && Math.random() < 0.45) {
          this.vfx.emit(
            x * TILE_SIZE + 12 + Math.random() * 8,
            y * TILE_SIZE + 14,
            (Math.random() - 0.5) * 18,
            -38 - Math.random() * 28,
            Math.random() < 0.6 ? '#ffbe4f' : 'rgba(120,128,138,0.4)',
            Math.random() < 0.6 ? 2.5 : 6,
            0.7 + Math.random() * 0.6,
            -18,
            'circle'
          );
        } else if (t === TileId.Furnace && Math.random() < 0.25) {
          this.vfx.emit(
            x * TILE_SIZE + 16,
            y * TILE_SIZE + 2,
            6 + Math.random() * 8,
            -26 - Math.random() * 14,
            'rgba(95, 102, 112, 0.35)',
            7,
            1.2,
            -12,
            'circle'
          );
        }
      }
    }
  }

  private revealExplored(): void {
    const ptx = Math.floor((this.player.x + this.player.width / 2) / TILE_SIZE);
    const pty = Math.floor((this.player.y + this.player.height / 2) / TILE_SIZE);
    const rad = 11;
    for (let y = Math.max(0, pty - rad); y <= Math.min(WORLD_HEIGHT - 1, pty + rad); y++) {
      for (let x = ptx - rad; x <= ptx + rad; x++) {
        if ((x - ptx) * (x - ptx) + (y - pty) * (y - pty) <= rad * rad) {
          this.setExplored(x, y);
        }
      }
    }
  }

  private addShake(duration: number, mag: number): void {
    if (!this.settings.screenShake || !GRAPHICS_PRESETS[this.settings.graphics].enableScreenShake) return;
    this.shakeTime = Math.max(this.shakeTime, duration);
    this.shakeMag = Math.max(this.shakeMag, mag);
  }

  private getNightDarkness(): number {
    // Extended daylight (0.18 dawn through 0.82 dusk) and atmospheric nighttime
    const sun = Math.sin((this.timeOfDay - 0.20) * Math.PI * 2);
    const dayBias = sun + 0.16;
    if (dayBias > 0.22) return 0;
    if (dayBias < -0.22) return 0.74;
    return ((0.22 - dayBias) / 0.44) * 0.74;
  }

  private isBuildingBgWall(bg: BgWallId): boolean {
    return bg === BgWallId.Wood || bg === BgWallId.StoneBrick || bg === BgWallId.Metal;
  }

  private isExteriorShellTile(tile: TileId): boolean {
    return (
      tile === TileId.FoundationWood ||
      tile === TileId.FoundationStone ||
      tile === TileId.FoundationBrick ||
      tile === TileId.FoundationMetal ||
      tile === TileId.WallWood ||
      tile === TileId.WallStone ||
      tile === TileId.WallBrick ||
      tile === TileId.WallMetal ||
      tile === TileId.CeilingWood ||
      tile === TileId.CeilingStone ||
      tile === TileId.DoorWoodClosed ||
      tile === TileId.DoorWoodOpen ||
      tile === TileId.DoorMetalClosed ||
      tile === TileId.DoorMetalOpen ||
      tile === TileId.WindowWood ||
      tile === TileId.WindowStone
    );
  }

  private findWaterSurfaceY(tx: number, hintTy: number): number | null {
    for (let dy = -3; dy <= 3; dy++) {
      const ty = hintTy + dy;
      if (ty <= 0 || ty >= WORLD_HEIGHT) continue;
      if (this.getTile(tx, ty) === TileId.Water && this.getTile(tx, ty - 1) === TileId.Air) {
        return ty;
      }
    }
    if (this.getTile(tx, hintTy) === TileId.Water) {
      let y = hintTy;
      while (y > 1 && this.getTile(tx, y - 1) === TileId.Water) y--;
      if (this.getTile(tx, y - 1) === TileId.Air) return y;
    }
    return null;
  }

  private splashWater(worldX: number, worldY: number, impactSpeed: number, spreadCols = 2, quiet = false): void {
    const tx = Math.floor(worldX / TILE_SIZE);
    const ty = Math.floor(worldY / TILE_SIZE);
    const surfY = this.findWaterSurfaceY(tx, ty);
    const splashPxY = surfY !== null ? surfY * TILE_SIZE + 5 : worldY;
    const clampedSpeed = Math.max(85, Math.min(620, impactSpeed));
    const intensity = Math.max(0.45, Math.min(2.1, clampedSpeed / 260));

    for (let dx = -spreadCols; dx <= spreadCols; dx++) {
      const cx = tx + dx;
      const colSurfY = this.findWaterSurfaceY(cx, surfY ?? ty);
      if (colSurfY === null) continue;
      const falloff = Math.max(0.28, 1 - Math.abs(dx) / (spreadCols + 1.2));
      let wave = this.waterWaves.get(cx);
      if (!wave) {
        wave = { h: 0, v: 0, surfaceY: colSurfY };
        this.waterWaves.set(cx, wave);
      }
      wave.surfaceY = colSurfY;
      wave.v = Math.max(-220, Math.min(220, wave.v + clampedSpeed * 0.42 * falloff));
      wave.h = Math.max(-13, Math.min(13, wave.h + 3.2 * falloff));
    }

    this.vfx.splash(worldX, splashPxY, intensity);
    if (!quiet) {
      this.audio.playSplash(Math.min(1.15, intensity * 0.72));
    }
  }

  private updateWaterFlow(dt: number): void {
    this.waterFlowTimer -= dt;
    if (this.waterFlowTimer > 0) return;
    this.waterFlowTimer = 0.05;
    if (!this.player) return;

    const ptx = Math.floor((this.player.x + this.player.width / 2) / TILE_SIZE);
    const minTx = ptx - 58;
    const maxTx = ptx + 58;
    const flip = this.waterFlowFlip;
    this.waterFlowFlip = !this.waterFlowFlip;

    const getIfLoaded = (tx: number, ty: number): TileId | null => {
      if (tx <= minTx || tx >= maxTx || ty < 0 || ty >= WORLD_HEIGHT) return null;
      const ch = this.chunks.get(this.chunkCoord(tx));
      if (!ch) return null;
      return ch.tiles[ty * CHUNK_WIDTH + this.localTileX(tx)] as TileId;
    };

    const setIfLoaded = (tx: number, ty: number, tile: TileId): void => {
      if (tx <= minTx || tx >= maxTx || ty < 0 || ty >= WORLD_HEIGHT) return;
      const ch = this.chunks.get(this.chunkCoord(tx));
      if (!ch) return;
      ch.tiles[ty * CHUNK_WIDTH + this.localTileX(tx)] = tile;
      ch.modified = true;
    };

    // Pass 1: Fast vertical gravity drop (unsupported water columns immediately collapse downward)
    for (let y = WORLD_HEIGHT - 3; y >= 1; y--) {
      for (let i = 0; i <= maxTx - minTx; i++) {
        const x = flip ? minTx + i : maxTx - i;
        if (getIfLoaded(x, y) !== TileId.Water) continue;
        if (getIfLoaded(x, y + 1) === TileId.Air) {
          let dropY = y + 1;
          while (dropY < WORLD_HEIGHT - 2 && dropY - y < 3 && getIfLoaded(x, dropY + 1) === TileId.Air) {
            dropY++;
          }
          setIfLoaded(x, y, TileId.Air);
          setIfLoaded(x, dropY, TileId.Water);
        }
      }
    }

    // Pass 2: Connected-pool hydrostatic leveling (equalizes water surface flat with surrounding terrain geography)
    const visited = new Set<string>();
    let totalTransfers = 0;
    const maxTotalTransfers = 34;
    const dirs = flip ? [1, -1] : [-1, 1];

    for (let y = 1; y < WORLD_HEIGHT - 2 && totalTransfers < maxTotalTransfers; y++) {
      for (let i = 1; i < maxTx - minTx && totalTransfers < maxTotalTransfers; i++) {
        const x = flip ? minTx + i : maxTx - i;
        if (getIfLoaded(x, y) !== TileId.Water) continue;
        // Start a basin check only from exposed water cells (bordering Air sideways)
        const leftOpen = getIfLoaded(x - 1, y) === TileId.Air;
        const rightOpen = getIfLoaded(x + 1, y) === TileId.Air;
        if (!leftOpen && !rightOpen) continue;

        const seedKey = `${x},${y}`;
        if (visited.has(seedKey)) continue;

        const queue: Array<{ x: number; y: number; airDist: number }> = [{ x, y, airDist: 0 }];
        visited.add(seedKey);
        const surfaceWater: Array<{ x: number; y: number }> = [];
        const basinAir: Array<{ x: number; y: number }> = [];
        const seenAir = new Set<string>();
        let qi = 0;

        while (qi < queue.length && queue.length < 1300) {
          const cur = queue[qi++];
          const curTile = getIfLoaded(cur.x, cur.y);
          if (curTile === null) continue;

          if (curTile === TileId.Water) {
            // Track topmost exposed water cells in each column as candidate sources to drain
            const above = getIfLoaded(cur.x, cur.y - 1);
            if (above === TileId.Air) {
              surfaceWater.push({ x: cur.x, y: cur.y });
            }
            // Explore connected water body in 4 directions + step out horizontally/downward into open Air
            const waterNbrs = [
              { nx: cur.x + dirs[0], ny: cur.y },
              { nx: cur.x + dirs[1], ny: cur.y },
              { nx: cur.x, ny: cur.y - 1 },
              { nx: cur.x, ny: cur.y + 1 },
            ];
            for (const { nx, ny } of waterNbrs) {
              const nt = getIfLoaded(nx, ny);
              if (nt === null) continue;
              const nKey = `${nx},${ny}`;
              if (nt === TileId.Water) {
                if (!visited.has(nKey)) {
                  visited.add(nKey);
                  queue.push({ x: nx, y: ny, airDist: 0 });
                }
              } else if (nt === TileId.Air && ny >= cur.y && !seenAir.has(nKey)) {
                seenAir.add(nKey);
                queue.push({ x: nx, y: ny, airDist: 1 });
              }
            }
          } else if (curTile === TileId.Air && cur.airDist <= 22) {
            // Follow Air downward to basin floor, or horizontally over flat ground/steps
            const below = getIfLoaded(cur.x, cur.y + 1);
            if (below === TileId.Air) {
              const downKey = `${cur.x},${cur.y + 1}`;
              if (!seenAir.has(downKey)) {
                seenAir.add(downKey);
                queue.push({ x: cur.x, y: cur.y + 1, airDist: cur.airDist });
              }
            } else if (below !== null) {
              // Resting directly on solid ground or lower water surface: valid fill target!
              basinAir.push({ x: cur.x, y: cur.y });
            }
            if (cur.airDist < 22) {
              for (const d of dirs) {
                const nx = cur.x + d;
                const nt = getIfLoaded(nx, cur.y);
                const nKey = `${nx},${cur.y}`;
                if (nt === TileId.Air && !seenAir.has(nKey)) {
                  seenAir.add(nKey);
                  queue.push({ x: nx, y: cur.y, airDist: cur.airDist + 1 });
                } else if (nt === TileId.Water && !visited.has(nKey)) {
                  // Reached a lower neighboring pool connected through Air — allow it to equalize too
                  visited.add(nKey);
                  queue.push({ x: nx, y: cur.y, airDist: 0 });
                }
              }
            }
          }
        }

        if (surfaceWater.length === 0 || basinAir.length === 0) continue;

        // Highest water surface tiles first (smallest y); deepest air basins first (largest y)
        surfaceWater.sort((a, b) => a.y - b.y || (flip ? a.x - b.x : b.x - a.x));
        basinAir.sort((a, b) => b.y - a.y || (flip ? a.x - b.x : b.x - a.x));

        let sIdx = 0;
        let aIdx = 0;
        let poolMoves = 0;
        const maxPoolMoves = 18;
        while (
          sIdx < surfaceWater.length &&
          aIdx < basinAir.length &&
          poolMoves < maxPoolMoves &&
          totalTransfers < maxTotalTransfers
        ) {
          const src = surfaceWater[sIdx];
          const dst = basinAir[aIdx];
          // Strictly equalize only when destination floor/surface is lower than highest water surface!
          if (dst.y <= src.y) break;
          if (getIfLoaded(src.x, src.y) !== TileId.Water) {
            sIdx++;
            continue;
          }
          if (getIfLoaded(dst.x, dst.y) !== TileId.Air) {
            aIdx++;
            continue;
          }
          setIfLoaded(src.x, src.y, TileId.Air);
          setIfLoaded(dst.x, dst.y, TileId.Water);
          sIdx++;
          aIdx++;
          poolMoves++;
          totalTransfers++;
        }
      }
    }
  }

  private updateWaterPhysics(dt: number): void {
    this.updateWaterFlow(dt);
    if (this.waterWaves.size === 0) return;
    const springK = 145;
    const damping = 4.2;
    const camCenterTx = Math.floor((this.camX + 400) / TILE_SIZE);

    for (const [tx, w] of this.waterWaves.entries()) {
      if (Math.abs(tx - camCenterTx) > 90) {
        this.waterWaves.delete(tx);
        continue;
      }
      const accel = -springK * w.h - damping * w.v;
      w.v += accel * dt;
      w.h = Math.max(-13, Math.min(13, w.h + w.v * dt));
    }

    // Propagate surface waves outward to neighboring water columns
    const deltas = new Map<number, number>();
    for (const [tx, w] of this.waterWaves.entries()) {
      for (const ntx of [tx - 1, tx + 1]) {
        const nw = this.waterWaves.get(ntx);
        if (nw) {
          const diff = (w.h - nw.h) * 0.28;
          deltas.set(ntx, (deltas.get(ntx) || 0) + diff);
        } else if (Math.abs(w.h) > 0.65 || Math.abs(w.v) > 8) {
          const nSurf = this.findWaterSurfaceY(ntx, w.surfaceY);
          if (nSurf !== null) {
            this.waterWaves.set(ntx, { h: 0, v: w.h * 11, surfaceY: nSurf });
          }
        }
      }
    }
    for (const [tx, d] of deltas.entries()) {
      const w = this.waterWaves.get(tx);
      if (w) w.v += d * 34;
    }

    for (const [tx, w] of this.waterWaves.entries()) {
      if (Math.abs(w.h) < 0.08 && Math.abs(w.v) < 0.8) {
        this.waterWaves.delete(tx);
      }
    }
  }

  private isRoomSealTile(tile: TileId): boolean {
    return TILE_META[tile].solid && tile !== TileId.DoorWoodOpen && tile !== TileId.DoorMetalOpen;
  }

  private computeHiddenInteriorSet(startTx: number, endTx: number, startTy: number, endTy: number): Set<string> {
    const hidden = new Set<string>();
    const p = this.player;
    if (!p || this.mode === 'TITLE') return hidden;

    const padX = 24;
    const padY = 18;
    const minX = startTx - padX;
    const maxX = endTx + padX;
    const minY = Math.max(0, startTy - padY);
    const maxY = Math.min(WORLD_HEIGHT - 1, endTy + padY);

    const exposedAir = new Set<string>();
    const queue: Array<[number, number]> = [];

    const enqueueExposed = (x: number, y: number) => {
      if (x < minX || x > maxX || y < minY || y > maxY) return;
      const k = this.tileKey(x, y);
      if (exposedAir.has(k)) return;
      exposedAir.add(k);
      queue.push([x, y]);
    };

    // Seed flood-fill from ALL open exterior/non-building non-solid tiles AND player sight position
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (this.isBuildingBgWall(this.getBgWall(x, y))) continue;
        if (this.isRoomSealTile(this.getTile(x, y))) continue;
        enqueueExposed(x, y);
      }
    }

    const ptx = Math.floor((p.x + p.width / 2) / TILE_SIZE);
    const pty = Math.floor((p.y + p.height / 2) / TILE_SIZE);
    for (const [sx, sy] of [
      [ptx, pty],
      [ptx, pty - 1],
    ]) {
      if (sy >= 0 && sy < WORLD_HEIGHT && !this.isRoomSealTile(this.getTile(sx, sy))) {
        enqueueExposed(sx, sy);
      }
    }

    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    let head = 0;
    while (head < queue.length) {
      const [cx, cy] = queue[head++];
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue;
        const nk = this.tileKey(nx, ny);
        if (exposedAir.has(nk)) continue;
        if (this.isRoomSealTile(this.getTile(nx, ny))) continue;
        exposedAir.add(nk);
        queue.push([nx, ny]);
      }
    }

    // Only rooms completely sealed from outside light/air remain pitch black inside
    for (let y = startTy; y <= endTy; y++) {
      for (let x = startTx; x <= endTx; x++) {
        if (!this.isBuildingBgWall(this.getBgWall(x, y))) continue;
        const tile = this.getTile(x, y);
        if (this.isExteriorShellTile(tile)) continue;
        const claim = this.getClaimAt(x, y);
        if (claim && claim.owner === 'Ranger (You)') continue;
        const key = this.tileKey(x, y);
        if (exposedAir.has(key)) continue;
        hidden.add(key);
      }
    }
    return hidden;
  }

  private computePlayerIndoorSet(startTx: number, endTx: number, startTy: number, endTy: number): Set<string> | null {
    const p = this.player;
    if (!p || this.mode === 'TITLE') return null;

    const ptx = Math.floor((p.x + p.width / 2) / TILE_SIZE);
    const pty = Math.floor((p.y + p.height / 2) / TILE_SIZE);

    let seed: [number, number] | null = null;
    for (const [sx, sy] of [
      [ptx, pty],
      [ptx, pty - 1],
    ]) {
      if (sy < 0 || sy >= WORLD_HEIGHT) continue;
      if (this.isBuildingBgWall(this.getBgWall(sx, sy)) && !this.isRoomSealTile(this.getTile(sx, sy))) {
        seed = [sx, sy];
        break;
      }
    }
    if (!seed) return null;

    const minX = startTx - 18;
    const maxX = endTx + 18;
    const minY = Math.max(0, startTy - 14);
    const maxY = Math.min(WORLD_HEIGHT - 1, endTy + 14);
    const maxRoomTiles = 260;

    const room = new Set<string>();
    const queue: Array<[number, number]> = [seed];
    room.add(this.tileKey(seed[0], seed[1]));

    const dirs4 = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    let head = 0;
    while (head < queue.length) {
      const [cx, cy] = queue[head++];
      for (const [dx, dy] of dirs4) {
        const nx = cx + dx;
        const ny = cy + dy;
        // Reached outside the search region -> building is not enclosed
        if (nx <= minX || nx >= maxX || ny <= minY || ny >= maxY) return null;
        // Closed walls, roofs, floors, windows, and closed doors seal the interior boundary
        if (this.isRoomSealTile(this.getTile(nx, ny))) continue;
        // If air/open door leaks to a tile with NO building background wall, the building is OPEN -> do NOT darken outside!
        if (!this.isBuildingBgWall(this.getBgWall(nx, ny))) return null;
        const nk = this.tileKey(nx, ny);
        if (room.has(nk)) continue;
        room.add(nk);
        if (room.size > maxRoomTiles) return null;
        queue.push([nx, ny]);
      }
    }

    // Fully enclosed & sealed building! Keep the interior + its framing walls/floors/roof/doors lit
    const lit = new Set<string>(room);
    for (const k of room) {
      const comma = k.indexOf(',');
      const rx = parseInt(k.slice(0, comma), 10);
      const ry = parseInt(k.slice(comma + 1), 10);
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (ox === 0 && oy === 0) continue;
          const nx = rx + ox;
          const ny = ry + oy;
          if (ny < 0 || ny >= WORLD_HEIGHT) continue;
          const t = this.getTile(nx, ny);
          if (this.isExteriorShellTile(t) || TILE_META[t].solid || TILE_META[t].platform) {
            lit.add(this.tileKey(nx, ny));
          }
        }
      }
    }
    return lit;
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    const { w, h } = this.getViewSize();
    const preset = GRAPHICS_PRESETS[this.settings.graphics];

    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTime > 0 && this.settings.screenShake && preset.enableScreenShake) {
      shakeX = (Math.random() - 0.5) * 2 * this.shakeMag;
      shakeY = (Math.random() - 0.5) * 2 * this.shakeMag;
    }

    const biome = this.getCurrentBiome();
    this.renderSkyAndParallax(ctx, w, h, biome, preset.enableParallaxHaze);

    const renderScale = Math.max(0.22, this.dpr * this.cameraZoom);
    const camOffX = Math.round(this.camX + shakeX);
    const camOffY = Math.round(this.camY + shakeY);

    ctx.save();
    ctx.translate(-camOffX, -camOffY);

    const startTx = Math.floor(this.camX / TILE_SIZE) - 1;
    const endTx = Math.ceil((this.camX + w) / TILE_SIZE) + 1;
    const startTy = Math.max(0, Math.floor(this.camY / TILE_SIZE) - 1);
    const endTy = Math.min(WORLD_HEIGHT - 1, Math.ceil((this.camY + h) / TILE_SIZE) + 1);
    const pTx = Math.floor((this.player.x + this.player.width / 2) / TILE_SIZE);
    const pTy = Math.floor((this.player.y + this.player.height / 2) / TILE_SIZE);
    const hiddenKey = `${startTx},${endTx},${startTy},${endTy},${pTx},${pTy},${this.tileMutationSeq}`;
    let hiddenInterior: Set<string>;
    if (this.hiddenInteriorCache && this.hiddenInteriorCache.key === hiddenKey) {
      hiddenInterior = this.hiddenInteriorCache.set;
    } else {
      hiddenInterior = this.computeHiddenInteriorSet(startTx, endTx, startTy, endTy);
      this.hiddenInteriorCache = { key: hiddenKey, set: hiddenInterior };
    }
    let playerIndoorSet: Set<string> | null;
    if (this.indoorSetCache && this.indoorSetCache.key === hiddenKey) {
      playerIndoorSet = this.indoorSetCache.set;
    } else {
      playerIndoorSet = this.computePlayerIndoorSet(startTx, endTx, startTy, endTy);
      this.indoorSetCache = { key: hiddenKey, set: playerIndoorSet };
    }

    // 1. Background cave/interior walls (drawn in exact integer device pixels -> zero hairline seams)
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    for (let y = startTy; y <= endTy; y++) {
      const sy0 = Math.floor((y * TILE_SIZE - camOffY) * renderScale);
      const sy1 = Math.floor(((y + 1) * TILE_SIZE - camOffY) * renderScale);
      const sh = sy1 - sy0;
      for (let x = startTx; x <= endTx; x++) {
        const bg = this.getBgWall(x, y);
        if (bg === BgWallId.None) continue;
        const spr = this.atlas.bgWalls.get(bg);
        if (!spr) continue;
        const sx0 = Math.floor((x * TILE_SIZE - camOffX) * renderScale);
        const sx1 = Math.floor(((x + 1) * TILE_SIZE - camOffX) * renderScale);
        ctx.drawImage(spr, sx0, sy0, sx1 - sx0, sh);
      }
    }
    ctx.restore();

    // 2. Biome environment props behind characters
    this.renderProps(ctx, startTx, endTx, startTy, endTy);

    // 3. Territory Claim translucent green (own) / soft orange (rival) zone
    for (const c of this.claims) {
      const cx = c.tx * TILE_SIZE + 16;
      const cy = c.ty * TILE_SIZE + 16;
      const isOwn = c.owner === 'Ranger (You)';
      if (Math.abs(cx - (this.camX + w / 2)) < w + c.radiusTiles * TILE_SIZE) {
        ctx.save();
        const pulse = 0.28 + Math.sin(this.animClock * 2.5) * 0.1;
        const rx = (c.tx - c.radiusTiles) * TILE_SIZE;
        const ry = (c.ty - 12) * TILE_SIZE;
        const rw = c.radiusTiles * 2 * TILE_SIZE;
        const rh = 24 * TILE_SIZE;
        ctx.fillStyle = isOwn ? 'rgba(74, 222, 128, 0.085)' : 'rgba(255, 118, 84, 0.055)';
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = isOwn ? `rgba(74, 222, 128, ${0.32 + pulse * 0.65})` : `rgba(255, 118, 84, ${pulse})`;
        ctx.setLineDash([7, 7]);
        ctx.lineWidth = isOwn ? 2 : 1.5;
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.restore();
      }
      if (preset.enableGlowHalos) {
        const g = ctx.createRadialGradient(cx, cy - 8, 2, cx, cy - 8, 56);
        g.addColorStop(0, isOwn ? 'rgba(74, 222, 128, 0.42)' : 'rgba(255, 130, 88, 0.36)');
        g.addColorStop(1, isOwn ? 'rgba(74, 222, 128, 0)' : 'rgba(255, 130, 88, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - 56, cy - 64, 112, 112);
      }
    }

    // 4. Foreground Terrain Tiles with Beveled Pixel Contours, Sloped Hills & Surface Tufts
    const liquidFrame = Math.floor(this.animClock * 4.5) % 4;
    const animTileFrame = Math.floor(this.animClock * 6) % 2;
    const windPhase = Math.sin(this.animClock * (this.weather === 'storm' ? 4.8 : 2.0));
    const tuftFrame = windPhase > 0.35 ? 1 : windPhase < -0.35 ? 2 : 0;

    // 4a. Seamless Liquid Pass (Water & Lava) snapped to exact integer device pixels (zero gaps, zero overlap seams)
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    for (let y = startTy; y <= endTy; y++) {
      const py = y * TILE_SIZE;
      const sy0 = Math.floor((py - camOffY) * renderScale);
      const sy1 = Math.floor((py + TILE_SIZE - camOffY) * renderScale);
      const sh = sy1 - sy0;
      for (let x = startTx; x <= endTx; x++) {
        const tile = this.getTile(x, y);
        if (tile !== TileId.Water && tile !== TileId.Lava) continue;
        const px = x * TILE_SIZE;
        const sx0 = Math.floor((px - camOffX) * renderScale);
        const sx1 = Math.floor((px + TILE_SIZE - camOffX) * renderScale);
        const sw = sx1 - sx0;

        if (tile === TileId.Lava) {
          ctx.drawImage(this.atlas.lavaFrames[liquidFrame], sx0, sy0, sw, sh);
          continue;
        }

        // ONLY the top surface tile gets the crest, wave line, and glossy turquoise top sheen!
        const aboveIsWater = this.getTile(x, y - 1) === TileId.Water;
        if (!aboveIsWater) {
          const wC = this.waterWaves.get(x)?.h || 0;
          const wL = this.waterWaves.get(x - 1)?.h || 0;
          const wR = this.waterWaves.get(x + 1)?.h || 0;
          const ambient = Math.sin(this.animClock * 2.8 + x * 0.72) * 1.45;
          const topY = (py + 4 + Math.max(-9, Math.min(10, wC + ambient)) - camOffY) * renderScale;
          const leftY = (py + 4 + Math.max(-9, Math.min(10, (wL + wC) * 0.5 + Math.sin(this.animClock * 2.8 + (x - 0.5) * 0.72) * 1.45)) - camOffY) * renderScale;
          const rightY = (py + 4 + Math.max(-9, Math.min(10, (wR + wC) * 0.5 + Math.sin(this.animClock * 2.8 + (x + 0.5) * 0.72) * 1.45)) - camOffY) * renderScale;

          ctx.save();
          ctx.beginPath();
          ctx.moveTo(sx0, leftY);
          ctx.quadraticCurveTo(sx0 + sw * 0.5, topY, sx1, rightY);
          ctx.lineTo(sx1, sy1);
          ctx.lineTo(sx0, sy1);
          ctx.closePath();
          ctx.clip();
          const waveTopY = Math.min(sy0, Math.floor(Math.min(topY, leftY, rightY)));
          ctx.drawImage(this.atlas.waterFrames[liquidFrame], sx0, waveTopY, sw, sy1 - waveTopY);
          ctx.restore();

          // Soft crest highlight & seafoam on surface waves only
          const crestFoam = Math.abs(wC) > 1.3 ? 0.85 : 0.48;
          ctx.strokeStyle = `rgba(216, 247, 255, ${crestFoam})`;
          ctx.lineWidth = Math.max(1.2, (Math.abs(wC) > 1.8 ? 2.5 : 1.8) * renderScale);
          ctx.beginPath();
          ctx.moveTo(sx0, leftY);
          ctx.quadraticCurveTo(sx0 + sw * 0.5, topY, sx1, rightY);
          ctx.stroke();
        } else {
          // Submerged deep layers: seamless borderless water volume with progressive depth darkening
          ctx.drawImage(this.atlas.waterDeepFrames[liquidFrame], sx0, sy0, sw, sh);
          let depth = 1;
          while (depth < 8 && this.getTile(x, y - depth - 1) === TileId.Water) {
            depth++;
          }
          const depthShade = Math.min(0.56, depth * 0.085);
          if (depthShade > 0.02) {
            ctx.fillStyle = `rgba(4, 24, 52, ${depthShade})`;
            ctx.fillRect(sx0, sy0, sw, sh);
          }
        }
      }
    }
    ctx.restore();

    // 4b. Foreground solid/terrain base sprites snapped to exact integer device pixels (zero black seams between ANY blocks)
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    for (let y = startTy; y <= endTy; y++) {
      const sy0 = Math.floor((y * TILE_SIZE - camOffY) * renderScale);
      const sy1 = Math.floor(((y + 1) * TILE_SIZE - camOffY) * renderScale);
      const sh = sy1 - sy0;
      for (let x = startTx; x <= endTx; x++) {
        const tile = this.getTile(x, y);
        if (tile === TileId.Air || tile === TileId.Water || tile === TileId.Lava || tile === TileId.ClaimBeacon || tile === TileId.Ladder) continue;
        if (this.isDoorTile(tile)) {
          const belowSame = this.getTile(x, y + 1) === tile;
          const aboveSame = this.getTile(x, y - 1) === tile;
          if (belowSame || aboveSame) continue;
        }
        const variant = tile === TileId.Campfire || tile === TileId.Torch ? animTileFrame : this.getVariant(x, y);
        const isNatural = tile <= TileId.OreCrystal || tile === TileId.OreSulfur;
        let spr: HTMLCanvasElement | undefined;
        if (isNatural) {
          const aboveAir = !TILE_META[this.getTile(x, y - 1)].opaque;
          const belowAir = !TILE_META[this.getTile(x, y + 1)].opaque;
          const leftAir = !TILE_META[this.getTile(x - 1, y)].opaque;
          const rightAir = !TILE_META[this.getTile(x + 1, y)].opaque;
          spr = this.atlas.getBeveledTileSprite(tile, variant, aboveAir && leftAir, aboveAir && rightAir, belowAir && leftAir, belowAir && rightAir);
        } else {
          spr = this.atlas.getTileSprite(tile, variant);
        }
        if (!spr) continue;
        const sx0 = Math.floor((x * TILE_SIZE - camOffX) * renderScale);
        const sx1 = Math.floor(((x + 1) * TILE_SIZE - camOffX) * renderScale);
        ctx.drawImage(spr, sx0, sy0, sx1 - sx0, sh);
      }
    }
    ctx.restore();

    for (let y = startTy; y <= endTy; y++) {
      for (let x = startTx; x <= endTx; x++) {
        const tile = this.getTile(x, y);
        const px = x * TILE_SIZE;
        const py = y * TILE_SIZE;

        if (tile === TileId.Air || tile === TileId.Water || tile === TileId.Lava) continue;

        // Render 2-tile vertical doors as ONE unified 32x64 door body
        if (this.isDoorTile(tile)) {
          const belowSame = this.getTile(x, y + 1) === tile;
          const aboveSame = this.getTile(x, y - 1) === tile;
          if (belowSame) {
            continue;
          }
          if (aboveSame) {
            const tallSpr = this.atlas.tallDoors.get(tile);
            if (tallSpr) {
              ctx.drawImage(tallSpr, px, py - TILE_SIZE, TILE_SIZE, TILE_SIZE * 2);
              continue;
            }
          }
        }

        if (tile === TileId.ClaimBeacon) {
          this.renderWavingClaimFlag(ctx, x, y, px, py);
          continue;
        }

        if (tile === TileId.Ladder) {
          const wallSide = this.getLadderWallSide(x, y);
          const ladSpr =
            wallSide === 'left'
              ? this.atlas.sideLadderLeft
              : wallSide === 'right'
              ? this.atlas.sideLadderRight
              : this.atlas.getTileSprite(TileId.Ladder, 0);
          if (ladSpr) ctx.drawImage(ladSpr, px, py, TILE_SIZE, TILE_SIZE);
          continue;
        }

        const meta = TILE_META[tile];
        const aboveTile = this.getTile(x, y - 1);
        const belowTile = this.getTile(x, y + 1);
        const leftTile = this.getTile(x - 1, y);
        const rightTile = this.getTile(x + 1, y);
        const aboveAir = !TILE_META[aboveTile].opaque;
        const belowAir = !TILE_META[belowTile].opaque;
        const leftAir = !TILE_META[leftTile].opaque;
        const rightAir = !TILE_META[rightTile].opaque;

        if (meta.opaque && preset.enableDynamicShadows) {
          if (aboveAir) {
            ctx.fillStyle = tile === TileId.Snow ? 'rgba(255,255,255,0.42)' : 'rgba(255, 248, 220, 0.16)';
            ctx.fillRect(px + (leftAir ? 4 : 0), py, TILE_SIZE - (leftAir ? 4 : 0) - (rightAir ? 4 : 0), 2);
            if (tile === TileId.Grass && aboveTile === TileId.Air && !this.crops.has(`${x},${y - 1}`)) {
              const tuft = this.atlas.grassTufts[(tuftFrame + (Math.abs(x) & 1)) % this.atlas.grassTufts.length];
              if (tuft) ctx.drawImage(tuft, px, py - 12, TILE_SIZE, 14);
            }
          }
          if (belowAir) {
            ctx.fillStyle = 'rgba(8, 12, 18, 0.34)';
            ctx.fillRect(px, py + TILE_SIZE - 4, TILE_SIZE, 4);
            ctx.fillStyle = 'rgba(8, 12, 18, 0.16)';
            ctx.fillRect(px, py + TILE_SIZE - 8, TILE_SIZE, 4);
            if ((Math.abs(x * 37 + y * 13)) % 5 === 0 && (tile === TileId.Dirt || tile === TileId.Stone)) {
              const rootSpr = this.atlas.caveRoots[tile === TileId.Dirt ? 0 : 1];
              if (rootSpr) ctx.drawImage(rootSpr, px, py + TILE_SIZE, TILE_SIZE, 16);
            }
          }
          if (leftAir) {
            ctx.fillStyle = 'rgba(255, 248, 224, 0.1)';
            ctx.fillRect(px, py + (aboveAir ? 4 : 0), 2, TILE_SIZE - (aboveAir ? 4 : 0));
          }
          if (rightAir) {
            ctx.fillStyle = 'rgba(10, 14, 20, 0.28)';
            ctx.fillRect(px + TILE_SIZE - 2, py + (aboveAir ? 4 : 0), 2, TILE_SIZE - (aboveAir ? 4 : 0));
          }
        }

        // Lit furnace warm pixel ember glow right on the front grate
        if (tile === TileId.Furnace) {
          const fs = this.furnaces.get(`${x},${y}`);
          if (fs && fs.active && fs.input && fs.input.count > 0) {
            const flicker = Math.sin(this.animClock * 16 + x) > 0;
            ctx.fillStyle = flicker ? 'rgba(255, 138, 38, 0.72)' : 'rgba(255, 110, 24, 0.56)';
            ctx.fillRect(px + 10, py + 18, 12, 8);
            ctx.fillStyle = '#ffe58a';
            ctx.fillRect(px + 14, py + 20, 4, 4);
          }
        }

        // Progressive pixel mining crack overlay
        const dmg = this.tileDamage.get(this.tileKey(x, y));
        if (dmg && meta.hp > 0) {
          const ratio = Math.min(1, dmg / meta.hp);
          ctx.fillStyle = 'rgba(12, 16, 20, 0.82)';
          ctx.fillRect(px + 10, py + 8, 4, 2);
          ctx.fillRect(px + 14, py + 10, 2, 6);
          if (ratio > 0.35) {
            ctx.fillRect(px + 16, py + 14, 6, 2);
            ctx.fillRect(px + 12, py + 16, 2, 8);
          }
          if (ratio > 0.7) {
            ctx.fillRect(px + 16, py + 18, 4, 4);
            ctx.fillRect(px + 20, py + 22, 6, 2);
          }
        }
      }
    }

    // 4a. Crisp Damaged-Block Health Bar Overlay (rendered above tiles so neighbors never clip it)
    if (this.tileDamage.size > 0) {
      for (const [k, dmg] of this.tileDamage.entries()) {
        if (dmg <= 0) continue;
        const comma = k.indexOf(',');
        const tx = parseInt(k.slice(0, comma), 10);
        const ty = parseInt(k.slice(comma + 1), 10);
        if (tx < startTx - 1 || tx > endTx + 1 || ty < startTy - 1 || ty > endTy + 1) continue;
        if (hiddenInterior.has(k)) continue;
        const tile = this.getTile(tx, ty);
        const meta = TILE_META[tile];
        if (!meta || meta.hp <= 0) continue;
        const hpLeft = Math.max(0, meta.hp - dmg);
        const hpRatio = Math.max(0, Math.min(1, hpLeft / meta.hp));
        const tileX = tx * TILE_SIZE;
        const tileY = ty * TILE_SIZE;

        // Red outline with bloom glow ONLY on the last tile hit by the player,
        // cleared automatically after 3s without hitting again or when player moves away.
        const isLastHit =
          !!this.lastHitTile &&
          this.lastHitTile.tx === tx &&
          this.lastHitTile.ty === ty &&
          this.animClock - this.lastHitTile.at <= 3.0;
        if (isLastHit) {
          const pCx = this.player.x + this.player.width / 2;
          const pCy = this.player.y + this.player.height / 2;
          const distToTile = Math.hypot(tileX + TILE_SIZE / 2 - pCx, tileY + TILE_SIZE / 2 - pCy);
          if (distToTile <= REACH_PX + TILE_SIZE * 0.75) {
            const dmgRatio = 1 - hpRatio;
            const pulse = 0.85 + 0.15 * Math.sin(this.animClock * 10);
            ctx.save();
            // Layered vector bloom outline (zero CPU shadowBlur stall on mobile)
            ctx.strokeStyle = `rgba(255, 38, 38, ${((0.18 + dmgRatio * 0.14) * pulse).toFixed(2)})`;
            ctx.lineWidth = 7;
            ctx.strokeRect(tileX - 1.5, tileY - 1.5, TILE_SIZE + 3, TILE_SIZE + 3);

            ctx.strokeStyle = `rgba(255, 59, 59, ${((0.36 + dmgRatio * 0.2) * pulse).toFixed(2)})`;
            ctx.lineWidth = 4;
            ctx.strokeRect(tileX + 0.25, tileY + 0.25, TILE_SIZE - 0.5, TILE_SIZE - 0.5);

            ctx.strokeStyle = '#ff4444';
            ctx.lineWidth = 1.75;
            ctx.strokeRect(tileX + 1, tileY + 1, TILE_SIZE - 2, TILE_SIZE - 2);

            ctx.fillStyle = `rgba(255, 42, 42, ${(0.08 + dmgRatio * 0.12).toFixed(2)})`;
            ctx.fillRect(tileX + 1, tileY + 1, TILE_SIZE - 2, TILE_SIZE - 2);
            ctx.restore();
          } else {
            this.lastHitTile = null;
          }
        } else if (
          this.lastHitTile &&
          this.lastHitTile.tx === tx &&
          this.lastHitTile.ty === ty
        ) {
          this.lastHitTile = null;
        }

        const bx = tileX + 1;
        const by = Math.max(2, tileY - 9);
        const bw = TILE_SIZE - 2;
        const bh = 6;
        ctx.fillStyle = 'rgba(8, 12, 18, 0.9)';
        ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
        ctx.fillStyle = 'rgba(30, 38, 48, 0.9)';
        ctx.fillRect(bx, by, bw, bh);
        const barCol = hpRatio > 0.6 ? '#4ade80' : hpRatio > 0.3 ? '#facc15' : '#f87171';
        ctx.fillStyle = barCol;
        const fillW = Math.max(1, Math.round(bw * hpRatio));
        ctx.fillRect(bx, by, fillW, bh);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
        ctx.fillRect(bx, by, fillW, 2);
        if (meta.hp >= 20) {
          ctx.font = 'bold 8px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(8, 12, 18, 0.85)';
          ctx.fillText(`${Math.ceil(hpLeft)}/${meta.hp}`, bx + bw / 2 + 0.5, by - 2);
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(`${Math.ceil(hpLeft)}/${meta.hp}`, bx + bw / 2, by - 2.5);
          ctx.textAlign = 'start';
        }
      }
    }

    // 4b. Growing Crops (wheat stages 0..3) & Death Loot Packs
    this.renderCrops(ctx, startTx, endTx, startTy, endTy);
    this.renderDeathBags(ctx);
    this.renderWildlife(ctx);
    this.renderTanks(ctx);
    this.renderHelicopters(ctx);
    this.renderAirDrops(ctx);

    // 5. Dropped item pickups bobbing with subtle glint (hidden inside unauthorized interiors)
    for (const d of this.drops) {
      if (hiddenInterior.has(this.tileKey(Math.floor(d.x / TILE_SIZE), Math.floor(d.y / TILE_SIZE)))) continue;
      const def = ITEMS[d.itemId];
      const spr = def ? this.atlas.itemSprites.get(def.spriteKey) : undefined;
      const bob = Math.sin(this.animClock * 4.2 + d.bobOffset) * 3;
      if (spr) {
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.beginPath();
        ctx.ellipse(d.x, d.y + 8, 7, 2.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.drawImage(spr, d.x - 10, d.y - 12 + bob, 20, 20);
      }
    }

    // 6. Autonomous AI Players (hidden when inside unauthorized/rival locked house interiors)
    for (const s of this.survivors) {
      if ((s.deadTimer || 0) > 0) continue;
      if (hiddenInterior.has(this.tileKey(Math.floor((s.x + 11) / TILE_SIZE), Math.floor((s.y + 22) / TILE_SIZE)))) continue;
      const hostile = !!s.aggro || !!s.alwaysHostile;
      drawSkeletalHumanoid(
        ctx,
        this.atlas,
        s.x + 11,
        s.y + 44,
        s.facing,
        s.animState,
        s.animTime,
        0,
        0,
        0,
        s.hitFlash || 0,
        {
          skinColor: '#e8b996',
          hairColor: s.hairColor,
          outfitColor: s.outfitColor,
          scarfColor: s.scarfColor,
          headArmor: 'none',
          chestArmor: s.armorTier,
          legsArmor: 'none',
          equippedSpriteKey: s.weaponSprite,
          headgear: s.id === 1 ? 'hood' : s.id === 2 ? 'raider_helm' : s.id === 3 ? 'desert_wrap' : 'fur_hood',
        }
      );
      if (hostile || s.hp < s.maxHp) {
        const bw = 32;
        const pct = Math.max(0, Math.min(1, s.hp / Math.max(1, s.maxHp)));
        ctx.fillStyle = 'rgba(10,14,18,0.85)';
        ctx.fillRect(s.x + 11 - bw / 2, s.y - 24, bw, 4);
        ctx.fillStyle = hostile ? '#e8584f' : '#6ee7b7';
        ctx.fillRect(s.x + 11 - bw / 2, s.y - 24, bw * pct, 4);
      }
      ctx.font = '700 11px "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(10,14,18,0.82)';
      ctx.fillText(s.name, s.x + 12, s.y - 10);
      ctx.fillStyle = hostile ? '#ff958a' : '#e8f1f7';
      ctx.fillText(s.name, s.x + 11, s.y - 11);
    }

    // 7. Biome Enemies
    for (const e of this.enemies) {
      if (Math.abs(e.x - (this.camX + w / 2)) > w * 0.75) continue;
      if (hiddenInterior.has(this.tileKey(Math.floor((e.x + e.width / 2) / TILE_SIZE), Math.floor((e.y + e.height / 2) / TILE_SIZE)))) continue;
      drawEnemy(ctx, e);
    }

    // 7.5. Other Online Multiplayer Players
    if (this.mp?.isConnected()) {
      for (const rp of this.mp.remotePlayers.values()) {
        if (hiddenInterior.has(this.tileKey(Math.floor((rp.x + 11) / TILE_SIZE), Math.floor((rp.y + 22) / TILE_SIZE)))) continue;
        drawSkeletalHumanoid(
          ctx,
          this.atlas,
          rp.x + 11,
          rp.y + 44,
          rp.facing,
          rp.animState,
          rp.animTime,
          rp.aimAngle,
          rp.actionProgress,
          rp.bowCharge,
          rp.hurtTimer > 0 ? 0.6 : 0,
          {
            skinColor: '#ecc09d',
            hairColor: '#2d3f50',
            outfitColor: '#2e6b58',
            scarfColor: '#48b8d0',
            headArmor: rp.headArmor || 'none',
            chestArmor: rp.chestArmor || 'none',
            legsArmor: rp.legsArmor || 'none',
            equippedSpriteKey: rp.heldSpriteKey || null,
            equippedKind: rp.equippedKind || undefined,
            headgear: 'hood',
          }
        );
        const bw = 34;
        const pct = Math.max(0, Math.min(1, rp.hp / Math.max(1, rp.maxHp)));
        ctx.fillStyle = 'rgba(10,14,18,0.85)';
        ctx.fillRect(rp.x + 11 - bw / 2, rp.y - 26, bw, 4);
        ctx.fillStyle = '#5eead4';
        ctx.fillRect(rp.x + 11 - bw / 2, rp.y - 26, bw * pct, 4);
        ctx.font = '700 11px "DM Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(10,14,18,0.85)';
        ctx.fillText(rp.name, rp.x + 12, rp.y - 12);
        ctx.fillStyle = '#99f6e4';
        ctx.fillText(rp.name, rp.x + 11, rp.y - 13);
      }
    }

    // 8. Player Character (full skeletal rig + equipment + weapon attachment)
    const p = this.player;
    const eqSlot = p.hotbarIndex >= 0 ? p.inventory[p.hotbarIndex] : null;
    const eqDef = eqSlot ? ITEMS[eqSlot.itemId] : undefined;
    const actionProgress = p.actionTimer > 0 ? 1 - p.actionTimer / Math.max(0.05, p.actionDuration) : 0;

    drawSkeletalHumanoid(
      ctx,
      this.atlas,
      p.x + p.width / 2,
      p.y + p.height,
      p.facing,
      p.animState,
      p.animTime,
      p.aimAngle,
      actionProgress,
      p.bowCharge,
      p.hurtTimer > 0 ? 0.6 : 0,
      {
        skinColor: '#ecc09d',
        hairColor: '#3d281c',
        outfitColor: '#325a70',
        scarfColor: '#d98c3f',
        headArmor: (p.equipment.head && ITEMS[p.equipment.head]?.armorTier) || ('none' as ArmorTier),
        chestArmor: (p.equipment.chest && ITEMS[p.equipment.chest]?.armorTier) || ('none' as ArmorTier),
        legsArmor: (p.equipment.legs && ITEMS[p.equipment.legs]?.armorTier) || ('none' as ArmorTier),
        equippedSpriteKey: eqDef?.spriteKey || null,
        equippedKind: eqDef?.toolKind,
        headgear: 'ranger',
      }
    );

    // 8a. Stealth Camouflage Indicator Badge (Fortnite-style bush hidden icon)
    if (this.playerInBush) {
      ctx.save();
      const pulse = 0.85 + Math.sin(this.animClock * 3.8) * 0.15;
      const hx = p.x + p.width / 2;
      const hy = p.y - 12;
      ctx.font = '700 11px "DM Sans", sans-serif';
      const label = '🌿 متخفٍ';
      const tw = ctx.measureText(label).width + 14;
      ctx.fillStyle = `rgba(16, 32, 22, ${0.82 * pulse})`;
      ctx.beginPath();
      ctx.roundRect(hx - tw / 2, hy - 14, tw, 18, 6);
      ctx.fill();
      ctx.strokeStyle = `rgba(74, 222, 128, ${0.75 * pulse})`;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#6ee7b7';
      ctx.fillText(label, hx, hy - 1);
      ctx.restore();
    }

    // 8b. Ejected Brass Shell Casings
    for (const c of this.shellCasings) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, c.life * 1.6);
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.fillStyle = c.tint;
      ctx.fillRect(-3, -1.2, 6, 2.4);
      ctx.fillStyle = '#fff5cc';
      ctx.fillRect(-2, -1, 2, 1);
      ctx.restore();
    }

    // 9. Projectiles & Supersonic Tracers
    for (const pr of this.projectiles) {
      if (pr.kind === 'bullet' || pr.kind === 'turret_bolt') {
        const tx0 = pr.prevX ?? pr.x - pr.vx * 0.025;
        const ty0 = pr.prevY ?? pr.y - pr.vy * 0.025;
        const trailX = pr.isSniper ? pr.x - Math.cos(pr.rotation) * 76 : (tx0 + pr.x) * 0.5 - Math.cos(pr.rotation) * 26;
        const trailY = pr.isSniper ? pr.y - Math.sin(pr.rotation) * 76 : (ty0 + pr.y) * 0.5 - Math.sin(pr.rotation) * 26;
        ctx.save();
        const grad = ctx.createLinearGradient(trailX, trailY, pr.x, pr.y);
        if (pr.isSniper) {
          grad.addColorStop(0, 'rgba(110, 235, 255, 0)');
          grad.addColorStop(0.5, 'rgba(130, 240, 255, 0.72)');
          grad.addColorStop(1, 'rgba(255, 250, 220, 0.98)');
          ctx.strokeStyle = grad;
          ctx.lineWidth = 3.2;
        } else if (pr.kind === 'turret_bolt') {
          grad.addColorStop(0, 'rgba(255, 110, 80, 0)');
          grad.addColorStop(1, 'rgba(255, 150, 115, 0.95)');
          ctx.strokeStyle = grad;
          ctx.lineWidth = 2.4;
        } else {
          grad.addColorStop(0, 'rgba(255, 185, 70, 0)');
          grad.addColorStop(1, 'rgba(255, 240, 170, 0.95)');
          ctx.strokeStyle = grad;
          ctx.lineWidth = 2.2;
        }
        ctx.beginPath();
        ctx.moveTo(trailX, trailY);
        ctx.lineTo(pr.x, pr.y);
        ctx.stroke();
        ctx.restore();
      }
      ctx.save();
      ctx.translate(pr.x, pr.y);
      ctx.rotate(pr.rotation);
      if (pr.kind === 'arrow') {
        ctx.fillStyle = '#a67443';
        ctx.fillRect(-11, -1, 20, 2);
        ctx.fillStyle = '#dce6f0';
        ctx.fillRect(7, -2.5, 5, 5);
        ctx.fillStyle = '#d9534f';
        ctx.fillRect(-12, -3, 4, 6);
      } else if (pr.kind === 'bolt') {
        ctx.fillStyle = '#475569';
        ctx.fillRect(-12, -1.5, 22, 3);
        ctx.fillStyle = '#9fe3ff';
        ctx.fillRect(8, -2.5, 6, 5);
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(-12, -3, 3, 6);
      } else if (pr.kind === 'bullet' || pr.kind === 'turret_bolt') {
        ctx.fillStyle = pr.isSniper ? '#dff8ff' : pr.kind === 'turret_bolt' ? '#ff7c61' : '#ffe694';
        ctx.fillRect(pr.isSniper ? -10 : -8, -1.6, pr.isSniper ? 20 : 15, 3.2);
      } else if (pr.kind === 'grenade' || pr.kind === 'launcher_grenade') {
        const spr = this.atlas.itemSprites.get('item_grenade');
        if (spr) ctx.drawImage(spr, -10, -10, 20, 20);
        if (pr.kind === 'launcher_grenade') {
          ctx.fillStyle = 'rgba(255, 195, 90, 0.75)';
          ctx.beginPath();
          ctx.arc(-8, 0, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (pr.kind === 'rocket') {
        ctx.fillStyle = '#4c5c43';
        ctx.fillRect(-10, -3.5, 16, 7);
        ctx.fillStyle = '#c94338';
        ctx.fillRect(6, -3.5, 6, 7);
        ctx.fillStyle = '#ff9824';
        ctx.beginPath();
        ctx.arc(-11, 0, 4 + Math.random() * 2.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (pr.kind === 'flame') {
        // Multi-stage pressurized plasma-fire jet: cyan-white igniter → solar yellow → fiery orange → crimson smoke
        const t = Math.max(0, pr.life / (pr.maxLife || 0.5));
        const r = 6.5 + (1 - t) * 21;
        const grad = ctx.createRadialGradient(0, 0, 1, 0, 0, r);
        if (t > 0.78) {
          grad.addColorStop(0, 'rgba(215, 250, 255, 0.95)');
          grad.addColorStop(0.42, 'rgba(255, 242, 165, 0.90)');
          grad.addColorStop(1, 'rgba(255, 145, 32, 0)');
        } else if (t > 0.42) {
          grad.addColorStop(0, `rgba(255, 246, 178, ${0.9 * t + 0.1})`);
          grad.addColorStop(0.48, `rgba(255, 128, 22, ${0.86 * t})`);
          grad.addColorStop(1, 'rgba(215, 42, 8, 0)');
        } else {
          grad.addColorStop(0, `rgba(255, 118, 24, ${0.72 * t + 0.12})`);
          grad.addColorStop(0.55, `rgba(175, 36, 14, ${0.58 * t})`);
          grad.addColorStop(1, 'rgba(38, 30, 28, 0)');
        }
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (pr.kind === 'satchel') {
        const spr = this.atlas.itemSprites.get('item_satchel_charge');
        if (spr) ctx.drawImage(spr, -11, -11, 22, 22);
        if (Math.sin(this.animClock * 28) > 0) {
          ctx.fillStyle = '#ffe066';
          ctx.beginPath();
          ctx.arc(3, -8, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (pr.kind === 'c4') {
        const spr = this.atlas.itemSprites.get('item_c4_charge');
        if (spr) ctx.drawImage(spr, -11, -11, 22, 22);
        const blinkFreq = pr.life < 0.7 ? 26 : 12;
        if (Math.sin(this.animClock * blinkFreq) > 0) {
          ctx.fillStyle = 'rgba(255, 59, 48, 0.9)';
          ctx.beginPath();
          ctx.arc(0, 0, 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // 9b. Render active burning wood block glow overlay
    if (this.burningTiles.size > 0) {
      ctx.save();
      for (const key of this.burningTiles.keys()) {
        const comma = key.indexOf(',');
        const tx = Number(key.slice(0, comma));
        const ty = Number(key.slice(comma + 1));
        const bx = tx * TILE_SIZE;
        const by = ty * TILE_SIZE;
        const flick = 0.25 + Math.sin(this.animClock * 22 + tx * 3 + ty * 7) * 0.1;
        ctx.fillStyle = `rgba(255, 110, 24, ${flick})`;
        ctx.fillRect(bx, by, TILE_SIZE, TILE_SIZE);
      }
      ctx.restore();
    }

    // 10. Translucent green buildable area + ghost preview cursor during gameplay
    if (this.mode === 'PLAYING') {
      const target = this.getTargetWorldPos();
      const gx = target.tx * TILE_SIZE;
      const gy = target.ty * TILE_SIZE;
      const isBuildMode = this.activeBuildTile !== null;
      const isUpgrade = this.upgradeMode || eqDef?.toolKind === 'upgrade';

      if (isBuildMode || isUpgrade) {
        const pcx = this.player.x + this.player.width / 2;
        const pcy = this.player.y + 18;
        const rTiles = Math.ceil(REACH_PX / TILE_SIZE);
        const minTx = Math.floor(pcx / TILE_SIZE) - rTiles;
        const maxTx = Math.floor(pcx / TILE_SIZE) + rTiles;
        const minTy = Math.max(1, Math.floor(pcy / TILE_SIZE) - rTiles);
        const maxTy = Math.min(WORLD_HEIGHT - 2, Math.floor(pcy / TILE_SIZE) + rTiles);

        ctx.save();
        for (let ty = minTy; ty <= maxTy; ty++) {
          for (let tx = minTx; tx <= maxTx; tx++) {
            const tileCx = tx * TILE_SIZE + 16;
            const tileCy = ty * TILE_SIZE + 16;
            if (Math.hypot(tileCx - pcx, tileCy - pcy) > REACH_PX) continue;
            const isRaidLad = this.activeBuildTile === TileId.Ladder;
            const blockedClaim = !isRaidLad && !!this.isProtectedFrom(tx, ty, 'Ranger (You)');
            const tHere = this.getTile(tx, ty);
            if (isBuildMode) {
              const empty = tHere === TileId.Air || tHere === TileId.Water;
              const ladderBlocked = isRaidLad && empty && !this.canPlaceLadderAt(tx, ty);
              if (blockedClaim || ladderBlocked) {
                ctx.fillStyle = 'rgba(248, 113, 113, 0.11)';
                ctx.fillRect(tx * TILE_SIZE, ty * TILE_SIZE, TILE_SIZE, TILE_SIZE);
              } else if (empty) {
                ctx.fillStyle = 'rgba(74, 222, 128, 0.12)';
                ctx.fillRect(tx * TILE_SIZE, ty * TILE_SIZE, TILE_SIZE, TILE_SIZE);
                ctx.strokeStyle = 'rgba(110, 231, 183, 0.22)';
                ctx.lineWidth = 1;
                ctx.strokeRect(tx * TILE_SIZE + 0.5, ty * TILE_SIZE + 0.5, TILE_SIZE - 1, TILE_SIZE - 1);
              }
            } else if (isUpgrade) {
              if (!blockedClaim && TILE_META[tHere]?.upgradesTo) {
                ctx.fillStyle = 'rgba(74, 222, 128, 0.18)';
                ctx.fillRect(tx * TILE_SIZE, ty * TILE_SIZE, TILE_SIZE, TILE_SIZE);
                ctx.strokeStyle = 'rgba(110, 231, 183, 0.45)';
                ctx.lineWidth = 1;
                ctx.strokeRect(tx * TILE_SIZE + 0.5, ty * TILE_SIZE + 0.5, TILE_SIZE - 1, TILE_SIZE - 1);
              }
            }
          }
        }
        ctx.restore();
      }

      if (this.activeBuildTile !== null) {
        const isDoorPreview =
          this.activeBuildTile === TileId.DoorWoodClosed || this.activeBuildTile === TileId.DoorMetalClosed;
        const isRaidLad = this.activeBuildTile === TileId.Ladder;
        let previewTx = target.tx;
        if (isRaidLad && TILE_META[this.getTile(previewTx, target.ty)].solid) {
          const pCx = this.player.x + this.player.width / 2;
          const snapTx = previewTx + (pCx < (previewTx + 0.5) * TILE_SIZE ? -1 : 1);
          const snapT = this.getTile(snapTx, target.ty);
          if (snapT === TileId.Air || snapT === TileId.Water) previewTx = snapTx;
        }
        const pgx = previewTx * TILE_SIZE;
        const blockedByPublic =
          this.activeBuildTile === TileId.ClaimBeacon && !!this.getPublicZoneBlockingClaim(previewTx, target.ty, 12);
        const ladderValid = !isRaidLad || this.canPlaceLadderAt(previewTx, target.ty);
        const canPlaceHere =
          !blockedByPublic &&
          ladderValid &&
          (isRaidLad || !this.isProtectedFrom(previewTx, target.ty, 'Ranger (You)')) &&
          (this.getTile(previewTx, target.ty) === TileId.Air || this.getTile(previewTx, target.ty) === TileId.Water);
        ctx.globalAlpha = 0.72;
        if (isDoorPreview) {
          const tallSpr = this.atlas.tallDoors.get(this.activeBuildTile);
          if (tallSpr) ctx.drawImage(tallSpr, pgx, gy - TILE_SIZE, TILE_SIZE, TILE_SIZE * 2);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = canPlaceHere ? '#6ee7b7' : '#f87171';
          ctx.lineWidth = 2;
          ctx.strokeRect(pgx + 1, gy - TILE_SIZE + 1, TILE_SIZE - 2, TILE_SIZE * 2 - 2);
        } else if (isRaidLad) {
          const wallSide = this.getLadderWallSide(previewTx, target.ty);
          const ladSpr =
            wallSide === 'left'
              ? this.atlas.sideLadderLeft
              : wallSide === 'right'
              ? this.atlas.sideLadderRight
              : this.atlas.getTileSprite(TileId.Ladder, 0);
          if (ladSpr) ctx.drawImage(ladSpr, pgx, gy, TILE_SIZE, TILE_SIZE);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = canPlaceHere ? '#6ee7b7' : '#f87171';
          ctx.lineWidth = 2;
          ctx.strokeRect(pgx + 1, gy + 1, TILE_SIZE - 2, TILE_SIZE - 2);
        } else {
          const spr = this.atlas.getTileSprite(this.activeBuildTile, 0);
          if (spr) ctx.drawImage(spr, pgx, gy, TILE_SIZE, TILE_SIZE);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = canPlaceHere ? '#6ee7b7' : '#f87171';
          ctx.lineWidth = 2;
          ctx.strokeRect(pgx + 1, gy + 1, TILE_SIZE - 2, TILE_SIZE - 2);
        }
      } else if (isUpgrade) {
        const canUpg =
          !this.isProtectedFrom(target.tx, target.ty, 'Ranger (You)') &&
          !!TILE_META[this.getTile(target.tx, target.ty)]?.upgradesTo;
        ctx.strokeStyle = canUpg ? '#6ee7b7' : '#ffd166';
        ctx.lineWidth = 2;
        ctx.strokeRect(gx + 1, gy + 1, TILE_SIZE - 2, TILE_SIZE - 2);
      } else if (!this.settings.showTouchControls) {
        ctx.strokeStyle = 'rgba(255, 245, 214, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(gx + 1, gy + 1, TILE_SIZE - 2, TILE_SIZE - 2);
      }
    }

    // 10b. Unauthorized House Interior Blackout Mask (hides everything inside while keeping exterior walls/doors visible)
    if (hiddenInterior.size > 0) {
      ctx.fillStyle = '#040609';
      for (const k of hiddenInterior) {
        const comma = k.indexOf(',');
        const tx = parseInt(k.slice(0, comma), 10);
        const ty = parseInt(k.slice(comma + 1), 10);
        ctx.fillRect(tx * TILE_SIZE, ty * TILE_SIZE, TILE_SIZE, TILE_SIZE);
      }
    }

    // 11. VFX Pooled Particles & Floating Combat Numbers
    this.vfx.render(ctx);

    ctx.restore();

    // 12. Performance-friendly Quarter-Res Dynamic Lighting Overlay & Emissive Bloom Pass
    this.renderLightmap(ctx, w, h, startTx, endTx, startTy, endTy, biome, hiddenInterior);
    this.renderBloom(ctx, w, h, startTx, endTx, startTy, endTy, biome, hiddenInterior);

    // 13. Roof-Blocked Physical Weather Overlay (rain stops on roofs/ground and bounces off surfaces)
    if (biome !== 'underground' && this.weather !== 'clear') {
      this.renderWeatherOverlay(ctx, w, h, startTx, endTx, !!playerIndoorSet);
    }
    if (this.lightningFlash > 0.01) {
      ctx.fillStyle = `rgba(235, 244, 255, ${this.lightningFlash * 0.55})`;
      ctx.fillRect(0, 0, w, h);
    }

    // 13b. 94% Exterior Blackout when player is inside an enclosed roofed building
    if (playerIndoorSet && playerIndoorSet.size > 0) {
      ctx.save();
      ctx.translate(-Math.round(this.camX + shakeX), -Math.round(this.camY + shakeY));
      ctx.fillStyle = 'rgba(3, 5, 9, 0.94)';
      ctx.beginPath();
      ctx.rect(this.camX + shakeX - 64, this.camY + shakeY - 64, w + 128, h + 128);
      for (const k of playerIndoorSet) {
        const comma = k.indexOf(',');
        const tx = parseInt(k.slice(0, comma), 10);
        const ty = parseInt(k.slice(comma + 1), 10);
        ctx.rect(tx * TILE_SIZE, ty * TILE_SIZE, TILE_SIZE, TILE_SIZE);
      }
      ctx.fill('evenodd');
      ctx.restore();
    }

    // 14. Sniper Laser Sight (zoom-out wide view, no circular scope vignette) & Hit-Marker
    if (this.mode === 'PLAYING') {
      const p = this.player;
      const aimWorldDist = 175 + 210 * this.scopeZoomBlend;
      const reticleScreenX = !this.settings.showTouchControls
        ? Math.max(40, Math.min(w - 40, this.input.mouseX / Math.max(0.22, this.cameraZoom)))
        : Math.max(60, Math.min(w - 60, p.x + p.width / 2 + Math.cos(p.aimAngle) * aimWorldDist - this.camX));
      const reticleScreenY = !this.settings.showTouchControls
        ? Math.max(40, Math.min(h - 40, this.input.mouseY / Math.max(0.22, this.cameraZoom)))
        : Math.max(50, Math.min(h - 50, p.y + 16 + Math.sin(p.aimAngle) * aimWorldDist - this.camY));

      if (this.isScoped && this.hasScopeWeaponEquipped()) {
        const startX = p.x + p.width / 2 + Math.cos(p.aimAngle) * 28;
        const startY = p.y + 15 + Math.sin(p.aimAngle) * 28;
        const cosA = Math.cos(p.aimAngle);
        const sinA = Math.sin(p.aimAngle);
        const maxLaserDist = 1280;
        const step = 6;
        let hitX = startX + cosA * maxLaserDist;
        let hitY = startY + sinA * maxLaserDist;
        let lockedTarget = false;

        for (let d = step; d <= maxLaserDist; d += step) {
          const rx = startX + cosA * d;
          const ry = startY + sinA * d;
          const rtx = Math.floor(rx / TILE_SIZE);
          const rty = Math.floor(ry / TILE_SIZE);
          if (rty < 0 || rty >= WORLD_HEIGHT) {
            hitX = rx;
            hitY = ry;
            break;
          }
          if (TILE_META[this.getTile(rtx, rty)].solid) {
            hitX = rx;
            hitY = ry;
            break;
          }
          let entityHit = false;
          for (const e of this.enemies) {
            if (e.deadTimer > 0) continue;
            if (rx >= e.x && rx <= e.x + e.width && ry >= e.y && ry <= e.y + e.height) {
              hitX = rx;
              hitY = ry;
              lockedTarget = true;
              entityHit = true;
              break;
            }
          }
          if (!entityHit) {
            for (const s of this.survivors) {
              if ((s.deadTimer || 0) > 0) continue;
              if (rx >= s.x && rx <= s.x + 22 && ry >= s.y && ry <= s.y + 44) {
                hitX = rx;
                hitY = ry;
                lockedTarget = true;
                entityHit = true;
                break;
              }
            }
          }
          if (!entityHit) {
            for (const wl of this.wildlife) {
              if (rx >= wl.x - 4 && rx <= wl.x + wl.width + 4 && ry >= wl.y - 4 && ry <= wl.y + wl.height + 4) {
                hitX = rx;
                hitY = ry;
                lockedTarget = true;
                entityHit = true;
                break;
              }
            }
          }
          if (entityHit) break;
        }

        const ox = Math.round(this.camX + shakeX);
        const oy = Math.round(this.camY + shakeY);
        const sx0 = startX - ox;
        const sy0 = startY - oy;
        const sx1 = hitX - ox;
        const sy1 = hitY - oy;

        ctx.save();
        // Outer soft red tactical laser glow
        const beamGrad = ctx.createLinearGradient(sx0, sy0, sx1, sy1);
        beamGrad.addColorStop(0, 'rgba(255, 62, 62, 0.72)');
        beamGrad.addColorStop(0.75, 'rgba(255, 42, 42, 0.42)');
        beamGrad.addColorStop(1, 'rgba(255, 58, 58, 0.78)');
        ctx.strokeStyle = beamGrad;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(sx1, sy1);
        ctx.stroke();

        // Crisp inner bright laser core
        ctx.strokeStyle = 'rgba(255, 224, 224, 0.96)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(sx1, sy1);
        ctx.stroke();

        // Impact laser dot (brighter & slightly larger when locked on a target)
        const pulse = 1 + Math.sin(this.animClock * 16) * 0.22;
        const dotR = (lockedTarget ? 7.5 : 5.2) * pulse;
        const dotGrad = ctx.createRadialGradient(sx1, sy1, 0.5, sx1, sy1, dotR * 2.1);
        dotGrad.addColorStop(0, 'rgba(255, 255, 255, 1)');
        dotGrad.addColorStop(0.32, 'rgba(255, 64, 64, 0.95)');
        dotGrad.addColorStop(1, 'rgba(255, 32, 32, 0)');
        ctx.fillStyle = dotGrad;
        ctx.beginPath();
        ctx.arc(sx1, sy1, dotR * 2.1, 0, Math.PI * 2);
        ctx.fill();

        // Subtle distance readout next to the laser endpoint
        const distMeters = Math.round(Math.hypot(hitX - startX, hitY - startY) / 16);
        ctx.font = '700 11px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillStyle = 'rgba(255, 196, 196, 0.9)';
        ctx.fillText(`${distMeters}m`, sx1 + 10, sy1 - 8);
        ctx.restore();
      }

      if (this.hitMarkerTimer > 0) {
        const a = Math.min(1, this.hitMarkerTimer / 0.14);
        const hx = this.settings.showTouchControls ? w * 0.5 : reticleScreenX;
        const hy = this.settings.showTouchControls ? h * 0.44 : reticleScreenY;
        ctx.save();
        ctx.strokeStyle = `rgba(255, 232, 130, ${a})`;
        ctx.lineWidth = 2.6;
        const gap = 5;
        const arm = 12;
        ctx.beginPath();
        ctx.moveTo(hx - arm, hy - arm);
        ctx.lineTo(hx - gap, hy - gap);
        ctx.moveTo(hx + gap, hy - gap);
        ctx.lineTo(hx + arm, hy - arm);
        ctx.moveTo(hx - arm, hy + arm);
        ctx.lineTo(hx - gap, hy + gap);
        ctx.moveTo(hx + gap, hy + gap);
        ctx.lineTo(hx + arm, hy + arm);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Soft foggy blue underwater atmosphere: diffused mist haze, feathered vignette, blurred light shafts & gentle orbs
    if (this.underwaterBlend > 0.01) {
      const uw = Math.min(1, this.underwaterBlend);
      ctx.save();

      // Diffused vertical atmospheric haze (brighter misty aqua near surface -> soft deep fog below)
      const mist = ctx.createLinearGradient(0, 0, 0, h);
      mist.addColorStop(0, `rgba(48, 152, 198, ${0.26 * uw})`);
      mist.addColorStop(0.45, `rgba(18, 92, 146, ${0.38 * uw})`);
      mist.addColorStop(1, `rgba(8, 46, 86, ${0.56 * uw})`);
      ctx.fillStyle = mist;
      ctx.fillRect(0, 0, w, h);

      // Smoothly feathered radial depth fog (zero harsh edge rings)
      const vig = ctx.createRadialGradient(w * 0.5, h * 0.42, Math.min(w, h) * 0.08, w * 0.5, h * 0.5, Math.max(w, h) * 0.85);
      vig.addColorStop(0, `rgba(86, 192, 224, ${0.06 * uw})`);
      vig.addColorStop(0.42, `rgba(22, 102, 152, ${0.18 * uw})`);
      vig.addColorStop(0.76, `rgba(8, 46, 84, ${0.38 * uw})`);
      vig.addColorStop(1, `rgba(4, 22, 48, ${0.58 * uw})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);

      // Ultra-soft feathered underwater mist light veils (no sharp polygon edges)
      for (let i = 0; i < 4; i++) {
        const cx = ((i + 0.5) * w) / 4 + Math.sin(this.animClock * 0.42 + i * 1.9) * (w * 0.08);
        const cy = h * (0.12 + (i % 2) * 0.08);
        const rad = Math.max(w, h) * (0.28 + (i % 2) * 0.08);
        const ray = ctx.createRadialGradient(cx, cy, rad * 0.04, cx + 32, cy + rad * 0.36, rad);
        ray.addColorStop(0, `rgba(170, 238, 255, ${0.11 * uw})`);
        ray.addColorStop(0.5, `rgba(110, 210, 240, ${0.045 * uw})`);
        ray.addColorStop(1, 'rgba(70, 180, 220, 0)');
        ctx.fillStyle = ray;
        ctx.fillRect(0, 0, w, h);
      }

      // Drifting translucent fog clouds swaying smoothly across view
      for (let i = 0; i < 3; i++) {
        const fx = ((this.animClock * (14 + i * 5) + i * w * 0.45) % (w + 480)) - 240;
        const fy = h * (0.35 + i * 0.22) + Math.sin(this.animClock * 0.5 + i * 2.1) * 18;
        const fw = Math.max(w, 600) * 0.52;
        const fogBank = ctx.createRadialGradient(fx, fy, fw * 0.06, fx, fy, fw * 0.65);
        fogBank.addColorStop(0, `rgba(92, 186, 220, ${0.11 * uw})`);
        fogBank.addColorStop(0.55, `rgba(42, 128, 174, ${0.055 * uw})`);
        fogBank.addColorStop(1, 'rgba(18, 76, 120, 0)');
        ctx.fillStyle = fogBank;
        ctx.fillRect(0, 0, w, h);
      }

      // Soft out-of-focus rising water mist specks
      for (let i = 0; i < 12; i++) {
        const sx = (i * 197 + Math.sin(this.animClock * 0.6 + i) * 26) % w;
        const sy = (h - ((this.animClock * (18 + (i % 4) * 6) + i * 83) % h) + h) % h;
        const r = 4.5 + (i % 3) * 3.2;
        const orb = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
        orb.addColorStop(0, `rgba(218, 248, 255, ${0.28 * uw})`);
        orb.addColorStop(0.55, `rgba(146, 224, 248, ${0.1 * uw})`);
        orb.addColorStop(1, 'rgba(120, 210, 240, 0)');
        ctx.fillStyle = orb;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  // Determines whether a ladder mounts in side-profile protruding off a left or right building wall
  private getLadderWallSide(tx: number, ty: number): 'left' | 'right' | 'center' {
    const leftSolid = TILE_META[this.getTile(tx - 1, ty)].solid;
    const rightSolid = TILE_META[this.getTile(tx + 1, ty)].solid;
    if (leftSolid && !rightSolid) return 'left';
    if (rightSolid && !leftSolid) return 'right';
    if (leftSolid && rightSolid) return 'center';

    // Continue the exact same wall side up/down along connected ladder segments (e.g. sticking past a roofline)
    for (const dy of [1, -1, 2, -2]) {
      const nt = this.getTile(tx, ty + dy);
      if (nt !== TileId.Ladder) continue;
      const nLeft = TILE_META[this.getTile(tx - 1, ty + dy)].solid;
      const nRight = TILE_META[this.getTile(tx + 1, ty + dy)].solid;
      if (nLeft && !nRight) return 'left';
      if (nRight && !nLeft) return 'right';
    }
    return 'center';
  }

  private renderWavingClaimFlag(
    ctx: CanvasRenderingContext2D,
    tx: number,
    ty: number,
    px: number,
    py: number
  ): void {
    const claim = this.claims.find((c) => c.tx === tx && c.ty === ty);
    const isOwn = !claim || claim.owner === 'Ranger (You)';
    const stormMul = this.weather === 'storm' ? 1.85 : this.weather === 'rain' ? 1.3 : 1.0;

    // Armored stone & steel territory plinth anchored to ground
    ctx.fillStyle = '#1e2730';
    ctx.fillRect(px + 4, py + 27, 16, 5);
    ctx.fillStyle = '#52606e';
    ctx.fillRect(px + 5, py + 28, 14, 3);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(px + 5, py + 27, 14, 1);
    ctx.fillStyle = '#334155';
    ctx.fillRect(px + 7, py + 23, 8, 4);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(px + 8, py + 24, 6, 2);

    // Tall metallic mast pole extending slightly above tile top for heroic silhouette
    const poleX = px + 9;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(poleX - 1, py - 10, 4, 34);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(poleX, py - 10, 2, 34);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(poleX, py - 10, 1, 34);

    // Brass finial spearhead / glowing territory orb at pole crown
    ctx.fillStyle = '#b45309';
    ctx.fillRect(poleX - 1, py - 14, 4, 4);
    ctx.fillStyle = isOwn ? '#34d399' : '#f87171';
    ctx.fillRect(poleX, py - 15, 2, 3);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(poleX, py - 15, 1, 1);

    // Billowing multi-slice wind-animated banner cloth (emerald-gold for player, crimson-gold for rivals)
    const clothBaseY = py - 9;
    const clothLen = 22;
    const mainLight = isOwn ? '#34d399' : '#f87171';
    const mainMid = isOwn ? '#10b981' : '#dc2626';
    const mainDark = isOwn ? '#047857' : '#991b1b';
    const trimCol = '#facc15';

    for (let i = 0; i < clothLen; i++) {
      const t = i / clothLen;
      const wave = Math.sin(this.animClock * 5.6 * stormMul - i * 0.42 + tx * 0.7) * (0.4 + t * 2.3);
      const foldShade = Math.cos(this.animClock * 5.6 * stormMul - i * 0.42 + tx * 0.7);
      const sy = Math.round(clothBaseY + wave);
      // Swallowtail V-notch cut at the trailing end of the banner
      const fullH = 14;
      const notch = i > 16 ? Math.floor((i - 16) * 0.85) : 0;
      const topH = Math.max(2, Math.floor(fullH / 2) - notch);

      const bodyCol = foldShade > 0.28 ? mainLight : foldShade < -0.28 ? mainDark : mainMid;
      ctx.fillStyle = bodyCol;
      if (notch > 0) {
        ctx.fillRect(poleX + 2 + i, sy, 1, topH);
        ctx.fillRect(poleX + 2 + i, sy + fullH - topH, 1, topH);
      } else {
        ctx.fillRect(poleX + 2 + i, sy, 1, fullH);
      }

      // Gold top & bottom banner trim
      ctx.fillStyle = trimCol;
      ctx.fillRect(poleX + 2 + i, sy, 1, 1);
      ctx.fillRect(poleX + 2 + i, sy + fullH - 1, 1, 1);

      // Center diamond territory emblem rippling with the fabric
      if (i >= 6 && i <= 12) {
        const distCenter = Math.abs(i - 9);
        const crestH = Math.max(1, 4 - distCenter);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(poleX + 2 + i, sy + 7 - crestH, 1, crestH * 2);
      }
    }

    // Progressive crack overlay if beacon is taking raid damage
    const dmg = this.tileDamage.get(this.tileKey(tx, ty));
    const maxHp = TILE_META[TileId.ClaimBeacon].hp;
    if (dmg && maxHp > 0) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.85)';
      ctx.fillRect(px + 6, py + 24, Math.max(2, Math.round(14 * Math.max(0, 1 - dmg / maxHp))), 2);
    }
  }

  private renderWeatherOverlay(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    startTx: number,
    endTx: number,
    isIndoors = false
  ): void {
    const t = this.animClock;
    if (this.weather === 'rain' || this.weather === 'storm') {
      const isStorm = this.weather === 'storm';
      if (!isIndoors) {
        ctx.fillStyle = isStorm ? 'rgba(18, 28, 46, 0.24)' : 'rgba(28, 42, 62, 0.12)';
        ctx.fillRect(0, 0, w, h);
      }

      // Raycast sky-down per column so roofs, ceilings, platforms, terrain & water physically block rain
      const impactByTx = new Map<number, { y: number; isWater: boolean }>();
      for (let tx = startTx - 3; tx <= endTx + 4; tx++) {
        for (let ty = 0; ty < WORLD_HEIGHT; ty++) {
          const tile = this.getTile(tx, ty);
          const meta = TILE_META[tile];
          if (meta.solid || meta.platform || meta.liquid) {
            impactByTx.set(tx, {
              y: tile === TileId.Water ? ty * TILE_SIZE + 4 : ty * TILE_SIZE,
              isWater: tile === TileId.Water,
            });
            break;
          }
        }
      }

      const speed = isStorm ? 720 : 520;
      const streakDx = isStorm ? -6 : -3;
      const streakDy = isStorm ? 22 : 15;
      const lanesPerCol = isStorm ? (this.settings.graphics === 'low' ? 1 : 2) : 1;

      ctx.save();
      ctx.translate(-Math.round(this.camX), -Math.round(this.camY));
      ctx.strokeStyle = isStorm ? 'rgba(176, 210, 242, 0.48)' : 'rgba(182, 216, 245, 0.38)';
      ctx.lineWidth = isStorm ? 1.5 : 1.15;
      ctx.beginPath();

      const viewTop = Math.max(0, this.camY - 40);
      const viewBot = this.camY + h + 24;

      for (let tx = startTx - 1; tx <= endTx + 3; tx++) {
        const hit = impactByTx.get(tx);
        const maxDropY = hit ? hit.y : viewBot;
        if (maxDropY <= viewTop) continue;
        const fallTop = Math.max(0, this.camY - 120);
        const span = Math.max(96, maxDropY - fallTop);

        for (let lane = 0; lane < lanesPerCol; lane++) {
          const colHash = Math.sin(tx * 12.9898 + lane * 78.233) * 43758.5453;
          const frac = colHash - Math.floor(colHash);
          const colSeed = frac * span;
          const laneOffset = ((lane + 0.5) / lanesPerCol) * TILE_SIZE * 0.75 + frac * 8;
          const dropY = fallTop + ((t * (speed + ((Math.abs(tx) + lane) % 4) * 38) + colSeed) % span);
          if (dropY < viewTop || dropY > Math.min(maxDropY, viewBot)) continue;

          const baseX = tx * TILE_SIZE + (laneOffset % TILE_SIZE);
          const startY = Math.max(fallTop, dropY - streakDy);
          const ratio = (dropY - startY) / Math.max(1, streakDy);
          ctx.moveTo(baseX - streakDx * ratio, startY);
          ctx.lineTo(baseX, dropY);
        }
      }
      ctx.stroke();

      // Ground / Roof / Water Raindrop Bounce Splashes
      const splashRate = isStorm ? 4.2 : 3.0;
      const bounceCount = this.settings.graphics === 'low' ? 1 : 2;
      for (let tx = startTx; tx <= endTx; tx++) {
        const hit = impactByTx.get(tx);
        if (!hit || hit.y < this.camY - 14 || hit.y > this.camY + h + 14) continue;
        for (let k = 0; k < bounceCount; k++) {
          const hVal = Math.sin(tx * 91.7 + k * 47.3) * 1941.7;
          const frac = hVal - Math.floor(hVal);
          const phase = (t * splashRate + frac * 3.7) % 1;
          if (phase > 0.44) continue;
          const u = phase / 0.44;
          const hitX = tx * TILE_SIZE + 5 + Math.floor(frac * 22);
          const arcY = hit.y - Math.sin(u * Math.PI) * (isStorm ? 8.5 : 5.5);
          const spread = u * (isStorm ? 8 : 5.5);
          const alpha = (1 - u) * (hit.isWater ? 0.75 : 0.62);

          ctx.fillStyle = hit.isWater ? `rgba(210, 245, 255, ${alpha})` : `rgba(195, 224, 248, ${alpha})`;
          ctx.fillRect(Math.round(hitX - spread), Math.round(arcY), 2, 2);
          ctx.fillRect(Math.round(hitX + spread - 1), Math.round(arcY), 2, 2);
          ctx.fillRect(Math.round(hitX - spread * 0.7), Math.round(hit.y - 1), Math.max(2, Math.round(spread * 1.4)), 1);
        }
      }
      ctx.restore();
    } else if (this.weather === 'snow') {
      ctx.fillStyle = 'rgba(215, 232, 248, 0.08)';
      ctx.fillRect(0, 0, w, h);
      const count = this.settings.graphics === 'low' ? 22 : 48;
      ctx.fillStyle = 'rgba(242, 249, 255, 0.72)';
      for (let i = 0; i < count; i++) {
        const seed = i * 61.9;
        const px = ((seed * 19.3 + t * (16 + (i % 3) * 8) + Math.sin(t * 1.4 + i) * 18) % (w + 40) + (w + 40)) % (w + 40) - 20;
        const py = ((seed * 11.7 + t * (48 + (i % 4) * 16)) % (h + 24)) - 12;
        const r = i % 3 === 0 ? 2.4 : 1.6;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (this.weather === 'fog') {
      const drift = Math.sin(t * 0.25) * 40;
      const g = ctx.createLinearGradient(0, h * 0.25, 0, h);
      g.addColorStop(0, 'rgba(186, 204, 218, 0.06)');
      g.addColorStop(0.55, 'rgba(196, 212, 224, 0.22)');
      g.addColorStop(1, 'rgba(165, 184, 198, 0.32)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(220, 232, 242, 0.1)';
      ctx.beginPath();
      ctx.ellipse(w * 0.3 + drift, h * 0.68, w * 0.38, 56, 0, 0, Math.PI * 2);
      ctx.ellipse(w * 0.72 - drift, h * 0.54, w * 0.32, 48, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private renderSkyAndParallax(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    biome: BiomeId,
    enableHaze: boolean
  ): void {
    const night = this.getNightDarkness();
    const dusk =
      Math.max(0, 1 - Math.abs(this.timeOfDay - 0.75) * 7.5) +
      Math.max(0, 1 - Math.abs(this.timeOfDay - 0.25) * 7.5);

    // Rich multi-stop atmospheric sky gradient keyed to time & biome
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    if (biome === 'underground') {
      sky.addColorStop(0, '#0a0e14');
      sky.addColorStop(0.55, '#131922');
      sky.addColorStop(1, '#1d2430');
    } else if (night > 0.45) {
      sky.addColorStop(0, '#060c1b');
      sky.addColorStop(0.45, '#101f3a');
      sky.addColorStop(0.8, '#1b3154');
      sky.addColorStop(1, '#284061');
    } else if (dusk > 0.2) {
      sky.addColorStop(0, '#1e2e57');
      sky.addColorStop(0.38, '#6e4563');
      sky.addColorStop(0.68, '#d47457');
      sky.addColorStop(1, '#f7bf76');
    } else if (biome === 'desert') {
      sky.addColorStop(0, '#225e99');
      sky.addColorStop(0.48, '#62a9cf');
      sky.addColorStop(0.82, '#d8d2a7');
      sky.addColorStop(1, '#f7dda4');
    } else if (biome === 'snow') {
      sky.addColorStop(0, '#285280');
      sky.addColorStop(0.45, '#6899bd');
      sky.addColorStop(0.8, '#c2dce9');
      sky.addColorStop(1, '#ebf4fa');
    } else {
      sky.addColorStop(0, '#1d568c');
      sky.addColorStop(0.42, '#4b98bd');
      sky.addColorStop(0.76, '#9cd4d1');
      sky.addColorStop(1, '#dcf0d2');
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    if (biome !== 'underground') {
      // Shimmering aurora ribbons at night in clear/snow skies
      if (night > 0.3 && (biome === 'snow' || biome === 'forest')) {
        ctx.save();
        for (let band = 0; band < 3; band++) {
          ctx.beginPath();
          const baseBy = h * (0.14 + band * 0.06);
          ctx.moveTo(0, baseBy);
          for (let x = 0; x <= w; x += 28) {
            const wy =
              baseBy +
              Math.sin(x * 0.008 + this.animClock * 0.35 + band * 2.1) * 16 +
              Math.cos(x * 0.015 - this.animClock * 0.22 + band) * 8;
            ctx.lineTo(x, wy);
          }
          ctx.strokeStyle = `rgba(82, 245, 198, ${(night - 0.25) * (0.18 - band * 0.04)})`;
          ctx.lineWidth = 22 - band * 4;
          ctx.stroke();
        }
        ctx.restore();
      }

      // Rich twinkling starfield + occasional shooting star streak at night
      if (night > 0.14) {
        for (const s of this.stars) {
          const twinkle = 0.35 + Math.sin(this.animClock * 2.8 + s.tw) * 0.45;
          ctx.globalAlpha = Math.min(1, night * twinkle * 1.25);
          ctx.fillStyle = s.s > 2.8 ? '#cfe6ff' : '#fffdf4';
          ctx.fillRect(Math.round(s.x * w), Math.round(s.y * h), s.s, s.s);
        }
        ctx.globalAlpha = 1;

        const shootPhase = (this.animClock * 0.18) % 6;
        if (shootPhase < 0.75) {
          const sp = shootPhase / 0.75;
          const sx0 = w * 0.25 + sp * w * 0.48;
          const sy0 = h * 0.08 + sp * h * 0.2;
          const g = ctx.createLinearGradient(sx0 - 52, sy0 - 22, sx0, sy0);
          g.addColorStop(0, 'rgba(255,255,255,0)');
          g.addColorStop(1, `rgba(255,252,230,${Math.sin(sp * Math.PI) * night * 0.9})`);
          ctx.strokeStyle = g;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(sx0 - 52, sy0 - 22);
          ctx.lineTo(sx0, sy0);
          ctx.stroke();
        }
      }

      // Layered radiant Sun / Moon + soft atmospheric god-rays
      const orbit = (this.timeOfDay - 0.22) * Math.PI * 2;
      const sx = Math.round(w * 0.5 - Math.cos(orbit) * (w * 0.42));
      const sy = Math.round(h * 0.54 - Math.sin(orbit) * (h * 0.4));
      if (sy < h * 0.72) {
        const sunGlow = ctx.createRadialGradient(sx, sy, 8, sx, sy, 145);
        sunGlow.addColorStop(0, dusk > 0.25 ? 'rgba(255, 198, 120, 0.55)' : 'rgba(255, 244, 185, 0.48)');
        sunGlow.addColorStop(0.45, dusk > 0.25 ? 'rgba(255, 138, 86, 0.18)' : 'rgba(255, 232, 165, 0.15)');
        sunGlow.addColorStop(1, 'rgba(255, 224, 140, 0)');
        ctx.fillStyle = sunGlow;
        ctx.fillRect(sx - 150, sy - 150, 300, 300);

        // Soft diagonal sunbeams
        if (this.weather === 'clear') {
          ctx.save();
          ctx.fillStyle = dusk > 0.25 ? 'rgba(255, 200, 140, 0.05)' : 'rgba(255, 252, 220, 0.045)';
          for (let r = -1; r <= 1; r++) {
            const ang = 0.4 + r * 0.22 + Math.sin(this.animClock * 0.25 + r) * 0.03;
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(sx + Math.cos(ang - 0.08) * h * 1.4, sy + Math.sin(ang - 0.08) * h * 1.4);
            ctx.lineTo(sx + Math.cos(ang + 0.08) * h * 1.4, sy + Math.sin(ang + 0.08) * h * 1.4);
            ctx.closePath();
            ctx.fill();
          }
          ctx.restore();
        }

        // Crisp multi-ring pixel Sun
        ctx.fillStyle = 'rgba(255, 224, 130, 0.34)';
        ctx.fillRect(sx - 28, sy - 22, 56, 44);
        ctx.fillRect(sx - 22, sy - 28, 44, 56);
        ctx.fillStyle = '#ffdf85';
        ctx.fillRect(sx - 18, sy - 14, 36, 28);
        ctx.fillRect(sx - 14, sy - 18, 28, 36);
        ctx.fillStyle = '#fff9d9';
        ctx.fillRect(sx - 11, sy - 11, 22, 22);
      } else {
        const mx = Math.round(w * 0.5 + Math.cos(orbit) * (w * 0.4));
        const my = Math.round(h * 0.52 + Math.sin(orbit) * (h * 0.38));
        const moonGlow = ctx.createRadialGradient(mx, my, 6, mx, my, 108);
        moonGlow.addColorStop(0, 'rgba(210, 232, 255, 0.36)');
        moonGlow.addColorStop(1, 'rgba(170, 200, 255, 0)');
        ctx.fillStyle = moonGlow;
        ctx.fillRect(mx - 110, my - 110, 220, 220);

        ctx.fillStyle = '#b9cde8';
        ctx.fillRect(mx - 15, my - 11, 30, 22);
        ctx.fillRect(mx - 11, my - 15, 22, 30);
        ctx.fillStyle = '#edf5ff';
        ctx.fillRect(mx - 11, my - 9, 20, 18);
        ctx.fillStyle = '#96aecf';
        ctx.fillRect(mx + 2, my - 4, 4, 4);
        ctx.fillRect(mx - 6, my + 2, 4, 4);
        ctx.fillRect(mx - 2, my - 6, 3, 2);
      }

      // 2-depth volumetric pixel clouds with sunlit rims & soft shaded bellies
      const cloudRim =
        dusk > 0.25 ? 'rgba(255, 228, 178, 0.72)' : night > 0.45 ? 'rgba(116, 144, 188, 0.3)' : 'rgba(255, 255, 255, 0.85)';
      const cloudMain =
        dusk > 0.25 ? 'rgba(255, 190, 148, 0.58)' : night > 0.45 ? 'rgba(66, 86, 122, 0.34)' : 'rgba(238, 247, 255, 0.68)';
      const cloudShade =
        dusk > 0.25 ? 'rgba(196, 114, 108, 0.42)' : night > 0.45 ? 'rgba(38, 52, 82, 0.36)' : 'rgba(182, 208, 232, 0.5)';
      this.clouds.forEach((c, idx) => {
        const depth = idx % 3 === 0 ? 0.04 : idx % 3 === 1 ? 0.08 : 0.13;
        const cx = Math.round((((c.x - this.camX * depth) % (w + 340) + (w + 340)) % (w + 340) - 170) / 4) * 4;
        const cy = Math.round((c.y + (idx % 3) * 14) / 4) * 4;
        const cw = Math.round((c.w * (depth === 0.04 ? 0.72 : 1)) / 4) * 4;
        const ch = Math.max(12, Math.round((c.h * 0.42) / 4) * 4);
        ctx.fillStyle = cloudShade;
        ctx.fillRect(cx + 8, cy + ch - 2, cw - 12, 8);
        ctx.fillStyle = cloudMain;
        ctx.fillRect(cx, cy + 4, cw, ch - 4);
        ctx.fillRect(cx + Math.round(cw * 0.14), cy - 8, Math.round(cw * 0.46), 12);
        ctx.fillRect(cx + Math.round(cw * 0.48), cy - 4, Math.round(cw * 0.34), 8);
        ctx.fillStyle = cloudRim;
        ctx.fillRect(cx + Math.round(cw * 0.16), cy - 8, Math.round(cw * 0.42), 3);
        ctx.fillRect(cx + 4, cy + 4, cw - 8, 2);
      });

      // 4-layer richly detailed parallax mountain ridges with snowcaps, sunlit rims, distant trees & watchtower ruins
      const pal =
        biome === 'desert'
          ? ['#cfa06d', '#b37e4a', '#915f33', '#6e4522']
          : biome === 'snow'
          ? ['#8db4cf', '#6d94b0', '#4f738c', '#375469']
          : ['#588a8c', '#3c6b66', '#2a5248', '#1c3b32'];
      const rimColor =
        dusk > 0.25
          ? 'rgba(255, 210, 146, 0.35)'
          : biome === 'snow'
          ? 'rgba(242, 250, 255, 0.58)'
          : biome === 'desert'
          ? 'rgba(255, 232, 178, 0.28)'
          : 'rgba(196, 238, 224, 0.28)';

      const drawDetailedRidge = (
        factor: number,
        baseH: number,
        amp: number,
        freq: number,
        color: string,
        seedOff: number,
        caps: boolean,
        trees: boolean
      ) => {
        const step = 4;
        for (let x = 0; x < w; x += step) {
          const wx = x + Math.floor(this.camX * factor) + seedOff;
          let wave = Math.sin(wx * freq) * amp + Math.sin(wx * freq * 2.4 + 1.4) * (amp * 0.36);
          if (biome === 'desert') {
            wave = Math.round(wave / 14) * 14;
          } else if (biome === 'snow') {
            wave = -Math.abs(Math.sin(wx * freq * 1.45)) * amp * 1.25;
          }
          const ry = Math.round((baseH + wave) / step) * step;
          ctx.fillStyle = color;
          ctx.fillRect(x, ry, step, h - ry);

          // Snowcaps / sunlit ridge crest highlight
          if (caps && ry < baseH - amp * 0.35) {
            ctx.fillStyle = biome === 'desert' ? 'rgba(247, 218, 160, 0.42)' : 'rgba(240, 250, 255, 0.48)';
            ctx.fillRect(x, ry, step, Math.min(18, Math.round((baseH - amp * 0.2 - ry) * 0.45)));
          }
          ctx.fillStyle = rimColor;
          ctx.fillRect(x, ry, step, 3);

          // Distant skyline silhouettes (pine/oak/cactus/ruins)
          if (trees && ((Math.floor(wx / step) * 31) & 15) === 0) {
            ctx.fillStyle = color;
            if (biome === 'desert') {
              ctx.fillRect(x, ry - 12, 4, 12);
              ctx.fillRect(x - 4, ry - 8, 4, 4);
              ctx.fillRect(x + 4, ry - 10, 4, 4);
            } else {
              ctx.fillRect(x + 1, ry - 14, 2, 14);
              ctx.fillRect(x - 3, ry - 8, 10, 4);
              ctx.fillRect(x - 1, ry - 12, 6, 4);
            }
          }
        }
      };

      drawDetailedRidge(0.05, h * 0.48, 62, 0.0032, pal[0], 0, true, false);
      drawDetailedRidge(0.11, h * 0.58, 44, 0.0052, pal[1], 320, biome === 'snow', false);
      drawDetailedRidge(0.19, h * 0.68, 30, 0.0078, pal[2], 740, false, true);
      drawDetailedRidge(0.28, h * 0.77, 22, 0.0115, pal[3], 1210, false, true);

      // Animated distant flocks of soaring birds during daytime
      if (night < 0.35) {
        ctx.fillStyle = dusk > 0.25 ? '#4f2c2a' : '#233645';
        for (let b = 0; b < 6; b++) {
          const bx = Math.round(((b * 230 + this.animClock * (18 + (b % 3) * 6) - this.camX * 0.14) % (w + 180) + (w + 180)) % (w + 180) - 90);
          const by = Math.round(h * (0.2 + (b % 3) * 0.09) + Math.sin(this.animClock * 1.4 + b * 1.7) * 9);
          const flap = Math.sin(this.animClock * 8.5 + b * 2.3) > 0 ? -2 : 2;
          ctx.fillRect(bx, by, 3, 2);
          ctx.fillRect(bx - 3, by + flap, 3, 2);
          ctx.fillRect(bx + 3, by + flap, 3, 2);
        }
      } else {
        // Soft floating fireflies / atmospheric embers at night
        for (let f = 0; f < 14; f++) {
          const fx = Math.round(((f * 173 + Math.sin(this.animClock * 0.6 + f) * 45 - this.camX * 0.22) % w + w) % w);
          const fy = Math.round(h * (0.58 + (f % 4) * 0.09) + Math.cos(this.animClock * 1.2 + f * 2) * 14);
          const pulse = 0.35 + Math.sin(this.animClock * 3.5 + f * 1.9) * 0.45;
          ctx.fillStyle = `rgba(248, 255, 148, ${pulse})`;
          ctx.fillRect(fx, fy, 3, 3);
        }
      }

      if (enableHaze) {
        const haze = ctx.createLinearGradient(0, h * 0.48, 0, h * 0.92);
        haze.addColorStop(0, 'rgba(255,255,255,0)');
        haze.addColorStop(1, night > 0.45 ? 'rgba(12,20,38,0.44)' : dusk > 0.25 ? 'rgba(240,168,120,0.22)' : 'rgba(220,240,238,0.26)');
        ctx.fillStyle = haze;
        ctx.fillRect(0, h * 0.48, w, h * 0.44);
      }
    }
  }

  private ensurePropsSpatialIndex(): void {
    const len = this.props.length;
    const headId = len > 0 ? this.props[0].id : -1;
    const tailId = len > 0 ? this.props[len - 1].id : -1;
    if (len === this.propsCacheLen && headId === this.propsCacheHeadId && tailId === this.propsCacheTailId) {
      return;
    }
    this.propsByChunk.clear();
    for (let i = 0; i < len; i++) {
      const pr = this.props[i];
      const cx = this.chunkCoord(pr.tx);
      let bucket = this.propsByChunk.get(cx);
      if (!bucket) {
        bucket = [];
        this.propsByChunk.set(cx, bucket);
      }
      bucket.push(pr);
    }
    this.propsCacheLen = len;
    this.propsCacheHeadId = headId;
    this.propsCacheTailId = tailId;
  }

  private renderProps(
    ctx: CanvasRenderingContext2D,
    startTx: number,
    endTx: number,
    startTy: number,
    endTy: number
  ): void {
    this.ensurePropsSpatialIndex();
    const prevSmooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    const t = this.animClock;
    const windStrength = this.weather === 'storm' ? 2.1 : this.weather === 'fog' ? 0.6 : 1.0;
    const p = this.player;
    const pcx = p.x + p.width / 2;
    const pcy = p.y + p.height / 2;
    const minPx = (startTx - 4) * TILE_SIZE;
    const maxPx = (endTx + 4) * TILE_SIZE;

    // Pre-filter visible live survivors once per frame (eliminates O(props × survivors) inner loop)
    const activeSurvivors: Array<{ x: number; y: number; vx: number }> = [];
    for (let si = 0; si < this.survivors.length; si++) {
      const s = this.survivors[si];
      if ((s.deadTimer || 0) > 0) continue;
      const sx = s.x + 11;
      if (sx >= minPx && sx <= maxPx) {
        activeSurvivors.push({ x: sx, y: s.y + 22, vx: s.vx });
      }
    }

    const startCx = this.chunkCoord(startTx - 3);
    const endCx = this.chunkCoord(endTx + 3);
    for (let cx = startCx; cx <= endCx; cx++) {
      const bucket = this.propsByChunk.get(cx);
      if (!bucket) continue;
      for (let pi = 0; pi < bucket.length; pi++) {
        const pr = bucket[pi];
        if (pr.tx < startTx - 3 || pr.tx > endTx + 3 || pr.ty < startTy - 5 || pr.ty > endTy + 6) continue;
        // Tiny decorative bush removed — skip rendering even on legacy saved worlds without mutating saves
        if (pr.kind === 'bush') continue;

        const key =
          pr.kind === 'oak_tree'
            ? `oak_tree_${pr.variant % 3}`
            : pr.kind === 'pine_tree' || pr.kind === 'frozen_tree'
            ? `${pr.kind}_${pr.variant % 2}`
            : pr.kind;
        const art = this.atlas.propArt.get(key) || this.atlas.propArt.get(pr.kind);
        if (!art) continue;

        const isBigBush = pr.kind === 'big_bush';
        const shakePx = !isBigBush && pr.hitShake > 0 ? Math.round(Math.sin(t * 55) * 3) : 0;
        const baseX = Math.round(pr.tx * TILE_SIZE + 16 + shakePx);
        const baseY = Math.round(pr.ty * TILE_SIZE + (art.hanging ? TILE_SIZE : 0));

        // Fast path for static props (ores, rocks, barrels, stalagmites, crystals, and big_bush — no wind sway or entry shake)
        const isFoliage =
          !isBigBush &&
          (pr.kind.includes('tree') ||
            pr.kind.includes('bush') ||
            pr.kind.includes('grass') ||
            pr.kind.includes('flower') ||
            pr.kind.includes('vines') ||
            pr.kind === 'dry_shrub');

        if (!isFoliage) {
          let staticAlpha = 1.0;
          if (isBigBush && this.playerInBush) {
            if (pcx >= baseX - 72 && pcx <= baseX + 72 && pcy >= baseY - 114 && pcy <= baseY + 8) {
              staticAlpha = 0.4;
            }
          }
          if (pr.scale !== 1 || staticAlpha < 1.0) {
            ctx.save();
            if (staticAlpha < 1.0) ctx.globalAlpha = staticAlpha;
            ctx.translate(baseX, baseY);
            if (pr.scale !== 1) ctx.scale(pr.scale, pr.scale);
            ctx.drawImage(art.base, -art.anchorX, -art.anchorY, art.w, art.h);
            ctx.restore();
          } else {
            ctx.drawImage(art.base, baseX - art.anchorX, baseY - art.anchorY, art.w, art.h);
          }
          continue;
        }

        // Multi-frequency procedural wind noise shader (foliage only)
        const n1 = Math.sin(t * 1.35 + baseX * 0.014 + pr.swayOffset);
        const n2 = Math.sin(t * 2.75 + baseX * 0.038 + pr.swayOffset * 1.5);
        const n3 = Math.sin(t * 4.9 + baseX * 0.075 + pr.swayOffset * 2.1);
        const rawNoise = (n1 * 0.52 + n2 * 0.33 + n3 * 0.15) * windStrength;

        // Contact pass-through push when player or nearby survivors walk through the plant
        let contactPush = 0;
        const dxP = pcx - baseX;
        const dyP = pcy - (baseY - art.anchorY * 0.5);
        const reachH = Math.max(28, art.h * 0.8);
        const reachW = Math.max(18, art.w * 0.58);
        if (Math.abs(dxP) < reachW && Math.abs(dyP) < reachH) {
          const proximity = 1 - Math.abs(dxP) / reachW;
          const pushDir = Math.sign(p.vx) || (dxP >= 0 ? 1 : -1);
          const velScale = Math.abs(p.vx) > 30 ? 1.4 : 0.85;
          contactPush = pushDir * proximity * 0.16 * velScale;
        }

        for (let si = 0; si < activeSurvivors.length; si++) {
          const s = activeSurvivors[si];
          const dxS = s.x - baseX;
          if (Math.abs(dxS) < reachW && Math.abs(s.y - (baseY - art.anchorY * 0.5)) < reachH) {
            const prox = 1 - Math.abs(dxS) / reachW;
            const sDir = Math.sign(s.vx) || (dxS >= 0 ? 1 : -1);
            contactPush += sDir * prox * 0.12;
          }
        }

        ctx.save();
        ctx.translate(baseX, baseY);

        const bend = rawNoise * (art.hanging ? 0.06 : 0.045) + contactPush;
        ctx.transform(1, 0, art.hanging ? bend : -bend, 1, 0, 0);

        if (pr.scale !== 1) ctx.scale(pr.scale, pr.scale);
        ctx.drawImage(art.base, -art.anchorX, -art.anchorY, art.w, art.h);
        if (art.canopy) {
          const swayPx = Math.round(rawNoise * (this.weather === 'storm' ? 3.8 : 2.0));
          ctx.drawImage(art.canopy, -art.anchorX + swayPx, -art.anchorY, art.w, art.h);
        }
        ctx.restore();
      }
    }
    ctx.imageSmoothingEnabled = prevSmooth;
  }

  private renderLightmap(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    startTx: number,
    endTx: number,
    startTy: number,
    endTy: number,
    biome: BiomeId,
    hiddenInterior?: Set<string>
  ): void {
    const preset = GRAPHICS_PRESETS[this.settings.graphics];
    const night = this.getNightDarkness();
    const depth = Math.max(0, (this.player.y / TILE_SIZE - 29) / 14);
    const darkness = Math.min(0.84, Math.max(night, biome === 'underground' ? 0.56 + depth * 0.25 : depth * 0.52));

    if (darkness < 0.04) return;

    const lw = Math.max(64, Math.floor(w * preset.lightScale));
    const lh = Math.max(40, Math.floor(h * preset.lightScale));
    if (this.lightCanvas.width !== lw || this.lightCanvas.height !== lh) {
      this.lightCanvas.width = lw;
      this.lightCanvas.height = lh;
    }

    const lctx = this.lightCtx;
    lctx.globalCompositeOperation = 'source-over';
    lctx.clearRect(0, 0, lw, lh);
    lctx.fillStyle =
      biome === 'underground'
        ? `rgba(10, 14, 22, ${darkness})`
        : `rgba(12, 18, 36, ${darkness})`;
    lctx.fillRect(0, 0, lw, lh);

    const sx = lw / w;
    const sy = lh / h;

    const punchLight = (wx: number, wy: number, radius: number, strength = 1) => {
      const lx = (wx - this.camX) * sx;
      const ly = (wy - this.camY) * sy;
      const lr = radius * sx;
      if (lx + lr < 0 || lx - lr > lw || ly + lr < 0 || ly - lr > lh) return;
      const g = lctx.createRadialGradient(lx, ly, lr * 0.08, lx, ly, lr);
      g.addColorStop(0, `rgba(0,0,0,${strength})`);
      g.addColorStop(0.65, `rgba(0,0,0,${strength * 0.45})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      lctx.globalCompositeOperation = 'destination-out';
      lctx.fillStyle = g;
      lctx.beginPath();
      lctx.arc(lx, ly, lr, 0, Math.PI * 2);
      lctx.fill();
    };

    // Player subtle ambient lantern aura
    punchLight(this.player.x + this.player.width / 2, this.player.y + 18, 175, 0.92);

    // Tile light emitters (skip tileKey string allocations when hiddenInterior is empty)
    const hasHidden = !!hiddenInterior && hiddenInterior.size > 0;
    const flicker = 0.93 + Math.sin(this.animClock * 9.5) * 0.07;
    for (let y = startTy; y <= endTy; y++) {
      for (let x = startTx; x <= endTx; x++) {
        if (hasHidden && hiddenInterior!.has(this.tileKey(x, y))) continue;
        const meta = TILE_META[this.getTile(x, y)];
        if (meta.light) {
          punchLight(x * TILE_SIZE + 16, y * TILE_SIZE + 16, meta.light.radius * flicker, 0.98);
        }
      }
    }

    // Glowing cave crystals (spatial chunk buckets)
    this.ensurePropsSpatialIndex();
    const lStartCx = this.chunkCoord(startTx);
    const lEndCx = this.chunkCoord(endTx);
    for (let cx = lStartCx; cx <= lEndCx; cx++) {
      const bucket = this.propsByChunk.get(cx);
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) {
        const pr = bucket[i];
        if (pr.kind === 'glow_crystal' && pr.tx >= startTx && pr.tx <= endTx && pr.ty >= startTy && pr.ty <= endTy) {
          punchLight(pr.tx * TILE_SIZE + 16, pr.ty * TILE_SIZE - 16, 130, 0.85);
        }
      }
    }

    // Transient explosion & muzzle flashes
    for (const f of this.flashes) {
      const k = 1 - f.life / f.maxLife;
      punchLight(f.x, f.y, f.radius * (0.6 + k * 0.5), k);
    }

    ctx.drawImage(this.lightCanvas, 0, 0, w, h);

    // Warm additive glow halos on Medium & High graphics
    if (preset.enableGlowHalos) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let y = startTy; y <= endTy; y++) {
        for (let x = startTx; x <= endTx; x++) {
          if (hasHidden && hiddenInterior!.has(this.tileKey(x, y))) continue;
          const tile = this.getTile(x, y);
          if (tile === TileId.Campfire || tile === TileId.Torch || tile === TileId.Furnace) {
            const lx = x * TILE_SIZE + 16 - this.camX;
            const ly = y * TILE_SIZE + 14 - this.camY;
            const rad = tile === TileId.Campfire ? 74 : 52;
            const g = ctx.createRadialGradient(lx, ly, 2, lx, ly, rad * flicker);
            g.addColorStop(0, 'rgba(255, 165, 65, 0.24)');
            g.addColorStop(1, 'rgba(255, 120, 30, 0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(lx, ly, rad * flicker, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      ctx.restore();
    }
  }

  private renderBloom(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    startTx: number,
    endTx: number,
    startTy: number,
    endTy: number,
    biome: BiomeId,
    hiddenInterior: Set<string>
  ): void {
    const preset = GRAPHICS_PRESETS[this.settings.graphics];
    const scale = preset.id === 'high' ? 0.28 : preset.id === 'medium' ? 0.22 : 0.16;
    const bw = Math.max(80, Math.floor(w * scale));
    const bh = Math.max(48, Math.floor(h * scale));
    if (this.bloomCanvas.width !== bw || this.bloomCanvas.height !== bh) {
      this.bloomCanvas.width = bw;
      this.bloomCanvas.height = bh;
    }

    const bctx = this.bloomCtx;
    bctx.save();
    bctx.globalCompositeOperation = 'source-over';
    bctx.clearRect(0, 0, bw, bh);
    bctx.scale(bw / w, bh / h);
    // Removed CPU Gaussian blur filter (bctx.filter): upscaling soft radial gradients
    // from the low-res bloom buffer produces smooth GPU-accelerated bloom with zero mobile stall.

    const addSpot = (sx: number, sy: number, radius: number, innerCol: string, outerCol: string) => {
      if (sx + radius < -40 || sx - radius > w + 40 || sy + radius < -40 || sy - radius > h + 40) return;
      const g = bctx.createRadialGradient(sx, sy, 1, sx, sy, radius);
      g.addColorStop(0, innerCol);
      g.addColorStop(0.55, outerCol);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      bctx.fillStyle = g;
      bctx.beginPath();
      bctx.arc(sx, sy, radius, 0, Math.PI * 2);
      bctx.fill();
    };

    // 1. Celestial sun / moon bloom
    if (biome !== 'underground') {
      const orbit = (this.timeOfDay - 0.22) * Math.PI * 2;
      const sunX = Math.round(w * 0.5 - Math.cos(orbit) * (w * 0.42));
      const sunY = Math.round(h * 0.56 - Math.sin(orbit) * (h * 0.42));
      if (sunY < h * 0.72) {
        addSpot(sunX, sunY, 130, 'rgba(255, 240, 175, 0.72)', 'rgba(255, 195, 95, 0.26)');
      } else {
        const mx = Math.round(w * 0.5 + Math.cos(orbit) * (w * 0.4));
        const my = Math.round(h * 0.54 + Math.sin(orbit) * (h * 0.38));
        addSpot(mx, my, 85, 'rgba(215, 232, 255, 0.45)', 'rgba(130, 175, 245, 0.16)');
      }
    }

    // 2. Emissive World Tiles (torches, campfires, active furnaces, beacons, turrets, lava, ores)
    const flicker = 0.92 + Math.sin(this.animClock * 11.2) * 0.08;
    const hasHidden = hiddenInterior.size > 0;
    for (let y = startTy; y <= endTy; y++) {
      for (let x = startTx; x <= endTx; x++) {
        if (hasHidden && hiddenInterior.has(this.tileKey(x, y))) continue;
        const tile = this.getTile(x, y);
        const sx = x * TILE_SIZE + 16 - this.camX;
        const sy = y * TILE_SIZE + 16 - this.camY;
        if (tile === TileId.Torch) {
          addSpot(sx, sy - 4, 72 * flicker, 'rgba(255, 224, 135, 0.85)', 'rgba(255, 145, 45, 0.3)');
        } else if (tile === TileId.Campfire) {
          addSpot(sx, sy, 92 * flicker, 'rgba(255, 210, 115, 0.9)', 'rgba(255, 118, 35, 0.35)');
        } else if (tile === TileId.Furnace) {
          const fs = this.furnaces.get(`${x},${y}`);
          if (fs && fs.active && fs.input && fs.input.count > 0) {
            addSpot(sx, sy + 4, 76 * flicker, 'rgba(255, 175, 78, 0.78)', 'rgba(255, 92, 28, 0.25)');
          }
        } else if (tile === TileId.ClaimBeacon) {
          addSpot(sx, sy - 10, 68, 'rgba(130, 240, 255, 0.65)', 'rgba(72, 185, 245, 0.22)');
        } else if (tile === TileId.Turret) {
          addSpot(sx, sy - 6, 48, 'rgba(255, 125, 100, 0.6)', 'rgba(255, 65, 55, 0.18)');
        } else if (tile === TileId.Lava) {
          if ((x + y) % 2 === 0) {
            addSpot(sx, sy, 68, 'rgba(255, 150, 52, 0.62)', 'rgba(235, 70, 22, 0.22)');
          }
        } else if (tile === TileId.OreCrystal) {
          addSpot(sx, sy, 58, 'rgba(145, 248, 255, 0.65)', 'rgba(68, 200, 245, 0.22)');
        } else if (tile === TileId.Water && this.getTile(x, y - 1) === TileId.Air && (x & 1) === 0 && this.getNightDarkness() < 0.45) {
          addSpot(sx, sy - 10, 34, 'rgba(195, 245, 255, 0.2)', 'rgba(110, 205, 245, 0.06)');
        }
      }
    }

    // 3. Glowing cave crystals (spatial chunk buckets)
    this.ensurePropsSpatialIndex();
    const bStartCx = this.chunkCoord(startTx);
    const bEndCx = this.chunkCoord(endTx);
    for (let cx = bStartCx; cx <= bEndCx; cx++) {
      const bucket = this.propsByChunk.get(cx);
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) {
        const pr = bucket[i];
        if (pr.kind === 'glow_crystal' && pr.tx >= startTx && pr.tx <= endTx && pr.ty >= startTy && pr.ty <= endTy) {
          addSpot(pr.tx * TILE_SIZE + 16 - this.camX, pr.ty * TILE_SIZE - 16 - this.camY, 64, 'rgba(140, 245, 255, 0.72)', 'rgba(70, 190, 240, 0.24)');
        }
      }
    }

    // 4. Active projectile tracers & explosive LEDs
    for (const pr of this.projectiles) {
      const sx = pr.x - this.camX;
      const sy = pr.y - this.camY;
      if (pr.kind === 'bullet' || pr.kind === 'turret_bolt') {
        addSpot(
          sx,
          sy,
          pr.isSniper ? 44 : 28,
          pr.isSniper ? 'rgba(170, 248, 255, 0.85)' : 'rgba(255, 232, 145, 0.78)',
          pr.isSniper ? 'rgba(90, 215, 255, 0.3)' : 'rgba(255, 165, 60, 0.24)'
        );
      } else if (pr.kind === 'rocket') {
        addSpot(sx, sy, 58, 'rgba(255, 198, 92, 0.9)', 'rgba(255, 102, 24, 0.35)');
      } else if (pr.kind === 'flame') {
        const ft = Math.max(0, pr.life / (pr.maxLife || 0.5));
        addSpot(sx, sy, 48 * (0.65 + (1 - ft) * 0.6), `rgba(255, 168, 56, ${0.7 * ft})`, `rgba(255, 86, 18, ${0.28 * ft})`);
      } else if ((pr.kind === 'c4' || pr.kind === 'satchel') && Math.sin(this.animClock * 20) > 0) {
        addSpot(sx, sy, 32, 'rgba(255, 90, 75, 0.75)', 'rgba(255, 45, 45, 0.25)');
      }
    }

    // 4b. Burning wood tile warm fire bloom
    for (const key of this.burningTiles.keys()) {
      const comma = key.indexOf(',');
      const tx = Number(key.slice(0, comma));
      const ty = Number(key.slice(comma + 1));
      const sx = tx * TILE_SIZE + 16 - this.camX;
      const sy = ty * TILE_SIZE + 16 - this.camY;
      addSpot(sx, sy, 74, 'rgba(255, 152, 48, 0.55)', 'rgba(255, 72, 16, 0.22)');
    }

    // 5. Muzzle & explosion flashes
    for (const f of this.flashes) {
      const k = Math.max(0, 1 - f.life / f.maxLife);
      addSpot(f.x - this.camX, f.y - this.camY, f.radius * 0.72, `rgba(${f.r}, ${f.g}, ${f.b}, ${0.9 * k})`, `rgba(${f.r}, ${f.g}, ${f.b}, ${0.34 * k})`);
    }
    bctx.restore();

    // Composite bloom gently over world canvas with additive 'lighter' blending
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = preset.id === 'high' ? 0.56 : preset.id === 'medium' ? 0.44 : 0.28;
    ctx.drawImage(this.bloomCanvas, 0, 0, w, h);
    ctx.restore();
  }

  public renderWorldMap(targetCanvas: HTMLCanvasElement): void {
    const ctx = targetCanvas.getContext('2d');
    if (!ctx || !this.player) return;
    const cw = targetCanvas.width;
    const ch = targetCanvas.height;
    ctx.fillStyle = '#0d131a';
    ctx.fillRect(0, 0, cw, ch);

    const ptx = Math.floor((this.player.x + this.player.width / 2) / TILE_SIZE);
    const spanW = 240;
    const minTx = ptx - Math.floor(spanW / 2);
    const sx = cw / spanW;
    const sy = ch / WORLD_HEIGHT;

    for (let dx = 0; dx < spanW; dx++) {
      const tx = minTx + dx;
      const chunk = this.chunks.get(this.chunkCoord(tx));
      const lx = this.localTileX(tx);
      const sySurface = chunk ? chunk.surfaceY[lx] : computeSurfaceY(tx, this.seed);
      const sb = getSurfaceBiomeAtTileX(tx);
      for (let y = 0; y < WORLD_HEIGHT; y++) {
        let col = '';
        if (chunk) {
          const exp = chunk.explored[y * CHUNK_WIDTH + lx] !== 0;
          if (!exp && y > sySurface + 1) continue;
          const t = chunk.tiles[y * CHUNK_WIDTH + lx] as TileId;
          if (t === TileId.Grass) col = '#5fa644';
          else if (t === TileId.Dirt) col = '#755033';
          else if (t === TileId.Stone || t === TileId.DeepRock) col = '#525f6b';
          else if (t === TileId.Sand || t === TileId.Sandstone) col = '#d4ad6c';
          else if (t === TileId.Snow) col = '#ddebf7';
          else if (t === TileId.Ice) col = '#74c0dc';
          else if (t === TileId.Water) col = '#328cc4';
          else if (t === TileId.Lava) col = '#e85d24';
          else if (t === TileId.WallWood || t === TileId.FoundationWood) col = '#a67142';
          else if (t !== TileId.Air) col = '#8c99a6';
          else if (y < sySurface) {
            col = sb === 'desert' ? '#363b45' : sb === 'snow' ? '#2c3c4f' : '#263b47';
          }
        } else {
          if (y < sySurface) {
            col = sb === 'desert' ? '#262930' : sb === 'snow' ? '#1f2b38' : '#1b2b34';
          } else if (y === sySurface || y === sySurface + 1) {
            col = sb === 'desert' ? '#8c7247' : sb === 'snow' ? '#8ea0ad' : '#3d6b2c';
          }
        }
        if (col) {
          ctx.fillStyle = col;
          ctx.fillRect(dx * sx, y * sy, Math.ceil(sx), Math.ceil(sy));
        }
      }
    }

    // Claim zones (green = yours, orange = AI rival)
    for (const c of this.claims) {
      const isOwn = c.owner === 'Ranger (You)';
      const rx = (c.tx - c.radiusTiles - minTx) * sx;
      const ry = (c.ty - 10) * sy;
      ctx.fillStyle = isOwn ? 'rgba(74, 222, 128, 0.22)' : 'rgba(255, 123, 84, 0.16)';
      ctx.fillRect(rx, ry, c.radiusTiles * 2 * sx, 20 * sy);
      ctx.strokeStyle = isOwn ? '#4ade80' : '#ff7b54';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rx, ry, c.radiusTiles * 2 * sx, 20 * sy);
    }

    // AI Players
    for (const s of this.survivors) {
      if ((s.deadTimer || 0) > 0) continue;
      ctx.fillStyle = s.aggro || s.alwaysHostile ? '#ff6b57' : '#6ee7b7';
      ctx.beginPath();
      ctx.arc((s.x / TILE_SIZE - minTx) * sx, (s.y / TILE_SIZE) * sy, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Fallen Gear Packs (death bags)
    for (const bag of this.deathBags) {
      const bx = (bag.x / TILE_SIZE - minTx) * sx;
      const by = (bag.y / TILE_SIZE) * sy;
      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = '#19120a';
      ctx.lineWidth = 1.2;
      ctx.fillRect(bx - 3.5, by - 3.5, 7, 7);
      ctx.strokeRect(bx - 3.5, by - 3.5, 7, 7);
    }

    // Player Marker
    const px = (this.player.x / TILE_SIZE - minTx) * sx;
    const py = (this.player.y / TILE_SIZE) * sy;
    ctx.fillStyle = '#ffd166';
    ctx.strokeStyle = '#0f141a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(px, py, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Dynamic biome labels across visible panoramic span
    ctx.font = '600 10px "DM Sans", sans-serif';
    ctx.fillStyle = 'rgba(235, 244, 250, 0.88)';
    let lastBiome: BiomeId | null = null;
    for (let dx = 4; dx < spanW - 24; dx += 8) {
      const b = getSurfaceBiomeAtTileX(minTx + dx);
      if (b !== lastBiome) {
        lastBiome = b;
        const label = b === 'desert' ? 'Desert' : b === 'snow' ? 'Tundra' : 'Forest';
        ctx.fillText(label, dx * sx + 4, 14);
      }
    }
  }

  public renderCharacterPreview(targetCanvas: HTMLCanvasElement): void {
    const ctx = targetCanvas.getContext('2d');
    if (!ctx || !this.player) return;
    const w = targetCanvas.width;
    const h = targetCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle stone pedestal glow behind character
    const grad = ctx.createRadialGradient(w / 2, h * 0.56, 8, w / 2, h * 0.56, h * 0.52);
    grad.addColorStop(0, 'rgba(214, 165, 86, 0.22)');
    grad.addColorStop(1, 'rgba(18, 13, 9, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Stone floor shadow
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(w / 2, h * 0.84, 34, 8, 0, 0, Math.PI * 2);
    ctx.fill();

    const p = this.player;
    const eqSlot = p.hotbarIndex >= 0 ? p.inventory[p.hotbarIndex] : null;
    const eqDef = eqSlot ? ITEMS[eqSlot.itemId] : undefined;

    ctx.save();
    ctx.translate(w / 2, h * 0.84);
    ctx.scale(2.15, 2.15);
    drawSkeletalHumanoid(
      ctx,
      this.atlas,
      0,
      0,
      1,
      'idle',
      this.animClock,
      -0.12,
      0,
      0,
      0,
      {
        skinColor: '#ecc09d',
        hairColor: '#3d281c',
        outfitColor: '#325a70',
        scarfColor: '#d98c3f',
        headArmor: (p.equipment.head && ITEMS[p.equipment.head]?.armorTier) || ('none' as ArmorTier),
        chestArmor: (p.equipment.chest && ITEMS[p.equipment.chest]?.armorTier) || ('none' as ArmorTier),
        legsArmor: (p.equipment.legs && ITEMS[p.equipment.legs]?.armorTier) || ('none' as ArmorTier),
        equippedSpriteKey: eqDef?.spriteKey || null,
        equippedKind: eqDef?.toolKind,
        headgear: 'ranger',
      }
    );
    ctx.restore();
  }

  public renderMinimap(targetCanvas: HTMLCanvasElement): void {
    const ctx = targetCanvas.getContext('2d');
    if (!ctx || !this.player || this.chunks.size === 0) return;
    const cw = targetCanvas.width;
    const ch = targetCanvas.height;
    ctx.fillStyle = '#0e1318';
    ctx.fillRect(0, 0, cw, ch);

    const ptx = Math.floor((this.player.x + this.player.width / 2) / TILE_SIZE);
    const pty = Math.floor((this.player.y + this.player.height / 2) / TILE_SIZE);
    const halfW = 34;
    const halfH = 22;
    const sx = cw / (halfW * 2);
    const sy = ch / (halfH * 2);

    for (let dy = -halfH; dy < halfH; dy++) {
      const ty = pty + dy;
      if (ty < 0 || ty >= WORLD_HEIGHT) continue;
      for (let dx = -halfW; dx < halfW; dx++) {
        const tx = ptx + dx;
        const chRef = this.chunks.get(this.chunkCoord(tx));
        if (!chRef) continue;
        const lx = this.localTileX(tx);
        const exp = chRef.explored[ty * CHUNK_WIDTH + lx] !== 0;
        if (!exp && ty > chRef.surfaceY[lx] + 1) continue;
        const t = chRef.tiles[ty * CHUNK_WIDTH + lx] as TileId;
        let col = '';
        if (t === TileId.Grass) col = '#5ca342';
        else if (t === TileId.Dirt) col = '#755033';
        else if (t === TileId.Stone || t === TileId.DeepRock) col = '#525f6b';
        else if (t === TileId.Sand || t === TileId.Sandstone) col = '#d4ad6c';
        else if (t === TileId.Snow) col = '#d8e8f5';
        else if (t === TileId.Ice) col = '#6ab7d4';
        else if (t === TileId.Water) col = '#2d82ba';
        else if (t === TileId.Lava) col = '#e85d24';
        else if (t === TileId.WallWood || t === TileId.FoundationWood || t === TileId.DoorWoodClosed) col = '#a67142';
        else if (t !== TileId.Air) col = '#8c99a6';
        if (col) {
          ctx.fillStyle = col;
          ctx.fillRect((dx + halfW) * sx, (dy + halfH) * sy, Math.ceil(sx), Math.ceil(sy));
        }
      }
    }

    // Claims outline (green = yours, orange = AI rival)
    ctx.lineWidth = 1;
    for (const c of this.claims) {
      const isOwn = c.owner === 'Ranger (You)';
      const rx = (c.tx - c.radiusTiles - (ptx - halfW)) * sx;
      const ry = (c.ty - 10 - (pty - halfH)) * sy;
      ctx.fillStyle = isOwn ? 'rgba(74, 222, 128, 0.18)' : 'rgba(255, 123, 84, 0.14)';
      ctx.fillRect(rx, ry, c.radiusTiles * 2 * sx, 20 * sy);
      ctx.strokeStyle = isOwn ? '#4ade80' : '#ff7b54';
      ctx.strokeRect(rx, ry, c.radiusTiles * 2 * sx, 20 * sy);
    }

    // Nearby enemies
    ctx.fillStyle = '#e05353';
    for (const e of this.enemies) {
      if (e.deadTimer > 0) continue;
      const ex = (e.x / TILE_SIZE - (ptx - halfW)) * sx;
      const ey = (e.y / TILE_SIZE - (pty - halfH)) * sy;
      if (ex >= 0 && ex <= cw && ey >= 0 && ey <= ch) {
        ctx.fillRect(ex - 1.5, ey - 1.5, 3, 3);
      }
    }

    // AI Players
    for (const s of this.survivors) {
      if ((s.deadTimer || 0) > 0) continue;
      const ox = (s.x / TILE_SIZE - (ptx - halfW)) * sx;
      const oy = (s.y / TILE_SIZE - (pty - halfH)) * sy;
      if (ox >= 0 && ox <= cw && oy >= 0 && oy <= ch) {
        ctx.fillStyle = s.aggro || s.alwaysHostile ? '#ff6b57' : '#6ee7b7';
        ctx.fillRect(ox - 1.5, oy - 1.5, 3, 3);
      }
    }

    // Fallen Gear Packs
    for (const bag of this.deathBags) {
      const bx = (bag.x / TILE_SIZE - (ptx - halfW)) * sx;
      const by = (bag.y / TILE_SIZE - (pty - halfH)) * sy;
      if (bx >= 0 && bx <= cw && by >= 0 && by <= ch) {
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(bx - 2, by - 2, 4, 4);
      }
    }

    // Player beacon
    ctx.fillStyle = '#ffd166';
    ctx.strokeStyle = '#120d08';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cw / 2, ch / 2, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  public getSnapshot(): EngineSnapshot {
    const ptx = Math.floor((this.player.x + this.player.width / 2) / TILE_SIZE);
    const pty = Math.floor((this.player.y + this.player.height / 2) / TILE_SIZE);
    const activeClaim =
      this.claims.find((c) => Math.abs(ptx - c.tx) <= c.radiusTiles && Math.abs(pty - c.ty) <= 18) || null;
    let structuresInside = 0;
    if (activeClaim) {
      for (let y = Math.max(0, activeClaim.ty - 14); y <= Math.min(WORLD_HEIGHT - 1, activeClaim.ty + 10); y++) {
        for (let x = activeClaim.tx - activeClaim.radiusTiles; x <= activeClaim.tx + activeClaim.radiusTiles; x++) {
          const t = this.getTile(x, y);
          if (t >= TileId.FoundationWood && t <= TileId.Turret) structuresInside++;
        }
      }
    }

    return {
      mode: this.mode,
      day: this.day,
      timeOfDay: this.timeOfDay,
      biome: this.getCurrentBiome(),
      fps: this.currentFps,
      hp: Math.round(this.player.hp),
      maxHp: this.player.maxHp,
      hunger: Math.round(this.player.hunger),
      maxHunger: this.player.maxHunger,
      thirst: Math.round(this.player.thirst),
      maxThirst: this.player.maxThirst,
      stamina: Math.round(this.player.stamina),
      maxStamina: this.player.maxStamina,
      xp: Math.round(this.player.xp),
      maxXp: this.player.maxXp,
      level: this.player.level,
      defense: this.getDefense(),
      kills: this.player.kills,
      blocksMined: this.player.blocksMined,
      blocksPlaced: this.player.blocksPlaced,
      hotbarIndex: this.player.hotbarIndex,
      inventory: this.player.inventory.map((s) => (s ? { ...s } : null)),
      equipment: { ...this.player.equipment },
      activePrompt: this.activePrompt,
      nearbyPrompts: this.nearbyPrompts,
      territory: {
        activeClaim,
        allClaims: this.claims.map((c) => ({ ...c })),
        structuresInside,
        inProtectedZone: !!activeClaim,
      },
      nearStations: this.getNearStations(),
      toastMessage: this.toastMessage,
      toastKind: this.toastKind,
      toastTime: this.toastTimer,
      survivorDialogue: this.survivorDialogue,
      settings: {
        ...this.settings,
        controlOffsets: { ...this.settings.controlOffsets },
      },
      hasSave: this.hasSave,
      savedWorlds: this.savedWorlds.map((w) => ({ ...w })),
      activeWorldSlot: this.activeWorldSlot,
      playerTile: { tx: ptx, ty: pty },
      worldSize: { width: CHUNK_WIDTH * 6, height: WORLD_HEIGHT },
      enemiesNearby: this.enemies.filter((e) => e.deadTimer === 0 && Math.hypot(e.x - this.player.x, e.y - this.player.y) < 380).length,
      upgradeMode: this.upgradeMode,
      activeBuildTile: this.activeBuildTile,
      deathCause: this.deathCause,
      weather: this.weather,
      temperature: Math.round(this.player.temperature ?? 68),
      activeFurnace: this.activeFurnaceKey ? { ...this.getOrCreateFurnace(this.activeFurnaceKey) } : null,
      activeChest:
        this.activeDeathBagId !== null
          ? (() => {
              const bag = this.deathBags.find((b) => b.id === this.activeDeathBagId);
              return bag
                ? {
                    key: `bag_${bag.id}`,
                    title: this.settings.language === 'ar' ? 'حقيبة أغراضك' : 'Fallen Gear Pack',
                    isDeathBag: true,
                    slots: bag.slots.map((s) => (s ? { ...s } : null)),
                  }
                : null;
            })()
          : this.activeChestKey
          ? (() => {
              const ch = this.chests.get(this.activeChestKey!);
              return ch
                ? {
                    key: ch.key,
                    title: this.settings.language === 'ar' ? 'صندوق التخزين' : 'Storage Chest',
                    isDeathBag: false,
                    slots: ch.slots.map((s) => (s ? { ...s } : null)),
                  }
                : null;
            })()
          : null,
      reloadProgress:
        this.player.reloading && this.reloadDuration > 0
          ? Math.max(0, Math.min(1, 1 - this.player.reloadTimer / this.reloadDuration))
          : 0,
      activeMag: (() => {
        const sl = this.player.hotbarIndex >= 0 ? this.player.inventory[this.player.hotbarIndex] : null;
        const def = sl ? ITEMS[sl.itemId] : undefined;
        if (!sl || !def || def.toolKind !== 'gun' || !def.magSize) return null;
        return {
          ammo: sl.magAmmo ?? def.magSize,
          max: def.magSize,
          reserve: this.getItemCount(def.ammoId || 'bullet'),
        };
      })(),
      isScoped: this.isScoped,
      hasScopeWeapon: this.hasScopeWeaponEquipped(),
      onPlatform: this.isOnPlatform(),
      nearLadder: this.isNearLadder(),
      oxygen: Math.round(this.player.oxygen ?? 100),
      maxOxygen: this.player.maxOxygen ?? 100,
      inWaterHead: this.inWaterHead,
      multiplayer: {
        status: this.mpStatus,
        onlinePlayers: this.mpOnlinePlayers,
        playerName: this.mp?.playerName || 'Ranger',
        roomId: this.mp?.currentRoomId || 'public',
        isPrivate: this.mp?.isCurrentPrivate || false,
      },
    };
  }

  private emitSnapshot(): void {
    if (!this.player || this.chunks.size === 0) return;
    this.onSnapshot(this.getSnapshot());
  }

  private updateTemperatureTick(): void {
    const p = this.player;
    if (p.temperature === undefined) p.temperature = 68;
    const biome = this.getCurrentBiome();
    let targetTemp = 68;
    if (biome === 'snow') targetTemp = 26;
    else if (biome === 'desert') targetTemp = 82;
    if (this.weather === 'rain' || this.weather === 'storm') targetTemp -= 14;
    if (this.weather === 'snow') targetTemp -= 20;
    if (this.getNightDarkness() > 0.45) targetTemp -= 10;
    const near = this.getNearStations();
    if (near.campfire || near.furnace) targetTemp = Math.max(targetTemp, 78);
    if (p.equipment.chest) targetTemp += 10;
    targetTemp = Math.max(0, Math.min(100, targetTemp));
    p.temperature += (targetTemp - p.temperature) * 0.14;
    if (p.temperature < 15 && this.mode === 'PLAYING') {
      this.damagePlayer(2.5, this.settings.language === 'ar' ? 'البرد القارس' : 'Hypothermia');
    }
  }

  private damageWildlife(w: WildlifeEntity, rawDmg: number, kbX: number, kbY: number): void {
    w.hp -= rawDmg;
    w.hitFlash = 1;
    w.hurtTimer = 0.2;
    w.vx = kbX;
    w.vy = kbY;
    w.aiState = w.hostile ? 'chase' : 'flee';
    w.timer = 4;
    this.audio.playHit('dirt');
    this.vfx.burst(w.x + w.width / 2, w.y + w.height / 2, ['#e8685c', '#ffd6cc'], 5, 95, 3);
    this.vfx.floatText(w.x + w.width / 2, w.y - 8, `-${Math.round(rawDmg)}`, '#ffd670');
    if (w.hp <= 0) {
      const idx = this.wildlife.indexOf(w);
      if (idx >= 0) this.wildlife.splice(idx, 1);
      this.gainXp(w.hostile ? 20 : 12);
      this.spawnDrop(w.x + w.width / 2, w.y + 8, 'raw_meat', w.kind === 'bear' ? 4 : w.kind === 'rabbit' ? 1 : 2);
      this.spawnDrop(w.x + w.width / 2, w.y + 8, 'leather', w.kind === 'bear' ? 3 : 1);
    }
  }

  private updateWildlife(dt: number): void {
    const px = this.player.x + this.player.width / 2;
    const py = this.player.y + this.player.height / 2;
    for (const w of this.wildlife) {
      w.animTime += dt;
      if (w.hitFlash > 0) w.hitFlash = Math.max(0, w.hitFlash - dt * 5);
      if (w.hurtTimer > 0) w.hurtTimer = Math.max(0, w.hurtTimer - dt);
      if (w.attackCooldown > 0) w.attackCooldown = Math.max(0, w.attackCooldown - dt);
      const wx = w.x + w.width / 2;
      const wy = w.y + w.height / 2;
      const dist = Math.hypot(px - wx, py - wy);
      if (dist > 1300) continue;

      w.timer -= dt;
      if (w.hostile && dist < 210) {
        w.aiState = 'chase';
      } else if (!w.hostile && dist < 95) {
        w.aiState = 'flee';
        w.timer = 2.2;
      } else if (w.timer <= 0) {
        w.aiState = Math.random() < 0.45 ? 'idle' : 'wander';
        w.facing = Math.random() < 0.5 ? 1 : -1;
        w.timer = 1.6 + Math.random() * 2.8;
      }

      if (w.hurtTimer <= 0) {
        if (w.aiState === 'chase') {
          w.facing = px >= wx ? 1 : -1;
          w.vx = w.facing * w.speed;
          if (dist < 38 && w.attackCooldown <= 0) {
            this.damagePlayer(w.damage, w.name);
            w.attackCooldown = 1.1;
          }
        } else if (w.aiState === 'flee') {
          w.facing = px >= wx ? -1 : 1;
          w.vx = w.facing * (w.speed * 1.12);
        } else if (w.aiState === 'wander') {
          w.vx = w.facing * (w.speed * 0.42);
        } else {
          w.vx = 0;
        }
      }

      w.vy = Math.min(MAX_FALL_SPEED, w.vy + GRAVITY * dt);
      const nextX = w.x + w.vx * dt;
      const wallTx = Math.floor((nextX + (w.vx > 0 ? w.width : 0)) / TILE_SIZE);
      const bodyTy = Math.floor((w.y + w.height - 8) / TILE_SIZE);
      if (TILE_META[this.getTile(wallTx, bodyTy)].solid) {
        if (w.onGround && !TILE_META[this.getTile(wallTx, bodyTy - 1)].solid) {
          w.vy = -410;
          w.onGround = false;
        } else {
          w.vx = 0;
          w.facing = w.facing === 1 ? -1 : 1;
        }
      } else {
        w.x = nextX;
      }

      w.y += w.vy * dt;
      const footTy = Math.floor((w.y + w.height) / TILE_SIZE);
      const checkTx = Math.floor((w.x + w.width / 2) / TILE_SIZE);
      if (w.vy >= 0 && TILE_META[this.getTile(checkTx, footTy)].solid) {
        w.y = footTy * TILE_SIZE - w.height;
        w.vy = 0;
        w.onGround = true;
      } else {
        w.onGround = false;
      }
    }
  }

  private renderCrops(ctx: CanvasRenderingContext2D, startTx: number, endTx: number, startTy: number, endTy: number): void {
    ctx.imageSmoothingEnabled = false;
    const t = this.animClock;
    const windStrength = this.weather === 'storm' ? 1.85 : this.weather === 'fog' ? 0.55 : 1.0;
    const p = this.player;
    const pcx = p.x + p.width / 2;
    const pcy = p.y + p.height / 2;

    for (const cr of this.crops.values()) {
      if (cr.tx < startTx || cr.tx > endTx || cr.ty < startTy || cr.ty > endTy) continue;
      const spr = this.atlas.cropSprites[Math.min(3, Math.max(0, cr.stage))];
      if (!spr) continue;
      const bx = cr.tx * TILE_SIZE + 16;
      const by = (cr.ty + 1) * TILE_SIZE;

      // Multi-frequency wind noise
      const n1 = Math.sin(t * 1.5 + bx * 0.02);
      const n2 = Math.sin(t * 2.9 + bx * 0.045);
      const n3 = Math.sin(t * 5.1 + bx * 0.08);
      const windNoise = (n1 * 0.55 + n2 * 0.3 + n3 * 0.15) * 0.08 * windStrength;

      // Contact pass-through push from player
      let contactPush = 0;
      const dxP = pcx - bx;
      const dyP = pcy - by;
      if (Math.abs(dxP) < 24 && dyP > -38 && dyP < 8) {
        const pushMag = 1 - Math.abs(dxP) / 24;
        const pushDir = Math.sign(p.vx) || (dxP >= 0 ? 1 : -1);
        contactPush = pushDir * pushMag * 0.18;
      }

      const totalBend = windNoise + contactPush;
      ctx.save();
      ctx.translate(bx, by);
      ctx.transform(1, 0, -totalBend, 1, 0, 0);
      ctx.drawImage(spr, -16, -32, TILE_SIZE, TILE_SIZE);
      ctx.restore();
    }
  }

  private renderDeathBags(ctx: CanvasRenderingContext2D): void {
    ctx.imageSmoothingEnabled = false;
    for (const bag of this.deathBags) {
      const bob = Math.round(Math.sin(this.animClock * 3 + bag.id) * 1.5);
      const bx = Math.round(bag.x);
      const by = Math.round(bag.y);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(bx - 10, by + 6, 20, 4);
      if (this.atlas.deathBagSprite) {
        ctx.drawImage(this.atlas.deathBagSprite, bx - 14, by - 14 + bob, 28, 24);
      }
    }
  }

  private renderWildlife(ctx: CanvasRenderingContext2D): void {
    ctx.imageSmoothingEnabled = false;
    for (const w of this.wildlife) {
      const frames = this.atlas.wildlifeSprites.get(w.kind);
      if (!frames || frames.length === 0) continue;
      const walkFrame = Math.abs(w.vx) > 8 ? (Math.floor(w.animTime * 8) & 1) : 0;
      const spr = frames[walkFrame];
      const cx = Math.round(w.x + w.width / 2);
      const by = Math.round(w.y + w.height);
      const drawW = Math.round(w.width * 1.24);
      const drawH = Math.round(w.height * 1.24);

      ctx.save();
      ctx.translate(cx, by);
      ctx.scale(w.facing, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.32)';
      ctx.fillRect(-Math.round(w.width * 0.42), -2, Math.round(w.width * 0.84), 4);
      ctx.drawImage(spr, -Math.round(drawW / 2), -drawH, drawW, drawH);
      if (w.hitFlash > 0.25) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.fillRect(-Math.round(w.width * 0.4), -Math.round(w.height * 0.9), Math.round(w.width * 0.8), Math.round(w.height * 0.8));
      }
      ctx.restore();

      if (w.hp < w.maxHp) {
        const bw = Math.max(30, Math.round(w.width * 0.85));
        const bx = Math.round(cx - bw / 2);
        const brY = Math.round(w.y - 10);
        ctx.fillStyle = 'rgba(10, 14, 20, 0.88)';
        ctx.fillRect(bx - 1, brY - 1, bw + 2, 6);
        const pct = Math.max(0, Math.min(1, w.hp / w.maxHp));
        ctx.fillStyle = pct > 0.5 ? '#4ade80' : pct > 0.25 ? '#facc15' : '#f87171';
        ctx.fillRect(bx, brY, Math.max(1, Math.round(bw * pct)), 4);
      }
    }
  }

  private syncMilitaryVehicles(): void {
    for (const z of this.publicZones) {
      if (z.label === 'Airport') {
        const key = `${z.minTx},${z.maxTx},heli`;
        if (!this.helicopters.some((h) => h.zoneKey === key)) {
          const midTx = Math.floor((z.minTx + z.maxTx) / 2);
          const groundY = (z.maxTy - 4) * TILE_SIZE;
          this.helicopters.push({
            id: this.nextVehicleId++,
            zoneKey: key,
            x: midTx * TILE_SIZE,
            y: groundY - 12 * TILE_SIZE,
            homeX: midTx * TILE_SIZE,
            baseY: groundY - 12 * TILE_SIZE,
            patrolPhase: Math.random() * Math.PI * 2,
            facing: 1,
            hp: 650,
            maxHp: 650,
            aggro: false,
            fireCd: 1.5,
            burstLeft: 0,
            hitFlash: 0,
            deadTimer: 0,
          });
        }
      } else if (z.label === 'Military Depot') {
        const key = `${z.minTx},${z.maxTx},tank`;
        if (!this.tanks.some((t) => t.zoneKey === key)) {
          const midTx = Math.floor((z.minTx + z.maxTx) / 2) + 4;
          const groundY = (z.maxTy - 4) * TILE_SIZE;
          const minX = (z.minTx + 4) * TILE_SIZE;
          const maxX = (z.maxTx - 4) * TILE_SIZE;
          this.tanks.push({
            id: this.nextVehicleId++,
            zoneKey: key,
            x: Math.max(minX, Math.min(maxX, midTx * TILE_SIZE)),
            y: groundY,
            homeX: midTx * TILE_SIZE,
            minX,
            maxX,
            facing: -1,
            turretAngle: Math.PI,
            hp: 750,
            maxHp: 750,
            aggro: false,
            fireCd: 2.2,
            hitFlash: 0,
            deadTimer: 0,
            movePhase: 0,
          });
        }
      }
    }
  }

  private damageHelicopter(h: (typeof this.helicopters)[number], amount: number): void {
    if (h.deadTimer > 0) return;
    h.hp -= amount;
    h.hitFlash = 1;
    h.aggro = true;
    this.vfx.burst(h.x, h.y, ['#ffe494', '#ff7b29', '#94a3b8'], 5, 110, 3);
    if (h.hp <= 0) {
      h.hp = 0;
      h.deadTimer = 360;
      h.aggro = false;
      this.audio.playExplosion();
      this.vfx.explosion(h.x, h.y);
      this.vfx.burst(h.x, h.y, ['#ff9f2e', '#ff4d1c', '#475569', '#fde047'], 28, 220, 5);
      this.addShake(0.55, 15);
      this.showToast(
        this.settings.language === 'ar'
          ? 'تم إسقاط طائرة الهليكوبتر! تم إسقاط لوت أسطوري!'
          : 'Attack Helicopter destroyed! High-tier loot dropped!',
        'loot'
      );
      const dropPool: Array<[string, number]> = [
        ['sniper_rifle', 1],
        ['rocket_launcher', 1],
        ['assault_rifle', 1],
        ['rocket_ammo', 10],
        ['c4_charge', 5],
        ['bullet', 84],
        ['iron_ingot', 22],
        ['scrap', 65],
        ['medkit', 8],
      ];
      for (const [id, cnt] of dropPool) {
        this.spawnDrop(h.x + (Math.random() - 0.5) * 60, h.y, id, cnt);
      }
    }
  }

  private damageTank(t: (typeof this.tanks)[number], amount: number): void {
    if (t.deadTimer > 0) return;
    t.hp -= amount;
    t.hitFlash = 1;
    t.aggro = true;
    this.vfx.burst(t.x, t.y - 22, ['#ffe494', '#cbd5e1', '#ff7b29'], 5, 95, 3);
    if (t.hp <= 0) {
      t.hp = 0;
      t.deadTimer = 360;
      t.aggro = false;
      this.audio.playExplosion();
      this.vfx.explosion(t.x, t.y - 20);
      this.vfx.burst(t.x, t.y - 20, ['#ff9f2e', '#ff3b1c', '#334155', '#fde047'], 30, 210, 5);
      this.addShake(0.6, 16);
      this.showToast(
        this.settings.language === 'ar'
          ? 'تم تدمير الدبابة العسكرية! احصل على الغنائم!'
          : 'Battle Tank destroyed! Heavy military loot dropped!',
        'loot'
      );
      const dropPool: Array<[string, number]> = [
        ['rocket_launcher', 1],
        ['grenade_launcher', 1],
        ['rocket_ammo', 12],
        ['grenade', 12],
        ['c4_charge', 5],
        ['iron_ingot', 28],
        ['scrap', 75],
        ['medkit', 6],
      ];
      for (const [id, cnt] of dropPool) {
        this.spawnDrop(t.x + (Math.random() - 0.5) * 54, t.y - 28, id, cnt);
      }
    }
  }

  private updateAirDrops(dt: number): void {
    this.airDropTimer -= dt;
    if (!this.airDropWarned && this.airDropTimer <= 15 && this.airDropTimer > 0) {
      this.airDropWarned = true;
      this.showToast(
        this.settings.language === 'ar'
          ? 'صندوق إمداد جوي سيصل بعد 15 ثانية!'
          : 'Supply Drop incoming in 15 seconds!',
        'loot'
      );
    }
    if (this.airDropTimer <= 0) {
      this.airDropTimer = 300;
      this.airDropWarned = false;
      const offsetTiles = (Math.random() < 0.5 ? -1 : 1) * (10 + Math.floor(Math.random() * 14));
      const dropTx = Math.floor(this.player.x / TILE_SIZE) + offsetTiles;
      const sy = this.getSurfaceY(dropTx) || Math.floor(this.player.y / TILE_SIZE);
      const startY = Math.max(4 * TILE_SIZE, (sy - 26) * TILE_SIZE);
      this.airDrops.push({
        id: this.nextVehicleId++,
        x: dropTx * TILE_SIZE + 16,
        y: startY,
        swayPhase: Math.random() * Math.PI * 2,
        vy: 56,
        flareCd: 0,
        landed: false,
      });
      this.showToast(
        this.settings.language === 'ar'
          ? `تم إسقاط صندوق إمداد جوي! (${offsetTiles > 0 ? 'شرق' : 'غرب'})`
          : `Air Supply Drop deployed to the ${offsetTiles > 0 ? 'East' : 'West'}!`,
        'loot'
      );
    }

    for (let i = this.airDrops.length - 1; i >= 0; i--) {
      const ad = this.airDrops[i];
      ad.swayPhase += dt * 1.9;
      ad.y += ad.vy * dt;
      ad.flareCd -= dt;
      if (ad.flareCd <= 0) {
        ad.flareCd = 0.08;
        this.vfx.emit(ad.x + (Math.random() - 0.5) * 6, ad.y - 12, (Math.random() - 0.5) * 18, -28 - Math.random() * 14, 'rgba(255, 78, 56, 0.72)', 6, 0.9, -12, 'circle');
      }
      const tx = Math.floor(ad.x / TILE_SIZE);
      const ty = Math.floor((ad.y + 16) / TILE_SIZE);
      if (ty >= WORLD_HEIGHT - 3 || TILE_META[this.getTile(tx, ty)].solid) {
        const chestTy = Math.max(2, ty - 1);
        this.setTile(tx, chestTy, TileId.Chest);
        const loot: (InventorySlot | null)[] = new Array(16).fill(null);
        const pool: InventorySlot[] = [
          { itemId: 'sniper_rifle', count: 1, durability: 480, magAmmo: 5 },
          { itemId: 'assault_rifle', count: 1, durability: 460, magAmmo: 30 },
          { itemId: 'rocket_launcher', count: 1, durability: 380, magAmmo: 1 },
          { itemId: 'rocket_ammo', count: 8 },
          { itemId: 'grenade', count: 10 },
          { itemId: 'c4_charge', count: 4 },
          { itemId: 'bullet', count: 80 },
          { itemId: 'scrap', count: 60 },
          { itemId: 'iron_ingot', count: 20 },
          { itemId: 'medkit', count: 6 },
        ];
        pool.forEach((it, idx) => { loot[idx] = it; });
        this.chests.set(`${tx},${chestTy}`, { key: `${tx},${chestTy}`, slots: loot, label: 'Air Supply Drop' });
        this.syncChestToServer(`${tx},${chestTy}`);
        this.vfx.burst(tx * TILE_SIZE + 16, chestTy * TILE_SIZE + 16, ['#ff7b29', '#fde047', '#ffffff'], 16, 120, 4);
        this.audio.playPlace(true);
        this.showToast(
          this.settings.language === 'ar' ? 'هبط صندوق الإمداد الجوي!' : 'Air Supply Drop has landed!',
          'loot'
        );
        this.airDrops.splice(i, 1);
      }
    }
  }

  private updateHelicopters(dt: number): void {
    const pCx = this.player.x + this.player.width / 2;
    const pCy = this.player.y + 18;
    for (const h of this.helicopters) {
      if (h.deadTimer > 0) {
        h.deadTimer -= dt;
        if (h.deadTimer <= 0) {
          h.hp = h.maxHp;
          h.x = h.homeX;
          h.y = h.baseY;
          h.aggro = false;
        }
        continue;
      }
      if (h.hitFlash > 0) h.hitFlash = Math.max(0, h.hitFlash - dt * 5);
      h.patrolPhase += dt * (h.aggro ? 0.9 : 0.45);
      const targetX = h.aggro ? pCx + Math.sin(h.patrolPhase) * 210 : h.homeX + Math.sin(h.patrolPhase) * 340;
      const targetY = h.baseY + Math.sin(h.patrolPhase * 2.1) * 26;
      const dx = targetX - h.x;
      h.x += Math.max(-180, Math.min(180, dx * 1.4)) * dt;
      h.y += (targetY - h.y) * Math.min(1, dt * 2.5);
      if (Math.abs(dx) > 12) h.facing = dx > 0 ? 1 : -1;

      const dist = Math.hypot(pCx - h.x, pCy - h.y);
      if (this.playerInBush) {
        h.aggro = false;
      }
      if (h.aggro && dist < 860 && !this.playerInBush && this.mode === 'PLAYING') {
        h.facing = pCx >= h.x ? 1 : -1;
        h.fireCd -= dt;
        if (h.fireCd <= 0) {
          const ang = Math.atan2(pCy - (h.y + 12), pCx - h.x) + (Math.random() - 0.5) * 0.08;
          this.projectiles.push({
            id: this.nextProjId++,
            kind: 'bullet',
            x: h.x + h.facing * 26,
            y: h.y + 12,
            prevX: h.x + h.facing * 26,
            prevY: h.y + 12,
            vx: Math.cos(ang) * 760,
            vy: Math.sin(ang) * 760,
            rotation: ang,
            radius: 4,
            damage: 14,
            fromPlayer: false,
            life: 1.5,
          });
          this.audio.playGun('assault_rifle');
          h.burstLeft = h.burstLeft > 0 ? h.burstLeft - 1 : 3;
          h.fireCd = h.burstLeft > 0 ? 0.14 : 1.75;
        }
      }
      if (h.aggro && dist > 1100) h.aggro = false;
    }
  }

  private updateTanks(dt: number): void {
    const pCx = this.player.x + this.player.width / 2;
    const pCy = this.player.y + 18;
    for (const t of this.tanks) {
      if (t.deadTimer > 0) {
        t.deadTimer -= dt;
        if (t.deadTimer <= 0) {
          t.hp = t.maxHp;
          t.x = Math.max(t.minX, Math.min(t.maxX, t.homeX));
          t.aggro = false;
        }
        continue;
      }
      if (t.hitFlash > 0) t.hitFlash = Math.max(0, t.hitFlash - dt * 5);
      const dist = Math.hypot(pCx - t.x, pCy - (t.y - 20));
      if (this.playerInBush) {
        t.aggro = false;
      }
      if (!this.playerInBush && dist < 430 && Math.abs(pCy - t.y) < 220 && this.mode === 'PLAYING') {
        t.aggro = true;
      }
      if (t.aggro && dist > 860) t.aggro = false;

      if (!t.aggro) {
        t.movePhase += dt * 0.42;
        const nextX = t.minX + ((Math.sin(t.movePhase) + 1) * 0.5) * Math.max(32, t.maxX - t.minX);
        if (Math.abs(nextX - t.x) > 0.2) t.facing = nextX > t.x ? 1 : -1;
        t.x = nextX;
        t.turretAngle = t.facing === 1 ? -0.06 : Math.PI + 0.06;
      } else if (dist < 760 && this.mode === 'PLAYING') {
        t.facing = pCx >= t.x ? 1 : -1;
        t.turretAngle = Math.atan2(pCy - (t.y - 28), pCx - t.x);
        t.fireCd -= dt;
        if (t.fireCd <= 0) {
          t.fireCd = 2.6;
          const bx = t.x + Math.cos(t.turretAngle) * 44;
          const by = t.y - 28 + Math.sin(t.turretAngle) * 44;
          this.projectiles.push({
            id: this.nextProjId++,
            kind: 'launcher_grenade',
            x: bx,
            y: by,
            prevX: bx,
            prevY: by,
            vx: Math.cos(t.turretAngle) * 520,
            vy: Math.sin(t.turretAngle) * 520 - 45,
            rotation: t.turretAngle,
            radius: 6,
            damage: 34,
            raidPower: 40,
            blastRadius: 2.1,
            fromPlayer: false,
            life: 2.2,
          });
          this.vfx.burst(bx, by, ['#ff9f2e', '#fde047', '#cbd5e1'], 10, 120, 4);
          this.audio.playExplosion();
        }
      }
    }
  }

  private renderAirDrops(ctx: CanvasRenderingContext2D): void {
    for (const ad of this.airDrops) {
      const sway = Math.sin(ad.swayPhase) * 0.14;
      ctx.save();
      ctx.translate(Math.round(ad.x), Math.round(ad.y));
      ctx.rotate(sway);
      // Canopy ropes
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-26, -38);
      ctx.lineTo(-12, -10);
      ctx.moveTo(26, -38);
      ctx.lineTo(12, -10);
      ctx.moveTo(-10, -44);
      ctx.lineTo(-4, -10);
      ctx.moveTo(10, -44);
      ctx.lineTo(4, -10);
      ctx.stroke();
      // Military olive/orange parachute canopy
      ctx.fillStyle = '#1f2933';
      ctx.beginPath();
      ctx.arc(0, -38, 30, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = '#d9534f';
      ctx.beginPath();
      ctx.arc(0, -38, 27, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = '#f3f4f6';
      ctx.fillRect(-7, -64, 14, 24);
      // Supply crate
      ctx.fillStyle = '#1f2933';
      ctx.fillRect(-16, -12, 32, 26);
      ctx.fillStyle = '#4e6347';
      ctx.fillRect(-14, -10, 28, 22);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(-14, 0, 28, 3);
      ctx.fillStyle = '#e5e7eb';
      ctx.fillRect(-3, -6, 6, 14);
      ctx.restore();
    }
  }

  private renderHelicopters(ctx: CanvasRenderingContext2D): void {
    for (const h of this.helicopters) {
      if (h.deadTimer > 0) continue;
      ctx.save();
      ctx.translate(Math.round(h.x), Math.round(h.y));
      const tilt = h.aggro ? h.facing * 0.08 : h.facing * 0.04;
      ctx.rotate(tilt);
      ctx.scale(h.facing, 1);

      // Tail boom & tail rotor
      ctx.fillStyle = '#1c241d';
      ctx.fillRect(-62, -6, 36, 10);
      ctx.fillStyle = '#485a47';
      ctx.fillRect(-60, -4, 34, 6);
      ctx.fillRect(-64, -16, 10, 14);
      const tSpin = Math.sin(this.animClock * 42) * 10;
      ctx.fillStyle = 'rgba(220,232,240,0.75)';
      ctx.fillRect(-60, -10 - Math.abs(tSpin), 3, Math.abs(tSpin) * 2 + 2);

      // Landing skids
      ctx.fillStyle = '#1e2429';
      ctx.fillRect(-20, 16, 46, 4);
      ctx.fillRect(-12, 10, 4, 8);
      ctx.fillRect(14, 10, 4, 8);

      // Armored fuselage hull
      ctx.fillStyle = '#1c241d';
      ctx.fillRect(-32, -16, 66, 28);
      ctx.fillStyle = h.hitFlash > 0.2 ? '#fef08a' : '#4f634d';
      ctx.fillRect(-30, -14, 62, 24);
      ctx.fillStyle = '#6c8269';
      ctx.fillRect(-26, -12, 52, 7);
      // Armored tinted cockpit glass
      ctx.fillStyle = '#1d2d3a';
      ctx.fillRect(14, -10, 18, 12);
      ctx.fillStyle = '#7dd3fc';
      ctx.fillRect(16, -8, 12, 4);
      // Weapon stub wing + rocket pod
      ctx.fillStyle = '#2d3748';
      ctx.fillRect(-10, 4, 20, 8);
      ctx.fillStyle = '#b91c1c';
      ctx.fillRect(6, 5, 4, 6);
      // Nose turret barrel
      ctx.fillStyle = '#1a202c';
      ctx.fillRect(32, 2, 16, 4);

      // Main rotor mast & fast spinning blade blur
      ctx.fillStyle = '#1f2937';
      ctx.fillRect(-4, -24, 8, 9);
      const bladeW = 58 + Math.sin(this.animClock * 55) * 18;
      ctx.fillStyle = 'rgba(20, 26, 30, 0.85)';
      ctx.fillRect(-bladeW, -25, bladeW * 2, 4);
      ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
      ctx.fillRect(-bladeW + 8, -24, bladeW * 2 - 16, 2);

      ctx.restore();
      if (h.hp < h.maxHp) {
        const bw = 96;
        const bx = Math.round(h.x - bw / 2);
        const by = Math.round(h.y - 42);
        ctx.fillStyle = 'rgba(10, 14, 20, 0.9)';
        ctx.fillRect(bx - 1, by - 1, bw + 2, 8);
        const pct = Math.max(0, h.hp / h.maxHp);
        ctx.fillStyle = pct > 0.5 ? '#4ade80' : pct > 0.25 ? '#facc15' : '#f87171';
        ctx.fillRect(bx, by, Math.max(1, Math.round(bw * pct)), 6);
      }
    }
  }

  private renderTanks(ctx: CanvasRenderingContext2D): void {
    for (const t of this.tanks) {
      if (t.deadTimer > 0) continue;
      ctx.save();
      ctx.translate(Math.round(t.x), Math.round(t.y));
      // Ground shadow
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.fillRect(-48, -3, 96, 6);
      // Heavy tracked treads & road wheels
      ctx.fillStyle = '#171a1c';
      ctx.fillRect(-44, -16, 88, 16);
      ctx.fillStyle = '#374151';
      for (let wx = -36; wx <= 36; wx += 14) {
        ctx.fillRect(wx - 5, -12, 10, 10);
        ctx.fillStyle = '#6b7280';
        ctx.fillRect(wx - 2, -9, 4, 4);
        ctx.fillStyle = '#374151';
      }
      // Sloped armored hull
      ctx.fillStyle = '#1b241b';
      ctx.fillRect(-40, -28, 80, 15);
      ctx.fillStyle = t.hitFlash > 0.2 ? '#fef08a' : '#4a5e47';
      ctx.fillRect(-38, -26, 76, 11);
      ctx.fillStyle = '#698065';
      ctx.fillRect(-34, -25, 68, 4);
      // Rotating heavy cannon barrel
      ctx.save();
      ctx.translate(0, -32);
      ctx.rotate(t.turretAngle);
      ctx.fillStyle = '#1b241b';
      ctx.fillRect(0, -5, 48, 9);
      ctx.fillStyle = '#4e634b';
      ctx.fillRect(2, -3, 44, 5);
      ctx.fillStyle = '#111827';
      ctx.fillRect(42, -5, 8, 9); // muzzle brake
      ctx.restore();
      // Armored turret dome
      ctx.fillStyle = '#1b241b';
      ctx.fillRect(-24, -44, 48, 18);
      ctx.fillStyle = t.hitFlash > 0.2 ? '#fef08a' : '#52694f';
      ctx.fillRect(-22, -42, 44, 14);
      ctx.fillStyle = '#758f71';
      ctx.fillRect(-18, -40, 36, 4);
      // Commander hatch & red optic slit
      ctx.fillStyle = '#2d3b2b';
      ctx.fillRect(-10, -47, 16, 5);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(t.facing === 1 ? 10 : -14, -36, 4, 3);
      ctx.restore();

      if (t.hp < t.maxHp) {
        const bw = 88;
        const bx = Math.round(t.x - bw / 2);
        const by = Math.round(t.y - 60);
        ctx.fillStyle = 'rgba(10, 14, 20, 0.9)';
        ctx.fillRect(bx - 1, by - 1, bw + 2, 8);
        const pct = Math.max(0, t.hp / t.maxHp);
        ctx.fillStyle = pct > 0.5 ? '#4ade80' : pct > 0.25 ? '#facc15' : '#f87171';
        ctx.fillRect(bx, by, Math.max(1, Math.round(bw * pct)), 6);
      }
    }
  }

  /**
   * Minimal read-only observation handle for collecting player gameplay learning data.
   */
  public getWildAIAdapter(): WildAIAdapter {
    return {
      getMode: () => this.mode,
      getSeed: () => this.seed,
      getDay: () => this.day,
      getBiome: () => this.getCurrentBiome(),
      getPlayer: () => this.player,
      getProps: () => this.props,
      getEnemies: () => this.enemies,
      getWorldSlot: () => this.activeWorldSlot,
      getNightDarkness: () => this.getNightDarkness(),
      setPlayerEventHook: (hook) => {
        this.wildAiEventHook = hook;
      },
    };
  }
}
