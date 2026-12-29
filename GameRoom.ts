import { Client, Room } from 'colyseus';
import {
  CHUNK_WIDTH,
  DAY_LENGTH_SECONDS,
  GRAVITY,
  INVENTORY_SIZE,
  ITEMS,
  MAX_FALL_SPEED,
  TILE_META,
  TILE_SIZE,
  WORLD_HEIGHT,
  getSurfaceBiomeAtTileX,
} from '../../src/game/constants';
import type {
  ChestStorage,
  ClaimZone,
  EnemyEntity,
  EnemyKind,
  FurnaceState,
  InventorySlot,
  TileId,
  WeatherKind,
  WorldChunk,
} from '../../src/game/types';
import type {
  ChestSyncPayload,
  ChunkDiscoveryPayload,
  ClaimSyncPayload,
  EnemyHitPayload,
  FurnaceSyncPayload,
  InventorySyncPayload,
  PlayerSyncPayload,
  SavedPlayerRecord,
  TileMutationPayload,
  WorldInitSyncPayload,
} from '../../src/game/multiplayerTypes';
import { computeSurfaceY, generateChunk, generateWorld } from '../../src/game/worldGen';
import {
  deleteChest,
  deleteClaim,
  deleteEnemy,
  deleteFurnace,
  loadPlayerFromDb,
  loadWorldFromDb,
  saveWorldSnapshot,
  upsertChest,
  upsertClaim,
  upsertEnemy,
  upsertFurnace,
  upsertPlayer,
  upsertTileMutation,
} from '../db';
import { ChestSchema, EnemySchema, PlayerSchema, WorldRoomState } from './schema';

const SAVE_INTERVAL_MS = 30_000;
const SIM_STEP_MS = 66; // ~15 Hz server tick for enemies & shared clock

function sanitizePlayerName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Ranger';
  const cleaned = raw.replace(/[^\w\s\u0600-\u06FF-]/g, '').trim().slice(0, 20);
  return cleaned || 'Ranger';
}

function sanitizePlayerId(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  return cleaned.length >= 4 ? cleaned : fallback;
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.max(min, Math.min(max, n));
}

function createStarterInventory(): (InventorySlot | null)[] {
  const inv: (InventorySlot | null)[] = new Array(INVENTORY_SIZE).fill(null);
  const pickDef = ITEMS.stone_pickaxe;
  inv[0] = {
    itemId: 'stone_pickaxe',
    count: 1,
    durability: pickDef?.maxDurability,
  };
  return inv;
}

export class GameRoom extends Room<WorldRoomState> {
  private seed = 42071;
  private worldGenVersion = 2;
  private nextEnemyId = 1;
  private nextClaimId = 2;
  private registeredChunks = new Set<number>();
  private chunkCache = new Map<number, WorldChunk>();
  private tileMutations = new Map<string, TileMutationPayload>();
  private chests = new Map<string, ChestStorage>();
  private furnaces = new Map<string, FurnaceState>();
  private claims: ClaimZone[] = [];
  private enemies = new Map<number, EnemyEntity>();
  private playerRecords = new Map<string, SavedPlayerRecord>();
  private sessionToPlayerId = new Map<string, string>();
  private enemyRespawnTimer = 8;
  private dirty = false;
  private privateRoomId = 'public';

  private getWorldId(): string {
    return this.privateRoomId === 'public' ? 'main' : `pvt_${this.privateRoomId}`;
  }

  public onCreate(options: { privateRoomId?: string } = {}): void {
    this.autoDispose = false;
    this.maxClients = 50;
    this.privateRoomId =
      typeof options?.privateRoomId === 'string' && options.privateRoomId.trim()
        ? options.privateRoomId.trim().slice(0, 32)
        : 'public';
    this.setState(new WorldRoomState());

    this.loadOrCreateWorld();

    this.onMessage('player_state', (client, payload: PlayerSyncPayload) => {
      this.handlePlayerState(client, payload);
    });

    this.onMessage('inv_sync', (client, payload: InventorySyncPayload) => {
      this.handleInventorySync(client, payload);
    });

    this.onMessage('tile_set', (client, payload: TileMutationPayload) => {
      this.handleTileSet(client, payload);
    });

    this.onMessage('chest_update', (client, payload: ChestSyncPayload) => {
      this.handleChestUpdate(client, payload);
    });

    this.onMessage('furnace_update', (client, payload: FurnaceSyncPayload) => {
      this.handleFurnaceUpdate(client, payload);
    });

    this.onMessage('claim_update', (client, payload: ClaimSyncPayload) => {
      this.handleClaimUpdate(client, payload);
    });

    this.onMessage('enemy_hit', (client, payload: EnemyHitPayload) => {
      this.handleEnemyHit(client, payload);
    });

    this.onMessage('world_chunk_enemies', (client, payload: ChunkDiscoveryPayload) => {
      this.handleChunkDiscovery(client, payload);
    });

    this.setSimulationInterval((dtMs) => {
      this.stepSimulation(Math.min(0.1, dtMs / 1000));
    }, SIM_STEP_MS);

    this.clock.setInterval(() => {
      this.persistWorld('periodic_30s');
    }, SAVE_INTERVAL_MS);
  }

