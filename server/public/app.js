// Tuvis Lab yönetim paneli — harici bağımlılık/CDN yok, tüm istekler aynı origin.
'use strict';

(function () {
  const TOKEN_KEY = 'panelToken';
  const MAX_TEXT = 120;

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
  const statStream = $('stat-stream');
  const statLast = $('stat-last');

  let events = [];
  let stream = null;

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
  }

  function appendRow(event) {
    const tr = document.createElement('tr');
    cell(tr, 'time', event.ts || '');
    cell(tr, 'chat', event.chat || '');
    cell(tr, 'direction', event.direction || '');
    cell(tr, 'text', truncated(event.text));
    tbody.appendChild(tr);
  }

  function updateStealth(value) {
    statStealth.textContent = value ? 'AÇIK' : 'KAPALI';
    statStealth.style.color = value ? 'var(--danger)' : 'var(--ok)';
  }

  function updateCount() {
    statCount.textContent = String(events.length);
  }

  function updateLast() {
    const last = events.length ? events[events.length - 1].ts : null;
    statLast.textContent = last || '—';
  }

  function renderAll() {
    tbody.replaceChildren();
    let shown = 0;
    for (const event of events) {
      if (isAllowed(event)) {
        appendRow(event);
        shown += 1;
      }
    }
    emptyMsg.hidden = shown !== 0;
    updateCount();
    updateLast();
  }

  function connectStream() {
    if (stream) return;
    const source = new EventSource('/events');
    stream = source;
    source.onopen = () => { statStream.textContent = 'bağlı'; };
    source.onerror = () => { statStream.textContent = 'kopukt — yeniden bağlanıyor…'; };
    source.onmessage = (message) => {
      let record;
      try {
        record = JSON.parse(message.data);
      } catch {
        return;
      }
      events.push(record);
      if (isAllowed(record)) appendRow(record);
      emptyMsg.hidden = true;
      updateCount();
      updateLast();
    };
  }

  async function download(format) {
    const res = await api(`/api/export?format=${format}`);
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

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const token = tokenInput.value.trim();
    if (!token) return;
    setToken(token);
    loginError.hidden = true;
    await boot();
  });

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
      allowlist.value = Array.isArray(state.allowlist) ? state.allowlist.join(', ') : '';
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
      renderAll();
      setStatus('Sunucu tarafı allowlist güncellendi.');
    } catch {
      setStatus('Allowlist güncellenemedi.');
    }
  });

  clearBtn.addEventListener('click', async () => {
    if (!window.confirm('Tüm kayıtlar silinecek. Emin misiniz?')) return;
    const res = await api('/api/clear', { method: 'POST' });
    if (res.ok) {
      events = [];
      renderAll();
      emptyMsg.hidden = false;
      setStatus('Kayıtlar temizlendi.');
    } else {
      setStatus('Temizleme başarısız.');
    }
  });

  exportJsonBtn.addEventListener('click', () => download('json'));
  exportCsvBtn.addEventListener('click', () => download('csv'));

  async function boot() {
    try {
      const res = await api('/api/state');
      if (!res.ok) throw new Error('state failed');
      const state = await res.json();
      events = Array.isArray(state.events) ? state.events.slice() : [];
      stealthToggle.checked = Boolean(state.stealth);
      updateStealth(state.stealth);
      allowlist.value = Array.isArray(state.allowlist) ? state.allowlist.join(', ') : '';
      renderAll();
      showDashboard();
      statStream.textContent = 'bağlanıyor…';
      connectStream();
    } catch {
      clearToken();
      showLogin('Panel token doğrulanamadı. Yeniden deneyin.');
    }
  }

  if (getToken()) boot();
  else showLogin();
})();
