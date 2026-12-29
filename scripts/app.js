import { migrateCombat, normalizeCombat, buildCombatPlan } from "./combat.js";
import { readSpellcasting, normalizeSpellcasting, prepareSpellItem, buildSpellcastingUpdate } from "./spellcasting.js";
import { installActionControls } from "./action-ui.js";
import { actualDigest } from "./reconcile.js";
import { buildFoundationActorUpdate, estimateItemDamage } from "./actor-service.js";
import { readNpcFields, npcFieldsContext, parseNpcFields, normalizeCustomTraits, customTraitSection } from "./statblock.js";
import { installStatblockControls, updateStatblockView } from "./statblock-ui.js";
import {
  ABILITIES,
  ACTOR_SIZES,
  COMBAT_ROLES,
  CREATURE_TYPES,
  CR_KEYS,
  CREATURE_TIERS,
  DAMAGE_TYPES,
  DIE_SIZES,
  MODULE_ID,
  MODULE_TITLE,
  RIDERS,
  DEFAULTS,
  getSpeciesProfiles,
  setSpeciesProfileItems,
  WEAPONS
} from "./constants.js";
import {
  applyPlan,
  getActorCombatProfile,
  getExistingOffensiveItems,
  getGeneratedItems,
  generatedItemsForSections,
  removeGeneratedItems,
  estimateExistingDpr,
  undoLastOperation
} from "./actor-service.js";
import { applyRecommendedAttacks, buildDamagePlan, getCrStats, mergeDefaults } from "./engine.js";
import {
  buildFoundationPlan,
  getEffectiveActorProfile,
  normalizeFoundationConfig, AC_MODES, nativeAcMode
} from "./foundation.js";
import {
  calculateBoostImpact,
  getBoostCatalog,
  normalizeBoostConfig,
  parseBoostForm,
  recommendBoosts,
  restoreBoostConfig,
  selectBoosts,
  setBoostCatalogItems, boostSection
} from "./boosts.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function options(entries, selected) {
  return entries.map(([value, label]) => ({
    value: String(value),
    label,
    selected: String(value) === String(selected)
  }));
}

function actorCr(actor) {
  const cr = actor.system?.details?.cr;
  return cr?.value ?? cr ?? 0;
}

export function generatorSpecies(actor) {
  // Foundry validates getFlag() scopes and rejects module IDs that are not
  // currently active. Read this optional legacy integration from the stored
  // document data so Monster Forge can still open when NPC Generator is off.
  const species = actor.flags?.["wraeclast-npc-gen"]?.npc?.species
    ?? actor._source?.flags?.["wraeclast-npc-gen"]?.npc?.species;
  if (!species) return null;
  const normalized = String(species).toLowerCase() === "half-orc" || String(species).toLowerCase() === "halforc"
    ? "orc"
    : String(species).toLowerCase();
  const match = Object.entries(getSpeciesProfiles())
    .find(([_key, profile]) => profile.label.toLowerCase() === normalized);
  return match ? { key: match[0], label: match[1].label } : null;
}

function attackContext(attack) {
  return {
    ...attack,
    weaponOptions: options([
      ["custom", "— Custom attack —"],
      ...Object.entries(WEAPONS).map(([key, weapon]) => [key, `${weapon.name} (${weapon.baseDice}d${weapon.die} ${weapon.damageType})`])
    ], attack.weaponKey),
    abilityOptions: options([
      ["auto", "Preset/default ability"],
      ...ABILITIES.map((ability) => [ability, ability.toUpperCase()])
    ], attack.abilityOverride ?? "auto"),
    extraTypeOptions: options([
      ["none", "No extra damage type"],
      ...DAMAGE_TYPES.map((type) => [type, type[0].toUpperCase() + type.slice(1)])
    ], attack.extraType),
    extraDieOptions: options(DIE_SIZES.map((die) => [die, `d${die}`]), attack.extraDie),
    riderOptions: options(Object.entries(RIDERS), attack.rider),
    saveOptions: options(ABILITIES.map((ability) => [ability, ability.toUpperCase()]), attack.saveAbility),
    customActionOptions: options([
      ["mwak", "Melee weapon"],
      ["rwak", "Ranged weapon"],
      ["msak", "Melee spell"],
      ["rsak", "Ranged spell"]
    ], attack.customAction ?? "mwak"),
    customAbilityOptions: options(ABILITIES.map((ability) => [ability, ability.toUpperCase()]), attack.customAbility ?? "str"),
    customDieOptions: options(DIE_SIZES.map((die) => [die, `d${die}`]), attack.customDie ?? 8),
    customDamageOptions: options(DAMAGE_TYPES.map((type) => [type, type[0].toUpperCase() + type.slice(1)]), attack.customDamageType ?? "slashing"),
    customReach: attack.customReach ?? 5,
    customRange: attack.customRange ?? 60,
    customLongRange: attack.customLongRange ?? 120
  };
}

