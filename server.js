const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Load secrets (SMTP credentials etc.) from .env if present.
const ENV_FILE = path.join(__dirname, '.env');
if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
const nodemailer = require('nodemailer');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { Chess } = require('chess.js');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3030;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const START_ELO = 1000;
const K_FACTOR = 32;
const TIME_CONTROL_MS = 10 * 60 * 1000;
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const USERNAME_RE = /^[a-z0-9_]{3,18}$/;
const PUBLIC_DIR = path.join(__dirname, 'public');
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const RESET_TTL_MS = 30 * 60 * 1000;
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_RESEND_MS = 60 * 1000;
const CODE_MAX_ATTEMPTS = 5;
const APP_URL = (process.env.APP_URL || 'https://chess.bading.online').replace(/\/$/, '');

const mailer = process.env.SMTP_HOST ? nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 587),
  secure: Number(process.env.SMTP_PORT) === 465,
  auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
}) : null;
const MAIL_FROM = process.env.MAIL_FROM || 'Catur Wars <no-reply@bading.online>';
if (!mailer) console.warn('[mail] SMTP_HOST belum diset - email reset password hanya dicatat di log server.');
const COUNTRIES = new Set(['ID', 'MY', 'SG', 'PH', 'TH', 'VN', 'US', 'JP', 'KR', 'CN', 'IN', 'BR', 'GB', 'DE', 'FR', 'AU']);
const BOT_LEVELS = new Set(['easy', 'medium', 'hard', 'master']);
const PIECE_VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5']);
const NEAR_CENTER_SQUARES = new Set(['c3', 'd3', 'e3', 'f3', 'c4', 'f4', 'c5', 'f5', 'c6', 'd6', 'e6', 'f6']);
const BOT_CONFIG = {
  easy: { depth: 0, topMoves: 6 },
  medium: { depth: 2, topMoves: 2 },
  hard: { depth: 3, topMoves: 1 },
  master: { depth: 4, topMoves: 1 },
};
const PIECE_SQUARE_TABLES = {
  p: [
    0, 0, 0, 0, 0, 0, 0, 0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 32, 32, 20, 10, 10,
    5, 5, 12, 28, 28, 12, 5, 5,
    0, 0, 0, 22, 22, 0, 0, 0,
    5, -5, -10, 0, 0, -10, -5, 5,
    5, 10, 10, -24, -24, 10, 10, 5,
    0, 0, 0, 0, 0, 0, 0, 0,
  ],
  n: [
    -50, -40, -30, -30, -30, -30, -40, -50,
    -40, -20, 0, 5, 5, 0, -20, -40,
    -30, 5, 18, 22, 22, 18, 5, -30,
    -30, 0, 22, 32, 32, 22, 0, -30,
    -30, 5, 22, 32, 32, 22, 5, -30,
    -30, 0, 18, 22, 22, 18, 0, -30,
    -40, -20, 0, 0, 0, 0, -20, -40,
    -50, -40, -30, -30, -30, -30, -40, -50,
  ],
  b: [
    -20, -10, -10, -10, -10, -10, -10, -20,
    -10, 8, 0, 0, 0, 0, 8, -10,
    -10, 12, 12, 14, 14, 12, 12, -10,
    -10, 0, 14, 18, 18, 14, 0, -10,
    -10, 5, 14, 18, 18, 14, 5, -10,
    -10, 0, 12, 14, 14, 12, 0, -10,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -20, -10, -10, -10, -10, -10, -10, -20,
  ],
  r: [
    0, 0, 0, 8, 8, 0, 0, 0,
    5, 10, 10, 10, 10, 10, 10, 5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    0, 0, 0, 8, 8, 0, 0, 0,
  ],
  q: [
    -20, -10, -10, -5, -5, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 8, 8, 8, 8, 0, -10,
    -5, 0, 8, 12, 12, 8, 0, -5,
    0, 0, 8, 12, 12, 8, 0, -5,
    -10, 8, 8, 8, 8, 8, 0, -10,
    -10, 0, 8, 0, 0, 0, 0, -10,
    -20, -10, -10, -5, -5, -10, -10, -20,
  ],
  k: [
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -20, -30, -30, -40, -40, -30, -30, -20,
    -10, -20, -20, -20, -20, -20, -20, -10,
    20, 20, 0, 0, 0, 0, 20, 20,
    20, 30, 10, 0, 0, 10, 30, 20,
  ],
};

const rooms = new Map();
const queue = [];
const socketsByUser = new Map();

app.set('trust proxy', 'loopback');
app.use(express.json({ limit: '10kb' }));
// Log API calls (path + status only, never bodies) to help debug user reports.
app.use('/api', (req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    if (req.method !== 'GET' || res.statusCode >= 400) {
      console.log('[api] ' + new Date().toISOString() + ' ' + req.method + ' ' + req.originalUrl.split('?')[0] + ' ' + res.statusCode + ' ' + (Date.now() - started) + 'ms ip=' + req.ip);
    }
  });
  next();
});
// Client-side error reports (see window.onerror in app.js).
app.post('/api/client-error', (req, res) => {
  if (!rateLimited('clienterr:' + req.ip, 30, 60 * 60 * 1000)) {
    console.log('[client-error] ' + String(req.body?.message || '').slice(0, 300) + ' @ ' + String(req.body?.source || '').slice(0, 120) + ' ua=' + String(req.get('user-agent') || '').slice(0, 120));
  }
  res.json({ ok: true });
});
app.get('/', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'landing.html')));
app.get(['/play', '/play/'], (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
app.use(express.static(PUBLIC_DIR, { index: false }));

// Simple in-memory rate limiter: max `limit` hits per `windowMs` per key.
const rateBuckets = new Map();
function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  const bucket = (rateBuckets.get(key) || []).filter((time) => now - time < windowMs);
  if (bucket.length >= limit) {
    rateBuckets.set(key, bucket);
    return true;
  }
  bucket.push(now);
  rateBuckets.set(key, bucket);
  return false;
}
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateBuckets) {
    if (!bucket.some((time) => now - time < 60 * 60 * 1000)) rateBuckets.delete(key);
  }
}, 10 * 60 * 1000).unref();

