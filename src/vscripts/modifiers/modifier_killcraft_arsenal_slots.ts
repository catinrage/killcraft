import { BaseModifier, registerModifier } from '../lib/dota_ts_adapter';

/**
 * Visible buff whose stack count shows how many extra arsenal slots a player has
 * bought in the gem shop. Cosmetic only — the real cap lives in OfferManager.
 */
@registerModifier()
export class modifier_killcraft_arsenal_slots extends BaseModifier {
  public IsHidden(): boolean {
    return false;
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

  public GetTexture(): string {
    return 'invoker_invoke';
  }
}
