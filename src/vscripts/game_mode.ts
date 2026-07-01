import { AbilityRegistry } from './killcraft/ability_registry';
import { GemManager } from './killcraft/gem_manager';
import { HeroUpgradeManager } from './killcraft/hero_upgrade_manager';
import { MostWanted } from './killcraft/most_wanted';
import { OfferManager } from './killcraft/offer_manager';

// Killcraft uses a predictable respawn curve: 15 seconds plus half of the
// current elapsed game minute (20 seconds at minute 10, 30 at minute 30).
const BASE_RESPAWN_SECONDS = 15;

// Turbo-style starting gold cushion.
const TURBO_STARTING_GOLD = 600;

// Passive bonus income, granted to every hero on a fixed cadence. XPM is granted
// raw and then doubled by the experience filter below, so the effective XP rate
// is ~2x BONUS_XPM. Interval divides 60 so per-tick amounts stay whole numbers.
const INCOME_INTERVAL = 3;
const BONUS_GPM = 200;
const BONUS_XPM = 200;

const TOOLS_BOTS: Array<[string, boolean]> = [
  ['npc_dota_hero_axe', true],
  ['npc_dota_hero_crystal_maiden', true],
  ['npc_dota_hero_juggernaut', true],
  ['npc_dota_hero_lion', true],
  ['npc_dota_hero_pudge', false],
  ['npc_dota_hero_lina', false],
  ['npc_dota_hero_sniper', false],
  ['npc_dota_hero_earthshaker', false],
  ['npc_dota_hero_phantom_assassin', false],
];

declare global {
  interface CDOTAGameRules {
    Addon: GameMode;
  }
}

export class GameMode {
  public readonly Registry = new AbilityRegistry();
  public readonly Gems = new GemManager();
  public readonly Upgrades = new HeroUpgradeManager(this.Gems);
  public readonly Bounty = new MostWanted(this.Gems);
  public readonly Offers = new OfferManager(
    this.Registry,
    this.Gems,
    this.Bounty,
  );
  private toolsSetupStarted = false;

  public static Precache(this: void, context: CScriptPrecacheContext): void {
    // Precaching every source hero overflows Source 2's 32,767-entry resource
    // table on the normal map. OfferManager precaches only the source hero of
    // an ability a player actually selects.
    PrecacheResource(
      'soundfile',
      'soundevents/soundevents_addon.vsndevts',
      context,
    );
  }

  public static Activate(this: void): void {
    GameRules.Addon = new GameMode();
    GameRules.Addon.configure();
    GameRules.Addon.Offers.start();
    GameRules.Addon.Upgrades.start();
  }

  public Reload(): void {
    for (let player = 0; player < DOTA_MAX_TEAM_PLAYERS; player++) {
      if (!PlayerResource.IsValidPlayerID(player)) continue;
      // Drop the arcane buff so script_reload re-applies it with fresh modifier
      // declarations (a hot reload keeps a stale set otherwise).
      const hero = PlayerResource.GetSelectedHeroEntity(player);
      if (hero) hero.RemoveModifierByName('modifier_killcraft_arcane');
      if (hero) hero.RemoveModifierByName('modifier_killcraft_hero_upgrades');
      if (hero) hero.RemoveModifierByName('modifier_killcraft_aoe_upgrade');
      if (hero)
        hero.RemoveModifierByName('modifier_killcraft_cast_range_upgrade');
      if (hero)
        hero.RemoveModifierByName('modifier_killcraft_cooldown_upgrade');
      this.Offers.synchronizePlayer(player);
      if (hero) this.Upgrades.ensureModifier(hero);
    }
    print('[Killcraft] Scripts reloaded.');
  }

  private configure(): void {
    GameRules.SetCustomGameTeamMaxPlayers(DotaTeam.GOODGUYS, 5);
    GameRules.SetCustomGameTeamMaxPlayers(DotaTeam.BADGUYS, 5);
    GameRules.SetSameHeroSelectionEnabled(false);
    GameRules.SetHeroSelectionTime(60);
    GameRules.SetStrategyTime(10);
    GameRules.SetShowcaseTime(0);
    GameRules.SetPreGameTime(75);

    // Standard passive income is one gold every 0.6 seconds. Killcraft doubles
    // only that passive income; bounties, buildings, and other gold stay normal.
    GameRules.SetGoldTickTime(0.6);
    GameRules.SetGoldPerTick(2);
    GameRules.SetCustomGameSetupTimeout(30);

    // Use Dota's per-player Turbo courier system. The engine owns courier
    // spawning, control, progression, death/respawn, cosmetics, and abilities.
    const mode = GameRules.GetGameModeEntity();
    mode.SetFreeCourierModeEnabled(true);
    mode.SetUseTurboCouriers(true);
    mode.SetStashPurchasingDisabled(false);

    // Remote purchases use the stash as a transit point, allowing Turbo
    // couriers to retrieve and automatically deliver them.
    GameRules.SetUseUniversalShopMode(true);
    GameRules.SetStartingGold(TURBO_STARTING_GOLD);

    mode.SetModifyExperienceFilter((event) => {
      event.experience *= 2;
      return true;
    }, this);

    mode.SetAbilityTuningValueFilter((event) => {
      const entity = EntIndexToHScript(event.entindex_ability_const);
      if (
        entity &&
        entity.IsBaseNPC() === false &&
        (entity as CDOTABaseAbility).GetAbilityName?.() === 'item_tpscroll' &&
        event.value_name_const === 'AbilityCooldown'
      )
        event.value = 25;
      return true;
    }, this);

    // Steady bonus GPM/XPM on top of the passive gold tick.
    mode.SetContextThink(
      'KillcraftBonusIncome',
      () => this.grantBonusIncome(),
      INCOME_INTERVAL,
    );

    ListenToGameEvent(
      'game_rules_state_change',
      () => this.onStateChange(),
      undefined,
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
      'player_chat',
      (event) => this.onPlayerChat(event.playerid, event.text),
      undefined,
    );
  }

