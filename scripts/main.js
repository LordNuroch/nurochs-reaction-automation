/**
 * Nuroch's Reaction Automation
 *
 * - When a creature with a raised shield is hit, its owner is asked whether to Shield Block.
 * - The answer is stored and honoured when anyone applies the damage (system damage buttons,
 *   PF2e Toolbelt target rows, or anything else that ends in ActorPF2e#applyDamage).
 * - Covers Reactive Shield, Shield Warden, Quick Shield Block, Reaction Time (guardian),
 *   the Shield / Glass Shield spells, and Sparkling Targe.
 * - Tracks reactions per creature: one per round, refreshed at the start of its turn.
 */

const MOD = "pf2e-shield-block-prompt";
const Q_PROMPT = `${MOD}.prompt`;
const Q_GM = `${MOD}.gm`;

const UUIDS = {
    raiseAShield: "Compendium.pf2e.equipment-effects.Item.2YgXoHvJfrDHucMr",
    shieldImmunity: "Compendium.pf2e.spell-effects.Item.QF6RDlCoTvkVHRo4",
};

/** Compendium IDs of spell effects that act as a raised shield */
const SPELL_EFFECTS = {
    shield: "Jemq5UknGdMO7b73",
    shieldAmped: "N1b28wOrZmuSjN9i",
    glassShield: "oDDS6D2KTjpbA491",
};

/** Features are matched by slug (stable across translations) or by compendium source ID */
const FEATURES = {
    shieldBlock: { slugs: ["shield-block"], ids: ["jM72TjJ965jocBV8", "eZNCckLzbH3GyncH"] },
    reactiveShield: { slugs: ["reactive-shield"], ids: ["w8Ycgeq2zfyshtoS"] },
    quickShieldBlock: { slugs: ["quick-shield-block"], ids: ["pRqcm5P2ZFihSpVI"] },
    shieldWarden: { slugs: ["shield-warden"], ids: ["5vXc2s2siR1ihpBT"] },
    reactionTime: { slugs: ["reaction-time"], ids: ["qgEIQPhtEV6d1zB2"] },
    sparklingTarge: { slugs: ["sparkling-targe"], ids: ["maGzhKLmgubAdUlN"] },
    shieldSalvation: { slugs: ["shield-salvation"], ids: [] },
    security: { slugs: ["security"], ids: ["YAr465ZVQ4blqDzT"] },
    greaterSecurity: { slugs: ["greater-security"], ids: ["3aolZmAj0ue8vc6q"] },
    tacticalReflexes: { slugs: ["tactical-reflexes"], ids: [] },
    improvedDuelingRiposte: { slugs: ["improved-dueling-riposte"], ids: [] },
    improvedTwinRiposte: { slugs: ["improved-twin-riposte-fighter", "improved-twin-riposte"], ids: [] },
};

/** Shields of the Spirit (champion devotion spell) and the Security companion shield */
const SPIRIT = {
    spellId: "ZL97DcoJ8us6EwAF",
    spellSlug: "shields-of-the-spirit",
    effectUuid: "Compendium.pf2e.spell-effects.Item.mlvDokpnQBhvQrSk",
    effectId: "mlvDokpnQBhvQrSk",
    securityUuid: "Compendium.pf2e.spell-effects.Item.5AIV3cCLUt442Mmp",
    securityId: "5AIV3cCLUt442Mmp",
};

/** Free actions / extra reactions that trigger off a Shield Block: shown as reminders */
const FOLLOW_UPS = {
    self: ["aggressive-block", "repositioning-block", "disarming-block", "dazzling-block", "destructive-block"],
    warden: ["shield-of-reckoning", "aggressive-block", "repositioning-block", "disarming-block", "dazzling-block"],
    security: ["shield-of-reckoning", "aggressive-block", "repositioning-block", "disarming-block", "dazzling-block"],
};

/** Reaction pools and which reactions may draw from them, in the order they are spent */
const POOLS = {
    general: { feature: null },
    "quick-shield-block": { feature: "quickShieldBlock" },
    "reaction-time": { feature: "reactionTime" },
    // Fighter: extra reactions for one reaction each
    "tactical-reflexes": { feature: "tacticalReflexes" },
    "improved-dueling-riposte": { feature: "improvedDuelingRiposte" },
    "improved-twin-riposte": { feature: "improvedTwinRiposte" },
};
const POOL_ORDER = {
    "shield-block": ["quick-shield-block", "reaction-time", "general"],
    "reactive-shield": ["reaction-time", "general"],
    "reactive-strike": ["tactical-reflexes", "general"],
    "dueling-riposte": ["improved-dueling-riposte", "general"],
    "twin-riposte": ["improved-twin-riposte", "general"],
};

const PHYSICAL = new Set(["bludgeoning", "piercing", "slashing"]);
const DEGREE_KEYS = ["criticalFailure", "failure", "success", "criticalSuccess"];

/* -------------------------------------------- */
/*  Small helpers                               */
/* -------------------------------------------- */

const setting = (key) => game.settings.get(MOD, key);
const t = (key, data) => (data ? game.i18n.format(`${MOD}.${key}`, data) : game.i18n.localize(`${MOD}.${key}`));
const log = (...args) => console.log(`${MOD} |`, ...args);
const warn = (...args) => console.warn(`${MOD} |`, ...args);

