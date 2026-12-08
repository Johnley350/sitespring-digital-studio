// SQLite storage and the rules for every table. The rules live here, on the server, and apply to every request,
// whatever the browser sends. The browser's checks are only for showing messages early.
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashToken, newSessionToken } from './auth.mjs';

export class ApiError extends Error {
  constructor(message, status = 400, code = '') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const STATUSES = ['pending', 'active', 'review', 'completed', 'on_hold', 'cancelled'];
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
export const DEFAULT_QUOTA_BYTES = 500 * 1024 * 1024;
export const MEDIA_TYPES = [
  'video/mp4', 'video/webm', 'video/quicktime', 'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4', 'audio/x-m4a', 'audio/webm',
];
export const ALLOWED_TYPES = [
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml', 'application/pdf',
  'text/plain', 'text/csv', 'application/json', 'application/zip', ...MEDIA_TYPES,
];
export const sizeLimitFor = (type) => (MEDIA_TYPES.includes(type) ? MAX_MEDIA_BYTES : MAX_FILE_BYTES);
// owner-id / project-id / file-id.ext. Every id is a lowercase UUID, so a stored path can never point outside the files folder.
export const STORAGE_PATH = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\/[0-9a-f-]{36}(\.[a-z0-9]{1,8})?$/;

const SESSION_DAYS = 30;
const TOOL_DATA_LIMIT = 200 * 1024;

// Columns a request may name. Anything else is refused, so names from the browser never reach the SQL unchecked.
const COLUMNS = {
  clients: ['id', 'user_id', 'full_name', 'email', 'phone', 'business_name', 'created_at'],
  projects: ['id', 'project_name', 'service_type', 'service_key', 'description', 'status', 'price', 'client_id', 'owner_user_id', 'tool_data', 'created_at', 'updated_at'],
  project_files: ['id', 'project_id', 'owner_user_id', 'name', 'mime_type', 'size_bytes', 'storage_path', 'created_at'],
  service_requests: ['id', 'full_name', 'email', 'business_name', 'service_type', 'message', 'status', 'created_at'],
  services: ['id', 'name', 'category', 'description', 'price_from', 'price_note', 'sort_order', 'is_active'],
};
const ADMIN_PROJECT_FIELDS = ['project_name', 'description', 'status', 'price', 'client_id', 'tool_data'];
const CLIENT_PROJECT_FIELDS = ['project_name', 'description', 'tool_data'];
const FOUNDER_ONLY_FIELDS = ['owner_user_id', 'client_id', 'status', 'price', 'service_key', 'service_type'];
const PROFILE_FIELDS = ['full_name', 'business_name', 'phone'];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  full_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT,
  business_name TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  project_name TEXT NOT NULL,
  service_type TEXT NOT NULL DEFAULT '',
  service_key TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  price REAL NOT NULL DEFAULT 0,
  client_id TEXT REFERENCES clients(id),
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  tool_data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS project_files (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_path TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS service_requests (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  business_name TEXT,
  service_type TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT,
  description TEXT,
  price_from REAL,
  price_note TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);
`;

let db = null;
let dataRoot = '';
let filesDir = '';
let quota = DEFAULT_QUOTA_BYTES;
let lastStamp = 0;

// Opens (and creates on first use) the database and the files folder. Nothing is seeded: the first Founder is made with cli.mjs.
export function open(dataDir, options = {}) {
  close();
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  dataRoot = dataDir;
  filesDir = path.join(dataDir, 'files');
  fs.mkdirSync(filesDir, { recursive: true, mode: 0o700 });
  quota = options.quotaBytes || DEFAULT_QUOTA_BYTES;
  db = new DatabaseSync(path.join(dataDir, 'sitespring.sqlite'));
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
}

export function close() {
  if (db) db.close();
  db = null;
}

// Copies the database, the files folder and the signing key into a new folder. The database copy is taken with VACUUM INTO,
// so it is consistent even while the server is running. The folder must not exist yet.
export function backup(destDir) {
  if (!db) throw new Error('The database is not open.');
  if (fs.existsSync(destDir)) throw new Error(`${destDir} already exists. Choose a new folder for this backup.`);
  fs.mkdirSync(destDir, { recursive: true, mode: 0o700 });
  db.prepare('VACUUM INTO ?').run(path.join(destDir, 'sitespring.sqlite'));
  if (fs.existsSync(filesDir)) fs.cpSync(filesDir, path.join(destDir, 'files'), { recursive: true });
  const key = path.join(dataRoot, 'signing.key');
  if (fs.existsSync(key)) fs.copyFileSync(key, path.join(destDir, 'signing.key'), fs.constants.COPYFILE_EXCL);
  return destDir;
}

// ---------- small value checks ----------

const now = () => new Date().toISOString();

// Project timestamps only move forward, so two saves in the same millisecond can never look equal to a stale tab.
function stamp() {
  let t = Date.now();
  if (t <= lastStamp) t = lastStamp + 1;
  lastStamp = t;
  return new Date(t).toISOString();
}

function bind(value) {
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'string') return value;
  throw new ApiError('A value has an unsupported type.');
}

function text(value, label, min, max) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (s.length < min) throw new ApiError(`${label} is required.`);
  if (s.length > max) throw new ApiError(`${label} must be ${max} characters or fewer.`);
  return s;
}

function optText(value, label, max) {
  if (value === null || value === undefined || value === '') return null;
  return text(value, label, 0, max);
}

function emailOf(value) {
  const s = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (s.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new ApiError('Enter a valid email address.');
  return s;
}

function toolData(value) {
  if (value === undefined || value === null) return '{}';
  if (typeof value !== 'object' || Array.isArray(value)) throw new ApiError('Project data must be an object.');
  const json = JSON.stringify(value);
  if (json.length > TOOL_DATA_LIMIT) throw new ApiError('Project data is too large to save.', 413);
  return json;
}

function slug(value) {
  const s = value === undefined || value === null ? '' : String(value);
  if (!/^[a-z0-9-]{0,60}$/.test(s)) throw new ApiError('The service key is not valid.');
  return s;
}

const denied = (table) => new ApiError(`new row violates row-level security policy for table "${table}"`, 403, '42501');

// ---------- row-level rules ----------

// Which rows a request may see or change. Founders see everything; a client sees only their own profile, projects and files.
function where(table, user, filters) {
  const parts = [];
  const params = [];
  const admin = !!user && user.role === 'admin';
  if (table === 'services') parts.push('is_active = 1');
  else if (admin && ['clients', 'projects', 'project_files', 'service_requests'].includes(table)) parts.push('1 = 1');
  else if (!user) parts.push('0 = 1');
  else if (table === 'clients') {
    parts.push('user_id = ?');
    params.push(user.id);
  } else if (table === 'projects' || table === 'project_files') {
    parts.push('owner_user_id = ?');
    params.push(user.id);
  } else parts.push('0 = 1');
  for (const pair of filters) {
    if (!Array.isArray(pair) || !COLUMNS[table].includes(pair[0])) throw new ApiError(`Unknown column "${pair && pair[0]}".`);
    const [col, value] = pair;
    if (value === null || value === undefined) parts.push(`${col} IS NULL`);
    else {
      parts.push(`${col} = ?`);
      params.push(bind(value));
    }
  }
  return { sql: parts.join(' AND '), params };
}

function columnsFor(table, select) {
  if (!select || select === '*') return COLUMNS[table];
  return String(select)
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => {
      if (!COLUMNS[table].includes(c)) throw new ApiError(`Unknown column "${c}".`);
      return c;
    });
}

function shaped(row, cols) {
  const out = {};
  for (const c of cols) {
    if (!(c in row)) continue;
    out[c] = c === 'tool_data' && typeof row[c] === 'string' ? JSON.parse(row[c]) : row[c];
  }
  return out;
}

function insertInto(table, rec) {
  const cols = Object.keys(rec);
  db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => bind(rec[c])));
  return rec;
}

export function checkQuota(ownerId, size) {
  const owner = db.prepare('SELECT role FROM users WHERE id = ?').get(ownerId);
  if (!owner || owner.role === 'admin') return;
  const used = Number(db.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS used FROM project_files WHERE owner_user_id = ?').get(ownerId).used);
  if (used + size > quota) {
    throw new ApiError(
      `Storage limit reached: this account has used ${Math.round(used / 1048576)} MB of its ${Math.round(quota / 1048576)} MB project storage. Delete files to make room.`,
      413,
      'quota',
    );
  }
}

function insertRow(table, item, user) {
  const id = crypto.randomUUID();
  if (table === 'service_requests') {
    if (item.status !== undefined && item.status !== 'new') throw new ApiError('New inquiries start with status "new".');
    return insertInto(table, {
      id,
      full_name: text(item.full_name, 'Your name', 1, 120),
      email: emailOf(item.email),
      business_name: optText(item.business_name, 'Business name', 120),
      service_type: text(item.service_type, 'Service', 1, 120),
      message: optText(item.message, 'Message', 5000) || '',
      status: 'new',
      created_at: now(),
    });
  }
  if (!user) throw denied(table);
  if (table === 'clients') {
    if (item.user_id !== user.id) throw denied(table);
    if (db.prepare('SELECT 1 FROM clients WHERE user_id = ?').get(user.id)) {
      throw new ApiError('A profile already exists for this account.', 409, '23505');
    }
    return insertInto(table, {
      id,
      user_id: user.id,
      full_name: text(item.full_name, 'Full name', 1, 120),
      email: user.email,
      phone: optText(item.phone, 'Phone', 40),
      business_name: optText(item.business_name, 'Business name', 120),
      created_at: now(),
    });
  }
  if (table === 'projects') {
    const status = item.status === undefined ? 'pending' : item.status;
    if (item.owner_user_id !== user.id || (item.client_id ?? null) !== null || status !== 'pending' || Number(item.price ?? 0) !== 0) {
      throw denied(table);
    }
    const t = stamp();
    return insertInto(table, {
      id,
      project_name: text(item.project_name, 'Project name', 1, 200),
      service_type: optText(item.service_type, 'Service', 120) || '',
      service_key: slug(item.service_key),
      description: optText(item.description, 'Description', 5000) || '',
      status: 'pending',
      price: 0,
      client_id: null,
      owner_user_id: user.id,
      tool_data: toolData(item.tool_data),
      created_at: t,
      updated_at: t,
    });
  }
  if (table === 'project_files') return insertFileRecord(id, item, user);
  throw denied(table);
}

function insertFileRecord(id, item, user) {
  const project = db.prepare('SELECT id, owner_user_id FROM projects WHERE id = ?').get(String(item.project_id || ''));
  if (!project) throw new ApiError('The project for this file was not found.', 400, '23503');
  const owner = item.owner_user_id;
  const admin = user.role === 'admin';
  // A Founder may file under the project's client or under the Founder's own account (private files). A client only under their own.
  const allowed = admin
    ? owner === project.owner_user_id || owner === user.id
    : owner === user.id && project.owner_user_id === user.id;
  if (!allowed) throw denied('project_files');
  const m = typeof item.storage_path === 'string' ? STORAGE_PATH.exec(item.storage_path) : null;
  if (!m || m[1] !== owner || m[2] !== project.id) throw new ApiError('The file path is not valid.');
  const mime = item.mime_type;
  if (!ALLOWED_TYPES.includes(mime)) throw new ApiError('This file type is not allowed.', 415);
  let size;
  try {
    size = fs.statSync(blobFile(item.storage_path)).size;
  } catch {
    throw new ApiError('The file has not been uploaded.', 400, '23503');
  }
  if (size > sizeLimitFor(mime)) throw new ApiError('This file is too large.', 413);
  if (db.prepare('SELECT 1 FROM project_files WHERE storage_path = ?').get(item.storage_path)) {
    throw new ApiError('This file is already saved.', 409, '23505');
  }
  checkQuota(owner, size);
  return insertInto('project_files', {
    id,
    project_id: project.id,
    owner_user_id: owner,
    name: text(item.name, 'File name', 1, 180),
    mime_type: mime,
    size_bytes: size,
    storage_path: item.storage_path,
    created_at: now(),
  });
}

// Checks a save or profile change and returns the columns it may write.
function patchFor(table, payload, user) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new ApiError('Nothing to change.');
  const admin = user.role === 'admin';
  const allowed = table === 'clients' ? PROFILE_FIELDS : admin ? ADMIN_PROJECT_FIELDS : CLIENT_PROJECT_FIELDS;
  const out = {};
  for (const key of Object.keys(payload)) {
    if (key === 'updated_at') continue; // the server sets this itself
    if (!allowed.includes(key)) {
      if (table === 'projects' && FOUNDER_ONLY_FIELDS.includes(key)) {
        throw new ApiError("Only the Founder can change this project's client, status, price or service.", 403, '42501');
      }
      throw new ApiError(`The field "${key}" cannot be changed here.`, 403, '42501');
    }
    const v = payload[key];
    switch (key) {
      case 'project_name':
        out[key] = text(v, 'Project name', 1, 200);
        break;
      case 'description':
        if (typeof v !== 'string' || v.length > 5000) throw new ApiError('Description must be 5000 characters or fewer.');
        out[key] = v;
        break;
      case 'status':
        if (!STATUSES.includes(v)) throw new ApiError('Choose a valid status.');
        out[key] = v;
        break;
      case 'price': {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > 1e9) throw new ApiError('The price must be a number from 0 to 1,000,000,000.');
        out[key] = n;
        break;
      }
      case 'client_id':
        if (v === null) out[key] = null;
        else {
          if (typeof v !== 'string' || !db.prepare('SELECT 1 FROM clients WHERE id = ?').get(v)) {
            throw new ApiError('That client was not found.', 400, '23503');
          }
          out[key] = v;
        }
        break;
      case 'tool_data':
        out[key] = toolData(v);
        break;
      case 'full_name':
        out[key] = text(v, 'Full name', 1, 120);
        break;
      case 'business_name':
        out[key] = optText(v, 'Business name', 120);
        break;
      case 'phone':
        out[key] = optText(v, 'Phone', 40);
        break;
      default:
        throw new ApiError(`The field "${key}" cannot be changed here.`, 403);
    }
  }
  return out;
}

const OPS = {
  select(table, req, user) {
    const w = where(table, user, req.filters);
    const cols = columnsFor(table, req.select);
    let sql = `SELECT ${cols.join(', ')} FROM ${table} WHERE ${w.sql}`;
    if (req.order) {
      if (!COLUMNS[table].includes(req.order.column)) throw new ApiError(`Unknown column "${req.order.column}".`);
      sql += ` ORDER BY ${req.order.column} ${req.order.ascending === false ? 'DESC' : 'ASC'}`;
    }
    return { rows: db.prepare(sql).all(...w.params) };
  },

  insert(table, req, user) {
    const items = Array.isArray(req.payload) ? req.payload : [req.payload];
    if (!items.length || items.some((i) => !i || typeof i !== 'object' || Array.isArray(i))) throw new ApiError('Nothing valid to save.');
    return { rows: items.map((item) => insertRow(table, item, user)) };
  },

  update(table, req, user) {
    if (table !== 'projects' && table !== 'clients') throw new ApiError('Changes to this table are not allowed.', 403, '42501');
    if (!user) throw denied(table);
    const w = where(table, user, req.filters);
    const targets = db.prepare(`SELECT * FROM ${table} WHERE ${w.sql}`).all(...w.params);
    const patch = patchFor(table, req.payload, user);
    const rows = [];
    for (const t of targets) {
      const set = { ...patch };
      if (table === 'projects') set.updated_at = stamp();
      const cols = Object.keys(set);
      if (cols.length) {
        db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => bind(set[c])), t.id);
      }
      rows.push({ ...t, ...set });
    }
    return { rows };
  },

  delete(table, req, user) {
    if (!user) throw denied(table);
    const w = where(table, user, req.filters);
    if (table === 'projects') {
      if (user.role !== 'admin') throw new ApiError('Only the Founder can delete a project.', 403, '42501');
      const targets = db.prepare(`SELECT id FROM projects WHERE ${w.sql}`).all(...w.params);
      const paths = [];
      for (const t of targets) {
        for (const f of db.prepare('SELECT storage_path FROM project_files WHERE project_id = ?').all(t.id)) paths.push(f.storage_path);
        db.prepare('DELETE FROM project_files WHERE project_id = ?').run(t.id);
        db.prepare('DELETE FROM projects WHERE id = ?').run(t.id);
      }
      return { rows: targets, after: () => paths.forEach(removeBlob) };
    }
    if (table === 'project_files') {
      const targets = db.prepare(`SELECT id, storage_path FROM project_files WHERE ${w.sql}`).all(...w.params);
      for (const t of targets) db.prepare('DELETE FROM project_files WHERE id = ?').run(t.id);
      return { rows: targets, after: () => targets.forEach((t) => removeBlob(t.storage_path)) };
    }
    throw new ApiError('Deleting from this table is not allowed.', 403, '42501');
  },
};

// Runs one request from the browser's table interface, inside a single database transaction.
export function rest(table, body, user) {
  if (!COLUMNS[table]) throw new ApiError('Unknown table.', 404);
  const req = {
    op: body.op || 'select',
    select: body.select,
    filters: Array.isArray(body.filters) ? body.filters : [],
    order: body.order && typeof body.order.column === 'string' ? body.order : null,
    mode: body.mode || 'many',
    ret: !!body.ret,
    payload: body.payload,
  };
  if (!OPS[req.op]) throw new ApiError('Unsupported operation.', 400);
  const cols = columnsFor(table, req.select);
  let result;
  db.exec('BEGIN IMMEDIATE');
  try {
    result = OPS[req.op](table, req, user);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  if (result.after) result.after();
  if (req.op !== 'select' && !req.ret) return null;
  const rows = result.rows.map((r) => shaped(r, cols));
  if (req.mode === 'maybe') return rows[0] ?? null;
  if (req.mode === 'one') {
    if (rows.length !== 1) throw new ApiError('JSON object requested, multiple (or no) rows returned', 406, 'PGRST116');
    return rows[0];
  }
  return rows;
}

// ---------- accounts and sessions ----------

export function findUserByEmail(email) {
  return db.prepare('SELECT id, email, password_hash, role, full_name FROM users WHERE email = ?').get(email) || null;
}

export function createUser({ email, passwordHash, fullName = '', role = '' }) {
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO users (id, email, password_hash, role, full_name, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, email, passwordHash, role, fullName, now());
  return id;
}

export function setPassword(userId, passwordHash, keepTokenHash = null) {
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
  if (keepTokenHash) db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(userId, keepTokenHash);
  else db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function setRole(userId, role) {
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, userId);
}

export function createSession(userId) {
  const token = newSessionToken();
  const created = new Date();
  const expires = new Date(created.getTime() + SESSION_DAYS * 86400000);
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(hashToken(token), userId, created.toISOString(), expires.toISOString());
  return { token, expires_at: expires.toISOString() };
}

export function sessionUser(token) {
  if (typeof token !== 'string' || !token) return null;
  const digest = hashToken(token);
  const row = db.prepare(
    'SELECT u.id, u.email, u.role, u.full_name, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?',
  ).get(digest);
  if (!row) return null;
  if (Date.parse(row.expires_at) < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digest);
    return null;
  }
  return { id: row.id, email: row.email, role: row.role, full_name: row.full_name, tokenHash: digest };
}

export function endSession(token) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

// ---------- files ----------

export const blobFile = (storagePath) => path.join(filesDir, ...storagePath.split('/'));
export const blobExists = (storagePath) => fs.existsSync(blobFile(storagePath));
export function removeBlob(storagePath) {
  try {
    fs.rmSync(blobFile(storagePath), { force: true });
  } catch {
    // already gone
  }
}
export const fileRecord = (storagePath) =>
  db.prepare('SELECT owner_user_id, name, mime_type FROM project_files WHERE storage_path = ?').get(storagePath) || null;
export const projectOwner = (projectId) => db.prepare('SELECT owner_user_id FROM projects WHERE id = ?').get(projectId) || null;
