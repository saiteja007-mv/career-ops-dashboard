import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT = path.resolve(__dirname, '..', 'career-ops-saas-pitch.pdf');

const COLORS = {
  ink: '#262522',
  body: '#403c37',
  muted: '#7a7268',
  accent: '#c96442',
  parchment: '#f5f4ed',
  rule: '#d8d2c4',
  rowAlt: '#faf8f2',
  tableHead: '#efe9da',
};

const PAGE = { margin: 56 };

const doc = new PDFDocument({
  size: 'LETTER',
  autoFirstPage: false,
  margins: { top: PAGE.margin, bottom: PAGE.margin, left: PAGE.margin, right: PAGE.margin },
  info: {
    Title: 'Career-Ops Cloud — SaaS Proposal',
    Author: 'Sai Teja Mothukuri',
    Subject: 'Proposal to build a hosted SaaS on top of career-ops',
    Keywords: 'career-ops, saas, proposal',
  },
});

const writeStream = fs.createWriteStream(OUTPUT);
doc.pipe(writeStream);

let PAGE_W = 0;
let CONTENT_W = 0;
let pageNumber = 0;

function startPage() {
  doc.addPage();
  pageNumber += 1;
  if (PAGE_W === 0) {
    PAGE_W = doc.page.width;
    CONTENT_W = PAGE_W - PAGE.margin * 2;
  }
}

function rule(y, color = COLORS.rule) {
  doc.save().moveTo(PAGE.margin, y).lineTo(PAGE_W - PAGE.margin, y)
    .lineWidth(0.5).strokeColor(color).stroke().restore();
}

function h1(text) {
  doc.moveDown(0.6);
  doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(20).text(text);
  doc.moveDown(0.2);
  rule(doc.y, COLORS.accent);
  doc.moveDown(0.6);
}

function h2(text) {
  doc.moveDown(0.7);
  doc.fillColor(COLORS.accent).font('Helvetica-Bold').fontSize(13).text(text);
  doc.moveDown(0.25);
}

function h3(text) {
  doc.moveDown(0.4);
  doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(11).text(text);
  doc.moveDown(0.15);
}

function p(text, opts = {}) {
  doc.fillColor(COLORS.body).font('Helvetica').fontSize(10.5)
    .text(text, { align: opts.align || 'left', lineGap: 2 });
}

function bullet(items) {
  doc.fillColor(COLORS.body).font('Helvetica').fontSize(10.5);
  items.forEach((item) => {
    doc.text(`•  ${item}`, { indent: 8, lineGap: 2 });
    doc.moveDown(0.15);
  });
}

function mono(text) {
  doc.fillColor(COLORS.body).font('Courier').fontSize(8.5).text(text, { lineGap: 1 });
}

function ensureSpace(neededHeight) {
  const bottom = doc.page.height - PAGE.margin;
  if (doc.y + neededHeight > bottom) {
    startPage();
  }
}

function table(headers, rows, columnWidths) {
  const totalUnits = columnWidths.reduce((a, b) => a + b, 0);
  const widths = columnWidths.map((u) => (u / totalUnits) * CONTENT_W);
  const rowPadX = 6;
  const rowPadY = 5;

  function drawRow(cells, opts = {}) {
    const isHeader = !!opts.header;
    doc.font(isHeader ? 'Helvetica-Bold' : 'Helvetica').fontSize(isHeader ? 9.5 : 9.5);
    const cellHeights = cells.map((cell, i) => {
      const w = widths[i] - rowPadX * 2;
      return doc.heightOfString(String(cell), { width: w, lineGap: 1 });
    });
    const rowH = Math.max(...cellHeights) + rowPadY * 2;

    ensureSpace(rowH + 4);
    const y = doc.y;
    let x = PAGE.margin;

    const fill = isHeader ? COLORS.tableHead : (opts.alt ? COLORS.rowAlt : null);
    if (fill) {
      doc.save().rect(PAGE.margin, y, CONTENT_W, rowH).fill(fill).restore();
    }

    cells.forEach((cell, i) => {
      doc.fillColor(isHeader ? COLORS.ink : COLORS.body)
        .font(isHeader ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5);
      doc.text(String(cell), x + rowPadX, y + rowPadY, {
        width: widths[i] - rowPadX * 2,
        lineGap: 1,
      });
      x += widths[i];
    });

    doc.save().moveTo(PAGE.margin, y + rowH).lineTo(PAGE.margin + CONTENT_W, y + rowH)
      .lineWidth(0.4).strokeColor(COLORS.rule).stroke().restore();

    doc.y = y + rowH;
  }

  drawRow(headers, { header: true });
  rows.forEach((row, idx) => drawRow(row, { alt: idx % 2 === 1 }));
  doc.moveDown(0.6);
}

