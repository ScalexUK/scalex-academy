/**
 * eBay Marketplace Account Deletion endpoint for ScaleX UK  ->  https://scalex-academy.vercel.app/api/ebay/account-deletion
 * Vercel Function (Node.js runtime, Web API handlers). Independent of the static website in /public.
 *
 * Follows https://developer.ebay.com/develop/guides/sell/marketplace-user-account-deletion
 *   GET  ?challenge_code=...  -> {"challengeResponse": hex(SHA-256(challengeCode + verificationToken + endpoint))}
 *   POST (eBay notification)  -> verifies X-EBAY-SIGNATURE (ECDSA; public key from eBay's official
 *                                Notification API getPublicKey), acknowledges with 204; invalid signature -> 412.
 *
 * Data minimisation: eBay notifies for ALL eBay users. Nothing is stored unless the user is one of ScaleX's
 * own buyers, matched by a keyed hash (HMAC-SHA256 with SCALEX_READ_TOKEN) that the ScaleX app on the owner's
 * PC uploads. Matches are kept only until that app has erased the user's data, then deleted here.
 *
 * Environment variables (Vercel -> Project -> Settings -> Environment Variables, mark as Sensitive):
 *   EBAY_VERIFICATION_TOKEN  32-80 chars [A-Za-z0-9_-]; same value entered in the eBay Developer Portal
 *   SCALEX_READ_TOKEN        owner token used by the ScaleX app (sync/list/ack) and as the hash key
 *   EBAY_CLIENT_ID           eBay Production App ID  (only to fetch eBay's public signing key)
 *   EBAY_CLIENT_SECRET       eBay Production Cert ID
 *   BLOB_READ_WRITE_TOKEN    added automatically when a Vercel Blob store is connected to this project
 *   EBAY_ENDPOINT_URL        optional; defaults to https://scalex-academy.vercel.app/api/ebay/account-deletion
 */

const DEFAULT_ENDPOINT = "https://scalex-academy.vercel.app/api/ebay/account-deletion";
const EBAY_TOKEN_URL = "https://api.ebay.com/identity/v1/oauth2/token";
const EBAY_PUBLIC_KEY_URL = "https://api.ebay.com/commerce/notification/v1/public_key/";
const KEY_TTL_MS = 60 * 60 * 1000;         // eBay recommends caching public keys for about an hour
const ALLOWLIST_TTL_MS = 10 * 60 * 1000;
const ALLOWLIST_PATH = "scalex/allowlist.json";
const MATCH_PREFIX = "scalex/matches/";

const state = { appToken: null, appTokenExp: 0, keys: new Map(), allow: null, allowAt: 0 };
const enc = new TextEncoder();
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const env = (k) => process.env[k] || "";

// ---------------------------------------------------------------- storage (Vercel Blob; replaceable in tests)

let storage = null;
async function getStorage() {
  if (storage) return storage;
  const blob = await import("@vercel/blob");
  const base = () => {
    if (env("BLOB_BASE_URL")) return env("BLOB_BASE_URL").replace(/\/$/, "");
    const m = /^vercel_blob_rw_([a-z0-9]+)_/i.exec(env("BLOB_READ_WRITE_TOKEN"));
    return m ? `https://${m[1].toLowerCase()}.public.blob.vercel-storage.com` : "";
  };
  storage = {
    async putJson(pathname, value, unique) {
      await blob.put(pathname, JSON.stringify(value), {
        access: "public", contentType: "application/json",
        addRandomSuffix: !!unique, allowOverwrite: !unique, cacheControlMaxAge: 60,
      });
    },
    async getJson(pathname) {
      let url = base() ? `${base()}/${pathname}` : null;
      if (!url) {
        try { url = (await blob.head(pathname)).url; } catch { return null; }
      }
      const r = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
      return r.ok ? r.json() : null;
    },
    async listJson(prefix) {
      const out = [];
      let cursor;
      do {
        const page = await blob.list({ prefix, cursor });
        for (const b of page.blobs) {
          const r = await fetch(b.url, { cache: "no-store" });
          if (r.ok) out.push({ url: b.url, value: await r.json() });
        }
        cursor = page.hasMore ? page.cursor : null;
      } while (cursor);
      return out;
    },
    async remove(urls) { if (urls.length) await blob.del(urls); },
  };
  return storage;
}
export function _setStorageForTests(s) { storage = s; state.allow = null; }

