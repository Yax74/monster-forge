import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

import { CR_KEYS, FOF_STATS, MODULE_ID, RIDERS } from "../scripts/constants.js";
import {
  applyRecommendedAttacks,
  buildDamagePlan,
  getCrStats,
  normalizeConfig,
  normalizeCr,
  optimizeDice,
  suggestedAttackBonus,
  suggestedSaveDc,
  targetDpr
} from "../scripts/engine.js";
import { buildMultiattackItem, buildOtherActionItem, buildWeaponItem } from "../scripts/item-builder.js";
import {
  applyFoundationPlan,
  applyPlan,
  buildFoundationActorUpdate,
  getActorCombatProfile,
  getExistingOffensiveItems,
  getGeneratedItems,
  undoLastOperation
} from "../scripts/actor-service.js";
import {
  buildFoundationPlan,
  crProficiency,
  getEffectiveActorProfile,
  normalizeFoundationConfig
} from "../scripts/foundation.js";
import {
  buildBoostCategories,
  calculateBoostImpact,
  getBoostCatalog,
  normalizeBoostConfig,
  parseBoostVariant,
  prepareBoostItemData,
  recommendBoosts,
  restoreBoostConfig,
  selectBoosts,
  setBoostCatalogItems
} from "../scripts/boosts.js";
import { generatorSpecies } from "../scripts/app.js";

const contentFiles = await readdir(new URL("../packs-source/npc-content/", import.meta.url));
const boostItems = await Promise.all(contentFiles.filter((file) => file.startsWith("boost-") && file.endsWith(".json")).map(async (file) => {
  const data = JSON.parse(await readFile(new URL(`../packs-source/npc-content/${file}`, import.meta.url), "utf8"));
  return {
    ...data,
    uuid: `Compendium.monster-forge.npc-content.Item.${data._id}`,
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; }
  };
}));
setBoostCatalogItems(boostItems);

test("reads legacy NPC Generator species without requiring that module to be active", () => {
  const actor = {
    flags: {
      "wraeclast-npc-gen": {
        npc: { species: "Drow" }
      }
    },
    getFlag() {
      throw new Error("Flag scope is not valid or not currently active");
    }
  };

  assert.deepEqual(generatorSpecies(actor), { key: "drow", label: "Drow" });
  assert.equal(generatorSpecies({ flags: {} }), null);
});

test("normalizes fractional and numeric CR values", () => {
  assert.equal(normalizeCr("1/8"), "1/8");
  assert.equal(normalizeCr(0.125), "1/8");
  assert.equal(normalizeCr("0.25"), "1/4");
  assert.equal(normalizeCr(0.5), "1/2");
  assert.equal(normalizeCr(31), "30");
  assert.equal(normalizeCr("not-a-cr"), "0");
});

test("contains the complete published Forge of Foes DPR progression", () => {
  assert.equal(Object.keys(FOF_STATS).length, 34);
  assert.deepEqual(
    CR_KEYS.map((cr) => FOF_STATS[cr].dpr),
    [2, 3, 5, 10, 12, 17, 23, 29, 35, 41, 47, 53, 59, 65, 71, 77, 83, 89, 95, 101, 107, 113, 119, 132, 150, 168, 186, 204, 222, 240, 258, 276, 294, 312]
  );
  assert.deepEqual(
    CR_KEYS.map((cr) => FOF_STATS[cr].attackBonus),
    [2, 3, 3, 4, 5, 5, 5, 6, 7, 7, 7, 7, 8, 9, 9, 9, 10, 11, 11, 11, 12, 13, 13, 13, 14, 15, 15, 15, 16, 17, 17, 17, 18, 19]
  );
  assert.deepEqual(
    CR_KEYS.map((cr) => FOF_STATS[cr].saveDc),
    [10, 11, 11, 12, 12, 13, 13, 14, 15, 15, 15, 15, 16, 17, 17, 17, 18, 19, 19, 19, 20, 21, 21, 21, 22, 23, 23, 23, 24, 25, 25, 25, 26, 27]
  );
  assert.deepEqual(
    CR_KEYS.map((cr) => FOF_STATS[cr].publishedAttacks),
    [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5]
  );
  assert.deepEqual(getCrStats(6), {
    cr: "6", ac: 15, hp: 112, attackBonus: 7, saveDc: 15, dpr: 41,
    publishedAttacks: 3, recommendedAttacks: 3
  });
  assert.deepEqual(getCrStats(30), {
    cr: "30", ac: 27, hp: 666, attackBonus: 19, saveDc: 27, dpr: 312,
    publishedAttacks: 5, recommendedAttacks: 4
  });
});

test("uses the FoF DPR baseline and applies the optional role modifier", () => {
  assert.equal(targetDpr(5, 0), 35);
  assert.equal(targetDpr(5, 20), 42);
  assert.equal(targetDpr(5, -10), 31.5);
});

test("matches the published FoF attack bonus and AC/DC values", () => {
  assert.equal(suggestedAttackBonus(0), 2);
  assert.equal(suggestedAttackBonus(2), 5);
  assert.equal(suggestedAttackBonus(4), 6);
  assert.equal(suggestedAttackBonus(16), 11);
  assert.equal(suggestedAttackBonus(30), 19);
  assert.equal(suggestedSaveDc(0), 10);
  assert.equal(suggestedSaveDc("1/2"), 12);
  assert.equal(suggestedSaveDc(17), 20);
  assert.equal(suggestedSaveDc(30), 27);
});

test("derives the standard proficiency bonus from CR", () => {
  assert.equal(crProficiency(0), 2);
  assert.equal(crProficiency(4), 2);
  assert.equal(crProficiency(5), 3);
  assert.equal(crProficiency(17), 6);
  assert.equal(crProficiency(30), 9);
});

test("layers role, tier, and 2024 Orc species recommendations", () => {
  const foundation = buildFoundationPlan({
    cr: "5",
    foundation: { role: "brute", tier: "elite", species: "halfOrc" },
    primary: { weaponKey: "longsword", abilityOverride: "auto" }
  }, { speed: 30, darkvision: 0, size: "med" });

  assert.deepEqual(foundation.final, {
    hp: 171,
    ac: 13,
    attackBonus: 6,
    saveDc: 15,
    dpr: 42.5
  });
  assert.equal(foundation.proficiency, 3);
  assert.equal(foundation.abilities.str, 16);
  assert.equal(foundation.abilities.con, 18);
  assert.deepEqual(foundation.body, { size: "med", speed: 30, darkvision: 120 });
  assert.match(foundation.sources.baseline, /Forge of Foes CR 5/);
  assert.match(foundation.sources.role, /Monster Forge Brute/);
});

test("foundation overrides are bounded and feed attack planning", () => {
  const config = {
    cr: "5",
    roleModifier: 10,
    foundation: {
      mode: "apply",
      overrides: {
        hp: 200,
        attackBonus: 9,
        saveDc: 17,
        dpr: 50,
        abilities: { str: 22 }
      }
    },
    primary: { count: 3, weaponKey: "longsword", extraType: "none" }
  };
  const foundation = buildFoundationPlan(config);
  const profile = getEffectiveActorProfile(foundation, { abilityMods: { str: 1 }, proficiency: 2 });
  const damage = buildDamagePlan(
    { ...config, foundation: foundation.config },
    profile,
    foundation.final
  );

  assert.equal(foundation.final.hp, 200);
  assert.equal(foundation.final.attackBonus, 9);
  assert.equal(foundation.abilities.str, 22);
  assert.equal(damage.target, 55);
  assert.equal(damage.suggestedAttackBonus, 9);
  assert.equal(damage.suggestedSaveDc, 17);
  assert.equal(profile.proficiency, 3);
});

