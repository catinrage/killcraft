export type UpgradeRequirement = 'none' | 'scepter' | 'shard' | 'hidden';

export interface SpellMember {
  name: string;
  requirement: UpgradeRequirement;
}

export interface SpellPackage {
  id: string;
  displayAbility: string;
  members: SpellMember[];
  ultimate: boolean;
  sourceHero: string;
}

export interface OwnedSpellPackage {
  ownedId: string;
  definition: SpellPackage;
  native: boolean;
}

interface AbilityKeyValues {
  AbilityType?: string;
  AbilityBehavior?: string;
  AbilityDraftExtraAbilities?: Record<string, string>;
  AbilityDraftUltShardAbility?: string;
  Innate?: string | number;
  LinkedAbility?: string;
  MaxLevel?: string | number;
}

interface HeroKeyValues {
  Enabled?: string | number;
  AbilityDraftAbilities?: Record<string, string>;
}

const EXCLUDED_DRAFT_ABILITIES = new Set([
  'rubick_spell_steal',
  'morphling_replicate',
  'morphling_morph_replicate',
  'invoker_invoke',
  'arc_warden_tempest_double',
  'meepo_divided_we_stand',
]);

/** Native systems which are only valid when their components remain together. */
const SPECIAL_NATIVE_GROUPS: Record<string, string[]> = {
  npc_dota_hero_invoker: [
    'invoker_quas',
    'invoker_wex',
    'invoker_exort',
    'invoker_empty1',
    'invoker_empty2',
    'invoker_invoke',
    'invoker_cold_snap',
    'invoker_ghost_walk',
    'invoker_tornado',
    'invoker_emp',
    'invoker_alacrity',
    'invoker_chaos_meteor',
    'invoker_sun_strike',
    'invoker_forge_spirit',
    'invoker_ice_wall',
    'invoker_deafening_blast',
  ],
  npc_dota_hero_rubick: [
    'rubick_spell_steal',
    'rubick_empty1',
    'rubick_empty2',
    'rubick_hidden1',
    'rubick_hidden2',
  ],
  npc_dota_hero_morphling: ['morphling_replicate', 'morphling_morph_replicate'],
};

/**
 * Builds Killcraft's pool from Valve's live Ability Draft metadata.
 *
 * AbilityDraftAbilities is the broad, independently usable pool. Valve's
 * AbilityDraftExtraAbilities then supplies linked controls and upgrade-granted
 * companions, which Killcraft treats as one atomic logical spell.
 */
export class AbilityRegistry {
  private readonly packages: SpellPackage[] = [];
  private readonly packagesById = new Map<string, SpellPackage>();
  private readonly debugAssociationSignatures = new Set<string>();
  private readonly heroData: Record<string, HeroKeyValues>;

  public constructor() {
    const loaded = LoadKeyValues(
      'scripts/npc/npc_heroes.txt',
    ) as unknown as Record<
      string,
      HeroKeyValues | Record<string, HeroKeyValues>
    >;
    this.heroData = (loaded.DOTAHeroes ?? loaded) as Record<
      string,
      HeroKeyValues
    >;
    this.buildDraftPool();
    print(`[Killcraft] Loaded ${this.packages.length} logical spell packages.`);
  }

  public getAllSourceHeroes(): string[] {
    const heroes: string[] = [];
    for (const heroName in this.heroData) {
      const data = this.heroData[heroName];
      if (
        heroName.indexOf('npc_dota_hero_') === 0 &&
        heroName !== 'npc_dota_hero_base' &&
        `${data.Enabled ?? 0}` === '1'
      ) {
        heroes.push(heroName);
      }
    }
    return heroes;
  }

  public getById(id: string): SpellPackage | undefined {
    return this.packagesById.get(id);
  }

  public rollOffer(
    hero: CDOTA_BaseNPC_Hero,
    owned: OwnedSpellPackage[],
    count: number,
    ultimatesOnly = false,
  ): SpellPackage[] {
    // The ultimates-only path is the paid shop offer: it fills every card with
    // an ultimate AND waives the level-6 gate (you bought it). Ordinary mixed
    // offers keep the gate and the one-ultimate cap.
    const candidates = this.buildCandidates(
      hero,
      owned,
      ultimatesOnly,
      ultimatesOnly,
    );
    return this.pickSpells(candidates, count, !ultimatesOnly);
  }

