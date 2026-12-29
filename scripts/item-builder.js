import { MODULE_ID, MODULE_VERSION, RIDERS } from "./constants.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function damagePart(number, denomination, type, idFactory) {
  return {
    _id: idFactory(),
    number,
    denomination,
    bonus: "",
    types: [type],
    custom: { enabled: false, formula: "" },
    scaling: { mode: "", number: 1, formula: "" }
  };
}

function activityActivation(type, condition = "") {
  return { type, value: type === "action" ? 1 : null, condition, override: true };
}

function saveDc(plan, ability) {
  if (plan.config.saveDcMode === "cr") {
    return { calculation: "", formula: String(plan.suggestedSaveDc) };
  }
  return { calculation: ability, formula: "" };
}

function moduleFlags(setId, kind, role) {
  return {
    [MODULE_ID]: {
      generated: true,
      version: MODULE_VERSION,
      setId,
      kind,
      role
    }
  };
}

function buildAttackActivity(attack, plan, idFactory, triggeredActivityId = null) {
  const id = idFactory();
  const extraParts = attack.dice.extraDice > 0 && attack.extraType !== "none"
    ? [damagePart(attack.dice.extraDice, Number(attack.extraDie), attack.extraType, idFactory)]
    : [];
  const useFlatBonus = plan.config.accuracyMode === "cr";

  const data = {
    _id: id,
    type: "attack",
    name: "Attack",
    sort: 0,
    activation: activityActivation("action"),
    attack: {
      ability: attack.weapon.ability,
      bonus: useFlatBonus ? String(plan.suggestedAttackBonus) : "",
      critical: { threshold: null },
      flat: useFlatBonus,
      type: {
        value: attack.weapon.rangeType,
        classification: attack.weapon.classification
      }
    },
    damage: {
      critical: { bonus: "" },
      includeBase: true,
      parts: extraParts
    }
  };

  if (triggeredActivityId) {
    data.midiProperties = {
      triggeredActivityId,
      triggeredActivityConditionText: "",
      triggeredActivityTargets: "hitTargets",
      triggeredActivityRollAs: "self",
      triggeredActivityConsume: false,
      triggeredActivityConfigure: false
    };
  }

  return {
    id,
    data
  };
}

function buildRiderActivity(attack, plan, idFactory, effectId = null) {
  if (!attack.rider || attack.rider === "none") return null;
  const id = idFactory();
  const effects = effectId ? [{ _id: effectId, onSave: false }] : [];
  return {
    id,
    data: {
      _id: id,
      type: "save",
      name: `${RIDERS[attack.rider] ?? attack.rider} Save`,
      sort: 10,
      activation: activityActivation("special", `After ${attack.weapon.name} hits`),
      effects,
      appliedEffects: effectId ? [effectId] : [],
      save: {
        ability: [attack.saveAbility],
        dc: saveDc(plan, attack.weapon.ability)
      },
      damage: { onSave: "none", parts: [] }
    }
  };
}

function riderSaveDcFormula(attack, plan) {
  return plan.config.saveDcMode === "cr"
    ? String(plan.suggestedSaveDc)
    : `@abilities.${attack.weapon.ability}.dc`;
}