test("previews role-derived abilities separately from explicit overrides", () => {
  const caster = buildFoundationPlan({
    cr: "5",
    foundation: {
      role: "caster",
      castingAbility: "wis",
      overrides: { abilities: { str: 7 } }
    },
    primary: { weaponKey: "divineBolt", abilityOverride: "auto" }
  });

  assert.equal(caster.casting.enabled, true);
  assert.equal(caster.casting.ability, "wis");
  assert.equal(caster.casting.attackBonus, 8);
  assert.equal(caster.casting.saveDc, 16);
  assert.equal(caster.recommendedAbilities.wis, 20);
  assert.equal(caster.recommendedAbilities.str, 8);
  assert.equal(caster.abilities.str, 7);
  assert.equal(caster.abilities.wis, 20);

  const brute = buildFoundationPlan({
    cr: "5",
    foundation: { role: "brute", castingAbility: "auto" },
    primary: { weaponKey: "mace", abilityOverride: "auto" }
  });
  assert.notDeepEqual(caster.recommendedAbilities, brute.recommendedAbilities);
});

test("recalculates attributes when the role changes without changing the attack profile", () => {
  const common = {
    cr: "5",
    primary: { weaponKey: "longsword", abilityOverride: "auto" }
  };
  const brute = buildFoundationPlan({
    ...common,
    foundation: { role: "brute" }
  });
  const caster = buildFoundationPlan({
    ...common,
    foundation: { role: "caster", castingAbility: "cha" }
  });
  const support = buildFoundationPlan({
    ...common,
    foundation: { role: "support", castingAbility: "wis" }
  });

  assert.notDeepEqual(brute.recommendedAbilities, caster.recommendedAbilities);
  assert.equal(brute.recommendedAbilities.str, 16);
  assert.equal(caster.recommendedAbilities.str, 8);
  assert.equal(caster.recommendedAbilities.cha, 20);
  assert.equal(caster.casting.attackBonus, 8);
  assert.equal(caster.casting.saveDc, 16);
  assert.equal(support.casting.attackBonus, null);
  assert.equal(support.casting.saveDc, 15);
});

test("provides a categorized built-in boost catalog with stable exclusive selections", () => {
  assert.deepEqual(parseBoostVariant("Tough III"), {
    family: "Tough", rank: 3, rankLabel: "Rank III", kind: "boost"
  });
  assert.equal(parseBoostVariant("NPC Full Caster").family, "Caster Progression");
  const catalog = getBoostCatalog();
  assert.equal(catalog.source, "compendium");
  assert.ok(catalog.entries.length >= 45);
  assert.deepEqual(catalog.categories.map((category) => category.id), [
    "initiative", "movement", "defence", "resilience", "recovery", "accuracy", "spellcasting", "leadership"
  ]);

  const normalized = normalizeBoostConfig({
    selections: { "initiative-bonus": "initiative.flat.2", "defence-ac": "movement.nimble-dash" },
    names: { "initiative-bonus": "First into the Fray" },
    selected: ["Compendium.test.boosts.Item.two", "Compendium.test.boosts.Item.two"]
  });
  assert.deepEqual(normalized.selections, { "initiative-bonus": "initiative.flat.2" });
  assert.equal(normalized.names["initiative-bonus"], "First into the Fray");
  assert.equal(normalized.legacyCount, 1);

  const categories = buildBoostCategories(normalized, recommendBoosts({ role: "caster", tier: "elite" }));
  const initiative = categories.find((category) => category.id === "initiative");
  assert.equal(initiative.selectedCount, 1);
  assert.equal(initiative.groups[0].selectedId, "initiative.flat.2");
  assert.ok(recommendBoosts({ role: "caster", tier: "elite" }).includes("caster.full"));
});

test("selects custom-named boosts and warns about equivalent actor features", () => {
  const actor = {
    items: [{ name: "Parry", flags: {}, getFlag: () => undefined }]
  };
  const result = selectBoosts({
    selections: {
      "initiative-bonus": "initiative.pb",
      "defence-reaction": "reaction.parry"
    },
    names: { "initiative-bonus": "First into the Fray" }
  }, { actor });
  assert.deepEqual(result.selected.map((entry) => entry.displayName).sort(), ["First into the Fray", "Parry"].sort());
  assert.match(result.warnings[0], /already present/i);
});

test("restores generated built-in and mapped legacy boost choices from an actor", () => {
  const item = (name, flags = {}) => ({
    name,
    flags: { [MODULE_ID]: { generated: true, kind: "boost", ...flags } },
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; }
  });
  const restored = restoreBoostConfig({
    items: [
      item("First into the Fray", { boostId: "initiative.pb", customName: "First into the Fray" }),
      item("NPC Full Caster", { sourceUuid: "Compendium.old.Item.caster" })
    ]
  });
  assert.equal(restored.selections["initiative-bonus"], "initiative.pb");
  assert.equal(restored.names["initiative-bonus"], "First into the Fray");
  assert.equal(restored.selections["caster-progression"], "caster.full");
  assert.equal(restored.legacyCount, 0);
});

test("generates native boost effects, activities, flags, and review impact", () => {
  globalThis.game = { system: { version: "6.0.5" } };
  const idFactory = (() => { let id = 0; return () => `boost-${++id}`; })();
  const selected = selectBoosts({
    selections: {
      "initiative-bonus": "initiative.pb",
      "defence-ac": "ac.2",
      "recovery-feature": "recovery.second-wind"
    },
    names: { "initiative-bonus": "First into the Fray" }
  }).selected;
  const initiative = prepareBoostItemData(selected.find((entry) => entry.id === "initiative.pb"), { setId: "set-one", idFactory });
  const recovery = prepareBoostItemData(selected.find((entry) => entry.id === "recovery.second-wind"), { setId: "set-one", idFactory });
  assert.equal(initiative.name, "First into the Fray");
  assert.equal(initiative.flags[MODULE_ID].boostId, "initiative.pb");
  assert.equal(initiative.effects[0].system.changes[0].key, "system.attributes.init.roll.bonus");
  assert.equal(recovery.system.uses.max, "1");
  assert.equal(Object.values(recovery.system.activities)[0].type, "heal");

  globalThis.game.system.version = "5.1.0";
  const legacyEffect = prepareBoostItemData(selected.find((entry) => entry.id === "ac.2"), { setId: "set-two", idFactory });
  assert.equal(legacyEffect.effects[0].changes[0].key, "system.attributes.ac.bonus");
  assert.equal(legacyEffect.effects[0].system, undefined);
  globalThis.game.system.version = "6.0.5";

  const impact = calculateBoostImpact(selected, {
    actorProfile: { proficiency: 3, ac: 14, speed: 30 },
    foundation: { proficiency: 3, config: { mode: "apply", manage: { ac: true, body: true } }, final: { ac: 15, attackBonus: 6, saveDc: 14 }, body: { speed: 30 }, casting: {} },
    plan: { config: { sections: { foundation: true } }, primary: { attackBonus: 6 } }
  });
  assert.equal(impact.initiative, 3);
  assert.equal(impact.ac, 2);
  assert.ok(impact.rows.some((row) => row.key === "Armor class" && row.after === 17));
});