  /**
   * Pity offer: guarantees exactly one ultimate alongside ordinary picks. The
   * level gate is waived so a struggling, under-levelled player still gets one.
   */
  public rollPityOffer(
    hero: CDOTA_BaseNPC_Hero,
    owned: OwnedSpellPackage[],
    count: number,
  ): SpellPackage[] {
    const ultimates = this.buildCandidates(hero, owned, true, true);
    if (ultimates.length === 0)
      return this.rollOffer(hero, owned, count, false);

    const ultimate = ultimates[RandomInt(0, ultimates.length - 1)];
    const normals = this.buildCandidates(hero, owned, false, false).filter(
      (definition) => !definition.ultimate && definition.id !== ultimate.id,
    );

    const result: SpellPackage[] = [ultimate];
    const take = math.min(count - 1, normals.length);
    for (let index = 0; index < take; index++) {
      const selected = RandomInt(index, normals.length - 1);
      const picked = normals[selected];
      normals[selected] = normals[index];
      normals[index] = picked;
      result.push(picked);
    }
    // Shuffle so the guaranteed ultimate isn't always the first card.
    for (let index = result.length - 1; index > 0; index--) {
      const swap = RandomInt(0, index);
      const temp = result[index];
      result[index] = result[swap];
      result[swap] = temp;
    }
    return result;
  }

  private buildCandidates(
    hero: CDOTA_BaseNPC_Hero,
    owned: OwnedSpellPackage[],
    ultimatesOnly: boolean,
    allowLockedUltimates: boolean,
  ): SpellPackage[] {
    const ownedMembers = new Set<string>();
    for (const entry of owned) {
      for (const member of entry.definition.members)
        ownedMembers.add(member.name);
    }

    const candidates: SpellPackage[] = [];
    for (const definition of this.packages) {
      if (ultimatesOnly && !definition.ultimate) continue;
      if (definition.ultimate && !allowLockedUltimates && hero.GetLevel() < 6)
        continue;
      let collision = false;
      for (const member of definition.members) {
        if (ownedMembers.has(member.name)) {
          collision = true;
          break;
        }
      }
      if (!collision) candidates.push(definition);
    }
    return candidates;
  }

  /** Partial shuffle that accepts up to `count` picks. When `capUltimate` is set
   *  it allows at most one ultimate in the result. */
  private pickSpells(
    candidates: SpellPackage[],
    count: number,
    capUltimate: boolean,
  ): SpellPackage[] {
    const result: SpellPackage[] = [];
    let ultimateChosen = false;
    for (
      let index = 0;
      index < candidates.length && result.length < count;
      index++
    ) {
      const selected = RandomInt(index, candidates.length - 1);
      const candidate = candidates[selected];
      candidates[selected] = candidates[index];
      candidates[index] = candidate;
      if (capUltimate && candidate.ultimate) {
        if (ultimateChosen) continue;
        ultimateChosen = true;
      }
      result.push(candidate);
    }
    return result;
  }

