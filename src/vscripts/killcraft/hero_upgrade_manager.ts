import type { GemManager } from './gem_manager';

export type HeroUpgradeId =
  | 'aoeRadius'
  | 'castRange'
  | 'movementSpeed'
  | 'cooldownReduction'
  | 'statusResistance'
  | 'nightVision'
  | 'spellAmplification'
  | 'magicResistance'
  | 'spellLifesteal'
  | 'debuffAmplification';

export interface HeroUpgradeLevels {
  aoeRadius: number;
  castRange: number;
  movementSpeed: number;
  cooldownReduction: number;
  statusResistance: number;
  nightVision: number;
  spellAmplification: number;
  magicResistance: number;
  spellLifesteal: number;
  debuffAmplification: number;
}

export const HERO_UPGRADE_EARLY_COST = 3;
export const HERO_UPGRADE_LATE_COST = 5;
export const HERO_UPGRADE_LATE_START_LEVEL = 6;
export const HERO_UPGRADE_MAX_LEVEL = 10;
const HERO_UPGRADE_MODIFIERS = [
  'modifier_killcraft_hero_upgrades',
  'modifier_killcraft_aoe_upgrade',
  'modifier_killcraft_cast_range_upgrade',
  'modifier_killcraft_cooldown_upgrade',
];

/** Bonus gained per purchased level. Flat values are game units; the rest are
 * percentages consumed directly by Dota's modifier properties. */
export const HERO_UPGRADE_VALUES: Record<HeroUpgradeId, number> = {
  aoeRadius: 50,
  castRange: 60,
  movementSpeed: 20,
  cooldownReduction: 6,
  statusResistance: 5,
  nightVision: 75,
  spellAmplification: 8,
  magicResistance: 5,
  spellLifesteal: 5,
  debuffAmplification: 6,
};

const UPGRADE_IDS: HeroUpgradeId[] = [
  'aoeRadius',
  'castRange',
  'movementSpeed',
  'cooldownReduction',
  'statusResistance',
  'nightVision',
  'spellAmplification',
  'magicResistance',
  'spellLifesteal',
  'debuffAmplification',
];

const UPGRADE_NAMES: Record<HeroUpgradeId, string> = {
  aoeRadius: 'AoE radius',
  castRange: 'cast range',
  movementSpeed: 'movement speed',
  cooldownReduction: 'cooldown reduction',
  statusResistance: 'status resistance',
  nightVision: 'night vision',
  spellAmplification: 'spell amplification',
  magicResistance: 'magic resistance',
  spellLifesteal: 'spell lifesteal',
  debuffAmplification: 'debuff amplification',
};

function emptyLevels(): HeroUpgradeLevels {
  return {
    aoeRadius: 0,
    castRange: 0,
    movementSpeed: 0,
    cooldownReduction: 0,
    statusResistance: 0,
    nightVision: 0,
    spellAmplification: 0,
    magicResistance: 0,
    spellLifesteal: 0,
    debuffAmplification: 0,
  };
}

/** Server-authoritative, match-local hero progression funded by gems. */
export class HeroUpgradeManager {
  private readonly gems: GemManager;
  private readonly levels = new Map<PlayerID, HeroUpgradeLevels>();

  public constructor(gems: GemManager) {
    this.gems = gems;
  }

  public start(): void {
    CustomGameEventManager.RegisterListener(
      'killcraft_upgrade_purchase',
      (_, event) => this.purchase(event.PlayerID, event.upgrade),
    );
    CustomGameEventManager.RegisterListener(
      'killcraft_upgrades_request_state',
      (_, event) => this.sync(event.PlayerID),
    );
    ListenToGameEvent(
      'npc_spawned',
      (event) => this.onNpcSpawned(event),
      undefined,
    );
  }

  public getLevel(playerId: PlayerID, upgrade: HeroUpgradeId): number {
    return this.getLevels(playerId)[upgrade];
  }

  public sync(playerId: PlayerID): void {
    const player = PlayerResource.GetPlayer(playerId);
    if (!player) return;
    CustomGameEventManager.Send_ServerToPlayer<KillcraftUpgradesUpdateEvent>(
      player,
      'killcraft_upgrades_update',
      {
        earlyCost: HERO_UPGRADE_EARLY_COST,
        lateCost: HERO_UPGRADE_LATE_COST,
        lateStartLevel: HERO_UPGRADE_LATE_START_LEVEL,
        maxLevel: HERO_UPGRADE_MAX_LEVEL,
        levels: this.getLevels(playerId),
      },
    );
  }

