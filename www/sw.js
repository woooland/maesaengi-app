/* 메생이 PWA 오프라인 셸 서비스 워커 (v43.1)
 * - 앱 셸(HTML/CSS/JS/아이콘/보스 이미지/픽셀 폰트)을 캐시해 오프라인에서도 화면이 열리게 합니다.
 * - HTML 페이지 요청(내비게이션 · / · /index.html · /pc/ · /pc/index.html)은 network-first(no-store):
 *   배포 직후에는 항상 최신 HTML을 먼저 받고, 오프라인/실패/시간 초과 시에만 캐시로 폴백합니다.
 * - install: 자산을 하나씩 개별로 캐시합니다. 한 파일이 실패해도 설치가 막히지 않고(구버전 SW에 갇히지 않음)
 *   skipWaiting으로 대기 없이 새 버전으로 넘어갑니다.
 * - v39.4 — 느린 회선 대응:
 *     · install 사전 캐시는 파일당 시간 제한(4초) + 설치 전체 상한(5초)을 둬서, 느린 네트워크에서 설치가
 *       몇 분씩 "installing"에 머물며 캐시 연산을 붙잡고 페이지의 폰트·이미지 요청을 막는 일을 없앱니다.
 *     · fetch 도 캐시 조회에 시간 제한을 두고, 네트워크 조회는 HTML 8초 · 자산 8초 상한 뒤 실패로 처리합니다.
 *     · 자산 네트워크 조회가 실패하면 index.html 대신 504 응답을 돌려줘(이미지/폰트가 깨져도 페이지 로드는 계속).
 * - activate: 현재 CACHE_NAME을 뺀 모든 이전 캐시(maesaengi-shell-* 포함)를 삭제하고
 *   skipWaiting + clients.claim으로 구버전 SW에 갇힌 탭도 즉시 새 버전으로 교체합니다.
 * - message SKIP_WAITING: 페이지가 대기 중인 워커를 바로 활성화할 수 있게 합니다.
 * - CDN 폰트(jsDelivr) 등 외부 요청은 캐시하지 않고 네트워크로 보냅니다.
 * - www/ 안의 파일을 바꾼 뒤 배포할 때는 아래 CACHE_NAME의 버전을 올려 주세요.
 *   (HTML 안의 SW_SHELL_CACHE 도 함께 맞춰 주세요)
 */
const CACHE_NAME = "maesaengi-shell-v43-1";

/* v39.4 — 느린 회선에서 멈추지 않도록 하는 시간 상한 (밀리초) */
const INSTALL_FILE_TIMEOUT_MS = 4000;   // 사전 캐시 파일 1개
const INSTALL_TOTAL_TIMEOUT_MS = 5000;  // 설치(precache) 전체 — 넘으면 남은 파일은 나중에 필요할 때 캐시
const CACHE_MATCH_TIMEOUT_MS = 1500;    // 캐시 조회가 막혔을 때 네트워크로 넘어가는 상한
const HTML_NETWORK_TIMEOUT_MS = 8000;   // HTML 네트워크 조회
const ASSET_NETWORK_TIMEOUT_MS = 8000;  // 그 외 같은 출처 자산 네트워크 조회

const APP_SHELL = [
  "./",
  "./index.html",
  "./privacy.html",
  "./manifest.json",
  "./assets/real-maesaengi.jpg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./fonts/Galmuri11.woff2",
  "./fonts/Galmuri11-Bold.woff2",
  "./bosses/adversary.png",
  "./bosses/black_mage.png",
  "./bosses/cygnus.png",
  "./bosses/damien.png",
  "./bosses/djunkel.png",
  "./bosses/dusk.png",
  "./bosses/hilde.png",
  "./bosses/kaling.png",
  "./bosses/kalos.png",
  "./bosses/limbo.png",
  "./bosses/lotus.png",
  "./bosses/lucid.png",
  "./bosses/magnus.png",
  "./bosses/orange_mushroom.png",
  "./bosses/papulatus.png",
  "./bosses/pinkbean.png",
  "./bosses/seren.png",
  "./bosses/slime.png",
  "./bosses/vellum.png",
  "./bosses/verus_hilla.png",
  "./bosses/will.png",
  "./bosses/zakum.png"
];

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

