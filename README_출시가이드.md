# 메생이 — App Store · Google Play 출시 가이드

메이플 캐릭터 성장 기록 미니앱(`성장스토리`)을 **스토어 제출용 독립 웹앱(PWA) + Capacitor 앱 껍데기**로 정리한 패키지입니다.
비공식 팬메이드 도구이며, NEXON(넥슨)과 무관합니다.

> 이 문서는 처음 스토어에 올리는 분도 순서대로 따라 할 수 있게 적었어요.
> **⚠️ 표시가 붙은 항목(저작권 · 실시간 데이터)은 출시 전에 꼭 확인해 주세요.**
> 현재 패키지에는 보스 이미지 12종(오리지널 손그림 두들, 주황버섯 포함)과 개인정보처리방침 정보 입력이 **이미 반영**되어 있고, 실시간 캐릭터 조회용 프록시 템플릿(`server/`)도 함께 들어 있습니다.

---

## 0. 한눈에 보는 체크리스트

| # | 할 일 | 꼭 필요한가? |
|---|---|---|
| 1 | 로컬에서 웹앱 화면 확인 (`www/index.html`) | 필수 |
| 2 | `npm install` → `npx cap add ios / android`로 앱 껍데기 만들기 | 스토어 출시 시 필수 |
| 3 | ✅ `capacitor.config.json`의 `appId`를 본인 고유 번들 ID(`com.umin.maesaengi`)로 변경 완료 | 완료 |
| 4 | 앱 아이콘·스플래시 교체 (`www/icons/icon-1024.png`는 초안용) | 필수 |
| 5 | ✅ `www/bosses/*.png` — 게임 스프라이트에서 **오리지널 손그림(MS-Paint풍 두들) 12종**으로 교체 완료 | 완료 (IP 재검토 권장) |
| 6 | ✅ `www/privacy.html`·`www/index.html`의 개발자명·이메일·시행일 입력 완료 (`장우민 (우민)` · `dnalsdl224@gmail.com` · `2026년 12월 26일`) | 완료 |
| 7 | 개인정보처리방침을 웹에 올려 URL 만들기 (GitHub Pages 등) | 필수 |
| 8 | Apple Developer Program($99/년) · Google Play Console($25 1회) 가입 | 필수 |
| 9 | 실시간 캐릭터 조회(선택): `server/cloudflare-worker.js` 프록시를 배포하고 **새 프로덕션** Nexon Open API 키를 `NEXON_API_KEY` Secret으로만 저장 | 선택(없어도 수동 입력·가져오기로 동작) |

---

## 1. 패키지 구성

```
maesaengi-app/
├─ README_출시가이드.md        ← 지금 읽고 있는 문서
├─ package.json               ← Capacitor 설치·스크립트
├─ capacitor.config.json      ← appId / appName / webDir 설정
├─ .gitignore
├─ server/                    ← (선택) 실시간 캐릭터 조회용 Nexon Open API 프록시 템플릿 (키 없음)
│  ├─ cloudflare-worker.js    ← Cloudflare Workers 단일 파일 프록시
│  ├─ wrangler.toml           ← 배포 설정(name, compatibility_date, ALLOWED_ORIGIN)
│  ├─ README_API서버설정.md    ← Secret(NEXON_API_KEY) 설정 · 배포 · CORS 안내
│  └─ .gitignore              ← .dev.vars 등 로컬 비밀 파일 제외
└─ www/                       ← 앱 본체 (Capacitor의 webDir)
   ├─ index.html              ← 메인 화면 (성장 요약 / 보스 배율 / 성장 기록 + 설정·데이터 관리 모달)
   ├─ privacy.html            ← 개인정보처리방침 초안 (플레이스홀더 포함)
   ├─ manifest.json           ← PWA 매니페스트
   ├─ sw.js                   ← 오프라인 앱 셸 서비스 워커
   ├─ icons/
   │  ├─ icon-1024.png        ← 스토어 제출용 1024×1024 (알파 없음)
   │  ├─ icon-512.png         ← PWA
   │  ├─ icon-maskable-512.png
   │  ├─ icon-192.png
   │  └─ apple-touch-icon.png ← 180×180
   ├─ fonts/
   │  ├─ Galmuri11.woff2      ← 픽셀 폰트 (SIL OFL 1.1)
   │  ├─ Galmuri11-Bold.woff2
   │  └─ LICENSE.txt          ← 폰트 라이선스 (배포 시 함께 유지)
   └─ bosses/                 ← 보스/주황버섯 오리지널 손그림 12개 (220px 이하 RGBA)
      ├─ adversary.png    ├─ black_mage.png  ├─ darknell.png   ├─ gloom.png
      ├─ hilde.png        ├─ kalos.png       ├─ lucid.png      ├─ orange_mushroom.png
      ├─ seren.png        ├─ slime.png       ├─ verus_hilla.png └─ will.png
```

