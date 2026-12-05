// ثبت‌کننده‌ی زمان رسیدن اتوبوس‌ها — توسط GitHub Actions هر ۵ دقیقه اجرا می‌شود
// از واسطه‌ی خودمان (آروان) می‌پرسد و ردیف‌ها را به data/log.csv اضافه می‌کند.
const fs = require("fs");
const APP = (process.env.APP_URL || "").replace(/\/+$/, "");
if (!APP) throw new Error("APP_URL تنظیم نشده است");
// هر جهت یک ایستگاه: اولین ایستگاهی که دست‌کم ۱٫۵ کیلومتر از مبدأ فاصله دارد (داده‌ی ایستگاه‌های اول تأخیر دارد
// و اتوبوس باید قبل از رسیدن به ایستگاه چند دقیقه‌ای دیده شود)
const TARGETS = [{"gid": 2529, "line": 52, "dir": "to پایانه امام علی ع", "pid": 117091, "idx": 3, "name": "نرگس10"}, {"gid": 2548, "line": 80, "dir": "to پایانه صفه", "pid": 116032, "idx": 5, "name": "مترو کاوه"}, {"gid": 2528, "line": 52, "dir": "to شهرک سلامت", "pid": 115528, "idx": 11, "name": "قدس"}, {"gid": 2549, "line": 80, "dir": "to سه راه ملک شهر", "pid": 114903, "idx": 10, "name": "گلستان شهدا"}, {"gid": 2529, "line": 52, "dir": "to پایانه امام علی ع", "pid": 115777, "idx": 12, "name": "گلستان", "every": 2, "phase": 0}, {"gid": 2548, "line": 80, "dir": "to پایانه صفه", "pid": 116877, "idx": 14, "name": "کوچه بنفشه", "every": 2, "phase": 1}];
const DIR = "data", LOG = DIR + "/log3.csv", STATE = DIR + "/state.json";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const toLatin = s => s.replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x06F0);
function parseEta(text) {
  const t = toLatin(text || "").trim();
  if (t.includes("لحظاتی") || t.includes("در حال ورود")) return { kind: "min", min: 0 };
  if (t.includes("منتظر اعزام")) return { kind: "wait" };
  const off = t.match(/شروع سرویس از\s*(\d{1,2}):(\d{2})/);
  if (off) return { kind: "off", h: Number(off[1]), m: Number(off[2]) };
  const m = t.match(/(\d+)\s*دقیقه/);
  return m ? { kind: "min", min: Number(m[1]) } : { kind: "other" };
}
// اتصال اول از خارج ایران گاهی کند است و تایم‌اوت می‌شود؛ پس هر درخواست یک بار دیگر هم امتحان می‌شود
async function getRetry(url) {
  let last;
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(35000) });
      if (r.status < 500) return r;
      last = new Error("HTTP " + r.status);
    } catch (e) { last = e; }
    await sleep(3000);
  }
  throw last;
}
const q = v => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';

(async () => {
  const now = Date.now(), loc = new Date(now + 3.5 * 3600e3);   // وقت ایران
  const hh = loc.getUTCHours();
  if (!process.env.FORCE && hh < 5) { console.log("خارج از ساعت سرویس"); return; }
  fs.mkdirSync(DIR, { recursive: true });
  let state = {}; try { state = JSON.parse(fs.readFileSync(STATE, "utf8")); } catch (e) {}
  if (!fs.existsSync(LOG)) fs.writeFileSync(LOG, "utc,iran_time,gid,line,direction,pid,stop_index,state,eta_min,bus_code,raw,others\n");
  for (let i = 0; i < 3; i++) {   // درخواست سبک برای گرم شدن اتصال (جواب ۴۰۰ هم یعنی اتصال برقرار است)
    try { await fetch(APP + "/api/eta?pid=0", { signal: AbortSignal.timeout(20000) }); break; } catch (e) { await sleep(3000); }
  }
  const rows = [];
  for (const t of TARGETS) {
    if (t.every && Math.floor(now / 300000) % t.every !== t.phase) continue;   // ایستگاه‌های «هر ۱۰ دقیقه» یک اجرا در میان
    if (state[t.gid] && state[t.gid].skipUntil > now) { console.log(t.gid, "تا شروع سرویس رد می‌شود"); continue; }
    let st = "error", min = "", bus = "", raw = "", oth = "";
    try {
      const r = await getRetry(APP + "/api/eta?pid=" + t.pid);
      if (!r.ok) { raw = "HTTP " + r.status; }
      else {
        const list = (await r.json()).data || [];
        // اتوبوس‌های همین شماره‌ی خط که با شناسه‌ی جهت دیگری برگشته‌اند (برای فهمیدن اینکه برگشت‌ها زیر کدام شناسه ثبت می‌شوند)
        oth = list.filter(x => x.tripCode === t.line && x.lineId !== t.gid).map(x => x.lineId + ":" + (x.eta || "").trim()).join(";");
        const b = list.find(x => x.lineId === t.gid);
        if (!b) st = "none";
        else {
          const e = parseEta(b.eta); st = e.kind; raw = (b.eta || "").trim();
          if (e.kind === "min") min = e.min;
          if (b.busCode != null) bus = b.busCode;
          if (e.kind === "off") {   // تا ۱۰ دقیقه قبل از شروع سرویس دیگر نمی‌پرسیم
            let start = Date.UTC(loc.getUTCFullYear(), loc.getUTCMonth(), loc.getUTCDate(), e.h, e.m) - 3.5 * 3600e3;
            if (start < now) start += 24 * 3600e3;
            state[t.gid] = { skipUntil: start - 10 * 60e3 };
          } else delete state[t.gid];
        }
      }
    } catch (err) { raw = String(err.message || err); }
    rows.push([new Date(now).toISOString(), loc.toISOString().slice(11, 16), t.gid, t.line, t.dir, t.pid, t.idx, st, min, bus, raw, oth].map(q).join(","));
    await sleep(2000 + Math.random() * 2500);   // فاصله‌ی تصادفی بین درخواست‌ها
  }
  if (rows.length) fs.appendFileSync(LOG, rows.join("\n") + "\n");
  fs.writeFileSync(STATE, JSON.stringify(state));
  console.log("ثبت شد:", rows.length, "ردیف");
})();
