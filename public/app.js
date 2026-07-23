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
let outreachLogLoaded = false;
let outreachEvents = [];
let outreachDraftsToday = 0;
let contactStatuses = {};
let postedDates = {};
let appliedDates = {};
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
  // Lazy-load outreach log
  if (view === 'outreach-log' && !outreachLogLoaded) {
    loadOutreachLog();
  }
  // Lazy-load Nb applications
  if (view === 'nb' && !nbLoaded) {
    loadNbApplications();
  }
  // Lazy-load Tsenta applications
  if (view === 'tsenta' && !tsentaLoaded) {
    loadTsentaApplications();
  }
}

// ─── Nb (consultancy) applications ────────────────────────────────────────────
let nbLoaded = false;
let nbAll = [];
let nbDailyCounts = {};
let nbDailyCountsNb = {};
let nbDailyCountsMine = {};
let nbDailyCountsTsenta = {};
let nbFilter = 'active';
let nbSearchQuery = '';

async function loadNbApplications() {
  try {
    const res = await fetch('/api/nb-applications', { cache: 'no-store' });
    const data = await res.json();
    nbAll = Array.isArray(data.apps) ? data.apps : [];
    nbDailyCounts = data.dailyCounts || {};
    nbDailyCountsNb = data.dailyCountsNb || {};
    nbDailyCountsMine = data.dailyCountsMine || {};
    nbDailyCountsTsenta = data.dailyCountsTsenta || {};
    nbLoaded = true;
    renderNbSummary(data.summary || {});
    renderNbTable();
    renderNbSynced(data.lastSync);
  } catch (err) {
    const tbody = document.getElementById('nb-tbody');
    if (tbody) tbody.innerHTML = `<tr><td colspan="6" class="table-empty">Failed to load: ${esc(err.message || err)}</td></tr>`;
  }
}

function relativeTime(iso) {
  if (!iso) return 'never';
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  const min = Math.round(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.round(hr / 24);
  return `${d}d ago`;
}

function renderNbSynced(lastSync) {
  const el = document.getElementById('nb-synced');
  if (el) el.textContent = lastSync ? `Synced ${relativeTime(lastSync)}` : '';
}

const nbRefreshBtn = document.getElementById('nb-refresh-btn');
function nbSetSyncedText(t) { const el = document.getElementById('nb-synced'); if (el) el.textContent = t; }

async function nbLiveRefresh() {
  if (!nbRefreshBtn) return;
  nbRefreshBtn.classList.add('spinning');
  nbRefreshBtn.disabled = true;
  try {
    const r = await fetch('/api/nb-refresh', { method: 'POST' });
    const j = await r.json();
    if (!j.ok) { nbSetSyncedText('Refresh unavailable'); await loadNbApplications(); return; }

    // Poll status until the watcher reports done (or timeout ~60s)
    nbSetSyncedText('Pulling from Gmail…');
    const startSync = (await (await fetch('/api/nb-sync-status')).json()).lastSync;
    let done = false;
    for (let i = 0; i < 30; i++) {
      await new Promise(res => setTimeout(res, 2000));
      const s = await (await fetch('/api/nb-sync-status', { cache: 'no-store' })).json();
      if (!s.watcherUp) { nbSetSyncedText('Watcher offline — showing last data'); break; }
      // Completed when not pending, state idle/done, and records mtime advanced
      if (!s.pending && s.status && (s.status.state === 'idle' || s.status.state === 'done') && s.lastSync && s.lastSync !== startSync) {
        done = true; break;
      }
      if (s.status && s.status.state === 'error') { nbSetSyncedText('Sync error — see log'); break; }
    }
    await loadNbApplications();
    if (done) nbSetSyncedText('Synced just now');
  } catch (e) {
    nbSetSyncedText('Refresh failed');
    await loadNbApplications();
  } finally {
    setTimeout(() => { nbRefreshBtn.classList.remove('spinning'); nbRefreshBtn.disabled = false; }, 400);
  }
}
if (nbRefreshBtn) nbRefreshBtn.addEventListener('click', nbLiveRefresh);

function renderNbSummary(s) {
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v || 0); };
  // Hero cards — combined (mine + Nb) where it makes sense
  const totalCombined = (s.total || 0) + (s.total_mine || 0);
  set('nb-hero-total',     totalCombined);
  set('nb-hero-today',     s.today_raw != null ? s.today_raw : s.today);
  set('nb-hero-active',    s.active);
  set('nb-hero-rejected',  s.Rejected);
  const totalSub = document.getElementById('nb-hero-total-sub');
  if (totalSub) totalSub.textContent = `${s.total_mine || 0} by me · ${s.total || 0} by Nb`;
  const todaySub = document.getElementById('nb-hero-today-sub');
  if (todaySub) {
    todaySub.textContent = `${s.today_mine || 0} mine · ${s.today_nb || 0} Nb`;
  }
  const rejSub = document.getElementById('nb-hero-rejected-sub');
  if (rejSub && s.total) {
    const pct = Math.round((s.Rejected / s.total) * 100);
    rejSub.textContent = `${pct}% of total`;
  }
  // Build calendar from app dates
  renderNbCalendar();
  renderNbTrend();
}

// ─── Nb submission trend (stacked area) ───────────────────────────────────────
let nbTrendRange = '30d';

