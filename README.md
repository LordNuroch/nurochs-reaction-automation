# Nuroch's Reaction Automation

*Renamed in 1.10.2 (was PF2e Nuroch's Reaction Prompter). The module id, `pf2e-shield-block-prompt`, is unchanged, so settings and saved data carry over.*

(Formerly *Shield Block Reaction Automation*; the module id is unchanged, so updating keeps your settings.)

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

For each creature on the scene, it reads the **Trigger** line of every reaction that creature has (feats, class features, ancestry features, actions) and checks it against the event: who did it, to whom, ally or enemy, range or reach (reach weapons count), the result, damage types and traits. Saves kept on a card (Target Helper's save section, or the Saves list from Nuroch's General Automation or Class Automation) count too. About 80% of the system's 601 reactions are understood; the rest simply never prompt.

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
- **Kineticist** (needs Nuroch's Class Automation): when you take damage, you're offered Deflecting Wave,
  Consume Power, Calcifying Sand or Volcanic Escape, whichever applies. The damage is applied first and what the
  reaction prevents is given back. Calcifying Sand and Volcanic Escape post their card against the attacker.
- **Necromancer** (needs Nuroch's Class Automation):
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

## Automation per player

With General Automation's **Automation per player** panel (per player since General 1.15.0), the GM can switch
reactions off for a player's creatures: they
aren't asked about Shield Block, Reactive Strike or any class reaction.

## Bard reactions (new in 1.9.0)

With Class Automation's bard (its Bard switch on), setting **Bard reactions** (on):

- **After a save is rolled** on a card's Saves list:
  - **Counter Performance** (an ally within 60 feet, or you, saves against an auditory or visual effect): you roll
    Performance; every save on that card within 60 feet that's worse takes your result, including saves rolled
    afterwards. A Focus Point and your reaction are spent.
  - **Double Take** (you fail, not critically, against a visual effect; once a day): an effect marks it suppressed
    until the start of your next turn, and a note tells the GM to hold its effects until then.
  - **Emotional Push** (an enemy fails its save against an emotion spell): it's off-guard to your next attack before
    the end of your next turn.
  - **Just a Flesh Wound** (you critically fail a basic save against an enemy's effect; once a day): you Lie with
    Performance against its Perception DC. Critical success: the save becomes a failure; success: you take half the
    damage; critical failure: you're also off-guard to that enemy until the end of its next turn.
- **Before the saves:**
  - **Inspiring Resilience** (you and another creature are targeted by an emotion, fear or mental effect): allies
    within 30 feet get its bonus to the Will save.
  - **Educate Allies** (an ally under your composition is subject to an auditory, illusion, linguistic, sonic or
    visual effect): everyone under the composition, and you, get Well-Versed's bonus until your next turn.
- **Attacks:**
  - **Pirouette** (in Masquerade of Seasons Stance, an enemy Strikes you): +2 AC against it; a miss says you can Step,
    a hit has its damage reduced by half your level.
  - **Just a Flesh Wound** (an enemy's Strike critically hits you): critical success makes it a hit; success halves
    the damage.
- **Damage:**
  - **Reverberate** (sonic damage): Performance against the source's Will DC (its spell DC if lower); up to twice
    your level (four times on a critical success) of the sonic damage is prevented and dealt back to the source.
  - **Resounding Finale** (you or an ally under your composition take sonic damage): the composition ends for
    everyone and the triggering damage is resisted by twice its rank.
  - **All in My Head** (a Strike or a non-death spell damages you): it becomes mental damage, and nonlethal (knocked
    out, not dying).
- **Spells and checks:**
  - **Accompany** (an ally within 30 feet Casts a Spell): you pick a Focus Point or a slot at least a rank higher, and
    roll Performance against a very high DC for the ally's level; on a success the ally's slot or Focus Point comes back.
  - **Loremaster's Etude** (you or an ally within 30 feet Recall Knowledge): the check is rolled again and the higher
    result counts; a Focus Point is spent.
- **Ode to Ouroboros** (a creature within 60 feet would die from its dying value): its dying stays one below death.
- **Ringmaster's Introduction** (an ally's first turn of the encounter begins): it's quickened this turn.
- **Reflexive Courage** is offered by the general prompter like Reactive Strike, only while Courageous Anthem is on you.
- **Helt's Spelldance** and **Infectious Joke** (Class Automation): creatures the bard's Spelldance beat don't react to
  the bard's Strides this turn, and a laughing creature isn't offered any reaction.
- Left to the table: **Pack Performance** (nothing tells when a spell is disrupted or counteracted).

## Protective Screen (new in 1.8.1)

With Class Automation's commander, a creature under Protective Screen doesn't trigger reactions when it casts a spell
or makes a ranged attack, as long as it's still next to the squadmate screening it. If they've moved apart, the screen
ends. Setting: **Protective Screen: no reactions** (on).

## Readied actions (new in 1.8.0)

With General Automation's readied actions, a creature that uses its reaction on something else (Shield Block, Attack
of Opportunity, any prompt here) loses the action it readied, and a note says so. Using the readied action itself
spends the reaction normally. Setting: **Readied actions are lost with the reaction** (on).

## Desperate Revival (new in 1.6.1)

When a necromancer with Desperate Revival drops to 0 Hit Points (once a day, with their reaction), their player is
asked. On yes they stay up at 1 Hit Point (no dying, no wounded), every creature within 60 feet rolls a Fortitude save
against their spell DC on the feat's card (players roll their own), and once the saves are in the void damage is dealt
(half, full or double each creature's level) and the necromancer regains what it dealt, up to half their maximum.

## Fighter reactions (new in 1.6.0)

Needs Nuroch's Class Automation. Each is offered when its trigger happens and the requirements are met; the
prompt goes to the fighter's player (the GM for NPCs or players who aren't logged in), and their screen makes any roll.

- **When an attack is rolled against you:** Cut From the Air (+4 against a ranged Strike, if you aren't off-guard),
  Think Twice (+4 against a frightened attacker). These are only offered when the bonus would change the result, and
  the card shows the new result. Reactive Shield is asked by the Shield Block prompt (see below).
- **Guardian's Deflection:** an ally in your reach is hit and +2 to their AC would change it; you're holding a single
  one-handed weapon and nothing else.
- **After a critical miss against you from within reach:** Dueling Riposte (with Dueling Parry up) and Twin Riposte
  (with Twin Parry up) offer a Strike or Disarm; Knight's Retaliation (an undead attacker) offers Disarm, Shove or Trip.
- **Mirror Shield:** a spell attack against you critically fails while your shield is raised: you make the ranged
  attack back, and the card says what a hit does.
- **Shield Wall:** an adjacent ally Raises a Shield while yours is raised: you both get standard cover.
- **Reflecting Riposte:** a critical success on a save against a spell, with your shield raised or a parry up: the
  card says how to counteract it.
- **Rock the Boat:** knocked prone by a creature in your reach: Athletics against its Reflex DC, and on a success it
  falls prone too.
- Reactive Strike and Farabellus Flip were already handled by the general prompter.
- **Extra reactions:** Tactical Reflexes (for Reactive Strike), Improved Dueling Riposte and Improved Twin Riposte give
  an extra reaction usable only for that reaction, spent after the main one; each shows its own "Used" effect.

Left to the table, because nothing in the game says when they happen: Desperate Finisher, Blade Brake.

**Also new for every reaction:** resistance to "the triggering \<type\> damage" and temporary Hit Points afterwards are
carried out (the necromancer's Void Siphon), and a reaction that gives you "the same effects as" a spell puts that
spell's effect on you (the kineticist's Body of Air). Setting: **Fighter reactions** (on).

## Commander reactions

Needs Nuroch's Class Automation. When an attack is rolled:

- **Defensive Swap:** the commander or an adjacent ally is the target. The commander is asked (with a choice of ally
  when they're the target). The two swap places, and the attack is checked again against the new target's AC.
- **Standard-Bearer's Sacrifice:** a ranged attack targets an ally while the banner is up. The attacker rolls a Will
  save against the commander's class DC. On a failure the commander becomes the target (+2 AC on a critical failure).

In both cases the card notes the new result, and the attack's damage rows move to the new target. Damage isn't applied
automatically while the commander decides. Setting: **Commander reactions** (on).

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

## Settings

**Where to find them:** Configure Settings shows only the master switch and an **Open settings** button. The button opens one window with a tab for each category, a search box across every category, a dot beside any setting changed from its default, and **All on**, **All off** and **Reset to defaults** buttons for each category. Changes apply when you press **Save changes**. Players open the same window to change their own (per-user) settings; world settings there are GM-only.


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
- Reactions are counted when spent through this module's prompts, the macro above, or posted from the character's sheet in combat (setting **Count reactions used from the sheet**, on). One used some other way (typed into chat) isn't counted.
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
