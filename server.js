const express = require('express');
const mysql = require('mysql2/promise');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const crypto = require('crypto');
const cors = require('cors');

let Json2CsvParser = null;
try {
  ({ Parser: Json2CsvParser } = require('json2csv'));
} catch (err) {
  console.warn('json2csv is not installed yet. Falling back to the built-in CSV formatter.');
}

const app = express();

const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index === -1) continue;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key && !process.env[key]) process.env[key] = value;
  }
}

const PORT = process.env.PORT || 3000;
const AUTH_COOKIE_NAME = 'grs_token';

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ================= STATIC FILES =================

const uploadDir = path.join(__dirname, 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

app.use(express.static(path.join(__dirname, 'frontend')));
app.use('/uploads', express.static(uploadDir));

// ================= DATABASE =================

const db = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'grievance_system',
  waitForConnections: true,
  connectTimeout: 10000,
  connectionLimit: 10
});

const schema = {
  users: new Set(),
  grievances: new Set(),
  grievance_history: new Set()
};

async function refreshColumns(table) {
  const [rows] = await db.query(
    `
      SELECT COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
    `,
    [table]
  );
  schema[table] = new Set(rows.map(row => row.COLUMN_NAME));
}

function hasColumn(table, column) {
  return schema[table] && schema[table].has(column);
}

function quoted(column) {
  return `\`${column}\``;
}

async function ensureColumn(table, column, definition) {
  if (hasColumn(table, column)) return;
  await db.query(`ALTER TABLE \`${table}\` ADD COLUMN ${quoted(column)} ${definition}`);
  await refreshColumns(table);
}

async function ensureUniqueIndex(table, indexName, column) {
  const [rows] = await db.query(
    `
      SELECT INDEX_NAME
      FROM INFORMATION_SCHEMA.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND INDEX_NAME = ?
    `,
    [table, indexName]
  );

  if (rows.length) return;

  try {
    await db.query(`ALTER TABLE \`${table}\` ADD UNIQUE KEY \`${indexName}\` (${quoted(column)})`);
  } catch (err) {
    console.warn(`Could not add unique index ${indexName}:`, err.message);
  }
}

