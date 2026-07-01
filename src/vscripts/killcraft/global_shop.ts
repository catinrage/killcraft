/**
 * Makes Secret Shop components purchasable from anywhere.
 *
 * Dota's "universal shop" option only exposes every item while a unit is
 * already in range of some shop. Normal Base Shop purchases already work from
 * anywhere and go to the stash, so only remote Secret Shop orders need custom
 * handling here.
 */
export class GlobalShop {
  private static readonly FIRST_STASH_SLOT = 9;
  private static readonly LAST_STASH_SLOT = 14;

  public start(): void {
    const mode = GameRules.GetGameModeEntity();

    // Keep normal remote purchases enabled; Dota places them in the stash.
    mode.SetStashPurchasingDisabled(false);
    mode.SetExecuteOrderFilter((event) => this.filterOrder(event), this);
  }

  private filterOrder(event: ExecuteOrderFilterEvent): boolean {
    if (event.order_type !== UnitOrder.PURCHASE_ITEM) return true;

    const playerId = event.issuer_player_id_const;
    const itemName = event.shop_item_name;
    if (
      !PlayerResource.IsValidPlayerID(playerId) ||
      itemName.length === 0 ||
      itemName.indexOf('item_') !== 0
    )
      return true;

    const itemValues = GetAbilityKeyValuesByName(itemName) as ItemKeyValues;
    if (!this.isEnabled(itemValues.SecretShop)) return true;

    // Let Dota process the order whenever the ordering unit is already at a
    // shop. Universal shop mode correctly handles that case and preserves all
    // native purchasing behavior.
    if (this.isAnyOrderingUnitAtShop(event.units)) return true;

    return this.purchaseSecretItem(playerId, itemName, itemValues);
  }

  private purchaseSecretItem(
    playerId: PlayerID,
    itemName: string,
    itemValues: ItemKeyValues,
  ): boolean {
    const hero = PlayerResource.GetSelectedHeroEntity(playerId);
    const player = PlayerResource.GetPlayer(playerId);
    if (!hero || !player) return true;

    const cost = GetItemCost(itemName);
    if (cost < 0 || PlayerResource.GetGold(playerId) < cost) return true;

    const hasStockLimit = this.hasPositiveValue(itemValues.ItemStockMax);
    const stockPlayer = this.isEnabled(itemValues.PlayerSpecificCooldown)
      ? playerId
      : (-1 as PlayerID);
    const stock = hasStockLimit
      ? GameRules.GetItemStockCount(
          hero.GetTeamNumber(),
          itemName,
          stockPlayer,
        )
      : -1;
    if (hasStockLimit && stock <= 0) return true;

    // Native remote purchases require stash space. Checking first also avoids
    // AddItem dropping a paid component at the hero's feet on a full inventory.
    const stashSlot = this.findEmptyStashSlot(hero);
    if (stashSlot === undefined) return true;

    const item = CreateItem(itemName, player, hero);
    if (!item) return true;

    item.SetPurchaser(hero);
    item.SetPurchaseTime(GameRules.GetGameTime());
    hero.AddItem(item);

    // Adding a component may immediately consume it in a recipe. Otherwise,
    // move it into the same stash destination used by native remote purchases.
    if (!item.IsNull()) {
      const currentSlot = item.GetItemSlot();
      if (currentSlot < 0) {
        UTIL_Remove(item);
        return true;
      }
      if (currentSlot !== stashSlot) hero.SwapItems(currentSlot, stashSlot);
    }

    PlayerResource.SpendGold(playerId, cost, ModifyGoldReason.PURCHASE_ITEM);
    if (stock > 0)
      GameRules.IncreaseItemStock(
        hero.GetTeamNumber(),
        itemName,
        -1,
        stockPlayer,
      );

    return false;
  }

  private isAnyOrderingUnitAtShop(
    orderedUnits: Record<string, EntityIndex>,
  ): boolean {
    for (const entityIndex of Object.values(orderedUnits)) {
      const entity = EntIndexToHScript(entityIndex);
      if (!entity || !entity.IsBaseNPC()) continue;
      const unit = entity as CDOTA_BaseNPC;
      if (
        unit.IsInRangeOfShop(ShopType.HOME, true) ||
        unit.IsInRangeOfShop(ShopType.SIDE, true) ||
        unit.IsInRangeOfShop(ShopType.SECRET, true) ||
        unit.IsInRangeOfShop(ShopType.SIDE_2, true) ||
        unit.IsInRangeOfShop(ShopType.SECRET_2, true)
      )
        return true;
    }
    return false;
  }

  private findEmptyStashSlot(hero: CDOTA_BaseNPC_Hero): number | undefined {
    for (
      let slot = GlobalShop.FIRST_STASH_SLOT;
      slot <= GlobalShop.LAST_STASH_SLOT;
      slot++
    ) {
      if (!hero.GetItemInSlot(slot)) return slot;
    }
    return undefined;
  }

  private isEnabled(value: string | number | undefined): boolean {
    return value === 1 || value === '1';
  }

  private hasPositiveValue(value: string | number | undefined): boolean {
    return value !== undefined && value !== 0 && value !== '0';
  }
}

interface ItemKeyValues {
  SecretShop?: string | number;
  ItemStockMax?: string | number;
  PlayerSpecificCooldown?: string | number;
}
