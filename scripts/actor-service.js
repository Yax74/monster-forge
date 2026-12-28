import { nativeAcUpdate, averageHpFormula } from "./foundation.js";
import { buildCustomTraitItem, buildNpcFieldsUpdate, normalizeCustomTraits, customTraitSection } from "./statblock.js";
import { ABILITIES, DEFAULTS, MODULE_ID, MODULE_VERSION } from "./constants.js";
import { buildMultiattackItem, buildOtherActionItem, buildTertiaryItem, buildWeaponItem } from "./item-builder.js";
import { crToNumber } from "./engine.js";
import { prepareBoostItemData, boostSection } from "./boosts.js";

const LAST_OPERATION_FLAG = "lastOperation";
const FOUNDATION_FLAG = "foundation";

function clone(value) {
  if (value === undefined) return undefined;
  if (globalThis.foundry?.utils?.deepClone) return foundry.utils.deepClone(value);
  return structuredClone(value);
}

function randomId() {
  return foundry.utils.randomID();
}

function getProperty(object, path) {
  if (globalThis.foundry?.utils?.getProperty) return foundry.utils.getProperty(object, path);
  return path.split(".").reduce((value, key) => value?.[key], object);
}

function hasProperty(object, path) {
  if (globalThis.foundry?.utils?.hasProperty) return foundry.utils.hasProperty(object, path);
  const keys = path.split(".");
  let value = object;
  for (const key of keys) {
    if (value === null || value === undefined || !Object.hasOwn(Object(value), key)) return false;
    value = value[key];
  }
  return true;
}

function actorSource(actor) {
  if (actor._source) return actor._source;
  if (actor.toObject) return actor.toObject();
  return { system: actor.system ?? {} };
}

function currentCr(actor) {
  const cr = actor.system?.details?.cr;
  return cr?.value ?? cr ?? 0;
}

function movementPath(actor) {
  return actor.system?.attributes?.movement?.speeds
    ? "system.attributes.movement.speeds.walk"
    : "system.attributes.movement.walk";
}

function darkvisionPath(actor) {
  return actor.system?.attributes?.senses?.ranges
    ? "system.attributes.senses.ranges.darkvision"
    : "system.attributes.senses.darkvision";
}

function crPath(actor) {
  return typeof actor.system?.details?.cr === "object"
    ? "system.details.cr.value"
    : "system.details.cr";
}

function captureActorValues(actor, update) {
  const source = actorSource(actor);
  return Object.fromEntries(Object.keys(update).map((path) => [path, {
    exists: hasProperty(source, path),
    value: clone(getProperty(source, path))
  }]));
}

function restoreUpdate(snapshot = {}) {
  const update = {};
  for (const [path, entry] of Object.entries(snapshot)) {
    if (entry.exists) {
      update[path] = clone(entry.value);
      continue;
    }
    const parts = path.split(".");
    const key = parts.pop();
    update[`${parts.join(".")}.-=${key}`] = null;
  }
  return update;
}

async function restoreFoundationFlag(actor, previous) {
  if (previous === null || previous === undefined) {
    await actor.unsetFlag(MODULE_ID, FOUNDATION_FLAG);
  } else {
    await actor.setFlag(MODULE_ID, FOUNDATION_FLAG, clone(previous));
  }
}

function activeSections(sections = {}) {
  return Object.fromEntries(
    Object.keys(DEFAULTS.sections).map((section) => [section, section==="spellcasting" ? (sections?.spellcasting ?? sections?.boosts) !== false : sections?.[section] !== false])
  );
}

function foundationFlagData(foundation, sections = DEFAULTS.sections) {
  return {
    version: MODULE_VERSION,
    timestamp: Date.now(),
    cr: foundation.stats.cr,
    proficiency: foundation.proficiency,
    config: clone(foundation.config),
    derived: clone(foundation.derived),
    final: clone(foundation.final),
    recommendedAbilities: clone(foundation.recommendedAbilities),
    abilities: clone(foundation.abilities),
    attackAbilities: clone(foundation.attackAbilities),
    saveAbilities: clone(foundation.saveAbilities),
    casting: clone(foundation.casting),
    body: clone(foundation.body),
    sources: clone(foundation.sources),
    appliedSections: activeSections(sections)
  };
}