function calloutBox(title, text) {
  ensureSpace(80);
  const startY = doc.y;
  const boxX = PAGE.margin;
  const boxW = CONTENT_W;

  doc.font('Helvetica-Bold').fontSize(10);
  const titleH = doc.heightOfString(title, { width: boxW - 24 });
  doc.font('Helvetica').fontSize(10);
  const bodyH = doc.heightOfString(text, { width: boxW - 24, lineGap: 2 });
  const boxH = titleH + bodyH + 28;

  doc.save()
    .roundedRect(boxX, startY, boxW, boxH, 4)
    .fill(COLORS.parchment)
    .restore();

  doc.save()
    .moveTo(boxX, startY).lineTo(boxX, startY + boxH)
    .lineWidth(2.5).strokeColor(COLORS.accent).stroke()
    .restore();

  doc.fillColor(COLORS.accent).font('Helvetica-Bold').fontSize(10)
    .text(title, boxX + 14, startY + 10, { width: boxW - 24 });
  doc.fillColor(COLORS.body).font('Helvetica').fontSize(10)
    .text(text, boxX + 14, doc.y + 4, { width: boxW - 24, lineGap: 2 });

  doc.y = startY + boxH + 10;
}

// ============================================================
// COVER PAGE
// ============================================================
startPage();

const coverTopY = doc.page.height * 0.18;
doc.y = coverTopY;

doc.fillColor(COLORS.accent).font('Helvetica-Bold').fontSize(11)
  .text('PROPOSAL', { align: 'left', characterSpacing: 3 });
doc.moveDown(0.4);

doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(36)
  .text('Career-Ops Cloud', { align: 'left' });
doc.moveDown(0.1);

doc.fillColor(COLORS.body).font('Helvetica').fontSize(15)
  .text('A hosted, multi-tenant SaaS built on top of', { align: 'left' });
doc.fillColor(COLORS.body).font('Helvetica-Oblique').fontSize(15)
  .text('the open-source career-ops project by Santiago Ferrer.', { align: 'left' });

doc.moveDown(2);
rule(doc.y, COLORS.accent);
doc.moveDown(1);

doc.fillColor(COLORS.muted).font('Helvetica').fontSize(10).text('PREPARED FOR');
doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(13)
  .text('Santiago Ferrer  ·  santifer.io');
doc.moveDown(0.8);

doc.fillColor(COLORS.muted).font('Helvetica').fontSize(10).text('PREPARED BY');
doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(13)
  .text('Sai Teja Mothukuri');
doc.moveDown(0.8);

doc.fillColor(COLORS.muted).font('Helvetica').fontSize(10).text('DATE');
doc.fillColor(COLORS.ink).font('Helvetica').fontSize(11)
  .text(new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }));

const footerY = doc.page.height - PAGE.margin - 30;
doc.y = footerY;
rule(doc.y, COLORS.rule);
doc.moveDown(0.4);
doc.fillColor(COLORS.muted).font('Helvetica-Oblique').fontSize(9)
  .text('Confidential — shared in good faith for discussion. No commitment implied on either side.', { align: 'center' });

// ============================================================
// EXECUTIVE SUMMARY
// ============================================================
startPage();
h1('Executive summary');

