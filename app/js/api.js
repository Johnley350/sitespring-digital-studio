// Data layer for the workspace. Every call uses the signed-in Supabase client, so the database's row-level security decides
// what each person can read or change. Nothing here is a second database or a separate permission check.

export const BUCKET = 'project-files';
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
// Video and audio for the Video Creator. Larger than other files, and only these types get the larger limit.
export const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
// Project file storage per client account. The database enforces the same limit on every file record (storage quota migration).
// The Founder's own files are not limited.
export const STORAGE_QUOTA_BYTES = 500 * 1024 * 1024;
export const MEDIA_TYPES = [
  'video/mp4', 'video/webm', 'video/quicktime', 'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4', 'audio/x-m4a', 'audio/webm',
];
export const ALLOWED_TYPES = [
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml', 'application/pdf',
  'text/plain', 'text/csv', 'application/json', 'application/zip', ...MEDIA_TYPES,
];

export function sizeLimitFor(type) {
  return MEDIA_TYPES.includes(type) ? MAX_MEDIA_BYTES : MAX_FILE_BYTES;
}

export function isFounder(user) {
  return !!(user && user.app_metadata && user.app_metadata.role === 'admin');
}

export function checkUpload(file) {
  if (!file) throw new Error('Choose a file first.');
  if (file.size === 0) throw new Error('This file is empty.');
  const type = file.type || 'application/octet-stream';
  if (!ALLOWED_TYPES.includes(type)) {
    throw new Error(`This file type is not allowed (${type}). Use PNG, JPEG, WebP, GIF, SVG, PDF, TXT, CSV, JSON, ZIP, MP4, WebM, MOV, MP3, WAV, OGG or M4A.`);
  }
  if (file.size > sizeLimitFor(type)) {
    throw new Error(MEDIA_TYPES.includes(type) ? 'Video and audio files can be up to 50 MB.' : 'Files can be up to 10 MB.');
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

  // Writes one project row. With expectedUpdatedAt, the write applies only if the row is still the version the caller last
  // read or wrote. Otherwise nothing is written, and the error has conflict set so the editor stops saving instead.
  const writeProject = async (id, patch, expectedUpdatedAt) => {
    let query = sb.from('projects').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
    if (expectedUpdatedAt) query = query.eq('updated_at', expectedUpdatedAt);
    const row = check(await query.select('*').maybeSingle(), 'Saving the project');
    if (row) return row;
    if (!expectedUpdatedAt) throw new Error('Saving the project: this project could not be found.');
    const conflict = new Error('This project was changed in another tab or window. Reload to see the latest version.');
    conflict.conflict = true;
    throw conflict;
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

    async saveProject(id, patch, expectedUpdatedAt) {
      return writeProject(id, patch, expectedUpdatedAt);
    },

    async deleteProject(user, project) {
      // Only the Founder deletes projects. The database enforces the same rule; this check stops a client before any file is removed.
      if (!isFounder(user)) throw new Error('Only the Founder can delete a project.');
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

    async uploadFile(user, project, file, name, options = {}) {
      checkUpload(file);
      const fileName = (name || file.name || 'file').slice(0, 180);
      const ext = ((file.name || '').match(/\.[A-Za-z0-9]{1,8}$/) || [''])[0].toLowerCase();
      const type = file.type || 'application/octet-stream';
      // A file the Founder keeps private belongs to the Founder, so the client never sees it. Any other file belongs to the project's
      // owner, so the client can see and download what the Founder adds to their project. Both writes use the admin policies.
      const ownerId = options.privateToFounder ? user.id : ((project && project.owner_user_id) || user.id);
      // Storage quota, checked before anything is uploaded. The database checks the same limit when the file record is saved,
      // and that check is the one that holds. The Founder's own files are not limited.
      if (!(isFounder(user) && ownerId === user.id)) {
        const records = check(await sb.from('project_files').select('size_bytes').eq('owner_user_id', ownerId), 'Checking storage');
        const used = records.reduce((sum, r) => sum + Number(r.size_bytes || 0), 0);
        if (used + file.size > STORAGE_QUOTA_BYTES) {
          throw new Error(`Storage limit reached: this account has used ${Math.round(used / 1048576)} MB of its ${STORAGE_QUOTA_BYTES / 1048576} MB project storage. Delete files to make room.`);
        }
      }
      const path = `${ownerId}/${project.id}/${crypto.randomUUID()}${ext}`;
      const up = await sb.storage.from(BUCKET).upload(path, file, { contentType: type, upsert: false });
      if (up.error) throw new Error(`Uploading ${fileName}: ${up.error.message}`);
      const row = await sb.from('project_files').insert({
        project_id: project.id,
        owner_user_id: ownerId,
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

    async adminUpdateProject(id, patch, expectedUpdatedAt) {
      return writeProject(id, patch, expectedUpdatedAt);
    },
  };
}
