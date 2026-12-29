import {
  ABILITIES,
  CR_KEYS,
  DAMAGE_TYPES,
  DEFAULTS,
  DIE_SIZES,
  FOF_STATS,
  RIDERS,
  WEAPONS
} from "./constants.js";
import { normalizeBoostConfig } from "./boosts.js";

const FRACTION_BY_NUMBER = new Map([
  [0, "0"],
  [0.125, "1/8"],
  [0.25, "1/4"],
  [0.5, "1/2"]
]);

export function clamp(value, min, max, fallback = min) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.min(max, Math.max(min, numeric)) : fallback;
}

export function roundHalf(value) {
  return Math.round(Number(value) * 2) / 2;
}

export function dieAverage(die) {
  return (Number(die) + 1) / 2;
}

export function normalizeCr(rawCr) {
  if (typeof rawCr === "string") {
    const trimmed = rawCr.trim();
    if (FOF_STATS[trimmed]) return trimmed;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) rawCr = parsed;
  }

  if (typeof rawCr === "number" && Number.isFinite(rawCr)) {
    if (FRACTION_BY_NUMBER.has(rawCr)) return FRACTION_BY_NUMBER.get(rawCr);
    const integer = String(Math.round(clamp(rawCr, 0, 30)));
    if (FOF_STATS[integer]) return integer;
  }

  return "0";
}

export function getCrStats(rawCr) {
  const cr = normalizeCr(rawCr);
  return { cr, ...FOF_STATS[cr] };
}

export function targetDpr(rawCr, roleModifier = 0) {
  const stats = getCrStats(rawCr);
  const modifier = clamp(roleModifier, -50, 50, 0);
  return roundHalf(stats.dpr * (1 + modifier / 100));
}

export function suggestedSaveDc(rawCr) {
  return getCrStats(rawCr).saveDc;
}

export function suggestedAttackBonus(rawCr) {
  return getCrStats(rawCr).attackBonus;
}

export function crToNumber(cr) {
  if (cr === "1/8") return 0.125;
  if (cr === "1/4") return 0.25;
  if (cr === "1/2") return 0.5;
  return Number(cr) || 0;
}

export function mergeDefaults(saved = {}, actorCr = DEFAULTS.cr) {
  const savedFoundation = saved.foundation ?? {};
  return {
    ...DEFAULTS,
    ...saved,
    cr: normalizeCr(actorCr ?? saved.cr ?? DEFAULTS.cr),
    sections: {
      ...DEFAULTS.sections,
      ...(saved.sections ?? {}),
      spellcasting: saved.sections?.spellcasting ?? saved.sections?.boosts ?? DEFAULTS.sections.spellcasting
    },
    foundation: {
      ...DEFAULTS.foundation,
      ...savedFoundation,
      manage: { ...DEFAULTS.foundation.manage, ...(savedFoundation.manage ?? {}) },
      overrides: {
        ...DEFAULTS.foundation.overrides,
        ...(savedFoundation.overrides ?? {}),
        abilities: {
          ...DEFAULTS.foundation.overrides.abilities,
          ...(savedFoundation.overrides?.abilities ?? {})
        }
      }
    },
    boosts: {
      ...DEFAULTS.boosts,
      ...(saved.boosts ?? {}),
      selections: { ...DEFAULTS.boosts.selections, ...(saved.boosts?.selections ?? {}) },
      names: { ...DEFAULTS.boosts.names, ...(saved.boosts?.names ?? {}) },
      openCategories: [...(saved.boosts?.openCategories ?? DEFAULTS.boosts.openCategories)],
      selected: Array.isArray(saved.boosts?.selected) ? [...saved.boosts.selected] : undefined
    },
    primary: { ...DEFAULTS.primary, ...(saved.primary ?? {}) },
    secondary: { ...DEFAULTS.secondary, ...(saved.secondary ?? {}) },
    tertiary: { ...DEFAULTS.tertiary, ...(saved.tertiary ?? {}) },
    otherActions: Object.fromEntries(Object.entries(DEFAULTS.otherActions).map(([key, defaults]) => [
      key, { ...defaults, ...(saved.otherActions?.[key] ?? {}) }
    ]))
  };
}

