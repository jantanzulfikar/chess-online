// Report unexpected JS errors so they show up in the server log, and tell the user.
window.addEventListener('error', (event) => {
  fetch('/api/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: event.message, source: (event.filename || '') + ':' + event.lineno }) }).catch(() => {});
  const box = document.querySelector('#registerError') || document.querySelector('#authError');
  if (box) box.textContent = 'Terjadi error di halaman. Coba refresh (Ctrl+Shift+R).';
});
window.addEventListener('unhandledrejection', (event) => {
  fetch('/api/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'unhandled: ' + String(event.reason), source: 'promise' }) }).catch(() => {});
});

let socket = null;
const tokenStorageKey = 'caturwarsToken';
const victorySoundUrl = '/media/victory-sound.m4a';
const checkSoundUrl = '/media/check-sound.m4a';
// Keep players logged in across tabs/restarts (migrate old sessionStorage token).
let token = localStorage.getItem(tokenStorageKey) || sessionStorage.getItem(tokenStorageKey) || '';
if (token) {
  localStorage.setItem(tokenStorageKey, token);
  sessionStorage.removeItem(tokenStorageKey);
}
let usernameCheckTimer = null;
let usernameCheckSeq = 0;
let me = null;
let myColor = 'spectator';
let state = null;
let selected = null;
let legalTargets = new Set();
let lastResultKey = '';
let lastPgn = '';
let audioContext = null;
let pendingPromotion = null;
let clockTimer = null;
let clockReceivedAt = 0;
let dragState = null;
let suppressNextClick = false;

const authView = document.querySelector('#authView');
const gameView = document.querySelector('#gameView');
const authForm = document.querySelector('#authForm');
const registerForm = document.querySelector('#registerForm');
const usernameInput = document.querySelector('#usernameInput');
const passwordInput = document.querySelector('#passwordInput');
const registerUsernameInput = document.querySelector('#registerUsernameInput');
const registerCountryInput = document.querySelector('#registerCountryInput');
const registerPasswordInput = document.querySelector('#registerPasswordInput');
const registerConfirmInput = document.querySelector('#registerConfirmInput');
const showPasswordToggle = document.querySelector('#showPasswordToggle');
const usernameHint = document.querySelector('#usernameHint');
const createAccountBtn = document.querySelector('#createAccountBtn');
const loginBtn = document.querySelector('#loginBtn');
const sessionNotice = document.querySelector('#sessionNotice');
const sessionUser = document.querySelector('#sessionUser');
const sessionUserBtn = document.querySelector('#sessionUserBtn');
const continueSessionBtn = document.querySelector('#continueSessionBtn');
const registerEmailInput = document.querySelector('#registerEmailInput');
const forgotForm = document.querySelector('#forgotForm');
const forgotInput = document.querySelector('#forgotInput');
const forgotSubmitBtn = document.querySelector('#forgotSubmitBtn');
const forgotMessage = document.querySelector('#forgotMessage');
const resetForm = document.querySelector('#resetForm');
const resetPasswordInput = document.querySelector('#resetPasswordInput');
const resetConfirmInput = document.querySelector('#resetConfirmInput');
const resetSubmitBtn = document.querySelector('#resetSubmitBtn');
const resetError = document.querySelector('#resetError');
const emailPrompt = document.querySelector('#emailPrompt');
const emailPromptInput = document.querySelector('#emailPromptInput');
const emailPromptBtn = document.querySelector('#emailPromptBtn');
const emailPromptMsg = document.querySelector('#emailPromptMsg');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
let resetToken = '';
let emailVerificationRequired = true;
let resendTimer = null;
const registerStep1 = document.querySelector('#registerStep1');
const registerStep2 = document.querySelector('#registerStep2');
const registerCodeInput = document.querySelector('#registerCodeInput');
const codeEmailText = document.querySelector('#codeEmailText');
const verifyCodeBtn = document.querySelector('#verifyCodeBtn');
const resendCodeBtn = document.querySelector('#resendCodeBtn');
const emailCodeRow = document.querySelector('#emailCodeRow');
const emailCodeInput = document.querySelector('#emailCodeInput');
const emailCodeBtn = document.querySelector('#emailCodeBtn');

fetch('/api/config').then((response) => response.json()).then((config) => {
  emailVerificationRequired = Boolean(config.emailVerification);
  createAccountBtn.textContent = emailVerificationRequired ? 'Kirim Kode Verifikasi' : 'Create Player';
  createAccountBtn.dataset.label = createAccountBtn.textContent;
  emailPromptBtn.textContent = emailVerificationRequired ? 'Kirim Kode' : 'Simpan';
  emailPromptBtn.dataset.label = emailPromptBtn.textContent;
}).catch(() => {});

function registerPayload() {
  return {
    username: registerUsernameInput.value.trim(),
    email: registerEmailInput.value.trim(),
    country: registerCountryInput.value,
    password: registerPasswordInput.value,
  };
}

function showRegisterStep(step) {
  registerStep1.classList.toggle('hidden', step !== 1);
  registerStep2.classList.toggle('hidden', step !== 2);
  registerError.textContent = '';
  if (step === 2) registerCodeInput.focus();
}

function startResendCountdown(seconds) {
  clearInterval(resendTimer);
  let left = seconds;
  const tick = () => {
    resendCodeBtn.disabled = left > 0;
    resendCodeBtn.textContent = left > 0 ? 'Kirim ulang kode (' + left + 's)' : 'Kirim ulang kode';
    if (left-- <= 0) clearInterval(resendTimer);
  };
  tick();
  resendTimer = setInterval(tick, 1000);
}

async function sendRegisterCode(button) {
  registerError.textContent = '';
  setBusy(button, true, 'Mengirim kode...');
  try {
    const data = await api('/api/register/send-code', registerPayload());
    if (!data.required) return completeRegistration();
    codeEmailText.textContent = data.email;
    registerCodeInput.value = '';
    lastSubmittedCode = '';
    showRegisterStep(2);
    startResendCountdown(data.resendAfter || 60);
  } catch (error) {
    registerError.textContent = error.message;
  } finally {
    setBusy(button, false);
  }
}

let lastSubmittedCode = '';
async function completeRegistration() {
  const code = registerCodeInput.value.replace(/\D/g, '');
  if (verifyCodeBtn.disabled) return;  // a submit is already in flight
  registerError.textContent = '';
  if (emailVerificationRequired && code.length !== 6) {
    registerError.textContent = 'Masukkan 6 digit kode dari email';
    registerCodeInput.focus();
    return;
  }
  setBusy(verifyCodeBtn, true, 'Memverifikasi...');
  try {
    const data = await api('/api/register', { ...registerPayload(), code });
    registerPasswordInput.value = '';
    registerConfirmInput.value = '';
    registerCodeInput.value = '';
    showRegisterStep(1);
    saveSession(data);
    connect();
  } catch (error) {
    // Data problem (e.g. username just got taken) -> back to the form.
    // Switch step first: showRegisterStep() clears the error box.
    if (error.field && error.field !== 'code') showRegisterStep(1);
    registerError.textContent = error.message;
    const fieldInput = { username: registerUsernameInput, email: registerEmailInput, password: registerPasswordInput }[error.field];
    if (fieldInput) fieldInput.focus();
  } finally {
    setBusy(verifyCodeBtn, false);
  }
}
const showRegisterBtn = document.querySelector('#showRegisterBtn');
const showLoginBtn = document.querySelector('#showLoginBtn');
const authError = document.querySelector('#authError');
const registerError = document.querySelector('#registerError');
const boardEl = document.querySelector('#board');
const roleBadge = document.querySelector('#roleBadge');
const profileName = document.querySelector('#profileName');
const profileElo = document.querySelector('#profileElo');
const logoutBtn = document.querySelector('#logoutBtn');
const findMatchBtn = document.querySelector('#findMatchBtn');
const cancelMatchBtn = document.querySelector('#cancelMatchBtn');
const resignBtn = document.querySelector('#resignBtn');
const onlineText = document.querySelector('#onlineText');
const whiteName = document.querySelector('#whiteName');
const blackName = document.querySelector('#blackName');
const whiteScore = document.querySelector('#whiteScore');
const blackScore = document.querySelector('#blackScore');
const whiteClock = document.querySelector('#whiteClock');
const blackClock = document.querySelector('#blackClock');
const whiteCard = document.querySelector('#whiteCard');
const blackCard = document.querySelector('#blackCard');
const whiteCaptured = document.querySelector('#whiteCaptured');
const blackCaptured = document.querySelector('#blackCaptured');
const moveList = document.querySelector('#moveList');
const leaderboardList = document.querySelector('#leaderboardList');
const roomLabel = document.querySelector('#roomLabel');
const matchOverlay = document.querySelector('#matchOverlay');
const overlayCancelBtn = document.querySelector('#overlayCancelBtn');
const promotionOverlay = document.querySelector('#promotionOverlay');
const resultOverlay = document.querySelector('#resultOverlay');
const resultKicker = document.querySelector('#resultKicker');
const resultTitle = document.querySelector('#resultTitle');
const resultText = document.querySelector('#resultText');
const resultCloseBtn = document.querySelector('#resultCloseBtn');
const duelStage = document.querySelector('#duelStage');
const loserKing = document.querySelector('#loserKing');
const bladePiece = document.querySelector('#bladePiece');
const rematchBox = document.querySelector('#rematchBox');
const rematchBtn = document.querySelector('#rematchBtn');
const rematchText = document.querySelector('#rematchText');
const chatStatus = document.querySelector('#chatStatus');
const chatList = document.querySelector('#chatList');
const chatForm = document.querySelector('#chatForm');
const chatInput = document.querySelector('#chatInput');
const botButtons = document.querySelectorAll('.botBtn');

const TEXT = '\uFE0E';
const pieces = {
  wp: '♟' + TEXT, wr: '♜' + TEXT, wn: '♞' + TEXT, wb: '♝' + TEXT, wq: '♛' + TEXT, wk: '♚' + TEXT,
  bp: '♟' + TEXT, br: '♜' + TEXT, bn: '♞' + TEXT, bb: '♝' + TEXT, bq: '♛' + TEXT, bk: '♚' + TEXT,
};
const initialBoard = [
  [{ color: 'b', type: 'r' }, { color: 'b', type: 'n' }, { color: 'b', type: 'b' }, { color: 'b', type: 'q' }, { color: 'b', type: 'k' }, { color: 'b', type: 'b' }, { color: 'b', type: 'n' }, { color: 'b', type: 'r' }],
  Array.from({ length: 8 }, () => ({ color: 'b', type: 'p' })),
  Array(8).fill(null),
  Array(8).fill(null),
  Array(8).fill(null),
  Array(8).fill(null),
  Array.from({ length: 8 }, () => ({ color: 'w', type: 'p' })),
  [{ color: 'w', type: 'r' }, { color: 'w', type: 'n' }, { color: 'w', type: 'b' }, { color: 'w', type: 'q' }, { color: 'w', type: 'k' }, { color: 'w', type: 'b' }, { color: 'w', type: 'n' }, { color: 'w', type: 'r' }],
];
const capturedSymbols = {
  w: { p: '♙', r: '♖', n: '♘', b: '♗', q: '♕' },
  b: { p: '♟' + TEXT, r: '♜', n: '♞', b: '♝', q: '♛' },
};
const countries = {
  ID: { flag: '🇮🇩', name: 'Indonesia' },
  MY: { flag: '🇲🇾', name: 'Malaysia' },
  SG: { flag: '🇸🇬', name: 'Singapore' },
  PH: { flag: '🇵🇭', name: 'Philippines' },
  TH: { flag: '🇹🇭', name: 'Thailand' },
  VN: { flag: '🇻🇳', name: 'Vietnam' },
  US: { flag: '🇺🇸', name: 'United States' },
  JP: { flag: '🇯🇵', name: 'Japan' },
  KR: { flag: '🇰🇷', name: 'South Korea' },
  CN: { flag: '🇨🇳', name: 'China' },
  IN: { flag: '🇮🇳', name: 'India' },
  BR: { flag: '🇧🇷', name: 'Brazil' },
  GB: { flag: '🇬🇧', name: 'United Kingdom' },
  DE: { flag: '🇩🇪', name: 'Germany' },
  FR: { flag: '🇫🇷', name: 'France' },
  AU: { flag: '🇦🇺', name: 'Australia' },
};

async function api(path, body) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: token ? 'Bearer ' + token : '',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    throw new Error('Server tidak merespons dengan benar. Coba lagi.');
  }
  if (!response.ok) {
    const error = new Error(data.error || 'Request gagal');
    error.field = data.field;
    throw error;
  }
  return data;
}

