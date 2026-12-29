import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Backpack,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  Compass,
  Crosshair,
  DoorOpen,
  Droplets,
  Flag,
  Flame,
  Hammer,
  Hand,
  Heart,
  Map as MapIcon,
  MessageCircle,
  Moon,
  Move,
  Package,
  Pickaxe,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings,
  Shield,
  Sprout,
  Sun,
  Swords,
  ThermometerSnowflake,
  Utensils,
  Wrench,
  X,
} from 'lucide-react';
import { BIOME_LABELS, HOTBAR_SIZE, ITEMS, TILE_META } from '../game/constants';
import { getText } from '../game/i18n';
import { ControlOffsets, EngineSnapshot, InteractionPrompt, PanelId } from '../game/types';

interface HUDProps {
  snap: EngineSnapshot;
  activePanel: PanelId;
  getIcon: (key: string) => string;
  onTogglePanel: (p: PanelId) => void;
  onSelectHotbar: (i: number) => void;
  onUseHotbar: (i: number) => void;
  onInteract: (prompt?: InteractionPrompt) => void;
  onDismissDialogue: () => void;
  onCancelBuild: () => void;
  onTouchMove: (x: number, y: number) => void;
  onTouchJump: () => void;
  onTouchJumpHeld: (down: boolean) => void;
  onTouchPlace: (down: boolean) => void;
  onTouchShoot: (active: boolean, aimX: number, aimY: number) => void;
  onReload: () => void;
  onToggleScope: () => void;
  onDropPlatform: () => void;
  onTouchClimbUp: (down: boolean) => void;
  onTouchClimbDown: (down: boolean) => void;
  onTouchFire: (down: boolean) => void;
  onRenderMinimap: (canvas: HTMLCanvasElement) => void;
  isRotated: boolean;
  onToggleRotate: () => void;
  isEditingLayout: boolean;
  onDoneEditLayout: () => void;
  onUpdateOffsets: (partial: Partial<ControlOffsets>) => void;
  onResetLayout: () => void;
}

