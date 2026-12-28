import { ABILITIES, DAMAGE_TYPES, MODULE_ID, MODULE_VERSION } from "./constants.js";

export const MOVEMENTS = ["climb", "swim", "fly", "burrow", "jump"];
export const SENSES = ["blindsight", "tremorsense", "truesight"];
export const SKILLS = {
  acr: "Acrobatics", ani: "Animal Handling", arc: "Arcana", ath: "Athletics",
  dec: "Deception", his: "History", ins: "Insight", itm: "Intimidation",
  inv: "Investigation", med: "Medicine", nat: "Nature", prc: "Perception",
  prf: "Performance", per: "Persuasion", rel: "Religion", slt: "Sleight of Hand",
  ste: "Stealth", sur: "Survival"
};
const TRAITS = { dr: "Resistances", di: "Damage immunities", dv: "Vulnerabilities", ci: "Condition immunities", languages: "Languages" };
const CONDITIONS = ["blinded","charmed","deafened","exhaustion","frightened","grappled","incapacitated","invisible","paralyzed","petrified","poisoned","prone","restrained","stunned","unconscious"];
const title = key => key[0].toUpperCase() + key.slice(1);
const num = (value, minimum, maximum, fallback = 0) => value === "" || value == null || !Number.isFinite(Number(value)) ? fallback : Math.min(maximum, Math.max(minimum, Math.round(Number(value))));
const setArray = values => Array.isArray(values) || values instanceof Set ? [...values].map(String) : [];
const localize = value => globalThis.game?.i18n?.localize?.(value) ?? value;
const contains = (obj, key) => Object.hasOwn(obj ?? {}, key);
const get = (obj, path) => path.split(".").reduce((data, k) => data?.[k], obj);
const clean = value => String(value ?? "").trim().slice(0, 1000);

function flattenLabels(config, result = {}) {
  for (const [key, value] of Object.entries(config ?? {})) {
    if (value?.selectable !== false) result[key] = localize(typeof value === "string" ? value : value.label ?? value.name ?? title(key));
    if (value?.children) flattenLabels(value.children, result);
  }
  return result;
}

export function traitOptions(key) {
  const config = globalThis.CONFIG?.DND5E ?? {};
  if (key === "languages") return flattenLabels(config.languages ?? { common: "Common" });
  if (key === "ci") return flattenLabels(config.conditionTypes ?? Object.fromEntries(CONDITIONS.map(k => [k,title(k)])));
  return flattenLabels(config.damageTypes ?? Object.fromEntries(DAMAGE_TYPES.map(k => [k,title(k)])));
}

// Read raw source, not prepared actor data. This avoids absorbing bonuses from
// transferable traits into the base values when reopening an NPC.
export function readNpcFields(actor) {
  const system = actor?._source?.system ?? actor?.system ?? {};
  return {
    movement: Object.fromEntries(MOVEMENTS.map(k => [k, system.attributes?.movement?.speeds?.[k] ?? ""])),
    senses: Object.fromEntries(SENSES.map(k => [k, system.attributes?.senses?.ranges?.[k] ?? ""])),
    hover: !!system.attributes?.movement?.hover,
    saveProficiencies: Object.fromEntries(ABILITIES.map(k => [k, system.abilities?.[k]?.proficient ?? 0])),
    skills: Object.fromEntries(Object.keys(SKILLS).map(k => [k, system.skills?.[k]?.value ?? 0])),
    initiative: system.attributes?.init?.roll?.bonus ?? "",
    legendaryResistance: system.resources?.legres?.max ?? 0,
    traits: Object.fromEntries(Object.keys(TRAITS).map(k => [k, { values: setArray(system.traits?.[k]?.value), custom: system.traits?.[k]?.custom ?? "" }]))
  };
}

export function npcFieldsContext(fields) {
  return {
    ...fields,
    movements: MOVEMENTS.map(key => ({ key, label: title(key), value: fields.movement?.[key] ?? "" })),
    vision: SENSES.map(key => ({ key, label: title(key), value: fields.senses?.[key] ?? "" })),
    saves: ABILITIES.map(key => ({ key, label: key.toUpperCase(), checked: Number(fields.saveProficiencies?.[key]) === 1 })),
    skillRows: Object.entries(SKILLS).map(([key,label]) => ({key,label, options: [[0,"None"],[0.5,"Half"],[1,"Proficient"],[2,"Expertise"]].map(([value,label]) => ({value,label,selected: Number(fields.skills?.[key]) === value}))})),
    traitRows: Object.entries(TRAITS).map(([key,label]) => {
      const selected = setArray(fields.traits?.[key]?.values);
      const labels = traitOptions(key);
      for (const value of selected) if (!contains(labels,value)) labels[value] = value;
      return {key,label,custom:fields.traits?.[key]?.custom ?? "",options:Object.entries(labels).map(([value,label]) => ({value,label,selected:selected.includes(value)}))};
    })
  };
}

