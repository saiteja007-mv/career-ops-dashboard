/**
 * Career Ops Dashboard — Frontend App
 * Vanilla JS, no build step required.
 *
 * Views:  Dashboard | Pipeline | Pending URLs
 * Theme:  Light / Dark (persisted to localStorage)
 * Panel:  Slide-in report viewer (markdown rendered via marked.js)
 */

'use strict';

// ─── State ────────────────────────────────────────────────────────────────────

let allApplications = [];
let metrics = null;
let currentSort = { key: 'date', dir: 'desc' };
let currentView = 'dashboard';
let pendingLoaded = false;
let configLoaded = false;
let configData = null;
let contactsLoaded = false;
let contactStatuses = {};
let postedDates = {};
let contactsCache = null; // { generated_at, applications[] }
let reportFetchController = null;

const CONTACT_STATUSES = ['Not Started', 'Sent', 'Responded', 'No Response', 'Details Wrong', 'Skipped'];

// ─── Theme ────────────────────────────────────────────────────────────────────

(function initTheme() {
  const saved = localStorage.getItem('career-ops-theme');
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = saved || (prefersDark ? 'dark' : 'light');
  applyTheme(theme, false);
})();

function applyTheme(theme, save = true) {
  const html = document.documentElement;
  const sun  = document.getElementById('icon-sun');
  const moon = document.getElementById('icon-moon');
  html.className = theme;
  if (sun)  sun.style.display  = theme === 'dark'  ? 'block' : 'none';
  if (moon) moon.style.display = theme === 'light' ? 'block' : 'none';
  if (save) localStorage.setItem('career-ops-theme', theme);
}

document.getElementById('theme-toggle')?.addEventListener('click', () => {
  const isDark = document.documentElement.classList.contains('dark');
  applyTheme(isDark ? 'light' : 'dark');
});

// ─── Navigation ───────────────────────────────────────────────────────────────

document.querySelectorAll('.nav-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    const view = tab.dataset.view;
    switchView(view);
  });
});

function switchView(view) {
  currentView = view;

  // Tab active state
  document.querySelectorAll('.nav-tab').forEach((t) => {
    const isActive = t.dataset.view === view;
    t.classList.toggle('active', isActive);
    t.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });

  // View active state
  document.querySelectorAll('.view').forEach((v) => {
    v.classList.toggle('active', v.id === `view-${view}`);
  });

  // Lazy-load pending URLs
  if (view === 'pending' && !pendingLoaded) {
    loadPendingURLs();
  }
  // Lazy-load config
  if (view === 'config' && !configLoaded) {
    loadConfig();
  }
  // Lazy-load contacts
  if (view === 'contacts' && !contactsLoaded) {
    loadContacts();
  }
}

// Dashboard "view all" link
document.getElementById('view-all-btn')?.addEventListener('click', () => {
  switchView('pipeline');
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Format YYYY-MM-DD → Apr 1, 2026 */
function fmtDate(d) {
  if (!d) return '—';
  try {
    const [y, m, day] = d.split('-');
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return `${months[parseInt(m, 10) - 1]} ${parseInt(day, 10)}, ${y}`;
  } catch (_) {
    return d;
  }
}

/** Short date: Apr 1 */
function fmtDateShort(d) {
  if (!d) return '—';
  try {
    const [, m, day] = d.split('-');
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return `${months[parseInt(m, 10) - 1]} ${parseInt(day, 10)}`;
  } catch (_) {
    return d;
  }
}

/** Score → CSS class */
function scoreClass(score) {
  if (!score || score <= 0) return 'none';
  if (score >= 4.5) return 'high';
  if (score >= 4.0) return 'good';
  if (score >= 3.5) return 'mid';
  if (score >= 3.0) return 'low';
  return 'poor';
}

/** Sanitize class name (strip spaces/special chars) */
function statusCls(s) {
  if (!s) return '';
  // Remove anything that's not alpha and capitalize first letter
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/[^a-zA-Z]/g, '');
}

/** Escape HTML */
function esc(str) {
  return String(str ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

/** Status badge HTML — clickable for status change */
function badgeHtml(status, number) {
  const cls = statusCls(status);
  if (number != null) {
    return `<span class="status-badge ${cls} status-editable"
      data-number="${number}" data-status="${esc(status)}">${esc(status)}</span>`;
  }
  return `<span class="status-badge ${cls}">${esc(status)}</span>`;
}

const ALL_STATUSES = ['Evaluated','Applied','Responded','Interview','Offer','Rejected','Discarded','SKIP'];

/** Outreach status badge (clickable dropdown, per appNumber) */
function outreachBadgeHtml(number) {
  const status = contactStatuses[String(number)] || 'Not Started';
  const cls = 'outreach-' + status.toLowerCase().replace(/\s+/g, '-');
  return `<span class="outreach-badge ${cls} outreach-editable"
    data-number="${esc(number)}" data-outreach="${esc(status)}">${esc(status)}</span>`;
}

function attachOutreachEditHandlers(container) {
  container.querySelectorAll('.outreach-editable').forEach((badge) => {
    badge.addEventListener('click', (e) => {
      e.stopPropagation();
      document.querySelector('.status-dropdown')?.remove();

      const current = badge.dataset.outreach;
      const number = parseInt(badge.dataset.number, 10);
      const rect = badge.getBoundingClientRect();

      const dropdown = document.createElement('div');
      dropdown.className = 'status-dropdown';
      dropdown.style.top  = (rect.bottom + window.scrollY + 4) + 'px';
      dropdown.style.left = rect.left + 'px';

      dropdown.innerHTML = CONTACT_STATUSES.map((s) => {
        const scls = 'outreach-' + s.toLowerCase().replace(/\s+/g, '-');
        const sel = s === current ? ' selected' : '';
        return `<button class="status-dropdown-item ${scls}${sel}" data-value="${esc(s)}">${esc(s)}</button>`;
      }).join('');

      document.body.appendChild(dropdown);

      const closeDropdown = (ev) => {
        if (!dropdown.contains(ev.target) && ev.target !== badge) {
          dropdown.remove();
          document.removeEventListener('click', closeDropdown, true);
        }
      };
      setTimeout(() => document.addEventListener('click', closeDropdown, true), 0);

      dropdown.querySelectorAll('.status-dropdown-item').forEach((item) => {
        item.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const newStatus = item.dataset.value;
          dropdown.remove();
          document.removeEventListener('click', closeDropdown, true);
          if (newStatus === current) return;

          badge.textContent = '⏳';
          try {
            const r = await fetch('/api/contact-status', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ number, status: newStatus }),
            });
            const data = await r.json();
            if (!r.ok) { alert('Failed: ' + (data.error || r.status)); badge.textContent = current; return; }
            contactStatuses[String(number)] = newStatus;
            applyFiltersAndRender();
          } catch (err) {
            alert('Error: ' + err.message);
            badge.textContent = current;
          }
        });
      });
    });
  });
}

