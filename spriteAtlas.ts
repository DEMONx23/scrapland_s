import { BgWallId, TileId } from './types';
import { TILE_SIZE } from './constants';

// Deterministic PRNG for pixel art texture cohesion
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w = TILE_SIZE, h = TILE_SIZE): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

// Helper: draw crisp pixel-aligned rect on a 16x16 logical grid scaled 2x to 32x32
function px(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  scale = 2
): void {
  ctx.fillStyle = color;
  ctx.fillRect(Math.floor(x * scale), Math.floor(y * scale), Math.ceil(w * scale), Math.ceil(h * scale));
}

function addDitherNoise(
  ctx: CanvasRenderingContext2D,
  palette: string[],
  rand: () => number,
  density = 0.25,
  scale = 1
): void {
  const grid = Math.floor(TILE_SIZE / scale);
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      if (rand() < density) {
        const col = palette[Math.floor(rand() * palette.length)];
        px(ctx, x, y, 1, 1, col, scale);
      }
    }
  }
}

export interface PropSpriteArt {
  base: HTMLCanvasElement;
  canopy?: HTMLCanvasElement;
  w: number;
  h: number;
  anchorX: number;
  anchorY: number;
  hanging?: boolean;
}

export class SpriteAtlas {
  public tileVariants = new Map<TileId, HTMLCanvasElement[]>();
  public beveledTiles = new Map<string, HTMLCanvasElement>();
  public slopeLeft = new Map<TileId, HTMLCanvasElement>();
  public slopeRight = new Map<TileId, HTMLCanvasElement>();
  public tallDoors = new Map<TileId, HTMLCanvasElement>();
  public sideLadderLeft!: HTMLCanvasElement;
  public sideLadderRight!: HTMLCanvasElement;
  public bgWalls = new Map<BgWallId, HTMLCanvasElement>();
  public itemSprites = new Map<string, HTMLCanvasElement>();
  public iconUrls = new Map<string, string>();
  public waterFrames: HTMLCanvasElement[] = [];
  public waterDeepFrames: HTMLCanvasElement[] = [];
  public lavaFrames: HTMLCanvasElement[] = [];
  public propArt = new Map<string, PropSpriteArt>();
  public cropSprites: HTMLCanvasElement[] = [];
  public deathBagSprite!: HTMLCanvasElement;
  public wildlifeSprites = new Map<string, HTMLCanvasElement[]>();
  public grassTufts: HTMLCanvasElement[] = [];
  public caveRoots: HTMLCanvasElement[] = [];

  constructor() {
    this.buildTiles();
    this.buildTerrainOverlays();
    this.buildBgWalls();
    this.buildLiquids();
    this.buildProps();
    this.buildCropsAndEntities();
    this.buildItems();
    this.upgradeAllPixelDensity();
    this.buildIconUrls();
  }

  public getTileSprite(tile: TileId, variant = 0): HTMLCanvasElement | undefined {
    const arr = this.tileVariants.get(tile);
    if (!arr || arr.length === 0) return undefined;
    return arr[Math.abs(variant) % arr.length];
  }

  public getBeveledTileSprite(
    tile: TileId,
    variant: number,
    roundTL: boolean,
    roundTR: boolean,
    roundBL: boolean,
    roundBR: boolean
  ): HTMLCanvasElement | undefined {
    const base = this.getTileSprite(tile, variant);
    if (!base) return undefined;
    if (!roundTL && !roundTR && !roundBL && !roundBR) return base;
    const vIdx = Math.abs(variant) % (this.tileVariants.get(tile)?.length || 1);
    const key = `${tile}_${vIdx}_${roundTL ? 1 : 0}${roundTR ? 1 : 0}${roundBL ? 1 : 0}${roundBR ? 1 : 0}`;
    const cached = this.beveledTiles.get(key);
    if (cached) return cached;

    const w = base.width;
    const h = base.height;
    const s = w / 32; // scales smoothly for 64x64 high-density tiles
    const [c, ctx] = makeCanvas(w, h);
    ctx.drawImage(base, 0, 0);
    const rim = tile === TileId.Snow ? '#8eaec9' : tile === TileId.Sand ? '#9c713b' : '#151920';
    if (roundTL) {
      ctx.clearRect(0, 0, 6 * s, 2 * s);
      ctx.clearRect(0, 2 * s, 4 * s, 2 * s);
      ctx.clearRect(0, 4 * s, 2 * s, 2 * s);
      px(ctx, 2, 1, 2, 1, rim, 2 * s);
      px(ctx, 1, 2, 1, 2, rim, 2 * s);
    }
    if (roundTR) {
      ctx.clearRect(w - 6 * s, 0, 6 * s, 2 * s);
      ctx.clearRect(w - 4 * s, 2 * s, 4 * s, 2 * s);
      ctx.clearRect(w - 2 * s, 4 * s, 2 * s, 2 * s);
      px(ctx, 12, 1, 2, 1, rim, 2 * s);
      px(ctx, 14, 2, 1, 2, rim, 2 * s);
    }
    if (roundBL) {
      ctx.clearRect(0, h - 2 * s, 4 * s, 2 * s);
      ctx.clearRect(0, h - 4 * s, 2 * s, 2 * s);
      px(ctx, 1, 13, 1, 1, rim, 2 * s);
      px(ctx, 2, 14, 1, 1, rim, 2 * s);
    }
    if (roundBR) {
      ctx.clearRect(w - 4 * s, h - 2 * s, 4 * s, 2 * s);
      ctx.clearRect(w - 2 * s, h - 4 * s, 2 * s, 2 * s);
      px(ctx, 14, 13, 1, 1, rim, 2 * s);
      px(ctx, 13, 14, 1, 1, rim, 2 * s);
    }
    this.beveledTiles.set(key, c);
    return c;
  }

  public getIconUrl(key: string): string {
    return this.iconUrls.get(key) || '';
  }

  private buildTiles(): void {
    // Helper: Seamless native 64x64 organic layered loam (replaces boxy Minecraft dirt)
    const paintOrganicLoam64 = (ctx: CanvasRenderingContext2D, r: () => number, v: number, withPebbles: boolean) => {
      const S = 64;
      px(ctx, 0, 0, S, S, '#6b472f', 1);

      // Soft curved horizontal geological soil strata (seamlessly wrapped across X!)
      const bands = [
        { y: 12, h: 12, amp: 2.6, col: '#5c3b25', hi: '#7c5539' },
        { y: 28, h: 14, amp: 3.1, col: '#785136', hi: '#8d6243' },
        { y: 46, h: 13, amp: 2.4, col: '#523421', hi: '#6d482f' },
      ];
      bands.forEach((b, bi) => {
        const phase = v * 1.3 + bi * 2.1;
        for (let x = 0; x < S; x++) {
          const wy = Math.round(b.y + Math.sin((x / S) * Math.PI * 2 + phase) * b.amp);
          px(ctx, x, wy, 1, b.h, b.col, 1);
          px(ctx, x, Math.max(0, wy), 1, 2, b.hi, 1);
        }
      });

      // Rounded organic earth clumps & clay pockets (smooth elliptical shapes, zero checkerboard noise)
      const clumpCols = ['#4d311f', '#5d3c27', '#82593c', '#926748'];
      for (let i = 0; i < 16; i++) {
        const cx = Math.floor(r() * S);
        const cy = Math.floor(r() * (S - 8)) + 4;
        const rx = 3 + Math.floor(r() * 5);
        const ry = 2 + Math.floor(r() * 3);
        const col = clumpCols[Math.floor(r() * clumpCols.length)];
        for (const ox of [-S, 0, S]) {
          for (let dy = -ry; dy <= ry; dy++) {
            for (let dx = -rx; dx <= rx; dx++) {
              if ((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1) {
                const pxX = cx + ox + dx;
                const pxY = cy + dy;
                if (pxX >= 0 && pxX < S && pxY >= 0 && pxY < S) {
                  px(ctx, pxX, pxY, 1, 1, col, 1);
                }
              }
            }
          }
          // Subtle top rim highlight on clay clods
          if (cx + ox >= 0 && cx + ox < S && cy - ry >= 0) {
            px(ctx, cx + ox - Math.floor(rx * 0.5), cy - ry, Math.max(2, rx), 1, 'rgba(240,196,154,0.2)', 1);
          }
        }
      }

      // Delicate twisting rootlet fibers inside soil
      for (let i = 0; i < 3; i++) {
        let rx = 8 + Math.floor(r() * 48);
        let ry = 10 + Math.floor(r() * 38);
        for (let step = 0; step < 8; step++) {
          px(ctx, rx, ry, 2, 1, '#3d2516', 1);
          rx += r() < 0.5 ? 1 : -1;
          ry += 1;
        }
      }

      // Smooth rounded river pebbles nestled in soil
      if (withPebbles) {
        const pebbleCount = 4 + (v % 2);
        for (let i = 0; i < pebbleCount; i++) {
          const pxX = 6 + Math.floor(r() * 50);
          const pxY = 18 + Math.floor(r() * 40);
          const prx = 2 + Math.floor(r() * 3);
          const pry = 2;
          px(ctx, pxX - prx, pxY - 1, prx * 2 + 1, pry + 2, '#3d281b', 1);
          px(ctx, pxX - prx + 1, pxY - 1, prx * 2 - 1, pry + 1, '#757d85', 1);
          px(ctx, pxX - prx + 1, pxY - 1, Math.max(1, prx), 1, '#b5bdc4', 1);
        }
      }
    };

    // Grass (native 64x64 lush wavy scalloped turf overhanging organic loam subsoil)
    this.tileVariants.set(
      TileId.Grass,
      [0, 1, 2, 3].map((v) => {
        const r = mulberry32(101 + v * 37);
        const [c, ctx] = makeCanvas(64, 64);
        paintOrganicLoam64(ctx, r, v, v % 2 === 0);

        // Deep mossy earth shadow curving organically under turf lip
        for (let x = 0; x < 64; x++) {
          const wave =
            Math.sin((x / 64) * Math.PI * 2 + v * 1.4) * 2.5 +
            Math.sin((x / 64) * Math.PI * 6 + v * 0.9) * 2.2;
          const lipY = Math.round(13 + wave);
          px(ctx, x, lipY, 1, 4, 'rgba(26, 18, 12, 0.55)', 1);
          px(ctx, x, Math.max(0, lipY - 2), 1, 4, '#1d4a22', 1);
          // Rich layered emerald turf body
          px(ctx, x, 0, 1, lipY, '#2e7030', 1);
          px(ctx, x, 0, 1, Math.max(4, lipY - 4), '#43913c', 1);
          px(ctx, x, 0, 1, Math.max(2, Math.round(lipY * 0.48)), '#66b84b', 1);
          // Crisp sunlit top sheen blades
          if (r() < 0.72) px(ctx, x, 0, 1, 2, '#9ce368', 1);
          if (r() < 0.32) px(ctx, x, 0, 1, 1, '#d3f79e', 1);
        }

        // Rounded hanging grass blade scallops along bottom edge
        for (let i = 0; i < 12; i++) {
          const bx = Math.round((i * 64) / 12 + (r() - 0.5) * 3) & 63;
          const drop = 13 + Math.floor(r() * 8);
          const bw = 3 + (i % 2);
          px(ctx, bx, drop - 5, bw, 6, '#235927', 1);
          px(ctx, bx, drop - 6, bw, 4, '#3c8738', 1);
          px(ctx, bx, drop - 6, Math.max(1, bw - 1), 2, '#6ebf4e', 1);
        }

        // Tiny delicate meadow clover & cream wildflower flecks
        for (let i = 0; i < 5; i++) {
          const fx = 5 + Math.floor(r() * 54);
          const fy = 3 + Math.floor(r() * 6);
          if (r() < 0.55) {
            px(ctx, fx, fy, 2, 2, '#d8f7a6', 1);
          } else {
            px(ctx, fx, fy, 2, 2, v % 2 === 0 ? '#fff5b8' : '#ffd1dc', 1);
            px(ctx, fx, fy, 1, 1, '#ffffff', 1);
          }
        }
        return c;
      })
    );

    // Dirt (native 64x64 organic stratified loam)
    this.tileVariants.set(
      TileId.Dirt,
      [0, 1, 2, 3].map((v) => {
        const r = mulberry32(202 + v * 41);
        const [c, ctx] = makeCanvas(64, 64);
        paintOrganicLoam64(ctx, r, v, true);
        return c;
      })
    );

    // Stone (native 64x64 sculpted wavy sedimentary slate & smooth interlocking rock strata — NOT Minecraft cobble)
    this.tileVariants.set(
      TileId.Stone,
      [0, 1, 2, 3].map((v) => {
        const r = mulberry32(303 + v * 53);
        const S = 64;
        const [c, ctx] = makeCanvas(S, S);
        px(ctx, 0, 0, S, S, '#566573', 1);

        // Smooth flowing diagonal/horizontal geological slate layers wrapped seamlessly across X
        const strata = [
          { y: 0, h: 16, col: '#617282', rim: '#8fa3b5', sh: '#3a4652' },
          { y: 15, h: 16, col: '#4e5d6b', rim: '#7b8f9f', sh: '#2e3842' },
          { y: 31, h: 17, col: '#667787', rim: '#99aec0', sh: '#3d4a57' },
          { y: 47, h: 17, col: '#485663', rim: '#718494', sh: '#28313b' },
        ];
        strata.forEach((st, si) => {
          const ph = v * 1.1 + si * 1.7;
          for (let x = 0; x < S; x++) {
            const wy = Math.round(Math.sin((x / S) * Math.PI * 2 + ph) * 2.4 + Math.cos((x / S) * Math.PI * 4 - ph) * 1.1);
            const yy = Math.max(0, st.y + wy);
            px(ctx, x, yy, 1, st.h + 2, st.col, 1);
            px(ctx, x, yy, 1, 2, st.rim, 1);
            px(ctx, x, Math.min(S - 1, yy + st.h - 1), 1, 2, st.sh, 1);
          }
        });

        // Sculpted beveled rock facets & curved ledges
        for (let i = 0; i < 8; i++) {
          const fx = Math.floor(r() * 46) + 2;
          const fy = Math.floor(r() * 52) + 2;
          const fw = 12 + Math.floor(r() * 14);
          const fh = 6 + Math.floor(r() * 6);
          const tone = i % 2 === 0 ? '#5c6d7d' : '#4a5966';
          px(ctx, fx, fy, fw, fh, tone, 1);
          px(ctx, fx + 1, fy, fw - 2, 1, '#a2b5c7', 1);
          px(ctx, fx, fy + fh - 1, fw, 1, '#2b343e', 1);
          px(ctx, fx, fy, 1, fh, '#889cad', 1);
          px(ctx, fx + fw - 1, fy, 1, fh, '#303b45', 1);
        }

        // Fine diagonal mineral quartz veins & subtle stone sheen
        for (let i = 0; i < 2; i++) {
          let vx = 6 + Math.floor(r() * 38);
          let vy = 8 + Math.floor(r() * 24);
          for (let s = 0; s < 14; s++) {
            if (vx >= 0 && vx < S && vy >= 0 && vy < S) {
              px(ctx, vx, vy, 2, 1, 'rgba(218, 232, 245, 0.34)', 1);
              if (vy + 1 < S) px(ctx, vx, vy + 1, 2, 1, 'rgba(30, 38, 46, 0.35)', 1);
            }
            vx += r() < 0.72 ? 1 : 0;
            vy += r() < 0.58 ? 1 : 0;
          }
        }

        // Crisp micro-grain specks (very sparse so surface stays painterly and clean)
        for (let i = 0; i < 40; i++) {
          const mx = Math.floor(r() * S);
          const my = Math.floor(r() * S);
          px(ctx, mx, my, 2, 1, r() < 0.5 ? 'rgba(214,228,240,0.16)' : 'rgba(24,30,38,0.22)', 1);
        }
        return c;
      })
    );

    // Sand (warm wind-sculpted desert dunes)
    this.tileVariants.set(
      TileId.Sand,
      [0, 1, 2, 3].map((v) => {
        const r = mulberry32(404 + v * 29);
        const [c, ctx] = makeCanvas();
        px(ctx, 0, 0, 32, 32, '#dfb979', 1);
        addDitherNoise(ctx, ['#ecc98a', '#cfa462', '#c39450', '#f5dca8'], r, 0.36, 1);
        for (let y = 3 + (v % 3); y < 30; y += 7) {
          for (let x = 0; x < 32; x++) {
            const wy = y + Math.round(Math.sin((x + v * 5) * 0.34) * 1.4);
            px(ctx, x, wy, 1, 1, '#b88846', 1);
            px(ctx, x, Math.max(0, wy - 1), 1, 1, '#f7dfb0', 1);
          }
        }
        return c;
      })
    );

    // Sandstone (chiseled warm canyon strata)
    this.tileVariants.set(
      TileId.Sandstone,
      [0, 1, 2, 3].map((v) => {
        const r = mulberry32(505 + v * 19);
        const [c, ctx] = makeCanvas();
        px(ctx, 0, 0, 32, 32, '#b37b4b', 1);
        const strata = ['#c9925f', '#9b663b', '#d9a874', '#85522d', '#bf8552'];
        for (let y = 0; y < 32; y += 3) {
          const bandH = y % 6 === 0 ? 3 : 2;
          px(ctx, 0, y, 32, bandH, strata[(y + v) % strata.length], 1);
          px(ctx, 0, y, 32, 1, 'rgba(255, 224, 178, 0.18)', 1);
        }
        addDitherNoise(ctx, ['#dfb383', '#7f4f2b', '#a36d42'], r, 0.24, 1);
        for (let i = 0; i < 6; i++) {
          const cx = Math.floor(r() * 26) + 2;
          const cy = Math.floor(r() * 26) + 2;
          px(ctx, cx, cy, 4, 1, '#683f22', 1);
        }
        return c;
      })
    );

    // Snow (crisp sculpted frost drifts)
    this.tileVariants.set(
      TileId.Snow,
      [0, 1, 2, 3].map((v) => {
        const r = mulberry32(606 + v * 17);
        const [c, ctx] = makeCanvas();
        px(ctx, 0, 0, 32, 32, '#d5e6f4', 1);
        px(ctx, 0, 0, 32, 6, '#f4faff', 1);
        addDitherNoise(ctx, ['#eef7ff', '#bfd6eb', '#a7c3dc', '#ffffff'], r, 0.34, 1);
        for (let x = 0; x < 32; x++) {
          const wave = 5 + Math.round(Math.sin((x + v * 4) * 0.32) * 1.5);
          px(ctx, x, wave, 1, 1, '#a9c5de', 1);
          px(ctx, x, wave - 1, 1, 1, '#ffffff', 1);
        }
        return c;
      })
    );

    // Glacial Ice (faceted sapphire crystal prism)
    this.tileVariants.set(
      TileId.Ice,
      [0, 1, 2].map((v) => {
        const r = mulberry32(707 + v * 23);
        const [c, ctx] = makeCanvas();
        px(ctx, 0, 0, 32, 32, '#6ebbda', 1);
        addDitherNoise(ctx, ['#8ed5ed', '#569fbe', '#afe8fa'], r, 0.28, 1);
        for (let i = 0; i < 12; i++) {
          px(ctx, (i * 3 + v * 5) % 28, i * 2 + 2, 4, 1, '#e1f8ff', 1);
          px(ctx, (i * 4 + v * 3 + 9) % 29, i * 2 + 1, 2, 2, '#9fe2f7', 1);
        }
        px(ctx, 0, 0, 32, 2, '#cef4ff', 1);
        px(ctx, 0, 30, 32, 2, '#3d7a96', 1);
        return c;
      })
    );

    // Deep Granite Rock
    this.tileVariants.set(
      TileId.DeepRock,
      [0, 1, 2, 3].map((v) => {
        const r = mulberry32(1010 + v * 67);
        const [c, ctx] = makeCanvas();
        this.paintStoneBase(ctx, r, ['#2e353e', '#39424d', '#232830', '#48525f', '#191d23']);
        return c;
      })
    );

    // Ores inlaid cleanly at 32x32 resolution
    this.tileVariants.set(TileId.OreCoal, this.makeOreVariants('#14161a', '#282c34', '#4a5261', 1101));
    this.tileVariants.set(TileId.OreCopper, this.makeOreVariants('#8c4322', '#cc703e', '#f5ab73', 1201));
    this.tileVariants.set(TileId.OreIron, this.makeOreVariants('#737f8c', '#b3bfcc', '#edf4fc', 1301));
    this.tileVariants.set(TileId.OreGold, this.makeOreVariants('#9e6c14', '#e3b030', '#ffeb8f', 1401));
    this.tileVariants.set(TileId.OreCrystal, this.makeOreVariants('#176e8a', '#3fc5e3', '#cffcff', 1501, true));
    this.tileVariants.set(TileId.OreSulfur, this.makeOreVariants('#9c8414', '#eed12b', '#fffba6', 1601, true));

    // Platform
    this.tileVariants.set(TileId.Platform, [this.paintPlatform()]);

    // Building Foundations (4 tiers — crisp 32x32 architectural textures)
    this.tileVariants.set(TileId.FoundationWood, [this.paintFoundationWood()]);
    this.tileVariants.set(TileId.FoundationStone, [this.paintFoundationStone()]);
    this.tileVariants.set(TileId.FoundationBrick, [this.paintFoundationBrick()]);
    this.tileVariants.set(TileId.FoundationMetal, [this.paintFoundationMetal()]);

    // Building Walls (4 tiers)
    this.tileVariants.set(TileId.WallWood, [this.paintWallWood(0), this.paintWallWood(1)]);
    this.tileVariants.set(TileId.WallStone, [this.paintWallStone(0), this.paintWallStone(1)]);
    this.tileVariants.set(TileId.WallBrick, [this.paintWallBrick()]);
    this.tileVariants.set(TileId.WallMetal, [this.paintWallMetal()]);

    // Floors & Ceilings
    this.tileVariants.set(TileId.FloorWood, [this.paintFloorWood()]);
    this.tileVariants.set(TileId.FloorStone, [this.paintFloorStone()]);
    this.tileVariants.set(TileId.CeilingWood, [this.paintCeilingWood()]);
    this.tileVariants.set(TileId.CeilingStone, [this.paintCeilingStone()]);

    // Doors, Windows, Stairs, Ladders
    this.tileVariants.set(TileId.DoorWoodClosed, [this.paintDoor(false, false)]);
    this.tileVariants.set(TileId.DoorWoodOpen, [this.paintDoor(false, true)]);
    this.tileVariants.set(TileId.DoorMetalClosed, [this.paintDoor(true, false)]);
    this.tileVariants.set(TileId.DoorMetalOpen, [this.paintDoor(true, true)]);
    this.tallDoors.set(TileId.DoorWoodClosed, this.paintTallDoor(false, false));
    this.tallDoors.set(TileId.DoorWoodOpen, this.paintTallDoor(false, true));
    this.tallDoors.set(TileId.DoorMetalClosed, this.paintTallDoor(true, false));
    this.tallDoors.set(TileId.DoorMetalOpen, this.paintTallDoor(true, true));
    this.tileVariants.set(TileId.WindowWood, [this.paintWindow(false)]);
    this.tileVariants.set(TileId.WindowStone, [this.paintWindow(true)]);
    this.tileVariants.set(TileId.StairsWood, [this.paintStairs(false)]);
    this.tileVariants.set(TileId.StairsStone, [this.paintStairs(true)]);
    this.tileVariants.set(TileId.Ladder, [this.paintLadder()]);
    this.sideLadderLeft = this.paintSideLadder('left');
    this.sideLadderRight = this.paintSideLadder('right');

    // Stations & Defenses
    this.tileVariants.set(TileId.Chest, [this.paintChest()]);
    this.tileVariants.set(TileId.Workbench, [this.paintWorkbench()]);
    this.tileVariants.set(TileId.Furnace, [this.paintFurnace()]);
    this.tileVariants.set(TileId.Campfire, [this.paintCampfire(0), this.paintCampfire(1)]);
    this.tileVariants.set(TileId.Torch, [this.paintTorch(0), this.paintTorch(1)]);
    this.tileVariants.set(TileId.ClaimBeacon, [this.paintClaimBeacon()]);
    this.tileVariants.set(TileId.Spikes, [this.paintSpikes()]);
    this.tileVariants.set(TileId.Turret, [this.paintTurret()]);

    this.applySubPixelDetailPass();
  }

  private applySubPixelDetailPass(): void {
    const naturalDetail = new Set<TileId>([
      TileId.Grass,
      TileId.Dirt,
      TileId.Stone,
      TileId.Sand,
      TileId.Sandstone,
      TileId.Snow,
      TileId.Ice,
      TileId.DeepRock,
    ]);
    const woodDetail = new Set<TileId>([
      TileId.FoundationWood,
      TileId.WallWood,
      TileId.FloorWood,
      TileId.CeilingWood,
      TileId.Platform,
      TileId.StairsWood,
      TileId.Workbench,
      TileId.Chest,
    ]);
    const metalStoneDetail = new Set<TileId>([
      TileId.FoundationStone,
      TileId.FoundationBrick,
      TileId.FoundationMetal,
      TileId.WallStone,
      TileId.WallBrick,
      TileId.WallMetal,
      TileId.FloorStone,
      TileId.CeilingStone,
      TileId.StairsStone,
      TileId.Furnace,
    ]);

    for (const [tileId, list] of this.tileVariants.entries()) {
      list.forEach((canvas, idx) => {
        if (canvas.width > 32) return; // Keep native 64x64 handcrafted blocks untouched
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const r = mulberry32(9100 + tileId * 71 + idx * 19);
        if (naturalDetail.has(tileId)) {
          for (let i = 0; i < 64; i++) {
            const x = Math.floor(r() * 30) + 1;
            const y = Math.floor(r() * 30) + 1;
            const isLight = r() < 0.45;
            if (tileId === TileId.Grass && y < 10) {
              px(ctx, x, y, 1, 2, isLight ? '#b6f77b' : '#26511c', 1);
            } else if (tileId === TileId.Snow || tileId === TileId.Ice) {
              px(ctx, x, y, isLight ? 2 : 1, 1, isLight ? 'rgba(255,255,255,0.78)' : 'rgba(62,118,158,0.38)', 1);
            } else if (tileId === TileId.Sand || tileId === TileId.Sandstone) {
              px(ctx, x, y, isLight ? 2 : 1, 1, isLight ? 'rgba(255,240,202,0.42)' : 'rgba(92,54,24,0.36)', 1);
            } else {
              px(ctx, x, y, isLight ? 1 : 2, 1, isLight ? 'rgba(245,250,255,0.22)' : 'rgba(14,18,22,0.34)', 1);
            }
          }
          // Subtle mineral specks & micro-fissures for hand-crafted depth
          for (let c = 0; c < 4; c++) {
            const fx = 2 + Math.floor(r() * 24);
            const fy = 4 + Math.floor(r() * 24);
            if (tileId === TileId.Stone || tileId === TileId.DeepRock) {
              px(ctx, fx, fy, 4, 1, 'rgba(12,16,22,0.36)', 1);
              px(ctx, fx + 3, fy + 1, 3, 1, 'rgba(12,16,22,0.3)', 1);
              px(ctx, fx, fy - 1, 3, 1, 'rgba(235,244,255,0.14)', 1);
            } else if (tileId === TileId.Grass && c < 2) {
              // Tiny subsoil roots & pebbles beneath turf
              px(ctx, fx, 8 + c, 1, 4, 'rgba(42,26,14,0.48)', 1);
              px(ctx, fx + 1, 11 + c, 1, 3, 'rgba(58,36,18,0.4)', 1);
            } else if (tileId === TileId.Dirt && c < 3) {
              px(ctx, fx, fy, 3, 2, 'rgba(120,130,142,0.45)', 1);
              px(ctx, fx, fy, 2, 1, 'rgba(205,216,228,0.32)', 1);
            }
          }
          // Soft top light rim & bottom ambient shadow
          if (tileId === TileId.Grass || tileId === TileId.Snow) {
            px(ctx, 0, 0, 32, 1, 'rgba(255,255,255,0.3)', 1);
          } else {
            px(ctx, 0, 0, 32, 1, 'rgba(255,250,235,0.09)', 1);
          }
          px(ctx, 0, 31, 32, 1, 'rgba(10,14,18,0.18)', 1);
        } else if (woodDetail.has(tileId)) {
          for (let i = 0; i < 36; i++) {
            const x = Math.floor(r() * 26) + 1;
            const y = Math.floor(r() * 28) + 2;
            const len = 3 + Math.floor(r() * 7);
            px(ctx, x, y, len, 1, r() < 0.52 ? 'rgba(38,20,10,0.38)' : 'rgba(250,208,148,0.28)', 1);
          }
          // Subtle plank bevels & iron nail heads
          px(ctx, 0, 0, 32, 1, 'rgba(255,232,190,0.22)', 1);
          px(ctx, 0, 31, 32, 1, 'rgba(20,10,4,0.36)', 1);
          for (const nx of [3, 27]) {
            for (const ny of [4, 26]) {
              px(ctx, nx, ny, 2, 2, 'rgba(28,32,38,0.62)', 1);
              px(ctx, nx, ny, 1, 1, 'rgba(182,198,214,0.48)', 1);
            }
          }
        } else if (metalStoneDetail.has(tileId)) {
          for (let i = 0; i < 42; i++) {
            const x = Math.floor(r() * 28) + 2;
            const y = Math.floor(r() * 28) + 2;
            px(ctx, x, y, 1 + Math.floor(r() * 3), 1, r() < 0.48 ? 'rgba(235,246,255,0.26)' : 'rgba(14,20,26,0.34)', 1);
          }
          // Crisp brushed sheen & structural corner bolts/rivets
          px(ctx, 1, 1, 30, 1, 'rgba(245,250,255,0.24)', 1);
          px(ctx, 1, 30, 30, 1, 'rgba(10,14,18,0.36)', 1);
          if (tileId === TileId.FoundationMetal || tileId === TileId.WallMetal) {
            for (const rx of [3, 27]) {
              for (const ry of [3, 27]) {
                px(ctx, rx, ry, 2, 2, 'rgba(22,28,36,0.72)', 1);
                px(ctx, rx, ry, 1, 1, 'rgba(225,240,255,0.62)', 1);
              }
            }
            // Diagonal brushed metal reflection streak
            for (let k = 0; k < 14; k++) {
              px(ctx, 4 + k, 22 - k, 2, 1, 'rgba(220,242,255,0.12)', 1);
            }
          }
        } else if (tileId === TileId.Ladder) {
          // Iron-braced raid ladder highlights
          for (const ry of [4, 12, 20, 28]) {
            px(ctx, 5, ry, 2, 2, '#9eb0c2', 1);
            px(ctx, 25, ry, 2, 2, '#9eb0c2', 1);
          }
        }
      });
    }

    for (const [doorId, canvas] of this.tallDoors.entries()) {
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      const isMetal = doorId === TileId.DoorMetalClosed || doorId === TileId.DoorMetalOpen;
      const r = mulberry32(9500 + doorId * 13);
      for (let i = 0; i < 36; i++) {
        const x = 4 + Math.floor(r() * 24);
        const y = 4 + Math.floor(r() * 56);
        px(ctx, x, y, isMetal ? 2 : 1, isMetal ? 1 : 4, isMetal ? 'rgba(220,238,255,0.18)' : 'rgba(42,24,10,0.3)', 1);
      }
    }
  }

  private paintDirtBase(ctx: CanvasRenderingContext2D, r: () => number, pebbles: boolean): void {
    px(ctx, 0, 0, 32, 32, '#724d31', 1);
    addDitherNoise(ctx, ['#5f3f27', '#865c3b', '#523621', '#976b45'], r, 0.38, 1);
    // Curved stratified earth pockets
    for (let i = 0; i < 12; i++) {
      const ox = Math.floor(r() * 26) + 1;
      const oy = Math.floor(r() * 27) + 2;
      const w = 3 + Math.floor(r() * 5);
      px(ctx, ox, oy, w, 2, r() < 0.5 ? '#583922' : '#8c613e', 1);
      px(ctx, ox, oy, w, 1, 'rgba(255,214,170,0.12)', 1);
    }
    if (pebbles) {
      for (let i = 0; i < 6; i++) {
        const rx = Math.floor(r() * 27) + 2;
        const ry = Math.floor(r() * 26) + 3;
        px(ctx, rx, ry, 3, 2, '#697077', 1);
        px(ctx, rx, ry, 2, 1, '#9ba3ab', 1);
      }
    }
  }

  private paintStoneBase(ctx: CanvasRenderingContext2D, r: () => number, pal: string[]): void {
    px(ctx, 0, 0, 32, 32, pal[0], 1);
    // Layered interlocking rock slabs at 32x32 scale
    for (let i = 0; i < 18; i++) {
      const bx = Math.floor(r() * 24);
      const by = Math.floor(r() * 26);
      const bw = 5 + Math.floor(r() * 8);
      const bh = 3 + Math.floor(r() * 5);
      px(ctx, bx, by, bw, bh, pal[i % 2 === 0 ? 1 : 2], 1);
      px(ctx, bx, by, bw, 1, pal[3], 1);
      px(ctx, bx, by + bh - 1, bw, 1, pal[4], 1);
    }
    addDitherNoise(ctx, pal, r, 0.2, 1);
  }

  private makeOreVariants(dark: string, mid: string, light: string, seed: number, glow = false): HTMLCanvasElement[] {
    return [0, 1, 2].map((v) => {
      const r = mulberry32(seed + v * 29);
      const [c, ctx] = makeCanvas();
      this.paintStoneBase(
        ctx,
        r,
        glow ? ['#303a45', '#3b4754', '#252e37', '#4d5c6b', '#1b2128'] : ['#515c67', '#606d7a', '#434d56', '#768492', '#313940']
      );
      const clusters = [
        [5 + (v % 3) * 2, 5],
        [18, 7 + (v % 2) * 3],
        [8, 19 + (v % 2) * 2],
        [21, 20 - (v % 3) * 2],
      ];
      for (const [cx, cy] of clusters) {
        px(ctx, cx - 1, cy, 7, 5, 'rgba(12,16,20,0.45)', 1);
        px(ctx, cx, cy, 6, 4, dark, 1);
        px(ctx, cx + 1, cy - 1, 4, 4, mid, 1);
        px(ctx, cx, cy + 1, 4, 2, mid, 1);
        px(ctx, cx + 1, cy - 1, 2, 2, light, 1);
        if (glow) {
          ctx.fillStyle = 'rgba(110, 235, 255, 0.32)';
          ctx.fillRect(cx - 2, cy - 3, 10, 10);
          px(ctx, cx + 2, cy, 1, 1, '#ffffff', 1);
        }
      }
      return c;
    });
  }

  private paintPlatform(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    // Crisp 32x32 heavy timber scaffold deck with iron brackets
    px(ctx, 0, 0, 32, 8, '#26180f', 1);
    px(ctx, 0, 1, 32, 6, '#966338', 1);
    px(ctx, 0, 1, 32, 2, '#c8925d', 1);
    px(ctx, 0, 5, 32, 2, '#694222', 1);
    px(ctx, 15, 1, 1, 6, '#472c18', 1);
    // Wrought-iron brackets & bolts
    px(ctx, 3, 6, 5, 5, '#3b444d', 1);
    px(ctx, 4, 6, 3, 4, '#6a7885', 1);
    px(ctx, 24, 6, 5, 5, '#3b444d', 1);
    px(ctx, 25, 6, 3, 4, '#6a7885', 1);
    px(ctx, 5, 3, 2, 2, '#cbd5e1', 1);
    px(ctx, 25, 3, 2, 2, '#cbd5e1', 1);
    return c;
  }

  private paintFoundationWood(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    // Native 32x32 heavy timber frame + oak deck + X-brace + iron gussets
    px(ctx, 0, 0, 32, 32, '#2b1a0f', 1);
    px(ctx, 2, 2, 28, 28, '#734827', 1);
    // Horizontal plank bands
    for (let y = 2; y < 30; y += 7) {
      px(ctx, 2, y, 28, 6, y % 14 === 2 ? '#85542e' : '#784b29', 1);
      px(ctx, 2, y, 28, 1, '#a97143', 1);
      px(ctx, 2, y + 6, 28, 1, '#4a2c16', 1);
    }
    // Cross timber bracing
    for (let i = 0; i < 24; i++) {
      px(ctx, 3 + i, 3 + i, 3, 3, '#54321a', 1);
      px(ctx, 26 - i, 3 + i, 3, 3, '#613a1f', 1);
    }
    // Outer thick timber beams with bevel rim
    px(ctx, 0, 0, 32, 4, '#8d5b32', 1);
    px(ctx, 0, 0, 32, 1, '#c9935f', 1);
    px(ctx, 0, 28, 32, 4, '#59361d', 1);
    px(ctx, 0, 0, 4, 32, '#7d4f2b', 1);
    px(ctx, 28, 0, 4, 32, '#5e391f', 1);
    // Forged steel corner plates & rivets
    for (const [bx, by] of [[1, 1], [27, 1], [1, 27], [27, 27]]) {
      px(ctx, bx, by, 4, 4, '#3a444f', 1);
      px(ctx, bx + 1, by + 1, 2, 2, '#9fb0c0', 1);
    }
    return c;
  }

  private paintFoundationStone(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    // Native 32x32 fortified chiseled ashlar stone base
    px(ctx, 0, 0, 32, 32, '#2d353d', 1);
    const slabs: Array<[number, number, number, number, string]> = [
      [1, 1, 14, 13, '#72808c'],
      [17, 1, 14, 13, '#66737f'],
      [1, 16, 18, 15, '#687581'],
      [21, 16, 10, 15, '#788692'],
    ];
    for (const [x, y, w, h, col] of slabs) {
      px(ctx, x, y, w, h, col, 1);
      px(ctx, x, y, w, 2, '#9facb8', 1);
      px(ctx, x, y, 2, h, '#8b99a6', 1);
      px(ctx, x, y + h - 2, w, 2, '#47525c', 1);
    }
    // Iron tie-clamps bridging mortar
    px(ctx, 13, 6, 6, 3, '#333d47', 1);
    px(ctx, 14, 7, 4, 1, '#94a3b8', 1);
    px(ctx, 17, 22, 6, 3, '#333d47', 1);
    px(ctx, 18, 23, 4, 1, '#94a3b8', 1);
    return c;
  }

  private paintFoundationBrick(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    // Native 32x32 detailed kiln-fired clay brick masonry
    px(ctx, 0, 0, 32, 32, '#453734', 1);
    const drawBrick = (x: number, y: number, w: number, h: number, col: string, hi: string) => {
      px(ctx, x, y, w, h, col, 1);
      px(ctx, x, y, w, 1, hi, 1);
      px(ctx, x, y + h - 1, w, 1, '#662b1e', 1);
    };
    const rows = [
      { y: 1, h: 6, items: [[1, 13, '#a64d37', '#d1785e'], [16, 15, '#96422e', '#c46c52']] },
      { y: 9, h: 6, items: [[0, 7, '#994531', '#c76e54'], [9, 13, '#b55740', '#db8268'], [24, 8, '#a14a35', '#cc7359']] },
      { y: 17, h: 6, items: [[1, 14, '#9e4733', '#c97157'], [17, 14, '#ad523c', '#d67d63']] },
      { y: 25, h: 6, items: [[0, 9, '#a64d37', '#cf755b'], [11, 13, '#94412e', '#bf6950'], [26, 6, '#b0553e', '#d98066']] },
    ];
    for (const r of rows) {
      for (const [x, w, col, hi] of r.items) {
        drawBrick(x as number, r.y, w as number, r.h, col as string, hi as string);
      }
    }
    return c;
  }

  private paintFoundationMetal(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    // Native 32x32 industrial riveted steel armor foundation
    px(ctx, 0, 0, 32, 32, '#1c242e', 1);
    px(ctx, 2, 2, 28, 28, '#55677a', 1);
    px(ctx, 4, 4, 24, 24, '#697d91', 1);
    px(ctx, 2, 2, 28, 2, '#9fb5ca', 1);
    px(ctx, 2, 2, 2, 28, '#89a0b5', 1);
    // Cross structural I-beams
    px(ctx, 2, 14, 28, 4, '#3a4856', 1);
    px(ctx, 2, 14, 28, 1, '#7c92a8', 1);
    px(ctx, 14, 2, 4, 28, '#3a4856', 1);
    px(ctx, 14, 2, 1, 28, '#7c92a8', 1);
    // Tread bumps & corner rivets
    for (const [rx, ry] of [[4, 4], [26, 4], [4, 26], [26, 26], [9, 9], [21, 9], [9, 21], [21, 21]]) {
      px(ctx, rx, ry, 2, 2, '#dce8f5', 1);
      px(ctx, rx + 1, ry + 1, 1, 1, '#3c4a58', 1);
    }
    return c;
  }

  private paintWallWood(variant: number): HTMLCanvasElement {
    const r = mulberry32(2100 + variant * 17);
    const [c, ctx] = makeCanvas();
    px(ctx, 0, 0, 32, 32, '#3a2213', 1);
    // Architectural oak clapboard planks with vertical support posts & nails
    for (let y = 0; y < 32; y += 8) {
      const base = (y / 8 + variant) % 2 === 0 ? '#8c5a32' : '#9b663b';
      px(ctx, 0, y, 32, 7, base, 1);
      px(ctx, 0, y, 32, 2, '#be8755', 1);
      px(ctx, 0, y + 6, 32, 2, '#4d2f18', 1);
      const seam = (y * 3 + 11 + variant * 7) % 26 + 3;
      px(ctx, seam, y, 1, 7, '#452915', 1);
      px(ctx, seam - 2, y + 2, 1, 1, '#cbd5e1', 1);
      px(ctx, seam + 2, y + 4, 1, 1, '#cbd5e1', 1);
    }
    // Side vertical frame stud
    px(ctx, 0, 0, 2, 32, '#694121', 1);
    px(ctx, 30, 0, 2, 32, '#543318', 1);
    addDitherNoise(ctx, ['#734725', '#ad7648'], r, 0.14, 1);
    return c;
  }

  private paintWallStone(variant: number): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    // Native 32x32 hand-dressed fieldstone / ashlar masonry
    px(ctx, 0, 0, 32, 32, '#343c44', 1);
    const blocks = [
      [1, 1, 13, 8], [16, 1, 15, 8],
      [0, 11, 8, 9], [10, 11, 14, 9], [26, 11, 6, 9],
      [1, 22, 16, 9], [19, 22, 12, 9],
    ];
    blocks.forEach(([x, y, w, h], i) => {
      const shade = (i + variant) % 3;
      const col = shade === 0 ? '#76838f' : shade === 1 ? '#687581' : '#84919e';
      px(ctx, x, y, w, h, col, 1);
      px(ctx, x, y, w, 2, '#aab6c2', 1);
      px(ctx, x, y, 1, h, '#94a2ae', 1);
      px(ctx, x, y + h - 1, w, 1, '#4b5661', 1);
      px(ctx, x + w - 1, y, 1, h, '#4b5661', 1);
    });
    return c;
  }

