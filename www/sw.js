/* 메생이 PWA 오프라인 셸 서비스 워커 (v53)
 * - v53 — 📱 PC 사이드바 QR 클릭 → QR 확대 모달(원본 340px · 스프링·기울기 오픈 + 단풍/반짝이 파티클 12개 · 배경/×/닫기/Esc 닫기 · 포커스 복귀) · 셸 버전만 v53으로 올림(로직 동일)
 * - v52 — 📱 PC 사이드바 QR(두들 QR · img/maesaengi-qr.webp · 성장 타임라인 아래 흰 카드 104px) 추가 · 셸 버전만 v52로 올림(로직 동일)
 * - 앱 셸(HTML/CSS/JS/아이콘/보스 이미지/픽셀 폰트)을 캐시해 오프라인에서도 화면이 열리게 합니다.
 * - v51 — 🧮 경험치 토글 계산기: 도핑 토글 합산(localStorage) · 도핑/소비형 부스터 구별 · 아이템 상세설명 · 대표 사냥터 28곳·마릿수·1시간/부스터 1회 예상 경험치 · 아이콘 4종 추가(img/exp · loading=lazy 로 그때 캐시)
 * - v50 — 📈 경험치 탭 신설: 부스터·버프 추경 적용 여부(공식 아이콘 img/exp/*.png) · 한계 수련(한눈에 보기에서 이동)
 *     · 레벨업 필요 경험치·폭증 구간(Lv.260~300) · 필터 pills · 이미지는 loading=lazy 로 그때 캐시
 * - v49.4 — 📘 직업 가이드 어빌리티: 줄임말(보공·상추뎀·벞지·크확·재사용·패시브·메획·아획·일몹뎀) → KMS 인게임 풀네임 48직업 288줄 · 긴 문구 줄바꿈·'또는' 구분
 * - v49.3 — 📘 직업 가이드 스킬·코강: 넥슨 공식 스킬 아이콘 404종(img/skills/*.png · loading=lazy 로 그때 캐시) · 연무장 딜점유율 XX.X% · 공용/특수 코어 사용률 배지
 * - v49.2 — 📘 직업 가이드 링크 스킬 카드 = 공식 KMS 링크 스킬 이름(data/job-guide-48.js 의 name) · '6차 순서 ↗' 서브탭은 기존 HEXA 로드맵으로 바로 이동
 * - v49.1 — 📘 직업 가이드 48직업 공식 일러스트(img/jobs/*.webp · t/*.webp) 추가 · 이미지와 data/job-guide-48.js 는
 *     APP_SHELL 에 넣지 않고 직업 가이드 탭을 처음 열 때 loading="lazy" 로 불러와 그때 캐시됩니다(설치 속도 영향 없음).
 * - v49 — 📘 직업 가이드 (전 직업 48종) 추가 · data/job-guide-48.js 는 설치(APP_SHELL)에 넣지 않고
 *     직업 가이드 탭을 처음 열 때 지연 로드 → 캐시 우선(handleAssetRequest)으로 그때 캐시됩니다 (설치 속도 영향 없음).
 *     data/hexa-eff-48.js 와 같은 지연 자산 방식입니다.
 * - v48.1 — 보스 배율 🟢 여유(200~499%) / 💨 순삭(500%↑, 기본 접힘 · 맨 아래) 분리 + 필터 칩·라벨 갱신 · 셸 버전만 v48-1로 올림(로직 동일)
 * - v48 — 한계 수련 · 경험치 효율 카드(PC·모바일) + 강화 시뮬레이터 공식 기댓값 요약 박스(PC)
 * - v47 — 재방문 브라우저의 구버전 HTML 고착 버그 수정:
 *     · HTML 요청(내비게이션 · / · /index.html · /pc/ · /pc/index.html · *.html)은 항상 network-first.
 *       fetch 에 cache:"no-store" 를 줘서 HTTP 캐시의 낡은 HTML 을 받지 않고, 2.8초 안에 응답이 없을 때만 캐시로 폴백합니다.
 *     · 캐시 조회는 "현재 셸 캐시(CACHE_NAME) 안에서만" 합니다(v46 까지는 caches.match 전역 조회라
 *       옛 maesaengi-shell-v45 캐시의 HTML 을 먼저 집어 낡은 화면이 계속 나왔음).
 *     · 새 HTML 을 받으면 요청 URL 과 함께 정규 경로(쿼리 제외)로도 CACHE_NAME 에 저장해
 *       ?view= 같은 쿼리·오프라인 폴백에서도 최신 HTML 을 씁니다.
 *     · activate 에서 maesaengi-shell-* 옛 캐시를 전부 지운 뒤 clients.claim() 합니다
 *       (설치 단계에서 핵심 HTML 을 새 캐시에 먼저 채운 뒤 skipWaiting 하므로 지워도 빈 화면이 안 납니다).
 *     · 자산(이미지·폰트·JS 데이터)은 캐시 우선으로 빠르게 유지합니다.
 * - install: 핵심 HTML(index.html · pc/index.html)을 파일당 시간 제한(3.5초)으로 먼저 캐시한 뒤
 *   나머지 자산을 전체 상한(5초) 안에서 캐시하고 skipWaiting() 합니다. 한 파일이 실패해도 설치가 막히지 않습니다.
 * - 오프라인/시간 초과: 현재 셸 캐시의 같은 편 HTML(PC → 모바일 순)로 폴백하고, 캐시도 없으면
 *   빈 504(흰 화면) 대신 "다시 시도" HTML을 돌려줍니다.
 * - message SKIP_WAITING: 페이지가 대기 중인 워커를 바로 활성화할 수 있게 합니다.
 * - CDN 폰트(jsDelivr) 등 외부 요청은 캐시하지 않고 네트워크로 보냅니다.
 * - 지우는 캐시는 maesaengi-shell-* 뿐입니다(같은 출처의 다른 앱 캐시 보존).
 * - www/ 안의 파일을 바꾼 뒤 배포할 때는 아래 CACHE_NAME의 버전을 올려 주세요.
 *   (HTML 안의 SW_SHELL_CACHE 도 함께 맞춰 주세요)
 */