// ---------------------------------------------------------------- helpers

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function userKeyHash(name) {           // keyed hash: unguessable without SCALEX_READ_TOKEN
  const key = await crypto.subtle.importKey("raw", enc.encode(env("SCALEX_READ_TOKEN")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(String(name || "").trim().toLowerCase()));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const [x, y] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

async function ownerAuthorised(request) {
  const h = request.headers.get("authorization") || "";
  return h.startsWith("Bearer ") && (await safeEqual(h.slice(7), env("SCALEX_READ_TOKEN")));
}

function b64ToBytes(b64) {
  const s = atob(String(b64).replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, ""));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// ---------------------------------------------------------------- eBay signature verification

async function getAppToken() {
  if (state.appToken && Date.now() < state.appTokenExp) return state.appToken;
  const r = await fetch(EBAY_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: "Basic " + btoa(`${env("EBAY_CLIENT_ID")}:${env("EBAY_CLIENT_SECRET")}`),
    },
    body: "grant_type=client_credentials&scope=" + encodeURIComponent("https://api.ebay.com/oauth/api_scope"),
  });
  if (!r.ok) throw new Error(`eBay token request failed (${r.status})`);
  const t = await r.json();
  state.appToken = t.access_token;
  state.appTokenExp = Date.now() + (Number(t.expires_in || 7200) - 120) * 1000;
  return state.appToken;
}

const CURVES = { 32: "P-256", 48: "P-384", 66: "P-521" };

async function getPublicKey(kid) {
  const hit = state.keys.get(kid);
  if (hit && Date.now() - hit.at < KEY_TTL_MS) return hit;
  const r = await fetch(EBAY_PUBLIC_KEY_URL + encodeURIComponent(kid), {
    headers: { Authorization: "Bearer " + (await getAppToken()), Accept: "application/json" },
  });
  if (!r.ok) throw new Error(`eBay getPublicKey failed (${r.status})`);
  const pk = await r.json();                 // { algorithm: "ECDSA", digest: "SHA1", key: "-----BEGIN PUBLIC KEY-----..." }
  const der = b64ToBytes(pk.key.replace(/-----(BEGIN|END) PUBLIC KEY-----/g, ""));
  for (const [size, namedCurve] of Object.entries(CURVES)) {
    try {
      const key = await crypto.subtle.importKey("spki", der, { name: "ECDSA", namedCurve }, false, ["verify"]);
      const entry = { key, size: Number(size), digest: pk.digest || "SHA1", at: Date.now() };
      state.keys.set(kid, entry);
      return entry;
    } catch { /* try next curve */ }
  }
  throw new Error("Unsupported eBay public key");
}

function derToRaw(sig, size) {               // eBay sends DER ECDSA signatures; WebCrypto needs raw r||s
  if (sig.length === size * 2 && sig[0] !== 0x30) return sig;
  let i = 0;
  if (sig[i++] !== 0x30) throw new Error("bad signature");
  if (sig[i] & 0x80) i += 1 + (sig[i] & 0x7f); else i++;
  const readInt = () => {
    if (sig[i++] !== 0x02) throw new Error("bad signature");
    const len = sig[i++];
    let v = sig.slice(i, i + len);
    i += len;
    while (v.length > size && v[0] === 0) v = v.slice(1);
    const out = new Uint8Array(size);
    out.set(v, size - v.length);
    return out;
  };
  const r = readInt(), s = readInt();
  const raw = new Uint8Array(size * 2);
  raw.set(r, 0);
  raw.set(s, size);
  return raw;
}

function parseSignatureHeader(header) {
  try {
    const sig = JSON.parse(new TextDecoder().decode(b64ToBytes(header)));
    return sig && sig.kid && sig.signature ? sig : null;
  } catch {
    return null;
  }
}

// true/false; throws only when eBay's key service can't be reached (then we cannot judge)
async function verifySignature(sig, rawBody, parsed) {
  const pk = await getPublicKey(sig.kid);
  const hash = /256/.test(String(sig.digest || pk.digest)) ? "SHA-256" : "SHA-1";
  let raw;
  try { raw = derToRaw(b64ToBytes(sig.signature), pk.size); } catch { return false; }
  for (const data of [rawBody, JSON.stringify(parsed)]) {   // exact bytes, and eBay SDK's serialisation
    if (await crypto.subtle.verify({ name: "ECDSA", hash }, pk.key, raw, enc.encode(data))) return true;
  }
  return false;
}

