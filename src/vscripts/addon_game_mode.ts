import './lib/timers';
import { GameMode } from './game_mode';

LinkLuaModifier(
  'modifier_killcraft_arcane',
  'modifiers/modifier_killcraft_arcane',
  LuaModifierMotionType.NONE,
);
LinkLuaModifier(
  'modifier_killcraft_arsenal_slots',
  'modifiers/modifier_killcraft_arsenal_slots',
  LuaModifierMotionType.NONE,
);
LinkLuaModifier(
  'modifier_killcraft_hero_upgrades',
  'modifiers/modifier_killcraft_hero_upgrades',
  LuaModifierMotionType.NONE,
);
LinkLuaModifier(
  'modifier_killcraft_aoe_upgrade',
  'modifiers/modifier_killcraft_hero_upgrades',
  LuaModifierMotionType.NONE,
);
LinkLuaModifier(
  'modifier_killcraft_cast_range_upgrade',
  'modifiers/modifier_killcraft_hero_upgrades',
  LuaModifierMotionType.NONE,
);
LinkLuaModifier(
  'modifier_killcraft_cooldown_upgrade',
  'modifiers/modifier_killcraft_hero_upgrades',
  LuaModifierMotionType.NONE,
);

Object.assign(getfenv(), {
  Activate: GameMode.Activate,
  Precache: GameMode.Precache,
});

if (GameRules.Addon !== undefined) GameRules.Addon.Reload();