export function isGeneratedItem(item) {
  return Boolean(item.getFlag?.(MODULE_ID, "generated") || item.getFlag?.("world", "monsterForge"));
}

export function getGeneratedItems(actor) {
  return actor.items.filter(isGeneratedItem);
}

export function generatedItemsForSections(actor, sections) {
  const active = activeSections(sections);
  return getGeneratedItems(actor).filter((item) => {
    const legacy = Boolean(item.getFlag?.("world", "monsterForge"));
    const kind = item.getFlag?.(MODULE_ID, "kind");
    if (kind === "boost") return active[boostSection({categoryId:item.getFlag?.(MODULE_ID,"category"),id:item.getFlag?.(MODULE_ID,"boostId")})];
    if (kind === "custom-trait") return active[item.getFlag?.(MODULE_ID,"traitSection")??customTraitSection(item.getFlag?.(MODULE_ID,"customTrait"))];
    if (kind === "content") return active.content;
    if (kind === "other-action") return active.otherActions;
    if (legacy || !kind || ["attack", "tertiary", "multiattack"].includes(kind)) return active.attacks;
    return false;
  });
}

export function getAbilityMods(actor) {
  return Object.fromEntries(
    Object.entries(actor.system?.abilities ?? {}).map(([key, value]) => [key, Number(value?.mod) || 0])
  );
}

export function getActorCombatProfile(actor) {
  const hp = actor.system?.attributes?.hp ?? {};
  const abilityScores = Object.fromEntries(
    Object.entries(actor.system?.abilities ?? {}).map(([key, value]) => [key, Number(value?.value) || 10])
  );
  const speed = getProperty(actor, movementPath(actor).replace(/^system\./, "system."));
  const darkvision = getProperty(actor, darkvisionPath(actor).replace(/^system\./, "system."));
  return {
    abilityMods: getAbilityMods(actor),
    abilityScores,
    proficiency: Number(actor.system?.attributes?.prof) || 0,
    cr: currentCr(actor),
    hpValue: Number(hp.value) || 0,
    hp: Number(hp.max ?? hp.value) || 0,
    ac: Number(actor.system?.attributes?.ac?.value) || 0,
    spellDc: Number(actor.system?.attributes?.spelldc) || null,
    speed: Number(speed) || 0,
    darkvision: Number(darkvision) || 0,
    size: actor.system?.traits?.size ?? null
  };
}

/** Build a version-aware D&D5e actor update without mutating the actor. */
export function buildFoundationActorUpdate(actor, foundation, sections = DEFAULTS.sections, npcFields = null, identity = null) {
  if (!foundation || foundation.config.mode !== "apply") return {};
  const active = activeSections(sections);
  const update = {};

  if (active.build) update[crPath(actor)] = crToNumber(foundation.stats.cr);

  if (!active.foundation) return update;
  if(identity) {
    const name=String(identity.name??"").trim().slice(0,100);
    if(name)update.name=name;
    update.img=String(identity.img??"").trim()||"icons/svg/mystery-man.svg";
    update["system.details.type.value"]=identity.creatureType;
    update["system.details.type.subtype"]=identity.species;
    update["flags."+MODULE_ID+".identity"]={creatureType:identity.creatureType,species:identity.species,addSpeciesTraits:!!identity.addSpeciesTraits};
  }

  if (foundation.config.manage.hp) {
    if(foundation.config.hpMode==="formula" && averageHpFormula(foundation.config.hpFormula, foundation.abilityMods.con, foundation.proficiency)===null)throw new Error("Enter a valid standard hit dice formula or use fixed HP.");
    const oldMax = Number(actor.system?.attributes?.hp?.max ?? actor.system?.attributes?.hp?.value) || 0;
    const oldValue = Number(actor.system?.attributes?.hp?.value) || 0;
    const nextMax = Math.max(1, Math.round(foundation.final.hp));
    const ratio = oldMax > 0 ? oldValue / oldMax : 1;
    update["system.attributes.hp.max"] = nextMax;
    if(foundation.config.hpFormula!==undefined)update["system.attributes.hp.formula"]=foundation.config.hpFormula;
    update["system.attributes.hp.value"] = foundation.config.hpPolicy === "full"
      ? nextMax
      : Math.max(0, Math.min(nextMax, Math.round(nextMax * ratio)));
  }

  if (foundation.config.manage.ac) {
    if (Object.hasOwn(actor.system?.attributes?.ac ?? {}, "override") || Object.hasOwn(actor._source?.system?.attributes?.ac ?? {}, "override")) {
      Object.assign(update,nativeAcUpdate(foundation));
    } else if (foundation.config.acMode!=="preserve") {
      // Compatibility with fixture/legacy source lacking modern AC fields.
      update["system.attributes.ac.calc"] = "natural";
      update["system.attributes.ac.flat"] = foundation.final.ac;
    }
  }

  if (foundation.config.manage.abilities) {
    for (const ability of ABILITIES) {
      update[`system.abilities.${ability}.value`] = foundation.abilities[ability];
    }
  }

  if (foundation.config.manage.size && foundation.body.size) update["system.traits.size"] = foundation.body.size;
  if (foundation.config.manage.movement && foundation.body.speed !== null) update[movementPath(actor)] = foundation.body.speed;
  if (foundation.config.manage.senses && foundation.body.darkvision !== null) update[darkvisionPath(actor)] = foundation.body.darkvision;

  const fields = npcFields ? {...npcFields} : null;
  if(fields && !foundation.config.manage.movement){delete fields.movement;delete fields.hover;}
  if(fields && !foundation.config.manage.senses)delete fields.senses;
  Object.assign(update, buildNpcFieldsUpdate(actor, fields));
  return update;
}

