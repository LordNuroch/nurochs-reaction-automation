# PF2e Nuroch's Reaction Prompter

(Formerly *Shield Block Reaction Prompter*; the module id is unchanged, so updating keeps your settings.)

Prompts players for every reaction their creature actually has when its trigger happens, and has special handling for Shield Block.

## All reactions (new in 1.3.0)

The GM's client watches for what can trigger a reaction:

- attack rolls (including hit/miss/crit results)
- damage as it lands, and being reduced to 0 HP
- saving throws and skill checks (including which action, such as Grapple or Recall Knowledge)
- spells being cast
- actions with the manipulate or move trait
- token movement (leaving reach, ending a move adjacent)
- conditions being gained (dying, grabbed, frightened and so on)
- initiative, and the start and end of turns

For each creature on the scene, it reads the **Trigger** line of every reaction that creature has (feats, class features, ancestry features, actions) and checks it against the event: who did it, to whom, ally or enemy, range or reach (reach weapons count), the result, damage types and traits. Saves kept on a card (Target Helper's save section, or the Saves list from Nuroch's General Automations or Class Automation) count too. About 80% of the system's 601 reactions are understood; the rest simply never prompt.

When something matches and the creature still has its reaction, its player gets one prompt listing every matching reaction. Using one posts the reaction's card, spends the reaction (the same pool as Shield Block), and applies the common effects automatically:

- **+X to AC against the triggering attack** (Nimble Dodge and similar): the attack's result is recalculated and updated in chat.
- **+X to the triggering save or check**: the result is recalculated.
- **Reroll** (keep higher/lower/new): rerolls the triggering check.
- **Resistance to the triggering damage**: the prevented damage is given back.
- **Stay at 1 HP** (Orc Ferocity and similar): dying and unconscious are removed, HP is set to 1 and wounded goes up by 1.
- **Strike the triggering creature** (Reactive Strike, Opportune Riposte and similar): it's targeted and you pick which Strike to roll.

Anything else the reaction does is on its card, as usual. If two prompts are open at once (Shield Block plus another reaction), whichever you accept first uses the reaction and the other is refused.

Not prompted by this general system: Shield Block and its family (their own prompt below), and the reactions in the
next section, which have their own handling. NPC reactions are prompted to the GM too (**Prompt the GM for NPCs**, on by default).

## That's My Number and class reactions (new in 1.4.0)

These moved here from Spell Automation and Class Automation, so every reaction is in this module.

- **That's My Number** (Lucky Number): when a d20 you roll for an attack, save or skill check shows your lucky number,
  you're asked whether to reroll it with your reaction. The same number again is a critical failure. Then Lucky Number
  ends and you get "Lucky Number Immunity" (delete it at your next daily preparations). It works for saves rolled onto
  a card's Saves list too. Spell Automation still casts Lucky Number and rolls the number.
