import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowDownUp,
  Backpack,
  Boxes,
  Check,
  Compass,
  Flame,
  Hammer,
  Minus,
  Move,
  Package,
  Plus,
  RotateCcw,
  Save,
  Scissors,
  Search,
  Shield,
  Skull,
  Sliders,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  BUILD_COSTS,
  BUILD_OPTIONS,
  CRAFTING_RECIPES,
  GRAPHICS_PRESETS,
  ITEMS,
  RARITY_COLORS,
  SMELTING_RECIPES,
  TILE_META,
} from '../game/constants';
import { getText } from '../game/i18n';
import {
  CraftingRecipe,
  EngineSnapshot,
  GraphicsQuality,
  PanelId,
  TileId,
} from '../game/types';

interface PanelsProps {
  panel: PanelId;
  snap: EngineSnapshot;
  getIcon: (key: string) => string;
  onClose: () => void;
  onUseSlot: (idx: number) => void;
  onSwapSlots: (from: number, to: number) => void;
  onDropSlot: (idx: number) => void;
  onSplitSlot: (idx: number, amount: number) => void;
  onSortInventory: () => void;
  onUnequip: (slot: 'head' | 'chest' | 'legs') => void;
  onCraft: (r: CraftingRecipe) => void;
  onSelectBuildTile: (tile: TileId | null) => void;
  onSetUpgradeMode: (on: boolean) => void;
  onRenderMap: (canvas: HTMLCanvasElement) => void;
  onRenderCharacterPreview: (canvas: HTMLCanvasElement) => void;
  onRenameClaim: (id: number, name: string) => void;
  onExpandClaim: (id: number) => void;
  onUpdateSettings: (partial: Partial<EngineSnapshot['settings']>) => void;
  onStartEditLayout: () => void;
  onResetLayout: () => void;
  onSaveGame: () => void;
  onNewWorld: () => void;
  onFurnaceLoad: (invIdx: number, target: 'input' | 'fuel', amount?: number) => void;
  onFurnaceToggle: () => void;
  onFurnaceTake: (which: 'input' | 'fuel' | 'output') => void;
  onChestPut: (invIdx: number, amount?: number) => void;
  onChestTake: (containerIdx: number, amount?: number) => void;
  onChestTakeAll: () => void;
  isRotated: boolean;
  onFullscreenLandscape: () => void;
  onSuicide: () => void;
  onReturnToTitle: () => void;
}

type SettingsTab = 'graphics' | 'audio' | 'controls' | 'interface' | 'world';
type InvTab = 'bag' | 'vault';
type InvFilter = 'all' | 'gear' | 'resources' | 'consumables' | 'build';

const RESOURCE_VAULT_GROUPS: Array<{
  id: 'raw' | 'refined' | 'ammo' | 'provisions';
  itemIds: string[];
}> = [
  {
    id: 'raw',
    itemIds: ['wood', 'stone', 'dirt', 'sand', 'snow', 'ice', 'coal', 'copper_ore', 'iron_ore', 'gold_ore', 'sulfur', 'crystal_shard'],
  },
  {
    id: 'refined',
    itemIds: ['iron_ingot', 'brick', 'scrap', 'gunpowder', 'cloth', 'leather', 'fiber'],
  },
  {
    id: 'ammo',
    itemIds: ['arrow', 'bullet', 'rocket_ammo', 'fuel_can', 'grenade', 'satchel_charge', 'c4_charge'],
  },
  {
    id: 'provisions',
    itemIds: ['berries', 'raw_meat', 'cooked_meat', 'wheat_seed', 'wheat', 'bread', 'water_flask', 'medkit'],
  },
];

const KEY_PINNED_RESOURCES = ['wood', 'stone', 'coal', 'iron_ore', 'iron_ingot', 'gunpowder', 'scrap', 'bullet'] as const;

