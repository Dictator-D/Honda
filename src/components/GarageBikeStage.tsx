import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_RIDER_ALIGNMENT } from '../config/tuning';
import { getPreloadedAssetUrl, getPreloadedImage } from '../engine/assetPreloader';
import {
  GARAGE_IMAGE_A_URL,
  GARAGE_IMAGE_C_URL,
  ensureBakedHeroCanvases,
} from '../engine/garageBakery';
import { CG125_ANCHORS } from '../engine/riderIK';

interface GarageBikeStageProps {
  exitAnimating: boolean;
  onBikeTap: () => void;
}

interface DustMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  phase: number;
}

interface SmokePuff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  age: number;
  life: number;
  alpha: number;
}

/**
 * Full-bleed Garage Home Hero Canvas (Screen 1):
 * - Renders clean Reference Image A (`1797353825017_2c1d0514.png`) anchored bottom-center.
 * - Grounds the live articulated Honda CG 125 + curly-haired rider facing RIGHT on the concrete floor
 *   (`x ≈ 48%`, tires resting cleanly at `y ≈ 78%`) with idle engine micro-vibration, rider breathing,
 *   drifting sunlit dust motes near the shutter doorway, kettle steam wisps, and muffler exhaust rings.
 * - Tap-bike Easter egg: throttle blip + brief headlight beam + smoke burst + rider bubble.
 * - Exit rollout (`exitAnimating`): revs & drives cleanly out through the right shutter door with golden sunlight wipe.
 */