### 앱의 동작 요약
- 실행하면 **기기 localStorage**에 데이터를 읽어 화면을 그립니다. 처음 실행(저장값 없음)에는 `주황버섯용사`(스카니아 · 히어로 · 단풍숲) **샘플 데이터**가 자동으로 채워져 심사 화면이 비어 보이지 않습니다.
- 헤더의 **⚙ 설정** 또는 하단 **캐릭터·스펙 설정** 버튼에서 다음을 할 수 있어요.
  - 캐릭터 닉네임 · 서버 · 직업 · 길드 · 레벨 · 경험치 · 기준일 직접 입력
  - **JSON 백업** 내보내기(파일 또는 클립보드 복사) / 가져오기(파일 선택 또는 붙여넣기)
  - **샘플 데이터 불러오기** / **모두 비우기(초기화)**
- 데이터는 서버로 전송되지 않으며, 자동 조회용 외부 호출 링크나 미니앱 전용 링크는 모두 제거되어 있습니다.
- ⚙ 설정의 **실시간 캐릭터 조회 (선택)** 에 직접 배포한 Nexon Open API 프록시 주소를 넣으면 **닉네임으로 불러오기**를 쓸 수 있습니다. (기본은 꺼짐 · 서버 주소를 넣을 때만 입력한 닉네임이 그 서버로 전송)

---

## 2. 로컬에서 먼저 확인하기

Node.js 없이도 웹 화면만 먼저 볼 수 있어요.

```bash
cd maesaengi-app

# 방법 A: Python 원라인 서버 (macOS/Linux)
python3 -m http.server 5173 --directory www
# Windows는:  py -m http.server 5173 --directory www

# 방법 B: Node가 있다면
npx serve www -l 5173
```

브라우저에서 `http://localhost:5173` 접속 → 화면 확인.
- `http://localhost` 또는 `https://`에서만 서비스 워커(오프라인 캐시)가 등록됩니다. `file://`로 직접 열면 화면은 보이지만 오프라인 캐시는 동작하지 않아요.
- 개발자도구 → Application(또는 저장소) → Local Storage를 지우고 새로고침하면 “첫 실행 + 샘플 데이터” 상태를 다시 볼 수 있습니다.
- 크롬 개발자도구의 휴대폰 화면 모드(iPhone 14 Pro 등)에서 확인하면 실제 앱 비율과 가깝습니다. Safari가 있다면 iPhone Safari에서도 한 번 열어 보세요.

---

## 3. Capacitor로 iOS / Android 앱 만들기

### 3-1. 준비물

| 도구 | 비고 |
|---|---|
| Node.js 20 이상 | `node -v`로 확인. Capacitor 7 기준 |
| macOS + **Xcode** (최신 안정 버전) | iOS 빌드·시뮬레이터·업로드 (macOS에서만 가능) |
| **CocoaPods** | `brew install cocoapods` 또는 `sudo gem install cocoapods` |
| **Android Studio** (최신 안정 버전, 내장 JDK 사용) | Android 빌드·에뮬레이터·AAB 생성 |
| Apple Developer Program 계정 / Google Play Console 계정 | 4장 참고 (테스트 빌드는 무료 계정·시뮬레이터/에뮬레이터로 가능) |

### 3-2. 설치와 프로젝트 생성

```bash
cd maesaengi-app
npm install

npx cap add ios
npx cap add android
npx cap sync
```

- `ios/`, `android/` 폴더가 새로 생깁니다. (처음 한 번만 실행)
- **`appId`를 먼저 바꾸고 싶다면** `capacitor.config.json`을 수정한 **뒤에** `cap add`를 실행하세요. 순서가 가장 편합니다. (이미 만든 뒤라면 3-5 참고)
- `www/`의 내용을 수정할 때마다 `npx cap sync`로 네이티브 프로젝트에 복사해 줍니다.

### 3-3. iOS (Xcode)

```bash
npx cap open ios
```

