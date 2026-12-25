# arcane-modules

Reference ARCANE modules (`pm`, `dashboard`, `whiteboard`) and the bridge SDK.

A module adds views to an ARCANE Project: sandboxed HTML pages the web app
mounts in a slot, which may keep data in their own collections, react to live
changes, and give the Project's agents instructions. It is a plain directory
with a `module.toml` at its root. Nothing is built: the install copies the
directory as it is.

The authority on every contract below is the Contracts section of
[issue-tracker#755](https://github.com/plus-ultra-instinct/issue-tracker/issues/755).
This page is a summary for module authors.

## Layout

```
sdk/arcane.js        the bridge SDK (canonical copy)
pm/                  milestones: a board and a timeline (rail)
dashboard/           turn metering charts (rail)
whiteboard/          shared live drawing board (rail)
sdk/*.test.js test/  checks, run by `just test`; not part of any bundle
```

One module directory:

```
<module>/
  module.toml        the manifest
  AGENTS.md          instructions for the Project's agents (8 KiB max)
  schemas/*.json     one JSON Schema per collection
  ui/arcane.js       a byte-identical copy of sdk/arcane.js
  ui/*.html|js|css   the views
```

A bundle holds at most 1,000 files and 10 MiB. Symlinks are not followed, so
copy files rather than link them.

## module.toml

Unknown keys are refused. Every path is relative to the module directory.

| key | rule |
|---|---|
| `name` | `^[a-z][a-z0-9-]{0,39}$` |
| `version` | required, non-empty |
| `description` | required, 500 characters max |
| `agent_instructions` | bundle path of the agent text, 8 KiB max |
| `permissions` | list from the vocabulary below, no duplicates |
| `[[collections]]` | `name` (`^[a-z][a-z0-9_]{0,39}$`), `description`, `schema` (bundle path) |
| `[[views]]` | `id` (`^[a-z][a-z0-9-]{0,39}$`), `slot`, `title`, `entry` (bundle path), optional `replaces` |
| `[layout]`, `[theme]` | optional; the reference modules declare neither |

Permissions:

| permission | grants |
|---|---|
| `collections:read` | `collections.query`, `collections.get` |
| `collections:write` | `collections.put`, `collections.delete` |
| `realtime` | `events.subscribe`, `realtime.broadcast` |
| `platform:turns` | `platform.turns` |
| `network:<host>` | names one host, as a lowercase DNS name (not used here) |

Slots: `top-bar`, `rail`, `canvas`, `env-section`, `composer-action`. A `rail`
view gets its own left-rail tab; a `canvas` view replaces the platform's
Environments screen, so only a module that means to take over that screen
should declare it.

Collection documents are validated against their JSON Schema (draft 2020-12).
Formats are not asserted, so enforce a shape with `pattern`, as
`pm/schemas/milestone.json` does for `due`. Document ids match
`^[A-Za-z0-9_-]{1,128}$`.

## The sandbox

A view loads as `<iframe sandbox="allow-scripts">` from the platform's asset
route. Its origin is `null` and its CSP is:

```
sandbox allow-scripts; default-src 'none'; script-src <assets>; style-src <assets>;
img-src <assets>; font-src <assets>; connect-src 'none'; base-uri 'none';
form-action 'none'; frame-ancestors <web app>
```

What follows from it:

- **Classic scripts only.** Module scripts (`type="module"`, `import`) are
  fetched in CORS mode, and the asset route sends no CORS header to a `null`
  origin, so they never load. Use `<script src="arcane.js"></script>` and then
  your own `<script src="view.js"></script>`.
- **No inline code or style.** No inline `<script>` body, no `<style>`, no
  `style="..."`, no `on*=` attributes, no `eval` or string timers. Put CSS in a
  `.css` file. Setting styles through the CSSOM works (`el.style.width = ...`,
  `style.setProperty('--x', v)`).
- **No network.** No `fetch`, XHR, WebSocket or EventSource, no CDN, no web
  fonts. Everything goes through the SDK.
- **No forms, no storage.** Without `allow-forms` a form submit is blocked
  before any handler runs: use a button with a click handler. A `null` origin
  has no `localStorage` and no cookies.
- Draw charts with SVG (`document.createElementNS`) or a `<canvas>`.

## The SDK

Copy `sdk/arcane.js` into your `ui/` directory unchanged (`just test` checks
the reference copies). It defines `window.arcane`:

```js
arcane.connect().then(function (ctx) {
  // ctx: {installId, projectId, viewId, slot, envId, user, theme}
  // The host's theme tokens are already set as CSS custom properties.
  // They follow the host's theme while the view is open.
  arcane.on("module.document", function (d) { /* d.collection, d.id, d.version, d.deleted, d.data */ });
  arcane.on("module.broadcast", function (d) { /* d.payload, d.from_user_id */ });
  return arcane.call("events.subscribe", { types: ["module.document", "module.broadcast"] });
}).then(function () {
  return arcane.call("collections.query", { collection: "notes", limit: 500 });
}).then(function (docs) { /* [{id, version, data, created_at, updated_at}] */ });
```

When the host's theme changes, the SDK sets the new tokens, so CSS that uses
`var()` follows with no code. A module that keeps a colour itself (a `<canvas>`)
reads it again on the `theme` event, which arrives after the tokens are set:
`arcane.on("theme", function (d) { /* d.theme: {"--name": "value"} */ });`.
`ctx.theme` holds the newest tokens.

`call` rejects with an `Error` carrying `.status` and `.message`. A view gets
no pushed frames until it calls `events.subscribe`, once per load.

| method | params | notes |
|---|---|---|
| `collections.query` | `collection`, `where` (field equality), `order` (`field` or `field:desc`), `limit` (100, max 500), `page`, `after` | answers a list of documents; with `page: true` or an `after` cursor, `{documents, next}`, where `next` is the `after` for the following page and null on the last |
| `collections.get` | `collection`, `id` | |
| `collections.put` | `collection`, `id`, `data`, `version` | `version` 0 creates (409 if the id exists); the current version updates; a stale one is 409 |
| `collections.delete` | `collection`, `id`, `version` | |
| `platform.turns` | `from`, `to` (RFC 3339), `bucket` (`hour` or `day`) | 7-day default window, 90 days max |
| `events.subscribe` | `types` | 403 without `realtime` |
| `realtime.broadcast` | `payload` | 8 KiB max; 20/s per user per install (429 past it); echoes back to the sender |

Agents reach the same collections with `module_read` and `module_write`, which
follow the same version rules. `AGENTS.md` tells them what to do with them.

## The reference modules

- **pm**: `milestones` collection; a board (a column per status, create and
  change status) and a timeline. It declares `realtime` as well as the two
  collection permissions, because the board follows agent writes live and
  `events.subscribe` answers 403 without it.
- **dashboard**: `platform:turns` only. Turns, failures, duration, cost, tokens
  and a per-model breakdown, by hour (48 h) or day (30 d), re-read every 60 s.
- **whiteboard**: `strokes` collection plus `realtime`. Opens as its own
  rail tab. Live strokes and cursors are broadcast about 15 times a second;
  each finished stroke is stored as one document and replayed on load, page by
  page until every stroke is drawn.

## Install

In the web app: Project, **Modules** tab, then:

- repo `plus-ultra-instinct/arcane-modules`
- ref: a commit or a tag
- path: `pm`, `dashboard` or `whiteboard`
- approve exactly the permissions the manifest lists

Over REST: `POST /v1/projects/{id}/modules/preview`, then
`POST /v1/projects/{id}/modules`, each with
`{"repo", "ref", "path", "permissions"}`.

## Checks

```
just lint   # node --check on every script, git whitespace check
just test   # SDK behaviour, bundle caps, SDK copies, manifest paths, CSP-forbidden constructs
```

Node 22, no dependencies.
