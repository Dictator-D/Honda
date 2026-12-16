import React from 'react';
import { getPreloadedAssetUrl } from '../engine/assetPreloader';

interface CockpitHudProps {
  speedKmh: number;
  distanceMeters: number;
  fuel: number; // 0..100
  isLowFuel: boolean;
  outOfFuel: boolean;
}

/**
 * Realistic Honda CG 125 Bottom-Center Cockpit Instrument Cluster:
 * - Dead-center round chrome speedometer (`/assets/hud/speedometer-dial.png`, baked static needle removed)
 * - Single smoothly damped live rotating orange-red analog needle calibrated 0..140 km/h (-122° .. +122°)
 * - Reactive green Neutral (`N`) lamp glow when stopped
 * - Live mechanical rolling distance odometer readout inside the trip window
 * - OEM-matched brushed-chrome curved Fuel Arc Gauge seamlessly docked behind the right rim of the
 *   speedometer with live rotating fuel needle and pulsing low-fuel warning glow
 */
export const CockpitHud: React.FC<CockpitHudProps> = ({
  speedKmh,
  distanceMeters,
  fuel,
  isLowFuel,
  outOfFuel,
}) => {
  const clampedSpeed = Math.max(0, Math.min(140, speedKmh));
  // Calibrated exactly to the uploaded speedometer dial ticks: 0 km/h = -122°, 70 km/h = 0°, 140 km/h = +122°
  const speedNeedleDeg = -122 + (clampedSpeed / 140) * 244;

  const clampedFuel = Math.max(0, Math.min(100, fuel));
  // Curved right-rim fuel arc: E (0%) at +38° (bottom-right), F (100%) at -38° (top-right)
  const fuelNeedleDeg = 38 - (clampedFuel / 100) * 76;

  const isNeutral = clampedSpeed < 1.5;
  const flooredMeters = Math.max(0, Math.min(9999, Math.floor(distanceMeters)));
  const odoDigits = String(flooredMeters).padStart(4, '0');
  const odoTenths = String(Math.floor((Math.max(0, distanceMeters) * 10) % 10));

  return (
    <div
      data-testid="honda-cockpit-hud"
      dir="ltr"
      className="pointer-events-none fixed bottom-0.5 sm:bottom-1.5 left-1/2 z-20 flex -translate-x-1/2 items-end select-none"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="relative flex items-end">
        {/* PRIMARY ROUND CHROME HONDA SPEEDOMETER (z-10 so auxiliary fuel pod tucks seamlessly into its chrome rim) */}
        <div
          className="relative z-10 h-[84px] w-[81px] sm:h-[104px] sm:w-[100px] md:h-[118px] md:w-[114px] [@media(max-height:460px)]:h-[84px] [@media(max-height:460px)]:w-[81px] shrink-0"
          style={{
            filter: 'drop-shadow(0 8px 18px rgba(0, 0, 0, 0.68))',
          }}
        >
          <img
            src={getPreloadedAssetUrl('/assets/hud/speedometer-dial.png')}
            alt="کیلومترشمار هوندا"
            decoding="sync"
            loading="eager"
            draggable={false}
            className="h-full w-full object-contain"
          />

          {/* Live Rolling Mechanical Distance Odometer cleanly fitted in lower trip window */}
          <div
            data-testid="cockpit-odometer"
            className="font-telemetry absolute left-1/2 flex -translate-x-1/2 items-center overflow-hidden rounded-[2px] border border-[#2a2824] bg-[#0f0f0e] px-[2px] py-[0.5px] shadow-[inset_0_1px_2px_rgba(0,0,0,0.95)]"
            style={{ top: '57.2%' }}
          >
            <span className="text-[6.5px] sm:text-[7.5px] md:text-[8.5px] [@media(max-height:460px)]:text-[6.5px] font-bold tracking-[0.06em] leading-none text-[#ebe7dc]">
              {odoDigits}
            </span>
            <span className="ml-[1px] rounded-[1px] bg-[#c73427] px-[1.5px] text-[6.5px] sm:text-[7.5px] md:text-[8.5px] [@media(max-height:460px)]:text-[6.5px] font-bold leading-none text-[#fff5ee]">
              {odoTenths}
            </span>
          </div>

          {/* Reactive Green Neutral (N) Lamp Glow when stopped */}
          <div
            data-testid="cockpit-neutral-lamp"
            className={`absolute rounded-full transition-opacity duration-200 ${
              isNeutral ? 'opacity-95' : 'opacity-10'
            }`}
            style={{
              left: '27.5%',
              top: '72.5%',
              width: '16%',
              height: '12%',
              background:
                'radial-gradient(circle, rgba(74,255,148,0.85) 0%, rgba(16,185,100,0.35) 58%, rgba(16,185,100,0) 100%)',
              mixBlendMode: 'screen',
            }}
          />

          {/* SINGLE LIVE SMOOTHLY DAMPED ORANGE-RED ANALOG NEEDLE */}
          <svg
            viewBox="0 0 100 104"
            className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="hondaNeedleGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ff6b2b" />
                <stop offset="55%" stopColor="#eb3d1c" />
                <stop offset="100%" stopColor="#a81d0e" />
              </linearGradient>
              <radialGradient id="hondaHubGrad" cx="38%" cy="32%" r="65%">
                <stop offset="0%" stopColor="#464442" />
                <stop offset="65%" stopColor="#1f1e1d" />
                <stop offset="100%" stopColor="#0f0e0d" />
              </radialGradient>
            </defs>

            {/* Rotating needle group pinned strictly to exact measured hub center (50.0, 48.45 in 100x104) */}
            <g
              data-testid="cockpit-speed-needle"
              style={{
                transformOrigin: '50px 48.45px',
                transform: `rotate(${speedNeedleDeg.toFixed(2)}deg)`,
                transition: 'transform 85ms linear',
              }}
            >
              {/* Soft cast drop-shadow under needle blade */}
              <polygon
                points="49.4,15.5 51.8,15.5 53.0,55.5 48.2,55.5"
                fill="rgba(0,0,0,0.48)"
                transform="translate(1.2, 1.4)"
              />
              {/* Crisp tapered orange-red Honda needle blade */}
              <polygon
                points="49.25,15.0 50.75,15.0 52.1,56.2 47.9,56.2"
                fill="url(#hondaNeedleGrad)"
              />
              {/* Specular centerline highlight */}
              <line
                x1="50"
                y1="16.5"
                x2="50"
                y2="46.5"
                stroke="rgba(255,220,185,0.52)"
                strokeWidth="0.65"
                strokeLinecap="round"
              />
            </g>

            {/* Matte black pivot hub cap matching original dial */}
            <circle cx="50" cy="48.45" r="5.1" fill="url(#hondaHubGrad)" stroke="#111010" strokeWidth="0.8" />
          </svg>
        </div>

        {/* OEM-MATCHED BRUSHED-CHROME CURVED FUEL ARC POD SEAMLESSLY DOCKED BEHIND RIGHT RIM */}
        <div
          data-testid="cockpit-fuel-gauge"
          className="relative z-0 -ml-4 sm:-ml-5 [@media(max-height:460px)]:-ml-4 mb-2 sm:mb-2.5 [@media(max-height:460px)]:mb-2 h-[60px] w-[52px] sm:h-[74px] sm:w-[64px] md:h-[82px] md:w-[70px] [@media(max-height:460px)]:h-[60px] [@media(max-height:460px)]:w-[52px] shrink-0"
          style={{
            filter: isLowFuel
              ? 'drop-shadow(0 0 11px rgba(239, 68, 68, 0.78)) drop-shadow(0 6px 12px rgba(0,0,0,0.68))'
              : 'drop-shadow(0 6px 12px rgba(0, 0, 0, 0.62))',
          }}
        >
          <svg viewBox="0 0 88 104" className="h-full w-full overflow-visible" aria-hidden="true">
            <defs>
              <linearGradient id="fuelChromeBezel" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#f3f5f6" />
                <stop offset="28%" stopColor="#9fa7ad" />
                <stop offset="56%" stopColor="#3c4246" />
                <stop offset="82%" stopColor="#d7dde2" />
                <stop offset="100%" stopColor="#5c646a" />
              </linearGradient>
              <linearGradient id="fuelDialFace" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#2c3133" />
                <stop offset="60%" stopColor="#1b1e1f" />
                <stop offset="100%" stopColor="#111314" />
              </linearGradient>
            </defs>

            {/* Solid OEM chrome auxiliary pod body tucked seamlessly behind the speedometer rim */}
            <path
              d="M 2,12 L 26,12 A 46,46 0 0,1 26,92 L 2,92 Z"
              fill="url(#fuelChromeBezel)"
              stroke="#141718"
              strokeWidth="1.8"
            />
            <path
              d="M 4,17 L 26,17 A 41,41 0 0,1 26,87 L 4,87 Z"
              fill="url(#fuelDialFace)"
              stroke="#6c757b"
              strokeWidth="0.9"
            />

            {/* Mint-cream scale arc (F to E) matching Honda speedometer phosphor ticks */}
            <path
              d="M 42,24 A 32,32 0 0,1 42,80"
              fill="none"
              stroke="#97c8a9"
              strokeWidth="1.8"
              strokeLinecap="round"
              opacity="0.78"
            />
            {/* Red low-fuel reserve arc at bottom */}
            <path
              d="M 56,67 A 32,32 0 0,1 42,80"
              fill="none"
              stroke={isLowFuel ? '#ff4438' : '#d63e32'}
              strokeWidth="3.4"
              strokeLinecap="round"
            />

            {/* F / 1/2 / E ticks & clean interior labels */}
            <line x1="42" y1="24" x2="48" y2="28" stroke="#e4f2e8" strokeWidth="1.9" />
            <line x1="59" y1="52" x2="66" y2="52" stroke="#c8dfd0" strokeWidth="1.7" />
            <line x1="42" y1="80" x2="48" y2="76" stroke="#ff5247" strokeWidth="2.1" />

            <text
              x="31"
              y="28"
              fill="#d9f0df"
              fontSize="9"
              fontWeight="800"
              fontFamily="JetBrains Mono, monospace"
            >
              F
            </text>
            <text
              x="31"
              y="81"
              fill="#ff5c50"
              fontSize="9"
              fontWeight="800"
              fontFamily="JetBrains Mono, monospace"
            >
              E
            </text>

            {/* Compact fuel pump icon + pulsing low-fuel warning glow */}
            <g transform="translate(36, 45.5)">
              {isLowFuel && (
                <circle
                  cx="5"
                  cy="6.5"
                  r="9"
                  fill="rgba(239,68,68,0.5)"
                  className="animate-pulse"
                />
              )}
              <rect
                x="1"
                y="1"
                width="7.5"
                height="10.5"
                rx="1.2"
                fill="none"
                stroke={isLowFuel || outOfFuel ? '#ff5247' : '#d7b57c'}
                strokeWidth="1.35"
              />
              <rect
                x="2.5"
                y="2.7"
                width="4.5"
                height="3.2"
                fill={isLowFuel || outOfFuel ? '#ff5247' : '#d7b57c'}
              />
              <path
                d="M 8.5,4 L 11,6 L 11,10.5"
                fill="none"
                stroke={isLowFuel || outOfFuel ? '#ff5247' : '#d7b57c'}
                strokeWidth="1.25"
                strokeLinecap="round"
              />
            </g>

            {/* Live rotating orange-red fuel needle pivoting cleanly inside the dark dial face */}
            <g
              data-testid="cockpit-fuel-needle"
              style={{
                transformOrigin: '24px 52px',
                transform: `rotate(${fuelNeedleDeg.toFixed(1)}deg)`,
                transition: 'transform 140ms ease-out',
              }}
            >
              <polygon points="24,50.5 60,51.4 60,52.6 24,53.5" fill="#f04724" />
              <circle cx="24" cy="52" r="3.6" fill="#232526" stroke="#858e94" strokeWidth="0.9" />
            </g>
          </svg>
        </div>
      </div>
    </div>
  );
};
