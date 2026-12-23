import { Component, onMount, onCleanup, createSignal, Show, batch, lazy, Suspense } from "solid-js";
import { listen } from "@tauri-apps/api/event";
import { Gamepad2, LoaderCircle, LogOut } from 'lucide-solid';
import { startupErrorMessage, startupMessage, waitForStartup } from '@services/system/startup';
import type { StartupReport } from '@contracts/startup.types';
import { startFrontendTelemetry, recordUiEvent } from '@services/system/telemetry';

// Types
import type { Game } from "@contracts/game.types";
import type { InputAction } from "@contracts/input.types";

// Services
import { TauriBackendService } from "@services/backend/tauri-backend.service";
import { SoundFxService } from "@services/audio/sound-fx.service";
import { GraphicsDetectorService } from "@services/graphics/graphics-detector.service";
import { ViewportService } from "@services/system/viewport.service";

// Stores
import { createLibraryStore } from "@stores/library.store";
import { createSystemStore } from "@stores/system.store";
import { createNavigationStore } from "@stores/navigation.store";
import { createModalStore } from "@stores/modal.store";

// Hooks & Controllers
import { useConsoleInput } from "@hooks/useConsoleInput";
import { useSettingsNavigation } from "@hooks/useSettingsNavigation";
import { useGameLauncher } from "@hooks/useGameLauncher";
import { useSettingsController } from "@hooks/useSettingsController";
import { usePowerMenu } from "@hooks/usePowerMenu";

// Components
import { XmbLibrary } from "@components/library/XmbLibrary";
import { EmulatorSelectorModal } from "@components/modals/EmulatorSelectorModal";
import { PowerMenuModal } from "@components/modals/PowerMenuModal";
import { SettingsView } from "@components/settings/SettingsView";

const startupSteps = [
  { id: 'library', label: 'Biblioteca' },
  { id: 'hardware', label: 'Gráficos' },
  { id: 'services', label: 'Servicios' },
  { id: 'emulators', label: 'Emuladores' },
  { id: 'catalog', label: 'Catálogo' },
] as const;