/**
 * Apply Monster Forge's table-friendly attack cadence without deciding how
 * many distinct attack profiles the creature must have. With two profiles,
 * the selected damage split also controls the distribution of attacks.
 */
export function applyRecommendedAttacks(config = {}, rawCr = config.cr) {
  const recommendation = getCrStats(rawCr).recommendedAttacks;
  const merged = mergeDefaults(config, rawCr);
  const alternative = merged.secondaryMode === "alternative";
  const useSecondary = Boolean(merged.secondaryEnabled);
  const totalAttacks = useSecondary && !alternative ? Math.max(2, recommendation) : recommendation;
  let primaryCount = totalAttacks;
  let secondaryCount = merged.secondary?.count ?? 1;

  if (useSecondary && alternative) {
    secondaryCount = recommendation;
  } else if (useSecondary) {
    const split = clamp(merged.splitPrimary, 5, 95, DEFAULTS.splitPrimary) / 100;
    primaryCount = Math.min(totalAttacks - 1, Math.max(1, Math.round(totalAttacks * split)));
    secondaryCount = totalAttacks - primaryCount;
  }

  return {
    ...merged,
    cr: normalizeCr(rawCr),
    secondaryEnabled: useSecondary,
    primary: { ...merged.primary, count: primaryCount },
    secondary: { ...merged.secondary, count: secondaryCount }
  };
}

/**
 * Find a compact base/extra dice combination whose average is closest to the
 * requested dice-only average. At least one base die is retained so the item
 * remains a valid weapon attack.
 */
export function optimizeDice({
  targetAverage,
  baseDie,
  preferredBaseDice = 1,
  extraDie = 6,
  useExtra = false,
  maxDice = 100
}) {
  const target = Math.max(0, Number(targetAverage) || 0);
  const baseAverage = dieAverage(baseDie);
  const extraAverage = dieAverage(extraDie);
  let best;

  for (let baseDice = 1; baseDice <= maxDice; baseDice += 1) {
    const extraLimit = useExtra ? maxDice : 0;
    const extraMinimum = useExtra ? 1 : 0;
    for (let extraDice = extraMinimum; extraDice <= extraLimit; extraDice += 1) {
      const average = baseDice * baseAverage + extraDice * extraAverage;
      const error = Math.abs(average - target);
      const score = error * 10000
        + (baseDice + extraDice) * 10
        + Math.abs(baseDice - preferredBaseDice);

      if (!best || score < best.score) {
        best = { baseDice, extraDice, average, error, score };
      }

      if (average > target + Math.max(baseAverage, extraAverage) && extraDice > 0) break;
    }

    if (baseDice * baseAverage > target + baseAverage && best?.error === 0) break;
  }

  return {
    baseDice: best.baseDice,
    extraDice: best.extraDice,
    average: roundHalf(best.average),
    error: roundHalf(best.error)
  };
}

export function resolveWeapon(attack = {}) {
  if (attack.weaponKey !== "custom" && WEAPONS[attack.weaponKey]) {
    const preset = WEAPONS[attack.weaponKey];
    return {
      ...preset,
      name: attack.name?.trim() || preset.name,
      ability: ABILITIES.includes(attack.abilityOverride) ? attack.abilityOverride : preset.ability
    };
  }

  const action = attack.customAction ?? "mwak";
  const customAbility = ABILITIES.includes(attack.abilityOverride)
    ? attack.abilityOverride
    : attack.customAbility ?? "str";
  return {
    name: attack.name?.trim() || "Custom Attack",
    baseDice: 1,
    die: Number(attack.customDie) || 8,
    damageType: attack.customDamageType ?? "slashing",
    ability: customAbility,
    rangeType: action.startsWith("r") ? "ranged" : "melee",
    classification: action.endsWith("sak") ? "spell" : "weapon",
    weaponType: action.startsWith("r") ? "martialR" : "martialM",
    properties: [],
    range: action.startsWith("r")
      ? { value: Number(attack.customRange) || 60, long: Number(attack.customLongRange) || null, units: "ft" }
      : { value: Number(attack.customReach) || 5, long: null, units: "ft" },
    img: "icons/svg/sword.svg"
  };
}

