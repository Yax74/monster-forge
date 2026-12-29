import { normalizeCustomTraits, resolveDynamicTraits, customTraitDelta, customTraitSection } from "./statblock.js";
import { ABILITIES, DAMAGE_TYPES, DIE_SIZES, DEFAULTS, WEAPONS } from "./constants.js";
import { normalizeConfig, planAttack, roundHalf, dieAverage, getCrStats } from "./engine.js";

export const ACTION_GROUPS={action:"Actions",bonus:"Bonus actions",reaction:"Reactions",legendary:"Legendary actions",lair:"Lair actions",onhit:"On-hit features"};
const number=(v,min,max,fallback)=>Number.isFinite(Number(v))&&v!==""?Math.min(max,Math.max(min,Number(v))):fallback;
const clean=(v,n=80)=>String(v??"").trim().slice(0,n);
export function migrateCombat(config={}) {
  if(config.combat && Array.isArray(config.combat.actions))return normalizeCombat(config.combat);
  const c=normalizeConfig(config),actions=[];
  const primary={id:"primary",kind:"attack",category:"action",routine:"Multiattack",weight:c.secondaryEnabled&&c.secondaryMode==="combined"?c.splitPrimary:100,...c.primary};
  actions.push(primary);
  if(c.secondaryEnabled)actions.push({id:"secondary",kind:"attack",category:"action",routine:c.secondaryMode==="alternative"?"Alternative attacks":"Multiattack",weight:c.secondaryMode==="combined"?100-c.splitPrimary:100,...c.secondary});
  if(c.tertiary.enabled)actions.push({...c.tertiary,id:"tertiary",name:c.tertiary.name||(c.tertiary.preset==="custom"?"Special Damage":c.tertiary.preset),kind:"effect",category:"onhit",resolution:c.tertiary.saveAbility==="none"?"automatic":"save",diceOverride:c.tertiary.dice,saveSuccess:"none",targets:1,count:c.tertiary.usesPerRound,weight:0});
  for(const [category,a] of Object.entries(c.otherActions))if(a.enabled)actions.push({...a,id:category,kind:"effect",category,weight:a.share,routine:"",count:1});
  return normalizeCombat({actions,legendaryPool:c.otherActions.legendary.legendaryPool,followCount:c.followCrAttacks});
}
export function normalizeCombat(raw={}) {
  if(typeof raw==="string"){try{raw=JSON.parse(raw);}catch{raw={};}}
  raw=raw??{};
  const seen=new Set();
  const actions=(Array.isArray(raw?.actions)?raw.actions:[]).slice(0,100).map((a,i)=>{
    const id=clean(a.id,64)||"action-"+i;if(seen.has(id))return null;seen.add(id);
    const category=Object.hasOwn(ACTION_GROUPS,a.category)?a.category:"action";
    const kind=["attack","effect","reference"].includes(a.kind)?a.kind:"effect";
    const standard=normalizeConfig({primary:a,otherActions:{[category==="onhit"?"action":category]:{...a,enabled:true}}});
    const fields=kind==="attack"?standard.primary:standard.otherActions[category==="onhit"?"action":category];
    return {...fields,id,kind,category,routine:category==="action"?clean(a.routine,50):"",name:clean(a.name)|| (kind==="attack"?(WEAPONS[fields.weaponKey]?.name??"Custom Attack"):"New ability"),
      description:clean(a.description,1500),weight:number(a.weight,0,100,kind==="attack"?100:10),count:Math.round(number(a.count,1,20,1)),
      resolution:kind==="attack"?"attack":["automatic","save","attack","utility"].includes(a.resolution)?a.resolution:"automatic",
      usesPerRound:number(a.usesPerRound,0,20,1),sourceUuid:clean(a.sourceUuid,250),referenceDpr:a.referenceDpr===""||a.referenceDpr==null?"":number(a.referenceDpr,0,2000,0),
      cooldown:["atWill","recharge","shortRest","longRest"].includes(a.cooldown)?a.cooldown:"atWill",
      recharge:Math.round(number(a.recharge,2,6,5)),uses:Math.round(number(a.uses,1,20,1)),legendaryCost:Math.round(number(a.legendaryCost,1,10,1)),
      attackAbility:ABILITIES.includes(a.attackAbility)?a.attackAbility:"str",attackRange:a.attackRange==="ranged"?"ranged":"melee",
      saveAbility:ABILITIES.includes(a.saveAbility)?a.saveAbility:"dex",dcAbility:ABILITIES.includes(a.dcAbility)?a.dcAbility:"con",
      saveSuccess:a.saveSuccess==="none"?"none":"half",
      diceOverride:a.diceOverride===""||a.diceOverride==null?"":Math.round(number(a.diceOverride,1,100,1)),
      enabled:true};
  }).filter(Boolean);
  return {actions,legendaryPool:Math.round(number(raw.legendaryPool,0,10,3)),followCount:raw.followCount!==false};
}
export function newAction(category="action",kind="attack",id=globalThis.foundry?.utils?.randomID?.()??crypto.randomUUID()){
  return normalizeCombat({actions:[{...DEFAULTS.otherActions[category]??DEFAULTS.otherActions.action,...(kind==="attack"?DEFAULTS.primary:{}),id,kind,category,name:kind==="attack"?"": "New ability",weaponKey:"custom",routine:"",targets:category==="onhit"?1:DEFAULTS.otherActions[category]?.targets??1,weight:category==="action"?100:10,count:1,resolution:kind==="attack"?"attack":"automatic"}]}).actions[0];
}
const choicesFor=actions=>{
  const groups=new Map();
  for(const a of actions){const key=a.routine||a.id;if(!groups.has(key))groups.set(key,{id:key,name:a.routine||a.name,actions:[]});groups.get(key).actions.push(a);}
  return [...groups.values()];
};
export function buildCombatPlan(combat,plan,{estimateReference=()=>null}={}) {
  const config=normalizeCombat(combat),warnings=[],target=plan.target;
  const active=config.actions.filter(a=>a.category==="action"||a.category==="onhit"?plan.config.sections.attacks:plan.config.sections.otherActions);
  const profile=plan.actorProfile;
  const traits=resolveDynamicTraits(normalizeCustomTraits(plan.config.customTraits).filter(t=>plan.config.sections[customTraitSection(t)]),{abilityMods:profile.abilityMods,proficiency:profile.proficiency});
  const mods=traits.flatMap(t=>t.modifiers);
  const impact=plan.boosts?.impact??{};
  const chance=(bonus,type)=>{
    let p=Math.max(.05,Math.min(.95,.65+(bonus-plan.suggestedAttackBonus)*.05));
    const modes=mods.filter(m=>["attack.mode","attack."+type+".mode"].includes(m.target));
    const adv=modes.some(m=>m.operation==="advantage"),dis=modes.some(m=>m.operation==="disadvantage");
    if(adv!==dis)p=adv?1-(1-p)**2:p*p;
    return p;
  };
  const adjustedBonus=(base,type)=>plan.config.accuracyMode==="cr"?plan.suggestedAttackBonus:base+customTraitDelta(traits,"attack",0)+customTraitDelta(traits,"attack."+type,0)+(type.endsWith("sak")?impact.spellAttack??0:impact.weaponAttack??0);

  const main=choicesFor(active.filter(a=>a.category==="action"));
  const sides=active.filter(a=>a.category!=="action");
  const groups=Object.keys(ACTION_GROUPS).filter(k=>k!=="action"&&k!=="onhit");
  const sideWeights=Object.fromEntries(groups.map(k=>[k,Math.max(0,...sides.filter(a=>a.category===k&&a.resolution!=="utility").map(a=>a.weight))]));
  const sideScale=Math.min(1,(main.length?95:100)/Math.max(1,Object.values(sideWeights).reduce((a,b)=>a+b,0)));
  const hitFeatures=sides.filter(a=>a.category==="onhit");
  const onHitBudget=hitFeatures.reduce((sum,a)=>sum+(a.diceOverride||1)*dieAverage(a.die||6)*a.count*(a.resolution==="save"?(a.saveSuccess==="half"?.75:.5):1),0);
  const sideBudget=Object.values(sideWeights).reduce((a,b)=>a+b*sideScale*target/100,0);
  const mainBudget=Math.max(0,target-sideBudget-onHitBudget);
  const rows=[];
  function calculate(a,allocation) {
    const cap=a.category==="legendary"?Math.floor(config.legendaryPool/a.legendaryCost):a.category==="action"||a.category==="bonus"||a.category==="reaction"||a.category==="lair"?1:a.count;
    const freq=a.cooldown==="recharge"?(1+2*(7-a.recharge)/6)/3:a.cooldown==="shortRest"||a.cooldown==="longRest"?Math.min(3,a.uses)/3:1;
    const uses=Math.min(cap,a.category==="action"||a.category==="onhit"?1:a.usesPerRound)*freq;
    const count=a.category==="action"||a.category==="onhit"?a.count:1;
    const mult=uses*count;
    let row={...a,plannedUses:uses,allocated:roundHalf(allocation),average:0,expected:0};
    if(a.kind==="reference"){
      const estimate=a.referenceDpr===""?estimateReference(a.sourceUuid):a.referenceDpr;
      if(estimate==null)warnings.push(a.name+": damage estimate unavailable; enter a manual value if offensive.");
      const damage=typeof estimate==="object"&&estimate!==null?estimate.damage:estimate;
      row.average=Math.max(0,Number(damage)||0)*mult;row.expected=row.average*(typeof estimate==="object"&&estimate!==null?estimate.multiplier:.65);
      row.detail=estimate==null?"Imported · damage unknown":"Imported · "+roundHalf(row.average)+" DPR estimate";
    }else if(a.kind==="attack"){
      const attack=planAttack({...a,count:Math.max(1,count)},allocation/Math.max(.01,a.category==="action"?1:uses),profile);
      row.attack=attack;const type=(attack.weapon.rangeType==="ranged"?"r":"m")+(attack.weapon.classification==="spell"?"sak":"wak");
      row.average=attack.averagePerRound*uses;
      const bonus=adjustedBonus(attack.attackBonus,type);
      row.expected=Math.max(0,row.average+customTraitDelta(traits,"damage."+type,0)*mult)*chance(bonus,type);
      row.detail=attack.formula+" · "+(bonus>=0?"+":"")+bonus+" to hit";
    }else if(a.resolution==="utility"){row.detail=a.description||"Utility · no damage";}
    else {
      const save=a.resolution==="save"?(a.saveSuccess==="half"?.75:.5):1;
      const targets=a.resolution==="attack"?1:a.targets;
      const fixed=a.resolution==="attack"?profile.abilityMods[a.attackAbility]||0:0;
      const recommended=Math.max(1,Math.round((allocation/Math.max(.01,a.category==="action"?count:mult)-fixed)/(dieAverage(a.die)*targets*save)));
      row.dice=a.diceOverride===""?recommended:a.diceOverride;row.recommendedDice=recommended;
      row.average=Math.max(0,(row.dice*dieAverage(a.die)*targets*save+fixed)*mult);
      const type=(a.attackRange==="ranged"?"r":"m")+"wak";
      row.expected=a.resolution==="attack"?Math.max(0,row.average+customTraitDelta(traits,"damage."+type,0)*mult)*chance(adjustedBonus(fixed+profile.proficiency,type),type):row.average*(a.category==="onhit"?.65:1);
      row.detail=row.dice+"d"+a.die+" "+a.damageType+(a.resolution==="save"?" · "+a.saveAbility.toUpperCase()+" save":"");
    }
    row.average=roundHalf(row.average);row.expected=roundHalf(row.expected);
    rows.push(row);return row;
  }
  const mainGroups=main.map(g=>{
    const total=g.actions.reduce((s,a)=>s+(a.resolution==="utility"?0:a.weight),0)||1;
    const members=g.actions.map(a=>calculate(a,mainBudget*a.weight/total));
    const duration=Math.min(1,...members.map(a=>a.plannedUses));
    // The routine is an alternative to the other main options, not additive.
    return {...g,actions:members,average:members.reduce((s,a)=>s+(a.plannedUses?a.average/a.plannedUses*duration:0),0),expected:members.reduce((s,a)=>s+(a.plannedUses?a.expected/a.plannedUses*duration:0),0),duration};
  });
  for(const a of sides)calculate(a,a.category==="onhit"?(a.diceOverride||1)*dieAverage(a.die)*a.count:sideWeights[a.category]*sideScale*target/100);
  const maxOf=(group,property)=>Math.max(0,...rows.filter(a=>a.category===group).map(a=>a[property]));
  // A bounded knapsack estimates combinations of legendary choices sharing a
  // pool. Frequency is averaged over three rounds; it is not a full simulator.
  function legendaryTotal(property){
    const pool=config.legendaryPool,dp=Array(pool+1).fill(0);
    for(const a of rows.filter(a=>a.category==="legendary"&&a.plannedUses>0)){
      const cap=Math.min(Math.floor(pool/a.legendaryCost),Math.ceil(a.usesPerRound));
      const value=a[property]/Math.max(1,cap);
      for(let j=0;j<cap;j++)for(let p=pool;p>=a.legendaryCost;p--)dp[p]=Math.max(dp[p],dp[p-a.legendaryCost]+value);
    }
    return dp[pool];
  }
  const sideTotal=property=>groups.reduce((s,k)=>s+(k==="legendary"?legendaryTotal(property):maxOf(k,property)),0);
  const hitTotal=property=>mainGroups.length?rows.filter(a=>a.category==="onhit").reduce((s,a)=>s+a[property],0):0;
  // On-hit features only contribute to a main routine that can actually hit.
  const mainWithHit=property=>{
    const result=g=>g[property]+(g.actions.some(a=>a.kind==="attack"||a.resolution==="attack")?hitTotal(property)*g.duration:0);
    const fallback=Math.max(0,...mainGroups.filter(g=>g.duration>=1).map(result));
    return Math.max(0,...mainGroups.map(g=>result(g)+fallback*(1-g.duration)));
  };
  const average=roundHalf(mainWithHit("average")+sideTotal("average"));
  const expected=roundHalf(mainWithHit("expected")+sideTotal("expected"));
  if(mainGroups.length>1)warnings.push("Alternative main routines are compared, not added. Recharge and limited uses are encounter estimates.");
  if(sides.some(a=>a.category==="legendary"))warnings.push("Legendary options share one pool; the estimate selects affordable combinations instead of summing all options.");
  if(Math.abs(average-target)>Math.max(2,target*.1))warnings.push("Action budget differs from target by "+roundHalf(average-target)+" DPR.");
  return {config,rows,routines:mainGroups,average,expected,warnings,mainBudget,sideBudget};
}
