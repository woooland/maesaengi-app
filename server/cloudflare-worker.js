/**
 * 메생이 — Nexon MapleStory Open API 프록시 (Cloudflare Worker) v2.2
 * ------------------------------------------------------------------
 * 브라우저(앱)는 이 Worker의 아래 엔드포인트만 호출합니다.
 *   GET /api/character?name=<닉네임>        캐릭터 기본 정보 · 스탯 · 장착 장비(아이콘 포함)
 *   GET /api/growth-history?name=<닉네임>[&from=YYYY-MM-DD&to=YYYY-MM-DD]
 *                                            생성일부터 현재까지 전체 성장 타임라인 (표본 시점)
 *                                            from/to를 주면 그 기간만 표본 조회 + 기간 델타 계산
 *   GET /health                             상태 확인 (버전 · 엔드포인트 목록)
 *
 * v2.2 변경
 *   - /api/character: 6차(HEXA) 코어 목록(hexaCores) 포함 — /maplestory/v1/character/hexamatrix 병렬 조회
 *     각 항목: { name, level, type, linkedSkills }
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
 *   GET https://open.api.nexon.com/maplestory/v1/character/hexamatrix?ocid=<ocid>
 * (date 는 생략 → Nexon API 기본값인 KST 기준 전일 데이터를 사용합니다.)
 *
 * 성장 타임라인 표본 전략 (Cloudflare Workers 무료 요금제 subrequest 50회 한도 대응)
 *   id 1 + 현재 basic 1 + 현재 stat 1 + 표본 날짜 최대 10개 × (basic + stat) 20 = 최대 23회
 *   → 한도(50) 대비 여유 있음. 3쌍씩 나눠 순차 호출해 Nexon API 부하를 낮춥니다.
 *
 * 선택 환경 변수
 *   ALLOWED_ORIGIN  쉼표로 구분한 허용 출처 목록 (예: "https://내도메인.github.io,capacitor://localhost")
 *                   비워 두면 모든 출처 허용(*) — 개인용으로만 쓰고, 공개 배포 시 꼭 지정하세요.
 *
 * 배포 방법은 같은 폴더의 README_API서버설정.md 를 참고하세요.
 */

const NEXON_BASE = "https://open.api.nexon.com";
const WORKER_VERSION = "2.2";
const MAX_NAME_LEN = 24;

/** Nexon KMS 과거 데이터 조회 가능 하한 (이 날짜 이전 데이터는 API에서 제공되지 않음) */
const HISTORY_FLOOR_DATE = "2023-12-21";

/** 성장 타임라인 표본 시점 최대 개수 (표본 날짜 → 표본 1개당 2 subrequest) */
const GROWTH_MAX_SAMPLES = 10;

/** 표본 조회를 한 번에 몇 날짜씩(쌍 단위) 처리할지 */
const GROWTH_BATCH_SIZE = 3;

/** potential 등급 한글 → 앱 내부 코드 */
const GRADE_CODE = {
  "레전드리": "L",
  "유니크": "U",
  "에픽": "E",
  "레어": "R"
};

/** 보여 줄 스탯 (Nexon final_stat 의 stat_name 과 정확히 일치) */
const STAT_PICKS = [
  { key: "combatPower", label: "전투력", name: "전투력", suffix: "" },
  { key: "statAtk", label: "스탯 공격력", name: "최대 스탯공격력", suffix: "" },
  { key: "bossDmg", label: "보스 공격 시 데미지", name: "보스 몬스터 공격 시 데미지", suffix: "%" },
  { key: "ied", label: "방어율 무시", name: "방어율 무시", suffix: "%" },
  { key: "crit", label: "크리티컬 확률", name: "크리티컬 확률", suffix: "%" },
  { key: "starforce", label: "스타포스", name: "스타포스", suffix: "" },
  { key: "arcane", label: "아케인포스", name: "아케인포스", suffix: "" },
  { key: "authentic", label: "어센틱포스", name: "어센틱포스", suffix: "" }
];

function corsHeaders(request, env) {
  const allowed = String((env && env.ALLOWED_ORIGIN) || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean);
  const origin = request.headers.get("Origin") || "";
  const headers = {
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Accept, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
    "Cache-Control": "no-store"
  };
  if (!allowed.length) {
    // 허용 목록을 비워 둔 경우: 모든 출처 허용 (개인용으로만 권장)
    headers["Access-Control-Allow-Origin"] = "*";
  } else if (allowed.indexOf(origin) >= 0) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  // 허용 목록에 없는 출처에는 Access-Control-Allow-Origin 헤더를 붙이지 않아 브라우저가 차단합니다.
  return headers;
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({ "Content-Type": "application/json; charset=utf-8" }, headers || {})
  });
}