p(`Career-Ops Cloud is a proposed multi-tenant web application that takes the local-first job-search workflow you built in career-ops and packages it as a hosted SaaS for users who can't or won't run a CLI. Same core modes — research, evaluate, apply, follow-up — same Claude-driven pipeline, but managed.`);
doc.moveDown(0.5);
p(`This document outlines the proposed architecture, cloud services, pricing tiers, unit economics, and 12-month budget. It is shared with you first because the MIT license permits this work without your involvement, but I would much rather build it with your blessing — and ideally, with you involved at whatever depth you want.`);

doc.moveDown(0.6);
calloutBox(
  'The ask',
  'Read this plan. Tell me which of these four paths fits you best: (1) co-founder/advisor with equity, (2) revenue share with attribution, (3) clean attribution with you uninvolved, or (4) you would prefer I do not pursue this. I will not write any cloud code until I hear from you.'
);

h2('Why this exists');
bullet([
  'career-ops is excellent but requires Claude Code, terminal comfort, and self-hosting — most job seekers cannot get past step one.',
  'There is a clear, paid market for AI job-search tools (Teal, Huntr, Simplify, JobScan all charge $10–50/mo).',
  'Your CLI-first architecture maps almost cleanly onto a backend job-runner; the data model already exists in markdown.',
  'A hosted version expands the user base 100x without diluting the local tool, which can keep evolving for power users.',
]);

h2('What this is not');
bullet([
  'Not a fork or rebrand of career-ops. Distinct product name, distinct repo, clear attribution.',
  'Not a way to monetize without you. Three of the four paths involve your direct participation.',
  'Not a competing tool. The local CLI stays for power users; the cloud version targets a different audience.',
]);

// ============================================================
// PRODUCT VISION
// ============================================================
startPage();
h1('Product vision & target users');

h2('Core promise');
p(`Upload a resume, set target roles, and let an AI agent find, evaluate, and help you apply to relevant jobs every day. All from a browser, no setup. The same intelligence that career-ops applies locally, run in the cloud against curated job listings APIs.`);

h2('Primary user segments');
table(
  ['Segment', 'Description', 'Why they pay'],
  [
    ['Active job seekers', 'Mid-career professionals doing a focused 1–3 month search', 'Save hours per week; better-fit applications'],
    ['Career switchers', 'Bootcamp grads, industry pivots, returning-to-work', 'Need help framing transferable skills'],
    ['Passive lookers', 'Currently employed, watching the market', 'Low-effort opportunity surfacing'],
    ['Career coaches (B2B)', 'Coaches managing 10–50 clients', 'White-label dashboards, cohort analytics'],
    ['Bootcamps (B2B)', 'Coding bootcamps with placement teams', 'Track student outcomes, batch tools'],
  ],
  [3, 5, 4]
);

h2('Differentiation vs. existing tools');
bullet([
  'Teal / Huntr: tracking-first, AI bolted on. Career-Ops Cloud is AI-first, with the agent doing the work.',
  'Simplify: autofills applications. Career-Ops Cloud goes upstream — picks the right jobs to apply to.',
  'JobScan: one-shot resume scoring. Career-Ops Cloud is a continuous workflow.',
  'ChatGPT / Claude direct: no memory of your search, no tracking, no integrations. We package the loop.',
]);

// ============================================================
// ARCHITECTURE
// ============================================================
startPage();
h1('Architecture');

p(`Standard 3-tier serverless SaaS with a separate background worker for long-running AI pipelines. Built around Supabase as the data plane (Postgres + Auth + Storage + Realtime) and Vercel for the user-facing app.`);

doc.moveDown(0.4);
h2('System diagram');