export async function applyFoundationPlan(actor, foundation, sections = DEFAULTS.sections) {
  assertWritableNpc(actor);
  if (!foundation || foundation.config.mode !== "apply") {
    throw new Error("Switch Foundation behavior to Apply before applying foundation statistics.");
  }
  const active = activeSections(sections);
  const update = buildFoundationActorUpdate(actor, foundation, active);
  if (!Object.keys(update).length) {
    throw new Error("Enable Build or Foundation & Attributes before applying foundation statistics.");
  }
  const previousActorValues = captureActorValues(actor, update);
  const previousFoundation = actor.getFlag(MODULE_ID, FOUNDATION_FLAG) ?? null;
  let actorUpdated = false;
  let foundationFlagUpdated = false;

  try {
    await actor.update(update);
    actorUpdated = true;
    await actor.setFlag(MODULE_ID, FOUNDATION_FLAG, foundationFlagData(foundation, active));
    foundationFlagUpdated = true;
    await actor.setFlag(MODULE_ID, LAST_OPERATION_FLAG, {
      timestamp: Date.now(),
      action: "foundation",
      mode: "foundation",
      createdIds: [],
      previousItems: [],
      previousLegacyOperation: null,
      previousActorValues,
      previousFoundation,
      sections: active
    });
    return { actorUpdated: true, updatedFields: Object.keys(update).length };
  } catch (error) {
    if (actorUpdated) await actor.update(restoreUpdate(previousActorValues)).catch(() => {});
    if (foundationFlagUpdated) await restoreFoundationFlag(actor, previousFoundation).catch(() => {});
    throw error;
  }
}

function activityValues(item) {
  const activities = item.system?.activities;
  if (!activities) return [];
  if (typeof activities.values === "function") return [...activities.values()];
  return Object.values(activities);
}

function hasDamageParts(activity) {
  const parts = activity?.damage?.parts;
  if (Array.isArray(parts)) return parts.length > 0;
  return Boolean(parts?.size);
}

export function getExistingOffensiveItems(actor) {
  return actor.items.filter((item) => {
    if (isGeneratedItem(item)) return false;
    const activities = activityValues(item);
    if (activities.some((activity) => activity.type === "attack" || hasDamageParts(activity))) return true;

    const baseDamage = item.system?.damage?.base;
    const baseDice = Number(baseDamage?.number) || 0;
    return baseDice > 0 || Boolean(baseDamage?.custom?.formula);
  });
}