/** Row click guard helper — also exclude outreach editable from opening reports */


/** Attach status-edit click handlers (call after rendering a table) */
function attachStatusEditHandlers(container) {
  container.querySelectorAll('.status-editable').forEach((badge) => {
    badge.addEventListener('click', (e) => {
      e.stopPropagation();
      // Remove any existing dropdown
      document.querySelector('.status-dropdown')?.remove();

      const current = badge.dataset.status;
      const number = parseInt(badge.dataset.number, 10);
      const rect = badge.getBoundingClientRect();

      const dropdown = document.createElement('div');
      dropdown.className = 'status-dropdown';
      dropdown.style.top  = (rect.bottom + window.scrollY + 4) + 'px';
      dropdown.style.left = rect.left + 'px';

      dropdown.innerHTML = ALL_STATUSES.map((s) => {
        const cls = statusCls(s);
        const sel = s === current ? ' selected' : '';
        return `<button class="status-dropdown-item ${cls}${sel}" data-value="${esc(s)}">${esc(s)}</button>`;
      }).join('');

      document.body.appendChild(dropdown);

      // Close on outside click
      const closeDropdown = (ev) => {
        if (!dropdown.contains(ev.target) && ev.target !== badge) {
          dropdown.remove();
          document.removeEventListener('click', closeDropdown, true);
        }
      };
      setTimeout(() => document.addEventListener('click', closeDropdown, true), 0);

      // Handle selection
      dropdown.querySelectorAll('.status-dropdown-item').forEach((item) => {
        item.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const newStatus = item.dataset.value;
          dropdown.remove();
          document.removeEventListener('click', closeDropdown, true);
          if (newStatus === current) return;

          badge.textContent = '⏳';
          try {
            const r = await fetch('/api/update-status', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ number, status: newStatus }),
            });
            const data = await r.json();
            if (!r.ok) { alert('Failed: ' + (data.error || r.status)); badge.textContent = current; return; }

            // Update local data and re-render
            const app = allApplications.find((a) => a.number === number);
            if (app) app.status = newStatus;
            renderAll();
          } catch (err) {
            alert('Error updating status: ' + err.message);
            badge.textContent = current;
          }
        });
      });
    });
  });
}

/** Score pill HTML */
function scorePillHtml(app) {
  if (!app.score || app.score <= 0) return '<span class="score-pill none">—</span>';
  return `<span class="score-pill ${scoreClass(app.score)}">${esc(app.scoreRaw)}</span>`;
}

/** PDF cell: "View PDF" + folder button + outreach button */
function pdfHtml(app) {
  const outreachBtn = `<button class="outreach-btn" type="button"
      data-app-number="${app.number}"
      data-company="${esc(app.company)}"
      data-role="${esc(app.role)}"
      aria-label="View outreach contacts for ${esc(app.company)}"
      title="View contacts + messages">💬</button>`;

  if (!app.hasPDF) return `<span class="pdf-actions"><span style="color:var(--text-3)">—</span>${outreachBtn}</span>`;

  return `<span class="pdf-actions">
    <button class="pdf-btn" type="button"
      data-report-path="${esc(app.reportPath || '')}"
      aria-label="View PDF for ${esc(app.company)}">View PDF</button>
    <button class="pdf-loc-btn" type="button"
      data-report-path="${esc(app.reportPath || '')}"
      aria-label="Open PDF folder for ${esc(app.company)}"
      title="Open PDF location in Explorer">📁</button>
    ${outreachBtn}
  </span>`;
}

/** Outreach button click → open slide-in panel with contacts for that app */
function attachOutreachBtnHandlers(tbody) {
  tbody.querySelectorAll('.outreach-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const number = parseInt(btn.dataset.appNumber, 10);
      const company = btn.dataset.company;
      const role = btn.dataset.role;
      openOutreachPanel(number, company, role);
    });
  });
}

function openOutreachPanel(appNumber, company, role) {
  const overlay = document.getElementById('outreach-overlay');
  const panel = document.getElementById('outreach-panel');
  const titleEl = document.getElementById('outreach-panel-title');
  const subEl = document.getElementById('outreach-panel-subtitle');
  const body = document.getElementById('outreach-panel-body');
  if (!overlay || !panel || !body) return;

  titleEl.textContent = `${company} — Contacts`;
  subEl.textContent = role;
  body.innerHTML = '<div class="report-loading">Loading contacts…</div>';

  overlay.classList.add('open');
  panel.focus();

  // Find the app in the cached contacts
  const apps = (contactsCache && contactsCache.applications) || [];
  const appEntry = apps.find((a) => Number(a.appNumber) === Number(appNumber));

  if (!appEntry || !appEntry.contacts || appEntry.contacts.length === 0) {
    body.innerHTML = `
      <div class="contacts-empty" style="padding:32px 16px">
        <div class="contacts-empty-icon">📇</div>
        <h3>No contacts for this role yet</h3>
        <p>Run <code>/career-ops contacto</code> with args <code>${esc(String(appNumber))}</code> to generate contacts for this specific application.</p>
      </div>`;
    return;
  }

  body.innerHTML = `<div class="contacts-list" style="padding:16px 0">
    ${appEntry.contacts.map((c, idx) => renderContactCard(appNumber, c, idx)).join('')}
  </div>`;
  attachContactsHandlers(body);
}

function closeOutreachPanel() {
  document.getElementById('outreach-overlay')?.classList.remove('open');
}

