const { spawn, execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { getAddonName, getDotaPath } = require('./utils');

function isWsl() {
  try {
    return (
      process.platform === 'linux' &&
      /microsoft/i.test(fs.readFileSync('/proc/version', 'utf8'))
    );
  } catch {
    return false;
  }
}

function isDotaRunning() {
  const tasklist =
    process.platform === 'win32'
      ? 'tasklist'
      : isWsl()
        ? 'tasklist.exe'
        : undefined;
  if (!tasklist) return false;
  try {
    return execSync(`${tasklist} /FI "IMAGENAME eq dota2.exe" /NH`, {
      encoding: 'utf8',
    })
      .toLowerCase()
      .includes('dota2.exe');
  } catch {
    return false;
  }
}

function findDotaOnWsl() {
  for (const drive of fs.readdirSync('/mnt')) {
    for (const candidate of [
      `/mnt/${drive}/SteamLibrary/steamapps/common/dota 2 beta`,
      `/mnt/${drive}/Program Files (x86)/Steam/steamapps/common/dota 2 beta`,
    ]) {
      if (
        fs.existsSync(path.join(candidate, 'game', 'bin', 'win64', 'dota2.exe'))
      )
        return candidate;
    }
  }
}

(async () => {
  if (isDotaRunning())
    throw new Error(
      'Dota 2 is already running. Close it before launching Killcraft.',
    );
  const dotaPath =
    process.env.DOTA_PATH || (isWsl() ? findDotaOnWsl() : await getDotaPath());
  if (!dotaPath)
    throw new Error('Could not locate Dota 2. Set DOTA_PATH and retry.');

  const win64 = path.join(dotaPath, 'game', 'bin', 'win64');
  const addon = getAddonName();
  spawn(
    path.join(win64, 'dota2.exe'),
    [
      '-novid',
      '-tools',
      '-addon',
      addon,
      '+dota_launch_custom_game',
      addon,
      'dota',
    ],
    { detached: true, cwd: win64 },
  );
  console.log(`Launching Dota 2 with addon '${addon}'...`);
})().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