function normalizeAttack(attack, fallback) {
  const merged = { ...fallback, ...attack };
  const weaponKey = merged.weaponKey === "custom" || WEAPONS[merged.weaponKey]
    ? merged.weaponKey
    : fallback.weaponKey;
  return {
    ...merged,
    count: Math.round(clamp(merged.count, 1, 20, fallback.count)),
    diceOverride: merged.diceOverride == null || merged.diceOverride === "" ? "" : Math.round(clamp(merged.diceOverride, 1, 100, 1)),
    weaponKey,
    name: String(merged.name ?? "").slice(0, 80),
    abilityOverride: ["auto", ...ABILITIES].includes(merged.abilityOverride) ? merged.abilityOverride : "auto",
    extraType: ["none", ...DAMAGE_TYPES].includes(merged.extraType) ? merged.extraType : "none",
    extraDie: DIE_SIZES.includes(Number(merged.extraDie)) ? Number(merged.extraDie) : fallback.extraDie,
    rider: Object.hasOwn(RIDERS, merged.rider) ? merged.rider : "none",
    saveAbility: ABILITIES.includes(merged.saveAbility) ? merged.saveAbility : fallback.saveAbility,
    customAction: ["mwak", "rwak", "msak", "rsak"].includes(merged.customAction) ? merged.customAction : "mwak",
    customAbility: ABILITIES.includes(merged.customAbility) ? merged.customAbility : "str",
    customDie: DIE_SIZES.includes(Number(merged.customDie)) ? Number(merged.customDie) : 8,
    customDamageType: DAMAGE_TYPES.includes(merged.customDamageType) ? merged.customDamageType : "slashing",
    customReach: clamp(merged.customReach, 5, 100, 5),
    customRange: clamp(merged.customRange, 5, 1000, 60),
    customLongRange: Math.max(
      clamp(merged.customRange, 5, 1000, 60),
      clamp(merged.customLongRange, 5, 3000, 120)
    )
  };
}