document.getElementById('close-outreach')?.addEventListener('click', closeOutreachPanel);
document.getElementById('outreach-overlay')?.addEventListener('click', (e) => {
  if (e.target === e.currentTarget) closeOutreachPanel();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeOutreachPanel();
});

// ─── Data loading ─────────────────────────────────────────────────────────────

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  return res.json();
}

/** Re-fetch data from server and re-render all views (used after mutations). */
async function renderAll() {
  await loadAll();
}

async function loadAll() {
  try {
    const [appsData, metricsData, contactStatusData, postedDateData, contactsData] = await Promise.all([
      fetchJSON('/api/applications'),
      fetchJSON('/api/metrics'),
      fetchJSON('/api/contact-statuses').catch(() => ({ statuses: {} })),
      fetchJSON('/api/posted-dates').catch(() => ({ dates: {} })),
      fetchJSON('/api/contacts').catch(() => ({ applications: [] })),
    ]);

    allApplications = appsData.applications || [];
    metrics = metricsData.metrics || {};
    contactStatuses = contactStatusData.statuses || {};
    postedDates = postedDateData.dates || {};
    contactsCache = contactsData;

    // Show demo badge
    if (appsData.demo) {
      const badge = document.getElementById('demo-badge');
      if (badge) badge.style.display = 'inline-block';
    }

    renderDashboard();
    renderPipeline();
  } catch (err) {
    console.error('Failed to load data:', err);
    showError('Could not reach the Career Ops server. Is it running?');
  }
}

function showError(msg) {
  document.getElementById('dashboard-subtitle').textContent = msg;
  ['recent-tbody', 'pipeline-tbody'].forEach((id) => {
    const el = document.getElementById(id);
  });
  // Recent table has 6 columns, pipeline table has 7 — update each separately
  const recentTbody = document.getElementById('recent-tbody');
  if (recentTbody) recentTbody.innerHTML = `<tr><td colspan="6" class="table-empty">
    <div class="pipeline-empty-icon">⚠️</div>
    <div class="pipeline-empty-text">${esc(msg)}</div>
  </td></tr>`;
  const pipelineTbody = document.getElementById('pipeline-tbody');
  if (pipelineTbody) pipelineTbody.innerHTML = `<tr><td colspan="7" class="table-empty">
    <div class="pipeline-empty-icon">⚠️</div>
    <div class="pipeline-empty-text">${esc(msg)}</div>
  </td></tr>`;
}

// ─── Dashboard ────────────────────────────────────────────────────────────────

function renderDashboard() {
  if (!metrics) return;

  // Subtitle
  const subtitle = document.getElementById('dashboard-subtitle');
  const n = allApplications.length;
  subtitle.textContent = `Tracking ${n} application${n !== 1 ? 's' : ''} across your job search.`;

  // Stats
  setText('stat-total',       metrics.total);
  setText('stat-applied',     metrics.applied);
  setText('stat-interviews',  metrics.interviews);
  setText('stat-offers',      metrics.offers);
  setText('stat-avg',         metrics.avgScore ? `${metrics.avgScore}/5` : '—');
  setText('stat-top-score',   metrics.topScore ? `top: ${metrics.topScore}/5` : 'top: —');
  setText('stat-pdf',         metrics.withPDF);
  setText('stat-actionable',  `≥4.0: ${metrics.actionable}`);

  // Rates
  setText('rate-response',    `${metrics.responseRate}%`);
  setText('rate-interview',   `${metrics.interviewRate}%`);
  setText('rate-offer',       `${metrics.offerRate}%`);

  // Status chart
  renderStatusChart();

  // Score chart
  renderScoreChart();

  // Recent (last 10, sorted by date desc)
  const recent = [...allApplications]
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .slice(0, 10);
  renderRecentTable(recent);
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val ?? '—';
}

function renderStatusChart() {
  const container = document.getElementById('status-chart');
  if (!container || !metrics) return;

  const STATUS_ORDER = ['Evaluated','Applied','Responded','Interview','Offer','Rejected','Discarded','SKIP'];
  const byStatus = metrics.byStatus || {};
  const total = metrics.total || 1;

  const rows = STATUS_ORDER
    .filter((s) => byStatus[s] > 0)
    .map((s) => ({ label: s, count: byStatus[s], pct: Math.round((byStatus[s] / total) * 100) }));

  if (rows.length === 0) {
    container.innerHTML = '<p style="color:var(--text-3);font-size:14px">No data</p>';
    return;
  }

  const max = Math.max(...rows.map((r) => r.count), 1);
  container.innerHTML = rows.map((r) => {
    const fillPct = Math.max((r.count / max) * 100, 2);
    const cls = `s-${r.label.toLowerCase()}`;
    return `
      <div class="bar-row">
        <span class="bar-label">${esc(r.label)}</span>
        <div class="bar-track" role="progressbar" aria-valuenow="${r.count}" aria-valuemax="${max}">
          <div class="bar-fill ${cls}" style="width:${fillPct}%"></div>
        </div>
        <span class="bar-count">${r.count}</span>
      </div>`;
  }).join('');
}

function renderScoreChart() {
  const container = document.getElementById('score-chart');
  if (!container || !metrics) return;

  const buckets = metrics.scoreBuckets || [];
  if (buckets.every((b) => b.count === 0)) {
    container.innerHTML = '<p style="color:var(--text-3);font-size:14px">No scored applications yet</p>';
    return;
  }

  const max = Math.max(...buckets.map((b) => b.count), 1);
  const SCORE_CLS = ['score-high','score-good','score-mid','score-low','score-poor'];
  container.innerHTML = buckets.map((b, i) => {
    const fillPct = b.count > 0 ? Math.max((b.count / max) * 100, 2) : 0;
    return `
      <div class="bar-row">
        <span class="bar-label">${esc(b.label)}</span>
        <div class="bar-track" role="progressbar" aria-valuenow="${b.count}" aria-valuemax="${max}">
          <div class="bar-fill ${SCORE_CLS[i]}" style="width:${fillPct}%"></div>
        </div>
        <span class="bar-count">${b.count}</span>
      </div>`;
  }).join('');
}