/* v39.4 — 시간 제한이 있는 fetch (AbortController 를 지원하지 않는 환경은 그대로 fetch) */
function fetchWithTimeout(input, init, timeoutMs) {
  if (typeof AbortController === "undefined" || !timeoutMs) return fetch(input, init);
  var ctrl = new AbortController();
  var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs);
  var opts = Object.assign({}, init || {}, { signal: ctrl.signal });
  return fetch(input, opts).then(function (res) {
    clearTimeout(timer);
    return res;
  }, function (err) {
    clearTimeout(timer);
    throw err;
  });
}

/* v39.4 — 캐시 조회에도 시간 제한 (설치 중 캐시 연산이 오래 붙잡고 있어도 페이지가 멈추지 않게) */
function cacheMatchWithTimeout(request) {
  var lookup = caches.match(request).catch(function () { return null; });
  return Promise.race([lookup, sleep(CACHE_MATCH_TIMEOUT_MS).then(function () { return null; })]);
}

self.addEventListener("install", (event) => {
  // 새 버전을 곧바로 활성화 대기열로 (느린 회선에서 설치가 오래 붙잡지 않게)
  try { self.skipWaiting(); } catch (e) { /* ignore */ }
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        const work = Promise.all(APP_SHELL.map((url) =>
          fetchWithTimeout(url, { cache: "reload" }, INSTALL_FILE_TIMEOUT_MS)
            .then((res) => (res && res.ok) ? cache.put(url, res) : null)
            .catch(() => null) // 한 파일 실패·시간 초과가 전체 설치를 막지 않게 (구버전 SW에 갇힘 방지)
        ));
        return Promise.race([work, sleep(INSTALL_TOTAL_TIMEOUT_MS)]);
      })
      .catch(() => { /* 캐시를 못 채워도 설치는 끝냄: 나머지는 필요할 때 fetch 핸들러가 캐시 */ })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME)   // maesaengi-shell-v13/v15/v21 ... 등 모든 이전 캐시 삭제
            .map((k) => caches.delete(k).catch(() => false))
      ))
      .then(() => self.clients.claim())
  );
});

/* 페이지(v36+ HTML)가 대기 중인 워커를 바로 활성화하도록 보내는 메시지 */
self.addEventListener("message", (event) => {
  if (event && event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

/* HTML 문서 요청인지 판별 (내비게이션 또는 / · /index.html · /pc/ · /pc/index.html) */
function isHtmlRequest(request, url) {
  if (request.mode === "navigate") return true;
  const p = url.pathname;
  return p.endsWith("/") || p.endsWith("/index.html");
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // 외부(CDN) 요청은 브라우저 기본 처리에 맡깁니다.
  if (url.origin !== self.location.origin) return;

  // HTML은 network-first + HTTP 캐시 무시(no-store) → 배포 직후 최신 화면 우선, 실패·시간 초과 시에만 캐시 폴백
  if (isHtmlRequest(request, url)) {
    event.respondWith(
      fetchWithTimeout(url.href, { cache: "no-store", credentials: "same-origin" }, HTML_NETWORK_TIMEOUT_MS)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => { /* 캐시 저장 실패는 무시 */ });
          }
          return res;
        })
        .catch(() => caches.match(request)
          .then((hit) => hit || caches.match("./index.html"))
          .catch(() => new Response("", { status: 504, statusText: "Gateway Timeout" })))
    );
    return;
  }

  // 그 외 동일 출처 자산은 캐시 우선, 없으면 네트워크 후 캐시 저장 (v39.4 — 시간 상한)
  event.respondWith(
    cacheMatchWithTimeout(request).then((hit) => {
      if (hit) return hit;
      return fetchWithTimeout(request, {}, ASSET_NETWORK_TIMEOUT_MS)
        .then((res) => {
          if (res && res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => { /* 캐시 저장 실패는 무시 */ });
          }
          return res;
        })
        .catch(() => new Response("", { status: 504, statusText: "Gateway Timeout" }));
    })
  );
});
