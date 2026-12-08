// SiteSpring workspace: sign-in, routing, dashboard, projects, the six tool editors with autosave, the file library,
// the account page and the Founder view. All data goes through api.js, so row-level security in the database decides access.
import { h, toast, askConfirm, askText, fmtDate, fmtTime, fmtBytes, statusLabel, STATUS_LABELS, download, notice, emptyState, debounce } from './dom.js';
import { createApi, isFounder, friendlyAuthError, checkUpload, MAX_FILE_BYTES } from './api.js';
import { SERVICES, serviceByKey, formFields } from './services.js';

const view = document.getElementById('view');
const navEl = document.getElementById('nav');
const whoEl = document.getElementById('who');

let api = null;
let user = null;
let profileCache;          // undefined until loaded; null when no profile row exists yet
let recovery = false;      // true after a password-reset link opens the page
let renderSeq = 0;
let activeEditor = null;   // the open project editor, so pending saves finish before navigation

const clone = (v) => JSON.parse(JSON.stringify(v));
const hasKeys = (o) => !!o && typeof o === 'object' && Object.keys(o).length > 0;
const statusClass = (s) => (s === 'completed' ? 'ok' : s === 'on_hold' || s === 'review' ? 'warn' : s === 'cancelled' ? 'bad' : '');
const alertEl = (message) => h('p', { class: 'alert', role: 'alert', text: message });

function start() {
  const cfg = window.SITESPRING_SUPABASE_CONFIG;
  if (!window.supabase || !cfg || !cfg.url || !cfg.anonKey) {
    view.replaceChildren(notice('Workspace unavailable', 'The sign-in service did not load. Check your connection, then reload this page.'));
    return;
  }
  api = createApi(window.supabase.createClient(cfg.url, cfg.anonKey));
  api.onAuthChange((session, event) => {
    if (event === 'TOKEN_REFRESHED') return; // routine refresh: keep the open form as it is
    if (event === 'PASSWORD_RECOVERY') recovery = true;
    const previous = user && user.id;
    user = session ? session.user : null;
    if (!user || (previous && previous !== user.id)) profileCache = undefined;
    render();
  });
  window.addEventListener('hashchange', () => render());
  window.addEventListener('beforeunload', (e) => {
    if (activeEditor && activeEditor.hasPending()) { e.preventDefault(); e.returnValue = ''; }
  });
}

async function getProfile(force) {
  if (force || profileCache === undefined) profileCache = await api.profile(user.id);
  return profileCache;
}

async function render() {
  const seq = ++renderSeq;
  if (activeEditor) {
    const editor = activeEditor;
    activeEditor = null;
    await editor.flush();
    if (editor.hasError()) toast('Your latest project changes could not be saved. Reopen the project to check.', 'err');
  }
  let node;
  try {
    node = await route();
  } catch (err) {
    node = notice('Something went wrong', err.message || 'Please try again.',
      h('div', { class: 'actions' }, h('button', { type: 'button', text: 'Try again', onclick: () => render() })));
  }
  if (seq !== renderSeq) return;
  view.replaceChildren(node);
  view.focus({ preventScroll: true });
  updateChrome();
}

