# 메생이 — 실시간 캐릭터 조회 서버 (Nexon Open API 프록시)

메생이 앱의 **선택 기능**인 “닉네임으로 불러오기”를 쓰려면, Nexon Open API 키를 숨겨 둘 아주 작은 프록시 서버 하나가 필요합니다.
Nexon Open API는 요청 헤더에 API 키를 요구하는데, 이 키를 앱(브라우저·HTML·JS)에 넣으면 누구나 꺼내 볼 수 있기 때문이에요.

이 폴더의 `cloudflare-worker.js`는 Cloudflare Workers에 그대로 올릴 수 있는 **단일 파일, 외부 의존성 없는** 프록시예요. (무료 티어로 충분합니다.)

> 🔑 **이 패키지에는 API 키가 전혀 들어 있지 않습니다.**
> 키는 오직 Cloudflare의 Secret 환경 변수 `NEXON_API_KEY` 에만 저장하세요.
> 채팅·메모·깃허브·앱 번들 등에 한 번이라도 노출된 키는 폐기하고, 출시용으로 **새 프로덕션 키**를 발급받아 쓰는 것을 권장합니다.

---

## 1. 서버가 하는 일

앱(브라우저)이 호출하는 경로는 단 하나입니다.

```
GET <worker 주소>/api/character?name=<캐릭터 닉네임>
```

Worker는 Nexon Open API v1의 아래 엔드포인트를 차례로 호출해 결과를 메생이 데이터 모양으로 돌려줍니다.

| 단계 | Nexon Open API v1 | 설명 |
|---|---|---|
| 1 | `GET /maplestory/v1/id?character_name=<닉네임>` | 닉네임 → `ocid` 조회 |
| 2 | `GET /maplestory/v1/character/basic?ocid=<ocid>` | 이름·서버·직업·길드·레벨·경험치% |
| 3 | `GET /maplestory/v1/character/stat?ocid=<ocid>` | 최종 스탯(전투력·스탯공격력·보공·방무·크확·스타포스·아케인포스·어센틱포스) |
| 4 | `GET /maplestory/v1/character/item-equipment?ocid=<ocid>` | 장착 장비(이름·부위·스타포스·잠재/에디잠재 등급·옵션) |
| 5 | `GET /maplestory/v1/character/hexamatrix?ocid=<ocid>` | 6차(HEXA) 코어 목록(코어명·레벨·종류) — Worker v2.2 |

- 호출 주소: `https://open.api.nexon.com`
- 인증 헤더: `x-nxopen-api-key: env.NEXON_API_KEY` — **키는 Worker 서버 안에서만 사용되고 응답에 포함되지 않습니다.**
- `date` 쿼리는 보내지 않습니다(생략 시 Nexon API 기본값인 KST 기준 전일 데이터).
- Worker가 돌려주는 응답 예시(앱이 그대로 읽는 모양):

```json
{
  "ok": true,
  "app": "maesaengi",
  "source": "nexon-open-api",
  "fetchedAt": "2026-12-26T07:20:00.000Z",
  "dataDate": "2026-12-25T00:00+09:00",
  "character": { "name": "...", "server": "...", "job": "...", "guild": "...", "level": 275, "expPct": 42.1, "updatedDate": "2026-12-26", "updatedTime": "16:20" },
  "stats": [ { "key": "combatPower", "label": "전투력", "value": "58,200,000", "delta": "", "sub": "NEXON Open API" } ],
  "equips": [ { "name": "...", "slot": "무기", "star": 17, "pot": "L", "potText": "...", "adi": "U", "adiText": "..." } ],
  "hexaCores": [ { "name": "솔 야누스", "level": 12, "type": "공용 코어", "linkedSkills": [] } ]
}
```

- 오류 시: `{ "ok": false, "error": "character_not_found | invalid_name | missing_api_key | nexon_api_error", "message": "..." }`

---

## 2. 준비물

1. **Nexon Open API 키** — <https://openapi.nexon.com> 에서 애플리케이션을 등록하고 **출시용(프로덕션) 키**를 발급받습니다.
   - 메이플스토리 오픈 API 이용 약관·호출 한도·상업적 이용 관련 조항을 먼저 확인하세요.
2. **Cloudflare 계정** (무료) — <https://dash.cloudflare.com/sign-up>
3. **Node.js 20 이상** (Wrangler CLI 실행용)

---

## 3. 배포하기 (Cloudflare Workers)

```bash
cd server

# 1) Wrangler CLI 설치 (전역 설치가 싫으면 npx wrangler ... 로 바꿔도 됩니다)
npm install -g wrangler

# 2) Cloudflare 로그인 (브라우저 창이 열립니다)
wrangler login

# 3) API 키를 Secret 으로 저장 — 붙여넣으라는 프롬프트에 키를 입력하세요.
#    이 값은 Cloudflare에 암호화되어 저장되고, 파일이나 코드에는 남지 않습니다.
wrangler secret put NEXON_API_KEY

# 4) 배포 (wrangler.toml 의 name = "maesaengi-nexon-proxy" 사용)
wrangler deploy
```

배포가 끝나면 `https://maesaengi-nexon-proxy.<내-서브도메인>.workers.dev` 주소가 나옵니다.

### 배포 확인

```bash
# 서버 상태 + 키 설정 여부(키 값은 절대 내려오지 않음)
curl https://maesaengi-nexon-proxy.<내-서브도메인>.workers.dev/health
# → {"ok":true,"service":"maesaengi-nexon-proxy","hasKey":true}

# 실제 캐릭터 조회 테스트
curl "https://maesaengi-nexon-proxy.<내-서브도메인>.workers.dev/api/character?name=캐릭터닉네임"
```

### 로컬에서 먼저 시험하기 (선택)

