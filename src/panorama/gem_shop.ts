/**
 * Killcraft gem HUD + shop + arsenal reorder.
 *
 * All three surfaces live in one Panorama context so the shop can open the
 * reorder modal directly without cross-context messaging. The server owns every
 * balance and transaction; this script only renders state and relays intent.
 */

const TOAST_SECONDS = 2.6;
const CURSE_COST = 4;
const SLOT_COST = 8;
const BUYBACK_COST = 5;

// Keys the player may bind spells to (alone or with Alt/Ctrl/Shift held).
// Default ability keys (Q/W/E/R/D/F) and item digits are excluded so binding
// never steals normal casting.
const BIND_KEYS = [
  'T', 'Y', 'G', 'H', 'Z', 'X', 'C', 'V', 'B', 'N', 'J', 'K', 'L',
];
const BIND_HINT =
  'Click BIND, then press a free key — hold Alt / Ctrl / Shift for combos.';

interface ReorderItem {
  ownedId: string;
  ability: string;
  ultimate: boolean;
  native: boolean;
}

class KillcraftGemShop {
  private readonly gemCount = $('#GemCount') as LabelPanel;
  private readonly shopGemCount = $('#ShopGemCount') as LabelPanel;
  private readonly toast = $('#KcToast') as LabelPanel;

  private readonly shopModal = $('#ShopModal');
  private readonly buyUltimate = $('#BuyUltimate');
  private readonly buySteal = $('#BuySteal');

  private readonly stealModal = $('#StealModal');
  private readonly stealList = $('#StealList');
  private readonly stealGemCount = $('#StealGemCount') as LabelPanel;
  private readonly stealTitle = $('#StealTitle') as LabelPanel;
  private readonly stealPrompt = $('#StealPrompt') as LabelPanel;

  private readonly sellModal = $('#SellModal');
  private readonly sellList = $('#SellList');
  private readonly sellGemCount = $('#SellGemCount') as LabelPanel;

  private readonly reorderModal = $('#ReorderModal');
  private readonly reorderList = $('#ReorderList');

  private readonly helpModal = $('#HelpModal');

  private readonly mostWantedBar = $('#MostWantedBar');
  private readonly mostWantedList = $('#MostWantedList');

  private gems = 0;
  private ultimateCost = 4;
  private stealCost = 6;
  private stealToken = 0;
  private stealAction: 'steal' | 'curse' = 'steal';
  private sellToken = 0;
  private toastGeneration = 0;

  private reorderItems: ReorderItem[] = [];

  public constructor() {
    GameEvents.Subscribe('killcraft_gems_update', (event) =>
      this.onGems(event.gems),
    );
    GameEvents.Subscribe('killcraft_steal_open', (event) =>
      this.onStealOpen(event),
    );
    GameEvents.Subscribe('killcraft_reorder_open', (event) =>
      this.onReorderOpen(event),
    );
    GameEvents.Subscribe('killcraft_notify', (event) =>
      this.showToast(event.message, event.ability),
    );
    GameEvents.Subscribe('killcraft_most_wanted', (event) =>
      this.onMostWanted(event),
    );
    GameEvents.Subscribe('killcraft_sell_open', (event) =>
      this.onSellOpen(event),
    );

    $('#BuyOfferButton').SetPanelEvent('onactivate', () => this.buyOffer());

    $('#HelpButton').SetPanelEvent('onactivate', () => this.openHelp());
    $('#HelpShade').SetPanelEvent('onactivate', () => this.closeHelp());
    $('#HelpClose').SetPanelEvent('onactivate', () => this.closeHelp());
    $('#HelpTabBasics').SetPanelEvent('onactivate', () =>
      this.showHelpTab('Basics'),
    );
    $('#HelpTabShop').SetPanelEvent('onactivate', () =>
      this.showHelpTab('Shop'),
    );
    $('#HelpTabCombat').SetPanelEvent('onactivate', () =>
      this.showHelpTab('Combat'),
    );
    $('#ReorderButton').SetPanelEvent('onactivate', () => this.requestReorder());
    $('#GemBadge').SetPanelEvent('onactivate', () => this.openShop());
    $('#ShopShade').SetPanelEvent('onactivate', () => this.closeShop());
    $('#CloseShop').SetPanelEvent('onactivate', () => this.closeShop());
    this.buyUltimate.SetPanelEvent('onactivate', () => this.purchaseUltimate());
    this.buySteal.SetPanelEvent('onactivate', () => this.purchaseSteal());
    $('#BuyCurse').SetPanelEvent('onactivate', () => this.purchaseCurse());
    $('#BuySlot').SetPanelEvent('onactivate', () => this.purchaseSlot());
    $('#BuySell').SetPanelEvent('onactivate', () => this.purchaseSell());
    $('#BuyBuyback').SetPanelEvent('onactivate', () => this.purchaseBuyback());
    $('#StealBack').SetPanelEvent('onactivate', () => this.closeSteal());
    $('#StealShade').SetPanelEvent('onactivate', () => this.closeSteal());
    $('#SellBack').SetPanelEvent('onactivate', () => this.closeSell());
    $('#SellShade').SetPanelEvent('onactivate', () => this.closeSell());

    $('#ReorderShade').SetPanelEvent('onactivate', () => this.closeReorder());
    $('#ReorderClose').SetPanelEvent('onactivate', () => this.closeReorder());

    // Ask the server to push our current balance on load.
    GameEvents.SendCustomGameEventToServer(
      'killcraft_offer_request_state',
      {},
    );
  }