test("every boost with an action trigger compiles a D&D5e activity", () => {
  for (const entry of getBoostCatalog().entries) {
    if (!entry.activation && !entry.healing) continue;
    const item = prepareBoostItemData(entry, { setId: "audit", idFactory: (() => { let id = 0; return () => `activity-${++id}`; })() });
    assert.equal(Object.keys(item.system.activities).length, 1, `${entry.name} should have an activity`);
  }
});

test("bundled boost descriptions contain rules text without Monster Forge notes", async () => {
  for (const file of contentFiles.filter((name) => name.startsWith("boost-") && name.endsWith(".json"))) {
    const item = JSON.parse(await readFile(new URL(`../packs-source/npc-content/${file}`, import.meta.url), "utf8"));
    const description = item.system.description.value;
    assert.ok(!description.includes("[[lookup"), `${item.name} has a broken name lookup`);
    assert.ok(!description.includes("monster-forge-note"), `${item.name} has a module footer`);
    assert.ok(!description.includes("Use the generated activity"), `${item.name} has workflow instructions in its description`);
  }
});

test("audit mode keeps the live actor profile", () => {
  const foundation = buildFoundationPlan({ cr: "10", foundation: { mode: "audit" } });
  const actor = { abilityMods: { str: 2 }, proficiency: 2, hp: 12, ac: 11 };
  assert.equal(getEffectiveActorProfile(foundation, actor), actor);
  assert.equal(normalizeFoundationConfig({ mode: "invalid" }).mode, "apply");
});

test("disabled build and foundation sections retain the live combat profile", () => {
  const foundation = buildFoundationPlan({
    cr: "10",
    foundation: { mode: "apply", role: "brute" },
    primary: { weaponKey: "longsword" }
  });
  const actor = {
    abilityMods: { str: 1, dex: 2 },
    abilityScores: { str: 12, dex: 14 },
    proficiency: 2,
    hp: 20,
    ac: 12
  };
  const attacksOnly = getEffectiveActorProfile(foundation, actor, {
    build: false,
    foundation: false,
    boosts: false,
    attacks: true
  });
  assert.equal(attacksOnly.proficiency, 2);
  assert.deepEqual(attacksOnly.abilityMods, actor.abilityMods);
  assert.equal(attacksOnly.hp, 20);
  assert.equal(attacksOnly.ac, 12);

  const crOnly = getEffectiveActorProfile(foundation, actor, {
    build: true,
    foundation: false,
    boosts: false,
    attacks: true
  });
  assert.equal(crOnly.proficiency, foundation.proficiency);
  assert.deepEqual(crOnly.abilityMods, actor.abilityMods);
});

test("uses the agreed compressed attack-count schedule", () => {
  assert.equal(getCrStats("1/2").recommendedAttacks, 1);
  assert.equal(getCrStats(1).recommendedAttacks, 2);
  assert.equal(getCrStats(5).recommendedAttacks, 3);
  assert.equal(getCrStats(25).recommendedAttacks, 3);
  assert.equal(getCrStats(26).recommendedAttacks, 4);
  assert.equal(getCrStats(30).recommendedAttacks, 4);
  assert.equal(getCrStats(15).publishedAttacks, 5);
});

test("recommended counts preserve one or two attack profiles", () => {
  const single = applyRecommendedAttacks({ cr: "5", secondaryEnabled: false });
  assert.equal(single.secondaryEnabled, false);
  assert.equal(single.primary.count, 3);

  const dual = applyRecommendedAttacks({ cr: "5", secondaryEnabled: true, splitPrimary: 60 });
  assert.equal(dual.secondaryEnabled, true);
  assert.equal(dual.primary.count, 2);
  assert.equal(dual.secondary.count, 1);

  const fractional = applyRecommendedAttacks({ cr: "1/2", secondaryEnabled: true });
  assert.equal(fractional.secondaryEnabled, true);
  assert.equal(fractional.primary.count, 1);
  assert.equal(fractional.secondary.count, 1);
});

test("recommended counts treat alternative profiles as complete routines", () => {
  const alternative = applyRecommendedAttacks({
    cr: "5",
    secondaryEnabled: true,
    secondaryMode: "alternative",
    primary: { count: 1 },
    secondary: { count: 1 }
  });
  assert.equal(alternative.secondaryEnabled, true);
  assert.equal(alternative.primary.count, 3);
  assert.equal(alternative.secondary.count, 3);

  const fractional = applyRecommendedAttacks({
    cr: "1/2",
    secondaryEnabled: true,
    secondaryMode: "alternative"
  });
  assert.equal(fractional.secondaryEnabled, true);
  assert.equal(fractional.primary.count, 1);
  assert.equal(fractional.secondary.count, 1);
});

test("normalizes stale or invalid saved form values", () => {
  const config = normalizeConfig({
    cr: "999",
    budgetPoint: "high",
    roleModifier: "not-a-number",
    splitPrimary: 500,
    primary: {
      count: 999,
      weaponKey: "missing",
      extraType: "chaos",
      extraDie: 20,
      rider: "not-a-rider",
      saveAbility: "luck"
    },
    tertiary: { dice: 0, die: 20, usesPerRound: 99, damageType: "chaos" }
  });

  assert.equal(config.cr, "30");
  assert.equal(config.budgetPoint, undefined);
  assert.equal(config.roleModifier, 0);
  assert.equal(config.followCrAttacks, true);
  assert.equal(config.riderAutomation, "midi");
  assert.equal(config.foundation.mode, "apply");
  assert.equal(config.foundation.role, "balanced");
  assert.equal(config.foundation.manage.hp, true);
  assert.equal(config.foundation.overrides.abilities.str, "");
  assert.deepEqual(config.sections, { build: true, foundation: true, boosts: true, spellcasting: true, attacks: true, content: true, otherActions: true });
  assert.equal(config.secondaryMode, "combined");
  assert.equal(config.splitPrimary, 95);
  assert.equal(config.primary.count, 20);
  assert.equal(config.primary.weaponKey, "longsword");
  assert.equal(config.primary.extraType, "none");
  assert.equal(config.primary.extraDie, 6);
  assert.equal(config.primary.rider, "none");
  assert.equal(config.primary.saveAbility, "str");
  assert.equal(config.tertiary.dice, 1);
  assert.equal(config.tertiary.die, 6);
  assert.equal(config.tertiary.usesPerRound, 20);
  assert.equal(config.tertiary.damageType, "poison");
});

test("preserves independently disabled section defaults", () => {
  const config = normalizeConfig({
    sections: { foundation: false, attacks: false },
    secondaryMode: "alternative"
  });
  assert.deepEqual(config.sections, { build: true, foundation: false, boosts: true, spellcasting: true, attacks: false, content: true, otherActions: true });
  assert.equal(config.secondaryMode, "alternative");
});