function availableItemPacks() {
  return [...(game.packs?.values?.() ?? [])]
    .filter((pack) => pack.documentName === "Item" && pack.collection !== "monster-forge.npc-content")
    .map((pack) => ({ id: pack.collection, label: pack.metadata?.label ?? pack.title ?? pack.collection }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

let compendiumLibraryItems = [];
const referencedItems=new Map();

export async function refreshCompendiumLibrary() {
  const items = [];
  for (const id of configuredContentPacks()) {
    const pack = game.packs.get(id);
    if (!pack || pack.documentName !== "Item") continue;
    items.push(...await pack.getDocuments());
  }
  compendiumLibraryItems = items;
  for(const item of items)referencedItems.set(item.uuid,item);
  setSpeciesProfileItems(items.filter((item) => item.getFlag(MODULE_ID, "library")?.kind === "species-profile"));
  setBoostCatalogItems(items.filter((item) => item.getFlag(MODULE_ID, "library")?.kind === "boost"));
}

async function buildContext(actor, config, isNewNpc = false) {
  const generated = getGeneratedItems(actor);
  const existingOffense = getExistingOffensiveItems(actor);
  const midiActive = Boolean(game.modules?.get?.("midi-qol")?.active);
  const daeActive = Boolean(game.modules?.get?.("dae")?.active);
  const importedSpecies = generatorSpecies(actor);
  const hasFoundation = Boolean(actor.getFlag(MODULE_ID, "foundation"));
  const boostConfig = normalizeBoostConfig(config.boosts);
  const recommendedBoosts = recommendBoosts({ role: config.foundation.role, tier: config.foundation.tier });
  const boostCatalog = getBoostCatalog();
  const contentGroups = [...getAvailableContent(boostConfig, recommendedBoosts, config.selectedContent ?? []).reduce((groups, entry) => {
    const key = entry.groupKey;
    const group = groups.get(key) ?? {
      id: key, label: entry.groupLabel, section: entry.section,
      sort: entry.categorySort, icon:entry.categoryIcon, entries: []
    };
    group.entries.push(entry);
    groups.set(key, group);
    return groups;
  }, new Map()).values()]
    .sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label))
    .map((group) => ({
      ...group,
      count: group.entries.length,
      selectedCount: group.entries.filter((entry) => entry.selected).length
    }));
  const profiles = Array.isArray(game.settings.get(MODULE_ID, "profiles"))
    ? game.settings.get(MODULE_ID, "profiles")
    : [];
  const knownContent = new Set(contentGroups.flatMap(group => group.entries.map(item => item.uuid)));
  const importedContent = await Promise.all((config.selectedContent ?? []).filter(uuid => !knownContent.has(uuid)).map(async uuid => {
    try { const item = await fromUuid(uuid); return {uuid, name: item?.name ?? uuid}; }
    catch { return {uuid, name: uuid}; }
  }));
  const creatureType = isNewNpc ? "humanoid" : actor.system?.details?.type?.value || actor.flags?.[MODULE_ID]?.identity?.creatureType || "humanoid";
  const rawSpecies = isNewNpc ? "human" : actor.flags?.[MODULE_ID]?.identity?.species || actor.system?.details?.type?.subtype || (creatureType==="humanoid" ? "human" : creatureType);
  const speciesKey=Object.keys(getSpeciesProfiles()).find(k=>k.toLowerCase()===String(rawSpecies).replaceAll(" ","").toLowerCase())??rawSpecies;
  const speciesEntries=Object.entries(getSpeciesProfiles()).filter(([key])=>key!=="preserve"&&!CREATURE_TYPES.includes(key)).map(([key,profile])=>[key,profile.label]);
  if(!speciesEntries.some(([key])=>key===speciesKey))speciesEntries.push([speciesKey,speciesKey]);
  const equipment=Array.from(actor.items?.values?.()??actor.items??[]).filter(i=>i.type==="equipment");
  const equipmentOptions=(shield)=>options([["","Keep equipped"],["none","None"],...equipment.filter(i=>shield?i.system?.type?.value==="shield":["light","medium","heavy"].includes(i.system?.type?.value)).map(i=>[i.id,i.name+(i.system?.equipped?" (equipped)":"")])],config.foundation.acEquipment?.[shield?"shield":"armor"]??"");
  return {
    combatJson:JSON.stringify(migrateCombat(config)),
    spellcastingJson:JSON.stringify(readSpellcasting(actor,config.spellcasting)),
    npcFields: npcFieldsContext(readNpcFields(actor)),
    customTraitsJson: JSON.stringify(normalizeCustomTraits(config.customTraits)),
    importedContent,
    isNewNpc,
    isGM: Boolean(game.user?.isGM),
    contentGroups:contentGroups.filter(group=>group.section!=="spellcasting"),
    spellcastingGroups:contentGroups.filter(group=>group.section==="spellcasting").map(group=>({...group,entries:group.entries.filter(entry=>!entry.isCaster),count:group.entries.filter(entry=>!entry.isCaster).length})),
    casterChoices:contentGroups.filter(group=>group.section==="spellcasting").flatMap(group=>group.entries.filter(entry=>entry.isCaster)).sort((a,b)=>({ "caster.quarter":1,"caster.half":2,"caster.full":3 }[a.boostId]??4)-({ "caster.quarter":1,"caster.half":2,"caster.full":3 }[b.boostId]??4)),
    casterCustomName:boostConfig.names["caster-progression"]??"",

    otherActionRows: Object.entries(config.otherActions ?? {})
      .sort(([a], [b]) => ["action", "lair", "legendary", "reaction", "bonus"].indexOf(a)
        - ["action", "lair", "legendary", "reaction", "bonus"].indexOf(b))
      .map(([key, action]) => ({
      key, ...action,
      label: ({ action: "Alternative Action (OR)", bonus: "Bonus Action", reaction: "Reaction", legendary: "Legendary Action", lair: "Lair Action" })[key],
      targetDpr: Math.round(getCrStats(config.cr).dpr * action.share) / 100,
      averagePerRound: Math.round(action.dice * (Number(action.die) + 1) / 2 * action.usesPerRound * action.targets * 10) / 10,
      isLegendary: key === "legendary", isLair: key === "lair",
      dieOptions: options(DIE_SIZES.map((die) => [die, `d${die}`]), action.die),
      damageTypeOptions: options(DAMAGE_TYPES.map((type) => [type, type[0].toUpperCase() + type.slice(1)]), action.damageType),
      saveOptions: options([["none", "No save"], ...ABILITIES.map((ability) => [ability, ability.toUpperCase()])], action.saveAbility),
      saveSuccessOptions: options([["half", "Half damage"], ["none", "No damage"]], action.saveSuccess),
      abilityOptions: options(ABILITIES.map((ability) => [ability, ability.toUpperCase()]), action.dcAbility),
      areaOptions: options([["none", "No template"], ["sphere", "Sphere"], ["cone", "Cone"], ["cube", "Cube"], ["line", "Line"], ["cylinder", "Cylinder"]], action.area),
      resolutionOptions: options([["automatic", "Automatic damage"], ["save", "Saving throw"], ["attack", "Attack roll"]], action.resolution),
      attackAbilityOptions: options(ABILITIES.map((ability) => [ability, ability.toUpperCase()]), action.attackAbility),
      attackRangeOptions: options([["melee", "Melee"], ["ranged", "Ranged"]], action.attackRange),
      cooldownOptions: options([["atWill", "At will"], ["recharge", "Recharge"], ["shortRest", "Short rest"], ["longRest", "Long rest"]], action.cooldown),
      legendaryCostOptions: options([[1, "1 action"], [2, "2 actions"], [3, "3 actions"]], action.legendaryCost)
    })),
    contentGroupCount: contentGroups.length,
    contentPacks: availableItemPacks().map((pack) => ({ ...pack, linked: configuredContentPacks().includes(pack.id) })),
    defaultSpeciesTraits: Boolean(game.settings.get(MODULE_ID, "defaultSpeciesTraits")),
    creatureTypeOptions: options(CREATURE_TYPES.map((type) => [type, type[0].toUpperCase() + type.slice(1)]), creatureType),
    newSpeciesOptions: options(speciesEntries,speciesKey),
    tabStates: {statblock:config.sections.build||config.sections.foundation,traits:config.sections.boosts||config.sections.content,spellcasting:config.sections.spellcasting??config.sections.boosts,combat:config.sections.attacks||config.sections.otherActions},
    armorOptions:equipmentOptions(false),
    shieldOptions:equipmentOptions(true),
    identity: {name: actor.name,creatureType,species:speciesKey,img:actor.img || "icons/svg/mystery-man.svg",addSpeciesTraits:Boolean(game.settings.get(MODULE_ID,"defaultSpeciesTraits")),hasIdentity:Boolean(actor.flags?.[MODULE_ID]?.identity)},
    actor: {
      name: actor.name,
      cr: getCrStats(config.cr).cr,
      generated: generated.length,
      existingOffense: existingOffense.length,
      existingOffenseNames: existingOffense.slice(0, 6).map((item) => item.name).join(", "),
      existingOffenseMore: Math.max(0, existingOffense.length - 6),
      estimatedExistingDpr: estimateExistingDpr(actor),
      hasUndo: Boolean(actor.getFlag(MODULE_ID, "lastOperation")),
      hasFoundation,
      hasLegacyData: Boolean(actor.getFlag("world", "monsterForgeData")),
      importedSpecies: hasFoundation ? null : importedSpecies?.label ?? null
    },
    integration: {
      midiActive,
      daeActive,
      ready: midiActive && daeActive
    },
    config,
    burningDamage: {
      ...config.burningDamage,
      dieOptions: options(DIE_SIZES.map((die) => [die, `d${die}`]), config.burningDamage.die),
      timingOptions: options([["start", "Start of target turn"], ["end", "End of target turn"]], config.burningDamage.timing)
    },
    profileOptions: [{ value: "", label: "Select saved profile", selected: true }, ...profiles.map((profile) => ({
      value: profile.id, label: profile.name, selected: false
    }))],
    quickMode: Boolean(game.settings.get(MODULE_ID, "quickMode")),
    crOptions: options(CR_KEYS.map((cr) => [cr, `CR ${cr}`]), config.cr),
    foundation: {
      ...config.foundation,
      acModeOptions: options(Object.entries(AC_MODES),config.foundation.acMode),
      modeOptions: options([
        ["apply", "Apply selected foundation fields"],
        ["audit", "Preview only; leave actor stats unchanged"]
      ], config.foundation.mode),
      roleOptions: options(
        Object.entries(COMBAT_ROLES).map(([key, role]) => [key, role.label]),
        config.foundation.role
      ),
      tierOptions: options(
        Object.entries(CREATURE_TIERS).map(([key, tier]) => [key, tier.label]),
        config.foundation.tier
      ),
      speciesOptions: options(
        Object.entries(getSpeciesProfiles()).map(([key, species]) => [key, species.label]),
        config.foundation.species
      ),
      hpPolicyOptions: options([
        ["ratio", "Preserve current HP percentage"],
        ["full", "Set current HP to full"]
      ], config.foundation.hpPolicy),
      sizeOptions: options([
        ["", "Use species / preserve actor"],
        ...Object.entries(ACTOR_SIZES)
      ], config.foundation.overrides.size),
      castingAbilityOptions: options([
        ["auto", "Auto (role default)"],
        ["int", "Intelligence"],
        ["wis", "Wisdom"],
        ["cha", "Charisma"]
      ], config.foundation.castingAbility),
      abilityFields: ABILITIES.map((ability) => ({
        key: ability,
        label: ability.toUpperCase(),
        value: config.foundation.overrides.abilities[ability]
      }))
    },
    boosts: {
      ...boostConfig,
      found: boostCatalog.entries.length,
      selectedCount: Object.keys(boostConfig.selections).length,
      recommendations: recommendedBoosts,
      warnings: boostConfig.legacyCount
        ? [`${boostConfig.legacyCount} saved compendium boost selection(s) could not be migrated. Choose a built-in replacement below.`]
        : []
    },
    damageAdjustmentOptions: options([
      [-20, "−20% DPR"],
      [-10, "−10% DPR"],
      [0, "No fine adjustment"],
      [10, "+10% DPR"],
      [20, "+20% DPR"]
    ], config.roleModifier),
    accuracyOptions: options([
      ["actor", "Use actor ability + proficiency"],
      ["cr", "Use flat foundation attack bonus"]
    ], config.accuracyMode),
    saveDcOptions: options([
      ["cr", "Use flat foundation save DC"],
      ["actor", "Use the attack/feature ability DC"]
    ], config.saveDcMode),
    riderAutomationOptions: options([
      ["midi", "Midi-QOL: trigger save and apply condition"],
      ["manual", "Manual save and condition"]
    ], config.riderAutomation),
    applyModeOptions: options([
      ["replace", "Replace only Monster Forge items"],
      ["append", "Add another generated set"]
    ], config.applyMode),
    splitOptions: options([
      [50, "50% primary / 50% secondary"],
      [60, "60% primary / 40% secondary"],
      [75, "75% primary / 25% secondary"]
    ], config.splitPrimary),
    secondaryModeOptions: options([
      ["combined", "Combined routine (and)"],
      ["alternative", "Alternative routine (or)"]
    ], config.secondaryMode),
    primary: attackContext(config.primary),
    secondary: attackContext(config.secondary),
    tertiary: {
      ...config.tertiary,
      presetOptions: options([
        ["Sneak Attack", "Sneak Attack"],
        ["Divine Smite", "Divine Smite"],
        ["Poison", "Poison"],
        ["custom", "— Custom feature —"]
      ], config.tertiary.preset),
      dieOptions: options(DIE_SIZES.map((die) => [die, `d${die}`]), config.tertiary.die),
      damageTypeOptions: options(DAMAGE_TYPES.map((type) => [type, type[0].toUpperCase() + type.slice(1)]), config.tertiary.damageType),
      saveOptions: options([
        ["none", "No saving throw"],
        ...ABILITIES.map((ability) => [ability, ability.toUpperCase()])
      ], config.tertiary.saveAbility),
      dcAbilityOptions: options(ABILITIES.map((ability) => [ability, ability.toUpperCase()]), config.tertiary.dcAbility)
    }
  };
}

function field(formData, name, fallback = "") {
  const value = formData.get(name);
  return value === null ? fallback : value;
}

function numberField(formData, name, fallback) {
  const value = Number(field(formData, name, fallback));
  return Number.isFinite(value) ? value : fallback;
}

function optionalNumberField(formData, name) {
  const value = String(field(formData, name, "")).trim();
  if (!value) return "";
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : "";
}

function parseAttack(formData, prefix) {
  return {
    count: numberField(formData, `${prefix}.count`, 1),
    diceOverride: optionalNumberField(formData, `${prefix}.diceOverride`),
    weaponKey: field(formData, `${prefix}.weaponKey`, "custom"),
    name: field(formData, `${prefix}.name`, "").trim(),
    abilityOverride: field(formData, `${prefix}.abilityOverride`, "auto"),
    extraType: field(formData, `${prefix}.extraType`, "none"),
    extraDie: numberField(formData, `${prefix}.extraDie`, 6),
    rider: field(formData, `${prefix}.rider`, "none"),
    saveAbility: field(formData, `${prefix}.saveAbility`, "str"),
    customAction: field(formData, `${prefix}.customAction`, "mwak"),
    customAbility: field(formData, `${prefix}.customAbility`, "str"),
    customDie: numberField(formData, `${prefix}.customDie`, 8),
    customDamageType: field(formData, `${prefix}.customDamageType`, "slashing"),
    customReach: numberField(formData, `${prefix}.customReach`, 5),
    customRange: numberField(formData, `${prefix}.customRange`, 60),
    customLongRange: numberField(formData, `${prefix}.customLongRange`, 120)
  };
}

export function parseForgeForm(form) {
  const data = new FormData(form);
  const creatureTypeField = form.elements.namedItem("newNpc.creatureType");
  const newCreatureType = creatureTypeField?.value ?? "humanoid";
  const statblock=form.elements.namedItem("sections.statblock");
  const combat=form.elements.namedItem("sections.combat");
  return {
    newNpc: {
      name: field(data, "newNpc.name", "New Creature").trim() || "New Creature",
      creatureType: field(data, "newNpc.creatureType", "humanoid"),
      species: field(data, "newNpc.species", "human"),
      img: field(data, "newNpc.img", ""),
      addSpeciesTraits: data.has("newNpc.addSpeciesTraits")
    },
    combat: data.has("combatJson")?normalizeCombat(field(data,"combatJson","{}")):undefined,
    spellcasting: data.has("spellcastingJson")?normalizeSpellcasting(field(data,"spellcastingJson","{}")):undefined,
    selectedContent: [...new Set(data.getAll("content.items"))],
    customTraits: normalizeCustomTraits(field(data, "customTraits", "[]")),
    npcFields: parseNpcFields(data),
    cr: field(data, "cr", "0"),
    sections: {
      build: statblock ? statblock.checked : data.has("sections.build"),
      foundation: statblock ? statblock.checked : data.has("sections.foundation"),
      boosts: data.has("sections.traits"),
      spellcasting: form.elements.namedItem("sections.spellcasting")?data.has("sections.spellcasting"):data.has("sections.traits"),
      attacks: combat ? combat.checked : data.has("sections.attacks"),
      content: data.has("sections.traits"),
      otherActions: combat ? combat.checked : data.has("sections.otherActions")
    },
    foundation: {
      mode: field(data, "foundation.mode", "apply"),
      role: field(data, "foundation.role", "balanced"),
      tier: field(data, "foundation.tier", "standard"),
      species: creatureTypeField
        ? newCreatureType !== "humanoid" ? newCreatureType : field(data, "newNpc.species", "human")
        : field(data, "foundation.species", "preserve"),
      castingAbility: field(data, "foundation.castingAbility", "auto"),
      hpPolicy: field(data, "foundation.hpPolicy", "ratio"),
      hpMode: field(data,"foundation.hpMode","value"),
      hpFormula: field(data,"foundation.hpFormula",""),
      acMode: field(data,"foundation.acMode","flat"),
      acFormula: field(data,"foundation.acFormula",""),
      acEquipment: {armor:field(data,"foundation.acEquipment.armor",""),shield:field(data,"foundation.acEquipment.shield","")},
      manage: {
        hp: data.has("foundation.manage.hp"),
        ac: data.has("foundation.manage.ac"),
        abilities: data.has("foundation.manage.abilities"),
        body: data.has("foundation.manage.body"),
        size: data.has("foundation.manage.size"),
        movement: data.has("foundation.manage.movement"),
        senses: data.has("foundation.manage.senses")
      },
      overrides: {
        hp: optionalNumberField(data, "foundation.overrides.hp"),
        ac: optionalNumberField(data, "foundation.overrides.ac"),
        attackBonus: optionalNumberField(data, "foundation.overrides.attackBonus"),
        saveDc: optionalNumberField(data, "foundation.overrides.saveDc"),
        dpr: optionalNumberField(data, "foundation.overrides.dpr"),
        speed: optionalNumberField(data, "foundation.overrides.speed"),
        darkvision: optionalNumberField(data, "foundation.overrides.darkvision"),
        size: field(data, "foundation.overrides.size", ""),
        abilities: Object.fromEntries(ABILITIES.map((ability) => [
          ability,
          optionalNumberField(data, `foundation.overrides.abilities.${ability}`)
        ]))
      }
    },
    boosts: parseBoostForm(data),
    roleModifier: numberField(data, "roleModifier", 0),
    reserveExistingDpr: data.has("reserveExistingDpr"),
    existingDpr: optionalNumberField(data, "existingDpr"),
    followCrAttacks: data.has("followCrAttacks"),
    accuracyMode: field(data, "accuracyMode", "actor"),
    saveDcMode: field(data, "saveDcMode", "cr"),
    riderAutomation: field(data, "riderAutomation", "midi"),
    burningDamage: {
      dice: numberField(data, "burningDamage.dice", 1),
      die: numberField(data, "burningDamage.die", 6),
      timing: field(data, "burningDamage.timing", "end")
    },
    applyMode: field(data, "applyMode", "replace"),
    overwriteEdited: data.has("overwriteEdited"),
    secondaryEnabled: data.has("secondaryEnabled"),
    secondaryMode: field(data, "secondaryMode", "combined"),
    splitPrimary: numberField(data, "splitPrimary", 60),
    primary: parseAttack(data, "primary"),
    secondary: parseAttack(data, "secondary"),
    tertiary: {
      enabled: data.has("tertiary.enabled"),
      preset: field(data, "tertiary.preset", "Poison"),
      name: field(data, "tertiary.name", "").trim(),
      dice: numberField(data, "tertiary.dice", 2),
      die: numberField(data, "tertiary.die", 6),
      damageType: field(data, "tertiary.damageType", "poison"),
      usesPerRound: numberField(data, "tertiary.usesPerRound", 1),
      saveAbility: field(data, "tertiary.saveAbility", "none"),
      dcAbility: field(data, "tertiary.dcAbility", "con")
    },
    otherActions: Object.fromEntries(["action", "bonus", "reaction", "legendary", "lair"].map((key) => {
      const action = {
        enabled: data.has(`otherActions.${key}.enabled`),
        name: field(data, `otherActions.${key}.name`, ""),
        share: numberField(data, `otherActions.${key}.share`, 0),
        dice: numberField(data, `otherActions.${key}.dice`, 1),
        diceOverride: optionalNumberField(data, `otherActions.${key}.diceOverride`),
        die: numberField(data, `otherActions.${key}.die`, 6),
        damageType: field(data, `otherActions.${key}.damageType`, "fire"),
        area: field(data, `otherActions.${key}.area`, "none"),
        areaSize: numberField(data, `otherActions.${key}.areaSize`, 10),
        resolution: field(data, `otherActions.${key}.resolution`, "automatic"),
        attackAbility: field(data, `otherActions.${key}.attackAbility`, "str"),
        attackRange: field(data, `otherActions.${key}.attackRange`, "melee"),
        range: numberField(data, `otherActions.${key}.range`, 5),
        usesPerRound: numberField(data, `otherActions.${key}.usesPerRound`, 1),
        legendaryPool: numberField(data, `otherActions.${key}.legendaryPool`, 3),
        targets: numberField(data, `otherActions.${key}.targets`, 1),
        saveAbility: field(data, `otherActions.${key}.saveAbility`, "none"),
        saveSuccess: field(data, `otherActions.${key}.saveSuccess`, "half"),
        dcAbility: field(data, `otherActions.${key}.dcAbility`, "con"),
        cooldown: field(data, `otherActions.${key}.cooldown`, "atWill"),
        recharge: numberField(data, `otherActions.${key}.recharge`, 5),
        uses: numberField(data, `otherActions.${key}.uses`, 1),
        legendaryCost: numberField(data, `otherActions.${key}.legendaryCost`, 1)
      };
      if (action.resolution === "save" && action.saveAbility === "none") action.saveAbility = "dex";
      return [key, action];
    }))
  };
}

function setText(root, selector, value) {
  for (const element of root.querySelectorAll(selector)) element.textContent = String(value);
}

function toggle(root, selector, visible) {
  const element = root.querySelector(selector);
  if (element) element.hidden = !visible;
}

function setSectionStates(root, config, foundation, plan) {
  const summaries = {
    build: config.sections.build
      ? foundation.config.mode === "apply" ? `On · write CR ${foundation.stats.cr}` : "Preview only · no CR write"
      : "Off · selected CR remains a planning input",
    foundation: config.sections.foundation
      ? foundation.config.mode === "apply" ? "On · write enabled actor fields" : "Preview only · no actor fields"
      : "Off · use the actor's current statistics",
    boosts: config.sections.boosts
      ? `On · ${plan.boosts.selected.length} selected`
      : `Off · ${plan.boosts.selected.length} selection(s) retained`,
    attacks: config.sections.attacks
      ? `On · ${plan.alternative ? "alternative (or)" : plan.secondary ? "combined (and)" : "single"} routine`
      : "Off · no attack items will change",
    content: config.sections.content ? "On · selected NPC items will be copied" : "Off · selected NPC items will be ignored",
    otherActions: config.sections.otherActions ? `On · ${Object.keys(plan.otherActions ?? {}).length} optional action profile(s)` : "Off · other action Items will not change"
  };

  for (const section of ["build", "foundation", "attacks", "otherActions"]) {
    const enabled = Boolean(config.sections[section]);
    const panel = root.querySelector(`[data-section-panel='${section}']`);
    const body = root.querySelector(`[data-section-body='${section}']`);
    const badge = root.querySelector(`[data-tab-status='${section}']`);
    panel?.classList.remove("is-section-disabled");
    if(body){body.inert=false;body.removeAttribute("aria-disabled");body.classList.remove("is-planning-only");}
    if (badge) {
      badge.textContent = foundation.config.mode === "audit" && ["build", "foundation"].includes(section) && enabled
        ? "Preview"
        : enabled ? "On" : "Off";
      badge.classList.toggle("is-off", !enabled);
    }
    setText(root, `[data-preview='section-${section}']`, summaries[section]);
  }
  const traitsBadge = root.querySelector("[data-tab-status='traits']");
  if (traitsBadge) {
    const enabled = Boolean(config.sections.boosts || config.sections.content);
    traitsBadge.textContent = enabled ? "On" : "Off";
    traitsBadge.classList.toggle("is-off", !enabled);
  }
  setText(root, "[data-preview='section-boosts']", config.sections.boosts ? `On · ${plan.boosts.selected.filter(entry=>boostSection(entry)==="boosts").length} selected` : "Off · selections retained");
  setText(root, "[data-preview='section-spellcasting']", config.sections.spellcasting ? "On · caster progression and spell traits" : "Off · existing spellcasting retained");
  setText(root, "[data-preview='section-content']", config.sections.content ? "On · selected NPC Items included" : "Off · selected NPC Items ignored");
  setText(root, "[data-preview='section-otherActions']", summaries.otherActions);
  for (const [tab,enabled] of Object.entries({statblock:config.sections.build||config.sections.foundation,traits:config.sections.boosts||config.sections.content,spellcasting:config.sections.spellcasting??config.sections.boosts,combat:config.sections.attacks||config.sections.otherActions})) {
    const button=root.querySelector(`[data-apply-section="${tab}"]`);
    if(button)button.disabled=!enabled;
  }
}

function activateTab(root, name) {
  for (const button of root.querySelectorAll("[data-tab-target]")) {
    const active = button.dataset.tabTarget === name;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  }
  for (const panel of root.querySelectorAll("[data-tab-panel]")) {
    const active = panel.dataset.tabPanel === name;
    panel.classList.toggle("is-active", active);
    panel.hidden = !active;
  }
}

function signed(value) {
  return `${value >= 0 ? "+" : ""}${value}`;
}

function benchmarkStatus(value, target, tolerance, label) {
  const actual = Number(value);
  const expected = Number(target);
  if (!Number.isFinite(actual) || !Number.isFinite(expected) || expected <= 0) return `${label}: unavailable`;
  const delta = actual - expected;
  if (Math.abs(delta) <= tolerance) return `${label}: on benchmark`;
  return `${label}: ${delta > 0 ? "above" : "below"} by ${Math.abs(Math.round(delta * 10) / 10)}`;
}

function buildForgePlan(config, actor) {
  const { newNpc: identity, ...forgeConfig } = config;
  config = forgeConfig;
  const enteredExistingDpr = config.existingDpr;
  const existingEstimate = estimateExistingDpr(actor,new Set((config.combat?.actions??[]).filter(a=>a.kind==="reference").map(a=>a.sourceUuid)));
  config = {
    ...config,
    existingDpr: config.reserveExistingDpr
      ? config.existingDpr === "" ? existingEstimate : config.existingDpr
      : 0
  };
  const actorProfile = getActorCombatProfile(actor);
  const foundation = buildFoundationPlan(config, actorProfile);
  const effectiveProfile = getEffectiveActorProfile(foundation, actorProfile, config.sections);
  const plan = buildDamagePlan({
    ...config,
    foundation: foundation.config
  }, effectiveProfile, foundation.final);
  plan.config.selectedContent = [...(config.selectedContent ?? [])];
  plan.config.npcFields = config.npcFields;
  plan.config.customTraits = normalizeCustomTraits(config.customTraits);
  // Keep the blank/automatic state in client defaults and profiles; the per-actor estimate is exposed separately on the plan.
  plan.config.existingDpr = enteredExistingDpr;
  plan.foundation = foundation;
  plan.identity = identity;
  plan.boosts = selectBoosts(plan.config.boosts, { actor });
  plan.boosts.applied = plan.boosts.selected.filter(entry=>config.sections[boostSection(entry)]);
  plan.boosts.impact = calculateBoostImpact(plan.boosts.applied, { actorProfile, foundation, plan });
  // Progression is advisory. Effective level and slot management are independently editable.
  const caster=plan.boosts.selected.find(entry=>entry.kind==="caster");
  const explicit=foundation.config.castingAbility!=="auto"?foundation.config.castingAbility:null;
  const rawAbility=actor?._source?.system?.attributes?.spellcasting??actor?.system?.attributes?.spellcasting;
  plan.spellcastingAbility=explicit??foundation.casting.ability??(caster||["level","innate"].includes(config.spellcasting?.mode)?(rawAbility||"int"):null);
  plan.spellcastingPreviewAbility=config.sections.spellcasting ? (config.spellcasting?.mode==="none"?"":plan.spellcastingAbility??rawAbility) : rawAbility;

  const removed = new Set(config.applyMode==="replace"?generatedItemsForSections(actor, config.sections).map(item=>item.id):[]);
  plan.retainedPreviewItems = Array.from(actor.items?.values?.()??actor.items??[]).filter(item=>!removed.has(item.id));
  plan.selectedPreviewItems = config.sections.content?compendiumLibraryItems.filter(item=>config.selectedContent?.includes(item.uuid)):[];

  if(config.combat){
    plan.liveSpellSlots=Array.from({length:9},(_,i)=>actor.system?.spells?.["spell"+(i+1)]??{});
    plan.combat=buildCombatPlan(config.combat,plan,{estimateReference:uuid=>{
      const item=referencedItems.get(uuid)??Array.from(actor.items?.values?.()??actor.items??[]).find(i=>i.uuid===uuid||i.getFlag?.(MODULE_ID,"sourceUuid")===uuid);
      if(!item)return null;
      const damage=estimateItemDamage(item,effectiveProfile.abilityMods);
      if(damage===null)return null;
      const activities=Array.from(item.system?.activities?.values?.()??Object.values(item.system?.activities??{}));
      const multiplier=activities.some(a=>a.type==="attack")?.65:activities.some(a=>a.type==="save")?(activities.some(a=>a.damage?.onSave==="half")?.75:.5):1;
      return {damage,multiplier};
    }});
    plan.generatedAchieved=plan.combat.average;plan.achieved=Math.round((plan.generatedAchieved+plan.existingDpr)*2)/2;plan.variance=Math.round((plan.achieved-plan.benchmarkTarget)*2)/2;
    plan.warnings=plan.combat.warnings;
    if(config.spellcasting?.spells?.length&&config.sections.spellcasting){
      const unbudgeted=config.spellcasting.spells.filter(s=>!config.combat.actions.some(a=>a.sourceUuid===s.uuid));
      if(unbudgeted.length)plan.warnings.push("Spells not included in a combat routine are outside the DPR estimate: "+unbudgeted.map(s=>s.name).join(", "));
    }
  }
  return { actorProfile, effectiveProfile, foundation, plan };
}

function abilitySummary(scores) {
  return ABILITIES.map((ability) => `${ability.toUpperCase()} ${scores[ability]}`).join(" · ");
}

function bodySummary(body) {
  const size = ACTOR_SIZES[body.size] ?? "Preserved";
  const speed = body.speed === null ? "speed preserved" : `${body.speed} ft speed`;
  const vision = body.darkvision === null
    ? "vision preserved"
    : body.darkvision > 0 ? `${body.darkvision} ft darkvision` : "no darkvision";
  return `${size} · ${speed} · ${vision}`;
}

function castingSummary(casting) {
  if (!casting.enabled) return "Not a spell-led role";
  const parts = [casting.ability.toUpperCase()];
  if (casting.attackBonus !== null) parts.push(`spell attack ${signed(casting.attackBonus)}`);
  if (casting.saveDc !== null) parts.push(`save DC ${casting.saveDc}`);
  return parts.join(" · ");
}

function updateBoostDetails(root, entries) {
  const list = root.querySelector("[data-preview='boost-details']");
  if (!list) return;
  list.replaceChildren();
  list.hidden = entries.length === 0;
  for (const entry of entries) {
    const item = document.createElement("li");
    const name = document.createElement("strong");
    name.textContent = entry.displayName;
    item.append(name);
    if (entry.summary) {
      const summary = document.createElement("span");
      summary.textContent = entry.description;
      item.append(summary);
    }
    const badges = document.createElement("small");
    badges.className = "mf-boost-badges";
    badges.textContent = `${entry.categoryLabel} · ${entry.powerLabel} power · ${entry.actionLabel} · ${entry.automationLabel} · ${entry.impactLabel}`;
    item.append(badges);
    list.append(item);
  }
}

function updateBoostImpact(root, impact) {
  const list = root.querySelector("[data-preview='boost-impact']");
  if (!list) return;
  list.replaceChildren();
  list.hidden = !impact.rows.length;
  for (const row of impact.rows) {
    const item = document.createElement("div");
    const label = document.createElement("strong");
    const value = document.createElement("span");
    label.textContent = row.key;
    value.textContent = `${row.before} → ${row.after}`;
    item.append(label, value);
    list.append(item);
  }
}

function updatePreview(root, actor) {
  const form = root.querySelector("form") ?? root.closest("form") ?? root;
  const config = parseForgeForm(form);
  const { actorProfile: profile, foundation, plan } = buildForgePlan(config, actor);
  const existingOffense = getExistingOffensiveItems(actor);
  const midiReady = Boolean(game.modules?.get?.("midi-qol")?.active && game.modules?.get?.("dae")?.active);

  setSectionStates(root, config, foundation, plan);
  const hasBurning = config.primary.rider === "burning" || (config.secondaryEnabled && config.secondary.rider === "burning");
  toggle(root, "[data-burning-settings]", hasBurning);
  toggle(root, "[data-burning-budget-note]", hasBurning);
  for (const element of root.querySelectorAll("[data-attacks-only]")) {
    element.hidden = !config.sections.attacks;
  }
  toggle(root, "[data-panel='secondary']", config.secondaryEnabled);
  toggle(root, "[data-field='split']", config.secondaryEnabled && config.secondaryMode === "combined");
  toggle(root, "[data-panel='tertiary']", config.tertiary.enabled);
  toggle(root, "[data-custom='primary']", config.primary.weaponKey === "custom");
  toggle(root, "[data-custom='secondary']", config.secondary.weaponKey === "custom");
  toggle(root, "[data-range-melee='primary']", config.primary.customAction?.startsWith("m"));
  toggle(root, "[data-range-ranged='primary']", config.primary.customAction?.startsWith("r"));
  toggle(root, "[data-range-melee='secondary']", config.secondary.customAction?.startsWith("m"));
  toggle(root, "[data-range-ranged='secondary']", config.secondary.customAction?.startsWith("r"));
  toggle(root, "[data-rider-save='primary']", config.primary.rider !== "none");
  toggle(root, "[data-rider-save='secondary']", config.secondary.rider !== "none");
  toggle(root, "[data-tertiary-dc]", config.tertiary.saveAbility !== "none" && config.saveDcMode === "actor");
  toggle(root, "[data-existing-dpr-field]", config.reserveExistingDpr);
  toggle(root, "[data-foundation-apply]", foundation.config.mode === "apply");

  toggle(root,"[data-ac-custom]",foundation.config.acMode==="custom");
  toggle(root,"[data-ac-equipment]",!["flat","preserve"].includes(foundation.config.acMode));

  setText(root, "[data-preview='baseline']", plan.stats.dpr);
  setText(root, "[data-preview='target']", plan.benchmarkTarget);
  setText(root, "[data-preview='achieved']", plan.achieved);
  setText(root, "[data-preview='existing-dpr']", plan.existingDpr ? `${plan.existingDpr} reserved` : "Not reserved");
  setText(root, "[data-preview='generated-dpr']", plan.generatedAchieved);
  setText(root, "[data-preview='existing-note']", config.reserveExistingDpr
    ? `Estimated at ${plan.existingDpr} DPR and subtracted from the budget. It assumes each offensive item is used once per round; verify multiattack, recharge, and limited-use features.`
    : "Their damage is not included in the generated DPR budget.");
  const existingDprInput = form.elements.namedItem("existingDpr");
  if (existingDprInput) existingDprInput.placeholder = `Auto: ${estimateExistingDpr(actor)}`;
  setText(root, "[data-preview='variance']", `${plan.variance > 0 ? "+" : ""}${plan.variance}`);
  setText(root, "[data-preview='attacks']", config.sections.attacks
    ? `${plan.totalAttacks} (${plan.stats.recommendedAttacks} suggested; ${plan.stats.publishedAttacks} published)`
    : "Main attacks disabled");
  setText(root, "[data-preview='budget-breakdown']", `${plan.weaponBudget} main-action DPR + ${plan.otherActionBudget} optional-action DPR + ${plan.tertiaryAverage} on-hit feature DPR = ${plan.generatedAchieved} generated vs ${plan.target} available target DPR`);
  const accuracy = config.accuracyMode === "cr"
    ? `Flat +${plan.suggestedAttackBonus}`
    : [`Primary ${signed(plan.primary.attackBonus)}`, plan.secondary ? `Secondary ${signed(plan.secondary.attackBonus)}` : null]
      .filter(Boolean).join(" · ");
  const actorDcs = [
    plan.primary.riderSaveDc !== null ? `Primary DC ${plan.primary.riderSaveDc}` : null,
    plan.secondary?.riderSaveDc !== null && plan.secondary?.riderSaveDc !== undefined ? `Secondary DC ${plan.secondary.riderSaveDc}` : null,
    plan.tertiarySaveDc !== null ? `Feature DC ${plan.tertiarySaveDc}` : null
  ].filter(Boolean);
  const saveDc = config.saveDcMode === "cr"
    ? `DC ${plan.suggestedSaveDc}`
    : actorDcs.join(" · ") || "No generated save";
  setText(root, "[data-preview='accuracy']", accuracy);
  setText(root, "[data-preview='save-dc']", saveDc);
  setText(root, "[data-preview='primary']", `${plan.primary.weapon.name}: ${plan.primary.formula} ≈ ${plan.primary.averagePerHit}/hit × ${plan.primary.count}`);
  setText(root, "[data-preview='secondary']", plan.secondary
    ? `${plan.secondary.weapon.name}: ${plan.secondary.formula} ≈ ${plan.secondary.averagePerHit}/hit × ${plan.secondary.count}`
    : "Disabled");
  for (const [key, attack] of [["primary",plan.primary],["secondary",plan.secondary]]) {
    const input=form.elements.namedItem(key+".diceOverride");
    if (input && attack) {input.dataset.recommended=attack.recommendedDice;input.placeholder=String(attack.recommendedDice);}
  }
  setText(root, "[data-preview='routine']", plan.alternative
    ? "Alternative profiles (or): only one profile's round DPR is counted"
    : plan.secondary ? "Combined profiles (and): both profiles count toward round DPR" : "Single attack profile");
  for (const [key, action] of Object.entries(plan.otherActions ?? {})) {
    setText(root, `[data-other-preview='${key}']`, `${action.targetDpr} DPR allocated · ${action.averagePerRound} DPR from current dice`);
    setText(root, `[data-action-dice='${key}']`, `${action.dice}d${action.die}`);
    const diceField = form.elements.namedItem(`otherActions.${key}.diceOverride`);
    if (diceField) {diceField.dataset.recommended=action.recommendedDice; diceField.placeholder=String(action.recommendedDice);}

  }
  for (const details of root.querySelectorAll("[data-other-action]")) {
    const key = details.dataset.otherAction;
    const enabled = Boolean(config.otherActions?.[key]?.enabled);
    const fields = details.querySelector("[data-action-fields]");
    if (fields) { fields.inert = !enabled; fields.setAttribute("aria-disabled", String(!enabled)); }
    const cooldown = config.otherActions?.[key]?.cooldown;
    const resolution = config.otherActions?.[key]?.resolution;
    for (const field of details.querySelectorAll("[data-attack-fields]")) field.hidden = resolution !== "attack";
    for (const field of details.querySelectorAll("[data-targeting-fields]")) field.hidden = resolution === "attack";
    for (const field of details.querySelectorAll("[data-save-fields]")) field.hidden = resolution !== "save";
    const recharge = details.querySelector("[data-recharge-field]");
    const uses = details.querySelector("[data-uses-field]");
    if (recharge) recharge.hidden = cooldown !== "recharge";
    if (uses) uses.hidden = !["shortRest", "longRest"].includes(cooldown);
  }
  setText(root, "[data-preview='tertiary']", config.tertiary.enabled
    ? `${config.tertiary.dice}d${config.tertiary.die} ${config.tertiary.damageType} × ${config.tertiary.usesPerRound} = ${plan.tertiaryAverage} DPR`
    : "Disabled");
  setText(root, "[data-preview='actor-hp']", profile.hp || "—");
  setText(root, "[data-preview='fof-hp']", foundation.final.hp);
  setText(root, "[data-preview='actor-ac']", profile.ac || "—");
  setText(root, "[data-preview='fof-ac']", foundation.final.ac);
  setText(root, "[data-preview='actor-attack']", accuracy);
  setText(root, "[data-preview='fof-attack']", signed(foundation.final.attackBonus));
  setText(root, "[data-preview='actor-dc']", saveDc);
  setText(root, "[data-preview='fof-dc']", `DC ${foundation.final.saveDc}`);
  const actorSectionsEnabled = config.sections.build || config.sections.foundation;
  setText(root, "[data-preview='foundation-mode']", foundation.config.mode === "apply" && actorSectionsEnabled ? "Selected fields enabled" : "Preview only");
  setText(root, "[data-preview='foundation-role']", `${foundation.role.label} · ${foundation.role.description}`);
  setText(root, "[data-preview='foundation-tier']", `${foundation.tier.label} · ${foundation.tier.description}`);
  setText(root, "[data-preview='foundation-species']", foundation.sources.species);
  setText(root, "[data-preview='foundation-source']", `${foundation.sources.baseline} · ${foundation.sources.role} · ${foundation.sources.tier}`);
  setText(root, "[data-preview='foundation-abilities']", abilitySummary(foundation.abilities));
  setText(root, "[data-preview='foundation-casting']", castingSummary(foundation.casting));
  setText(root, "[data-preview='foundation-body']", bodySummary(foundation.body));
  setText(root, "[data-preview='foundation-cr']", `${profile.cr ?? "—"} → ${foundation.stats.cr}`);
  setText(root, "[data-preview='foundation-hp']", `${profile.hp || "—"} → ${foundation.final.hp}`);
  setText(root, "[data-preview='foundation-ac']", `${profile.ac || "—"} → ${foundation.final.ac}`);
  setText(root, "[data-preview='foundation-offense']", `${signed(foundation.final.attackBonus)} / DC ${foundation.final.saveDc} / ${plan.benchmarkTarget} DPR`);
  const hpStatus = benchmarkStatus(profile.hp, foundation.final.hp, Math.max(5, foundation.final.hp * 0.2), "HP");
  const acStatus = benchmarkStatus(profile.ac, foundation.final.ac, 1, "AC");
  const attackStatus = benchmarkStatus(plan.primary.attackBonus, foundation.final.attackBonus, 1, "Attack");
  const generatedDc = plan.primary.riderSaveDc ?? plan.tertiarySaveDc ?? plan.suggestedSaveDc;
  const dcStatus = benchmarkStatus(generatedDc, foundation.final.saveDc, 1, "Save DC");
  setText(root, "[data-preview='hp-delta']", hpStatus);
  setText(root, "[data-preview='ac-delta']", acStatus);
  setText(root, "[data-preview='attack-delta']", attackStatus);
  setText(root, "[data-preview='dc-delta']", dcStatus);
  setText(root, "[data-preview='audit-summary']", `Benchmark check (not a full CR calculation): Defense — ${hpStatus}; ${acStatus}. Offense — ${attackStatus}; ${dcStatus}; total DPR ${plan.achieved} vs ${plan.benchmarkTarget}.`);
  for (const ability of ABILITIES) {
    const suggested = foundation.recommendedAbilities[ability];
    const final = foundation.abilities[ability];
    setText(root, `[data-preview='ability-${ability}-suggested']`, suggested);
    setText(root, `[data-preview='ability-${ability}-final']`, final);
    const input = form.elements.namedItem(`foundation.overrides.abilities.${ability}`);
    if (input) input.placeholder = `Auto: ${suggested}`;
    root.querySelector(`[data-ability='${ability}']`)?.classList
      .toggle("is-overridden", foundation.config.overrides.abilities[ability] !== "");
  }
  const selectedBoostNames = plan.boosts.applied.map((entry) => entry.displayName);
  setText(root, "[data-preview='boosts']", (config.sections.boosts||config.sections.spellcasting)
    ? selectedBoostNames.length ? selectedBoostNames.join(" · ") : "None selected"
    : "Disabled (selections retained)");
  updateBoostDetails(root, plan.boosts.applied);
  updateBoostImpact(root, plan.boosts.impact);

  const varianceCard = root.querySelector("[data-metric='achieved']");
  varianceCard?.classList.toggle("is-warning", Math.abs(plan.variance) > Math.max(2, plan.benchmarkTarget * 0.1));

  const warnings = root.querySelector("[data-preview='warnings']");
  if (warnings) {
    warnings.replaceChildren();
    const previewWarnings = [
      ...(config.sections.build || config.sections.foundation ? foundation.warnings : []),
      ...(config.sections.attacks || config.sections.otherActions ? plan.warnings : []),
      ...(config.sections.boosts || config.sections.spellcasting ? plan.boosts.warnings : [])
    ];
    if (foundation.config.mode === "audit" && (config.sections.build || config.sections.foundation)) {
      previewWarnings.push("Foundation mode is Preview only: actor CR, defenses, abilities, and body data will not be changed, and actor-derived attacks will continue to use the current actor profile.");
    }
    if (config.sections.foundation && foundation.config.mode === "apply" && !foundation.config.manage.abilities && config.accuracyMode === "actor") {
      previewWarnings.push("Ability management is off, so actor-derived attack bonuses may not reach the selected foundation benchmark.");
    }
    if (!config.sections.foundation && config.sections.attacks && config.accuracyMode === "actor") {
      previewWarnings.push("Foundation & Attributes is off, so generated attacks use the actor's current ability scores.");
    }
    if (config.sections.attacks && existingOffense.length) {
      previewWarnings.push(config.reserveExistingDpr
        ? `Existing-item DPR is reserved at ${plan.existingDpr}. The estimate assumes each offensive item is used once per round; review the estimate for multiattack, recharge, or limited-use features.`
        : `${existingOffense.length} existing offensive item(s) are not included in this generated DPR budget.`);
    }
    const hasRider = config.primary.rider !== "none" || (config.secondaryEnabled && config.secondary.rider !== "none");
    if (config.sections.attacks && config.riderAutomation === "midi" && hasRider && !midiReady) {
      previewWarnings.push("Midi-QOL rider automation is selected, but both Midi-QOL and DAE must be active for automatic save chaining and rider effect application.");
    }
    if (config.sections.spellcasting && foundation.config.role === "caster" && !plan.boosts.selected.some((entry) => entry.kind === "caster")) {
      previewWarnings.push("Caster role has no caster-progression boost selected. This is valid, but spellcasting level and spells must then be managed separately.");
    }
    if(config.sections.boosts && config.customTraits?.length && config.accuracyMode === "cr") previewWarnings.push("Flat attack accuracy ignores native attack-bonus modifiers. Use actor-derived accuracy when adding to-hit traits.");
    if(config.sections.boosts && config.customTraits?.length) previewWarnings.push("Custom passive effects preview assumes selected modifiers apply; conditional or externally supplied effects are not simulated. Full effect resolution is performed by D&D5e when the NPC is created.");
    if ((config.sections.boosts || config.sections.spellcasting) && plan.boosts.applied.length) {
      previewWarnings.push("Selected boosts are layered after the FoF foundation. Review shows their stat and action-economy impact separately from the FoF benchmark.");
    }
    if (config.sections.content && !midiReady) {
      const midiItems = compendiumLibraryItems.filter((item) => config.selectedContent.includes(item.uuid) && contentItemRequiresMidi(item));
      if (midiItems.length) previewWarnings.push(`These selected NPC traits use Midi-QOL/DAE effects, which will remain inactive until both modules are enabled: ${midiItems.map((item) => item.name).join(", ")}.`);
    }
    if (config.sections.content) {
      const unbudgetedItems = compendiumLibraryItems.filter((item) => config.selectedContent.includes(item.uuid) && contentItemHasDamage(item));
      if (unbudgetedItems.length) previewWarnings.push(`Selected compendium Items with damage are not included in the shared DPR budget: ${unbudgetedItems.map((item) => item.name).join(", ")}. Use an Other Actions profile when that damage should count against the FoF target.`);
    }
    if (!Object.values(config.sections).some(Boolean)) {
      previewWarnings.push("Every section is off. Enable at least one section before applying.");
    }
    if (!previewWarnings.length) {
      const item = document.createElement("li");
      item.className = "is-good";
      item.textContent = "Damage allocation is close to the selected target.";
      warnings.append(item);
    } else {
      for (const warning of previewWarnings) {
        const item = document.createElement("li");
        item.textContent = warning;
        warnings.append(item);
      }
    }
  }

  updateStatblockView(root, form, config, foundation, plan, name => activateTab(root,name), actor);
  if(plan.combat){
    const c=plan.combat;
    setText(root,"[data-preview='attacks']",c.routines.length+" main option(s)");
    setText(root,"[data-preview='routine']","Main routines: use one option; alternative bonus/reaction/lair/legendary options are not summed.");
    setText(root,"[data-preview='primary']",c.routines.map(r=>r.name+" "+Math.round(r.average*10)/10).join(" · ")||"None");
    setText(root,"[data-preview='secondary']",c.rows.filter(r=>!["action","onhit"].includes(r.category)).map(r=>r.name+" "+r.average).join(" · ")||"None");
    setText(root,"[data-preview='tertiary']",c.rows.filter(r=>r.category==="onhit").map(r=>r.name+" "+r.average).join(" · ")||"None");
    setText(root,"[data-preview='budget-breakdown']",c.average+" estimated generated DPR + "+plan.existingDpr+" reserved = "+plan.achieved+" / "+plan.benchmarkTarget);
    const attackRows=c.rows.filter(r=>r.attack);
    setText(root,"[data-preview='accuracy']",attackRows.map(r=>r.name+" "+signed(config.accuracyMode==="cr"?plan.suggestedAttackBonus:r.attack.attackBonus)).join(" · ")||"No generated attack rolls");
    setText(root,"[data-sheet-expected-dpr]",c.expected+" / round · "+Math.round(c.expected*30)/10+" / 3 rounds");
  }
  updateChangeReview(root,actor,plan);

  return plan;
}

function refreshManagementState(root, actor) {
  const count = getGeneratedItems(actor).length;
  setText(root, "[data-generated-count]", count);
  const undo = root.querySelector("[data-action='undo']");
  const remove = root.querySelector("[data-action='remove']");
  if (undo) undo.disabled = !actor.getFlag(MODULE_ID, "lastOperation");
  if (remove) remove.disabled = count === 0;
}

async function confirmAction({ title, content }) {
  return foundry.applications.api.DialogV2.confirm({
    window: { title },
    content,
    modal: true,
    rejectClose: false
  });
}

function updateContentControls(root, form) {
  const search = String(root.querySelector("[data-content-search]")?.value ?? "").trim().toLowerCase();
  const selectedOnly = Boolean(root.querySelector("[data-content-selected-only]")?.checked);
  const groups = [...root.querySelectorAll("[data-content-group]")];
  for (const group of groups) {
    const spell=group.dataset.sectionPanel==="spellcasting";
    let visible = 0;
    let selected = 0;
    for (const card of group.querySelectorAll("[data-content-entry]")) {
      const checkbox = card.querySelector("input[type='checkbox']");
      if (checkbox?.checked) selected += 1;
      const nameField = card.querySelector("[data-boost-name-field]");
      const nameInput = card.querySelector("[data-boost-name-input]");
      if (nameField) nameField.hidden = true;
      if (nameInput) nameInput.disabled = !checkbox?.checked;
      const matches = spell || !search || card.dataset.search.toLowerCase().includes(search);
      card.hidden = !matches || (!spell && selectedOnly && !checkbox?.checked);
      if (!card.hidden) visible += 1;
    }
    const selectedCategory=root.querySelector("[data-category-tile][aria-pressed='true']")?.dataset.categoryTile;
    group.hidden = visible === 0 || (!spell&&!search&&(selectedCategory ? selectedCategory!==group.dataset.groupId : !selectedOnly));
    const tile=[...root.querySelectorAll("[data-category-tile]")].find(el=>el.dataset.categoryTile===group.dataset.groupId);
    if(tile){
      tile.hidden=visible===0;
      const tally=tile.querySelector("[data-category-count]");if(tally)tally.textContent=selected?selected+"/"+group.dataset.total:group.dataset.total;
    }
    const count = group.querySelector("[data-content-group-count]");
    if (count) count.textContent = selected ? `${selected}/${group.dataset.total} selected` : String(group.dataset.total);
    if (search && visible) group.open = true;
  }
  const spellGroup=root.querySelector("[data-tab-panel='spellcasting']");
  const current=spellGroup?.querySelector("[data-progression-field]:checked")?.value??"";
  for(const btn of root.querySelectorAll("[data-caster-progression]"))btn.setAttribute("aria-pressed",String(btn.dataset.casterProgression===current));
  setText(root, "[data-boost-selected-count]", `${form.querySelectorAll("[data-tab-panel='boosts'] [data-boost-item]:checked").length} selected`);
}

function clearBoostSelects(root, scope="boosts") {
  const controls=root.querySelector(`[data-tab-panel='${scope}']`);
  for (const input of controls?.querySelectorAll("[data-boost-item]")??[]) input.checked = false;
  for (const input of controls?.querySelectorAll("[data-boost-name-input]")??[]) input.value = "";
}

function flattenConfig(value, prefix = "", output = {}) {
  for (const [key, child] of Object.entries(value ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (Array.isArray(child)) {
      output[path] = child;
    } else if (child && typeof child === "object") {
      flattenConfig(child, path, output);
    } else {
      output[path] = child;
    }
  }
  return output;
}

function applyProfileToForm(form, config) {
  const flat = flattenConfig({...config,foundation:normalizeFoundationConfig(config)});
  for (const element of form.elements) {
    if (!element.name) continue;
    let path = element.name;
    if (path.startsWith("boosts.selection.")) path = path.replace("boosts.selection.", "boosts.selections.");
    if (path.startsWith("boosts.name.")) path = path.replace("boosts.name.", "boosts.names.");
    const value = path === "content.items" ? flat.selectedContent :
      path === "sections.traits" ? Boolean(flat["sections.boosts"]||flat["sections.content"]) :
      path === "sections.spellcasting" ? (flat["sections.spellcasting"]??flat["sections.boosts"]??true) :
      path === "sections.statblock" ? Boolean(flat["sections.build"]||flat["sections.foundation"]) :
      path === "sections.combat" ? Boolean(flat["sections.attacks"]||flat["sections.otherActions"]) : flat[path];
    if(element.name === "npcFields.present"){element.checked = config.npcFields !== null; continue;}
    if(element.name.startsWith("npcFields.") && !config.npcFields) continue;
    if (element.name === "combatJson") {element.value=JSON.stringify(migrateCombat(config));continue;}
    if (element.name === "spellcastingJson") {element.value=JSON.stringify(normalizeSpellcasting(config.spellcasting));continue;}
    if (element.name === "customTraits") { element.value = JSON.stringify(config.customTraits ?? []); continue; }
    if (element.multiple && Array.isArray(value)) { for (const option of element.options) option.selected = value.includes(option.value); continue; }
    if (element.type === "checkbox") {
      if (element.name.startsWith("boosts.selection.")) element.checked = String(value ?? "") === element.value;
      else element.checked = Array.isArray(value) ? value.includes(element.value) : Boolean(value);
    } else if (value !== undefined && !Array.isArray(value)) {
      element.value = value ?? "";
    }
  }
  const speciesPicker=form.querySelector("[data-new-species-picker]");
  const speciesField=form.elements.namedItem("newNpc.species");
  const type=form.elements.namedItem("newNpc.creatureType")?.value;
  if(speciesPicker&&speciesField&&speciesField.value){
    if(![...speciesPicker.options].some(o=>o.value===speciesField.value))speciesPicker.add(new Option(speciesField.value,speciesField.value));
    speciesPicker.value=speciesField.value;speciesPicker.disabled=type!=="humanoid";
  }
  form.dataset.loadedProfile = JSON.stringify(config);
  form.dispatchEvent(new Event("mf-profile-loaded"));
}

function updateAutoTraitSummary(root, form) {
  const enabled=form.elements.namedItem("newNpc.addSpeciesTraits")?.checked;
  const species = form.elements.namedItem("newNpc.species")?.value;
  const parent = { drow: "elf", duergar: "dwarf", deepGnome: "gnome" }[species];
  for(const entry of root.querySelectorAll("[data-content-entry]")){
    const automatic=enabled&&entry.dataset.kind==="species-trait"&&entry.dataset.species.split(", ").some(key=>key===species||key===parent);
    entry.dataset.speciesAutomatic=String(!!automatic);
  }
}

const dialogBaselines=new WeakMap();
function snapshotActor(actor){return structuredClone(actor._source??{name:actor.name,img:actor.img,system:actor.system,flags:actor.flags??{}});}
function attachListeners(_event, dialog, actor) {
  const root = dialog.element;
  const form = dialog.form ?? root.querySelector("form");
  if (!form) return;
  dialogBaselines.set(form,snapshotActor(actor));
  const drafts=()=>{
    const c=parseForgeForm(form), boostEntries=Object.entries(c.boosts.selections??{});
    const spellGroups=new Set(getBoostCatalog().groups.filter(g=>g.options.some(o=>boostSection(o)==="spellcasting")).map(g=>g.id));
    const pick=spell=>Object.fromEntries(boostEntries.filter(([k])=>spellGroups.has(k)===spell));
    return {statblock:JSON.stringify({cr:c.cr,foundation:{...c.foundation,castingAbility:undefined},npcFields:c.npcFields,identity:c.newNpc}),traits:JSON.stringify({selections:pick(false),names:c.boosts.names,content:c.selectedContent,custom:c.customTraits.filter(t=>customTraitSection(t)==="boosts")}),spellcasting:JSON.stringify({selections:pick(true),castingAbility:c.foundation.castingAbility,spellcasting:c.spellcasting,custom:c.customTraits.filter(t=>customTraitSection(t)==="spellcasting")}),combat:JSON.stringify({combat:c.combat,accuracyMode:c.accuracyMode,saveDcMode:c.saveDcMode,roleModifier:c.roleModifier,reserveExistingDpr:c.reserveExistingDpr,existingDpr:c.existingDpr,riderAutomation:c.riderAutomation,burningDamage:c.burningDamage})};
  };
  const savedDrafts=drafts();
  const refreshDirty=()=>{const current=drafts();for(const [tab,value] of Object.entries(current)){const target=root.querySelector('[data-tab-target="'+(tab==="traits"?"boosts":tab)+'"]');target?.classList.toggle("mf-tab-dirty",value!==savedDrafts[tab]);}const notice=root.querySelector("[data-statblock-dirty]");if(notice)notice.hidden=current.statblock===savedDrafts.statblock;};
  form.addEventListener("mf-sections-saved",e=>{const current=drafts();for(const tab of e.detail)savedDrafts[tab]=current[tab];refreshDirty();});
  let actionControls;
  const preview=()=>{
    updateContentControls(root,form);updateAutoTraitSummary(root,form);
    const plan=updatePreview(root,actor);
    actionControls?.render(plan);
    refreshDirty();
  };
  installStatblockControls(root,form,{preview,activate:name=>activateTab(root,name),readConfig:()=>parseForgeForm(form)});
  actionControls=installActionControls(root,form,{preview,library:()=>compendiumLibraryItems,actorItems:()=>Array.from(actor.items?.values?.()??actor.items??[]),onItem:item=>referencedItems.set(item.uuid,item)});
  // Hydrate references restored from profiles or earlier drafts even when a pack is not linked.
  const hydrate=async()=>{const c=parseForgeForm(form);for(const uuid of [...(c.combat?.actions??[]).map(a=>a.sourceUuid),...(c.spellcasting?.spells??[]).map(s=>s.uuid)].filter(Boolean))if(!referencedItems.has(uuid)){try{const item=await fromUuid(uuid);if(item)referencedItems.set(uuid,item);}catch{}}preview();};
  hydrate();form.addEventListener("mf-profile-loaded",hydrate);
  const speciesPicker=root.querySelector("[data-new-species-picker]");
  if(speciesPicker)speciesPicker.disabled=form.elements.namedItem("newNpc.creatureType")?.value!=="humanoid";

  for (const button of root.querySelectorAll("[data-apply-section]")) {
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      const section = button.dataset.applySection;
      button.disabled = true;
      try {
        const result = await applyForgeSelection(form, actor, section);
        ui.notifications.info(`Monster Forge applied this tab to ${actor.name}: ${result.created.length} added, ${result.updated??0} updated, ${result.replaced} removed.`);
        refreshManagementState(root,actor);preview();
      } catch (error) {
        console.error(`${MODULE_ID} | Failed to apply ${section}.`, error);
        ui.notifications.error(`Monster Forge: ${error.message}`);
      } finally {
        button.disabled = false;
      }
    });
  }

  const profileSelect = root.querySelector("[data-profile-select]");
  profileSelect?.addEventListener("change", () => {
    const profile = (game.settings.get(MODULE_ID, "profiles") ?? []).find((entry) => entry.id === profileSelect.value);
    if (!profile) return;
    applyProfileToForm(form, profile.config);
    const nameInput = root.querySelector("[data-profile-name]");
    if (nameInput) nameInput.value = profile.name;
    preview();
  });

  root.querySelector("[data-action='save-profile']")?.addEventListener("click", async () => {
    const nameInput = root.querySelector("[data-profile-name]");
    const name = String(nameInput?.value ?? "").trim().slice(0, 60);
    if (!name) {
      ui.notifications.warn("Enter a name for this build profile first.");
      nameInput?.focus();
      return;
    }
    const profiles = [...(game.settings.get(MODULE_ID, "profiles") ?? [])];
    const existing = profiles.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
    const profile = { id: existing?.id ?? foundry.utils.randomID(), name, config: parseForgeForm(form) };
    const next = existing
      ? profiles.map((entry) => entry.id === existing.id ? profile : entry)
      : [...profiles, profile];
    await game.settings.set(MODULE_ID, "profiles", next);
    ui.notifications.info(`Monster Forge profile “${name}” saved.`);
    if (profileSelect && !profileSelect.querySelector(`option[value="${CSS.escape(profile.id)}"]`)) {
      profileSelect.add(new Option(name, profile.id));
    }
    if (profileSelect) profileSelect.value = profile.id;
  });

  root.querySelector("[data-action='delete-profile']")?.addEventListener("click", async () => {
    const id = profileSelect?.value;
    if (!id) return;
    const profiles = [...(game.settings.get(MODULE_ID, "profiles") ?? [])];
    const profile = profiles.find((entry) => entry.id === id);
    if (!profile) return;
    const confirmed = await confirmAction({
      title: "Delete build profile",
      content: `<p>Delete the saved profile <strong>${escapeHtml(profile.name)}</strong>?</p>`
    });
    if (!confirmed) return;
    await game.settings.set(MODULE_ID, "profiles", profiles.filter((entry) => entry.id !== id));
    profileSelect.querySelector(`option[value="${CSS.escape(id)}"]`)?.remove();
    profileSelect.value = "";
  });

  for(const tile of root.querySelectorAll("[data-category-tile]"))tile.addEventListener("click",()=>{
    const was=tile.getAttribute("aria-pressed")==="true";
    for(const peer of root.querySelectorAll("[data-category-tile]"))peer.setAttribute("aria-pressed",String(peer===tile&&!was));
    const search=root.querySelector("[data-content-search]");if(search)search.value="";
    preview();
  });
  for(const tile of root.querySelectorAll("[data-caster-progression]"))tile.addEventListener("click",()=>{
    for(const input of root.querySelectorAll("[data-progression-field]"))input.checked=input.value===tile.dataset.casterProgression;
    preview();
  });
  root.querySelector("[data-content-search]")?.addEventListener("input", preview);
  root.querySelector("[data-content-selected-only]")?.addEventListener("change", preview);
  root.querySelector("[data-action='save-gm-setup']")?.addEventListener("click", async () => {
    if (!game.user?.isGM) return;
    const ids = selectedContentPackIds(form);
    const invalid = ids.find((id) => game.packs.get(id)?.documentName !== "Item");
    if (invalid) {
      ui.notifications.error(`Monster Forge can only link Item compendiums. “${invalid}” is unavailable or is not an Item pack.`);
      return;
    }
    await game.settings.set(MODULE_ID, "contentPacks", ids.join(","));
    await game.settings.set(MODULE_ID, "defaultSpeciesTraits", Boolean(form.elements.namedItem("gm.defaultSpeciesTraits")?.checked));
    ui.notifications.info("Monster Forge GM setup saved. Close and reopen the Forge to load the updated compendium library.");
  });
  const syncRecommendation = () => {
    const recommended = applyRecommendedAttacks(parseForgeForm(form));
    const primaryCount = form.elements.namedItem("primary.count");
    const secondaryCount = form.elements.namedItem("secondary.count");
    if (primaryCount) primaryCount.value = recommended.primary.count;
    if (secondaryCount) secondaryCount.value = recommended.secondary.count;
  };

  form.addEventListener("input", (event) => {
    if (["primary.count", "secondary.count"].includes(event.target?.name)) {
      const follow = form.elements.namedItem("followCrAttacks");
      if (follow) follow.checked = false;
    }
    preview();
  });
  form.addEventListener("change", (event) => {
    if (event.target?.matches?.("[data-boost-item]") && event.target.checked) {
      const groupName = event.target.name;
      for (const sibling of form.querySelectorAll(`input[name="${CSS.escape(groupName)}"][data-boost-item]`)) {
        if (sibling !== event.target) sibling.checked = false;
      }
    }
    if (event.target?.name === "newNpc.creatureType") {
      const type = event.target.value;
      const speciesPicker = root.querySelector("[data-new-species-picker]");
      const speciesField = form.elements.namedItem("newNpc.species");
      const foundationSpecies = form.elements.namedItem("foundation.species");
      const locked = type !== "humanoid";
      if (speciesPicker) {
        if (locked) {
          if (!speciesPicker.disabled && speciesPicker.value) speciesPicker.dataset.lastHumanoid = speciesPicker.value;
          let typeOption = [...speciesPicker.options].find((option) => option.value === type);
          if (!typeOption) {
            typeOption = new Option(getSpeciesProfiles()[type]?.label ?? type[0].toUpperCase() + type.slice(1), type);
            typeOption.dataset.creatureType = "true";
            speciesPicker.add(typeOption);
          }
          speciesPicker.value = type;
          speciesPicker.disabled = true;
        } else {
          speciesPicker.querySelector("option[data-creature-type='true']")?.remove();
          speciesPicker.disabled = false;
          const previousSpecies = speciesPicker.dataset.lastHumanoid;
          speciesPicker.value = [...speciesPicker.options].some((option) => option.value === previousSpecies) ? previousSpecies : "human";
        }
      }
      if (speciesField) speciesField.value = locked ? type : (speciesPicker?.value ?? "human");
      if (foundationSpecies && speciesField) {
        foundationSpecies.value = speciesField.value;
        foundationSpecies.disabled = locked;
      }
      updateAutoTraitSummary(root, form);
    }
    if (event.target?.matches?.("[data-new-species-picker]")) {
      const speciesField = form.elements.namedItem("newNpc.species");
      const foundationSpecies = form.elements.namedItem("foundation.species");
      event.target.dataset.lastHumanoid = event.target.value;
      if (speciesField) speciesField.value = event.target.value;
      if (foundationSpecies) {
        foundationSpecies.value = event.target.value;
        foundationSpecies.disabled = false;
      }
    }
    if (event.target?.name === "foundation.species" && form.elements.namedItem("newNpc.creatureType")?.value !== "humanoid") {
      event.target.value = form.elements.namedItem("newNpc.creatureType").value;
    }
    const follow = form.elements.namedItem("followCrAttacks");
    const shouldSync = follow?.checked && ["cr", "secondaryEnabled", "secondaryMode", "splitPrimary", "followCrAttacks"].includes(event.target?.name);
    if (shouldSync) syncRecommendation();
    if(event.target?.name==="cr"&&form.elements.namedItem("combatJson")){
      const c=normalizeCombat(form.elements.namedItem("combatJson").value);
      if(c.followCount){for(const r of new Set(c.actions.filter(a=>a.category==="action"&&a.routine).map(a=>a.routine))){const main=c.actions.filter(a=>a.category==="action"&&a.routine===r);if(main.every(a=>a.kind==="attack")){const total=Math.max(getCrStats(event.target.value).recommendedAttacks,main.length);main.forEach((a,i)=>a.count=1+Math.floor((total-main.length)/main.length)+(i<(total-main.length)%main.length?1:0));}}form.elements.namedItem("combatJson").value=JSON.stringify(c);}
    }
    preview();
  });

  for(const control of root.querySelectorAll("[data-action='recommend-boosts']"))control.addEventListener("click", () => {
    const scope=control.dataset.boostScope??"boosts";
    clearBoostSelects(root,scope);
    const recommended = recommendBoosts({
      role: form.elements.namedItem("foundation.role")?.value,
      tier: form.elements.namedItem("foundation.tier")?.value
    });
    for (const input of root.querySelectorAll(`[data-tab-panel='${scope}'] [data-boost-item]`)) input.checked = recommended.includes(input.value);
    preview();
  });

  for(const control of root.querySelectorAll("[data-action='clear-boosts']"))control.addEventListener("click", async () => {
    clearBoostSelects(root,control.dataset.boostScope??"boosts");
    preview();

  });

  for (const button of root.querySelectorAll("[data-tab-target]")) {
    button.addEventListener("click", () => activateTab(root, button.dataset.tabTarget));
    button.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const buttons = [...root.querySelectorAll("[data-tab-target]")];
      const current = buttons.indexOf(button);
      const next = event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : (current + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
      event.preventDefault();
      activateTab(root, buttons[next].dataset.tabTarget);
      buttons[next].focus();
    });
  }

  root.querySelector("[data-action='recommend-attacks']")?.addEventListener("click", () => {
    syncRecommendation();
    preview();
  });

  root.querySelector("[data-action='undo']")?.addEventListener("click", async () => {
    const confirmed = await confirmAction({
      title: "Undo Monster Forge",
      content: `<p>Undo the last Monster Forge operation on <strong>${escapeHtml(actor.name)}</strong>?</p>`
    });
    if (!confirmed) return;
    try {
      const result = await undoLastOperation(actor);
      dialogBaselines.set(form,snapshotActor(actor));
      if (result.undone) {
        const actorText = result.actorRestored ? " Actor foundation stats were restored." : "";
        ui.notifications.info(`Monster Forge: removed ${result.removed} and restored ${result.restored} item(s).${actorText}`);
      }
      else ui.notifications.warn(result.reason);
      refreshManagementState(root, actor);
      preview();
    } catch (error) {
      console.error(`${MODULE_ID} | Failed to undo the last operation.`, error);
      ui.notifications.error(`Monster Forge: ${error.message}`);
    }
  });

  root.querySelector("[data-action='remove']")?.addEventListener("click", async () => {
    const count = getGeneratedItems(actor).length;
    const confirmed = await confirmAction({
      title: "Remove Generated Items",
      content: `<p>Remove ${count} Monster Forge item(s) from <strong>${escapeHtml(actor.name)}</strong>? Other actor items will not be touched, and this can be undone once.</p>`
    });
    if (!confirmed) return;
    try {
      const result = await removeGeneratedItems(actor);
      ui.notifications.info(`Monster Forge: removed ${result.removed} generated item(s).`);
      refreshManagementState(root, actor);
    } catch (error) {
      console.error(`${MODULE_ID} | Failed to remove generated items.`, error);
      ui.notifications.error(`Monster Forge: ${error.message}`);
    }
  });

  const initialTab = root.querySelector("[data-tab-target].is-active")?.dataset.tabTarget ?? "statblock";
  activateTab(root, initialTab);
  preview();
}