function buildRiderEffect(attack, effectId, plan) {
  const label = RIDERS[attack.rider] ?? attack.rider;
  const isBurning = attack.rider === "burning";
  const burn = plan.config.burningDamage ?? { dice: 1, die: 6, timing: "end" };
  const ongoingFormula = `${burn.dice}d${burn.die}`;
  const timingLabel = burn.timing === "start" ? "start" : "end";
  return {
    _id: effectId,
    name: label,
    img: isBurning ? "icons/svg/fire.svg" : `systems/dnd5e/icons/svg/statuses/${attack.rider}.svg`,
    type: "base",
    system: { changes: [] },
    changes: [],
    disabled: false,
    duration: {
      startTime: null,
      seconds: null,
      combat: null,
      rounds: null,
      turns: null,
      startRound: null,
      startTurn: null
    },
    description: isBurning
      ? `<p>The target takes ${ongoingFormula} fire damage at the ${timingLabel} of each of its turns, then repeats the ${attack.saveAbility.toUpperCase()} save against this effect's DC. On a success, the flames are extinguished.</p>`
      : `<p>Applied by ${escapeHtml(attack.weapon.name)} after a failed ${attack.saveAbility.toUpperCase()} saving throw. Remove the condition when its rules allow.</p>`,
    transfer: false,
    statuses: isBurning ? [] : [attack.rider],
    flags: isBurning && plan.config.riderAutomation === "midi"
      ? {
          "midi-qol": {
            OverTime: `turn=${burn.timing}, damageRoll=${ongoingFormula}, damageType=fire, saveDC=${riderSaveDcFormula(attack, plan)}, saveAbility=${attack.saveAbility}, saveCount=1-, damageBeforeSave=true, label=Burning`
          }
        }
      : {}
  };
}

export function buildWeaponItem(attack, plan, { idFactory, setId, role }) {
  const automateRider = plan.config.riderAutomation === "midi" && attack.rider !== "none";
  const effectId = attack.rider !== "none" ? idFactory() : null;
  const riderActivity = buildRiderActivity(attack, plan, idFactory, effectId);
  const attackActivity = buildAttackActivity(attack, plan, idFactory, automateRider ? riderActivity?.id : null);
  const activities = { [attackActivity.id]: attackActivity.data };
  if (riderActivity) activities[riderActivity.id] = riderActivity.data;
  const effects = effectId ? [buildRiderEffect(attack, effectId, plan)] : [];

  const riderText = riderActivity
    ? attack.rider === "burning"
      ? `<p><strong>Burning.</strong> On a hit, the target must succeed on a [[/save activity=${riderActivity.id} format=long]] or catch fire. The flames deal ${plan.config.burningDamage.dice}d${plan.config.burningDamage.die} fire damage at the ${plan.config.burningDamage.timing} of each of the target's turns; it repeats the save then, ending the effect on a success.</p>`
      : `<p><strong>Rider.</strong> On a hit, the target must succeed on a [[/save activity=${riderActivity.id} format=long]] or be &Reference[condition=${attack.rider}].</p>`
    : "";

  return {
    name: attack.weapon.name,
    type: "weapon",
    img: attack.weapon.img,
    flags: moduleFlags(setId, "attack", role),
    effects,
    system: {
      description: {
        value: `<p>[[/attack extended]]. [[/damage extended]]</p>${riderText}`,
        chat: "",
        unidentified: ""
      },
      type: { value: attack.weapon.weaponType, baseItem: "" },
      properties: attack.weapon.properties,
      range: {
        value: attack.weapon.range.value ?? null,
        long: attack.weapon.range.long ?? null,
        reach: attack.weapon.rangeType === "melee" ? attack.weapon.range.value ?? 5 : null,
        units: attack.weapon.range.units ?? "ft"
      },
      equipped: true,
      proficiency: { multiplier: 1 },
      damage: {
        base: {
          number: attack.dice.baseDice,
          denomination: attack.weapon.die,
          bonus: "",
          types: [attack.weapon.damageType],
          custom: { enabled: false, formula: "" },
          scaling: { mode: "", number: 1, formula: "" }
        }
      },
      activities
    }
  };
}

