import { createSignal, createMemo, getOwner, onCleanup } from 'solid-js';
import type { Game, GameReleaseOption, PlatformId } from '@contracts/game.types';
import type { IEmuBoxBackend } from '@contracts/backend.types';
import type { DownloadJob, DownloadSourceOption } from '@contracts/download.types';
import { groupCatalog } from '@services/library/catalog-groups';

export function createLibraryStore(backend: IEmuBoxBackend) {
  const [games, setGames] = createSignal<Game[]>([]);
  const [selectedPlatform, setSelectedPlatform] = createSignal<PlatformId>('all');
  const [searchQuery, setSearchQuery] = createSignal<string>('');
  const [favoritesOnly, setFavoritesOnly] = createSignal<boolean>(false);
  const [datasetLimit, setDatasetLimit] = createSignal<number>(0);
  const [isLoading, setIsLoading] = createSignal<boolean>(false);
  const [downloadingIds, setDownloadingIds] = createSignal<Set<string>>(new Set());
  const [downloadError, setDownloadError] = createSignal<{ gameId: string; message: string } | null>(null);
  const [sourceGame, setSourceGame] = createSignal<Game | null>(null);
  const [allSourceOptions, setAllSourceOptions] = createSignal<DownloadSourceOption[]>([]);
  const [releaseOptions, setReleaseOptions] = createSignal<GameReleaseOption[]>([]);
  const [releaseIndex, setReleaseIndex] = createSignal(0);
  const sourceOptions = createMemo(() => {
    const release = releaseOptions()[releaseIndex()];
    return release ? allSourceOptions().filter(source => source.gameId === release.catalogGameId) : allSourceOptions();
  });
  const selectRelease = (index: number) => {
    setReleaseIndex(Math.max(0, Math.min(releaseOptions().length - 1, index)));
    setSourceIndex(0);
  };
  const [sourcesLoading, setSourcesLoading] = createSignal(false);
  const [sourcesError, setSourcesError] = createSignal('');
  const [sourceIndex, setSourceIndex] = createSignal(0);
  const [downloadJobs, setDownloadJobs] = createSignal<DownloadJob[]>([]);
  const refreshJobs = async () => {
    const jobs = await backend.getDownloadJobs();
    setDownloadJobs(jobs);
    return jobs;
  };
  const catalogGames = createMemo(() => groupCatalog(games()));
  const groupByVariant = createMemo(() => new Map(catalogGames().flatMap(group => group.variants.map(variant => [variant.id, group] as const))));
  const catalogDownloadingIds = createMemo(() => new Set([...downloadingIds()].flatMap(id => [id, groupByVariant().get(id)?.id || id])));
  let sourceRequest = 0;
  const closeSources = () => {
    sourceRequest++;
    setSourceGame(null);
    setSourcesLoading(false);
  };
  const openSources = async (game: Game) => {
    const request = ++sourceRequest;
    setSourceGame(game);
    setAllSourceOptions([]);
    setReleaseOptions([]);
    setSourcesError('');
    setSourceIndex(0);
    setReleaseIndex(0);
    setSourcesLoading(true);
    try {
      await refreshJobs();
      const group = groupByVariant().get(game.id);
      const canonicalId = game.canonicalId || group?.canonicalId || group?.variants.find(variant => variant.canonicalId)?.canonicalId;
      if (canonicalId) {
        const options = await backend.getCanonicalGameOptions(canonicalId);
        if (request === sourceRequest) {
          setReleaseOptions(options.releases);
          setAllSourceOptions(options.sources);
          selectRelease(Math.max(0, options.releases.findIndex(release => release.catalogGameId === game.id)));
        }
      } else {
        const variants = groupByVariant().get(game.id)?.variants || [game];
        const sources: DownloadSourceOption[] = [];
        for (let offset = 0; offset < variants.length && request === sourceRequest; offset += 4) {
          const batch = await Promise.all(variants.slice(offset, offset + 4).map(async variant =>
            backend.getDownloadSources(variant.id)));
          sources.push(...batch.flat());
        }
        if (request === sourceRequest) {
          setReleaseOptions(variants.map(variant => ({ id: variant.releaseId || variant.id,
            catalogGameId: variant.id, title: variant.releaseTitle || variant.title, installed: variant.installed,
            sourceCount: sources.filter(source => source.gameId === variant.id).length,
            downloadableSourceCount: sources.filter(source => source.gameId === variant.id && source.downloadable).length })));
          setAllSourceOptions(sources);
          selectRelease(Math.max(0, variants.findIndex(variant => variant.id === game.id)));
        }
      }
    } catch (error) {
      if (request === sourceRequest) setSourcesError(error instanceof Error ? error.message : 'No se pudieron consultar las fuentes');
    } finally {
      if (request === sourceRequest) setSourcesLoading(false);
    }
  };

  const [loadedPlatforms, setLoadedPlatforms] = createSignal<Set<string>>(new Set());
  const [platformLoading, setPlatformLoading] = createSignal(false);
  const [catalogOffset, setCatalogOffset] = createSignal(200);
  const loadingPlatforms = new Set<string>();
  let loadingPlatformCount = 0;
  let loadingMoreCatalog = false;
  const pollTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const clearPollTimer = (id: string) => {
    const timer = pollTimers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      pollTimers.delete(id);
    }
  };
  if (getOwner()) {
    onCleanup(() => {
      for (const timer of pollTimers.values()) clearTimeout(timer);
      pollTimers.clear();
    });
  }

  const mergeFetchedGames = (fetched: Game[]) => {
    const previous = games();
    const byId = new Map(previous.map(game => [game.id, game]));
    const merged = new Map<string, Game>();
    for (const game of fetched) {
      const existing = byId.get(game.id);
      const keys = Object.keys(game) as (keyof Game)[];
      const unchanged = existing && Object.keys(existing).length === keys.length
        && keys.every(key => Object.is(existing[key], game[key]));
      merged.set(game.id, unchanged ? existing : game);
    }
    for (const game of previous) {
      if (!merged.has(game.id)) {
        merged.set(game.id, game);
      }
    }
    const next = [...merged.values()];
    if (next.length !== previous.length || next.some((game, index) => game !== previous[index])) {
      setGames(next);
    }
  };

  const PLATFORM_PAGE_SIZE = 500;
  const CATALOG_PAGE_SIZE = 300;
  const platformOffsets = new Map<string, number>();
  const platformExhausted = new Set<string>();
  let catalogExhausted = false;

  const loadPlatform = async (platformId: string) => {
    if (!platformId || platformId === 'all' || platformId === 'settings' || platformId === 'installed' || platformId === 'favorites') return;
    if (loadedPlatforms().has(platformId) || loadingPlatforms.has(platformId)) return;
    loadingPlatforms.add(platformId);
    loadingPlatformCount++;
    setPlatformLoading(true);
    try {
      const platformGames = await backend.getGames({ platform: platformId, limit: PLATFORM_PAGE_SIZE, offset: 0 });
      platformOffsets.set(platformId, platformGames.length);
      if (platformGames.length < PLATFORM_PAGE_SIZE) platformExhausted.add(platformId);
      setLoadedPlatforms(prev => new Set(prev).add(platformId));
      mergeFetchedGames(platformGames);
    } catch (error) {
      console.warn(`[Library] Fallo al cargar plataforma ${platformId}:`, error);
    } finally {
      loadingPlatforms.delete(platformId);
      loadingPlatformCount = Math.max(0, loadingPlatformCount - 1);
      setPlatformLoading(loadingPlatformCount > 0);
    }
  };

  const loadMorePlatform = async (platformId: string) => {
    if (!platformId || platformId === 'all' || platformId === 'settings' || platformId === 'installed' || platformId === 'favorites') return;
    if (loadingPlatforms.has(platformId) || platformExhausted.has(platformId)) return;
    if (!loadedPlatforms().has(platformId)) {
      await loadPlatform(platformId);
      return;
    }
    loadingPlatforms.add(platformId);
    loadingPlatformCount++;
    setPlatformLoading(true);
    try {
      const offset = platformOffsets.get(platformId) ?? 0;
      const batch = await backend.getGames({ platform: platformId, limit: PLATFORM_PAGE_SIZE, offset });
      platformOffsets.set(platformId, offset + batch.length);
      if (batch.length < PLATFORM_PAGE_SIZE) platformExhausted.add(platformId);
      if (batch.length > 0) mergeFetchedGames(batch);
    } catch (error) {
      console.warn(`[Library] Fallo al cargar mas juegos de ${platformId}:`, error);
    } finally {
      loadingPlatforms.delete(platformId);
      loadingPlatformCount = Math.max(0, loadingPlatformCount - 1);
      setPlatformLoading(loadingPlatformCount > 0);
    }
  };

  const searchCatalog = async (query: string) => {
    const q = query.trim();
    if (!q) return;
    try {
      const results = await backend.getGames({ search: q, limit: 100 });
      mergeFetchedGames(results);
    } catch (error) {
      console.warn('[Library] Fallo al buscar en catalogo:', error);
    }
  };

  const loadMoreCatalog = async () => {
    if (loadingMoreCatalog || catalogExhausted) return;
    loadingMoreCatalog = true;
    const offset = catalogOffset();
    try {
      const nextBatch = await backend.getGames({ limit: CATALOG_PAGE_SIZE, offset });
      if (nextBatch.length < CATALOG_PAGE_SIZE) catalogExhausted = true;
      if (nextBatch.length > 0) {
        setCatalogOffset(prev => prev + nextBatch.length);
        mergeFetchedGames(nextBatch);
      }
    } catch (error) {
      console.warn('[Library] Fallo al cargar mas catalogo:', error);
    } finally {
      loadingMoreCatalog = false;
    }
  };

  let gamesRequest = 0;
  let pendingGames: Promise<void> | undefined;
  const [loadError, setLoadError] = createSignal('');
  const loadGames = (preloadedGames?: Game[]): Promise<void> => {
    if (preloadedGames === undefined && pendingGames) return pendingGames;
    const request = ++gamesRequest;
    setIsLoading(true);
    setLoadError('');
    const operation = Promise.resolve().then(async () => {
      if (preloadedGames !== undefined) return preloadedGames;
      const base = await backend.getGames({ limit: Math.max(200, catalogOffset()) });
      const extra = Array.from(loadedPlatforms());
      if (extra.length === 0) return base;
      const results = await Promise.all(
        extra.map(p => backend.getGames({
          platform: p,
          limit: Math.max(PLATFORM_PAGE_SIZE, platformOffsets.get(p) ?? PLATFORM_PAGE_SIZE),
          offset: 0,
        }).catch(() => []))
      );
      return [...base, ...results.flat()];
    })
      .then(fetched => {
        if (request !== gamesRequest) return;
        const previous = games();
        const byId = new Map(previous.map(game => [game.id, game]));
        const merged = new Map<string, Game>();
        for (const game of fetched) {
          const existing = byId.get(game.id);
          const keys = Object.keys(game) as (keyof Game)[];
          const unchanged = existing && Object.keys(existing).length === keys.length
            && keys.every(key => Object.is(existing[key], game[key]));
          merged.set(game.id, unchanged ? existing : game);
        }
        const next = [...merged.values()];
        if (next.length !== previous.length || next.some((game, index) => game !== previous[index])) {
          setGames(next);
        }
      }).catch(error => {
        if (request === gamesRequest) setLoadError(error instanceof Error ? error.message : 'No se pudo actualizar la biblioteca');
        throw error;
      }).finally(() => {
        if (request === gamesRequest) {
          pendingGames = undefined;
          setIsLoading(false);
        }
      });
    pendingGames = operation;
    return operation;
  };

  const filteredGames = createMemo(() => {
    let list = games();
    const plat = selectedPlatform();
    const query = searchQuery().toLowerCase().trim();
    const favOnly = favoritesOnly();
    const limit = datasetLimit();

    if (plat && plat !== 'all') {
      list = list.filter(g => g.platform === plat);
    }

    if (favOnly) {
      list = list.filter(g => g.favorite);
    }

    if (query) {
      list = list.filter(g =>
        g.title.toLowerCase().includes(query) ||
        g.genre.toLowerCase().includes(query) ||
        g.developer.toLowerCase().includes(query)
      );
    }

    if (limit > 0 && list.length > limit) {
      list = list.slice(0, limit);
    }

    return list;
  });

  const toggleFavorite = async (gameId: string) => {
    const group = groupByVariant().get(gameId);
    const newStatus = await backend.toggleFavorite(gameId);
    const variantIds = new Set(group?.variants.map(variant => variant.id) || [gameId]);
    setGames(previous => previous.map(game => variantIds.has(game.id) ? { ...game, favorite: newStatus } : game));
  };

  const downloadGame = async (gameId: string, sourceId?: string, resumeId?: string) => {
    if (downloadingIds().has(gameId)) return;
    setDownloadError(null);
    setDownloadingIds(prev => new Set(prev).add(gameId));
    const clear = () => {
      clearPollTimer(gameId);
      setDownloadingIds(prev => {
        const next = new Set(prev);
        next.delete(gameId);
        return next;
      });
    };
    const fail = (error: unknown) => {
      const message = typeof error === 'string' ? error
        : error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
          ? error.message
          : error && typeof error === 'object' && 'details' in error && typeof error.details === 'string'
            ? error.details : 'No se pudo descargar el juego. Comprueba la fuente y la conexion.';
      setDownloadError({ gameId, message });
      clear();
    };
    const finish = async (job?: DownloadJob) => {
      if (!job) {
        fail('La descarga ya no aparece en el servidor. Vuelve a intentarlo.');
        return true;
      }
      if (job.status === 'failed' || job.status === 'cancelled') {
        fail(job.error || (job.status === 'failed' ? 'La descarga ha fallado.' : 'Descarga cancelada.'));
        return true;
      }
      if (job.status === 'completed' || job.status === 'downloaded') {
        await loadGames();
        await refreshJobs();
        if (job.status === 'downloaded') setDownloadError({ gameId, message: job.error || 'Contenido descargado; requiere preparacion.' });
        clear();
        return true;
      }
      if (job.status === 'paused') { clear(); return true; }
      return false;
    };
    try {
      const job = resumeId ? await backend.resumeDownload(resumeId) : await backend.downloadGame(gameId, sourceId);
      await refreshJobs();
      if (await finish(job)) return;
      const poll = async () => {
        pollTimers.delete(gameId);
        try {
          const jobs = await refreshJobs();
          if (!await finish(jobs.find(current => current.id === job.id))) {
            clearPollTimer(gameId);
            pollTimers.set(gameId, setTimeout(poll, 2000));
          }
        } catch (error) {
          fail(error);
        }
      };
      clearPollTimer(gameId);
      pollTimers.set(gameId, setTimeout(poll, 2000));
    } catch (error) {
      fail(error);
    }
  };

  return {
    searchJackett: (gameId: string) => backend.searchJackett(gameId),
    selectJackettResult: (gameId: string, resultId: string) => backend.selectJackettResult(gameId, resultId),
    downloadJobs, refreshJobs,
    getDownloadCandidates: (id: string) => backend.getDownloadCandidates(id),
    selectDownloadCandidate: async (id: string, path: string) => {
      await backend.selectDownloadCandidate(id, path);
      await refreshJobs();
      await loadGames();
    },
    controlDownload: async (job: DownloadJob, action: 'pause' | 'resume' | 'cancel') => {
      try {
        if (action === 'pause') {
          clearPollTimer(job.gameId);
          await backend.pauseDownload(job.id);
        } else if (action === 'cancel') {
          clearPollTimer(job.gameId);
          await backend.cancelDownload(job.id);
        } else {
          clearPollTimer(job.gameId);
          setDownloadingIds(previous => { const next = new Set(previous); next.delete(job.gameId); return next; });
          await downloadGame(job.gameId, job.sourceId, job.id);
        }
        await refreshJobs();
      } catch (error) { setDownloadError({ gameId: job.gameId, message: error instanceof Error ? error.message : 'No se pudo cambiar el estado de la descarga' }); }
    },
    retryCancelled: async (job: DownloadJob) => {
      if (job.status !== 'cancelled') return;
      await downloadGame(job.gameId, job.sourceId);
    },
    deleteCancelled: async (job: DownloadJob) => {
      await backend.deleteCancelledDownload(job.id);
      await refreshJobs();
      if (downloadError()?.gameId === job.gameId) setDownloadError(null);
    },
    uninstallGame: async (gameId: string) => {
      await backend.uninstallGame(gameId);
      closeSources();
      await Promise.all([loadGames(), refreshJobs()]);
    },
    catalogGames, catalogDownloadingIds,
    confirmSource: async () => {
      const source = sourceOptions()[sourceIndex()];
      if (!sourceGame() || sourcesLoading() || !source?.downloadable) return;
      closeSources();
      await downloadGame(source.gameId, source.id);
    },
    sourceGame, sourceOptions, releaseOptions, releaseIndex, selectRelease,
    sourcesLoading, sourcesError, sourceIndex, setSourceIndex, openSources, closeSources,
    games,
    setGames,
    selectedPlatform,
    setSelectedPlatform,
    searchQuery,
    setSearchQuery,
    favoritesOnly,
    setFavoritesOnly,
    datasetLimit,
    setDatasetLimit,
    isLoading,
    loadError,
    loadGames,
    filteredGames,
    toggleFavorite,
    downloadingIds,
    downloadError,
    downloadGame,
    loadPlatform,
    loadMorePlatform,
    searchCatalog,
    loadMoreCatalog,
    platformLoading,
    loadedPlatforms
  };
}

export type LibraryStore = ReturnType<typeof createLibraryStore>;
