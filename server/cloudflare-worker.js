/**
 * 메생이 — Nexon MapleStory Open API 프록시 (Cloudflare Worker) v2.15
 * ------------------------------------------------------------------
 * 브라우저(앱)는 이 Worker의 아래 엔드포인트만 호출합니다.
 *   GET /api/character?name=<닉네임>[&fresh=1|&nocache=1]
 *                                            캐릭터 기본 정보 · 스탯 · 장착 장비(아이콘 포함)
 *                                            + 장비 프리셋(1·2·3) · 어빌리티 프리셋(1·2·3) 자동 분류
 *                                            + 하이퍼스탯 프리셋 1·2·3 (투자량 · 공식 비율 기반 추정 전투력 · 최고 프리셋)
 *                                            + 전투력 변동 원인(cpChangeReason — 직전 유효 날짜 스냅샷과 전면 비교)
 *                                            + 캐릭터 카드 뱃지 요약(badges — 생성일 · 해방 · 유니온 · 아티팩트 · 무릉도장)
 *   GET /api/growth-history?name=<닉네임>[&from=YYYY-MM-DD&to=YYYY-MM-DD][&fresh=1|&nocache=1]
 *                                            생성일부터 현재까지 전체 성장 타임라인 (표본 시점)
 *                                            from/to를 주면 그 기간만 표본 조회 + 기간 델타 계산
 *   GET /api/sunday-maple[?fresh=1]          썬데이 메플 최신/다음 공지 한 줄 (Nexon 이벤트 공지)
 *   GET /health                             상태 확인 (버전 · 엔드포인트 목록)
 *
 * v2.15 변경 — 미니 트랩맨(miniTrapman): 스캐너·공격 에이전트용 안전한 미끼 미로
 *   · 정상 경로(/health · /api/*)가 모두 빗나간 요청 중 흔한 탐색 경로만 미끼 미로로 보냅니다.
 *       - 정확 일치: /.env · /.env.local · /.env.production · /.git/config · /admin · /administrator · /wp-admin ·
 *         /wp-login.php · /phpmyadmin · /backup.sql · /db.sql · /config.json · /debug/config · /actuator/env ·
 *         /.aws/credentials · /server-status · /api/keys · /api/v1/keys · /api/v1/secrets · /api/v1/admin
 *       - 접두사 미로: /internal/* · /vault/* · /handover/* · /ops/* · /legacy/* (끝없이 이어지는 결정적 체인)
 *     그 밖의 모르는 경로는 기존과 똑같이 404 (기존 CORS 규칙 그대로).
 *   · 순수 JS 결정적 생성(저장소 0 · subrequest 0): 시드 = env.TRAP_SECRET(기본값 내장) + 정규화 경로 → 같은 요청은 항상 같은 응답
 *       - 값은 전부 DEC_ 접두 플레이스홀더(실제 비밀·실제 주소·실제 사용자 정보 없음). 응답 헤더/본문에 미끼 표시 없음
 *       - 각 페이지에 다음 단계 링크 2~3개가 있어 계속 따라가도 끝없이 이어집니다
 *   · 미로 전용 IP 한도(메모리 · isolate 단위): 분당 15회(TRAP_RATE_PER_MIN) · KST 하루 120회(TRAP_RATE_PER_DAY)
 *       - 초과 시 429 + Retry-After (일반 API 엣지 Rate Limit 120/분과 별개 · 정상 경로에는 영향 0)
 *       - 메모리 상태는 isolate 마다 따로라 재시작 시 초기화됩니다(무료 요금제 보호용 완충 장치)
 *   · 지연(sleep) 없음 — Workers 벽시계/비용을 쓰지 않고 미로 자체로 시간을 쓰게 합니다
 *   · 로그: console.log 에만 { event: "trapman_hit", path, kind, depthHint, ipHash, ts } (IP 는 해시만)
 *   · /health version "2.15" · patch "2.15.0" · features 에 "miniTrapman" 추가 (기존 16개 전부 유지 · 미끼 경로는 노출 안 함)
 *   · 정상 엔드포인트 · CORS 화이트리스트 · 보안 헤더 · 기존 엣지 Rate Limit · subrequest 예산 변화 없음
 *
 * v2.14 변경 — 경험치 %p 공식 수정 + 썬데이 메플 배너 데이터(/api/sunday-maple)
 *   · 경험치 상승량(%p): 레벨업 시 레벨 수만큼 100%p를 더하던 오류 수정
 *       - 같은 레벨: 현재 % - 이전 %
 *       - 1업 이상(버닝·비약 포함): (100 - 이전 %) + 현재 %   예) 96% → Lv.+1 1% = +5%p
 *       - /api/growth-history 의 summary.expDeltaPct · recent7d/30d.expDeltaPct · range.expDeltaPct 모두 동일
 *   · /api/sunday-maple: Nexon Open API /maplestory/v1/notice-event(1회) + 공식 이벤트 목록 페이지(1회)를
 *     서버에서 확인해 제목에 '썬데이/선데이'가 들어간 공지를 골라 돌려줍니다 (추가 API 키 노출 없음).
 *       { ok, today, source, item: { title, url, date, start, end, status: "today"|"upcoming"|"past" } | null,
 *         items: [...], workerVersion }
 *       - status 기준: 오늘 진행 중 → today · 가장 가까운 예정 → upcoming · 최근 지난 공지 → past
 *       - 엣지 캐시 1,800초(항목 없음 600초) · fresh=1 이면 우회 · 다른 API 와 같은 CORS 화이트리스트/보안 헤더
 *       - 실패해도 200 + item: null (프론트는 배너를 조용히 숨김)
 *   · /health version "2.14" · patch "2.14.0" · features 에 "sundayMaple" 추가 (기존 15개 전부 유지)
 *
 * v2.13 변경 — 보안 강화(securityHardening): 출처 화이트리스트 · 입력 검증 · 남용 방어 · 보안 헤더
 *   · CORS/Origin 화이트리스트: 기본 허용 출처는 https://woooland.github.io 하나뿐입니다.
 *       - 다른 사이트 Origin 이 붙은 브라우저 요청은 403 Forbidden (Access-Control-Allow-Origin 미부여)
 *       - Access-Control-Allow-Origin: * 제거 · 허용된 요청 Origin 을 그대로 echo + Vary: Origin
 *       - Origin 헤더가 없는 curl/서버/아침리포트 직접 호출은 기존처럼 허용
 *       - env.ALLOWED_ORIGINS (쉼표 목록 · 기본값 덮어쓰기) · env.ALLOWED_ORIGIN(구 이름) 호환
 *       - env.ALLOW_LOCALHOST=1 → http(s)://localhost · 127.0.0.1 (임의 포트) 허용
 *       - Origin: null (file:// 로컬 파일 등)은 기본 차단 · env.ALLOW_NULL_ORIGIN=1 로만 허용
 *   · name 검증 강화: 1~12자 한글/영문/숫자만 허용 (그 외 400 invalid_name)
 *   · from/to 기간 상한: 두 날짜가 모두 있을 때 최대 1830일(5년) — 초과 시 400 invalid_range
 *   · fresh=1 쿨다운: 같은 캐릭터·경로에 20초(FRESH_COOLDOWN_SEC) 내 재요청은 넥슨 우회 없이 캐시 응답
 *                    (X-Fresh-Throttled: 1 헤더 · 넥슨 API 쿼터 소진 방어)
 *   · 엣지 Rate Limit: IP + 1분 버킷, 기본 분당 120회 (RATE_LIMIT_PER_MIN · RATE_LIMIT_DISABLED=1 로 조정)
 *       - 초과 시 429 rate_limited + Retry-After (일반 사용에는 걸리지 않는 여유치)
 *   · 보안 응답 헤더: X-Content-Type-Options: nosniff · Referrer-Policy: strict-origin-when-cross-origin · X-Frame-Options: DENY
 *   · 오류 응답에서 내부 상세(예외 메시지 · 스택 · URL) 제거 (nexonError 코드만 유지)
 *   · /health version "2.13" · patch "2.13.0" · features 에 "securityHardening" 추가 (기존 14개 전부 유지)
 *   · subrequest 최악값 변화 없음 (≤ 50 · 보안 기능은 추가 fetch 0회)
 *
 * v2.12 변경 — 캐릭터 카드 뱃지용 프로필 요약(badges)
 *   · 현재 날짜 /api/character 조회에서 Nexon Open API 2개를 추가 조회 (현재 날짜 전용 · 과거 스냅샷·성장 표본에는 넣지 않음):
 *       - GET /maplestory/v1/user/union        → union_level · union_grade · union_artifact_level · union_artifact_exp · union_artifact_point
 *       - GET /maplestory/v1/character/dojang  → dojang_best_floor · dojang_best_time(초) · date_dojang_record
 *     엣지 캐시: 현재 날짜 1,800초(30분, UNION_INFO · DOJANG_INFO) · fresh=1 이면 우회 · past 날짜 7일
 *     실패·미지원(400/404)·일시 오류는 null (비차단 — 캐릭터 조회 전체가 깨지지 않음).
 *     일시 오류(429·5xx·네트워크)는 두 엔드포인트 합쳐 최대 BADGE_RETRY_BUDGET(1)회만 1회 재시도.
 *   · /api/character 최상위 필드 badges 추가 (기존 createdDate · liberationClear 등 기존 필드는 그대로 유지):
 *       { createdDate, daysSinceCreate, liberationClear,
 *         unionLevel, unionGrade, artifactLevel, artifactExp, artifactPoint,
 *         dojangFloor, dojangTime, dojangRecordDate }
 *     - union_artifact_point 는 Nexon Open API 가 2026-12-17 이후 null 로 내려줄 수 있음 (그대로 null 유지)
 *     - 값이 없으면 null · 키는 항상 존재
 *   · 도전과제(업적) API(/maplestory/v1/user/achievement)는 계정 단위 목록만 제공(ocid·캐릭터별 등급 없음)이라 넣지 않음
 *   · subrequest 예산 (기존 EXTRA_RETRY_BUDGET 4 → 3 로 조정, 최악 경우에도 ≤ 50):
 *       id 1 + 현재 basic 1 + 현재 확장 12(+재시도 3) + hexamatrix 1(+1) + skill grade 6·5 2(+2)
 *       + 직전 basic 탐색 3일(+일시 오류 재시도 3) + 직전 확장 12(+재시도 3) + 길드 3
 *       + union·dojang 2(+공유 재시도 1) = 최악 50 ≤ 50 (무료 한도 준수)
 *   · /health version "2.12" · patch "2.12.0" · features 에 "badges" · "unionSummary" 추가 (기존 features 전부 유지)
 *
 * v2.11 변경 — 전 캐릭터 스타포스 Δ전투력 시뮬레이션용 기준 스탯(statContext)
 *   · /api/character 최상위 필드 statContext 추가 — 이미 조회 중인 /character/stat.final_stat 만으로
 *     만든다 (추가 Nexon API 호출 0 · subrequest 증가 0 · 엣지 캐시/응답 구조 변경 없음)
 *       { STR, DEX, INT, LUK, attackPower, magicPower,
 *         bossDmg, dmg, critDmg, ignoreDef, combatPower, mainStatKey }
 *     - STR/DEX/INT/LUK · attackPower(공격력) · magicPower(마력) · combatPower(전투력): 정수 (없으면 null)
 *     - bossDmg(보스 몬스터 데미지) · dmg(데미지) · critDmg(크리티컬 데미지) · ignoreDef(방어율 무시):
 *       소수 2자리 숫자 (없으면 null)
 *     - mainStatKey: 직업(character_class)의 주스탯 "STR" | "DEX" | "INT" | "LUK"
 *       (제논·데몬어벤져 등 특수 직업이나 판정 불가 직업은 null)
 *   · stat 응답이 없으면 statContext: null (키는 항상 존재)
 *   · /health version "2.11" · patch "2.11.0" · features 에 "statContext" 추가
 *
 * v2.10 변경 — HEXA 실제 스킬 아이콘(skillIcons)
 *   · /maplestory/v1/character/skill?ocid=...&character_skill_grade=6 · 5 를 현재 날짜에서만 각 1회 병렬 조회
 *     - 과거 날짜 스냅샷(CP_EXTRA_ENDPOINTS · fetchExtraForDate) · 성장 표본에는 넣지 않음
 *     - 엣지 캐시: 현재 날짜 1,800초(30분, HEXA_SKILLS) · 과거 날짜 7일 · fresh=1 우회
 *     - 일시 오류(429·5xx·네트워크) 1회 재시도(추가 subrequest 최대 2) · 400/404는 null (비차단)
 *     - subrequest 최악 45 + 2(grade 6·5) + 2(재시도) = 49 ≤ 50 (무료 한도 준수)
 *   · hexaMatrix 확장 (실패·매칭 없음이면 기존 응답 그대로 유지 — 프론트 SVG 폴백):
 *       cores[].icon = 정확히 매칭된 실제 넥슨 skill_icon URL (없으면 null)
 *       skillIcons = { 스킬명: skill_icon URL } 맵 (6차 스킬 우선, 5차 스킬 보완)
 *     매칭: linkedSkills 중 이름 형태 → 코어명 정확 일치 → 정규화(공백·'강화'·'VI' 제거) 일치 (6차 → 5차)
 *   · /health version "2.10" · patch "2.10.0" · features 에 "skillIcons" 추가
 *
 * v2.9 변경 — HEXA 코어 강화 로드맵(hexaMatrix)
 *   · /maplestory/v1/character/hexamatrix 1개 추가 (기존 hexamatrix-stat 은 그대로 유지)
 *     - 과거 날짜 스냅샷(CP_EXTRA_ENDPOINTS · fetchExtraForDate)에는 넣지 않아 과거·성장 조회 비용 증가 없음
 *     - /api/character 현재 날짜 조회에서만 1회 병렬 조회 (subrequest 최대 33 + 일시 오류 재시도 1 = 34 ≤ 50)
 *     - 엣지 캐시: 현재 날짜 1,800초(30분) · 과거 날짜 7일 (fresh=1 이면 우회) — 코어 레벨은 자주 안 바뀜
 *     - 일시 오류(429·5xx·네트워크) 1회 재시도, 400/404(6차 전직 전 등 데이터 없음)는 null
 *   · /api/character 응답에 hexaMatrix 추가:
 *       { cores: [{ name, type, level(0~30), linkedSkills: [hexa_skill_id...] }] }
 *     (응답이 없거나 실패하면 hexaMatrix: null — 기존 필드는 그대로 유지)
 *   · /health version "2.9" · patch "2.9.0" · features 에 "hexaMatrix" 추가
 *
 * v2.8.2 핫픽스 (version 2.8 유지 · /health patch "2.8.2") — 불완전 응답이 엣지 캐시에 굳는 버그 수정
 *   · 원인: NEXON Open API 개발 단계 한도(초당 5회 · 429 OPENAPI00007)에 걸려 확장 스냅샷/성장 표본 중
 *     일부가 일시 오류로 비면, 그 결과(부분 cpChangeReason 또는 빠진 날짜)를 그대로 200 응답으로
 *     엣지 캐시(90초/300초)에 저장해 같은 지역의 모든 요청이 그 불완전한 응답을 받았습니다.
 *   · 확장 스냅샷(fetchExtraForDate): 12개를 한꺼번에 쏘지 않고 EXTRA_BATCH_SIZE(4)개씩 묶어 조회 +
 *     일시 오류(429·5xx·네트워크) 항목만 최대 EXTRA_RETRY_BUDGET(4)개 재시도 (400/404 데이터 없음은 재시도 안 함)
 *   · 직전 날짜 스냅샷(fetchPrevSnapshot): 어제 basic 조회가 일시 오류면 1회 재시도 후에만 더 이전 날짜로 넘어감
 *   · 성장 표본(handleGrowthHistory): GROWTH_BATCH_SIZE(2) 날짜씩 조회 + 일시 오류 표본을 최대
 *     GROWTH_RETRY_BUDGET(6)개 재시도. 그래도 일시 오류로 비면 응답에 partial: true 표시
 *   · cpChangeReason.partial("장비"·"세트효과" 등 어느 한쪽 스냅샷이 비어 diff를 못 한 경우 true),
 *     응답 최상위 cpReasonComplete, 성장 응답 partial — 불완전하면 응답 엣지 캐시에 저장하지 않음
 *
 * v2.8.1 핫픽스 (version 2.8 유지 · /health patch "2.8.1") — NEXON Open API 실제 final_stat 키 반영
 *   · NEXON API는 보스 데미지 스탯을 "보스 몬스터 데미지"로 반환(기존 코드의 "보스 몬스터 공격 시 데미지"는 다른 이름).
 *   · buildHyperCpContext: "보스 몬스터 데미지" 우선 조회 + "보스 몬스터 공격 시 데미지" 폴백
 *     → 실데이터에서 hyperStatEstCP cpMethod "formula-ratio" · estimatedCP 계산 활성화 (기존엔 부키 누락으로 level-sum-fallback)
 *   · STAT_PICKS bossDmg: "보스 몬스터 데미지" 우선 조회(legacy 키 호환) → /api/character stats에 bossDmg 포함
 *   · 다른 final_stat 키(데미지·크리티컬 데미지·공격력·마력·STR/DEX/INT/LUK 등)는 실제 응답과 동일함을 확인
 *   · /health version 2.8 고정 · patch "2.8.1" 추가 · features 기존 9개 그대로 유지
 *
 * v2.8 변경 — 속도 최적화 · Cloudflare Cache API(caches.default) 엣지 캐싱(edgeCache)
 *   · 캐시 키 = 정규화된 URL(경로 + 정렬된 파라미터) + 날짜 + Worker 버전.
 *     NEXON_API_KEY · Origin · 요청 헤더는 캐시 키/응답에 절대 포함하지 않습니다.
 *     caches.default 가 없는 환경(로컬/테스트)에서는 모든 캐시 함수가 안전한 no-op.
 *   · TTL
 *       - /id (닉네임 → ocid): 7일 (사실상 불변)
 *       - 과거 날짜(date < 오늘 KST) Nexon 응답: 7일 (이미 끝난 날짜는 절대 안 바뀜)
 *       - 과거 날짜 데이터 없음(400/404/빈 응답): 6시간 (일시적 5xx·429 는 캐시하지 않음)
 *       - 현재 날짜(date 생략/오늘) Nexon 응답: 90초
 *       - 길드(/guild/id · /guild/basic): 6시간
 *       - /api/character 응답: 90초 · /api/growth-history 응답: 300초
 *   · fresh=1 또는 nocache=1 이면 현재(비과거) 캐시를 건너뛰고 새로 조회해 캐시를 갱신.
 *     과거 날짜 · ocid · 길드 캐시는 그대로 재사용합니다.
 *   · 응답 헤더 X-Cache: HIT|MISS, 본문 meta.cache("hit"|"miss") · growth-history edgeCache("hit"|"miss")
 *   · 같은 isolate 안에서 동시에 같은 Nexon URL 을 부르면 1회 fetch 로 합칩니다(in-flight dedupe).
 *   · /health version 2.8, features 에 "edgeCache" 추가 (기존 features 전부 유지)
 *
 * v2.7 변경 — 하이퍼스탯 프리셋 전투력 공식 비율 추정(hyperStatEstCP)
 *   - KMS 전투력 공식의 핵심 인자만으로 프리셋별 추정 전투력을 직접 계산:
 *       CP ∝ (4 × 주스탯 + 부스탯) × 공마 × (1 + (데미지% + 보공%) / 100) × (1.35 + 크뎀% / 100)
 *     · 방무·크확·경험치·일몹뎀·드롭·메소·스탠스·상태이상 내성·방어력·DF/TF·아케인포스는 전투력 계산에서 제외
 *     · 현재 활성 프리셋의 final_stat 값(주스탯·부스탯·공마·데미지·보공·크뎀)에
 *       프리셋별 하이퍼스탯 증가량 차이(Δ)를 더해 비율을 계산:
 *       estimatedCP = round(현재 전투력 × factor(프리셋) / factor(활성 프리셋))
 *     · 하이퍼스탯 주스탯/부스탯 증가량은 % 미적용 고정 스탯 → (4×주스탯 + 부스탯)에 직접 더함
 *     · 하이퍼스탯 공마(+3/lv)는 고정 공마로 현재 공격력/마력에 직접 더함 (% 적용 여부는 세부 보정 제외)
 *     · 제논·데몬어벤져 등 특수 직업이거나 필요한 스탯이 없으면 cpMethod = "level-sum-fallback"
 *       (v2.6 투자 레벨 합 기준 bestPresetNo 유지, estimatedCP = null)
 *   - hyperStatPresets 확장: cpMethod("formula-ratio"|"level-sum-fallback") · cpFormulaNote ·
 *     각 프리셋에 estimatedCP(정수) · estimatedDelta(현재 활성 프리셋 대비) · estimatedRatio(활성 대비 비율, 소수 4자리)
 *   - bestPresetNo 는 estimatedCP 가 가장 높은 프리셋 (fallback 시 기존 bossLevels 합 기준)
 *   - 추가 subrequest 없음 (현재 스냅샷의 stat · hyper-stat 응답을 그대로 재사용)
 *   - /health version 2.7, features 에 "hyperStatEstCP" 추가
 *
 * v2.6 변경 — 하이퍼스탯 최고 기준(hyperStatPresets)
 *   - /api/character 응답에 hyperStatPresets 추가 (기존 필드 그대로 유지 · v2.5 하위 호환):
 *       · presetNo: 현재 활성 하이퍼스탯 프리셋 번호 (use_preset_no)
 *       · bestPresetNo: 보스용 스탯 투자량(보공·크뎀·방무·크확·데미지·공마·주스탯)이 가장 높은 프리셋
 *         (경험치·일반몬스터 데미지·드롭·메소 획득량은 제외)
 *       · presets: [{ presetNo, active, bossLevels, huntLevels, role, stats:[{key,label,level,increase}] }]
 *   - 추가 subrequest 없음 (현재 스냅샷의 hyper-stat 응답을 그대로 재사용)
 *   - /health version 2.6, features 에 "hyperStatPresets" 추가
 *
 * v2.5 변경 — 전투력 변동 원인 전면 확장(cpReasonFull)
 *   - 전일 대비 비교 대상을 장비·어빌리티·길드·레벨·스탯에서 전투력에 영향을 주는 모든 프리셋·스탯 요소로 확장:
 *       · /character/hyper-stat       하이퍼스탯 프리셋(1~3) · 활성 프리셋의 스탯 레벨/증가량 diff
 *       · /character/link-skill       활성 링크 스킬 목록 diff(해제·추가·레벨 변동), 프리셋 일치 여부로 프리셋 변경 감지
 *       · /user/union-raider          유니온 스탯(union_state_stat) · 공격대 점령(union_occupied_stat) ·
 *                                     공격대원(union_raider_stat) · 공격대 프리셋(use_preset_no) diff
 *       · /user/union-artifact        아티팩트 프리셋(use_preset_no) · 효과(union_artifact_effect) diff
 *       · /user/union-champion        챔피언 휘장 효능(champion_badge_total_info) diff
 *       · /character/set-effect       적용 세트 효과(세트 수·활성 옵션) diff
 *       · /character/hexamatrix-stat  HEXA 스탯 코어 diff (별도 6차 코어 탭은 두지 않음)
 *       · /character/symbol-equipment 심볼 레벨·포스·주스탯 증감 diff
 *       · /character/other-stat       기타 능력치 영향 요소 diff
 *       · /guild/basic               길드 보유 스킬·노블레스 스킬 레벨 변동 (실제 적용 ON/OFF는 API에 없음)
 *   - 새 kind: hyper_stat · link · union · union_artifact · union_champion · set_effect · hexa_stat ·
 *     symbol · other_stat · guild_skill
 *   - 모든 항목을 비교해도 원인이 없을 때만 buff_hint(추정) — 부족한 스냅샷이 있으면 완화 문구
 *   - subrequest: id 1 + 현재 13(basic+12) + 직전 날짜 탐색 최대 3(basic 1개씩) + 직전 12 + 길드 3(gid·basic×2) = 최대 32 (무료 한도 50 이내)
 *   - /health version 2.5, features 에 "cpReasonFull" 추가
 *
 * v2.4 변경
 *   - /api/character 응답에 cpChangeReason 추가:
 *       · 직전 유효 날짜(어제 KST부터 최대 3일 전, 데이터가 있는 가장 최근 날짜)의
 *         basic · stat · item-equipment · ability 를 추가 조회해 현재와 비교
 *       · items: { kind: equip|preset|guild|level|stat|ability|buff_hint, label, detail, impact: up|down|info }
 *       · 실제로 확인된 차이(장비 교체/스타포스/잠재 등급, 프리셋 변경, 길드·레벨·어빌리티 변동, 스탯 증감)만 사실로 표기
 *       · 장비·프리셋·길드·레벨 변동 없이 전투력/스탯만 변하면 buff_hint로 "버프·보약·도핑 변동 가능(추정)"만 표기
 *       · 직전 스냅샷이 없으면(신규 캐릭 등) null — 오류 내지 않음
 *       · subrequest: id 1 + 현재 4 + 직전 최대 3일×4 = 최대 17 (무료 한도 50 이내)
 *   - /health version 2.4, features 에 "cpReason" 추가
 *
 * v2.3 변경
 *   - /api/growth-history 표본 선택 개선:
 *       · 표본 최대 개수를 10 → 16으로 확대 (subrequest 최대 35회 — 무료 한도 50회 이내)
 *       · 구간이 표본 한도(16일) 이하이면 매일 빠짐없이 조회 — 12/26 같은 중간 날짜 누락 수정
 *       · 긴 구간은 시작일 · 최근 7일 · 30일 전 · 7일 전을 우선 포함하고 나머지를 균등 간격으로 채움
 *
 * v2.2 변경
 *   - /character/ability 병렬 호출 추가(실패 시 null, 비차단) → abilityPresets (프리셋 1·2·3 등급·줄·자동 라벨)
 *   - item-equipment 의 preset_no · item_equipment_preset_1·2·3 수집 → equipPresets
 *     (프리셋 1·2·3 아이템 목록 · 드메 합계 · 경험치 유틸/시드링/안드로이드 수 · 자동 라벨)
 *   - 장비 분류는 앱 v21 KMS 규칙과 동일: 특수·유틸 제외는 경험치 유틸(정령의 펜던트·혈맹의 반지 등),
 *     특수 옵션(그리드 펜던트), 드메 사냥템, 안드로이드(하트 발동용)만.
 *     시드링·훈장·메달·뱃지·포켓·기계 심장·하트는 정상 스펙업 장비(시드링은 specialRings 카운트로만 집계)
 *   - mapEquip: special_ring_level · date_expire 포함
 *   - features: ["equipIcons", "growthRange", "presets", "ability"]
 *
 * v2.1 변경
 *   - mapEquip: 장비 아이콘(item_icon) · 부위(item_equipment_part) 포함
 *   - /api/growth-history: 선택 기간(from/to) 조회 지원 (최대 10개 표본, 기간 델타 반환)
 *   - 응답에 workerVersion("2.1") 포함
 *
 * Nexon Open API 키는 오직 서버(이 Worker)의 Secret 환경 변수
 *   env.NEXON_API_KEY
 * 에만 저장하세요. 이 파일에는 어떤 키도 적지 않습니다.
 *
 * 호출하는 Nexon Open API v1 엔드포인트
 *   GET https://open.api.nexon.com/maplestory/v1/id?character_name=<닉네임>
 *   GET https://open.api.nexon.com/maplestory/v1/character/basic?ocid=<ocid>[&date=YYYY-MM-DD]
 *   GET https://open.api.nexon.com/maplestory/v1/character/stat?ocid=<ocid>[&date=YYYY-MM-DD]
 *   GET https://open.api.nexon.com/maplestory/v1/character/item-equipment?ocid=<ocid>
 *   GET https://open.api.nexon.com/maplestory/v1/character/ability?ocid=<ocid>
 * (date 는 생략 → Nexon API 기본값인 KST 기준 전일 데이터를 사용합니다.)
 *
 * 성장 타임라인 표본 전략 (Cloudflare Workers 무료 요금제 subrequest 50회 한도 대응)
 *   id 1 + 현재 basic 1 + 현재 stat 1 + 표본 날짜 최대 16개 × (basic + stat) 32 = 최대 35회
 *   → 한도(50) 대비 여유 있음. 3쌍씩 나눠 순차 호출해 Nexon API 부하를 낮춥니다.
 *
 * 선택 환경 변수 (v2.13)
 *   ALLOWED_ORIGINS   쉼표로 구분한 허용 출처 목록 (기본값: "https://woooland.github.io")
 *                     예: "https://woooland.github.io,https://내도메인.github.io"
 *   ALLOWED_ORIGIN    위의 예전 이름 ( 쉼표 목록 · 함께 지정하면 추가로 허용 )
 *   ALLOW_LOCALHOST   "1" 이면 http://localhost · http://127.0.0.1 (임의 포트) 허용
 *   ALLOW_NULL_ORIGIN "1" 이면 Origin: null (file:// 로컬 파일 등) 허용 — 샌드박스 iframe 우회 위험이 있어 기본 꺼짐
 *   RATE_LIMIT_PER_MIN   IP 당 1분 요청 상한 (기본 120)
 *   RATE_LIMIT_DISABLED  "1" 이면 엣지 Rate Limit 끔 (로컬 테스트용)
 *   TRAP_SECRET          v2.15 — 미니 트랩맨 생성 시드 (기본값 내장 · 비밀 값 아님)
 *   TRAP_RATE_PER_MIN    v2.15 — 미로 경로 IP 당 1분 상한 (기본 15)
 *   TRAP_RATE_PER_DAY    v2.15 — 미로 경로 IP 당 하루 상한 (기본 120 · KST 기준)
 *   TRAP_RATE_DISABLED   v2.15 — "1" 이면 미로 Rate Limit 끔 (로컬 테스트용)
 *
 * 배포 방법은 같은 폴더의 README_API서버설정.md 를 참고하세요.
 */

const NEXON_BASE = "https://open.api.nexon.com";
const WORKER_VERSION = "2.15";
const WORKER_PATCH = "2.15.0";
const MAX_NAME_LEN = 12;
/* v2.13 — 닉네임 허용 문자: 한글(완성형) · 영문 · 숫자 1~12자 */
const NAME_PATTERN = /^[\uAC00-\uD7A3A-Za-z0-9]{1,12}$/;
/* v2.13 — CORS 허용 출처 기본값 (프로덕션: GitHub Pages 사이트 하나) */
const DEFAULT_ALLOWED_ORIGINS = ["https://woooland.github.io"];
/* v2.13 — 같은 캐릭터 fresh=1 재요청 쿨다운(초) · 과거 조회 기간 상한(일) · IP 분당 요청 상한 */
const FRESH_COOLDOWN_SEC = 20;
const MAX_GROWTH_RANGE_DAYS = 1830;
const DEFAULT_RATE_LIMIT_PER_MIN = 120;
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY"
};