test("ability overrides drive exact actor attack bonuses and save DCs", () => {
  const plan = buildDamagePlan({
    cr: "5",
    accuracyMode: "actor",
    saveDcMode: "actor",
    secondaryEnabled: false,
    primary: {
      count: 3,
      weaponKey: "longsword",
      abilityOverride: "dex",
      rider: "prone",
      saveAbility: "str"
    }
  }, {
    abilityMods: { str: 4, dex: 3 },
    proficiency: 3
  });

  assert.equal(plan.primary.weapon.ability, "dex");
  assert.equal(plan.primary.attackBonus, 6);
  assert.equal(plan.primary.riderSaveDc, 14);
  assert.equal(plan.primary.formula.includes("@abilities.dex.mod"), true);
});

test("dice optimizer preserves selected extra damage", () => {
  const dice = optimizeDice({
    targetAverage: 8,
    baseDie: 8,
    preferredBaseDice: 1,
    extraDie: 6,
    useExtra: true
  });
  assert.deepEqual(dice, { baseDice: 1, extraDice: 1, average: 8, error: 0 });
});

test("builds a close CR 5 damage plan using actor modifiers", () => {
  const plan = buildDamagePlan({
    cr: "5",
    secondaryEnabled: false,
    primary: { count: 2, weaponKey: "longsword", extraType: "none" }
  }, { str: 4 });

  assert.equal(plan.target, 35);
  assert.equal(plan.primary.formula, "3d8 + @abilities.str.mod");
  assert.equal(plan.achieved, 35);
  assert.equal(plan.variance, 0);
});

test("budgets alternative attacks separately instead of adding their DPR", () => {
  const alternative = buildDamagePlan({
    cr: "5",
    secondaryEnabled: true,
    secondaryMode: "alternative",
    primary: { count: 3, weaponKey: "longsword", extraType: "none", rider: "prone" },
    secondary: { count: 3, weaponKey: "longbow", extraType: "none", rider: "restrained" }
  }, { abilityMods: { str: 4, dex: 4 }, proficiency: 3 });

  assert.equal(alternative.alternative, true);
  assert.equal(alternative.totalAttacks, 3);
  assert.equal(alternative.primary.weapon.rangeType, "melee");
  assert.equal(alternative.secondary.weapon.rangeType, "ranged");
  assert.equal(alternative.primary.weapon.ability, "str");
  assert.equal(alternative.secondary.weapon.ability, "dex");
  assert.equal(alternative.primary.rider, "prone");
  assert.equal(alternative.secondary.rider, "restrained");
  assert.equal(alternative.primary.averagePerRound, alternative.secondary.averagePerRound);
  assert.equal(
    alternative.achieved,
    Math.max(alternative.primary.averagePerRound, alternative.secondary.averagePerRound)
  );
  assert.notEqual(
    alternative.achieved,
    alternative.primary.averagePerRound + alternative.secondary.averagePerRound
  );

  const withTertiary = buildDamagePlan({
    ...alternative.config,
    tertiary: {
      ...alternative.config.tertiary,
      enabled: true,
      dice: 2,
      die: 6,
      usesPerRound: 1
    }
  }, { abilityMods: { str: 4, dex: 4 }, proficiency: 3 });
  assert.equal(
    withTertiary.achieved,
    Math.max(withTertiary.primary.averagePerRound, withTertiary.secondary.averagePerRound)
      + withTertiary.tertiaryAverage
  );

  const combined = buildDamagePlan({
    ...alternative.config,
    secondaryMode: "combined",
    primary: { ...alternative.config.primary, count: 2 },
    secondary: { ...alternative.config.secondary, count: 1 }
  }, { abilityMods: { str: 4, dex: 4 }, proficiency: 3 });
  assert.equal(combined.alternative, false);
  assert.equal(combined.totalAttacks, 3);
  assert.equal(
    combined.achieved,
    combined.primary.averagePerRound + combined.secondary.averagePerRound
  );
});

test("shares the FoF DPR target with optional actions and accounts for cooldown frequency", () => {
  const plan = buildDamagePlan({
    cr: "5",
    sections: { otherActions: true },
    otherActions: { bonus: { enabled: true, share: 20, die: 6, targets: 1, cooldown: "shortRest", uses: 1 } }
  }, { abilityMods: { str: 3 }, proficiency: 3 });
  assert.equal(plan.otherActions.bonus.targetDpr, 7);
  assert.equal(plan.otherActions.bonus.expectedUsesPerRound, 0.33);
  assert.equal(plan.otherActions.bonus.dice, 6);
  assert.equal(plan.otherActions.bonus.averagePerRound, 7);
  assert.equal(plan.weaponBudget, 28);

  const disabled = buildDamagePlan({
    cr: "5",
    sections: { otherActions: false },
    otherActions: { bonus: { enabled: true, share: 20 } }
  }, { abilityMods: { str: 3 }, proficiency: 3 });
  assert.deepEqual(disabled.otherActions, {});
  assert.equal(disabled.weaponBudget, 35);
});

test("Review excludes attack and tertiary damage when Attacks is switched off", () => {
  const plan = buildDamagePlan({
    cr: "3",
    sections: { attacks: false, otherActions: true },
    tertiary: { enabled: true, dice: 4, die: 12, usesPerRound: 1 },
    otherActions: { bonus: { enabled: true, share: 20, cooldown: "atWill" } }
  });
  assert.equal(plan.tertiaryAverage, 0);
  assert.equal(plan.weaponAchieved, 0);
  assert.equal(plan.generatedAchieved, plan.otherActionAchieved);
});

test("writes standard Multiattack descriptions for combined and alternative routines", () => {
  const createdWeapons = [
    { uuid: "Actor.test.Item.sword", name: "Longsword" },
    { uuid: "Actor.test.Item.bow", name: "Longbow" }
  ];
  const options = { setId: "set", idFactory: () => "activity" };
  const alternativePlan = buildDamagePlan({
    cr: "5",
    secondaryEnabled: true,
    secondaryMode: "alternative",
    primary: { count: 3, weaponKey: "longsword" },
    secondary: { count: 3, weaponKey: "longbow" }
  }, { abilityMods: { str: 4, dex: 4 }, proficiency: 3 });
  const alternative = buildMultiattackItem(alternativePlan, createdWeapons, options);
  assert.match(alternative.system.description.value, /three attacks with either its .*Longsword.* or its .*Longbow/);

  const mixedPlan = buildDamagePlan({
    ...alternativePlan.config,
    secondaryMode: "combined",
    primary: { ...alternativePlan.config.primary, count: 2 },
    secondary: { ...alternativePlan.config.secondary, count: 1 }
  }, { abilityMods: { str: 4, dex: 4 }, proficiency: 3 });
  const mixed = buildMultiattackItem(mixedPlan, createdWeapons, options);
  assert.match(mixed.system.description.value, /two attacks with its .*Longsword.* and one attack with its .*Longbow/);
  assert.doesNotMatch(mixed.system.description.value, / or /);

  const unevenAlternativePlan = buildDamagePlan({
    ...alternativePlan.config,
    primary: { ...alternativePlan.config.primary, count: 2 },
    secondary: { ...alternativePlan.config.secondary, count: 1 }
  }, { abilityMods: { str: 4, dex: 4 }, proficiency: 3 });
  const unevenAlternative = buildMultiattackItem(unevenAlternativePlan, createdWeapons, options);
  assert.match(unevenAlternative.system.description.value, /two attacks with its .*Longsword.* or one attack with its .*Longbow/);
});