const NativeApp: Component = () => {
  // 1. Singletons & Stores Initialization
  const viewport = ViewportService.getInstance();
  onCleanup(() => viewport.destroy());

  const graphicsDetector = new GraphicsDetectorService();

  const backend = new TauriBackendService();
  onMount(() => { onCleanup(startFrontendTelemetry(entries => backend.recordFrontendEvents(entries))); });
  const soundFx = new SoundFxService();

  const libraryStore = createLibraryStore(backend);
  const systemStore = createSystemStore(backend);
  const navigationStore = createNavigationStore();
  const modalStore = createModalStore();
  const [startupStatus, setStartupStatus] = createSignal('Preparando EmuBox...');
  const [startupReport, setStartupReport] = createSignal<StartupReport | null>(null);
  const [startupHydrating, setStartupHydrating] = createSignal(false);
  const [startupError, setStartupError] = createSignal('');
  const [startupReady, setStartupReady] = createSignal(false);
  const [startupFailed, setStartupFailed] = createSignal(false);
  const startupStepState = (id: typeof startupSteps[number]['id']) => {
    if (id === 'catalog') return startupHydrating() ? (startupFailed() ? 'error' : 'running') : 'pending';
    return startupReport()?.tasks.find(task => task.id === id)?.state ?? 'pending';
  };
  const startupCompletedCount = () => startupSteps.filter(({ id }) =>
    ['ready', 'degraded'].includes(startupStepState(id)),
  ).length;
  const startupProgress = () => Math.round(startupCompletedCount() / startupSteps.length * 100);

  const handleCancelDownload = (gameId: string) => {
    soundFx.playBack();
    const job = libraryStore.downloadJobs().find(
      (j) =>
        (j.gameId === gameId || j.id === gameId) &&
        (j.status === "downloading" || j.status === "queued"),
    );
    if (job) {
      void libraryStore.controlDownload(job, "cancel");
    } else if (libraryStore.catalogDownloadingIds().has(gameId)) {
      const anyJob = libraryStore.downloadJobs().find((j) => j.gameId === gameId);
      if (anyJob) void libraryStore.controlDownload(anyJob, "cancel");
    }
  };

  const isGameDownloading = (gameId: string) => {
    if (libraryStore.catalogDownloadingIds().has(gameId)) return true;
    return libraryStore
      .downloadJobs()
      .some(
        (job) =>
          job.gameId === gameId &&
          (job.status === "downloading" || job.status === "queued"),
      );
  };

  const handleGameActivate = (game: Game) => {
    if (isGameDownloading(game.id)) {
      handleCancelDownload(game.id);
      return;
    }
    soundFx.playSelect();
    if (game.installed) {
      modalStore.openEmulatorSelector(game);
    } else {
      void libraryStore.downloadGame(game.id);
    }
  };
    let xmbController: ((action: InputAction) => void) | null = null;
  let emulatorController: ((action: InputAction) => void) | null = null;
  let settingsController: ((action: InputAction) => void) | null = null;

  const [activeSettingsTab, setActiveSettingsTab] =
    createSignal<string>("system");
    const [settingsFocusArea, setSettingsFocusArea] = createSignal<
    "sidebar" | "content"
  >("sidebar");
  const [settingsRowIndex, setSettingsRowIndex] = createSignal<number>(0);

  // Global hotkey: F12 (o Ctrl+Q) cierra la interfaz gráfica y sale a la consola Linux (TTY1)
  onMount(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "F12" ||
        (e.ctrlKey && e.key.toLowerCase() === "q") ||
        (e.ctrlKey && e.altKey && e.key.toLowerCase() === "t")
      ) {
        e.preventDefault();
        backend.exitToLinuxShell().catch((error) => console.error("[Exit]", error));
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    onCleanup(() => window.removeEventListener("keydown", handleKeyDown));
  });

  // 2. Settings Controller (Business Logic & OTA Lifecycle)
  const {
    handleToggleCurrentSetting,
    handleAdjustCurrentSlider,
    triggerVibrationTest,
  } = useSettingsController({
    systemStore,
    soundFx,
    activeSettingsTab,
    settingsRowIndex,
  });

  const powerMenu = usePowerMenu({
    soundFx,
    onExecute: async (action) => {
      if (action === "sleep") await backend.sleep();
      else if (action === "restart") await backend.restart();
      else await backend.shutdown();
    },
  });

  // 4. Composable Logic Hooks
  const { launchWithEmulator, getPreferredEmulator, saveEmulatorPreference } = useGameLauncher({
    backend,
    systemStore,
    modalStore,
    soundFx,
  });

  const handleSettingsAction = useSettingsNavigation({
    soundFx,
    emulatorCount: () => systemStore.emulators().length,
    storeProviderCount: () => 3,
    activeSettingsTab,
    onSettingsTabChange: (tab) => {
      setActiveSettingsTab(tab);
      setSettingsRowIndex(0);
    },
    settingsFocusArea,
    onSettingsFocusAreaChange: (area) => setSettingsFocusArea(area),
    settingsRowIndex,
    onSettingsRowIndexChange: (idx) => setSettingsRowIndex(idx),
    onToggleCurrentSetting: handleToggleCurrentSetting,
    onAdjustCurrentSlider: handleAdjustCurrentSlider,
    onBack: () => navigationStore.setCurrentSection("library"),
  });

  const { inputStatus } = useConsoleInput({
    onAction: (action) => {
      recordUiEvent('input.action', { action });
      if (!startupReady()) return;
      if (action === "MAINTENANCE_MENU") {
        return;
      }
      if (powerMenu.isOpen()) {
        powerMenu.handleAction(action);
        return;
      }
      if (
        (action === "BUTTON_START" || action === "HOME") &&
        !modalStore.isEmulatorSelectorOpen()
      ) {
        powerMenu.open();
        return;
      }
      if (modalStore.isEmulatorSelectorOpen()) {
        emulatorController?.(action);
        return;
      }
      if (navigationStore.currentSection() === "settings")
        settingsController?.(action);
      else xmbController?.(action);
    },
  });

  // 5. Initial Dataset Bootstrap
  let unlistenLibraryUpdated: (() => void) | undefined;
  let libraryRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  let refreshingLibrary = false;
  let libraryDirty = false;
  let disposed = false;
  const refreshLibrary = async () => {
    libraryRefreshTimer = undefined;
    if (disposed || refreshingLibrary) return;
    if (!startupReady()) { libraryDirty = true; return; }
    if (libraryStore.isLoading()) {
      libraryRefreshTimer = setTimeout(refreshLibrary, 1000);
      return;
    }
    libraryDirty = false;
    refreshingLibrary = true;
    try {
      await libraryStore.loadGames();
    } catch (error) {
      console.error('[Library]', error);
    } finally {
      refreshingLibrary = false;
      if (libraryDirty && !disposed) libraryRefreshTimer = setTimeout(refreshLibrary, 1000);
    }
  };
  onCleanup(() => {
    disposed = true;
    clearTimeout(libraryRefreshTimer);
    unlistenLibraryUpdated?.();
  });
  onMount(() => {
    const controller = new AbortController();
    let frame: number | undefined;
    const failed = (error: unknown) => {
      clearTimeout(timer);
      setStartupError(startupErrorMessage(error));
      setStartupFailed(true);
      setStartupHydrating(false);
      setStartupReady(false);
      controller.abort();
    };
    const timer = setTimeout(() => failed(new Error('La interfaz no pudo completar el arranque en 90 segundos')), 90000);
    onCleanup(() => {
      controller.abort();
      clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
    });
    const prepare = async () => {
      const unlisten = await listen("library-updated", () => {
          libraryDirty = true;
          if (startupReady() && !refreshingLibrary && libraryRefreshTimer === undefined) {
            libraryRefreshTimer = setTimeout(refreshLibrary, 1000);
          }
      });
      if (disposed || controller.signal.aborted) { unlisten(); return; }
      unlistenLibraryUpdated = unlisten;
      await waitForStartup(() => backend.getStartupStatus(),
        handler => listen<StartupReport>('startup-status', event => handler(event.payload)),
        report => {
          setStartupReport(report);
          setStartupStatus(startupMessage(report));
        }, controller.signal);
      const data = await backend.getStartupData();
      if (disposed || controller.signal.aborted) return;
      setStartupReport(data.report);
      setStartupHydrating(true);
      setStartupStatus('Organizando biblioteca...');
      const hydrationStarted = performance.now();
      batch(() => {
        systemStore.setSettings(data.settings);
        systemStore.setPlatforms(data.platforms);
        systemStore.setEmulators(data.emulators);
        graphicsDetector.detectFromHardware(data.hardware);
      });
      await libraryStore.loadGames(data.games);
      if (disposed || controller.signal.aborted) return;
      soundFx.setEnabled(data.settings.audio.uiSoundEffects);
      const nextFrame = (timeoutMs = 150) =>
        new Promise<void>((resolve) => {
          let resolved = false;
          const fallback = setTimeout(() => {
            if (!resolved) {
              resolved = true;
              resolve();
            }
          }, timeoutMs);
          frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(() => {
              if (!resolved) {
                resolved = true;
                clearTimeout(fallback);
                resolve();
              }
            });
          });
        });
      await nextFrame();
      if (disposed || controller.signal.aborted) return;
      setStartupReady(true);
      await nextFrame();
      if (disposed || controller.signal.aborted) return;
      const report = await backend.startupFrontendReady();
      if (disposed || controller.signal.aborted) return;
      setStartupError(report.warnings.length ? `Inicio con avisos: ${report.warnings[0]}` : '');
      setStartupReady(true);
      setStartupStatus('');
      clearTimeout(timer);
      console.info(`[Startup] biblioteca preparada en ${(performance.now() - hydrationStarted).toFixed(0)} ms de hidratacion`);
      if (libraryDirty && libraryRefreshTimer === undefined) libraryRefreshTimer = setTimeout(refreshLibrary, 1000);
    };
    void prepare().catch(failed);
  });

  return (
    <div class="emubox-xmb-root">
      <Show when={!startupReady()}>
        <section class="emubox-startup" classList={{ 'is-failed': startupFailed() }} aria-label="Arranque de EmuBox">
          <div class="startup-backdrop" aria-hidden="true">
            <div class="startup-backdrop-grid" />
            <div class="startup-backdrop-sweep" />
          </div>
          <header class="startup-header">
            <div class="startup-lockup">
              <span class="startup-lockup-mark"><Gamepad2 size={20} /></span>
              <span class="startup-lockup-copy"><strong>EMUBOX</strong><small>CONSOLE SYSTEM</small></span>
            </div>
            <div class="startup-state">
              <span class="startup-state-light" />
              <span>{startupFailed() ? 'ARRANQUE INTERRUMPIDO' : 'INICIALIZANDO SISTEMA'}</span>
            </div>
          </header>

          <main class="startup-main">
            <div class="startup-emblem" aria-hidden="true">
              <span class="startup-orbit startup-orbit-outer" />
              <span class="startup-orbit startup-orbit-inner" />
              <span class="startup-emblem-core"><Gamepad2 size={34} strokeWidth={1.5} /></span>
              <span class="startup-emblem-index">01</span>
            </div>
            <p class="startup-eyebrow">ENTORNO DE CONSOLA</p>
            <h1>EmuBox</h1>
            <div class="startup-current" role="status" aria-live="polite" aria-atomic="true">
              <Show when={!startupFailed()}><LoaderCircle class="startup-current-spinner" size={18} aria-hidden="true" /></Show>
              <p>{startupFailed() ? startupError() : startupStatus()}</p>
            </div>
          </main>

          <footer class="startup-footer">
            <div
              class="startup-progress-track"
              role="progressbar"
              aria-label="Progreso del arranque"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={startupProgress()}
              aria-valuetext={`${startupCompletedCount()} de ${startupSteps.length} etapas completadas`}
              style={{ '--startup-progress': `${startupProgress()}%` }}
            >
              <span class="startup-progress-fill" />
            </div>
            <Show when={startupFailed()}>
              <button class="startup-exit" onClick={() => { void backend.exitToLinuxShell(); }}>
                <LogOut size={17} />Salir a consola
              </button>
            </Show>
          </footer>
        </section>
      </Show>
      <div
        class="xmb-library-layer"
        style={{ visibility: startupReady() ? 'visible' : 'hidden' }}
        inert={!startupReady()}
        aria-hidden={!startupReady()}
      >
        <XmbLibrary
          games={libraryStore.catalogGames()}
          platforms={systemStore.platforms()}
          downloadingIds={libraryStore.catalogDownloadingIds()}
          downloadJobs={libraryStore.downloadJobs()}
          loading={Boolean(startupStatus()) || libraryStore.isLoading()}
          loadingMessage={startupStatus() || 'Actualizando biblioteca...'}
          loadError={libraryStore.loadError() || startupError()}
          inputStatus={inputStatus()}
          error={libraryStore.downloadError()}
          onOpenGame={handleGameActivate}
          onCancelDownload={handleCancelDownload}
          onCategoryChange={({ id, kind }) => {
            if (kind === 'platform') {
              void libraryStore.loadPlatform(id);
            } else if (kind === 'all') {
              void libraryStore.loadMoreCatalog();
            }
          }}
          onLoadMore={({ id, kind }) => {
            if (kind === 'platform') {
              void libraryStore.loadMorePlatform(id);
            } else if (kind === 'all') {
              void libraryStore.loadMoreCatalog();
            }
          }}
          onSearch={(query) => {
            void libraryStore.searchCatalog(query);
          }}
          onOpenSettings={(tab) => {
            setActiveSettingsTab(tab);
            setSettingsFocusArea("content");
            setSettingsRowIndex(0);
            navigationStore.setCurrentSection("settings");
          }}
          onOpenPowerMenu={powerMenu.open}
          onUninstall={(id) => {
            void libraryStore.uninstallGame(id);
          }}
          onFavorite={(id) => {
            void libraryStore
              .toggleFavorite(id)
              .catch((error) => console.error("[Favorite]", error));
          }}
          onMove={() => soundFx.playMove()}
          onControllerReady={(handler) => {
            xmbController = handler;
          }}
          onCloseSettings={() => navigationStore.setCurrentSection('library')}
          settingsPanel={
        <SettingsView
          onNavigate={handleSettingsAction}
          onControllerReady={(handler) => {
            settingsController = handler;
          }}
          settings={systemStore.settings()}
          emulators={systemStore.emulators()}
          storeBackend={backend}
          libraryStore={libraryStore}
          activeTab={activeSettingsTab()}
          focusArea={settingsFocusArea()}
          focusedRowIndex={settingsRowIndex()}
          onSelectContentArea={() => setSettingsFocusArea("content")}
          onTabChange={(tab) => {
            setActiveSettingsTab(tab);
            setSettingsRowIndex(0);
          }}
          onUpdateSettings={(s) => {
            soundFx.setEnabled(s.audio.uiSoundEffects);
            systemStore.updateSettings(s);
          }}
          onTriggerGamepadTest={triggerVibrationTest}
          onBack={() => {
            soundFx.playBack();
            navigationStore.setCurrentSection("library");
          }}
        />
          }
        />
      </div>

      <EmulatorSelectorModal
        onControllerReady={(handler) => {
          emulatorController = handler;
        }}
        game={modalStore.selectedGame()}
        emulators={systemStore.emulators()}
        isOpen={modalStore.isEmulatorSelectorOpen()}
        onClose={() => {
          soundFx.playBack();
          modalStore.closeEmulatorSelector();
        }}
        onConfirmLaunch={launchWithEmulator}
        getPreferredEmulator={getPreferredEmulator}
        onSavePreference={saveEmulatorPreference}
      />

      <PowerMenuModal
        isOpen={powerMenu.isOpen()}
        options={powerMenu.options}
        selectedIndex={powerMenu.selectedIndex()}
        confirmAction={powerMenu.confirmAction()}
        busyAction={powerMenu.busyAction()}
        error={powerMenu.error()}
        onSelectIndex={powerMenu.setSelectedIndex}
        onTrigger={(id) => {
          void powerMenu.trigger(id);
        }}
        onClose={powerMenu.close}
      />

      {/* Acciones de juego integradas en el estuche lateral */}

    </div>
  );
};

const BrowserFallback: Component = import.meta.env.DEV
  ? lazy(() => import('@components/development/DevelopmentPreview'))
  : () => (
    <main class="native-runtime-required" role="alert">
      <h1>EmuBox</h1><p>Runtime nativo Tauri no disponible.</p>
    </main>
  );

export const App: Component = () => (
  <Show when={new TauriBackendService().isTauriEnvironment} fallback={
    <Suspense fallback={<main class="native-runtime-required" role="status">Abriendo previsualizacion...</main>}>
      <BrowserFallback />
    </Suspense>
  }><NativeApp /></Show>
);

export default App;
