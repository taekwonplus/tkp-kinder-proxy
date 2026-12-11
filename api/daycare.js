const http = require("http");

function fetchXml(targetUrl) {
  return new Promise((resolve, reject) => {
    const req = http.get(
      targetUrl,
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          "Accept": "application/xml, text/xml, */*",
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

function getTag(block, tagName) {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const m = block.match(re);
  if (!m || m[1] === undefined) return "";
  return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
}

function toInt(v) {
  const n = parseInt(String(v || "0").replace(/[^0-9-]/g, ""), 10);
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

function isGuideItem(stcode, crname, craddr) {
  const n = String(crname || "").trim();
  const s = String(stcode || "").trim();
  const a = String(craddr || "").trim();
  if (/^[0-9]{1,3}$/.test(n) && (s === "03" || a === "08")) return true;
  if (/^[0-9]{1,2}$/.test(n) && !/[가-힣a-zA-Z]/.test(n)) return true;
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
  const stcodeParam = String(query.stcode || "").trim();

  if (!key || !arcode) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(400).json({
      ok: false,
      resultMsg: "key와 arcode(시군구코드 5자리)가 필요합니다.",
      list: [],
    });
  }

  const targetUrl = `http://api.childcare.go.kr/mediate/rest/cpmsapi030/cpmsapi030/request?key=${encodeURIComponent(key)}&arcode=${encodeURIComponent(arcode)}&stcode=${encodeURIComponent(stcodeParam)}`;

  try {
    const result = await fetchXml(targetUrl);
    const xml = (result.body || "").replace(/^\uFEFF/, "").trim();

    const items = [];
    const re = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;
    let m;
    while ((m = re.exec(xml)) !== null) {
      items.push(m[1]);
    }

    const list = [];
    items.forEach((block, idx) => {
      const stcode = getTag(block, "stcode");
      const name = getTag(block, "crname");
      const addr = getTag(block, "craddr");
      if (!name || isGuideItem(stcode, name, addr)) return;

      const status = getTag(block, "crstatusname");
      if (status === "폐지") return;

      const type = getTag(block, "crtypename") || "어린이집";
      const telno = getTag(block, "crtelno");
      const vehicle = getTag(block, "crcargbname");
      const cap = toInt(getTag(block, "crcapat"));
      const curRaw = toInt(getTag(block, "crchcnt"));

      const c0 = toInt(getTag(block, "child_cnt_00"));
      const c1 = toInt(getTag(block, "child_cnt_01"));
      const c2 = toInt(getTag(block, "child_cnt_02"));
      const c3 = toInt(getTag(block, "child_cnt_03"));
      const c4 = toInt(getTag(block, "child_cnt_04"));
      const c5 = toInt(getTag(block, "child_cnt_05"));
      const cm5 = toInt(getTag(block, "child_cnt_m5"));
      const childTot = toInt(getTag(block, "child_cnt_tot"));

      const infantSum = c0 + c1 + c2;
      const preschoolSum = c3 + c4 + c5 + cm5;
      const current = curRaw > 0 ? curRaw : (childTot > 0 ? childTot : infantSum + preschoolSum);

      const coord = parseCoord(getTag(block, "la"), getTag(block, "lo"));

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
        resultMsg: "어린이집 실데이터 <item>이 반환되지 않았습니다. 포털 승인 상태 및 인증키를 확인해 주세요.",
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
