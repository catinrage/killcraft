import type {
  AbilityRegistry,
  OwnedSpellPackage,
  SpellMember,
  SpellPackage,
} from './ability_registry';
import type { GemManager } from './gem_manager';
import type { MostWanted } from './most_wanted';

const OFFER_COUNT = 4;
const MAX_LOGICAL_SPELLS = 6;
const OFFER_SECONDS = 20;
const GEM_PER_DISCARD = 1;
const ULTIMATE_SHOP_COST = 4;
const STEAL_SHOP_COST = 6;
const EXTRA_SLOT_COST = 8;
const MAX_EXTRA_SLOTS = 4;
const SELL_REFUND = 1;
const CURSE_COST = 4;
const CURSE_SECONDS = 60;
const BUYBACK_COST = 5;
// Gold price to buy an ability offering on demand.
const BUY_OFFER_GOLD_COST = 1600;
// Deaths in a row (with no kill in between) that trigger a pity offer.
const PITY_DEATH_THRESHOLD = 3;

export type OfferSource = 'kill' | 'purchase' | 'ultimate' | 'steal' | 'pity';

interface PlayerProgress {
  heroEntityIndex: EntityIndex;
  owned: OwnedSpellPackage[];
}

interface PendingOffer {
  source: OfferSource;
  choices?: SpellPackage[];
}

/** When a steal targets a full arsenal, the replacement modal carries which
 *  victim package is being transferred so it can complete on selection. */
interface StealContext {
  victimId: PlayerID;
  ownedId: string;
}

interface ActiveOffer {
  token: number;
  source: OfferSource;
  choices: SpellPackage[];
  deadline: number;
  stage: 'offer' | 'replacement';
  selected?: SpellPackage;
  botActionAt?: number;
  steal?: StealContext;
}

interface PlayerOfferState {
  pending: PendingOffer[];
  active?: ActiveOffer;
}

export class OfferManager {
  private readonly registry: AbilityRegistry;
  private readonly gems: GemManager;
  private readonly mostWanted: MostWanted;
  private readonly progress = new Map<PlayerID, PlayerProgress>();
  private readonly offers = new Map<PlayerID, PlayerOfferState>();
  private readonly lastVictimDeathTime = new Map<PlayerID, number>();
  private readonly readySourceHeroes = new Set<string>();
  private readonly sourcePrecacheWaiters = new Map<string, Array<() => void>>();
  private readonly pendingOwnedPackages = new Set<string>();
  private readonly stealSessions = new Map<PlayerID, number>();
  private readonly sellSessions = new Map<PlayerID, number>();
  // Extra arsenal slots bought in the shop, on top of the base cap.
  private readonly bonusSlots = new Map<PlayerID, number>();
  // Native (default) spells stolen away from a player, so re-discovery on a hero
  // entity change doesn't hand them back. Keyed by display ability name.
  private readonly strippedNatives = new Map<PlayerID, Set<string>>();
  // Consecutive deaths since the player last got a kill (drives pity offers).
  private readonly deathStreak = new Map<PlayerID, number>();
  private readonly debugAbilityStates = new Map<string, string>();
  private nextToken = 1;
  private nextStealToken = 1;
  private lastMaintenance = 0;

  public constructor(
    registry: AbilityRegistry,
    gems: GemManager,
    mostWanted: MostWanted,
  ) {
    this.registry = registry;
    this.gems = gems;
    this.mostWanted = mostWanted;
  }

  public start(): void {
    CustomGameEventManager.RegisterListener(
      'killcraft_offer_choose',
      (_, event) => {
        this.chooseOffer(event.PlayerID, event.token, event.spellId);
      },
    );
    CustomGameEventManager.RegisterListener(
      'killcraft_replacement_choose',
      (_, event) => {
        this.chooseReplacement(event.PlayerID, event.token, event.ownedId);
      },
    );
    CustomGameEventManager.RegisterListener(
      'killcraft_offer_discard',
      (_, event) => {
        this.discard(event.PlayerID, event.token);
      },
    );
    CustomGameEventManager.RegisterListener(
      'killcraft_offer_request_state',
      (_, event) => {
        this.sendCurrentState(event.PlayerID);
        this.gems.sync(event.PlayerID);
        this.mostWanted.sendState(event.PlayerID);
      },
    );
    CustomGameEventManager.RegisterListener(
      'killcraft_shop_purchase',
      (_, event) => {
        this.purchase(event.PlayerID, event.item);
      },
    );
    CustomGameEventManager.RegisterListener(
      'killcraft_buy_offer',
      (_, event) => {
        this.buyOffer(event.PlayerID);
      },
    );
    CustomGameEventManager.RegisterListener(
      'killcraft_steal_choose',
      (_, event) => {
        this.chooseTarget(
          event.PlayerID,
          event.token,
          event.action,
          event.targetPlayerId as PlayerID,
          event.ownedId,
        );
      },
    );
    CustomGameEventManager.RegisterListener(
      'killcraft_steal_cancel',
      (_, event) => {
        if (this.stealSessions.get(event.PlayerID) === event.token)
          this.stealSessions.delete(event.PlayerID);
      },
    );
    CustomGameEventManager.RegisterListener(
      'killcraft_sell_choose',
      (_, event) => {
        this.chooseSell(event.PlayerID, event.token, event.ownedId);
      },
    );
    CustomGameEventManager.RegisterListener(
      'killcraft_reorder_request',
      (_, event) => {
        this.sendReorderState(event.PlayerID);
      },
    );
    CustomGameEventManager.RegisterListener(
      'killcraft_reorder_swap',
      (_, event) => {
        this.reorderSwap(event.PlayerID, event.ownedA, event.ownedB);
      },
    );

    ListenToGameEvent(
      'entity_killed',
      (event) => this.onEntityKilled(event),
      undefined,
    );
    ListenToGameEvent(
      'npc_spawned',
      (event) => this.onNpcSpawned(event),
      undefined,
    );
    ListenToGameEvent(
      'dota_player_gained_level',
      (event) => {
        this.synchronizePlayer(event.PlayerID);
      },
      undefined,
    );

    GameRules.GetGameModeEntity().SetContextThink(
      'KillcraftOfferThink',
      () => {
        this.tick();
        return 0.1;
      },
      0.1,
    );
  }

