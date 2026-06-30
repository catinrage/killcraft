export interface BaseAbility extends CDOTA_Ability_Lua {}
// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: standard Dota Lua class adapter pattern
export class BaseAbility {}

export interface BaseItem extends CDOTA_Item_Lua {}
// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: standard Dota Lua class adapter pattern
export class BaseItem {}

export interface BaseModifier extends CDOTA_Modifier_Lua {}
// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: standard Dota Lua class adapter pattern
export class BaseModifier {}

setmetatable(BaseAbility.prototype, {
  __index: CDOTA_Ability_Lua ?? C_DOTA_Ability_Lua,
});
setmetatable(BaseItem.prototype, {
  __index: CDOTA_Item_Lua ?? C_DOTA_Item_Lua,
});
setmetatable(BaseModifier.prototype, {
  __index: CDOTA_Modifier_Lua,
});

export const registerModifier =
  (name?: string) =>
  (
    modifier: new () => CDOTA_Modifier_Lua,
    context: ClassDecoratorContext,
  ) => {
    if (name !== undefined) {
      // @ts-ignore Dota class registration requires assigning the Lua class name.
      modifier.name = name;
    } else if (context.name) {
      name = context.name;
    } else {
      throw 'Unable to determine the modifier class name.';
    }
    const [env] = getFileScope();
    env[name] = {};
    toDotaClassInstance(env[name], modifier);
  };

export const registerAbility =
  (name?: string) =>
  (
    ability: new () => CDOTA_Ability_Lua | CDOTA_Item_Lua,
    context: ClassDecoratorContext,
  ) => {
    if (name !== undefined) {
      // @ts-ignore Dota class registration requires assigning the Lua class name.
      ability.name = name;
    } else if (context.name) {
      name = context.name;
    } else {
      throw 'Unable to determine the ability class name.';
    }

    const [env] = getFileScope();
    env[name] = {};
    toDotaClassInstance(env[name], ability);

    const originalSpawn = (env[name] as CDOTA_Ability_Lua).Spawn;
    env[name].Spawn = function () {
      this.____constructor();
      if (originalSpawn) originalSpawn.call(this);
    };
  };

// biome-ignore lint/suspicious/noExplicitAny: Lua file environments have no useful structural type
function getFileScope(): [any, string] {
  let level = 1;
  while (true) {
    const info = debug.getinfo(level, 'S');
    if (info && info.what === 'main') return [getfenv(level), info.source ?? ''];
    level++;
  }
}

function toDotaClassInstance(
  // biome-ignore lint/suspicious/noExplicitAny: this is a dynamically-created Lua class table
  instance: any,
  // biome-ignore lint/suspicious/noExplicitAny: all registered Dota classes are accepted here
  table: new () => any,
): void {
  let { prototype } = table;
  while (prototype) {
    for (const key in prototype) {
      // biome-ignore lint/suspicious/noPrototypeBuiltins: Lua tables do not expose Object.hasOwn
      if (!instance.hasOwnProperty(key)) instance[key] = prototype[key];
    }
    prototype = getmetatable(prototype);
  }
}