  public ensureModifier(hero: CDOTA_BaseNPC): void {
    for (const modifierName of HERO_UPGRADE_MODIFIERS) {
      if (!hero.HasModifier(modifierName))
        hero.AddNewModifier(hero, undefined, modifierName, {});
    }
  }

  private purchase(playerId: PlayerID, rawUpgrade: string): void {
    const upgrade = this.parseUpgrade(rawUpgrade);
    if (!upgrade) return;
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return;
    const levels = this.getLevels(playerId);
    if (levels[upgrade] >= HERO_UPGRADE_MAX_LEVEL) {
      this.notify(playerId, `${UPGRADE_NAMES[upgrade]} is already level 10.`);
      this.sync(playerId);
      return;
    }
    const cost = this.costForNextLevel(levels[upgrade]);
    if (!this.gems.trySpend(playerId, cost)) {
      this.notify(playerId, `You need ${cost} gems to upgrade.`);
      return;
    }

    levels[upgrade]++;
    this.ensureModifier(hero);
    for (const modifierName of HERO_UPGRADE_MODIFIERS) {
      const modifier = hero.FindModifierByName(modifierName);
      if (modifier) modifier.ForceRefresh();
    }
    hero.CalculateStatBonus(true);
    this.refreshAbilityHud(hero);
    this.sync(playerId);
    this.notify(
      playerId,
      `${UPGRADE_NAMES[upgrade]} upgraded to level ${levels[upgrade]}.`,
    );
  }

  private getLevels(playerId: PlayerID): HeroUpgradeLevels {
    let levels = this.levels.get(playerId);
    if (!levels) {
      levels = emptyLevels();
      this.levels.set(playerId, levels);
    }
    return levels;
  }

  private parseUpgrade(value: string): HeroUpgradeId | undefined {
    for (const id of UPGRADE_IDS) if (id === value) return id;
    return undefined;
  }

  private costForNextLevel(currentLevel: number): number {
    return currentLevel + 1 >= HERO_UPGRADE_LATE_START_LEVEL
      ? HERO_UPGRADE_LATE_COST
      : HERO_UPGRADE_EARLY_COST;
  }

  /** Dota caches cooldown text and targeting data on each ability button. */
  private refreshAbilityHud(hero: CDOTA_BaseNPC_Hero): void {
    const markDirty = () => {
      if (hero.IsNull()) return;
      for (let index = 0; index < hero.GetAbilityCount(); index++) {
        const ability = hero.GetAbilityByIndex(index);
        if (ability) ability.MarkAbilityButtonDirty();
      }
      for (let slot = 0; slot <= 16; slot++) {
        const item = hero.GetItemInSlot(slot);
        if (item) item.MarkAbilityButtonDirty();
      }
    };
    markDirty();
    Timers.CreateTimer(0.03, markDirty);
  }

  private logServerAbilityValues(hero: CDOTA_BaseNPC_Hero): void {
    for (let index = 0; index < hero.GetAbilityCount(); index++) {
      const ability = hero.GetAbilityByIndex(index);
      if (!ability || ability.IsAttributeBonus()) continue;
      print(
        `[KCDBG][upgrade-server-ability] index=${index} name=${ability.GetAbilityName()} level=${ability.GetLevel()} cast=${ability.GetCastRange(Vector(0, 0, 0), undefined)} aoe=${ability.GetAOERadius()} cooldown=${ability.GetCooldown(ability.GetLevel() - 1)}`,
      );
    }
  }

  private onNpcSpawned(event: NpcSpawnedEvent): void {
    const entity = EntIndexToHScript(event.entindex);
    if (!entity || !entity.IsBaseNPC()) return;
    const unit = entity as CDOTA_BaseNPC;
    if (!unit.IsRealHero()) return;
    this.ensureModifier(unit);
  }

  private notify(playerId: PlayerID, message: string): void {
    const player = PlayerResource.GetPlayer(playerId);
    if (!player) return;
    CustomGameEventManager.Send_ServerToPlayer<KillcraftNotifyEvent>(
      player,
      'killcraft_notify',
      { message },
    );
  }
}
