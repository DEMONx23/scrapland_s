import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Compass,
  FolderOpen,
  Globe,
  Key,
  Languages,
  Lock,
  Maximize2,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  ScrollText,
  Server,
  Settings,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { BIOME_LABELS } from '../game/constants';
import { getText } from '../game/i18n';
import {
  deletePrivateServer,
  getOrCreatePlayerName,
  getSavedPrivateServers,
  savePlayerName,
  savePrivateServer,
  SavedPrivateServer,
} from '../game/multiplayer';
import { GameLanguage, GraphicsQuality, WorldSaveMeta } from '../game/types';

interface TitleScreenProps {
  hasSave: boolean;
  savedWorlds: WorldSaveMeta[];
  graphics: GraphicsQuality;
  language: GameLanguage;
  isRotated: boolean;
  onJoinPublicServer: (nickname: string) => void;
  onJoinPrivateServer: (roomId: string, nickname: string) => void;
  onToggleLanguage: () => void;
  onStartNew: (name?: string) => void;
  onContinue: (slotId?: string) => void;
  onDeleteWorld: (slotId: string) => void;
  onOpenSettings: () => void;
  onChangeGraphics: (q: GraphicsQuality) => void;
  onToggleRotate: () => void;
  onFullscreenLandscape: () => void;
}