function esc(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function itemSlug(item) {
    return item.slug ?? game.pf2e?.system?.sluggify?.(item.name) ?? item.name?.toLowerCase();
}

function hasFeature(actor, key) {
    const feature = FEATURES[key];
    if (!actor?.items || !feature) return false;
    return actor.items.some(
        (i) =>
            (i.type === "feat" || i.type === "action") &&
            (feature.slugs.includes(itemSlug(i)) || feature.ids.some((id) => i.sourceId?.endsWith(`.${id}`))),
    );
}

function featureNames(actor, slugs) {
    const names = [];
    for (const slug of slugs) {
        const item = actor.items.find((i) => (i.type === "feat" || i.type === "action") && itemSlug(i) === slug);
        if (item) names.push(item.name);
    }
    return names;
}

function degreeLabel(index) {
    return game.i18n.localize(`PF2E.Check.Result.Degree.Attack.${DEGREE_KEYS[index]}`);
}

function degreeOf(total, dc, natural) {
    let degree = total >= dc + 10 ? 3 : total >= dc ? 2 : total <= dc - 10 ? 0 : 1;
    if (natural === 20) degree = Math.min(3, degree + 1);
    else if (natural === 1) degree = Math.max(0, degree - 1);
    return degree;
}

function gmIds() {
    return game.users.filter((u) => u.isGM).map((u) => u.id);
}

function isPublic(message) {
    return !message?.blind && !(message?.whisper?.length > 0);
}

async function postChat(actor, html, { whisperGM = false } = {}) {
    const data = {
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<div class="sbp-chat">${html}</div>`,
        flags: { [MOD]: { chat: true } },
    };
    if (whisperGM) data.whisper = gmIds();
    try {
        await ChatMessage.create(data);
    } catch (err) {
        warn("Could not create chat message", err);
    }
}

/* -------------------------------------------- */
/*  Shield state                                */
/* -------------------------------------------- */

/** The actor's current shield as the system sees it (held shield or a spell like Shield) */
function shieldState(actor) {
    if (!actor?.isOfType?.("character", "npc")) return null;
    const shield = actor.attributes?.shield;
    if (!shield) return null;
    const item = shield.itemId ? actor.items.get(shield.itemId) ?? null : null;
    const isSpell = item?.type === "effect";
    return {
        name: shield.name,
        ac: shield.ac ?? 0,
        hardness: shield.hardness ?? 0,
        hp: shield.hp?.value ?? 0,
        max: shield.hp?.max ?? 0,
        bt: shield.brokenThreshold ?? 0,
        raised: !!shield.raised,
        broken: !!shield.broken,
        destroyed: !!shield.destroyed,
        item,
        isSpell,
        usable: !!shield.raised && !shield.broken && !shield.destroyed,
    };
}

function sparklingTargeActive(actor) {
    return hasFeature(actor, "sparklingTarge") && !!actor.rollOptions?.all?.["self:effect:arcane-cascade"];
}

/** Can this actor use a Shield Block-style reaction with its current shield? */
function canUseShieldBlock(actor, shield) {
    if (!shield?.usable) return false;
    // Spell shields (Shield, Glass Shield) grant the reaction themselves, and so do the Kineticist's impulse shields
    // (Hardwood Armor, Metal Carapace: "You can Shield Block with this shield even if you don't have that feat")
    const impulseShield = !!shield.item?.flags?.["pf2e-nuroch-class-automation"]?.shieldBlock;
    return shield.isSpell || impulseShield || hasFeature(actor, "shieldBlock");
}

function damageQualifies(actor, shield, info, { warden = false } = {}) {
    if (setting("anyDamageType")) return true;
    if (info.physical && info.attack) return true;
    if (warden) return false;
    return info.magical && (shield.isSpell || sparklingTargeActive(actor));
}

/* -------------------------------------------- */
/*  Reaction tracking                           */
/* -------------------------------------------- */

function combatFor(actor) {
    const combatant = actor?.combatant;
    const combat = combatant?.parent ?? null;
    return combat?.started ? combat : null;
}

function reactionState(actor) {
    const combat = combatFor(actor);
    const empty = { combatId: combat?.id ?? null, used: Object.fromEntries(Object.keys(POOLS).map((p) => [p, false])) };
    if (!combat) return empty;
    const stored = actor.getFlag(MOD, "reactions");
    if (!stored || stored.combatId !== combat.id) return empty;
    return { combatId: combat.id, used: { ...empty.used, ...(stored.used ?? {}) } };
}

/** Returns the pool a reaction would come from, or null if none is left */
function availablePool(actor, kind) {
    // Something says this creature can't use reactions (a bard's Infectious Joke)
    if ((actor?.itemTypes?.effect ?? []).some((e) => e.flags?.["pf2e-nuroch-class-automation"]?.noReactions)) return null;
    if (!setting("trackReactions") || !combatFor(actor)) return "general";
    const { used } = reactionState(actor);
    for (const pool of POOL_ORDER[kind] ?? ["general"]) {
        const feature = POOLS[pool].feature;
        if (feature && !hasFeature(actor, feature)) continue;
        if (!used[pool]) return pool;
    }
    return null;
}

async function markReactionUsed(actor, pool, what) {
    if (!setting("trackReactions") || !combatFor(actor) || !actor.isOwner) return;
    const state = reactionState(actor);
    state.used[pool] = true;
    state.at = Date.now();
    await actor.setFlag(MOD, "reactions", state);
    // A readied action (General Automation) is lost when the reaction goes on something else
    if (pool === "general" && setting("readiedLost") !== false) {
        const readied = (actor.itemTypes?.effect ?? []).find((e) => e.flags?.["nurochs-general-automations"]?.readied);
        if (readied && !readied.flags["nurochs-general-automations"].readied.using) {
            await readied.delete().catch(() => {});
            await ChatMessage.create({
                speaker: ChatMessage.getSpeaker({ actor }),
                content: `<p>${t("Tracking.ReadiedLost", { name: esc(actor.name), what: esc(what ?? "") })}</p>`,
                flags: { [MOD]: { note: true } },
            }).catch(() => {});
        }
    }
    if (setting("reactionEffect")) {
        const existing = actor.itemTypes?.effect?.find((e) => e.flags?.[MOD]?.pool === pool);
        if (existing) return;
        await actor.createEmbeddedDocuments("Item", [
            {
                type: "effect",
                name: t(`Effect.${pool}`),
                img: ["quick-shield-block", "reaction-time"].includes(pool) ? "systems/pf2e/icons/actions/raise-a-shield.webp" : "systems/pf2e/icons/actions/Reaction.webp",
                system: {
                    slug: `${MOD}-${pool}`,
                    description: { value: t("Effect.Description", { what: esc(what) }) },
                    duration: { value: -1, unit: "encounter", expiry: null, sustained: false },
                    tokenIcon: { show: true },
                    rules: [],
                },
                flags: { [MOD]: { pool } },
            },
        ]);
    }
}

async function resetReactions(actor) {
    if (!actor?.isOwner) return;
    const effects = (actor.itemTypes?.effect ?? []).filter((e) => e.flags?.[MOD]?.pool);
    if (actor.getFlag(MOD, "reactions")) {
        await actor.setFlag(MOD, "reactions", {
            combatId: null,
            used: Object.fromEntries(Object.keys(POOLS).map((p) => [p, false])),
        });
    }
    const ids = effects.map((e) => e.id).filter((id) => actor.items.has(id));
    if (ids.length) {
        try {
            await actor.deleteEmbeddedDocuments("Item", ids, { [MOD]: { internal: true } });
        } catch (err) {
            // Another process (e.g. effect expiry) may have removed them first
            log("Reaction effect cleanup skipped:", err?.message);
        }
    }
}

/* -------------------------------------------- */
/*  Decisions                                   */
/* -------------------------------------------- */

const decisionCache = new Map(); // `${key}|${blockerUuid}` -> record
const inflight = new Map(); // requester-side: `${key}|${blockerUuid}` -> Promise
const activePrompts = new Map(); // responder-side: `${key}|${blockerUuid}` -> Promise

function decisionKey(key, uuid) {
    return `${key}|${uuid}`;
}

function getDecision(key, blocker) {
    if (!key || !blocker) return null;
    const cached = decisionCache.get(decisionKey(key, blocker.uuid));
    if (cached) return cached;
    const stored = blocker.getFlag?.(MOD, "decisions");
    return Array.isArray(stored) ? (stored.find((d) => d.key === key) ?? null) : null;
}

async function storeDecision(blocker, record) {
    decisionCache.set(decisionKey(record.key, blocker.uuid), record);
    if (!blocker.isOwner) return;
    const stored = blocker.getFlag(MOD, "decisions");
    const list = (Array.isArray(stored) ? stored : []).filter((d) => d.key !== record.key);
    list.push(record);
    await blocker.setFlag(MOD, "decisions", list.slice(-20));
}

/** Who answers for this actor: an online player owner, else (optionally) the GM */
function responderFor(actor) {
    // The GM's per-character panel (General Automation) switched reactions off for this character
    if (globalThis.NurochAutomation?.on?.(actor, "reaction") === false) return null;
    const players = game.users.filter((u) => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"));
    if (players.length) return players.find((u) => u.character?.uuid === actor.uuid) ?? players[0];
    const gm = game.users.activeGM;
    if (!gm) return null;
    // Player characters (even ones only the GM owns) fall back to the GM; NPCs only if enabled
    if (actor.hasPlayerOwner || actor.type === "character") return setting("gmFallback") ? gm : null;
    return setting("npcPrompts") ? gm : null;
}

/**
 * Ask the responder for a candidate's decision (deduplicated) and return the record, or null.
 * @param {object} candidate { blocker, kind, pool }
 * @param {object} request   serialisable data for the prompt
 */
async function requestDecision(candidate, request) {
    const { blocker } = candidate;
    const existing = getDecision(request.key, blocker);
    if (existing) return existing;
    const id = decisionKey(request.key, blocker.uuid);
    if (inflight.has(id)) return inflight.get(id);

    const user = responderFor(blocker);
    if (!user) return null;

    const promise = (async () => {
        const data = { ...request, blockerUuid: blocker.uuid };
        try {
            const timeoutMs = (Number(setting("promptTimeout")) + 15) * 1000;
            const result = user.isSelf
                ? await handlePromptQuery(data)
                : await user.query(Q_PROMPT, data, { timeout: timeoutMs });
            if (result && typeof result === "object") {
                decisionCache.set(id, result);
                return result;
            }
        } catch (err) {
            warn(`No answer from ${user.name}:`, err?.message ?? err);
        }
        return null;
    })();
    inflight.set(id, promise);
    try {
        return await promise;
    } finally {
        inflight.delete(id);
    }
}

/* -------------------------------------------- */
/*  Prompt (runs on the responder's client)     */
/* -------------------------------------------- */

async function handlePromptQuery(data) {
    const id = decisionKey(data.key, data.blockerUuid);
    if (activePrompts.has(id)) return activePrompts.get(id);

    const promise = (async () => {
        const blocker = await fromUuid(data.blockerUuid);
        if (!blocker) return null;
        const prior = getDecision(data.key, blocker);
        if (prior) return prior;

        const kind = data.kind === "reactive" ? "reactive-shield" : "shield-block";
        const pool = availablePool(blocker, kind);
        if (!pool) return { key: data.key, kind: data.kind, block: false, reason: "no-reaction", ts: Date.now() };

        const accepted = await showPromptDialog(data, blocker, pool);
        const record = {
            key: data.key,
            kind: data.kind,
            block: accepted,
            targetUuid: data.targetUuid ?? null,
            pool: accepted ? pool : null,
            ts: Date.now(),
            userId: game.user.id,
        };
        if (accepted) {
            try {
                if (data.kind === "reactive") await raiseShield(blocker);
                await markReactionUsed(blocker, pool, data.kind === "reactive" ? t("Dialog.Reactive") : t("Dialog.Block"));
                await postDecisionChat(blocker, data, pool);
            } catch (err) {
                warn("Error while recording the decision", err);
            }
        }
        await storeDecision(blocker, record);
        return record;
    })();

    activePrompts.set(id, promise);
    try {
        return await promise;
    } finally {
        activePrompts.delete(id);
    }
}

function buildPromptContent(data, blocker, pool, seconds) {
    const d = data.display ?? {};
    const shield = shieldState(blocker);
    const lines = [];
    const item = d.item ? t("Dialog.WithItem", { item: esc(d.item) }) : "";

    lines.push(
        d.attacker
            ? t("Dialog.AttackedBy", { attacker: esc(d.attacker), target: esc(d.target), item })
            : t("Dialog.AttackedByNoAttacker", { target: esc(d.target), item }),
    );

    if (data.kind === "reactive") {
        lines.push(t("Dialog.ReactiveLine", { shield: esc(shield?.name ?? ""), bonus: d.bonus ?? shield?.ac ?? 0 }));
        if (d.total != null && d.ac != null) {
            lines.push(
                t("Dialog.ReactiveResult", {
                    total: d.total,
                    ac: d.ac,
                    newAc: d.ac + (d.bonus ?? 0),
                    before: degreeLabel(d.before),
                    after: degreeLabel(d.after),
                }),
            );
        } else {
            lines.push(t("Dialog.ReactiveUnknown", { bonus: d.bonus ?? shield?.ac ?? 0 }));
        }
    } else {
        if (data.kind === "warden") lines.push(t("Dialog.WardenLine", { target: esc(d.target) }));
        if (data.kind === "security") lines.push(t("Dialog.SecurityLine", { target: esc(d.target) }));
        if (d.total != null) {
            lines.push(t("Dialog.Incoming", { total: d.total, types: esc((d.types ?? []).join(", ")) }));
        }
        if (shield) {
            lines.push(
                shield.isSpell
                    ? t("Dialog.SpellShieldLine", { shield: esc(shield.name), hardness: shield.hardness })
                    : t("Dialog.ShieldLine", {
                          shield: esc(shield.name),
                          hardness: shield.hardness,
                          hp: shield.hp,
                          max: shield.max,
                          bt: shield.bt,
                      }),
            );
            if (d.total != null) {
                const absorbed = Math.min(shield.hardness, d.total);
                const remaining = Math.max(0, d.total - absorbed);
                if (shield.isSpell) {
                    lines.push(t("Dialog.PredictSpell", { taken: remaining }));
                } else {
                    const newHp = Math.max(0, shield.hp - remaining);
                    const status = newHp <= 0 ? t("Dialog.Destroyed") : newHp <= shield.bt ? t("Dialog.Broken") : "";
                    lines.push(
                        t(data.kind === "warden" || data.kind === "security" ? "Dialog.PredictWarden" : "Dialog.PredictSelf", {
                            taken: remaining,
                            shieldDamage: remaining,
                            newHp,
                            status,
                            target: esc(d.target),
                        }),
                    );
                }
            }
        }
    }

    lines.push(t("Dialog.UsesPool", { pool: t(`Pool.${pool}`) }));
    lines.push(`<span class="sbp-muted">${t("Dialog.Countdown", { seconds })}</span>`);
    return `<div class="sbp-prompt">${lines.map((l) => `<p>${l}</p>`).join("")}</div>`;
}

async function showPromptDialog(data, blocker, pool) {
    const seconds = Math.max(5, Number(setting("promptTimeout")) || 30);
    const isReactive = data.kind === "reactive";
    const title = isReactive
        ? t("Dialog.TitleReactive")
        : data.kind === "warden"
          ? t("Dialog.TitleWarden")
          : data.kind === "security"
            ? t("Dialog.TitleSecurity")
          : t("Dialog.TitleBlock");

    let timer = null;
    let remaining = seconds;
    let dialogRef = null;

    const result = await foundry.applications.api.DialogV2.wait({
        window: { title: `${title} (${blocker.name})`, icon: "fa-solid fa-shield-halved" },
        classes: ["sbp-dialog"],
        position: { width: 440 },
        content: buildPromptContent(data, blocker, pool, seconds),
        buttons: [
            {
                action: "yes",
                label: isReactive ? t("Dialog.Reactive") : t("Dialog.Block"),
                icon: "fa-solid fa-shield",
                default: true,
                callback: () => true,
            },
            {
                action: "no",
                label: isReactive ? t("Dialog.DeclineReactive") : t("Dialog.Decline"),
                icon: "fa-solid fa-xmark",
                callback: () => false,
            },
        ],
        rejectClose: false,
        render: (event, dialog) => {
            dialogRef = dialog ?? event?.target ?? null;
            if (timer) return;
            timer = setInterval(() => {
                remaining -= 1;
                const el = dialogRef?.element?.querySelector?.(".sbp-countdown");
                if (el) el.textContent = String(Math.max(0, remaining));
                if (remaining <= 0) {
                    clearInterval(timer);
                    timer = null;
                    dialogRef?.close?.();
                }
            }, 1000);
        },
        close: () => {
            if (timer) clearInterval(timer);
            timer = null;
            return false;
        },
    });
    if (timer) clearInterval(timer);
    return result === true;
}

async function raiseShield(actor) {
    if (actor.attributes?.shield?.raised) return;
    const source = await fromUuid(UUIDS.raiseAShield);
    if (!source) return;
    await actor.createEmbeddedDocuments("Item", [source.toObject()]);
}

async function postDecisionChat(blocker, data, pool) {
    const d = data.display ?? {};
    const shield = shieldState(blocker);
    const parts = [];
    if (data.kind === "reactive") {
        parts.push(t("Chat.Reactive", { actor: esc(blocker.name), shield: esc(shield?.name ?? ""), bonus: d.bonus ?? 0 }));
        if (d.total != null && d.ac != null && d.after != null) {
            parts.push(t("Chat.ReactiveResult", { after: degreeLabel(d.after), total: d.total, newAc: d.ac + (d.bonus ?? 0) }));
        }
    } else {
        const key = data.kind === "warden" ? "Chat.Warden" : data.kind === "security" ? "Chat.Security" : "Chat.Block";
        parts.push(
            t(key, {
                actor: esc(blocker.name),
                target: esc(d.target),
                shield: esc(shield?.name ?? ""),
                hardness: shield?.hardness ?? 0,
            }),
        );
        const reminders = featureNames(blocker, FOLLOW_UPS[data.kind in FOLLOW_UPS ? data.kind : "self"]);
        if (reminders.length) parts.push(t("Chat.Reminders", { list: reminders.map(esc).join(", ") }));
        if (hasFeature(blocker, "shieldSalvation")) parts.push(t("Chat.SalvationReminder"));
    }
    if (setting("trackReactions") && combatFor(blocker)) parts.push(t("Chat.Pool", { pool: t(`Pool.${pool}`) }));
    await postChat(blocker, parts.map((p) => `<p>${p}</p>`).join(""));
}

/* -------------------------------------------- */
/*  Reading chat messages                       */
/* -------------------------------------------- */

function ctxOf(message) {
    return message?.flags?.pf2e?.context ?? null;
}

function isDamageMessage(message) {
    return ctxOf(message)?.type === "damage-roll" && (message.rolls?.length ?? 0) > 0;
}

function resolveTarget(ctx) {
    const target = ctx?.target;
    if (!target) return null;
    let token = target.token ? fromUuidSync(target.token) : null;
    let actor = token?.actor ?? null;
    if (!actor && target.actor) {
        actor = fromUuidSync(target.actor);
        token = actor?.getActiveTokens?.(true, true)?.[0] ?? null;
    }
    return actor && token ? { actor, token } : null;
}

function itemTraits(item) {
    const traits = item?.system?.traits?.value;
    return Array.isArray(traits) ? traits : [];
}

function damageInfo({ roll, message = null, item = null, rollOptions = null }) {
    const instances = roll?.instances ?? [];
    const types = [...new Set(instances.map((i) => i.type).filter(Boolean))];
    const physical = instances.some((i) => !i.persistent && PHYSICAL.has(i.type));
    const ctx = ctxOf(message);
    const options = new Set([...(ctx?.options ?? []), ...(rollOptions ?? [])]);
    const source = item ?? message?.item ?? null;
    const heuristicAttack =
        !!source?.isOfType?.("weapon", "melee") ||
        itemTraits(source).includes("attack") ||
        options.has("item:trait:attack");
    const attack = ctx?.sourceType ? ctx.sourceType === "attack" : heuristicAttack;
    const magical =
        !!source?.isOfType?.("spell") ||
        itemTraits(source).includes("magical") ||
        options.has("item:type:spell") ||
        options.has("item:trait:magical") ||
        options.has("item:magical");
    const total = typeof roll?.total === "number" ? roll.total : null;
    return { physical, attack, magical, total, types };
}

/* -------------------------------------------- */
/*  Candidates                                  */
/* -------------------------------------------- */

function isAlly(a, b) {
    if (typeof a.isAllyOf === "function") return a.isAllyOf(b);
    return !!a.alliance && a.alliance === b.alliance;
}

function adjacent(a, b) {
    if (!a || !b || a.parent?.id !== b.parent?.id) return false;
    const objA = a.object;
    const objB = b.object;
    if (objA && objB && canvas?.ready && canvas.scene?.id === a.parent?.id && typeof objA.distanceTo === "function") {
        try {
            return objA.distanceTo(objB) <= (canvas.grid?.distance ?? 5);
        } catch {
            /* fall through to manual check */
        }
    }
    const size = a.parent?.grid?.size ?? 100;
    const ax0 = a.x, ay0 = a.y, ax1 = a.x + a.width * size, ay1 = a.y + a.height * size;
    const bx0 = b.x, by0 = b.y, bx1 = b.x + b.width * size, by1 = b.y + b.height * size;
    const gapX = Math.max(0, bx0 - ax1, ax0 - bx1) / size;
    const gapY = Math.max(0, by0 - ay1, ay0 - by1) / size;
    const gapZ = Math.abs((a.elevation ?? 0) - (b.elevation ?? 0));
    return Math.round(gapX) === 0 && Math.round(gapY) === 0 && gapZ <= 5;
}

const isSecurityEffect = (e) => e?.type === "effect" && (e.sourceId?.endsWith(`.${SPIRIT.securityId}`) || !!e.flags?.[MOD]?.security);
const effectOrigin = (e) => e?.flags?.[MOD]?.security ?? e?.system?.context?.origin?.actor ?? null;

/** The Security companion shield on this actor that comes from this champion, if any */
function securityEffectFrom(actor, champion) {
    return (actor?.itemTypes?.effect ?? []).find((e) => isSecurityEffect(e) && effectOrigin(e) === champion.uuid) ?? null;
}

/**
 * Creatures that could block for the target, regardless of whether they can right now:
 * Shield Warden (adjacent ally) and Greater Security (the champion whose companion shield the target has).
 */
function protectorTokens(targetToken, targetActor) {
    const scene = targetToken?.parent;
    if (!scene) return [];
    const found = [];
    for (const tok of scene.tokens) {
        const actor = tok.actor;
        if (!actor || actor.uuid === targetActor.uuid || actor.isDead) continue;
        if (setting("shieldWarden") && hasFeature(actor, "shieldWarden") && isAlly(actor, targetActor) && adjacent(tok, targetToken)) {
            found.push({ tok, kind: "warden" });
        } else if (setting("greaterSecurity") && hasFeature(actor, "greaterSecurity") && securityEffectFrom(targetActor, actor)) {
            found.push({ tok, kind: "security" });
        }
    }
    return found;
}

function selfCandidate(actor, info) {
    const shield = shieldState(actor);
    if (!canUseShieldBlock(actor, shield)) return null;
    if (!damageQualifies(actor, shield, info)) return null;
    const pool = availablePool(actor, "shield-block");
    if (!pool) return null;
    return { blocker: actor, kind: "self", pool };
}

function wardenCandidate({ tok: wardenToken, kind }, info) {
    const actor = wardenToken.actor;
    const shield = shieldState(actor);
    if (!canUseShieldBlock(actor, shield)) return null;
    if (!damageQualifies(actor, shield, info, { warden: true })) return null;
    const pool = availablePool(actor, "shield-block");
    if (!pool) return null;
    return { blocker: actor, blockerToken: wardenToken, kind, pool };
}

function buildRequest({ key, kind, target, message, info, showNumbers }) {
    const attacker = message?.actor ?? null;
    const item = message?.item ?? null;
    return {
        key,
        kind,
        targetUuid: target.actor.uuid,
        display: {
            attacker: attacker?.name ?? null,
            item: item?.name ?? null,
            target: target.token?.name ?? target.actor.name,
            total: showNumbers ? info.total : null,
            types: showNumbers ? info.types : [],
        },
    };
}

/* -------------------------------------------- */
/*  Coordinator: chat messages (active GM only) */
/* -------------------------------------------- */

async function onCreateChatMessage(message) {
    if (!setting("enabled") || !game.users.activeGM?.isSelf) return;
    const ctx = ctxOf(message);
    if (!ctx) return;
    try {
        if (ctx.type === "attack-roll") await handleAttackMessage(message, ctx);
        else if (ctx.type === "damage-roll") await handleDamageMessage(message, ctx);
    } catch (err) {
        warn("Error while handling chat message", err);
    }
}

async function handleDamageMessage(message, ctx) {
    const target = resolveTarget(ctx);
    if (!target) return; // untargeted damage is handled when it is applied
    const info = damageInfo({ roll: message.rolls[0], message });
    if (!(info.total > 0)) return;

    const showNumbers = setting("showNumbers") && isPublic(message);
    const candidates = [];
    const self = selfCandidate(target.actor, info);
    if (self) candidates.push(self);
    for (const entry of protectorTokens(target.token, target.actor)) {
        const cand = wardenCandidate(entry, info);
        if (cand) candidates.push(cand);
    }
    for (const cand of candidates) {
        const request = buildRequest({ key: message.id, kind: cand.kind, target, message, info, showNumbers });
        requestDecision(cand, request).catch((err) => warn(err));
    }
}

async function handleAttackMessage(message, ctx) {
    const mode = setting("reactiveShield");
    if (mode === "off") return;
    const before = DEGREE_KEYS.indexOf(ctx.outcome);
    if (before < 2) return; // only hits

    const domains = ctx.domains ?? [];
    const options = ctx.options ?? [];
    const melee =
        domains.includes("melee-strike-attack-roll") ||
        (domains.includes("strike-attack-roll") && options.includes("item:melee"));
    if (!melee) return;

    const target = resolveTarget(ctx);
    if (!target) return;
    const actor = target.actor;
    if (!hasFeature(actor, "reactiveShield")) return;
    const shield = shieldState(actor);
    if (!shield || shield.raised || shield.broken || shield.destroyed || shield.item?.type !== "shield") return;
    const pool = availablePool(actor, "reactive-shield");
    if (!pool) return;

    const roll = message.rolls?.[0];
    const total = typeof roll?.total === "number" ? roll.total : null;
    const natural = roll?.dice?.[0]?.total ?? null;
    const ac = typeof ctx.dc?.value === "number" ? ctx.dc.value : null;
    const bonus = shield.ac;
    const after = total != null && ac != null ? degreeOf(total, ac + bonus, natural) : null;
    if (mode === "useful" && after != null && after >= before) return;

    // The target's own AC isn't secret from its owner; only hide numbers for private/blind rolls
    const visible = isPublic(message);
    const request = {
        key: `rs-${message.id}`,
        kind: "reactive",
        targetUuid: actor.uuid,
        display: {
            attacker: message.actor?.name ?? null,
            item: message.item?.name ?? null,
            target: target.token?.name ?? actor.name,
            bonus,
            total: visible ? total : null,
            ac: visible ? ac : null,
            before,
            after: visible ? after : null,
        },
    };
    requestDecision({ blocker: actor, kind: "reactive", pool }, request)
        .then(async (record) => {
            // Hidden attack rolls: the numbers never go to the player; tell the GM privately
            if (!record?.block || visible || total == null || ac == null) return;
            await postChat(
                actor,
                `<p>${t("Chat.ReactiveResultHidden", {
                    target: esc(actor.name),
                    newAc: ac + bonus,
                    total,
                    after: degreeLabel(after),
                })}</p>`,
                { whisperGM: true },
            );
        })
        .catch((err) => warn(err));
}

/* -------------------------------------------- */
/*  Damage application                          */
/* -------------------------------------------- */

let lastClick = null;

function trackChatClicks() {
    document.addEventListener(
        "click",
        (event) => {
            const el = event.target?.closest?.("[data-message-id]");
            if (el?.dataset?.messageId) lastClick = { id: el.dataset.messageId, time: Date.now() };
        },
        true,
    );
}

function sameItem(a, b) {
    if (!a || !b) return true;
    return a.uuid === b.uuid || a.id === b.id;
}

/** Work out which chat message a damage application came from */
function findMessage(token, item, damage) {
    if (lastClick && Date.now() - lastClick.time < 120_000) {
        const message = game.messages.get(lastClick.id);
        if (message && isDamageMessage(message) && sameItem(message.item, item)) return message;
    }
    // Fallback: a recent damage roll aimed at this token with a matching total
    const dealt = typeof damage === "number" ? damage : damage?.total;
    const messages = game.messages.contents;
    for (let i = messages.length - 1, n = 0; i >= 0 && n < 30; i--, n++) {
        const message = messages[i];
        if (!isDamageMessage(message)) continue;
        const target = ctxOf(message).target;
        if (!target || (target.token !== token.uuid && target.actor !== token.actor?.uuid)) continue;
        const base = message.rolls[0]?.total;
        const matches = [base, base * 2, Math.floor(base / 2)].includes(dealt);
        if (matches && sameItem(message.item, item)) return message;
    }
    return null;
}

async function planShieldBlock(params) {
    if (!setting("enabled")) return null;
    const { damage, token, item, rollOptions, shieldBlockRequest, final } = params ?? {};
    if (final || !token) return null;
    const actor = token.actor;
    if (!actor?.isOfType?.("character", "npc")) return null;
    if (typeof damage === "number" ? damage <= 0 : !(damage?.total > 0)) return null;

    // A retroactive re-application carries the original key so the recorded answer is found again
    // Other modules (e.g. Nuroch's Spell Automation) can say which message the damage came from
    const hinted = params[MESSAGE_HINT] ?? params[RETRO_KEY];
    const message = hinted ? (game.messages.get(hinted) ?? null) : findMessage(token, item, damage);
    const roll = typeof damage === "number" ? message?.rolls?.[0] : damage;
    const info = damageInfo({ roll, message, item, rollOptions });
    const key = params[RETRO_KEY] ?? message?.id ?? `apply-${foundry.utils.randomID()}`;

    // Someone toggled the system's Shield Block button by hand: just spend the reaction
    if (shieldBlockRequest) {
        if (!getDecision(key, actor) && shieldState(actor)?.usable) {
            const pool = availablePool(actor, "shield-block");
            if (pool && actor.isOwner) await markReactionUsed(actor, pool, t("Dialog.Block"));
            await storeDecision(actor, { key, kind: "self", block: true, pool, ts: Date.now(), userId: game.user.id });
        }
        return null;
    }

    // 1. Answers already given (from the prompt sent when the damage was rolled)
    const selfDecision = getDecision(key, actor);
    if (selfDecision?.block) return { type: "self", actor };
    const wardens = protectorTokens(token, actor);
    for (const { tok } of wardens) {
        const decision = getDecision(key, tok.actor);
        if (decision?.block && decision.targetUuid === actor.uuid) return { type: "warden", actor, warden: tok.actor };
    }

    // 2. Ask anyone who can still react and hasn't answered yet
    const candidates = [];
    if (!selfDecision) {
        const self = selfCandidate(actor, info);
        if (self) candidates.push(self);
    }
    for (const entry of wardens) {
        if (getDecision(key, entry.tok.actor)) continue;
        const cand = wardenCandidate(entry, info);
        if (cand) candidates.push(cand);
    }
    if (!candidates.length) return null;

    if (params[RETRO_KEY]) return null; // never ask again during a re-application
    // Nobody has answered yet: apply the damage now and fix it afterwards if someone blocks
    return { type: "pending", actor, token, key, message, info, candidates };
}

async function applyDamageWrapper(wrapped, params = {}) {
    let plan = null;
    try {
        plan = await planShieldBlock(params);
    } catch (err) {
        warn("Shield Block planning failed; applying damage normally", err);
    }
    if (!plan) return wrapped(params);
    if (plan.type === "pending") return applyThenAsk(wrapped, params, plan);
    if (plan.type === "self") return applySelfBlock(this, wrapped, params, plan);
    return applyWardenBlock(this, wrapped, params, plan);
}

/* -------------------------------------------- */
/*  Apply now, fix afterwards                   */
/* -------------------------------------------- */

const RETRO_KEY = `${MOD}-key`;
const MESSAGE_HINT = `${MOD}-message`;
const TRACKED_CONDITIONS = ["dying", "unconscious", "wounded"];

function conditionSnapshot(actor) {
    const snapshot = {};
    for (const slug of TRACKED_CONDITIONS) {
        const condition = actor.getCondition?.(slug) ?? actor.itemTypes?.condition?.find((c) => c.slug === slug);
        snapshot[slug] = condition ? (condition.value ?? 1) : 0;
    }
    return snapshot;
}

/** Apply the damage without waiting; if a block is chosen later, undo it and re-apply with the block */
async function applyThenAsk(wrapped, params, plan) {
    const { actor, token, key, message, info, candidates } = plan;
    const snapshot = conditionSnapshot(actor);
    let takenMessage = null;
    const hookId = Hooks.on("createChatMessage", (m) => {
        const applied = m.flags?.pf2e?.appliedDamage;
        if (!takenMessage && applied?.uuid === actor.uuid) takenMessage = m;
    });
    let result;
    try {
        result = await wrapped(params);
    } finally {
        Hooks.off("createChatMessage", hookId);
    }

    const showNumbers = setting("showNumbers") && (!message || isPublic(message));
    const target = { actor, token };
    const requests = candidates.map((cand) => {
        const request = buildRequest({ key, kind: cand.kind, target, message, info, showNumbers });
        return requestDecision(cand, request).then((record) => ({ cand, record }));
    });
    Promise.all(requests)
        .then(async (results) => {
            const chosen =
                results.find((r) => r.cand.kind === "self" && r.record?.block) ??
                results.find((r) => r.cand.kind !== "self" && r.record?.block);
            if (chosen) await retroBlock({ actor, token, params, key, takenMessage, snapshot, chosen });
        })
        .catch((err) => warn("Retroactive Shield Block failed", err));
    return result;
}

/** Same as ActorPF2e#undoDamage, but awaited so the re-application sees the restored values */
async function revertAppliedDamage(actor, applied) {
    const updates = {};
    for (const update of applied.updates ?? []) {
        const current = foundry.utils.getProperty(actor, update.path);
        if (typeof current === "number") updates[update.path] = current + update.value;
    }
    if (applied.shield) {
        const item = actor.items.get(applied.shield.id);
        const hp = item?.system?.hp?.value;
        if (typeof hp === "number") updates.items = [{ _id: applied.shield.id, "system.hp.value": hp + applied.shield.damage }];
    }
    const persistent = (applied.persistent ?? []).filter((id) => actor.items.has(id));
    if (persistent.length) await actor.deleteEmbeddedDocuments("Item", persistent);
    if (Object.keys(updates).length) await actor.update(updates, { damageUndo: true });
}

async function restoreConditions(actor, snapshot) {
    const hp = actor.hitPoints?.value ?? actor.system?.attributes?.hp?.value ?? 0;
    if (hp <= 0) return;
    for (const slug of ["dying", "unconscious"]) {
        if (snapshot[slug] === 0 && actor.hasCondition?.(slug)) {
            await actor.decreaseCondition(slug, { forceRemove: true });
        }
    }
    // Losing "dying" can add wounded; put it back where it was
    for (let i = 0; i < 5; i++) {
        const wounded = actor.getCondition?.("wounded")?.value ?? 0;
        if (wounded <= snapshot.wounded) break;
        await actor.decreaseCondition("wounded");
    }
}

async function retroBlock({ actor, token, params, key, takenMessage, snapshot, chosen }) {
    const applied = takenMessage?.flags?.pf2e?.appliedDamage;
    const real = token.actor ?? actor;
    if (!applied || applied.isReverted) {
        await postChat(real, `<p>${t("Chat.RetroFailed", { actor: esc(real.name) })}</p>`, { whisperGM: true });
        return;
    }
    if (!real.isOwner) {
        await postChat(real, `<p>${t("Chat.RetroFailed", { actor: esc(real.name) })}</p>`, { whisperGM: true });
        return;
    }
    await revertAppliedDamage(real, applied);
    try {
        await takenMessage.update({ "flags.pf2e.appliedDamage.isReverted": true });
    } catch (err) {
        log("Could not mark the damage message as reverted:", err?.message);
    }
    await restoreConditions(real, snapshot);
    await postChat(
        real,
        `<p>${t("Chat.Retro", { actor: esc(real.name), blocker: esc(chosen.cand.blocker.name) })}</p>`,
    );
    const { shieldBlockRequest: _ignored, ...rest } = params;
    await real.applyDamage({ ...rest, [RETRO_KEY]: key });
}

async function applySelfBlock(clone, wrapped, params, plan) {
    const before = shieldState(plan.actor);
    const result = await wrapped({ ...params, shieldBlockRequest: true });
    if (before?.isSpell && before.item) {
        try {
            await afterSpellShieldBlock(plan.actor, before.item);
        } catch (err) {
            warn("Could not end the spell shield", err);
        }
    }
    return result;
}

/**
 * Shield Warden: run the system's own Shield Block math on the target, but with the warden's shield
 * swapped in, then apply the leftover damage to the warden's shield ourselves.
 */
async function applyWardenBlock(clone, wrapped, params, plan) {
    const warden = plan.warden;
    const wardenShield = shieldState(warden);
    const attrs = clone.system?.attributes;
    if (!attrs || !wardenShield?.usable) return wrapped(params);

    const injected = {
        ...foundry.utils.deepClone(warden.attributes.shield),
        raised: true,
        broken: false,
        destroyed: false,
        itemId: `${MOD}-warden`,
    };
    const original = attrs.shield;
    const hadOwnCalc = Object.prototype.hasOwnProperty.call(clone, "calculateHealthDelta");
    const ownCalc = hadOwnCalc ? clone.calculateHealthDelta : null;
    const protoCalc = clone.calculateHealthDelta;
    let remaining = null;
    clone.calculateHealthDelta = function (args) {
        remaining = args?.delta ?? null;
        return protoCalc.call(this, args);
    };
    attrs.shield = injected;

    let result;
    try {
        result = await wrapped({ ...params, shieldBlockRequest: true });
    } finally {
        if (clone.system?.attributes?.shield === injected) clone.system.attributes.shield = original;
        if (hadOwnCalc) clone.calculateHealthDelta = ownCalc;
        else delete clone.calculateHealthDelta;
    }

    try {
        // `remaining` is the damage left after the shield's Hardness: the ally took it, and so does the shield
        const shieldDamage = Math.max(0, remaining ?? 0);
        if (wardenShield.isSpell && wardenShield.item) {
            await afterSpellShieldBlock(warden, wardenShield.item);
        } else if (wardenShield.item) {
            const oldHp = wardenShield.item._source.system.hp.value;
            const newHp = Math.max(0, oldHp - shieldDamage);
            if (shieldDamage > 0) await updateShieldHp(wardenShield.item, newHp);
            const status = newHp <= 0 ? t("Dialog.Destroyed") : newHp <= wardenShield.bt ? t("Dialog.Broken") : "";
            await postChat(
                warden,
                `<p>${t("Chat.WardenApplied", {
                    shield: esc(wardenShield.name),
                    hardness: wardenShield.hardness,
                    shieldDamage,
                    oldHp,
                    newHp,
                    status,
                })}</p>`,
            );
        }
    } catch (err) {
        warn("Could not apply Shield Warden damage to the shield", err);
    }
    return result;
}

async function updateShieldHp(item, newHp) {
    if (item.isOwner) return item.update({ "system.hp.value": newHp });
    const gm = game.users.activeGM;
    if (!gm) return ui.notifications.warn(t("Notify.NeedGM", { name: item.name }));
    return gm.query(Q_GM, { action: "shieldHp", uuid: item.uuid, value: newHp });
}

async function afterSpellShieldBlock(actor, effect) {
    const sourceId = effect.sourceId ?? "";
    const is = (id) => sourceId.endsWith(`.${id}`);
    if (is(SPELL_EFFECTS.shield) || is(SPELL_EFFECTS.glassShield)) {
        const addImmunity = is(SPELL_EFFECTS.shield);
        if (actor.isOwner) await endSpellShield(actor, effect.id, addImmunity);
        else await game.users.activeGM?.query(Q_GM, { action: "endSpell", uuid: actor.uuid, effectId: effect.id, addImmunity });
        let text = t("Chat.SpellEnded", { spell: esc(effect.name.replace(/^[^:]*:\s*/, "")) });
        if (addImmunity) text += t("Chat.ShieldImmunity", { actor: esc(actor.name) });
        if (is(SPELL_EFFECTS.glassShield)) text += t("Chat.GlassShield");
        await postChat(actor, `<p>${text}</p>`);
    } else {
        await postChat(actor, `<p>${t("Chat.SpellReminder", { spell: esc(effect.name) })}</p>`);
    }
}

async function endSpellShield(actor, effectId, addImmunity) {
    if (actor.items.has(effectId)) await actor.deleteEmbeddedDocuments("Item", [effectId]);
    if (addImmunity) {
        const source = await fromUuid(UUIDS.shieldImmunity);
        if (source) await actor.createEmbeddedDocuments("Item", [source.toObject()]);
    }
}

/** Small set of privileged actions a player client may ask the GM to perform */
async function handleGMQuery(data) {
    if (!game.user.isGM) return false;
    if (data?.action === "shieldHp") {
        const item = await fromUuid(data.uuid);
        if (item?.type !== "shield") return false;
        const current = item._source.system.hp.value;
        const value = Math.max(0, Math.min(current, Number(data.value)));
        await item.update({ "system.hp.value": value });
        return true;
    }
    if (data?.action === "endSpell") {
        const actor = await fromUuid(data.uuid);
        const effect = actor?.items?.get(data.effectId);
        if (!effect || effect.type !== "effect") return false;
        await endSpellShield(actor, data.effectId, !!data.addImmunity);
        return true;
    }
    return false;
}

/* -------------------------------------------- */
/*  Champion: Shields of the Spirit, Security,  */
/*  Greater Security                            */
/* -------------------------------------------- */

/**
 * A spell card from actually casting a spell. Shields of the Spirit has no save or attack, and the system only adds
 * context { type: "spell-cast" } to spells with a defense, so also accept the "cast a spell" roll option.
 */
function isSpellCastMessage(message) {
    const ctx = message?.flags?.pf2e?.context;
    if (ctx?.type === "spell-cast") return true;
    if (ctx || (message?.rolls?.length ?? 0) > 0) return false;
    const origin = message?.flags?.pf2e?.origin;
    return origin?.type === "spell" && (origin.rollOptions ?? []).includes("origin:action:slug:cast-a-spell");
}

function isShieldsOfTheSpirit(item) {
    if (!item) return false;
    return itemSlug(item) === SPIRIT.spellSlug || !!item.sourceId?.endsWith?.(`.${SPIRIT.spellId}`);
}

const spellOfMessage = (message) => {
    const item = message?.item;
    return item?.isOfType?.("spell") ? item : null;
};

function damageRollClass() {
    return globalThis.CONFIG?.Dice?.rolls?.find((r) => r.name === "DamageRoll") ?? null;
}

/** Every effect, on any token in the scene or world actor, that is a companion shield from this champion */
function allSecurityEffectsFrom(champion) {
    const actors = new Map();
    for (const actor of game.actors ?? []) actors.set(actor.uuid, actor);
    for (const tok of game.scenes?.viewed?.tokens ?? canvas?.scene?.tokens ?? []) {
        if (tok.actor) actors.set(tok.actor.uuid, tok.actor);
    }
    const found = [];
    for (const actor of actors.values()) {
        for (const e of actor.itemTypes?.effect ?? []) {
            if (isSecurityEffect(e) && effectOrigin(e) === champion.uuid) found.push(e);
        }
    }
    return found;
}

/** Record who the caster was targeting when they cast Shields of the Spirit (runs on their own client) */
function onPreCreateSpiritMessage(message, _data, _options, userId) {
    if (userId !== game.user.id || !setting("enabled")) return;
    if (!isSpellCastMessage(message) || !isShieldsOfTheSpirit(spellOfMessage(message))) return;
    const targets = [...(game.user.targets ?? [])].map((t) => t.document?.uuid).filter(Boolean);
    message.updateSource({ [`flags.${MOD}.targets`]: targets });
}

/** The ally's companion shield: the system's Security effect, with Greater Security's AC bonus tied to the raised shield */
async function securitySource(champion, championToken, spell, ally, allyToken) {
    const effect = await fromUuid(SPIRIT.securityUuid);
    if (!effect) return null;
    const source = effect.toObject();
    source.system.level = { value: spell?.rank ?? 1 };
    source.system.context = {
        origin: { actor: champion.uuid, token: championToken?.uuid ?? null, item: spell?.uuid ?? null, spellcasting: null, rollOptions: [] },
        target: { actor: ally.uuid, token: allyToken?.uuid ?? null },
        roll: null,
    };
    foundry.utils.setProperty(source, "_stats.compendiumSource", SPIRIT.securityUuid);
    source.flags = foundry.utils.mergeObject(source.flags ?? {}, { [MOD]: { security: champion.uuid } });
    if (hasFeature(champion, "greaterSecurity")) {
        // Replace the manual "greater-security" toggle: the bonus applies whenever the champion's shield is raised
        source.system.rules = (source.system.rules ?? []).filter(
            (r) => r.option !== "greater-security" && !(Array.isArray(r.predicate) && r.predicate.includes("greater-security")),
        );
        source.system.rules.push({
            key: "FlatModifier",
            selector: "ac",
            slug: "shields-of-the-spirit-shield",
            type: "circumstance",
            value: "@item.origin.system.attributes.shield.ac",
            predicate: ["parent:origin:shield:raised"],
        });
    }
    return source;
}

/** Feet between two tokens (adjacent = 5 feet), as the system measures it when it can */
function feetBetweenTokens(a, b) {
    if (!a || !b || a.parent?.id !== b.parent?.id) return Infinity;
    const objA = a.object;
    const objB = b.object;
    if (objA && objB && typeof objA.distanceTo === "function") {
        try {
            return objA.distanceTo(objB);
        } catch {
            /* fall through */
        }
    }
    const size = a.parent?.grid?.size ?? 100;
    const dist = a.parent?.grid?.distance ?? 5;
    const gapX = Math.round(Math.max(0, b.x - (a.x + (a.width ?? 1) * size), a.x - (b.x + (b.width ?? 1) * size)) / size);
    const gapY = Math.round(Math.max(0, b.y - (a.y + (a.height ?? 1) * size), a.y - (b.y + (b.height ?? 1) * size)) / size);
    return (Math.max(gapX, gapY) + Math.floor(Math.min(gapX, gapY) / 2) + 1) * dist;
}

/** Allies inside the champion's aura (who can get the companion shield) */
function alliesInAura(champion, championToken) {
    const radius = Number(champion?.flags?.system?.champion?.aura) || 15;
    return (championToken?.parent?.tokens ?? []).filter(
        (tok) => tok.actor && tok.actor.uuid !== champion.uuid && !tok.hidden && isAlly(tok.actor, champion) && feetBetweenTokens(championToken, tok) <= radius,
    );
}

/**
 * Caster's client: a champion with Security chooses the 1-action or 2-action Shields of the Spirit, and for 2 actions,
 * which ally in their aura gets the companion shield. The choice goes on the spell's card.
 */
async function promptSpiritActions(message, userId) {
    if (userId !== game.user.id || !setting("spiritAutomation") || !setting("spiritActionPrompt")) return;
    if (!isSpellCastMessage(message)) return;
    const spell = spellOfMessage(message);
    if (!isShieldsOfTheSpirit(spell)) return;
    const champion = message.actor ?? spell.actor;
    if (!champion || !hasFeature(champion, "security") || message.flags?.[MOD]?.spirit) return;
    const championToken = message.token ?? champion.getActiveTokens?.(true, true)?.[0] ?? null;
    const allies = alliesInAura(champion, championToken);
    const targeted = new Set(message.flags?.[MOD]?.targets ?? []);
    const preferred = allies.find((tok) => targeted.has(tok.uuid)) ?? allies[0] ?? null;
    const twoByDefault = allies.length > 0 && (targeted.size > 0 ? !!preferred && targeted.has(preferred.uuid) : !!champion.rollOptions?.all?.security);
    const content = `<div class="sbp-spirit">
        <label class="sbp-react-row"><input type="radio" name="actions" value="1" ${twoByDefault ? "" : "checked"}>
            <span><strong>${t("Spirit.One")}</strong><br><small>${t("Spirit.OneHint")}</small></span></label>
        <label class="sbp-react-row"><input type="radio" name="actions" value="2" ${twoByDefault ? "checked" : ""} ${allies.length ? "" : "disabled"}>
            <span><strong>${t("Spirit.Two")}</strong><br><small>${allies.length ? t("Spirit.TwoHint") : t("Spirit.NoAllies")}</small></span></label>
        ${allies.length ? `<div class="form-group"><label>${t("Spirit.Ally")}</label><select name="ally">${allies
            .map((tok) => `<option value="${esc(tok.uuid)}" ${tok === preferred ? "selected" : ""}>${esc(tok.name)}</option>`)
            .join("")}</select></div>` : ""}</div>`;
    const DialogV2 = foundry.applications?.api?.DialogV2;
    const choice = await DialogV2?.wait({
        window: { title: t("Spirit.Title", { name: champion.name }), icon: "fa-solid fa-shield-heart" },
        content,
        buttons: [
            {
                action: "ok", label: t("Spirit.Confirm"), icon: "fa-solid fa-check", default: true,
                callback: (_event, button) => ({
                    actions: Number(button.form?.elements?.actions?.value) === 2 ? 2 : 1,
                    ally: button.form?.elements?.ally?.value ?? null,
                }),
            },
        ],
        rejectClose: false,
        modal: false,
    }).catch(() => null);
    const actions = choice?.actions === 2 && choice.ally && allies.some((tok) => tok.uuid === choice.ally) ? 2 : 1;
    const ally = actions === 2 ? allies.find((tok) => tok.uuid === choice.ally) : null;
    const note = actions === 2 ? t("Spirit.NoteTwo", { ally: esc(ally.name) }) : t("Spirit.NoteOne");
    await message.update({
        [`flags.${MOD}.spirit`]: { actions, ally: ally?.uuid ?? null },
        flavor: `${message.flavor ?? ""}<div class="sbp-react-note">${note}</div>`,
    });
}

/** GM: the caster chose the 2-action version: give the companion shield (once) */
async function onSpiritChoice(message, changes) {
    const chosen = changes?.flags?.[MOD]?.spirit;
    if (!chosen || !setting("spiritAutomation") || !game.users.activeGM?.isSelf) return;
    const live = message.flags?.[MOD]?.spirit ?? chosen;
    if (live.actions !== 2 || !live.ally || message.flags?.[MOD]?.spiritGiven) return;
    const spell = spellOfMessage(message);
    const champion = message.actor ?? spell?.actor;
    const championToken = message.token ?? champion?.getActiveTokens?.(true, true)?.[0] ?? null;
    let allyToken = null;
    try {
        allyToken = fromUuidSync(live.ally);
    } catch {
        allyToken = null;
    }
    if (!champion || !allyToken?.actor) return;
    await message.update({ [`flags.${MOD}.spiritGiven`]: true });
    await giveCompanionShield(champion, championToken, spell, allyToken);
}

/** When a champion casts Shields of the Spirit: put the spell's effect on them, and the companion shield on the ally */
async function onCastShieldsOfTheSpirit(message) {
    if (!setting("spiritAutomation") || !game.users.activeGM?.isSelf) return;
    if (!isSpellCastMessage(message)) return;
    const spell = spellOfMessage(message);
    if (!isShieldsOfTheSpirit(spell)) return;
    const champion = message.actor ?? spell.actor;
    const championToken = message.token ?? champion?.getActiveTokens?.(true, true)?.[0] ?? null;
    if (!champion) return;

    // 1. The champion's own effect (raises the shield and sets up the aura): replace any older one
    try {
        const old = champion.itemTypes.effect.filter((e) => e.sourceId?.endsWith(`.${SPIRIT.effectId}`) && !e.flags?.pf2e?.aura);
        if (old.length) await champion.deleteEmbeddedDocuments("Item", old.map((e) => e.id));
        const effect = await fromUuid(SPIRIT.effectUuid);
        if (effect) {
            const source = effect.toObject();
            source.system.level = { value: spell.rank ?? 1 };
            source.system.context = {
                origin: { actor: champion.uuid, token: championToken?.uuid ?? null, item: spell.uuid ?? null, spellcasting: null, rollOptions: [] },
                target: null,
                roll: null,
            };
            foundry.utils.setProperty(source, "_stats.compendiumSource", SPIRIT.effectUuid);
            await champion.createEmbeddedDocuments("Item", [source]);
        }
    } catch (err) {
        warn("Could not add the Shields of the Spirit effect", err);
    }

    // 2. Security: the 2-action version gives one ally the companion shield.
    //    With the action prompt on, the caster chooses (onSpiritChoice); otherwise the sheet's Security toggle decides.
    if (!hasFeature(champion, "security")) return;
    if (setting("spiritActionPrompt")) {
        // The caster may already have chosen (a fast answer)
        const chosen = message.flags?.[MOD]?.spirit;
        if (chosen) await onSpiritChoice(message, { flags: { [MOD]: { spirit: chosen } } });
        return;
    }
    if (!champion.rollOptions?.all?.security) return;
    const targets = (message.flags?.[MOD]?.targets ?? []).map((u) => fromUuidSync(u)).filter((t) => t?.actor);
    const allyToken = targets.find((t) => t.actor.uuid !== champion.uuid && isAlly(t.actor, champion));
    if (!allyToken) {
        await postChat(champion, `<p>${t("Chat.SecurityNoTarget", { actor: esc(champion.name) })}</p>`, { whisperGM: true });
        return;
    }
    await giveCompanionShield(champion, championToken, spell, allyToken);
}

/** Security: the ally gets the companion shield for 1 minute; any previous one from this champion ends */
async function giveCompanionShield(champion, championToken, spell, allyToken) {
    try {
        for (const old of allSecurityEffectsFrom(champion)) {
            if (old.parent?.items?.has(old.id)) await old.parent.deleteEmbeddedDocuments("Item", [old.id]);
        }
        const source = await securitySource(champion, championToken, spell, allyToken.actor, allyToken);
        if (source) await allyToken.actor.createEmbeddedDocuments("Item", [source]);
        await postChat(champion, `<p>${t("Chat.SecurityGiven", { actor: esc(champion.name), ally: esc(allyToken.name) })}</p>`);
    } catch (err) {
        warn("Could not give the companion shield", err);
    }
}

/** Is this creature protected by spirit shields (aura copy from a champion, or a Security companion shield)? */
function spiritProtection(actor) {
    for (const e of actor?.itemTypes?.effect ?? []) {
        if (isSecurityEffect(e)) {
            return { championUuid: effectOrigin(e), rank: e.system?.level?.value ?? 1, effect: e };
        }
        const fromAura = e.flags?.pf2e?.aura?.origin;
        if (e.sourceId?.endsWith(`.${SPIRIT.effectId}`) && fromAura && fromAura !== actor.uuid) {
            return { championUuid: fromAura, rank: e.system?.level?.value ?? 1, effect: e };
        }
    }
    return null;
}

const spiritDone = new Set();

/** "Each time an enemy makes an attack against the ally, the enemy takes 1d4 spirit damage (even if it misses)" */
async function onAttackAgainstSpiritShield(message) {
    if (!setting("spiritAutomation") || !game.users.activeGM?.isSelf) return;
    const ctx = message.flags?.pf2e?.context;
    const isAttack = ctx?.type === "attack-roll" || (Array.isArray(ctx?.traits) && ctx.traits.includes("attack") && ctx?.target);
    if (!isAttack || spiritDone.has(message.id) || message.flags?.[MOD]?.spiritDamage) return;
    const targetUuid = ctx.target?.token;
    const target = targetUuid ? fromUuidSync(targetUuid) : null;
    const attacker = message.actor;
    const attackerToken = message.token ?? attacker?.getActiveTokens?.(true, true)?.[0] ?? null;
    if (!target?.actor || !attacker || !attackerToken) return;
    const protection = spiritProtection(target.actor);
    if (!protection) return;
    if (attacker.uuid === protection.championUuid || isAlly(attacker, target.actor)) return;

    spiritDone.add(message.id);
    try {
        await message.update({ [`flags.${MOD}.spiritDamage`]: true });
    } catch {
        /* keep going */
    }
    const RollClass = damageRollClass();
    if (!RollClass) return;
    const dice = 1 + Math.floor((Math.max(1, protection.rank) - 1) / 2);
    const roll = await new RollClass(`${dice}d4[spirit]`).evaluate();
    const champion = protection.championUuid ? fromUuidSync(protection.championUuid) : null;
    try {
        await roll.toMessage({
            speaker: ChatMessage.getSpeaker({ actor: champion ?? target.actor }),
            flavor: `<div class="sbp-chat">${t("Chat.SpiritDamage", { attacker: esc(attackerToken.name), ally: esc(target.name) })}</div>`,
            flags: { [MOD]: { spiritCard: true } },
        });
    } catch (err) {
        log("Could not post the spirit damage roll:", err?.message);
    }
    try {
        await attacker.applyDamage({ damage: roll, token: attackerToken, item: null, rollOptions: new Set(), skipIWR: false });
    } catch (err) {
        warn("Could not apply the spirit damage", err);
    }
}

/**
 * Greater Security's AC bonus depends on the champion's raised shield. Effects only re-check that when the
 * ally's data is prepared, so refresh allies holding this champion's companion shield when it changes.
 */
function refreshSecurityHolders(champion) {
    if (!champion || !hasFeature(champion, "greaterSecurity")) return;
    for (const effect of allSecurityEffectsFrom(champion)) {
        const holder = effect.parent;
        if (!holder) continue;
        try {
            holder.reset();
            holder.render?.(false);
            for (const tok of holder.getActiveTokens?.() ?? []) tok.renderFlags?.set?.({ refreshEffects: true });
        } catch (err) {
            log("Could not refresh", holder.name, err?.message);
        }
    }
}

function onChampionItemChange(item) {
    const actor = item?.parent;
    if (!actor || actor.documentName !== "Actor") return;
    if (item.type === "effect" || item.type === "shield") refreshSecurityHolders(actor);
}

/* -------------------------------------------- */
/*  Settings, hooks and API                     */
/* -------------------------------------------- */

function registerSettings() {
    const reg = (key, data) =>
        game.settings.register(MOD, key, {
            name: `${MOD}.Settings.${key}.name`,
            hint: `${MOD}.Settings.${key}.hint`,
            scope: "world",
            config: true,
            ...data,
        });
    reg("enabled", { type: Boolean, default: true });
    reg("promptTimeout", { type: Number, default: 30, range: { min: 5, max: 120, step: 5 } });
    reg("reactiveShield", {
        type: String,
        default: "useful",
        choices: {
            off: `${MOD}.Settings.reactiveShield.off`,
            useful: `${MOD}.Settings.reactiveShield.useful`,
            always: `${MOD}.Settings.reactiveShield.always`,
        },
    });
    reg("shieldWarden", { type: Boolean, default: true });
    reg("trackReactions", { type: Boolean, default: true });
    reg("countSheetReactions", { type: Boolean, default: true });
    reg("readiedLost", { type: Boolean, default: true });
    reg("protectiveScreen", { type: Boolean, default: true });
    reg("reactionEffect", { type: Boolean, default: true });
    reg("gmFallback", { type: Boolean, default: true });
    reg("npcPrompts", { type: Boolean, default: true });
    reg("showNumbers", { type: Boolean, default: true });
    reg("anyDamageType", { type: Boolean, default: false });
    reg("greaterSecurity", { type: Boolean, default: true });
    reg("spiritAutomation", { type: Boolean, default: true });
    reg("spiritActionPrompt", { type: Boolean, default: true });
    reg("allReactions", { type: Boolean, default: true });
    reg("reactionsCombatOnly", { type: Boolean, default: true });
}

function registerWrapper() {
    const target = "CONFIG.Actor.documentClass.prototype.applyDamage";
    // One wrapper for the whole module: the general reaction check (reactions.js) goes around the Shield Block logic
    const outer = game.modules.get(MOD)?.reactionDamageWrapper;
    const combined = outer
        ? function (wrapped, params) {
              return outer.call(this, (p) => applyDamageWrapper.call(this, wrapped, p), params);
          }
        : applyDamageWrapper;
    if (globalThis.libWrapper) {
        libWrapper.register(MOD, target, combined, "WRAPPER");
        return;
    }
    const proto = CONFIG.Actor.documentClass.prototype;
    const original = proto.applyDamage;
    proto.applyDamage = function (params) {
        return combined.call(this, (p) => original.call(this, p), params);
    };
    warn("libWrapper not active: using a direct patch of applyDamage.");
}

function selectedActors() {
    const actors = (canvas?.tokens?.controlled ?? []).map((tok) => tok.actor).filter(Boolean);
    if (!actors.length) ui.notifications.warn(t("Notify.NoTokens"));
    return actors;
}

const api = {
    /** Mark a reaction as spent (pool: "general", "quick-shield-block" or "reaction-time") */
    markReactionUsed: (actor, pool = "general", what = "a reaction") => markReactionUsed(actor, pool, what),
    resetReactions: (actor) => resetReactions(actor),
    isReactionAvailable: (actor, kind = "shield-block") => !!availablePool(actor, kind),
    /** The pool a reaction (by slug) would come from now, or null if none is left: "general" for most */
    reactionPool: (actor, slug) => availablePool(actor, POOL_ORDER[slug] ? slug : "general"),
    /** Toggle the general reaction for the selected tokens (handy as a macro) */
    async toggleReaction() {
        for (const actor of selectedActors()) {
            if (!combatFor(actor)) continue;
            const { used } = reactionState(actor);
            if (Object.values(used).some(Boolean)) {
                await resetReactions(actor);
                ui.notifications.info(t("Notify.Reset", { actor: actor.name }));
            } else {
                await markReactionUsed(actor, "general", "a reaction");
                ui.notifications.info(t("Notify.Marked", { actor: actor.name }));
            }
        }
    },
};

Hooks.once("init", () => {
    registerSettings();
    globalThis.NurochSettingsWindow?.install({
        module: MOD,
        title: `${MOD}.SettingsWindow.title`,
        restricted: true,
        categories: [
            { id: "prompts", label: `${MOD}.SettingsWindow.Cat.prompts`, keys: ["promptTimeout", "gmFallback", "npcPrompts", "showNumbers", "allReactions", "reactionsCombatOnly"] },
            { id: "tracking", label: `${MOD}.SettingsWindow.Cat.tracking`, keys: ["trackReactions", "reactionEffect", "countSheetReactions", "readiedLost", "protectiveScreen"] },
            { id: "shields", label: `${MOD}.SettingsWindow.Cat.shields`, keys: ["reactiveShield", "shieldWarden", "greaterSecurity", "spiritAutomation", "spiritActionPrompt", "anyDamageType"] },
            { id: "classes", label: `${MOD}.SettingsWindow.Cat.classes`, match: /Reactions$/ },
            { id: "luck", label: `${MOD}.SettingsWindow.Cat.luck`, keys: ["thatsMyNumber"] },
        ],
    });
    CONFIG.queries ??= {};
    CONFIG.queries[Q_PROMPT] = handlePromptQuery;
    CONFIG.queries[Q_GM] = handleGMQuery;
});

Hooks.once("setup", () => {
    if (game.system.id !== "pf2e") return;
    registerWrapper();
    trackChatClicks();
    const module = game.modules.get(MOD);
    if (module) module.api = api;
});

Hooks.on("createChatMessage", (message, _options, userId) => {
    if (game.system.id !== "pf2e") return;
    onCreateChatMessage(message);
    onReactionCard(message).catch((err) => warn(err));
    onCastShieldsOfTheSpirit(message).catch((err) => warn(err));
    promptSpiritActions(message, userId).catch((err) => warn(err));
    onAttackAgainstSpiritShield(message).catch((err) => warn(err));
});

Hooks.on("updateChatMessage", (message, changes) => {
    if (game.system.id === "pf2e") onSpiritChoice(message, changes).catch((err) => warn(err));
});

Hooks.on("preCreateChatMessage", (...args) => {
    if (game.system.id === "pf2e") onPreCreateSpiritMessage(...args);
});

// Greater Security: the ally's AC follows the champion's raised shield (runs on every client, no database writes)
for (const hook of ["createItem", "deleteItem", "updateItem"]) {
    Hooks.on(hook, (item) => {
        if (game.system.id === "pf2e") onChampionItemChange(item);
    });
}

/**
 * A reaction used from the sheet (its card is posted) counts too. The GM marks it, unless one of this module's prompts
 * marked a reaction for that creature a moment ago (its own card follows that).
 */
async function onReactionCard(message) {
    if (!game.users.activeGM?.isSelf || !setting("trackReactions") || setting("countSheetReactions") === false) return;
    if (message.flags?.pf2e?.context?.type || message.flags?.[MOD]) return;
    const item = message.item;
    const actor = message.actor ?? item?.actor;
    if (!item || !actor || item.system?.actionType?.value !== "reaction" || !combatFor(actor)) return;
    const stored = actor.getFlag(MOD, "reactions");
    if (stored?.at && Date.now() - stored.at < 6000) return;
    const slug = item.slug ?? item.system?.slug ?? "";
    const kind = POOL_ORDER[slug] ? slug : "general";
    const pool = availablePool(actor, kind);
    if (!pool) {
        await ChatMessage.create({ content: `<p>${esc(t("Tracking.AlreadyUsed", { name: actor.name, what: item.name }))}</p>`, whisper: game.users.filter((u) => u.isGM).map((u) => u.id), flags: { [MOD]: { note: true } } }).catch(() => {});
        return;
    }
    await markReactionUsed(actor, pool, item.name);
}

// Reactions come back at the start of the creature's turn
Hooks.on("pf2e.startTurn", (combatant) => {
    if (!game.users.activeGM?.isSelf) return;
    const actor = combatant?.actor;
    if (actor) resetReactions(actor).catch((err) => warn(err));
});

Hooks.on("deleteCombat", (combat) => {
    if (!game.users.activeGM?.isSelf) return;
    for (const combatant of combat.combatants) {
        if (combatant.actor) resetReactions(combatant.actor).catch((err) => warn(err));
    }
});

// Deleting a "Reaction Used" effect gives the reaction back
Hooks.on("deleteItem", (item, options, userId) => {
    if (userId !== game.user.id || options?.[MOD]?.internal) return;
    const pool = item.flags?.[MOD]?.pool;
    const actor = item.parent;
    if (!pool || !actor?.isOwner) return;
    const state = reactionState(actor);
    if (!state.combatId || !state.used[pool]) return;
    state.used[pool] = false;
    actor.setFlag(MOD, "reactions", state).catch((err) => warn(err));
});
