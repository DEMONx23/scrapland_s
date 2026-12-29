import { useState } from 'react';
import {
  Activity,
  Brain,
  Download,
  Pause,
  Trash2,
  X,
} from 'lucide-react';
import { WildAIDiagnosticsSnapshot } from '../wildai';

interface WildAIPanelProps {
  open: boolean;
  diag: WildAIDiagnosticsSnapshot | null;
  onClose: () => void;
  onExportJson: () => string;
  onStartObserving: () => void;
  onPauseObserving: () => void;
  onAnalyzeLearning: () => void;
  onResetLearning: () => void;
}

export function WildAIPanel({
  open,
  diag,
  onClose,
  onExportJson,
  onStartObserving,
  onPauseObserving,
  onAnalyzeLearning,
  onResetLearning,
}: WildAIPanelProps) {
  const [copied, setCopied] = useState(false);
  const [confirmResetLearn, setConfirmResetLearn] = useState(false);

  if (!open || !diag) return null;

  const lm = diag.learning;

  const handleDownload = () => {
    const json = onExportJson();
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wildreach-learning-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      navigator.clipboard?.writeText(json).catch(() => {});
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="absolute inset-y-2 right-2 z-50 w-[min(420px,95vw)] flex flex-col wr-panel wr-rivets pointer-events-auto text-[#e8dcc2] shadow-2xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-[#5b4c36]/70 bg-[#141a21]/90">
        <div className="flex items-center gap-2">
          <Brain className={`w-4 h-4 ${lm.observing ? 'text-[#6ee7b7]' : 'text-[#e7b85d]'}`} />
          <div>
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#f6e3b8]">
              Player Learning Memory
            </h2>
            <p className="text-[10px] text-[#9e917a]">
              {lm.observing ? 'Watching gameplay & collecting data' : 'Observation paused'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={handleDownload}
            className="wr-btn-iron px-2 py-1 text-[10px] flex items-center gap-1 cursor-pointer"
            title="Export collected gameplay data (JSON)"
          >
            <Download className="w-3 h-3" />
            {copied ? 'Copied' : 'Export'}
          </button>
          <button
            onClick={onClose}
            aria-label="Close Learning panel"
            className="p-1 text-[#b8a88d] hover:text-[#f6e3b8] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-[11px]">
        {/* Controls */}
        <div className="space-y-2">
          {lm.observing ? (
            <button
              type="button"
              onClick={onPauseObserving}
              className="wr-btn-iron w-full min-h-[44px] px-3 py-2 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer text-[#facc15]"
            >
              <Pause className="w-4 h-4" />
              PAUSE WATCHING
            </button>
          ) : (
            <button
              type="button"
              onClick={onStartObserving}
              className="wr-btn-brass w-full min-h-[44px] px-3 py-2 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Brain className="w-4 h-4" />
              RESUME WATCHING
            </button>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onAnalyzeLearning}
              className="wr-btn-iron min-h-[42px] px-2.5 py-2 text-[10px] font-bold flex items-center justify-center gap-1.5 cursor-pointer text-[#7dd3fc]"
            >
              <Activity className="w-3.5 h-3.5" />
              ANALYZE NOW
            </button>
            <button
              type="button"
              onClick={() => {
                if (!confirmResetLearn) {
                  setConfirmResetLearn(true);
                  setTimeout(() => setConfirmResetLearn(false), 4000);
                  return;
                }
                setConfirmResetLearn(false);
                onResetLearning();
              }}
              className="wr-btn-danger min-h-[42px] px-2.5 py-2 text-[10px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {confirmResetLearn ? 'CONFIRM RESET' : 'RESET MEMORY'}
            </button>
          </div>
        </div>

        {/* Core Memory Metrics */}
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="wr-panel-inset p-2">
            <div className="text-[9px] uppercase text-[#9e917a]">Observations</div>
            <div className="text-sm font-extrabold font-mono-num text-[#6ee7b7]">
              {lm.totalPlayerObservations}
            </div>
          </div>
          <div className="wr-panel-inset p-2">
            <div className="text-[9px] uppercase text-[#9e917a]">Strategies</div>
            <div className="text-sm font-extrabold font-mono-num text-[#e7b85d]">
              {lm.strategies.length}
            </div>
          </div>
          <div className="wr-panel-inset p-2">
            <div className="text-[9px] uppercase text-[#9e917a]">Worlds</div>
            <div className="text-sm font-extrabold font-mono-num text-[#7dd3fc]">
              {lm.worldsSeenCount}
            </div>
          </div>
        </div>

        <div className="wr-panel-inset p-2 text-[10px] flex items-center justify-between gap-2 text-[#b8a88d]">
          <span>
            Storage: {(lm.storageBytes / 1024).toFixed(1)} KB ({lm.persisted ? 'saved' : 'memory'})
          </span>
          <span className="font-mono-num truncate">{lm.currentWorldKey || 'lobby'}</span>
        </div>

        {/* Learned Survival Thresholds */}
        <div className="wr-panel-inset p-2.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase text-[#e7b85d]">Survival Profile</span>
            <span className="text-[9px] text-[#9e917a]">{lm.survivalProfile.sampleCount} samples</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono-num text-[#d6c8ad]">
            <div>Heal &lt; {lm.survivalProfile.healHpThreshold}</div>
            <div>Eat &lt; {lm.survivalProfile.eatHungerThreshold}%</div>
            <div>Drink &lt; {lm.survivalProfile.drinkThirstThreshold}%</div>
          </div>
        </div>

        {/* Derived Strategies */}
        <div className="space-y-1.5">
          <div className="text-[10px] font-bold uppercase text-[#e7b85d]">
            Learned Strategies ({lm.strategies.length})
          </div>
          {lm.strategies.length === 0 ? (
            <div className="wr-panel-inset p-2.5 text-[10px] text-[#9e917a]">
              Play normally (gather, craft, eat, build, fight) and patterns will automatically be collected here.
            </div>
          ) : (
            lm.strategies.map((st) => (
              <div key={st.id} className="wr-panel-inset p-2 space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#f4e8cd] text-[10px]">{st.title}</span>
                  <span className="text-[9px] font-mono-num text-[#6ee7b7]">
                    {Math.round(st.confidence * 100)}%
                  </span>
                </div>
                <p className="text-[10px] text-[#b8a88d]">{st.recommendation}</p>
              </div>
            ))
          )}
        </div>

        {/* Top Crafts / Props / Weapons */}
        {(lm.topCrafts.length > 0 || lm.topGatherProps.length > 0 || lm.topWeapons.length > 0) && (
          <div className="wr-panel-inset p-2.5 space-y-2 text-[10px]">
            {lm.topCrafts.length > 0 && (
              <div>
                <div className="text-[9px] uppercase font-bold text-[#9e917a] mb-0.5">Top Crafts</div>
                <div className="flex flex-wrap gap-1">
                  {lm.topCrafts.map((c) => (
                    <span
                      key={c.recipeId}
                      className="px-1.5 py-0.5 bg-[#1b222c] border border-[#4e3826] font-mono-num"
                    >
                      {c.outputId} ×{c.count}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {lm.topGatherProps.length > 0 && (
              <div>
                <div className="text-[9px] uppercase font-bold text-[#9e917a] mb-0.5">Top Gathered</div>
                <div className="flex flex-wrap gap-1">
                  {lm.topGatherProps.map((g) => (
                    <span
                      key={g.propKind}
                      className="px-1.5 py-0.5 bg-[#1b222c] border border-[#4e3826] font-mono-num"
                    >
                      {g.propKind} ×{g.count}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {lm.topWeapons.length > 0 && (
              <div>
                <div className="text-[9px] uppercase font-bold text-[#9e917a] mb-0.5">Combat Habits</div>
                <div className="flex flex-wrap gap-1">
                  {lm.topWeapons.map((w) => (
                    <span
                      key={w.itemId}
                      className="px-1.5 py-0.5 bg-[#1b222c] border border-[#4e3826] font-mono-num"
                    >
                      {w.itemId} ({w.kills}K/{w.uses}U)
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Per-world separation summary */}
        {lm.worldStats.length > 0 && (
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase text-[#9e917a]">World Summaries</div>
            {lm.worldStats.map((w) => (
              <div
                key={w.worldKey}
                className="wr-panel-inset px-2 py-1.5 text-[9px] font-mono-num flex items-center justify-between gap-2"
              >
                <span className="text-[#f4e8cd] truncate">{w.worldKey}</span>
                <span className="text-[#b8a88d] shrink-0">
                  {w.observationsCount} obs · {w.gathers}G {w.crafts}C {w.builds}B {w.kills}K
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Recent Observations */}
        <div className="space-y-1">
          <div className="text-[10px] font-bold uppercase text-[#9e917a]">Recent Observations</div>
          {lm.recentObservations.length === 0 ? (
            <div className="wr-panel-inset p-2 text-[10px] text-[#9e917a]">
              No observations recorded yet.
            </div>
          ) : (
            lm.recentObservations.slice(0, 12).map((o) => (
              <div
                key={o.id}
                className="wr-panel-inset px-2 py-1.5 text-[9px] flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <span className="text-[#6ee7b7] font-bold uppercase">{o.category}</span>{' '}
                  <span className="text-[#f4e8cd]">{o.action}</span>
                </div>
                <span className="font-mono-num text-[#8d8270] shrink-0">
                  {o.context.biome}
                  {o.context.isNight ? '🌙' : ''}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