const CACHE_NAME = "maesaengi-shell-v53";

/* 느린 회선에서 멈추지 않도록 하는 시간 상한 (밀리초) */
const INSTALL_CORE_TIMEOUT_MS = 3500;   // 핵심 HTML 1개 (index.html · pc/index.html)
const INSTALL_FILE_TIMEOUT_MS = 4000;   // 사전 캐시 파일 1개
const INSTALL_TOTAL_TIMEOUT_MS = 5000;  // 나머지 자산 설치 상한 — 넘으면 남은 파일은 나중에 필요할 때 캐시
const CACHE_MATCH_TIMEOUT_MS = 1500;    // 캐시 조회가 막혔을 때 네트워크로 넘어가는 상한
const HTML_NETWORK_TIMEOUT_MS = 2800;   // v47 — HTML 은 항상 network-first, 이 시간 안에 안 오면 캐시 폴백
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
  "./img/maesaengi-qr.webp",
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

/* 시간 제한이 있는 fetch (AbortController 를 지원하지 않는 환경은 그대로 fetch) */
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

/* 캐시 조회에도 시간 제한 */
function withTimeout(promise, ms, fallback) {
  return Promise.race([
    promise.catch(function () { return fallback; }),
    sleep(ms).then(function () { return fallback; })
  ]);
}

/* HTML 문서 요청인지 판별 (내비게이션 또는 / · /index.html · /pc/ · /pc/index.html · *.html) */
function isHtmlRequest(request, url) {
  if (request.mode === "navigate") return true;
  const p = url.pathname;
  return p.endsWith("/") || p.endsWith(".html");
}

/* v47 — 현재 셸 캐시에서만 HTML 찾기 (옛 캐시의 낡은 HTML 을 절대 집지 않음) */
async function matchShellHtml(request, url) {
  try {
    const cache = await caches.open(CACHE_NAME);
    const lookups = [
      cache.match(request),
      cache.match(request, { ignoreSearch: true }),
      cache.match(url.origin + url.pathname, { ignoreSearch: true })
    ];
    for (const p of lookups) {
      const hit = await withTimeout(p, CACHE_MATCH_TIMEOUT_MS, null);
      if (hit) return hit;
    }
  } catch (e) { /* ignore */ }
  return null;
}

/* v47 — 오프라인 폴백: 현재 셸 캐시의 같은 편 HTML 순서로 */
async function shellFallback(url) {
  const isPc = /\/pc(\/(index\.html)?)?$/i.test(url.pathname || "");
  const order = isPc
    ? ["./pc/", "./pc/index.html", "./", "./index.html"]
    : ["./", "./index.html", "./pc/", "./pc/index.html"];
  const scope = (self.registration && self.registration.scope) || self.location.href;
  try {
    const cache = await caches.open(CACHE_NAME);
    for (const rel of order) {
      let abs;
      try { abs = new URL(rel, scope).href; } catch (e) { continue; }
      const hit = await withTimeout(cache.match(abs, { ignoreSearch: true }), CACHE_MATCH_TIMEOUT_MS, null);
      if (hit) return hit;
    }
  } catch (e) { /* ignore */ }
  return null;
}

/* 빈 504(흰 화면) 대신 다시 시도할 수 있는 최소 HTML */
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

