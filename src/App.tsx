import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  Flag,
  Fuel,
  Home,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  Star,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import {
  DEFAULT_ALIGNMENT,
  DEFAULT_RIDER_ALIGNMENT,
  DEFAULT_TUNING,
} from './config/tuning';
import { getPreloadedAssetUrl, preloadAllUiAssets } from './engine/assetPreloader';
import { FollowCamera } from './engine/camera';
import {
  GarageGameSettings,
  GarageSaveData,
  LAUNCH_COUNTDOWN_SECONDS,
  LivePhysicsSettings,
  UpgradePartId,
  buildEngineAudioProfileForUpgrade,
  computeEffectiveAudioVolumes,
  computeEffectivePhysicsTuning,
  computeStageClearBonusCoins,
  computeStuntBonusCoins,
  evaluateLaunchCountdownStep,
  formatPersianNumber,
  loadGarageSave,
  purchaseUpgrade,
  resetPhysicsAndSettingsPreservingEconomy,
  saveGarageSave,
} from './engine/garageStore';
import { MusicManager, selectDesiredMusicTrack } from './engine/music';
import { ControlInput, MotorcyclePhysics } from './engine/physics';
import { MotorcycleRenderer } from './engine/renderer';
import { ActiveDialogueState, RiderVoiceManager, VICTORY_APPROACH_TRIGGER_X } from './engine/riderVoice';
import { SoundEffectsEngine } from './engine/sfx';
import { FINISH_X, START_X, TRACK_LENGTH_METERS, generateTestTrack, sampleTerrainHeight } from './engine/terrain';
import { CHECKPOINT_DISTANCES, WorldItemsSystem, computeStageStars } from './engine/worldItems';
import { CharacterCard } from './components/CharacterCard';
import { CockpitHud } from './components/CockpitHud';
import { DialogueBox } from './components/DialogueBox';
import { GarageHome, WorkshopTabId } from './components/GarageHome';
import { GarageWorkshop } from './components/GarageWorkshop';
import { LaunchCountdownOverlay } from './components/LaunchCountdownOverlay';
import { TouchControls, TouchInputState } from './components/TouchControls';
import { useTouchDevice } from './hooks/useTouchDevice';

type AppPhase =
  | 'PRELOADING'
  | 'GARAGE_HOME'
  | 'GARAGE_WORKSHOP'
  | 'GARAGE_EXIT_TRANSITION'
  | 'LAUNCH_COUNTDOWN'
  | 'PLAYING'
  | 'PAUSED'
  | 'VICTORY'
  | 'DEFEAT_CRASH'
  | 'DEFEAT_LAUNCH_TIMEOUT';

type BodyCompatState = 'title' | 'playing' | 'paused' | 'gameover';

interface HudTelemetry {
  speedKmh: number;
  fps: number;
  distanceMeters: number;
  sectionLabelFa: string;
  wheelieActive: boolean;
  wheelieType: 'rear' | 'front' | null;
  wheelieTime: number;
  wheelieDistance: number;
  bestWheelieTime: number;
  bestWheelieDistance: number;
  bestRearWheelieTime: number;
  bestRearWheelieDistance: number;
  bestFrontWheelieTime: number;
  bestFrontWheelieDistance: number;
  stuntToast: { kind: 'rear' | 'front'; distance: number; time: number } | null;
  topSpeedKmh: number;
  runTime: number;
  crashed: boolean;
  crashLabelFa: string;
  finished: boolean;
  fuel: number;
  isLowFuel: boolean;
  outOfFuel: boolean;
  runCoins: number;
  totalCoins: number;
  checkpointsPassed: number;
  checkpointToast: { labelFa: string; splitTimeSec: number } | null;
  repairToastActive: boolean;
}

interface RunBonusBreakdown {
  collectedCoins: number;
  clearBonus: number;
  stuntBonus: number;
  totalEarned: number;
}

const INITIAL_HUD: HudTelemetry = {
  speedKmh: 0,
  fps: 60,
  distanceMeters: 0,
  sectionLabelFa: 'خط شروع',
  wheelieActive: false,
  wheelieType: null,
  wheelieTime: 0,
  wheelieDistance: 0,
  bestWheelieTime: 0,
  bestWheelieDistance: 0,
  bestRearWheelieTime: 0,
  bestRearWheelieDistance: 0,
  bestFrontWheelieTime: 0,
  bestFrontWheelieDistance: 0,
  stuntToast: null,
  topSpeedKmh: 0,
  runTime: 0,
  crashed: false,
  crashLabelFa: '',
  finished: false,
  fuel: 100,
  isLowFuel: false,
  outOfFuel: false,
  runCoins: 0,
  totalCoins: 0,
  checkpointsPassed: 0,
  checkpointToast: null,
  repairToastActive: false,
};

const EMPTY_BONUS: RunBonusBreakdown = {
  collectedCoins: 0,
  clearBonus: 0,
  stuntBonus: 0,
  totalEarned: 0,
};

function formatRunClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe * 10) % 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function isAutostartMode(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('autostart') === '1';
}

function mapPhaseToBodyState(phase: AppPhase): BodyCompatState {
  switch (phase) {
    case 'PRELOADING':
    case 'GARAGE_HOME':
    case 'GARAGE_WORKSHOP':
      return 'title';
    case 'GARAGE_EXIT_TRANSITION':
    case 'LAUNCH_COUNTDOWN':
    case 'PLAYING':
      return 'playing';
    case 'PAUSED':
      return 'paused';
    case 'VICTORY':
    case 'DEFEAT_CRASH':
    case 'DEFEAT_LAUNCH_TIMEOUT':
      return 'gameover';
  }
}

