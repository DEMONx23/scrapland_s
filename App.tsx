/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Brain, RotateCcw, Skull } from 'lucide-react';
import { HUD } from './components/HUD';
import { Panels } from './components/Panels';
import { TitleScreen } from './components/TitleScreen';
import { WildAIPanel } from './components/WildAIPanel';
import { WildreachEngine } from './game/engine';
import { getText } from './game/i18n';
import { ControlOffsets, CraftingRecipe, EngineSnapshot, PanelId } from './game/types';
import { WildAIController, WildAIDiagnosticsSnapshot } from './wildai';

async function requestFullscreenAndLockLandscape(): Promise<boolean> {
  try {
    const docEl = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    if (!document.fullscreenElement) {
      if (typeof docEl.requestFullscreen === 'function') {
        await docEl.requestFullscreen();
      } else if (typeof docEl.webkitRequestFullscreen === 'function') {
        await docEl.webkitRequestFullscreen();
      }
    }
  } catch {
    // Fullscreen blocked (common inside embedded previews/iframes)
  }

  try {
    const orientation = window.screen?.orientation as
      | (ScreenOrientation & { lock?: (o: string) => Promise<void> })
      | undefined;
    if (orientation && typeof orientation.lock === 'function') {
      await orientation.lock('landscape');
      return true;
    }
  } catch {
    // OS/app blocked native screen rotation
  }
  return false;
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<WildreachEngine | null>(null);
  const wildAiRef = useRef<WildAIController | null>(null);
  const [snap, setSnap] = useState<EngineSnapshot | null>(null);
  const [activePanel, setActivePanel] = useState<PanelId>('none');
  const [wildAiOpen, setWildAiOpen] = useState(false);
  const [wildAiDiag, setWildAiDiag] = useState<WildAIDiagnosticsSnapshot | null>(null);
  const [isEditingLayout, setIsEditingLayout] = useState(false);
  const [isPortrait, setIsPortrait] = useState<boolean>(
    () => window.innerHeight > window.innerWidth
  );
  const activePanelRef = useRef<PanelId>('none');
  activePanelRef.current = activePanel;
  const canvasPointerIdRef = useRef<number | null>(null);

  const isRotated = !!snap?.settings.forceLandscape && isPortrait;
  const isRotatedRef = useRef(false);
  isRotatedRef.current = isRotated;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new WildreachEngine(canvas, (nextSnap) => {
      setSnap(nextSnap);
    });
    engineRef.current = engine;
    engine.setPanelRequestHandler((p) => {
      setIsEditingLayout(false);
      setActivePanel(p);
    });
    engine.start();

    const wildAi = new WildAIController(engine.getWildAIAdapter());
    wildAiRef.current = wildAi;
    const unsubWildAi = wildAi.subscribe((next) => setWildAiDiag(next));
    (window as unknown as { __WILDAI__?: WildAIController }).__WILDAI__ = wildAi;

    const onResize = () => {
      setIsPortrait(window.innerHeight > window.innerWidth);
      requestAnimationFrame(() => engine.resize());
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const code = e.code;

      if (code === 'F9') {
        e.preventDefault();
        setWildAiOpen((v) => !v);
        return;
      }

      if (code === 'Escape') {
        if (activePanelRef.current !== 'none') {
          setActivePanel('none');
        } else {
          setIsEditingLayout(false);
          engine.setBuildTile(null);
          engine.setUpgradeMode(false);
        }
        return;
      }

      if (code === 'KeyI' || code === 'Tab') {
        e.preventDefault();
        setActivePanel((p) => (p === 'inventory' ? 'none' : 'inventory'));
        return;
      }
      if (code === 'KeyC') {
        setActivePanel((p) => (p === 'crafting' ? 'none' : 'crafting'));
        return;
      }
      if (code === 'KeyB') {
        setActivePanel((p) => (p === 'building' ? 'none' : 'building'));
        return;
      }
      if (code === 'KeyM') {
        setActivePanel((p) => (p === 'map' ? 'none' : 'map'));
        return;
      }
      if (code === 'KeyT') {
        setActivePanel((p) => (p === 'territory' ? 'none' : 'territory'));
        return;
      }

      if (activePanelRef.current !== 'none') return;

      if (code === 'KeyA' || code === 'ArrowLeft') engine.input.left = true;
      if (code === 'KeyD' || code === 'ArrowRight') engine.input.right = true;
      if (code === 'KeyW' || code === 'ArrowUp') {
        engine.input.up = true;
        engine.input.jump = true;
      }
      if (code === 'KeyS' || code === 'ArrowDown') engine.input.down = true;
      if (code === 'Space') {
        e.preventDefault();
        engine.input.jump = true;
      }
      if (code === 'ShiftLeft' || code === 'ShiftRight') engine.input.sprint = true;
      if (code === 'KeyE') engine.triggerInteract();
      if (code === 'KeyR') engine.reloadWeapon();
      if (code === 'KeyQ' || code === 'KeyV') engine.toggleScope();
      if (code === 'KeyF') engine.input.touchAttack = true;

      if (code.startsWith('Digit')) {
        const n = parseInt(code.replace('Digit', ''), 10);
        if (n >= 1 && n <= 8) engine.selectHotbar(n - 1);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const code = e.code;
      if (code === 'KeyA' || code === 'ArrowLeft') engine.input.left = false;
      if (code === 'KeyD' || code === 'ArrowRight') engine.input.right = false;
      if (code === 'KeyW' || code === 'ArrowUp') engine.input.up = false;
      if (code === 'KeyS' || code === 'ArrowDown') engine.input.down = false;
      if (code === 'KeyF') engine.input.touchAttack = false;
      if (code === 'ShiftLeft' || code === 'ShiftRight') engine.input.sprint = false;
    };

    const onWheel = (e: WheelEvent) => {
      if (activePanelRef.current !== 'none') return;
      const s = engine.getSnapshot();
      const delta = e.deltaY > 0 ? 1 : -1;
      const next = s.hotbarIndex < 0 ? (delta > 0 ? 0 : 7) : (s.hotbarIndex + delta + 8) % 8;
      engine.selectHotbar(next);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('wheel', onWheel, { passive: true });

    return () => {
      unsubWildAi();
      wildAi.dispose();
      wildAiRef.current = null;
      delete (window as unknown as { __WILDAI__?: WildAIController }).__WILDAI__;
      engine.setPanelRequestHandler(null);
      engine.stop();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('wheel', onWheel);
    };
  }, []);

  // Re-measure canvas whenever 90-deg rotation state toggles
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      engineRef.current?.resize();
    });
    return () => cancelAnimationFrame(raf);
  }, [isRotated]);

  // Pause periodic React snapshot polling while any menu or editor is open so taps never lag
  useEffect(() => {
    engineRef.current?.setMenuOpen(activePanel !== 'none' || isEditingLayout);
    if (activePanel !== 'furnace' && activePanel !== 'chest') {
      engineRef.current?.closeStationPanels();
    }
  }, [activePanel, isEditingLayout]);

  const getIcon = useCallback((key: string) => {
    return engineRef.current?.atlas.getIconUrl(key) || '';
  }, []);

  const handleTogglePanel = useCallback((p: PanelId) => {
    setIsEditingLayout(false);
    setActivePanel((cur) => (cur === p ? 'none' : p));
  }, []);

  const handleCraft = useCallback((r: CraftingRecipe) => {
    engineRef.current?.craftRecipe(r.id, r.ingredients, r.outputId, r.outputCount, r.station);
  }, []);

  const handleRenderMap = useCallback((c: HTMLCanvasElement) => {
    engineRef.current?.renderWorldMap(c);
  }, []);

  const handleRenderMinimap = useCallback((c: HTMLCanvasElement) => {
    engineRef.current?.renderMinimap(c);
  }, []);

  const handleRenderCharacterPreview = useCallback((c: HTMLCanvasElement) => {
    engineRef.current?.renderCharacterPreview(c);
  }, []);

  const handleUpdateOffsets = useCallback((partial: Partial<ControlOffsets>) => {
    engineRef.current?.updateSettings({
      controlOffsets: {
        ...(engineRef.current.settings.controlOffsets),
        ...partial,
      },
    });
  }, []);

  const handleResetLayout = useCallback(() => {
    engineRef.current?.resetControlLayout();
  }, []);

  const handleToggleRotate = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    const next = !eng.settings.forceLandscape;
    eng.updateSettings({ forceLandscape: next });
    if (next && window.innerHeight <= window.innerWidth) {
      eng.showToast('Rotate 90° enabled (activates automatically in portrait view)');
    }
    requestAnimationFrame(() => eng.resize());
  }, []);

  const handleFullscreenLandscape = useCallback(async () => {
    const eng = engineRef.current;
    const locked = await requestFullscreenAndLockLandscape();
    if (!locked && window.innerHeight > window.innerWidth && eng) {
      eng.updateSettings({ forceLandscape: true });
      eng.showToast('Landscape rotation mode active');
    }
    requestAnimationFrame(() => eng?.resize());
  }, []);

  const projectPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    if (isRotatedRef.current) {
      return { x: sy, y: rect.width - sx };
    }
    return { x: sx, y: sy };
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const engine = engineRef.current;
    if (!engine) return;
    if (canvasPointerIdRef.current !== null && canvasPointerIdRef.current !== e.pointerId && e.pointerType !== 'mouse') {
      return;
    }
    const pt = projectPointer(e);
    engine.input.mouseX = pt.x;
    engine.input.mouseY = pt.y;
    if (engine.input.mouseDown || e.pointerType === 'mouse') {
      engine.setScopedAimScreen(pt.x, pt.y);
    }
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const engine = engineRef.current;
    if (!engine || activePanel !== 'none' || isEditingLayout) return;
    engine.audio.unlock();
    const pt = projectPointer(e);
    engine.input.mouseX = pt.x;
    engine.input.mouseY = pt.y;
    if (e.button === 0) {
      canvasPointerIdRef.current = e.pointerId;
      engine.input.mouseDown = true;
      engine.setScopedAimScreen(pt.x, pt.y);
    } else if (e.button === 2) {
      engine.input.rightMouseDown = true;
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const engine = engineRef.current;
    if (!engine) return;
    if (canvasPointerIdRef.current !== null && e.pointerId !== canvasPointerIdRef.current && e.pointerType !== 'mouse') {
      return;
    }
    canvasPointerIdRef.current = null;
    engine.input.mouseDown = false;
    engine.input.rightMouseDown = false;
  };

  const handlePlayStart = async (
    continueSave: boolean,
    slotId?: string,
    worldName?: string,
    connectOptions?: { roomId?: string; isPrivate?: boolean; playerName?: string }
  ) => {
    const eng = engineRef.current;
    if (!eng) return;
    const locked = await requestFullscreenAndLockLandscape();
    if (!locked && window.innerHeight > window.innerWidth) {
      eng.updateSettings({ forceLandscape: true });
    }
    setActivePanel('none');
    await eng.enterWorld(continueSave, slotId, worldName, connectOptions);
    requestAnimationFrame(() => eng.resize());
  };

  const uiScale = snap?.settings.uiScale || 1;
  const lang = snap?.settings.language || 'en';
  const t = getText(lang);

  return (
    <div
      className="w-full h-full overflow-hidden bg-[#0d1218]"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
    >
      <div className={`wr-stage ${isRotated ? 'wr-stage-rotated' : ''}`}>
        <canvas
          ref={canvasRef}
          onPointerMove={handleCanvasPointerMove}
          onPointerDown={handleCanvasPointerDown}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerUp}
          onPointerLeave={handleCanvasPointerUp}
          onContextMenu={(e) => e.preventDefault()}
          className="wr-game-canvas block w-full h-full cursor-crosshair pixelated"
        />

        {/* Scaled UI Overlay Layer (never scales the game canvas itself) */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={
            uiScale !== 1
              ? {
                  transform: `scale(${uiScale})`,
                  transformOrigin: 'center center',
                  width: `${100 / uiScale}%`,
                  height: `${100 / uiScale}%`,
                  left: `${(100 - 100 / uiScale) / 2}%`,
                  top: `${(100 - 100 / uiScale) / 2}%`,
                }
              : undefined
          }
        >
          {snap?.mode === 'TITLE' && activePanel === 'none' && (
            <TitleScreen
              hasSave={snap.hasSave}
              savedWorlds={snap.savedWorlds}
              graphics={snap.settings.graphics}
              language={lang}
              isRotated={isRotated}
              onJoinPublicServer={(nickname) =>
                handlePlayStart(false, undefined, undefined, { roomId: 'public', playerName: nickname })
              }
              onJoinPrivateServer={(roomId, nickname) =>
                handlePlayStart(false, undefined, undefined, { roomId, isPrivate: true, playerName: nickname })
              }
              onToggleLanguage={() => {
                const nextLang = lang === 'ar' ? 'en' : 'ar';
                engineRef.current?.updateSettings({ language: nextLang });
              }}
              onStartNew={(name) => handlePlayStart(false, undefined, name)}
              onContinue={(slotId) => handlePlayStart(true, slotId)}
              onDeleteWorld={(slotId) => engineRef.current?.deleteWorldSave(slotId)}
              onOpenSettings={() => setActivePanel('settings')}
              onChangeGraphics={(q) => engineRef.current?.updateSettings({ graphics: q })}
              onToggleRotate={handleToggleRotate}
              onFullscreenLandscape={handleFullscreenLandscape}
            />
          )}

          {snap && (snap.mode === 'PLAYING' || snap.mode === 'PAUSED') && (
            <HUD
              snap={snap}
              activePanel={activePanel}
              getIcon={getIcon}
              onTogglePanel={handleTogglePanel}
              onSelectHotbar={(i) => engineRef.current?.selectHotbar(i)}
              onUseHotbar={(i) => engineRef.current?.useInventorySlot(i)}
              onInteract={(prompt) => engineRef.current?.triggerInteract(prompt)}
              onDismissDialogue={() => engineRef.current?.clearDialogue()}
              onCancelBuild={() => {
                engineRef.current?.setBuildTile(null);
                engineRef.current?.setUpgradeMode(false);
              }}
              onTouchMove={(x, y) => {
                if (engineRef.current) {
                  engineRef.current.input.touchMoveX = x;
                  engineRef.current.input.touchMoveY = y;
                }
              }}
              onTouchJump={() => {
                if (engineRef.current) engineRef.current.input.jump = true;
              }}
              onTouchJumpHeld={(down) => {
                if (engineRef.current) engineRef.current.input.touchJumpHeld = down;
              }}
              onTouchPlace={(down) => {
                if (engineRef.current) engineRef.current.input.touchAction = down;
              }}
              onTouchShoot={(active, ax, ay) => {
                if (engineRef.current) {
                  engineRef.current.input.touchShootActive = active;
                  engineRef.current.input.touchShootAimX = ax;
                  engineRef.current.input.touchShootAimY = ay;
                }
              }}
              onReload={() => engineRef.current?.reloadWeapon()}
              onToggleScope={() => engineRef.current?.toggleScope()}
              onDropPlatform={() => engineRef.current?.triggerDropPlatform()}
              onTouchClimbUp={(down) => {
                if (engineRef.current) engineRef.current.input.touchClimbUp = down;
              }}
              onTouchClimbDown={(down) => {
                if (engineRef.current) engineRef.current.input.touchClimbDown = down;
              }}
              onTouchFire={(down) => {
                if (engineRef.current) engineRef.current.input.touchAttack = down;
              }}
              onRenderMinimap={handleRenderMinimap}
              isRotated={isRotated}
              onToggleRotate={handleToggleRotate}
              isEditingLayout={isEditingLayout}
              onDoneEditLayout={() => {
                setIsEditingLayout(false);
                engineRef.current?.showToast(lang === 'ar' ? 'تم حفظ أماكن الأزرار' : 'Control layout saved', 'loot');
              }}
              onUpdateOffsets={handleUpdateOffsets}
              onResetLayout={handleResetLayout}
            />
          )}

          {snap && (
            <Panels
              panel={activePanel}
              snap={snap}
              getIcon={getIcon}
              onClose={() => setActivePanel('none')}
              onUseSlot={(i) => engineRef.current?.useInventorySlot(i)}
              onSwapSlots={(from, to) => engineRef.current?.swapInventorySlots(from, to)}
              onSplitSlot={(idx, amt) => engineRef.current?.splitInventorySlot(idx, amt)}
              onDropSlot={(i) => engineRef.current?.dropInventorySlot(i)}
              onSortInventory={() => engineRef.current?.sortInventory()}
              onUnequip={(s) => engineRef.current?.unequipArmor(s)}
              onCraft={handleCraft}
              onSelectBuildTile={(t) => engineRef.current?.setBuildTile(t)}
              onSetUpgradeMode={(on) => engineRef.current?.setUpgradeMode(on)}
              onRenderMap={handleRenderMap}
              onRenderCharacterPreview={handleRenderCharacterPreview}
              onRenameClaim={(id, name) => engineRef.current?.renameClaim(id, name)}
              onExpandClaim={(id) => engineRef.current?.expandClaim(id)}
              onUpdateSettings={(partial) => engineRef.current?.updateSettings(partial)}
              onStartEditLayout={() => setIsEditingLayout(true)}
              onResetLayout={handleResetLayout}
              onSaveGame={() => engineRef.current?.saveGame()}
              onNewWorld={() => {
                setActivePanel('none');
                engineRef.current?.createNewWorldSlot();
              }}
              onFurnaceLoad={(invIdx, target, amount) => engineRef.current?.furnaceLoadFromInventory(invIdx, target, amount)}
              onFurnaceToggle={() => engineRef.current?.furnaceToggleActive()}
              onFurnaceTake={(which) => engineRef.current?.furnaceTakeSlot(which)}
              onChestPut={(invIdx, amount) => engineRef.current?.chestMoveToContainer(invIdx, amount)}
              onChestTake={(containerIdx, amount) => engineRef.current?.chestMoveToInventory(containerIdx, amount)}
              onChestTakeAll={() => engineRef.current?.chestTakeAll()}
              isRotated={isRotated}
              onFullscreenLandscape={handleFullscreenLandscape}
              onSuicide={() => {
                setActivePanel('none');
                engineRef.current?.suicidePlayer();
              }}
              onReturnToTitle={() => {
                setActivePanel('none');
                engineRef.current?.returnToTitle();
              }}
            />
          )}

          {snap?.mode === 'GAME_OVER' && (
            <div
              className="absolute inset-0 z-50 flex items-center justify-center p-6 bg-black/72 pointer-events-auto"
              dir={lang === 'ar' ? 'rtl' : 'ltr'}
            >
              <div className="wr-panel wr-rivets w-full max-w-sm p-6 text-center wr-pop-in">
                <Skull className="w-9 h-9 text-[#e05b54] mx-auto mb-1" />
                <p className="text-[11px] font-bold uppercase tracking-widest text-[#e05b54]">
                  {t.fallen}
                </p>
                <h2 className="font-display text-3xl font-extrabold text-[#f6e3b8] mt-1">
                  {t.youDied}
                </h2>
                <p className="mt-1.5 text-xs text-[#b8a88d]">{snap.deathCause}</p>
                <div className="mt-4 wr-panel-inset p-3 grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <p className="text-[#a89a81]">{t.day}</p>
                    <p className="font-mono-num font-bold text-[#f4e8cd]">{snap.day}</p>
                  </div>
                  <div>
                    <p className="text-[#a89a81]">Kills</p>
                    <p className="font-mono-num font-bold text-[#f4e8cd]">{snap.kills}</p>
                  </div>
                  <div>
                    <p className="text-[#a89a81]">Built</p>
                    <p className="font-mono-num font-bold text-[#f4e8cd]">{snap.blocksPlaced}</p>
                  </div>
                </div>
                <div className="mt-5 flex flex-col gap-2">
                  <button
                    onClick={() => engineRef.current?.respawnPlayer()}
                    className="wr-btn-brass w-full py-2.5 text-sm cursor-pointer"
                  >
                    {t.respawn}
                  </button>
                  <button
                    onClick={() => engineRef.current?.createNewWorldSlot()}
                    className="wr-btn-iron w-full py-2.5 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    {t.newWorld}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Subtle optional Player Learning viewer toggle (F9) */}
          {!wildAiOpen && (
            <button
              onClick={() => setWildAiOpen(true)}
              title="Open Player Learning Memory (F9)"
              className="absolute bottom-3 right-3 z-40 pointer-events-auto wr-btn-iron px-2 py-1 text-[10px] font-bold flex items-center gap-1 opacity-75 hover:opacity-100 cursor-pointer"
            >
              <Brain className={`w-3 h-3 ${wildAiDiag?.observing ? 'text-[#6ee7b7]' : 'text-[#e7b85d]'}`} />
              Learn
            </button>
          )}

          <WildAIPanel
            open={wildAiOpen}
            diag={wildAiDiag}
            onClose={() => setWildAiOpen(false)}
            onExportJson={() => wildAiRef.current?.exportReportJson() || '{}'}
            onStartObserving={() => wildAiRef.current?.startLearningObserver()}
            onPauseObserving={() => wildAiRef.current?.pauseLearningObserver()}
            onAnalyzeLearning={() => wildAiRef.current?.analyzeLearningMemory()}
            onResetLearning={() => wildAiRef.current?.resetLearningMemory()}
          />
        </div>
      </div>
    </div>
  );
}
