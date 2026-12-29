import {
  CHUNK_WIDTH,
  TILE_SIZE,
  WORLD_HEIGHT,
  getSurfaceBiomeAtTileX,
} from './constants';
import {
  BgWallId,
  ChestStorage,
  ClaimZone,
  EnemyEntity,
  InventorySlot,
  PropKind,
  PublicZone,
  SurvivorEntity,
  TileId,
  WildlifeEntity,
  WorldChunk,
  WorldProp,
} from './types';

function hash2D(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise1D(x: number, seed: number): number {
  const xi = Math.floor(x);
  const xf = x - xi;
  const u = xf * xf * (3 - 2 * xf);
  return hash2D(xi, 0, seed) * (1 - u) + hash2D(xi + 1, 0, seed) * u;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const n00 = hash2D(xi, yi, seed);
  const n10 = hash2D(xi + 1, yi, seed);
  const n01 = hash2D(xi, yi + 1, seed);
  const n11 = hash2D(xi + 1, yi + 1, seed);
  const nx0 = n00 * (1 - u) + n10 * u;
  const nx1 = n01 * (1 - u) + n11 * u;
  return nx0 * (1 - v) + nx1 * v;
}

/**
 * Computes continuous deterministic surface elevation at any world tile X (-infinity .. +infinity).
 */
export function computeSurfaceY(tx: number, seed: number): number {
  const biome = getSurfaceBiomeAtTileX(tx);
  // Smooth, gently rolling, almost-level terrain across the entire world
  let h =
    28 +
    smoothNoise1D(tx * 0.018, seed + 1) * 1.8 +
    smoothNoise1D(tx * 0.045, seed + 2) * 0.7;

  if (biome === 'desert') h += 0.4;
  if (biome === 'snow') h -= 0.4;

  // Level starter clearing around spawn x = 30
  if (tx >= 20 && tx <= 40) {
    const dist = Math.abs(tx - 30);
    const flatten = Math.max(0, 1 - Math.max(0, dist - 6) / 4);
    h = h * (1 - flatten) + 28 * flatten;
  }

  return Math.max(26, Math.min(31, Math.round(h)));
}

export interface GeneratedChunkResult {
  chunk: WorldChunk;
  props: WorldProp[];
  enemies: EnemyEntity[];
  wildlife: WildlifeEntity[];
  lootChests: ChestStorage[];
  publicZones: PublicZone[];
  survivors?: SurvivorEntity[];
}

export interface ChunkIdAllocators {
  nextPropId: () => number;
  nextEnemyId: () => number;
  nextWildlifeId: () => number;
  nextSurvivorId?: () => number;
}

const DEFAULT_ALLOC: ChunkIdAllocators = {
  nextPropId: (() => {
    let i = 1;
    return () => i++;
  })(),
  nextEnemyId: (() => {
    let i = 1;
    return () => i++;
  })(),
  nextWildlifeId: (() => {
    let i = 1;
    return () => i++;
  })(),
};

/**
 * Deterministically generates a single CHUNK_WIDTH x WORLD_HEIGHT chunk at chunk index `cx`
 * with seamless terrain, caves, large lakes, towns, hospitals, airports, harbors, ores & loot chests.
 */
export const MIN_MAJOR_POI_CHUNK_SPACING = 3; // >= 120 tiles center-to-center spacing for new worlds

export function generateChunk(
  cx: number,
  seed: number,
  alloc: ChunkIdAllocators = DEFAULT_ALLOC,
  worldGenVersion = 1
): GeneratedChunkResult {
  const tiles = new Uint8Array(CHUNK_WIDTH * WORLD_HEIGHT);
  const bgWalls = new Uint8Array(CHUNK_WIDTH * WORLD_HEIGHT);
  const variants = new Uint8Array(CHUNK_WIDTH * WORLD_HEIGHT);
  const explored = new Uint8Array(CHUNK_WIDTH * WORLD_HEIGHT);
  const surfaceY = new Int16Array(CHUNK_WIDTH);

  const worldStartTx = cx * CHUNK_WIDTH;
  const idx = (lx: number, y: number) => y * CHUNK_WIDTH + lx;
  const inLocal = (tx: number, y: number) => {
    const lx = tx - worldStartTx;
    return lx >= 0 && lx < CHUNK_WIDTH && y >= 0 && y < WORLD_HEIGHT;
  };
  const setTile = (tx: number, y: number, t: TileId) => {
    const lx = tx - worldStartTx;
    if (lx >= 0 && lx < CHUNK_WIDTH && y >= 0 && y < WORLD_HEIGHT) {
      tiles[idx(lx, y)] = t;
    }
  };
  const getTileLocal = (tx: number, y: number): TileId => {
    const lx = tx - worldStartTx;
    if (lx < 0 || lx >= CHUNK_WIDTH || y < 0 || y >= WORLD_HEIGHT) return TileId.Air;
    return tiles[idx(lx, y)] as TileId;
  };
  const setBg = (tx: number, y: number, w: BgWallId) => {
    const lx = tx - worldStartTx;
    if (lx >= 0 && lx < CHUNK_WIDTH && y >= 0 && y < WORLD_HEIGHT) {
      bgWalls[idx(lx, y)] = w;
    }
  };

  for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
    const tx = worldStartTx + lx;
    surfaceY[lx] = computeSurfaceY(tx, seed);
    for (let y = 0; y < WORLD_HEIGHT; y++) {
      variants[idx(lx, y)] = Math.floor(hash2D(tx, y, seed + 77) * 4);
    }
  }

  // Base terrain strata & cave background walls
  for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
    const tx = worldStartTx + lx;
    const biome = getSurfaceBiomeAtTileX(tx);
    const sy = surfaceY[lx];
    for (let y = sy; y < WORLD_HEIGHT; y++) {
      const depth = y - sy;
      if (y === sy) {
        if (biome === 'forest') setTile(tx, y, TileId.Grass);
        else if (biome === 'desert') setTile(tx, y, TileId.Sand);
        else setTile(tx, y, TileId.Snow);
      } else if (depth < 5 + hash2D(tx, y, seed + 9) * 3) {
        if (biome === 'forest') {
          setTile(tx, y, TileId.Dirt);
          setBg(tx, y, BgWallId.Dirt);
        } else if (biome === 'desert') {
          setTile(tx, y, depth < 3 ? TileId.Sand : TileId.Sandstone);
          setBg(tx, y, BgWallId.Sandstone);
        } else {
          setTile(tx, y, depth < 3 ? TileId.Snow : TileId.Ice);
          setBg(tx, y, BgWallId.Ice);
        }
      } else if (y < 86) {
        if (biome === 'desert' && depth < 16) {
          setTile(tx, y, TileId.Sandstone);
          setBg(tx, y, BgWallId.Sandstone);
        } else if (biome === 'snow' && depth < 14) {
          setTile(tx, y, hash2D(tx, y, seed + 12) < 0.35 ? TileId.Ice : TileId.Stone);
          setBg(tx, y, BgWallId.Ice);
        } else {
          setTile(tx, y, TileId.Stone);
          setBg(tx, y, BgWallId.Stone);
        }
      } else {
        setTile(tx, y, TileId.DeepRock);
        setBg(tx, y, BgWallId.DeepRock);
      }
      if (depth >= 2 && bgWalls[idx(lx, y)] === BgWallId.None) {
        setBg(tx, y, y >= 86 ? BgWallId.DeepRock : BgWallId.Stone);
      }
    }
    setTile(tx, WORLD_HEIGHT - 1, TileId.DeepRock);
    setTile(tx, WORLD_HEIGHT - 2, TileId.DeepRock);
  }

  // Deep winding branching tunnel veins (solid rock matrix, NOT empty void)
  const minCaveStartDepth = worldGenVersion >= 2 ? 4 : 3;
  for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
    const tx = worldStartTx + lx;
    const sy = surfaceY[lx];
    for (let y = sy + minCaveStartDepth; y < WORLD_HEIGHT - 3; y++) {
      if (tx >= 24 && tx <= 36 && y < sy + 9) continue;
      const n2 = valueNoise2D(tx * 0.13, y * 0.13, seed + 202);
      const cavern = valueNoise2D(tx * 0.045, y * 0.055, seed + 303);
      const tunnel1 = Math.abs(
        valueNoise2D(tx * 0.052 + Math.sin(y * 0.085) * 0.42, y * 0.072, seed + 404) - 0.5
      );
      const tunnel2 = Math.abs(
        valueNoise2D(tx * 0.046, y * 0.056 + Math.cos(tx * 0.075) * 0.38, seed + 808) - 0.5
      );
      const branchVein = Math.abs(
        valueNoise2D(tx * 0.082 + Math.cos(y * 0.06) * 0.28, y * 0.041, seed + 919) - 0.5
      );
      if (
        (y > sy + 5 && (tunnel1 < 0.042 || tunnel2 < 0.039)) ||
        (y > sy + 16 && branchVein < 0.034) ||
        (y > sy + 18 && cavern > 0.72 && n2 > 0.52)
      ) {
        setTile(tx, y, TileId.Air);
      }
    }
  }
  if (worldGenVersion >= 2) {
    // New worlds (v2): carve organic surface cave mouths + deep multi-tier branching tunnels.
    // - Surface caves descend naturally without cliffs or free-fall pits.
    // - 3 deep interconnected tunnel levels (~68, ~120, ~176) span seamlessly across chunks,
    //   linked by walkable switchback branching tunnels down to y ~ 200 (never empty void).
    const tunnelCount = cx === 0 ? 0 : 1 + (hash2D(cx, 709, seed) > 0.45 ? 1 : 0);
    const getNaturalFloorTile = (tx: number, y: number): TileId => {
      const biome = getSurfaceBiomeAtTileX(tx);
      if (y >= 86) return TileId.DeepRock;
      if (biome === 'desert') return y < surfaceY[tx - worldStartTx] + 4 ? TileId.Sandstone : TileId.Stone;
      if (biome === 'snow') return y < surfaceY[tx - worldStartTx] + 4 ? TileId.Ice : TileId.Stone;
      return y < surfaceY[tx - worldStartTx] + 4 ? TileId.Dirt : TileId.Stone;
    };

    const carveNaturalCave = (si: number) => {
      const startLx = Math.floor(hash2D(cx, 700 + si, seed) * (CHUNK_WIDTH - 14)) + 7;
      const startTx = worldStartTx + startLx;
      if (startTx >= 20 && startTx <= 40) return;

      const drift: 1 | -1 = startLx < CHUNK_WIDTH / 2 ? 1 : -1;
      const maxHorizontalRoom = drift === 1 ? CHUNK_WIDTH - 4 - startLx : startLx - 3;
      if (maxHorizontalRoom < 10) return;

      const length = Math.min(maxHorizontalRoom, 14 + Math.floor(hash2D(cx, 720 + si, seed) * 14));
      const baseSy = surfaceY[startLx];

      // Build meandering organic floor profile with max 1-tile vertical change per tile
      const floorYs: number[] = [];
      let curY = baseSy;
      let flatStreak = 0;
      let targetDepthOffset = 8 + Math.floor(hash2D(cx, 731 + si, seed) * 10);

      for (let d = 0; d <= length; d++) {
        const tx = startTx + d * drift;
        const localX = tx - worldStartTx;
        if (localX < 1 || localX >= CHUNK_WIDTH - 1) break;
        const localSy = surfaceY[localX];

        if (d === 0) {
          curY = localSy;
        } else if (d <= 2) {
          // Gentle natural entrance slope (never a hard cliff)
          const r = hash2D(tx, si * 37 + d, seed + 511);
          if (r > 0.32 || d === 2) curY += 1;
        } else {
          const nSlope = valueNoise2D(tx * 0.19, d * 0.27, seed + 619 + si * 29);
          const nWave = valueNoise2D(tx * 0.11, curY * 0.15, seed + 733 + si * 17);
          const desiredY = Math.min(WORLD_HEIGHT - 12, baseSy + targetDepthOffset);
          // Vary target depth smoothly to avoid a constant straight ramp
          if (d % 6 === 0) {
            targetDepthOffset = Math.max(
              6,
              Math.min(22, targetDepthOffset + Math.round((hash2D(tx, d, seed + 881) - 0.35) * 6))
            );
          }

          if (curY < desiredY && nSlope > 0.42 && flatStreak >= 1) {
            curY += 1;
            flatStreak = 0;
          } else if (curY > localSy + 4 && nWave < 0.24 && flatStreak >= 2) {
            // Subtle organic upward undulation inside the cave
            curY -= 1;
            flatStreak = 0;
          } else if (curY < desiredY && nSlope > 0.68) {
            curY += 1;
            flatStreak = 0;
          } else {
            flatStreak += 1;
          }
        }

        // Clamp strictly within safe underground bounds & <= 1 tile delta from previous floor
        curY = Math.max(localSy, Math.min(WORLD_HEIGHT - 12, curY));
        if (floorYs.length > 0) {
          const prevY = floorYs[floorYs.length - 1];
          curY = Math.max(prevY - 1, Math.min(prevY + 1, curY));
        }
        floorYs.push(curY);
      }

      // Carve organic mouth, meandering body, variable ceiling, and cavern pockets
      const mouthExtra = 1 + Math.floor(hash2D(cx, 745 + si, seed) * 2); // 1..2 extra wide mouth overhang
      for (let d = 0; d < floorYs.length; d++) {
        const tx = startTx + d * drift;
        const localX = tx - worldStartTx;
        const localSy = surfaceY[localX];
        const fy = floorYs[d];

        // Guarantee solid walkable floor with organic ground material
        if (getTileLocal(tx, fy) === TileId.Air) {
          setTile(tx, fy, getNaturalFloorTile(tx, fy));
        }
        // Subtle organic roughness underneath the floor (avoid floating 1-tile slivers)
        if (fy + 1 < WORLD_HEIGHT - 2 && getTileLocal(tx, fy + 1) === TileId.Air && hash2D(tx, fy + 1, seed + 91) > 0.25) {
          setTile(tx, fy + 1, getNaturalFloorTile(tx, fy + 1));
        }

        // Variable ceiling height: tight passages (3) expanding into natural chambers (4..6)
        const hNoise = valueNoise2D(tx * 0.16, fy * 0.14, seed + 457 + si * 41);
        let headroom = 3 + Math.floor(hNoise * 3.2); // 3..6 tiles
        if (d <= mouthExtra) {
          // Irregular wide entrance opening to sky
          headroom = Math.max(headroom, 4 + Math.floor(hash2D(tx, d, seed + 223) * 2));
        } else if (d > floorYs.length - 5) {
          // Small rounded chamber pocket at the far end (still connects seamlessly to cave noise)
          headroom = Math.max(headroom, 4 + Math.floor(hNoise * 2.5));
        }

        for (let h = 1; h <= headroom; h++) {
          const hy = fy - h;
          if (hy < 0) continue;
          // At the outermost top edge of the ceiling, leave occasional rock nubs for natural shape
          // while always preserving >= 3 tiles of clear walkable headroom directly above the floor.
          if (h >= 4 && d > mouthExtra && hash2D(tx, hy, seed + 307) > 0.72) {
            continue;
          }
          const cur = getTileLocal(tx, hy);
          if (cur !== TileId.Water && cur !== TileId.Lava) {
            setTile(tx, hy, TileId.Air);
            if (hy >= localSy) {
              setBg(tx, hy, BgWallId.Stone);
            }
          }
        }

        // Keep mouth sky-clear so the exit back to daylight is always obvious
        if (d === 0 || (d === 1 && hash2D(tx, localSy, seed + 613) > 0.25)) {
          for (let hy = localSy - 4; hy < fy; hy++) {
            if (hy >= 0 && getTileLocal(tx, hy) !== TileId.Water && getTileLocal(tx, hy) !== TileId.Lava) {
              setTile(tx, hy, TileId.Air);
            }
          }
        }

        // Natural irregular wall undercut on the mouth edge (1 tile behind d=0)
        if (d === 0) {
          const backTx = tx - drift;
          const backLx = backTx - worldStartTx;
          if (backLx >= 1 && backLx < CHUNK_WIDTH - 1) {
            const backSy = surfaceY[backLx];
            if (getTileLocal(backTx, backSy) === TileId.Air) {
              setTile(backTx, backSy, getNaturalFloorTile(backTx, backSy));
            }
            for (let h = 1; h <= 2 + Math.floor(hash2D(backTx, backSy, seed + 193) * 2); h++) {
              const hy = backSy - h;
              if (hy >= 0 && getTileLocal(backTx, hy) !== TileId.Water && getTileLocal(backTx, hy) !== TileId.Lava) {
                setTile(backTx, hy, TileId.Air);
              }
            }
          }
        }
      }
    };

    for (let si = 0; si < tunnelCount; si++) {
      carveNaturalCave(si);
    }

    // Carve 3 seamless cross-chunk deep tunnel tiers + walkable branching switchback connectors
    const carveTunnelTile = (tx: number, fy: number, minH: number, maxH: number, seedBias: number) => {
      const localX = tx - worldStartTx;
      if (localX < 0 || localX >= CHUNK_WIDTH) return;
      const minSafeY = surfaceY[localX] + 6;
      if (fy <= minSafeY || fy >= WORLD_HEIGHT - 4) return;
      if (getTileLocal(tx, fy) === TileId.Air) {
        setTile(tx, fy, getNaturalFloorTile(tx, fy));
      }
      if (fy + 1 < WORLD_HEIGHT - 2 && getTileLocal(tx, fy + 1) === TileId.Air) {
        setTile(tx, fy + 1, getNaturalFloorTile(tx, fy + 1));
      }
      const hNoise = valueNoise2D(tx * 0.17, fy * 0.15, seed + seedBias);
      const headroom = Math.max(minH, Math.min(maxH, minH + Math.floor(hNoise * (maxH - minH + 0.99))));
      for (let h = 1; h <= headroom; h++) {
        const hy = fy - h;
        if (hy < minSafeY) break;
        const cur = getTileLocal(tx, hy);
        if (cur !== TileId.Water && cur !== TileId.Lava) {
          setTile(tx, hy, TileId.Air);
          setBg(tx, hy, hy >= 86 ? BgWallId.DeepRock : BgWallId.Stone);
        }
      }
    };

    const tierBases = [68, 120, 174];
    const edgeTierY = (edgeCx: number, tierIdx: number): number => {
      const base = tierBases[tierIdx];
      return Math.round(base + (hash2D(edgeCx, 1300 + tierIdx, seed) - 0.5) * 14);
    };

    const tierFloorRows: number[][] = [[], [], []];
    for (let tierIdx = 0; tierIdx < tierBases.length; tierIdx++) {
      const yL = edgeTierY(cx, tierIdx);
      const yR = edgeTierY(cx + 1, tierIdx);
      let prevY = yL;
      for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
        const tx = worldStartTx + lx;
        const t = lx / Math.max(1, CHUNK_WIDTH - 1);
        const linearY = yL + (yR - yL) * t;
        const wave = Math.sin(t * Math.PI) * (smoothNoise1D(tx * 0.09, seed + 1400 + tierIdx * 31) * 7);
        let fy = Math.round(linearY + wave);
        fy = Math.max(surfaceY[lx] + 10, Math.min(WORLD_HEIGHT - 12, fy));
        if (lx > 0) fy = Math.max(prevY - 1, Math.min(prevY + 1, fy));
        prevY = fy;
        tierFloorRows[tierIdx].push(fy);
        carveTunnelTile(tx, fy, 3, 4, 1500 + tierIdx * 41);
      }
    }

    // Branching switchback descending corridors linking Surface/Upper -> Tier 0 -> Tier 1 -> Tier 2
    const carveSwitchbackBranch = (startLx: number, startY: number, targetY: number, branchSeed: number) => {
      let lx = Math.max(3, Math.min(CHUNK_WIDTH - 4, startLx));
      let curY = startY;
      let dir: 1 | -1 = hash2D(cx, branchSeed, seed) > 0.5 ? 1 : -1;
      const maxSteps = 180;
      for (let step = 0; step < maxSteps && curY < targetY; step++) {
        const tx = worldStartTx + lx;
        carveTunnelTile(tx, curY, 3, 4, branchSeed + 77);
        // Side-branch pocket every ~22 steps
        if (step > 8 && step % 22 === 0 && hash2D(tx, curY, seed + branchSeed) > 0.42) {
          const pocketDir: 1 | -1 = dir === 1 ? -1 : 1;
          for (let p = 1; p <= 7; p++) {
            const plx = lx + pocketDir * p;
            if (plx < 2 || plx >= CHUNK_WIDTH - 2) break;
            carveTunnelTile(worldStartTx + plx, curY - (p > 4 ? 1 : 0), 3, 4, branchSeed + 199);
          }
        }
        // Step horizontally & descend smoothly (<= 1 tile drop per step)
        if ((dir === 1 && lx >= CHUNK_WIDTH - 4) || (dir === -1 && lx <= 3)) {
          // Turnaround landing ledge
          carveTunnelTile(worldStartTx + lx, curY + 1, 4, 5, branchSeed + 31);
          dir = dir === 1 ? -1 : 1;
          curY += 1;
        } else {
          lx += dir;
          const descendRate = 0.55 + hash2D(worldStartTx + lx, curY, seed + branchSeed) * 0.35;
          if (descendRate > 0.62) curY += 1;
        }
      }
    };

    // Connect Tier 0 -> Tier 1 -> Tier 2 in every chunk, plus Upper -> Tier 0 in non-spawn chunks
    if (cx !== 0) {
      const upperLx = 6 + Math.floor(hash2D(cx, 1601, seed) * (CHUNK_WIDTH - 12));
      carveSwitchbackBranch(upperLx, surfaceY[upperLx] + 12, tierFloorRows[0][upperLx], 1610);
    }
    const midStartLx = 5 + Math.floor(hash2D(cx, 1602, seed) * (CHUNK_WIDTH - 10));
    carveSwitchbackBranch(midStartLx, tierFloorRows[0][midStartLx], tierFloorRows[1][midStartLx], 1620);
    const deepStartLx = 5 + Math.floor(hash2D(cx, 1603, seed) * (CHUNK_WIDTH - 10));
    carveSwitchbackBranch(deepStartLx, tierFloorRows[1][deepStartLx], tierFloorRows[2][deepStartLx], 1630);
    // Optional deepest abyssal branch down to y ~ 196
    if (hash2D(cx, 1604, seed) > 0.35) {
      const abyssLx = 8 + Math.floor(hash2D(cx, 1605, seed) * (CHUNK_WIDTH - 16));
      carveSwitchbackBranch(abyssLx, tierFloorRows[2][abyssLx], WORLD_HEIGHT - 16, 1640);
    }

    // Surface free-fall guard: guarantee no column drops > 3 tiles straight from surfaceY into Air
    for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
      const tx = worldStartTx + lx;
      const sy = surfaceY[lx];
      let freeDrop = 0;
      for (let y = sy; y < Math.min(WORLD_HEIGHT - 3, sy + 5); y++) {
        if (getTileLocal(tx, y) === TileId.Air) {
          freeDrop++;
        } else {
          break;
        }
      }
      if (freeDrop > 3) {
        const biome = getSurfaceBiomeAtTileX(tx);
        const capTile =
          biome === 'desert' ? TileId.Sandstone : biome === 'snow' ? TileId.Ice : TileId.Dirt;
        // Fill at sy + 3 so maximum unguarded surface drop is strictly <= 3 tiles
        setTile(tx, sy + 3, capTile);
      }
    }
  } else {
    // Legacy worldGenVersion < 2: keep original sloping surface shafts untouched
    const shaftCount = cx === 0 ? 2 : 3;
    for (let si = 0; si < shaftCount; si++) {
      const startLx = cx === 0 ? (si === 0 ? 38 : 6) : Math.floor(hash2D(cx, 700 + si, seed) * (CHUNK_WIDTH - 8)) + 4;
      const drift = hash2D(cx, 720 + si, seed) > 0.5 ? 1 : -1;
      const depthLimit = Math.min(WORLD_HEIGHT - 16, surfaceY[startLx] + 28 + si * 8);
      for (let d = 0; d < depthLimit - surfaceY[startLx]; d++) {
        const y = surfaceY[startLx] + d;
        const cxShift = Math.round(d * 0.42) * drift;
        const stx = worldStartTx + startLx + cxShift;
        for (let ox = -1; ox <= 2; ox++) {
          const t = getTileLocal(stx + ox, y);
          if (t !== TileId.Water && t !== TileId.Lava) {
            setTile(stx + ox, y, TileId.Air);
          }
        }
      }
    }
  }

  // Deepest abyss magma fissures & mid-depth tunnel pools
  for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
    const tx = worldStartTx + lx;
    for (let y = WORLD_HEIGHT - 16; y < WORLD_HEIGHT - 3; y++) {
      if (getTileLocal(tx, y) === TileId.Air) setTile(tx, y, TileId.Lava);
    }
    if (hash2D(cx, 55, seed) > 0.48) {
      for (let y = 67; y < 71; y++) {
        if (getTileLocal(tx, y) === TileId.Air) setTile(tx, y, TileId.Water);
      }
    }
    if (hash2D(cx, 56, seed) > 0.52) {
      for (let y = 122; y < 126; y++) {
        if (getTileLocal(tx, y) === TileId.Air) setTile(tx, y, TileId.Water);
      }
    }
  }

  const props: WorldProp[] = [];
  const lootChests: ChestStorage[] = [];
  const enemies: EnemyEntity[] = [];
  const wildlife: WildlifeEntity[] = [];
  const publicZones: PublicZone[] = [];
  const bunkerSurvivors: SurvivorEntity[] = [];
  let localBotCounter = 0;
  const occupiedCols = new Set<number>();
  const reserveCols = (minTx: number, maxTx: number) => {
    for (let x = minTx; x <= maxTx; x++) occupiedCols.add(x);
  };

  /** Mount an exterior climbable side-profile ladder column flush on the back/non-door wall up to the roof. */
  const addBackWallLadder = (ladderTx: number, topY: number, bottomY: number) => {
    for (let y = topY; y <= bottomY; y++) {
      if (inLocal(ladderTx, y) && getTileLocal(ladderTx, y) === TileId.Air) {
        setTile(ladderTx, y, TileId.Ladder);
      }
    }
  };

  const spawnBunkerSoldier = (tx: number, ty: number, weaponSprite: string, label: string) => {
    localBotCounter++;
    const sid = alloc.nextSurvivorId ? alloc.nextSurvivorId() : 500000 + ((cx + 512) * 16 + localBotCounter);
    bunkerSurvivors.push({
      id: sid,
      name: label,
      role: 'Tunnel Guard',
      outfitColor: '#2d3b32',
      scarfColor: '#c94338',
      hairColor: '#1f2326',
      armorTier: 'iron',
      x: tx * TILE_SIZE,
      y: (ty - 2) * TILE_SIZE,
      vx: 0,
      vy: 0,
      facing: hash2D(tx, ty, seed + 613) > 0.5 ? 1 : -1,
      onGround: false,
      homeX: tx * TILE_SIZE,
      patrolTargetX: (tx + 5) * TILE_SIZE,
      waitTimer: 0.4,
      animState: 'idle',
      animTime: hash2D(tx, ty, seed + 619) * 3,
      hp: 195,
      maxHp: 195,
      greeting: 'Restricted military tunnel! Open fire!',
      weaponSprite,
      aiState: 'patrol',
      alwaysHostile: true,
      aggro: true,
      baseTx: tx,
      baseTy: ty,
      wood: 0,
      stone: 0,
      iron: 0,
      buildStage: 99,
      upgradeStage: 99,
      buildTimer: 999,
      gatherTimer: 999,
      attackCooldown: 0.5,
      hurtTimer: 0,
      hitFlash: 0,
      deadTimer: 0,
      damage: 20,
    });
  };

  const addProp = (kind: PropKind, tx: number, ty: number, hp: number, scale = 1, variant = 0) => {
    if (!inLocal(tx, ty)) return;
    props.push({
      id: alloc.nextPropId(),
      kind,
      tx,
      ty,
      variant,
      scale,
      hp,
      maxHp: hp,
      swayOffset: hash2D(tx, ty, seed + 888) * Math.PI * 2,
      hitShake: 0,
    });
  };

  const createChestAt = (tx: number, ty: number, loot: InventorySlot[], label?: string) => {
    if (!inLocal(tx, ty)) return;
    setTile(tx, ty, TileId.Chest);
    const slots: (InventorySlot | null)[] = new Array(16).fill(null);
    loot.forEach((it, i) => {
      if (i < 16) slots[i] = it;
    });
    lootChests.push({ key: `${tx},${ty}`, slots, label });
  };

  // Balanced normal chest generator: mostly scrap & iron, NEVER strong weapons, exactly 5% pistol chance
  const makeNormalChestLoot = (
    tx: number,
    ty: number,
    tier: 'low' | 'mid' | 'high' = 'mid',
    extras: InventorySlot[] = []
  ): InventorySlot[] => {
    const rScrap = hash2D(tx, ty, seed + 1301);
    const rIron = hash2D(tx, ty, seed + 1307);
    const rPistol = hash2D(tx, ty, seed + 1319);
    const rType = hash2D(tx, ty, seed + 1327);
    const scrapCount =
      tier === 'low' ? 10 + Math.floor(rScrap * 8) : tier === 'mid' ? 14 + Math.floor(rScrap * 12) : 20 + Math.floor(rScrap * 14);
    const ironCount =
      tier === 'low' ? 6 + Math.floor(rIron * 6) : tier === 'mid' ? 10 + Math.floor(rIron * 8) : 14 + Math.floor(rIron * 10);
    const items: InventorySlot[] = [
      { itemId: 'scrap', count: scrapCount },
      { itemId: tier === 'high' ? 'iron_ingot' : rIron > 0.5 ? 'iron_ingot' : 'iron_ore', count: ironCount },
      ...extras,
    ];
    // Strictly 5% chance for a starter pistol (rust_pistol or heavy_revolver)
    if (rPistol < 0.05) {
      const isRevolver = rType > 0.7;
      items.push({
        itemId: isRevolver ? 'heavy_revolver' : 'rust_pistol',
        count: 1,
        durability: isRevolver ? 250 : 220,
        magAmmo: isRevolver ? 6 : 8,
      });
      items.push({ itemId: 'bullet', count: 8 + Math.floor(rType * 7) });
    }
    return items;
  };

  const flattenSpan = (minTx: number, maxTx: number, anchorTx: number, surfaceTile: TileId, subTile: TileId) => {
    const baseY = surfaceY[Math.max(0, Math.min(CHUNK_WIDTH - 1, anchorTx - worldStartTx))];
    for (let tx = minTx; tx <= maxTx; tx++) {
      const lx = tx - worldStartTx;
      if (lx < 0 || lx >= CHUNK_WIDTH) continue;
      surfaceY[lx] = baseY;
      for (let y = baseY - 16; y < baseY; y++) {
        setTile(tx, y, TileId.Air);
        setBg(tx, y, BgWallId.None);
      }
      setTile(tx, baseY, surfaceTile);
      setBg(tx, baseY, BgWallId.None);
      for (let d = 1; d <= 6; d++) {
        const cur = getTileLocal(tx, baseY + d);
        if (cur === TileId.Air || cur === TileId.Water || d <= 2) {
          setTile(tx, baseY + d, subTile);
        }
      }
    }
    reserveCols(minTx, maxTx);
    return baseY;
  };

  const buildStandardBuilding = (
    bx: number,
    halfW: number,
    baseY: number,
    height: number,
    tier: 'wood' | 'stone' | 'brick' | 'metal',
    loot: InventorySlot[],
    label: string,
    opts?: {
      station?: TileId;
      secondFloorLoot?: InventorySlot[];
      ladderAt?: 'left' | 'right';
    }
  ) => {
    const lx = bx - halfW;
    const rx = bx + halfW;
    const foundTile =
      tier === 'metal'
        ? TileId.FoundationMetal
        : tier === 'brick'
        ? TileId.FoundationBrick
        : tier === 'stone'
        ? TileId.FoundationStone
        : TileId.FoundationWood;
    const wallTile =
      tier === 'metal'
        ? TileId.WallMetal
        : tier === 'brick'
        ? TileId.WallBrick
        : tier === 'stone'
        ? TileId.WallStone
        : TileId.WallWood;
    const ceilTile =
      tier === 'metal' || tier === 'brick' || tier === 'stone' ? TileId.CeilingStone : TileId.CeilingWood;
    const doorTile = tier === 'metal' ? TileId.DoorMetalClosed : TileId.DoorWoodClosed;
    const winTile = tier === 'wood' ? TileId.WindowWood : TileId.WindowStone;
    const bgTile =
      tier === 'metal' ? BgWallId.Metal : tier === 'brick' || tier === 'stone' ? BgWallId.StoneBrick : BgWallId.Wood;

    const roofY = baseY - height;
    for (let x = lx; x <= rx; x++) {
      setTile(x, baseY, foundTile);
      setTile(x, roofY, ceilTile);
      for (let y = roofY + 1; y < baseY; y++) {
        setBg(x, y, bgTile);
        setTile(x, y, TileId.Air);
      }
    }
    for (let y = roofY + 1; y < baseY; y++) {
      setTile(lx, y, y === baseY - 2 ? winTile : wallTile);
      setTile(rx, y, y >= baseY - 2 ? doorTile : wallTile);
    }
    for (let x = lx + 1; x <= rx - 1; x++) {
      setTile(x, roofY - 1, tier === 'wood' ? TileId.FloorWood : TileId.FloorStone);
    }
    setTile(lx + 1, roofY + 1, TileId.Torch);
    if (rx - lx >= 4) setTile(rx - 1, roofY + 1, TileId.Torch);
    createChestAt(bx, baseY - 1, loot, label);
    if (opts?.station && bx - 1 > lx) setTile(bx - 1, baseY - 1, opts.station);
    if (opts?.secondFloorLoot && height >= 6) {
      const midY = baseY - 3;
      const ladX = opts.ladderAt === 'left' ? lx + 1 : rx - 1;
      for (let x = lx + 1; x <= rx - 1; x++) {
        setTile(x, midY, x === ladX ? TileId.Platform : TileId.FloorWood);
      }
      setTile(ladX, baseY - 1, TileId.Ladder);
      setTile(ladX, baseY - 2, TileId.Ladder);
      setTile(ladX, midY, TileId.Platform);
      createChestAt(bx, midY - 1, opts.secondFloorLoot, label);
    }
    // Exterior back-wall ladder so non-door side climbs smoothly onto the roof
    addBackWallLadder(lx - 1, roofY - 1, baseY - 1);
  };

  // Helper: Large Lake (20..28 tiles wide, deep sandy basin)
  const buildLargeLake = (startTx: number, width: number, maxDepth: number, bankTile: TileId, bedTile: TileId) => {
    const endTx = startTx + width - 1;
    const midTx = Math.floor((startTx + endTx) / 2);
    const waterLevelY = surfaceY[Math.max(0, Math.min(CHUNK_WIDTH - 1, midTx - worldStartTx))];
    reserveCols(startTx - 1, endTx + 1);
    for (let x = startTx; x <= endTx; x++) {
      const lx = x - worldStartTx;
      if (lx < 0 || lx >= CHUNK_WIDTH) continue;
      surfaceY[lx] = waterLevelY;
      const norm = Math.abs(x - midTx) / Math.max(1, width * 0.5);
      const depth = Math.max(2, Math.round(maxDepth * (1 - norm * norm * 0.85)));
      for (let y = waterLevelY - 6; y < waterLevelY; y++) {
        setTile(x, y, TileId.Air);
        setBg(x, y, BgWallId.None);
      }
      for (let d = 0; d < depth; d++) {
        setTile(x, waterLevelY + d, TileId.Water);
        setBg(x, waterLevelY + d, BgWallId.None);
      }
      setTile(x, waterLevelY + depth, bedTile);
      setTile(x, waterLevelY + depth + 1, bedTile);
    }
    // Shore bank + wooden fishing pier on left bank + supply barrel
    if (inLocal(startTx - 1, waterLevelY)) {
      setTile(startTx - 1, waterLevelY, bankTile);
      addProp('loot_barrel', startTx - 1, waterLevelY, 28, 1, 0);
    }
    for (let px = startTx; px <= startTx + 4; px++) {
      setTile(px, waterLevelY - 1, TileId.Platform);
    }
    setTile(startTx + 4, waterLevelY, TileId.FoundationWood);
    setTile(startTx + 4, waterLevelY + 1, TileId.FoundationWood);
    publicZones.push({
      minTx: startTx - 2,
      maxTx: endTx + 1,
      minTy: waterLevelY - 6,
      maxTy: waterLevelY + maxDepth + 3,
      label: 'Public Lake',
    });
  };

  // Helper: Grand City Hospital Landmark (4-story wide medical complex + back-wall exterior ladders + medical & heavy armory chests)
  const buildHospital = (centerTx: number) => {
    const biome = getSurfaceBiomeAtTileX(centerTx);
    const groundTile =
      biome === 'desert' ? TileId.Sand : biome === 'snow' ? TileId.Snow : TileId.Grass;
    const subTile = biome === 'desert' ? TileId.Sandstone : TileId.Dirt;
    const baseY = flattenSpan(centerTx - 17, centerTx + 17, centerTx, groundTile, subTile);
    const lx = centerTx - 14;
    const rx = centerTx + 14;
    const roofY = baseY - 13;
    for (let x = lx; x <= rx; x++) {
      setTile(x, baseY, TileId.FoundationStone);
      setTile(x, roofY, TileId.CeilingStone);
      setTile(x, roofY - 1, TileId.FloorStone);
      for (let y = roofY + 1; y < baseY; y++) {
        setBg(x, y, BgWallId.StoneBrick);
        setTile(x, y, TileId.Air);
      }
    }
    // Exterior walls with windows & side entrance (left wall solid back w/ exterior ladder)
    for (let y = roofY + 1; y < baseY; y++) {
      const isDoor = y >= baseY - 2;
      const isWin = y === baseY - 5 || y === baseY - 8 || y === baseY - 11;
      setTile(lx, y, isWin ? TileId.WindowStone : TileId.WallBrick);
      setTile(rx, y, isDoor ? TileId.DoorMetalClosed : isWin ? TileId.WindowStone : TileId.WallBrick);
    }
    // Exterior climbable ladder on the back (left) wall straight up to the roof
    addBackWallLadder(lx - 1, roofY - 1, baseY - 1);

    // Three upper floor slabs with internal pass-through platforms & ladder shafts
    const floor2Y = baseY - 3;
    const floor3Y = baseY - 6;
    const floor4Y = baseY - 9;
    const shaftL = centerTx - 9;
    const shaftR = centerTx + 9;
    for (let x = lx + 1; x <= rx - 1; x++) {
      setTile(x, floor2Y, x === shaftL || x === shaftR ? TileId.Platform : TileId.FloorStone);
      setTile(x, floor3Y, x === shaftL || x === shaftR ? TileId.Platform : TileId.FloorStone);
      setTile(x, floor4Y, x === shaftL ? TileId.Platform : TileId.FloorStone);
    }
    for (let y = floor4Y + 1; y < baseY; y++) {
      if (y !== floor2Y && y !== floor3Y) setTile(shaftL, y, TileId.Ladder);
    }
    for (let y = floor3Y + 1; y < baseY; y++) {
      if (y !== floor2Y) setTile(shaftR, y, TileId.Ladder);
    }
    for (const fy of [floor2Y, floor3Y, floor4Y]) {
      setTile(lx + 2, fy - 1, TileId.Torch);
      setTile(centerTx, fy - 1, TileId.Torch);
      setTile(rx - 2, fy - 1, TileId.Torch);
    }
    setTile(centerTx - 4, baseY - 1, TileId.Workbench);
    setTile(centerTx + 4, baseY - 1, TileId.Furnace);

    addProp('hospital_sign', centerTx, roofY - 1, 140, 1.25, 0);
    addProp('loot_barrel', lx - 2, baseY, 28, 1, 0);
    addProp('loot_barrel', rx + 2, baseY, 28, 1, 1);

    createChestAt(
      centerTx + 1,
      baseY - 1,
      makeNormalChestLoot(centerTx + 1, baseY - 1, 'low', [
        { itemId: 'cloth', count: 8 },
        { itemId: 'water_flask', count: 2 },
      ]),
      'Hospital ER Supply'
    );
    createChestAt(
      centerTx - 2,
      floor2Y - 1,
      makeNormalChestLoot(centerTx - 2, floor2Y - 1, 'mid', [
        { itemId: 'medkit', count: 2 },
        { itemId: 'cloth', count: 6 },
      ]),
      'Hospital Ward Pharmacy'
    );
    createChestAt(
      centerTx + 3,
      floor3Y - 1,
      makeNormalChestLoot(centerTx + 3, floor3Y - 1, 'mid', [
        { itemId: 'gunpowder', count: 6 },
      ]),
      'Hospital Hazmat Storage'
    );
    createChestAt(
      centerTx,
      floor4Y - 1,
      makeNormalChestLoot(centerTx, floor4Y - 1, 'high', [
        { itemId: 'gold_ore', count: 4 },
        { itemId: 'medkit', count: 2 },
      ]),
      'Hospital Supply Vault'
    );
    publicZones.push({
      minTx: lx - 2,
      maxTx: rx + 2,
      minTy: roofY - 5,
      maxTy: baseY + 4,
      label: 'City Hospital',
    });
  };

  // Helper: Grand Airport Landmark (Long Paved Runway + Tall Control Tower + Huge Hangar + Back-Wall Ladders)
  const buildAirport = (centerTx: number) => {
    const biome = getSurfaceBiomeAtTileX(centerTx);
    const groundTile =
      biome === 'desert' ? TileId.Sand : biome === 'snow' ? TileId.Snow : TileId.Grass;
    const baseY = flattenSpan(centerTx - 19, centerTx + 19, centerTx, TileId.FoundationStone, TileId.Stone);
    setTile(centerTx - 19, baseY, groundTile);
    setTile(centerTx + 19, baseY, groundTile);
    setTile(centerTx - 16, baseY - 1, TileId.Torch);
    setTile(centerTx + 17, baseY - 1, TileId.Torch);

    // Tall Control Tower (left side)
    const tl = centerTx - 15;
    const tr = centerTx - 8;
    const towerTop = baseY - 14;
    for (let x = tl; x <= tr; x++) {
      setTile(x, baseY, TileId.FoundationMetal);
      setTile(x, towerTop, TileId.CeilingStone);
      setTile(x, towerTop - 1, TileId.Platform);
      for (let y = towerTop + 1; y < baseY; y++) {
        setBg(x, y, BgWallId.Metal);
        setTile(x, y, TileId.Air);
      }
    }
    for (let y = towerTop + 1; y < baseY; y++) {
      setTile(tl, y, y <= towerTop + 3 ? TileId.WindowStone : TileId.WallMetal);
      setTile(tr, y, y >= baseY - 2 ? TileId.DoorMetalClosed : y <= towerTop + 3 ? TileId.WindowStone : TileId.WallMetal);
    }
    addBackWallLadder(tl - 1, towerTop - 1, baseY - 1);
    const towerFloors = [baseY - 4, baseY - 7, baseY - 10];
    for (const fy of towerFloors) {
      for (let x = tl + 1; x <= tr - 1; x++) {
        setTile(x, fy, x === tl + 1 ? TileId.Platform : TileId.FloorStone);
      }
      setTile(tr - 1, fy - 1, TileId.Torch);
    }
    for (let y = towerTop + 1; y < baseY; y++) {
      if (!towerFloors.includes(y)) setTile(tl + 1, y, TileId.Ladder);
    }
    addProp('airport_radar', Math.floor((tl + tr) / 2), towerTop - 1, 160, 1.2, 0);
    createChestAt(
      Math.floor((tl + tr) / 2) + 1,
      baseY - 11,
      makeNormalChestLoot(Math.floor((tl + tr) / 2) + 1, baseY - 11, 'mid', [
        { itemId: 'bullet', count: 12 },
      ]),
      'ATC Supply Cache'
    );

    // Massive Aircraft Hangar (right side)
    const hl = centerTx + 1;
    const hr = centerTx + 17;
    const hangarRoof = baseY - 9;
    for (let x = hl; x <= hr; x++) {
      setTile(x, baseY, TileId.FoundationMetal);
      setTile(x, hangarRoof, TileId.CeilingStone);
      setTile(x, hangarRoof - 1, TileId.FloorStone);
      for (let y = hangarRoof + 1; y < baseY; y++) {
        setBg(x, y, BgWallId.Metal);
        setTile(x, y, TileId.Air);
      }
    }
    for (let y = hangarRoof + 1; y < baseY; y++) {
      setTile(hl, y, y >= baseY - 2 ? TileId.DoorMetalClosed : TileId.WallMetal);
      setTile(hr, y, y === baseY - 4 || y === baseY - 7 ? TileId.WindowStone : TileId.WallMetal);
    }
    // Exterior back-wall ladder on right hangar wall
    addBackWallLadder(hr + 1, hangarRoof - 1, baseY - 1);
    const hCatwalkY = baseY - 4;
    for (let x = hl + 2; x <= hr - 2; x++) {
      setTile(x, hCatwalkY, x === hr - 3 ? TileId.Platform : TileId.FloorStone);
    }
    for (let y = hCatwalkY + 1; y < baseY; y++) setTile(hr - 3, y, TileId.Ladder);
    setTile(hl + 3, hangarRoof + 1, TileId.Torch);
    setTile(hr - 3, hangarRoof + 1, TileId.Torch);
    setTile(hl + 4, baseY - 1, TileId.Workbench);
    setTile(hr - 5, baseY - 1, TileId.Furnace);
    createChestAt(
      Math.floor((hl + hr) / 2),
      baseY - 1,
      makeNormalChestLoot(Math.floor((hl + hr) / 2), baseY - 1, 'high', [
        { itemId: 'bullet', count: 14 },
        { itemId: 'gunpowder', count: 6 },
      ]),
      'Hangar Supply Crate'
    );
    createChestAt(
      Math.floor((hl + hr) / 2),
      hCatwalkY - 1,
      makeNormalChestLoot(Math.floor((hl + hr) / 2), hCatwalkY - 1, 'mid', [
        { itemId: 'fuel_can', count: 20 },
        { itemId: 'fire_torch', count: 1 },
      ]),
      'Hangar Fuel Depot'
    );
    addProp('loot_barrel', centerTx - 5, baseY, 28, 1, 0);
    addProp('loot_barrel', centerTx - 2, baseY, 28, 1, 1);
    publicZones.push({
      minTx: centerTx - 19,
      maxTx: centerTx + 19,
      minTy: towerTop - 5,
      maxTy: baseY + 4,
      label: 'Airport',
    });
  };

  // Helper: Grand Harbor & Shipyard Landmark (Deep coastal bay + Pier w/ Crane + Tall 3-story Warehouse)
  const buildHarbor = (centerTx: number) => {
    const biome = getSurfaceBiomeAtTileX(centerTx);
    const groundTile =
      biome === 'desert' ? TileId.Sand : biome === 'snow' ? TileId.Snow : TileId.Grass;
    const dockBaseY = flattenSpan(centerTx - 18, centerTx + 18, centerTx + 8, groundTile, TileId.Sand);

    const bayStart = centerTx - 17;
    const bayEnd = centerTx + 1;
    for (let x = bayStart; x <= bayEnd; x++) {
      for (let d = 0; d < 8; d++) {
        setTile(x, dockBaseY + d, TileId.Water);
        setBg(x, dockBaseY + d, BgWallId.None);
      }
      setTile(x, dockBaseY + 8, TileId.Sand);
      setTile(x, dockBaseY + 9, TileId.Stone);
    }
    for (let x = centerTx - 14; x <= centerTx + 2; x++) {
      setTile(x, dockBaseY, TileId.FloorWood);
      if (x % 4 === 0) {
        for (let d = 1; d <= 7; d++) {
          setTile(x, dockBaseY + d, TileId.FoundationWood);
        }
      }
    }
    addProp('harbor_crane', centerTx - 5, dockBaseY, 150, 1.2, 0);
    setTile(centerTx - 13, dockBaseY - 1, TileId.Torch);
    addProp('loot_barrel', centerTx - 11, dockBaseY, 28, 1, 0);
    addProp('loot_barrel', centerTx - 10, dockBaseY, 28, 1, 1);
    createChestAt(
      centerTx - 12,
      dockBaseY - 1,
      makeNormalChestLoot(centerTx - 12, dockBaseY - 1, 'low', [
        { itemId: 'cloth', count: 6 },
        { itemId: 'fire_torch', count: 1 },
      ]),
      'Pier Cargo Locker'
    );

    buildStandardBuilding(
      centerTx + 10,
      6,
      dockBaseY,
      8,
      'metal',
      makeNormalChestLoot(centerTx + 10, dockBaseY - 1, 'high', [
        { itemId: 'bullet', count: 14 },
        { itemId: 'cloth', count: 8 },
      ]),
      'Harbor Customs Storage',
      {
        station: TileId.Workbench,
        secondFloorLoot: makeNormalChestLoot(centerTx + 10, dockBaseY - 4, 'mid', [
          { itemId: 'gold_ore', count: 4 },
          { itemId: 'medkit', count: 2 },
        ]),
        ladderAt: 'left',
      }
    );
    addProp('loot_barrel', centerTx + 3, dockBaseY, 28, 1, 0);
    addProp('loot_barrel', centerTx + 17, dockBaseY, 28, 1, 1);
    publicZones.push({
      minTx: centerTx - 18,
      maxTx: centerTx + 18,
      minTy: dockBaseY - 12,
      maxTy: dockBaseY + 11,
      label: 'Harbor & Shipyard',
    });
  };

  // Helper: Huge Multi-Room Underground Military Bunker Complex w/ Big Surface Blast-Gate Portal & Guarded Supply Drop Vault
  const buildMilitaryTunnel = (centerTx: number) => {
    const tl = Math.max(worldStartTx + 2, centerTx - 18);
    const tr = Math.min(worldStartTx + CHUNK_WIDTH - 3, centerTx + 18);
    const midTx = Math.floor((tl + tr) / 2);
    const gateTx = Math.max(tl + 5, Math.min(tr - 5, midTx - 6));
    const sy = surfaceY[Math.max(0, Math.min(CHUNK_WIDTH - 1, gateTx - worldStartTx))];

    // Flatten concrete bunker approach pad on the surface
    const padLeft = Math.max(tl, gateTx - 5);
    const padRight = Math.min(tr, gateTx + 5);
    const padY = flattenSpan(padLeft, padRight, gateTx, TileId.FoundationMetal, TileId.Stone);
    const tunnelY = Math.min(WORLD_HEIGHT - 20, padY + 11);
    const topY = tunnelY - 5;
    const lowerY = Math.min(WORLD_HEIGHT - 8, tunnelY + 7);
    const lowerTopY = tunnelY + 1;

    // 1. BIG Surface Concrete & Steel Blast-Gate Portal (wide arched gatehouse + twin metal blast doors + beacons)
    const gL = gateTx - 4;
    const gR = gateTx + 4;
    const gateTop = padY - 6;
    for (let x = gL; x <= gR; x++) {
      setTile(x, padY, TileId.FoundationMetal);
      setTile(x, gateTop, TileId.WallMetal);
      setTile(x, gateTop - 1, x === gL || x === gR || x === gateTx ? TileId.WallMetal : TileId.Platform);
      for (let y = gateTop + 1; y < padY; y++) {
        setBg(x, y, BgWallId.Metal);
        setTile(x, y, TileId.Air);
      }
    }
    // Reinforced gatehouse walls with huge wide blast doorways on both sides
    for (let y = gateTop + 1; y < padY; y++) {
      setTile(gL, y, y >= padY - 3 ? TileId.DoorMetalClosed : TileId.WallMetal);
      setTile(gR, y, y >= padY - 3 ? TileId.DoorMetalClosed : TileId.WallMetal);
    }
    // Warning beacon torches & exterior sandbag/barrel perimeter
    setTile(gL - 1, padY - 1, TileId.Torch);
    setTile(gR + 1, padY - 1, TileId.Torch);
    setTile(gL, gateTop - 2, TileId.Torch);
    setTile(gR, gateTop - 2, TileId.Torch);
    setTile(gateTx - 2, gateTop + 1, TileId.Torch);
    setTile(gateTx + 2, gateTop + 1, TileId.Torch);
    addBackWallLadder(gL - 1, gateTop - 1, padY - 1);
    addProp('loot_barrel', gL - 2, padY, 28, 1, 0);
    addProp('loot_barrel', gR + 2, padY, 28, 1, 1);
    reserveCols(gL - 2, gR + 2);

    // Wide 3-tile reinforced descending access shaft straight from the surface gatehouse to Upper Deck
    for (let y = padY; y <= tunnelY; y++) {
      setTile(gateTx - 2, y, TileId.WallMetal);
      setTile(gateTx + 2, y, TileId.WallMetal);
      for (let x = gateTx - 1; x <= gateTx + 1; x++) {
        setBg(x, y, BgWallId.Metal);
        setTile(x, y, x === gateTx - 1 || x === gateTx + 1 ? TileId.Ladder : TileId.Air);
      }
      if (y === padY || y === padY + 5) {
        setTile(gateTx, y, TileId.Platform);
      }
    }
    // Keep doorway passage open at upper bunker deck
    setTile(gateTx - 2, tunnelY, TileId.DoorMetalClosed);
    setTile(gateTx - 2, tunnelY - 1, TileId.DoorMetalClosed);
    setTile(gateTx + 2, tunnelY, TileId.DoorMetalClosed);
    setTile(gateTx + 2, tunnelY - 1, TileId.DoorMetalClosed);

    // 2. UPPER DECK — Airlock, Guard Barracks & Armory (3 connected rooms across tl..tr)
    for (let x = tl; x <= tr; x++) {
      setTile(x, tunnelY + 1, TileId.FoundationMetal);
      setTile(x, topY, TileId.WallMetal);
      for (let y = topY + 1; y <= tunnelY; y++) {
        setBg(x, y, BgWallId.Metal);
        setTile(x, y, TileId.Air);
      }
    }
    // Re-carve ladder opening in upper deck ceiling for the surface blast-gate shaft
    for (let x = gateTx - 1; x <= gateTx + 1; x++) {
      setTile(x, topY, x === gateTx ? TileId.Platform : TileId.Ladder);
    }
    // Upper outer walls + interior bulkhead dividers with armored doors
    const room1Wall = tl + Math.floor((tr - tl) * 0.36);
    const room2Wall = tl + Math.floor((tr - tl) * 0.68);
    for (let y = topY + 1; y <= tunnelY; y++) {
      setTile(tl, y, TileId.WallMetal);
      setTile(tr, y, TileId.WallMetal);
      setTile(room1Wall, y, y >= tunnelY - 1 ? TileId.DoorMetalClosed : TileId.WallMetal);
      setTile(room2Wall, y, y >= tunnelY - 1 ? TileId.DoorMetalClosed : TileId.WallMetal);
    }
    for (let x = tl + 2; x < tr - 1; x += 5) {
      setTile(x, topY + 1, TileId.Torch);
    }
    setTile(tl + 2, tunnelY, TileId.Workbench);
    createChestAt(
      tl + 4,
      tunnelY,
      makeNormalChestLoot(tl + 4, tunnelY, 'mid', [
        { itemId: 'medkit', count: 2 },
        { itemId: 'cloth', count: 6 },
      ]),
      'Bunker Barracks Crate'
    );
    createChestAt(
      tr - 3,
      tunnelY,
      makeNormalChestLoot(tr - 3, tunnelY, 'high', [
        { itemId: 'bullet', count: 18 },
        { itemId: 'gunpowder', count: 8 },
      ]),
      'Military Tunnel Cache'
    );

    // 3. LOWER VAULT DECK — Generator Room & Wide Fortified Supply-Drop Vault
    for (let x = tl; x <= tr; x++) {
      setTile(x, lowerY + 1, TileId.FoundationMetal);
      for (let y = lowerTopY + 1; y <= lowerY; y++) {
        setBg(x, y, BgWallId.Metal);
        setTile(x, y, TileId.Air);
      }
    }
    // Wide descending stair/ladder shaft from Upper Deck down to Lower Deck
    const lowerShaftX = Math.max(tl + 4, Math.min(tr - 4, room1Wall + 5));
    for (let y = tunnelY + 1; y <= lowerY; y++) {
      setTile(lowerShaftX, y, TileId.Ladder);
      setTile(lowerShaftX + 1, y, TileId.Ladder);
    }
    setTile(lowerShaftX, tunnelY + 1, TileId.Platform);
    setTile(lowerShaftX + 1, tunnelY + 1, TileId.Platform);

    const vaultWall = tl + Math.floor((tr - tl) * 0.56);
    for (let y = lowerTopY + 1; y <= lowerY; y++) {
      setTile(tl, y, TileId.WallMetal);
      setTile(tr, y, TileId.WallMetal);
      setTile(vaultWall, y, y >= lowerY - 1 ? TileId.DoorMetalClosed : TileId.WallMetal);
    }
    for (let x = tl + 2; x < tr - 1; x += 5) {
      setTile(x, lowerTopY + 1, TileId.Torch);
    }
    setTile(tl + 3, lowerY, TileId.Furnace);
    setTile(tl + 5, lowerY, TileId.Workbench);
    // Guarded high-tier Military Supply Drop Crate inside the fortified vault
    const dropTx = Math.floor((vaultWall + tr) / 2);
    createChestAt(dropTx, lowerY, [
      { itemId: 'sniper_rifle', count: 1, durability: 480, magAmmo: 5 },
      { itemId: 'assault_rifle', count: 1, durability: 480, magAmmo: 30 },
      { itemId: 'rocket_launcher', count: 1, durability: 400, magAmmo: 1 },
      { itemId: 'rocket_ammo', count: 12 },
      { itemId: 'c4_charge', count: 5 },
      { itemId: 'bullet', count: 96 },
      { itemId: 'iron_ingot', count: 24 },
      { itemId: 'scrap', count: 55 },
      { itemId: 'medkit', count: 8 },
    ], 'Military Supply Drop');
    setTile(dropTx - 2, lowerY, TileId.Torch);
    setTile(dropTx + 2, lowerY, TileId.Torch);

    // 4. Armed Guards patrolling surface gate, upper rooms & guarding the Supply Drop vault
    spawnBunkerSoldier(gateTx - 2, padY, 'item_scout_rifle', 'Gate Sentry');
    spawnBunkerSoldier(tl + 5, tunnelY, 'item_assault_rifle', 'Tunnel Trooper');
    spawnBunkerSoldier(room1Wall + 4, tunnelY, 'item_smg', 'Barracks Guard');
    spawnBunkerSoldier(tr - 5, tunnelY, 'item_shotgun', 'Armory Guard');
    spawnBunkerSoldier(tl + 7, lowerY, 'item_assault_rifle', 'Reactor Guard');
    spawnBunkerSoldier(Math.max(vaultWall + 2, dropTx - 3), lowerY, 'item_assault_rifle', 'Vault Heavy');
    spawnBunkerSoldier(Math.min(tr - 2, dropTx + 3), lowerY, 'item_shotgun', 'Vault Guard');

    publicZones.push({
      minTx: tl - 1,
      maxTx: tr + 1,
      minTy: Math.min(gateTop - 2, sy - 6),
      maxTy: lowerY + 2,
      label: 'Military Tunnel',
    });
  };

  // Helper: Wide Flat-Floored Military Depot & Tank Hangar (Tank spawned on flat concrete floor + armed guards)
  const buildMilitaryDepot = (centerTx: number) => {
    const biome = getSurfaceBiomeAtTileX(centerTx);
    const groundTile =
      biome === 'desert' ? TileId.Sand : biome === 'snow' ? TileId.Snow : TileId.Grass;
    const minX = worldStartTx + 1;
    const maxX = worldStartTx + CHUNK_WIDTH - 2;
    const yardL = Math.max(minX, centerTx - 18);
    const yardR = Math.min(maxX, centerTx + 18);
    const baseY = flattenSpan(yardL, yardR, centerTx, TileId.FoundationStone, TileId.Stone);
    setTile(yardL, baseY, groundTile);
    setTile(yardR, baseY, groundTile);

    // Flat reinforced concrete tank pad in the open yard
    for (let x = yardL + 1; x <= yardR - 1; x++) {
      setTile(x, baseY, TileId.FoundationMetal);
    }
    // Tall open-front armored Tank Hangar (left-center of yard) so the tank can roll freely on level ground
    const hl = Math.max(yardL + 2, centerTx - 16);
    const hr = Math.min(yardR - 12, centerTx - 1);
    const hangarTop = baseY - 9;
    if (hr - hl >= 8) {
      for (let x = hl; x <= hr; x++) {
        setTile(x, hangarTop, TileId.CeilingStone);
        setTile(x, hangarTop - 1, TileId.FloorStone);
        for (let y = hangarTop + 1; y < baseY; y++) {
          setBg(x, y, BgWallId.Metal);
          setTile(x, y, TileId.Air);
        }
      }
      // Closed left back-wall w/ ladder, wide open right bay for the Main Battle Tank!
      for (let y = hangarTop + 1; y < baseY; y++) {
        setTile(hl, y, y >= baseY - 2 ? TileId.DoorMetalClosed : y === hangarTop + 3 ? TileId.WindowStone : TileId.WallMetal);
      }
      addBackWallLadder(hl - 1, hangarTop - 1, baseY - 1);
      setTile(hl + 3, hangarTop + 1, TileId.Torch);
      setTile(hr - 2, hangarTop + 1, TileId.Torch);
      setTile(hl + 3, baseY - 1, TileId.Workbench);
      createChestAt(
        hl + 6,
        baseY - 1,
        makeNormalChestLoot(hl + 6, baseY - 1, 'high', [
          { itemId: 'bullet', count: 16 },
          { itemId: 'gunpowder', count: 8 },
          { itemId: 'medkit', count: 2 },
        ]),
        'Military Depot Crate'
      );
    }

    // Perimeter watch torches, ammo barrels & armed soldiers guarding the tank
    setTile(yardL + 1, baseY - 1, TileId.Torch);
    setTile(centerTx + 1, baseY - 1, TileId.Torch);
    setTile(yardR - 1, baseY - 1, TileId.Torch);
    addProp('loot_barrel', yardR - 3, baseY, 28, 1, 0);
    addProp('loot_barrel', yardR - 5, baseY, 28, 1, 1);

    spawnBunkerSoldier(Math.min(yardR - 2, centerTx + 5), baseY, 'item_assault_rifle', 'Depot Guard');
    spawnBunkerSoldier(Math.min(yardR - 2, centerTx + 11), baseY, 'item_shotgun', 'Tank Crewman');
    spawnBunkerSoldier(Math.max(yardL + 3, centerTx - 6), baseY, 'item_smg', 'Hangar Sentry');
    spawnBunkerSoldier(Math.min(yardR - 2, centerTx + 14), baseY, 'item_scout_rifle', 'Depot Sniper');

    publicZones.push({
      minTx: yardL,
      maxTx: yardR,
      minTy: hangarTop - 4,
      maxTy: baseY + 4,
      label: 'Military Depot',
    });
  };

  // Assign Seed-Shuffled Signature Landmarks around Spawn & Procedural Infinite Landmarks everywhere else
  if (cx === 0) {
    // Spawn clearing (26..34) + Cozy Frontier Outpost (8..18)
    reserveCols(26, 35);
    const biome = getSurfaceBiomeAtTileX(13);
    const baseY = flattenSpan(8, 18, 13, biome === 'desert' ? TileId.Sand : TileId.Grass, TileId.Dirt);
    buildStandardBuilding(
      13,
      3,
      baseY,
      4,
      'wood',
      makeNormalChestLoot(13, baseY - 1, 'low', [
        { itemId: 'cloth', count: 6 },
        { itemId: 'medkit', count: 1 },
      ]),
      'Frontier Outpost Chest',
      { station: TileId.Workbench }
    );
    setTile(17, baseY - 1, TileId.Campfire);
    addProp('loot_barrel', 9, baseY, 28, 1, 0);
    addProp('loot_barrel', 18, baseY, 28, 1, 1);
    publicZones.push({
      minTx: 7,
      maxTx: 19,
      minTy: baseY - 8,
      maxTy: baseY + 4,
      label: 'Frontier Outpost',
    });
  } else {
    const initialLm = getInitialChunkLandmark(cx, seed, worldGenVersion);
    const spacedLm = worldGenVersion >= 2 ? getSpacedLandmarkForChunk(cx, seed) : null;
    if (worldGenVersion >= 2) {
      if (spacedLm === 'lake_tunnel') {
        buildLargeLake(worldStartTx + 5, 26, 8, TileId.Sand, TileId.Sand);
        buildMilitaryTunnel(worldStartTx + 20);
      } else if (spacedLm === 'hospital') {
        buildHospital(worldStartTx + 20);
      } else if (spacedLm === 'airport') {
        buildAirport(worldStartTx + 20);
      } else if (spacedLm === 'harbor') {
        buildHarbor(worldStartTx + 20);
      } else if (spacedLm === 'depot') {
        buildMilitaryDepot(worldStartTx + 20);
      } else if (spacedLm === 'loot_town') {
        const biome = getSurfaceBiomeAtTileX(worldStartTx + 20);
        const groundTile =
          biome === 'desert' ? TileId.Sand : biome === 'snow' ? TileId.Snow : TileId.Grass;
        const subTile = biome === 'desert' ? TileId.Sandstone : biome === 'snow' ? TileId.Ice : TileId.Dirt;
        const tier: 'wood' | 'stone' | 'brick' | 'metal' =
          biome === 'snow' ? 'metal' : biome === 'desert' ? 'brick' : 'stone';
        const baseY = flattenSpan(worldStartTx + 4, worldStartTx + 36, worldStartTx + 20, groundTile, subTile);
        buildStandardBuilding(
          worldStartTx + 12,
          5,
          baseY,
          8,
          tier,
          makeNormalChestLoot(worldStartTx + 12, baseY - 1, 'mid', [
            { itemId: 'medkit', count: 2 },
            { itemId: 'bullet', count: 10 },
          ]),
          'Town Supply Room',
          {
            station: TileId.Workbench,
            secondFloorLoot: makeNormalChestLoot(worldStartTx + 12, baseY - 4, 'mid', [
              { itemId: 'gunpowder', count: 5 },
              { itemId: 'gold_ore', count: 3 },
            ]),
            ladderAt: 'right',
          }
        );
        publicZones.push({
          minTx: worldStartTx + 6,
          maxTx: worldStartTx + 34,
          minTy: baseY - 10,
          maxTy: baseY + 4,
          label: 'Loot Town',
        });
      }
      // Underground-only vault can still spawn sparsely with spacing
      if (spacedLm === null && cx !== 0 && Math.abs(cx) % 3 === 1 && hash2D(cx, 911, seed) > 0.65) {
        const vx = worldStartTx + 20;
        const vy =
          Math.abs(cx) % 2 === 0
            ? Math.min(WORLD_HEIGHT - 16, 120 + Math.floor(hash2D(cx, 912, seed) * 45))
            : Math.min(WORLD_HEIGHT - 12, surfaceY[20] + 24);
        for (let dy = -2; dy <= 1; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            setTile(vx + dx, vy + dy, dy === 1 ? TileId.FoundationBrick : TileId.Air);
            setBg(vx + dx, vy + dy, BgWallId.StoneBrick);
          }
        }
        setTile(vx - 2, vy, TileId.Torch);
        setTile(vx + 2, vy, TileId.Torch);
        createChestAt(
          vx,
          vy,
          makeNormalChestLoot(vx, vy, 'mid', [
            { itemId: 'coal', count: 6 },
            { itemId: 'medkit', count: 1 },
          ]),
          'Underground Vault Chest'
        );
        publicZones.push({
          minTx: vx - 4,
          maxTx: vx + 4,
          minTy: vy - 4,
          maxTy: vy + 3,
          label: 'Underground Vault',
        });
      }
    } else if (initialLm === 'lake_tunnel') {
      buildLargeLake(worldStartTx + 5, 26, 8, TileId.Sand, TileId.Sand);
      buildMilitaryTunnel(worldStartTx + 20);
    } else if (initialLm === 'hospital') {
      buildHospital(worldStartTx + 20);
    } else if (initialLm === 'airport') {
      buildAirport(worldStartTx + 20);
      buildMilitaryTunnel(worldStartTx + 20);
    } else if (initialLm === 'harbor') {
      buildHarbor(worldStartTx + 20);
    } else if (initialLm === 'depot') {
      buildMilitaryDepot(worldStartTx + 20);
    } else {
      // Procedural Military Tunnel in ~48% of infinite chunks (legacy v1)
      if (hash2D(cx, 777, seed) > 0.52) {
        buildMilitaryTunnel(worldStartTx + 20);
      }
      // Procedural Infinite Landmarks for every chunk cx >= 4 or cx <= -3 (legacy v1)
      const roll = hash2D(cx, 513, seed);
      const biome = getSurfaceBiomeAtTileX(worldStartTx + 20);
      const groundTile =
        biome === 'desert' ? TileId.Sand : biome === 'snow' ? TileId.Snow : TileId.Grass;
      const subTile = biome === 'desert' ? TileId.Sandstone : biome === 'snow' ? TileId.Ice : TileId.Dirt;
      const tier: 'wood' | 'stone' | 'brick' | 'metal' =
        biome === 'snow' ? 'metal' : biome === 'desert' ? 'brick' : 'stone';

      if (roll < 0.14) {
        buildHospital(worldStartTx + 20);
      } else if (roll < 0.28) {
        buildAirport(worldStartTx + 20);
      } else if (roll < 0.42) {
        buildHarbor(worldStartTx + 20);
      } else if (roll < 0.58) {
        buildMilitaryDepot(worldStartTx + 20);
      } else if (roll < 0.74) {
        // Large Biome Lake + Lakeside Camp
        buildLargeLake(worldStartTx + 5, 22, 8, biome === 'snow' ? TileId.Ice : TileId.Sand, TileId.Sand);
      const cabinY = flattenSpan(worldStartTx + 30, worldStartTx + 37, worldStartTx + 33, groundTile, subTile);
      buildStandardBuilding(
        worldStartTx + 33,
        2,
        cabinY,
        4,
        tier === 'metal' ? 'stone' : 'wood',
        makeNormalChestLoot(worldStartTx + 33, cabinY - 1, 'low', [
          { itemId: 'cooked_meat', count: 3 },
          { itemId: 'cloth', count: 4 },
        ]),
        'Lakeside Supply Cabin',
        { station: TileId.Campfire }
      );
      publicZones.push({
        minTx: worldStartTx + 29,
        maxTx: worldStartTx + 38,
        minTy: cabinY - 8,
        maxTy: cabinY + 4,
        label: 'Lakeside Outpost',
      });
    } else {
      // Larger Multi-Building Loot Town
      const baseY = flattenSpan(worldStartTx + 4, worldStartTx + 36, worldStartTx + 20, groundTile, subTile);
      buildStandardBuilding(
        worldStartTx + 12,
        5,
        baseY,
        8,
        tier,
        makeNormalChestLoot(worldStartTx + 12, baseY - 1, 'mid', [
          { itemId: 'medkit', count: 2 },
          { itemId: 'bullet', count: 10 },
        ]),
        'Town Supply Room',
        {
          station: TileId.Workbench,
          secondFloorLoot: makeNormalChestLoot(worldStartTx + 12, baseY - 4, 'mid', [
            { itemId: 'gunpowder', count: 5 },
            { itemId: 'gold_ore', count: 3 },
          ]),
          ladderAt: 'right',
        }
      );
      buildStandardBuilding(
        worldStartTx + 27,
        4,
        baseY,
        6,
        tier === 'metal' ? 'brick' : 'wood',
        makeNormalChestLoot(worldStartTx + 27, baseY - 1, 'low', [
          { itemId: 'fire_torch', count: 1 },
          { itemId: 'cloth', count: 8 },
        ]),
        'Town Trading Post',
        { station: TileId.Furnace }
      );
      setTile(worldStartTx + 19, baseY - 1, TileId.Campfire);
      addProp('loot_barrel', worldStartTx + 7, baseY, 28, 1, 0);
      addProp('loot_barrel', worldStartTx + 20, baseY, 28, 1, 1);
      addProp('loot_barrel', worldStartTx + 32, baseY, 28, 1, 0);
      publicZones.push({
        minTx: worldStartTx + 6,
        maxTx: worldStartTx + 34,
        minTy: baseY - 10,
        maxTy: baseY + 4,
        label: 'Loot Town',
      });
    }

    // Occasional deep underground vault
    if (hash2D(cx, 911, seed) > 0.52) {
      const vx = worldStartTx + 20;
      const vy = Math.min(WORLD_HEIGHT - 12, surfaceY[20] + 24);
      for (let dy = -2; dy <= 1; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          setTile(vx + dx, vy + dy, dy === 1 ? TileId.FoundationBrick : TileId.Air);
          setBg(vx + dx, vy + dy, BgWallId.StoneBrick);
        }
      }
      setTile(vx - 2, vy, TileId.Torch);
      setTile(vx + 2, vy, TileId.Torch);
      createChestAt(
        vx,
        vy,
        makeNormalChestLoot(vx, vy, 'high', [
          { itemId: 'gold_ore', count: 5 },
          { itemId: 'sulfur', count: 8 },
        ]),
        'Underground Vault Chest'
      );
      publicZones.push({
        minTx: vx - 4,
        maxTx: vx + 4,
        minTy: vy - 4,
        maxTy: vy + 3,
        label: 'Underground Vault',
      });
    }
    }
  }

  // Wilderness Surface Props (Trees, Ore Boulders, Salvage Loot Barrels, Bushes)
  for (let lx = 0; lx < CHUNK_WIDTH; lx++) {
    const tx = worldStartTx + lx;
    if (occupiedCols.has(tx)) continue;
    const sy = surfaceY[lx];
    const groundTile = getTileLocal(tx, sy);
    if (getTileLocal(tx, sy - 1) !== TileId.Air || groundTile === TileId.Water || groundTile === TileId.Air) continue;
    const biome = getSurfaceBiomeAtTileX(tx);
    const r = hash2D(tx, sy, seed + 901);

    if (biome === 'forest') {
      if (r < 0.19) addProp(Math.abs(tx) % 3 === 0 ? 'oak_tree' : 'pine_tree', tx, sy, 68, 0.88 + hash2D(tx, 1, seed) * 0.42, Math.abs(tx) % 3);
      else if (r < 0.24) addProp('berry_bush', tx, sy, 22, 0.9 + hash2D(tx, 2, seed) * 0.25, Math.abs(tx) % 2);
      else if (r < 0.28) addProp('fallen_log', tx, sy, 32, 1, Math.abs(tx) % 2);
      else if (r < 0.33) addProp('forest_rock', tx, sy, 36, 0.9 + hash2D(tx, 11, seed) * 0.25, Math.abs(tx) % 2);
      else if (r < 0.38) addProp('iron_ore_node', tx, sy, 44, 0.95 + hash2D(tx, 12, seed) * 0.2, Math.abs(tx) % 2);
      else if (r < 0.42) addProp('copper_ore_node', tx, sy, 40, 0.95 + hash2D(tx, 18, seed) * 0.2, Math.abs(tx) % 2);
      else if (r < 0.46) addProp('coal_ore_node', tx, sy, 38, 0.95 + hash2D(tx, 19, seed) * 0.2, Math.abs(tx) % 2);
      else if (r < 0.50) addProp('sulfur_ore_node', tx, sy, 42, 0.95 + hash2D(tx, 13, seed) * 0.2, Math.abs(tx) % 2);
      else if (r < 0.525) addProp('gold_ore_node', tx, sy, 50, 0.95 + hash2D(tx, 14, seed) * 0.18, Math.abs(tx) % 2);
      else if (r < 0.575) addProp('loot_barrel', tx, sy, 28, 1, Math.abs(tx) % 2);
      else if (r < 0.61) addProp('big_bush', tx, sy, 35, 1, Math.abs(tx) % 2);
      else if (r < 0.71) addProp(r < 0.68 ? 'flower_gold' : 'flower_red', tx, sy, 8, 1, Math.abs(tx) % 2);
      else if (r < 0.76) addProp('mushroom', tx, sy, 8, 1, Math.abs(tx) % 2);
      else if (r < 0.88) addProp('tall_grass', tx, sy, 6, 1, Math.abs(tx) % 3);
    } else if (biome === 'desert') {
      if (r < 0.13) addProp('cactus', tx, sy, 36, 0.84 + hash2D(tx, 4, seed) * 0.48, Math.abs(tx) % 3);
      else if (r < 0.20) addProp('desert_rock', tx, sy, 40, 0.88 + hash2D(tx, 5, seed) * 0.32, Math.abs(tx) % 2);
      else if (r < 0.27) addProp('sulfur_ore_node', tx, sy, 42, 0.96 + hash2D(tx, 15, seed) * 0.2, Math.abs(tx) % 2);
      else if (r < 0.33) addProp('copper_ore_node', tx, sy, 40, 0.95 + hash2D(tx, 20, seed) * 0.2, Math.abs(tx) % 2);
      else if (r < 0.39) addProp('iron_ore_node', tx, sy, 44, 0.95 + hash2D(tx, 16, seed) * 0.2, Math.abs(tx) % 2);
      else if (r < 0.43) addProp('coal_ore_node', tx, sy, 38, 0.95, Math.abs(tx) % 2);
      else if (r < 0.47) addProp('gold_ore_node', tx, sy, 50, 0.95 + hash2D(tx, 17, seed) * 0.2, Math.abs(tx) % 2);
      else if (r < 0.53) addProp('loot_barrel', tx, sy, 28, 1, Math.abs(tx) % 2);
      else if (r < 0.58) addProp('dead_tree', tx, sy, 44, 0.92, Math.abs(tx) % 2);
      else if (r < 0.66) addProp('dry_shrub', tx, sy, 12, 0.92 + hash2D(tx, 6, seed) * 0.22, Math.abs(tx) % 2);
    } else if (biome === 'snow') {
      if (r < 0.19) addProp('frozen_tree', tx, sy, 64, 0.88 + hash2D(tx, 7, seed) * 0.42, Math.abs(tx) % 2);
      else if (r < 0.24) addProp('forest_rock', tx, sy, 40, 0.92, Math.abs(tx) % 2);
      else if (r < 0.30) addProp('iron_ore_node', tx, sy, 44, 0.96, Math.abs(tx) % 2);
      else if (r < 0.35) addProp('coal_ore_node', tx, sy, 38, 0.95, Math.abs(tx) % 2);
      else if (r < 0.40) addProp('copper_ore_node', tx, sy, 40, 0.95, Math.abs(tx) % 2);
      else if (r < 0.45) addProp('gold_ore_node', tx, sy, 50, 0.96, Math.abs(tx) % 2);
      else if (r < 0.49) addProp('sulfur_ore_node', tx, sy, 42, 0.95, Math.abs(tx) % 2);
      else if (r < 0.54) addProp('loot_barrel', tx, sy, 28, 1, Math.abs(tx) % 2);
      else if (r < 0.60) addProp('ice_crystal', tx, sy, 46, 0.85 + hash2D(tx, 8, seed) * 0.42, Math.abs(tx) % 2);
    }
  }

  // Underground Cave Overgrowth (Upper Lush Flora + Deep Mineral/Crystal Tunnels)
  for (let y = 26; y < WORLD_HEIGHT - 6; y++) {
    for (let lx = 1; lx < CHUNK_WIDTH - 1; lx++) {
      const tx = worldStartTx + lx;
      if (getTileLocal(tx, y) !== TileId.Air) continue;
      const r = hash2D(tx, y, seed + 1234);
      const below = getTileLocal(tx, y + 1);
      const above = getTileLocal(tx, y - 1);

      if (below !== TileId.Air && below !== TileId.Water && below !== TileId.Lava) {
        if (y < 72 && (below === TileId.Dirt || below === TileId.Stone)) {
          setTile(tx, y + 1, TileId.Grass);
        }
        if (y < 78) {
          if (r < 0.24) {
            if (r < 0.025) addProp('glow_crystal', tx, y + 1, 34, 0.85 + hash2D(tx, y, seed) * 0.4, Math.abs(tx) % 3);
            else if (r < 0.045) addProp('iron_ore_node', tx, y + 1, 44, 0.95, Math.abs(tx) % 2);
            else if (r < 0.062) addProp('copper_ore_node', tx, y + 1, 40, 0.95, Math.abs(tx) % 2);
            else if (r < 0.078) addProp('coal_ore_node', tx, y + 1, 38, 0.95, Math.abs(tx) % 2);
            else if (r < 0.092) addProp('sulfur_ore_node', tx, y + 1, 42, 0.95, Math.abs(tx) % 2);
            else if (r < 0.104) addProp('gold_ore_node', tx, y + 1, 50, 0.95, Math.abs(tx) % 2);
            else if (r < 0.125) addProp('big_bush', tx, y + 1, 35, 0.95, Math.abs(tx) % 2);
            else if (r < 0.185) addProp('cave_mushroom', tx, y + 1, 10, 0.9, Math.abs(tx) % 2);
            else if (r < 0.210) addProp('flower_gold', tx, y + 1, 8, 1, Math.abs(tx) % 2);
            else addProp('tall_grass', tx, y + 1, 8, 0.9 + hash2D(tx, y, seed) * 0.3, Math.abs(tx) % 3);
          } else if (r > 0.95) {
            addProp('stalagmite', tx, y + 1, 28, 0.8 + hash2D(tx, y, seed) * 0.45, Math.abs(tx) % 2);
          }
        } else {
          // Deep stone & granite tunnels: rich ores, glowing crystals, mushrooms & stalagmites
          const richDepth = y >= 145;
          if (r < (richDepth ? 0.20 : 0.17)) {
            if (r < 0.042) addProp('glow_crystal', tx, y + 1, 34, 0.85 + hash2D(tx, y, seed) * 0.4, Math.abs(tx) % 3);
            else if (r < (richDepth ? 0.082 : 0.068)) addProp('gold_ore_node', tx, y + 1, 50, 0.96, Math.abs(tx) % 2);
            else if (r < (richDepth ? 0.115 : 0.092)) addProp('sulfur_ore_node', tx, y + 1, 42, 0.96, Math.abs(tx) % 2);
            else if (r < (richDepth ? 0.148 : 0.120)) addProp('iron_ore_node', tx, y + 1, 44, 0.95, Math.abs(tx) % 2);
            else if (r < 0.165) addProp('copper_ore_node', tx, y + 1, 40, 0.95, Math.abs(tx) % 2);
            else if (r < 0.178) addProp('coal_ore_node', tx, y + 1, 38, 0.95, Math.abs(tx) % 2);
            else addProp('cave_mushroom', tx, y + 1, 10, 0.9, Math.abs(tx) % 2);
          } else if (r > 0.93) {
            addProp('stalagmite', tx, y + 1, 28, 0.85 + hash2D(tx, y, seed) * 0.45, Math.abs(tx) % 2);
          }
        }
      }

      // Cave ceiling: hanging vines/moss in upper zone, stalactites in all depths
      if (above !== TileId.Air && above !== TileId.Water && above !== TileId.Lava && y < WORLD_HEIGHT - 8) {
        if (y < 78 && r > 0.68) {
          if (r > 0.84) {
            addProp('hanging_vines', tx, y - 1, 24, 0.88 + hash2D(tx, y, seed) * 0.35, Math.abs(tx) % 2);
          } else if (r > 0.74) {
            addProp('hanging_grass', tx, y - 1, 18, 0.85 + hash2D(tx, y, seed) * 0.35, Math.abs(tx) % 2);
          } else if (r > 0.70) {
            addProp('stalactite', tx, y - 1, 26, 0.8 + hash2D(tx, y, seed) * 0.45, Math.abs(tx) % 2);
          }
        } else if (y >= 78 && r > 0.89) {
          addProp('stalactite', tx, y - 1, 26, 0.82 + hash2D(tx, y, seed) * 0.45, Math.abs(tx) % 2);
        }
      }
    }
  }

  // Biome Enemies & Wildlife per chunk
  const spawnEnemy = (tx: number, ty: number, kind: EnemyEntity['kind'], biome: EnemyEntity['biome']) => {
    const specs: Record<EnemyEntity['kind'], { name: string; hp: number; dmg: number; spd: number; w: number; h: number }> = {
      moss_stalker: { name: 'Moss Stalker', hp: 58, dmg: 11, spd: 86, w: 30, h: 30 },
      dune_scorpion: { name: 'Dune Scorpion', hp: 72, dmg: 14, spd: 102, w: 36, h: 24 },
      frost_golem: { name: 'Frost Golem', hp: 118, dmg: 20, spd: 62, w: 36, h: 48 },
      cave_crawler: { name: 'Cave Crawler', hp: 82, dmg: 16, spd: 114, w: 34, h: 24 },
    };
    const s = specs[kind];
    enemies.push({
      id: alloc.nextEnemyId(),
      kind,
      name: s.name,
      biome,
      x: tx * TILE_SIZE,
      y: ty * TILE_SIZE - s.h,
      vx: 0,
      vy: 0,
      width: s.w,
      height: s.h,
      facing: hash2D(tx, ty, seed + 33) < 0.5 ? 1 : -1,
      onGround: false,
      hp: s.hp,
      maxHp: s.hp,
      damage: s.dmg,
      speed: s.spd,
      animState: 'idle',
      animTime: hash2D(tx, ty, seed + 44) * 4,
      attackCooldown: 0,
      hurtTimer: 0,
      patrolDir: hash2D(tx, ty, seed + 55) < 0.5 ? 1 : -1,
      patrolTimer: 2,
      alerted: false,
      deadTimer: 0,
      hitFlash: 0,
    });
  };

  for (let lx = 6; lx < CHUNK_WIDTH - 6; lx += 26) {
    const tx = worldStartTx + lx;
    if (cx === 0 && Math.abs(tx - 30) < 12) continue;
    const sy = surfaceY[lx];
    if (getTileLocal(tx, sy) === TileId.Water || getTileLocal(tx, sy) === TileId.Air) continue;
    if (hash2D(tx, sy, seed + 11) < 0.5) continue;
    const b = getSurfaceBiomeAtTileX(tx);
    const kind: EnemyEntity['kind'] =
      b === 'desert' ? 'dune_scorpion' : b === 'snow' ? 'frost_golem' : 'moss_stalker';
    spawnEnemy(tx, sy, kind, b);
  }
  for (let y = 46; y < WORLD_HEIGHT - 18; y += 22) {
    const lx = 8 + ((y * 7) % (CHUNK_WIDTH - 16));
    const tx = worldStartTx + lx;
    if (getTileLocal(tx, y) === TileId.Air && getTileLocal(tx, y + 1) !== TileId.Air && getTileLocal(tx, y + 1) !== TileId.Lava) {
      if (hash2D(tx, y, seed + 223) < 0.45) continue;
      spawnEnemy(tx, y + 1, 'cave_crawler', 'underground');
    }
  }

  for (let lx = 3; lx < CHUNK_WIDTH - 3; lx += 16) {
    const txBase = worldStartTx + lx;
    const jitter = Math.floor(hash2D(txBase, 19, seed + 511) * 5) - 2;
    const tx = Math.max(worldStartTx + 1, Math.min(worldStartTx + CHUNK_WIDTH - 2, txBase + jitter));
    const localX = tx - worldStartTx;
    const sy = surfaceY[localX];
    if (getTileLocal(tx, sy) === TileId.Water || getTileLocal(tx, sy) === TileId.Air) continue;
    if (hash2D(tx, sy, seed + 77) < 0.5) continue;
    const b = getSurfaceBiomeAtTileX(tx);
    const wr = hash2D(tx, sy, seed + 709);
    const kind: WildlifeEntity['kind'] =
      b === 'snow'
        ? wr < 0.22
          ? 'bear'
          : wr < 0.58
          ? 'wolf'
          : 'rabbit'
        : b === 'forest'
        ? wr < 0.2
          ? 'bear'
          : wr < 0.42
          ? 'wolf'
          : wr < 0.74
          ? 'deer'
          : 'rabbit'
        : b === 'desert'
        ? wr < 0.28
          ? 'wolf'
          : wr < 0.55
          ? 'deer'
          : 'rabbit'
        : wr < 0.4
        ? 'wolf'
        : 'rabbit';
    const specs: Record<WildlifeEntity['kind'], { name: string; hp: number; dmg: number; spd: number; w: number; h: number; hostile: boolean }> = {
      rabbit: { name: 'Wild Rabbit', hp: 24, dmg: 0, spd: 112, w: 30, h: 24, hostile: false },
      deer: { name: 'Forest Deer', hp: 50, dmg: 0, spd: 118, w: 44, h: 42, hostile: false },
      wolf: { name: 'Timber Wolf', hp: 62, dmg: 12, spd: 110, w: 44, h: 32, hostile: true },
      bear: { name: 'Grizzly Bear', hp: 118, dmg: 20, spd: 74, w: 56, h: 44, hostile: true },
    };
    const sp = specs[kind];
    wildlife.push({
      id: alloc.nextWildlifeId(),
      kind,
      name: sp.name,
      biome: b,
      x: tx * TILE_SIZE,
      y: sy * TILE_SIZE - sp.h,
      vx: 0,
      vy: 0,
      width: sp.w,
      height: sp.h,
      facing: wr > 0.5 ? 1 : -1,
      onGround: false,
      hp: sp.hp,
      maxHp: sp.hp,
      damage: sp.dmg,
      speed: sp.spd,
      hostile: sp.hostile,
      aiState: 'wander',
      timer: 1 + wr * 2,
      attackCooldown: 0,
      hurtTimer: 0,
      hitFlash: 0,
      animTime: wr * 6,
    });
  }

  return {
    chunk: { cx, tiles, bgWalls, variants, explored, surfaceY, modified: false },
    props,
    enemies,
    wildlife,
    lootChests,
    publicZones,
    survivors: bunkerSurvivors,
  };
}