function averageDamagePart(part, abilityMod = 0) {
  const number = Number(part?.number);
  const denomination = Number(part?.denomination);
  if (number > 0 && denomination > 0) {
    const bonus = Number(part?.bonus) || 0;
    const ability = /@abilities\.(str|dex|con|int|wis|cha)\.mod/.exec(String(part?.bonus ?? ""))?.[1];
    return number * (denomination + 1) / 2 + bonus + (ability ? abilityMod : 0);
  }
  const formula = String(part?.custom?.formula ?? part?.formula ?? "");
  if (!formula) return 0;
  const dice = [...formula.matchAll(/(\d+)d(\d+)/gi)].reduce((sum, match) => sum + Number(match[1]) * (Number(match[2]) + 1) / 2, 0);
  const constants = [...formula.matchAll(/(?:^|[+\-]\s*)(\d+(?:\.\d+)?)(?!\s*d)/gi)].reduce((sum, match) => sum + Number(match[1]), 0);
  const ability = /@abilities\.(str|dex|con|int|wis|cha)\.mod/.exec(formula)?.[1];
  return dice + constants + (ability ? abilityMod : 0);
}

/** A deliberately conservative estimate: each offensive item is assumed usable once per round. */
export function estimateExistingDpr(actor) {
  const abilityMods = getAbilityMods(actor);
  return Math.round(getExistingOffensiveItems(actor).reduce((total, item) => {
    const activities = activityValues(item).filter((activity) => activity.type === "attack" || hasDamageParts(activity));
    const estimates = activities.map((activity) => {
      const ability = activity.attack?.ability ?? item.system?.ability ?? "str";
      const abilityMod = Number(abilityMods[ability]) || 0;
      const parts = Array.isArray(activity.damage?.parts) ? activity.damage.parts : [];
      const base = item.system?.damage?.base;
      const baseAverage = activity.damage?.includeBase === false ? 0 : averageDamagePart(base, abilityMod);
      return baseAverage + parts.reduce((sum, part) => sum + averageDamagePart(part, abilityMod), 0);
    });
    if (!activities.length) {
      const base = item.system?.damage?.base;
      return total + averageDamagePart(base, Number(abilityMods[item.system?.ability ?? "str"]) || 0);
    }
    return total + Math.max(0, ...estimates);
  }, 0));
}

function assertWritableNpc(actor) {
  if (!actor) throw new Error("Select one NPC token or open an NPC sheet first.");
  if (actor.type !== "npc") throw new Error(`${actor.name} is not an NPC actor.`);
  if (!actor.isOwner) throw new Error(`You do not have permission to edit ${actor.name}.`);
}

async function restoreItems(actor, itemData) {
  if (!itemData?.length) return [];
  try {
    return await actor.createEmbeddedDocuments("Item", clone(itemData), { keepId: true });
  } catch (error) {
    console.warn(`${MODULE_ID} | Could not restore original embedded IDs; restoring with new IDs.`, error);
    const withoutIds = clone(itemData).map((item) => {
      delete item._id;
      return item;
    });
    return actor.createEmbeddedDocuments("Item", withoutIds);
  }
}

export function buildEquipmentUpdates(actor, foundation, sections) {
  if(!sections.foundation||foundation?.config.mode!=="apply"||!foundation.config.manage.ac||["flat","preserve"].includes(foundation.config.acMode))return [];
  const result=[];
  const items=Array.from(actor.items?.values?.()??actor.items??[]).filter(i=>i.type==="equipment");
  for(const key of ["armor","shield"]){
    const choice=foundation.config.acEquipment?.[key];
    if(!choice)continue;
    const matches=items.filter(i=>key==="shield"?i.system?.type?.value==="shield":["light","medium","heavy"].includes(i.system?.type?.value));
    if(choice!=="none"&&!matches.some(i=>i.id===choice))throw new Error("The selected "+key+" is no longer on the NPC.");
    for(const item of matches){const equipped=item.id===choice;if(Boolean(item.system?.equipped)!==equipped)result.push({_id:item.id,"system.equipped":equipped});}
  }
  return result;
}