export const TitleScreen: React.FC<TitleScreenProps> = ({
  hasSave,
  savedWorlds,
  graphics,
  language,
  isRotated,
  onJoinPublicServer,
  onJoinPrivateServer,
  onToggleLanguage,
  onStartNew,
  onContinue,
  onDeleteWorld,
  onOpenSettings,
  onChangeGraphics,
  onToggleRotate,
  onFullscreenLandscape,
}) => {
  const t = getText(language);
  const [drawer, setDrawer] = useState<'none' | 'worlds' | 'credits'>('none');
  const [newWorldName, setNewWorldName] = useState('');
  const [nickname, setNickname] = useState(() => getOrCreatePlayerName());
  const [privateServers, setPrivateServers] = useState<SavedPrivateServer[]>(() => getSavedPrivateServers());
  const [showPrivateDropdown, setShowPrivateDropdown] = useState(false);
  const [customRoomInput, setCustomRoomInput] = useState('');

  const currentNickname = nickname.trim() || 'Ranger';

  return (
    <div
      className="absolute inset-0 z-40 flex flex-col items-center justify-center p-3 sm:p-6 pointer-events-none"
      dir={language === 'ar' ? 'rtl' : 'ltr'}
    >
      {/* Atmospheric warm-dark vignette */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(20,15,10,0.32)_0%,rgba(10,12,16,0.85)_100%)]" />

      {/* Top Utility Bar (Language Toggle, Orientation, Fullscreen) */}
      <div className="absolute top-3 left-3 right-3 z-30 flex items-center justify-between pointer-events-auto">
        <button
          onClick={onToggleLanguage}
          className="wr-btn-iron flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold cursor-pointer shadow-md"
          title={language === 'ar' ? 'Switch to English' : 'التحويل إلى العربية'}
        >
          <Languages className="w-4 h-4 text-[#f0ca78]" />
          <span>{t.switchLanguage}</span>
        </button>

        <div className="flex items-center gap-1.5">
          <button
            onClick={onToggleRotate}
            className={`flex items-center gap-1 px-2.5 py-1 text-xs font-semibold cursor-pointer ${
              isRotated ? 'wr-btn-brass' : 'wr-btn-iron'
            }`}
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isRotated ? t.exitRotate : t.rotate}</span>
          </button>
          <button
            onClick={onFullscreenLandscape}
            className="wr-btn-iron flex items-center gap-1 px-2.5 py-1 text-xs font-semibold cursor-pointer"
            title={t.fullscreen}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Carved Emblem & Action Stack */}
      <div className="relative z-10 flex flex-col items-center text-center max-w-lg w-full pointer-events-auto wr-pop-in my-auto">
        {/* Brass Frontier Crest */}
        <div className="flex items-center gap-2 mb-1.5">
          <span className="h-[2px] w-6 bg-gradient-to-r from-transparent to-[#c69138]" />
          <Compass className="w-4 h-4 text-[#f0ca78] drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]" />
          <span className="text-[10px] font-bold tracking-[0.2em] uppercase text-[#f0ca78] drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]">
            {t.subtitle}
          </span>
          <span className="h-[2px] w-6 bg-gradient-to-l from-transparent to-[#c69138]" />
        </div>

        <h1
          className="font-display text-4xl sm:text-6xl font-extrabold tracking-tight text-[#f7ebd1]"
          style={{
            textShadow: '0 3px 0 #3b2611, 0 6px 20px rgba(0,0,0,0.85)',
          }}
        >
          SCRAPLAND
        </h1>

        <p className="mt-1 text-[11px] sm:text-xs text-[#e0d3ba]/90 max-w-sm leading-relaxed drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
          {t.tagline}
        </p>

        {/* Nickname Input Field (Above Action Buttons) */}
        <div className="mt-4 w-full max-w-sm wr-panel-inset px-3 py-1.5 flex items-center gap-2.5 text-start border-[#4e3826] focus-within:border-[#c69138]">
          <User className="w-4 h-4 text-[#f0ca78] shrink-0" />
          <div className="flex-1 flex flex-col min-w-0">
            <span className="text-[9px] uppercase font-bold tracking-wider text-[#a89a81]">
              {t.nicknameLabel}
            </span>
            <input
              type="text"
              value={nickname}
              onChange={(e) => {
                const val = e.target.value.slice(0, 20);
                setNickname(val);
                savePlayerName(val);
              }}
              placeholder={t.nicknamePlaceholder}
              maxLength={20}
              className="w-full bg-transparent text-xs font-bold text-[#f4dfb1] placeholder:text-[#6e5d48] focus:outline-none"
            />
          </div>
        </div>

        {/* Primary Server Buttons */}
        <div className="mt-3 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2 w-full max-w-sm">
          {/* Public Server Button */}
          <button
            onClick={() => onJoinPublicServer(currentNickname)}
            className="wr-btn-brass flex-1 flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap shadow-[0_0_18px_rgba(240,202,120,0.25)]"
          >
            <Globe className="w-4 h-4" />
            <span>{t.enterPublicServer}</span>
          </button>

          {/* New Private Server Button */}
          <button
            onClick={() => {
              const newRoomId = 'PVT-' + Math.random().toString(36).slice(2, 7).toUpperCase();
              savePrivateServer({ roomId: newRoomId });
              setPrivateServers(getSavedPrivateServers());
              onJoinPrivateServer(newRoomId, currentNickname);
            }}
            className="wr-btn-iron flex-1 flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap border-[#5ca07b]/40 hover:border-[#7ef29a]"
          >
            <Lock className="w-4 h-4 text-[#7ef29a]" />
            <span>{t.enterNewPrivateServer}</span>
          </button>
        </div>

        {/* Saved Private Servers Dropdown */}
        <div className="mt-2 w-full max-w-sm">
          <button
            type="button"
            onClick={() => setShowPrivateDropdown(!showPrivateDropdown)}
            className="w-full wr-panel-iron wr-rivets px-3 py-1.5 flex items-center justify-between text-[11px] font-semibold cursor-pointer text-[#d6c8ad] hover:text-[#f4dfb1]"
          >
            <div className="flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-[#7ef29a]" />
              <span>{t.savedPrivateServers}</span>
              <span className="font-mono-num text-[10px] text-[#f0ca78]">({privateServers.length})</span>
            </div>
            {showPrivateDropdown ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {showPrivateDropdown && (
            <div className="mt-1 wr-panel-inset p-2 space-y-1.5 text-start max-h-40 overflow-y-auto wr-scroll wr-pop-in">
              {privateServers.length === 0 ? (
                <p className="text-[10px] text-[#8e7e68] text-center py-2">{t.noPrivateServers}</p>
              ) : (
                privateServers.map((srv) => (
                  <div
                    key={srv.roomId}
                    className="flex items-center justify-between gap-1.5 p-1.5 rounded bg-black/40 border border-[#3d2a1b]"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] font-mono-num font-bold text-[#7ef29a] truncate">{srv.roomId}</p>
                      <p className="text-[9px] text-[#8e7e68] truncate">{srv.name}</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => onJoinPrivateServer(srv.roomId, currentNickname)}
                        className="wr-btn-brass px-2 py-0.5 text-[10px] font-bold cursor-pointer"
                      >
                        {t.joinPrivateServer}
                      </button>
                      <button
                        onClick={() => {
                          const updated = deletePrivateServer(srv.roomId);
                          setPrivateServers(updated);
                        }}
                        className="wr-btn-danger w-5 h-5 flex items-center justify-center cursor-pointer text-[9px]"
                        title={t.deletePrivateServer}
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}

              {/* Enter custom code directly */}
              <div className="pt-1.5 border-t border-[#3d2a1b] flex items-center gap-1.5">
                <input
                  type="text"
                  value={customRoomInput}
                  onChange={(e) => setCustomRoomInput(e.target.value.toUpperCase())}
                  placeholder={t.enterCodePlaceholder}
                  maxLength={18}
                  className="flex-1 wr-panel-inset px-2 py-1 text-[10px] font-mono-num text-[#f4e8cd] placeholder:text-[#5e4f3f] focus:outline-none"
                />
                <button
                  onClick={() => {
                    if (customRoomInput.trim()) {
                      const clean = customRoomInput.trim().toUpperCase();
                      savePrivateServer({ roomId: clean });
                      setPrivateServers(getSavedPrivateServers());
                      onJoinPrivateServer(clean, currentNickname);
                      setCustomRoomInput('');
                    }
                  }}
                  className="wr-btn-iron px-2 py-1 text-[10px] font-bold cursor-pointer whitespace-nowrap flex items-center gap-1"
                >
                  <Key className="w-3 h-3 text-[#f0ca78]" />
                  <span>{t.joinCustomCode}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Offline Single-Player and Secondary Strip */}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-xs">
          {hasSave ? (
            <>
              <button
                onClick={() => onContinue(savedWorlds[0]?.slotId)}
                className="wr-btn-iron flex items-center gap-1 px-3 py-1.5 font-semibold cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3 h-3 fill-current text-[#f0ca78]" />
                {t.continueWorld}
              </button>
              <button
                onClick={() => onStartNew()}
                className="wr-btn-iron flex items-center gap-1 px-2.5 py-1.5 font-semibold cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                {t.newWorld}
              </button>
            </>
          ) : (
            <button
              onClick={() => onStartNew()}
              className="wr-btn-iron flex items-center gap-1 px-3 py-1.5 font-semibold cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3 h-3 fill-current text-[#f0ca78]" />
              {t.singlePlayerOffline}
            </button>
          )}

          <button
            onClick={() => setDrawer('worlds')}
            className="wr-btn-iron flex items-center gap-1 px-2.5 py-1.5 font-semibold cursor-pointer whitespace-nowrap"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#f0ca78]" />
            {t.worlds}
            {savedWorlds.length > 0 && (
              <span className="font-mono-num text-[10px] text-[#f0ca78]">({savedWorlds.length})</span>
            )}
          </button>
          <button
            onClick={onOpenSettings}
            className="wr-btn-iron flex items-center gap-1 px-2.5 py-1.5 font-semibold cursor-pointer whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5 text-[#f0ca78]" />
            {t.settings}
          </button>
          <button
            onClick={() => setDrawer('credits')}
            className="wr-btn-iron flex items-center gap-1 px-2.5 py-1.5 font-semibold cursor-pointer whitespace-nowrap"
          >
            <ScrollText className="w-3.5 h-3.5 text-[#f0ca78]" />
            {t.credits}
          </button>
        </div>

        {/* Graphics & Controls Bar */}
        <div className="mt-3 wr-panel-iron wr-rivets px-2.5 py-1 flex flex-wrap items-center justify-center gap-2 text-[10px]">
          <div className="flex items-center gap-1">
            <span className="text-[#a89a81] font-semibold">{t.graphics}</span>
            <div className="flex items-center gap-1">
              {(['low', 'medium', 'high'] as GraphicsQuality[]).map((q) => (
                <button
                  key={q}
                  onClick={() => onChangeGraphics(q)}
                  className={`px-2 py-0.5 font-semibold capitalize cursor-pointer whitespace-nowrap ${
                    graphics === q ? 'wr-tab-active' : 'wr-tab'
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        </div>

        <p className="mt-2 text-[10px] text-[#d6c8ad]/80 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
          {t.controlsHint}
        </p>
      </div>

      {/* Saved Worlds Drawer */}
      {drawer === 'worlds' && (
        <div className="absolute inset-0 z-50 flex items-center justify-center p-4 bg-black/60 pointer-events-auto">
          <div className="wr-panel wr-rivets w-full max-w-md max-h-[85%] flex flex-col wr-pop-in">
            <div className="flex items-center justify-between px-4 py-2.5 border-b-2 border-[#4e3826] bg-[#1a130e]/90">
              <h2 className="font-display text-base font-bold text-[#f4dfb1] flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-[#f0ca78]" />
                {t.worlds}
              </h2>
              <button
                onClick={() => setDrawer('none')}
                className="wr-btn-iron w-7 h-7 flex items-center justify-center cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 overflow-y-auto wr-scroll space-y-2">
              {savedWorlds.length === 0 ? (
                <p className="text-xs text-[#a89a81] text-center py-6">{t.noWorlds}</p>
              ) : (
                savedWorlds.map((w) => (
                  <div
                    key={w.slotId}
                    className="wr-panel-inset p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#f4e8cd] truncate">{w.name}</p>
                      <p className="text-[10px] font-mono-num text-[#a89a81]">
                        {t.day} {w.day} · {BIOME_LABELS[w.biome] || w.biome} · {t.level} {w.level || 1}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => {
                          setDrawer('none');
                          onContinue(w.slotId);
                        }}
                        className="wr-btn-brass px-3 py-1 text-[11px] cursor-pointer"
                      >
                        {t.load}
                      </button>
                      <button
                        onClick={() => onDeleteWorld(w.slotId)}
                        className="wr-btn-danger w-7 h-7 flex items-center justify-center cursor-pointer"
                        title={t.delete}
                        aria-label={t.delete}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}

              <div className="pt-2 border-t border-[#4e3826]/70 flex items-center gap-2">
                <input
                  value={newWorldName}
                  onChange={(e) => setNewWorldName(e.target.value)}
                  placeholder={t.worldNamePlaceholder}
                  maxLength={28}
                  className="flex-1 wr-panel-inset px-2.5 py-1.5 text-xs text-[#f4e8cd] placeholder:text-[#7c6e58] focus:outline-none focus:border-[#c69138]"
                />
                <button
                  onClick={() => {
                    setDrawer('none');
                    onStartNew(newWorldName || undefined);
                    setNewWorldName('');
                  }}
                  className="wr-btn-brass flex items-center gap-1 px-3 py-1.5 text-[11px] cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t.createWorld}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Credits Modal */}
      {drawer === 'credits' && (
        <div className="absolute inset-0 z-50 flex items-center justify-center p-4 bg-black/60 pointer-events-auto">
          <div className="wr-panel wr-rivets w-full max-w-sm wr-pop-in">
            <div className="flex items-center justify-between px-4 py-2.5 border-b-2 border-[#4e3826] bg-[#1a130e]/90">
              <h2 className="font-display text-base font-bold text-[#f4dfb1] flex items-center gap-2">
                <ScrollText className="w-4 h-4 text-[#f0ca78]" />
                {t.credits}
              </h2>
              <button
                onClick={() => setDrawer('none')}
                className="wr-btn-iron w-7 h-7 flex items-center justify-center cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5 text-xs text-[#d6c8ad] text-center">
              <p className="font-display text-xl font-bold text-[#f0ca78]">WILDREACH</p>
              <p>
                A handcrafted 2D survival sandbox adventure featuring 5 biomes, procedural pixel-art terrain, skeletal
                animation, crafting, fortification building, and territory claims.
              </p>
              <div className="wr-panel-inset p-2.5 text-[11px] font-mono-num text-[#a89a81] space-y-1">
                <p>Engine: HTML5 Canvas 2D + TypeScript</p>
                <p>Networking: Colyseus Realtime Room</p>
                <p>Saves: SQLite world.db + Local Device</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
