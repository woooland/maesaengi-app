# 메생이 — 스토어 등록 정보 초안 (App Store · Google Play)

> 그대로 복사·붙여넣기 해서 스토어 콘솔에 넣을 수 있게 정리한 초안입니다.
> 앱 이름: **메생이** · 버전: `1.0.0` · 번들 ID: `com.umin.maesaengi`
> 공통 면책 문구: **본 앱은 비공식 팬메이드 기록 도구이며 NEXON(넥슨)과 무관합니다.**

---

## 1. 공통 링크 · 연락처

| 항목 | 값 |
|---|---|
| 개인정보처리방침 URL (Privacy Policy URL) | https://woooland.github.io/maesaengi-app/privacy.html |
| 지원 URL (Support URL) | https://woooland.github.io/maesaengi-app/ |
| 마케팅 URL (Marketing URL, 선택) | https://woooland.github.io/maesaengi-app/ |
| 지원 이메일 (Support Email) | dnalsdl224@gmail.com |
| 개발자명 | 장우민 (우민) |

---

## 2. App Store (iOS)

### 앱 이름 (App Name, 30자 이내)
```
메생이
```
(2자)

### 부제 (Subtitle, 30자 이내)
```
주간 경험치·전투력 성장 기록
```
(16자)

### 키워드 (Keywords, 100자 이내 · 쉼표 구분 · 공백 없이)
```
메이플,성장기록,경험치,전투력,보스배율,환산,스펙업,장비분석,스타포스,잠재,메생이,주간그래프
```
(51자)

### 카테고리 (Category)
- **주 카테고리: 게임 (Games)** — 게임 캐릭터의 성장 기록을 다루는 팬메이드 도구이며, 만우절 그림판 스타일 보스 배율 연출·전투 장면 등 게임적인 표현 요소가 많아 사용자가 '게임' 카테고리에서 자연스럽게 찾을 수 있습니다.
- **보조 카테고리: 유틸리티 (Utilities)** — 그래프·장비 분석·JSON 백업/복원 등 기록 관리 도구 성격.
- 참고: 정식 게임이 아닌 기록 도구이므로 심사 시 "비공식 팬메이드 기록 도구"임을 App Review Notes에 명시합니다. (라이프스타일보다는 게임/유틸리티 조합 권장)

### 연령 등급 (Age Rating)
```
전체 이용가 (4+)
```
- 폭력성·선정성·도박·광고 없음. (만우절 낙서 스타일의 보스 그림은 귀엽고 단순한 두들 형태)

### App Review Notes (한국어)
```
안녕하세요. '메생이'는 메이플스토리 이용자가 자신의 캐릭터 성장 기록을 정리하는 비공식 팬메이드 기록 도구입니다. NEXON(넥슨)과 무관합니다.

- 첫 실행 시 별도 로그인·회원가입 없이 샘플 데이터('주황버섯용사')가 미리 채워져 있어 바로 모든 화면(성장 요약 / 보스 배율 / 성장 기록)을 확인할 수 있습니다.
- 모든 데이터는 기기 내부 로컬 저장소(localStorage)에만 저장되며, 서버로 전송·수집하지 않습니다.
- 설정 창의 '실시간 캐릭터 조회'는 선택 기능으로, 사용자가 직접 입력한 Nexon Open API 프록시 서버 주소가 있을 때만 동작합니다. 입력하지 않으면 네트워크 요청 자체가 없습니다.
- 기타 문의: dnalsdl224@gmail.com
```

### App Review Notes (English — short)
```
Hi, 'Maesaengi' is an unofficial fan-made growth record tool for MapleStory players. It is not affiliated with NEXON.

- On first launch, sample data ('주황버섯용사') is pre-populated, so every screen (Growth Summary / Boss Multiplier / Growth History) works immediately with no login or sign-up.
- All data is stored only in the device's local storage (localStorage); nothing is collected or sent to our servers.
- The optional 'Live Character Lookup' feature only works when the user enters their own Nexon Open API proxy server URL in Settings. Without it, the app makes no network requests.
- Contact: dnalsdl224@gmail.com
```

### App Privacy (App Store Connect 설문 요약)
- **Data Not Collected (수집하는 데이터 없음)** — 기기 내부 로컬 저장소에만 보관.
- (선택) 실시간 캐릭터 조회용 프록시 서버 주소를 사용자가 직접 입력해 쓰는 경우에만 입력한 닉네임이 해당 서버를 거쳐 Nexon Open API로 전달되며 저장하지 않는다는 점을 개인정보처리방침에 안내하고 있습니다.

---

## 3. Google Play Store (Android)

### 앱 이름 (App Name, 30자 이내)
```
메생이 · 메이플 성장 기록
```
(14자)

### 짧은 설명 (Short Description, 80자 이내)
```
주간 경험치·전투력 그래프, 보스 배율, 장비 상위 % 분석까지 — 메이플 성장을 한눈에
```
(49자)