function defaultDb() {
  return { users: {}, tokens: {}, resets: {} };
}

function loadDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(defaultDb(), null, 2));
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

let db = loadDb();
db.resets = db.resets || {};

function saveDb() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    country: user.country || 'Unknown',
    elo: user.elo,
    wins: user.wins,
    losses: user.losses,
    draws: user.draws,
    games: user.games,
  };
}

function privateUser(user) {
  return { ...publicUser(user), email: user.email || null };
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function validateEmail(raw) {
  const email = normalizeEmail(raw);
  if (!email) return { error: 'Email wajib diisi' };
  if (email.length > 254 || !EMAIL_RE.test(email)) return { error: 'Format email tidak valid' };
  return { email };
}

function findUserByEmail(email) {
  return Object.values(db.users).find((user) => user.email === email) || null;
}

function maskEmail(email) {
  const [name, domain] = String(email).split('@');
  return name.slice(0, 2) + '***@' + domain;
}

async function sendMail({ to, subject, text, html }) {
  if (!mailer) {
    console.log('[mail:dev] to=' + to + ' subject=' + subject + '\n' + text);
    return;
  }
  await mailer.sendMail({ from: MAIL_FROM, to, subject, text, html });
}

// ---- Email verification codes (6 digits, in memory, hashed) ----
// key = purpose + ':' + email  (purpose: 'register' | 'change:<userId>')
const emailCodes = new Map();

function codeHash(code) {
  return crypto.createHash('sha256').update(String(code)).digest('hex');
}

function emailVerificationEnabled() {
  return Boolean(mailer) || process.env.EMAIL_VERIFICATION === 'log';
}

async function issueEmailCode(purpose, email, username) {
  const key = purpose + ':' + email;
  const existing = emailCodes.get(key);
  if (existing && Date.now() - existing.sentAt < CODE_RESEND_MS) {
    const wait = Math.ceil((CODE_RESEND_MS - (Date.now() - existing.sentAt)) / 1000);
    const error = new Error('Tunggu ' + wait + ' detik sebelum kirim ulang kode');
    error.status = 429;
    error.retryAfter = wait;
    throw error;
  }
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  emailCodes.set(key, { hash: codeHash(code), expiresAt: Date.now() + CODE_TTL_MS, sentAt: Date.now(), attempts: 0 });
  try {
    await sendMail({
      to: email,
      subject: code + ' adalah kode verifikasi Catur Wars',
      text: 'Halo ' + username + ',\n\nKode verifikasi kamu: ' + code + '\n\nKode berlaku 10 menit. Jangan bagikan kode ini ke siapa pun.\n\n- Catur Wars',
      html: '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;background:#131a26;color:#e7ecf3;border-radius:14px">'
        + '<h2 style="margin:0 0 12px;color:#f5b942">Kode verifikasi</h2>'
        + '<p>Halo <b>' + username + '</b>, masukkan kode ini di Catur Wars:</p>'
        + '<p style="margin:20px 0;font-size:34px;letter-spacing:10px;font-weight:bold;color:#f5b942">' + code + '</p>'
        + '<p style="color:#8a97aa;font-size:13px">Kode berlaku 10 menit. Jangan bagikan kode ini ke siapa pun. Kalau kamu tidak merasa mendaftar, abaikan email ini.</p></div>',
    });
  } catch (error) {
    emailCodes.delete(key);
    console.error('[mail] gagal kirim kode:', error.message);
    const failure = new Error('Gagal mengirim email. Cek alamat email atau coba lagi nanti.');
    failure.status = 502;
    throw failure;
  }
  console.log('[mail] kode ' + purpose.split(':')[0] + ' dikirim ke ' + maskEmail(email));
}

// Returns null when OK, otherwise an error message. Consumes the code on success.
function checkEmailCode(purpose, email, code) {
  const key = purpose + ':' + email;
  const entry = emailCodes.get(key);
  if (!entry || Date.now() > entry.expiresAt) {
    emailCodes.delete(key);
    return 'Kode sudah kedaluwarsa atau belum dikirim. Klik kirim ulang kode.';
  }
  if (entry.attempts >= CODE_MAX_ATTEMPTS) {
    emailCodes.delete(key);
    return 'Terlalu banyak kode salah. Minta kode baru.';
  }
  const candidate = codeHash(String(code || '').replace(/\D/g, ''));
  if (!crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(entry.hash, 'hex'))) {
    entry.attempts += 1;
    const left = CODE_MAX_ATTEMPTS - entry.attempts;
    return left > 0 ? 'Kode salah. Sisa ' + left + ' percobaan.' : 'Terlalu banyak kode salah. Minta kode baru.';
  }
  emailCodes.delete(key);
  return null;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of emailCodes) if (now > entry.expiresAt) emailCodes.delete(key);
}, 5 * 60 * 1000).unref();

function revokeUserTokens(userId) {
  for (const [token, entry] of Object.entries(db.tokens)) {
    const owner = typeof entry === 'string' ? entry : entry.userId;
    if (owner === userId) delete db.tokens[token];
  }
}

function normalizeUsername(username) {
  return String(username || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 18);
}

// Strict check for registration: reject instead of silently rewriting the name.
function validateNewUsername(raw) {
  const username = String(raw || '').trim().toLowerCase();
  if (username.length < 3) return { error: 'Username minimal 3 karakter' };
  if (username.length > 18) return { error: 'Username maksimal 18 karakter' };
  if (!USERNAME_RE.test(username)) return { error: 'Username hanya boleh huruf, angka, dan underscore (_), tanpa spasi' };
  return { username };
}

