/**
 * GRIEVANCE REDRESSAL SYSTEM — app.js
 * All shared frontend logic: API, Auth, Utilities, Notifications
 */

// ════════════════════════════════════════════════════════════
// CONFIG
// ════════════════════════════════════════════════════════════

const BASE_URL  = 'http://localhost:3000';   // Backend base URL
const API_URL   = `${BASE_URL}/api`;          // API prefix — adjust to match your backend
const FILE_BASE = `${BASE_URL}/`;             // Stored file_path already includes uploads path

/** Officer map from category to officer name */
const OFFICER_MAP = {
  'Academic':       'Academic Coordinator',
  'Hostel':         'Hostel Warden',
  'Examination':    'Exam Cell Officer',
  'Infrastructure': 'Maintenance Officer',
  'Administration': 'Admin Office',
  'Other':          'General Officer',
};

/** All officer options for admin dropdown */
const OFFICER_OPTIONS = Object.values(OFFICER_MAP);

/** Status → tab key mapping for student dashboard */
const STATUS_TABS = [
  { tab: 'pending',         status: 'Pending' },
  { tab: 'in-progress',     status: 'In Progress' },
  { tab: 'needs-more-info', status: 'Needs More Info' },
  { tab: 'awaiting',        status: 'Awaiting Confirmation' },
  { tab: 'resolved',        status: 'Resolved' },
  { tab: 'rejected',        status: 'Rejected' },
];


// ════════════════════════════════════════════════════════════
// AUTH — Session Management
// ════════════════════════════════════════════════════════════

const Auth = {
  /**
   * Store session data returned from login endpoint.
   * Expected shape: { token, role, user_id, name, username, force_password_change }
   */
  setSession(data) {
    localStorage.setItem('grs_token',           data.token || this.getToken());
    localStorage.setItem('grs_role',            data.role || this.getRole() || 'student');
    localStorage.setItem('grs_user_id',         data.user_id || data.id || this.getUserId());
    localStorage.setItem('grs_name',            firstText(data.name, this.getName()));
    localStorage.setItem('grs_registration_no', firstText(data.registration_no, data.username, this.getRegistrationNo()));
    localStorage.setItem('grs_department',      firstText(data.department, this.getDepartment()));
  },

  getToken()   { return localStorage.getItem('grs_token')   || ''; },
  getRole()    { return localStorage.getItem('grs_role')    || ''; },
  getUserId()  { return localStorage.getItem('grs_user_id') || ''; },
  getName()    { return localStorage.getItem('grs_name')    || ''; },
  getRegistrationNo() { return localStorage.getItem('grs_registration_no') || ''; },
  getDepartment() { return localStorage.getItem('grs_department') || ''; },

  isLoggedIn() { return !!this.getToken(); },

  clear() {
    ['grs_token','grs_role','grs_user_id','grs_name','grs_registration_no','grs_department'].forEach(k => localStorage.removeItem(k));
  }
};

function protectPage(role) {
  const allowedRoles = Array.isArray(role) ? role : role ? [role] : [];
  if (!Auth.isLoggedIn() || (allowedRoles.length && !allowedRoles.includes(Auth.getRole()))) {
    window.location.href = 'login.html';
    return false;
  }
  return true;
}

function dashboardPathForRole(role) {
  if (role === 'admin') return 'admin.html';
  if (role === 'officer') return 'officer.html';
  return 'dashboard.html';
}


// ════════════════════════════════════════════════════════════
// HTTP HELPER
// ════════════════════════════════════════════════════════════

/**
 * Core fetch wrapper.
 * @param {string} endpoint  — relative path, e.g. '/auth/login'
 * @param {object} options   — fetch options override
 * @returns {Promise<any>}   — parsed JSON response
 * @throws {Error}           — with message from API or network
 */
async function request(endpoint, options = {}) {
  const url = `${API_URL}${endpoint}`;
  const token = Auth.getToken();

  const headers = { ...(options.headers || {}) };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  // Only set Content-Type JSON when body is not FormData
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }

  let res;
  try {
    res = await fetch(url, { ...options, headers });
  } catch (networkErr) {
    throw new Error('Network error — please check your connection and ensure the server is running.');
  }

  let data;
  try {
    data = await res.json();
  } catch {
    if (!res.ok) throw new Error(`Server error: ${res.status} ${res.statusText}`);
    return {};
  }

  if (!res.ok) {
    // Extract a meaningful message from the response
    const msg = data.message || data.error || data.detail || `Request failed (${res.status})`;
    throw new Error(msg);
  }

  return data;
}


