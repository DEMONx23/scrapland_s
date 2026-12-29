import { ITEMS, TILE_META, TILE_SIZE } from '../game/constants';
import { BiomeId, TileId } from '../game/types';
import {
  WildAIAdapter,
  WildAIGameState,
  WildAILearningCategory,
  WildAILearningContext,
  WildAILearningObservation,
  WildAILearningSnapshot,
  WildAILearningStrategy,
  WildAIPlayerEvent,
  WildAISurvivalProfile,
  WildAIWorldLearningStat,
} from './types';

export const WILDAI_LEARNING_STORAGE_KEY = 'wildreach_wildai_learning_v1';
const LEARNING_SCHEMA_VERSION = 1;
const MAX_RECENT_OBSERVATIONS = 140;
const MAX_WORLD_STATS = 24;
const SAVE_DEBOUNCE_MS = 2000;

interface CraftStat {
  recipeId: string;
  outputId: string;
  timesCrafted: number;
  nightCount: number;
  dayCount: number;
  avgHpRatio: number;
  biomeCounts: Partial<Record<BiomeId, number>>;
}

interface GatherStat {
  propKind: string;
  timesHarvested: number;
  toolCounts: Record<string, number>;
  biomeCounts: Partial<Record<BiomeId, number>>;
}

interface WeaponStat {
  itemId: string;
  uses: number;
  kills: number;
  retreats: number;
  deaths: number;
  hpRatioSum: number;
}

interface BuildStat {
  tileId: TileId;
  placements: number;
  failures: number;
  nightCount: number;
  nearEnemyCount: number;
  biomeCounts: Partial<Record<BiomeId, number>>;
}

interface SurvivalAccumulator {
  healSamples: number;
  healHpSum: number;
  eatSamples: number;
  eatHungerSum: number;
  drinkSamples: number;
  drinkThirstSum: number;
  healItems: Record<string, number>;
  foodItems: Record<string, number>;
  drinkItems: Record<string, number>;
}

interface ExploreRouteStat {
  biome: BiomeId;
  samples: number;
  nightSamples: number;
  avgHpRatio: number;
}

interface StoredLearningData {
  version: number;
  nextObsId: number;
  totalPlayerObservations: number;
  totalAiObservations: number;
  influencesApplied: number;
  lastInfluence: { category: WildAILearningCategory; summary: string; timestamp: number } | null;
  lastAnalyzedAt: number | null;
  /** Cross-world reusable knowledge — NEVER contains world inventories, tiles, or NPC saves */
  sharedKnowledge: {
    crafts: Record<string, CraftStat>;
    gathers: Record<string, GatherStat>;
    weapons: Record<string, WeaponStat>;
    builds: Record<string, BuildStat>;
    survival: SurvivalAccumulator;
    exploreByBiome: Partial<Record<BiomeId, ExploreRouteStat>>;
    strategies: WildAILearningStrategy[];
  };
  /** World-scoped lightweight summary stats kept strictly separate per world slot + seed */
  worldStats: Record<string, WildAIWorldLearningStat>;
  recentObservations: WildAILearningObservation[];
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getSafeStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Restricted storage environment
  }
  return null;
}

function createEmptyData(): StoredLearningData {
  return {
    version: LEARNING_SCHEMA_VERSION,
    nextObsId: 1,
    totalPlayerObservations: 0,
    totalAiObservations: 0,
    influencesApplied: 0,
    lastInfluence: null,
    lastAnalyzedAt: null,
    sharedKnowledge: {
      crafts: {},
      gathers: {},
      weapons: {},
      builds: {},
      survival: {
        healSamples: 0,
        healHpSum: 0,
        eatSamples: 0,
        eatHungerSum: 0,
        drinkSamples: 0,
        drinkThirstSum: 0,
        healItems: {},
        foodItems: {},
        drinkItems: {},
      },
      exploreByBiome: {},
      strategies: [],
    },
    worldStats: {},
    recentObservations: [],
  };
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function sortTopKeys(map: Record<string, number>, limit = 4): string[] {
  return Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k]) => k);
}

/**
 * Local-only Persistent Learning Memory for WildAI (Stage 4).
 *
 * - Stored strictly under `wildreach_wildai_learning_v1` (never touches game world saves).
 * - Separates cross-world reusable knowledge from per-world summary statistics.
 * - Accepts an optional StorageLike adapter so tests can verify real persistence in Node.
 */
