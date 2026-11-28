/*
 * The live milestone list both pm views draw from: load once, then follow
 * module.document frames. Classic script; needs arcane.js loaded first.
 */
(function () {
  "use strict";

  var COLLECTION = "milestones";
  var docs = {}; // id -> {id, version, data}
  var statusEl = null;

  // collections.query answers a list of documents. Accept a wrapped list too,
  // in case a host ever answers {documents: [...]}.
  function rows(result) {
    if (Array.isArray(result)) return result;
    return (result && (result.documents || result.items)) || [];
  }

  // Keep the newest version: a pushed frame may overtake the initial query.
  function upsert(doc) {
    var have = docs[doc.id];
    if (!have || doc.version >= have.version) docs[doc.id] = doc;
  }

  function say(text, isError) {
    if (!statusEl) statusEl = document.getElementById("status");
    if (!statusEl) return;
    statusEl.textContent = text || "";
    statusEl.className = isError ? "status error" : "status";
  }

  function sayError(prefix, err) {
    say(prefix + ": " + (err.status ? err.status + " " : "") + (err.message || err), true);
  }

  function list() {
    return Object.keys(docs).map(function (id) { return docs[id]; });
  }

  // connect -> subscribe -> query. `render` runs after the load and after
  // every pushed change.
  function start(render) {
    var ctx;
    arcane.on("module.document", function (d) {
      if (d.collection !== COLLECTION) return;
      if (d.deleted) delete docs[d.id];
      else upsert({ id: d.id, version: d.version, data: d.data });
      render();
    });
    return arcane.connect()
      .then(function (c) {
        ctx = c;
        return arcane.call("events.subscribe", { types: ["module.document"] });
      })
      .then(function () {
        return arcane.call("collections.query", { collection: COLLECTION, limit: 500 });
      })
      .then(function (result) {
        rows(result).forEach(upsert);
        render();
        return ctx;
      })
      .catch(function (err) {
        sayError("load failed", err);
        return ctx;
      });
  }

  // Write one milestone; on 409 re-read it so the view shows the truth.
  function put(id, data, version) {
    return arcane.call("collections.put", { collection: COLLECTION, id: id, data: data, version: version })
      .then(function (doc) {
        upsert(doc);
        say("");
        return doc;
      })
      .catch(function (err) {
        if (err.status !== 409 || version === 0) throw err;
        return arcane.call("collections.get", { collection: COLLECTION, id: id }).then(function (doc) {
          docs[doc.id] = doc;
          say("changed elsewhere; showing the latest", true);
          return doc;
        });
      });
  }

  // "2026-11-28" -> UTC milliseconds, so dates compare without a timezone shift.
  function dayMs(s) {
    var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
    return p ? Date.UTC(+p[1], p[2] - 1, +p[3]) : NaN;
  }

  window.pm = {
    STATUSES: ["planned", "active", "done", "blocked"],
    start: start,
    put: put,
    list: list,
    say: say,
    sayError: sayError,
    dayMs: dayMs,
  };
})();