// Forge-generated AC effects use the override path only in flat mode.
// Repoint retained generated traits when the statblock switches calculation.
export function retainedAcEffectUpdates(actor, foundationUpdate, excludedIds = []) {
  if(!Object.hasOwn(foundationUpdate,"system.attributes.ac.override"))return [];
  const useOverride=Number.isFinite(foundationUpdate["system.attributes.ac.override"]);
  const target=useOverride?"system.attributes.ac.override":"system.attributes.ac.bonus";
  const alternate=useOverride?"system.attributes.ac.bonus":"system.attributes.ac.override";
  const updates=[];
  for(const item of getGeneratedItems(actor)){
    if(excludedIds.includes(item.id)||!["boost","custom-trait"].includes(item.getFlag?.(MODULE_ID,"kind")))continue;
    const effects=Array.from(item.effects?.values?.()??item.effects??[]);
    for(const effect of effects){
      const changes=effect._source?.system?.changes??effect.system?.changes;
      if(!Array.isArray(changes)||!changes.some(c=>c.key===alternate))continue;
      updates.push({itemId:item.id,effectId:effect.id,before:clone(changes),after:clone(changes).map(c=>c.key===alternate?{...c,key:target}:c)});
    }
  }
  return updates;
}

async function writeAcEffectUpdates(actor, records, field) {
  for(const r of records){
    const item=actor.items.get(r.itemId);
    if(!item)continue;
    await item.updateEmbeddedDocuments("ActiveEffect",[{_id:r.effectId,"system.changes":r[field]}]);
  }
}

