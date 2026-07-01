# Changelog

This file records notable Killcraft changes made after the initial `f8ce682`
project commit.

## 2026-07-01 — Linked abilities and upgrade HUD accuracy

### Fixed

- Acquired spells now recursively include Valve-defined linked and associated
  controls, covering return, teleport, jump, and cancel states without
  hero-specific exceptions.
- Reordering no longer forces a primary spell visible while one of its linked
  alternate-state controls is legitimately active.
- AoE, cast-range, and cooldown upgrades now use dedicated, natively replicated
  stack modifiers, and ability HUD caches refresh after purchases so targeting
  previews and cooldown tooltips receive the upgraded values.
- Synchronized the Gem Shop's displayed per-level values with the server's
  authoritative upgrade values.
- Added `[KCDBG]` server, modifier-client, and Panorama diagnostics for linked
  ability state transitions and upgraded ability values.

## 2026-07-01 — Standard couriers

### Added

- Enabled Dota's native free-courier mode so every player receives a Turbo
  personal courier with normal ownership, abilities, hero-level progression,
  death, respawn, cosmetics, stash retrieval, and delivery behavior.
- Enabled Turbo courier behavior, including native high-speed automatic item
  delivery.
- Enabled remote purchasing into the stash so Turbo couriers can retrieve and
  automatically deliver purchases.

## 2026-07-01 — Published dedicated-server compatibility

### Fixed

- Renamed all VScript modules and imports to consistent lowercase paths so
  Valve's Linux dedicated servers can resolve the Lua dependency graph.
- Removed stale CamelCase Lua build outputs that could be included alongside
  the corrected modules during Workshop packaging.

## 2026-06-30 — Hero progression and gameplay tuning

### Added

- Added a second Gem Shop tab for permanent, match-local hero upgrades.
- Added ten upgrade tracks with ten levels each:
  - AoE radius: +50 per level.
  - Cast range: +60 per level.
  - Movement speed: +20 per level.
  - Cooldown reduction: +6% per level.
  - Status resistance: +5% per level.
  - Night vision: +75 per level.
  - Spell amplification: +8% per level.
  - Magic resistance: +5% per level.
  - Spell lifesteal: +5% per level.
  - Debuff duration amplification: +6% per level.
- Added server-authoritative upgrade state, validation, spending, and HUD sync.
- Added native Dota item artwork, level tracks, current totals, affordability
  states, and maximum-level states to upgrade cards.
- Added a collapsible top-right Killcraft HUD bar. It starts expanded and leaves
  an arrow available while collapsed.

### Changed

- Upgrade levels 1–5 cost 3 gems each; levels 6–10 cost 5 gems each.
- Hero upgrades persist through death and reset when the match ends.
- Town Portal Scroll base cooldown is now 25 seconds.
- Respawn time now always follows `15 + (elapsed game minutes / 2)` seconds.
- Reduced the gem icon size inside upgrade purchase controls.

### Fixed

- Corrected cooldown reduction to use Dota's functional cooldown modifier
  property.
- Fixed missing upgrade icons caused by unsupported Panorama font glyphs.
- Fixed the upgrade-tab hint rendering behind upgrade cards.
- Ensured collapsed HUD controls no longer intercept gameplay mouse input.

## 2026-06-30 — Addon workflow and ability-bar fixes

### Added

- Added a custom asset build step for compiling sounds and sound events.
- Added custom sound-event precaching during addon startup.
- Linked the repository's `game` and `content` paths to the active Dota 2 addon
  directories for direct local testing.

### Changed

- Moved custom audio into Dota's supported addon sound directory and increased
  its playback volume.

### Fixed

- Fixed acquired/native spells disappearing from the hero HUD after certain
  reorder operations by restoring logical spell-root visibility and activation
  after swaps.
- Added a delayed HUD refresh for native abilities that reapply hidden state
  after crossing innate or upgrade-helper slots.
