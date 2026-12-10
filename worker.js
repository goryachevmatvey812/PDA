// PDA-Contact: отправка push-уведомлений (Cloudflare Worker, бесплатный тариф).
// Переменные в настройках воркера: PROJECT_ID (текст) и SA_JSON (секрет, содержимое ключа сервисного аккаунта Firebase).
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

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

// Проверка ID-токена Firebase: подпись, срок, проект
async function verifyIdToken(token, projectId, getJwks) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("token");
  const [h, p, sig] = parts;
  const header = JSON.parse(b64uStr(h));
  const payload = JSON.parse(b64uStr(p));
  if (header.alg !== "RS256") throw new Error("alg");
  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId || payload.iss !== "https://securetoken.google.com/" + projectId || payload.exp < now || !payload.sub) throw new Error("claims");
  const jwks = await getJwks();
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("kid");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64u(sig), new TextEncoder().encode(h + "." + p));
  if (!ok) throw new Error("sig");
  return payload.sub;
}
const googleJwks = async () => (await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")).json();

// Токен доступа сервисного аккаунта (для Firestore и FCM)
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
  if (!d.access_token) throw new Error("oauth");
  cached = { t: d.access_token, exp: Date.now() + 3300000 };
  return d.access_token;
}

// Чтение документов Firestore через REST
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
  if (!r.ok) return null;
  return fromFields((await r.json()).fields || {});
}
async function listIds(env, tok, path) {
  const r = await fetch(FS(env.PROJECT_ID) + "/" + path + "?pageSize=300", { headers: { Authorization: "Bearer " + tok } });
  if (!r.ok) return [];
  const d = await r.json();
  return (d.documents || []).map((x) => x.name.split("/").pop());
}

// Отправка push через FCM
async function sendFcm(env, tok, token, title, body, data) {
  const r = await fetch("https://fcm.googleapis.com/v1/projects/" + env.PROJECT_ID + "/messages:send", {
    method: "POST",
    headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" },
    body: JSON.stringify({ message: { token, notification: { title, body }, data, android: { priority: "HIGH", notification: { channel_id: "pda", sound: "default" } } } })
  });
  return r.ok;
}
async function pushTo(env, tok, uid, title, body, data) {
  const u = await getDoc(env, tok, "users/" + uid);
  const tokens = (u && u.fcmTokens) || [];
  let n = 0;
  for (const t of tokens) if (await sendFcm(env, tok, t, title, body, data)) n++;
  return n;
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (req.method !== "POST") return json({ ok: true, service: "pda-contact-push" });
    try {
      const auth = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const uid = await verifyIdToken(auth, env.PROJECT_ID, googleJwks);
      const b = await req.json();
      const tok = await accessToken(JSON.parse(env.SA_JSON));
      const now = Date.now();

      if (b.type === "dm") {
        const pair = String(b.pair || "");
        const ids = pair.split("_");
        if (ids.length !== 2 || !ids.includes(uid)) return json({ error: "pair" }, 403);
        const to = ids[0] === uid ? ids[1] : ids[0];
        const d = await getDoc(env, tok, "dms/" + pair);
        if (!d || d.lastFrom !== uid || now - d.ts > 60000) return json({ error: "stale" }, 400);
        const name = (d.names && d.names[uid]) || "Сообщение";
        const n = await pushTo(env, tok, to, name, String(d.last || "").slice(0, 120), { type: "dm", pair, from: uid, name });
        return json({ ok: true, sent: n });
      }
      if (b.type === "money") {
        const t = await getDoc(env, tok, "transfers/" + String(b.tid || ""));
        if (!t || t.from !== uid || now - t.ts > 120000) return json({ error: "stale" }, 400);
        const title = t.type === "mint" ? "Выдача от администрации" : "Перевод от " + (t.fromName || "сталкера");
        const n = await pushTo(env, tok, t.to, title, "+" + t.amount + " S.T.A.L.K.o.i.n", { type: "money" });
        return json({ ok: true, sent: n });
      }
      if (b.type === "task") {
        const fid = String(b.fid || "");
        const f = await getDoc(env, tok, "factions/" + fid);
        if (!f || f.ownerUid !== uid || !f.task || now - f.task.ts > 120000) return json({ error: "stale" }, 400);
        const members = (await listIds(env, tok, "factions/" + fid + "/members")).filter((m) => m !== uid);
        let n = 0;
        for (const m of members) n += await pushTo(env, tok, m, "Боевая задача", String(f.task.title || "Новая задача").slice(0, 100), { type: "task" });
        return json({ ok: true, sent: n });
      }
      return json({ error: "type" }, 400);
    } catch (e) {
      return json({ error: "auth_or_server" }, 401);
    }
  }
};
