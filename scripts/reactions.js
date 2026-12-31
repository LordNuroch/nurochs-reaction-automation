/**
 * Every reaction a creature actually has, prompted when its trigger happens.
 *
 * The GM's client watches what happens (attacks, damage, saves and checks, spells, actions with the manipulate or
 * move trait, movement, conditions, dying, initiative, turns), reads the Trigger of each reaction the nearby creatures
 * have, and asks the creature's player when one matches and they still have their reaction. Using it posts the
 * reaction's card and spends the reaction (shared with Shield Block). Common effects are applied too: a bonus to AC
 * against the triggering attack, a bonus to the triggering save, a reroll, resistance to the triggering damage,
 * staying at 1 HP, and a Strike against the triggering creature.
 */

import { parseTrigger, parseEffect } from "./triggers.js";

const MOD = "pf2e-shield-block-prompt";
const Q_REACT = `${MOD}.react`;
const Q_EVENT = `${MOD}.reactEvent`;
const Q_APPLY = `${MOD}.reactApply`;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
const PHYSICAL = ["bludgeoning", "piercing", "slashing", "bleed"];
const ENERGY = ["acid", "cold", "electricity", "fire", "sonic", "force", "vitality", "void"];

/** Reactions another part of the automation already prompts for */
const HANDLED = new Set(["shield-block", "reactive-shield", "shield-warden", "quick-shield-block", "thats-my-number"]);
/** Class reactions this module runs itself (class-reactions.js) when Class Automation is there to supply the mechanics */
const HANDLED_BY = {
    "pf2e-nuroch-class-automation": [
        "deflecting-wave", "consume-power", "calcifying-sand", "volcanic-escape",
        "inevitable-return", "bone-burst", "blood-pool", "poison-drinker", "body-shield", "final-spite", "desperate-revival",
        "defensive-swap", "standard-bearers-sacrifice",
        "reactive-shield", "guardians-deflection-fighter", "think-twice", "cut-from-the-air", "dueling-riposte", "twin-riposte",
        "knights-retaliation", "shield-wall", "mirror-shield", "reflecting-riposte", "rock-the-boat",
        // Bard (bard-reactions.js)
        "double-take", "emotional-push", "inspiring-resilience", "educate-allies", "pirouette", "accompany",
        "just-a-flesh-wound", "reverberate", "resounding-finale", "all-in-my-head", "pack-performance", "ringmasters-introduction",
    ],
};

const setting = (key) => {
    try {
        return game.settings.get(MOD, key);
    } catch {
        return undefined;
    }
};
const t = (key, data) => (data ? game.i18n.format(`${MOD}.${key}`, data) : game.i18n.localize(`${MOD}.${key}`));
const warn = (...args) => console.warn(`${MOD} |`, ...args);
const isActiveGM = () => !!game.users.activeGM?.isSelf;
const ctxOf = (message) => message?.flags?.pf2e?.context ?? null;
const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const sluggify = (s) => game.pf2e?.system?.sluggify?.(s ?? "") ?? String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
const api = () => game.modules.get(MOD)?.api ?? null;

function fromUuidSafe(uuid) {
    try {
        return uuid ? fromUuidSync(uuid) : null;
    } catch {
        return null;
    }
}

/* -------------------------------------------- */
/*  The creature's reactions                    */
/* -------------------------------------------- */

const parsedCache = new Map();

function triggerTextOf(item) {
    const html = item?.system?.description?.value ?? "";
    const m = html.match(/<strong>\s*Trigger\s*<\/strong>\s*([\s\S]*?)<\/p>/i);
    if (m) return clean(m[1]);
    const own = item?.system?.trigger?.value ?? item?.system?.trigger;
    return typeof own === "string" ? clean(own) : "";
}

function effectTextOf(item) {
    const html = item?.system?.description?.value ?? "";
    return clean(html.replace(/<p>\s*<strong>\s*(?:Trigger|Requirements?|Frequency)\s*<\/strong>[\s\S]*?<\/p>/gi, ""));
}

function clean(html) {
    return String(html ?? "")
        .replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1")
        .replace(/@\w+\[([^\]]*)\]/g, (_, inner) => inner.split("|")[0].split(".").pop())
        .replace(/\[\[[^\]]*\]\](?:\{([^}]*)\})?/g, "$1")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function handledSlugs() {
    const slugs = new Set(HANDLED);
    for (const [module, list] of Object.entries(HANDLED_BY)) if (game.modules.get(module)?.active) for (const s of list) slugs.add(s);
    return slugs;
}

/** Requirements the trigger text can't carry (checked before a reaction is offered) */
const effectNamed = (actor, re) => (actor?.itemTypes?.effect ?? []).some((e) => re.test(e.slug ?? e.system?.slug ?? "") || re.test(e.name ?? ""));
const REQUIRES = {
    // Reflexive Courage: you're affected by Courageous Anthem
    "reflexive-courage": (actor) => effectNamed(actor, /courageous-anthem|courageous anthem/i),
};

/** The reactions an actor has, each with what triggers it and what it does */
export function reactionsOf(actor) {
    const handled = handledSlugs();
    const out = [];
    for (const item of actor?.items ?? []) {
        if (!["feat", "action"].includes(item.type)) continue;
        if (item.system?.actionType?.value !== "reaction") continue;
        const slug = item.slug ?? sluggify(item.name);
        if (handled.has(slug)) continue;
        if (REQUIRES[slug] && !REQUIRES[slug](actor)) continue;
        const desc = item.system?.description?.value ?? "";
        const key = `${item.uuid}|${desc.length}`;
        let parsed = parsedCache.get(key);
        if (!parsed) {
            const trigger = triggerTextOf(item);
            parsed = { trigger, matchers: parseTrigger(trigger), effect: parseEffect(effectTextOf(item)) };
            parsedCache.set(key, parsed);
        }
        if (parsed.matchers.length) out.push({ item, slug, ...parsed });
    }
    return out;
}

/* -------------------------------------------- */
/*  Relations and distances                     */
/* -------------------------------------------- */