export const GarageBikeStage: React.FC<GarageBikeStageProps> = ({
  exitAnimating,
  onBikeTap,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const exitAnimatingRef = useRef(exitAnimating);
  exitAnimatingRef.current = exitAnimating;

  const exitStartMsRef = useRef<number | null>(null);
  const tapBoostUntilRef = useRef<number>(0);
  const smokeQueueBurstRef = useRef<number>(0);
  const [easterBubble, setEasterBubble] = useState(false);
  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (exitAnimating && exitStartMsRef.current === null) {
      exitStartMsRef.current = performance.now();
    } else if (!exitAnimating) {
      exitStartMsRef.current = null;
    }
  }, [exitAnimating]);

  useEffect(() => {
    return () => {
      if (bubbleTimerRef.current !== null) {
        clearTimeout(bubbleTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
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

    const motes: DustMote[] = Array.from({ length: 24 }, (_, i) => ({
      x: 0.68 + ((i * 37) % 100) * 0.0029,
      y: 0.24 + ((i * 53) % 100) * 0.0052,
      vx: -0.004 + ((i % 5) - 2) * 0.0018,
      vy: -0.006 - (i % 4) * 0.0025,
      r: 1.1 + (i % 4) * 0.65,
      phase: i * 0.9,
    }));

    const smokes: SmokePuff[] = [];
    const steamWisps: SmokePuff[] = [];
    let exhaustAccum = 0;
    let steamAccum = 0;
    let rafId = 0;
    let lastTime = performance.now();

    const resize = () => {
      const parent = canvas.parentElement;
      const w = parent ? parent.clientWidth : window.innerWidth;
      const h = parent ? parent.clientHeight : window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    const frame = (now: number) => {
      rafId = window.requestAnimationFrame(frame);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const t = now * 0.001;

      const parent = canvas.parentElement;
      const w = parent ? parent.clientWidth : window.innerWidth;
      const h = parent ? parent.clientHeight : window.innerHeight;
      ctx.clearRect(0, 0, w, h);

      // Compute exact Image A cover-bottom transform so kettle steam & shutter beam match background pixels
      const bgNatW = 2720;
      const bgNatH = 1530;
      const bgScale = Math.max(w / bgNatW, h / bgNatH);
      const bgDrawW = bgNatW * bgScale;
      const bgDrawH = bgNatH * bgScale;
      const bgOffX = (w - bgDrawW) * 0.5;
      const bgOffY = h - bgDrawH; // object-bottom alignment!

      // 1. Subtle kettle steam wisps rising from bottom-right stove on Image A
      steamAccum += dt;
      if (steamAccum >= 0.24) {
        steamAccum = 0;
        const kettleX = bgOffX + bgDrawW * 0.794;
        const kettleY = bgOffY + bgDrawH * 0.655;
        steamWisps.push({
          x: kettleX + (Math.random() - 0.5) * 6,
          y: kettleY,
          vx: (Math.random() - 0.5) * 9,
          vy: -22 - Math.random() * 14,
          r: 4 + Math.random() * 4,
          age: 0,
          life: 1.45,
          alpha: 0.19,
        });
      }
      for (let i = steamWisps.length - 1; i >= 0; i--) {
        const s = steamWisps[i];
        s.age += dt;
        if (s.age >= s.life) {
          steamWisps.splice(i, 1);
          continue;
        }
        s.x += s.vx * dt + Math.sin(t * 2.5 + i) * 6 * dt;
        s.y += s.vy * dt;
        const k = s.age / s.life;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * (1 + k * 1.4), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(246, 240, 232, ${(1 - k) * s.alpha})`;
        ctx.fill();
      }

      // 2. Soft drifting sunlit dust motes in the warm shutter doorway beam
      for (const m of motes) {
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        if (m.y < 0.16) m.y = 0.80;
        if (m.x < 0.62) m.x = 0.97;
        const mx = bgOffX + bgDrawW * m.x;
        const my = bgOffY + bgDrawH * m.y;
        const alpha = 0.22 + 0.2 * Math.sin(t * 2.2 + m.phase);
        ctx.beginPath();
        ctx.arc(mx, my, m.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 224, 152, ${alpha})`;
        ctx.fill();
      }

      // 3. Bike & rider world-to-screen calibration grounded on floor at x ≈ 48%, y ≈ 78%
      const exitElapsed =
        exitAnimatingRef.current && exitStartMsRef.current !== null
          ? Math.max(0, (now - exitStartMsRef.current) / 1000)
          : 0;
      const isExiting = exitAnimatingRef.current;
      // Hold ~0.16s rev squat, then accelerate smoothly out through right shutter doorway
      const rollT = isExiting ? Math.max(0, (exitElapsed - 0.14) / 0.62) : 0;
      const easedRoll = rollT * rollT * (1.2 + 0.5 * rollT);

      const ppm = Math.max(54, Math.min(138, Math.min(w / 9.2, h / 4.4)));
      const groundY = h * 0.785;
      const baseBikeX = w * 0.48 + easedRoll * (w * 0.58);
      const revSquatPx = isExiting
        ? exitElapsed < 0.22
          ? Math.sin((exitElapsed / 0.22) * Math.PI) * 3.5
          : -Math.min(4, rollT * 6) * (Math.PI / 180)
        : 0;
      const isTapped = now < tapBoostUntilRef.current;

      // Subtle engine idle micro-vibration (+/- 0.6px)
      const vibFreq = isExiting || isTapped ? 42 : 24;
      const vibAmp = isExiting ? 1.15 : isTapped ? 1.0 : 0.58;
      const idleBuzzY = Math.sin(t * vibFreq) * vibAmp;
      const chassisTiltRad = isExiting
        ? -Math.min(0.065, rollT * 0.08)
        : isTapped
          ? -0.024 * Math.sin(((tapBoostUntilRef.current - now) / 500) * Math.PI)
          : 0;

      // Ground contact shadow beneath both tires
      ctx.save();
      const shadowGrad = ctx.createRadialGradient(
        baseBikeX,
        groundY + 4,
        ppm * 0.18,
        baseBikeX,
        groundY + 4,
        ppm * 1.15
      );
      shadowGrad.addColorStop(0, 'rgba(8, 6, 4, 0.72)');
      shadowGrad.addColorStop(0.55, 'rgba(12, 9, 6, 0.42)');
      shadowGrad.addColorStop(1, 'rgba(12, 9, 6, 0)');
      ctx.translate(baseBikeX, groundY + 4);
      ctx.scale(1, 0.17);
      ctx.beginPath();
      ctx.arc(0, 0, ppm * 1.15, 0, Math.PI * 2);
      ctx.fillStyle = shadowGrad;
      ctx.fill();
      ctx.restore();

      // Exhaust smoke puff spawner (idle thump + extra burst on tap or exit!)
      exhaustAccum += dt;
      const smokeInterval = isExiting ? 0.045 : isTapped ? 0.07 : 0.34;
      if (smokeQueueBurstRef.current > 0) {
        smokeQueueBurstRef.current--;
        exhaustAccum = smokeInterval;
      }
      if (exhaustAccum >= smokeInterval) {
        exhaustAccum = 0;
        const mufflerX = baseBikeX - 0.92 * ppm;
        const mufflerY = groundY - 0.38 * ppm + idleBuzzY;
        smokes.push({
          x: mufflerX,
          y: mufflerY,
          vx: -(isExiting ? 95 : 42) - Math.random() * 28,
          vy: -12 - Math.random() * 14,
          r: isExiting ? 6 + Math.random() * 4 : 4 + Math.random() * 3,
          age: 0,
          life: isExiting ? 0.75 : 0.95,
          alpha: isExiting ? 0.36 : 0.24,
        });
      }

      for (let i = smokes.length - 1; i >= 0; i--) {
        const p = smokes[i];
        p.age += dt;
        if (p.age >= p.life) {
          smokes.splice(i, 1);
          continue;
        }
        p.vx *= Math.max(0, 1 - 2.4 * dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const frac = p.age / p.life;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * (1 + frac * 1.8), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(218, 214, 206, ${(1 - frac) * p.alpha})`;
        ctx.fill();
      }

      if (baked) {
        const wheelDiameterPx = 0.62 * ppm;
        const wheelRadiusPx = 0.31 * ppm;
        const rearAxleX = baseBikeX - 0.64 * ppm;
        const frontAxleX = baseBikeX + 0.64 * ppm;
        const axleY = groundY - wheelRadiusPx;
        const wheelSpinRad = easedRoll * 26;

        // Draw Rear & Front Spoked Wheels
        const drawWheel = (wx: number, wy: number) => {
          ctx.save();
          ctx.translate(wx, wy);
          ctx.rotate(wheelSpinRad);
          ctx.drawImage(
            baked.wheelCanvas,
            -wheelDiameterPx * 0.5,
            -wheelDiameterPx * 0.5,
            wheelDiameterPx,
            wheelDiameterPx
          );
          ctx.restore();
        };
        drawWheel(rearAxleX, axleY);
        drawWheel(frontAxleX, axleY);

        // Draw Honda CG 125 Chassis
        const chassisCenterX = baseBikeX;
        const chassisCenterY = groundY - 0.58 * ppm + idleBuzzY + (typeof revSquatPx === 'number' && exitElapsed < 0.22 ? revSquatPx : 0);
        const chassisW = 2.22 * ppm;
        const chassisH = chassisW * (baked.chassisCanvas.height / baked.chassisCanvas.width);

        ctx.save();
        ctx.translate(chassisCenterX, chassisCenterY);
        ctx.rotate(chassisTiltRad);
        ctx.drawImage(
          baked.chassisCanvas,
          -chassisW * 0.533,
          -chassisH * 0.609,
          chassisW,
          chassisH
        );

        // Headlight warm beam glow (idle subtle glow + bright flash when tapped or exiting)
        if (isTapped || isExiting) {
          const hlX = 0.59 * ppm;
          const hlY = -0.42 * ppm;
          const beamAlpha = isExiting ? 0.34 : 0.42;
          const grad = ctx.createLinearGradient(hlX, hlY, hlX + 2.3 * ppm, hlY + 0.25 * ppm);
          grad.addColorStop(0, `rgba(255, 238, 178, ${beamAlpha})`);
          grad.addColorStop(1, 'rgba(255, 224, 130, 0)');
          ctx.beginPath();
          ctx.moveTo(hlX, hlY);
          ctx.lineTo(hlX + 2.3 * ppm, hlY - 0.36 * ppm);
          ctx.lineTo(hlX + 2.3 * ppm, hlY + 0.52 * ppm);
          ctx.closePath();
          ctx.fillStyle = grad;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(hlX, hlY, 0.08 * ppm, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255, 248, 214, 0.88)';
          ctx.fill();
        }
        ctx.restore();

        // Draw Curly-Haired Rider seated cleanly on CG 125 seat with subtle breathing motion
        const breathY = Math.sin(t * 2.4) * 1.4;
        const headNodRad = Math.sin(t * 1.35) * 0.014;
        const seatLocalX = CG125_ANCHORS.seat.x + DEFAULT_RIDER_ALIGNMENT.riderOffsetX;
        const seatLocalY = CG125_ANCHORS.seat.y + DEFAULT_RIDER_ALIGNMENT.riderOffsetY;
        const riderX = chassisCenterX + seatLocalX * ppm;
        const riderY = chassisCenterY - seatLocalY * ppm + breathY;
        const riderSize = 1.92 * ppm;

        ctx.save();
        ctx.translate(riderX, riderY);
        ctx.rotate(chassisTiltRad + headNodRad - (DEFAULT_RIDER_ALIGNMENT.riderAngleDeg * Math.PI) / 180);
        ctx.drawImage(
          baked.riderCanvas,
          -riderSize * 0.355,
          -riderSize * 0.585,
          riderSize,
          riderSize
        );
        ctx.restore();
      }
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const handleBikeClick = () => {
    if (exitAnimating) return;
    tapBoostUntilRef.current = performance.now() + 520;
    smokeQueueBurstRef.current = 5;
    setEasterBubble(true);
    if (bubbleTimerRef.current !== null) clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = setTimeout(() => setEasterBubble(false), 2100);
    onBikeTap();
  };

  return (
    <div className="absolute inset-0 overflow-hidden bg-[#120e0b]">
      {/* Clean Image A Garage Interior anchored bottom-center so concrete floor & right shutter door stay framed */}
      <img
        src={getPreloadedAssetUrl(GARAGE_IMAGE_A_URL)}
        alt="گاراژ هوندا ۱۲۵"
        decoding="sync"
        loading="eager"
        draggable={false}
        className="h-full w-full object-cover object-bottom select-none pointer-events-none"
      />

      {/* Subtle warm ambient vignette around far edges */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 54% 58%, rgba(0,0,0,0) 44%, rgba(8,8,10,0.46) 100%)',
        }}
      />

      {/* Live 60fps Idle Rider, Honda CG 125, Dust Motes, Kettle Steam & Exhaust Canvas */}
      <canvas
        ref={canvasRef}
        className="pointer-events-none absolute inset-0 h-full w-full"
      />

      {/* Interactive Bike Tap Zone (Easter egg: throttle blip + headlight flash + smoke + speech bubble) */}
      {!exitAnimating && (
        <button
          type="button"
          data-testid="garage-hero-bike-btn"
          aria-label="تست گاز موتور در گاراژ"
          onClick={handleBikeClick}
          className="absolute left-[48%] bottom-[21%] -translate-x-1/2 h-[34%] w-[24%] min-w-[160px] max-w-[300px] cursor-pointer bg-transparent border-0 outline-none"
          style={{ WebkitTapHighlightColor: 'transparent' }}
        >
          {easterBubble && (
            <span
              dir="rtl"
              data-testid="garage-easter-bubble"
              className="pointer-events-none absolute -top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-xl border border-[#f59e0b]/75 bg-[#12161c]/95 px-3 py-1 text-xs font-extrabold text-[#fef3c7] shadow-xl"
            >
              آماده‌ای حاجی؟ بزن بریم!
            </span>
          )}
        </button>
      )}

      {/* Golden Sunlight Bloom Wipe as bike crosses right shutter door during exit */}
      {exitAnimating && (
        <div
          aria-hidden="true"
          className="garage-sun-wipe pointer-events-none fixed inset-0 z-30"
        />
      )}
    </div>
  );
};