function formatClock(timeOfDay: number): string {
  const totalMinutes = Math.floor(timeOfDay * 24 * 60);
  const hh = Math.floor(totalMinutes / 60) % 24;
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

type PadKey =
  | 'left'
  | 'right'
  | 'jump'
  | 'action'
  | 'build'
  | 'interact'
  | 'shoot'
  | 'reload'
  | 'scope'
  | 'drop'
  | 'climbUp'
  | 'climbDown';
type ControlKey = 'left' | 'right' | 'jump' | 'action';

export const HUD: React.FC<HUDProps> = ({
  snap,
  activePanel,
  getIcon,
  onTogglePanel,
  onSelectHotbar,
  onUseHotbar,
  onInteract,
  onDismissDialogue,
  onCancelBuild,
  onTouchMove,
  onTouchJump,
  onTouchJumpHeld,
  onTouchPlace,
  onTouchShoot,
  onReload,
  onToggleScope,
  onDropPlatform,
  onTouchClimbUp,
  onTouchClimbDown,
  onTouchFire,
  onRenderMinimap,
  isRotated,
  onToggleRotate,
  isEditingLayout,
  onDoneEditLayout,
  onUpdateOffsets,
  onResetLayout,
}) => {
  const t = getText(snap.settings.language);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const joyRef = useRef<HTMLDivElement | null>(null);
  const joyPointerId = useRef<number | null>(null);
  const shootRef = useRef<HTMLDivElement | null>(null);
  const shootPointerId = useRef<number | null>(null);
  const activePointersRef = useRef<Map<number, ControlKey>>(new Map());
  const actionHoldActiveRef = useRef(false);
  const dragStateRef = useRef<{
    pad: PadKey;
    startX: number;
    startY: number;
    baseOx: number;
    baseOy: number;
  } | null>(null);

  const [joyKnob, setJoyKnob] = useState({ x: 0, y: 0 });
  const [shootKnob, setShootKnob] = useState({ x: 0, y: 0 });
  const [shootActive, setShootActive] = useState(false);
  const [showResDrawer, setShowResDrawer] = useState(false);
  const [pressedBtn, setPressedBtn] = useState({
    left: false,
    right: false,
    jump: false,
    action: false,
    build: false,
  });

  const controlModeRef = useRef(snap.settings.movementControlMode);
  controlModeRef.current = snap.settings.movementControlMode;

  const syncActiveControls = () => {
    let leftDown = false;
    let rightDown = false;
    let jumpDown = false;
    let actionDown = false;
    for (const key of activePointersRef.current.values()) {
      if (key === 'left') leftDown = true;
      else if (key === 'right') rightDown = true;
      else if (key === 'jump') jumpDown = true;
      else if (key === 'action') actionDown = true;
    }

    setPressedBtn((p) => {
      if (p.left === leftDown && p.right === rightDown && p.jump === jumpDown && p.action === actionDown) {
        return p;
      }
      return { ...p, left: leftDown, right: rightDown, jump: jumpDown, action: actionDown };
    });

    if (controlModeRef.current === 'buttons') {
      onTouchMove((rightDown ? 1 : 0) - (leftDown ? 1 : 0), 0);
    }
    onTouchJumpHeld(jumpDown);
    if (!actionDown) {
      actionHoldActiveRef.current = false;
      onTouchPlace(false);
    } else if (actionHoldActiveRef.current) {
      onTouchPlace(true);
    }
  };

  const releaseControlPointer = (pointerId: number) => {
    if (!activePointersRef.current.has(pointerId)) return;
    activePointersRef.current.delete(pointerId);
    syncActiveControls();
  };

  const bindPad = (key: ControlKey, onPress?: () => boolean | void) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (isEditingLayout) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
      const allowHold = onPress ? onPress() : true;
      if (key === 'action') {
        actionHoldActiveRef.current = allowHold !== false;
      }
      activePointersRef.current.set(e.pointerId, key);
      syncActiveControls();
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      releaseControlPointer(e.pointerId);
    },
    onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      releaseControlPointer(e.pointerId);
    },
    onLostPointerCapture: (e: React.PointerEvent<HTMLButtonElement>) => {
      releaseControlPointer(e.pointerId);
    },
  });

  useEffect(() => {
    if (activePanel !== 'none') {
      activePointersRef.current.clear();
      actionHoldActiveRef.current = false;
      joyPointerId.current = null;
      shootPointerId.current = null;
      setJoyKnob({ x: 0, y: 0 });
      setShootKnob({ x: 0, y: 0 });
      setShootActive(false);
      setPressedBtn({ left: false, right: false, jump: false, action: false, build: false });
      onTouchMove(0, 0);
      onTouchJumpHeld(false);
      onTouchPlace(false);
      onTouchShoot(false, 0, 0);
      onTouchClimbUp(false);
      onTouchClimbDown(false);
      onTouchFire(false);
      setShowResDrawer(false);
    }
  }, [activePanel]);

  useEffect(() => {
    if (!snap.nearLadder) {
      onTouchClimbUp(false);
      onTouchClimbDown(false);
    }
  }, [snap.nearLadder]);

  useEffect(() => {
    return () => {
      activePointersRef.current.clear();
      actionHoldActiveRef.current = false;
      onTouchMove(0, 0);
      onTouchJumpHeld(false);
      onTouchPlace(false);
      onTouchShoot(false, 0, 0);
      onTouchClimbUp(false);
      onTouchClimbDown(false);
      onTouchFire(false);
    };
  }, []);

  const activeSlotForEffect = snap.hotbarIndex >= 0 ? snap.inventory[snap.hotbarIndex] : null;
  const activeDefForEffect = activeSlotForEffect ? ITEMS[activeSlotForEffect.itemId] : undefined;
  const isBuildForEffect = snap.activeBuildTile !== null || snap.upgradeMode;
  const isRangedForEffect =
    !isBuildForEffect && (activeDefForEffect?.toolKind === 'gun' || activeDefForEffect?.toolKind === 'bow');

  useEffect(() => {
    if (!isRangedForEffect && !isEditingLayout) {
      shootPointerId.current = null;
      setShootKnob({ x: 0, y: 0 });
      setShootActive(false);
      onTouchShoot(false, 0, 0);
    }
    if (isRangedForEffect && !isEditingLayout) {
      let hadAction = false;
      for (const [pid, key] of activePointersRef.current.entries()) {
        if (key === 'action') {
          activePointersRef.current.delete(pid);
          hadAction = true;
        }
      }
      if (hadAction) {
        actionHoldActiveRef.current = false;
        syncActiveControls();
      }
    }
  }, [isRangedForEffect, isEditingLayout]);

  useEffect(() => {
    if (activePanel === 'none' && minimapRef.current) {
      onRenderMinimap(minimapRef.current);
    }
  }, [activePanel, snap.playerTile.tx, snap.playerTile.ty, snap.enemiesNearby, onRenderMinimap]);

  const handleJoyPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = joyRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = (isRotated ? rect.height : rect.width) * 0.36;
    const sdx = e.clientX - cx;
    const sdy = e.clientY - cy;
    // Invert +90deg clockwise CSS rotation so drag matches visual landscape axes
    const dx = isRotated ? sdy : sdx;
    const dy = isRotated ? -sdx : sdy;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxR);
    const ang = Math.atan2(dy, dx);
    const kx = Math.cos(ang) * clamped;
    const ky = Math.sin(ang) * clamped;
    setJoyKnob({ x: kx, y: ky });
    onTouchMove(kx / maxR, ky / maxR);
  };

  const resetJoy = (pointerId?: number) => {
    if (pointerId !== undefined && joyPointerId.current !== null && pointerId !== joyPointerId.current) {
      return;
    }
    joyPointerId.current = null;
    setJoyKnob({ x: 0, y: 0 });
    onTouchMove(0, 0);
  };

  const handleShootPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (snap.isScoped) {
      setShootKnob({ x: 0, y: 0 });
      setShootActive(true);
      onTouchShoot(true, 0, 0);
      return;
    }
    const el = shootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = (isRotated ? rect.height : rect.width) * 0.4;
    const sdx = e.clientX - cx;
    const sdy = e.clientY - cy;
    const dx = isRotated ? sdy : sdx;
    const dy = isRotated ? -sdx : sdy;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxR);
    const ang = Math.atan2(dy, dx);
    const kx = dist > 2 ? Math.cos(ang) * clamped : 0;
    const ky = dist > 2 ? Math.sin(ang) * clamped : 0;
    setShootKnob({ x: kx, y: ky });
    setShootActive(true);
    onTouchShoot(true, kx / maxR, ky / maxR);
  };

  const resetShoot = (pointerId?: number) => {
    if (pointerId !== undefined && shootPointerId.current !== null && pointerId !== shootPointerId.current) {
      return;
    }
    shootPointerId.current = null;
    setShootKnob({ x: 0, y: 0 });
    setShootActive(false);
    onTouchShoot(false, 0, 0);
  };

  // Drag-to-reposition editor handlers (each button moves independently)
  const offsets = snap.settings.controlOffsets;
  const getPadOffset = (pad: PadKey): { x: number; y: number } => {
    switch (pad) {
      case 'left':
        return { x: offsets.leftBtnX ?? 0, y: offsets.leftBtnY ?? 0 };
      case 'right':
        return { x: offsets.rightBtnX ?? 0, y: offsets.rightBtnY ?? 0 };
      case 'jump':
        return { x: offsets.jumpBtnX ?? 0, y: offsets.jumpBtnY ?? 0 };
      case 'action':
      case 'shoot':
        return { x: offsets.actionBtnX ?? 0, y: offsets.actionBtnY ?? 0 };
      case 'build':
        return { x: offsets.buildBtnX ?? 0, y: offsets.buildBtnY ?? 0 };
      case 'interact':
        return { x: offsets.interactBtnX ?? 0, y: offsets.interactBtnY ?? 0 };
      case 'reload':
        return { x: offsets.reloadBtnX ?? 0, y: offsets.reloadBtnY ?? 0 };
      case 'scope':
        return { x: offsets.scopeBtnX ?? 0, y: offsets.scopeBtnY ?? 0 };
      case 'drop':
        return { x: offsets.dropBtnX ?? 0, y: offsets.dropBtnY ?? 0 };
      case 'climbUp':
        return { x: offsets.climbUpBtnX ?? 0, y: offsets.climbUpBtnY ?? 0 };
      case 'climbDown':
        return { x: offsets.climbDownBtnX ?? 0, y: offsets.climbDownBtnY ?? 0 };
    }
  };

  const startDragPad = (pad: PadKey) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isEditingLayout) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    const base = getPadOffset(pad);
    dragStateRef.current = { pad, startX: e.clientX, startY: e.clientY, baseOx: base.x, baseOy: base.y };
  };

  const moveDragPad = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragStateRef.current;
    if (!d) return;
    const sdx = e.clientX - d.startX;
    const sdy = e.clientY - d.startY;
    // Invert +90deg clockwise CSS stage rotation
    const dx = isRotated ? sdy : sdx;
    const dy = isRotated ? -sdx : sdy;
    const nx = Math.max(-340, Math.min(340, Math.round(d.baseOx + dx)));
    const ny = Math.max(-280, Math.min(280, Math.round(d.baseOy + dy)));
    if (d.pad === 'left') onUpdateOffsets({ leftBtnX: nx, leftBtnY: ny });
    else if (d.pad === 'right') onUpdateOffsets({ rightBtnX: nx, rightBtnY: ny });
    else if (d.pad === 'jump') onUpdateOffsets({ jumpBtnX: nx, jumpBtnY: ny });
    else if (d.pad === 'action' || d.pad === 'shoot') onUpdateOffsets({ actionBtnX: nx, actionBtnY: ny, shootBtnX: nx, shootBtnY: ny });
    else if (d.pad === 'interact') onUpdateOffsets({ interactBtnX: nx, interactBtnY: ny });
    else if (d.pad === 'reload') onUpdateOffsets({ reloadBtnX: nx, reloadBtnY: ny });
    else if (d.pad === 'scope') onUpdateOffsets({ scopeBtnX: nx, scopeBtnY: ny });
    else if (d.pad === 'drop') onUpdateOffsets({ dropBtnX: nx, dropBtnY: ny });
    else if (d.pad === 'climbUp') onUpdateOffsets({ climbUpBtnX: nx, climbUpBtnY: ny });
    else if (d.pad === 'climbDown') onUpdateOffsets({ climbDownBtnX: nx, climbDownBtnY: ny });
    else onUpdateOffsets({ buildBtnX: nx, buildBtnY: ny });
  };

  const endDragPad = () => {
    dragStateRef.current = null;
  };

  const dragProps = (pad: PadKey, label: string, origin: string) => {
    const off = getPadOffset(pad);
    return {
      className: `relative shrink-0 pointer-events-auto wr-touch-deck ${isEditingLayout ? 'border-2 border-dashed border-[#f0ca78] p-1 bg-black/40 cursor-grab active:cursor-grabbing' : ''}`,
      style: {
        transform: `translate(${off.x}px, ${off.y}px) scale(${controlScale})`,
        transformOrigin: origin,
        opacity: isEditingLayout ? 1 : controlOpacity,
      },
      onPointerDown: isEditingLayout ? startDragPad(pad) : undefined,
      onPointerMove: isEditingLayout ? moveDragPad : undefined,
      onPointerUp: isEditingLayout ? endDragPad : undefined,
      onPointerCancel: isEditingLayout ? endDragPad : undefined,
      labelEl: isEditingLayout ? (
        <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-[9px] font-bold uppercase tracking-wider bg-[#e5b860] text-[#19120a] px-1.5 py-0.5 whitespace-nowrap pointer-events-none">
          {label}
        </span>
      ) : null,
    };
  };

  const isNight = snap.timeOfDay < 0.23 || snap.timeOfDay > 0.77;
  const activeSlot = snap.hotbarIndex >= 0 ? snap.inventory[snap.hotbarIndex] : null;
  const activeItemDef = activeSlot ? ITEMS[activeSlot.itemId] : undefined;
  const isBuildActive = snap.activeBuildTile !== null || snap.upgradeMode;
  const isRangedEquipped =
    !isBuildActive && (activeItemDef?.toolKind === 'gun' || activeItemDef?.toolKind === 'bow');
  const touchEnabled = snap.settings.showTouchControls || isEditingLayout;
  const controlMode = snap.settings.movementControlMode;
  const controlScale = snap.settings.controlScale || 1;
  const controlOpacity = snap.settings.controlOpacity || 0.86;

  // Key resource counters in HUD
  const countRes = (id: string) =>
    snap.inventory.reduce((acc, s) => acc + (s && s.itemId === id ? s.count : 0), 0);
  const woodCount = countRes('wood');
  const stoneCount = countRes('stone');
  const coalCount = countRes('coal');
  const ironOreCount = countRes('iron_ore');
  const ironIngotCount = countRes('iron_ingot');
  const activeAmmoId = activeItemDef?.ammoId;
  const activeAmmoDef = activeAmmoId ? ITEMS[activeAmmoId] : undefined;
  const activeAmmoCount = activeAmmoId ? countRes(activeAmmoId) : 0;
  const xpPct = Math.max(0, Math.min(100, (snap.xp / Math.max(1, snap.maxXp)) * 100));

  const toastStyle =
    snap.toastKind === 'level'
      ? 'border-[#f0ca78] bg-[#302310]/95 text-[#ffebc0]'
      : snap.toastKind === 'loot'
      ? 'border-[#4d9f73] bg-[#13241b]/95 text-[#b8f0cf]'
      : snap.toastKind === 'damage'
      ? 'border-[#c44e47] bg-[#2a1414]/95 text-[#ffcdc8]'
      : 'border-[#6d543a] bg-[#1d1610]/92 text-[#f0e2c6]';

  // Smart Context Action Button: dedicated to PLACE / UPG / USE (consumable) / MINE / ATK
  // Nearby doors, chests, furnaces, etc. use their own separate proximity buttons so they never block combat/mining.
  const smartAction = isBuildActive
    ? { kind: 'place' as const, label: snap.upgradeMode ? 'UPG' : t.place, Icon: Hammer, style: 'wr-control-btn-build', hold: true }
    : activeItemDef?.category === 'consumable'
    ? { kind: 'consume' as const, label: t.use, Icon: Hand, style: 'wr-control-btn-build', hold: false }
    : activeItemDef?.toolKind === 'upgrade'
    ? { kind: 'upgrade' as const, label: 'UPG', Icon: Hammer, style: 'wr-control-btn-brass', hold: true }
    : activeItemDef?.toolKind === 'pickaxe' || activeItemDef?.toolKind === 'axe'
    ? { kind: 'mine' as const, label: t.mine, Icon: Pickaxe, style: 'wr-control-btn-mine', hold: true }
    : activeItemDef?.category === 'weapon'
    ? { kind: 'attack' as const, label: t.atk, Icon: Swords, style: 'wr-control-btn-atk', hold: true }
    : { kind: 'none' as const, label: t.use, Icon: Hand, style: 'opacity-45 text-[#9c8c72]', hold: false };

  const SmartIcon = smartAction.Icon;

  const getPromptIcon = (action: InteractionPrompt['action']) => {
    switch (action) {
      case 'door':
        return DoorOpen;
      case 'chest':
      case 'death_bag':
        return Package;
      case 'furnace':
      case 'campfire':
        return Flame;
      case 'crop':
        return Sprout;
      case 'survivor':
        return MessageCircle;
      default:
        return Hand;
    }
  };

  // Unmount entire HUD while any panel/modal is open so touches can never bleed through
  if (activePanel !== 'none') return null;

  return (
    <div
      className="absolute inset-0 z-20 pointer-events-none flex flex-col justify-between wr-safe-hud"
      dir={snap.settings.language === 'ar' ? 'rtl' : 'ltr'}
    >
      {/* Top Bar: Vitals + XP + Resources (Left) & Clock + Minimap + Toolbar (Right) */}
      <div className="flex items-start justify-between gap-2">
        {/* TOP-LEFT: Forged Vitals Plaque */}
        <div className="pointer-events-auto flex flex-col gap-1">
          <div className="wr-panel wr-rivets px-2.5 py-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <VitalBar
              icon={<Heart className="w-3.5 h-3.5 text-[#f06565] fill-[#f06565]/35" />}
              value={snap.hp}
              max={snap.maxHp}
              barClass="bg-gradient-to-r from-[#8f2424] via-[#c93f3f] to-[#eb6666]"
            />
            <VitalBar
              icon={<Utensils className="w-3.5 h-3.5 text-[#e8a64d]" />}
              value={snap.hunger}
              max={snap.maxHunger}
              barClass="bg-gradient-to-r from-[#945418] to-[#e8a448]"
            />
            <VitalBar
              icon={<Droplets className="w-3.5 h-3.5 text-[#58b9e8]" />}
              value={snap.thirst}
              max={snap.maxThirst}
              barClass="bg-gradient-to-r from-[#1f628f] to-[#5cc2f0]"
            />
            {(snap.inWaterHead || snap.oxygen < snap.maxOxygen) && (
              <VitalBar
                icon={<Droplets className={`w-3.5 h-3.5 text-[#7ef3ff] ${snap.oxygen < 25 ? 'animate-pulse' : ''}`} />}
                value={snap.oxygen}
                max={snap.maxOxygen}
                barClass={
                  snap.oxygen < 25
                    ? 'bg-gradient-to-r from-[#b91c1c] to-[#f87171]'
                    : 'bg-gradient-to-r from-[#0284c7] via-[#38bdf8] to-[#a5f3fc]'
                }
              />
            )}
            <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-mono-num font-bold text-[#e9dec7] pl-2 border-l border-[#594431]">
              <Shield className="w-3 h-3 text-[#d9a448]" />
              {snap.defense}
            </span>
            {snap.temperature < 40 && (
              <span
                className={`inline-flex items-center gap-1 text-[10px] font-mono-num font-bold pl-2 border-l border-[#594431] ${
                  snap.temperature < 28 ? 'text-[#80dfff] animate-pulse' : 'text-[#a3d8f5]'
                }`}
              >
                <ThermometerSnowflake className="w-3 h-3" />
                <span>{snap.temperature}°</span>
                {snap.temperature < 28 && <span className="hidden sm:inline">{t.coldWarning}</span>}
              </span>
            )}
          </div>

          {/* XP Level Strip + Always-Visible Restructured Resources Bar */}
          <div className="flex flex-col items-start gap-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="wr-panel-iron px-2 py-0.5 flex items-center gap-1.5">
                <span className="text-[10px] font-mono-num font-bold text-[#f0ca78]">
                  {t.level}{snap.level}
                </span>
                <div className="w-14 sm:w-16 h-1.5 wr-bar-frame">
                  <div
                    className="h-full bg-gradient-to-r from-[#a6701c] via-[#e3b149] to-[#fae096] transition-all duration-150"
                    style={{ width: `${xpPct}%` }}
                  />
                </div>
              </div>

              <div className="wr-panel-iron px-2 py-0.5 flex items-center gap-2 text-[11px] font-mono-num font-bold text-[#f4e8cd]">
                <ResChip src={getIcon('item_wood')} count={woodCount} title={ITEMS.wood.name} />
                <ResChip src={getIcon('item_stone')} count={stoneCount} title={ITEMS.stone.name} />
                <ResChip src={getIcon('item_iron_ore')} count={ironOreCount} title={ITEMS.iron_ore.name} />
                <span className="hidden md:inline-flex">
                  <ResChip src={getIcon('item_iron_ingot')} count={ironIngotCount} title={ITEMS.iron_ingot.name} />
                </span>
                <span className="hidden lg:inline-flex">
                  <ResChip src={getIcon('item_coal')} count={coalCount} title={ITEMS.coal.name} />
                </span>
                {activeAmmoDef && (
                  <span className="pl-1.5 border-l border-[#594431] inline-flex">
                    <ResChip src={getIcon(activeAmmoDef.spriteKey)} count={activeAmmoCount} title={activeAmmoDef.name} />
                  </span>
                )}
                <button
                  type="button"
                  onPointerDown={(e) => {
                    if (e.pointerType === 'mouse' && e.button !== 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setShowResDrawer((v) => !v);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setShowResDrawer((v) => !v);
                    }
                  }}
                  className={`ml-0.5 px-1.5 py-0.5 rounded-[2px] border flex items-center gap-1 text-[10px] font-bold transition-colors cursor-pointer touch-none ${
                    showResDrawer
                      ? 'bg-[#e5b860] border-[#fae1a4] text-[#19120a]'
                      : 'bg-[#211a14] border-[#5c4834] text-[#f0ca78] hover:border-[#d9a448]'
                  }`}
                  title={t.hudResourcesTitle}
                  aria-label={t.hudResourcesTitle}
                >
                  <Package className="w-3 h-3 pointer-events-none" />
                  {showResDrawer ? <ChevronUp className="w-3 h-3 pointer-events-none" /> : <ChevronDown className="w-3 h-3 pointer-events-none" />}
                </button>
              </div>
            </div>

            {showResDrawer && (
              <div className="wr-panel wr-rivets p-2 w-[270px] sm:w-[320px] flex flex-col gap-1.5 wr-pop-in">
                <div className="flex items-center justify-between border-b border-[#3b2e21] pb-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#f0ca78]">
                    {t.hudResourcesTitle}
                  </span>
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      if (e.pointerType === 'mouse' && e.button !== 0) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setShowResDrawer(false);
                      onTogglePanel('inventory');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setShowResDrawer(false);
                        onTogglePanel('inventory');
                      }
                    }}
                    className="text-[10px] font-bold text-[#d9c7a7] hover:text-[#f6e3b8] underline cursor-pointer touch-none"
                  >
                    {t.inventory}
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      'wood',
                      'stone',
                      'coal',
                      'copper_ore',
                      'iron_ore',
                      'iron_ingot',
                      'gold_ore',
                      'crystal_shard',
                      'sulfur',
                      'gunpowder',
                      'scrap',
                      'cloth',
                      'leather',
                      'arrow',
                      'bullet',
                      'medkit',
                    ] as const
                  ).map((rid) => {
                    const def = ITEMS[rid];
                    if (!def) return null;
                    const cnt = countRes(rid);
                    return (
                      <div
                        key={rid}
                        className={`wr-panel-inset px-1.5 py-1 flex items-center gap-1.5 ${
                          cnt > 0 ? 'opacity-100' : 'opacity-45'
                        }`}
                        title={def.name}
                      >
                        <img src={getIcon(def.spriteKey)} alt={def.name} className="w-5 h-5 pixelated shrink-0" />
                        <span className="text-[10px] font-mono-num font-bold text-[#f4e8cd] truncate">
                          {cnt}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Non-intrusive Toast Notification anchored top-left below vitals (never blocks center view) */}
          {snap.toastMessage && (
            <div className={`pointer-events-none self-start border-2 rounded-[2px] px-2.5 py-0.5 text-[10px] font-bold shadow-md max-w-[260px] wr-pop-in ${toastStyle}`}>
              {snap.toastMessage}
            </div>
          )}
        </div>

        {/* Top-Center Banner (Build Mode / Layout Editor / Compact Survivor Dialogue) */}
        <div className="flex flex-col items-center gap-1">
          {isEditingLayout && (
            <div className="pointer-events-auto wr-panel px-3 py-1.5 flex items-center gap-2 text-xs wr-pop-in">
              <Move className="w-3.5 h-3.5 text-[#f0ca78]" />
              <span className="font-bold text-[#f6e3b8] whitespace-nowrap">{t.editLayoutTitle}</span>
              <button
                type="button"
                onClick={onResetLayout}
                className="wr-btn-iron flex items-center gap-1 px-2 py-1 text-[11px] font-semibold cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                {t.resetLayout}
              </button>
              <button
                type="button"
                onClick={onDoneEditLayout}
                className="wr-btn-brass flex items-center gap-1 px-2.5 py-1 text-[11px] cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                {t.saveLayout}
              </button>
            </div>
          )}

          {isBuildActive && !isEditingLayout && (
            <div className="pointer-events-auto wr-panel px-2.5 py-1 flex items-center gap-2 border-[#d9a448]">
              <Hammer className="w-3.5 h-3.5 text-[#f0ca78]" />
              <span className="text-[11px] font-bold text-[#f5dba1] whitespace-nowrap">
                {snap.upgradeMode ? t.upgradeMode : TILE_META[snap.activeBuildTile!].name}
              </span>
              <button
                onClick={onCancelBuild}
                className="wr-btn-iron w-5 h-5 flex items-center justify-center cursor-pointer"
                aria-label="Cancel build mode"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {snap.survivorDialogue && !isEditingLayout && (
            <div className="pointer-events-auto max-w-sm w-full wr-panel wr-rivets px-3 py-2 wr-pop-in">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <p className="font-display text-xs font-bold text-[#f6e3b8]">
                    {snap.survivorDialogue.name}
                  </p>
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-[#d9a448]">
                    {snap.survivorDialogue.role}
                  </p>
                </div>
                <button
                  onClick={onDismissDialogue}
                  className="wr-btn-iron w-5 h-5 flex items-center justify-center cursor-pointer"
                  aria-label="Close dialogue"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
              <p className="mt-0.5 text-[11px] text-[#e6d7ba] leading-snug">
                {snap.survivorDialogue.text}
              </p>
            </div>
          )}
        </div>

        {/* TOP-RIGHT: Day/Clock, Mini-Toolbar & Live Minimap */}
        <div className="pointer-events-auto flex flex-col items-end gap-1">
          <div className="flex items-center gap-1">
            <div
              className={`wr-panel-iron px-1.5 py-1 text-[10px] font-mono-num font-bold whitespace-nowrap leading-none ${
                snap.fps >= 50
                  ? 'text-[#7ef29a]'
                  : snap.fps >= 30
                  ? 'text-[#ffd466]'
                  : 'text-[#ff6b6b]'
              }`}
              title="Frames Per Second"
            >
              {snap.fps} FPS
            </div>
            {snap.multiplayer && (
              <div
                className={`wr-panel-iron px-1.5 py-1 text-[10px] font-bold whitespace-nowrap leading-none ${
                  snap.multiplayer.status === 'online'
                    ? 'text-[#7ef29a]'
                    : snap.multiplayer.status === 'connecting'
                    ? 'text-[#ffd466]'
                    : 'text-[#c7b99e]'
                }`}
                title={
                  snap.multiplayer.status === 'online'
                    ? `${snap.multiplayer.isPrivate ? (snap.settings.language === 'ar' ? 'سيرفر خاص' : 'Private Room') : (snap.settings.language === 'ar' ? 'سيرفر عام' : 'Public Room')}: ${snap.multiplayer.roomId || 'world'} (${snap.multiplayer.onlinePlayers} ${snap.settings.language === 'ar' ? 'لاعب' : 'online'})`
                    : snap.settings.language === 'ar' ? 'لعب فردي محلي' : 'Local Single-Player Fallback'
                }
              >
                {snap.multiplayer.status === 'online'
                  ? snap.settings.language === 'ar'
                    ? `${snap.multiplayer.isPrivate ? 'خاص' : 'متصل'} (${snap.multiplayer.onlinePlayers})`
                    : `${snap.multiplayer.isPrivate ? 'Pvt' : 'Online'} (${snap.multiplayer.onlinePlayers})`
                  : snap.multiplayer.status === 'connecting'
                  ? snap.settings.language === 'ar'
                    ? 'اتصال...'
                    : 'Syncing...'
                  : snap.settings.language === 'ar'
                  ? 'فردي'
                  : 'Solo'}
              </div>
            )}
            <div className="hidden md:flex items-center gap-1.5 wr-panel-iron px-2 py-1 text-[10px]">
              {isNight ? (
                <Moon className="w-3.5 h-3.5 text-[#9bc2ff]" />
              ) : (
                <Sun className="w-3.5 h-3.5 text-[#f0ca78]" />
              )}
              <span className="font-bold text-[#f4e8cd] whitespace-nowrap">
                {snap.settings.language === 'ar' ? `ي${snap.day}` : `D${snap.day}`}
              </span>
              <span className="font-mono-num text-[#c7b99e]">{formatClock(snap.timeOfDay)}</span>
              <span className="hidden xl:inline text-[#594431]">|</span>
              <span className="hidden xl:inline text-[#d6c8ad] whitespace-nowrap">
                {BIOME_LABELS[snap.biome]}
              </span>
              {snap.weather !== 'clear' && (
                <>
                  <span className="text-[#594431]">|</span>
                  <span className="inline-flex items-center gap-1 text-[#b7d8f0] whitespace-nowrap">
                    {snap.weather === 'rain' && <CloudRain className="w-3 h-3" />}
                    {snap.weather === 'storm' && <CloudLightning className="w-3 h-3 text-[#ffe082]" />}
                    {snap.weather === 'snow' && <CloudSnow className="w-3 h-3 text-[#e0f2fe]" />}
                    {snap.weather === 'fog' && <CloudFog className="w-3 h-3 text-[#cbd5e1]" />}
                    <span>
                      {snap.weather === 'rain'
                        ? t.weatherRain
                        : snap.weather === 'storm'
                        ? t.weatherStorm
                        : snap.weather === 'snow'
                        ? t.weatherSnow
                        : t.weatherFog}
                    </span>
                  </span>
                </>
              )}
            </div>

            <div className="wr-panel px-1 py-0.5 flex items-center gap-0.5">
              <NavBtn icon={<Backpack className="w-3.5 h-3.5" />} label={t.inventory} active={false} onClick={() => onTogglePanel('inventory')} />
              <NavBtn icon={<Wrench className="w-3.5 h-3.5" />} label={t.crafting} active={false} onClick={() => onTogglePanel('crafting')} />
              <NavBtn icon={<Hammer className="w-3.5 h-3.5" />} label={t.building} active={false} onClick={() => onTogglePanel('building')} />
              <NavBtn icon={<MapIcon className="w-3.5 h-3.5" />} label={t.map} active={false} onClick={() => onTogglePanel('map')} />
              <NavBtn icon={<Flag className="w-3.5 h-3.5" />} label={t.territory} active={false} onClick={() => onTogglePanel('territory')} />
              <NavBtn icon={<RotateCw className="w-3.5 h-3.5" />} label={t.rotate} active={isRotated} onClick={onToggleRotate} />
              <NavBtn icon={<Settings className="w-3.5 h-3.5" />} label={t.settings} active={false} onClick={() => onTogglePanel('settings')} />
            </div>
          </div>

          {/* Framed Live Minimap (click to expand full World Map) */}
          <button
            type="button"
            onClick={() => onTogglePanel('map')}
            className="hidden sm:block wr-panel-iron p-0.5 hover:border-[#c69138] transition-colors cursor-pointer"
            title={t.map}
            aria-label={t.map}
          >
            <canvas
              ref={minimapRef}
              width={92}
              height={54}
              className="block pixelated"
            />
          </button>
        </div>
      </div>

      {/* Side-Docked Contextual List of Nearby Interactables (repositionable in Edit Layout; keeps center screen clear) */}
      <div className="flex flex-col items-end justify-center gap-1 px-1" dir="ltr">
        {((snap.nearbyPrompts.length > 0 && !snap.survivorDialogue && activePanel === 'none') || isEditingLayout) &&
          (() => {
            const d = dragProps('interact', t.dragInteract, 'center right');
            return (
              <div
                className={`pointer-events-auto flex flex-col items-end gap-1 ${d.className}`}
                style={{
                  transform: d.style.transform,
                  transformOrigin: d.style.transformOrigin,
                  opacity: isEditingLayout ? 1 : 1,
                }}
                onPointerDown={d.onPointerDown}
                onPointerMove={d.onPointerMove}
                onPointerUp={d.onPointerUp}
                onPointerCancel={d.onPointerCancel}
              >
                {d.labelEl}
                {isEditingLayout ? (
                  <div
                    dir={snap.settings.language === 'ar' ? 'rtl' : 'ltr'}
                    className="flex flex-col items-end gap-1 pointer-events-none"
                  >
                    <div className="wr-panel px-2.5 py-1.5 flex items-center gap-2 border-[#d9a448] whitespace-nowrap">
                      <DoorOpen className="w-3.5 h-3.5 text-[#f0ca78]" />
                      <span className="text-[11px] font-bold text-[#f4e8cd]">
                        {snap.settings.language === 'ar' ? 'فتح الباب' : 'Open Door'}
                      </span>
                    </div>
                    <div className="wr-panel px-2.5 py-1.5 flex items-center gap-2 border-[#d9a448] whitespace-nowrap">
                      <Flame className="w-3.5 h-3.5 text-[#f0ca78]" />
                      <span className="text-[11px] font-bold text-[#f4e8cd]">
                        {snap.settings.language === 'ar' ? 'استخدام الفرن' : 'Open Furnace'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-end gap-1 max-h-[42vh] overflow-y-auto wr-pop-in">
                    {snap.nearbyPrompts.map((prompt, idx) => {
                      const PIcon = getPromptIcon(prompt.action);
                      return (
                        <button
                          key={prompt.id || `${prompt.action}_${prompt.tx}_${prompt.ty}_${idx}`}
                          type="button"
                          dir={snap.settings.language === 'ar' ? 'rtl' : 'ltr'}
                          onPointerDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            onInteract(prompt);
                          }}
                          className="wr-panel px-2.5 py-1.5 flex items-center gap-2 border-[#d9a448] hover:brightness-110 active:scale-95 transition-all cursor-pointer whitespace-nowrap shadow-lg"
                        >
                          <PIcon className="w-3.5 h-3.5 text-[#f0ca78] shrink-0" />
                          <span className="text-[11px] font-bold text-[#f4e8cd]">{prompt.label}</span>
                          {idx === 0 && (
                            <span className="hidden sm:inline-block px-1 py-0.5 bg-[#e5b860] border border-[#fae2a8] text-[#19120a] font-mono-num font-extrabold text-[9px] rounded-[2px]">
                              {prompt.key}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
      </div>

      {/* Bottom Landscape Control Deck */}
      <div className="flex items-end justify-between gap-1.5 sm:gap-2 w-full pointer-events-none wr-touch-deck" dir="ltr">
        {/* BOTTOM-LEFT: Individual Draggable Movement Buttons / Joystick */}
        <div
          className={
            touchEnabled
              ? 'pointer-events-none relative z-20 shrink-0 flex items-end gap-2 wr-touch-deck'
              : 'hidden sm:flex items-end w-[112px] shrink-0 pointer-events-none'
          }
        >
          {touchEnabled ? (
            controlMode === 'buttons' ? (
              <>
                {(() => {
                  const d = dragProps('left', t.dragLeft, 'bottom left');
                  return (
                    <div
                      className={d.className}
                      style={d.style}
                      onPointerDown={d.onPointerDown}
                      onPointerMove={d.onPointerMove}
                      onPointerUp={d.onPointerUp}
                      onPointerCancel={d.onPointerCancel}
                    >
                      {d.labelEl}
                      <button
                        type="button"
                        data-pressed={pressedBtn.left}
                        {...bindPad('left')}
                        className={`wr-control-btn w-15 h-15 sm:w-[66px] sm:h-[66px] rounded-[4px] text-[#f4e8cd] flex flex-col items-center justify-center ${isEditingLayout ? 'pointer-events-none' : ''}`}
                        aria-label="Move Left"
                      >
                        <ChevronLeft className="w-8 h-8 -mb-1 pointer-events-none" />
                        <span className="text-[8px] font-bold tracking-wider text-[#d9c7a7] pointer-events-none">{t.left}</span>
                      </button>
                    </div>
                  );
                })()}
                {(() => {
                  const d = dragProps('right', t.dragRight, 'bottom left');
                  return (
                    <div
                      className={d.className}
                      style={d.style}
                      onPointerDown={d.onPointerDown}
                      onPointerMove={d.onPointerMove}
                      onPointerUp={d.onPointerUp}
                      onPointerCancel={d.onPointerCancel}
                    >
                      {d.labelEl}
                      <button
                        type="button"
                        data-pressed={pressedBtn.right}
                        {...bindPad('right')}
                        className={`wr-control-btn w-15 h-15 sm:w-[66px] sm:h-[66px] rounded-[4px] text-[#f4e8cd] flex flex-col items-center justify-center ${isEditingLayout ? 'pointer-events-none' : ''}`}
                        aria-label="Move Right"
                      >
                        <ChevronRight className="w-8 h-8 -mb-1 pointer-events-none" />
                        <span className="text-[8px] font-bold tracking-wider text-[#d9c7a7] pointer-events-none">{t.right}</span>
                      </button>
                    </div>
                  );
                })()}
              </>
            ) : (
              (() => {
                const d = dragProps('left', t.dragLeftPad, 'bottom left');
                return (
                  <div
                    className={d.className}
                    style={d.style}
                    onPointerDown={d.onPointerDown}
                    onPointerMove={d.onPointerMove}
                    onPointerUp={d.onPointerUp}
                    onPointerCancel={d.onPointerCancel}
                  >
                    {d.labelEl}
                    <div
                      ref={joyRef}
                      onPointerDown={(e) => {
                        if (isEditingLayout) return;
                        e.preventDefault();
                        e.stopPropagation();
                        joyPointerId.current = e.pointerId;
                        try {
                          e.currentTarget.setPointerCapture(e.pointerId);
                        } catch {
                          // Ignore if pointer capture is unavailable
                        }
                        handleJoyPointer(e);
                      }}
                      onPointerMove={(e) => {
                        if (!isEditingLayout && joyPointerId.current === e.pointerId) handleJoyPointer(e);
                      }}
                      onPointerUp={(e) => resetJoy(e.pointerId)}
                      onPointerCancel={(e) => resetJoy(e.pointerId)}
                      onLostPointerCapture={(e) => resetJoy(e.pointerId)}
                      className={`relative w-28 h-28 rounded-full bg-[#1a1612]/75 border-2 border-[#6e5c47] flex items-center justify-center touch-none shadow-[0_6px_18px_rgba(0,0,0,0.55)] ${isEditingLayout ? 'pointer-events-none' : ''}`}
                      aria-label="Virtual Joystick"
                    >
                      <div
                        className="w-12 h-12 rounded-full bg-gradient-to-b from-[#e8bc63] to-[#a97222] border-2 border-[#fae1a4] shadow-md transition-transform duration-75 pointer-events-none"
                        style={{ transform: `translate(${joyKnob.x}px, ${joyKnob.y}px)` }}
                      />
                    </div>
                  </div>
                );
              })()
            )
          ) : (
            <div className="text-[10px] text-[#d6c8ad] wr-panel-iron px-2 py-1 inline-flex items-center gap-1">
              <Compass className="w-3 h-3 text-[#f0ca78]" />
              <span className="font-mono-num">
                {snap.playerTile.tx}, {snap.playerTile.ty}
              </span>
            </div>
          )}
        </div>

        {/* BOTTOM-CENTER: Forged Hotbar with Toggle-Unequip & Durability (Always top z-order + multi-touch pointerdown) */}
        <div className="relative z-30 pointer-events-none flex flex-col items-center gap-1 min-w-0 wr-touch-deck">
          {activePanel === 'none' && !isEditingLayout && (
            <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 wr-touch-deck">
              {activeItemDef ? (
                <>
                  <span className="text-[10px] font-bold text-[#f6e3b8] drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] whitespace-nowrap pointer-events-none">
                    {activeItemDef.name}
                  </span>
                  {snap.activeMag && (
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        if (e.pointerType === 'mouse' && e.button !== 0) return;
                        e.preventDefault();
                        e.stopPropagation();
                        onReload();
                      }}
                      onPointerUp={(e) => e.stopPropagation()}
                      onPointerCancel={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onReload();
                        }
                      }}
                      className={`px-2 py-0.5 text-[10px] font-mono-num font-bold border rounded-[3px] flex items-center gap-1 cursor-pointer whitespace-nowrap touch-none active:scale-95 ${
                        snap.reloadProgress > 0
                          ? 'bg-[#2a2210] border-[#f0ca78] text-[#fde68a]'
                          : snap.activeMag.ammo === 0
                          ? 'bg-[#361515] border-[#f87171] text-[#fecaca]'
                          : 'bg-[#1a1612]/90 border-[#6e5c47] text-[#f4e8cd] hover:border-[#f0ca78]'
                      }`}
                      title={`${t.reload} (R)`}
                    >
                      <RefreshCw className={`w-3 h-3 pointer-events-none ${snap.reloadProgress > 0 ? 'animate-spin' : ''}`} />
                      {snap.reloadProgress > 0 ? (
                        <span className="pointer-events-none">{t.reloading} {Math.round(snap.reloadProgress * 100)}%</span>
                      ) : (
                        <span className="pointer-events-none">
                          {snap.activeMag.ammo}/{snap.activeMag.max} · {snap.activeMag.reserve}
                        </span>
                      )}
                    </button>
                  )}
                  {activeItemDef.category === 'consumable' && (
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        if (e.pointerType === 'mouse' && e.button !== 0) return;
                        e.preventDefault();
                        e.stopPropagation();
                        onUseHotbar(snap.hotbarIndex);
                      }}
                      onPointerUp={(e) => e.stopPropagation()}
                      onPointerCancel={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onUseHotbar(snap.hotbarIndex);
                        }
                      }}
                      className="wr-btn-brass px-2 py-0.5 text-[10px] cursor-pointer touch-none"
                    >
                      {t.useItem}
                    </button>
                  )}
                  {snap.hasScopeWeapon && (
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        if (e.pointerType === 'mouse' && e.button !== 0) return;
                        e.preventDefault();
                        e.stopPropagation();
                        onToggleScope();
                      }}
                      onPointerUp={(e) => e.stopPropagation()}
                      onPointerCancel={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onToggleScope();
                        }
                      }}
                      className={`px-2 py-0.5 text-[10px] font-bold rounded-[3px] border cursor-pointer flex items-center gap-1 touch-none active:scale-95 ${
                        snap.isScoped
                          ? 'bg-[#133845] border-[#76ebff] text-[#ccf8ff]'
                          : 'bg-[#1d1812]/90 border-[#7d6847] text-[#e9dec7]'
                      }`}
                    >
                      <Crosshair className="w-3 h-3 pointer-events-none" />
                      <span className="pointer-events-none">{snap.isScoped ? t.unscope : t.scope} [Q]</span>
                    </button>
                  )}
                  {!touchEnabled && snap.isScoped && (
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onTouchFire(true);
                      }}
                      onPointerUp={(e) => {
                        e.stopPropagation();
                        onTouchFire(false);
                      }}
                      onPointerCancel={() => onTouchFire(false)}
                      onPointerLeave={() => onTouchFire(false)}
                      className="wr-control-btn wr-control-btn-atk px-2.5 py-0.5 text-[10px] font-bold rounded-[3px] flex items-center gap-1 cursor-pointer whitespace-nowrap touch-none"
                    >
                      <Crosshair className="w-3 h-3 pointer-events-none" />
                      <span className="pointer-events-none">{t.shoot} [F]</span>
                    </button>
                  )}
                </>
              ) : (
                <span className="text-[10px] font-semibold text-[#c4b59a]/85 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] pointer-events-none">
                  {t.handsEmpty}
                </span>
              )}
            </div>
          )}

          <div className="pointer-events-auto wr-panel p-1 flex items-center gap-0.5 sm:gap-1 max-w-full wr-touch-deck touch-none">
            {Array.from({ length: HOTBAR_SIZE }).map((_, idx) => {
              const slot = snap.inventory[idx];
              const def = slot ? ITEMS[slot.itemId] : undefined;
              const selected = idx === snap.hotbarIndex && !isBuildActive;
              const maxDur = def?.maxDurability || 0;
              const durRatio =
                slot && typeof slot.durability === 'number' && maxDur > 0
                  ? Math.max(0, Math.min(1, slot.durability / maxDur))
                  : null;

              return (
                <button
                  key={idx}
                  type="button"
                  onPointerDown={(e) => {
                    if (isEditingLayout) return;
                    if (e.pointerType === 'mouse' && e.button !== 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectHotbar(idx);
                  }}
                  onPointerUp={(e) => e.stopPropagation()}
                  onPointerCancel={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectHotbar(idx);
                    }
                  }}
                  className={`relative w-[38px] h-[38px] sm:w-11 sm:h-11 md:w-12 md:h-12 shrink-0 flex items-center justify-center cursor-pointer touch-none select-none active:scale-95 transition-transform ${
                    selected ? 'wr-slot wr-slot-active' : 'wr-slot'
                  }`}
                  title={def ? `${def.name}${selected ? ' (click to unequip)' : ''}` : `Slot ${idx + 1}`}
                >
                  <span className="hidden sm:block absolute top-0.5 left-1 text-[8px] font-mono-num font-bold text-[#99896e] pointer-events-none">
                    {idx + 1}
                  </span>
                  {def && (
                    <img
                      src={getIcon(def.spriteKey)}
                      alt={def.name}
                      className="w-7 h-7 sm:w-8 sm:h-8 md:w-9 md:h-9 pixelated pointer-events-none drop-shadow-[0_1px_2px_rgba(0,0,0,0.7)]"
                    />
                  )}
                  {slot && slot.count > 1 && (
                    <span className="absolute bottom-0.5 right-0.5 text-[9px] font-mono-num font-bold text-[#fff4d6] drop-shadow-[0_1px_2px_rgba(0,0,0,0.98)] pointer-events-none">
                      {slot.count}
                    </span>
                  )}
                  {durRatio !== null && durRatio < 1 && (
                    <div className="absolute bottom-0.5 left-1 right-1 h-[3px] bg-black/80 overflow-hidden pointer-events-none">
                      <div
                        className="h-full"
                        style={{
                          width: `${durRatio * 100}%`,
                          backgroundColor: durRatio > 0.5 ? '#6ee7b7' : durRatio > 0.25 ? '#fbbf24' : '#f87171',
                        }}
                      />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* BOTTOM-RIGHT: Individual Draggable Build, Smart Action, and Jump Buttons */}
        <div
          className={
            touchEnabled
              ? 'pointer-events-none relative z-20 shrink-0 flex flex-col items-end gap-2 wr-touch-deck'
              : 'hidden sm:flex justify-end w-[112px] shrink-0 pointer-events-none'
          }
        >
          {touchEnabled ? (
            <>
              {/* Contextual Platform Drop & Ladder Climb Row (independently draggable in Edit Layout) */}
              {(isEditingLayout || snap.onPlatform || snap.nearLadder) && (
                <div className="flex items-center gap-1.5 pointer-events-none wr-touch-deck">
                  {(snap.nearLadder || isEditingLayout) && (() => {
                    const d = dragProps('climbUp', t.dragClimbUp, 'bottom right');
                    return (
                      <div
                        className={d.className}
                        style={d.style}
                        onPointerDown={d.onPointerDown}
                        onPointerMove={d.onPointerMove}
                        onPointerUp={d.onPointerUp}
                        onPointerCancel={d.onPointerCancel}
                      >
                        {d.labelEl}
                        <button
                          type="button"
                          onPointerDown={(e) => {
                            if (isEditingLayout) return;
                            e.preventDefault();
                            e.stopPropagation();
                            try {
                              e.currentTarget.setPointerCapture(e.pointerId);
                            } catch {
                              // Ignore if pointer capture is unavailable
                            }
                            onTouchClimbUp(true);
                          }}
                          onPointerUp={(e) => {
                            e.stopPropagation();
                            onTouchClimbUp(false);
                          }}
                          onPointerCancel={() => onTouchClimbUp(false)}
                          onLostPointerCapture={() => onTouchClimbUp(false)}
                          className={`wr-control-btn wr-control-btn-brass h-10 px-3 rounded-[4px] flex items-center gap-1 text-[11px] font-bold whitespace-nowrap ${isEditingLayout ? 'pointer-events-none' : ''}`}
                          aria-label={t.climbUp}
                        >
                          <ChevronUp className="w-4 h-4 pointer-events-none" />
                          <span className="pointer-events-none">{t.climbUp}</span>
                        </button>
                      </div>
                    );
                  })()}
                  {(snap.nearLadder || isEditingLayout) && (() => {
                    const d = dragProps('climbDown', t.dragClimbDown, 'bottom right');
                    return (
                      <div
                        className={d.className}
                        style={d.style}
                        onPointerDown={d.onPointerDown}
                        onPointerMove={d.onPointerMove}
                        onPointerUp={d.onPointerUp}
                        onPointerCancel={d.onPointerCancel}
                      >
                        {d.labelEl}
                        <button
                          type="button"
                          onPointerDown={(e) => {
                            if (isEditingLayout) return;
                            e.preventDefault();
                            e.stopPropagation();
                            try {
                              e.currentTarget.setPointerCapture(e.pointerId);
                            } catch {
                              // Ignore if pointer capture is unavailable
                            }
                            onTouchClimbDown(true);
                          }}
                          onPointerUp={(e) => {
                            e.stopPropagation();
                            onTouchClimbDown(false);
                          }}
                          onPointerCancel={() => onTouchClimbDown(false)}
                          onLostPointerCapture={() => onTouchClimbDown(false)}
                          className={`wr-control-btn h-10 px-3 rounded-[4px] flex items-center gap-1 text-[11px] font-bold text-[#e9dec7] whitespace-nowrap ${isEditingLayout ? 'pointer-events-none' : ''}`}
                          aria-label={t.climbDown}
                        >
                          <ChevronDown className="w-4 h-4 pointer-events-none" />
                          <span className="pointer-events-none">{t.climbDown}</span>
                        </button>
                      </div>
                    );
                  })()}
                  {(snap.onPlatform || isEditingLayout) && (() => {
                    const d = dragProps('drop', t.dragDrop, 'bottom right');
                    return (
                      <div
                        className={d.className}
                        style={d.style}
                        onPointerDown={d.onPointerDown}
                        onPointerMove={d.onPointerMove}
                        onPointerUp={d.onPointerUp}
                        onPointerCancel={d.onPointerCancel}
                      >
                        {d.labelEl}
                        <button
                          type="button"
                          onPointerDown={(e) => {
                            if (isEditingLayout) return;
                            e.preventDefault();
                            e.stopPropagation();
                            onDropPlatform();
                          }}
                          className={`wr-control-btn wr-control-btn-build h-10 px-3 rounded-[4px] flex items-center gap-1 text-[11px] font-bold whitespace-nowrap ${isEditingLayout ? 'pointer-events-none' : ''}`}
                          aria-label={t.dropPlatform}
                        >
                          <ArrowDown className="w-4 h-4 pointer-events-none" />
                          <span className="pointer-events-none">{t.dropPlatform}</span>
                        </button>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Upper Row: Scope (for sniper), Reload (when holding gun or editing) & Build Menu Toggle */}
              <div className="flex items-center gap-2 pointer-events-none wr-touch-deck">
                {(snap.hasScopeWeapon || isEditingLayout) && (() => {
                  const d = dragProps('scope', t.dragScope, 'bottom right');
                  return (
                    <div
                      className={d.className}
                      style={d.style}
                      onPointerDown={d.onPointerDown}
                      onPointerMove={d.onPointerMove}
                      onPointerUp={d.onPointerUp}
                      onPointerCancel={d.onPointerCancel}
                    >
                      {d.labelEl}
                      <button
                        type="button"
                        onPointerDown={(e) => {
                          if (isEditingLayout) return;
                          e.preventDefault();
                          e.stopPropagation();
                          onToggleScope();
                        }}
                        className={`wr-control-btn h-10 px-3 rounded-[4px] flex items-center gap-1.5 text-[11px] font-bold whitespace-nowrap ${
                          snap.isScoped
                            ? 'border-[#72ecff] bg-[#143947]/95 text-[#caf8ff]'
                            : 'text-[#e9dec7]'
                        } ${isEditingLayout ? 'pointer-events-none' : ''}`}
                        aria-label={t.scope}
                      >
                        <Crosshair className="w-4 h-4 pointer-events-none" />
                        <span className="pointer-events-none">{snap.isScoped ? t.unscope : t.scope}</span>
                      </button>
                    </div>
                  );
                })()}

                {(snap.activeMag !== null || isEditingLayout) && (() => {
                  const d = dragProps('reload', t.dragReload, 'bottom right');
                  const isReloading = snap.reloadProgress > 0;
                  return (
                    <div
                      className={d.className}
                      style={d.style}
                      onPointerDown={d.onPointerDown}
                      onPointerMove={d.onPointerMove}
                      onPointerUp={d.onPointerUp}
                      onPointerCancel={d.onPointerCancel}
                    >
                      {d.labelEl}
                      <button
                        type="button"
                        onPointerDown={(e) => {
                          if (isEditingLayout) return;
                          e.preventDefault();
                          e.stopPropagation();
                          onReload();
                        }}
                        className={`wr-control-btn h-10 px-3 rounded-[4px] flex items-center gap-1.5 text-[11px] font-bold whitespace-nowrap ${
                          snap.activeMag?.ammo === 0 && !isReloading
                            ? 'wr-control-btn-atk'
                            : isReloading
                            ? 'wr-control-btn-brass'
                            : 'text-[#e9dec7]'
                        } ${isEditingLayout ? 'pointer-events-none' : ''}`}
                        aria-label={t.reload}
                      >
                        <RefreshCw className={`w-4 h-4 pointer-events-none ${isReloading ? 'animate-spin' : ''}`} />
                        <span className="font-mono-num pointer-events-none">
                          {isReloading
                            ? `${Math.round(snap.reloadProgress * 100)}%`
                            : snap.activeMag
                            ? `${snap.activeMag.ammo}/${snap.activeMag.max}`
                            : t.reload}
                        </span>
                      </button>
                    </div>
                  );
                })()}

                {/* Build Menu Toggle Button (independently draggable) */}
                {(() => {
                  const d = dragProps('build', t.dragBuild, 'bottom right');
                  return (
                    <div
                      className={d.className}
                      style={d.style}
                      onPointerDown={d.onPointerDown}
                      onPointerMove={d.onPointerMove}
                      onPointerUp={d.onPointerUp}
                      onPointerCancel={d.onPointerCancel}
                    >
                      {d.labelEl}
                      <button
                        type="button"
                        data-pressed={pressedBtn.build}
                        onPointerDown={(e) => {
                          if (isEditingLayout) return;
                          e.preventDefault();
                          e.stopPropagation();
                          setPressedBtn((p) => ({ ...p, build: true }));
                          onTogglePanel('building');
                        }}
                        onPointerUp={(e) => {
                          e.stopPropagation();
                          setPressedBtn((p) => ({ ...p, build: false }));
                        }}
                        onPointerCancel={() => setPressedBtn((p) => ({ ...p, build: false }))}
                        className={`wr-control-btn h-10 px-3.5 rounded-[4px] flex items-center gap-1.5 text-[11px] font-bold ${
                          isBuildActive ? 'wr-control-btn-build' : 'text-[#e9dec7]'
                        } ${isEditingLayout ? 'pointer-events-none' : ''}`}
                        aria-label={t.build}
                      >
                        <Hammer className="w-4 h-4 pointer-events-none" />
                        <span className="pointer-events-none">{t.build}</span>
                      </button>
                    </div>
                  );
                })()}
              </div>

              {/* Primary Action Buttons Row: Unified Shoot / Smart Action Slot (EXACT same spot always) + Jump */}
              <div className="flex items-end gap-2.5 pointer-events-none wr-touch-deck">
                {(() => {
                  const d = dragProps('action', t.dragShoot, 'bottom right');
                  return (
                    <div
                      className={d.className}
                      style={d.style}
                      onPointerDown={d.onPointerDown}
                      onPointerMove={d.onPointerMove}
                      onPointerUp={d.onPointerUp}
                      onPointerCancel={d.onPointerCancel}
                    >
                      {d.labelEl}
                      {isRangedEquipped && !isEditingLayout ? (
                        <div
                          ref={shootRef}
                          onPointerDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            shootPointerId.current = e.pointerId;
                            try {
                              e.currentTarget.setPointerCapture(e.pointerId);
                            } catch {
                              // Ignore if pointer capture is unavailable
                            }
                            handleShootPointer(e);
                          }}
                          onPointerMove={(e) => {
                            if (shootPointerId.current === e.pointerId) handleShootPointer(e);
                          }}
                          onPointerUp={(e) => {
                            e.stopPropagation();
                            resetShoot(e.pointerId);
                          }}
                          onPointerCancel={(e) => {
                            e.stopPropagation();
                            resetShoot(e.pointerId);
                          }}
                          onLostPointerCapture={(e) => resetShoot(e.pointerId)}
                          className={`relative w-[64px] h-[64px] sm:w-[70px] sm:h-[70px] rounded-full border-2 flex items-center justify-center touch-none shadow-[0_6px_18px_rgba(0,0,0,0.6)] transition-colors ${
                            shootActive
                              ? 'bg-[#3d1714]/85 border-[#f87171]'
                              : 'bg-[#261412]/78 border-[#a6483f]'
                          }`}
                          aria-label={t.dragShoot}
                        >
                          <div
                            className="w-10 h-10 rounded-full bg-gradient-to-b from-[#e05b54] to-[#992520] border-2 border-[#ffc7c2] shadow-md flex flex-col items-center justify-center pointer-events-none"
                            style={{ transform: `translate(${shootKnob.x}px, ${shootKnob.y}px)` }}
                          >
                            <Crosshair className="w-4 h-4 text-[#fff2f0]" />
                            <span className="text-[7px] font-extrabold tracking-wider text-[#ffe4e0] leading-none mt-0.5">
                              {t.shoot}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-pressed={pressedBtn.action}
                          {...bindPad('action', () => {
                            if (smartAction.kind === 'consume') {
                              onUseHotbar(snap.hotbarIndex);
                              return false;
                            }
                            if (smartAction.hold) {
                              return true;
                            }
                            return false;
                          })}
                          className={`wr-control-btn ${
                            isEditingLayout ? 'wr-control-btn-atk' : smartAction.style
                          } w-[64px] h-[64px] sm:w-[70px] sm:h-[70px] rounded-full flex flex-col items-center justify-center ${
                            isEditingLayout ? 'pointer-events-none' : ''
                          }`}
                          aria-label={isEditingLayout ? t.dragShoot : smartAction.label}
                        >
                          {isEditingLayout ? (
                            <Crosshair className="w-6 h-6 pointer-events-none" />
                          ) : (
                            <SmartIcon className="w-6 h-6 pointer-events-none" />
                          )}
                          <span className="text-[8px] font-extrabold tracking-wider mt-0.5 pointer-events-none">
                            {isEditingLayout ? t.shoot : smartAction.label}
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })()}

                {(() => {
                  const d = dragProps('jump', t.dragJump, 'bottom right');
                  return (
                    <div
                      className={d.className}
                      style={d.style}
                      onPointerDown={d.onPointerDown}
                      onPointerMove={d.onPointerMove}
                      onPointerUp={d.onPointerUp}
                      onPointerCancel={d.onPointerCancel}
                    >
                      {d.labelEl}
                      <button
                        type="button"
                        data-pressed={pressedBtn.jump}
                        {...bindPad('jump', () => {
                          onTouchJump();
                          return true;
                        })}
                        className={`wr-control-btn wr-control-btn-brass w-[60px] h-[60px] sm:w-[66px] sm:h-[66px] rounded-full flex flex-col items-center justify-center ${isEditingLayout ? 'pointer-events-none' : ''}`}
                        aria-label="Jump"
                      >
                        <ArrowUp className="w-6 h-6 stroke-[2.6] pointer-events-none" />
                        <span className="text-[8px] font-extrabold tracking-wider -mt-0.5 pointer-events-none">
                          {t.jump}
                        </span>
                      </button>
                    </div>
                  );
                })()}
              </div>
            </>
          ) : (
            <div className="pointer-events-auto flex flex-col items-end gap-1.5">
              {(snap.onPlatform || snap.nearLadder) && (
                <div className="flex items-center gap-1">
                  {snap.nearLadder && (
                    <>
                      <button
                        type="button"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onTouchClimbUp(true);
                        }}
                        onPointerUp={() => onTouchClimbUp(false)}
                        onPointerCancel={() => onTouchClimbUp(false)}
                        onPointerLeave={() => onTouchClimbUp(false)}
                        className="wr-control-btn wr-control-btn-brass h-8 px-2.5 rounded-[4px] flex items-center gap-1 text-[10px] font-bold whitespace-nowrap cursor-pointer"
                        aria-label={t.climbUp}
                      >
                        <ChevronUp className="w-3.5 h-3.5 pointer-events-none" />
                        <span className="pointer-events-none">{t.climbUp}</span>
                      </button>
                      <button
                        type="button"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onTouchClimbDown(true);
                        }}
                        onPointerUp={() => onTouchClimbDown(false)}
                        onPointerCancel={() => onTouchClimbDown(false)}
                        onPointerLeave={() => onTouchClimbDown(false)}
                        className="wr-control-btn h-8 px-2.5 rounded-[4px] flex items-center gap-1 text-[10px] font-bold text-[#e9dec7] whitespace-nowrap cursor-pointer"
                        aria-label={t.climbDown}
                      >
                        <ChevronDown className="w-3.5 h-3.5 pointer-events-none" />
                        <span className="pointer-events-none">{t.climbDown}</span>
                      </button>
                    </>
                  )}
                  {snap.onPlatform && (
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onDropPlatform();
                      }}
                      className="wr-control-btn wr-control-btn-build h-8 px-2.5 rounded-[4px] flex items-center gap-1 text-[10px] font-bold whitespace-nowrap cursor-pointer"
                      aria-label={t.dropPlatform}
                    >
                      <ArrowDown className="w-3.5 h-3.5 pointer-events-none" />
                      <span className="pointer-events-none">{t.dropPlatform}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const VitalBar: React.FC<{
  icon: React.ReactNode;
  value: number;
  max: number;
  barClass: string;
}> = ({ icon, value, max, barClass }) => {
  const pct = Math.max(0, Math.min(100, (value / Math.max(1, max)) * 100));
  return (
    <div className="flex items-center gap-1">
      <div className="shrink-0">{icon}</div>
      <div className="w-13 sm:w-16 h-2.5 wr-bar-frame">
        <div
          className={`h-full transition-all duration-150 ${barClass}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-[10px] font-mono-num font-bold text-[#f4e8cd] w-6 text-right">
        {value}
      </span>
    </div>
  );
};

const ResChip: React.FC<{ src: string; count: number; title?: string }> = ({ src, count, title }) => (
  <span className="inline-flex items-center gap-1" title={title}>
    <img src={src} alt="" className="w-5 h-5 pixelated" />
    <span className="font-mono-num">{count}</span>
  </span>
);

const NavBtn: React.FC<{
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}> = ({ icon, label, active, onClick }) => (
  <button
    type="button"
    onPointerDown={(e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      onClick();
    }}
    onKeyDown={(e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onClick();
      }
    }}
    title={label}
    aria-label={label}
    className={`w-7 h-7 sm:w-8 sm:h-8 rounded-[2px] flex items-center justify-center transition-colors cursor-pointer touch-none ${
      active
        ? 'bg-[#e5b860] border border-[#fae1a4] text-[#19120a]'
        : 'text-[#d9c7a7] hover:bg-[#3a2d20] hover:text-[#fff2d6]'
    }`}
  >
    {icon}
  </button>
);