  private paintWallBrick(): HTMLCanvasElement {
    return this.paintFoundationBrick();
  }

  private paintWallMetal(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    // Native 32x32 reinforced steel bunker wall with vertical ribs & blast panel
    px(ctx, 0, 0, 32, 32, '#1f2832', 1);
    px(ctx, 1, 1, 30, 30, '#6c7e91', 1);
    px(ctx, 3, 3, 26, 26, '#7c8fa3', 1);
    px(ctx, 1, 1, 30, 2, '#b7cbe0', 1);
    px(ctx, 1, 29, 30, 2, '#435261', 1);
    // Vertical structural ribs
    for (const rx of [6, 15, 24]) {
      px(ctx, rx, 3, 2, 26, '#566778', 1);
      px(ctx, rx, 3, 1, 26, '#9cb1c7', 1);
    }
    // Center armored crossband
    px(ctx, 3, 13, 26, 6, '#5e7082', 1);
    px(ctx, 3, 13, 26, 1, '#a9bdd1', 1);
    px(ctx, 3, 18, 26, 1, '#3d4b59', 1);
    // Precision rivets
    for (const pos of [4, 11, 20, 27]) {
      px(ctx, pos, 4, 2, 2, '#e2eef8', 1);
      px(ctx, pos, 26, 2, 2, '#445363', 1);
    }
    return c;
  }

  private paintFloorWood(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    px(ctx, 0, 0, 32, 32, '#3a2214', 1);
    px(ctx, 0, 0, 32, 11, '#986438', 1);
    px(ctx, 0, 0, 32, 3, '#d19963', 1);
    px(ctx, 0, 11, 32, 21, '#684122', 1);
    px(ctx, 0, 11, 32, 2, '#442915', 1);
    // Joist beams below deck
    for (const jx of [4, 18]) {
      px(ctx, jx, 13, 6, 19, '#55341a', 1);
      px(ctx, jx, 13, 2, 19, '#7a4d29', 1);
    }
    return c;
  }

  private paintFloorStone(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    px(ctx, 0, 0, 32, 32, '#343d46', 1);
    px(ctx, 0, 0, 32, 10, '#96a5b2', 1);
    px(ctx, 0, 0, 32, 3, '#cbd6e0', 1);
    px(ctx, 0, 10, 32, 22, '#586570', 1);
    px(ctx, 15, 0, 2, 32, '#343d46', 1);
    return c;
  }

  private paintCeilingWood(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    px(ctx, 0, 0, 32, 32, '#59391e', 1);
    px(ctx, 0, 0, 32, 6, '#966338', 1);
    px(ctx, 0, 0, 32, 2, '#c48d57', 1);
    px(ctx, 0, 24, 32, 8, '#362112', 1);
    px(ctx, 6, 6, 4, 18, '#754a27', 1);
    px(ctx, 22, 6, 4, 18, '#754a27', 1);
    return c;
  }

  private paintCeilingStone(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    px(ctx, 0, 0, 32, 32, '#55616c', 1);
    px(ctx, 0, 0, 32, 6, '#8b9aa6', 1);
    px(ctx, 0, 0, 32, 2, '#b9c6d1', 1);
    px(ctx, 0, 24, 32, 8, '#323b44', 1);
    px(ctx, 0, 22, 32, 2, '#aebbc6', 1);
    return c;
  }

