// node --test check of sdk/arcane.js, loaded into a vm with a fake window.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "arcane.js"), "utf8");

function load() {
  const posts = [];
  const styles = [];
  const errors = [];
  const parent = { postMessage: (msg, origin) => posts.push({ msg, origin }) };
  let listener = null;
  const window = {
    parent,
    addEventListener: (type, fn) => { if (type === "message") listener = fn; },
    document: { documentElement: { style: { setProperty: (k, v) => styles.push([k, v]) } } },
    console: { error: (...a) => errors.push(a) },
  };
  vm.runInNewContext(SRC, { window });
  assert.ok(listener, "message listener registered at load");
  const send = (data, source = parent) => listener({ source, data });
  return { arcane: window.arcane, posts, styles, errors, send, parent };
}

const INIT = {
  arcane: 1,
  event: "init",
  data: {
    install_id: "i1", project_id: "p1", view_id: "board", slot: "rail",
    user: { id: "u1", display_name: "Ada" },
    theme: { "--brand": "#ff0000", color: "red" },
  },
};

const tick = () => new Promise((r) => setImmediate(r));

test("init posted before connect is buffered and camelCased", async () => {
  const t = load();
  t.send(INIT);
  const ctx = await t.arcane.connect();
  assert.equal(ctx.installId, "i1");
  assert.equal(ctx.projectId, "p1");
  assert.equal(ctx.viewId, "board");
  assert.equal(ctx.slot, "rail");
  assert.equal(ctx.envId, undefined);
  assert.equal(ctx.user.display_name, "Ada");
  assert.equal(t.arcane.connect(), t.arcane.connect(), "same promise each call");
});

test("connect before init resolves once init arrives, env_id carried", async () => {
  const t = load();
  let ctx = null;
  t.arcane.connect().then((c) => { ctx = c; });
  await tick();
  assert.equal(ctx, null);
  t.send({ ...INIT, data: { ...INIT.data, env_id: "e1" } });
  await tick();
  assert.equal(ctx.envId, "e1");
});

test("theme: only -- keys applied", async () => {
  const t = load();
  t.send(INIT);
  await t.arcane.connect();
  assert.deepEqual(t.styles, [["--brand", "#ff0000"]]);
});

test("foreign source and untagged messages are ignored", async () => {
  const t = load();
  t.send(INIT, { postMessage() {} });
  t.send({ event: "init", data: INIT.data });
  t.send(null);
  let done = false;
  t.arcane.connect().then(() => { done = true; });
  await tick();
  assert.equal(done, false);
  const seen = [];
  t.arcane.on("module.document", (d) => seen.push(d));
  t.send({ arcane: 1, event: "module.document", data: { id: "x" } }, {});
  t.send({ event: "module.document", data: { id: "y" } });
  assert.deepEqual(seen, []);
});

test("call posts the envelope and resolves on result", async () => {
  const t = load();
  const p = t.arcane.call("collections.get", { collection: "c", id: "a" });
  assert.equal(t.posts.length, 1);
  const { msg, origin } = t.posts[0];
  assert.equal(origin, "*");
  assert.equal(msg.arcane, 1);
  assert.equal(msg.method, "collections.get");
  assert.deepEqual({ ...msg.params }, { collection: "c", id: "a" });
  assert.equal(typeof msg.id, "string");
  t.send({ arcane: 1, id: "nobody", result: "wrong" }); // unknown id ignored
  t.send({ arcane: 1, id: msg.id, result: { id: "a", version: 3 } });
  assert.equal((await p).version, 3);
});

test("call defaults params to {} and ids are unique", () => {
  const t = load();
  t.arcane.call("platform.turns");
  t.arcane.call("platform.turns");
  assert.deepEqual({ ...t.posts[0].msg.params }, {});
  assert.notEqual(t.posts[0].msg.id, t.posts[1].msg.id);
});

test("call rejects with status and message on error", async () => {
  const t = load();
  const p = t.arcane.call("collections.put", {});
  t.send({ arcane: 1, id: t.posts[0].msg.id, error: { status: 409, message: "stale version" } });
  await assert.rejects(p, (err) => err.status === 409 && err.message === "stale version");
});

test("on dispatches by event name; unsubscribe; a throwing handler does not stop the next", () => {
  const t = load();
  const docs = [];
  const casts = [];
  t.arcane.on("module.document", () => { throw new Error("boom"); });
  const off = t.arcane.on("module.document", (d) => docs.push(d.id));
  t.arcane.on("module.broadcast", (d) => casts.push(d.payload));
  t.send({ arcane: 1, event: "module.document", data: { id: "a" } });
  t.send({ arcane: 1, event: "module.broadcast", data: { payload: 7 } });
  off();
  t.send({ arcane: 1, event: "module.document", data: { id: "b" } });
  assert.deepEqual(docs, ["a"]);
  assert.deepEqual(casts, [7]);
  assert.equal(t.errors.length, 2, "the throwing handler was reported, twice");
});
