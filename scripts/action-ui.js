import { ACTION_GROUPS, newAction, normalizeCombat } from "./combat.js";
import { normalizeSpellcasting, spellSlots } from "./spellcasting.js";
import { ABILITIES, DAMAGE_TYPES, DIE_SIZES, RIDERS, WEAPONS } from "./constants.js";
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};
const btn=(icon,title,fn,caption="")=>{const n=el("button","mf-icon-button");n.type="button";n.title=title;n.setAttribute("aria-label",title);n.append(el("i","fa-solid fa-"+icon));if(caption)n.append(el("span",null,caption));n.addEventListener("click",fn);return n;};
const pairs=xs=>xs.map(x=>Array.isArray(x)?x:[x,String(x)]);
const title=x=>String(x).charAt(0).toUpperCase()+String(x).slice(1);
const abilityOptions=ABILITIES.map(a=>[a,a.toUpperCase()]);
const plain=s=>String(s??"").replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim();
const text=(root,q,v)=>{const n=root.querySelector(q);if(n)n.textContent=v;};
export function installActionControls(root,form,{preview,library,actorItems=()=>[],onItem}){
  const combatField=form.elements.namedItem("combatJson"),spellField=form.elements.namedItem("spellcastingJson");
  if(!combatField||!spellField)return null;
  const combat=()=>normalizeCombat(combatField.value),spells=()=>normalizeSpellcasting(spellField.value);
  const writeCombat=c=>{combatField.value=JSON.stringify(normalizeCombat(c));preview();};
  const writeSpells=c=>{spellField.value=JSON.stringify(normalizeSpellcasting(c));preview();};
  const popup=el("div","mf-attribute-popover mf-popover-wide mf-action-popup");popup.setAttribute("popover","auto");popup.setAttribute("role","dialog");root.querySelector(".monster-forge").append(popup);
  let anchor=null,anchorRect=null;
  function position(){if(!anchor||!popup.matches(":popover-open"))return;const r=anchor.isConnected?anchor.getBoundingClientRect():anchorRect;popup.style.margin="0";popup.style.left=Math.max(8,Math.min(innerWidth-popup.offsetWidth-8,r.left+r.width/2-popup.offsetWidth/2))+"px";popup.style.top=Math.max(8,Math.min(innerHeight-popup.offsetHeight-8,r.bottom+8))+"px";}
  function open(label,source){if(popup.matches(":popover-open"))popup.hidePopover();popup.replaceChildren();anchor=source;anchorRect=source.getBoundingClientRect();popup.setAttribute("aria-label",label);const header=el("div","mf-attribute-popover-heading");header.append(el("strong",null,label),btn("xmark","Close",()=>popup.hidePopover()));popup.append(header);popup.showPopover();position();return popup;}
  const resize=new ResizeObserver(position);resize.observe(popup);const detach=new MutationObserver(()=>{if(!root.isConnected){resize.disconnect();detach.disconnect();}});detach.observe(document.body,{childList:true,subtree:true});
  root.querySelector(".mf-tabs")?.addEventListener("click",()=>{if(popup.matches(":popover-open"))popup.hidePopover();});
  const field=(dest,label,value,change,{options,type="text",min,max,step,placeholder}={})=>{
    const l=el("label","mf-action-field");l.append(el("span",null,label));let input;
    if(options){input=el("select");for(const [v,n] of pairs(options)){const opt=el("option",null,n);opt.value=v;input.append(opt);}}
    else input=el(type==="textarea"?"textarea":"input");if(!options&&type!=="textarea")input.type=type;
    if(min!=null)input.min=min;if(max!=null)input.max=max;if(step!=null)input.step=step;if(placeholder)input.placeholder=placeholder;
    input.value=value??"";input.setAttribute("aria-label",label);input.addEventListener("change",()=>change(input.value));l.append(input);dest.append(l);return input;
  };
  function editAction(id,source,planned){
    const original=combat().actions.find(a=>a.id===id);if(!original)return;
    open("Edit "+original.name,source);
    const controls=el("div","mf-action-editor-grid");popup.append(controls);
    let draft=structuredClone(original);
    const change=(key,v,refresh=false)=>{draft[key]=v;const c=combat();c.actions=c.actions.map(a=>a.id===id?draft:a);if(key==="count")c.followCount=false;writeCombat(c);draft=combat().actions.find(a=>a.id===id)??draft;if(refresh)render();};
    const row=(name,key,opts={})=>field(controls,name,draft[key],v=>change(key,v,["kind","category","resolution","weaponKey","cooldown","customAction"].includes(key)),opts);
    const num=(name,key,min,max,step=1)=>row(name,key,{type:"number",min,max,step});
    const select=(name,key,options)=>row(name,key,{options});
    function render(){
      controls.replaceChildren();
      row("Name","name");select("Category","category",Object.entries(ACTION_GROUPS));
      if(draft.kind!=="reference")select("Type","kind",[["attack","Attack"],["effect","Ability or effect"]]);
      if(draft.category==="action"){row("Routine (matching names combine; blank is standalone)","routine");num("Uses in routine","count",1,20);}
      if(draft.category==="onhit")num("Uses on hit","count",1,20);
      if(!["action","onhit"].includes(draft.category))num("Uses per round","usesPerRound",0,20,.1);
      if(draft.category==="legendary")num("Legendary point cost","legendaryCost",1,10);
      num(draft.category==="action"?"Relative damage weight":"Damage budget (%)","weight",0,100);
      if(draft.kind==="reference"){num("Damage per use override (blank = estimate)","referenceDpr",0,2000,.5);controls.append(el("small","mf-help","Imported Item keeps its native activities and automation. Category and damage weight affect planning only."));}
      if(draft.kind==="attack"){
        select("Weapon / attack","weaponKey",[["custom","Custom"],...Object.entries(WEAPONS).map(([k,w])=>[k,w.name])]);
        if(draft.weaponKey==="custom"){
          select("Attack type","customAction",[["mwak","Melee weapon"],["rwak","Ranged weapon"],["msak","Melee spell"],["rsak","Ranged spell"]]);
          select("Ability","customAbility",abilityOptions);select("Damage die","customDie",DIE_SIZES);select("Damage type","customDamageType",DAMAGE_TYPES);
          if(draft.customAction.startsWith("r")){num("Range","customRange",5,1000);num("Long range","customLongRange",5,3000);}else num("Reach","customReach",5,100);
        }
        select("Ability override","abilityOverride",[["auto","Default"],...abilityOptions]);
        select("Extra damage","extraType",["none",...DAMAGE_TYPES]);select("Extra die","extraDie",DIE_SIZES);
        select("On-hit rider","rider",Object.entries(RIDERS));select("Rider save","saveAbility",abilityOptions);
      }else if(draft.kind==="effect"){
        select("Resolution","resolution",[["automatic","Automatic damage"],["save","Saving throw"],["attack","Attack roll"],["utility","Utility (no damage)"]]);
        if(draft.resolution!=="utility"){
          select("Damage die","die",DIE_SIZES);select("Damage type","damageType",DAMAGE_TYPES);
          if(draft.resolution==="attack"){select("Attack ability","attackAbility",abilityOptions);select("Range type","attackRange",["melee","ranged"]);num("Reach / range","range",5,1000);}
          else {num("Targets","targets",1,100);select("Area","area",["none","sphere","cone","cube","line","cylinder"]);num("Area size","areaSize",5,120);}
          if(draft.resolution==="save"){select("Save ability","saveAbility",abilityOptions);select("DC ability","dcAbility",abilityOptions);select("On save","saveSuccess",[["half","Half"],["none","None"]]);}
        }
      }
      if(draft.kind!=="reference"&&draft.resolution!=="utility"){
        const n=field(controls,"Damage dice (blank = recommended)",draft.diceOverride,v=>change("diceOverride",v),{type:"number",min:1,max:100,placeholder:String(planned?.attack?.recommendedDice??planned?.recommendedDice??"Auto")});
        controls.append(btn("rotate-left","Reset dice to recommended",()=>{change("diceOverride","");n.value="";}," Recommended"));
      }
      if(draft.kind!=="reference"){
        select("Cooldown","cooldown",[["atWill","At will"],["recharge","Recharge"],["shortRest","Short rest"],["longRest","Long rest"]]);
        if(draft.cooldown==="recharge")num("Recharge on d6","recharge",2,6);if(["shortRest","longRest"].includes(draft.cooldown))num("Uses per rest","uses",1,20);
        row("Additional description / manual trigger","description",{type:"textarea"});
      }
      position();
    }
    render();
  }
  async function browse(scope,source,category="action"){
    open(scope==="spell"?"Find spells":scope==="trait"?"Find traits":"Find combat Items",source);
    const controls=el("div","mf-action-editor-grid"),list=el("div","mf-library-results");popup.append(controls,list);
    const packs=[["linked","Linked compendiums and world Items"],...(scope==="combat"?[["actor","Current NPC Items"]]:[]),...[...game.packs.values()].filter(p=>p.documentName==="Item").map(p=>[p.collection,p.metadata?.label??p.title??p.collection])];
    let selectedPack="linked",search="",entries=[],generation=0;
    const draw=()=>{list.replaceChildren();const found=entries.filter(i=>(scope==="spell"?i.type==="spell":scope==="combat"?["weapon","feat","spell","equipment","consumable"].includes(i.type):i.type!=="spell")&&i.name.toLowerCase().includes(search.toLowerCase())).slice(0,80);
      for(const item of found){const button=el("button","mf-library-result");button.type="button";const image=el("img");image.src=item.img||"icons/svg/item-bag.svg";image.alt="";button.append(image,el("strong",null,item.name),el("small",null,item.type==="spell"?"Level "+(item.system?.level??"?"):item.type));button.title=plain(item.system?.description?.value)||item.name;
        button.onclick=async()=>{try{const doc=item.documentName==="Item"?item:await fromUuid(item.uuid);if(!doc)throw Error("Item unavailable");onItem?.(doc);if(scope==="spell"){
          const c=spells();if(!c.spells.some(s=>s.uuid===doc.uuid))c.spells.push({uuid:doc.uuid,name:doc.name,level:doc.system.level,method:"preserve",uses:1});writeSpells(c);
        }else if(scope==="trait"){form.dispatchEvent(new CustomEvent("mf-import-item",{detail:doc}));}
        else {const c=combat();const a=newAction(category,"reference");c.actions.push({...a,name:doc.name,sourceUuid:doc.uuid,kind:"reference",resolution:"automatic",referenceDpr:""});writeCombat(c);}
        popup.hidePopover();}catch(error){ui.notifications.warn(error.message);}};
        list.append(button);
      }
      if(!found.length)list.append(el("p","mf-help","No matching Items."));position();
    };
    const load=async()=>{const g=++generation;list.textContent="Loading Items…";try{let result;if(selectedPack==="linked")result=[...library(),...(game.items?.values?.()??[])];else if(selectedPack==="actor")result=actorItems();else {const pack=game.packs.get(selectedPack);const index=await pack.getIndex({fields:["type","img","system.level"]});result=[...index.values()].map(i=>({...i,uuid:i.uuid??"Compendium."+pack.collection+".Item."+i._id}));}if(g!==generation)return;entries=result.filter(i=>i.name);draw();}catch(error){list.textContent=error.message;}};
    field(controls,"Source",selectedPack,v=>{selectedPack=v;load();},{options:packs});const s=field(controls,"Search","",v=>{search=v;draw();},{placeholder:"Search name"});s.addEventListener("input",()=>{search=s.value;draw();});await load();
  }
  root.querySelector("[data-browse-traits]")?.addEventListener("click",e=>browse("trait",e.currentTarget));
  root.querySelector("[data-browse-spells]")?.addEventListener("click",e=>browse("spell",e.currentTarget));
  root.querySelector("[data-spell-settings]")?.addEventListener("click",e=>{
    open("Spellcasting settings",e.currentTarget);const controls=el("div","mf-action-editor-grid");popup.append(controls);
    let c=spells();const upd=(key,v)=>{c[key]=v;writeSpells(c);};
    field(controls,"Slot management",c.mode,v=>upd("mode",v),{options:[["preserve","Preserve actor slots"],["level","Level-based slots"],["innate","Innate / at-will only"],["none","No spellcasting slots"]]});
    field(controls,"Effective caster level",c.level,v=>upd("level",v),{type:"number",min:0,max:20});
    for(let i=0;i<9;i++)field(controls,"Level "+(i+1)+" slot override",c.slots[i],v=>{c.slots[i]=v;writeSpells(c);},{type:"number",min:0,max:20,placeholder:"Auto"});
    controls.append(el("small","mf-help","Caster progression is advisory; effective caster level is independent of CR. Blank slot overrides follow native D&D5e progression."));
  });
  function editSpell(uuid,source){
    const c=spells(),s=c.spells.find(x=>x.uuid===uuid);if(!s)return;
    open(s.name,source);const controls=el("div","mf-action-editor-grid");popup.append(controls);
    const update=(key,v)=>{s[key]=v;writeSpells(c);};
    field(controls,"Casting method",s.method,v=>update("method",v),{options:[["preserve","Keep source automation"],["spell","Use spell slots"],["atwill","At will"],["innate","Limited / recharge"]]});
    field(controls,"Uses",s.uses,v=>update("uses",v),{type:"number",min:1,max:99});
    field(controls,"Recovery",s.recovery,v=>update("recovery",v),{options:[["lr","Long rest"],["sr","Short rest"]]});
    field(controls,"Recharge on d6 (blank = rest)",s.recharge,v=>update("recharge",v),{type:"number",min:2,max:6});
    controls.append(el("small","mf-help","Keep source automation for preconfigured Cauldron/CAT/Midi-QOL spells."));
  }
  root.querySelector("[data-auto-action-count]")?.addEventListener("change",e=>{const c=combat();c.followCount=e.currentTarget.checked;writeCombat(c);});
  root.querySelector("[data-reset-action-count]")?.addEventListener("click",()=>{const c=combat();c.followCount=true;const count=Number(root.querySelector("[data-recommended-action-count]")?.dataset.recommendedActionCount)||1;for(const r of new Set(c.actions.filter(a=>a.category==="action"&&a.routine).map(a=>a.routine))){const main=c.actions.filter(a=>a.category==="action"&&a.routine===r);if(main.every(a=>a.kind==="attack")){const total=Math.max(count,main.length);main.forEach((a,i)=>a.count=1+Math.floor((total-main.length)/main.length)+(i<(total-main.length)%main.length?1:0));}}writeCombat(c);});
  function render(plan){
    const c=combat(),s=spells(),box=root.querySelector("[data-action-editor-list]");box?.replaceChildren();
    const follow=root.querySelector("[data-auto-action-count]");if(follow)follow.checked=c.followCount;const rec=root.querySelector("[data-recommended-action-count]");if(rec){rec.dataset.recommendedActionCount=plan.stats.recommendedAttacks;rec.textContent=plan.stats.recommendedAttacks+" recommended";}
    for(const [category,label] of Object.entries(ACTION_GROUPS)){
      const head=el("div","mf-section-heading mf-action-heading");head.append(el("h3",null,label));
      const controls=el("div","mf-inline");
      if(category==="legendary"){const pool=el("input");pool.type="number";pool.min=0;pool.max=10;pool.value=c.legendaryPool;pool.setAttribute("aria-label","Legendary points per round");pool.title="Legendary points per round";pool.onchange=()=>{const next=combat();next.legendaryPool=pool.value;writeCombat(next);};controls.append(pool);}
      controls.append(btn("plus","Add "+label,e=>{const next=combat();const a=newAction(category,category==="action"?"attack":"effect");next.actions.push(a);writeCombat(next);const n=root.querySelector('[data-action-id="'+CSS.escape(a.id)+'"] button[data-action-edit]');if(n)editAction(a.id,n);}),btn("book-open","Browse Items for "+label,e=>browse("combat",e.currentTarget,category)));
      head.append(controls);box?.append(head);
      const section=el("div","mf-action-rows");box?.append(section);
      const members=c.actions.filter(a=>a.category===category);
      if(!members.length)section.append(el("small","mf-help","None"));
      for(const a of members){
        const planned=plan?.combat?.rows.find(r=>r.id===a.id);
        const row=el("div","mf-sheet-item mf-action-row");row.dataset.actionId=a.id;
        const copy=el("div","mf-action-description");copy.append(el("strong",null,a.name),el("small",null,[a.routine?a.routine+" ×"+a.count:null,planned?.detail??a.kind,planned?planned.average+" DPR":null].filter(Boolean).join(" · ")));
        const buttons=el("div","mf-trait-actions");
        const edit=btn("gear","Edit "+a.name,e=>editAction(a.id,e.currentTarget,planned));edit.dataset.actionEdit="";buttons.append(edit,btn("copy","Duplicate "+a.name,()=>{const next=combat();next.actions.push({...a,id:foundry.utils.randomID(),name:a.name+" copy"});writeCombat(next);}),btn("arrow-up","Move "+a.name+" up",()=>{const next=combat(),i=next.actions.findIndex(x=>x.id===a.id),prev=next.actions.findLastIndex((x,j)=>j<i&&x.category===a.category);if(prev>=0){[next.actions[i],next.actions[prev]]=[next.actions[prev],next.actions[i]];writeCombat(next);}}),btn("trash","Remove "+a.name,()=>{const next=combat();next.actions=next.actions.filter(x=>x.id!==a.id);writeCombat(next);}));
        row.append(copy,buttons);section.append(row);
      }
    }
    const spellBox=root.querySelector("[data-spell-list]");spellBox?.replaceChildren();
    for(const spell of [...s.spells].sort((a,b)=>a.level-b.level||a.name.localeCompare(b.name))){
      const row=el("div","mf-sheet-item mf-action-row"),body=el("div","mf-action-description");
      body.append(el("strong",null,spell.name),el("small",null,(spell.level?"Level "+spell.level:"Cantrip")+" · "+spell.method+(spell.method==="innate"?" · "+(spell.recharge?"Recharge "+spell.recharge+"–6":spell.uses+"/rest"):"")));
      const controls=el("div","mf-trait-actions");controls.append(btn("gear","Edit "+spell.name,e=>editSpell(spell.uuid,e.currentTarget)),btn("swords","Reference "+spell.name+" in combat",()=>{const next=combat();if(!next.actions.some(a=>a.sourceUuid===spell.uuid)){next.actions.push({...newAction("action","reference"),sourceUuid:spell.uuid,name:spell.name,kind:"reference",resolution:"automatic"});writeCombat(next);}}),btn("trash","Remove "+spell.name,()=>{const next=spells();next.spells=next.spells.filter(x=>x.uuid!==spell.uuid);writeSpells(next);}));
      row.append(body,controls);spellBox?.append(row);
    }
    if(!s.spells.length)spellBox?.append(el("small","mf-help","No selected spells"));
    const slots=root.querySelector("[data-native-slots]");slots?.replaceChildren();if(s.mode==="level"||s.mode==="preserve"){const slotValues=s.mode==="level"?spellSlots(s):(plan.liveSpellSlots??[]).map(v=>v.max??v.override??0);for(const [i,n] of slotValues.entries())if(n){const card=el("div","mf-slot-card");card.append(el("small",null,"Level "+(i+1)),el("strong",null,s.mode==="preserve"?String(plan.liveSpellSlots[i]?.value??n)+"/"+n:String(n)));slots?.append(card);}}
    text(root,"[data-native-caster-summary]",s.mode==="level"?"Effective caster level "+s.level:s.mode==="preserve"?"Preserve actor spell slots":s.mode==="innate"?"Innate and at-will casting":"No managed slots");
  }
  return {render};
}
