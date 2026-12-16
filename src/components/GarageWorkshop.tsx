import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Maximize,
  Minimize,
  RotateCcw,
  Save,
  Settings,
  Sliders,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import { getPreloadedAssetUrl, getPreloadedImage } from '../engine/assetPreloader';
import {
  GARAGE_IMAGE_C_URL,
  ensureBakedHeroCanvases,
} from '../engine/garageBakery';
import {
  GarageGameSettings,
  GarageSaveData,
  LIVE_PHYSICS_LIMITS,
  LivePhysicsSettings,
  UpgradePartId,
  computeGarageStats,
  formatPersianCoins,
  formatPersianNumber,
  getUpgradeCost,
  serializeGarageJson,
  toPersianDigits,
} from '../engine/garageStore';
import { WorkshopTabId } from './GarageHome';

interface GarageWorkshopProps {
  save: GarageSaveData;
  initialTab: WorkshopTabId;
  isFullscreen: boolean;
  onClose: () => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
  onPurchaseUpgrade: (part: UpgradePartId) => {
    ok: boolean;
    cost: number;
    reason?: 'max_level' | 'insufficient_coins';
  };
  onUpdateLivePhysics: (next: LivePhysicsSettings) => void;
  onUpdateSettings: (next: GarageGameSettings) => void;
  onSaveExplicit: () => void;
  onResetDefaults: () => void;
  onUiClick: () => void;
}

interface PartSpec {
  id: UpgradePartId;
  shortTitle: string;
  fullTitle: string;
  desc: string;
  // Normalized anchor on the clean 1080x1225 showcaseCanvas
  anchorU: number;
  anchorV: number;
  // Label box normalized offset relative to showcase box
  labelU: number;
  labelV: number;
}

const PART_SPECS: readonly PartSpec[] = [
  {
    id: 'engine',
    shortTitle: 'انجین',
    fullTitle: 'انجین (قدرت و گشتاور)',
    desc: 'افزایش حداکثر سرعت (+۷٪) و قدرت کشش در سربالایی‌ها (+۱۰٪)',
    anchorU: 0.56,
    anchorV: 0.525,
    labelU: 0.40,
    labelV: 0.36,
  },
  {
    id: 'suspension',
    shortTitle: 'کمک‌فنر',
    fullTitle: 'کمک‌فنر (تعادل و فرود)',
    desc: 'جذب ضربه فرود (+۱۲٪) و پایداری نرم‌تر در تک‌چرخ عقب و جلو',
    anchorU: 0.34,
    anchorV: 0.565,
    labelU: 0.13,
    labelV: 0.555,
  },
  {
    id: 'tires',
    shortTitle: 'تایر',
    fullTitle: 'تایر (چسبندگی و اصطکاک)',
    desc: 'اصطکاک بیشتر (+۰.۱۲ μ)، شتاب بهتر و کنترل دقیق‌تر استوپی',
    anchorU: 0.77,
    anchorV: 0.65,
    labelU: 0.87,
    labelV: 0.47,
  },
  {
    id: 'exhaust',
    shortTitle: 'اگزوز',
    fullTitle: 'اگزوز (شتاب و صدا)',
    desc: 'شتاب اولیه تیزتر (+۹٪)، طنین بم‌تر و صدای پس‌لگد اگزوز',
    anchorU: 0.41,
    anchorV: 0.665,
    labelU: 0.13,
    labelV: 0.71,
  },
];

interface AnchorPoint {
  ax: number;
  ay: number;
  lx: number;
  ly: number;
}

/**
 * Screen 2 — Tuning, Upgrades & Settings Workshop (`GARAGE_WORKSHOP`) matching Reference Image C:
 * - Left (~43%): Clean high-res studio Honda showcase (baked static labels removed) + interactive SVG leader lines,
 *   clickable part badges, upgrade spark burst animation, and bottom real-time stat strip.
 * - Right (~55%): Dark matte glass container with 3 scrollable tabs & pinned 4-button footer bar.
 */
