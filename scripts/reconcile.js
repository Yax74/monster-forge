import { MODULE_ID } from "./constants.js";
import { boostSection, getBoostCatalog } from "./boosts.js";
import { customTraitSection, normalizeCustomTraits } from "./statblock.js";
const clone=v=>v===undefined?undefined:structuredClone(v);
const getFlag=(item,key)=>item.flags?.[MODULE_ID]?.[key]??item.getFlag?.(MODULE_ID,key);
export function itemKey(item){
  const kind=getFlag(item,"kind");
  if(kind==="spell"||kind==="content")return (item.type==="spell"?"spell":kind)+":"+getFlag(item,"sourceUuid");
  if(kind==="boost")return "boost:"+(getFlag(item,"boostGroup")??getFlag(item,"boostId"));
  if(kind==="custom-trait")return kind+":"+getFlag(item,"customTrait")?.id;
  if(kind==="multiattack")return "routine:"+(getFlag(item,"routineId")??"Multiattack");
  if(["attack","other-action","tertiary"].includes(kind))return "action:"+(getFlag(item,"actionId")??getFlag(item,"role")??kind);
  return null;
}
export function mergeAppliedConfig(previous={},draft,sections){
  const next=clone(previous??{});
  const copy=keys=>{for(const k of keys)if(Object.hasOwn(draft,k))next[k]=clone(draft[k]);};
  if(sections.build||sections.foundation){copy(["cr","npcFields"]);next.foundation={...next.foundation,...clone(draft.foundation),castingAbility:next.foundation?.castingAbility??"auto"};}
  if(sections.spellcasting){next.foundation={...next.foundation,castingAbility:draft.foundation?.castingAbility??"auto"};copy(["spellcasting"]);const migrated=new Set(draft.spellcasting?.spells?.map(s=>s.uuid)??[]);if(next.selectedContent)next.selectedContent=next.selectedContent.filter(u=>!migrated.has(u));}
  if(sections.attacks||sections.otherActions)copy(["combat","primary","secondary","tertiary","otherActions","secondaryEnabled","secondaryMode","splitPrimary","accuracyMode","saveDcMode","roleModifier","reserveExistingDpr","existingDpr","followCrAttacks","riderAutomation","burningDamage"]);
  if(sections.content)copy(["selectedContent"]);
  if(sections.boosts||sections.spellcasting){
    const sectionFor=key=>{const entry=getBoostCatalog().groups.find(g=>g.id===key)?.options?.[0];return entry?boostSection(entry):key==="caster-progression"||key.startsWith("spell-")?"spellcasting":"boosts";};
    next.boosts={...next.boosts};delete next.boosts.selected;
    for(const key of ["selections","names"]){
      const result={...(next.boosts[key]??{})};
      for(const k of Object.keys(result))if(sections[sectionFor(k)])delete result[k];
      for(const [k,v] of Object.entries(draft.boosts?.[key]??{}))if(sections[sectionFor(k)])result[k]=v;
      next.boosts[key]=result;
    }
    next.customTraits=[...normalizeCustomTraits(next.customTraits).filter(t=>!sections[customTraitSection(t)]),...normalizeCustomTraits(draft.customTraits).filter(t=>sections[customTraitSection(t)])];
  }
  next.sections={...next.sections,...draft.sections};next.applyMode=draft.applyMode;
  return next;
}
function transform(value,map){
  if(typeof value==="string"){for(const [a,b] of map)if(a!==b)value=value.replaceAll(a,b);return value;}
  if(Array.isArray(value))return value.map(v=>transform(v,map));
  if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([k,v])=>[map.get(k)??k,transform(v,map)]));
  return value;
}
// Remap fresh activity/effect IDs to equivalent embedded IDs, including linked
// rider/chained activity references and inline description links.
export function retainEmbeddedIds(data,old){
  const map=new Map();
  const match=(fresh,existing,key)=>{const unused=[...existing];for(const f of fresh){const n=unused.findIndex(o=>key(o)===key(f));if(n>=0){const o=unused.splice(n,1)[0];if(f._id&&o._id)map.set(f._id,o._id);}}};
  match(Object.values(data.system?.activities??{}),Object.values(old.system?.activities??{}),a=>a.type+":"+a.name);
  match(data.effects??[],old.effects??[],e=>e.name);
  for(const e of data.effects??[]){const before=(old.effects??[]).find(o=>o.name===e.name);
    if(before)match(e.system?.changes??[],before.system?.changes??[],c=>c.key+":"+c.type);
  }
  const result=transform(data,map);result._id=old._id;
  if(old.system?.uses&&result.system?.uses){const spent=Number(old.system.uses.spent)||0,max=Number(result.system.uses.max);result.system.uses.spent=Number.isFinite(max)&&max>0?Math.min(spent,max):spent;}
  return result;
}
function stable(value){if(Array.isArray(value))return value.map(stable);if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,stable(v)]));return value;}
function hash(v){let h=2166136261;for(const c of JSON.stringify(stable(v))){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return (h>>>0).toString(16);}
export function intentDigest(data){
  const raw=clone(data),map=new Map();let n=0;
  function visit(v){if(!v||typeof v!=="object")return;if(v._id&&typeof v._id==="string")map.set(v._id,"#id"+(n++));for(const child of Object.values(v))visit(child);}
  visit(raw);delete raw._id;
  if(raw.flags?.[MODULE_ID]){delete raw.flags[MODULE_ID].setId;delete raw.flags[MODULE_ID].version;delete raw.flags[MODULE_ID].intentDigest;delete raw.flags[MODULE_ID].appliedDigest;}
  if(raw.system?.uses)delete raw.system.uses.spent;
  return hash(transform(raw,map));
}
export function actualDigest(data){
  const raw=clone(data);delete raw._stats;delete raw.sort;delete raw.folder;delete raw.ownership;
  if(raw.flags?.[MODULE_ID]){delete raw.flags[MODULE_ID].intentDigest;delete raw.flags[MODULE_ID].appliedDigest;}
  if(raw.system?.uses)delete raw.system.uses.spent;
  return hash(raw);
}
export function reconcileItems(prior,desired,{idFactory,append=false,overwrite=false}={}){
  const byKey=new Map();
  for(const priorItem of prior){const key=itemKey(priorItem);if(key&&!byKey.has(key))byKey.set(key,priorItem);}
  const matched=new Set(),created=[],updated=[],unchanged=[],removed=[];
  for(const item of desired){
    const key=itemKey(item),old=append?null:byKey.get(key),digest=intentDigest(item);
    item.flags??={};item.flags[MODULE_ID]??={};item.flags[MODULE_ID].intentDigest=digest;
    if(old){
      matched.add(old._id);const previousIntent=getFlag(old,"intentDigest"),previousActual=getFlag(old,"appliedDigest");
      if(previousIntent===digest){unchanged.push(old);continue;}
      if(previousActual&&previousActual!==actualDigest(old)&&!overwrite)throw Error(old.name+" was edited outside Monster Forge. Enable overwrite of externally edited generated Items in settings to replace those changes.");
      updated.push(retainEmbeddedIds(item,old));
    }else{created.push({...item,_id:item._id??idFactory()});}
  }
  if(!append)for(const old of prior)if(!matched.has(old._id)){
    const previousActual=getFlag(old,"appliedDigest");
    if(previousActual&&previousActual!==actualDigest(old)&&!overwrite)throw Error(old.name+" was edited outside Monster Forge. Enable overwrite to remove it.");
    removed.push(old);
  }
  return {created,updated,unchanged,removed};
}