1. Xcode 왼쪽에서 **App** 프로젝트 → **Signing & Capabilities** 탭
2. **Team**에 본인 Apple 개발자 팀 선택 → **Automatically manage signing** 체크
3. **Bundle Identifier**가 `capacitor.config.json`의 `appId`와 같은지 확인 (현재 설정값: `com.umin.maesaengi`)
4. 상단 기기 선택에서 시뮬레이터(예: iPhone 16 Pro) 또는 연결한 iPhone을 고르고 ▶ 실행
5. 실기기 테스트라면 iPhone의 개발자 모드(설정 → 개인정보 보호 및 보안 → 개발자 모드)를 켜 주세요.

### 3-4. Android (Android Studio)

```bash
npx cap open android
```

1. Android Studio가 Gradle 동기화를 마칠 때까지 기다립니다
2. 상단에서 에뮬레이터(예: Pixel 8) 또는 USB 디버깅을 켠 실기기를 선택하고 ▶ 실행
3. 릴리스용 파일 만들기: **Build → Generate Signed App Bundle / APK → Android App Bundle(.aab)** → 새 키스토어 생성(파일·비밀번호 꼭 백업!) → `release` 빌드
   - Play Console 첫 업로드부터 **AAB**가 필수입니다.
   - 키스토어(`*.jks`)와 비밀번호는 분실하면 앱 업데이트가 불가능하니 안전하게 보관하세요.

### 3-5. appId(번들 ID) 확인 — `com.umin.maesaengi` 설정 완료

`capacitor.config.json`의 `appId`는 이미 본인 고유 번들 ID인 **`com.umin.maesaengi`**로 설정되어 있습니다. (초기 예시값 `com.example.*`에서 변경 완료)
다른 값으로 바꾸고 싶을 때만 아래 순서를 따르세요 (소문자·숫자·점만, 도메인이 있으면 역순 표기가 관례).

**아직 `ios/`, `android/` 폴더를 만든 적이 없을 때 (가장 쉬움)**

1. `capacitor.config.json`의 `"appId"` 값을 바꿉니다.
2. `npx cap add ios` / `npx cap add android` 실행.

**이미 만든 뒤라면 (네이티브 설정을 손대지 않은 상태 기준)**

```bash
rm -rf ios android
# capacitor.config.json 의 appId 수정 후
npx cap add ios
npx cap add android
```

> Xcode/Android Studio에서 직접 바꾸려면: iOS는 Xcode의 Bundle Identifier, Android는 `android/app/build.gradle`의 `namespace`·`applicationId`와 `android/app/src/main/java/...` 패키지 경로까지 함께 바꿔야 해서 번거롭습니다. 처음 단계에서 바꾸는 걸 권장합니다.

### 3-6. 수정한 뒤 반영

`www/` 파일을 고쳤다면:

```bash
npx cap sync
```

그다음 Xcode/Android Studio에서 다시 실행(또는 상단 ▶). 스플래시·아이콘 변경 후에는 빌드 클린(**Product → Clean Build Folder** / **Build → Clean Project**)을 한 번 해 주면 확실합니다.

---

## 4. 출시 전 필수 준비물

### 4-1. 개발자 계정과 비용

| 스토어 | 비용 | 비고 |
|---|---|---|
| **Apple Developer Program** | **$99 / 년** | 개인(Individual) 또는 법인. Apple ID로 가입, 결제 후 승인까지 보통 1~2일. App Store Connect에서 앱 생성·심사 제출 |
| **Google Play Console** | **$25 1회** | 가입 시 신원 확인(신분증) 필요. 이후 앱 등록 |
| Google Play 개인 개발자 계정 | 무료 | 2023년 이후 만든 **개인** 계정은 새 앱 출시 전 **테스터 12명 · 14일 비공개 테스트** 요건이 있을 수 있습니다. Play Console 첫 화면의 안내를 꼭 확인하세요. (법인/조직 계정은 해당 없음) |

### 4-2. 앱 아이콘 · 스플래시

- 이 패키지의 `www/icons/icon-1024.png`는 **초안용 오리지널 아이콘**(단풍잎 엠블럼, 1024×1024, 알파 없음)입니다. 그대로 써도 되고, 더 다듬어도 됩니다.
- **App Store는 1024×1024 PNG, 알파 채널 없음**을 요구합니다. (알파가 있으면 업로드 거부)
- Android는 **적응형 아이콘**(전경 + 배경)을 권장합니다.
- 스플래시(시작 화면)와 아이콘을 한 번에 바꾸는 가장 쉬운 방법은 `@capacitor/assets`입니다.