function renderRecentTable(apps) {
  const tbody = document.getElementById('recent-tbody');
  if (!tbody) return;

  if (apps.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6">
      <div class="pipeline-empty">
        <div class="pipeline-empty-icon">📋</div>
        <div class="pipeline-empty-text">No applications yet. Start scanning job portals!</div>
      </div>
    </td></tr>`;
    return;
  }

  tbody.innerHTML = apps.map((a) => `
    <tr data-app="${esc(JSON.stringify({number:a.number,company:a.company,role:a.role,status:a.status,score:a.score,scoreRaw:a.scoreRaw,hasPDF:a.hasPDF,reportPath:a.reportPath}))}"
        tabindex="0" role="button" aria-label="View ${esc(a.company)} evaluation">
      <td class="td-date">${esc(a.number)}</td>
      <td class="td-company">${esc(a.company)}</td>
      <td class="td-role">${esc(a.role)}</td>
      <td>${scorePillHtml(a)}</td>
      <td>${badgeHtml(a.status, a.number)}</td>
      <td class="td-date">${fmtDateShort(a.date)}</td>
    </tr>`).join('');

  attachRowClickHandlers(tbody);
  attachStatusEditHandlers(tbody);
}

// ─── Pipeline ─────────────────────────────────────────────────────────────────

let filteredApps = [];

function renderPipeline() {
  applyFiltersAndRender();

  // Footer
  const footer = document.getElementById('pipeline-footer');
  if (footer) footer.style.display = 'flex';
}

function applyFiltersAndRender() {
  const search   = (document.getElementById('pipeline-search')?.value || '').toLowerCase().trim();
  const status   = document.getElementById('status-filter')?.value || '';
  const scoreMin = parseFloat(document.getElementById('score-filter')?.value || '0') || 0;

  let apps = [...allApplications];

  // Search
  if (search) {
    apps = apps.filter((a) =>
      a.company.toLowerCase().includes(search) ||
      a.role.toLowerCase().includes(search) ||
      (a.notes || '').toLowerCase().includes(search)
    );
  }

  // Status
  if (status) {
    apps = apps.filter((a) => a.status === status);
  }

  // Score
  if (scoreMin > 0) {
    apps = apps.filter((a) => a.score >= scoreMin);
  }

  // Sort — always driven by currentSort state (column clicks or dropdown)
  apps.sort((a, b) => {
    let aVal, bVal;
    switch (currentSort.key) {
      case 'date':    aVal = a.date    || ''; bVal = b.date    || ''; break;
      case 'number':  aVal = a.number;        bVal = b.number;        break;
      case 'company': aVal = a.company;       bVal = b.company;       break;
      case 'role':    aVal = a.role;          bVal = b.role;          break;
      case 'score':   aVal = a.score;         bVal = b.score;         break;
      case 'status':  aVal = a.status;        bVal = b.status;        break;
      case 'posted':  aVal = postedDates[String(a.number)] || ''; bVal = postedDates[String(b.number)] || ''; break;
      case 'outreach':aVal = contactStatuses[String(a.number)] || 'Not Started'; bVal = contactStatuses[String(b.number)] || 'Not Started'; break;
      default: return 0;
    }
    const cmp = typeof aVal === 'string' ? aVal.localeCompare(bVal) : (aVal - bVal);
    return currentSort.dir === 'desc' ? -cmp : cmp;
  });

  filteredApps = apps;

  // Result count
  const countEl = document.getElementById('result-count');
  if (countEl) countEl.textContent = `${apps.length} job${apps.length !== 1 ? 's' : ''}`;

  renderPipelineTable(apps);

  // Footer text
  const withReport = apps.filter((a) => a.reportPath).length;
  setText('pipeline-count-text', `${apps.length} application${apps.length !== 1 ? 's' : ''}`);
  setText('pipeline-has-report-text', `${withReport} with report`);
}

function renderPipelineTable(apps) {
  const tbody = document.getElementById('pipeline-tbody');
  if (!tbody) return;

  if (apps.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9">
      <div class="pipeline-empty">
        <div class="pipeline-empty-icon">🔍</div>
        <div class="pipeline-empty-text">No applications match your filters.</div>
      </div>
    </td></tr>`;
    return;
  }

  tbody.innerHTML = apps.map((a) => `
    <tr data-report-path="${esc(a.reportPath || '')}"
        data-company="${esc(a.company)}"
        data-role="${esc(a.role)}"
        data-status="${esc(a.status)}"
        data-score-raw="${esc(a.scoreRaw)}"
        tabindex="0" role="button" aria-label="Open ${esc(a.company)} evaluation report">
      <td class="td-date">${esc(a.number)}</td>
      <td class="td-date">${fmtDateShort(a.date)}</td>
      <td class="td-company">${esc(a.company)}</td>
      <td class="td-role">${esc(a.role)}</td>
      <td>${scorePillHtml(a)}</td>
      <td>${postedDateHtml(a.number)}</td>
      <td>${badgeHtml(a.status, a.number)}</td>
      <td>${outreachBadgeHtml(a.number)}</td>
      <td class="td-pdf">${pdfHtml(a)}</td>
    </tr>`).join('');

  attachRowClickHandlers(tbody);
  attachPdfBtnHandlers(tbody);
  attachStatusEditHandlers(tbody);
  attachOutreachEditHandlers(tbody);
  attachPostedDateHandlers(tbody);
  attachOutreachBtnHandlers(tbody);
}

/** Posted-date cell — click to edit inline */
function postedDateHtml(number) {
  const val = postedDates[String(number)] || '';
  const label = val || '—';
  return `<span class="posted-date-cell" data-number="${number}">${esc(label)}</span>`;
}

function attachPostedDateHandlers(tbody) {
  tbody.querySelectorAll('.posted-date-cell').forEach((cell) => {
    cell.addEventListener('click', (e) => {
      e.stopPropagation();
      const number = parseInt(cell.dataset.number, 10);
      const current = postedDates[String(number)] || '';
      const input = document.createElement('input');
      input.type = 'date';
      input.value = current;
      input.className = 'posted-date-input';
      cell.replaceWith(input);
      input.focus();
      const save = async () => {
        const v = input.value;
        try {
          const r = await fetch('/api/posted-date', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ number, date: v }),
          });
          if (!r.ok) { const d = await r.json(); alert('Failed: ' + (d.error || r.status)); }
          if (v) postedDates[String(number)] = v; else delete postedDates[String(number)];
        } catch (err) {
          alert('Error: ' + err.message);
        }
        applyFiltersAndRender();
      };
      input.addEventListener('blur', save);
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') input.blur();
        if (ev.key === 'Escape') applyFiltersAndRender();
      });
    });
  });
}

