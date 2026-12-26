/**
 * 메생이 — Nexon MapleStory Open API 프록시 (Cloudflare Worker)
 * ------------------------------------------------------------------
 * 브라우저(앱)는 이 Worker의  GET /api/character?name=<닉네임>  만 호출합니다.
 * Nexon Open API 키는 오직 서버(이 Worker)의 Secret 환경 변수
 *   env.NEXON_API_KEY
 * 에만 저장하세요. 이 파일에는 어떤 키도 적지 않습니다.
 *
 * 호출하는 Nexon Open API v1 엔드포인트
 *   GET https://open.api.nexon.com/maplestory/v1/id?character_name=<닉네임>
 *   GET https://open.api.nexon.com/maplestory/v1/character/basic?ocid=<ocid>
 *   GET https://open.api.nexon.com/maplestory/v1/character/stat?ocid=<ocid>
 *   GET https://open.api.nexon.com/maplestory/v1/character/item-equipment?ocid=<ocid>
 * (date 는 생략 → Nexon API 기본값인 KST 기준 전일 데이터를 사용합니다.)
 *
 * 선택 환경 변수
 *   ALLOWED_ORIGIN  쉼표로 구분한 허용 출처 목록 (예: "https://내도메인.github.io,capacitor://localhost")
 *                   비워 두면 모든 출처 허용(*) — 개인용으로만 쓰고, 공개 배포 시 꼭 지정하세요.
 *
 * 배포 방법은 같은 폴더의 README_API서버설정.md 를 참고하세요.
 */

const NEXON_BASE = "https://open.api.nexon.com";
const MAX_NAME_LEN = 24;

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
      return json({ ok: true, service: "maesaengi-nexon-proxy", hasKey: !!(env && env.NEXON_API_KEY) }, 200, cors);
    }

    if (url.pathname !== "/api/character") {
      return json({ ok: false, error: "not_found", message: "알 수 없는 경로입니다." }, 404, cors);
    }

    const apiKey = env && env.NEXON_API_KEY;
    if (!apiKey) {
      return json({ ok: false, error: "missing_api_key", message: "서버에 NEXON_API_KEY Secret 이 설정되어 있지 않습니다." }, 500, cors);
    }

    const name = String(url.searchParams.get("name") || "").trim();
    if (!name || name.length > MAX_NAME_LEN) {
      return json({ ok: false, error: "invalid_name", message: "캐릭터 닉네임(name)을 1~24자로 입력해 주세요." }, 400, cors);
    }

    try {
      // 1) 닉네임 → OCID
      let ocidData;
      try {
        ocidData = await nexonGet("/maplestory/v1/id", { character_name: name }, apiKey);
      } catch (e) {
        if (e.nexonStatus === 400 || e.nexonStatus === 404) {
          return json({ ok: false, error: "character_not_found", message: "해당 닉네임의 캐릭터를 찾지 못했어요. 닉네임을 정확히 확인해 주세요." }, 404, cors);
        }
        throw e;
      }
      const ocid = ocidData && ocidData.ocid;
      if (!ocid) {
        return json({ ok: false, error: "character_not_found", message: "해당 닉네임의 캐릭터를 찾지 못했어요." }, 404, cors);
      }

      // 2) 기본 정보 · 스탯 · 장착 장비 (date 생략 → KST 전일 기준)
      const results = await Promise.all([
        nexonGet("/maplestory/v1/character/basic", { ocid: ocid }, apiKey),
        nexonGet("/maplestory/v1/character/stat", { ocid: ocid }, apiKey).catch(function () { return null; }),
        nexonGet("/maplestory/v1/character/item-equipment", { ocid: ocid }, apiKey).catch(function () { return null; })
      ]);
      const basic = results[0] || {};
      const stat = results[1];
      const equip = results[2];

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

      return json({
        ok: true,
        app: "maesaengi",
        schemaVersion: 1,
        source: "nexon-open-api",
        fetchedAt: new Date().toISOString(),
        dataDate: basic.date || null,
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
          setValueVal: "-"
        },
        stats: stats,
        equips: equips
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
};
