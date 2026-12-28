import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import worker from "../src/worker.mjs";

const origin = "https://guptasamriddhi177.github.io";
const api = "https://secret-shipper.example.invalid";

function environment() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
  const wrap = (sql, args = []) => ({
    bind: (...params) => wrap(sql, params),
    first: async () => db.prepare(sql).get(...args) || null,
    run: async () => db.prepare(sql).run(...args)
  });
  const DB = {prepare: sql => wrap(sql), batch: async statements => {for (const item of statements) await item.run();}};
  return {db, env: {DB, ALLOWED_ORIGINS:origin, RSVP_OPEN:"true", RETENTION_DAYS:"90",
    RATE_LIMIT_SECRET: crypto.randomUUID()+crypto.randomUUID()}};
}
function request(path, {method="GET", data, from=origin, ip="192.0.2.10", type="application/json", raw} = {}) {
  const headers = {"CF-Connecting-IP":ip, "Content-Type":type};
  if (from !== null) headers.Origin = from;
  return new Request(api+path, {method, headers, ...(raw !== undefined ? {body:raw} : data !== undefined ? {body:JSON.stringify(data)} : {})});
}
const valid = {email:"test@example.invalid", codename:"Ghost-07", consent:true, website:""};

test("status only opens after secret and schema are configured", async () => {
  const {env} = environment();
  let res = await worker.fetch(request("/api/status"), env);
  assert.equal(res.status,200); assert.deepEqual(await res.json(),{open:true});
  assert.equal(res.headers.get("Access-Control-Allow-Origin"),origin);
  res = await worker.fetch(request("/api/status"), {...env, RATE_LIMIT_SECRET:""});
  assert.equal(res.status,503); assert.equal((await res.json()).open,false);
  res = await worker.fetch(request("/api/status"), {...env, RSVP_OPEN:"false"});
  assert.deepEqual(await res.json(),{open:false});
});
test("RSVP inserts exactly once; duplicate gives same generic reply and no private data", async () => {
  const {env,db} = environment();
  const post = data => worker.fetch(request("/api/rsvp",{method:"POST",data}),env);
  assert.deepEqual(await (await post(valid)).json(),{ok:true});
  assert.deepEqual(await (await post({...valid,email:" TEST@EXAMPLE.INVALID ",codename:"Different"})).json(),{ok:true});
  const row = db.prepare("SELECT email,codename FROM rsvps").get();
  assert.equal(row.email, valid.email); assert.equal(row.codename, valid.codename);
  assert.equal(db.prepare("SELECT count(*) AS n FROM rsvps").get().n,1);
});
test("CORS rejects other origins, public reads and unsupported methods", async () => {
  const {env} = environment();
  assert.equal((await worker.fetch(request("/api/rsvp",{method:"POST",data:valid,from:"https://evil.example.invalid"}),env)).status,403);
  assert.equal((await worker.fetch(request("/api/rsvp",{method:"POST",data:valid,from:null}),env)).status,403);
  assert.equal((await worker.fetch(request("/api/rsvp"),env)).status,405);
  assert.equal((await worker.fetch(request("/api/admin"),env)).status,404);
  const res = await worker.fetch(request("/api/rsvp",{method:"OPTIONS"}),env);
  assert.equal(res.status,204); assert.equal(res.headers.get("Access-Control-Allow-Origin"),origin);
  assert.equal(res.headers.get("Access-Control-Allow-Credentials"),null);
});
test("invalid inputs, bot honeypot, malformed JSON, oversized and wrong MIME fail", async () => {
  const {env,db} = environment();
  for (const data of [{...valid,email:"nope"},{...valid,codename:"<script>"},{...valid,consent:false},{...valid,website:"spam"},{...valid,codename:null}]) {
    assert.equal((await worker.fetch(request("/api/rsvp",{method:"POST",data}),env)).status,400);
  }
  assert.equal((await worker.fetch(request("/api/rsvp",{method:"POST",raw:"{"}),env)).status,400);
  assert.equal((await worker.fetch(request("/api/rsvp",{method:"POST",raw:"x".repeat(5000)}),env)).status,413);
  assert.equal((await worker.fetch(request("/api/rsvp",{method:"POST",data:valid,type:"text/plain"}),env)).status,415);
  assert.equal(db.prepare("SELECT count(*) AS n FROM rsvps").get().n,0);
});
test("duplicate-safe rate limit is enforced server-side", async () => {
  const {env,db} = environment();
  for (let i=0;i<8;i++) assert.equal((await worker.fetch(request("/api/rsvp",{method:"POST",data:valid}),env)).status,200);
  const res = await worker.fetch(request("/api/rsvp",{method:"POST",data:valid}),env);
  assert.equal(res.status,429); assert.equal(res.headers.get("Retry-After"),"600");
  assert.equal((await worker.fetch(request("/api/rsvp",{method:"POST",data:valid,ip:"192.0.2.11"}),env)).status,200);
  const keys=db.prepare("SELECT client_key FROM rate_limits").all();
  assert.ok(keys.every(k=>/^[a-f0-9]{64}$/.test(k.client_key)));
});
test("closed registration refuses writes", async () => {
  const {env,db}=environment(); env.RSVP_OPEN="false";
  assert.equal((await worker.fetch(request("/api/rsvp",{method:"POST",data:valid}),env)).status,503);
  assert.equal(db.prepare("SELECT count(*) AS n FROM rsvps").get().n,0);
});
test("scheduled retention removes expired rows", async () => {
  const {env,db}=environment();
  const now = Math.floor(Date.now()/1000);
  db.prepare("INSERT INTO rsvps VALUES (?,?,?,?,?)").run("old","old@example.invalid","Old",now-91*86400,"v");
  db.prepare("INSERT INTO rsvps VALUES (?,?,?,?,?)").run("new","new@example.invalid","New",now,"v");
  db.prepare("INSERT INTO rate_limits VALUES (?,?,?)").run("old",Math.floor(now/600)-145,1);
  await worker.scheduled({},env);
  assert.equal(db.prepare("SELECT count(*) AS n FROM rsvps").get().n,1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM rate_limits").get().n,0);
});
