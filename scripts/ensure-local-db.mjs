import { execSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isDockerReady() {
  try {
    execSync('docker info', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function findDockerDesktopExe() {
  const candidates = [
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'DockerDesktop', 'Docker Desktop.exe'),
    'C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe',
  ];
  return candidates.find((p) => p && existsSync(p));
}

async function ensureDockerRunning() {
  if (isDockerReady()) return;

  if (process.platform === 'win32') {
    const exePath = findDockerDesktopExe();
    if (!exePath) {
      throw new Error('Docker daemon is not running and Docker Desktop.exe was not found.');
    }
    console.log('[dev] Starting Docker Desktop...');
    const child = spawn(exePath, [], { detached: true, stdio: 'ignore' });
    child.unref();
  } else {
    throw new Error('Docker daemon is not running. Please start Docker first.');
  }

  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (isDockerReady()) {
      console.log('[dev] Docker daemon is ready.');
      return;
    }
    await sleep(2000);
  }
  throw new Error('Timed out waiting for Docker Desktop to become ready.');
}

async function main() {
  await ensureDockerRunning();
  console.log('[dev] Ensuring local PostgreSQL container is up...');
  execSync('docker compose up -d --wait', { stdio: 'inherit' });
}

main().catch((err) => {
  console.error(`[dev] ${err.message}`);
  process.exit(1);
});