export function normalizeConfig(config = {}) {
  const merged = mergeDefaults(config, config.cr ?? DEFAULTS.cr);
  const { budgetPoint: _legacyBudgetPoint, ...current } = merged;
  return {
    ...current,
    cr: normalizeCr(current.cr),
    sections: Object.fromEntries(
      Object.keys(DEFAULTS.sections).map((section) => [section, current.sections?.[section] !== false])
    ),
    roleModifier: clamp(current.roleModifier, -50, 50, 0),
    reserveExistingDpr: Boolean(current.reserveExistingDpr),
    existingDpr: current.existingDpr === "" || current.existingDpr === null || current.existingDpr === undefined
      ? ""
      : clamp(current.existingDpr, 0, 2000, 0),
    followCrAttacks: current.followCrAttacks !== false,
    accuracyMode: current.accuracyMode === "cr" ? "cr" : "actor",
    saveDcMode: current.saveDcMode === "actor" ? "actor" : "cr",
    riderAutomation: current.riderAutomation === "manual" ? "manual" : "midi",
    burningDamage: {
      dice: Math.round(clamp(current.burningDamage?.dice, 1, 20, DEFAULTS.burningDamage.dice)),
      die: DIE_SIZES.includes(Number(current.burningDamage?.die)) ? Number(current.burningDamage.die) : DEFAULTS.burningDamage.die,
      timing: ["start", "end"].includes(current.burningDamage?.timing) ? current.burningDamage.timing : DEFAULTS.burningDamage.timing
    },
    applyMode: current.applyMode === "append" ? "append" : "replace",
    boosts: normalizeBoostConfig(current.boosts),
    splitPrimary: clamp(current.splitPrimary, 5, 95, DEFAULTS.splitPrimary),
    secondaryEnabled: Boolean(current.secondaryEnabled),
    secondaryMode: current.secondaryMode === "alternative" ? "alternative" : "combined",
    primary: normalizeAttack(current.primary, DEFAULTS.primary),
    secondary: normalizeAttack(current.secondary, DEFAULTS.secondary),
    tertiary: {
      ...DEFAULTS.tertiary,
      ...current.tertiary,
      enabled: Boolean(current.tertiary?.enabled),
      preset: ["Sneak Attack", "Divine Smite", "Poison", "custom"].includes(current.tertiary?.preset)
        ? current.tertiary.preset
        : DEFAULTS.tertiary.preset,
      name: String(current.tertiary?.name ?? "").slice(0, 80),
      dice: Math.round(clamp(current.tertiary?.dice, 1, 100, DEFAULTS.tertiary.dice)),
      die: DIE_SIZES.includes(Number(current.tertiary?.die)) ? Number(current.tertiary.die) : DEFAULTS.tertiary.die,
      damageType: DAMAGE_TYPES.includes(current.tertiary?.damageType)
        ? current.tertiary.damageType
        : DEFAULTS.tertiary.damageType,
      usesPerRound: Math.round(clamp(current.tertiary?.usesPerRound, 1, 20, DEFAULTS.tertiary.usesPerRound)),
      saveAbility: ["none", ...ABILITIES].includes(current.tertiary?.saveAbility)
        ? current.tertiary.saveAbility
        : DEFAULTS.tertiary.saveAbility,
      dcAbility: ABILITIES.includes(current.tertiary?.dcAbility)
        ? current.tertiary.dcAbility
        : DEFAULTS.tertiary.dcAbility
    },
    otherActions: Object.fromEntries(Object.entries(DEFAULTS.otherActions).map(([key, defaults]) => {
      const source = current.otherActions?.[key] ?? defaults;
      return [key, {
        ...defaults,
        ...source,
        enabled: Boolean(source.enabled),
        name: String(source.name ?? defaults.name).trim().slice(0, 80) || defaults.name,
        share: clamp(source.share, 0, 95, defaults.share),
        dice: Math.round(clamp(source.dice, 1, 100, defaults.dice)),
        diceOverride: source.diceOverride == null || source.diceOverride === "" ? "" : Math.round(clamp(source.diceOverride, 1, 100, 1)),
        die: DIE_SIZES.includes(Number(source.die)) ? Number(source.die) : defaults.die,
        damageType: DAMAGE_TYPES.includes(source.damageType) ? source.damageType : defaults.damageType,
        usesPerRound: clamp(source.usesPerRound, 0.1, 20, defaults.usesPerRound),
        legendaryPool: Math.round(clamp(source.legendaryPool, 1, 10, defaults.legendaryPool ?? 3)),
        targets: Math.round(clamp(source.targets, 1, 100, defaults.targets)),
        area: ["none", "sphere", "cone", "cube", "line", "cylinder"].includes(source.area) ? source.area : defaults.area,
        areaSize: Math.round(clamp(source.areaSize, 5, 120, defaults.areaSize)),
        resolution: ["automatic", "save", "attack"].includes(source.resolution) ? source.resolution : defaults.resolution,
        attackAbility: ABILITIES.includes(source.attackAbility) ? source.attackAbility : defaults.attackAbility,
        attackRange: ["melee", "ranged"].includes(source.attackRange) ? source.attackRange : defaults.attackRange,
        range: Math.round(clamp(source.range, 5, 1000, defaults.range)),
        saveAbility: ["none", ...ABILITIES].includes(source.saveAbility) ? source.saveAbility : defaults.saveAbility,
        saveSuccess: ["none", "half"].includes(source.saveSuccess) ? source.saveSuccess : defaults.saveSuccess,
        dcAbility: ABILITIES.includes(source.dcAbility) ? source.dcAbility : defaults.dcAbility,
        cooldown: ["atWill", "recharge", "shortRest", "longRest"].includes(source.cooldown) ? source.cooldown : defaults.cooldown,
        recharge: Math.round(clamp(source.recharge, 2, 6, defaults.recharge)),
        uses: Math.round(clamp(source.uses, 1, 20, defaults.uses)),
        legendaryCost: Math.round(clamp(source.legendaryCost, 1, 3, defaults.legendaryCost))
      }];
    }))
  };
}

