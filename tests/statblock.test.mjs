import test from "node:test";
import assert from "node:assert/strict";
import { buildCustomTraitItem, buildNpcFieldsUpdate, normalizeCustomTraits, readNpcFields, customTraitDelta, modifierRegistry } from "../scripts/statblock.js";
import { expectedDamageEstimate } from "../scripts/statblock-ui.js";
import { buildDamagePlan, mergeDefaults } from "../scripts/engine.js";
import { buildFoundationPlan } from "../scripts/foundation.js";
import { buildFoundationActorUpdate, applyPlan, undoLastOperation } from "../scripts/actor-service.js";
import { reconcileLiveFoundation } from "../scripts/app.js";
const traits=[{id:"trait",name:"Veteran",modifiers:[{target:"initiative",operation:"add",value:2},{target:"attack.mwak",operation:"add",value:1},{target:"ac",operation:"add",value:2},{target:"save.wis.mode",operation:"advantage",value:999}]}];

test("custom trait registry validates targets and emits native 6.x changes",()=>{
  const normalized=normalizeCustomTraits([...traits,{name:"Bad",modifiers:[{target:"__proto__",operation:"add",value:99},{target:"hp",operation:"arbitrary",value:9}]}]);
  assert.equal(normalized.length,1);
  const data=buildCustomTraitItem(normalized[0],{idFactory:()=>"id",setId:"set",acOverride:true});
  assert.equal(data.flags["monster-forge"].kind,"custom-trait");
  assert.equal(data.effects[0].transfer,true);
  const changes=data.effects[0].system.changes;
  assert.deepEqual(changes.map(c=>[c.key,c.type,c.value]),[
    ["system.attributes.init.roll.bonus","add","2"],
    ["system.rolls.attack.mwak.bonus","add","1"],
    ["system.attributes.ac.override","add","2"],
    ["system.abilities.wis.save.roll.mode","add","1"]
  ]);
  assert.equal(customTraitDelta(normalized,"ac",17),2);
  assert.equal(buildCustomTraitItem(traits[0],{idFactory:()=>"id",setId:"set"}).effects[0].system.changes[2].key,"system.attributes.ac.bonus");
  assert.ok(Object.keys(modifierRegistry()).length>50);
});
test("read and write extra statblock fields using raw source, preserving existing speed formula",()=>{
  const actor={_source:{system:{attributes:{movement:{speeds:{fly:"@abilities.dex.value + 20"},hover:true},senses:{ranges:{truesight:30}},init:{roll:{bonus:"2"}}},abilities:{str:{proficient:1}},skills:{ath:{value:2}},resources:{legres:{max:3,spent:2}},traits:{dr:{value:["fire"],custom:"silver"},languages:{value:["common"]}}}},system:{attributes:{init:{roll:{bonus:"5"}}}}};
  const fields=readNpcFields(actor);
  assert.equal(fields.initiative,"2");
  assert.equal(fields.skills.ath,2);
  fields.legendaryResistance=1;
  const update=buildNpcFieldsUpdate(actor,fields);
  assert.equal(update["system.attributes.movement.speeds.fly"],"@abilities.dex.value + 20");
  assert.equal(update["system.attributes.senses.ranges.truesight"],30);
  assert.equal(update["system.abilities.str.proficient"],1);
  assert.equal(update["system.skills.ath.value"],2);
  assert.equal(update["system.resources.legres.spent"],1);
  assert.deepEqual(update["system.traits.dr.value"],["fire"]);
});
test("foundation section gating also gates additional actor fields",()=>{
  const config=mergeDefaults({}, "5");
  const foundation=buildFoundationPlan(config);
  const actor={system:{attributes:{hp:{max:10,value:10},ac:{override:null},movement:{speeds:{}},senses:{ranges:{}}}}};
  const fields={initiative:"3"};
  assert.equal(buildFoundationActorUpdate(actor,foundation,config.sections,fields)["system.attributes.init.roll.bonus"],"3");
  assert.equal(buildFoundationActorUpdate(actor,foundation,{...config.sections,foundation:false},fields)["system.attributes.init.roll.bonus"],undefined);
});
test("damage dice overrides retain a fixed count until reset and increase output without rebudget",()=>{
  const config=mergeDefaults({}, "5");
  const base=buildDamagePlan(config,{str:3,prof:3});
  const edited=buildDamagePlan({...config,primary:{...config.primary,diceOverride:base.primary.dice.baseDice+2}},{str:3,prof:3});
  assert.equal(edited.primary.dice.baseDice,base.primary.dice.baseDice+2);
  assert.ok(edited.generatedAchieved>base.generatedAchieved);
  const reset=buildDamagePlan({...config,primary:{...config.primary,diceOverride:""}},{str:3,prof:3});
  assert.equal(reset.primary.dice.baseDice,base.primary.dice.baseDice);
  const withBonus={...config,otherActions:{...config.otherActions,bonus:{...config.otherActions.bonus,enabled:true,share:20,diceOverride:7}}};
  assert.equal(buildDamagePlan(withBonus,{str:3,prof:3}).otherActions.bonus.dice,7);
});
test("three-round reference damage includes custom attack modifiers only with actor-derived numeric attacks",()=>{
  const config=mergeDefaults({accuracyMode:"actor"},"5");
  const plan=buildDamagePlan(config,{str:3,prof:3});
  plan.foundation=buildFoundationPlan(config);
  const baseline=expectedDamageEstimate(plan,[]);
  const boosted=expectedDamageEstimate(plan,traits);
  assert.ok(boosted.average>baseline.average);
  const flat=buildDamagePlan({...config,accuracyMode:"cr"},{str:3,prof:3});
  flat.foundation=plan.foundation;
  assert.equal(expectedDamageEstimate(flat,traits).average,expectedDamageEstimate(flat,[]).average);
});
test("reopening preserves user-changed raw attributes but keeps unchanged automatic values",()=>{
  const config=mergeDefaults({}, "5");
  const baseline=buildFoundationPlan(config);
  const actor={_source:{system:{attributes:{hp:{max:baseline.final.hp+5},ac:{override:baseline.final.ac}},abilities:Object.fromEntries(Object.entries(baseline.abilities).map(([k,v])=>[k,{value:v}]))}},getFlag:()=>({final:baseline.final,abilities:baseline.abilities,body:baseline.body})};
  reconcileLiveFoundation(actor,config);
  assert.equal(config.foundation.overrides.hp,baseline.final.hp+5);
  assert.equal(config.foundation.overrides.ac,"");
  assert.equal(config.foundation.overrides.abilities.str,"");
});
test("custom traits participate in section-scoped replacement and undo",async()=>{
  let n=0;
  globalThis.foundry={utils:{randomID:()=>String(++n),deepClone:structuredClone}};
  class Items extends Map{filter(fn){return [...this.values()].filter(fn);}}
  const wrap=data=>({id:data._id,name:data.name,toObject:()=>structuredClone(data),getFlag:(scope,key)=>data.flags?.[scope]?.[key]});
  const actor={name:"NPC",type:"npc",isOwner:true,system:{},items:new Items(),flags:{},getFlag(scope,key){return this.flags[scope]?.[key]},async setFlag(scope,key,value){(this.flags[scope]??={})[key]=structuredClone(value)},async unsetFlag(scope,key){delete this.flags[scope]?.[key]},async createEmbeddedDocuments(type,items,options={}){return items.map(item=>{const raw={...structuredClone(item),_id:options.keepId&&item._id?item._id:String(++n)};const doc=wrap(raw);this.items.set(doc.id,doc);return doc;})},async deleteEmbeddedDocuments(type,ids){ids.forEach(id=>this.items.delete(id));}};
  actor.items.set("unrelated",wrap({_id:"unrelated",name:"Unrelated",flags:{}}));
  const sections={build:false,foundation:false,attacks:false,otherActions:false,boosts:true,content:true};
  const plan=buildDamagePlan({sections,customTraits:traits},{});
  await applyPlan(actor,plan);
  assert.equal([...actor.items.values()].filter(i=>i.getFlag("monster-forge","kind")==="custom-trait").length,1);
  await applyPlan(actor,plan);
  assert.equal(actor.items.size,2);
  await undoLastOperation(actor);
  assert.equal(actor.items.size,2);
  assert.ok(actor.items.has("unrelated"));
});

