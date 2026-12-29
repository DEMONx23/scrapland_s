import { Client, Room } from 'colyseus.js';
import type {
  AnimationState,
  ArmorTier,
  ChestStorage,
  EnemyEntity,
  EnemyKind,
  InventorySlot,
  ToolKind,
} from './types';
import type {
  ChestSyncPayload,
  ChunkDiscoveryPayload,
  ClaimSyncPayload,
  EnemyHitPayload,
  FurnaceSyncPayload,
  InventorySyncPayload,
  PlayerSyncPayload,
  RemotePlayerState,
  TileMutationPayload,
  WorldInitSyncPayload,
} from './multiplayerTypes';

export type MultiplayerStatus = 'offline' | 'connecting' | 'online';

export interface MultiplayerCallbacks {
  onStatusChange?: (status: MultiplayerStatus, onlineCount: number) => void;
  onWorldSync?: (sync: WorldInitSyncPayload) => void;
  onTileUpdate?: (mut: TileMutationPayload) => void;
  onChestUpdate?: (payload: ChestSyncPayload) => void;
  onFurnaceUpdate?: (payload: FurnaceSyncPayload) => void;
  onClaimUpdate?: (payload: ClaimSyncPayload) => void;
  onEnemyHurtFx?: (fx: {
    id: number;
    damage: number;
    x: number;
    y: number;
    killed: boolean;
    kind: EnemyKind;
    killerSessionId: string;
  }) => void;
  onPlayerDamaged?: (payload: { damage: number; source: string }) => void;
  onWorldClock?: (day: number, timeOfDay: number) => void;
}

const SERVER_URL = "https://scrapland--3.onrender.com";
const PLAYER_ID_KEY = 'wildreach_mp_player_id';
const PLAYER_NAME_KEY = 'wildreach_mp_player_name';
const PRIVATE_SERVERS_KEY = 'wildreach_private_servers';

export interface SavedPrivateServer {
  roomId: string;
  name: string;
  createdAt: number;
}

export interface MultiplayerConnectOptions {
  roomId?: string;
  name?: string;
  isPrivate?: boolean;
  timeoutMs?: number;
}