function findUserByUsername(username) {
  return Object.values(db.users).find((user) => user.username === username) || null;
}

function normalizeCountry(country) {
  const code = String(country || '').trim().toUpperCase();
  return COUNTRIES.has(code) ? code : 'ID';
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.pbkdf2Sync(String(password), salt, 120000, 32, 'sha256').toString('hex');
  return { salt, hash };
}

function verifyPassword(password, user) {
  const candidate = hashPassword(password, user.salt).hash;
  return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(user.passwordHash, 'hex'));
}

function tokenFor(userId) {
  pruneTokens();
  const token = crypto.randomBytes(32).toString('hex');
  db.tokens[token] = { userId, createdAt: Date.now() };
  saveDb();
  return token;
}

function tokenEntry(token) {
  const entry = db.tokens[String(token || '')];
  if (!entry) return null;
  // Legacy tokens were stored as a bare userId string.
  if (typeof entry === 'string') return { userId: entry, createdAt: Date.now() };
  return entry;
}

function userByToken(token) {
  const entry = tokenEntry(token);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > TOKEN_TTL_MS) {
    delete db.tokens[String(token)];
    saveDb();
    return null;
  }
  return db.users[entry.userId] || null;
}

function pruneTokens() {
  const now = Date.now();
  for (const [token, entry] of Object.entries(db.tokens)) {
    if (typeof entry === 'string') {
      db.tokens[token] = { userId: entry, createdAt: now };
    } else if (!db.users[entry.userId] || now - entry.createdAt > TOKEN_TTL_MS) {
      delete db.tokens[token];
    }
  }
}

function bearerToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : '';
}

function requireAuth(req, res, next) {
  const user = userByToken(bearerToken(req));
  if (!user) return res.status(401).json({ error: 'Login dulu' });
  req.user = user;
  next();
}

// Shared validation for both "send code" and final "register" steps.
function validateRegistration(body) {
  const checked = validateNewUsername(body?.username);
  if (checked.error) return { status: 400, error: checked.error, field: 'username' };
  const password = String(body?.password || '');
  if (password.length < 6) return { status: 400, error: 'Password minimal 6 karakter', field: 'password' };
  if (password.length > 72) return { status: 400, error: 'Password maksimal 72 karakter', field: 'password' };
  const checkedEmail = validateEmail(body?.email);
  if (checkedEmail.error) return { status: 400, error: checkedEmail.error, field: 'email' };
  if (findUserByUsername(checked.username)) {
    return { status: 409, error: 'Username sudah dipakai, coba yang lain', field: 'username' };
  }
  if (findUserByEmail(checkedEmail.email)) {
    return { status: 409, error: 'Email sudah terdaftar. Pakai "Lupa password" kalau itu akunmu.', field: 'email' };
  }
  return { username: checked.username, email: checkedEmail.email, password, country: normalizeCountry(body?.country) };
}

app.get('/api/config', (req, res) => {
  res.json({ emailVerification: emailVerificationEnabled() });
});

app.post('/api/register/send-code', async (req, res) => {
  if (!emailVerificationEnabled()) return res.json({ ok: true, required: false });
  const form = validateRegistration(req.body);
  if (form.error) return res.status(form.status).json({ error: form.error, field: form.field });
  if (rateLimited('code-ip:' + req.ip, 8, 60 * 60 * 1000) || rateLimited('code-mail:' + form.email, 5, 60 * 60 * 1000)) {
    return res.status(429).json({ error: 'Terlalu banyak permintaan kode. Coba lagi dalam 1 jam.' });
  }
  try {
    await issueEmailCode('register', form.email, form.username);
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message, retryAfter: error.retryAfter });
  }
  res.json({ ok: true, required: true, email: maskEmail(form.email), resendAfter: CODE_RESEND_MS / 1000 });
});

app.post('/api/register', (req, res) => {
  if (rateLimited('register:' + req.ip, 20, 60 * 60 * 1000)) {
    return res.status(429).json({ error: 'Terlalu banyak pendaftaran dari jaringan ini. Coba lagi nanti.' });
  }
  const form = validateRegistration(req.body);
  if (form.error) return res.status(form.status).json({ error: form.error, field: form.field });
  const { username, email, password, country } = form;
  const verified = emailVerificationEnabled();
  if (verified) {
    const codeError = checkEmailCode('register', email, req.body.code);
    if (codeError) return res.status(400).json({ error: codeError, field: 'code' });
  }

  const id = crypto.randomUUID();
  const { salt, hash } = hashPassword(password);
  db.users[id] = {
    id,
    username,
    email,
    emailVerified: verified,
    country,
    salt,
    passwordHash: hash,
    elo: START_ELO,
    wins: 0,
    losses: 0,
    draws: 0,
    games: 0,
    createdAt: new Date().toISOString(),
  };
  const token = tokenFor(id);
  saveDb();
  res.json({ token, user: privateUser(db.users[id]) });
});

app.post('/api/login', (req, res) => {
  const limitKey = 'login:' + req.ip;
  const recentFails = (rateBuckets.get(limitKey) || []).filter((time) => Date.now() - time < 15 * 60 * 1000);
  if (recentFails.length >= 20) {
    return res.status(429).json({ error: 'Terlalu banyak percobaan login. Tunggu 15 menit.' });
  }
  const username = normalizeUsername(req.body?.username);
  const password = String(req.body?.password || '');
  if (!username || !password) return res.status(400).json({ error: 'Isi username dan password' });
  const user = findUserByUsername(username);
  if (!user || !verifyPassword(password, user)) {
    rateLimited(limitKey, Infinity, 15 * 60 * 1000);
    return res.status(401).json({ error: 'Username atau password salah' });
  }
  res.json({ token: tokenFor(user.id), user: privateUser(user) });
});