  private paintDoor(metal: boolean, open: boolean): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    const frame = metal ? '#2e3945' : '#422714';
    const fill = metal ? '#6c7f92' : '#8d5b34';
    const hi = metal ? '#b4c7db' : '#c48b57';
    if (open) {
      px(ctx, 0, 0, 5, 32, frame, 1);
      px(ctx, 2, 0, 2, 32, hi, 1);
      px(ctx, 27, 0, 5, 32, frame, 1);
      px(ctx, 28, 0, 2, 32, fill, 1);
      px(ctx, 0, 0, 32, 4, frame, 1);
      return c;
    }
    px(ctx, 0, 0, 32, 32, frame, 1);
    px(ctx, 4, 2, 24, 28, fill, 1);
    px(ctx, 4, 2, 24, 2, hi, 1);
    px(ctx, 8, 6, 16, 8, metal ? '#4a5a6b' : '#694123', 1);
    px(ctx, 8, 18, 16, 8, metal ? '#4a5a6b' : '#694123', 1);
    px(ctx, 22, 14, 4, 3, '#ecc05c', 1);
    if (metal) {
      px(ctx, 10, 8, 12, 4, '#222b34', 1);
      px(ctx, 12, 9, 4, 2, '#84d0f0', 1);
    }
    return c;
  }

  private paintTallDoor(metal: boolean, open: boolean): HTMLCanvasElement {
    const [c, ctx] = makeCanvas(TILE_SIZE, TILE_SIZE * 2);
    const frame = metal ? '#2a3542' : '#3d2312';
    const fill = metal ? '#6a7d90' : '#8c5a33';
    const hi = metal ? '#b4c7db' : '#c48b57';
    const recess = metal ? '#465666' : '#633c20';
    const metalBand = metal ? '#232c36' : '#36302a';

    if (open) {
      px(ctx, 0, 0, 32, 4, frame, 1);
      px(ctx, 0, 4, 5, 60, frame, 1);
      px(ctx, 2, 4, 2, 60, hi, 1);
      px(ctx, 27, 4, 5, 60, frame, 1);
      px(ctx, 28, 4, 2, 60, fill, 1);
      px(ctx, 5, 6, 2, 56, recess, 1);
      px(ctx, 25, 6, 2, 56, recess, 1);
      px(ctx, 3, 12, 4, 4, '#94a3b8', 1);
      px(ctx, 3, 48, 4, 4, '#94a3b8', 1);
      return c;
    }

    px(ctx, 0, 0, 32, 64, frame, 1);
    px(ctx, 4, 4, 24, 58, fill, 1);
    px(ctx, 4, 4, 24, 2, hi, 1);
    px(ctx, 4, 4, 2, 58, hi, 1);

    if (!metal) {
      px(ctx, 10, 4, 1, 58, '#6e4323', 1);
      px(ctx, 16, 4, 1, 58, '#6e4323', 1);
      px(ctx, 22, 4, 1, 58, '#6e4323', 1);
    } else {
      px(ctx, 4, 30, 24, 4, metalBand, 1);
      for (const [rx, ry] of [[6, 6], [24, 6], [6, 56], [24, 56]]) {
        px(ctx, rx, ry, 2, 2, '#d8e5f2', 1);
      }
    }

    px(ctx, 8, 10, 16, 14, recess, 1);
    if (metal) {
      px(ctx, 10, 14, 12, 6, '#1c242e', 1);
      px(ctx, 12, 15, 4, 2, '#86d4f5', 1);
      px(ctx, 16, 17, 2, 2, '#5ba7cb', 1);
    } else {
      px(ctx, 10, 12, 12, 8, '#2d3b45', 1);
      px(ctx, 11, 13, 4, 3, '#83bed9', 1);
      px(ctx, 15, 12, 2, 8, frame, 1);
      px(ctx, 10, 15, 12, 2, frame, 1);
    }

    px(ctx, 8, 36, 16, 20, recess, 1);
    px(ctx, 4, 28, 24, 2, metalBand, 1);
    px(ctx, 4, 58, 24, 2, metalBand, 1);
    px(ctx, 2, 12, 5, 4, metalBand, 1);
    px(ctx, 2, 46, 5, 4, metalBand, 1);

    // Brass / chrome lever handle centered on 2-tile unified door
    px(ctx, 20, 30, 6, 4, '#9c6e22', 1);
    px(ctx, 22, 30, 4, 3, '#f4cc6a', 1);
    px(ctx, 22, 30, 2, 1, '#fff3bf', 1);
    px(ctx, 0, 60, 32, 4, metal ? '#202830' : '#2a180b', 1);
    return c;
  }

  private paintWindow(stone: boolean): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    const frame = stone ? '#6a7782' : '#784c29';
    const hi = stone ? '#aab7c2' : '#b57e4d';
    px(ctx, 0, 0, 32, 32, '#28323b', 1);
    px(ctx, 4, 4, 24, 24, 'rgba(130, 198, 232, 0.36)', 1);
    px(ctx, 6, 6, 6, 6, 'rgba(235, 248, 255, 0.45)', 1);
    px(ctx, 16, 18, 8, 4, 'rgba(235, 248, 255, 0.28)', 1);
    px(ctx, 0, 0, 32, 4, frame, 1);
    px(ctx, 0, 28, 32, 4, frame, 1);
    px(ctx, 0, 0, 4, 32, frame, 1);
    px(ctx, 28, 0, 4, 32, frame, 1);
    px(ctx, 15, 4, 2, 24, frame, 1);
    px(ctx, 4, 15, 24, 2, frame, 1);
    px(ctx, 0, 0, 32, 2, hi, 1);
    return c;
  }

  private paintStairs(stone: boolean): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    const body = stone ? '#6c7985' : '#8c5a32';
    const top = stone ? '#b7c5d1' : '#cf9863';
    const dark = stone ? '#3a434c' : '#4a2d17';
    for (let s = 0; s < 4; s++) {
      const y = 24 - s * 8;
      const x = s * 8;
      px(ctx, x, y, 32 - x, 8, body, 1);
      px(ctx, x, y, 9, 2, top, 1);
      px(ctx, x, y + 6, 32 - x, 2, dark, 1);
    }
    return c;
  }

  private paintLadder(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    px(ctx, 4, 0, 5, 32, '#3d2414', 1);
    px(ctx, 5, 0, 2, 32, '#b8824d', 1);
    px(ctx, 23, 0, 5, 32, '#3d2414', 1);
    px(ctx, 24, 0, 2, 32, '#b8824d', 1);
    for (let y = 4; y < 32; y += 8) {
      px(ctx, 6, y, 20, 4, '#946136', 1);
      px(ctx, 6, y, 20, 2, '#d19b64', 1);
    }
    return c;
  }

  // Side-profile protruding ladder mounted flush against the LEFT or RIGHT exterior wall face
  private paintSideLadder(side: 'left' | 'right'): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    const draw = () => {
      // Soft contact shadow directly on the wall edge
      px(ctx, 0, 0, 3, 32, 'rgba(8, 12, 18, 0.42)', 1);
      // Heavy wrought-iron wall mounting brackets bolted into the building facade
      for (const by of [3, 19]) {
        px(ctx, 0, by, 9, 4, '#242c36', 1);
        px(ctx, 0, by, 8, 2, '#6d7c8c', 1);
        px(ctx, 1, by + 1, 2, 2, '#c8d6e6', 1); // bolt rivet
        // Diagonal brace under bracket
        px(ctx, 0, by + 4, 4, 2, '#3a4654', 1);
      }
      // Side-view protruding wooden step rungs bridging wall face -> outer rail
      for (const ry of [4, 12, 20, 28]) {
        px(ctx, 2, ry, 8, 4, '#2a180d', 1);
        px(ctx, 2, ry + 1, 7, 2, '#a36c3c', 1);
        px(ctx, 2, ry, 7, 1, '#e0ab70', 1);
      }
      // Outer protruding vertical timber rail (seen in crisp side profile)
      px(ctx, 7, 0, 6, 32, '#24140a', 1);
      px(ctx, 8, 0, 4, 32, '#8f5b2e', 1);
      px(ctx, 10, 0, 2, 32, '#d69e66', 1);
      px(ctx, 11, 0, 1, 32, '#f0c48d', 1);
      // Iron strap rivets at bracket joints on outer rail
      for (const ry of [4, 20]) {
        px(ctx, 7, ry, 6, 2, '#495666', 1);
        px(ctx, 10, ry, 2, 1, '#d1e0f0', 1);
      }
    };
    if (side === 'right') {
      ctx.save();
      ctx.translate(32, 0);
      ctx.scale(-1, 1);
      draw();
      ctx.restore();
    } else {
      draw();
    }
    return c;
  }

  private paintChest(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    px(ctx, 2, 10, 28, 22, '#24160d', 1);
    px(ctx, 4, 12, 24, 18, '#8a542a', 1);
    px(ctx, 4, 12, 24, 6, '#bd7c46', 1);
    px(ctx, 4, 18, 24, 2, '#382212', 1);
    px(ctx, 8, 12, 4, 18, '#495461', 1);
    px(ctx, 20, 12, 4, 18, '#495461', 1);
    px(ctx, 14, 16, 4, 6, '#ebb947', 1);
    px(ctx, 14, 16, 4, 2, '#ffea9c', 1);
    return c;
  }

  private paintWorkbench(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    px(ctx, 2, 12, 6, 20, '#4d2e18', 1);
    px(ctx, 24, 12, 6, 20, '#4d2e18', 1);
    px(ctx, 6, 22, 20, 4, '#6e4526', 1);
    px(ctx, 0, 6, 32, 8, '#29170c', 1);
    px(ctx, 2, 8, 28, 4, '#a8703e', 1);
    px(ctx, 2, 8, 28, 2, '#d69e68', 1);
    px(ctx, 6, 4, 8, 4, '#7d8a96', 1);
    px(ctx, 20, 4, 6, 4, '#d9ba89', 1);
    px(ctx, 22, 2, 2, 4, '#e35d52', 1);
    return c;
  }

  private paintFurnace(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    px(ctx, 10, 0, 12, 10, '#3b444d', 1);
    px(ctx, 12, 2, 8, 8, '#6a7782', 1);
    px(ctx, 2, 8, 28, 24, '#2d353d', 1);
    px(ctx, 4, 10, 24, 20, '#5f6c78', 1);
    px(ctx, 4, 10, 24, 4, '#8d9ca8', 1);
    px(ctx, 8, 18, 16, 12, '#1f1612', 1);
    px(ctx, 10, 20, 12, 10, '#e85d24', 1);
    px(ctx, 12, 22, 8, 8, '#ffa834', 1);
    px(ctx, 14, 24, 4, 6, '#fff099', 1);
    return c;
  }

  private paintCampfire(frame: number): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    px(ctx, 4, 26, 6, 4, '#6d7a85', 1);
    px(ctx, 12, 28, 8, 4, '#5a6670', 1);
    px(ctx, 22, 26, 6, 4, '#7d8b96', 1);
    px(ctx, 6, 24, 20, 4, '#5e391f', 1);
    px(ctx, 8, 22, 16, 4, '#7c4c29', 1);
    const h = frame === 0 ? 0 : 2;
    px(ctx, 10, 14 - h, 12, 10 + h, '#e85420', 1);
    px(ctx, 12, 10 + h, 8, 14 - h, '#ffa834', 1);
    px(ctx, 14, 14, 4, 8, '#fff29e', 1);
    return c;
  }

  private paintTorch(frame: number): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    px(ctx, 14, 12, 4, 18, '#59371e', 1);
    px(ctx, 14, 12, 2, 18, '#8c5a34', 1);
    px(ctx, 12, 10, 8, 4, '#3d454e', 1);
    px(ctx, 12, 4 + (frame % 2) * 2, 8, 8 - (frame % 2) * 2, '#ff7c2b', 1);
    px(ctx, 14, 2 + (frame % 2) * 2, 4, 8, '#ffd452', 1);
    px(ctx, 14, 6, 2, 4, '#fff9c4', 1);
    return c;
  }

  private paintClaimBeacon(): HTMLCanvasElement {
    // Territory Standard / Waving Flagpole Icon & Fallback Tile (32x32 native)
    const [c, ctx] = makeCanvas(TILE_SIZE, TILE_SIZE);

    // Subtle territory glow behind flag
    const aura = ctx.createRadialGradient(14, 10, 2, 14, 10, 13);
    aura.addColorStop(0, 'rgba(52, 211, 153, 0.36)');
    aura.addColorStop(1, 'rgba(52, 211, 153, 0)');
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, 32, 26);

    // Armored stone & steel base plinth
    px(ctx, 4, 27, 14, 5, '#1e2730', 1);
    px(ctx, 5, 28, 12, 3, '#52606e', 1);
    px(ctx, 5, 27, 12, 1, '#94a3b8', 1);
    px(ctx, 7, 23, 8, 4, '#334155', 1);

    // Steel flagpole & brass finial
    px(ctx, 8, 2, 3, 25, '#1e293b', 1);
    px(ctx, 9, 2, 2, 25, '#94a3b8', 1);
    px(ctx, 9, 2, 1, 25, '#e2e8f0', 1);
    px(ctx, 8, 0, 3, 3, '#d97706', 1);
    px(ctx, 9, 0, 1, 2, '#fef08a', 1);

    // Billowing emerald-gold territory banner with swallowtail cut
    for (let i = 0; i < 19; i++) {
      const wave = Math.round(Math.sin(i * 0.45) * 1.4);
      const sy = 4 + wave;
      const notch = i > 14 ? i - 14 : 0;
      const topH = Math.max(2, 6 - notch);
      const col = i % 7 < 3 ? '#34d399' : i % 7 < 5 ? '#10b981' : '#059669';
      if (notch > 0) {
        px(ctx, 11 + i, sy, 1, topH, col, 1);
        px(ctx, 11 + i, sy + 12 - topH, 1, topH, col, 1);
      } else {
        px(ctx, 11 + i, sy, 1, 12, col, 1);
      }
      px(ctx, 11 + i, sy, 1, 1, '#facc15', 1);
      px(ctx, 11 + i, sy + 11, 1, 1, '#facc15', 1);
      if (i >= 5 && i <= 11) {
        const crestH = Math.max(1, 4 - Math.abs(i - 8));
        px(ctx, 11 + i, sy + 6 - crestH, 1, crestH * 2, '#fef08a', 1);
      }
    }

    return c;
  }

  private paintSpikes(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    px(ctx, 0, 26, 32, 6, '#4f311a', 1);
    const drawStake = (x: number, h: number) => {
      px(ctx, x, 26 - h, 6, h, '#7d522f', 1);
      px(ctx, x + 2, 22 - h, 2, h + 4, '#b07b4c', 1);
      px(ctx, x + 2, 20 - h, 2, 4, '#d1dde6', 1);
    };
    drawStake(2, 14);
    drawStake(12, 18);
    drawStake(22, 14);
    return c;
  }

  private paintTurret(): HTMLCanvasElement {
    const [c, ctx] = makeCanvas();
    px(ctx, 6, 22, 20, 10, '#2b343d', 1);
    px(ctx, 8, 24, 16, 6, '#586775', 1);
    px(ctx, 8, 10, 16, 12, '#3b4957', 1);
    px(ctx, 10, 12, 12, 8, '#7c8f9f', 1);
    px(ctx, 20, 14, 12, 4, '#2d3742', 1);
    px(ctx, 22, 14, 8, 2, '#9fb3c7', 1);
    px(ctx, 18, 12, 4, 4, '#ff5d47', 1);
    px(ctx, 18, 12, 2, 2, '#ffd0c7', 1);
    return c;
  }

  private buildBgWalls(): void {
    const specs: Array<[BgWallId, string[], number]> = [
      [BgWallId.Dirt, ['#3a271a', '#302015', '#473121'], 3100],
      [BgWallId.Stone, ['#2b323b', '#222830', '#363f4a'], 3200],
      [BgWallId.Sandstone, ['#5b3d25', '#4b311d', '#6d4a2e'], 3300],
      [BgWallId.Ice, ['#27495e', '#1f3c4f', '#315d77'], 3400],
      [BgWallId.DeepRock, ['#171b20', '#121519', '#20252c'], 3600],
      [BgWallId.Wood, ['#482e1b', '#3a2415', '#5a3a22'], 3700],
      [BgWallId.StoneBrick, ['#3a434d', '#2f373f', '#48535f'], 3800],
      [BgWallId.Metal, ['#2a3541', '#212a34', '#384756'], 3900],
    ];
    for (const [id, pal, seed] of specs) {
      const r = mulberry32(seed);
      const [c, ctx] = makeCanvas();
      px(ctx, 0, 0, 32, 32, pal[0], 1);
      addDitherNoise(ctx, pal, r, 0.3, 1);
      if (id === BgWallId.Wood) {
        for (let y = 0; y < 32; y += 8) px(ctx, 0, y + 7, 32, 1, 'rgba(0,0,0,0.34)', 1);
      } else if (id === BgWallId.StoneBrick) {
        px(ctx, 0, 15, 32, 1, 'rgba(0,0,0,0.34)', 1);
        px(ctx, 15, 0, 1, 16, 'rgba(0,0,0,0.34)', 1);
        px(ctx, 29, 16, 1, 16, 'rgba(0,0,0,0.34)', 1);
      } else if (id === BgWallId.Metal) {
        px(ctx, 0, 0, 32, 1, 'rgba(255,255,255,0.08)', 1);
        px(ctx, 15, 0, 2, 32, 'rgba(0,0,0,0.28)', 1);
      }
      this.bgWalls.set(id, c);
    }
  }

  private buildLiquids(): void {
    const W = 64;
    const H = 64;
    for (let f = 0; f < 4; f++) {
      // Sleek vector-like crisp pixel-art water: smooth turquoise→cerulean→sapphire gradient,
      // soft diagonal sunlit caustic ribbons, translucent specular bands & rounded crest sheen
      const [wc, wctx] = makeCanvas(W, H);
      wctx.imageSmoothingEnabled = true;

      const grad = wctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, 'rgba(64, 212, 236, 0.80)');
      grad.addColorStop(0.28, 'rgba(34, 158, 210, 0.82)');
      grad.addColorStop(0.7, 'rgba(22, 126, 184, 0.84)');
      grad.addColorStop(1, 'rgba(20, 118, 178, 0.84)');
      wctx.fillStyle = grad;
      wctx.fillRect(0, 0, W, H);

      const phase = (f / 4) * Math.PI * 2;

      // Soft diagonal translucent caustic ribbons (wrapping seamlessly horizontally & vertically)
      wctx.save();
      wctx.globalAlpha = 0.22;
      wctx.fillStyle = '#9ef3ff';
      for (let band = -1; band <= 2; band++) {
        wctx.beginPath();
        const baseY = band * 26 + ((f * 16) % 26) - 6;
        wctx.moveTo(0, baseY);
        for (let x = 0; x <= W; x += 4) {
          const y = baseY + Math.sin((x / W) * Math.PI * 2 + phase + band * 1.4) * 4.5 + x * 0.14;
          wctx.lineTo(x, y);
        }
        for (let x = W; x >= 0; x -= 4) {
          const y = baseY + 6 + Math.sin((x / W) * Math.PI * 2 + phase + band * 1.4 + 0.6) * 3.8 + x * 0.14;
          wctx.lineTo(x, y);
        }
        wctx.closePath();
        wctx.fill();
      }
      wctx.restore();

      // Secondary deep-cyan undulating wave streaks
      wctx.save();
      wctx.globalAlpha = 0.28;
      wctx.strokeStyle = '#6ce5f7';
      wctx.lineWidth = 2;
      for (let row = 0; row < 3; row++) {
        wctx.beginPath();
        const ry = 14 + row * 20;
        for (let x = 0; x <= W; x += 2) {
          const y = ry + Math.sin((x / W) * Math.PI * 2 + phase * (row % 2 === 0 ? 1 : -1) + row * 2.1) * 2.8;
          if (x === 0) wctx.moveTo(x, y);
          else wctx.lineTo(x, y);
        }
        wctx.stroke();
      }
      wctx.restore();

      // Subtle glossy caustic specular droplets (pixel-clean rounded highlights)
      wctx.save();
      wctx.fillStyle = 'rgba(218, 250, 255, 0.42)';
      for (let i = 0; i < 6; i++) {
        const sx = (i * 13 + f * 8) % W;
        const sy = 8 + ((i * 19 + f * 5) % (H - 16));
        const sw = 6 + (i % 3) * 3;
        wctx.beginPath();
        wctx.roundRect(sx, sy, sw, 2.5, 1.2);
        wctx.fill();
      }
      wctx.restore();

      this.waterFrames.push(wc);

      // Deep submerged water tile: completely uniform seamless body with NO top crest / NO repeating horizontal surface line
      const [dc, dctx] = makeCanvas(W, H);
      dctx.imageSmoothingEnabled = true;
      dctx.fillStyle = 'rgba(20, 118, 178, 0.84)';
      dctx.fillRect(0, 0, W, H);

      // Very soft seamless drifting underwater caustic light veil (tile-wrapped cleanly)
      dctx.save();
      dctx.globalAlpha = 0.09;
      dctx.fillStyle = '#8ee9ff';
      for (let i = 0; i < 4; i++) {
        const cx = (i * 19 + f * 6) % W;
        const cy = (i * 17 + f * 4) % H;
        for (const ox of [-W, 0, W]) {
          dctx.beginPath();
          dctx.ellipse(cx + ox, cy, 14, 7, -0.35, 0, Math.PI * 2);
          dctx.fill();
        }
      }
      dctx.restore();

      // Subtle deeper current glint streaks (very low alpha so layers blend as one ocean volume)
      dctx.save();
      dctx.globalAlpha = 0.07;
      dctx.fillStyle = '#07355e';
      for (let i = 0; i < 3; i++) {
        const gx = ((i * 25 + f * 7) % W);
        const gy = ((i * 23 + f * 9) % H);
        dctx.beginPath();
        dctx.ellipse(gx, gy, 18, 6, 0.2, 0, Math.PI * 2);
        dctx.fill();
      }
      dctx.restore();

      this.waterDeepFrames.push(dc);

      const [lc, lctx] = makeCanvas();
      px(lctx, 0, 0, 16, 16, '#c93a12');
      for (let x = 0; x < 16; x++) {
        const y = Math.round(Math.sin((x + f * 4) * 0.55) * 1.2) + 1;
        px(lctx, x, y, 1, 2, '#ffae2b');
        if ((x + f) % 4 === 0) px(lctx, x, y + 6, 3, 2, '#ff731c');
        if ((x + f * 2) % 6 === 0) px(lctx, x, y + 1, 2, 1, '#fff39e');
      }
      this.lavaFrames.push(lc);
    }
  }

  private buildItems(): void {
    // Pickaxes (native 64x64 high-detail pixel art)
    const drawPick64 = (key: string, headDark: string, head: string, hi: string, shaft = '#8c5a32', shaftHi = '#c78c56') => {
      const [c, ctx] = makeCanvas(64, 64);
      // Angled wooden shaft with dark contour & leather grip wrap
      for (let i = 0; i < 34; i++) {
        const sx = 10 + i;
        const sy = 52 - i;
        px(ctx, sx - 2, sy - 1, 7, 7, '#16110d', 1);
      }
      for (let i = 0; i < 34; i++) {
        const sx = 10 + i;
        const sy = 52 - i;
        const isWrap = i >= 3 && i <= 11;
        px(ctx, sx - 1, sy, 5, 5, isWrap ? '#3e291d' : '#57351b', 1);
        px(ctx, sx, sy, 3, 3, isWrap ? (i % 3 === 0 ? '#6e4b34' : '#4a3122') : shaft, 1);
        if (!isWrap) px(ctx, sx, sy, 2, 1, shaftHi, 1);
      }
      // Iron socket collar & rivets
      px(ctx, 36, 14, 12, 12, '#141920', 1);
      px(ctx, 38, 16, 8, 8, '#3f4954', 1);
      px(ctx, 39, 17, 6, 2, '#99adc2', 1);
      px(ctx, 41, 20, 2, 2, '#dce8f5', 1);
      // Swept curved double-pointed pick head
      const pts: Array<[number, number, number, number]> = [
        [20, 9, 14, 6], [30, 10, 14, 7], [42, 14, 9, 10],
        [47, 21, 7, 11], [49, 29, 6, 9], [50, 35, 5, 7],
        [15, 11, 7, 6], [12, 14, 5, 5],
      ];
      for (const [x, y, w, h] of pts) px(ctx, x - 2, y - 2, w + 4, h + 4, '#11161c', 1);
      for (const [x, y, w, h] of pts) px(ctx, x, y, w, h, headDark, 1);
      // Inner bevel body & gleaming sunlit edge
      px(ctx, 18, 11, 20, 5, head, 1);
      px(ctx, 34, 13, 12, 6, head, 1);
      px(ctx, 44, 18, 7, 12, head, 1);
      px(ctx, 49, 28, 4, 11, head, 1);
      px(ctx, 15, 12, 6, 3, head, 1);
      // Highlight bevel ridge
      px(ctx, 16, 11, 20, 2, hi, 1);
      px(ctx, 35, 13, 10, 2, hi, 1);
      px(ctx, 46, 19, 3, 10, hi, 1);
      px(ctx, 50, 29, 2, 8, hi, 1);
      // Collar highlight strap
      px(ctx, 39, 18, 5, 5, '#596775', 1);
      px(ctx, 40, 19, 2, 2, '#eef6ff', 1);
      this.itemSprites.set(key, c);
    };
    drawPick64('item_wood_pickaxe', '#545c63', '#849099', '#d2dce6');
    drawPick64('item_iron_pickaxe', '#4c5f70', '#8fa6ba', '#eef6ff', '#784b29', '#b87d4b');
    drawPick64('item_crystal_pickaxe', '#166e8f', '#2ec3e6', '#d6fdff', '#4f3a61', '#9c78bd');

    // Hatchet / Axe (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      // Contoured hickory handle
      for (let i = 0; i < 36; i++) {
        const sx = 10 + i;
        const sy = 52 - i;
        const curve = Math.round(Math.sin((i / 36) * Math.PI) * 2);
        px(ctx, sx - 2, sy - 1 + curve, 7, 7, '#16110d', 1);
      }
      for (let i = 0; i < 36; i++) {
        const sx = 10 + i;
        const sy = 52 - i;
        const curve = Math.round(Math.sin((i / 36) * Math.PI) * 2);
        const isWrap = i >= 2 && i <= 10;
        px(ctx, sx - 1, sy + curve, 5, 5, isWrap ? '#362317' : '#57351b', 1);
        px(ctx, sx, sy + curve, 3, 3, isWrap ? (i % 2 === 0 ? '#69462f' : '#402a1d') : '#8f5b31', 1);
        if (!isWrap) px(ctx, sx, sy + curve, 2, 1, '#c98e57', 1);
      }
      // Flared bearded steel axe head
      ctx.fillStyle = '#11161c';
      ctx.beginPath();
      ctx.moveTo(31, 13);
      ctx.lineTo(44, 6);
      ctx.lineTo(56, 16);
      ctx.lineTo(53, 36);
      ctx.lineTo(39, 32);
      ctx.lineTo(31, 23);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#4e5b66';
      ctx.beginPath();
      ctx.moveTo(33, 15);
      ctx.lineTo(44, 9);
      ctx.lineTo(53, 17);
      ctx.lineTo(50, 33);
      ctx.lineTo(40, 29);
      ctx.lineTo(33, 22);
      ctx.closePath();
      ctx.fill();

      // Lighter mid cheek
      ctx.fillStyle = '#7e8f9e';
      ctx.beginPath();
      ctx.moveTo(36, 16);
      ctx.lineTo(45, 11);
      ctx.lineTo(50, 17);
      ctx.lineTo(48, 29);
      ctx.lineTo(41, 25);
      ctx.closePath();
      ctx.fill();

      // Razor-sharp curved steel edge
      ctx.fillStyle = '#e6f1fa';
      ctx.beginPath();
      ctx.moveTo(45, 9);
      ctx.lineTo(54, 17);
      ctx.lineTo(51, 33);
      ctx.lineTo(47, 31);
      ctx.lineTo(49, 18);
      ctx.lineTo(43, 12);
      ctx.closePath();
      ctx.fill();

      // Rivet & dark eye wedge
      px(ctx, 37, 17, 4, 4, '#2f3842', 1);
      px(ctx, 38, 18, 2, 2, '#b9cadb', 1);
      this.itemSprites.set('item_wood_axe', c);
    }

    // Upgrade Mallet (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      for (let i = 0; i < 32; i++) {
        const sx = 12 + i;
        const sy = 50 - i;
        px(ctx, sx - 2, sy - 1, 7, 7, '#16110d', 1);
      }
      for (let i = 0; i < 32; i++) {
        const sx = 12 + i;
        const sy = 50 - i;
        px(ctx, sx - 1, sy, 5, 5, '#59371d', 1);
        px(ctx, sx, sy, 3, 3, '#945f33', 1);
        px(ctx, sx, sy, 2, 1, '#cf945d', 1);
      }
      // Heavy chamfered brass & steel mallet head
      ctx.save();
      ctx.translate(42, 20);
      ctx.rotate(-Math.PI / 4);
      px(ctx, -16, -11, 32, 22, '#14191f', 1);
      px(ctx, -14, -9, 28, 18, '#96681e', 1);
      px(ctx, -13, -8, 26, 12, '#d49d39', 1);
      px(ctx, -12, -8, 24, 4, '#ffe699', 1);
      // Side iron strike caps
      px(ctx, -15, -9, 5, 18, '#46525e', 1);
      px(ctx, 10, -9, 5, 18, '#46525e', 1);
      px(ctx, -14, -8, 2, 16, '#9cb0c2', 1);
      px(ctx, 11, -8, 2, 16, '#9cb0c2', 1);
      // Center socket pin
      px(ctx, -3, -3, 6, 6, '#3b2513', 1);
      px(ctx, -1, -1, 2, 2, '#f5d27a', 1);
      ctx.restore();
      this.itemSprites.set('item_upgrade_hammer', c);
    }

    // Swords (native 64x64)
    const drawSword64 = (key: string, bladeDark: string, blade: string, hi: string, guardDark: string, guard: string, guardHi: string, gem: string) => {
      const [c, ctx] = makeCanvas(64, 64);
      // Leather-wrapped diagonal grip
      for (let i = 0; i < 12; i++) {
        const sx = 9 + i;
        const sy = 51 - i;
        px(ctx, sx - 2, sy - 2, 8, 8, '#141010', 1);
      }
      for (let i = 0; i < 12; i++) {
        const sx = 9 + i;
        const sy = 51 - i;
        px(ctx, sx - 1, sy - 1, 6, 6, i % 3 === 0 ? '#3b2415' : '#613c24', 1);
        px(ctx, sx, sy - 1, 3, 2, i % 3 === 0 ? '#573620' : '#8f5d38', 1);
      }
      // Pommel cap + jewel
      px(ctx, 5, 49, 10, 10, '#141010', 1);
      px(ctx, 6, 50, 8, 8, guardDark, 1);
      px(ctx, 7, 51, 6, 6, guard, 1);
      px(ctx, 8, 52, 3, 3, gem, 1);
      // Swept tapered blade with fuller groove
      for (let i = 0; i < 31; i++) {
        const sx = 24 + i;
        const sy = 36 - i;
        const half = Math.max(2, Math.round(5 - (i / 31) * 2.5));
        px(ctx, sx - half - 2, sy - half - 2, half * 2 + 4, half * 2 + 4, '#11161c', 1);
      }
      for (let i = 0; i < 31; i++) {
        const sx = 24 + i;
        const sy = 36 - i;
        const half = Math.max(2, Math.round(5 - (i / 31) * 2.5));
        px(ctx, sx - half, sy - half, half * 2, half * 2, bladeDark, 1);
        px(ctx, sx - half + 1, sy - half, half * 2 - 2, half * 2 - 1, blade, 1);
        px(ctx, sx - half, sy - half, Math.max(2, half), 2, hi, 1);
        if (i < 22) px(ctx, sx - 1, sy - 1, 2, 2, bladeDark, 1);
      }
      // Razor tip glint
      px(ctx, 53, 5, 5, 5, '#11161c', 1);
      px(ctx, 54, 6, 4, 4, blade, 1);
      px(ctx, 55, 6, 3, 2, hi, 1);
      // Ornate winged crossguard
      ctx.save();
      ctx.translate(22, 38);
      ctx.rotate(-Math.PI / 4);
      px(ctx, -4, -14, 8, 28, '#141010', 1);
      px(ctx, -3, -12, 6, 24, guardDark, 1);
      px(ctx, -2, -11, 4, 22, guard, 1);
      px(ctx, -2, -10, 2, 18, guardHi, 1);
      px(ctx, -2, -2, 4, 4, gem, 1);
      ctx.restore();
      this.itemSprites.set(key, c);
    };
    drawSword64('item_iron_sword', '#566473', '#9db0c2', '#f0f7ff', '#7d591e', '#c79a42', '#ffe494', '#38bdf8');
    drawSword64('item_crystal_sword', '#136e8a', '#35c7eb', '#e0fdff', '#573282', '#9c67d9', '#e3c4ff', '#67e8f9');

    // Hunting Bow (native 64x64 recurve bow)
    {
      const [c, ctx] = makeCanvas(64, 64);
      // Taut bowstring
      px(ctx, 43, 8, 2, 48, '#262018', 1);
      px(ctx, 43, 9, 1, 46, '#ede0c8', 1);
      // Recurve laminated wood limbs
      ctx.strokeStyle = '#17110d';
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(43, 8);
      ctx.quadraticCurveTo(10, 32, 43, 56);
      ctx.stroke();

      ctx.strokeStyle = '#6b3e1f';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(42, 9);
      ctx.quadraticCurveTo(12, 32, 42, 55);
      ctx.stroke();

      ctx.strokeStyle = '#b0723e';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(41, 10);
      ctx.quadraticCurveTo(14, 32, 41, 54);
      ctx.stroke();

      // Antler nock tips
      px(ctx, 40, 6, 5, 5, '#e8dcc5', 1);
      px(ctx, 40, 53, 5, 5, '#e8dcc5', 1);
      // Leather wrapped riser grip
      px(ctx, 18, 25, 7, 14, '#1a110b', 1);
      px(ctx, 19, 26, 5, 12, '#4a2e1a', 1);
      px(ctx, 19, 28, 5, 2, '#7d5232', 1);
      px(ctx, 19, 32, 5, 2, '#7d5232', 1);
      this.itemSprites.set('item_hunting_bow', c);
    }

    // Scout Bolt-Action Rifle (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      // Dark contour silhouette
      px(ctx, 2, 34, 17, 11, '#101419', 1); // buttstock
      px(ctx, 17, 30, 19, 10, '#101419', 1); // receiver + grip neck
      px(ctx, 19, 39, 5, 9, '#101419', 1);  // grip
      px(ctx, 35, 31, 27, 6, '#101419', 1); // barrel + wood forend
      // Walnut stock & forend
      px(ctx, 3, 35, 15, 9, '#5e381c', 1);
      px(ctx, 4, 35, 13, 3, '#965d32', 1);
      px(ctx, 3, 35, 2, 9, '#241d18', 1); // buttplate
      px(ctx, 17, 35, 22, 4, '#5e381c', 1);
      px(ctx, 18, 35, 20, 2, '#8c562e', 1);
      px(ctx, 20, 40, 3, 7, '#4d2d16', 1);
      // Brass barrel band
      px(ctx, 35, 31, 3, 7, '#c79b44', 1);
      px(ctx, 35, 31, 3, 2, '#ffe08a', 1);
      // Steel receiver & bolt handle
      px(ctx, 18, 31, 17, 6, '#3e4852', 1);
      px(ctx, 19, 31, 15, 2, '#8fa1b3', 1);
      px(ctx, 25, 33, 5, 3, '#dce6f0', 1);
      px(ctx, 26, 36, 3, 3, '#9fb0c2', 1);
      // Long barrel & front iron sight
      px(ctx, 38, 32, 23, 3, '#2d353d', 1);
      px(ctx, 38, 32, 23, 1, '#9ab0c4', 1);
      px(ctx, 57, 29, 2, 3, '#c7d5e3', 1);
      px(ctx, 24, 28, 3, 3, '#52606e', 1);
      this.itemSprites.set('item_scout_rifle', c);
    }

    // Long-Range Precision Bolt Sniper (native 64x64 ultra-detailed pixel art)
    {
      const [sc, sctx] = makeCanvas(64, 64);
      // Dark contour frame
      px(sctx, 2, 34, 16, 11, '#10151c', 1); // buttstock
      px(sctx, 17, 31, 19, 10, '#10151c', 1); // receiver + bolt
      px(sctx, 35, 31, 26, 6, '#10151c', 1); // heavy barrel + muzzle brake
      px(sctx, 24, 20, 20, 9, '#10151c', 1); // magnified optical scope
      px(sctx, 26, 40, 6, 10, '#10151c', 1); // box magazine
      px(sctx, 19, 40, 5, 10, '#10151c', 1); // pistol grip
      px(sctx, 43, 37, 5, 9, '#10151c', 1);  // folded bipod
      // Olive-walnut tactical stock & cheek riser
      px(sctx, 3, 35, 14, 9, '#4c321d', 1);
      px(sctx, 4, 35, 12, 3, '#7a5230', 1);
      px(sctx, 7, 32, 8, 3, '#2d3742', 1);  // cheek pad
      px(sctx, 3, 35, 2, 9, '#1f262e', 1);  // rubber recoil buttpad
      // Forged steel receiver, bolt handle, and grip
      px(sctx, 18, 32, 17, 7, '#3d4854', 1);
      px(sctx, 19, 32, 15, 2, '#7d8fa3', 1);
      px(sctx, 25, 34, 5, 3, '#d9e3ed', 1); // stainless bolt carrier
      px(sctx, 26, 37, 3, 3, '#9fb0c2', 1); // bolt handle knob
      px(sctx, 20, 40, 3, 9, '#2b333d', 1); // grip
      px(sctx, 27, 40, 4, 9, '#2b333d', 1); // detachable sniper mag
      px(sctx, 28, 41, 2, 7, '#5a6878', 1);
      // Long fluted barrel & tactical muzzle brake
      px(sctx, 35, 32, 22, 4, '#2f3842', 1);
      px(sctx, 35, 32, 22, 1, '#9eb2c7', 1);
      px(sctx, 57, 30, 5, 7, '#1c2229', 1); // muzzle brake
      px(sctx, 58, 31, 1, 5, '#68798a', 1);
      px(sctx, 60, 31, 1, 5, '#68798a', 1);
      // Bipod legs under forend
      px(sctx, 44, 37, 2, 8, '#4a5766', 1);
      px(sctx, 46, 37, 2, 6, '#758799', 1);
      // High-magnification optical scope with rings, turret, & glowing cyan lens
      px(sctx, 24, 28, 3, 4, '#6b7b8c', 1); // rear mount ring
      px(sctx, 37, 28, 3, 4, '#6b7b8c', 1); // front mount ring
      px(sctx, 21, 22, 6, 5, '#252d36', 1); // eyepiece bell
      px(sctx, 27, 23, 10, 4, '#36414d', 1); // scope tube
      px(sctx, 37, 21, 9, 7, '#252d36', 1); // objective bell
      px(sctx, 31, 19, 4, 3, '#c99c47', 1); // brass elevation turret
      px(sctx, 27, 23, 17, 1, '#8598ad', 1); // metallic glint
      px(sctx, 44, 22, 2, 5, '#38bdf8', 1); // sapphire objective lens
      px(sctx, 44, 22, 1, 2, '#e0f7ff', 1); // bright lens flare
      this.itemSprites.set('item_sniper_rifle', sc);
    }

    // Fragmentation Grenade (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      // Lever spoon & pin ring
      px(ctx, 25, 9, 14, 11, '#101418', 1);
      px(ctx, 27, 11, 10, 8, '#9e7a30', 1);
      px(ctx, 28, 12, 8, 2, '#f0cc75', 1);
      ctx.strokeStyle = '#d9e6f2';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(41, 14, 5, 0, Math.PI * 2);
      ctx.stroke();
      // Rounded segmented pineapple body
      ctx.fillStyle = '#111618';
      ctx.beginPath();
      ctx.ellipse(32, 37, 16, 19, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#364a3e';
      ctx.beginPath();
      ctx.ellipse(32, 37, 14, 17, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#536e5d';
      ctx.beginPath();
      ctx.ellipse(29, 34, 9, 13, -0.15, 0, Math.PI * 2);
      ctx.fill();
      // Fragmentation waffle grooves
      ctx.strokeStyle = '#1e2923';
      ctx.lineWidth = 2;
      for (const y of [29, 37, 45]) {
        ctx.beginPath();
        ctx.moveTo(19, y);
        ctx.lineTo(45, y);
        ctx.stroke();
      }
      for (const x of [25, 32, 39]) {
        ctx.beginPath();
        ctx.moveTo(x, 22);
        ctx.lineTo(x, 52);
        ctx.stroke();
      }
      // Subtle specular gloss & hazard ring
      px(ctx, 23, 25, 4, 6, '#90b39e', 1);
      px(ctx, 27, 20, 10, 3, '#e0b84c', 1);
      this.itemSprites.set('item_grenade', c);
    }

    // Rocket Launcher (64x64 crisp tactical olive-drab RPG)
    {
      const [rc, rctx] = makeCanvas(64, 64);
      // Contour outline
      px(rctx, 2, 27, 46, 14, '#0f1419', 1);
      px(rctx, 18, 40, 7, 13, '#0f1419', 1); // pistol grip
      px(rctx, 32, 40, 6, 11, '#0f1419', 1); // forward grip
      px(rctx, 24, 21, 10, 7, '#0f1419', 1); // optic sight
      px(rctx, 47, 25, 15, 18, '#0f1419', 1); // protruding warhead
      // Rear exhaust cone
      px(rctx, 3, 28, 7, 12, '#3d444a', 1);
      px(rctx, 3, 28, 7, 3, '#6d7985', 1);
      px(rctx, 1, 25, 4, 18, '#282e34', 1);
      // Main olive-steel tube
      px(rctx, 10, 29, 37, 10, '#495a42', 1);
      px(rctx, 10, 29, 37, 3, '#728a65', 1);
      px(rctx, 10, 36, 37, 3, '#2d3828', 1);
      // Brass clamp bands & caution stripe
      px(rctx, 17, 28, 4, 12, '#b88c3b', 1);
      px(rctx, 35, 28, 4, 12, '#b88c3b', 1);
      px(rctx, 43, 29, 3, 10, '#d9534f', 1);
      // Wood/polymer grips
      px(rctx, 19, 41, 5, 11, '#5e3c22', 1);
      px(rctx, 33, 41, 4, 9, '#2e353d', 1);
      // Optic housing
      px(rctx, 25, 22, 8, 5, '#303942', 1);
      px(rctx, 31, 23, 2, 3, '#38bdf8', 1);
      // Loaded warhead cone
      px(rctx, 48, 28, 7, 12, '#627358', 1);
      px(rctx, 55, 30, 5, 8, '#c94338', 1);
      px(rctx, 55, 30, 4, 2, '#f07167', 1);
      px(rctx, 60, 32, 3, 4, '#e6eef5', 1);
      this.itemSprites.set('item_rocket_launcher', rc);
    }

    // Grenade Launcher (64x64 rotary drum launcher)
    {
      const [gc, gctx] = makeCanvas(64, 64);
      px(gctx, 2, 30, 15, 12, '#10151c', 1); // stock
      px(gctx, 16, 26, 22, 18, '#10151c', 1); // drum receiver
      px(gctx, 37, 28, 22, 10, '#10151c', 1); // wide barrel
      px(gctx, 19, 42, 6, 11, '#10151c', 1); // grip
      px(gctx, 42, 37, 5, 10, '#10151c', 1); // foregrip
      // Stock
      px(gctx, 3, 32, 13, 8, '#4a321f', 1);
      px(gctx, 4, 32, 11, 2, '#7c5534', 1);
      // Rotary cylinder drum
      px(gctx, 17, 27, 20, 16, '#3b444e', 1);
      px(gctx, 19, 28, 16, 3, '#7d8fa1', 1);
      px(gctx, 20, 32, 5, 5, '#1e242a', 1);
      px(gctx, 28, 32, 5, 5, '#1e242a', 1);
      px(gctx, 21, 33, 3, 3, '#d99b38', 1); // brass shell rim
      px(gctx, 29, 33, 3, 3, '#d99b38', 1);
      // Heavy bore barrel + muzzle ring
      px(gctx, 38, 29, 19, 8, '#4a5561', 1);
      px(gctx, 38, 29, 19, 2, '#99adc2', 1);
      px(gctx, 56, 28, 3, 10, '#2a323b', 1);
      px(gctx, 44, 24, 4, 4, '#d99b38', 1); // ladder leaf sight
      // Grips
      px(gctx, 20, 43, 4, 9, '#2b323a', 1);
      px(gctx, 43, 38, 3, 8, '#2b323a', 1);
      this.itemSprites.set('item_grenade_launcher', gc);
    }

    // Flamethrower (64x64 pressurized red fuel tank + nozzle + pilot flame)
    {
      const [fc, fctx] = makeCanvas(64, 64);
      px(fctx, 4, 24, 18, 24, '#0f1419', 1); // red tank
      px(fctx, 21, 32, 34, 9, '#0f1419', 1); // pipe & nozzle
      px(fctx, 24, 40, 6, 12, '#0f1419', 1); // handle
      // Tank body
      px(fctx, 5, 25, 16, 22, '#a82c24', 1);
      px(fctx, 6, 26, 6, 20, '#d9483b', 1);
      px(fctx, 5, 31, 16, 4, '#e6b83c', 1); // hazard band
      px(fctx, 9, 21, 8, 4, '#667585', 1); // valve cap
      // Pressure hose & steel lance
      px(fctx, 22, 33, 28, 7, '#4c5763', 1);
      px(fctx, 22, 33, 28, 2, '#99adc2', 1);
      px(fctx, 48, 31, 6, 11, '#2d353d', 1); // flare nozzle
      px(fctx, 42, 30, 4, 3, '#c99c47', 1); // igniter clamp
      px(fctx, 25, 41, 4, 10, '#2a3036', 1);
      // Glowing blue-orange pilot flame tip
      px(fctx, 54, 32, 5, 8, '#ff7b1c', 1);
      px(fctx, 56, 33, 5, 6, '#ffd24d', 1);
      px(fctx, 58, 35, 4, 3, '#fff9d6', 1);
      this.itemSprites.set('item_flamethrower', fc);
    }

    // Fire Torch (64x64 wrapped blazing pitch torch)
    {
      const [tc, tctx] = makeCanvas(64, 64);
      // Diagonal timber shaft
      for (let i = 0; i < 11; i++) {
        const bx = 12 + i * 3;
        const by = 48 - i * 3;
        px(tctx, bx, by, 7, 7, '#120d0a', 1);
        px(tctx, bx + 1, by + 1, 5, 5, i % 2 === 0 ? '#784824' : '#5e361a', 1);
        px(tctx, bx + 1, by + 1, 3, 2, '#a36839', 1);
      }
      // Oil-soaked rag wrap
      px(tctx, 38, 18, 12, 12, '#3d2a1c', 1);
      px(tctx, 40, 20, 8, 8, '#5c412d', 1);
      px(tctx, 39, 25, 10, 2, '#241810', 1);
      // Roaring multi-layer flame
      px(tctx, 40, 6, 14, 16, '#d93f16', 1);
      px(tctx, 43, 3, 8, 16, '#ff7a1c', 1);
      px(tctx, 44, 8, 8, 11, '#ffd042', 1);
      px(tctx, 46, 12, 4, 6, '#fff8c4', 1);
      this.itemSprites.set('item_fire_torch', tc);
    }

    // Rocket Ammo (native 64x64 detailed RPG warhead)
    {
      const [c, ctx] = makeCanvas(64, 64);
      ctx.save();
      ctx.translate(32, 32);
      ctx.rotate(-Math.PI / 4);
      // Dark contour silhouette
      px(ctx, -24, -7, 46, 14, '#101419', 1);
      px(ctx, -26, -11, 10, 22, '#101419', 1);
      // Tail stabilizer fins
      px(ctx, -25, -10, 8, 20, '#364234', 1);
      px(ctx, -24, -9, 6, 4, '#5a6e56', 1);
      px(ctx, -24, 5, 6, 4, '#242c22', 1);
      // Rocket booster motor tube
      px(ctx, -18, -5, 22, 10, '#4f6348', 1);
      px(ctx, -18, -5, 22, 3, '#7e9974', 1);
      px(ctx, -18, 2, 22, 3, '#303b2c', 1);
      // Brass caution ring & clamp seam
      px(ctx, -4, -5, 4, 10, '#cfa03a', 1);
      px(ctx, -4, -4, 4, 2, '#ffe699', 1);
      // Red high-explosive shaped-charge warhead
      px(ctx, 4, -6, 12, 12, '#b8352b', 1);
      px(ctx, 5, -5, 10, 4, '#eb6559', 1);
      px(ctx, 16, -4, 5, 8, '#cfd8e3', 1);
      px(ctx, 17, -3, 3, 2, '#ffffff', 1);
      px(ctx, 21, -2, 3, 4, '#95a5b5', 1);
      ctx.restore();
      this.itemSprites.set('item_rocket_ammo', c);
    }

    // Incendiary Fuel Can (native 64x64 detailed jerrycan)
    {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 12, 10, 40, 46, '#12151a', 1);
      px(ctx, 15, 7, 18, 7, '#12151a', 1);
      px(ctx, 36, 7, 10, 8, '#12151a', 1);
      // Top carry handle & pouring spout
      px(ctx, 16, 8, 16, 5, '#8f241d', 1);
      px(ctx, 18, 9, 12, 2, '#d94c3d', 1);
      px(ctx, 20, 11, 8, 3, '#12151a', 1);
      px(ctx, 37, 8, 8, 6, '#5c6a78', 1);
      px(ctx, 38, 8, 6, 2, '#b5c7d9', 1);
      // Main stamped red steel jerrycan body
      px(ctx, 14, 14, 36, 40, '#9c251e', 1);
      px(ctx, 15, 15, 14, 38, '#cc3d33', 1);
      px(ctx, 16, 16, 6, 36, '#e35b4f', 1);
      px(ctx, 42, 15, 7, 38, '#6e1712', 1);
      // Pressed X reinforcement ribs
      ctx.strokeStyle = '#6e1712';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(19, 20);
      ctx.lineTo(45, 48);
      ctx.moveTo(45, 20);
      ctx.lineTo(19, 48);
      ctx.stroke();
      // Yellow hazard plate + crisp flame emblem
      px(ctx, 23, 25, 18, 18, '#1a1612', 1);
      px(ctx, 24, 26, 16, 16, '#e8b938', 1);
      px(ctx, 30, 29, 4, 10, '#c93418', 1);
      px(ctx, 28, 33, 8, 6, '#c93418', 1);
      px(ctx, 30, 32, 4, 6, '#ff801f', 1);
      px(ctx, 31, 35, 2, 3, '#fff6bf', 1);
      this.itemSprites.set('item_fuel_can', c);
    }

    // Crossbow (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      // Wood stock & rail
      px(ctx, 4, 34, 21, 9, '#120f0c', 1);
      px(ctx, 23, 29, 25, 8, '#120f0c', 1);
      px(ctx, 21, 36, 6, 12, '#120f0c', 1);
      px(ctx, 6, 35, 17, 6, '#613a1f', 1);
      px(ctx, 7, 35, 15, 2, '#996034', 1);
      px(ctx, 22, 37, 4, 9, '#4a2b15', 1);
      // Steel track rail
      px(ctx, 24, 30, 23, 6, '#434f5c', 1);
      px(ctx, 24, 30, 23, 2, '#9cb0c4', 1);
      // Curved steel bow prod
      px(ctx, 43, 10, 7, 44, '#11161c', 1);
      px(ctx, 45, 12, 3, 40, '#5a6978', 1);
      px(ctx, 45, 12, 1, 38, '#b5c8d9', 1);
      // Taut string
      px(ctx, 33, 12, 2, 40, '#ede0c8', 1);
      // Loaded steel bolt + cyan broadhead
      px(ctx, 31, 32, 26, 2, '#dce8f5', 1);
      px(ctx, 54, 28, 7, 10, '#10151c', 1);
      px(ctx, 55, 30, 5, 6, '#5cd6ff', 1);
      px(ctx, 56, 31, 3, 2, '#e0faff', 1);
      this.itemSprites.set('item_crossbow', c);
    }

    // Rust Pistol (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 13, 21, 39, 13, '#101419', 1); // slide
      px(ctx, 15, 32, 14, 22, '#101419', 1); // grip
      px(ctx, 26, 33, 11, 8, '#101419', 1);  // trigger guard
      // Weathered grip panels
      px(ctx, 17, 34, 10, 18, '#593319', 1);
      px(ctx, 19, 36, 6, 14, '#8a542d', 1);
      px(ctx, 20, 38, 4, 2, '#593319', 1);
      px(ctx, 20, 42, 4, 2, '#593319', 1);
      px(ctx, 20, 46, 4, 2, '#593319', 1);
      // Trigger & guard hollow
      px(ctx, 28, 34, 7, 5, '#1d2229', 1);
      px(ctx, 30, 34, 2, 4, '#7d8c9c', 1);
      // Serrated rusted steel slide
      px(ctx, 15, 23, 35, 9, '#484f57', 1);
      px(ctx, 16, 23, 33, 3, '#8f99a3', 1);
      px(ctx, 32, 26, 11, 4, '#8c4c2a', 1); // rust stain
      px(ctx, 25, 24, 9, 4, '#24292e', 1);  // ejection port
      for (const sx of [17, 20, 23]) px(ctx, sx, 24, 1, 6, '#23282e', 1);
      // Front/rear sights & muzzle bore
      px(ctx, 16, 19, 3, 3, '#c7b897', 1);
      px(ctx, 47, 19, 3, 3, '#dce6f0', 1);
      px(ctx, 50, 24, 3, 6, '#21262b', 1);
      this.itemSprites.set('item_rust_pistol', c);
    }

    // Heavy Revolver (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 8, 31, 14, 23, '#101419', 1);  // walnut grip
      px(ctx, 16, 21, 19, 15, '#101419', 1); // frame + cylinder
      px(ctx, 34, 20, 26, 11, '#101419', 1); // heavy barrel
      px(ctx, 21, 35, 10, 8, '#101419', 1);  // trigger guard
      px(ctx, 12, 16, 6, 6, '#101419', 1);   // hammer spur
      // Curved walnut grip
      px(ctx, 10, 33, 10, 19, '#4f2c15', 1);
      px(ctx, 11, 34, 6, 16, '#874f28', 1);
      px(ctx, 13, 47, 4, 2, '#c99c47', 1); // brass butt rivet
      // Steel frame & brass fluted cylinder
      px(ctx, 17, 22, 17, 13, '#677685', 1);
      px(ctx, 18, 22, 15, 2, '#d1e0ed', 1);
      px(ctx, 20, 25, 11, 8, '#b88c38', 1);
      px(ctx, 20, 25, 11, 2, '#f5d47a', 1);
      px(ctx, 22, 28, 7, 2, '#694f1e', 1); // flute shadow
      px(ctx, 13, 18, 4, 4, '#c99c47', 1); // brass hammer
      // Long vented magnum barrel
      px(ctx, 35, 21, 24, 9, '#5e6d7a', 1);
      px(ctx, 35, 21, 24, 2, '#dce8f5', 1);
      px(ctx, 35, 27, 18, 3, '#3c4752', 1);
      px(ctx, 54, 17, 4, 4, '#dce8f5', 1); // blade front sight
      px(ctx, 23, 36, 6, 5, '#1d2229', 1);
      this.itemSprites.set('item_heavy_revolver', c);
    }

    // SMG (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 2, 27, 13, 9, '#101419', 1);   // folded wire stock
      px(ctx, 14, 22, 30, 14, '#101419', 1); // receiver body
      px(ctx, 43, 25, 17, 7, '#101419', 1);  // barrel shroud
      px(ctx, 17, 35, 8, 16, '#101419', 1);  // grip
      px(ctx, 30, 35, 9, 21, '#101419', 1);  // curved extended mag
      // Wire stock
      px(ctx, 3, 28, 11, 2, '#4a5561', 1);
      px(ctx, 3, 33, 11, 2, '#4a5561', 1);
      px(ctx, 3, 28, 2, 7, '#7d8fa1', 1);
      // Compact steel receiver & top rail
      px(ctx, 15, 23, 28, 12, '#343e47', 1);
      px(ctx, 16, 23, 26, 3, '#7b8c9e', 1);
      px(ctx, 21, 20, 15, 3, '#4c5966', 1); // Picatinny rail
      for (let rx = 22; rx < 35; rx += 3) px(ctx, rx, 20, 2, 1, '#b5c7d9', 1);
      // Perforated barrel & muzzle
      px(ctx, 44, 26, 15, 5, '#2b323b', 1);
      px(ctx, 44, 26, 15, 1, '#98a9ba', 1);
      for (const vx of [46, 50, 54]) px(ctx, vx, 28, 2, 2, '#14181d', 1);
      // Grip & ribbed curved mag
      px(ctx, 18, 36, 6, 14, '#242b33', 1);
      px(ctx, 31, 36, 6, 12, '#4b5563', 1);
      px(ctx, 33, 47, 6, 8, '#3b444f', 1);
      px(ctx, 32, 37, 2, 10, '#8293a6', 1);
      // Brass iron sight dot
      px(ctx, 38, 19, 3, 4, '#c99c47', 1);
      px(ctx, 39, 19, 1, 2, '#ffe599', 1);
      this.itemSprites.set('item_smg', c);
    }

    // Assault Rifle (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 1, 27, 15, 11, '#101419', 1);  // stock
      px(ctx, 15, 23, 25, 12, '#101419', 1); // receiver
      px(ctx, 39, 23, 12, 10, '#101419', 1); // wood handguard
      px(ctx, 50, 25, 13, 6, '#101419', 1);  // barrel + brake
      px(ctx, 18, 34, 8, 15, '#101419', 1);  // pistol grip
      px(ctx, 29, 34, 9, 21, '#101419', 1);  // curved AK mag
      // Wooden stock & handguard
      px(ctx, 2, 29, 13, 8, '#663c1d', 1);
      px(ctx, 3, 29, 11, 2, '#9e6234', 1);
      px(ctx, 2, 29, 2, 8, '#292f36', 1); // steel buttplate
      px(ctx, 40, 25, 10, 7, '#663c1d', 1);
      px(ctx, 40, 25, 10, 2, '#a66838', 1);
      // Stamped receiver, optic rail & rivets
      px(ctx, 16, 24, 23, 10, '#363f4a', 1);
      px(ctx, 17, 24, 21, 2, '#7d8fa1', 1);
      px(ctx, 21, 20, 14, 4, '#505f6e', 1); // rail
      px(ctx, 26, 27, 9, 3, '#c7d6e6', 1);  // bolt carrier
      px(ctx, 18, 31, 2, 2, '#9eb0c2', 1);
      px(ctx, 35, 31, 2, 2, '#9eb0c2', 1);
      // Gas tube, barrel & slant muzzle brake
      px(ctx, 51, 26, 10, 3, '#2d353e', 1);
      px(ctx, 51, 26, 10, 1, '#9cb0c4', 1);
      px(ctx, 59, 23, 3, 7, '#1d2229', 1);
      px(ctx, 56, 21, 2, 5, '#8fa3b8', 1); // front sight post
      // Pistol grip & ribbed curved steel magazine
      px(ctx, 19, 35, 6, 13, '#332419', 1);
      px(ctx, 30, 35, 6, 11, '#4c5763', 1);
      px(ctx, 32, 45, 6, 9, '#39424d', 1);
      px(ctx, 31, 36, 2, 9, '#8596a8', 1);
      for (const my of [39, 43, 47]) px(ctx, 31, my, 5, 1, '#22282f', 1);
      this.itemSprites.set('item_assault_rifle', c);
    }

    // Satchel Charge (native 64x64 detailed burlap explosives bundle)
    {
      const [c, ctx] = makeCanvas(64, 64);
      // Dynamite sticks tucked behind top flap
      for (const sx of [19, 28, 37]) {
        px(ctx, sx, 16, 8, 16, '#141210', 1);
        px(ctx, sx + 1, 17, 6, 14, '#b83228', 1);
        px(ctx, sx + 2, 17, 2, 14, '#e65b4e', 1);
      }
      // Burlap pouch body & fold flap
      px(ctx, 10, 24, 44, 30, '#14100d', 1);
      px(ctx, 12, 26, 40, 26, '#704d2f', 1);
      px(ctx, 14, 27, 36, 16, '#966b45', 1);
      px(ctx, 14, 27, 36, 4, '#bd8e60', 1);
      // Stitched vertical leather straps & hemp rope belt
      for (const sx of [20, 40]) {
        px(ctx, sx, 25, 5, 28, '#3d2616', 1);
        px(ctx, sx + 1, 26, 2, 26, '#5c3b24', 1);
      }
      px(ctx, 12, 39, 40, 4, '#cfa96e', 1);
      px(ctx, 12, 39, 40, 1, '#f2d59b', 1);
      // Twisting fuse & glowing ember spark
      ctx.strokeStyle = '#382f27';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(32, 17);
      ctx.quadraticCurveTo(34, 8, 43, 8);
      ctx.stroke();
      ctx.strokeStyle = '#c9b38b';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      px(ctx, 41, 5, 7, 7, '#ff6d1c', 1);
      px(ctx, 43, 6, 4, 4, '#ffe14d', 1);
      px(ctx, 44, 7, 2, 2, '#ffffff', 1);
      this.itemSprites.set('item_satchel_charge', c);
    }

    // C4 Explosive Charge (native 64x64 tactical demolition pack)
    {
      const [c, ctx] = makeCanvas(64, 64);
      // Braided wires looping out top
      px(ctx, 18, 9, 3, 12, '#d9a441', 1);
      px(ctx, 42, 9, 3, 12, '#c93c32', 1);
      px(ctx, 22, 12, 20, 4, '#1a2026', 1);
      // Olive plastic-explosive block
      px(ctx, 10, 18, 44, 36, '#101518', 1);
      px(ctx, 12, 20, 40, 32, '#3d4a3a', 1);
      px(ctx, 14, 21, 36, 12, '#5a6b54', 1);
      px(ctx, 14, 21, 36, 3, '#7e9476', 1);
      // Heavy duct tape cross-straps
      px(ctx, 12, 26, 40, 5, '#21262b', 1);
      px(ctx, 12, 41, 40, 5, '#21262b', 1);
      px(ctx, 12, 26, 40, 1, '#4b5561', 1);
      // Digital detonator timer module
      px(ctx, 21, 23, 22, 25, '#171c22', 1);
      px(ctx, 23, 25, 18, 21, '#2b333d', 1);
      px(ctx, 25, 27, 14, 8, '#0f1c16', 1); // LCD screen
      px(ctx, 27, 29, 3, 4, '#54f09d', 1);
      px(ctx, 32, 29, 5, 4, '#54f09d', 1);
      // Blinking crimson armed LED + keypad dots
      px(ctx, 25, 38, 6, 6, '#e62e25', 1);
      px(ctx, 26, 39, 3, 3, '#ffb8b3', 1);
      for (const kx of [34, 38]) {
        px(ctx, kx, 38, 2, 2, '#95a5b5', 1);
        px(ctx, kx, 42, 2, 2, '#95a5b5', 1);
      }
      this.itemSprites.set('item_c4_charge', c);
    }

    // Fletched Arrow (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      // Wood shaft outline + grain highlight
      for (let i = 0; i < 38; i++) {
        const sx = 12 + i;
        const sy = 50 - i;
        px(ctx, sx - 2, sy - 2, 5, 5, '#14100d', 1);
      }
      for (let i = 0; i < 38; i++) {
        const sx = 12 + i;
        const sy = 50 - i;
        px(ctx, sx - 1, sy - 1, 3, 3, '#7d502b', 1);
        px(ctx, sx, sy - 1, 1, 1, '#c98e57', 1);
      }
      // Red/white feather fletching at tail
      px(ctx, 7, 45, 11, 12, '#14100d', 1);
      px(ctx, 8, 46, 7, 5, '#c93832', 1);
      px(ctx, 13, 50, 5, 6, '#c93832', 1);
      px(ctx, 9, 47, 4, 2, '#f07167', 1);
      px(ctx, 7, 52, 4, 4, '#f2e8d5', 1);
      // Sinew collar & honed flint/steel broadhead
      px(ctx, 43, 15, 5, 5, '#d6b478', 1);
      ctx.fillStyle = '#11161c';
      ctx.beginPath();
      ctx.moveTo(57, 7);
      ctx.lineTo(52, 22);
      ctx.lineTo(43, 19);
      ctx.lineTo(42, 10);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#8fa1b3';
      ctx.beginPath();
      ctx.moveTo(55, 9);
      ctx.lineTo(50, 20);
      ctx.lineTo(45, 17);
      ctx.lineTo(44, 11);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#eef7ff';
      ctx.beginPath();
      ctx.moveTo(55, 9);
      ctx.lineTo(49, 17);
      ctx.lineTo(44, 11);
      ctx.closePath();
      ctx.fill();
      this.itemSprites.set('item_arrow', c);
    }

    // Brass Round (native 64x64 twin high-detail rifle cartridges)
    {
      const [c, ctx] = makeCanvas(64, 64);
      const drawCartridge = (ox: number, oy: number) => {
        px(ctx, ox - 2, oy + 14, 16, 26, '#14120e', 1);
        px(ctx, ox, oy, 12, 16, '#14120e', 1);
        // Rimmed brass casing
        px(ctx, ox - 1, oy + 34, 14, 4, '#9c7222', 1);
        px(ctx, ox, oy + 16, 12, 18, '#b8882c', 1);
        px(ctx, ox + 2, oy + 16, 5, 18, '#f0c55b', 1);
        px(ctx, ox + 3, oy + 17, 2, 16, '#fff0a6', 1);
        // Crimp neck & copper-jacketed spire tip
        px(ctx, ox + 1, oy + 13, 10, 4, '#8c651d', 1);
        px(ctx, ox + 2, oy + 4, 8, 10, '#a85a32', 1);
        px(ctx, ox + 3, oy + 4, 3, 9, '#eb9260', 1);
        px(ctx, ox + 4, oy + 1, 4, 4, '#e6b89c', 1);
      };
      drawCartridge(16, 16);
      drawCartridge(34, 10);
      this.itemSprites.set('item_bullet', c);
    }

    // Timber Log (native 64x64 stacked cut lumber with heartwood rings)
    {
      const [c, ctx] = makeCanvas(64, 64);
      const drawLog = (x: number, y: number, w: number, h: number) => {
        px(ctx, x - 2, y - 2, w + 4, h + 4, '#140e0a', 1);
        px(ctx, x, y, w, h, '#59361d', 1);
        px(ctx, x, y, w - 6, 4, '#a67042', 1);
        px(ctx, x + 2, y + 4, w - 8, h - 7, '#7d4d2a', 1);
        // Bark furrows
        for (let bx = x + 4; bx < x + w - 14; bx += 6) {
          px(ctx, bx, y + 5, 4, 2, '#422613', 1);
          px(ctx, bx + 2, y + 10, 5, 2, '#422613', 1);
        }
        // Cut heartwood face on right end
        px(ctx, x + w - 13, y + 1, 12, h - 2, '#cfa472', 1);
        px(ctx, x + w - 11, y + 3, 8, h - 6, '#e6c396', 1);
        px(ctx, x + w - 9, y + Math.floor(h / 2) - 2, 4, 4, '#8c5a32', 1);
      };
      drawLog(12, 16, 40, 15);
      drawLog(8, 32, 44, 16);
      this.itemSprites.set('item_wood', c);
    }

    // Crisp Isometric-Beveled 3D Cube Block Icons (native 64x64)
    const drawBlockIcon64 = (key: string, tile: TileId) => {
      const [c, ctx] = makeCanvas(64, 64);
      const spr = this.getTileSprite(tile, 0);
      if (spr) {
        ctx.imageSmoothingEnabled = false;
        // Drop contour
        px(ctx, 7, 7, 50, 50, '#10141a', 1);
        // Crisp 46x46 textured block face
        ctx.drawImage(spr, 9, 9, 46, 46);
        // Top highlight edge & bottom-right bevel shadow
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(9, 9, 46, 4);
        ctx.fillRect(9, 9, 4, 46);
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fillRect(9, 51, 46, 4);
        ctx.fillRect(51, 9, 4, 46);
      }
      this.itemSprites.set(key, c);
    };
    drawBlockIcon64('item_dirt', TileId.Dirt);
    drawBlockIcon64('item_stone', TileId.Stone);
    drawBlockIcon64('item_sand', TileId.Sand);
    drawBlockIcon64('item_snow', TileId.Snow);
    drawBlockIcon64('item_ice', TileId.Ice);

    // Rich Faceted Ore & Mineral Nuggets (native 64x64)
    const drawOreChunk64 = (key: string, rockDark: string, rockMid: string, rockHi: string, veinDark: string, veinMid: string, veinHi: string) => {
      const [c, ctx] = makeCanvas(64, 64);
      // Polygonal craggy mineral boulder
      const poly: Array<[number, number]> = [
        [20, 12], [38, 10], [50, 20], [53, 37], [44, 51], [22, 53], [11, 41], [12, 23],
      ];
      ctx.fillStyle = '#11151b';
      ctx.beginPath();
      poly.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x - 1, y - 1) : ctx.lineTo(x + (x > 32 ? 2 : -2), y + (y > 32 ? 2 : -2))));
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = rockDark;
      ctx.beginPath();
      poly.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.closePath();
      ctx.fill();

      // Sunlit upper-left rock facets
      ctx.fillStyle = rockMid;
      ctx.beginPath();
      ctx.moveTo(20, 14);
      ctx.lineTo(38, 12);
      ctx.lineTo(44, 27);
      ctx.lineTo(29, 39);
      ctx.lineTo(14, 34);
      ctx.lineTo(14, 23);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = rockHi;
      ctx.beginPath();
      ctx.moveTo(21, 15);
      ctx.lineTo(36, 13);
      ctx.lineTo(30, 23);
      ctx.lineTo(16, 25);
      ctx.closePath();
      ctx.fill();

      // Embedded metallic/mineral nuggets & sparkling highlights
      const seams: Array<[number, number, number, number]> = [
        [22, 20, 10, 8], [35, 25, 11, 9], [19, 35, 11, 8], [32, 39, 9, 7],
      ];
      for (const [sx, sy, sw, sh] of seams) {
        px(ctx, sx, sy, sw, sh, veinDark, 1);
        px(ctx, sx + 1, sy + 1, sw - 2, sh - 2, veinMid, 1);
        px(ctx, sx + 2, sy + 1, Math.max(2, sw - 5), 2, veinHi, 1);
      }
      this.itemSprites.set(key, c);
    };
    drawOreChunk64('item_coal', '#14161a', '#242930', '#3d4552', '#0b0d10', '#1c2026', '#616c7d');
    drawOreChunk64('item_copper_ore', '#444e57', '#677480', '#92a1b0', '#7a3519', '#cf6e3a', '#ffc18c');
    drawOreChunk64('item_iron_ore', '#404a54', '#63717d', '#8c9ba8', '#526273', '#9db0c4', '#eef7ff');
    drawOreChunk64('item_gold_ore', '#444c57', '#687380', '#919fae', '#8a590d', '#ebae28', '#fff59e');
    drawOreChunk64('item_sulfur', '#4a4536', '#6e674f', '#948b6d', '#9e8211', '#edd22b', '#fffb9c');

    // Aether Crystal Cluster (native 64x64 faceted translucent crystals)
    {
      const [c, ctx] = makeCanvas(64, 64);
      const drawPrism = (cx: number, topY: number, w: number, h: number, tilt: number) => {
        ctx.fillStyle = '#0d222e';
        ctx.beginPath();
        ctx.moveTo(cx + tilt, topY - 2);
        ctx.lineTo(cx + w / 2 + 2, topY + 12);
        ctx.lineTo(cx + w / 2 + 2, topY + h + 2);
        ctx.lineTo(cx - w / 2 - 2, topY + h + 2);
        ctx.lineTo(cx - w / 2 - 2, topY + 12);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#187d9c';
        ctx.beginPath();
        ctx.moveTo(cx + tilt, topY);
        ctx.lineTo(cx + w / 2, topY + 12);
        ctx.lineTo(cx + w / 2, topY + h);
        ctx.lineTo(cx - w / 2, topY + h);
        ctx.lineTo(cx - w / 2, topY + 12);
        ctx.closePath();
        ctx.fill();

        // Lit left facet
        ctx.fillStyle = '#4ad7f5';
        ctx.beginPath();
        ctx.moveTo(cx + tilt, topY);
        ctx.lineTo(cx + 1, topY + 14);
        ctx.lineTo(cx - 1, topY + h);
        ctx.lineTo(cx - w / 2, topY + h);
        ctx.lineTo(cx - w / 2, topY + 12);
        ctx.closePath();
        ctx.fill();

        // Specular edge & sparkle
        ctx.fillStyle = '#e0feff';
        ctx.beginPath();
        ctx.moveTo(cx + tilt, topY);
        ctx.lineTo(cx - w / 2 + 3, topY + 14);
        ctx.lineTo(cx - w / 2 + 1, topY + 12);
        ctx.closePath();
        ctx.fill();
      };
      drawPrism(21, 22, 14, 30, -2);
      drawPrism(44, 24, 14, 28, 2);
      drawPrism(32, 9, 18, 45, 0);
      px(ctx, 29, 18, 3, 22, '#ffffff', 1);
      this.itemSprites.set('item_crystal_shard', c);
    }

    // Iron Ingot (native 64x64 forged trapezoidal bar)
    {
      const [c, ctx] = makeCanvas(64, 64);
      ctx.fillStyle = '#11161c';
      ctx.beginPath();
      ctx.moveTo(16, 20);
      ctx.lineTo(48, 20);
      ctx.lineTo(57, 39);
      ctx.lineTo(52, 48);
      ctx.lineTo(12, 48);
      ctx.lineTo(7, 39);
      ctx.closePath();
      ctx.fill();

      // Side bevel shadow
      ctx.fillStyle = '#475361';
      ctx.beginPath();
      ctx.moveTo(9, 39);
      ctx.lineTo(55, 39);
      ctx.lineTo(50, 46);
      ctx.lineTo(14, 46);
      ctx.closePath();
      ctx.fill();

      // Upper trapezoid body
      ctx.fillStyle = '#7e90a3';
      ctx.beginPath();
      ctx.moveTo(18, 22);
      ctx.lineTo(46, 22);
      ctx.lineTo(54, 39);
      ctx.lineTo(10, 39);
      ctx.closePath();
      ctx.fill();

      // Sunlit top plane & anvil stamp groove
      ctx.fillStyle = '#cedbe8';
      ctx.beginPath();
      ctx.moveTo(19, 22);
      ctx.lineTo(45, 22);
      ctx.lineTo(49, 29);
      ctx.lineTo(15, 29);
      ctx.closePath();
      ctx.fill();
      px(ctx, 19, 23, 26, 2, '#f5faff', 1);
      px(ctx, 25, 31, 14, 4, '#5a6978', 1);
      this.itemSprites.set('item_iron_ingot', c);
    }

    // Kiln Brick (native 64x64 fired masonry brick)
    {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 8, 20, 48, 26, '#140c0a', 1);
      px(ctx, 10, 28, 44, 16, '#752f20', 1); // side face
      px(ctx, 10, 22, 44, 14, '#b8543d', 1); // top face
      px(ctx, 12, 23, 40, 4, '#de7f68', 1); // highlight
      // Recessed frog indents
      px(ctx, 17, 27, 12, 5, '#8a3927', 1);
      px(ctx, 35, 27, 12, 5, '#8a3927', 1);
      px(ctx, 12, 36, 40, 2, '#5c2317', 1);
      this.itemSprites.set('item_brick', c);
    }

    // Tanned Hide / Leather (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      ctx.fillStyle = '#170f09';
      ctx.beginPath();
      ctx.moveTo(14, 12);
      ctx.lineTo(27, 16);
      ctx.lineTo(38, 15);
      ctx.lineTo(50, 11);
      ctx.lineTo(53, 25);
      ctx.lineTo(48, 36);
      ctx.lineTo(52, 50);
      ctx.lineTo(38, 47);
      ctx.lineTo(26, 48);
      ctx.lineTo(12, 51);
      ctx.lineTo(16, 36);
      ctx.lineTo(11, 24);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#6e4222';
      ctx.beginPath();
      ctx.moveTo(16, 15);
      ctx.lineTo(27, 18);
      ctx.lineTo(38, 17);
      ctx.lineTo(48, 14);
      ctx.lineTo(50, 25);
      ctx.lineTo(46, 36);
      ctx.lineTo(49, 48);
      ctx.lineTo(38, 45);
      ctx.lineTo(26, 46);
      ctx.lineTo(15, 48);
      ctx.lineTo(18, 36);
      ctx.lineTo(14, 24);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#9c6234';
      ctx.fillRect(19, 20, 26, 23);
      ctx.fillStyle = '#c48652';
      ctx.fillRect(21, 21, 18, 6);
      // Stitched lacing holes
      for (const py of [22, 29, 36, 42]) {
        px(ctx, 18, py, 2, 2, '#d9b589', 1);
        px(ctx, 44, py, 2, 2, '#d9b589', 1);
      }
      this.itemSprites.set('item_leather', c);
    }

    // Salvaged Metal Scrap (native 64x64 plate + cogwheel + copper coil + hex nut)
    {
      const [c, ctx] = makeCanvas(64, 64);
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = '#14181e';
      ctx.beginPath();
      ctx.roundRect(6, 24, 52, 30, 6);
      ctx.fill();

      ctx.fillStyle = '#53606e';
      ctx.beginPath();
      ctx.moveTo(8, 42);
      ctx.lineTo(26, 26);
      ctx.lineTo(56, 30);
      ctx.lineTo(52, 52);
      ctx.lineTo(12, 52);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#1c232b';
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.fillStyle = '#a4b8cc';
      ctx.beginPath();
      ctx.moveTo(14, 40);
      ctx.lineTo(28, 30);
      ctx.lineTo(50, 32);
      ctx.lineTo(46, 36);
      ctx.lineTo(24, 36);
      ctx.closePath();
      ctx.fill();

      // Rust patch & rivets
      px(ctx, 38, 42, 10, 7, '#9c4e2a', 1);
      px(ctx, 40, 44, 5, 3, '#c97142', 1);
      for (const [rx, ry] of [[16, 46], [28, 46], [48, 36]]) {
        px(ctx, rx, ry, 4, 4, '#1b2026', 1);
        px(ctx, rx + 1, ry + 1, 2, 2, '#e3eef8', 1);
      }

      // Detailed golden-bronze toothed cogwheel
      const gx = 24, gy = 26;
      ctx.fillStyle = '#1b140d';
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        px(ctx, Math.round(gx + Math.cos(a) * 13 - 3), Math.round(gy + Math.sin(a) * 13 - 3), 6, 6, '#1b140d', 1);
      }
      ctx.beginPath();
      ctx.arc(gx, gy, 12.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ba7f3a';
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        px(ctx, Math.round(gx + Math.cos(a) * 11.5 - 2), Math.round(gy + Math.sin(a) * 11.5 - 2), 4, 4, '#ba7f3a', 1);
      }
      ctx.beginPath();
      ctx.arc(gx, gy, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#f5d284';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(gx, gy, 7.2, Math.PI * 1.05, Math.PI * 1.85);
      ctx.stroke();
      ctx.fillStyle = '#1b2026';
      ctx.beginPath();
      ctx.arc(gx, gy, 4, 0, Math.PI * 2);
      ctx.fill();

      // Coiled copper wire & steel hex nut
      ctx.strokeStyle = '#241209';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(38, 24);
      ctx.bezierCurveTo(44, 10, 54, 12, 50, 26);
      ctx.stroke();
      ctx.strokeStyle = '#de7b40';
      ctx.lineWidth = 3.2;
      ctx.stroke();

      ctx.fillStyle = '#1b2026';
      ctx.beginPath();
      ctx.arc(42, 28, 8.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#8fa3b5';
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const hx = 42 + Math.cos(a) * 6.8;
        const hy = 28 + Math.sin(a) * 6.8;
        if (i === 0) ctx.moveTo(hx, hy);
        else ctx.lineTo(hx, hy);
      }
      ctx.closePath();
      ctx.fill();
      px(ctx, 38, 23, 6, 2, '#eef7ff', 1);
      px(ctx, 40, 26, 4, 4, '#1b2026', 1);
      this.itemSprites.set('item_scrap', c);
    }

    // Woven Cloth (native 64x64 folded linen stacks with weave texture)
    {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 10, 14, 44, 38, '#171410', 1);
      // Lower folded layers
      px(ctx, 12, 34, 40, 16, '#756957', 1);
      px(ctx, 12, 24, 40, 13, '#b5a68c', 1);
      // Top folded bolt
      px(ctx, 14, 16, 36, 14, '#e3d7bf', 1);
      px(ctx, 16, 18, 32, 6, '#faf2e1', 1);
      // Fold creases & linen weave lines
      px(ctx, 12, 31, 40, 3, '#8f816c', 1);
      px(ctx, 12, 41, 40, 3, '#574e40', 1);
      for (let wx = 18; wx < 48; wx += 4) {
        px(ctx, wx, 20, 2, 7, '#d1c3a9', 1);
      }
      this.itemSprites.set('item_cloth', c);
    }

    // Forest Berries (native 64x64 plump cluster with leafy sprig)
    {
      const [c, ctx] = makeCanvas(64, 64);
      // Serrated leaves behind
      px(ctx, 20, 10, 24, 14, '#142412', 1);
      px(ctx, 22, 12, 10, 10, '#448735', 1);
      px(ctx, 32, 11, 10, 10, '#5aa847', 1);
      px(ctx, 24, 13, 6, 4, '#88d66b', 1);
      const drawBerry = (bx: number, by: number, r: number, body: string, hi: string) => {
        ctx.fillStyle = '#1f080d';
        ctx.beginPath();
        ctx.arc(bx, by, r + 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = body;
        ctx.beginPath();
        ctx.arc(bx, by, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = hi;
        ctx.beginPath();
        ctx.arc(bx - r * 0.32, by - r * 0.32, r * 0.32, 0, Math.PI * 2);
        ctx.fill();
      };
      drawBerry(22, 34, 11, '#b5223e', '#ff8aa0');
      drawBerry(41, 36, 11, '#cf2948', '#ffa1b3');
      drawBerry(31, 28, 11, '#df3555', '#ffd1da');
      this.itemSprites.set('item_berries', c);
    }

    // Roast Ration / Cooked Meat (native 64x64 seared haunch on bone)
    {
      const [c, ctx] = makeCanvas(64, 64);
      // Protruding marrow bone
      px(ctx, 40, 34, 16, 15, '#171310', 1);
      px(ctx, 41, 36, 12, 10, '#e3e8ed', 1);
      px(ctx, 48, 42, 6, 6, '#cfd6de', 1);
      // Rich roasted meat haunch
      ctx.fillStyle = '#170d08';
      ctx.beginPath();
      ctx.ellipse(29, 31, 20, 17, -0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#693218';
      ctx.beginPath();
      ctx.ellipse(29, 31, 18, 15, -0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#a85126';
      ctx.beginPath();
      ctx.ellipse(28, 29, 14, 11, -0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#de834d';
      ctx.beginPath();
      ctx.ellipse(25, 25, 8, 5, -0.25, 0, Math.PI * 2);
      ctx.fill();
      // Charred grill stripes
      for (const gx of [20, 27, 34]) px(ctx, gx, 22, 3, 16, '#421d0c', 1);
      this.itemSprites.set('item_cooked_meat', c);
    }

    // Spring Water Flask (native 64x64 canteen with water core & cork)
    {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 25, 7, 14, 9, '#140f0a', 1);
      px(ctx, 27, 9, 10, 6, '#966134', 1); // cork
      px(ctx, 22, 14, 20, 9, '#14191f', 1);
      px(ctx, 24, 16, 16, 6, '#627382', 1); // steel neck collar
      // Rounded flask glass body
      ctx.fillStyle = '#121922';
      ctx.beginPath();
      ctx.roundRect(14, 22, 36, 33, 10);
      ctx.fill();
      ctx.fillStyle = '#257cb5';
      ctx.beginPath();
      ctx.roundRect(16, 24, 32, 29, 8);
      ctx.fill();
      ctx.fillStyle = '#52b8eb';
      ctx.beginPath();
      ctx.roundRect(18, 26, 24, 22, 6);
      ctx.fill();
      // Water meniscus & specular sheen
      px(ctx, 18, 29, 28, 3, '#9ce4ff', 1);
      px(ctx, 20, 30, 6, 14, '#dbf7ff', 1);
      // Leather harness strap
      px(ctx, 14, 38, 36, 5, '#59371d', 1);
      px(ctx, 29, 37, 6, 7, '#cfa042', 1);
      this.itemSprites.set('item_water_flask', c);
    }

    // Field Medkit (native 64x64 stitched kit with crimson cross & latches)
    {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 22, 10, 20, 8, '#161b21', 1); // handle
      px(ctx, 25, 12, 14, 4, '#5a6875', 1);
      px(ctx, 8, 16, 48, 38, '#161b21', 1);
      px(ctx, 10, 18, 44, 34, '#cfd6de', 1);
      px(ctx, 12, 20, 40, 28, '#f5f7fa', 1);
      px(ctx, 12, 46, 40, 4, '#9aa6b5', 1);
      // Metal latches
      px(ctx, 15, 18, 6, 6, '#cfa042', 1);
      px(ctx, 43, 18, 6, 6, '#cfa042', 1);
      // Crisp crimson medical cross
      px(ctx, 28, 24, 8, 22, '#cf2f2f', 1);
      px(ctx, 21, 31, 22, 8, '#cf2f2f', 1);
      px(ctx, 29, 25, 3, 20, '#f25757', 1);
      px(ctx, 22, 32, 20, 3, '#f25757', 1);
      this.itemSprites.set('item_medkit', c);
    }

    // Gunpowder (native 64x64 dark granular mound in iron dish)
    {
      const [c, ctx] = makeCanvas(64, 64);
      // Iron bowl base
      px(ctx, 10, 39, 44, 14, '#14181f', 1);
      px(ctx, 12, 41, 40, 10, '#46525e', 1);
      px(ctx, 14, 41, 36, 3, '#8899ab', 1);
      // Mound of fine charcoal powder
      ctx.fillStyle = '#12151a';
      ctx.beginPath();
      ctx.moveTo(12, 41);
      ctx.lineTo(24, 21);
      ctx.lineTo(40, 21);
      ctx.lineTo(52, 41);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#2b303a';
      ctx.beginPath();
      ctx.moveTo(15, 40);
      ctx.lineTo(26, 23);
      ctx.lineTo(38, 23);
      ctx.lineTo(49, 40);
      ctx.closePath();
      ctx.fill();
      px(ctx, 25, 25, 14, 8, '#3f4654', 1);
      // Granular sulfur & saltpetre flecks
      for (const [gx, gy, col] of [
        [28, 27, '#ebd442'], [34, 31, '#cbd5e1'], [22, 35, '#ebd442'],
        [31, 35, '#647082'], [39, 36, '#ebd442'], [26, 32, '#cbd5e1'],
      ] as Array<[number, number, string]>) {
        px(ctx, gx, gy, 2, 2, col, 1);
      }
      this.itemSprites.set('item_gunpowder', c);
    }

    // Plant Fiber (native 64x64 twine-bound bundle of leafy reeds)
    {
      const [c, ctx] = makeCanvas(64, 64);
      const stalks: Array<[number, string, string]> = [
        [16, '#4b7332', '#70a84b'], [25, '#59873c', '#82bf58'],
        [34, '#4b7332', '#76b04f'], [43, '#3f6129', '#679c43'],
      ];
      for (const [sx, dark, hi] of stalks) {
        px(ctx, sx - 1, 13, 8, 40, '#141c10', 1);
        px(ctx, sx, 14, 6, 38, dark, 1);
        px(ctx, sx + 1, 14, 3, 36, hi, 1);
      }
      px(ctx, 12, 32, 40, 7, '#1c150c', 1);
      px(ctx, 13, 33, 38, 5, '#c4a162', 1);
      px(ctx, 13, 33, 38, 2, '#f0d295', 1);
      this.itemSprites.set('item_fiber', c);
    }

    // Raw Meat (native 64x64 fresh marbled cut on bone)
    {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 40, 34, 16, 15, '#171310', 1);
      px(ctx, 41, 36, 12, 10, '#eef2f5', 1);
      ctx.fillStyle = '#240c0c';
      ctx.beginPath();
      ctx.ellipse(29, 31, 20, 17, -0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#992222';
      ctx.beginPath();
      ctx.ellipse(29, 31, 18, 15, -0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#cf3f3f';
      ctx.beginPath();
      ctx.ellipse(28, 29, 14, 11, -0.25, 0, Math.PI * 2);
      ctx.fill();
      // Cream fat marbling streaks
      px(ctx, 21, 23, 8, 3, '#f7cfcf', 1);
      px(ctx, 27, 30, 10, 3, '#f7cfcf', 1);
      this.itemSprites.set('item_raw_meat', c);
    }

    // Wheat Seeds (native 64x64 plump golden kernels)
    {
      const [c, ctx] = makeCanvas(64, 64);
      const drawSeed = (sx: number, sy: number, ang: number) => {
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(ang);
        ctx.fillStyle = '#1f170b';
        ctx.beginPath();
        ctx.ellipse(0, 0, 8, 11, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#cfa744';
        ctx.beginPath();
        ctx.ellipse(0, 0, 6.5, 9.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f5d976';
        ctx.beginPath();
        ctx.ellipse(-2, -2, 3, 6, 0, 0, Math.PI * 2);
        ctx.fill();
        px(ctx, 0, -6, 1, 12, '#8c6a1f', 1);
        ctx.restore();
      };
      drawSeed(21, 37, -0.4);
      drawSeed(41, 39, 0.35);
      drawSeed(32, 24, 0.1);
      this.itemSprites.set('item_wheat_seed', c);
    }

    // Golden Wheat Sheaf (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      for (let i = 0; i < 32; i++) {
        const sx = 13 + i;
        const sy = 50 - i;
        px(ctx, sx - 1, sy - 1, 5, 5, '#1c150a', 1);
        px(ctx, sx, sy, 3, 3, '#c4982b', 1);
      }
      // Plump golden wheat kernels at top-right head
      for (const [kx, ky] of [
        [36, 18], [41, 14], [46, 10], [42, 22], [47, 18], [50, 14],
      ] as Array<[number, number]>) {
        px(ctx, kx - 1, ky - 1, 8, 8, '#1c150a', 1);
        px(ctx, kx, ky, 6, 6, '#e8be43', 1);
        px(ctx, kx + 1, ky + 1, 3, 3, '#fff09e', 1);
      }
      px(ctx, 21, 36, 9, 9, '#965826', 1);
      this.itemSprites.set('item_wheat', c);
    }

    // Camp Bread (native 64x64 scored artisan hearth loaf)
    {
      const [c, ctx] = makeCanvas(64, 64);
      ctx.fillStyle = '#1c1008';
      ctx.beginPath();
      ctx.roundRect(8, 20, 48, 28, 12);
      ctx.fill();
      ctx.fillStyle = '#854a1c';
      ctx.beginPath();
      ctx.roundRect(10, 22, 44, 24, 10);
      ctx.fill();
      ctx.fillStyle = '#c27934';
      ctx.beginPath();
      ctx.roundRect(12, 22, 40, 17, 9);
      ctx.fill();
      ctx.fillStyle = '#ebaf63';
      ctx.beginPath();
      ctx.roundRect(15, 24, 34, 8, 5);
      ctx.fill();
      // Diagonal baker slashes
      for (const sx of [20, 30, 40]) {
        px(ctx, sx, 25, 4, 9, '#6e3b14', 1);
        px(ctx, sx + 1, 25, 2, 7, '#f5d293', 1);
      }
      this.itemSprites.set('item_bread', c);
    }
    // Spear (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      for (let i = 0; i < 42; i++) {
        const sx = 6 + i;
        const sy = 56 - i;
        px(ctx, sx - 2, sy - 2, 6, 6, '#14100d', 1);
      }
      for (let i = 0; i < 42; i++) {
        const sx = 6 + i;
        const sy = 56 - i;
        px(ctx, sx - 1, sy - 1, 4, 4, '#5e3a1f', 1);
        px(ctx, sx, sy - 1, 2, 2, '#a36b3d', 1);
      }
      // Hemp lashing wrap + forged leaf spearhead
      px(ctx, 42, 16, 7, 7, '#c9a66b', 1);
      px(ctx, 43, 17, 5, 2, '#f0d8a8', 1);
      ctx.fillStyle = '#11161c';
      ctx.beginPath();
      ctx.moveTo(58, 6);
      ctx.lineTo(54, 21);
      ctx.lineTo(44, 19);
      ctx.lineTo(43, 10);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#7e8f9e';
      ctx.beginPath();
      ctx.moveTo(56, 8);
      ctx.lineTo(52, 19);
      ctx.lineTo(46, 17);
      ctx.lineTo(45, 11);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#eef6ff';
      ctx.beginPath();
      ctx.moveTo(56, 8);
      ctx.lineTo(50, 16);
      ctx.lineTo(45, 11);
      ctx.closePath();
      ctx.fill();
      this.itemSprites.set('item_wood_spear', c);
    }

    // Trench Shotgun (native 64x64)
    {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 2, 32, 16, 11, '#101419', 1);  // walnut stock
      px(ctx, 16, 26, 18, 12, '#101419', 1); // receiver
      px(ctx, 33, 25, 28, 8, '#101419', 1);  // barrel + mag tube
      px(ctx, 33, 33, 16, 7, '#101419', 1);  // ribbed pump foregrip
      // Walnut buttstock
      px(ctx, 3, 34, 14, 8, '#663a1c', 1);
      px(ctx, 4, 34, 12, 2, '#a86634', 1);
      px(ctx, 3, 34, 2, 8, '#20262c', 1);
      // Brushed receiver + shell port
      px(ctx, 17, 27, 16, 9, '#3e4752', 1);
      px(ctx, 18, 27, 14, 2, '#8fa1b3', 1);
      px(ctx, 23, 29, 7, 4, '#242b33', 1);
      px(ctx, 24, 30, 5, 2, '#c94338', 1); // visible red shotgun shell
      // Heavy barrel, lower tube & brass bead sight
      px(ctx, 34, 26, 26, 3, '#2d353e', 1);
      px(ctx, 34, 26, 26, 1, '#b5c7d9', 1);
      px(ctx, 34, 30, 22, 2, '#4a5561', 1);
      px(ctx, 57, 23, 2, 3, '#e6b83c', 1);
      // Ribbed wooden pump handle
      px(ctx, 34, 34, 14, 5, '#693c1e', 1);
      px(ctx, 35, 34, 12, 2, '#a86634', 1);
      for (const rx of [36, 39, 42, 45]) px(ctx, rx, 35, 1, 3, '#3b200e', 1);
      this.itemSprites.set('item_shotgun', c);
    }

    // Armor pieces (native 64x64 articulated plate & stitched leather)
    const drawHelm64 = (key: string, dark: string, main: string, hi: string, trim: string) => {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 12, 11, 40, 39, '#12161c', 1);
      px(ctx, 14, 13, 36, 35, dark, 1);
      px(ctx, 16, 14, 32, 22, main, 1);
      px(ctx, 18, 14, 28, 7, hi, 1);
      // Cheek guards & visor slit
      px(ctx, 20, 30, 24, 12, '#101419', 1);
      px(ctx, 30, 26, 4, 20, main, 1); // nasal bar
      px(ctx, 31, 26, 2, 18, hi, 1);
      px(ctx, 14, 27, 36, 3, trim, 1); // brow band + rivets
      px(ctx, 18, 28, 2, 2, '#fff0b3', 1);
      px(ctx, 44, 28, 2, 2, '#fff0b3', 1);
      this.itemSprites.set(key, c);
    };
    const drawChest64 = (key: string, dark: string, main: string, hi: string, trim: string, coreGlow?: string) => {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 8, 12, 48, 42, '#12161c', 1);
      // Pauldrons / shoulders
      px(ctx, 10, 14, 12, 18, dark, 1);
      px(ctx, 42, 14, 12, 18, dark, 1);
      px(ctx, 11, 15, 10, 8, main, 1);
      px(ctx, 43, 15, 10, 8, main, 1);
      px(ctx, 12, 15, 8, 3, hi, 1);
      px(ctx, 44, 15, 8, 3, hi, 1);
      // Cuirass chest body + neck cutout
      px(ctx, 16, 14, 32, 38, dark, 1);
      px(ctx, 18, 16, 28, 34, main, 1);
      px(ctx, 24, 13, 16, 7, '#12161c', 1);
      px(ctx, 20, 18, 24, 8, hi, 1);
      // Waist belt & buckle
      px(ctx, 16, 38, 32, 6, trim, 1);
      px(ctx, 28, 37, 8, 8, '#d9a441', 1);
      px(ctx, 30, 39, 4, 4, '#fff0a6', 1);
      if (coreGlow) {
        px(ctx, 27, 23, 10, 12, '#13242c', 1);
        px(ctx, 29, 25, 6, 8, coreGlow, 1);
        px(ctx, 30, 26, 3, 5, '#e8feff', 1);
      }
      this.itemSprites.set(key, c);
    };
    const drawLegs64 = (key: string, dark: string, main: string, hi: string, trim: string) => {
      const [c, ctx] = makeCanvas(64, 64);
      px(ctx, 15, 12, 34, 17, '#12161c', 1);
      px(ctx, 15, 27, 15, 27, '#12161c', 1);
      px(ctx, 34, 27, 15, 27, '#12161c', 1);
      // Waist & tassets
      px(ctx, 17, 14, 30, 13, dark, 1);
      px(ctx, 18, 14, 28, 5, trim, 1);
      // Left & right greave legs
      px(ctx, 17, 26, 11, 26, dark, 1);
      px(ctx, 36, 26, 11, 26, dark, 1);
      px(ctx, 18, 27, 8, 23, main, 1);
      px(ctx, 37, 27, 8, 23, main, 1);
      // Articulated knee cops
      px(ctx, 17, 36, 10, 6, hi, 1);
      px(ctx, 36, 36, 10, 6, hi, 1);
      this.itemSprites.set(key, c);
    };
    drawHelm64('item_leather_helm', '#5e391b', '#8f592d', '#c4864f', '#3d2410');
    drawChest64('item_leather_chest', '#5e391b', '#8f592d', '#c4864f', '#3d2410');
    drawLegs64('item_leather_legs', '#523016', '#7d4b24', '#b57845', '#3d2410');
    drawHelm64('item_iron_helm', '#4e5b69', '#8899ab', '#dce8f5', '#cfa042');
    drawChest64('item_iron_chest', '#4e5b69', '#8899ab', '#dce8f5', '#333d47');
    drawLegs64('item_iron_legs', '#45525e', '#798a9c', '#cde0f2', '#333d47');
    drawChest64('item_obsidian_chest', '#251a33', '#493266', '#9b67d9', '#cfa042', '#4fe3ff');
  }

  private upscaleAndRefineCanvas(
    src: HTMLCanvasElement,
    scale: number,
    mode: 'item' | 'tile' | 'prop',
    seed: number
  ): HTMLCanvasElement {
    const targetW = Math.round(src.width * scale);
    const targetH = Math.round(src.height * scale);
    const [out, octx] = makeCanvas(targetW, targetH);
    octx.imageSmoothingEnabled = false;
    octx.drawImage(src, 0, 0, targetW, targetH);

    const img = octx.getImageData(0, 0, targetW, targetH);
    const d = img.data;
    const orig = new Uint8ClampedArray(d);
    const idx4 = (x: number, y: number) => (y * targetW + x) * 4;

    const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

    for (let y = 0; y < targetH; y++) {
      for (let x = 0; x < targetW; x++) {
        const i = idx4(x, y);
        const a = orig[i + 3];

        if (a < 20) {
          // For crisp HD pixel icons & props: draw a sharp 1px dark contour on outer boundary
          if (mode === 'item') {
            const hasOpaqueNeighbor =
              (x > 0 && orig[idx4(x - 1, y) + 3] > 140) ||
              (x + 1 < targetW && orig[idx4(x + 1, y) + 3] > 140) ||
              (y > 0 && orig[idx4(x, y - 1) + 3] > 140) ||
              (y + 1 < targetH && orig[idx4(x, y + 1) + 3] > 140);
            if (hasOpaqueNeighbor) {
              d[i] = 16;
              d[i + 1] = 20;
              d[i + 2] = 28;
              d[i + 3] = 232;
            }
          }
          continue;
        }

        let r = orig[i];
        let g = orig[i + 1];
        let b = orig[i + 2];

        // Sub-pixel specular rim lighting & bottom-right core shadow
        if (mode === 'item' || mode === 'prop') {
          const topClear = y === 0 || orig[idx4(x, y - 1) + 3] < 40;
          const leftClear = x === 0 || orig[idx4(x - 1, y) + 3] < 40;
          const botClear = y + 1 >= targetH || orig[idx4(x, y + 1) + 3] < 40;
          const rightClear = x + 1 >= targetW || orig[idx4(x + 1, y) + 3] < 40;
          if (topClear || leftClear) {
            r += 20;
            g += 20;
            b += 18;
          } else if (botClear || rightClear) {
            r -= 20;
            g -= 20;
            b -= 16;
          }
        }

        // Edge-contrast bevel + deterministic micro-texel grain (eliminates flat 2x2/4x4 pixels)
        const h = ((x * 73856093) ^ (y * 19349663) ^ (seed * 83492791)) >>> 0;
        const microDelta = ((h % 15) - 7) * (mode === 'tile' ? 1.15 : 0.9);
        r += microDelta;
        g += microDelta;
        b += microDelta;

        if (y > 0 && orig[idx4(x, y - 1) + 3] > 140) {
          const upLum = (orig[idx4(x, y - 1)] + orig[idx4(x, y - 1) + 1] + orig[idx4(x, y - 1) + 2]) / 3;
          const curLum = (orig[i] + orig[i + 1] + orig[i + 2]) / 3;
          if (curLum - upLum > 22) {
            r += 10;
            g += 10;
            b += 8;
          } else if (upLum - curLum > 26) {
            r -= 8;
            g -= 8;
            b -= 6;
          }
        }

        d[i] = clamp(Math.round(r));
        d[i + 1] = clamp(Math.round(g));
        d[i + 2] = clamp(Math.round(b));
      }
    }

    octx.putImageData(img, 0, 0);
    return out;
  }

  private upgradeAllPixelDensity(): void {
    let seed = 17;

    // 1. Upgrade ALL item & crafting icons to crisp 64x64 pixel art (4x pixel density!)
    for (const [key, canvas] of Array.from(this.itemSprites.entries())) {
      const scale = canvas.width < 64 ? 2 : 1;
      this.itemSprites.set(key, this.upscaleAndRefineCanvas(canvas, scale, 'item', seed++));
    }

    // 2. Upgrade ALL terrain & building blocks to 64x64 micro-textured pixel art
    for (const [tileId, list] of Array.from(this.tileVariants.entries())) {
      this.tileVariants.set(
        tileId,
        list.map((c) => this.upscaleAndRefineCanvas(c, c.width < 64 ? 2 : 1, 'tile', seed++))
      );
    }

    // 3. Upgrade 2-tile tall doors to 64x128
    for (const [tileId, canvas] of Array.from(this.tallDoors.entries())) {
      this.tallDoors.set(tileId, this.upscaleAndRefineCanvas(canvas, canvas.width < 64 ? 2 : 1, 'tile', seed++));
    }
    this.sideLadderLeft = this.upscaleAndRefineCanvas(this.sideLadderLeft, 2, 'tile', seed++);
    this.sideLadderRight = this.upscaleAndRefineCanvas(this.sideLadderRight, 2, 'tile', seed++);

    // 4. Upgrade background walls, water/lava frames, grass tufts & roots
    for (const [bgId, canvas] of Array.from(this.bgWalls.entries())) {
      this.bgWalls.set(bgId, this.upscaleAndRefineCanvas(canvas, canvas.width < 64 ? 2 : 1, 'tile', seed++));
    }
    this.lavaFrames = this.lavaFrames.map((c) => this.upscaleAndRefineCanvas(c, c.width < 64 ? 2 : 1, 'tile', seed++));
    this.grassTufts = this.grassTufts.map((c) => this.upscaleAndRefineCanvas(c, 2, 'prop', seed++));
    this.caveRoots = this.caveRoots.map((c) => this.upscaleAndRefineCanvas(c, 2, 'prop', seed++));

    // 5. Upgrade ALL world props (skip double-upscaling already high-detail >= 98px trees)
    for (const [key, art] of Array.from(this.propArt.entries())) {
      const scale = art.base.width >= 98 ? 1 : 2;
      this.propArt.set(key, {
        ...art,
        base: this.upscaleAndRefineCanvas(art.base, scale, 'prop', seed++),
        canopy: art.canopy ? this.upscaleAndRefineCanvas(art.canopy, scale, 'prop', seed++) : undefined,
      });
    }

    // 6. Upgrade crops, death bag, and wildlife to 2x crisp pixel resolution
    this.cropSprites = this.cropSprites.map((c) => this.upscaleAndRefineCanvas(c, 2, 'prop', seed++));
    this.deathBagSprite = this.upscaleAndRefineCanvas(this.deathBagSprite, 2, 'item', seed++);
    for (const [kind, frames] of Array.from(this.wildlifeSprites.entries())) {
      this.wildlifeSprites.set(
        kind,
        frames.map((c) => this.upscaleAndRefineCanvas(c, c.width >= 60 ? 1 : 2, 'prop', seed++))
      );
    }
  }

  private buildIconUrls(): void {
    // Export ultra-crisp 128x128 high-pixel-count UI & crafting icons (16,384 pixels per icon)
    let uiSeed = 911;
    const toUiIcon128 = (src: HTMLCanvasElement, mode: 'item' | 'tile'): string => {
      const scale = Math.max(1, Math.round(128 / Math.max(1, src.width)));
      const refined = this.upscaleAndRefineCanvas(src, scale, mode, uiSeed++);
      if (refined.width === 128 && refined.height === 128) {
        return refined.toDataURL();
      }
      const [out, octx] = makeCanvas(128, 128);
      octx.imageSmoothingEnabled = false;
      const ratio = Math.min(116 / refined.width, 116 / refined.height);
      const dw = Math.round(refined.width * ratio);
      const dh = Math.round(refined.height * ratio);
      octx.drawImage(refined, Math.round((128 - dw) / 2), Math.round((128 - dh) / 2), dw, dh);
      return out.toDataURL();
    };

    this.itemSprites.forEach((canvas, key) => {
      this.iconUrls.set(key, toUiIcon128(canvas, 'item'));
    });

    const tileKeyMap: Array<[string, TileId]> = [
      ['tile_platform', TileId.Platform],
      ['tile_foundation_wood', TileId.FoundationWood],
      ['tile_foundation_stone', TileId.FoundationStone],
      ['tile_foundation_brick', TileId.FoundationBrick],
      ['tile_foundation_metal', TileId.FoundationMetal],
      ['tile_wall_wood', TileId.WallWood],
      ['tile_wall_stone', TileId.WallStone],
      ['tile_wall_brick', TileId.WallBrick],
      ['tile_wall_metal', TileId.WallMetal],
      ['tile_floor_wood', TileId.FloorWood],
      ['tile_floor_stone', TileId.FloorStone],
      ['tile_ceiling_wood', TileId.CeilingWood],
      ['tile_ceiling_stone', TileId.CeilingStone],
      ['tile_door_wood', TileId.DoorWoodClosed],
      ['tile_door_metal', TileId.DoorMetalClosed],
      ['tile_window_wood', TileId.WindowWood],
      ['tile_window_stone', TileId.WindowStone],
      ['tile_stairs_wood', TileId.StairsWood],
      ['tile_stairs_stone', TileId.StairsStone],
      ['tile_ladder', TileId.Ladder],
      ['tile_chest', TileId.Chest],
      ['tile_workbench', TileId.Workbench],
      ['tile_furnace', TileId.Furnace],
      ['tile_campfire', TileId.Campfire],
      ['tile_torch', TileId.Torch],
      ['tile_claim_beacon', TileId.ClaimBeacon],
      ['tile_spikes', TileId.Spikes],
      ['tile_turret', TileId.Turret],
    ];
    for (const [key, tileId] of tileKeyMap) {
      const spr = this.tallDoors.get(tileId) || this.getTileSprite(tileId, 0);
      if (spr) this.iconUrls.set(key, toUiIcon128(spr, 'tile'));
    }
  }

  private buildTerrainOverlays(): void {
    // Diagonal pixel-art slope bridges (16x16 logical grid) to turn 90° terrain steps into rolling pixel hills
    const slopeSpecs: Array<[TileId, string, string, string, string]> = [
      [TileId.Grass, '#4f8f3b', '#84c958', '#755033', '#573a24'],
      [TileId.Dirt, '#8a603e', '#a87b53', '#755033', '#523620'],
      [TileId.Stone, '#6e7b86', '#91a0ad', '#56626c', '#3c454d'],
      [TileId.Sand, '#dfb979', '#f4d9a3', '#cfa462', '#ad8144'],
      [TileId.Sandstone, '#c9925f', '#e0b07d', '#a16b3e', '#7a4d2a'],
      [TileId.Snow, '#d9e8f5', '#ffffff', '#b5cfe6', '#8eaec9'],
      [TileId.Ice, '#75c1dd', '#d9f6ff', '#5ea6c4', '#3b7994'],
      [TileId.DeepRock, '#3c4550', '#5a6675', '#2a313a', '#1b2026'],
    ];

    for (const [tile, top, hi, body, shade] of slopeSpecs) {
      for (const dir of ['left', 'right'] as const) {
        const [c, ctx] = makeCanvas(TILE_SIZE, TILE_SIZE);
        for (let row = 0; row < 16; row++) {
          const fillStart = dir === 'left' ? 15 - row : 0;
          const fillLen = row + 1;
          // Body fill inside the slope triangle
          px(ctx, fillStart, row, fillLen, 1, row > 11 ? shade : body);
          // Rich 3px pixel-stepped grassy/snowy crust along the diagonal slope face
          const edgeX = dir === 'left' ? 15 - row : row;
          px(ctx, edgeX, row, 1, 1, hi);
          if (dir === 'left' && edgeX + 1 < 16) px(ctx, edgeX + 1, row, Math.min(2, 16 - (edgeX + 1)), 1, top);
          if (dir === 'right' && edgeX - 1 >= 0) px(ctx, Math.max(0, edgeX - 2), row, Math.min(2, edgeX), 1, top);
          // Subtle inner speckle
          if (row > 4 && row % 3 === 0) {
            const sx = dir === 'left' ? Math.min(14, edgeX + 3) : Math.max(1, edgeX - 3);
            px(ctx, sx, row, 1, 1, shade);
          }
        }
        if (dir === 'left') this.slopeLeft.set(tile, c);
        else this.slopeRight.set(tile, c);
      }
    }

    // Crisp pixel grass tufts (3 wind states)
    for (let f = 0; f < 3; f++) {
      const [c, ctx] = makeCanvas(TILE_SIZE, 14);
      const lean = f === 0 ? 0 : f === 1 ? 1 : -1;
      px(ctx, 2, 4, 1, 3, '#4f8f3b');
      px(ctx, 2 + lean, 2, 1, 2, '#84c958');
      px(ctx, 5, 3, 1, 4, '#447e32');
      px(ctx, 5 + lean, 1, 1, 2, '#9de06b');
      px(ctx, 9, 4, 1, 3, '#4f8f3b');
      px(ctx, 9 + lean, 2, 1, 2, '#7ec452');
      px(ctx, 13, 4, 1, 3, '#447e32');
      px(ctx, 13 + lean, 2, 1, 2, '#84c958');
      this.grassTufts.push(c);
    }

    // Crisp pixel hanging cave roots / moss strands (16px tall)
    for (let v = 0; v < 2; v++) {
      const [c, ctx] = makeCanvas(TILE_SIZE, 16);
      if (v === 0) {
        px(ctx, 3, 0, 2, 3, '#543822');
        px(ctx, 4, 3, 1, 3, '#6e492d');
        px(ctx, 11, 0, 2, 2, '#543822');
        px(ctx, 11, 2, 1, 2, '#402918');
      } else {
        px(ctx, 2, 0, 3, 2, '#3d7033');
        px(ctx, 3, 2, 1, 3, '#529444');
        px(ctx, 9, 0, 2, 3, '#3d7033');
        px(ctx, 10, 3, 1, 2, '#62ab43');
      }
      this.caveRoots.push(c);
    }
  }

  private buildProps(): void {
    const outline = '#171c22';

    // Helper for dithered foliage disc in crisp 2px pixels
    const disc = (
      ctx: CanvasRenderingContext2D,
      cx: number,
      cy: number,
      rx: number,
      ry: number,
      col: string,
      outlineCol?: string
    ) => {
      if (outlineCol) {
        for (let y = -ry - 1; y <= ry + 1; y++) {
          for (let x = -rx - 1; x <= rx + 1; x++) {
            if ((x * x) / ((rx + 0.8) * (rx + 0.8)) + (y * y) / ((ry + 0.8) * (ry + 0.8)) <= 1) {
              px(ctx, cx + x, cy + y, 1, 1, outlineCol);
            }
          }
        }
      }
      for (let y = -ry; y <= ry; y++) {
        for (let x = -rx; x <= rx; x++) {
          if ((x * x) / (rx * rx) + (y * y) / (ry * ry) <= 1) {
            px(ctx, cx + x, cy + y, 1, 1, col);
          }
        }
      }
    };

    // Helper for fine 1px crisp pixel-art ellipses on high-res tree canvases
    const discFine = (
      ctx: CanvasRenderingContext2D,
      cx: number,
      cy: number,
      rx: number,
      ry: number,
      col: string,
      borderCol?: string
    ) => {
      if (borderCol) {
        for (let y = -ry - 1; y <= ry + 1; y++) {
          for (let x = -rx - 1; x <= rx + 1; x++) {
            const d = (x * x) / ((rx + 1.1) * (rx + 1.1)) + (y * y) / ((ry + 1.1) * (ry + 1.1));
            if (d <= 1) px(ctx, cx + x, cy + y, 1, 1, borderCol, 1);
          }
        }
      }
      for (let y = -ry; y <= ry; y++) {
        for (let x = -rx; x <= rx; x++) {
          if ((x * x) / (rx * rx) + (y * y) / (ry * ry) <= 1) {
            px(ctx, cx + x, cy + y, 1, 1, col, 1);
          }
        }
      }
    };

    // 1. Oak Tree (high-detail 120x136 lush layered canopy + gnarled tapering bark trunk & flared roots)
    for (let v = 0; v < 3; v++) {
      const r = mulberry32(4100 + v * 97);
      const W = 120;
      const H = 136;
      const [tb, tctx] = makeCanvas(W, H);
      const cx = 60;

      // Dark contoured flared roots gripping the ground
      px(tctx, cx - 15, 130, 30, 6, '#1f120b', 1);
      px(tctx, cx - 18, 133, 36, 3, '#2b190f', 1);
      px(tctx, cx - 12, 125, 24, 9, '#2b190f', 1);
      // Tapered trunk silhouette
      for (let y = 52; y < 134; y++) {
        const t = (y - 52) / 82;
        const hw = Math.round(5 + t * 5.5 + (t > 0.85 ? (t - 0.85) * 34 : 0));
        const sway = Math.round(Math.sin(t * Math.PI) * (v === 1 ? -2.5 : 2));
        const tx = cx + sway;
        px(tctx, tx - hw - 1, y, hw * 2 + 2, 1, '#1c1009', 1);
        px(tctx, tx - hw, y, hw * 2, 1, '#3d2415', 1);
        px(tctx, tx - hw + 1, y, Math.max(2, Math.floor(hw * 1.45)), 1, '#6b4225', 1);
        px(tctx, tx - hw + 1, y, Math.max(1, Math.floor(hw * 0.65)), 1, '#9c673d', 1);
        // Subtle vertical bark striations
        if (y % 5 === 0) {
          px(tctx, tx + Math.floor((r() - 0.4) * hw), y, 1, 4, '#29170d', 1);
        }
        if (y % 7 === 0) {
          px(tctx, tx - Math.floor(r() * (hw - 1)), y, 1, 3, '#b57c4b', 1);
        }
      }
      // Spreading upper fork boughs tucked into crown
      for (const side of [-1, 1]) {
        for (let i = 0; i < 18; i++) {
          const bx = cx + side * (4 + i);
          const by = 66 - Math.round(i * 0.72);
          const bh = Math.max(2, 5 - Math.floor(i / 6));
          px(tctx, bx, by - 1, 2, bh + 2, '#1c1009', 1);
          px(tctx, bx, by, 2, bh, '#59361d', 1);
          px(tctx, bx, by, 2, 1, '#8f5d36', 1);
        }
      }
      // Small bark knot hollow
      px(tctx, cx - 2, 96, 4, 6, '#1a0f08', 1);
      px(tctx, cx - 1, 97, 2, 4, '#2d1a0f', 1);

      const [cn, cctx] = makeCanvas(W, H);
      const isAutumn = v === 2;
      const leafDeep = isAutumn ? '#472a12' : '#14381b';
      const leafDark = isAutumn ? '#6e3f19' : '#1e5225';
      const leafMid = isAutumn ? '#a86723' : '#2f7a34';
      const leafHi = isAutumn ? '#d99832' : '#58a844';
      const leafTip = isAutumn ? '#fae078' : '#94db67';

      // Multi-lobed lush crown base with crisp dark contour
      const lobes: Array<[number, number, number, number]> = [
        [60, 48, 28, 20],
        [34, 54, 20, 16],
        [86, 52, 20, 16],
        [44, 34, 22, 17],
        [76, 36, 21, 16],
        [60, 24, 22, 15],
        [24, 62, 12, 10],
        [95, 60, 12, 10],
      ];
      lobes.forEach(([lx, ly, rx, ry]) => discFine(cctx, lx, ly, rx, ry, leafDeep, outline));
      lobes.forEach(([lx, ly, rx, ry]) => discFine(cctx, lx, ly - 2, Math.max(4, rx - 3), Math.max(4, ry - 3), leafDark));

      // Rich mid-tone foliage clusters
      const midLobes: Array<[number, number, number, number]> = [
        [60, 38, 22, 15],
        [35, 49, 16, 12],
        [82, 47, 15, 11],
        [46, 30, 16, 11],
        [72, 31, 15, 11],
        [59, 21, 17, 10],
      ];
      midLobes.forEach(([lx, ly, rx, ry]) => discFine(cctx, lx, ly, rx, ry, leafMid));

      // Sunlit upper-left leaf tufts
      const hiLobes: Array<[number, number, number, number]> = [
        [56, 18, 12, 7],
        [41, 27, 11, 7],
        [68, 25, 10, 6],
        [31, 44, 9, 6],
        [78, 41, 8, 5],
        [54, 37, 10, 5],
      ];
      hiLobes.forEach(([lx, ly, rx, ry]) => discFine(cctx, lx, ly, rx, ry, leafHi));

      // Pixelated dappled leaf texture flecks & bright sunlit crown tips
      for (let i = 0; i < 190; i++) {
        const ang = r() * Math.PI * 2;
        const dist = Math.sqrt(r());
        const fx = Math.round(60 + Math.cos(ang) * dist * 41);
        const fy = Math.round(42 + Math.sin(ang) * dist * 29);
        if (fy < 10 || fy > 68) continue;
        const topBias = (52 - fy) / 42;
        const col =
          r() < 0.16 && topBias > 0.25
            ? leafTip
            : r() < 0.42
            ? topBias > 0.2
              ? leafHi
              : leafMid
            : leafDark;
        px(cctx, fx, fy, 2, 2, col, 1);
      }
      // Subtle hanging leaf fringe at bottom of crown
      for (let x = 24; x <= 96; x += 6) {
        const drop = 60 + Math.floor(r() * 9);
        px(cctx, x, drop, 2, 3, leafDeep, 1);
        px(cctx, x + 1, drop, 1, 2, leafDark, 1);
      }
      // Tiny sunlit blossoms / golden acorns peeking out
      for (let i = 0; i < 8; i++) {
        const bx = 30 + Math.floor(r() * 60);
        const by = 18 + Math.floor(r() * 34);
        px(cctx, bx, by, 2, 2, isAutumn ? '#fff1b3' : '#e8ffad', 1);
      }

      this.propArt.set(`oak_tree_${v}`, { base: tb, canopy: cn, w: W, h: H, anchorX: cx, anchorY: H });
    }

    // 2. Pine & Frozen Pine Trees (high-detail 100x148 conifer with full UNCLIPPED pointed crown tip & scalloped boughs)
    for (const snow of [false, true]) {
      const kind = snow ? 'frozen_tree' : 'pine_tree';
      for (let v = 0; v < 2; v++) {
        const r = mulberry32(4300 + (snow ? 500 : 0) + v * 73);
        const W = 100;
        const H = 148;
        const cx = 50;
        const [tb, tctx] = makeCanvas(W, H);

        // Flared roots & rugged bark trunk
        px(tctx, cx - 10, 142, 20, 6, '#1f120b', 1);
        px(tctx, cx - 13, 145, 26, 3, '#2b190f', 1);
        for (let y = 38; y < 145; y++) {
          const t = (y - 38) / 107;
          const hw = Math.round(2.5 + t * 3.8 + (t > 0.88 ? (t - 0.88) * 32 : 0));
          px(tctx, cx - hw - 1, y, hw * 2 + 2, 1, '#1a1009', 1);
          px(tctx, cx - hw, y, hw * 2, 1, '#3b2416', 1);
          px(tctx, cx - hw + 1, y, Math.max(1, Math.floor(hw * 1.2)), 1, '#6e4527', 1);
          px(tctx, cx - hw + 1, y, 1, 1, '#9c683f', 1);
          if (y % 6 === 0) px(tctx, cx + (r() < 0.5 ? 1 : -1), y, 1, 3, '#26160d', 1);
        }

        const [cn, cctx] = makeCanvas(W, H);
        const deepest = snow ? '#132d3b' : '#0f2818';
        const dark = snow ? '#1d4457' : '#183f23';
        const mid = snow ? '#2e6a85' : '#266134';
        const hi = snow ? '#529cb8' : '#3d8f49';
        const tip = snow ? '#a0e0f5' : '#73c462';

        // Crown needle spire top (plenty of headroom: tip starts at y=8 inside 148px canvas!)
        const apexY = 8;
        px(cctx, cx, apexY - 1, 1, 2, outline, 1);
        px(cctx, cx, apexY, 1, 3, hi, 1);
        px(cctx, cx - 1, apexY + 2, 3, 2, outline, 1);
        px(cctx, cx, apexY + 2, 1, 2, tip, 1);

        // 5 lush overlapping scalloped drooping bough tiers
        const tiers = [
          { topY: 10, h: 20, maxHalfW: 12 },
          { topY: 26, h: 24, maxHalfW: 20 },
          { topY: 46, h: 26, maxHalfW: 27 },
          { topY: 68, h: 28, maxHalfW: 34 },
          { topY: 92, h: 30, maxHalfW: 41 },
        ];

        tiers.forEach((tr, ti) => {
          for (let row = 0; row < tr.h; row++) {
            const frac = row / Math.max(1, tr.h - 1);
            // Graceful concave spruce silhouette curve
            const curve = Math.pow(frac, 0.88);
            const hw = Math.max(1, Math.round(curve * tr.maxHalfW));
            const py = tr.topY + row;
            const jagL = row > tr.h * 0.55 ? (row % 3 === 0 ? 2 : row % 2 === 0 ? 1 : 0) : 0;
            const jagR = row > tr.h * 0.55 ? ((row + 1) % 3 === 0 ? 2 : row % 2 === 0 ? 0 : 1) : 0;
            const lx = cx - hw - jagL;
            const rx = cx + hw + jagR;

            // Dark crisp pixel outline on outer edges
            px(cctx, lx - 1, py, rx - lx + 3, 1, outline, 1);
            // Deep shaded body base
            px(cctx, lx, py, rx - lx + 1, 1, frac > 0.78 ? deepest : dark, 1);
            // Rich mid-green core skewed slightly toward sunlight (left)
            const midW = Math.max(1, Math.round((rx - lx) * 0.72));
            px(cctx, lx + 1, py, midW, 1, mid, 1);
            // Sunlit upper-left needle slope
            if (frac < 0.82) {
              const hiW = Math.max(1, Math.round((rx - lx) * 0.42));
              px(cctx, lx + 1, py, hiW, 1, hi, 1);
              if (frac < 0.48 && hiW > 2) {
                px(cctx, lx + 1, py, Math.max(1, Math.round(hiW * 0.5)), 1, tip, 1);
              }
            }
            // Individual needle texture ticks
            if (row % 2 === 0 && hw > 4) {
              for (let k = 0; k < Math.floor(hw / 5); k++) {
                const nx = lx + 2 + Math.floor(r() * Math.max(1, rx - lx - 3));
                px(cctx, nx, py, 2, 1, nx < cx ? hi : deepest, 1);
              }
            }
            // Snow-capped drooping boughs for frozen pine
            if (snow && frac < 0.52) {
              const snowW = Math.max(2, rx - lx - 1);
              px(cctx, lx + 1, py, snowW, 1, '#c8e4f5', 1);
              px(cctx, lx + 1, py, Math.round(snowW * 0.7), 1, '#f2f9ff', 1);
              if (frac < 0.25) px(cctx, lx + 1, py, Math.round(snowW * 0.45), 1, '#ffffff', 1);
            }
          }

          // Scalloped hanging needle tufts along the bottom rim of each tier
          const botY = tr.topY + tr.h;
          const tuftCount = 3 + ti * 2;
          for (let i = 0; i < tuftCount; i++) {
            const frac = tuftCount === 1 ? 0 : i / (tuftCount - 1) - 0.5;
            const tx = Math.round(cx + frac * (tr.maxHalfW * 1.88));
            const dropH = 2 + (i % 2 === 0 ? 3 : 1);
            px(cctx, tx - 2, botY - 1, 5, dropH + 1, outline, 1);
            px(cctx, tx - 1, botY - 1, 3, dropH, tx < cx ? dark : deepest, 1);
            if (!snow && tx < cx + 6) px(cctx, tx - 1, botY - 1, 1, Math.max(1, dropH - 1), mid, 1);
            if (snow && i % 2 === 0) px(cctx, tx - 1, botY - 1, 2, 1, '#d8eefc', 1);
          }

          // Occasional subtle pine cones tucked beneath upper-mid green boughs
          if (!snow && ti >= 1 && ti <= 3) {
            for (let cIdx = 0; cIdx < 2; cIdx++) {
              const coneX = cx + (cIdx === 0 ? -1 : 1) * Math.round(tr.maxHalfW * (0.38 + r() * 0.28));
              const coneY = botY - 2;
              px(cctx, coneX, coneY, 2, 3, '#4f2c17', 1);
              px(cctx, coneX, coneY, 1, 2, '#824d29', 1);
            }
          }
        });

        this.propArt.set(`${kind}_${v}`, { base: tb, canopy: cn, w: W, h: H, anchorX: cx, anchorY: H });
      }
    }

    // 3. Dead Desert Tree (gnarled sun-bleached snag)
    const [dt, dtc] = makeCanvas(64, 80);
    px(dtc, 14, 36, 4, 4, '#473629');
    px(dtc, 15, 16, 3, 22, '#6e5642');
    px(dtc, 15, 16, 1, 22, '#997c63');
    px(dtc, 9, 20, 6, 2, '#6e5642');
    px(dtc, 9, 14, 2, 6, '#876b54');
    px(dtc, 18, 18, 7, 2, '#6e5642');
    px(dtc, 23, 12, 2, 6, '#876b54');
    this.propArt.set('dead_tree', { base: dt, w: 64, h: 80, anchorX: 32, anchorY: 80 });

    // 5. Bushes & Berry Bushes
    for (const hasBerries of [false, true]) {
      const [bc, bctx] = makeCanvas(40, 32);
      disc(bctx, 10, 10, 7, 5, '#1e4a24', outline);
      disc(bctx, 6, 12, 4, 3, '#1e4a24', outline);
      disc(bctx, 14, 12, 4, 3, '#1e4a24', outline);
      disc(bctx, 10, 9, 6, 4, '#397d3c');
      disc(bctx, 8, 7, 4, 2, '#68b856');
      if (hasBerries) {
        for (const [bx, by] of [[6, 10], [10, 7], [13, 11], [8, 12]]) {
          px(bctx, bx, by, 2, 2, '#d92b4c');
          px(bctx, bx, by, 1, 1, '#ff9eb0');
        }
      }
      this.propArt.set(hasBerries ? 'berry_bush' : 'bush', { base: bc, w: 40, h: 32, anchorX: 20, anchorY: 32 });
    }

    // Big Camouflage Hiding Bush (192x144 px => 96x72 logical grid at 2x pixel scale)
    {
      const [bbc, bbctx] = makeCanvas(192, 144);
      // Dark rounded base silhouette & outline (grounded flat at logical y=71..72)
      disc(bbctx, 20, 58, 12, 12, '#133517', outline);
      disc(bbctx, 76, 58, 12, 12, '#133517', outline);
      disc(bbctx, 26, 52, 16, 15, '#133517', outline);
      disc(bbctx, 70, 52, 16, 15, '#133517', outline);
      disc(bbctx, 48, 54, 29, 17, '#133517', outline);
      disc(bbctx, 32, 38, 18, 15, '#17401c', outline);
      disc(bbctx, 64, 38, 18, 15, '#17401c', outline);
      disc(bbctx, 48, 29, 20, 16, '#1a4920', outline);

      // Flat grounded foliage base flush with ground block top edge (no rounded gap at corners)
      px(bbctx, 13, 66, 70, 6, outline);
      px(bbctx, 15, 63, 66, 8, '#133517');
      px(bbctx, 16, 61, 64, 10, '#112f15');
      px(bbctx, 12, 68, 72, 4, outline);
      px(bbctx, 14, 67, 68, 4, '#112f15');

      // Deep inner foliage mounds (no outline for organic blending)
      disc(bbctx, 21, 58, 10, 9, '#1b4a20');
      disc(bbctx, 75, 58, 10, 9, '#1b4a20');
      disc(bbctx, 26, 52, 15, 12, '#1f5324');
      disc(bbctx, 70, 52, 15, 12, '#1f5324');
      disc(bbctx, 48, 53, 25, 13, '#225b28');
      disc(bbctx, 33, 39, 16, 13, '#27692e');
      disc(bbctx, 63, 39, 16, 13, '#27692e');
      disc(bbctx, 48, 31, 18, 13, '#2e7835');

      // Ground-edge subtle grass-shadow pixels for seamless contact
      px(bbctx, 16, 69, 64, 2, '#0f2912');
      for (let gx = 18; gx <= 76; gx += 6) {
        px(bbctx, gx, 67, 3, 2, '#1c4c21');
      }

      // Midtone leafy clusters
      disc(bbctx, 28, 45, 11, 9, '#318038');
      disc(bbctx, 68, 45, 11, 9, '#318038');
      disc(bbctx, 40, 45, 13, 10, '#368d3e');
      disc(bbctx, 56, 45, 13, 10, '#368d3e');
      disc(bbctx, 48, 27, 14, 10, '#3f9c47');
      disc(bbctx, 36, 34, 11, 8, '#3f9c47');
      disc(bbctx, 60, 34, 11, 8, '#3f9c47');

      // Sunlit upper crown highlights
      disc(bbctx, 48, 22, 10, 6, '#56b55b');
      disc(bbctx, 36, 29, 8, 5, '#4ea954');
      disc(bbctx, 60, 29, 8, 5, '#4ea954');
      disc(bbctx, 48, 18, 6, 3, '#72ce74');

      // Crisp pixel leaf tufts for natural depth
      for (const [lx, ly] of [
        [18, 48], [24, 39], [32, 29], [41, 20], [49, 17], [56, 22], [65, 30], [74, 40], [78, 49],
        [28, 55], [39, 50], [48, 41], [57, 50], [68, 55], [35, 40], [61, 40], [46, 32],
        [22, 59], [73, 59], [48, 59],
      ] as Array<[number, number]>) {
        px(bbctx, lx, ly, 2, 2, '#6cc771');
        px(bbctx, lx, ly, 1, 1, '#b6f2ba');
      }
      // anchorY=142 anchors bottom 2px flat rim directly onto the ground block top edge (zero floating gap)
      this.propArt.set('big_bush', { base: bbc, w: 192, h: 144, anchorX: 96, anchorY: 142 });
    }

    // 6. Flowers, Mushrooms, Tall Grass, Dry Shrub
    for (const kind of ['flower_gold', 'flower_red'] as const) {
      const [fc, fctx] = makeCanvas(24, 24);
      px(fctx, 5, 6, 2, 6, '#39752e');
      px(fctx, 3, 9, 2, 1, '#58a846');
      px(fctx, 7, 8, 2, 1, '#58a846');
      const petal = kind === 'flower_gold' ? '#f5c542' : '#eb465c';
      const hi = kind === 'flower_gold' ? '#fff3a1' : '#ffa1ae';
      px(fctx, 4, 3, 4, 4, outline);
      px(fctx, 4, 4, 4, 2, petal);
      px(fctx, 5, 3, 2, 4, petal);
      px(fctx, 5, 4, 2, 2, hi);
      this.propArt.set(kind, { base: fc, w: 24, h: 24, anchorX: 12, anchorY: 24 });
    }

    const [mc, mctx] = makeCanvas(24, 24);
    px(mctx, 5, 7, 2, 5, '#e8dcc5');
    px(mctx, 3, 4, 6, 4, outline);
    px(mctx, 4, 5, 4, 2, '#d44439');
    px(mctx, 4, 5, 1, 1, '#fff5eb');
    px(mctx, 7, 6, 1, 1, '#fff5eb');
    this.propArt.set('mushroom', { base: mc, w: 24, h: 24, anchorX: 12, anchorY: 24 });

    const [tg, tgc] = makeCanvas(28, 24);
    px(tgc, 3, 6, 1, 6, '#3f7d32');
    px(tgc, 2, 4, 1, 3, '#7cc754');
    px(tgc, 6, 4, 2, 8, '#366e2a');
    px(tgc, 7, 2, 1, 3, '#97de6a');
    px(tgc, 10, 5, 1, 7, '#468a38');
    px(tgc, 11, 3, 1, 3, '#7cc754');
    this.propArt.set('tall_grass', { base: tg, w: 28, h: 24, anchorX: 14, anchorY: 24 });

    const [ds, dsc] = makeCanvas(28, 24);
    px(dsc, 6, 7, 2, 5, '#6e5233');
    px(dsc, 4, 5, 2, 3, '#8f6c45');
    px(dsc, 8, 4, 2, 4, '#8f6c45');
    px(dsc, 3, 4, 1, 2, '#b0895c');
    px(dsc, 10, 3, 1, 2, '#b0895c');
    this.propArt.set('dry_shrub', { base: ds, w: 28, h: 24, anchorX: 14, anchorY: 24 });

    // 7. Cactus
    const [cc, cctx] = makeCanvas(44, 64);
    px(cctx, 9, 5, 4, 27, '#1d3d20');
    px(cctx, 10, 6, 2, 26, '#438246');
    px(cctx, 10, 6, 1, 25, '#69b366');
    // Left arm
    px(cctx, 4, 13, 5, 3, '#1d3d20');
    px(cctx, 4, 8, 3, 7, '#1d3d20');
    px(cctx, 5, 9, 1, 5, '#69b366');
    px(cctx, 5, 14, 4, 1, '#438246');
    // Right arm
    px(cctx, 13, 16, 5, 3, '#1d3d20');
    px(cctx, 15, 11, 3, 7, '#1d3d20');
    px(cctx, 16, 12, 1, 5, '#69b366');
    px(cctx, 13, 17, 3, 1, '#438246');
    this.propArt.set('cactus', { base: cc, w: 44, h: 64, anchorX: 22, anchorY: 64 });

    // 8. Fallen Log (mossy forest timber)
    const [fl, flc] = makeCanvas(48, 24);
    px(flc, 2, 6, 20, 6, outline);
    px(flc, 3, 7, 18, 4, '#6b4324');
    px(flc, 3, 7, 18, 1, '#996438');
    px(flc, 19, 7, 2, 4, '#d1ad7d');
    px(flc, 6, 6, 5, 2, '#4d8c3a'); // moss cap
    px(flc, 7, 6, 3, 1, '#82cc5e');
    this.propArt.set('fallen_log', { base: fl, w: 48, h: 24, anchorX: 24, anchorY: 24 });

    // 9. Rocks & Stalagmites & Stalactite
    const makeRock = (key: string, dark: string, mid: string, hi: string) => {
      const [rc, rctx] = makeCanvas(36, 32);
      px(rctx, 2, 10, 14, 6, outline);
      px(rctx, 4, 7, 10, 8, outline);
      px(rctx, 6, 5, 5, 4, outline);
      px(rctx, 3, 11, 12, 4, dark);
      px(rctx, 5, 7, 8, 8, mid);
      px(rctx, 6, 6, 4, 3, hi);
      px(rctx, 5, 8, 3, 2, hi);
      this.propArt.set(key, { base: rc, w: 36, h: 32, anchorX: 18, anchorY: 32 });
    };
    makeRock('forest_rock', '#4a545e', '#6a7785', '#99a8b8');
    makeRock('desert_rock', '#734a2b', '#a87043', '#d69d69');
    makeRock('stalagmite', '#363f4a', '#525f6e', '#7c8d9e');

    // Ore Boulders (Iron, Sulfur, Gold) styled like natural rock outcrops with bright mineral veins
    const makeOreBoulder = (
      key: string,
      stoneDark: string,
      stoneMid: string,
      stoneHi: string,
      oreDark: string,
      oreMid: string,
      oreHi: string
    ) => {
      const [rc, rctx] = makeCanvas(38, 34);
      px(rctx, 2, 11, 15, 6, outline);
      px(rctx, 4, 8, 11, 8, outline);
      px(rctx, 6, 5, 6, 4, outline);
      px(rctx, 3, 12, 13, 4, stoneDark);
      px(rctx, 5, 8, 9, 8, stoneMid);
      px(rctx, 6, 6, 5, 3, stoneHi);
      // Mineral veins inlaid into the rock boulder
      const veins: Array<[number, number]> = [
        [4, 12],
        [7, 7],
        [10, 10],
        [13, 13],
      ];
      for (const [vx, vy] of veins) {
        px(rctx, vx, vy, 3, 2, oreDark);
        px(rctx, vx, vy, 2, 2, oreMid);
        px(rctx, vx + 1, vy, 1, 1, oreHi);
      }
      this.propArt.set(key, { base: rc, w: 38, h: 34, anchorX: 19, anchorY: 34 });
    };
    makeOreBoulder('iron_ore_node', '#434d57', '#616f7d', '#8e9dad', '#6e523f', '#b8c7d9', '#f0f7ff');
    makeOreBoulder('sulfur_ore_node', '#545042', '#756f5c', '#9c947c', '#9e8212', '#f0d42c', '#fff9a6');
    makeOreBoulder('gold_ore_node', '#464e57', '#636e7a', '#8c9aa8', '#996410', '#f0b829', '#fff3a1');
    makeOreBoulder('copper_ore_node', '#474c54', '#656d78', '#8e98a6', '#7a3c1f', '#cf6f3c', '#ffba82');
    makeOreBoulder('coal_ore_node', '#41474f', '#5a636e', '#7c8794', '#16181c', '#2b3038', '#525b69');

    // Rust-style Salvage Loot Barrel (blue & crimson steel drum with hazard band)
    {
      const [bc, bctx] = makeCanvas(32, 36);
      px(bctx, 3, 3, 10, 15, outline);
      px(bctx, 4, 4, 8, 13, '#2d5c8a'); // blue drum body
      px(bctx, 5, 4, 2, 13, '#538ec4'); // vertical highlight
      px(bctx, 10, 4, 2, 13, '#1f4163'); // shaded right edge
      px(bctx, 4, 8, 8, 4, '#b83b2e'); // crimson warning band
      px(bctx, 5, 8, 2, 4, '#e05848'); // band highlight
      // Raised steel ribs & lid rim
      px(bctx, 3, 3, 10, 2, '#697785');
      px(bctx, 4, 3, 8, 1, '#a9b8c7');
      px(bctx, 3, 7, 10, 1, '#4c5763');
      px(bctx, 3, 12, 10, 1, '#4c5763');
      px(bctx, 3, 16, 10, 2, '#3d4652');
      this.propArt.set('loot_barrel', { base: bc, w: 32, h: 36, anchorX: 16, anchorY: 36 });
    }

    // Hospital Red Cross Roof Sign
    {
      const [hc, hctx] = makeCanvas(56, 44);
      px(hctx, 6, 18, 2, 4, '#4c5766');
      px(hctx, 20, 18, 2, 4, '#4c5766');
      px(hctx, 2, 2, 24, 17, outline);
      px(hctx, 3, 3, 22, 15, '#eef3f7');
      px(hctx, 4, 4, 20, 13, '#ffffff');
      px(hctx, 12, 5, 4, 11, '#e03131'); // vertical cross bar
      px(hctx, 8, 9, 12, 3, '#e03131'); // horizontal cross bar
      px(hctx, 12, 5, 2, 11, '#ff5959');
      px(hctx, 3, 16, 22, 2, '#b8c4d0');
      this.propArt.set('hospital_sign', { base: hc, w: 56, h: 44, anchorX: 28, anchorY: 44 });
    }

    // Airport Radar Mast & Rotating Dish
    {
      const [ac, actx] = makeCanvas(52, 64);
      px(actx, 11, 14, 4, 18, outline);
      px(actx, 12, 14, 2, 18, '#6e7e8f');
      px(actx, 9, 28, 8, 4, '#4a5563');
      px(actx, 5, 5, 16, 9, outline);
      px(actx, 6, 6, 14, 7, '#d8e3ee');
      px(actx, 7, 7, 10, 4, '#ffffff');
      px(actx, 12, 3, 2, 4, '#ff4d4f'); // beacon tip
      px(actx, 12, 3, 1, 2, '#ffd1d1');
      this.propArt.set('airport_radar', { base: ac, w: 52, h: 64, anchorX: 26, anchorY: 64 });
    }

    // Harbor Cargo Crane
    {
      const [cc, cctx] = makeCanvas(80, 96);
      // Support tower
      px(cctx, 16, 14, 6, 34, outline);
      px(cctx, 17, 15, 4, 32, '#c77d1f');
      px(cctx, 17, 15, 1, 32, '#f5ba42');
      // Overhead jib arm
      px(cctx, 4, 10, 32, 5, outline);
      px(cctx, 5, 11, 30, 3, '#d98c24');
      px(cctx, 5, 11, 30, 1, '#ffd059');
      // Hanging cable & cargo hook
      px(cctx, 8, 15, 1, 16, '#9fb0c2');
      px(cctx, 6, 30, 5, 4, '#3d4957');
      px(cctx, 7, 31, 3, 2, '#8fa1b5');
      // Counterweight cab
      px(cctx, 25, 12, 9, 6, '#394654');
      px(cctx, 27, 13, 4, 3, '#88d4ff');
      this.propArt.set('harbor_crane', { base: cc, w: 80, h: 96, anchorX: 40, anchorY: 96 });
    }

    const [st, stc] = makeCanvas(28, 36);
    px(stc, 3, 0, 8, 5, outline);
    px(stc, 4, 0, 6, 9, outline);
    px(stc, 5, 0, 4, 14, outline);
    px(stc, 6, 13, 2, 4, '#505c69');
    px(stc, 4, 0, 5, 8, '#46515e');
    px(stc, 5, 0, 2, 12, '#738394');
    this.propArt.set('stalactite', { base: st, w: 28, h: 36, anchorX: 14, anchorY: 0, hanging: true });

    // Cave Ceiling Hanging Vines (dangling cascading vines with lush leaves)
    {
      const [vc, vctx] = makeCanvas(32, 52);
      px(vctx, 7, 0, 2, 22, '#214d24');
      px(vctx, 8, 1, 1, 20, '#3e8043');
      px(vctx, 8, 22, 2, 16, '#214d24');
      px(vctx, 9, 23, 1, 14, '#4ea154');
      px(vctx, 7, 38, 1, 8, '#2d6331');
      px(vctx, 3, 0, 1, 14, '#26592a');
      px(vctx, 12, 0, 2, 18, '#214d24');
      px(vctx, 13, 1, 1, 16, '#48944d');
      px(vctx, 11, 18, 2, 10, '#214d24');
      const vineNodes: Array<{ lx: number; ly: number; isLeft: boolean }> = [
        { lx: 5, ly: 4, isLeft: true },
        { lx: 10, ly: 8, isLeft: false },
        { lx: 6, ly: 12, isLeft: true },
        { lx: 11, ly: 16, isLeft: false },
        { lx: 7, ly: 21, isLeft: true },
        { lx: 10, ly: 26, isLeft: false },
        { lx: 6, ly: 31, isLeft: true },
        { lx: 9, ly: 36, isLeft: false }
      ];
      for (const { lx, ly, isLeft } of vineNodes) {
        px(vctx, lx, ly, 3, 3, '#1a3d1d');
        px(vctx, lx, ly, 2, 2, '#489c4d');
        px(vctx, isLeft ? lx : lx + 1, ly, 1, 1, '#7ee084');
      }
      this.propArt.set('hanging_vines', { base: vc, w: 32, h: 52, anchorX: 16, anchorY: 0, hanging: true });
    }

    // Cave Ceiling Hanging Grass & Moss Tendrils
    {
      const [hgc, hgctx] = makeCanvas(28, 34);
      px(hgctx, 3, 0, 2, 12, '#2a5726');
      px(hgctx, 4, 1, 1, 10, '#589e4f');
      px(hgctx, 6, 0, 2, 16, '#1e421b');
      px(hgctx, 7, 1, 1, 14, '#6cb860');
      px(hgctx, 9, 0, 2, 10, '#2a5726');
      px(hgctx, 10, 1, 1, 8, '#589e4f');
      px(hgctx, 12, 0, 1, 14, '#397033');
      px(hgctx, 1, 0, 1, 7, '#397033');
      px(hgctx, 1, 0, 12, 2, '#234720');
      px(hgctx, 2, 0, 10, 1, '#5ca654');
      this.propArt.set('hanging_grass', { base: hgc, w: 28, h: 34, anchorX: 14, anchorY: 0, hanging: true });
    }

    // 10. Crystals & Monoliths & Cave Mushroom
    const makeCrystal = (key: string, dark: string, mid: string, hi: string) => {
      const [xc, xctx] = makeCanvas(32, 44);
      px(xctx, 5, 8, 6, 14, outline);
      px(xctx, 7, 3, 2, 6, outline);
      px(xctx, 2, 13, 4, 9, outline);
      px(xctx, 10, 12, 4, 10, outline);
      px(xctx, 6, 8, 4, 13, dark);
      px(xctx, 7, 4, 2, 17, mid);
      px(xctx, 7, 4, 1, 10, hi);
      px(xctx, 3, 14, 2, 7, mid);
      px(xctx, 11, 13, 2, 8, mid);
      this.propArt.set(key, { base: xc, w: 32, h: 44, anchorX: 16, anchorY: 44 });
    };
    makeCrystal('ice_crystal', '#2d7a9c', '#69c6e8', '#e3f9ff');
    makeCrystal('glow_crystal', '#1b7f94', '#40d6eb', '#d9feff');

    const [cm, cmc] = makeCanvas(28, 24);
    px(cmc, 6, 6, 2, 6, '#c7ced6');
    px(cmc, 3, 3, 8, 4, outline);
    px(cmc, 4, 4, 6, 2, '#3bc7db');
    px(cmc, 5, 3, 4, 1, '#9cf5ff');
    px(cmc, 5, 4, 1, 1, '#ffffff');
    this.propArt.set('cave_mushroom', { base: cm, w: 28, h: 24, anchorX: 14, anchorY: 24 });
  }

  private buildCropsAndEntities(): void {
    // 4 wheat growth stages in crisp pixel art (32x32)
    this.cropSprites = [0, 1, 2, 3].map((stage) => {
      const [c, ctx] = makeCanvas(32, 32);
      const col = stage >= 3 ? '#e8bd3a' : stage === 2 ? '#a9cf53' : '#5ea641';
      const hi = stage >= 3 ? '#fff099' : '#9ee06e';
      const h = stage === 0 ? 3 : stage === 1 ? 7 : stage === 2 ? 11 : 13;
      for (const ox of [3, 7, 11]) {
        px(ctx, ox, 16 - h, 2, h, col);
        px(ctx, ox, 16 - h, 1, Math.max(2, h - 2), hi);
        if (stage >= 2) {
          px(ctx, ox - 1, 15 - h, 3, 3, stage >= 3 ? '#f5cd4c' : '#8ac957');
          px(ctx, ox, 14 - h, 1, 2, hi);
        }
      }
      return c;
    });

    // Death Bag (leather adventurer pack with brass clasp)
    const [db, dbc] = makeCanvas(28, 24);
    px(dbc, 2, 2, 10, 9, '#1c130d');
    px(dbc, 3, 3, 8, 7, '#6b4222');
    px(dbc, 3, 3, 8, 2, '#996236');
    px(dbc, 6, 6, 2, 2, '#f2c14e');
    this.deathBagSprite = db;

    // Tidy, crisp classic pixel-art wildlife (clean silhouettes, slightly lower pixel count, 2 walk/hop frames facing right)
    const makeWild = (kind: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D, f: number) => void) => {
      this.wildlifeSprites.set(
        kind,
        [0, 1].map((f) => {
          const [c, ctx] = makeCanvas(w, h);
          draw(ctx, f);
          return c;
        })
      );
    };

    // 1. Rabbit (24x20 logical -> 48x40 canvas at 2px blocks)
    makeWild('rabbit', 48, 40, (ctx, f) => {
      const o = '#211b17';
      const hop = f === 1 ? -1 : 0;
      const ls = f === 1 ? 1 : 0;
      // Cotton tail
      px(ctx, 4, 13 + hop, 3, 3, o);
      px(ctx, 5, 13 + hop, 2, 2, '#f7f3eb');
      // Body outline & fur
      px(ctx, 6, 11 + hop, 9, 6, o);
      px(ctx, 7, 10 + hop, 7, 7, o);
      px(ctx, 7, 12 + hop, 7, 4, '#d1c7b6');
      px(ctx, 8, 11 + hop, 5, 2, '#ebe5d8');
      px(ctx, 9, 15 + hop, 4, 1, '#f7f3eb');
      // Hind foot & front paw
      px(ctx, 6 - ls, 16 + hop, 5, 3, o);
      px(ctx, 7 - ls, 17 + hop, 3, 1, '#e8e0d2');
      px(ctx, 13 + ls, 16 + hop, 3, 3, o);
      px(ctx, 14 + ls, 17 + hop, 1, 1, '#f7f3eb');
      // Ears
      px(ctx, 13, 2 + hop, 3, 6, o);
      px(ctx, 14, 3 + hop, 1, 4, '#c7bcae');
      px(ctx, 16, 2 + hop, 3, 7, o);
      px(ctx, 17, 3 + hop, 1, 4, '#f09aa7');
      // Head, eye & pink nose
      px(ctx, 13, 8 + hop, 7, 6, o);
      px(ctx, 14, 9 + hop, 5, 4, '#ebe5d8');
      px(ctx, 15, 9 + hop, 3, 1, '#f7f3eb');
      px(ctx, 17, 10 + hop, 1, 1, '#171310');
      px(ctx, 19, 11 + hop, 1, 1, '#ed8d9c');
    });

    // 2. Deer (32x28 logical -> 64x56 canvas at 2px blocks)
    makeWild('deer', 64, 56, (ctx, f) => {
      const o = '#21140b';
      const s = f === 1 ? 1 : -1;
      const b = f === 1 ? -1 : 0;
      // Far legs
      px(ctx, 8 - s, 18, 3, 9, o);
      px(ctx, 9 - s, 18, 1, 7, '#6e4727');
      px(ctx, 19 + s, 18, 3, 9, o);
      px(ctx, 20 + s, 18, 1, 7, '#6e4727');
      // Tail
      px(ctx, 5, 12 + b, 3, 3, o);
      px(ctx, 6, 13 + b, 1, 2, '#f5eee0');
      // Body & dappled spots
      px(ctx, 7, 12 + b, 16, 7, o);
      px(ctx, 8, 13 + b, 14, 5, '#9e6839');
      px(ctx, 9, 13 + b, 12, 2, '#cf945b');
      px(ctx, 10, 17 + b, 10, 1, '#efe5d1');
      px(ctx, 11, 14 + b, 1, 1, '#f2e4c9');
      px(ctx, 15, 15 + b, 1, 1, '#f2e4c9');
      px(ctx, 18, 14 + b, 1, 1, '#f2e4c9');
      // Near legs & hooves
      px(ctx, 10 + s, 18 + b, 3, 9, o);
      px(ctx, 11 + s, 18 + b, 1, 7, '#b57b47');
      px(ctx, 11 + s, 25 + b, 1, 1, '#1a1512');
      px(ctx, 17 - s, 18 + b, 3, 9, o);
      px(ctx, 18 - s, 18 + b, 1, 7, '#b57b47');
      px(ctx, 18 - s, 25 + b, 1, 1, '#1a1512');
      // Neck & chest
      px(ctx, 19, 8 + b, 5, 8, o);
      px(ctx, 20, 9 + b, 3, 7, '#a86e3b');
      px(ctx, 22, 10 + b, 1, 5, '#efe5d1');
      // Antlers
      px(ctx, 21, 2 + b, 1, 5, '#e8dbc1');
      px(ctx, 19, 3 + b, 2, 1, '#d9c9a9');
      px(ctx, 22, 3 + b, 2, 1, '#f5ebd6');
      px(ctx, 24, 1 + b, 1, 3, '#f5ebd6');
      // Ear, head, nose & eye
      px(ctx, 19, 6 + b, 3, 2, o);
      px(ctx, 20, 6 + b, 1, 1, '#d99e66');
      px(ctx, 21, 6 + b, 8, 5, o);
      px(ctx, 22, 7 + b, 6, 3, '#bd824c');
      px(ctx, 23, 7 + b, 4, 1, '#dfa56d');
      px(ctx, 24, 8 + b, 1, 1, '#171310');
      px(ctx, 28, 8 + b, 1, 1, '#1a1512');
    });

    // 3. Wolf (32x24 logical -> 64x48 canvas at 2px blocks)
    makeWild('wolf', 64, 48, (ctx, f) => {
      const o = '#191d24';
      const s = f === 1 ? 1 : -1;
      const b = f === 1 ? -1 : 0;
      // Bushy tail
      px(ctx, 2, 11 + b, 6, 4, o);
      px(ctx, 3, 12 + b, 4, 2, '#5c6875');
      px(ctx, 2, 12 + b, 2, 1, '#2f3740');
      // Far legs
      px(ctx, 9 - s, 16, 3, 7, o);
      px(ctx, 10 - s, 16, 1, 6, '#3d4652');
      px(ctx, 19 + s, 16, 3, 7, o);
      px(ctx, 20 + s, 16, 1, 6, '#3d4652');
      // Body with dark dorsal stripe & pale belly
      px(ctx, 7, 10 + b, 16, 7, o);
      px(ctx, 8, 11 + b, 14, 5, '#626e7d');
      px(ctx, 8, 11 + b, 12, 2, '#3a434f');
      px(ctx, 9, 15 + b, 12, 1, '#ccd6e0');
      // Thick shoulder ruff
      px(ctx, 18, 9 + b, 6, 8, o);
      px(ctx, 19, 10 + b, 4, 6, '#8492a1');
      px(ctx, 21, 12 + b, 2, 3, '#e1e8ef');
      // Near legs & paws
      px(ctx, 11 + s, 16 + b, 3, 7, o);
      px(ctx, 12 + s, 16 + b, 1, 5, '#6e7b8a');
      px(ctx, 12 + s, 21 + b, 2, 1, '#d2dbe3');
      px(ctx, 18 - s, 16 + b, 3, 7, o);
      px(ctx, 19 - s, 16 + b, 1, 5, '#6e7b8a');
      px(ctx, 19 - s, 21 + b, 2, 1, '#d2dbe3');
      // Pointed ears
      px(ctx, 21, 4 + b, 2, 4, o);
      px(ctx, 22, 5 + b, 1, 2, '#7c8a99');
      px(ctx, 24, 4 + b, 2, 4, o);
      px(ctx, 25, 5 + b, 1, 2, '#9aa8b8');
      // Head, muzzle, nose & amber eye
      px(ctx, 20, 7 + b, 7, 5, o);
      px(ctx, 21, 8 + b, 5, 3, '#72808f');
      px(ctx, 25, 8 + b, 5, 3, o);
      px(ctx, 25, 9 + b, 4, 1, '#cbd4de');
      px(ctx, 29, 8 + b, 1, 1, '#111417');
      px(ctx, 23, 8 + b, 1, 1, '#ffd166');
    });

    // 4. Grizzly Bear (36x28 logical -> 72x56 canvas at 2px blocks)
    makeWild('bear', 72, 56, (ctx, f) => {
      const o = '#1c120c';
      const s = f === 1 ? 1 : -1;
      const b = f === 1 ? -1 : 0;
      // Small round tail
      px(ctx, 4, 12 + b, 3, 3, o);
      px(ctx, 5, 13 + b, 1, 1, '#4f3321');
      // Far thick legs
      px(ctx, 8 - s, 18, 5, 9, o);
      px(ctx, 9 - s, 18, 3, 7, '#3d281a');
      px(ctx, 21 + s, 18, 5, 9, o);
      px(ctx, 22 + s, 18, 3, 7, '#3d281a');
      // Massive humped body
      px(ctx, 6, 9 + b, 21, 11, o);
      px(ctx, 16, 7 + b, 8, 4, o); // shoulder hump
      px(ctx, 7, 10 + b, 19, 9, '#5c3b25');
      px(ctx, 17, 8 + b, 6, 3, '#784e32');
      px(ctx, 8, 11 + b, 16, 2, '#825538');
      px(ctx, 8, 17 + b, 16, 2, '#3d2618');
      // Near clawed legs
      px(ctx, 10 + s, 18 + b, 5, 9, o);
      px(ctx, 11 + s, 18 + b, 3, 7, '#69442b');
      px(ctx, 13 + s, 25 + b, 2, 1, '#d6ccb8');
      px(ctx, 19 - s, 18 + b, 5, 9, o);
      px(ctx, 20 - s, 18 + b, 3, 7, '#69442b');
      px(ctx, 22 - s, 25 + b, 2, 1, '#d6ccb8');
      // Round ears
      px(ctx, 25, 6 + b, 3, 3, o);
      px(ctx, 26, 7 + b, 1, 1, '#7a5034');
      px(ctx, 29, 6 + b, 3, 3, o);
      px(ctx, 30, 7 + b, 1, 1, '#7a5034');
      // Broad head, tan snout, black nose & eye
      px(ctx, 24, 8 + b, 8, 7, o);
      px(ctx, 25, 9 + b, 6, 5, '#69442b');
      px(ctx, 26, 9 + b, 4, 2, '#87593b');
      px(ctx, 30, 10 + b, 4, 4, o);
      px(ctx, 30, 11 + b, 3, 2, '#ad8258');
      px(ctx, 33, 10 + b, 1, 1, '#120e0c');
      px(ctx, 27, 10 + b, 1, 1, '#14100d');
    });
  }
}