export function getOrCreatePlayerId(): string {
  try {
    const existing = localStorage.getItem(PLAYER_ID_KEY);
    if (existing && existing.length >= 6) return existing;
    const generated = `wr_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
    localStorage.setItem(PLAYER_ID_KEY, generated);
    return generated;
  } catch {
    return `wr_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function savePlayerName(name: string): string {
  try {
    const cleaned = name.replace(/[^\w\s\u0600-\u06FF-]/g, '').trim().slice(0, 20);
    const finalName = cleaned || 'Ranger';
    localStorage.setItem(PLAYER_NAME_KEY, finalName);
    return finalName;
  } catch {
    return name.slice(0, 20) || 'Ranger';
  }
}

export function getOrCreatePlayerName(): string {
  try {
    const existing = localStorage.getItem(PLAYER_NAME_KEY);
    if (existing && existing.trim()) return existing.trim().slice(0, 20);
    const num = Math.floor(100 + Math.random() * 900);
    const name = `Ranger#${num}`;
    localStorage.setItem(PLAYER_NAME_KEY, name);
    return name;
  } catch {
    return 'Ranger';
  }
}

export function getSavedPrivateServers(): SavedPrivateServer[] {
  try {
    const raw = localStorage.getItem(PRIVATE_SERVERS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function savePrivateServer(srv: { roomId: string; name?: string }): SavedPrivateServer {
  const existing = getSavedPrivateServers();
  const cleanId = srv.roomId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24).toUpperCase();
  const name = (srv.name && srv.name.trim()) || `Private Server #${cleanId}`;
  const record: SavedPrivateServer = {
    roomId: cleanId,
    name,
    createdAt: Date.now(),
  };
  const filtered = existing.filter((s) => s.roomId !== cleanId);
  filtered.unshift(record);
  try {
    localStorage.setItem(PRIVATE_SERVERS_KEY, JSON.stringify(filtered.slice(0, 15)));
  } catch {
    // ignore
  }
  return record;
}

export function deletePrivateServer(roomId: string): SavedPrivateServer[] {
  const existing = getSavedPrivateServers();
  const filtered = existing.filter((s) => s.roomId !== roomId);
  try {
    localStorage.setItem(PRIVATE_SERVERS_KEY, JSON.stringify(filtered));
  } catch {
    // ignore
  }
  return filtered;
}

interface RawColyseusWorldState {
  seed?: number;
  day?: number;
  timeOfDay?: number;
  weather?: string;
  players?: Map<string, any> | Record<string, any>;
  enemies?: Map<string, any> | Record<string, any>;
  chests?: Map<string, any> | Record<string, any>;
}

function iterateSchemaMap(mapLike: unknown, cb: (key: string, value: any) => void): void {
  if (!mapLike) return;
  if (typeof (mapLike as Map<string, any>).forEach === 'function') {
    (mapLike as Map<string, any>).forEach((val, key) => cb(String(key), val));
    return;
  }
  if (typeof mapLike === 'object') {
    for (const [k, v] of Object.entries(mapLike as Record<string, any>)) {
      cb(k, v);
    }
  }
}

export class WildreachMultiplayerClient {
  private client: Client | null = null;
  private room: Room<RawColyseusWorldState> | null = null;
  private callbacks: MultiplayerCallbacks;
  private status: MultiplayerStatus = 'offline';
  private connectPromise: Promise<boolean> | null = null;
  private lastPlayerSendAt = 0;
  private invSyncTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingInvPayload: InventorySyncPayload | null = null;
  private disposed = false;

  public playerId: string;
  public playerName: string;
  public currentRoomId = 'public';
  public isCurrentPrivate = false;
  public remotePlayers = new Map<string, RemotePlayerState>();
  public serverEnemies = new Map<number, EnemyEntity>();
  public serverChests = new Map<string, ChestStorage>();

  constructor(callbacks: MultiplayerCallbacks = {}) {
    this.callbacks = callbacks;
    this.playerId = getOrCreatePlayerId();
    this.playerName = getOrCreatePlayerName();
  }

  public setPlayerName(name: string): void {
    const saved = savePlayerName(name);
    this.playerName = saved;
  }

  public getStatus(): MultiplayerStatus {
    return this.status;
  }

  public isConnected(): boolean {
    return this.status === 'online' && this.room !== null;
  }

  public getOnlinePlayerCount(): number {
    if (!this.isConnected()) return 1;
    return this.remotePlayers.size + 1;
  }

  public getSessionId(): string | null {
    return this.room?.sessionId || null;
  }

  private getEndpoint(): string {
    if (SERVER_URL.startsWith('https://')) {
      return 'wss://' + SERVER_URL.slice('https://'.length);
    }
    if (SERVER_URL.startsWith('http://')) {
      return 'ws://' + SERVER_URL.slice('http://'.length);
    }
    return SERVER_URL;
  }

  private setStatus(next: MultiplayerStatus): void {
    this.status = next;
    this.callbacks.onStatusChange?.(next, this.getOnlinePlayerCount());
  }

  public async connect(options?: MultiplayerConnectOptions | number): Promise<boolean> {
    if (this.disposed) return false;
    if (this.isConnected()) return true;
    if (this.connectPromise) return this.connectPromise;

    const opts: MultiplayerConnectOptions = typeof options === 'number' ? { timeoutMs: options } : options || {};
    const timeoutMs = opts.timeoutMs ?? 2800;
    const roomId = opts.roomId?.trim() || 'public';
    const isPrivate = !!opts.isPrivate && roomId !== 'public';
    this.currentRoomId = roomId;
    this.isCurrentPrivate = isPrivate;

    if (opts.name?.trim()) {
      this.setPlayerName(opts.name);
    }

    this.setStatus('connecting');

    this.connectPromise = (async () => {
      try {
        const endpoint = this.getEndpoint();
        const client = new Client(endpoint);
        this.client = client;

        let timedOut = false;
        const room = await Promise.race([
          client.joinOrCreate<RawColyseusWorldState>('world', {
            playerId: this.playerId,
            name: this.playerName,
            privateRoomId: roomId,
            isPrivate,
          }),
          new Promise<never>((_, reject) => {
            setTimeout(() => {
              timedOut = true;
              reject(new Error('Colyseus connection timeout'));
            }, timeoutMs);
          }),
        ]);

        if (this.disposed || timedOut) {
          try {
            await room.leave();
          } catch {
            // ignore
          }
          this.setStatus('offline');
          return false;
        }

        this.bindRoom(room);
        this.setStatus('online');
        return true;
      } catch {
        // Fallback silently to offline Single-Player mode
        this.room = null;
        this.remotePlayers.clear();
        this.serverEnemies.clear();
        this.setStatus('offline');
        return false;
      } finally {
        this.connectPromise = null;
      }
    })();

    return this.connectPromise;
  }

  private bindRoom(room: Room<RawColyseusWorldState>): void {
    this.room = room;
    this.remotePlayers.clear();
    this.serverEnemies.clear();
    this.serverChests.clear();

    room.onMessage('world_sync', (sync: WorldInitSyncPayload) => {
      this.serverEnemies.clear();
      for (const e of sync.enemies || []) {
        this.serverEnemies.set(e.id, { ...e });
      }
      this.serverChests.clear();
      for (const ch of sync.chests || []) {
        this.serverChests.set(ch.key, ch);
      }
      this.callbacks.onWorldSync?.(sync);
      this.callbacks.onStatusChange?.(this.status, this.getOnlinePlayerCount());
    });

    room.onMessage('tile_update', (mut: TileMutationPayload) => {
      this.callbacks.onTileUpdate?.(mut);
    });

    room.onMessage('chest_update', (payload: ChestSyncPayload) => {
      if (payload.deleted) {
        this.serverChests.delete(payload.key);
      } else {
        this.serverChests.set(payload.key, {
          key: payload.key,
          label: payload.label,
          slots: payload.slots,
        });
      }
      this.callbacks.onChestUpdate?.(payload);
    });

    room.onMessage('furnace_update', (payload: FurnaceSyncPayload) => {
      this.callbacks.onFurnaceUpdate?.(payload);
    });

    room.onMessage('claim_update', (payload: ClaimSyncPayload) => {
      this.callbacks.onClaimUpdate?.(payload);
    });

    room.onMessage('enemy_hurt_fx', (fx) => {
      this.callbacks.onEnemyHurtFx?.(fx);
    });

    room.onMessage('player_damaged', (payload: { damage: number; source: string }) => {
      this.callbacks.onPlayerDamaged?.(payload);
    });

    room.onStateChange((state) => {
      if (!state) return;
      const now = performance.now();

      if (typeof state.day === 'number' && typeof state.timeOfDay === 'number') {
        this.callbacks.onWorldClock?.(state.day, state.timeOfDay);
      }

      const activeSessions = new Set<string>();
      iterateSchemaMap(state.players, (sid, p) => {
        if (!p || sid === room.sessionId) return;
        activeSessions.add(sid);
        const existing = this.remotePlayers.get(sid);
        const next: RemotePlayerState = {
          sessionId: sid,
          playerId: String(p.playerId || sid),
          name: String(p.name || 'Ranger'),
          x: Number(p.x) || 0,
          y: Number(p.y) || 0,
          vx: Number(p.vx) || 0,
          vy: Number(p.vy) || 0,
          facing: p.facing === -1 ? -1 : 1,
          animState: (p.animState || 'idle') as AnimationState,
          animTime: Number(p.animTime) || 0,
          aimAngle: Number(p.aimAngle) || 0,
          actionType: String(p.actionType || ''),
          actionProgress: Number(p.actionProgress) || 0,
          bowCharge: Number(p.bowCharge) || 0,
          hurtTimer: Number(p.hurtTimer) || 0,
          hp: Number(p.hp) ?? 100,
          maxHp: Number(p.maxHp) || 100,
          hotbarIndex: Number(p.hotbarIndex) ?? 0,
          heldItemId: String(p.heldItemId || ''),
          heldSpriteKey: String(p.heldSpriteKey || ''),
          equippedKind: (p.equippedKind || '') as ToolKind | '',
          headArmor: (p.headArmor || 'none') as ArmorTier,
          chestArmor: (p.chestArmor || 'none') as ArmorTier,
          legsArmor: (p.legsArmor || 'none') as ArmorTier,
          inBush: !!p.inBush,
          lastUpdatedAt: now,
        };
        if (existing) {
          // Smooth target interpolation while keeping latest visual animation props
          next.x = existing.x + (next.x - existing.x) * 0.65;
          next.y = existing.y + (next.y - existing.y) * 0.65;
        }
        this.remotePlayers.set(sid, next);
      });

      for (const sid of Array.from(this.remotePlayers.keys())) {
        if (!activeSessions.has(sid)) {
          this.remotePlayers.delete(sid);
        }
      }

      const activeEnemyIds = new Set<number>();
      iterateSchemaMap(state.enemies, (_idKey, se) => {
        if (!se) return;
        const id = Number(se.id);
        if (!Number.isFinite(id)) return;
        activeEnemyIds.add(id);
        const existing = this.serverEnemies.get(id);
        const synced: EnemyEntity = {
          id,
          kind: (se.kind || 'moss_stalker') as EnemyKind,
          name: String(se.name || 'Enemy'),
          biome: (se.biome || 'forest') as EnemyEntity['biome'],
          x: existing ? existing.x + (Number(se.x) - existing.x) * 0.6 : Number(se.x) || 0,
          y: existing ? existing.y + (Number(se.y) - existing.y) * 0.6 : Number(se.y) || 0,
          vx: Number(se.vx) || 0,
          vy: Number(se.vy) || 0,
          width: Number(se.width) || 28,
          height: Number(se.height) || 34,
          facing: se.facing === -1 ? -1 : 1,
          onGround: true,
          hp: Number(se.hp) ?? 50,
          maxHp: Number(se.maxHp) || 50,
          damage: Number(se.damage) || 12,
          speed: Number(se.speed) || 95,
          animState: (se.animState || 'idle') as AnimationState,
          animTime: Number(se.animTime) || 0,
          attackCooldown: 0,
          hurtTimer: Number(se.hurtTimer) || 0,
          patrolDir: se.facing === -1 ? -1 : 1,
          patrolTimer: 1,
          alerted: !!se.alerted,
          deadTimer: Number(se.deadTimer) || 0,
          hitFlash: Number(se.hitFlash) || 0,
        };
        this.serverEnemies.set(id, synced);
      });

      for (const id of Array.from(this.serverEnemies.keys())) {
        if (!activeEnemyIds.has(id)) {
          this.serverEnemies.delete(id);
        }
      }

      iterateSchemaMap(state.chests, (key, sc) => {
        if (!sc) return;
        try {
          const parsedSlots = JSON.parse(String(sc.slotsJson || '[]')) as (InventorySlot | null)[];
          this.serverChests.set(key, {
            key,
            label: sc.label || undefined,
            slots: parsedSlots,
          });
        } catch {
          // ignore malformed chest JSON
        }
      });

      this.callbacks.onStatusChange?.(this.status, this.getOnlinePlayerCount());
    });

    room.onLeave(() => {
      if (this.room === room) {
        this.room = null;
        this.remotePlayers.clear();
        this.serverEnemies.clear();
        this.setStatus('offline');
      }
    });

    room.onError(() => {
      // Non-fatal fallback: keep game running smoothly
    });
  }

  public sendPlayerState(payload: PlayerSyncPayload): void {
    if (!this.room) return;
    const now = performance.now();
    if (now - this.lastPlayerSendAt < 48) return;
    this.lastPlayerSendAt = now;
    try {
      this.room.send('player_state', payload);
    } catch {
      // ignore send errors on closing socket
    }
  }

  public sendInventorySync(payload: InventorySyncPayload, immediate = false): void {
    if (!this.room) return;
    this.pendingInvPayload = payload;
    if (immediate) {
      if (this.invSyncTimer) {
        clearTimeout(this.invSyncTimer);
        this.invSyncTimer = null;
      }
      try {
        this.room.send('inv_sync', payload);
        this.pendingInvPayload = null;
      } catch {
        // ignore
      }
      return;
    }
    if (this.invSyncTimer) return;
    this.invSyncTimer = setTimeout(() => {
      this.invSyncTimer = null;
      if (this.room && this.pendingInvPayload) {
        try {
          this.room.send('inv_sync', this.pendingInvPayload);
        } catch {
          // ignore
        }
        this.pendingInvPayload = null;
      }
    }, 240);
  }

  public sendTileUpdate(mut: TileMutationPayload): void {
    if (!this.room) return;
    try {
      this.room.send('tile_set', mut);
    } catch {
      // ignore
    }
  }

  public sendChestUpdate(payload: ChestSyncPayload): void {
    if (!this.room) return;
    try {
      this.room.send('chest_update', payload);
    } catch {
      // ignore
    }
  }

  public sendFurnaceUpdate(payload: FurnaceSyncPayload): void {
    if (!this.room) return;
    try {
      this.room.send('furnace_update', payload);
    } catch {
      // ignore
    }
  }

  public sendClaimUpdate(payload: ClaimSyncPayload): void {
    if (!this.room) return;
    try {
      this.room.send('claim_update', payload);
    } catch {
      // ignore
    }
  }

  public sendEnemyHit(payload: EnemyHitPayload): void {
    if (!this.room) return;
    try {
      this.room.send('enemy_hit', payload);
    } catch {
      // ignore
    }
  }

  public sendChunkDiscovery(payload: ChunkDiscoveryPayload): void {
    if (!this.room) return;
    try {
      this.room.send('world_chunk_enemies', payload);
    } catch {
      // ignore
    }
  }

  public disconnect(): void {
    this.disposed = true;
    if (this.invSyncTimer) {
      clearTimeout(this.invSyncTimer);
      this.invSyncTimer = null;
    }
    if (this.room) {
      try {
        this.room.leave(true);
      } catch {
        // ignore
      }
      this.room = null;
    }
    this.client = null;
    this.remotePlayers.clear();
    this.serverEnemies.clear();
    this.setStatus('offline');
  }
}