// Wire up filter controls
['pipeline-search', 'status-filter', 'score-filter'].forEach((id) => {
  document.getElementById(id)?.addEventListener('input', applyFiltersAndRender);
  document.getElementById(id)?.addEventListener('change', applyFiltersAndRender);
});

// Sort dropdown — syncs with currentSort
document.getElementById('sort-select')?.addEventListener('change', (e) => {
  currentSort = parseSortDropdown(e.target.value);
  updateSortIcons();
  applyFiltersAndRender();
});

/** Map dropdown value → { key, dir } */
function parseSortDropdown(val) {
  switch (val) {
    case 'date-asc':   return { key: 'date',    dir: 'asc' };
    case 'score-desc': return { key: 'score',   dir: 'desc' };
    case 'score-asc':  return { key: 'score',   dir: 'asc' };
    case 'company':    return { key: 'company', dir: 'asc' };
    case 'status':     return { key: 'status',  dir: 'asc' };
    default:           return { key: 'date',    dir: 'desc' }; // date-desc
  }
}

/** Column header click → toggle sort on that column. */
function handleColumnSort(key) {
  if (currentSort.key === key) {
    currentSort = { key, dir: currentSort.dir === 'desc' ? 'asc' : 'desc' };
  } else {
    currentSort = { key, dir: 'desc' };
  }
  // Sync the dropdown to the nearest equivalent (best-effort)
  const select = document.getElementById('sort-select');
  if (select) {
    const mapping = { 'date-desc': 'date-desc', 'date-asc': 'date-asc',
      'score-desc': 'score-desc', 'score-asc': 'score-asc',
      'company-asc': 'company', 'status-asc': 'status' };
    select.value = mapping[`${currentSort.key}-${currentSort.dir}`] || 'date-desc';
  }
  updateSortIcons();
  applyFiltersAndRender();
}

/** Refresh the ↕/↑/↓ icons on every sortable column header. */
function updateSortIcons() {
  document.querySelectorAll('thead th[data-sort]').forEach((th) => {
    const icon = th.querySelector('.sort-icon');
    if (!icon) return;
    if (th.dataset.sort === currentSort.key) {
      icon.textContent = currentSort.dir === 'desc' ? '↓' : '↑';
    } else {
      icon.textContent = '↕';
    }
  });
}

// Attach column header click handlers once the DOM is ready.
document.querySelectorAll('thead th[data-sort]').forEach((th) => {
  th.style.cursor = 'pointer';
  th.addEventListener('click', () => handleColumnSort(th.dataset.sort));
});

/** PDF button click — stop propagation (don't open report) then open PDF viewer. */
function attachPdfBtnHandlers(tbody) {
  tbody.querySelectorAll('.pdf-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openPDF(btn.dataset.reportPath);
    });
  });

  tbody.querySelectorAll('.pdf-loc-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      e.preventDefault();

      const reportPath = btn.dataset.reportPath;
      if (!reportPath) { alert('No report path on this button.'); return; }

      const orig = btn.textContent;
      btn.textContent = '⏳';
      btn.disabled = true;

      try {
        const r = await fetch(`/api/pdf-path?report=${encodeURIComponent(reportPath)}`);
        const data = await r.json();
        if (!data.pdfPath) {
          alert('PDF not found for this report.');
          btn.textContent = orig;
          btn.disabled = false;
          return;
        }
        const loc = await fetch(`/api/open-pdf-location?path=${encodeURIComponent(data.pdfPath)}`);
        const locData = await loc.json();
        if (!loc.ok) {
          alert('Could not open folder: ' + (locData.error || loc.status));
          btn.textContent = orig;
          btn.disabled = false;
          return;
        }
        btn.textContent = '✅';
        setTimeout(() => { btn.textContent = orig; btn.disabled = false; }, 1500);
      } catch (err) {
        alert('Error: ' + err.message);
        btn.textContent = orig;
        btn.disabled = false;
      }
    });
  });
}

// ─── Row click → Report panel ─────────────────────────────────────────────────

function attachRowClickHandlers(tbody) {
  tbody.querySelectorAll('tr[data-report-path], tr[data-app]').forEach((row) => {
    const open = () => openReport(row);
    row.addEventListener('click', (e) => {
      // Don't open report when clicking PDF buttons
      if (e.target.closest('.pdf-btn, .pdf-loc-btn, .status-editable, .outreach-editable, .outreach-btn, .posted-date-cell, .posted-date-input')) return;
      open();
    });
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
  });
}

