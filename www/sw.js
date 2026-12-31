/* 메생이 PWA 오프라인 셸 서비스 워커 (v46)
 * - 앱 셸(HTML/CSS/JS/아이콘/보스 이미지/픽셀 폰트)을 캐시해 오프라인에서도 화면이 열리게 합니다.
 * - HTML 페이지 요청(내비게이션 · / · /index.html · /pc/ · /pc/index.html)은 network-first(no-store):
 *   배포 직후에는 항상 최신 HTML을 먼저 받고, 오프라인/실패/시간 초과 시에만 캐시로 폴백합니다.
 * - install: 핵심 HTML(index.html · pc/index.html)을 먼저 캐시한 뒤 나머지 자산을 캐시합니다.
 *   한 파일이 실패해도 설치가 막히지 않고(구버전 SW에 갇히지 않음) 설치가 끝난 뒤 skipWaiting으로 넘어갑니다.
 * - v39.4 — 느린 회선 대응:
 *     · install 사전 캐시는 파일당 시간 제한(4초) + 설치 전체 상한(5초)을 둬서, 느린 네트워크에서 설치가
 *       몇 분씩 "installing"에 머물며 캐시 연산을 붙잡고 페이지의 폰트·이미지 요청을 막는 일을 없앱니다.
 *     · fetch 도 캐시 조회에 시간 제한을 두고, 네트워크 조회는 HTML 8초 · 자산 8초 상한 뒤 실패로 처리합니다.
 *     · 자산 네트워크 조회가 실패하면 index.html 대신 504 응답을 돌려줘(이미지/폰트가 깨져도 페이지 로드는 계속).
 * - v45 — 빈 화면 방지(SW 교체 직후 흰 화면 버그):
 *     · activate 에서는 이전 캐시를 지우지 않고, 새 HTML 을 실제로 받아 새 캐시에 저장한 뒤에만 정리합니다.
 *       (구버전 v44 페이지가 아직 열려 있으면 새 캐시를 지워 버릴 수 있어, 이전 캐시를 폴백으로 남겨 둠)
 *     · 내비게이션 요청은 캐시가 있으면 1.5초만 네트워크를 기다리고 바로 캐시로 넘어갑니다.
 *     · 내비게이션이 실패했을 때 캐시도 없으면 빈 504 대신 "다시 시도" HTML을 돌려줍니다(흰 화면 금지).
 *     · 지우는 캐시는 maesaengi-shell-* 뿐입니다(같은 출처의 다른 앱 캐시 보존).
 *     · 페이지 쪽은 controllerchange 로 자동 새로고침하지 않습니다(교체 중 빈 화면·리로드 경합 제거).
 * - activate: clients.claim으로 즉시 교체하고(이전 캐시는 유지), 내비게이션 fetch 가 새 HTML 을 캐시한 뒤 이전 maesaengi-shell-* 캐시를 삭제합니다.
 * - message SKIP_WAITING: 페이지가 대기 중인 워커를 바로 활성화할 수 있게 합니다.
 * - CDN 폰트(jsDelivr) 등 외부 요청은 캐시하지 않고 네트워크로 보냅니다.
 * - v46 — 성장 기록의 오늘 시점 통일(실시간 캐릭터 값) · 장착 장비 하이라이트/강화 가이드에서 스타포스 불가 이벤트 장비 제외 · 사이드바·푸터 버전 표기 v46
 * - www/ 안의 파일을 바꾼 뒤 배포할 때는 아래 CACHE_NAME의 버전을 올려 주세요.
 *   (HTML 안의 SW_SHELL_CACHE 도 함께 맞춰 주세요)
 */
const CACHE_NAME = "maesaengi-shell-v46";