function nbTrendDays(range) {
  const today = new Date();
  let n;
  if (range === 'week') n = 7;
  else if (range === 'year') n = 365;
  else n = 30;
  const days = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

function renderNbTrend() {
  const host = document.getElementById('nb-trend-chart');
  if (!host) return;
  const days = nbTrendDays(nbTrendRange);
  const series = days.map(iso => ({
    iso,
    mine: nbDailyCountsMine[iso] || 0,
    nb: nbDailyCountsNb[iso] || 0,
    tsenta: nbDailyCountsTsenta[iso] || 0,
  }));
  // Overlaid (NOT stacked): each series plotted on its own absolute value,
  // all measured from the zero baseline. Scale to the largest series' max.
  const maxVal = Math.max(1, ...series.map(s => Math.max(s.mine, s.nb, s.tsenta)));

  // SVG geometry
  const W = 720, H = 240;
  const padL = 36, padR = 16, padT = 16, padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const n = series.length;
  const xAt = i => padL + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const yAt = v => padT + plotH - (v / maxVal) * plotH;
  const maxTotal = maxVal; // for the Y gridline labels below

  // Absolute lines from baseline: Nb = 0..nb, Mine = 0..mine, Tsenta = 0..tsenta
  const nbPts   = series.map((s, i) => [xAt(i), yAt(s.nb)]);
  const minePts = series.map((s, i) => [xAt(i), yAt(s.mine)]);
  const tsentaPts = series.map((s, i) => [xAt(i), yAt(s.tsenta)]);
  const baseline = series.map((s, i) => [xAt(i), yAt(0)]);

  // Smooth path via Catmull-Rom → cubic bezier (monotone-ish, no overshoot past 0)
  const toPath = pts => {
    if (pts.length === 0) return '';
    if (pts.length < 3) return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const t = 0.5; // smoothing tension
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] || p2;
      const c1x = p1[0] + (p2[0] - p0[0]) / 6 * t * 2;
      const c1y = p1[1] + (p2[1] - p0[1]) / 6 * t * 2;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6 * t * 2;
      const c2y = p2[1] - (p3[1] - p1[1]) / 6 * t * 2;
      d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
    }
    return d;
  };
  // Area = smooth top line, then straight down to baseline and back along the bottom
  const areaPath = (top, bot) => {
    if (top.length === 0) return '';
    const b = bot.slice().reverse();
    return toPath(top)
      + ` L${b[0][0].toFixed(1)},${b[0][1].toFixed(1)}`
      + b.slice(1).map(p => ` L${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('')
      + ' Z';
  };

  // All areas drop to the zero baseline; Nb drawn first (behind), Mine on top
  const nbArea   = areaPath(nbPts, baseline);
  const mineArea = areaPath(minePts, baseline);
  const totPts   = minePts; // tooltip dot for "mine" series rides the mine line

  // Y gridlines (4 ticks)
  const ticks = 4;
  let gridLines = '', yLabels = '';
  for (let t = 0; t <= ticks; t++) {
    const v = Math.round((maxTotal / ticks) * t);
    const y = yAt(v);
    gridLines += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" class="nb-trend-grid"/>`;
    yLabels += `<text x="${padL - 6}" y="${(y + 3).toFixed(1)}" class="nb-trend-ylabel">${v}</text>`;
  }

  // X labels — show ~6 evenly spaced
  let xLabels = '';
  const step = Math.max(1, Math.ceil(n / 6));
  for (let i = 0; i < n; i += step) {
    const x = xAt(i);
    const [, mo, da] = series[i].iso.split('-');
    const lbl = `${parseInt(mo,10)}/${parseInt(da,10)}`;
    xLabels += `<text x="${x.toFixed(1)}" y="${H - 12}" class="nb-trend-xlabel">${lbl}</text>`;
  }
  // Always show last day
  if ((n - 1) % step !== 0 && n > 1) {
    const [, mo, da] = series[n-1].iso.split('-');
    xLabels += `<text x="${xAt(n-1).toFixed(1)}" y="${H - 12}" class="nb-trend-xlabel">${parseInt(mo,10)}/${parseInt(da,10)}</text>`;
  }

  // Dots + invisible hover targets (JS tooltip wired after render)
  let dots = '', hovers = '';
  const showDots = n <= 45; // hide individual dots on dense (year) view
  series.forEach((s, i) => {
    if (showDots) {
      dots += `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(s.nb).toFixed(1)}" r="2.5" class="nb-trend-pt-nb"/>`;
      dots += `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(s.mine).toFixed(1)}" r="2.5" class="nb-trend-pt-mine"/>`;
      dots += `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(s.tsenta).toFixed(1)}" r="2.5" class="nb-trend-pt-tsenta"/>`;
    }
    const band = n <= 1 ? plotW : plotW / n;
    hovers += `<rect class="nb-trend-hit" x="${(xAt(i) - band/2).toFixed(1)}" y="${padT}" width="${band.toFixed(1)}" height="${plotH}" fill="transparent" data-i="${i}"/>`;
  });
  // Hover guideline (hidden by default)
  const guide = `<line id="nb-trend-guide" x1="0" y1="${padT}" x2="0" y2="${padT+plotH}" class="nb-trend-guideline" style="display:none"/>`;

  const singlePoint = n === 1;
  let single = '';
  if (singlePoint) {
    const s = series[0];
    single = `<text x="${(padL+plotW/2).toFixed(1)}" y="${padT + 20}" class="nb-trend-single">${s.mine + s.nb + s.tsenta} total · ${s.mine} me · ${s.nb} Nb · ${s.tsenta} Tsenta</text>`;
  }

  host.innerHTML = `
    <div class="nb-trend-wrap">
      <svg viewBox="0 0 ${W} ${H}" class="nb-trend-svg" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Submission trend">
        ${gridLines}
        ${yLabels}
        <path d="${nbArea}" class="nb-trend-area-nb"/>
        <path d="${mineArea}" class="nb-trend-area-mine"/>
        <path d="${toPath(nbPts)}" class="nb-trend-line-nb"/>
        <path d="${toPath(totPts)}" class="nb-trend-line-mine"/>
        <path d="${toPath(tsentaPts)}" class="nb-trend-line-tsenta"/>
        ${guide}
        ${dots}
        ${xLabels}
        ${single}
        ${hovers}
      </svg>
      <div class="nb-trend-tip" id="nb-trend-tip" style="display:none"></div>
    </div>`;

  // Interactive tooltip
  const svg = host.querySelector('.nb-trend-svg');
  const tip = host.querySelector('#nb-trend-tip');
  const guideEl = host.querySelector('#nb-trend-guide');
  const wrap = host.querySelector('.nb-trend-wrap');

  function showTip(i, clientX, clientY) {
    const s = series[i];
    if (!s) return;
    const total = s.mine + s.nb + s.tsenta;
    tip.innerHTML = `
      <div class="nb-trend-tip-date">${fmtDate(s.iso)}</div>
      <div class="nb-trend-tip-row"><span class="nb-trend-tip-k"><span class="nb-trend-dot nb-trend-dot-mine"></span>Me</span><b>${s.mine}</b></div>
      <div class="nb-trend-tip-row"><span class="nb-trend-tip-k"><span class="nb-trend-dot nb-trend-dot-nb"></span>Nb</span><b>${s.nb}</b></div>
      <div class="nb-trend-tip-row"><span class="nb-trend-tip-k"><span class="nb-trend-dot nb-trend-dot-tsenta"></span>Tsenta</span><b>${s.tsenta}</b></div>
      <div class="nb-trend-tip-total">Total <b>${total}</b></div>`;
    tip.style.display = 'block';
    // Position relative to wrap
    const wrapRect = wrap.getBoundingClientRect();
    let x = clientX - wrapRect.left + 12;
    let y = clientY - wrapRect.top + 12;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    if (x + tw > wrapRect.width) x = clientX - wrapRect.left - tw - 12;
    if (y + th > wrapRect.height) y = wrapRect.height - th - 4;
    if (y < 0) y = 4;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
    // Guideline at the data x
    if (guideEl) {
      const gx = xAt(i);
      guideEl.setAttribute('x1', gx);
      guideEl.setAttribute('x2', gx);
      guideEl.style.display = 'block';
    }
  }
  function hideTip() {
    tip.style.display = 'none';
    if (guideEl) guideEl.style.display = 'none';
  }

  svg.querySelectorAll('.nb-trend-hit').forEach(rect => {
    const i = parseInt(rect.dataset.i, 10);
    rect.addEventListener('mousemove', (e) => showTip(i, e.clientX, e.clientY));
    rect.addEventListener('mouseenter', (e) => showTip(i, e.clientX, e.clientY));
    rect.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      showTip(i, t.clientX, t.clientY);
    }, { passive: true });
  });
  svg.addEventListener('mouseleave', hideTip);
  wrap.addEventListener('touchend', () => setTimeout(hideTip, 2500));
}