test("compact statblock summarizes drafted saves, expertise, senses and passive perception", async()=>{
  const {sheetStatSummary}=await import("../scripts/statblock-ui.js");
  const fields={saveProficiencies:{str:1},skills:{ath:2,prc:.5},movement:{fly:"40",climb:"@abilities.str.value"},senses:{blindsight:10},hover:true};
  const foundation={abilities:{str:18,dex:12,con:16,int:10,wis:12,cha:14},proficiency:3,body:{speed:30,darkvision:60}};
  const modifiers=[{name:"Keen",modifiers:[{target:"skill.prc",operation:"add",value:2},{target:"passive.prc",operation:"add",value:1},{target:"skill.prc.mode",operation:"advantage",value:1}]}];
  const summary=sheetStatSummary({npcFields:fields},foundation,modifiers);
  assert.equal(summary.saveSummary,"Strength +7");
  assert.equal(summary.skillSummary,"Athletics +10, Perception +4");
  assert.equal(summary.senseSummary,"Darkvision 60 ft, Blindsight 10 ft, Passive Perception 20");
  assert.equal(summary.movementSummary,"Walk 30 ft, Climb (formula), Fly 40 ft, Hover");
  assert.equal(summary.abilityMods.str,4);
});

test("native AC modes clear flat override, use persisted 6.x calculation fields, and preserve native custom formulas",async()=>{
  const {nativeAcMode,nativeAcUpdate,estimateNativeAc}=await import("../scripts/foundation.js");
  const base=mergeDefaults({foundation:{acMode:"equipped",overrides:{ac:17,abilities:{dex:16}}}},"5");
  const plan=buildFoundationPlan(base);
  const armor={id:"mail",type:"equipment",system:{type:{value:"medium"},armor:{value:15,dex:2},equipped:true}};
  const shield={id:"shield",type:"equipment",system:{type:{value:"shield"},armor:{value:2},equipped:true}};
  assert.equal(estimateNativeAc(plan,{items:[armor,shield]}),19);
  assert.deepEqual(nativeAcUpdate(plan),{"system.attributes.ac.override":null,"system.attributes.ac.calcs":["armored","unarmored"],"system.attributes.ac.formulas":[]});
  const natural=buildFoundationPlan({...base,foundation:{...base.foundation,acMode:"natural"}});
  assert.equal(nativeAcUpdate(natural)["system.attributes.ac.flat"],17);
  assert.equal(estimateNativeAc(natural,{items:[armor,shield]}),19);
  const custom=buildFoundationPlan({...base,foundation:{...base.foundation,acMode:"custom",acFormula:"12 + @abilities.dex.mod"}});
  assert.equal(nativeAcUpdate(custom)["system.attributes.ac.formulas"][0].formula,"12 + @abilities.dex.mod");
  assert.throws(()=>nativeAcUpdate(buildFoundationPlan({...base,foundation:{...base.foundation,acMode:"custom"}})),/custom AC formula/);
  assert.deepEqual(nativeAcUpdate(buildFoundationPlan({...base,foundation:{...base.foundation,acMode:"preserve"}})),{});
  assert.equal(nativeAcMode({override:17,calcs:["armored","unarmored"]}),"flat");
  assert.equal(nativeAcMode({override:null,calcs:["armored","unarmored"]}),"equipped");
  assert.equal(nativeAcMode({override:null,calcs:["natural"]}),"natural");
  assert.equal(nativeAcMode({override:null,calcs:["natural"],formulas:[{formula:"20"}]}),"preserve");
});