/* v39.4 — 느린 회선에서 멈추지 않도록 하는 시간 상한 (밀리초) */
const INSTALL_CORE_TIMEOUT_MS = 3500;   // 핵심 HTML 1개 (index.html · pc/index.html)
const INSTALL_FILE_TIMEOUT_MS = 4000;   // 사전 캐시 파일 1개
const INSTALL_TOTAL_TIMEOUT_MS = 5000;  // 나머지 자산 설치 상한 — 넘으면 남은 파일은 나중에 필요할 때 캐시
const CACHE_MATCH_TIMEOUT_MS = 1500;    // 캐시 조회가 막혔을 때 네트워크로 넘어가는 상한
const HTML_NETWORK_TIMEOUT_MS = 8000;   // HTML 네트워크 조회 (캐시 폴백이 없을 때)
const HTML_NETWORK_TIMEOUT_WITH_CACHE_MS = 1500; // v45 — 캐시 폴백이 있으면 1.5초만 기다리고 캐시로 (흰 화면 최소화)
const ASSET_NETWORK_TIMEOUT_MS = 8000;  // 그 외 같은 출처 자산 네트워크 조회

/* v45 — 먼저 캐시할 핵심 HTML (이게 준비돼야 새 버전 활성화) */
const CORE_SHELL = [
  "./",
  "./index.html",
  "./pc/",
  "./pc/index.html"
];