export class WildAILearningMemory {
  private storage: StorageLike | null;
  private data: StoredLearningData;
  private dirty = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private persisted = false;
  private storageBytes = 0;
  private observing = false;
  private currentWorldKey: string | null = null;

  constructor(storage?: StorageLike | null) {
    this.storage = storage === undefined ? getSafeStorage() : storage;
    this.data = this.load();
  }

  public isObserving(): boolean {
    return this.observing;
  }

  public setObserving(on: boolean): void {
    this.observing = on;
    if (!on) this.flush();
  }

  public setCurrentWorldKey(worldKey: string): void {
    this.currentWorldKey = worldKey;
  }

  private load(): StoredLearningData {
    if (!this.storage) return createEmptyData();
    try {
      const raw = this.storage.getItem(WILDAI_LEARNING_STORAGE_KEY);
      if (!raw) return createEmptyData();
      const parsed = JSON.parse(raw) as Partial<StoredLearningData>;
      if (!parsed || parsed.version !== LEARNING_SCHEMA_VERSION || !parsed.sharedKnowledge) {
        return createEmptyData();
      }
      this.persisted = true;
      this.storageBytes = raw.length;
      const empty = createEmptyData();
      return {
        ...empty,
        ...parsed,
        sharedKnowledge: {
          ...empty.sharedKnowledge,
          ...parsed.sharedKnowledge,
          survival: {
            ...empty.sharedKnowledge.survival,
            ...(parsed.sharedKnowledge.survival || {}),
          },
          strategies: Array.isArray(parsed.sharedKnowledge.strategies)
            ? parsed.sharedKnowledge.strategies
            : [],
        },
        worldStats: parsed.worldStats && typeof parsed.worldStats === 'object' ? parsed.worldStats : {},
        recentObservations: Array.isArray(parsed.recentObservations)
          ? parsed.recentObservations.slice(0, MAX_RECENT_OBSERVATIONS)
          : [],
      };
    } catch {
      return createEmptyData();
    }
  }