async function ensureUsersTable() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(255) NOT NULL DEFAULT '',
      registration_no VARCHAR(100) NULL,
      department VARCHAR(100) NULL,
      email VARCHAR(255) NULL,
      password VARCHAR(255) NOT NULL,
      role VARCHAR(20) NOT NULL DEFAULT 'student',
      must_change_password TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await refreshColumns('users');
  await ensureColumn('users', 'name', "VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn('users', 'registration_no', 'VARCHAR(100) NULL');
  await ensureColumn('users', 'department', 'VARCHAR(100) NULL');
  await ensureColumn('users', 'password', "VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn('users', 'role', "VARCHAR(20) NOT NULL DEFAULT 'student'");
  await ensureColumn('users', 'must_change_password', 'TINYINT(1) NOT NULL DEFAULT 1');

  if (hasColumn('users', 'email')) {
    await db.query(`
      UPDATE users
      SET registration_no = email
      WHERE (registration_no IS NULL OR registration_no = '')
        AND email IS NOT NULL
        AND email <> ''
    `);
  }

  await db.query(`
    UPDATE users
    SET role = 'student'
    WHERE role IS NULL OR role = ''
  `);
  await db.query(`
    UPDATE users
    SET must_change_password = 1
    WHERE role = 'student' AND must_change_password IS NULL
  `);

  await ensureUniqueIndex('users', 'users_registration_no_unique', 'registration_no');
}

async function ensureGrievancesTable() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS grievances (
      id INT AUTO_INCREMENT PRIMARY KEY,
      title VARCHAR(255) NOT NULL,
      description TEXT NOT NULL,
      category VARCHAR(100) NULL,
      priority VARCHAR(50) NOT NULL DEFAULT 'Medium',
      status VARCHAR(50) NOT NULL DEFAULT 'Pending',
      additional_info TEXT NULL,
      file_path VARCHAR(500) NULL,
      user_id INT NULL,
      assigned_to VARCHAR(255) NULL,
      remarks TEXT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await refreshColumns('grievances');
  await ensureColumn('grievances', 'title', "VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn('grievances', 'description', 'TEXT NULL');
  await ensureColumn('grievances', 'category', 'VARCHAR(100) NULL');
  await ensureColumn('grievances', 'priority', "VARCHAR(50) NOT NULL DEFAULT 'Medium'");
  await ensureColumn('grievances', 'status', "VARCHAR(50) NOT NULL DEFAULT 'Pending'");
  await ensureColumn('grievances', 'additional_info', 'TEXT NULL');
  await ensureColumn('grievances', 'file_path', 'VARCHAR(500) NULL');
  await ensureColumn('grievances', 'user_id', 'INT NULL');
  await ensureColumn('grievances', 'assigned_to', 'VARCHAR(255) NULL');
  await ensureColumn('grievances', 'remarks', 'TEXT NULL');
  await ensureColumn('grievances', 'admin_message', 'TEXT NULL');
  await ensureColumn('grievances', 'student_response', 'TEXT NULL');
  await ensureColumn('grievances', 'student_file_path', 'VARCHAR(500) NULL');
  await ensureColumn('grievances', 'created_at', 'DATETIME DEFAULT CURRENT_TIMESTAMP');
  await ensureColumn('grievances', 'updated_at', 'DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
}

async function ensureHistoryTable() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS grievance_history (
      id INT AUTO_INCREMENT PRIMARY KEY,
      grievance_id INT NOT NULL,
      status VARCHAR(50) NOT NULL,
      remarks TEXT NOT NULL,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await refreshColumns('grievance_history');
  await ensureColumn('grievance_history', 'grievance_id', 'INT NULL');
  await ensureColumn('grievance_history', 'status', "VARCHAR(50) NOT NULL DEFAULT 'Updated'");
  await ensureColumn('grievance_history', 'remarks', 'TEXT NULL');
  await ensureColumn('grievance_history', 'timestamp', 'DATETIME DEFAULT CURRENT_TIMESTAMP');
  await ensureColumn('grievance_history', 'created_at', 'DATETIME DEFAULT CURRENT_TIMESTAMP');
  await ensureColumn('grievance_history', 'updated_at', 'DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
}

async function seedUser({ name, registration_no, password, role, must_change_password, department }) {
  const columns = ['name', 'registration_no', 'password', 'role', 'must_change_password'];
  const values = [name, registration_no, password, role, must_change_password ? 1 : 0];

  if (hasColumn('users', 'department')) {
    columns.push('department');
    values.push(department || null);
  }

  if (hasColumn('users', 'email')) {
    columns.push('email');
    values.push(`${registration_no}@seed.local`);
  }

  const placeholders = columns.map(() => '?').join(', ');
  const updates = [
    'name = VALUES(name)',
    'role = VALUES(role)',
    'must_change_password = VALUES(must_change_password)'
  ];

  if (hasColumn('users', 'department')) {
    updates.push('department = VALUES(department)');
  }

  await db.query(
    `
      INSERT INTO users (${columns.map(quoted).join(', ')})
      VALUES (${placeholders})
      ON DUPLICATE KEY UPDATE ${updates.join(', ')}
    `,
    values
  );
}

async function seedData() {
  await seedUser({
    name: 'Demo Student One',
    registration_no: 'student01',
    password: 'student123',
    role: 'student',
    must_change_password: true
  });

  await seedUser({
    name: 'Demo Student Two',
    registration_no: 'student02',
    password: 'student123',
    role: 'student',
    must_change_password: true
  });

  await seedUser({
    name: 'Admin One',
    registration_no: 'admin1',
    password: 'admin123',
    role: 'admin',
    must_change_password: false
  });

  await seedUser({
    name: 'Admin Two',
    registration_no: 'admin2',
    password: 'admin123',
    role: 'admin',
    must_change_password: false
  });

  const officerSeeds = [
    ['Arjun Mehta', 'acad01', 'Academic'],
    ['Priya Sharma', 'acad02', 'Academic'],
    ['Rakesh Yadav', 'hostel01', 'Hostel'],
    ['Sneha Nair', 'hostel02', 'Hostel'],
    ['Vivek Kulkarni', 'exam01', 'Examination'],
    ['Neha Verma', 'exam02', 'Examination'],
    ['Rahul Singh', 'infra01', 'Infrastructure'],
    ['Pooja Das', 'infra02', 'Infrastructure'],
    ['Sandeep Patel', 'adminops01', 'Administration'],
    ['Kavita Joshi', 'adminops02', 'Administration'],
    ['Amit Chatterjee', 'general01', 'Other'],
    ['Meera Iyer', 'general02', 'Other']
  ];

  for (const [name, registration_no, department] of officerSeeds) {
    await seedUser({
      name,
      registration_no,
      password: 'officer123',
      role: 'officer',
      must_change_password: false,
      department
    });
  }
}

async function initializeDatabase() {
  await db.query('SELECT 1');
  await ensureUsersTable();
  await ensureGrievancesTable();
  await ensureHistoryTable();
  await seedData();
  console.log('Connected to MySQL and verified schema');
}

// ================= FILE UPLOAD =================

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const safeOriginal = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${safeOriginal}`);
  }
});

const upload = multer({ storage });

function storedFilePath(file) {
  return file ? `uploads/${file.filename}` : null;
}

// ================= HELPERS =================

const sessions = new Map();

function clean(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function boolValue(value) {
  if (value === true || value === false) return value;
  if (typeof value === 'string') {
    const lowered = value.toLowerCase().trim();
    if (lowered === 'true') return true;
    if (lowered === 'false') return false;
  }
  return null;
}

function wrap(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (err) {
      next(err);
    }
  };
}

function createToken(user) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, {
    id: user.id,
    role: user.role,
    registration_no: user.registration_no
  });
  return token;
}

function parseCookies(header = '') {
  return header.split(';').reduce((cookies, pair) => {
    const trimmed = pair.trim();
    if (!trimmed) return cookies;

    const separatorIndex = trimmed.indexOf('=');
    if (separatorIndex === -1) return cookies;

    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
    return cookies;
  }, {});
}

function getRequestToken(req) {
  const header = req.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (match) return match[1];

  const cookies = parseCookies(req.headers.cookie || '');
  return cookies[AUTH_COOKIE_NAME] || '';
}

function setAuthCookie(res, token) {
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/'
  });
}

function clearAuthCookie(res) {
  res.clearCookie(AUTH_COOKIE_NAME, { path: '/' });
}

function publicUser(user) {
  return {
    user_id: user.id,
    id: user.id,
    role: user.role || 'student',
    name: user.name || '',
    registration_no: user.registration_no || '',
    department: user.department || '',
    username: user.registration_no || '',
    must_change_password: Boolean(Number(user.must_change_password)),
    force_password_change: Boolean(Number(user.must_change_password))
  };
}

async function getUserById(id) {
  const [rows] = await db.query('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
  return rows[0] || null;
}

async function getOfficerAccount(value) {
  const key = clean(value);
  if (!key) return null;

  const [rows] = await db.query(
    `
      SELECT id, name, registration_no, department, role
      FROM users
      WHERE role = 'officer'
        AND (registration_no = ? OR name = ?)
      ORDER BY CASE WHEN registration_no = ? THEN 0 ELSE 1 END
      LIMIT 1
    `,
    [key, key, key]
  );

  return rows[0] || null;
}

async function getAuthenticatedUser(req) {
  const token = getRequestToken(req);
  if (!token) return null;

  const session = sessions.get(token);
  if (!session) return null;

  req.authToken = token;
  return getUserById(session.id);
}

async function authRequired(req, res, next) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    req.user = user;
    if (req.authToken) setAuthCookie(res, req.authToken);
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user || req.user.role !== role) {
      return res.status(403).json({ message: 'Forbidden' });
    }
    next();
  };
}

function normalizeAdminStatus(status) {
  return clean(status).toLowerCase() === 'resolved' ? 'Awaiting Confirmation' : clean(status);
}

function normalizeRequestedRole(role) {
  const value = clean(role).toLowerCase();
  if (value === 'admin') return 'admin';
  if (value === 'officer') return 'officer';
  if (value === 'student') return 'student';
  return '';
}

function buildAdminOrderBy(sort) {
  if (clean(sort).toLowerCase() === 'priority') {
    return `
      CASE
        WHEN g.priority = 'High' THEN 3
        WHEN g.priority = 'Medium' THEN 2
        WHEN g.priority = 'Low' THEN 1
        ELSE 0
      END DESC,
      g.created_at DESC
    `;
  }

  return 'g.created_at DESC';
}

function assignedOfficerExpr() {
  return hasColumn('grievances', 'assigned_officer')
    ? 'g.`assigned_officer`'
    : 'g.`assigned_to`';
}

function grievanceSelectSql() {
  const assignedExpr = assignedOfficerExpr();
  const remarksExpr = hasColumn('grievances', 'admin_remarks')
    ? 'g.`admin_remarks`'
    : 'g.`remarks`';
  const adminMessageExpr = hasColumn('grievances', 'admin_message')
    ? 'g.`admin_message`'
    : remarksExpr;
  const studentResponseExpr = hasColumn('grievances', 'student_response')
    ? 'g.`student_response`'
    : 'NULL';
  const studentFileExpr = hasColumn('grievances', 'student_file_path')
    ? 'g.`student_file_path`'
    : 'NULL';

  return `
    SELECT
      g.*,
      ${assignedExpr} AS assigned_officer,
      ${assignedExpr} AS assigned_to,
      COALESCE(${adminMessageExpr}, ${remarksExpr}) AS admin_message,
      COALESCE(${adminMessageExpr}, ${remarksExpr}) AS admin_remarks,
      ${studentResponseExpr} AS student_response,
      ${studentFileExpr} AS student_file_path,
      u.name AS student_name,
      u.name AS student,
      u.registration_no
    FROM grievances g
    LEFT JOIN users u ON g.user_id = u.id
  `;
}

async function getGrievance(id) {
  const [rows] = await db.query(`${grievanceSelectSql()} WHERE g.id = ? LIMIT 1`, [id]);
  return rows[0] || null;
}

async function updateGrievanceFields(id, fields) {
  const entries = Object.entries(fields).filter(([column, value]) => {
    return value !== undefined && hasColumn('grievances', column);
  });

  if (hasColumn('grievances', 'updated_at')) {
    entries.push(['updated_at', new Date()]);
  }

  if (!entries.length) return;

  const setSql = entries.map(([column]) => `${quoted(column)} = ?`).join(', ');
  const values = entries.map(([, value]) => value);
  values.push(id);

  await db.query(`UPDATE grievances SET ${setSql} WHERE id = ?`, values);
}

function remarksFields(value) {
  const fields = {};
  if (hasColumn('grievances', 'remarks')) fields.remarks = value;
  if (hasColumn('grievances', 'admin_remarks')) fields.admin_remarks = value;
  return fields;
}

function officerFields(value) {
  const fields = {};
  if (hasColumn('grievances', 'assigned_to')) fields.assigned_to = value;
  if (hasColumn('grievances', 'assigned_officer')) fields.assigned_officer = value;
  return fields;
}

function csvCell(value) {
  const text = value instanceof Date
    ? value.toISOString()
    : value === undefined || value === null
      ? ''
      : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildGrievanceReportCsv(rows) {
  const fields = ['id', 'title', 'category', 'status', 'priority', 'created_at'];
  if (Json2CsvParser) {
    return new Json2CsvParser({ fields }).parse(rows);
  }

  const header = fields.join(',');
  const body = rows.map(row => fields.map(field => csvCell(row[field])).join(',')).join('\n');
  return [header, body].filter(Boolean).join('\n');
}

async function insertHistory(grievanceId, status, remarks) {
  const safeStatus = clean(status) || 'Updated';
  const safeRemarks = clean(remarks) || `Status changed to ${safeStatus}`;

  await db.query(
    `
      INSERT INTO grievance_history (grievance_id, status, remarks, \`timestamp\`)
      VALUES (?, ?, ?, NOW())
    `,
    [grievanceId, safeStatus, safeRemarks]
  );
}

// ================= AUTH HANDLERS =================

async function loginHandler(req, res) {
  const username = clean(req.body.username || req.body.registration_no || req.body.email);
  const password = clean(req.body.password);
  const requestedRole = normalizeRequestedRole(req.body.role);

  if (!username || !password) {
    return res.status(400).json({ message: 'Registration number and password are required' });
  }

  let rows;
  [rows] = await db.query(
    'SELECT * FROM users WHERE registration_no = ? AND password = ? LIMIT 1',
    [username, password]
  );

  if (!rows.length && hasColumn('users', 'email')) {
    [rows] = await db.query(
      'SELECT * FROM users WHERE email = ? AND password = ? LIMIT 1',
      [username, password]
    );
  }

  if (!rows.length) {
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  const user = rows[0];
  if (requestedRole && user.role !== requestedRole) {
    return res.status(401).json({ message: `This account is not registered for the selected ${requestedRole} login.` });
  }
  const token = createToken(user);
  setAuthCookie(res, token);

  res.json({
    token,
    ...publicUser(user),
    message: 'Login successful'
  });
}

async function changePasswordHandler(req, res) {
  const newPassword = clean(req.body.new_password || req.body.password);
  if (!newPassword) {
    return res.status(400).json({ message: 'New password is required' });
  }

  await db.query(
    'UPDATE users SET password = ?, must_change_password = 0 WHERE id = ?',
    [newPassword, req.user.id]
  );

  req.user.must_change_password = 0;
  res.json({ message: 'Password changed successfully', ...publicUser(req.user), must_change_password: false, force_password_change: false });
}

async function profileHandler(req, res) {
  res.json(publicUser(req.user));
}

async function logoutHandler(req, res) {
  const token = getRequestToken(req);
  if (token) sessions.delete(token);
  clearAuthCookie(res);
  res.json({ message: 'Logged out' });
}

async function registerHandler(req, res) {
  const name = clean(req.body.name);
  const registrationNo = clean(req.body.registration_no || req.body.username || req.body.email);
  const email = clean(req.body.email);
  const password = clean(req.body.password);
  const role = clean(req.body.role) === 'admin' ? 'admin' : 'student';

  if (!registrationNo || !password) {
    return res.status(400).json({ message: 'Registration number and password are required' });
  }

  const data = {
    name,
    registration_no: registrationNo,
    password,
    role,
    must_change_password: role === 'student' ? 1 : 0
  };

  if (hasColumn('users', 'email')) data.email = email || registrationNo;

  const columns = Object.keys(data).filter(column => hasColumn('users', column));
  const placeholders = columns.map(() => '?').join(', ');
  const values = columns.map(column => data[column]);

  await db.query(
    `INSERT INTO users (${columns.map(quoted).join(', ')}) VALUES (${placeholders})`,
    values
  );

  res.json({ message: 'User registered successfully' });
}

// ================= GRIEVANCE HANDLERS =================

async function createGrievanceHandler(req, res) {
  const userId = req.user ? req.user.id : clean(req.body.user_id);
  if (!userId) {
    return res.status(400).json({ message: 'User is required' });
  }

  const data = {
    title: clean(req.body.title),
    description: clean(req.body.description),
    category: clean(req.body.category),
    priority: clean(req.body.priority) || 'Medium',
    additional_info: clean(req.body.additional_info),
    file_path: storedFilePath(req.file),
    user_id: userId,
    status: 'Pending'
  };

  if (!data.title || !data.description) {
    return res.status(400).json({ message: 'Title and description are required' });
  }

  const columns = Object.keys(data).filter(column => {
    return hasColumn('grievances', column) && data[column] !== undefined;
  });
  const placeholders = columns.map(() => '?').join(', ');
  const values = columns.map(column => data[column]);

  const [result] = await db.query(
    `INSERT INTO grievances (${columns.map(quoted).join(', ')}) VALUES (${placeholders})`,
    values
  );

  await insertHistory(result.insertId, 'Pending', 'Grievance submitted');
  const grievance = await getGrievance(result.insertId);

  res.json({ message: 'Grievance submitted successfully', grievance, id: result.insertId });
}

async function listUserGrievancesHandler(req, res) {
  const [rows] = await db.query(
    `${grievanceSelectSql()} WHERE g.user_id = ? ORDER BY g.created_at DESC`,
    [req.user.id]
  );
  res.json(rows);
}

async function listGrievancesByUserIdHandler(req, res) {
  const [rows] = await db.query(
    `${grievanceSelectSql()} WHERE g.user_id = ? ORDER BY g.created_at DESC`,
    [req.params.userId]
  );
  res.json(rows);
}

async function getGrievanceHandler(req, res) {
  const grievance = await getGrievance(req.params.id);
  if (!grievance) return res.status(404).json({ message: 'Grievance not found' });
  res.json(grievance);
}

async function getHistoryHandler(req, res) {
  const [rows] = await db.query(
    `
      SELECT
        id,
        grievance_id,
        status,
        remarks,
        remarks AS remark,
        remarks AS message,
        \`timestamp\`,
        created_at,
        updated_at
      FROM grievance_history
      WHERE grievance_id = ?
      ORDER BY COALESCE(created_at, \`timestamp\`, updated_at) ASC
    `,
    [req.params.id || req.params.grievanceId]
  );

  res.json(rows);
}

async function updateStatusHandler(req, res) {
  const status = normalizeAdminStatus(req.body.status);
  const remarks = clean(req.body.remark || req.body.remarks || req.body.message);
  const historyNote = remarks || `Status changed to ${status}`;

  if (!status) {
    return res.status(400).json({ message: 'Status is required' });
  }

  const fields = { status };
  if (remarks) {
    Object.assign(fields, remarksFields(remarks));
    if (hasColumn('grievances', 'admin_message')) fields.admin_message = remarks;
  }

  await updateGrievanceFields(req.params.id, fields);

  await insertHistory(req.params.id, status, historyNote);
  res.json({
    message: 'Updated successfully',
    status,
    admin_message: remarks || undefined,
    remarks: historyNote,
    updated_at: new Date().toISOString()
  });
}

async function legacyAdminUpdateHandler(req, res) {
  const current = await getGrievance(req.params.id);
  if (!current) return res.status(404).json({ message: 'Grievance not found' });

  const status = req.body.status ? normalizeAdminStatus(req.body.status) : current.status;
  const remarks = clean(req.body.remarks || req.body.remark || req.body.message);
  const historyNote = remarks || `Status changed to ${status}`;
  const officer = clean(req.body.assigned_to || req.body.assigned_officer || req.body.officer);

  const fields = {
    status,
    ...officerFields(officer || current.assigned_officer)
  };

  if (remarks) {
    Object.assign(fields, remarksFields(remarks));
    if (hasColumn('grievances', 'admin_message')) fields.admin_message = remarks;
  }

  await updateGrievanceFields(req.params.id, fields);

  await insertHistory(req.params.id, status, historyNote);
  res.json({ message: 'Updated successfully', status, admin_message: remarks || undefined, remarks: historyNote });
}

async function assignOfficerHandler(req, res) {
  const grievance = await getGrievance(req.params.id);
  if (!grievance) return res.status(404).json({ message: 'Grievance not found' });

  const requestedOfficer = clean(req.body.officer || req.body.assigned_officer || req.body.assigned_to);
  if (!requestedOfficer) {
    return res.status(400).json({ message: 'Officer is required' });
  }

  const officer = await getOfficerAccount(requestedOfficer);
  if (!officer) {
    return res.status(400).json({ message: 'Selected officer account was not found.' });
  }

  await updateGrievanceFields(req.params.id, officerFields(officer.name));
  await insertHistory(req.params.id, grievance.status || 'Pending', `Assigned officer: ${officer.name}${officer.department ? ` (${officer.department})` : ''}`);

  res.json({
    message: 'Officer assigned successfully',
    assigned_officer: officer.name,
    officer: {
      id: officer.id,
      name: officer.name,
      registration_no: officer.registration_no,
      department: officer.department || ''
    }
  });
}

async function addRemarksHandler(req, res) {
  const grievance = await getGrievance(req.params.id);
  if (!grievance) return res.status(404).json({ message: 'Grievance not found' });

  const remarks = clean(req.body.message || req.body.remark || req.body.remarks);
  if (!remarks) {
    return res.status(400).json({ message: 'Remark is required' });
  }

  const fields = remarksFields(remarks);
  if (hasColumn('grievances', 'admin_message')) fields.admin_message = remarks;
  await updateGrievanceFields(req.params.id, fields);
  await insertHistory(req.params.id, grievance.status || 'Pending', remarks);

  res.json({ message: 'Remark added successfully', remarks });
}

async function confirmResolutionHandler(req, res) {
  const confirmed = boolValue(req.body.confirmed);
  if (confirmed === null) {
    return res.status(400).json({ message: 'confirmed must be true or false' });
  }

  const status = confirmed ? 'Resolved' : 'Reopened';
  const remarks = clean(req.body.remark || req.body.remarks || req.body.message)
    || (confirmed ? 'User confirmed the resolution' : 'User reopened the grievance');
  const fields = { status };

  if (!confirmed) fields.priority = 'High';

  await updateGrievanceFields(req.params.id, fields);
  await insertHistory(req.params.id, status, remarks);

  res.json({
    message: confirmed ? 'Resolution confirmed' : 'Grievance reopened',
    status,
    priority: confirmed ? undefined : 'High',
    updated_at: new Date().toISOString()
  });
}

async function respondHandler(req, res) {
  const grievance = await getGrievance(req.params.id);
  if (!grievance) return res.status(404).json({ message: 'Grievance not found' });

  const filePath = storedFilePath(req.file);
  const message = clean(req.body.message || req.body.remark || req.body.remarks);

  if (!message && !filePath) {
    return res.status(400).json({ message: 'Provide a message or file' });
  }

  const remarks = message || 'User uploaded a file';
  const fields = { status: 'Pending' };

  if (message && hasColumn('grievances', 'student_response')) {
    fields.student_response = message;
  }
  if (filePath && hasColumn('grievances', 'student_file_path')) {
    fields.student_file_path = filePath;
  }

  await updateGrievanceFields(req.params.id, fields);
  await insertHistory(req.params.id, 'Pending', remarks);

  res.json({
    message: 'Response submitted successfully',
    status: 'Pending',
    student_response: message || grievance.student_response,
    student_file_path: filePath || grievance.student_file_path || null
  });
}

async function listOfficersHandler(req, res) {
  const category = clean(req.query.category);
  const params = ['officer'];
  let whereSql = 'WHERE role = ?';

  if (category) {
    whereSql += ' AND department = ?';
    params.push(category);
  }

  const [rows] = await db.query(
    `
      SELECT id, name, registration_no, department
      FROM users
      ${whereSql}
      ORDER BY department ASC, name ASC
    `,
    params
  );

  res.json(rows);
}

function officerOwnsGrievance(grievance, user) {
  return clean(grievance?.assigned_officer) && clean(grievance.assigned_officer) === clean(user?.name);
}

async function listOfficerGrievancesHandler(req, res) {
  const [rows] = await db.query(
    `${grievanceSelectSql()} WHERE ${assignedOfficerExpr()} = ? ORDER BY ${buildAdminOrderBy(req.query.sort)}`,
    [req.user.name]
  );
  res.json(rows);
}

async function getOfficerGrievanceHandler(req, res) {
  const grievance = await getGrievance(req.params.id);
  if (!grievance) return res.status(404).json({ message: 'Grievance not found' });
  if (!officerOwnsGrievance(grievance, req.user)) {
    return res.status(403).json({ message: 'This grievance is not assigned to you.' });
  }
  res.json(grievance);
}

async function officerUpdateStatusHandler(req, res) {
  const grievance = await getGrievance(req.params.id);
  if (!grievance) return res.status(404).json({ message: 'Grievance not found' });
  if (!officerOwnsGrievance(grievance, req.user)) {
    return res.status(403).json({ message: 'This grievance is not assigned to you.' });
  }

  const status = normalizeAdminStatus(req.body.status);
  const allowedStatuses = new Set(['In Progress', 'Needs More Info', 'Awaiting Confirmation']);
  if (!allowedStatuses.has(status)) {
    return res.status(400).json({ message: 'Officers can only set In Progress, Needs More Info, or Awaiting Confirmation.' });
  }

  const remarks = clean(req.body.remark || req.body.remarks || req.body.message);
  if (status === 'Needs More Info' && !remarks) {
    return res.status(400).json({ message: 'A message is required when requesting more information.' });
  }

  const defaultRemarkMap = {
    'In Progress': `Officer ${req.user.name} started reviewing the grievance`,
    'Needs More Info': `Officer ${req.user.name} requested more information`,
    'Awaiting Confirmation': `Officer ${req.user.name} marked the grievance as resolved`
  };
  const historyNote = remarks || defaultRemarkMap[status] || `Status changed to ${status}`;

  const fields = { status };
  if (remarks) {
    Object.assign(fields, remarksFields(remarks));
    if (hasColumn('grievances', 'admin_message')) fields.admin_message = remarks;
  }

  await updateGrievanceFields(req.params.id, fields);
  await insertHistory(req.params.id, status, historyNote);

  res.json({
    message: 'Officer action saved successfully',
    status,
    admin_message: remarks || undefined,
    remarks: historyNote,
    updated_at: new Date().toISOString()
  });
}

async function adminReportHandler(req, res) {
  const [rows] = await db.query(`
    SELECT
      g.id,
      g.title,
      g.category,
      g.status,
      g.priority,
      g.created_at
    FROM grievances g
    ORDER BY g.created_at DESC
  `);

  const csv = buildGrievanceReportCsv(rows);
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename=grievance_report.csv');
  res.status(200).send(csv);
}

// ================= ROUTES =================

app.get('/', (req, res) => {
  res.redirect('/login.html');
});

const api = express.Router();

api.post('/auth/login', wrap(loginHandler));
api.post('/auth/change-password', authRequired, wrap(changePasswordHandler));
api.get('/auth/profile', authRequired, wrap(profileHandler));
api.post('/auth/logout', authRequired, wrap(logoutHandler));

api.get('/grievances', authRequired, wrap(listUserGrievancesHandler));
api.post('/grievances', authRequired, upload.single('file'), wrap(createGrievanceHandler));
api.get('/grievances/:id/history', authRequired, wrap(getHistoryHandler));
api.get('/grievances/:id', authRequired, wrap(getGrievanceHandler));
api.post('/grievances/:id/confirm', authRequired, wrap(confirmResolutionHandler));
api.put('/grievances/:id/confirm', authRequired, wrap(confirmResolutionHandler));
api.put('/grievance/:id/confirm', authRequired, wrap(confirmResolutionHandler));
api.post('/grievances/:id/reupload', authRequired, upload.single('file'), wrap(respondHandler));
api.put('/grievance/:id/respond', authRequired, upload.single('file'), wrap(respondHandler));

api.get('/admin/grievances', authRequired, requireRole('admin'), wrap(async (req, res) => {
  const [rows] = await db.query(`${grievanceSelectSql()} ORDER BY ${buildAdminOrderBy(req.query.sort)}`);
  res.json(rows);
}));
api.get('/admin/officers', authRequired, requireRole('admin'), wrap(listOfficersHandler));
api.get('/admin/report', authRequired, requireRole('admin'), wrap(adminReportHandler));
api.get('/admin/grievances/:id', authRequired, requireRole('admin'), wrap(getGrievanceHandler));
api.put('/admin/grievances/:id/status', authRequired, requireRole('admin'), wrap(updateStatusHandler));
api.put('/admin/grievances/:id/officer', authRequired, requireRole('admin'), wrap(assignOfficerHandler));
api.post('/admin/grievances/:id/remarks', authRequired, requireRole('admin'), wrap(addRemarksHandler));

api.get('/officer/grievances', authRequired, requireRole('officer'), wrap(listOfficerGrievancesHandler));
api.get('/officer/grievances/:id', authRequired, requireRole('officer'), wrap(getOfficerGrievanceHandler));
api.put('/officer/grievances/:id/status', authRequired, requireRole('officer'), wrap(officerUpdateStatusHandler));

api.get('/notifications', authRequired, (req, res) => res.json([]));
api.post('/notifications/read-all', authRequired, (req, res) => res.json({ message: 'Notifications marked read' }));

app.use('/api', api);

// Legacy routes retained for backward compatibility.
app.post('/register', wrap(registerHandler));
app.post('/login', wrap(loginHandler));
app.post('/grievance', upload.single('file'), wrap(createGrievanceHandler));
app.get('/grievance/:userId', wrap(listGrievancesByUserIdHandler));
app.put('/grievance/:id/confirm', wrap(confirmResolutionHandler));
app.put('/grievance/:id/respond', upload.single('file'), wrap(respondHandler));
app.get('/history/:grievanceId', wrap(getHistoryHandler));
app.get('/admin/grievances', wrap(async (req, res) => {
  const [rows] = await db.query(`${grievanceSelectSql()} ORDER BY ${buildAdminOrderBy(req.query.sort)}`);
  res.json(rows);
}));
app.put('/admin/grievance/:id', wrap(legacyAdminUpdateHandler));

// ================= ERRORS / SERVER =================

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Server error' });
});

initializeDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Server running at http://localhost:${PORT}`);
    });
  })
  .catch(err => {
    console.error('DB initialization failed:', err.message);
    process.exit(1);
  });
