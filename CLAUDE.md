# Instructions for Claude Code agents

> **You are a Claude Code agent and the user has just opened this repo.** Read this file in full before doing anything. The user wants you to install + wire this dashboard to their existing career-ops project. They probably will not give you step-by-step commands — figure it out from this file.

## What this repo is

A self-hosted Node + vanilla-JS dashboard for the [career-ops](https://github.com/santifer/career-ops) AI job search pipeline. It reads career-ops's local files (`data/applications.md`, `data/contacts.json`, `reports/*.md`, `output/*.pdf`, `portals.yml`) and exposes a UI on `http://localhost:3000`.

**It does NOT include any career-ops data.** It's a viewer + light editor.

## When the user asks "set this up"

Run this exact sequence:

### Step 1 — Locate the user's career-ops project

Look in this order:
1. Argument the user gave you (`set up at /path/to/career-ops`)
2. `../career-ops` (sibling directory, lowercase)
3. `../Carrer-Ops` (sibling, original case from upstream)
4. `../careerops`
5. Ask the user: "Where is your career-ops project?"

A directory IS a career-ops project if at least one of these exists:
- `cv.md`
- `data/applications.md`
- `modes/_shared.md`

If none of those is present in the candidate path, **stop and ask** — do not silently use the wrong path.

### Step 2 — Run the setup wizard non-interactively

```bash
node setup.mjs --career-ops-path=/absolute/path/to/career-ops --yes
```

`setup.mjs` will:
- Validate the path
- Write `.env` with `CAREER_OPS_PATH` + `PORT`
- Generate platform launchers (`dashboard.local.bat` for Windows, `dashboard.local.sh` for macOS/Linux)
- Run `npm install`

### Step 3 — Smoke test

Start the server in the background and curl the status endpoint:

```bash
# Windows (PowerShell)
$proc = Start-Process node -ArgumentList 'server.js' -PassThru -NoNewWindow
Start-Sleep -Seconds 2
curl http://localhost:3000/api/status
Stop-Process -Id $proc.Id

# macOS / Linux
node server.js &
SERVER=$!
sleep 2
curl http://localhost:3000/api/status
kill $SERVER
```

Expected: `{"ok":true,"careerOpsPath":"...","demo":false,"version":"1.0.0"}`. If `demo:true`, the path is wrong — re-run setup.

### Step 4 — Tell the user how to run it

Output something like:

> Setup complete. Your dashboard is wired to `<path>`.
> - **Windows:** double-click `dashboard.local.bat` (or `npm start` from this folder)
> - **macOS / Linux:** `./dashboard.local.sh` (or `npm start`)
> - Open http://localhost:3000

### Step 5 — Optional: desktop shortcut

If the user is on Windows and asks for a shortcut, create one on their Desktop pointing at `dashboard.local.bat`:

```powershell
$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut("$env:USERPROFILE\Desktop\Career Ops Dashboard.lnk")
$Shortcut.TargetPath = "<absolute>\dashboard.local.bat"
$Shortcut.WorkingDirectory = "<absolute>"
$Shortcut.IconLocation = "imageres.dll,109"
$Shortcut.Save()
```

For macOS/Linux, suggest a shell alias instead:

```bash
echo 'alias career-dashboard="cd /abs/path/career-ops-dashboard && ./dashboard.local.sh"' >> ~/.zshrc
```

## When the user asks for new features

The dashboard is a thin layer. Most "add a column" / "add a panel" / "add a button" requests are:

1. **Backend:** add a new `app.get/post('/api/<thing>', ...)` in `server.js`
2. **Frontend HTML:** new `<th>` in the table or a new view section in `public/index.html`
3. **Frontend JS:** new render function + click handler in `public/app.js`
4. **Frontend CSS:** new class block in `public/styles.css`

Match the existing style:
- Anthropic warm parchment (`#f5f4ed`) + terracotta (`#c96442`) on the light theme
- Lora (headings) + Inter (body) Google Fonts
- Slide-in panels share `.modal-overlay` + `.report-panel` / `.pdf-panel` classes
- Status badges share `.status-badge` + state-specific class (`.Applied`, `.Interview`, `.Rejected`, etc.)

## When the user asks for cloud deployment

The dashboard is **local-first** by design. It reads markdown files from disk — not a database. To go cloud:
1. Migrate data files → Supabase / Postgres (use `data/applications.md` parser as the importer)
2. Replace `fs.readFileSync(...)` calls with DB queries
3. Deploy `server.js` to Vercel / Fly / Railway
4. Use Supabase Storage for PDFs

See `docs/CLOUD-MIGRATION-PLAN.md` in the parent career-ops project for a full architecture.

## When the user asks for help

Default to the existing API endpoints (listed in README.md). Most questions are answered by either reading `server.js` (~700 lines) or `public/app.js` (~900 lines). Both are heavily commented.

## Files you should never edit

- `LICENSE`
- `.env` (auto-generated; only re-generate via `setup.mjs`)
- `dashboard.local.bat` / `dashboard.local.sh` (auto-generated; regenerate via `setup.mjs --no-install`)

## Files that are safe to edit

- `server.js` — backend logic, API endpoints
- `public/*` — frontend
- `setup.mjs` — installer (be careful with platform-specific code)
- `README.md`, `CLAUDE.md`, `INSTALL.md` — docs
