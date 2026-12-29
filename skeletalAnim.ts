import { AnimationState, ArmorTier, EnemyEntity } from './types';
import { SpriteAtlas } from './spriteAtlas';

interface Pose {
  pelvisY: number;
  torsoAngle: number;
  headAngle: number;
  leftShoulderAngle: number;
  leftElbowAngle: number;
  rightShoulderAngle: number;
  rightElbowAngle: number;
  leftHipAngle: number;
  leftKneeAngle: number;
  rightHipAngle: number;
  rightKneeAngle: number;
  scarfWave: number;
  squashX: number;
  squashY: number;
  weaponOffsetX: number;
  weaponOffsetY: number;
  weaponExtraAngle: number;
  drawBowString: number;
  muzzleFlash: boolean;
  slashArc: number; // 0..1 progress
  healGlow: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function computeHumanoidPose(
  state: AnimationState,
  t: number,
  aimAngle: number,
  facing: 1 | -1,
  actionProgress: number,
  bowCharge: number,
  aimGun = false
): Pose {
  const rawLocalAim = facing === 1 ? aimAngle : Math.PI - aimAngle;
  const normLocalAim = Math.atan2(Math.sin(rawLocalAim), Math.cos(rawLocalAim));
  const clampedAim = clamp(normLocalAim, -1.5, 1.45);

  const pose: Pose = {
    pelvisY: 0,
    torsoAngle: 0,
    headAngle: 0,
    leftShoulderAngle: 0.12,
    leftElbowAngle: -0.22,
    rightShoulderAngle: -0.1,
    rightElbowAngle: -0.28,
    leftHipAngle: 0,
    leftKneeAngle: 0.08,
    rightHipAngle: 0,
    rightKneeAngle: 0.08,
    scarfWave: Math.sin(t * 3.1) * 0.18,
    squashX: 1,
    squashY: 1,
    weaponOffsetX: 0,
    weaponOffsetY: 0,
    weaponExtraAngle: 0,
    drawBowString: 0,
    muzzleFlash: false,
    slashArc: 0,
    healGlow: 0,
  };

  switch (state) {
    case 'idle': {
      const breathe = Math.sin(t * 2.4);
      pose.pelvisY = breathe * 0.7;
      pose.torsoAngle = breathe * 0.025;
      pose.headAngle = -breathe * 0.02 + clampedAim * 0.25;
      pose.leftShoulderAngle = 0.14 + breathe * 0.04;
      pose.rightShoulderAngle = -0.12 - breathe * 0.04;
      pose.rightElbowAngle = -0.35;
      break;
    }
    case 'walk': {
      const s = Math.sin(t * 9.5);
      const c = Math.cos(t * 9.5);
      pose.pelvisY = -Math.abs(s) * 2.2;
      pose.torsoAngle = 0.08 + s * 0.04;
      pose.headAngle = -0.04 + clampedAim * 0.18;
      pose.leftHipAngle = s * 0.58;
      pose.rightHipAngle = -s * 0.58;
      pose.leftKneeAngle = Math.max(0.06, -c * 0.45);
      pose.rightKneeAngle = Math.max(0.06, c * 0.45);
      pose.leftShoulderAngle = -s * 0.5;
      pose.rightShoulderAngle = s * 0.46;
      pose.leftElbowAngle = -0.38;
      pose.rightElbowAngle = -0.45;
      pose.scarfWave = Math.sin(t * 9.5 - 0.8) * 0.4 + 0.35;
      break;
    }
    case 'run': {
      const s = Math.sin(t * 14.5);
      const c = Math.cos(t * 14.5);
      pose.pelvisY = -Math.abs(s) * 3.8;
      pose.torsoAngle = 0.24 + s * 0.06;
      pose.headAngle = -0.16 + clampedAim * 0.18;
      pose.leftHipAngle = s * 0.88;
      pose.rightHipAngle = -s * 0.88;
      pose.leftKneeAngle = Math.max(0.15, -c * 0.72);
      pose.rightKneeAngle = Math.max(0.15, c * 0.72);
      pose.leftShoulderAngle = -s * 0.78;
      pose.rightShoulderAngle = s * 0.72;
      pose.leftElbowAngle = -0.78;
      pose.rightElbowAngle = -0.82;
      pose.scarfWave = Math.sin(t * 15 - 0.7) * 0.5 + 0.78;
      break;
    }
    case 'jump': {
      pose.pelvisY = -2;
      pose.torsoAngle = -0.06;
      pose.leftHipAngle = -0.35;
      pose.leftKneeAngle = 0.72;
      pose.rightHipAngle = 0.25;
      pose.rightKneeAngle = 0.38;
      pose.leftShoulderAngle = -0.58;
      pose.rightShoulderAngle = 0.35;
      pose.scarfWave = 0.85;
      pose.squashX = 0.92;
      pose.squashY = 1.09;
      break;
    }
    case 'fall': {
      pose.torsoAngle = 0.1;
      pose.leftHipAngle = 0.24;
      pose.leftKneeAngle = 0.52;
      pose.rightHipAngle = -0.22;
      pose.rightKneeAngle = 0.65;
      pose.leftShoulderAngle = -1.2;
      pose.rightShoulderAngle = -0.95;
      pose.scarfWave = -0.75 + Math.sin(t * 16) * 0.25;
      pose.squashX = 0.94;
      pose.squashY = 1.06;
      break;
    }
    case 'land': {
      const k = Math.sin(clamp(t, 0, 1) * Math.PI);
      pose.pelvisY = 4.2 * k;
      pose.torsoAngle = 0.18 * k;
      pose.leftHipAngle = -0.38 * k;
      pose.leftKneeAngle = 0.68 * k;
      pose.rightHipAngle = -0.32 * k;
      pose.rightKneeAngle = 0.62 * k;
      pose.squashX = 1 + 0.14 * k;
      pose.squashY = 1 - 0.14 * k;
      break;
    }
    case 'climb': {
      const s = Math.sin(t * 8.2);
      pose.pelvisY = s * 1.4;
      pose.leftShoulderAngle = -1.8 + s * 0.5;
      pose.rightShoulderAngle = -1.8 - s * 0.5;
      pose.leftElbowAngle = -0.65;
      pose.rightElbowAngle = -0.65;
      pose.leftHipAngle = -0.35 - s * 0.45;
      pose.rightHipAngle = -0.35 + s * 0.45;
      pose.leftKneeAngle = 0.85;
      pose.rightKneeAngle = 0.85;
      break;
    }
    case 'mine':
    case 'chop': {
      const p = clamp(actionProgress, 0, 1);
      // Anticipation windup -> crisp impact follow-through
      const swing = p < 0.35 ? -1.85 + p * 0.3 : -1.75 + Math.pow((p - 0.35) / 0.65, 0.55) * 2.95;
      pose.torsoAngle = 0.12 + swing * 0.12;
      pose.headAngle = clampedAim * 0.25;
      pose.rightShoulderAngle = swing + clampedAim * 0.4;
      pose.rightElbowAngle = -0.25;
      pose.leftShoulderAngle = -0.4 + swing * 0.35;
      pose.leftElbowAngle = -0.5;
      pose.weaponExtraAngle = state === 'chop' ? 0.22 : 0.08;
      if (p > 0.38 && p < 0.72) pose.slashArc = (p - 0.38) / 0.34;
      break;
    }
    case 'melee': {
      const p = clamp(actionProgress, 0, 1);
      const ease = p < 0.22 ? -2.2 * (p / 0.22) : -2.2 + ((p - 0.22) / 0.78) * 3.55;
      pose.torsoAngle = 0.2 + Math.sin(p * Math.PI) * 0.22;
      pose.rightShoulderAngle = ease + clampedAim * 0.45;
      pose.rightElbowAngle = -0.1;
      pose.leftShoulderAngle = 0.55;
      pose.leftHipAngle = -0.25;
      pose.rightHipAngle = 0.32;
      pose.weaponExtraAngle = 0.3;
      if (p > 0.2 && p < 0.76) pose.slashArc = (p - 0.2) / 0.56;
      break;
    }
    case 'bow': {
      pose.torsoAngle = -0.05;
      pose.headAngle = clampedAim * 0.55;
      pose.rightShoulderAngle = clampedAim - 1.52;
      pose.rightElbowAngle = -0.05;
      pose.leftShoulderAngle = clampedAim - 1.48;
      pose.leftElbowAngle = -1.25 - bowCharge * 0.3;
      pose.drawBowString = clamp(0.35 + bowCharge * 0.65, 0, 1);
      break;
    }
    case 'gun': {
      const p = clamp(actionProgress, 0, 1);
      const recoil = p < 0.3 ? (1 - p / 0.3) * 0.24 : 0;
      pose.torsoAngle = -0.04 - recoil * 0.22;
      pose.headAngle = clampedAim * 0.48;
      pose.rightElbowAngle = -0.18;
      pose.rightShoulderAngle = clampedAim - Math.PI / 2 - pose.torsoAngle - pose.rightElbowAngle - recoil;
      pose.leftElbowAngle = -0.44;
      pose.leftShoulderAngle = clampedAim - Math.PI / 2 - pose.torsoAngle - pose.leftElbowAngle + 0.14 - recoil * 0.55;
      pose.weaponOffsetX = -recoil * 12;
      pose.muzzleFlash = p > 0 && p < 0.24;
      break;
    }
    case 'throw': {
      const p = clamp(actionProgress, 0, 1);
      pose.torsoAngle = p < 0.4 ? -0.35 : 0.28;
      pose.rightShoulderAngle = p < 0.4 ? -2.4 : -0.4 + p * 0.8;
      pose.leftShoulderAngle = -0.4;
      break;
    }
    case 'build': {
      const p = clamp(actionProgress, 0, 1);
      const tap = Math.sin(p * Math.PI * 2);
      pose.rightShoulderAngle = -0.8 + tap * 0.55;
      pose.rightElbowAngle = -0.4;
      pose.leftShoulderAngle = -0.5;
      break;
    }
    case 'heal': {
      const p = clamp(actionProgress, 0, 1);
      pose.pelvisY = Math.sin(t * 6) * 0.6;
      pose.rightShoulderAngle = -0.95;
      pose.rightElbowAngle = -1.1;
      pose.leftShoulderAngle = -0.85;
      pose.leftElbowAngle = -1.05;
      pose.healGlow = Math.sin(p * Math.PI);
      break;
    }
    case 'crouch': {
      const breathe = Math.sin(t * 2.8);
      pose.pelvisY = 7.5 + breathe * 0.4;
      pose.torsoAngle = 0.22;
      pose.headAngle = -0.14 + clampedAim * 0.25;
      pose.leftHipAngle = -0.78;
      pose.leftKneeAngle = 1.25;
      pose.rightHipAngle = -0.55;
      pose.rightKneeAngle = 1.05;
      pose.leftShoulderAngle = 0.25;
      pose.leftElbowAngle = -0.65;
      pose.rightShoulderAngle = -0.18;
      pose.rightElbowAngle = -0.55;
      pose.squashX = 1.04;
      pose.squashY = 0.96;
      break;
    }
    case 'reload': {
      const p = clamp(actionProgress, 0, 1);
      const pump = Math.sin(p * Math.PI * 2);
      pose.torsoAngle = 0.06;
      pose.headAngle = 0.14 + clampedAim * 0.2;
      pose.rightShoulderAngle = -0.65;
      pose.rightElbowAngle = -0.95;
      pose.leftShoulderAngle = -0.55 + pump * 0.28;
      pose.leftElbowAngle = -1.15 - pump * 0.2;
      pose.weaponOffsetX = pump * 2.5;
      pose.weaponOffsetY = 2;
      pose.weaponExtraAngle = -0.35;
      break;
    }
    case 'hurt': {
      pose.torsoAngle = -0.34;
      pose.headAngle = -0.28;
      pose.leftShoulderAngle = -0.8;
      pose.rightShoulderAngle = 0.65;
      pose.squashX = 1.08;
      pose.squashY = 0.92;
      break;
    }
    case 'death': {
      const p = clamp(t * 2.5, 0, 1);
      pose.torsoAngle = -1.48 * p;
      pose.pelvisY = 12 * p;
      pose.leftHipAngle = 0.2 * p;
      pose.rightHipAngle = -0.3 * p;
      pose.leftShoulderAngle = -1.1 * p;
      pose.rightShoulderAngle = 1.2 * p;
      break;
    }
  }

  // Continuously raise and aim both arms along the laser direction whenever a firearm is equipped
  if (
    aimGun &&
    (state === 'idle' ||
      state === 'walk' ||
      state === 'run' ||
      state === 'jump' ||
      state === 'fall' ||
      state === 'land' ||
      state === 'crouch')
  ) {
    const breathAim = state === 'idle' ? Math.sin(t * 2.4) * 0.015 : 0;
    pose.headAngle = clampedAim * 0.48;
    pose.rightElbowAngle = -0.18;
    pose.rightShoulderAngle = clampedAim + breathAim - Math.PI / 2 - pose.torsoAngle - pose.rightElbowAngle;
    pose.leftElbowAngle = -0.44;
    pose.leftShoulderAngle = clampedAim + breathAim - Math.PI / 2 - pose.torsoAngle - pose.leftElbowAngle + 0.14;
  }

  return pose;
}

const ARMOR_PALETTES: Record<ArmorTier, { main: string; hi: string; dark: string; trim: string }> = {
  none: { main: '#3c5468', hi: '#5a7891', dark: '#243542', trim: '#c7974a' },
  leather: { main: '#82522d', hi: '#b57b4a', dark: '#4f2f17', trim: '#d6b47a' },
  iron: { main: '#8496a8', hi: '#d6e4f2', dark: '#495663', trim: '#f2f7fc' },
  frost: { main: '#4ea9cc', hi: '#c9f3ff', dark: '#276580', trim: '#e6fbff' },
  obsidian: { main: '#3b2c4f', hi: '#8d5ec2', dark: '#1e1529', trim: '#59dcf5' },
};

export interface HumanoidAppearance {
  skinColor: string;
  hairColor: string;
  outfitColor: string;
  scarfColor: string;
  headArmor: ArmorTier;
  chestArmor: ArmorTier;
  legsArmor: ArmorTier;
  equippedSpriteKey: string | null;
  equippedKind?: string;
  headgear?: 'ranger' | 'hood' | 'raider_helm' | 'desert_wrap' | 'fur_hood';
}

// Tapered non-Minecraft pixel limb helper (stepped rounded ends, never flat boxy rectangles)
function drawPixelLimb(
  ctx: CanvasRenderingContext2D,
  len: number,
  topW: number,
  botW: number,
  fill: string,
  outline: string,
  hi?: string,
  cuffColor?: string
): void {
  const halfT = Math.round(topW / 2);
  const halfB = Math.round(botW / 2);
  const steps = Math.max(2, Math.floor(len / 2));
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    const hw = Math.round(halfT * (1 - t) + halfB * t);
    const y = i * 2;
    ctx.fillStyle = outline;
    ctx.fillRect(-hw - 1, y - (i === 0 ? 1 : 0), hw * 2 + 2, i === steps - 1 ? 3 : 2);
    ctx.fillStyle = fill;
    ctx.fillRect(-hw, y, hw * 2, 2);
    if (hi && hw >= 2) {
      ctx.fillStyle = hi;
      ctx.fillRect(-hw, y, 1.5, 2);
    }
  }
  if (cuffColor) {
    ctx.fillStyle = outline;
    ctx.fillRect(-halfB - 1, len - 3, halfB * 2 + 2, 3);
    ctx.fillStyle = cuffColor;
    ctx.fillRect(-halfB, len - 2, halfB * 2, 2);
  }
}