const diagram = `
                    USERS (browser)
                          |
                  Cloudflare (DNS, CDN, WAF, bot protection)
                          |
        +-----------------+------------------+
        |                                    |
    Vercel (Next.js 15)                Stripe Webhooks
    - Marketing pages                  - Billing events
    - App + API routes                 - Tax, invoicing
    - Edge middleware (auth)           - Customer Portal
        |
        +---> Supabase Auth (Google + email OTP)
        |
        +---> Supabase Postgres (RLS per user)
        |     - users, profiles, applications,
        |     - contacts, reports, jobs, runs,
        |     - subscriptions, usage_events
        |
        +---> Supabase Storage (resumes, PDFs)
        |
        +---> Upstash Redis (BullMQ queues, rate limits)
                          |
                          v
                Background Worker (Fly.io)
                - AI pipelines (long-running)
                - Job listings refresh
                - Email sequences
                          |
        +-----------------+------------------+
        |                                    |
    Anthropic Claude                JSearch / Adzuna API
    - Sonnet 4.6 (eval, write)      - Curated listings
    - Haiku 4.5 (parse, classify)   - No scraping
    - Prompt caching, Batch API

Observability: Sentry (errors) + Axiom (logs) + PostHog (product)
Email:         Resend (transactional) + Loops (lifecycle)
`;

mono(diagram);

doc.moveDown(0.4);
h2('Why this shape');
bullet([
  'Vercel handles fast user requests (<10s). Anything longer goes to the worker.',
  'Supabase Row-Level Security gives per-user data isolation with one policy per table.',
  'Upstash Redis is serverless — no idle cost, scales to zero overnight.',
  'Worker on Fly.io can run 5+ minute AI loops without Vercel timeouts.',
  'JSearch/Adzuna avoid the LinkedIn scraping legal minefield.',
]);

// ============================================================
// USER FLOWS
// ============================================================
startPage();
h1('Critical user flows');

h2('Flow A — Signup & onboarding');
mono(`
User -> /signup -> Supabase Auth (Google OAuth)
    -> JWT issued, cookie set
    -> Redirect to /onboarding
    -> Upload resume -> Supabase Storage
    -> Background job: Haiku 4.5 parses resume to JSON profile
    -> User picks 3 target roles -> profiles table
    -> Free tier active by default
    -> Redirect to /dashboard
`);

h2('Flow B — "Find me jobs" (the core AI loop)');
mono(`
User clicks "Run job search"
    |
    v
Vercel API: POST /api/runs
    -> Check user's plan + usage_events (rate limit)
    -> Insert row in runs table (status=queued)
    -> Push job to BullMQ
    -> Return 202 + run_id
    |
    v
Background worker
    -> Pull profile + preferences
    -> Call JSearch API (50–100 listings)
    -> For each listing: Sonnet 4.6 evaluates fit (cached prompt)
    -> Top 10 -> Claude generates tailored cover letter draft
    -> Write results to job_matches table
    -> Update run status=complete
    -> Realtime push -> frontend refreshes
`);

h2('Flow C — Subscription upgrade');
mono(`
User clicks "Upgrade to Pro"
    -> POST /api/checkout (Vercel)
    -> Stripe Checkout session created
    -> User redirected to Stripe-hosted page
    -> Pays -> Stripe webhook -> /api/webhooks/stripe
    -> Verify signature -> upsert subscriptions row
    -> Set plan = 'pro' on user
    -> Redirect /dashboard with new limits
`);

// ============================================================
// CLOUD SERVICES
// ============================================================
startPage();
h1('Cloud services breakdown');

p('Each service was picked for the smallest reliable surface area at MVP scale, with a clear upgrade path as usage grows.');

