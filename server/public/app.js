// Tuvis Lab yönetim paneli — harici bağımlılık/CDN yok, tüm istekler aynı origin.
// Tüm yakalanan veri yalnızca textContent ile yazılır; HTML olarak yorumlanmaz.
'use strict';

(function () {
  const TOKEN_KEY = 'panelToken';
  const MAX_TEXT = 120;
  const PAGE_SIZE = 50;

  const $ = (id) => document.getElementById(id);
  const loginView = $('login');
  const dashboard = $('dashboard');
  const loginForm = $('login-form');
  const tokenInput = $('panel-token');
  const loginError = $('login-error');
  const stealthToggle = $('stealth-toggle');
  const allowlist = $('allowlist');
  const clearBtn = $('clear-btn');
  const exportJsonBtn = $('export-json-btn');
  const exportCsvBtn = $('export-csv-btn');
  const tbody = $('capture-body');
  const emptyMsg = $('empty');
  const statusEl = $('status');
  const statStealth = $('stat-stealth');
  const statCount = $('stat-count');
  const statFlagged = $('stat-flagged');
  const statChats = $('stat-chats');
  const statStream = $('stat-stream');
  const statLast = $('stat-last');
  const statHealth = $('stat-health');
  const statMemory = $('stat-memory');

  // Olaylar
  const filterQ = $('filter-q');
  const filterChat = $('filter-chat');
  const filterDirection = $('filter-direction');
  const filterRisk = $('filter-risk');
  const filterFlagged = $('filter-flagged');
  const applyFiltersBtn = $('apply-filters-btn');
  const resetFiltersBtn = $('reset-filters-btn');
  const eventsSummary = $('events-summary');
  const prevPageBtn = $('prev-page-btn');
  const nextPageBtn = $('next-page-btn');
  const pageInfo = $('page-info');

  // Genel bakış
  const riskBreakdown = $('risk-breakdown');
  const hourlyChart = $('hourly-chart');
  const topChatsBody = $('top-chats-body');
  const topChatsEmpty = $('top-chats-empty');
  const directionSummary = $('direction-summary');

  // DLP
  const dlpEnabled = $('dlp-enabled');
  const dlpMode = $('dlp-mode');
  const dlpKeywords = $('dlp-keywords');
  const dlpSaveBtn = $('dlp-save-btn');
  const dlpAlertsBody = $('dlp-alerts-body');
  const dlpAlertsEmpty = $('dlp-alerts-empty');

  // Ayarlar
  const retentionDaysInput = $('retention-days');
  const maxEventsInput = $('max-events');
  const retentionSaveBtn = $('retention-save-btn');
  const retentionInfo = $('retention-info');

  // Denetim
  const auditRefreshBtn = $('audit-refresh-btn');
  const auditBody = $('audit-body');
  const auditEmpty = $('audit-empty');

  let events = [];           // canlı akıştan gelen son kayıtlar (özet için)
  let stream = null;
  let page = 0;
  let totalFiltered = 0;
  let activeTab = 'overview';
  let healthTimer = null;

  const getToken = () => sessionStorage.getItem(TOKEN_KEY) || '';
  const setToken = (token) => sessionStorage.setItem(TOKEN_KEY, token);
  const clearToken = () => sessionStorage.removeItem(TOKEN_KEY);

  function setStatus(message) {
    statusEl.textContent = message || '';
  }

  function showLogin(message) {
    loginView.hidden = false;
    dashboard.hidden = true;
    if (message) {
      loginError.textContent = message;
      loginError.hidden = false;
    }
  }

  function showDashboard() {
    loginView.hidden = true;
    dashboard.hidden = false;
  }

  // Panel token her isteğe x-panel-token olarak eklenir.
  async function api(path, options = {}) {
    const headers = Object.assign({ 'x-panel-token': getToken() }, options.headers || {});
    const res = await fetch(path, Object.assign({}, options, { headers }));
    if (res.status === 401) {
      clearToken();
      showLogin('Oturum sona erdi veya token geçersiz. Yeniden girin.');
    }
    return res;
  }

  function truncated(value) {
    const text = value === undefined || value === null ? '' : String(value);
    return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
  }

  function parseAllowlist(raw) {
    return String(raw || '').split(',').map((s) => s.trim()).filter(Boolean);
  }

  function isAllowed(event) {
    const names = parseAllowlist(allowlist.value);
    if (!names.length) return true;
    return names.includes(event.chat);
  }

  // Veri metin düğümleriyle yazılır: yakalanan metin asla HTML olarak yorumlanmaz.
  function cell(row, className, value) {
    const td = document.createElement('td');
    if (className) td.className = className;
    td.textContent = value;
    row.appendChild(td);
    return td;
  }

  function riskLabel(risk) {
    if (!risk || risk.level === 'none' || !risk.level) return 'none';
    return `${risk.level} (${(risk.findings || []).length})`;
  }

  function appendRow(event) {
    const tr = document.createElement('tr');
    tr.dataset.id = event.id || '';
    cell(tr, 'time', event.ts || '');
    cell(tr, 'chat', event.chat || '');
    cell(tr, 'direction', event.direction || '');
    const riskTd = cell(tr, `risk risk-${event.risk ? event.risk.level : 'none'}`, riskLabel(event.risk));
    if (event.risk && event.risk.level && event.risk.level !== 'none') {
      riskTd.title = (event.risk.findings || []).map((f) => `${f.type}:${f.count}`).join(', ');
    }
    cell(tr, 'text', truncated(event.text));
    const actions = document.createElement('td');
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'danger small';
    del.textContent = 'Sil';
    del.addEventListener('click', () => deleteEvent(event.id));
    actions.appendChild(del);
    tr.appendChild(actions);
    tbody.appendChild(tr);
  }

  function updateStealth(value) {
    statStealth.textContent = value ? 'AÇIK' : 'KAPALI';
    statStealth.style.color = value ? 'var(--danger)' : 'var(--ok)';
  }

  function updateCounters() {
    statCount.textContent = String(events.length);
    const last = events.length ? events[events.length - 1].ts : null;
    statLast.textContent = last || '—';
  }

  function renderSummary(stats) {
    if (!stats) return;
    statFlagged.textContent = String(stats.flagged || 0);
    statChats.textContent = String(stats.chats || 0);
    directionSummary.textContent = `in: ${stats.byDirection ? stats.byDirection.in : 0} · out: ${stats.byDirection ? stats.byDirection.out : 0}`;

    riskBreakdown.replaceChildren();
    const levels = ['high', 'medium', 'low', 'none'];
    for (const level of levels) {
      const box = document.createElement('div');
      box.className = `risk-card risk-${level}`;
      const label = document.createElement('span');
      label.textContent = level;
      const value = document.createElement('strong');
      value.textContent = String((stats.byRisk && stats.byRisk[level]) || 0);
      box.appendChild(label);
      box.appendChild(value);
      riskBreakdown.appendChild(box);
    }

    hourlyChart.replaceChildren();
    const hourly = Array.isArray(stats.hourly) ? stats.hourly : [];
    const peak = Math.max(1, ...hourly.map((h) => h.count));
    for (const point of hourly) {
      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.style.height = `${Math.round((point.count / peak) * 100)}%`;
      bar.title = `${point.hour}: ${point.count}`;
      hourlyChart.appendChild(bar);
    }

    topChatsBody.replaceChildren();
    const chats = Array.isArray(stats.topChats) ? stats.topChats : [];
    for (const item of chats) {
      const tr = document.createElement('tr');
      cell(tr, 'chat', item.chat);
      cell(tr, 'num', String(item.count));
      topChatsBody.appendChild(tr);
    }
    topChatsEmpty.hidden = chats.length !== 0;
  }

  function renderRiskFindings(stats) {
    // Bulgu türlerini risk dağılımı altında özetle (varsa).
    if (!stats || !stats.findings) return;
    const entries = Object.entries(stats.findings).sort((a, b) => b[1] - a[1]);
    if (!entries.length) return;
    const box = document.createElement('p');
    box.className = 'muted';
    box.textContent = `Bulgu türleri: ${entries.map(([type, count]) => `${type}×${count}`).join(', ')}`;
    riskBreakdown.appendChild(box);
  }

  async function loadState() {
    const res = await api('/api/state');
    if (!res.ok) return;
    const state = await res.json();
    events = Array.isArray(state.events) ? state.events.slice() : [];
    stealthToggle.checked = Boolean(state.stealth);
    updateStealth(state.stealth);
    allowlist.value = Array.isArray(state.allowlist) ? state.allowlist.join(', ') : '';
    if (state.settings) {
      dlpEnabled.checked = Boolean(state.settings.dlp && state.settings.dlp.enabled);
      dlpMode.value = (state.settings.dlp && state.settings.dlp.mode) || 'monitor';
      dlpKeywords.value = (state.settings.dlp && state.settings.dlp.keywords) ? state.settings.dlp.keywords.join(', ') : '';
      retentionDaysInput.value = state.settings.retentionDays;
      maxEventsInput.value = state.settings.maxEvents;
      retentionInfo.textContent = `Yürürlükteki politika: ${state.settings.retentionDays} gün / maks ${state.settings.maxEvents} olay`;
    }
    renderSummary(state.stats);
    renderRiskFindings(state.stats);
    updateCounters();
  }

  async function loadHealth() {
    try {
      const res = await fetch('/relay/health');
      if (!res.ok) return;
      const h = await res.json();
      statHealth.textContent = `v${h.version || '?'} · ${h.uptimeSeconds || 0}s`;
      statMemory.textContent = h.memory ? `${h.memory.rssMb} MB` : '—';
    } catch {
      statHealth.textContent = 'erişilemiyor';
      statMemory.textContent = '—';
    }
  }

  function buildFilterQuery() {
    const params = new URLSearchParams();
    if (filterQ.value.trim()) params.set('q', filterQ.value.trim());
    if (filterChat.value.trim()) params.set('chat', filterChat.value.trim());
    if (filterDirection.value) params.set('direction', filterDirection.value);
    if (filterRisk.value) params.set('risk', filterRisk.value);
    if (filterFlagged.checked) params.set('flagged', '1');
    return params;
  }

  async function loadEvents() {
    const params = buildFilterQuery();
    params.set('limit', String(PAGE_SIZE));
    params.set('offset', String(page * PAGE_SIZE));
    try {
      const res = await api(`/api/events?${params.toString()}`);
      if (!res.ok) throw new Error('events failed');
      const data = await res.json();
      totalFiltered = data.total || 0;
      tbody.replaceChildren();
      const list = Array.isArray(data.events) ? data.events : [];
      for (const event of list) appendRow(event);
      emptyMsg.hidden = list.length !== 0;
      const pages = Math.max(1, Math.ceil(totalFiltered / PAGE_SIZE));
      pageInfo.textContent = `Sayfa ${page + 1} / ${pages} · ${totalFiltered} kayıt`;
      prevPageBtn.disabled = page === 0;
      nextPageBtn.disabled = page >= pages - 1;
      if (emptyMsg.hidden) emptyMsg.textContent = 'Henüz kayıt yok.';
      else eventsSummary.textContent = `${totalFiltered} kayıt eşleşti.`;
      if (!list.length && page > 0) {
        page -= 1;
        await loadEvents();
      }
    } catch {
      setStatus('Olaylar yüklenemedi.');
    }
  }

  async function refreshAll() {
    await loadState();
    await loadEvents();
    await loadHealth();
    if (activeTab === 'dlp') await loadDlpAlerts();
    if (activeTab === 'audit') await loadAudit();
  }

  async function loadDlpAlerts() {
    try {
      const res = await api('/api/dlp/alerts?limit=100');
      if (!res.ok) return;
      const data = await res.json();
      dlpAlertsBody.replaceChildren();
      const alerts = Array.isArray(data.alerts) ? data.alerts : [];
      for (const ev of alerts) {
        const tr = document.createElement('tr');
        cell(tr, 'time', ev.ts || '');
        cell(tr, 'chat', ev.chat || '');
        cell(tr, `risk risk-${ev.risk ? ev.risk.level : 'none'}`, riskLabel(ev.risk));
        cell(tr, 'text', (ev.risk && ev.risk.findings || []).map((f) => `${f.type}×${f.count}`).join(', '));
        cell(tr, 'text', truncated(ev.text));
        dlpAlertsBody.appendChild(tr);
      }
      dlpAlertsEmpty.hidden = alerts.length !== 0;
    } catch {
      setStatus('DLP uyarıları yüklenemedi.');
    }
  }

  async function loadAudit() {
    try {
      const res = await api('/api/audit?limit=200');
      if (!res.ok) return;
      const data = await res.json();
      auditBody.replaceChildren();
      const entries = Array.isArray(data.entries) ? data.entries : [];
      for (const entry of entries) {
        const tr = document.createElement('tr');
        cell(tr, 'time', entry.ts || '');
        cell(tr, 'action', entry.action || '');
        cell(tr, 'text', JSON.stringify(entry.detail || {}));
        auditBody.appendChild(tr);
      }
      auditEmpty.hidden = entries.length !== 0;
    } catch {
      setStatus('Denetim kaydı yüklenemedi.');
    }
  }

  async function deleteEvent(id) {
    if (!id) return;
    try {
      const res = await api(`/api/events/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.status === 404) {
        setStatus('Kayıt bulunamadı (belki zaten silindi).');
      } else if (res.ok) {
        setStatus('Kayıt silindi.');
      } else {
        setStatus('Silme başarısız.');
        return;
      }
      await refreshAll();
    } catch {
      setStatus('Silme başarısız.');
    }
  }

  function connectStream() {
    if (stream) return;
    const source = new EventSource('/events');
    stream = source;
    source.onopen = () => { statStream.textContent = 'bağlı'; };
    source.onerror = () => { statStream.textContent = 'kopuk — yeniden bağlanıyor…'; };
    source.onmessage = (message) => {
      let record;
      try {
        record = JSON.parse(message.data);
      } catch {
        return;
      }
      events.push(record);
      updateCounters();
      if (activeTab === 'overview') {
        // Özet istatistikleri tazele (kısa debounce).
        clearTimeout(connectStream._timer);
        connectStream._timer = setTimeout(() => { loadState().catch(() => {}); }, 300);
      } else if (activeTab === 'events') {
        // Filtreye uyan yeni kayıt varsa listeyi tazele.
        if ((filterQ.value.trim() === '' && filterChat.value.trim() === '' &&
             !filterDirection.value && !filterRisk.value && !filterFlagged.checked) ||
            (filterChat.value.trim() === record.chat)) {
          loadEvents().catch(() => {});
        }
      }
    };
  }

  async function download(format) {
    const params = buildFilterQuery();
    params.set('format', format);
    const res = await api(`/api/export?${params.toString()}`);
    if (!res.ok) {
      setStatus(`Dışa aktarma başarısız (${res.status}).`);
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = format === 'csv' ? 'capture.csv' : 'capture.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setStatus(`${format.toUpperCase()} dosyası indirildi.`);
  }

  function switchTab(name) {
    activeTab = name;
    for (const btn of document.querySelectorAll('.tab')) {
      const selected = btn.dataset.tab === name;
      btn.classList.toggle('active', selected);
      btn.setAttribute('aria-selected', String(selected));
    }
    for (const panel of document.querySelectorAll('.tab-panel')) {
      panel.hidden = panel.id !== `tab-${name}`;
    }
    if (name === 'events') loadEvents().catch(() => {});
    if (name === 'dlp') loadDlpAlerts().catch(() => {});
    if (name === 'audit') loadAudit().catch(() => {});
    if (name === 'overview') loadState().catch(() => {});
  }

  function resetFilters() {
    filterQ.value = '';
    filterChat.value = '';
    filterDirection.value = '';
    filterRisk.value = '';
    filterFlagged.checked = false;
    page = 0;
    loadEvents().catch(() => {});
  }

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const token = tokenInput.value.trim();
    if (!token) return;
    setToken(token);
    loginError.hidden = true;
    await boot();
  });

  for (const btn of document.querySelectorAll('.tab')) {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  }

  stealthToggle.addEventListener('change', async () => {
    const desired = stealthToggle.checked;
    try {
      const res = await api('/api/toggle', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ stealth: desired }),
      });
      if (!res.ok) throw new Error('toggle failed');
      const state = await res.json();
      stealthToggle.checked = Boolean(state.stealth);
      updateStealth(state.stealth);
      setStatus('Stealth modu güncellendi.');
    } catch {
      stealthToggle.checked = !desired;
      setStatus('Stealth modu güncellenemedi.');
    }
  });

  allowlist.addEventListener('change', async () => {
    const list = parseAllowlist(allowlist.value);
    try {
      const res = await api('/api/allowlist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ allowlist: list }),
      });
      if (!res.ok) throw new Error('allowlist failed');
      const state = await res.json();
      allowlist.value = Array.isArray(state.allowlist) ? state.allowlist.join(', ') : '';
      setStatus('Sunucu tarafı allowlist güncellendi.');
      await loadEvents();
    } catch {
      setStatus('Allowlist güncellenemedi.');
    }
  });

  dlpSaveBtn.addEventListener('click', async () => {
    const body = {
      enabled: dlpEnabled.checked,
      mode: dlpMode.value,
      keywords: parseAllowlist(dlpKeywords.value),
    };
    try {
      const res = await api('/api/dlp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error('dlp failed');
      setStatus('DLP ayarları kaydedildi; mevcut kayıtlar yeniden tarandı.');
      await loadState();
      await loadDlpAlerts();
    } catch {
      setStatus('DLP ayarları kaydedilemedi.');
    }
  });

  retentionSaveBtn.addEventListener('click', async () => {
    const retentionDays = Number.parseInt(retentionDaysInput.value, 10);
    const maxEvents = Number.parseInt(maxEventsInput.value, 10);
    try {
      const res = await api('/api/retention', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ retentionDays, maxEvents }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'retention failed');
      }
      const data = await res.json();
      const savedMsg = `Kaydedildi: ${data.retentionDays} gün / maks ${data.maxEvents} olay · ${data.removed} kayıt temizlendi · kalan ${data.count}`;
      setStatus('Saklama politikası güncellendi.');
      await refreshAll();
      retentionInfo.textContent = savedMsg;
    } catch (err) {
      setStatus(`Saklama politikası kaydedilemedi: ${err.message}`);
    }
  });

  clearBtn.addEventListener('click', async () => {
    if (!window.confirm('Tüm kayıtlar silinecek. Emin misiniz?')) return;
    const res = await api('/api/clear', { method: 'POST' });
    if (res.ok) {
      events = [];
      setStatus('Kayıtlar temizlendi.');
      await refreshAll();
    } else {
      setStatus('Temizleme başarısız.');
    }
  });

  applyFiltersBtn.addEventListener('click', () => { page = 0; loadEvents().catch(() => {}); });
  resetFiltersBtn.addEventListener('click', resetFilters);
  prevPageBtn.addEventListener('click', () => { if (page > 0) { page -= 1; loadEvents().catch(() => {}); } });
  nextPageBtn.addEventListener('click', () => { page += 1; loadEvents().catch(() => {}); });
  exportJsonBtn.addEventListener('click', () => download('json'));
  exportCsvBtn.addEventListener('click', () => download('csv'));
  auditRefreshBtn.addEventListener('click', () => loadAudit().catch(() => {}));

  async function boot() {
    try {
      const res = await api('/api/state');
      if (!res.ok) throw new Error('state failed');
      await loadState();
      showDashboard();
      statStream.textContent = 'bağlanıyor…';
      connectStream();
      await loadEvents();
      await loadHealth();
      if (!healthTimer) healthTimer = setInterval(() => { loadHealth().catch(() => {}); }, 15000);
    } catch {
      clearToken();
      showLogin('Panel token doğrulanamadı. Yeniden deneyin.');
    }
  }

  if (getToken()) boot();
  else showLogin();
})();