document.querySelectorAll('.nb-trend-filter').forEach(btn => {
  btn.addEventListener('click', () => {
    nbTrendRange = btn.dataset.range;
    document.querySelectorAll('.nb-trend-filter').forEach(b => b.classList.toggle('active', b === btn));
    renderNbTrend();
  });
});

// ─── Nb calendar (submissions per day) ────────────────────────────────────────
let nbCalMonth = null; // { y, m } 0-indexed month

function nbHeatLevel(n, max) {
  if (!n) return 0;
  if (max <= 1) return n ? 4 : 0;
  const pct = n / max;
  if (pct >= 0.75) return 4;
  if (pct >= 0.50) return 3;
  if (pct >= 0.25) return 2;
  return 1;
}

function renderNbCalendar() {
  const grid = document.getElementById('nb-cal-grid');
  const title = document.getElementById('nb-cal-title');
  if (!grid || !title) return;

  // Default to current month
  if (!nbCalMonth) {
    const now = new Date();
    nbCalMonth = { y: now.getFullYear(), m: now.getMonth() };
  }
  const { y, m } = nbCalMonth;

  const counts = nbDailyCounts;
  const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  title.textContent = `${monthNames[m]} ${y}`;

  // Determine max for this month for the heat scale
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  let maxInMonth = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const dayAll = (counts[iso] || 0) + (nbDailyCountsTsenta[iso] || 0);
    if (dayAll > maxInMonth) maxInMonth = dayAll;
  }

  const todayISO = new Date().toISOString().slice(0,10);
  const firstWeekday = new Date(y, m, 1).getDay(); // 0=Sun
  const cells = [];

  // Leading blanks
  for (let i = 0; i < firstWeekday; i++) cells.push('<div class="nb-cal-cell nb-cal-blank"></div>');

  // Day cells
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const nNb = nbDailyCountsNb[iso] || 0;
    const nMine = nbDailyCountsMine[iso] || 0;
    const nTsenta = nbDailyCountsTsenta[iso] || 0;
    const n = (counts[iso] || 0) + nTsenta;
    const lvl = nbHeatLevel(n, maxInMonth);
    const isToday = iso === todayISO;
    cells.push(`
      <div class="nb-cal-cell nb-cal-l${lvl}${isToday ? ' nb-cal-today' : ''}" data-iso="${iso}" data-nb="${nNb}" data-mine="${nMine}" data-tsenta="${nTsenta}" title="${iso}: ${nMine} mine + ${nNb} Nb + ${nTsenta} Tsenta = ${n} total">
        <span class="nb-cal-day">${d}</span>
        <span class="nb-cal-count">${n || ''}</span>
      </div>`);
  }

  grid.innerHTML = cells.join('');

  // Click handler → popover with breakdown
  grid.querySelectorAll('.nb-cal-cell[data-iso]').forEach(cell => {
    cell.addEventListener('click', (e) => {
      const iso = cell.dataset.iso;
      const nb = parseInt(cell.dataset.nb, 10) || 0;
      const mine = parseInt(cell.dataset.mine, 10) || 0;
      const tsenta = parseInt(cell.dataset.tsenta, 10) || 0;
      showNbCalDetail(cell, iso, mine, nb, tsenta);
    });
  });
}

function showNbCalDetail(anchor, iso, mine, nb, tsenta = 0) {
  // Remove existing popover
  document.querySelectorAll('.nb-cal-popover').forEach(p => p.remove());
  const total = mine + nb + tsenta;
  const pop = document.createElement('div');
  pop.className = 'nb-cal-popover';
  pop.innerHTML = `
    <button class="nb-cal-pop-close" aria-label="Close">×</button>
    <div class="nb-cal-pop-date">${fmtDate(iso)}</div>
    <div class="nb-cal-pop-total">${total} application${total===1?'':'s'}</div>
    <div class="nb-cal-pop-split">
      <div class="nb-cal-pop-row">
        <span class="nb-cal-pop-label">By me</span>
        <span class="nb-cal-pop-num nb-cal-pop-mine">${mine}</span>
      </div>
      <div class="nb-cal-pop-row">
        <span class="nb-cal-pop-label">By Nb</span>
        <span class="nb-cal-pop-num nb-cal-pop-nb">${nb}</span>
      </div>
      <div class="nb-cal-pop-row">
        <span class="nb-cal-pop-label">By Tsenta</span>
        <span class="nb-cal-pop-num nb-cal-pop-tsenta">${tsenta}</span>
      </div>
    </div>
  `;
  document.body.appendChild(pop);
  // Position near the anchor cell
  const rect = anchor.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  let top = rect.bottom + window.scrollY + 6;
  let left = rect.left + window.scrollX + rect.width / 2 - popRect.width / 2;
  // Keep on-screen
  const margin = 8;
  if (left < margin) left = margin;
  if (left + popRect.width > window.innerWidth - margin) left = window.innerWidth - popRect.width - margin;
  pop.style.top = top + 'px';
  pop.style.left = left + 'px';
  pop.querySelector('.nb-cal-pop-close').addEventListener('click', () => pop.remove());
  // Dismiss on outside click
  setTimeout(() => {
    const handler = (ev) => {
      if (!pop.contains(ev.target) && ev.target !== anchor) {
        pop.remove();
        document.removeEventListener('click', handler);
      }
    };
    document.addEventListener('click', handler);
  }, 0);
}

