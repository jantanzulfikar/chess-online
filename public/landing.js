const countries = {
  ID: ['🇮🇩', 'Indonesia'], MY: ['🇲🇾', 'Malaysia'], SG: ['🇸🇬', 'Singapore'], PH: ['🇵🇭', 'Philippines'],
  TH: ['🇹🇭', 'Thailand'], VN: ['🇻🇳', 'Vietnam'], US: ['🇺🇸', 'United States'], JP: ['🇯🇵', 'Japan'],
  KR: ['🇰🇷', 'South Korea'], CN: ['🇨🇳', 'China'], IN: ['🇮🇳', 'India'], BR: ['🇧🇷', 'Brazil'],
  GB: ['🇬🇧', 'United Kingdom'], DE: ['🇩🇪', 'Germany'], FR: ['🇫🇷', 'France'], AU: ['🇦🇺', 'Australia'],
};

const $ = (selector) => document.querySelector(selector);
const rankBody = $('#rankBody');
const rankSearch = $('#rankSearch');
const rankCountry = $('#rankCountry');
const rankFoot = $('#rankFoot');
const lookupForm = $('#lookupForm');
const lookupInput = $('#lookupInput');
const lookupResult = $('#lookupResult');
let searchTimer = null;

for (const [code, [flag, name]] of Object.entries(countries)) {
  const option = document.createElement('option');
  option.value = code;
  option.textContent = flag + ' ' + name;
  rankCountry.append(option);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function flagOf(code) {
  return countries[code]?.[0] || '🏳️';
}

function winRate(player) {
  return player.games ? Math.round((player.wins / player.games) * 100) + '%' : '–';
}

function tierOf(elo) {
  if (elo >= 1600) return 'Grandmaster';
  if (elo >= 1400) return 'Master';
  if (elo >= 1200) return 'Knight';
  if (elo >= 1050) return 'Bishop';
  return 'Pion Rookie';
}

async function getJson(url) {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

async function loadStats() {
  try {
    const { ok, data } = await getJson('/api/stats');
    if (!ok) return;
    $('#statPlayers').textContent = data.totalPlayers;
    $('#statOnline').textContent = data.onlinePlayers;
    $('#statLive').textContent = data.liveMatches;
    $('#statGames').textContent = data.rankedGames;
  } catch {}
}

async function loadRanking() {
  const params = new URLSearchParams({ limit: '100' });
  if (rankSearch.value.trim()) params.set('q', rankSearch.value.trim());
  if (rankCountry.value) params.set('country', rankCountry.value);
  try {
    const { ok, data } = await getJson('/api/leaderboard?' + params);
    if (!ok) throw new Error();
    renderRanking(data);
  } catch {
    rankBody.innerHTML = '<tr><td colspan="6" class="lpEmpty">Gagal memuat ranking. Coba refresh.</td></tr>';
  }
}

function renderRanking({ players, total, totalPlayers }) {
  if (!players.length) {
    rankBody.innerHTML = '<tr><td colspan="6" class="lpEmpty">Belum ada player yang cocok.</td></tr>';
    rankFoot.textContent = '';
    return;
  }
  rankBody.innerHTML = players.map((player) => {
    const medal = player.rank === 1 ? '🥇' : player.rank === 2 ? '🥈' : player.rank === 3 ? '🥉' : player.rank;
    return `<tr class="${player.rank <= 3 ? 'lpTop' + player.rank : ''}">
      <td class="lpRank">${medal}</td>
      <td><button class="lpPlayerLink" type="button" data-user="${escapeHtml(player.username)}">${flagOf(player.country)} ${escapeHtml(player.username)}</button><small>${tierOf(player.elo)}</small></td>
      <td><b>${player.elo}</b></td>
      <td>${player.wins} / ${player.losses} / ${player.draws}</td>
      <td>${winRate(player)}</td>
      <td>${player.games}</td>
    </tr>`;
  }).join('');
  const shown = Math.min(players.length, total);
  rankFoot.textContent = `Menampilkan ${shown} dari ${total} player` + (total !== totalPlayers ? ` (total ${totalPlayers} terdaftar)` : '') + ' · update otomatis tiap 30 detik';
}

async function lookup(username) {
  const value = username.trim().toLowerCase();
  lookupResult.classList.remove('hidden');
  if (!value) {
    lookupResult.innerHTML = '<p class="lpBad">Ketik username dulu.</p>';
    return;
  }
  lookupResult.innerHTML = '<p class="lpMuted">Mengecek...</p>';
  try {
    const { status, data } = await getJson('/api/players/' + encodeURIComponent(value));
    if (status === 404) {
      const availability = await getJson('/api/username-available?username=' + encodeURIComponent(value));
      const info = availability.data;
      lookupResult.innerHTML = info.valid && info.available
        ? `<p><span class="lpPill lpPillNo">Belum terdaftar</span> Username <b>${escapeHtml(info.username)}</b> masih tersedia.</p>
           <a class="lpBtn" href="/play#register">Daftar pakai nama ini</a>`
        : `<p><span class="lpPill lpPillNo">Belum terdaftar</span> ${escapeHtml(info.reason || 'Username tidak valid')}.</p>`;
      return;
    }
    if (!data.registered) throw new Error();
    const p = data.player;
    const joined = p.createdAt ? new Date(p.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : '-';
    lookupResult.innerHTML = `
      <div class="lpProfile">
        <div class="lpProfileHead">
          <span class="lpPill lpPillYes">✓ Terdaftar</span>
          <h3>${flagOf(p.country)} ${escapeHtml(p.username)}</h3>
          <p class="lpMuted">${tierOf(p.elo)} · bergabung ${joined}</p>
        </div>
        <div class="lpProfileStats">
          <div><strong>#${p.rank}</strong><span>Rank</span></div>
          <div><strong>${p.elo}</strong><span>ELO</span></div>
          <div><strong>${p.wins}/${p.losses}/${p.draws}</strong><span>W / L / D</span></div>
          <div><strong>${winRate(p)}</strong><span>Win rate</span></div>
        </div>
      </div>`;
  } catch {
    lookupResult.innerHTML = '<p class="lpBad">Gagal mengecek player. Coba lagi.</p>';
  }
}

lookupForm.addEventListener('submit', (event) => {
  event.preventDefault();
  lookup(lookupInput.value);
});

rankBody.addEventListener('click', (event) => {
  const button = event.target.closest('.lpPlayerLink');
  if (!button) return;
  lookupInput.value = button.dataset.user;
  lookup(button.dataset.user);
  document.querySelector('#cek').scrollIntoView({ behavior: 'smooth' });
});

rankSearch.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadRanking, 250);
});
rankCountry.addEventListener('change', loadRanking);

loadStats();
loadRanking();
setInterval(() => {
  if (document.hidden) return;
  loadStats();
  loadRanking();
}, 30000);