function saveSession(data) {
  // Switching accounts: revoke the previous session so it doesn't linger.
  if (token && token !== data.token) {
    fetch('/api/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }).catch(() => {});
  }
  sessionNotice.classList.add('hidden');
  token = data.token;
  me = data.user;
  localStorage.setItem(tokenStorageKey, token);
  sessionStorage.removeItem(tokenStorageKey);
  history.replaceState(null, '', '/play');
}

const USERNAME_RE = /^[a-z0-9_]{3,18}$/;

function localUsernameProblem(raw) {
  const value = raw.trim().toLowerCase();
  if (!value) return 'Isi username dulu';
  if (value.length < 3) return 'Username minimal 3 karakter';
  if (!USERNAME_RE.test(value)) return 'Hanya huruf, angka, dan _ (tanpa spasi/simbol)';
  return '';
}

function setUsernameHint(text, tone) {
  usernameHint.textContent = text;
  usernameHint.dataset.tone = tone || '';
}

function checkUsernameAvailability() {
  clearTimeout(usernameCheckTimer);
  const raw = registerUsernameInput.value;
  const problem = localUsernameProblem(raw);
  if (!raw.trim()) return setUsernameHint('3–18 karakter: huruf, angka, atau _', '');
  if (problem) return setUsernameHint(problem, 'bad');
  setUsernameHint('Mengecek username...', '');
  const seq = ++usernameCheckSeq;
  usernameCheckTimer = setTimeout(async () => {
    try {
      const result = await api('/api/username-available?username=' + encodeURIComponent(raw.trim()));
      if (seq !== usernameCheckSeq) return;
      setUsernameHint(result.available ? '✓ ' + result.username + ' tersedia' : '✗ ' + result.reason, result.available ? 'good' : 'bad');
    } catch {
      if (seq === usernameCheckSeq) setUsernameHint('', '');
    }
  }, 350);
}

// Keep error messages visible on small screens.
for (const box of [registerError, authError]) {
  new MutationObserver(() => {
    if (box.textContent) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }).observe(box, { childList: true, characterData: true, subtree: true });
}

function setBusy(button, busy, label) {
  if (!button.dataset.label) button.dataset.label = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? label : button.dataset.label;
}

async function login() {
  authError.textContent = '';
  if (!usernameInput.value.trim() || !passwordInput.value) {
    authError.textContent = 'Isi username dan password';
    return;
  }
  setBusy(loginBtn, true, 'Masuk...');
  try {
    const data = await api('/api/login', {
      username: usernameInput.value,
      password: passwordInput.value,
    });
    passwordInput.value = '';
    saveSession(data);
    connect();
  } catch (error) {
    authError.textContent = error.message;
  } finally {
    setBusy(loginBtn, false);
  }
}

async function registerAccount() {
  registerError.textContent = '';
  const problem = localUsernameProblem(registerUsernameInput.value);
  if (problem) {
    registerError.textContent = problem;
    registerUsernameInput.focus();
    return;
  }
  if (!EMAIL_RE.test(registerEmailInput.value.trim())) {
    registerError.textContent = 'Isi email yang valid (untuk reset password)';
    registerEmailInput.focus();
    return;
  }
  if (registerPasswordInput.value.length < 6) {
    registerError.textContent = 'Password minimal 6 karakter';
    registerPasswordInput.focus();
    return;
  }
  if (registerPasswordInput.value !== registerConfirmInput.value) {
    registerError.textContent = 'Konfirmasi password tidak sama';
    registerConfirmInput.focus();
    return;
  }
  await sendRegisterCode(createAccountBtn);
}

function showAuthPanel(panel) {
  authError.textContent = '';
  registerError.textContent = '';
  forgotMessage.textContent = '';
  resetError.textContent = '';
  for (const form of [authForm, registerForm, forgotForm, resetForm]) form.classList.toggle('hidden', form !== panel);
}

function showRegister() {
  showAuthPanel(registerForm);
  showRegisterStep(1);
  registerUsernameInput.focus();
}

function showLogin() {
  showAuthPanel(authForm);
  usernameInput.focus();
}

function showForgot() {
  showAuthPanel(forgotForm);
  forgotInput.value = usernameInput.value;
  forgotInput.focus();
}

function showReset() {
  authView.classList.remove('hidden');
  gameView.classList.add('hidden');
  sessionNotice.classList.add('hidden');
  showAuthPanel(resetForm);
  resetPasswordInput.focus();
}

async function requestReset() {
  forgotMessage.textContent = '';
  forgotMessage.dataset.tone = '';
  if (!forgotInput.value.trim()) {
    forgotMessage.textContent = 'Isi username atau email dulu';
    forgotMessage.dataset.tone = 'bad';
    return;
  }
  setBusy(forgotSubmitBtn, true, 'Mengirim...');
  try {
    const data = await api('/api/forgot-password', { identifier: forgotInput.value.trim() });
    forgotMessage.textContent = data.message;
    forgotMessage.dataset.tone = 'good';
  } catch (error) {
    forgotMessage.textContent = error.message;
    forgotMessage.dataset.tone = 'bad';
  } finally {
    setBusy(forgotSubmitBtn, false);
  }
}

async function submitReset() {
  resetError.textContent = '';
  if (resetPasswordInput.value.length < 6) {
    resetError.textContent = 'Password minimal 6 karakter';
    return;
  }
  if (resetPasswordInput.value !== resetConfirmInput.value) {
    resetError.textContent = 'Konfirmasi password tidak sama';
    return;
  }
  setBusy(resetSubmitBtn, true, 'Menyimpan...');
  try {
    const data = await api('/api/reset-password', { token: resetToken, password: resetPasswordInput.value });
    resetPasswordInput.value = '';
    resetConfirmInput.value = '';
    resetToken = '';
    token = '';  // old session was revoked server-side
    saveSession(data);
    connect();
  } catch (error) {
    resetError.textContent = error.message;
  } finally {
    setBusy(resetSubmitBtn, false);
  }
}

async function verifyEmailCode() {
  emailPromptMsg.textContent = '';
  setBusy(emailCodeBtn, true, '...');
  try {
    const data = await api('/api/me/email', { email: emailPromptInput.value.trim(), code: emailCodeInput.value.replace(/\D/g, '') });
    me = data.user;
    emailCodeRow.classList.add('hidden');
    renderEmailPrompt();
  } catch (error) {
    emailPromptMsg.textContent = error.message;
    emailPromptMsg.dataset.tone = 'bad';
  } finally {
    setBusy(emailCodeBtn, false);
  }
}

function renderEmailPrompt() {
  emailPrompt.classList.toggle('hidden', !me || Boolean(me.email));
}

async function saveEmail() {
  emailPromptMsg.textContent = '';
  if (!EMAIL_RE.test(emailPromptInput.value.trim())) {
    emailPromptMsg.textContent = 'Format email tidak valid';
    emailPromptMsg.dataset.tone = 'bad';
    return;
  }
  setBusy(emailPromptBtn, true, '...');
  try {
    const sent = await api('/api/me/email/send-code', { email: emailPromptInput.value.trim() });
    if (sent.required) {
      emailCodeRow.classList.remove('hidden');
      emailCodeInput.value = '';
      emailCodeInput.focus();
      emailPromptMsg.textContent = 'Kode dikirim ke ' + sent.email + '. Bisa kirim ulang setelah 60 detik.';
      emailPromptMsg.dataset.tone = 'good';
      return;
    }
    const data = await api('/api/me/email', { email: emailPromptInput.value.trim() });
    me = data.user;
    renderEmailPrompt();
  } catch (error) {
    emailPromptMsg.textContent = error.message;
    emailPromptMsg.dataset.tone = 'bad';
  } finally {
    setBusy(emailPromptBtn, false);
  }
}

function connect() {
  if (!token) {
    showAuth();
    return;
  }
  showGame();
  if (socket) socket.disconnect();

  socket = io({ auth: { token } });
  // Only drop the session when the server rejects the token; network blips
  // (server restart, flaky mobile data) should just let socket.io retry.
  socket.on('connect_error', (error) => {
    if (error?.message === 'unauthorized') logout();
    else roleBadge.textContent = 'Menyambung ulang...';
  });
  socket.on('connect', () => {
    if (roleBadge.textContent === 'Menyambung ulang...' || roleBadge.textContent === 'Offline') roleBadge.textContent = 'Online';
  });
  socket.on('me', (user) => {
    me = { ...me, ...user };
    renderProfile();
  });
  socket.on('role', ({ color, roomId }) => {
    matchOverlay.classList.add('hidden');
    myColor = color;
    roleBadge.textContent = color === 'w' ? 'Putih' : color === 'b' ? 'Hitam' : 'Spectator';
    roomLabel.textContent = roomId || 'no match';
  });
	  socket.on('state', (nextState) => {
    matchOverlay.classList.add('hidden');
    const moved = Boolean(state && nextState.pgn && nextState.pgn !== lastPgn);
    if (moved) playMoveSound();
    if (moved && nextState.isCheck && !nextState.result) playCheckSound();
    lastPgn = nextState.pgn || '';
    clockReceivedAt = Date.now();
	    state = nextState;
	    selected = null;
	    legalTargets.clear();
	    renderPanel();
	    renderBoard();
	    startClockTimer();
	    maybeShowResult(nextState);
	  });
  socket.on('leaderboard', renderLeaderboard);
  socket.on('queueSize', (size) => {
    roleBadge.dataset.queue = String(size);
  });
  socket.on('onlineCount', (size) => {
    onlineText.textContent = size + (size === 1 ? ' player' : ' players');
  });
  socket.on('matchmaking', ({ queued }) => {
    roleBadge.textContent = queued ? 'Mencari lawan' : myColor === 'w' ? 'Putih' : myColor === 'b' ? 'Hitam' : 'Online';
    matchOverlay.classList.toggle('hidden', !queued);
  });
  socket.on('invalidMove', () => {
    selected = null;
    legalTargets.clear();
    renderBoard();
  });
}

function showAuth() {
  authView.classList.remove('hidden');
  gameView.classList.add('hidden');
  resultOverlay.classList.add('hidden');
  showLogin();
}

function showGame() {
  authView.classList.add('hidden');
  gameView.classList.remove('hidden');
  showAuthPanel(authForm);
  if (!state) renderBoard();
}

function logout() {
  if (token) fetch('/api/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }).catch(() => {});
  sessionStorage.removeItem(tokenStorageKey);
  localStorage.removeItem(tokenStorageKey);
  token = '';
  me = null;
	  state = null;
	  lastResultKey = '';
	  lastPgn = '';
	  stopClockTimer();
  if (socket) socket.disconnect();
  socket = null;
  showAuth();
  roleBadge.textContent = 'Offline';
  profileName.textContent = '-';
	  profileElo.textContent = '-';
	  onlineText.textContent = '0 player';
	  whiteClock.textContent = '10:00';
	  blackClock.textContent = '10:00';
  whiteName.textContent = 'Menunggu lawan';
  blackName.textContent = 'Menunggu lawan';
  whiteScore.textContent = 'Putih';
  blackScore.textContent = 'Hitam';
	  whiteCard.classList.remove('activeClock', 'lowClock');
	  blackCard.classList.remove('activeClock', 'lowClock');
	  renderBoard();
	  matchOverlay.classList.add('hidden');
	}

function renderProfile() {
  if (!me) return;
  profileName.innerHTML = playerBadge(me);
  profileElo.textContent = me.elo;
  renderEmailPrompt();
}

function rankTier(player) {
  const elo = player?.elo || 0;
  if (elo >= 1800) return { icon: '♛', title: 'Raja Arena', className: 'rankSovereign' };
  if (elo >= 1600) return { icon: '✦', title: 'Samurai Mat', className: 'rankSamurai' };
  if (elo >= 1400) return { icon: '♜', title: 'Benteng Elite', className: 'rankElite' };
  if (elo >= 1200) return { icon: '♞', title: 'Ksatria Taktik', className: 'rankKnight' };
  if (elo >= 1050) return { icon: '◆', title: 'Prajurit Naik', className: 'rankRising' };
  return { icon: '♟', title: 'Pion Rookie', className: 'rankRookie' };
}

function leaderboardMark(index) {
  if (index === 0) return { icon: '♛', label: 'Top 1', className: 'leaderOne' };
  if (index === 1) return { icon: '◆', label: 'Top 2', className: 'leaderTwo' };
  if (index === 2) return { icon: '✦', label: 'Top 3', className: 'leaderThree' };
  if (index < 10) return { icon: '♜', label: '#' + (index + 1), className: 'leaderTop' };
  return { icon: '♞', label: '#' + (index + 1), className: 'leaderBase' };
}

function playerBadge(player) {
  const tier = rankTier(player);
  return '<span class="rankName ' + tier.className + '"><span class="rankLogo">' + tier.icon + '</span><span class="playerLine">' + countryBadge(player?.country) + '<span>' + player.username + '</span></span><small>' + tier.title + '</small></span>';
}

function squareName(row, col) {
  return ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'][col] + (8 - row);
}

function orientedBoard(board) {
  if (myColor !== 'b') return board;
  return [...board].reverse().map((row) => [...row].reverse());
}

function orientedSquare(row, col) {
  if (myColor !== 'b') return squareName(row, col);
  return squareName(7 - row, 7 - col);
}

function renderBoard() {
  boardEl.innerHTML = '';
  const board = state?.board || initialBoard;
  boardEl.classList.toggle('whiteTurn', Boolean(state && state.turn === 'w' && !state.result));
  boardEl.classList.toggle('blackTurn', Boolean(state && state.turn === 'b' && !state.result));

  orientedBoard(board).forEach((row, rowIndex) => {
    row.forEach((piece, colIndex) => {
      const square = document.createElement('button');
      const name = orientedSquare(rowIndex, colIndex);
      square.type = 'button';
      square.dataset.square = name;
      square.className = 'square ' + ((rowIndex + colIndex) % 2 === 0 ? 'light' : 'dark');
	      if (selected === name) square.classList.add('selected');
	      if (legalTargets.has(name)) square.classList.add('legal');
	      if (state?.lastMove?.from === name) square.classList.add('lastMove', 'lastMoveFrom');
	      if (state?.lastMove?.to === name) square.classList.add('lastMove', 'lastMoveTo');
      if (piece && state && !state.result && piece.color === state.turn) square.classList.add('turnPiece');

      if (piece) {
        const pieceEl = document.createElement('span');
        pieceEl.className = 'piece ' + (piece.color === 'w' ? 'white' : 'black');
        if (state && piece.color === myColor && state.turn === myColor && !state.isGameOver) {
          pieceEl.classList.add('draggablePiece');
        }
        pieceEl.textContent = pieces[piece.color + piece.type];
        square.append(pieceEl);
      }

      square.addEventListener('click', () => handleSquare(name, piece));
      square.addEventListener('pointerdown', (event) => startPieceDrag(event, name, piece));
      boardEl.append(square);
    });
  });
}

function handleSquare(name, piece) {
  if (suppressNextClick) {
    suppressNextClick = false;
    return;
  }
  initAudio();
  if (!state || state.isGameOver || myColor === 'spectator') return;
  if (state.turn !== myColor) return;

  if (selected && legalTargets.has(name)) {
    attemptMove(selected, name);
    return;
  }

  if (piece && piece.color === myColor) {
    selected = name;
    legalTargets = legalMovesFrom(name);
  } else {
    selected = null;
    legalTargets.clear();
  }
  renderBoard();
}

function attemptMove(from, to) {
  const promotions = promotionChoicesFor(from, to);
  if (promotions.length > 0) {
    pendingPromotion = { from, to };
    showPromotionChoices(promotions);
    return;
  }
  socket.emit('move', { from, to });
  selected = null;
  legalTargets.clear();
  renderBoard();
}

function startPieceDrag(event, from, piece) {
  if (!state || state.isGameOver || myColor === 'spectator') return;
  if (state.turn !== myColor || !piece || piece.color !== myColor) return;
  if (event.button !== undefined && event.button !== 0) return;

  initAudio();
  selected = from;
  legalTargets = legalMovesFrom(from);
  renderBoard();

  const sourceSquare = boardEl.querySelector('[data-square="' + from + '"]');
  const pieceEl = sourceSquare?.querySelector('.piece');
  if (!sourceSquare || !pieceEl) return;

  const ghost = pieceEl.cloneNode(true);
  ghost.classList.add('dragGhost');
  document.body.append(ghost);

  dragState = {
    from,
    ghost,
    startX: event.clientX,
    startY: event.clientY,
    moved: false,
  };
  sourceSquare.classList.add('dragSource');
  moveDragGhost(event.clientX, event.clientY);
  event.preventDefault();
  window.addEventListener('pointermove', movePieceDrag);
  window.addEventListener('pointerup', endPieceDrag, { once: true });
}

function moveDragGhost(x, y) {
  if (!dragState) return;
  dragState.ghost.style.left = x + 'px';
  dragState.ghost.style.top = y + 'px';
}

function movePieceDrag(event) {
  if (!dragState) return;
  const distance = Math.hypot(event.clientX - dragState.startX, event.clientY - dragState.startY);
  if (distance > 4) dragState.moved = true;
  moveDragGhost(event.clientX, event.clientY);
}

function endPieceDrag(event) {
  if (!dragState) return;
  window.removeEventListener('pointermove', movePieceDrag);
  const { from, ghost, moved } = dragState;
  ghost.remove();
  boardEl.querySelectorAll('.dragSource').forEach((square) => square.classList.remove('dragSource'));
  dragState = null;

  if (!moved) return;
  suppressNextClick = true;

  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.square');
  const to = target?.dataset.square;
  if (to && legalTargets.has(to)) {
    attemptMove(from, to);
    return;
  }

  selected = null;
  legalTargets.clear();
  renderBoard();
}

function legalMovesFrom(from) {
  const targets = new Set();
  for (const move of state.legalMoves || []) {
    if (move.from === from) targets.add(move.to);
  }
  return targets;
}

function promotionChoicesFor(from, to) {
  return (state.legalMoves || [])
    .filter((move) => move.from === from && move.to === to && move.promotion)
    .map((move) => move.promotion);
}

function showPromotionChoices(choices) {
  promotionOverlay.classList.remove('hidden');
  document.querySelectorAll('.promotionChoices button').forEach((button) => {
    button.hidden = !choices.includes(button.dataset.piece);
  });
}

function choosePromotion(piece) {
  if (!pendingPromotion) return;
  socket.emit('move', { ...pendingPromotion, promotion: piece });
  pendingPromotion = null;
  selected = null;
  legalTargets.clear();
  promotionOverlay.classList.add('hidden');
  renderBoard();
}

function renderPanel() {
	  if (!state) return;
	  roomLabel.textContent = state.id;
	  const turnName = state.turn === 'w' ? 'Putih' : 'Hitam';
    roleBadge.textContent = state.result ? 'Game Over' : turnName + ' jalan';
	
	  whiteName.innerHTML = playerBadge(state.players.w);
	  blackName.innerHTML = playerBadge(state.players.b);
	  whiteScore.textContent = 'Putih · ' + playerMeta(state.players.w);
	  blackScore.textContent = 'Hitam · ' + playerMeta(state.players.b);
	  renderCapturedPieces();
	  renderClocks();
	
	  if (state.result) {
    if (state.result.players) {
      if (me && state.result.players.w.id === me.id) me = { ...me, ...state.result.players.w };
      if (me && state.result.players.b.id === me.id) me = { ...me, ...state.result.players.b };
      renderProfile();
    }
	  } else if (state.isCheck) {
	    roleBadge.textContent = 'Check - ' + turnName;
	  } else {
	    roleBadge.textContent = turnName + ' jalan';
	  }

  moveList.innerHTML = '';
  const history = state.history || [];
  if (!history.length) moveList.innerHTML = '<li class="emptyNote">Belum ada langkah.</li>';
  for (let index = 0; index < history.length; index += 2) {
    const li = document.createElement('li');
    const num = document.createElement('span');
    num.className = 'moveNo';
    num.textContent = index / 2 + 1 + '.';
    const white = document.createElement('span');
    white.textContent = history[index];
    const black = document.createElement('span');
    black.textContent = history[index + 1] || '';
    li.append(num, white, black);
    moveList.append(li);
  }
  moveList.scrollTop = moveList.scrollHeight;
  renderChat();
  renderRematch();
}

function renderChat() {
  chatStatus.textContent = state?.id || 'no match';
  chatList.innerHTML = '';
  if (!(state?.chat || []).length) chatList.innerHTML = '<p class="emptyNote">Belum ada pesan. Sapa lawanmu!</p>';
  for (const message of state?.chat || []) {
    const row = document.createElement('div');
    row.className = 'chatMessage ' + (message.userId === me?.id ? 'mine' : 'theirs');
    const name = document.createElement('strong');
    name.innerHTML = countryBadge(message.country) + '<span>' + message.username + '</span><em>' + (message.color === 'w' ? 'Putih' : message.color === 'b' ? 'Hitam' : 'Penonton') + '</em>';
    const text = document.createElement('p');
    text.textContent = message.text;
    row.append(name, text);
    chatList.append(row);
  }
  chatList.scrollTop = chatList.scrollHeight;
}

function playerMeta(player) {
  return player.elo + ' ELO · ' + countryName(player?.country);
}

function countryBadge(code) {
  return '<span class="countryBadge" title="' + countryName(code) + '">' + countryFlag(code) + '</span>';
}

function countryFlag(code) {
  return countries[code]?.flag || '🌐';
}

function countryName(code) {
  return countries[code]?.name || 'Unknown';
}

function renderCapturedPieces() {
  renderCapturedFor(whiteCaptured, 'w');
  renderCapturedFor(blackCaptured, 'b');
}

function renderCapturedFor(element, color) {
  const captured = state?.captured?.[color] || [];
  element.classList.toggle('empty', captured.length === 0);
  if (captured.length === 0) {
    element.textContent = '';
    return;
  }
  const enemyColor = color === 'w' ? 'b' : 'w';
  element.textContent = captured.map((piece) => capturedSymbols[enemyColor][piece] || '').join(' ');
}

function renderRematch() {
  const show = Boolean(state?.result && myColor !== 'spectator');
  rematchBox.classList.toggle('hidden', !show);
  if (!show) {
    rematchText.textContent = 'Tunggu game selesai';
    rematchBtn.disabled = false;
    return;
  }
  const requested = state.rematchRequests || [];
  const mine = requested.includes(me?.id);
  rematchBtn.disabled = mine;
  if (mine && requested.length < 2) {
    rematchText.textContent = 'Menunggu lawan accept rematch';
  } else if (requested.length > 0) {
    rematchText.textContent = requested.length + '/2 player siap rematch';
  } else {
    rematchText.textContent = 'Ajak lawan main ulang';
  }
}

function formatClock(ms) {
	  const safeMs = Math.max(0, Math.ceil(ms || 0));
	  const totalSeconds = Math.ceil(safeMs / 1000);
	  const minutes = Math.floor(totalSeconds / 60);
	  const seconds = totalSeconds % 60;
	  return String(minutes) + ':' + String(seconds).padStart(2, '0');
	}

function visibleClocks() {
	  if (!state?.clocks) return { w: 10 * 60 * 1000, b: 10 * 60 * 1000 };
	  const clocks = { ...state.clocks };
	  if (!state.result && !state.isGameOver && clockReceivedAt) {
	    const elapsed = Date.now() - clockReceivedAt;
	    clocks[state.turn] = Math.max(0, clocks[state.turn] - elapsed);
	  }
	  return clocks;
	}

function renderClocks() {
	  const clocks = visibleClocks();
	  whiteClock.textContent = formatClock(clocks.w);
	  blackClock.textContent = formatClock(clocks.b);
	  whiteCard.classList.toggle('activeClock', Boolean(state && !state.result && state.turn === 'w'));
	  blackCard.classList.toggle('activeClock', Boolean(state && !state.result && state.turn === 'b'));
	  whiteCard.classList.toggle('lowClock', clocks.w <= 30 * 1000);
	  blackCard.classList.toggle('lowClock', clocks.b <= 30 * 1000);
	}

function startClockTimer() {
	  if (clockTimer) return;
	  clockTimer = setInterval(() => {
	    if (!state) return;
	    renderClocks();
	  }, 250);
	}

function stopClockTimer() {
	  if (!clockTimer) return;
	  clearInterval(clockTimer);
	  clockTimer = null;
		}

function renderLeaderboard(players) {
  leaderboardList.innerHTML = '';
  for (const [index, player] of players.slice(0, 5).entries()) {
    const mark = leaderboardMark(index);
    const tier = rankTier(player);
    const li = document.createElement('li');
    li.className = mark.className;
    li.innerHTML = '<span class="leaderLogo">' + (index + 1) + '</span><div class="leaderMain"><strong>' + countryFlag(player.country) + ' ' + player.username + '</strong><span>' + tier.title + ' · ' + player.wins + 'W ' + player.losses + 'L ' + player.draws + 'D</span></div><b>' + player.elo + '</b>';
    leaderboardList.append(li);
  }
}

function maybeShowResult(nextState) {
  if (!nextState.result) return;
  const key = nextState.id + ':' + nextState.result.type + ':' + nextState.result.winner;
  if (key === lastResultKey) return;
  lastResultKey = key;

  const mySide = nextState.players.w.id === me?.id ? 'w' : nextState.players.b.id === me?.id ? 'b' : null;
  const didWin = nextState.result.winner && nextState.result.winner === mySide;
  const didLose = nextState.result.winner && nextState.result.winner !== mySide;

  resultOverlay.classList.remove('victory', 'defeat', 'draw', 'hidden', 'play');
  resultOverlay.classList.add(didWin ? 'victory' : didLose ? 'defeat' : 'draw');
  resultOverlay.classList.remove('winner-white', 'winner-black', 'loser-white', 'loser-black');

  const winner = nextState.result.winner;
  const loser = winner === 'w' ? 'b' : winner === 'b' ? 'w' : null;
  if (winner && loser) {
    resultOverlay.classList.add(winner === 'w' ? 'winner-white' : 'winner-black');
    resultOverlay.classList.add(loser === 'w' ? 'loser-white' : 'loser-black');
    duelStage.classList.remove('hidden');
    loserKing.textContent = loser === 'w' ? '♔' : '♚';
    bladePiece.textContent = winner === 'w' ? '♕' : '♛';
  } else {
    duelStage.classList.add('hidden');
  }

  resultKicker.textContent = nextState.result.type === 'checkmate' ? 'Checkmate' : 'Game Over';
  resultTitle.textContent = didWin ? 'Menang' : didLose ? 'Kalah' : 'Seri';
  resultText.textContent = nextState.result.text;
  requestAnimationFrame(() => {
    resultOverlay.classList.add('play');
    if (winner && loser) playVictorySound();
  });
}

function initAudio() {
  if (!audioContext) {
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioContext.state === 'suspended') audioContext.resume();
  return audioContext;
}

function playMoveSound() {
  const ctx = initAudio();
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();

  osc.type = 'triangle';
  osc.frequency.setValueAtTime(180, now);
  osc.frequency.exponentialRampToValueAtTime(92, now + 0.08);
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(900, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.16, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.13);
}

function playSlashSound() {
  const ctx = initAudio();
  const now = ctx.currentTime;
  const duration = 0.74;
  const samples = Math.floor(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, samples, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  for (let i = 0; i < samples; i++) {
    const t = i / samples;
    const attack = Math.min(1, t / 0.025);
    const decay = Math.pow(1 - t, 4.2);
    data[i] = (Math.random() * 2 - 1) * attack * decay;
  }

  const noise = ctx.createBufferSource();
  const highpass = ctx.createBiquadFilter();
  const sweep = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  const ring = ctx.createOscillator();
  const ringGain = ctx.createGain();
  const clang = ctx.createOscillator();
  const clangGain = ctx.createGain();

  noise.buffer = buffer;
  highpass.type = 'highpass';
  highpass.frequency.setValueAtTime(1800, now);
  sweep.type = 'bandpass';
  sweep.Q.setValueAtTime(14, now);
  sweep.frequency.setValueAtTime(7800, now);
  sweep.frequency.exponentialRampToValueAtTime(1100, now + 0.34);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.7, now + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);

  ring.type = 'sine';
  ring.frequency.setValueAtTime(2400, now + 0.02);
  ring.frequency.exponentialRampToValueAtTime(680, now + 0.3);
  ringGain.gain.setValueAtTime(0.0001, now);
  ringGain.gain.exponentialRampToValueAtTime(0.32, now + 0.035);
  ringGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);

  clang.type = 'triangle';
  clang.frequency.setValueAtTime(1760, now + 0.11);
  clang.frequency.exponentialRampToValueAtTime(980, now + 0.5);
  clangGain.gain.setValueAtTime(0.0001, now + 0.1);
  clangGain.gain.exponentialRampToValueAtTime(0.42, now + 0.13);
  clangGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);

  noise.connect(highpass);
  highpass.connect(sweep);
  sweep.connect(gain);
  gain.connect(ctx.destination);
  ring.connect(ringGain);
  ringGain.connect(ctx.destination);
  clang.connect(clangGain);
  clangGain.connect(ctx.destination);

  noise.start(now);
  noise.stop(now + duration);
  ring.start(now);
  ring.stop(now + 0.46);
  clang.start(now + 0.16);
  clang.stop(now + 0.64);
}

