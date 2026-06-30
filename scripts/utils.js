const {
  findSteamAppByName,
  SteamNotFoundError,
} = require('@moddota/find-steam-app');
const packageJson = require('../package.json');

module.exports.getAddonName = () => {
  if (!/^[a-z][\d_a-z]+$/.test(packageJson.name)) {
    throw new Error(
      'Addon name must contain only lowercase letters, digits, and underscores.',
    );
  }
  return packageJson.name;
};

module.exports.getDotaPath = async () => {
  try {
    return await findSteamAppByName('dota 2 beta');
  } catch (error) {
    if (!(error instanceof SteamNotFoundError)) throw error;
  }
};