export function buildTertiaryItem(plan, { idFactory, setId }) {
  const tertiary = plan.config.tertiary;
  if (!tertiary.enabled) return null;
  const id = idFactory();
  const name = tertiary.name?.trim()
    || (tertiary.preset === "custom" ? "Special Damage" : tertiary.preset);
  const damage = damagePart(tertiary.dice, tertiary.die, tertiary.damageType, idFactory);
  const hasSave = tertiary.saveAbility !== "none";
  const activity = {
    _id: id,
    type: hasSave ? "save" : "damage",
    name,
    sort: 0,
    activation: activityActivation("special", "After a successful hit"),
    consumption: { targets: [{ type: "itemUses", value: "1", target: "" }] },
    damage: hasSave
      ? { onSave: "none", parts: [damage] }
      : { critical: { allow: false, bonus: "" }, parts: [damage] }
  };
  if (hasSave) {
    activity.save = {
      ability: [tertiary.saveAbility],
      dc: saveDc(plan, tertiary.dcAbility)
    };
  }

  const description = hasSave
    ? `<p>After it hits with an attack, the creature can use this feature. The target must make a [[/save activity=${id} format=long]]. On a failed save, it takes [[/damage activity=${id} format=long]].</p>`
    : `<p>After it hits with an attack, the creature can deal [[/damage activity=${id} format=long]].</p>`;

  return {
    name,
    type: "feat",
    img: "icons/magic/death/projectile-skull-flaming-green.webp",
    flags: moduleFlags(setId, "tertiary", "tertiary"),
    system: {
      description: {
        value: description,
        chat: "",
        unidentified: ""
      },
      type: { value: "monster" },
      uses: {
        spent: 0,
        max: String(tertiary.usesPerRound),
        recovery: [{ period: "turnStart", type: "recoverAll" }]
      },
      activities: { [id]: activity }
    }
  };
}

export function buildOtherActionItem(action, category, plan, { idFactory, setId }) {
  if (!action?.enabled) return null;
  const id = idFactory();
  const save = action.resolution === "save";
  const attackRoll = action.resolution === "attack";
  const activationType = category === "action" ? "action" : category;
  const descriptionLine = category === "lair"
    ? "On initiative count 20 (losing initiative ties), the creature takes one lair action option. It can’t do so while incapacitated or surprised."
    : category === "action"
      ? "The creature uses this action instead of Multiattack."
      : category === "legendary"
        ? `The creature can take this legendary action at the end of another creature’s turn, spending ${action.legendaryCost} legendary action${action.legendaryCost === 1 ? "" : "s"}. It regains spent legendary actions at the start of its turn.`
        : "";
  const targetText = !attackRoll && action.area !== "none"
    ? `each creature in a ${action.areaSize}-foot ${action.area}`
    : !attackRoll && action.targets > 1 ? `each of up to ${action.targets} targets` : "one target";
  const sentence = attackRoll
    ? `The creature makes a ${action.attackRange} attack against ${targetText} ([[/attack activity=${id} format=long]]). On a hit, it deals [[/damage activity=${id} format=long]].`
    : save
    ? `${targetText[0].toUpperCase()}${targetText.slice(1)} must make a [[/save activity=${id} format=long]]. On a failed save, it takes [[/damage activity=${id} format=long]]${action.saveSuccess === "half" ? "; on a success, it takes half as much damage" : "; on a success, it takes no damage"}.`
    : `The creature deals [[/damage activity=${id} format=long]] to ${targetText}.`;
  const activity = {
    _id: id,
    type: attackRoll ? "attack" : save ? "save" : "damage",
    name: action.name,
    sort: 0,
    activation: { ...activityActivation(activationType), value: category === "legendary" ? action.legendaryCost : activationType === "action" ? 1 : null },
    damage: save
      ? { onSave: action.saveSuccess, parts: [damagePart(action.dice, action.die, action.damageType, idFactory)] }
      : { critical: { allow: false, bonus: "" }, includeBase: false, parts: [damagePart(action.dice, action.die, action.damageType, idFactory)] }
  };
  if (attackRoll) {
    const damage = damagePart(action.dice, action.die, action.damageType, idFactory);
    damage.bonus = `@abilities.${action.attackAbility}.mod`;
    activity.damage.parts = [damage];
    activity.attack = {
      ability: action.attackAbility,
      bonus: plan.config.accuracyMode === "cr" ? String(plan.suggestedAttackBonus) : "",
      critical: { threshold: null },
      flat: plan.config.accuracyMode === "cr",
      type: { value: action.attackRange, classification: "weapon" }
    };
    activity.range = { value: action.range, long: null, units: "ft" };
  }
  if (!attackRoll && action.area !== "none") {
    activity.target = {
      affects: { type: "creature", count: String(action.targets) },
      template: { contiguous: false, type: action.area, size: String(action.areaSize), width: "", height: "", units: "ft" }
    };
  } else {
    activity.target = { affects: { type: "creature", count: String(attackRoll ? 1 : action.targets) } };
  }
  if (save) activity.save = { ability: [action.saveAbility], dc: saveDc(plan, action.dcAbility) };
  if (action.cooldown !== "atWill") {
    activity.consumption = { targets: [{ type: "itemUses", value: "1", target: "" }] };
  }
  let uses = { spent: 0, max: "", recovery: [] };
  if (action.cooldown === "recharge") {
    uses = { spent: 0, max: "1", recovery: [{ period: "recharge", type: "recoverAll", formula: String(action.recharge) }] };
  } else if (action.cooldown === "shortRest" || action.cooldown === "longRest") {
    uses = { spent: 0, max: String(action.uses), recovery: [{ period: action.cooldown === "shortRest" ? "sr" : "lr", type: "recoverAll" }] };
  }

  return {
    name: action.name,
    type: "feat",
    img: category === "lair" ? "icons/environment/settlement/castle.webp" : "icons/skills/melee/strike-sword-steel-yellow.webp",
    flags: moduleFlags(setId, "other-action", category),
    system: {
      description: { value: `<p>${[descriptionLine, sentence].filter(Boolean).join(" ")}</p>`, chat: "", unidentified: "" },
      type: { value: "monster", subtype: "" },
      uses,
      activities: { [id]: activity }
    }
  };
}