export type InitialLandmarkKind = 'lake_tunnel' | 'hospital' | 'airport' | 'harbor' | 'depot' | 'loot_town';

/**
 * Region-spaced public building placement algorithm for worldGenVersion >= 2.
 * Guarantees at least MIN_MAJOR_POI_CHUNK_SPACING chunks (120+ tiles) between
 * major points of interest so there are zero clusters or overlaps while keeping
 * natural wilderness variation across biomes.
 */
export function getSpacedLandmarkForChunk(cx: number, seed: number): InitialLandmarkKind | null {
  if (cx === 0) return null; // Spawn chunk keeps only Frontier Outpost
  const spacing = MIN_MAJOR_POI_CHUNK_SPACING;
  // Determine which region bucket this chunk belongs to (excluding region around 0)
  const regionIdx = Math.floor(cx / spacing);
  const pool: InitialLandmarkKind[] = ['hospital', 'airport', 'harbor', 'depot', 'lake_tunnel', 'loot_town'];
  // Deterministic offset inside each region ensuring minimum distance across region borders
  const slotInRegion =
    regionIdx === 0
      ? 0 // keep cx -2..2 wilderness buffer around spawn Frontier Outpost
      : 1 + (Math.floor(hash2D(regionIdx, 313, seed) * 100) % 1);
  const chosenCx = regionIdx * spacing + slotInRegion;
  if (regionIdx === 0) return null;
  if (cx !== chosenCx) return null;
  // Pick landmark deterministically, shuffled per region band to prevent repetition
  const band = Math.floor(regionIdx / pool.length);
  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(hash2D(i + band * 13, 991, seed) * (i + 1)) % (i + 1);
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }
  const idx = ((regionIdx % pool.length) + pool.length) % pool.length;
  return shuffled[idx];
}