/* v47 — 새 HTML 을 현재 셸 캐시에 저장 (요청 URL + 쿼리 없는 정규 경로) */
function storeHtml(request, url, responseCopy) {
  return caches.open(CACHE_NAME).then(function (cache) {
    const canonical = url.origin + url.pathname;
    if (canonical === request.url) return cache.put(request, responseCopy);
    const second = responseCopy.clone();
    return Promise.all([
      cache.put(request, responseCopy).catch(function () { return null; }),
      cache.put(canonical, second).catch(function () { return null; })
    ]);
  }).catch(function () { /* 캐시 저장 실패는 무시 */ });
}

/* v47 — HTML: 항상 네트워크 먼저(HTTP 캐시 무시, 2.8초 상한) → 실패/시간 초과 시에만 현재 셸 캐시로 폴백 */
async function handleHtmlRequest(request, url, event) {
  try {
    const res = await fetchWithTimeout(url.href, { cache: "no-store", credentials: "same-origin" }, HTML_NETWORK_TIMEOUT_MS);
    if (res && res.ok) {
      const put = storeHtml(request, url, res.clone());
      if (event && event.waitUntil) event.waitUntil(put);
      return res;
    }
  } catch (e) { /* 오프라인 · 시간 초과 → 캐시 폴백 */ }

  const cached = await matchShellHtml(request, url);
  if (cached) return cached;
  const shell = await shellFallback(url);
  if (shell) return shell;
  return offlineHtmlResponse();
}

/* 자산(이미지·폰트·JS 데이터): 캐시 우선 → 없으면 네트워크 후 현재 셸 캐시에 저장 */
async function handleAssetRequest(request, event) {
  try {
    const cache = await caches.open(CACHE_NAME);
    const hit = await withTimeout(cache.match(request), CACHE_MATCH_TIMEOUT_MS, null);
    if (hit) return hit;
    const res = await fetchWithTimeout(request, {}, ASSET_NETWORK_TIMEOUT_MS);
    if (res && res.ok && res.type === "basic") {
      const put = cache.put(request, res.clone()).catch(function () { return null; });
      if (event && event.waitUntil) event.waitUntil(put);
    }
    return res;
  } catch (e) {
    // 캐시도 없고 네트워크도 실패 → 빈 504 (이미지·폰트가 깨져도 페이지 로드는 계속)
    return new Response("", { status: 504, statusText: "Gateway Timeout" });
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        // v47 — 핵심 HTML을 먼저 캐시 (새 버전이 활성화되기 전에 셸이 준비되도록, 파일당 시간 제한)
        const core = Promise.all(CORE_SHELL.map((url) =>
          fetchWithTimeout(url, { cache: "reload" }, INSTALL_CORE_TIMEOUT_MS)
            .then((res) => (res && res.ok) ? cache.put(url, res).catch(() => null) : null)
            .catch(() => null)
        ));
        // 나머지 자산은 전체 상한(5초) 안에서, 한 파일 실패·시간 초과가 설치를 막지 않게
        const rest = Promise.all(APP_SHELL.map((url) =>
          fetchWithTimeout(url, { cache: "reload" }, INSTALL_FILE_TIMEOUT_MS)
            .then((res) => (res && res.ok) ? cache.put(url, res).catch(() => null) : null)
            .catch(() => null)
        ));
        const restCap = sleep(INSTALL_TOTAL_TIMEOUT_MS);
        // 핵심 HTML 이 캐시된 뒤에만 skipWaiting (새 버전이 먼저 활성화되어 빈 화면이 되는 일 방지)
        return core.then(() => Promise.race([rest, restCap]));
      })
      .catch(() => { /* 캐시를 못 채워도 설치는 끝냄: 나머지는 필요할 때 fetch 핸들러가 캐시 */ })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  // v47 — 옛 maesaengi-shell-* 캐시를 전부 지우고(현재 셸 캐시만 남김) 즉시 페이지를 넘겨받습니다.
  //   install 이 핵심 HTML 을 새 캐시에 먼저 채운 뒤 skipWaiting 하므로, 옛 캐시를 지워도 빈 화면이 안 납니다.
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME && /^maesaengi-shell-/.test(k))
            .map((k) => caches.delete(k).catch(() => false))
      ))
      .catch(() => { /* ignore */ })
      .then(() => self.clients.claim().catch(() => { /* ignore */ }))
  );
});

/* 페이지가 대기 중인 워커를 바로 활성화하도록 보내는 메시지 */
self.addEventListener("message", (event) => {
  if (event && event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // 외부(CDN) 요청은 브라우저 기본 처리에 맡깁니다.
  if (url.origin !== self.location.origin) return;

  if (isHtmlRequest(request, url)) {
    event.respondWith(handleHtmlRequest(request, url, event));
    return;
  }

  event.respondWith(handleAssetRequest(request, event));
});
