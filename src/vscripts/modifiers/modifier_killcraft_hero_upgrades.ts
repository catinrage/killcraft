import {
  HERO_UPGRADE_VALUES,
  type HeroUpgradeId,
} from '../killcraft/hero_upgrade_manager';
import { BaseModifier, registerModifier } from '../lib/dota_ts_adapter';

/** Permanent stat bonuses purchased from the gem shop. The levels themselves
 * live in HeroUpgradeManager so they survive death and hero respawns. */
@registerModifier()
export class modifier_killcraft_hero_upgrades extends BaseModifier {
  private bonuses: Record<HeroUpgradeId, number> = {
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

  public OnCreated(): void {
    // Dota constructs modifier tables itself, so TypeScript field initializers
    // are not guaranteed to run through the normal class constructor.
    this.bonuses = {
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
    if (IsServer()) {
      // Populate before enabling transmission: SetHasCustomTransmitterData
      // immediately requests the initial server snapshot.
      this.refreshBonuses();
      this.SetHasCustomTransmitterData(true);
    }
  }

  public OnRefresh(): void {
    if (!IsServer()) return;
    this.refreshBonuses();
    this.SendBuffRefreshToClients();
  }

  public AddCustomTransmitterData(): Record<HeroUpgradeId, number> {
    return this.bonuses;
  }

  public HandleCustomTransmitterData(
    data: Record<HeroUpgradeId, number>,
  ): void {
    this.bonuses = data;
    print(
      `[KCDBG][upgrade-client-mod] hero=${this.GetParent().GetUnitName()} aoe=${this.value('aoeRadius')} cast=${this.value('castRange')} cdr=${this.value('cooldownReduction')} revision=${this.GetStackCount()}`,
    );
  }

  public IsHidden(): boolean {
    return true;
  }

  public IsPurgable(): boolean {
    return false;
  }

  public IsPermanent(): boolean {
    return true;
  }

  public RemoveOnDeath(): boolean {
    return false;
  }

  public DeclareFunctions(): modifierfunction[] {
    return [
      ModifierFunction.MOVESPEED_BONUS_CONSTANT,
      ModifierFunction.STATUS_RESISTANCE_STACKING,
      ModifierFunction.BONUS_NIGHT_VISION,
      ModifierFunction.SPELL_AMPLIFY_PERCENTAGE,
      ModifierFunction.MAGICAL_RESISTANCE_BONUS,
      ModifierFunction.STATUS_RESISTANCE_CASTER,
      ModifierFunction.ON_TAKEDAMAGE,
    ];
  }

  public GetModifierMoveSpeedBonus_Constant(): number {
    return this.value('movementSpeed');
  }

  public GetModifierStatusResistanceStacking(): number {
    return this.value('statusResistance');
  }

  public GetBonusNightVision(): number {
    return this.value('nightVision');
  }

  public GetModifierSpellAmplify_Percentage(): number {
    return this.value('spellAmplification');
  }

  public GetModifierMagicalResistanceBonus(): number {
    return this.value('magicResistance');
  }

  /** Dota expresses longer outgoing debuffs as negative caster status resist. */
  public GetModifierStatusResistanceCaster(): number {
    return -this.value('debuffAmplification');
  }

  public OnTakeDamage(event: ModifierInstanceEvent): void {
    if (!IsServer()) return;
    const parent = this.GetParent();
    if (
      event.attacker !== parent ||
      event.damage <= 0 ||
      event.damage_category !== DamageCategory.SPELL ||
      !event.inflictor ||
      event.unit.GetTeamNumber() === parent.GetTeamNumber() ||
      bit.band(event.damage_flags, DamageFlag.NO_SPELL_LIFESTEAL) !== 0
    )
      return;

    const percentage = this.value('spellLifesteal');
    if (percentage > 0)
      parent.Heal((event.damage * percentage) / 100, event.inflictor);
  }

  private value(upgrade: HeroUpgradeId): number {
    return this.bonuses[upgrade] ?? 0;
  }

  private refreshBonuses(): void {
    if (!GameRules.Addon?.Upgrades) return;
    const playerId = this.GetParent().GetPlayerOwnerID();
    if (playerId < 0) return;
    let purchasedLevels = 0;
    for (const upgrade in HERO_UPGRADE_VALUES) {
      const id = upgrade as HeroUpgradeId;
      const level = GameRules.Addon.Upgrades.getLevel(playerId, id);
      this.bonuses[id] = level * HERO_UPGRADE_VALUES[id];
      purchasedLevels += level;
    }
    // Stack count replication invalidates the client's modifier-property cache;
    // the actual bonus values still come from the custom transmitter above.
    this.SetStackCount(purchasedLevels);
    print(
      `[KCDBG][upgrade-server-mod] player=${playerId} hero=${this.GetParent().GetUnitName()} aoe=${this.value('aoeRadius')} cast=${this.value('castRange')} cdr=${this.value('cooldownReduction')} revision=${purchasedLevels}`,
    );
  }
}

/** UI-critical bonuses use native stack replication so client targeting and
 * tooltip code never depends on custom-transmitter cache timing. */
@registerModifier()
export class modifier_killcraft_aoe_upgrade extends BaseModifier {
  public OnCreated(): void {
    this.refreshValue();
  }
  public OnRefresh(): void {
    this.refreshValue();
  }
  public IsHidden(): boolean {
    return true;
  }
  public IsPurgable(): boolean {
    return false;
  }
  public RemoveOnDeath(): boolean {
    return false;
  }
  public DeclareFunctions(): modifierfunction[] {
    return [ModifierFunction.AOE_BONUS_CONSTANT_STACKING];
  }
  public GetModifierAoEBonusConstantStacking(): number {
    return this.GetStackCount();
  }
  private refreshValue(): void {
    if (!IsServer() || !GameRules.Addon?.Upgrades) return;
    const playerId = this.GetParent().GetPlayerOwnerID();
    if (playerId < 0) return;
    this.SetStackCount(
      GameRules.Addon.Upgrades.getLevel(playerId, 'aoeRadius') *
        HERO_UPGRADE_VALUES.aoeRadius,
    );
  }
}

@registerModifier()
export class modifier_killcraft_cast_range_upgrade extends BaseModifier {
  public OnCreated(): void {
    this.refreshValue();
  }
  public OnRefresh(): void {
    this.refreshValue();
  }
  public IsHidden(): boolean {
    return true;
  }
  public IsPurgable(): boolean {
    return false;
  }
  public RemoveOnDeath(): boolean {
    return false;
  }
  public DeclareFunctions(): modifierfunction[] {
    return [ModifierFunction.CAST_RANGE_BONUS_STACKING];
  }
  public GetModifierCastRangeBonusStacking(): number {
    return this.GetStackCount();
  }
  private refreshValue(): void {
    if (!IsServer() || !GameRules.Addon?.Upgrades) return;
    const playerId = this.GetParent().GetPlayerOwnerID();
    if (playerId < 0) return;
    this.SetStackCount(
      GameRules.Addon.Upgrades.getLevel(playerId, 'castRange') *
        HERO_UPGRADE_VALUES.castRange,
    );
  }
}

@registerModifier()
export class modifier_killcraft_cooldown_upgrade extends BaseModifier {
  public OnCreated(): void {
    this.refreshValue();
  }
  public OnRefresh(): void {
    this.refreshValue();
  }
  public IsHidden(): boolean {
    return true;
  }
  public IsPurgable(): boolean {
    return false;
  }
  public RemoveOnDeath(): boolean {
    return false;
  }
  public DeclareFunctions(): modifierfunction[] {
    return [ModifierFunction.COOLDOWN_PERCENTAGE];
  }
  public GetModifierPercentageCooldown(): number {
    return this.GetStackCount();
  }
  private refreshValue(): void {
    if (!IsServer() || !GameRules.Addon?.Upgrades) return;
    const playerId = this.GetParent().GetPlayerOwnerID();
    if (playerId < 0) return;
    this.SetStackCount(
      GameRules.Addon.Upgrades.getLevel(playerId, 'cooldownReduction') *
        HERO_UPGRADE_VALUES.cooldownReduction,
    );
  }
}