export const GarageWorkshop: React.FC<GarageWorkshopProps> = ({
  save,
  initialTab,
  isFullscreen,
  onClose,
  onToggleMute,
  onToggleFullscreen,
  onPurchaseUpgrade,
  onUpdateLivePhysics,
  onUpdateSettings,
  onSaveExplicit,
  onResetDefaults,
  onUiClick,
}) => {
  const [activeTab, setActiveTab] = useState<WorkshopTabId>(initialTab);
  const [highlightedPart, setHighlightedPart] = useState<UpgradePartId | null>(null);
  const [sparkPart, setSparkPart] = useState<UpgradePartId | null>(null);
  const [shakePart, setShakePart] = useState<UpgradePartId | null>(null);
  const [floatingCoinCost, setFloatingCoinCost] = useState<number | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);
  const [jsonModalText, setJsonModalText] = useState<string | null>(null);

  const showcaseHostRef = useRef<HTMLDivElement | null>(null);
  const showcaseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [calloutPts, setCalloutPts] = useState<Record<UpgradePartId, AnchorPoint>>({
    engine: { ax: 200, ay: 180, lx: 140, ly: 110 },
    suspension: { ax: 130, ay: 200, lx: 54, ly: 195 },
    tires: { ax: 290, ay: 230, lx: 325, ly: 165 },
    exhaust: { ax: 150, ay: 240, lx: 54, ly: 255 },
  });

  const stats = computeGarageStats(save);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (text: string, tone: 'ok' | 'warn' = 'ok') => {
    setToast({ text, tone });
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2600);
  };

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Draw clean Image C showcase canvas & keep interactive SVG leader coordinates locked across resizes
  useEffect(() => {
    const host = showcaseHostRef.current;
    const canvas = showcaseCanvasRef.current;
    if (!host || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const chassisImg = getPreloadedImage('/assets/bike-chassis.png');
    const wheelImg = getPreloadedImage('/assets/bike-wheel.png');
    const riderImg = getPreloadedImage('/assets/rider.png');
    const imgC = getPreloadedImage(GARAGE_IMAGE_C_URL);
    const baked =
      chassisImg && wheelImg && riderImg && imgC
        ? ensureBakedHeroCanvases(chassisImg, wheelImg, riderImg, imgC)
        : null;

    const redraw = () => {
      const w = Math.max(160, host.clientWidth);
      const h = Math.max(160, host.clientHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const srcW = baked?.showcaseCanvas.width || 1080;
      const srcH = baked?.showcaseCanvas.height || 1225;
      // Use smart cover-center fit clamped slightly so the bike never loses wheels on ultra-short viewports
      const scale = Math.max(w / srcW, (h * 0.92) / srcH);
      const drawW = srcW * scale;
      const drawH = srcH * scale;
      const offX = (w - drawW) * 0.5;
      const offY = (h - drawH) * 0.52;

      ctx.fillStyle = '#0e1116';
      ctx.fillRect(0, 0, w, h);
      if (baked) {
        ctx.drawImage(baked.showcaseCanvas, offX, offY, drawW, drawH);
      }

      const nextPts = {} as Record<UpgradePartId, AnchorPoint>;
      for (const spec of PART_SPECS) {
        const ax = offX + drawW * spec.anchorU;
        const ay = offY + drawH * spec.anchorV;
        const lx = Math.max(48, Math.min(w - 48, offX + drawW * spec.labelU));
        const ly = Math.max(24, Math.min(h - 78, offY + drawH * spec.labelV));
        nextPts[spec.id] = { ax, ay, lx, ly };
      }
      setCalloutPts(nextPts);
    };

    redraw();
    const ro = new ResizeObserver(redraw);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  const handleCalloutSelect = (part: UpgradePartId) => {
    onUiClick();
    setActiveTab('upgrades');
    setHighlightedPart(part);
    setTimeout(() => {
      setHighlightedPart((cur) => (cur === part ? null : cur));
    }, 1400);
  };

  const handleBuyPart = (part: UpgradePartId) => {
    const res = onPurchaseUpgrade(part);
    if (res.ok) {
      setSparkPart(part);
      setFloatingCoinCost(res.cost);
      showToast('ارتقا انجام شد!', 'ok');
      setTimeout(() => setSparkPart((cur) => (cur === part ? null : cur)), 700);
      setTimeout(() => setFloatingCoinCost(null), 950);
    } else if (res.reason === 'insufficient_coins') {
      setShakePart(part);
      showToast('سکه کافی نیست! تو جاده سکه جمع کن حاجی!', 'warn');
      setTimeout(() => setShakePart((cur) => (cur === part ? null : cur)), 460);
    }
  };

  const handleCopyJson = async () => {
    onUiClick();
    const json = serializeGarageJson(save);
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(json);
        showToast('کد تنظیمات JSON کپی شد!', 'ok');
        return;
      }
    } catch {
      // Fallback to inline copy dialog cleanly (zero window.alert!)
    }
    setJsonModalText(json);
    showToast('کد تنظیمات JSON آماده کپی است.', 'ok');
  };

  const tabBtnClass = (active: boolean) =>
    `flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-2 py-1.5 sm:py-2 text-[11px] sm:text-xs font-extrabold transition-all whitespace-nowrap ${
      active
        ? 'border-[#f59e0b]/75 bg-[#1e242d] text-[#fff8eb] shadow-[0_0_14px_rgba(245,158,11,0.2)]'
        : 'border-white/10 bg-[#11151b]/70 text-[#9ba8b4] hover:text-[#e5e7eb]'
    }`;

  return (
    <div
      dir="rtl"
      data-testid="garage-workshop-screen"
      className="fixed inset-0 z-30 flex flex-col bg-[#0d1015] text-[#f3efe6] select-none overflow-hidden"
    >
      {/* TOP BAR (Height ~40px) */}
      <header
        className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#12151b]/92 px-3 py-1.5 sm:px-4"
        style={{
          paddingTop: 'max(0.4rem, env(safe-area-inset-top, 0px))',
          paddingLeft: 'max(0.75rem, env(safe-area-inset-left, 0px))',
          paddingRight: 'max(0.75rem, env(safe-area-inset-right, 0px))',
        }}
      >
        <div className="relative flex items-center gap-2">
          <div
            data-testid="workshop-coins-pill"
            className="flex h-8 items-center gap-1.5 rounded-xl border border-[#f59e0b]/45 bg-[#161a21] px-2.5 text-xs sm:text-sm font-extrabold text-[#ffd452]"
          >
            <img
              src={getPreloadedAssetUrl('/assets/world/pickup-coin-1.png')}
              alt=""
              decoding="sync"
              loading="eager"
              draggable={false}
              className="h-4 w-4 object-contain"
            />
            <span>{formatPersianCoins(save.coins)}</span>
          </div>

          {floatingCoinCost !== null && (
            <span className="workshop-coin-float font-telemetry pointer-events-none rounded-md bg-[#2b1810]/95 px-2 py-0.5 text-xs font-extrabold text-[#fbbf24] border border-[#f59e0b]/60">
              -{formatPersianNumber(floatingCoinCost)} سکه
            </span>
          )}
        </div>

        <div className="flex items-center gap-2" dir="ltr">
          <button
            type="button"
            data-testid="workshop-mute-btn"
            onClick={onToggleMute}
            className="flex h-8 items-center gap-1.5 rounded-xl border border-white/15 bg-[#161a21] px-2.5 text-[11px] sm:text-xs font-bold text-[#e6dfd2] hover:border-[#f59e0b]/55"
          >
            {save.settings.muted ? (
              <VolumeX className="h-3.5 w-3.5 text-[#f87171]" />
            ) : (
              <Volume2 className="h-3.5 w-3.5 text-[#4ade80]" />
            )}
            <span dir="rtl">{save.settings.muted ? 'صدا: خاموش' : 'صدا: روشن'}</span>
          </button>

          <button
            type="button"
            data-testid="workshop-fullscreen-btn"
            onClick={onToggleFullscreen}
            className="flex h-8 items-center gap-1.5 rounded-xl border border-white/15 bg-[#161a21] px-2.5 text-[11px] sm:text-xs font-bold text-[#e6dfd2] hover:border-[#f59e0b]/55"
          >
            {isFullscreen ? (
              <Minimize className="h-3.5 w-3.5" />
            ) : (
              <Maximize className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline" dir="rtl">
              تمام‌صفحه
            </span>
          </button>
        </div>
      </header>

      {/* Toast Notification Banner */}
      {toast && (
        <div
          data-testid="workshop-toast"
          className={`pointer-events-none fixed left-1/2 top-12 z-40 -translate-x-1/2 rounded-xl border px-3.5 py-1.5 text-xs font-extrabold shadow-2xl ${
            toast.tone === 'warn'
              ? 'border-[#ef4444]/75 bg-[#2c1215]/95 text-[#fecaca]'
              : 'border-[#22c55e]/75 bg-[#0f261b]/95 text-[#dcfce7]'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* TWO-COLUMN SPLIT BODY (RTL: Right = 55% Glass Panel, Left = 43% Interactive Showcase) */}
      <div
        className="flex flex-1 min-h-0 flex-row-reverse gap-2 sm:gap-3 p-2 sm:p-3"
        style={{
          paddingLeft: 'max(0.6rem, env(safe-area-inset-left, 0px))',
          paddingRight: 'max(0.6rem, env(safe-area-inset-right, 0px))',
          paddingBottom: 'max(0.6rem, env(safe-area-inset-bottom, 0px))',
        }}
      >
        {/* COLUMN 1 (LEFT ~43% WIDTH IN VIEWPORT): INTERACTIVE SHOWCASE */}
        <section
          ref={showcaseHostRef}
          dir="ltr"
          data-testid="workshop-showcase-stage"
          className="relative w-[43%] min-w-0 h-full overflow-hidden rounded-2xl border border-white/12 bg-[#0e1116]"
        >
          <canvas
            ref={showcaseCanvasRef}
            className="pointer-events-none absolute inset-0 h-full w-full"
          />

          {/* Interactive SVG Leader Lines & Anchor Dots */}
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full"
            aria-hidden="true"
          >
            {PART_SPECS.map((spec) => {
              const pt = calloutPts[spec.id];
              const isHot = highlightedPart === spec.id || sparkPart === spec.id;
              return (
                <g key={spec.id}>
                  <line
                    x1={pt.lx}
                    y1={pt.ly}
                    x2={pt.ax}
                    y2={pt.ay}
                    stroke={isHot ? '#fbbf24' : 'rgba(255, 244, 224, 0.72)'}
                    strokeWidth={isHot ? 2 : 1.3}
                    strokeDasharray={isHot ? undefined : 'none'}
                  />
                  <circle
                    cx={pt.ax}
                    cy={pt.ay}
                    r={isHot ? 7 : 4.5}
                    fill={isHot ? '#fbbf24' : '#ffffff'}
                    stroke="#121418"
                    strokeWidth="1.5"
                  />
                  {sparkPart === spec.id && (
                    <circle
                      cx={pt.ax}
                      cy={pt.ay}
                      r={18}
                      fill="none"
                      stroke="#fbbf24"
                      strokeWidth="3"
                      className="animate-ping"
                    />
                  )}
                </g>
              );
            })}
          </svg>

          {/* Clickable Interactive Part Callout Pills */}
          {PART_SPECS.map((spec) => {
            const pt = calloutPts[spec.id];
            const lvl = save.upgrades[spec.id];
            const isHighlighted = highlightedPart === spec.id;
            return (
              <button
                key={spec.id}
                type="button"
                dir="rtl"
                data-testid={`showcase-callout-${spec.id}`}
                onClick={() => handleCalloutSelect(spec.id)}
                className={`absolute -translate-x-1/2 -translate-y-1/2 flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] sm:text-xs font-extrabold transition-all hover:scale-105 active:scale-95 ${
                  isHighlighted
                    ? 'border-[#fbbf24] bg-[#2a2112]/95 text-[#fef3c7] shadow-[0_0_12px_rgba(251,191,36,0.5)]'
                    : 'border-white/25 bg-[#12151b]/88 text-[#f7f2ea] hover:border-[#f59e0b]/70'
                }`}
                style={{ left: `${pt.lx}px`, top: `${pt.ly}px` }}
              >
                <span>{spec.shortTitle}</span>
                <span dir="ltr" className="font-telemetry text-[9px] sm:text-[10px] text-[#fbbf24]">
                  Lv {lvl}
                </span>
              </button>
            );
          })}

          {/* Compact Live Stat Strip at Bottom of Left Showcase */}
          <div
            dir="rtl"
            className="absolute inset-x-2.5 bottom-2.5 rounded-xl border border-white/15 bg-[#101319]/88 px-3 py-2 backdrop-blur-[8px]"
          >
            <div className="grid grid-cols-3 gap-2.5">
              {[
                { label: 'سرعت', val: stats.speed },
                { label: 'شتاب', val: stats.acceleration },
                { label: 'تعادل', val: stats.balance },
              ].map((s) => (
                <div key={s.label}>
                  <div className="flex items-center justify-between text-[10px] font-bold">
                    <span className="text-[#e7dfd3]">{s.label}</span>
                    <span dir="ltr" className="font-telemetry text-[#fbbf24]">
                      {s.val}%
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-black/60">
                    <div
                      className="h-full rounded-full bg-gradient-to-l from-[#fde047] to-[#d97706] transition-[width] duration-300"
                      style={{ width: `${s.val}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* COLUMN 2 (RIGHT ~55% WIDTH IN VIEWPORT): DARK GLASS WORKSHOP PANEL */}
        <section className="flex flex-1 min-w-0 h-full flex-col rounded-2xl border border-white/15 bg-[#14171c]/92 p-2.5 sm:p-3.5 shadow-2xl backdrop-blur-[12px]">
          {/* Panel Header */}
          <h1 className="shrink-0 text-center text-sm sm:text-base font-black text-[#fff8eb]">
            تنظیمات و تیونینگ موتور
          </h1>

          {/* Three Segmented Tabs */}
          <div className="mt-2 flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              data-testid="workshop-tab-upgrades"
              onClick={() => {
                onUiClick();
                setActiveTab('upgrades');
              }}
              className={tabBtnClass(activeTab === 'upgrades')}
            >
              <Wrench className="h-3.5 w-3.5 text-[#f5b041]" />
              <span>ارتقای قطعات</span>
            </button>

            <button
              type="button"
              data-testid="workshop-tab-physics"
              onClick={() => {
                onUiClick();
                setActiveTab('physics');
              }}
              className={tabBtnClass(activeTab === 'physics')}
            >
              <Sliders className="h-3.5 w-3.5 text-[#f5b041]" />
              <span>تنظیمات فیزیک LIVE</span>
            </button>

            <button
              type="button"
              data-testid="workshop-tab-settings"
              onClick={() => {
                onUiClick();
                setActiveTab('settings');
              }}
              className={tabBtnClass(activeTab === 'settings')}
            >
              <Settings className="h-3.5 w-3.5 text-[#f5b041]" />
              <span>تنظیمات بازی</span>
            </button>
          </div>

          {/* Scrollable Tab Body (never clips on compact 360px phones) */}
          <div className="workshop-scroll mt-2.5 flex-1 min-h-0 overflow-y-auto pl-1">
            {activeTab === 'upgrades' && (
              <div className="space-y-2">
                {PART_SPECS.map((part) => {
                  const lvl = save.upgrades[part.id];
                  const nextCost = getUpgradeCost(part.id, lvl);
                  const isMax = nextCost === null;
                  const canAfford = nextCost !== null && save.coins >= nextCost;
                  const isHighlighted = highlightedPart === part.id;
                  const isShaking = shakePart === part.id;

                  return (
                    <div
                      key={part.id}
                      data-testid={`upgrade-row-${part.id}`}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition-all ${
                        isHighlighted
                          ? 'border-[#fbbf24] bg-[#242015] shadow-[0_0_16px_rgba(251,191,36,0.25)]'
                          : 'border-white/10 bg-[#1a1e25]/85'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs sm:text-sm font-extrabold text-[#f7f2ea] truncate">
                            {part.fullTitle}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[10px] text-[#9fb0bc] truncate">
                          {part.desc}
                        </p>
                        {/* 5 Square Level Pips + X/5 */}
                        <div className="mt-1.5 flex items-center gap-1.5">
                          <div className="flex items-center gap-1">
                            {[1, 2, 3, 4, 5].map((pip) => (
                              <span
                                key={pip}
                                className={`h-2.5 w-4 rounded-[2px] border transition-colors ${
                                  pip <= lvl
                                    ? 'border-[#fde68a] bg-gradient-to-b from-[#fcd34d] to-[#d97706]'
                                    : 'border-white/25 bg-black/45'
                                }`}
                              />
                            ))}
                          </div>
                          <span className="font-telemetry text-[10px] font-bold text-[#cbd5e1]">
                            {toPersianDigits(lvl)}/{toPersianDigits(5)}
                          </span>
                        </div>
                      </div>

                      {/* Upgrade CTA / Max Badge */}
                      {isMax ? (
                        <div
                          data-testid={`upgrade-btn-${part.id}`}
                          className="flex shrink-0 items-center gap-1 rounded-xl border border-[#22c55e]/60 bg-[#102d1e] px-3 py-1.5 text-xs font-extrabold text-[#86efac]"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>حداکثر</span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-testid={`upgrade-btn-${part.id}`}
                          onClick={() => handleBuyPart(part.id)}
                          className={`shrink-0 rounded-xl border px-3 py-1.5 text-xs font-extrabold transition-all active:scale-95 ${
                            isShaking ? 'workshop-btn-shake' : ''
                          } ${
                            canAfford
                              ? 'border-[#f59e0b]/85 bg-[#2a2111] text-[#fde68a] hover:bg-[#3a2d15]'
                              : 'border-[#ef4444]/40 bg-[#231618]/80 text-[#fca5a5]/80 opacity-80'
                          }`}
                        >
                          ارتقا ({formatPersianCoins(nextCost)})
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {activeTab === 'physics' && (
              <div className="space-y-2.5">
                {[
                  {
                    key: 'motorTorque' as const,
                    label: 'گشتاور موتور (Motor Torque)',
                    min: LIVE_PHYSICS_LIMITS.motorTorque.min,
                    max: LIVE_PHYSICS_LIMITS.motorTorque.max,
                    step: LIVE_PHYSICS_LIMITS.motorTorque.step,
                    val: save.livePhysics.motorTorque,
                    display: `${save.livePhysics.motorTorque} N·m`,
                  },
                  {
                    key: 'springFrequency' as const,
                    label: 'نرمی کمک‌فنر (Spring Frequency)',
                    min: LIVE_PHYSICS_LIMITS.springFrequency.min,
                    max: LIVE_PHYSICS_LIMITS.springFrequency.max,
                    step: LIVE_PHYSICS_LIMITS.springFrequency.step,
                    val: save.livePhysics.springFrequency,
                    display: `${save.livePhysics.springFrequency.toFixed(1)} Hz`,
                  },
                  {
                    key: 'tireFriction' as const,
                    label: 'اصطکاک تایر (Tire Friction)',
                    min: LIVE_PHYSICS_LIMITS.tireFriction.min,
                    max: LIVE_PHYSICS_LIMITS.tireFriction.max,
                    step: LIVE_PHYSICS_LIMITS.tireFriction.step,
                    val: save.livePhysics.tireFriction,
                    display: `${save.livePhysics.tireFriction.toFixed(2)} μ`,
                  },
                  {
                    key: 'airControl' as const,
                    label: 'تعادل در هوا (Air Control)',
                    min: LIVE_PHYSICS_LIMITS.airControl.min,
                    max: LIVE_PHYSICS_LIMITS.airControl.max,
                    step: LIVE_PHYSICS_LIMITS.airControl.step,
                    val: save.livePhysics.airControl,
                    display: `${save.livePhysics.airControl}`,
                  },
                ].map((sl) => (
                  <div
                    key={sl.key}
                    className="rounded-xl border border-white/10 bg-[#1a1e25]/85 px-3 py-2"
                  >
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="text-[#f3efe6]">{sl.label}</span>
                      <span
                        dir="ltr"
                        data-testid={`physics-val-${sl.key}`}
                        className="font-telemetry text-xs font-extrabold text-[#fbbf24]"
                      >
                        {sl.display}
                      </span>
                    </div>
                    <input
                      type="range"
                      dir="ltr"
                      data-testid={`physics-slider-${sl.key}`}
                      min={sl.min}
                      max={sl.max}
                      step={sl.step}
                      value={sl.val}
                      onChange={(e) => {
                        onUpdateLivePhysics({
                          ...save.livePhysics,
                          [sl.key]: Number(e.target.value),
                        });
                      }}
                      className="mt-1.5 h-2 w-full cursor-pointer accent-[#f59e0b]"
                    />
                  </div>
                ))}
                <p className="rounded-lg border border-[#f59e0b]/25 bg-[#1b1812]/80 px-3 py-1.5 text-[11px] font-semibold text-[#fde68a]">
                  تمام تغییرات فیزیک به صورت زنده روی هندلینگ هوندا در جاده اعمال می‌شوند.
                </p>
              </div>
            )}

            {activeTab === 'settings' && (
              <div className="space-y-2">
                {/* Audio Mixers */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    {
                      key: 'masterVolume' as const,
                      label: 'صدای کل (Master)',
                      val: save.settings.masterVolume,
                    },
                    {
                      key: 'musicVolume' as const,
                      label: 'موزیک دهه شصتی',
                      val: save.settings.musicVolume,
                    },
                    {
                      key: 'sfxVolume' as const,
                      label: 'صدای موتور و افکت‌ها',
                      val: save.settings.sfxVolume,
                    },
                    {
                      key: 'voiceVolume' as const,
                      label: 'دیالوگ‌های راننده',
                      val: save.settings.voiceVolume,
                    },
                  ].map((mix) => (
                    <div
                      key={mix.key}
                      className="rounded-xl border border-white/10 bg-[#1a1e25]/85 px-3 py-2"
                    >
                      <div className="flex items-center justify-between text-[11px] font-bold">
                        <span className="text-[#f3efe6]">{mix.label}</span>
                        <span dir="ltr" className="font-telemetry text-[#fbbf24]">
                          {Math.round(mix.val * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        dir="ltr"
                        data-testid={`settings-slider-${mix.key}`}
                        min={0}
                        max={1}
                        step={0.05}
                        value={mix.val}
                        onChange={(e) => {
                          onUpdateSettings({
                            ...save.settings,
                            [mix.key]: Number(e.target.value),
                          });
                        }}
                        className="mt-1 h-1.5 w-full cursor-pointer accent-[#f59e0b]"
                      />
                    </div>
                  ))}
                </div>

                {/* Cockpit HUD Ergonomics */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="rounded-xl border border-white/10 bg-[#1a1e25]/85 px-3 py-2">
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span className="text-[#f3efe6]">اندازه دکمه‌های کاکپیت</span>
                      <span dir="ltr" className="font-telemetry text-[#fbbf24]">
                        {Math.round(save.settings.hudScale * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      dir="ltr"
                      data-testid="settings-slider-hudScale"
                      min={0.8}
                      max={1.2}
                      step={0.05}
                      value={save.settings.hudScale}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...save.settings,
                          hudScale: Number(e.target.value),
                        })
                      }
                      className="mt-1 h-1.5 w-full cursor-pointer accent-[#f59e0b]"
                    />
                  </div>

                  <div className="rounded-xl border border-white/10 bg-[#1a1e25]/85 px-3 py-2">
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span className="text-[#f3efe6]">شفافیت دکمه‌ها</span>
                      <span dir="ltr" className="font-telemetry text-[#fbbf24]">
                        {Math.round(save.settings.hudOpacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      dir="ltr"
                      data-testid="settings-slider-hudOpacity"
                      min={0.55}
                      max={1.0}
                      step={0.05}
                      value={save.settings.hudOpacity}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...save.settings,
                          hudOpacity: Number(e.target.value),
                        })
                      }
                      className="mt-1 h-1.5 w-full cursor-pointer accent-[#f59e0b]"
                    />
                  </div>
                </div>

                {/* Crisp Switches */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    {
                      key: 'showFps' as const,
                      label: 'نمایش شمارنده FPS',
                      checked: save.settings.showFps,
                    },
                    {
                      key: 'cameraShake' as const,
                      label: 'لرزش دوربین و ضربه‌ها',
                      checked: save.settings.cameraShake,
                    },
                    {
                      key: 'haptics' as const,
                      label: 'لرزش گوشی (ویبره)',
                      checked: save.settings.haptics,
                    },
                  ].map((sw) => (
                    <button
                      key={sw.key}
                      type="button"
                      role="switch"
                      aria-checked={sw.checked}
                      data-testid={`settings-toggle-${sw.key}`}
                      onClick={() => {
                        onUiClick();
                        onUpdateSettings({
                          ...save.settings,
                          [sw.key]: !sw.checked,
                        });
                      }}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#1a1e25]/85 px-3 py-2 text-[11px] font-bold text-[#f3efe6] hover:border-[#f59e0b]/45"
                    >
                      <span>{sw.label}</span>
                      <span
                        className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                          sw.checked ? 'bg-[#f59e0b] justify-start' : 'bg-black/60 justify-end'
                        }`}
                      >
                        <span className="h-4 w-4 rounded-full bg-white shadow" />
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* PINNED FOOTER ACTION BAR */}
          <footer className="mt-2.5 flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2 border-t border-white/10 pt-2">
            <button
              type="button"
              data-testid="workshop-save-btn"
              onClick={() => {
                onSaveExplicit();
                showToast('تنظیمات با موفقیت ذخیره شد!', 'ok');
              }}
              className="flex flex-1 min-w-[100px] items-center justify-center gap-1 rounded-xl border border-[#22c55e]/75 bg-[#10291c] px-2.5 py-1.5 text-[11px] sm:text-xs font-extrabold text-[#bbf7d0] transition-all hover:bg-[#153826] active:scale-95"
            >
              <Save className="h-3.5 w-3.5" />
              <span>ذخیره تنظیمات</span>
            </button>

            <button
              type="button"
              data-testid="workshop-reset-btn"
              onClick={() => {
                onResetDefaults();
                showToast('تنظیمات به حالت پیش‌فرض برگشت.', 'ok');
              }}
              className="flex items-center justify-center gap-1 rounded-xl border border-white/15 bg-[#1d222b] px-2.5 py-1.5 text-[11px] sm:text-xs font-bold text-[#e6dfd2] transition-all hover:border-[#f59e0b]/50 active:scale-95"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>ریست به پیش‌فرض</span>
            </button>

            <button
              type="button"
              data-testid="workshop-copy-json-btn"
              onClick={handleCopyJson}
              className="flex items-center justify-center gap-1 rounded-xl border border-white/15 bg-[#1d222b] px-2.5 py-1.5 text-[11px] sm:text-xs font-bold text-[#e6dfd2] transition-all hover:border-[#f59e0b]/50 active:scale-95"
            >
              <Copy className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">کپی کد تنظیمات JSON</span>
              <span className="sm:hidden">کپی JSON</span>
            </button>

            <button
              type="button"
              data-testid="workshop-back-btn"
              onClick={() => {
                onUiClick();
                onClose();
              }}
              className="flex items-center justify-center gap-1 rounded-xl border border-[#f59e0b]/45 bg-[#231d14] px-3 py-1.5 text-[11px] sm:text-xs font-extrabold text-[#fde68a] transition-all hover:bg-[#31281b] active:scale-95"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              <span>بازگشت</span>
            </button>
          </footer>
        </section>
      </div>

      {/* Inline Clipboard-Fallback JSON Modal (never uses window.alert) */}
      {jsonModalText !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#f59e0b]/50 bg-[#141820] p-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-[#fef3c7]">کد تنظیمات JSON</h2>
              <button
                type="button"
                onClick={() => setJsonModalText(null)}
                className="rounded-lg p-1 text-[#9ca3af] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              readOnly
              dir="ltr"
              value={jsonModalText}
              onFocus={(e) => e.currentTarget.select()}
              className="font-telemetry mt-2.5 h-44 w-full rounded-xl border border-white/15 bg-[#0b0e12] p-2.5 text-[11px] text-[#e2e8f0] outline-none"
            />
          </div>
        </div>
      )}
    </div>
  );
};
