# Killcraft

Normal 5v5 Dota 2 with one rule-changing progression system: killing an enemy
hero offers four random abilities. Pick one, discard the offer, or replace one
of your six logical spell packages when your arsenal is full.

Linked controls and Scepter/Shard-granted abilities are treated as part of their
parent spell. They can never be selected or replaced independently. The ability
pool is built from Valve's current Ability Draft metadata at runtime.

## Development

1. Run `npm install` once to install dependencies and link `game/` and `content/`
   into Dota's `dota_addons/killcraft` directories.
2. Run `npm run build`, or `npm run dev` for watch mode.
3. Run `npm run launch` with Dota closed to start Tools mode on the normal map.

In Tools mode the addon fills the remaining slots with bots. Bots automatically
resolve offers so the complete progression loop can be tested locally.
