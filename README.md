# Monster Forge

Monster Forge is a reversible, *Forge of Foes*-first NPC builder for Foundry VTT's D&D5e system. It recommends the selected NPC's core statistics from CR, layers on a transparent combat role, creature tier, species/body profile, and NPC feature Items, then allocates one shared offensive budget across Multiattack and optional action profiles.

## Install

Paste this manifest URL into **Foundry Setup → Add-on Modules → Install Module**:

```text
https://github.com/Yax74/monster-forge/releases/latest/download/module.json
```

Enable **Monster Forge** in the world's Manage Modules screen.

## Compatibility

| Foundry | D&D5e | Support |
|---|---|---|
| 13 | 5.1.x–5.3.x | Supported |
| 14 | 5.3.x–6.0.x | Supported |

D&D5e 6.x itself requires Foundry V14. Monster Forge uses the attack/save activity shape shared by the supported D&D5e versions: attack range is `melee` or `ranged`, while classification is `weapon` or `spell`.

## Use

1. Click the single Monster Forge token control. With one NPC selected it opens that actor; with no token selected it starts a new creature. More than one selected token prompts you to choose one. You can also open Monster Forge from an NPC sheet or use `game.monsterForge.open()`.
2. For an existing NPC, click the hammer in Token Controls, use the NPC sheet header control, or press **Alt+M**.
3. For a new creature, set its identity on the **Identity** tab. Use **Build**, **Foundation**, **Traits**, **Attacks**, and **Other Actions**; review the budget and generated fields on **Review**. GMs also have a **GM setup** tab.
4. Use each tab's top switch to include or preserve that section. The **Apply to NPC** button in a tab applies only that tab; the footer's **Apply selected features** applies all tabs switched on. Build choices remain available as planning inputs even when CR writing is off.
5. Choose CR, combat role, creature tier, and species. Spell-led roles also expose an Intelligence, Wisdom, or Charisma selector. Choose **Preview only** if no build or foundation actor fields should be written.
6. Review the live suggested/final ability scores and enter only the overrides you want to lock. Role and build changes recalculate every blank score immediately.
7. On **Traits**, select categorized NPC-only action, trait, species-trait, and boost Items. On **Attacks**, set the main Multiattack routine. **Other Actions** allocates percentages of the same FoF DPR target to an alternative Action, Bonus Action, Reaction, Legendary Action, and 2014 Lair Action; dice adjust to the allocation. Set whether each resolves as automatic damage, a save, or an attack roll, and configure cooldown and area assumptions.
8. Apply one tab or the enabled sections together. Reopening an NPC forged with Monster Forge restores its saved build, attacks, action profiles, and compendium picks. **Undo last** restores the previous actor fields, generated Items, and forge setup.

The new NPC workflow collects name, creature type, species/lineage, and an optional image path before creating an actor. Humanoids can select a species such as Human, Dwarf, Elf, Orc, Drow, Duergar, Deep Gnome, or Gemling. Any non-humanoid type locks species to that creature type. Species traits can be auto-added; the default is configurable in GM setup and can be changed for each new creature. Orc is canonical; legacy Half-Orc data maps to Orc.

The **Traits** tab combines compendium-backed boosts with reusable NPC-only Actions, Traits, and Species Traits. The bundled **Monster Forge NPC Content** Item compendium includes blank templates, starter species traits and profiles, and 59 categorized boost Items. Open **GM setup** to link any Item compendiums from this world and set the default species-trait toggle. Tag library Items under `flags.monster-forge.library`: use `kind: "action"`, `"trait"`, or `"species-trait"` for selectable NPC features; species traits also need a `species` array such as `["orc"]`. Use `kind: "boost"` with category/group metadata and a boost definition to add a selectable boost. Species Profile Items use `kind: "species-profile"`, a unique `speciesKey`, and `profile` data with `label`, `size`, `speed`, `darkvision`, and optional editable `abilities`. Copy the blank templates into a user compendium before editing; the bundled pack is read-only. Selected NPC feature Items preserve activities and effects and are covered by replace and undo. Non-damaging options and defensive features stay in Traits.

