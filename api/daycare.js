const http = require("http");
const https = require("https");

function fetchText(targetUrl) {
  const lib = targetUrl.startsWith("https") ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.get(
      targetUrl,
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          "Accept": "application/xml, text/xml, application/json, */*",
        },
        timeout: 12000,
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => {
          resolve({ status: res.statusCode || 200, body: data });
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("어린이집정보공개포털 응답 시간 초과")));
    req.on("error", reject);
  });
}

function getTagAny(block, tagNames) {
  for (const tag of tagNames) {
    const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
    const m = block.match(re);
    if (m && m[1] !== undefined) {
      const val = m[1].replace(/<!\[CDATA\[([\s\\S]*?)\]\]>/g, "$1").trim();
      if (val !== "") return val;
    }
  }
  return "";
}

function extractItems(xml) {
  const matches = [];
  const re = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(xml)) !== null) {
    matches.push(m[1]);
  }
  return matches;
}

function toInt(v) {
  const clean = String(v || "0").replace(/[^0-9-]/g, "");
  const n = parseInt(clean, 10);
  return isNaN(n) ? 0 : Math.max(0, n);
}

function parseCoord(latRaw, lngRaw) {
  const lat = parseFloat(String(latRaw || "").trim());
  const lng = parseFloat(String(lngRaw || "").trim());
  if (!isNaN(lat) && !isNaN(lng) && lat > 32 && lat < 40 && lng > 123 && lng < 133) {
    return { lat, lng };
  }
  return { lat: null, lng: null };
}

// 첫 번째 안내 행(crname="04", craddr="08" 등 순번만 있는 메타 행) 제외
function isSchemaMetaItem(name, stcode, craddr) {
  const nTrim = String(name || "").trim();
  const sTrim = String(stcode || "").trim();
  const aTrim = String(craddr || "").trim();
  if (/^[0-9]{1,3}$/.test(nTrim) && sTrim === "03" && aTrim === "08") return true;
  if (/^[0-9]{1,2}$/.test(nTrim) && !/[가-힣a-zA-Z]/.test(nTrim)) return true;
  return false;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  const query = req.query || {};
  const key = String(query.key || process.env.DAYCARE_API_KEY || "").trim();
  const arcode = String(query.arcode || query.sggCode || "").trim();

  if (!key || !arcode) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(400).json({
      ok: false,
      resultMsg: "key와 arcode(시군구코드 5자리)가 필요합니다.",
      list: [],
    });
  }

  const targetUrl = `http://api.childcare.go.kr/mediate/rest/cpmsapi030/cpmsapi030/request?key=${encodeURIComponent(key)}&arcode=${encodeURIComponent(arcode)}`;

  try {
    const result = await fetchText(targetUrl);
    const raw = (result.body || "").replace(/^\uFEFF/, "").trim();

    if (!raw) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json({ ok: false, resultMsg: "어린이집 API 빈 응답", list: [] });
    }

    const items = extractItems(raw);
    if (!items.length) {
      const errMsg =
        getTagAny(raw, ["resultMsg", "errMsg", "message", "msg"]) ||
        "어린이집 XML <item> 항목이 없습니다.";
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json({ ok: false, resultMsg: errMsg, list: [] });
    }

    const list = [];
    items.forEach((block, idx) => {
      const stcode = getTagAny(block, ["stcode", "STCODE"]);
      const name = getTagAny(block, ["crname", "CRNAME"]);
      const addr = getTagAny(block, ["craddr", "CRADDR"]);

      if (!name || isSchemaMetaItem(name, stcode, addr)) return;

      const status = getTagAny(block, ["crstatusname", "CRSTATUSNAME"]);
      if (status === "폐지") return;

      const type = getTagAny(block, ["crtypename", "CRTYPENAME"]) || "어린이집";
      const telno = getTagAny(block, ["crtelno", "CRTELNO"]);
      const vehicle = getTagAny(block, ["crcargbname", "CRCARGBNAME"]);

      const cap = toInt(getTagAny(block, ["crcapat", "CRCAPAT"]));
      const curRaw = toInt(getTagAny(block, ["crchcnt", "CRCHCNT"]));

      const c0 = toInt(getTagAny(block, ["CHILD_CNT_00", "child_cnt_00"]));
      const c1 = toInt(getTagAny(block, ["CHILD_CNT_01", "child_cnt_01"]));
      const c2 = toInt(getTagAny(block, ["CHILD_CNT_02", "child_cnt_02"]));
      const c3 = toInt(getTagAny(block, ["CHILD_CNT_03", "child_cnt_03"]));
      const c4 = toInt(getTagAny(block, ["CHILD_CNT_04", "child_cnt_04"]));
      const c5 = toInt(getTagAny(block, ["CHILD_CNT_05", "child_cnt_05"]));
      const cm5 = toInt(getTagAny(block, ["CHILD_CNT_M5", "child_cnt_m5"]));
      const childTot = toInt(getTagAny(block, ["CHILD_CNT_TOT", "child_cnt_tot"]));

      const infantSum = c0 + c1 + c2;
      const preschoolSum = c3 + c4 + c5 + cm5;
      const current = curRaw > 0 ? curRaw : (childTot > 0 ? childTot : infantSum + preschoolSum);

      const latRaw = getTagAny(block, ["la", "LA"]);
      const lngRaw = getTagAny(block, ["lo", "LO"]);
      const coord = parseCoord(latRaw, lngRaw);

      list.push({
        id: stcode || `dc_${idx}_${name}`,
        name,
        type,
        status: status || "정상",
        addr,
        telno,
        vehicle,
        capacity: cap,
        current,
        c3,
        c4,
        c5,
        cm5,
        infantSum,
        preschoolSum,
        lat: coord.lat,
        lng: coord.lng,
      });
    });

    if (!list.length) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json({
        ok: false,
        resultMsg: "실제 어린이집 데이터를 찾지 못했습니다. (안내 행 외 항목 없음)",
        list: [],
      });
    }

    list.sort((a, b) => b.preschoolSum - a.preschoolSum || b.current - a.current);

    res.setHeader("Cache-Control", "public, s-maxage=86400, stale-while-revalidate=3600");
    return res.status(200).json({
      ok: true,
      count: list.length,
      list,
    });
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(502).json({
      ok: false,
      resultMsg: err.message || "어린이집정보공개포털 호출 오류",
      list: [],
    });
  }
};