const ROUTES = [
  [/^#?\/?$/, () => dashboardView()],
  [/^#\/projects\/?$/, () => projectsView()],
  [/^#\/projects\/new\/?([a-z-]*)$/, (m) => newProjectView(m[1])],
  [/^#\/projects\/([0-9a-f-]{36})$/, (m) => projectView(m[1])],
  [/^#\/files$/, () => filesView()],
  [/^#\/account$/, () => accountView()],
  [/^#\/founder$/, () => founderView()],
];

async function route() {
  if (!api) return notice('Workspace unavailable', 'Reload this page to try again.');
  if (recovery && user) return setPasswordView();
  if (!user) return authView();
  const hash = location.hash || '#/';
  for (const [pattern, handler] of ROUTES) {
    const m = hash.match(pattern);
    if (m) return handler(m);
  }
  location.hash = '#/';
  return dashboardView();
}

function updateChrome() {
  const current = location.hash || '#/';
  const links = [['#/', 'Dashboard'], ['#/projects', 'Projects'], ['#/files', 'Files'], ['#/account', 'Account']];
  if (isFounder(user)) links.push(['#/founder', 'Founder']);
  const active = (href) => (href === '#/' ? /^#?\/?$/.test(current) : current.startsWith(href));
  navEl.replaceChildren(...links.map(([href, label]) => h('a', { href, text: label, 'aria-current': active(href) ? 'page' : undefined })));
  whoEl.replaceChildren(
    h('span', { text: user ? user.email : '' }),
    user && isFounder(user) ? h('span', { class: 'badge', text: 'Founder · free access' }) : null,
    user ? h('button', { type: 'button', class: 'ghost small', text: 'Sign out', onclick: onSignOut }) : null);
  navEl.hidden = !user;
  whoEl.hidden = !user;
}

async function onSignOut() {
  try {
    await api.signOut();
    toast('You are signed out.');
  } catch (err) {
    toast(err.message, 'err');
  }
}

function pageHead(title, subtitle, actions) {
  return h('div', { class: 'page-head' },
    h('div', null, title, subtitle ? h('p', { class: 'muted', text: subtitle }) : null),
    actions ? h('div', { class: 'actions' }, actions) : null);
}

function backLink(href, text) {
  return h('a', { class: 'btn ghost', href, text });
}

function serviceCard(service) {
  return h('div', { class: 'service-card' },
    h('h3', { text: service.label }),
    h('p', { text: service.summary }),
    h('a', { class: 'btn small', href: `#/projects/new/${service.key}`, text: 'Start', 'aria-label': `Start ${service.label}` }));
}

function projectRow(p) {
  return h('li', null,
    h('div', { class: 'grow' },
      h('a', { class: 'name', href: `#/projects/${p.id}`, text: p.project_name }),
      h('div', { class: 'muted small', text: `${p.service_type || 'Project'} · updated ${fmtDate(p.updated_at || p.created_at)}` })),
    h('span', { class: `pill ${statusClass(p.status)}`, text: statusLabel(p.status) }));
}

// ---------- sign-in, sign-up, reset ----------

function authView() {
  let mode = 'signin';
  const panel = h('div');
  const tabs = h('div', { class: 'tabs', role: 'group', 'aria-label': 'Account options' });
  const draw = () => {
    tabs.replaceChildren(
      ...[['signin', 'Sign in'], ['signup', 'Create account'], ['reset', 'Forgot password']].map(([id, label]) =>
        h('button', { type: 'button', text: label, 'aria-pressed': String(mode === id), onclick: () => { mode = id; draw(); } })));
    panel.replaceChildren(mode === 'signin' ? signInForm() : mode === 'signup' ? signUpForm() : resetForm());
  };
  draw();
  return h('section', { class: 'auth' },
    h('h1', { text: 'SiteSpring workspace' }),
    h('p', { class: 'muted', text: 'Sign in to manage your projects, files and account.' }),
    h('div', { class: 'card' }, tabs, panel));
}

function formWithBusy(form, submitLabel, onSubmit) {
  const button = h('button', { type: 'submit', text: submitLabel });
  const msg = h('p', { class: 'alert', role: 'alert', hidden: true });
  const info = h('p', { class: 'note', role: 'status', hidden: true });
  form.append(msg, info, button);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.hidden = true;
    info.hidden = true;
    button.disabled = true;
    try {
      const notes = await onSubmit(new FormData(form));
      if (notes) { info.textContent = notes; info.hidden = false; }
    } catch (err) {
      msg.textContent = friendlyAuthError(err);
      msg.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
  return form;
}

function signInForm() {
  return formWithBusy(h('form', { novalidate: false }, fieldRow('Email', 'email', 'email', 'email'), fieldRow('Password', 'password', 'password', 'current-password')),
    'Sign in', async (fd) => {
      await api.signIn(String(fd.get('email')).trim(), String(fd.get('password')));
      return null;
    });
}

function signUpForm() {
  return formWithBusy(h('form', null, fieldRow('Your name', 'name', 'text', 'name', 120), fieldRow('Email', 'email', 'email', 'email'),
    fieldRow('Password (at least 8 characters)', 'password', 'password', 'new-password', null, 8)),
    'Create account', async (fd) => {
      const data = await api.signUp(String(fd.get('email')).trim(), String(fd.get('password')), String(fd.get('name')).trim());
      if (data.session) return null;
      return 'Check your email and open the confirmation link, then sign in.';
    });
}

function resetForm() {
  return formWithBusy(h('form', null, fieldRow('Email', 'email', 'email', 'email')), 'Send reset link', async (fd) => {
    await api.sendReset(String(fd.get('email')).trim());
    return 'If an account exists for that address, a reset link is on its way.';
  });
}

function setPasswordView() {
  return h('section', { class: 'auth' },
    h('h1', { text: 'Choose a new password' }),
    h('div', { class: 'card' },
      formWithBusy(h('form', null, fieldRow('New password (at least 8 characters)', 'password', 'password', 'new-password', null, 8),
        fieldRow('Confirm new password', 'confirm', 'password', 'new-password', null, 8)), 'Save new password', async (fd) => {
        const a = String(fd.get('password'));
        if (a !== String(fd.get('confirm'))) throw new Error('The two passwords do not match.');
        await api.setPassword(a);
        recovery = false;
        toast('Your password is updated.');
        location.hash = '#/';
        return null;
      })));
}

function fieldRow(label, name, type, autocomplete, max, min) {
  const id = `auth-${name}`;
  return h('div', { class: 'field' },
    h('label', { for: id, text: label }),
    h('input', { id, name, type, required: true, autocomplete, maxlength: max, minlength: min }));
}

// ---------- dashboard, projects list, new project ----------

async function dashboardView() {
  const [projects, files, prof] = await Promise.all([api.projects(), api.files(), getProfile()]);
  const first = (prof && prof.full_name) || (user.user_metadata && user.user_metadata.full_name) || '';
  const open = projects.filter((p) => p.status !== 'completed' && p.status !== 'cancelled').length;
  return h('div', null,
    pageHead(h('h1', { text: first ? `Welcome, ${first}` : 'Welcome' }), 'Start a project, pick up where you left off, or manage your files.'),
    isFounder(user) ? h('p', { class: 'note', text: 'Founder access is free. No charges or subscription apply to any service on this platform.' }) : null,
    h('div', { class: 'grid' },
      h('div', { class: 'kpi' }, h('b', { text: String(projects.length) }), h('span', { text: 'Projects' })),
      h('div', { class: 'kpi' }, h('b', { text: String(open) }), h('span', { text: 'Open projects' })),
      h('div', { class: 'kpi' }, h('b', { text: String(files.length) }), h('span', { text: 'Files' }))),
    h('section', { class: 'card' }, h('h2', { text: 'Start something new' }), h('div', { class: 'services' }, SERVICES.map(serviceCard))),
    h('section', { class: 'card' },
      h('div', { class: 'page-head' }, h('h2', { text: 'Recent projects' }), h('a', { class: 'btn ghost small', href: '#/projects', text: 'All projects' })),
      projects.length ? h('ul', { class: 'list' }, projects.slice(0, 5).map(projectRow)) : emptyState('No projects yet. Choose a service above to start your first one.')));
}

async function projectsView() {
  const projects = await api.projects();
  return h('div', null,
    pageHead(h('h1', { text: 'Projects' }), `${projects.length} in your workspace`, h('a', { class: 'btn', href: '#/projects/new', text: 'New project' })),
    h('section', { class: 'card' }, projects.length
      ? h('ul', { class: 'list' }, projects.map(projectRow))
      : emptyState('No projects yet. Create one to start designing, writing or exporting.')));
}

function newProjectView(key) {
  if (!key) {
    return h('div', null,
      pageHead(h('h1', { text: 'New project' }), 'Choose the service you need. You can add files and exports later.'),
      h('div', { class: 'services' }, SERVICES.map(serviceCard)));
  }
  const service = serviceByKey(key);
  if (!service) return notice('Service not found', 'Choose one of the six services.', backLink('#/projects/new', 'Choose a service'));
  const input = h('input', { id: 'np-name', name: 'name', type: 'text', maxlength: '120', required: true, value: service.label });
  const msg = h('p', { class: 'alert', role: 'alert', hidden: true });
  const button = h('button', { type: 'submit', text: `Create ${service.label} project` });
  const form = h('form', { class: 'card' },
    h('p', { class: 'muted', text: service.summary }),
    h('div', { class: 'field' }, h('label', { for: 'np-name', text: 'Project name' }), input),
    msg, h('div', { class: 'actions' }, button, backLink('#/projects/new', 'Choose another service')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) { msg.textContent = 'Give the project a name.'; msg.hidden = false; return; }
    button.disabled = true;
    try {
      const project = await api.createProject(user, service, name);
      toast('Project created.');
      location.hash = `#/projects/${project.id}`;
    } catch (err) {
      msg.textContent = err.message;
      msg.hidden = false;
      button.disabled = false;
    }
  });
  return h('div', null, pageHead(h('h1', { text: `New ${service.label}` }), null), form);
}

// ---------- project editor ----------

async function projectView(id) {
  const project = await api.project(id);
  if (!project) {
    return notice('Project not found', 'It may have been deleted, or it is not in your workspace.', backLink('#/projects', 'Back to projects'));
  }
  const service = serviceByKey(project.service_key);
  const data = service ? (hasKeys(project.tool_data) ? clone(project.tool_data) : service.defaults()) : null;
  const founder = isFounder(user);

  // --- autosave: one request at a time, latest data wins, failures keep the data for a retry ---
  const state = h('span', { class: 'save-state', role: 'status', 'aria-live': 'polite' });
  const retry = h('button', { type: 'button', class: 'ghost small', text: 'Try again', hidden: true, onclick: () => { queue(snapshot()); flush(); } });
  let pending = null;
  let timer = 0;
  let chain = Promise.resolve();
  let lastError = false;
  let closed = false;        // set when the project is deleted: no more saves
  const snapshot = () => (data ? clone(data) : null);
  const setState = (kind, detail) => {
    state.className = `save-state ${kind === 'error' ? 'err' : kind === 'saved' ? 'ok' : ''}`;
    retry.hidden = kind !== 'error';
    state.textContent = kind === 'pending' ? 'Unsaved changes'
      : kind === 'saving' ? 'Saving…'
      : kind === 'saved' ? `All changes saved · ${fmtTime(new Date())}`
      : `Not saved. ${detail || 'Check your connection.'}`;
  };
  const flush = () => {
    clearTimeout(timer);
    if (closed || pending === null) return chain;
    const payload = pending;
    pending = null;
    setState('saving');
    chain = chain.then(async () => {
      try {
        await api.saveProject(project.id, { tool_data: payload });
        lastError = false;
        if (pending === null) setState('saved');
        else { setState('pending'); timer = setTimeout(flush, 700); }
      } catch (err) {
        lastError = true;
        pending = pending === null ? payload : pending;
        setState('error', err.message);
      }
    });
    return chain;
  };
  const queue = (payload) => {
    pending = payload;
    setState('pending');
    clearTimeout(timer);
    timer = setTimeout(flush, 700);
  };
  activeEditor = {
    flush,
    hasPending: () => pending !== null,
    hasError: () => lastError,
  };

  // --- tool form and preview ---
  const previewBox = h('div');
  const outputsBox = h('div');
  const refreshPreview = debounce(() => {
    try {
      previewBox.replaceChildren(service.preview(data));
    } catch (err) {
      previewBox.replaceChildren(alertEl(`The preview could not be drawn: ${err.message}`));
    }
    outputsBox.replaceChildren(outputsCard(service, data, project, () => refreshFiles()));
  }, 150);
  const set = (name, value) => {
    data[name] = value;
    queue(snapshot());
    refreshPreview();
  };

  // --- header ---
  const titleEl = h('h1', { text: project.project_name });
  const statusPill = h('span', { class: `pill ${statusClass(project.status)}`, text: statusLabel(project.status) });
  const rename = h('button', { type: 'button', class: 'ghost small', text: 'Rename', onclick: async () => {
    const name = await askText({ title: 'Rename project', label: 'Project name', value: project.project_name, max: 120 });
    if (!name || name === project.project_name) return;
    try {
      const saved = founder ? await api.adminUpdateProject(project.id, { project_name: name }) : await api.saveProject(project.id, { project_name: name });
      project.project_name = saved.project_name;
      titleEl.textContent = saved.project_name;
      toast('Project renamed.');
    } catch (err) { toast(err.message, 'err'); }
  } });
  const duplicate = service ? h('button', { type: 'button', class: 'ghost small', text: 'Duplicate', onclick: async () => {
    const name = await askText({ title: 'Duplicate project', label: 'Name for the copy', value: `${project.project_name} (copy)`, max: 120, confirmLabel: 'Create copy' });
    if (!name) return;
    try {
      await flush();
      const copy = await api.createProject(user, service, name);
      await api.saveProject(copy.id, { tool_data: snapshot() });
      toast('Copy created.');
      location.hash = `#/projects/${copy.id}`;
    } catch (err) { toast(err.message, 'err'); }
  } }) : null;
  const remove = h('button', { type: 'button', class: 'danger small', text: 'Delete', onclick: async () => {
    const ok = await askConfirm({ title: 'Delete this project?', message: 'Its saved details, exports and files are removed. This cannot be undone.', confirmLabel: 'Delete project', danger: true });
    if (!ok) return;
    closed = true;
    try {
      await api.deleteProject(project);
      activeEditor = null;
      toast('Project deleted.');
      location.hash = '#/projects';
    } catch (err) {
      closed = false;
      toast(err.message, 'err');
    }
  } });

  // --- details (description; Founder also sets status and price) ---
  const description = h('textarea', { id: 'pd-desc', rows: 3, maxlength: 2000, value: project.description || '' });
  const statusSelect = founder ? h('select', { id: 'pd-status', value: project.status }, Object.entries(STATUS_LABELS).map(([v, l]) => h('option', { value: v, text: l }))) : null;
  const priceInput = founder ? h('input', { id: 'pd-price', type: 'number', min: '0', step: '0.01', value: project.price ?? 0 }) : null;
  const detailsMsg = h('p', { class: 'alert', role: 'alert', hidden: true });
  const saveDetails = h('button', { type: 'button', text: 'Save details', onclick: async () => {
    detailsMsg.hidden = true;
    try {
      if (founder) {
        const price = Number(priceInput.value);
        if (!Number.isFinite(price) || price < 0) throw new Error('Price must be zero or more.');
        const saved = await api.adminUpdateProject(project.id, { description: description.value, status: statusSelect.value, price });
        project.status = saved.status;
        statusPill.className = `pill ${statusClass(saved.status)}`;
        statusPill.textContent = statusLabel(saved.status);
      } else {
        await api.saveProject(project.id, { description: description.value });
      }
      toast('Details saved.');
    } catch (err) {
      detailsMsg.textContent = err.message;
      detailsMsg.hidden = false;
    }
  } });
  const details = h('section', { class: 'card' },
    h('h2', { text: 'Details' }),
    h('div', { class: 'field' }, h('label', { for: 'pd-desc', text: 'Brief or notes for this project' }), description),
    founder
      ? h('div', { class: 'row2' },
        h('div', { class: 'field' }, h('label', { for: 'pd-status', text: 'Status' }), statusSelect),
        h('div', { class: 'field' }, h('label', { for: 'pd-price', text: 'Price (USD)' }), priceInput))
      : h('p', { class: 'muted small', text: `Status: ${statusLabel(project.status)}. The Founder updates the status and price.` }),
    detailsMsg,
    h('div', { class: 'actions' }, saveDetails));

  // --- project files ---
  const filesList = h('div');
  const refreshFiles = async () => {
    try {
      const list = await api.files(project.id);
      filesList.replaceChildren(list.length
        ? h('ul', { class: 'list' }, list.map((f) => fileItem(f, refreshFiles)))
        : emptyState('No files yet. Upload a reference, a brief or an export here.'));
    } catch (err) {
      filesList.replaceChildren(alertEl(err.message));
    }
  };
  const filesCard = h('section', { class: 'card' },
    h('h2', { text: 'Project files' }),
    uploadControl(() => project, refreshFiles),
    filesList);

  // --- assemble ---
  const parts = [
    pageHead(h('div', null, h('p', { class: 'muted small', text: service ? service.label : (project.service_type || 'Project') }), titleEl),
      null, h('div', { class: 'actions' }, statusPill, rename, duplicate, remove)),
  ];
  if (service) {
    const formBox = h('div', { class: 'repeat-root' }, formFields(service, data, set));
    parts.push(
      h('div', { class: 'page-head' }, state, retry),
      h('div', { class: 'editor-grid' },
        h('section', { class: 'card' }, h('h2', { text: 'Edit' }), formBox),
        h('section', { class: 'card' }, h('h2', { text: 'Preview' }), previewBox)),
      outputsBox);
  } else {
    parts.push(alertEl('This project was made before the six tools. Its details and files are below, and it has no editor.'));
  }
  parts.push(details, filesCard);
  refreshFiles();

  const refreshPreviewNow = () => {
    if (!service) return;
    try { previewBox.replaceChildren(service.preview(data)); } catch (err) { previewBox.replaceChildren(alertEl(`The preview could not be drawn: ${err.message}`)); }
    outputsBox.replaceChildren(outputsCard(service, data, project, refreshFiles));
  };
  refreshPreviewNow();
  return h('div', null, ...parts);
}

function outputsCard(service, data, project, onSaved) {
  const outputs = service.outputs(data);
  return h('section', { class: 'card' },
    h('h2', { text: 'Export and save' }),
    h('p', { class: 'muted small', text: 'Download a copy to your computer, or save it to this project’s files.' }),
    h('ul', { class: 'list' }, outputs.map((o) => h('li', null,
      h('span', { class: 'name', text: o.label }),
      h('div', { class: 'actions' },
        o.download ? h('button', { type: 'button', class: 'ghost small', text: 'Download', onclick: (e) => exportOutput(o, e.currentTarget) }) : null,
        o.save ? h('button', { type: 'button', class: 'small', text: 'Save to project files', onclick: (e) => saveOutput(o, project, onSaved, e.currentTarget) }) : null)))));
}

async function blobFor(o) {
  const content = await o.make();
  return content instanceof Blob ? content : new Blob([content], { type: o.type });
}

async function exportOutput(o, button) {
  button.disabled = true;
  try {
    download(o.name, await blobFor(o));
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    button.disabled = false;
  }
}

async function saveOutput(o, project, onSaved, button) {
  button.disabled = true;
  try {
    const blob = await blobFor(o);
    const file = new File([blob], o.name, { type: o.type });
    await api.uploadFile(user, project, file, o.name);
    toast(`Saved ${o.name} to this project.`);
    await onSaved();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    button.disabled = false;
  }
}

function fileItem(f, onChanged) {
  return h('li', null,
    h('div', { class: 'grow' },
      h('span', { class: 'name', text: f.name }),
      h('div', { class: 'muted small', text: `${fmtBytes(f.size_bytes)} · added ${fmtDate(f.created_at)}` })),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'ghost small', text: 'Download', onclick: () => openFile(f) }),
      h('button', { type: 'button', class: 'danger small', text: 'Delete', onclick: async () => {
        const ok = await askConfirm({ title: 'Delete this file?', message: `${f.name} is removed from the project. This cannot be undone.`, confirmLabel: 'Delete file', danger: true });
        if (!ok) return;
        try {
          await api.deleteFile(f);
          toast('File deleted.');
          await onChanged();
        } catch (err) { toast(err.message, 'err'); }
      } })));
}

async function openFile(f) {
  try {
    const url = await api.fileLink(f);
    const a = h('a', { href: url, rel: 'noopener' });
    document.body.append(a);
    a.click();
    a.remove();
  } catch (err) {
    toast(err.message, 'err');
  }
}

const UPLOAD_ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.svg,.pdf,.txt,.csv,.json,.zip';

function uploadControl(getProject, onDone) {
  const input = h('input', { id: 'upload-input', type: 'file', accept: UPLOAD_ACCEPT, 'aria-label': 'Choose a file to upload' });
  const status = h('span', { class: 'muted small', role: 'status' });
  const button = h('button', { type: 'button', class: 'small', text: 'Upload file', onclick: async () => {
    const project = getProject();
    if (!project) { toast('Choose a project first.', 'err'); return; }
    const file = input.files && input.files[0];
    try { checkUpload(file); } catch (err) { toast(err.message, 'err'); return; }
    button.disabled = true;
    status.textContent = 'Uploading…';
    try {
      await api.uploadFile(user, project, file);
      input.value = '';
      toast(`Uploaded ${file.name}.`);
      await onDone();
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      button.disabled = false;
      status.textContent = '';
    }
  } });
  return h('div', { class: 'field' },
    h('label', { for: 'upload-input', text: `Choose a file (PNG, JPEG, WebP, GIF, SVG, PDF, TXT, CSV, JSON or ZIP, up to ${MAX_FILE_BYTES / 1048576} MB)` }),
    h('div', { class: 'actions' }, input, button, status));
}

// ---------- files library ----------

async function filesView() {
  const [files, projects] = await Promise.all([api.files(), api.projects()]);
  const names = new Map(projects.map((p) => [p.id, p.project_name]));
  const refresh = () => render();
  const picker = h('select', { id: 'fl-project', 'aria-label': 'Project for the new file' },
    projects.map((p) => h('option', { value: p.id, text: p.project_name })));
  const uploadRow = projects.length
    ? h('div', { class: 'field' }, h('label', { for: 'fl-project', text: 'Add a file to project' }), picker,
      uploadControl(() => projects.find((p) => p.id === picker.value), refresh))
    : h('p', { class: 'note', text: 'Create a project first. Every file belongs to a project.' });
  return h('div', null,
    pageHead(h('h1', { text: 'Files' }), `${files.length} file${files.length === 1 ? '' : 's'} across your projects`),
    h('section', { class: 'card' }, h('h2', { text: 'Upload' }), uploadRow),
    h('section', { class: 'card' }, h('h2', { text: 'All files' }),
      files.length
        ? h('ul', { class: 'list' }, files.map((f) => h('li', null,
          h('div', { class: 'grow' },
            h('span', { class: 'name', text: f.name }),
            h('div', { class: 'muted small', text: `${names.get(f.project_id) || 'Project'} · ${fmtBytes(f.size_bytes)} · ${fmtDate(f.created_at)}` })),
          h('div', { class: 'actions' },
            h('button', { type: 'button', class: 'ghost small', text: 'Download', onclick: () => openFile(f) }),
            h('a', { class: 'btn ghost small', href: `#/projects/${f.project_id}`, text: 'Open project' })))))
        : emptyState('No files yet.')));
}

// ---------- account ----------

async function accountView() {
  const prof = await getProfile(true);
  const profileForm = h('form', { class: 'card' },
    h('h2', { text: 'Your details' }),
    h('div', { class: 'field' }, h('label', { for: 'ac-email', text: 'Email (sign-in address)' }), h('input', { id: 'ac-email', type: 'email', value: user.email, readOnly: true, disabled: true })),
    h('div', { class: 'field' }, h('label', { for: 'ac-name', text: 'Full name' }), h('input', { id: 'ac-name', name: 'full_name', required: true, maxlength: '120', value: prof ? prof.full_name : '' })),
    h('div', { class: 'field' }, h('label', { for: 'ac-biz', text: 'Business name (optional)' }), h('input', { id: 'ac-biz', name: 'business_name', maxlength: '160', value: prof && prof.business_name ? prof.business_name : '' })),
    h('div', { class: 'field' }, h('label', { for: 'ac-phone', text: 'Phone (optional)' }), h('input', { id: 'ac-phone', name: 'phone', maxlength: '30', value: prof && prof.phone ? prof.phone : '' })),
    h('p', { class: 'alert', role: 'alert', hidden: true }),
    h('div', { class: 'actions' }, h('button', { type: 'submit', text: 'Save details' })));
  profileForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(profileForm);
    const msg = profileForm.querySelector('.alert');
    const full_name = String(fd.get('full_name')).trim();
    if (!full_name) { msg.textContent = 'Enter your full name.'; msg.hidden = false; return; }
    try {
      profileCache = await api.saveProfile(user, { full_name, business_name: String(fd.get('business_name')).trim(), phone: String(fd.get('phone')).trim() });
      msg.hidden = true;
      toast('Your details are saved.');
    } catch (err) { msg.textContent = err.message; msg.hidden = false; }
  });

  const pwForm = h('form', { class: 'card' },
    h('h2', { text: 'Change password' }),
    h('div', { class: 'field' }, h('label', { for: 'ac-pw', text: 'New password (at least 8 characters)' }), h('input', { id: 'ac-pw', name: 'password', type: 'password', minlength: '8', required: true, autocomplete: 'new-password' })),
    h('div', { class: 'field' }, h('label', { for: 'ac-pw2', text: 'Confirm new password' }), h('input', { id: 'ac-pw2', name: 'confirm', type: 'password', minlength: '8', required: true, autocomplete: 'new-password' })),
    h('p', { class: 'alert', role: 'alert', hidden: true }),
    h('div', { class: 'actions' }, h('button', { type: 'submit', text: 'Update password' })));
  pwForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(pwForm);
    const msg = pwForm.querySelector('.alert');
    if (String(fd.get('password')) !== String(fd.get('confirm'))) { msg.textContent = 'The two passwords do not match.'; msg.hidden = false; return; }
    try {
      await api.setPassword(String(fd.get('password')));
      pwForm.reset();
      msg.hidden = true;
      toast('Your password is updated.');
    } catch (err) { msg.textContent = friendlyAuthError(err); msg.hidden = false; }
  });

  return h('div', null,
    pageHead(h('h1', { text: 'Account' }), user.email),
    h('div', { class: 'two' }, profileForm, pwForm));
}

// ---------- Founder ----------

async function founderView() {
  if (!isFounder(user)) return notice('Founder only', 'This area is only for the Founder account.', backLink('#/', 'Back to the dashboard'));
  const [projects, clients] = await Promise.all([api.projects(), api.adminClients()]);
  const owners = new Map(clients.filter((c) => c.user_id).map((c) => [c.user_id, c]));
  const quoted = projects.reduce((sum, p) => sum + (Number(p.price) || 0), 0);
  const money = (n) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD' });
  const projectRows = projects.map((p) => {
    const owner = owners.get(p.owner_user_id);
    const status = h('select', { 'aria-label': `Status for ${p.project_name}`, value: p.status }, Object.entries(STATUS_LABELS).map(([v, l]) => h('option', { value: v, text: l })));
    const price = h('input', { type: 'number', min: '0', step: '0.01', value: p.price ?? 0, 'aria-label': `Price for ${p.project_name}` });
    const save = h('button', { type: 'button', class: 'small', text: 'Save', onclick: async () => {
      const amount = Number(price.value);
      if (!Number.isFinite(amount) || amount < 0) { toast('Price must be zero or more.', 'err'); return; }
      try {
        await api.adminUpdateProject(p.id, { status: status.value, price: amount });
        toast('Project updated.');
      } catch (err) { toast(err.message, 'err'); }
    } });
    return h('tr', null,
      h('td', null, h('a', { href: `#/projects/${p.id}`, text: p.project_name })),
      h('td', null, owner ? (owner.full_name || owner.email) : '—'),
      h('td', null, p.service_type || '—'),
      h('td', null, status),
      h('td', null, price),
      h('td', null, save));
  });
  return h('div', null,
    pageHead(h('h1', { text: 'Founder' }), 'All projects and clients. Founder access is free.'),
    h('div', { class: 'grid' },
      h('div', { class: 'kpi' }, h('b', { text: String(projects.length) }), h('span', { text: 'Projects' })),
      h('div', { class: 'kpi' }, h('b', { text: String(clients.length) }), h('span', { text: 'Clients' })),
      h('div', { class: 'kpi' }, h('b', { text: money(quoted) }), h('span', { text: 'Total quoted (all projects)' }))),
    h('section', { class: 'card' }, h('h2', { text: 'Projects' }),
      projects.length
        ? h('div', { class: 'table-wrap' }, h('table', { class: 'stack-phone' },
          h('thead', null, h('tr', null, ...['Project', 'Owner', 'Service', 'Status', 'Price', ''].map((t) => h('th', { text: t })))),
          h('tbody', null, projectRows)))
        : emptyState('No projects yet.')),
    h('section', { class: 'card' }, h('h2', { text: 'Clients' }),
      clients.length
        ? h('div', { class: 'table-wrap' }, h('table', { class: 'stack-phone' },
          h('thead', null, h('tr', null, ...['Name', 'Email', 'Business', 'Joined'].map((t) => h('th', { text: t })))),
          h('tbody', null, clients.map((c) => h('tr', null,
            h('td', null, c.full_name), h('td', null, c.email), h('td', null, c.business_name || '—'), h('td', null, fmtDate(c.created_at)))))))
        : emptyState('No clients yet.')));
}

start();
