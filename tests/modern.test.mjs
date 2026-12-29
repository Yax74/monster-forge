import test from "node:test";
import assert from "node:assert/strict";
import { buildCombatPlan, migrateCombat, normalizeCombat, newAction } from "../scripts/combat.js";
import { buildDamagePlan } from "../scripts/engine.js";
import { buildFoundationPlan } from "../scripts/foundation.js";
import { buildSpellcastingUpdate, normalizeSpellcasting, prepareSpellItem, spellSlots } from "../scripts/spellcasting.js";
import { buildCombatRowItem } from "../scripts/item-builder.js";
import { applyPlan, undoLastOperation, averageDamageFormula } from "../scripts/actor-service.js";
import { mergeAppliedConfig, intentDigest, actualDigest, reconcileItems } from "../scripts/reconcile.js";
const M="monster-forge";
const only=(...keys)=>Object.fromEntries(["build","foundation","boosts","content","attacks","otherActions","spellcasting"].map(k=>[k,keys.includes(k)]));
const mk=(actions,sections=only("attacks","otherActions"),other={})=>{
 const config={cr:"5",sections,combat:normalizeCombat({actions,legendaryPool:3}),...other};
 const plan=buildDamagePlan(config,{str:3,dex:2,int:4,prof:3});plan.foundation=buildFoundationPlan(config);plan.combat=buildCombatPlan(config.combat,plan);plan.boosts={selected:[]};return plan;
};
const attack=(id,name,extra={})=>({...newAction("action","attack",id),name,routine:"Main",weaponKey:"custom",customDie:8,diceOverride:2,...extra});
test("migration preserves original combined/alternative attacks and advanced action drafts",()=>{
 const c=migrateCombat({secondaryEnabled:true,secondaryMode:"alternative",sections:only("boosts"),otherActions:{legendary:{enabled:true,legendaryPool:4}}});
 assert.equal(c.actions.filter(a=>a.category==="action").length,2);
 assert.notEqual(c.actions[0].routine,c.actions[1].routine);
 assert.equal(c.legendaryPool,4);assert.equal(c.actions.find(a=>a.id==="legendary").category,"legendary");
});
test("arbitrary named AND routines and standalone OR options do not add incompatible choices",()=>{
 const p=mk([attack("a","Sword"),attack("b","Shield"),attack("c","Bow",{routine:""}),attack("d","Claw",{routine:"Main"})]);
 assert.equal(p.combat.routines.length,2);
 const main=p.combat.routines.find(r=>r.name==="Main");assert.equal(main.actions.length,3);
 assert.equal(p.combat.average,Math.max(...p.combat.routines.map(r=>r.average)));
});
test("on-hit damage counts each use once; legendary alternatives share one budget",()=>{
 const p=mk([attack("a","Sword"),{...newAction("onhit","effect","r"),name:"Rider",diceOverride:1,die:6,count:2,usesPerRound:2},{...newAction("legendary","effect","b"),diceOverride:2,die:6,usesPerRound:3,legendaryCost:2},{...newAction("legendary","effect","c"),diceOverride:2,die:6,usesPerRound:3,legendaryCost:1}]);
 const rows=p.combat.rows;assert.equal(rows.find(r=>r.id==="r").average,7);assert.equal(rows.find(r=>r.id==="b").plannedUses,1);assert.equal(rows.find(r=>r.id==="c").plannedUses,3);
 assert.equal(p.combat.average,p.combat.routines[0].average+7+Math.max(rows.find(r=>r.id==="b").average+rows.find(r=>r.id==="c").average/3,rows.find(r=>r.id==="c").average));
});
test("existing item signed formulas are correct and unsupported expressions are not invented",()=>{
 assert.equal(averageDamageFormula("2d8 - 3"),6);
 assert.equal(averageDamageFormula("12d6 + 3"),45);
 assert.equal(averageDamageFormula("1d8 + @abilities.int.mod",{int:4}),8.5);
 assert.equal(averageDamageFormula("2d8*2"),null);
});
test("native NPC slots preserve spent uses and support overrides and limited-use spells",()=>{
 const c=normalizeSpellcasting({mode:"level",level:5,slots:["",2]});
 assert.deepEqual(spellSlots(c).slice(0,4),[4,2,2,0]);
 const u=buildSpellcastingUpdate({system:{spells:{spell1:{max:3,value:1}}}},c,"int");
 assert.equal(u["system.attributes.spell.level"],5);
 assert.equal(u["system.spells.spell1.value"],2);
 assert.equal(u["system.spells.spell1.override"],null);
 assert.equal(u["system.spells.spell2.override"],2);
 const raw={type:"spell",name:"Test",system:{level:2,activities:{a:{_id:"a",type:"save",consumption:{spellSlot:true,targets:[{type:"attribute",target:"resources.test"}]}}}},flags:{cat:{keep:true}}};
 const spell=prepareSpellItem(raw,{uuid:"Compendium.test.Item.a",method:"innate",uses:2,recovery:"lr",recharge:""});
 assert.equal(spell.system.method,"innate");assert.equal(spell.system.uses.max,"2");assert.equal(spell.system.activities.a.consumption.spellSlot,false);
 assert.equal(spell.system.activities.a.consumption.targets.length,2);assert.deepEqual(spell.flags.cat,{keep:true});
});
test("scoped saves retain existing config for other tabs",()=>{
 const old={foundation:{castingAbility:"wis",role:"balanced"},combat:{actions:[{id:"existing"}]},spellcasting:{mode:"preserve"},customTraits:[{id:"a",name:"old",modifiers:[{target:"initiative",operation:"add",value:1}]}],boosts:{selections:{}}};
 const draft={foundation:{castingAbility:"int",role:"brute"},spellcasting:{mode:"level",level:5},combat:{actions:[{id:"draft"}]},customTraits:[],sections:only("spellcasting")};
 const saved=mergeAppliedConfig(old,draft,only("spellcasting"));assert.equal(saved.foundation.role,"balanced");assert.equal(saved.foundation.castingAbility,"int");assert.equal(saved.combat.actions[0].id,"existing");assert.equal(saved.customTraits.length,1);
});
test("generated action reconciliation keeps stable item and activity IDs, preserves spend and detects external edits",()=>{
 let n=0;const idFactory=()=>String(++n).padStart(16,"0");
 const p=mk([attack("one","Sword",{cooldown:"recharge"})]);const item=buildCombatRowItem(p.combat.rows[0],p,{idFactory,setId:"x"});item._id=idFactory();
 const old=structuredClone(item);old.flags[M].intentDigest=intentDigest(old);old.flags[M].appliedDigest=actualDigest(old);old.system.uses.spent=1;
 const next=buildCombatRowItem({...p.combat.rows[0],name:"New sword"},p,{idFactory,setId:"y"});
 const patch=reconcileItems([old],[next],{idFactory});
 assert.equal(patch.updated[0]._id,old._id);assert.equal(Object.keys(patch.updated[0].system.activities)[0],Object.keys(old.system.activities)[0]);assert.equal(patch.updated[0].system.uses.spent,1);
 old.name="Hand edit";assert.throws(()=>reconcileItems([old],[next],{idFactory}),/edited outside/);
});
test("modern apply updates in place, sets native legendary resource, preserves disabled tabs and supports undo",async()=>{
 let seq=0;const id=()=>String(++seq).padStart(16,"0");
 globalThis.foundry={utils:{randomID:id,deepClone:structuredClone}};
 class Items extends Map{filter(fn){return [...this.values()].filter(fn);}}
 const wrap=raw=>({id:raw._id,name:raw.name,uuid:"Actor.test.Item."+raw._id,system:raw.system,flags:raw.flags,toObject:()=>structuredClone(raw),getFlag:(scope,key)=>raw.flags?.[scope]?.[key],async setFlag(scope,key,value){(raw.flags[scope]??={})[key]=value;}});
 const actor={id:"test",uuid:"Actor.test",name:"Test",type:"npc",isOwner:true,system:{attributes:{spellcasting:"wis"},resources:{legact:{max:0,spent:0}}},items:new Items(),flags:{[M]:{forgeConfig:{spellcasting:{mode:"preserve"}}}},
  getFlag(scope,key){return this.flags[scope]?.[key]},async setFlag(scope,key,v){(this.flags[scope]??={})[key]=structuredClone(v)},async unsetFlag(scope,key){delete this.flags[scope]?.[key]},
  async createEmbeddedDocuments(type,rows){return rows.map(r=>{const item=wrap(structuredClone(r));this.items.set(item.id,item);return item;});},
  async updateEmbeddedDocuments(type,rows){return rows.map(r=>{const doc=wrap(structuredClone(r));this.items.set(doc.id,doc);return doc;});},
  async deleteEmbeddedDocuments(type,ids){ids.forEach(id=>this.items.delete(id));},
  async update(changes){for(const [path,value] of Object.entries(changes)){const keys=path.split("."),key=keys.pop();const parent=keys.reduce((o,k)=>o[k]??={},this);if(key.startsWith("-="))delete parent[key.slice(2)];else parent[key]=structuredClone(value);}}
 };
 const legendary={...newAction("legendary","effect","legend"),name:"Strike",diceOverride:2};
 const p=mk([attack("one","Sword",{count:2}),legendary]);let r=await applyPlan(actor,p);assert.equal(actor.system.resources.legact.max,3);assert.equal(r.created.length,3);
 const weapon=Array.from(actor.items.values()).find(i=>i.getFlag(M,"actionId")==="one"),weaponId=weapon.id;
 const p2=mk([attack("one","Sword updated",{count:2}),legendary]);
 r=await applyPlan(actor,p2);assert.ok(r.updated>=1);assert.equal(actor.items.get(weaponId).name,"Sword updated");
 assert.equal(actor.getFlag(M,"forgeConfig").spellcasting.mode,"preserve");
 await undoLastOperation(actor);assert.equal(actor.items.get(weaponId).name,"Sword");assert.equal(actor.system.resources.legact.max,3);
 const sp=mk([],only("spellcasting"),{spellcasting:{mode:"level",level:3,spells:[]}});sp.spellcastingAbility="int";
 await applyPlan(actor,sp);assert.equal(actor.system.attributes.spellcasting,"int");assert.equal(actor.system.attributes.spell.level,3);assert.equal(actor.items.get(weaponId).name,"Sword");
 await undoLastOperation(actor);assert.equal(actor.system.attributes.spellcasting,"wis");
});