doc.moveDown(0.3);
table(
  ['Service', 'Role', 'Why this one'],
  [
    ['Cloudflare', 'DNS, CDN, WAF, bot protection', 'Free tier covers MVP; bot rules essential since job sites pay attention to scrapers.'],
    ['Vercel', 'Next.js host, serverless API, edge middleware', 'Best Next.js DX, generous free tier, $20/seat Pro.'],
    ['Supabase', 'Postgres + Auth + Storage + Realtime', 'Single vendor for 4 needs; RLS gives clean tenant isolation; portable Postgres underneath.'],
    ['Upstash Redis', 'Job queue (BullMQ) + rate limiting', 'Serverless, pay-per-request — fits Vercel\'s model.'],
    ['Fly.io', 'Long-running background workers', 'Vercel functions cap at 5–15 min; AI pipelines need more.'],
    ['Anthropic API', 'LLMs for evaluation, CV tailoring, cover letters', 'Pipeline is already Claude-shaped; cost-tunable across Opus/Sonnet/Haiku.'],
    ['JSearch / Adzuna', 'Job listings', 'Legitimate API access avoids LinkedIn/Indeed ToS issues.'],
    ['Stripe', 'Payments, subscriptions, tax, invoicing', 'Industry standard; Stripe Tax handles VAT/GST automatically.'],
    ['Resend', 'Transactional email', 'Cheapest with good DX; React Email templates.'],
    ['Loops', 'Lifecycle marketing', 'Cheaper than Customer.io at MVP scale.'],
    ['Sentry', 'Error tracking', '$26/mo team plan; non-negotiable past launch.'],
    ['Axiom', 'Log aggregation', 'Generous free tier, queryable.'],
    ['PostHog', 'Product analytics, flags, session replay', 'Replaces Mixpanel + LaunchDarkly + FullStory in one tool.'],
    ['Better Stack', 'Uptime monitoring + status page', '$25/mo.'],
  ],
  [3, 4, 6]
);

// ============================================================
// PRICING TIERS
// ============================================================
startPage();
h1('Pricing tiers');

p('Career-search SaaS comps (Teal $29, Huntr $9.99–24, Simplify Pro $19.99, JobScan $49.95) cluster $10–50/mo. Pro tier anchored at $19/mo to undercut Teal by ~35%, with Career+ capturing power users and Teams unlocking B2B.');

doc.moveDown(0.4);
table(
  ['Feature', 'Free', 'Pro  $19/mo', 'Career+  $39/mo', 'Teams  $15/seat'],
  [
    ['AI job runs / month', '5', '75', 'Unlimited (fair use 500)', '75 / seat'],
    ['Tracked applications', '25', 'Unlimited', 'Unlimited', 'Unlimited'],
    ['Resume versions', '1', '5', 'Unlimited', 'Unlimited'],
    ['AI cover letters / mo', '3', '50', 'Unlimited', '50 / seat'],
    ['AI CV tailoring', 'No', 'Yes', 'Yes', 'Yes'],
    ['Interview prep AI', 'No', 'Basic', 'Full (mock interviews)', 'Full'],
    ['Salary negotiation coach', 'No', 'No', 'Yes', 'Yes'],
    ['Recruiter contact CRM', '10', '500', 'Unlimited', 'Unlimited'],
    ['Outreach email drafts', '5 / mo', '100 / mo', 'Unlimited', 'Unlimited'],
    ['Job board sources', '1', '5', 'All (10+)', 'All'],
    ['PDF exports', 'Watermarked', 'Clean', 'Clean + branded', 'Clean + team-branded'],
    ['Browser extension', 'No', 'Yes', 'Yes', 'Yes'],
    ['Priority support', 'Community', 'Email', 'Email + chat', 'Slack channel'],
    ['Coach / admin seat', '—', '—', '—', 'Yes'],
    ['Cohort dashboards', '—', '—', '—', 'Yes'],
  ],
  [4, 2, 2.5, 3, 2.5]
);

doc.moveDown(0.3);
h2('Annual discount');
p('20% off annual plans. Improves cashflow and crushes churn — particularly important for job-search SaaS, where users naturally churn after they land a role.');

h2('À-la-carte add-ons');
bullet([
  'AI Top-up pack: $5 for 25 extra runs (covers heavy weeks).',
  '1:1 human coach session: $99 (you keep ~$30; partner coaches keep $69).',
  'Annual review pack: $49 one-time (year-end portfolio refresh).',
]);

// ============================================================
// COST ESTIMATES
// ============================================================
startPage();
h1('Infrastructure cost estimates');