/**
 * Deterministic Fisher-Yates shuffle of signature landmarks across chunks [-2, -1, 1, 2, 3]
 * for legacy worldGenVersion < 2. Returns null for worldGenVersion >= 2 (which uses
 * getSpacedLandmarkForChunk instead).
 */
export function getInitialChunkLandmark(cx: number, seed: number, worldGenVersion = 1): InitialLandmarkKind | null {
  if (worldGenVersion >= 2) return null;
  const slots = [-2, -1, 1, 2, 3];
  const slotIdx = slots.indexOf(cx);
  if (slotIdx === -1) return null;
  const pool: InitialLandmarkKind[] = ['lake_tunnel', 'hospital', 'airport', 'harbor', 'depot'];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(hash2D(i + 17, 991, seed) * (i + 1)) % (i + 1);
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool[slotIdx];
}

/**
 * Lightweight deterministic lookup of public landmark bounding boxes for any chunk index `cx`,
 * used for backward-compatible protection on loaded saves without regenerating chunk entities.
 */
export function getChunkPublicZones(cx: number, seed: number, worldGenVersion = 1): PublicZone[] {
  const worldStartTx = cx * CHUNK_WIDTH;
  const centerTx = worldStartTx + 20;
  const zones: PublicZone[] = [];
  if (cx === 0) {
    const by = computeSurfaceY(13, seed);
    zones.push({ minTx: 7, maxTx: 19, minTy: by - 8, maxTy: by + 4, label: 'Frontier Outpost' });
  } else if (worldGenVersion >= 2) {
    const lm = getSpacedLandmarkForChunk(cx, seed);
    if (lm === 'lake_tunnel') {
      const waterY = computeSurfaceY(worldStartTx + 17, seed);
      zones.push({ minTx: worldStartTx + 3, maxTx: worldStartTx + 31, minTy: waterY - 6, maxTy: waterY + 11, label: 'Public Lake' });
      zones.push({ minTx: worldStartTx + 2, maxTx: worldStartTx + CHUNK_WIDTH - 3, minTy: waterY - 8, maxTy: Math.min(WORLD_HEIGHT - 6, waterY + 20), label: 'Military Tunnel' });
    } else if (lm === 'hospital') {
      const by = computeSurfaceY(centerTx, seed);
      zones.push({ minTx: centerTx - 12, maxTx: centerTx + 12, minTy: by - 14, maxTy: by + 4, label: 'City Hospital' });
    } else if (lm === 'airport') {
      const by = computeSurfaceY(centerTx, seed);
      zones.push({ minTx: centerTx - 19, maxTx: centerTx + 19, minTy: by - 19, maxTy: by + 4, label: 'Airport' });
    } else if (lm === 'harbor') {
      const by = computeSurfaceY(worldStartTx + 28, seed);
      zones.push({ minTx: worldStartTx + 4, maxTx: worldStartTx + 36, minTy: by - 10, maxTy: by + 10, label: 'Harbor & Shipyard' });
    } else if (lm === 'depot') {
      const by = computeSurfaceY(centerTx, seed);
      zones.push({ minTx: Math.max(worldStartTx + 1, centerTx - 18), maxTx: Math.min(worldStartTx + CHUNK_WIDTH - 2, centerTx + 18), minTy: by - 13, maxTy: by + 4, label: 'Military Depot' });
    } else if (lm === 'loot_town') {
      const by = computeSurfaceY(centerTx, seed);
      zones.push({ minTx: worldStartTx + 6, maxTx: worldStartTx + 34, minTy: by - 10, maxTy: by + 4, label: 'Loot Town' });
    } else if (lm === null && Math.abs(cx) % 3 === 1 && hash2D(cx, 911, seed) > 0.65) {
      const vy =
        Math.abs(cx) % 2 === 0
          ? Math.min(WORLD_HEIGHT - 16, 120 + Math.floor(hash2D(cx, 912, seed) * 45))
          : Math.min(WORLD_HEIGHT - 12, computeSurfaceY(centerTx, seed) + 24);
      zones.push({ minTx: centerTx - 4, maxTx: centerTx + 4, minTy: vy - 4, maxTy: vy + 3, label: 'Underground Vault' });
    }
  } else {
    const initialLm = getInitialChunkLandmark(cx, seed, worldGenVersion);
    if (initialLm === 'lake_tunnel') {
      const waterY = computeSurfaceY(worldStartTx + 17, seed);
      zones.push({ minTx: worldStartTx + 3, maxTx: worldStartTx + 31, minTy: waterY - 6, maxTy: waterY + 11, label: 'Public Lake' });
      zones.push({ minTx: worldStartTx + 2, maxTx: worldStartTx + CHUNK_WIDTH - 3, minTy: waterY - 8, maxTy: Math.min(WORLD_HEIGHT - 6, waterY + 20), label: 'Military Tunnel' });
    } else if (initialLm === 'hospital') {
      const by = computeSurfaceY(centerTx, seed);
      zones.push({ minTx: centerTx - 12, maxTx: centerTx + 12, minTy: by - 14, maxTy: by + 4, label: 'City Hospital' });
    } else if (initialLm === 'airport') {
      const by = computeSurfaceY(centerTx, seed);
      zones.push({ minTx: centerTx - 19, maxTx: centerTx + 19, minTy: by - 19, maxTy: by + 4, label: 'Airport' });
    } else if (initialLm === 'harbor') {
      const by = computeSurfaceY(worldStartTx + 28, seed);
      zones.push({ minTx: worldStartTx + 4, maxTx: worldStartTx + 36, minTy: by - 10, maxTy: by + 10, label: 'Harbor & Shipyard' });
    } else if (initialLm === 'depot') {
      const by = computeSurfaceY(centerTx, seed);
      zones.push({ minTx: Math.max(worldStartTx + 1, centerTx - 18), maxTx: Math.min(worldStartTx + CHUNK_WIDTH - 2, centerTx + 18), minTy: by - 13, maxTy: by + 4, label: 'Military Depot' });
    } else {
      const roll = hash2D(cx, 513, seed);
      if (roll < 0.14) {
        const by = computeSurfaceY(centerTx, seed);
        zones.push({ minTx: centerTx - 12, maxTx: centerTx + 12, minTy: by - 14, maxTy: by + 4, label: 'City Hospital' });
      } else if (roll < 0.28) {
        const by = computeSurfaceY(centerTx, seed);
        zones.push({ minTx: centerTx - 19, maxTx: centerTx + 19, minTy: by - 19, maxTy: by + 4, label: 'Airport' });
      } else if (roll < 0.42) {
        const by = computeSurfaceY(centerTx + 8, seed);
        zones.push({ minTx: centerTx - 16, maxTx: centerTx + 16, minTy: by - 10, maxTy: by + 10, label: 'Harbor & Shipyard' });
      } else if (roll < 0.58) {
        const by = computeSurfaceY(centerTx, seed);
        zones.push({ minTx: Math.max(worldStartTx + 1, centerTx - 18), maxTx: Math.min(worldStartTx + CHUNK_WIDTH - 2, centerTx + 18), minTy: by - 13, maxTy: by + 4, label: 'Military Depot' });
      } else if (roll < 0.74) {
        const lakeY = computeSurfaceY(worldStartTx + 15, seed);
        const cabinY = computeSurfaceY(worldStartTx + 33, seed);
        zones.push({ minTx: worldStartTx + 3, maxTx: worldStartTx + 27, minTy: lakeY - 6, maxTy: lakeY + 11, label: 'Public Lake' });
        zones.push({ minTx: worldStartTx + 29, maxTx: worldStartTx + 38, minTy: cabinY - 8, maxTy: cabinY + 4, label: 'Lakeside Outpost' });
      } else {
        const by = computeSurfaceY(centerTx, seed);
        zones.push({ minTx: worldStartTx + 6, maxTx: worldStartTx + 34, minTy: by - 10, maxTy: by + 4, label: 'Loot Town' });
      }
      if (hash2D(cx, 777, seed) > 0.52) {
        const sy = computeSurfaceY(centerTx, seed);
        zones.push({ minTx: worldStartTx + 2, maxTx: worldStartTx + CHUNK_WIDTH - 3, minTy: sy - 8, maxTy: Math.min(WORLD_HEIGHT - 6, sy + 20), label: 'Military Tunnel' });
      }
      if (hash2D(cx, 911, seed) > 0.52) {
        const vy = Math.min(WORLD_HEIGHT - 12, computeSurfaceY(centerTx, seed) + 24);
        zones.push({ minTx: centerTx - 4, maxTx: centerTx + 4, minTy: vy - 4, maxTy: vy + 3, label: 'Underground Vault' });
      }
    }
  }
  return zones;
}

