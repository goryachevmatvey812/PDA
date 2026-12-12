// PDA-Contact: отправка push-уведомлений (Cloudflare Worker, бесплатный тариф).
// Переменные в настройках воркера: PROJECT_ID (текст) и SA_JSON (секрет, содержимое ключа сервисного аккаунта Firebase).
//
// Приложение присылает сюда только "id события" (сообщение, перевод, задача), а текст и получателей
// воркер берёт из Firestore сам и проверяет, что отправитель действительно автор события.
// Поэтому push приходит, даже если получатель вообще не открывал приложение.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
class HttpErr extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }

const PER_CALL = 40;            // сколько устройств за один запрос (лимит бесплатного тарифа: 50 подзапросов)
const MAX_AGE = 24 * 3600000;   // события старше суток не рассылаем

function b64u(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
const b64uStr = (s) => new TextDecoder().decode(b64u(s));
function b64urlEnc(buf) {
  let s = "";
  for (const x of new Uint8Array(buf)) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ---------- проверка ID-токена Firebase: подпись, срок, проект ----------
let jwksCache = { k: null, exp: 0 };
async function googleJwks() {
  if (jwksCache.k && Date.now() < jwksCache.exp) return jwksCache.k;
  const r = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
  const k = await r.json();
  jwksCache = { k, exp: Date.now() + 3600000 };
  return k;
}
async function verifyIdToken(token, projectId) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new HttpErr(401, "token");
  const [h, p, sig] = parts;
  let header, payload;
  try { header = JSON.parse(b64uStr(h)); payload = JSON.parse(b64uStr(p)); } catch (e) { throw new HttpErr(401, "token"); }
  if (header.alg !== "RS256") throw new HttpErr(401, "alg");
  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId || payload.iss !== "https://securetoken.google.com/" + projectId || payload.exp < now || !payload.sub) throw new HttpErr(401, "claims");
  const jwks = await googleJwks();
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new HttpErr(401, "kid");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64u(sig), new TextEncoder().encode(h + "." + p));
  if (!ok) throw new HttpErr(401, "sig");
  return payload.sub;
}

// ---------- токен доступа сервисного аккаунта (для Firestore и FCM) ----------
let cached = { t: "", exp: 0 };
async function accessToken(sa) {
  if (cached.t && Date.now() < cached.exp) return cached.t;
  const now = Math.floor(Date.now() / 1000);
  const enc = (o) => b64urlEnc(new TextEncoder().encode(JSON.stringify(o)));
  const hdr = enc({ alg: "RS256", typ: "JWT" });
  const claim = enc({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/cloud-platform", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 });
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(hdr + "." + claim));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=" + hdr + "." + claim + "." + b64urlEnc(sig)
  });
  const d = await r.json();
  if (!d.access_token) throw new HttpErr(500, "oauth");
  cached = { t: d.access_token, exp: Date.now() + 3300000 };
  return d.access_token;
}

// ---------- чтение Firestore через REST ----------
const FS = (pid) => "https://firestore.googleapis.com/v1/projects/" + pid + "/databases/(default)/documents";
function val(v) {
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("mapValue" in v) return fromFields(v.mapValue.fields || {});
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(val);
  if ("timestampValue" in v) return Date.parse(v.timestampValue);
  return null;
}
function fromFields(f) {
  const o = {};
  for (const k in f) o[k] = val(f[k]);
  return o;
}
async function getDoc(env, tok, path) {
  const r = await fetch(FS(env.PROJECT_ID) + "/" + path, { headers: { Authorization: "Bearer " + tok } });
  if (r.status === 404) return null;
  if (!r.ok) throw new HttpErr(500, "firestore");
  return fromFields((await r.json()).fields || {});
}
async function listIds(env, tok, path) {
  const r = await fetch(FS(env.PROJECT_ID) + "/" + path + "?pageSize=300&mask.fieldPaths=__name__", { headers: { Authorization: "Bearer " + tok } });
  if (!r.ok) return [];
  const d = await r.json();
  return (d.documents || []).map((x) => x.name.split("/").pop());
}
// Токены устройств нескольких пользователей одним запросом
async function tokensOf(env, tok, uids) {
  if (!uids.length) return [];
  const base = "projects/" + env.PROJECT_ID + "/databases/(default)/documents/users/";
  const r = await fetch(FS(env.PROJECT_ID) + ":batchGet", {
    method: "POST",
    headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" },
    body: JSON.stringify({ documents: uids.map((u) => base + u), mask: { fieldPaths: ["fcmTokens"] } })
  });
  if (!r.ok) throw new HttpErr(500, "firestore");
  const out = [];
  for (const e of await r.json()) {
    if (!e.found) continue;
    const uid = e.found.name.split("/").pop();
    const arr = ((e.found.fields || {}).fcmTokens || {}).arrayValue;
    for (const v of (arr && arr.values) || []) if (v.stringValue) out.push({ uid, token: v.stringValue });
  }
  return out;
}
// Удалить мёртвый токен устройства
async function dropToken(env, tok, uid, token) {
  try {
    await fetch(FS(env.PROJECT_ID) + ":commit", {
      method: "POST",
      headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" },
      body: JSON.stringify({ writes: [{ transform: {
        document: "projects/" + env.PROJECT_ID + "/databases/(default)/documents/users/" + uid,
        fieldTransforms: [{ fieldPath: "fcmTokens", removeAllFromArray: { values: [{ stringValue: token }] } }]
      } }] })
    });
  } catch (e) {}
}