The dialog can save named client-side build profiles for reuse on another NPC. **Quick build view** hides Foundation and Traits while leaving their switch settings intact. Custom attacks expose editable reach or normal/long range. When an actor has existing offensive items, **Reserve existing item damage** estimates one use of each item per round and subtracts that amount from the generated attack budget; adjust the estimate for Multiattack, recharge, or limited-use features.

With Build enabled, Foundation apply mode writes the selected CR. HP, AC, ability scores, and body data are independently gated by the Foundation tab and its field controls. HP can preserve the actor's current health percentage or be set to full. Preview-only mode still uses the selected role/tier DPR benchmark for generated attacks, but it does not change the actor's statistics. An attacks-only run can use the selected CR budget and the actor's current ability scores/proficiency without writing foundation data.

The console API is also available:

```js
game.monsterForge.open();
game.monsterForge.undo();
game.monsterForge.removeGenerated();
game.monsterForge.getFoundation();
game.monsterForge.getBoostCatalog();
```

## Built-in boosts

The bundled Monster Forge Item compendium supplies 59 boost choices organized under **Initiative**, **Movement**, **Defence**, **Saving Throws**, **Recovery**, **Weapon Accuracy**, **Spellcasting**, and **Leadership**. Each pull-down is an exclusive family: choosing another rank replaces the earlier rank instead of allowing accidental stacking. Stable internal IDs keep custom names separate from replacement and migration logic.

Selected boosts are generated directly as D&D5e feat items. Straight numerical bonuses use transferable, version-aware Active Effects; actions, reactions, healing, recharge features, and recovery use native activities and item uses where practical. Conditional features keep complete rule text and a manual fallback. Midi-QOL and DAE can enhance supported advantage effects but are never required to read or use the feature.

Boosts apply after the FoF foundation and may intentionally move the finished actor beyond its benchmark. The Review tab shows safely calculable before/after changes and calls out recovery or action-economy additions. Reopening an actor restores Monster Forge's generated boost selections and custom names. Older generated compendium boosts are mapped by stable known names where safe; unmapped saved UUIDs produce a migration warning and are never silently substituted.

## What changed from the macro