test("builds native alternative and 2014 lair action Items with cooldowns and areas", () => {
  const plan = buildDamagePlan({
    cr: "5",
    otherActions: { lair: { enabled: true, name: "Lightning Spires", share: 10, area: "sphere", areaSize: 15, targets: 2, saveAbility: "dex", cooldown: "recharge", recharge: 5 } }
  }, { abilityMods: { dex: 3 }, proficiency: 3 });
  const item = buildOtherActionItem(plan.otherActions.lair, "lair", plan, {
    setId: "test-set", idFactory: (() => { let n = 0; return () => `lair-${++n}`; })()
  });
  const activity = Object.values(item.system.activities)[0];
  assert.equal(item.flags[MODULE_ID].kind, "other-action");
  assert.equal(item.flags[MODULE_ID].role, "lair");
  assert.equal(activity.activation.type, "lair");
  assert.equal(activity.target.template.type, "sphere");
  assert.equal(activity.target.template.size, "15");
  assert.equal(activity.damage.onSave, "half");
  assert.equal(item.system.uses.recovery[0].period, "recharge");
  assert.match(item.system.description.value, /initiative count 20 \(losing initiative ties\)/);

  const alternative = buildOtherActionItem({ ...plan.otherActions.lair, name: "Breath Weapon" }, "action", plan, {
    setId: "test-set", idFactory: () => "alt"
  });
  assert.equal(Object.values(alternative.system.activities)[0].activation.type, "action");
  assert.match(alternative.system.description.value, /instead of Multiattack/);

  const attack = buildOtherActionItem({
    ...plan.otherActions.lair,
    name: "Claw Follow-Up",
    resolution: "attack",
    attackAbility: "str",
    attackRange: "melee",
    range: 5,
    area: "none"
  }, "bonus", plan, { setId: "test-set", idFactory: () => "bonus-attack" });
  const attackActivity = Object.values(attack.system.activities)[0];
  assert.equal(attackActivity.type, "attack");
  assert.equal(attackActivity.activation.type, "bonus");
  assert.equal(attackActivity.attack.ability, "str");
  assert.equal(attackActivity.damage.parts[0].bonus, "@abilities.str.mod");
});

test("reports when tertiary damage exceeds the entire target", () => {
  const plan = buildDamagePlan({
    cr: "1/4",
    secondaryEnabled: false,
    primary: { count: 1, weaponKey: "dagger", extraType: "none" },
    tertiary: { enabled: true, dice: 4, die: 6, usesPerRound: 1, damageType: "poison" }
  }, { dex: 2 });
  assert.ok(plan.warnings.some((warning) => warning.includes("tertiary feature alone")));
});

test("builds D&D5e attack activities with modern type fields and module flags", () => {
  const plan = buildDamagePlan({
    cr: "2",
    accuracyMode: "cr",
    secondaryEnabled: false,
    primary: { count: 2, weaponKey: "longbow", extraType: "fire", extraDie: 6 }
  }, { dex: 3 });
  let index = 0;
  const item = buildWeaponItem(plan.primary, plan, {
    setId: "set-id",
    role: "primary",
    idFactory: () => `id-${++index}`
  });
  const activity = Object.values(item.system.activities).find((entry) => entry.type === "attack");

  assert.equal(item.flags[MODULE_ID].generated, true);
  assert.deepEqual(activity.attack.type, { value: "ranged", classification: "weapon" });
  assert.equal(activity.attack.flat, true);
  assert.equal(activity.attack.bonus, "5");
  assert.equal(activity.damage.includeBase, true);
  assert.ok(activity.damage.parts.length >= 1);
  assert.match(item.system.description.value, /\[\[\/attack extended\]\]/);
  assert.match(item.system.description.value, /\[\[\/damage extended\]\]/);
});

test("builds optional Midi-QOL rider chaining and a native condition effect", () => {
  const plan = buildDamagePlan({
    cr: "5",
    accuracyMode: "actor",
    saveDcMode: "actor",
    riderAutomation: "midi",
    secondaryEnabled: false,
    primary: { count: 3, weaponKey: "longsword", rider: "prone", saveAbility: "str" }
  }, { abilityMods: { str: 4 }, proficiency: 3 });
  let index = 0;
  const item = buildWeaponItem(plan.primary, plan, {
    setId: "set-id",
    role: "primary",
    idFactory: () => `id-${++index}`
  });
  const activities = Object.values(item.system.activities);
  const attack = activities.find((entry) => entry.type === "attack");
  const save = activities.find((entry) => entry.type === "save");

  assert.equal(item.effects.length, 1);
  assert.deepEqual(item.effects[0].statuses, ["prone"]);
  assert.equal(attack.midiProperties.triggeredActivityId, save._id);
  assert.equal(attack.midiProperties.triggeredActivityTargets, "hitTargets");
  assert.deepEqual(save.effects, [{ _id: item.effects[0]._id, onSave: false }]);
  assert.deepEqual(save.appliedEffects, [item.effects[0]._id]);
  assert.ok(item.system.description.value.includes(`[[/save activity=${save._id} format=long]]`));
  assert.match(item.system.description.value, /&Reference\[condition=prone\]/);

  const manualPlan = buildDamagePlan({
    ...plan.config,
    riderAutomation: "manual"
  }, { abilityMods: { str: 4 }, proficiency: 3 });
  index = 0;
  const manualItem = buildWeaponItem(manualPlan.primary, manualPlan, {
    setId: "manual-set",
    role: "primary",
    idFactory: () => `manual-${++index}`
  });
  const manualAttack = Object.values(manualItem.system.activities).find((entry) => entry.type === "attack");
  const manualSave = Object.values(manualItem.system.activities).find((entry) => entry.type === "save");
  assert.equal(manualItem.effects.length, 1);
  assert.deepEqual(manualSave.effects, [{ _id: manualItem.effects[0]._id, onSave: false }]);
  assert.equal(manualAttack.midiProperties, undefined);
});