export function parseNpcFields(data) {
  if (!data.has("npcFields.present")) return null;
  return {
    movement: Object.fromEntries(MOVEMENTS.map(k => [k,clean(data.get("npcFields.movement."+k))])),
    senses: Object.fromEntries(SENSES.map(k => [k,clean(data.get("npcFields.senses."+k))])),
    hover: data.has("npcFields.hover"),
    saveProficiencies: Object.fromEntries(ABILITIES.map(k => [k,data.has("npcFields.saveProficiencies."+k) ? 1 : 0])),
    skills: Object.fromEntries(Object.keys(SKILLS).map(k => {const v = Number(data.get("npcFields.skills."+k)); return [k,[0,.5,1,2].includes(v)?v:0];})),
    initiative: clean(data.get("npcFields.initiative")),
    legendaryResistance: num(data.get("npcFields.legendaryResistance"),0,30),
    traits: Object.fromEntries(Object.keys(TRAITS).map(k => [k, {values: data.getAll("npcFields.traits."+k+".values").map(String),custom:clean(data.get("npcFields.traits."+k+".custom"))}]))
  };
}

export function buildNpcFieldsUpdate(actor, fields) {
  if (!fields) return {};
  const update = {};
  const base = readNpcFields(actor);
  // Blank fields use the native defaults. Existing formula strings are kept.
  for (const k of MOVEMENTS) if (contains(fields.movement,k)) update["system.attributes.movement.speeds."+k] = clean(fields.movement[k]);
  for (const k of SENSES) if (contains(fields.senses,k)) update["system.attributes.senses.ranges."+k] = num(fields.senses[k],0,1000,null);
  if (contains(fields,"hover")) update["system.attributes.movement.hover"] = !!fields.hover;
  for (const k of ABILITIES) if (contains(fields.saveProficiencies,k)) update["system.abilities."+k+".proficient"] = fields.saveProficiencies[k] ? 1 : 0;
  for (const k of Object.keys(SKILLS)) if (contains(fields.skills,k) && [0,.5,1,2].includes(Number(fields.skills[k]))) update["system.skills."+k+".value"] = Number(fields.skills[k]);
  if (contains(fields,"initiative")) update["system.attributes.init.roll.bonus"] = clean(fields.initiative);
  if (contains(fields,"legendaryResistance")) {
    const max = num(fields.legendaryResistance,0,30);
    update["system.resources.legres.max"] = max;
    const spent = Number(actor?._source?.system?.resources?.legres?.spent ?? actor?.system?.resources?.legres?.spent ?? 0);
    if (spent > max) update["system.resources.legres.spent"] = max;
  }
  for (const k of Object.keys(TRAITS)) {
    if (!fields.traits?.[k]) continue;
    const known = {...traitOptions(k), ...Object.fromEntries(base.traits[k].values.map(v => [v,v]))};
    update["system.traits."+k+".value"] = [...new Set(setArray(fields.traits[k].values).filter(v => contains(known,v)))];
    update["system.traits."+k+".custom"] = clean(fields.traits[k].custom);
  }
  return update;
}

const modes = ["add","override","upgrade","downgrade"];
// Only native FormulaFields accept live roll-data expressions. Do not put
// formula strings into numeric fields such as ability scores, HP or uses.
export const DYNAMIC_BONUSES = Object.freeze({
  ...Object.fromEntries(ABILITIES.map(key=>["@abilities."+key+".mod",key.toUpperCase()+" modifier"])),
  "@prof":"Proficiency bonus"
});
export function resolveTraitValue(value,{abilityMods={},proficiency}={}){
  if(value===""||value==null)return null;
  if(Number.isFinite(Number(value)))return Number(value);
  if(!Object.hasOwn(DYNAMIC_BONUSES,value))return null;
  const result=value==="@prof"?proficiency:abilityMods[value.split(".")[1]];
  return Number.isFinite(result)?result:null;
}
export function resolveDynamicTraits(traits, context){
  return normalizeCustomTraits(traits).map(trait=>({...trait,modifiers:trait.modifiers.flatMap(mod=>{
    if(!Object.hasOwn(DYNAMIC_BONUSES,mod.value))return [mod];
    const value=resolveTraitValue(mod.value,context);
    return value===null?[]:[{...mod,value}];
  })})).filter(trait=>trait.modifiers.length);
}
export const isSpellModifier = target => target==="spellDc" || /^attack\.(msak|rsak)(\.mode)?$/.test(target) || /^damage\.(msak|rsak)$/.test(target);
// Keep mixed traits together; a generated Item must never be partially replaced.
export const customTraitSection = trait => trait?.modifiers?.length && trait.modifiers.every(mod=>isSpellModifier(mod.target)) ? "spellcasting" : "boosts";