/** KST 기준 오늘 날짜/시각 (예: 2026-12-26, 16:20) */
function kstNow() {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false
  });
  const parts = {};
  fmt.formatToParts(new Date()).forEach(function (p) { parts[p.type] = p.value; });
  return {
    date: parts.year + "-" + parts.month + "-" + parts.day,
    time: parts.hour + ":" + parts.minute
  };
}

function isYMD(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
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

async function nexonGet(path, params, apiKey) {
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
  if (!res.ok) {
    const name = data && data.error && data.error.name ? data.error.name : ("HTTP_" + res.status);
    const message = data && data.error && data.error.message ? data.error.message : (text || res.statusText || "Nexon API error");
    const err = new Error(message);
    err.nexonStatus = res.status;
    err.nexonName = name;
    throw err;
  }
  return data || {};
}

function mapEquip(it) {
  const slot = it.item_equipment_slot || it.item_equipment_part || "";
  const pot = GRADE_CODE[it.potential_option_grade] || "N";
  const adi = GRADE_CODE[it.additional_potential_option_grade] || "N";
  const potLines = [it.potential_option_1, it.potential_option_2, it.potential_option_3].filter(Boolean).join(" · ");
  const adiLines = [it.additional_potential_option_1, it.additional_potential_option_2, it.additional_potential_option_3].filter(Boolean).join(" · ");
  let star = parseInt(it.starforce, 10);
  if (!isFinite(star)) star = 0;
  star = Math.max(0, Math.min(30, star));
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
    action: "유지",
    advice: "",
    valueNote: ""
  };
}

/** 6차(HEXA) 코어 장비 목록 → { name, level, type, linkedSkills } 배열 */
function mapHexaCores(hexa) {
  const list = (hexa && Array.isArray(hexa.character_hexa_core_equipment)) ? hexa.character_hexa_core_equipment : [];
  return list.filter(function (c) { return c && typeof c === "object"; }).map(function (c) {
    let level = parseInt(c.hexa_core_level, 10);
    if (!isFinite(level)) level = 0;
    level = Math.max(0, Math.min(30, level));
    const linked = Array.isArray(c.linked_skill) ? c.linked_skill : [];
    const linkedSkills = linked.map(function (l) {
      return (l && typeof l.hexa_skill_id === "string") ? l.hexa_skill_id : "";
    }).filter(Boolean);
    return {
      name: typeof c.hexa_core_name === "string" && c.hexa_core_name ? c.hexa_core_name : "6차 코어",
      level: level,
      type: typeof c.hexa_core_type === "string" && c.hexa_core_type ? c.hexa_core_type : "",
      linkedSkills: linkedSkills
    };
  });
}

/**
 * 타임라인 표본 날짜 고르기 (최대 GROWTH_MAX_SAMPLES 개, 중복 제거 · 오름차순)
 * 항상 포함: startDate, endDate(어제 KST), today-30d(범위 내), today-7d(범위 내)
 * 나머지는 전체 구간에 균등 간격 이정표로 채움.
 */
