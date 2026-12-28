const LIMIT_BYTES = 4096;
const WINDOW_SECONDS = 600;
const ATTEMPTS_PER_WINDOW = 8;
const CONSENT_VERSION = "2026-12-28";
const encoder = new TextEncoder();

function allowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = new Set([new URL(request.url).origin,
    ...(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean)]);
  return origin && allowed.has(origin) ? origin : null;
}

function headers(request, env, extra = {}) {
  const h = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Vary": "Origin",
    ...extra
  });
  const origin = allowedOrigin(request, env);
  if (origin) {
    h.set("Access-Control-Allow-Origin", origin);
    h.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    h.set("Access-Control-Allow-Headers", "Content-Type");
  }
  return h;
}
function json(request, env, status, data, extra) {
  return new Response(JSON.stringify(data), {status, headers: headers(request, env, extra)});
}
function configured(env) {
  return Boolean(env.DB && typeof env.RATE_LIMIT_SECRET === "string" && env.RATE_LIMIT_SECRET.length >= 32);
}
function nowSeconds() { return Math.floor(Date.now() / 1000); }

async function limitedBody(request) {
  const declared = request.headers.get("Content-Length");
  if (declared && Number(declared) > LIMIT_BYTES) throw new Error("too-large");
  if (!request.body) throw new Error("invalid");
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", {fatal: true});
  let length = 0, output = "";
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > LIMIT_BYTES) { await reader.cancel(); throw new Error("too-large"); }
      output += decoder.decode(value, {stream: true});
    }
    output += decoder.decode();
    return JSON.parse(output);
  } finally { reader.releaseLock(); }
}
function validate(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const {email, codename, consent, website} = data;
  if (typeof email !== "string" || typeof codename !== "string" || consent !== true || typeof website !== "string") return null;
  const normalizedEmail = email.trim().toLowerCase();
  const alias = codename.trim();
  if (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) ||
      !/^[A-Za-z0-9][A-Za-z0-9 _-]{1,29}$/.test(alias) || website !== "") return null;
  return {email: normalizedEmail, codename: alias};
}

async function hashClient(request, env, bucket) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.RATE_LIMIT_SECRET), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", key, encoder.encode(bucket + ":" + ip));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}
async function rateLimited(request, env) {
  const bucket = Math.floor(nowSeconds() / WINDOW_SECONDS);
  const clientKey = await hashClient(request, env, bucket);
  const row = await env.DB.prepare(
    "INSERT INTO rate_limits (client_key,bucket,count) VALUES (?, ?, 1) ON CONFLICT(client_key,bucket) DO UPDATE SET count=count+1 RETURNING count"
  ).bind(clientKey, bucket).first();
  return !row || row.count > ATTEMPTS_PER_WINDOW;
}

async function api(request, env) {
  const path = new URL(request.url).pathname;
  const origin = request.headers.get("Origin");
  if (origin && !allowedOrigin(request, env))
    return json(request, env, 403, {error: "Origin not allowed."});
  if (path !== "/api/status" && path !== "/api/rsvp")
    return json(request, env, 404, {error: "Not found."});
  if (request.method === "OPTIONS") {
    if (!allowedOrigin(request, env)) return json(request, env, 403, {error: "Origin not allowed."});
    return new Response(null, {status: 204, headers: headers(request, env)});
  }

  if (path === "/api/status") {
    if (request.method !== "GET") return json(request, env, 405, {error:"Method not allowed."}, {Allow:"GET, OPTIONS"});
    if (!configured(env)) return json(request, env, 503, {open:false});
    // Confirm schema availability before advertising open registration.
    await env.DB.prepare("SELECT 1 FROM rsvps LIMIT 1").first();
    await env.DB.prepare("SELECT 1 FROM rate_limits LIMIT 1").first();
    return json(request, env, 200, {open: env.RSVP_OPEN === "true"});
  }
  if (request.method !== "POST") return json(request, env, 405, {error:"Method not allowed."}, {Allow:"POST, OPTIONS"});
  if (!allowedOrigin(request, env)) return json(request, env, 403, {error:"Origin not allowed."});
  if (!configured(env) || env.RSVP_OPEN !== "true")
    return json(request, env, 503, {error: "RSVPs are temporarily unavailable."});
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || ""))
    return json(request, env, 415, {error:"JSON required."});
  if (await rateLimited(request, env))
    return json(request, env, 429, {error:"Too many attempts. Please try again in 10 minutes."}, {"Retry-After":"600"});
  let payload;
  try { payload = await limitedBody(request); }
  catch (e) { return json(request, env, e.message === "too-large" ? 413 : 400, {error:"Invalid or oversized request."}); }
  const values = validate(payload);
  if (!values) return json(request, env, 400, {error:"Use a valid email, a 2–30 character code name, and accept the privacy notice."});
  // The unique email constraint makes retries atomic and idempotent.
  // A duplicate returns the same generic response without revealing membership.
  await env.DB.prepare("INSERT INTO rsvps (id,email,codename,created_at,consent_version) VALUES (?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING")
    .bind(crypto.randomUUID(), values.email, values.codename, nowSeconds(), CONSENT_VERSION).run();
  return json(request, env, 200, {ok:true});
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/api" || path.startsWith("/api/")) {
      try { return await api(request, env); }
      catch { return json(request, env, 503, {error:"Registration service is temporarily unavailable. Try again later."}); }
    }
    if (!env.ASSETS) return new Response("Not found", {status:404});
    const response = await env.ASSETS.fetch(request);
    const h = new Headers(response.headers);
    h.set("X-Content-Type-Options", "nosniff");
    h.set("Referrer-Policy", "no-referrer");
    h.set("X-Frame-Options", "DENY");
    h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    h.set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    return new Response(response.body, {status:response.status, statusText:response.statusText, headers:h});
  },
  async scheduled(_event, env) {
    const days = Number(env.RETENTION_DAYS);
    const retention = Number.isInteger(days) && days >= 1 && days <= 90 ? days : 90;
    const now = nowSeconds();
    const bucket = Math.floor(now / WINDOW_SECONDS);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM rate_limits WHERE bucket < ?").bind(bucket - 144),
      env.DB.prepare("DELETE FROM rsvps WHERE created_at < ?").bind(now - retention * 86400)
    ]);
  }
};