const APP_SHELL = [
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

/* v45 — 오래된 메생이 셸 캐시만 정리 (같은 출처의 다른 앱 캐시는 건드리지 않음) */
function pruneOldCaches() {
  return caches.keys().then(function (keys) {
    return Promise.all(
      keys.filter(function (k) { return k !== CACHE_NAME && /^maesaengi-shell-/.test(k); })
          .map(function (k) { return caches.delete(k).catch(function () { return false; }); })
    );
  }).catch(function () { /* ignore */ });
}

/* v45 — 한 번 정리했는지 표시 (SW 수명 동안 한 번만 검사) */
var oldCachePruned = false;

/* v45 — 새 캐시에 셸이 준비돼 있을 때만 이전 maesaengi-shell-* 캐시 정리 */
function maybePruneOldCaches() {
  if (oldCachePruned) return;
  shellReady().then(function (ready) {
    if (!ready) return null;
    return pruneOldCaches().then(function () { oldCachePruned = true; });
  }).catch(function () { /* ignore */ });
}

/* v45 — 구버전 페이지가 새 캐시를 비웠을 때 핵심 HTML을 조용히 다시 채움 */
function refillCoreShell(cache) {
  CORE_SHELL.forEach(function (url) {
    cache.match(url).then(function (hit) {
      if (hit) return null;
      return fetchWithTimeout(url, { cache: "reload" }, INSTALL_FILE_TIMEOUT_MS)
        .then(function (res) { return (res && res.ok) ? cache.put(url, res) : null; })
        .catch(function () { /* ignore */ });
    }).catch(function () { /* ignore */ });
  });
}

/* v45 — 새 캐시에 셸(HTML)이 하나라도 들어 있는지 */
function shellReady() {
  return caches.open(CACHE_NAME).then(function (cache) {
    var i = 0;
    function next() {
      if (i >= CORE_SHELL.length) return false;
      return cache.match(CORE_SHELL[i++]).then(function (hit) { return hit ? true : next(); });
    }
    return next();
  }).catch(function () { return false; });
}

/* v45 — 내비게이션 실패 시 캐시에서 셸 찾기 (현재 경로 → 같은 편의 셸 순서) */
function shellFallback(url) {
  var isPc = /\/pc(\/(index\.html)?)?$/i.test(url.pathname || "");
  var order = isPc
    ? ["./pc/", "./pc/index.html", "./index.html", "./"]
    : ["./index.html", "./", "./pc/", "./pc/index.html"];
  var scope = (self.registration && self.registration.scope) || self.location.href;
  var i = 0;
  function next() {
    if (i >= order.length) return Promise.resolve(null);
    var abs;
    try { abs = new URL(order[i++], scope).href; } catch (e) { return next(); }
    return caches.match(abs, { ignoreSearch: true }).catch(function () { return null; })
      .then(function (hit) { return hit || next(); });
  }
  return next();
}

/* v45 — 빈 504(흰 화면) 대신 다시 시도할 수 있는 최소 HTML */
function offlineHtmlResponse() {
  var html = '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>메생이 — 연결 중</title><style>' +
    'html,body{height:100%;margin:0;background:#141521;color:#f5f6ff;font-family:system-ui,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif}' +
    'main{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;text-align:center}' +
    'h1{margin:0;font-size:22px}p{margin:0;font-size:14px;line-height:1.6;color:#a6acc9}' +
    'button{margin-top:6px;padding:10px 18px;border:1px solid #ff8a3d;border-radius:999px;background:rgba(255,138,61,.16);color:#ffd9b8;font-size:14px;font-weight:700;cursor:pointer}' +
    '</style></head><body><main><h1>메생이</h1><p>지금 연결하지 못했어요.<br>잠시 후 다시 시도해 주세요.</p>' +
    '<button type="button" onclick="location.reload()">다시 시도</button></main>' +
    '<script>setTimeout(function(){location.reload();}, 6000);</script></body></html>';
  return new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        // v45 — 핵심 HTML을 먼저 캐시 (새 버전이 활성화되기 전에 셸이 준비되도록)
        const core = Promise.all(CORE_SHELL.map((url) =>
          fetchWithTimeout(url, { cache: "reload" }, INSTALL_CORE_TIMEOUT_MS)
            .then((res) => (res && res.ok) ? cache.put(url, res) : null)
            .catch(() => null)
        ));
        // 나머지 자산은 전체 상한(5초) 안에서, 한 파일 실패·시간 초과가 설치를 막지 않게
        const rest = Promise.all(APP_SHELL.map((url) =>
          fetchWithTimeout(url, { cache: "reload" }, INSTALL_FILE_TIMEOUT_MS)
            .then((res) => (res && res.ok) ? cache.put(url, res) : null)
            .catch(() => null)
        ));
        const restCap = sleep(INSTALL_TOTAL_TIMEOUT_MS);
        return core.then(() => Promise.race([rest, restCap]));
      })
      .catch(() => { /* 캐시를 못 채워도 설치는 끝냄: 나머지는 필요할 때 fetch 핸들러가 캐시 */ })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  // v45 — activate 에서는 이전 캐시를 지우지 않아요.
  //   구버전(v44) 페이지가 켜져 있으면 새 캐시를 지워 버릴 수 있어서, 이전 캐시를 폴백으로 남겨 두고
  //   새 HTML 을 실제로 받아 새 캐시에 저장한 뒤(내비게이션 fetch) 그때 이전 캐시를 정리합니다.
  event.waitUntil(
    self.clients.claim().catch(() => { /* ignore */ })
  );
  // v45 — 이전 캐시 정리는 활성화(claim)를 막지 않도록 4초 뒤로 미룹니다.
  //       구버전(v44) 페이지가 활성화 직후 자기 캐시 정리로 새 캐시를 비울 수 있어서,
  //       그 뒤에도 새 셸이 남아 있을 때만 정리합니다(아니면 fetch 때 다시 시도).
  setTimeout(function () { maybePruneOldCaches(); }, 4000);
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
    event.respondWith((async () => {
      const cached = await cacheMatchWithTimeout(request);
      const timeoutMs = cached ? HTML_NETWORK_TIMEOUT_WITH_CACHE_MS : HTML_NETWORK_TIMEOUT_MS;
      try {
        const res = await fetchWithTimeout(url.href, { cache: "no-store", credentials: "same-origin" }, timeoutMs);
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME)
            .then((cache) => cache.put(request, copy).then(() => { refillCoreShell(cache); }))
            .then(() => maybePruneOldCaches())
            .catch(() => { /* 캐시 저장 실패는 무시 */ });
          return res;
        }
        if (cached && res && (res.status >= 500 || !res.ok)) return cached;
        if (res) return res;
      } catch (e) { /* 네트워크 실패 · 시간 초과 → 캐시 폴백 */ }
      if (cached) return cached;
      const shell = await shellFallback(url);
      if (shell) return shell;
      return offlineHtmlResponse();
    })());
    return;
  }

  // 그 외 동일 출처 자산은 캐시 우선, 없으면 네트워크 후 캐시 저장 (v39.4 — 시간 상한)
  event.respondWith(
    cacheMatchWithTimeout(request).then((hit) => {
      if (hit) { maybePruneOldCaches(); return hit; }
      return fetchWithTimeout(request, {}, ASSET_NETWORK_TIMEOUT_MS)
        .then((res) => {
          if (res && res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .then(() => maybePruneOldCaches())
              .catch(() => { /* 캐시 저장 실패는 무시 */ });
          }
          return res;
        })
        .catch(() => new Response("", { status: 504, statusText: "Gateway Timeout" }));
    })
  );
});