function pickSampleDates(startDate, endDate, todayKST, maxSamples) {
  if (!isYMD(startDate) || !isYMD(endDate)) return [];
  if (endDate < startDate) return [];
  const maxN = Math.max(1, maxSamples || GROWTH_MAX_SAMPLES);
  const span = diffDaysYMD(endDate, startDate);
  if (span === 0) return [startDate];

  const picked = [];
  function add(dateStr, minGapDays) {
    if (!isYMD(dateStr) || dateStr < startDate || dateStr > endDate) return false;
    if (picked.indexOf(dateStr) >= 0) return false;
    if (minGapDays > 0) {
      for (let i = 0; i < picked.length; i++) {
        if (Math.abs(diffDaysYMD(picked[i], dateStr)) < minGapDays) return false;
      }
    }
    picked.push(dateStr);
    return true;
  }

  // 1) 우선 포함 날짜: 생성일 · 어제 · 30일 전 · 7일 전
  add(startDate, 0);
  add(endDate, 0);
  add(addDaysYMD(todayKST, -30), 0);
  add(addDaysYMD(todayKST, -7), 0);

  // 2) 남은 자리를 균등 간격 이정표로 채움
  const slots = maxN - picked.length;
  if (slots > 0) {
    for (let k = 1; k <= slots; k++) {
      const frac = k / (slots + 1);
      add(addDaysYMD(startDate, Math.round(span * frac)), 5);
    }
  }
  // 3) 간격 제한 때문에 덜 찼으면 더 촘촘한 후보로 보충
  if (picked.length < maxN) {
    const steps = 240;
    for (let s = 1; s < steps && picked.length < maxN; s++) {
      add(addDaysYMD(startDate, Math.round(span * s / steps)), 2);
    }
  }
  if (picked.length < maxN) {
    const steps = 240;
    for (let s = 1; s < steps && picked.length < maxN; s++) {
      add(addDaysYMD(startDate, Math.round(span * s / steps)), 0);
    }
  }
  picked.sort();
  return picked;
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
      expDeltaPct: roundTo(cur.expPct - best.expPct, 3),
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
    expDeltaPct: (first && cur) ? roundTo(cur.expPct - first.expPct, 3) : null,
    avgLevelsPerDay: avgLevelsPerDay,
    startCombatPower: startCombatPower,
    currentCombatPower: currentCombatPower,
    combatPowerGain: combatPowerGain,
    combatPowerRatio: combatPowerRatio,
    recent7d: recent(7),
    recent30d: recent(30)
  };
}

/** 1) 닉네임 → OCID. 400/404 면 null (호출부에서 character_not_found 응답) */
async function resolveOcid(name, apiKey) {
  let ocidData;
  try {
    ocidData = await nexonGet("/maplestory/v1/id", { character_name: name }, apiKey);
  } catch (e) {
    if (e.nexonStatus === 400 || e.nexonStatus === 404) return null;
    throw e;
  }
  return (ocidData && ocidData.ocid) || null;
}

async function handleCharacter(url, apiKey, cors) {
  const name = String(url.searchParams.get("name") || "").trim();
  if (!name || name.length > MAX_NAME_LEN) {
    return json({ ok: false, error: "invalid_name", message: "캐릭터 닉네임(name)을 1~24자로 입력해 주세요." }, 400, cors);
  }
  try {
    // 1) 닉네임 → OCID
    const ocid = await resolveOcid(name, apiKey);
    if (!ocid) {
      return json({ ok: false, error: "character_not_found", message: "해당 닉네임의 캐릭터를 찾지 못했어요. 닉네임을 정확히 확인해 주세요." }, 404, cors);
    }

    // 2) 기본 정보 · 스탯 · 장착 장비 · 6차 코어 (date 생략 → KST 전일 기준)
    const results = await Promise.all([
      nexonGet("/maplestory/v1/character/basic", { ocid: ocid }, apiKey),
      nexonGet("/maplestory/v1/character/stat", { ocid: ocid }, apiKey).catch(function () { return null; }),
      nexonGet("/maplestory/v1/character/item-equipment", { ocid: ocid }, apiKey).catch(function () { return null; }),
      nexonGet("/maplestory/v1/character/hexamatrix", { ocid: ocid }, apiKey).catch(function () { return null; })
    ]);
    const basic = results[0] || {};
    const stat = results[1];
    const equip = results[2];
    const hexa = results[3];

    const now = kstNow();
    const expRate = parseFloat(String(basic.character_exp_rate || "0").replace(/,/g, ""));
    const finalStat = (stat && Array.isArray(stat.final_stat)) ? stat.final_stat : [];
    const stats = [];
    STAT_PICKS.forEach(function (pick) {
      const hit = finalStat.find(function (s) { return s && s.stat_name === pick.name; });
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

    // 3) 생성일 · 전체 이력 범위 · 해방 여부 · 캐릭터 이미지 (v2 추가 필드, 기존 필드는 그대로 유지)
    const creation = buildCreationMeta(basic, now.date);
    const liberationClear = extractLiberationClear(basic);
    const characterImage = (typeof basic.character_image === "string" && basic.character_image)
      ? basic.character_image
      : null;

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
        setValueLabel: "핵심 세트 가치(기댓값)",
        setValueVal: "-",
        createdAt: creation.createdAt,
        daysSinceCreate: creation.daysSinceCreate,
        daysOld: creation.daysOld,
        historyStartDate: creation.historyStartDate,
        isFullHistory: creation.isFullHistory,
        liberationClear: liberationClear,
        characterImage: characterImage
      },
      stats: stats,
      equips: equips,
      hexaCores: mapHexaCores(hexa)
    }, 200, cors);
  } catch (e) {
    return json({
      ok: false,
      error: "nexon_api_error",
      nexonError: (e && e.nexonName) || null,
      message: "NEXON Open API 조회 중 오류가 발생했어요. " + (e && e.message ? e.message : "")
    }, 502, cors);
  }
}