function playVictorySound() {
  const audio = new Audio(victorySoundUrl);
  audio.volume = 1;
  audio.currentTime = 0;
  audio.play().catch(() => playSlashSound());
}

function playCheckSound() {
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  const audio = new Audio(checkSoundUrl);
  audio.volume = 1;
  audio.currentTime = 0;
  audio.play().catch(playCheckTone);
}

function playCheckTone() {
  const ctx = initAudio();
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(520, now);
  osc.frequency.setValueAtTime(620, now + 0.12);
  osc.frequency.setValueAtTime(520, now + 0.24);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.36);
}

authForm.addEventListener('submit', (event) => {
  event.preventDefault();
  initAudio();
  login();
});

registerForm.addEventListener('submit', (event) => {
  event.preventDefault();
  initAudio();
  registerAccount();
});
showRegisterBtn.addEventListener('click', showRegister);
document.querySelector('#showForgotBtn').addEventListener('click', showForgot);
document.querySelectorAll('.backToLogin').forEach((button) => button.addEventListener('click', () => {
  history.replaceState(null, '', '/play');
  showLogin();
}));
forgotForm.addEventListener('submit', (event) => { event.preventDefault(); requestReset(); });
resetForm.addEventListener('submit', (event) => { event.preventDefault(); submitReset(); });
emailPrompt.addEventListener('submit', (event) => { event.preventDefault(); saveEmail(); });
emailCodeBtn.addEventListener('click', verifyEmailCode);
emailCodeInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); verifyEmailCode(); } });
verifyCodeBtn.addEventListener('click', completeRegistration);
resendCodeBtn.addEventListener('click', () => sendRegisterCode(resendCodeBtn));
document.querySelector('#editRegisterBtn').addEventListener('click', () => showRegisterStep(1));
registerCodeInput.addEventListener('input', () => {
  registerCodeInput.value = registerCodeInput.value.replace(/\D/g, '').slice(0, 6);
  // Auto-submit once per distinct 6-digit code (avoids burning attempts twice).
  if (registerCodeInput.value.length === 6 && registerCodeInput.value !== lastSubmittedCode) {
    lastSubmittedCode = registerCodeInput.value;
    completeRegistration();
  }
});
registerCodeInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); completeRegistration(); } });
registerUsernameInput.addEventListener('input', checkUsernameAvailability);
showPasswordToggle.addEventListener('change', () => {
  const type = showPasswordToggle.checked ? 'text' : 'password';
  registerPasswordInput.type = type;
  registerConfirmInput.type = type;
});
showLoginBtn.addEventListener('click', showLogin);
logoutBtn.addEventListener('click', logout);
findMatchBtn.addEventListener('click', () => {
  initAudio();
  if (socket) socket.emit('findMatch');
});
botButtons.forEach((button) => {
  button.addEventListener('click', () => {
    initAudio();
    if (socket) socket.emit('playBot', button.dataset.level);
  });
});
cancelMatchBtn.addEventListener('click', () => socket && socket.emit('cancelMatch'));
overlayCancelBtn.addEventListener('click', () => socket && socket.emit('cancelMatch'));
resignBtn.addEventListener('click', () => {
  initAudio();
  if (socket) socket.emit('resign');
});
rematchBtn.addEventListener('click', () => {
  initAudio();
  if (socket) socket.emit('rematch');
});
chatForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const message = chatInput.value.trim();
  if (!message || !socket) return;
  socket.emit('chatMessage', message);
  chatInput.value = '';
});
resultCloseBtn.addEventListener('click', () => resultOverlay.classList.add('hidden'));
document.querySelectorAll('.promotionChoices button').forEach((button) => {
  button.addEventListener('click', () => choosePromotion(button.dataset.piece));
});

