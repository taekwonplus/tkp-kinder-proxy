const https = require("https");

function fetchKoreanKinder(targetUrl) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      targetUrl,
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          "Accept": "application/json, text/plain, */*",
          "Accept-Language": "ko-KR,ko;q=0.9",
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
    req.on("timeout", () => {
      req.destroy(new Error("유치원알리미 서버 응답 시간 초과"));
    });
    req.on("error", reject);
  });
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  const query = req.query || {};
  const key = String(query.key || process.env.KINDER_API_KEY || "").trim();
  const sidoCode = String(query.sidoCode || "").trim();
  const sggCode = String(query.sggCode || "").trim();

  if (!key || !sidoCode || !sggCode) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(400).json({
      status: "FAIL",
      errorMessage: "key, sidoCode, sggCode 파라미터가 필요합니다.",
    });
  }

  const targetUrl = `https://e-childschoolinfo.moe.go.kr/api/notice/basicInfo2.do?key=${encodeURIComponent(key)}&sidoCode=${encodeURIComponent(sidoCode)}&sggCode=${encodeURIComponent(sggCode)}`;

  try {
    const result = await fetchKoreanKinder(targetUrl);
    const sanitized = result.body
      .replace(/^\uFEFF/, "")
      .replace(/[\u0000-\u001F\u007F]+/g, " ");

    let isSuccess = false;
    try {
      const parsed = JSON.parse(sanitized);
      isSuccess = parsed.status === "SUCCESS" && Array.isArray(parsed.kinderInfo) && parsed.kinderInfo.length > 0;
    } catch (_) {
      isSuccess = false;
    }

    if (isSuccess) {
      res.setHeader("Cache-Control", "public, s-maxage=86400, stale-while-revalidate=3600");
    } else {
      res.setHeader("Cache-Control", "no-store");
    }

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    return res.status(200).send(sanitized);
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(502).json({
      status: "FAIL",
      errorMessage: err.message || "유치원알리미 호출 오류",
    });
  }
};
