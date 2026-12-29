import { ABILITIES, DEFAULTS, ACTOR_SIZES, getSpeciesProfiles } from "./constants.js";
import { abilityModifier, estimateNativeAc, averageHpFormula } from "./foundation.js";
import { modifierRegistry, normalizeCustomTraits, customTraitDelta, traitModifierLabel, SKILLS, MOVEMENTS, SENSES, readNpcFields, traitOptions, projectItemModifiers, DYNAMIC_BONUSES, resolveTraitValue, resolveDynamicTraits, customTraitSection } from "./statblock.js";
import { getBoostCatalog, recommendBoosts, boostSection } from "./boosts.js";
import { applyRecommendedAttacks } from "./engine.js";

const node = (tag, cls, text) => {const element=document.createElement(tag); if(cls)element.className=cls;if(text!=null)element.textContent=text;return element;};
function button(icon,label,fn) {
  const element=node("button","mf-icon-button");element.type="button";element.title=label;element.setAttribute("aria-label",label);
  element.append(node("i","fa-solid fa-"+icon));element.addEventListener("click",event=>{event.preventDefault();fn(event);});return element;
}
function text(root,selector,value){for(const el of root.querySelectorAll(selector))el.textContent=String(value);}
const signed = n => (n>=0?"+":"")+n;
const plain = value => String(value??"").replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim();
const traitInfo = entry => [plain(entry.description??entry.summary), ({core:"Native effect",activity:"Native activity",midi:"Optional Midi-QOL/DAE automation",manual:"Manual feature"}[entry.automation]??plain(entry.automation))].filter(Boolean).join(" · ") || "No description available.";
function describe(element, description) {
  const info=plain(description)||"No description available.";
  element.title=info;
  element.setAttribute("aria-description", info);
}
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

  let traits=[];
  const registry=modifierRegistry();
  const publish=()=>{hidden.value=JSON.stringify(traits);preview();};
  const select=(entries,value,change)=>{
    const field=node("select");for(const [v,label] of entries){const opt=node("option",null,label);opt.value=v;opt.selected=String(v)===String(value);field.append(opt);}
    field.addEventListener("change",()=>change(field.value));return field;
  };
  let popupTraitList, popupTargets=[], editingId=null;
  function renderTraitCards(destination, targets=null, id=null){
    destination.replaceChildren();
    const included=traits.map((trait,index)=>({trait,index})).filter(({trait})=>(!id||trait.id===id)&&(!targets||trait.modifiers.some(m=>targets.includes(m.target))));
    if(!included.length)destination.append(node("p","mf-help","No matching custom traits."));
    included.forEach(({trait,index:i})=>{
      const card=node("div","mf-custom-trait-card");
      describe(card,trait.modifiers.map(traitModifierLabel).join("; "));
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
        else {
          const valueBox=node("div","mf-modifier-value");
          const isDynamic=Object.hasOwn(DYNAMIC_BONUSES,mod.value);
          if(def.formula){
            const source=select([["fixed","Fixed bonus"],...Object.entries(DYNAMIC_BONUSES)],isDynamic?mod.value:"fixed",v=>{
              mod.value=v==="fixed"?1:v;drawTraits();publish();
            });
            source.setAttribute("aria-label","Bonus source");valueBox.append(source);
          }
          if(!isDynamic){
            const number=node("input");number.type="number";number.min="-1000";number.max="1000";number.step="0.5";number.value=mod.value;number.setAttribute("aria-label","Modifier value");
            number.addEventListener("input",()=>{mod.value=number.value;publish();});
            const stepper=node("div","mf-stepper");
            const increment=delta=>{mod.value=Math.max(-1000,Math.min(1000,(Number(number.value)||0)+delta));number.value=mod.value;publish();};
            stepper.append(button("minus","Reduce modifier",()=>increment(-1)),number,button("plus","Increase modifier",()=>increment(1)));
            valueBox.append(stepper);
          }
          value=valueBox;
        }
        if(def.kind!=="number")value.setAttribute("aria-label","Modifier value");
        row.append(target,op,value);
        row.append(button("trash","Remove modifier",()=>{trait.modifiers.splice(j,1);drawTraits();publish();}));card.append(row);
      });
      const add=button("plus","Add another modifier",()=>{trait.modifiers.push({target:customTraitSection(trait)==="spellcasting"?"spellDc":"initiative",operation:"add",value:1});drawTraits();publish();});add.append(node("span",null," Add modifier"));card.append(add);
      destination.append(card);
    });
  }
  function drawTraits(){if(popupTraitList)renderTraitCards(popupTraitList,popupTargets,editingId);}

  function reload(){try{traits=JSON.parse(hidden.value||"[]");}catch{traits=[];}if(!Array.isArray(traits))traits=[];drawTraits();}
  function addTrait(target="initiative",contextual=false) {
    const def=registry[target]??registry.initiative;
    const trait={id:globalThis.foundry?.utils?.randomID?.()??String(Date.now()),name:def.label,modifiers:[{target:registry[target]?target:"initiative",operation:def.ops[0],value:def.kind==="set"?Object.keys(def.choices)[0]??"":1}]};
    traits.push(trait);
    drawTraits();publish();
    if(contextual){popupTraitList?.lastElementChild?.querySelector("input")?.focus();}
    return trait.id;
  }
  reload();
  for(const el of root.querySelectorAll("[data-add-custom-trait]"))el.addEventListener("click",()=>{
    const id=addTrait(el.dataset.addCustomTrait||"initiative");openTraitEditor(id,el);
  });
  form.addEventListener("mf-edit-trait",event=>openTraitEditor(event.detail.id,event.detail.anchor));
  form.addEventListener("mf-edit-boost",event=>openBoostEditor(event.detail.item,event.detail.anchor));
  form.addEventListener("mf-remove-trait",event=>{traits=traits.filter(trait=>trait.id!==event.detail);drawTraits();publish();});
  for(const el of root.querySelectorAll("[data-jump-tab]"))el.addEventListener("click",()=>activate(el.dataset.jumpTab));
  const popover=node("div","mf-attribute-popover");
  popover.setAttribute("popover","auto");
  popover.setAttribute("role","dialog");
  const bank=root.querySelector("[data-popup-bank]");
  root.querySelector(".monster-forge").append(popover);
  let mounted=null, currentAnchor=null, anchorRect=null;
  const reposition=()=>{if(currentAnchor&&popover.matches(":popover-open"))positionPopover(currentAnchor);};
  const observer=new ResizeObserver(reposition);observer.observe(popover);
  window.addEventListener("resize",reposition);
  const detach=new MutationObserver(()=>{if(!root.isConnected){window.removeEventListener("resize",reposition);observer.disconnect();detach.disconnect();}});
  detach.observe(document.body,{childList:true,subtree:true});
  // Scroll can move the anchor within a Foundry window.
  root.addEventListener("scroll",reposition,true);
  const field=name=>form.elements.namedItem(name);
  const emit=element=>element?.dispatchEvent(new Event("change",{bubbles:true}));
  const set=(name,value)=>{const el=field(name);if(!el)return;if(el.type==="checkbox")el.checked=Boolean(value);else el.value=String(value??"");};
  const managed=group=>field("foundation.manage."+group);
  const profStates=[0,.5,1,2], profNames=["Untrained","Half proficient","Proficient","Expertise"], profIcons=["○","◐","●","✪"];
  for(const control of root.querySelectorAll("[data-prof-field]")){
    const canonical=field(control.dataset.profField), label=control.getAttribute("aria-label");
    control.dataset.profLabel=label;
    control.addEventListener("click",()=>{
      if(canonical.type==="checkbox")canonical.checked=!canonical.checked;
      else canonical.value=String(profStates[(profStates.indexOf(Number(canonical.value))+1)%4]);
      emit(canonical);
    });
  }
  root.querySelector("[data-trained-only]")?.addEventListener("click",event=>{
    const el=event.currentTarget;el.setAttribute("aria-pressed",String(el.getAttribute("aria-pressed")!=="true"));preview();
  });
  for(const choice of root.querySelectorAll("[data-trait-description]")){describe(choice,choice.dataset.traitDescription);const check=choice.querySelector("input");if(check)describe(check,choice.dataset.traitDescription);}

  const closePopup=()=>{if(popover.matches(":popover-open"))popover.hidePopover();};
  function restoreFields(){if(mounted){mounted.hidden=false;bank.append(mounted);mounted=null;}popupTraitList=null;popupTargets=[];editingId=null;}
  popover.addEventListener("toggle",()=>{if(!popover.matches(":popover-open")){restoreFields();currentAnchor?.focus({preventScroll:true});}});
  root.querySelector(".mf-tabs")?.addEventListener("click",closePopup);
  for(const action of ["undo","remove","delete-profile"])root.querySelector('[data-action="'+action+'"]')?.addEventListener("click",closePopup);
  form.addEventListener("mf-profile-loaded",closePopup);
  const labels={"trait-library":"Trait library","spell-library":"Spellcasting library",spellAttack:"Spell attacks",spellDc:"Spell save DC",abilities:"Ability scores",module:"Module settings",identity:"Identity",characteristics:"Creature characteristics",cr:"Challenge rating",role:"Combat role",tier:"Creature tier",hp:"Hit points",ac:"Armour class",movement:"Movement",senses:"Senses",saves:"Saving throws",skills:"Skills",initiative:"Initiative",defences:"Damage, conditions & languages",legres:"Legendary resistance"};
  const groupTargets=key=>Object.keys(registry).filter(target=>{
    if(key==="spellAttack")return /^attack\.(msak|rsak)(\.mode)?$/.test(target);
    if(key==="movement")return target.startsWith("movement.");
    if(key==="senses")return target.startsWith("sense.")||target==="passive.prc";
    if(key==="saves")return target==="save"||target==="save.mode";
    if(key.startsWith("save."))return target===key||target===key+".mode"||target==="saveProf."+key.split(".")[1];
    if(key==="skills")return ["skill","skill.mode","check","check.mode"].includes(target);
    if(key.startsWith("skill."))return target===key||target===key+".mode"||target==="skillProf."+key.split(".")[1]||target==="passive."+key.split(".")[1];
    if(key==="abilities")return ["check","check.mode"].includes(target);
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
    closePopup();restoreFields();popover.replaceChildren();currentAnchor=anchor;anchorRect=anchor.getBoundingClientRect();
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
          const choice=button(field.checked?"check":"plus",entry.displayName??entry.name,()=>{
            field.checked=!field.checked;field.dispatchEvent(new Event("change",{bubbles:true}));
            for(const el of traitPanel.querySelectorAll("[data-related-boost]")){
              const checked=[...form.querySelectorAll("[data-boost-item]")].some(f=>f.value===el.dataset.relatedBoost&&f.checked);
              el.setAttribute("aria-pressed",String(checked));el.querySelector("i").className="fa-solid fa-"+(checked?"check":"plus");
            }
          });
          choice.dataset.relatedBoost=entry.id;choice.setAttribute("aria-pressed",String(field.checked));
          choice.append(node("span",null,entry.displayName??entry.name));describe(choice,traitInfo(entry));traitPanel.append(choice);
        }
      }
      const browse=button("book","Browse trait library",()=>{closePopup();activate(["spellDc","spellAttack"].includes(key)?"spellcasting":"boosts");});browse.append(node("span",null,"Browse trait library"));traitPanel.append(browse);
      popover.append(body,traitPanel);switchPanel(key==="spellAttack"||key==="spellDc");
    }else popover.append(body);
    if(!input&&key==="movement")input=field("foundation.overrides.speed");
    if(!input&&key==="senses")input=field("foundation.overrides.darkvision");
    const group=key.startsWith("ability.")?"abilities":key==="characteristics"?"size":key;
    if(input?.dataset.recommended!=null)body.append(node("p","mf-attribute-status","Recommended: "+input.dataset.recommended+(input.value===""?" · Automatic":" · Manual override")));
    const fields=bank?.querySelector('[data-attribute-fields="'+CSS.escape(key)+'"]');
    if(fields){mounted=fields;body.append(fields);}
    const controls=node("div","mf-mode-controls");body.prepend(controls);
    const addSelect=(label,entries,value,change)=>{
      const row=node("label","mf-popup-mode");row.append(node("span",null,label),select(entries,value,change));controls.append(row);return row.lastElementChild;
    };
    const manage=key.startsWith("ability.")?null:managed(group);
    const resetValue=()=>{if(input)input.value="";};
    const setManaged=value=>{if(manage)manage.checked=value;};
    const renderInput=()=>{base.replaceChildren();if(input)proxyControl(base,input,key==="movement"?"Walking speed":key==="senses"?"Darkvision":title);};
    const base=node("div","mf-popup-base");
    if(key==="ac"){
      const mode=field("foundation.acMode"),ac=field("foundation.overrides.ac");
      const source=mode.closest("label");source.hidden=true;
      const options=[["preserve","Preserve existing"],["recommended","Recommended"],...Array.from(mode.options).filter(o=>o.value!=="preserve").map(o=>[o.value,o.textContent])];
      const current=!manage.checked?"preserve":mode.value==="flat"&&ac.value===""?"recommended":mode.value;
      const sync=choice=>{
        setManaged(choice!=="preserve");mode.value=choice==="recommended"?"flat":choice;
        if(choice==="recommended")ac.value="";
        else if(["flat","natural"].includes(choice)&&ac.value==="")ac.value=ac.dataset.recommended??"10";
        base.replaceChildren();
        if(["flat","natural"].includes(choice))proxyControl(base,ac,choice==="natural"?"Natural armour base":"Flat AC");
        if(fields)fields.hidden=choice==="preserve"||choice==="recommended"||choice==="flat";
      };
      addSelect("Calculation",options,current,choice=>{sync(choice);preview();reposition();});
      // Do not change the draft just by opening settings.
      base.replaceChildren();if(["flat","natural"].includes(current))proxyControl(base,ac,current==="natural"?"Natural armour base":"Flat AC");
      if(fields)fields.hidden=["preserve","recommended","flat"].includes(current);
      controls.append(base);
    }else if(key==="hp"){
      const hpMode=field("foundation.hpMode");
      const current=!manage.checked?"preserve":hpMode.value==="formula"?"formula":input.value===""?"recommended":"fixed";
      const details=node("div","mf-popup-settings");controls.append(base,details);
      const sync=(choice,change)=>{
        if(change){setManaged(choice!=="preserve");hpMode.value=choice==="formula"?"formula":"value";if(choice==="recommended")resetValue();if(choice==="fixed"&&input.value==="")input.value=input.dataset.recommended??"1";}
        base.replaceChildren();details.replaceChildren();
        if(choice==="fixed")renderInput();
        if(choice!=="preserve")proxyControl(details,field("foundation.hpPolicy"),"Current HP after apply");
        if(fields)fields.hidden=choice!=="formula";
      };
      const mode=addSelect("Maximum HP",[["preserve","Preserve existing"],["recommended","Recommended"],["fixed","Fixed value"],["formula","Hit dice formula"]],current,choice=>{sync(choice,true);preview();reposition();});
      controls.prepend(mode.parentElement);sync(current,false);
    }else if(manage){
      const current=!manage.checked?"preserve":input&&input.value===""?"recommended":"custom";
      const options=key==="abilities"?[["preserve","Preserve all scores"],["custom","Apply edited scores"]]:[["preserve","Preserve existing"],["recommended","Recommended"],["custom","Custom"]];
      const mode=addSelect("Mode",options,current==="recommended"&&key==="abilities"?"custom":current,choice=>{
        setManaged(choice!=="preserve");
        if(choice==="recommended"){resetValue();if(key==="characteristics")set("foundation.overrides.size","");}
        if(choice==="custom"&&input&&input.value==="")input.value=input.dataset.recommended??"0";
        base.replaceChildren();if(choice==="custom"&&input)renderInput();
        if(fields&&key!=="characteristics")fields.hidden=choice==="preserve";
        preview();reposition();
      });
      if(current==="custom"&&input)renderInput();controls.append(base);
      if(fields&&key!=="characteristics")fields.hidden=current==="preserve";
      if(key==="abilities"){
        const reset=button("rotate-left","Reset all scores to recommended",()=>{
          if(!window.confirm("Reset all six ability score overrides to recommended values?"))return;
          for(const ability of ABILITIES)set("foundation.overrides.abilities."+ability,"");
          setManaged(true);mode.value="custom";preview();
        });reset.append(node("span",null,"Reset all to recommended"));controls.append(reset);
      }
    }else if(input)proxyControl(controls,input,title);
    if(key==="saves"||key==="skills")body.append(node("p","mf-help","Click the proficiency circles on the statblock. Use Traits here for global roll modifiers, or the individual cog for a specific roll."));
    if(key.startsWith("save.")||key.startsWith("skill.")){
      const isSave=key.startsWith("save."),id=key.split(".")[1],canonical=field("npcFields."+(isSave?"saveProficiencies.":"skills.")+id);
      const options=isSave?[["0","Untrained"],["1","Proficient"]]:[[0,"Untrained"],[.5,"Half proficiency"],[1,"Proficient"],[2,"Expertise"]];
      addSelect("Proficiency",options,isSave?Number(canonical.checked):canonical.value,value=>{if(isSave)canonical.checked=value==="1";else canonical.value=value;emit(canonical);});
    }
    if(key.startsWith("trait.")&&fields){
      const values=fields.querySelector("select[multiple]"),chips=fields.querySelector("[data-choice-chips]");
      chips.replaceChildren();
      for(const option of values.options){
        const chip=node("button","mf-choice-chip",option.textContent);chip.type="button";chip.setAttribute("aria-pressed",String(option.selected));
        chip.addEventListener("click",()=>{option.selected=!option.selected;chip.setAttribute("aria-pressed",String(option.selected));emit(values);});chips.append(chip);
      }
    }
    popover.showPopover();
    positionPopover(anchor);
  }
  let popupAbort=new AbortController();
  function positionPopover(anchor){
    const rect=anchor.isConnected?anchor.getBoundingClientRect():anchorRect??anchor.getBoundingClientRect(),width=popover.offsetWidth,height=popover.offsetHeight;
    popover.style.margin="0";
    popover.style.left=Math.max(8,Math.min(rect.left+rect.width/2-width/2,window.innerWidth-width-8))+"px";
    popover.style.top=Math.max(8,Math.min(window.innerHeight-height-8,rect.bottom+height+8<=window.innerHeight?rect.bottom+6:rect.top-height-6))+"px";
  }
  function openTraitEditor(id,anchor){
    closePopup();restoreFields();popover.replaceChildren();currentAnchor=anchor;anchorRect=anchor.getBoundingClientRect();
    popover.setAttribute("aria-label","Edit modifier trait");popover.classList.add("mf-popover-wide");
    const header=node("div","mf-attribute-popover-heading");header.append(node("strong",null,"Modifier trait"),button("xmark","Close editor",closePopup));popover.append(header);
    popupTraitList=node("div","mf-popup-trait-list");popupTargets=null;editingId=id;popover.append(popupTraitList);
    renderTraitCards(popupTraitList,null,id);popover.showPopover();positionPopover(anchor);popupTraitList.querySelector("input")?.focus({preventScroll:true});
  }
  function openBoostEditor(item,anchor){
    const checked=[...form.querySelectorAll("[data-boost-item]")].find(el=>el.value===item.id&&el.checked);
    const canonical=checked?.closest("[data-content-entry]")?.querySelector("[data-boost-name-input]")??field("boosts.name."+item.groupId);
    if(!canonical)return;
    closePopup();restoreFields();popover.replaceChildren();currentAnchor=anchor;anchorRect=anchor.getBoundingClientRect();
    popover.setAttribute("aria-label","Edit "+item.name);popover.classList.remove("mf-popover-wide");
    const header=node("div","mf-attribute-popover-heading");header.append(node("strong",null,item.name),button("xmark","Close editor",closePopup));popover.append(header);
    const description=node("p","mf-help",traitInfo(item));popover.append(description);
    const label=node("label","mf-attribute-option");const input=node("input");input.type="text";input.maxLength=80;input.placeholder="Keep item name";input.value=canonical.value;
    label.append(node("span",null,"Custom item name"),input);popover.append(label);
    input.addEventListener("change",()=>{canonical.value=input.value;emit(canonical);});
    popover.showPopover();positionPopover(anchor);input.focus({preventScroll:true});
  }
  function launchPopup(key,anchor,input=null){popupAbort.abort();popupAbort=new AbortController();openPopup(key,anchor,input);}
  for(const step of root.querySelectorAll("[data-resource-step]"))step.addEventListener("click",()=>{
    const input=field("npcFields.legendaryResistance");input.value=String(Math.min(30,Math.max(0,Number(input.value||0)+Number(step.dataset.resourceStep))));emit(input);
  });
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
      input.value=String(Math.round(Math.max(min,Math.min(max,current+delta*step))*100)/100);
      if(name==="foundation.overrides.hp"){set("foundation.manage.hp",true);set("foundation.hpMode","value");}
      if(name==="foundation.overrides.ac"){set("foundation.manage.ac",true);if(!["flat","natural"].includes(field("foundation.acMode").value))set("foundation.acMode","flat");}
      if(name==="foundation.overrides.speed")set("foundation.manage.movement",true);
      if(name.startsWith("foundation.overrides.abilities."))set("foundation.manage.abilities",true);
      emit();
    };
    input.addEventListener("input",event=>{
      if(!event.isTrusted)return;
      if(name==="foundation.overrides.hp"){set("foundation.manage.hp",true);set("foundation.hpMode","value");}
      if(name==="foundation.overrides.ac"){set("foundation.manage.ac",true);set("foundation.acMode","flat");}
      if(name==="foundation.overrides.speed")set("foundation.manage.movement",true);
      if(name.startsWith("foundation.overrides.abilities."))set("foundation.manage.abilities",true);
    });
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
        if(name==="foundation.overrides.hp"){set("foundation.manage.hp",true);set("foundation.hpMode","value");}
        if(name==="foundation.overrides.speed")set("foundation.manage.movement",true);
        if(name.startsWith("foundation.overrides.abilities."))set("foundation.manage.abilities",true);
        if(name==="foundation.overrides.ac"){
          const acMode=form.elements.namedItem("foundation.acMode");
          if(acMode)acMode.value="flat";set("foundation.manage.ac",true);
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
  form.addEventListener("mf-import-item",e=>{const item=e.detail;const match=[...form.querySelectorAll("input[name='content.items']")].find(el=>el.value===item.uuid);if(match)match.checked=true;else addImportedItem(root,item.uuid,item.name,item.system?.description?.value,item.img);preview();});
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
        else addImportedItem(root,item.uuid,item.name,item.system?.description?.value,item.img);
        preview();
      }catch(error){ui.notifications.warn("Cannot import this Item: "+error.message);}
    });
  }
  for(const row of root.querySelectorAll("[data-imported-uuid]")){
    row.querySelector("button")?.addEventListener("click",()=>{row.remove();preview();});
    Promise.resolve(fromUuid(row.dataset.importedUuid)).then(item=>{if(item){describe(row,item.system?.description?.value);row.dataset.img=item.img??"";preview();}}).catch(()=>{});
  }
  form.addEventListener("mf-profile-loaded",()=>{
    reload();
    // Profile JSON may reference an Item not found in the configured library.
    try{
      const config=JSON.parse(form.dataset.loadedProfile??"{}");
      const selected=config.selectedContent??[];
      const box=root.querySelector("[data-sheet-imported-items]");
      box?.replaceChildren();
      for(const uuid of selected)if(![...form.querySelectorAll("input[name='content.items']")].some(el=>el.value===uuid)){
        const row=addImportedItem(root,uuid,uuid);fromUuid(uuid).then(item=>{if(item){row.querySelector("span").textContent=item.name;describe(row,item.system?.description?.value);row.dataset.img=item.img??"";preview();}}).catch(()=>{});
      }
    }catch{}
    preview();
  });
  function addImportedItem(root,uuid,name,description,img){
    const row=node("div","mf-sheet-item");row.dataset.importedUuid=uuid;row.dataset.img=img??"";
    const input=node("input");input.type="checkbox";input.name="content.items";input.value=uuid;input.checked=true;input.hidden=true;
    row.append(input,node("span",null,name),button("trash","Remove imported trait",()=>{row.remove();preview();}));
    describe(row,description);root.querySelector("[data-sheet-imported-items]").append(row);return row;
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
  const abilityMods={},scores={},saves={},skills={},saveLabels=[],skillLabels=[],saveBreakdowns={},skillBreakdowns={},saveModes={},skillModes={},trainedSkills={};
  const raw=actor?._source?.system??actor?.system??{};

  for(const key of ABILITIES){
    const base=foundation.abilities[key];
    abilityMods[key]=abilityModifier(scores[key]=base+customTraitDelta(traits,"ability."+key,base));
  }
  const context={abilityMods,proficiency:foundation.proficiency};
  const numeric=v=>resolveTraitValue(v,context)??0;
  traits=resolveDynamicTraits(traits,context);
  const modifiers=normalizeCustomTraits(traits).flatMap(t=>t.modifiers);
  const hasMode=targets=>{
    const modes=modifiers.filter(m=>targets.includes(m.target));
    const adv=modes.some(m=>m.operation==="advantage"),dis=modes.some(m=>m.operation==="disadvantage");
    return adv===dis?0:adv?1:-1;
  };
  for(const key of ABILITIES){
    const mod=abilityMods[key];
    const baseProf=Number(fields.saveProficiencies?.[key]??0);
    const prof=baseProf+customTraitDelta(traits,"saveProf."+key,baseProf);
    const native=numeric(raw.rolls?.ability?.save?.bonus)+numeric(raw.abilities?.[key]?.save?.roll?.bonus);
    const bonus=customTraitDelta(traits,"save",0)+customTraitDelta(traits,"save."+key,0)+native;
    const pb=Math.floor(prof*foundation.proficiency);
    saves[key]=mod+pb+bonus;
    saveModes[key]=hasMode(["save.mode","save."+key+".mode"]);
    saveBreakdowns[key]=key.toUpperCase()+" "+signed(mod)+" · proficiency "+signed(pb)+" · bonuses "+signed(bonus)+" = "+signed(saves[key]);
    if(prof||bonus||hasMode(["save.mode","save."+key+".mode"]))saveLabels.push(ABILITY_NAMES[key]+" "+signed(saves[key]));
  }
  for(const [key,label] of Object.entries(SKILLS)){
    const ability=actor?._source?.system?.skills?.[key]?.ability??SKILL_ABILITIES[key];
    const baseProf=Number(fields.skills?.[key]??0);
    const prof=baseProf+customTraitDelta(traits,"skillProf."+key,baseProf);
    const native=numeric(raw.rolls?.ability?.check?.bonus)+numeric(raw.rolls?.ability?.skill?.bonus)+numeric(raw.abilities?.[ability]?.check?.roll?.bonus)+numeric(raw.skills?.[key]?.roll?.bonus);
    const bonus=customTraitDelta(traits,"check",0)+customTraitDelta(traits,"skill",0)+customTraitDelta(traits,"check."+ability,0)+customTraitDelta(traits,"skill."+key,0)+native;
    const pb=Math.floor(prof*foundation.proficiency);
    skills[key]=(abilityMods[ability]??0)+pb+bonus;
    skillModes[key]=hasMode(["check.mode","skill.mode","check."+ability+".mode","skill."+key+".mode"]);
    trainedSkills[key]=!!(prof||bonus||skillModes[key]);
    skillBreakdowns[key]=ability.toUpperCase()+" "+signed(abilityMods[ability]??0)+" · proficiency "+signed(pb)+" · bonuses "+signed(bonus)+" = "+signed(skills[key]);
    if(prof||bonus||hasMode(["check.mode","check."+ability+".mode","skill."+key+".mode"]))skillLabels.push(label+" "+signed(skills[key]));
  }
  const perceptionAbility=actor?._source?.system?.skills?.prc?.ability??"wis";
  const passive=10+skills.prc+customTraitDelta(traits,"passive.prc",0)+5*hasMode(["check.mode","skill.mode","check."+perceptionAbility+".mode","skill.prc.mode"]);
  const rangeLabel=(key,raw,target)=>{
    if(raw!=null&&raw!==""&&!Number.isFinite(Number(raw)))return titleCase(key)+" (formula)";
    const base=Number(raw)||0;
    const total=Math.max(0,base+customTraitDelta(traits,target+"."+key,base));
    return total?titleCase(key)+" "+total+" ft":null;
  };
  const senses=["darkvision",...SENSES].map(k=>rangeLabel(k,k==="darkvision"?foundation.body.darkvision:fields.senses?.[k],"sense")).filter(Boolean);
  const movement=["walk",...MOVEMENTS].map(k=>rangeLabel(k,k==="walk"?foundation.body.speed:fields.movement?.[k],"movement")).filter(Boolean);
  if(fields.hover)movement.push("Hover");
  return {abilityMods,scores,saves,skills,saveBreakdowns,skillBreakdowns,saveModes,skillModes,trainedSkills,saveSummary:saveLabels.join(", ")||"None proficient",skillSummary:skillLabels.join(", ")||"None proficient",senseSummary:[...senses,"Passive Perception "+passive].join(", "),movementSummary:movement.join(", ")||"—"};
}