test("offers the full standard condition set and automates Burning as Midi-QOL damage over time", () => {
  for (const condition of [
    "blinded", "charmed", "deafened", "frightened", "grappled", "incapacitated",
    "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained",
    "stunned", "unconscious"
  ]) {
    assert.ok(RIDERS[condition], `Missing rider: ${condition}`);
  }

  const plan = buildDamagePlan({
    cr: "5",
    accuracyMode: "cr",
    saveDcMode: "cr",
    riderAutomation: "midi",
    burningDamage: { dice: 2, die: 8, timing: "start" },
    secondaryEnabled: false,
    primary: { count: 3, weaponKey: "longsword", rider: "burning", saveAbility: "dex" }
  }, { abilityMods: { str: 4 }, proficiency: 3 });
  let index = 0;
  const item = buildWeaponItem(plan.primary, plan, {
    setId: "burning-set",
    role: "primary",
    idFactory: () => `burning-${++index}`
  });
  const overtime = item.effects[0].flags["midi-qol"].OverTime;
  const attack = Object.values(item.system.activities).find((entry) => entry.type === "attack");

  assert.deepEqual(item.effects[0].statuses, []);
  assert.match(overtime, /turn=start/);
  assert.match(overtime, /damageRoll=2d8/);
  assert.match(overtime, /damageType=fire/);
  assert.match(overtime, /saveAbility=dex/);
  assert.match(overtime, new RegExp(`saveDC=${plan.suggestedSaveDc}`));
  assert.match(overtime, /saveCount=1-/);
  assert.equal(attack.midiProperties.triggeredActivityTargets, "hitTargets");
  assert.match(item.system.description.value, /start of each of the target's turns/);
});

test("extracts actor audit stats and excludes generated items from existing offense", () => {
  class ItemCollection extends Map {
    filter(predicate) {
      return [...this.values()].filter(predicate);
    }
  }

  const actor = {
    system: {
      abilities: { str: { mod: 4 }, dex: { mod: 2 } },
      attributes: { prof: 3, hp: { value: 40, max: 55 }, ac: { value: 16 }, spelldc: 15 }
    },
    items: new ItemCollection()
  };
  actor.items.set("manual", {
    name: "Manual Claw",
    type: "weapon",
    system: { activities: { attack: { type: "attack" } } },
    getFlag: () => false
  });
  actor.items.set("utility", {
    name: "Utility",
    type: "feat",
    system: { activities: { utility: { type: "utility" } } },
    getFlag: () => false
  });
  actor.items.set("generated", {
    name: "Generated Bite",
    type: "weapon",
    system: { activities: { attack: { type: "attack" } } },
    getFlag: (scope, key) => scope === MODULE_ID && key === "generated"
  });

  assert.deepEqual(getActorCombatProfile(actor), {
    abilityMods: { str: 4, dex: 2 },
    abilityScores: { str: 10, dex: 10 },
    proficiency: 3,
    cr: 0,
    hpValue: 40,
    hp: 55,
    ac: 16,
    spellDc: 15,
    speed: 0,
    darkvision: 0,
    size: null
  });
  assert.deepEqual(getExistingOffensiveItems(actor).map((item) => item.name), ["Manual Claw"]);
});

test("builds D&D5e 6 actor updates and preserves current HP percentage", () => {
  const actor = {
    system: {
      details: { cr: 2 },
      abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map((ability) => [ability, { value: 10 }])),
      attributes: {
        hp: { value: 20, max: 40 },
        ac: { value: 13, override: null },
        movement: { speeds: { walk: 30 } },
        senses: { ranges: { darkvision: 0 } }
      },
      traits: { size: "med" }
    }
  };
  const foundation = buildFoundationPlan({
    cr: "5",
    foundation: { role: "skirmisher", species: "drow", tier: "standard" },
    primary: { weaponKey: "longbow", abilityOverride: "auto" }
  }, getActorCombatProfile(actor));
  const update = buildFoundationActorUpdate(actor, foundation);

  assert.equal(update["system.details.cr"], 5);
  assert.equal(update["system.attributes.hp.max"], 86);
  assert.equal(update["system.attributes.hp.value"], 43);
  assert.equal(update["system.attributes.ac.override"], 15);
  assert.equal(update["system.abilities.dex.value"], 18);
  assert.equal(update["system.traits.size"], "med");
  assert.equal(update["system.attributes.movement.speeds.walk"], 40);
  assert.equal(update["system.attributes.senses.ranges.darkvision"], 120);

  const crOnly = buildFoundationActorUpdate(actor, foundation, {
    build: true,
    foundation: false,
    boosts: false,
    attacks: true
  });
  assert.deepEqual(crOnly, { "system.details.cr": 5 });

  const statsOnly = buildFoundationActorUpdate(actor, foundation, {
    build: false,
    foundation: true,
    boosts: false,
    attacks: true
  });
  assert.equal(Object.hasOwn(statsOnly, "system.details.cr"), false);
  assert.equal(statsOnly["system.attributes.hp.max"], 86);

  const attacksOnly = buildFoundationActorUpdate(actor, foundation, {
    build: false,
    foundation: false,
    boosts: false,
    attacks: true
  });
  assert.deepEqual(attacksOnly, {});
});

test("builds legacy D&D5e 5 actor paths when nested v6 fields are absent", () => {
  const actor = {
    system: {
      details: { cr: { value: 2 } },
      abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map((ability) => [ability, { value: 10 }])),
      attributes: {
        hp: { value: 40, max: 40 },
        ac: { value: 13, calc: "default", flat: 13 },
        movement: { walk: 30 },
        senses: { darkvision: 0 }
      },
      traits: { size: "med" }
    }
  };
  const foundation = buildFoundationPlan({
    cr: "5",
    foundation: { species: "dwarf" },
    primary: { weaponKey: "mace", abilityOverride: "auto" }
  }, getActorCombatProfile(actor));
  const update = buildFoundationActorUpdate(actor, foundation);

  assert.equal(update["system.details.cr.value"], 5);
  assert.equal(update["system.attributes.ac.calc"], "natural");
  assert.equal(update["system.attributes.ac.flat"], 15);
  assert.equal(update["system.attributes.movement.walk"], 30);
  assert.equal(update["system.attributes.senses.darkvision"], 120);
});

test("replace and undo touch only generated items", async () => {
  let generatedId = 0;
  globalThis.foundry = {
    utils: {
      deepClone: structuredClone,
      randomID: () => `generated-${++generatedId}`
    }
  };

  class ItemCollection extends Map {
    filter(predicate) {
      return [...this.values()].filter(predicate);
    }
  }

  const wrapItem = (source, actor) => ({
    id: source._id,
    name: source.name,
    uuid: `Actor.mock.Item.${source._id}`,
    getFlag: (scope, key) => source.flags?.[scope]?.[key],
    toObject: () => structuredClone(source),
    actor
  });

  const actor = {
    name: "Test NPC",
    type: "npc",
    isOwner: true,
    system: { abilities: { str: { mod: 3 }, dex: { mod: 2 } } },
    items: new ItemCollection(),
    flags: {},
    getFlag(scope, key) {
      return this.flags?.[scope]?.[key];
    },
    async setFlag(scope, key, value) {
      this.flags[scope] ??= {};
      this.flags[scope][key] = structuredClone(value);
    },
    async unsetFlag(scope, key) {
      if (this.flags[scope]) delete this.flags[scope][key];
    },
    async createEmbeddedDocuments(_type, data, options = {}) {
      return data.map((raw) => {
        const source = structuredClone(raw);
        source._id = options.keepId && source._id ? source._id : `item-${++generatedId}`;
        const item = wrapItem(source, this);
        this.items.set(item.id, item);
        return item;
      });
    },
    async deleteEmbeddedDocuments(_type, ids) {
      for (const id of ids) this.items.delete(id);
    }
  };

  const userSource = { _id: "user-item", name: "User Feature", flags: {} };
  const oldSource = {
    _id: "old-forge",
    name: "Old Forge Attack",
    flags: { [MODULE_ID]: { generated: true } }
  };
  actor.items.set(userSource._id, wrapItem(userSource, actor));
  actor.items.set(oldSource._id, wrapItem(oldSource, actor));
  const legacyOperation = { originalItemsData: [], generatedItemIds: ["old-forge"] };
  actor.flags.world = { monsterForgeData: structuredClone(legacyOperation) };

  const plan = buildDamagePlan({
    cr: "2",
    secondaryEnabled: false,
    applyMode: "replace",
    primary: { count: 2, weaponKey: "longsword", extraType: "none" }
  }, { str: 3 });
  plan.boosts = selectBoosts({ selections: { "initiative-bonus": "initiative.pb2" } });

  const applied = await applyPlan(actor, plan);
  assert.equal(applied.replaced, 1);
  assert.equal(applied.boosts, 1);
  assert.ok(actor.items.has("user-item"));
  assert.equal(actor.items.has("old-forge"), false);
  assert.equal(getGeneratedItems(actor).length, 3);
  assert.ok(getGeneratedItems(actor).some((item) => item.name === "Perfect Readiness"));
  assert.equal(actor.getFlag("world", "monsterForgeData"), undefined);
  assert.deepEqual(actor.getFlag(MODULE_ID, "forgeConfig"), plan.config);

  const undone = await undoLastOperation(actor);
  assert.equal(undone.undone, true);
  assert.ok(actor.items.has("user-item"));
  assert.ok(actor.items.has("old-forge"));
  assert.equal(getGeneratedItems(actor).length, 1);
  assert.deepEqual(actor.getFlag("world", "monsterForgeData"), legacyOperation);
  assert.equal(actor.getFlag(MODULE_ID, "forgeConfig"), undefined);

  const appendPlan = buildDamagePlan({
    cr: "2",
    secondaryEnabled: false,
    applyMode: "append",
    primary: { count: 2, weaponKey: "mace", extraType: "none" }
  }, { str: 3 });
  await applyPlan(actor, appendPlan);
  assert.deepEqual(actor.getFlag("world", "monsterForgeData"), legacyOperation);
  assert.ok(actor.items.has("old-forge"));

  await undoLastOperation(actor);
  assert.deepEqual(actor.getFlag("world", "monsterForgeData"), legacyOperation);
  assert.ok(actor.items.has("old-forge"));
  assert.equal(getGeneratedItems(actor).length, 1);
});

