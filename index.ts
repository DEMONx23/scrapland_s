import { TILE_SIZE } from '../game/constants';
import { WildAILearningMemory, WildAIPlayerObserver } from './learningMemory';
import {
  WildAIAdapter,
  WildAIDiagnosticsSnapshot,
  WildAIGameState,
} from './types';

function readObservationState(adapter: WildAIAdapter): WildAIGameState {
  const p = adapter.getPlayer();
  const px = p.x + p.width / 2;
  const py = p.y + p.height / 2;
  const hotbarSlot = p.inventory[p.hotbarIndex];

  const nearbyEnemies: WildAIGameState['nearbyEnemies'] = [];
  for (const e of adapter.getEnemies()) {
    if (e.deadTimer > 0) continue;
    const dist = Math.hypot(e.x + e.width / 2 - px, e.y + e.height / 2 - py);
    if (dist <= 300) {
      nearbyEnemies.push({ id: e.id, kind: e.kind, dist: Math.round(dist) });
    }
  }
  nearbyEnemies.sort((a, b) => a.dist - b.dist);

  const nearbyProps: WildAIGameState['nearbyProps'] = [];
  for (const pr of adapter.getProps()) {
    const dist = Math.hypot(pr.tx * TILE_SIZE + TILE_SIZE / 2 - px, pr.ty * TILE_SIZE + TILE_SIZE / 2 - py);
    if (dist <= 220) {
      nearbyProps.push({ id: pr.id, kind: pr.kind, dist: Math.round(dist) });
    }
  }
  nearbyProps.sort((a, b) => a.dist - b.dist);

  return {
    mode: adapter.getMode(),
    seed: adapter.getSeed(),
    day: adapter.getDay(),
    nightDarkness: adapter.getNightDarkness(),
    biome: adapter.getBiome(),
    player: {
      x: p.x,
      y: p.y,
      tx: Math.floor(px / TILE_SIZE),
      ty: Math.floor(py / TILE_SIZE),
      hp: p.hp,
      maxHp: p.maxHp,
      hunger: p.hunger,
      thirst: p.thirst,
      kills: p.kills,
      blocksMined: p.blocksMined,
      equippedItemId: hotbarSlot ? hotbarSlot.itemId : null,
    },
    nearbyEnemies,
    nearbyProps,
  };
}

/**
 * Lightweight passive player-learning controller.
 * Only observes human gameplay (gathering, crafting, building, survival, combat)
 * and stores learned patterns locally without controlling the player or managing bots.
 */
export class WildAIController {
  public readonly learningMemory: WildAILearningMemory;
  public readonly playerObserver: WildAIPlayerObserver;

  private adapter: WildAIAdapter;
  private intervalId: number | null = null;
  private listeners = new Set<(snap: WildAIDiagnosticsSnapshot) => void>();

  constructor(adapter: WildAIAdapter) {
    this.adapter = adapter;
    this.learningMemory = new WildAILearningMemory();
    this.playerObserver = new WildAIPlayerObserver(
      adapter,
      this.learningMemory,
      () => false,
      () => readObservationState(this.adapter)
    );
    this.startLearningObserver();
  }

  public startLearningObserver(): void {
    this.playerObserver.start();
    if (this.intervalId === null) {
      this.intervalId = window.setInterval(() => this.sample(), 950);
    }
    this.emit();
  }

  public pauseLearningObserver(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.playerObserver.stop();
    this.learningMemory.flush();
    this.emit();
  }

  public analyzeLearningMemory(): void {
    this.learningMemory.analyze(true);
    this.emit();
  }

  public resetLearningMemory(): void {
    this.learningMemory.resetMemory();
    this.emit();
  }

  public subscribe(cb: (snap: WildAIDiagnosticsSnapshot) => void): () => void {
    this.listeners.add(cb);
    cb(this.getDiagnostics());
    return () => {
      this.listeners.delete(cb);
    };
  }

  private sample(): void {
    if (!this.playerObserver.isAttached()) return;
    try {
      const state = readObservationState(this.adapter);
      if (state.mode === 'PLAYING') {
        this.playerObserver.sample(state);
        this.emit();
      }
    } catch {
      // ignore if engine unmounted
    }
  }

  public getDiagnostics(): WildAIDiagnosticsSnapshot {
    return {
      observing: this.playerObserver.isAttached(),
      learning: this.learningMemory.getSnapshot(),
    };
  }

  public exportReportJson(): string {
    return JSON.stringify(
      {
        system: 'PlayerLearningMemory',
        exportedAt: new Date().toISOString(),
        learning: this.learningMemory.getSnapshot(),
      },
      null,
      2
    );
  }

  public dispose(): void {
    this.pauseLearningObserver();
    this.listeners.clear();
  }

  private emit(): void {
    const snap = this.getDiagnostics();
    for (const cb of this.listeners) {
      cb(snap);
    }
  }
}

export * from './types';
export { WILDAI_LEARNING_STORAGE_KEY, WildAILearningMemory, WildAIPlayerObserver } from './learningMemory';
