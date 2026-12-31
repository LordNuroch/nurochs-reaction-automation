/**
 * Reading a reaction's Trigger text into something the game can check:
 * { kind, who, whom, range, outcomes, melee, ranged, strike, spell, types, traits, saves, skill, condition }.
 *
 * kind:  attack | attack-result | damage | save | check | own-attack | spell | manipulate-move | move | dying |
 *        condition | initiative
 * who:   the creature that does the thing (self | ally | enemy | any | self-or-ally)
 * whom:  the creature it's done to, when there is one (self | ally | self-or-ally | any)
 * range: feet from the reacting creature (Infinity if not said), or "reach"
 */

const N = "(\\d+)";
const ENEMY = "(?:an? )?(?:enemy|foe|creature|opponent|hostile creature|attacker)";
const ALLY = "(?:an? |your |another )?(?:ally|allied creature|companion|bonded partner|eidolon|familiar|animal companion)";
const SELF_OR_ALLY = "(?:you or (?:an? |your )?(?:ally|adjacent ally|allied creature))";

const DAMAGE_TYPES = [
    "acid", "bludgeoning", "cold", "electricity", "fire", "force", "mental", "piercing", "poison", "slashing", "sonic",
    "spirit", "vitality", "void", "bleed", "physical", "energy",
];
const SAVE_WORDS = { fortitude: "fortitude", reflex: "reflex", will: "will" };
const EFFECT_TRAITS = [
    "fear", "emotion", "mental", "poison", "disease", "curse", "death", "incapacitation", "auditory", "visual",
    "linguistic", "illusion", "possession", "polymorph", "misfortune", "fortune", "light", "darkness", "magical",
    "sleep", "detection", "scrying", "morph",
];
const CONDITIONS = [
    "blinded", "clumsy", "confused", "controlled", "dazzled", "deafened", "doomed", "drained", "dying", "enfeebled",
    "fascinated", "fatigued", "fleeing", "frightened", "grabbed", "immobilized", "off-guard", "paralyzed", "petrified",
    "prone", "restrained", "sickened", "slowed", "stunned", "stupefied", "unconscious", "wounded",
];

function rangeOf(text) {
    if (/within your (?:melee )?reach|in your reach|within reach/.test(text)) return "reach";
    if (/adjacent/.test(text)) return 5;
    const m = text.match(new RegExp(`within ${N} (?:feet|foot)`));
    return m ? Number(m[1]) : Infinity;
}

function whomOf(text) {
    if (new RegExp(SELF_OR_ALLY).test(text)) return "self-or-ally";
    if (/\b(?:an? |your |another )?(?:adjacent )?(?:ally|allied creature|companion|bonded partner|eidolon|familiar|student|spotter|designated knight)\b/.test(text) &&
        !/\byou\b(?! can see)(?! are aware)/.test(text.replace(/your /g, ""))) return "ally";
    if (/\b(?:ally|companion|bonded partner|eidolon|familiar)\b/.test(text) && /\byou\b/.test(text)) return "self-or-ally";
    return "self";
}

function typesOf(text) {
    return DAMAGE_TYPES.filter((type) => new RegExp(`\\b${type}\\b`).test(text));
}

function traitsOf(text) {
    return EFFECT_TRAITS.filter((tr) => new RegExp(`\\b${tr}\\b(?: effect| spell| ability|,| or)`).test(text));
}

/** Who does the thing in the sentence: the reacting creature, an ally, or someone else */
function subjectOf(text) {
    if (/^you or (?:an? |your )?(?:adjacent )?(?:ally|spotter|student|companion|allied)/.test(text)) return "self-or-ally";
    if (/^(?:you|your (?:strike|attack|melee strike|ranged strike|spell)|an attack you made)\b/.test(text)) return "self";
    if (/^(?:an? |your |another )?(?:adjacent |willing |designated )?(?:ally|allied creature|spotter|student|companion|animal companion|bonded partner|eidolon|familiar|mount)\b/.test(text)) return "ally";
    if (/^an ally within\b/.test(text)) return "ally";
    return "enemy";
}