document.getElementById('nb-cal-prev')?.addEventListener('click', () => {
  if (!nbCalMonth) return;
  nbCalMonth = nbCalMonth.m === 0
    ? { y: nbCalMonth.y - 1, m: 11 }
    : { y: nbCalMonth.y, m: nbCalMonth.m - 1 };
  renderNbCalendar();
});
document.getElementById('nb-cal-next')?.addEventListener('click', () => {
  if (!nbCalMonth) return;
  nbCalMonth = nbCalMonth.m === 11
    ? { y: nbCalMonth.y + 1, m: 0 }
    : { y: nbCalMonth.y, m: nbCalMonth.m + 1 };
  renderNbCalendar();
});

function nbStatusBadge(status) {
  const map = {
    Interview:    'nb-st-interview',
    Assessment:   'nb-st-assessment',
    Availability: 'nb-st-availability',
    Waitlisted:   'nb-st-waitlisted',
    Submitted:    'nb-st-pending',
    Applied:      'nb-st-pending',
    Rejected:     'nb-st-rejected',
  };
  const cls = map[status] || 'nb-st-other';
  return `<span class="nb-status ${cls}">${esc(status || '—')}</span>`;
}

function renderNbTable() {
  const tbody = document.getElementById('nb-tbody');
  const footer = document.getElementById('nb-footer');
  if (!tbody) return;

  const q = nbSearchQuery.trim().toLowerCase();
  let rows = nbAll.slice();
  if (nbFilter === 'active') rows = rows.filter(r => r.status !== 'Rejected');
  else if (nbFilter === 'rejected') rows = rows.filter(r => r.status === 'Rejected');
  if (q) rows = rows.filter(r =>
    (r.company || '').toLowerCase().includes(q) ||
    (r.role || '').toLowerCase().includes(q) ||
    (r.last_subject || '').toLowerCase().includes(q));

  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="table-empty">No applications match.</td></tr>`;
    if (footer) footer.style.display = 'none';
    return;
  }

  tbody.innerHTML = rows.map(r => {
    const role = r.role && r.role !== '(unknown)' ? esc(r.role) : '<span class="nb-dim">—</span>';
    const linkHtml = r.job_url
      ? ` <a class="nb-jd-link" href="${esc(r.job_url)}" target="_blank" rel="noopener" title="Open job posting">↗</a>`
      : '';
    return `
    <tr>
      <td>${fmtDateShort(r.last_event)}</td>
      <td>${nbStatusBadge(r.status)}</td>
      <td>${esc(r.company || '—')}</td>
      <td>${role}${linkHtml}</td>
      <td class="num">${r.events || 1}</td>
      <td>${fmtDateShort(r.applied_date)}</td>
    </tr>`;
  }).join('');

  if (footer) {
    footer.style.display = '';
    footer.textContent = `${rows.length} of ${nbAll.length} applications`;
  }
}

document.querySelectorAll('.nb-filter').forEach(btn => {
  btn.addEventListener('click', () => {
    nbFilter = btn.dataset.nbFilter;
    document.querySelectorAll('.nb-filter').forEach(b => b.classList.toggle('active', b === btn));
    renderNbTable();
  });
});
document.getElementById('nb-search')?.addEventListener('input', (e) => {
  nbSearchQuery = e.target.value;
  renderNbTable();
});

// ─── Tsenta applications (read-only mirror) ──────────────────────────────────
let tsentaLoaded = false;

async function loadTsentaApplications() {
  const tbody = document.getElementById('tsenta-tbody');
  try {
    const res = await fetch('/api/tsenta-applications', { cache: 'no-store' });
    const data = await res.json();
    tsentaLoaded = true;

    const s = data.summary || {};
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v || 0); };
    set('tsenta-stat-total', s.total);
    set('tsenta-stat-submitted', s.submitted);
    set('tsenta-stat-failed', s.failed);
    set('tsenta-stat-optimized', s.optimized);
    set('tsenta-stat-today', s.today);

    renderTsentaCredits(data.credits);

    if (!tbody) return;
    const apps = Array.isArray(data.apps) ? data.apps : [];
    if (!apps.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="table-empty">No applications yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = apps.map(a => {
      const link = a.url
        ? `<a class="nb-jd-link" href="${esc(a.url)}" target="_blank" rel="noopener" title="Open job posting">↗</a>`
        : '<span class="nb-dim">—</span>';
      return `
      <tr>
        <td>${esc(a.company || '—')}</td>
        <td>${esc(a.title || '—')}</td>
        <td>${esc(a.atsType || '—')}</td>
        <td>${nbStatusBadge(a.status)}</td>
        <td>${a.optimized ? '✓' : '✗'}</td>
        <td>${a.appliedAt ? esc(a.appliedAt.slice(0, 10)) : '—'}</td>
        <td>${link}</td>
      </tr>`;
    }).join('');
  } catch (err) {
    if (tbody) tbody.innerHTML = `<tr><td colspan="7" class="table-empty">Failed to load: ${esc(err.message || err)}</td></tr>`;
  }
}

/** Render the monthly credit budget + daily-pace goal in the Tsenta view. */
function renderTsentaCredits(c) {
  const wrap = document.getElementById('tsenta-credits');
  if (!wrap) return;
  if (!c) { wrap.hidden = true; return; }
  wrap.hidden = false;

  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  const fmt = (n) => Number(n || 0).toLocaleString();

  set('tc-remaining', fmt(c.remaining));
  set('tc-used', fmt(c.used));
  set('tc-limit', fmt(c.limit));
  set('tc-days', c.daysRemaining != null ? c.daysRemaining : '—');
  set('tc-target', c.perDayTarget != null ? c.perDayTarget : '—');
  set('tc-today', c.todayCount != null ? c.todayCount : 0);

  // Cycle line: "started Jul 13, 2026 · renews Aug 13, 2026"
  const startIso = c.cycleStart ? c.cycleStart.slice(0, 10) : null;
  const endIso   = c.cycleEnd ? c.cycleEnd.slice(0, 10) : null;
  const renewIso = endIso ? isoAddDays(endIso, 1) : null;
  set('tc-cycle', (startIso && renewIso)
    ? `Started ${fmtDate(startIso)} · renews ${fmtDate(renewIso)}`
    : '—');

  // Usage bar (used / limit)
  const pct = c.limit ? Math.min(100, Math.round((c.used / c.limit) * 100)) : 0;
  const fill = document.getElementById('tc-bar-fill');
  if (fill) fill.style.width = pct + '%';
  set('tc-bar-left', `${fmt(c.used)} used`);
  set('tc-bar-right', `${fmt(c.remaining)} left · ${100 - pct}%`);

  // Daily goal pill — met when today's submissions ≥ the pace needed to use all credits
  const pill = document.getElementById('tc-goal-pill');
  if (pill) {
    if (c.goalMet == null || c.perDayTarget == null) {
      pill.textContent = '—';
      pill.className = 'tc-goal-pill';
    } else if (c.goalMet) {
      pill.textContent = `✓ Daily goal met · ${c.todayCount}/${c.perDayTarget}`;
      pill.className = 'tc-goal-pill met';
    } else {
      const gap = Math.max(0, c.perDayTarget - (c.todayCount || 0));
      pill.textContent = `${c.todayCount || 0}/${c.perDayTarget} today · ${gap} to go`;
      pill.className = 'tc-goal-pill miss';
    }
  }

  set('tc-updated', c.updated
    ? `Balance as of ${fmtDate(c.updated.slice(0, 10))}`
    : '');
}

/** Add n days to a YYYY-MM-DD string (UTC), return YYYY-MM-DD. */
function isoAddDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Refresh just the credit card: re-read the mirrored balance file + recompute pace/goal server-side.
const tcRefreshBtn = document.getElementById('tc-refresh-btn');
async function refreshTsentaCredits() {
  if (!tcRefreshBtn) return;
  tcRefreshBtn.classList.add('spinning');
  tcRefreshBtn.disabled = true;
  try {
    const res = await fetch('/api/tsenta-applications', { cache: 'no-store' });
    const data = await res.json();
    renderTsentaCredits(data.credits);
  } catch (_) {
    /* keep last-known values on a failed refresh */
  } finally {
    setTimeout(() => { tcRefreshBtn.classList.remove('spinning'); tcRefreshBtn.disabled = false; }, 400);
  }
}
if (tcRefreshBtn) tcRefreshBtn.addEventListener('click', refreshTsentaCredits);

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
            // Re-fetch Nb data so the "mine" calendar/counts reflect the change
            // immediately (status edits feed the nb cross-reference server-side).
            loadNbApplications();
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

/** PDF cell: "View PDF" + folder button + outreach button + delete button */
function pdfHtml(app) {
  const outreachBtn = `<button class="outreach-btn" type="button"
      data-app-number="${app.number}"
      data-company="${esc(app.company)}"
      data-role="${esc(app.role)}"
      aria-label="View outreach contacts for ${esc(app.company)}"
      title="View contacts + messages">💬</button>`;

  const deleteBtn = `<button class="delete-btn" type="button"
      data-app-number="${app.number}"
      data-company="${esc(app.company)}"
      data-role="${esc(app.role)}"
      aria-label="Delete ${esc(app.company)} ${esc(app.role)}"
      title="Delete this application (cannot be undone)">🗑</button>`;

  if (!app.hasPDF) return `<span class="pdf-actions"><span style="color:var(--text-3)">—</span>${outreachBtn}${deleteBtn}</span>`;

  return `<span class="pdf-actions">
    <button class="pdf-btn" type="button"
      data-report-path="${esc(app.reportPath || '')}"
      aria-label="View PDF for ${esc(app.company)}">View PDF</button>
    <button class="pdf-loc-btn" type="button"
      data-report-path="${esc(app.reportPath || '')}"
      aria-label="Open PDF folder for ${esc(app.company)}"
      title="Open PDF location in Explorer">📁</button>
    ${outreachBtn}
    ${deleteBtn}
  </span>`;
}

/** Delete button click → confirm + DELETE /api/application/:number */
function attachDeleteBtnHandlers(tbody) {
  tbody.querySelectorAll('.delete-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const number = parseInt(btn.dataset.appNumber, 10);
      const company = btn.dataset.company;
      const role = btn.dataset.role;
      if (!confirm(`Delete application #${number} — ${company} (${role})?\n\nThis removes the row from the tracker, contacts, and posted-dates. The report file and PDF stay on disk for audit. Cannot be undone via dashboard.`)) return;
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = '⏳';
      try {
        const r = await fetch(`/api/application/${number}`, { method: 'DELETE' });
        const data = await r.json();
        if (!r.ok) {
          alert('Delete failed: ' + (data.error || r.status));
          btn.disabled = false;
          btn.textContent = orig;
          return;
        }
        // Optimistic UI update — remove the row from cache + re-render
        allApplications = allApplications.filter((a) => Number(a.number) !== number);
        if (typeof postedDates === 'object') delete postedDates[String(number)];
        if (typeof appliedDates === 'object') delete appliedDates[String(number)];
        applyFiltersAndRender();
      } catch (err) {
        alert('Error: ' + err.message);
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  });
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
    const [appsData, metricsData, contactStatusData, postedDateData, contactsData, appliedDateData] = await Promise.all([
      fetchJSON('/api/applications'),
      fetchJSON('/api/metrics'),
      fetchJSON('/api/contact-statuses').catch(() => ({ statuses: {} })),
      fetchJSON('/api/posted-dates').catch(() => ({ dates: {} })),
      fetchJSON('/api/contacts').catch(() => ({ applications: [] })),
      fetchJSON('/api/applied-dates').catch(() => ({ dates: {} })),
    ]);

    allApplications = appsData.applications || [];
    metrics = metricsData.metrics || {};
    contactStatuses = contactStatusData.statuses || {};
    postedDates = postedDateData.dates || {};
    appliedDates = appliedDateData.dates || {};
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
  // Recent table has 6 columns, pipeline table has 10 — update each separately
  const recentTbody = document.getElementById('recent-tbody');
  if (recentTbody) recentTbody.innerHTML = `<tr><td colspan="6" class="table-empty">
    <div class="pipeline-empty-icon">⚠️</div>
    <div class="pipeline-empty-text">${esc(msg)}</div>
  </td></tr>`;
  const pipelineTbody = document.getElementById('pipeline-tbody');
  if (pipelineTbody) pipelineTbody.innerHTML = `<tr><td colspan="10" class="table-empty">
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
      case 'applied': aVal = appliedDates[String(a.number)] || ''; bVal = appliedDates[String(b.number)] || ''; break;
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
    tbody.innerHTML = `<tr><td colspan="11">
      <div class="pipeline-empty">
        <div class="pipeline-empty-icon">🔍</div>
        <div class="pipeline-empty-text">No applications match your filters.</div>
      </div>
    </td></tr>`;
    updateBulkBar();
    return;
  }

  tbody.innerHTML = apps.map((a) => `
    <tr data-report-path="${esc(a.reportPath || '')}"
        data-company="${esc(a.company)}"
        data-role="${esc(a.role)}"
        data-status="${esc(a.status)}"
        data-score-raw="${esc(a.scoreRaw)}"
        tabindex="0" role="button" aria-label="Open ${esc(a.company)} evaluation report">
      <td class="td-select"><input type="checkbox" class="row-select" data-num="${esc(a.number)}" aria-label="Select ${esc(a.company)} ${esc(a.role)}" ${selectedForDelete.has(Number(a.number)) ? 'checked' : ''} /></td>
      <td class="td-date">${esc(a.number)}</td>
      <td class="td-date">${fmtDateShort(a.date)}</td>
      <td class="td-company">${esc(a.company)}</td>
      <td class="td-role">${esc(a.role)}</td>
      <td>${scorePillHtml(a)}</td>
      <td>${postedDateHtml(a.number)}</td>
      <td>${appliedDateHtml(a.number)}</td>
      <td>${badgeHtml(a.status, a.number)}</td>
      <td>${outreachBadgeHtml(a.number)}</td>
      <td class="td-pdf">${pdfHtml(a)}</td>
    </tr>`).join('');

  attachRowClickHandlers(tbody);
  attachPdfBtnHandlers(tbody);
  attachStatusEditHandlers(tbody);
  attachOutreachEditHandlers(tbody);
  attachPostedDateHandlers(tbody);
  attachAppliedDateHandlers(tbody);
  attachOutreachBtnHandlers(tbody);
  attachDeleteBtnHandlers(tbody);
  attachSelectHandlers(tbody);
  updateBulkBar();
}

// ─── Bulk selection + delete ──────────────────────────────────────────────────

/** Set of application numbers currently checked for bulk delete. */
const selectedForDelete = new Set();

/** Per-row checkbox handlers (re-attached every render). */
function attachSelectHandlers(tbody) {
  tbody.querySelectorAll('.row-select').forEach((cb) => {
    cb.addEventListener('click', (e) => e.stopPropagation()); // don't open report
    cb.addEventListener('change', () => {
      const num = Number(cb.dataset.num);
      if (cb.checked) selectedForDelete.add(num);
      else selectedForDelete.delete(num);
      updateBulkBar();
    });
  });
}

/** Sync the bulk-action bar + select-all checkbox state. */
function updateBulkBar() {
  const bar = document.getElementById('bulk-bar');
  const countEl = document.getElementById('bulk-count');
  const selectAll = document.getElementById('select-all-rows');
  // Prune selections no longer in the filtered view so the count stays honest.
  const visibleNums = new Set((filteredApps || []).map((a) => Number(a.number)));
  for (const n of [...selectedForDelete]) if (!visibleNums.has(n)) selectedForDelete.delete(n);

  const n = selectedForDelete.size;
  if (bar) bar.style.display = n > 0 ? 'flex' : 'none';
  if (countEl) countEl.textContent = `${n} selected`;
  if (selectAll) {
    const visible = (filteredApps || []).length;
    selectAll.checked = visible > 0 && n === visible;
    selectAll.indeterminate = n > 0 && n < visible;
  }
}

/** Posted-date cell — click to edit inline. Includes days-since badge with color tier. */
function postedDateHtml(number) {
  const val = postedDates[String(number)] || '';
  const label = val || '—';
  let badge = '';
  if (val) {
    const posted = new Date(val + 'T00:00:00Z');
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const days = Math.max(0, Math.floor((today - posted) / (1000 * 60 * 60 * 24)));
    let tier;
    if (days >= 60) tier = 'stale';      // 60+ days  — red, likely ghost
    else if (days >= 30) tier = 'warn';  // 30-59     — yellow, age starting to count
    else if (days >= 15) tier = 'aging'; // 15-29     — light green, still fine
    else if (days >= 8) tier = 'fresh';  // 8-14      — medium green
    else tier = 'hot';                   // 0-7       — bright green, brand new
    const lbl = days === 0 ? 'today' : (days === 1 ? '1d' : `${days}d`);
    badge = ` <span class="days-badge days-badge-${tier}" title="${days} day${days === 1 ? '' : 's'} since posted">${lbl}</span>`;
  }
  return `<span class="posted-date-cell" data-number="${number}">${esc(label)}</span>${badge}`;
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

/** Applied-on cell — click to set the real submission date. Drives the Nb "mine" calendar. */
function appliedDateHtml(number) {
  const val = appliedDates[String(number)] || '';
  const label = val || '+ set';
  const cls = val ? 'applied-date-cell' : 'applied-date-cell applied-date-empty';
  return `<span class="${cls}" data-number="${number}" title="${val ? 'Date you submitted this application' : 'Set the date you applied'}">${esc(label)}</span>`;
}

function attachAppliedDateHandlers(tbody) {
  tbody.querySelectorAll('.applied-date-cell').forEach((cell) => {
    cell.addEventListener('click', (e) => {
      e.stopPropagation();
      const number = parseInt(cell.dataset.number, 10);
      const current = appliedDates[String(number)] || '';
      const input = document.createElement('input');
      input.type = 'date';
      input.value = current;
      input.className = 'applied-date-input';
      cell.replaceWith(input);
      input.focus();
      const save = async () => {
        const v = input.value;
        try {
          const r = await fetch('/api/applied-date', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ number, date: v }),
          });
          if (!r.ok) { const d = await r.json(); alert('Failed: ' + (d.error || r.status)); }
          if (v) appliedDates[String(number)] = v; else delete appliedDates[String(number)];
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

// Score view presets ("4.0+ only" / "All jobs"). These are shortcuts that drive
// #score-filter — it stays the single source of truth for the threshold, so the
// select never disagrees with the buttons. Default is 4.0+ (set in index.html).
const HIGH_FIT_MIN = '4.0';

function syncScoreSeg() {
  const value = document.getElementById('score-filter')?.value ?? '';
  document.querySelectorAll('.score-seg-btn').forEach((btn) => {
    const view = btn.dataset.scoreView;
    // A direct pick of ≥4.5 or ≥3.5 matches neither preset — then both go dark.
    const on = (view === 'high' && value === HIGH_FIT_MIN) || (view === 'all' && value === '');
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  });
}

document.querySelectorAll('.score-seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const select = document.getElementById('score-filter');
    if (!select) return;
    select.value = btn.dataset.scoreView === 'high' ? HIGH_FIT_MIN : '';
    // Assigning .value does not fire 'change', so render explicitly.
    applyFiltersAndRender();
    syncScoreSeg();
  });
});

document.getElementById('score-filter')?.addEventListener('change', syncScoreSeg);
syncScoreSeg();

// Bulk selection — select-all toggles every row in the current filtered view
document.getElementById('select-all-rows')?.addEventListener('change', (e) => {
  const on = e.target.checked;
  (filteredApps || []).forEach((a) => {
    if (on) selectedForDelete.add(Number(a.number));
    else selectedForDelete.delete(Number(a.number));
  });
  document.querySelectorAll('#pipeline-tbody .row-select').forEach((cb) => { cb.checked = on; });
  updateBulkBar();
});

// Clear selection
document.getElementById('bulk-clear-btn')?.addEventListener('click', () => {
  selectedForDelete.clear();
  document.querySelectorAll('#pipeline-tbody .row-select').forEach((cb) => { cb.checked = false; });
  updateBulkBar();
});

// Bulk delete — confirm, then POST all selected numbers at once
document.getElementById('bulk-delete-btn')?.addEventListener('click', async () => {
  const nums = [...selectedForDelete];
  if (nums.length === 0) return;
  const preview = filteredApps
    .filter((a) => selectedForDelete.has(Number(a.number)))
    .slice(0, 12)
    .map((a) => `  #${a.number} — ${a.company} (${a.role})`)
    .join('\n');
  const more = nums.length > 12 ? `\n  …and ${nums.length - 12} more` : '';
  if (!confirm(`Delete ${nums.length} application${nums.length !== 1 ? 's' : ''}?\n\n${preview}${more}\n\nRemoves each row from the tracker, contacts, and posted/applied dates. Report files and PDFs stay on disk (logged to deleted-applications.md). Cannot be undone via dashboard.`)) return;

  const btn = document.getElementById('bulk-delete-btn');
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⏳ Deleting…';
  try {
    const r = await fetch('/api/applications/bulk-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ numbers: nums }),
    });
    const data = await r.json();
    if (!r.ok) {
      alert('Bulk delete failed: ' + (data.error || r.status));
      return;
    }
    // Optimistic cache update
    const removed = new Set(nums);
    allApplications = allApplications.filter((a) => !removed.has(Number(a.number)));
    nums.forEach((n) => {
      if (typeof postedDates === 'object') delete postedDates[String(n)];
      if (typeof appliedDates === 'object') delete appliedDates[String(n)];
    });
    selectedForDelete.clear();
    applyFiltersAndRender();
    alert(`Deleted ${data.deleted} of ${data.requested} selected.`);
  } catch (err) {
    alert('Error: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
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
      if (e.target.closest('.pdf-btn, .pdf-loc-btn, .status-editable, .outreach-editable, .outreach-btn, .posted-date-cell, .posted-date-input, .applied-date-cell, .applied-date-input, .delete-btn, .row-select, .td-select')) return;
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
    queries.push({ name: 'New Query', query: 'site:linkedin.com/jobs "Machine Learning Engineer"', enabled: true });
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

// ─── Outreach Log (data/outreach_log.json) ───────────────────────────────────
async function loadOutreachLog() {
  const tbody = document.getElementById('outreach-tbody');
  try {
    const [data, contactsData] = await Promise.all([
      fetchJSON('/api/outreach'),
      fetchJSON('/api/contacts').catch(() => ({ applications: [] })),
    ]);
    outreachLogLoaded = true;
    outreachEvents = (data.events || [])
      .slice()
      .sort((a, b) => String(b.sent_at || '').localeCompare(String(a.sent_at || '')));
    outreachDraftsToday = countDraftedContactsToday(contactsData);
    renderOutreachLog();
  } catch (err) {
    console.error('Failed to load outreach log:', err);
    if (tbody) tbody.innerHTML = `<tr><td colspan="7" class="table-empty" style="color:var(--text-3)">Failed to load outreach log: ${esc(err.message)}</td></tr>`;
  }
}

function outreachStatusBadge(e) {
  if (e.accepted) return '<span class="ol-badge ol-accepted">Accepted</span>';
  if (e.replied)  return '<span class="ol-badge ol-accepted">Replied</span>';
  const ok = e.unipile_status === 201 || (e.unipile_response && e.unipile_response.object === 'UserInvitationSent');
  return ok ? '<span class="ol-badge ol-sent">Invite sent</span>'
            : '<span class="ol-badge ol-failed">Failed</span>';
}

function localDateISO(d = new Date()) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function countDraftedContactsToday(contactsData) {
  const today = localDateISO();
  const todayCompact = today.replace(/-/g, '');
  return (contactsData.applications || [])
    .filter((app) => {
      const appNum = String(app.appNumber || '');
      return appNum === todayCompact
        || String(app.role || '').includes(today)
        || String(app.url || '').includes(today)
        || String(app.notes || '').includes(today);
    })
    .reduce((sum, app) => sum + ((app.contacts || []).length), 0);
}

function renderOutreachLog() {
  const tbody = document.getElementById('outreach-tbody');
  if (!tbody) return;

  const q = (document.getElementById('outreach-search')?.value || '').toLowerCase().trim();
  const rows = outreachEvents.filter((e) =>
    !q || `${e.name || ''} ${e.title || ''} ${e.message || ''}`.toLowerCase().includes(q));

  // Stat cards (computed over the full set, not the filtered rows)
  const today = localDateISO();
  const weekAgo = Date.now() - 7 * 864e5;
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt('ol-total', outreachEvents.length);
  setTxt('ol-today', outreachEvents.filter((e) => String(e.sent_at || '').slice(0, 10) === today).length);
  setTxt('ol-drafted-today', outreachDraftsToday);
  setTxt('ol-week', outreachEvents.filter((e) => new Date(e.sent_at).getTime() >= weekAgo).length);
  setTxt('ol-recruiters', outreachEvents.filter((e) => /recruit|talent|sourc/i.test(e.title || '')).length);
  const cnt = document.getElementById('outreach-count');
  if (cnt) cnt.textContent = `${rows.length} sent`;

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="table-empty">No outreach sent yet — connection invites logged to <code>data/outreach_log.json</code> appear here.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((e) => {
    const when = e.sent_at
      ? new Date(e.sent_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      : '—';
    const msg = esc(e.message || '');
    const chan = (e.channel || '').replace('linkedin_connection_invite', 'LinkedIn invite').replace(/_/g, ' ');
    const profile = e.linkedin
      ? `<a href="${esc(e.linkedin)}" target="_blank" rel="noopener" class="ol-link">View ↗</a>`
      : '—';
    return `<tr>
      <td><strong>${esc(e.name || '—')}</strong></td>
      <td class="ol-title">${esc(e.title || '—')}</td>
      <td>${esc(when)}</td>
      <td>${esc(chan || '—')}</td>
      <td>${outreachStatusBadge(e)}</td>
      <td class="ol-msg" title="${msg}">${msg}</td>
      <td>${profile}</td>
    </tr>`;
  }).join('');
}

document.getElementById('outreach-search')?.addEventListener('input', () => renderOutreachLog());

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
  const profileName = c.profileName || c.name || 'Unknown';
  const profileLink = c.linkedinProfileLink || c.linkedin || '';
  const connectionNote = c.connectionNote || msgs.linkedinConnect || c.connectMessage || '';
  const dateSent = c.dateSent || null;
  const typeBadge = c.type ? `<span class="contact-type contact-type-${esc(c.type)}">${esc(c.type.replace('_', ' '))}</span>` : '';
  const sentBadge = dateSent ? `<span class="contact-sent">Sent ${esc(dateSent)}</span>` : '<span class="contact-unsent">Not sent</span>';

  const linkedinLink = profileLink
    ? `<a class="contact-link" href="${esc(profileLink)}" target="_blank" rel="noopener"
         title="Open LinkedIn profile">🔗 LinkedIn</a>`
    : '';
  const emailLink = c.email
    ? `<a class="contact-link" href="mailto:${esc(c.email)}" title="Send email">✉ ${esc(c.email)}</a>`
    : '';

  // Message cards
  const msgCards = [];
  if (connectionNote) {
    msgCards.push(messageCard(`${cid}-connect`, 'LinkedIn Connection Request', connectionNote, 'connect'));
  }
  if (msgs.linkedinInmail) {
    msgCards.push(messageCard(`${cid}-inmail`, 'LinkedIn Message (InMail)', msgs.linkedinInmail, 'inmail'));
  }
  if (msgs.followUpAfterAccept) {
    msgCards.push(messageCard(`${cid}-followup`, 'Follow-up (after connection accepted)', msgs.followUpAfterAccept, 'followup'));
  }
  if (msgs.emailSubject || msgs.emailBody) {
    const full = `Subject: ${msgs.emailSubject || ''}\n\n${msgs.emailBody || ''}`;
    msgCards.push(messageCard(`${cid}-email`, 'Email Draft', full, 'email'));
  }

  return `
    <div class="contact-card">
      <div class="contact-header">
        <div>
          <div class="contact-name">${esc(profileName)}</div>
          <div class="contact-title">${esc(c.title || '')}</div>
        </div>
        <div class="contact-meta">${typeBadge}${sentBadge}</div>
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
      const ok = await copyTextToClipboard(text);
      if (ok) {
        btn.textContent = '✓ Copied';
        btn.classList.add('copied');
        setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 1500);
      } else {
        // Last resort: select the text so the user can long-press → Copy
        const range = document.createRange();
        range.selectNode(target);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
        btn.textContent = 'Select & copy';
        setTimeout(() => { btn.textContent = 'Copy'; }, 2500);
      }
    });
  });
}

// Robust clipboard copy that works over plain HTTP (insecure context, e.g. http://<tailscale-ip>:5050).
// navigator.clipboard is undefined outside secure contexts (HTTPS / localhost), so we fall back to a
// temporary textarea + execCommand('copy'), which still works on most desktop + mobile browsers.
async function copyTextToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* fall through to execCommand */ }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '0';
    ta.style.width = '1px';
    ta.style.height = '1px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length); // iOS needs explicit range
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

// ─── 120-working-day timeline banner ──────────────────────────────────────────
// Pure client-side so it advances by the browser clock. START = 2026-04-03 is
// working day #1; TOTAL = 120 US working days = Mon–Fri minus US federal holidays.
// ponytail: federal-holiday calendar for 2026 (observed dates); the 120-day window
// ends Sep 2026 so 2026 is enough — extend US_HOLIDAYS if START/TOTAL ever change.
const US_HOLIDAYS = new Set([
  '2026-01-01', // New Year's Day
  '2026-01-19', // MLK Day
  '2026-02-16', // Washington's Birthday
  '2026-05-25', // Memorial Day
  '2026-06-19', // Juneteenth
  '2026-07-03', // Independence Day (observed — Jul 4 is a Saturday)
  '2026-09-07', // Labor Day
  '2026-10-12', // Columbus Day
  '2026-11-11', // Veterans Day
  '2026-11-26', // Thanksgiving Day
  '2026-12-25', // Christmas Day
]);
function renderTimelineBar() {
  const labelEl = document.getElementById('timeline-label');
  const fillEl  = document.getElementById('timeline-fill');
  const subEl   = document.getElementById('timeline-sub');
  if (!labelEl || !fillEl || !subEl) return;

  const DAY = 86400000;
  const TOTAL = 120;
  const START = Date.UTC(2026, 3, 3); // Apr 3 2026 (working day #1)
  const now = new Date();
  const todayUTC = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const isWorkday = ms => {
    const wd = new Date(ms).getUTCDay();
    if (wd < 1 || wd > 5) return false;                                 // weekend
    return !US_HOLIDAYS.has(new Date(ms).toISOString().slice(0, 10));   // US federal holiday
  };
  const fmt = ms => new Date(ms).toLocaleDateString('en-US',
    { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

  // Date of the Nth working day, counting START as #1.
  let endMs = START, seen = 0;
  for (let d = START; ; d += DAY) {
    if (isWorkday(d)) { seen++; if (seen === TOTAL) { endMs = d; break; } }
  }

  // Working days from START through today inclusive, clamped to [0, TOTAL].
  let elapsed = 0;
  if (todayUTC >= START) {
    for (let d = START; d <= todayUTC; d += DAY) if (isWorkday(d)) elapsed++;
  }
  elapsed = Math.max(0, Math.min(TOTAL, elapsed));
  const left = TOTAL - elapsed;

  fillEl.style.width = (elapsed / TOTAL * 100) + '%';
  labelEl.textContent = `Job search · Working day ${elapsed} / ${TOTAL}`;
  if (todayUTC < START)      subEl.textContent = `starts ${fmt(START)}`;
  else if (elapsed >= TOTAL) subEl.textContent = `Complete · ended ${fmt(endMs)}`;
  else                       subEl.textContent = `${left} working days left · ends ${fmt(endMs)}`;
}

// ─── Boot ─────────────────────────────────────────────────────────────────────

renderTimelineBar();
loadAll();