- **Kineticist** (needs PF2e Nuroch's Class Automation): when you take damage, you're offered Deflecting Wave,
  Consume Power, Calcifying Sand or Volcanic Escape, whichever applies. The damage is applied first and what the
  reaction prevents is given back. Calcifying Sand and Volcanic Escape post their card against the attacker.
- **Necromancer** (needs PF2e Nuroch's Class Automation):
  - **Inevitable Return:** a Small or Medium enemy dies within 30 feet: you're asked, and a thrall of its size appears
    in its space. Endless Return gives one more each round without using your reaction. Used from the sheet, you
    place the thrall yourself.
  - **Bone Burst:** an enemy next to your thrall moves away, makes a ranged attack or casts a manipulate spell: the
    thrall bursts and the enemy saves (Reflex) against the piercing damage.
  - **Blood Pool:** an enemy with blood dies within 30 feet: a pool appears next to it for 1 minute (Class
    Automation lets an ally step in and absorb it).
  - **Final Spite:** you or a living ally within 30 feet is dropped to 0 HP: the creature saves against the
    persistent poison (once per 10 minutes).
  - **Poison Drinker:** a critical success on a Fortitude save against poison heals you.
  - **Body Shield:** when its card is posted, you click the adjacent thrall that's destroyed.

All of them use the same reaction pool as everything else here. Settings: **That's My Number**, **Kineticist
reactions**, **Necromancer reactions**. Their old settings in Spell Automation and Class Automation are gone, so these
start on.

## Shield Block

## What it does

- **Shield Block.** When a creature with a raised shield is hit by a physical attack, the player who owns it gets a prompt. The prompt shows the incoming damage, the shield's Hardness/HP/BT, and what the shield would end up at. The answer is used no matter how the damage is applied: the system's chat buttons, PF2e Toolbelt's per-target rows, or anything else that applies damage through the PF2e system. The block itself is done by the system's own Shield Block code.
- **Damage applied before the player answers.** Damage is never held up. If it's applied (by hand or by an auto-apply module) before the player answers, it goes through straight away. If the player then chooses to block, the damage is undone and re-applied with the block. A dying or unconscious condition added by that hit is removed if the block keeps the character up.
- **Untargeted damage.** If a damage roll had no target, the prompt appears when the damage is applied to the selected token.
- **Reactive Shield.** When a melee Strike hits a character who has Reactive Shield and has the shield lowered, they're asked whether to raise it. The prompt shows whether +AC turns the hit into a miss, or a crit into a hit. Answering yes raises the shield, spends the reaction and posts the new result in chat. By default you're only asked when raising the shield would change the result.
- **Shield Warden.** Allies next to the creature being hit who have Shield Warden and a raised shield are asked whether to block for it. The ally takes the reduced damage and the warden's shield takes the rest.
- **Greater Security.** A champion with Greater Security and a raised shield is asked to block for the ally holding their companion shield, at any distance. It works the same way as Shield Warden: the ally takes the reduced damage and the champion's shield takes the rest.
- **Shields of the Spirit and Security.** When a champion casts Shields of the Spirit:
  - The champion gets the spell's effect, which raises their shield and sets up the aura.
  - **1 or 2 actions.** A champion with Security is asked which version they're casting. The 1-action version is the plain spell. The 2-action version also gives one ally the companion shield for 1 minute: the prompt lists the allies inside the champion's aura (a targeted one is picked first). The choice is noted on the spell's card. Choosing 2 actions again moves the companion shield to the new ally; a 1-action cast leaves the current one alone. A champion without Security isn't asked, since for them it's always 1 action.
  - With Greater Security, the ally's AC bonus from the champion's shield turns on and off as the champion raises and lowers it. Nobody has to flip a switch.
  - Every time an enemy makes an attack against a protected ally (in the aura or holding the companion shield), the enemy takes the spirit damage, hit or miss. That's 1d4, plus 1d4 at every second rank.
- **Extra reactions.** Quick Shield Block's extra reaction (Shield Block only) is spent before the main reaction. The guardian's Reaction Time is also supported and covers Reactive Shield too.
- **Shield spells.** The Shield and Glass Shield spells can block any spell or magical damage. After the block the spell ends, and Shield also adds the *Shield Immunity* effect. With Sparkling Targe (magus), magical damage can also be blocked while in Arcane Cascade.
- **Reaction tracking.** Each creature gets one reaction per round, and it comes back at the start of that creature's turn. A visible "Reaction Used" effect is added, and deleting it gives the reaction back.
- **Reminders.** After a block, chat lists follow-ups the character has, such as Aggressive Block, Repositioning Block, Disarming Block, Dazzling Block, Shield of Reckoning and Shield Salvation.
- **Private rolls.** Damage numbers are hidden in prompts for blind and private GM rolls.

## Installing on The Forge

1. Go to **My Foundry → Games Configuration → Summon Import Wizard**.
2. On the **Zip File** tab, pick `pf2e-shield-block-prompt.zip`.
3. Tick **"Do not install from the Bazaar…"** (it's a custom module), then import.
4. In your world, enable the module under **Manage Modules**.

On a self-hosted Foundry, unzip into `Data/modules/` so that you get `Data/modules/pf2e-shield-block-prompt/module.json`.

## Settings (Configure Settings → PF2e Nuroch's Reaction Prompter)

- **Prompt for all reactions** (on): the general reaction prompts described above.
- **Only prompt reactions in combat** (on): only watch for triggers while an encounter is running.
- **That's My Number**, **Kineticist reactions**, **Necromancer reactions** (on): see above.


| Setting | Default |
|---|---|
| Enable | on |
| Prompt timeout | 30 s (no answer counts as "don't block"; damage is never held up) |
| Reactive Shield prompts | only when the result changes |
| Shield Warden prompts | on |
| Greater Security prompts | on |
| Automate Shields of the Spirit | on |
| Shields of the Spirit: ask 1 or 2 actions | on |
| Track reactions in combat | on |
| Show "Reaction Used" effect | on |
| Ask the GM when the player is offline | on |
| Prompt the GM for NPCs | on |
| Show damage in prompts | on |
| House rule: block any damage type | off |

## Macro: toggle a reaction by hand

If a character used their reaction on something else (Attack of Opportunity, Champion's Reaction…), select the token and run this. It marks the reaction as used, or gives it back if it was already used:

```js
game.modules.get("pf2e-shield-block-prompt").api.toggleReaction();
```

Other API: `markReactionUsed(actor, pool)`, `resetReactions(actor)`, `isReactionAvailable(actor, "shield-block" | "reactive-shield")`.

## Notes

- A GM needs to be logged in. The GM's client watches the chat and sends the prompts.
- The module only knows about reactions spent through its own prompts or through the macro above.
- Amped Shield (psychic) breaking layers isn't automated. You get a reminder in chat instead.
- With Shield Warden, the warden's shield damage is worked out from what the ally actually took after resistances. An ally with its own Hardness is a rare edge case and isn't accounted for.
- If **PF2e Automations** (or any other module) also asks about Shield Block in your setup, turn one of them off so players don't get asked twice.
- Requires Foundry V13+ (it uses the built-in user query system) and works best with libWrapper, which you already have.

- With **Shields of the Spirit: ask 1 or 2 actions** turned off, the old way applies: the sheet's Security toggle decides, and the companion shield goes to the first ally the champion has **targeted** (if none is, the GM gets a whisper and the effect can be dragged on by hand).

## Publishing on GitHub

1. Put the contents of this folder at the top of the repository, with module.json at the root, not inside a subfolder. Include the `.github` folder.
2. Publish a release whose tag is the version, for example `v1.0.0`. The workflow in `.github/workflows/release.yml` fills in module.json's version, url, manifest and download, and attaches `module.json` and `module.zip` to the release.
3. In Foundry, install with this manifest URL: `https://github.com/<you>/<repository>/releases/latest/download/module.json`

## Interface

Everything this module shows follows [UI-GUIDELINES.md](UI-GUIDELINES.md), shared by all four of Nuroch's modules: readable text sizes, one look for lists of creatures, result tags, one button size, and players seeing only what their characters would know.
