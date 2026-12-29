import { MODULE_ID } from "./constants.js";
export const SLOT_TABLE=[[],[2],[3],[4,2],[4,3],[4,3,2],[4,3,3],[4,3,3,1],[4,3,3,2],[4,3,3,3,1],[4,3,3,3,2],[4,3,3,3,2,1],[4,3,3,3,2,1],[4,3,3,3,2,1,1],[4,3,3,3,2,1,1],[4,3,3,3,2,1,1,1],[4,3,3,3,2,1,1,1],[4,3,3,3,2,1,1,1,1],[4,3,3,3,3,1,1,1,1],[4,3,3,3,3,2,1,1,1],[4,3,3,3,3,2,2,1,1]];
const integer=(v,min,max,fallback=0)=>v!==""&&Number.isFinite(Number(v))?Math.min(max,Math.max(min,Math.round(Number(v)))):fallback;
export function normalizeSpellcasting(raw={}){
  if(typeof raw==="string"){try{raw=JSON.parse(raw);}catch{raw={};}}
  raw=raw??{};
  const seen=new Set();
  return {mode:["preserve","level","innate","none"].includes(raw.mode)?raw.mode:"preserve",level:integer(raw.level,0,20,1),
    slots:Array.from({length:9},(_,i)=>raw.slots?.[i]==null||raw.slots[i]===""?"":integer(raw.slots[i],0,20)),
    spells:(Array.isArray(raw.spells)?raw.spells:[]).slice(0,150).flatMap(s=>{
      const uuid=String(s.uuid??"").slice(0,250);if(!uuid||seen.has(uuid))return [];seen.add(uuid);
      return [{uuid,name:String(s.name??"Spell").slice(0,100),level:integer(s.level,0,9),method:["preserve","spell","atwill","innate"].includes(s.method)?s.method:"preserve",uses:integer(s.uses,1,99,1),recovery:s.recovery==="sr"?"sr":"lr",recharge:s.recharge===""||s.recharge==null?"":integer(s.recharge,2,6,5)}];
    })};
}
export function readSpellcasting(actor,saved){
  if(saved){const c=normalizeSpellcasting(saved);if(c.mode==="level"){const source=actor?._source?.system??actor?.system??{};if(source.attributes?.spell?.level!=null)c.level=integer(source.attributes.spell.level,0,20);for(let i=0;i<9;i++){const slot=source.spells?.["spell"+(i+1)];if(slot)c.slots[i]=slot.override??"";}}return c;}
  const level=actor?._source?.system?.attributes?.spell?.level??actor?.system?.attributes?.spell?.level??0;
  return normalizeSpellcasting({level,mode:"preserve"});
}
export function spellSlots(spellcasting){
  const c=normalizeSpellcasting(spellcasting);
  return Array.from({length:9},(_,i)=>c.mode==="level"?c.slots[i]===""?SLOT_TABLE[c.level]?.[i]??0:c.slots[i]:0);
}
export function buildSpellcastingUpdate(actor,raw,ability){
  const c=normalizeSpellcasting(raw),update={};
  if(c.mode==="preserve"){if(ability)update["system.attributes.spellcasting"]=ability;return update;}
  if(c.mode==="none")update["system.attributes.spellcasting"]="";
  else if(ability)update["system.attributes.spellcasting"]=ability;
  update["system.attributes.spell.level"]=c.mode==="level"?c.level:0;
  const slots=spellSlots(c);
  for(let i=0;i<9;i++){
    const k="spell"+(i+1), old=actor?.system?.spells?.[k], oldMax=Number(old?.max??old?.override??0),oldValue=Number(old?.value??0);
    // Preserve spent slots on an already-active caster; initialise new slots.
    const remaining=Math.max(0,slots[i]-Math.max(0,oldMax-oldValue));
    update["system.spells."+k+".override"]=c.mode==="level"&&c.slots[i]===""?null:slots[i];
    update["system.spells."+k+".value"]=remaining;
  }
  return update;
}
export function prepareSpellItem(source,selection){
  const data=structuredClone(source),uuid=selection.uuid;
  delete data._id;
  if(data.type!=="spell")throw new Error("Selected Item is not a spell: "+selection.name);
  data.flags??={};data.flags[MODULE_ID]={...(data.flags[MODULE_ID]??{}),generated:true,kind:"spell",sourceUuid:uuid};
  if(selection.method==="preserve")return data;
  const method=data.system.level===0?"atwill":selection.method;
  data.system.method=method;data.system.prepared=1;
  const limited=method==="innate";
  data.system.uses=limited?{spent:0,max:selection.recharge?"1":String(selection.uses),recovery:[selection.recharge?{period:"recharge",type:"recoverAll",formula:String(selection.recharge)}:{period:selection.recovery,type:"recoverAll"}]}:{spent:0,max:"",recovery:[]};
  for(const activity of Object.values(data.system.activities??{})){
    activity.consumption??={};
    activity.consumption.spellSlot=method==="spell";
    // Preserve non-slot consumption, linked resources and automation. Avoid duplicating native item-use costs.
    const targets=(activity.consumption.targets??[]).filter(t=>t.type!=="spellSlots"&&!(t.type==="itemUses"&&!t.target));
    if(limited&&["attack","save","damage","heal","utility","summon","enchant","check"].includes(activity.type))targets.push({type:"itemUses",value:"1",target:""});
    activity.consumption.targets=targets;
  }
  return data;
}