  private scheduleSave(): void {
    this.dirty = true;
    if (!this.storage) return;
    if (this.saveTimer !== null) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, SAVE_DEBOUNCE_MS);
  }

  public flush(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.dirty || !this.storage) return;
    try {
      const raw = JSON.stringify(this.data);
      this.storage.setItem(WILDAI_LEARNING_STORAGE_KEY, raw);
      this.storageBytes = raw.length;
      this.persisted = true;
      this.dirty = false;
    } catch {
      // Storage quota full — trim oldest observations once and retry compactly
      try {
        this.data.recentObservations = this.data.recentObservations.slice(0, 40);
        const raw = JSON.stringify(this.data);
        this.storage.setItem(WILDAI_LEARNING_STORAGE_KEY, raw);
        this.storageBytes = raw.length;
        this.persisted = true;
        this.dirty = false;
      } catch {
        this.persisted = false;
      }
    }
  }

  public recordObservation(input: {
    source: 'player' | 'ai';
    category: WildAILearningCategory;
    action: string;
    outcome: 'success' | 'failure' | 'neutral';
    details: Record<string, string | number | boolean | null>;
    context: WildAILearningContext;
  }): WildAILearningObservation {
    const obs: WildAILearningObservation = {
      id: this.data.nextObsId++,
      timestamp: Date.now(),
      source: input.source,
      category: input.category,
      action: input.action,
      outcome: input.outcome,
      details: input.details,
      context: input.context,
    };

    this.currentWorldKey = input.context.worldKey;
    this.data.recentObservations.unshift(obs);
    if (this.data.recentObservations.length > MAX_RECENT_OBSERVATIONS) {
      this.data.recentObservations.pop();
    }

    if (input.source === 'player') {
      this.data.totalPlayerObservations += 1;
      this.absorbPlayerKnowledge(obs);
    } else {
      this.data.totalAiObservations += 1;
    }

    // Track lightweight world-specific summary (never mixes inventories/buildings)
    this.updateWorldStat(obs);

    // Re-analyze automatically on meaningful milestones so learned rules stay fresh
    if (
      input.source === 'player' &&
      (this.data.totalPlayerObservations <= 6 ||
        this.data.totalPlayerObservations % 5 === 0 ||
        obs.category === 'craft' ||
        obs.category === 'survival' ||
        (obs.category === 'combat' && obs.outcome !== 'neutral'))
    ) {
      this.analyze(false);
    }

    this.scheduleSave();
    return obs;
  }

  private updateWorldStat(obs: WildAILearningObservation): void {
    const wk = obs.context.worldKey;
    let st = this.data.worldStats[wk];
    if (!st) {
      st = {
        worldKey: wk,
        observationsCount: 0,
        crafts: 0,
        builds: 0,
        gathers: 0,
        kills: 0,
        deaths: 0,
        lastBiome: obs.context.biome,
        lastSeenAt: obs.timestamp,
      };
      this.data.worldStats[wk] = st;
      // Bound number of tracked world summaries
      const keys = Object.keys(this.data.worldStats);
      if (keys.length > MAX_WORLD_STATS) {
        const oldest = keys
          .map((k) => this.data.worldStats[k])
          .sort((a, b) => a.lastSeenAt - b.lastSeenAt)[0];
        if (oldest) delete this.data.worldStats[oldest.worldKey];
      }
    }
    st.observationsCount += 1;
    st.lastBiome = obs.context.biome;
    st.lastSeenAt = obs.timestamp;
    if (obs.category === 'craft' && obs.outcome === 'success') st.crafts += 1;
    if (obs.category === 'build' && obs.outcome === 'success') st.builds += 1;
    if (obs.category === 'gather' && obs.outcome === 'success') st.gathers += 1;
    if (obs.category === 'combat' && obs.action === 'kill') st.kills += 1;
    if (obs.category === 'encounter' && obs.action === 'death') st.deaths += 1;
  }

  private absorbPlayerKnowledge(obs: WildAILearningObservation): void {
    const sk = this.data.sharedKnowledge;
    const ctx = obs.context;

    if (obs.category === 'craft' && obs.outcome === 'success') {
      const recipeId = String(obs.details.recipeId || '');
      const outputId = String(obs.details.outputId || '');
      if (!recipeId) return;
      let cs = sk.crafts[recipeId];
      if (!cs) {
        cs = {
          recipeId,
          outputId,
          timesCrafted: 0,
          nightCount: 0,
          dayCount: 0,
          avgHpRatio: ctx.hpRatio,
          biomeCounts: {},
        };
        sk.crafts[recipeId] = cs;
      }
      cs.timesCrafted += 1;
      cs.avgHpRatio = (cs.avgHpRatio * (cs.timesCrafted - 1) + ctx.hpRatio) / cs.timesCrafted;
      if (ctx.isNight) cs.nightCount += 1;
      else cs.dayCount += 1;
      cs.biomeCounts[ctx.biome] = (cs.biomeCounts[ctx.biome] || 0) + 1;
      return;
    }

    if (obs.category === 'gather' && obs.outcome === 'success') {
      const propKind = String(obs.details.propKind || 'resource');
      let gs = sk.gathers[propKind];
      if (!gs) {
        gs = { propKind, timesHarvested: 0, toolCounts: {}, biomeCounts: {} };
        sk.gathers[propKind] = gs;
      }
      gs.timesHarvested += 1;
      const tool = ctx.equippedItemId || 'bare_hands';
      gs.toolCounts[tool] = (gs.toolCounts[tool] || 0) + 1;
      gs.biomeCounts[ctx.biome] = (gs.biomeCounts[ctx.biome] || 0) + 1;
      return;
    }

    if (obs.category === 'build') {
      const tileId = Number(obs.details.tileId);
      if (!Number.isFinite(tileId)) return;
      let bs = sk.builds[String(tileId)];
      if (!bs) {
        bs = { tileId: tileId as TileId, placements: 0, failures: 0, nightCount: 0, nearEnemyCount: 0, biomeCounts: {} };
        sk.builds[String(tileId)] = bs;
      }
      if (obs.outcome === 'success') {
        bs.placements += 1;
        if (ctx.isNight) bs.nightCount += 1;
        if (ctx.nearbyEnemies > 0) bs.nearEnemyCount += 1;
        bs.biomeCounts[ctx.biome] = (bs.biomeCounts[ctx.biome] || 0) + 1;
      } else if (obs.outcome === 'failure') {
        bs.failures += 1;
      }
      return;
    }

    if (obs.category === 'survival' && obs.outcome === 'success') {
      const itemId = String(obs.details.itemId || '');
      const def = ITEMS[itemId];
      const surv = sk.survival;
      const hpBefore = Number(obs.details.hpBefore);
      const hungerBefore = Number(obs.details.hungerBefore);
      const thirstBefore = Number(obs.details.thirstBefore);
      if (def?.healHp && Number.isFinite(hpBefore)) {
        surv.healSamples += 1;
        surv.healHpSum += hpBefore;
        surv.healItems[itemId] = (surv.healItems[itemId] || 0) + 1;
      }
      if (def?.healHunger && Number.isFinite(hungerBefore)) {
        surv.eatSamples += 1;
        surv.eatHungerSum += hungerBefore;
        surv.foodItems[itemId] = (surv.foodItems[itemId] || 0) + 1;
      }
      if (def?.healThirst && Number.isFinite(thirstBefore)) {
        surv.drinkSamples += 1;
        surv.drinkThirstSum += thirstBefore;
        surv.drinkItems[itemId] = (surv.drinkItems[itemId] || 0) + 1;
      }
      return;
    }

    if (obs.category === 'combat' || (obs.category === 'encounter' && obs.action === 'death')) {
      const weaponId = String(obs.details.weaponId || ctx.equippedItemId || 'bare_hands');
      let ws = sk.weapons[weaponId];
      if (!ws) {
        ws = { itemId: weaponId, uses: 0, kills: 0, retreats: 0, deaths: 0, hpRatioSum: 0 };
        sk.weapons[weaponId] = ws;
      }
      ws.uses += 1;
      ws.hpRatioSum += ctx.hpRatio;
      if (obs.action === 'kill') ws.kills += 1;
      if (obs.action === 'retreat') ws.retreats += 1;
      if (obs.action === 'death') ws.deaths += 1;
      return;
    }

    if (obs.category === 'explore') {
      let ex = sk.exploreByBiome[ctx.biome];
      if (!ex) {
        ex = { biome: ctx.biome, samples: 0, nightSamples: 0, avgHpRatio: ctx.hpRatio };
        sk.exploreByBiome[ctx.biome] = ex;
      }
      ex.samples += 1;
      if (ctx.isNight) ex.nightSamples += 1;
      ex.avgHpRatio = (ex.avgHpRatio * (ex.samples - 1) + ctx.hpRatio) / ex.samples;
    }
  }

  /**
   * Analyzes accumulated player observations into concrete, reusable strategy insights.
   */
  public analyze(flushNow = true): WildAILearningStrategy[] {
    const now = Date.now();
    const sk = this.data.sharedKnowledge;
    const strategies: WildAILearningStrategy[] = [];

    // 1. Crafting priority strategy
    const topCrafts = Object.values(sk.crafts).sort((a, b) => b.timesCrafted - a.timesCrafted);
    if (topCrafts.length > 0) {
      const c = topCrafts[0];
      const name = ITEMS[c.outputId]?.name || c.outputId;
      strategies.push({
        id: 'strat_top_craft',
        category: 'craft',
        title: `Prioritize crafting ${name}`,
        recommendation: `Player crafted ${name} ${c.timesCrafted}× (${c.nightCount} at night). Boost priority when ingredients are ready.`,
        confidence: clamp(0.35 + c.timesCrafted * 0.14, 0.35, 0.96),
        sampleCount: c.timesCrafted,
        updatedAt: now,
      });
    }

    // 2. Gathering preference strategy
    const topGathers = Object.values(sk.gathers).sort((a, b) => b.timesHarvested - a.timesHarvested);
    if (topGathers.length > 0) {
      const g = topGathers[0];
      const bestTool = sortTopKeys(g.toolCounts, 1)[0] || 'bare_hands';
      strategies.push({
        id: 'strat_top_gather',
        category: 'gather',
        title: `Target ${g.propKind.replace(/_/g, ' ')} with ${bestTool.replace(/_/g, ' ')}`,
        recommendation: `Harvested ${g.timesHarvested}× most frequently using ${bestTool.replace(/_/g, ' ')}.`,
        confidence: clamp(0.35 + g.timesHarvested * 0.08, 0.35, 0.95),
        sampleCount: g.timesHarvested,
        updatedAt: now,
      });
    }

    // 3. Survival threshold strategy
    const sp = this.getSurvivalProfile();
    if (sp.sampleCount >= 1) {
      const healPick = sp.preferredHealItems[0] || 'medkit';
      strategies.push({
        id: 'strat_survival_profile',
        category: 'survival',
        title: `Adaptive survival thresholds`,
        recommendation: `Heal below ${sp.healHpThreshold} HP (prefer ${healPick}), eat below ${sp.eatHungerThreshold}%, drink below ${sp.drinkThirstThreshold}%.`,
        confidence: clamp(0.35 + sp.sampleCount * 0.12, 0.35, 0.95),
        sampleCount: sp.sampleCount,
        updatedAt: now,
      });
    }

    // 4. Combat tactic strategy
    const rankedWeapons = Object.values(sk.weapons)
      .map((w) => ({ w, score: w.kills * 3 + w.uses - w.deaths * 2 }))
      .sort((a, b) => b.score - a.score);
    if (rankedWeapons.length > 0) {
      const best = rankedWeapons[0].w;
      const wName = ITEMS[best.itemId]?.name || best.itemId.replace(/_/g, ' ');
      strategies.push({
        id: 'strat_combat_weapon',
        category: 'combat',
        title: `Favor ${wName} in combat`,
        recommendation: `${best.kills} kills / ${best.deaths} deaths across ${best.uses} recorded combat events.`,
        confidence: clamp(0.3 + (best.uses + best.kills) * 0.12, 0.3, 0.94),
        sampleCount: best.uses,
        updatedAt: now,
      });
    }

    // 5. Building habit strategy
    const topBuilds = Object.values(sk.builds).sort((a, b) => b.placements - a.placements);
    if (topBuilds.length > 0 && topBuilds[0].placements > 0) {
      const b = topBuilds[0];
      const tileName = TILE_META[b.tileId]?.name || `Tile ${b.tileId}`;
      const when = b.nightCount >= b.placements / 2 ? 'especially at night' : 'during expansion';
      strategies.push({
        id: 'strat_build_habit',
        category: 'build',
        title: `Build ${tileName} ${when}`,
        recommendation: `Placed ${b.placements}× (${b.failures} failed attempts).`,
        confidence: clamp(0.3 + b.placements * 0.1, 0.3, 0.92),
        sampleCount: b.placements + b.failures,
        updatedAt: now,
      });
    }

    // 6. Exploration pattern strategy
    const topExplore = Object.values(sk.exploreByBiome)
      .filter((x): x is ExploreRouteStat => !!x)
      .sort((a, b) => b.samples - a.samples);
    if (topExplore.length > 0 && topExplore[0].samples >= 2) {
      const ex = topExplore[0];
      strategies.push({
        id: 'strat_explore_biome',
        category: 'explore',
        title: `Explore ${ex.biome} routes`,
        recommendation: `Most active movement recorded in ${ex.biome} (${ex.samples} samples, avg ${Math.round(ex.avgHpRatio * 100)}% HP).`,
        confidence: clamp(0.3 + ex.samples * 0.06, 0.3, 0.9),
        sampleCount: ex.samples,
        updatedAt: now,
      });
    }

    sk.strategies = strategies;
    this.data.lastAnalyzedAt = now;
    if (flushNow) {
      this.dirty = true;
      this.flush();
    }
    return strategies;
  }

  public getSurvivalProfile(): WildAISurvivalProfile {
    const s = this.data.sharedKnowledge.survival;
    const sampleCount = s.healSamples + s.eatSamples + s.drinkSamples;
    return {
      healHpThreshold:
        s.healSamples > 0 ? Math.round(clamp(s.healHpSum / s.healSamples, 35, 85)) : 58,
      eatHungerThreshold:
        s.eatSamples > 0 ? Math.round(clamp(s.eatHungerSum / s.eatSamples, 30, 80)) : 55,
      drinkThirstThreshold:
        s.drinkSamples > 0 ? Math.round(clamp(s.drinkThirstSum / s.drinkSamples, 30, 80)) : 55,
      preferredHealItems: sortTopKeys(s.healItems, 5),
      preferredFoodItems: sortTopKeys(s.foodItems, 5),
      preferredDrinkItems: sortTopKeys(s.drinkItems, 5),
      sampleCount,
    };
  }

  public getCraftingBoost(recipeId: string): number {
    const cs = this.data.sharedKnowledge.crafts[recipeId];
    if (!cs) return 0;
    return clamp(cs.timesCrafted * 12, 0, 60);
  }

  public getWeaponTacticBoost(itemId: string): number {
    const ws = this.data.sharedKnowledge.weapons[itemId];
    if (!ws) return 0;
    const raw = ws.kills * 10 + ws.uses * 2 - ws.deaths * 12;
    return clamp(raw, -20, 45);
  }

  public getPropPreferenceBoost(propKind: string): number {
    const gs = this.data.sharedKnowledge.gathers[propKind];
    if (!gs) return 0;
    return clamp(gs.timesHarvested * 4, 0, 28);
  }

  public getBuildPreferenceBoost(tileId: TileId): number {
    const bs = this.data.sharedKnowledge.builds[String(tileId)];
    if (!bs) return 0;
    return clamp(bs.placements * 5 - bs.failures * 2, -10, 30);
  }

  public recordInfluence(category: WildAILearningCategory, summary: string): void {
    this.data.influencesApplied += 1;
    this.data.lastInfluence = { category, summary, timestamp: Date.now() };
    this.scheduleSave();
  }

  public resetMemory(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.data = createEmptyData();
    this.dirty = false;
    this.storageBytes = 0;
    this.persisted = false;
    try {
      this.storage?.removeItem(WILDAI_LEARNING_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  public exportJson(): string {
    this.flush();
    return JSON.stringify(
      {
        storageKey: WILDAI_LEARNING_STORAGE_KEY,
        exportedAt: new Date().toISOString(),
        data: this.data,
      },
      null,
      2
    );
  }

  public getSnapshot(): WildAILearningSnapshot {
    const sk = this.data.sharedKnowledge;
    const topCrafts = Object.values(sk.crafts)
      .map((c) => ({
        recipeId: c.recipeId,
        outputId: c.outputId,
        count: c.timesCrafted,
        score: this.getCraftingBoost(c.recipeId),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    const topGatherProps = Object.values(sk.gathers)
      .map((g) => ({
        propKind: g.propKind,
        count: g.timesHarvested,
        topTool: sortTopKeys(g.toolCounts, 1)[0] || null,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    const topWeapons = Object.values(sk.weapons)
      .map((w) => ({
        itemId: w.itemId,
        uses: w.uses,
        kills: w.kills,
        retreats: w.retreats,
        score: this.getWeaponTacticBoost(w.itemId),
      }))
      .sort((a, b) => b.score - a.score || b.uses - a.uses)
      .slice(0, 6);

    const worldStats = Object.values(this.data.worldStats)
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
      .slice(0, 8);

    return {
      observing: this.observing,
      storageKey: WILDAI_LEARNING_STORAGE_KEY,
      storageBytes: this.storageBytes,
      persisted: this.persisted,
      totalPlayerObservations: this.data.totalPlayerObservations,
      totalAiObservations: this.data.totalAiObservations,
      worldsSeenCount: Object.keys(this.data.worldStats).length,
      currentWorldKey: this.currentWorldKey,
      influencesApplied: this.data.influencesApplied,
      lastInfluence: this.data.lastInfluence ? { ...this.data.lastInfluence } : null,
      lastAnalyzedAt: this.data.lastAnalyzedAt,
      survivalProfile: this.getSurvivalProfile(),
      strategies: sk.strategies.map((s) => ({ ...s })),
      topCrafts,
      topGatherProps,
      topWeapons,
      recentObservations: this.data.recentObservations.slice(0, 16).map((o) => ({
        ...o,
        details: { ...o.details },
        context: { ...o.context },
      })),
      worldStats: worldStats.map((w) => ({ ...w })),
    };
  }
}

/**
 * Lightweight event + delta observer attached to WildAIAdapter only when enabled.
 * Tags events as `'player'` when the human is playing and `'ai'` when AISurvivorAgent
 * is controlling the character, keeping player-learned memory clean.
 */
export class WildAIPlayerObserver {
  private adapter: WildAIAdapter;
  private memory: WildAILearningMemory;
  private isAiControlling: () => boolean;
  private getState: () => WildAIGameState;
  private attached = false;

  private lastWorldKey: string | null = null;
  private lastBlocksMined = 0;
  private lastKills = 0;
  private lastExploreSampleAt = 0;
  private lastExploreTx = 0;
  private lastExploreTy = 0;
  private activeEncounter = false;
  private encounterStartHpRatio = 1;
  private encounterWeapon: string | null = null;

  constructor(
    adapter: WildAIAdapter,
    memory: WildAILearningMemory,
    isAiControlling: () => boolean,
    getState: () => WildAIGameState
  ) {
    this.adapter = adapter;
    this.memory = memory;
    this.isAiControlling = isAiControlling;
    this.getState = getState;
  }

  public isAttached(): boolean {
    return this.attached;
  }

  public start(): void {
    if (this.attached) return;
    this.attached = true;
    this.memory.setObserving(true);
    try {
      const s = this.getState();
      const wk = this.makeWorldKey(s);
      this.resetBaselines(s, wk);
      this.memory.setCurrentWorldKey(wk);
    } catch {
      // engine not ready
    }
    this.adapter.setPlayerEventHook((evt) => this.handleEvent(evt));
  }

  public stop(): void {
    if (!this.attached) return;
    this.attached = false;
    this.adapter.setPlayerEventHook(null);
    this.memory.setObserving(false);
  }

  private makeWorldKey(s: WildAIGameState): string {
    return `${this.adapter.getWorldSlot()}:${s.seed}`;
  }

  private makeContext(s: WildAIGameState): WildAILearningContext {
    return {
      worldKey: this.makeWorldKey(s),
      biome: s.biome,
      day: s.day,
      isNight: s.nightDarkness > 0.4,
      hpRatio: Number((s.player.hp / Math.max(1, s.player.maxHp)).toFixed(2)),
      hunger: s.player.hunger,
      thirst: s.player.thirst,
      nearbyEnemies: s.nearbyEnemies.filter((e) => e.dist <= 260).length,
      equippedItemId: s.player.equippedItemId,
      tx: s.player.tx,
      ty: s.player.ty,
    };
  }

  private resetBaselines(s: WildAIGameState, wk: string): void {
    this.lastWorldKey = wk;
    this.lastBlocksMined = s.player.blocksMined;
    this.lastKills = s.player.kills;
    this.lastExploreTx = s.player.tx;
    this.lastExploreTy = s.player.ty;
    this.lastExploreSampleAt = Date.now();
    this.activeEncounter = false;
  }

  private handleEvent(evt: WildAIPlayerEvent): void {
    if (!this.attached) return;
    let s: WildAIGameState;
    try {
      s = this.getState();
    } catch {
      return;
    }
    const source: 'player' | 'ai' = this.isAiControlling() ? 'ai' : 'player';
    const ctx = this.makeContext(s);

    if (evt.type === 'craft') {
      this.memory.recordObservation({
        source,
        category: 'craft',
        action: `craft_${evt.outputId}`,
        outcome: 'success',
        details: {
          recipeId: evt.recipeId,
          outputId: evt.outputId,
          outputCount: evt.outputCount,
          station: evt.station || 'hand',
        },
        context: ctx,
      });
    } else if (evt.type === 'build') {
      this.memory.recordObservation({
        source,
        category: 'build',
        action: `place_${TILE_META[evt.tileId]?.name || evt.tileId}`,
        outcome: evt.ok ? 'success' : 'failure',
        details: {
          tileId: evt.tileId,
          tx: evt.tx,
          ty: evt.ty,
          reason: evt.reason || null,
        },
        context: ctx,
      });
    } else if (evt.type === 'consume') {
      this.memory.recordObservation({
        source,
        category: 'survival',
        action: `use_${evt.itemId}`,
        outcome: 'success',
        details: {
          itemId: evt.itemId,
          hpBefore: Math.round(evt.hpBefore),
          hungerBefore: Math.round(evt.hungerBefore),
          thirstBefore: Math.round(evt.thirstBefore),
        },
        context: ctx,
      });
    } else if (evt.type === 'select_hotbar') {
      // Only record meaningful context switches (near prop or enemy) to avoid noise
      const nearThreat = ctx.nearbyEnemies > 0;
      const nearProp = s.nearbyProps.length > 0 && s.nearbyProps[0].dist <= 160;
      if (nearThreat || nearProp) {
        this.memory.recordObservation({
          source,
          category: 'inventory',
          action: evt.itemId ? `equip_${evt.itemId}` : 'unequip',
          outcome: 'neutral',
          details: {
            slot: evt.index,
            itemId: evt.itemId,
            nearThreat,
            nearPropKind: nearProp ? s.nearbyProps[0].kind : null,
          },
          context: ctx,
        });
      }
    } else if (evt.type === 'death') {
      this.memory.recordObservation({
        source,
        category: 'encounter',
        action: 'death',
        outcome: 'failure',
        details: {
          cause: evt.cause,
          weaponId: ctx.equippedItemId || this.encounterWeapon || 'bare_hands',
        },
        context: ctx,
      });
      this.activeEncounter = false;
    }
  }

  /**
   * Periodic delta sampler — called from WildAIController.tick() when enabled.
   * Zero per-frame cost.
   */
  public sample(s: WildAIGameState): void {
    if (!this.attached || s.mode !== 'PLAYING') return;
    const wk = this.makeWorldKey(s);
    if (wk !== this.lastWorldKey) {
      this.resetBaselines(s, wk);
      this.memory.setCurrentWorldKey(wk);
      return;
    }

    const source: 'player' | 'ai' = this.isAiControlling() ? 'ai' : 'player';
    const ctx = this.makeContext(s);
    const now = Date.now();

    // 1. Mining / resource gathering delta
    if (s.player.blocksMined > this.lastBlocksMined) {
      const delta = s.player.blocksMined - this.lastBlocksMined;
      this.lastBlocksMined = s.player.blocksMined;
      const nearestProp = s.nearbyProps[0];
      this.memory.recordObservation({
        source,
        category: 'gather',
        action: nearestProp && nearestProp.dist <= 180 ? `harvest_${nearestProp.kind}` : 'mine_block',
        outcome: 'success',
        details: {
          delta,
          propKind: nearestProp && nearestProp.dist <= 180 ? nearestProp.kind : 'terrain_block',
          tool: ctx.equippedItemId || 'bare_hands',
        },
        context: ctx,
      });
    } else if (s.player.blocksMined < this.lastBlocksMined) {
      this.lastBlocksMined = s.player.blocksMined;
    }

    // 2. Combat kills delta
    if (s.player.kills > this.lastKills) {
      const delta = s.player.kills - this.lastKills;
      this.lastKills = s.player.kills;
      this.memory.recordObservation({
        source,
        category: 'combat',
        action: 'kill',
        outcome: 'success',
        details: {
          killsDelta: delta,
          weaponId: ctx.equippedItemId || this.encounterWeapon || 'bare_hands',
          hpAtStart: Math.round(this.encounterStartHpRatio * 100),
        },
        context: ctx,
      });
      this.activeEncounter = false;
    } else if (s.player.kills < this.lastKills) {
      this.lastKills = s.player.kills;
    }

    // 3. Encounter tracking (threat entered / retreated)
    const closeEnemies = s.nearbyEnemies.filter((e) => e.dist <= 230);
    if (closeEnemies.length > 0 && !this.activeEncounter) {
      this.activeEncounter = true;
      this.encounterStartHpRatio = ctx.hpRatio;
      this.encounterWeapon = ctx.equippedItemId;
    } else if (closeEnemies.length === 0 && this.activeEncounter) {
      const retreatedLowHp = ctx.hpRatio < 0.45 && this.encounterStartHpRatio >= 0.45;
      if (retreatedLowHp) {
        this.memory.recordObservation({
          source,
          category: 'combat',
          action: 'retreat',
          outcome: 'neutral',
          details: {
            weaponId: this.encounterWeapon || ctx.equippedItemId || 'bare_hands',
            hpRemainingPct: Math.round(ctx.hpRatio * 100),
          },
          context: ctx,
        });
      }
      this.activeEncounter = false;
    }

    // 4. Lightweight exploration route sampling (throttled every 2.5s, >= 5 tiles moved)
    if (now - this.lastExploreSampleAt >= 2500) {
      const movedTiles = Math.hypot(s.player.tx - this.lastExploreTx, s.player.ty - this.lastExploreTy);
      if (movedTiles >= 5) {
        const dir = s.player.tx > this.lastExploreTx ? 'east' : s.player.tx < this.lastExploreTx ? 'west' : 'vertical';
        this.lastExploreTx = s.player.tx;
        this.lastExploreTy = s.player.ty;
        this.lastExploreSampleAt = now;
        this.memory.recordObservation({
          source,
          category: 'explore',
          action: `move_${dir}`,
          outcome: 'neutral',
          details: {
            tilesMoved: Math.round(movedTiles),
            dir,
            px: Math.round(s.player.x / TILE_SIZE),
          },
          context: ctx,
        });
      }
    }
  }
}
