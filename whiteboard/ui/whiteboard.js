/*
 * Shared whiteboard. Live drawing rides realtime.broadcast; each finished
 * stroke is kept as one `strokes` document. Every coordinate, on the wire and
 * in storage, is on a logical 1600x1000 board; the canvases scale it to fit.
 *
 * Two canvases: `ink` holds strokes and is drawn incrementally (a full redraw
 * only on resize, delete, or a stroke whose stored points differ from what
 * the broadcasts showed); `overlay` holds remote cursors and is redrawn whole.
 */
(function () {
  "use strict";

  var BW = 1600, BH = 1000; // logical board
  var THROTTLE = 66; // ms between broadcasts: about 15/s, under the 20/s server limit
  var MAX_SEND = 400; // points per broadcast, keeps a payload well under 8 KiB
  var MAX_STROKE = 5000; // the schema's points.maxItems
  var CURSOR_TTL = 3000;
  var COLORS = ["#1a1a1a", "#e03131", "#2f9e44", "#1971c2", "#f08c00", "#ae3ec9"];
  var WIDTHS = [2, 4, 8, 16];
  var COLOR_RE = /^#[0-9a-fA-F]{6}$/;

  var $ = function (id) { return document.getElementById(id); };
  var stage = $("stage"), ink = $("ink"), over = $("overlay");
  var ictx = ink.getContext("2d"), octx = over.getContext("2d");

  var sid = Math.random().toString(36).slice(2, 10); // this view load; our broadcasts echo back
  var strokes = {}; // id -> {color, width, points, done}
  var order = []; // stroke ids in draw order, for full redraws
  var cursors = {}; // peer sid -> {x, y, label, color, at}
  var ready = false, held = []; // frames held until the stored strokes are drawn
  var color = COLORS[0], width = 4;
  var mine = null; // the stroke being drawn here
  var pending = []; // its points not broadcast yet
  var cursor = null; // our latest cursor, not broadcast yet
  var timer = 0, lastSent = 0, count = 0;

  function say(text, isError) {
    $("status").textContent = text || "";
    $("status").className = isError ? "status error" : "status";
  }

  function why(err) { return (err.status ? err.status + " " : "") + (err.message || err); }

  function rows(result) {
    if (Array.isArray(result)) return result;
    return (result && (result.documents || result.items)) || [];
  }

  var r1 = function (v) { return Math.round(v * 10) / 10; };
  function isPoint(p) { return Array.isArray(p) && p.length === 2 && isFinite(p[0]) && isFinite(p[1]); }

  // ---- drawing ----

  // Fit the board into the stage, aspect kept, backing store at device pixels.
  function layout() {
    var box = stage.getBoundingClientRect();
    var scale = Math.max(0.05, Math.min(box.width / BW, box.height / BH));
    var dpr = window.devicePixelRatio || 1;
    [ink, over].forEach(function (c) {
      c.style.width = BW * scale + "px";
      c.style.height = BH * scale + "px";
      c.width = Math.round(BW * scale * dpr);
      c.height = Math.round(BH * scale * dpr);
      c.getContext("2d").setTransform(c.width / BW, 0, 0, c.height / BH, 0, 0);
    });
    redraw();
    drawCursors();
  }

  // Draw st.points from index `from` on; a lone point draws a dot.
  function segment(st, from) {
    var p = st.points;
    if (!p.length) return;
    var i = Math.max(0, Math.min(from, p.length - 1));
    ictx.lineCap = ictx.lineJoin = "round";
    ictx.strokeStyle = st.color;
    ictx.lineWidth = st.width;
    ictx.beginPath();
    ictx.moveTo(p[i][0], p[i][1]);
    if (p.length === 1) ictx.lineTo(p[0][0] + 0.01, p[0][1]);
    for (var j = i + 1; j < p.length; j++) ictx.lineTo(p[j][0], p[j][1]);
    ictx.stroke();
  }

  function redraw() {
    ictx.clearRect(0, 0, BW, BH);
    order.forEach(function (id) { segment(strokes[id], 0); });
  }

  function add(id, st) {
    if (!strokes[id]) order.push(id);
    strokes[id] = st;
  }

  function drawCursors() {
    octx.clearRect(0, 0, BW, BH);
    var now = Date.now();
    Object.keys(cursors).forEach(function (k) {
      var c = cursors[k];
      if (now - c.at > CURSOR_TTL) { delete cursors[k]; return; }
      octx.fillStyle = c.color;
      octx.beginPath();
      octx.arc(c.x, c.y, 6, 0, Math.PI * 2);
      octx.fill();
      octx.font = "16px sans-serif";
      octx.fillText(c.label, c.x + 9, c.y - 9);
    });
  }

  // ---- incoming ----

  // A stored stroke: skip it when it is already drawn in full (ours, or
  // finished from broadcasts); redraw when broadcasts showed it incomplete.
  function stored(id, data) {
    if (!data || !Array.isArray(data.points)) return;
    var st = strokes[id];
    if (st && st.points.length === data.points.length) {
      st.done = true;
      return;
    }
    var full = { color: data.color, width: data.width, points: data.points.filter(isPoint), done: true };
    if (st) {
      strokes[id] = full;
      redraw();
      return;
    }
    add(id, full);
    segment(full, 0);
  }

  function onDocument(d) {
    if (d.collection !== "strokes") return;
    if (!d.deleted) return stored(d.id, d.data);
    if (!strokes[d.id]) return;
    delete strokes[d.id];
    order = order.filter(function (id) { return id !== d.id; });
    redraw();
  }

  function onBroadcast(d) {
    var p = d.payload || {};
    if (!p.sid || p.sid === sid) return; // our own echo
    var s = p.stroke;
    if (isPoint(p.cursor)) {
      cursors[p.sid] = {
        x: p.cursor[0], y: p.cursor[1], at: Date.now(),
        label: (d.from_user_id ? String(d.from_user_id).slice(0, 8) + " " : "") + String(p.sid).slice(0, 4),
        color: s && COLOR_RE.test(s.color) ? s.color : "#868e96",
      };
      drawCursors();
    }
    if (!s || typeof s.id !== "string") return;
    var st = strokes[s.id];
    if (st && st.done) return;
    if (!st) {
      st = { color: COLOR_RE.test(s.color) ? s.color : COLORS[0], width: Math.min(64, Math.max(1, +s.width || 4)), points: [], done: false };
      add(s.id, st);
    }
    var fresh = Array.isArray(s.points) ? s.points.filter(isPoint) : [];
    if (fresh.length) {
      var from = st.points.length - 1;
      st.points = st.points.concat(fresh);
      segment(st, from);
    }
    if (s.done) st.done = true;
  }

  // ---- outgoing ----

  function send(payload) {
    lastSent = Date.now();
    arcane.call("realtime.broadcast", { payload: payload }).catch(function (err) {
      if (err.status !== 429) say("broadcast failed: " + why(err), true); // 429 is expected under bursts
    });
  }

  // One combined broadcast per THROTTLE: the latest cursor plus new points.
  function schedule() {
    if (!timer) timer = setTimeout(flush, Math.max(0, THROTTLE - (Date.now() - lastSent)));
  }

  function flush() {
    timer = 0;
    var payload = { sid: sid };
    if (cursor) payload.cursor = cursor;
    if (mine && pending.length) {
      payload.stroke = { id: mine.id, color: mine.color, width: mine.width, points: pending.splice(0, MAX_SEND) };
    }
    cursor = null;
    if (payload.cursor || payload.stroke) send(payload);
    if (pending.length) schedule();
  }

  function begin(pt) {
    mine = { id: sid + "-" + ++count, color: color, width: width, points: [pt], done: false };
    add(mine.id, mine);
    pending = [pt];
    segment(mine, 0);
  }

  // The last points and done:true go out at once, ahead of the put, so a peer
  // usually finishes the stroke before its document arrives (and skips it).
  function finish() {
    if (!mine) return;
    var st = mine;
    mine = null;
    st.done = true;
    clearTimeout(timer);
    timer = 0;
    while (pending.length > MAX_SEND) {
      send({ sid: sid, stroke: { id: st.id, color: st.color, width: st.width, points: pending.splice(0, MAX_SEND) } });
    }
    var last = { sid: sid, stroke: { id: st.id, color: st.color, width: st.width, points: pending.splice(0), done: true } };
    if (cursor) last.cursor = cursor;
    cursor = null;
    send(last);
    arcane.call("collections.put", {
      collection: "strokes", id: st.id, version: 0,
      data: { points: st.points, color: st.color, width: st.width },
    }).catch(function (err) { say("save failed: " + why(err), true); });
  }

  function at(e) {
    var r = over.getBoundingClientRect();
    return [r1(((e.clientX - r.left) / r.width) * BW), r1(((e.clientY - r.top) / r.height) * BH)];
  }

  over.addEventListener("pointerdown", function (e) {
    if (e.button !== 0) return;
    e.preventDefault();
    over.setPointerCapture(e.pointerId);
    cursor = at(e);
    begin(cursor);
    schedule();
  });

  over.addEventListener("pointermove", function (e) {
    var pt = at(e);
    cursor = pt;
    if (mine) {
      var last = mine.points[mine.points.length - 1];
      if (Math.abs(pt[0] - last[0]) + Math.abs(pt[1] - last[1]) >= 1) {
        mine.points.push(pt);
        pending.push(pt);
        segment(mine, mine.points.length - 2);
        if (mine.points.length >= MAX_STROKE) { finish(); begin(pt); }
      }
    }
    schedule();
  });

  over.addEventListener("pointerup", finish);
  over.addEventListener("pointercancel", finish);

  // ---- toolbar ----

  COLORS.forEach(function (c) {
    var b = document.createElement("button");
    b.type = "button";
    b.style.background = c; // CSSOM, allowed under the CSP; a style attribute is not
    b.setAttribute("aria-label", "Colour " + c);
    b.setAttribute("aria-pressed", String(c === color));
    b.addEventListener("click", function () {
      color = c;
      Array.prototype.forEach.call($("palette").children, function (x) {
        x.setAttribute("aria-pressed", String(x === b));
      });
    });
    $("palette").appendChild(b);
  });
  WIDTHS.forEach(function (w) {
    var o = document.createElement("option");
    o.value = String(w);
    o.textContent = w + " px";
    $("width").appendChild(o);
  });
  $("width").value = String(width);
  $("width").addEventListener("change", function () { width = +$("width").value; });

  // ---- start: connect, subscribe, draw what is stored, then go live ----

  // Every stored stroke, a page of 500 at a time until next is null. A bare
  // list is an older platform that does not page: its single, final page.
  function replay(after) {
    var q = { collection: "strokes", limit: 500, page: true };
    if (after) q.after = after;
    return arcane.call("collections.query", q).then(function (result) {
      rows(result).forEach(function (doc) { stored(doc.id, doc.data); });
      if (!Array.isArray(result) && result && result.next) return replay(result.next);
    });
  }

  window.addEventListener("resize", layout);
  setInterval(drawCursors, 1000);
  layout();

  arcane.on("module.document", function (d) { if (ready) onDocument(d); else held.push([onDocument, d]); });
  arcane.on("module.broadcast", function (d) { if (ready) onBroadcast(d); else held.push([onBroadcast, d]); });

  arcane.connect()
    .then(function () {
      return arcane.call("events.subscribe", { types: ["module.document", "module.broadcast"] });
    })
    .then(function () { return replay(); })
    .catch(function (err) { say("load failed: " + why(err), true); })
    .then(function () {
      ready = true;
      held.forEach(function (h) { h[0](h[1]); });
      held = [];
    });
})();