export function buildMultiattackItem(plan, createdWeapons, { idFactory, setId }) {
  const id = idFactory();
  const primary = createdWeapons[0];
  const secondary = createdWeapons[1];
  const countLabel = (count) => [
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"
  ][count] ?? String(count);
  const link = (item) => `@UUID[${item.uuid}]{${escapeHtml(item.name)}}`;
  const clause = (item, count) => `${countLabel(count)} attack${count === 1 ? "" : "s"} with its ${link(item)}`;
  let sentence;

  if (secondary && plan.config.secondaryMode === "alternative") {
    sentence = plan.primary.count === plan.secondary.count
      ? `The creature makes ${countLabel(plan.primary.count)} attack${plan.primary.count === 1 ? "" : "s"} with either its ${link(primary)} or its ${link(secondary)}.`
      : `The creature makes ${clause(primary, plan.primary.count)} or ${clause(secondary, plan.secondary.count)}.`;
  } else {
    sentence = `The creature makes ${clause(primary, plan.primary.count)}`;
    if (secondary) sentence += ` and ${clause(secondary, plan.secondary.count)}`;
    sentence += ".";
  }

  if (plan.config.tertiary.enabled) {
    const tertiaryName = plan.config.tertiary.name?.trim()
      || (plan.config.tertiary.preset === "custom" ? "Special Damage" : plan.config.tertiary.preset);
    sentence += ` It can also use ${escapeHtml(tertiaryName)} up to ${plan.config.tertiary.usesPerRound} time(s) during those attacks.`;
  }

  return {
    name: "Multiattack",
    type: "feat",
    img: "icons/skills/melee/unarmed-punch-fist.webp",
    flags: moduleFlags(setId, "multiattack", "multiattack"),
    system: {
      description: {
        value: `<p>${sentence}</p>`,
        chat: "",
        unidentified: ""
      },
      type: { value: "monster" },
      activities: {
        [id]: {
          _id: id,
          type: "utility",
          name: "Use Multiattack",
          sort: 0,
          activation: activityActivation("action")
        }
      }
    }
  };
}

