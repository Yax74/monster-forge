import {
  ABILITIES,
  ACTOR_SIZES,
  COMBAT_ROLES,
  CREATURE_TIERS,
  DEFAULTS,
  getSpeciesProfiles
} from "./constants.js";
import { clamp, getCrStats, resolveWeapon, roundHalf } from "./engine.js";

function optionalNumber(value, min, max, { integer = false } = {}) {
  if (value === "" || value === null || value === undefined) return "";
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "";
  const bounded = clamp(numeric, min, max, min);
  return integer ? Math.round(bounded) : bounded;
}

function selectedKey(value, collection, fallback) {
  return Object.hasOwn(collection, value) ? value : fallback;
}

function selectedSpeciesKey(value) {
  // Keep pre-2024 half-orc actor configs working with the 2024 Orc species.
  const key = value === "halfOrc" ? "orc" : value;
  return selectedKey(key, getSpeciesProfiles(), DEFAULTS.foundation.species);
}

function uniqueAbilities(values) {
  return [...new Set(values.filter((ability) => ABILITIES.includes(ability)))];
}

function signed(value) {
  return `${value >= 0 ? "+" : ""}${value}`;
}

function percent(value) {
  return `${value >= 0 ? "+" : ""}${value}%`;
}

export function crProficiency(rawCr) {
  const cr = getCrStats(rawCr).cr;
  const numeric = cr === "1/8" ? 0.125 : cr === "1/4" ? 0.25 : cr === "1/2" ? 0.5 : Number(cr);
  return 2 + Math.max(0, Math.floor((numeric - 1) / 4));
}

export function abilityModifier(score) {
  return Math.floor((Number(score) - 10) / 2);
}

export function scoreForModifier(modifier) {
  return Math.round(clamp(10 + 2 * Number(modifier), 1, 30, 10));
}

export const AC_MODES = {
  flat: "Flat override", natural: "Natural armour", equipped: "Equipped armour / unarmoured",
  unarmored: "Unarmoured", mage: "Mage armour", draconic: "Draconic resilience",
  unarmoredMonk: "Monk unarmoured defence", unarmoredBarb: "Barbarian unarmoured defence",
  unarmoredBard: "Bard unarmoured defence", custom: "Custom formula", preserve: "Preserve actor calculation"
};

export function nativeAcMode(ac = {}) {
  if (ac.override != null && Number.isFinite(Number(ac.override))) return "flat";
  const calcs = [...(ac.calcs ?? [])];
  if (ac.formulas?.length) return ac.formulas.length===1 && ac.formulas[0].label==="Monster Forge" && !calcs.length ? "custom" : "preserve";
  if (calcs.length===2 && calcs.includes("armored") && calcs.includes("unarmored")) return "equipped";
  if (calcs.length===1 && calcs[0]==="armored") return "equipped";
  if (calcs.length===1 && Object.hasOwn(AC_MODES,calcs[0])) return calcs[0];
  return "preserve";
}

export function nativeAcUpdate(foundation) {
  const { acMode: mode, acFormula } = foundation.config;
  if (mode==="preserve") return {};
  if (mode==="flat") return {"system.attributes.ac.override": foundation.final.ac};
  const calcs=mode==="equipped"?["armored","unarmored"]:mode==="custom"?[]:[mode];
  const update={"system.attributes.ac.override":null,"system.attributes.ac.calcs":calcs};
  if(mode==="natural")update["system.attributes.ac.flat"]=foundation.final.ac;
  if(mode==="custom") {
    if(!acFormula.trim()) throw new Error("Enter a custom AC formula or choose another AC calculation.");
    update["system.attributes.ac.formulas"]=[{formula:acFormula,label:"Monster Forge",armored:null,shielded:null}];
  } else {
    // An explicit native calculation selection replaces custom formulas; Preserve leaves them untouched.
    update["system.attributes.ac.formulas"]=[];
  }
  return update;
}

