const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { getDotaPath } = require('./utils');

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

function toCompilerPath(filePath) {
  if (!isWsl()) return filePath;
  return execFileSync('wslpath', ['-w', filePath], { encoding: 'utf8' }).trim();
}

function syncDirectory(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const sourcePath = path.join(source, entry.name);
    const targetPath = path.join(target, entry.name);
    if (entry.isDirectory()) syncDirectory(sourcePath, targetPath);
    else fs.copyFileSync(sourcePath, targetPath);
  }
}

(async () => {
  const dotaPath =
    process.env.DOTA_PATH || (isWsl() ? findDotaOnWsl() : await getDotaPath());
  if (!dotaPath) throw new Error('Could not locate Dota 2 to compile addon assets.');

  const compiler = path.join(
    dotaPath,
    'game',
    'bin',
    'win64',
    'resourcecompiler.exe',
  );
  const contentRoot = path.resolve(__dirname, '..', 'content');
  const trackedContentRoot = path.resolve(__dirname, '..', 'addon_content');
  // game/content are live Dota symlinks and therefore cannot have descendants
  // tracked by Git. Keep authored Panorama assets in addon_content and sync
  // them into the linked addon before compiling resources.
  if (fs.existsSync(trackedContentRoot)) {
    syncDirectory(trackedContentRoot, contentRoot);
  }
  const soundsRoot = path.join(contentRoot, 'sounds');
  const inputs = fs
    .readdirSync(soundsRoot)
    .filter((name) => /\.(mp3|wav)$/i.test(name))
    .map((name) => path.join(soundsRoot, name));
  inputs.push(
    path.join(contentRoot, 'soundevents', 'soundevents_addon.vsndevts'),
  );

  for (const input of inputs) {
    execFileSync(compiler, ['-f', '-i', toCompilerPath(input)], {
      stdio: 'inherit',
    });
  }
})().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