export default function App() {
  const [assetsReady, setAssetsReady] = useState(false);
  const [preloadPct, setPreloadPct] = useState(0);
  const [save, setSave] = useState<GarageSaveData>(() => loadGarageSave());
  const [appPhase, setAppPhase] = useState<AppPhase>(() =>
    isAutostartMode() ? 'PLAYING' : 'GARAGE_HOME'
  );
  const [workshopTab, setWorkshopTab] = useState<WorkshopTabId>('upgrades');
  const [exitSubPhase, setExitSubPhase] = useState<'none' | 'inside' | 'ramp'>('none');
  const [sunWipeActive, setSunWipeActive] = useState(false);

  const [launchTimer, setLaunchTimer] = useState(LAUNCH_COUNTDOWN_SECONDS);
  const [showGoFlash, setShowGoFlash] = useState(false);
  const [launchTimeoutModalReady, setLaunchTimeoutModalReady] = useState(false);
  const [lastRunBonus, setLastRunBonus] = useState<RunBonusBreakdown>(EMPTY_BONUS);

  const [hud, setHud] = useState<HudTelemetry>(() => ({
    ...INITIAL_HUD,
    totalCoins: loadGarageSave().coins,
  }));
  const [activeDialogue, setActiveDialogue] = useState<ActiveDialogueState | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nextStageNotice, setNextStageNotice] = useState(false);
  const [isPortrait, setIsPortrait] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );
  const [portraitDismissed, setPortraitDismissed] = useState(false);
  const isTouchDevice = useTouchDevice();

  // Refs shared with isolated 60fps simulation loop
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const physicsRef = useRef<MotorcyclePhysics | null>(null);
  const worldItemsRef = useRef<WorldItemsSystem | null>(null);
  const cameraRef = useRef<FollowCamera | null>(null);
  const rendererRef = useRef<MotorcycleRenderer | null>(null);
  const sfxRef = useRef<SoundEffectsEngine | null>(null);
  const voiceRef = useRef<RiderVoiceManager | null>(null);
  const musicRef = useRef<MusicManager | null>(null);

  const saveRef = useRef<GarageSaveData>(save);
  const appPhaseRef = useRef<AppPhase>(appPhase);
  const exitSubPhaseRef = useRef<'none' | 'inside' | 'ramp'>(exitSubPhase);
  const exitTimerRef = useRef(0);
  const launchTimerRef = useRef(LAUNCH_COUNTDOWN_SECONDS);
  const launchImpatientTriggeredRef = useRef(false);
  const runBankedRef = useRef(false);
  const lastRunBonusRef = useRef<RunBonusBreakdown>(EMPTY_BONUS);

  const crashVoiceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slamImpactTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sunWipeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timeoutModalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stuntToastRef = useRef<{ kind: 'rear' | 'front'; distance: number; time: number; until: number } | null>(null);
  const gameOverDelayRef = useRef<number>(-1);
  const finishLockRef = useRef<{ x: number; y: number } | null>(null);
  const victoryApproachTriggeredRef = useRef<boolean>(false);

  const keysRef = useRef<Set<string>>(new Set());
  const touchRef = useRef<TouchInputState>({
    leanBack: false,
    leanForward: false,
    brake: false,
    throttle: false,
  });

  const unlockAllAudio = useCallback(() => {
    sfxRef.current?.unlock();
    voiceRef.current?.unlock();
    musicRef.current?.unlock();
  }, []);

  const triggerHaptic = useCallback((pattern: number | number[]) => {
    if (!saveRef.current.settings.haptics) return;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch {
      // Ignore vibration errors in restricted browser contexts
    }
  }, []);

  const clearScheduledTimers = useCallback(() => {
    if (crashVoiceTimerRef.current !== null) {
      clearTimeout(crashVoiceTimerRef.current);
      crashVoiceTimerRef.current = null;
    }
    if (slamImpactTimerRef.current !== null) {
      clearTimeout(slamImpactTimerRef.current);
      slamImpactTimerRef.current = null;
    }
    if (sunWipeTimerRef.current !== null) {
      clearTimeout(sunWipeTimerRef.current);
      sunWipeTimerRef.current = null;
    }
    if (goFlashTimerRef.current !== null) {
      clearTimeout(goFlashTimerRef.current);
      goFlashTimerRef.current = null;
    }
    if (timeoutModalTimerRef.current !== null) {
      clearTimeout(timeoutModalTimerRef.current);
      timeoutModalTimerRef.current = null;
    }
  }, []);

  const applySaveToEngineSystems = useCallback((nextSave: GarageSaveData) => {
    saveRef.current = nextSave;

    const effectiveTuning = computeEffectivePhysicsTuning(nextSave);
    physicsRef.current?.applyTuning(effectiveTuning);
    physicsRef.current?.setSuspensionLevel(nextSave.upgrades.suspension);

    const exhaustProfile = buildEngineAudioProfileForUpgrade(nextSave.upgrades.exhaust);
    sfxRef.current?.setProfile(exhaustProfile);

    const vols = computeEffectiveAudioVolumes(nextSave.settings);
    sfxRef.current?.setVolume(vols.sfx);
    sfxRef.current?.setMuted(vols.muted);
    musicRef.current?.setChannelVolume('music', vols.music);
    musicRef.current?.setMuted(vols.muted);
    voiceRef.current?.setVolume(vols.voice);
    voiceRef.current?.setMuted(vols.muted);

    worldItemsRef.current?.setTotalCoins(nextSave.coins);
  }, []);

  const commitSave = useCallback(
    (next: GarageSaveData): GarageSaveData => {
      const validated = saveGarageSave(next);
      setSave(validated);
      applySaveToEngineSystems(validated);
      setHud((prev) => ({
        ...prev,
        totalCoins: validated.coins,
      }));
      return validated;
    },
    [applySaveToEngineSystems]
  );

  const bankCurrentRunCoins = useCallback(
    (params: {
      finished: boolean;
      runTime: number;
      bestRearWheelieDist: number;
      bestFrontWheelieDist: number;
    }): RunBonusBreakdown => {
      if (runBankedRef.current) {
        return lastRunBonusRef.current;
      }
      runBankedRef.current = true;

      const worldItems = worldItemsRef.current;
      const collectedCoins = worldItems?.getRunCoins() ?? 0;
      const bestWheelie = Math.max(params.bestRearWheelieDist, params.bestFrontWheelieDist);
      const stars = params.finished
        ? computeStageStars({
            finished: true,
            runTime: params.runTime,
            runCoins: collectedCoins,
            bestWheelieDistance: bestWheelie,
          })
        : 0;
      const clearBonus = params.finished ? computeStageClearBonusCoins(stars) : 0;
      const stuntBonus = computeStuntBonusCoins(
        params.bestRearWheelieDist,
        params.bestFrontWheelieDist
      );
      const totalEarned = collectedCoins + clearBonus + stuntBonus;
      const breakdown: RunBonusBreakdown = {
        collectedCoins,
        clearBonus,
        stuntBonus,
        totalEarned,
      };
      lastRunBonusRef.current = breakdown;
      setLastRunBonus(breakdown);

      const cur = saveRef.current;
      const runMs = Math.round(params.runTime * 1000);
      const nextBestTime =
        params.finished && runMs > 1000
          ? cur.bestStage1TimeMs === null
            ? runMs
            : Math.min(cur.bestStage1TimeMs, runMs)
          : cur.bestStage1TimeMs;
      const nextBestWheelie = Math.max(cur.bestWheelieMeters, Math.round(bestWheelie));

      commitSave({
        ...cur,
        coins: cur.coins + totalEarned,
        bestStage1TimeMs: nextBestTime,
        bestWheelieMeters: nextBestWheelie,
      });

      return breakdown;
    },
    [commitSave]
  );

  const setPhase = useCallback((next: AppPhase) => {
    appPhaseRef.current = next;
    setAppPhase(next);
  }, []);

  const setSubPhase = useCallback((next: 'none' | 'inside' | 'ramp') => {
    exitSubPhaseRef.current = next;
    setExitSubPhase(next);
  }, []);

  // Sync body dataset attributes & engine audio state with AppPhase
  useEffect(() => {
    appPhaseRef.current = appPhase;
    const effectivePhase: AppPhase = assetsReady ? appPhase : 'PRELOADING';
    document.body.dataset.state = mapPhaseToBodyState(effectivePhase);
    document.body.dataset.garageState = effectivePhase;

    const engineShouldRun =
      effectivePhase === 'PLAYING' ||
      effectivePhase === 'LAUNCH_COUNTDOWN' ||
      (effectivePhase === 'GARAGE_EXIT_TRANSITION' && exitSubPhase === 'ramp');
    sfxRef.current?.setEngineActive(engineShouldRun);
    sfxRef.current?.setEngineGainScale(
      effectivePhase === 'LAUNCH_COUNTDOWN' ? 0.36 : 1.0
    );

    if (
      effectivePhase === 'GARAGE_HOME' ||
      effectivePhase === 'GARAGE_WORKSHOP' ||
      effectivePhase === 'PAUSED'
    ) {
      musicRef.current?.setTrack('lobby', 0.8);
    }
  }, [appPhase, assetsReady, exitSubPhase]);

  // Portrait orientation detection
  useEffect(() => {
    const checkOrientation = () => {
      const portrait = window.innerHeight > window.innerWidth;
      setIsPortrait(portrait);
      if (!portrait) {
        setPortraitDismissed(false);
      }
      rendererRef.current?.resize();
    };
    checkOrientation();
    window.addEventListener('resize', checkOrientation);
    window.addEventListener('orientationchange', checkOrientation);
    return () => {
      window.removeEventListener('resize', checkOrientation);
      window.removeEventListener('orientationchange', checkOrientation);
    };
  }, []);

  // Fullscreen state tracking
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      rendererRef.current?.resize();
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const clearAllInputs = useCallback(() => {
    keysRef.current.clear();
    touchRef.current = {
      leanBack: false,
      leanForward: false,
      brake: false,
      throttle: false,
    };
  }, []);

  const prepareWorldForExitRamp = useCallback(
    (spawnX: number) => {
      const physics = physicsRef.current;
      const worldItems = worldItemsRef.current;
      const camera = cameraRef.current;
      const renderer = rendererRef.current;
      if (!physics) return;

      runBankedRef.current = false;
      lastRunBonusRef.current = EMPTY_BONUS;
      setLastRunBonus(EMPTY_BONUS);
      stuntToastRef.current = null;
      gameOverDelayRef.current = -1;
      finishLockRef.current = null;
      victoryApproachTriggeredRef.current = false;
      launchImpatientTriggeredRef.current = false;
      setLaunchTimeoutModalReady(false);
      setShowGoFlash(false);
      setNextStageNotice(false);

      physics.setBackstopEnabled(false);
      physics.reset(spawnX);
      worldItems?.reset();
      worldItems?.setTotalCoins(saveRef.current.coins);
      renderer?.setHeadlightLit(true);
      renderer?.clearDust();
      renderer?.clearCrashVisuals();
      renderer?.clearPopups();
      voiceRef.current?.setVictoryApproachLocked(false);

      const snap = physics.getSnapshot();
      const vp = renderer?.getViewportSize() ?? {
        width: window.innerWidth,
        height: window.innerHeight,
      };
      const effectiveTuning = computeEffectivePhysicsTuning(saveRef.current);
      camera?.snapTo(
        START_X + 0.5,
        snap.chassisPos.y,
        vp.width,
        vp.height,
        false,
        effectiveTuning
      );

      setHud((prev) => ({
        ...INITIAL_HUD,
        fps: prev.fps,
        totalCoins: saveRef.current.coins,
      }));
    },
    []
  );

  // Screen 1 Primary CTA ("شروع رانندگی") -> Full Cinematic Garage-Exit Sequence
  const handleStartFromGarage = useCallback(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    clearScheduledTimers();
    unlockAllAudio();
    clearAllInputs();
    triggerHaptic([18]);

    prepareWorldForExitRamp(START_X - 3.35);
    voiceRef.current?.stop();
    musicRef.current?.resetForRetry('cruise');
    sfxRef.current?.playKickstartRev();
    voiceRef.current?.trigger('launch');

    exitTimerRef.current = 0;
    setSubPhase('inside');
    setSunWipeActive(false);
    setPhase('GARAGE_EXIT_TRANSITION');

    sunWipeTimerRef.current = setTimeout(() => {
      setSunWipeActive(true);
    }, 450);
  }, [
    clearAllInputs,
    clearScheduledTimers,
    prepareWorldForExitRamp,
    setPhase,
    setSubPhase,
    triggerHaptic,
    unlockAllAudio,
  ]);

  // Fast Retry from Stage 1, Pause, Crash, Victory, or Timeout Defeat
  const handleRetryRun = useCallback(() => {
    const physics = physicsRef.current;
    if (!physics) return;

    // Bank any collected coins cleanly if player resets mid-run
    const snapBefore = physics.getSnapshot();
    if (!runBankedRef.current && (worldItemsRef.current?.getRunCoins() ?? 0) > 0) {
      bankCurrentRunCoins({
        finished: snapBefore.finished,
        runTime: snapBefore.runTime,
        bestRearWheelieDist: snapBefore.bestRearWheelieDistance,
        bestFrontWheelieDist: snapBefore.bestFrontWheelieDistance,
      });
    }

    (document.activeElement as HTMLElement | null)?.blur();
    clearScheduledTimers();
    unlockAllAudio();
    clearAllInputs();
    voiceRef.current?.stop();
    musicRef.current?.resetForRetry('cruise');

    if (isAutostartMode()) {
      prepareWorldForExitRamp(START_X);
      physics.setBackstopEnabled(true);
      physics.zeroRunClockForLaunch();
      setSubPhase('none');
      setSunWipeActive(false);
      setPhase('PLAYING');
      voiceRef.current?.trigger('launch');
      return;
    }

    // Crisp exterior ramp rollout directly into 3.0s Launch Countdown
    prepareWorldForExitRamp(START_X - 3.35);
    sfxRef.current?.playKickstartRev();
    exitTimerRef.current = 0;
    setSubPhase('ramp');
    setSunWipeActive(false);
    setPhase('GARAGE_EXIT_TRANSITION');
  }, [
    bankCurrentRunCoins,
    clearAllInputs,
    clearScheduledTimers,
    prepareWorldForExitRamp,
    setPhase,
    setSubPhase,
    unlockAllAudio,
  ]);

  const handleReturnToGarage = useCallback(() => {
    const physics = physicsRef.current;
    if (physics && !runBankedRef.current) {
      const snap = physics.getSnapshot();
      if (snap.finished || (worldItemsRef.current?.getRunCoins() ?? 0) > 0) {
        bankCurrentRunCoins({
          finished: snap.finished,
          runTime: snap.runTime,
          bestRearWheelieDist: snap.bestRearWheelieDistance,
          bestFrontWheelieDist: snap.bestFrontWheelieDistance,
        });
      }
    }

    clearScheduledTimers();
    clearAllInputs();
    sfxRef.current?.setEngineActive(false);
    voiceRef.current?.stop();
    musicRef.current?.setTrack('lobby', 0.7);
    rendererRef.current?.setHeadlightLit(true);
    setSubPhase('none');
    setSunWipeActive(false);
    setShowGoFlash(false);
    setLaunchTimeoutModalReady(false);
    setPhase('GARAGE_HOME');
  }, [
    bankCurrentRunCoins,
    clearAllInputs,
    clearScheduledTimers,
    setPhase,
    setSubPhase,
  ]);

  const handleTogglePause = useCallback(() => {
    setAppPhase((prev) => {
      if (prev === 'PLAYING') {
        clearAllInputs();
        appPhaseRef.current = 'PAUSED';
        musicRef.current?.setTrack('lobby', 0.7);
        return 'PAUSED';
      }
      if (prev === 'PAUSED') {
        unlockAllAudio();
        appPhaseRef.current = 'PLAYING';
        return 'PLAYING';
      }
      return prev;
    });
  }, [clearAllInputs, unlockAllAudio]);

  const handleToggleMute = useCallback(() => {
    unlockAllAudio();
    const cur = saveRef.current;
    commitSave({
      ...cur,
      settings: {
        ...cur.settings,
        muted: !cur.settings.muted,
      },
    });
  }, [commitSave, unlockAllAudio]);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        try {
          const orientation = screen.orientation as unknown as {
            lock?: (mode: string) => Promise<void>;
          };
          if (orientation && typeof orientation.lock === 'function') {
            await orientation.lock('landscape');
          }
        } catch {
          // Safely ignore orientation lock errors
        }
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Safely ignore fullscreen rejection in sandboxed iframes
    }
  }, []);

  const handleTouchChange = useCallback(
    (state: TouchInputState) => {
      unlockAllAudio();
      touchRef.current = state;
    },
    [unlockAllAudio]
  );

  // Garage Home & Workshop handlers
  const handleOpenWorkshop = useCallback(
    (tab: WorkshopTabId) => {
      unlockAllAudio();
      sfxRef.current?.playUiClick();
      setWorkshopTab(tab);
      setPhase('GARAGE_WORKSHOP');
    },
    [setPhase, unlockAllAudio]
  );

  const handleCloseWorkshop = useCallback(() => {
    unlockAllAudio();
    sfxRef.current?.playUiClick();
    setPhase('GARAGE_HOME');
  }, [setPhase, unlockAllAudio]);

  const handleUpdatePlayerName = useCallback(
    (playerName: string) => {
      commitSave({
        ...saveRef.current,
        playerName,
      });
    },
    [commitSave]
  );

  const handleBikeTap = useCallback(() => {
    unlockAllAudio();
    sfxRef.current?.playThrottleBlip();
    voiceRef.current?.triggerBannerLine('launch', 'آماده‌ای حاجی؟ بزن بریم!', 2400);
  }, [unlockAllAudio]);

  const handlePurchaseUpgrade = useCallback(
    (part: UpgradePartId) => {
      unlockAllAudio();
      const res = purchaseUpgrade(saveRef.current, part);
      if (res.ok) {
        sfxRef.current?.playWrenchUpgrade();
        triggerHaptic([16]);
        commitSave(res.nextSave);
        return { ok: true, cost: res.cost };
      }
      sfxRef.current?.playErrorBuzz();
      return { ok: false, cost: res.cost, reason: res.reason };
    },
    [commitSave, triggerHaptic, unlockAllAudio]
  );

  const handleUpdateLivePhysics = useCallback(
    (livePhysics: LivePhysicsSettings) => {
      commitSave({
        ...saveRef.current,
        livePhysics,
      });
    },
    [commitSave]
  );

  const handleUpdateSettings = useCallback(
    (settings: GarageGameSettings) => {
      commitSave({
        ...saveRef.current,
        settings,
      });
    },
    [commitSave]
  );

  const handleSaveExplicit = useCallback(() => {
    unlockAllAudio();
    sfxRef.current?.playUiClick();
    commitSave(saveRef.current);
  }, [commitSave, unlockAllAudio]);

  const handleResetDefaults = useCallback(() => {
    unlockAllAudio();
    sfxRef.current?.playUiClick();
    commitSave(resetPhysicsAndSettingsPreservingEconomy(saveRef.current));
  }, [commitSave, unlockAllAudio]);

  // Unified Keyboard Input Hub
  useEffect(() => {
    const preventKeys = new Set([
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Space',
      ' ',
    ]);

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');

      if (!isTyping && (preventKeys.has(e.code) || preventKeys.has(e.key))) {
        e.preventDefault();
      }
      if (e.repeat || isTyping) return;

      const phase = appPhaseRef.current;

      if (phase === 'GARAGE_HOME' && e.code === 'Enter') {
        handleStartFromGarage();
        return;
      }

      if (phase === 'GARAGE_WORKSHOP' && e.code === 'Escape') {
        handleCloseWorkshop();
        return;
      }

      if (
        (phase === 'VICTORY' || phase === 'DEFEAT_CRASH') &&
        (e.code === 'KeyR' || e.code === 'Enter' || e.code === 'Space')
      ) {
        handleRetryRun();
        return;
      }

      if (
        phase === 'DEFEAT_LAUNCH_TIMEOUT' &&
        (e.code === 'KeyR' || (launchTimeoutModalReady && (e.code === 'Enter' || e.code === 'Space')))
      ) {
        handleRetryRun();
        return;
      }

      if (
        e.code === 'KeyR' &&
        (phase === 'PLAYING' || phase === 'PAUSED' || phase === 'LAUNCH_COUNTDOWN')
      ) {
        handleRetryRun();
        return;
      }

      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (phase === 'PLAYING' || phase === 'PAUSED') {
          handleTogglePause();
        }
        return;
      }

      if (e.code === 'KeyM') {
        handleToggleMute();
        return;
      }

      unlockAllAudio();
      keysRef.current.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    const onBlur = () => {
      clearAllInputs();
    };

    const onVisibility = () => {
      if (document.hidden) {
        clearAllInputs();
        sfxRef.current?.setEngineActive(false);
        musicRef.current?.setDucking('hidden', true, 0.01);
      } else {
        musicRef.current?.setDucking('hidden', false);
        const p = appPhaseRef.current;
        if (p === 'PLAYING' || p === 'LAUNCH_COUNTDOWN') {
          sfxRef.current?.setEngineActive(true);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    clearAllInputs,
    handleCloseWorkshop,
    handleRetryRun,
    handleStartFromGarage,
    handleToggleMute,
    handleTogglePause,
    launchTimeoutModalReady,
    unlockAllAudio,
  ]);

  // Isolated PixiJS v8 + Planck.js 60fps Engine Mount
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    let cancelled = false;
    let rafId = 0;

    const initialSave = saveRef.current;
    const initialTuning = computeEffectivePhysicsTuning(initialSave);
    const track = generateTestTrack();

    let initialSpawnX: number | undefined;
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search).get('spawnX');
      if (sp !== null) {
        const parsed = Number(sp);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= FINISH_X + 20) {
          initialSpawnX = parsed;
        }
      }
    }

    const physics = new MotorcyclePhysics(initialTuning, track, initialSpawnX);
    physics.setSuspensionLevel(initialSave.upgrades.suspension);
    physics.setBackstopEnabled(isAutostartMode());

    const worldItems = new WorldItemsSystem(track.points, {
      disablePersistence: true,
      initialTotalCoins: initialSave.coins,
    });
    const camera = new FollowCamera();
    const renderer = new MotorcycleRenderer(
      host,
      track,
      DEFAULT_ALIGNMENT,
      DEFAULT_RIDER_ALIGNMENT
    );
    const sfx = new SoundEffectsEngine();
    const music = new MusicManager();
    const voice = new RiderVoiceManager({
      onDialogueChange: (dialogue) => {
        if (!cancelled) {
          setActiveDialogue(dialogue);
        }
      },
      onVoiceAudioActiveChange: (speaking) => {
        if (!cancelled) {
          music.setDucking('voice', speaking, 0.28);
        }
      },
    });
    voice.preload();

    physicsRef.current = physics;
    worldItemsRef.current = worldItems;
    cameraRef.current = camera;
    rendererRef.current = renderer;
    sfxRef.current = sfx;
    voiceRef.current = voice;
    musicRef.current = music;

    applySaveToEngineSystems(initialSave);

    const resizeObserver = new ResizeObserver(() => {
      renderer.resize();
    });
    resizeObserver.observe(host);

    const buildControlInput = (phase: AppPhase): ControlInput => {
      if (phase !== 'PLAYING' && phase !== 'LAUNCH_COUNTDOWN') {
        return { throttle: 0, brake: 0, lean: 0, outOfFuel: false };
      }
      const keys = keysRef.current;
      const touch = touchRef.current;

      const throttle =
        keys.has('KeyW') || keys.has('ArrowUp') || keys.has('Space') || touch.throttle
          ? 1
          : 0;
      const brake =
        keys.has('KeyS') || keys.has('ArrowDown') || touch.brake ? 1 : 0;
      const leanBack =
        keys.has('KeyA') || keys.has('ArrowLeft') || touch.leanBack;
      const leanForward =
        keys.has('KeyD') || keys.has('ArrowRight') || touch.leanForward;

      let lean = 0;
      if (leanBack && !leanForward) lean = -1;
      else if (leanForward && !leanBack) lean = 1;

      return {
        throttle,
        brake,
        lean,
        outOfFuel: phase === 'PLAYING' ? worldItems.isOutOfFuel() : false,
      };
    };

    let autostartLaunchTimer: ReturnType<typeof setTimeout> | null = null;

    const startLoop = async () => {
      const [ok] = await Promise.all([
        renderer.init(),
        preloadAllUiAssets((loaded, total) => {
          if (!cancelled) {
            setPreloadPct(Math.round((loaded / Math.max(1, total)) * 100));
          }
        }),
      ]);
      if (!ok || cancelled) return;
      setPreloadPct(100);
      setAssetsReady(true);

      renderer.bindWorldItems(worldItems);

      const vp = renderer.getViewportSize();
      const initialSnap = physics.getSnapshot();
      camera.snapTo(
        initialSnap.chassisPos.x,
        initialSnap.chassisPos.y,
        vp.width,
        vp.height,
        false,
        initialTuning
      );
      // Paint initial WebGL frame once cleanly
      renderer.render(
        initialSnap,
        camera.update(
          {
            bikeX: initialSnap.chassisPos.x,
            bikeY: initialSnap.chassisPos.y,
            vx: 0,
            vy: 0,
            altitudeAboveTerrain: 0,
            viewportWidth: vp.width,
            viewportHeight: vp.height,
            titleMode: false,
          },
          initialTuning,
          0.016
        ),
        0,
        false
      );

      if (appPhaseRef.current === 'PLAYING') {
        autostartLaunchTimer = setTimeout(() => {
          if (!cancelled && appPhaseRef.current === 'PLAYING') {
            voice.trigger('launch');
          }
        }, 250);
      }

      let lastTime = performance.now();
      let fpsFrames = 0;
      let fpsAccum = 0;
      let currentFps = 60;
      let hudUpdateAccum = 0;
      let countdownUiAccum = 0;
      gameOverDelayRef.current = -1;
      finishLockRef.current = null;
      victoryApproachTriggeredRef.current = false;

      const pushHudSnapshot = (snapshot: ReturnType<MotorcyclePhysics['getSnapshot']>) => {
        const wHud = worldItems.getHudSnapshot();
        const nowMs = performance.now();
        if (stuntToastRef.current && nowMs > stuntToastRef.current.until) {
          stuntToastRef.current = null;
        }
        setHud({
          speedKmh: Math.round(snapshot.speedKmh),
          fps: currentFps,
          distanceMeters: snapshot.finished
            ? TRACK_LENGTH_METERS
            : Math.max(0, Math.min(TRACK_LENGTH_METERS, Math.floor(snapshot.distanceMeters))),
          sectionLabelFa: snapshot.sectionLabelFa,
          wheelieActive: snapshot.wheelieActive,
          wheelieType: snapshot.wheelieType,
          wheelieTime: snapshot.wheelieTime,
          wheelieDistance: snapshot.wheelieDistance,
          bestWheelieTime: snapshot.bestWheelieTime,
          bestWheelieDistance: snapshot.bestWheelieDistance,
          bestRearWheelieTime: snapshot.bestRearWheelieTime,
          bestRearWheelieDistance: snapshot.bestRearWheelieDistance,
          bestFrontWheelieTime: snapshot.bestFrontWheelieTime,
          bestFrontWheelieDistance: snapshot.bestFrontWheelieDistance,
          stuntToast: stuntToastRef.current
            ? {
                kind: stuntToastRef.current.kind,
                distance: stuntToastRef.current.distance,
                time: stuntToastRef.current.time,
              }
            : null,
          topSpeedKmh: Math.round(snapshot.topSpeedKmh),
          runTime: snapshot.runTime,
          crashed: snapshot.crashed,
          crashLabelFa: snapshot.crashOutcome?.labelFa ?? '',
          finished: snapshot.finished,
          fuel: wHud.fuel,
          isLowFuel: wHud.isLowFuel,
          outOfFuel: wHud.outOfFuel,
          runCoins: wHud.runCoins,
          totalCoins: wHud.totalCoins,
          checkpointsPassed: wHud.checkpointsPassed,
          checkpointToast: wHud.lastCheckpointToast,
          repairToastActive: wHud.repairToastActive,
        });
      };

      const frame = (now: number) => {
        if (cancelled) return;
        rafId = window.requestAnimationFrame(frame);

        const rawDt = Math.max(0.001, (now - lastTime) / 1000);
        lastTime = now;
        const clampedDt = Math.min(rawDt, 0.05);

        fpsFrames++;
        fpsAccum += rawDt;
        if (fpsAccum >= 0.4) {
          currentFps = Math.round(fpsFrames / fpsAccum);
          fpsFrames = 0;
          fpsAccum = 0;
        }

        const phase = appPhaseRef.current;

        // While inside Screen 1 or Screen 2 UI, skip background Stage 1 WebGL updates completely
        if (phase === 'GARAGE_HOME' || phase === 'GARAGE_WORKSHOP' || phase === 'PRELOADING') {
          return;
        }

        const activeTuning = computeEffectivePhysicsTuning(saveRef.current);

        // --- Cinematic Garage-Exit Transition (Inside Shutter -> Image D Exterior Bay Ramp) ---
        if (phase === 'GARAGE_EXIT_TRANSITION') {
          exitTimerRef.current += clampedDt;

          if (exitSubPhaseRef.current === 'inside') {
            if (exitTimerRef.current >= 0.85) {
              exitTimerRef.current = 0;
              setSubPhase('ramp');
              setTimeout(() => {
                if (!cancelled) setSunWipeActive(false);
              }, 380);
            }
            return;
          }

          // 'ramp' subphase: bike rolls out from inside doorway (START_X - 3.35) down ramp onto START_X
          const curSnap = physics.getSnapshot();
          const distToStart = START_X - curSnap.chassisPos.x;
          const rampInput: ControlInput = {
            throttle: distToStart > 0.55 ? 0.54 : distToStart > 0.12 && curSnap.chassisVel.x < 1.2 ? 0.25 : 0,
            brake: distToStart <= 0.55 && curSnap.chassisVel.x > 0.7 ? 0.48 : 0,
            lean: 0,
            outOfFuel: false,
          };
          const snapshot = physics.update(clampedDt, rampInput, false, 1);

          sfx.updateEngine(
            snapshot.wheelSpeedRatio,
            rampInput.throttle,
            rampInput.brake,
            0,
            clampedDt
          );

          const viewport = renderer.getViewportSize();
          const camState = camera.update(
            {
              bikeX: Math.max(START_X - 1.2, snapshot.chassisPos.x),
              bikeY: snapshot.chassisPos.y,
              vx: snapshot.chassisVel.x * 0.4,
              vy: 0,
              altitudeAboveTerrain: 0,
              groundYBelow: snapshot.groundYBelow,
              landingGroundY: snapshot.landingGroundY,
              airborne: false,
              crashMode: false,
              viewportWidth: viewport.width,
              viewportHeight: viewport.height,
              titleMode: false,
            },
            activeTuning,
            clampedDt
          );
          renderer.render(snapshot, camState, clampedDt, false);

          const reachedStartLine =
            (snapshot.chassisPos.x >= START_X - 0.14 && exitTimerRef.current >= 0.44) ||
            exitTimerRef.current >= 0.92;

          if (reachedStartLine) {
            physics.zeroRunClockForLaunch();
            physics.setBackstopEnabled(true);
            setSubPhase('none');
            launchTimerRef.current = LAUNCH_COUNTDOWN_SECONDS;
            countdownUiAccum = 0;
            launchImpatientTriggeredRef.current = false;
            setLaunchTimer(LAUNCH_COUNTDOWN_SECONDS);
            sfx.playCountdownBeep(3);
            setPhase('LAUNCH_COUNTDOWN');
            pushHudSnapshot(physics.getSnapshot());
          }
          return;
        }

        // --- Mandatory 3-Second Start-Line Launch Countdown or Active Gameplay ---
        const input = buildControlInput(phase);
        const isPlaying = phase === 'PLAYING';
        const isCountdown = phase === 'LAUNCH_COUNTDOWN';

        const effectiveTimeScale = isPlaying
          ? Math.min(worldItems.getTimeScale(), physics.getAirSlowMoScale())
          : 1;

        let snapshot = physics.getSnapshot();
        if (isPlaying || isCountdown) {
          snapshot = physics.update(clampedDt, input, isPlaying, effectiveTimeScale);
        }

        // Evaluate 3-second Launch Countdown tick
        if (isCountdown) {
          const prevWhole = Math.ceil(Math.max(0.01, launchTimerRef.current));
          const step = evaluateLaunchCountdownStep({
            launchTimer: launchTimerRef.current,
            dt: clampedDt,
            throttleActive: input.throttle > 0.15,
            bikeX: snapshot.chassisPos.x,
            forwardSpeedMs: snapshot.chassisVel.x,
          });
          launchTimerRef.current = step.nextTimer;

          if (step.status === 'launched') {
            physics.zeroRunClockForLaunch();
            sfx.setEngineGainScale(1.0);
            sfx.playLaunchWhistleChime();
            setShowGoFlash(true);
            if (goFlashTimerRef.current !== null) clearTimeout(goFlashTimerRef.current);
            goFlashTimerRef.current = setTimeout(() => {
              if (!cancelled) setShowGoFlash(false);
            }, 620);
            setPhase('PLAYING');
            pushHudSnapshot(physics.getSnapshot());
          } else if (step.status === 'timeout') {
            setLaunchTimer(0);
            clearAllInputs();
            sfx.setEngineActive(false);
            sfx.playStallTimeout();
            renderer.setHeadlightLit(false);
            renderer.spawnStallSmokePuff(snapshot);
            triggerHaptic([35, 45, 55]);
            voice.triggerBannerLine(
              'stallTimeout',
              'خوابت برد حاجی؟ دستت رو نذاشتی رو گاز و موتور خاموش شد!',
              4200
            );
            setLaunchTimeoutModalReady(false);
            setPhase('DEFEAT_LAUNCH_TIMEOUT');
            if (timeoutModalTimerRef.current !== null) {
              clearTimeout(timeoutModalTimerRef.current);
            }
            timeoutModalTimerRef.current = setTimeout(() => {
              if (!cancelled) {
                setLaunchTimeoutModalReady(true);
                sfx.playPanelSlamImpact(false);
              }
            }, 820);
          } else {
            const nextWhole = Math.ceil(Math.max(0.01, step.nextTimer));
            if (nextWhole < prevWhole && (nextWhole === 2 || nextWhole === 1)) {
              sfx.playCountdownBeep(nextWhole as 2 | 1);
            }
            if (
              step.nextTimer < 1.6 &&
              !launchImpatientTriggeredRef.current &&
              input.throttle <= 0.15
            ) {
              launchImpatientTriggeredRef.current = true;
              voice.trigger('launchImpatient');
            }
            countdownUiAccum += rawDt;
            if (countdownUiAccum >= 0.033 || nextWhole !== prevWhole) {
              countdownUiAccum = 0;
              setLaunchTimer(step.nextTimer);
            }
          }
        }

        // Fuel economy, pickups, checkpoints & finish easing (active strictly during PLAYING)
        const worldEv = worldItems.update({
          dt: phase === 'PAUSED' ? 0 : clampedDt * (snapshot.finished ? 1 : effectiveTimeScale),
          bikeX: snapshot.chassisPos.x,
          bikeY: snapshot.chassisPos.y,
          speedKmh: snapshot.speedKmh,
          throttle: isPlaying ? input.throttle : 0,
          runTime: snapshot.runTime,
          activeRun: isPlaying,
          crashed: snapshot.crashed,
          finished: snapshot.finished,
        });

        if (worldEv.coinsCollected > 0) {
          sfx.playCoinChime(worldEv.coinStreak);
          for (let i = 0; i < worldEv.coinPositions.length; i++) {
            const c = worldEv.coinPositions[i];
            renderer.spawnCoinSparks(c.x, c.y, c.value);
          }
        }
        if (worldEv.fuelRefilled) {
          sfx.playFuelRefill();
          sfx.setEngineActive(isPlaying);
        }
        if (worldEv.toolboxCollected) {
          sfx.playRepairWrench();
          renderer.triggerRepairVisuals();
        }
        if (worldEv.checkpointPassed) {
          sfx.playCheckpointChime();
        }
        if (worldEv.outOfFuelJustTriggered) {
          sfx.playFuelSputter();
          sfx.setEngineActive(false);
        }
        if (worldEv.outOfFuelStopped && isPlaying && gameOverDelayRef.current < 0) {
          gameOverDelayRef.current = 0.25;
        }
        if (worldEv.popups.length > 0) {
          renderer.spawnPopups(worldEv.popups);
        }

        if (physics.pendingDustEvents.length > 0) {
          renderer.spawnDustEvents(physics.pendingDustEvents);
          physics.pendingDustEvents.length = 0;
        }

        if (
          isPlaying &&
          !snapshot.crashed &&
          !snapshot.finished &&
          !victoryApproachTriggeredRef.current &&
          snapshot.frontWheelPos.x >= VICTORY_APPROACH_TRIGGER_X
        ) {
          victoryApproachTriggeredRef.current = true;
          physics.pendingVoiceEvents.length = 0;
          voice.setVictoryApproachLocked(true);
          voice.trigger('victory');
        }

        if (isPlaying && physics.pendingVoiceEvents.length > 0) {
          for (let i = 0; i < physics.pendingVoiceEvents.length; i++) {
            voice.trigger(physics.pendingVoiceEvents[i]);
          }
          physics.pendingVoiceEvents.length = 0;
        } else {
          physics.pendingVoiceEvents.length = 0;
        }

        if (physics.pendingStuntEvents.length > 0) {
          const popupsToSpawn = physics.pendingStuntEvents.map((ev) => {
            const label = ev.kind === 'front' ? 'تک‌چرخ جلو' : 'تک‌چرخ عقب';
            stuntToastRef.current = {
              kind: ev.kind,
              distance: ev.distance,
              time: ev.time,
              until: performance.now() + 2100,
            };
            return {
              x: ev.x,
              y: ev.y,
              text: `${label} · ${Math.round(ev.distance)}m`,
              color: ev.kind === 'front' ? 0x67e8f9 : 0xfbbf24,
              kind: 'stunt' as const,
            };
          });
          renderer.spawnPopups(popupsToSpawn);
          const lastEv = physics.pendingStuntEvents[physics.pendingStuntEvents.length - 1];
          sfx.playCoinChime(lastEv.kind === 'front' ? 4 : 2);
          physics.pendingStuntEvents.length = 0;
        }

        if (physics.pendingLandingImpact > 0) {
          if (
            physics.pendingLandingImpact > 0.35 &&
            !snapshot.crashed &&
            saveRef.current.settings.cameraShake
          ) {
            camera.addTrauma(physics.pendingLandingImpact * 0.22);
          }
          sfx.playLandingThud(physics.pendingLandingImpact);
          physics.pendingLandingImpact = 0;
        }

        if (physics.pendingCrashTriggered) {
          physics.pendingCrashTriggered = false;
          if (saveRef.current.settings.cameraShake) {
            camera.addTrauma(0.88);
          }
          triggerHaptic([45, 30, 60]);
          renderer.triggerCrashVisuals(snapshot.crashOutcome, snapshot);
          sfx.playCrash();
          music.triggerCrashDuck(1600);
          if (crashVoiceTimerRef.current !== null) {
            clearTimeout(crashVoiceTimerRef.current);
          }
          crashVoiceTimerRef.current = setTimeout(() => {
            if (!cancelled) {
              voice.trigger('crash');
            }
          }, 280);
          gameOverDelayRef.current = 1.95;
        }

        if (physics.pendingFinishTriggered) {
          physics.pendingFinishTriggered = false;
          const finishGroundY = sampleTerrainHeight(track.points, FINISH_X);
          finishLockRef.current = {
            x: FINISH_X + 1.1,
            y: finishGroundY + 2.02,
          };
          worldItems.triggerFinishSlowMo();
          sfx.playFinishChime();
          music.setTrack('victory', 0.65);
          voice.setVictoryApproachLocked(true);
          if (!victoryApproachTriggeredRef.current) {
            victoryApproachTriggeredRef.current = true;
            voice.trigger('victory');
          }
          gameOverDelayRef.current = 1.85;
        }

        // Smooth dynamic music state selection (Track A / B / C / D)
        const desiredTrack = selectDesiredMusicTrack({
          gameState: mapPhaseToBodyState(appPhaseRef.current),
          finished: snapshot.finished,
          crashed: snapshot.crashed,
          outOfFuel: worldItems.isOutOfFuel(),
          distanceMeters: snapshot.distanceMeters,
          speedKmh: snapshot.speedKmh,
          wheelieTime: snapshot.wheelieTime,
        });
        music.setTrack(desiredTrack, desiredTrack === 'victory' ? 0.65 : 1.15);

        if (gameOverDelayRef.current >= 0 && appPhaseRef.current === 'PLAYING') {
          gameOverDelayRef.current -= clampedDt;
          if (gameOverDelayRef.current <= 0) {
            gameOverDelayRef.current = -1;
            bankCurrentRunCoins({
              finished: snapshot.finished,
              runTime: snapshot.runTime,
              bestRearWheelieDist: snapshot.bestRearWheelieDistance,
              bestFrontWheelieDist: snapshot.bestFrontWheelieDistance,
            });
            pushHudSnapshot(snapshot);
            setPhase(snapshot.finished ? 'VICTORY' : 'DEFEAT_CRASH');
            if (slamImpactTimerRef.current !== null) {
              clearTimeout(slamImpactTimerRef.current);
            }
            slamImpactTimerRef.current = setTimeout(() => {
              if (!cancelled) {
                sfx.playPanelSlamImpact(snapshot.finished);
              }
            }, 135);
          }
        }

        // Update single-cylinder Honda CG 125 engine + braking gravel skid sound
        sfx.updateEngine(
          snapshot.wheelSpeedRatio,
          worldItems.isOutOfFuel() ? 0 : input.throttle,
          input.brake,
          snapshot.brakingSkidIntensity,
          clampedDt
        );

        const viewport = renderer.getViewportSize();
        const activeFinishLock = snapshot.finished ? finishLockRef.current : null;
        const cameraDt = activeFinishLock
          ? clampedDt
          : clampedDt * Math.max(0.68, effectiveTimeScale);
        const camState = camera.update(
          {
            bikeX: snapshot.chassisPos.x,
            bikeY: snapshot.chassisPos.y,
            vx: snapshot.chassisVel.x,
            vy: snapshot.chassisVel.y,
            altitudeAboveTerrain: snapshot.altitudeAboveTerrain,
            groundYBelow: snapshot.groundYBelow,
            landingGroundY: snapshot.landingGroundY,
            airborne: snapshot.airborne,
            crashMode: snapshot.crashed,
            detachedRiderX: snapshot.detachedRiderPos.x,
            detachedRiderY: snapshot.detachedRiderPos.y,
            finishLockX: activeFinishLock?.x,
            finishLockY: activeFinishLock?.y,
            viewportWidth: viewport.width,
            viewportHeight: viewport.height,
            titleMode: false,
          },
          activeTuning,
          cameraDt
        );

        renderer.render(
          snapshot,
          camState,
          phase === 'PAUSED' ? 0 : clampedDt * effectiveTimeScale,
          false
        );

        hudUpdateAccum += rawDt;
        if (hudUpdateAccum >= 0.07) {
          hudUpdateAccum = 0;
          pushHudSnapshot(snapshot);
        }
      };

      rafId = window.requestAnimationFrame(frame);
    };

    startLoop();

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      if (autostartLaunchTimer !== null) clearTimeout(autostartLaunchTimer);
      clearScheduledTimers();
      resizeObserver.disconnect();
      music.destroy();
      voice.destroy();
      sfx.destroy();
      renderer.destroy();
      physicsRef.current = null;
      worldItemsRef.current = null;
      cameraRef.current = null;
      rendererRef.current = null;
      sfxRef.current = null;
      voiceRef.current = null;
      musicRef.current = null;
    };
  }, [applySaveToEngineSystems, bankCurrentRunCoins, clearAllInputs, clearScheduledTimers, setPhase, setSubPhase, triggerHaptic]);

  const showRotateOverlay = isPortrait && !portraitDismissed;
  const progressPct = Math.max(0, Math.min(100, (hud.distanceMeters / TRACK_LENGTH_METERS) * 100));

  const showGarageHomeOverlay =
    assetsReady &&
    (appPhase === 'GARAGE_HOME' ||
      (appPhase === 'GARAGE_EXIT_TRANSITION' && exitSubPhase === 'inside'));
  const showWorkshopOverlay = assetsReady && appPhase === 'GARAGE_WORKSHOP';
  const showGameplayHud =
    assetsReady &&
    appPhase !== 'PRELOADING' &&
    appPhase !== 'GARAGE_HOME' &&
    appPhase !== 'GARAGE_WORKSHOP' &&
    !(appPhase === 'GARAGE_EXIT_TRANSITION' && exitSubPhase === 'inside');

  const utilityBtnClass =
    'flex items-center justify-center gap-1.5 rounded-md border border-[#c59b5f]/55 bg-gradient-to-b from-[#1d3942]/92 to-[#102329]/95 text-[#f4ede1] shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_3px_10px_rgba(0,0,0,0.45)] transition-all hover:border-[#e6be7a] hover:brightness-110 active:scale-95 whitespace-nowrap shrink-0';

  const shouldShakeViewport =
    assetsReady &&
    save.settings.cameraShake &&
    (appPhase === 'VICTORY' || appPhase === 'DEFEAT_CRASH');

  return (
    <div
      className={`relative h-full w-full overflow-hidden bg-[#191816] ${
        shouldShakeViewport ? 'screen-shake-impact' : ''
      }`}
    >
      {/* Isolated full-bleed PixiJS v8 WebGL Canvas mount */}
      <div
        ref={canvasHostRef}
        className="absolute inset-0 h-full w-full"
        aria-label="صحنه فیزیک موتورسیکلت"
      />

      {/* Strict Zero-Latency Startup Asset Preloader Gate */}
      {!assetsReady && (
        <div
          dir="rtl"
          data-testid="startup-preloader"
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#141719] px-6 text-center"
        >
          <div className="w-full max-w-xs rounded-xl border border-[#c59b5f]/45 bg-[#112026]/95 p-5 shadow-2xl">
            <div className="font-display text-xl font-bold tracking-wider text-[#fff5e4]" dir="ltr">
              CG 125
            </div>
            <p className="mt-1.5 text-xs font-semibold text-[#c59b5f]">
              در حال آماده‌سازی گاراژ و موتور هوندا...
            </p>
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#0a1317] border border-[#c59b5f]/30">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#d97724] to-[#fbbf24] transition-[width] duration-150"
                style={{ width: `${Math.max(8, preloadPct)}%` }}
              />
            </div>
            <div className="font-telemetry mt-2 text-[11px] font-bold text-[#9bb3ba]" dir="ltr">
              {preloadPct}%
            </div>
          </div>
        </div>
      )}

      {/* SCREEN 1: GARAGE HOME HUB (Image A + Grounded Live Bike + 3 Real Dock Buttons + Stat Card) */}
      {showGarageHomeOverlay && (
        <GarageHome
          save={save}
          isFullscreen={isFullscreen}
          exitAnimating={appPhase === 'GARAGE_EXIT_TRANSITION'}
          onStartDrive={handleStartFromGarage}
          onOpenWorkshop={handleOpenWorkshop}
          onToggleMute={handleToggleMute}
          onToggleFullscreen={handleToggleFullscreen}
          onUpdatePlayerName={handleUpdatePlayerName}
          onBikeTap={handleBikeTap}
        />
      )}

      {/* Golden Sun-Bloom Shutter Exit Transition Wipe */}
      {sunWipeActive && (
        <div
          aria-hidden="true"
          className="garage-sun-wipe pointer-events-none fixed inset-0 z-40"
        />
      )}

      {/* SCREEN 2: TUNING, LIVE PHYSICS & GAME SETTINGS WORKSHOP (Image C) */}
      {showWorkshopOverlay && (
        <GarageWorkshop
          save={save}
          initialTab={workshopTab}
          isFullscreen={isFullscreen}
          onClose={handleCloseWorkshop}
          onToggleMute={handleToggleMute}
          onToggleFullscreen={handleToggleFullscreen}
          onPurchaseUpgrade={handlePurchaseUpgrade}
          onUpdateLivePhysics={handleUpdateLivePhysics}
          onUpdateSettings={handleUpdateSettings}
          onSaveExplicit={handleSaveExplicit}
          onResetDefaults={handleResetDefaults}
          onUiClick={() => {
            unlockAllAudio();
            sfxRef.current?.playUiClick();
          }}
        />
      )}

      {/* Slim Unified Top Telemetry Bar */}
      {showGameplayHud && (
        <header
          dir="rtl"
          className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-2 px-2.5 py-2 sm:px-4"
          style={{
            paddingTop: 'max(0.5rem, env(safe-area-inset-top, 0px))',
            paddingLeft: 'max(0.625rem, env(safe-area-inset-left, 0px))',
            paddingRight: 'max(0.625rem, env(safe-area-inset-right, 0px))',
          }}
        >
          <div className="pointer-events-auto flex items-center gap-2 sm:gap-3.5 rounded-lg border border-[#c59b5f]/50 bg-gradient-to-b from-[#162d35]/92 to-[#0e1f24]/94 px-2.5 py-1.5 sm:px-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_6px_18px_rgba(0,0,0,0.45)]">
            {/* Gold Coins Counter */}
            <div className="flex items-center gap-1" dir="ltr">
              <img
                src={getPreloadedAssetUrl('/assets/world/pickup-coin-1.png')}
                alt=""
                decoding="sync"
                loading="eager"
                className="h-4 w-4 sm:h-[18px] sm:w-[18px] object-contain"
                draggable={false}
              />
              <span
                data-testid="hud-coins"
                className="font-telemetry text-xs sm:text-sm font-extrabold text-[#ffd452]"
              >
                {hud.runCoins}
              </span>
            </div>

            <span className="h-4 w-px bg-[#c59b5f]/30" aria-hidden="true" />

            {/* Live Distance Progress Bar */}
            <div className="flex items-center gap-1.5 sm:gap-2" dir="ltr">
              <div className="relative h-2 w-20 sm:w-28 lg:w-44 rounded-full bg-[#091418] border border-[#c59b5f]/35 overflow-visible">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#d97724] via-[#f59e0b] to-[#fbbf24] transition-[width] duration-100"
                  style={{ width: `${progressPct}%` }}
                />
                {CHECKPOINT_DISTANCES.map((dist, idx) => {
                  const pct = (dist / TRACK_LENGTH_METERS) * 100;
                  const passed = hud.checkpointsPassed > idx;
                  return (
                    <span
                      key={dist}
                      title={`${dist}m`}
                      className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-2.5 w-1.5 rounded-[1px] border border-[#0b161a] ${
                        passed ? 'bg-[#4ade80] shadow-[0_0_6px_#4ade80]' : 'bg-[#c59b5f]/80'
                      }`}
                      style={{ left: `${pct}%` }}
                    />
                  );
                })}
              </div>
              <Flag className="h-3.5 w-3.5 text-[#f7efe2] shrink-0" aria-hidden="true" />
              <span
                data-testid="hud-distance"
                className="font-telemetry text-[11px] sm:text-xs font-bold text-[#e6dfd2] whitespace-nowrap"
              >
                {hud.distanceMeters}/{TRACK_LENGTH_METERS}m
              </span>
            </div>

            <span className="h-4 w-px bg-[#c59b5f]/30" aria-hidden="true" />

            {/* Fuel Percentage Indicator */}
            <div className="flex items-center gap-1" dir="ltr">
              <Fuel
                className={`h-3.5 w-3.5 shrink-0 ${
                  hud.isLowFuel ? 'text-[#ef4444] animate-pulse' : 'text-[#e59a4c]'
                }`}
                aria-hidden="true"
              />
              <span
                data-testid="hud-fuel"
                className={`font-telemetry text-[11px] sm:text-xs font-bold whitespace-nowrap ${
                  hud.isLowFuel ? 'text-[#f87171]' : 'text-[#e8e1d5]'
                }`}
              >
                {Math.round(hud.fuel)}%
              </span>
            </div>

            <span className="hidden md:inline-block h-4 w-px bg-[#c59b5f]/30" aria-hidden="true" />

            {/* Dual Stunt Combo Readout */}
            <div className="hidden md:flex items-center gap-1.5">
              <span
                data-testid="hud-wheelie-label"
                className={`text-[11px] font-semibold whitespace-nowrap ${
                  hud.wheelieActive && hud.wheelieType === 'front'
                    ? 'text-[#67e8f9]'
                    : hud.wheelieActive
                      ? 'text-[#fbbf24]'
                      : 'text-[#9bb3ba]'
                }`}
              >
                {hud.wheelieActive
                  ? hud.wheelieType === 'front'
                    ? 'تک‌چرخ جلو'
                    : 'تک‌چرخ عقب'
                  : hud.bestFrontWheelieDistance > hud.bestRearWheelieDistance &&
                      hud.bestFrontWheelieDistance > 0.5
                    ? 'تک‌چرخ جلو'
                    : hud.bestRearWheelieDistance > 0.5
                      ? 'تک‌چرخ عقب'
                      : 'تک‌چرخ'}
              </span>
              <span
                data-testid="hud-wheelie"
                dir="ltr"
                className={`font-telemetry text-xs font-bold whitespace-nowrap ${
                  hud.wheelieActive
                    ? hud.wheelieType === 'front'
                      ? 'text-[#67e8f9]'
                      : 'text-[#fbbf24]'
                    : 'text-[#cbd5d8]'
                }`}
              >
                {hud.wheelieActive
                  ? `${hud.wheelieTime.toFixed(1)}s · ${Math.round(hud.wheelieDistance)}m`
                  : hud.bestWheelieDistance > 0.5
                    ? `${hud.bestWheelieTime.toFixed(1)}s · ${Math.round(hud.bestWheelieDistance)}m`
                    : '0.0s · 0m'}
              </span>
            </div>

            {save.settings.showFps && (
              <>
                <span className="hidden sm:inline-block h-4 w-px bg-[#c59b5f]/30" aria-hidden="true" />
                <div className="hidden sm:flex items-baseline gap-0.5" dir="ltr">
                  <span
                    data-testid="hud-fps"
                    className="font-telemetry text-[11px] font-bold text-[#9bb3ba]"
                  >
                    {hud.fps}
                  </span>
                  <span className="font-telemetry text-[9px] text-[#6f878f]">FPS</span>
                </div>
              </>
            )}
          </div>

          {/* Utility Buttons */}
          <div className="pointer-events-auto flex items-center gap-1.5">
            <button
              type="button"
              tabIndex={-1}
              aria-label="ریست مسیر"
              onClick={(e) => {
                e.currentTarget.blur();
                handleRetryRun();
              }}
              className={`${utilityBtnClass} h-8 px-2.5 text-xs font-bold`}
            >
              <RotateCcw className="h-3.5 w-3.5 text-[#f59e0b]" />
              <span className="hidden sm:inline">ریست</span>
            </button>

            <button
              type="button"
              tabIndex={-1}
              aria-label={isFullscreen ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه'}
              onClick={(e) => {
                e.currentTarget.blur();
                handleToggleFullscreen();
              }}
              className={`${utilityBtnClass} h-8 w-8 lg:w-auto lg:px-2.5 text-xs font-bold`}
            >
              {isFullscreen ? (
                <Minimize className="h-3.5 w-3.5 text-[#d7e5e9]" />
              ) : (
                <Maximize className="h-3.5 w-3.5 text-[#d7e5e9]" />
              )}
              <span className="hidden lg:inline">تمام‌صفحه</span>
            </button>

            <button
              type="button"
              tabIndex={-1}
              aria-label={save.settings.muted ? 'وصل صدا' : 'قطع صدا'}
              onClick={(e) => {
                e.currentTarget.blur();
                handleToggleMute();
              }}
              className={`${utilityBtnClass} h-8 w-8`}
            >
              {save.settings.muted ? (
                <VolumeX className="h-4 w-4 text-[#f87171]" />
              ) : (
                <Volume2 className="h-4 w-4 text-[#d7e5e9]" />
              )}
            </button>

            <button
              type="button"
              tabIndex={-1}
              aria-label={appPhase === 'PAUSED' ? 'ادامه بازی' : 'توقف بازی'}
              onClick={(e) => {
                e.currentTarget.blur();
                handleTogglePause();
              }}
              className={`${utilityBtnClass} h-8 w-8`}
            >
              {appPhase === 'PAUSED' ? (
                <Play className="h-4 w-4 text-[#4ade80]" />
              ) : (
                <Pause className="h-4 w-4 text-[#d7e5e9]" />
              )}
            </button>
          </div>
        </header>
      )}

      {/* Mandatory 3-Second Start-Line Launch Countdown Ring + "حرکت!" Badge */}
      {assetsReady && (appPhase === 'LAUNCH_COUNTDOWN' || showGoFlash) && (
        <LaunchCountdownOverlay
          visible={appPhase === 'LAUNCH_COUNTDOWN'}
          launchTimer={launchTimer}
          showGoFlash={showGoFlash}
        />
      )}

      {/* Checkpoint, Repair & Stunt Toasts */}
      {assetsReady &&
        appPhase === 'PLAYING' &&
        !hud.finished &&
        (hud.checkpointToast || hud.repairToastActive || hud.stuntToast) && (
          <div
            dir="rtl"
            className="pointer-events-none fixed inset-x-0 top-13 z-30 flex justify-center gap-2 px-4"
          >
            {hud.checkpointToast && (
              <div className="flex items-center gap-2 rounded-lg border border-[#4ade80]/55 bg-[#0f241c]/92 px-3.5 py-1 text-xs font-extrabold text-[#dcfce7] shadow-lg">
                <span className="h-2 w-2 rounded-full bg-[#4ade80] shadow-[0_0_8px_#4ade80]" />
                <span>{hud.checkpointToast.labelFa}</span>
                <span dir="ltr" className="font-telemetry text-[#86efac]">
                  {formatRunClock(hud.checkpointToast.splitTimeSec)}
                </span>
              </div>
            )}
            {hud.repairToastActive && (
              <div className="flex items-center gap-1.5 rounded-lg border border-[#5eead4]/55 bg-[#102629]/92 px-3.5 py-1 text-xs font-extrabold text-[#ccfbf1] shadow-lg">
                <Wrench className="h-3.5 w-3.5 text-[#5eead4]" />
                <span>موتور تعمیر شد!</span>
              </div>
            )}
            {hud.stuntToast && (
              <div
                data-testid="stunt-bonus-toast"
                className={`flex items-center gap-1.5 rounded-lg border px-3.5 py-1 text-xs font-extrabold shadow-lg ${
                  hud.stuntToast.kind === 'front'
                    ? 'border-[#67e8f9]/60 bg-[#0d2830]/92 text-[#cffafe]'
                    : 'border-[#fbbf24]/60 bg-[#2b1f0d]/92 text-[#fef3c7]'
                }`}
              >
                <span>
                  {hud.stuntToast.kind === 'front' ? 'تک‌چرخ جلو!' : 'تک‌چرخ عقب!'}
                </span>
                <span dir="ltr" className="font-telemetry">
                  {Math.round(hud.stuntToast.distance)}m · {hud.stuntToast.time.toFixed(1)}s
                </span>
              </div>
            )}
          </div>
        )}

      {/* Persian Rider Dialogue Box */}
      {assetsReady && appPhase !== 'GARAGE_WORKSHOP' && (
        <DialogueBox dialogue={activeDialogue} />
      )}

      {/* Realistic Bottom-Center Live Honda Speedometer + Curved Fuel Arc Gauge */}
      {showGameplayHud && (
        <CockpitHud
          speedKmh={hud.speedKmh}
          distanceMeters={hud.distanceMeters}
          fuel={hud.fuel}
          isLowFuel={hud.isLowFuel}
          outOfFuel={hud.outOfFuel}
        />
      )}

      {/* Multi-Touch Landscape Controls */}
      {assetsReady && (appPhase === 'PLAYING' || appPhase === 'LAUNCH_COUNTDOWN') && (
        <TouchControls
          onChange={handleTouchChange}
          disabled={showRotateOverlay}
          hideKeyHints={isTouchDevice}
          hudScale={save.settings.hudScale}
          hudOpacity={save.settings.hudOpacity}
          highlightThrottle={appPhase === 'LAUNCH_COUNTDOWN'}
        />
      )}

      {/* Pause Modal */}
      {assetsReady && appPhase === 'PAUSED' && (
        <div
          dir="rtl"
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#0d161a]/82 p-3 sm:p-4"
        >
          <div
            data-testid="pause-modal"
            className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-xl border border-[#c59b5f]/50 bg-[#122228] p-4 sm:p-5 shadow-2xl"
          >
            <div className="flex flex-col sm:flex-row items-center gap-3.5 sm:gap-5">
              <CharacterCard
                src="/assets/rider/pose-relaxed.png"
                alt="توقف راننده"
                variant="modal"
                testId="pause-character-card"
              />
              <div className="w-full flex-1 text-center sm:text-right">
                <h2 className="text-lg font-extrabold text-[#f7f2ea]">توقف</h2>
                <div className="mt-2.5 grid grid-cols-3 gap-2 text-xs text-center">
                  <div className="rounded-lg bg-[#0c181d] border border-[#c59b5f]/25 p-2">
                    <div className="text-[#8ea6ae]">مسافت</div>
                    <div dir="ltr" className="font-telemetry mt-0.5 text-sm font-bold text-[#f2efe9]">
                      {hud.distanceMeters}m
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#0c181d] border border-[#c59b5f]/25 p-2">
                    <div className="text-[#8ea6ae]">سکه</div>
                    <div dir="ltr" className="font-telemetry mt-0.5 text-sm font-bold text-[#ffd452]">
                      {hud.runCoins}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#0c181d] border border-[#c59b5f]/25 p-2">
                    <div className="text-[#8ea6ae]">تک‌چرخ</div>
                    <div dir="ltr" className="font-telemetry mt-0.5 text-sm font-bold text-[#f59e0b]">
                      {Math.round(hud.bestWheelieDistance)}m
                    </div>
                  </div>
                </div>
                <div className="mt-3.5 flex flex-col gap-2">
                  <button
                    type="button"
                    data-testid="pause-resume-btn"
                    onClick={handleTogglePause}
                    className="w-full rounded-lg bg-[#e86a24] py-2 text-sm font-extrabold text-[#141311] transition-colors hover:bg-[#f27c38]"
                  >
                    ادامه
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleRetryRun}
                      className="rounded-lg border border-[#c59b5f]/40 bg-[#193038] py-1.5 text-xs font-bold text-[#f2efe9] transition-colors hover:border-[#e6be7a]"
                    >
                      {isTouchDevice ? 'ریست مسیر' : 'ریست مسیر (R)'}
                    </button>
                    <button
                      type="button"
                      data-testid="pause-garage-btn"
                      onClick={handleReturnToGarage}
                      className="flex items-center justify-center gap-1 rounded-lg border border-[#c59b5f]/35 bg-[#0e1b20] py-1.5 text-xs font-bold text-[#f5b041] transition-colors hover:border-[#f59e0b]/70 hover:text-[#fde68a]"
                    >
                      <Home className="h-3.5 w-3.5" />
                      <span>بازگشت به گاراژ</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Dedicated 3-Second Launch-Timeout Stall Defeat Modal */}
      {assetsReady && appPhase === 'DEFEAT_LAUNCH_TIMEOUT' && launchTimeoutModalReady && (
        <div
          dir="rtl"
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#0d161a]/82 p-3 sm:p-4"
        >
          <div
            data-testid="launch-timeout-modal"
            className="panel-slam-drop relative w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-xl border border-[#ef4444]/60 bg-[#122228] p-4 sm:p-5 shadow-2xl"
          >
            <div aria-hidden="true" className="impact-edge-flash pointer-events-none absolute inset-0 rounded-xl" />
            <div className="relative flex flex-col sm:flex-row items-center gap-3.5 sm:gap-5">
              <CharacterCard
                src="/assets/rider/pose-repair.png"
                alt="موتور خاموش شد"
                variant="modal"
                testId="launch-timeout-character-card"
              />
              <div className="w-full flex-1 text-center sm:text-right">
                <div className="banner-slam-drop flex items-center justify-center sm:justify-start gap-2">
                  <AlertTriangle className="h-5 w-5 text-[#ef4444] shrink-0" />
                  <h2 className="text-xl font-black text-[#f87171]">
                    باختی! از حرکت جا موندی
                  </h2>
                </div>

                <p className="mt-2 rounded-lg border border-[#ef4444]/35 bg-[#241316]/85 px-3 py-2 text-xs font-bold leading-relaxed text-[#fecaca]">
                  دلیل باخت: تو مهلت ۳ ثانیه‌ای دستت رو روی گاز نذاشتی و حرکت نکردی؛ موتور سر خط شروع خاموش شد!
                </p>

                <div className="button-slam-drop mt-4 flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    data-start="true"
                    data-testid="launch-timeout-retry-btn"
                    onClick={handleRetryRun}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#d97706] py-2.5 text-sm font-black text-[#18120a] transition-colors hover:bg-[#f59e0b]"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>تلاش مجدد</span>
                  </button>

                  <button
                    type="button"
                    data-testid="launch-timeout-garage-btn"
                    onClick={handleReturnToGarage}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#c59b5f]/50 bg-[#193038] py-2.5 text-sm font-extrabold text-[#f7f2ea] transition-colors hover:border-[#e6be7a]"
                  >
                    <Home className="h-4 w-4 text-[#f5b041]" />
                    <span>بازگشت به گاراژ</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Stage Clear ("اول شدی!") / Out of Fuel / Crash Summary Overlay */}
      {assetsReady && (appPhase === 'VICTORY' || appPhase === 'DEFEAT_CRASH') && (() => {
        const earnedStars = computeStageStars({
          finished: hud.finished,
          runTime: hud.runTime,
          runCoins: hud.runCoins,
          bestWheelieDistance: hud.bestWheelieDistance,
        });
        return (
          <div
            dir="rtl"
            className="fixed inset-0 z-40 flex items-center justify-center bg-[#0d161a]/82 p-3 sm:p-4"
          >
            <div
              data-testid={hud.finished ? 'stage-clear-modal' : 'gameover-modal'}
              className="panel-slam-drop relative w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-xl border border-[#c59b5f]/55 bg-[#122228] p-4 sm:p-5 shadow-2xl"
            >
              <div
                aria-hidden="true"
                className="impact-edge-flash pointer-events-none absolute inset-0 rounded-xl"
              />
              <div className="relative flex flex-col sm:flex-row items-center gap-3.5 sm:gap-5">
                <CharacterCard
                  src={
                    hud.finished ? '/assets/rider/pose-victory.png' : '/assets/rider/pose-repair.png'
                  }
                  alt={hud.finished ? 'پیروزی قهرمان' : 'بررسی موتور'}
                  variant="modal"
                  testId={hud.finished ? 'victory-character-card' : 'defeat-character-card'}
                />

                <div className="w-full flex-1 text-center sm:text-right">
                  <div className="banner-slam-drop flex flex-wrap items-center justify-center sm:justify-between gap-2">
                    <h2
                      className={`text-xl font-extrabold ${
                        hud.finished
                          ? 'text-[#fbbf24]'
                          : hud.crashed
                            ? 'text-[#f87171]'
                            : 'text-[#fb923c]'
                      }`}
                    >
                      {hud.finished
                        ? 'اول شدی!'
                        : hud.crashed
                          ? 'تصادف کردی! باختی'
                          : 'بنزین تمام شد!'}
                    </h2>

                    {hud.finished && (
                      <div
                        className="flex items-center gap-1"
                        aria-label={`${earnedStars} از ۳ ستاره`}
                        data-testid="stage-clear-stars"
                      >
                        {[1, 2, 3].map((idx) => {
                          const filled = idx <= earnedStars;
                          return (
                            <Star
                              key={idx}
                              className={`h-5 w-5 ${
                                filled
                                  ? 'fill-[#fbbf24] text-[#fbbf24] drop-shadow-[0_0_6px_rgba(251,191,36,0.55)]'
                                  : 'fill-[#1b2f37] text-[#455e67]'
                              }`}
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <p className="mt-1 text-xs text-[#a5b9c0]">
                    {hud.finished
                      ? 'مرحله اول با قدرت به پایان رسید!'
                      : hud.crashed
                        ? hud.crashLabelFa ||
                          (isTouchDevice
                            ? 'برای ادامه سواری، با یک لمس دوباره شروع کن.'
                            : 'برای ادامه سواری، با یک لمس یا کلید R دوباره شروع کن.')
                        : 'باک هوندا خالی شد! در مسیر بعدی گالن‌های بنزین قرمز را جمع کن.'}
                  </p>

                  <div className="mt-3 grid grid-cols-3 gap-2 text-xs text-center">
                    <div className="rounded-lg bg-[#0c181d] border border-[#c59b5f]/25 p-2">
                      <div className="text-[#8ea6ae]">{hud.finished ? 'زمان کل' : 'مسافت'}</div>
                      <div dir="ltr" className="font-telemetry mt-0.5 text-sm sm:text-base font-bold text-[#f2efe9]">
                        {hud.finished ? formatRunClock(hud.runTime) : `${hud.distanceMeters}m`}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#0c181d] border border-[#c59b5f]/25 p-2">
                      <div className="text-[#8ea6ae]">درآمد کل</div>
                      <div dir="ltr" className="font-telemetry mt-0.5 text-sm sm:text-base font-bold text-[#ffd452]">
                        +{lastRunBonus.totalEarned}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#0c181d] border border-[#c59b5f]/25 p-2">
                      <div className="text-[#8ea6ae]">بهترین تک‌چرخ</div>
                      <div dir="ltr" className="font-telemetry mt-0.5 text-sm sm:text-base font-bold text-[#f59e0b]">
                        {Math.round(hud.bestWheelieDistance)}m
                      </div>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center justify-center sm:justify-start gap-2 text-[11px] text-[#9ab1b9]">
                    <span>
                      بانک گاراژ:{' '}
                      <strong dir="ltr" className="font-telemetry text-[#ffd452]">
                        {formatPersianNumber(save.coins)}
                      </strong>
                    </span>
                    {lastRunBonus.clearBonus > 0 && (
                      <>
                        <span>·</span>
                        <span className="text-[#fde68a]">
                          پاداش مرحله +{formatPersianNumber(lastRunBonus.clearBonus)}
                        </span>
                      </>
                    )}
                    {lastRunBonus.stuntBonus > 0 && (
                      <>
                        <span>·</span>
                        <span className="text-[#67e8f9]">
                          پاداش تک‌چرخ +{formatPersianNumber(lastRunBonus.stuntBonus)}
                        </span>
                      </>
                    )}
                    <span>·</span>
                    <span>
                      حداکثر سرعت:{' '}
                      <strong dir="ltr" className="font-telemetry text-[#f2efe9]">
                        {hud.topSpeedKmh} km/h
                      </strong>
                    </span>
                  </div>

                  {hud.finished && nextStageNotice && (
                    <div className="mt-2.5 rounded-lg border border-[#c59b5f]/45 bg-[#182e36] px-3 py-1.5 text-[11px] font-bold text-[#fde68a]">
                      مرحله ۲ (جاده کویری شب) به‌زودی باز می‌شود! سکه هات برای ارتقا تو گاراژ ذخیره شد.
                    </div>
                  )}

                  <div className="button-slam-drop mt-3.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-start="true"
                      onClick={handleRetryRun}
                      className={`flex flex-1 min-w-[115px] items-center justify-center gap-1.5 rounded-lg py-2.5 text-sm font-extrabold transition-colors ${
                        hud.finished
                          ? 'border border-[#c59b5f]/50 bg-[#193038] text-[#f7f2ea] hover:border-[#e6be7a]'
                          : 'bg-[#c91d26] text-[#f7f4ee] hover:bg-[#dc2626]'
                      }`}
                    >
                      <RotateCcw className="h-4 w-4" />
                      <span>
                        {hud.finished
                          ? 'بازی مجدد'
                          : isTouchDevice
                            ? 'تلاش دوباره'
                            : 'تلاش دوباره (R)'}
                      </span>
                    </button>

                    <button
                      type="button"
                      data-testid="gameover-garage-btn"
                      onClick={handleReturnToGarage}
                      className="flex flex-1 min-w-[125px] items-center justify-center gap-1.5 rounded-lg border border-[#f59e0b]/45 bg-[#193038] py-2.5 text-sm font-extrabold text-[#fde68a] transition-colors hover:border-[#f59e0b]"
                    >
                      <Home className="h-4 w-4 text-[#f5b041]" />
                      <span>بازگشت به گاراژ</span>
                    </button>

                    {hud.finished && (
                      <button
                        type="button"
                        data-testid="next-stage-btn"
                        onClick={() => setNextStageNotice(true)}
                        className="flex flex-1 min-w-[115px] items-center justify-center gap-1.5 rounded-lg bg-[#e86a24] py-2.5 text-sm font-extrabold text-[#141311] transition-colors hover:bg-[#f5823b]"
                      >
                        <span>مرحله بعد</span>
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Automatic Portrait Rotate-Device Overlay */}
      {showRotateOverlay && (
        <div
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="لطفاً گوشی را افقی کنید"
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#161513] px-6 text-center"
        >
          <svg
            viewBox="0 0 88 88"
            className="h-20 w-20 text-[#e86a24]"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="28" y="14" width="32" height="54" rx="5" stroke="#5c5953" />
            <rect x="18" y="34" width="54" height="32" rx="5" stroke="#f2efe9" fill="#232220" />
            <circle cx="66" cy="50" r="2" fill="#e86a24" stroke="none" />
            <path d="M58 14 A22 22 0 0 1 74 30" stroke="#e86a24" />
            <path d="M69 29 L74 31 L76 26" stroke="#e86a24" />
          </svg>
          <h2 className="mt-5 text-xl font-extrabold text-[#f2efe9]">
            لطفاً گوشی را افقی کنید
          </h2>
          <p className="mt-2 max-w-xs text-sm text-[#a39e94]">
            برای کنترل هم‌زمان گاز، ترمز و تعادل موتورسیکلت، نمایشگر را در حالت افقی (Landscape) قرار دهید.
          </p>
          <div className="mt-6 flex flex-col items-center gap-3">
            <button
              type="button"
              onClick={handleToggleFullscreen}
              className="rounded-md bg-[#e86a24] px-5 py-2.5 text-sm font-bold text-[#141311] transition-colors hover:bg-[#f27c38]"
            >
              ورود به تمام‌صفحه افقی
            </button>
            <button
              type="button"
              onClick={() => setPortraitDismissed(true)}
              className="text-xs font-medium text-[#8f8a81] underline underline-offset-4 hover:text-[#f2efe9]"
            >
              ادامه در همین حالت
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