/** Parse a trigger. Returns an array of matchers (a trigger can have several parts) or [] when it isn't understood */
export function parseTrigger(raw) {
    const text = String(raw ?? "")
        .toLowerCase()
        .replace(/[’']/g, "'")
        .replace(/\s+/g, " ")
        .trim();
    if (!text) return [];
    const out = [];
    const range = rangeOf(text);
    const melee = /\bmelee\b/.test(text) && !/\branged\b/.test(text);
    const ranged = /\branged\b/.test(text) && !/\bmelee\b/.test(text);
    const strike = /\bstrikes?\b|\bweapon\b|\bunarmed\b/.test(text);
    const spell = /\bspell\b/.test(text);
    const physical = /\bphysical\b/.test(text);

    if (/^your turn (?:ends|begins)\b|^(?:at )?the (?:start|end) of your turn\b/.test(text)) {
        out.push({ kind: "turn", whom: "self", when: /ends|end of/.test(text) ? "end" : "start" });
        return out;
    }
    // Bringing a creature to 0 HP
    if (/(?:reduces?|bring|brings|reduce) (?:an? |the )?(?:enemy|foe|creature|opponent|target)[^.]{0,40}to 0 (?:hit points|hp)/.test(text)) {
        const who = /ally/.test(text) && !/^you\b/.test(text) ? "ally" : "self";
        out.push({ kind: "kill", who, range, melee });
        return out;
    }
    // Combat maneuvers and Recall Knowledge
    const maneuver = text.match(/\b(disarm|escape|grapple|shove|trip|reposition|recall knowledge|feint|demoralize|tumble through)\b/)?.[1];
    if (maneuver && /\b(?:attempts?|makes? a successful|successfully|uses?|succeeds?|fails?|critically)\b/.test(text) && !/\bsav(?:e|ing)/.test(text)) {
        const slug = maneuver.replace(/\s+/g, "-");
        const subject = subjectOf(text);
        const who = subject !== "enemy" ? subject : /\b(?:enemy|foe)\b/.test(text) ? "enemy" : "any";
        let outcomes = null;
        if (/successful|successfully|succeeds?/.test(text)) outcomes = ["success", "criticalSuccess"];
        if (/critically fails?/.test(text)) outcomes = ["criticalFailure"];
        else if (/\bfails?\b/.test(text)) outcomes = ["failure", "criticalFailure"];
        out.push({ kind: "check", who, whom: "any", range, action: slug, outcomes, byOther: who !== "self" });
        return out;
    }
    if (/\b(?:grabs|restrains|immobilizes|grapples)\b(?:[\w ,]*)\byou\b/.test(text)) {
        out.push({ kind: "condition", whom: "self", range, condition: /restrain/.test(text) ? "restrained" : /immobiliz/.test(text) ? "immobilized" : "grabbed", any: ["grabbed", "restrained", "immobilized"] });
        return out;
    }

    // Reflexive Courage: "uses an auditory effect, manipulate action, or move action; makes a ranged attack; or leaves a square"
    if (/uses an auditory effect, manipulate action, or move action/.test(text)) {
        out.push({ kind: "manipulate-move", who: "enemy", range: "reach" });
        out.push({ kind: "attack", who: "enemy", whom: "any", range: "reach", ranged: true });
        out.push({ kind: "move", who: "enemy", range: "reach", leaves: true });
        return out;
    }
    // Reactive Strike's family: manipulate or move actions, ranged attacks, leaving a square
    if (/uses a manipulate action or a move action|uses a move action or a manipulate action/.test(text)) {
        out.push({ kind: "manipulate-move", who: "enemy", range: "reach" });
        if (/makes a ranged attack/.test(text)) out.push({ kind: "attack", who: "enemy", whom: "any", range: "reach", ranged: true });
        if (/leaves a square/.test(text)) out.push({ kind: "move", who: "enemy", range: "reach", leaves: true });
        return out;
    }
    if (/uses a manipulate action|uses an action with the manipulate trait/.test(text)) {
        out.push({ kind: "manipulate-move", who: "enemy", range: range === Infinity ? "reach" : range, manipulateOnly: true });
        return out;
    }
    if (/uses a move action|leaves a square during a move action/.test(text)) {
        out.push({ kind: "move", who: /\bally\b/.test(text) ? "ally" : "enemy", range: "reach", leaves: true });
        return out;
    }
    if (/ends (?:a|its|their) move action adjacent to you/.test(text)) {
        out.push({ kind: "move", who: /\bally\b/.test(text) ? "ally" : "enemy", range: 5, enters: true });
        return out;
    }
    if (/(?:attempts to move|moves) away from you|leaves a square (?:within|in) your reach|leaves your reach/.test(text)) {
        out.push({ kind: "move", who: "enemy", range: "reach", leaves: true });
        return out;
    }
    if (/(?:moves|enters|comes) (?:into|within) (?:your reach|a square adjacent to you|an adjacent square|\d+ feet of you)|moves adjacent to you/.test(text)) {
        out.push({ kind: "move", who: "enemy", range: range === Infinity ? "reach" : range, enters: true });
        return out;
    }

    // Spellcasting
    if (/\bcasts? a spell\b|\bcasting a spell\b|\bbegins casting\b|\bcasts a\b.*\bspell\b/.test(text)) {
        const who = new RegExp(`\\b(?:an? )?(?:enemy|foe|hostile)`).test(text) ? "enemy" : /\bally\b/.test(text) ? "ally" : /\byou cast\b/.test(text) ? "self" : "any";
        out.push({ kind: "spell", who, range, traits: traitsOf(text) });
        return out;
    }

    // Dying / reduced to 0 HP
    if (/reduced to 0 (?:hit points|hp)|would be knocked out|would die\b|gains? the dying condition|dying (?:value|condition) (?:would )?increases?|would gain the dying|would become dying/.test(text)) {
        out.push({ kind: "dying", whom: /\b(?:ally|companion|bonded partner|creature within|another creature)\b/.test(text) ? (/\byou\b/.test(text) && !/\byour\b(?= (?:ally|bonded|companion))/.test(text) ? "self-or-ally" : "ally") : "self", range });
        return out;
    }

    // Initiative
    if (/\byou roll initiative\b|\broll for initiative\b/.test(text)) {
        out.push({ kind: "initiative", whom: "self" });
        return out;
    }

    // Attacks against you / an ally
    const attackVerb =
        /(?:targets?|attacks?|strikes?) (?:you|an? (?:adjacent )?ally|your ally|another creature|you or an ally)|attempts? an? (?:[\w ]{0,24})?(?:strike|attack)(?: roll)? (?:against|targeting)|makes? an? (?:[\w ]{0,24})?(?:attack|strike)(?: roll)? against|(?:you are|you're|is|are) (?:the )?target(?:ed)?(?: of| by| with)? (?:an? |the )?(?:[\w ,]{0,30})?(?:attack|strike)|target of an? (?:[\w ]{0,24})?(?:attack|strike)|would (?:be )?hit(?:s)? you|you would be hit|an attack (?:would )?hits? you|(?:you are|you're|is|are) attacked by/;
    const hitVerb = /critically hits|critically succeeds (?:at|on) (?:a|an|its) (?:strike|attack)|lands a critical hit|critical hit (?:against|on)|is a critical hit|\bhits\b|(?:are|is|you're|would be) (?:critically )?hit by|succeeds at a strike against|successfully strikes|struck by/;
    const missVerb = /critically fails (?:a|an|its) (?:strike|attack)|critically misses|\bmisses\b|fails (?:a|an) (?:strike|attack roll) against|fails an attack/;
    const ownAttack = /^(?:you|your) (?:critically )?(?:hit|miss|make a strike|succeed at a strike|critically succeed at a strike|fail a strike|land a critical hit)|^you (?:critically )?(?:succeed|fail) (?:at|on) an? (?:strike|attack roll|melee strike|ranged strike)|^your (?:strike|attack) (?:misses|hits|critically)/;

    if (ownAttack.test(text)) {
        const outcomes = /critically (?:hit|succeed)|land a critical hit/.test(text)
            ? ["criticalSuccess"]
            : /\bmiss|\bfail/.test(text)
              ? (/critically fail|critically miss/.test(text) ? ["criticalFailure"] : ["failure", "criticalFailure"])
              : ["success", "criticalSuccess"];
        out.push({ kind: "own-attack", who: "self", outcomes, melee, ranged });
        return out;
    }

    const aboutAttack = /\b(?:attack|strike)s?\b|\bhits?\b|\bmisses\b|critical hit/.test(text) && !/\bsave\b|\bsaving throw\b|\bskill check\b/.test(text);
    if (aboutAttack && (attackVerb.test(text) || hitVerb.test(text) || missVerb.test(text))) {
        const whom = whomOf(text.replace(/^(?:an? )?(?:enemy|foe|creature|opponent)[^,]*?(?=targets|attacks|strikes|attempts|makes|hits|misses|critically)/, ""));
        const outcomes = missVerb.test(text)
            ? (/critically (?:fails|misses)/.test(text) ? ["criticalFailure"] : ["failure", "criticalFailure"])
            : /critically hits|critically succeeds|lands a critical hit|critical hit/.test(text)
              ? ["criticalSuccess"]
              : hitVerb.test(text)
                ? ["success", "criticalSuccess"]
                : null;
        const damaging = /would deal damage|deals damage|and would damage|and damages/.test(text);
        const subject = subjectOf(text);
        const who = subject === "enemy" ? "enemy" : subject;
        out.push({
            kind: damaging ? "damage" : outcomes ? "attack-result" : "attack",
            who, whom: subject === "enemy" ? whom : "any", range, outcomes, melee, ranged, strike: strike && !spell, spell: spell && !strike, physical,
            crit: /critical (?:strike|hit)/.test(text) || undefined,
        });
        return out;
    }

    // Being targeted by anything (a spell or an attack)
    if (/\btargets you\b|(?:you are|you're) the target of a spell or attack|target of a spell|targeted by a spell/.test(text)) {
        out.push({ kind: "attack", who: "enemy", whom: "self", range, anyTargeting: true });
        out.push({ kind: "spell", who: "enemy", range, targetsReactor: true, traits: [] });
        return out;
    }

    // Damage
    if (/(?:would )?(?:take|takes|be dealt|are dealt|is dealt|you're dealt)(?: [\w,]+){0,9} damage|damages? (?:you|an? ally|your|another)|deals? (?:\w+ )?damage to (?:you|an ally|your)|would damage (?:you|an ally)|you would be damaged|(?:are|is|you're) damaged by|damaged you|about to damage you/.test(text)) {
        const whom = /\b(?:ally|companion|bonded partner|eidolon|another creature|designated knight)\b/.test(text)
            ? (/\byou or\b/.test(text) ? "self-or-ally" : "ally")
            : "self";
        out.push({
            kind: "damage", who: /\benemy|\bfoe|hostile/.test(text) ? "enemy" : "any", whom, range, types: typesOf(text), physical, strike, spell,
            crit: /critical (?:strike|hit)/.test(text) || undefined,
            toZero: /to 0 (?:hit points|hp)/.test(text) || undefined,
        });
        return out;
    }

    // Saving throws (and "affected by an emotion effect")
    if (/\bsav(?:e|es|ing throw|ing throws)\b|affected by an? \w+ effect/.test(text)) {
        const saves = Object.keys(SAVE_WORDS).filter((s) => text.includes(s));
        let outcomes = null;
        if (/critically fail/.test(text) && !/\bfail(?:s)?,? (?:or|but)/.test(text.replace(/critically fail\w*/g, ""))) outcomes = ["criticalFailure"];
        if (/\bfails?\b|\bfailed\b/.test(text.replace(/critically fail\w*/g, ""))) outcomes = /but (?:doesn't|don't|does not|do not) critically fail/.test(text) ? ["failure"] : ["failure", "criticalFailure"];
        if (/critically succeed/.test(text)) outcomes = [...(outcomes ?? []), "criticalSuccess"];
        if (/\bsucceed(?:s)? (?:at|on)|\bsuccess\b/.test(text.replace(/critically succeed\w*/g, ""))) outcomes = [...(outcomes ?? []), "success", "criticalSuccess"];
        const whom = /\b(?:ally|companion|bonded partner|eidolon|another creature|student)\b/.test(text) ? (/\byou or\b/.test(text) ? "self-or-ally" : "ally") : "self";
        out.push({ kind: "save", whom, range, saves, outcomes, traits: traitsOf(text) });
        return out;
    }

    // Skill and other checks
    const skill = text.match(/\b(acrobatics|arcana|athletics|crafting|deception|diplomacy|intimidation|lore|medicine|nature|occultism|performance|religion|society|stealth|survival|thievery|perception)\b/)?.[1] ?? null;
    if (/\b(?:skill )?check\b|\bfail (?:an? )?attempt to\b|\brecall knowledge\b/.test(text) && /\b(?:fail|succeed|critically|roll)\w*\b/.test(text)) {
        let outcomes = null;
        if (/critically fail/.test(text)) outcomes = ["criticalFailure"];
        if (/\bfail(?:s)?\b/.test(text.replace(/critically fail\w*/g, ""))) outcomes = /but (?:doesn't|don't) critically fail/.test(text) ? ["failure"] : ["failure", "criticalFailure"];
        if (/critically succeed/.test(text)) outcomes = [...(outcomes ?? []), "criticalSuccess"];
        if (/\bsucceed(?:s)?\b/.test(text.replace(/critically succeed\w*/g, ""))) outcomes = [...(outcomes ?? []), "success", "criticalSuccess"];
        const whom = /\b(?:ally|companion|student|spotter)\b/.test(text) ? (/\byou or\b/.test(text) ? "self-or-ally" : "ally") : "self";
        out.push({ kind: "check", whom, range, skill, outcomes });
        return out;
    }

    // Conditions
    const condition = CONDITIONS.find((c) => new RegExp(`\\b(?:gain|gains|would gain|become|becomes|would become|are|is|be|knocked|fall|falls) (?:the )?${c}\\b|\\b${c} condition\\b`).test(text));
    if (condition) {
        const whom = /\b(?:ally|companion|bonded partner|another creature)\b/.test(text) ? (/\byou or\b/.test(text) ? "self-or-ally" : "ally") : "self";
        out.push({ kind: "condition", whom, range, condition });
        return out;
    }

    return out;
}

/** What a reaction's effect text lets us do for the player when they use it */
export function parseEffect(raw) {
    const text = String(raw ?? "").toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ");
    const effect = {};
    let m = text.match(/\+(\d+) (circumstance|status) bonus to (?:your )?ac against the triggering (?:attack|strike)/);
    if (m) effect.acBonus = Number(m[1]);
    m = text.match(/\+(\d+) (circumstance|status) bonus to (?:the triggering|your|that) (?:saving throw|save|check)/);
    if (m) effect.checkBonus = Number(m[1]);
    m = text.match(/reroll the (?:triggering )?(?:attack roll|check|saving throw|save|roll)/);
    if (m) effect.reroll = /higher|better/.test(text) ? "higher" : /lower|worse/.test(text) ? "lower" : "new";
    m = text.match(/(?:gain|have) resistance (\d+|equal to (?:your level|half your level|your constitution modifier|twice your level|double your level)) (?:to|against) (?:all damage|(?:the )?triggering (?:(\w+(?: or \w+)*) )?damage|damage from the triggering \w+|(\w+(?: or \w+)*) damage)/);
    if (m) {
        const types = m[2] ?? m[3];
        effect.resistance = { value: m[1], types: types ? types.split(/ or |, /).map((s) => s.trim()) : null };
    }
    // Temporary Hit Points after the damage (Void Siphon)
    m = text.match(/(?:gain|get) (\d+|a number of) temporary hit points(?: equal to (your level|half your level|twice your level))?|temporary hit points equal to (your level|half your level|twice your level)/);
    if (m) effect.tempHP = m[1] && /^\d+$/.test(m[1]) ? m[1] : m[2] ?? m[3] ?? null;
    // "The same effects on you as Vapor Form": that spell's effect on yourself (Body of Air)
    m = text.match(/(?:has )?the same effects? on you as (?:the )?([a-z][a-z' -]+?)(?: spell)?\./);
    if (m) effect.selfEffect = m[1].replace(/\b\w/g, (c) => c.toUpperCase());
    if (/(?:remain|stay|are) at 1 hit point|avoid being knocked out|you don't die and your dying/.test(text)) effect.stayUp = true;
    if (/make an? (?:melee |ranged )?strike (?:against|targeting) (?:the triggering (?:creature|foe|enemy|attacker|opponent)|that (?:creature|foe|enemy)|it\b)|strike the triggering (?:creature|foe|enemy|attacker|opponent)/.test(text)) {
        effect.strike = /ranged strike/.test(text) && !/melee strike/.test(text) ? "any" : "melee";
    }
    return effect;
}
