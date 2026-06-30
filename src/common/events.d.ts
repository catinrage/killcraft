interface CustomGameEventDeclarations {
  killcraft_offer_open: KillcraftOfferOpenEvent;
  killcraft_replacement_open: KillcraftReplacementOpenEvent;
  killcraft_offer_closed: KillcraftOfferClosedEvent;
  killcraft_offer_choose: KillcraftOfferChooseEvent;
  killcraft_replacement_choose: KillcraftReplacementChooseEvent;
  killcraft_offer_discard: KillcraftOfferDiscardEvent;
  killcraft_offer_request_state: Record<string, never>;
  // Buy an ability offering with gold
  killcraft_buy_offer: Record<string, never>;
  // Gem economy + shop
  killcraft_gems_update: KillcraftGemsUpdateEvent;
  killcraft_shop_purchase: KillcraftShopPurchaseEvent;
  killcraft_upgrade_purchase: KillcraftUpgradePurchaseEvent;
  killcraft_upgrades_request_state: Record<string, never>;
  killcraft_upgrades_update: KillcraftUpgradesUpdateEvent;
  killcraft_steal_open: KillcraftStealOpenEvent;
  killcraft_steal_choose: KillcraftStealChooseEvent;
  killcraft_steal_cancel: KillcraftStealCancelEvent;
  killcraft_sell_open: KillcraftSellOpenEvent;
  killcraft_sell_choose: KillcraftSellChooseEvent;
  // Arsenal reorder
  killcraft_reorder_request: Record<string, never>;
  killcraft_reorder_open: KillcraftReorderOpenEvent;
  killcraft_reorder_swap: KillcraftReorderSwapEvent;
  // Transient toast (server -> client)
  killcraft_notify: KillcraftNotifyEvent;
  // Most Wanted bounty board (server -> all clients)
  killcraft_most_wanted: KillcraftMostWantedEvent;
}

interface KillcraftSpellChoice {
  id: string;
  ability: string;
  level: number;
  ultimate: 0 | 1;
  // Source hero unit name the ability is borrowed from (e.g. npc_dota_hero_lina).
  hero: string;
}

interface KillcraftOwnedSpellChoice extends KillcraftSpellChoice {
  ownedId: string;
  native: 0 | 1;
}

interface KillcraftOfferOpenEvent {
  token: number;
  deadline: number;
  source: string;
  queued: number;
  spells: KillcraftSpellChoice[];
}

interface KillcraftReplacementOpenEvent {
  token: number;
  deadline: number;
  source: string;
  queued: number;
  selected: KillcraftSpellChoice;
  current: KillcraftOwnedSpellChoice[];
}

interface KillcraftOfferClosedEvent {
  token: number;
}

interface KillcraftOfferChooseEvent {
  token: number;
  spellId: string;
}

interface KillcraftReplacementChooseEvent {
  token: number;
  ownedId: string;
}

interface KillcraftOfferDiscardEvent {
  token: number;
}

interface KillcraftGemsUpdateEvent {
  gems: number;
}

type KillcraftShopItem =
  | 'ultimate'
  | 'steal'
  | 'curse'
  | 'slot'
  | 'sell'
  | 'buyback';

interface KillcraftShopPurchaseEvent {
  item: KillcraftShopItem;
}

type KillcraftHeroUpgrade =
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

interface KillcraftHeroUpgradeLevels {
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

interface KillcraftUpgradePurchaseEvent {
  upgrade: KillcraftHeroUpgrade;
}

interface KillcraftUpgradesUpdateEvent {
  earlyCost: number;
  lateCost: number;
  lateStartLevel: number;
  maxLevel: number;
  levels: KillcraftHeroUpgradeLevels;
}

// Whether an enemy-targeting flow is stealing the spell or cursing it.
type KillcraftTargetAction = 'steal' | 'curse';

interface KillcraftStealSpell {
  ownedId: string;
  ability: string;
  level: number;
  ultimate: 0 | 1;
}

interface KillcraftStealEnemy {
  playerId: number;
  heroName: string;
  playerName: string;
  spells: KillcraftStealSpell[];
}

interface KillcraftStealOpenEvent {
  token: number;
  cost: number;
  action: KillcraftTargetAction;
  enemies: KillcraftStealEnemy[];
}

interface KillcraftStealChooseEvent {
  token: number;
  action: KillcraftTargetAction;
  targetPlayerId: number;
  ownedId: string;
}

interface KillcraftStealCancelEvent {
  token: number;
}

interface KillcraftSellOpenEvent {
  token: number;
  refund: number;
  spells: KillcraftStealSpell[];
}

interface KillcraftSellChooseEvent {
  token: number;
  ownedId: string;
}

interface KillcraftReorderEntry {
  ownedId: string;
  ability: string;
  ultimate: 0 | 1;
  native: 0 | 1;
}

interface KillcraftReorderOpenEvent {
  spells: KillcraftReorderEntry[];
}

interface KillcraftReorderSwapEvent {
  // The two owned-package ids whose ability-bar slots should swap.
  ownedA: string;
  ownedB: string;
}

interface KillcraftNotifyEvent {
  message: string;
  // Optional ability token appended to the toast as its localized spell name.
  ability?: string;
}

interface KillcraftMostWantedTarget {
  playerId: number;
  heroName: string;
  playerName: string;
  streak: number;
  gold: number;
  gems: number;
}

interface KillcraftMostWantedEvent {
  targets: KillcraftMostWantedTarget[];
}