async function applyForgeSelection(form, actor, onlySection = null) {
  const parsed = parseForgeForm(form);
  let applySections = parsed.sections;
  if (onlySection) {
    const tabSections = {statblock:["build","foundation"],traits:["boosts","content"],spellcasting:["spellcasting"],combat:["attacks","otherActions"]}[onlySection]??[onlySection];
    if(!tabSections.some(key=>parsed.sections[key]))throw new Error("Turn on this tab before applying it.");
    applySections=Object.fromEntries(Object.keys(DEFAULTS.sections).map(key=>[key,tabSections.includes(key)&&parsed.sections[key]]));
  }
  // A scoped Combat apply uses actual actor statistics unless Statblock is being applied too.
  const {plan}=buildForgePlan({...parsed,sections:applySections},actor);
  plan.config.sections=parsed.sections;
  plan.contentItems=applySections.content?await resolveSelectedContent(parsed.selectedContent):[];
  await resolveActionAndSpellItems(plan,actor,applySections);
  plan.openActorSource=dialogBaselines.get(form);
  const result=await applyPlan(actor, plan, { sections: applySections });
  dialogBaselines.set(form,snapshotActor(actor));
  await game.settings.set(MODULE_ID, "defaults", clientDefaultsFrom(actor.getFlag(MODULE_ID,"forgeConfig")??plan.config));
  form.dispatchEvent(new CustomEvent("mf-sections-saved",{detail:[...(applySections.build||applySections.foundation?["statblock"]:[]),...(applySections.boosts||applySections.content?["traits"]:[]),...(applySections.spellcasting?["spellcasting"]:[]),...(applySections.attacks||applySections.otherActions?["combat"]:[])]}));
  return result;
}