  /** Every hero carries the permanent half-cost mana buff; re-applied on each
   *  spawn so it survives death. */
  private onNpcSpawned(event: NpcSpawnedEvent): void {
    const entity = EntIndexToHScript(event.entindex);
    if (!entity || !entity.IsBaseNPC()) return;
    const unit = entity as CDOTA_BaseNPC;
    if (!unit.IsRealHero()) return;
    this.ensureArcaneBuff(unit);
  }

  private ensureArcaneBuff(hero: CDOTA_BaseNPC): void {
    if (hero.HasModifier('modifier_killcraft_arcane')) return;
    hero.AddNewModifier(hero, undefined, 'modifier_killcraft_arcane', {});
    if (!hero.HasModifier('modifier_killcraft_arcane'))
      print(
        '[Killcraft] WARNING: modifier_killcraft_arcane failed to apply (not registered?).',
      );
  }

  /** Grants every hero its share of the bonus GPM/XPM each interval. Only runs
   *  once the game is live; returns the next think delay. */
  private grantBonusIncome(): number {
    if (GameRules.State_Get() !== GameState.GAME_IN_PROGRESS)
      return INCOME_INTERVAL;
    const gold = math.floor((BONUS_GPM * INCOME_INTERVAL) / 60);
    const xp = math.floor((BONUS_XPM * INCOME_INTERVAL) / 60);
    for (let playerId = 0; playerId < DOTA_MAX_TEAM_PLAYERS; playerId++) {
      if (!PlayerResource.IsValidPlayerID(playerId)) continue;
      const hero = PlayerResource.GetSelectedHeroEntity(playerId);
      if (!hero) continue;
      // Belt-and-suspenders: guarantee the mana buff is present.
      this.ensureArcaneBuff(hero);
      if (gold > 0)
        PlayerResource.ModifyGold(
          playerId,
          gold,
          false,
          ModifyGoldReason.GAME_TICK,
        );
      if (xp > 0)
        hero.AddExperience(xp, ModifyXpReason.UNSPECIFIED, false, true, 0);
    }
    return INCOME_INTERVAL;
  }

  /** Tools-mode chat cheats:
   *   !gem [n]  give n gems to yourself (default 10)
   *   !tt       teleport every player to the middle of the map */
  private onPlayerChat(playerId: PlayerID, text: string): void {
    if (!IsInToolsMode()) return;
    const parts = text.split(' ');
    const command = parts[0].toLowerCase();

    if (command === '!gem') {
      const amount = parts.length > 1 ? (tonumber(parts[1]) ?? 0) : 10;
      if (amount > 0) {
        this.Gems.add(playerId, math.floor(amount));
        print(
          `[Killcraft][dev] Gave ${math.floor(amount)} gems to player ${playerId}.`,
        );
      }
      return;
    }

    if (command === '!tt') {
      this.teleportAllToCenter();
    }
  }

  private teleportAllToCenter(): void {
    const center = GetGroundPosition(Vector(0, 0, 0), undefined);
    for (let playerId = 0; playerId < DOTA_MAX_TEAM_PLAYERS; playerId++) {
      if (!PlayerResource.IsValidPlayerID(playerId)) continue;
      const hero = PlayerResource.GetSelectedHeroEntity(playerId);
      if (!hero) continue;
      hero.Stop();
      FindClearSpaceForUnit(hero, center, true);
    }
    print('[Killcraft][dev] Teleported all players to map center.');
  }

  private onEntityKilled(event: EntityKilledEvent): void {
    const entity = EntIndexToHScript(event.entindex_killed);
    if (!entity || !entity.IsBaseNPC()) return;
    const unit = entity as CDOTA_BaseNPC;
    if (!unit.IsRealHero() || unit.IsReincarnating()) return;
    const hero = unit as CDOTA_BaseNPC_Hero;
    // The engine sets the respawn timer as part of the death it is processing,
    // so it isn't final yet on this frame. Replace it one tick later.
    Timers.CreateTimer(0.03, () => {
      if (hero.IsNull() || hero.IsAlive()) return;
      const elapsedMinutes =
        math.max(0, GameRules.GetDOTATime(false, false)) / 60;
      hero.SetTimeUntilRespawn(BASE_RESPAWN_SECONDS + elapsedMinutes / 2);
    });
  }

  private onStateChange(): void {
    if (
      GameRules.State_Get() !== GameState.CUSTOM_GAME_SETUP ||
      !IsInToolsMode()
    )
      return;
    if (this.toolsSetupStarted) return;
    this.toolsSetupStarted = true;

    for (const [heroName, radiant] of TOOLS_BOTS)
      Tutorial.AddBot(heroName, '', '', radiant);
    Timers.CreateTimer(3, () => {
      if (GameRules.State_Get() === GameState.CUSTOM_GAME_SETUP)
        GameRules.FinishCustomGameSetup();
    });
  }
}