```bash
# 1) assets 폴더를 만들고 이미지를 넣습니다 (예시 구성)
mkdir -p assets
cp www/icons/icon-1024.png assets/icon-only.png        # iOS용 (1024×1024, 알파 없음)
# Android 적응형 아이콘을 쓰려면 아래 두 파일도 준비 (1024×1024)
#   assets/icon-foreground.png  ← 투명 배경 + 가운데 여백을 둔 심볼
#   assets/icon-background.png  ← 단색 배경 (#141521)
# 스플래시: 2732×2732 PNG (로고를 가운데에 작게)
#   assets/splash.png
#   assets/splash-dark.png

# 2) 아이콘·스플래시 자동 생성 (첫 실행 시 npx가 패키지를 내려받습니다)
npx @capacitor/assets generate --android --ios \
  --iconBackgroundColor "#141521" \
  --splashBackgroundColor "#141521"

# 3) 네이티브 프로젝트에 반영
npx cap sync
```

> iOS App Store Connect에 올리는 아이콘은 1024×1024 한 장이면 되고, 나머지 크기는 자동 생성됩니다. Android Play Console에는 512×512 아이콘과 1024×500 **피처 그래픽**을 별도로 업로드합니다.

### 4-3. 앱 이름 · 버전

- 앱 표시 이름: `메생이` (`capacitor.config.json`의 `appName`, iOS `Info.plist`의 Display Name, Android `strings.xml`의 `app_name`)
- 버전: `package.json`의 `version`(예: `1.0.0`)과 Xcode **Version/Marketing Version**, Android `android/app/build.gradle`의 `versionName`·`versionCode`를 맞춰 주세요. 업데이트할 때마다 올립니다.
- `www/index.html` 하단의 `메생이 v1.0.0` 문구도 함께 맞추면 깔끔합니다. (검색: `APP_VERSION`, `foot-ver`)

### 4-4. 개인정보처리방침 URL 호스팅

스토어 제출 시 **개인정보처리방침 URL**이 필수입니다.

1. `www/privacy.html`과 `www/index.html`(출처·면책 안내 모달)의 개발자 정보는 **이미 입력되어 있습니다**.
   - 개발자: `장우민 (우민)`
   - 이메일: `dnalsdl224@gmail.com`
   - 시행일: `2026년 12월 26일`
   - 연락처·시행일이 바뀌면 두 파일에서 같은 값으로 바꿔 주세요. (대괄호로 둔 개발자명·이메일·시행일 자리표시자는 모두 제거됨)
2. 인터넷에 공개합니다. 예: **GitHub Pages**
   - 새 저장소(Public)를 만들고 `www/` 폴더 내용 전체를 업로드
   - 저장소 → Settings → Pages → Source: `Deploy from a branch` → Branch: `main` / `/ (root)` → Save
   - 잠시 뒤 `https://<깃허브아이디>.github.io/<저장소이름>/privacy.html` 주소가 생깁니다
   - `www/` 전체를 올리면 `index.html`도 함께 웹 데모로 열려서 편리합니다 (PWA로도 동작!)
   - 대안: Notion 공개 페이지, Vercel, Netlify 등 어떤 호스팅이든 괜찮습니다.
3. 입력할 곳
   - **App Store Connect** → 앱 정보 → **App Privacy** → Privacy Policy URL
   - **Google Play Console** → 앱 콘텐츠 → **개인정보처리방침** URL
4. 개인정보 설문도 “수집 안 함”으로 답합니다.
   - Apple **App Privacy**: `Data Not Collected`
   - Google Play **데이터 보안(Data safety)**: “앱이 사용자 데이터를 수집하거나 공유하지 않음”

---

## 5. 저작권(IP) 주의 — 손그림 아트웍으로 교체됨, 출시 전 한 번 더 점검

✅ **`www/bosses/` 안의 PNG 12개는 이제 게임 스프라이트가 아닌 오리지널 손그림(MS-Paint풍 납작 두들) 아트웍입니다.**
모든 이미지를 새로 생성해 교체했고, 파일 이름·크기 규격(220×220 이하, 투명 RGBA)은 그대로 유지해서 코드는 수정하지 않았습니다.
- 스타일: 아이 같은 손그림 두들 · 뚒한 검은 선 · 플랫하고 밝은 색 · 고양이 같은 어리석은 표정 12종
- `orange_mushroom.png`(전투 장면의 주인공)도 새 두들 캐릭터로 교체했고, 전투 SVG의 `scale(-1,1)` 반전에 맞춰 원본을 좌우반전해 두어 전투에서 적 쪽을 바라봅니다.
- 미리보기: `store-release/bosses-handdrawn-preview.png` (어두운 배경 그리드에 12종 나열)

