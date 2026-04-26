# career-ops-dashboard

A self-hosted web dashboard for the [career-ops](https://github.com/santifer/career-ops) AI job search pipeline. Anthropic-styled UI for tracking applications, scores, contacts, outreach status, and PDF resumes — all reading directly from your local career-ops project files.

<p align="center">
  <img src="./docs/dashboard-light.png" alt="Career Ops Dashboard — light theme" width="49%" />
  <img src="./docs/dashboard-dark.png"  alt="Career Ops Dashboard — dark theme"  width="49%" />
</p>
<p align="center"><sub>Light + dark themes — toggle from the top right.</sub></p>

## Tour

### Pipeline — sortable table of every evaluated job
![Pipeline view](./docs/dashboard-pipeline.png)

### Contacts — pre-drafted LinkedIn / email outreach per company
![Contacts view](./docs/dashboard-contacts.png)

### Config — visually edit `portals.yml` (filters, queries, tracked companies)
![Config view](./docs/dashboard-config.png)

## Features

- **Pipeline view** — sortable table of every evaluated job with score, status, posted date, outreach state, and tailored PDF
- **Inline status editing** — click any badge to update Status (Applied / Interview / Offer / etc.) or Outreach (Sent / Responded / Details Wrong / Skipped)
- **Outreach panel** — slide-in contacts panel per job, with copy-paste-ready LinkedIn Connect / InMail / Email drafts
- **Report viewer** — markdown evaluation reports rendered in a slide-in panel with sanitized HTML
- **PDF viewer + folder open** — preview tailored CVs in-browser or jump to the folder in your file explorer
- **Pending URLs view** — what's queued in `data/pipeline.md` waiting to be evaluated
- **Scan config editor** — visually edit `portals.yml` (title filters, search queries, tracked companies)
- **Light + dark theme** with persistent preference

## Requirements

- **Node.js ≥ 18**
- A local clone of the [career-ops](https://github.com/santifer/career-ops) project on your machine, set up with at least `cv.md`, `config/profile.yml`, `data/applications.md`

## Quick start

```bash
git clone https://github.com/saiteja007-mv/career-ops-dashboard
cd career-ops-dashboard
npm run setup       # interactive — asks for your career-ops path
npm start           # then open http://localhost:3000
```

Or, on Windows, double-click `dashboard.local.bat` after setup.

### Setting up via Claude Code (zero-touch)

If you use [Claude Code](https://claude.com/claude-code) with both repos cloned side-by-side, just say:

> "Set up career-ops-dashboard pointing at my career-ops repo."

Claude reads [CLAUDE.md](./CLAUDE.md) and runs setup automatically.

## Configuration

Edit `.env` (created by `setup.mjs`) or copy `.env.example` and fill in:

```
CAREER_OPS_PATH=/absolute/path/to/career-ops
PORT=3000
```

## Architecture

```
career-ops-dashboard/        career-ops/  (separate repo)
├── server.js          ───>  ├── data/applications.md
├── public/                  ├── data/pipeline.md
│   ├── index.html           ├── data/contacts.json
│   ├── app.js               ├── data/contact-status.json
│   └── styles.css           ├── data/posted-dates.json
├── setup.mjs                ├── reports/*.md
├── package.json             ├── output/*.pdf
└── .env                     └── portals.yml
```

The dashboard reads from those paths; it does **not** modify your CV, profile, or evaluation reports. All it writes back is dashboard-state files (`contact-status.json`, `posted-dates.json`) and edits `applications.md` only when you change a status badge.

## API endpoints

| Method | Path | Purpose |
|--------|------|---------|
| GET    | `/api/applications`   | List of all evaluated jobs |
| GET    | `/api/metrics`        | Aggregate counts + score buckets |
| GET    | `/api/pipeline`       | Pending URLs from pipeline.md |
| GET    | `/api/report?path=…`  | Raw markdown report |
| GET    | `/api/pdf?path=…`     | Stream tailored PDF |
| GET    | `/api/pdf-path?report=…` | Resolve which PDF belongs to a report |
| GET    | `/api/open-pdf-location?path=…` | Open PDF in OS file explorer (Windows: `explorer /select`) |
| GET    | `/api/contacts`       | Contacts + drafted messages |
| GET    | `/api/contact-statuses` | Outreach status map |
| POST   | `/api/contact-status` | Update outreach status for one app |
| GET    | `/api/posted-dates`   | Job-posted-date map |
| POST   | `/api/posted-date`    | Update posted date for one app |
| POST   | `/api/update-status`  | Update application status (Applied / Interview / etc.) |
| GET    | `/api/config`         | Read parsed `portals.yml` |
| POST   | `/api/config`         | Write `portals.yml` |

## Contributing

PRs welcome. The dashboard is a thin layer over the markdown/JSON files career-ops produces — most features are 50-100 lines of vanilla JS + a server endpoint.

## License

[MIT](./LICENSE) — based on the [career-ops](https://github.com/santifer/career-ops) ecosystem (also MIT).