app.post('/api/logout', (req, res) => {
  const token = bearerToken(req);
  if (token && db.tokens[token]) {
    delete db.tokens[token];
    saveDb();
  }
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: privateUser(req.user) });
});

// Existing players (registered before email existed) can attach an email.
app.post('/api/me/email/send-code', requireAuth, async (req, res) => {
  if (!emailVerificationEnabled()) return res.json({ ok: true, required: false });
  const checked = validateEmail(req.body?.email);
  if (checked.error) return res.status(400).json({ error: checked.error });
  const owner = findUserByEmail(checked.email);
  if (owner && owner.id !== req.user.id) return res.status(409).json({ error: 'Email sudah dipakai akun lain' });
  if (rateLimited('code-ip:' + req.ip, 8, 60 * 60 * 1000) || rateLimited('code-mail:' + checked.email, 5, 60 * 60 * 1000)) {
    return res.status(429).json({ error: 'Terlalu banyak permintaan kode. Coba lagi dalam 1 jam.' });
  }
  try {
    await issueEmailCode('change:' + req.user.id, checked.email, req.user.username);
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message, retryAfter: error.retryAfter });
  }
  res.json({ ok: true, required: true, email: maskEmail(checked.email), resendAfter: CODE_RESEND_MS / 1000 });
});

app.post('/api/me/email', requireAuth, (req, res) => {
  const checked = validateEmail(req.body?.email);
  if (checked.error) return res.status(400).json({ error: checked.error });
  const owner = findUserByEmail(checked.email);
  if (owner && owner.id !== req.user.id) return res.status(409).json({ error: 'Email sudah dipakai akun lain' });
  const verified = emailVerificationEnabled();
  if (verified) {
    const codeError = checkEmailCode('change:' + req.user.id, checked.email, req.body?.code);
    if (codeError) return res.status(400).json({ error: codeError, field: 'code' });
  }
  req.user.email = checked.email;
  req.user.emailVerified = verified;
  saveDb();
  res.json({ user: privateUser(req.user) });
});

app.post('/api/forgot-password', async (req, res) => {
  const generic = { ok: true, message: 'Kalau akun dengan email itu ada, link reset password sudah dikirim. Cek inbox / folder spam.' };
  if (rateLimited('forgot:' + req.ip, 5, 60 * 60 * 1000)) {
    return res.status(429).json({ error: 'Terlalu banyak permintaan reset. Coba lagi nanti.' });
  }
  const identifier = String(req.body?.identifier || '').trim().toLowerCase();
  if (!identifier) return res.status(400).json({ error: 'Isi username atau email' });
  const user = identifier.includes('@') ? findUserByEmail(identifier) : findUserByUsername(normalizeUsername(identifier));
  if (!user) return res.json(generic);
  if (!user.email) {
    return res.json({ ok: true, message: 'Akun ini belum punya email, jadi password tidak bisa direset lewat email. Hubungi admin.' });
  }
  if (rateLimited('forgot-user:' + user.id, 3, 60 * 60 * 1000)) return res.json(generic);

  // One active reset link per user; only the hash is stored.
  for (const [hash, entry] of Object.entries(db.resets)) {
    if (entry.userId === user.id || Date.now() > entry.expiresAt) delete db.resets[hash];
  }
  const raw = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(raw).digest('hex');
  db.resets[hash] = { userId: user.id, expiresAt: Date.now() + RESET_TTL_MS };
  saveDb();

  const link = APP_URL + '/play#reset=' + raw;
  try {
    await sendMail({
      to: user.email,
      subject: 'Reset password Catur Wars',
      text: 'Halo ' + user.username + ',\n\nKlik link ini untuk membuat password baru (berlaku 30 menit):\n' + link + '\n\nKalau kamu tidak meminta reset, abaikan email ini.\n\n- Catur Wars',
      html: '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;background:#131a26;color:#e7ecf3;border-radius:14px">'
        + '<h2 style="margin:0 0 12px;color:#f5b942">Reset password</h2>'
        + '<p>Halo <b>' + user.username + '</b>,</p>'
        + '<p>Klik tombol di bawah untuk membuat password baru. Link berlaku <b>30 menit</b>.</p>'
        + '<p style="margin:24px 0"><a href="' + link + '" style="background:#f5b942;color:#1b1304;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:bold">Buat password baru</a></p>'
        + '<p style="color:#8a97aa;font-size:13px">Kalau kamu tidak meminta reset, abaikan email ini. Password kamu tidak akan berubah.</p></div>',
    });
    console.log('[mail] reset link dikirim ke ' + maskEmail(user.email));
  } catch (error) {
    console.error('[mail] gagal kirim:', error.message);
    return res.status(502).json({ error: 'Gagal mengirim email. Coba lagi beberapa saat lagi.' });
  }
  res.json(generic);
});

app.post('/api/reset-password', (req, res) => {
  if (rateLimited('reset:' + req.ip, 20, 60 * 60 * 1000)) {
    return res.status(429).json({ error: 'Terlalu banyak percobaan. Coba lagi nanti.' });
  }
  const raw = String(req.body?.token || '');
  const password = String(req.body?.password || '');
  const hash = crypto.createHash('sha256').update(raw).digest('hex');
  const entry = db.resets[hash];
  if (!raw || !entry || Date.now() > entry.expiresAt || !db.users[entry.userId]) {
    if (entry) { delete db.resets[hash]; saveDb(); }
    return res.status(400).json({ error: 'Link reset tidak valid atau sudah kedaluwarsa. Minta link baru.' });
  }
  if (password.length < 6) return res.status(400).json({ error: 'Password minimal 6 karakter' });
  if (password.length > 72) return res.status(400).json({ error: 'Password maksimal 72 karakter' });

  const user = db.users[entry.userId];
  const { salt, hash: passwordHash } = hashPassword(password);
  user.salt = salt;
  user.passwordHash = passwordHash;
  delete db.resets[hash];
  revokeUserTokens(user.id);  // log out every device
  saveDb();
  res.json({ token: tokenFor(user.id), user: privateUser(user) });
});