// ════════════════════════════════════════════════════════════
// API — All Endpoints
// ════════════════════════════════════════════════════════════

const API = {

  // ── Authentication ────────────────────────────────────────

  /**
   * POST /auth/login
   * Body: { username, password }
   */
  async login(body) {
    const data = await request('/auth/login', { method: 'POST', body });
    if (!data || !data.token) {
      throw new Error('Login failed: server did not return a token.');
    }
    return data;
  },

  /**
   * POST /auth/change-password
   * Body: { new_password }
   */
  changePassword(body) {
    return request('/auth/change-password', { method: 'POST', body });
  },

  /**
   * GET /auth/profile — current logged-in user info
   */
  getProfile() {
    return request('/auth/profile');
  },

  // ── Student Grievances ────────────────────────────────────

  /**
   * GET /grievances — student's own grievances
   */
  getGrievances() {
    return request('/grievances');
  },

  /**
   * GET /grievances/:id
   */
  getGrievance(id) {
    return request(`/grievances/${id}`);
  },

  /**
   * POST /grievances
   * Body: FormData (title, category, priority, description, file?)
   */
  submitGrievance(formData) {
    return request('/grievances', { method: 'POST', body: formData });
  },

  /**
   * POST /grievances/:id/reupload
   * Body: FormData (message?, file?)
   */
  reuploadFile(id, formData) {
    return request(`/grievances/${id}/reupload`, { method: 'POST', body: formData });
  },

  /**
   * POST /grievances/:id/confirm
   * Body: { confirmed: true|false }
   * true  → Resolved
   * false → Reopened (priority HIGH)
   */
  confirmResolution(id, confirmed) {
    return request(`/grievances/${id}/confirm`, {
      method: 'POST',
      body: { confirmed }
    });
  },

  // ── Admin Grievances ──────────────────────────────────────

  /**
   * GET /admin/grievances — all grievances for admin
   */
  getAdminGrievances(sort = 'latest') {
    const qs = sort ? `?sort=${encodeURIComponent(sort)}` : '';
    return request(`/admin/grievances${qs}`);
  },

  /**
   * GET /admin/grievances/:id
   */
  getGrievanceAdmin(id) {
    return request(`/admin/grievances/${id}`);
  },

  /**
   * PUT /admin/grievances/:id/status
   * Body: { status, remark? }
   */
  updateStatus(id, body) {
    return request(`/admin/grievances/${id}/status`, {
      method: 'PUT',
      body
    });
  },

  /**
   * PUT /admin/grievances/:id/officer
   * Body: { officer }
   */
  assignOfficer(id, body) {
    return request(`/admin/grievances/${id}/officer`, {
      method: 'PUT',
      body
    });
  },

  /**
   * POST /admin/grievances/:id/remarks
   * Body: { message }
   */
  addRemarks(id, body) {
    return request(`/admin/grievances/${id}/remarks`, {
      method: 'POST',
      body
    });
  },

  /**
   * GET /admin/officers — officer accounts for assignment
   */
  getOfficerDirectory(category = '') {
    const qs = category ? `?category=${encodeURIComponent(category)}` : '';
    return request(`/admin/officers${qs}`);
  },

  // ── Officer Grievances ────────────────────────────────────

  /**
   * GET /officer/grievances — grievances assigned to logged-in officer
   */
  getOfficerGrievances(sort = 'latest') {
    const qs = sort ? `?sort=${encodeURIComponent(sort)}` : '';
    return request(`/officer/grievances${qs}`);
  },

  /**
   * GET /officer/grievances/:id
   */
  getOfficerGrievance(id) {
    return request(`/officer/grievances/${id}`);
  },

  /**
   * PUT /officer/grievances/:id/status
   * Body: { status, remark? }
   */
  updateOfficerStatus(id, body) {
    return request(`/officer/grievances/${id}/status`, {
      method: 'PUT',
      body
    });
  },

  // ── History ───────────────────────────────────────────────

  /**
   * GET /grievances/:id/history
   */
  getHistory(id) {
    return request(`/grievances/${id}/history`);
  },

  // ── Notifications ─────────────────────────────────────────

  /**
   * GET /notifications
   */
  getNotifications() {
    return request('/notifications');
  },

  /**
   * POST /notifications/read-all
   */
  markNotificationsRead() {
    return request('/notifications/read-all', { method: 'POST' });
  },
};