/** Preserve explicit edits made on an NPC sheet since it was last forged. */
export function reconcileLiveFoundation(actor, config) {
  const source = actor._source?.system ?? actor.system ?? {};
  const previous = actor.getFlag?.(MODULE_ID,"foundation");
  const overrides = config.foundation.overrides;
  const record = (key,value,prior) => {
    if (value !== null && value !== "" && value !== undefined && Number.isFinite(Number(value)) && (prior == null || Number(value) !== Number(prior))) overrides[key] = Number(value);
  };
  record("hp",source.attributes?.hp?.max,previous?.final?.hp);
  if(config.foundation.acMode==="natural")record("ac",source.attributes?.ac?.flat,previous?.final?.ac);
  else if(config.foundation.acMode==="flat")record("ac",source.attributes?.ac?.override ?? (previous ? null : actor.system?.attributes?.ac?.value),previous?.final?.ac);
  record("speed",source.attributes?.movement?.speeds?.walk,previous?.body?.speed);
  record("darkvision",source.attributes?.senses?.ranges?.darkvision,previous?.body?.darkvision);
  if (source.traits?.size && source.traits.size !== previous?.body?.size) overrides.size=source.traits.size;
  for(const key of ABILITIES){
    const value=source.abilities?.[key]?.value;
    if(Number.isFinite(Number(value)) && Number(value)!==Number(previous?.abilities?.[key])) overrides.abilities[key]=Number(value);
  }
  config.foundation = normalizeFoundationConfig(config);
}