const requestedAuth = location.hash === '#register' ? 'register' : location.hash === '#login' ? 'login' : null;
if (location.hash.startsWith('#reset=')) {
  resetToken = location.hash.slice('#reset='.length);
  history.replaceState(null, '', '/play');  // keep the token out of history/screenshots
  showReset();
} else if (token) {
  api('/api/me')
    .then((data) => {
      if (requestedAuth) return showAccountSwitch(data.user, requestedAuth);
      me = data.user;
      connect();
    })
    // Network failure (server restarting) -> keep the token and let socket.io retry.
    .catch((error) => (error instanceof TypeError ? connect() : logout()));
} else {
  logout();
  if (location.hash === '#register') showRegister();
}

// Logged-in user opened /play#register or /play#login (e.g. new tab from the
// landing page): show the form instead of jumping into the active account.
function showAccountSwitch(user, mode) {
  me = user;
  authView.classList.remove('hidden');
  gameView.classList.add('hidden');
  sessionUser.textContent = user.username;
  sessionUserBtn.textContent = user.username;
  sessionNotice.classList.remove('hidden');
  if (mode === 'register') showRegister();
  else showLogin();
}

continueSessionBtn.addEventListener('click', () => {
  sessionNotice.classList.add('hidden');
  history.replaceState(null, '', '/play');
  connect();
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