  private onGems(gems: number): void {
    const gained = gems > this.gems;
    this.gems = gems;
    this.gemCount.text = `${gems}`;
    this.shopGemCount.text = `${gems}`;
    this.stealGemCount.text = `${gems}`;
    this.sellGemCount.text = `${gems}`;
    if (gained) {
      const badge = $('#GemBadge');
      badge.RemoveClass('Pulse');
      badge.AddClass('Pulse');
    }
    this.refreshAffordability();
  }

  private refreshAffordability(): void {
    this.buyUltimate.SetHasClass('Unaffordable', this.gems < this.ultimateCost);
    this.buySteal.SetHasClass('Unaffordable', this.gems < this.stealCost);
    $('#BuyCurse').SetHasClass('Unaffordable', this.gems < CURSE_COST);
    $('#BuySlot').SetHasClass('Unaffordable', this.gems < SLOT_COST);
    $('#BuyBuyback').SetHasClass('Unaffordable', this.gems < BUYBACK_COST);
  }

  // --- Shop -------------------------------------------------------------

  private openShop(): void {
    this.refreshAffordability();
    this.shopModal.RemoveClass('Hidden');
    Game.EmitSound('Killcraft.WindowOpen');
  }

  private closeShop(): void {
    this.shopModal.AddClass('Hidden');
  }

  private closeSteal(): void {
    this.stealModal.AddClass('Hidden');
    if (this.stealToken !== 0) {
      GameEvents.SendCustomGameEventToServer('killcraft_steal_cancel', {
        token: this.stealToken,
      });
      this.stealToken = 0;
    }
  }

  private purchaseUltimate(): void {
    if (this.gems < this.ultimateCost) {
      this.deny();
      return;
    }
    Game.EmitSound('General.ButtonClick');
    GameEvents.SendCustomGameEventToServer('killcraft_shop_purchase', {
      item: 'ultimate',
    });
    this.closeShop();
  }

  private purchaseSteal(): void {
    if (this.gems < this.stealCost) {
      this.deny();
      return;
    }
    Game.EmitSound('General.ButtonClick');
    GameEvents.SendCustomGameEventToServer('killcraft_shop_purchase', {
      item: 'steal',
    });
  }

  private purchaseCurse(): void {
    if (this.gems < CURSE_COST) {
      this.deny();
      return;
    }
    Game.EmitSound('General.ButtonClick');
    GameEvents.SendCustomGameEventToServer('killcraft_shop_purchase', {
      item: 'curse',
    });
  }

  private purchaseSlot(): void {
    if (this.gems < SLOT_COST) {
      this.deny();
      return;
    }
    Game.EmitSound('General.ButtonClick');
    GameEvents.SendCustomGameEventToServer('killcraft_shop_purchase', {
      item: 'slot',
    });
    this.closeShop();
  }

  private purchaseSell(): void {
    Game.EmitSound('General.ButtonClick');
    GameEvents.SendCustomGameEventToServer('killcraft_shop_purchase', {
      item: 'sell',
    });
  }