```bash
cd server
wrangler dev            # http://localhost:8787 에서 실행
# .dev.vars 파일에 NEXON_API_KEY=... 를 넣으면 로컬에서도 키를 읽습니다.
#   ⚠️ .dev.vars 는 절대 커밋·압축·공유하지 마세요. (server/.gitignore 에 포함)
```

---

## 4. 앱에서 연결하기

1. `www/index.html`을 엽니다(로컬 서버 또는 배포된 앱).
2. **⚙ 설정 → 실시간 캐릭터 조회 (선택)** 으로 내려갑니다.
3. **실시간 조회 서버 주소 (선택)** 에 위 Worker 주소를 입력하고 **서버 주소 저장**을 누릅니다.
   - 예: `https://maesaengi-nexon-proxy.<내-서브도메인>.workers.dev`
   - 주소는 이 기기의 `localStorage`(`gs_api_server`)에만 저장됩니다.
4. 위쪽 **캐릭터 닉네임** 칸에 닉네임을 쓰고 **닉네임으로 불러오기**를 누르면
   기본 정보·스탯·장착 장비가 채워지고, 나머지(보스 배율·하이라이트·성장 기록)는 그대로 유지됩니다.
5. 서버 주소를 비워 두면 이 기능은 꺼진 상태이며, 앱은 샘플·직접 입력·JSON 가져오기만으로 동작합니다.
   (이때 앱은 어떤 외부 서버로도 데이터를 보내지 않습니다.)

> 앱 코드(`www/index.html`)에는 API 키도, `x-nxopen-api-key` 헤더도 들어 있지 않습니다.
> 브라우저는 사용자가 입력한 조회 서버의 `/api/character?name=...` 만 호출합니다.

---

## 5. CORS · 공개 범위 설정

- `cloudflare-worker.js`는 기본적으로 `Access-Control-Allow-Origin: *` 로 응답하고, `OPTIONS` 사전 요청에 `204`로 답합니다.
- 공개 배포 시에는 `wrangler.toml`의 `[vars] ALLOWED_ORIGIN` 에 허용할 출처를 쉼표로 지정해 좁혀 두는 것을 권장합니다.

```toml
[vars]
ALLOWED_ORIGIN = "https://<내-깃허브-아이디>.github.io,capacitor://localhost,https://localhost,http://localhost:5173"
```

- 출처 예시
  - GitHub Pages 등 웹 배포: `https://<아이디>.github.io`
  - Capacitor iOS 앱 웹뷰: `capacitor://localhost`
  - Capacitor Android 앱 웹뷰: `https://localhost` (capacitor.config.json의 `androidScheme: "https"` 기준) 또는 `http://localhost`
  - 로컬 테스트: `http://localhost:5173`
- 값은 `[vars]`(비밀 아님)이므로 커밋해도 되지만, `NEXON_API_KEY`는 반드시 `wrangler secret put` 으로만 넣으세요.

---

## 6. 보안 · 운영 체크리스트

- [ ] `www/`·앱 번들·README·깃허브 어디에도 실제 API 키가 없는가? (오직 Cloudflare Secret `NEXON_API_KEY`)
- [ ] 채팅 등으로 노출된 키는 폐기하고 새 프로덕션 키로 교체했는가?
- [ ] Cloudflare 대시보드의 **Rate limiting** 또는 WAF 규칙으로 `/api/character` 남용(호출 한도 소진)을 막았는가?
- [ ] Nexon Open API 호출 한도·약관(상업적 이용 포함)을 확인했는가?
- [ ] Worker는 `/api/character` 한 경로만 Nexon으로 중계하며, 임의 URL을 대신 호출하는 오픈 프록시가 아님 (코드에 로깅·저장 없음)
- [ ] 개인정보처리방침(`www/privacy.html`)에 “실시간 조회 시 닉네임이 설정한 조회 서버를 거쳐 NEXON Open API로 전달되며 저장되지 않음” 안내가 들어 있음

---

## 7. 다른 호스팅을 쓸 경우

Cloudflare를 쓰지 않아도 됩니다. 필요한 것은 아래 두 가지뿐이에요.

1. `GET /api/character?name=<닉네임>` 요청을 받아, 서버 환경 변수에 둔 키로 위 5개 Nexon 엔드포인트를 호출
2. 위 1장의 응답 모양(`character`, `stats`, `equips`, `hexaCores`)과 CORS 헤더(`Access-Control-Allow-Origin`, `OPTIONS` 처리)를 맞춰 반환

Vercel Serverless Functions, Netlify Functions, Supabase Edge Functions, 작은 Node/Express 서버 등 어디든 같은 로직을 옮겨 쓸 수 있습니다.

---

## 8. 자주 겪는 오류

| 응답 | 원인 · 해결 |
|---|---|
| `500 missing_api_key` | `wrangler secret put NEXON_API_KEY` 를 하지 않았거나 다른 Worker 이름으로 배포함 → 다시 설정 후 `wrangler deploy` |
| `404 character_not_found` | 닉네임 오타, 또는 존재하지 않는 캐릭터 |
| `400 invalid_name` | `name` 파라미터가 비었거나 24자를 넘음 |
| `502 nexon_api_error` | 키 만료/오용, Nexon API 호출 한도 초과, 또는 Nexon API 점검 시간대(보통 자정 전후 수집 시간) → 잠시 후 재시도 |
| 브라우저 콘솔의 CORS 오류 | `ALLOWED_ORIGIN` 에 현재 앱의 출처가 빠졌는지 확인 |
| 앱에서 “조회 서버 주소 형식이 올바르지 않아요” | `https://...` 형태인지 확인 (스킴을 빼면 자동으로 `https://` 를 붙입니다) |