  public discoverNativePackages(
    playerId: PlayerID,
    hero: CDOTA_BaseNPC_Hero,
  ): OwnedSpellPackage[] {
    const heroName = hero.GetUnitName();
    const currentNames: string[] = [];
    const currentSet = new Set<string>();

    for (let index = 0; index < hero.GetAbilityCount(); index++) {
      const ability = hero.GetAbilityByIndex(index);
      if (!ability) continue;
      const name = ability.GetAbilityName();
      if (this.shouldIgnoreNative(name) || this.isInnate(name)) continue;
      currentNames.push(name);
      currentSet.add(name);
    }

    const parent: Record<string, string> = {};
    const requirements = new Map<string, UpgradeRequirement>();
    const addNode = (name: string) => {
      if (
        name.length > 0 &&
        parent[name] === undefined &&
        !this.isInnate(name)
      ) {
        parent[name] = name;
      }
    };
    const find = (name: string): string => {
      let root = name;
      while (parent[root] !== root) root = parent[root];
      let cursor = name;
      while (parent[cursor] !== cursor) {
        const next = parent[cursor];
        parent[cursor] = root;
        cursor = next;
      }
      return root;
    };
    const union = (left: string, right: string) => {
      addNode(left);
      addNode(right);
      if (parent[left] === undefined || parent[right] === undefined) return;
      const leftRoot = find(left);
      const rightRoot = find(right);
      if (leftRoot !== rightRoot) parent[rightRoot] = leftRoot;
    };

    for (const name of currentNames) addNode(name);

    // Every ability the hero can draft as a standalone pick. Such an ability is
    // its own spell and must never be absorbed as a mere member of another
    // package (that is what hid Scream of Pain inside Shadow Strike and let the
    // arsenal exceed its cap).
    const primaryDraftSet = new Set<string>();
    const draftAbilities = this.heroData[heroName]?.AbilityDraftAbilities;
    if (draftAbilities) {
      for (const key in draftAbilities) {
        for (const rawName of this.splitCommaList(draftAbilities[key]))
          primaryDraftSet.add(
            this.normalizeNativeDraftName(rawName, currentSet),
          );
      }
    }

    // Linking helper for extras/associated abilities: refuses to merge a second
    // independent draftable ability into this package.
    const unionExtra = (primary: string, extra: string): boolean => {
      if (extra !== primary && primaryDraftSet.has(extra)) return false;
      union(primary, extra);
      return true;
    };

    const connectExtras = (primary: string) => {
      const kv = this.getAbilityKv(primary);
      if (kv.AbilityDraftExtraAbilities) {
        for (const extra in kv.AbilityDraftExtraAbilities) {
          if (this.isInnate(extra)) continue;
          if (!unionExtra(primary, extra)) continue;
          requirements.set(
            extra,
            this.parseRequirement(kv.AbilityDraftExtraAbilities[extra]),
          );
        }
      }
      if (kv.AbilityDraftUltShardAbility) {
        if (unionExtra(primary, kv.AbilityDraftUltShardAbility))
          requirements.set(kv.AbilityDraftUltShardAbility, 'shard');
      }
      if (kv.LinkedAbility) unionExtra(primary, kv.LinkedAbility);
    };

    for (const name of currentNames) {
      connectExtras(name);
      const ability = hero.FindAbilityByName(name);
      if (!ability) continue;
      for (const related of this.splitNames(
        ability.GetAssociatedPrimaryAbilities(),
      )) {
        if (currentSet.has(related)) unionExtra(name, related);
      }
      for (const related of this.splitNames(
        ability.GetAssociatedSecondaryAbilities(),
      )) {
        if (currentSet.has(related)) unionExtra(name, related);
      }
    }

    const draft = this.heroData[heroName]?.AbilityDraftAbilities;
    if (draft) {
      for (const key in draft) {
        const group: string[] = [];
        for (const rawName of this.splitCommaList(draft[key])) {
          const normalized = this.normalizeNativeDraftName(rawName, currentSet);
          if (currentSet.has(normalized)) group.push(normalized);
        }
        for (let index = 1; index < group.length; index++)
          union(group[0], group[index]);
      }
    }

    const special = SPECIAL_NATIVE_GROUPS[heroName] ?? [];
    const presentSpecial = special.filter((name) => currentSet.has(name));
    for (let index = 1; index < presentSpecial.length; index++) {
      union(presentSpecial[0], presentSpecial[index]);
    }

    const components = new Map<string, string[]>();
    for (const name in parent) {
      const root = find(name);
      const component = components.get(root) ?? [];
      component.push(name);
      components.set(root, component);
    }

    const owned: OwnedSpellPackage[] = [];
    let serial = 0;
    for (const members of components.values()) {
      const display = this.chooseNativeDisplay(
        members,
        currentNames,
        hero,
        requirements,
      );
      if (!display) continue;
      const definition: SpellPackage = {
        id: `native:${heroName}:${display}`,
        displayAbility: display,
        members: members.map((name) => ({
          name,
          requirement:
            requirements.get(name) ?? this.inferHiddenRequirement(name),
        })),
        ultimate: this.isUltimate(display),
        sourceHero: heroName,
      };
      owned.push({
        ownedId: `native:${playerId}:${serial}:${display}`,
        definition,
        native: true,
      });
      serial++;
    }
    return owned;
  }

  public getScaledLevel(definition: SpellPackage, heroLevel: number): number {
    const maxLevel = this.getMaxLevel(
      definition.displayAbility,
      definition.ultimate,
    );
    const available = definition.ultimate
      ? math.floor(heroLevel / 6)
      : 1 + math.floor((heroLevel - 1) / 2);
    return math.max(0, math.min(maxLevel, available));
  }

