import './lib/timers';
import { GameMode } from './GameMode';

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

Object.assign(getfenv(), {
  Activate: GameMode.Activate,
  Precache: GameMode.Precache,
});

if (GameRules.Addon !== undefined) GameRules.Addon.Reload();