test("identity, hit dice and equipment writes respect Statblock apply gating",async()=>{
  const {buildEquipmentUpdates}=await import("../scripts/actor-service.js");
  const config=mergeDefaults({foundation:{hpFormula:"8d8 + 16",acMode:"equipped",acEquipment:{armor:"plate",shield:"none"}}},"5");
  const foundation=buildFoundationPlan(config);
  const actor={system:{attributes:{hp:{max:10,value:10},ac:{override:15},movement:{speeds:{}},senses:{ranges:{}}}},items:[
    {id:"mail",type:"equipment",system:{type:{value:"medium"},equipped:true}},
    {id:"plate",type:"equipment",system:{type:{value:"heavy"},equipped:false}},
    {id:"shield",type:"equipment",system:{type:{value:"shield"},equipped:true}}
  ]};
  const identity={name:"Test Captain",img:"portrait.webp",creatureType:"humanoid",species:"human"};
  const update=buildFoundationActorUpdate(actor,foundation,config.sections,null,identity);
  assert.equal(update.name,"Test Captain");
  assert.equal(update["system.attributes.hp.formula"],"8d8 + 16");
  assert.equal(update["system.attributes.ac.override"],null);
  assert.deepEqual(buildEquipmentUpdates(actor,foundation,config.sections),[
    {_id:"mail","system.equipped":false},{_id:"plate","system.equipped":true},{_id:"shield","system.equipped":false}
  ]);
  const disabled={...config.sections,build:false,foundation:false};
  assert.deepEqual(buildFoundationActorUpdate(actor,foundation,disabled,null,identity),{});
  assert.deepEqual(buildEquipmentUpdates(actor,foundation,disabled),[]);
});