// The final armour class is calculated by D&D5e, not written as a fixed value.
// Estimate the common native modes from draft ability scores and equipped Items.
export function estimateNativeAc(foundation, actor) {
  const mode=foundation.config.acMode;
  const items=Array.from(actor?.items?.values?.()??actor?.items??[]).filter(i=>i.type==="equipment");
  const selected=foundation.config.acEquipment;
  const getEquip=(shield)=> {
    const key=shield?"shield":"armor", choice=selected[key];
    const matches=items.filter(i=>shield?i.system?.type?.value==="shield":["light","medium","heavy"].includes(i.system?.type?.value));
    return choice==="none"?null:choice?matches.find(i=>i.id===choice):matches.find(i=>i.system?.equipped);
  };
  const armor=getEquip(false),shield=getEquip(true);
  const mods=foundation.abilityMods, shieldValue=Number(shield?.system?.armor?.value)||0;
  if(mode==="flat")return foundation.final.ac;
  if(mode==="natural")return foundation.final.ac+shieldValue;
  if(mode==="preserve")return actor?.system?.attributes?.ac?.value??null;
  if(mode==="custom")return null;
  if(mode==="equipped"&&armor){
    const dex=armor.system.type.value==="heavy"?0:Math.min(mods.dex,armor.system.armor?.dex??Infinity);
    return (Number(armor.system.armor?.value)||10)+dex+shieldValue;
  }
  if(armor)return null; // Unarmoured formula is unavailable when wearing armour.
  if(mode==="unarmoredMonk"&&shield)return null;
  const base=["mage","draconic"].includes(mode)?13:10;
  const extra={unarmoredMonk:"wis",unarmoredBarb:"con",unarmoredBard:"cha"}[mode];
  return base+mods.dex+(extra?mods[extra]:0)+shieldValue;
}

export function normalizeFoundationConfig(input = {}) {
  const source = input.foundation ?? input;
  const defaults = DEFAULTS.foundation;
  const manage = { ...defaults.manage, ...(source.manage ?? {}) };
  const rawOverrides = { ...defaults.overrides, ...(source.overrides ?? {}) };
  const rawAbilities = { ...defaults.overrides.abilities, ...(source.overrides?.abilities ?? {}) };

  return {
    mode: source.mode === "audit" ? "audit" : "apply",
    role: selectedKey(source.role, COMBAT_ROLES, defaults.role),
    species: selectedSpeciesKey(source.species),
    tier: selectedKey(source.tier, CREATURE_TIERS, defaults.tier),
    castingAbility: ["auto", "int", "wis", "cha"].includes(source.castingAbility)
      ? source.castingAbility
      : defaults.castingAbility,
    hpPolicy: source.hpPolicy === "full" ? "full" : "ratio",
    hpMode: source.hpMode === "formula" ? "formula" : "value",
    hpFormula: String(source.hpFormula ?? "").trim().slice(0,200),
    acMode: Object.hasOwn(AC_MODES,source.acMode)?source.acMode:"flat",
    acFormula: String(source.acFormula??"").trim().slice(0,200),
    acEquipment: {armor:String(source.acEquipment?.armor??"").slice(0,80),shield:String(source.acEquipment?.shield??"").slice(0,80)},
    manage: {
      hp: manage.hp !== false,
      ac: manage.ac !== false,
      abilities: manage.abilities !== false,
      body: manage.body !== false,
      size: manage.size ?? (manage.body !== false),
      movement: manage.movement ?? (manage.body !== false),
      senses: manage.senses ?? (manage.body !== false)
    },
    overrides: {
      hp: optionalNumber(rawOverrides.hp, 1, 10000, { integer: true }),
      ac: optionalNumber(rawOverrides.ac, 1, 40, { integer: true }),
      attackBonus: optionalNumber(rawOverrides.attackBonus, -5, 30, { integer: true }),
      saveDc: optionalNumber(rawOverrides.saveDc, 5, 40, { integer: true }),
      dpr: optionalNumber(rawOverrides.dpr, 0, 2000),
      speed: optionalNumber(rawOverrides.speed, 0, 300, { integer: true }),
      darkvision: optionalNumber(rawOverrides.darkvision, 0, 1000, { integer: true }),
      size: Object.hasOwn(ACTOR_SIZES, rawOverrides.size) ? rawOverrides.size : "",
      abilities: Object.fromEntries(ABILITIES.map((ability) => [
        ability,
        optionalNumber(rawAbilities[ability], 1, 30, { integer: true })
      ]))
    }
  };
}

function resolvedCastingAbility(foundation, role) {
  if (!role.castingMode) return null;
  return foundation.castingAbility === "auto" ? role.attackAbility : foundation.castingAbility;
}