export async function applyPlan(actor, plan, options = {}) {
  assertWritableNpc(actor);
  const sections = activeSections(options.sections ?? plan.config.sections);
  if (!Object.values(sections).some(Boolean)) {
    throw new Error("Enable at least one section before forging the NPC.");
  }
  const replacing = plan.config.applyMode === "replace";
  const priorItems = replacing ? generatedItemsForSections(actor, sections) : [];
  const priorData = priorItems.map((item) => item.toObject());
  const previousLegacyOperation = replacing && sections.attacks
    ? actor.getFlag("world", "monsterForgeData") ?? null
    : null;
  const previousForgeConfig = actor.getFlag(MODULE_ID, "forgeConfig") ?? null;
  const foundationUpdate = buildFoundationActorUpdate(actor, plan.foundation, sections, plan.config.npcFields, plan.identity);
  const hasCoreFoundationUpdate = Object.keys(foundationUpdate).length > 0;
  // Spellcasting writes belong to its own tab, and participate in the same undo transaction.
  if(sections.spellcasting && plan.foundation?.config.mode==="apply" && plan.spellcastingAbility)
    foundationUpdate["system.attributes.spellcasting"]=plan.spellcastingAbility;
  const equipmentUpdates=buildEquipmentUpdates(actor,plan.foundation,sections);
  const acEffectUpdates=retainedAcEffectUpdates(actor,foundationUpdate,priorItems.map(i=>i.id));
  const previousEquipment=equipmentUpdates.map(u=>({_id:u._id,"system.equipped":!!actor.items.get(u._id)?.system?.equipped}));
  const includedBoosts = (plan.boosts?.selected ?? []).filter(entry=>sections[boostSection(entry)]);
  const includedContent = sections.content ? plan.contentItems ?? [] : [];
  const customTraits = normalizeCustomTraits(plan.config.customTraits).filter(trait=>sections[customTraitSection(trait)]);
  const hasChanges = sections.attacks
    || (sections.otherActions && Object.values(plan.config.otherActions ?? {}).some((action) => action.enabled))
    || includedBoosts.length > 0
    || customTraits.length > 0
    || includedContent.length > 0
    || priorItems.length > 0
    || Object.keys(foundationUpdate).length > 0
    || JSON.stringify(previousForgeConfig) !== JSON.stringify(plan.config);
  if (!hasChanges) {
    throw new Error("The enabled sections do not currently have anything to apply.");
  }
  const hasFoundationUpdate = Object.keys(foundationUpdate).length > 0;
  const previousActorValues = hasFoundationUpdate ? captureActorValues(actor, foundationUpdate) : {};
  const previousFoundation = hasFoundationUpdate
    ? actor.getFlag(MODULE_ID, FOUNDATION_FLAG) ?? null
    : undefined;
  const createdIds = [];
  let priorDeleted = false;
  let actorUpdated = false;
  let foundationFlagUpdated = false;
  let equipmentUpdated=false;
  let effectsAttempted=false;

  try {
    if (priorItems.length) {
      await actor.deleteEmbeddedDocuments("Item", priorItems.map((item) => item.id));
      priorDeleted = true;
    }

    const setId = randomId();
    const buildOptions = { idFactory: randomId, setId };
    const weaponData = [];
    if (sections.attacks) {
      weaponData.push(buildWeaponItem(plan.primary, plan, { ...buildOptions, role: "primary" }));
      if (plan.secondary) {
        weaponData.push(buildWeaponItem(plan.secondary, plan, { ...buildOptions, role: "secondary" }));
      }
    }

    const weapons = weaponData.length
      ? await actor.createEmbeddedDocuments("Item", weaponData)
      : [];
    createdIds.push(...weapons.map((item) => item.id));

    const featureData = [];
    if (sections.attacks) {
      const tertiary = buildTertiaryItem(plan, buildOptions);
      if (tertiary) featureData.push(tertiary);
      featureData.push(buildMultiattackItem(plan, weapons, buildOptions));
    }
    if (sections.otherActions) {
      for (const [category, action] of Object.entries(plan.config.otherActions ?? {})) {
        const item = buildOtherActionItem(plan.otherActions?.[category] ?? action, category, plan, buildOptions);
        if (item) featureData.push(item);
      }
    }
    const acOverride = Object.hasOwn(foundationUpdate,"system.attributes.ac.override")
      ? Number.isFinite(foundationUpdate["system.attributes.ac.override"])
      : Number.isFinite(actor._source?.system?.attributes?.ac?.override);
    featureData.push(...includedBoosts.map((entry) => prepareBoostItemData(entry, { ...buildOptions, plan, acOverride })));
    featureData.push(...customTraits.map(trait=>buildCustomTraitItem(trait,{...buildOptions,acOverride})).filter(Boolean));
    featureData.push(...clone(includedContent));

    const features = featureData.length
      ? await actor.createEmbeddedDocuments("Item", featureData)
      : [];
    createdIds.push(...features.map((item) => item.id));

    if(equipmentUpdates.length){equipmentUpdated=true;await actor.updateEmbeddedDocuments("Item",equipmentUpdates);}
    if(acEffectUpdates.length){effectsAttempted=true;await writeAcEffectUpdates(actor,acEffectUpdates,"after");}
    if (Object.keys(foundationUpdate).length) {
      await actor.update(foundationUpdate);
      actorUpdated = true;
      if (hasCoreFoundationUpdate) {
        await actor.setFlag(MODULE_ID, FOUNDATION_FLAG, foundationFlagData(plan.foundation, sections));
        foundationFlagUpdated = true;
      }
    }
    await actor.setFlag(MODULE_ID, "forgeConfig", clone(plan.config));

    const operation = {
      timestamp: Date.now(),
      action: "apply",
      mode: plan.config.applyMode,
      createdIds,
      previousItems: priorData,
      sections
    };
    if (previousLegacyOperation) operation.previousLegacyOperation = previousLegacyOperation;
    if (hasFoundationUpdate) {
      operation.previousActorValues = previousActorValues;
      operation.previousFoundation = previousFoundation;
    }
    operation.previousForgeConfig = previousForgeConfig;
    if(previousEquipment.length)operation.previousEquipment=previousEquipment;
    if(acEffectUpdates.length)operation.previousAcEffects=acEffectUpdates;
    await actor.setFlag(MODULE_ID, LAST_OPERATION_FLAG, operation);
    if (previousLegacyOperation) {
      await actor.unsetFlag("world", "monsterForgeData").catch((error) => {
        console.warn(`${MODULE_ID} | Generated items were migrated, but the old macro actor flag could not be cleared.`, error);
      });
    }

    return {
      created: [...weapons, ...features],
      replaced: priorItems.length,
      actorUpdated: hasFoundationUpdate,
      boosts: includedBoosts.length,
      content: includedContent.length,
      attacks: sections.attacks ? weapons.length : 0,
      sections
    };
  } catch (error) {
    const survivingCreatedIds = createdIds.filter((id) => actor.items.get(id));
    if (survivingCreatedIds.length) {
      await actor.deleteEmbeddedDocuments("Item", survivingCreatedIds).catch(() => {});
    }
    if (actorUpdated) await actor.update(restoreUpdate(previousActorValues)).catch(() => {});
    if(equipmentUpdated)await actor.updateEmbeddedDocuments("Item",previousEquipment).catch(()=>{});
    if(effectsAttempted)await writeAcEffectUpdates(actor,acEffectUpdates,"before").catch(()=>{});
    if (foundationFlagUpdated) await restoreFoundationFlag(actor, previousFoundation).catch(() => {});
    await restoreForgeConfig(actor, previousForgeConfig).catch(() => {});
    if (priorDeleted) await restoreItems(actor, priorData).catch(() => {});
    throw error;
  }
}