function isAlly(a, b) {
    if (!a || !b || a === b) return false;
    if (typeof a.isAllyOf === "function") return a.isAllyOf(b);
    return !!a.alliance && a.alliance === b.alliance;
}

function isEnemy(a, b) {
    if (!a || !b || a === b) return false;
    if (typeof a.isEnemyOf === "function") return a.isEnemyOf(b);
    return !!a.alliance && !!b.alliance && a.alliance !== b.alliance;
}

function tokenOf(actor) {
    return actor?.getActiveTokens?.(true, true)?.[0] ?? actor?.token ?? null;
}

/** Feet between two tokens the PF2e way: adjacent = 5 feet, every other diagonal counts double */
export function feetBetween(a, b, posB = null) {
    if (!a || !b) return Infinity;
    if ((a.parent?.id ?? null) !== (b.parent?.id ?? null)) return Infinity;
    const size = a.parent?.grid?.size ?? canvas?.grid?.size ?? 100;
    const dist = a.parent?.grid?.distance ?? 5;
    const bx = posB?.x ?? b.x;
    const by = posB?.y ?? b.y;
    const gapX = Math.max(0, bx - (a.x + (a.width ?? 1) * size), a.x - (bx + (b.width ?? 1) * size)) / size;
    const gapY = Math.max(0, by - (a.y + (a.height ?? 1) * size), a.y - (by + (b.height ?? 1) * size)) / size;
    const gx = Math.round(gapX);
    const gy = Math.round(gapY);
    const squares = Math.max(gx, gy) + Math.floor(Math.min(gx, gy) / 2);
    const vertical = Math.max(0, Math.abs((a.elevation ?? 0) - (b.elevation ?? 0)) - dist);
    return Math.max((squares + 1) * dist, vertical);
}

/** A creature's melee reach in feet (its longest-reach melee attack, or its size) */
export function reachOf(actor) {
    let reach = Number(actor?.system?.attributes?.reach?.base) || 5;
    for (const action of actor?.system?.actions ?? []) {
        const item = action.item;
        if (!item || (item.isRanged ?? false)) continue;
        for (const trait of item.system?.traits?.value ?? []) {
            if (trait === "reach") reach = Math.max(reach, 10);
            const m = String(trait).match(/^reach-(\d+)$/);
            if (m) reach = Math.max(reach, Number(m[1]));
        }
    }
    return reach;
}

function withinRange(reactor, reactorToken, otherToken, range, pos = null) {
    if (range === Infinity || range == null) return true;
    if (!reactorToken || !otherToken) return false;
    const limit = range === "reach" ? reachOf(reactor) : Number(range);
    return feetBetween(reactorToken, otherToken, pos) <= limit;
}

function relationOk(rel, reactor, other) {
    switch (rel) {
        case "self":
            return other === reactor;
        case "ally":
            return isAlly(reactor, other);
        case "self-or-ally":
            return other === reactor || isAlly(reactor, other);
        case "enemy":
            return isEnemy(reactor, other);
        case "any":
        default:
            return !!other && other !== reactor;
    }
}

/* -------------------------------------------- */
/*  Matching a trigger against an event         */
/* -------------------------------------------- */

function typesMatch(wanted, types) {
    if (!wanted?.length) return true;
    return wanted.some((w) => (w === "physical" ? types.some((t) => PHYSICAL.includes(t)) : w === "energy" ? types.some((t) => ENERGY.includes(t)) : types.includes(w)));
}