  public getMemberLevel(
    member: SpellMember,
    definition: SpellPackage,
    heroLevel: number,
  ): number {
    const packageLevel = this.getScaledLevel(definition, heroLevel);
    const memberMax = this.getMaxLevel(member.name, definition.ultimate);
    return math.min(memberMax, math.max(1, packageLevel));
  }

  /**
   * Expands a package using the live ability's association contract. Valve
   * uses these links for secondary controls that must be stolen together with
   * their primary spell (return, jump, cancel, and teleport buttons).
   *
   * Definitions are shared, so a relationship discovered for the first owner
   * is retained for every later offer of the same spell.
   */
  public discoverAssociatedMembers(
    definition: SpellPackage,
    ability: CDOTABaseAbility,
  ): void {
    const known = new Set(definition.members.map((member) => member.name));
    const add = (name: string, requirement: UpgradeRequirement) => {
      if (known.has(name)) {
        // Static LinkedAbility metadata does not always declare that the linked
        // control starts hidden. The live secondary association is definitive.
        if (requirement === 'hidden' && name !== definition.displayAbility) {
          const existing = definition.members.find(
            (member) => member.name === name,
          );
          if (existing?.requirement === 'none') existing.requirement = 'hidden';
        }
        return;
      }
      if (
        name.length === 0 ||
        this.isInnate(name) ||
        this.shouldIgnoreNative(name)
      )
        return;
      known.add(name);
      definition.members.push({ name, requirement });
      print(
        `[KCDBG][ability-link-add] package=${definition.displayAbility} from=${ability.GetAbilityName()} member=${name} requirement=${requirement}`,
      );
    };

    const abilityName = ability.GetAbilityName();
    const kv = this.getAbilityKv(abilityName);
    const primary = ability.GetAssociatedPrimaryAbilities() ?? '';
    const secondary = ability.GetAssociatedSecondaryAbilities() ?? '';
    const signature = `${abilityName}|${kv.LinkedAbility ?? ''}|${primary}|${secondary}`;
    if (!this.debugAssociationSignatures.has(signature)) {
      this.debugAssociationSignatures.add(signature);
      print(
        `[KCDBG][ability-links] ability=${abilityName} linked=${kv.LinkedAbility ?? '-'} primary=${primary || '-'} secondary=${secondary || '-'}`,
      );
    }
    if (kv.LinkedAbility)
      add(kv.LinkedAbility, this.inferHiddenRequirement(kv.LinkedAbility));

    for (const related of this.splitNames(primary))
      add(related, this.inferHiddenRequirement(related));
    for (const related of this.splitNames(secondary)) add(related, 'hidden');
  }

  private buildDraftPool(): void {
    for (const heroName in this.heroData) {
      // npc_heroes.txt has scalar top-level keys (e.g. "Version") alongside the
      // hero tables. Indexing those scalars throws in Lua, so skip anything that
      // is not an actual hero entry — same guard as getAllSourceHeroes.
      if (
        heroName.indexOf('npc_dota_hero_') !== 0 ||
        heroName === 'npc_dota_hero_base'
      )
        continue;
      const hero = this.heroData[heroName];
      if (`${hero.Enabled ?? 0}` !== '1' || !hero.AbilityDraftAbilities)
        continue;

      for (const slot in hero.AbilityDraftAbilities) {
        const names = this.splitCommaList(hero.AbilityDraftAbilities[slot]);
        if (names.length === 0) continue;
        const primary = names[0];
        if (EXCLUDED_DRAFT_ABILITIES.has(primary) || this.isInnate(primary))
          continue;

        const members = new Map<string, UpgradeRequirement>();
        for (const name of names) members.set(name, 'none');
        this.collectDraftExtras(names, members);

        const definition: SpellPackage = {
          id: primary,
          displayAbility: primary,
          members: Array.from(members.entries()).map(([name, requirement]) => ({
            name,
            requirement,
          })),
          ultimate: this.isUltimate(primary),
          sourceHero: heroName,
        };
        if (!this.packagesById.has(definition.id)) {
          this.packages.push(definition);
          this.packagesById.set(definition.id, definition);
        }
      }
    }
  }