  public requestOffer(playerId: PlayerID, source: OfferSource): boolean {
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return false;
    this.ensureProgress(playerId, hero);

    const state = this.getOfferState(playerId);
    state.pending.push({ source });
    if (!state.active) this.startNext(playerId);
    return true;
  }

  /** Queues an offer whose choices are already decided (shop purchases). */
  private enqueueOffer(
    playerId: PlayerID,
    source: OfferSource,
    choices: SpellPackage[],
  ): void {
    const state = this.getOfferState(playerId);
    state.pending.push({ source, choices });
    if (!state.active) this.startNext(playerId);
  }

  public synchronizePlayer(playerId: PlayerID): void {
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return;
    const progress = this.ensureProgress(playerId, hero);
    for (const owned of progress.owned) {
      if (owned.native) {
        this.synchronizeUpgradeMembers(hero, owned.definition);
      } else if (!this.pendingOwnedPackages.has(owned.ownedId)) {
        this.applyAcquiredPackage(hero, owned.definition, false);
      }
    }
    // Keep the visible "extra slots" buff in sync (survives death/re-pick).
    const bonus = this.bonusSlots.get(playerId) ?? 0;
    if (bonus > 0) this.applySlotBuff(hero, bonus);
  }

  private onNpcSpawned(event: NpcSpawnedEvent): void {
    const entity = EntIndexToHScript(event.entindex);
    if (!entity || !entity.IsBaseNPC()) return;
    const unit = entity as CDOTA_BaseNPC;
    if (!unit.IsRealHero()) return;
    const hero = unit as CDOTA_BaseNPC_Hero;
    if (hero.IsIllusion() || this.isCloneUnit(hero)) return;
    const playerId = hero.GetPlayerOwnerID();
    if (!PlayerResource.IsValidPlayerID(playerId)) return;
    if (PlayerResource.GetSelectedHeroEntity(playerId) !== hero) return;
    this.synchronizePlayer(playerId);
  }

  private onEntityKilled(event: EntityKilledEvent): void {
    if (GameRules.State_Get() !== GameState.GAME_IN_PROGRESS) return;
    const killedEntity = EntIndexToHScript(event.entindex_killed);
    if (!killedEntity || !killedEntity.IsBaseNPC()) return;
    const victimUnit = killedEntity as CDOTA_BaseNPC;
    if (!victimUnit.IsRealHero()) return;
    const victim = victimUnit as CDOTA_BaseNPC_Hero;
    if (
      victim.IsIllusion() ||
      this.isCloneUnit(victim) ||
      victim.IsReincarnating()
    )
      return;

    const victimId = victim.GetPlayerOwnerID();
    if (!PlayerResource.IsValidPlayerID(victimId)) return;

    const now = GameRules.GetGameTime();
    if (now - (this.lastVictimDeathTime.get(victimId) ?? -100) < 0.25) return;
    this.lastVictimDeathTime.set(victimId, now);

    // Pity tracks every death, however it happened.
    this.registerDeath(victimId);

    // Resolve the killer only when an enemy hero landed the blow.
    const killerId = this.resolveEnemyHeroKiller(event, victim, victimId);
    if (killerId === undefined) {
      // No enemy hero credit: the victim's spree simply ends.
      this.mostWanted.onDeath(victimId);
      return;
    }

    // A kill breaks the killer's pity streak, pays out any bounty, and earns a
    // normal offer.
    this.deathStreak.set(killerId, 0);
    this.mostWanted.onKill(killerId, victimId);
    this.requestOffer(killerId, 'kill');
  }

  /** Returns the player id of the enemy hero credited with this kill, or
   *  undefined when the death wasn't an enemy-hero takedown. */
  private resolveEnemyHeroKiller(
    event: EntityKilledEvent,
    victim: CDOTA_BaseNPC_Hero,
    victimId: PlayerID,
  ): PlayerID | undefined {
    const attackerEntity = EntIndexToHScript(event.entindex_attacker);
    if (!attackerEntity || !attackerEntity.IsBaseNPC()) return undefined;
    const attacker = attackerEntity as CDOTA_BaseNPC;
    const killerId = attacker.GetPlayerOwnerID();
    if (!PlayerResource.IsValidPlayerID(killerId) || killerId === victimId)
      return undefined;
    const killerHero = PlayerResource.GetSelectedHeroEntity(killerId);
    if (!killerHero || killerHero.GetTeamNumber() === victim.GetTeamNumber())
      return undefined;
    return killerId;
  }

  /** Increments the player's death streak; a third straight death (with no kill
   *  in between) grants a pity offer and resets the streak. */
  private registerDeath(playerId: PlayerID): void {
    const streak = (this.deathStreak.get(playerId) ?? 0) + 1;
    if (streak >= PITY_DEATH_THRESHOLD) {
      this.deathStreak.set(playerId, 0);
      this.requestOffer(playerId, 'pity');
    } else {
      this.deathStreak.set(playerId, streak);
    }
  }