/** Does this trigger part match this event for this reacting creature? */
export function matches(m, ev, reactor, reactorToken) {
    switch (m.kind) {
        case "attack":
        case "attack-result": {
            if (ev.kind !== "attack" && !(m.anyTargeting && ev.kind === "spell" && ev.targets?.includes(reactor))) return false;
            if (ev.kind !== "attack") return true;
            if (m.outcomes && !m.outcomes.includes(ev.outcome)) return false;
            if (m.melee && !ev.melee) return false;
            if (m.ranged && !ev.ranged) return false;
            if (m.strike && !ev.strike) return false;
            if (m.spell && !ev.spell) return false;
            if (m.physical && !ev.physical) return false;
            if (m.crit && ev.outcome !== "criticalSuccess") return false;
            // who attacks, and at whom
            if (!relationOk(m.who === "any" ? "enemy" : m.who, reactor, ev.actor)) return false;
            if (m.whom && m.whom !== "any" && !relationOk(m.whom, reactor, ev.target)) return false;
            if (m.whom === "any" && (m.who === "self" || m.who === "ally" || m.who === "self-or-ally") && ev.target && !isEnemy(ev.actor, ev.target)) return false;
            const rangeToken = m.whom === "ally" || m.whom === "self-or-ally" ? (ev.target === reactor ? null : ev.targetToken) : m.who === "ally" ? ev.token : ev.token;
            if (rangeToken && !withinRange(reactor, reactorToken, rangeToken, m.range)) return false;
            return true;
        }
        case "own-attack":
            return ev.kind === "attack" && ev.actor === reactor && (!m.outcomes || m.outcomes.includes(ev.outcome)) && (!m.melee || ev.melee) && (!m.ranged || ev.ranged);
        case "damage": {
            if (ev.kind !== "damage" || !(ev.amount > 0)) return false;
            if (!relationOk(m.whom, reactor, ev.target)) return false;
            if (m.who === "enemy" && ev.actor && !isEnemy(reactor, ev.actor)) return false;
            if (!typesMatch(m.types, ev.types ?? [])) return false;
            if (m.physical && !(ev.types ?? []).some((t) => PHYSICAL.includes(t))) return false;
            if (m.strike && !ev.strike) return false;
            if (m.spell && !ev.spell) return false;
            if (m.crit && !ev.crit) return false;
            if (m.toZero && !ev.toZero) return false;
            const rangeToken = ev.target === reactor ? ev.token : ev.targetToken;
            if (rangeToken && !withinRange(reactor, reactorToken, rangeToken, m.range)) return false;
            return true;
        }
        case "save": {
            if (ev.kind !== "save") return false;
            if (!relationOk(m.whom, reactor, ev.actor)) return false;
            if (m.saves?.length && !m.saves.includes(ev.statistic)) return false;
            if (m.outcomes && !m.outcomes.includes(ev.outcome)) return false;
            if (m.traits?.length && !m.traits.some((tr) => ev.traits?.includes(tr))) return false;
            if (ev.actor !== reactor && !withinRange(reactor, reactorToken, ev.token, m.range)) return false;
            return true;
        }
        case "check": {
            if (ev.kind !== "check") return false;
            const rel = m.who ?? m.whom ?? "self";
            if (!relationOk(rel === "any" ? "any" : rel, reactor, ev.actor) && !(rel === "any" && ev.actor !== reactor)) return false;
            if (m.skill && ev.statistic !== m.skill) return false;
            if (m.action && !ev.actions?.includes(m.action)) return false;
            if (m.outcomes && !m.outcomes.includes(ev.outcome)) return false;
            if (ev.actor !== reactor && !withinRange(reactor, reactorToken, ev.token, m.range)) return false;
            return true;
        }
        case "spell": {
            if (ev.kind !== "spell") return false;
            const rel = m.who === "any" ? "enemy" : m.who;
            if (!relationOk(rel, reactor, ev.actor)) return false;
            if (m.targetsReactor && !ev.targets?.includes(reactor)) return false;
            if (m.traits?.length && !m.traits.some((tr) => ev.traits?.includes(tr))) return false;
            return withinRange(reactor, reactorToken, ev.token, m.range);
        }
        case "manipulate-move": {
            if (ev.kind !== "manipulate-move") return false;
            if (m.manipulateOnly && !ev.traits?.includes("manipulate")) return false;
            if (!relationOk("enemy", reactor, ev.actor)) return false;
            return withinRange(reactor, reactorToken, ev.token, m.range);
        }
        case "move": {
            if (ev.kind !== "move" || ev.actor === reactor) return false;
            if (!relationOk(m.who === "any" ? "enemy" : m.who, reactor, ev.actor)) return false;
            const was = withinRange(reactor, reactorToken, ev.token, m.range, ev.from);
            const now = withinRange(reactor, reactorToken, ev.token, m.range, ev.to);
            if (m.leaves) return was;
            if (m.enters) return !was && now;
            return was || now;
        }
        case "dying":
            return ev.kind === "dying" && relationOk(m.whom, reactor, ev.actor) && (ev.actor === reactor || withinRange(reactor, reactorToken, ev.token, m.range));
        case "kill":
            return ev.kind === "kill" && relationOk(m.who, reactor, ev.actor) && (ev.actor === reactor || withinRange(reactor, reactorToken, ev.token, m.range)) && (!m.melee || ev.melee);
        case "condition": {
            if (ev.kind !== "condition") return false;
            if (!relationOk(m.whom, reactor, ev.actor)) return false;
            if (!(m.any ?? [m.condition]).includes(ev.condition)) return false;
            return ev.actor === reactor || withinRange(reactor, reactorToken, ev.token, m.range);
        }
        case "initiative":
            return ev.kind === "initiative" && ev.actor === reactor;
        case "turn":
            return ev.kind === "turn" && ev.actor === reactor && ev.when === m.when;
    }
    return false;
}

/* -------------------------------------------- */
/*  Events                                      */
/* -------------------------------------------- */

let eventCounter = 0;
const prompted = new Set();

function optionsOf(message) {
    return new Set(ctxOf(message)?.options ?? []);
}

function itemTraits(message) {
    const opts = optionsOf(message);
    const traits = new Set(message?.item?.system?.traits?.value ?? []);
    for (const o of opts) {
        const m = o.match(/^(?:origin:)?item:trait:(.+)$/);
        if (m) traits.add(m[1]);
    }
    return [...traits];
}

function isSpellCast(message) {
    const ctx = ctxOf(message);
    if (ctx?.type === "spell-cast") return true;
    if (ctx || (message.rolls?.length ?? 0) > 0) return false;
    const origin = message.flags?.pf2e?.origin;
    return origin?.type === "spell" && (origin.rollOptions ?? []).includes("origin:action:slug:cast-a-spell");
}

function tokenFromCheck(message) {
    if (message.token) return message.token;
    const id = ctxOf(message)?.token ?? message.speaker?.token;
    const scene = game.scenes?.get?.(message.speaker?.scene) ?? canvas?.scene;
    return (id && scene?.tokens?.get?.(id)) || tokenOf(message.actor);
}