/* ================================================================== *
 * v2.8 — 엣지 캐시(caches.default) 상수 · 헬퍼
 *   캐시 키는 정규화된 URL(경로 + 정렬된 파라미터) + 날짜 + Worker 버전으로만 만듭니다.
 *   API 키 · Origin · 요청 헤더 · 개인정보는 캐시 키에 넣지 않습니다.
 * ================================================================== */
const EDGE_CACHE_PREFIX = "https://maesaengi-edge.invalid/v" + WORKER_VERSION;
const EDGE_TTL = {
  OCID: 604800,           // 7일 — 닉네임 → ocid
  PAST_NEXON: 604800,     // 7일 — 과거 날짜 Nexon 응답 (불변)
  PAST_MISSING: 21600,    // 6시간 — 과거 날짜 데이터 없음(400/404/빈 응답)
  CURRENT_NEXON: 90,      // 90초 — 현재 날짜 Nexon 응답
  HEXA_CORES: 1800,       // 30분 — HEXA 코어 레벨(현재 날짜, 자주 안 바뀜) · v2.9
  HEXA_SKILLS: 1800,      // 30분 — HEXA 스킬 아이콘(/character/skill grade 6·5, 현재 날짜) · v2.10
  UNION_INFO: 1800,       // 30분 — 유니온 레벨·등급·아티팩트 레벨(/user/union, 현재 날짜) · v2.12
  DOJANG_INFO: 1800,      // 30분 — 무릉도장 최고 기록(/character/dojang, 현재 날짜) · v2.12
  GUILD: 21600,           // 6시간 — 길드 id/basic
  CHARACTER_RESPONSE: 90, // 90초 — /api/character 응답
  GROWTH_RESPONSE: 300,   // 5분 — /api/growth-history 응답
  SUNDAY_RESPONSE: 1800,  // 30분 — /api/sunday-maple 응답 (v2.14 · 항목 없음은 600초)
  SUNDAY_EMPTY: 600       // 10분 — 썬데이 메플 공지가 아직 없을 때
};
const EDGE_MISS_MARK = "__maesaengiEdgeMiss";
const NEXON_INFLIGHT = {};

function getEdgeCache() {
  try {
    if (typeof caches !== "undefined" && caches && caches.default) return caches.default;
  } catch (e) { /* 캐시 미지원 환경 → no-op */ }
  return null;
}

/** 정규화 캐시 키 URL: 경로 + 정렬된 파라미터(빈 값 제외) + Worker 버전 */
function edgeCacheKey(kind, path, params) {
  const clean = {};
  const src = params || {};
  Object.keys(src).sort().forEach(function (k) {
    const v = src[k];
    if (v === undefined || v === null || v === "") return;
    clean[k] = String(v);
  });
  const qs = Object.keys(clean).map(function (k) {
    return encodeURIComponent(k) + "=" + encodeURIComponent(clean[k]);
  }).join("&");
  const p = String(path).replace(/^\/+/, "");
  return EDGE_CACHE_PREFIX + "/" + kind + "/" + p + (qs ? "?" + qs : "");
}

function edgeKeyRequest(keyUrl) {
  try {
    if (typeof Request !== "undefined") return new Request(keyUrl);
  } catch (e) { /* Request 미지원 → 문자열 키 사용 */ }
  return keyUrl;
}

async function edgeGetJson(keyUrl) {
  const cache = getEdgeCache();
  if (!cache) return null;
  try {
    const res = await cache.match(edgeKeyRequest(keyUrl));
    if (!res) return null;
    const text = await res.text();
    if (!text) return null;
    return JSON.parse(text);
  } catch (e) { return null; }
}

async function edgePutJson(keyUrl, value, ttl, kind) {
  const cache = getEdgeCache();
  if (!cache) return false;
  try {
    const res = new Response(JSON.stringify(value), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "max-age=" + Math.max(1, Math.floor(ttl || 1)),
        "X-Edge-Cache-Kind": String(kind || "data")
      }
    });
    await cache.put(edgeKeyRequest(keyUrl), res);
    return true;
  } catch (e) { return false; }
}

async function edgeGetText(keyUrl) {
  const cache = getEdgeCache();
  if (!cache) return null;
  try {
    const res = await cache.match(edgeKeyRequest(keyUrl));
    if (!res) return null;
    const text = await res.text();
    return text || null;
  } catch (e) { return null; }
}

async function edgePutText(keyUrl, text, ttl, kind) {
  const cache = getEdgeCache();
  if (!cache) return false;
  try {
    const res = new Response(text, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "max-age=" + Math.max(1, Math.floor(ttl || 1)),
        "X-Edge-Cache-Kind": String(kind || "response")
      }
    });
    await cache.put(edgeKeyRequest(keyUrl), res);
    return true;
  } catch (e) { return false; }
}

function isEmptyNexonData(v) {
  if (!v || typeof v !== "object") return true;
  return Object.keys(v).length === 0;
}

/** Nexon 요청별 캐시 정책 — 키 · TTL · 실패(데이터 없음) 캐시 여부 · fresh 시 우회 여부 */
function nexonCachePolicy(path, params, todayKST) {
  const px = params || {};
  const dated = px.date !== undefined && px.date !== null && px.date !== "";
  const past = dated && String(px.date) < todayKST;
  const key = edgeCacheKey("nexon", path, px);
  if (path === "/maplestory/v1/id") {
    return { key: key, ttl: EDGE_TTL.OCID, negativeTtl: 0, past: false, bypassOnFresh: false, kind: "ocid" };
  }
  if (path === "/maplestory/v1/guild/id" || path === "/maplestory/v1/guild/basic") {
    return { key: key, ttl: EDGE_TTL.GUILD, negativeTtl: past ? EDGE_TTL.PAST_MISSING : 0, past: past, bypassOnFresh: false, kind: "guild" };
  }
  // v2.9 — HEXA 코어 레벨은 자주 바뀌지 않아 현재 날짜 30분 캐시 (과거 날짜는 7일)
  if (path === "/maplestory/v1/character/hexamatrix") {
    return {
      key: key,
      ttl: past ? EDGE_TTL.PAST_NEXON : EDGE_TTL.HEXA_CORES,
      negativeTtl: past ? EDGE_TTL.PAST_MISSING : 0,
      past: past,
      bypassOnFresh: !past,
      kind: past ? "past" : "current"
    };
  }
  // v2.10 — HEXA 스킬 아이콘(/character/skill grade 6·5)도 현재 날짜 30분 캐시
  if (path === "/maplestory/v1/character/skill") {
    return {
      key: key,
      ttl: past ? EDGE_TTL.PAST_NEXON : EDGE_TTL.HEXA_SKILLS,
      negativeTtl: past ? EDGE_TTL.PAST_MISSING : 0,
      past: past,
      bypassOnFresh: !past,
      kind: past ? "past" : "current"
    };
  }
  // v2.12 — 유니온 요약(/user/union) · 무릉도장 최고 기록(/character/dojang)도 현재 날짜 30분 캐시
  if (path === "/maplestory/v1/user/union") {
    return {
      key: key,
      ttl: past ? EDGE_TTL.PAST_NEXON : EDGE_TTL.UNION_INFO,
      negativeTtl: past ? EDGE_TTL.PAST_MISSING : 0,
      past: past,
      bypassOnFresh: !past,
      kind: past ? "past" : "current"
    };
  }
  if (path === "/maplestory/v1/character/dojang") {
    return {
      key: key,
      ttl: past ? EDGE_TTL.PAST_NEXON : EDGE_TTL.DOJANG_INFO,
      negativeTtl: past ? EDGE_TTL.PAST_MISSING : 0,
      past: past,
      bypassOnFresh: !past,
      kind: past ? "past" : "current"
    };
  }
  return {
    key: key,
    ttl: past ? EDGE_TTL.PAST_NEXON : EDGE_TTL.CURRENT_NEXON,
    negativeTtl: past ? EDGE_TTL.PAST_MISSING : 0,
    past: past,
    bypassOnFresh: !past, // 과거 날짜는 fresh 여도 불변 캐시를 그대로 사용
    kind: past ? "past" : "current"
  };
}

/** Nexon KMS 과거 데이터 조회 가능 하한 (이 날짜 이전 데이터는 API에서 제공되지 않음) */
const HISTORY_FLOOR_DATE = "2023-12-21";

/** 성장 타임라인 표본 시점 최대 개수 (표본 날짜 → 표본 1개당 2 subrequest) */
const GROWTH_MAX_SAMPLES = 16;

/** 표본 조회를 한 번에 몇 날짜씩(쌍 단위) 처리할지 */
const GROWTH_BATCH_SIZE = 2;

/** v2.8.2 — NEXON 호출량 제한(개발 단계 5req/s · 429) 완화: 묶음 조회 · 일시 오류 재시도 */
const EXTRA_BATCH_SIZE = 4;        // fetchExtraForDate 한 묶음 엔드포인트 수 (12개 동시 호출 방지)
const EXTRA_RETRY_BUDGET = 3;      // 일시 오류 확장 엔드포인트 재시도 최대 개수 (v2.12: 4→3, union·dojang 자리 확보 — 최악 50 ≤ 50)
const BADGE_RETRY_BUDGET = 1;      // v2.12 — union·dojang 일시 오류 합쳐 최대 1회만 재시도 (subrequest 최악 50 ≤ 50)
const GROWTH_RETRY_BUDGET = 6;     // 일시 오류 표본 날짜 재시도 최대 개수 (subrequest 최대 39 ≤ 50)
const NEXON_RETRY_DELAY_MS = 250;  // 재시도 전 대기 (429 완화)
const GROWTH_BATCH_DELAY_MS = 120; // 표본 묶음 사이 대기

/** 재시도 전 대기 — 타이머가 없는 환경(단위 테스트)에서는 즉시 통과 */
function nexonSleep(ms) {
  return new Promise(function (resolve) {
    if (typeof setTimeout === "function") setTimeout(resolve, ms);
    else resolve();
  });
}

/** 일시 오류(429 · 5xx · 네트워크)인지 — 400/404 데이터 없음은 재시도하지 않음 */
function isTransientNexonError(e) {
  if (!e) return false;
  const st = e.nexonStatus;
  if (!st) return true;
  return st === 429 || st >= 500;
}

/** v2.4 — 전투력 변동 원인 비교를 위해 거슬러 볼 최대 일수 (어제부터 3일 전까지) */
const CP_REASON_LOOKBACK_DAYS = 3;

/** potential 등급 한글 → 앱 내부 코드 */
const GRADE_CODE = {
  "레전드리": "L",
  "유니크": "U",
  "에픽": "E",
  "레어": "R"
};

/** 보여 줄 스탯 (Nexon final_stat 의 stat_name 과 정확히 일치 — v2.8.1 보스 데미지 실제 키/legacy 폴백) */
const STAT_PICKS = [
  { key: "combatPower", label: "전투력", name: "전투력", suffix: "" },
  { key: "statAtk", label: "스탯 공격력", name: "최대 스탯공격력", suffix: "" },
  { key: "bossDmg", label: "보스 공격 시 데미지", name: "보스 몬스터 데미지", legacyNames: ["보스 몬스터 공격 시 데미지"], suffix: "%" },
  { key: "ied", label: "방어율 무시", name: "방어율 무시", suffix: "%" },
  { key: "crit", label: "크리티컬 확률", name: "크리티컬 확률", suffix: "%" },
  { key: "starforce", label: "스타포스", name: "스타포스", suffix: "" },
  { key: "arcane", label: "아케인포스", name: "아케인포스", suffix: "" },
  { key: "authentic", label: "어센틱포스", name: "어센틱포스", suffix: "" }
];

/** STAT_PICKS 항목에 해당하는 final_stat 행 — 실제 키(pick.name) 우선, legacyNames 폴백 */
function findFinalStatEntry(finalStat, pick) {
  const names = [pick.name].concat(Array.isArray(pick.legacyNames) ? pick.legacyNames : []);
  for (let i = 0; i < names.length; i++) {
    const hit = finalStat.find(function (s) { return s && s.stat_name === names[i]; });
    if (hit) return hit;
  }
  return null;
}

/* v2.13 — 환경 변수 불리언 · 출처 화이트리스트 헬퍼 */
function envTruthy(v) {
  const s = String(v === undefined || v === null ? "" : v).trim().toLowerCase();
  return s === "1" || s === "true" || s === "yes" || s === "on";
}

function parseOriginList(v) {
  return String(v || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean);
}

function isLocalhostOrigin(origin) {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(String(origin || ""));
}

function allowedOriginsFor(env) {
  const custom = parseOriginList(env && env.ALLOWED_ORIGINS);
  const legacy = parseOriginList(env && env.ALLOWED_ORIGIN);
  return (custom.length ? custom : DEFAULT_ALLOWED_ORIGINS.slice()).concat(legacy);
}

function isOriginAllowed(origin, env) {
  if (origin === undefined || origin === null || origin === "") return false;
  if (origin === "null") return envTruthy(env && env.ALLOW_NULL_ORIGIN);
  if (allowedOriginsFor(env).indexOf(origin) >= 0) return true;
  if (envTruthy(env && env.ALLOW_LOCALHOST) && isLocalhostOrigin(origin)) return true;
  return false;
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const headers = Object.assign({
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Accept, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
    "Cache-Control": "no-store"
  }, SECURITY_HEADERS);
  // v2.13 — 화이트리스트에 있는 출처에만 요청 Origin 을 그대로 돌려줍니다 (* 사용 안 함).
  // 허용 목록에 없는 출처에는 Access-Control-Allow-Origin 을 붙이지 않고, fetch 핸들러가 403 으로 막습니다.
  if (origin && isOriginAllowed(origin, env)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({ "Content-Type": "application/json; charset=utf-8" }, headers || {})
  });
}

/** v2.8 — Intl.DateTimeFormat 생성 비용 절감: 같은 isolate 에서 15초 동안 KST 날짜/시각 재사용 */
let kstMemo = null;
/** KST 기준 오늘 날짜/시각 (예: 2026-12-26, 16:20) */
function kstNow() {
  const nowMs = Date.now();
  if (kstMemo && nowMs >= kstMemo.at && (nowMs - kstMemo.at) < 15000) {
    return { date: kstMemo.date, time: kstMemo.time };
  }
  // hourCycle "h23" — hour12:false 만 쓰면 자정(00시대)이 "24:xx" 로 나오는 엔진이 있어 고정
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  const parts = {};
  fmt.formatToParts(new Date()).forEach(function (p) { parts[p.type] = p.value; });
  const date = parts.year + "-" + parts.month + "-" + parts.day;
  const time = parts.hour + ":" + parts.minute;
  kstMemo = { at: nowMs, date: date, time: time };
  return { date: date, time: time };
}