p('Assumptions: average AI job-search run uses ~80k input + 12k output tokens. With prompt caching, an average run costs ~$0.12 (Sonnet 4.6, with hot cache). Free user does 5 runs/mo (~$0.60); Pro user does ~50 runs/mo (~$6).');

doc.moveDown(0.3);
h2('Scale 1 — MVP / 100 users (~10 paid)');
table(
  ['Item', 'Cost / mo', 'Notes'],
  [
    ['Vercel Pro', '$20', '1 seat'],
    ['Supabase Pro', '$25', 'Daily backups, 8GB DB'],
    ['Upstash Redis', '$0–10', 'Pay-as-you-go'],
    ['Fly.io worker', '$5', 'Shared CPU, 512MB'],
    ['Cloudflare', '$0', 'Free tier'],
    ['Anthropic API', '$60', '~590 runs total'],
    ['JSearch (RapidAPI)', '$30', 'Basic plan'],
    ['Stripe fees', '$8', '2.9% + $0.30 × 10 paid users × $25'],
    ['Resend', '$0', 'Free <3k emails'],
    ['Sentry', '$26', 'Team'],
    ['PostHog', '$0', 'Free tier'],
    ['Domain, misc', '$1', 'Annualized'],
    ['TOTAL', '~$175 / mo', 'Revenue ~$250 → tight margins. Validation phase.'],
  ],
  [4, 3, 6]
);

h2('Scale 2 — Growth / 1,000 users (~150 paid)');
table(
  ['Item', 'Cost / mo'],
  [
    ['Vercel Pro (2 seats)', '$40'],
    ['Supabase Pro + add-ons', '$50'],
    ['Upstash Redis', '$30'],
    ['Fly.io workers (autoscale)', '$40'],
    ['Cloudflare Pro', '$20'],
    ['Anthropic API (~7,500 runs)', '$900'],
    ['JSearch Pro', '$100'],
    ['Stripe fees', '$155'],
    ['Resend Pro', '$20'],
    ['Sentry', '$80'],
    ['Loops', '$49'],
    ['Better Stack', '$25'],
    ['TOTAL', '~$1,510 / mo  (revenue ~$3,750 → ~60% margin)'],
  ],
  [6, 4]
);

// ============================================================
// COST SCALE 3 + UNIT ECONOMICS
// ============================================================
startPage();

h2('Scale 3 — Established / 10,000 users (~1,500 paid)');
table(
  ['Item', 'Cost / mo'],
  [
    ['Vercel Pro / Enterprise', '$200–400'],
    ['Supabase Team', '$599'],
    ['Upstash Redis', '$150'],
    ['Workers (autoscale)', '$300'],
    ['Cloudflare Business', '$200'],
    ['Anthropic API (~75k runs)', '$7,500–9,000'],
    ['JSearch / Adzuna Enterprise', '$500'],
    ['Stripe fees', '$1,400'],
    ['Email (Resend + Loops)', '$200'],
    ['Sentry Business', '$200'],
    ['PostHog (paid)', '$450'],
    ['Better Stack', '$100'],
    ['Misc tooling', '$150'],
    ['TOTAL', '~$11,000–14,000 / mo  (revenue ~$37,500 → ~65% margin)'],
  ],
  [6, 4]
);

h1('Unit economics');

p('Per-user economics drive every pricing and architecture decision below.');
doc.moveDown(0.3);

table(
  ['Metric', 'Pro user ($19)', 'Career+ user ($39)'],
  [
    ['Revenue', '$19.00', '$39.00'],
    ['Stripe fee', '–$0.85', '–$1.43'],
    ['AI API cost (avg)', '–$6.00', '–$12.00'],
    ['Job listings API (allocated)', '–$0.50', '–$0.80'],
    ['Infra (allocated)', '–$1.00', '–$1.50'],
    ['Email + observability', '–$0.30', '–$0.40'],
    ['Gross profit / user', '~$10.35', '~$22.87'],
    ['Gross margin', '~54 %', '~59 %'],
  ],
  [5, 3, 3]
);