function openReport(row) {
  const overlay = document.getElementById('modal-overlay');
  const panel   = document.getElementById('report-panel');

  // Extract data
  let company, role, status, scoreRaw, reportPath;

  if (row.dataset.app) {
    // Recent table row (inline JSON)
    try {
      const d = JSON.parse(row.dataset.app);
      company    = d.company;
      role       = d.role;
      status     = d.status;
      scoreRaw   = d.scoreRaw;
      reportPath = d.reportPath;
    } catch (_) {}
  } else {
    company    = row.dataset.company;
    role       = row.dataset.role;
    status     = row.dataset.status;
    scoreRaw   = row.dataset.scoreRaw;
    reportPath = row.dataset.reportPath;
  }

  // Header
  document.getElementById('report-company').textContent = company || '—';
  document.getElementById('report-role').textContent    = role || '';
  const metaEl = document.getElementById('report-meta');
  if (metaEl) {
    metaEl.innerHTML = [
      status   ? badgeHtml(status) : '',
      scoreRaw ? `<span class="score-pill ${scoreClass(parseFloat(scoreRaw))}">${esc(scoreRaw)}</span>` : '',
    ].filter(Boolean).join('');
  }

  // Show overlay
  overlay.classList.add('open');
  document.body.style.overflow = 'hidden';
  panel.focus();

  // Fetch and render report
  const bodyEl = document.getElementById('report-body');
  if (!reportPath) {
    bodyEl.innerHTML = `
      <div class="report-no-path">
        <div class="report-no-path-icon">📄</div>
        <div class="report-no-path-text">
          No evaluation report file linked for this application.
        </div>
      </div>`;
    return;
  }

  bodyEl.innerHTML = '<div class="report-loading">Loading evaluation report…</div>';

  // Cancel any in-flight report fetch before starting a new one
  if (reportFetchController) reportFetchController.abort();
  reportFetchController = new AbortController();

  fetch(`/api/report?path=${encodeURIComponent(reportPath)}`, {
    signal: reportFetchController.signal,
  })
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then(({ content }) => {
      let html;
      if (typeof marked !== 'undefined') {
        const raw = marked.parse(content);
        // Sanitize with DOMPurify when available to prevent XSS from
        // report content that may include HTML copied from job postings.
        html = typeof DOMPurify !== 'undefined'
          ? DOMPurify.sanitize(raw, { USE_PROFILES: { html: true } })
          : raw;
      } else {
        html = `<pre>${esc(content)}</pre>`;
      }
      bodyEl.innerHTML = `<div class="markdown-body">${html}</div>`;
    })
    .catch((err) => {
      if (err.name === 'AbortError') return; // Superseded by a newer request — ignore
      bodyEl.innerHTML = `
        <div class="report-no-path">
          <div class="report-no-path-icon">⚠️</div>
          <div class="report-no-path-text">Could not load report: ${esc(err.message)}</div>
        </div>`;
    });
}

function closeReport() {
  const overlay = document.getElementById('modal-overlay');
  overlay.classList.remove('open');
  document.body.style.overflow = '';
}

document.getElementById('close-report')?.addEventListener('click', closeReport);

document.getElementById('modal-overlay')?.addEventListener('click', (e) => {
  // Close when clicking the backdrop (not the panel itself)
  if (e.target === e.currentTarget) closeReport();
});

// ─── PDF viewer ───────────────────────────────────────────────────────────────

async function openPDF(reportPath) {
  const overlay  = document.getElementById('pdf-overlay');
  const iframe   = document.getElementById('pdf-iframe');
  const titleEl  = document.getElementById('pdf-panel-title');
  const errorEl  = document.getElementById('pdf-panel-error');
  if (!overlay || !iframe) return;

  // Reset state
  iframe.src = '';
  if (errorEl) errorEl.style.display = 'none';
  if (titleEl) titleEl.textContent = 'Loading PDF…';

  overlay.classList.add('open');
  document.body.style.overflow = 'hidden';
  document.getElementById('pdf-panel')?.focus();

  if (!reportPath) {
    if (titleEl) titleEl.textContent = 'PDF';
    if (errorEl) {
      errorEl.textContent = 'No report linked — PDF path unavailable.';
      errorEl.style.display = 'block';
    }
    return;
  }

  try {
    const data = await fetchJSON(`/api/pdf-path?report=${encodeURIComponent(reportPath)}`);
    if (data.pdfPath) {
      const filename = data.pdfPath.split('/').pop();
      if (titleEl) titleEl.textContent = filename;
      iframe.src = `/api/pdf?path=${encodeURIComponent(data.pdfPath)}`;
    } else {
      if (titleEl) titleEl.textContent = 'PDF';
      if (errorEl) {
        errorEl.textContent = 'PDF path not found in report. The report may not have a PDF attached yet.';
        errorEl.style.display = 'block';
      }
    }
  } catch (err) {
    if (titleEl) titleEl.textContent = 'PDF';
    if (errorEl) {
      errorEl.textContent = `Could not load PDF: ${esc(err.message)}`;
      errorEl.style.display = 'block';
    }
  }
}

function closePDF() {
  const overlay = document.getElementById('pdf-overlay');
  if (overlay) overlay.classList.remove('open');
  const iframe = document.getElementById('pdf-iframe');
  if (iframe) iframe.src = ''; // Stop any in-progress download
  document.body.style.overflow = '';
}

document.getElementById('close-pdf')?.addEventListener('click', closePDF);

document.getElementById('pdf-overlay')?.addEventListener('click', (e) => {
  if (e.target === e.currentTarget) closePDF();
});

// Escape closes whichever overlay is open (report takes priority if both open)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (document.getElementById('pdf-overlay')?.classList.contains('open')) {
      closePDF();
    } else {
      closeReport();
    }
  }
});

// ─── Pending URLs ─────────────────────────────────────────────────────────────

async function loadPendingURLs() {
  // pendingLoaded is set to true only on success so a failed request can be retried
  const container = document.getElementById('pending-content');
  if (!container) return;

  try {
    const data = await fetchJSON('/api/pipeline');
    pendingLoaded = true; // Only mark loaded once the fetch succeeds
    const urls = data.urls || [];

    if (urls.length === 0) {
      container.innerHTML = `
        <div class="pipeline-urls">
          <div class="pipeline-empty">
            <div class="pipeline-empty-icon">✅</div>
            <div class="pipeline-empty-text">
              ${data.demo
                ? 'No pipeline.md found. Run <code>npm run scan</code> to populate it.'
                : 'Pipeline is empty — all URLs have been evaluated!'}
            </div>
          </div>
        </div>`;
      return;
    }

    container.innerHTML = `
      <div class="pipeline-header">
        <span style="font-size:14px;color:var(--text-3)">${urls.length} pending URL${urls.length !== 1 ? 's' : ''}</span>
      </div>
      <div class="pipeline-urls">
        ${urls.map((url, i) => `
          <div class="pipeline-url-row">
            <div class="pipeline-url-num">${i + 1}</div>
            <a href="${esc(url)}" class="pipeline-url-link" target="_blank"
               rel="noopener noreferrer" title="${esc(url)}">${esc(url)}</a>
          </div>`).join('')}
      </div>`;
  } catch (err) {
    container.innerHTML = `
      <div class="pipeline-empty">
        <div class="pipeline-empty-icon">⚠️</div>
        <div class="pipeline-empty-text">Failed to load pipeline: ${esc(err.message)}</div>
      </div>`;
  }
}

// ─── Config Page ──────────────────────────────────────────────────────────────

