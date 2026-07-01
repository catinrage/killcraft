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
    if (IsServer()) this.refreshBonuses();
    this.SetHasCustomTransmitterData(true);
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
      ModifierFunction.AOE_BONUS_CONSTANT_STACKING,
      ModifierFunction.CAST_RANGE_BONUS_STACKING,
      ModifierFunction.MOVESPEED_BONUS_CONSTANT,
      ModifierFunction.COOLDOWN_PERCENTAGE,
      ModifierFunction.STATUS_RESISTANCE_STACKING,
      ModifierFunction.BONUS_NIGHT_VISION,
      ModifierFunction.SPELL_AMPLIFY_PERCENTAGE,
      ModifierFunction.MAGICAL_RESISTANCE_BONUS,
      ModifierFunction.STATUS_RESISTANCE_CASTER,
      ModifierFunction.ON_TAKEDAMAGE,
    ];
  }

  public GetModifierAoEBonusConstantStacking(): number {
    return this.value('aoeRadius');
  }

  public GetModifierCastRangeBonusStacking(): number {
    return this.value('castRange');
  }

  public GetModifierMoveSpeedBonus_Constant(): number {
    return this.value('movementSpeed');
  }

  public GetModifierPercentageCooldown(): number {
    return this.value('cooldownReduction');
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
    for (const upgrade in HERO_UPGRADE_VALUES) {
      const id = upgrade as HeroUpgradeId;
      this.bonuses[id] =
        GameRules.Addon.Upgrades.getLevel(playerId, id) *
        HERO_UPGRADE_VALUES[id];
    }
  }
}