// Native D&D5e 6.x data model paths. Typed roll modes use +/-1 additions so
// advantage and disadvantage combine correctly instead of overwriting each other.
export function modifierRegistry() {
  const result = {};
  const numeric = (id,label,path,ops=modes,formula=false) => {result[id]={label,path,ops,kind:"number",formula};};
  const roll = (id,label,path) => {
    numeric(id,label+" bonus",path+".bonus",["add","override"],true);
    result[id+".mode"]={label:label+" advantage / disadvantage",path:path+".mode",ops:["advantage","disadvantage"],kind:"mode"};
  };
  numeric("hp","Maximum HP","system.attributes.hp.max");
  numeric("ac","Armour class","system.attributes.ac.bonus",["add"]);
  numeric("legres","Legendary resistance uses","system.resources.legres.max");
  numeric("legact","Legendary action pool","system.resources.legact.max");
  roll("initiative","Initiative","system.attributes.init.roll");
  roll("attack","All attacks","system.rolls.attack");
  for(const [id,label] of Object.entries({mwak:"Melee weapon",rwak:"Ranged weapon",msak:"Melee spell",rsak:"Ranged spell"})){
    roll("attack."+id,label+" attack","system.rolls.attack."+id);
    numeric("damage."+id,label+" damage","system.rolls.damage."+id+".bonus",["add","override"],true);
  }
  numeric("spellDc","Spell save DC bonus","system.bonuses.spell.dc",["add","override"],true);
  roll("save","All saving throws","system.rolls.ability.save");
  roll("check","All ability checks","system.rolls.ability.check");
  roll("skill","All skill checks","system.rolls.ability.skill");
  for(const k of ABILITIES){
    numeric("ability."+k,k.toUpperCase()+" score","system.abilities."+k+".value");
    numeric("saveProf."+k,k.toUpperCase()+" save proficiency","system.abilities."+k+".proficient",["upgrade","downgrade","override"]);
    roll("save."+k,k.toUpperCase()+" saving throw","system.abilities."+k+".save.roll");
    roll("check."+k,k.toUpperCase()+" ability check","system.abilities."+k+".check.roll");
  }
  for(const [k,label] of Object.entries(SKILLS)){
    numeric("skillProf."+k,label+" proficiency","system.skills."+k+".value",["upgrade","downgrade","override"]);
    roll("skill."+k,label,"system.skills."+k+".roll");
    numeric("passive."+k,label+" passive bonus","system.skills."+k+".bonuses.passive",["add","override"],true);
  }
  for(const k of ["walk",...MOVEMENTS]) numeric("movement."+k,title(k)+" speed","system.attributes.movement.speeds."+k,["add","override"]);
  for(const k of ["darkvision",...SENSES]) numeric("sense."+k,title(k),"system.attributes.senses.ranges."+k);
  for(const [k,label] of Object.entries(TRAITS)) result["trait."+k]={label,path:"system.traits."+k+".value",ops:["grant"],kind:"set",choices:traitOptions(k)};
  return result;
}