**⚠️ 다만 상업적 스토어 출시 전에는 전반적인 IP/캐릭터 명칭을 한 번 더 검토해 주세요.**
- 이미지는 모두 자체 생성물이지만, 화면에 보이는 보스 이름(예: 세렌, 루시드, 검은 마법사, 듄켈, 칼로스 등)과 전투력·환산 등 용어는 게임의 명칭·세계관을 참조합니다. 개인 기록 도구로서의 정보 전달 목적 범위를 넘어 공식 콘텐츠처럼 보이지 않도록 점검하고, 필요하면 고유 이름으로 바꿔 주세요.
- 스토어 심사에서 지식재산권 침해로 거부(Apple 심사 지침 5.2.1 등)될 수 있으므로, 공개 후에는 권리자(넥슨)의 삭제 요청·신고로 앱이 내려가지 않도록 주의합니다.
- 이미지를 더 손보고 싶으면 **파일 이름만 그대로 유지**하고 아래 12개 파일을 덮어쓰면 됩니다. (`www/sw.js`의 `CACHE_NAME` 버전도 함께 올리고요)
  - `adversary.png`, `black_mage.png`, `darknell.png`, `gloom.png`, `hilde.png`, `kalos.png`, `lucid.png`, `orange_mushroom.png`, `seren.png`, `slime.png`, `verus_hilla.png`, `will.png`(신규 거미 보스)
  - 크기: 정사각형 기준 220×220 이하 권장(투명 PNG). 전투 SVG는 `xMidYMid meet`로 비율을 유지해 그려요.
- 대안(참고)
  1. **직접 그린 픽셀 아트**(무료 도구: Piskel, Aseprite 체험판, Figma 등)
  2. **라이선스가 명확한 무료 에셋** — CC0(퍼블릭 도메인) 픽셀 몬스터 팩 (예: Kenney.nl, OpenGameArt의 CC0 항목). 사용 전 각 에셋의 라이선스 표기를 꼭 확인하세요.
  3. **이모지/도형** — PNG 대신 간단한 SVG·이모지(🍄, 👹 등)로 바꿔도 전투 장면이 성립합니다.
- `www/icons/*` 아이콘은 이 패키지에서 새로 그린 오리지널 이미지라 교체 없이 써도 안전합니다.
- 추가로, 앱 이름·스크린샷·스토어 설명에 “메이플스토리” 공식 로고·브랜드 이미지를 쓰지 말고, **“비공식 팬메이드 · NEXON과 무관”** 문구를 유지해 주세요. (앱 화면 하단과 “출처·면책 안내” 모달에 이미 들어 있습니다)
- 상표 주의: 스토어 앱 이름은 `메생이`처럼 게임 상표와 구분되는 이름을 쓰고, 부제·설명에는 “메이플 성장 기록”처럼 정보 전달 목적으로만 언급하는 편이 안전합니다.

---

## 6. 실시간 데이터 안내 (직접 입력 · 선택적 Nexon Open API 프록시)

이 앱은 원래 개인 비서가 매일 아침 성장 기록을 자동으로 갱신해 주는 방식으로 쓰던 미니앱 화면을 스토어용으로 독립시킨 것입니다.
스토어 앱에는 그 개인 AI 비서가 없어서, 아래 방식을 씁니다.

| 방식 | 현재 상태 | 설명 |
|---|---|---|
| ① 직접 입력 + JSON 가져오기 | **지금 바로 동작** | ⚙ 설정에서 캐릭터 정보를 직접 입력하거나, 백업 JSON을 붙여넣기/파일로 불러오기. 오프라인에서도 동작 |
| ② Nexon Open API 실시간 조회(선택) | **클라이언트 + 프록시 템플릿 준비됨** | `server/cloudflare-worker.js`를 배포하고 ⚙ 설정의 **실시간 조회 서버 주소**에 연결하면 **닉네임으로 불러오기**가 켜집니다 |

### ②를 켜는 방법 (간단 요약 — 자세한 내용은 `server/README_API서버설정.md`)

