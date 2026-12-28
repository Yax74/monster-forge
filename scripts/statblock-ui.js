import { ABILITIES, DEFAULTS, ACTOR_SIZES, getSpeciesProfiles } from "./constants.js";
import { abilityModifier, estimateNativeAc } from "./foundation.js";
import { modifierRegistry, normalizeCustomTraits, customTraitDelta, traitModifierLabel, SKILLS, MOVEMENTS, SENSES, readNpcFields } from "./statblock.js";
import { getBoostCatalog, recommendBoosts } from "./boosts.js";
import { applyRecommendedAttacks } from "./engine.js";

const node = (tag, cls, text) => {const element=document.createElement(tag); if(cls)element.className=cls;if(text!=null)element.textContent=text;return element;};
function button(icon,label,fn) {
  const element=node("button","mf-icon-button");element.type="button";element.title=label;element.setAttribute("aria-label",label);
  element.append(node("i","fa-solid fa-"+icon));element.addEventListener("click",event=>{event.preventDefault();fn(event);});return element;
}
function text(root,selector,value){for(const el of root.querySelectorAll(selector))el.textContent=String(value);}
const signed = n => (n>=0?"+":"")+n;
const path = (obj,key) => key.split(".").reduce((v,k)=>v?.[k],obj);
function traitForField(name) {
  if(name==="foundation.overrides.hp")return "hp";
  if(name==="foundation.overrides.ac")return "ac";
  if(name==="foundation.overrides.speed")return "movement.walk";
  if(name==="foundation.overrides.darkvision")return "sense.darkvision";
  if(name==="foundation.overrides.attackBonus")return "attack";
  if(name==="foundation.overrides.saveDc")return "spellDc";
  if(name==="npcFields.initiative")return "initiative";
  if(name==="npcFields.legendaryResistance")return "legres";
  if(name.startsWith("foundation.overrides.abilities."))return "ability."+name.split(".").at(-1);
  if(name.startsWith("npcFields.movement."))return "movement."+name.split(".").at(-1);
  if(name.startsWith("npcFields.senses."))return "sense."+name.split(".").at(-1);
  if(name.startsWith("npcFields.skills."))return "skill."+name.split(".").at(-1);
  if(name.startsWith("npcFields.saveProficiencies."))return "save."+name.split(".").at(-1);
  if(name.endsWith(".values")&&name.startsWith("npcFields.traits."))return "trait."+name.split(".")[2];
  return null;
}

