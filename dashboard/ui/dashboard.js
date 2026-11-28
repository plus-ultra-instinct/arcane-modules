/*
 * Turn-metering dashboard: platform.turns drawn as hand-rolled SVG.
 * Re-polls every 60 s; the toggle switches between 48 h of hours and 30 d of days.
 */
(function () {
  "use strict";

  var SVG = "http://www.w3.org/2000/svg";
  var W = 600, H = 140, PAD = 18; // chart viewBox
  var WINDOWS = { hour: 48 * 3600000, day: 30 * 86400000 };
  var bucket = "day";
  var seq = 0; // drops a slow answer that a newer request overtook

  var $ = function (id) { return document.getElementById(id); };

  function svg(tag, attrs, parent) {
    var n = document.createElementNS(SVG, tag);
    Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(n);
    return n;
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function say(text, isError) {
    $("status").textContent = text || "";
    $("status").className = isError ? "status error" : "status";
  }

  function fmt(n, digits) {
    return Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: digits || 0 });
  }

  // One bar per bucket, scaled to the largest value; `overlay` draws a second
  // series inside the same slots (failed over turns).
  function bars(chart, buckets, value, cls, overlay, overlayCls) {
    chart.textContent = "";
    chart.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg("line", { x1: 0, y1: H - PAD, x2: W, y2: H - PAD, class: "axis" }, chart);
    var max = Math.max.apply(null, buckets.map(value).concat([0]));
    if (!buckets.length || max <= 0) {
      svg("text", { x: W / 2, y: H / 2, class: "empty", "text-anchor": "middle" }, chart).textContent = "no data";
      return;
    }
    var slot = W / buckets.length;
    var bw = Math.max(1, slot * 0.8);
    var y = function (v) { return (H - PAD) - (v / max) * (H - 2 * PAD); };
    buckets.forEach(function (b, i) {
      var x = i * slot + (slot - bw) / 2;
      var v = value(b);
      var r = svg("rect", { x: x, y: y(v), width: bw, height: (H - PAD) - y(v), class: cls }, chart);
      svg("title", {}, r).textContent = b.start + ": " + fmt(v, 1);
      if (overlay && overlay(b) > 0) {
        svg("rect", { x: x, y: y(overlay(b)), width: bw, height: (H - PAD) - y(overlay(b)), class: overlayCls }, chart);
      }
    });
    svg("text", { x: 2, y: PAD - 4, class: "label" }, chart).textContent = "max " + fmt(max, 1);
    svg("text", { x: 2, y: H - 4, class: "label" }, chart).textContent = label(buckets[0].start);
    svg("text", { x: W - 2, y: H - 4, class: "label", "text-anchor": "end" }, chart).textContent =
      label(buckets[buckets.length - 1].start);
  }

  function label(start) {
    return bucket === "hour" ? String(start).slice(5, 16).replace("T", " ") : String(start).slice(0, 10);
  }

  // p95 when the server has one, else the mean over measured turns.
  function duration(b) {
    if (b.duration_ms_p95 !== null && b.duration_ms_p95 !== undefined) return b.duration_ms_p95 / 1000;
    return b.measured ? b.duration_ms_total / b.measured / 1000 : 0;
  }

  function render(res) {
    var buckets = (res && res.buckets) || [];
    var sum = { turns: 0, failed: 0, cost: 0, input: 0, output: 0 };
    var models = {};
    buckets.forEach(function (b) {
      sum.turns += b.turns || 0;
      sum.failed += b.failed || 0;
      sum.cost += b.cost_usd || 0;
      sum.input += b.input_tokens || 0;
      sum.output += b.output_tokens || 0;
      (b.models || []).forEach(function (m) {
        var t = models[m.model] = models[m.model] || { turns: 0, cost: 0, tokens: 0 };
        t.turns += m.turns || 0;
        t.cost += m.cost_usd || 0;
        t.tokens += (m.input_tokens || 0) + (m.output_tokens || 0);
      });
    });

    var totals = $("totals");
    totals.textContent = "";
    [["turns", fmt(sum.turns)], ["failed", fmt(sum.failed)], ["cost", "$" + fmt(sum.cost, 2)],
      ["input tokens", fmt(sum.input)], ["output tokens", fmt(sum.output)]].forEach(function (p) {
      var box = el("div", "total");
      box.appendChild(el("strong", null, p[1]));
      box.appendChild(el("span", null, p[0]));
      totals.appendChild(box);
    });

    bars($("turns-chart"), buckets, function (b) { return b.turns || 0; }, "turns",
      function (b) { return b.failed || 0; }, "failed");
    var anyP95 = buckets.some(function (b) { return b.duration_ms_p95 !== null && b.duration_ms_p95 !== undefined; });
    $("dur-key").textContent = anyP95 ? "(p95 seconds; mean where no p95)" : "(mean seconds)";
    bars($("duration-chart"), buckets, duration, "duration");

    var list = $("models");
    list.textContent = "";
    var names = Object.keys(models).sort(function (a, b) { return models[b].turns - models[a].turns; });
    if (!names.length) list.appendChild(el("li", "empty", "No model usage in this window."));
    names.forEach(function (name) {
      var m = models[name];
      var li = el("li");
      li.appendChild(el("span", "name", name));
      li.appendChild(el("span", null, fmt(m.turns) + " turns · $" + fmt(m.cost, 2) + " · " + fmt(m.tokens) + " tokens"));
      list.appendChild(li);
    });
  }

  function load() {
    var mine = ++seq;
    var to = new Date();
    var from = new Date(to.getTime() - WINDOWS[bucket]);
    return arcane.call("platform.turns", { from: from.toISOString(), to: to.toISOString(), bucket: bucket })
      .then(function (res) {
        if (mine !== seq) return;
        render(res);
        say("updated " + to.toLocaleTimeString());
      }, function (err) {
        if (mine !== seq) return;
        say("platform.turns failed: " + (err.status ? err.status + " " : "") + err.message, true);
      });
  }

  function pick(next) {
    bucket = next;
    $("hour").setAttribute("aria-pressed", String(next === "hour"));
    $("day").setAttribute("aria-pressed", String(next === "day"));
    load();
  }

  $("hour").addEventListener("click", function () { pick("hour"); });
  $("day").addEventListener("click", function () { pick("day"); });

  arcane.connect().then(function () {
    load();
    setInterval(load, 60000);
  });
})();