calloutBox(
  'Why margin starts below industry-standard SaaS (70–80%)',
  'LLM costs are the structural reality of AI apps. Two levers close the gap: (1) aggressive prompt caching plus Haiku for cheap operations cuts ~40–50% of AI cost; (2) Batch API on non-time-sensitive runs is 50% off. Both are in the architecture from day one.'
);

// ============================================================
// 12-MONTH BUDGET + ROADMAP
// ============================================================
startPage();
h1('12-month budget & roadmap');

h2('Total cash outlay scenarios');
table(
  ['Path', 'Realistic 12-month spend'],
  [
    ['Solo build (just me + Claude Code)', '$5,000 – $10,000  (mostly infra + Anthropic + LLC + privacy templates)'],
    ['One contractor engineer for MVP', '$30,000 – $50,000  (10–14 weeks at contractor rates)'],
    ['Full-time engineer + me, year 1', '$80,000 – $150,000  (one mid-level salary + infra + tooling)'],
  ],
  [4, 6]
);

h2('Phased roadmap');
table(
  ['Phase', 'Duration', 'Deliverables'],
  [
    ['Phase 0 — Decide', '2 weeks', 'Your decision; product name; trademark check; LLC; Stripe Atlas'],
    ['Phase 1 — Foundation', '3 weeks', 'Next.js scaffold; Supabase Auth + DB schema; port dashboard UI to multi-tenant'],
    ['Phase 2 — Core AI loop', '3 weeks', 'BullMQ + worker; one career-ops mode (research) running end-to-end'],
    ['Phase 3 — Billing & launch', '2 weeks', 'Stripe Checkout + webhooks; pricing page; private beta with 20 users'],
    ['Phase 4 — Remaining modes', '4 weeks', 'Apply mode; follow-up mode; resume tailoring; cover letters'],
    ['Phase 5 — Public launch', '2 weeks', 'Product Hunt; SEO content; affiliate program; first paid users'],
    ['Phase 6 — Teams', '4 weeks', 'B2B onboarding; coach dashboards; cohort analytics; first 2 bootcamp deals'],
  ],
  [3, 2, 6]
);

h2('Customer acquisition');
bullet([
  'SEO content (blog: salary negotiation, CV templates, interview prep) — slow but cheap, owned channel.',
  'Reddit (r/jobs, r/cscareerquestions) organic posts — high ROI when authentic.',
  'Product Hunt launch — one-time spike, ~500 trial signups typical.',
  'Affiliate program (career coaches, YouTubers) — 30% revenue share.',
  'B2B outreach to bootcamps + coaching collectives — long sales cycle, high LTV.',
]);

h2('Targets year 1');
bullet([
  'Month 3: private beta, 20 users, 5 paid.',
  'Month 6: public launch, 500 users, 50 paid (~$1,200 MRR).',
  'Month 9: 2,000 users, 200 paid (~$5,000 MRR).',
  'Month 12: 5,000 users, 600 paid + 2 B2B contracts (~$15,000 MRR).',
]);

// ============================================================
// RISKS
// ============================================================
startPage();
h1('Risks & mitigations');

table(
  ['Risk', 'Likelihood', 'Mitigation'],
  [
    ['LLM cost runaway from buggy loops', 'High', 'Per-user usage caps from day one; Anthropic spending alerts; circuit breakers in worker.'],
    ['LinkedIn / Indeed ToS issues', 'Medium', 'Use only API-licensed listings (JSearch, Adzuna). No scraping ever. Disclose data sources.'],
    ['GDPR exposure (resumes are PII)', 'High', 'EU-region storage; data deletion endpoint; DPA template; clear privacy policy from launch.'],
    ['AI hallucination -> bad advice', 'Medium', 'All AI outputs marked "draft, review before sending"; never auto-submit applications.'],
    ['Churn after users land a job', 'High', '"Career maintenance" $5/mo lifetime tier; annual plans with discount; team / coach plans.'],
    ['Anthropic price increases', 'Medium', 'Architecture supports model swapping; start with Sonnet, drop to Haiku where quality permits.'],
    ['Vendor lock-in (Supabase / Vercel)', 'Low', 'Postgres + Next.js are portable. Worst case, lift-and-shift to Render + RDS in a week.'],
    ['Competitive entrance (OpenAI Jobs?)', 'Medium', 'Move fast; build distribution moat through coach + bootcamp partnerships, not just product.'],
    ['Brand confusion with career-ops', 'Medium', 'Distinct product name + clear "built on" attribution; trademark our name early.'],
  ],
  [4, 2, 6]
);