  private tick(): void {
    const now = GameRules.GetGameTime();
    for (const [playerId, state] of this.offers) {
      const active = state.active;
      if (!active) continue;
      if (now >= active.deadline) {
        this.resolveActive(playerId);
        continue;
      }
      if (active.botActionAt !== undefined && now >= active.botActionAt) {
        active.botActionAt = undefined;
        this.resolveBotChoice(playerId, active);
      }
    }

    if (now - this.lastMaintenance >= 0.5) {
      this.lastMaintenance = now;
      for (const [playerId] of this.progress) {
        this.synchronizePlayer(playerId);
        this.logAbilityStateChanges(playerId);
      }
    }
  }

  private startNext(playerId: PlayerID): void {
    const state = this.getOfferState(playerId);
    const pending = state.pending.shift();
    if (!pending) return;
    const source = pending.source;

    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) {
      state.pending.unshift(pending);
      return;
    }
    const progress = this.ensureProgress(playerId, hero);
    const choices =
      pending.choices ??
      (source === 'pity'
        ? this.registry.rollPityOffer(hero, progress.owned, OFFER_COUNT)
        : this.registry.rollOffer(
            hero,
            progress.owned,
            OFFER_COUNT,
            source === 'ultimate',
          ));
    if (choices.length === 0) return;

