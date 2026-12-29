# Monster Forge

Monster Forge is a reversible, *Forge of Foes*-first NPC builder for Foundry VTT's D&D5e system. It recommends the selected NPC's core statistics from CR, layers on a transparent combat role, creature tier, species/body profile, and NPC feature Items, then allocates one shared offensive budget across Multiattack and optional action profiles.

## Install

Paste this manifest URL into **Foundry Setup → Add-on Modules → Install Module**:

```text
https://github.com/Yax74/monster-forge/releases/latest/download/module.json
```

Enable **Monster Forge** in the world's Manage Modules screen.

## Compatibility

Monster Forge 2.x targets Foundry V14 and D&D5e 6.x (schema checked against 6.0.5). Installations remaining on V13 should stay on the 1.x release series. Midi-QOL and DAE remain optional; existing automated Items can be dragged from installed compendiums including Cauldron of Plentiful Resources. CAT and Cauldron Items may be copied with their original automation; module-specific execution must be tested in the world.

## Use

1. Select an NPC and invoke the hammer (or Alt+M), or clear selection and invoke it to create a draft. No Actor is created until **Create & Forge NPC** is pressed.
2. On **Statblock**, choose CR, role, tier, and species. Recommended HP, AC, speeds, senses, ability scores and damage benchmarks update automatically. Type a value or use +/- to lock it; reset clears the override and follows recommendations again. Initiative and secondary movement/sense fields retain existing base formulas, which can be edited directly.
3. Configure saves, skills, additional movement and senses, resistances, vulnerabilities, immunities, languages, and legendary resistance. The separate additional-statistics checkbox controls writing these fields. Existing actor source values, rather than Active Effect-modified values, are loaded. An externally edited finite numeric core attribute becomes a manual override on reopen.
4. **Traits** contains the existing compendium library and custom modifier editor. Use the bolt next to a stat to create a named Feature Item with one or more native transferable Active Effects. Choose a supported property and operation; custom traits and boost selections are part of the reversible operation. Drag any accessible Item onto the Statblock's feature area to copy its activities and effects. Existing Items are not deleted by replacement.
5. **Combat** has editable action groups. Give action rows the same routine name to combine them; separate names or blank names are alternative main options. Use the action cog for damage, targeting, cooldown and rider settings; use the book button for linked or existing Items. **Spellcasting** imports native spells, offers effective caster level and native slots, and supports source-preserving, slot, at-will and limited-use casting. Reference offensive spells in Combat to include them in the budget. **Review** shows details and warnings. The compact live budget shows the on-hit benchmark and an illustrative expected generated damage estimate across three rounds, anchored at 65% reference hit rate and accounting for selected custom attack/damage modifiers and cooldown averages. It does not simulate every imported or boost effect, existing Item, critical hit, or conditional interaction.
6. Use each existing-NPC section's Apply button or Apply selected features. Undo restores previous actor fields and generated Items. Replace mode retains matching generated Item IDs and skips unchanged designs; independently applied tabs save only their own settings. Externally edited generated Items are protected when a draft would update or remove them; use the explicit overwrite option only when intended. For a new draft, the footer creates the Actor and applies enabled sections together. Profiles retain build settings and selected features.

Native passive modifiers include ability scores, HP/AC, movement, senses, initiative, weapon/spell attack/damage bonuses, saving throws and skill bonuses/modes/proficiencies, resistances/immunities and language grants. The registry only exposes supported operations. Flat attack accuracy bypasses the native attack-roll bonus in D&D5e 6; use actor-derived mode for attack modifier traits. Imported effects/activities remain subject to their originating automation's module requirements.

The bundled **Monster Forge NPC Content** compendium still provides 59 boosts plus tagged species traits and content. User compendiums may be linked in GM Setup; tags and behaviour from 1.x remain supported. No new feature templates are introduced in 2.0.

## What changed from the macro

- Builds a complete NPC foundation before allocating attacks: CR, HP, AC, attack bonus, save DC, DPR, proficiency, abilities, size, speed, and darkvision.
- Keeps published *Forge of Foes* values separate from Monster Forge's role, tier, species, and manual adjustments, and shows those sources in the dialog.
- Offers Balanced, Brute, Soldier, Skirmisher, Sniper, Controller, Support, Caster, and Leader roles.
- Recalculates and displays suggested and final ability scores whenever CR, role, species, attacks, or spellcasting ability changes; any score can be explicitly overridden.
- Gives spell-led roles a configurable mental ability and includes Intelligence-, Wisdom-, and Charisma-based spell-attack presets.
- Treats Minion, Standard, Elite, and Boss as a separate layer from combat role.
- Loads categorized boost definitions from the bundled Item compendium and selected user compendiums, with search, recommendations, custom names, migration handling, and live impact review.
- Saves and restores named full-build profiles across actors.
- Supports editable reach, normal/long range and manual base-dice overrides on custom attacks.
- Can reserve an estimate of existing actor attack damage from the generated DPR budget, with an editable value and explicit assumptions.
- Supports 2024 humanoid species profiles, including Orc, Drow, Duergar, Deep Gnome, and Gemling, plus creature-type profiles for non-humanoids.
- Reads species from Wraeclast NPC Generator actors when available without treating narrative data as mechanical statistics.
- Applies actor statistics and generated items as one rollback-safe operation, with a one-step undo for both.
- Uses On/Off switches for CR, Foundation, Features, Attacks, and Other Actions. Each tab can be applied on its own; the footer applies all enabled tabs together, and Replace/Undo are scoped to the sections being applied.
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

Monster Forge is a transparent **starting-stat and attack-budgeting** tool, not a complete CR calculator. Review shows deltas against the selected *Forge of Foes* row; it does not derive a new CR. Role, tier, species tendencies, ability arrays, and boosts are Monster Forge or campaign recommendations. Generated attacks assume they hit, and save-based damage uses the selected full/half-on-save setting; the underlying allocation does not model attack hit chance; the separately labelled expected-DPR preview does. Optional actions share the target by percentage. Cooldown frequencies are planning estimates; displayed recharge, rest limits, legendary point costs, and lair timing remain native item rules. Area output uses the target count you set. Explicitly referenced combat Items and spells can be estimated or assigned a manual per-use damage value. Other compendium traits are not automatically folded into the budget. Alternative groups and legendary point combinations are estimated over an encounter, not a full simulation. Minion and Boss tier multipliers do not solve all encounter action-economy issues.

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