app.get('/api/username-available', (req, res) => {
  const checked = validateNewUsername(req.query.username);
  if (checked.error) return res.json({ available: false, valid: false, reason: checked.error });
  const taken = Boolean(findUserByUsername(checked.username));
  res.json({
    available: !taken,
    valid: true,
    username: checked.username,
    reason: taken ? 'Username sudah dipakai' : 'Username tersedia',
  });
});

function rankedPlayers() {
  return Object.values(db.users)
    .map(publicUser)
    .sort((a, b) => b.elo - a.elo || b.wins - a.wins || a.username.localeCompare(b.username))
    .map((player, index) => ({ ...player, rank: index + 1 }));
}

app.get('/api/leaderboard', (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const country = String(req.query.country || '').toUpperCase();
  const query = normalizeUsername(req.query.q);
  const all = rankedPlayers();
  const filtered = all.filter((player) =>
    (!COUNTRIES.has(country) || player.country === country) &&
    (!query || player.username.includes(query)));
  res.json({ players: filtered.slice(0, limit), total: filtered.length, totalPlayers: all.length });
});

app.get('/api/players/:username', (req, res) => {
  const username = normalizeUsername(req.params.username);
  const player = rankedPlayers().find((entry) => entry.username === username);
  if (!player) return res.status(404).json({ registered: false, error: 'Player belum terdaftar' });
  const user = findUserByUsername(username);
  res.json({ registered: true, player: { ...player, createdAt: user.createdAt } });
});

app.get('/api/stats', (req, res) => {
  const users = Object.values(db.users);
  const onlineUsers = new Set();
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.user?.id) onlineUsers.add(socket.data.user.id);
  }
  let liveMatches = 0;
  for (const room of rooms.values()) if (!room.lastResult) liveMatches += 1;
  res.json({
    totalPlayers: users.length,
    onlinePlayers: onlineUsers.size,
    rankedGames: Math.round(users.reduce((sum, user) => sum + (user.games || 0), 0) / 2),
    liveMatches,
    newestPlayer: users.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0]?.username || null,
  });
});

function expectedScore(a, b) {
  return 1 / (1 + Math.pow(10, (b - a) / 400));
}

function applyRating(whiteUser, blackUser, result) {
  const whiteExpected = expectedScore(whiteUser.elo, blackUser.elo);
  const blackExpected = expectedScore(blackUser.elo, whiteUser.elo);
  const whiteScore = result === 'w' ? 1 : result === 'b' ? 0 : 0.5;
  const blackScore = 1 - whiteScore;

  whiteUser.elo = Math.max(100, Math.round(whiteUser.elo + K_FACTOR * (whiteScore - whiteExpected)));
  blackUser.elo = Math.max(100, Math.round(blackUser.elo + K_FACTOR * (blackScore - blackExpected)));
  whiteUser.games += 1;
  blackUser.games += 1;

  if (result === 'w') {
    whiteUser.wins += 1;
    blackUser.losses += 1;
  } else if (result === 'b') {
    blackUser.wins += 1;
    whiteUser.losses += 1;
  } else {
    whiteUser.draws += 1;
    blackUser.draws += 1;
  }
  saveDb();
}

function createRoom(whiteSocket, blackSocket) {
  const id = 'match-' + crypto.randomUUID().slice(0, 8);
  const room = {
    id,
    game: new Chess(),
    players: {
      w: whiteSocket.id,
      b: blackSocket.id,
    },
    userIds: {
      w: whiteSocket.data.user.id,
      b: blackSocket.data.user.id,
    },
	    lastResult: null,
	    rated: false,
	    clocks: {
	      w: TIME_CONTROL_MS,
	      b: TIME_CONTROL_MS,
	    },
	    chat: [],
	    rematchRequests: [],
	    lastTickAt: Date.now(),
	    createdAt: Date.now(),
	  };
  rooms.set(id, room);

  for (const [color, socket] of [['w', whiteSocket], ['b', blackSocket]]) {
    leaveMatch(socket);
    socket.join(id);
    socket.data.roomId = id;
    socket.data.color = color;
    socket.emit('role', { color, roomId: id });
  }
  emitRoom(room);
}

function botProfile(level) {
  const names = {
    easy: ['Bot EZ', 850],
    medium: ['Bot Medium', 1150],
    hard: ['Bot Hard', 1450],
    master: ['Bot Master', 1750],
  };
  const [username, elo] = names[level] || names.easy;
  return {
    id: 'bot-' + level,
    username,
    country: 'JP',
    elo,
    wins: 0,
    losses: 0,
    draws: 0,
    games: 0,
  };
}