  private purchaseBuyback(): void {
    if (this.gems < BUYBACK_COST) {
      this.deny();
      return;
    }
    Game.EmitSound('Killcraft.GemBuyback');
    GameEvents.SendCustomGameEventToServer('killcraft_shop_purchase', {
      item: 'buyback',
    });
    this.closeShop();
  }

  private onStealOpen(event: NetworkedData<KillcraftStealOpenEvent>): void {
    this.stealToken = event.token;
    this.stealCost = event.cost;
    this.stealAction = event.action === 'curse' ? 'curse' : 'steal';
    this.stealList.RemoveAndDeleteChildren();

    const curse = this.stealAction === 'curse';
    this.stealTitle.text = curse ? 'CURSE A SPELL' : 'STEAL A SPELL';
    this.stealPrompt.text = curse
      ? 'Choose an enemy, then a spell to disable for 60s.'
      : 'Choose an enemy, then one of their spells to rip away.';

    for (const enemy of this.toArray(event.enemies)) {
      this.createStealEnemy(enemy);
    }
    // The target picker is its own modal opened on top of (and replacing) the shop.
    this.shopModal.AddClass('Hidden');
    this.stealModal.RemoveClass('Hidden');
    Game.EmitSound('Killcraft.WindowOpen');
  }

  private onSellOpen(event: NetworkedData<KillcraftSellOpenEvent>): void {
    this.sellToken = event.token;
    this.sellList.RemoveAndDeleteChildren();
    for (const spell of this.toArray(event.spells)) {
      this.createSellSpell(spell);
    }
    this.shopModal.AddClass('Hidden');
    this.sellModal.RemoveClass('Hidden');
    Game.EmitSound('Killcraft.WindowOpen');
  }

  private createSellSpell(
    spell: NetworkedData<KillcraftStealSpell>,
  ): void {
    const card = $.CreatePanel('Panel', this.sellList, '');
    card.AddClass('StealSpell');
    card.SetHasClass('Ultimate', spell.ultimate === 1);
    card.hittest = true;

    const image = $.CreatePanel('DOTAAbilityImage', card, '') as AbilityImage;
    image.AddClass('StealSpellImage');
    image.abilityname = spell.ability;

    const label = $.CreatePanel('Label', card, '');
    label.AddClass('StealSpellName');
    label.text = this.abilityName(spell.ability);

    card.SetPanelEvent('onactivate', () => {
      if (this.sellToken === 0) return;
      Game.EmitSound('Killcraft.SellSpell');
      GameEvents.SendCustomGameEventToServer('killcraft_sell_choose', {
        token: this.sellToken,
        ownedId: spell.ownedId,
      });
      this.sellToken = 0;
      this.sellModal.AddClass('Hidden');
    });
    card.SetPanelEvent('onmouseover', () => {
      $.DispatchEvent('DOTAShowAbilityTooltip', card, spell.ability);
    });
    card.SetPanelEvent('onmouseout', () => {
      $.DispatchEvent('DOTAHideAbilityTooltip', card);
    });
  }

  private closeSell(): void {
    this.sellModal.AddClass('Hidden');
    this.sellToken = 0;
  }

  // --- Buy offer (gold) ------------------------------------------------

  private buyOffer(): void {
    Game.EmitSound('General.ButtonClick');
    GameEvents.SendCustomGameEventToServer('killcraft_buy_offer', {});
  }

  private createStealEnemy(
    enemy: NetworkedData<KillcraftStealEnemy>,
  ): void {
    const group = $.CreatePanel('Panel', this.stealList, '');
    group.AddClass('StealEnemy');

    const header = $.CreatePanel('Panel', group, '');
    header.AddClass('StealEnemyHeader');
    const portrait = $.CreatePanel('DOTAHeroImage', header, '') as HeroImage;
    portrait.AddClass('StealEnemyPortrait');
    portrait.heroname = enemy.heroName;
    const name = $.CreatePanel('Label', header, '');
    name.AddClass('StealEnemyName');
    name.text = enemy.playerName;

    const spellRow = $.CreatePanel('Panel', group, '');
    spellRow.AddClass('StealSpellRow');
    for (const spell of this.toArray(enemy.spells)) {
      this.createStealSpell(spellRow, enemy.playerId, spell);
    }
  }