  private collectDraftExtras(
    seeds: string[],
    members: Map<string, UpgradeRequirement>,
  ): void {
    const queue = [...seeds];
    let cursor = 0;
    while (cursor < queue.length) {
      const name = queue[cursor++];
      const kv = this.getAbilityKv(name);
      if (kv.AbilityDraftExtraAbilities) {
        for (const extra in kv.AbilityDraftExtraAbilities) {
          if (this.isInnate(extra) || members.has(extra)) continue;
          members.set(
            extra,
            this.parseRequirement(kv.AbilityDraftExtraAbilities[extra]),
          );
          queue.push(extra);
        }
      }
      if (
        kv.AbilityDraftUltShardAbility &&
        !members.has(kv.AbilityDraftUltShardAbility)
      ) {
        members.set(kv.AbilityDraftUltShardAbility, 'shard');
        queue.push(kv.AbilityDraftUltShardAbility);
      }
      if (kv.LinkedAbility && !members.has(kv.LinkedAbility)) {
        members.set(
          kv.LinkedAbility,
          this.inferHiddenRequirement(kv.LinkedAbility),
        );
        queue.push(kv.LinkedAbility);
      }
    }
  }

  private chooseNativeDisplay(
    members: string[],
    currentOrder: string[],
    hero: CDOTA_BaseNPC_Hero,
    requirements: Map<string, UpgradeRequirement>,
  ): string | undefined {
    const isDisplayable = (name: string): boolean => {
      const ability = hero.FindAbilityByName(name);
      const behavior = `${this.getAbilityKv(name).AbilityBehavior ?? ''}`;
      return (
        ability !== undefined &&
        !ability.IsAttributeBonus() &&
        behavior.indexOf('DOTA_ABILITY_BEHAVIOR_NOT_LEARNABLE') === -1 &&
        name.indexOf('empty') === -1
      );
    };

    // Prefer the base ability (e.g. an ultimate) over a scepter/shard-granted
    // upgrade like Magnus's Horn Toss, which must never be the package's face.
    for (const name of currentOrder) {
      if (members.indexOf(name) === -1) continue;
      const requirement =
        requirements.get(name) ?? this.inferHiddenRequirement(name);
      if (requirement === 'none' && isDisplayable(name)) return name;
    }
    for (const name of currentOrder) {
      if (members.indexOf(name) !== -1 && isDisplayable(name)) return name;
    }
    return undefined;
  }

  private normalizeNativeDraftName(name: string, current: Set<string>): string {
    if (current.has(name)) return name;
    if (name.length > 3 && name.slice(-3) === '_ad') {
      const base = name.slice(0, name.length - 3);
      if (current.has(base)) return base;
    }
    return name;
  }

  private shouldIgnoreNative(name: string): boolean {
    return (
      name.length === 0 ||
      name === 'generic_hidden' ||
      name.indexOf('special_bonus_') === 0 ||
      name === 'special_bonus_attributes'
    );
  }

  private inferHiddenRequirement(name: string): UpgradeRequirement {
    const behavior = `${this.getAbilityKv(name).AbilityBehavior ?? ''}`;
    return behavior.indexOf('DOTA_ABILITY_BEHAVIOR_HIDDEN') !== -1
      ? 'hidden'
      : 'none';
  }

  private parseRequirement(value: string | undefined): UpgradeRequirement {
    if (value === 'scepter' || value === 'shard' || value === 'hidden')
      return value;
    return 'none';
  }

  private isInnate(name: string): boolean {
    return `${this.getAbilityKv(name).Innate ?? 0}` === '1';
  }

  private isUltimate(name: string): boolean {
    return this.getAbilityKv(name).AbilityType === 'ABILITY_TYPE_ULTIMATE';
  }

  private getMaxLevel(name: string, ultimateFallback: boolean): number {
    const raw = this.getAbilityKv(name).MaxLevel;
    const parsed = raw === undefined ? undefined : tonumber(`${raw}`);
    if (parsed !== undefined && parsed > 0) return parsed;
    return ultimateFallback ? 3 : 4;
  }

  private getAbilityKv(name: string): AbilityKeyValues {
    return GetAbilityKeyValuesByName(name) as AbilityKeyValues;
  }

  private splitCommaList(value: string | undefined): string[] {
    if (!value || type(value) !== 'string') return [];
    return value
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name.length > 0);
  }

  private splitNames(value: string | undefined): string[] {
    if (!value) return [];
    const [withoutSemicolons] = string.gsub(value, ';', ',');
    const [normalized] = string.gsub(withoutSemicolons, ' ', ',');
    return normalized
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name.length > 0);
  }
}