- Builds a complete NPC foundation before allocating attacks: CR, HP, AC, attack bonus, save DC, DPR, proficiency, abilities, size, speed, and darkvision.
- Keeps published *Forge of Foes* values separate from Monster Forge's role, tier, species, and manual adjustments, and shows those sources in the dialog.
- Offers Balanced, Brute, Soldier, Skirmisher, Sniper, Controller, Support, Caster, and Leader roles.
- Recalculates and displays suggested and final ability scores whenever CR, role, species, attacks, or spellcasting ability changes; any score can be explicitly overridden.
- Gives spell-led roles a configurable mental ability and includes Intelligence-, Wisdom-, and Charisma-based spell-attack presets.
- Treats Minion, Standard, Elite, and Boss as a separate layer from combat role.
- Loads categorized boost definitions from the bundled Item compendium and selected user compendiums, with search, recommendations, custom names, migration handling, and live impact review.
- Saves and restores named full-build profiles across actors, and offers a compact Quick build view.
- Supports editable reach and normal/long range on custom attacks.
- Can reserve an estimate of existing actor attack damage from the generated DPR budget, with an editable value and explicit assumptions.
- Supports 2024 humanoid species profiles, including Orc, Drow, Duergar, Deep Gnome, and Gemling, plus creature-type profiles for non-humanoids.
- Reads species from Wraeclast NPC Generator actors when available without treating narrative data as mechanical statistics.
- Applies actor statistics and generated items as one rollback-safe operation, with a one-step undo for both.
- Uses On/Off switches in the Build, Foundation, Traits, Attacks, and Other Actions tabs. Each tab can be applied on its own; the footer applies all enabled tabs together, and Replace/Undo are scoped to the sections being applied.
- Adds a shared FoF damage budget for the main Multiattack routine and optional actions, bonus actions, reactions, legendary actions, and 2014 lair actions, with native D&D5e activities for attacks, saves, areas, recharge, and rest uses.
- Uses the published *Forge of Foes* total DPR, proficient ability bonus, and AC/DC values for every CR from 0 to 30.
- Recalculates damage from total DPR whenever the attack count changes; it never multiplies the table's rounded per-attack examples.
- Uses a table-friendly attack schedule of 1 attack through CR 1/2, 2 at CR 1–4, 3 at CR 5–25, and 4 at CR 26–30, while showing the published count for comparison.
- Keeps attack count fully editable, can follow CR changes automatically, and does not force multiple weapon profiles for multiple attacks.
- Supports combined attack routines that split DPR and use both profiles, plus alternative routines that give each profile the full round budget and produce standard **or** wording without double-counting DPR.
- Uses D&D5e's current activity schema for melee/ranged and weapon/spell attacks.
- Replaces only items flagged by Monster Forge; unrelated actor items are never deleted.
- Provides explicit **Undo last** and **Remove generated** actions instead of treating every rerun as a revert.
- Rolls back a partially failed apply operation.
- Shows generated DPR, per-hit formulas, exact actor-derived attack bonuses, save DCs, and rounding warnings before writing anything.
- Produces standard D&D5e stat-block descriptions using native attack, damage, save, and condition links.
- Compares the actor's HP and AC plus the generated accuracy/DC against the selected *Forge of Foes* benchmark.
- Allows every preset attack to override its associated ability score.
- Warns when existing ungenerated offensive items are outside the new damage budget.
- Offers actor-derived or flat *Forge of Foes* accuracy/DC modes.
- Uses standard D&D 2024 weapon presets with core Foundry icons; custom attacks remain available.
- Uses deterministic core icons and client-scoped defaults.
- Recognizes items created by the original macro's `world.monsterForge` flag and can safely replace them.

## Rules limits

Monster Forge is a transparent **starting-stat and attack-budgeting** tool, not a complete CR calculator. Review shows deltas against the selected *Forge of Foes* row; it does not derive a new CR. Role, tier, species tendencies, ability arrays, and boosts are Monster Forge or campaign recommendations. Generated attacks assume they hit, and save-based damage uses the selected full/half-on-save setting; the module does not model attack hit chance. Optional actions share the target by percentage. Cooldown frequencies use a three-round estimate internally, while displayed recharge, rest limits, legendary point costs, and lair timing remain native item rules. Area output uses the target count you set. Selected compendium Items with damage are not automatically folded into the budget; the Review tab flags them. Minion and Boss tier multipliers do not solve all encounter action-economy issues.

On-hit riders include the standard D&D conditions other than Exhaustion, whose level-based rules need a different effect model, plus **Burning**. Each rider creates a native Save activity and effect. In **Midi-QOL** mode, the attack triggers the save for hit targets and applies the effect after a failed save. Burning's fire dice and tick timing are configurable; Midi-QOL/DAE can automate the ongoing damage and repeat save, while manual mode leaves it under GM control.

Midi-QOL and DAE are recommended rather than required. Monster Forge remains usable with core D&D5e when either module is absent; the dialog reports whether both integrations are active.

See [Scaling and assumptions](docs/scaling.md) for the full table and calculation details.

The baseline statistics are transcribed from the freely published [*Forge of Foes* preview](https://slyflourish_content.s3.amazonaws.com/forge_of_foes_preview.pdf). Monster Forge is an independent, unofficial utility and is not affiliated with the book's authors or publisher.

## Updating

Foundry checks the `manifest` URL in `module.json`. Each GitHub release automatically runs tests, builds `monster-forge.zip`, and attaches an updated manifest. Once a release is published, Foundry's normal module updater can install it.

## Development

```bash
npm test
npm run check
```

Release tags must match `module.json`, for example `v1.6.0`.

## License

MIT. See [LICENSE](LICENSE).
