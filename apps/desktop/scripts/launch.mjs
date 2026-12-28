// Electron 실행 도우미. --dev를 붙이면 로컬 Expo 웹 서버(기본 http://localhost:8081)에 붙어요.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const electronBin = require('electron');
const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const isDev = process.argv.includes('--dev');
const env = { ...process.env };
if (isDev && !env.NOTEAPP_DEV_URL) {
  env.NOTEAPP_DEV_URL = 'http://localhost:8081';
}

const child = spawn(String(electronBin), ['.'], {
  cwd: desktopDir,
  env,
  stdio: 'inherit',
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
