/**
 * Career Ops Web Dashboard — Express API Server
 *
 * Reads career-ops data files and exposes a JSON API for the frontend.
 * Set CAREER_OPS_PATH env var to point to your career-ops directory.
 * Defaults to the parent directory of this webapp/ folder.
 *
 * Usage:
 *   cd webapp && npm install && npm start
 *   CAREER_OPS_PATH=/path/to/career-ops npm start
 */

import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { exec } from 'child_process';
import yaml from 'js-yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 5050;
// HOST controls the bind address. Default to loopback for local dev; set to
// 0.0.0.0 in containers (docker-compose.yml passes it in).
const HOST = process.env.HOST || '127.0.0.1';
const CAREER_OPS_PATH = process.env.CAREER_OPS_PATH
  ? path.resolve(process.env.CAREER_OPS_PATH)
  : path.resolve(__dirname, '..');

// ─── Canonical status map ────────────────────────────────────────────────────

/**
 * Maps lower-cased raw status values to their canonical display form.
 * SKIP must remain ALL-CAPS; all other statuses are Title-cased.
 * Any unrecognised value falls back to title-casing the raw input.
 */
const STATUS_MAP = {
  evaluated:  'Evaluated',
  applied:    'Applied',
  responded:  'Responded',
  interview:  'Interview',
  offer:      'Offer',
  rejected:   'Rejected',
  discarded:  'Discarded',
  skip:       'SKIP',
};

function normalizeStatus(raw) {
  if (!raw) return 'Unknown';
  const key = raw.trim().toLowerCase();
  return STATUS_MAP[key]
    ?? (raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase());
}

// ─── Parsers ──────────────────────────────────────────────────────────────────

/**
 * Parse the markdown table in applications.md into structured objects.
 * Handles both pure-pipe format and mixed pipe+tab formats used by career-ops.
 *
 * Table format:
 *   | # | Date | Company | Role | Score | Status | PDF | Report | Notes |
 *
 * Status values are normalised to title-case so that both "applied" and
 * "Applied" map to the same canonical label used by the UI.
 */
function parseApplicationsMd(content) {
  const lines = content.split('\n');
  const apps = [];

  for (const raw of lines) {
    const line = raw.trim();

    // Skip empty, headers, separator rows, section titles
    if (!line || !line.startsWith('|')) continue;
    if (/^\|\s*[-:]+/.test(line)) continue;          // |---|---| separator
    if (/^\|\s*#\s*\|/i.test(line)) continue;        // | # | Date | header

    // Split on pipes, strip leading/trailing pipe, trim each cell
    let parts;
    if (line.includes('\t')) {
      // Mixed format: starts with "| " then tab-separated inside
      const inner = line.replace(/^\|/, '').replace(/\|$/, '');
      parts = inner.split('\t').map((p) => p.replace(/^\||\|$/g, '').trim());
    } else {
      parts = line
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((p) => p.trim());
    }

    if (parts.length < 7) continue;

    const [num, date, company, role, scoreRaw, statusRaw, pdf, report, ...rest] = parts;
    const notes = rest.join('|').trim();

    // Normalise status using canonical map (preserves SKIP, etc.)
    const status = normalizeStatus(statusRaw);

    // Parse score
    const scoreMatch = scoreRaw.match(/(\d+\.?\d*)\/5/);
    const score = scoreMatch ? parseFloat(scoreMatch[1]) : 0;

    // Parse report link: [001](reports/001-company-date.md)
    const reportMatch = report ? report.match(/\[(\d+)\]\(([^)]+)\)/) : null;

    apps.push({
      number: parseInt(num, 10) || apps.length + 1,
      date: date || '',
      company: company || '',
      role: role || '',
      scoreRaw: scoreRaw || '',
      score,
      status,
      hasPDF: pdf ? pdf.includes('✅') : false,
      reportNumber: reportMatch ? reportMatch[1] : null,
      reportPath: reportMatch ? reportMatch[2] : null,
      notes,
    });
  }

  return apps;
}

/**
 * Compute aggregate metrics from parsed applications.
 * Statuses are expected to be title-cased by parseApplicationsMd().
 */
function computeMetrics(apps) {
  const byStatus = {};
  let totalScore = 0;
  let scoredCount = 0;
  let topScore = 0;
  let withPDF = 0;

  for (const a of apps) {
    byStatus[a.status] = (byStatus[a.status] || 0) + 1;
    if (a.score > 0) {
      totalScore += a.score;
      scoredCount++;
      if (a.score > topScore) topScore = a.score;
    }
    if (a.hasPDF) withPDF++;
  }

  // "Applied" denominator = every post-submit status, including Rejected
  // (Rejected means the company responded, so it counts toward the funnel)
  const applied = apps.filter((a) =>
    ['Applied', 'Responded', 'Interview', 'Offer', 'Rejected'].includes(a.status)
  ).length;
  const responded  = byStatus['Responded']  || 0;
  const interviews = byStatus['Interview']  || 0;
  const offers     = byStatus['Offer']      || 0;

  // Score buckets
  const buckets = [
    { label: '4.5 – 5.0', min: 4.5, max: 5.01, count: 0 },
    { label: '4.0 – 4.4', min: 4.0, max: 4.5,  count: 0 },
    { label: '3.5 – 3.9', min: 3.5, max: 4.0,  count: 0 },
    { label: '3.0 – 3.4', min: 3.0, max: 3.5,  count: 0 },
    { label: '< 3.0',     min: 0,   max: 3.0,  count: 0 },
  ];
  for (const a of apps) {
    if (a.score <= 0) continue;
    for (const b of buckets) {
      if (a.score >= b.min && a.score < b.max) { b.count++; break; }
    }
  }

  return {
    total: apps.length,
    byStatus,
    applied,
    responded,
    interviews,
    offers,
    avgScore:      scoredCount > 0 ? Math.round((totalScore / scoredCount) * 10) / 10 : 0,
    topScore:      Math.round(topScore * 10) / 10,
    withPDF,
    actionable:    apps.filter((a) => a.score >= 4.0).length,
    responseRate:  applied > 0 ? Math.round((responded  / applied) * 100) : 0,
    interviewRate: applied > 0 ? Math.round((interviews / applied) * 100) : 0,
    offerRate:     applied > 0 ? Math.round((offers     / applied) * 100) : 0,
    scoreBuckets:  buckets.map(({ label, count }) => ({ label, count })),
  };
}

