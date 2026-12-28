/* 메생이 PWA 오프라인 셸 서비스 워커 (v27)
 * - 앱 셸(HTML/CSS/JS/아이콘/보스 이미지/픽셀 폰트)을 캐시해 오프라인에서도 화면이 열리게 합니다.
 * - HTML 페이지 요청(내비게이션 · / · /index.html · /pc/ · /pc/index.html)은 network-first(no-store):
 *   배포 직후에는 항상 최신 HTML을 먼저 받고, 오프라인/실패 시에만 캐시로 폴백합니다.
 * - activate 시 현재 CACHE_NAME을 뺀 모든 이전 캐시(maesaengi-shell-* 포함)를 삭제하고
 *   skipWaiting + clients.claim으로 구버전 SW에 갇힌 탭도 즉시 새 버전으로 교체합니다.
 * - CDN 폰트(jsDelivr) 등 외부 요청은 캐시하지 않고 네트워크로 보냅니다.
 * - www/ 안의 파일을 바꾼 뒤 배포할 때는 아래 CACHE_NAME의 버전을 올려 주세요.
 */
const CACHE_NAME = "maesaengi-shell-v27";

const APP_SHELL = [
  "./",
  "./index.html",
  "./privacy.html",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./fonts/Galmuri11.woff2",
  "./fonts/Galmuri11-Bold.woff2",
  "./bosses/adversary.png",
  "./bosses/black_mage.png",
  "./bosses/darknell.png",
  "./bosses/gloom.png",
  "./bosses/hilde.png",
  "./bosses/kalos.png",
  "./bosses/lucid.png",
  "./bosses/orange_mushroom.png",
  "./bosses/seren.png",
  "./bosses/slime.png",
  "./bosses/verus_hilla.png",
  "./bosses/will.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME)   // maesaengi-shell-v13/v15/v21/v22/v23/v26 등 모든 이전 캐시 삭제
            .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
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

  // HTML은 network-first + HTTP 캐시 무시(no-store) → 배포 직후 최신 화면 우선, 실패 시에만 캐시 폴백
  if (isHtmlRequest(request, url)) {
    event.respondWith(
      fetch(url.href, { cache: "no-store", credentials: "same-origin" })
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
          .then((hit) => hit || caches.match("./index.html")))
    );
    return;
  }

  // 그 외 동일 출처 자산은 캐시 우선, 없으면 네트워크 후 캐시 저장
  event.respondWith(
    caches.match(request).then((hit) => {
      if (hit) return hit;
      return fetch(request)
        .then((res) => {
          if (res && res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => { /* 캐시 저장 실패는 무시 */ });
          }
          return res;
        })
        .catch(() => caches.match("./index.html"));
    })
  );
});