1. **Nexon Open API** (<https://openapi.nexon.com/>) 에서 **출시용(프로덕션) 키**를 새로 발급받습니다. (이용 약관·호출 제한·상업적 이용 관련 조항을 먼저 확인하세요)
2. `server/` 폴더에서 프록시를 Cloudflare Workers에 배포합니다.
   ```bash
   cd server
   npm install -g wrangler
   wrangler login
   wrangler secret put NEXON_API_KEY   # 키는 여기서만 입력 (파일·코드·앱 번들에 절대 넣지 않음)
   wrangler deploy
   ```
   - 프록시가 호출하는 Nexon Open API v1 엔드포인트: `/maplestory/v1/id`, `/maplestory/v1/character/basic`, `/maplestory/v1/character/stat`, `/maplestory/v1/character/item-equipment`
   - 앱은 `GET <서버주소>/api/character?name=<닉네임>` 한 경로만 호출하며, `www/index.html`에는 API 키도 `x-nxopen-api-key` 헤더도 없습니다.
   - 공개 배포 시에는 `wrangler.toml`의 `ALLOWED_ORIGIN`으로 허용 출처를 좁혀 두세요.
3. 앱의 **⚙ 설정 → 실시간 캐릭터 조회 (선택)** 에 배포한 서버 주소를 넣고 **서버 주소 저장** → 닉네임 입력 → **닉네임으로 불러오기**.
   - 불러오면 기본 정보·스탯·장착 장비가 채워지고 보스 배율·하이라이트·성장 기록은 유지됩니다.
   - 서버 주소를 비워 두면 이 기능은 꺼져 있으며, 앱은 어떤 외부 서버로도 데이터를 보내지 않습니다.
4. 프록시를 쓰면 “닉네임을 서버를 거쳐 Nexon API로 보낸다”는 사실이 생깁니다. `www/privacy.html` 3·5절에는 이 안내가 이미 반영되어 있으니, **App Privacy / 데이터 보안 설문**도 그에 맞게 답해 주세요. (예: “입력한 닉네임은 캐릭터 조회를 위해서만 서버를 거쳐 Nexon API로 전달되며 저장하지 않습니다”)

> 지금 패키지는 ①만으로도 완전하게 동작합니다(샘플 데이터 + 수동 입력 + 백업/가져오기). 심사용으로도 충분하니, ②는 출시 후 업데이트로 붙여도 됩니다.
> 🔑 채팅·메모 등으로 한 번이라도 노출된 API 키는 폐기하고, 출시용은 반드시 **새 프로덕션 키**를 Secret으로만 저장하세요.

---

## 7. App Store / Google Play 심사 가이드라인 메모

### Apple App Store
- **4.2 Minimum Functionality** — “웹사이트를 포장한 수준”으로 보이지 않아야 합니다. 이 앱은 주간 그래프(SVG), 보스 배율 전투 애니메이션, 장비 분석, 로컬 저장·백업이 모두 기기 안에서 동작하고 오프라인에서도 열리므로 통과 가능성이 높습니다. 첫 실행에 **샘플 데이터로 화면이 가득 채워지는 점**도 장점이에요.
- **2.1 App Completeness** — 자리표시자(대괄호로 둔 안내 문구)나 깨진 링크를 남기지 마세요. (현재 패키지의 개발자 정보 자리표시자는 모두 채워져 있습니다) 심사 메모에 “로그인·계정 없이 오프라인으로 동작하는 개인 기록 도구이며, 첫 실행 시 샘플 데이터가 표시됩니다”라고 적어 두면 심사자가 이해하기 쉽습니다.
- **5.2.1 Intellectual Property** — 5장의 보스 아트웍은 오리지널 손그림으로 교체되었으나, 보스 이름·용어 등 전반적인 IP 검토는 출시 전에 한 번 더 해 주세요.
- **5.1.1 Privacy** — 데이터 수집 없음 → App Privacy “Data Not Collected”. 개인정보처리방침 URL 필수.
- **앱 이름/부제**: `메생이` / 부제 예: `메이플 성장 기록 노트`. “공식”, “NEXON” 등 오인 표현 금지.
- **카테고리**: 유틸리티(Utilities) 권장. 게임 카테고리도 가능하지만 도구 성격이 더 맞습니다.
- **연령 등급**: 유해 콘텐츠 없음 → 4+ (전체 이용가).
- **기기 지원**: iPhone 전용으로 줄이면 iPad 스크린샷 요구가 없어집니다. (Xcode → Target → General → Deployment Info → Devices: iPhone)
- **스크린샷 규격(2026년 기준 최신 요구는 App Store Connect 안내 확인)**: iPhone 6.9인치(또는 6.7인치) 1장 이상 필수, 1290×2796 등.

### Google Play
- **앱 콘텐츠 설문**: 광고 없음, 앱 내 구매 없음, 데이터 수집/공유 없음, 로그인 필요 없음(“모든 기능을 별도 가입 없이 사용 가능”).
- **개인정보처리방침 URL** 입력 필수.
- **스토어 등록정보**: 앱 이름(30자), 짧은 설명(80자), 자세한 설명(4000자), **앱 아이콘 512×512**, **피처 그래픽 1024×500**, 휴대전화 스크린샷 2장 이상(예: 1080×1920).
- **개인 개발자 계정 비공개 테스트**: 4-1의 12명·14일 요건이 있다면 테스트 기간을 미리 잡아 두세요.
- **콘텐츠 등급 설문**(IARC): 폭력·성적 콘텐츠 없음 → 전체 이용가 수준.
- **타깃 API 레벨**: 최신 Android Studio로 빌드하면 최신 요구사항을 자동으로 충족합니다.

### 심사용 스크린샷 촬영 팁
- 샘플 데이터 상태에서 세 탭(성장 요약 / 보스 배율 / 성장 기록)을 각각 캡처하면 화면 구성이 잘 드러납니다.
- “샘플 데이터” 배지는 샘플 상태에서만 보이므로, 실제 캐릭터(또는 샘플) 상태에서 캡처해도 됩니다.

---

## 8. 제출 전 최종 체크리스트

- [x] `capacitor.config.json`의 `appId`가 본인 고유 ID(`com.umin.maesaengi`)로 설정되어 있는가?
- [x] `www/bosses/*.png` 12개를 오리지널 손그림 두들로 교체했는가? (교체 완료 · 상업 출시 전 IP/명칭 재검토 권장)
- [x] `www/privacy.html`의 개발자명·이메일·시행일을 실제 값으로 바꿨는가? (`장우민 (우민)` · `dnalsdl224@gmail.com` · `2026년 12월 26일`)
- [x] `www/index.html`의 “출처·면책 안내” 모달 이메일도 바꿨는가? (`dnalsdl224@gmail.com`)
- [ ] 개인정보처리방침 URL이 외부에서 열리는가? (시크릿 창에서 확인)
- [ ] 앱 아이콘(1024×1024, 알파 없음)을 App Store Connect / Play Console에 올렸는가?
- [ ] 앱 버전이 `1.0.0`으로 통일되어 있는가?
- [ ] 실기기 또는 시뮬레이터에서 첫 실행(저장값 삭제 후) → 샘플 데이터 표시 → 설정 저장 → JSON 내보내기/가져오기 → 초기화가 모두 동작하는가?
- [ ] 오프라인(비행기 모드)에서 앱이 열리고 데이터가 유지되는가?
- [ ] App Privacy “Data Not Collected” / 데이터 보안 “수집·공유 없음”으로 답했는가? (실시간 조회 프록시를 쓰는 경우, 닉네임이 서버를 거쳐 전달된다고 설문에 답해야 함)
- [ ] (선택) 실시간 캐릭터 조회를 쓸 때만: `server/cloudflare-worker.js` 배포 + `NEXON_API_KEY` Secret 설정 + `ALLOWED_ORIGIN` 제한했는가?
- [ ] 저장소·앱 번들·README 어디에도 실제 Nexon API 키가 없는가?
- [ ] 스토어 설명과 스크린샷에 “비공식 팬메이드 · NEXON과 무관” 취지가 들어갔는가?

---

## 9. 업데이트 배포 워크플로

1. `www/` 파일 수정 (화면·내용·버전 문구)
2. `www/sw.js`의 `CACHE_NAME` 버전을 올리기 (현재 `maesaengi-shell-v2`)
3. `package.json`의 `version`, Xcode Marketing Version + Build, Android `versionName` + `versionCode`(+1) 올리기
4. `npx cap sync`
5. Xcode: **Product → Archive** → Distribute App → App Store Connect
6. Android Studio: **Build → Generate Signed App Bundle** → Play Console에 새 버전 업로드
7. 스토어 설명·개인정보처리방침이 바뀌었다면 함께 갱신

> `www/privacy.html`은 앱과 별도로 웹에도 다시 올려 주세요(내용이 같으면 그대로 두어도 됩니다).

---

## 10. 문제 해결 (FAQ)

**Q. 앱을 열면 흰 화면이에요.**
- `capacitor.config.json`의 `"webDir": "www"`와 `www/index.html` 위치를 확인하고 `npx cap sync`를 다시 실행하세요. Xcode/Android Studio에서 Clean Build 후 재실행.

**Q. `npx cap add ios`가 실패해요.**
- macOS인지, Xcode가 설치되어 있는지, CocoaPods(`pod --version`)가 설치되어 있는지 확인하세요. `brew install cocoapods` 후 다시 실행.

**Q. Android 빌드에서 JDK 오류가 나요.**
- Android Studio에 포함된 JDK를 쓰도록 설정하세요(File → Settings → Build Tools → Gradle → Gradle JDK: Embedded JDK / 17 이상). Node는 20 이상이 필요합니다.

**Q. 화면을 고쳤는데 앱에 반영이 안 돼요.**
- `npx cap sync`를 실행했는지 확인하고, 앱을 완전히 종료 후 재실행 / Clean Build. 웹(PWA)으로 볼 때는 `www/sw.js`의 `CACHE_NAME`을 올리거나 사이트 데이터를 지우세요.

**Q. iPhone에서 “JSON 파일 내보내기”가 저장되지 않아요.**
- iOS 웹뷰 특성상 파일 다운로드가 제한될 수 있습니다. 설정 창의 **JSON 클립보드 복사**로 복사해 메모 앱에 붙여넣어 보관하세요. (가져오기는 “붙여넣은 JSON 불러오기”로 동작)

**Q. 앱 데이터를 완전히 지우고 싶어요.**
- ⚙ 설정 → **모두 비우기 (초기화)** → 샘플 데이터로 돌아가려면 **샘플 데이터 불러오기**. 앱을 삭제해도 데이터가 함께 지워집니다.

**Q. 폰트가 다르게 보여요.**
- 픽셀 폰트(Galmuri11)는 `www/fonts/`에 포함되어 오프라인에서도 적용됩니다. 본문 폰트(Pretendard)는 CDN에서 불러오며, 오프라인에서는 시스템 폰트로 자연스럽게 대체됩니다.

**Q. 이 앱을 웹(PWA)으로도 배포할 수 있나요?**
- 네. `www/` 폴더를 그대로 GitHub Pages·Vercel·Netlify 등에 올리면 `manifest.json` + `sw.js` 덕분에 “홈 화면에 추가”로 설치형 웹앱처럼 쓸 수 있습니다.

**Q. “닉네임으로 불러오기”가 안 돼요.**
- ⚙ 설정 → 실시간 캐릭터 조회의 **조회 서버 주소**가 비어 있으면 이 기능은 꺼져 있습니다. `server/README_API서버설정.md`대로 `cloudflare-worker.js`를 배포하고 주소를 넣어 주세요.
- 주소가 맞는데도 오류가 나면 `curl "<서버주소>/health"`로 `hasKey: true`인지(Secret 설정 여부), `curl "<서버주소>/api/character?name=닉네임"`이 정상 응답하는지 확인하세요.
- Nexon API는 보통 자정 전후 수집 시간대에 일시적으로 조회가 실패할 수 있으니 잠시 후 다시 시도하세요.

---

## 라이선스 메모

- **Galmuri11** 픽셀 폰트: SIL Open Font License 1.1 (`www/fonts/LICENSE.txt` 참고, 폰트 파일과 함께 배포 시 라이선스 유지)
- **Pretendard**: SIL Open Font License 1.1 (CDN으로 불러옴)
- 앱 코드·UI·아이콘: 이 프로젝트용으로 새로 작성됨
- **⚠️ `www/bosses/*.png`**: 이 프로젝트용으로 새로 생성한 오리지널 손그림(MS-Paint풍 납작 두들) 아트웍 12종 (게임 스프라이트 아님). 다만 보스 이름 등 게임 명칭 참조는 상업 출시 전 한 번 더 검토하세요 (5장 참고)
- **`server/cloudflare-worker.js`**: 이 프로젝트용으로 새로 작성된 프록시 템플릿 (API 키 미포함, 키는 배포 환경의 `NEXON_API_KEY` Secret으로만 저장)
- 메이플스토리 및 관련 명칭·이미지·상표의 권리는 NEXON 및 각 권리자에게 있습니다. 이 앱은 비공식 팬메이드이며 넥슨과 무관합니다.