export function installStatblockControls(root,form,{preview,activate,readConfig}) {
  const hidden=form.elements.namedItem("customTraits");
  const list=root.querySelector("[data-custom-traits-list]");
  let traits=[];
  const registry=modifierRegistry();
  const publish=()=>{hidden.value=JSON.stringify(traits);preview();if(popupTraitList&&popupTraitList.contains(document.activeElement))renderTraitCards(list);};
  const select=(entries,value,change)=>{
    const field=node("select");for(const [v,label] of entries){const opt=node("option",null,label);opt.value=v;opt.selected=String(v)===String(value);field.append(opt);}
    field.addEventListener("change",()=>change(field.value));return field;
  };
  let popupTraitList, popupTargets=[];
  function renderTraitCards(destination, targets=null){
    destination.replaceChildren();
    const included=traits.map((trait,index)=>({trait,index})).filter(({trait})=>!targets||trait.modifiers.some(m=>targets.includes(m.target)));
    if(!included.length)destination.append(node("p","mf-help","No matching custom traits."));
    included.forEach(({trait,index:i})=>{
      const card=node("div","mf-custom-trait-card");
      const head=node("div","mf-inline");
      const name=node("input");name.type="text";name.value=trait.name;name.maxLength=80;name.placeholder="Trait name";name.setAttribute("aria-label","Trait name");
      name.addEventListener("input",()=>{trait.name=name.value;publish();});
      head.append(name,button("trash","Delete trait",()=>{traits.splice(i,1);drawTraits();publish();}));card.append(head);
      trait.modifiers.forEach((mod,j)=>{
        const row=node("div","mf-modifier-row");
        const def=registry[mod.target]??registry.initiative;
        const target=select(Object.entries(registry).map(([key,def])=>[key,def.label]),mod.target,value=>{
          const next=registry[value];mod.target=value;mod.operation=next.ops[0];mod.value=next.kind==="set"?Object.keys(next.choices)[0]??"":1;drawTraits();publish();
        });target.setAttribute("aria-label","Property");
        const op=select(def.ops.map(v=>[v,v[0].toUpperCase()+v.slice(1)]),mod.operation,value=>{mod.operation=value;publish();});op.setAttribute("aria-label","Operation");
        let value;
        if(def.kind==="set")value=select(Object.entries(def.choices),mod.value,v=>{mod.value=v;publish();});
        else if(def.kind==="mode")value=node("span","mf-help","Native roll mode");
        else {value=node("input");value.type="number";value.min="-1000";value.max="1000";value.step="0.5";value.value=mod.value;value.addEventListener("input",()=>{mod.value=value.value;publish();});}
        value.setAttribute("aria-label","Modifier value");
        if(def.kind==="number"){
          const stepper=node("div","mf-stepper");
          const increment=delta=>{mod.value=Math.max(-1000,Math.min(1000,(Number(value.value)||0)+delta));value.value=mod.value;publish();};
          stepper.append(button("minus","Reduce modifier",()=>increment(-1)),value,button("plus","Increase modifier",()=>increment(1)));
          row.append(target,op,stepper);
        }else row.append(target,op,value);
        row.append(button("trash","Remove modifier",()=>{trait.modifiers.splice(j,1);drawTraits();publish();}));card.append(row);
      });
      const add=button("plus","Add another modifier",()=>{trait.modifiers.push({target:"initiative",operation:"add",value:1});drawTraits();publish();});add.append(node("span",null," Add modifier"));card.append(add);
      destination.append(card);
    });
  }
  function drawTraits(){renderTraitCards(list);if(popupTraitList)renderTraitCards(popupTraitList,popupTargets);}

  function reload(){try{traits=JSON.parse(hidden.value||"[]");}catch{traits=[];}if(!Array.isArray(traits))traits=[];drawTraits();}
  function addTrait(target="initiative",contextual=false) {
    const def=registry[target]??registry.initiative;
    traits.push({id:globalThis.foundry?.utils?.randomID?.()??String(Date.now()),name:def.label,modifiers:[{target:registry[target]?target:"initiative",operation:def.ops[0],value:def.kind==="set"?Object.keys(def.choices)[0]??"":1}]});
    drawTraits();publish();
    if(contextual){popupTraitList?.lastElementChild?.querySelector("input")?.focus();}
    else{activate("boosts");list.lastElementChild?.querySelector("input")?.focus();}
  }
  reload();
  for(const el of root.querySelectorAll("[data-add-custom-trait]"))el.addEventListener("click",()=>addTrait());
  for(const el of root.querySelectorAll("[data-jump-tab]"))el.addEventListener("click",()=>activate(el.dataset.jumpTab));
  const popover=node("div","mf-attribute-popover");
  popover.setAttribute("popover","auto");
  popover.setAttribute("role","dialog");
  const bank=root.querySelector("[data-popup-bank]");
  root.querySelector(".monster-forge").append(popover);
  let mounted=null, currentAnchor=null;
  const closePopup=()=>{if(popover.matches(":popover-open"))popover.hidePopover();};
  function restoreFields(){if(mounted){bank.append(mounted);mounted=null;}popupTraitList=null;popupTargets=[];}
  popover.addEventListener("toggle",()=>{if(!popover.matches(":popover-open")){restoreFields();currentAnchor?.focus({preventScroll:true});}});
  root.querySelector(".mf-tabs")?.addEventListener("click",closePopup);
  for(const action of ["undo","remove","delete-profile"])root.querySelector('[data-action="'+action+'"]')?.addEventListener("click",closePopup);
  form.addEventListener("mf-profile-loaded",closePopup);
  const labels={module:"Module settings",identity:"Identity",characteristics:"Creature characteristics",cr:"Challenge rating",role:"Combat role",tier:"Creature tier",hp:"Hit points",ac:"Armour class",movement:"Movement",senses:"Senses",saves:"Saving throws",skills:"Skills",initiative:"Initiative",defences:"Damage, conditions & languages",legres:"Legendary resistance"};
  const groupTargets=key=>Object.keys(registry).filter(target=>{
    if(key==="movement")return target.startsWith("movement.");
    if(key==="senses")return target.startsWith("sense.")||target==="passive.prc";
    if(key==="saves")return target==="save"||target.startsWith("save.")||target.startsWith("saveProf.");
    if(key==="skills")return target.startsWith("skill.")||target.startsWith("skillProf.")||target.startsWith("passive.")||target==="check"||target==="check.mode";
    if(key==="defences")return target.startsWith("trait.");
    if(key.startsWith("ability.")){const ability=key.split(".")[1];return target===key||target==="saveProf."+ability||target.startsWith("save."+ability)||target.startsWith("check."+ability);}
    return target===key||target.startsWith(key+".");
  });
  function proxyControl(destination,original,labelText){
    if(!original)return;
    const row=node("label","mf-attribute-option"+(original.type==="checkbox"?" mf-popup-checkbox":""));
    const proxy=original.cloneNode(true);
    proxy.removeAttribute("name");proxy.removeAttribute("id");proxy.removeAttribute("required");proxy.hidden=false;
    if(original.type==="checkbox"){proxy.checked=original.checked;row.append(proxy,node("span",null,labelText));}
    else {proxy.value=original.value;row.append(node("span",null,labelText),proxy);}
    // The canonical named field stays in the form, including when the popover closes.
    proxy.addEventListener("change",()=>{
      if(original.type==="checkbox")original.checked=proxy.checked;else original.value=proxy.value;
      original.dispatchEvent(new Event("change",{bubbles:true}));
    });
    destination.append(row);
  }
  function openPopup(key,anchor,input=null){
    closePopup();restoreFields();popover.replaceChildren();currentAnchor=anchor;
    const title=labels[key]??registry[key]?.label??key;
    popover.setAttribute("aria-label",title+" settings");
    popover.classList.toggle("mf-popover-wide",["module","skills","defences","movement","senses","saves"].includes(key));
    const header=node("div","mf-attribute-popover-heading");
    header.append(node("strong",null,title),button("xmark","Close settings",closePopup));popover.append(header);
    const body=node("div","mf-popup-settings");
    const traitTargets=groupTargets(key);
    if(traitTargets.length){
      const tabs=node("div","mf-popup-tabs");
      const settingsButton=button("gear","Settings",()=>switchPanel(false));settingsButton.append(node("span",null,"Settings"));
      const traitsButton=button("bolt","Traits",()=>switchPanel(true));traitsButton.append(node("span",null,"Traits"));
      tabs.append(settingsButton,traitsButton);popover.append(tabs);
      const traitPanel=node("div","mf-popup-traits");
      traitPanel.hidden=true;
      function switchPanel(showTraits){
        body.hidden=showTraits;traitPanel.hidden=!showTraits;
        settingsButton.classList.toggle("is-active",!showTraits);traitsButton.classList.toggle("is-active",showTraits);
        settingsButton.setAttribute("aria-pressed",String(!showTraits));traitsButton.setAttribute("aria-pressed",String(showTraits));if(popover.matches(":popover-open"))positionPopover(anchor);
      }
      const targetChoice=select(traitTargets.map(t=>[t,registry[t].label]),key==="movement"?"movement.walk":traitTargets[0],()=>{});
      targetChoice.setAttribute("aria-label","Modifier property");
      const add=button("plus","Add modifier trait",()=>addTrait(targetChoice.value,true));add.append(node("span",null,"Add trait"));
      const row=node("div","mf-popup-add-trait");row.append(targetChoice,add);traitPanel.append(row);
      popupTraitList=node("div","mf-popup-trait-list");popupTargets=traitTargets;traitPanel.append(popupTraitList);
      renderTraitCards(popupTraitList,popupTargets);
      const matchingBoosts=getBoostCatalog().entries.filter(entry=>entry.effect?.some(effect=>traitTargets.some(t=>registry[t].path===effect.key||t==="movement.walk"&&effect.key==="system.attributes.movement.walk")));
      if(matchingBoosts.length){
        traitPanel.append(node("strong",null,"Related library traits"));
        for(const entry of matchingBoosts){
          const field=[...form.querySelectorAll("[data-boost-item]")].find(el=>el.value===entry.id);if(!field)continue;
          const label=node("label","mf-attribute-option mf-popup-checkbox"),check=node("input");check.type="checkbox";check.checked=field.checked;
          check.addEventListener("change",()=>{field.checked=check.checked;field.dispatchEvent(new Event("change",{bubbles:true}));for(const el of traitPanel.querySelectorAll("[data-related-boost]"))el.checked=[...form.querySelectorAll("[data-boost-item]")].some(f=>f.value===el.dataset.relatedBoost&&f.checked);});
          check.dataset.relatedBoost=entry.id;label.append(check,node("span",null,entry.displayName??entry.name));traitPanel.append(label);
        }
      }
      const browse=button("book","Browse trait library",()=>{closePopup();activate("boosts");});browse.append(node("span",null,"Browse trait library"));traitPanel.append(browse);
      popover.append(body,traitPanel);switchPanel(false);
    }else popover.append(body);
    if(!input&&key==="movement")input=form.elements.namedItem("foundation.overrides.speed");
    if(input){
      if(input.dataset.recommended!=null)body.append(node("p","mf-attribute-status","Recommended: "+input.dataset.recommended+" · "+(input.value===""?"Automatic":"Manual override")));
      if(key!=="ac")proxyControl(body,input,key==="movement"?"Walking speed":key==="ac"?"Base AC":title);
    }
    const group=key.startsWith("ability.")?"abilities":key==="movement"||key==="senses"||key==="characteristics"?"body":key;
    const groupLabel={hp:"Apply hit points",ac:"Apply armour class",body:"Apply size, speed & vision",abilities:"Apply all ability scores"}[group];
    if(groupLabel)proxyControl(body,form.elements.namedItem("foundation.manage."+group),groupLabel);
    if(group==="hp")proxyControl(body,form.elements.namedItem("foundation.hpPolicy"),"Current HP after apply");
    const fields=bank?.querySelector('[data-attribute-fields="'+CSS.escape(key)+'"]');
    if(fields){mounted=fields;body.append(fields);}
    if(key==="ac"){
      // Selecting a calculation is a live draft change; show the base edit when appropriate.
      const mode=form.elements.namedItem("foundation.acMode"),base=form.elements.namedItem("foundation.overrides.ac");
      const sync=()=>{let row=body.querySelector("[data-ac-base-proxy]");if(!row){row=node("div");row.dataset.acBaseProxy="";body.append(row);}row.replaceChildren();if(["flat","natural"].includes(mode.value))proxyControl(row,base,mode.value==="natural"?"Natural armour base":"Flat AC");};
      sync();mode.addEventListener("change",sync,{signal:popupAbort.signal});
    }
    popover.showPopover();
    positionPopover(anchor);
  }
  let popupAbort=new AbortController();
  function positionPopover(anchor){
    const rect=anchor.getBoundingClientRect(),width=popover.offsetWidth,height=popover.offsetHeight;
    popover.style.left=Math.max(8,Math.min(rect.left+rect.width/2-width/2,window.innerWidth-width-8))+"px";
    popover.style.top=Math.max(8,Math.min(window.innerHeight-height-8,rect.bottom+height+8<=window.innerHeight?rect.bottom+6:rect.top-height-6))+"px";
  }
  function launchPopup(key,anchor,input=null){popupAbort.abort();popupAbort=new AbortController();openPopup(key,anchor,input);}
  for(const trigger of root.querySelectorAll("[data-popup-open]")){
    trigger.setAttribute("aria-haspopup","dialog");
    trigger.addEventListener("click",()=>launchPopup(trigger.dataset.popupOpen,trigger));
  }
  for(const input of form.querySelectorAll("input[type=number][name],input[data-step-number][name]")){
    const name=input.name;
    const auto=name.startsWith("foundation.overrides.")||name.endsWith(".diceOverride");
    const step=Number(input.dataset.step??input.step)||1;
    const min=input.min===""?(name==="npcFields.initiative"?-100:0):Number(input.min);
    const max=input.max===""?1000:Number(input.max);
    const card=input.closest(".mf-stat-card");
    const controls=card?.querySelector(".mf-card-controls");
    const vital=card?.classList.contains("mf-vital-card");
    const wrap=node("div",controls?"mf-stepper mf-card-stepper":"mf-stepper");
    const parent=input.parentNode;parent.insertBefore(wrap,input);wrap.append(input);
    const controlBar=controls??wrap;
    const fieldLabel=card?.querySelector("label")?.textContent??input.closest("label")?.textContent.trim()??name;
    const emit=()=>{input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));};
    const bump=delta=>{
      if(input.value && !Number.isFinite(Number(input.value))){globalThis.ui?.notifications?.warn("Edit this formula directly to change it.");return;}
      const current=input.value===""?Number(input.dataset.recommended??0):Number(input.value);
      input.value=String(Math.round(Math.max(min,Math.min(max,current+delta*step))*100)/100);emit();
    };
    const decrease=button("minus","Decrease "+fieldLabel,()=>bump(-1));
    if(controls&&!vital)controls.append(decrease);else wrap.prepend(decrease);
    const increase=button("plus","Increase "+fieldLabel,()=>bump(1));
    if(vital&&name==="foundation.overrides.speed"){
      const unit=node("span","mf-speed-unit","ft");wrap.append(unit);
    }
    (vital?wrap:controlBar).append(increase);
    const reset=button("rotate-left",auto?"Reset "+fieldLabel+" to recommendation":"Restore default "+fieldLabel,()=>{
      if(auto){
        input.value="";
        if(name==="foundation.overrides.ac"){
          const acMode=form.elements.namedItem("foundation.acMode");
          if(acMode&&!["flat","natural"].includes(acMode.value))acMode.value="flat";
        }
      }
      else if(["primary.count","secondary.count"].includes(name)){
        const recommended=applyRecommendedAttacks(readConfig());
        // This is the same recommendation for both profiles. Restore follow-CR after input listener.
        const primary=form.elements.namedItem("primary.count");const secondary=form.elements.namedItem("secondary.count");
        primary.value=recommended.primary.count;secondary.value=recommended.secondary.count;
        const follow=form.elements.namedItem("followCrAttacks");if(follow)follow.checked=true;preview();return;
      }else input.value=String(path(DEFAULTS,name)??(name==="npcFields.initiative"?"":0));
      emit();
    });
    if(vital){reset.classList.add("mf-recommended-button");reset.append(node("span",null,"Recommended"));}
    controlBar.append(reset);
    const target=traitForField(name);
    if(target&&controls){
      const key=target==="movement.walk"?"movement":target;
      const gear=button("gear",fieldLabel+" settings",event=>launchPopup(key,event.currentTarget,input));
      gear.setAttribute("aria-haspopup","dialog");gear.classList.add("mf-attribute-gear");
      card.append(gear);
      if(name==="foundation.overrides.ac"){
        const computed=node("span","mf-native-ac-value");computed.dataset.nativeAcValue="";computed.hidden=true;wrap.insertBefore(computed,input);
      }
    }
  }
  root.querySelector("[data-pick-portrait]")?.addEventListener("click",()=>{
    const field=form.elements.namedItem("newNpc.img");
    closePopup();
    const Picker=globalThis.foundry?.applications?.apps?.FilePicker?.implementation??globalThis.FilePicker;
    if(Picker)new Picker({type:"image",current:field.value,callback:value=>{field.value=value;preview();}}).browse();
  });
  const dropped=root.querySelector("[data-sheet-drop]");
  if(dropped){
    dropped.addEventListener("dragover",e=>{e.preventDefault();e.dataTransfer.dropEffect="copy";});
    dropped.addEventListener("drop",async e=>{
      e.preventDefault();
      try{
        const drag=JSON.parse(e.dataTransfer.getData("text/plain"));
        if(drag.type!=="Item"||!drag.uuid)return;
        const item=await fromUuid(drag.uuid);
        if(item?.documentName!=="Item")return;
        const matching=[...form.querySelectorAll("input[name='content.items']")].find(el=>el.value===item.uuid);
        if(matching)matching.checked=true;
        else addImportedItem(root,item.uuid,item.name);
        preview();
      }catch(error){ui.notifications.warn("Cannot import this Item: "+error.message);}
    });
  }
  for(const uuid of [...root.querySelectorAll("[data-imported-uuid]")])uuid.querySelector("button")?.addEventListener("click",()=>{uuid.remove();preview();});
  form.addEventListener("mf-profile-loaded",()=>{
    reload();
    // Profile JSON may reference an Item not found in the configured library.
    try{
      const config=JSON.parse(form.dataset.loadedProfile??"{}");
      const selected=config.selectedContent??[];
      const box=root.querySelector("[data-sheet-imported-items]");
      box?.replaceChildren();
      for(const uuid of selected)if(![...form.querySelectorAll("input[name='content.items']")].some(el=>el.value===uuid)){
        const row=addImportedItem(root,uuid,uuid);fromUuid(uuid).then(item=>{if(item)row.querySelector("span").textContent=item.name;}).catch(()=>{});
      }
    }catch{}
    preview();
  });
  function addImportedItem(root,uuid,name){
    const row=node("div","mf-sheet-item");row.dataset.importedUuid=uuid;
    const input=node("input");input.type="checkbox";input.name="content.items";input.value=uuid;input.checked=true;input.hidden=true;
    row.append(input,node("span",null,name),button("trash","Remove imported trait",()=>{row.remove();preview();}));
    root.querySelector("[data-sheet-imported-items]").append(row);return row;
  }
  return {addTrait};
}

