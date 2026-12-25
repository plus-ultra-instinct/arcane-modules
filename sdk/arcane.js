/*
 * arcane.js: the bridge SDK for an ARCANE module view.
 *
 * A view runs in a sandboxed iframe with an opaque (null) origin and no
 * network access (connect-src 'none'). Everything it needs goes through its
 * host over window.postMessage. This file wraps that channel in three calls:
 *
 *   arcane.connect()              -> Promise of the init context
 *   arcane.call(method, params)   -> Promise of the host's result
 *   arcane.on(event, handler)     -> unsubscribe function
 *
 * Load it as a CLASSIC script before your own (ES modules cannot load in a
 * null-origin frame): <script src="arcane.js"></script>
 * Copy this file byte for byte into your module's ui/ directory.
 */
(function (window) {
  "use strict";

  var ARCANE = 1;
  var current = null; // what connect() answers, from the moment the host has posted init
  var waiting = []; // resolvers of connect() calls made before init arrived
  var connected = null; // the one promise connect() always returns
  var pending = {}; // call id -> {resolve, reject}
  var handlers = {}; // event name -> array of handlers
  var prefix = Math.random().toString(36).slice(2, 10);
  var counter = 0;

  function context(d) {
    return {
      installId: d.install_id,
      projectId: d.project_id,
      viewId: d.view_id,
      slot: d.slot,
      envId: d.env_id,
      user: d.user,
      theme: d.theme || {},
    };
  }

  // Theme tokens are CSS custom properties; set through the CSSOM, which the
  // module CSP allows (unlike a style attribute or an inline <style>).
  function applyTheme(theme) {
    var root = window.document && window.document.documentElement;
    if (!root || !theme) return;
    Object.keys(theme).forEach(function (key) {
      if (key.indexOf("--") === 0) root.style.setProperty(key, String(theme[key]));
    });
  }

  function dispatch(event, data) {
    (handlers[event] || []).slice().forEach(function (fn) {
      try {
        fn(data);
      } catch (err) {
        // One broken handler must not starve the others.
        if (window.console) window.console.error("arcane: handler for " + event + " threw", err);
      }
    });
  }

  // Registered as soon as this script runs: the host posts init exactly once,
  // on the iframe's load event, so it is buffered for a later connect().
  window.addEventListener("message", function (e) {
    if (e.source !== window.parent) return;
    var msg = e.data;
    if (!msg || msg.arcane !== ARCANE) return;

    if (msg.event === "init") {
      if (current) return;
      current = context(msg.data || {});
      applyTheme(current.theme);
      waiting.forEach(function (resolve) { resolve(current); });
      waiting = [];
      return;
    }
    // Applied here so that a view follows the host's theme without a handler,
    // and before the handlers, so that they can read the new values.
    if (msg.event === "theme") {
      var theme = msg.data && msg.data.theme;
      if (theme && typeof theme === "object") {
        applyTheme(theme);
        // Updated in place: connect() hands out this one object every time.
        if (current) current.theme = theme;
      }
    }
    if (msg.event) {
      dispatch(msg.event, msg.data);
      return;
    }
    var p = msg.id !== undefined && pending[msg.id];
    if (!p) return; // a reply to nobody we know
    delete pending[msg.id];
    if (msg.error) {
      var err = new Error(msg.error.message || "bridge error");
      err.status = msg.error.status;
      p.reject(err);
    } else {
      p.resolve(msg.result);
    }
  });

  function connect() {
    if (!connected) {
      connected = new Promise(function (resolve) {
        if (current) resolve(current);
        else waiting.push(resolve);
      });
    }
    return connected;
  }

  function call(method, params) {
    var id = prefix + "-" + ++counter;
    return new Promise(function (resolve, reject) {
      pending[id] = { resolve: resolve, reject: reject };
      window.parent.postMessage({ arcane: ARCANE, id: id, method: method, params: params || {} }, "*");
    });
  }

  function on(event, handler) {
    (handlers[event] = handlers[event] || []).push(handler);
    return function () {
      var list = handlers[event] || [];
      var i = list.indexOf(handler);
      if (i >= 0) list.splice(i, 1);
    };
  }

  window.arcane = { connect: connect, call: call, on: on };
})(window);