### 자세한 설명 (Full Description, 4000자 이내)
```
메생이는 메이플 캐릭터의 성장 기록을 한눈에 정리해 주는 비공식 팬메이드 기록 도구입니다.
매일의 경험치와 전투력 변화, 보스 격파 배율, 장착 장비의 수준을 귀엽고 단순한 그림으로 한 화면에 보여 줍니다.

■ 주요 기능

1) 주간 경험치·전투력 그래프
- 최근 일주일의 경험치·전투력 변화를 한눈에 보여 주는 주간 성장 그래프
- 보스 전투력 / 환산(380) / 헥사환산 지표를 버튼으로 전환하며 비교
- 오늘의 핵심 성장 요약 카드

2) 만우절 그림판 스타일 보스 배율 연출
- 주황버섯용사가 직접 그린 듯한 MS Paint 낙서 스타일의 보스 12종(오리지널 두들 아트)과 함께
  보스별 배율 게이지를 유쾌하게 표현
- 어제 대비 상승폭, 우세 구간 진입, 솔플 가능 여부를 한눈에 확인

3) 장착 장비 상위 % 분석 & 필터
- 부위별 장착 장비를 잠재 기댓값 기준 상위 %로 분석
- 강화·교체 가이드와 기댓값 안내
- 업그레이드 필요 부위만 골라 보는 필터

4) 성장 기록
- 일별 성장 로그와 주간 성장 기록을 날짜별로 확인

5) 로컬 JSON 백업 · 복원
- 내 기록을 JSON 파일로 내보내기 / 가져오기
- 기기를 바꾸거나 기록을 백업해 둘 때 간편하게 사용

6) 선택형 넥슨 Open API 실시간 조회
- 설정에서 프록시 서버 주소를 직접 입력하면 캐릭터 닉네임으로 기본 정보·스탯·장착 장비를 불러올 수 있습니다.
- 입력하지 않아도 수동 입력과 백업/복원 기능으로 모든 기능을 사용할 수 있습니다.

■ 데이터 보관과 개인정보
- 계정·로그인 없이 바로 사용할 수 있습니다.
- 모든 데이터는 기기 내부 로컬 저장소에만 보관되며, 개발자는 어떤 개인정보도 수집하지 않습니다.
- 앱을 삭제하면 저장된 데이터도 함께 삭제되며, JSON 백업으로 미리 내보내 둘 수 있습니다.

■ 안내
- 본 앱은 비공식 팬메이드 기록 도구이며 NEXON(넥슨)과 무관합니다.
- 게임 명칭과 일부 용어는 정보 전달 목적으로만 사용하며, 공식 앱이 아닙니다.
- 개인정보처리방침: https://woooland.github.io/maesaengi-app/privacy.html
```

### 앱 카테고리 (Category)
- **주 카테고리: 게임 (게임 > 도구)** — 게임 이용자를 위한 팬메이드 기록 도구이며 보스 배율·전투 장면 등 게임 표현 요소가 포함됩니다.
- **보조 카테고리: 도구 (유틸리티)** — 그래프·장비 분석·백업 등 기록 관리 기능.
- 추천 이유: '게임'으로 찾는 이용자 유입에 맞으면서, 정식 게임이 아닌 도구임을 설명에 명시한다. (스토어 정책상 '도구'로 분류해도 무방)

### 콘텐츠 등급 (Content Rating / IARC 설문)
```
전체 이용가 (3세 이상 / 만 4세 이상 권장)
```
- 폭력·성적 콘텐츠·도박·약물·공포 요소 없음 → 전체 이용가 수준.
- 만우절 낙서 스타일의 보스 그림은 단순한 귀여운 두들이며 공포·잔혹 표현 없음.

### Data Safety (데이터 보안 설문 요약)
- **수집하는 데이터 없음 (No data collected)**
- **공유하는 데이터 없음 (No data shared)**
- 모든 데이터는 기기 내부에만 저장됨 (앱 삭제 시 삭제)
- (선택) 실시간 캐릭터 조회용 프록시 서버 주소를 사용자가 직접 입력해 쓰는 경우에만 닉네임이 해당 서버를 거쳐 Nexon Open API로 전달되며 저장하지 않음 → 설문에서 해당 사실을 안내하고 개인정보처리방침과 일치시킴
- 데이터 전송 시 HTTPS 사용

---

## 4. App Privacy / Data Safety 공통 요약

> **수집하는 데이터 없음 — 기기 내부 로컬 저장소에만 보관**

- 개발자는 어떠한 개인정보·이용 기록도 수집·저장·판매·공유하지 않습니다.
- 계정/로그인 없음. 모든 기록은 기기 내부 저장소에만 저장됩니다.
- 이용자가 '내보내기'로 만든 JSON 파일은 이용자가 직접 관리합니다.
- 선택형 실시간 조회는 사용자가 직접 서버 주소를 입력하고 실행할 때만 닉네임이 해당 서버→Nexon Open API로 전달되며, 서버에 저장하지 않습니다.

---

## 5. 제출용 자산 체크 (참고)

| 자산 | 규격 | 준비 상태 |
|---|---|---|
| 앱 아이콘 | 1024×1024 PNG (알파 없음) | `www/icons/icon-1024.png` |
| 피처 그래픽 (Play) | 1024×500 PNG/JPG | 별도 제작 필요 |
| 스크린샷 (iOS 6.7"/6.5", Play 휴대전화) | 세로 1080×1920 등 2장 이상 | 샘플 데이터('주황버섯용사') 상태에서 3개 탭 촬영 권장 |
| 개인정보처리방침 | 공개 URL | https://woooland.github.io/maesaengi-app/privacy.html |
| 앱 버전 | 1.0.0 | `package.json`과 동일 |