async function loadConfig() {
  try {
    const data = await fetchJSON('/api/config');
    configData = data.config || {};
    configLoaded = true;
    renderConfig();
  } catch (err) {
    console.error('Failed to load config:', err);
    document.getElementById('tags-positive').innerHTML = '<p style="color:var(--text-3)">Failed to load config.</p>';
  }
}

function renderConfig() {
  const tf = configData.title_filter || {};
  renderTags('tags-positive', 'input-positive', tf.positive || []);
  renderTags('tags-negative', 'input-negative', tf.negative || []);
  renderQueries(configData.search_queries || []);
  renderCompanies(configData.tracked_companies || []);
  wireConfigSave();
}

// ── Tag-based keyword editor ─────────────────────────────────────────────────

function renderTags(containerId, inputId, keywords) {
  const container = document.getElementById(containerId);
  const input = document.getElementById(inputId);
  if (!container || !input) return;

  function draw() {
    container.innerHTML = keywords.map((kw, i) =>
      `<span class="tag">${esc(kw)}<button type="button" class="tag-remove" data-idx="${i}" aria-label="Remove ${esc(kw)}">&times;</button></span>`
    ).join('');
    container.querySelectorAll('.tag-remove').forEach((btn) => {
      btn.addEventListener('click', () => {
        keywords.splice(parseInt(btn.dataset.idx, 10), 1);
        draw();
        markDirty();
      });
    });
  }

  input.onkeydown = (e) => {
    if (e.key === 'Enter' && input.value.trim()) {
      e.preventDefault();
      const val = input.value.trim();
      if (!keywords.includes(val)) keywords.push(val);
      input.value = '';
      draw();
      markDirty();
    }
  };

  draw();
}

// ── Search Queries table ─────────────────────────────────────────────────────

function renderQueries(queries) {
  const tbody = document.getElementById('queries-tbody');
  if (!tbody) return;

  function draw() {
    tbody.innerHTML = queries.map((q, i) => `
      <tr>
        <td><input type="checkbox" class="config-toggle" data-idx="${i}" ${q.enabled !== false ? 'checked' : ''} /></td>
        <td><input type="text" class="config-input config-input-name" value="${esc(q.name || '')}" data-idx="${i}" data-field="name" /></td>
        <td><input type="text" class="config-input config-input-query" value="${esc(q.query || '')}" data-idx="${i}" data-field="query" /></td>
        <td><button type="button" class="config-remove-btn" data-idx="${i}" title="Remove">&times;</button></td>
      </tr>
    `).join('');

    tbody.querySelectorAll('.config-toggle').forEach((cb) => {
      cb.addEventListener('change', () => {
        queries[parseInt(cb.dataset.idx, 10)].enabled = cb.checked;
        markDirty();
      });
    });
    tbody.querySelectorAll('.config-input').forEach((inp) => {
      inp.addEventListener('change', () => {
        queries[parseInt(inp.dataset.idx, 10)][inp.dataset.field] = inp.value;
        markDirty();
      });
    });
    tbody.querySelectorAll('.config-remove-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        queries.splice(parseInt(btn.dataset.idx, 10), 1);
        draw();
        markDirty();
      });
    });
  }

  document.getElementById('add-query-btn')?.addEventListener('click', () => {
    queries.push({ name: 'New Query', query: 'site:linkedin.com/jobs "Data Analyst"', enabled: true });
    draw();
    markDirty();
    // Scroll to new row
    tbody.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  draw();
}

// ── Tracked Companies table ──────────────────────────────────────────────────

function renderCompanies(companies) {
  const tbody = document.getElementById('companies-tbody');
  if (!tbody) return;

  function draw() {
    tbody.innerHTML = companies.map((c, i) => `
      <tr>
        <td><input type="checkbox" class="config-toggle" data-idx="${i}" ${c.enabled !== false ? 'checked' : ''} /></td>
        <td><input type="text" class="config-input config-input-name" value="${esc(c.name || '')}" data-idx="${i}" data-field="name" /></td>
        <td><input type="text" class="config-input config-input-url" value="${esc(c.careers_url || '')}" data-idx="${i}" data-field="careers_url" /></td>
        <td><input type="text" class="config-input config-input-notes" value="${esc(c.notes || '')}" data-idx="${i}" data-field="notes" /></td>
        <td><button type="button" class="config-remove-btn" data-idx="${i}" title="Remove">&times;</button></td>
      </tr>
    `).join('');

    tbody.querySelectorAll('.config-toggle').forEach((cb) => {
      cb.addEventListener('change', () => {
        companies[parseInt(cb.dataset.idx, 10)].enabled = cb.checked;
        markDirty();
      });
    });
    tbody.querySelectorAll('.config-input').forEach((inp) => {
      inp.addEventListener('change', () => {
        companies[parseInt(inp.dataset.idx, 10)][inp.dataset.field] = inp.value;
        markDirty();
      });
    });
    tbody.querySelectorAll('.config-remove-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        companies.splice(parseInt(btn.dataset.idx, 10), 1);
        draw();
        markDirty();
      });
    });
  }

  document.getElementById('add-company-btn')?.addEventListener('click', () => {
    companies.push({ name: 'New Company', careers_url: '', enabled: true, scan_method: 'websearch', scan_query: '', notes: '' });
    draw();
    markDirty();
    tbody.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  draw();
}

// ── Save logic ───────────────────────────────────────────────────────────────

let configDirty = false;

function markDirty() {
  configDirty = true;
  const status = document.getElementById('config-save-status');
  if (status) { status.textContent = 'Unsaved changes'; status.className = 'config-save-status dirty'; }
  const btn = document.getElementById('config-save-btn');
  if (btn) btn.disabled = false;
}

function wireConfigSave() {
  const btn = document.getElementById('config-save-btn');
  if (!btn) return;

  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Saving...';
    const status = document.getElementById('config-save-status');

    try {
      // Gather current state from DOM + in-memory arrays
      const tf = configData.title_filter || {};
      const config = {
        title_filter: {
          positive: tf.positive || [],
          negative: tf.negative || [],
          seniority_boost: tf.seniority_boost || [],
        },
        search_queries: configData.search_queries || [],
        tracked_companies: configData.tracked_companies || [],
      };

      const r = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || r.status);

      configDirty = false;
      if (status) { status.textContent = 'Saved ✓'; status.className = 'config-save-status saved'; }
      btn.textContent = 'Save Configuration';
    } catch (err) {
      if (status) { status.textContent = 'Error: ' + err.message; status.className = 'config-save-status error'; }
      btn.textContent = 'Save Configuration';
      btn.disabled = false;
    }
  });
}

