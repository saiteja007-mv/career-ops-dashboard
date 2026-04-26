#!/usr/bin/env node
/**
 * career-ops-dashboard setup wizard.
 *
 * Two modes:
 *   - Interactive: `node setup.mjs`
 *       Prompts for the path to your career-ops project, validates it,
 *       writes .env, generates a desktop launcher.
 *   - Non-interactive: `node setup.mjs --career-ops-path=<absolute-path>`
 *       Same outcome, no prompts. Used by Claude Code agents.
 *
 * Outputs:
 *   - .env                          (CAREER_OPS_PATH + PORT)
 *   - dashboard.local.bat / .sh     (launcher with absolute paths baked in)
 *
 * Validation: a "career-ops project" must contain at least one of:
 *   cv.md, data/applications.md, modes/_shared.md
 */

import { existsSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { execSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));

const argMap = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...rest] = a.replace(/^--/, '').split('=');
    return [k, rest.join('=') || true];
  }),
);

const CAREER_OPS_MARKERS = ['cv.md', 'data/applications.md', 'modes/_shared.md'];

function isCareerOpsRoot(p) {
  if (!p || !existsSync(p)) return false;
  return CAREER_OPS_MARKERS.some((m) => existsSync(join(p, m)));
}

function autoDetect() {
  const candidates = [
    resolve(__dirname, '..', 'career-ops'),
    resolve(__dirname, '..', 'Carrer-Ops'),
    resolve(__dirname, '..', 'careerops'),
    resolve(__dirname, '..'),
  ];
  return candidates.find(isCareerOpsRoot);
}

async function promptForPath(suggestion) {
  const rl = createInterface({ input, output });
  const hint = suggestion ? ` (press Enter to use ${suggestion})` : '';
  const answer = await rl.question(`Path to your career-ops project${hint}: `);
  rl.close();
  const chosen = (answer.trim() || suggestion || '').trim();
  return chosen ? resolve(chosen) : null;
}

function writeEnv(careerOpsPath, port = 3000) {
  const envPath = join(__dirname, '.env');
  const body = `CAREER_OPS_PATH=${careerOpsPath}\nPORT=${port}\n`;
  writeFileSync(envPath, body, 'utf-8');
  return envPath;
}

function writeWindowsLauncher(careerOpsPath, port) {
  const batPath = join(__dirname, 'dashboard.local.bat');
  const body = `@echo off
title Career Ops Dashboard

:: Kill any existing process on port ${port} to avoid EADDRINUSE
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":${port} " ^| findstr "LISTENING" 2^>nul') do (
    taskkill /F /PID %%a >nul 2>&1
)

:: Open Chrome shortly after start
start /B cmd /c "ping -n 4 127.0.0.1 >nul && start chrome http://localhost:${port}"

:: Start the server (keeps this window alive)
node "%~dp0server.js"

echo.
echo Server stopped. Press any key to close.
pause >nul
`;
  writeFileSync(batPath, body, 'utf-8');
  return batPath;
}

function writeUnixLauncher(careerOpsPath, port) {
  const shPath = join(__dirname, 'dashboard.local.sh');
  const body = `#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"

# Kill any prior server on this port
if command -v lsof >/dev/null 2>&1; then
  PIDS=$(lsof -ti :${port} || true)
  [ -n "$PIDS" ] && kill -9 $PIDS || true
fi

# Open the browser after a short delay (background)
( sleep 2 && (xdg-open "http://localhost:${port}" 2>/dev/null || open "http://localhost:${port}" 2>/dev/null || true) ) &

node server.js
`;
  writeFileSync(shPath, body, 'utf-8');
  try { execSync(`chmod +x "${shPath}"`); } catch { /* windows */ }
  return shPath;
}

function npmInstall() {
  console.log('\nInstalling dependencies (npm install)…');
  execSync('npm install', { cwd: __dirname, stdio: 'inherit' });
}

async function main() {
  console.log('career-ops-dashboard setup\n──────────────────────────');

  // 1. Find career-ops path
  let careerOpsPath = argMap['career-ops-path'] || process.env.CAREER_OPS_PATH || null;
  if (careerOpsPath) careerOpsPath = resolve(careerOpsPath);
  if (!careerOpsPath || !isCareerOpsRoot(careerOpsPath)) {
    const detected = autoDetect();
    if (detected) console.log(`Auto-detected career-ops at: ${detected}`);
    if (argMap['yes'] && detected) {
      careerOpsPath = detected;
    } else {
      careerOpsPath = await promptForPath(detected || '');
    }
  }
  if (!careerOpsPath || !isCareerOpsRoot(careerOpsPath)) {
    console.error(`\n[FAIL] '${careerOpsPath}' is not a career-ops project (missing cv.md / modes/_shared.md / data/applications.md).`);
    process.exit(1);
  }
  console.log(`Using career-ops at: ${careerOpsPath}`);

  // 2. Port
  const port = parseInt(argMap['port'] || process.env.PORT || '3000', 10);

  // 3. Write .env
  const envPath = writeEnv(careerOpsPath, port);
  console.log(`Wrote ${envPath}`);

  // 4. Launchers
  const bat = writeWindowsLauncher(careerOpsPath, port);
  const sh = writeUnixLauncher(careerOpsPath, port);
  console.log(`Wrote ${bat}`);
  console.log(`Wrote ${sh}`);

  // 5. npm install (skip with --no-install)
  if (!argMap['no-install']) npmInstall();

  console.log('\nSetup complete. Start the dashboard with:');
  console.log('  npm start                          # any platform');
  console.log('  ./dashboard.local.sh               # macOS / Linux');
  console.log('  dashboard.local.bat                # Windows (or double-click)');
  console.log(`\nThen open http://localhost:${port}`);
}

main().catch((err) => {
  console.error('Setup failed:', err.message);
  process.exit(1);
});
