// SiteSpring DEMO MODE: sample data only, kept in this browser's localStorage.
// On the public demo this file stands in for the database library. It makes no network requests for "demo:" addresses.
// Any other address is handed to the real SiteSpring server client (app/js/backend/http-client.js), never to a third party.
// Demo sign-ins (not real accounts):
//   client@demo.test / demo-client-1      founder@demo.test / demo-founder-1
(function () {
  "use strict";
  var KEY = "sitespring-demo-v1";
  var FOUNDER_ID = "11111111-1111-4111-8111-111111111111";
  var CLIENT_ID = "22222222-2222-4222-8222-222222222222";
  var STATUSES = ["pending", "active", "review", "completed", "on_hold", "cancelled"];
  var GUARDED = ["owner_user_id", "client_id", "status", "price", "service_key", "service_type"];
  var MAX_BYTES = 52428800; // same 50 MiB row limit as supabase/migrations/20261215000000_video_media.sql

  function uuid() {
    return crypto.randomUUID ? crypto.randomUUID() : "00000000-0000-4000-8000-" + String(Date.now()).slice(-12).padStart(12, "0");
  }
  function now() { return new Date().toISOString(); }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function err(message, code) { return { message: message, code: code || "" }; }
  function publicUser(u) {
    return { id: u.id, email: u.email, app_metadata: u.app_metadata, user_metadata: u.user_metadata, aud: "authenticated" };
  }

  var db;
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch (e) { db = null; }
  if (!db || !db.users) {
    db = {
      users: {
        "founder@demo.test": { id: FOUNDER_ID, email: "founder@demo.test", password: "demo-founder-1", app_metadata: { role: "admin" }, user_metadata: { full_name: "Demo Founder" } },
        "client@demo.test": { id: CLIENT_ID, email: "client@demo.test", password: "demo-client-1", app_metadata: {}, user_metadata: { full_name: "Demo Client" } },
      },
      session: null, clients: [], projects: [], project_files: [], service_requests: [], objects: {},
    };
  }
  db.service_requests = db.service_requests || [];
  function persist() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* storage full or blocked: keep working in memory */ } }

  function me() { return db.session && db.session.user; }
  function isAdmin() { var u = me(); return !!(u && u.app_metadata && u.app_metadata.role === "admin"); }
  function visible(table) {
    var u = me();
    if (!u) return [];
    var rows = db[table] || [];
    if (isAdmin()) return rows;
    if (table === "clients") return rows.filter(function (r) { return r.user_id === u.id; });
    return rows.filter(function (r) { return r.owner_user_id === u.id; });
  }

  function checkInsert(table, row) {
    var u = me();
    if (table === "service_requests") return null; // the public contact form; the demo keeps it in this browser only
    if (!u) return err("new row violates row-level security policy", "42501");
    if (table === "clients" && row.user_id !== u.id) return err('new row violates row-level security policy for table "clients"', "42501");
    if (table === "projects") {
      if (row.owner_user_id !== u.id || row.client_id != null || row.status !== "pending" || Number(row.price || 0) !== 0) {
        return err('new row violates row-level security policy for table "projects"', "42501");
      }
      if (!row.project_name || row.project_name.length > 200) return err("invalid project name", "23514");
    }
    if (table === "project_files") {
      if (row.owner_user_id !== u.id && !isAdmin()) return err('new row violates row-level security policy for table "project_files"', "42501");
      var project = visible("projects").filter(function (p) { return p.id === row.project_id; })[0];
      if (!project) return err('insert or update on table "project_files" violates foreign key constraint', "23503");
      if (!(row.size_bytes >= 0 && row.size_bytes <= MAX_BYTES)) return err('new row violates check constraint "project_files_size_bytes_check"', "23514");
      if (!row.name || row.name.length > 180) return err('new row violates check constraint "project_files_name_check"', "23514");
      if (db.project_files.some(function (f) { return f.storage_path === row.storage_path; })) return err("duplicate key value violates unique constraint", "23505");
    }
    return null;
  }

  function checkUpdate(table, current, patch) {
    if (table !== "projects" || isAdmin()) return null;
    for (var i = 0; i < GUARDED.length; i++) {
      var k = GUARDED[i];
      if (k in patch && JSON.stringify(patch[k] == null ? null : patch[k]) !== JSON.stringify(current[k] == null ? null : current[k])) {
        return err("Only the Founder can change this project's client, status, price or service.", "42501");
      }
    }
    return null;
  }

  function finish(rows, mode) {
    if (mode === "one") return rows.length ? { data: rows[0], error: null } : { data: null, error: err("JSON object requested, multiple (or no) rows returned", "PGRST116") };
    if (mode === "maybe") return { data: rows[0] || null, error: null };
    return { data: rows, error: null };
  }

  function Query(table) {
    this.table = table; this.op = "select"; this.filters = []; this.orderBy = null; this.payload = null; this.ret = false; this.mode = null;
  }
  Query.prototype.select = function () { this.ret = true; return this; };
  Query.prototype.insert = function (p) { this.op = "insert"; this.payload = p; return this; };
  Query.prototype.update = function (p) { this.op = "update"; this.payload = p; return this; };
  Query.prototype["delete"] = function () { this.op = "delete"; return this; };
  Query.prototype.eq = function (c, v) { this.filters.push(function (r) { return r[c] === v; }); return this; };
  Query.prototype.order = function (c, o) { this.orderBy = [c, !(o && o.ascending === false)]; return this; };
  Query.prototype.maybeSingle = function () { this.mode = "maybe"; return this; };
  Query.prototype.single = function () { this.mode = "one"; return this; };
  Query.prototype.then = function (res, rej) { return this.exec().then(res, rej); };
  Query.prototype.exec = async function () {
    var t = this.table, self = this;
    var matches = function (rows) { return rows.filter(function (r) { return self.filters.every(function (f) { return f(r); }); }); };
    if (this.op === "select") {
      var rows = matches(visible(t)).slice();
      if (this.orderBy) {
        var c = this.orderBy[0], asc = this.orderBy[1];
        rows.sort(function (a, b) { return (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1); });
      }
      return finish(clone(rows), this.mode);
    }
    if (this.op === "insert") {
      var list = Array.isArray(this.payload) ? this.payload : [this.payload];
      var made = [];
      for (var i = 0; i < list.length; i++) {
        var row = Object.assign({ id: uuid(), created_at: now() }, list[i]);
        if (t === "projects") {
          row.updated_at = row.updated_at || now();
          row.price = row.price == null ? 0 : row.price;
          row.client_id = row.client_id == null ? null : row.client_id;
          row.tool_data = row.tool_data || {};
          row.description = row.description == null ? "" : row.description;
        }
        if (t === "clients") row.user_id = row.user_id == null ? null : row.user_id;
        var bad = checkInsert(t, row);
        if (bad) return { data: null, error: bad };
        made.push(row);
      }
      db[t] = db[t] || [];
      made.forEach(function (r) { db[t].push(r); });
      persist();
      return this.ret ? finish(clone(made), this.mode) : { data: null, error: null };
    }
    if (this.op === "update") {
      var targets = matches(visible(t));
      if (this.payload.status !== undefined && STATUSES.indexOf(this.payload.status) < 0) {
        return { data: null, error: err('violates check constraint "projects_status_chk"', "23514") };
      }
      for (var j = 0; j < targets.length; j++) {
        var denied = checkUpdate(t, targets[j], this.payload);
        if (denied) return { data: null, error: denied };
      }
      var out = [];
      targets.forEach(function (r) { Object.assign(r, this.payload); out.push(r); }, this);
      persist();
      return this.ret ? finish(clone(out), this.mode) : { data: null, error: null };
    }
    if (this.op === "delete") {
      var gone = matches(visible(t));
      var goneIds = gone.map(function (r) { return r.id; });
      if (t === "projects") db.project_files = db.project_files.filter(function (f) { return goneIds.indexOf(f.project_id) < 0; });
      db[t] = (db[t] || []).filter(function (r) { return goneIds.indexOf(r.id) < 0; });
      persist();
      return this.ret ? finish(goneIds.map(function (id) { return { id: id }; }), this.mode) : { data: null, error: null };
    }
    return { data: null, error: err("unsupported operation") };
  };

  function bytesFromB64(b64) {
    var bin = atob(b64), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function toB64(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  var storage = {
    from: function (bucket) {
      return {
        upload: async function (path, file, opts) {
          var u = me();
          if (bucket !== "project-files" || !u) return { data: null, error: err("new row violates row-level security policy", "42501") };
          if (path.indexOf(u.id + "/") !== 0 && !isAdmin()) return { data: null, error: err("new row violates row-level security policy", "42501") };
          if (db.objects[path]) return { data: null, error: err("The resource already exists") };
          var bytes = new Uint8Array(await file.arrayBuffer());
          db.objects[path] = { b64: toB64(bytes), type: (opts && opts.contentType) || file.type, size: bytes.length };
          persist();
          return { data: { path: path }, error: null };
        },
        remove: async function (paths) {
          paths.forEach(function (p) { delete db.objects[p]; });
          persist();
          return { data: paths.map(function (p) { return { name: p }; }), error: null };
        },
        createSignedUrl: async function (path, ttl, opts) {
          if (!db.objects[path]) return { data: null, error: err("Object not found") };
          // Demo: a blob: link to the bytes in this browser. No server is involved.
          var obj = db.objects[path];
          var url = URL.createObjectURL(new Blob([bytesFromB64(obj.b64)], { type: obj.type || "application/octet-stream" }));
          blobNames[url] = (opts && typeof opts.download === "string") ? opts.download : path.split("/").pop();
          return { data: { signedUrl: url }, error: null };
        },
      };
    },
  };

  var listeners = [];
  function emit(event) { listeners.forEach(function (cb) { cb(event, db.session); }); }
  var auth = {
    getSession: async function () { return { data: { session: db.session }, error: null }; },
    onAuthStateChange: function (cb) {
      listeners.push(cb);
      setTimeout(function () { cb("INITIAL_SESSION", db.session); }, 0);
      return { data: { subscription: { unsubscribe: function () {} } } };
    },
    signInWithPassword: async function (c) {
      var u = db.users[c.email];
      if (!u || u.password !== c.password) return { data: { user: null, session: null }, error: err("Invalid login credentials") };
      db.session = { user: publicUser(u) };
      persist();
      emit("SIGNED_IN");
      return { data: { user: db.session.user, session: db.session }, error: null };
    },
    signUp: async function (c) {
      if (db.users[c.email]) return { data: { user: null, session: null }, error: err("User already registered") };
      var u = { id: uuid(), email: c.email, password: c.password, app_metadata: {}, user_metadata: { full_name: (c.options && c.options.data && c.options.data.full_name) || "" } };
      db.users[c.email] = u;
      persist();
      return { data: { user: publicUser(u), session: null }, error: null };
    },
    signOut: async function () { db.session = null; persist(); emit("SIGNED_OUT"); return { error: null }; },
    resetPasswordForEmail: async function () {
      return { data: {}, error: err("Password reset is not available in the demo. Use a demo sign-in instead.") };
    },
    updateUser: async function (c) {
      if (!db.session) return { data: { user: null }, error: err("Auth session missing!") };
      var u = db.users[db.session.user.email];
      u.password = c.password;
      persist();
      emit("USER_UPDATED");
      return { data: { user: db.session.user }, error: null };
    },
  };

  var client = { auth: auth, from: function (table) { return new Query(table); }, storage: storage };
  window.supabase = {
    createClient: function (url, key) {
      if (!/^demo:/.test(String(url || ""))) {
        if (window.__spHttpClient) return window.__spHttpClient.createClient(url, key);
        throw new Error("Demo backend: only demo: addresses are allowed.");
      }
      banner();
      return client;
    },
  };

  // Demo links to stored files are blob: links. Without a download name a click would open the file in place of the app,
  // so the demo gives each one the file's name, as a real storage link does with its download header.
  var blobNames = {};
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href^="blob:"]') : null;
    if (a && !a.hasAttribute("download") && blobNames[a.href]) a.setAttribute("download", blobNames[a.href]);
  }, true);

  // A visible label on every page that loads this file.
  function banner() {
    if (document.getElementById("demo-banner")) return;
    var bar = document.createElement("div");
    bar.id = "demo-banner";
    bar.setAttribute("role", "status");
    bar.textContent = "DEMO MODE: sample data only. Not connected to any real account, database or payment. " +
      "Work is saved only in this browser. Demo sign-ins: client@demo.test / demo-client-1, founder@demo.test / demo-founder-1.";
    bar.style.cssText = "background:#5b3a12;color:#fff;font:600 13px/1.45 system-ui,sans-serif;padding:8px 16px;text-align:center";
    document.body.insertBefore(bar, document.body.firstChild);
  }
})();