export function drawSkeletalHumanoid(
  ctx: CanvasRenderingContext2D,
  atlas: SpriteAtlas,
  cx: number,
  footY: number,
  facing: 1 | -1,
  state: AnimationState,
  animTime: number,
  aimAngle: number,
  actionProgress: number,
  bowCharge: number,
  hitFlash: number,
  app: HumanoidAppearance
): void {
  const pose = computeHumanoidPose(
    state,
    animTime,
    aimAngle,
    facing,
    actionProgress,
    bowCharge,
    app.equippedKind === 'gun'
  );

  const chestPal =
    app.chestArmor !== 'none'
      ? ARMOR_PALETTES[app.chestArmor]
      : { main: app.outfitColor, hi: '#82a7c2', dark: '#222d38', trim: '#d6a251' };
  const legPal =
    app.legsArmor !== 'none'
      ? ARMOR_PALETTES[app.legsArmor]
      : { main: '#383430', hi: '#59534c', dark: '#1f1c1a', trim: '#78563a' };
  const headPal = app.headArmor !== 'none' ? ARMOR_PALETTES[app.headArmor] : null;
  const outline = '#14181f';

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.translate(Math.round(cx), Math.round(footY));

  // Crisp pixel ground shadow (stepped pixel oval)
  if (state !== 'jump' && state !== 'fall') {
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.fillRect(-10, -1, 20, 2);
    ctx.fillRect(-7, -2, 14, 4);
  }

  ctx.scale(facing * pose.squashX, pose.squashY);
  // Pelvis sits 19px above feet for sleek non-blocky heroic survival proportions
  ctx.translate(0, -19 + pose.pelvisY);

  // Back arm (left) - tapered coat sleeve + bare forearm & gloved hand
  ctx.save();
  ctx.translate(-3, -13);
  ctx.rotate(pose.torsoAngle + pose.leftShoulderAngle);
  drawPixelLimb(ctx, 8, 4, 3, chestPal.dark, outline);
  ctx.translate(0, 7);
  ctx.rotate(pose.leftElbowAngle);
  drawPixelLimb(ctx, 7, 3, 2, app.skinColor, outline, undefined, '#3b281c');
  ctx.restore();

  // Back leg (left) - tapered trousers & cuffed survival boot
  ctx.save();
  ctx.translate(-2, 0);
  ctx.rotate(pose.leftHipAngle);
  drawPixelLimb(ctx, 9, 5, 4, legPal.dark, outline);
  ctx.translate(0, 9);
  ctx.rotate(pose.leftKneeAngle);
  drawPixelLimb(ctx, 9, 4, 3, '#3b2619', outline, undefined, '#24170f');
  ctx.fillStyle = outline;
  ctx.fillRect(-3, 7, 8, 4);
  ctx.fillStyle = '#523420';
  ctx.fillRect(-2, 8, 6, 2);
  ctx.restore();

  // Stepped flowing scarf / cape tail
  ctx.save();
  ctx.translate(-4, -14);
  ctx.rotate(pose.torsoAngle + pose.scarfWave * 0.65 + 0.35);
  ctx.fillStyle = outline;
  ctx.fillRect(-9, -1, 9, 5);
  ctx.fillRect(-12, 0, 4, 3);
  ctx.fillStyle = app.scarfColor;
  ctx.fillRect(-8, 0, 7, 3);
  ctx.fillRect(-11, 1, 3, 2);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(-8, 0, 7, 1);
  ctx.restore();

  // Rounded adventurer rucksack + bedroll strapped to back
  ctx.save();
  ctx.rotate(pose.torsoAngle);
  ctx.fillStyle = outline;
  ctx.fillRect(-10, -14, 7, 12);
  ctx.fillRect(-9, -17, 6, 4); // bedroll outline
  ctx.fillStyle = '#6e4727';
  ctx.fillRect(-9, -13, 5, 10);
  ctx.fillStyle = '#9e6c3f';
  ctx.fillRect(-9, -13, 5, 3);
  ctx.fillStyle = '#4f6b47'; // rolled tarp bedroll
  ctx.fillRect(-8, -16, 4, 2);
  ctx.fillStyle = '#e0b353';
  ctx.fillRect(-7, -9, 2, 2);
  ctx.restore();

  // Tapered Survival Torso (broad shoulder collar tapering cleanly to belted waist — NOT a Minecraft rectangle!)
  ctx.save();
  ctx.rotate(pose.torsoAngle);
  // Outline silhouette (wider shoulders -6..6, narrower waist -4..4)
  ctx.fillStyle = outline;
  ctx.fillRect(-6, -16, 12, 7);
  ctx.fillRect(-5, -9, 10, 10);
  ctx.fillRect(-4, 0, 8, 3);
  // Main tunic/armor body
  ctx.fillStyle = chestPal.main;
  ctx.fillRect(-5, -15, 10, 6);
  ctx.fillRect(-4, -9, 8, 9);
  // Highlight shoulder + sternum fold
  ctx.fillStyle = chestPal.hi;
  ctx.fillRect(-5, -15, 4, 5);
  ctx.fillRect(-4, -9, 3, 7);
  // Diagonal leather bandolier strap
  ctx.fillStyle = '#4f311c';
  ctx.fillRect(-4, -14, 2, 2);
  ctx.fillRect(-2, -12, 2, 2);
  ctx.fillRect(0, -10, 2, 2);
  ctx.fillRect(2, -8, 2, 2);
  // Belt + brass buckle
  ctx.fillStyle = '#291e16';
  ctx.fillRect(-4, -2, 8, 3);
  ctx.fillStyle = '#e3b859';
  ctx.fillRect(0, -2, 3, 2);
  // Armor shoulder pad & emblem
  if (app.chestArmor !== 'none') {
    ctx.fillStyle = chestPal.trim;
    ctx.fillRect(-6, -15, 12, 2);
    if (app.chestArmor === 'obsidian') {
      ctx.fillStyle = '#59dcf5';
      ctx.fillRect(0, -11, 2, 4);
    }
  }
  // Scarf wrap around neck
  ctx.fillStyle = app.scarfColor;
  ctx.fillRect(-5, -16, 10, 3);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(-4, -16, 8, 1);

  // Sculpted Rounded Pixel Head (chamfered cranium + jaw + expressive nose + hair/headgear — NEVER a square block)
  ctx.save();
  ctx.translate(0, -17);
  ctx.rotate(pose.headAngle);
  // Rounded cranium outline (narrower crown and chin)
  ctx.fillStyle = outline;
  ctx.fillRect(-4, -12, 8, 2);
  ctx.fillRect(-6, -10, 12, 7);
  ctx.fillRect(-5, -3, 10, 3);
  ctx.fillRect(5, -6, 2, 2); // subtle nose profile
  // Face fill
  ctx.fillStyle = app.skinColor;
  ctx.fillRect(-4, -10, 9, 8);
  ctx.fillRect(-3, -2, 7, 2);
  ctx.fillRect(4, -6, 2, 2); // nose
  // Warm cheek/neck shadow
  ctx.fillStyle = 'rgba(130, 68, 45, 0.25)';
  ctx.fillRect(-4, -3, 7, 2);
  // Sculpted hair silhouette
  ctx.fillStyle = app.hairColor;
  ctx.fillRect(-5, -11, 9, 3);
  ctx.fillRect(-6, -9, 3, 5);
  ctx.fillRect(2, -10, 3, 2);
  // Crisp anime-pixel eye + glint
  ctx.fillStyle = '#181c22';
  ctx.fillRect(2, -7, 2, 3);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(2, -7, 1, 1);

  // Equipped Armor Helmet OR Character Headgear (distinct identity per survivor!)
  if (headPal) {
    ctx.fillStyle = outline;
    ctx.fillRect(-6, -13, 12, 3);
    ctx.fillRect(-7, -11, 14, 4);
    ctx.fillStyle = headPal.main;
    ctx.fillRect(-5, -12, 10, 5);
    ctx.fillStyle = headPal.hi;
    ctx.fillRect(-4, -12, 8, 2);
    if (app.headArmor === 'iron' || app.headArmor === 'obsidian') {
      ctx.fillStyle = headPal.dark;
      ctx.fillRect(3, -8, 2, 5);
    } else if (app.headArmor === 'leather') {
      ctx.fillStyle = headPal.trim;
      ctx.fillRect(-5, -8, 11, 2);
    }
  } else if (app.headgear === 'hood') {
    // Forest Scout Hood (Elena)
    ctx.fillStyle = outline;
    ctx.fillRect(-7, -13, 13, 5);
    ctx.fillRect(-7, -8, 4, 6);
    ctx.fillStyle = app.outfitColor;
    ctx.fillRect(-6, -12, 11, 4);
    ctx.fillRect(-6, -8, 3, 5);
    ctx.fillStyle = app.scarfColor;
    ctx.fillRect(3, -10, 3, 2);
  } else if (app.headgear === 'raider_helm') {
    // Raider Scrap Helm (Rowan)
    ctx.fillStyle = outline;
    ctx.fillRect(-6, -13, 12, 5);
    ctx.fillRect(2, -16, 2, 3); // horn crest
    ctx.fillStyle = '#6e7b87';
    ctx.fillRect(-5, -12, 10, 4);
    ctx.fillStyle = '#d9b56c';
    ctx.fillRect(2, -15, 2, 3);
  } else if (app.headgear === 'desert_wrap') {
    // Desert Nomad Scarf (Zara)
    ctx.fillStyle = outline;
    ctx.fillRect(-6, -13, 12, 5);
    ctx.fillStyle = '#d4b379';
    ctx.fillRect(-5, -12, 10, 4);
    ctx.fillStyle = app.scarfColor;
    ctx.fillRect(-5, -9, 10, 2);
  } else if (app.headgear === 'fur_hood') {
    // Tundra Fur Parka Hood (Kael)
    ctx.fillStyle = outline;
    ctx.fillRect(-7, -13, 13, 6);
    ctx.fillStyle = '#384c5e';
    ctx.fillRect(-6, -12, 10, 4);
    ctx.fillStyle = '#e8edf2'; // fur rim
    ctx.fillRect(3, -12, 2, 5);
  } else {
    // Ranger headband / scout cap visor
    ctx.fillStyle = app.scarfColor;
    ctx.fillRect(-6, -10, 11, 2);
    ctx.fillStyle = '#fff0c4';
    ctx.fillRect(4, -10, 2, 1);
  }
  ctx.restore(); // end head

  ctx.restore(); // end torso before front leg

  // Front leg (right) - tapered thigh + boot
  ctx.save();
  ctx.translate(2, 0);
  ctx.rotate(pose.rightHipAngle);
  drawPixelLimb(ctx, 9, 5, 4, legPal.main, outline, legPal.hi);
  ctx.translate(0, 9);
  ctx.rotate(pose.rightKneeAngle);
  drawPixelLimb(ctx, 9, 4, 3, '#543522', outline, '#7a5034', '#2e1c11');
  ctx.fillStyle = outline;
  ctx.fillRect(-3, 7, 8, 4);
  ctx.fillStyle = '#754c2e';
  ctx.fillRect(-2, 8, 6, 2);
  ctx.fillStyle = '#a36e46';
  ctx.fillRect(-2, 8, 3, 1);
  ctx.restore();

  // Front arm (right) + Hand + Weapon Attachment
  ctx.save();
  ctx.rotate(pose.torsoAngle);
  ctx.translate(2, -13);
  ctx.rotate(pose.rightShoulderAngle);
  drawPixelLimb(ctx, 8, 4, 3, chestPal.main, outline, chestPal.hi);
  ctx.translate(0, 7);
  ctx.rotate(pose.rightElbowAngle);
  drawPixelLimb(ctx, 7, 3, 2, app.skinColor, outline, undefined, '#4f3321');

  // Hand socket / Weapon attachment
  if (app.equippedSpriteKey) {
    const spr = atlas.itemSprites.get(app.equippedSpriteKey) || atlas.tileVariants.get(0)?.[0];
    if (spr) {
      ctx.save();
      ctx.translate(pose.weaponOffsetX + 2, pose.weaponOffsetY + 5);
      if (app.equippedKind === 'bow') {
        ctx.rotate(1.48);
        ctx.drawImage(spr, -12, -16, 26, 26);
        if (pose.drawBowString > 0) {
          ctx.fillStyle = '#f2e6cf';
          ctx.fillRect(3, -12, 1, 22);
        }
      } else if (app.equippedKind === 'gun') {
        const isSniperSpr = app.equippedSpriteKey === 'item_sniper_rifle';
        ctx.rotate(Math.PI / 2 + pose.weaponExtraAngle);
        if (isSniperSpr) {
          ctx.drawImage(spr, -14, -20, 38, 38);
        } else {
          ctx.drawImage(spr, -10, -14, 28, 28);
        }
        if (pose.muzzleFlash) {
          const fx = isSniperSpr ? 22 : 16;
          ctx.fillStyle = '#ffbe45';
          ctx.fillRect(fx, -6, 8, 6);
          ctx.fillRect(fx + 2, -8, 4, 10);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(fx + 1, -4, 4, 3);
        }
      } else {
        ctx.rotate(pose.weaponExtraAngle + 0.65);
        ctx.drawImage(spr, -4, -22, 26, 26);
      }
      ctx.restore();
    }
  }
  // Fist pixel wrap over weapon hilt
  ctx.fillStyle = outline;
  ctx.fillRect(-1, 5, 4, 4);
  ctx.fillStyle = app.skinColor;
  ctx.fillRect(0, 6, 2, 2);
  ctx.restore(); // end front arm

  // Crisp stepped pixel slash trail for melee / pickaxe / axe
  if (pose.slashArc > 0) {
    const alpha = Math.sin(pose.slashArc * Math.PI) * 0.72;
    ctx.save();
    ctx.translate(6, -12);
    ctx.fillStyle =
      app.equippedSpriteKey === 'item_crystal_sword'
        ? `rgba(110, 232, 255, ${alpha})`
        : `rgba(255, 240, 200, ${alpha})`;
    const steps = 6;
    for (let s = 0; s < steps; s++) {
      const a = -1.2 + pose.slashArc * 0.4 + s * 0.22;
      const sx = Math.round(Math.cos(a) * 24);
      const sy = Math.round(Math.sin(a) * 24);
      ctx.fillRect(sx - 2, sy - 2, 4, 4);
    }
    ctx.restore();
  }

  // Pixel healing sparkles
  if (pose.healGlow > 0) {
    ctx.fillStyle = `rgba(110, 238, 165, ${pose.healGlow * 0.85})`;
    const r = Math.round(14 + (1 - pose.healGlow) * 6);
    for (let k = 0; k < 4; k++) {
      const a = k * 1.57 + animTime * 3;
      ctx.fillRect(Math.round(Math.cos(a) * r), Math.round(-14 + Math.sin(a) * r), 3, 3);
    }
  }

  // Tightly fitted hit flash
  if (hitFlash > 0) {
    ctx.fillStyle = `rgba(255, 130, 115, ${Math.min(0.42, hitFlash * 0.6)})`;
    ctx.fillRect(-5, -16, 10, 17);
    ctx.fillRect(-5, -28, 10, 11);
  }

  ctx.restore();
}