// ---------- отправка push через FCM ----------
async function sendFcm(env, tok, token, title, body, data) {
  const r = await fetch("https://fcm.googleapis.com/v1/projects/" + env.PROJECT_ID + "/messages:send", {
    method: "POST",
    headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" },
    body: JSON.stringify({ message: {
      token,
      notification: { title, body },
      data,
      android: {
        priority: "HIGH",
        ttl: "86400s",
        notification: { channel_id: "pda", sound: "default", default_vibrate_timings: true, notification_priority: "PRIORITY_HIGH", visibility: "PUBLIC" }
      }
    } })
  });
  if (r.ok) return { ok: true };
  let dead = r.status === 404;
  try {
    const e = await r.json();
    const det = (e.error && e.error.details) || [];
    if (det.some((x) => x.errorCode === "UNREGISTERED") || (e.error && e.error.status === "NOT_FOUND")) dead = true;
  } catch (x) {}
  return { ok: false, dead };
}
// Рассылка списку пользователей. skip: с какого устройства продолжать (для больших групп).
async function fanout(env, tok, uids, title, body, data, skip) {
  const all = await tokensOf(env, tok, uids);
  const part = all.slice(skip || 0, (skip || 0) + PER_CALL);
  let sent = 0;
  await Promise.all(part.map(async (t) => {
    const r = await sendFcm(env, tok, t.token, title, body, data);
    if (r.ok) sent++;
    else if (r.dead) await dropToken(env, tok, t.uid, t.token);
  }));
  const end = (skip || 0) + PER_CALL;
  return { ok: true, sent, devices: all.length, next: end < all.length ? end : null };
}