function roleAbilitySeeds(role, castingAbility) {
  const abilities = { ...role.abilities };
  if (!castingAbility || castingAbility === role.attackAbility) return abilities;
  const defaultScore = abilities[role.attackAbility];
  abilities[role.attackAbility] = abilities[castingAbility];
  abilities[castingAbility] = defaultScore;
  return abilities;
}

function configuredAbilities(config, role, foundation) {
  const attackAbilities = [];
  const saveAbilities = [];
  const attacks = [config.primary];
  if (config.secondaryEnabled) attacks.push(config.secondary);

  for (const attack of attacks.filter(Boolean)) {
    const ability = resolveWeapon(attack).ability;
    attackAbilities.push(ability);
    if (attack.rider && attack.rider !== "none") saveAbilities.push(ability);
  }

  if (config.tertiary?.enabled && config.tertiary.saveAbility !== "none") {
    saveAbilities.push(config.tertiary.dcAbility);
  }

  const castingAbility = resolvedCastingAbility(foundation, role);
  if (role.castingMode === "both" && castingAbility) attackAbilities.push(castingAbility);
  if (["both", "save"].includes(role.castingMode) && castingAbility) saveAbilities.push(castingAbility);

  return {
    castingAbility,
    attackAbilities: uniqueAbilities(attackAbilities.length ? attackAbilities : [castingAbility ?? role.attackAbility]),
    saveAbilities: uniqueAbilities(saveAbilities.length ? saveAbilities : [castingAbility ?? role.saveAbility])
  };
}

function roleSource(role) {
  const parts = [];
  if (role.hpPct) parts.push(`${percent(role.hpPct)} HP`);
  if (role.ac) parts.push(`${signed(role.ac)} AC`);
  if (role.attackBonus) parts.push(`${signed(role.attackBonus)} attack`);
  if (role.saveDc) parts.push(`${signed(role.saveDc)} DC`);
  if (role.dprPct) parts.push(`${percent(role.dprPct)} DPR`);
  if (role.speed) parts.push(`${signed(role.speed)} ft speed`);
  return parts.length ? parts.join(", ") : "no benchmark changes";
}

function tierSource(tier) {
  const parts = [];
  if (tier.hpMultiplier !== 1) parts.push(`${tier.hpMultiplier}× HP`);
  if (tier.dprMultiplier !== 1) parts.push(`${tier.dprMultiplier}× DPR`);
  return parts.length ? parts.join(", ") : "no multiplier";
}

function finalNumber(override, derived, round = Math.round) {
  return override === "" ? round(derived) : override;
}

// Deterministic average of standard hit dice expressions; no executable evaluation.
export function averageHpFormula(formula, con = 0, pb = 2) {
  const expression = String(formula ?? "").toLowerCase().replaceAll("@abilities.con.mod", String(con)).replaceAll("@prof", String(pb)).replace(/\s/g, "");
  if (!expression || !/^[+-]?(?:\d+d\d+|\d+)(?:[+-](?:\d+d\d+|\d+))*$/.test(expression)) return null;
  let sum = 0;
  for (const term of expression.match(/[+-]?[^+-]+/g) ?? []) {
    const sign = term.startsWith("-") ? -1 : 1;
    const [a,b] = term.replace(/^[+-]/,"").split("d").map(Number);
    if (b !== undefined && (a > 1000 || b < 1 || b > 1000)) return null;
    sum += sign * (b === undefined ? a : a * (b + 1) / 2);
  }
  return Number.isFinite(sum) ? Math.max(1, Math.min(10000, Math.floor(sum))) : null;
}