// ─── Demo data (used when no actual data files are found) ────────────────────

const DEMO_APPLICATIONS = [
  { number:1,  date:'2026-04-01', company:'Anthropic',    role:'Senior AI Engineer',       scoreRaw:'4.8/5', score:4.8, status:'Interview', hasPDF:true,  reportNumber:'001', reportPath:'reports/001-anthropic-2026-04-01.md', notes:'Dream role' },
  { number:2,  date:'2026-04-02', company:'OpenAI',       role:'Staff ML Engineer',         scoreRaw:'4.5/5', score:4.5, status:'Applied',   hasPDF:true,  reportNumber:'002', reportPath:'reports/002-openai-2026-04-02.md',   notes:'' },
  { number:3,  date:'2026-04-03', company:'Cohere',       role:'LLM Platform Engineer',     scoreRaw:'4.2/5', score:4.2, status:'Applied',   hasPDF:true,  reportNumber:'003', reportPath:null, notes:'Good comp' },
  { number:4,  date:'2026-04-04', company:'Mistral AI',   role:'AI Infrastructure Lead',    scoreRaw:'3.9/5', score:3.9, status:'Evaluated', hasPDF:false, reportNumber:'004', reportPath:null, notes:'' },
  { number:5,  date:'2026-04-05', company:'Acme Corp',    role:'Data Scientist',            scoreRaw:'3.2/5', score:3.2, status:'Rejected',  hasPDF:false, reportNumber:'005', reportPath:null, notes:'Too junior' },
  { number:6,  date:'2026-04-06', company:'TechVenture',  role:'Head of AI',                scoreRaw:'4.6/5', score:4.6, status:'Responded', hasPDF:true,  reportNumber:'006', reportPath:null, notes:'Inbound from recruiter' },
  { number:7,  date:'2026-04-07', company:'Scale AI',     role:'ML Engineer II',            scoreRaw:'2.8/5', score:2.8, status:'Discarded', hasPDF:false, reportNumber:'007', reportPath:null, notes:'Comp below min' },
  { number:8,  date:'2026-04-08', company:'Perplexity',   role:'Applied AI Researcher',     scoreRaw:'4.7/5', score:4.7, status:'Applied',   hasPDF:true,  reportNumber:'008', reportPath:null, notes:'' },
  { number:9,  date:'2026-04-09', company:'Runway ML',    role:'AI Platform Architect',     scoreRaw:'4.1/5', score:4.1, status:'Evaluated', hasPDF:false, reportNumber:'009', reportPath:null, notes:'' },
  { number:10, date:'2026-04-10', company:'Inflection AI',role:'Senior Researcher',         scoreRaw:'4.9/5', score:4.9, status:'Offer',     hasPDF:true,  reportNumber:'010', reportPath:null, notes:'🔥 Strong match' },
];

// ─── Data loaders ─────────────────────────────────────────────────────────────

/**
 * Load and parse applications.md.
 * Returns { apps, demo } where demo=true only when no tracker file was found.
 * An existing file with zero parsed rows (e.g. fresh / header-only) is treated
 * as live with an empty list, not as demo mode.
 */
function loadApplications() {
  const candidates = [
    path.join(CAREER_OPS_PATH, 'data', 'applications.md'),
    path.join(CAREER_OPS_PATH, 'applications.md'),
  ];

  for (const p of candidates) {
    if (fs.existsSync(p)) {
      // File found — parse it even if it yields zero rows (live/empty state)
      const content = fs.readFileSync(p, 'utf-8');
      const apps = parseApplicationsMd(content);
      return { apps, demo: false };
    }
  }

  // No tracker file at all — show demo data
  return { apps: DEMO_APPLICATIONS, demo: true };
}

/**
 * Load pending (unchecked) URLs from data/pipeline.md.
 * Only lines that are unchecked task items ("- [ ] ...") are considered
 * pending; already-processed entries ("- [x] ...") and the Procesadas /
 * Completed sections are ignored.
 */
function loadPipeline() {
  const pipelinePath = path.join(CAREER_OPS_PATH, 'data', 'pipeline.md');
  if (!fs.existsSync(pipelinePath)) return { urls: [], raw: '', demo: true };

  const raw = fs.readFileSync(pipelinePath, 'utf-8');

  // Match only unchecked checklist lines: "- [ ] <url>"
  const urlRegex = /https?:\/\/[^\s\)\]"']+/g;
  const urls = [];

  for (const line of raw.split('\n')) {
    // Only unchecked items: "- [ ]" (not "- [x]" / "- [X]")
    if (!/^\s*-\s+\[ \]/.test(line)) continue;
    const found = line.match(urlRegex);
    if (found) urls.push(...found);
  }

  return { urls: [...new Set(urls)], raw, demo: false };
}

// ─── Allowed directories (for file-serving allowlists) ───────────────────────

const REPORTS_DIR = path.resolve(CAREER_OPS_PATH, 'reports');
const OUTPUT_DIR  = path.resolve(CAREER_OPS_PATH, 'output');

// Tracker links are stored relative to data/applications.md (e.g. "../reports/x.md"),
// but file-serving endpoints resolve user paths against the repo root (CAREER_OPS_PATH).
// path.resolve(root, "../reports/x.md") escapes the repo and trips the allowlist guard → 403.
// Strip leading "../" / "..\" segments so "../reports/x.md" and "reports/x.md" both resolve
// to <root>/reports/x.md. The post-resolve prefix check below still rejects any path that
// escapes the intended directory, so this does NOT weaken the path-traversal protection.
function stripUpLevels(p) {
  return String(p).replace(/^(?:\.\.[\\/])+/, '');
}

// ─── Static files ─────────────────────────────────────────────────────────────

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── API Routes ───────────────────────────────────────────────────────────────

app.get('/api/status', (_req, res) => {
  const { demo } = loadApplications();
  res.json({ ok: true, careerOpsPath: CAREER_OPS_PATH, demo, version: '1.0.0' });
});