async function handleGrowthHistory(url, apiKey, cors) {
  const name = String(url.searchParams.get("name") || "").trim();
  if (!name || name.length > MAX_NAME_LEN) {
    return json({ ok: false, error: "invalid_name", message: "캐릭터 닉네임(name)을 1~24자로 입력해 주세요." }, 400, cors);
  }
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
  const rangeMode = (rawFrom !== null || rawTo !== null);
  try {
    // 1) 닉네임 → OCID
    const ocid = await resolveOcid(name, apiKey);
    if (!ocid) {
      return json({ ok: false, error: "character_not_found", message: "해당 닉네임의 캐릭터를 찾지 못했어요. 닉네임을 정확히 확인해 주세요." }, 404, cors);
    }

    // 2) 현재(최신) basic + stat — 날짜 없이 호출
    const currentPair = await Promise.all([
      nexonGet("/maplestory/v1/character/basic", { ocid: ocid }, apiKey),
      nexonGet("/maplestory/v1/character/stat", { ocid: ocid }, apiKey).catch(function () { return null; })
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
    //    - 기본: [floor, 어제] 전체 구간에서 최대 GROWTH_MAX_SAMPLES(10)개
    //    - 기간 지정: [from, to] 안에서 최대 10개 (to가 오늘이면 현재 스냅샷 포함)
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
    for (let i = 0; i < sampleDates.length; i += GROWTH_BATCH_SIZE) {
      const batch = sampleDates.slice(i, i + GROWTH_BATCH_SIZE);
      const results = await Promise.all(batch.map(function (d) {
        return Promise.all([
          nexonGet("/maplestory/v1/character/basic", { ocid: ocid, date: d }, apiKey).catch(function () { return null; }),
          nexonGet("/maplestory/v1/character/stat", { ocid: ocid, date: d }, apiKey).catch(function () { return null; })
        ]).then(function (pair) {
          return { date: d, basic: pair[0], stat: pair[1] };
        });
      }));
      results.forEach(function (r) {
        // 400/404/빈 응답 날짜는 조용히 건너뜀
        if (!r || !r.basic) return;
        const lv = Number(r.basic.character_level) || 0;
        if (!lv) return;
        points.push({
          date: r.date,
          level: lv,
          expPct: extractExpPct(r.basic),
          combatPower: extractCombatPower(r.stat),
          isCurrent: false
        });
      });
    }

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
        expDeltaPct: (first && last) ? roundTo(last.expPct - first.expPct, 3) : null,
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
    if (range) body.range = range;
    return json(body, 200, cors);
  } catch (e) {
    return json({
      ok: false,
      error: "nexon_api_error",
      nexonError: (e && e.nexonName) || null,
      message: "NEXON Open API 조회 중 오류가 발생했어요. " + (e && e.message ? e.message : "")
    }, 502, cors);
  }
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    const url = new URL(request.url);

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
        hasKey: !!(env && env.NEXON_API_KEY),
        endpoints: ["/api/character", "/api/growth-history"],
        features: ["equipIcons", "growthRange", "hexaCores"]
      }, 200, cors);
    }

    const isCharacter = url.pathname === "/api/character";
    const isGrowthHistory = url.pathname === "/api/growth-history";
    if (!isCharacter && !isGrowthHistory) {
      return json({ ok: false, error: "not_found", message: "알 수 없는 경로입니다." }, 404, cors);
    }

    const apiKey = env && env.NEXON_API_KEY;
    if (!apiKey) {
      return json({ ok: false, error: "missing_api_key", message: "서버에 NEXON_API_KEY Secret 이 설정되어 있지 않습니다." }, 500, cors);
    }

    if (isGrowthHistory) {
      return handleGrowthHistory(url, apiKey, cors);
    }
    return handleCharacter(url, apiKey, cors);
  }
};