export function buildFoundationPlan(inputConfig = {}, actorProfile = {}) {
  const foundation = normalizeFoundationConfig(inputConfig);
  const stats = getCrStats(inputConfig.cr ?? DEFAULTS.cr);
  const role = COMBAT_ROLES[foundation.role];
  const tier = CREATURE_TIERS[foundation.tier];
  const species = getSpeciesProfiles()[foundation.species];
  const proficiency = crProficiency(stats.cr);

  const derived = {
    hp: Math.max(1, stats.hp * (1 + role.hpPct / 100) * tier.hpMultiplier),
    ac: stats.ac + role.ac,
    attackBonus: stats.attackBonus + role.attackBonus,
    saveDc: stats.saveDc + role.saveDc,
    dpr: Math.max(0, stats.dpr * (1 + role.dprPct / 100) * tier.dprMultiplier)
  };
  const final = {
    hp: finalNumber(foundation.overrides.hp, derived.hp),
    ac: finalNumber(foundation.overrides.ac, derived.ac),
    attackBonus: finalNumber(foundation.overrides.attackBonus, derived.attackBonus),
    saveDc: finalNumber(foundation.overrides.saveDc, derived.saveDc),
    dpr: finalNumber(foundation.overrides.dpr, derived.dpr, roundHalf)
  };

  const castingAbility = resolvedCastingAbility(foundation, role);
  const roleAbilities = roleAbilitySeeds(role, castingAbility);
  const abilityScores = Object.fromEntries(ABILITIES.map((ability) => {
    const seed = Number(roleAbilities[ability]) || 10;
    const adjustment = Number(species.abilities?.[ability]) || 0;
    return [ability, Math.round(clamp(seed + adjustment, 1, 30, 10))];
  }));
  const { attackAbilities, saveAbilities } = configuredAbilities(inputConfig, role, foundation);

  // Forge of Foes scales proficient ability bonuses with CR. The combat role
  // decides which abilities are proficient; a default weapon preset must not
  // make an unrelated score (such as a caster's Strength) CR-dependent.
  const attackFocus = role.castingMode && ["attack", "both"].includes(role.castingMode)
    ? castingAbility
    : role.attackAbility;
  const saveFocus = role.castingMode && ["save", "both"].includes(role.castingMode)
    ? castingAbility
    : role.saveAbility;
  const proficientModifiers = {};
  if (attackFocus) proficientModifiers[attackFocus] = final.attackBonus - proficiency;
  if (saveFocus) {
    const saveModifier = final.saveDc - 8 - proficiency;
    proficientModifiers[saveFocus] = Math.max(proficientModifiers[saveFocus] ?? -Infinity, saveModifier);
  }
  for (const [ability, modifier] of Object.entries(proficientModifiers)) {
    const targetScore = scoreForModifier(modifier);
    const speciesAdjustment = Number(species.abilities?.[ability]) || 0;
    abilityScores[ability] = Math.round(clamp(targetScore + speciesAdjustment, 1, 30, targetScore));
  }
  const recommendedAbilities = { ...abilityScores };
  for (const ability of ABILITIES) {
    const override = foundation.overrides.abilities[ability];
    if (override !== "") abilityScores[ability] = override;
  }

  const abilityMods = Object.fromEntries(
    ABILITIES.map((ability) => [ability, abilityModifier(abilityScores[ability])])
  );
  if (foundation.hpMode === "formula") {
    const average = averageHpFormula(foundation.hpFormula, abilityMods.con, proficiency);
    if (average !== null) final.hp = average;
  }
  const baseSpeed = species.speed ?? (Number.isFinite(Number(actorProfile.speed)) ? Number(actorProfile.speed) : null);
  const recommendedBody = {
    size: species.size || actorProfile.size || null,
    speed: baseSpeed === null ? null : Math.max(0, Math.round(baseSpeed + role.speed)),
    darkvision: species.darkvision ?? (Number.isFinite(Number(actorProfile.darkvision)) ? Number(actorProfile.darkvision) : null)
  };
  const body = {
    size: foundation.overrides.size || recommendedBody.size,
    speed: foundation.overrides.speed !== "" ? foundation.overrides.speed : recommendedBody.speed,
    darkvision: foundation.overrides.darkvision !== "" ? foundation.overrides.darkvision : recommendedBody.darkvision
  };

  const achievedAttackBonuses = Object.fromEntries(
    attackAbilities.map((ability) => [ability, proficiency + abilityMods[ability]])
  );
  const achievedSaveDcs = Object.fromEntries(
    saveAbilities.map((ability) => [ability, 8 + proficiency + abilityMods[ability]])
  );
  const warnings = [];
  if (foundation.tier === "minion" || foundation.tier === "boss") {
    warnings.push(`${tier.label} scaling changes durability and DPR only; reactions, legendary actions, and encounter action economy remain GM decisions.`);
  }
  if (inputConfig.accuracyMode !== "cr" && Object.values(achievedAttackBonuses).some((value) => value !== final.attackBonus)) {
    warnings.push("One or more recommended ability scores cannot reproduce the foundation attack bonus exactly; a manual ability override or shared attack/DC ability is responsible.");
  }
  if (inputConfig.saveDcMode !== "cr" && Object.values(achievedSaveDcs).some((value) => value !== final.saveDc)) {
    warnings.push("One or more recommended ability scores cannot reproduce the foundation save DC exactly; a manual ability override or shared attack/DC ability is responsible.");
  }
  if (foundation.species !== "preserve" && Object.keys(species.abilities ?? {}).length) {
    warnings.push("Ability suggestions use the selected role and editable creature profile. Flat benchmark accuracy/DC keeps high-CR attack math from forcing every suggested ability score upward.");
  }
  const selectedAttacks = [inputConfig.primary, inputConfig.secondaryEnabled ? inputConfig.secondary : null]
    .filter(Boolean)
    .map((attack) => resolveWeapon(attack));
  if (foundation.role === "caster" && selectedAttacks.length && selectedAttacks.every((attack) => attack.classification !== "spell")) {
    warnings.push("Caster is using only weapon attack profiles. Choose Arcane Bolt, Divine Bolt, Occult Bolt, or a custom spell attack if this is not intended to be a gish.");
  }

  return {
    config: foundation,
    stats,
    role,
    tier,
    species,
    proficiency,
    derived: {
      hp: Math.round(derived.hp),
      ac: Math.round(derived.ac),
      attackBonus: Math.round(derived.attackBonus),
      saveDc: Math.round(derived.saveDc),
      dpr: roundHalf(derived.dpr)
    },
    final,
    recommendedAbilities,
    abilities: abilityScores,
    abilityMods,
    attackAbilities,
    saveAbilities,
    achievedAttackBonuses,
    achievedSaveDcs,
    body,
    recommendedBody,
    casting: {
      enabled: Boolean(role.castingMode),
      mode: role.castingMode ?? "none",
      ability: castingAbility,
      attackBonus: castingAbility && ["attack", "both"].includes(role.castingMode)
        ? proficiency + abilityMods[castingAbility]
        : null,
      saveDc: castingAbility && ["save", "both"].includes(role.castingMode)
        ? 8 + proficiency + abilityMods[castingAbility]
        : null
    },
    sources: {
      baseline: `Forge of Foes CR ${stats.cr}`,
      role: `Monster Forge ${role.label}: ${roleSource(role)}${castingAbility ? `; ${castingAbility.toUpperCase()} key ability` : ""}`,
      tier: `Monster Forge ${tier.label}: ${tierSource(tier)}`,
      species: foundation.species === "preserve"
        ? "Species/body: preserve the actor"
        : `${species.label}: ${ACTOR_SIZES[species.size]}, ${species.speed} ft, ${species.darkvision ? `${species.darkvision} ft darkvision` : "no darkvision"}`
    },
    warnings
  };
}

