// Browser side of the SiteSpring server. It offers api.js the same calls it already makes (sign-in, table queries and file
// storage), sent to this site's /api. This file decides nothing about what anyone may see or change: the server applies
// every rule, so a changed or hand-made request in the browser gets the same refusal.
(function () {
  "use strict";
  var SESSION_KEY = "sitespring-session";

  function loadStored() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (e) { return null; }
  }
  function saveStored(session) {
    try {
      if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      else localStorage.removeItem(SESSION_KEY);
    } catch (e) { /* storage blocked: the sign-in lasts only until this page is closed */ }
  }
  var NETWORK_FAILURE = { message: "Could not reach the server. Check your connection, then try again." };

  function createClient(url) {
    var base = String(url || "/api").replace(/\/+$/, "");
    var session = null;
    var listeners = [];

    function authHeaders() {
      var h = {};
      if (session && session.access_token) h.Authorization = "Bearer " + session.access_token;
      return h;
    }

    async function post(path, body) {
      var res;
      try {
        res = await fetch(base + path, {
          method: "POST",
          headers: Object.assign({ "Content-Type": "application/json" }, authHeaders()),
          body: JSON.stringify(body || {}),
          cache: "no-store",
          credentials: "same-origin",
        });
      } catch (e) {
        return { data: null, error: NETWORK_FAILURE };
      }
      var out = null;
      try { out = await res.json(); } catch (e) { out = null; }
      if (!out) return { data: null, error: { message: "The server sent an unexpected reply (" + res.status + ")." } };
      return { data: out.data === undefined ? null : out.data, error: out.error || null };
    }

    function publish(event, next) {
      session = next || null;
      saveStored(session);
      listeners.slice().forEach(function (cb) {
        try { cb(event, session); } catch (e) { console.error(e); }
      });
    }

    // Restores the browser's saved sign-in, after the server confirms it is still valid.
    var ready = (async function () {
      var stored = loadStored();
      if (!stored || !stored.access_token) return;
      session = stored;
      var r = await post("/auth/user", {});
      if (r.error || !r.data || !r.data.user) {
        session = null;
        saveStored(null);
        return;
      }
      session = { access_token: stored.access_token, expires_at: stored.expires_at, user: r.data.user };
      saveStored(session);
    })();

    var auth = {
      getSession: async function () {
        await ready;
        return { data: { session: session }, error: null };
      },
      onAuthStateChange: function (cb) {
        listeners.push(cb);
        ready.then(function () { cb("INITIAL_SESSION", session); });
        return {
          data: {
            subscription: {
              unsubscribe: function () { listeners = listeners.filter(function (f) { return f !== cb; }); },
            },
          },
        };
      },
      signInWithPassword: async function (c) {
        var r = await post("/auth/token", { email: c.email, password: c.password });
        if (r.error) return { data: { user: null, session: null }, error: r.error };
        publish("SIGNED_IN", r.data.session);
        return { data: { user: session.user, session: session }, error: null };
      },
      signUp: async function (c) {
        var meta = (c.options && c.options.data) || {};
        var r = await post("/auth/signup", { email: c.email, password: c.password, full_name: meta.full_name || "" });
        if (r.error) return { data: { user: null, session: null }, error: r.error };
        if (r.data.session) publish("SIGNED_IN", r.data.session);
        return { data: { user: r.data.user, session: r.data.session || null }, error: null };
      },
      signOut: async function () {
        await post("/auth/logout", {}); // this browser signs out even if the server cannot be reached
        publish("SIGNED_OUT", null);
        return { error: null };
      },
      resetPasswordForEmail: async function (email) {
        var r = await post("/auth/reset", { email: email });
        return { data: null, error: r.error || { message: "Password reset by email is not set up on this server." } };
      },
      updateUser: async function (c) {
        var r = await post("/auth/password", { password: c.password });
        if (r.error) return { data: { user: null }, error: r.error };
        publish("USER_UPDATED", session);
        return { data: { user: session.user }, error: null };
      },
    };

    // Table queries. The builder collects the same chain api.js writes, then sends it once when it is awaited.
    function Query(table) {
      this.table = table;
      this.q = { op: "select", select: "*", filters: [], order: null, mode: "many", ret: false, payload: null };
    }
    Query.prototype.select = function (cols) { this.q.ret = true; this.q.select = cols || "*"; return this; };
    Query.prototype.insert = function (rows) { this.q.op = "insert"; this.q.payload = rows; return this; };
    Query.prototype.update = function (patch) { this.q.op = "update"; this.q.payload = patch; return this; };
    Query.prototype["delete"] = function () { this.q.op = "delete"; return this; };
    Query.prototype.eq = function (col, value) { this.q.filters.push([col, value === undefined ? null : value]); return this; };
    Query.prototype.order = function (col, opts) { this.q.order = { column: col, ascending: !(opts && opts.ascending === false) }; return this; };
    Query.prototype.maybeSingle = function () { this.q.mode = "maybe"; return this; };
    Query.prototype.single = function () { this.q.mode = "one"; return this; };
    Query.prototype.then = function (resolve, reject) {
      return post("/rest/" + encodeURIComponent(this.table), this.q).then(resolve, reject);
    };

    var storage = {
      from: function () {
        return {
          upload: async function (path, file, opts) {
            var type = (opts && opts.contentType) || file.type || "application/octet-stream";
            var res;
            try {
              res = await fetch(base + "/storage/upload?path=" + encodeURIComponent(path), {
                method: "POST",
                headers: Object.assign({ "Content-Type": type }, authHeaders()),
                body: file,
                cache: "no-store",
              });
            } catch (e) {
              return { data: null, error: NETWORK_FAILURE };
            }
            var out = null;
            try { out = await res.json(); } catch (e) { out = null; }
            if (!out) return { data: null, error: { message: "The server sent an unexpected reply (" + res.status + ")." } };
            return { data: out.data || null, error: out.error || null };
          },
          remove: function (paths) {
            return post("/storage/remove", { paths: paths });
          },
          createSignedUrl: async function (path, expiresIn, opts) {
            var r = await post("/storage/sign", { path: path, expiresIn: expiresIn, download: opts && opts.download });
            if (r.error) return { data: null, error: r.error };
            return { data: { signedUrl: new URL(r.data.signedUrl, location.href).href }, error: null };
          },
        };
      },
    };

    return {
      auth: auth,
      from: function (table) { return new Query(table); },
      storage: storage,
    };
  }

  window.__spHttpClient = { createClient: createClient };
})();