export async function openForge(targetActor = null) {
  try {
    if (game.system.id !== "dnd5e" || !/^6[.]/.test(game.system.version) || (game.release?.generation && game.release.generation !== 14)) throw new Error("Monster Forge 2 requires Foundry V14 and D&D5e 6.x.");
    let actor = targetActor;
    if (!actor) {
      const controlled = canvas?.tokens?.controlled?.map((token) => token.actor).filter(Boolean) ?? [];
      if (controlled.length > 1) throw new Error("Select one NPC token, or clear the selection to create a new creature.");
      if (!controlled.length) return createNpcFromScratch();
      actor = controlled[0];
    }
    await refreshCompendiumLibrary();
    if (actor.type !== "npc") throw new Error(`${actor.name} is not an NPC actor.`);
    if (!actor.isOwner) throw new Error(`You do not have permission to edit ${actor.name}.`);

    const saved = await getSavedDefaults();
    const actorForgeConfig = actor.getFlag(MODULE_ID, "forgeConfig");
    const actorFoundation = actor.getFlag(MODULE_ID, "foundation")?.config;
    const importedSpecies = generatorSpecies(actor);
    const identitySpecies = actor.flags?.[MODULE_ID]?.identity?.species
      ?? actor.system?.details?.type?.subtype;
    const actorSpeciesKey = identitySpecies && getSpeciesProfiles()[String(identitySpecies).replaceAll(" ", "").toLowerCase()]
      ? String(identitySpecies).replaceAll(" ", "").toLowerCase()
      : importedSpecies?.key;
    const rememberedFoundation = actorFoundation
      ? { ...(saved.foundation ?? {}), ...actorFoundation }
      : actorSpeciesKey
        ? { ...(saved.foundation ?? {}), species: actorSpeciesKey }
        : saved.foundation;
    const remembered = actorForgeConfig
      ? { ...saved, ...actorForgeConfig, foundation: { ...(saved.foundation ?? {}), ...(actorForgeConfig.foundation ?? {}) } }
      : rememberedFoundation
        ? { ...saved, foundation: rememberedFoundation }
        : saved;
    let config = mergeDefaults(remembered, actorCr(actor));
    config.foundation = normalizeFoundationConfig(config);
    if (!actorForgeConfig && !actorFoundation) {
      config.foundation.overrides=structuredClone(DEFAULTS.foundation.overrides);
      config.customTraits=[];
      config.selectedContent=[];
    }
    const rawAc=(actor._source?.system??actor.system)?.attributes?.ac;
    if(rawAc && ("calcs" in rawAc || "override" in rawAc)) {
      config.foundation.acMode=nativeAcMode(rawAc);
      if(config.foundation.acMode==="custom")config.foundation.acFormula=rawAc.formulas[0].formula;
      else if(config.foundation.acMode==="preserve"){config.foundation.acFormula="";config.foundation.manage.ac=false;}
    }
    config.foundation.hpFormula=(actor._source?.system??actor.system)?.attributes?.hp?.formula??"";
    config.foundation.acEquipment={armor:"",shield:""};
    reconcileLiveFoundation(actor, config);
    const existingSpellAbility=actor._source?.system?.attributes?.spellcasting??actor.system?.attributes?.spellcasting;
    if(["int","wis","cha"].includes(existingSpellAbility))config.foundation.castingAbility=existingSpellAbility;
    // Existing generated boosts are a migration aid for actors forged before
    // Monster Forge remembered client selections. Once the setting contains
    // an explicit selection map (including an empty one), the user's saved
    // choice is authoritative and clearing boosts must stay cleared.
    if (!Object.hasOwn(actorForgeConfig?.boosts ?? saved.boosts ?? {}, "selections")) {
      config.boosts = restoreBoostConfig(actor, config.boosts);
    }
    if (!actorForgeConfig && config.followCrAttacks) config = applyRecommendedAttacks(config, config.cr);
    config.combat=migrateCombat(config);
    config.spellcasting=readSpellcasting(actor,actorForgeConfig?.spellcasting);
    // Pre-2.4 spells imported through Traits are adopted by the Spellcasting
    // tab without duplicating the actor's previously generated spell Item.
    const retainedContent=[];
    for(const uuid of config.selectedContent??[]){
      try{const item=await fromUuid(uuid);
        if(item?.type==="spell"){if(!config.spellcasting.spells.some(s=>s.uuid===uuid))config.spellcasting.spells.push({uuid,name:item.name,level:item.system.level,method:"preserve",uses:1,recovery:"lr",recharge:""});continue;}
      }catch{}
      retainedContent.push(uuid);
    }
    config.selectedContent=retainedContent;

    const context = await buildContext(actor, config);
    const render = foundry.applications.handlebars?.renderTemplate ?? globalThis.renderTemplate;
    const content = await render(`modules/${MODULE_ID}/templates/forge-dialog.hbs`, context);

    return foundry.applications.api.DialogV2.wait({
      id: `${MODULE_ID}-dialog`,
      classes: ["monster-forge-app"],
      window: { title: `${MODULE_TITLE}: ${actor.name}`, icon: "fa-solid fa-hammer" },
      position: { width: 1040, height: "auto" },
      content,
      rejectClose: false,
      render: (event, dialog) => attachListeners(event, dialog, actor),
      buttons: [
        {
          action: "apply-selected",
          label: "Apply selected tabs",
          icon: "fa-solid fa-check",
          default: true,
          callback: async (_event, button) => {
            try {
              const result = await applyForgeSelection(button.form, actor);
              const actions = [];
              if (result.updated) actions.push("updated "+result.updated+" existing Item(s)");
              if (result.created.length) actions.push(`added ${result.created.length} Item(s)`);
              if (result.actorUpdated) actions.push("updated enabled actor fields");
              if (result.replaced) actions.push(`replaced ${result.replaced} generated Item(s)`);
              ui.notifications.info(`Monster Forge applied ${actions.join(" and ") || "the selected tab settings"} to ${actor.name}.`);
              return false;
            } catch (error) {
              console.error(`${MODULE_ID} | Failed to apply selected tabs.`, error);
              ui.notifications.error(`Monster Forge: ${error.message}`);
              return false;
            }
          }
        },
        { action: "close", label: "Cancel", icon: "fa-solid fa-xmark" }
      ]
    });
  } catch (error) {
    console.error(`${MODULE_ID} | ${error.message}`, error);
    ui.notifications.warn(error.message);
    return null;
  }
}