export function expectedDamageEstimate(plan,traits) {
  const chance=(bonus,mode)=>{let p=Math.min(.95,Math.max(.05,.65+(bonus-plan.suggestedAttackBonus)*.05));if(mode>0)p=1-(1-p)**2;else if(mode<0)p=p*p;return p;};
  const mods=normalizeCustomTraits(traits).flatMap(t=>t.modifiers);
  const netMode=targets=>{
    const applicable=mods.filter(m=>targets.includes(m.target));
    const adv=applicable.some(m=>m.operation==="advantage"),dis=applicable.some(m=>m.operation==="disadvantage");
    return adv===dis?0:adv?1:-1;
  };
  const attack=(damage,count,ability,type,baseAttack)=>{
    const flat=plan.config.accuracyMode==="cr";
    const abilityScore=plan.foundation?.abilities?.[ability]??10;
    const abilityDelta=plan.foundation?abilityModifier(abilityScore+customTraitDelta(traits,"ability."+ability,abilityScore))-abilityModifier(abilityScore):0;
    const attackBonus=flat?plan.suggestedAttackBonus:baseAttack+abilityDelta+customTraitDelta(traits,"attack",0)+customTraitDelta(traits,"attack."+type,0);
    const damageBonus=customTraitDelta(traits,"damage."+type,0)+abilityDelta;
    const p=chance(attackBonus,netMode(["attack.mode","attack."+type+".mode"]));
    return {value:Math.max(0,damage+damageBonus*count)*p,bonus:attackBonus,p};
  };
  const classify=w=>(w.rangeType==="ranged"?"r":"m")+(w.classification==="spell"?"sak":"wak");
  const weapons=[plan.primary,plan.secondary].filter(Boolean).map(a=>attack(a.averagePerRound,a.count,a.weapon.ability,classify(a.weapon),a.attackBonus));
  let total=plan.config.sections.attacks?(plan.alternative?Math.max(...weapons.map(w=>w.value)):weapons.reduce((sum,w)=>sum+w.value,0)):0;
  if(plan.config.sections.attacks&&plan.tertiaryAverage)total+=plan.tertiaryAverage*(weapons[0]?.p??.65);
  for(const action of Object.values(plan.otherActions??{})){
    if(action.resolution!=="attack"){total+=action.averagePerRound;continue;}
    const type=(action.attackRange==="ranged"?"r":"m")+"wak";
    const base=(plan.actorProfile.abilityMods[action.attackAbility]??0)+plan.actorProfile.proficiency;
    total+=attack(action.averagePerRound,action.expectedUsesPerRound,action.attackAbility,type,base).value;
  }
  return {average:Math.round(total*10)/10,threeRound:Math.round(3*total*10)/10,primaryBonus:weapons[0]?.bonus};
}

