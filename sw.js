// KO: 캐시 이름은 등록 주소의 ?v= 값(app.js의 APP_CACHE_VERSION)을 따릅니다.
//     버전만 올리면 새 서비스워커가 설치되고 옛 캐시는 지워집니다.
// EN: The cache name follows the ?v= value of the registration URL (APP_CACHE_VERSION in app.js).
const VERSION = new URL(self.location.href).searchParams.get("v") || "dev";
const CACHE_NAME = `dg-viewer-cache-${VERSION}`;
const DATA_PATH = "data/scriptures.json";

// KO: 오프라인으로 앱을 띄우는 데 필요한 파일 전부 (ES 모듈 포함).
const APP_SHELL = [
  "./",
  "index.html",
  "styles.css",
  "app.js",
  "js/bootstrap.js",
  "js/helpers.js",
  "js/hoebo.js",
  "js/persistence.js",
  "js/reader.js",
  "js/search.js",
  "js/settings.js",
  DATA_PATH,
  "manifest.webmanifest",
  "icons/icon-192.svg",
  "icons/icon-512.svg"
];

// KO: 배포 경로(예: /daesoon/)와 상관없이 scope 기준으로 경로를 계산합니다.
const SCOPE_PATH = new URL(self.registration.scope).pathname;
const scoped = (rel) => new URL(rel, self.registration.scope).pathname;
const CODE_PATHS = new Set(
  APP_SHELL.filter((p) => p !== DATA_PATH && !p.startsWith("icons/")).map(scoped)
);
const DATA_FULL_PATH = scoped(DATA_PATH);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(APP_SHELL.map((p) => new Request(p, { cache: "reload" })))
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.map((key) => (key !== CACHE_NAME ? caches.delete(key) : null)))
    ).then(() => self.clients.claim())
  );
});

function putInCache(request, response) {
  if (!response || !response.ok && response.type !== "opaque") return;
  const clone = response.clone();
  caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
}

// KO: 네트워크 우선, 실패하면 캐시. 쿼리스트링(?v=)은 무시하고 찾습니다.
async function networkFirst(request, cacheKey) {
  try {
    const response = await fetch(request);
    if (response.ok) putInCache(cacheKey, response);
    return response;
  } catch (error) {
    const cached = await caches.match(cacheKey, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === "navigate") {
      const shell = await caches.match(scoped("index.html"));
      if (shell) return shell;
    }
    throw error;
  }
}

// KO: 캐시 우선. 없으면 네트워크에서 받아 저장합니다.
async function cacheFirst(request, cacheKey, options) {
  const cached = await caches.match(cacheKey, options);
  if (cached) return cached;
  const response = await fetch(request);
  putInCache(cacheKey, response);
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;

  // 페이지 이동: 항상 최신 index.html을 시도하고, 오프라인이면 캐시본.
  if (request.mode === "navigate" && sameOrigin && url.pathname.startsWith(SCOPE_PATH)) {
    event.respondWith(networkFirst(request, url.pathname.endsWith("/") ? scoped("index.html") : url.pathname));
    return;
  }

  if (sameOrigin && url.pathname === DATA_FULL_PATH) {
    // KO: 1MB 데이터는 캐시 우선. ?v= 값과 상관없이 같은 캐시본을 씁니다.
    //     새 데이터는 APP_CACHE_VERSION을 올려 새 서비스워커가 설치될 때 받습니다.
    event.respondWith(cacheFirst(request, DATA_FULL_PATH, { ignoreSearch: true }));
    return;
  }

  if (sameOrigin && CODE_PATHS.has(url.pathname)) {
    event.respondWith(networkFirst(request, url.pathname));
    return;
  }

  // 같은 출처의 나머지(예: 회보 목록)는 네트워크 우선, 아이콘·웹폰트 등은 캐시 우선.
  if (sameOrigin && !url.pathname.startsWith(scoped("icons/"))) {
    event.respondWith(networkFirst(request, url.pathname + url.search));
    return;
  }
  event.respondWith(cacheFirst(request, request).catch(() => Response.error()));
});