app.get('/api/applications', (_req, res) => {
  try {
    const { apps, demo } = loadApplications();
    res.json({ applications: apps, demo });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/metrics', (_req, res) => {
  try {
    // Reuse the same load so both endpoints that fire in parallel on page load
    // share a single synchronous parse per request cycle.
    const { apps, demo } = loadApplications();
    res.json({ metrics: computeMetrics(apps), demo });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ─── Nb (consultancy) applications ────────────────────────────
 * Sourced from Gmail label dumps parsed into records_clean.json by
 * "Nb applications/_raw/build_tracker.js". Read-only.
 */
function loadNbApplications() {
  const candidates = [
    path.join(CAREER_OPS_PATH, 'Nb applications', '_raw', 'records_clean.json'),
    path.join(CAREER_OPS_PATH, 'Nb Applications', '_raw', 'records_clean.json'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        const raw = fs.readFileSync(c, 'utf-8');
        const apps = JSON.parse(raw);
        if (Array.isArray(apps)) return { apps, path: c };
      } catch (_) {}
    }
  }
  return { apps: [], path: null };
}

function computeNbSummary(apps) {
  const s = { total: apps.length, Rejected: 0, Submitted: 0, Applied: 0,
              Assessment: 0, Interview: 0, Waitlisted: 0, Availability: 0,
              today: 0, last7d: 0, active: 0 };
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const sevenAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  for (const a of apps) {
    if (s[a.status] != null) s[a.status]++;
    if (a.status !== 'Rejected') s.active++;
    const d = a.applied_date || a.last_event || '';
    if (d === today) s.today++;
    if (d && d >= sevenAgo) s.last7d++;
  }
  return s;
}

/**
 * Daily submission counts from raw Gmail label JSONs.
 * One Gmail thread = one submission event, so counting raw thread dates
 * is closer to the truth than counting deduped company+role rows.
 */
function loadNbDailyCounts() {
  const raw = path.join(CAREER_OPS_PATH, 'Nb applications', '_raw');
  const counts = {};
  const labels = ['Submissions.json', 'Rejections.json', 'interview.json', 'assessment.json', 'availability.json'];
  const seen = new Set(); // dedup by thread id across labels
  for (const f of labels) {
    const p = path.join(raw, f);
    if (!fs.existsSync(p)) continue;
    try {
      const d = JSON.parse(fs.readFileSync(p, 'utf-8'));
      const threads = d.threads || d.results || [];
      for (const t of threads) {
        if (!t.id || seen.has(t.id)) continue;
        seen.add(t.id);
        const day = (t.date || '').slice(0, 10);
        if (day) counts[day] = (counts[day] || 0) + 1;
      }
    } catch (_) {}
  }
  return counts;
}

// Statuses that mean the application was actually SUBMITTED by me.
// Excludes Evaluated (researched, not applied), SKIP, and Discarded.
const MINE_SUBMITTED_STATUSES = new Set(['Applied', 'Responded', 'Interview', 'Offer', 'Rejected']);

function loadMineDailyCounts() {
  try {
    const { apps } = loadApplications();
    const counts = {};
    for (const a of apps || []) {
      if (!MINE_SUBMITTED_STATUSES.has(a.status)) continue;
      const d = (a.date || '').slice(0, 10);
      if (d) counts[d] = (counts[d] || 0) + 1;
    }
    return counts;
  } catch (_) { return {}; }
}

/* ─── Reclassify Nb records that are actually MY OWN applications ───────────
 * User rule: a job I personally applied to is tracked in the pipeline
 * (data/applications.md) with a post-submit status. Its Gmail confirmation
 * also lands in the Nb tracker as "Submitted". Cross-reference the two so a
 * pipeline-applied job counts as "mine" (Applied), not consultancy ("nb").
 * Everything else in the Nb tracker stays nb. Reads applications.md live each
 * request, so it survives the daily Gmail re-sync without mutating the Gmail
 * mirror (records_clean.json stays a faithful dump).
 */
const normCompany = (s) => String(s || '').toLowerCase()
  .replace(/\b(inc|corp|corporation|llc|ltd|co|company|technologies|group|the)\b/g, '')
  .replace(/[^a-z0-9]/g, '');
const normRole = (s) => String(s || '').toLowerCase()
  .replace(/\b(senior|sr|junior|jr|ii|iii|iv|lead|staff|principal|remote|intern|summer|graduate|level)\b/g, '')
  .replace(/[^a-z0-9]/g, '');

function loadMineMatchKeys() {
  try {
    const { apps } = loadApplications();
    return (apps || [])
      .filter((a) => MINE_SUBMITTED_STATUSES.has(a.status))
      .map((a) => ({ c: normCompany(a.company), r: normRole(a.role) }))
      .filter((k) => k.c);
  } catch (_) { return []; }
}

// Two roles are compatible if equal, one is unknown, or one is a substring
// of the other (Gmail roles are often vaguer than the pipeline role).
function rolesCompatible(r1, r2) {
  return r1 === r2 || !r1 || !r2 || r1.includes(r2) || r2.includes(r1);
}

// Returns a new apps array with matching "Submitted" records upgraded to
// "Applied" and flagged { mine: true }. Match = same company AND compatible role.
function reclassifyNbAsMine(apps) {
  const keys = loadMineMatchKeys();
  if (!keys.length) return { apps, matched: 0 };
  let matched = 0;
  const out = apps.map((a) => {
    if (a.status !== 'Submitted') return a; // only records in the nb bucket
    const c = normCompany(a.company);
    const r = normRole(a.role);
    const hit = keys.some((k) => k.c === c && rolesCompatible(k.r, r));
    if (hit) { matched++; return { ...a, status: 'Applied', mine: true }; }
    return a;
  });
  return { apps: out, matched };
}

// Build the calendar's per-day "mine" and "nb" series.
//   - Each pipeline application (data/applications.md, post-submit status) is
//     counted ONCE under "mine", on its real submission date: the Gmail
//     confirmation date when a matching Nb record exists, else the pipeline
//     date. This is why a day you applied lights up under "me", not "Nb".
//   - "nb" starts from raw Gmail thread dates, then the matched (now-mine)
//     records are subtracted so they aren't double-counted as consultancy.
function computeMineNbDaily(reclassedApps) {
  const dailyCountsNb = loadNbDailyCounts(); // raw Gmail thread dates
  // Index the Gmail records that were reclassified as mine, by match key.
  const byKey = new Map();
  for (const a of reclassedApps) {
    if (!a.mine) continue;
    const k = normCompany(a.company) + '|' + normRole(a.role);
    const d = (a.applied_date || a.last_event || '').slice(0, 10);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(d);
    if (d && dailyCountsNb[d]) dailyCountsNb[d] = Math.max(0, dailyCountsNb[d] - 1);
  }
  // One "mine" tally per pipeline applied entry.
  let pipe = [];
  try { pipe = (loadApplications().apps || []).filter((a) => MINE_SUBMITTED_STATUSES.has(a.status)); } catch (_) {}
  const appliedDates = readAppliedDates(); // explicit submission dates, highest priority
  const used = new Map(); // match key -> how many Gmail dates already consumed
  const dailyCountsMine = {};
  for (const p of pipe) {
    const c = normCompany(p.company);
    const r = normRole(p.role);
    // Date priority: explicit "Applied on" > matched Gmail confirmation > pipeline date.
    let date = (p.date || '').slice(0, 10);
    const explicit = appliedDates[String(p.number)];
    if (explicit) {
      date = explicit;
    } else {
      for (const [k, dates] of byKey) {
        const [kc, kr] = k.split('|');
        if (kc !== c || !rolesCompatible(kr, r)) continue;
        const idx = used.get(k) || 0;
        if (idx < dates.length) { if (dates[idx]) date = dates[idx]; used.set(k, idx + 1); break; }
      }
    }
    if (date) dailyCountsMine[date] = (dailyCountsMine[date] || 0) + 1;
  }
  return { dailyCountsMine, dailyCountsNb };
}

const NB_RAW_DIR = path.join(CAREER_OPS_PATH, 'Nb applications', '_raw');
const NB_REQUEST_FLAG = path.join(NB_RAW_DIR, '.sync-request');
const NB_STATUS_FILE = path.join(NB_RAW_DIR, '.sync-status.json');

// Trigger a live Gmail pull: drop a flag the host-side watcher picks up.
app.post('/api/nb-refresh', (_req, res) => {
  try {
    if (!fs.existsSync(NB_RAW_DIR)) return res.status(404).json({ ok: false, error: 'Nb _raw dir not found' });
    fs.writeFileSync(NB_REQUEST_FLAG, new Date().toISOString());
    res.json({ ok: true, requested: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Report watcher status + last records mtime so the button can poll for completion.
app.get('/api/nb-sync-status', (_req, res) => {
  let status = null, watcherUp = false, lastSync = null;
  try { if (fs.existsSync(NB_STATUS_FILE)) { status = JSON.parse(fs.readFileSync(NB_STATUS_FILE, 'utf8')); watcherUp = true; } } catch (_) {}
  const { path: src } = loadNbApplications();
  if (src) { try { lastSync = fs.statSync(src).mtime.toISOString(); } catch (_) {} }
  const pending = fs.existsSync(NB_REQUEST_FLAG);
  res.json({ status, watcherUp, pending, lastSync });
});

app.get('/api/nb-applications', (_req, res) => {
  try {
    const { apps: rawApps, path: src } = loadNbApplications();
    const { apps, matched: mineMatched } = reclassifyNbAsMine(rawApps);
    let lastSync = null;
    if (src) { try { lastSync = fs.statSync(src).mtime.toISOString(); } catch (_) {} }
    const summary = computeNbSummary(apps);
    const { dailyCountsMine, dailyCountsNb } = computeMineNbDaily(apps);
    // Combined daily counts (mine + nb)
    const dailyCounts = {};
    for (const [d, n] of Object.entries(dailyCountsNb)) dailyCounts[d] = (dailyCounts[d] || 0) + n;
    for (const [d, n] of Object.entries(dailyCountsMine)) dailyCounts[d] = (dailyCounts[d] || 0) + n;

    const today = new Date().toISOString().slice(0, 10);
    summary.today_raw = (dailyCountsNb[today] || 0) + (dailyCountsMine[today] || 0);
    summary.today_nb = dailyCountsNb[today] || 0;
    summary.today_mine = dailyCountsMine[today] || 0;
    summary.total_mine = Object.values(dailyCountsMine).reduce((s, n) => s + n, 0);

    res.json({
      apps,
      summary,
      dailyCounts,        // total per day (nb + mine)
      dailyCountsNb,
      dailyCountsMine,
      dailyCountsTsenta: loadTsentaDailyCounts(), // Tsenta submissions per day
      source: src,
      lastSync,           // mtime of records_clean.json (ISO)
      mineMatched,        // # of nb records reclassified as my own applications
      mailbox: process.env.NB_MAILBOX || ''
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ─── Tsenta applications (read-only mirror) ───────────────────
 * Sourced from data/tsenta-apps.json (mirrored by the tsenta-daily
 * routine). Read-only: no reclassification, no refresh, no graphs.
 */
function loadTsentaApplications() {
  try {
    const p = path.join(CAREER_OPS_PATH, 'data', 'tsenta-apps.json');
    return JSON.parse(fs.readFileSync(p, 'utf-8'));
  } catch (_) {
    return { updated: null, summary: { total: 0, submitted: 0, failed: 0, in_flight: 0, today: 0, optimized: 0 }, apps: [] };
  }
}

// Tsenta submissions bucketed per applied-day (YYYY-MM-DD → count)
function loadTsentaDailyCounts() {
  try {
    const counts = {};
    for (const app of (loadTsentaApplications().apps || [])) {
      const at = app.appliedAt;
      if (at) counts[at.slice(0, 10)] = (counts[at.slice(0, 10)] || 0) + 1;
    }
    return counts;
  } catch (_) {
    return {};
  }
}

/* ─── Tsenta monthly credits (application quota) ───────────────
 * Balance mirrored from tsenta get-application-balance into
 * data/tsenta-credits.json. Time-sensitive fields (days left,
 * per-day target, goal-met) are recomputed here on every request
 * so they stay correct between balance refreshes.
 */
function loadTsentaCredits() {
  try {
    const p = path.join(CAREER_OPS_PATH, 'data', 'tsenta-credits.json');
    return JSON.parse(fs.readFileSync(p, 'utf-8'));
  } catch (_) {
    return null;
  }
}

function computeTsentaCredits() {
  const raw = loadTsentaCredits();
  if (!raw || !raw.monthly) return null;
  const m = raw.monthly;
  const limit = Number(m.limit) || 0;
  const used = Number(m.used) || 0;
  const remaining = (m.remaining != null) ? Number(m.remaining) : Math.max(0, limit - used);

  const DAY = 86400000;
  const utcMidnight = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const todayMid = utcMidnight(new Date());

  let daysRemaining = null, perDayTarget = null, cycleTotalDays = null, cycleElapsedDays = null;
  const cycleEnd = m.cycleEnd ? new Date(m.cycleEnd) : null;
  const cycleStart = m.cycleStart ? new Date(m.cycleStart) : null;

  if (cycleEnd && !isNaN(cycleEnd)) {
    // include today through the last usable day of the cycle
    daysRemaining = Math.max(1, Math.round((utcMidnight(cycleEnd) - todayMid) / DAY) + 1);
    perDayTarget = Math.ceil(remaining / daysRemaining);
  }
  if (cycleStart && cycleEnd && !isNaN(cycleStart) && !isNaN(cycleEnd)) {
    cycleTotalDays = Math.max(1, Math.round((utcMidnight(cycleEnd) - utcMidnight(cycleStart)) / DAY) + 1);
    cycleElapsedDays = Math.min(cycleTotalDays, Math.max(0, Math.round((todayMid - utcMidnight(cycleStart)) / DAY) + 1));
  }

  const today = new Date().toISOString().slice(0, 10);
  const todayCount = loadTsentaDailyCounts()[today] || 0;
  const goalMet = (perDayTarget != null) ? (todayCount >= perDayTarget) : null;

  return {
    limit, used, remaining,
    cycleStart: m.cycleStart || null,
    cycleEnd: m.cycleEnd || null,
    daysRemaining, perDayTarget, cycleTotalDays, cycleElapsedDays,
    todayCount, goalMet,
    total: (raw.total != null) ? raw.total : remaining,
    updated: raw.updated || null
  };
}

app.get('/api/tsenta-applications', (_req, res) => {
  try {
    const data = loadTsentaApplications();
    data.credits = computeTsentaCredits();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/pipeline', (_req, res) => {
  try {
    res.json(loadPipeline());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/report', (req, res) => {
  try {
    // Validate that path is a plain string (not array / object from qs parsing)
    const reportPath = req.query.path;
    if (!reportPath || typeof reportPath !== 'string') {
      return res.status(400).json({ error: 'path query param required (string)' });
    }

    // Allowlist: must resolve inside CAREER_OPS_PATH/reports/ and be a .md file
    const fullPath = path.resolve(CAREER_OPS_PATH, stripUpLevels(reportPath));
    const reportsPrefix = REPORTS_DIR + path.sep;

    if (!fullPath.startsWith(reportsPrefix) && fullPath !== REPORTS_DIR) {
      return res.status(403).json({ error: 'Access denied: must be inside reports/' });
    }
    if (path.extname(fullPath).toLowerCase() !== '.md') {
      return res.status(400).json({ error: 'Only .md report files may be served' });
    }

    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'Report not found' });
    }

    const content = fs.readFileSync(fullPath, 'utf-8');
    res.json({ content });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Serve a PDF from output/.
 * Allowlisted to CAREER_OPS_PATH/output/ and .pdf extension only.
 */
app.get('/api/pdf', (req, res) => {
  try {
    const pdfPath = req.query.path;
    if (!pdfPath || typeof pdfPath !== 'string') {
      return res.status(400).json({ error: 'path query param required (string)' });
    }

    const fullPath    = path.resolve(CAREER_OPS_PATH, stripUpLevels(pdfPath));
    const outputPrefix = OUTPUT_DIR + path.sep;

    if (!fullPath.startsWith(outputPrefix) && fullPath !== OUTPUT_DIR) {
      return res.status(403).json({ error: 'Access denied: must be inside output/' });
    }
    if (path.extname(fullPath).toLowerCase() !== '.pdf') {
      return res.status(400).json({ error: 'Only .pdf files may be served' });
    }
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'PDF not found' });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline');
    fs.createReadStream(fullPath).pipe(res);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Extract the PDF path from a report markdown file.
 * Looks for a line matching: **PDF:** output/xxx.pdf
 * or the link form: **PDF:** [text](output/xxx.pdf)
 */
app.get('/api/pdf-path', (req, res) => {
  try {
    const reportPath = req.query.report;
    if (!reportPath || typeof reportPath !== 'string') {
      return res.status(400).json({ error: 'report query param required (string)' });
    }

    const fullPath     = path.resolve(CAREER_OPS_PATH, stripUpLevels(reportPath));
    const reportsPrefix = REPORTS_DIR + path.sep;

    if (!fullPath.startsWith(reportsPrefix) && fullPath !== REPORTS_DIR) {
      return res.status(403).json({ error: 'Access denied: must be inside reports/' });
    }
    if (path.extname(fullPath).toLowerCase() !== '.md') {
      return res.status(400).json({ error: 'Only .md report files supported' });
    }
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'Report not found' });
    }

    const content = fs.readFileSync(fullPath, 'utf-8');

    // 1. Try explicit path in report. Handles multiple formats:
    //    **PDF:** output/file.pdf
    //    **PDF:** [label](output/file.pdf)
    //    **PDF:** ✅ `output/file.pdf`
    //    **PDF:** ✅ output/file.pdf
    //    Uses non-greedy [^\n]*? after **PDF:** to skip emoji/text and reach the path.
    const match = content.match(
      /\*\*PDF:\*\*[^\n]*?(?:\[[^\]]*\]\(([^)]+\.pdf)\)|`?([\w./\\-]+\.pdf)`?)/i,
    );
    if (match) {
      return res.json({ pdfPath: match[1] || match[2] });
    }

    // 2. Fallback: derive slug from report filename and scan output/ for a matching PDF.
    //    Report: 055-molina-analyst-risk-quality-reporting-2026-04-12.md
    //    PDF:    cv-molina-analyst-risk-quality-reporting-2026-04-12.pdf
    //    Strategy: strip leading "{num}-" from report basename, then find output/ file
    //    whose name contains that slug.
    const reportBasename = path.basename(fullPath, '.md');           // e.g. "055-molina-analyst-..."
    const slug = reportBasename.replace(/^\d+-/, '');                 // e.g. "molina-analyst-..."

    if (fs.existsSync(OUTPUT_DIR)) {
      const pdfs = fs.readdirSync(OUTPUT_DIR).filter(f => f.endsWith('.pdf'));

      // Exact slug match: cv-{slug}.pdf
      const exactMatch = pdfs.find(f => f === `cv-${slug}.pdf`);
      if (exactMatch) {
        return res.json({ pdfPath: `output/${exactMatch}` });
      }

      // Partial match: PDF filename contains the slug
      const partialMatch = pdfs.find(f => f.includes(slug));
      if (partialMatch) {
        return res.json({ pdfPath: `output/${partialMatch}` });
      }
    }

    res.json({ pdfPath: null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Open the folder containing a PDF in Windows Explorer with the file selected.
 * Only works on Windows (uses `explorer /select,<path>`).
 */
app.get('/api/open-pdf-location', (req, res) => {
  try {
    const pdfPath = req.query.path;
    if (!pdfPath || typeof pdfPath !== 'string') {
      return res.status(400).json({ error: 'path query param required' });
    }

    const fullPath = path.resolve(CAREER_OPS_PATH, stripUpLevels(pdfPath));
    const outputPrefix = OUTPUT_DIR + path.sep;

    if (!fullPath.startsWith(outputPrefix) && fullPath !== OUTPUT_DIR) {
      return res.status(403).json({ error: 'Access denied: must be inside output/' });
    }
    if (path.extname(fullPath).toLowerCase() !== '.pdf') {
      return res.status(400).json({ error: 'Only .pdf files supported' });
    }
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    // Windows: open Explorer with the file selected
    // Use backslashes and cmd /c start so Explorer comes to foreground
    const winPath = fullPath.replace(/\//g, '\\');
    exec(`cmd /c start "" explorer /select,"${winPath}"`, (err) => {
      if (err) console.error('[open-pdf-location] exec error:', err.message);
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Update application status ───────────────────────────────────────────────

const VALID_STATUSES = [
  'Evaluated', 'Applied', 'Responded', 'Interview',
  'Offer', 'Rejected', 'Discarded', 'SKIP',
];

/**
 * POST /api/update-status
 * Body: { number: 1, status: "Applied" }
 * Updates the status column for a matching row in applications.md
 */
/**
 * DELETE /api/application/:number
 * Soft-deletes an application:
 *   - removes the row from applications.md
 *   - marks pipeline.md entry as Discarded (preserves URL for dedup)
 *   - removes the appNumber entry from contacts.json
 *   - removes the appNumber entry from posted-dates.json
 *   - appends an audit row to data/deleted-applications.md
 *   - does NOT delete the report .md or PDF (audit trail preserved on disk)
 */
function deleteApplicationByNumber(number) {
    const result = { number, removed: { applications: false, pipeline: false, contacts: false, postedDates: false } };

    // 1) Remove row from applications.md (and capture it for audit)
    const appFile = path.join(CAREER_OPS_PATH, 'data', 'applications.md');
    let removedRow = null;
    if (fs.existsSync(appFile)) {
      const content = fs.readFileSync(appFile, 'utf-8');
      const lines = content.split('\n');
      const kept = [];
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('|') && !/^\|\s*[-:]/.test(trimmed) && !/^\|\s*#\s*\|/i.test(trimmed)) {
          let parts;
          if (trimmed.includes('\t')) {
            const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
            parts = inner.split('\t').map((p) => p.replace(/^\||\|$/g, '').trim());
          } else {
            parts = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|').map((p) => p.trim());
          }
          if (parts.length >= 1 && parseInt(parts[0], 10) === number) {
            removedRow = line;
            result.removed.applications = true;
            continue; // drop this row
          }
        }
        kept.push(line);
      }
      if (result.removed.applications) {
        fs.writeFileSync(appFile, kept.join('\n'), 'utf-8');
      }
    }

    // 2) Mark pipeline.md entry as Discarded (preserve URL for dedup history)
    const pipelineFile = path.join(CAREER_OPS_PATH, 'data', 'pipeline.md');
    if (fs.existsSync(pipelineFile)) {
      const pip = fs.readFileSync(pipelineFile, 'utf-8');
      const numToken = `#${String(number).padStart(3, '0')}`;
      const numTokenAlt = `#${number}`;
      const pipLines = pip.split('\n').map((line) => {
        if (line.startsWith('- [x] ') && (line.includes(numToken) || line.includes(numTokenAlt))) {
          // Append a deleted marker if not already present
          if (!line.includes('| Discarded |') && !line.includes('| DELETED |')) {
            result.removed.pipeline = true;
            return line + ' | DELETED via dashboard';
          }
        }
        return line;
      });
      if (result.removed.pipeline) {
        fs.writeFileSync(pipelineFile, pipLines.join('\n'), 'utf-8');
      }
    }

    // 3) Remove from contacts.json
    const contactsFile = path.join(CAREER_OPS_PATH, 'data', 'contacts.json');
    if (fs.existsSync(contactsFile)) {
      try {
        const obj = JSON.parse(fs.readFileSync(contactsFile, 'utf-8'));
        if (obj && Array.isArray(obj.applications)) {
          const before = obj.applications.length;
          obj.applications = obj.applications.filter((a) => Number(a.appNumber) !== number);
          if (obj.applications.length < before) {
            fs.writeFileSync(contactsFile, JSON.stringify(obj, null, 2), 'utf-8');
            result.removed.contacts = true;
          }
        }
      } catch (e) { /* ignore parse errors */ }
    }

    // 4) Remove from posted-dates.json
    const pdFile = path.join(CAREER_OPS_PATH, 'data', 'posted-dates.json');
    if (fs.existsSync(pdFile)) {
      try {
        const raw = JSON.parse(fs.readFileSync(pdFile, 'utf-8')) || {};
        const dates = raw.dates && typeof raw.dates === 'object' ? raw.dates : raw;
        const key = String(number);
        if (Object.prototype.hasOwnProperty.call(dates, key)) {
          delete dates[key];
          fs.writeFileSync(pdFile, JSON.stringify({ dates }, null, 2), 'utf-8');
          result.removed.postedDates = true;
        }
      } catch (e) { /* ignore */ }
    }

    // 4b) Remove from applied-dates.json
    const adFile = path.join(CAREER_OPS_PATH, 'data', 'applied-dates.json');
    if (fs.existsSync(adFile)) {
      try {
        const raw = JSON.parse(fs.readFileSync(adFile, 'utf-8')) || {};
        const dates = raw.dates && typeof raw.dates === 'object' ? raw.dates : raw;
        const key = String(number);
        if (Object.prototype.hasOwnProperty.call(dates, key)) {
          delete dates[key];
          fs.writeFileSync(adFile, JSON.stringify({ dates }, null, 2), 'utf-8');
        }
      } catch (e) { /* ignore */ }
    }

    // 5) Append audit log row to deleted-applications.md
    const auditFile = path.join(CAREER_OPS_PATH, 'data', 'deleted-applications.md');
    const auditHeader = `# Deleted Applications (audit log)\n\n| When | # | Original row from applications.md |\n|------|---|-----------------------------------|\n`;
    if (!fs.existsSync(auditFile)) {
      fs.writeFileSync(auditFile, auditHeader, 'utf-8');
    }
    const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const safeRow = (removedRow || '(row not found in applications.md)').replace(/\|/g, '\\|').replace(/\n/g, ' ');
    fs.appendFileSync(auditFile, `| ${ts} | ${number} | ${safeRow} |\n`, 'utf-8');

    return result;
}

app.delete('/api/application/:number', (req, res) => {
  try {
    const number = parseInt(req.params.number, 10);
    if (!Number.isFinite(number)) {
      return res.status(400).json({ error: 'invalid number' });
    }
    const result = deleteApplicationByNumber(number);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Bulk delete — select multiple unusable applications and remove at once.
// Reuses the same per-application cleanup (tracker row, contacts, posted/applied
// dates, pipeline marker, audit log) for each number.
app.post('/api/applications/bulk-delete', (req, res) => {
  try {
    const nums = Array.isArray(req.body && req.body.numbers) ? req.body.numbers : [];
    const parsed = [...new Set(nums.map((n) => parseInt(n, 10)).filter((n) => Number.isFinite(n)))];
    if (parsed.length === 0) {
      return res.status(400).json({ error: 'no valid numbers provided' });
    }
    const results = parsed.map((n) => deleteApplicationByNumber(n));
    const deleted = results.filter((r) => r.removed.applications).length;
    res.json({ ok: true, requested: parsed.length, deleted, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/update-status', (req, res) => {
  try {
    const { number, status } = req.body || {};
    if (!number || !status) {
      return res.status(400).json({ error: 'number and status are required' });
    }
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: `Invalid status. Must be one of: ${VALID_STATUSES.join(', ')}` });
    }

    const appFile = path.join(CAREER_OPS_PATH, 'data', 'applications.md');
    if (!fs.existsSync(appFile)) {
      return res.status(404).json({ error: 'applications.md not found' });
    }

    const content = fs.readFileSync(appFile, 'utf-8');
    const lines = content.split('\n');
    let updated = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line.startsWith('|')) continue;
      if (/^\|\s*[-:]/.test(line)) continue;
      if (/^\|\s*#\s*\|/i.test(line)) continue;

      // Parse the row number (first cell)
      let parts;
      if (line.includes('\t')) {
        const inner = line.replace(/^\|/, '').replace(/\|$/, '');
        parts = inner.split('\t').map((p) => p.replace(/^\||\|$/g, '').trim());
      } else {
        parts = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((p) => p.trim());
      }

      if (parts.length < 7) continue;
      const rowNum = parseInt(parts[0], 10);
      if (rowNum !== number) continue;

      // Found the row — replace status (column index 5) ONLY.
      // Do NOT touch the date column (index 1): that is the pipeline-added date.
      // The real submission date lives in data/applied-dates.json, set explicitly
      // via the "Applied on" picker in the pipeline tab.
      parts[5] = status;
      // Rebuild the line preserving original format
      lines[i] = '| ' + parts.join(' | ') + ' |';
      updated = true;
      break;
    }

    if (!updated) {
      return res.status(404).json({ error: `Application #${number} not found` });
    }

    fs.writeFileSync(appFile, lines.join('\n'), 'utf-8');
    res.json({ ok: true, number, status });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Job Posted Date (data/posted-dates.json) ──────────────────────────────────

const POSTED_DATES_PATH = path.join(CAREER_OPS_PATH, 'data', 'posted-dates.json');

function readPostedDates() {
  if (!fs.existsSync(POSTED_DATES_PATH)) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(POSTED_DATES_PATH, 'utf-8')) || {};
    // Accept both shapes: flat {"195": "2026-..."} OR wrapped {"dates": {"195": "..."}}
    if (raw && typeof raw === 'object' && raw.dates && typeof raw.dates === 'object') {
      return raw.dates;
    }
    return raw;
  } catch { return {}; }
}
function writePostedDates(obj) {
  // Always write in wrapped shape to match the canonical schema in CLAUDE.md / _profile.md
  fs.writeFileSync(POSTED_DATES_PATH, JSON.stringify({ dates: obj }, null, 2), 'utf-8');
}

app.get('/api/posted-dates', (_req, res) => {
  res.json({ dates: readPostedDates() });
});

app.post('/api/posted-date', (req, res) => {
  try {
    const { number, date } = req.body || {};
    if (number == null) return res.status(400).json({ error: 'number required' });
    // date can be ISO yyyy-mm-dd or empty string (to clear)
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: 'date must be YYYY-MM-DD or empty' });
    }
    const all = readPostedDates();
    if (!date) delete all[String(number)];
    else all[String(number)] = date;
    writePostedDates(all);
    res.json({ ok: true, number, date: date || null });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── Applied-On Date (data/applied-dates.json) ─────────────────────────────────
// The actual day the user submitted an application. Separate from the pipeline
// `date` column (when the row was added) and from posted-dates (when the job was
// posted). The Nb "mine" calendar attributes a submission to this date when set.

const APPLIED_DATES_PATH = path.join(CAREER_OPS_PATH, 'data', 'applied-dates.json');

function readAppliedDates() {
  if (!fs.existsSync(APPLIED_DATES_PATH)) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(APPLIED_DATES_PATH, 'utf-8')) || {};
    if (raw && typeof raw === 'object' && raw.dates && typeof raw.dates === 'object') {
      return raw.dates;
    }
    return raw;
  } catch { return {}; }
}
function writeAppliedDates(obj) {
  fs.writeFileSync(APPLIED_DATES_PATH, JSON.stringify({ dates: obj }, null, 2), 'utf-8');
}

app.get('/api/applied-dates', (_req, res) => {
  res.json({ dates: readAppliedDates() });
});

app.post('/api/applied-date', (req, res) => {
  try {
    const { number, date } = req.body || {};
    if (number == null) return res.status(400).json({ error: 'number required' });
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: 'date must be YYYY-MM-DD or empty' });
    }
    const all = readAppliedDates();
    if (!date) delete all[String(number)];
    else all[String(number)] = date;
    writeAppliedDates(all);
    res.json({ ok: true, number, date: date || null });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── Contact Outreach Status (data/contact-status.json) ────────────────────────

const CONTACT_STATUS_PATH = path.join(CAREER_OPS_PATH, 'data', 'contact-status.json');
const VALID_CONTACT_STATUSES = [
  'Not Started', 'Sent', 'Responded', 'No Response', 'Details Wrong', 'Skipped',
];

function readContactStatuses() {
  if (!fs.existsSync(CONTACT_STATUS_PATH)) return {};
  try { return JSON.parse(fs.readFileSync(CONTACT_STATUS_PATH, 'utf-8')) || {}; }
  catch { return {}; }
}

function writeContactStatuses(obj) {
  fs.writeFileSync(CONTACT_STATUS_PATH, JSON.stringify(obj, null, 2), 'utf-8');
}

/** GET /api/contact-statuses — returns { "62": "Sent", "67": "Not Started", ... } */
app.get('/api/contact-statuses', (_req, res) => {
  res.json({ statuses: readContactStatuses() });
});

/** POST /api/contact-status  Body: { number, status } */
app.post('/api/contact-status', (req, res) => {
  try {
    const { number, status } = req.body || {};
    if (number == null || !status) {
      return res.status(400).json({ error: 'number and status required' });
    }
    if (!VALID_CONTACT_STATUSES.includes(status)) {
      return res.status(400).json({ error: `Invalid status. Must be one of: ${VALID_CONTACT_STATUSES.join(', ')}` });
    }
    const all = readContactStatuses();
    all[String(number)] = status;
    writeContactStatuses(all);
    res.json({ ok: true, number, status });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Contacts (data/contacts.json) ───────────────────────────────────────────

/**
 * GET /api/contacts
 * Returns the contacts.json file contents or an empty shell if the file
 * hasn't been generated yet. The UI shows an empty-state in that case.
 */
app.get('/api/contacts', (_req, res) => {
  try {
    const p = path.join(CAREER_OPS_PATH, 'data', 'contacts.json');
    if (!fs.existsSync(p)) {
      return res.json({ generated_at: null, applications: [] });
    }
    const raw = fs.readFileSync(p, 'utf-8');
    res.json(JSON.parse(raw));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Outreach log (data/outreach_log.json) ───────────────────────────────────

/**
 * GET /api/outreach
 * Returns the LinkedIn outreach log — connection invites sent via Unipile —
 * or an empty shell if none have been sent yet. Read live each request.
 */
app.get('/api/outreach', (_req, res) => {
  try {
    const p = path.join(CAREER_OPS_PATH, 'data', 'outreach_log.json');
    if (!fs.existsSync(p)) {
      return res.json({ version: 1, events: [], sent_profiles: {} });
    }
    const raw = fs.readFileSync(p, 'utf-8');
    res.json(JSON.parse(raw));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Scan Config (portals.yml) ───────────────────────────────────────────────

const PORTALS_PATH = path.join(CAREER_OPS_PATH, 'portals.yml');

/**
 * GET /api/config
 * Returns the parsed portals.yml as JSON.
 */
app.get('/api/config', (_req, res) => {
  try {
    if (!fs.existsSync(PORTALS_PATH)) {
      return res.status(404).json({ error: 'portals.yml not found' });
    }
    const raw = fs.readFileSync(PORTALS_PATH, 'utf-8');
    const config = yaml.load(raw) || {};
    res.json({ config });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/config
 * Body: { config: { title_filter, search_queries, tracked_companies } }
 * Writes the config back to portals.yml.
 */
app.post('/api/config', (req, res) => {
  try {
    const { config } = req.body || {};
    if (!config) {
      return res.status(400).json({ error: 'config object required' });
    }

    // Read existing to preserve comments structure, then merge
    const yamlStr = yaml.dump(config, {
      lineWidth: 120,
      noRefs: true,
      quotingType: '"',
      forceQuotes: false,
    });

    // Add header comment
    const header = `# Portal Scanner Configuration
# Used by /career-ops scan to discover new offers automatically.
# Edited via Career Ops Dashboard on ${new Date().toISOString().split('T')[0]}
#
# HOW TO CUSTOMIZE:
#   Edit title_filter.positive with YOUR target role keywords
#   Add/remove companies in tracked_companies
#   Adjust search_queries for your preferred job boards
#   Set enabled: false on companies you don't care about

`;
    fs.writeFileSync(PORTALS_PATH, header + yamlStr, 'utf-8');
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── API 404 fallback (JSON, not HTML) ───────────────────────────────────────
// Any unmatched /api/* request returns JSON so clients don't get the
// "Unexpected token '<', '<!DOCTYPE'..." parse error in the browser.
app.use('/api', (req, res) => {
  res.status(404).json({ error: `No route for ${req.method} ${req.originalUrl}` });
});

// ─── Start ────────────────────────────────────────────────────────────────────

app.listen(PORT, HOST, () => {
  console.log('');
  console.log('  Career Ops Dashboard');
  console.log('  ─────────────────────────────────────────');
  console.log(`  URL:           http://localhost:${PORT}  (bound to ${HOST}:${PORT})`);
  console.log(`  Data source:   ${CAREER_OPS_PATH}`);
  const { demo } = loadApplications();
  if (demo) {
    console.log('  Mode:          demo (no applications.md found)');
    console.log('  Tip:           set CAREER_OPS_PATH env var to point to your career-ops directory');
  } else {
    console.log('  Mode:          live');
  }
  console.log('  ─────────────────────────────────────────');
  console.log('');
});