const ABILITY_NAMES={str:"Strength",dex:"Dexterity",con:"Constitution",int:"Intelligence",wis:"Wisdom",cha:"Charisma"};
const SKILL_ABILITIES={acr:"dex",ani:"wis",arc:"int",ath:"str",dec:"cha",his:"int",ins:"wis",itm:"cha",inv:"int",med:"wis",nat:"int",prc:"wis",prf:"cha",per:"cha",rel:"int",slt:"dex",ste:"dex",sur:"wis"};
const titleCase=key=>key[0].toUpperCase()+key.slice(1);

// Draft preview, not a simulation of arbitrary external Active Effects or formulas.
export function sheetStatSummary(config,foundation,traits=[],actor) {
  const fields=config.npcFields??readNpcFields(actor);
  const abilityMods={},saves={},skills={},saveLabels=[],skillLabels=[];
  const modifiers=normalizeCustomTraits(traits).flatMap(t=>t.modifiers);
  const hasMode=targets=>{
    const modes=modifiers.filter(m=>targets.includes(m.target));
    const adv=modes.some(m=>m.operation==="advantage"),dis=modes.some(m=>m.operation==="disadvantage");
    return adv===dis?0:adv?1:-1;
  };
  for(const key of ABILITIES){
    const base=foundation.abilities[key];
    const mod=abilityModifier(base+customTraitDelta(traits,"ability."+key,base));
    abilityMods[key]=mod;
    const baseProf=Number(fields.saveProficiencies?.[key]??0);
    const prof=baseProf+customTraitDelta(traits,"saveProf."+key,baseProf);
    const bonus=customTraitDelta(traits,"save",0)+customTraitDelta(traits,"save."+key,0);
    saves[key]=mod+Math.floor(prof*foundation.proficiency)+bonus;
    if(prof||bonus||hasMode(["save.mode","save."+key+".mode"]))saveLabels.push(ABILITY_NAMES[key]+" "+signed(saves[key]));
  }
  for(const [key,label] of Object.entries(SKILLS)){
    const ability=actor?._source?.system?.skills?.[key]?.ability??SKILL_ABILITIES[key];
    const baseProf=Number(fields.skills?.[key]??0);
    const prof=baseProf+customTraitDelta(traits,"skillProf."+key,baseProf);
    const bonus=customTraitDelta(traits,"check",0)+customTraitDelta(traits,"check."+ability,0)+customTraitDelta(traits,"skill."+key,0);
    skills[key]=(abilityMods[ability]??0)+Math.floor(prof*foundation.proficiency)+bonus;
    if(prof||bonus||hasMode(["check.mode","check."+ability+".mode","skill."+key+".mode"]))skillLabels.push(label+" "+signed(skills[key]));
  }
  const perceptionAbility=actor?._source?.system?.skills?.prc?.ability??"wis";
  const passive=10+skills.prc+customTraitDelta(traits,"passive.prc",0)+5*hasMode(["check.mode","check."+perceptionAbility+".mode","skill.prc.mode"]);
  const rangeLabel=(key,raw,target)=>{
    if(raw!=null&&raw!==""&&!Number.isFinite(Number(raw)))return titleCase(key)+" (formula)";
    const base=Number(raw)||0;
    const total=Math.max(0,base+customTraitDelta(traits,target+"."+key,base));
    return total?titleCase(key)+" "+total+" ft":null;
  };
  const senses=["darkvision",...SENSES].map(k=>rangeLabel(k,k==="darkvision"?foundation.body.darkvision:fields.senses?.[k],"sense")).filter(Boolean);
  const movement=["walk",...MOVEMENTS].map(k=>rangeLabel(k,k==="walk"?foundation.body.speed:fields.movement?.[k],"movement")).filter(Boolean);
  if(fields.hover)movement.push("Hover");
  return {abilityMods,saves,skills,saveSummary:saveLabels.join(", ")||"None proficient",skillSummary:skillLabels.join(", ")||"None proficient",senseSummary:[...senses,"Passive Perception "+passive].join(", "),movementSummary:movement.join(", ")||"—"};
}

