const http = require("http");
const https = require("https");

function fetchXml(targetUrl) {
  const lib = targetUrl.startsWith("https") ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.get(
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

function getTag(xmlBlock, tagName) {
  const re = new RegExp(`<${tagName}>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const m = xmlBlock.match(re);
  if (!m) return "";
  return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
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
    const result = await fetchXml(targetUrl);
    const xml = result.body || "";

    const itemMatches = xml.match(/<item>([\s\S]*?)<\/item>/gi) || [];
    if (!itemMatches.length) {
      const errMsg = getTag(xml, "resultMsg") || getTag(xml, "errMsg") || "어린이집 공시 데이터가 없거나 인증키 확인이 필요합니다.";
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json({ ok: false, resultMsg: errMsg, list: [] });
    }

    const n = (v) => parseInt(String(v || "0").replace(/[^0-9]/g, ""), 10) || 0;
    const list = [];

    itemMatches.forEach((block, idx) => {
      const status = getTag(block, "crstatusname");
      if (status === "폐지") return;

      const cap = n(getTag(block, "crcapat"));
      const cur = n(getTag(block, "crchcnt"));
      const c0 = n(getTag(block, "child_cnt_00"));
      const c1 = n(getTag(block, "child_cnt_01"));
      const c2 = n(getTag(block, "child_cnt_02"));
      const c3 = n(getTag(block, "child_cnt_03"));
      const c4 = n(getTag(block, "child_cnt_04"));
      const c5 = n(getTag(block, "child_cnt_05"));
      const cm5 = n(getTag(block, "child_cnt_m5"));

      const infantSum = c0 + c1 + c2;
      const preschoolSum = c3 + c4 + c5 + cm5;

      const latVal = parseFloat(getTag(block, "la"));
      const lngVal = parseFloat(getTag(block, "lo"));
      const hasCoord = !isNaN(latVal) && !isNaN(lngVal) && latVal > 32 && latVal < 40 && lngVal > 123 && lngVal < 133;

      list.push({
        id: getTag(block, "stcode") || `dc_${idx}`,
        name: getTag(block, "crname") || "-",
        type: getTag(block, "crtypename") || "어린이집",
        status: status || "정상",
        addr: getTag(block, "craddr") || "",
        telno: getTag(block, "crtelno") || "",
        vehicle: getTag(block, "crcargbname") || "",
        capacity: cap,
        current: cur,
        c3,
        c4,
        c5,
        cm5,
        infantSum,
        preschoolSum,
        lat: hasCoord ? latVal : null,
        lng: hasCoord ? lngVal : null,
      });
    });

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
