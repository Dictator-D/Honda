import React, { useEffect, useRef, useState } from 'react';
import {
  Maximize,
  Minimize,
  Play,
  Settings,
  Sliders,
  User,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import { getPreloadedAssetUrl } from '../engine/assetPreloader';
import {
  GarageSaveData,
  computeGarageStats,
  formatPersianCoins,
  formatPersianNumber,
  hasAffordableUpgrade,
} from '../engine/garageStore';
import { GarageBikeStage } from './GarageBikeStage';

export type WorkshopTabId = 'upgrades' | 'physics' | 'settings';

interface GarageHomeProps {
  save: GarageSaveData;
  isFullscreen: boolean;
  exitAnimating: boolean;
  onStartDrive: () => void;
  onOpenWorkshop: (tab: WorkshopTabId) => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
  onUpdatePlayerName: (name: string) => void;
  onBikeTap: () => void;
}

/**
 * Screen 1 — Garage Home Hub (`GARAGE_HOME`) matching Reference Image B:
 * - Zero dead/fake lobby buttons: strictly 3 working left dock actions + top utility bar + live stat card + Launch CTA.
 * - Full RTL Persian typography, frosted dark charcoal glassmorphism, warm gold highlights, env(safe-area-inset-*).
 */
export const GarageHome: React.FC<GarageHomeProps> = ({
  save,
  isFullscreen,
  exitAnimating,
  onStartDrive,
  onOpenWorkshop,
  onToggleMute,
  onToggleFullscreen,
  onUpdatePlayerName,
  onBikeTap,
}) => {
  const stats = computeGarageStats(save);
  const canAffordUpgrade = hasAffordableUpgrade(save);

  // Smooth live coin count-up / count-down display
  const [displayCoins, setDisplayCoins] = useState(save.coins);
  const displayCoinsRef = useRef(save.coins);
  useEffect(() => {
    const startVal = displayCoinsRef.current;
    const endVal = save.coins;
    if (startVal === endVal) return;
    const startMs = performance.now();
    const durationMs = 420;
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - startMs) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const val = Math.round(startVal + (endVal - startVal) * eased);
      displayCoinsRef.current = val;
      setDisplayCoins(val);
      if (t < 1) {
        raf = window.requestAnimationFrame(step);
      }
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [save.coins]);

  // Inline editable player profile name pill (no window.prompt!)
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(save.playerName);
  useEffect(() => {
    setDraftName(save.playerName);
  }, [save.playerName]);

  const commitName = () => {
    setEditingName(false);
    const trimmed = draftName.trim();
    if (trimmed.length > 0 && trimmed !== save.playerName) {
      onUpdatePlayerName(trimmed);
    } else {
      setDraftName(save.playerName);
    }
  };

  const glassPill =
    'border border-white/15 bg-[#121418]/78 backdrop-blur-[10px] shadow-[0_6px_18px_rgba(0,0,0,0.45)]';

  const uiFadeClass = exitAnimating
    ? 'transition-all duration-200 opacity-0 scale-[0.98] pointer-events-none'
    : 'transition-all duration-200 opacity-100';

  return (
    <div
      dir="rtl"
      data-testid="garage-home-screen"
      className="fixed inset-0 z-20 overflow-hidden select-none"
    >
      {/* Full-bleed Garage Interior (Image A) + Grounded Live Honda CG 125 & Rider */}
      <GarageBikeStage exitAnimating={exitAnimating} onBikeTap={onBikeTap} />

      {/* TOP UTILITY BAR (pinned to top safe area, height ~44px) */}
      <header
        className={`fixed inset-x-0 top-0 z-20 flex items-center justify-between gap-2 px-3 py-2.5 sm:px-4 ${uiFadeClass}`}
        style={{
          paddingTop: 'max(0.6rem, env(safe-area-inset-top, 0px))',
          paddingLeft: 'max(0.75rem, env(safe-area-inset-left, 0px))',
          paddingRight: 'max(0.75rem, env(safe-area-inset-right, 0px))',
        }}
      >
        {/* Right side in RTL = Coin Balance + Editable Player Name */}
        <div className="flex items-center gap-2">
          {/* Player Profile Pill */}
          {editingName ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitName();
              }}
              className={`flex h-9 items-center gap-1.5 rounded-xl px-2.5 ${glassPill}`}
            >
              <User className="h-3.5 w-3.5 text-[#f5b041]" />
              <input
                type="text"
                maxLength={18}
                autoFocus
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onBlur={commitName}
                aria-label="نام راننده"
                className="w-20 bg-transparent text-xs font-bold text-[#f7f2ea] outline-none border-b border-[#f59e0b]/70"
              />
            </form>
          ) : (
            <button
              type="button"
              data-testid="garage-player-pill"
              onClick={() => setEditingName(true)}
              title="ویرایش نام"
              className={`flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-[#f5efe6] transition-transform hover:border-[#f59e0b]/55 active:scale-95 ${glassPill}`}
            >
              <User className="h-3.5 w-3.5 text-[#f5b041]" />
              <span className="max-w-[90px] truncate">{save.playerName}</span>
            </button>
          )}

          {/* Live Coin Balance Pill */}
          <div
            data-testid="garage-coins-pill"
            className={`flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs sm:text-sm font-extrabold text-[#ffd452] ${glassPill}`}
          >
            <img
              src={getPreloadedAssetUrl('/assets/world/pickup-coin-1.png')}
              alt=""
              decoding="sync"
              loading="eager"
              draggable={false}
              className="h-4 w-4 sm:h-[18px] sm:w-[18px] object-contain"
            />
            <span className="whitespace-nowrap">{formatPersianCoins(displayCoins)}</span>
          </div>
        </div>

        {/* Center Angled Trapezoidal Title Badge */}
        <div
          className="hidden sm:flex items-center justify-center rounded-b-xl border border-t-0 border-[#f59e0b]/40 bg-[#121418]/86 px-5 py-1.5 text-xs md:text-sm font-extrabold tracking-wide text-[#f7f2ea] shadow-[0_6px_18px_rgba(0,0,0,0.5)] backdrop-blur-[10px]"
          style={{
            clipPath: 'polygon(6% 0%, 94% 0%, 100% 100%, 0% 100%)',
          }}
        >
          تعمیرگاه هوندا ۱۲۵ • مرحله ۱
        </div>

        {/* Left side in RTL = Mute, Settings Gear -> Tab 3, Fullscreen */}
        <div className="flex items-center gap-2" dir="ltr">
          <button
            type="button"
            data-testid="garage-mute-btn"
            aria-label={save.settings.muted ? 'وصل صدا' : 'قطع صدا'}
            onClick={onToggleMute}
            className={`flex h-9 w-9 items-center justify-center rounded-xl text-[#f5efe6] transition-transform hover:border-[#f59e0b]/55 active:scale-95 ${glassPill}`}
          >
            {save.settings.muted ? (
              <VolumeX className="h-4 w-4 text-[#f87171]" />
            ) : (
              <Volume2 className="h-4 w-4 text-[#f5efe6]" />
            )}
          </button>

          <button
            type="button"
            data-testid="garage-settings-gear-btn"
            aria-label="تنظیمات بازی"
            onClick={() => onOpenWorkshop('settings')}
            className={`flex h-9 w-9 items-center justify-center rounded-xl text-[#f5efe6] transition-transform hover:border-[#f59e0b]/55 active:scale-95 ${glassPill}`}
          >
            <Settings className="h-4 w-4 text-[#f5b041]" />
          </button>

          <button
            type="button"
            data-testid="garage-fullscreen-btn"
            aria-label={isFullscreen ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه'}
            onClick={onToggleFullscreen}
            className={`flex h-9 items-center gap-1.5 rounded-xl px-2.5 sm:px-3 text-xs font-bold text-[#f5efe6] transition-transform hover:border-[#f59e0b]/55 active:scale-95 ${glassPill}`}
          >
            {isFullscreen ? (
              <Minimize className="h-3.5 w-3.5 text-[#f5efe6]" />
            ) : (
              <Maximize className="h-3.5 w-3.5 text-[#f5efe6]" />
            )}
            <span className="hidden md:inline">تمام‌صفحه</span>
          </button>
        </div>
      </header>

      {/* LEFT ACTION DOCK — Strictly 3 REAL Functional Garage Buttons */}
      <nav
        aria-label="منوی گاراژ"
        className={`fixed left-3 sm:left-4 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-2.5 ${uiFadeClass}`}
        style={{
          left: 'max(0.85rem, env(safe-area-inset-left, 0px))',
          width: 'clamp(165px, 21vw, 216px)',
        }}
      >
        <button
          type="button"
          data-testid="garage-btn-upgrades"
          onClick={() => onOpenWorkshop('upgrades')}
          className={`relative flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 sm:py-3 text-right text-xs sm:text-sm font-extrabold text-[#f7f2ea] transition-all hover:border-[#f59e0b]/65 hover:bg-[#1a1e26]/90 active:scale-[0.97] ${glassPill}`}
        >
          <span className="flex items-center gap-2">
            <Wrench className="h-4 w-4 shrink-0 text-[#f5b041]" />
            <span>تیونینگ و ارتقا</span>
          </span>
          {canAffordUpgrade && (
            <span
              data-testid="garage-upgrade-dot"
              className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#fbbf24] shadow-[0_0_10px_#fbbf24] animate-pulse"
              aria-label="ارتقای جدید در دسترس است"
            />
          )}
        </button>

        <button
          type="button"
          data-testid="garage-btn-physics"
          onClick={() => onOpenWorkshop('physics')}
          className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 sm:py-3 text-right text-xs sm:text-sm font-extrabold text-[#f7f2ea] transition-all hover:border-[#f59e0b]/65 hover:bg-[#1a1e26]/90 active:scale-[0.97] ${glassPill}`}
        >
          <Sliders className="h-4 w-4 shrink-0 text-[#f5b041]" />
          <span>تنظیمات فیزیک LIVE</span>
        </button>

        <button
          type="button"
          data-testid="garage-btn-settings"
          onClick={() => onOpenWorkshop('settings')}
          className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 sm:py-3 text-right text-xs sm:text-sm font-extrabold text-[#f7f2ea] transition-all hover:border-[#f59e0b]/65 hover:bg-[#1a1e26]/90 active:scale-[0.97] ${glassPill}`}
        >
          <Settings className="h-4 w-4 shrink-0 text-[#f5b041]" />
          <span>تنظیمات بازی</span>
        </button>
      </nav>

      {/* RIGHT-OF-BIKE LIVE VEHICLE STAT CARD */}
      <aside
        data-testid="garage-stat-card"
        className={`fixed z-20 rounded-xl border border-white/15 border-t-2 border-t-[#f59e0b]/80 bg-[#121418]/80 p-3 sm:p-3.5 backdrop-blur-[10px] shadow-[0_10px_28px_rgba(0,0,0,0.55)] ${uiFadeClass}`}
        style={{
          right: 'max(0.9rem, min(4.2vw, 3.2rem))',
          top: 'clamp(58px, 24vh, 30vh)',
          width: 'clamp(178px, 22.5vw, 244px)',
        }}
      >
        <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-extrabold">
          <span className="text-[#f5b041]">کلاسیک</span>
          <span className="text-white/40">•</span>
          <span dir="ltr" className="font-display tracking-wide text-[#f7f2ea]">
            HONDA CG 125
          </span>
        </div>

        <div className="mt-2.5 space-y-2">
          {[
            { label: 'سرعت', val: stats.speed },
            { label: 'شتاب', val: stats.acceleration },
            { label: 'تعادل', val: stats.balance },
          ].map((row) => (
            <div key={row.label} className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-bold">
                <span className="text-[#e7dfd3]">{row.label}</span>
                <span dir="ltr" className="font-telemetry text-[10px] text-[#fbbf24]">
                  {row.val}%
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-black/55 border border-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-l from-[#ffd15c] via-[#f59e0b] to-[#d97706] transition-[width] duration-300 ease-out"
                  style={{ width: `${row.val}%` }}
                />
              </div>
            </div>
          ))}
        </div>

        <div className="mt-2.5 flex items-center justify-between border-t border-white/10 pt-2 text-[10px] sm:text-[11px] font-bold text-[#cbd5e1]">
          <span>سطح کلی موتور:</span>
          <span className="text-[#fbbf24]">
            {formatPersianNumber(stats.totalPower)} / {formatPersianNumber(stats.maxPower)}
          </span>
        </div>
      </aside>

      {/* BOTTOM CENTER PRIMARY LAUNCH CTA */}
      <div
        className={`fixed inset-x-0 bottom-0 z-20 flex justify-center pb-3 sm:pb-4 pointer-events-none ${uiFadeClass}`}
        style={{
          paddingBottom: 'max(0.85rem, env(safe-area-inset-bottom, 0px))',
        }}
      >
        <button
          type="button"
          data-start="true"
          data-testid="garage-start-btn"
          onClick={onStartDrive}
          className="garage-cta-sheen pointer-events-auto relative flex flex-col items-center justify-center rounded-[14px] border border-[#fde68a]/80 bg-gradient-to-b from-[#fcd34d] via-[#f59e0b] to-[#d97706] px-6 text-[#18130d] shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_10px_28px_rgba(245,158,11,0.42)] transition-all hover:brightness-105 active:scale-[0.97]"
          style={{
            minWidth: 'clamp(206px, 26vw, 268px)',
            height: 'clamp(50px, 12vh, 62px)',
          }}
        >
          <span className="flex items-center gap-2 text-sm sm:text-base font-black">
            <Play className="h-4 w-4 fill-[#18130d] text-[#18130d]" />
            <span>شروع رانندگی</span>
          </span>
          <span className="text-[10px] sm:text-[11px] font-bold text-[#3d2608]/90">
            خروج از گاراژ • مسیر ۳۰۰ متری
          </span>
        </button>
      </div>
    </div>
  );
};