export function updateStatblockView(root,form,config,foundation,plan,activate,actor) {
  const traits=config.sections.boosts?config.customTraits??[]:[];
  const recommend={...foundation.derived,speed:foundation.recommendedBody?.speed??foundation.body.speed,darkvision:foundation.recommendedBody?.darkvision??foundation.body.darkvision};
  for(const ability of ABILITIES)recommend["abilities."+ability]=foundation.recommendedAbilities[ability];
  for(const input of form.querySelectorAll("input[name^='foundation.overrides.']")){
    const key=input.name.slice("foundation.overrides.".length);const val=recommend[key];
    if(val==null||input.type!=="number")continue;
    input.dataset.recommended=val;input.placeholder=String(val);
    input.closest(".mf-stepper")?.classList.toggle("is-overridden",input.value!=="");
    input.closest(".mf-stat-card")?.classList.toggle("is-overridden",input.value!=="");
    input.title=input.value===""?"Automatic · recommended "+val:"Manual override · recommended "+val;
  }
  const stats=sheetStatSummary(config,foundation,traits,actor);
  for(const ability of ABILITIES){
    text(root,"[data-sheet-ability-mod='"+ability+"']",signed(stats.abilityMods[ability]));
    text(root,"[data-sheet-save='"+ability+"']",signed(stats.saves[ability]));
  }
  for(const skill of Object.keys(SKILLS))text(root,"[data-sheet-skill='"+skill+"']",signed(stats.skills[skill]));
  text(root,"[data-sheet-save-summary]",stats.saveSummary);
  text(root,"[data-sheet-skill-summary]",stats.skillSummary);
  text(root,"[data-sheet-sense-summary]",stats.senseSummary);
  text(root,"[data-sheet-movement-summary]",stats.movementSummary);
  const fields=config.npcFields??readNpcFields(actor);
  const legres=Number(fields.legendaryResistance)||0;
  text(root,"[data-sheet-legres]",Math.max(0,legres+customTraitDelta(traits,"legres",legres))+" uses");
  const initBase=Number(fields.initiative||0);
  const init=stats.abilityMods.dex+(Number.isFinite(initBase)?initBase:0)+customTraitDelta(traits,"initiative",0)+(config.sections.boosts?plan.boosts.impact?.initiative??0:0);
  text(root,"[data-sheet-initiative]",Number.isFinite(initBase)?"Total "+signed(init):"Formula-based");
  const name=form.elements.namedItem("newNpc.name");if(name)text(root,"[data-sheet-name]",name.value||"New Creature");
  const species=config.newNpc.species||foundation.config.species;
  const speciesLabel=getSpeciesProfiles()[species]?.label??species;
  const creatureType=String(config.newNpc.creatureType||"humanoid");
  const creatureLabel=creatureType[0].toUpperCase()+creatureType.slice(1);
  const size=ACTOR_SIZES[foundation.body.size]??"Medium";
  text(root,"[data-sheet-characteristics]",size+" "+creatureLabel+(speciesLabel.toLowerCase()===creatureType.toLowerCase()?"":" · "+speciesLabel));
  text(root,"[data-sheet-cr]","CR "+foundation.stats.cr);
  text(root,"[data-sheet-role]",foundation.role.label);
  text(root,"[data-sheet-tier]",foundation.tier.label);
  const defences=Object.entries(fields.traits??{}).flatMap(([key,v])=>{const values=[...(v.values??[]),v.custom].filter(Boolean);return values.length?[( {dr:"Resist",di:"Immune",dv:"Vulnerable",ci:"Conditions",languages:"Languages"}[key]??key)+": "+values.join(", ")]:[];});
  text(root,"[data-sheet-defences]",defences.join(" · ")||"None specified");
  const acInput=form.elements.namedItem("foundation.overrides.ac"),acCard=acInput?.closest(".mf-stat-card"),acMode=foundation.config.acMode;
  if(acCard){
    const computed=estimateNativeAc(foundation,actor);
    const dynamic=acMode!=="flat";
    const display=acCard.querySelector("[data-native-ac-value]");display.hidden=!dynamic;display.textContent=computed??"—";
    acInput.hidden=dynamic;
    for(const b of acCard.querySelectorAll(".mf-card-stepper button"))b.disabled=dynamic&&acMode!=="natural";
    acCard.querySelector(".mf-card-controls button")?.classList.toggle("is-calculated",dynamic);
  }
  const img=root.querySelector("[data-sheet-portrait]");if(img){const value=form.elements.namedItem("newNpc.img")?.value||"icons/svg/mystery-man.svg";if(img.getAttribute("src")!==value)img.src=value;}
  const list=root.querySelector("[data-sheet-feature-list]");
  list?.replaceChildren();
  function addFeature(label,detail,buttons=[]){
    const row=node("div","mf-sheet-item");const description=node("div");description.append(node("strong",null,label),node("small",null,detail));row.append(description,...buttons);list.append(row);
  }
  for(const item of plan.boosts.selected){
    const group=getBoostCatalog().groups.find(g=>g.id===item.groupId);
    const rankOptions=(group?.options??[]).filter(o=>o.rank!=null);
    const index=rankOptions.findIndex(o=>o.id===item.id);
    const changeTo=next=>{
      const options=[...form.querySelectorAll("[data-boost-item]")].filter(el=>el.dataset.boostGroup===item.groupId);
      options.forEach(o=>o.checked=o.value===next);
      form.dispatchEvent(new Event("change",{bubbles:true}));
    };
    const buttons=[];
    if(index>=0){const prev=button("minus","Lower rank",()=>changeTo(rankOptions[index-1]?.id));prev.disabled=index===0;const next=button("plus","Higher rank",()=>changeTo(rankOptions[index+1]?.id));next.disabled=index===rankOptions.length-1;buttons.push(prev,next);const recommended=recommendBoosts({role:foundation.config.role,tier:foundation.config.tier}).find(id=>rankOptions.some(entry=>entry.id===id));if(recommended)buttons.push(button("rotate-left","Use recommended rank",()=>changeTo(recommended)));}
    buttons.push(button("trash","Remove trait",()=>changeTo(null)));
    addFeature(item.displayName??item.name,item.summary??item.automation??"Boost",buttons);
  }
  for(const checkbox of form.querySelectorAll("input[name='content.items']:checked")){
    if(checkbox.closest("[data-imported-uuid]"))continue;
    const label=checkbox.closest("[data-content-entry]")?.querySelector("strong")?.textContent??checkbox.value;
    addFeature(label,"Compendium trait",[button("trash","Remove trait",()=>{checkbox.checked=false;form.dispatchEvent(new Event("change",{bubbles:true}));})]);
  }

  if(!list?.childElementCount)list?.append(node("p","mf-help","No selected traits. Add from the library or create a modifier trait."));
  const actions=root.querySelector("[data-sheet-action-list]");actions?.replaceChildren();
  const row=(label,description)=>{
    const item=node("div","mf-sheet-item");const body=node("div");body.append(node("strong",null,label),node("small",null,description));item.append(body);actions?.append(item);
  };
  if(config.sections.attacks){
    if(plan.totalAttacks>1)row("Multiattack",plan.totalAttacks+" attacks");
    for(const a of [plan.primary,plan.secondary].filter(Boolean))row(a.weapon.name,a.formula+" · "+(config.accuracyMode==="cr"?signed(plan.suggestedAttackBonus):signed(a.attackBonus))+" to hit");
    if(config.tertiary.enabled)row(config.tertiary.name||config.tertiary.preset,"On-hit feature");
  }
  for(const [key,a] of Object.entries(plan.otherActions??{}))row(a.name,key+" · "+a.dice+"d"+a.die+" · "+a.averagePerRound+" average DPR");
  if(!actions?.childElementCount)actions?.append(node("p","mf-help","No generated attacks or optional actions selected."));
  const estimate=expectedDamageEstimate(plan,traits);
  text(root,"[data-sheet-expected-dpr]",estimate.average+" / round · "+estimate.threeRound+" / 3 rounds");
  for(const key of ["hp","ac"]){
    const input=form.elements.namedItem("foundation.overrides."+key);const base=key==="ac"?(estimateNativeAc(foundation,actor)??foundation.final.ac):foundation.final[key];const delta=customTraitDelta(traits,key,base)+(key==="ac"&&config.sections.boosts?(plan.boosts.impact?.ac??0):0);
    if(input&&delta){input.title+=" · With custom traits "+(base+delta);}
    const wrap=input?.closest(".mf-stepper");
    if(wrap){let badge=wrap.parentElement.querySelector("[data-modifier-total]");if(!badge){badge=node("small","mf-modifier-total");badge.dataset.modifierTotal="";wrap.after(badge);}badge.textContent=delta?"With selected traits "+(base+delta):"";badge.hidden=!delta;}
  }
}