export const Panels: React.FC<PanelsProps> = ({
  panel,
  snap,
  getIcon,
  onClose,
  onUseSlot,
  onSwapSlots,
  onDropSlot,
  onSplitSlot,
  onSortInventory,
  onUnequip,
  onCraft,
  onSelectBuildTile,
  onSetUpgradeMode,
  onRenderMap,
  onRenderCharacterPreview,
  onRenameClaim,
  onExpandClaim,
  onUpdateSettings,
  onStartEditLayout,
  onResetLayout,
  onSaveGame,
  onNewWorld,
  onFurnaceLoad,
  onFurnaceToggle,
  onFurnaceTake,
  onChestPut,
  onChestTake,
  onChestTakeAll,
  isRotated,
  onFullscreenLandscape,
  onSuicide,
  onReturnToTitle,
}) => {
  const t = getText(snap.settings.language);
  const [selectedSlot, setSelectedSlot] = useState<number>(0);
  const [invTab, setInvTab] = useState<InvTab>('bag');
  const [invFilter, setInvFilter] = useState<InvFilter>('all');
  const [invSearch, setInvSearch] = useState<string>('');
  const [dragFromSlot, setDragFromSlot] = useState<number | null>(null);
  const [swapFromSlot, setSwapFromSlot] = useState<number | null>(null);
  const [craftCat, setCraftCat] = useState<'all' | CraftingRecipe['category']>('all');
  const [craftingId, setCraftingId] = useState<string | null>(null);
  const [buildGroup, setBuildGroup] = useState<'all' | 'structure' | 'access' | 'station' | 'defense'>('all');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('controls');
  const [claimNameInput, setClaimNameInput] = useState('');
  const [customSplit, setCustomSplit] = useState<{
    source: 'chest' | 'chest_inv' | 'furnace_inv';
    idx: number;
    itemId: string;
    max: number;
  } | null>(null);
  const [customAmt, setCustomAmt] = useState<number>(1);
  const [invSplitAmt, setInvSplitAmt] = useState<number>(1);
  const mapRef = useRef<HTMLCanvasElement | null>(null);
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const craftTimerRef = useRef<number | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const scrollDragRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
  }>({ active: false, moved: false, pointerId: -1, startX: 0, startY: 0, lastX: 0, lastY: 0 });
  const suppressClickRef = useRef(false);
  const isFinePointer =
    typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches;

  useEffect(() => {
    if (panel === 'map' && mapRef.current) {
      onRenderMap(mapRef.current);
    }
  }, [panel, snap.playerTile.tx, snap.playerTile.ty, onRenderMap]);

  useEffect(() => {
    if (panel !== 'inventory') return;
    if (previewRef.current) onRenderCharacterPreview(previewRef.current);
    const id = window.setInterval(() => {
      if (previewRef.current) onRenderCharacterPreview(previewRef.current);
    }, 120);
    return () => window.clearInterval(id);
  }, [panel, onRenderCharacterPreview]);

  useEffect(() => {
    if (snap.territory.activeClaim) {
      setClaimNameInput(snap.territory.activeClaim.name);
    }
  }, [snap.territory.activeClaim?.id]);

  useEffect(() => {
    setCustomSplit(null);
    setSwapFromSlot(null);
    if (panel === 'inventory') {
      setInvTab('bag');
    }
  }, [panel]);

  const selSlotCount = snap.inventory[selectedSlot]?.count || 0;
  useEffect(() => {
    setInvSplitAmt(Math.max(1, Math.floor(selSlotCount / 2)));
  }, [selectedSlot, selSlotCount]);

  useEffect(() => {
    return () => {
      if (craftTimerRef.current) window.clearTimeout(craftTimerRef.current);
    };
  }, []);

  if (panel === 'none') return null;

  const titles: Record<Exclude<PanelId, 'none'>, string> = {
    inventory: t.inventoryTitle,
    crafting: t.craftingTitle,
    building: t.buildingTitle,
    map: t.mapTitle,
    territory: t.territoryTitle,
    settings: t.settingsTitle,
    furnace: t.furnaceTitle,
    chest: snap.activeChest?.title || t.chestTitle,
  };

  const countItem = (id: string) =>
    snap.inventory.reduce((acc, s) => acc + (s && s.itemId === id ? s.count : 0), 0);

  const selSlot = snap.inventory[selectedSlot];
  const selDef = selSlot ? ITEMS[selSlot.itemId] : undefined;
  const activeWeaponSlot = snap.hotbarIndex >= 0 ? snap.inventory[snap.hotbarIndex] : null;
  const activeWeaponDef = activeWeaponSlot ? ITEMS[activeWeaponSlot.itemId] : undefined;

  const openCustomSplit = (
    source: 'chest' | 'chest_inv' | 'furnace_inv',
    idx: number,
    itemId: string,
    max: number
  ) => {
    setCustomSplit({ source, idx, itemId, max });
    setCustomAmt(Math.max(1, Math.floor(max / 2)));
  };

  const executeSplitTransfer = (qty: number) => {
    if (!customSplit) return;
    const clamped = Math.max(1, Math.min(customSplit.max, Math.floor(qty)));
    if (customSplit.source === 'chest') onChestTake(customSplit.idx, clamped);
    else if (customSplit.source === 'chest_inv') onChestPut(customSplit.idx, clamped);
    else if (customSplit.source === 'furnace_inv') onFurnaceLoad(customSplit.idx, 'input', clamped);
    setCustomSplit(null);
  };

  const renderCustomSplitCard = () => {
    if (!customSplit) return null;
    const def = ITEMS[customSplit.itemId];
    if (!def) return null;
    return (
      <div className="wr-panel-iron p-2.5 flex flex-wrap items-center justify-between gap-2.5 border border-[#f0ca78]/75 wr-pop-in">
        <div className="flex items-center gap-2 min-w-0">
          <div className="wr-slot w-9 h-9 flex items-center justify-center shrink-0">
            <img src={getIcon(def.spriteKey)} alt={def.name} className="w-7 h-7 pixelated" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#f6e3b8] truncate">{def.name}</p>
            <p className="text-[10px] font-mono-num text-[#a89a81]">
              {customAmt} / {customSplit.max}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 flex-1 min-w-[200px] max-w-sm">
          <button
            type="button"
            onClick={() => setCustomAmt(1)}
            className="wr-btn-stone px-2 py-1 text-[10px] font-mono-num font-bold cursor-pointer"
          >
            ×1
          </button>
          <button
            type="button"
            onClick={() => setCustomAmt(Math.max(1, Math.floor(customSplit.max / 4)))}
            className="wr-btn-stone px-2 py-1 text-[10px] font-mono-num font-bold cursor-pointer"
          >
            ¼
          </button>
          <button
            type="button"
            onClick={() => setCustomAmt(Math.max(1, Math.floor(customSplit.max / 2)))}
            className="wr-btn-stone px-2 py-1 text-[10px] font-mono-num font-bold cursor-pointer"
          >
            ½
          </button>
          <button
            type="button"
            onClick={() => setCustomAmt((v) => Math.max(1, v - 1))}
            className="wr-btn-stone p-1.5 cursor-pointer"
          >
            <Minus className="w-3 h-3" />
          </button>
          <input
            type="range"
            min={1}
            max={customSplit.max}
            value={customAmt}
            onChange={(e) => setCustomAmt(Number(e.target.value))}
            className="flex-1 accent-[#d99b38]"
          />
          <button
            type="button"
            onClick={() => setCustomAmt((v) => Math.min(customSplit.max, v + 1))}
            className="wr-btn-stone p-1.5 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setCustomSplit(null)}
            className="wr-btn-stone px-2 py-1 text-[11px] font-bold cursor-pointer"
          >
            ✕
          </button>
          <button
            type="button"
            onClick={() => executeSplitTransfer(customSplit.max)}
            className="wr-btn-iron px-2.5 py-1 text-[11px] font-bold whitespace-nowrap cursor-pointer"
          >
            {t.transferAll}
          </button>
          <button
            type="button"
            onClick={() => executeSplitTransfer(customAmt)}
            className="wr-btn-brass px-3 py-1 text-[11px] font-mono-num whitespace-nowrap cursor-pointer"
          >
            {t.splitStack} ×{customAmt}
          </button>
        </div>
      </div>
    );
  };

  const triggerCraft = (recipe: CraftingRecipe) => {
    if (craftingId) return;
    setCraftingId(recipe.id);
    craftTimerRef.current = window.setTimeout(() => {
      onCraft(recipe);
      setCraftingId(null);
    }, 300);
  };

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center p-2 sm:p-4 bg-black/62 wr-safe-hud pointer-events-auto"
      dir={snap.settings.language === 'ar' ? 'rtl' : 'ltr'}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onPointerCancel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        className="wr-panel wr-rivets w-full max-w-4xl max-h-[92%] flex flex-col overflow-hidden wr-pop-in"
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Bar */}
        <div className="flex items-center justify-between px-4 py-2 border-b-2 border-[#4e3826] bg-[#1a130e]/95 shrink-0">
          <h2 className="font-display text-base sm:text-lg font-extrabold tracking-wide text-[#f6e3b8]">
            {titles[panel]}
          </h2>
          <button
            onClick={onClose}
            className="wr-btn-iron w-8 h-8 flex items-center justify-center cursor-pointer"
            aria-label="Close panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body (direct finger-drag scroll supported even in 90°-rotated landscape) */}
        <div
          ref={scrollBodyRef}
          className={`flex-1 overflow-y-auto wr-scroll p-3 sm:p-4 select-none ${
            isRotated ? 'touch-none' : 'touch-pan-y'
          }`}
          onPointerDown={(e) => {
            const target = e.target as HTMLElement | null;
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
              return;
            }
            if (!isRotated && e.pointerType !== 'touch') {
              // Allow desktop scrollbar / native mouse interactions without interference
              return;
            }
            if (!isRotated && e.pointerType === 'touch') {
              // Native vertical touch scrolling works smoothly when unrotated
              return;
            }
            scrollDragRef.current = {
              active: true,
              moved: false,
              pointerId: e.pointerId,
              startX: e.clientX,
              startY: e.clientY,
              lastX: e.clientX,
              lastY: e.clientY,
            };
          }}
          onPointerMove={(e) => {
            const st = scrollDragRef.current;
            if (!st.active || st.pointerId !== e.pointerId) return;
            const el = scrollBodyRef.current;
            if (!el) return;
            const totalMove = Math.hypot(e.clientX - st.startX, e.clientY - st.startY);
            if (totalMove > 6) {
              st.moved = true;
            }
            if (st.moved) {
              // In CSS rotate(90deg), local +Y points left (-clientX), so swiping toward +clientX scrolls down.
              const delta = isRotated ? e.clientX - st.lastX : st.lastY - e.clientY;
              el.scrollTop += delta;
            }
            st.lastX = e.clientX;
            st.lastY = e.clientY;
          }}
          onPointerUp={(e) => {
            const st = scrollDragRef.current;
            if (st.active && st.pointerId === e.pointerId) {
              if (st.moved) {
                suppressClickRef.current = true;
                window.setTimeout(() => {
                  suppressClickRef.current = false;
                }, 40);
              }
              st.active = false;
              st.moved = false;
              st.pointerId = -1;
            }
          }}
          onPointerCancel={() => {
            scrollDragRef.current.active = false;
            scrollDragRef.current.moved = false;
            scrollDragRef.current.pointerId = -1;
          }}
          onClickCapture={(e) => {
            if (suppressClickRef.current) {
              e.stopPropagation();
              e.preventDefault();
            }
          }}
        >
          {panel === 'inventory' && (() => {
            const usedSlots = snap.inventory.filter(Boolean).length;
            const freeSlots = snap.inventory.length - usedSlots;
            const searchQuery = invSearch.trim().toLowerCase();
            const matchesFilter = (itemId: string | undefined): boolean => {
              if (!itemId) return invFilter === 'all' && !searchQuery;
              const def = ITEMS[itemId];
              if (!def) return false;
              if (searchQuery && !def.name.toLowerCase().includes(searchQuery) && !def.id.toLowerCase().includes(searchQuery)) {
                return false;
              }
              if (invFilter === 'all') return true;
              if (invFilter === 'gear') return def.category === 'tool' || def.category === 'weapon';
              if (invFilter === 'resources') return def.category === 'resource' || def.category === 'ammo';
              if (invFilter === 'consumables') return def.category === 'consumable';
              return def.category === 'armor' || def.category === 'building' || def.category === 'station';
            };
            const hasActiveFilter = invFilter !== 'all' || searchQuery.length > 0;
            const findSlotByItem = (itemId: string) =>
              snap.inventory.findIndex((s) => s && s.itemId === itemId);

            const renderInvSlotButton = (idx: number, isHotbarSlot: boolean) => {
              const slot = snap.inventory[idx];
              const def = slot ? ITEMS[slot.itemId] : undefined;
              const active = idx === selectedSlot;
              const isSwapSrc = idx === swapFromSlot;
              const isEquippedHotbar = isHotbarSlot && idx === snap.hotbarIndex;
              const isMatch = matchesFilter(slot?.itemId);
              const maxDur = def?.maxDurability || 0;
              const durRatio =
                slot && typeof slot.durability === 'number' && maxDur > 0
                  ? Math.max(0, Math.min(1, slot.durability / maxDur))
                  : null;
              const rarityColor = def ? RARITY_COLORS[def.rarity] : undefined;

              return (
                <button
                  key={idx}
                  type="button"
                  draggable={!!slot && isFinePointer}
                  onDragStart={() => setDragFromSlot(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragFromSlot !== null && dragFromSlot !== idx) {
                      onSwapSlots(dragFromSlot, idx);
                      setSelectedSlot(idx);
                    }
                    setDragFromSlot(null);
                  }}
                  onClick={() => {
                    if (swapFromSlot !== null) {
                      if (swapFromSlot !== idx) {
                        onSwapSlots(swapFromSlot, idx);
                        setSelectedSlot(idx);
                      }
                      setSwapFromSlot(null);
                    } else {
                      setSelectedSlot(idx);
                    }
                  }}
                  onDoubleClick={() => slot && onUseSlot(idx)}
                  title={def ? `${def.name} (×${slot?.count})` : `${t.empty} #${idx + 1}`}
                  className={`relative min-h-[52px] sm:min-h-[56px] flex items-center justify-center cursor-pointer transition-opacity ${
                    isRotated ? 'touch-none' : 'touch-pan-y'
                  } ${
                    isSwapSrc
                      ? 'wr-slot ring-2 ring-[#f0ca78] bg-[#f0ca78]/18'
                      : active
                      ? 'wr-slot wr-slot-active'
                      : isEquippedHotbar
                      ? 'wr-slot border-[#d9a448]/85'
                      : 'wr-slot'
                  } ${hasActiveFilter && !isMatch ? 'opacity-25' : 'opacity-100'}`}
                >
                  {rarityColor && (
                    <span
                      className="absolute top-0 inset-x-0 h-[2px] opacity-80 pointer-events-none"
                      style={{ backgroundColor: rarityColor }}
                    />
                  )}
                  {isHotbarSlot && (
                    <span
                      className={`absolute top-1 left-1 text-[9px] font-mono-num font-bold leading-none ${
                        isEquippedHotbar ? 'text-[#f0ca78]' : 'text-[#99896e]'
                      }`}
                    >
                      {idx + 1}
                    </span>
                  )}
                  {def && (
                    <img
                      src={getIcon(def.spriteKey)}
                      alt={def.name}
                      className="w-9 h-9 sm:w-10 sm:h-10 pixelated pointer-events-none drop-shadow-[0_2px_3px_rgba(0,0,0,0.65)]"
                    />
                  )}
                  {slot && slot.count > 1 && (
                    <span className="absolute bottom-0.5 right-1 px-1 rounded-[2px] bg-black/70 text-[10px] font-mono-num font-bold text-[#fff4d6] leading-tight">
                      {slot.count}
                    </span>
                  )}
                  {durRatio !== null && durRatio < 1 && (
                    <div className="absolute bottom-0.5 left-1 right-1 h-[3px] bg-black/85">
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
            };

            const armorSlots: Array<{ key: 'head' | 'chest' | 'legs'; label: string }> = [
              { key: 'head', label: t.headSlot },
              { key: 'chest', label: t.chestSlot },
              { key: 'legs', label: t.legsSlot },
            ];

            return (
              <div className="flex flex-col gap-3">
                {/* Top Navigation & Stockpile Summary Header */}
                <div className="wr-panel-iron p-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setInvTab('bag')}
                      className={`px-3 py-1.5 min-h-[38px] flex items-center gap-1.5 text-xs font-bold cursor-pointer whitespace-nowrap ${
                        invTab === 'bag' ? 'wr-tab-active' : 'wr-tab'
                      }`}
                    >
                      <Backpack className="w-3.5 h-3.5" />
                      <span>{t.invViewBag}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setInvTab('vault')}
                      className={`px-3 py-1.5 min-h-[38px] flex items-center gap-1.5 text-xs font-bold cursor-pointer whitespace-nowrap ${
                        invTab === 'vault' ? 'wr-tab-active' : 'wr-tab'
                      }`}
                    >
                      <Boxes className="w-3.5 h-3.5" />
                      <span>{t.invViewVault}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="wr-panel-inset px-2.5 py-1 flex items-center gap-3 text-[11px] font-mono-num">
                      <span className="text-[#a89a81]">
                        {t.capacity}: <strong className="text-[#f6e3b8]">{usedSlots}/{snap.inventory.length}</strong>
                      </span>
                      <span className="text-[#a89a81]">
                        {t.freeSlots}: <strong className="text-[#6ee7b7]">{freeSlots}</strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={onSortInventory}
                      className="wr-btn-iron min-h-[38px] flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      <ArrowDownUp className="w-3.5 h-3.5 text-[#f0ca78]" />
                      {t.sort}
                    </button>
                  </div>
                </div>

                {invTab === 'vault' ? (
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between text-[11px] text-[#cbbba0] px-1">
                      <span>{t.tapToSelect}</span>
                      <span className="font-mono-num text-[#f0ca78]">
                        {RESOURCE_VAULT_GROUPS.reduce((sum, g) => sum + g.itemIds.filter((id) => countItem(id) > 0).length, 0)}{' '}
                        / {RESOURCE_VAULT_GROUPS.reduce((sum, g) => sum + g.itemIds.length, 0)}
                      </span>
                    </div>
                    {RESOURCE_VAULT_GROUPS.map((group) => {
                      const groupTitle =
                        group.id === 'raw'
                          ? t.resGroupRaw
                          : group.id === 'refined'
                          ? t.resGroupRefined
                          : group.id === 'ammo'
                          ? t.resGroupAmmo
                          : t.resGroupProvisions;
                      return (
                        <div key={group.id} className="wr-panel-inset p-2.5 flex flex-col gap-2">
                          <div className="flex items-center justify-between border-b border-[#3b2e21] pb-1.5">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-[#f0ca78]">{groupTitle}</h3>
                            <span className="text-[10px] font-mono-num text-[#a89a81]">
                              {group.itemIds.filter((id) => countItem(id) > 0).length}/{group.itemIds.length}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                            {group.itemIds.map((itemId) => {
                              const def = ITEMS[itemId];
                              if (!def) return null;
                              const total = countItem(itemId);
                              const firstIdx = findSlotByItem(itemId);
                              return (
                                <button
                                  key={itemId}
                                  type="button"
                                  disabled={total === 0}
                                  onClick={() => {
                                    if (firstIdx >= 0) {
                                      setSelectedSlot(firstIdx);
                                      setInvTab('bag');
                                      setInvFilter('all');
                                      setInvSearch('');
                                    }
                                  }}
                                  className={`wr-panel-iron p-2 min-h-[56px] flex items-center gap-2.5 text-left transition-all ${
                                    total > 0
                                      ? 'cursor-pointer hover:border-[#f0ca78] opacity-100'
                                      : 'opacity-45 cursor-default'
                                  }`}
                                >
                                  <div className="wr-slot w-11 h-11 flex items-center justify-center shrink-0">
                                    <img
                                      src={getIcon(def.spriteKey)}
                                      alt={def.name}
                                      className="w-9 h-9 pixelated pointer-events-none"
                                    />
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <p className="text-xs font-bold text-[#f4e8cd] truncate">{def.name}</p>
                                    <p
                                      className={`text-sm font-mono-num font-extrabold ${
                                        total > 0 ? 'text-[#f0ca78]' : 'text-[#7c705d]'
                                      }`}
                                    >
                                      {total > 0 ? `×${total}` : '0'}
                                    </p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                    {/* LEFT COLUMN: Character Rig, Vitals Readout, Armor & Pinned Resources */}
                    <div className="lg:col-span-4 flex flex-col gap-2.5">
                      <div className="wr-panel-inset p-2.5 flex items-center gap-3">
                        <div className="wr-slot w-[108px] h-[108px] flex items-center justify-center shrink-0">
                          <canvas
                            ref={previewRef}
                            width={140}
                            height={140}
                            className="w-[100px] h-[100px] block pixelated"
                          />
                        </div>
                        <div className="flex-1 min-w-0 flex flex-col gap-1.5 text-[11px] font-mono-num">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-[#f0ca78]">{t.level}{snap.level}</span>
                            <span className="inline-flex items-center gap-1 font-bold text-[#e9dec7]">
                              <Shield className="w-3.5 h-3.5 text-[#d9a448]" />
                              {snap.defense} {t.totalDefense}
                            </span>
                          </div>
                          <div className="space-y-1 text-[10px]">
                            <div className="flex justify-between text-[#f3a6a6]">
                              <span>HP</span>
                              <span>{snap.hp}/{snap.maxHp}</span>
                            </div>
                            <div className="flex justify-between text-[#f0be73]">
                              <span>FOOD</span>
                              <span>{snap.hunger}/{snap.maxHunger}</span>
                            </div>
                            <div className="flex justify-between text-[#7dd3fc]">
                              <span>H2O</span>
                              <span>{snap.thirst}/{snap.maxThirst}</span>
                            </div>
                          </div>
                          <div className="pt-1 border-t border-[#3b2e21] flex items-center gap-2 min-w-0">
                            <div className="wr-slot w-8 h-8 flex items-center justify-center shrink-0 border-[#c69138]/70">
                              {activeWeaponDef ? (
                                <img src={getIcon(activeWeaponDef.spriteKey)} alt={activeWeaponDef.name} className="w-6 h-6 pixelated" />
                              ) : (
                                <span className="text-[10px] text-[#665947]">—</span>
                              )}
                            </div>
                            <span className="text-[11px] font-sans font-semibold text-[#f4e8cd] truncate">
                              {activeWeaponDef ? activeWeaponDef.name : t.handsEmpty}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Armor Equipment Slots */}
                      <div className="wr-panel-inset p-2 flex flex-col gap-1.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#cbbba0] px-0.5">
                          {t.equippedArmor}
                        </p>
                        <div className="grid grid-cols-3 lg:grid-cols-1 gap-1.5">
                          {armorSlots.map(({ key: slotKey, label }) => {
                            const id = snap.equipment[slotKey];
                            const def = id ? ITEMS[id] : undefined;
                            return (
                              <button
                                key={slotKey}
                                type="button"
                                onClick={() => def && onUnequip(slotKey)}
                                className="wr-panel-iron hover:border-[#c69138] min-h-[48px] flex items-center gap-2 p-1.5 text-left transition-colors cursor-pointer"
                              >
                                <div className="wr-slot w-10 h-10 flex items-center justify-center shrink-0">
                                  {def ? (
                                    <img src={getIcon(def.spriteKey)} alt={def.name} className="w-8 h-8 pixelated" />
                                  ) : (
                                    <Shield className="w-4 h-4 text-[#5c5040]" />
                                  )}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="text-[9px] uppercase tracking-wider text-[#a89a81]">{label}</span>
                                    {def?.defense && (
                                      <span className="text-[10px] font-mono-num font-bold text-[#6ee7b7]">
                                        +{def.defense}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] font-semibold text-[#f4e8cd] truncate">
                                    {def ? def.name : t.empty}
                                  </p>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Core Resources Quick Ledger inside Inventory */}
                      <div className="wr-panel-inset p-2 flex flex-col gap-1.5">
                        <div className="flex items-center justify-between px-0.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[#f0ca78]">
                            {t.resourcesSummary}
                          </p>
                          <button
                            type="button"
                            onClick={() => setInvTab('vault')}
                            className="text-[10px] font-bold text-[#d9c7a7] hover:text-[#f6e3b8] underline cursor-pointer"
                          >
                            {t.invViewVault}
                          </button>
                        </div>
                        <div className="grid grid-cols-4 lg:grid-cols-2 gap-1.5">
                          {KEY_PINNED_RESOURCES.map((resId) => {
                            const rDef = ITEMS[resId];
                            if (!rDef) return null;
                            const total = countItem(resId);
                            const slotIdx = findSlotByItem(resId);
                            return (
                              <button
                                key={resId}
                                type="button"
                                disabled={slotIdx < 0}
                                onClick={() => slotIdx >= 0 && setSelectedSlot(slotIdx)}
                                className={`wr-panel-iron px-2 py-1.5 min-h-[40px] flex items-center gap-2 text-left ${
                                  slotIdx >= 0 ? 'cursor-pointer hover:border-[#f0ca78]' : 'opacity-45 cursor-default'
                                }`}
                                title={rDef.name}
                              >
                                <img src={getIcon(rDef.spriteKey)} alt={rDef.name} className="w-6 h-6 pixelated shrink-0" />
                                <div className="min-w-0 flex-1">
                                  <p className="text-[9px] text-[#b8a98e] truncate">{rDef.name.split(' ')[0]}</p>
                                  <p className="text-xs font-mono-num font-bold text-[#fff4d6] leading-none">{total}</p>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* RIGHT COLUMN: Filter/Search Bar, Hotbar Dock, 24-Slot Backpack & Item Inspector */}
                    <div className="lg:col-span-8 flex flex-col gap-2.5">
                      {/* Category Filter + Search Bar */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1">
                          {(
                            [
                              ['all', t.filterAll],
                              ['gear', t.filterGear],
                              ['resources', t.filterResources],
                              ['consumables', t.filterConsumables],
                              ['build', t.filterBuild],
                            ] as Array<[InvFilter, string]>
                          ).map(([fKey, fLabel]) => (
                            <button
                              key={fKey}
                              type="button"
                              onClick={() => setInvFilter(fKey)}
                              className={`px-2.5 py-1 min-h-[34px] text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                                invFilter === fKey ? 'wr-tab-active' : 'wr-tab'
                              }`}
                            >
                              {fLabel}
                            </button>
                          ))}
                        </div>
                        <div className="relative flex items-center min-w-[150px] flex-1 sm:flex-initial">
                          <Search className="w-3.5 h-3.5 text-[#9c8c72] absolute left-2 pointer-events-none" />
                          <input
                            type="text"
                            value={invSearch}
                            onChange={(e) => setInvSearch(e.target.value)}
                            placeholder={t.searchItems}
                            className="w-full sm:w-44 bg-[#110d0a] border border-[#493b2d] focus:border-[#d9a448] rounded-[2px] pl-7 pr-6 py-1 text-xs text-[#f4e8cd] placeholder:text-[#7c705d] outline-none"
                          />
                          {invSearch && (
                            <button
                              type="button"
                              onClick={() => setInvSearch('')}
                              className="absolute right-1.5 text-[#a89a81] hover:text-[#f6e3b8] cursor-pointer"
                              aria-label={t.clearSearch}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {swapFromSlot !== null && (
                        <div className="wr-panel-iron px-3 py-1.5 flex items-center justify-between gap-2 border-[#f0ca78]/80 text-xs">
                          <span className="font-semibold text-[#f0ca78]">
                            {snap.settings.language === 'ar'
                              ? `وضع النقل: اضغط أي خانة للتبديل مع الخانة #${swapFromSlot + 1}`
                              : `Swap mode: tap any slot to swap with #${swapFromSlot + 1}`}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSwapFromSlot(null)}
                            className="wr-btn-stone px-2 py-0.5 text-[11px] font-bold cursor-pointer"
                          >
                            ✕
                          </button>
                        </div>
                      )}

                      {/* Section 1: Quick Hotbar Dock (Slots 1-8) */}
                      <div className="wr-panel-inset p-2 flex flex-col gap-1.5 border-[#9e7736]/60">
                        <div className="flex items-center justify-between px-0.5 text-[10px]">
                          <span className="font-bold uppercase tracking-wider text-[#f0ca78]">
                            {t.hotbar} (1–8)
                          </span>
                          <span className="font-mono-num text-[#a89a81]">
                            {snap.inventory.slice(0, 8).filter(Boolean).length}/8
                          </span>
                        </div>
                        <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                          {Array.from({ length: 8 }).map((_, idx) => renderInvSlotButton(idx, true))}
                        </div>
                      </div>

                      {/* Section 2: Main Backpack (Slots 9-32) */}
                      <div className="wr-panel-inset p-2 flex flex-col gap-1.5">
                        <div className="flex items-center justify-between px-0.5 text-[10px]">
                          <span className="font-bold uppercase tracking-wider text-[#d9c7a7]">
                            {t.backpack} (9–32)
                          </span>
                          <span className="font-mono-num text-[#a89a81]">
                            {snap.inventory.slice(8).filter(Boolean).length}/{snap.inventory.length - 8}
                          </span>
                        </div>
                        <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                          {Array.from({ length: snap.inventory.length - 8 }).map((_, offset) =>
                            renderInvSlotButton(8 + offset, false)
                          )}
                        </div>
                      </div>

                      {/* Section 3: Enhanced Selected Item Inspector */}
                      <div className="wr-panel-inset p-3">
                        {selDef && selSlot ? (
                          <div className="flex flex-col gap-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="wr-slot w-14 h-14 flex items-center justify-center shrink-0 border-[#c69138]/70">
                                  <img
                                    src={getIcon(selDef.spriteKey)}
                                    alt={selDef.name}
                                    className="w-12 h-12 pixelated drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)]"
                                  />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <h3 className="font-display text-sm sm:text-base font-bold text-[#f6e3b8] truncate">
                                      {selDef.name}
                                    </h3>
                                    <span className="text-[10px] font-mono-num text-[#a89a81]">
                                      #{selectedSlot + 1}
                                    </span>
                                  </div>
                                  <p
                                    className="text-[11px] font-semibold capitalize font-mono-num"
                                    style={{ color: RARITY_COLORS[selDef.rarity] }}
                                  >
                                    {selDef.rarity} · {selDef.category} · {t.stackLabel} {selSlot.count}/{selDef.maxStack}
                                  </p>
                                  {typeof selSlot.durability === 'number' && selDef.maxDurability && (
                                    <p className="text-[10px] font-mono-num text-[#b8e9c9]">
                                      {t.durability}: {selSlot.durability}/{selDef.maxDurability}
                                    </p>
                                  )}
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (selDef.placeTile !== undefined) {
                                      onSelectBuildTile(selDef.placeTile);
                                      onClose();
                                    } else {
                                      onUseSlot(selectedSlot);
                                    }
                                  }}
                                  className="wr-btn-brass min-h-[40px] py-1.5 px-3.5 text-xs cursor-pointer"
                                >
                                  {selDef.placeTile !== undefined
                                    ? t.build
                                    : selDef.category === 'consumable'
                                    ? t.useItem
                                    : selDef.category === 'armor'
                                    ? t.equipArmor
                                    : selectedSlot < 8
                                    ? selectedSlot === snap.hotbarIndex
                                      ? t.unequip
                                      : t.selectHotbar
                                    : t.moveToHotbar}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setSwapFromSlot(swapFromSlot === selectedSlot ? null : selectedSlot)}
                                  className={`min-h-[40px] py-1.5 px-3 flex items-center gap-1 text-xs font-bold cursor-pointer ${
                                    swapFromSlot === selectedSlot ? 'wr-btn-brass' : 'wr-btn-iron'
                                  }`}
                                >
                                  <Move className="w-3.5 h-3.5" />
                                  {snap.settings.language === 'ar' ? 'نقل' : 'Swap'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDropSlot(selectedSlot)}
                                  className="wr-btn-danger min-h-[40px] py-1.5 px-3 flex items-center gap-1 text-xs font-bold cursor-pointer"
                                  title={t.drop}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  {t.drop}
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#d6c8ad]">
                              <p className="leading-snug flex-1 min-w-[180px]">{selDef.description}</p>
                              <div className="flex flex-wrap gap-2 font-mono-num text-[11px] text-[#f0ca78]">
                                {selDef.damage && <span className="wr-panel-iron px-2 py-0.5">DMG {selDef.damage}</span>}
                                {selDef.miningPower && <span className="wr-panel-iron px-2 py-0.5">MINE {selDef.miningPower}</span>}
                                {selDef.chopPower && <span className="wr-panel-iron px-2 py-0.5">CHOP {selDef.chopPower}</span>}
                                {selDef.defense && <span className="wr-panel-iron px-2 py-0.5">DEF +{selDef.defense}</span>}
                                {selDef.healHp && <span className="wr-panel-iron px-2 py-0.5 text-[#8ef0b7]">HP +{selDef.healHp}</span>}
                                {selDef.healHunger && <span className="wr-panel-iron px-2 py-0.5 text-[#fbbf24]">FOOD +{selDef.healHunger}</span>}
                                {selDef.healThirst && <span className="wr-panel-iron px-2 py-0.5 text-[#7dd3fc]">H2O +{selDef.healThirst}</span>}
                              </div>
                            </div>

                            {selSlot.count > 1 && (
                              <div className="pt-2 border-t border-[#3b2e21] flex flex-wrap items-center gap-2">
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#d9c7a7]">
                                  <Scissors className="w-3.5 h-3.5 text-[#f0ca78]" />
                                  {t.splitStack}
                                </span>
                                <input
                                  type="range"
                                  min={1}
                                  max={selSlot.count - 1}
                                  value={Math.min(selSlot.count - 1, Math.max(1, invSplitAmt))}
                                  onChange={(e) => setInvSplitAmt(Number(e.target.value))}
                                  className="flex-1 min-w-[100px] accent-[#d99b38]"
                                />
                                <button
                                  type="button"
                                  onClick={() => setInvSplitAmt(1)}
                                  className="wr-btn-stone px-2 py-1 text-[10px] font-mono-num font-bold cursor-pointer"
                                >
                                  ×1
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setInvSplitAmt(Math.max(1, Math.floor(selSlot.count / 4)))}
                                  className="wr-btn-stone px-2 py-1 text-[10px] font-mono-num font-bold cursor-pointer"
                                >
                                  ¼
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setInvSplitAmt(Math.max(1, Math.floor(selSlot.count / 2)))}
                                  className="wr-btn-stone px-2 py-1 text-[10px] font-mono-num font-bold cursor-pointer"
                                >
                                  ½
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSplitSlot(
                                      selectedSlot,
                                      Math.min(selSlot.count - 1, Math.max(1, invSplitAmt))
                                    )
                                  }
                                  className="wr-btn-brass px-3 py-1 text-[11px] font-mono-num font-bold whitespace-nowrap cursor-pointer"
                                >
                                  {t.splitStack} ×{Math.min(selSlot.count - 1, Math.max(1, invSplitAmt))}
                                </button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <p className="text-xs text-[#9c8c72] text-center py-2">
                            {t.selectItemHint}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {panel === 'crafting' && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex flex-wrap items-center gap-1">
                  {(['all', 'tools', 'weapons', 'armor', 'survival', 'stations', 'ammo'] as const).map((c) => (
                    <button
                      key={c}
                      onClick={() => setCraftCat(c)}
                      className={`px-2.5 py-1 min-h-[34px] text-[11px] font-bold capitalize cursor-pointer whitespace-nowrap ${
                        craftCat === c ? 'wr-tab-active' : 'wr-tab'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2 text-[10px] font-semibold">
                  <StationBadge label={t.workbench} ready={snap.nearStations.workbench} readyText={t.ready} farText={t.far} />
                  <StationBadge label={t.furnace} ready={snap.nearStations.furnace} readyText={t.ready} farText={t.far} />
                  <StationBadge label={t.campfire} ready={snap.nearStations.campfire} readyText={t.ready} farText={t.far} />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {CRAFTING_RECIPES.filter((r) => craftCat === 'all' || r.category === craftCat).map((recipe) => {
                  const outDef = ITEMS[recipe.outputId];
                  const stationOk = !recipe.station || snap.nearStations[recipe.station];
                  const canAfford =
                    stationOk && recipe.ingredients.every((ing) => countItem(ing.itemId) >= ing.count);
                  const isForging = craftingId === recipe.id;

                  return (
                    <div
                      key={recipe.id}
                      className={`wr-panel-iron p-3 flex flex-col justify-between transition-opacity ${
                        canAfford ? 'opacity-100 border-[#c69138]/75' : 'opacity-72'
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-3">
                          <div className="wr-slot w-13 h-13 flex items-center justify-center shrink-0">
                            <img
                              src={getIcon(outDef.spriteKey)}
                              alt={outDef.name}
                              className="w-10 h-10 pixelated drop-shadow-[0_2px_3px_rgba(0,0,0,0.75)]"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <h3 className="text-xs font-bold text-[#f6e3b8] truncate">
                                {outDef.name}
                              </h3>
                              {recipe.outputCount > 1 && (
                                <span className="text-[11px] font-mono-num font-extrabold text-[#f0ca78] shrink-0">
                                  ×{recipe.outputCount}
                                </span>
                              )}
                            </div>
                            <p className={`text-[10px] ${stationOk ? 'text-[#a89a81]' : 'text-[#f87171]'}`}>
                              {recipe.station ? `${t.needs}: ${recipe.station}` : t.handCrafted}
                            </p>
                          </div>
                        </div>

                        <div className="mt-2.5 space-y-1.5 border-t border-[#3b2e21] pt-2">
                          {recipe.ingredients.map((ing) => {
                            const ingDef = ITEMS[ing.itemId];
                            const have = countItem(ing.itemId);
                            const ok = have >= ing.count;
                            return (
                              <div key={ing.itemId} className="flex items-center justify-between gap-2 text-[11px]">
                                <div className="flex items-center gap-2 min-w-0">
                                  {ingDef && (
                                    <div className="wr-slot w-7 h-7 flex items-center justify-center shrink-0">
                                      <img
                                        src={getIcon(ingDef.spriteKey)}
                                        alt={ingDef.name}
                                        className="w-5 h-5 pixelated"
                                      />
                                    </div>
                                  )}
                                  <span className="text-[#e2d4ba] truncate">{ingDef?.name}</span>
                                </div>
                                <span className={`font-mono-num font-bold shrink-0 ${ok ? 'text-[#6ee7b7]' : 'text-[#f87171]'}`}>
                                  {have}/{ing.count}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div className="mt-3">
                        {isForging ? (
                          <div className="wr-bar-frame h-8 relative flex items-center justify-center">
                            <div
                              className="absolute inset-y-0 left-0 bg-gradient-to-r from-[#b8812a] to-[#f2cc7c]"
                              style={{ animation: 'wrForgeFill 300ms linear forwards', width: '100%' }}
                            />
                            <span className="relative z-10 text-[11px] font-bold text-[#19120a]">
                              {t.craftingAnim}
                            </span>
                          </div>
                        ) : (
                          <button
                            onClick={() => triggerCraft(recipe)}
                            disabled={!canAfford || !!craftingId}
                            className="w-full wr-btn-brass min-h-[36px] py-1.5 text-xs cursor-pointer"
                          >
                            {t.craft}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {panel === 'building' && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex flex-wrap items-center gap-1">
                  {(['all', 'structure', 'access', 'station', 'defense'] as const).map((g) => (
                    <button
                      key={g}
                      onClick={() => setBuildGroup(g)}
                      className={`px-2.5 py-1 min-h-[34px] text-[11px] font-bold capitalize cursor-pointer whitespace-nowrap ${
                        buildGroup === g ? 'wr-tab-active' : 'wr-tab'
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => {
                    onSetUpgradeMode(!snap.upgradeMode);
                    onClose();
                  }}
                  className={`flex items-center gap-1.5 px-3.5 py-1.5 min-h-[36px] text-xs font-bold cursor-pointer whitespace-nowrap ${
                    snap.upgradeMode ? 'wr-btn-brass' : 'wr-btn-iron text-[#f0ca78]'
                  }`}
                >
                  <Hammer className="w-3.5 h-3.5" />
                  {t.upgradeMode}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                {BUILD_OPTIONS.filter((o) => buildGroup === 'all' || o.group === buildGroup).map((opt) => {
                  const def = ITEMS[opt.itemId];
                  if (!def || def.placeTile === undefined) return null;
                  const costs = BUILD_COSTS[def.placeTile] || [];
                  const affordable = costs.every((c) => countItem(c.itemId) >= c.count);
                  const active = snap.activeBuildTile === def.placeTile;

                  return (
                    <button
                      key={opt.id}
                      onClick={() => {
                        onSelectBuildTile(def.placeTile!);
                        onClose();
                      }}
                      className={`wr-panel-iron p-2.5 flex flex-col items-start text-left transition-all cursor-pointer ${
                        active ? 'border-[#e6b85c]' : ''
                      } ${affordable ? 'opacity-100' : 'opacity-65'}`}
                    >
                      <div className="flex items-center gap-2.5 w-full">
                        <div className="wr-slot w-12 h-12 flex items-center justify-center shrink-0">
                          <img src={getIcon(def.spriteKey)} alt={opt.name} className="w-10 h-10 pixelated" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#f4e8cd] truncate">{opt.name}</p>
                          <p className="text-[10px] font-mono-num font-semibold text-[#f0ca78]">Tier {opt.tier}</p>
                        </div>
                      </div>
                      <div className="mt-2.5 pt-1.5 border-t border-[#3b2e21] w-full flex flex-wrap gap-x-2.5 gap-y-1 text-[10px] font-mono-num">
                        {costs.map((c) => {
                          const cDef = ITEMS[c.itemId];
                          const have = countItem(c.itemId);
                          const ok = have >= c.count;
                          return (
                            <span
                              key={c.itemId}
                              className={`inline-flex items-center gap-1 ${ok ? 'text-[#c7f5d9]' : 'text-[#f87171]'}`}
                              title={cDef?.name}
                            >
                              {cDef && (
                                <img src={getIcon(cDef.spriteKey)} alt="" className="w-4 h-4 pixelated shrink-0" />
                              )}
                              <span className="font-bold">{have}/{c.count}</span>
                            </span>
                          );
                        })}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {panel === 'map' && (
            <div className="flex flex-col gap-2.5">
              <div className="wr-panel-inset p-1">
                <canvas
                  ref={mapRef}
                  width={660}
                  height={288}
                  className="w-full h-auto block pixelated"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#d6c8ad]">
                <span>● Gold: You · ● Green: Survivors · ■ Gold: Gear Pack · ■ Yellow: Sulfur · □ Green: Your Claim · □ Orange: Rival</span>
                <span className="font-mono-num font-bold text-[#f0ca78]">
                  {snap.playerTile.tx}, {snap.playerTile.ty}
                </span>
              </div>
            </div>
          )}

          {panel === 'territory' && (
            <div className="space-y-3">
              {snap.territory.activeClaim ? (
                <div className="wr-panel-iron p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#4ade80]">Protected Territory</p>
                      <h3 className="font-display text-lg font-extrabold text-[#f6e3b8]">
                        {snap.territory.activeClaim.name}
                      </h3>
                    </div>
                    <span className="text-xs font-mono-num text-[#d6c8ad]">
                      Lv.{snap.territory.activeClaim.level} · {snap.territory.activeClaim.radiusTiles}t
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#3b2e21] text-xs">
                    <div>
                      <p className="text-[#a89a81]">Owner</p>
                      <p className="text-[#f4e8cd] font-bold">{snap.territory.activeClaim.owner}</p>
                    </div>
                    <div>
                      <p className="text-[#a89a81]">Structures</p>
                      <p className="font-mono-num text-[#f4e8cd] font-bold">{snap.territory.structuresInside}</p>
                    </div>
                    <div>
                      <p className="text-[#a89a81]">Status</p>
                      <p className="text-[#6ee7b7] font-bold">Protected</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={claimNameInput}
                      onChange={(e) => setClaimNameInput(e.target.value)}
                      className="flex-1 min-w-[160px] wr-panel-inset px-2.5 py-1.5 text-xs text-[#f4e8cd] focus:outline-none focus:border-[#c69138]"
                    />
                    <button
                      onClick={() => onRenameClaim(snap.territory.activeClaim!.id, claimNameInput)}
                      className="wr-btn-iron px-3.5 py-1.5 text-xs font-bold cursor-pointer"
                    >
                      Rename
                    </button>
                    <button
                      onClick={() => onExpandClaim(snap.territory.activeClaim!.id)}
                      className="wr-btn-brass px-3.5 py-1.5 text-xs cursor-pointer"
                    >
                      {snap.settings.language === 'ar' ? 'توسيع (20 خشب)' : 'Expand (20 Wood)'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="wr-panel-inset p-5 text-center">
                  <p className="text-sm font-bold text-[#f4e8cd]">Unclaimed Wilderness</p>
                  <p className="mt-1 text-xs text-[#a89a81]">
                    Place a Claim Beacon from Building to protect your base perimeter.
                  </p>
                </div>
              )}

              <div>
                <p className="text-xs font-bold text-[#d9c7a7] mb-1.5">
                  Outposts ({snap.territory.allClaims.length})
                </p>
                <div className="space-y-1.5">
                  {snap.territory.allClaims.map((c) => (
                    <div
                      key={c.id}
                      className="wr-panel-inset px-3 py-2 flex items-center justify-between text-xs"
                    >
                      <span className="font-bold text-[#f4e8cd]">{c.name}</span>
                      <span className="font-mono-num text-[#a89a81]">
                        ({c.tx}, {c.ty}) · Lv.{c.level} · {c.radiusTiles}t
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {panel === 'settings' && (
            <div className="space-y-3">
              {/* Settings Category Tabs */}
              <div className="flex flex-wrap items-center gap-1 border-b-2 border-[#4e3826] pb-2">
                {(
                  [
                    ['controls', t.tabControls],
                    ['graphics', t.tabGraphics],
                    ['audio', t.tabAudio],
                    ['interface', t.tabInterface],
                    ['world', t.tabWorld],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => setSettingsTab(id)}
                    className={`px-3 py-2 text-xs font-bold cursor-pointer whitespace-nowrap min-h-[38px] ${
                      settingsTab === id ? 'wr-tab-active' : 'wr-tab'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {settingsTab === 'controls' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="wr-panel-iron p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#f4e8cd]">{t.touchControls}</span>
                      <button
                        onClick={() =>
                          onUpdateSettings({
                            showTouchControls: !snap.settings.showTouchControls,
                            autoTouchDetect: false,
                          })
                        }
                        className={`px-3 py-1 text-xs font-bold cursor-pointer ${
                          snap.settings.showTouchControls ? 'wr-btn-brass' : 'wr-btn-iron'
                        }`}
                      >
                        {snap.settings.showTouchControls ? t.on : t.off}
                      </button>
                    </div>

                    <div>
                      <p className="text-xs font-bold text-[#d9c7a7] mb-1.5">{t.movementMode}</p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={() => onUpdateSettings({ movementControlMode: 'buttons' })}
                          className={`p-2.5 text-left cursor-pointer ${
                            snap.settings.movementControlMode === 'buttons' ? 'wr-tab-active' : 'wr-tab'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold">{t.dirButtons}</span>
                            {snap.settings.movementControlMode === 'buttons' && <Check className="w-3.5 h-3.5 text-[#f0ca78]" />}
                          </div>
                          <p className="mt-1 text-[10px] opacity-80">{t.dirButtonsDesc}</p>
                        </button>
                        <button
                          onClick={() => onUpdateSettings({ movementControlMode: 'joystick' })}
                          className={`p-2.5 text-left cursor-pointer ${
                            snap.settings.movementControlMode === 'joystick' ? 'wr-tab-active' : 'wr-tab'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold">{t.joystick}</span>
                            {snap.settings.movementControlMode === 'joystick' && <Check className="w-3.5 h-3.5 text-[#f0ca78]" />}
                          </div>
                          <p className="mt-1 text-[10px] opacity-80">{t.joystickDesc}</p>
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#3b2e21]">
                      <button
                        onClick={() => onUpdateSettings({ forceLandscape: !snap.settings.forceLandscape })}
                        className={`px-3 py-1.5 text-[11px] font-bold cursor-pointer ${
                          isRotated || snap.settings.forceLandscape ? 'wr-btn-brass' : 'wr-btn-iron'
                        }`}
                      >
                        {t.rotate}: {snap.settings.forceLandscape ? t.on : t.off}
                      </button>
                      <button
                        onClick={onFullscreenLandscape}
                        className="wr-btn-iron px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                      >
                        {t.fullscreen}
                      </button>
                    </div>
                  </div>

                  {/* Size, Opacity & Position Editor */}
                  <div className="wr-panel-iron p-3.5 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#f4e8cd]">
                      <Sliders className="w-4 h-4 text-[#f0ca78]" />
                      {t.buttonSize} / {t.buttonOpacity}
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-mono-num text-[#d9c7a7]">
                        <span>{t.buttonSize}</span>
                        <span>{Math.round(snap.settings.controlScale * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.7}
                        max={1.4}
                        step={0.05}
                        value={snap.settings.controlScale}
                        onChange={(e) => onUpdateSettings({ controlScale: parseFloat(e.target.value) })}
                        className="w-full wr-slider"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-mono-num text-[#d9c7a7]">
                        <span>{t.buttonOpacity}</span>
                        <span>{Math.round(snap.settings.controlOpacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.35}
                        max={1.0}
                        step={0.05}
                        value={snap.settings.controlOpacity}
                        onChange={(e) => onUpdateSettings({ controlOpacity: parseFloat(e.target.value) })}
                        className="w-full wr-slider"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#3b2e21]">
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateSettings({ showTouchControls: true, autoTouchDetect: false });
                          onClose();
                          onStartEditLayout();
                        }}
                        className="flex-1 wr-btn-brass flex items-center justify-center gap-1.5 px-3 py-2 text-xs cursor-pointer whitespace-nowrap"
                      >
                        <Move className="w-3.5 h-3.5" />
                        {t.editPositions}
                      </button>
                      <button
                        type="button"
                        onClick={onResetLayout}
                        className="wr-btn-iron flex items-center gap-1 px-3 py-2 text-xs font-bold cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {t.resetLayout}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {settingsTab === 'graphics' && (
                <div className="wr-panel-iron p-3.5 space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    {(['low', 'medium', 'high'] as GraphicsQuality[]).map((q) => {
                      const p = GRAPHICS_PRESETS[q];
                      const active = snap.settings.graphics === q;
                      return (
                        <button
                          key={q}
                          onClick={() => onUpdateSettings({ graphics: q })}
                          className={`p-3 text-left cursor-pointer ${active ? 'wr-tab-active' : 'wr-tab'}`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold">{p.label}</span>
                            {active && <Check className="w-3.5 h-3.5 text-[#f0ca78]" />}
                          </div>
                          <p className="mt-1 text-[10px] opacity-80">
                            {q === 'low' ? 'Fastest · core look' : q === 'medium' ? 'Balanced lighting' : 'Full atmosphere'}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-[#3b2e21]">
                    <span className="text-xs font-bold text-[#f4e8cd]">{t.screenShake}</span>
                    <button
                      onClick={() => onUpdateSettings({ screenShake: !snap.settings.screenShake })}
                      className={`px-3.5 py-1 text-xs font-bold cursor-pointer ${
                        snap.settings.screenShake ? 'wr-btn-brass' : 'wr-btn-iron'
                      }`}
                    >
                      {snap.settings.screenShake ? t.on : t.off}
                    </button>
                  </div>
                </div>
              )}

              {settingsTab === 'audio' && (
                <div className="wr-panel-iron p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#f4e8cd]">{t.masterVolume}</span>
                    <button
                      onClick={() => onUpdateSettings({ muted: !snap.settings.muted })}
                      className="wr-btn-iron flex items-center gap-1.5 px-3 py-1 text-xs font-bold cursor-pointer"
                    >
                      {snap.settings.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                      {snap.settings.muted ? t.muted : t.active}
                    </button>
                  </div>
                  <SliderRow
                    label={t.masterVolume}
                    value={snap.settings.volume}
                    onChange={(v) => onUpdateSettings({ volume: v, muted: false })}
                  />
                  <SliderRow
                    label={t.sfxVolume}
                    value={snap.settings.sfxVolume}
                    onChange={(v) => onUpdateSettings({ sfxVolume: v, muted: false })}
                  />
                  <SliderRow
                    label={t.musicVolume}
                    value={snap.settings.musicVolume}
                    onChange={(v) => onUpdateSettings({ musicVolume: v, muted: false })}
                  />
                </div>
              )}

              {settingsTab === 'interface' && (
                <div className="wr-panel-iron p-3.5 space-y-3">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs font-mono-num text-[#d9c7a7]">
                      <span>{t.uiScale}</span>
                      <span>{Math.round(snap.settings.uiScale * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.85}
                      max={1.15}
                      step={0.05}
                      value={snap.settings.uiScale}
                      onChange={(e) => onUpdateSettings({ uiScale: parseFloat(e.target.value) })}
                      className="w-full wr-slider"
                    />
                  </div>

                  <div className="pt-2 border-t border-[#3b2e21]">
                    <p className="text-xs font-bold text-[#d9c7a7] mb-2">{t.language}</p>
                    <div className="grid grid-cols-2 gap-2 max-w-xs">
                      <button
                        onClick={() => onUpdateSettings({ language: 'en' })}
                        className={`py-2 text-xs font-bold cursor-pointer ${
                          snap.settings.language === 'en' ? 'wr-tab-active' : 'wr-tab'
                        }`}
                      >
                        English
                      </button>
                      <button
                        onClick={() => onUpdateSettings({ language: 'ar' })}
                        className={`py-2 text-xs font-bold cursor-pointer ${
                          snap.settings.language === 'ar' ? 'wr-tab-active' : 'wr-tab'
                        }`}
                      >
                        العربية
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {settingsTab === 'world' && (
                <div className="wr-panel-iron p-3.5 space-y-3">
                  <div className="grid grid-cols-4 gap-2 text-center wr-panel-inset p-2.5 text-xs">
                    <div>
                      <p className="text-[#a89a81]">{t.level}</p>
                      <p className="font-mono-num font-bold text-[#f0ca78]">{snap.level}</p>
                    </div>
                    <div>
                      <p className="text-[#a89a81]">Kills</p>
                      <p className="font-mono-num font-bold text-[#f4e8cd]">{snap.kills}</p>
                    </div>
                    <div>
                      <p className="text-[#a89a81]">Mined</p>
                      <p className="font-mono-num font-bold text-[#f4e8cd]">{snap.blocksMined}</p>
                    </div>
                    <div>
                      <p className="text-[#a89a81]">Built</p>
                      <p className="font-mono-num font-bold text-[#f4e8cd]">{snap.blocksPlaced}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={onSaveGame}
                      className="wr-btn-brass flex items-center gap-1.5 px-4 py-2 text-xs cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {t.saveWorld}
                    </button>
                    <button
                      onClick={onNewWorld}
                      className="wr-btn-danger flex items-center gap-1.5 px-4 py-2 text-xs font-bold cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {t.generateNew}
                    </button>
                    <button
                      onClick={onSuicide}
                      className="wr-btn-danger flex items-center gap-1.5 px-4 py-2 text-xs font-bold cursor-pointer"
                    >
                      <Skull className="w-3.5 h-3.5" />
                      {t.suicide}
                    </button>
                    <button
                      onClick={() => {
                        onClose();
                        onReturnToTitle();
                      }}
                      className="wr-btn-iron flex items-center gap-1.5 px-4 py-2 text-xs font-bold cursor-pointer text-[#f0ca78]"
                    >
                      <Compass className="w-3.5 h-3.5" />
                      {t.returnToMenu}
                    </button>
                  </div>
                </div>
              )}

            </div>
          )}

          {panel === 'furnace' && (() => {
            const f = snap.activeFurnace;
            if (!f) {
              return (
                <div className="wr-panel-inset p-6 text-center text-xs text-[#b8a88d]">
                  No active furnace selected.
                </div>
              );
            }
            const inputDef = f.input ? ITEMS[f.input.itemId] : undefined;
            const fuelDef = f.fuel ? ITEMS[f.fuel.itemId] : undefined;
            const outDef = f.output ? ITEMS[f.output.itemId] : undefined;
            const activeRecipe = f.input
              ? SMELTING_RECIPES.find((r) => r.inputId === f.input!.itemId)
              : undefined;
            const burnPct =
              f.burnMax > 0 ? Math.max(0, Math.min(100, (f.burnRemaining / f.burnMax) * 100)) : 0;
            const progPct = Math.max(0, Math.min(100, f.progress * 100));

            return (
              <div className="flex flex-col gap-3">
                {renderCustomSplitCard()}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                {/* Furnace Chamber */}
                <div className="md:col-span-5 wr-panel-iron p-3.5 flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Flame className={`w-4 h-4 ${f.active && f.input ? 'text-[#ff9c38] animate-pulse' : 'text-[#7c6e58]'}`} />
                      <span className="text-xs font-bold text-[#f6e3b8]">
                        {f.active && f.input
                          ? (snap.settings.language === 'ar' ? 'يعمل (بدون خشب)' : 'Smelting (Auto)')
                          : (snap.settings.language === 'ar' ? 'متوقف' : 'Idle')}
                      </span>
                    </div>
                    {activeRecipe && (
                      <span className="text-[10px] font-mono-num text-[#d9c7a7]">
                        → {ITEMS[activeRecipe.outputId]?.name} ×{activeRecipe.outputCount}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 py-2">
                    {/* Input + Fuel-Free Status Column */}
                    <div className="flex flex-col gap-2.5 flex-1">
                      <button
                        type="button"
                        onClick={() => f.input && onFurnaceTake('input')}
                        className="wr-panel-inset hover:border-[#c69138] p-2 flex items-center gap-2 text-left cursor-pointer"
                      >
                        <div className="wr-slot w-11 h-11 shrink-0 flex items-center justify-center">
                          {inputDef && (
                            <img src={getIcon(inputDef.spriteKey)} alt={inputDef.name} className="w-8 h-8 pixelated" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[9px] uppercase tracking-wider text-[#a89a81]">{t.inputSlot}</p>
                          <p className="text-[11px] font-bold text-[#f4e8cd] truncate">
                            {inputDef ? `${inputDef.name} ×${f.input!.count}` : t.empty}
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => f.fuel && onFurnaceTake('fuel')}
                        className={`wr-panel-inset p-2 flex items-center gap-2 text-left ${f.fuel ? 'hover:border-[#d9843b] cursor-pointer' : 'cursor-default opacity-85'}`}
                      >
                        <div className="wr-slot w-11 h-11 shrink-0 flex items-center justify-center border-[#d9843b]/50">
                          {fuelDef ? (
                            <img src={getIcon(fuelDef.spriteKey)} alt={fuelDef.name} className="w-8 h-8 pixelated" />
                          ) : (
                            <Flame className="w-5 h-5 text-[#ff9c38]" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[9px] uppercase tracking-wider text-[#a89a81]">
                            {fuelDef ? t.fuelSlot : (snap.settings.language === 'ar' ? 'التسخين' : 'Heat Source')}
                          </p>
                          <p className="text-[11px] font-bold text-[#f4e8cd] truncate">
                            {fuelDef
                              ? `${fuelDef.name} ×${f.fuel!.count}`
                              : (snap.settings.language === 'ar' ? 'بدون خشب / وقود' : 'No Fuel Needed')}
                          </p>
                          <div className="mt-1 h-1.5 w-full wr-bar-frame">
                            <div
                              className="h-full bg-gradient-to-r from-[#b84618] via-[#f08b2e] to-[#ffd266] transition-all duration-200"
                              style={{ width: `${fuelDef ? burnPct : (f.active && f.input ? 100 : 25)}%` }}
                            />
                          </div>
                        </div>
                      </button>
                    </div>

                    {/* Progress Gauge */}
                    <div className="flex flex-col items-center justify-center gap-1 px-1">
                      <span className="text-[10px] font-mono-num font-bold text-[#f0ca78]">
                        {Math.round(progPct)}%
                      </span>
                      <div className="w-12 h-2.5 wr-bar-frame">
                        <div
                          className="h-full bg-gradient-to-r from-[#a66d1b] to-[#f4c762] transition-all duration-200"
                          style={{ width: `${progPct}%` }}
                        />
                      </div>
                    </div>

                    {/* Smelted Output */}
                    <button
                      type="button"
                      onClick={() => f.output && onFurnaceTake('output')}
                      className="wr-panel-inset hover:border-[#6ee7b7] p-2 flex flex-col items-center justify-center gap-1 w-24 shrink-0 cursor-pointer"
                    >
                      <div className="wr-slot w-12 h-12 flex items-center justify-center border-[#c69138]/70">
                        {outDef && (
                          <img src={getIcon(outDef.spriteKey)} alt={outDef.name} className="w-9 h-9 pixelated" />
                        )}
                      </div>
                      <p className="text-[9px] uppercase tracking-wider text-[#a89a81] text-center">{t.outputSlot}</p>
                      <p className="text-[10px] font-mono-num font-bold text-[#f4e8cd] truncate max-w-full">
                        {outDef ? `×${f.output!.count}` : '—'}
                      </p>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={onFurnaceToggle}
                    className={`w-full py-2 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                      f.active ? 'wr-btn-danger' : 'wr-btn-brass'
                    }`}
                  >
                    <Flame className="w-3.5 h-3.5" />
                    {f.active ? t.extinguish : t.ignite}
                  </button>
                </div>

                {/* Backpack Quick-Load */}
                <div className="md:col-span-7 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[#d9c7a7]">{t.quickLoad}</span>
                    <span className="text-[10px] text-[#6ee7b7]">
                      {snap.settings.language === 'ar' ? 'يعمل تلقائياً بدون خشب' : 'Auto-heats without wood'}
                    </span>
                  </div>
                  <div className="wr-panel-inset p-2 grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                    {snap.inventory.map((slot, idx) => {
                      const def = slot ? ITEMS[slot.itemId] : undefined;
                      const isSmeltable = !!(slot && SMELTING_RECIPES.some((r) => r.inputId === slot.itemId));
                      return (
                        <button
                          key={idx}
                          type="button"
                          disabled={!isSmeltable}
                          onClick={() => {
                            if (!isSmeltable || !slot) return;
                            if (slot.count > 1) {
                              openCustomSplit('furnace_inv', idx, slot.itemId, slot.count);
                            } else {
                              onFurnaceLoad(idx, 'input', 1);
                            }
                          }}
                          className={`relative h-12 flex items-center justify-center ${
                            isSmeltable
                              ? customSplit?.source === 'furnace_inv' && customSplit.idx === idx
                                ? 'wr-slot wr-slot-active cursor-pointer'
                                : 'wr-slot cursor-pointer border-[#f0ca78]/80'
                              : 'wr-slot opacity-35 cursor-default'
                          }`}
                          title={def ? `${def.name}${isSmeltable ? ' (Smelt)' : ''}` : undefined}
                        >
                          {def && (
                            <img src={getIcon(def.spriteKey)} alt={def.name} className="w-8 h-8 pixelated pointer-events-none" />
                          )}
                          {slot && slot.count > 1 && (
                            <span className="absolute bottom-0.5 right-1 text-[9px] font-mono-num font-bold text-[#fff4d6]">
                              {slot.count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-[#a89a81]">
                    {snap.settings.language === 'ar'
                      ? 'ينصهر بدون وقود: الحديد → سبائك · النحاس → رصاص · الكبريت → بارود · السكراب → سبائك · الحجر → طوب · اللحم → مطبوخ'
                      : 'Smeltable: Iron Ore / Scrap → Ingot · Copper → Bullets · Sulfur → Gunpowder · Stone → Brick · Meat → Cooked · Wheat → Bread'}
                  </p>
                </div>
                </div>
              </div>
            );
          })()}

          {panel === 'chest' && (() => {
            const chest = snap.activeChest;
            if (!chest) {
              return (
                <div className="wr-panel-inset p-6 flex flex-col items-center gap-3 text-center">
                  <Package className="w-7 h-7 text-[#8f806a]" />
                  <p className="text-xs text-[#d6c8ad]">
                    {snap.settings.language === 'ar' ? 'تم جمع كل الأغراض من الحقيبة.' : 'All items collected.'}
                  </p>
                  <button onClick={onClose} className="wr-btn-brass px-4 py-1.5 text-xs cursor-pointer">
                    OK
                  </button>
                </div>
              );
            }
            const usedCount = chest.slots.filter(Boolean).length;
            return (
              <div className="flex flex-col gap-3">
                {renderCustomSplitCard()}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                {/* Container Contents */}
                <div className="md:col-span-6 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#f6e3b8]">
                      <Package className="w-4 h-4 text-[#f0ca78]" />
                      <span>{chest.title}</span>
                      <span className="font-mono-num text-[10px] text-[#a89a81]">
                        ({usedCount}/{chest.slots.length})
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={usedCount === 0}
                      onClick={onChestTakeAll}
                      className="wr-btn-brass flex items-center gap-1 px-3 py-1 text-[11px] cursor-pointer disabled:opacity-45"
                    >
                      <ArrowDownToLine className="w-3.5 h-3.5" />
                      {t.takeAll}
                    </button>
                  </div>
                  <div className="wr-panel-inset p-2 grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                    {chest.slots.map((slot, idx) => {
                      const def = slot ? ITEMS[slot.itemId] : undefined;
                      return (
                        <button
                          key={idx}
                          type="button"
                          disabled={!slot}
                          onClick={() => {
                            if (!slot) return;
                            if (!chest.isDeathBag && slot.count > 1) {
                              openCustomSplit('chest', idx, slot.itemId, slot.count);
                            } else {
                              onChestTake(idx, slot.count);
                            }
                          }}
                          className={`relative h-12 flex items-center justify-center ${
                            slot
                              ? customSplit?.source === 'chest' && customSplit.idx === idx
                                ? 'wr-slot wr-slot-active cursor-pointer'
                                : 'wr-slot cursor-pointer hover:border-[#6ee7b7]'
                              : 'wr-slot opacity-55 cursor-default'
                          }`}
                          title={def ? `${def.name} (tap to take)` : t.empty}
                        >
                          {def && (
                            <img src={getIcon(def.spriteKey)} alt={def.name} className="w-8 h-8 pixelated pointer-events-none" />
                          )}
                          {slot && slot.count > 1 && (
                            <span className="absolute bottom-0.5 right-1 text-[9px] font-mono-num font-bold text-[#fff4d6]">
                              {slot.count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Player Backpack */}
                <div className="md:col-span-6 flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#d9c7a7]">{t.backpack}</span>
                    <span className="text-[10px] text-[#a89a81]">
                      {chest.isDeathBag
                        ? (snap.settings.language === 'ar' ? 'اضغط لاسترجاع أغراضك' : 'Tap container items to recover')
                        : (snap.settings.language === 'ar' ? 'اضغط للإيداع في الصندوق' : 'Tap item to deposit')}
                    </span>
                  </div>
                  <div className="wr-panel-inset p-2 grid grid-cols-4 sm:grid-cols-8 md:grid-cols-4 gap-1.5">
                    {snap.inventory.map((slot, idx) => {
                      const def = slot ? ITEMS[slot.itemId] : undefined;
                      return (
                        <button
                          key={idx}
                          type="button"
                          disabled={!slot || chest.isDeathBag}
                          onClick={() => {
                            if (!slot || chest.isDeathBag) return;
                            if (slot.count > 1) {
                              openCustomSplit('chest_inv', idx, slot.itemId, slot.count);
                            } else {
                              onChestPut(idx, 1);
                            }
                          }}
                          className={`relative h-12 flex items-center justify-center ${
                            slot && !chest.isDeathBag
                              ? customSplit?.source === 'chest_inv' && customSplit.idx === idx
                                ? 'wr-slot wr-slot-active cursor-pointer'
                                : 'wr-slot cursor-pointer hover:border-[#f0ca78]'
                              : 'wr-slot opacity-55 cursor-default'
                          }`}
                          title={def?.name}
                        >
                          {def && (
                            <img src={getIcon(def.spriteKey)} alt={def.name} className="w-8 h-8 pixelated pointer-events-none" />
                          )}
                          {slot && slot.count > 1 && (
                            <span className="absolute bottom-0.5 right-1 text-[9px] font-mono-num font-bold text-[#fff4d6]">
                              {slot.count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
                </div>
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
};

const StatRow: React.FC<{ label: string; value: string | number }> = ({ label, value }) => (
  <div className="flex justify-between">
    <span className="text-[#a89a81]">{label}</span>
    <span className="font-bold">{value}</span>
  </div>
);

const StationBadge: React.FC<{
  label: string;
  ready: boolean;
  readyText: string;
  farText: string;
}> = ({ label, ready, readyText, farText }) => (
  <span className={`px-1.5 py-0.5 border rounded-[2px] ${ready ? 'border-[#4d9f73] text-[#8ef0b7] bg-[#13241b]' : 'border-[#493b2d] text-[#8f806a] bg-[#17120e]'}`}>
    {label}: {ready ? readyText : farText}
  </span>
);

const SliderRow: React.FC<{
  label: string;
  value: number;
  onChange: (v: number) => void;
}> = ({ label, value, onChange }) => (
  <div className="space-y-1">
    <div className="flex justify-between text-[11px] font-mono-num text-[#d9c7a7]">
      <span>{label}</span>
      <span>{Math.round(value * 100)}%</span>
    </div>
    <input
      type="range"
      min={0}
      max={1}
      step={0.05}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="w-full wr-slider"
    />
  </div>
);

export { TILE_META };
