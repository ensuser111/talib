// يُستدعى تلقائياً من Netlify عند استلام كل طلب نموذج موثَّق (submission-created).
// يرسل بيانات طلب التسجيل إلى قناة/مجموعة إدارة التسجيلات على Telegram.
// رمز البوت ومعرّف المحادثة يُقرآن من متغيرات البيئة فقط ولا يظهران في الواجهة.
const crypto = require("crypto");
const { getStore, connectLambda } = require("@netlify/blobs");

const FIELDS = [
  ["fullname", "👤 الاسم واللقب"],
  ["birth", "🎂 تاريخ الميلاد"],
  ["gender", "⚧ الجنس"],
  ["phone", "📞 رقم الهاتف"],
  ["email", "✉️ البريد الإلكتروني"],
  ["wilaya", "🏙 الولاية"],
  ["baladiya", "🏘 البلدية"],
  ["level", "🎓 المستوى الدراسي"],
  ["memorized", "📖 مقدار المحفوظ"],
  ["riwaya", "🎙 الرواية"],
  ["program", "📚 البرنامج المرغوب"],
  ["tajweed", "📏 المستوى في التجويد"],
  ["reason", "💬 سبب الرغبة في الانضمام"]
];

const DUP_WINDOW_MS = 24 * 60 * 60 * 1000; // طلب مطابق تماماً خلال 24 ساعة يُعدّ مكرراً

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const clip = (s, n) => (s.length > n ? s.slice(0, n) + "…" : s);

function buildMessage(data, payload) {
  const lines = FIELDS.map(([k, label]) => {
    const v = String(data[k] ?? "").trim();
    return `<b>${label}:</b> ${v ? esc(clip(v, 1500)) : "—"}`;
  });
  const when = new Date(payload.created_at || Date.now()).toLocaleString("ar-DZ", {
    timeZone: "Africa/Algiers", dateStyle: "long", timeStyle: "short"
  });
  return [
    "🕌 <b>طلب تسجيل جديد – الطالب الحافظ</b>",
    "",
    ...lines,
    "",
    `🕒 <b>تاريخ الإرسال:</b> ${esc(when)}`,
    payload.number ? `#️⃣ <b>رقم الطلب:</b> ${esc(payload.number)}` : ""
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n").trim();
}

async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) throw new Error("TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID غير مضبوطين");
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true })
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || !out.ok) throw new Error("Telegram " + res.status + ": " + (out.description || "unknown"));
}

// حجز ذرّي للمفاتيح لمنع الإرسال المكرر (إعادة المحاولة، أو الضغط المزدوج، أو إعادة الإرسال).
async function claim(store, keys) {
  const now = Date.now();
  const taken = [];
  for (const key of keys) {
    let r = await store.set(key, String(now), { onlyIfNew: true });
    if (!r.modified) {
      const prev = Number(await store.get(key));
      // مفتاح البصمة القديم (أقدم من النافذة الزمنية) يُستبدل ولا يُعدّ تكراراً
      if (key.startsWith("fp/") && prev && now - prev > DUP_WINDOW_MS) {
        await store.set(key, String(now));
        r = { modified: true };
      }
    }
    if (!r.modified) {
      await Promise.all(taken.map((k) => store.delete(k)));
      return { ok: false, key };
    }
    taken.push(key);
  }
  return { ok: true, taken };
}

exports.handler = async (event) => {
  let payload;
  try {
    payload = JSON.parse(event.body || "{}").payload || {};
  } catch {
    return { statusCode: 400, body: "bad payload" };
  }
  if (payload.form_name !== "register") return { statusCode: 200, body: "ignored" };

  const data = payload.data || {};
  const fingerprint = crypto.createHash("sha256")
    .update(FIELDS.map(([k]) => String(data[k] ?? "").trim().toLowerCase()).join("|"))
    .digest("hex");
  const keys = [payload.id && `sub/${payload.id}`, `fp/${fingerprint}`].filter(Boolean);

  let store = null, taken = [];
  try {
    connectLambda(event);
    store = getStore("telegram-registrations");
    const c = await claim(store, keys);
    if (!c.ok) {
      console.log("duplicate registration skipped:", c.key.split("/")[0]);
      return { statusCode: 200, body: "duplicate" };
    }
    taken = c.taken;
  } catch (e) {
    // إن تعذّر الوصول إلى التخزين نرسل على أي حال كي لا يضيع الطلب
    console.error("dedupe store unavailable:", e.message);
    store = null;
  }

  try {
    await sendTelegram(buildMessage(data, payload));
    console.log("registration sent to Telegram");
    return { statusCode: 200, body: "sent" };
  } catch (e) {
    console.error("telegram send failed:", e.message);
    // تحرير الحجز كي تنجح إعادة المحاولة لاحقاً
    if (store) await Promise.all(taken.map((k) => store.delete(k).catch(() => {})));
    return { statusCode: 502, body: "telegram failed" };
  }
};