// ════════════════════════════════════════════════════════════
// LOGOUT
// ════════════════════════════════════════════════════════════

async function handleLogout() {
  try { await request('/auth/logout', { method: 'POST' }); } catch {}
  Auth.clear();
  window.location.href = 'login.html';
}


// ════════════════════════════════════════════════════════════
// NOTIFICATIONS / TOAST SYSTEM
// ════════════════════════════════════════════════════════════

/**
 * Show a toast notification.
 * @param {string} title
 * @param {string} message
 * @param {'success'|'error'|'warning'|'info'} type
 * @param {number} duration — ms before auto-dismiss (default 4500)
 */
function showToast(title, message, type = 'info', duration = 4500) {
  const area = document.getElementById('notification-area');
  if (!area) return;

  const icons = { success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️' };
  const icon  = icons[type] || 'ℹ️';

  const toast = document.createElement('div');
  toast.className = `notification-toast toast-${type}`;
  toast.innerHTML = `
    <span class="toast-icon">${icon}</span>
    <div class="toast-body">
      <div class="toast-title">${escHtml(title)}</div>
      ${message ? `<div class="toast-msg">${escHtml(message)}</div>` : ''}
    </div>
    <button class="toast-close" onclick="dismissToast(this.parentElement)">✕</button>
  `;

  area.appendChild(toast);

  // Auto-dismiss
  const timer = setTimeout(() => dismissToast(toast), duration);
  toast._timer = timer;
}

function dismissToast(toast) {
  if (!toast || !toast.parentElement) return;
  clearTimeout(toast._timer);
  toast.style.opacity = '0';
  toast.style.transform = 'translateX(30px)';
  setTimeout(() => toast.remove(), 300);
}


// ════════════════════════════════════════════════════════════
// MODAL HELPERS
// ════════════════════════════════════════════════════════════

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
}

// Close modal when clicking overlay background
document.addEventListener('click', function(e) {
  if (e.target.classList.contains('modal-overlay')) {
    e.target.classList.add('hidden');
  }
});

// Close modal on Escape key
document.addEventListener('keydown', function(e) {
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-overlay:not(.hidden)').forEach(m => m.classList.add('hidden'));
  }
});


// ════════════════════════════════════════════════════════════
// UTILITY — Rendering Helpers
// ════════════════════════════════════════════════════════════

/**
 * Escape HTML to prevent XSS.
 */
function escHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

function hasText(value) {
  return String(value || '').trim().length > 0;
}

function firstText(...values) {
  for (const value of values) {
    if (hasText(value)) return String(value).trim();
  }
  return '';
}

function fileUrl(filePath) {
  const path = String(filePath || '').trim();
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  return `${FILE_BASE}${path.replace(/^\/+/, '')}`;
}

function grievanceAdminMessage(grievance) {
  return firstText(grievance?.admin_message, grievance?.admin_remarks);
}

function grievanceStudentResponse(grievance) {
  return firstText(grievance?.student_response);
}

function grievanceOriginalFile(grievance) {
  return firstText(grievance?.file_path);
}

function grievanceStudentFile(grievance) {
  return firstText(grievance?.student_file_path);
}

function grievanceDetailsUrl(id) {
  return `grievance-details.html?id=${encodeURIComponent(id)}`;
}

function toggleDescription(btn, contentId) {
  const content = document.getElementById(contentId);
  if (!btn || !content) return;
  const hidden = content.classList.toggle('hidden');
  btn.textContent = hidden ? 'Show Description' : 'Hide Description';
  btn.setAttribute('aria-expanded', String(!hidden));
}

function renderDescriptionBlock(contentId, description, label = 'Description') {
  if (!hasText(description)) return '';
  return `
    <div class="card-field collapsible-block">
      <div class="field-label-row">
        <label>${escHtml(label)}</label>
        <button type="button" class="btn btn-ghost btn-sm btn-inline-toggle" aria-expanded="false" onclick="toggleDescription(this, '${escHtml(contentId)}')">Show Description</button>
      </div>
      <div id="${escHtml(contentId)}" class="description-content hidden">
        <p>${escHtml(description)}</p>
      </div>
    </div>
  `;
}

function renderMessageBlock(label, message, cssClass = '') {
  if (!hasText(message)) return '';
  const className = ['message-block', cssClass].filter(Boolean).join(' ');
  return `
    <div class="card-field">
      <label>${escHtml(label)}</label>
      <div class="${escHtml(className)}"><p>${escHtml(message)}</p></div>
    </div>
  `;
}

