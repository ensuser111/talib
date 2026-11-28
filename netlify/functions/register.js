// يستقبل طلب التسجيل، يتحقق منه، يحفظه في Netlify Forms، ثم يُرجع رابط Telegram.
// الرابط يُقرأ من متغير البيئة TELEGRAM_LINK ولا يظهر في كود الواجهة.
const REQUIRED = ["fullname","birth","gender","phone","wilaya","baladiya","level","memorized","riwaya","program","tajweed","reason"];

const json = (status, body) => ({
  statusCode: status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  body: JSON.stringify(body)
});

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { ok: false, error: "method" });

  const data = Object.fromEntries(new URLSearchParams(event.body || ""));

  // حقل المصيدة: إن امتلأ فهو روبوت
  if (data["bot-field"]) return json(400, { ok: false, error: "spam" });

  // تحقق من جهة الخادم
  for (const k of REQUIRED) {
    if (!data[k] || !String(data[k]).trim()) return json(400, { ok: false, error: "missing:" + k });
  }
  if (!/^0[567][0-9]{8}$/.test(data.phone)) return json(400, { ok: false, error: "phone" });

  const link = process.env.TELEGRAM_LINK;
  if (!link) return json(500, { ok: false, error: "TELEGRAM_LINK غير مضبوط" });

  // حفظ الطلب في Netlify Forms
  const site = process.env.URL; // يضبطه Netlify تلقائياً
  delete data["bot-field"];
  const body = new URLSearchParams({ ...data, "form-name": "register" });
  let res;
  try {
    res = await fetch(site + "/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString()
    });
  } catch (e) {
    return json(502, { ok: false, error: "save-failed" });
  }
  if (!res.ok) return json(502, { ok: false, error: "save-failed:" + res.status });

  // لا يُرجَع الرابط إلا بعد نجاح الحفظ
  return json(200, { ok: true, link });
};
