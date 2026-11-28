/*
 * Milestone timeline: one row per milestone, its bar running from the start
 * of the range to its due date. Widths are set through the CSSOM
 * (el.style.width), which the module CSP allows; style attributes it does not.
 */
(function () {
  "use strict";

  var DAY = 86400000;
  var $ = function (id) { return document.getElementById(id); };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function iso(ms) { return new Date(ms).toISOString().slice(0, 10); }

  function render() {
    var root = $("rows");
    root.textContent = "";
    var docs = pm.list()
      .filter(function (doc) { return !isNaN(pm.dayMs(doc.data.due)); })
      .sort(function (a, b) { return pm.dayMs(a.data.due) - pm.dayMs(b.data.due); });
    $("lo").textContent = $("hi").textContent = "";
    if (!docs.length) {
      root.appendChild(el("p", "empty", "No milestones yet."));
      return;
    }

    // The range covers every due date and today, padded a day each side.
    var now = new Date();
    var today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    var lo = Math.min(today, pm.dayMs(docs[0].data.due)) - DAY;
    var hi = Math.max(today, pm.dayMs(docs[docs.length - 1].data.due)) + DAY;
    var pct = function (ms) { return ((ms - lo) / (hi - lo)) * 100 + "%"; };
    $("lo").textContent = iso(lo);
    $("hi").textContent = iso(hi);

    docs.forEach(function (doc) {
      var d = doc.data;
      var row = el("div", "row");
      row.dataset.id = doc.id;
      row.appendChild(el("span", "label", d.title));
      var track = el("div", "track");
      var bar = el("div", "bar " + d.status);
      bar.style.width = pct(pm.dayMs(d.due));
      bar.title = d.title + " · " + d.status + " · due " + d.due + " · " + d.owner;
      track.appendChild(bar);
      var mark = el("div", "today");
      mark.style.left = pct(today);
      track.appendChild(mark);
      row.appendChild(track);
      row.appendChild(el("span", "due", d.due));
      root.appendChild(row);
    });
  }

  render();
  pm.start(render);
})();