/** Turn a chat message into the events it represents */
export function eventsFromMessage(message) {
    const ctx = ctxOf(message);
    const actor = message.actor;
    if (!actor) return [];
    const token = message.token ?? tokenOf(actor);
    const opts = optionsOf(message);
    const base = { id: `${message.id}`, message, actor, token };
    const out = [];
    if (ctx?.type === "attack-roll") {
        const target = fromUuidSafe(ctx.target?.actor) ?? fromUuidSafe(ctx.target?.token)?.actor ?? null;
        const targetToken = fromUuidSafe(ctx.target?.token) ?? tokenOf(target);
        const item = message.item;
        const melee = opts.has("item:melee") || opts.has("melee") || (ctx.domains ?? []).includes("melee-strike-attack-roll") || (item?.isMelee ?? false);
        const ranged = opts.has("item:ranged") || opts.has("ranged") || (item?.isRanged ?? false);
        const spell = opts.has("item:type:spell") || (ctx.domains ?? []).includes("spell-attack-roll") || item?.type === "spell";
        const strike = !spell && (["weapon", "melee"].includes(item?.type) || (ctx.domains ?? []).some((d) => /strike-attack-roll$/.test(d)));
        out.push({ ...base, kind: "attack", target, targetToken, outcome: ctx.outcome, melee, ranged: ranged && !melee, spell, strike, physical: strike, crit: ctx.outcome === "criticalSuccess" });
    } else if (ctx?.type === "saving-throw") {
        const roller = message.actor;
        out.push({ ...base, actor: roller, token: tokenFromCheck(message), kind: "save", outcome: ctx.outcome, statistic: message.flags?.pf2e?.modifierName ?? null, traits: itemTraits(message) });
    } else if (["skill-check", "perception-check", "check", "flat-check"].includes(ctx?.type) && ctx.outcome) {
        const actions = [...opts].filter((o) => o.startsWith("action:")).map((o) => o.slice(7));
        out.push({ ...base, token: tokenFromCheck(message), kind: "check", outcome: ctx.outcome, statistic: message.flags?.pf2e?.modifierName ?? null, actions });
    } else if (ctx?.type === "initiative" || message.flags?.core?.initiativeRoll) {
        out.push({ ...base, kind: "initiative" });
    } else if (isSpellCast(message)) {
        const spell = message.item;
        const traits = [...(spell?.system?.traits?.value ?? []), ...(spell?.system?.traits?.traditions ?? [])];
        const targets = (message.flags?.["nurochs-general-automations"]?.targets ?? message.flags?.["pf2e-spell-auto-apply"]?.targets ?? []).map((u) => fromUuidSafe(u)?.actor).filter(Boolean);
        const userTargets = [...(game.user.targets ?? [])].map((tok) => tok.actor);
        out.push({ ...base, kind: "spell", traits, targets: targets.length ? targets : userTargets });
        if (traits.includes("manipulate")) out.push({ ...base, id: `${message.id}-mm`, kind: "manipulate-move", traits: ["manipulate"] });
    } else if (!ctx || ctx.type === "self-effect") {
        // An action card: manipulate or move actions can trigger Reactive Strike
        const traits = message.item?.system?.traits?.value ?? [];
        const html = message.content;
        const itemCard = typeof html !== "string" || !html.length || (/\bchat-card\b/.test(html) && /\b(?:item|action)-card\b/.test(html));
        if (itemCard && !message.flags?.pf2e?.appliedDamage && ["action", "feat"].includes(message.item?.type) && (traits.includes("manipulate") || traits.includes("move"))) {
            out.push({ ...base, kind: "manipulate-move", traits });
        }
    }
    return out;
}

/* -------------------------------------------- */
/*  Who could react, and asking them            */
/* -------------------------------------------- */

function responderFor(actor) {
    // The GM's per-character panel (General Automations) switched reactions off for this character
    if (globalThis.NurochAutomation?.on?.(actor, "reaction") === false) return null;
    const players = game.users.filter((u) => u.active && !u.isGM && actor.testUserPermission?.(u, "OWNER"));
    if (players.length) return players.find((u) => u.character?.uuid === actor.uuid) ?? players[0];
    const gm = game.users.activeGM;
    if (!gm) return null;
    if (actor.hasPlayerOwner || actor.type === "character") return setting("gmFallback") ? gm : null;
    return setting("npcPrompts") ? gm : null;
}

function reactionAvailable(actor, slug = null) {
    const a = api();
    if (slug && a?.reactionPool) return !!a.reactionPool(actor, slug);
    return a?.isReactionAvailable ? !!a.isReactionAvailable(actor, "general") : true;
}

/** The pool this reaction is paid from (Tactical Reflexes for Reactive Strike…) */
function poolFor(actor, item) {
    const a = api();
    return a?.reactionPool?.(actor, item?.slug ?? item?.system?.slug ?? "") ?? "general";
}

function describe(ev) {
    const name = (a) => esc(a?.name ?? "?");
    switch (ev.kind) {
        case "attack":
            return t("React.Event.attack", { actor: name(ev.actor), target: name(ev.target), result: esc(game.i18n.localize(`PF2E.Check.Result.Degree.Attack.${ev.outcome}`)) });
        case "damage":
            return t("React.Event.damage", { target: name(ev.target), amount: ev.amount, actor: ev.actor ? name(ev.actor) : "?" });
        case "save":
            return t("React.Event.save", { actor: name(ev.actor), save: esc(ev.statistic ?? ""), result: esc(game.i18n.localize(`PF2E.Check.Result.Degree.Check.${ev.outcome}`)) });
        case "check":
            return t("React.Event.check", { actor: name(ev.actor), result: esc(game.i18n.localize(`PF2E.Check.Result.Degree.Check.${ev.outcome}`)) });
        case "spell":
            return t("React.Event.spell", { actor: name(ev.actor), spell: esc(ev.message?.item?.name ?? "") });
        case "manipulate-move":
            return t("React.Event.manipulate", { actor: name(ev.actor) });
        case "move":
            return t("React.Event.move", { actor: name(ev.actor) });
        case "dying":
            return t("React.Event.dying", { actor: name(ev.actor) });
        case "kill":
            return t("React.Event.kill", { actor: name(ev.actor), target: name(ev.target) });
        case "condition":
            return t("React.Event.condition", { actor: name(ev.actor), condition: esc(ev.condition) });
        case "initiative":
            return t("React.Event.initiative", { actor: name(ev.actor) });
        case "turn":
            return t(ev.when === "end" ? "React.Event.turnEnd" : "React.Event.turnStart", { actor: name(ev.actor) });
    }
    return "";
}

/** GM: find every creature on the scene that has a reaction for this event, and ask them */
const lastDying = new Map();

/**
 * Protective Screen (Class Automation's commander): the screened creature's spells and ranged attacks trigger no
 * reactions while it stays next to the squadmate screening it. Moving away ends the screen.
 */
async function screened(ev) {
    if (setting("protectiveScreen") === false || !ev.actor) return false;
    const spellish = ev.kind === "spell" || (ev.kind === "attack" && (ev.ranged || ev.spell)) || (ev.kind === "manipulate-move" && /-mm$/.test(ev.id));
    if (!spellish) return false;
    const effect = (ev.actor.itemTypes?.effect ?? []).find((e) => e.flags?.["pf2e-nuroch-class-automation"]?.screen);
    if (!effect) return false;
    const by = fromUuidSafe(effect.flags["pf2e-nuroch-class-automation"].screen.by);
    const mine = ev.token ?? tokenOf(ev.actor);
    if (!by || !mine || feetBetween(by, mine) > 5) {
        await effect.delete().catch(() => {});
        return false;
    }
    return true;
}