function renderAttachmentBlock(label, filePath, buttonLabel = 'View File') {
  if (!hasText(filePath)) return '';
  return `
    <div class="card-field">
      <label>${escHtml(label)}</label>
      <a class="btn btn-view-file btn-sm" href="${escHtml(fileUrl(filePath))}" target="_blank">${escHtml(buttonLabel)}</a>
    </div>
  `;
}

function normalizeStatus(status) {
  return (status || '').trim().toLowerCase();
}

/**
 * Format an ISO date string to a readable local format.
 */
function formatDate(dateStr) {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-IN', {
      year:   'numeric',
      month:  'short',
      day:    '2-digit',
      hour:   '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

/**
 * Return a status badge HTML string.
 */
function statusBadge(status) {
  const classMap = {
    [normalizeStatus('Pending')]:               'badge-pending',
    [normalizeStatus('In Progress')]:           'badge-in-progress',
    [normalizeStatus('Needs More Info')]:       'badge-needs-more-info',
    [normalizeStatus('Awaiting Confirmation')]: 'badge-awaiting',
    [normalizeStatus('Resolved')]:              'badge-resolved',
    [normalizeStatus('Reopened')]:              'badge-reopened',
    [normalizeStatus('Rejected')]:              'badge-rejected',
  };
  const cls = classMap[normalizeStatus(status)] || 'badge-pending';
  return `<span class="badge ${cls}">${escHtml(status)}</span>`;
}

/**
 * Return a priority CSS class.
 */
function priorityClass(priority) {
  const map = { Low: 'priority-low', Medium: 'priority-medium', High: 'priority-high' };
  return map[priority] || 'priority-medium';
}


// ════════════════════════════════════════════════════════════
// UTILITY — File Upload Helpers (shared)
// ════════════════════════════════════════════════════════════

/**
 * Generic file select handler. Updates info display.
 * @param {HTMLInputElement} input
 * @param {string} infoId — element id of info display div
 */
function handleFileSelect(input, infoId) {
  const file = input.files[0];
  if (!file) return;
  const info = document.getElementById(infoId);
  if (!info) return;

  // Attempt to find the name span inside
  const nameEl = info.querySelector('span');
  if (nameEl) nameEl.textContent = file.name;

  info.classList.remove('hidden');
}

/**
 * Validate file size (max 10 MB).
 */
function validateFileSize(file, maxMB = 10) {
  if (!file) return true;
  if (file.size > maxMB * 1024 * 1024) {
    showToast('File Too Large', `Maximum file size is ${maxMB} MB.`, 'error');
    return false;
  }
  return true;
}


// ════════════════════════════════════════════════════════════
// POLISHED ERROR DISPLAY
// ════════════════════════════════════════════════════════════

/**
 * Show error inside a form error element.
 * @param {string|HTMLElement} elOrId
 * @param {string} message
 */
function showFormError(elOrId, message) {
  const el = typeof elOrId === 'string' ? document.getElementById(elOrId) : elOrId;
  if (!el) return;
  el.textContent = message;
  el.style.display = 'block';
}

function clearFormError(elOrId) {
  const el = typeof elOrId === 'string' ? document.getElementById(elOrId) : elOrId;
  if (!el) return;
  el.textContent = '';
  el.style.display = 'none';
}

function friendlyError(err, fallback = 'Something went wrong. Please try again.') {
  const msg = err?.message || fallback;
  if (/network/i.test(msg)) return 'Unable to reach the server. Please check your connection and try again.';
  if (/unauthorized|forbidden|token/i.test(msg)) return 'Your session may have expired. Please sign in again.';
  if (/failed to fetch/i.test(msg)) return 'Unable to connect right now. Please try again in a moment.';
  return msg || fallback;
}


// ════════════════════════════════════════════════════════════
// INIT — Auto-detect role, guard pages
// ════════════════════════════════════════════════════════════

(function init() {
  // Attach global error handler to catch uncaught promise rejections
  window.addEventListener('unhandledrejection', function(evt) {
    const msg = evt.reason?.message || 'An unexpected error occurred.';
    // Only show if not a typical abort
    if (!msg.includes('aborted') && !msg.includes('abort')) {
      showToast('Unexpected Error', msg, 'error');
    }
  });
})();
