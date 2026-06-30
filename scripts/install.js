const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('fs-extra');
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

function findDotaOnWsl() {
  for (const drive of fs.readdirSync('/mnt')) {
    for (const candidate of [
      `/mnt/${drive}/SteamLibrary/steamapps/common/dota 2 beta`,
      `/mnt/${drive}/Program Files (x86)/Steam/steamapps/common/dota 2 beta`,
    ]) {
      if (
        fs.existsSync(path.join(candidate, 'game', 'bin', 'win64', 'dota2.exe'))
      ) {
        return candidate;
      }
    }
  }
}

function toWindowsPath(filePath) {
  return execFileSync('wslpath', ['-w', filePath], { encoding: 'utf8' }).trim();
}

// wslpath resolves an existing Windows junction to its target. Convert the
// parent and append the link name so we address the junction itself instead.
function toWindowsLinkPath(filePath) {
  return path.win32.join(
    toWindowsPath(path.dirname(filePath)),
    path.basename(filePath),
  );
}

function powershellQuote(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

function isCorrectLink(sourcePath, targetPath) {
  if (isWsl()) {
    const source = powershellQuote(toWindowsLinkPath(sourcePath));
    const expected = toWindowsPath(targetPath).toLowerCase();
    try {
      const actual = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `[string](Get-Item -LiteralPath ${source}).Target`,
        ],
        { encoding: 'utf8' },
      )
        .trim()
        .toLowerCase();
      return actual === expected;
    } catch {
      return false;
    }
  }
  return (
    fs.lstatSync(sourcePath).isSymbolicLink() &&
    fs.realpathSync(sourcePath) === targetPath
  );
}

function createDirectoryLink(sourcePath, targetPath) {
  if (isWsl()) {
    const source = powershellQuote(toWindowsLinkPath(sourcePath));
    const target = powershellQuote(toWindowsPath(targetPath));
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `New-Item -ItemType Junction -Path ${source} -Target ${target} | Out-Null`,
      ],
      { stdio: 'inherit' },
    );
    return;
  }
  fs.symlinkSync(targetPath, sourcePath, 'junction');
}

(async () => {
  const dotaPath =
    process.env.DOTA_PATH || (isWsl() ? findDotaOnWsl() : await getDotaPath());
  if (!dotaPath) {
    console.log('No Dota 2 installation found. Addon linking is skipped.');
    return;
  }

  for (const directoryName of ['game', 'content']) {
    const sourcePath = path.resolve(__dirname, '..', directoryName);
    assert(fs.existsSync(sourcePath), `Could not find '${sourcePath}'`);
    const targetRoot = path.join(dotaPath, directoryName, 'dota_addons');
    const targetPath = path.join(targetRoot, getAddonName());

    if (fs.existsSync(targetPath)) {
      const correctlyLinked = isCorrectLink(sourcePath, targetPath);
      if (correctlyLinked) continue;
      throw new Error(
        `'${targetPath}' already exists and is not this project's link.`,
      );
    }

    fs.moveSync(sourcePath, targetPath);
    createDirectoryLink(sourcePath, targetPath);
    console.log(`Linked ${sourcePath} <==> ${targetPath}`);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