h2('Legal preflight checklist');
bullet([
  'Confirm career-ops MIT license obligations — include LICENSE notice in any redistributed code.',
  'Choose distinct product name; check USPTO + EUIPO + domain availability before any branding.',
  'Form LLC (Stripe Atlas, ~$500); open business bank.',
  'Sign Anthropic commercial agreement; set production usage caps.',
  'Privacy Policy + ToS via Termly or iubenda (~$15/mo) before public launch.',
  'Decide data residency: US-only first, EU later when GDPR readiness is solid.',
  'E&O / cyber liability insurance once handling 1,000+ users with PII.',
]);

// ============================================================
// PATH FORWARD
// ============================================================
startPage();
h1('Path forward — your options');

p('I have intentionally not written any cloud or multi-tenant code, and I will not until I hear from you. The four paths below are listed in order of my preference, but pick whichever fits your life.');

doc.moveDown(0.4);
calloutBox(
  '1.  Co-founder / advisor with meaningful equity',
  'You stay involved at whatever depth you want — strategic input, code review, or just lending your voice to the brand. Equity range I have in mind: 10–25% depending on time commitment. We work out a vesting schedule.'
);

calloutBox(
  '2.  Revenue share + attribution',
  '10–15% of net hosted revenue paid quarterly, in perpetuity, plus prominent "powered by career-ops by Santiago Ferrer" attribution in the product. You stay fully uninvolved operationally. I bear all build risk.'
);

calloutBox(
  '3.  Clean attribution, no involvement',
  'Strict MIT license compliance: copyright notice preserved, attribution link in product footer, public credits page. No further obligation either way.'
);

calloutBox(
  '4.  You would prefer I do not pursue this',
  'Completely valid. In that case I will either (a) shelve the SaaS idea entirely, or (b) do a clean-room rewrite of just the conceptual approach without using career-ops code. I will not proceed with a hosted version against your wishes, even though MIT permits it — your goodwill matters more than the legal right.'
);

h2('Whatever you decide');
bullet([
  'I will not use "career-ops" or any close variant as the product name.',
  'I will not fork the repo into a private one.',
  'I will not advertise this as career-ops, even loosely.',
  'I will keep using and supporting the local CLI version personally.',
]);

doc.moveDown(0.6);
rule(doc.y, COLORS.accent);
doc.moveDown(0.5);

h2('How to respond');
p('No rush. A week or two is fine — I would rather wait and get this right than start without you. I am happy to:');
bullet([
  'Jump on a call (any timezone — I will work around yours).',
  'Keep it asynchronous over email if that is easier.',
  'Send additional materials (Postgres schema, deeper cost model, anything).',
]);

doc.moveDown(0.5);
p('Thank you for reading this. And thank you, regardless of your answer, for releasing career-ops in the first place. It has genuinely changed how I think about this problem.', { align: 'left' });

doc.moveDown(1);
doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(11).text('— Sai Teja Mothukuri');
doc.fillColor(COLORS.muted).font('Helvetica').fontSize(10)
  .text('github.com/saiteja007-mv  ·  career-ops-dashboard maintainer');

doc.end();

writeStream.on('finish', () => {
  const stat = fs.statSync(OUTPUT);
  console.log(`Generated ${OUTPUT}`);
  console.log(`Size: ${(stat.size / 1024).toFixed(1)} KB`);
  console.log(`Pages: ${pageNumber}`);
});