// Action rows share the legacy activity builders, but are keyed by stable draft IDs.
export function buildCombatRowItem(row,plan,{idFactory,setId}){
  const category=row.category==="onhit"?"special":row.category;
  let data;
  if(row.kind==="attack"){
    data=buildWeaponItem(row.attack,plan,{idFactory,setId,role:row.id});
    const activity=Object.values(data.system.activities).find(a=>a.type==="attack");
    activity.activation={...activityActivation(category,row.description||""),value:category==="legendary"?row.legendaryCost:category==="action"?1:null};
    if(row.cooldown!=="atWill"){
      data.system.uses=row.cooldown==="recharge"?{spent:0,max:"1",recovery:[{period:"recharge",type:"recoverAll",formula:String(row.recharge)}]}:{spent:0,max:String(row.uses),recovery:[{period:row.cooldown==="shortRest"?"sr":"lr",type:"recoverAll"}]};
      activity.consumption={targets:[{type:"itemUses",value:"1",target:""}]};
    }
  }else if(row.resolution==="utility"){
    const id=idFactory();
    data={name:row.name,type:"feat",img:"icons/svg/aura.svg",system:{type:{value:"monster"},description:{value:"<p>"+escapeHtml(row.description||row.name)+"</p>"},activities:{[id]:{_id:id,type:"utility",name:row.name,activation:{...activityActivation(category),value:category==="legendary"?row.legendaryCost:category==="action"?1:null}}}}};
    if(row.cooldown!=="atWill"){data.system.uses=row.cooldown==="recharge"?{spent:0,max:"1",recovery:[{period:"recharge",type:"recoverAll",formula:String(row.recharge)}]}:{spent:0,max:String(row.uses),recovery:[{period:row.cooldown==="shortRest"?"sr":"lr",type:"recoverAll"}]};data.system.activities[id].consumption={targets:[{type:"itemUses",value:"1",target:""}]};}
  }else{
    data=buildOtherActionItem({...row,enabled:true},category,plan,{idFactory,setId});
    if(row.category==="onhit"){const activity=Object.values(data.system.activities)[0];activity.activation=activityActivation("special","After a successful hit");}
  }
  data.name=row.name;
  data.flags??={};data.flags[MODULE_ID]={...(data.flags[MODULE_ID]??{}),generated:true,kind:["action","onhit"].includes(row.category)?"attack":"other-action",role:row.id,actionId:row.id,setId,category:row.category};
  if(row.description&&row.resolution!=="utility")data.system.description.value+="<p>"+escapeHtml(row.description)+"</p>";
  return data;
}
export function buildRoutineItem(routine,items,{idFactory,setId,actorUuid}){
  if(!routine.actions.length)return null;
  // A single standalone action does not require an extra Multiattack item.
  if(routine.actions.length===1&&routine.actions[0].count===1)return null;
  const id=idFactory();
  const clauses=routine.actions.map(row=>{
    const item=items.get(row.id);
    if(!item)throw Error("Missing routine action: "+row.name);
    const uuid=item.uuid??actorUuid+".Item."+item._id;
    return row.count+" × @UUID["+uuid+"]{"+escapeHtml(row.name)+"}";
  });
  return {name:routine.actions.length===1&&!routine.actions[0].routine?routine.name+" routine":routine.name,type:"feat",img:"icons/skills/melee/unarmed-punch-fist.webp",flags:{[MODULE_ID]:{generated:true,kind:"multiattack",role:routine.id,routineId:routine.id,setId}},
    system:{type:{value:"monster"},description:{value:"<p>The creature uses "+clauses.join(" and ")+".</p>"},activities:{[id]:{_id:id,type:"utility",name:routine.name,activation:activityActivation("action")}}}};
}