test("retained Forge AC effects follow native AC mode, without rewriting unrelated effects",async()=>{
  const {retainedAcEffectUpdates}=await import("../scripts/actor-service.js");
  const item={id:"trait1",getFlag:(scope,key)=>({generated:true,kind:"custom-trait"}[key]),effects:[{id:"effect1",system:{changes:[{key:"system.attributes.ac.override",type:"add",value:"2"},{key:"system.attributes.hp.max",value:"5"}]}}]};
  const updates=retainedAcEffectUpdates({items:[item]},{"system.attributes.ac.override":null});
  assert.equal(updates.length,1);
  assert.equal(updates[0].before[0].key,"system.attributes.ac.override");
  assert.equal(updates[0].after[0].key,"system.attributes.ac.bonus");
  assert.deepEqual(updates[0].after[1],updates[0].before[1]);
  assert.deepEqual(retainedAcEffectUpdates({items:[item]},{"system.attributes.ac.override":null},["trait1"]),[]);
});

test("body management is independently migrated and applied",()=>{
  const actor={system:{attributes:{hp:{max:10,value:10},ac:{override:15},movement:{speeds:{}},senses:{ranges:{}}}}};
  const config=mergeDefaults({foundation:{manage:{body:false,movement:true},overrides:{size:"lg",speed:45,darkvision:60}}},"5");
  const plan=buildFoundationPlan(config);
  const update=buildFoundationActorUpdate(actor,plan,config.sections,{movement:{fly:"30"},senses:{blindsight:10},hover:true});
  assert.equal(update["system.attributes.movement.speeds.walk"],45);
  assert.equal(update["system.attributes.movement.speeds.fly"],"30");
  assert.equal(update["system.traits.size"],undefined);
  assert.equal(update["system.attributes.senses.ranges.darkvision"],undefined);
  assert.equal(update["system.attributes.senses.ranges.blindsight"],undefined);
});
test("hit dice mode averages valid dice, and rejects unsupported formula on apply",async()=>{
  const {averageHpFormula}=await import("../scripts/foundation.js");
  assert.equal(averageHpFormula("8d8 + 16"),52);
  assert.equal(averageHpFormula("3d6 - 1"),9);
  assert.equal(averageHpFormula("2d8 + @abilities.con.mod",3),12);
  assert.equal(averageHpFormula("2d8kh1 + 3"),null);
  const config=mergeDefaults({foundation:{hpMode:"formula",hpFormula:"8d8 + 16"}},"5");
  const foundation=buildFoundationPlan(config);
  assert.equal(foundation.final.hp,52);
  const invalid=buildFoundationPlan({...config,foundation:{...config.foundation,hpFormula:"bad"}});
  assert.throws(()=>buildFoundationActorUpdate({system:{}},invalid,config.sections),/valid standard hit dice/);
});
test("only unconditional transferable native modifiers enter numeric draft projection",async()=>{
  const {projectItemModifiers}=await import("../scripts/statblock.js");
  const effect={transfer:true,system:{conditions:"{}",changes:[
    {key:"system.rolls.ability.save.bonus",type:"add",value:"1",phase:"initial",conditions:"{}"},
    {key:"system.rolls.ability.skill.bonus",type:"add",value:"2",conditions:"{}"},
    {key:"system.attributes.ac.bonus",type:"add",value:"@prof"},
    {key:"system.abilities.str.value",type:"add",value:"2",conditions:"conditional"},
    {key:"system.attributes.hp.max",type:"add",value:"2d8"}
  ]}};
  const traits=projectItemModifiers([{name:"Veteran",effects:[effect,{...effect,disabled:true}]}],{proficiency:3});
  assert.equal(customTraitDelta(traits,"save",0),1);
  assert.equal(customTraitDelta(traits,"skill",0),2);
  assert.equal(customTraitDelta(traits,"ac",10),3);
  assert.equal(customTraitDelta(traits,"ability.str",10),0);
  assert.equal(customTraitDelta(traits,"hp",10),0);
});