  private createStealSpell(
    parent: Panel,
    targetPlayerId: number,
    spell: NetworkedData<KillcraftStealSpell>,
  ): void {
    const card = $.CreatePanel('Panel', parent, '');
    card.AddClass('StealSpell');
    card.SetHasClass('Ultimate', spell.ultimate === 1);
    card.hittest = true;

    const image = $.CreatePanel('DOTAAbilityImage', card, '') as AbilityImage;
    image.AddClass('StealSpellImage');
    image.abilityname = spell.ability;

    const label = $.CreatePanel('Label', card, '');
    label.AddClass('StealSpellName');
    label.text = this.abilityName(spell.ability);

    card.SetPanelEvent('onactivate', () => {
      if (this.stealToken === 0) return;
      Game.EmitSound('General.ButtonClick');
      GameEvents.SendCustomGameEventToServer('killcraft_steal_choose', {
        token: this.stealToken,
        action: this.stealAction,
        targetPlayerId,
        ownedId: spell.ownedId,
      });
      this.stealToken = 0;
      this.stealModal.AddClass('Hidden');
    });
    card.SetPanelEvent('onmouseover', () => {
      $.DispatchEvent('DOTAShowAbilityTooltip', card, spell.ability);
    });
    card.SetPanelEvent('onmouseout', () => {
      $.DispatchEvent('DOTAHideAbilityTooltip', card);
    });
  }

  // --- Reorder (drag & drop) -------------------------------------------

  private openHelp(): void {
    this.showHelpTab('Basics');
    this.helpModal.RemoveClass('Hidden');
    Game.EmitSound('Killcraft.WindowOpen');
  }

  private closeHelp(): void {
    this.helpModal.AddClass('Hidden');
  }

  private showHelpTab(tab: 'Basics' | 'Shop' | 'Combat'): void {
    for (const name of ['Basics', 'Shop', 'Combat']) {
      $(`#HelpTab${name}`).SetHasClass('Active', name === tab);
      $(`#HelpPage${name}`).SetHasClass('Hidden', name !== tab);
    }
  }

  private requestReorder(): void {
    GameEvents.SendCustomGameEventToServer('killcraft_reorder_request', {});
  }

  private onReorderOpen(
    event: NetworkedData<KillcraftReorderOpenEvent>,
  ): void {
    this.reorderItems = this.toArray(event.spells).map((entry) => ({
      ownedId: entry.ownedId,
      ability: entry.ability,
      ultimate: entry.ultimate === 1,
      native: entry.native === 1,
    }));
    this.renderReorder();
    this.reorderModal.RemoveClass('Hidden');
    Game.EmitSound('Killcraft.WindowOpen');
  }

  private renderReorder(): void {
    this.reorderList.RemoveAndDeleteChildren();
    this.reorderItems.forEach((item, index) =>
      this.createReorderRow(item, index),
    );
  }

  private createReorderRow(item: ReorderItem, index: number): void {
    const row = $.CreatePanel('Panel', this.reorderList, '');
    row.AddClass('ReorderRow');
    row.SetHasClass('Ultimate', item.ultimate);

    const slot = $.CreatePanel('Label', row, '');
    slot.AddClass('ReorderSlot');
    slot.text = `${index + 1}`;

    const image = $.CreatePanel('DOTAAbilityImage', row, '') as AbilityImage;
    image.AddClass('ReorderImage');
    image.abilityname = item.ability;

    const name = $.CreatePanel('Label', row, '');
    name.AddClass('ReorderName');
    name.text = this.abilityName(item.ability);

    if (item.ultimate) {
      const tag = $.CreatePanel('Label', row, '');
      tag.AddClass('ReorderTag');
      tag.text = 'ULT';
    }

    const up = $.CreatePanel('Panel', row, '');
    up.AddClass('ReorderArrow');
    up.SetHasClass('Disabled', index === 0);
    up.hittest = index > 0;
    const upLabel = $.CreatePanel('Label', up, '');
    upLabel.text = '▲';
    if (index > 0) up.SetPanelEvent('onactivate', () => this.move(index, -1));

    const down = $.CreatePanel('Panel', row, '');
    down.AddClass('ReorderArrow');
    const last = index === this.reorderItems.length - 1;
    down.SetHasClass('Disabled', last);
    down.hittest = !last;
    const downLabel = $.CreatePanel('Label', down, '');
    downLabel.text = '▼';
    if (!last) down.SetPanelEvent('onactivate', () => this.move(index, 1));
  }