/** Helt's Spelldance (Class Automation's bard): creatures the bard beat don't react to the bard's movement this turn */
function spelldanced(ev, reactorToken) {
    if (!["move", "manipulate-move"].includes(ev.kind) || !ev.actor) return false;
    if (ev.kind === "manipulate-move" && /-mm$/.test(ev.id ?? "")) return false;
    const effect = (ev.actor.itemTypes?.effect ?? []).find((e) => e.flags?.["pf2e-nuroch-class-automation"]?.spelldance);
    return !!effect && (effect.flags["pf2e-nuroch-class-automation"].spelldance.beaten ?? []).includes(reactorToken.uuid);
}

export async function handleEvent(ev) {
    if (!setting("enabled") || !setting("allReactions") || !isActiveGM()) return;
    if (ev.kind === "dying" && ev.actor) {
        // Damage to 0 HP and the dying condition arriving are the same moment
        const last = lastDying.get(ev.actor.uuid) ?? 0;
        lastDying.set(ev.actor.uuid, Date.now());
        if (Date.now() - last < 5000) return;
    }
    if (setting("reactionsCombatOnly") && !game.combat?.started) return;
    if (await screened(ev)) return;
    const scene = ev.token?.parent ?? ev.targetToken?.parent ?? canvas?.scene;
    for (const tok of scene?.tokens ?? []) {
        const reactor = tok.actor;
        if (!reactor || reactor.isDead || reactor.hasCondition?.("unconscious")) continue;
        const key = `${ev.id}|${ev.kind}|${reactor.uuid}`;
        if (prompted.has(key)) continue;
        if (spelldanced(ev, tok)) continue;
        const options = reactionsOf(reactor).filter((r) => r.matchers.some((m) => matches(m, ev, reactor, tok)) && reactionAvailable(reactor, r.item?.slug ?? r.item?.system?.slug));
        if (!options.length) continue;
        const user = responderFor(reactor);
        if (!user) continue;
        prompted.add(key);
        ask(user, reactor, tok, ev, options).catch((err) => warn("Reaction prompt", err));
    }
}

async function ask(user, reactor, reactorToken, ev, options) {
    const data = {
        reactor: reactor.uuid,
        event: describe(ev),
        options: options.map((o) => ({ uuid: o.item.uuid, name: o.item.name, trigger: o.trigger, strike: o.effect.strike ?? null })),
        triggerToken: (ev.kind === "attack" || ev.kind === "manipulate-move" || ev.kind === "move" || ev.kind === "spell") ? ev.token?.uuid ?? null : ev.kind === "damage" ? ev.attackerToken?.uuid ?? null : null,
        timeout: Number(setting("promptTimeout")) || 30,
    };
    const timeoutMs = (data.timeout + 15) * 1000;
    let answer = null;
    try {
        answer = user.isSelf ? await promptReaction(data) : await user.query(Q_REACT, data, { timeout: timeoutMs });
    } catch (err) {
        warn(`No answer from ${user.name}:`, err?.message ?? err);
    }
    const chosen = answer?.uuid ? options.find((o) => o.item.uuid === answer.uuid) : null;
    if (!chosen) return;
    try {
        await api()?.markReactionUsed?.(reactor, poolFor(reactor, chosen.item) ?? "general", chosen.item.name);
    } catch (err) {
        warn("Could not mark the reaction", err);
    }
    await applyEffect(chosen, ev, reactor, reactorToken).catch((err) => warn("Reaction effect", err));
}

/* -------------------------------------------- */
/*  The prompt (on the player's client)         */
/* -------------------------------------------- */

export async function promptReaction(data) {
    const reactor = await fromUuid(data.reactor);
    if (!reactor) return null;
    const DialogV2 = foundry.applications?.api?.DialogV2;
    if (!DialogV2) return null;
    const rows = data.options
        .map((o, i) => `<label class="sbp-react-row"><input type="radio" name="reaction" value="${esc(o.uuid)}" ${i === 0 ? "checked" : ""}>
            <span><strong>${esc(o.name)}</strong><br><small>${t("React.Trigger")}: ${esc(o.trigger)}</small></span></label>`)
        .join("");
    const content = `<div class="sbp-react"><p>${data.event}</p><p>${t("React.Question", { name: esc(reactor.name) })}</p>${rows}</div>`;
    let timer = null;
    const result = await DialogV2.wait({
        window: { title: t("React.Title", { name: reactor.name }), icon: "fa-solid fa-bolt" },
        content,
        buttons: [
            { action: "use", label: t("React.Use"), icon: "fa-solid fa-check", default: true, callback: (_e, button) => button.form?.elements?.reaction?.value ?? data.options[0]?.uuid },
            { action: "skip", label: t("React.Skip"), callback: () => null },
        ],
        rejectClose: false,
        modal: false,
        render: (event, dialog) => {
            const app = dialog ?? event?.target;
            if (data.timeout > 0) timer = setTimeout(() => app?.close?.(), data.timeout * 1000);
        },
    }).catch(() => null);
    if (timer) clearTimeout(timer);
    if (!result) return null;
    const option = data.options.find((o) => o.uuid === result);
    if (!option) return null;
    // Another prompt (Shield Block, say) may have used the reaction while this one was open
    const chosenItem = await fromUuid(option.uuid).catch(() => null);
    if (!reactionAvailable(reactor, chosenItem?.slug ?? chosenItem?.system?.slug ?? null)) {
        ui.notifications?.warn(t("React.AlreadyUsed", { name: reactor.name }));
        return null;
    }
    // Post the reaction's card the way the sheet does
    try {
        if (game.pf2e?.rollItemMacro) await game.pf2e.rollItemMacro(option.uuid);
        else (await fromUuid(option.uuid))?.toMessage?.();
    } catch (err) {
        warn("Could not post the reaction", err);
    }
    if (option.strike && data.triggerToken) await strikeAt(reactor, data.triggerToken, option.strike).catch((err) => warn("Reaction Strike", err));
    return { uuid: option.uuid };
}