function createBotRoom(socket, level) {
  const safeLevel = BOT_LEVELS.has(level) ? level : 'easy';
  const id = 'bot-' + crypto.randomUUID().slice(0, 8);
  const room = {
    id,
    game: new Chess(),
    players: {
      w: socket.id,
      b: 'bot:' + safeLevel,
    },
    userIds: {
      w: socket.data.user.id,
      b: 'bot-' + safeLevel,
    },
    bot: {
      color: 'b',
      level: safeLevel,
      profile: botProfile(safeLevel),
    },
    lastResult: null,
    rated: false,
    clocks: {
      w: TIME_CONTROL_MS,
      b: TIME_CONTROL_MS,
    },
    chat: [{
      id: crypto.randomUUID().slice(0, 8),
      userId: 'bot-' + safeLevel,
      username: botProfile(safeLevel).username,
      country: 'JP',
      color: 'b',
      text: 'Siap. Pilih langkah terbaikmu.',
      createdAt: Date.now(),
    }],
    rematchRequests: [],
    lastTickAt: Date.now(),
    createdAt: Date.now(),
  };
  rooms.set(id, room);
  leaveMatch(socket);
  removeFromQueue(socket);
  socket.join(id);
  socket.data.roomId = id;
  socket.data.color = 'w';
  socket.emit('role', { color: 'w', roomId: id });
  emitRoom(room);
}

function publicRoom(room) {
	  const now = Date.now();
	  const white = participantUser(room, 'w');
	  const black = participantUser(room, 'b');
	  const clocks = currentClocks(room, now);
	  const history = room.game.history({ verbose: true });
	  const lastMove = history.at(-1) || null;
	  const captured = capturedPieces(history);
	  return {
	    id: room.id,
	    turn: room.game.turn(),
	    board: room.game.board(),
	    pgn: room.game.pgn(),
	    history: history.map((move) => move.san),
	    lastMove: lastMove ? {
	      from: lastMove.from,
	      to: lastMove.to,
	      san: lastMove.san,
	      color: lastMove.color,
	    } : null,
	    legalMoves: room.game.moves({ verbose: true }).map((move) => ({
	      from: move.from,
	      to: move.to,
      promotion: move.promotion || null,
	    })),
	    isCheck: room.game.inCheck(),
	    isGameOver: room.game.isGameOver() || Boolean(room.lastResult),
	    result: room.lastResult,
	    chat: room.chat || [],
	    rematchRequests: room.rematchRequests || [],
	    captured,
	    clocks,
	    clockUpdatedAt: now,
	    timeControlMs: TIME_CONTROL_MS,
	    players: {
	      w: publicUser(white),
	      b: publicUser(black),
    },
	  };
	}

function participantUser(room, color) {
  if (room.bot?.color === color) return room.bot.profile;
  return db.users[room.userIds[color]];
}

function capturedPieces(history) {
  const captured = { w: [], b: [] };
  for (const move of history) {
    if (!move.captured) continue;
    captured[move.color].push(move.captured);
  }
  return captured;
}

function currentClocks(room, now = Date.now()) {
	  const clocks = { ...room.clocks };
	  if (!room.lastResult && !room.game.isGameOver()) {
	    const active = room.game.turn();
	    clocks[active] = Math.max(0, clocks[active] - (now - room.lastTickAt));
	  }
	  return clocks;
	}

function updateClock(room, now = Date.now()) {
	  if (room.lastResult || room.game.isGameOver()) return false;
	  const active = room.game.turn();
	  room.clocks[active] = Math.max(0, room.clocks[active] - (now - room.lastTickAt));
	  room.lastTickAt = now;
	  if (room.clocks[active] > 0) return false;
	
	  const winner = active === 'w' ? 'b' : 'w';
	  room.lastResult = {
	    type: 'timeout',
	    winner,
	    text: (winner === 'w' ? 'Putih' : 'Hitam') + ' menang karena waktu lawan habis',
	  };
	  finalizeRoom(room);
	  return true;
	}

function resultFor(room) {
  const game = room.game;
  if (!game.isGameOver()) return null;

  if (game.isCheckmate()) {
    const loser = game.turn();
    const winner = loser === 'w' ? 'b' : 'w';
    return {
      type: 'checkmate',
      winner,
      text: (winner === 'w' ? 'Putih' : 'Hitam') + ' menang checkmate',
    };
  }

  if (game.isDraw()) return { type: 'draw', winner: null, text: 'Seri' };
  if (game.isStalemate()) return { type: 'stalemate', winner: null, text: 'Stalemate' };
  if (game.isThreefoldRepetition()) return { type: 'repetition', winner: null, text: 'Seri karena repetisi' };
  if (game.isInsufficientMaterial()) return { type: 'material', winner: null, text: 'Seri karena material kurang' };
  return { type: 'over', winner: null, text: 'Game selesai' };
}

function socketForUser(userId) {
  const socketId = socketsByUser.get(userId);
  return socketId ? io.sockets.sockets.get(socketId) : null;
}

function startRematch(room) {
  if (room.bot) {
    const humanColor = room.bot.color === 'w' ? 'b' : 'w';
    const humanSocket = socketForUser(room.userIds[humanColor]);
    if (!humanSocket) return false;
    createBotRoom(humanSocket, room.bot.level);
    return true;
  }
  const whiteSocket = socketForUser(room.userIds.w);
  const blackSocket = socketForUser(room.userIds.b);
  if (!whiteSocket || !blackSocket) return false;
  createRoom(blackSocket, whiteSocket);
  return true;
}

function finalizeRoom(room) {
  if (!room.lastResult || room.rated) return;
  if (room.bot) {
    room.rated = true;
    room.lastResult.players = {
      w: publicUser(participantUser(room, 'w')),
      b: publicUser(participantUser(room, 'b')),
    };
    return;
  }
  const white = db.users[room.userIds.w];
  const black = db.users[room.userIds.b];
  if (!white || !black) return;
  applyRating(white, black, room.lastResult.winner);
  room.rated = true;
  room.lastResult.players = {
    w: publicUser(white),
    b: publicUser(black),
  };
}

function emitRoom(room) {
  io.to(room.id).emit('state', publicRoom(room));
  io.emit('leaderboard', leaderboardPayload());
}

function emitOnlineCount() {
  const onlineUsers = new Set();
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.user?.id) onlineUsers.add(socket.data.user.id);
  }
  io.emit('onlineCount', onlineUsers.size);
}

