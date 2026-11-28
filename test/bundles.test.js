// node --test: every module directory stays installable and CSP-clean.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const MODULES = ["pm", "dashboard", "whiteboard"];
const SDK = fs.readFileSync(path.join(ROOT, "sdk", "arcane.js"));

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    assert.ok(!e.isSymbolicLink(), `${p} is a symlink; installs do not follow them`);
    return e.isDirectory() ? walk(p) : [p];
  });
}

// Every bundle path a manifest names: agent_instructions, schema, entry.
function manifestPaths(toml) {
  return [...toml.matchAll(/^\s*(agent_instructions|schema|entry)\s*=\s*"([^"]+)"/gm)].map((m) => m[2]);
}

const HTML_FORBIDDEN = [
  [/<script\b[^>]*>\s*[^<\s]/i, "inline <script> body"],
  [/<script\b(?![^>]*\bsrc=)[^>]*>/i, "<script> without src"],
  [/<style/i, "<style>"],
  [/\sstyle\s*=/i, "style attribute"],
  [/\son[a-z]+\s*=/i, "on* handler attribute"],
  [/type\s*=\s*["']?module/i, 'type="module"'],
  [/<form\b/i, "<form> (blocked by the sandbox without allow-forms)"],
  [/(src|href)\s*=\s*["']?(https?:)?\/\//i, "absolute URL"],
];
const JS_FORBIDDEN = [
  [/\bfetch\(/, "fetch("],
  [/XMLHttpRequest/, "XMLHttpRequest"],
  [/WebSocket/, "WebSocket"],
  [/EventSource/, "EventSource"],
  [/\beval\(/, "eval("],
  [/new Function/, "new Function"],
  [/^\s*import\s|\bimport\(/m, "import"],
  [/localStorage|sessionStorage|document\.cookie/, "storage (null origin)"],
  [/setAttribute\(\s*["']style/, "setAttribute('style')"],
  [/set(Timeout|Interval)\(\s*["'`]/, "string timer"],
];
const CSS_FORBIDDEN = [[/@import|@font-face|url\(/i, "external CSS resource"]];

for (const mod of MODULES) {
  const dir = path.join(ROOT, mod);

  test(`${mod}: under the install caps`, () => {
    const files = walk(dir);
    const bytes = files.reduce((n, f) => n + fs.statSync(f).size, 0);
    assert.ok(files.length < 1000, `${files.length} files`);
    assert.ok(bytes < 10 * 1024 * 1024, `${bytes} bytes`);
  });

  test(`${mod}: ui/arcane.js is the SDK, byte for byte`, () => {
    assert.ok(fs.readFileSync(path.join(dir, "ui", "arcane.js")).equals(SDK));
  });

  test(`${mod}: every manifest path exists; AGENTS.md <= 8 KiB`, () => {
    const toml = fs.readFileSync(path.join(dir, "module.toml"), "utf8");
    assert.match(toml, new RegExp(`^name = "${mod}"$`, "m"));
    const paths = manifestPaths(toml);
    assert.ok(paths.includes("AGENTS.md"));
    for (const p of paths) assert.ok(fs.existsSync(path.join(dir, p)), `${p} missing`);
    assert.ok(fs.statSync(path.join(dir, "AGENTS.md")).size <= 8192);
    assert.doesNotMatch(toml, /^\s*(replaces|\[layout\]|\[theme\])/m);
  });

  test(`${mod}: schemas parse as draft 2020-12 JSON`, () => {
    const schemas = path.join(dir, "schemas");
    if (!fs.existsSync(schemas)) return;
    for (const f of fs.readdirSync(schemas)) {
      const s = JSON.parse(fs.readFileSync(path.join(schemas, f), "utf8"));
      assert.equal(s.$schema, "https://json-schema.org/draft/2020-12/schema", f);
      assert.equal(s.additionalProperties, false, f);
    }
  });

  test(`${mod}: ui files hold nothing the module CSP refuses`, () => {
    for (const f of walk(path.join(dir, "ui"))) {
      const src = fs.readFileSync(f, "utf8");
      const rules = { ".html": HTML_FORBIDDEN, ".js": JS_FORBIDDEN, ".css": CSS_FORBIDDEN }[path.extname(f)] || [];
      for (const [re, what] of rules) assert.doesNotMatch(src, re, `${path.relative(ROOT, f)}: ${what}`);
    }
  });
}