/**
 * Return the profile attacks will have after the selected foundation fields
 * are applied. Audit mode deliberately retains the live actor profile.
 */
export function getEffectiveActorProfile(plan, actorProfile = {}, sections = DEFAULTS.sections) {
  if (plan.config.mode !== "apply") return actorProfile;
  const active = { ...DEFAULTS.sections, ...(sections ?? {}) };
  const applyFoundation = active.foundation !== false;
  const abilities = applyFoundation && plan.config.manage.abilities ? plan.abilityMods : actorProfile.abilityMods;
  return {
    ...actorProfile,
    abilityMods: { ...(actorProfile.abilityMods ?? {}), ...(abilities ?? {}) },
    abilityScores: applyFoundation && plan.config.manage.abilities ? plan.abilities : actorProfile.abilityScores,
    proficiency: active.build !== false ? plan.proficiency : actorProfile.proficiency,
    hp: applyFoundation && plan.config.manage.hp ? plan.final.hp : actorProfile.hp,
    ac: applyFoundation && plan.config.manage.ac ? plan.final.ac : actorProfile.ac,
    speed: applyFoundation && plan.config.manage.movement && plan.body.speed !== null ? plan.body.speed : actorProfile.speed,
    darkvision: applyFoundation && plan.config.manage.senses && plan.body.darkvision !== null ? plan.body.darkvision : actorProfile.darkvision,
    size: applyFoundation && plan.config.manage.size && plan.body.size ? plan.body.size : actorProfile.size
  };
}