    const active: ActiveOffer = {
      token: this.nextToken++,
      source,
      choices,
      deadline: GameRules.GetGameTime() + OFFER_SECONDS,
      stage: 'offer',
    };
    if (PlayerResource.IsFakeClient(playerId))
      active.botActionAt = GameRules.GetGameTime() + 0.8;
    state.active = active;
    this.sendOffer(playerId, active);
  }

  private chooseOffer(
    playerId: PlayerID,
    token: number,
    spellId: string,
  ): void {
    const active = this.getOfferState(playerId).active;
    if (!active || active.token !== token || active.stage !== 'offer') return;
    const selected = active.choices.find((choice) => choice.id === spellId);
    if (!selected) return;

    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return;
    const progress = this.ensureProgress(playerId, hero);
    if (progress.owned.length < this.maxSlotsFor(playerId)) {
      this.grantPackage(playerId, hero, progress, selected, active.token);
      this.resolveActive(playerId);
      return;
    }

    active.stage = 'replacement';
    active.selected = selected;
    active.deadline = GameRules.GetGameTime() + OFFER_SECONDS;
    if (PlayerResource.IsFakeClient(playerId))
      active.botActionAt = GameRules.GetGameTime() + 0.8;
    this.sendReplacement(playerId, active, progress);
  }

  private chooseReplacement(
    playerId: PlayerID,
    token: number,
    ownedId: string,
  ): void {
    const active = this.getOfferState(playerId).active;
    if (
      !active ||
      active.token !== token ||
      active.stage !== 'replacement' ||
      !active.selected
    ) {
      return;
    }
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return;
    const progress = this.ensureProgress(playerId, hero);
    const index = progress.owned.findIndex(
      (owned) => owned.ownedId === ownedId,
    );
    if (index < 0) return;

    // A steal into a full arsenal finalizes here: charge the buyer and pull the
    // spell from the victim only once the replacement is actually chosen.
    if (active.steal) {
      if (!this.finalizeSteal(playerId, active.steal)) {
        this.resolveActive(playerId);
        return;
      }
    }

    const replaced = progress.owned[index];
    this.removePackage(hero, replaced.definition);
    progress.owned.splice(index, 1);
    this.grantPackage(playerId, hero, progress, active.selected, active.token);
    this.resolveActive(playerId);
  }

  private discard(playerId: PlayerID, token: number): void {
    const active = this.getOfferState(playerId).active;
    if (!active || active.token !== token) return;
    // Declining a normal offer trades it for a gem at either stage (the initial
    // choice or the "replace one" step). A steal is paid for in gems separately,
    // so discarding it grants nothing.
    if (!active.steal) this.gems.add(playerId, GEM_PER_DISCARD);
    this.resolveActive(playerId);
  }

  private resolveActive(playerId: PlayerID): void {
    const state = this.getOfferState(playerId);
    const token = state.active?.token;
    state.active = undefined;
    if (token !== undefined)
      this.sendToPlayer(playerId, 'killcraft_offer_closed', { token });
    this.startNext(playerId);
  }

  private resolveBotChoice(playerId: PlayerID, active: ActiveOffer): void {
    if (active.stage === 'offer') {
      const choice = active.choices[RandomInt(0, active.choices.length - 1)];
      this.chooseOffer(playerId, active.token, choice.id);
      return;
    }
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return;
    const progress = this.ensureProgress(playerId, hero);
    if (progress.owned.length === 0) return;
    const replaced = progress.owned[RandomInt(0, progress.owned.length - 1)];
    this.chooseReplacement(playerId, active.token, replaced.ownedId);
  }

  // --- Shop: gem-funded purchases ---------------------------------------

  private purchase(playerId: PlayerID, item: KillcraftShopItem): void {
    // One transaction at a time: never open a shop flow over a live offer.
    if (this.getOfferState(playerId).active) return;
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return;
    if (item === 'ultimate') this.purchaseUltimateOffer(playerId, hero);
    else if (item === 'steal') this.openTargetShop(playerId, hero, 'steal');
    else if (item === 'curse') this.openTargetShop(playerId, hero, 'curse');
    else if (item === 'slot') this.purchaseExtraSlot(playerId, hero);
    else if (item === 'sell') this.openSellShop(playerId, hero);
    else if (item === 'buyback') this.purchaseBuyback(playerId, hero);
  }

  /** Buy a normal ability offering for gold, on demand. */
  private buyOffer(playerId: PlayerID): void {
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return;
    if (PlayerResource.GetGold(playerId) < BUY_OFFER_GOLD_COST) {
      this.notify(
        playerId,
        `You need ${BUY_OFFER_GOLD_COST} gold to buy an offering.`,
      );
      return;
    }
    PlayerResource.SpendGold(
      playerId,
      BUY_OFFER_GOLD_COST,
      ModifyGoldReason.PURCHASE_ITEM,
    );
    this.requestOffer(playerId, 'purchase');
  }

  private maxSlotsFor(playerId: PlayerID): number {
    return MAX_LOGICAL_SPELLS + (this.bonusSlots.get(playerId) ?? 0);
  }

  private purchaseExtraSlot(
    playerId: PlayerID,
    hero: CDOTA_BaseNPC_Hero,
  ): void {
    const current = this.bonusSlots.get(playerId) ?? 0;
    if (current >= MAX_EXTRA_SLOTS) {
      this.notify(playerId, 'Your arsenal is already at maximum size.');
      return;
    }
    if (!this.gems.trySpend(playerId, EXTRA_SLOT_COST)) return;
    this.bonusSlots.set(playerId, current + 1);
    this.applySlotBuff(hero, current + 1);
    this.notify(
      playerId,
      `Arsenal expanded — you can now hold ${this.maxSlotsFor(playerId)} spells.`,
    );
  }

  /** Mirrors the bought slot count onto a visible stacking buff. */
  private applySlotBuff(hero: CDOTA_BaseNPC_Hero, stacks: number): void {
    if (stacks <= 0) return;
    let buff = hero.FindModifierByName('modifier_killcraft_arsenal_slots');
    if (!buff)
      buff = hero.AddNewModifier(
        hero,
        undefined,
        'modifier_killcraft_arsenal_slots',
        {},
      );
    if (buff !== undefined) buff.SetStackCount(stacks);
  }

  private purchaseBuyback(playerId: PlayerID, hero: CDOTA_BaseNPC_Hero): void {
    if (hero.IsAlive()) {
      this.notify(playerId, 'Buyback is only available while you are dead.');
      return;
    }
    if (!this.gems.trySpend(playerId, BUYBACK_COST)) return;
    hero.RespawnHero(false, false);
    this.notify(playerId, 'Bought back into the fight.');
  }

  private purchaseUltimateOffer(
    playerId: PlayerID,
    hero: CDOTA_BaseNPC_Hero,
  ): void {
    if (!this.gems.canAfford(playerId, ULTIMATE_SHOP_COST)) return;
    const progress = this.ensureProgress(playerId, hero);
    const choices = this.registry.rollOffer(
      hero,
      progress.owned,
      OFFER_COUNT,
      true,
    );
    if (choices.length === 0) {
      this.notify(playerId, 'No new ultimates are available right now.');
      return;
    }
    if (!this.gems.trySpend(playerId, ULTIMATE_SHOP_COST)) return;
    this.enqueueOffer(playerId, 'ultimate', choices);
  }

  // --- Steal / Curse (enemy-targeting flows) ----------------------------

  private openTargetShop(
    playerId: PlayerID,
    hero: CDOTA_BaseNPC_Hero,
    action: KillcraftTargetAction,
  ): void {
    const cost = action === 'steal' ? STEAL_SHOP_COST : CURSE_COST;
    if (!this.gems.canAfford(playerId, cost)) return;
    const enemies = this.collectTargets(playerId, hero, action);
    if (enemies.length === 0) {
      this.notify(
        playerId,
        action === 'steal'
          ? 'No enemy spells are available to steal.'
          : 'No enemy spells are available to curse.',
      );
      return;
    }
    const token = this.nextStealToken++;
    this.stealSessions.set(playerId, token);
    this.sendToPlayer(playerId, 'killcraft_steal_open', {
      token,
      cost,
      action,
      enemies,
    });
  }

  private collectTargets(
    playerId: PlayerID,
    hero: CDOTA_BaseNPC_Hero,
    action: KillcraftTargetAction,
  ): KillcraftStealEnemy[] {
    const team = hero.GetTeamNumber();
    const enemies: KillcraftStealEnemy[] = [];
    // Iterate every player (not just those already tracked) and discover their
    // packages on demand, so an enemy's default spells show even before they've
    // ever received an offer.
    for (let other = 0; other < DOTA_MAX_TEAM_PLAYERS; other++) {
      const otherId = other as PlayerID;
      if (otherId === playerId) continue;
      if (!PlayerResource.IsValidPlayerID(otherId)) continue;
      const enemyHero = PlayerResource.GetSelectedHeroEntity(otherId);
      if (!enemyHero || enemyHero.GetTeamNumber() === team) continue;
      const progress = this.ensureProgress(otherId, enemyHero);
      const spells: KillcraftStealSpell[] = [];
      for (const owned of progress.owned) {
        const ability = enemyHero.FindAbilityByName(
          owned.definition.displayAbility,
        );
        spells.push({
          ownedId: owned.ownedId,
          ability: owned.definition.displayAbility,
          level: ability ? ability.GetLevel() : 0,
          ultimate: owned.definition.ultimate ? 1 : 0,
        });
      }
      if (spells.length === 0) continue;
      enemies.push({
        playerId: otherId,
        heroName: enemyHero.GetUnitName(),
        playerName: PlayerResource.GetPlayerName(otherId),
        spells,
      });
    }
    return enemies;
  }

  private chooseTarget(
    playerId: PlayerID,
    token: number,
    action: KillcraftTargetAction,
    targetPlayerId: PlayerID,
    ownedId: string,
  ): void {
    if (this.stealSessions.get(playerId) !== token) return;
    if (action === 'curse') {
      this.castCurse(playerId, targetPlayerId, ownedId);
      return;
    }
    if (this.getOfferState(playerId).active) return;
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return;
    const victim = this.findStealVictimPackage(
      playerId,
      hero,
      targetPlayerId,
      ownedId,
    );
    if (!victim || !this.gems.canAfford(playerId, STEAL_SHOP_COST)) return;

    const progress = this.ensureProgress(playerId, hero);
    const steal: StealContext = { victimId: targetPlayerId, ownedId };
    if (progress.owned.length < this.maxSlotsFor(playerId)) {
      if (!this.finalizeSteal(playerId, steal)) return;
      this.stealSessions.delete(playerId);
      this.grantPackage(
        playerId,
        hero,
        progress,
        victim.definition,
        this.nextToken++,
      );
      return;
    }

    // Full arsenal: route through the replacement modal. The steal finalizes
    // (charge buyer + strip victim) only when the player picks what to replace.
    this.stealSessions.delete(playerId);
    const active: ActiveOffer = {
      token: this.nextToken++,
      source: 'steal',
      choices: [],
      deadline: GameRules.GetGameTime() + OFFER_SECONDS,
      stage: 'replacement',
      selected: victim.definition,
      steal,
    };
    this.getOfferState(playerId).active = active;
    this.sendReplacement(playerId, active, progress);
  }

  private findStealVictimPackage(
    playerId: PlayerID,
    hero: CDOTA_BaseNPC_Hero,
    targetPlayerId: PlayerID,
    ownedId: string,
  ): OwnedSpellPackage | undefined {
    if (targetPlayerId === playerId) return undefined;
    const victimHero = PlayerResource.GetSelectedHeroEntity(targetPlayerId);
    if (!victimHero || victimHero.GetTeamNumber() === hero.GetTeamNumber())
      return undefined;
    const victimProgress = this.progress.get(targetPlayerId);
    if (!victimProgress) return undefined;
    // Both acquired and native (default) spells can be stolen.
    return victimProgress.owned.find((owned) => owned.ownedId === ownedId);
  }

  /** Charges the buyer and strips the package from the victim. Returns whether
   *  the transfer succeeded; the caller then grants the package to the buyer. */
  private finalizeSteal(playerId: PlayerID, steal: StealContext): boolean {
    const victimHero = PlayerResource.GetSelectedHeroEntity(steal.victimId);
    const victimProgress = this.progress.get(steal.victimId);
    if (!victimHero || !victimProgress) return false;
    const index = victimProgress.owned.findIndex(
      (owned) => owned.ownedId === steal.ownedId,
    );
    if (index < 0) return false;
    if (!this.gems.trySpend(playerId, STEAL_SHOP_COST)) return false;

    const stolen = victimProgress.owned[index];
    this.removePackage(victimHero, stolen.definition);
    victimProgress.owned.splice(index, 1);
    // A stolen native must not be handed back by native re-discovery.
    if (stolen.native)
      this.markStrippedNative(steal.victimId, stolen.definition.displayAbility);
    victimHero.EmitSound('General.Cancel');
    const thiefName = this.shortName(playerId);
    this.notify(
      steal.victimId,
      `${thiefName} stole your spell`,
      stolen.definition.displayAbility,
    );
    this.synchronizePlayer(steal.victimId);
    return true;
  }

  /** A player's name, falling back to a prettified hero name (e.g. bots). */
  private shortName(playerId: PlayerID): string {
    const name = PlayerResource.GetPlayerName(playerId);
    if (name && name.length > 0) return name;
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return 'An enemy';
    const words = hero.GetUnitName().replace('npc_dota_hero_', '').split('_');
    let pretty = '';
    for (const word of words) {
      if (word.length === 0) continue;
      const cased = word.charAt(0).toUpperCase() + word.slice(1);
      pretty = pretty.length === 0 ? cased : `${pretty} ${cased}`;
    }
    return pretty;
  }

  private markStrippedNative(playerId: PlayerID, displayAbility: string): void {
    let set = this.strippedNatives.get(playerId);
    if (!set) {
      set = new Set<string>();
      this.strippedNatives.set(playerId, set);
    }
    set.add(displayAbility);
  }

  /** Curse: puts a chosen enemy spell on a long cooldown (a targeted silence).
   *  A cooldown survives the regular sync passes, unlike SetActivated. */
  private castCurse(
    playerId: PlayerID,
    targetPlayerId: PlayerID,
    ownedId: string,
  ): void {
    this.stealSessions.delete(playerId);
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero || targetPlayerId === playerId) return;
    const victimHero = PlayerResource.GetSelectedHeroEntity(targetPlayerId);
    const victimProgress = this.progress.get(targetPlayerId);
    if (
      !victimHero ||
      !victimProgress ||
      victimHero.GetTeamNumber() === hero.GetTeamNumber()
    )
      return;
    const target = victimProgress.owned.find(
      (owned) => owned.ownedId === ownedId,
    );
    if (!target) return;
    const ability = victimHero.FindAbilityByName(
      target.definition.displayAbility,
    );
    if (!ability) return;
    if (!this.gems.trySpend(playerId, CURSE_COST)) return;

    ability.StartCooldown(CURSE_SECONDS);
    victimHero.EmitSound('General.Cancel');
    this.notify(playerId, `Cursed an enemy spell for ${CURSE_SECONDS}s.`);
    this.notify(
      targetPlayerId,
      `One of your spells was cursed — disabled for ${CURSE_SECONDS}s!`,
    );
  }

  // --- Sell -------------------------------------------------------------

  private openSellShop(playerId: PlayerID, hero: CDOTA_BaseNPC_Hero): void {
    const progress = this.ensureProgress(playerId, hero);
    const spells: KillcraftStealSpell[] = [];
    for (const owned of progress.owned) {
      const ability = hero.FindAbilityByName(owned.definition.displayAbility);
      spells.push({
        ownedId: owned.ownedId,
        ability: owned.definition.displayAbility,
        level: ability ? ability.GetLevel() : 0,
        ultimate: owned.definition.ultimate ? 1 : 0,
      });
    }
    if (spells.length === 0) {
      this.notify(playerId, 'You have no spells to sell.');
      return;
    }
    const token = this.nextStealToken++;
    this.sellSessions.set(playerId, token);
    this.sendToPlayer(playerId, 'killcraft_sell_open', {
      token,
      refund: SELL_REFUND,
      spells,
    });
  }

  private chooseSell(playerId: PlayerID, token: number, ownedId: string): void {
    if (this.sellSessions.get(playerId) !== token) return;
    this.sellSessions.delete(playerId);
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return;
    const progress = this.ensureProgress(playerId, hero);
    const index = progress.owned.findIndex(
      (owned) => owned.ownedId === ownedId,
    );
    if (index < 0) return;
    const sold = progress.owned[index];
    this.removePackage(hero, sold.definition);
    progress.owned.splice(index, 1);
    // Selling a default spell must stick across native re-discovery.
    if (sold.native)
      this.markStrippedNative(playerId, sold.definition.displayAbility);
    this.gems.add(playerId, SELL_REFUND);
    this.notify(playerId, `Sold a spell for ${SELL_REFUND} gem.`);
  }

  // --- Arsenal reorder --------------------------------------------------

  private sendReorderState(playerId: PlayerID): void {
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return;
    const progress = this.ensureProgress(playerId, hero);
    // Present the list in the actual ability-bar slot order so it mirrors reality.
    const ordered = this.orderBySlot(hero, progress.owned);

    print(
      `[Killcraft][reorder] sendState player=${playerId} hero=${hero.GetUnitName()} owned=${progress.owned.length}`,
    );
    for (const owned of ordered) {
      const slot = this.slotOf(hero, owned.definition.displayAbility);
      const members = owned.definition.members
        .map((member) => member.name)
        .join(',');
      print(
        `[Killcraft][reorder]   slot=${slot} display=${owned.definition.displayAbility} ult=${owned.definition.ultimate ? 1 : 0} members=[${members}]`,
      );
    }

    this.sendToPlayer(playerId, 'killcraft_reorder_open', {
      spells: ordered.map((owned) => ({
        ownedId: owned.ownedId,
        ability: owned.definition.displayAbility,
        ultimate: owned.definition.ultimate ? 1 : 0,
        native: owned.native ? 1 : 0,
      })),
    });
  }

  /** Reorders two owned spells — one arrow click is one adjacent swap. */
  private reorderSwap(
    playerId: PlayerID,
    ownedA: string,
    ownedB: string,
  ): void {
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return;
    const progress = this.ensureProgress(playerId, hero);
    const a = progress.owned.find((owned) => owned.ownedId === ownedA);
    const b = progress.owned.find((owned) => owned.ownedId === ownedB);
    if (!a || !b || a === b) return;
    const nameA = a.definition.displayAbility;
    const nameB = b.definition.displayAbility;
    const abilityA = hero.FindAbilityByName(nameA);
    const abilityB = hero.FindAbilityByName(nameB);
    if (!abilityA || !abilityB) return;
    const slotA = abilityA.GetAbilityIndex();
    const slotB = abilityB.GetAbilityIndex();
    if (slotA < 0 || slotB < 0 || slotA === slotB) return;
    print(
      `[Killcraft][reorder] SWAP '${nameA}'(slot ${slotA}) <-> '${nameB}'(slot ${slotB}) ...`,
    );
    try {
      hero.SwapAbilities(nameA, nameB, true, true);
      this.refreshReorderedRoots(hero, progress);

      // Some native abilities re-apply their hidden state during the same
      // server frame after moving across an innate or upgrade helper. Refresh
      // once more on the next frame so Panorama receives the final state.
      const heroEntityIndex = hero.entindex();
      Timers.CreateTimer(0.03, () => {
        const currentHero = PlayerResource.GetSelectedHeroEntity(playerId);
        if (!currentHero || currentHero.entindex() !== heroEntityIndex) return;
        const currentProgress = this.progress.get(playerId);
        if (currentProgress)
          this.refreshReorderedRoots(currentHero, currentProgress);
      });
      print(
        `[Killcraft][reorder] SWAP ok: '${nameA}'=${abilityA.GetAbilityIndex()} '${nameB}'=${abilityB.GetAbilityIndex()}`,
      );
    } catch (error) {
      print(`[Killcraft][reorder] SWAP FAILED: ${error}`);
    }
  }

  /** Logical package roots are normally HUD spells. Do not unhide one while a
   *  linked alternate-state control is visible (e.g. Return Chakram or Ethereal
   *  Jaunt); in that state the engine intentionally replaced the root. */
  private refreshReorderedRoots(
    hero: CDOTA_BaseNPC_Hero,
    progress: PlayerProgress,
  ): void {
    for (const owned of progress.owned) {
      const root = hero.FindAbilityByName(owned.definition.displayAbility);
      if (!root) continue;
      const alternateVisible = owned.definition.members.some((member) => {
        if (
          member.name === owned.definition.displayAbility ||
          member.requirement !== 'hidden'
        )
          return false;
        const linked = hero.FindAbilityByName(member.name);
        return linked !== undefined && !linked.IsHidden();
      });
      if (!alternateVisible) {
        root.SetHidden(false);
        root.SetActivated(true);
      }
      for (const member of owned.definition.members) {
        const ability = hero.FindAbilityByName(member.name);
        if (ability) ability.MarkAbilityButtonDirty();
      }
    }
  }

  /** Sorts owned packages by the slot their display ability currently occupies;
   *  anything without a live slot sinks to the bottom. */
  private orderBySlot(
    hero: CDOTA_BaseNPC_Hero,
    owned: OwnedSpellPackage[],
  ): OwnedSpellPackage[] {
    const slotFor = (entry: OwnedSpellPackage): number => {
      const slot = this.slotOf(hero, entry.definition.displayAbility);
      return slot < 0 ? 999 : slot;
    };
    const copy = [...owned];
    copy.sort((left, right) => slotFor(left) - slotFor(right));
    return copy;
  }

  private slotOf(hero: CDOTA_BaseNPC_Hero, abilityName: string): number {
    for (let index = 0; index < hero.GetAbilityCount(); index++) {
      const ability = hero.GetAbilityByIndex(index);
      if (ability && ability.GetAbilityName() === abilityName) return index;
    }
    return -1;
  }

  private notify(playerId: PlayerID, message: string, ability?: string): void {
    this.sendToPlayer(playerId, 'killcraft_notify', { message, ability });
  }

  private grantPackage(
    playerId: PlayerID,
    hero: CDOTA_BaseNPC_Hero,
    progress: PlayerProgress,
    definition: SpellPackage,
    token: number,
  ): void {
    const owned: OwnedSpellPackage = {
      ownedId: `acquired:${playerId}:${token}:${definition.id}`,
      definition,
      native: false,
    };
    progress.owned.push(owned);
    this.pendingOwnedPackages.add(owned.ownedId);
    this.ensureSourceHeroPrecached(definition.sourceHero, playerId, () => {
      this.pendingOwnedPackages.delete(owned.ownedId);
      const currentHero = PlayerResource.GetSelectedHeroEntity(playerId);
      const currentProgress = currentHero
        ? this.progress.get(playerId)
        : undefined;
      if (
        !currentHero ||
        !currentProgress ||
        !currentProgress.owned.some((entry) => entry.ownedId === owned.ownedId)
      ) {
        return;
      }
      this.applyAcquiredPackage(currentHero, definition, true);
      currentHero.EmitSound('General.LevelUp');
    });
  }

  private ensureSourceHeroPrecached(
    sourceHero: string,
    playerId: PlayerID,
    callback: () => void,
  ): void {
    if (this.readySourceHeroes.has(sourceHero)) {
      callback();
      return;
    }

    const existing = this.sourcePrecacheWaiters.get(sourceHero);
    if (existing) {
      existing.push(callback);
      return;
    }

    this.sourcePrecacheWaiters.set(sourceHero, [callback]);
    PrecacheUnitByNameAsync(
      sourceHero,
      () => {
        this.readySourceHeroes.add(sourceHero);
        const waiters = this.sourcePrecacheWaiters.get(sourceHero) ?? [];
        this.sourcePrecacheWaiters.delete(sourceHero);
        for (const waiter of waiters) waiter();
      },
      playerId,
    );
  }

  private applyAcquiredPackage(
    hero: CDOTA_BaseNPC_Hero,
    definition: SpellPackage,
    beginReady: boolean,
  ): void {
    // The array can grow while live associated abilities are discovered.
    let cursor = 0;
    while (cursor < definition.members.length) {
      const member = definition.members[cursor++];
      let ability = hero.FindAbilityByName(member.name);
      const newlyAdded = ability === undefined;
      if (newlyAdded) ability = hero.AddAbility(member.name);
      if (!ability) continue;
      this.registry.discoverAssociatedMembers(definition, ability);
      const targetLevel = this.registry.getMemberLevel(
        member,
        definition,
        hero.GetLevel(),
      );
      if (ability.GetLevel() !== targetLevel) ability.SetLevel(targetLevel);
      if (
        newlyAdded ||
        member.requirement === 'scepter' ||
        member.requirement === 'shard'
      )
        this.applyUpgradeVisibility(hero, ability, member);
      if (beginReady) ability.EndCooldown();

      if (newlyAdded)
        print(
          `[KCDBG][ability-add] hero=${hero.GetUnitName()} package=${definition.displayAbility} member=${member.name} requirement=${member.requirement} index=${ability.GetAbilityIndex()} hidden=${ability.IsHidden() ? 1 : 0} active=${ability.IsActivated() ? 1 : 0} level=${ability.GetLevel()}`,
        );
    }
  }

  private synchronizeUpgradeMembers(
    hero: CDOTA_BaseNPC_Hero,
    definition: SpellPackage,
  ): void {
    for (const member of definition.members) {
      if (member.requirement !== 'scepter' && member.requirement !== 'shard')
        continue;
      const ability = hero.FindAbilityByName(member.name);
      if (ability) this.applyUpgradeVisibility(hero, ability, member);
    }
  }

  /** Logs only state transitions, so casts are visible without console spam. */
  private logAbilityStateChanges(playerId: PlayerID): void {
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    const progress = this.progress.get(playerId);
    if (!hero || !progress) return;
    for (const owned of progress.owned) {
      if (owned.native && owned.definition.members.length <= 1) continue;
      for (const member of owned.definition.members) {
        const ability = hero.FindAbilityByName(member.name);
        const state = ability
          ? `idx=${ability.GetAbilityIndex()} hidden=${ability.IsHidden() ? 1 : 0} active=${ability.IsActivated() ? 1 : 0} level=${ability.GetLevel()} ready=${ability.IsCooldownReady() ? 1 : 0}`
          : 'MISSING';
        const key = `${playerId}:${owned.ownedId}:${member.name}`;
        if (this.debugAbilityStates.get(key) === state) continue;
        this.debugAbilityStates.set(key, state);
        print(
          `[KCDBG][ability-state] player=${playerId} hero=${hero.GetUnitName()} package=${owned.definition.displayAbility} member=${member.name} requirement=${member.requirement} ${state}`,
        );
      }
    }
  }

  private applyUpgradeVisibility(
    hero: CDOTA_BaseNPC_Hero,
    ability: CDOTABaseAbility,
    member: SpellMember,
  ): void {
    if (member.requirement === 'hidden') {
      ability.SetHidden(true);
      ability.SetActivated(true);
      return;
    }
    const available =
      member.requirement === 'none' ||
      (member.requirement === 'scepter' && hero.HasScepter()) ||
      (member.requirement === 'shard' &&
        hero.HasModifier('modifier_item_aghanims_shard'));
    ability.SetHidden(!available);
    ability.SetActivated(available);
  }

  private removePackage(
    hero: CDOTA_BaseNPC_Hero,
    definition: SpellPackage,
  ): void {
    for (let index = definition.members.length - 1; index >= 0; index--) {
      const name = definition.members[index].name;
      if (hero.FindAbilityByName(name)) hero.RemoveAbility(name);
    }
  }

  private ensureProgress(
    playerId: PlayerID,
    hero: CDOTA_BaseNPC_Hero,
  ): PlayerProgress {
    const existing = this.progress.get(playerId);
    if (existing && existing.heroEntityIndex === hero.entindex())
      return existing;

    const acquired = existing?.owned.filter((owned) => !owned.native) ?? [];
    const stripped = this.strippedNatives.get(playerId);
    const natives = this.registry
      .discoverNativePackages(playerId, hero)
      .filter((owned) => !stripped?.has(owned.definition.displayAbility));
    const progress: PlayerProgress = {
      heroEntityIndex: hero.entindex(),
      owned: [...natives, ...acquired],
    };
    this.progress.set(playerId, progress);
    for (const owned of acquired)
      this.applyAcquiredPackage(hero, owned.definition, false);
    print(
      `[Killcraft] Player ${playerId} has ${progress.owned.length} logical starting spell packages.`,
    );
    return progress;
  }

  private getOfferState(playerId: PlayerID): PlayerOfferState {
    let state = this.offers.get(playerId);
    if (!state) {
      state = { pending: [] };
      this.offers.set(playerId, state);
    }
    return state;
  }

  private sendCurrentState(playerId: PlayerID): void {
    const state = this.getOfferState(playerId);
    if (!state.active) return;
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return;
    const progress = this.ensureProgress(playerId, hero);
    if (state.active.stage === 'replacement') {
      this.sendReplacement(playerId, state.active, progress);
    } else {
      this.sendOffer(playerId, state.active);
    }
  }

  private sendOffer(playerId: PlayerID, active: ActiveOffer): void {
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero) return;
    this.sendToPlayer(playerId, 'killcraft_offer_open', {
      token: active.token,
      deadline: active.deadline,
      source: active.source,
      queued: this.getOfferState(playerId).pending.length,
      spells: active.choices.map((definition) =>
        this.toSpellChoice(definition, hero),
      ),
    });
  }

  private sendReplacement(
    playerId: PlayerID,
    active: ActiveOffer,
    progress: PlayerProgress,
  ): void {
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    if (!hero || !active.selected) return;
    this.sendToPlayer(playerId, 'killcraft_replacement_open', {
      token: active.token,
      deadline: active.deadline,
      source: active.source,
      queued: this.getOfferState(playerId).pending.length,
      selected: this.toSpellChoice(active.selected, hero),
      current: progress.owned.map((owned) => ({
        ...this.toSpellChoice(owned.definition, hero),
        ownedId: owned.ownedId,
        native: owned.native ? 1 : 0,
      })),
    });
  }

  private toSpellChoice(
    definition: SpellPackage,
    hero: CDOTA_BaseNPC_Hero,
  ): KillcraftSpellChoice {
    const existing = hero.FindAbilityByName(definition.displayAbility);
    return {
      id: definition.id,
      ability: definition.displayAbility,
      level:
        existing?.GetLevel() ??
        this.registry.getScaledLevel(definition, hero.GetLevel()),
      ultimate: definition.ultimate ? 1 : 0,
      hero: definition.sourceHero,
    };
  }

  private isCloneUnit(unit: CDOTA_BaseNPC): boolean {
    return unit.IsClone();
  }

  private sendToPlayer(
    playerId: PlayerID,
    eventName: string,
    data: object,
  ): void {
    const player = PlayerResource.GetPlayer(playerId);
    if (player)
      CustomGameEventManager.Send_ServerToPlayer<object>(
        player,
        eventName,
        data,
      );
  }
}