function leaderboardPayload() {
  return Object.values(db.users)
    .map(publicUser)
    .sort((a, b) => b.elo - a.elo || b.wins - a.wins || a.username.localeCompare(b.username))
    .slice(0, 5);
}

function leaveMatch(socket) {
  if (!socket.data.roomId) return;
  const room = rooms.get(socket.data.roomId);
  if (room) socket.leave(room.id);
  if (room?.bot && room.userIds[socket.data.color] === socket.data.user?.id && !room.lastResult) {
    rooms.delete(room.id);
  }
  socket.data.roomId = null;
  socket.data.color = 'spectator';
}

function removeFromQueue(socket) {
  for (let index = queue.length - 1; index >= 0; index--) {
    if (queue[index] === socket.id) queue.splice(index, 1);
  }
}

function cleanQueue() {
  for (let index = queue.length - 1; index >= 0; index--) {
    const queued = io.sockets.sockets.get(queue[index]);
    if (!queued || !queued.data.user || queued.data.roomId) queue.splice(index, 1);
  }
}

function queueSocket(socket) {
  removeFromQueue(socket);
  cleanQueue();

  const opponentIndex = queue.findIndex((socketId) => {
    const opponent = io.sockets.sockets.get(socketId);
    return opponent && opponent.data.user && opponent.data.user.id !== socket.data.user.id;
  });

  if (opponentIndex === -1) {
    queue.push(socket.id);
    socket.emit('matchmaking', { queued: true });
    io.emit('queueSize', queue.length);
    return;
  }

  const opponentId = queue.splice(opponentIndex, 1)[0];
  const opponent = io.sockets.sockets.get(opponentId);
  if (!opponent) return queueSocket(socket);

  const socketWhite = Math.random() >= 0.5;
  createRoom(socketWhite ? socket : opponent, socketWhite ? opponent : socket);
  socket.emit('matchmaking', { queued: false });
  opponent.emit('matchmaking', { queued: false });
  io.emit('queueSize', queue.length);
}

function chooseBotMove(room) {
  const moves = room.game.moves({ verbose: true });
  if (moves.length === 0) return null;
  if (room.bot.level === 'easy') return chooseEasyMove(room, moves);
  const botColor = room.bot.color;
  const config = BOT_CONFIG[room.bot.level] || BOT_CONFIG.medium;
  const depth = config.depth;
  let bestScore = -Infinity;
  let bestMoves = [];
  for (const move of orderMoves(moves)) {
    const game = new Chess(room.game.fen());
    game.move({ from: move.from, to: move.to, promotion: move.promotion || 'q' });
    const score = minimax(game, depth - 1, -Infinity, Infinity, botColor);
    if (score > bestScore) {
      bestScore = score;
      bestMoves = [move];
    } else if (score === bestScore) {
      bestMoves.push(move);
    }
  }
  const candidateCount = Math.max(1, Math.min(bestMoves.length, config.topMoves));
  return randomItem(bestMoves.slice(0, candidateCount));
}

function chooseEasyMove(room, moves) {
  const tactical = moves.filter((move) => move.captured || move.san.includes('+'));
  if (tactical.length && Math.random() < 0.45) return randomItem(tactical);
  return randomItem(moves);
}

function minimax(game, depth, alpha, beta, botColor) {
  if (depth === 0 || game.isGameOver()) return evaluateGameFor(game, botColor);
  const maximizing = game.turn() === botColor;
  const moves = orderMoves(game.moves({ verbose: true }));
  if (maximizing) {
    let value = -Infinity;
    for (const move of moves) {
      const next = new Chess(game.fen());
      next.move({ from: move.from, to: move.to, promotion: move.promotion || 'q' });
      value = Math.max(value, minimax(next, depth - 1, alpha, beta, botColor));
      alpha = Math.max(alpha, value);
      if (beta <= alpha) break;
    }
    return value;
  }

  let value = Infinity;
  for (const move of moves) {
    const next = new Chess(game.fen());
    next.move({ from: move.from, to: move.to, promotion: move.promotion || 'q' });
    value = Math.min(value, minimax(next, depth - 1, alpha, beta, botColor));
    beta = Math.min(beta, value);
    if (beta <= alpha) break;
  }
  return value;
}

function orderMoves(moves) {
  return [...moves].sort((a, b) => movePriority(b) - movePriority(a));
}

function movePriority(move) {
  let score = 0;
  if (move.san.includes('#')) score += 100000;
  if (move.san.includes('+')) score += 900;
  if (move.captured) score += (PIECE_VALUES[move.captured] || 0) * 3 - (PIECE_VALUES[move.piece] || 0);
  if (move.promotion) score += PIECE_VALUES[move.promotion] || 0;
  if (CENTER_SQUARES.has(move.to)) score += 45;
  if (NEAR_CENTER_SQUARES.has(move.to)) score += 20;
  return score;
}

function evaluateGameFor(game, color) {
  if (game.isCheckmate()) return game.turn() === color ? -100000 : 100000;
  if (game.isDraw()) return 0;
  let score = 0;
  for (const row of game.board()) {
    for (const piece of row) {
      if (!piece) continue;
      const value = PIECE_VALUES[piece.type] || 0;
      const square = piece.square || '';
      let positional = positionalScore(piece, square);
      if (CENTER_SQUARES.has(square)) positional += 18;
      if (NEAR_CENTER_SQUARES.has(square)) positional += 8;
      score += piece.color === color ? value + positional : -(value + positional);
    }
  }
  const mobility = game.moves().length;
  score += game.turn() === color ? mobility * 2 : -mobility * 2;
  if (game.inCheck()) score += game.turn() === color ? -80 : 80;
  return score;
}

