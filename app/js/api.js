// Data layer for the workspace. Every call uses the signed-in Supabase client, so the database's row-level security decides
// what each person can read or change. Nothing here is a second database or a separate permission check.

export const BUCKET = 'project-files';
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_TYPES = [
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml', 'application/pdf',
  'text/plain', 'text/csv', 'application/json', 'application/zip',
];

export function isFounder(user) {
  return !!(user && user.app_metadata && user.app_metadata.role === 'admin');
}

export function checkUpload(file) {
  if (!file) throw new Error('Choose a file first.');
  if (file.size === 0) throw new Error('This file is empty.');
  if (file.size > MAX_FILE_BYTES) throw new Error('Files can be up to 10 MB.');
  const type = file.type || 'application/octet-stream';
  if (!ALLOWED_TYPES.includes(type)) {
    throw new Error(`This file type is not allowed (${type}). Use PNG, JPEG, WebP, GIF, SVG, PDF, TXT, CSV, JSON or ZIP.`);
  }
}

export function friendlyAuthError(error) {
  const message = (error && error.message) || 'Something went wrong. Try again.';
  if (/invalid login credentials/i.test(message)) return 'Email or password is not right.';
  if (/email not confirmed/i.test(message)) return 'Confirm your email first. Use the link in the message we sent you.';
  if (/password should be at least/i.test(message)) return 'Use a password of at least 8 characters.';
  if (/already registered|already been registered/i.test(message)) return 'An account with this email already exists. Sign in instead.';
  return message;
}

export function createApi(sb) {
  const check = (res, action) => {
    if (res.error) throw new Error(`${action}: ${res.error.message}`);
    return res.data;
  };

  return {
    sb,

    async session() {
      const { data, error } = await sb.auth.getSession();
      if (error) throw error;
      return data.session;
    },

    onAuthChange(fn) {
      const { data } = sb.auth.onAuthStateChange((event, session) => fn(session, event));
      return data.subscription;
    },

    async signIn(email, password) {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return data;
    },

    async signUp(email, password, fullName) {
      const { data, error } = await sb.auth.signUp({ email, password, options: { data: { full_name: fullName } } });
      if (error) throw error;
      return data;
    },

    async signOut() {
      const { error } = await sb.auth.signOut();
      if (error) throw error;
    },

    async sendReset(email) {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split('#')[0] });
      if (error) throw error;
    },

    async setPassword(password) {
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw error;
    },

    // Account profile: one clients row per sign-in (clients.user_id).
    async profile(userId) {
      return check(await sb.from('clients').select('id, full_name, email, phone, business_name, created_at').eq('user_id', userId).maybeSingle(), 'Loading your profile');
    },

    async saveProfile(user, values) {
      const existing = await this.profile(user.id);
      const row = { full_name: values.full_name, business_name: values.business_name || null, phone: values.phone || null };
      if (existing) {
        return check(await sb.from('clients').update(row).eq('id', existing.id).select('*').single(), 'Saving your profile');
      }
      return check(await sb.from('clients').insert({ ...row, email: user.email, user_id: user.id }).select('*').single(), 'Saving your profile');
    },

    async projects() {
      return check(await sb.from('projects')
        .select('id, project_name, service_type, service_key, description, status, price, owner_user_id, tool_data, created_at, updated_at')
        .order('updated_at', { ascending: false }), 'Loading projects');
    },

    async project(id) {
      return check(await sb.from('projects').select('*').eq('id', id).maybeSingle(), 'Opening the project');
    },

    async createProject(user, service, name) {
      return check(await sb.from('projects').insert({
        project_name: name,
        service_type: service.label,
        service_key: service.key,
        description: '',
        status: 'pending',
        owner_user_id: user.id,
        tool_data: service.defaults(),
      }).select('*').single(), 'Creating the project');
    },

    async saveProject(id, patch) {
      return check(await sb.from('projects').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).select('*').single(), 'Saving the project');
    },

    async deleteProject(project) {
      const files = check(await sb.from('project_files').select('id, storage_path').eq('project_id', project.id), 'Finding the project files');
      const paths = files.map((f) => f.storage_path);
      for (let i = 0; i < paths.length; i += 100) {
        const res = await sb.storage.from(BUCKET).remove(paths.slice(i, i + 100));
        if (res.error) throw new Error(`Removing project files: ${res.error.message}`);
      }
      const deleted = check(await sb.from('projects').delete().eq('id', project.id).select('id'), 'Deleting the project');
      if (!deleted.length) throw new Error('This project could not be deleted.');
    },

    async files(projectId) {
      let query = sb.from('project_files').select('id, project_id, name, mime_type, size_bytes, storage_path, created_at').order('created_at', { ascending: false });
      if (projectId) query = query.eq('project_id', projectId);
      return check(await query, 'Loading files');
    },

    async uploadFile(user, project, file, name) {
      checkUpload(file);
      const fileName = (name || file.name || 'file').slice(0, 180);
      const ext = ((file.name || '').match(/\.[A-Za-z0-9]{1,8}$/) || [''])[0].toLowerCase();
      const type = file.type || 'application/octet-stream';
      const path = `${user.id}/${project.id}/${crypto.randomUUID()}${ext}`;
      const up = await sb.storage.from(BUCKET).upload(path, file, { contentType: type, upsert: false });
      if (up.error) throw new Error(`Uploading ${fileName}: ${up.error.message}`);
      const row = await sb.from('project_files').insert({
        project_id: project.id,
        owner_user_id: user.id,
        name: fileName,
        mime_type: type,
        size_bytes: file.size,
        storage_path: path,
      }).select('*').single();
      if (row.error) {
        await sb.storage.from(BUCKET).remove([path]);
        throw new Error(`Saving ${fileName}: ${row.error.message}`);
      }
      return row.data;
    },

    async fileLink(file) {
      const res = await sb.storage.from(BUCKET).createSignedUrl(file.storage_path, 300, { download: file.name });
      if (res.error) throw new Error(`Opening ${file.name}: ${res.error.message}`);
      return res.data.signedUrl;
    },

    async deleteFile(file) {
      const removed = await sb.storage.from(BUCKET).remove([file.storage_path]);
      if (removed.error) throw new Error(`Removing ${file.name}: ${removed.error.message}`);
      const rows = check(await sb.from('project_files').delete().eq('id', file.id).select('id'), 'Removing the file record');
      if (!rows.length) throw new Error('This file record could not be removed.');
    },

    async adminClients() {
      return check(await sb.from('clients').select('id, full_name, email, business_name, user_id, created_at').order('created_at', { ascending: false }), 'Loading clients');
    },

    async adminUpdateProject(id, patch) {
      return check(await sb.from('projects').update(patch).eq('id', id).select('*').single(), 'Updating the project');
    },
  };
}