export interface GeneratedWorld {
  seed: number;
  chunks: WorldChunk[];
  spawnedChunks: number[];
  props: WorldProp[];
  survivors: SurvivorEntity[];
  enemies: EnemyEntity[];
  wildlife: WildlifeEntity[];
  claims: ClaimZone[];
  lootChests: ChestStorage[];
  publicZones: PublicZone[];
  spawnX: number;
  spawnY: number;
}

export function generateWorld(
  seed = (((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0) % 900000) + 10000,
  alloc?: ChunkIdAllocators,
  worldGenVersion = 2
): GeneratedWorld {
  const chunks: WorldChunk[] = [];
  const spawnedChunks: number[] = [];
  const props: WorldProp[] = [];
  const enemies: EnemyEntity[] = [];
  const wildlife: WildlifeEntity[] = [];
  const lootChests: ChestStorage[] = [];
  const publicZones: PublicZone[] = [];

  const bunkerBots: SurvivorEntity[] = [];
  for (let cx = -2; cx <= 3; cx++) {
    const res = generateChunk(cx, seed, alloc, worldGenVersion);
    chunks.push(res.chunk);
    spawnedChunks.push(cx);
    props.push(...res.props);
    enemies.push(...res.enemies);
    wildlife.push(...res.wildlife);
    lootChests.push(...res.lootChests);
    publicZones.push(...res.publicZones);
    if (res.survivors && res.survivors.length > 0) bunkerBots.push(...res.survivors);
  }

  // Autonomous fake player bots removed — only authentic bunker soldier NPCs are generated
  const survivors: SurvivorEntity[] = [...bunkerBots];

  const spawnTileX = 30;
  const spawnTileY = computeSurfaceY(spawnTileX, seed);

  return {
    seed,
    chunks,
    spawnedChunks,
    props,
    survivors,
    enemies,
    wildlife,
    claims: [],
    lootChests,
    publicZones,
    spawnX: spawnTileX * TILE_SIZE,
    spawnY: (spawnTileY - 2) * TILE_SIZE,
  };
}