test("live roll bonuses preserve native formulas and resolve against changing draft ability scores",async()=>{
  const {resolveDynamicTraits,customTraitSection}=await import("../scripts/statblock.js");
  const raw=[{name:"Quick thinker",modifiers:[
    {target:"initiative",operation:"add",value:"@abilities.int.mod"},
    {target:"attack.mwak",operation:"add",value:"@prof"},
    {target:"hp",operation:"add",value:"@abilities.con.mod"},
    {target:"initiative",operation:"add",value:"@invalid"}
  ]}];
  const normalized=normalizeCustomTraits(raw);
  assert.equal(normalized[0].modifiers.length,2);
  assert.equal(customTraitDelta(normalized,"initiative",2,{abilityMods:{int:4},proficiency:3}),4);
  assert.equal(customTraitDelta(normalized,"initiative",2,{abilityMods:{int:-1},proficiency:3}),-1);
  assert.equal(resolveDynamicTraits(normalized,{abilityMods:{int:2},proficiency:3})[0].modifiers[1].value,3);
  const item=buildCustomTraitItem(normalized[0],{idFactory:()=>"id",setId:"set"});
  assert.deepEqual(item.effects[0].system.changes.map(c=>c.value),["@abilities.int.mod","@prof"]);
  assert.equal(customTraitSection({modifiers:[{target:"spellDc"},{target:"attack.msak"}]}),"spellcasting");
  assert.equal(customTraitSection({modifiers:[{target:"spellDc"},{target:"initiative"}]}),"boosts");
});

test("legacy section settings migrate to independent spellcasting toggles",()=>{
  assert.equal(mergeDefaults({sections:{boosts:false}},"5").sections.spellcasting,false);
  assert.equal(mergeDefaults({sections:{boosts:true}},"5").sections.spellcasting,true);
  assert.equal(mergeDefaults({sections:{boosts:false,spellcasting:true}},"5").sections.spellcasting,true);
});