function positionalScore(piece, square) {
  const table = PIECE_SQUARE_TABLES[piece.type];
  if (!table || !square) return 0;
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return 0;
  const whiteIndex = (7 - rank) * 8 + file;
  const blackIndex = rank * 8 + file;
  return table[piece.color === 'w' ? whiteIndex : blackIndex] || 0;
}

function randomItem(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function maybeBotMove(room) {
  if (!room.bot || room.lastResult || room.game.isGameOver()) return;
  if (room.game.turn() !== room.bot.color) return;
  setTimeout(() => {
    if (!rooms.has(room.id) || room.lastResult || room.game.isGameOver()) return;
    if (room.game.turn() !== room.bot.color) return;
    if (updateClock(room)) {
      emitRoom(room);
      return;
    }
    const move = chooseBotMove(room);
    if (!move) return;
    room.game.move({ from: move.from, to: move.to, promotion: move.promotion || 'q' });
    room.lastTickAt = Date.now();
    room.lastResult = resultFor(room);
    finalizeRoom(room);
    emitRoom(room);
  }, 650);
}

function activeRoomForUser(userId) {
  for (const room of rooms.values()) {
    if (room.lastResult) continue;
    if (room.userIds.w === userId) return { room, color: 'w' };
    if (room.userIds.b === userId) return { room, color: 'b' };
  }
  return null;
}

function rejoinActiveRoom(socket) {
  const active = activeRoomForUser(socket.data.user.id);
  if (!active) return false;

  const { room, color } = active;
  const previousSocketId = room.players[color];
  const previousSocket = io.sockets.sockets.get(previousSocketId);
  if (previousSocket && previousSocket.id !== socket.id) {
    previousSocket.leave(room.id);
    previousSocket.data.roomId = null;
    previousSocket.data.color = 'spectator';
  }

  removeFromQueue(socket);
  room.players[color] = socket.id;
  socket.join(room.id);
  socket.data.roomId = room.id;
  socket.data.color = color;
  socket.emit('role', { color, roomId: room.id });
  socket.emit('state', publicRoom(room));
  return true;
}

io.use((socket, next) => {
  const user = userByToken(socket.handshake.auth?.token);
  if (!user) return next(new Error('unauthorized'));
  socket.data.user = user;
  next();
});

io.on('connection', (socket) => {
  socketsByUser.set(socket.data.user.id, socket.id);
  socket.emit('me', privateUser(socket.data.user));
  socket.emit('leaderboard', leaderboardPayload());
  socket.emit('queueSize', queue.length);
  emitOnlineCount();
  rejoinActiveRoom(socket);

  socket.on('findMatch', () => {
    leaveMatch(socket);
    queueSocket(socket);
  });

  socket.on('playBot', (level) => {
    createBotRoom(socket, String(level || 'easy'));
    io.emit('queueSize', queue.length);
  });

  socket.on('cancelMatch', () => {
    removeFromQueue(socket);
    socket.emit('matchmaking', { queued: false });
    io.emit('queueSize', queue.length);
  });

  socket.on('chatMessage', (message) => {
    const room = rooms.get(socket.data.roomId);
    if (!room) return;
    const text = String(message || '').trim().replace(/\s+/g, ' ').slice(0, 180);
    if (!text) return;
    const entry = {
      id: crypto.randomUUID().slice(0, 8),
      userId: socket.data.user.id,
      username: socket.data.user.username,
      country: socket.data.user.country || 'Unknown',
      color: socket.data.color,
      text,
      createdAt: Date.now(),
    };
    room.chat = [...(room.chat || []), entry].slice(-60);
    emitRoom(room);
  });

  socket.on('rematch', () => {
    const room = rooms.get(socket.data.roomId);
    if (!room || !room.lastResult) return;
    if (socket.data.color !== 'w' && socket.data.color !== 'b') return;
    const userId = socket.data.user.id;
    room.rematchRequests = Array.from(new Set([...(room.rematchRequests || []), userId]));
    const bothReady = room.rematchRequests.includes(room.userIds.w) && room.rematchRequests.includes(room.userIds.b);
    if (bothReady && startRematch(room)) return;
    emitRoom(room);
  });

	  socket.on('move', ({ from, to, promotion }) => {
	    const room = rooms.get(socket.data.roomId);
	    if (!room || room.lastResult || room.game.isGameOver()) return;

    const color = socket.data.color;
    if (color !== 'w' && color !== 'b') return;
	    if (room.players[color] !== socket.id) return;
	    if (room.game.turn() !== color) return;
	    if (updateClock(room)) {
	      emitRoom(room);
	      return;
	    }
	
	    try {
	      const move = room.game.move({ from, to, promotion: promotion || 'q' });
	      if (!move) return;
	      room.lastTickAt = Date.now();
	      room.lastResult = resultFor(room);
	      finalizeRoom(room);
	      emitRoom(room);
      maybeBotMove(room);
    } catch {
      socket.emit('invalidMove');
    }
	  });

  socket.on('resign', () => {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.lastResult) return;
    const color = socket.data.color;
    if (color !== 'w' && color !== 'b') return;
    const winner = color === 'w' ? 'b' : 'w';
    room.lastResult = {
      type: 'resign',
      winner,
      text: (winner === 'w' ? 'Putih' : 'Hitam') + ' menang karena lawan resign',
    };
    finalizeRoom(room);
    emitRoom(room);
  });

  socket.on('disconnect', () => {
    removeFromQueue(socket);
    socketsByUser.delete(socket.data.user.id);
    io.emit('queueSize', queue.length);
    emitOnlineCount();
  });
	});

setInterval(() => {
	  for (const room of rooms.values()) {
	    if (updateClock(room)) emitRoom(room);
	  }
	}, 500);
	
	server.listen(PORT, () => {
  console.log('Chess Online running at http://localhost:' + PORT);
});
