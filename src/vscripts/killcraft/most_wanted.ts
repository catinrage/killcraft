import type { GemManager } from './gem_manager';

// Consecutive enemy-hero kills (with no death in between) that mark a player.
const MOST_WANTED_THRESHOLD = 3;
// Bounty paid to whoever ends the spree, scaled by how long it ran.
const BOUNTY_GOLD_PER_STREAK = 150;

/**
 * Most Wanted: a player on a killing spree becomes a marked target worth bonus
 * gold and gems to whoever ends them. It rubber-bands the snowball — the further
 * ahead someone gets, the juicier (and more hunted) they become. The marked
 * roster is mirrored to every HUD through most-wanted events.
 */
export class MostWanted {
  private readonly gems: GemManager;
  private readonly streaks = new Map<PlayerID, number>();

  public constructor(gems: GemManager) {
    this.gems = gems;
  }

  /** A confirmed enemy-hero kill: pay any bounty on the victim, then advance the
   *  killer's spree. */
  public onKill(killerId: PlayerID, victimId: PlayerID): void {
    const victimStreak = this.streaks.get(victimId) ?? 0;
    if (victimStreak >= MOST_WANTED_THRESHOLD)
      this.payBounty(killerId, victimId, victimStreak);
    this.streaks.set(victimId, 0);

    const killerStreak = (this.streaks.get(killerId) ?? 0) + 1;
    this.streaks.set(killerId, killerStreak);
    if (killerStreak === MOST_WANTED_THRESHOLD) {
      this.notifyAll(`${this.nameOf(killerId)} is now MOST WANTED!`);
      EmitGlobalSound('General.LevelUp');
    }
    this.broadcast();
  }

  /** Any other death (creep, tower, suicide) simply ends the spree. */
  public onDeath(victimId: PlayerID): void {
    const streak = this.streaks.get(victimId) ?? 0;
    if (streak === 0) return;
    const wasMarked = streak >= MOST_WANTED_THRESHOLD;
    this.streaks.set(victimId, 0);
    if (wasMarked) this.broadcast();
  }

  /** Pushes the current marked roster to a single (re)loading HUD. */
  public sendState(playerId: PlayerID): void {
    const player = PlayerResource.GetPlayer(playerId);
    if (!player) return;
    CustomGameEventManager.Send_ServerToPlayer<KillcraftMostWantedEvent>(
      player,
      'killcraft_most_wanted',
      { targets: this.collectTargets() },
    );
  }

  private payBounty(
    killerId: PlayerID,
    victimId: PlayerID,
    victimStreak: number,
  ): void {
    const reward = this.bountyFor(victimStreak);
    this.gems.add(killerId, reward.gems);
    PlayerResource.ModifyGold(
      killerId,
      reward.gold,
      true,
      ModifyGoldReason.HERO_KILL,
    );
    const killerHero = PlayerResource.GetSelectedHeroEntity(killerId);
    if (killerHero) killerHero.EmitSound('General.LevelUp');
    const gemWord = reward.gems === 1 ? 'gem' : 'gems';
    this.notifyAll(
      `${this.nameOf(killerId)} claimed the bounty on ${this.nameOf(
        victimId,
      )}  (+${reward.gold} gold, +${reward.gems} ${gemWord})`,
    );
  }

  private bountyFor(streak: number): { gold: number; gems: number } {
    return {
      gold: streak * BOUNTY_GOLD_PER_STREAK,
      gems: 1 + math.floor((streak - MOST_WANTED_THRESHOLD) / 2),
    };
  }

  private collectTargets(): KillcraftMostWantedTarget[] {
    const targets: KillcraftMostWantedTarget[] = [];
    for (const [playerId, streak] of this.streaks) {
      if (streak < MOST_WANTED_THRESHOLD) continue;
      const hero = PlayerResource.GetSelectedHeroEntity(playerId);
      if (!hero) continue;
      const reward = this.bountyFor(streak);
      targets.push({
        playerId,
        heroName: hero.GetUnitName(),
        playerName: PlayerResource.GetPlayerName(playerId),
        streak,
        gold: reward.gold,
        gems: reward.gems,
      });
    }
    targets.sort((left, right) => right.streak - left.streak);
    return targets;
  }

  private broadcast(): void {
    CustomGameEventManager.Send_ServerToAllClients<KillcraftMostWantedEvent>(
      'killcraft_most_wanted',
      { targets: this.collectTargets() },
    );
  }

  private notifyAll(message: string): void {
    CustomGameEventManager.Send_ServerToAllClients<KillcraftNotifyEvent>(
      'killcraft_notify',
      { message },
    );
  }

  private nameOf(playerId: PlayerID): string {
    const name = PlayerResource.GetPlayerName(playerId);
    if (name && name.length > 0) return name;
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return `Player ${playerId}`;
    const words = hero.GetUnitName().replace('npc_dota_hero_', '').split('_');
    let pretty = '';
    for (const word of words) {
      if (word.length === 0) continue;
      const cased = word.charAt(0).toUpperCase() + word.slice(1);
      pretty = pretty.length === 0 ? cased : `${pretty} ${cased}`;
    }
    return pretty;
  }
}