export function normalizeCustomTraits(raw) {
  const registry = modifierRegistry();
  if (typeof raw === "string") {try {raw=JSON.parse(raw);} catch {return [];}}
  if (!Array.isArray(raw)) return [];
  return raw.slice(0,50).map((trait,i) => ({
    id: String(trait?.id ?? "trait-"+i).slice(0,80),
    name: clean(trait?.name).slice(0,80) || "Custom trait",
    modifiers: (Array.isArray(trait?.modifiers)?trait.modifiers:[]).slice(0,30).flatMap(mod=>{
      const def = contains(registry,mod?.target) ? registry[mod.target] : null;
      if (!def || !def.ops.includes(mod.operation)) return [];
      let value = mod.value;
      if(def.kind==="set"){if(!contains(def.choices,value))return [];}
      else if(def.kind==="number"){
        if(def.formula && Object.hasOwn(DYNAMIC_BONUSES,value))return [{target:mod.target,operation:mod.operation,value}];
        if(value==="" || value==null || !Number.isFinite(Number(value)))return [];
        value = Math.min(1000,Math.max(-1000,Number(value)));
        if(mod.target.startsWith("saveProf."))value = value >= 1 ? 1:0;
        else if(mod.target.startsWith("skillProf."))value = [0,.5,1,2].includes(value)?value:0;
      } else value = mod.operation==="advantage"?1:-1;
      return [{target:mod.target,operation:mod.operation,value}];
    })
  })).filter(t=>t.modifiers.length);
}
export function traitModifierLabel(mod) {
  const def=modifierRegistry()[mod.target];
  return def ? def.label+" "+(mod.operation==="add"?(Object.hasOwn(DYNAMIC_BONUSES,mod.value)?"+ "+DYNAMIC_BONUSES[mod.value]:(mod.value>=0?"+":"")+mod.value):mod.operation==="grant"?String(def.choices[mod.value]):mod.operation+(def.kind==="number"?" "+(DYNAMIC_BONUSES[mod.value]??mod.value):"")) : "";
}
const escape = v => String(v).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
export function buildCustomTraitItem(trait,{idFactory,setId,acOverride=false}={}) {
  const normalized=normalizeCustomTraits([trait])[0];
  if(!normalized)return null;
  const registry=modifierRegistry();
  const changes=normalized.modifiers.map(mod=>{
    const def=registry[mod.target];
    // D&D5e 6 ignores AC bonus when AC override is set (the Forge foundation).
    const key=mod.target==="ac"&&acOverride?"system.attributes.ac.override":def.path;
    return {_id:idFactory(),key,value:String(mod.value),type:["grant","advantage","disadvantage"].includes(mod.operation)?"add":mod.operation,priority:20,phase:"initial",conditions:"{}",replacement:""};
  });
  return {
    name:normalized.name,type:"feat",img:"icons/svg/aura.svg",
    flags:{[MODULE_ID]:{generated:true,version:MODULE_VERSION,kind:"custom-trait",traitSection:customTraitSection(normalized),setId,customTrait:normalized,automation:"core"}},
    system:{description:{value:"<ul>"+normalized.modifiers.map(m=>"<li>"+escape(traitModifierLabel(m))+"</li>").join("")+"</ul>"},type:{value:"monster",subtype:""},activities:{}},
    effects:[{_id:idFactory(),name:normalized.name,img:"icons/svg/aura.svg",type:"base",transfer:true,disabled:false,duration:{},statuses:[],system:{changes,conditions:"{}",magical:false,rider:{statuses:[]}}}]
  };
}
export function customTraitDelta(traits,target,base,context={}) {
  let value=base;
  for(const t of normalizeCustomTraits(traits))for(const m of t.modifiers)if(m.target===target){
    const resolved=resolveTraitValue(m.value,context);
    if(resolved===null)continue;
    if(m.operation==="add")value+=resolved;
    else if(m.operation==="override")value=resolved;
    else if(m.operation==="upgrade")value=Math.max(value,resolved);
    else if(m.operation==="downgrade")value=Math.min(value,resolved);
  }
  return value-base;
}

// Preview only unconditional native numeric/set changes; never execute macros,
// expressions or arbitrary module automation while editing a draft.
export function projectItemModifiers(items, {proficiency=2, includeActorEffects=false}={}) {
  const registry=modifierRegistry();
  const targets=new Map(Object.entries(registry).map(([key,def])=>[def.path,key]));
  targets.set("system.attributes.ac.override","ac");
  const traits=[];
  const values=collection=>Array.from(collection?.values?.()??collection??[]);
  const unconditional=value=>value==null||value===""||value==="{}"||typeof value==="object"&&!Object.keys(value).length;
  for(const item of items??[]){
    const mods=[];
    for(const effect of values(item.effects)){
      if(effect.disabled||effect.isSuppressed||effect.active===false||(!includeActorEffects&&!effect.transfer)||!unconditional(effect.system?.conditions))continue;
      for(const change of effect.system?.changes??[]){
        if(!unconditional(change.conditions)||change.phase&&change.phase!=="initial")continue;
        const target=targets.get(change.key),def=registry[target];
        if(!def)continue;
        const raw=String(change.value??"").trim().replaceAll("@prof",def.formula?"@prof":String(proficiency));
        const number=Number(raw);
        let operation=change.type;
        if(def.kind==="mode"&&operation==="add"&&[1,-1].includes(number))operation=number===1?"advantage":"disadvantage";
        if(def.kind==="set"&&operation==="add")operation="grant";
        if(!def.ops.includes(operation)||def.kind!=="set"&&(!raw||!Number.isFinite(number))&&!(def.formula&&Object.hasOwn(DYNAMIC_BONUSES,raw)))continue;
        mods.push({target,operation,value:def.kind==="set"||def.formula&&Object.hasOwn(DYNAMIC_BONUSES,raw)?raw:number});
      }
    }
    if(mods.length)traits.push({name:item.name??"Active effect",modifiers:mods});
  }
  return normalizeCustomTraits(traits);
}
