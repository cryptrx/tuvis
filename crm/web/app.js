// Tuvis CRM — tek sayfa uygulama (vanilla JS, daisyUI + daisyUI Charts/ApexCharts).
'use strict';

(function () {
  const TOKEN_KEY = 'crmToken';
  const THEME_KEY = 'crmTheme';
  const THEMES = ['light', 'dark', 'cupcake', 'emerald', 'corporate', 'synthwave', 'retro', 'cyberpunk', 'valentine', 'garden', 'forest', 'aqua', 'lofi', 'pastel', 'fantasy', 'wireframe', 'black', 'luxury', 'dracula', 'business', 'acid', 'lemonade', 'night', 'coffee', 'winter', 'dim', 'nord', 'sunset', 'caramellatte', 'abyss', 'silk'];

  const $ = (id) => document.getElementById(id);
  const S = { meta: null, settings: null, charts: [], route: '' };

  // ---------- DOM yardımcıları ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null) continue;
        if (k === 'class') el.className = v;
        else if (k === 'html') el.innerHTML = v; // yalnızca güvenilir sabit SVG için
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'value') el.value = v;
        else if (k === 'checked') el.checked = Boolean(v);
        else if (k === 'disabled') el.disabled = Boolean(v);
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k === 'style') el.style.cssText = v;
        else el.setAttribute(k, v);
      }
    }
    const add = (c) => {
      if (c === undefined || c === null || c === false) return;
      if (Array.isArray(c)) { c.forEach(add); return; }
      if (c instanceof Node) { el.appendChild(c); return; }
      el.appendChild(document.createTextNode(String(c)));
    };
    kids.forEach(add);
    return el;
  }

  function esc(s) { return String(s === undefined || s === null ? '' : s); }

  function toast(message, type = 'info') {
    const map = { info: 'alert-info', success: 'alert-success', error: 'alert-error', warn: 'alert-warning' };
    const el = h('div', { class: `alert ${map[type] || 'alert-info'} shadow-lg text-sm py-2 px-3` }, message);
    $('toast').appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  // ---------- Auth & API ----------
  const token = () => sessionStorage.getItem(TOKEN_KEY) || '';
  function logout(msg) {
    sessionStorage.removeItem(TOKEN_KEY);
    $('app-view').hidden = true;
    $('login-view').hidden = false;
    const err = $('login-error');
    if (msg) { err.textContent = msg; err.hidden = false; } else err.hidden = true;
  }

  async function api(path, opts = {}) {
    const headers = Object.assign({ 'X-CRM-Token': token() }, opts.headers || {});
    const options = Object.assign({}, opts, { headers });
    if (options.body && typeof options.body !== 'string') {
      headers['content-type'] = 'application/json';
      options.body = JSON.stringify(options.body);
    }
    const res = await fetch(path, options);
    if (res.status === 401) { logout(); throw new Error('unauthorized'); }
    if (res.status === 204) return null;
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const msg = data && data.error ? data.error : `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return data;
  }

  // ---------- Tema ----------
  function applyTheme(name) {
    if (!THEMES.includes(name)) name = 'dark';
    document.documentElement.setAttribute('data-theme', name);
    localStorage.setItem(THEME_KEY, name);
    // grafikleri yeni temayla yeniden çiz
    if (S.route.startsWith('/dashboard')) setTimeout(() => loadRoute(), 30);
  }
  function initThemes() {
    const menu = $('theme-menu');
    THEMES.forEach((t) => {
      menu.appendChild(h('li', null, h('button', { type: 'button', class: 'capitalize', onclick: () => applyTheme(t) },
        h('span', { class: 'badge badge-xs' }, ''), t)));
    });
    const saved = localStorage.getItem(THEME_KEY) || 'dark';
    document.documentElement.setAttribute('data-theme', THEMES.includes(saved) ? saved : 'dark');
  }

  // ---------- Modal ----------
  function openModal(title, bodyEl, actions) {
    const dlg = $('modal');
    $('modal-title').textContent = title;
    const body = $('modal-body');
    body.replaceChildren();
    if (bodyEl) body.appendChild(bodyEl);
    const act = $('modal-actions');
    act.replaceChildren();
    (actions || []).forEach((a) => {
      act.appendChild(h('button', {
        type: 'button', class: 'btn ' + (a.class || ''),
        onclick: async () => {
          const ok = a.onClick ? await a.onClick() : true;
          if (ok !== false) dlg.close();
        },
      }, a.label));
    });
    act.appendChild(h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => dlg.close() }, 'Vazgeç'));
    if (!dlg.open) dlg.showModal();
  }

  function field(label, input, opts = {}) {
    return h('label', { class: 'floating-label' + (opts.span ? ' span-2' : '') },
      h('span', null, label), input);
  }
  function textInput(name, value, placeholder, type) {
    return h('input', { type: type || 'text', name, class: 'input input-bordered w-full', value: value === undefined || value === null ? '' : String(value), placeholder: placeholder || '' });
  }
  function textArea(name, value, rows = 3, placeholder) {
    return h('textarea', { name, class: 'textarea textarea-bordered w-full', rows: String(rows || 3), placeholder: placeholder || '' }, value || '');
  }
  function selectInput(name, value, options) {
    const sel = h('select', { name, class: 'select select-bordered w-full' });
    options.forEach((o) => {
      const val = typeof o === 'string' ? o : o.value;
      const lbl = typeof o === 'string' ? o : o.label;
      const opt = h('option', { value: val }, lbl);
      if (String(val) === String(value === undefined || value === null ? '' : value)) opt.selected = true;
      sel.appendChild(opt);
    });
    return sel;
  }
  function formData(form) {
    const out = {};
    new FormData(form).forEach((v, k) => { out[k] = v; });
    return out;
  }

  // ---------- Biçimlendirme ----------
  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  function fmtDay(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short' });
  }
  function fmtMoney(v, cur) {
    const n = Number(v || 0);
    try { return new Intl.NumberFormat('tr-TR', { style: 'currency', currency: cur || 'TRY', maximumFractionDigits: 0 }).format(n); }
    catch { return n.toLocaleString('tr-TR'); }
  }
  function stageLabel(id) {
    const st = (S.meta && S.meta.stages || []).find((x) => x.id === id);
    return st ? st.label : id;
  }
  function stageBadge(id) {
    const map = { new: 'badge-info', contacted: 'badge-primary', qualified: 'badge-secondary', proposal: 'badge-accent', negotiation: 'badge-warning', won: 'badge-success', lost: 'badge-error' };
    return h('span', { class: `badge ${map[id] || 'badge-ghost'} badge-sm` }, stageLabel(id));
  }
  function riskBadge(level) {
    const map = { high: 'badge-error', medium: 'badge-warning', low: 'badge-info', none: 'badge-ghost' };
    const lvl = level || 'none';
    const el = h('span', { class: `badge ${map[lvl] || 'badge-ghost'} badge-xs` }, lvl);
    return el;
  }
  function riskFindings(risk) {
    if (!risk || !risk.findings || !risk.findings.length) return '';
    return risk.findings.map((f) => `${f.type}×${f.count}`).join(', ');
  }
  function priorityBadge(p) {
    const map = { low: 'badge-ghost', medium: 'badge-info', high: 'badge-warning', urgent: 'badge-error' };
    return h('span', { class: `badge ${map[p] || 'badge-ghost'} badge-xs` }, p || 'medium');
  }
  function statusBadge(s) {
    const map = { open: 'badge-warning', pending: 'badge-info', closed: 'badge-success', done: 'badge-success', cancelled: 'badge-ghost' };
    return h('span', { class: `badge ${map[s] || 'badge-ghost'} badge-xs` }, s || '');
  }

  function destroyCharts() {
    S.charts.forEach((c) => { try { c.destroy(); } catch { /* yoksay */ } });
    S.charts = [];
  }
  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#6366f1';
  }
  function makeChart(el, options) {
    if (!el || typeof ApexCharts === 'undefined') return null;
    const chart = new ApexCharts(el, options);
    chart.render();
    S.charts.push(chart);
    return chart;
  }
  const palette = () => [cssVar('--color-primary'), cssVar('--color-secondary'), cssVar('--color-accent'), cssVar('--color-info'), cssVar('--color-warning'), cssVar('--color-error')];

  // ---------- Hızlı aksiyonlar (Tuvis özellikleri) ----------
  function quickActions(contact) {
    if (!contact) return null;
    const phoneDigits = String(contact.phone || '').replace(/[^\d]/g, '');
    const wa = phoneDigits ? `https://wa.me/${phoneDigits}` : null;
    const row = h('div', { class: 'quick-actions' });
    if (wa) row.appendChild(h('a', { class: 'btn btn-success btn-xs', href: wa, target: '_blank', rel: 'noopener noreferrer' }, '💬 WhatsApp’ta aç'));
    if (contact.email) row.appendChild(h('a', { class: 'btn btn-xs', href: `mailto:${contact.email}` }, '✉️ E-posta'));
    const q = encodeURIComponent(contact.name || '');
    row.appendChild(h('a', { class: 'btn btn-xs', href: `https://www.google.com/search?q=${q}`, target: '_blank', rel: 'noopener noreferrer' }, '🔍 Google'));
    row.appendChild(h('a', { class: 'btn btn-xs', href: `https://www.linkedin.com/search/results/all/?keywords=${q}`, target: '_blank', rel: 'noopener noreferrer' }, 'in LinkedIn'));
    row.appendChild(h('a', { class: 'btn btn-xs', href: `https://www.facebook.com/search/top/?q=${q}`, target: '_blank', rel: 'noopener noreferrer' }, 'f Facebook'));
    if (contact.companyName) row.appendChild(h('a', { class: 'btn btn-xs', href: `https://maps.google.com/?q=${encodeURIComponent(contact.companyName)}`, target: '_blank', rel: 'noopener noreferrer' }, '📍 Harita'));
    row.appendChild(h('a', { class: 'btn btn-xs', href: 'https://meet.google.com/new', target: '_blank', rel: 'noopener noreferrer' }, '📹 Meet'));
    return row;
  }

  // ================= VIEW: Dashboard =================
  async function viewDashboard(root) {
    const days = Number(localStorage.getItem('crmDays') || '14');
    const d = await api(`/api/dashboard?days=${days}`);
    const k = d.kpi;
    const top = h('div', { class: 'flex items-center justify-between mb-4 flex-wrap gap-2' },
      h('div', null, h('h2', { class: 'text-2xl font-bold' }, 'Genel Bakış'), h('p', { class: 'text-sm text-base-content/60' }, 'WhatsApp görüşmeleri, satış hattı ve otomasyon özeti')),
      h('div', { class: 'join' },
        ...[7, 14, 30].map((n) => h('button', { class: `btn btn-sm join-item ${n === days ? 'btn-primary' : ''}`, onclick: () => { localStorage.setItem('crmDays', String(n)); loadRoute(); } }, `${n} gün`))));
    root.appendChild(top);

    // KPI kartları
    const kpis = [
      { label: 'Kişi', value: k.contacts, icon: '👤', sub: `${k.companies} şirket` },
      { label: 'Görüşme', value: k.conversations, icon: '💬', sub: `${k.messages} mesaj` },
      { label: 'Açık fırsat', value: k.openDeals, icon: '💰', sub: fmtMoney(k.openDealsValue) },
      { label: 'Kazanılan', value: k.wonDeals, icon: '🏆', sub: fmtMoney(k.wonValue) },
      { label: 'Açık görev', value: k.openTasks, icon: '✅', sub: k.overdueTasks ? `${k.overdueTasks} gecikmiş` : 'gecikme yok' },
      { label: 'Açık vaka', value: k.openCases, icon: '🎫', sub: 'destek' },
      { label: 'DLP uyarısı', value: k.flaggedTotal, icon: '🛡️', sub: `son 7 gün: ${k.flagged7d}` },
      { label: 'Açık olay', value: k.openIncidents || 0, icon: '🚨', sub: `MTTR: ${k.mttrHours || 0} sa` },
      { label: 'Otomasyon', value: k.automationRuns, icon: '⚡', sub: `${k.automationRules} aktif kural` },
    ];
    const cards = h('div', { class: 'grid grid-cols-2 md:grid-cols-5 gap-3 mb-4' });
    kpis.forEach((x) => {
      cards.appendChild(h('div', { class: 'card bg-base-100 shadow-sm' },
        h('div', { class: 'card-body p-4 flex-row items-center gap-3' },
          h('div', { class: 'kpi-icon' }, x.icon),
          h('div', null,
            h('div', { class: 'text-xs text-base-content/60' }, x.label),
            h('div', { class: 'text-2xl font-bold leading-tight' }, String(x.value)),
            h('div', { class: 'text-xs text-base-content/50' }, x.sub)))));
    });
    root.appendChild(cards);

    // Grafikler
    const grid = h('div', { class: 'grid grid-cols-1 xl:grid-cols-2 gap-4' });
    const c1 = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-4' }, h('h3', { class: 'card-title text-base' }, 'Günlük mesaj hacmi'), h('div', { id: 'chart-messages' })));
    const c2 = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-4' }, h('h3', { class: 'card-title text-base' }, 'DLP risk tespiti'), h('div', { id: 'chart-risk' })));
    grid.appendChild(c1); grid.appendChild(c2);
    const c3 = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-4' }, h('h3', { class: 'card-title text-base' }, 'Saatlik mesaj dağılımı'), h('div', { id: 'chart-hourly' })));
    const c4 = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-4' }, h('h3', { class: 'card-title text-base' }, 'Satış hattı (fırsat sayısı)'), h('div', { id: 'chart-pipeline' })));
    grid.appendChild(c3); grid.appendChild(c4);
    const c5 = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-4' }, h('h3', { class: 'card-title text-base' }, 'En aktif sohbetler'), h('div', { id: 'chart-chats' })));
    const c6 = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-4' }, h('h3', { class: 'card-title text-base' }, 'Risk dağılımı'), h('div', { id: 'chart-riskpie' })));
    grid.appendChild(c5); grid.appendChild(c6);
    const c7 = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-4' }, h('h3', { class: 'card-title text-base' }, 'Kanal dağılımı'), h('div', { id: 'chart-channels' })));
    const c8 = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-4' }, h('h3', { class: 'card-title text-base' }, 'Güvenlik olayları (günlük)'), h('div', { id: 'chart-incidents' })));
    grid.appendChild(c7); grid.appendChild(c8);
    root.appendChild(grid);

    const cols = palette();
    const labels = d.daily.map((p) => fmtDay(p.day));
    const baseChart = (type, extra) => Object.assign({
      chart: { type, height: 290, toolbar: { show: false }, fontFamily: 'inherit', background: 'transparent', animations: { speed: 350 } },
      theme: { mode: 'dark' },
      dataLabels: { enabled: false },
      grid: { borderColor: 'rgba(128,128,128,.18)' },
      tooltip: { theme: 'dark' },
      legend: { labels: { colors: cssVar('--color-base-content') } },
    }, extra);

    makeChart($('chart-messages'), baseChart('line', {
      series: [
        { name: 'Gelen', data: d.daily.map((p) => p.in) },
        { name: 'Giden', data: d.daily.map((p) => p.out) },
      ],
      colors: [cols[0], cols[1]],
      stroke: { curve: 'smooth', width: 3 },
      xaxis: { categories: labels, labels: { style: { colors: cssVar('--color-base-content') } } },
      yaxis: { labels: { style: { colors: cssVar('--color-base-content') } } },
    }));

    makeChart($('chart-risk'), baseChart('area', {
      series: [{ name: 'Riskli mesaj', data: d.daily.map((p) => p.flagged) }],
      colors: [cols[5]],
      stroke: { curve: 'smooth', width: 2 },
      fill: { type: 'gradient', gradient: { opacityFrom: 0.45, opacityTo: 0.05 } },
      xaxis: { categories: labels, labels: { style: { colors: cssVar('--color-base-content') } } },
      yaxis: { labels: { style: { colors: cssVar('--color-base-content') } } },
    }));

    makeChart($('chart-hourly'), baseChart('bar', {
      series: [{ name: 'Mesaj', data: d.hourly }],
      colors: [cols[2]],
      plotOptions: { bar: { borderRadius: 4, columnWidth: '60%' } },
      xaxis: { categories: Array.from({ length: 24 }, (_, i) => `${i}:00`), labels: { rotate: -45, style: { colors: cssVar('--color-base-content') } } },
      yaxis: { labels: { style: { colors: cssVar('--color-base-content') } } },
    }));

    const pipe = d.pipeline.filter((p) => p.count > 0 || !['lost'].includes(p.stage));
    makeChart($('chart-pipeline'), baseChart('donut', {
      series: pipe.map((p) => p.count),
      labels: pipe.map((p) => stageLabel(p.stage)),
      colors: [cols[3], cols[0], cols[1], cols[2], cols[4], cssVar('--color-success'), cols[5]],
      legend: { position: 'bottom', labels: { colors: cssVar('--color-base-content') } },
      stroke: { width: 0 },
    }));

    makeChart($('chart-chats'), baseChart('bar', {
      series: [{ name: 'Mesaj', data: d.topChats.map((c) => c.count) }],
      colors: [cols[0]],
      plotOptions: { bar: { horizontal: true, borderRadius: 4, barHeight: '55%' } },
      xaxis: { categories: d.topChats.map((c) => c.chat), labels: { style: { colors: cssVar('--color-base-content') } } },
      yaxis: { labels: { style: { colors: cssVar('--color-base-content') } } },
    }));

    const rb = d.riskBreakdown || {};
    makeChart($('chart-riskpie'), baseChart('pie', {
      series: [rb.high || 0, rb.medium || 0, rb.low || 0, rb.none || 0],
      labels: ['high', 'medium', 'low', 'none'],
      colors: [cssVar('--color-error'), cssVar('--color-warning'), cssVar('--color-info'), cssVar('--color-success')],
      legend: { position: 'bottom', labels: { colors: cssVar('--color-base-content') } },
      stroke: { width: 0 },
    }));

    const chs = d.channels || [];
    makeChart($('chart-channels'), baseChart('donut', {
      series: chs.length ? chs.map((c) => c.count) : [1],
      labels: chs.length ? chs.map((c) => c.label || c.channel) : ['veri yok'],
      colors: [...cols, cssVar('--color-success')],
      legend: { position: 'bottom', labels: { colors: cssVar('--color-base-content') } },
      stroke: { width: 0 },
    }));

    makeChart($('chart-incidents'), baseChart('area', {
      series: [{ name: 'Olay', data: d.incidentTrend || [] }],
      colors: [cols[5]],
      stroke: { curve: 'smooth', width: 2 },
      fill: { type: 'gradient', gradient: { opacityFrom: 0.45, opacityTo: 0.05 } },
      xaxis: { categories: labels, labels: { style: { colors: cssVar('--color-base-content') } } },
      yaxis: { labels: { style: { colors: cssVar('--color-base-content') } } },
    }));
  }

  // ================= VIEW: Inbox =================
  async function viewInbox(root, id) {
    const data = await api('/api/conversations');
    const convs = data.items || [];
    const wrap = h('div', { class: 'inbox-grid' });
    const listCard = h('div', { class: 'card bg-base-100 shadow-sm h-fit' },
      h('div', { class: 'card-body p-3' },
        h('h3', { class: 'font-semibold mb-2' }, `Görüşmeler (${convs.length})`),
        h('select', { id: 'conv-channel', class: 'select select-sm select-bordered w-full mb-2', onchange: () => renderList($('conv-search').value) },
          h('option', { value: '' }, 'tüm kanallar'),
          ...Array.from(new Set(convs.map((c) => c.channel || 'whatsapp'))).map((ch) => h('option', { value: ch }, ch))),
        h('input', { id: 'conv-search', class: 'input input-sm input-bordered w-full mb-2', placeholder: 'Sohbet ara…', value: localStorage.getItem('crmConvSearch') || '' }),
        h('div', { id: 'conv-list', class: 'flex flex-col gap-1 max-h-[62vh] overflow-y-auto' })));
    const thread = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-4', id: 'thread-body' }, h('p', { class: 'text-base-content/50 text-sm' }, 'Bir sohbet seçin.')));
    wrap.appendChild(listCard); wrap.appendChild(thread);
    root.appendChild(wrap);

    const listEl = $('conv-list');
    function renderList(filter) {
      listEl.replaceChildren();
      const q = (filter || '').toLowerCase();
      const chSel = $('conv-channel');
      const ch = chSel ? chSel.value : '';
      convs.filter((c) => (!ch || (c.channel || 'whatsapp') === ch) && (!q || (c.chat + ' ' + (c.contactName || '') + ' ' + (c.lastText || '')).toLowerCase().includes(q))).forEach((c) => {
        const item = h('button', {
          class: `conv-item text-left p-2 rounded-box hover:bg-base-200 w-full ${String(c.id) === String(id) ? 'active' : ''}`,
          type: 'button', onclick: () => { location.hash = `#/inbox/${c.id}`; },
        },
          h('div', { class: 'flex items-center justify-between gap-2' },
            h('strong', { class: 'text-sm truncate' }, c.contactName || c.chat),
            h('span', { class: 'text-tiny text-base-content/50 whitespace-nowrap' }, fmtDay(c.lastMessageAt))),
          h('div', { class: 'text-xs text-base-content/60 truncate' }, c.lastText || '—'),
          h('div', { class: 'flex gap-1 mt-1 items-center' },
            h('span', { class: 'badge badge-outline badge-xs' }, c.channel || 'whatsapp'),
            h('span', { class: 'badge badge-ghost badge-xs' }, `${c.messageCount} mesaj`),
            c.flaggedCount ? h('span', { class: 'badge badge-error badge-xs' }, `${c.flaggedCount} riskli`) : null,
            c.unread ? h('span', { class: 'badge badge-primary badge-xs' }, `${c.unread} yeni`) : null));
        listEl.appendChild(item);
      });
    }
    renderList($('conv-search').value);
    $('conv-search').addEventListener('input', (e) => { localStorage.setItem('crmConvSearch', e.target.value); renderList(e.target.value); });

    if (!id) {
      if (convs.length) { location.hash = `#/inbox/${convs[0].id}`; return; }
      return;
    }
    const body = $('thread-body');
    body.replaceChildren(h('p', { class: 'text-base-content/50' }, 'Yükleniyor…'));
    try {
      const det = await api(`/api/conversations/${id}`);
      const conv = det.conversation, msgs = det.messages || [], contact = det.contact;
      body.replaceChildren();
      const head = h('div', { class: 'flex flex-wrap items-center justify-between gap-2 border-b border-base-content/10 pb-3 mb-2' },
        h('div', null,
          h('div', { class: 'flex items-center gap-2' },
            h('h3', { class: 'font-bold text-lg' }, contact ? contact.name : conv.chat),
            h('span', { class: 'badge badge-outline badge-xs' }, conv.channel || 'whatsapp')),
          h('div', { class: 'text-xs text-base-content/60' }, contact ? `${contact.phone || ''} · ${contact.email || ''}` : 'Kişi eşleşmedi')),
        h('div', { class: 'flex gap-1 flex-wrap' },
          contact ? h('button', { class: 'btn btn-xs btn-primary', onclick: () => { location.hash = `#/contacts/${contact.id}`; } }, 'Kişi kartı') : null,
          h('button', { class: 'btn btn-xs', onclick: () => assignContact(conv, convs) }, 'Kişiye bağla'),
          h('button', { class: 'btn btn-xs btn-ghost', onclick: async () => { await api(`/api/conversations/${id}/read`, { method: 'POST' }); toast('Okundu işaretlendi', 'success'); loadRoute(); } }, 'Okundu')));
      body.appendChild(head);
      if (contact) body.appendChild(quickActions(contact));
      body.appendChild(h('div', { class: 'chat-area', id: 'chat-area' }));
      const area = $('chat-area');
      msgs.forEach((m) => {
        const flagged = m.risk && m.risk.level && m.risk.level !== 'none';
        area.appendChild(h('div', { class: `bubble ${m.direction === 'out' ? 'out' : 'in'} ${flagged ? 'flagged' : ''}` },
          m.text,
          h('span', { class: 'meta' }, `${String(m.from || '').slice(0, 30)} · ${fmtDate(m.ts)}${flagged ? ' · ' + m.risk.level + ' (' + riskFindings(m.risk) + ')' : ''}`)));
      });
      area.scrollTop = area.scrollHeight;
    } catch (e) {
      body.replaceChildren(h('p', { class: 'text-error' }, 'Sohbet yüklenemedi: ' + e.message));
    }
  }

  async function assignContact(conv) {
    const contacts = (await api('/api/contacts')).items || [];
    const sel = selectInput('contactId', conv.contactId || '', [{ value: '', label: '— kişi yok —' }].concat(contacts.map((c) => ({ value: c.id, label: `${c.name} (${c.phone || 'telefon yok'})` }))));
    const form = h('form', { class: 'flex flex-col gap-3' }, field('Kişi', sel));
    openModal('Sohbeti kişiye bağla', form, [{
      label: 'Kaydet', class: 'btn-primary', onClick: async () => {
        try {
          await api(`/api/conversations/${conv.id}`, { method: 'PUT', body: { contactId: Number(form.querySelector('[name=contactId]').value) || 0 } });
          toast('Sohbet kişiye bağlandı', 'success');
          loadRoute();
        } catch (e) { toast(e.message, 'error'); return false; }
      },
    }]);
  }

  // ================= VIEW: Contacts =================
  async function viewContacts(root) {
    const q = localStorage.getItem('crmContactQ') || '';
    const data = await api(`/api/contacts?q=${encodeURIComponent(q)}`);
    const items = data.items || [];
    root.appendChild(h('div', { class: 'flex flex-wrap items-center justify-between gap-2 mb-4' },
      h('div', null, h('h2', { class: 'text-2xl font-bold' }, 'Kişiler'), h('p', { class: 'text-sm text-base-content/60' }, `${items.length} kayıt`)),
      h('div', { class: 'flex gap-2' },
        h('input', { class: 'input input-sm input-bordered', placeholder: 'Ara…', value: q, oninput: (e) => { localStorage.setItem('crmContactQ', e.target.value); clearTimeout(viewContacts._t); viewContacts._t = setTimeout(loadRoute, 350); } }),
        h('button', { class: 'btn btn-primary btn-sm', onclick: () => contactForm(null) }, '+ Yeni kişi'))));

    const card = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-0' }));
    const table = h('table', { class: 'table table-sm table-zebra' },
      h('thead', null, h('tr', null, ['Ad', 'Telefon', 'Şirket', 'Etiketler', 'Sahip', 'Kaynak', 'Güncelleme', ''].map((x) => h('th', null, x)))),
      h('tbody'));
    const tb = table.querySelector('tbody');
    items.forEach((c) => {
      tb.appendChild(h('tr', { class: 'clickable', onclick: () => { location.hash = `#/contacts/${c.id}`; } },
        h('td', { class: 'font-medium' }, c.name),
        h('td', { class: 'mono' }, c.phone || '—'),
        h('td', null, c.companyName || '—'),
        h('td', null, (c.tags || []).map((t) => h('span', { class: 'badge badge-outline badge-xs mr-1' }, t))),
        h('td', null, c.owner || '—'),
        h('td', null, h('span', { class: 'badge badge-ghost badge-xs' }, c.source || 'manual')),
        h('td', { class: 'text-xs text-base-content/60' }, fmtDate(c.updatedAt)),
        h('td', null, h('button', { class: 'btn btn-ghost btn-xs text-error', onclick: (ev) => { ev.stopPropagation(); deleteContact(c); } }, 'Sil'))));
    });
    if (!items.length) { card.querySelector('.card-body').appendChild(h('p', { class: 'p-6 text-center text-base-content/50' }, 'Kişi bulunamadı.')); }
    card.querySelector('.card-body').appendChild(h('div', { class: 'table-wrap' }, table));
    root.appendChild(card);
  }

  async function contactForm(contact) {
    const companies = (await api('/api/companies')).items || [];
    const c = contact || {};
    const f = h('form', { class: 'form-grid' },
      field('Ad Soyad *', textInput('name', c.name, 'Ad Soyad'), {}),
      field('Telefon', textInput('phone', c.phone, '+90 5xx xxx xx xx'), {}),
      field('E-posta', textInput('email', c.email, 'ornek@firma.com', 'email'), {}),
      field('Ünvan', textInput('title', c.title, 'Satın Alma Müdürü'), {}),
      field('Şirket', selectInput('companyId', c.companyId || '', [{ value: '', label: '— şirket yok —' }].concat(companies.map((x) => ({ value: x.id, label: x.name })))), {}),
      field('Sahip', textInput('owner', c.owner, 'Selin'), {}),
      field('Etiketler (virgülle)', textInput('tags', (c.tags || []).join(', '), 'sıcak, vip'), { span: true }),
      field('Notlar', textArea('notes', c.notes, 3), { span: true }),
      field('Kaynak', selectInput('source', c.source || 'manual', ['manual', 'whatsapp', 'web', 'referral', 'email']), {}),
      field('Puan (0-100)', textInput('score', c.score || 0, '0', 'number'), {}));
    openModal(contact ? 'Kişiyi düzenle' : 'Yeni kişi', f, [{
      label: 'Kaydet', class: 'btn-primary', onClick: async () => {
        const d = formData(f);
        const body = {
          name: d.name, phone: d.phone, email: d.email, title: d.title, owner: d.owner,
          companyId: d.companyId ? Number(d.companyId) : null,
          tags: String(d.tags || '').split(',').map((s) => s.trim()).filter(Boolean),
          notes: d.notes, source: d.source, score: Number(d.score) || 0,
        };
        try {
          if (contact) await api(`/api/contacts/${contact.id}`, { method: 'PUT', body });
          else await api('/api/contacts', { method: 'POST', body });
          toast('Kişi kaydedildi', 'success');
          loadRoute();
        } catch (e) { toast(e.message, 'error'); return false; }
      },
    }]);
  }

  async function deleteContact(c) {
    if (!confirm(`"${c.name}" silinsin mi?`)) return;
    try { await api(`/api/contacts/${c.id}`, { method: 'DELETE' }); toast('Kişi silindi', 'success'); loadRoute(); }
    catch (e) { toast(e.message, 'error'); }
  }

  async function viewContactDetail(root, id) {
    const det = await api(`/api/contacts/${id}`);
    const c = det.contact;
    const tl = await api(`/api/contacts/${id}/timeline`);
    const headCard = h('div', { class: 'card bg-base-100 shadow-sm mb-4' }, h('div', { class: 'card-body' },
      h('div', { class: 'flex flex-wrap items-start justify-between gap-3' },
        h('div', null,
          h('div', { class: 'flex items-center gap-2 flex-wrap' },
            h('h2', { class: 'text-2xl font-bold' }, c.name),
            (c.tags || []).map((t) => h('span', { class: 'badge badge-primary badge-sm' }, t)),
            h('span', { class: 'badge badge-ghost badge-sm' }, c.source || 'manual')),
          h('div', { class: 'text-sm text-base-content/70 mt-1' },
            [c.title, c.companyName, c.owner ? 'Sahip: ' + c.owner : ''].filter(Boolean).join(' · ')),
          h('div', { class: 'text-sm mt-1 flex flex-wrap gap-3' },
            c.phone ? h('span', { class: 'mono' }, '📞 ' + c.phone) : null,
            c.email ? h('span', null, '✉️ ' + c.email) : null)),
        h('div', { class: 'flex gap-2' },
          h('button', { class: 'btn btn-sm btn-primary', onclick: () => contactForm(c) }, 'Düzenle'),
          h('button', { class: 'btn btn-sm', onclick: () => activityForm({ contactId: c.id, contactName: c.name }) }, '+ Görev'),
          h('button', { class: 'btn btn-sm btn-error btn-outline', onclick: () => deleteContact(c) }, 'Sil'))),
      quickActions(c),
      c.notes ? h('p', { class: 'text-sm mt-3 bg-base-200 rounded-box p-3' }, c.notes) : null));

    root.appendChild(headCard);
    const grid = h('div', { class: 'grid grid-cols-1 lg:grid-cols-3 gap-4' }, h('div', { class: 'lg:col-span-2 space-y-4' }), h('div', { class: 'space-y-4' }));
    const left = grid.children[0], right = grid.children[1];
    root.appendChild(grid);

    // Zaman çizelgesi
    const tlCard = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body' },
      h('h3', { class: 'font-semibold mb-2' }, `Zaman çizelgesi (${(tl.items || []).length})`)));
    const tlBody = h('div', { class: 'max-h-[70vh] overflow-y-auto' });
    (tl.items || []).forEach((it) => {
      tlBody.appendChild(h('div', { class: 'timeline-item' },
        h('div', { class: 'flex items-center gap-2 flex-wrap' },
          h('span', { class: 'badge badge-xs badge-outline' }, it.kind),
          h('strong', { class: 'text-sm' }, it.title),
          it.risk && it.risk !== 'none' ? riskBadge(it.risk) : null,
          h('span', { class: 'text-tiny text-base-content/50 ml-auto' }, fmtDate(it.ts))),
        h('div', { class: 'text-sm text-base-content/70 mt-1' }, it.detail || ''),
        it.badge ? h('span', { class: 'text-tiny text-base-content/50' }, it.badge) : null));
    });
    if (!(tl.items || []).length) tlBody.appendChild(h('p', { class: 'text-base-content/50 text-sm' }, 'Henüz geçmiş yok.'));
    tlCard.querySelector('.card-body').appendChild(tlBody);
    left.appendChild(tlCard);

    // Fırsatlar
    const dealsCard = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body' },
      h('h3', { class: 'font-semibold mb-2' }, `Fırsatlar (${(det.deals || []).length})`)));
    (det.deals || []).forEach((d) => {
      dealsCard.querySelector('.card-body').appendChild(h('div', { class: 'flex items-center justify-between p-2 rounded-box bg-base-200 mb-1 clickable', onclick: () => { location.hash = '#/deals'; } },
        h('div', null, h('div', { class: 'font-medium text-sm' }, d.title), h('div', { class: 'text-xs text-base-content/60' }, fmtMoney(d.amount, d.currency))),
        stageBadge(d.stage)));
    });
    left.appendChild(dealsCard);

    // Hızlı yeni fırsat
    right.appendChild(h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body' },
      h('h3', { class: 'font-semibold' }, 'Hızlı işlem'),
      h('button', { class: 'btn btn-sm btn-outline w-full mt-2', onclick: () => dealForm({ contactId: c.id, contactName: c.name }) }, '+ Yeni fırsat'),
      h('button', { class: 'btn btn-sm btn-outline w-full mt-2', onclick: () => caseForm({ contactId: c.id, contactName: c.name }) }, '+ Yeni vaka'),
      h('button', { class: 'btn btn-sm btn-outline w-full mt-2', onclick: () => addTagPrompt(c) }, '+ Etiket ekle'),
      h('button', { class: 'btn btn-sm btn-outline w-full mt-2', onclick: () => { location.hash = '#/inbox'; } }, '💬 Görüşmelere git'))));
  }

  async function addTagPrompt(c) {
    const inp = textInput('tag', '', 'etiket adı');
    const f = h('form', null, field('Etiket', inp));
    openModal('Etiket ekle', f, [{
      label: 'Ekle', class: 'btn-primary', onClick: async () => {
        try { await api(`/api/contacts/${c.id}/tags`, { method: 'POST', body: { tag: inp.value.trim() } }); toast('Etiket eklendi', 'success'); loadRoute(); }
        catch (e) { toast(e.message, 'error'); return false; }
      },
    }]);
  }

  // ================= VIEW: Companies =================
  async function viewCompanies(root) {
    const data = await api('/api/companies');
    const items = data.items || [];
    root.appendChild(h('div', { class: 'flex items-center justify-between mb-4 flex-wrap gap-2' },
      h('div', null, h('h2', { class: 'text-2xl font-bold' }, 'Şirketler'), h('p', { class: 'text-sm text-base-content/60' }, `${items.length} kayıt`)),
      h('button', { class: 'btn btn-primary btn-sm', onclick: () => companyForm(null) }, '+ Yeni şirket')));
    const table = h('table', { class: 'table table-sm table-zebra' },
      h('thead', null, h('tr', null, ['Şirket', 'Sektör', 'Domain', 'Kişi', 'Açık fırsat', ''].map((x) => h('th', null, x)))),
      h('tbody'));
    const tb = table.querySelector('tbody');
    items.forEach((c) => {
      tb.appendChild(h('tr', null,
        h('td', { class: 'font-medium' }, c.name),
        h('td', null, c.industry || '—'),
        h('td', { class: 'mono' }, c.domain || '—'),
        h('td', null, String(c.contacts || 0)),
        h('td', null, fmtMoney(c.openDealsValue)),
        h('td', null,
          h('button', { class: 'btn btn-ghost btn-xs', onclick: () => companyForm(c) }, 'Düzenle'), ' ',
          h('button', { class: 'btn btn-ghost btn-xs text-error', onclick: async () => { if (!confirm(`"${c.name}" silinsin mi?`)) return; try { await api(`/api/companies/${c.id}`, { method: 'DELETE' }); toast('Silindi', 'success'); loadRoute(); } catch (e) { toast(e.message, 'error'); } } }, 'Sil'))));
    });
    const card = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-0' }, h('div', { class: 'table-wrap' }, table)));
    root.appendChild(card);
  }

  function companyForm(c) {
    const x = c || {};
    const f = h('form', { class: 'form-grid' },
      field('Şirket adı *', textInput('name', x.name, 'Acme A.Ş.'), {}),
      field('Sektör', textInput('industry', x.industry, 'Teknoloji'), {}),
      field('Domain', textInput('domain', x.domain, 'acme.com'), {}),
      field('Telefon', textInput('phone', x.phone, ''), {}),
      field('Web sitesi', textInput('website', x.website, 'https://'), { span: true }),
      field('Notlar', textArea('notes', x.notes, 3), { span: true }));
    openModal(c ? 'Şirketi düzenle' : 'Yeni şirket', f, [{
      label: 'Kaydet', class: 'btn-primary', onClick: async () => {
        const body = formData(f);
        try {
          if (c) await api(`/api/companies/${c.id}`, { method: 'PUT', body });
          else await api('/api/companies', { method: 'POST', body });
          toast('Şirket kaydedildi', 'success'); loadRoute();
        } catch (e) { toast(e.message, 'error'); return false; }
      },
    }]);
  }
  // ================= VIEW: Deals (Kanban) =================
  async function viewDeals(root) {
    const data = await api('/api/deals');
    const items = data.items || [];
    const stages = S.meta.stages || [];
    const totalOpen = items.filter((d) => !['won', 'lost'].includes(d.stage)).reduce((s, d) => s + Number(d.amount || 0), 0);
    root.appendChild(h('div', { class: 'flex items-center justify-between mb-4 flex-wrap gap-2' },
      h('div', null, h('h2', { class: 'text-2xl font-bold' }, 'Fırsatlar'), h('p', { class: 'text-sm text-base-content/60' }, `${items.length} fırsat · açık toplam ${fmtMoney(totalOpen)}`)),
      h('button', { class: 'btn btn-primary btn-sm', onclick: () => dealForm(null) }, '+ Yeni fırsat')));
    const board = h('div', { class: 'kanban' });
    stages.forEach((st) => {
      const col = h('div', { class: 'kanban-col' },
        h('div', { class: 'flex items-center justify-between px-1' },
          h('strong', { class: 'text-sm' }, st.label),
          h('span', { class: 'badge badge-ghost badge-xs' }, String(items.filter((d) => d.stage === st.id).length))));
      items.filter((d) => d.stage === st.id).forEach((d) => {
        const sel = h('select', { class: 'select select-xs select-bordered w-full mt-2', onclick: (e) => e.stopPropagation(), onchange: async (e) => { try { await api(`/api/deals/${d.id}/stage`, { method: 'POST', body: { stage: e.target.value } }); toast('Aşama güncellendi', 'success'); loadRoute(); } catch (err) { toast(err.message, 'error'); } } });
        stages.forEach((s2) => { const o = h('option', { value: s2.id }, s2.label); if (s2.id === d.stage) o.selected = true; sel.appendChild(o); });
        col.appendChild(h('div', { class: 'kanban-card', onclick: () => dealForm(d) },
          h('div', { class: 'font-medium text-sm' }, d.title),
          h('div', { class: 'text-xs text-base-content/60' }, d.contactName || d.companyName || '—'),
          h('div', { class: 'flex items-center justify-between mt-1' },
            h('span', { class: 'text-sm font-semibold' }, fmtMoney(d.amount, d.currency)),
            h('span', { class: 'text-tiny text-base-content/50' }, `%${d.probability || 0}`)),
          sel));
      });
      board.appendChild(col);
    });
    root.appendChild(board);
  }

  async function dealForm(deal) {
    const contacts = (await api('/api/contacts')).items || [];
    const companies = (await api('/api/companies')).items || [];
    const d = deal || {};
    const f = h('form', { class: 'form-grid' },
      field('Başlık *', textInput('title', d.title, 'Yıllık lisans'), { span: true }),
      field('Kişi', selectInput('contactId', (deal && deal.contactId) || d.contactId || '', [{ value: '', label: '— kişi yok —' }].concat(contacts.map((c) => ({ value: c.id, label: c.name })))), {}),
      field('Şirket', selectInput('companyId', d.companyId || '', [{ value: '', label: '— şirket yok —' }].concat(companies.map((c) => ({ value: c.id, label: c.name })))), {}),
      field('Aşama', selectInput('stage', d.stage || 'new', (S.meta.stages || []).map((s) => ({ value: s.id, label: s.label }))), {}),
      field('Tutar', textInput('amount', d.amount || 0, '0', 'number'), {}),
      field('Para birimi', selectInput('currency', d.currency || 'TRY', ['TRY', 'USD', 'EUR']), {}),
      field('Olasılık (%)', textInput('probability', d.probability || 20, '20', 'number'), {}),
      field('Kapanış tarihi', textInput('closeDate', d.closeDate || '', '', 'date'), {}),
      field('Notlar', textArea('notes', d.notes, 3), { span: true }));
    openModal(deal ? 'Fırsatı düzenle' : 'Yeni fırsat', f, [{
      label: 'Kaydet', class: 'btn-primary', onClick: async () => {
        const x = formData(f);
        const body = {
          title: x.title, stage: x.stage, amount: Number(x.amount) || 0, currency: x.currency,
          probability: Number(x.probability) || 0, closeDate: x.closeDate, notes: x.notes,
          contactId: x.contactId ? Number(x.contactId) : null, companyId: x.companyId ? Number(x.companyId) : null,
        };
        try {
          if (deal) await api(`/api/deals/${deal.id}`, { method: 'PUT', body });
          else await api('/api/deals', { method: 'POST', body });
          toast('Fırsat kaydedildi', 'success'); loadRoute();
        } catch (e) { toast(e.message, 'error'); return false; }
      },
    }]);
  }

  // ================= VIEW: Tasks =================
  async function viewTasks(root) {
    const status = localStorage.getItem('crmTaskStatus') || 'open';
    const data = await api(`/api/activities${status ? '?status=' + status : ''}`);
    const items = data.items || [];
    root.appendChild(h('div', { class: 'flex items-center justify-between mb-4 flex-wrap gap-2' },
      h('div', null, h('h2', { class: 'text-2xl font-bold' }, 'Görevler'), h('p', { class: 'text-sm text-base-content/60' }, `${items.length} kayıt`)),
      h('div', { class: 'flex gap-2' },
        h('div', { class: 'join' },
          ...['open', 'done', ''].map((s) => h('button', { class: `btn btn-sm join-item ${status === s ? 'btn-primary' : ''}`, onclick: () => { localStorage.setItem('crmTaskStatus', s); loadRoute(); } }, s === 'open' ? 'Açık' : s === 'done' ? 'Tamamlanan' : 'Tümü'))),
        h('button', { class: 'btn btn-primary btn-sm', onclick: () => activityForm(null) }, '+ Yeni görev'))));
    const list = h('div', { class: 'flex flex-col gap-2' });
    const now = Date.now();
    items.forEach((a) => {
      const overdue = a.status === 'open' && a.dueAt && new Date(a.dueAt).getTime() < now;
      list.appendChild(h('div', { class: `card bg-base-100 shadow-sm ${overdue ? 'border border-error' : ''}` },
        h('div', { class: 'card-body p-3 flex-row items-center gap-3' },
          h('input', { type: 'checkbox', class: 'checkbox checkbox-sm checkbox-primary', checked: a.status === 'done', 'aria-label': 'tamamlandı', onchange: async (e) => { try { await api(`/api/activities/${a.id}`, { method: 'PUT', body: { status: e.target.checked ? 'done' : 'open' } }); toast('Görev güncellendi', 'success'); loadRoute(); } catch (err) { toast(err.message, 'error'); } } }),
          h('div', { class: 'flex-1 min-w-0' },
            h('div', { class: 'flex items-center gap-2 flex-wrap' },
              h('strong', { class: `text-sm ${a.status === 'done' ? 'line-through opacity-60' : ''}` }, a.subject),
              h('span', { class: 'badge badge-ghost badge-xs' }, a.type),
              priorityBadge(a.priority),
              overdue ? h('span', { class: 'badge badge-error badge-xs' }, 'gecikmiş') : null),
            h('div', { class: 'text-xs text-base-content/60' },
              [a.contactName ? '👤 ' + a.contactName : '', a.dueAt ? '📅 ' + fmtDate(a.dueAt) : '', a.assignee ? '· ' + a.assignee : ''].filter(Boolean).join(' ')),
            a.notes ? h('div', { class: 'text-xs text-base-content/70 mt-1' }, a.notes) : null),
          h('div', { class: 'flex gap-1' },
            h('button', { class: 'btn btn-ghost btn-xs', onclick: () => activityForm(a) }, 'Düzenle'),
            h('button', { class: 'btn btn-ghost btn-xs text-error', onclick: async () => { if (!confirm('Görev silinsin mi?')) return; try { await api(`/api/activities/${a.id}`, { method: 'DELETE' }); toast('Silindi', 'success'); loadRoute(); } catch (err) { toast(err.message, 'error'); } } }, 'Sil')))));
    });
    if (!items.length) list.appendChild(h('div', { class: 'card bg-base-100' }, h('div', { class: 'card-body items-center' }, h('p', { class: 'text-base-content/50' }, 'Görev yok.'))));
    root.appendChild(list);
  }

  async function activityForm(act) {
    const contacts = (await api('/api/contacts')).items || [];
    const a = act || {};
    const f = h('form', { class: 'form-grid' },
      field('Konu *', textInput('subject', a.subject, 'Teklifi hazırla'), { span: true }),
      field('Tür', selectInput('type', a.type || 'task', S.meta.activityTypes || ['task', 'call', 'meeting', 'note', 'email']), {}),
      field('Öncelik', selectInput('priority', a.priority || 'medium', S.meta.priorities || ['low', 'medium', 'high', 'urgent']), {}),
      field('Kişi', selectInput('contactId', a.contactId || '', [{ value: '', label: '— kişi yok —' }].concat(contacts.map((c) => ({ value: c.id, label: c.name })))), {}),
      field('Atanan', textInput('assignee', a.assignee, 'Selin'), {}),
      field('Bitiş (due)', textInput('dueAt', a.dueAt ? String(a.dueAt).slice(0, 16) : '', '', 'datetime-local'), {}),
      field('Durum', selectInput('status', a.status || 'open', ['open', 'done', 'cancelled']), {}),
      field('Notlar', textArea('notes', a.notes, 3), { span: true }));
    openModal(act ? 'Görevi düzenle' : 'Yeni görev', f, [{
      label: 'Kaydet', class: 'btn-primary', onClick: async () => {
        const x = formData(f);
        const body = {
          subject: x.subject, type: x.type, priority: x.priority, assignee: x.assignee, status: x.status, notes: x.notes,
          contactId: x.contactId ? Number(x.contactId) : null,
          dueAt: x.dueAt ? new Date(x.dueAt).toISOString() : '',
        };
        try {
          if (act) await api(`/api/activities/${act.id}`, { method: 'PUT', body });
          else await api('/api/activities', { method: 'POST', body });
          toast('Görev kaydedildi', 'success'); loadRoute();
        } catch (e) { toast(e.message, 'error'); return false; }
      },
    }]);
  }

  // ================= VIEW: Cases =================
  async function viewCases(root) {
    const data = await api('/api/cases');
    const items = data.items || [];
    root.appendChild(h('div', { class: 'flex items-center justify-between mb-4 flex-wrap gap-2' },
      h('div', null, h('h2', { class: 'text-2xl font-bold' }, 'Vakalar'), h('p', { class: 'text-sm text-base-content/60' }, `${items.length} kayıt`)),
      h('button', { class: 'btn btn-primary btn-sm', onclick: () => caseForm(null) }, '+ Yeni vaka')));
    const table = h('table', { class: 'table table-sm table-zebra' },
      h('thead', null, h('tr', null, ['No', 'Konu', 'Kişi', 'Durum', 'Öncelik', 'Oluşturma', ''].map((x) => h('th', null, x)))),
      h('tbody'));
    const tb = table.querySelector('tbody');
    items.forEach((k) => {
      tb.appendChild(h('tr', null,
        h('td', { class: 'mono' }, k.caseNumber),
        h('td', { class: 'font-medium' }, k.subject),
        h('td', null, k.contactName || '—'),
        h('td', null, statusBadge(k.status)),
        h('td', null, priorityBadge(k.priority)),
        h('td', { class: 'text-xs text-base-content/60' }, fmtDate(k.createdAt)),
        h('td', null,
          h('button', { class: 'btn btn-ghost btn-xs', onclick: () => caseForm(k) }, 'Düzenle'), ' ',
          h('button', { class: 'btn btn-ghost btn-xs text-error', onclick: async () => { if (!confirm('Vaka silinsin mi?')) return; try { await api(`/api/cases/${k.id}`, { method: 'DELETE' }); toast('Silindi', 'success'); loadRoute(); } catch (e) { toast(e.message, 'error'); } } }, 'Sil'))));
    });
    root.appendChild(h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-0' }, h('div', { class: 'table-wrap' }, table))));
  }

  async function caseForm(k) {
    const contacts = (await api('/api/contacts')).items || [];
    const x = k || {};
    const f = h('form', { class: 'form-grid' },
      field('Konu *', textInput('subject', x.subject, 'Mesajlar geç düştü'), { span: true }),
      field('Kişi', selectInput('contactId', x.contactId || '', [{ value: '', label: '— kişi yok —' }].concat(contacts.map((c) => ({ value: c.id, label: c.name })))), {}),
      field('Durum', selectInput('status', x.status || 'open', S.meta.caseStatuses || ['open', 'pending', 'closed']), {}),
      field('Öncelik', selectInput('priority', x.priority || 'medium', S.meta.priorities || ['low', 'medium', 'high', 'urgent']), {}),
      field('Açıklama', textArea('description', x.description, 4), { span: true }));
    openModal(k ? 'Vakayı düzenle' : 'Yeni vaka', f, [{
      label: 'Kaydet', class: 'btn-primary', onClick: async () => {
        const d = formData(f);
        const body = { subject: d.subject, description: d.description, status: d.status, priority: d.priority, contactId: d.contactId ? Number(d.contactId) : null };
        try {
          if (k) await api(`/api/cases/${k.id}`, { method: 'PUT', body });
          else await api('/api/cases', { method: 'POST', body });
          toast('Vaka kaydedildi', 'success'); loadRoute();
        } catch (e) { toast(e.message, 'error'); return false; }
      },
    }]);
  }

  // ================= VIEW: Templates =================
  async function viewTemplates(root) {
    const data = await api('/api/templates');
    const items = data.items || [];
    root.appendChild(h('div', { class: 'flex items-center justify-between mb-4 flex-wrap gap-2' },
      h('div', null, h('h2', { class: 'text-2xl font-bold' }, 'Şablonlar'), h('p', { class: 'text-sm text-base-content/60' }, 'Dinamik mesaj şablonları: {{name}}, {{company}}, {{phone}} değişkenlerini kullanın')),
      h('button', { class: 'btn btn-primary btn-sm', onclick: () => templateForm(null) }, '+ Yeni şablon')));
    const grid = h('div', { class: 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3' });
    items.forEach((t) => {
      grid.appendChild(h('div', { class: 'card bg-base-100 shadow-sm' },
        h('div', { class: 'card-body p-4' },
          h('div', { class: 'flex items-center justify-between gap-2' },
            h('h3', { class: 'font-semibold' }, t.name),
            h('span', { class: 'badge badge-outline badge-xs' }, t.category || 'genel')),
          h('p', { class: 'text-sm text-base-content/70 whitespace-pre-wrap mt-2 flex-1' }, t.body),
          h('div', { class: 'card-actions justify-end mt-3' },
            h('button', { class: 'btn btn-xs', onclick: () => { navigator.clipboard.writeText(t.body).then(() => toast('Panoya kopyalandı', 'success')); } }, 'Kopyala'),
            h('button', { class: 'btn btn-xs', onclick: () => templateForm(t) }, 'Düzenle'),
            h('button', { class: 'btn btn-xs btn-ghost text-error', onclick: async () => { if (!confirm('Şablon silinsin mi?')) return; try { await api(`/api/templates/${t.id}`, { method: 'DELETE' }); toast('Silindi', 'success'); loadRoute(); } catch (e) { toast(e.message, 'error'); } } }, 'Sil')))));
    });
    if (!items.length) grid.appendChild(h('div', { class: 'card bg-base-100' }, h('div', { class: 'card-body' }, h('p', { class: 'text-base-content/50' }, 'Şablon yok.'))));
    root.appendChild(grid);
  }

  function templateForm(t) {
    const x = t || {};
    const f = h('form', { class: 'form-grid' },
      field('Ad *', textInput('name', x.name, 'İlk karşılama'), {}),
      field('Kategori', textInput('category', x.category, 'satış'), {}),
      field('İçerik *', textArea('body', x.body, 5), { span: true }));
    openModal(t ? 'Şablonu düzenle' : 'Yeni şablon', f, [{
      label: 'Kaydet', class: 'btn-primary', onClick: async () => {
        const d = formData(f);
        try {
          if (t) await api(`/api/templates/${t.id}`, { method: 'PUT', body: d });
          else await api('/api/templates', { method: 'POST', body: d });
          toast('Şablon kaydedildi', 'success'); loadRoute();
        } catch (e) { toast(e.message, 'error'); return false; }
      },
    }]);
  }
  // ================= VIEW: Automation =================
  const ACTION_FIELDS = {
    add_tag: ['value'], set_contact_owner: ['value'], create_task: ['subject', 'dueHours', 'priority', 'assignee', 'notes'],
    create_case: ['subject', 'priority', 'notes'], move_deal_stage: ['stage', 'subject', 'amount'], webhook: ['url'],
  };

  async function viewAutomation(root) {
    const [rulesData, logData] = await Promise.all([api('/api/automation/rules'), api('/api/automation/log?limit=60')]);
    const rules = rulesData.items || [];
    const logs = logData.items || [];
    root.appendChild(h('div', { class: 'flex items-center justify-between mb-4 flex-wrap gap-2' },
      h('div', null, h('h2', { class: 'text-2xl font-bold' }, 'Otomasyon'), h('p', { class: 'text-sm text-base-content/60' }, 'Tetikleyici → koşul → aksiyon. Yeni mesaj geldiğinde kurallar otomatik çalışır.')),
      h('button', { class: 'btn btn-primary btn-sm', onclick: () => ruleForm(null) }, '+ Yeni kural')));

    const grid = h('div', { class: 'grid grid-cols-1 lg:grid-cols-2 gap-3 mb-6' });
    rules.forEach((r) => {
      const trig = (S.meta.triggers || []).find((t) => t.id === r.trigger);
      const condParts = [];
      if (r.conditions.keywords && r.conditions.keywords.length) condParts.push('içerir: ' + r.conditions.keywords.join(', '));
      if (r.conditions.allKeywords && r.conditions.allKeywords.length) condParts.push('hepsi: ' + r.conditions.allKeywords.join(' + '));
      if (r.conditions.minRisk) condParts.push('risk ≥ ' + r.conditions.minRisk);
      if (r.conditions.direction) condParts.push('yön: ' + r.conditions.direction);
      if (r.conditions.chatContains) condParts.push('sohbet: ' + r.conditions.chatContains);
      if (r.conditions.contactTag) condParts.push('etiket: ' + r.conditions.contactTag);
      if (r.conditions.stage) condParts.push('eski aşama: ' + r.conditions.stage);
      if (r.conditions.newStage) condParts.push('yeni aşama: ' + r.conditions.newStage);
      grid.appendChild(h('div', { class: 'card bg-base-100 shadow-sm' },
        h('div', { class: 'card-body p-4' },
          h('div', { class: 'flex items-center justify-between gap-2' },
            h('div', { class: 'flex items-center gap-2' },
              h('label', { class: 'toggle toggle-primary toggle-sm' },
                h('input', { type: 'checkbox', checked: r.enabled, onchange: async (e) => { try { await api(`/api/automation/rules/${r.id}`, { method: 'PUT', body: Object.assign({}, r, { enabled: e.target.checked }) }); toast(e.target.checked ? 'Kural açıldı' : 'Kural kapatıldı', 'success'); } catch (err) { toast(err.message, 'error'); } } })),
              h('h3', { class: 'font-semibold' }, r.name)),
            h('span', { class: 'badge badge-outline badge-sm' }, trig ? trig.label : r.trigger)),
          h('div', { class: 'text-xs text-base-content/70 mt-2' }, condParts.length ? condParts.join(' · ') : 'koşul yok (her olayda)'),
          h('div', { class: 'flex flex-wrap gap-1 mt-2' },
            (r.actions || []).map((a) => h('span', { class: 'badge badge-primary badge-sm' }, (S.meta.actions || []).find((x) => x.id === a.type)?.label || a.type))),
          h('div', { class: 'flex items-center justify-between mt-3' },
            h('span', { class: 'text-tiny text-base-content/50' }, `${r.runCount || 0} kez çalıştı${r.lastRunAt ? ' · son: ' + fmtDate(r.lastRunAt) : ''}`),
            h('div', { class: 'flex gap-1' },
              h('button', { class: 'btn btn-ghost btn-xs', onclick: () => ruleForm(r) }, 'Düzenle'),
              h('button', { class: 'btn btn-ghost btn-xs text-error', onclick: async () => { if (!confirm(`"${r.name}" silinsin mi?`)) return; try { await api(`/api/automation/rules/${r.id}`, { method: 'DELETE' }); toast('Silindi', 'success'); loadRoute(); } catch (e) { toast(e.message, 'error'); } } }, 'Sil'))))));
    });
    if (!rules.length) grid.appendChild(h('div', { class: 'card bg-base-100' }, h('div', { class: 'card-body' }, h('p', { class: 'text-base-content/50' }, 'Henüz kural yok. "Yeni kural" ile başlayın.'))));
    root.appendChild(grid);

    // Test paneli
    const testCard = h('div', { class: 'card bg-base-100 shadow-sm mb-6' }, h('div', { class: 'card-body p-4' },
      h('h3', { class: 'font-semibold mb-2' }, 'Kural test et'),
      h('div', { class: 'flex flex-wrap gap-2 items-end' },
        h('select', { id: 'test-rule', class: 'select select-sm select-bordered' }, ...[].concat(rules.map((r) => { const o = h('option', { value: r.id }, r.name); return o; }))),
        h('input', { id: 'test-text', class: 'input input-sm input-bordered flex-1 min-w-52', placeholder: 'Örnek mesaj metni: "fiyat teklifi lazım"', value: 'Fiyat teklifi alabilir miyim?' }),
        h('select', { id: 'test-dir', class: 'select select-sm select-bordered' }, h('option', { value: 'in' }, 'in'), h('option', { value: 'out' }, 'out')),
        h('button', { class: 'btn btn-sm btn-primary', onclick: async () => {
          const id = $('test-rule').value; if (!id) return;
          try {
            const res = await api(`/api/automation/rules/${id}/test`, { method: 'POST', body: { text: $('test-text').value, direction: $('test-dir').value } });
            toast(res.matched ? `EŞLEŞTİ (${res.rule}) · risk: ${res.risk.level}` : `Eşleşmedi · risk: ${res.risk.level}`, res.matched ? 'success' : 'warn');
          } catch (e) { toast(e.message, 'error'); }
        } }, 'Test et'))));
    root.appendChild(testCard);

    // Log
    const logTable = h('table', { class: 'table table-xs table-zebra' },
      h('thead', null, h('tr', null, ['Zaman', 'Kural', 'Tetikleyici', 'Sonuç', 'Durum'].map((x) => h('th', null, x)))),
      h('tbody'));
    const ltb = logTable.querySelector('tbody');
    logs.forEach((l) => {
      ltb.appendChild(h('tr', null,
        h('td', { class: 'text-tiny' }, fmtDate(l.ts)),
        h('td', null, l.ruleName),
        h('td', { class: 'text-tiny' }, l.trigger),
        h('td', { class: 'text-tiny mono' }, String(l.actions || '').slice(0, 90)),
        h('td', null, h('span', { class: `badge badge-xs ${l.status === 'ok' ? 'badge-success' : 'badge-error'}` }, l.status))));
    });
    root.appendChild(h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-4' },
      h('h3', { class: 'font-semibold mb-2' }, 'Çalışma kaydı'), h('div', { class: 'table-wrap max-h-80 overflow-y-auto' }, logTable))));
  }

  function actionRow(action) {
    const a = action || { type: 'add_tag' };
    const typeSel = selectInput('a-type', a.type, S.meta.actions || []);
    const fields = h('div', { class: 'flex flex-wrap gap-2 flex-1' });
    function renderFields() {
      fields.replaceChildren();
      const t = typeSel.value;
      const defs = ACTION_FIELDS[t] || [];
      if (defs.includes('value')) fields.appendChild(h('input', { name: 'a-value', class: 'input input-sm input-bordered flex-1', placeholder: 'değer (ör. etiket)', value: a.value || '' }));
      if (defs.includes('subject')) fields.appendChild(h('input', { name: 'a-subject', class: 'input input-sm input-bordered flex-1', placeholder: 'konu / başlık', value: a.subject || '' }));
      if (defs.includes('dueHours')) fields.appendChild(h('input', { name: 'a-dueHours', type: 'number', class: 'input input-sm input-bordered w-24', placeholder: 'saat', value: a.dueHours || 24 }));
      if (defs.includes('priority')) fields.appendChild(h('select', { name: 'a-priority', class: 'select select-sm select-bordered' }, ...['low', 'medium', 'high', 'urgent'].map((p) => { const o = h('option', { value: p }, p); if ((a.priority || 'medium') === p) o.selected = true; return o; })));
      if (defs.includes('stage')) fields.appendChild(h('select', { name: 'a-stage', class: 'select select-sm select-bordered' }, ...(S.meta.stages || []).map((s) => { const o = h('option', { value: s.id }, s.label); if (a.stage === s.id) o.selected = true; return o; })));
      if (defs.includes('url')) fields.appendChild(h('input', { name: 'a-url', class: 'input input-sm input-bordered flex-1', placeholder: 'http://127.0.0.1:.../hook', value: a.url || '' }));
      if (defs.includes('assignee')) fields.appendChild(h('input', { name: 'a-assignee', class: 'input input-sm input-bordered w-32', placeholder: 'atanan', value: a.assignee || '' }));
    }
    typeSel.addEventListener('change', () => { a.type = typeSel.value; renderFields(); });
    renderFields();
    return h('div', { class: 'flex flex-wrap gap-2 items-center a-row' }, typeSel, fields, h('button', { type: 'button', class: 'btn btn-ghost btn-xs text-error', onclick: (e) => e.target.closest('.a-row').remove() }, '✕'));
  }

  function ruleForm(rule) {
    const r = rule || { enabled: true, trigger: 'message_received', conditions: {}, actions: [{ type: 'add_tag', value: '' }] };
    const c = r.conditions || {};
    const actionsBox = h('div', { class: 'flex flex-col gap-2' });
    (r.actions && r.actions.length ? r.actions : [{ type: 'add_tag' }]).forEach((a) => actionsBox.appendChild(actionRow(a)));

    const f = h('form', { class: 'form-grid' },
      field('Kural adı *', textInput('name', r.name, 'Fiyat sorusu → görev'), { span: true }),
      field('Tetikleyici', selectInput('trigger', r.trigger, S.meta.triggers || []), {}),
      field('Durum', selectInput('enabled', r.enabled ? '1' : '0', [{ value: '1', label: 'Aktif' }, { value: '0', label: 'Pasif' }]), {}),
      field('Anahtar kelimeler (herhangi biri)', textInput('keywords', (c.keywords || []).join(', '), 'fiyat, ücret, teklif'), {}),
      field('Tümü gerekli (all keywords)', textInput('allKeywords', (c.allKeywords || []).join(', '), 'acil, teklif'), {}),
      field('Min risk', selectInput('minRisk', c.minRisk || '', ['', 'low', 'medium', 'high']), {}),
      field('Yön', selectInput('direction', c.direction || '', ['', 'in', 'out']), {}),
      field('Sohbet içerir', textInput('chatContains', c.chatContains, ''), {}),
      field('Kişi etiketi', textInput('contactTag', c.contactTag, ''), {}),
      field('Eski aşama (stage changed)', selectInput('stage', c.stage || '', [{ value: '', label: '—' }].concat((S.meta.stages || []).map((s) => ({ value: s.id, label: s.label })))), {}),
      field('Yeni aşama (stage changed)', selectInput('newStage', c.newStage || '', [{ value: '', label: '—' }].concat((S.meta.stages || []).map((s) => ({ value: s.id, label: s.label })))), {}),
      h('div', { class: 'span-2' }, h('div', { class: 'flex items-center justify-between mb-1' }, h('span', { class: 'text-sm text-base-content/70' }, 'Aksiyonlar'), h('button', { type: 'button', class: 'btn btn-xs', onclick: () => actionsBox.appendChild(actionRow({ type: 'add_tag' })) }, '+ Aksiyon ekle')), actionsBox));
    openModal(rule ? 'Kuralı düzenle' : 'Yeni kural', f, [{
      label: 'Kaydet', class: 'btn-primary', onClick: async () => {
        const d = formData(f);
        const actions = [];
        f.querySelectorAll('.a-row').forEach((row) => {
          const act = { type: row.querySelector('[name=a-type]').value };
          const g = (n) => { const el = row.querySelector(`[name=${n}]`); return el ? el.value : ''; };
          if (g('a-value')) act.value = g('a-value');
          if (g('a-subject')) act.subject = g('a-subject');
          if (g('a-dueHours')) act.dueHours = Number(g('a-dueHours')) || 0;
          if (g('a-priority')) act.priority = g('a-priority');
          if (g('a-stage')) act.stage = g('a-stage');
          if (g('a-url')) act.url = g('a-url');
          if (g('a-assignee')) act.assignee = g('a-assignee');
          actions.push(act);
        });
        const body = {
          name: d.name, enabled: d.enabled === '1', trigger: d.trigger, actions,
          conditions: {
            keywords: String(d.keywords || '').split(',').map((s) => s.trim()).filter(Boolean),
            allKeywords: String(d.allKeywords || '').split(',').map((s) => s.trim()).filter(Boolean),
            minRisk: d.minRisk || '', direction: d.direction || '', chatContains: d.chatContains || '',
            contactTag: d.contactTag || '', stage: d.stage || '', newStage: d.newStage || '',
          },
        };
        try {
          if (rule) await api(`/api/automation/rules/${rule.id}`, { method: 'PUT', body });
          else await api('/api/automation/rules', { method: 'POST', body });
          toast('Kural kaydedildi', 'success'); loadRoute();
        } catch (e) { toast(e.message, 'error'); return false; }
      },
    }]);
  }

  // ================= VIEW: DLP =================
  async function viewDlp(root) {
    const settings = await api('/api/settings');
    const alerts = await api('/api/dlp/alerts?limit=200');
    const dlp = settings.dlp || { enabled: true, mode: 'monitor', keywords: [] };
    const items = alerts.items || alerts.alerts || [];
    root.appendChild(h('div', { class: 'mb-4' }, h('h2', { class: 'text-2xl font-bold' }, 'DLP — Veri Kaybı Önleme'), h('p', { class: 'text-sm text-base-content/60' }, 'Kart (Luhn), TCKN, IBAN (mod 97), e-posta, telefon, zararlı bağlantı ve anahtar kelime taraması')));

    const dform = h('form', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-4 gap-3' },
      h('h3', { class: 'font-semibold' }, 'Kural ayarları'),
      h('label', { class: 'toggle toggle-primary' }, h('input', { type: 'checkbox', name: 'enabled', checked: dlp.enabled }), h('span', null, 'DLP taraması açık')),
      field('Mod', selectInput('mode', dlp.mode, [{ value: 'monitor', label: 'monitor — riskliyi işaretle, sakla' }, { value: 'quarantine', label: 'quarantine — riskliyi karantinaya al (içeriği saklama)' }]), {}),
      field('Anahtar kelimeler (virgülle)', textInput('keywords', (dlp.keywords || []).join(', '), 'gizli, proje-x, müşteri-listesi'), {}),
      h('div', null, h('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, 'Kaydet'))));
    dform.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = formData(dform);
      try {
        await api('/api/settings', { method: 'PUT', body: { owner: settings.owner || '', company: settings.company || '', currency: settings.currency || 'TRY', webhookAllowlist: settings.webhookAllowlist || [], dlp: { enabled: d.enabled === 'on', mode: d.mode, keywords: String(d.keywords || '').split(',').map((s) => s.trim()).filter(Boolean) } } });
        toast('DLP ayarları kaydedildi', 'success'); loadRoute();
      } catch (err) { toast(err.message, 'error'); }
    });
    root.appendChild(dform);

    const table = h('table', { class: 'table table-sm table-zebra' },
      h('thead', null, h('tr', null, ['Zaman', 'Sohbet', 'Yön', 'Risk', 'Bulgular', 'Metin'].map((x) => h('th', null, x)))),
      h('tbody'));
    const tb = table.querySelector('tbody');
    items.forEach((m) => {
      tb.appendChild(h('tr', null,
        h('td', { class: 'text-xs whitespace-nowrap' }, fmtDate(m.ts)),
        h('td', null, m.chat),
        h('td', null, m.direction),
        h('td', null, riskBadge(m.risk.level)),
        h('td', { class: 'text-xs' }, riskFindings(m.risk)),
        h('td', { class: 'text-xs max-w-md break-words' }, m.text)));
    });
    root.appendChild(h('div', { class: 'card bg-base-100 shadow-sm mt-4' }, h('div', { class: 'card-body p-0' },
      h('div', { class: 'p-4 pb-0' }, h('h3', { class: 'font-semibold' }, `DLP uyarıları (${items.length})`)),
      items.length ? h('div', { class: 'table-wrap' }, table) : h('p', { class: 'p-6 text-base-content/50 text-sm' }, 'Henüz DLP uyarısı yok.'))));
  }

  // ================= VIEW: Channels (Kanal Merkezi) =================
  async function viewChannels(root) {
    const data = await api('/api/channels');
    const items = data.items || [];
    const active = items.filter((c) => c.messages > 0);
    root.appendChild(h('div', { class: 'mb-4' },
      h('h2', { class: 'text-2xl font-bold' }, 'Kanal Merkezi'),
      h('p', { class: 'text-sm text-base-content/60' }, 'Kanal başına sohbet, mesaj, riskli mesaj ve olay sayıları · Telegram webhook: POST /api/channels/telegram/webhook')));
    const cards = h('div', { class: 'grid grid-cols-2 md:grid-cols-4 gap-3 mb-4' });
    active.slice(0, 4).forEach((c) => {
      cards.appendChild(h('div', { class: 'card bg-base-100 shadow-sm' },
        h('div', { class: 'card-body p-4' },
          h('div', { class: 'text-xs text-base-content/60 uppercase' }, c.label || c.channel),
          h('div', { class: 'text-2xl font-bold' }, String(c.messages)),
          h('div', { class: 'text-xs text-base-content/50' }, `${c.conversations} sohbet · ${c.flagged} riskli · ${c.incidents} olay`))));
    });
    root.appendChild(cards);

    // Kanal dağılımı grafiği
    const chartCard = h('div', { class: 'card bg-base-100 shadow-sm mb-4' }, h('div', { class: 'card-body p-4' },
      h('h3', { class: 'card-title text-base' }, 'Kanal başına mesaj'), h('div', { id: 'channel-bar' })));
    root.appendChild(chartCard);
    makeChart($('channel-bar'), {
      chart: { type: 'bar', height: 260, toolbar: { show: false }, fontFamily: 'inherit', background: 'transparent' },
      series: [{ name: 'Mesaj', data: items.map((c) => c.messages) }],
      colors: [cssVar('--color-primary')],
      plotOptions: { bar: { borderRadius: 4, columnWidth: '55%', distributed: true } },
      dataLabels: { enabled: false },
      legend: { show: false },
      xaxis: { categories: items.map((c) => c.label || c.channel), labels: { style: { colors: cssVar('--color-base-content') } } },
      yaxis: { labels: { style: { colors: cssVar('--color-base-content') } } },
      grid: { borderColor: 'rgba(128,128,128,.18)' },
      tooltip: { theme: 'dark' },
    });

    const table = h('table', { class: 'table table-sm' },
      h('thead', null, h('tr', null, ['Kanal', 'Sohbet', 'Mesaj', 'Riskli', 'Olay', 'Son mesaj', ''].map((x) => h('th', null, x)))),
      h('tbody'));
    const tb = table.querySelector('tbody');
    items.forEach((c) => {
      tb.appendChild(h('tr', { class: c.messages ? '' : 'opacity-50' },
        h('td', null, h('span', { class: 'font-medium' }, c.label || c.channel), ' ', h('span', { class: 'badge badge-ghost badge-xs' }, c.channel)),
        h('td', null, String(c.conversations || 0)),
        h('td', null, String(c.messages || 0)),
        h('td', null, c.flagged ? h('span', { class: 'badge badge-warning badge-xs' }, String(c.flagged)) : '0'),
        h('td', null, c.incidents ? h('span', { class: 'badge badge-error badge-xs' }, String(c.incidents)) : '0'),
        h('td', { class: 'text-xs text-base-content/60' }, c.lastAt ? fmtDate(c.lastAt) : '—'),
        h('td', null, c.channel === 'telegram'
          ? h('button', { class: 'btn btn-ghost btn-xs', onclick: () => { location.hash = '#/inbox'; } }, 'Görüşmelere git')
          : '')));
    });
    root.appendChild(h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-0' }, h('div', { class: 'table-wrap' }, table))));
  }

  // ================= VIEW: Incidents (Olaylar / Güvenlik Panosu) =================
  async function viewIncidents(root) {
    const [incData, state] = await Promise.all([
      api('/api/incidents?limit=200'),
      fetch('/api/dashboard?days=14', { headers: { 'X-CRM-Token': token() } }).then((r) => r.json()).catch(() => null),
    ]);
    const items = incData.items || [];
    const k = state && state.kpi ? state.kpi : {};
    const open = items.filter((i) => i.status === 'open').length;
    const inv = items.filter((i) => i.status === 'investigating').length;
    const resolved = items.filter((i) => i.status === 'resolved').length;

    root.appendChild(h('div', { class: 'flex items-center justify-between mb-4 flex-wrap gap-2' },
      h('div', null, h('h2', { class: 'text-2xl font-bold' }, 'Olaylar'), h('p', { class: 'text-sm text-base-content/60' }, 'DLP, URL politikası ve otomasyon kaynaklı güvenlik olayları')),
      h('div', { class: 'flex gap-2' },
        h('button', { class: 'btn btn-sm', onclick: () => incidentForm(null) }, '+ Manuel olay'))));

    const cards = h('div', { class: 'grid grid-cols-2 md:grid-cols-4 gap-3 mb-4' });
    [
      { label: 'Açık', value: open, icon: '🚨' },
      { label: 'İnceleniyor', value: inv, icon: '🔎' },
      { label: 'Çözülen', value: resolved, icon: '✅' },
      { label: 'MTTR', value: `${(k.mttrHours || 0).toString()} sa`, icon: '⏱️' },
    ].forEach((x) => {
      cards.appendChild(h('div', { class: 'card bg-base-100 shadow-sm' },
        h('div', { class: 'card-body p-4 flex-row items-center gap-3' },
          h('div', { class: 'kpi-icon' }, x.icon),
          h('div', null, h('div', { class: 'text-xs text-base-content/60' }, x.label), h('div', { class: 'text-2xl font-bold leading-tight' }, String(x.value))))));
    });
    root.appendChild(cards);

    // en çok olay üreten sohbetler
    const byChat = {};
    items.forEach((i) => { if (i.chat) byChat[i.chat] = (byChat[i.chat] || 0) + 1; });
    const topChats = Object.entries(byChat).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (topChats.length) {
      root.appendChild(h('div', { class: 'flex flex-wrap items-center gap-2 mb-3' },
        h('span', { class: 'text-xs text-base-content/60' }, 'En çok olay üreten sohbetler:'),
        ...topChats.map(([chat, n]) => h('span', { class: 'badge badge-outline badge-sm' }, `${chat} ×${n}`))));
    }

    // filtreler
    const statusSel = selectInput('f-status', localStorage.getItem('crmIncStatus') || '', [{ value: '', label: 'tüm durumlar' }, 'open', 'investigating', 'resolved']);
    const sevSel = selectInput('f-sev', '', [{ value: '', label: 'tüm seviyeler' }, 'low', 'medium', 'high', 'critical']);
    const chSel = selectInput('f-ch', '', [{ value: '', label: 'tüm kanallar' }, 'whatsapp', 'telegram', 'imessage', 'slack', 'teams', 'sms', 'email']);
    const qInp = textInput('f-q', '', 'başlık / sohbet / kişi ara');
    const filters = h('div', { class: 'filters mb-3' }, statusSel, sevSel, chSel, qInp);

    const listBox = h('div', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-0' }, h('div', { class: 'table-wrap', id: 'inc-wrap' })));

    function renderList() {
      const st = statusSel.value, sev = sevSel.value, ch = chSel.value, q = qInp.value.trim().toLowerCase();
      const filtered = items.filter((i) => (!st || i.status === st) && (!sev || i.severity === sev) && (!ch || i.channel === ch) &&
        (!q || (i.title + ' ' + i.chat + ' ' + (i.contactName || '')).toLowerCase().includes(q)));
      const table = h('table', { class: 'table table-sm' },
        h('thead', null, h('tr', null, ['Zaman', 'Başlık', 'Seviye', 'Tür', 'Kanal', 'Sohbet', 'Durum', 'Atanan', ''].map((x) => h('th', null, x)))),
        h('tbody'));
      const tb = table.querySelector('tbody');
      const sevMap = { low: 'badge-info', medium: 'badge-warning', high: 'badge-error', critical: 'badge-error' };
      const stMap = { open: 'badge-error', investigating: 'badge-warning', resolved: 'badge-success' };
      filtered.forEach((i) => {
        const stSel = h('select', { class: 'select select-xs select-bordered' }, ...['open', 'investigating', 'resolved'].map((s) => { const o = h('option', { value: s }, s); if (s === i.status) o.selected = true; return o; }));
        stSel.addEventListener('change', async () => {
          try {
            await api(`/api/incidents/${i.id}`, { method: 'PUT', body: { status: stSel.value } });
            toast('Olay durumu güncellendi', 'success');
            loadRoute();
          } catch (e) { toast(e.message, 'error'); }
        });
        tb.appendChild(h('tr', null,
          h('td', { class: 'text-xs whitespace-nowrap' }, fmtDate(i.createdAt)),
          h('td', { class: 'font-medium' }, i.title),
          h('td', null, h('span', { class: `badge ${sevMap[i.severity] || 'badge-ghost'} badge-xs` }, i.severity)),
          h('td', null, h('span', { class: 'badge badge-outline badge-xs' }, i.kind)),
          h('td', null, h('span', { class: 'badge badge-ghost badge-xs' }, i.channel || 'whatsapp')),
          h('td', null, i.chat || '—'),
          h('td', null, stSel),
          h('td', { class: 'text-xs' }, i.assignee || '—'),
          h('td', null,
            h('button', { class: 'btn btn-ghost btn-xs', onclick: () => incidentDetail(i) }, 'Detay'), ' ',
            h('button', { class: 'btn btn-ghost btn-xs text-error', onclick: async () => { if (!confirm('Olay silinsin mi?')) return; try { await api(`/api/incidents/${i.id}`, { method: 'DELETE' }); toast('Silindi', 'success'); loadRoute(); } catch (e) { toast(e.message, 'error'); } } }, 'Sil'))));
      });
      const wrap = $('inc-wrap');
      wrap.replaceChildren();
      if (!filtered.length) wrap.appendChild(h('p', { class: 'p-6 text-center text-base-content/50 text-sm' }, 'Olay bulunamadı.'));
      else wrap.appendChild(table);
    }
    filters.querySelectorAll('select,input').forEach((el) => el.addEventListener('input', renderList));
    root.appendChild(filters);
    root.appendChild(listBox);
    renderList();
  }

  function incidentDetail(i) {
    const body = h('div', { class: 'flex flex-col gap-2' },
      h('div', null, h('span', { class: 'badge badge-outline badge-xs mr-1' }, i.kind), h('span', { class: `badge ${i.severity === 'high' || i.severity === 'critical' ? 'badge-error' : 'badge-warning'} badge-xs mr-1` }, i.severity), h('span', { class: 'badge badge-ghost badge-xs' }, i.channel || 'whatsapp')),
      h('p', { class: 'text-sm whitespace-pre-wrap' }, i.description || '—'),
      h('p', { class: 'text-xs text-base-content/60' }, `Sohbet: ${i.chat || '—'} · Kişi: ${i.contactName || '—'} · Mesaj: ${i.messageId || '—'}`),
      h('p', { class: 'text-xs text-base-content/60' }, `Oluşturma: ${fmtDate(i.createdAt)}${i.resolvedAt ? ' · Çözüm: ' + fmtDate(i.resolvedAt) : ''}`),
      i.resolution ? h('p', { class: 'text-sm bg-base-200 rounded-box p-2' }, 'Çözüm: ' + i.resolution) : null);
    openModal(i.title, body, [{
      label: 'Çöz', class: 'btn-success', onClick: async () => {
        try { await api(`/api/incidents/${i.id}`, { method: 'PUT', body: { status: 'resolved', resolution: 'İncelendi ve kapatıldı' } }); toast('Olay çözüldü', 'success'); loadRoute(); } catch (e) { toast(e.message, 'error'); return false; }
      },
    }]);
  }

  function incidentForm() {
    const f = h('form', { class: 'form-grid' },
      field('Başlık *', textInput('title', '', 'Şüpheli veri paylaşımı'), { span: true }),
      field('Tür', selectInput('kind', 'manual', ['manual', 'dlp', 'url', 'automation']), {}),
      field('Seviye', selectInput('severity', 'medium', ['low', 'medium', 'high', 'critical']), {}),
      field('Kanal', selectInput('channel', 'whatsapp', ['whatsapp', 'telegram', 'imessage', 'slack', 'teams', 'sms', 'email']), {}),
      field('Sohbet', textInput('chat', '', 'sohbet adı'), {}),
      field('Açıklama', textArea('description', '', 3), { span: true }));
    openModal('Manuel olay', f, [{
      label: 'Kaydet', class: 'btn-primary', onClick: async () => {
        const d = formData(f);
        try { await api('/api/incidents', { method: 'POST', body: d }); toast('Olay oluşturuldu', 'success'); loadRoute(); } catch (e) { toast(e.message, 'error'); return false; }
      },
    }]);
  }

  // ================= VIEW: Settings =================
  async function viewSettings(root) {
    const s = await api('/api/settings');
    root.appendChild(h('div', { class: 'mb-4' }, h('h2', { class: 'text-2xl font-bold' }, 'Ayarlar'), h('p', { class: 'text-sm text-base-content/60' }, 'CRM kimliği, entegrasyonlar ve veri işlemleri')));
    const f = h('form', { class: 'card bg-base-100 shadow-sm' }, h('div', { class: 'card-body p-4 gap-3' },
      h('h3', { class: 'font-semibold' }, 'Genel'),
      h('div', { class: 'form-grid' },
        field('Şirket / kurum adı', textInput('company', s.company, 'Tuvis Lab CRM'), {}),
        field('Varsayılan sahip', textInput('owner', s.owner, 'Selin'), {}),
        field('Para birimi', selectInput('currency', s.currency || 'TRY', ['TRY', 'USD', 'EUR']), {}),
        field('Otomatik olay eşiği (DLP riski ≥)', selectInput('autoIncidentRisk', s.autoIncidentRisk || 'medium', [{ value: 'none', label: 'kapalı' }, 'low', 'medium', 'high']), {}),
        field('Webhook izinli hostlar (virgülle, loopback her zaman açık)', textInput('webhookAllowlist', (s.webhookAllowlist || []).join(', '), 'hooks.example.com'), { span: true })),
      h('div', { class: 'divider text-xs' }, 'URL politikası'),
      h('div', { class: 'form-grid' },
        field('URL politikası', selectInput('urlEnabled', (s.urlPolicy && s.urlPolicy.enabled) ? '1' : '0', [{ value: '1', label: 'açık' }, { value: '0', label: 'kapalı' }]), {}),
        field('Eylem', selectInput('urlAction', (s.urlPolicy && s.urlPolicy.action) || 'flag', [{ value: 'flag', label: 'flag — işaretle + olay' }, { value: 'quarantine', label: 'quarantine — karantinaya al' }]), {}),
        field('Engelli hostlar (virgülle; *.alan.com joker)', textInput('urlBlocklist', ((s.urlPolicy && s.urlPolicy.blocklist) || []).join(', '), 'bit.ly, *.zip'), {}),
        field('İzinli hostlar (doluysa yalnız bunlara izin verilir)', textInput('urlAllowlist', ((s.urlPolicy && s.urlPolicy.allowlist) || []).join(', '), 'acme.com, *.acme.com'), {})),
      h('div', null, h('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, 'Kaydet'))));
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = formData(f);
      try {
        const csv = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
        await api('/api/settings', { method: 'PUT', body: {
          company: d.company, owner: d.owner, currency: d.currency, dlp: s.dlp,
          autoIncidentRisk: d.autoIncidentRisk,
          webhookAllowlist: csv(d.webhookAllowlist),
          urlPolicy: { enabled: d.urlEnabled === '1', action: d.urlAction, blocklist: csv(d.urlBlocklist), allowlist: csv(d.urlAllowlist) },
        } });
        toast('Ayarlar kaydedildi', 'success'); boot();
      } catch (err) { toast(err.message, 'error'); }
    });
    root.appendChild(f);

    const exp = h('div', { class: 'card bg-base-100 shadow-sm mt-4' }, h('div', { class: 'card-body p-4 gap-3' },
      h('h3', { class: 'font-semibold' }, 'Dışa aktarım'),
      h('div', { class: 'flex flex-wrap gap-2' },
        ...[['contacts', 'Kişiler'], ['deals', 'Fırsatlar'], ['messages', 'Mesajlar'], ['activities', 'Görevler'], ['cases', 'Vakalar']].flatMap(([en, lbl]) => [
          h('button', { class: 'btn btn-sm', onclick: () => downloadExport(en, 'csv') }, `${lbl} CSV`),
          h('button', { class: 'btn btn-sm btn-ghost', onclick: () => downloadExport(en, 'json') }, `${lbl} JSON`),
        ]))));
    root.appendChild(exp);

    const data = h('div', { class: 'card bg-base-100 shadow-sm mt-4' }, h('div', { class: 'card-body p-4 gap-3' },
      h('h3', { class: 'font-semibold' }, 'Demo veri'),
      h('p', { class: 'text-sm text-base-content/70' }, 'Grafikleri ve otomasyonu denemek için örnek kişi, fırsat, mesaj ve kural ekler. Mevcut veri varsa dokunmaz.'),
      h('div', { class: 'flex gap-2' },
        h('button', { class: 'btn btn-sm', onclick: async () => { try { const r = await api('/api/seed', { method: 'POST', body: {} }); toast(r.seeded ? 'Demo veri eklendi' : 'Veri zaten var', r.seeded ? 'success' : 'info'); loadRoute(); } catch (e) { toast(e.message, 'error'); } } }, 'Demo veri ekle'),
        h('button', { class: 'btn btn-sm btn-ghost', onclick: () => { location.hash = '#/dashboard'; } }, 'Dashboard’a git'))));
    root.appendChild(data);
  }

  async function downloadExport(entity, format) {
    try {
      const res = await fetch(`/api/export?entity=${entity}&format=${format}`, { headers: { 'X-CRM-Token': token() } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: `${entity}.${format}` });
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ================= Global arama =================
  function initSearch() {
    const dlg = $('search-dialog');
    const input = $('search-input');
    const resEl = $('search-results');
    $('global-search-btn').addEventListener('click', () => { dlg.showModal(); input.focus(); });
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!$('app-view').hidden) { dlg.showModal(); input.focus(); } }
      if (e.key === 'Escape' && dlg.open) dlg.close();
    });
    let timer = null;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (!q) { resEl.replaceChildren(); return; }
      timer = setTimeout(async () => {
        try {
          const [c, co, m, d] = await Promise.all([
            api(`/api/contacts?q=${encodeURIComponent(q)}`),
            api(`/api/companies?q=${encodeURIComponent(q)}`),
            api(`/api/messages?q=${encodeURIComponent(q)}&limit=5`),
            api(`/api/deals?q=${encodeURIComponent(q)}`),
          ]);
          resEl.replaceChildren();
          const add = (label, items, render, go) => {
            if (!items.length) return;
            resEl.appendChild(h('div', { class: 'text-xs text-base-content/50 mt-2' }, label));
            items.slice(0, 5).forEach((it) => resEl.appendChild(h('button', { class: 'btn btn-ghost btn-sm justify-start w-full', onclick: () => { dlg.close(); go(it); } }, render(it))));
          };
          add('Kişiler', c.items || [], (x) => `👤 ${x.name} · ${x.phone || ''}`, (x) => { location.hash = `#/contacts/${x.id}`; });
          add('Şirketler', co.items || [], (x) => `🏢 ${x.name}`, () => { location.hash = '#/companies'; });
          add('Fırsatlar', d.items || [], (x) => `💰 ${x.title} · ${stageLabel(x.stage)}`, () => { location.hash = '#/deals'; });
          add('Mesajlar', m.items || [], (x) => `💬 ${x.chat}: ${String(x.text).slice(0, 50)}`, () => { location.hash = '#/inbox'; });
          if (!resEl.children.length) resEl.appendChild(h('div', { class: 'text-sm text-base-content/50 p-2' }, 'Sonuç yok.'));
        } catch (e) { /* yoksay */ }
      }, 250);
    });
  }

  // ================= Router =================
  const ROUTES = {
    dashboard: { title: 'Genel Bakış', view: viewDashboard },
    channels: { title: 'Kanal Merkezi', view: viewChannels },
    incidents: { title: 'Olaylar', view: viewIncidents },
    inbox: { title: 'Görüşmeler', view: viewInbox },
    contacts: { title: 'Kişiler', view: viewContacts },
    contact: { title: 'Kişi', view: viewContactDetail },
    companies: { title: 'Şirketler', view: viewCompanies },
    deals: { title: 'Fırsatlar', view: viewDeals },
    tasks: { title: 'Görevler', view: viewTasks },
    cases: { title: 'Vakalar', view: viewCases },
    templates: { title: 'Şablonlar', view: viewTemplates },
    automation: { title: 'Otomasyon', view: viewAutomation },
    dlp: { title: 'DLP', view: viewDlp },
    settings: { title: 'Ayarlar', view: viewSettings },
  };

  async function loadRoute() {
    if (!token()) return;
    destroyCharts();
    const hash = location.hash.replace(/^#\/?/, '') || 'dashboard';
    const [name, id] = hash.split('/');
    let key = name;
    let viewFn = null;
    if (name === 'contacts' && id) { key = 'contact'; viewFn = viewContactDetail; }
    else if (name === 'inbox') { viewFn = viewInbox; }
    else if (ROUTES[name]) { viewFn = ROUTES[name].view; }
    if (!viewFn) { location.hash = '#/dashboard'; return; }
    S.route = name === 'contacts' && id ? '/contacts' : `/${name}`;
    $('page-title').textContent = ROUTES[key] ? ROUTES[key].title : 'Tuvis CRM';
    document.querySelectorAll('#nav-menu a').forEach((a) => {
      const r = a.dataset.route;
      a.classList.toggle('active', r === name || (name === 'contacts' && id && r === 'contacts') || (name === 'inbox' && r === 'inbox'));
    });
    const root = $('main-content');
    root.replaceChildren(h('div', { class: 'flex justify-center p-10' }, h('span', { class: 'loading loading-spinner loading-lg' })));
    try {
      root.replaceChildren();
      if (name === 'contacts' && id) await viewFn(root, Number(id));
      else if (name === 'inbox') await viewFn(root, id ? Number(id) : 0);
      else await viewFn(root);
    } catch (e) {
      if (String(e.message) === 'unauthorized') return;
      root.replaceChildren(h('div', { class: 'alert alert-error' }, 'Hata: ' + e.message));
    }
    // sidebar kapat (mobil)
    const sb = $('sidebar-toggle'); if (sb) sb.checked = false;
  }

  async function refreshNavBadge() {
    try {
      const conv = await api('/api/conversations');
      const unread = (conv.items || []).reduce((s, c) => s + (c.unread || 0), 0);
      const b = $('nav-inbox-badge');
      if (unread > 0) { b.textContent = String(unread); b.hidden = false; } else b.hidden = true;
      const inc = await api('/api/incidents?status=open&limit=200');
      const openInc = (inc.items || []).length;
      const ib = $('nav-incidents-badge');
      if (openInc > 0) { ib.textContent = String(openInc); ib.hidden = false; } else ib.hidden = true;
    } catch (e) { /* yoksay */ }
  }

  async function healthLoop() {
    try {
      const hres = await fetch('/api/health');
      const ok = hres.ok;
      $('health-dot').className = `inline-block size-2 rounded-full ${ok ? 'bg-success' : 'bg-error'} mr-1`;
      $('health-text').textContent = ok ? 'API bağlı' : 'API erişilemiyor';
    } catch {
      $('health-dot').className = 'inline-block size-2 rounded-full bg-error mr-1';
      $('health-text').textContent = 'API erişilemiyor';
    }
  }

  async function boot() {
    try {
      await api('/api/auth/check');
      S.meta = await api('/api/meta');
      S.settings = await api('/api/settings');
      $('org-name').textContent = (S.settings && S.settings.company) || 'Tuvis CRM';
      $('login-view').hidden = true;
      $('app-view').hidden = false;
      await loadRoute();
      refreshNavBadge();
      healthLoop();
      setInterval(refreshNavBadge, 30000);
    } catch (e) {
      if (String(e.message) !== 'unauthorized') logout('Bağlantı kurulamadı: ' + e.message);
    }
  }

  // ---------- başlat ----------
  initThemes();
  initSearch();
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = $('login-token').value.trim();
    const err = $('login-error');
    if (!t) { err.textContent = 'Panel token boş olamaz.'; err.hidden = false; return; }
    sessionStorage.setItem(TOKEN_KEY, t);
    err.hidden = true;
    try {
      await api('/api/auth/check');
      await boot();
    } catch (e) {
      if (String(e.message) === 'unauthorized') {
        sessionStorage.removeItem(TOKEN_KEY);
        err.textContent = 'Token geçersiz. Doğru token sunucu konsolunda veya crm/data/.token dosyasındadır (./run.sh çıktısı).';
        err.hidden = false;
        $('login-token').select();
      } else {
        err.textContent = 'Sunucuya ulaşılamadı: ' + e.message;
        err.hidden = false;
      }
    }
  });
  $('logout-btn').addEventListener('click', () => logout());
  window.addEventListener('hashchange', loadRoute);
  if (token()) boot(); else logout();
})();
