// node --test: the whiteboard replays every stored stroke on load, page by
// page, loaded into a vm with a fake DOM and a fake arcane.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "whiteboard", "ui", "whiteboard.js"), "utf8");
const MANIFEST = fs.readFileSync(path.join(__dirname, "..", "whiteboard", "module.toml"), "utf8");

// Load the board with `query` answering each collections.query call; resolves
// once the load chain has settled.
async function load(query) {
  const drawn = { strokes: 0 };
  // Any 2d context call is a no-op, except stroke(), which segment() ends with
  // once per stroke it draws.
  const ctx = new Proxy({}, {
    get: (t, k) => (k === "stroke" ? () => drawn.strokes++ : k in t ? t[k] : () => {}),
    set: (t, k, v) => ((t[k] = v), true),
  });
  const element = () => ({
    style: {}, children: [], value: "", textContent: "", className: "",
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 500 }),
    addEventListener() {}, setAttribute() {}, setPointerCapture() {},
    appendChild(c) { this.children.push(c); },
  });
  const els = { status: element() };
  const queries = [];
  const arcane = {
    on() {},
    connect: () => Promise.resolve({}),
    call(method, params) {
      if (method !== "collections.query") return Promise.resolve({});
      queries.push(JSON.parse(JSON.stringify(params)));
      return Promise.resolve(query(params));
    },
  };
  vm.runInNewContext(SRC, {
    arcane,
    window: { addEventListener() {}, devicePixelRatio: 1 },
    document: { getElementById: (id) => (els[id] = els[id] || element()), createElement: element },
    setInterval: () => 0, setTimeout: () => 0, clearTimeout() {},
  });
  await new Promise((r) => setImmediate(r));
  return { drawn, queries, status: els.status.textContent };
}

const stroke = (id) => ({ id, data: { points: [[1, 2], [3, 4]], color: "#1a1a1a", width: 4 } });

test("the board view opens in the rail, not the canvas", () => {
  const viewsBlock = MANIFEST.slice(MANIFEST.indexOf('[[views]]'));
  const slot = viewsBlock.match(/^\s*slot\s*=\s*"([^"]+)"/m);
  assert.equal(slot[1], "rail");
});

test("pages through every stored stroke until next is null", async () => {
  const pages = {
    "": { documents: [stroke("s1"), stroke("s2")], next: "c1" },
    c1: { documents: [stroke("s3"), stroke("s4")], next: "c2" },
    c2: { documents: [stroke("s5")], next: null },
  };
  const t = await load((q) => pages[q.after || ""]);
  assert.deepEqual(t.queries, [
    { collection: "strokes", limit: 500, page: true },
    { collection: "strokes", limit: 500, page: true, after: "c1" },
    { collection: "strokes", limit: 500, page: true, after: "c2" },
  ]);
  assert.equal(t.drawn.strokes, 5);
  assert.equal(t.status, "", "a full replay says nothing");
});

test("a bare list from an older platform is the single, final page", async () => {
  const t = await load(() => Array.from({ length: 500 }, (_, i) => stroke("s" + i)));
  assert.equal(t.queries.length, 1);
  assert.equal(t.drawn.strokes, 500);
  assert.equal(t.status, "", "no first-500 notice");
});
