/**
 * Killcraft's gem currency. Players earn one gem each time they discard an
 * offered ability instead of taking it, and spend gems in the shop. Balances
 * live entirely server-side; the HUD mirrors them through gem-update events.
 */
export class GemManager {
  private readonly balances = new Map<PlayerID, number>();

  public get(playerId: PlayerID): number {
    return this.balances.get(playerId) ?? 0;
  }

  public add(playerId: PlayerID, amount: number): void {
    if (amount === 0) return;
    this.balances.set(playerId, math.max(0, this.get(playerId) + amount));
    this.sync(playerId);
  }

  public canAfford(playerId: PlayerID, cost: number): boolean {
    return this.get(playerId) >= cost;
  }

  /** Deducts `cost` only when the player can afford it. Returns success. */
  public trySpend(playerId: PlayerID, cost: number): boolean {
    if (!this.canAfford(playerId, cost)) return false;
    this.balances.set(playerId, this.get(playerId) - cost);
    this.sync(playerId);
    return true;
  }

  /** Pushes the player's current balance to their HUD. */
  public sync(playerId: PlayerID): void {
    const player = PlayerResource.GetPlayer(playerId);
    if (!player) return;
    CustomGameEventManager.Send_ServerToPlayer<KillcraftGemsUpdateEvent>(
      player,
      'killcraft_gems_update',
      { gems: this.get(playerId) },
    );
  }
}
