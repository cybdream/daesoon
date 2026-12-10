import { compactForSearch, requestResult, toInitialConsonants, transactionDone } from "./helpers.js";

// KO: 앱 시작, 데이터베이스 연결, 구절 적재를 담당합니다.
// EN: Handle app startup, database connection, and verse hydration.
export function createBootstrapController(deps) {
  const {
    state,
    storage,
    appCacheVersion,
    dataUrl,
    loadLocalState,
    setTodayMessage,
    bindEvents,
    applySettings,
    renderSectionGrid,
    restoreLastRead,
    renderBookmarks,
    renderReader,
    commitCurrentReadProgress,
    updateSearchMeta,
    loadHoeboIssues
  } = deps;

  async function boot() {
    setTodayMessage();
    const persisted = loadLocalState(storage);
    state.settings = { ...state.settings, ...persisted.settings };
    state.bookmarks = persisted.bookmarks;
    state.searchSort = persisted.searchSort;
    state.searchWindow = persisted.searchWindow;
    state.searchPreview = persisted.searchPreview;
    state.readHistory = persisted.readHistory;
    bindEvents();
    applySettings();
    await registerServiceWorker();
    state.db = await openDatabase();
    await ensureDatasetFresh();
    await hydrateVersesFromDB();
    renderSectionGrid();
    restoreLastRead();
    renderBookmarks();
    renderReader();
    if (state.screen === "reader") {
      commitCurrentReadProgress();
    }
    updateSearchMeta("검색 대기 중입니다.");
    loadHoeboIssues();
  }

  async function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    try {
      const registration = await navigator.serviceWorker.register(`sw.js?v=${appCacheVersion}`, {
        updateViaCache: "none"
      });
      // KO: 업데이트 확인은 기다리지 않습니다(오프라인에서 시작이 늦어지지 않게).
      registration.update().catch(() => {});
    } catch (error) {
      console.warn("ServiceWorker 등록 실패", error);
    }
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("dg-viewer-db", 1);

      req.onupgradeneeded = () => {
        const db = req.result;
        const verseStore = db.createObjectStore("verses", { keyPath: "id" });
        verseStore.createIndex("by_path", "path");
        verseStore.createIndex("by_text", "text");
      };

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  // KO: 이 앱 버전으로 이미 데이터를 넣어 두었으면 1MB 파일을 다시 받지 않습니다.
  //     받아야 하는데 실패하면(오프라인 등) 기존 IndexedDB 데이터로 계속 엽니다.
  async function ensureDatasetFresh() {
    const storedVersion = storage.getItem("dg_dataset_version");
    const storedAppVersion = storage.getItem("dg_dataset_app_version");
    if (storedVersion && storedAppVersion === appCacheVersion && (await countVerses()) > 0) {
      return;
    }

    let payload;
    try {
      const response = await fetch(`${dataUrl}?v=${appCacheVersion}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      payload = await response.json();
    } catch (error) {
      if (storedVersion && (await countVerses()) > 0) {
        console.warn("데이터 갱신 실패, 저장된 데이터로 계속합니다.", error);
        return;
      }
      throw error;
    }

    if (storedVersion !== payload.version || (await countVerses()) === 0) {
      const tx = state.db.transaction("verses", "readwrite");
      const store = tx.objectStore("verses");
      store.clear();
      payload.verses.forEach((verse) => store.put(verse));
      await transactionDone(tx);
      storage.setItem("dg_dataset_version", payload.version);
    }
    storage.setItem("dg_dataset_app_version", appCacheVersion);
  }

  function countVerses() {
    const tx = state.db.transaction("verses", "readonly");
    return requestResult(tx.objectStore("verses").count());
  }

  async function hydrateVersesFromDB() {
    const tx = state.db.transaction("verses", "readonly");
    const store = tx.objectStore("verses");
    const req = store.getAll();

    state.verses = await requestResult(req);
    state.verses.forEach((verse) => {
      verse.pathLower = verse.path.toLowerCase();
      verse.textLower = verse.text.toLowerCase();
      verse.searchText = `${verse.pathLower} ${verse.textLower}`;
      verse.searchCompact = compactForSearch(verse.searchText);
      verse.initials = verse.initials || toInitialConsonants(verse.text);
      verse.initialsCompact = compactForSearch(verse.initials);
    });
    state.verses.sort((a, b) => a.order - b.order);
    state.sections = [...new Set(state.verses.map((v) => v.section))];
  }

  return {
    boot,
    registerServiceWorker,
    openDatabase,
    ensureDatasetFresh,
    hydrateVersesFromDB
  };
}