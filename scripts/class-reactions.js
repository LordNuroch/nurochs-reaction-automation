/**
 * Class reactions, moved here from PF2e Nuroch's Class Automation. They need that module: its API supplies the
 * class mechanics (thralls, kinetic auras, areas, saves, healing) and the places to hook in; this file decides when
 * a reaction is offered, asks, spends the reaction and carries it out.
 *
 * Kineticist (after you take damage): Deflecting Wave, Consume Power, Calcifying Sand, Volcanic Escape.
 * Necromancer: Inevitable Return (and Endless Return), Body Shield, Bone Burst, Blood Pool, Final Spite, Poison Drinker.
 */
(() => {
    const MOD = "pf2e-shield-block-prompt";
    const CLASS = "pf2e-nuroch-class-automation";
    const SPELL_MOD = "pf2e-spell-auto-apply";
    const ENGINE = "nurochs-general-automations";
    const PHYSICAL = ["bludgeoning", "piercing", "slashing", "bleed"];
    const CONSUME_POWER_EFFECT = "Compendium.pf2e.feat-effects.Item.m5kXngVAHiprZea1";

    const t = (key, data) => (data ? game.i18n.format(`${MOD}.${key}`, data) : game.i18n.localize(`${MOD}.${key}`));
    const warn = (...args) => console.warn(`${MOD} |`, ...args);
    const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const isActiveGM = () => !!game.users?.activeGM?.isSelf;
    const setting = (key) => {
        try {
            return game.settings.get(MOD, key);
        } catch {
            return true;
        }
    };
    const classApi = () => {
        const mod = game.modules.get(CLASS);
        return mod?.active ? mod.api ?? null : null;
    };
    const ownApi = () => game.modules.get(MOD)?.api ?? null;
    const enabled = () => setting("enabled") !== false && !!classApi()?.enabled?.();
    const kinOn = () => enabled() && setting("kineticistReactions") !== false;
    const necOn = () => enabled() && setting("necromancerReactions") !== false && classApi()?.setting?.("necThralls") !== false;

    function reactionAvailable(actor) {
        const api = ownApi();
        return api?.isReactionAvailable ? !!api.isReactionAvailable(actor, "general") : true;
    }
    async function spendReaction(actor, what) {
        const api = ownApi();
        if (api?.markReactionUsed) await Promise.resolve(api.markReactionUsed(actor, "general", what)).catch(() => {});
    }
    const featOf = (actor, slug) => (actor?.itemTypes?.feat ?? []).find((f) => classApi().kit.slugOf(f) === slug) ?? null;
    const tokenOfActor = (actor) => actor?.token ?? actor?.getActiveTokens?.(false, true)?.[0] ?? null;
    const gridSizeOf = (scene) => canvas?.grid?.size ?? scene?.grid?.size ?? 100;
    const centerOf = (doc) => {
        const size = gridSizeOf(doc?.parent);
        return { x: doc.x + ((doc.width ?? 1) * size) / 2, y: doc.y + ((doc.height ?? 1) * size) / 2 };
    };

    /* -------------------------------------------- */
    /*  Kineticist: after taking damage             */
    /* -------------------------------------------- */

    async function kineticistAfterDamage({ actor, token, damage, params, lost }) {
        if (!kinOn() || !(lost > 0) || !actor?.isOfType?.("character")) return;
        if (!reactionAvailable(actor)) return;
        const K = classApi().kit;
        const attacker = K.attackerFrom(params);
        const inst = K.instancesOf(damage);
        const level = actor.level ?? 1;
        const enemy = attacker.actor ? K.isEnemyOf(actor, attacker.actor) : (params?.rollOptions?.has?.("origin:enemy") ?? true);
        const options = [];

        const wave = featOf(actor, "deflecting-wave");
        if (wave && enemy && !actor.hasCondition?.("off-guard")) {
            const best = inst
                .filter((i) => ["acid", "bludgeoning", "fire", "slashing"].includes(i.type) && i.total > 0)
                .map((i) => ({ ...i, value: ["acid", "fire"].includes(i.type) ? level * 2 : level }))
                .map((i) => ({ ...i, prevented: Math.min(i.total, i.value) }))
                .sort((a, b) => b.prevented - a.prevented)[0];
            if (best) options.push({ feat: wave, prevented: best.prevented, label: t("ClassReactions.Wave", { type: best.type, value: best.value }) });
        }
        const consume = featOf(actor, "consume-power");
        if (consume) {
            const best = inst
                .filter((i) => ["acid", "electricity", "fire", "sonic"].includes(i.type) && i.total > 0)
                .map((i) => ({ ...i, prevented: Math.min(i.total, level) }))
                .sort((a, b) => b.prevented - a.prevented)[0];
            if (best) options.push({ feat: consume, prevented: best.prevented, label: t("ClassReactions.Consume", { type: best.type, value: level }), consume: true });
        }
        const sand = featOf(actor, "calcifying-sand");
        if (sand && attacker.closeMelee && attacker.actor && enemy) {
            const physical = inst.filter((i) => PHYSICAL.includes(i.type)).reduce((a, i) => a + i.total, 0);
            options.push({ feat: sand, prevented: Math.min(physical, level), label: t("ClassReactions.Sand", { value: level }), card: true, target: attacker.actor });
        }
        const escape = featOf(actor, "volcanic-escape");
        if (escape && attacker.actor && enemy && K.auraActive(actor)) {
            const radius = Number(actor.flags?.system?.kineticist?.auraRadius) || 10;
            const attackerToken = K.tokenOf(attacker.actor);
            if (attackerToken && token && K.distanceBetween(token, attackerToken) <= radius) {
                options.push({ feat: escape, prevented: 0, label: t("ClassReactions.Escape"), card: true, target: attacker.actor });
            }
        }
        if (!options.length) return;

        const answer = await K.askOwner(actor, {
            kind: "choose",
            title: t("ClassReactions.Title"),
            content: t("ClassReactions.Content", { name: esc(actor.name), damage: lost }),
            options: options.map((o, i) => ({ label: o.label, value: i })),
        }, 30_000);
        if (answer === null || answer === undefined) return;
        const pick = options[answer];
        if (!pick) return;
        await spendReaction(actor, pick.feat.name);
        const refund = Math.min(pick.prevented, lost);
        if (refund > 0) {
            await K.asGM({ action: "heal", token: token.uuid, amount: refund });
            await K.postNote(t("ClassReactions.Refund", { name: esc(actor.name), feat: esc(pick.feat.name), amount: refund }), { actor });
        }
        if (pick.consume && refund > 0) await K.asGM({ action: "effect", actor: actor.uuid, uuid: CONSUME_POWER_EFFECT });
        if (pick.card) {
            const targetToken = K.tokenOf(pick.target);
            await K.askOwner(actor, { kind: "useCard", item: pick.feat.uuid, targets: targetToken ? [targetToken.uuid] : [] });
        }
    }

    /* -------------------------------------------- */
    /*  Necromancer: Inevitable Return              */
    /* -------------------------------------------- */

    const SIZES_OK = ["sm", "med"];

    function necromancersOn(scene) {
        const K = classApi().kit;
        const seen = new Set();
        const out = [];
        for (const tok of scene?.tokens ?? []) {
            const actor = tok.actor;
            if (!actor || seen.has(actor.id) || actor.type !== "character") continue;
            seen.add(actor.id);
            if ((actor.itemTypes?.action ?? []).some((a) => ["command-a-thrall", "inevitable-return"].includes(K.slugOf(a)))) out.push(actor);
        }
        return out;
    }

    /** Endless Return gives one extra Inevitable Return a round that doesn't use the reaction */
    function inevitableReturnLeft(caster) {
        const K = classApi().kit;
        const state = caster.getFlag?.(CLASS, "inevitableReturn") ?? {};
        const round = K.roundKey();
        if (!round) return true;
        const used = state.round === round ? state.used ?? 0 : 0;
        const endless = K.hasFeat(caster, "endless-return");
        if (used >= (endless ? 2 : 1)) return false;
        const extraLeft = endless && used === 0;
        return extraLeft || reactionAvailable(caster);
    }

    async function useInevitableReturn(caster) {
        const K = classApi().kit;
        const round = K.roundKey();
        const state = caster.getFlag?.(CLASS, "inevitableReturn") ?? {};
        const used = state.round === round ? state.used ?? 0 : 0;
        await caster.setFlag?.(CLASS, "inevitableReturn", { round, used: used + 1 });
        const extra = K.hasFeat(caster, "endless-return") && used === 0;
        if (!extra) await spendReaction(caster, t("ClassReactions.InevitableReturn"));
    }

    async function inevitableReturnOnDeath({ actor, token }) {
        if (!necOn() || !isActiveGM() || actor?.type !== "npc") return;
        const K = classApi().kit;
        const size = actor.system?.traits?.size?.value ?? actor.size;
        if (!SIZES_OK.includes(size)) return;
        for (const caster of necromancersOn(token.parent)) {
            if (!(caster.itemTypes?.action ?? []).some((a) => K.slugOf(a) === "inevitable-return")) continue;
            if (!K.isEnemyOf(caster, actor)) continue;
            const casterToken = tokenOfActor(caster);
            if (!casterToken || K.feetApart(casterToken, token) > 30) continue;
            if (!inevitableReturnLeft(caster)) continue;
            const yes = await K.askOwner(caster, {
                kind: "confirm",
                title: t("ClassReactions.InevitableReturn"),
                content: t("ClassReactions.InevitableAsk", { target: esc(token.name) }),
            }, 30_000);
            if (!yes) continue;
            await useInevitableReturn(caster);
            await K.createThrallsAt(caster, [{ x: token.x, y: token.y }], { size, sourceName: t("ClassReactions.InevitableReturn") });
            break;
        }
    }

    /** Used from the sheet: place the thrall yourself */
    async function inevitableReturnUsed(caster, token) {
        if (!necOn()) return;
        const K = classApi().kit;
        const art = await K.thrallArt(K.grimFascinationOf(caster));
        const points = await K.placeThralls({ count: 1, img: art.token, casterToken: token, range: 30, allowOccupied: true });
        if (points.length) await K.createThrallsAt(caster, points, { sourceName: t("ClassReactions.InevitableReturn"), art });
    }

    /* -------------------------------------------- */
    /*  Necromancer: Body Shield                    */
    /* -------------------------------------------- */

    /** Used from the sheet: the adjacent thrall that took the hit is destroyed */
    async function bodyShieldUsed(caster, token) {
        if (!necOn()) return;
        const K = classApi().kit;
        const thrall = await K.pickThrall(caster, { near: token, range: 5 });
        if (thrall) await K.destroyThrall(thrall, "caster");
    }

    /* -------------------------------------------- */
    /*  Necromancer: Bone Burst                     */
    /* -------------------------------------------- */

    const boneBurstAsked = new Map();

    /** Thralls of a necromancer with Bone Burst adjacent to this creature, with the caster within 30 feet */
    function boneBurstChances(creatureDoc, at = null) {
        const K = classApi().kit;
        const scene = creatureDoc.parent;
        const where = at ? { ...creatureDoc, x: at.x, y: at.y, width: creatureDoc.width, height: creatureDoc.height, parent: scene } : creatureDoc;
        const out = [];
        for (const tok of scene?.tokens ?? []) {
            const info = K.thrallInfoOf(tok);
            if (!info) continue;
            const caster = fromUuidSync(info.caster);
            if (!caster || !K.hasFeat(caster, "bone-burst") || !K.isEnemyOf(caster, creatureDoc.actor)) continue;
            const casterToken = tokenOfActor(caster);
            if (!casterToken || K.feetApart(casterToken, tok) > 30) continue;
            if (K.feetApart(tok, where) > 5) continue;
            out.push({ caster, thrall: tok });
        }
        return out;
    }

    async function offerBoneBurst(creatureDoc, at = null) {
        const K = classApi().kit;
        const done = new Set();
        for (const { caster, thrall } of boneBurstChances(creatureDoc, at)) {
            if (done.has(caster.id)) continue;
            const key = `${caster.id}:${K.roundKey() ?? Math.floor(Date.now() / 6000)}`;
            if (boneBurstAsked.get(caster.id) === key) continue;
            if (!reactionAvailable(caster)) continue;
            done.add(caster.id);
            const yes = await K.askOwner(caster, { kind: "confirm", title: t("ClassReactions.BoneBurst"), content: t("ClassReactions.BoneBurstAsk", { target: esc(creatureDoc.name) }) }, 30_000);
            if (!yes) continue;
            boneBurstAsked.set(caster.id, key);
            await spendReaction(caster, t("ClassReactions.BoneBurst"));
            await K.destroyThrall(thrall, "caster");
            const level = Number(caster.level ?? 1);
            const dice = level >= 18 ? 4 : level >= 12 ? 3 : 2;
            const degree = await K.rollSave(creatureDoc, "reflex", K.casterSpellStats(caster).dc, ["area-effect", "damaging-effect"]);
            const mult = [2, 1, 0.5, 0][degree ?? 1];
            if (mult > 0) await K.rollAndApply(`${dice}d10[piercing]`, creatureDoc, { origin: caster, flavor: t("ClassReactions.BoneBurstFlavor", { result: K.degreeName(degree) }), mult });
        }
    }

    /** GM: a creature that started next to a thrall moves away */
    async function boneBurstOnMove({ doc, fromPos }) {
        if (!necOn() || !fromPos || !doc?.actor) return;
        if (classApi().kit.thrallInfoOf(doc)) return;
        await offerBoneBurst(doc, fromPos);
    }

    /** GM: a ranged attack, or a manipulate action (a spell with the trait), next to a thrall */
    async function boneBurstOnMessage(message) {
        if (!necOn()) return;
        const K = classApi().kit;
        const ctx = message.flags?.pf2e?.context ?? {};
        const actor = message.actor;
        const token = message.token ?? tokenOfActor(actor);
        if (!token || !actor || K.thrallInfoOf(token)) return;
        const ranged = ctx.type === "attack-roll" && (ctx.options ?? []).some((o) => o === "item:ranged" || o === "ranged" || o.startsWith("item:range-increment"));
        const manipulate = K.isSpellCastMessage(message) && (K.spellOf(message)?.system?.traits?.value ?? []).includes("manipulate");
        if (ranged || manipulate) await offerBoneBurst(token);
    }

    /* -------------------------------------------- */
    /*  Necromancer: Blood Pool, Final Spite        */
    /* -------------------------------------------- */

    async function bloodPoolOnDeath({ actor, token }) {
        if (!necOn() || !isActiveGM() || actor?.type !== "npc") return;
        const K = classApi().kit;
        const scene = token.parent;
        const traits = actor.system?.traits?.value ?? [];
        const bloodless = ["construct", "undead", "elemental", "ooze", "plant"].some((tr) => (Array.isArray(traits) ? traits.includes(tr) : false));
        if (bloodless) return;
        for (const tok of scene?.tokens ?? []) {
            const caster = tok.actor;
            if (!caster || caster.type !== "character" || !K.hasFeat(caster, "blood-pool") || K.feetApart(tok, token) > 30) continue;
            if (!reactionAvailable(caster)) continue;
            const yes = await K.askOwner(caster, { kind: "confirm", title: t("ClassReactions.BloodPool"), content: t("ClassReactions.PoolCreate", { target: esc(token.name) }) }, 30_000);
            if (!yes) continue;
            await spendReaction(caster, t("ClassReactions.BloodPool"));
            const [spot] = K.freeSquaresAround(scene, centerOf(token), (gridSizeOf(scene) * (token.width ?? 1)) / 2, 1);
            if (!spot) continue;
            const size = gridSizeOf(scene);
            // Class Automation runs the pool itself (an ally stepping in can absorb it)
            await K.createNecroRegion(scene, {
                name: t("ClassReactions.BloodPool"),
                shape: { type: "rectangle", x: spot.x, y: spot.y, width: size, height: size, rotation: 0 },
                kind: "blood-pool",
                caster,
                seconds: 60,
                color: "#b0001a",
                extra: { amount: Number(caster.level ?? 1) },
            });
            break;
        }
    }

    /** The creature behind the most recent damage roll aimed at this actor */
    function lastAttackerOf(actor) {
        const recent = [...(game.messages?.contents ?? [])].slice(-15).reverse();
        for (const m of recent) {
            const ctx = m.flags?.pf2e?.context;
            if (ctx?.type !== "damage-roll") continue;
            const target = ctx.target?.actor ?? null;
            const targets = m.flags?.[ENGINE]?.targets ?? m.flags?.[SPELL_MOD]?.targets ?? [];
            const hit = target === actor.uuid || targets.some((u) => fromUuidSync(u)?.actor === actor);
            if (!hit) continue;
            const tok = m.token ?? tokenOfActor(m.actor);
            if (tok?.actor && tok.actor !== actor) return tok;
        }
        return null;
    }

    /** Final Spite (free action, once per 10 minutes): you or a living ally within 30 feet is reduced to 0 HP */
    async function finalSpiteOnDeath({ actor, token }) {
        if (!necOn() || !isActiveGM()) return;
        const K = classApi().kit;
        const scene = token.parent;
        const traits = actor.system?.traits?.value ?? [];
        const attacker = lastAttackerOf(actor);
        if (!attacker) return;
        for (const tok of scene?.tokens ?? []) {
            const caster = tok.actor;
            if (!caster || caster.type !== "character" || !K.hasFeat(caster, "final-spite")) continue;
            const ally = caster === actor || (!K.isEnemyOf(caster, actor) && K.feetApart(tok, token) <= 30 && !traits.includes?.("undead"));
            if (!ally || !K.isEnemyOf(caster, attacker.actor)) continue;
            const last = caster.getFlag?.(CLASS, "finalSpiteAt") ?? -Infinity;
            if ((game.time?.worldTime ?? 0) - last < 600) continue;
            const yes = await K.askOwner(caster, { kind: "confirm", title: t("ClassReactions.FinalSpite"), content: t("ClassReactions.FinalSpiteAsk", { target: esc(attacker.name), ally: esc(token.name) }) }, 30_000);
            if (!yes) continue;
            await caster.setFlag(CLASS, "finalSpiteAt", game.time?.worldTime ?? 0);
            let degree = await K.rollSave(attacker, "fortitude", K.casterSpellStats(caster).dc, ["damaging-effect"]);
            // killed (an NPC at 0 HP dies): one degree worse
            if (degree !== null && degree !== undefined && actor.type === "npc") degree = Math.max(0, degree - 1);
            const dice = [8, 4, 2, 0][degree ?? 1];
            if (dice) await K.rollAndApply(`${dice}d4[persistent,poison]`, attacker, { origin: caster, flavor: t("ClassReactions.FinalSpiteFlavor", { result: K.degreeName(degree) }) });
            break;
        }
    }

    /* -------------------------------------------- */
    /*  Necromancer: Poison Drinker                 */
    /* -------------------------------------------- */

    /** The roller's client: a critical success on a Fortitude save against a poison */
    async function poisonDrinker(message) {
        if (!necOn()) return;
        const K = classApi().kit;
        const ctx = message.flags?.pf2e?.context ?? {};
        const actor = message.actor;
        if (ctx.type !== "saving-throw" || ctx.outcome !== "criticalSuccess" || !K.hasFeat(actor, "poison-drinker")) return;
        if (!(ctx.domains ?? []).includes("fortitude") && message.flags?.pf2e?.modifierName !== "fortitude") return;
        if (!reactionAvailable(actor)) return;
        const options = ctx.options ?? [];
        const origin = message.flags?.pf2e?.origin;
        const item = origin?.uuid ? fromUuidSync(origin.uuid) : null;
        const poison = options.includes("item:trait:poison") || options.includes("origin:item:trait:poison") || (item?.system?.traits?.value ?? []).includes("poison");
        if (!poison) return;
        const amount = item?.type === "spell" ? 2 * Number(origin.castRank ?? item.rank ?? 1) : Number(item?.level ?? item?.system?.level?.value ?? 1);
        if (!(await K.confirmDialog({ title: t("ClassReactions.PoisonDrinker"), content: t("ClassReactions.PoisonAsk", { amount }) }))) return;
        await spendReaction(actor, t("ClassReactions.PoisonDrinker"));
        const healed = await K.heal(actor, amount);
        await K.postNote(t("ClassReactions.PoisonHealed", { caster: esc(actor.name), healed }), { actor });
    }

    /* -------------------------------------------- */
    /*  Wiring                                      */
    /* -------------------------------------------- */

    const reg = (key) =>
        game.settings.register(MOD, key, {
            name: `${MOD}.Settings.${key}.name`,
            hint: `${MOD}.Settings.${key}.hint`,
            scope: "world",
            config: true,
            type: Boolean,
            default: true,
        });

    Hooks.once("init", () => {
        reg("kineticistReactions");
        reg("necromancerReactions");
    });

    // Class Automation sets its API during init; hook in once it's there
    Hooks.once("setup", () => {
        const api = classApi();
        if (!api) return;
        const guard = (name, fn) => (...args) => Promise.resolve(fn(...args)).catch((err) => warn(name, err));
        api.afterDamageHandlers?.push(guard("Kineticist reaction", kineticistAfterDamage));
        api.deathHandlers?.push(guard("Inevitable Return", inevitableReturnOnDeath));
        api.deathHandlers?.push(guard("Blood Pool", bloodPoolOnDeath));
        api.deathHandlers?.push(guard("Final Spite", finalSpiteOnDeath));
        api.moveHandlers?.push(guard("Bone Burst", boneBurstOnMove));
        api.gmMessageHandlers?.push(guard("Bone Burst", boneBurstOnMessage));
        api.mineMessageHandlers?.push(guard("Poison Drinker", poisonDrinker));
        if (api.featUseHandlers) {
            api.featUseHandlers["inevitable-return"] = guard("Inevitable Return", inevitableReturnUsed);
            api.featUseHandlers["body-shield"] = guard("Body Shield", bodyShieldUsed);
        }
    });

    globalThis.NurochClassReactions = { kineticistAfterDamage, inevitableReturnOnDeath, bloodPoolOnDeath, finalSpiteOnDeath, boneBurstOnMove, boneBurstOnMessage, poisonDrinker };
})();