export async function undoLastOperation(actor) {
  assertWritableNpc(actor);
  const operation = actor.getFlag(MODULE_ID, LAST_OPERATION_FLAG);
  if (!operation) return { undone: false, reason: "No Monster Forge operation is available to undo." };

  const createdIds = (operation.createdIds ?? []).filter((id) => actor.items.get(id));
  if (createdIds.length) await actor.deleteEmbeddedDocuments("Item", createdIds);
  const restored = await restoreItems(actor, operation.previousItems ?? []);
  const actorRestore = restoreUpdate(operation.previousActorValues ?? {});
  if (Object.keys(actorRestore).length) await actor.update(actorRestore);
  if(operation.previousEquipment?.length)await actor.updateEmbeddedDocuments("Item",operation.previousEquipment.filter(u=>actor.items.get(u._id)));
  if(operation.previousAcEffects?.length)await writeAcEffectUpdates(actor,operation.previousAcEffects,"before");
  if (Object.hasOwn(operation, "previousFoundation")) {
    await restoreFoundationFlag(actor, operation.previousFoundation);
  }
  if (Object.hasOwn(operation, "previousForgeConfig")) {
    await restoreForgeConfig(actor, operation.previousForgeConfig);
  }
  if (operation.previousLegacyOperation) {
    await actor.setFlag("world", "monsterForgeData", operation.previousLegacyOperation);
  }
  await actor.unsetFlag(MODULE_ID, LAST_OPERATION_FLAG);
  return {
    undone: true,
    removed: createdIds.length,
    restored: restored.length,
    actorRestored: Object.keys(actorRestore).length > 0
  };
}

async function restoreForgeConfig(actor, value) {
  if (value === null || value === undefined) await actor.unsetFlag(MODULE_ID, "forgeConfig");
  else await actor.setFlag(MODULE_ID, "forgeConfig", value);
}

export async function removeGeneratedItems(actor) {
  assertWritableNpc(actor);
  const generated = getGeneratedItems(actor);
  if (!generated.length) return { removed: 0 };
  const previousItems = generated.map((item) => item.toObject());
  const previousLegacyOperation = actor.getFlag("world", "monsterForgeData") ?? null;
  let deleted = false;
  try {
    await actor.deleteEmbeddedDocuments("Item", generated.map((item) => item.id));
    deleted = true;
    await actor.setFlag(MODULE_ID, LAST_OPERATION_FLAG, {
      timestamp: Date.now(),
      action: "remove",
      mode: "replace",
      createdIds: [],
      previousItems,
      previousLegacyOperation
    });
    if (previousLegacyOperation) {
      await actor.unsetFlag("world", "monsterForgeData").catch((error) => {
        console.warn(`${MODULE_ID} | Generated items were removed, but the old macro actor flag could not be cleared.`, error);
      });
    }
    return { removed: generated.length };
  } catch (error) {
    if (deleted) await restoreItems(actor, previousItems).catch(() => {});
    throw error;
  }
}

export function resolveTargetActor() {
  const controlled = canvas?.tokens?.controlled?.map((token) => token.actor).filter(Boolean) ?? [];
  if (controlled.length > 1) {
    throw new Error("Select exactly one NPC token before opening Monster Forge.");
  }
  if (controlled.length === 1) return controlled[0];

  const v1Windows = Object.values(ui?.windows ?? {})
    .filter((window) => window.document?.documentName === "Actor" && window.rendered);
  if (v1Windows.length) return v1Windows.at(-1).document;

  const v2Instances = globalThis.foundry?.applications?.instances;
  if (v2Instances?.values) {
    const actorSheets = [...v2Instances.values()]
      .filter((app) => app.document?.documentName === "Actor" && app.rendered);
    if (actorSheets.length) return actorSheets.at(-1).document;
  }

  throw new Error("Select one NPC token or open an NPC sheet first.");
}