function normalizeActorProfile(input = {}) {
  const abilityMods = input.abilityMods ?? input;
  return {
    abilityMods: Object.fromEntries(ABILITIES.map((ability) => [ability, Number(abilityMods?.[ability]) || 0])),
    proficiency: Number(input.proficiency ?? input.prof) || 0
  };
}

function actorSaveDc(profile, ability) {
  return 8 + profile.proficiency + (Number(profile.abilityMods[ability]) || 0);
}

export function planAttack(attack, allocatedDpr, actorProfile) {
  const weapon = resolveWeapon(attack);
  const abilityMod = Number(actorProfile.abilityMods[weapon.ability]) || 0;
  const targetPerHit = allocatedDpr / attack.count;
  const diceTarget = Math.max(0, targetPerHit - abilityMod);
  let dice = optimizeDice({
    targetAverage: diceTarget,
    baseDie: weapon.die,
    preferredBaseDice: weapon.baseDice,
    extraDie: attack.extraDie,
    useExtra: attack.extraType && attack.extraType !== "none"
  });
  const recommendedDice = dice.baseDice;
  if (attack.diceOverride !== "") {
    const baseDice = attack.diceOverride;
    const average = baseDice * dieAverage(weapon.die) + dice.extraDice * dieAverage(attack.extraDie);
    dice = {...dice, baseDice, average, error: Math.abs(average-diceTarget)};
  }
  const averagePerHit = Math.max(0, dice.average + abilityMod);

  return {
    ...attack,
    weapon,
    abilityMod,
    attackBonus: abilityMod + actorProfile.proficiency,
    riderSaveDc: attack.rider !== "none" ? actorSaveDc(actorProfile, weapon.ability) : null,
    recommendedDice,
    targetPerHit: roundHalf(targetPerHit),
    averagePerHit: roundHalf(averagePerHit),
    averagePerRound: roundHalf(averagePerHit * attack.count),
    dice,
    formula: formatDamageFormula({
      baseDice: dice.baseDice,
      baseDie: weapon.die,
      ability: weapon.ability,
      extraDice: dice.extraDice,
      extraDie: attack.extraDie,
      extraType: attack.extraType
    })
  };
}