  private loadOrCreateWorld(): void {
    const worldId = this.getWorldId();
    const loaded = loadWorldFromDb(worldId);
    if (!loaded.meta) {
      const freshSeed = (((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0) % 900000) + 10000;
      let propId = 1;
      let wildId = 1;
      let enemyId = 1;
      const gen = generateWorld(
        freshSeed,
        {
          nextPropId: () => propId++,
          nextEnemyId: () => enemyId++,
          nextWildlifeId: () => wildId++,
        },
        2
      );

      this.seed = gen.seed;
      this.worldGenVersion = 2;
      this.nextEnemyId = Math.max(enemyId, 1);
      this.nextClaimId = Math.max(2, (gen.claims?.length || 1) + 2);
      this.registeredChunks = new Set(gen.spawnedChunks);
      this.claims = gen.claims || [];

      for (const ch of gen.chunks) {
        this.chunkCache.set(ch.cx, ch);
      }
      for (const c of gen.lootChests || []) {
        this.chests.set(c.key, c);
      }
      for (const e of gen.enemies || []) {
        this.enemies.set(e.id, e);
      }

      this.state.seed = this.seed;
      this.state.worldGenVersion = this.worldGenVersion;
      this.state.day = 1;
      this.state.timeOfDay = 0.36;
      this.state.weather = 'clear';
      this.syncAllEnemiesToSchema();
      this.syncAllChestsToSchema();
      this.persistWorld('initial_create');
      console.log(`[Wildreach] Created new persistent multiplayer world (seed=${this.seed}) in world.db`);
      return;
    }

    this.seed = loaded.meta.seed;
    this.worldGenVersion = loaded.meta.worldGenVersion || 2;
    this.nextEnemyId = Math.max(1, loaded.meta.nextEnemyId);
    this.nextClaimId = Math.max(2, loaded.meta.nextClaimId);
    this.registeredChunks = new Set(loaded.meta.registeredChunks);

    for (const mut of loaded.tileMutations) {
      this.tileMutations.set(`${mut.tx},${mut.ty}`, mut);
    }
    for (const c of loaded.chests) {
      this.chests.set(c.key, c);
    }
    for (const f of loaded.furnaces) {
      this.furnaces.set(f.key, f);
    }
    this.claims = loaded.claims;

    let maxLoadedEnemyId = this.nextEnemyId;
    for (const e of loaded.enemies) {
      this.enemies.set(e.id, e);
      if (e.id >= maxLoadedEnemyId) maxLoadedEnemyId = e.id + 1;
    }
    this.nextEnemyId = maxLoadedEnemyId;

    this.state.seed = this.seed;
    this.state.worldGenVersion = this.worldGenVersion;
    this.state.day = loaded.meta.day;
    this.state.timeOfDay = loaded.meta.timeOfDay;
    this.state.weather = loaded.meta.weather;

    this.syncAllEnemiesToSchema();
    this.syncAllChestsToSchema();
    console.log(
      `[Wildreach] Restored world from world.db (seed=${this.seed}, day=${this.state.day}, tiles=${this.tileMutations.size}, chests=${this.chests.size}, enemies=${this.enemies.size})`
    );
  }

  private syncAllEnemiesToSchema(): void {
    this.state.enemies.clear();
    for (const e of this.enemies.values()) {
      this.state.enemies.set(String(e.id), this.toEnemySchema(e));
    }
  }

  private syncAllChestsToSchema(): void {
    this.state.chests.clear();
    for (const c of this.chests.values()) {
      const cs = new ChestSchema();
      cs.key = c.key;
      cs.label = c.label || '';
      cs.slotsJson = JSON.stringify(c.slots || []);
      this.state.chests.set(c.key, cs);
    }
  }

  private toEnemySchema(e: EnemyEntity): EnemySchema {
    const es = new EnemySchema();
    es.id = e.id;
    es.kind = e.kind;
    es.name = e.name;
    es.biome = e.biome;
    es.x = e.x;
    es.y = e.y;
    es.vx = e.vx;
    es.vy = e.vy;
    es.width = e.width;
    es.height = e.height;
    es.facing = e.facing;
    es.hp = e.hp;
    es.maxHp = e.maxHp;
    es.damage = e.damage;
    es.speed = e.speed;
    es.animState = e.animState;
    es.animTime = e.animTime;
    es.hitFlash = e.hitFlash;
    es.hurtTimer = e.hurtTimer;
    es.deadTimer = e.deadTimer;
    es.alerted = e.alerted;
    return es;
  }

  public onJoin(client: Client, options: { playerId?: string; name?: string } = {}): void {
    const playerId = sanitizePlayerId(options.playerId, `p_${client.sessionId}`);
    const playerName = sanitizePlayerName(options.name);
    this.sessionToPlayerId.set(client.sessionId, playerId);

    const spawnTx = 30;
    const spawnY = (computeSurfaceY(spawnTx, this.seed) - 3) * TILE_SIZE;
    let record = this.playerRecords.get(playerId) || loadPlayerFromDb(playerId);
    const isNewPlayer = !record;

    if (!record) {
      record = {
        playerId,
        name: playerName,
        x: spawnTx * TILE_SIZE,
        y: spawnY,
        hp: 100,
        hunger: 100,
        thirst: 100,
        level: 1,
        xp: 0,
        kills: 0,
        hotbarIndex: 0,
        equipment: { head: null, chest: null, legs: null },
        inventory: createStarterInventory(),
      };
      upsertPlayer(record);
    } else if (options.name) {
      record.name = playerName;
    }

    this.playerRecords.set(playerId, record);

    const ps = new PlayerSchema();
    ps.sessionId = client.sessionId;
    ps.playerId = record.playerId;
    ps.name = record.name;
    ps.x = record.x;
    ps.y = record.y;
    ps.hp = record.hp;
    ps.maxHp = 100;
    ps.hotbarIndex = record.hotbarIndex;
    ps.headArmor = (record.equipment.head && ITEMS[record.equipment.head]?.armorTier) || 'none';
    ps.chestArmor = (record.equipment.chest && ITEMS[record.equipment.chest]?.armorTier) || 'none';
    ps.legsArmor = (record.equipment.legs && ITEMS[record.equipment.legs]?.armorTier) || 'none';
    const heldSlot = record.hotbarIndex >= 0 ? record.inventory[record.hotbarIndex] : null;
    const heldDef = heldSlot ? ITEMS[heldSlot.itemId] : undefined;
    ps.heldItemId = heldSlot?.itemId || '';
    ps.heldSpriteKey = heldDef?.spriteKey || '';
    ps.equippedKind = heldDef?.toolKind || '';
    this.state.players.set(client.sessionId, ps);

    const initSync: WorldInitSyncPayload = {
      sessionId: client.sessionId,
      playerId: record.playerId,
      seed: this.seed,
      worldGenVersion: this.worldGenVersion,
      day: this.state.day,
      timeOfDay: this.state.timeOfDay,
      weather: this.state.weather as WeatherKind,
      isNewPlayer,
      playerRecord: record,
      tileMutations: Array.from(this.tileMutations.values()),
      chests: Array.from(this.chests.values()),
      furnaces: Array.from(this.furnaces.values()),
      claims: this.claims,
      enemies: Array.from(this.enemies.values()),
    };
    client.send('world_sync', initSync);
  }

  public onLeave(client: Client): void {
    const pid = this.sessionToPlayerId.get(client.sessionId);
    this.sessionToPlayerId.delete(client.sessionId);
    this.state.players.delete(client.sessionId);
    if (pid) {
      const rec = this.playerRecords.get(pid);
      if (rec) {
        try {
          upsertPlayer(rec);
        } catch {
          // ignore save error on leave
        }
      }
    }
    this.persistWorld('player_leave');
  }

  public onDispose(): void {
    this.persistWorld('room_dispose');
  }

  private handlePlayerState(client: Client, payload: PlayerSyncPayload): void {
    if (!payload || typeof payload !== 'object') return;
    const ps = this.state.players.get(client.sessionId);
    if (!ps) return;

    ps.x = clampNum(payload.x, -500000, 500000, ps.x);
    ps.y = clampNum(payload.y, -2000, WORLD_HEIGHT * TILE_SIZE + 500, ps.y);
    ps.vx = clampNum(payload.vx, -2000, 2000, 0);
    ps.vy = clampNum(payload.vy, -2000, 2000, 0);
    ps.facing = payload.facing === -1 ? -1 : 1;
    ps.animState = typeof payload.animState === 'string' ? payload.animState.slice(0, 24) : 'idle';
    ps.animTime = clampNum(payload.animTime, 0, 1e6, 0);
    ps.aimAngle = clampNum(payload.aimAngle, -Math.PI * 2, Math.PI * 2, 0);
    ps.actionType = typeof payload.actionType === 'string' ? payload.actionType.slice(0, 24) : '';
    ps.actionProgress = clampNum(payload.actionProgress, 0, 1, 0);
    ps.bowCharge = clampNum(payload.bowCharge, 0, 1, 0);
    ps.hurtTimer = clampNum(payload.hurtTimer, 0, 10, 0);
    ps.hp = clampNum(payload.hp, 0, 999, ps.hp);
    ps.maxHp = clampNum(payload.maxHp, 1, 999, ps.maxHp);
    ps.hotbarIndex = Math.round(clampNum(payload.hotbarIndex, -1, 7, ps.hotbarIndex));
    ps.heldItemId = typeof payload.heldItemId === 'string' ? payload.heldItemId.slice(0, 40) : '';
    ps.heldSpriteKey = typeof payload.heldSpriteKey === 'string' ? payload.heldSpriteKey.slice(0, 48) : '';
    ps.equippedKind = typeof payload.equippedKind === 'string' ? payload.equippedKind.slice(0, 24) : '';
    ps.headArmor = typeof payload.headArmor === 'string' ? payload.headArmor.slice(0, 24) : 'none';
    ps.chestArmor = typeof payload.chestArmor === 'string' ? payload.chestArmor.slice(0, 24) : 'none';
    ps.legsArmor = typeof payload.legsArmor === 'string' ? payload.legsArmor.slice(0, 24) : 'none';
    ps.inBush = !!payload.inBush;

    const pid = this.sessionToPlayerId.get(client.sessionId);
    if (pid) {
      const rec = this.playerRecords.get(pid);
      if (rec) {
        rec.x = ps.x;
        rec.y = ps.y;
        rec.hp = ps.hp;
        rec.hotbarIndex = ps.hotbarIndex;
      }
    }
  }

  private handleInventorySync(client: Client, payload: InventorySyncPayload): void {
    if (!payload || typeof payload !== 'object') return;
    const pid = this.sessionToPlayerId.get(client.sessionId);
    if (!pid) return;
    const rec = this.playerRecords.get(pid);
    if (!rec) return;

    if (typeof payload.name === 'string') {
      rec.name = sanitizePlayerName(payload.name);
      const ps = this.state.players.get(client.sessionId);
      if (ps) ps.name = rec.name;
    }
    rec.x = clampNum(payload.x, -500000, 500000, rec.x);
    rec.y = clampNum(payload.y, -2000, WORLD_HEIGHT * TILE_SIZE + 500, rec.y);
    rec.hp = clampNum(payload.hp, 0, 999, rec.hp);
    rec.hunger = clampNum(payload.hunger, 0, 200, rec.hunger);
    rec.thirst = clampNum(payload.thirst, 0, 200, rec.thirst);
    rec.level = Math.round(clampNum(payload.level, 1, 999, rec.level));
    rec.xp = Math.round(clampNum(payload.xp, 0, 1e9, rec.xp));
    rec.kills = Math.round(clampNum(payload.kills, 0, 1e7, rec.kills));
    rec.hotbarIndex = Math.round(clampNum(payload.hotbarIndex, -1, 7, rec.hotbarIndex));

    if (payload.equipment && typeof payload.equipment === 'object') {
      rec.equipment = {
        head: typeof payload.equipment.head === 'string' ? payload.equipment.head : null,
        chest: typeof payload.equipment.chest === 'string' ? payload.equipment.chest : null,
        legs: typeof payload.equipment.legs === 'string' ? payload.equipment.legs : null,
      };
    }

    if (Array.isArray(payload.inventory)) {
      rec.inventory = payload.inventory.slice(0, 32).map((s) => {
        if (!s || typeof s !== 'object' || typeof s.itemId !== 'string' || !ITEMS[s.itemId]) return null;
        return {
          itemId: s.itemId,
          count: Math.max(1, Math.min(999, Math.floor(Number(s.count) || 1))),
          durability: typeof s.durability === 'number' ? Math.max(0, s.durability) : undefined,
          magAmmo: typeof s.magAmmo === 'number' ? Math.max(0, Math.floor(s.magAmmo)) : undefined,
        };
      });
    }

    upsertPlayer(rec);
  }

  private handleTileSet(client: Client, payload: TileMutationPayload): void {
    if (!payload || typeof payload !== 'object') return;
    const tx = Math.trunc(Number(payload.tx));
    const ty = Math.trunc(Number(payload.ty));
    const tile = Math.trunc(Number(payload.tile)) as TileId;
    const bgWall = Math.trunc(Number(payload.bgWall));
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return;
    if (ty < 0 || ty >= WORLD_HEIGHT) return;
    if (!TILE_META[tile]) return;
    if (bgWall < 0 || bgWall > 20) return;

    const mut: TileMutationPayload = { tx, ty, tile, bgWall };
    this.tileMutations.set(`${tx},${ty}`, mut);
    upsertTileMutation(mut, this.getWorldId());
    this.dirty = true;

    this.broadcast('tile_update', mut, { except: client });
  }

  private handleChestUpdate(client: Client, payload: ChestSyncPayload): void {
    if (!payload || typeof payload !== 'object' || typeof payload.key !== 'string') return;
    const key = payload.key.slice(0, 32);
    if (!/^-?\d+,-?\d+$/.test(key)) return;

    if (payload.deleted) {
      this.chests.delete(key);
      this.state.chests.delete(key);
      deleteChest(key, this.getWorldId());
      this.broadcast('chest_update', { key, slots: [], deleted: true } satisfies ChestSyncPayload, { except: client });
      return;
    }

    const sanitizedSlots: (InventorySlot | null)[] = Array.isArray(payload.slots)
      ? payload.slots.slice(0, 32).map((s) => {
          if (!s || typeof s !== 'object' || typeof s.itemId !== 'string' || !ITEMS[s.itemId]) return null;
          return {
            itemId: s.itemId,
            count: Math.max(1, Math.min(999, Math.floor(Number(s.count) || 1))),
            durability: typeof s.durability === 'number' ? Math.max(0, s.durability) : undefined,
            magAmmo: typeof s.magAmmo === 'number' ? Math.max(0, Math.floor(s.magAmmo)) : undefined,
          };
        })
      : new Array(20).fill(null);

    const chest: ChestStorage = {
      key,
      label: typeof payload.label === 'string' ? payload.label.slice(0, 32) : undefined,
      slots: sanitizedSlots,
    };
    this.chests.set(key, chest);

    let cs = this.state.chests.get(key);
    if (!cs) {
      cs = new ChestSchema();
      cs.key = key;
      this.state.chests.set(key, cs);
    }
    cs.label = chest.label || '';
    cs.slotsJson = JSON.stringify(chest.slots);

    upsertChest(chest, this.getWorldId());
    this.dirty = true;
    this.broadcast('chest_update', { key: chest.key, label: chest.label, slots: chest.slots } satisfies ChestSyncPayload, {
      except: client,
    });
  }

  private handleFurnaceUpdate(client: Client, payload: FurnaceSyncPayload): void {
    if (!payload || typeof payload !== 'object' || typeof payload.key !== 'string') return;
    const key = payload.key.slice(0, 32);
    if (!/^-?\d+,-?\d+$/.test(key)) return;

    if (payload.deleted || !payload.state) {
      this.furnaces.delete(key);
      deleteFurnace(key, this.getWorldId());
      this.broadcast('furnace_update', { key, deleted: true } satisfies FurnaceSyncPayload, { except: client });
      return;
    }

    const st: FurnaceState = { ...payload.state, key };
    this.furnaces.set(key, st);
    upsertFurnace(st, this.getWorldId());
    this.dirty = true;
    this.broadcast('furnace_update', { key, state: st } satisfies FurnaceSyncPayload, { except: client });
  }

  private handleClaimUpdate(client: Client, payload: ClaimSyncPayload): void {
    if (!payload || typeof payload !== 'object') return;
    if (payload.op === 'delete' && typeof payload.id === 'number') {
      this.claims = this.claims.filter((c) => c.id !== payload.id);
      deleteClaim(payload.id, this.getWorldId());
      this.dirty = true;
      this.broadcast('claim_update', payload, { except: client });
      return;
    }
    if (payload.op === 'upsert' && payload.claim) {
      const c = payload.claim;
      const clean: ClaimZone = {
        id: Math.trunc(c.id),
        name: String(c.name || 'Outpost').slice(0, 28),
        tx: Math.trunc(c.tx),
        ty: Math.trunc(c.ty),
        radiusTiles: Math.max(8, Math.min(48, Math.trunc(c.radiusTiles || 14))),
        owner: String(c.owner || 'Ranger').slice(0, 28),
        level: Math.max(1, Math.min(10, Math.trunc(c.level || 1))),
      };
      const idx = this.claims.findIndex((x) => x.id === clean.id);
      if (idx >= 0) this.claims[idx] = clean;
      else this.claims.push(clean);
      if (clean.id >= this.nextClaimId) this.nextClaimId = clean.id + 1;
      upsertClaim(clean, this.getWorldId());
      this.dirty = true;
      this.broadcast('claim_update', { op: 'upsert', claim: clean } satisfies ClaimSyncPayload, { except: client });
    }
  }

  private handleEnemyHit(client: Client, payload: EnemyHitPayload): void {
    if (!payload || typeof payload !== 'object') return;
    const id = Math.trunc(Number(payload.id));
    const dmg = clampNum(payload.damage, 1, 500, 10);
    const kx = clampNum(payload.kx, -600, 600, 0);
    const ky = clampNum(payload.ky, -600, 600, 0);

    const e = this.enemies.get(id);
    if (!e || e.deadTimer > 0) return;

    e.hp = Math.max(0, e.hp - dmg);
    e.hitFlash = 0.85;
    e.hurtTimer = 0.18;
    e.alerted = true;
    e.vx = kx;
    e.vy = ky;

    const killed = e.hp <= 0;
    if (killed) {
      e.hp = 0;
      e.deadTimer = 0.01;
      deleteEnemy(e.id, this.getWorldId());
    } else {
      upsertEnemy(e, this.getWorldId());
    }

    const es = this.state.enemies.get(String(e.id));
    if (es) {
      es.hp = e.hp;
      es.hitFlash = e.hitFlash;
      es.hurtTimer = e.hurtTimer;
      es.deadTimer = e.deadTimer;
      es.alerted = e.alerted;
      es.vx = e.vx;
      es.vy = e.vy;
    }

    this.broadcast('enemy_hurt_fx', {
      id: e.id,
      damage: dmg,
      x: e.x + e.width / 2,
      y: e.y + e.height / 2,
      killed,
      kind: e.kind,
      killerSessionId: client.sessionId,
    });
    this.dirty = true;
  }

  private handleChunkDiscovery(client: Client, payload: ChunkDiscoveryPayload): void {
    if (!payload || typeof payload !== 'object') return;
    const cx = Math.trunc(Number(payload.cx));
    if (!Number.isFinite(cx) || Math.abs(cx) > 2000) return;
    if (this.registeredChunks.has(cx)) return;

    this.registeredChunks.add(cx);
    if (Array.isArray(payload.chests)) {
      for (const ch of payload.chests.slice(0, 12)) {
        if (ch && ch.key && !this.chests.has(ch.key)) {
          this.chests.set(ch.key, ch);
          const cs = new ChestSchema();
          cs.key = ch.key;
          cs.label = ch.label || '';
          cs.slotsJson = JSON.stringify(ch.slots || []);
          this.state.chests.set(ch.key, cs);
          upsertChest(ch, this.getWorldId());
        }
      }
    }
    if (Array.isArray(payload.enemies)) {
      for (const rawE of payload.enemies.slice(0, 10)) {
        if (!rawE || typeof rawE !== 'object') continue;
        const newId = this.nextEnemyId++;
        const enemy: EnemyEntity = { ...rawE, id: newId };
        this.enemies.set(newId, enemy);
        this.state.enemies.set(String(newId), this.toEnemySchema(enemy));
        upsertEnemy(enemy, this.getWorldId());
      }
    }
    this.dirty = true;
    this.broadcast('chunk_registered', { cx }, { except: client });
  }

  private getServerTile(tx: number, ty: number): TileId {
    if (ty < 0) return 0 as TileId;
    if (ty >= WORLD_HEIGHT) return 10 as TileId;
    const mut = this.tileMutations.get(`${tx},${ty}`);
    if (mut) return mut.tile;

    const cx = Math.floor(tx / CHUNK_WIDTH);
    let ch = this.chunkCache.get(cx);
    if (!ch) {
      let dummy = 1;
      ch = generateChunk(
        cx,
        this.seed,
        {
          nextPropId: () => dummy++,
          nextEnemyId: () => dummy++,
          nextWildlifeId: () => dummy++,
        },
        this.worldGenVersion
      ).chunk;
      this.chunkCache.set(cx, ch);
      if (this.chunkCache.size > 40) {
        const oldest = this.chunkCache.keys().next().value;
        if (oldest !== undefined) this.chunkCache.delete(oldest);
      }
    }
    const lx = ((tx % CHUNK_WIDTH) + CHUNK_WIDTH) % CHUNK_WIDTH;
    return ch.tiles[ty * CHUNK_WIDTH + lx] as TileId;
  }

  private isSolidAt(tx: number, ty: number): boolean {
    const t = this.getServerTile(tx, ty);
    return !!TILE_META[t]?.solid;
  }

  private moveEnemyWithCollisions(e: EnemyEntity, dt: number): void {
    e.x += e.vx * dt;
    const leftTx = Math.floor(e.x / TILE_SIZE);
    const rightTx = Math.floor((e.x + e.width - 0.01) / TILE_SIZE);
    const topTy = Math.floor(e.y / TILE_SIZE);
    const botTy = Math.floor((e.y + e.height - 0.01) / TILE_SIZE);

    if (e.vx > 0) {
      for (let ty = topTy; ty <= botTy; ty++) {
        if (this.isSolidAt(rightTx, ty)) {
          e.x = rightTx * TILE_SIZE - e.width;
          e.vx = 0;
          break;
        }
      }
    } else if (e.vx < 0) {
      for (let ty = topTy; ty <= botTy; ty++) {
        if (this.isSolidAt(leftTx, ty)) {
          e.x = (leftTx + 1) * TILE_SIZE;
          e.vx = 0;
          break;
        }
      }
    }

    e.y += e.vy * dt;
    e.onGround = false;
    const nLeftTx = Math.floor(e.x / TILE_SIZE);
    const nRightTx = Math.floor((e.x + e.width - 0.01) / TILE_SIZE);
    const nTopTy = Math.floor(e.y / TILE_SIZE);
    const nBotTy = Math.floor((e.y + e.height - 0.01) / TILE_SIZE);

    if (e.vy > 0) {
      for (let tx = nLeftTx; tx <= nRightTx; tx++) {
        if (this.isSolidAt(tx, nBotTy)) {
          e.y = nBotTy * TILE_SIZE - e.height;
          e.vy = 0;
          e.onGround = true;
          break;
        }
      }
    } else if (e.vy < 0) {
      for (let tx = nLeftTx; tx <= nRightTx; tx++) {
        if (this.isSolidAt(tx, nTopTy)) {
          e.y = (nTopTy + 1) * TILE_SIZE;
          e.vy = 0;
          break;
        }
      }
    }
  }

  private stepSimulation(dt: number): void {
    const activePlayers = Array.from(this.state.players.values());
    if (activePlayers.length === 0) return;

    this.state.timeOfDay += dt / DAY_LENGTH_SECONDS;
    if (this.state.timeOfDay >= 1) {
      this.state.timeOfDay -= 1;
      this.state.day += 1;
      this.dirty = true;
    }

    const isNight = this.state.timeOfDay < 0.23 || this.state.timeOfDay > 0.77;

    for (const [id, e] of this.enemies.entries()) {
      e.animTime += dt;
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt * 5);
      if (e.hurtTimer > 0) e.hurtTimer = Math.max(0, e.hurtTimer - dt);
      if (e.attackCooldown > 0) e.attackCooldown = Math.max(0, e.attackCooldown - dt);

      if (e.deadTimer > 0) {
        e.deadTimer += dt;
        if (e.deadTimer > 0.6) {
          this.enemies.delete(id);
          this.state.enemies.delete(String(id));
        } else {
          const es = this.state.enemies.get(String(id));
          if (es) es.deadTimer = e.deadTimer;
        }
        continue;
      }

      let nearest: PlayerSchema | null = null;
      let minDist = Infinity;
      const ex = e.x + e.width / 2;
      const ey = e.y + e.height / 2;

      for (const p of activePlayers) {
        if (p.hp <= 0) continue;
        const d = Math.hypot(p.x + 11 - ex, p.y + 22 - ey);
        if (d < minDist) {
          minDist = d;
          nearest = p;
        }
      }

      if (!nearest || minDist > 1400) continue;

      const px = nearest.x + 11;
      const aggroRange = isNight ? 360 : 250;
      if (nearest.inBush) {
        e.alerted = minDist < 28;
      } else {
        if (minDist < aggroRange) e.alerted = true;
        else if (minDist > aggroRange * 1.45) e.alerted = false;
      }

      const inClaim = this.claims.some(
        (c) => Math.hypot(ex / TILE_SIZE - c.tx, ey / TILE_SIZE - c.ty) < c.radiusTiles * 0.5
      );

      if (e.hurtTimer <= 0) {
        if (e.alerted && !inClaim) {
          e.facing = px > ex ? 1 : -1;
          e.vx = e.facing * e.speed;
          e.animState = 'run';
          const aheadTx = Math.floor((ex + e.facing * 22) / TILE_SIZE);
          const lowSolid = this.isSolidAt(aheadTx, Math.floor((e.y + e.height - 8) / TILE_SIZE));
          const highSolid = this.isSolidAt(aheadTx, Math.floor((e.y + e.height - 34) / TILE_SIZE));
          const headClear = !this.isSolidAt(aheadTx, Math.floor((e.y + e.height - 64) / TILE_SIZE));
          if (e.onGround && (lowSolid || highSolid) && headClear) {
            e.vy = highSolid ? -410 : -370;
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
      this.moveEnemyWithCollisions(e, dt);

      if (minDist < 28 && e.attackCooldown <= 0) {
        e.attackCooldown = 1.1;
        const targetClient = this.clients.find((c) => c.sessionId === nearest!.sessionId);
        targetClient?.send('player_damaged', {
          damage: e.damage,
          source: e.name,
        });
      }

      const es = this.state.enemies.get(String(id));
      if (es) {
        es.x = e.x;
        es.y = e.y;
        es.vx = e.vx;
        es.vy = e.vy;
        es.facing = e.facing;
        es.hp = e.hp;
        es.animState = e.animState;
        es.animTime = e.animTime;
        es.hitFlash = e.hitFlash;
        es.hurtTimer = e.hurtTimer;
        es.alerted = e.alerted;
      }
    }

    // Periodic ambient respawn if enemies around players run low
    this.enemyRespawnTimer -= dt;
    if (this.enemyRespawnTimer <= 0) {
      this.enemyRespawnTimer = isNight ? 12 : 22;
      if (this.enemies.size < 28 && activePlayers.length > 0) {
        const target = activePlayers[Math.floor(Math.random() * activePlayers.length)];
        const dir = Math.random() < 0.5 ? -1 : 1;
        const spawnTx = Math.floor(target.x / TILE_SIZE) + dir * (16 + Math.floor(Math.random() * 10));
        const sy = computeSurfaceY(spawnTx, this.seed);
        const biome = getSurfaceBiomeAtTileX(spawnTx);
        const kind: EnemyKind =
          biome === 'desert' ? 'dune_scorpion' : biome === 'snow' ? 'frost_golem' : 'moss_stalker';
        const stats =
          kind === 'frost_golem'
            ? { name: 'Frost Golem', hp: 95, dmg: 18, spd: 78, w: 32, h: 42 }
            : kind === 'dune_scorpion'
            ? { name: 'Dune Scorpion', hp: 65, dmg: 14, spd: 112, w: 30, h: 26 }
            : { name: 'Moss Stalker', hp: 58, dmg: 12, spd: 96, w: 28, h: 34 };
        const id = this.nextEnemyId++;
        const enemy: EnemyEntity = {
          id,
          kind,
          name: stats.name,
          biome,
          x: spawnTx * TILE_SIZE,
          y: (sy - 3) * TILE_SIZE,
          vx: 0,
          vy: 0,
          width: stats.w,
          height: stats.h,
          facing: dir === 1 ? -1 : 1,
          onGround: false,
          hp: stats.hp,
          maxHp: stats.hp,
          damage: stats.dmg,
          speed: stats.spd,
          animState: 'idle',
          animTime: 0,
          attackCooldown: 0.6,
          hurtTimer: 0,
          patrolDir: 1,
          patrolTimer: 2,
          alerted: false,
          deadTimer: 0,
          hitFlash: 0,
        };
        this.enemies.set(id, enemy);
        this.state.enemies.set(String(id), this.toEnemySchema(enemy));
        upsertEnemy(enemy);
      }
    }
  }

  public persistWorld(reason: string): void {
    try {
      saveWorldSnapshot(
        {
          meta: {
            seed: this.seed,
            worldGenVersion: this.worldGenVersion,
            day: this.state.day,
            timeOfDay: this.state.timeOfDay,
            weather: (this.state.weather as WeatherKind) || 'clear',
            nextEnemyId: this.nextEnemyId,
            nextClaimId: this.nextClaimId,
            registeredChunks: Array.from(this.registeredChunks),
          },
          tileMutations: this.tileMutations.values(),
          chests: this.chests.values(),
          furnaces: this.furnaces.values(),
          claims: this.claims,
          enemies: this.enemies.values(),
          players: this.playerRecords.values(),
        },
        this.getWorldId()
      );
      this.dirty = false;
      if (reason !== 'periodic_30s') {
        console.log(`[Wildreach] Saved world snapshot (${reason}) -> world.db`);
      }
    } catch (err) {
      console.error('[Wildreach] Failed to persist world.db:', err);
    }
  }
}