const short = (s, n) => String(s == null ? "" : s).slice(0, n);
function bodyOf(m) {
  if (m.text) return short(m.text, 140);
  if (m.img) return "[фото]";
  if (m.audio) return "[голосовое сообщение]";
  if (m.file) return m.file.k === "video" ? "[видео]" : m.file.k === "audio" ? "[аудио]" : "[файл] " + short(m.file.name, 40);
  if (m.loc) return "[координаты]";
  return "Новое сообщение";
}
const recent = new Map(); // защита от повторной рассылки одного и того же события (в пределах одного инстанса)
function once(key, skip) {
  if (skip) return true;
  if (recent.has(key)) return false;
  recent.set(key, Date.now());
  if (recent.size > 500) for (const k of recent.keys()) { recent.delete(k); if (recent.size < 400) break; }
  return true;
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (req.method !== "POST") return json({ ok: true, service: "pda-contact-push", v: 2 });
    try {
      const auth = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const uid = await verifyIdToken(auth, env.PROJECT_ID);
      const b = await req.json();
      const tok = await accessToken(JSON.parse(env.SA_JSON));
      const now = Date.now();
      const skip = Math.max(0, Number(b.skip) | 0);

      // проверка работы уведомлений: прислать сообщение самому себе
      if (b.type === "test") {
        const r = await fanout(env, tok, [uid], "Проверка уведомлений", "Если вы видите это при закрытом приложении, всё работает.", { type: "test" }, 0);
        return json(r);
      }

      // личное сообщение или сообщение в канале группы
      if (b.type === "msg") {
        const mid = String(b.mid || "");
        if (!mid || mid.includes("/")) throw new HttpErr(400, "mid");
        if (b.kind === "dm") {
          const pair = String(b.pair || "");
          const ids = pair.split("_");
          if (ids.length !== 2 || !ids.includes(uid)) throw new HttpErr(403, "pair");
          if (!once("dm:" + pair + ":" + mid, skip)) return json({ ok: true, dup: true });
          const m = await getDoc(env, tok, "dms/" + pair + "/messages/" + mid);
          if (!m || m.uid !== uid || now - (m.ts || now) > MAX_AGE) throw new HttpErr(404, "nomsg");
          const to = ids[0] === uid ? ids[1] : ids[0];
          const name = short(m.name || "собеседника", 40);
          return json(await fanout(env, tok, [to], "Новое сообщение от " + name, bodyOf(m), { type: "dm", pair, from: uid, name }, 0));
        }
        if (b.kind === "group") {
          const gid = String(b.gid || ""), cid = String(b.cid || "");
          if (!gid || !cid || gid.includes("/") || cid.includes("/")) throw new HttpErr(400, "ids");
          if (!once("g:" + gid + ":" + mid, skip)) return json({ ok: true, dup: true });
          const [me, m, g, ch] = await Promise.all([
            getDoc(env, tok, "groups/" + gid + "/members/" + uid),
            getDoc(env, tok, "groups/" + gid + "/channels/" + cid + "/messages/" + mid),
            getDoc(env, tok, "groups/" + gid),
            getDoc(env, tok, "groups/" + gid + "/channels/" + cid)
          ]);
          if (!me) throw new HttpErr(403, "member");
          if (!m || m.uid !== uid || now - (m.ts || now) > MAX_AGE || !g) throw new HttpErr(404, "nomsg");
          const members = (await listIds(env, tok, "groups/" + gid + "/members")).filter((x) => x !== uid);
          const name = short(m.name || "участника", 40), gname = short(g.name || "группа", 40), cname = short((ch && ch.name) || "канал", 30);
          return json(await fanout(env, tok, members, "Новое сообщение от " + name + " · " + gname, "#" + cname + ": " + bodyOf(m),
            { type: "group", gid, cid, name: gname + " · #" + cname }, skip));
        }
        throw new HttpErr(400, "kind");
      }

      // совместимость со старой версией приложения
      if (b.type === "dm") {
        const pair = String(b.pair || "");
        const ids = pair.split("_");
        if (ids.length !== 2 || !ids.includes(uid)) throw new HttpErr(403, "pair");
        const to = ids[0] === uid ? ids[1] : ids[0];
        const d = await getDoc(env, tok, "dms/" + pair);
        if (!d || d.lastFrom !== uid || now - d.ts > 600000) throw new HttpErr(400, "stale");
        const name = short((d.names && d.names[uid]) || "собеседника", 40);
        return json(await fanout(env, tok, [to], "Новое сообщение от " + name, short(d.last, 140), { type: "dm", pair, from: uid, name }, 0));
      }

      if (b.type === "money") {
        const tid = String(b.tid || "");
        if (!tid || tid.includes("/")) throw new HttpErr(400, "tid");
        if (!once("m:" + tid, skip)) return json({ ok: true, dup: true });
        const t = await getDoc(env, tok, "transfers/" + tid);
        if (!t || t.from !== uid || now - t.ts > 1800000) throw new HttpErr(400, "stale");
        const body = t.type === "mint"
          ? "Выдача от администрации: +" + t.amount + " S.T.A.L.K.o.i.n"
          : "Перевод от " + short(t.fromName || "сталкера", 40) + ": +" + t.amount + " S.T.A.L.K.o.i.n";
        return json(await fanout(env, tok, [t.to], "У вас новое уведомление", body, { type: "money" }, 0));
      }

      if (b.type === "task") {
        const fid = String(b.fid || "");
        if (!fid || fid.includes("/")) throw new HttpErr(400, "fid");
        const f = await getDoc(env, tok, "factions/" + fid);
        if (!f || f.ownerUid !== uid || !f.task || now - f.task.ts > 1800000) throw new HttpErr(400, "stale");
        if (!once("t:" + fid + ":" + f.task.ts, skip)) return json({ ok: true, dup: true });
        const members = (await listIds(env, tok, "factions/" + fid + "/members")).filter((m) => m !== uid);
        return json(await fanout(env, tok, members, "Новая боевая задача", short(f.task.title || "Новая задача", 100), { type: "task" }, skip));
      }

      throw new HttpErr(400, "type");
    } catch (e) {
      if (e instanceof HttpErr) return json({ error: e.code }, e.status);
      return json({ error: "server", message: String(e && e.message || e).slice(0, 120) }, 500);
    }
  }
};