export function buildDamagePlan(inputConfig = {}, actorData = {}, foundationBenchmark = null) {
  const config = normalizeConfig(inputConfig);
  const actorProfile = normalizeActorProfile(actorData);
  const stats = getCrStats(config.cr);
  const benchmark = {
    dpr: Number(foundationBenchmark?.dpr ?? stats.dpr),
    attackBonus: Number(foundationBenchmark?.attackBonus ?? stats.attackBonus),
    saveDc: Number(foundationBenchmark?.saveDc ?? stats.saveDc)
  };
  const benchmarkTarget = roundHalf(benchmark.dpr * (1 + config.roleModifier / 100));
  const existingDpr = config.reserveExistingDpr ? clamp(config.existingDpr, 0, 2000, 0) : 0;
  const target = roundHalf(Math.max(0, benchmarkTarget - existingDpr));
  const tertiary = config.tertiary;
  // The tertiary feature is part of the Attacks section. Do not reserve its
  // damage when that section is switched off or the review understates the
  // budget available to other enabled sections.
  const tertiaryAverage = config.sections.attacks && tertiary.enabled
    ? roundHalf(tertiary.dice * dieAverage(tertiary.die) * tertiary.usesPerRound)
    : 0;
  const otherActionEntries = config.sections.otherActions
    ? Object.entries(config.otherActions).filter(([, action]) => action.enabled)
    : [];
  const requestedShares = otherActionEntries.reduce((sum, [key, action]) => sum + (key==="action"?0:action.share), 0);
  const shareScale = requestedShares > 95 ? 95 / requestedShares : 1;
  const otherActions = Object.fromEntries(otherActionEntries.map(([key, action]) => {
    const share = key==="action"?roundHalf(Math.max(0,100-Math.min(95,requestedShares))):roundHalf(action.share * shareScale);
    const targetDpr = roundHalf(Math.max(0, target - tertiaryAverage) * share / 100);
    const perRoundLimit = key === "legendary"
      ? Math.floor(action.legendaryPool / action.legendaryCost)
      : 1;
    const configuredUses = Math.min(action.usesPerRound, perRoundLimit);
    const expectedUsesPerRound = action.cooldown === "recharge"
      ? Math.round((1 + 2 * ((7 - action.recharge) / 6)) / 3 * configuredUses * 100) / 100
      : ["shortRest", "longRest"].includes(action.cooldown)
        ? Math.round(Math.min(action.uses, 3) / 3 * configuredUses * 100) / 100
        : configuredUses;
    const saveMultiplier = action.resolution === "save" ? action.saveSuccess === "half" ? 0.75 : 0.5 : 1;
    const targetCount = action.resolution === "attack" ? 1 : action.targets;
    const attackModifier = action.resolution === "attack" ? actorProfile.abilityMods[action.attackAbility] || 0 : 0;
    const perDiePerRound = dieAverage(action.die) * expectedUsesPerRound * targetCount * saveMultiplier;
    const fixedDamagePerRound = attackModifier * expectedUsesPerRound;
    const recommendedDice = Math.max(1, Math.round((targetDpr - fixedDamagePerRound) / Math.max(0.1, perDiePerRound)));
    const dice = action.diceOverride === "" ? recommendedDice : action.diceOverride;
    const averagePerRound = roundHalf(Math.max(0, (dice * dieAverage(action.die) * saveMultiplier * targetCount + attackModifier) * expectedUsesPerRound));
    return [key, { ...action, dice, recommendedDice, share, targetDpr, expectedUsesPerRound, averagePerRound, variance: roundHalf(averagePerRound - targetDpr) }];
  }));
  const otherActionBudget = Object.entries(otherActions).reduce((sum, [key,action]) => sum + (key==="action"?0:action.targetDpr), 0);
  const weaponBudget = Math.max(0, target - tertiaryAverage - otherActionBudget);
  const alternative = config.secondaryEnabled && config.secondaryMode === "alternative";
  const primaryShare = config.secondaryEnabled && !alternative ? config.splitPrimary / 100 : 1;
  const primary = planAttack(config.primary, weaponBudget * primaryShare, actorProfile);
  const secondary = config.secondaryEnabled
    ? planAttack(config.secondary, alternative ? weaponBudget : weaponBudget * (1 - primaryShare), actorProfile)
    : null;
  const weaponAchieved = !config.sections.attacks
    ? 0
    : alternative
      ? Math.max(primary.averagePerRound, secondary?.averagePerRound ?? 0)
      : primary.averagePerRound + (secondary?.averagePerRound ?? 0);
  const alternativeMain=otherActions.action?.averagePerRound??0;
  const additive=roundHalf(Object.entries(otherActions).reduce((sum, [key,action])=>sum+(key==="action"?0:action.averagePerRound),0));
  const otherActionAchieved=roundHalf(additive+(config.sections.attacks?Math.max(0,alternativeMain-weaponAchieved-tertiaryAverage):alternativeMain));
  const generatedAchieved = roundHalf(weaponAchieved + tertiaryAverage + otherActionAchieved);
  const achieved = roundHalf(existingDpr + generatedAchieved);
  const variance = roundHalf(achieved - benchmarkTarget);
  const warnings = [];
  const totalAttacks = alternative
    ? Math.max(primary.count, secondary?.count ?? 0)
    : primary.count + (secondary?.count ?? 0);

  if (tertiaryAverage > target) {
    warnings.push("The tertiary feature alone exceeds the remaining DPR budget after existing damage is reserved.");
  }
  if (requestedShares > 95) warnings.push("Optional action damage shares exceed 95%; their allocations have been scaled proportionally to leave at least 5% for the main action.");
  for (const [key, action] of Object.entries(otherActions)) {
    if (Math.abs(action.variance) > Math.max(2, action.targetDpr * 0.1)) {
      warnings.push(`${action.name} is ${action.variance > 0 ? "above" : "below"} its ${action.share}% DPR allocation by ${Math.abs(action.variance)} DPR.`);
    }
    if (action.cooldown === "recharge") warnings.push(`${action.name} is budgeted at about ${action.expectedUsesPerRound} use(s) per round for its Recharge ${action.recharge}–6 cooldown; review this encounter estimate.`);
    if (key === "lair") warnings.push(`${action.name} uses the 2014 lair-action timing: initiative count 20 (losing ties), one option per round.`);
  }
  if (Math.abs(variance) > Math.max(2, benchmarkTarget * 0.1)) {
    warnings.push(`Dice rounding produces ${variance > 0 ? "+" : ""}${variance} DPR versus the target.`);
  }
  if (config.sections.attacks && totalAttacks !== stats.recommendedAttacks) {
    warnings.push(`This profile makes ${totalAttacks} attacks; Monster Forge recommends ${stats.recommendedAttacks} at CR ${stats.cr}.`);
  }
  if (alternative) {
    warnings.push("Alternative attacks are each budgeted as a complete round option; their DPR is compared rather than added together.");
  }
  if (config.roleModifier !== 0) {
    warnings.push("The fine DPR adjustment intentionally moves the target away from the selected foundation benchmark.");
  }
  if (config.sections.attacks && config.accuracyMode === "actor") {
    for (const [label, attack] of [["Primary", primary], ["Secondary", secondary]]) {
      if (attack && Math.abs(attack.attackBonus - benchmark.attackBonus) >= 2) {
        warnings.push(`${label} attack bonus ${attack.attackBonus >= 0 ? "+" : ""}${attack.attackBonus} differs from the selected +${benchmark.attackBonus} foundation benchmark.`);
      }
    }
  }

  return {
    config,
    stats,
    benchmark,
    target,
    benchmarkTarget,
    existingDpr,
    generatedAchieved,
    achieved,
    variance,
    weaponBudget: roundHalf(weaponBudget),
    otherActionBudget: roundHalf(otherActionBudget),
    weaponAchieved: roundHalf(weaponAchieved),
    otherActionAchieved,
    alternative,
    tertiaryAverage,
    primary,
    secondary,
    otherActions,
    totalAttacks,
    actorProfile,
    tertiarySaveDc: tertiary.enabled && tertiary.saveAbility !== "none"
      ? actorSaveDc(actorProfile, tertiary.dcAbility)
      : null,
    suggestedAttackBonus: benchmark.attackBonus,
    suggestedSaveDc: benchmark.saveDc,
    warnings
  };
}

export function formatDamageFormula({
  baseDice,
  baseDie,
  ability,
  extraDice = 0,
  extraDie = 6,
  extraType = "none"
}) {
  const parts = [`${baseDice}d${baseDie}`, `@abilities.${ability}.mod`];
  if (extraDice > 0 && extraType !== "none") parts.push(`${extraDice}d${extraDie} ${extraType}`);
  return parts.join(" + ");
}

export function crOptions(selectedCr) {
  const normalized = normalizeCr(selectedCr);
  return CR_KEYS.map((value) => ({ value, selected: value === normalized }));
}