test("section-scoped replace and undo preserve disabled generated item groups", async () => {
  let generatedId = 0;
  globalThis.foundry = {
    utils: {
      deepClone: structuredClone,
      randomID: () => `scoped-${++generatedId}`
    }
  };

  class ItemCollection extends Map {
    filter(predicate) {
      return [...this.values()].filter(predicate);
    }
  }

  const wrapItem = (source, actor) => ({
    id: source._id,
    name: source.name,
    uuid: `Actor.scoped.Item.${source._id}`,
    getFlag: (scope, key) => source.flags?.[scope]?.[key],
    toObject: () => structuredClone(source),
    actor
  });
  const actor = {
    name: "Scoped NPC",
    type: "npc",
    isOwner: true,
    system: { abilities: { str: { mod: 3 }, dex: { mod: 2 } }, attributes: { spellcasting: "wis" } },
    async update(changes) {
      assert.deepEqual(Object.keys(changes), ["system.attributes.spellcasting"]);
      this.system.attributes.spellcasting=changes["system.attributes.spellcasting"];
    },
    items: new ItemCollection(),
    flags: {},
    getFlag(scope, key) {
      return this.flags?.[scope]?.[key];
    },
    async setFlag(scope, key, value) {
      this.flags[scope] ??= {};
      this.flags[scope][key] = structuredClone(value);
    },
    async unsetFlag(scope, key) {
      if (this.flags[scope]) delete this.flags[scope][key];
    },
    async createEmbeddedDocuments(_type, data, options = {}) {
      return data.map((raw) => {
        const source = structuredClone(raw);
        source._id = options.keepId && source._id ? source._id : `item-${++generatedId}`;
        const item = wrapItem(source, this);
        this.items.set(item.id, item);
        return item;
      });
    },
    async deleteEmbeddedDocuments(_type, ids) {
      for (const id of ids) this.items.delete(id);
    }
  };

  const oldAttack = {
    _id: "old-attack",
    name: "Old Attack",
    flags: { [MODULE_ID]: { generated: true, kind: "attack" } }
  };
  const oldBoost = {
    _id: "old-boost",
    name: "Old Boost",
    flags: { [MODULE_ID]: { generated: true, kind: "boost" } }
  };
  actor.items.set(oldAttack._id, wrapItem(oldAttack, actor));
  actor.items.set(oldBoost._id, wrapItem(oldBoost, actor));
  actor.flags[MODULE_ID] = { foundation: { sentinel: "unchanged" } };

  const attacksOnly = buildDamagePlan({
    cr: "2",
    applyMode: "replace",
    sections: { build: false, foundation: false, boosts: false, attacks: true },
    primary: { count: 2, weaponKey: "longsword" }
  }, { abilityMods: { str: 3, dex: 2 }, proficiency: 2 });
  const attackResult = await applyPlan(actor, attacksOnly);
  assert.equal(attackResult.replaced, 1);
  assert.equal(attackResult.actorUpdated, false);
  assert.equal(actor.items.has("old-attack"), false);
  assert.equal(actor.items.has("old-boost"), true);
  assert.equal(getGeneratedItems(actor).filter((item) => item.getFlag(MODULE_ID, "kind") === "boost").length, 1);

  await undoLastOperation(actor);
  assert.equal(actor.items.has("old-attack"), true);
  assert.equal(actor.items.has("old-boost"), true);
  assert.equal(getGeneratedItems(actor).length, 2);
  assert.deepEqual(actor.getFlag(MODULE_ID, "foundation"), { sentinel: "unchanged" });

  const legacyOperation = { originalItemsData: [], generatedItemIds: ["legacy"] };
  actor.flags.world = { monsterForgeData: structuredClone(legacyOperation) };
  const boostsOnly = buildDamagePlan({
    cr: "2",
    applyMode: "replace",
    sections: { build: false, foundation: false, boosts: true, spellcasting: false, attacks: false, content: false, otherActions: false },
    primary: { count: 2, weaponKey: "longsword" }
  }, { abilityMods: { str: 3, dex: 2 }, proficiency: 2 });
  boostsOnly.boosts = selectBoosts({ selections: { "initiative-bonus": "initiative.pb2" } });
  const boostResult = await applyPlan(actor, boostsOnly);
  assert.equal(boostResult.replaced, 1);
  assert.equal(boostResult.attacks, 0);
  assert.equal(boostResult.boosts, 1);
  assert.equal(boostResult.actorUpdated, false);
  assert.equal(actor.items.has("old-attack"), true);
  assert.equal(actor.items.has("old-boost"), false);
  assert.deepEqual(actor.getFlag("world", "monsterForgeData"), legacyOperation);

  await undoLastOperation(actor);
  assert.equal(actor.items.has("old-attack"), true);
  assert.equal(actor.items.has("old-boost"), true);
  assert.equal(getGeneratedItems(actor).length, 2);
  assert.deepEqual(actor.getFlag("world", "monsterForgeData"), legacyOperation);
  assert.deepEqual(actor.getFlag(MODULE_ID, "foundation"), { sentinel: "unchanged" });

  // Legacy caster boosts are identified by their original metadata, and old
  // custom trait flags are classified from the stored modifier targets.
  const oldCaster = {_id:"old-caster",name:"Old caster",flags:{[MODULE_ID]:{generated:true,kind:"boost",boostId:"caster.full"}}};
  const oldSpell = {_id:"old-spell",name:"Old spell trait",flags:{[MODULE_ID]:{generated:true,kind:"custom-trait",customTrait:{modifiers:[{target:"spellDc",operation:"add",value:1}]}}}};
  for(const item of [oldCaster,oldSpell])actor.items.set(item._id,wrapItem(item,actor));
  boostsOnly.boosts=selectBoosts({selections:{"initiative-bonus":"initiative.pb2","caster-progression":"caster.full"}});
  await applyPlan(actor,boostsOnly);
  assert.ok(actor.items.has("old-caster"));
  assert.ok(actor.items.has("old-spell"));
  assert.equal(actor.system.attributes.spellcasting,"wis");
  await undoLastOperation(actor);
  const spellOnly=buildDamagePlan({
    cr:"5",applyMode:"replace",
    sections:{build:false,foundation:false,boosts:false,spellcasting:true,attacks:false,content:false,otherActions:false},
    customTraits:[
      {name:"Spell genius",modifiers:[{target:"spellDc",operation:"add",value:"@prof"}]},
      {name:"Mixed",modifiers:[{target:"spellDc",operation:"add",value:1},{target:"initiative",operation:"add",value:1}]}
    ]
  },{});
  spellOnly.foundation=buildFoundationPlan(spellOnly.config);
  spellOnly.spellcastingAbility="int";
  spellOnly.boosts=boostsOnly.boosts;
  const spellResult=await applyPlan(actor,spellOnly);
  assert.equal(spellResult.replaced,2);
  assert.equal(spellResult.boosts,1);
  assert.equal(actor.system.attributes.spellcasting,"int");
  assert.ok(actor.items.has("old-boost"));
  assert.ok(actor.items.has("old-attack"));
  assert.equal(actor.items.has("old-caster"),false);
  assert.equal(actor.items.has("old-spell"),false);
  assert.ok([...actor.items.values()].some(i=>i.name==="Spell genius"));
  assert.ok(![...actor.items.values()].some(i=>i.name==="Mixed"));
  assert.deepEqual(actor.getFlag(MODULE_ID,"foundation"),{sentinel:"unchanged"});
  await undoLastOperation(actor);
  assert.equal(actor.system.attributes.spellcasting,"wis");
  assert.ok(actor.items.has("old-caster"));
  assert.ok(actor.items.has("old-spell"));
  assert.deepEqual(actor.getFlag(MODULE_ID,"foundation"),{sentinel:"unchanged"});
});

