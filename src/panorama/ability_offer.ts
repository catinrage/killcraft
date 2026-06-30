const TIMER_TICK = 0.05;

class KillcraftAbilityOffer {
  private readonly screen = $.GetContextPanel();
  private readonly title = $('#ModalTitle') as LabelPanel;
  private readonly subtitle = $('#ModalSubtitle') as LabelPanel;
  private readonly grid = $('#SpellGrid');
  private readonly selectedStrip = $('#SelectedStrip');
  private readonly selectedImage = $('#SelectedImage') as AbilityImage;
  private readonly selectedName = $('#SelectedName') as LabelPanel;
  private readonly timerFill = $('#TimerFill');
  private readonly timerText = $('#TimerText') as LabelPanel;
  private readonly queueBadge = $('#QueueBadge');
  private readonly queueCount = $('#QueueCount') as LabelPanel;
  private readonly discardReward = $('#DiscardReward');

  private token = 0;
  private deadline = 0;
  private timerGeneration = 0;
  private locked = false;

  public constructor() {
    GameEvents.Subscribe('killcraft_offer_open', (event) =>
      this.openOffer(event),
    );
    GameEvents.Subscribe('killcraft_replacement_open', (event) =>
      this.openReplacement(event),
    );
    GameEvents.Subscribe('killcraft_offer_closed', (event) =>
      this.close(event.token),
    );
    $('#DiscardButton').SetPanelEvent('onactivate', () => this.discard());
    GameEvents.SendCustomGameEventToServer('killcraft_offer_request_state', {});
  }

  private openOffer(event: NetworkedData<KillcraftOfferOpenEvent>): void {
    this.prepare(event.token, event.deadline, event.queued);
    if (event.source === 'ultimate') {
      this.title.text = 'ULTIMATE SELECTION';
      this.subtitle.text =
        'Your gems bought a choice of ultimates. Choose one, or discard for a gem.';
    } else if (event.source === 'pity') {
      this.title.text = 'PITY OFFERING';
      this.subtitle.text =
        'Three deaths without a kill. Fate offers a hand — an ultimate is guaranteed.';
    } else if (event.source === 'purchase') {
      this.title.text = 'PURCHASED OFFERING';
      this.subtitle.text =
        'Your gold bought four choices. Choose one, or discard for a gem.';
    } else {
      this.title.text = 'CLAIM AN ABILITY';
      this.subtitle.text =
        'Your kill earned four choices. Choose one, or let the opportunity pass.';
    }
    this.selectedStrip.AddClass('Hidden');
    // Declining a fresh offer pays a gem, so advertise it on the button.
    this.discardReward.RemoveClass('Hidden');

    for (const spell of this.toArray(event.spells)) {
      this.createCard(spell, () => this.chooseSpell(spell.id));
    }
    this.show();
  }

  private openReplacement(
    event: NetworkedData<KillcraftReplacementOpenEvent>,
  ): void {
    this.prepare(event.token, event.deadline, event.queued);
    this.title.text = 'ARSENAL FULL';
    this.subtitle.text =
      'Your arsenal holds six spells. Replace one, or discard the new ability.';
    this.selectedImage.abilityname = event.selected.ability;
    this.selectedName.text = this.abilityName(event.selected.ability);
    this.selectedStrip.RemoveClass('Hidden');
    // Discarding a normal offer's replacement still pays a gem; a steal does not.
    this.discardReward.SetHasClass('Hidden', event.source === 'steal');

    for (const spell of this.toArray(event.current)) {
      this.createCard(
        spell,
        () => this.chooseReplacement(spell.ownedId),
        spell.native === 1,
      );
    }
    this.show();
  }

  private prepare(token: number, deadline: number, queued: number): void {
    this.token = token;
    this.deadline = deadline;
    this.locked = false;
    this.grid.RemoveAndDeleteChildren();
    this.queueBadge.SetHasClass('Hidden', queued <= 0);
    this.queueCount.text = `+${queued}`;
  }