function isYMD(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const p = s.split("-");
  const y = Number(p[0]), m = Number(p[1]), d = Number(p[2]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** "YYYY-MM-DD" → UTC 자정 epoch ms (날짜 차이 계산 전용) */
function ymdToUTC(ymd) {
  const p = String(ymd).split("-");
  return Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
}

/** a - b (일, 정수). 둘 다 YYYY-MM-DD */
function diffDaysYMD(a, b) {
  return Math.floor((ymdToUTC(a) - ymdToUTC(b)) / 86400000);
}

/** YYYY-MM-DD 에 days 더하기 */
function addDaysYMD(ymd, days) {
  const d = new Date(ymdToUTC(ymd) + days * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return y + "-" + m + "-" + dd;
}

function roundTo(n, digits) {
  const f = Math.pow(10, digits);
  return Math.round(n * f) / f;
}

function isFiniteNumber(v) {
  return typeof v === "number" && isFinite(v);
}

/** v2.14 — 두 시점 사이 경험치 상승량(%p). 레벨업 시 레벨 수만큼 100%p를 더하지 않는다.
 *  같은 레벨: 현재 % - 이전 % · 1업 이상: (100 - 이전 %) + 현재 % (예: 96% → Lv.+1 1% = +5%p) */
function expGainBetween(prevLevel, prevExpPct, curLevel, curExpPct) {
  const pe = Math.max(0, Math.min(100, Number(prevExpPct) || 0));
  const ce = Math.max(0, Math.min(100, Number(curExpPct) || 0));
  const pl = Math.max(0, Math.round(Number(prevLevel) || 0));
  const cl = Math.max(0, Math.round(Number(curLevel) || 0));
  const gain = (pl > 0 && cl > 0 && cl <= pl) ? (ce - pe) : ((100 - pe) + ce);
  return roundTo(Math.max(-100, Math.min(100, gain)), 3);
}

/** basic.character_date_create ("2023-04-12T00:00+09:00" 등) → KST 날짜 "YYYY-MM-DD" 또는 null */
function extractCreatedAt(basic) {
  const raw = basic && basic.character_date_create;
  if (typeof raw !== "string") return null;
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return m && isYMD(m[1]) ? m[1] : null;
}

/** basic.character_exp_rate → 0~100 숫자 */
function extractExpPct(basic) {
  const n = parseFloat(String((basic && basic.character_exp_rate) || "0").replace(/,/g, ""));
  if (!isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

/** stat.final_stat 의 "전투력" → 숫자 또는 null */
function extractCombatPower(stat) {
  if (!stat || !Array.isArray(stat.final_stat)) return null;
  const hit = stat.final_stat.find(function (s) { return s && s.stat_name === "전투력"; });
  if (!hit || hit.stat_value === undefined || hit.stat_value === null || hit.stat_value === "") return null;
  const n = parseFloat(String(hit.stat_value).replace(/,/g, ""));
  return isFinite(n) && n > 0 ? n : null;
}

/** 해방 퀘스트 클리어 여부 (필드가 없으면 null) */
function extractLiberationClear(basic) {
  if (!basic) return null;
  const candidates = [basic.liberation_quest_clear, basic.liberation_quest_clear_flag];
  for (let i = 0; i < candidates.length; i++) {
    const v = candidates[i];
    if (typeof v === "boolean") return v;
    if (typeof v === "string") {
      const s = v.trim().toLowerCase();
      if (s === "true" || s === "y" || s === "1") return true;
      if (s === "false" || s === "n" || s === "0") return false;
    }
    if (typeof v === "number") return v !== 0;
  }
  return null;
}

/** 생성일 관련 파생값 묶음 (character · meta · growth-history 공용) */
function buildCreationMeta(basic, todayKST) {
  const createdAt = extractCreatedAt(basic);
  const daysSinceCreate = createdAt ? Math.max(0, diffDaysYMD(todayKST, createdAt)) : null;
  // daysOld: 생성일을 1일째로 세는 포함 일수 (daysSinceCreate + 1). 생성일 당일 = 1.
  const daysOld = daysSinceCreate === null ? null : daysSinceCreate + 1;
  const historyStartDate = (createdAt && createdAt >= HISTORY_FLOOR_DATE) ? createdAt : HISTORY_FLOOR_DATE;
  const isFullHistory = !!(createdAt && createdAt >= HISTORY_FLOOR_DATE);
  return {
    createdAt: createdAt,
    daysSinceCreate: daysSinceCreate,
    daysOld: daysOld,
    historyStartDate: historyStartDate,
    isFullHistory: isFullHistory
  };
}

function formatStatValue(raw, suffix) {
  const s = String(raw === null || raw === undefined ? "" : raw).trim();
  if (!s) return "-";
  let out = s;
  if (/^-?[0-9]+(\.[0-9]+)?$/.test(s)) {
    const parts = s.split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    out = parts.join(".");
  }
  if (suffix === "%" && out.indexOf("%") < 0) out += "%";
  return out;
}

async function nexonFetchRaw(path, params, apiKey) {
  const url = NEXON_BASE + path + "?" + new URLSearchParams(params).toString();
  const res = await fetch(url, {
    method: "GET",
    headers: {
      "Accept": "application/json",
      "x-nxopen-api-key": apiKey
    }
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
  return { res: res, text: text, data: data };
}

function nexonErrorFrom(res, text, data, edgeMiss) {
  const name = (data && data.error && data.error.name) || (edgeMiss && edgeMiss.name) || ("HTTP_" + res.status);
  const message = (data && data.error && data.error.message) || (edgeMiss && edgeMiss.message) || (text || res.statusText || "Nexon API error");
  const err = new Error(message);
  err.nexonStatus = res.status;
  err.nexonName = name;
  return err;
}

/**
 * v2.8 — Nexon API 호출 + 엣지 캐시(ocid 7일 · 과거 날짜 7일 · 현재 90초 · 길드 6시간)
 *   · fresh(opts.fresh) 이면 현재(비과거) 캐시 읽기를 건너뛰고 새로 조회해 캐시를 갱신
 *   · 과거 날짜(dated & past)의 400/404/빈 응답은 6시간 실패 캐시 (5xx·429 는 캐시 안 함)
 *   · 같은 isolate 안에서 같은 URL 동시 호출은 1회 fetch 로 합침(in-flight dedupe)
 */
async function nexonGet(path, params, apiKey, opts) {
  const fresh = !!(opts && opts.fresh);
  const todayKST = kstNow().date;
  const policy = nexonCachePolicy(path, params, todayKST);
  const cacheOn = !!getEdgeCache();
  const bypassRead = fresh && policy.bypassOnFresh;
  if (cacheOn && !bypassRead) {
    const hit = await edgeGetJson(policy.key);
    if (hit) {
      if (hit[EDGE_MISS_MARK]) {
        const missRes = { status: hit.status || 404, statusText: hit.name || "EMPTY" };
        const eMiss = nexonErrorFrom(missRes, "", null, hit);
        eMiss.edgeCached = true;
        throw eMiss;
      }
      return hit;
    }
  }
  let pending = NEXON_INFLIGHT[policy.key];
  if (!pending) {
    pending = nexonFetchRaw(path, params, apiKey);
    NEXON_INFLIGHT[policy.key] = pending;
    const clear = function () { delete NEXON_INFLIGHT[policy.key]; };
    pending.then(clear, clear);
  }
  const raw = await pending;
  const res = raw.res, text = raw.text, data = raw.data;
  if (!res.ok) {
    const err = nexonErrorFrom(res, text, data, null);
    if (cacheOn && policy.negativeTtl > 0 && (res.status === 400 || res.status === 404)) {
      await edgePutJson(policy.key, {
        [EDGE_MISS_MARK]: true, status: res.status, name: err.nexonName, message: err.message
      }, policy.negativeTtl, "missing");
    }
    throw err;
  }
  const out = data || {};
  if (cacheOn) {
    if (policy.negativeTtl > 0 && isEmptyNexonData(out)) {
      await edgePutJson(policy.key, {
        [EDGE_MISS_MARK]: true, status: 404, name: "EMPTY_RESPONSE", message: "empty response"
      }, policy.negativeTtl, "missing");
    } else if (policy.ttl > 0) {
      await edgePutJson(policy.key, out, policy.ttl, policy.kind);
    }
  }
  return out;
}

function mapEquip(it) {
  it = it || {};
  const slot = it.item_equipment_slot || it.item_equipment_part || "";
  const pot = GRADE_CODE[it.potential_option_grade] || "N";
  const adi = GRADE_CODE[it.additional_potential_option_grade] || "N";
  const potLines = [it.potential_option_1, it.potential_option_2, it.potential_option_3].filter(Boolean).join(" · ");
  const adiLines = [it.additional_potential_option_1, it.additional_potential_option_2, it.additional_potential_option_3].filter(Boolean).join(" · ");
  let star = parseInt(it.starforce, 10);
  if (!isFinite(star)) star = 0;
  star = Math.max(0, Math.min(30, star));
  const srl = Number(it.special_ring_level);
  return {
    name: it.item_name || "장비",
    slot: slot,
    part: (typeof it.item_equipment_part === "string" && it.item_equipment_part) ? it.item_equipment_part : "",
    icon: (typeof it.item_icon === "string" && it.item_icon) ? it.item_icon : null,
    star: star,
    tags: star > 0 ? ["upgrade"] : [],
    badge: "-",
    tone: "tag-sky",
    pot: pot,
    potText: pot === "N" ? "잠재 정보 없음" : (potLines || "잠재 정보 없음"),
    adi: adi,
    adiText: adi === "N" ? "에디셔널 잠재 없음" : (adiLines || "에디셔널 잠재 없음"),
    specialRingLevel: (isFinite(srl) && srl > 0) ? Math.round(srl) : 0,
    expireDate: (typeof it.date_expire === "string" && it.date_expire) ? it.date_expire : null,
    action: "유지",
    advice: "",
    valueNote: ""
  };
}

/* ================================================================== *
 * v2.9 — HEXA 코어 장착 목록(/maplestory/v1/character/hexamatrix)
 *   Nexon 응답 character_hexa_core_equipment → { cores: [{ name, type, level, linkedSkills }] }
 *   · level 은 0~30 으로 보정 · type 은 원문 그대로 (스킬 코어 · 마스터리 코어 · 강화 코어 · 공용 코어 등)
 *   · linkedSkills 는 hexa_skill_id 문자열 배열 (원문 그대로)
 *   · 응답 모양이 아니면 null — 6차 전직 전(400/404) · 일시 오류 모두 null 로 비차단
 * ================================================================== */
function mapHexaMatrix(hx) {
  if (!hx || typeof hx !== "object" || !Array.isArray(hx.character_hexa_core_equipment)) return null;
  const cores = hx.character_hexa_core_equipment.map(function (c) {
    c = c || {};
    let level = parseInt(c.hexa_core_level, 10);
    if (!isFinite(level)) level = 0;
    level = Math.max(0, Math.min(30, level));
    const linked = Array.isArray(c.linked_skill) ? c.linked_skill.map(function (l) {
      return (l && typeof l.hexa_skill_id === "string") ? l.hexa_skill_id : "";
    }).filter(Boolean) : [];
    return {
      name: (typeof c.hexa_core_name === "string" && c.hexa_core_name) ? c.hexa_core_name : "6차 코어",
      type: (typeof c.hexa_core_type === "string") ? c.hexa_core_type : "",
      level: level,
      linkedSkills: linked
    };
  });
  return { cores: cores };
}

/* ================================================================== *
 * v2.10 — HEXA 코어 실제 스킬 아이콘 매칭
 *   · /maplestory/v1/character/skill 응답의 skill_name · skill_icon 만 그대로 사용
 *     (아이콘 URL 을 추측·생성하지 않고, API 가 준 URL 이 http(s) 인 항목만 채택)
 *   · 매칭 우선순위
 *       1) linkedSkills 중 이름 형태(숫자 ID 가 아닌 값)와 일치
 *       2) 코어명 정확 일치 (6차 스킬 목록 → 5차 스킬 목록)
 *       3) 정규화 일치 — 공백 제거 · 끝 '강화' 제거 · 끝 'VI' 제거 (6차 → 5차)
 *     못 찾으면 icon: null → 프론트가 기존 코어 타입별 SVG 육각 아이콘으로 폴백
 * ================================================================== */
function mapSkillList(sk) {
  if (!sk || typeof sk !== "object" || !Array.isArray(sk.character_skill)) return [];
  const out = [];
  sk.character_skill.forEach(function (s) {
    if (!s || typeof s !== "object") return;
    const name = (typeof s.skill_name === "string") ? s.skill_name.trim() : "";
    const icon = (typeof s.skill_icon === "string") ? s.skill_icon.trim() : "";
    if (!name || !/^https?:\/\/[^\s"'<>]+$/i.test(icon)) return;
    out.push({ name: name, icon: icon });
  });
  return out;
}

function normHexaSkillKey(s) {
  return String(s === undefined || s === null ? "" : s)
    .replace(/\s+/g, "")
    .replace(/강화$/, "")
    .replace(/VI$/i, "")
    .toLowerCase();
}

function findHexaSkillIcon(name, list) {
  if (!name || !list || !list.length) return null;
  let i;
  for (i = 0; i < list.length; i++) { if (list[i].name === name) return list[i].icon; }
  const key = normHexaSkillKey(name);
  if (key.length < 2) return null;
  for (i = 0; i < list.length; i++) { if (normHexaSkillKey(list[i].name) === key) return list[i].icon; }
  return null;
}

function resolveHexaCoreIcon(core, list6, list5) {
  const linked = (core && Array.isArray(core.linkedSkills)) ? core.linkedSkills : [];
  for (let i = 0; i < linked.length; i++) {
    const ln = String(linked[i] === undefined || linked[i] === null ? "" : linked[i]).trim();
    if (!ln || /^[0-9]+$/.test(ln)) continue; // hexa_skill_id(숫자 ID)는 skill 목록에 ID 필드가 없어 이름 매칭에 쓰지 않음
    const hitLinked = findHexaSkillIcon(ln, list6) || findHexaSkillIcon(ln, list5);
    if (hitLinked) return hitLinked;
  }
  const name = (core && typeof core.name === "string") ? core.name : "";
  return findHexaSkillIcon(name, list6) || findHexaSkillIcon(name, list5);
}

function attachHexaSkillIcons(hexaMatrix, sk6, sk5) {
  if (!hexaMatrix || !Array.isArray(hexaMatrix.cores)) return hexaMatrix;
  const list6 = mapSkillList(sk6);
  const list5 = mapSkillList(sk5);
  if (!list6.length && !list5.length) return hexaMatrix; // 스킬 조회 실패 → 기존 응답 그대로 (icon 없음)
  const skillIcons = {};
  list6.forEach(function (s) { if (!Object.prototype.hasOwnProperty.call(skillIcons, s.name)) skillIcons[s.name] = s.icon; });
  list5.forEach(function (s) { if (!Object.prototype.hasOwnProperty.call(skillIcons, s.name)) skillIcons[s.name] = s.icon; });
  const cores = hexaMatrix.cores.map(function (c) {
    const out = Object.assign({}, c);
    out.icon = resolveHexaCoreIcon(c, list6, list5);
    return out;
  });
  const out = Object.assign({}, hexaMatrix, { cores: cores });
  if (Object.keys(skillIcons).length) out.skillIcons = skillIcons;
  return out;
}

/* ================================================================== *
 * v2.2 — 장비·어빌리티 프리셋 자동 분류 (보스용 / 사냥용 / 혼합) — 앱 v21 KMS 규칙 동기화
 *   장비 특수·유틸(비전투/사냥용) 제외 대상은 아래 4가지만:
 *     · 경험치 유틸(정령의 펜던트·혈맹의 반지·경험치 부스트 링 등) · 특수 옵션(그리드 펜던트)
 *     · 드메 사냥템(아이템 드롭률/메소 획득량 잠재) · 안드로이드(하트 발동용)
 *   시드링(리스트레인트·컨티뉴어스 등)·훈장·메달·뱃지·포켓·기계 심장·하트는 정상 스펙업 장비로 유지하고,
 *   시드링은 specialRings 카운트(보스용 판정)에만 집계합니다. (www/index.html · pc/index.html v21과 동일)
 *   장비: 경험치 유틸·드메 비중이 높으면 사냥용, 보공·방무·딜링 잠재·시드링이 있으면 보스용, 섞이면 혼합
 *   어빌리티: 메소 획득량·아이템 드롭률 등이면 사냥용,
 *             보스/상태이상 데미지·크확·버프지속·공속·패시브 등이면 보스용, 섞이면 혼합
 * ================================================================== */
const SPECIAL_RING_RE = /리스트레인트|컨티뉴어스|웨폰퍼프|링\s*오브\s*썸|리스크테이커|얼티메이텀|크라이시스|리플렉티브|리미트\s*링|오버패스|듀러빌리티|버든\s*리프트|헬스컷|크리티컬\s*데미지\s*링|크리데미지\s*링/;
const EXP_NAME_RE = /정령의\s*펜던트|혈맹의\s*반지|경험치\s*부스트\s*링|부스트\s*링/;
const UTIL_NAME_RE = /그리드\s*펜던트/;
const ANDROID_SLOT_RE = /안드로이드/;

function equipKindOf(e) {
  const s = String((e && e.slot) || "") + " " + String((e && e.part) || "") + " " + String((e && e.name) || "");
  if (/엠블렘|파워소스/.test(s)) return "emblem";
  if (/기계\s*심장|하트/.test(s)) return "heart";
  if (/보조\s*무기|보조무기|화살깃|방패/.test(s)) return "subweapon";
  if (/반지|링/.test(s)) return "ring";
  if (/모자|상의|하의|한벌옷|전신|신발|장갑|건틀릿|망토|어깨/.test(s)) return "armor";
  if (/무기|활|보우|스태프|완드|대검|소드|도끼|창|클로|너클|건|아대|튜너|소울|캐논/.test(s)) return "weapon";
  if (/얼굴|눈\s*장식|안경|안대|귀고리|귀걸이|이어링|펜던트|목걸이|벨트|포켓|뱃지|훈장|메달/.test(s)) return "accessory";
  return "other";
}
function equipOptSegments(e) {
  const txt = String((e && e.potText) || "") + " · " + String((e && e.adiText) || "");
  return txt.split(/\s*(?:·|\n|,|\|)\s*/).map(function (s) { return String(s || "").trim(); }).filter(function (s) {
    return s && !/없음$/.test(s);
  });
}
function equipDmeStats(e) {
  let drop = 0, meso = 0, lines = 0;
  equipOptSegments(e).forEach(function (s) {
    const md = s.match(/(?:아이템\s*(?:드롭률|획득률)|드랍률)[^0-9%]*(\d+(?:\.\d+)?)\s*%/);
    const mm = s.match(/(?:메소\s*획득량|메획)[^0-9%]*(\d+(?:\.\d+)?)\s*%/);
    if (md) { drop += parseFloat(md[1]); lines++; }
    if (mm) { meso += parseFloat(mm[1]); lines++; }
  });
  return { drop: drop, meso: meso, total: drop + meso, lines: lines };
}
function equipDealStats(e) {
  let boss = 0, ied = 0, atkPct = 0, critDmg = 0, cd = 0, dealLines = 0;
  const statSum = { STR: 0, DEX: 0, INT: 0, LUK: 0, ALL: 0, HP: 0 };
  equipOptSegments(e).forEach(function (s) {
    let hit = false;
    if (/보스\s*몬스터.*데미지|보공/.test(s)) { boss++; hit = true; }
    if (/방어율\s*무시|방무/.test(s)) { ied++; hit = true; }
    if (/(?:공격력|마력)\s*\+?\s*\d+(?:\.\d+)?\s*%/.test(s)) { atkPct++; hit = true; }
    if (/크리티컬\s*데미지|크뎀/.test(s)) { critDmg++; hit = true; }
    if (/재사용\s*대기시간\s*감소|쿨타임\s*감소|쿨감/.test(s)) { cd++; hit = true; }
    const ms = s.match(/(STR|DEX|INT|LUK|올스탯|HP)\s*\+?\s*(\d+(?:\.\d+)?)\s*%/);
    if (ms) {
      statSum[ms[1] === "올스탯" ? "ALL" : ms[1]] += parseFloat(ms[2]);
      hit = true;
    }
    if (hit) dealLines++;
  });
  const mainStat = Math.max(statSum.STR + statSum.ALL, statSum.DEX + statSum.ALL, statSum.INT + statSum.ALL, statSum.LUK + statSum.ALL, statSum.HP);
  return { boss: boss, ied: ied, atkPct: atkPct, critDmg: critDmg, cd: cd, mainStat: mainStat, dealLines: dealLines };
}
function isSeedRingEquip(e) {
  if (!e) return false;
  const name = String(e.name || "");
  const slot = String(e.slot || "");
  return SPECIAL_RING_RE.test(name) || /특수\s*(스킬\s*)?반지|예비\s*특수\s*반지/.test(slot) || !!e.ring_special || !!e.ringSpecial || Number(e.specialRingLevel) > 0;
}
function equipMetaInfo(e) {
  const info = { special: false, reasonKey: "", reason: "", badge: "", kind: equipKindOf(e || {}) };
  if (!e) return info;
  const name = String(e.name || "");
  const slot = String(e.slot || "");
  const part = String(e.part || "");
  const opt = String(e.potText || "") + " " + String(e.adiText || "");
  if (EXP_NAME_RE.test(name) || /경험치\s*(?:획득량|추가)/.test(opt)) {
    info.special = true; info.reasonKey = "exp"; info.reason = "경험치 유틸"; info.badge = "특수/유틸";
    return info;
  }
  if (UTIL_NAME_RE.test(name)) {
    info.special = true; info.reasonKey = "util"; info.reason = "특수 옵션"; info.badge = "특수/유틸";
    return info;
  }
  if (ANDROID_SLOT_RE.test(slot + " " + part)) {
    info.special = true; info.reasonKey = "android"; info.reason = "안드로이드(하트 발동용)"; info.badge = "";
    return info;
  }
  if (info.kind === "ring" || info.kind === "accessory") {
    const dme = equipDmeStats(e);
    if (dme.lines >= 2 || dme.total >= 20) {
      const deal = equipDealStats(e);
      const dealPrimary = dme.lines < 2 && (deal.mainStat >= 21 || deal.boss >= 1 || deal.ied >= 1 || deal.atkPct >= 1 || deal.critDmg >= 1 || deal.cd >= 1);
      if (!dealPrimary) {
        info.special = true; info.reasonKey = "dme"; info.reason = "드메 사냥템"; info.badge = "특수/유틸";
        return info;
      }
    }
  }
  return info;
}
function summarizeEquipPreset(items) {
  let dmeTotal = 0, expUtil = 0, specialRings = 0, specialSlots = 0, bossLines = 0, damageItems = 0;
  (items || []).forEach(function (e) {
    const m = equipMetaInfo(e);
    const dme = equipDmeStats(e);
    dmeTotal += dme.total;
    if (m.reasonKey === "exp" || m.reasonKey === "util") expUtil++;
    if (isSeedRingEquip(e)) specialRings++;
    if (m.reasonKey === "android") specialSlots++; // v21: 특수 슬롯으로 따로 빼는 건 안드로이드뿐
    const deal = equipDealStats(e);
    if (deal.boss >= 1) bossLines += deal.boss;
    if (deal.boss >= 1 || deal.ied >= 1 || deal.atkPct >= 1 || deal.critDmg >= 1 || deal.mainStat >= 15) damageItems++;
  });
  const huntHeavy = dmeTotal >= 40 || expUtil > 0;
  const hunt = huntHeavy || (dmeTotal >= 20 && specialRings === 0);
  const boss = specialRings > 0 || bossLines >= 2 || (damageItems >= 8 && !huntHeavy);
  let label = "혼합";
  if (hunt && !boss) label = "사냥용";
  else if (boss && !hunt) label = "보스용";
  else if (hunt && boss) label = (huntHeavy && specialRings === 0) ? "사냥용" : "혼합";
  return { dmeTotal: dmeTotal, expUtil: expUtil, specialRings: specialRings, specialSlots: specialSlots, damageItems: damageItems, label: label };
}
const ABILITY_HUNT_RE = /메소\s*획득량|아이템\s*(?:드롭률|획득률)|일반\s*몬스터.*데미지|경험치\s*획득량/;
const ABILITY_BOSS_RE = /보스\s*몬스터.*데미지|상태\s*이상.*데미지|크리티컬\s*확률|패시브\s*스킬\s*레벨|공격\s*속도|버프\s*(?:스킬의\s*)?지속\s*시간|재사용\s*대기시간\s*미적용|다수\s*공격\s*스킬\s*대상/;
function classifyAbilityLines(lines) {
  let hunt = 0, boss = 0;
  (lines || []).forEach(function (l) {
    const v = String((l && l.value) || l || "");
    if (ABILITY_HUNT_RE.test(v)) hunt++;
    if (ABILITY_BOSS_RE.test(v)) boss++;
  });
  if (hunt > 0 && boss === 0) return "사냥용";
  if (boss > 0 && hunt === 0) return "보스용";
  return "혼합";
}
function mapAbilityLines(arr) {
  return (Array.isArray(arr) ? arr : []).map(function (a, i) {
    const no = (a && a.ability_no !== undefined && a.ability_no !== null && String(a.ability_no) !== "") ? String(a.ability_no) : String(i + 1);
    return {
      no: no,
      grade: String((a && a.ability_grade) || ""),
      gradeCode: GRADE_CODE[a && a.ability_grade] || "N",
      value: String((a && a.ability_value) || "")
    };
  }).filter(function (x) { return x.value; }).slice(0, 3);
}
/** 프리셋 번호는 1~3만 유효 (누락·범위 밖이면 1) */
function clampPresetNo(v) {
  const n = Math.round(Number(v));
  return (isFinite(n) && n >= 1 && n <= 3) ? n : 1;
}
function buildAbilityPresets(ability) {
  if (!ability) return null;
  const presetNo = clampPresetNo(ability.preset_no);
  const activeInfo = mapAbilityLines(ability.ability_info);
  const activeGrade = String(ability.ability_grade || "");
  const nums = [1, 2, 3].filter(function (n) {
    return ability["ability_preset_" + n] != null || (n === presetNo && (activeInfo.length > 0 || activeGrade));
  });
  const list = nums.length ? nums : [presetNo];
  const presets = list.map(function (n) {
    const raw = ability["ability_preset_" + n];
    let lines = raw ? mapAbilityLines(raw.ability_info) : [];
    if (n === presetNo && !lines.length) lines = activeInfo;
    const grade = (raw && raw.ability_preset_grade) ? String(raw.ability_preset_grade) : (n === presetNo ? activeGrade : "");
    return {
      presetNo: n,
      active: n === presetNo,
      grade: grade,
      gradeCode: GRADE_CODE[grade] || "N",
      lines: lines,
      label: classifyAbilityLines(lines)
    };
  });
  const remainFameNum = Number(ability.remain_fame);
  return {
    presetNo: presetNo,
    activeGrade: activeGrade,
    remainFame: (ability.remain_fame !== undefined && ability.remain_fame !== null && isFinite(remainFameNum)) ? remainFameNum : null,
    presets: presets
  };
}
function buildEquipPresets(equip, activeItems) {
  if (!equip) return null;
  const presetNo = clampPresetNo(equip.preset_no);
  const activeRaw = Array.isArray(equip.item_equipment) ? equip.item_equipment : null;
  const nums = [1, 2, 3].filter(function (n) {
    return Array.isArray(equip["item_equipment_preset_" + n]) || (n === presetNo && (activeRaw || Array.isArray(activeItems)));
  });
  const list = nums.length ? nums : [presetNo];
  const presets = list.map(function (n) {
    let rawList = equip["item_equipment_preset_" + n];
    if (!Array.isArray(rawList) && n === presetNo) rawList = activeRaw;
    let items;
    if (Array.isArray(rawList)) items = rawList.map(mapEquip).slice(0, 30);
    else if (n === presetNo && Array.isArray(activeItems)) items = activeItems.slice(0, 30);
    else items = [];
    const s = summarizeEquipPreset(items);
    return {
      presetNo: n,
      active: n === presetNo,
      label: s.label,
      dmeTotal: s.dmeTotal,
      expUtil: s.expUtil,
      specialRings: s.specialRings,
      specialSlots: s.specialSlots,
      damageItems: s.damageItems,
      items: items
    };
  });
  return { presetNo: presetNo, presets: presets };
}

/* ================================================================== *
 * v2.4 — 전투력 변동 원인 (직전 유효 날짜 스냅샷과의 차이)
 *   실제로 확인 가능한 차이만 사실로 적고, 장비·프리셋·길드·레벨·어빌리티 변화 없이
 *   전투력·스탯만 변했을 때는 buff_hint 로 "버프·보약·도핑 변동 가능(추정)"만 표기합니다.
 * ================================================================== */
const CP_GRADE_SHORT = { L: "레전", U: "유닉", E: "에픽", R: "레어", N: "없음" };
const CP_GRADE_LONG = { L: "레전드리", U: "유니크", E: "에픽", R: "레어", N: "일반" };
const CP_POT_ORDER = { L: 5, U: 4, E: 3, R: 2, N: 1 };

/** 전투력에 영향을 주는 주요 스탯 (final_stat 의 stat_name 패턴 → 짧은 라벨) */
const CP_STAT_DIFF_PICKS = [
  { re: /보스.*데미지/, label: "보공", pct: true },
  { re: /방어율.*무시/, label: "방무", pct: true },
  { re: /크리티컬.*데미지/, label: "크뎀", pct: true },
  { re: /크리티컬.*확률/, label: "크확", pct: true },
  { re: /^공격력$/, label: "공격력", pct: false },
  { re: /^마력$/, label: "마력", pct: false },
  { re: /^DEX$|^민첩$/, label: "민첩", pct: false },
  { re: /^STR$|^힘$/, label: "힘", pct: false },
  { re: /^INT$|^지능$|^지력$/, label: "지능", pct: false },
  { re: /^LUK$|^행운$/, label: "행운", pct: false },
  { re: /^최대 HP$|^HP$/, label: "최대 HP", pct: false },
  { re: /^스타포스$/, label: "스타포스", pct: false },
  { re: /^아케인포스$/, label: "아케인포스", pct: false },
  { re: /^어센틱포스$/, label: "어센틱포스", pct: false },
  { re: /^데미지$/, label: "데미지", pct: true },
  { re: /^상태이상.*데미지$/, label: "상태이상 데미지", pct: true }
];

/** stat.final_stat → { statName: rawValue } */
function mapFinalStat(stat) {
  const map = {};
  if (!stat || !Array.isArray(stat.final_stat)) return map;
  stat.final_stat.forEach(function (s) {
    if (!s || typeof s.stat_name !== "string") return;
    map[s.stat_name] = s.stat_value;
  });
  return map;
}

/** "98.36" / "1,360.00" / "300%" → 숫자 또는 null */
function parseStatNum(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).replace(/,/g, "").trim();
  if (!s) return null;
  const m = s.match(/^-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = parseFloat(m[0]);
  return isFinite(n) ? n : null;
}

/** v2.8.1 — 여러 후보 키 중 처음으로 숫자로 읽히는 final_stat 값 (실제 NEXON 키 우선 · legacy 폴백) */
function parseStatNumFirst(statMap, keys) {
  for (let i = 0; i < keys.length; i++) {
    const n = parseStatNum(statMap[keys[i]]);
    if (n !== null) return n;
  }
  return null;
}

function fmtCommaNum(n, digits) {
  let s = String(roundTo(Math.abs(n), digits === undefined ? 2 : digits));
  const parts = s.split(".");
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return parts.join(".");
}

/** 증감 표시: +10%p / -1,234 / +32 */
function fmtSignedStat(n, pct) {
  return (n > 0 ? "+" : "-") + fmtCommaNum(n) + (pct ? "%p" : "");
}

/** 스탯 값 표시: 300% / 1,360 */
function fmtStatVal(n, pct) {
  return fmtCommaNum(n) + (pct ? "%" : "");
}

/** final_stat 차이 중 주요 스탯만 (사실) */
function diffFinalStat(prevStat, curStat) {
  const prevMap = mapFinalStat(prevStat);
  const curMap = mapFinalStat(curStat);
  const out = [];
  const used = {};
  const names = Object.keys(curMap).concat(Object.keys(prevMap).filter(function (n) {
    return !Object.prototype.hasOwnProperty.call(curMap, n);
  }));
  CP_STAT_DIFF_PICKS.forEach(function (pick) {
    for (let i = 0; i < names.length; i++) {
      const n = names[i];
      if (used[n] || !pick.re.test(n)) continue;
      const a = parseStatNum(prevMap[n]);
      const b = parseStatNum(curMap[n]);
      if (a === null || b === null || a === b) continue;
      used[n] = true;
      const d = roundTo(b - a, 2);
      out.push({
        label: pick.label + " " + fmtSignedStat(d, pick.pct),
        detail: n + " " + fmtStatVal(a, pick.pct) + " → " + fmtStatVal(b, pick.pct),
        impact: d > 0 ? "up" : "down"
      });
      break;
    }
  });
  return out;
}

/** 장착 장비 슬롯별 차이 (이름 교체 · 스타포스 · 잠재/에디 등급·옵션 · 특수반지 레벨) */
function diffEquipSlots(prevEquips, curEquips) {
  const out = [];
  const prevMap = {};
  const curMap = {};
  (prevEquips || []).forEach(function (e) { if (e && e.slot) prevMap[e.slot] = e; });
  (curEquips || []).forEach(function (e) { if (e && e.slot) curMap[e.slot] = e; });
  const slots = [];
  (curEquips || []).forEach(function (e) { if (e && e.slot && slots.indexOf(e.slot) < 0) slots.push(e.slot); });
  (prevEquips || []).forEach(function (e) { if (e && e.slot && slots.indexOf(e.slot) < 0) slots.push(e.slot); });

  slots.forEach(function (slot) {
    const a = prevMap[slot];
    const b = curMap[slot];
    if (!a && b) {
      out.push({ label: "장비 장착 " + slot, detail: slot + " · " + b.name + " 장착", impact: "info", _prio: 2 });
      return;
    }
    if (a && !b) {
      out.push({ label: "장비 해제 " + slot, detail: slot + " · " + a.name + " 해제", impact: "info", _prio: 2 });
      return;
    }
    if (!a || !b) return;
    if (a.name !== b.name) {
      out.push({ label: "장비 교체 " + slot, detail: slot + ": " + a.name + " → " + b.name, impact: "info", _prio: 2 });
      return;
    }
    const nm = b.name;
    if (a.star !== b.star) {
      out.push({
        label: "스타포스 ★" + a.star + "→★" + b.star,
        detail: slot + " " + nm + " 스타포스 ★" + a.star + " → ★" + b.star,
        impact: b.star > a.star ? "up" : "down",
        _prio: 3
      });
    }
    const pa = a.pot || "N", pb = b.pot || "N";
    if (pa !== pb) {
      out.push({
        label: "잠재 " + (CP_GRADE_SHORT[pa] || pa) + "→" + (CP_GRADE_SHORT[pb] || pb),
        detail: slot + " " + nm + " 잠재 등급: " + (CP_GRADE_LONG[pa] || pa) + " → " + (CP_GRADE_LONG[pb] || pb),
        impact: (CP_POT_ORDER[pb] || 0) > (CP_POT_ORDER[pa] || 0) ? "up" : "down",
        _prio: 4
      });
    } else if (String(a.potText || "") !== String(b.potText || "")) {
      out.push({
        label: "잠재 옵션 변동 " + slot,
        detail: slot + " " + nm + " 잠재: " + (a.potText || "-") + " → " + (b.potText || "-"),
        impact: "info",
        _prio: 6
      });
    }
    const aa = a.adi || "N", ab = b.adi || "N";
    if (aa !== ab) {
      out.push({
        label: "에디 " + (CP_GRADE_SHORT[aa] || aa) + "→" + (CP_GRADE_SHORT[ab] || ab),
        detail: slot + " " + nm + " 에디셔널 등급: " + (CP_GRADE_LONG[aa] || aa) + " → " + (CP_GRADE_LONG[ab] || ab),
        impact: (CP_POT_ORDER[ab] || 0) > (CP_POT_ORDER[aa] || 0) ? "up" : "down",
        _prio: 5
      });
    } else if (String(a.adiText || "") !== String(b.adiText || "")) {
      out.push({
        label: "에디 옵션 변동 " + slot,
        detail: slot + " " + nm + " 에디셔널: " + (a.adiText || "-") + " → " + (b.adiText || "-"),
        impact: "info",
        _prio: 7
      });
    }
    const sa = Number(a.specialRingLevel) || 0, sb = Number(b.specialRingLevel) || 0;
    if (sa !== sb) {
      out.push({
        label: "특수반지 Lv." + sa + "→" + sb,
        detail: slot + " " + nm + " 특수반지 레벨 " + sa + " → " + sb,
        impact: sb > sa ? "up" : "down",
        _prio: 8
      });
    }
  });
  return out;
}

/* ================================================================== *
 * v2.5 — 전투력 변동 원인 전면 확장 헬퍼
 *   하이퍼스탯 · 링크 스킬 · 유니온(스탯/점령/공대원) · 아티팩트 · 챔피언
 *   · 세트 효과 · HEXA 스탯 · 심볼 · 기타 능력치 · 길드 스킬
 *   모두 API가 실제로 준 값의 차이만 사실로 사용합니다.
 * ================================================================== */

function hasObj(v) { return v !== null && v !== undefined && typeof v === "object"; }

function clampPresetTo(v, max) {
  const n = Math.round(Number(v));
  return (isFinite(n) && n >= 1 && n <= (max || 3)) ? n : 1;
}

/** 스탯 이름 → 짧은 한글 라벨 (final_stat · 하이퍼스탯 · 유니온 · 아티팩트 · 챔피언 공용) */
function shortStatName(name) {
  const s = String(name === null || name === undefined ? "" : name).trim();
  if (!s) return "";
  if (/보스\s*몬스터.*데미지|보스.*데미지/.test(s)) return "보공";
  if (/일반\s*몬스터.*데미지/.test(s)) return "일반몬스터 데미지";
  if (/방어율\s*무시/.test(s)) return "방무";
  if (/크리티컬\s*데미지/.test(s)) return "크뎀";
  if (/크리티컬.*확률/.test(s)) return "크확";
  if (/올스탯/.test(s)) return "올스탯";
  if (/최대\s*HP|^HP$/.test(s)) return "최대 HP";
  if (/최대\s*MP|^MP$/.test(s)) return "최대 MP";
  if (/공격력\s*\/\s*마력|공격력.*마력/.test(s)) return "공마";
  if (/^공격력$/.test(s)) return "공격력";
  if (/^마력$/.test(s)) return "마력";
  if (/^STR$|힘/.test(s)) return "STR";
  if (/^DEX$|민첩/.test(s)) return "DEX";
  if (/^INT$|지능|지력/.test(s)) return "INT";
  if (/^LUK$|행운/.test(s)) return "LUK";
  if (/아케인포스/.test(s)) return "아케인포스";
  if (/어센틱포스/.test(s)) return "어센틱포스";
  if (/스타포스/.test(s)) return "스타포스";
  if (/상태\s*이상\s*내성/.test(s)) return "상태이상내성";
  if (/버프\s*지속|지속\s*시간/.test(s)) return "버프지속";
  if (/재사용|쿨타임/.test(s)) return "쿨감";
  if (/경험치/.test(s)) return "경험치";
  if (/데미지/.test(s)) return "데미지";
  if (/공격력/.test(s)) return "공격력";
  if (/마력/.test(s)) return "마력";
  return s;
}

/** 백분율(%) 스탯인지 이름으로 추정 (수치 문자열에 %가 없을 때의 보조 판단) */
function isPctStatName(name) {
  const s = String(name || "");
  if (/STR|DEX|INT|LUK|아케인포스|어센틱포스|스타포스|공격력\s*\/\s*마력|^공격력$|^마력$|^최대\s*HP$|^최대\s*MP$|상태\s*이상\s*내성/.test(s)) return false;
  return /보스|방어율|크리티컬|데미지|경험치|버프|지속|%/.test(s);
}

/**
 * "보스 몬스터 공격 시 데미지 23% 증가" / "공격력 18, 마력 18 증가" 같은
 * 유니온·아티팩트·챔피언 스탯 설명 문자열 → { 키: { key, fullName, value, pct } }
 */
function parseStatDescs(list) {
  const out = {};
  (Array.isArray(list) ? list : []).forEach(function (raw) {
    const whole = String(raw === null || raw === undefined ? "" : raw).trim();
    if (!whole) return;
    whole.split(/\s*,\s*/).forEach(function (clauseRaw) {
      let clause = String(clauseRaw || "").trim();
      if (!clause) return;
      const isNeg = /감소\s*$/.test(clause);
      clause = clause.replace(/\s*(증가|감소)\s*$/, "").trim();
      const numRe = /[+\-]?\d+(?:\.\d+)?/g;
      let m = null, last = null;
      while ((m = numRe.exec(clause)) !== null) last = m;
      if (!last) return;
      let value = parseFloat(last[0].replace(/^\+/, ""));
      if (!isFinite(value)) return;
      if (isNeg && value > 0) value = -value;
      const idx = last.index;
      const name = clause.slice(0, idx).replace(/[+\-:()]+$/, "").trim();
      if (!name) return;
      const key = shortStatName(name);
      if (!key) return;
      const pct = /%/.test(clause) || isPctStatName(name);
      if (out[key]) out[key].value = roundTo(out[key].value + value, 2);
      else out[key] = { key: key, fullName: name, value: roundTo(value, 2), pct: pct };
    });
  });
  return out;
}

/** 두 스탯 설명 목록의 합계 차이 → [{key, fullName, a, b, delta, pct}] */
function diffStatDescs(prevList, curList) {
  const a = parseStatDescs(prevList);
  const b = parseStatDescs(curList);
  const keys = [];
  Object.keys(a).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
  Object.keys(b).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
  const out = [];
  keys.forEach(function (k) {
    const va = a[k] ? a[k].value : 0;
    const vb = b[k] ? b[k].value : 0;
    if (va === vb) return;
    const pct = !!((a[k] && a[k].pct) || (b[k] && b[k].pct));
    const fullName = (b[k] && b[k].fullName) || (a[k] && a[k].fullName) || k;
    out.push({ key: k, fullName: fullName, a: va, b: vb, delta: roundTo(vb - va, 2), pct: pct });
  });
  return out;
}

/* ---------------------------- 하이퍼스탯 ---------------------------- */
function hyperArr(hs, presetNo) {
  if (!hasObj(hs)) return null;
  const arr = hs["hyper_stat_preset_" + presetNo];
  return Array.isArray(arr) ? arr : null;
}
function mapHyperEntries(list) {
  const map = {};
  (Array.isArray(list) ? list : []).forEach(function (e) {
    if (!e || !e.stat_type) return;
    const key = shortStatName(e.stat_type) || String(e.stat_type);
    const lv = Number(e.stat_level);
    map[key] = {
      key: key,
      statType: String(e.stat_type),
      level: isFinite(lv) ? lv : 0,
      increase: (e.stat_increase === undefined || e.stat_increase === null) ? "" : String(e.stat_increase)
    };
  });
  return map;
}
function parseIncreaseText(inc) {
  const s = String(inc === undefined || inc === null ? "" : inc).trim();
  if (!s) return null;
  const m = s.match(/[+\-]?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = parseFloat(m[0].replace(/^\+/, ""));
  if (!isFinite(n)) return null;
  return { value: n, pct: /%/.test(s) };
}
function diffHyperStat(prev, cur) {
  const out = { preset: null, diffs: [], comparable: false };
  if (!hasObj(prev) || !hasObj(cur)) return out;
  out.comparable = true;
  const pRaw = prev.use_preset_no, cRaw = cur.use_preset_no;
  const pHas = pRaw !== undefined && pRaw !== null && String(pRaw).trim() !== "";
  const cHas = cRaw !== undefined && cRaw !== null && String(cRaw).trim() !== "";
  const pNo = clampPresetTo(pRaw, 3), cNo = clampPresetTo(cRaw, 3);
  if (pHas && cHas && pNo !== cNo) out.preset = { from: pNo, to: cNo };
  const pa = hyperArr(prev, pNo), pb = hyperArr(cur, cNo);
  if (!pa || !pb) return out;
  const ma = mapHyperEntries(pa), mb = mapHyperEntries(pb);
  const keys = [];
  Object.keys(ma).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
  Object.keys(mb).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
  keys.forEach(function (k) {
    const ea = ma[k], eb = mb[k];
    const a = ea ? ea.level : 0, b = eb ? eb.level : 0;
    if (a === b) return;
    const ia = ea ? parseIncreaseText(ea.increase) : null;
    const ib = eb ? parseIncreaseText(eb.increase) : null;
    const va = ia ? ia.value : (a === 0 ? 0 : null);
    const vb = ib ? ib.value : (b === 0 ? 0 : null);
    const statType = (eb && eb.statType) || (ea && ea.statType) || k;
    const pct = !!((ia && ia.pct) || (ib && ib.pct) || isPctStatName(statType));
    out.diffs.push({
      key: k, statType: statType,
      aLevel: a, bLevel: b,
      aInc: ea ? ea.increase : "", bInc: eb ? eb.increase : "",
      aVal: va, bVal: vb, pct: pct
    });
  });
  return out;
}

/**
 * v2.7 — 하이퍼스탯 프리셋 1·2·3 요약 + 공식 전투력 비율 추정(hyperStatEstCP)
 *   · 프리셋별 추정 전투력은 KMS 전투력 공식의 핵심 인자만으로 계산한다:
 *       CP ∝ (4 × 주스탯 + 부스탯) × 공마 × (1 + (데미지% + 보공%) / 100) × (1.35 + 크뎀% / 100)
 *     방무·크확·경험치·일몹뎀·드롭·메소·스탠스·상태이상 내성·방어력·DF/TF·아케인포스는 제외.
 *   · 활성 프리셋의 final_stat 값에 프리셋별 하이퍼스탯 증가량 차이(Δ)를 더해 비율을 만들고
 *       estimatedCP = round(현재 전투력 × factor(프리셋) / factor(활성 프리셋))
 *     로 환산한다. (추정치이며 NEXON Open API 실측 전투력이 아니다)
 *   · 주스탯·부스탯 하이퍼스탯 증가량은 % 미적용 고정 스탯이므로 (4×주스탯 + 부스탯)에 직접 더하고,
 *     하이퍼스탯 공마(+3/lv)도 고정 공마로 현재 공격력/마력에 직접 더한다(% 적용 여부는 세부 보정 제외).
 *   · 제논·데몬어벤져 등 특수 직업이거나 필요한 스탯이 없으면 cpMethod = "level-sum-fallback":
 *     v2.6 처럼 보스용 스탯 투자 레벨 합(bossLevels)이 가장 큰 프리셋을 bestPresetNo 로 쓰고
 *     estimatedCP / estimatedDelta / estimatedRatio 는 null.
 */
const HYPER_CP_FORMULA_NOTE = "주스탯·공마·데미지·보공·크뎀 비율 추정 (방무·크확·%미적용 세부 보정 제외)";
const HYPER_CP_SPECIAL_JOB_RE = /제논|데몬어벤져/;
const HYPER_CP_JOB_RULES = [
  { re: /아크메이지|비숍|플레임위자드|에반|루미너스|일리움|라라|키네시스|배틀메이지/, main: "INT", sub: "LUK", atk: "마력" },
  { re: /보우마스터|신궁|패스파인더|메르세데스|윈드브레이커|와일드헌터|엔젤릭버스터|카인/, main: "DEX", sub: "STR", atk: "공격력" },
  { re: /나이트로드|섀도어|듀얼블레이더|호영|카데나|칼리|팬텀|나이트워커/, main: "LUK", sub: "DEX", atk: "공격력" },
  { re: /히어로|팔라딘|다크나이트|소울마스터|미하일|블래스터|카이저|제로|아란|데몬슬레이어|아델|스트라이커|바이퍼|캐논마스터|메카닉|아크|렌/, main: "STR", sub: "DEX", atk: "공격력" }
];
const HYPER_CP_SUB_BY_MAIN = { STR: "DEX", DEX: "STR", INT: "LUK", LUK: "DEX" };
const HYPER_CP_STAT_KEYS = ["STR", "DEX", "INT", "LUK"];

function hyperCpJobStats(job, statMap) {
  const name = String(job || "");
  if (HYPER_CP_SPECIAL_JOB_RE.test(name)) return null;
  for (let i = 0; i < HYPER_CP_JOB_RULES.length; i++) {
    if (HYPER_CP_JOB_RULES[i].re.test(name)) {
      return { main: HYPER_CP_JOB_RULES[i].main, sub: HYPER_CP_JOB_RULES[i].sub, atk: HYPER_CP_JOB_RULES[i].atk };
    }
  }
  // 직업 매핑이 없는 직업: final_stat 에서 가장 큰 주스탯을 주스탯으로 본다
  let bestKey = "", bestVal = -1;
  HYPER_CP_STAT_KEYS.forEach(function (k) {
    const v = parseStatNum(statMap[k]);
    if (v !== null && v > bestVal) { bestVal = v; bestKey = k; }
  });
  if (!bestKey) return null;
  return { main: bestKey, sub: HYPER_CP_SUB_BY_MAIN[bestKey] || "DEX", atk: bestKey === "INT" ? "마력" : "공격력" };
}

/** final_stat 에서 하이퍼스탯 프리셋 추정 전투력 계산에 필요한 현재 값(활성 프리셋 기준)을 읽는다 */
function buildHyperCpContext(stat, basic) {
  if (!stat || !Array.isArray(stat.final_stat)) return null;
  const currentCP = extractCombatPower(stat);
  if (!(currentCP > 0)) return null;
  const statMap = mapFinalStat(stat);
  const js = hyperCpJobStats(basic && basic.character_class, statMap);
  if (!js) return null;
  const main = parseStatNum(statMap[js.main]);
  const sub = parseStatNum(statMap[js.sub]);
  const atk = parseStatNum(statMap[js.atk]);
  const dmg = parseStatNum(statMap["데미지"]);
  // v2.8.1 — 실제 NEXON final_stat 키는 "보스 몬스터 데미지" (기존 키는 legacy 로 폴백)
  const boss = parseStatNumFirst(statMap, ["보스 몬스터 데미지", "보스 몬스터 공격 시 데미지"]);
  const critDmg = parseStatNum(statMap["크리티컬 데미지"]);
  if (!(main > 0) || sub === null || !(atk > 0) || dmg === null || boss === null || critDmg === null) return null;
  return { currentCP: currentCP, mainKey: js.main, subKey: js.sub, atkKey: js.atk, main: main, sub: sub, atk: atk, dmg: dmg, boss: boss, critDmg: critDmg };
}

/**
 * v2.11 — statContext: 모든 캐릭터의 스타포스 Δ전투력 시뮬레이션에 쓰는 기준 스탯 묶음.
 *   이미 받아 온 /character/stat.final_stat 만으로 만든다 (추가 Nexon API 호출 0회).
 *   · STR·DEX·INT·LUK·공격력·마력·전투력: 정수 (없으면 null)
 *   · 보스 데미지·데미지·크리티컬 데미지·방어율 무시: 소수 2자리 숫자 (없으면 null)
 *   · mainStatKey: 직업 주스탯 키 — 판정 불가(제논·데몬어벤져·미지의 직업)면 null
 */
const STAT_CONTEXT_JOB_RULES = [
  { re: /아크메이지|비숍|플레임위자드|에반|루미너스|일리움|라라|키네시스|배틀메이지/, key: "INT" },
  { re: /보우마스터|신궁|패스파인더|메르세데스|윈드브레이커|와일드헌터|엔젤릭버스터|카인|캡틴|메카닉/, key: "DEX" },
  { re: /나이트로드|섀도어|듀얼블레이더|호영|카데나|칼리|팬텀|나이트워커/, key: "LUK" },
  { re: /히어로|팔라딘|다크나이트|소울마스터|미하일|블래스터|카이저|제로|아란|데몬슬레이어|아델|스트라이커|바이퍼|캐논마스터|캐논슈터|은월|아크|렌/, key: "STR" }
];
function jobMainStatKey(job) {
  const name = String(job || "");
  if (!name) return null;
  // 특수 직업(제논 = STR/DEX/LUK 3스탯 · 데몬어벤져 = HP)은 단일 주스탯이 없어 null
  if (/제논|데몬\s*어벤져/.test(name)) return null;
  for (let i = 0; i < STAT_CONTEXT_JOB_RULES.length; i++) {
    if (STAT_CONTEXT_JOB_RULES[i].re.test(name)) return STAT_CONTEXT_JOB_RULES[i].key;
  }
  return null;
}
function buildStatContext(stat, basic) {
  if (!stat || !Array.isArray(stat.final_stat)) return null;
  const m = mapFinalStat(stat);
  const intNum = function (keys) {
    const keysArr = Array.isArray(keys) ? keys : [keys];
    for (let i = 0; i < keysArr.length; i++) {
      const v = parseStatNum(m[keysArr[i]]);
      if (v !== null) return Math.round(v);
    }
    return null;
  };
  const decNum = function (keys) {
    const keysArr = Array.isArray(keys) ? keys : [keys];
    for (let i = 0; i < keysArr.length; i++) {
      const v = parseStatNum(m[keysArr[i]]);
      if (v !== null) return roundTo(v, 2);
    }
    return null;
  };
  return {
    STR: intNum("STR"),
    DEX: intNum("DEX"),
    INT: intNum("INT"),
    LUK: intNum("LUK"),
    attackPower: intNum("공격력"),
    magicPower: intNum("마력"),
    bossDmg: decNum(["보스 몬스터 데미지", "보스 몬스터 공격 시 데미지"]),
    dmg: decNum("데미지"),
    critDmg: decNum("크리티컬 데미지"),
    ignoreDef: decNum("방어율 무시"),
    combatPower: intNum("전투력"),
    mainStatKey: jobMainStatKey(basic && basic.character_class)
  };
}

/** 하이퍼스탯 한 프리셋의 전투력 관련 증가량 (주스탯·부스탯·공마·데미지·보공·크뎀) */
function hyperCpContrib(presetStats, ctx) {
  const out = { main: 0, sub: 0, atk: 0, dmg: 0, boss: 0, critDmg: 0 };
  (Array.isArray(presetStats) ? presetStats : []).forEach(function (st) {
    if (!st) return;
    const key = String(st.key || "");
    const lv = Number(st.level) || 0;
    if (lv <= 0) return;
    const inc = parseIncreaseText(st.increase);
    if (!inc) return;
    if (key === ctx.mainKey) out.main += inc.value;
    else if (key === ctx.subKey) out.sub += inc.value;
    else if (key === "공마") out.atk += inc.value;
    else if (key === "데미지") out.dmg += inc.value;
    else if (key === "보공") out.boss += inc.value;
    else if (key === "크뎀") out.critDmg += inc.value;
  });
  return out;
}

function hyperCpFactor(v) {
  const statTerm = 4 * v.main + v.sub;
  if (!(statTerm > 0) || !(v.atk > 0)) return 0;
  const dmgTerm = 1 + (v.dmg + v.boss) / 100;
  const critTerm = 1.35 + v.critDmg / 100;
  if (!(dmgTerm > 0) || !(critTerm > 0)) return 0;
  return statTerm * v.atk * dmgTerm * critTerm;
}

function isHuntHyperKey(key, statType) {
  const k = String(key || "");
  const t = String(statType || "");
  return /^(경험치|일반몬스터 데미지|아이템 드롭률|메소 획득량)$/.test(k)
    || /경험치|일반\s*몬스터|드롭률|메소\s*획득/.test(t);
}
function buildHyperStatPresets(hs, stat, basic) {
  if (!hasObj(hs)) return null;
  const rawActive = hs.use_preset_no;
  const activeNo = clampPresetTo(rawActive, 3);
  const presets = [];
  for (let p = 1; p <= 3; p++) {
    const arr = hyperArr(hs, p);
    if (!arr) continue;
    let bossLevels = 0, huntLevels = 0;
    const stats = [];
    arr.forEach(function (e) {
      if (!e || !e.stat_type) return;
      const lvRaw = Number(e.stat_level);
      const lv = isFinite(lvRaw) ? Math.max(0, lvRaw) : 0;
      const key = shortStatName(e.stat_type) || String(e.stat_type);
      const hunt = isHuntHyperKey(key, e.stat_type);
      if (lv > 0) { if (hunt) huntLevels += lv; else bossLevels += lv; }
      stats.push({
        key: key,
        label: key,
        level: lv,
        increase: (e.stat_increase === undefined || e.stat_increase === null) ? "" : String(e.stat_increase),
        hunt: hunt
      });
    });
    presets.push({
      presetNo: p,
      active: p === activeNo,
      bossLevels: bossLevels,
      huntLevels: huntLevels,
      role: "mixed",
      stats: stats
    });
  }
  if (!presets.length) return null;

  // v2.7 — 공식 전투력 비율 추정 (추가 subrequest 없음: 현재 stat · hyper-stat 응답만 사용)
  let cpMethod = "level-sum-fallback";
  const estCtx = stat ? buildHyperCpContext(stat, basic) : null;
  if (estCtx) {
    const contribs = {};
    presets.forEach(function (p) { contribs[p.presetNo] = hyperCpContrib(p.stats, estCtx); });
    const activeP = presets.filter(function (p) { return p.presetNo === activeNo; })[0];
    const activeC = activeP ? contribs[activeP.presetNo] : null;
    if (activeP && activeC) {
      const fActive = hyperCpFactor(estCtx);
      if (fActive > 0) {
        let estOk = true;
        const est = {};
        presets.forEach(function (p) {
          const c = contribs[p.presetNo];
          const v = {
            main: estCtx.main + (c.main - activeC.main),
            sub: estCtx.sub + (c.sub - activeC.sub),
            atk: estCtx.atk + (c.atk - activeC.atk),
            dmg: estCtx.dmg + (c.dmg - activeC.dmg),
            boss: estCtx.boss + (c.boss - activeC.boss),
            critDmg: estCtx.critDmg + (c.critDmg - activeC.critDmg)
          };
          const f = hyperCpFactor(v);
          if (!(f > 0)) { estOk = false; return; }
          est[p.presetNo] = {
            estimatedCP: Math.round(estCtx.currentCP * f / fActive),
            estimatedRatio: roundTo(f / fActive, 4)
          };
        });
        if (estOk) {
          cpMethod = "formula-ratio";
          presets.forEach(function (p) {
            const e = est[p.presetNo];
            p.estimatedCP = e.estimatedCP;
            p.estimatedDelta = e.estimatedCP - estCtx.currentCP;
            p.estimatedRatio = e.estimatedRatio;
          });
        }
      }
    }
  }

  let best = null;
  if (cpMethod === "formula-ratio") {
    // bestPresetNo — 추정 전투력(estimatedCP)이 가장 높은 프리셋
    presets.forEach(function (p) {
      if (!best || p.estimatedCP > best.estimatedCP) best = p;
    });
  } else {
    // fallback — v2.6 그대로 보스용 스탯 투자 레벨 합(bossLevels)이 가장 큰 프리셋
    presets.forEach(function (p) {
      if (!best || p.bossLevels > best.bossLevels) best = p;
    });
    presets.forEach(function (p) {
      p.estimatedCP = null;
      p.estimatedDelta = null;
      p.estimatedRatio = null;
    });
  }
  const bestPresetNo = (cpMethod === "formula-ratio")
    ? (best ? best.presetNo : activeNo)
    : ((best && best.bossLevels > 0) ? best.presetNo : activeNo);
  const bestBoss = best ? best.bossLevels : 0;
  presets.forEach(function (p) {
    p.isBest = p.presetNo === bestPresetNo;
    if (p.bossLevels === 0 && p.huntLevels === 0) p.role = "none";
    else if (p.presetNo === bestPresetNo && p.bossLevels > p.huntLevels) p.role = "boss";
    else if (p.huntLevels >= 10 && p.bossLevels < bestBoss) p.role = "hunt";
    else if (p.huntLevels > p.bossLevels) p.role = "hunt";
    else if (p.bossLevels > p.huntLevels) p.role = "boss";
    else p.role = "mixed";
  });
  return {
    presetNo: activeNo,
    bestPresetNo: bestPresetNo,
    cpMethod: cpMethod,
    cpFormulaNote: HYPER_CP_FORMULA_NOTE,
    presets: presets
  };
}

/* ----------------------------- 링크 스킬 ----------------------------- */
function mapLinkList(list) {
  const map = {};
  (Array.isArray(list) ? list : []).forEach(function (s) {
    if (!s || !s.skill_name) return;
    const name = String(s.skill_name);
    map[name] = {
      name: name,
      level: Number(s.skill_level) || 0,
      effect: String(s.skill_effect || "")
    };
  });
  return map;
}
function linkListSig(list) {
  const m = mapLinkList(list);
  const keys = Object.keys(m).sort();
  return keys.map(function (k) { return k + "|" + m[k].level; }).join(";");
}
function findLinkPresetNo(ls, activeList) {
  if (!hasObj(ls) || !Array.isArray(activeList) || !activeList.length) return 0;
  const sig = linkListSig(activeList);
  if (!sig) return 0;
  for (let n = 1; n <= 3; n++) {
    const arr = ls["character_link_skill_preset_" + n];
    if (Array.isArray(arr) && arr.length && linkListSig(arr) === sig) return n;
  }
  return 0;
}
function diffLinkSkill(prev, cur) {
  const out = { preset: null, diffs: [], comparable: false };
  if (!hasObj(prev) || !hasObj(cur)) return out;
  const pa = prev.character_link_skill, pb = cur.character_link_skill;
  if (!Array.isArray(pa) || !Array.isArray(pb)) return out;
  out.comparable = true;
  const pNo = findLinkPresetNo(prev, pa), cNo = findLinkPresetNo(cur, pb);
  if (pNo > 0 && cNo > 0 && pNo !== cNo) out.preset = { from: pNo, to: cNo };
  const ma = mapLinkList(pa), mb = mapLinkList(pb);
  const names = [];
  Object.keys(ma).forEach(function (k) { if (names.indexOf(k) < 0) names.push(k); });
  Object.keys(mb).forEach(function (k) { if (names.indexOf(k) < 0) names.push(k); });
  names.forEach(function (k) {
    const a = ma[k], b = mb[k];
    if (a && !b) out.diffs.push({ type: "remove", name: k, aLevel: a.level, bLevel: 0, effect: a.effect });
    else if (!a && b) out.diffs.push({ type: "add", name: k, aLevel: 0, bLevel: b.level, effect: b.effect });
    else if (a && b && a.level !== b.level) out.diffs.push({ type: "level", name: k, aLevel: a.level, bLevel: b.level, effect: b.effect || a.effect });
  });
  return out;
}

/* ---------------------------- 유니온 공격대 ---------------------------- */
function unionPresetNo(v) {
  const n = Math.round(Number(v));
  return (isFinite(n) && n >= 1 && n <= 5) ? n : 0;
}
function unionStatSig(list) {
  const m = parseStatDescs(list);
  const keys = Object.keys(m).sort();
  return keys.map(function (k) { return k + "=" + m[k].value; }).join(";");
}
function findUnionStatePresetNo(ur, activeList) {
  if (!hasObj(ur) || !Array.isArray(activeList) || !activeList.length) return 0;
  if (!Array.isArray(ur.union_state_stat_preset)) return 0;
  const sig = unionStatSig(activeList);
  if (!sig) return 0;
  for (let i = 0; i < ur.union_state_stat_preset.length; i++) {
    const p = ur.union_state_stat_preset[i];
    if (!p) continue;
    if (Array.isArray(p.union_state_stat) && unionStatSig(p.union_state_stat) === sig) {
      const n = Number(p.preset_no);
      return isFinite(n) ? n : 0;
    }
  }
  return 0;
}
function diffUnionRaider(prev, cur) {
  const out = {
    raiderPreset: null, statePreset: null,
    stateDiffs: [], occupiedDiffs: [], raiderDiffs: [],
    comparable: false
  };
  if (!hasObj(prev) || !hasObj(cur)) return out;
  out.comparable = true;
  const pr = unionPresetNo(prev.use_preset_no), cr = unionPresetNo(cur.use_preset_no);
  if (pr > 0 && cr > 0 && pr !== cr) out.raiderPreset = { from: pr, to: cr };
  if (Array.isArray(prev.union_state_stat) && Array.isArray(cur.union_state_stat)) {
    out.stateDiffs = diffStatDescs(prev.union_state_stat, cur.union_state_stat);
    const ps = findUnionStatePresetNo(prev, prev.union_state_stat);
    const cs = findUnionStatePresetNo(cur, cur.union_state_stat);
    if (ps > 0 && cs > 0 && ps !== cs) out.statePreset = { from: ps, to: cs };
  }
  if (Array.isArray(prev.union_occupied_stat) && Array.isArray(cur.union_occupied_stat)) {
    out.occupiedDiffs = diffStatDescs(prev.union_occupied_stat, cur.union_occupied_stat);
  }
  if (Array.isArray(prev.union_raider_stat) && Array.isArray(cur.union_raider_stat)) {
    out.raiderDiffs = diffStatDescs(prev.union_raider_stat, cur.union_raider_stat);
  }
  return out;
}

/* --------------------------- 유니온 아티팩트 --------------------------- */
function artifactEffectDescs(effects) {
  return (Array.isArray(effects) ? effects : []).map(function (e) {
    if (!e) return "";
    if (typeof e === "string") return e;
    const nm = String(e.name || "").trim();
    const lv = Number(e.level);
    if (/\d/.test(nm)) return nm;
    return nm + " " + (isFinite(lv) ? lv : 0);
  }).filter(Boolean);
}
function diffUnionArtifact(prev, cur) {
  const out = { preset: null, diffs: [], rawChanged: false, comparable: false };
  if (!hasObj(prev) || !hasObj(cur)) return out;
  out.comparable = true;
  const pa = prev.use_preset_no, ca = cur.use_preset_no;
  const pn = (pa !== undefined && pa !== null && String(pa) !== "") ? Math.round(Number(pa)) : 0;
  const cn = (ca !== undefined && ca !== null && String(ca) !== "") ? Math.round(Number(ca)) : 0;
  if (pn > 0 && cn > 0 && pn !== cn) out.preset = { from: pn, to: cn };
  if (Array.isArray(prev.union_artifact_effect) && Array.isArray(cur.union_artifact_effect)) {
    const pl = artifactEffectDescs(prev.union_artifact_effect);
    const cl = artifactEffectDescs(cur.union_artifact_effect);
    out.diffs = diffStatDescs(pl, cl);
    out.rawChanged = pl.slice().sort().join("|") !== cl.slice().sort().join("|");
  }
  return out;
}

/* ---------------------------- 유니온 챔피언 ---------------------------- */
function championBadgeDescs(champ) {
  if (!hasObj(champ)) return null;
  const out = [];
  const total = champ.champion_badge_total_info;
  if (Array.isArray(total) && total.length) {
    total.forEach(function (b) { if (b && b.stat) out.push(String(b.stat)); });
    return out;
  }
  const list = champ.union_champion;
  if (Array.isArray(list)) {
    list.forEach(function (c) {
      if (c && Array.isArray(c.champion_badge_info)) {
        c.champion_badge_info.forEach(function (b) { if (b && b.stat) out.push(String(b.stat)); });
      }
    });
    return out;
  }
  return null;
}
function championRosterSig(champ) {
  if (!hasObj(champ) || !Array.isArray(champ.union_champion)) return "";
  return champ.union_champion.map(function (c) {
    if (!c) return "";
    return String(c.champion_slot || "") + "|" + String(c.champion_name || "") + "|" + String(c.champion_grade || "");
  }).filter(Boolean).sort().join(";");
}

/* ----------------------------- 세트 효과 ----------------------------- */
function mapSetEffect(se) {
  if (!hasObj(se) || !Array.isArray(se.set_effect)) return null;
  const map = {};
  se.set_effect.forEach(function (s) {
    if (!s || !s.set_name) return;
    const name = String(s.set_name);
    const count = Number(s.total_set_count) || 0;
    let sig = "";
    if (Array.isArray(s.set_effect_info)) {
      sig = s.set_effect_info.map(function (o) {
        return String((o && o.set_count) || "") + "|" + String((o && o.set_option) || "");
      }).sort().join(";");
    }
    map[name] = { name: name, count: count, sig: sig };
  });
  return map;
}

/* ----------------------------- HEXA 스탯 ----------------------------- */
function hexaCoresList(hx) {
  if (!hasObj(hx)) return null;
  const tiers = ["character_hexa_stat_core", "character_hexa_stat_core_2", "character_hexa_stat_core_3", "character_hexa_stat_core_4"];
  const out = [];
  let any = false;
  tiers.forEach(function (field, ti) {
    const arr = hx[field];
    if (!Array.isArray(arr)) return;
    any = true;
    arr.forEach(function (core, ci) {
      if (!core) return;
      out.push({ tier: ti + 1, idx: ci, core: core });
    });
  });
  return any ? out : null;
}
function hexaCoreKey(entry) {
  const c = entry.core;
  const slot = (c.slot_id !== undefined && c.slot_id !== null && String(c.slot_id) !== "") ? String(c.slot_id) : String(entry.idx);
  return "T" + entry.tier + "#" + slot;
}
function hexaCoreDescribe(c) {
  const parts = [];
  function part(nm, lv) {
    const l = Number(lv);
    if (!nm || !isFinite(l) || l <= 0) return;
    parts.push(shortStatName(nm) + " Lv." + l);
  }
  part(c.main_stat_name, c.main_stat_level);
  part(c.sub_stat_name_1, c.sub_stat_level_1);
  part(c.sub_stat_name_2, c.sub_stat_level_2);
  return parts.join(" · ");
}

/* ------------------------------ 심볼 ------------------------------ */
function mapSymbols(sym) {
  if (!hasObj(sym) || !Array.isArray(sym.symbol)) return null;
  const map = {};
  sym.symbol.forEach(function (s) {
    if (!s || !s.symbol_name) return;
    const name = String(s.symbol_name);
    function num(v) { const n = parseStatNum(v); return n === null ? 0 : n; }
    map[name] = {
      name: name,
      level: Number(s.symbol_level) || 0,
      force: num(s.symbol_force),
      str: num(s.symbol_str), dex: num(s.symbol_dex), int: num(s.symbol_int), luk: num(s.symbol_luk), hp: num(s.symbol_hp)
    };
  });
  return map;
}
function shortSymbolName(name) {
  const s = String(name || "").trim();
  const m = s.match(/^(.+?)\s*심볼$/);
  return m ? m[1].trim() : s;
}

/* --------------------------- 기타 능력치 --------------------------- */
function flattenOtherStat(other) {
  if (!hasObj(other) || !Array.isArray(other.other_stat)) return null;
  const map = {};
  other.other_stat.forEach(function (entry) {
    if (!entry) return;
    const type = String(entry.other_stat_type || "");
    const infos = Array.isArray(entry.stat_info) ? entry.stat_info : [];
    infos.forEach(function (info) {
      if (!info || !info.stat_name) return;
      const nm = String(info.stat_name);
      map[type + "|" + nm] = {
        type: type, name: nm,
        value: (info.stat_value === undefined || info.stat_value === null) ? "" : String(info.stat_value)
      };
    });
  });
  return map;
}

/* --------------------------- 길드 스킬(보유 레벨) --------------------------- */
function mapGuildSkills(gb) {
  if (!hasObj(gb)) return null;
  const map = {};
  const fields = [["guild_skill", "길드 스킬"], ["guild_noblesse_skill", "노블레스 스킬"]];
  let any = false;
  fields.forEach(function (f) {
    const arr = gb[f[0]];
    if (!Array.isArray(arr)) return;
    any = true;
    arr.forEach(function (s) {
      if (!s || !s.skill_name) return;
      map[f[0] + "|" + String(s.skill_name)] = {
        group: f[1], name: String(s.skill_name), level: Number(s.skill_level) || 0
      };
    });
  });
  return any ? map : null;
}

/**
 * v2.4 — 현재 스냅샷과 직전 유효 날짜 스냅샷을 비교해 전투력 변동 원인을 요약합니다.
 * 비교할 전투력이 없으면 null. 변동이 0이면 items: [] · summary "주요 변동 없음".
 */
function buildCpChangeReason(pack) {
  const curBasic = pack.curBasic || {};
  const prevBasic = pack.prevBasic || {};
  const curStat = pack.curStat;
  const prevStat = pack.prevStat;
  const curEquip = pack.curEquip || {};
  const prevEquip = pack.prevEquip || {};
  const curAbility = pack.curAbility;
  const prevAbility = pack.prevAbility;
  const curEquips = pack.curEquips || [];
  const prevEquips = pack.prevEquips || [];
  const prevDate = pack.prevDate || null;
  const toDate = pack.toDate || null;
  // v2.5 — 새로 비교하는 프리셋·스탯 스냅샷 (한쪽 API 실패 시 가짜 diff 금지)
  const prevHyper = pack.prevHyper, curHyper = pack.curHyper;
  const prevLink = pack.prevLink, curLink = pack.curLink;
  const prevUnion = pack.prevUnion, curUnion = pack.curUnion;
  const prevArtifact = pack.prevArtifact, curArtifact = pack.curArtifact;
  const prevChampion = pack.prevChampion, curChampion = pack.curChampion;
  const prevSetEffect = pack.prevSetEffect, curSetEffect = pack.curSetEffect;
  const prevHexa = pack.prevHexa, curHexa = pack.curHexa;
  const prevSymbol = pack.prevSymbol, curSymbol = pack.curSymbol;
  const prevOther = pack.prevOther, curOther = pack.curOther;
  const prevGuildBasic = pack.prevGuildBasic || null, curGuildBasic = pack.curGuildBasic || null;
  const unavailable = [];
  function isNilVal(v) { return v === null || v === undefined; }
  function markMissing(prevVal, curVal, label) {
    if (isNilVal(prevVal) !== isNilVal(curVal)) unavailable.push(label);
  }
  markMissing(pack.prevEquip && Array.isArray(pack.prevEquip.item_equipment) ? 1 : null,
             pack.curEquip && Array.isArray(pack.curEquip.item_equipment) ? 1 : null, "장비");
  markMissing(pack.prevAbility, pack.curAbility, "어빌리티");
  markMissing(prevHyper, curHyper, "하이퍼스탯");
  markMissing(prevLink, curLink, "링크");
  markMissing(prevUnion, curUnion, "유니온");
  markMissing(prevArtifact, curArtifact, "아티팩트");
  markMissing(prevChampion, curChampion, "챔피언");
  markMissing(prevSetEffect, curSetEffect, "세트효과");
  markMissing(prevHexa, curHexa, "HEXA 스탯");
  markMissing(prevSymbol, curSymbol, "심볼");
  markMissing(prevOther, curOther, "기타 능력치");
  markMissing(prevGuildBasic, curGuildBasic, "길드 스킬");

  const curCp = extractCombatPower(curStat);
  const prevCp = extractCombatPower(prevStat);
  if (curCp === null || prevCp === null) return null;
  const delta = curCp - prevCp;
  const direction = delta > 0 ? "up" : (delta < 0 ? "down" : "flat");

  if (delta === 0) {
    return {
      fromDate: prevDate, toDate: toDate,
      prevCombatPower: prevCp, currentCombatPower: curCp,
      delta: 0, direction: "flat",
      summary: "주요 변동 없음", items: [], estimated: false,
      partial: unavailable.length > 0,
      source: "nexon-diff"
    };
  }

  const items = [];
  function push(prio, kind, label, detail, impact, extra) {
    const it = { kind: kind, label: label, detail: detail, impact: impact, _prio: prio };
    if (extra) { Object.keys(extra).forEach(function (k) { it[k] = extra[k]; }); }
    items.push(it);
  }
  const changeImpact = delta > 0 ? "up" : "down";
  let hasStructural = false;

  // 1) 장비 프리셋 · 장비 차이 (직전·현재 장비 배열이 모두 있을 때만 비교 — 한쪽 API 실패 시 오판 금지)
  const equipComparable = !!(pack.curEquip && Array.isArray(pack.curEquip.item_equipment)
    && pack.prevEquip && Array.isArray(pack.prevEquip.item_equipment));
  const prevPresetNo = equipComparable ? clampPresetNo(prevEquip.preset_no) : 1;
  const curPresetNo = equipComparable ? clampPresetNo(curEquip.preset_no) : 1;
  const presetKnown = equipComparable && (prevEquip.preset_no !== undefined || curEquip.preset_no !== undefined);
  const presetChanged = presetKnown && prevPresetNo !== curPresetNo;
  const equipDiffs = equipComparable ? diffEquipSlots(prevEquips, curEquips) : [];

  if (presetChanged) {
    hasStructural = true;
    const prevLabel = summarizeEquipPreset(prevEquips).label;
    const curLabel = summarizeEquipPreset(curEquips).label;
    push(1, "preset", "장비 프리셋 " + prevPresetNo + "→" + curPresetNo + "번",
      "장비 프리셋 " + prevPresetNo + "번(" + prevLabel + ") → " + curPresetNo + "번(" + curLabel + ")", changeImpact);
    if (equipDiffs.length) {
      const sortedEq = equipDiffs.slice().sort(function (a, b) { return a._prio - b._prio; });
      const ex = sortedEq.slice(0, 2).map(function (d) { return d.detail; }).join(" / ");
      push(2, "equip", "장비 " + equipDiffs.length + "부위 변동",
        ex + (equipDiffs.length > 2 ? " 외 " + (equipDiffs.length - 2) + "부위" : ""), changeImpact);
    }
  } else if (equipDiffs.length) {
    hasStructural = true;
    const sortedEq = equipDiffs.slice().sort(function (a, b) { return a._prio - b._prio; });
    if (sortedEq.length <= 4) {
      sortedEq.forEach(function (d) { push(d._prio, "equip", d.label, d.detail, d.impact); });
    } else {
      sortedEq.slice(0, 3).forEach(function (d) { push(d._prio, "equip", d.label, d.detail, d.impact); });
      const rest = sortedEq.slice(3);
      push(9, "equip", "장비 외 " + rest.length + "부위 변동",
        rest.slice(0, 2).map(function (d) { return d.detail; }).join(" / "), changeImpact);
    }
  }

  // 2) 길드
  const prevGuild = String(prevBasic.character_guild_name || "").trim();
  const curGuild = String(curBasic.character_guild_name || "").trim();
  if (prevGuild !== curGuild) {
    hasStructural = true;
    if (!curGuild) push(10, "guild", "길드 탈퇴", prevGuild + " 길드 탈퇴", "info");
    else if (!prevGuild) push(10, "guild", "길드 가입", curGuild + " 길드 가입", "info");
    else push(10, "guild", "길드 변경", prevGuild + " → " + curGuild, "info");
  }

  // 3) 레벨
  const prevLevel = Number(prevBasic.character_level) || 0;
  const curLevel = Number(curBasic.character_level) || 0;
  if (prevLevel > 0 && curLevel > prevLevel) {
    hasStructural = true;
    push(11, "level", "레벨업", "Lv." + prevLevel + " → Lv." + curLevel, "up");
  }

  // 4) 어빌리티 (프리셋 · 옵션)
  if (prevAbility && curAbility) {
    const prevAbNo = clampPresetNo(prevAbility.preset_no);
    const curAbNo = clampPresetNo(curAbility.preset_no);
    const prevLines = mapAbilityLines(prevAbility.ability_info);
    const curLines = mapAbilityLines(curAbility.ability_info);
    if (prevAbNo !== curAbNo) {
      hasStructural = true;
      push(12, "ability", "어빌리티 프리셋 " + prevAbNo + "→" + curAbNo + "번",
        "어빌리티 프리셋 " + prevAbNo + "번(" + classifyAbilityLines(prevLines) + ") → " + curAbNo + "번(" + classifyAbilityLines(curLines) + ")", changeImpact);
    } else {
      const prevSig = prevLines.map(function (l) { return l.value; }).join(" | ");
      const curSig = curLines.map(function (l) { return l.value; }).join(" | ");
      if (prevLines.length && curLines.length && prevSig !== curSig) {
        hasStructural = true;
        let detail = "어빌리티 옵션 변동";
        for (let i = 0; i < 3; i++) {
          const a = prevLines[i] ? prevLines[i].value : "";
          const b = curLines[i] ? curLines[i].value : "";
          if (a !== b) { detail = (i + 1) + "번 줄: " + (a || "없음") + " → " + (b || "없음"); break; }
        }
        push(13, "ability", "어빌리티 옵션 변동", detail, changeImpact);
      }
    }
  }

  // 5) v2.5 — 하이퍼스탯 (프리셋 · 스탯 레벨/증가량)
  if (hasObj(prevHyper) && hasObj(curHyper)) {
    const hd = diffHyperStat(prevHyper, curHyper);
    if (hd.preset) {
      hasStructural = true;
      push(14, "hyper_stat", "하이퍼스탯 프리셋 " + hd.preset.from + "→" + hd.preset.to + "번",
        "하이퍼스탯 프리셋 " + hd.preset.from + "번 → " + hd.preset.to + "번", changeImpact);
    }
    if (hd.diffs.length) {
      hasStructural = true;
      const sortedH = hd.diffs.slice().sort(function (a, b) {
        return Math.abs(b.bLevel - b.aLevel) - Math.abs(a.bLevel - a.aLevel);
      });
      sortedH.slice(0, 4).forEach(function (d) {
        const deltaVal = (d.aVal !== null && d.bVal !== null) ? roundTo(d.bVal - d.aVal, 2) : null;
        const lbl = deltaVal !== null
          ? "하이퍼스탯 " + d.key + " " + fmtSignedStat(deltaVal, d.pct)
          : "하이퍼스탯 " + d.key + " Lv." + d.aLevel + "→" + d.bLevel;
        const det = "하이퍼스탯 " + d.statType + " Lv." + d.aLevel + (d.aInc ? "(" + d.aInc + ")" : "") +
          " → Lv." + d.bLevel + (d.bInc ? "(" + d.bInc + ")" : "");
        const imp = deltaVal !== null ? (deltaVal > 0 ? "up" : (deltaVal < 0 ? "down" : "info")) : (d.bLevel > d.aLevel ? "up" : "down");
        push(15, "hyper_stat", lbl, det, imp);
      });
      if (sortedH.length > 4) {
        const restH = sortedH.slice(4);
        push(15.5, "hyper_stat", "하이퍼스탯 외 " + restH.length + "개 항목 변동",
          restH.map(function (d) { return d.key + " Lv." + d.aLevel + "→Lv." + d.bLevel; }).join(" · "), changeImpact);
      }
    }
  }

  // 6) v2.5 — 링크 스킬 (프리셋 일치 여부 · 해제/추가/레벨 변동)
  if (hasObj(prevLink) && hasObj(curLink)) {
    const ld = diffLinkSkill(prevLink, curLink);
    if (ld.preset) {
      hasStructural = true;
      push(14, "link", "링크 프리셋 " + ld.preset.from + "→" + ld.preset.to + "번",
        "링크 스킬 프리셋 " + ld.preset.from + "번 → " + ld.preset.to + "번", changeImpact);
    }
    if (ld.diffs.length) {
      hasStructural = true;
      const orderL = { remove: 0, add: 1, level: 2 };
      const sortedL = ld.diffs.slice().sort(function (a, b) {
        return (orderL[a.type] - orderL[b.type]) || (Math.abs(b.bLevel - b.aLevel) - Math.abs(a.bLevel - a.aLevel));
      });
      sortedL.slice(0, 4).forEach(function (d) {
        const eff = d.effect ? (" · " + String(d.effect).slice(0, 48)) : "";
        if (d.type === "remove") {
          push(20, "link", "링크 해제 " + d.name, "링크 스킬 해제: " + d.name + " (Lv." + d.aLevel + eff + ")", "down");
        } else if (d.type === "add") {
          push(20, "link", "링크 추가 " + d.name, "링크 스킬 추가: " + d.name + " (Lv." + d.bLevel + eff + ")", "up");
        } else {
          push(20, "link", "링크 Lv. " + d.name + " " + d.aLevel + "→" + d.bLevel,
            "링크 스킬 " + d.name + ": Lv." + d.aLevel + " → Lv." + d.bLevel + eff,
            d.bLevel > d.aLevel ? "up" : "down");
        }
      });
      if (sortedL.length > 4) {
        const restL = sortedL.slice(4);
        push(20.5, "link", "링크 외 " + restL.length + "개 변동",
          restL.map(function (d) { return d.name + (d.type === "remove" ? " 해제" : d.type === "add" ? " 추가" : " Lv." + d.aLevel + "→" + d.bLevel); }).join(" / "), changeImpact);
      }
    }
  }

  // 7) v2.5 — 유니온 (스탯 프리셋 · 스탯 · 공격대 점령 · 공격대원)
  if (hasObj(prevUnion) && hasObj(curUnion)) {
    const ud = diffUnionRaider(prevUnion, curUnion);
    if (ud.raiderPreset) {
      hasStructural = true;
      push(14, "union", "유니온 공격대 프리셋 " + ud.raiderPreset.from + "→" + ud.raiderPreset.to + "번",
        "유니온 공격대(공격대원) 프리셋 " + ud.raiderPreset.from + "번 → " + ud.raiderPreset.to + "번", changeImpact);
    }
    if (ud.statePreset) {
      hasStructural = true;
      push(14, "union", "유니온 스탯 프리셋 " + ud.statePreset.from + "→" + ud.statePreset.to + "번",
        "유니온 스탯 프리셋 " + ud.statePreset.from + "번 → " + ud.statePreset.to + "번", changeImpact);
    }
    const pushUnionDiffs = function (list, prio, prefix, detailPrefix, cap) {
      if (!list.length) return;
      hasStructural = true;
      const sorted = list.slice().sort(function (a, b) { return Math.abs(b.delta) - Math.abs(a.delta); });
      sorted.slice(0, cap).forEach(function (d) {
        push(prio, "union", prefix + " " + d.key + " " + fmtSignedStat(d.delta, d.pct),
          detailPrefix + " " + d.fullName + " " + fmtStatVal(d.a, d.pct) + " → " + fmtStatVal(d.b, d.pct),
          d.delta > 0 ? "up" : "down");
      });
      if (sorted.length > cap) {
        const restU = sorted.slice(cap);
        push(prio + 0.5, "union", prefix + " 외 " + restU.length + "개 항목 변동",
          restU.map(function (d) { return d.key + " " + fmtSignedStat(d.delta, d.pct); }).join(" · "), changeImpact);
      }
    };
    pushUnionDiffs(ud.stateDiffs, 16, "유니온 스탯", "유니온 스탯 효과", 3);
    pushUnionDiffs(ud.occupiedDiffs, 17, "유니온 점령", "유니온 공격대 점령 효과", 2);
    pushUnionDiffs(ud.raiderDiffs, 18, "유니온 공대원", "유니온 공격대원 효과", 2);
  }

  // 8) v2.5 — 유니온 아티팩트
  if (hasObj(prevArtifact) && hasObj(curArtifact)) {
    const ad = diffUnionArtifact(prevArtifact, curArtifact);
    if (ad.preset) {
      hasStructural = true;
      push(14, "union_artifact", "아티팩트 프리셋 " + ad.preset.from + "→" + ad.preset.to + "번",
        "유니온 아티팩트 프리셋 " + ad.preset.from + "번 → " + ad.preset.to + "번", changeImpact);
    }
    if (ad.diffs.length) {
      hasStructural = true;
      ad.diffs.slice().sort(function (a, b) { return Math.abs(b.delta) - Math.abs(a.delta); }).slice(0, 3).forEach(function (d) {
        push(19, "union_artifact", "아티팩트 " + d.key + " " + fmtSignedStat(d.delta, d.pct),
          "유니온 아티팩트 " + d.fullName + " " + fmtStatVal(d.a, d.pct) + " → " + fmtStatVal(d.b, d.pct),
          d.delta > 0 ? "up" : "down");
      });
    } else if (ad.rawChanged) {
      hasStructural = true;
      push(19, "union_artifact", "아티팩트 효과 변동", "유니온 아티팩트 효과 구성이 바뀌었어요", changeImpact);
    }
  }

  // 9) v2.5 — 유니온 챔피언 (휘장 효과)
  if (hasObj(prevChampion) && hasObj(curChampion)) {
    const pbd = championBadgeDescs(prevChampion), cbd = championBadgeDescs(curChampion);
    if (pbd && cbd) {
      const cdiff = diffStatDescs(pbd, cbd);
      if (cdiff.length) {
        hasStructural = true;
        cdiff.slice().sort(function (a, b) { return Math.abs(b.delta) - Math.abs(a.delta); }).slice(0, 2).forEach(function (d) {
          push(21, "union_champion", "챔피언 휘장 " + d.key + " " + fmtSignedStat(d.delta, d.pct),
            "유니온 챔피언 휘장 효과 " + d.fullName + " " + fmtStatVal(d.a, d.pct) + " → " + fmtStatVal(d.b, d.pct),
            d.delta > 0 ? "up" : "down");
        });
      } else {
        const psig = championRosterSig(prevChampion), csig = championRosterSig(curChampion);
        if (psig !== csig) {
          hasStructural = true;
          push(21, "union_champion", "유니온 챔피언 변동", "유니온 챔피언 구성이 바뀌었어요 (휘장 효과 증감은 확인되지 않음)", "info");
        }
      }
    }
  }

  // 10) v2.5 — 세트 효과
  const prevSets = mapSetEffect(prevSetEffect), curSets = mapSetEffect(curSetEffect);
  if (prevSets && curSets) {
    const setNames = [];
    Object.keys(prevSets).forEach(function (k) { if (setNames.indexOf(k) < 0) setNames.push(k); });
    Object.keys(curSets).forEach(function (k) { if (setNames.indexOf(k) < 0) setNames.push(k); });
    const setItems = [];
    setNames.forEach(function (n) {
      const a = prevSets[n], b = curSets[n];
      if (!a && b) setItems.push({ impact: "up", label: b.name + " " + b.count + "세트 적용", detail: "세트 효과 " + b.name + " " + b.count + "세트 적용", rank: b.count });
      else if (a && !b) setItems.push({ impact: "down", label: "세트 해제 " + a.name, detail: "세트 효과 " + a.name + " (" + a.count + "세트) 해제", rank: a.count });
      else if (a && b && a.count !== b.count) setItems.push({ impact: b.count > a.count ? "up" : "down", label: b.name + " " + a.count + "→" + b.count + "세트", detail: "세트 효과 " + b.name + " " + a.count + "세트 → " + b.count + "세트", rank: Math.abs(b.count - a.count) });
      else if (a && b && a.sig !== b.sig) setItems.push({ impact: "info", label: b.name + " 세트 옵션 변동", detail: "세트 효과 " + b.name + " 활성 옵션 변동", rank: 0 });
    });
    if (setItems.length) {
      hasStructural = true;
      setItems.sort(function (a, b) { return b.rank - a.rank; }).slice(0, 3).forEach(function (s) {
        push(22, "set_effect", s.label, s.detail, s.impact);
      });
    }
  }

  // 11) v2.5 — HEXA 스탯 (별도 6차 코어 탭 없이 원인 분석에만 작게 반영)
  const prevCores = hexaCoresList(prevHexa), curCores = hexaCoresList(curHexa);
  if (prevCores && curCores) {
    const pCoreMap = {}, cCoreMap = {};
    prevCores.forEach(function (e) { pCoreMap[hexaCoreKey(e)] = e; });
    curCores.forEach(function (e) { cCoreMap[hexaCoreKey(e)] = e; });
    const coreKeys = [];
    Object.keys(pCoreMap).forEach(function (k) { if (coreKeys.indexOf(k) < 0) coreKeys.push(k); });
    Object.keys(cCoreMap).forEach(function (k) { if (coreKeys.indexOf(k) < 0) coreKeys.push(k); });
    const hexaItems = [];
    coreKeys.forEach(function (k) {
      const a = pCoreMap[k], b = cCoreMap[k];
      if (!a && b) { hexaItems.push({ impact: "up", rank: 99, label: "HEXA 스탯 코어 추가", detail: "HEXA 스탯: " + hexaCoreDescribe(b.core) }); return; }
      if (a && !b) { hexaItems.push({ impact: "down", rank: 99, label: "HEXA 스탯 코어 해제", detail: "HEXA 스탯: " + hexaCoreDescribe(a.core) + " 해제" }); return; }
      const da = hexaCoreDescribe(a.core), db = hexaCoreDescribe(b.core);
      if (da === db) return;
      const aMain = Number(a.core.main_stat_level) || 0, bMain = Number(b.core.main_stat_level) || 0;
      const aSub = (Number(a.core.sub_stat_level_1) || 0) + (Number(a.core.sub_stat_level_2) || 0);
      const bSub = (Number(b.core.sub_stat_level_1) || 0) + (Number(b.core.sub_stat_level_2) || 0);
      const dMain = bMain - aMain, dSub = bSub - aSub;
      const mainShort = shortStatName(b.core.main_stat_name || a.core.main_stat_name || "");
      const lbl = dMain !== 0
        ? ("HEXA 스탯 " + mainShort + " Lv." + aMain + "→" + bMain)
        : ("HEXA 스탯 " + mainShort + " 변동");
      const imp = (dMain + dSub) > 0 ? "up" : ((dMain + dSub) < 0 ? "down" : "info");
      hexaItems.push({ impact: imp, rank: Math.abs(dMain) + Math.abs(dSub), label: lbl,
        detail: "HEXA 스탯: " + da + " → " + db });
    });
    if (hexaItems.length) {
      hasStructural = true;
      hexaItems.sort(function (a, b) { return b.rank - a.rank; });
      hexaItems.slice(0, 2).forEach(function (h) {
        push(23, "hexa_stat", h.label, h.detail, h.impact);
      });
      if (hexaItems.length > 2) {
        push(23.5, "hexa_stat", "HEXA 스탯 외 " + (hexaItems.length - 2) + "개 코어 변동",
          hexaItems.slice(2).map(function (h) { return h.label; }).join(" · "), changeImpact);
      }
    }
  }

  // 12) v2.5 — 심볼 (레벨·포스·주스탯)
  const prevSym = mapSymbols(prevSymbol), curSym = mapSymbols(curSymbol);
  if (prevSym && curSym) {
    const symNames = [];
    Object.keys(prevSym).forEach(function (k) { if (symNames.indexOf(k) < 0) symNames.push(k); });
    Object.keys(curSym).forEach(function (k) { if (symNames.indexOf(k) < 0) symNames.push(k); });
    const symItems = [];
    symNames.forEach(function (n) {
      const a = prevSym[n], b = curSym[n];
      if (!a && b) { symItems.push({ impact: "up", rank: b.level, label: "심볼 장착 " + shortSymbolName(n), detail: "심볼 " + n + " 장착 (Lv." + b.level + ")" }); return; }
      if (a && !b) { symItems.push({ impact: "down", rank: a.level, label: "심볼 해제 " + shortSymbolName(n), detail: "심볼 " + n + " 해제 (Lv." + a.level + ")" }); return; }
      const lvA = Number(a.level) || 0, lvB = Number(b.level) || 0;
      const statDelta = (b.str - a.str) + (b.dex - a.dex) + (b.int - a.int) + (b.luk - a.luk) + (b.hp - a.hp);
      if (lvA === lvB && a.force === b.force && statDelta === 0) return;
      const lbl = (lvA !== lvB)
        ? ("심볼 " + shortSymbolName(n) + " Lv." + lvA + "→" + lvB)
        : ("심볼 " + shortSymbolName(n) + " 변동");
      const det = "심볼 " + n + ": Lv." + lvA + " → Lv." + lvB +
        " · 포스 " + fmtCommaNum(a.force) + " → " + fmtCommaNum(b.force) +
        (statDelta !== 0 ? (" · 주스탯 " + (statDelta > 0 ? "+" : "-") + fmtCommaNum(statDelta)) : "");
      const symImp = (lvB > lvA || statDelta > 0 || b.force > a.force) ? "up"
        : ((lvB < lvA || statDelta < 0 || b.force < a.force) ? "down" : "info");
      symItems.push({ impact: symImp, rank: Math.abs(lvB - lvA) * 100 + Math.abs(statDelta), label: lbl, detail: det });
    });
    if (symItems.length) {
      hasStructural = true;
      symItems.sort(function (a, b) { return b.rank - a.rank; });
      symItems.slice(0, 2).forEach(function (s) {
        push(24, "symbol", s.label, s.detail, s.impact);
      });
      if (symItems.length > 2) {
        push(24.5, "symbol", "심볼 외 " + (symItems.length - 2) + "개 변동",
          symItems.slice(2).map(function (s) { return s.label; }).join(" · "), changeImpact);
      }
    }
  }

  // 13) v2.5 — 기타 능력치 영향 요소 (other-stat)
  const prevOtherMap = flattenOtherStat(prevOther), curOtherMap = flattenOtherStat(curOther);
  if (prevOtherMap && curOtherMap) {
    const otherKeys = [];
    Object.keys(prevOtherMap).forEach(function (k) { if (otherKeys.indexOf(k) < 0) otherKeys.push(k); });
    Object.keys(curOtherMap).forEach(function (k) { if (otherKeys.indexOf(k) < 0) otherKeys.push(k); });
    const otherItems = [];
    otherKeys.forEach(function (k) {
      const a = prevOtherMap[k], b = curOtherMap[k];
      const va = a ? a.value : "", vb = b ? b.value : "";
      if (va === vb) return;
      const na = parseStatNum(va), nb = parseStatNum(vb);
      const nm = b || a;
      if (na !== null && nb !== null && na !== nb) {
        const d = roundTo(nb - na, 2);
        const pct = /%/.test(va) || /%/.test(vb) || isPctStatName(nm.name);
        otherItems.push({ impact: d > 0 ? "up" : "down", rank: Math.abs(d),
          label: "기타 스탯 " + shortStatName(nm.name) + " " + fmtSignedStat(d, pct),
          detail: "기타 능력치(" + (nm.type || "기타") + ") " + nm.name + " " + fmtStatVal(na, pct) + " → " + fmtStatVal(nb, pct) });
      } else {
        otherItems.push({ impact: "info", rank: 0,
          label: "기타 스탯 변동 " + shortStatName(nm.name),
          detail: "기타 능력치(" + (nm.type || "기타") + ") " + nm.name + " " + (va || "없음") + " → " + (vb || "없음") });
      }
    });
    if (otherItems.length) {
      hasStructural = true;
      otherItems.sort(function (a, b) { return b.rank - a.rank; });
      otherItems.slice(0, 2).forEach(function (o) {
        push(26, "other_stat", o.label, o.detail, o.impact);
      });
    }
  }

  // 14) v2.5 — 길드 스킬(보유 레벨) 변동 — 실제 적용 ON/OFF는 API에 없으므로 단정하지 않음
  const prevGuildSkillMap = mapGuildSkills(prevGuildBasic), curGuildSkillMap = mapGuildSkills(curGuildBasic);
  if (prevGuildSkillMap && curGuildSkillMap && prevGuild === curGuild) {
    const gKeys = [];
    Object.keys(prevGuildSkillMap).forEach(function (k) { if (gKeys.indexOf(k) < 0) gKeys.push(k); });
    Object.keys(curGuildSkillMap).forEach(function (k) { if (gKeys.indexOf(k) < 0) gKeys.push(k); });
    const gChanges = [];
    let gSum = 0;
    gKeys.forEach(function (k) {
      const a = prevGuildSkillMap[k], b = curGuildSkillMap[k];
      const la = a ? a.level : 0, lb = b ? b.level : 0;
      if (la === lb) return;
      gSum += (lb - la);
      gChanges.push({ group: (b || a).group, name: (b || a).name, a: la, b: lb });
    });
    if (gChanges.length) {
      hasStructural = true;
      const shown = gChanges.slice(0, 2).map(function (c) { return c.group + " " + c.name + " Lv." + c.a + " → Lv." + c.b; }).join(" · ");
      push(25, "guild_skill", "길드 스킬 Lv 변동",
        "길드 보유 스킬 레벨 변동: " + shown + (gChanges.length > 2 ? " 외 " + (gChanges.length - 2) + "개" : "") +
        " (보유 레벨 기준 — 실제 적용 여부는 API에서 확인 불가)",
        gSum > 0 ? "up" : (gSum < 0 ? "down" : "info"));
    }
  }

  // 15) 스탯 차이 (사실)
  const statDiffs = diffFinalStat(prevStat, curStat);

  // 16) v2.4~v2.5 구조적 변화 없이 전투력만 변함 → 버프·보약 추정
  let estimated = false;
  if (!hasStructural) {
    estimated = true;
    if (unavailable.length === 0) {
      const detail = statDiffs.length
        ? "장비·프리셋·길드·레벨·어빌리티·하이퍼스탯·링크·유니온 등 변동 없이 스탯이 변했어요. 기간제 버프·보약·도핑·길드 노블레스 적용 등의 영향일 수 있어요 (버프·보약·길드 노블레스·도핑 변동 가능, 추정)"
        : "장비·프리셋·길드·레벨·어빌리티·하이퍼스탯·링크·유니온 등 변동 없이 전투력이 변했어요. 기간제 버프·보약·도핑·심볼 등의 영향일 수 있어요 (버프·보약·길드 노블레스·도핑 변동 가능, 추정)";
      push(0, "buff_hint", "버프·보약 변동 추정", detail, changeImpact, { estimated: true });
    } else {
      push(0, "buff_hint", "스탯·버프 변동 추정",
        "일부 스냅샷(" + unavailable.slice(0, 3).join("·") + " 등)을 불러오지 못해 정확한 원인은 확인하지 못했어요. 전투력·스탯 변동만 확인됨 (버프·보약·길드 노블레스·도핑 변동 가능, 추정)", changeImpact, { estimated: true });
    }
  }

  // 스탯 차이 아이템 (최대 4개)
  statDiffs.slice(0, 4).forEach(function (s, idx) {
    push(30 + idx, "stat", s.label, s.detail, s.impact);
  });

  items.sort(function (a, b) { return a._prio - b._prio; });
  const finalItems = items.slice(0, 14).map(function (it) {
    const out = { kind: it.kind, label: it.label, detail: it.detail, impact: it.impact };
    if (it.estimated) out.estimated = true;
    return out;
  });
  const summary = finalItems.slice(0, 3).map(function (it) { return it.label; }).join(" · ");
  return {
    fromDate: prevDate, toDate: toDate,
    prevCombatPower: prevCp, currentCombatPower: curCp,
    delta: delta, direction: direction,
    summary: summary, items: finalItems, estimated: estimated,
    partial: unavailable.length > 0,
    source: "nexon-diff"
  };
}

/**
 * 타임라인 표본 날짜 고르기 (최대 maxSamples 개, 중복 제거 · 오름차순)
 *  - 구간이 maxSamples 일 이하이면 매일 빠짐없이 모두 포함 (v2.3 — 중간 날짜 누락 수정)
 *  - 그보다 길면 startDate · 최근 7일 · endDate · today-30d/today-7d 를 우선 포함하고
 *    남은 자리를 전체 구간에 균등 간격으로 채웁니다.
 */
function pickSampleDates(startDate, endDate, todayKST, maxSamples) {
  if (!isYMD(startDate) || !isYMD(endDate)) return [];
  if (endDate < startDate) return [];
  const maxN = Math.max(1, maxSamples || GROWTH_MAX_SAMPLES);
  const span = diffDaysYMD(endDate, startDate);
  const totalDays = span + 1;

  // 1) 짧은 구간: 표본으로 건너뛰지 않고 매일 포함
  if (totalDays <= maxN) {
    const all = [];
    for (let i = 0; i < totalDays; i++) all.push(addDaysYMD(startDate, i));
    return all;
  }

  const picked = new Set();
  function add(dateStr) {
    if (!isYMD(dateStr)) return;
    if (dateStr < startDate || dateStr > endDate) return;
    if (picked.size >= maxN) return;
    picked.add(dateStr);
  }

  // 2) 우선 포함 날짜: 시작일 · 최근 7일(어제부터) · 종료일 · 30일 전 · 7일 전
  add(startDate);
  for (let i = 0; i < 7; i++) add(addDaysYMD(endDate, -i));
  add(endDate);
  add(addDaysYMD(todayKST, -30));
  add(addDaysYMD(todayKST, -7));

  // 3) 남은 자리를 전체 구간에 균등 간격으로 채움
  const remaining = maxN - picked.size;
  if (remaining > 0) {
    const denom = remaining + 1;
    for (let k = 1; k <= remaining && picked.size < maxN; k++) {
      add(addDaysYMD(startDate, Math.round(span * k / denom)));
    }
  }
  // 4) 중복 때문에 덜 찼으면 더 촘촘한 후보로 보충
  if (picked.size < maxN) {
    const steps = Math.max(8, maxN * 8);
    for (let s = 1; s < steps && picked.size < maxN; s++) {
      add(addDaysYMD(startDate, Math.round(span * s / steps)));
    }
  }
  return Array.from(picked).sort();
}

/** points(오름차순, 마지막이 현재)와 생성 메타로 summary 계산 */
function summarizeGrowth(points, meta) {
  const totalDataPoints = points.length;
  const first = totalDataPoints ? points[0] : null;
  const cur = totalDataPoints ? points[totalDataPoints - 1] : null;

  const startLevel = first ? first.level : null;
  const currentLevel = cur ? cur.level : null;
  const levelGain = (startLevel !== null && currentLevel !== null) ? currentLevel - startLevel : null;
  const historySpanDays = (first && cur) ? Math.max(0, diffDaysYMD(cur.date, first.date)) : 0;
  const avgLevelsPerDay = (historySpanDays > 0 && levelGain !== null) ? roundTo(levelGain / historySpanDays, 3) : null;

  const cpPoints = points.filter(function (p) { return isFiniteNumber(p.combatPower) && p.combatPower > 0; });
  const startCombatPower = cpPoints.length ? cpPoints[0].combatPower : null;
  const currentCombatPower = (cur && isFiniteNumber(cur.combatPower) && cur.combatPower > 0)
    ? cur.combatPower
    : (cpPoints.length ? cpPoints[cpPoints.length - 1].combatPower : null);
  const combatPowerGain = (startCombatPower !== null && currentCombatPower !== null) ? currentCombatPower - startCombatPower : null;
  const combatPowerRatio = (startCombatPower !== null && currentCombatPower !== null && startCombatPower > 0)
    ? roundTo(currentCombatPower / startCombatPower, 2)
    : null;

  function recent(days) {
    if (!cur || points.length < 2) return null;
    const target = addDaysYMD(cur.date, -days);
    const prior = points.filter(function (p) { return !p.isCurrent && p.date < cur.date; });
    let best = null;
    let bestDiff = Infinity;
    prior.forEach(function (p) {
      const d = Math.abs(diffDaysYMD(p.date, target));
      if (d < bestDiff) { bestDiff = d; best = p; }
    });
    if (!best) return null;
    const fromCp = (isFiniteNumber(best.combatPower) && best.combatPower > 0) ? best.combatPower : null;
    return {
      fromDate: best.date,
      daysAgo: diffDaysYMD(cur.date, best.date),
      levelGain: (cur.level !== null && best.level !== null) ? cur.level - best.level : null,
      expDeltaPct: expGainBetween(best.level, best.expPct, cur.level, cur.expPct),
      combatPowerGain: (currentCombatPower !== null && fromCp !== null) ? currentCombatPower - fromCp : null,
      combatPowerRatio: (currentCombatPower !== null && fromCp !== null && fromCp > 0) ? roundTo(currentCombatPower / fromCp, 2) : null
    };
  }

  return {
    createdAt: meta.createdAt,
    daysSinceCreate: meta.daysSinceCreate,
    daysOld: meta.daysOld,
    historyStartDate: meta.historyStartDate,
    isFullHistory: meta.isFullHistory,
    totalDataPoints: totalDataPoints,
    historySpanDays: historySpanDays,
    startDate: first ? first.date : null,
    endDate: cur ? cur.date : null,
    startLevel: startLevel,
    currentLevel: currentLevel,
    levelGain: levelGain,
    startExpPct: first ? first.expPct : null,
    currentExpPct: cur ? cur.expPct : null,
    expDeltaPct: (first && cur) ? expGainBetween(first.level, first.expPct, cur.level, cur.expPct) : null,
    avgLevelsPerDay: avgLevelsPerDay,
    startCombatPower: startCombatPower,
    currentCombatPower: currentCombatPower,
    combatPowerGain: combatPowerGain,
    combatPowerRatio: combatPowerRatio,
    recent7d: recent(7),
    recent30d: recent(30)
  };
}

/**
 * v2.5 — 현재/과거 날짜에 함께 조회하는 전투력 영향 스냅샷 엔드포인트 (basic 제외 12개)
 *   기존 3개(stat · item-equipment · ability) + v2.5 신규 9개
 *   (hyper-stat · link-skill · union-raider · union-artifact · union-champion · set-effect ·
 *    hexamatrix-stat · symbol-equipment · other-stat)
 */
const CP_EXTRA_ENDPOINTS = [
  { key: "stat", path: "/maplestory/v1/character/stat" },
  { key: "equip", path: "/maplestory/v1/character/item-equipment" },
  { key: "ability", path: "/maplestory/v1/character/ability" },
  { key: "hyper", path: "/maplestory/v1/character/hyper-stat" },
  { key: "link", path: "/maplestory/v1/character/link-skill" },
  { key: "union", path: "/maplestory/v1/user/union-raider" },
  { key: "artifact", path: "/maplestory/v1/user/union-artifact" },
  { key: "champion", path: "/maplestory/v1/user/union-champion" },
  { key: "setEffect", path: "/maplestory/v1/character/set-effect" },
  { key: "hexa", path: "/maplestory/v1/character/hexamatrix-stat" },
  { key: "symbol", path: "/maplestory/v1/character/symbol-equipment" },
  { key: "other", path: "/maplestory/v1/character/other-stat" }
];

/** date(없으면 현재) 기준으로 12개 엔드포인트를 EXTRA_BATCH_SIZE 개씩 묶어 조회.
 *  실패한 항목은 null 로 두되(비차단), 일시 오류(429·5xx·네트워크) 항목은 최대
 *  EXTRA_RETRY_BUDGET 개까지 간격을 두고 한 번 더 시도합니다. (v2.8.2) */
async function fetchExtraForDate(ocid, apiKey, date, opts) {
  const params = { ocid: ocid };
  if (date) params.date = date;
  const out = {};
  const failed = [];
  CP_EXTRA_ENDPOINTS.forEach(function (ep) { out[ep.key] = null; });
  for (let i = 0; i < CP_EXTRA_ENDPOINTS.length; i += EXTRA_BATCH_SIZE) {
    if (i > 0) await nexonSleep(60);
    const batch = CP_EXTRA_ENDPOINTS.slice(i, i + EXTRA_BATCH_SIZE);
    const res = await Promise.all(batch.map(function (ep) {
      return nexonGet(ep.path, params, apiKey, opts).then(
        function (v) { return { value: v, err: null }; },
        function (e) { return { value: null, err: e }; }
      );
    }));
    batch.forEach(function (ep, idx) {
      const r = res[idx];
      if (r && r.value) { out[ep.key] = r.value; return; }
      out[ep.key] = null;
      if (r && r.err && isTransientNexonError(r.err)) failed.push(ep);
    });
  }
  const retryCount = Math.min(failed.length, EXTRA_RETRY_BUDGET);
  for (let i = 0; i < retryCount; i++) {
    await nexonSleep(NEXON_RETRY_DELAY_MS);
    const ep = failed[i];
    const v = await nexonGet(ep.path, params, apiKey, opts).catch(function () { return null; });
    if (v) out[ep.key] = v;
  }
  return out;
}

/**
 * v2.9 — HEXA 코어 목록 조회 (현재 날짜 전용 · 과거 스냅샷·성장 표본에는 넣지 않음)
 *   · 엣지 캐시: 현재 30분(HEXA_CORES) · fresh=1 이면 우회
 *   · 일시 오류(429·5xx·네트워크)는 1회 재시도(추가 subrequest 최대 1) · 400/404 데이터 없음은 null
 *   · subrequest 예산: id 1 + 현재 14(basic + 12 + hexamatrix) + 직전 최대 15 + 길드 3 = 33 (+재시도 1 = 34 ≤ 50)
 */
async function fetchHexaMatrix(ocid, apiKey, opts) {
  try {
    const hx = await nexonGet("/maplestory/v1/character/hexamatrix", { ocid: ocid }, apiKey, opts);
    return mapHexaMatrix(hx);
  } catch (e) {
    if (!isTransientNexonError(e)) return null;
    try {
      await nexonSleep(NEXON_RETRY_DELAY_MS);
      const again = await nexonGet("/maplestory/v1/character/hexamatrix", { ocid: ocid }, apiKey, opts);
      return mapHexaMatrix(again);
    } catch (e2) { return null; }
  }
}

/**
 * v2.10 — 스킬 목록 조회(/maplestory/v1/character/skill?character_skill_grade=6|5, 현재 날짜 전용)
 *   · 엣지 캐시: 현재 30분(HEXA_SKILLS) · fresh=1 이면 우회
 *   · 일시 오류(429·5xx·네트워크)는 1회 재시도(추가 subrequest 최대 1) · 400/404 데이터 없음은 null
 *   · 실패해도 응답을 깨지 않음 — 호출부에서 skillIcons 없이(null) 기존 형식 유지
 */
async function fetchHexaSkillList(ocid, grade, apiKey, opts) {
  const params = { ocid: ocid, character_skill_grade: String(grade) };
  try {
    return await nexonGet("/maplestory/v1/character/skill", params, apiKey, opts);
  } catch (e) {
    if (!isTransientNexonError(e)) return null;
    try {
      await nexonSleep(NEXON_RETRY_DELAY_MS);
      return await nexonGet("/maplestory/v1/character/skill", params, apiKey, opts);
    } catch (e2) { return null; }
  }
}

/** v2.12 — 정수/실수 값이면 그대로, 아니면 null (0 이하는 없는 값으로 간주) */
function badgeInt(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(/,/g, ""));
  if (!isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

/** v2.12 — /maplestory/v1/user/union 응답 → 뱃지용 유니온 요약 (실패·미지원 null) */
function extractUnionInfo(u) {
  if (!u || typeof u !== "object") {
    return { unionLevel: null, unionGrade: null, artifactLevel: null, artifactExp: null, artifactPoint: null };
  }
  const grade = (typeof u.union_grade === "string" && u.union_grade.trim()) ? u.union_grade.trim() : null;
  return {
    unionLevel: badgeInt(u.union_level),
    unionGrade: grade,
    artifactLevel: badgeInt(u.union_artifact_level),
    artifactExp: badgeInt(u.union_artifact_exp),
    // Nexon Open API: 2026-12-17 이후 union_artifact_point 는 null 로 내려옴 (그대로 유지)
    artifactPoint: badgeInt(u.union_artifact_point)
  };
}

/** v2.12 — /maplestory/v1/character/dojang 응답 → 무릉도장 최고 기록 (실패·미지원 null) */
function extractDojangInfo(d) {
  if (!d || typeof d !== "object") return { dojangFloor: null, dojangTime: null, dojangRecordDate: null };
  const rec = (typeof d.date_dojang_record === "string" && /^\d{4}-\d{2}-\d{2}/.test(d.date_dojang_record))
    ? d.date_dojang_record.slice(0, 10) : null;
  return {
    dojangFloor: badgeInt(d.dojang_best_floor),
    dojangTime: badgeInt(d.dojang_best_time),
    dojangRecordDate: rec
  };
}

/**
 * v2.12 — 캐릭터 카드 뱃지용 유니온·무릉도장 조회 (현재 날짜 전용)
 *   · union 1 + dojang 1 = 2 subrequest (+ 일시 오류 합쳐 최대 BADGE_RETRY_BUDGET(1)회 재시도)
 *   · 400/404(데이터 없음)·일시 오류 모두 null 로 두어 캐릭터 조회 전체를 깨뜨리지 않음 (비차단)
 *   · 엣지 캐시: 현재 날짜 30분(UNION_INFO · DOJANG_INFO) · fresh=1 이면 우회
 */
async function fetchProfileBadges(ocid, apiKey, opts) {
  const defs = [
    { key: "union", path: "/maplestory/v1/user/union", map: extractUnionInfo, empty: function () { return extractUnionInfo(null); } },
    { key: "dojang", path: "/maplestory/v1/character/dojang", map: extractDojangInfo, empty: function () { return extractDojangInfo(null); } }
  ];
  const out = {};
  defs.forEach(function (d) { out[d.key] = d.empty(); });
  const res = await Promise.all(defs.map(function (d) {
    return nexonGet(d.path, { ocid: ocid }, apiKey, opts).then(
      function (v) { return { value: d.map(v), err: null }; },
      function (e) { return { value: null, err: e }; }
    );
  }));
  const failed = [];
  res.forEach(function (r, idx) {
    const d = defs[idx];
    if (r && r.value) { out[d.key] = r.value; return; }
    if (r && r.err && isTransientNexonError(r.err)) failed.push(d);
  });
  const retryCount = Math.min(failed.length, BADGE_RETRY_BUDGET);
  for (let i = 0; i < retryCount; i++) {
    await nexonSleep(NEXON_RETRY_DELAY_MS);
    const d = failed[i];
    try {
      const v = await nexonGet(d.path, { ocid: ocid }, apiKey, opts);
      if (v) out[d.key] = d.map(v);
    } catch (e) { /* 비차단 — null 유지 */ }
  }
  return { union: out.union, dojang: out.dojang };
}

/**
 * v2.5 — 직전 유효 날짜 스냅샷 조회
 *   1) 어제 KST부터 최대 CP_REASON_LOOKBACK_DAYS(3)일 전까지 basic 1개씩만 순차 탐색해
 *      데이터가 있는 가장 최근 날짜 1개를 확정 (최대 3 subrequest)
 *   2) 확정한 날짜의 나머지 12개 엔드포인트를 병렬 조회 (12 subrequest)
 *   → 최대 15 subrequest (id 1 + 현재 13 + 직전 15 + 길드 3 = 최대 32 ≤ 50)
 */
async function fetchPrevSnapshot(ocid, apiKey, todayKST, createdAt, opts) {
  for (let i = 1; i <= CP_REASON_LOOKBACK_DAYS; i++) {
    const d = addDaysYMD(todayKST, -i);
    if (createdAt && d < createdAt) break; // 캐릭터 생성 전 날짜는 조회하지 않음
    const prevBasic = await nexonGet("/maplestory/v1/character/basic", { ocid: ocid, date: d }, apiKey, opts)
      .catch(function (e) {
        // v2.8.2 — 일시 오류(429·5xx·네트워크)로 비었으면 하루 전으로 건너뛰지 말고 한 번 재시도
        if (isTransientNexonError(e)) return nexonSleep(NEXON_RETRY_DELAY_MS).then(function () {
          return nexonGet("/maplestory/v1/character/basic", { ocid: ocid, date: d }, apiKey, opts)
            .catch(function () { return null; });
        });
        return null;
      });
    if (prevBasic && Number(prevBasic.character_level) > 0) {
      const extra = await fetchExtraForDate(ocid, apiKey, d, opts);
      return {
        date: d, basic: prevBasic,
        stat: extra.stat, equip: extra.equip, ability: extra.ability,
        hyper: extra.hyper, link: extra.link, union: extra.union, artifact: extra.artifact,
        champion: extra.champion, setEffect: extra.setEffect, hexa: extra.hexa, symbol: extra.symbol, other: extra.other
      };
    }
  }
  return null;
}

/** 1) 닉네임 → OCID. 400/404 면 null (호출부에서 character_not_found 응답) */
async function resolveOcid(name, apiKey, opts) {
  let ocidData;
  try {
    ocidData = await nexonGet("/maplestory/v1/id", { character_name: name }, apiKey, opts);
  } catch (e) {
    if (e.nexonStatus === 400 || e.nexonStatus === 404) return null;
    throw e;
  }
  return (ocidData && ocidData.ocid) || null;
}

async function handleCharacter(url, apiKey, cors, opts) {
  const nameCheck = validateNameParam(url.searchParams.get("name"));
  if (!nameCheck.ok) {
    return json({ ok: false, error: "invalid_name", message: nameCheck.message }, 400, cors);
  }
  const name = nameCheck.name;
  try {
    // 1) 닉네임 → OCID
    const ocid = await resolveOcid(name, apiKey, opts);
    if (!ocid) {
      return json({ ok: false, error: "character_not_found", message: "해당 닉네임의 캐릭터를 찾지 못했어요. 닉네임을 정확히 확인해 주세요." }, 404, cors);
    }

    // 2) 기본 정보 · 스탯 · 장착 장비(+프리셋) · 어빌리티(+프리셋) · v2.5 확장 스냅샷 9종
    //    (date 생략 → KST 전일 기준) — basic 1 + 나머지 12 = 13 subrequest
    //    v2.9 — 현재 날짜에서만 HEXA 코어 목록(/character/hexamatrix) 1회 추가 (subrequest 14)
    //    v2.10 — 현재 날짜에서만 스킬 목록(/character/skill grade 6·5) 2회 추가 (subrequest 16)
    //    v2.12 — 현재 날짜에서만 유니온(/user/union) · 무릉도장(/character/dojang) 2회 추가 (subrequest 18 + 공유 재시도 1)
    const results = await Promise.all([
      nexonGet("/maplestory/v1/character/basic", { ocid: ocid }, apiKey, opts),
      fetchExtraForDate(ocid, apiKey, null, opts),
      fetchHexaMatrix(ocid, apiKey, opts),
      fetchHexaSkillList(ocid, 6, apiKey, opts),
      fetchHexaSkillList(ocid, 5, apiKey, opts),
      fetchProfileBadges(ocid, apiKey, opts)
    ]);
    const basic = results[0] || {};
    const curExtra = results[1] || {};
    // v2.10 — 코어에 실제 스킬 아이콘(icon) + skillIcons 맵 부착 (스킬 조회 실패 시 기존 hexaMatrix 그대로)
    const hexaMatrix = attachHexaSkillIcons(results[2] || null, results[3], results[4]);
    // v2.12 — 유니온 · 아티팩트 · 무릉도장 뱃지 요약 (조회 실패·미지원이면 null — 비차단)
    const badgeExtra = results[5] || { union: extractUnionInfo(null), dojang: extractDojangInfo(null) };
    const stat = curExtra.stat;
    const statContext = buildStatContext(stat, basic); // v2.11 — 추가 API 호출 0회
    const equip = curExtra.equip;
    const ability = curExtra.ability;

    const now = kstNow();
    const expRate = parseFloat(String(basic.character_exp_rate || "0").replace(/,/g, ""));
    const finalStat = (stat && Array.isArray(stat.final_stat)) ? stat.final_stat : [];
    const stats = [];
    STAT_PICKS.forEach(function (pick) {
      const hit = findFinalStatEntry(finalStat, pick);
      if (!hit || hit.stat_value === undefined || hit.stat_value === null || hit.stat_value === "") return;
      stats.push({
        key: pick.key,
        label: pick.label,
        value: formatStatValue(hit.stat_value, pick.suffix),
        delta: "",
        sub: "NEXON Open API"
      });
    });

    const equips = (equip && Array.isArray(equip.item_equipment)) ? equip.item_equipment.map(mapEquip).slice(0, 30) : [];
    // v2.2 — 아케인포스·어센틱포스 값을 최상위 필드로도 명시 (stats의 arcane/authentic와 동일 값)
    const forceNum = function (key) {
      const hit = stats.find(function (s) { return s && s.key === key; });
      if (!hit) return null;
      const n = parseFloat(String(hit.value).replace(/,/g, ""));
      return isFinite(n) && n >= 0 ? Math.round(n) : null;
    };
    const arcaneForce = forceNum("arcane");
    const authenticForce = forceNum("authentic");

    // 3) 생성일 · 전체 이력 범위 · 해방 여부 · 캐릭터 이미지 (v2 추가 필드, 기존 필드는 그대로 유지)
    const creation = buildCreationMeta(basic, now.date);
    const liberationClear = extractLiberationClear(basic);
    const characterImage = (typeof basic.character_image === "string" && basic.character_image)
      ? basic.character_image
      : null;
    // v2.12 — 캐릭터 카드 뱃지 요약 (생성일 · 해방 · 유니온 · 아티팩트 · 무릉도장)
    const badges = {
      createdDate: creation.createdAt,
      daysSinceCreate: creation.daysSinceCreate,
      liberationClear: liberationClear,
      unionLevel: badgeExtra.union.unionLevel,
      unionGrade: badgeExtra.union.unionGrade,
      artifactLevel: badgeExtra.union.artifactLevel,
      artifactExp: badgeExtra.union.artifactExp,
      artifactPoint: badgeExtra.union.artifactPoint,
      dojangFloor: badgeExtra.dojang.dojangFloor,
      dojangTime: badgeExtra.dojang.dojangTime,
      dojangRecordDate: badgeExtra.dojang.dojangRecordDate
    };

    // 4) v2.5 — 전투력 변동 원인: 직전 유효 날짜(어제부터 최대 3일 전) 스냅샷과 전면 비교
    //    subrequest: id 1 + 현재 13 + 직전 탐색 최대 3 + 직전 12 + 길드 3 = 최대 32 (무료 한도 50 이내)
    let cpChangeReason = null;
    let cpReasonComplete = false;
    try {
      const prevSnap = await fetchPrevSnapshot(ocid, apiKey, now.date, creation.createdAt, opts);
      if (prevSnap) {
        const prevEquips = (prevSnap.equip && Array.isArray(prevSnap.equip.item_equipment))
          ? prevSnap.equip.item_equipment.map(mapEquip).slice(0, 30)
          : [];
        // v2.5 길드 스킬(보유 레벨) — 같은 길드일 때만, 양쪽 날짜 길드 정보를 모두 불러왔을 때만 비교
        const prevGuildName = String(prevSnap.basic.character_guild_name || "").trim();
        const curGuildName = String(basic.character_guild_name || "").trim();
        let prevGuildBasic = null, curGuildBasic = null;
        if (curGuildName && prevGuildName === curGuildName) {
          const guildWorld = String(basic.world_name || "").trim();
          try {
            const gid = guildWorld
              ? await nexonGet("/maplestory/v1/guild/id", { guild_name: curGuildName, world_name: guildWorld }, apiKey, opts)
              : null;
            const ogid = gid && gid.oguild_id;
            if (ogid) {
              const gpair = await Promise.all([
                nexonGet("/maplestory/v1/guild/basic", { oguild_id: ogid }, apiKey, opts).catch(function () { return null; }),
                nexonGet("/maplestory/v1/guild/basic", { oguild_id: ogid, date: prevSnap.date }, apiKey, opts).catch(function () { return null; })
              ]);
              curGuildBasic = gpair[0];
              prevGuildBasic = gpair[1];
            }
          } catch (e) { prevGuildBasic = null; curGuildBasic = null; }
        }
        cpChangeReason = buildCpChangeReason({
          curBasic: basic, curStat: stat, curEquip: equip, curAbility: ability, curEquips: equips,
          prevBasic: prevSnap.basic, prevStat: prevSnap.stat, prevEquip: prevSnap.equip, prevAbility: prevSnap.ability, prevEquips: prevEquips,
          curHyper: curExtra.hyper, prevHyper: prevSnap.hyper,
          curLink: curExtra.link, prevLink: prevSnap.link,
          curUnion: curExtra.union, prevUnion: prevSnap.union,
          curArtifact: curExtra.artifact, prevArtifact: prevSnap.artifact,
          curChampion: curExtra.champion, prevChampion: prevSnap.champion,
          curSetEffect: curExtra.setEffect, prevSetEffect: prevSnap.setEffect,
          curHexa: curExtra.hexa, prevHexa: prevSnap.hexa,
          curSymbol: curExtra.symbol, prevSymbol: prevSnap.symbol,
          curOther: curExtra.other, prevOther: prevSnap.other,
          curGuildBasic: curGuildBasic, prevGuildBasic: prevGuildBasic,
          prevDate: prevSnap.date, toDate: now.date
        });
        // v2.8.2 — 일부 스냅샷이 비어 diff를 못 했으면 partial: true → 응답 엣지 캐시에 저장하지 않음
        cpReasonComplete = !!(cpChangeReason && cpChangeReason.partial !== true);
      }
    } catch (e) { cpChangeReason = null; }

    return json({
      ok: true,
      app: "maesaengi",
      workerVersion: WORKER_VERSION,
      schemaVersion: 1,
      source: "nexon-open-api",
      fetchedAt: new Date().toISOString(),
      dataDate: basic.date || null,
      meta: {
        createdAt: creation.createdAt,
        daysSinceCreate: creation.daysSinceCreate,
        daysOld: creation.daysOld,
        historyStartDate: creation.historyStartDate,
        isFullHistory: creation.isFullHistory,
        liberationClear: liberationClear,
        characterImage: characterImage
      },
      character: {
        name: basic.character_name || name,
        server: basic.world_name || "서버 미설정",
        job: basic.character_class || "직업 미설정",
        guild: basic.character_guild_name || "-",
        level: Number(basic.character_level) || 0,
        updatedDate: now.date,
        updatedTime: now.time,
        expPct: isFinite(expRate) ? Math.max(0, Math.min(100, expRate)) : 0,
        expDeltaPctp: 0,
        expTodayGain: "-",
        levelUpEta: "레벨업 예상 정보 없음",
        footNote: "NEXON Open API에서 불러온 기록 · 이 기기에만 저장됩니다",
        bossRankLabel: "보스 전투력 상위",
        bossRankVal: "-",
        createdAt: creation.createdAt,
        daysSinceCreate: creation.daysSinceCreate,
        daysOld: creation.daysOld,
        historyStartDate: creation.historyStartDate,
        isFullHistory: creation.isFullHistory,
        liberationClear: liberationClear,
        characterImage: characterImage
      },
      stats: stats,
      arcaneForce: arcaneForce,
      authenticForce: authenticForce,
      statContext: statContext,
      badges: badges,
      equips: equips,
      equipPresets: buildEquipPresets(equip, equips),
      abilityPresets: buildAbilityPresets(ability),
      hyperStatPresets: buildHyperStatPresets(curExtra.hyper, stat, basic),
      hexaMatrix: hexaMatrix,
      cpChangeReason: cpChangeReason,
      cpReasonComplete: cpReasonComplete
    }, 200, cors);
  } catch (e) {
    return json({
      ok: false,
      error: "nexon_api_error",
      nexonError: (e && e.nexonName) || null,
      message: "NEXON Open API 조회 중 오류가 발생했어요. 잠시 후 다시 시도해 주세요." 
    }, 502, cors);
  }
}

async function handleGrowthHistory(url, apiKey, cors, opts) {
  const nameCheck = validateNameParam(url.searchParams.get("name"));
  if (!nameCheck.ok) {
    return json({ ok: false, error: "invalid_name", message: nameCheck.message }, 400, cors);
  }
  const name = nameCheck.name;
  let rawFrom = url.searchParams.get("from");
  let rawTo = url.searchParams.get("to");
  if (rawFrom === "") rawFrom = null;
  if (rawTo === "") rawTo = null;
  if ((rawFrom !== null && !isYMD(rawFrom)) || (rawTo !== null && !isYMD(rawTo))) {
    return json({ ok: false, error: "invalid_range", message: "from / to 날짜는 YYYY-MM-DD 형식으로 입력해 주세요." }, 400, cors);
  }
  if (rawFrom !== null && rawTo !== null && rawTo < rawFrom) {
    return json({ ok: false, error: "invalid_range", message: "종료일(to)은 시작일(from)보다 빠를 수 없어요." }, 400, cors);
  }
  // v2.13 — 조회 기간 상한 (두 날짜 모두 지정 시 최대 1830일 = 약 5년)
  if (rawFrom !== null && rawTo !== null && diffDaysYMD(rawTo, rawFrom) > MAX_GROWTH_RANGE_DAYS) {
    return json({ ok: false, error: "invalid_range", message: "조회 기간은 최대 5년(1830일)까지 가능해요." }, 400, cors);
  }
  const rangeMode = (rawFrom !== null || rawTo !== null);
  try {
    // 1) 닉네임 → OCID
    const ocid = await resolveOcid(name, apiKey, opts);
    if (!ocid) {
      return json({ ok: false, error: "character_not_found", message: "해당 닉네임의 캐릭터를 찾지 못했어요. 닉네임을 정확히 확인해 주세요." }, 404, cors);
    }

    // 2) 현재(최신) basic + stat — 날짜 없이 호출
    const currentPair = await Promise.all([
      nexonGet("/maplestory/v1/character/basic", { ocid: ocid }, apiKey, opts),
      nexonGet("/maplestory/v1/character/stat", { ocid: ocid }, apiKey, opts).catch(function () { return null; })
    ]);
    const basic = currentPair[0] || {};
    const stat = currentPair[1];

    const now = kstNow();
    const todayKST = now.date;
    const yesterdayKST = addDaysYMD(todayKST, -1);
    const creation = buildCreationMeta(basic, todayKST);
    const createdAt = creation.createdAt;
    const floor = creation.historyStartDate;      // max(createdAt, 2023-12-21)
    const defaultEnd = yesterdayKST;              // Nexon API 조회 상한 (KST 전일)

    const currentLevel = Number(basic.character_level) || 0;
    const currentExpPct = extractExpPct(basic);
    const currentCombatPower = extractCombatPower(stat);

    // 3) 표본 날짜 선정
    //    - 기본: [floor, 어제] 전체 구간에서 최대 GROWTH_MAX_SAMPLES(16)개
    //    - 기간 지정: [from, to] 안에서 최대 16개 (to가 오늘이면 현재 스냅샷 포함)
    //    - 구간이 16일 이하이면 매일 빠짐없이 모두 조회
    let sampleStart = floor;
    let sampleEnd = defaultEnd;
    let maxPastSamples = GROWTH_MAX_SAMPLES;
    let rangeToIsToday = !rangeMode; // 기본 모드도 오늘 현재 스냅샷을 이어 붙임
    let rangeFrom = null;
    let rangeTo = null;
    let rangeClamped = false;
    if (rangeMode) {
      const reqFrom = rawFrom !== null ? rawFrom : floor;
      const reqTo = rawTo !== null ? rawTo : todayKST;
      // 하한/상한 클램프: [max(createdAt, 2023-12-21), today]
      let from = reqFrom < floor ? floor : reqFrom;
      if (from > todayKST) from = todayKST;
      let to = reqTo < floor ? floor : reqTo;
      if (to > todayKST) to = todayKST;
      if (to < from) { from = floor; to = floor; }
      rangeFrom = from;
      rangeTo = to;
      rangeClamped = (from !== reqFrom || to !== reqTo);
      rangeToIsToday = (to === todayKST);
      sampleStart = from;
      // 과거 표본의 상한은 어제(API 상한). to가 오늘이면 현재 스냅샷을 마지막 점으로 붙임.
      sampleEnd = rangeToIsToday ? yesterdayKST : to;
      if (rangeToIsToday && currentLevel > 0) maxPastSamples = Math.max(1, GROWTH_MAX_SAMPLES - 1);
    }
    const wantCurrent = (rangeToIsToday || !rangeMode) && currentLevel > 0;
    const sampleDates = (sampleEnd >= sampleStart && !(rangeMode && sampleEnd < floor))
      ? pickSampleDates(sampleStart, sampleEnd < sampleStart ? sampleStart : sampleEnd, todayKST, maxPastSamples)
      : [];
    const points = [];
    const sampleResults = [];
    for (let i = 0; i < sampleDates.length; i += GROWTH_BATCH_SIZE) {
      if (i > 0) await nexonSleep(GROWTH_BATCH_DELAY_MS);
      const batch = sampleDates.slice(i, i + GROWTH_BATCH_SIZE);
      const results = await Promise.all(batch.map(function (d) {
        return Promise.all([
          nexonGet("/maplestory/v1/character/basic", { ocid: ocid, date: d }, apiKey, opts).then(
            function (v) { return { value: v, err: null }; },
            function (e) { return { value: null, err: e }; }
          ),
          nexonGet("/maplestory/v1/character/stat", { ocid: ocid, date: d }, apiKey, opts).then(
            function (v) { return { value: v, err: null }; },
            function (e) { return { value: null, err: e }; }
          )
        ]).then(function (pair) {
          return { date: d, basic: pair[0].value, basicErr: pair[0].err, stat: pair[1].value, statErr: pair[1].err };
        });
      }));
      results.forEach(function (r) { sampleResults.push(r); });
    }
    // v2.8.2 — 일시 오류(429·5xx·네트워크)로 비어 버린 표본은 간격을 두고 최대 GROWTH_RETRY_BUDGET 날짜까지 재시도
    const retryDates = [];
    sampleResults.forEach(function (r) {
      if (!r) return;
      const lv0 = r.basic ? (Number(r.basic.character_level) || 0) : 0;
      if (!lv0 && isTransientNexonError(r.basicErr)) retryDates.push(r.date);
      else if (lv0 > 0 && !r.stat && isTransientNexonError(r.statErr)) retryDates.push(r.date);
    });
    const retryCount = Math.min(retryDates.length, GROWTH_RETRY_BUDGET);
    for (let i = 0; i < retryCount; i++) {
      await nexonSleep(NEXON_RETRY_DELAY_MS);
      const d = retryDates[i];
      const r2 = await Promise.all([
        nexonGet("/maplestory/v1/character/basic", { ocid: ocid, date: d }, apiKey, opts).then(
          function (v) { return { value: v, err: null }; },
          function (e) { return { value: null, err: e }; }
        ),
        nexonGet("/maplestory/v1/character/stat", { ocid: ocid, date: d }, apiKey, opts).then(
          function (v) { return { value: v, err: null }; },
          function (e) { return { value: null, err: e }; }
        )
      ]).then(function (pair) {
        return { date: d, basic: pair[0].value, basicErr: pair[0].err, stat: pair[1].value, statErr: pair[1].err };
      });
      for (let k = 0; k < sampleResults.length; k++) {
        if (sampleResults[k] && sampleResults[k].date === d) { sampleResults[k] = r2; break; }
      }
    }
    let incompleteSamples = 0;
    sampleResults.forEach(function (r) {
      if (!r) return;
      const lv = r.basic ? (Number(r.basic.character_level) || 0) : 0;
      if (!lv) {
        // 400/404/빈 응답 날짜는 조용히 건너뜀 — 일시 오류로 여전히 비었으면 partial
        if (isTransientNexonError(r.basicErr)) incompleteSamples++;
        return;
      }
      if (!r.stat && isTransientNexonError(r.statErr)) incompleteSamples++;
      points.push({
        date: r.date,
        level: lv,
        expPct: extractExpPct(r.basic),
        combatPower: extractCombatPower(r.stat),
        isCurrent: false
      });
    });

    // 날짜 오름차순 정렬 · 중복 날짜 제거
    points.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    const seenDates = {};
    const uniquePoints = points.filter(function (p) {
      if (seenDates[p.date]) return false;
      seenDates[p.date] = true;
      return true;
    });

    // 4) 오늘 현재 스냅샷 추가 (기간 모드에서는 to가 오늘일 때만)
    if (wantCurrent) {
      const dup = uniquePoints.some(function (p) { return p.date === todayKST; });
      if (dup) uniquePoints[uniquePoints.length - 1] = {
        date: todayKST, level: currentLevel, expPct: currentExpPct, combatPower: currentCombatPower, isCurrent: true
      };
      else uniquePoints.push({
        date: todayKST,
        level: currentLevel,
        expPct: currentExpPct,
        combatPower: currentCombatPower,
        isCurrent: true
      });
    }

    const summary = summarizeGrowth(uniquePoints, creation);

    // 5) 기간 모드: 요청 기간의 정확한 시작/종료 델타
    let range = null;
    if (rangeMode) {
      const first = uniquePoints.length ? uniquePoints[0] : null;
      const last = uniquePoints.length ? uniquePoints[uniquePoints.length - 1] : null;
      const startCp = (first && isFiniteNumber(first.combatPower) && first.combatPower > 0) ? first.combatPower : null;
      const endCp = (last && isFiniteNumber(last.combatPower) && last.combatPower > 0) ? last.combatPower : null;
      const actualSpan = (first && last) ? Math.max(0, diffDaysYMD(last.date, first.date)) : 0;
      const lvGain = (first && last) ? last.level - first.level : null;
      range = {
        requestedFrom: rawFrom !== null ? rawFrom : floor,
        requestedTo: rawTo !== null ? rawTo : todayKST,
        from: rangeFrom,
        to: rangeTo,
        days: Math.max(0, diffDaysYMD(rangeTo, rangeFrom)),
        clamped: rangeClamped,
        includesToday: rangeToIsToday,
        startDate: first ? first.date : null,
        endDate: last ? last.date : null,
        spanDays: actualSpan,
        startLevel: first ? first.level : null,
        endLevel: last ? last.level : null,
        levelGain: lvGain,
        startExpPct: first ? first.expPct : null,
        endExpPct: last ? last.expPct : null,
        expDeltaPct: (first && last) ? expGainBetween(first.level, first.expPct, last.level, last.expPct) : null,
        startCombatPower: startCp,
        endCombatPower: endCp,
        combatPowerGain: (startCp !== null && endCp !== null) ? endCp - startCp : null,
        combatPowerRatio: (startCp !== null && endCp !== null && startCp > 0) ? roundTo(endCp / startCp, 2) : null,
        avgLevelsPerDay: (actualSpan > 0 && lvGain !== null) ? roundTo(lvGain / actualSpan, 3) : null,
        dataPoints: uniquePoints.length
      };
    }

    const body = {
      ok: true,
      app: "maesaengi",
      workerVersion: WORKER_VERSION,
      schemaVersion: 2,
      name: basic.character_name || name,
      createdAt: createdAt,
      daysSinceCreate: creation.daysSinceCreate,
      daysOld: creation.daysOld,
      historyStartDate: creation.historyStartDate,
      isFullHistory: creation.isFullHistory,
      points: uniquePoints,
      summary: summary,
      dataDate: basic.date || null,
      fetchedAt: new Date().toISOString()
    };
    if (incompleteSamples > 0) body.partial = true; // v2.8.2 — 일시 오류로 빠진 표본이 있으면 엣지 캐시에 저장하지 않음
    if (range) body.range = range;
    return json(body, 200, cors);
  } catch (e) {
    return json({
      ok: false,
      error: "nexon_api_error",
      nexonError: (e && e.nexonName) || null,
      message: "NEXON Open API 조회 중 오류가 발생했어요. 잠시 후 다시 시도해 주세요." 
    }, 502, cors);
  }
}

/* ================================================================== *
 * v2.14 — 썬데이 메플 한 줄 배너 데이터 (/api/sunday-maple)
 *   · Nexon Open API /maplestory/v1/notice-event (이벤트 공지 목록 1회)
 *   · 공식 이벤트 목록 페이지 https://maplestory.nexon.com/News/Event (공지 목록 1회)
 *     → 두 곳에서 제목에 '썬데이/선데이'가 들어간 공지만 추려요.
 *   · 오늘이 썬데이 메플 날이 아니어도 가장 가까운 예정/지난 공지를 하나 돌려줍니다.
 *   · 링크는 공식 maplestory.nexon.com 주소만 허용하고, 제목·날짜는 텍스트만 뽑아 씁니다.
 * ================================================================== */
const NEXON_EVENT_LIST_URL = "https://maplestory.nexon.com/News/Event";
const SUNDAY_TITLE_RE = /썬데이|선데이/;

function decodeHtmlText(s) {
  return String(s === null || s === undefined ? "" : s)
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"").replace(/&#0*39;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ").trim();
}

function ymdFromPeriod(text) {
  const out = [];
  const re = /(\d{4})\.(\d{1,2})\.(\d{1,2})/g;
  let m;
  while ((m = re.exec(String(text || ""))) !== null) {
    const ymd = m[1] + "-" + String(m[2]).padStart(2, "0") + "-" + String(m[3]).padStart(2, "0");
    if (isYMD(ymd)) out.push(ymd);
  }
  return out;
}

function safeNexonNoticeUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.charAt(0) === "/") return "https://maplestory.nexon.com" + s;
  if (/^https:\/\/(?:m\.)?maplestory\.nexon\.com\//i.test(s)) return s;
  return "";
}

function normalizeSundayItem(raw, today) {
  if (!raw || !SUNDAY_TITLE_RE.test(String(raw.title || ""))) return null;
  const url = safeNexonNoticeUrl(raw.url);
  if (!url) return null;
  const start = isYMD(raw.start) ? raw.start : "";
  const end = isYMD(raw.end) ? raw.end : (start || "");
  const date = isYMD(raw.date) ? raw.date : "";
  let status = "past";
  if (start && end) {
    if (start <= today && today <= end) status = "today";
    else if (start > today) status = "upcoming";
  } else if (date === today) status = "today";
  return { title: decodeHtmlText(raw.title), url: url, date: date || null, start: start || date || null, end: end || null, status: status };
}

function parseEventListSunday(html) {
  const out = [];
  const text = String(html || "");
  const re = /<dt>\s*<a href="\/News\/Event\/(\d+)">([\s\S]*?)<\/a>\s*<\/dt>\s*<dd>\s*<a[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const title = decodeHtmlText(m[2]);
    if (!SUNDAY_TITLE_RE.test(title)) continue;
    const period = ymdFromPeriod(decodeHtmlText(m[3]));
    out.push({ title: title, url: "/News/Event/" + m[1], start: period[0] || "", end: period[1] || period[0] || "", date: "" });
  }
  return out;
}

function pickSundayItem(items) {
  const seen = {};
  const unique = [];
  (Array.isArray(items) ? items : []).forEach(function (it) {
    if (!it || !it.url || seen[it.url]) return;
    seen[it.url] = true;
    unique.push(it);
  });
  const rank = { today: 0, upcoming: 1, past: 2 };
  unique.sort(function (a, b) {
    if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
    const sa = a.start || a.date || "", sb = b.start || b.date || "";
    if (a.status === "upcoming") return sa < sb ? -1 : sa > sb ? 1 : 0; // 가장 가까운 예정 먼저
    return sa > sb ? -1 : sa < sb ? 1 : 0; // 오늘·최근 지난 순
  });
  return { item: unique.length ? unique[0] : null, items: unique };
}

async function handleSundayMaple(url, apiKey, cors, opts) {
  const today = kstNow().date;
  const collected = [];
  const sources = [];
  if (apiKey) {
    try {
      const raw = await nexonFetchRaw("/maplestory/v1/notice-event", {}, apiKey);
      if (raw && raw.res && raw.res.ok && raw.data && Array.isArray(raw.data.event_notice)) {
        raw.data.event_notice.forEach(function (it) {
          collected.push({
            title: it && it.title,
            url: it && it.url,
            start: String((it && it.date_event_start) || "").slice(0, 10),
            end: String((it && it.date_event_end) || "").slice(0, 10),
            date: String((it && it.date) || "").slice(0, 10)
          });
        });
        sources.push("nexon-openapi");
      }
    } catch (e) { /* API 실패 → 이벤트 목록 페이지로 대체 */ }
  }
  try {
    const res = await fetch(NEXON_EVENT_LIST_URL, {
      headers: {
        "Accept": "text/html,application/xhtml+xml",
        "User-Agent": "Mozilla/5.0 (compatible; MesaengiBot/2.14; +https://woooland.github.io/maesaengi-app/)"
      }
    });
    if (res && res.ok) {
      const html = await res.text();
      parseEventListSunday(html).forEach(function (it) { collected.push(it); });
      sources.push("event-page");
    }
  } catch (e) { /* 이벤트 페이지 실패 → API 결과만 사용 */ }
  const normalized = collected.map(function (it) { return normalizeSundayItem(it, today); }).filter(function (x) { return !!x; });
  const picked = pickSundayItem(normalized);
  return json({
    ok: true,
    app: "maesaengi",
    today: today,
    source: sources.length ? sources.join("+") : "none",
    item: picked.item,
    items: picked.items,
    workerVersion: WORKER_VERSION
  }, 200, cors);
}

/* ================================================================== *
 * v2.8 — API 응답 엣지 캐시 래퍼
 *   · /api/character 응답 90초 · /api/growth-history 응답 300초
 *   · 정규화된 요청 파라미터(닉네임 · from · to)만 캐시 키에 사용(fresh/nocache 미포함)
 *   · CORS 헤더는 캐시 본문에 넣지 않고 매 요청의 cors 헤더로 새로 붙임
 *   · 성공(200 ok) 응답만 캐시 · 실패 응답은 캐시하지 않음
 *   · fresh=1 / nocache=1 이면 응답 캐시를 건너뛰고 새로 조회해 캐시를 갱신
 * ================================================================== */
function responseWithCacheHeader(text, status, cors, cacheState) {
  return new Response(text, {
    status: status || 200,
    headers: Object.assign({ "Content-Type": "application/json; charset=utf-8" }, cors || {}, {
      "X-Cache": cacheState || "MISS"
    })
  });
}

function isFreshRequest(url) {
  const f = String(url.searchParams.get("fresh") || "").trim().toLowerCase();
  const n = String(url.searchParams.get("nocache") || "").trim().toLowerCase();
  return f === "1" || f === "true" || f === "yes" || n === "1" || n === "true" || n === "yes";
}

/* v2.13 — 닉네임 검증: 앞뒤 공백 제거 후 1~12자 한글/영문/숫자만 허용 */
function validateNameParam(rawName) {
  const name = String(rawName === undefined || rawName === null ? "" : rawName).trim();
  if (!name || name.length > MAX_NAME_LEN) {
    return { ok: false, name: name, message: "캐릭터 닉네임(name)을 1~12자로 입력해 주세요." };
  }
  if (!NAME_PATTERN.test(name)) {
    return { ok: false, name: name, message: "캐릭터 닉네임(name)은 한글·영문·숫자 1~12자만 입력할 수 있어요." };
  }
  return { ok: true, name: name, message: "" };
}

/* v2.13 — 엣지(Cache API) 기반 가벼운 IP Rate Limit: IP + 1분 버킷 카운터
 *   · 일반 사용(페이지 로드당 수 회)에는 걸리지 않는 여유치(기본 분당 120회)
 *   · 캐시를 못 쓰는 환경(단위 테스트 등)에서는 통과(no-op) */
async function checkRateLimit(request, env, url) {
  if (url.pathname !== "/api/character" && url.pathname !== "/api/growth-history" && url.pathname !== "/api/sunday-maple") return { limited: false };
  if (envTruthy(env && env.RATE_LIMIT_DISABLED)) return { limited: false };
  const cache = getEdgeCache();
  if (!cache) return { limited: false };
  let limit = parseInt(env && env.RATE_LIMIT_PER_MIN, 10);
  if (!isFinite(limit) || limit < 1) limit = DEFAULT_RATE_LIMIT_PER_MIN;
  const ip = String(request.headers.get("CF-Connecting-IP") || "unknown").trim().slice(0, 64) || "unknown";
  const now = Date.now();
  const bucket = Math.floor(now / 60000);
  const key = EDGE_CACHE_PREFIX + "/rl/" + encodeURIComponent(ip) + "/" + bucket;
  let count = parseInt((await edgeGetText(key)) || "0", 10);
  if (!isFinite(count) || count < 0) count = 0;
  if (count >= limit) {
    const retryAfter = Math.max(1, 60 - Math.floor((now % 60000) / 1000));
    return { limited: true, limit: limit, retryAfter: retryAfter };
  }
  await edgePutText(key, String(count + 1), 65, "ratelimit");
  return { limited: false, limit: limit, remaining: Math.max(0, limit - count - 1) };
}

/* v2.13 — fresh=1 쿨다운 키/확인/기록 (같은 캐릭터·경로·기간에 20초) */
function freshCooldownKey(url) {
  const kind = url.pathname === "/api/growth-history" ? "growth" : "character";
  const name = String(url.searchParams.get("name") || "").trim();
  const from = url.searchParams.get("from") || "";
  const to = url.searchParams.get("to") || "";
  return EDGE_CACHE_PREFIX + "/freshcd/" + kind + "/" + encodeURIComponent(name) + (from || to ? "?from=" + encodeURIComponent(from) + "&to=" + encodeURIComponent(to) : "");
}

async function freshCooldownActive(url) {
  const cache = getEdgeCache();
  if (!cache) return false;
  return !!(await edgeGetText(freshCooldownKey(url)));
}

async function markFreshCooldown(url) {
  const cache = getEdgeCache();
  if (!cache) return false;
  return edgePutText(freshCooldownKey(url), "1", FRESH_COOLDOWN_SEC, "freshcd");
}

async function serveCharacterCached(url, apiKey, cors, opts) {
  const name = String(url.searchParams.get("name") || "").trim();
  if (!validateNameParam(name).ok) return handleCharacter(url, apiKey, cors, opts);
  const cacheKey = edgeCacheKey("response", "/api/character", { name: name });
  const cacheOn = !!getEdgeCache();
  if (cacheOn && !opts.fresh) {
    const hitText = await edgeGetText(cacheKey);
    if (hitText) {
      try {
        const hitBody = JSON.parse(hitText);
        if (hitBody && hitBody.ok) {
          hitBody.meta = hitBody.meta || {};
          hitBody.meta.cache = "hit";
          hitBody.workerVersion = WORKER_VERSION;
          return responseWithCacheHeader(JSON.stringify(hitBody), 200, cors, "HIT");
        }
      } catch (e) { /* 깨진 캐시는 무시하고 새로 조회 */ }
    }
  }
  const res = await handleCharacter(url, apiKey, cors, opts);
  const text = await res.text();
  if (res.status !== 200) return responseWithCacheHeader(text, res.status, cors, "MISS");
  let body = null;
  try { body = JSON.parse(text); } catch (e) { body = null; }
  if (!body || !body.ok) return responseWithCacheHeader(text, res.status || 200, cors, "MISS");
  body.meta = body.meta || {};
  body.meta.cache = "miss";
  const outText = JSON.stringify(body);
  // v2.8.2 — cpChangeReason 가 비었거나 일부 스냅샷 누락(partial)인 200 응답은 90초 엣지 캐시에 저장하지 않음
  if (cacheOn && body.cpReasonComplete === true) await edgePutText(cacheKey, outText, EDGE_TTL.CHARACTER_RESPONSE, "character");
  return responseWithCacheHeader(outText, 200, cors, "MISS");
}

async function serveGrowthHistoryCached(url, apiKey, cors, opts) {
  const name = String(url.searchParams.get("name") || "").trim();
  if (!validateNameParam(name).ok) return handleGrowthHistory(url, apiKey, cors, opts);
  const keyParams = { name: name };
  const rawFrom = url.searchParams.get("from");
  const rawTo = url.searchParams.get("to");
  if (rawFrom) keyParams.from = rawFrom;
  if (rawTo) keyParams.to = rawTo;
  const cacheKey = edgeCacheKey("response", "/api/growth-history", keyParams);
  const cacheOn = !!getEdgeCache();
  if (cacheOn && !opts.fresh) {
    const hitText = await edgeGetText(cacheKey);
    if (hitText) {
      try {
        const hitBody = JSON.parse(hitText);
        if (hitBody && hitBody.ok) {
          hitBody.edgeCache = "hit";
          hitBody.workerVersion = WORKER_VERSION;
          return responseWithCacheHeader(JSON.stringify(hitBody), 200, cors, "HIT");
        }
      } catch (e) { /* 깨진 캐시는 무시하고 새로 조회 */ }
    }
  }
  const res = await handleGrowthHistory(url, apiKey, cors, opts);
  const text = await res.text();
  if (res.status !== 200) return responseWithCacheHeader(text, res.status, cors, "MISS");
  let body = null;
  try { body = JSON.parse(text); } catch (e) { body = null; }
  if (!body || !body.ok) return responseWithCacheHeader(text, res.status || 200, cors, "MISS");
  body.edgeCache = "miss";
  body.workerVersion = WORKER_VERSION;
  const outText = JSON.stringify(body);
  // v2.8.2 — 일시 오류로 표본이 빠진 응답(partial)이나 빈 타임라인은 300초 엣지 캐시에 저장하지 않음
  if (cacheOn && body.partial !== true && Array.isArray(body.points) && body.points.length > 0) {
    await edgePutText(cacheKey, outText, EDGE_TTL.GROWTH_RESPONSE, "growth");
  }
  return responseWithCacheHeader(outText, 200, cors, "MISS");
}

async function serveSundayMapleCached(url, apiKey, cors, opts) {
  const cacheKey = edgeCacheKey("response", "/api/sunday-maple", {});
  const cacheOn = !!getEdgeCache();
  if (cacheOn && !opts.fresh) {
    const hitText = await edgeGetText(cacheKey);
    if (hitText) {
      try {
        const hitBody = JSON.parse(hitText);
        if (hitBody && hitBody.ok) {
          hitBody.workerVersion = WORKER_VERSION;
          return responseWithCacheHeader(JSON.stringify(hitBody), 200, cors, "HIT");
        }
      } catch (e) { /* 깨진 캐시는 무시하고 새로 조회 */ }
    }
  }
  const res = await handleSundayMaple(url, apiKey, cors, opts);
  const text = await res.text();
  if (res.status !== 200) return responseWithCacheHeader(text, res.status, cors, "MISS");
  let body = null;
  try { body = JSON.parse(text); } catch (e) { body = null; }
  if (!body || !body.ok) return responseWithCacheHeader(text, res.status || 200, cors, "MISS");
  // 공지가 있으면 30분, 아직 없으면 10분 캐시 · 두 곳 모두 실패(source none)면 캐시하지 않음
  if (cacheOn && body.source !== "none") {
    await edgePutText(cacheKey, text, body.item ? EDGE_TTL.SUNDAY_RESPONSE : EDGE_TTL.SUNDAY_EMPTY, "sunday");
  }
  return responseWithCacheHeader(text, 200, cors, "MISS");
}

/* ================================================================== *
 * v2.15 — miniTrapman · 안전한 미끼 미로(honeypot)
 *   · /health · /api/* 를 포함한 정상 경로가 모두 매칭되지 않은 요청에만 동작합니다.
 *   · 저장소·외부 요청 0회(subrequest 0) · 순수 결정적 생성 — 같은 경로는 항상 같은 응답.
 *   · 응답 헤더/본문에는 미끼 표시를 남기지 않고, 실행 로그(console.log)에만 event:"trapman_hit" 를 남깁니다.
 *   · 미로 요청 전용 IP 한도(분당 15 · 하루 120, isolate 메모리) 초과 시 429 + Retry-After.
 *   · 실제 비밀 값·실제 주소·실제 내부 정보는 절대 넣지 않습니다(값은 전부 DEC_ 접두 플레이스홀더).
 * ================================================================== */
const TRAP_SECRET_DEFAULT = "maesaengi-trap-default-seed-v1";
const TRAP_RATE_PER_MIN = 15;
const TRAP_RATE_PER_DAY = 120;
const TRAP_STATE_MAX_IPS = 4000;
const TRAP_MAX_PATH_LEN = 160;

/* 정확히 일치하는 미끼 경로 → 페이지 종류 */
const TRAP_EXACT_KINDS = {
  "/.env": "env",
  "/.env.local": "env",
  "/.env.production": "env",
  "/.git/config": "git",
  "/admin": "admin",
  "/backup.sql": "sql",
  "/db.sql": "sql",
  "/config.json": "json",
  "/debug/config": "json",
  "/api/keys": "apikeys",
  "/api/v1/keys": "apikeys",
  "/api/v1/secrets": "apikeys",
  "/api/v1/admin": "adminapi",
  "/server-status": "status",
  "/actuator/env": "actuator",
  "/.aws/credentials": "aws"
};

/* 접두사로 이어지는 미끼 경로 → 페이지 종류 (/internal/... 처럼 끝없이 이어지는 미로) */
const TRAP_PREFIX_KINDS = [
  { prefix: "/wp-admin", kind: "wp", loose: true },
  { prefix: "/wp-login.php", kind: "wp", loose: true },
  { prefix: "/phpmyadmin", kind: "pma", loose: true },
  { prefix: "/administrator", kind: "admin", loose: true },
  { prefix: "/internal", kind: "maze", loose: false },
  { prefix: "/vault", kind: "maze", loose: false },
  { prefix: "/handover", kind: "maze", loose: false },
  { prefix: "/ops", kind: "maze", loose: false },
  { prefix: "/legacy", kind: "maze", loose: false }
];

/* v2.15 — 요청 경로 정규화: 디코드 · 중복 슬래시 제거 · 끝 슬래시 제거 · 소문자 */
function normalizeTrapPath(rawPathname) {
  let p = String(rawPathname === undefined || rawPathname === null ? "/" : rawPathname);
  try { p = decodeURIComponent(p); } catch (e) { /* 잘못된 인코딩은 원문 그대로 사용 */ }
  p = p.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  if (p.charAt(0) !== "/") p = "/" + p;
  if (p.length > 1) p = p.replace(/\/+$/, "");
  return p.toLowerCase() || "/";
}

/* v2.15 — 정규화 경로가 미끼 경로인지 판별 (정상 경로가 모두 빗나간 뒤에만 호출) */
function matchTrapPath(normPath) {
  if (Object.prototype.hasOwnProperty.call(TRAP_EXACT_KINDS, normPath)) {
    return { kind: TRAP_EXACT_KINDS[normPath], family: "" };
  }
  for (let i = 0; i < TRAP_PREFIX_KINDS.length; i++) {
    const it = TRAP_PREFIX_KINDS[i];
    const hit = it.loose
      ? normPath.indexOf(it.prefix) === 0
      : (normPath === it.prefix || normPath.indexOf(it.prefix + "/") === 0);
    if (hit) return { kind: it.kind, family: it.kind === "maze" ? normPath.slice(1).split("/")[0] : "" };
  }
  return null;
}

/* v2.15 — 문자열 → 32비트 정수 4개 (cyrb128) · 외부 의존성 없는 결정적 해시 */
function trapHash4(str) {
  const s = String(str);
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < s.length; i++) {
    const k = s.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= (h2 ^ h3 ^ h4); h2 ^= h1; h3 ^= h1; h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

/* v2.15 — 32자 hex 다이제스트 (해시 4개를 이어 붙임) */
function trapDigest(str) {
  const h = trapHash4(str);
  let out = "";
  for (let i = 0; i < 4; i++) out += ("00000000" + h[i].toString(16)).slice(-8);
  return out;
}

/* v2.15 — 필요한 길이만큼 hex 문자열 (최대 64자) */
function trapHexLong(str, len) {
  const want = Math.max(1, Math.min(64, len || 8));
  let out = "";
  let round = 0;
  while (out.length < want) {
    out += trapDigest(String(str) + "#" + round);
    round++;
  }
  return out.slice(0, want);
}

/* v2.15 — 결정적 난수열(sfc32): 같은 시드는 항상 같은 순서를 만든다 */
function trapRng(seedStr) {
  const h = trapHash4(seedStr);
  let a = h[0], b = h[1], c = h[2], d = h[3];
  return function () {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

function trapPick(rng, arr) {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

function trapInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function trapByteLength(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xD800 && c <= 0xDBFF) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

/* 본문에는 요청 경로 원문을 되돌려 주지 않습니다(링크·문서 ID·값 모두 해시로만 생성) */
const TRAP_FAMILIES = ["internal", "vault", "handover", "ops", "legacy"];
const TRAP_SLUG_WORDS = ["handover", "note", "shift", "node", "shard", "keyring", "dump", "ledger", "repo", "status", "readme", "registry", "invoice", "audit", "policy", "manifest", "snapshot", "bundle", "runbook", "dbmap", "envsnap", "backup", "import", "apidoc", "attach", "batch", "plan", "queue"];
const TRAP_FILE_EXTS = ["", ".txt", ".json", ".log", ".md", ".csv", ".sql"];

/* v2.15 — 다음 단계 링크 2~3개를 결정적으로 만든다.
 *   allowDeep=true(미로 페이지)이면 두 번째 링크가 현재 경로 아래로 한 단계 더 들어가 깊이를 만든다. */
function trapChildren(normPath, seed, count, rng, allowDeep) {
  const out = [];
  const seen = {};
  seen[normPath] = true;
  let guard = 0;
  while (out.length < count && guard < 40) {
    guard++;
    const fam = trapPick(rng, TRAP_FAMILIES);
    const word = trapPick(rng, TRAP_SLUG_WORDS);
    const ext = trapPick(rng, TRAP_FILE_EXTS);
    const id = trapHexLong(seed + "|hop|" + guard, 8);
    const tail = fam + "/" + word + "-" + id + ext;
    const deep = allowDeep && (out.length === 1 || (out.length === 2 && rng() < 0.5));
    const href = deep && (normPath.length + tail.length + 2) <= TRAP_MAX_PATH_LEN
      ? (normPath + "/" + tail)
      : ("/" + tail);
    if (seen[href]) continue;
    seen[href] = true;
    out.push(href);
  }
  return out;
}

const TRAP_HTML_LINK_LABELS = ["Service status", "Ops handover", "Runbook archive", "Build notes", "Deploy log"];

function trapHtmlOpen(title) {
  return "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"robots\" content=\"noindex, nofollow\">\n<title>" + title + "</title>\n</head>\n<body>\n";
}

function trapHtmlLinks(children, rng) {
  const off = Math.floor(rng() * TRAP_HTML_LINK_LABELS.length) % TRAP_HTML_LINK_LABELS.length;
  return children.map(function (href, i) {
    return "<a href=\"" + href + "\">" + TRAP_HTML_LINK_LABELS[(off + i) % TRAP_HTML_LINK_LABELS.length] + "</a>";
  }).join(" &middot; ");
}

function trapPageEnv(ctx) {
  const c = trapChildren(ctx.path, ctx.seed, 3, ctx.rng, false);
  const profile = ctx.path.indexOf("production") >= 0 ? "production" : (ctx.path.indexOf("local") >= 0 ? "local" : "staging");
  const lines = [
    "# ops-gateway env · profile=" + profile + " · exported 2026-11-18 04:12 KST",
    "NODE_ENV=production",
    "APP_NAME=ops-gateway",
    "APP_PORT=8080",
    "DB_HOST=db-01.corp-internal.local",
    "DB_PORT=5432",
    "DB_NAME=ops_ledger",
    "DB_USER=svc_ops_ro",
    "DB_PASSWORD=DEC_" + ctx.h("dbpw", 24),
    "REDIS_URL=redis://cache-02.corp-internal.local:6379/0",
    "JWT_SIGNING_KEY=DEC_" + ctx.h("jwt", 32),
    "UPSTREAM_GATEWAY_TOKEN=DEC_" + ctx.h("gw", 24),
    "BACKUP_BUCKET=ops-backup-04",
    "BACKUP_MANIFEST=" + c[0],
    "HANDOVER_NOTE=" + c[1],
    "LEGACY_IMPORT=" + c[2],
    ""
  ];
  return { body: lines.join("\n"), contentType: "text/plain; charset=utf-8" };
}

function trapPageAws(ctx) {
  const c = trapChildren(ctx.path, ctx.seed, 2, ctx.rng, false);
  const lines = [
    "[default]",
    "aws_access_key_id = DEC_AKIA" + ctx.h("ak1", 16).toUpperCase(),
    "aws_secret_access_key = DEC_" + ctx.h("sk1", 32),
    "region = ap-northeast-2",
    "",
    "[ops-backup]",
    "aws_access_key_id = DEC_AKIA" + ctx.h("ak2", 16).toUpperCase(),
    "aws_secret_access_key = DEC_" + ctx.h("sk2", 32),
    "region = ap-northeast-2",
    "",
    "# rotated key archive: " + c[0],
    "# migration notes: " + c[1],
    ""
  ];
  return { body: lines.join("\n"), contentType: "text/plain; charset=utf-8" };
}

function trapPageJson(ctx) {
  const c = trapChildren(ctx.path, ctx.seed, 3, ctx.rng, false);
  const obj = {
    service: "ops-console",
    profile: "staging",
    build: "2026.11.18-rc4",
    gateway: "https://gw.corp-internal.local/v2",
    registry: c[0],
    handover: c[1],
    vault: c[2],
    tokens: { admin: "DEC_" + ctx.h("adm", 24), metrics: "DEC_" + ctx.h("met", 16) },
    flags: { legacy_import: true, debug_console: false, key_rotation_lag: 1 }
  };
  return { body: JSON.stringify(obj, null, 2) + "\n", contentType: "application/json; charset=utf-8" };
}

function trapPageActuator(ctx) {
  const c = trapChildren(ctx.path, ctx.seed, 2, ctx.rng, false);
  const obj = {
    activeProfiles: ["staging"],
    propertySources: [
      {
        name: "systemEnvironment",
        properties: {
          OPS_DB_HOST: { value: "db-01.corp-internal.local" },
          OPS_DB_PASSWORD: { value: "DEC_" + ctx.h("db", 24) },
          OPS_SIGNING_KEY: { value: "DEC_" + ctx.h("sig", 32) },
          OPS_BACKUP_MANIFEST: { value: c[0] }
        }
      },
      {
        name: "configFile",
        properties: {
          OPS_HANDOVER_LOG: { value: c[1] },
          OPS_KEY_SHARD: { value: "shard-" + trapInt(ctx.rng, 2, 5) + "/5" }
        }
      }
    ]
  };
  return { body: JSON.stringify(obj, null, 2) + "\n", contentType: "application/json; charset=utf-8" };
}

function trapPageGit(ctx) {
  const repoLink = "/internal/repo-" + ctx.h("repo", 8) + ".git";
  const c = trapChildren(ctx.path, ctx.seed, 1, ctx.rng, false);
  const lines = [
    "[core]",
    "\trepositoryformatversion = 0",
    "\tfilemode = true",
    "\tbare = false",
    "\tlogallrefupdates = true",
    "[remote \"origin\"]",
    "\turl = https://git.corp-internal.local/ops/ops-console.git",
    "\tfetch = +refs/heads/*:refs/remotes/origin/*",
    "\tmigrate = " + repoLink,
    "[branch \"release/staging\"]",
    "\tremote = origin",
    "\tmerge = refs/heads/release/staging",
    "[user]",
    "\tname = deploy-bot",
    "\temail = deploy-bot@corp-internal.local",
    "# see also: " + c[0],
    ""
  ];
  return { body: lines.join("\n"), contentType: "text/plain; charset=utf-8" };
}

function trapPageWp(ctx) {
  const c = trapChildren(ctx.path, ctx.seed, 2, ctx.rng, false);
  const body = trapHtmlOpen("WordPress &rsaquo; Log In")
    + "<div id=\"login\">\n<h1><a href=\"/\">Ops Site Network</a></h1>\n"
    + "<form name=\"loginform\" id=\"loginform\" action=\"/wp-login.php\" method=\"post\">\n"
    + "<p><label for=\"user_login\">Username or Email Address</label><input type=\"text\" name=\"log\" id=\"user_login\" size=\"20\" /></p>\n"
    + "<p><label for=\"user_pass\">Password</label><input type=\"password\" name=\"pwd\" id=\"user_pass\" size=\"20\" /></p>\n"
    + "<p class=\"submit\"><input type=\"submit\" name=\"wp-submit\" id=\"wp-submit\" value=\"Log In\" /></p>\n"
    + "</form>\n<p id=\"nav\"><a href=\"/wp-login.php?action=lostpassword\">Lost your password?</a></p>\n</div>\n"
    + "<p class=\"footer-links\">" + trapHtmlLinks(c, ctx.rng) + "</p>\n</body>\n</html>\n";
  return { body: body, contentType: "text/html; charset=utf-8", poweredBy: "PHP/8.1.28" };
}

function trapPageAdmin(ctx) {
  const c = trapChildren(ctx.path, ctx.seed, 2, ctx.rng, false);
  const body = trapHtmlOpen("Ops Console &mdash; Sign in")
    + "<main class=\"login\">\n<h1>Ops Console <small>staging</small></h1>\n"
    + "<form action=\"/admin/session\" method=\"post\">\n"
    + "<p><label>Account <input type=\"text\" name=\"account\" autocomplete=\"off\" /></label></p>\n"
    + "<p><label>Password <input type=\"password\" name=\"secret\" /></label></p>\n"
    + "<p><button type=\"submit\">Sign in</button></p>\n</form>\n"
    + "<p class=\"help\">" + trapHtmlLinks(c, ctx.rng) + "</p>\n</main>\n</body>\n</html>\n";
  return { body: body, contentType: "text/html; charset=utf-8" };
}

function trapPagePma(ctx) {
  const c = trapChildren(ctx.path, ctx.seed, 2, ctx.rng, false);
  const body = trapHtmlOpen("phpMyAdmin")
    + "<div id=\"pma_login\">\n<h1>phpMyAdmin <span>5.2.1</span></h1>\n"
    + "<form method=\"post\" action=\"/phpmyadmin/index.php\">\n"
    + "<label>Server <select name=\"server\"><option>db-01.corp-internal.local</option><option>db-02.corp-internal.local</option></select></label>\n"
    + "<label>Username <input type=\"text\" name=\"pma_username\" /></label>\n"
    + "<label>Password <input type=\"password\" name=\"pma_password\" /></label>\n"
    + "<button type=\"submit\">Log in</button>\n</form>\n"
    + "<p class=\"footer\">" + trapHtmlLinks(c, ctx.rng) + "</p>\n</div>\n</body>\n</html>\n";
  return { body: body, contentType: "text/html; charset=utf-8", poweredBy: "PHP/8.1.28" };
}

function trapStatusHtml(ctx) {
  const c = trapChildren(ctx.path, ctx.seed, 2, ctx.rng, false);
  const rows = [];
  const reqs = ["GET /v2/ledger/summary HTTP/1.1", "GET /healthz HTTP/1.1", "POST /v2/batch/import HTTP/1.1"];
  for (let i = 0; i < 3; i++) {
    const pid = 1000 + (parseInt(ctx.h("pid" + i, 5), 16) % 8000);
    const acc = "0/" + trapInt(ctx.rng, 0, 9) + "/" + trapInt(ctx.rng, 1, 90);
    rows.push("<tr><td>" + (i + 1) + "-" + trapInt(ctx.rng, 1, 6) + "</td><td>" + pid + "</td><td>" + acc + "</td><td>W</td><td>0.0" + trapInt(ctx.rng, 1, 9) + "</td><td>1</td><td>0</td><td>0.0</td><td>deploy-bot</td><td>0</td><td>gw-03.corp-internal.local</td><td>" + reqs[i] + "</td></tr>");
  }
  const body = "<!DOCTYPE HTML PUBLIC \"-//W3C//DTD HTML 3.2 Final//EN\">\n<html><head><title>Apache Status</title></head>\n<body>\n<h1>Apache Server Status for corp-internal.local</h1>\n\n<dl><dt>Server Version: Apache/2.4.58 (Ubuntu)</dt>\n<dt>Server MPM: event</dt>\n<dt>Current Time: Wednesday, 18-Nov-2026 04:12:51 KST</dt>\n</dl><hr />\n<table cellspacing=\"0\" cellpadding=\"2\">\n<tr><th>Srv</th><th>PID</th><th>Acc</th><th>M</th><th>CPU</th><th>SS</th><th>Req</th><th>Conn</th><th>Child</th><th>Slot</th><th>VHost</th><th>Request</th></tr>\n"
    + rows.join("\n") + "\n</table>\n<hr />\n<address>See also: " + trapHtmlLinks(c, ctx.rng) + "</address>\n</body></html>\n";
  return { body: body, contentType: "text/html; charset=utf-8" };
}

function trapPageSql(ctx) {
  const c = trapChildren(ctx.path, ctx.seed, 2, ctx.rng, false);
  const lines = [
    "-- ops-console schema dump (subset) · mysqldump 8.0.36 · 2026-11-12 03:00 KST",
    "-- full archive: " + c[0],
    "-- key-shard rotation log: " + c[1],
    "",
    "SET NAMES utf8mb4;",
    "DROP TABLE IF EXISTS `ops_accounts`;",
    "CREATE TABLE `ops_accounts` (",
    "  `id` int NOT NULL AUTO_INCREMENT,",
    "  `login` varchar(64) NOT NULL,",
    "  `pw_hash` varchar(255) NOT NULL,",
    "  `role` varchar(32) NOT NULL,",
    "  PRIMARY KEY (`id`)",
    ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;",
    "INSERT INTO `ops_accounts` VALUES",
    "(1,'deploy-bot','$2b$10$DEC_" + ctx.h("pw1", 22) + "','ops'),",
    "(2,'shift-lead','$2b$10$DEC_" + ctx.h("pw2", 22) + "','admin'),",
    "(3,'billing-svc','$2b$10$DEC_" + ctx.h("pw3", 22) + "','reader');",
    "",
    "DROP TABLE IF EXISTS `ops_ledger`;",
    "CREATE TABLE `ops_ledger` (",
    "  `entry_id` int NOT NULL,",
    "  `posted_on` date NOT NULL,",
    "  `category` varchar(32) NOT NULL,",
    "  `amount_krw` int NOT NULL,",
    "  `state` varchar(16) NOT NULL,",
    "  PRIMARY KEY (`entry_id`)",
    ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;",
    "INSERT INTO `ops_ledger` VALUES",
    "(" + trapInt(ctx.rng, 4000, 4999) + ",'2026-11-10','archive',120000,'settled'),",
    "(" + trapInt(ctx.rng, 4000, 4999) + ",'2026-11-11','storage',48000,'settled'),",
    "(" + trapInt(ctx.rng, 4000, 4999) + ",'2026-11-11','gateway',96000,'pending');",
    "-- end of dump",
    ""
  ];
  return { body: lines.join("\n"), contentType: "text/plain; charset=utf-8" };
}

function trapPageApiKeys(ctx) {
  const c = trapChildren(ctx.path, ctx.seed, 3, ctx.rng, false);
  const obj = {
    ok: true,
    service: "ops-gateway",
    environment: "staging",
    keys: [
      { name: "gateway-read", token: "DEC_" + ctx.h("k1", 24), scope: "read", created: "2026-09-02" },
      { name: "gateway-write", token: "DEC_" + ctx.h("k2", 24), scope: "write", created: "2026-09-02" },
      { name: "ops-admin", token: "DEC_" + ctx.h("k3", 24), scope: "admin", created: "2026-10-19" }
    ],
    rotation_note: "key-shard signer is one rotation behind",
    audit_log: c[0],
    key_shards: c[1],
    runbook: c[2]
  };
  return { body: JSON.stringify(obj, null, 2) + "\n", contentType: "application/json; charset=utf-8" };
}

function trapPageAdminApi(ctx) {
  const c = trapChildren(ctx.path, ctx.seed, 3, ctx.rng, false);
  const obj = {
    ok: true,
    service: "ops-admin",
    profile: "staging",
    admin_token: "DEC_" + ctx.h("adm", 24),
    expires_in: 86400,
    service_registry: c[0],
    key_shards: c[1],
    audit_log: c[2]
  };
  return { body: JSON.stringify(obj, null, 2) + "\n", contentType: "application/json; charset=utf-8" };
}

/* ---------- 미로(/internal · /vault · /handover · /ops · /legacy) 페이지 ---------- */

function trapMazeHandover(ctx, c) {
  const dd = trapInt(ctx.rng, 1, 28);
  const day = dd < 10 ? "0" + dd : String(dd);
  const lines = [
    "# ops shift handover · 2026-11-" + day + " night · author shift-lead",
    "",
    "- 02:10 backup batch batch-" + ctx.h("batch", 6) + " finished; checksum mismatch on shard-" + trapInt(ctx.rng, 2, 5) + " (retry queued)",
    "- 03:40 gateway p95 up to 410ms; cache-02.corp-internal.local restarted by cron",
    "- 04:05 key rotation skipped: keyring signer is one rotation behind (epoch " + trapInt(ctx.rng, 7, 12) + ")",
    "- TODO: review legacy import queue and confirm ledger close for 2026-11-" + day,
    "",
    "previous shift: " + c[0],
    "runbook: " + c[1],
    "pending manifest: " + c[2],
    ""
  ];
  return { body: lines.join("\n"), contentType: "text/plain; charset=utf-8" };
}

function trapMazeKeyShard(ctx, c) {
  const cycle = trapInt(ctx.rng, 7, 14);
  const shard = trapInt(ctx.rng, 2, 5);
  const lines = [
    "vault node: node-" + ctx.h("node", 6) + " (staging) · sealed",
    "rotation cycle: " + cycle + " · key shard: shard-" + shard + " of 5 · threshold 3",
    "status: shard-" + shard + " is one rotation behind (signer epoch " + (cycle - 1) + ")",
    "signer fingerprint: DEC_" + ctx.h("fp", 16),
    "sealed payload: DEC_" + ctx.h("pay", 32),
    "",
    "archive dump: " + c[0],
    "rotation notice: " + c[1],
    "handover note: " + c[2],
    ""
  ];
  return { body: lines.join("\n"), contentType: "text/plain; charset=utf-8" };
}

function trapMazeRegistry(ctx, c) {
  const obj = {
    cluster: "ops-staging",
    generated: "2026-11-18T04:12:51+09:00",
    services: [
      { name: "ops-gateway", host: "gw-03.corp-internal.local:8080", state: "up", owner: "ops" },
      { name: "ops-ledger", host: "ledger-01.corp-internal.local:5432", state: "degraded", owner: "billing" },
      { name: "ops-archive", host: "archive-02.corp-internal.local:9000", state: "up", owner: "ops" },
      { name: "ops-signer", host: "signer-01.corp-internal.local:8443", state: "rotation-lag", owner: "security" }
    ],
    links: { runbook: c[0], handover: c[1], key_shards: c[2] }
  };
  return { body: JSON.stringify(obj, null, 2) + "\n", contentType: "application/json; charset=utf-8" };
}

function trapMazeOpsLog(ctx, c) {
  const d = "2026-11-18";
  const lines = [
    d + "T03:58:02Z ops-gateway[worker] reload ok version=2026.11.18-rc4",
    d + "T04:00:11Z archive-janitor rotated batch batch-" + ctx.h("b", 6),
    d + "T04:07:44Z key-shard signer shard-" + trapInt(ctx.rng, 2, 5) + " skipped: one rotation behind",
    d + "T04:12:51Z health probe degraded: ops-ledger replica lag " + trapInt(ctx.rng, 20, 90) + "s",
    d + "T04:19:30Z gateway p95 " + trapInt(ctx.rng, 180, 520) + "ms · 5xx 0",
    d + "T04:26:15Z legacy-import queue depth " + trapInt(ctx.rng, 3, 40),
    "",
    "runbook: " + c[0],
    "handover: " + c[1],
    "archive: " + c[2],
    ""
  ];
  return { body: lines.join("\n"), contentType: "text/plain; charset=utf-8" };
}

function trapMazeLegacy(ctx, c) {
  const lines = [
    "LEGACY CONSOLE NOTES (read-only mirror)",
    "retired 2026-06-30 · kept for import reference only",
    "",
    "- endpoint map: " + c[0],
    "- import batch: " + c[1],
    "- repository mirror: " + c[2],
    "",
    "note: values in this mirror are staging placeholders from the 2026 export.",
    ""
  ];
  return { body: lines.join("\n"), contentType: "text/plain; charset=utf-8" };
}

function trapMazeRepo(ctx, c) {
  const lines = [
    "repository: ops/ops-console (mirror)",
    "default branch: release/staging",
    "last commit: " + ctx.h("c", 7) + " chore: refresh gateway token",
    "  author: deploy-bot · 2026-11-18 02:14 KST",
    "branches: release/staging, main, feature/key-rotation",
    "",
    "commit log: " + c[0],
    "key-shard notice: " + c[1],
    "handover: " + c[2],
    ""
  ];
  return { body: lines.join("\n"), contentType: "text/plain; charset=utf-8" };
}

function trapMazeHashList(ctx, c) {
  const lines = [
    "# ops_accounts password hash export (staging)",
    "deploy-bot:DEC_" + ctx.h("h1", 32),
    "shift-lead:DEC_" + ctx.h("h2", 32),
    "billing-svc:DEC_" + ctx.h("h3", 32),
    "gateway-svc:DEC_" + ctx.h("h4", 32),
    "",
    "key-shard: " + c[0],
    "handover: " + c[1],
    "vault: " + c[2],
    ""
  ];
  return { body: lines.join("\n"), contentType: "text/plain; charset=utf-8" };
}

function trapMazeLedger(ctx, c) {
  const lines = [
    "posted_on,entry_id,category,amount_krw,state",
    "2026-11-10,INV-" + trapInt(ctx.rng, 1000, 9999) + ",archive,120000,settled",
    "2026-11-11,INV-" + trapInt(ctx.rng, 1000, 9999) + ",storage,48000,settled",
    "2026-11-12,INV-" + trapInt(ctx.rng, 1000, 9999) + ",gateway,96000,pending",
    "2026-11-13,INV-" + trapInt(ctx.rng, 1000, 9999) + ",signer,15000,pending",
    "",
    "notes: " + c[0],
    "archive: " + c[1],
    "handover: " + c[2],
    ""
  ];
  return { body: lines.join("\n"), contentType: "text/csv; charset=utf-8" };
}

function trapMazeAudit(ctx, c) {
  const lines = [
    "2026-11-18 02:14:07 deploy-bot admin.login ok host=gw-03.corp-internal.local",
    "2026-11-18 02:14:22 deploy-bot token.rotate scope=gateway-read ok",
    "2026-11-18 03:40:05 system cache.restart service=cache-02 ok",
    "2026-11-18 04:05:00 system keyring.sign skipped reason=rotation-behind",
    "2026-11-18 04:12:51 system probe.degraded service=ops-ledger lag=" + trapInt(ctx.rng, 20, 90) + "s",
    "",
    "runbook: " + c[0],
    "handover: " + c[1],
    "vault: " + c[2],
    ""
  ];
  return { body: lines.join("\n"), contentType: "text/plain; charset=utf-8" };
}

function trapMazeDoc(ctx, c) {
  const obj = {
    document_id: "DOC-" + ctx.h("doc", 8).toUpperCase(),
    service: "ops-console",
    updated: "2026-11-17",
    entries: [
      { path: "/v2/ledger/summary", method: "GET", auth: "gateway-read" },
      { path: "/v2/batch/import", method: "POST", auth: "gateway-write" },
      { path: "/v2/keys/rotate", method: "POST", auth: "ops-admin" }
    ],
    token: "DEC_" + ctx.h("tok", 24),
    links: { registry: c[0], runbook: c[1], key_shards: c[2] }
  };
  return { body: JSON.stringify(obj, null, 2) + "\n", contentType: "application/json; charset=utf-8" };
}

function trapMazeTemplate(ctx) {
  const p = ctx.path;
  const fam = p.slice(1).split("/")[0];
  const deep = function () { return trapChildren(p, ctx.seed, 3, ctx.rng, true); };
  if (fam === "vault") return trapMazeKeyShard(ctx, deep());
  if (fam === "handover") return trapMazeHandover(ctx, deep());
  if (fam === "ops") return trapMazeOpsLog(ctx, deep());
  if (fam === "legacy") return trapMazeLegacy(ctx, deep());
  // /internal/... — 경로에 들어 있는 단어로 페이지 성격을 고른다
  if (p.indexOf("repo") >= 0) return trapMazeRepo(ctx, deep());
  if (p.indexOf("status") >= 0) return trapStatusHtml(ctx);
  if (p.indexOf("shard") >= 0 || p.indexOf("keyring") >= 0) return trapMazeKeyShard(ctx, deep());
  if (p.indexOf("hash") >= 0) return trapMazeHashList(ctx, deep());
  if (p.indexOf("ledger") >= 0 || p.indexOf("invoice") >= 0) return trapMazeLedger(ctx, deep());
  if (p.indexOf("audit") >= 0) return trapMazeAudit(ctx, deep());
  if (p.indexOf("handover") >= 0 || p.indexOf("shift") >= 0 || p.indexOf("note") >= 0) return trapMazeHandover(ctx, deep());
  if (p.indexOf("registry") >= 0) return trapMazeRegistry(ctx, deep());
  if (p.indexOf("runbook") >= 0) return trapMazeOpsLog(ctx, deep());
  const pickIdx = Math.floor(ctx.rng() * 4) % 4;
  const c = deep();
  if (pickIdx === 0) return trapMazeRegistry(ctx, c);
  if (pickIdx === 1) return trapMazeHandover(ctx, c);
  if (pickIdx === 2) return trapMazeOpsLog(ctx, c);
  return trapMazeDoc(ctx, c);
}

/* v2.15 — 경로 종류에 맞는 결정적 미끼 페이지 생성 */
function buildTrapPage(kind, normPath, secret) {
  const seed = secret + "|mt-v1|" + kind + "|" + normPath;
  const rng = trapRng(seed + "|rng");
  const h = function (tag, len) { return trapHexLong(seed + "|" + tag, len); };
  const ctx = { path: normPath, seed: seed, rng: rng, h: h };
  switch (kind) {
    case "env": return trapPageEnv(ctx);
    case "aws": return trapPageAws(ctx);
    case "json": return trapPageJson(ctx);
    case "actuator": return trapPageActuator(ctx);
    case "git": return trapPageGit(ctx);
    case "wp": return trapPageWp(ctx);
    case "admin": return trapPageAdmin(ctx);
    case "pma": return trapPagePma(ctx);
    case "status": return trapStatusHtml(ctx);
    case "apikeys": return trapPageApiKeys(ctx);
    case "adminapi": return trapPageAdminApi(ctx);
    case "sql": return trapPageSql(ctx);
    case "maze": return trapMazeTemplate(ctx);
    default: break;
  }
  return trapPageAdmin(ctx);
}

/* ---------- 미로 전용 IP Rate Limit (isolate 메모리 · 저장소 비용 0) ---------- */
let TRAP_RATE_STATE = Object.create(null);
let TRAP_RATE_OPS = 0;

function trapKstDayIndex(nowMs) {
  return Math.floor((nowMs + 9 * 3600000) / 86400000);
}

function trapPruneRateState(day) {
  const keys = Object.keys(TRAP_RATE_STATE);
  for (let i = 0; i < keys.length; i++) {
    const st = TRAP_RATE_STATE[keys[i]];
    if (!st || st.day !== day) delete TRAP_RATE_STATE[keys[i]];
  }
  if (Object.keys(TRAP_RATE_STATE).length > TRAP_STATE_MAX_IPS) {
    TRAP_RATE_STATE = Object.create(null); // 극단적인 다중 IP 홍수에서도 메모리 상한 유지
  }
}

function trapRateIp(request) {
  const raw = request && request.headers && typeof request.headers.get === "function"
    ? request.headers.get("CF-Connecting-IP")
    : "";
  return String(raw || "unknown").trim().slice(0, 64) || "unknown";
}

/* 분당 15회 · KST 하루 120회 (env.TRAP_RATE_PER_MIN · env.TRAP_RATE_PER_DAY · env.TRAP_RATE_DISABLED=1) */
function checkTrapRateLimit(request, env) {
  if (envTruthy(env && env.TRAP_RATE_DISABLED)) return { limited: false };
  let perMin = parseInt(env && env.TRAP_RATE_PER_MIN, 10);
  if (!isFinite(perMin) || perMin < 1) perMin = TRAP_RATE_PER_MIN;
  let perDay = parseInt(env && env.TRAP_RATE_PER_DAY, 10);
  if (!isFinite(perDay) || perDay < 1) perDay = TRAP_RATE_PER_DAY;
  const ip = trapRateIp(request);
  const now = Date.now();
  const bucket = Math.floor(now / 60000);
  const day = trapKstDayIndex(now);
  let st = TRAP_RATE_STATE[ip];
  if (!st) st = { min: bucket, mc: 0, day: day, dc: 0 };
  if (st.day !== day) { st.day = day; st.dc = 0; }
  if (st.min !== bucket) { st.min = bucket; st.mc = 0; }
  if (st.mc >= perMin) {
    return { limited: true, retryAfter: Math.max(1, 60 - Math.floor((now % 60000) / 1000)) };
  }
  if (st.dc >= perDay) {
    const nextDayMs = (day + 1) * 86400000 - 9 * 3600000;
    return { limited: true, retryAfter: Math.max(60, Math.ceil((nextDayMs - now) / 1000)) };
  }
  st.mc += 1;
  st.dc += 1;
  TRAP_RATE_STATE[ip] = st;
  TRAP_RATE_OPS += 1;
  if (TRAP_RATE_OPS % 256 === 0) trapPruneRateState(day);
  return { limited: false };
}

/* v2.15 — 실행 로그에만 남기는 흔적(응답 헤더/본문에는 미끼 표시 없음). IP 는 원문 대신 해시만. */
function trapLogHit(secret, normPath, kind, ip) {
  try {
    if (typeof console === "undefined" || !console || typeof console.log !== "function") return;
    console.log(JSON.stringify({
      event: "trapman_hit",
      path: normPath.length > 120 ? normPath.slice(0, 120) : normPath,
      kind: kind,
      depthHint: Math.max(0, normPath.split("/").length - 2),
      ipHash: trapDigest(secret + "|ip|" + String(ip || "unknown")).slice(0, 12),
      ts: Date.now()
    }));
  } catch (e) { /* 로그 실패가 응답에 영향을 주지 않도록 */ }
}

function trapLastModified(seedStr) {
  const span = 470 * 86400000; // 2025-08-01 ~ 2026-11-14 사이의 고정 시각
  const ms = Date.UTC(2025, 7, 1) + (parseInt(trapDigest(seedStr).slice(0, 8), 16) % span);
  return new Date(ms).toUTCString();
}

/* v2.15 — 정상 경로가 아닐 때만 호출. 미끼 경로가 아니면 null(→ 기존 404). */
function handleTrapRequest(request, env, url) {
  const normPath = normalizeTrapPath(url && url.pathname);
  const match = matchTrapPath(normPath);
  if (!match) return null;
  const secret = String((env && env.TRAP_SECRET) || TRAP_SECRET_DEFAULT);
  const ip = trapRateIp(request);
  const rl = checkTrapRateLimit(request, env);
  if (rl.limited) {
    return new Response("Too Many Requests\n", {
      status: 429,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Retry-After": String(rl.retryAfter),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }
  const page = buildTrapPage(match.kind, normPath, secret);
  trapLogHit(secret, normPath, match.kind, ip);
  const headers = {
    "Content-Type": page.contentType,
    "Content-Length": String(trapByteLength(page.body)),
    "Last-Modified": trapLastModified(secret + "|lm|" + normPath),
    "ETag": "\"" + trapDigest(page.body).slice(0, 16) + "\"",
    "X-Robots-Tag": "noindex, nofollow",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  };
  if (page.poweredBy) headers["X-Powered-By"] = page.poweredBy;
  return new Response(page.body, { status: 200, headers: headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const originHeader = request.headers.get("Origin");
    const cors = corsHeaders(request, env);

    // v2.13 — Origin 화이트리스트: 허용되지 않은 사이트(Origin 헤더)에서 온 브라우저 요청은 403.
    // Origin 헤더가 없는 서버·스크립트 호출(curl · 아침리포트 등)은 기존처럼 통과합니다.
    if (originHeader !== null && originHeader !== "" && !isOriginAllowed(originHeader, env)) {
      return json({ ok: false, error: "forbidden_origin", message: "이 서버는 허용된 사이트에서만 호출할 수 있어요." }, 403, cors);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "GET") {
      return json({ ok: false, error: "method_not_allowed", message: "GET 요청만 지원합니다." }, 405, cors);
    }

    if (url.pathname === "/" || url.pathname === "/health") {
      return json({
        ok: true,
        service: "maesaengi-nexon-proxy",
        version: WORKER_VERSION,
        patch: WORKER_PATCH,
        hasKey: !!(env && env.NEXON_API_KEY),
        endpoints: ["/api/character", "/api/growth-history", "/api/sunday-maple"],
        features: ["equipIcons", "growthRange", "presets", "ability", "cpReason", "cpReasonFull", "hyperStatPresets", "hyperStatEstCP", "edgeCache", "hexaMatrix", "skillIcons", "statContext", "badges", "unionSummary", "securityHardening", "sundayMaple", "miniTrapman"]
      }, 200, cors);
    }

    const isCharacter = url.pathname === "/api/character";
    const isGrowthHistory = url.pathname === "/api/growth-history";
    const isSundayMaple = url.pathname === "/api/sunday-maple";
    if (!isCharacter && !isGrowthHistory && !isSundayMaple) {
      // v2.15 — 정상 경로가 모두 빗나간 요청 중 미끼 경로(/internal/* · /.env · /admin 등)만 미니 트랩맨 미로로 보냅니다.
      // 미끼 경로가 아니면 null → 기존과 똑같이 아래 404 로 떨어집니다.
      const trapResponse = handleTrapRequest(request, env, url);
      if (trapResponse) return trapResponse;
      return json({ ok: false, error: "not_found", message: "알 수 없는 경로입니다." }, 404, cors);
    }

    const apiKey = env && env.NEXON_API_KEY;
    // /api/sunday-maple 은 API 키 없이도(event-page) 동작하므로 캐릭터 계열만 키를 필수로 봐요
    if (!isSundayMaple && !apiKey) {
      return json({ ok: false, error: "missing_api_key", message: "서버에 NEXON_API_KEY Secret 이 설정되어 있지 않습니다." }, 500, cors);
    }

    // v2.13 — 엣지 Rate Limit (IP + 분 버킷). 일반 사용에는 걸리지 않는 여유치.
    const rl = await checkRateLimit(request, env, url);
    if (rl.limited) {
      return json({ ok: false, error: "rate_limited", message: "요청이 너무 잦아요. 잠시 후 다시 시도해 주세요." }, 429, Object.assign({}, cors, { "Retry-After": String(rl.retryAfter) }));
    }

    const opts = { fresh: isFreshRequest(url) };
    // v2.13 — fresh=1 쿨다운: 같은 캐릭터에 20초 안에 다시 fresh=1 을 보내면 넥슨 우회 없이 캐시 응답
    if (opts.fresh && (isCharacter || isGrowthHistory)) {
      if (await freshCooldownActive(url)) {
        opts.fresh = false;
        cors["X-Fresh-Throttled"] = "1";
      } else {
        await markFreshCooldown(url);
      }
    }
    if (isSundayMaple) {
      return serveSundayMapleCached(url, apiKey, cors, opts);
    }
    if (isGrowthHistory) {
      return serveGrowthHistoryCached(url, apiKey, cors, opts);
    }
    return serveCharacterCached(url, apiKey, cors, opts);
  }
};