function renderTags(root,selector,labels){
  for(const el of root.querySelectorAll(selector)){
    el.replaceChildren();
    if(!labels.length)el.append(node("span","mf-empty-value","—"));
    else for(const label of labels)el.append(node("span","mf-stat-tag",label));
  }
}
export function updateStatblockView(root,form,config,foundation,plan,activate,actor) {
  const customTraits=normalizeCustomTraits(config.customTraits).filter(trait=>config.sections[customTraitSection(trait)]);
  const impact=plan.boosts.impact??{};
  const boostModifiers=Object.entries({save:impact.saves,ac:impact.ac,initiative:impact.initiative,"movement.walk":impact.speed}).filter(([,value])=>Number(value)).map(([target,value])=>({target,operation:"add",value}));
  const retained=projectItemModifiers(plan.retainedPreviewItems,{proficiency:foundation.proficiency});
  const selected=projectItemModifiers(plan.selectedPreviewItems,{proficiency:foundation.proficiency});
  const direct=projectItemModifiers([{name:"Actor effects",effects:Array.from(actor?.effects?.values?.()??actor?.effects??[]).filter(effect=>!effect.transfer)}],{proficiency:foundation.proficiency,includeActorEffects:true});
  const traits=[...retained,...direct,...selected,...customTraits,{name:"Selected library boosts",modifiers:boostModifiers}];
  const raw=actor?._source?.system??actor?.system??{};
  const live=actor?.system??{};
  const manage=foundation.config.manage;
  const apply=config.sections.foundation&&foundation.config.mode==="apply";
  const baseFoundation={...foundation,abilities:{...foundation.abilities},body:{...foundation.body}};
  if(!apply||!manage.abilities)for(const k of ABILITIES)baseFoundation.abilities[k]=raw.abilities?.[k]?.value??foundation.abilities[k];
  if(!apply||!manage.movement)baseFoundation.body.speed=Number(raw.attributes?.movement?.speeds?.walk??live.attributes?.movement?.speeds?.walk??foundation.body.speed)||0;
  if(!apply||!manage.senses)baseFoundation.body.darkvision=raw.attributes?.senses?.ranges?.darkvision??foundation.body.darkvision;
  if(!apply||!manage.size)baseFoundation.body.size=raw.traits?.size??foundation.body.size;
  if(!config.sections.build)baseFoundation.proficiency=live.attributes?.prof??foundation.proficiency;
  const fields={...(apply?config.npcFields:readNpcFields(actor))??readNpcFields(actor)};
  const originals=readNpcFields(actor);
  if(!manage.movement){fields.movement=originals.movement;fields.hover=originals.hover;}
  if(!manage.senses)fields.senses=originals.senses;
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
  const stats=sheetStatSummary({...config,npcFields:fields},baseFoundation,traits,actor);
  const displayRoll=(selector,value,breakdown,mode)=>{
    for(const el of root.querySelectorAll(selector)){
      el.textContent=signed(value)+(mode>0?" ↑":mode<0?" ↓":"");
      describe(el,breakdown+(mode>0?" · Advantage":mode<0?" · Disadvantage":""));
    }
  };
  const trainedOnly=root.querySelector("[data-trained-only]")?.getAttribute("aria-pressed")==="true";
  for(const el of root.querySelectorAll("[data-prof-field]")){
    const canonical=form.elements.namedItem(el.dataset.profField);
    const value=canonical.type==="checkbox"?Number(canonical.checked):Number(canonical.value);
    const index=[0,.5,1,2].indexOf(value);
    const label=["Untrained","Half proficient","Proficient","Expertise"][index]??"Untrained";
    el.textContent=["○","◐","●","✪"][index]??"○";
    el.dataset.proficiency=String(value);
    const next=canonical.type==="checkbox"?(value?"Untrained":"Proficient"):["Untrained","Half proficient","Proficient","Expertise"][(index+1)%4];
    const detail=el.dataset.profLabel+": "+label+". Click for "+next+".";
    el.setAttribute("aria-label",detail);el.title=detail;
    if(canonical.type==="checkbox")el.setAttribute("aria-pressed",String(Boolean(value)));
  }
  for(const row of root.querySelectorAll("[data-skill-row]"))row.hidden=trainedOnly&&!stats.trainedSkills[row.dataset.skillRow];
  for(const ability of ABILITIES){
    text(root,"[data-sheet-ability-mod='"+ability+"']",signed(stats.abilityMods[ability]));
    displayRoll("[data-sheet-save='"+ability+"']",stats.saves[ability],stats.saveBreakdowns[ability],stats.saveModes[ability]);
    const input=form.elements.namedItem("foundation.overrides.abilities."+ability);
    if(input){
      const card=input.closest(".mf-stat-card");let effective=card.querySelector(".mf-effective-value");
      if(!effective){effective=node("small","mf-effective-value");input.closest(".mf-stepper").after(effective);}
      const preserved=!apply||!manage.abilities;
      effective.hidden=!preserved&&stats.scores[ability]===foundation.abilities[ability];
      effective.textContent=preserved?"Preserved "+stats.scores[ability]:"Effective "+stats.scores[ability];
      input.placeholder=String(preserved?baseFoundation.abilities[ability]:input.dataset.recommended);
    }
  }
  for(const skill of Object.keys(SKILLS))displayRoll("[data-sheet-skill='"+skill+"']",stats.skills[skill],stats.skillBreakdowns[skill],stats.skillModes[skill]);
  text(root,"[data-sheet-save-summary]",stats.saveSummary);
  text(root,"[data-sheet-skill-summary]",stats.skillSummary);
  renderTags(root,"[data-sheet-sense-summary]",stats.senseSummary.split(", "));
  text(root,"[data-sheet-movement-summary]",stats.movementSummary.split(", ").filter(v=>!v.startsWith("Walk ")).join(" · "));
  const legres=Number(fields.legendaryResistance)||0;
  text(root,"[data-sheet-legres]",Math.max(0,legres+customTraitDelta(traits,"legres",legres)));
  const context={abilityMods:stats.abilityMods,proficiency:baseFoundation.proficiency};
  const initBase=resolveTraitValue(fields.initiative||0,context);
  const init=stats.abilityMods.dex+(initBase??0)+customTraitDelta(traits,"initiative",initBase??0,context);
  text(root,"[data-sheet-initiative]",Number.isFinite(initBase)?signed(init):"—");
  text(root,"[data-sheet-init-mode]",Number.isFinite(initBase)?"DEX "+signed(stats.abilityMods.dex)+" · bonus "+signed(init-stats.abilityMods.dex):"Formula-based");
  const cast=plan.spellcastingPreviewAbility;
  const numericBonus=value=>resolveTraitValue(value,context)??0;
  if(cast&&stats.abilityMods[cast]!=null){
    const base=stats.abilityMods[cast]+baseFoundation.proficiency;
    const generic=numericBonus(raw.rolls?.attack?.bonus)+customTraitDelta(traits,"attack",0,context);
    const melee=base+generic+numericBonus(raw.rolls?.attack?.msak?.bonus)+customTraitDelta(traits,"attack.msak",0,context)+(impact.spellAttack??0);
    const ranged=base+generic+numericBonus(raw.rolls?.attack?.rsak?.bonus)+customTraitDelta(traits,"attack.rsak",0,context)+(impact.spellAttack??0);
    text(root,"[data-sheet-spell-attack]",melee===ranged?signed(melee):signed(melee)+" melee / "+signed(ranged)+" ranged");
    text(root,"[data-sheet-spell-dc]",8+base+numericBonus(raw.bonuses?.spell?.dc)+customTraitDelta(traits,"spellDc",0,context)+(impact.spellDc??0));
  }else{
    text(root,"[data-sheet-spell-attack]","—");text(root,"[data-sheet-spell-dc]","—");
  }
  text(root,"[data-sheet-pb]","PB "+signed(baseFoundation.proficiency));
  const name=form.elements.namedItem("newNpc.name");if(name)text(root,"[data-sheet-name]",name.value||"New Creature");
  const species=config.newNpc.species||foundation.config.species;
  const speciesLabel=getSpeciesProfiles()[species]?.label??species;
  const creatureType=String(config.newNpc.creatureType||"humanoid");
  const creatureLabel=creatureType[0].toUpperCase()+creatureType.slice(1);
  const size=ACTOR_SIZES[baseFoundation.body.size]??"Medium";
  text(root,"[data-sheet-characteristics]",size+" "+creatureLabel+(speciesLabel.toLowerCase()===creatureType.toLowerCase()?"":" · "+speciesLabel));
  text(root,"[data-sheet-cr]","CR "+foundation.stats.cr);
  text(root,"[data-sheet-role]",foundation.role.label);
  text(root,"[data-sheet-tier]",foundation.tier.label);
  for(const key of ["dr","di","dv","ci","languages"]){
    const v=fields.traits?.[key]??{};
    const values=new Set(v.values??[]);
    for(const t of normalizeCustomTraits(traits))for(const m of t.modifiers)if(m.target==="trait."+key&&m.operation==="grant")values.add(m.value);
    const labels=traitOptions(key);
    renderTags(root,"[data-sheet-defence='"+key+"']",[...Array.from(values,v=>labels[v]??v),v.custom].filter(Boolean));
  }
  const acInput=form.elements.namedItem("foundation.overrides.ac"),acCard=acInput?.closest(".mf-stat-card"),acMode=foundation.config.acMode;
  if(acCard){
    const computed=!apply||!manage.ac?live.attributes?.ac?.value:estimateNativeAc({...foundation,abilityMods:stats.abilityMods},actor);
    const dynamic=acMode!=="flat"||!apply||!manage.ac;
    const display=acCard.querySelector("[data-native-ac-value]");display.hidden=!dynamic;display.textContent=computed??"—";
    acInput.hidden=dynamic;
    for(const b of acCard.querySelectorAll(".mf-card-stepper button"))b.disabled=dynamic&&acMode!=="natural";
    acCard.querySelector(".mf-card-controls button")?.classList.toggle("is-calculated",dynamic);
  }
  const img=root.querySelector("[data-sheet-portrait]");if(img){const value=form.elements.namedItem("newNpc.img")?.value||"icons/svg/mystery-man.svg";if(img.getAttribute("src")!==value)img.src=value;}
  const list=root.querySelector("[data-sheet-feature-list]");
  const spellList=root.querySelector("[data-sheet-spell-feature-list]");
  list?.replaceChildren();spellList?.replaceChildren();
  function addFeature(label,detail,buttons=[],tooltip=detail,img=null,destination=list){
    if(!destination)return;
    const row=node("div","mf-sheet-item mf-trait-row");const icon=node("img","mf-trait-icon");icon.src=img||"icons/svg/aura.svg";icon.alt="";
    const description=node("div","mf-trait-description");description.append(node("strong",null,label),node("small",null,detail));
    const controls=node("div","mf-trait-actions");controls.append(...buttons);
    row.append(icon,description,controls);describe(row,tooltip);destination.append(row);
  }
  for(const item of plan.boosts.selected){
    const group=getBoostCatalog().groups.find(g=>g.id===item.groupId);
    const rankOptions=(group?.options??[]).filter(o=>o.rank!=null).sort((a,b)=>a.rank-b.rank);
    const index=rankOptions.findIndex(o=>o.id===item.id);
    const changeTo=next=>{
      const options=[...form.querySelectorAll("[data-boost-item]")].filter(el=>el.dataset.boostGroup===item.groupId);
      options.forEach(o=>o.checked=o.value===next);
      form.dispatchEvent(new Event("change",{bubbles:true}));
    };
    const buttons=[];
    if(index>=0){const prev=button("minus","Lower rank",()=>changeTo(rankOptions[index-1]?.id));prev.disabled=index===0;const next=button("plus","Higher rank",()=>changeTo(rankOptions[index+1]?.id));next.disabled=index===rankOptions.length-1;buttons.push(prev,next);const recommended=recommendBoosts({role:foundation.config.role,tier:foundation.config.tier}).find(id=>rankOptions.some(entry=>entry.id===id));if(recommended)buttons.push(button("rotate-left","Use recommended rank",()=>changeTo(recommended)));}
    buttons.push(button("gear","Edit "+item.name,event=>form.dispatchEvent(new CustomEvent("mf-edit-boost",{detail:{item,anchor:event.currentTarget}}))));
    buttons.push(button("trash","Remove trait",()=>changeTo(null)));
    addFeature(item.displayName??item.name,item.summary??item.automation??"Boost",buttons,traitInfo(item),item.img,boostSection(item)==="spellcasting"?spellList:list);
  }
  for(const trait of normalizeCustomTraits(config.customTraits)){
    const detail=trait.modifiers.map(traitModifierLabel).join(" · ");
    const edit=button("gear","Edit "+trait.name,event=>form.dispatchEvent(new CustomEvent("mf-edit-trait",{detail:{id:trait.id,anchor:event.currentTarget}})));
    const remove=button("trash","Remove "+trait.name,()=>form.dispatchEvent(new CustomEvent("mf-remove-trait",{detail:trait.id})));
    addFeature(trait.name,detail,[edit,remove],detail,"icons/svg/aura.svg",customTraitSection(trait)==="spellcasting"?spellList:list);
  }
  for(const checkbox of form.querySelectorAll("input[name='content.items']")){
    const imported=checkbox.closest("[data-imported-uuid]");
    const card=checkbox.closest("[data-content-entry]");
    const automatic=card?.dataset.speciesAutomatic==="true";
    if(!checkbox.checked&&!automatic)continue;
    const label=imported?.querySelector("span")?.textContent??card?.dataset.entryName??checkbox.value;
    const tooltip=imported?.title??card?.querySelector("[data-trait-description]")?.dataset.traitDescription;
    const remove=button("trash","Remove "+label,()=>{if(imported)imported.remove();else checkbox.checked=false;form.dispatchEvent(new Event("change",{bubbles:true}));});
    addFeature(label,automatic?"Species trait · automatic":imported?"Imported trait":"Compendium trait",automatic?[]:[remove],tooltip,imported?.dataset.img??card?.dataset.entryImg);
  }
  if(!list?.childElementCount)list?.append(node("p","mf-help","No selected traits."));
  if(!spellList?.childElementCount)spellList?.append(node("p","mf-help","No selected spellcasting traits."));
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
  const estimate=expectedDamageEstimate(plan,resolveDynamicTraits(customTraits,context));
  text(root,"[data-sheet-expected-dpr]",estimate.average+" / round · "+estimate.threeRound+" / 3 rounds");
  for(const key of ["hp","ac","speed"]){
    const input=form.elements.namedItem("foundation.overrides."+key);
    const wrap=input?.closest(".mf-stepper");if(!wrap)continue;
    const group=key==="speed"?"movement":key;
    const preserved=!apply||!manage[group];
    const formula=key==="hp"&&foundation.config.hpMode==="formula";
    const base=key==="ac"?(preserved?live.attributes?.ac?.value:estimateNativeAc({...foundation,abilityMods:stats.abilityMods},actor)):key==="hp"?(preserved?raw.attributes?.hp?.max:foundation.final.hp):baseFoundation.body.speed;
    const delta=base==null?0:customTraitDelta(preserved&&key==="ac"?[...selected,...customTraits,{name:"Selected library boosts",modifiers:boostModifiers}]:traits,key==="speed"?"movement.walk":key,base);
    let badge=wrap.parentElement.querySelector("[data-modifier-total]");
    if(!badge){badge=node("small","mf-modifier-total");badge.dataset.modifierTotal="";wrap.after(badge);}
    badge.textContent=delta?"Effective "+(base+delta)+(key==="speed"?" ft":""):preserved?"Preserved":formula?"Hit dice average":"";
    badge.hidden=!delta&&!preserved&&!formula;
    if(preserved&&base!=null)input.placeholder=String(base);
    if(key==="hp"||key==="speed"){
      let display=wrap.querySelector("[data-effective-main]");
      if(!display){display=node("span","mf-native-ac-value");display.dataset.effectiveMain="";wrap.insertBefore(display,input);}
      display.hidden=!formula&&!preserved;input.hidden=formula||preserved;
      display.textContent=base??"—";
      for(const b of wrap.querySelectorAll("button"))b.disabled=formula||preserved;
    }
    if(formula){
      const valid=averageHpFormula(foundation.config.hpFormula,foundation.abilityMods.con,foundation.proficiency);
      input.placeholder=valid===null?"—":String(valid);
      wrap.querySelector("[data-effective-main]").textContent=valid===null?"—":String(valid);
      if(valid===null){badge.textContent="Invalid / unsupported formula";badge.hidden=false;}
    }
    if(key==="speed"&&delta)input.title+=" · Effective "+(base+delta)+" ft";
  }
}
