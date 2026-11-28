/* Milestones board: one column per status, a card per milestone. */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function statusSelect(value) {
    var s = el("select");
    pm.STATUSES.forEach(function (st) {
      var o = el("option", null, st);
      o.value = st;
      s.appendChild(o);
    });
    s.value = value;
    return s;
  }

  function card(doc) {
    var d = doc.data || {};
    var c = el("article", "card");
    c.dataset.id = doc.id;
    c.appendChild(el("h3", null, d.title));
    c.appendChild(el("p", "meta", (d.owner || "unowned") + " · due " + d.due));
    var s = statusSelect(d.status);
    s.setAttribute("aria-label", "Status of " + d.title);
    s.addEventListener("change", function () {
      var next = Object.assign({}, d, { status: s.value });
      pm.put(doc.id, next, doc.version).then(render, function (err) {
        pm.sayError("update failed", err);
        render();
      });
    });
    c.appendChild(s);
    return c;
  }

  function render() {
    var root = $("columns");
    root.textContent = "";
    var docs = pm.list().sort(function (a, b) {
      return String(a.data.due).localeCompare(String(b.data.due));
    });
    pm.STATUSES.forEach(function (st) {
      var col = el("section", "column " + st);
      var mine = docs.filter(function (doc) { return doc.data.status === st; });
      col.appendChild(el("h2", null, st + " (" + mine.length + ")"));
      mine.forEach(function (doc) { col.appendChild(card(doc)); });
      root.appendChild(col);
    });
  }

  // Ids must match ^[A-Za-z0-9_-]{1,128}$.
  function newId() {
    return "m-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }

  function add() {
    var data = {
      title: $("title").value.trim(),
      owner: $("owner").value.trim(),
      due: $("due").value,
      status: $("new-status").value,
    };
    if (!data.title || !data.owner || !data.due) {
      pm.say("title, owner and due date are required", true);
      return;
    }
    pm.put(newId(), data, 0).then(function () {
      $("title").value = "";
      render();
    }, function (err) { pm.sayError("create failed", err); });
  }

  var sel = $("new-status");
  pm.STATUSES.forEach(function (st) {
    var o = el("option", null, st);
    o.value = st;
    sel.appendChild(o);
  });
  $("add").addEventListener("click", add);
  $("title").addEventListener("keydown", function (e) { if (e.key === "Enter") add(); });

  render();
  pm.start(render).then(function (ctx) {
    if (ctx && ctx.user && !$("owner").value) $("owner").value = ctx.user.display_name || "";
  });
})();