test("foundation application and undo restore actor data as one transaction", async () => {
  let generatedId = 0;
  globalThis.foundry = {
    utils: {
      deepClone: structuredClone,
      randomID: () => `foundation-${++generatedId}`
    }
  };

  class ItemCollection extends Map {
    filter(predicate) {
      return [...this.values()].filter(predicate);
    }
  }

  const setPath = (object, path, value) => {
    const parts = path.split(".");
    const deletePart = parts.at(-1);
    if (deletePart.startsWith("-=")) {
      parts.pop();
      const parent = parts.reduce((entry, key) => entry[key], object);
      delete parent[deletePart.slice(2)];
      return;
    }
    const key = parts.pop();
    const parent = parts.reduce((entry, part) => (entry[part] ??= {}), object);
    parent[key] = structuredClone(value);
  };
  const wrapItem = (source, actor) => ({
    id: source._id,
    name: source.name,
    uuid: `Actor.foundation.Item.${source._id}`,
    getFlag: (scope, key) => source.flags?.[scope]?.[key],
    toObject: () => structuredClone(source),
    actor
  });
  const originalSystem = {
    details: { cr: 2 },
    abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map((ability) => [ability, { value: 10, mod: 0 }])),
    attributes: {
      prof: 2,
      hp: { value: 20, max: 40 },
      ac: { value: 13, override: null },
      movement: { speeds: { walk: 30 } },
      senses: { ranges: { darkvision: 0 } }
    },
    traits: { size: "med" }
  };
  const actor = {
    name: "Foundation NPC",
    type: "npc",
    isOwner: true,
    system: structuredClone(originalSystem),
    items: new ItemCollection(),
    flags: {},
    toObject() {
      return { system: structuredClone(this.system), flags: structuredClone(this.flags) };
    },
    getFlag(scope, key) {
      return this.flags?.[scope]?.[key];
    },
    async setFlag(scope, key, value) {
      this.flags[scope] ??= {};
      this.flags[scope][key] = structuredClone(value);
    },
    async unsetFlag(scope, key) {
      if (this.flags[scope]) delete this.flags[scope][key];
    },
    async update(changes) {
      for (const [path, value] of Object.entries(changes)) setPath(this, path, value);
    },
    async createEmbeddedDocuments(_type, data, options = {}) {
      return data.map((raw) => {
        const source = structuredClone(raw);
        source._id = options.keepId && source._id ? source._id : `item-${++generatedId}`;
        const item = wrapItem(source, this);
        this.items.set(item.id, item);
        return item;
      });
    },
    async deleteEmbeddedDocuments(_type, ids) {
      for (const id of ids) this.items.delete(id);
    }
  };

  const config = {
    cr: "5",
    foundation: { mode: "apply", role: "brute", tier: "standard", species: "human" },
    primary: { count: 3, weaponKey: "longsword", extraType: "none" }
  };
  const actorProfile = getActorCombatProfile(actor);
  const foundation = buildFoundationPlan(config, actorProfile);
  const plan = buildDamagePlan(config, getEffectiveActorProfile(foundation, actorProfile), foundation.final);
  plan.foundation = foundation;

  const applied = await applyPlan(actor, plan);
  assert.equal(applied.actorUpdated, true);
  assert.equal(actor.system.details.cr, 5);
  assert.equal(actor.system.attributes.hp.max, 114);
  assert.equal(actor.system.attributes.hp.value, 57);
  assert.equal(actor.system.attributes.ac.override, 13);
  assert.equal(actor.getFlag(MODULE_ID, "foundation").final.hp, 114);

  const undone = await undoLastOperation(actor);
  assert.equal(undone.actorRestored, true);
  assert.deepEqual(actor.system, originalSystem);
  assert.equal(actor.getFlag(MODULE_ID, "foundation"), undefined);
  assert.equal(getGeneratedItems(actor).length, 0);

  const foundationOnly = await applyFoundationPlan(actor, foundation);
  assert.equal(foundationOnly.actorUpdated, true);
  assert.equal(actor.system.details.cr, 5);
  assert.equal(getGeneratedItems(actor).length, 0);
  const foundationUndo = await undoLastOperation(actor);
  assert.equal(foundationUndo.actorRestored, true);
  assert.deepEqual(actor.system, originalSystem);

  const statsOnly = await applyFoundationPlan(actor, foundation, {
    build: false,
    foundation: true,
    boosts: false,
    attacks: false
  });
  assert.equal(statsOnly.actorUpdated, true);
  assert.equal(actor.system.details.cr, 2);
  assert.equal(actor.system.attributes.hp.max, 114);
  await undoLastOperation(actor);
  assert.deepEqual(actor.system, originalSystem);
});