  private createCard(
    spell: NetworkedData<KillcraftSpellChoice>,
    activate: () => void,
    native = false,
  ): void {
    const card = $.CreatePanel('Panel', this.grid, '');
    card.AddClass('SpellCard');
    card.SetHasClass('Ultimate', spell.ultimate === 1);
    card.hittest = true;

    const portrait = $.CreatePanel('Panel', card, '');
    portrait.AddClass('SpellPortraitFrame');
    const image = $.CreatePanel(
      'DOTAAbilityImage',
      portrait,
      '',
    ) as AbilityImage;
    image.AddClass('SpellImage');
    image.abilityname = spell.ability;

    const body = $.CreatePanel('Panel', card, '');
    body.AddClass('CardBody');
    const name = $.CreatePanel('Label', body, '');
    name.AddClass('SpellName');
    name.text = this.abilityName(spell.ability);

    if (spell.hero && spell.hero.length > 0) {
      const heroLabel = $.CreatePanel('Label', body, '');
      heroLabel.AddClass('SpellHero');
      heroLabel.text = this.heroName(spell.hero);
    }

    const meta = $.CreatePanel('Panel', body, '');
    meta.AddClass('SpellMetaRow');
    this.createBadge(meta, `LEVEL ${spell.level}`);
    if (spell.ultimate === 1)
      this.createBadge(meta, 'ULTIMATE', 'UltimateBadge');
    if (native) this.createBadge(meta, 'NATIVE', 'NativeBadge');

    card.SetPanelEvent('onactivate', () => {
      if (this.locked) return;
      this.locked = true;
      card.AddClass('Selected');
      for (const sibling of this.grid.Children()) {
        if (sibling !== card) sibling.AddClass('Dimmed');
      }
      Game.EmitSound('General.ButtonClick');
      activate();
    });
    card.SetPanelEvent('onmouseover', () => {
      $.DispatchEvent('DOTAShowAbilityTooltip', card, spell.ability);
    });
    card.SetPanelEvent('onmouseout', () => {
      $.DispatchEvent('DOTAHideAbilityTooltip', card);
    });
  }

  private createBadge(parent: Panel, text: string, extraClass?: string): void {
    const badge = $.CreatePanel('Label', parent, '');
    badge.AddClass('MetaBadge');
    if (extraClass) badge.AddClass(extraClass);
    badge.text = text;
  }

  private chooseSpell(spellId: string): void {
    GameEvents.SendCustomGameEventToServer('killcraft_offer_choose', {
      token: this.token,
      spellId,
    });
  }

  private chooseReplacement(ownedId: string): void {
    GameEvents.SendCustomGameEventToServer('killcraft_replacement_choose', {
      token: this.token,
      ownedId,
    });
  }

  private discard(): void {
    if (this.screen.BHasClass('Hidden') || this.locked) return;
    this.locked = true;
    Game.EmitSound('Killcraft.DiscardOffer');
    GameEvents.SendCustomGameEventToServer('killcraft_offer_discard', {
      token: this.token,
    });
    this.screen.AddClass('Hidden');
  }

  private show(): void {
    this.screen.RemoveClass('Hidden');
    Game.EmitSound('Killcraft.OfferingWindowOpen');
    this.startTimer();
  }

  private close(token: number): void {
    if (token !== this.token) return;
    this.screen.AddClass('Hidden');
    this.timerGeneration++;
  }

  private startTimer(): void {
    const generation = ++this.timerGeneration;
    const duration = Math.max(0.1, this.deadline - Game.GetGameTime());
    const update = () => {
      if (
        generation !== this.timerGeneration ||
        this.screen.BHasClass('Hidden')
      )
        return;
      const remaining = Math.max(0, this.deadline - Game.GetGameTime());
      this.timerFill.style.width = `${((remaining / duration) * 100).toFixed(1)}%`;
      this.timerText.text = remaining.toFixed(1);
      if (remaining <= 0) {
        this.screen.AddClass('Hidden');
        return;
      }
      $.Schedule(TIMER_TICK, update);
    };
    update();
  }

  private abilityName(ability: string): string {
    const localized = $.Localize(`#DOTA_Tooltip_ability_${ability}`);
    return localized.indexOf('DOTA_Tooltip_ability_') === -1
      ? localized
      : ability;
  }

  private heroName(unitName: string): string {
    const localized = $.Localize(`#${unitName}`);
    if (
      localized.length > 0 &&
      localized.indexOf('npc_dota_hero') === -1 &&
      localized.indexOf('#') === -1
    )
      return localized;
    // Fallback: prettify the unit name (npc_dota_hero_phantom_assassin).
    const words = unitName.replace('npc_dota_hero_', '').split('_');
    let result = '';
    for (const word of words) {
      if (word.length === 0) continue;
      const pretty = word.charAt(0).toUpperCase() + word.slice(1);
      result = result.length === 0 ? pretty : `${result} ${pretty}`;
    }
    return result;
  }

  private toArray<T>(object: Record<number, T>): T[] {
    const result: T[] = [];
    let index = 1;
    while (object[index]) result.push(object[index++]);
    return result;
  }
}

new KillcraftAbilityOffer();
$.Msg('[Killcraft] Ability offer UI loaded');