/** Make a Strike against the triggering creature (Reactive Strike and friends) */
async function strikeAt(actor, tokenUuid, kind) {
    const target = await fromUuid(tokenUuid);
    const strikes = (actor.system?.actions ?? []).filter((s) => s.ready !== false && (kind !== "melee" || !(s.item?.isRanged ?? false)));
    if (!strikes.length || !target) return;
    let strike = strikes[0];
    if (strikes.length > 1) {
        const DialogV2 = foundry.applications?.api?.DialogV2;
        const pick = await DialogV2?.wait({
            window: { title: t("React.StrikeTitle") },
            content: `<p>${t("React.StrikeWhich", { target: esc(target.name) })}</p>`,
            buttons: strikes.map((s, i) => ({ action: `s${i}`, label: s.label ?? s.item?.name ?? `#${i}`, callback: () => i })),
            rejectClose: false,
        }).catch(() => null);
        if (pick === null || pick === undefined) return;
        strike = strikes[pick];
    }
    try {
        target.object?.setTarget?.(true, { releaseOthers: true });
    } catch {
        /* no canvas */
    }
    const variant = strike.variants?.[0];
    if (variant?.roll) await variant.roll({});
    else await strike.attack?.({});
}

/* -------------------------------------------- */
/*  What using it does                          */
/* -------------------------------------------- */

function degreeFor(total, dc, die) {
    let degree = total >= dc + 10 ? 3 : total >= dc ? 2 : total <= dc - 10 ? 0 : 1;
    if (die === 20) degree = Math.min(3, degree + 1);
    else if (die === 1) degree = Math.max(0, degree - 1);
    return degree;
}

/** Change a check's result after the fact (a bonus to AC or to the save) */
async function adjustCheck(message, { dcDelta = 0, totalDelta = 0, setOutcome = null, why }) {
    const ctx = ctxOf(message);
    const roll = message.rolls?.[0];
    const dc = ctx?.dc?.value;
    if (!roll || (typeof dc !== "number" && !setOutcome)) return false;
    const die = (roll.dice ?? []).find((d) => d.faces === 20)?.total ?? null;
    const before = DEGREES.indexOf(ctx.outcome);
    // An outcome set outright (Just a Flesh Wound: a critical hit becomes a hit)
    const after = setOutcome ? DEGREES.indexOf(setOutcome) : degreeFor(roll.total + totalDelta, dc + dcDelta, die);
    if (after < 0) return false;
    if (after === before) return false;
    const rolls = message.rolls.map((r, i) => {
        const json = r.toJSON();
        if (i === 0) json.options = { ...(json.options ?? {}), degreeOfSuccess: after };
        return json;
    });
    await message.update({
        rolls,
        "flags.pf2e.context.outcome": DEGREES[after],
        flavor: `${message.flavor ?? ""}<div class="sbp-react-note"><strong>${esc(why)}:</strong> ${esc(t("React.Changed", { from: game.i18n.localize(`PF2E.Check.Result.Degree.Check.${DEGREES[before]}`), to: game.i18n.localize(`PF2E.Check.Result.Degree.Check.${DEGREES[after]}`) }))}</div>`,
    });
    return true;
}

function resistanceValue(value, actor) {
    const level = actor?.level ?? 1;
    if (/^\d+$/.test(value)) return Number(value);
    if (/half your level/.test(value)) return Math.max(1, Math.floor(level / 2));
    if (/twice|double/.test(value)) return level * 2;
    if (/constitution/.test(value)) return actor?.system?.abilities?.con?.mod ?? 0;
    if (/your level/.test(value)) return level;
    return 0;
}

async function applyEffect(chosen, ev, reactor, reactorToken) {
    const effect = chosen.effect ?? {};
    const name = chosen.item.name;
    if (effect.acBonus && ev.kind === "attack" && ev.target === reactor && ev.message) {
        await gmDo({ action: "adjust", message: ev.message.id, dcDelta: effect.acBonus, why: name });
    }
    if (effect.checkBonus && (ev.kind === "save" || ev.kind === "check") && ev.message) {
        await gmDo({ action: "adjust", message: ev.message.id, totalDelta: effect.checkBonus, why: name });
    }
    if (effect.checkBonus && ev.kind === "save" && ev.stored?.dc != null) {
        await gmDo({ action: "adjustStored", ...ev.stored, totalDelta: effect.checkBonus, why: name });
    }
    if (effect.reroll && (ev.kind === "save" || ev.kind === "check" || ev.kind === "attack") && ev.message && game.pf2e?.Check?.rerollFromMessage) {
        await game.pf2e.Check.rerollFromMessage(ev.message, { keep: effect.reroll });
    }
    if (effect.resistance && ev.kind === "damage" && ev.target === reactor) {
        const value = resistanceValue(effect.resistance.value, reactor);
        const types = effect.resistance.types;
        const pool = (ev.instances ?? []).filter((i) => !types?.length || types.some((w) => (w === "physical" ? PHYSICAL.includes(i.type) : i.type === w)));
        const prevented = Math.min(value, pool.reduce((a, i) => Math.max(a, i.total), 0), ev.amount);
        if (prevented > 0) await gmDo({ action: "heal", token: (ev.token ?? reactorToken)?.uuid, amount: prevented, why: name });
    }
    if (effect.tempHP && ev.target === reactor) {
        const value = resistanceValue(effect.tempHP, reactor);
        if (value > 0) await gmDo({ action: "tempHP", actor: reactor.uuid, value, why: name });
    }
    if (effect.selfEffect) await gmDo({ action: "selfEffect", actor: reactor.uuid, name: effect.selfEffect, why: name });
    if (effect.stayUp && ev.kind === "dying" && ev.actor === reactor) {
        await gmDo({ action: "stayUp", actor: reactor.uuid, why: name });
    }
}

async function gmDo(data) {
    if (isActiveGM()) return handleApply(data);
    const gm = game.users.activeGM;
    return gm ? gm.query(Q_APPLY, data, { timeout: 30_000 }).catch(() => null) : null;
}