function emptyNpcDraft(name = "New Creature") {
  return {
    name,
    type: "npc",
    isOwner: true,
    items: [],
    system: {
      details: { cr: 0 },
      attributes: { hp: { value: 1, max: 1 }, ac: { value: 10 }, movement: { walk: 30 }, senses: { darkvision: 0 }, prof: 2 },
      abilities: Object.fromEntries(ABILITIES.map((ability) => [ability, { value: 10, mod: 0 }])),
      traits: { size: "med" }
    },
    flags: {},
    getFlag: () => null
  };
}

async function getSavedDefaults() {
  const saved = { ...(game.settings.get(MODULE_ID, "defaults") ?? {}) };
  if (!game.settings.get(MODULE_ID, "foundationDefaultsV19")) {
    // Earlier versions defaulted to actor-derived attack/DC math, which could
    // force high suggested ability scores at upper CRs. Preserve every other
    // saved preference while adopting the less prescriptive 1.9 defaults.
    saved.accuracyMode = "cr";
    saved.saveDcMode = "cr";
    await game.settings.set(MODULE_ID, "defaults", saved);
    await game.settings.set(MODULE_ID, "foundationDefaultsV19", true);
  }
  if (!game.settings.get(MODULE_ID, "foundationDefaultsV20")) {
    // The previous UI could leave an enabled Foundation section with all of
    // its individual fields off. Give existing installations the same useful
    // starting point as new installs; later user choices are preserved.
    saved.foundation = { ...(saved.foundation ?? {}), manage: {
      ...(saved.foundation?.manage ?? {}), hp: true, ac: true, abilities: true, body: true
    } };
    saved.primary = { ...(saved.primary ?? {}), name: "" };
    saved.secondary = { ...(saved.secondary ?? {}), name: "" };
    await game.settings.set(MODULE_ID, "defaults", saved);
    await game.settings.set(MODULE_ID, "foundationDefaultsV20", true);
  }
  return saved;
}

