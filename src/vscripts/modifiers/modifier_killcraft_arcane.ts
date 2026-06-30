import { BaseModifier, registerModifier } from '../lib/dota_ts_adapter';

const BONUS_MANA_REGEN = 10;
const BONUS_MAX_MANA = 300;

/**
 * Permanent, hidden buff carried by every hero: a flat boost to mana regen and
 * maximum mana so spells can be cast freely. Re-applied on each spawn.
 */
@registerModifier()
export class modifier_killcraft_arcane extends BaseModifier {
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
      ModifierFunction.MANA_REGEN_CONSTANT,
      ModifierFunction.EXTRA_MANA_BONUS,
    ];
  }

  public GetModifierConstantManaRegen(): number {
    return BONUS_MANA_REGEN;
  }

  public GetModifierExtraManaBonus(): number {
    return BONUS_MAX_MANA;
  }
}