// ─── Contacts Page ────────────────────────────────────────────────────────────

async function loadContacts() {
  const container = document.getElementById('contacts-content');
  if (!container) return;

  try {
    const data = await fetchJSON('/api/contacts');
    contactsLoaded = true;
    renderContacts(data, container);
  } catch (err) {
    console.error('Failed to load contacts:', err);
    container.innerHTML = `<p style="color:var(--text-3)">Failed to load contacts: ${esc(err.message)}</p>`;
  }
}

function renderContacts(data, container) {
  const apps = data.applications || [];

  if (apps.length === 0) {
    container.innerHTML = `
      <div class="contacts-empty">
        <div class="contacts-empty-icon">📇</div>
        <h3>No contacts yet</h3>
        <p>Run <code>/career-ops contacto</code> in your terminal to generate contacts and pre-drafted messages for your applied jobs.</p>
      </div>`;
    return;
  }

  const generatedInfo = data.generated_at
    ? `<p class="contacts-generated">Generated on ${esc(data.generated_at)}. ${apps.length} application${apps.length !== 1 ? 's' : ''} with contacts.</p>`
    : '';

  container.innerHTML = generatedInfo + apps.map((app) => renderAppContacts(app)).join('');
  attachContactsHandlers(container);
}

function renderAppContacts(app) {
  const contacts = app.contacts || [];
  const hasContacts = contacts.length > 0;
  const countBadge = hasContacts
    ? `<span class="contacts-count">${contacts.length} contact${contacts.length !== 1 ? 's' : ''}</span>`
    : '';
  const body = hasContacts
    ? `<div class="contacts-list">${contacts.map((c, idx) => renderContactCard(app.appNumber, c, idx)).join('')}</div>`
    : '<p class="contacts-none">No contacts found for this role yet.</p>';

  // Default state: collapsed (class "collapsed" on card)
  return `
    <div class="contacts-app-card collapsed" data-app-num="${esc(app.appNumber)}">
      <button type="button" class="contacts-app-header" aria-expanded="false">
        <span class="contacts-app-chevron" aria-hidden="true">▸</span>
        <span class="contacts-app-title">
          <span class="contacts-app-num">#${esc(app.appNumber)}</span>
          <span class="contacts-app-company">${esc(app.company)}</span>
          <span class="contacts-app-role">— ${esc(app.role)}</span>
        </span>
        ${countBadge}
      </button>
      <div class="contacts-app-body">${body}</div>
    </div>`;
}

function renderContactCard(appNum, c, idx) {
  const cid = `c-${appNum}-${idx}`;
  const msgs = c.messages || {};
  const typeBadge = c.type ? `<span class="contact-type contact-type-${esc(c.type)}">${esc(c.type.replace('_', ' '))}</span>` : '';

  const linkedinLink = c.linkedin
    ? `<a class="contact-link" href="${esc(c.linkedin)}" target="_blank" rel="noopener"
         title="Open LinkedIn profile">🔗 LinkedIn</a>`
    : '';
  const emailLink = c.email
    ? `<a class="contact-link" href="mailto:${esc(c.email)}" title="Send email">✉ ${esc(c.email)}</a>`
    : '';

  // Message cards
  const msgCards = [];
  if (msgs.linkedinConnect) {
    msgCards.push(messageCard(`${cid}-connect`, 'LinkedIn Connection Request', msgs.linkedinConnect, 'connect'));
  }
  if (msgs.linkedinInmail) {
    msgCards.push(messageCard(`${cid}-inmail`, 'LinkedIn Message (InMail)', msgs.linkedinInmail, 'inmail'));
  }
  if (msgs.emailSubject || msgs.emailBody) {
    const full = `Subject: ${msgs.emailSubject || ''}\n\n${msgs.emailBody || ''}`;
    msgCards.push(messageCard(`${cid}-email`, 'Email Draft', full, 'email'));
  }

  return `
    <div class="contact-card">
      <div class="contact-header">
        <div>
          <div class="contact-name">${esc(c.name || 'Unknown')}</div>
          <div class="contact-title">${esc(c.title || '')}</div>
        </div>
        <div class="contact-meta">${typeBadge}</div>
      </div>
      <div class="contact-links">${linkedinLink}${emailLink}</div>
      ${msgCards.length > 0
        ? `<div class="contact-messages">${msgCards.join('')}</div>`
        : '<p class="contacts-none">No messages drafted.</p>'}
    </div>`;
}

function messageCard(id, label, text, kind) {
  return `
    <div class="message-card" data-kind="${esc(kind)}">
      <div class="message-card-header">
        <span class="message-card-label">${esc(label)}</span>
        <span class="message-card-count">${text.length} chars</span>
        <button type="button" class="copy-btn" data-copy-target="${esc(id)}">Copy</button>
      </div>
      <pre class="message-card-body" id="${esc(id)}">${esc(text)}</pre>
    </div>`;
}

function attachContactsHandlers(container) {
  // Collapse/expand per app card
  container.querySelectorAll('.contacts-app-header').forEach((header) => {
    header.addEventListener('click', () => {
      const card = header.closest('.contacts-app-card');
      if (!card) return;
      const isCollapsed = card.classList.toggle('collapsed');
      header.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
    });
  });

  container.querySelectorAll('.copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = document.getElementById(btn.dataset.copyTarget);
      if (!target) return;
      const text = target.textContent;
      try {
        await navigator.clipboard.writeText(text);
        const orig = btn.textContent;
        btn.textContent = '✓ Copied';
        btn.classList.add('copied');
        setTimeout(() => { btn.textContent = orig; btn.classList.remove('copied'); }, 1500);
      } catch {
        // Fallback: select the text
        const range = document.createRange();
        range.selectNode(target);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
        btn.textContent = '✓ Selected';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
      }
    });
  });
}

// ─── Boot ─────────────────────────────────────────────────────────────────────

loadAll();