  /** Swap a spell with its neighbour and apply that single swap on the server. */
  private move(index: number, direction: -1 | 1): void {
    const target = index + direction;
    if (target < 0 || target >= this.reorderItems.length) return;
    const a = this.reorderItems[index];
    const b = this.reorderItems[target];
    this.reorderItems[index] = b;
    this.reorderItems[target] = a;
    GameEvents.SendCustomGameEventToServer('killcraft_reorder_swap', {
      ownedA: a.ownedId,
      ownedB: b.ownedId,
    });
    Game.EmitSound('General.ButtonClick');
    this.renderReorder();
  }

  private closeReorder(): void {
    this.reorderModal.AddClass('Hidden');
  }

  // --- Helpers ----------------------------------------------------------

  private deny(): void {
    Game.EmitSound('General.CastFail_InvalidTarget');
  }

  private showToast(message: string, ability?: string): void {
    this.toast.text =
      ability && ability.length > 0
        ? `${message}: ${this.abilityName(ability)}`
        : message;
    this.toast.RemoveClass('Hidden');
    const generation = ++this.toastGeneration;
    $.Schedule(TOAST_SECONDS, () => {
      if (generation === this.toastGeneration) this.toast.AddClass('Hidden');
    });
  }

  private onMostWanted(
    event: NetworkedData<KillcraftMostWantedEvent>,
  ): void {
    const targets = this.toArray(event.targets);
    this.mostWantedList.RemoveAndDeleteChildren();
    if (targets.length === 0) {
      this.mostWantedBar.AddClass('Hidden');
      return;
    }
    for (const target of targets) this.createMostWantedEntry(target);
    this.mostWantedBar.RemoveClass('Hidden');
  }

  private createMostWantedEntry(
    target: NetworkedData<KillcraftMostWantedTarget>,
  ): void {
    const entry = $.CreatePanel('Panel', this.mostWantedList, '');
    entry.AddClass('MwEntry');

    const portrait = $.CreatePanel('DOTAHeroImage', entry, '') as HeroImage;
    portrait.AddClass('MwPortrait');
    portrait.heroname = target.heroName;

    const info = $.CreatePanel('Panel', entry, '');
    info.AddClass('MwInfo');

    const name = $.CreatePanel('Label', info, '');
    name.AddClass('MwName');
    name.text =
      target.playerName && target.playerName.length > 0
        ? target.playerName
        : this.heroName(target.heroName);

    const bounty = $.CreatePanel('Panel', info, '');
    bounty.AddClass('MwBounty');

    const streak = $.CreatePanel('Label', bounty, '');
    streak.AddClass('MwStreak');
    streak.text = `${target.streak} STREAK`;

    const gold = $.CreatePanel('Label', bounty, '');
    gold.AddClass('MwGold');
    gold.text = `${target.gold}`;

    const gem = $.CreatePanel('Label', bounty, '');
    gem.AddClass('MwGem');
    gem.text = `◆${target.gems}`;
  }

  private heroName(unitName: string): string {
    const localized = $.Localize(`#${unitName}`);
    if (
      localized.length > 0 &&
      localized.indexOf('npc_dota_hero') === -1 &&
      localized.indexOf('#') === -1
    )
      return localized;
    const words = unitName.replace('npc_dota_hero_', '').split('_');
    let result = '';
    for (const word of words) {
      if (word.length === 0) continue;
      const pretty = word.charAt(0).toUpperCase() + word.slice(1);
      result = result.length === 0 ? pretty : `${result} ${pretty}`;
    }
    return result;
  }

  private abilityName(ability: string): string {
    const localized = $.Localize(`#DOTA_Tooltip_ability_${ability}`);
    return localized.indexOf('DOTA_Tooltip_ability_') === -1
      ? localized
      : ability;
  }

  private toArray<T>(object: Record<number, T>): T[] {
    const result: T[] = [];
    let index = 1;
    while (object[index]) result.push(object[index++]);
    return result;
  }
}

new KillcraftGemShop();
$.Msg('[Killcraft] Gem shop UI loaded');