function clientDefaultsFrom(config) {
  const defaults = structuredClone(config);
  // Content picks belong to the current NPC, not to every later forge session.
  delete defaults.selectedContent;
  delete defaults.customTraits;
  delete defaults.npcFields;
  delete defaults.combat;delete defaults.spellcasting;delete defaults.boosts;delete defaults.overwriteEdited;
  // Optional attack renames belong to the current forge session or an
  // explicitly saved profile, not the global client defaults.
  if (defaults.primary) defaults.primary.name = "";
  if (defaults.secondary) defaults.secondary.name = "";
  return defaults;
}

/** Open the builder without requiring a selected or pre-existing NPC. */
export async function createNpcFromScratch() {
  try {
    if (game.system.id !== "dnd5e" || !/^6[.]/.test(game.system.version) || (game.release?.generation && game.release.generation !== 14)) throw new Error("Monster Forge 2 requires Foundry V14 and D&D5e 6.x.");
    await refreshCompendiumLibrary();
    const saved = await getSavedDefaults();
    let config = mergeDefaults(saved, "0");
    config.foundation = normalizeFoundationConfig(config);
    config.foundation.species = "human";
    config.foundation.overrides = structuredClone(DEFAULTS.foundation.overrides);
    config.foundation.manage = {...DEFAULTS.foundation.manage,size:true,movement:true,senses:true};
    config.foundation.hpMode = "value";
    config.foundation.hpPolicy = "full";
    config.foundation.hpFormula = "";
    config.foundation.acMode = "flat";
    config.foundation.acFormula = "";
    config.foundation.acEquipment = {armor:"",shield:""};
    config.sections = {...DEFAULTS.sections};
    config.customTraits = [];
    config.selectedContent = [];
    config.primary.diceOverride = "";
    config.secondary.diceOverride = "";
    for (const action of Object.values(config.otherActions ?? {})) action.diceOverride = "";
    config.accuracyMode = "actor";
    config.saveDcMode = "actor";
    config = applyRecommendedAttacks(config, config.cr);
    config.combat=migrateCombat({...config,combat:undefined});config.spellcasting=normalizeSpellcasting({mode:"preserve",level:1});
    const draft = emptyNpcDraft();
    const context = await buildContext(draft, config, true);
    context.identity.name = "New Creature";
    context.identity.creatureType = "humanoid";
    context.identity.species = "human";
    context.identity.img = "";
    context.identity.addSpeciesTraits = Boolean(game.settings.get(MODULE_ID, "defaultSpeciesTraits"));
    const render = foundry.applications.handlebars?.renderTemplate ?? globalThis.renderTemplate;
    const content = await render(`modules/${MODULE_ID}/templates/forge-dialog.hbs`, context);

    return foundry.applications.api.DialogV2.wait({
      id: `${MODULE_ID}-create-dialog`,
      classes: ["monster-forge-app"],
      window: { title: `${MODULE_TITLE}: New NPC`, icon: "fa-solid fa-hammer" },
      position: { width: 1040, height: "auto" },
      content,
      rejectClose: false,
      render: (_event, dialog) => attachListeners(_event, dialog, draft),
      buttons: [
        {
          action: "create",
          label: "Create & Forge NPC",
          icon: "fa-solid fa-hammer",
          default: true,
          callback: async (_event, button) => {
            let created = null;
            try {
              const parsed = parseForgeForm(button.form);
              const creatureType = parsed.newNpc.creatureType;
              parsed.newNpc.species = creatureType === "humanoid" ? parsed.newNpc.species : creatureType;
              parsed.foundation.species = parsed.newNpc.species;
              const image = parsed.newNpc.img.trim();
              const speciesProfile = getSpeciesProfiles()[parsed.newNpc.species];
              const actorData = {
                name: parsed.newNpc.name,
                type: "npc",
                img: image || "icons/svg/mystery-man.svg",
                system: {
                  details: { cr: 0, type: { value: creatureType, subtype: parsed.newNpc.species } },
                  traits: { size: speciesProfile?.size ?? "med" },
                  attributes: {
                    movement: { speeds: { walk: String(speciesProfile?.speed ?? 30) } },
                    senses: { ranges: { darkvision: speciesProfile?.darkvision ?? 0 } }
                  }
                }
              };
              created = await Actor.create(actorData);
              if (!created) throw new Error("Foundry did not create the NPC actor.");
              const { plan } = buildForgePlan(parsed, created);
              const manualItems = parsed.sections.content ? await resolveSelectedContent(parsed.selectedContent) : [];
              const speciesItems = parsed.sections.content && parsed.newNpc.addSpeciesTraits
                ? await loadSpeciesTraitItems(parsed.newNpc.species)
                : [];
              const seen = new Set(manualItems.map((item) => item.flags?.[MODULE_ID]?.sourceUuid));
              plan.contentItems = [...manualItems, ...speciesItems.filter((item) => !seen.has(item.flags?.[MODULE_ID]?.sourceUuid))];
              if(parsed.sections.content)plan.config.selectedContent = [...new Set(plan.contentItems.map(item=>item.flags?.[MODULE_ID]?.sourceUuid).filter(Boolean))];
              await resolveActionAndSpellItems(plan,created,parsed.sections);
              await applyPlan(created, plan);
              await created.setFlag(MODULE_ID, "identity", {
                creatureType,
                species: parsed.newNpc.species,
                addSpeciesTraits: parsed.newNpc.addSpeciesTraits
              });
              ui.notifications.info(`Monster Forge created ${created.name}.`);
              created.sheet?.render(true);
              return true;
            } catch (error) {
              if (created) await created.delete().catch(() => {});
              console.error(`${MODULE_ID} | Failed to create a new NPC.`, error);
              ui.notifications.error(`Monster Forge: ${error.message}`);
              return false;
            }
          }
        },
        { action: "close", label: "Cancel", icon: "fa-solid fa-xmark" }
      ]
    });
  } catch (error) {
    console.error(`${MODULE_ID} | ${error.message}`, error);
    ui.notifications.warn(error.message);
    return null;
  }
}