async function allowlist() {
  if (state.allow && Date.now() - state.allowAt < ALLOWLIST_TTL_MS) return state.allow;
  let v;
  try {
    v = await (await getStorage()).getJson(ALLOWLIST_PATH);
  } catch (e) {
    if (state.allow) return state.allow;       // keep the last good copy
    throw e;
  }
  state.allow = new Set((v && v.hashes) || []);
  state.allowAt = Date.now();
  return state.allow;
}

// ---------------------------------------------------------------- handlers

export async function GET(request) {
  const url = new URL(request.url);
  const q = url.searchParams;
  if (q.has("challenge_code")) {
    const token = env("EBAY_VERIFICATION_TOKEN");
    if (!token) return json({ error: "verification token not configured" }, 500);
    const endpoint = env("EBAY_ENDPOINT_URL") || DEFAULT_ENDPOINT;
    return json({ challengeResponse: await sha256Hex(q.get("challenge_code") + token + endpoint) });
  }
  if (q.has("list")) {
    if (!(await ownerAuthorised(request))) return json({ error: "unauthorised" }, 401);
    const items = await (await getStorage()).listJson(MATCH_PREFIX);
    return json({ notifications: items.map((x) => x.value) });
  }
  return json({ status: "ok", service: "ScaleX UK - eBay marketplace account deletion endpoint" });
}

export async function POST(request) {
  const q = new URL(request.url).searchParams;

  if (q.has("sync") || q.has("ack")) {
    if (!(await ownerAuthorised(request))) return json({ error: "unauthorised" }, 401);
    const body = await request.json().catch(() => ({}));
    const store = await getStorage();
    if (q.has("sync")) {
      const hashes = [...new Set((body.hashes || []).filter((h) => /^[a-f0-9]{64}$/.test(h)))];
      await store.putJson(ALLOWLIST_PATH, { hashes, updated: new Date().toISOString() }, false);
      state.allow = null;
      return json({ ok: true, count: hashes.length });
    }
    const ids = new Set((body.ids || []).map(String));
    const items = await store.listJson(MATCH_PREFIX);
    const urls = items.filter((x) => ids.has(String(x.value.id))).map((x) => x.url);
    await store.remove(urls);
    return json({ ok: true, deleted: urls.length });
  }

  // ---- notification from eBay
  const rawBody = await request.text();
  let body;
  try { body = JSON.parse(rawBody); } catch { return json({ error: "invalid JSON" }, 400); }
  const header = request.headers.get("x-ebay-signature");
  const sig = header ? parseSignatureHeader(header) : null;
  if (!sig) return json({ error: "missing or malformed X-EBAY-SIGNATURE" }, 412);

  let verified = null;                        // null = could not be checked on our side
  if (env("EBAY_CLIENT_ID") && env("EBAY_CLIENT_SECRET")) {
    try { verified = await verifySignature(sig, rawBody, body); }
    catch (e) { console.log("signature check unavailable:", e.message); }
  } else {
    console.log("EBAY_CLIENT_ID / EBAY_CLIENT_SECRET not set - signature not checked");
  }
  if (verified === false) return json({ error: "signature verification failed" }, 412);

  const n = body.notification || {};
  const d = n.data || {};
  const names = [d.username, d.userId].filter(Boolean);
  if (names.length && env("SCALEX_READ_TOKEN")) {
    try {
      const set = await allowlist();
      for (const name of names) {
        const h = await userKeyHash(name);
        if (set.has(h)) {
          await (await getStorage()).putJson(MATCH_PREFIX + "notice.json", {
            id: String(n.notificationId || crypto.randomUUID()), user_hash: h, event_date: n.eventDate || null,
            verified: verified === true, received: new Date().toISOString(),
          }, true);
        }
      }
    } catch (e) {
      console.log("storage unavailable, asking eBay to retry:", e.message);
      return json({ error: "temporarily unavailable" }, 503);   // eBay resends unacknowledged notices
    }
  }
  return new Response(null, { status: 204 });
}