export function drawEnemy(
  ctx: CanvasRenderingContext2D,
  e: EnemyEntity
): void {
  const cx = e.x + e.width / 2;
  const footY = e.y + e.height;
  const t = e.animTime;
  const moveAmp = e.animState === 'walk' || e.animState === 'run' ? 1 : 0.25;

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.translate(Math.round(cx), Math.round(footY));
  if (e.deadTimer > 0) {
    ctx.globalAlpha = Math.max(0, 1 - e.deadTimer * 2);
    ctx.rotate(e.facing * Math.min(1.4, e.deadTimer * 4));
  }

  // Stepped pixel ground shadow
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  const sw = Math.round(e.width * 0.42);
  ctx.fillRect(-sw, -2, sw * 2, 3);

  ctx.scale(e.facing, 1);

  if (e.kind === 'moss_stalker') {
    const bob = Math.round(Math.sin(t * 7) * 2 * moveAmp);
    const step = Math.round(Math.sin(t * 9) * 4 * moveAmp);
    ctx.fillStyle = '#1b2b18';
    ctx.fillRect(-8 + step, -10, 4, 10);
    ctx.fillRect(4 - step, -10, 4, 10);
    // Hunched organic mossy silhouette (stepped outline)
    ctx.fillRect(-13, -24 + bob, 26, 15);
    ctx.fillRect(-10, -28 + bob, 20, 6);
    ctx.fillStyle = '#3a6631';
    ctx.fillRect(-11, -23 + bob, 22, 12);
    ctx.fillRect(-8, -26 + bob, 16, 4);
    ctx.fillStyle = '#609e47';
    ctx.fillRect(-10, -25 + bob, 19, 4);
    // Leaf crest
    ctx.fillStyle = '#87c959';
    ctx.fillRect(-7, -31 + bob, 4, 4);
    ctx.fillRect(-1, -32 + bob, 5, 5);
    ctx.fillStyle = '#ffc94d';
    ctx.fillRect(4, -20 + bob, 4, 3);
  } else if (e.kind === 'dune_scorpion') {
    const sc = Math.round(Math.sin(t * 14) * 2.5 * moveAmp);
    // Stepped curved tail segments
    ctx.fillStyle = '#361e12';
    ctx.fillRect(-15, -18, 5, 8);
    ctx.fillRect(-17, -26, 5, 9);
    ctx.fillRect(-14, -31 + sc, 8, 5);
    ctx.fillStyle = '#b86832';
    ctx.fillRect(-14, -17, 3, 7);
    ctx.fillRect(-16, -25, 3, 8);
    ctx.fillRect(-13, -30 + sc, 6, 3);
    ctx.fillStyle = '#9ef056';
    ctx.fillRect(-7, -31 + sc, 4, 4);
    // Chitin legs
    ctx.fillStyle = '#472816';
    for (let i = -1; i <= 1; i++) {
      ctx.fillRect(i * 6 - 1, -7, 3, 7 + (i % 2 === 0 ? Math.sign(sc) : 0));
    }
    // Tapered carapace
    ctx.fillStyle = '#361e12';
    ctx.fillRect(-13, -15, 24, 9);
    ctx.fillStyle = '#c47135';
    ctx.fillRect(-11, -14, 20, 6);
    ctx.fillStyle = '#e89d5d';
    ctx.fillRect(-9, -14, 15, 2);
    // Snapping pincers
    ctx.fillStyle = '#9c5222';
    ctx.fillRect(10, -13 + Math.round(sc * 0.4), 9, 4);
    ctx.fillRect(12, -8 - Math.round(sc * 0.4), 7, 3);
    ctx.fillStyle = '#ff6b4a';
    ctx.fillRect(7, -12, 2, 2);
  } else if (e.kind === 'frost_golem') {
    const bob = Math.round(Math.abs(Math.sin(t * 4.5)) * 2.5 * moveAmp);
    ctx.fillStyle = '#1a303f';
    ctx.fillRect(-11, -15, 8, 15);
    ctx.fillRect(3, -15, 8, 15);
    ctx.fillStyle = '#5eb0d4';
    ctx.fillRect(-9, -13, 5, 11);
    ctx.fillRect(5, -13, 5, 11);
    // Broad horned torso
    ctx.fillStyle = '#1a303f';
    ctx.fillRect(-16, -38 - bob, 32, 24);
    ctx.fillRect(-12, -43 - bob, 24, 6);
    ctx.fillStyle = '#6ec2e3';
    ctx.fillRect(-14, -36 - bob, 28, 21);
    ctx.fillStyle = '#c8f3ff';
    ctx.fillRect(-13, -38 - bob, 26, 4);
    // Ice crystal shoulder spike
    ctx.fillStyle = '#9de4fc';
    ctx.fillRect(-15, -45 - bob, 4, 7);
    ctx.fillRect(-13, -49 - bob, 2, 4);
    ctx.fillStyle = '#e8fdff';
    ctx.fillRect(-4, -29 - bob, 8, 8);
    ctx.fillStyle = '#29c4ff';
    ctx.fillRect(-2, -27 - bob, 4, 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(3, -36 - bob, 5, 3);
  } else if (e.kind === 'cave_crawler') {
    const sc = Math.round(Math.sin(t * 16) * 3 * moveAmp);
    ctx.fillStyle = '#1c1d24';
    for (let i = -2; i <= 2; i += 2) {
      ctx.fillRect(i * 5 - 1 + (i === 0 ? -sc : sc), -9, 3, 9);
    }
    ctx.fillStyle = '#1b1d26';
    ctx.fillRect(-15, -17, 29, 10);
    ctx.fillRect(-11, -19, 21, 3);
    ctx.fillStyle = '#40485c';
    ctx.fillRect(-13, -16, 25, 7);
    ctx.fillStyle = '#6e7b96';
    ctx.fillRect(-10, -16, 18, 2);
    ctx.fillStyle = '#42e8f5';
    ctx.fillRect(8, -14, 3, 3);
    ctx.fillRect(12, -13, 2, 2);
    ctx.fillStyle = '#b9c8e0';
    ctx.fillRect(13, -9, 5, 2);
  }

  if (e.hitFlash > 0) {
    ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.65, e.hitFlash)})`;
    ctx.fillRect(-e.width * 0.5, -e.height - 4, e.width, e.height + 4);
  }

  ctx.restore();

  if (e.hp < e.maxHp && e.deadTimer === 0) {
    const bw = 32;
    const bx = Math.round(cx - bw / 2);
    const by = Math.round(e.y - 12);
    ctx.fillStyle = 'rgba(15, 20, 26, 0.85)';
    ctx.fillRect(bx - 1, by - 1, bw + 2, 6);
    ctx.fillStyle = '#e04f4f';
    ctx.fillRect(bx, by, Math.max(0, Math.round((e.hp / e.maxHp) * bw)), 4);
  }
}