function configuredContentPacks() {
  const packIds = ["monster-forge.npc-content"];
  const configured = String(game.settings.get(MODULE_ID, "contentPacks") ?? "")
    .split(",").map((id) => id.trim()).filter(Boolean);
  packIds.push(...configured);
  return [...new Set(packIds)];
}

function selectedContentPackIds(form) {
  return [...form.querySelectorAll("input[name='gm.contentPack']:checked")]
    .map((input) => input.value)
    .filter((id) => id && id !== "monster-forge.npc-content");
}

function plainDescription(item) {
  const html = String(item.system?.description?.value ?? "");
  const holder = document.createElement("div");
  holder.innerHTML = html;
  return holder.textContent?.trim().replace(/\s+/g, " ") ?? "";
}

function getAvailableContent(boostConfig = {}, recommendedBoosts = [], selectedContent = []) {
  const entries = [];
  for (const item of compendiumLibraryItems) {
    const library = item.getFlag(MODULE_ID, "library");
    if (!library || library.template || !["action", "trait", "species-trait", "boost"].includes(library.kind)) continue;
    const isBoost = library.kind === "boost";
    const boost = library.boost ?? {};
    if (isBoost && (!boost.id || !library.group)) continue;
    const species = [].concat(library.species ?? []).join(", ") || "Any";
    const category = isBoost
      ? String(library.categoryLabel ?? library.category ?? "Boosts")
      : library.kind === "species-trait"
        ? "Species Traits"
        : String(library.categoryLabel ?? library.category ?? (library.kind === "action" ? "Actions" : "Traits"));
    const groupKey = isBoost
      ? `boost-${library.category}`
      : library.kind === "species-trait"
        ? "species-traits"
        : `${library.kind}-${library.category ?? library.kind}`;
    const groupLabel = isBoost
      ? category
      : library.kind === "species-trait"
        ? "Species Traits"
        : category;
    const boostGroup = String(library.group ?? boost.groupId ?? "");
    const boostId = String(boost.id ?? "");
    entries.push({
      uuid: item.uuid,
      name: item.name,
      kindKey: library.kind,
      kind: isBoost ? "Boost" : library.kind === "species-trait" ? "Species trait" : library.kind === "action" ? "Action" : "Trait",
      species,
      category,
      groupKey,
      groupLabel,
      categorySort: Number(library.categorySort) || 100,
      section: isBoost ? boostSection({categoryId:library.category,id:boostId}) : "content",
      isCaster: isBoost&&boostGroup==="caster-progression",
      casterLabel:boost.label??item.name,
      categoryIcon: library.categoryIcon || item.img || "icons/svg/aura.svg",
      isBoost,
      boostId,
      boostGroup,
      selectionName: isBoost ? `boosts.selection.${boostGroup}` : "content.items",
      selectionValue: isBoost ? boostId : item.uuid,
      selected: isBoost ? boostConfig.selections?.[boostGroup] === boostId : selectedContent.includes(item.uuid),
      customName: isBoost ? boostConfig.names?.[boostGroup] ?? "" : "",
      recommended: isBoost && recommendedBoosts.includes(boostId),
      description: plainDescription(item) || boost.description || boost.summary || "",
      img: item.img || library.categoryIcon || "icons/magic/symbols/runes-star-blue.webp"
    });
  }
  return entries.sort((a, b) => a.categorySort - b.categorySort || a.groupLabel.localeCompare(b.groupLabel) || a.name.localeCompare(b.name));
}

function contentItemRequiresMidi(item) {
  const effects = item?.effects?.contents ?? (typeof item?.effects?.values === "function" ? [...item.effects.values()] : Object.values(item?.effects ?? {}));
  return effects.some((effect) => {
    const changes = effect.system?.changes ?? effect.changes ?? [];
    return changes.some((change) => String(change.key ?? "").startsWith("flags.midi-qol."));
  });
}

function contentItemHasDamage(item) {
  const activities = item.system?.activities?.contents
    ?? (typeof item.system?.activities?.values === "function" ? [...item.system.activities.values()] : Object.values(item.system?.activities ?? {}));
  if (activities.some((activity) => activity.type === "attack" || activity.type === "damage" || activity.type === "save" && activity.damage?.parts?.length)) return true;
  const base = item.system?.damage?.base;
  return Number(base?.number) > 0 || Boolean(base?.custom?.formula);
}

async function resolveSelectedContent(uuids = []) {
  const result = [];
  for (const uuid of uuids) {
    const item = await fromUuid(uuid);
    if (!item || item.documentName !== "Item") throw new Error("Selected feature is unavailable: "+uuid+". Remove it or restore the source Item before applying.");
    const data = item.toObject();
    delete data._id;
    data.flags ??= {};
    data.flags[MODULE_ID] = { ...(data.flags[MODULE_ID] ?? {}), generated: true, kind: "content", sourceUuid: item.uuid };
    result.push(data);
  }
  return result;
}

async function loadSpeciesTraitItems(species) {
  const parentSpecies = { drow: "elf", duergar: "dwarf", deepGnome: "gnome" }[species];
  const allowedSpecies = new Set([species, parentSpecies].filter(Boolean));
  const result = [];
  for (const id of configuredContentPacks()) {
    const pack = game.packs.get(id);
    if (!pack || pack.documentName !== "Item") continue;
    const docs = await pack.getDocuments();
    for (const item of docs) {
      const library = item.getFlag(MODULE_ID, "library");
      if (library?.kind !== "species-trait" || ![].concat(library.species ?? []).some((key) => allowedSpecies.has(key))) continue;
      const data = item.toObject();
      delete data._id;
      data.flags ??= {};
      data.flags[MODULE_ID] = { ...(data.flags[MODULE_ID] ?? {}), generated: true, kind: "content", sourceUuid: item.uuid };
      result.push(data);
    }
  }
  return result;
}

async function resolveActionAndSpellItems(plan,actor,sections){
  plan.referenceItems=new Map();plan.spellItems=[];
  for(const spell of sections.spellcasting?plan.config.spellcasting?.spells??[]:[]){
    const item=await fromUuid(spell.uuid);if(!item||item.type!=="spell")throw Error("Spell unavailable: "+spell.name);
    referencedItems.set(spell.uuid,item);plan.spellItems.push(prepareSpellItem(item.toObject(),spell));
  }
  for(const row of plan.combat?.rows??[]){
    if(row.kind!=="reference")continue;
    const item=await fromUuid(row.sourceUuid);if(!item||item.documentName!=="Item")throw Error("Combat Item unavailable: "+row.name);
    referencedItems.set(row.sourceUuid,item);plan.referenceItems.set(row.sourceUuid,item.toObject());
  }
}
function updateChangeReview(root,actor,plan){
  const dest=root.querySelector("[data-change-review]");if(!dest)return;dest.replaceChildren();
  const source=actor._source??actor,sections=plan.config.sections;
  let update={};
  try{update=buildFoundationActorUpdate(actor,plan.foundation,sections,plan.config.npcFields,plan.identity);
    if(sections.spellcasting&&plan.config.spellcasting)Object.assign(update,buildSpellcastingUpdate(actor,plan.config.spellcasting,plan.spellcastingAbility));
  }catch(error){dest.textContent=error.message;return;}
  const get=(obj,path)=>path.split(".").reduce((v,k)=>v?.[k],obj);
  const display=v=>v==null?"—":Array.isArray(v)?v.join(", "):typeof v==="object"?JSON.stringify(v):String(v);
  const row=(label,value)=>{const d=document.createElement("div");d.className="mf-change-row";const a=document.createElement("strong");a.textContent=label;const b=document.createElement("span");b.textContent=value;d.append(a,b);dest.append(d);};
  for(const [key,value] of Object.entries(update)){const before=get(source,key);if(JSON.stringify(before)===JSON.stringify(value))continue;if(key.startsWith("flags."))continue;const label=key.replace(/^system\./,"").replaceAll("."," · ");row(label,display(before)+" → "+display(value));}
  if(sections.attacks||sections.otherActions){
    const existing=getGeneratedItems(actor).filter(i=>["attack","other-action","tertiary","multiattack"].includes(i.getFlag(MODULE_ID,"kind")));const desired=plan.combat?.rows??[];
    for(const a of desired)row(a.name,existing.some(i=>(i.getFlag(MODULE_ID,"actionId")??i.getFlag(MODULE_ID,"role"))===a.id)?"Update if changed":"Add");
    if(plan.config.applyMode==="replace")for(const i of existing.filter(i=>i.getFlag(MODULE_ID,"kind")!=="multiattack"&&!desired.some(a=>a.id===(i.getFlag(MODULE_ID,"actionId")??i.getFlag(MODULE_ID,"role")))))row(i.name,"Remove generated Item");
  }
  if(sections.spellcasting)for(const s of plan.config.spellcasting?.spells??[])row(s.name,"Add or update spell");
  if(sections.boosts||sections.spellcasting)for(const trait of plan.config.customTraits??[])if(sections[customTraitSection(trait)])row(trait.name,"Add or update modifier trait");
  for(const boost of plan.boosts?.applied??[])row(boost.displayName??boost.name,"Add or update library trait");
  if(sections.content)for(const uuid of plan.config.selectedContent??[])row(referencedItems.get(uuid)?.name??uuid,"Add or update imported Item");
  if(plan.config.applyMode==="replace")for(const i of generatedItemsForSections(actor,sections)){
    const digest=i.getFlag(MODULE_ID,"appliedDigest");
    if(digest&&actualDigest(i.toObject())!==digest)row(i.name,"Externally edited · protected from destructive update");
  }
  if(!dest.childElementCount)row("No actor field changes","Enabled traits and actions are checked on apply");
}
