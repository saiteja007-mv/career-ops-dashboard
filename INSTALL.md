# Manual Install

If you'd rather not run the setup wizard, here's the bare minimum:

## 1. Clone & install

```bash
git clone https://github.com/<your-username>/career-ops-dashboard
cd career-ops-dashboard
npm install
```

## 2. Configure

```bash
cp .env.example .env
```

Edit `.env`:

```
CAREER_OPS_PATH=/absolute/path/to/your/career-ops
PORT=3000
```

The path **must** point to a directory that contains at least one of:
- `cv.md`
- `data/applications.md`
- `modes/_shared.md`

Otherwise the dashboard will boot in demo mode (warning printed to console).

## 3. Run

```bash
npm start
```

Open http://localhost:3000

## 4. (Optional) Generate platform launchers

```bash
node setup.mjs --career-ops-path="$(grep CAREER_OPS_PATH .env | cut -d= -f2)" --no-install
```

This writes `dashboard.local.bat` (Windows) and `dashboard.local.sh` (macOS / Linux) — you can double-click them or pin to your taskbar / Dock.

## 5. (Optional) Run as a service

### Windows — Task Scheduler

1. Open Task Scheduler → Create Basic Task
2. Trigger: At log on
3. Action: Start a program → `dashboard.local.bat`
4. Settings → "Run only when user is logged on"

### macOS — launchd

`~/Library/LaunchAgents/com.careerops.dashboard.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>            <string>com.careerops.dashboard</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>/absolute/path/career-ops-dashboard/server.js</string>
  </array>
  <key>RunAtLoad</key>        <true/>
  <key>KeepAlive</key>        <true/>
  <key>WorkingDirectory</key> <string>/absolute/path/career-ops-dashboard</string>
</dict>
</plist>
```

Then `launchctl load ~/Library/LaunchAgents/com.careerops.dashboard.plist`.

### Linux — systemd (user)

`~/.config/systemd/user/career-ops-dashboard.service`:

```ini
[Unit]
Description=career-ops-dashboard
After=network.target

[Service]
Type=simple
ExecStart=/usr/bin/node /absolute/path/career-ops-dashboard/server.js
WorkingDirectory=/absolute/path/career-ops-dashboard
Restart=on-failure

[Install]
WantedBy=default.target
```

Then `systemctl --user enable --now career-ops-dashboard`.

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `EADDRINUSE: address already in use 127.0.0.1:3000` | Another process owns port 3000. Either kill it or set `PORT=3001` in `.env`. The launchers (`dashboard.local.bat` / `.sh`) auto-kill the prior process. |
| `WARNING: '...' does not look like a career-ops project` | `CAREER_OPS_PATH` is wrong or the career-ops project hasn't been initialized. Re-run `node setup.mjs`. |
| Demo data shown | Same as above — `data/applications.md` is missing. |
| `Cannot find module 'express'` | Run `npm install`. |
| Dashboard loads but PDFs 404 | The `output/` folder in your career-ops project is empty. Generate PDFs first with `/career-ops pdf`. |
| `View PDF` shows "PDF not found in report" | The report doesn't reference a PDF path. Regenerate with `/career-ops pdf` so the report header gets `**PDF:** ✅ \`output/...\``. |