export async function handleApply(data) {
    if (!isActiveGM()) return null;
    switch (data.action) {
        case "adjust": {
            const message = game.messages.get(data.message);
            return message ? adjustCheck(message, data) : false;
        }
        case "adjustStored": {
            const message = game.messages.get(data.messageId);
            const entry = message ? foundry.utils.getProperty(message, data.path) : null;
            if (!entry || typeof entry.value !== "number") return false;
            const before = DEGREES.indexOf(entry.success);
            const after = degreeFor(entry.value + data.totalDelta, data.dc, entry.die);
            if (after === before) return false;
            seenStored.add(`${message.id}|${data.path}`);
            await message.update({ [`${data.path}.success`]: DEGREES[after], [`${data.path}.value`]: entry.value + data.totalDelta });
            await ChatMessage.create({
                content: `<p><strong>${esc(data.why)}:</strong> ${esc(t("React.Changed", { from: game.i18n.localize(`PF2E.Check.Result.Degree.Check.${DEGREES[before]}`), to: game.i18n.localize(`PF2E.Check.Result.Degree.Check.${DEGREES[after]}`) }))}</p>`,
                flags: { [MOD]: { note: true } },
            });
            return true;
        }
        case "heal": {
            const token = fromUuidSafe(data.token);
            if (token?.actor && data.amount > 0) {
                await token.actor.applyDamage({ damage: -data.amount, token, skipIWR: true, rollOptions: new Set(), shieldBlockRequest: false, final: true });
                await ChatMessage.create({ content: `<p>${t("React.Refund", { name: esc(data.why), amount: data.amount, target: esc(token.name) })}</p>`, speaker: ChatMessage.getSpeaker({ token }) });
            }
            return true;
        }
        case "tempHP": {
            const actor = fromUuidSafe(data.actor);
            if (!actor) return false;
            const now = actor.system?.attributes?.hp?.temp ?? 0;
            if (data.value > now) await actor.update({ "system.attributes.hp.temp": data.value });
            await ChatMessage.create({ content: `<p>${t("React.TempHP", { name: esc(data.why), actor: esc(actor.name), amount: data.value })}</p>`, speaker: ChatMessage.getSpeaker({ actor }) });
            return true;
        }
        case "selfEffect": {
            const actor = fromUuidSafe(data.actor);
            const doc = await fromUuid(`Compendium.pf2e.spell-effects.Item.Spell Effect: ${data.name}`).catch(() => null);
            if (!actor || !doc) return false;
            const source = doc.toObject();
            foundry.utils.setProperty(source, "_stats.compendiumSource", doc.uuid);
            await actor.createEmbeddedDocuments("Item", [source]);
            return true;
        }
        case "stayUp": {
            const actor = fromUuidSafe(data.actor);
            if (!actor) return false;
            const dying = actor.itemTypes?.condition?.find((c) => c.slug === "dying");
            const unconscious = actor.itemTypes?.condition?.find((c) => c.slug === "unconscious");
            const ids = [dying?.id, unconscious?.id].filter(Boolean);
            if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
            await actor.update({ "system.attributes.hp.value": Math.max(1, actor.system?.attributes?.hp?.value ?? 0) });
            await actor.increaseCondition?.("wounded");
            await ChatMessage.create({ content: `<p>${t("React.StayUp", { name: esc(data.why), actor: esc(actor.name) })}</p>`, speaker: ChatMessage.getSpeaker({ actor }) });
            return true;
        }
    }
    return null;
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

const lastPos = new Map();

function seed() {
    for (const tok of canvas?.scene?.tokens ?? []) lastPos.set(tok.id, { x: tok.x, y: tok.y });
}

/** Saves written onto a card (Target Helper's save section, or the Nuroch modules' Saves list) */
const STORED_SCOPES = ["nurochs-general-automations", "pf2e-spell-auto-apply", "pf2e-nuroch-class-automation"];
const seenStored = new Set();

export function storedSaveEvents(message, changes) {
    const out = [];
    const scene = game.scenes?.get?.(message.speaker?.scene) ?? canvas?.scene;
    const tokenFor = (id, data) => (data?.token ? fromUuidSafe(data.token) : null) ?? scene?.tokens?.get?.(id) ?? null;
    const push = (tokenId, data, path, dc) => {
        const key = `${message.id}|${path}`;
        if (!data?.success || seenStored.has(key)) return;
        seenStored.add(key);
        const token = tokenFor(tokenId, data);
        if (!token?.actor) return;
        out.push({
            id: `${message.id}-stored-${tokenId}`, kind: "save", message: null, actor: token.actor, token,
            outcome: data.success, statistic: data.statistic ?? null, traits: itemTraits(message),
            stored: { messageId: message.id, path, dc: typeof dc === "number" ? dc : dc?.value ?? null },
        });
    };
    const th = changes?.flags?.["pf2e-toolbelt"]?.targetHelper?.saveVariants ?? {};
    for (const [variantId, variant] of Object.entries(th)) {
        const live = message.flags?.["pf2e-toolbelt"]?.targetHelper?.saveVariants?.[variantId];
        for (const tokenId of Object.keys(variant?.saves ?? {})) {
            push(tokenId, live?.saves?.[tokenId], `flags.pf2e-toolbelt.targetHelper.saveVariants.${variantId}.saves.${tokenId}`, live?.dc);
        }
    }
    for (const scope of STORED_SCOPES) {
        for (const [tokenId, changed] of Object.entries(changes?.flags?.[scope]?.saves ?? {})) {
            const data = message.flags?.[scope]?.saves?.[tokenId];
            push(tokenId, data, `flags.${scope}.saves.${tokenId}`, data?.dc);
            // A second save the card asks for
            for (const stat of Object.keys(changed?.extra ?? {})) {
                const extra = data?.extra?.[stat];
                if (extra) push(tokenId, { ...extra, token: extra.token ?? data?.token }, `flags.${scope}.saves.${tokenId}.extra.${stat}`, extra.dc);
            }
        }
    }
    return out;
}

async function onStoredSaves(message, changes) {
    if (!isActiveGM()) return;
    for (const ev of storedSaveEvents(message, changes)) await handleEvent(ev);
}

async function onMessage(message) {
    if (!isActiveGM() || message.flags?.[MOD]) return;
    for (const ev of eventsFromMessage(message)) await handleEvent(ev);
}

async function onTokenUpdate(doc, changes, options) {
    if (!("x" in changes || "y" in changes)) return;
    const from = lastPos.get(doc.id);
    const to = { x: doc.x, y: doc.y };
    lastPos.set(doc.id, to);
    if (!isActiveGM() || !from || !doc.actor || options?.animate === false && options?.teleport) return;
    await handleEvent({ id: `move-${doc.id}-${++eventCounter}`, kind: "move", actor: doc.actor, token: doc, from, to });
}

async function onConditionCreated(item) {
    if (!isActiveGM() || item?.type !== "condition" || !item.actor) return;
    const actor = item.actor;
    const token = tokenOf(actor);
    const id = `cond-${item.id}`;
    await handleEvent({ id, kind: "condition", actor, token, condition: item.slug });
    if (item.slug === "dying") await handleEvent({ id: `${id}-dying`, kind: "dying", actor, token });
}

/** applyDamage wrapper: the damage as it landed, plus "reduced to 0 HP" */
async function damageWrapper(wrapped, params = {}) {
    const actor = this;
    const real = fromUuidSafe(actor.uuid) ?? actor;
    const hpOf = (a) => (a.system?.attributes?.hp?.value ?? 0) + (a.system?.attributes?.hp?.temp ?? 0);
    const before = hpOf(real);
    const result = await wrapped(params);
    try {
        const damage = params.damage;
        const replay = params[`${MOD}-key`] !== undefined;
        if (typeof damage === "object" && damage?.instances && !params.final && !replay && setting("enabled") && setting("allReactions")) {
            const lost = Math.max(0, before - hpOf(real));
            const item = params.item ?? null;
            const attacker = item?.actor && item.actor !== real ? item.actor : null;
            const data = {
                target: real.uuid,
                token: (params.token ?? tokenOf(real))?.uuid ?? null,
                attacker: attacker?.uuid ?? null,
                amount: lost,
                types: [...new Set(damage.instances.map((i) => String(i.type)))],
                instances: damage.instances.filter((i) => !i.persistent).map((i) => ({ type: String(i.type), total: i.total ?? 0 })),
                strike: ["weapon", "melee"].includes(item?.type),
                spell: item?.type === "spell",
                crit: params.outcome === "criticalSuccess",
                melee: item?.isMelee ?? false,
                toZero: (real.system?.attributes?.hp?.value ?? 1) <= 0,
            };
            if (lost > 0) {
                if (isActiveGM()) await onDamageEvent(data);
                else game.users.activeGM?.query(Q_EVENT, data, { timeout: 10_000 }).catch(() => null);
            }
        }
    } catch (err) {
        warn("Reaction check after damage", err);
    }
    return result;
}

export async function onDamageEvent(data) {
    if (!isActiveGM()) return;
    const target = fromUuidSafe(data.target);
    const targetToken = fromUuidSafe(data.token) ?? tokenOf(target);
    const attacker = fromUuidSafe(data.attacker);
    const attackerToken = tokenOf(attacker);
    const id = `dmg-${++eventCounter}`;
    await handleEvent({ ...data, id, kind: "damage", target, targetToken, token: targetToken, actor: attacker, attackerToken });
    if (data.toZero && target) {
        await handleEvent({ id: `${id}-zero`, kind: "dying", actor: target, token: targetToken });
        if (attacker) await handleEvent({ id: `${id}-kill`, kind: "kill", actor: attacker, token: attackerToken, target, melee: data.melee });
    }
}

export function registerReactionHooks() {
    CONFIG.queries ??= {};
    CONFIG.queries[Q_REACT] = promptReaction;
    CONFIG.queries[Q_EVENT] = onDamageEvent;
    CONFIG.queries[Q_APPLY] = handleApply;
    Hooks.on("createChatMessage", (message) => {
        if (game.system.id === "pf2e") onMessage(message).catch((err) => warn("Reactions", err));
    });
    Hooks.on("updateChatMessage", (message, changes) => onStoredSaves(message, changes).catch((err) => warn("Reactions", err)));
    Hooks.on("canvasReady", seed);
    Hooks.on("createToken", (doc) => lastPos.set(doc.id, { x: doc.x, y: doc.y }));
    Hooks.on("updateToken", (doc, changes, options) => onTokenUpdate(doc, changes, options).catch((err) => warn("Reactions", err)));
    Hooks.on("createItem", (item) => onConditionCreated(item).catch((err) => warn("Reactions", err)));
    Hooks.on("pf2e.startTurn", (combatant) => {
        if (isActiveGM() && combatant?.actor) handleEvent({ id: `turn-${++eventCounter}`, kind: "turn", when: "start", actor: combatant.actor, token: combatant.token }).catch((err) => warn(err));
    });
    Hooks.on("pf2e.endTurn", (combatant) => {
        if (isActiveGM() && combatant?.actor) handleEvent({ id: `turn-${++eventCounter}`, kind: "turn", when: "end", actor: combatant.actor, token: combatant.token }).catch((err) => warn(err));
    });
    Hooks.once("ready", seed);
    // The damage check runs inside the module's one applyDamage wrapper (libWrapper allows one per module);
    // main.js picks this up when it registers that wrapper
    const module = game.modules.get(MOD);
    if (module) module.reactionDamageWrapper = damageWrapper;
}

export const _test = { storedSaveEvents, handleApply, matches, eventsFromMessage, reactionsOf, feetBetween, reachOf, adjustCheck, promptReaction, handleEvent, onDamageEvent, prompted };

Hooks.once("init", () => registerReactionHooks());

/** For the class reactions (class-reactions.js): change a check's result, make a Strike */
globalThis.NurochReactionTools = { adjustCheck, strikeAt, feetBetween, reachOf, responderFor, degreeFor };
