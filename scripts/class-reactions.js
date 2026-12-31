/**
 * Class reactions, moved here from PF2e Nuroch's Class Automation. They need that module: its API supplies the
 * class mechanics (thralls, kinetic auras, areas, saves, healing) and the places to hook in; this file decides when
 * a reaction is offered, asks, spends the reaction and carries it out.
 *
 * Kineticist (after you take damage): Deflecting Wave, Consume Power, Calcifying Sand, Volcanic Escape.
 * Necromancer: Inevitable Return (and Endless Return), Body Shield, Bone Burst, Blood Pool, Final Spite, Poison Drinker,
 *   Desperate Revival.
 * Commander (when an attack is rolled): Defensive Swap, Standard-Bearer's Sacrifice.
 * Fighter: Cut From the Air, Think Twice, Dueling Riposte, Twin Riposte, Knight's Retaliation,
 *   Mirror Shield, Guardian's Deflection (attacks); Shield Wall; Reflecting Riposte (saves); Rock the Boat (prone).
 */
(() => {
    /** Ask a creature's player about a reaction, unless the GM switched reactions off for that character */
    const askReactor = (actor, ...args) => (globalThis.NurochAutomation?.on?.(actor, "reaction") === false ? Promise.resolve(null) : classApi().kit.askOwner(actor, ...args));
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
    const classOn = (cls) => classApi()?.classOn?.(cls) !== false;
    const kinOn = () => enabled() && classOn("kineticist") && setting("kineticistReactions") !== false;
    const necOn = () => enabled() && classOn("necromancer") && setting("necromancerReactions") !== false && classApi()?.setting?.("necThralls") !== false;

    function reactionAvailable(actor, slug = null) {
        const api = ownApi();
        if (slug && api?.reactionPool) return !!api.reactionPool(actor, slug);
        return api?.isReactionAvailable ? !!api.isReactionAvailable(actor, "general") : true;
    }
    async function spendReaction(actor, what, slug = null) {
        const api = ownApi();
        const pool = (slug && api?.reactionPool?.(actor, slug)) || "general";
        if (api?.markReactionUsed) await Promise.resolve(api.markReactionUsed(actor, pool, what)).catch(() => {});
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

        const answer = await askReactor(actor, {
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
            await askReactor(actor, { kind: "useCard", item: pick.feat.uuid, targets: targetToken ? [targetToken.uuid] : [] });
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
            const yes = await askReactor(caster, {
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
            const yes = await askReactor(caster, { kind: "confirm", title: t("ClassReactions.BoneBurst"), content: t("ClassReactions.BoneBurstAsk", { target: esc(creatureDoc.name) }) }, 30_000);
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
            const yes = await askReactor(caster, { kind: "confirm", title: t("ClassReactions.BloodPool"), content: t("ClassReactions.PoolCreate", { target: esc(token.name) }) }, 30_000);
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
            const yes = await askReactor(caster, { kind: "confirm", title: t("ClassReactions.FinalSpite"), content: t("ClassReactions.FinalSpiteAsk", { target: esc(attacker.name), ally: esc(token.name) }) }, 30_000);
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
    /*  Commander: Defensive Swap, Standard-Bearer's Sacrifice */
    /* -------------------------------------------- */

    const cmdOn = () => enabled() && classOn("commander") && setting("commanderReactions") !== false;
    const general = () => game.modules.get(ENGINE)?.api ?? null;
    const DEG = ["criticalFailure", "failure", "success", "criticalSuccess"];

    /** The degree an attack roll gets against another AC */
    function degreeAgainst(roll, ac) {
        const total = Number(roll?.total);
        if (!Number.isFinite(total) || !Number.isFinite(ac)) return null;
        let d = total >= ac + 10 ? 3 : total >= ac ? 2 : total <= ac - 10 ? 0 : 1;
        const die = roll.dice?.[0]?.total ?? roll.terms?.[0]?.total;
        if (die === 20) d = Math.min(3, d + 1);
        else if (die === 1) d = Math.max(0, d - 1);
        return DEG[d];
    }

    function classDcOf(actor) {
        try {
            return actor.getStatistic?.("commander")?.dc?.value ?? actor.getStatistic?.("class")?.dc?.value ?? actor.system?.attributes?.classDC?.value ?? null;
        } catch {
            return actor.system?.attributes?.classDC?.value ?? null;
        }
    }

    /** The attack now goes to another creature: the card says so, and its damage goes to them */
    async function retarget(message, to, { bonus = 0, why }) {
        const roll = message.rolls?.[0];
        const ac = Number(to.actor?.system?.attributes?.ac?.value) + bonus;
        const outcome = degreeAgainst(roll, ac);
        await message.update({ [`flags.${CLASS}.retarget`]: { to: to.uuid, outcome, at: Date.now() } }).catch(() => {});
        // Damage already rolled for this attack: its rows move to the new target
        const list = game.messages.contents;
        const start = list.indexOf(message);
        const attacker = message.actor;
        for (const m of list.slice(start + 1, start + 15)) {
            if (m.flags?.pf2e?.context?.type !== "damage-roll" || m.actor !== attacker) continue;
            await m.update({ [`flags.${ENGINE}.rowTargets`]: [to.uuid], [`flags.${CLASS}.retargetOutcome`]: outcome }).catch(() => {});
            if (outcome === "success" || outcome === "criticalSuccess") await general()?.damage?.autoApply?.(game.messages.get(m.id)).catch?.(() => {});
        }
        const label = outcome ? game.i18n.localize(`PF2E.Check.Result.Degree.Attack.${outcome}`) : "—";
        const name = to.playersCanSeeName === false ? t("ClassReactions.Unknown") : to.name;
        await classApi().kit.postNote(`<div class="nga-note-title">${esc(why)}</div><ul class="nga-lines"><li>${esc(t("ClassReactions.NewTarget", { name, total: roll?.total ?? "?", ac, result: label }))}</li></ul>`, { actor: attacker });
        return outcome;
    }

    function release(attacker) {
        general()?.classes?.release?.(attacker);
    }

    /** The GM: an attack roll. A commander nearby may swap places or draw the attack */
    async function commanderOnAttack(message) {
        if (!cmdOn() || !isActiveGM()) return;
        const ctx = message.flags?.pf2e?.context;
        if (ctx?.type !== "attack-roll" || !ctx.target?.token) return;
        const K = classApi().kit;
        const target = fromUuidSync(ctx.target.token);
        const attacker = message.actor;
        if (!target?.actor || !attacker) return;
        const scene = target.parent;
        const ranged = (ctx.options ?? []).includes("item:ranged") || (ctx.options ?? []).includes("ranged") || (ctx.domains ?? []).includes("ranged-attack-roll") || message.item?.isRanged;
        for (const tok of scene?.tokens ?? []) {
            const commander = tok.actor;
            if (!commander || commander === attacker || !K.isEnemyOf(commander, attacker) || !reactionAvailable(commander)) continue;
            const swap = K.hasFeat(commander, "defensive-swap");
            const sacrifice = K.hasFeat(commander, "standard-bearers-sacrifice") && ranged && commander !== target.actor && !K.isEnemyOf(commander, target.actor) && (K.bannerActive?.(commander) ?? true);
            if (!swap && !sacrifice) continue;
            // Defensive Swap: you or an adjacent willing ally is the target
            let partners = [];
            if (swap) {
                if (target.actor === commander) partners = scene.tokens.filter((o) => o !== tok && o.actor && !K.isEnemyOf(commander, o.actor) && K.distanceBetween(tok, o) <= 5);
                else if (!K.isEnemyOf(commander, target.actor) && K.distanceBetween(tok, target) <= 5) partners = [target];
            }
            if (!partners.length && !sacrifice) continue;
            general()?.classes?.hold?.(attacker, message.item, 90_000);
            const options = [];
            for (const p of partners) options.push({ label: target.actor === commander ? t("ClassReactions.SwapWith", { name: p.name }) : t("ClassReactions.SwapIn"), value: `swap:${p.uuid}` });
            if (sacrifice) options.push({ label: t("ClassReactions.Sacrifice"), value: "sacrifice" });
            const name = target.playersCanSeeName === false ? t("ClassReactions.Unknown") : target.name;
            const pick = await askReactor(commander, { kind: "choose", title: t("ClassReactions.CommanderTitle"), content: t("ClassReactions.CommanderAsk", { attacker: esc(attacker.name), target: esc(name) }), options }, 45_000).catch(() => null);
            if (!pick) {
                release(attacker);
                continue;
            }
            await spendReaction(commander, pick === "sacrifice" ? t("ClassReactions.Sacrifice") : t("ClassReactions.DefensiveSwap"));
            if (pick === "sacrifice") {
                const dc = classDcOf(commander);
                const degree = Number.isFinite(dc) ? await K.rollSave(tokenOfActor(attacker) ?? message.token, "will", dc) : null;
                release(attacker);
                if (degree === null || degree >= 2) {
                    await K.postNote(`<div class="nga-note-title">${esc(t("ClassReactions.Sacrifice"))}</div><ul class="nga-lines"><li>${esc(t("ClassReactions.SacrificeResisted", { name: attacker.name }))}</li></ul>`, { actor: commander });
                    return;
                }
                await retarget(message, tok, { bonus: degree === 0 ? 2 : 0, why: t("ClassReactions.Sacrifice") });
                return;
            }
            // The commander swaps with the ally; whichever of them wasn't the target becomes it
            const partner = fromUuidSync(pick.slice(5));
            const other = target.actor === commander ? partner : tok;
            if (other && partner) {
                const a = { x: tok.x, y: tok.y };
                const b = { x: partner.x, y: partner.y };
                await scene.updateEmbeddedDocuments("Token", [{ _id: tok.id, ...b }, { _id: partner.id, ...a }], { animate: false, teleport: true }).catch((err) => warn("Defensive Swap", err));
            }
            release(attacker);
            if (other) await retarget(message, other, { why: t("ClassReactions.DefensiveSwap") });
            return;
        }
    }



    /* -------------------------------------------- */
    /*  Necromancer: Desperate Revival              */
    /* -------------------------------------------- */

    const REVIVAL = "desperate-revival";
    const hpLeft = (actor) => (actor?.system?.attributes?.hp?.value ?? 0) + (actor?.system?.attributes?.hp?.temp ?? 0);

    /** The GM: a necromancer drops to 0 (dying or unconscious arrives). Offered once a day */
    async function desperateRevivalOnDown(item) {
        if (!necOn() || !isActiveGM() || item.type !== "condition" || !["dying", "unconscious"].includes(item.slug ?? item.system?.slug)) return;
        const me = item.parent;
        const feat = featOf(me, REVIVAL);
        if (!feat || (me.system?.attributes?.hp?.value ?? 1) > 0 || !reactionAvailable(me)) return;
        if ((feat.system?.frequency?.value ?? 1) <= 0) return;
        const key = `${me.uuid}|${game.time?.worldTime ?? 0}`;
        if (revivalAsked.has(key)) return;
        revivalAsked.add(key);
        const K = classApi().kit;
        const yes = await askReactor(me, { kind: "confirm", title: t("ClassReactions.DesperateRevival"), content: t("ClassReactions.RevivalAsk") }, 45_000);
        if (!yes) return;
        await spendReaction(me, t("ClassReactions.DesperateRevival"));
        if (feat.system?.frequency) await feat.update({ "system.frequency.value": Math.max(0, (feat.system.frequency.value ?? 1) - 1) }).catch(() => {});
        // Stay up at 1 Hit Point: no dying, no unconscious (and no wounded: you were never knocked out)
        const conditions = (me.itemTypes?.condition ?? []).filter((c) => ["dying", "unconscious"].includes(c.slug)).map((c) => c.id);
        if (conditions.length) await me.deleteEmbeddedDocuments("Item", conditions).catch(() => {});
        await me.update({ "system.attributes.hp.value": Math.max(1, me.system?.attributes?.hp?.value ?? 0) });
        // Everyone else within 60 feet saves against the spell DC, on the feat's card
        const myToken = tokenOfActor(me);
        const targets = (myToken?.parent?.tokens ?? []).filter((tk) => tk.actor && tk !== myToken && tk.actor !== me && !tk.actor.isOfType?.("loot", "party", "hazard", "vehicle") && K.distanceBetween(myToken, tk) <= 60);
        const dc = K.casterSpellStats?.(me)?.dc ?? null;
        if (!targets.length || !Number.isFinite(dc)) {
            await K.postNote(`<div class="nga-note-title">${esc(t("ClassReactions.DesperateRevival"))}</div><ul class="nga-lines"><li>${esc(t("ClassReactions.RevivalUp", { name: me.name }))}</li></ul>`, { actor: me });
            return;
        }
        const data = await feat.toMessage(undefined, { create: false }).catch(() => null);
        const source = data?.toObject?.() ?? data ?? { content: `<div class="pf2e chat-card item-card"><header class="card-header"><h3>${esc(feat.name)}</h3></header></div>`, speaker: ChatMessage.getSpeaker({ actor: me }) };
        foundry.utils.setProperty(source, `flags.${ENGINE}.saveRequests`, [{ statistic: "fortitude", basic: false, dc, itemUuid: feat.uuid }]);
        foundry.utils.setProperty(source, `flags.${ENGINE}.targets`, targets.map((tk) => tk.uuid));
        foundry.utils.setProperty(source, `flags.${MOD}.desperateRevival`, { actor: me.uuid });
        await ChatMessage.create(source);
    }
    const revivalAsked = new Set();

    /** The GM: every save is in, so the damage is dealt and the necromancer heals by what was dealt */
    async function desperateRevivalSaves(message) {
        const data = message.flags?.[MOD]?.desperateRevival;
        if (!data || data.done || !isActiveGM()) return;
        const engine = globalThis.NurochEngine;
        const tokens = (message.flags?.[ENGINE]?.targets ?? []).map((u) => fromUuidSync(u)).filter(Boolean);
        const saves = tokens.map((tok) => ({ tok, save: engine?.saveFor?.(message, tok) ?? null }));
        if (!saves.length || saves.some((x) => !(x.save?.outcome ?? x.save?.success))) return;
        await message.update({ [`flags.${MOD}.desperateRevival.done`]: true });
        const me = fromUuidSync(data.actor);
        const K = classApi().kit;
        let dealt = 0;
        const lines = [];
        for (const { tok, save } of saves) {
            const level = Math.max(0, tok.actor?.level ?? 0);
            const amount = { criticalSuccess: 0, success: Math.floor(level / 2), failure: level, criticalFailure: level * 2 }[save.outcome ?? save.success] ?? 0;
            const name = tok.playersCanSeeName === false ? t("ClassReactions.Unknown") : tok.name;
            if (!amount) {
                lines.push(t("ClassReactions.RevivalUnhurt", { name }));
                continue;
            }
            const before = hpLeft(tok.actor);
            await K.rollAndApply(`${amount}[void]`, tok, { item: fromUuidSync(message.flags?.[ENGINE]?.saveRequests?.[0]?.itemUuid), origin: me, originToken: tokenOfActor(me), flavor: t("ClassReactions.DesperateRevival") });
            const lost = Math.max(0, before - hpLeft(tok.actor));
            dealt += lost;
            lines.push(t("ClassReactions.RevivalHit", { name, n: lost }));
        }
        const cap = Math.floor((me?.system?.attributes?.hp?.max ?? 0) / 2);
        const healed = me ? await K.heal(me, Math.min(dealt, cap)) : 0;
        lines.push(t("ClassReactions.RevivalHealed", { name: me?.name ?? "", n: healed }));
        await K.postNote(`<div class="nga-note-title">${esc(t("ClassReactions.DesperateRevival"))}</div><ul class="nga-lines">${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`, { actor: me });
    }

    /* -------------------------------------------- */
    /*  Fighter                                     */
    /* -------------------------------------------- */

    const Q_FIGHTER = `${MOD}.fighterReact`;
    const ftrOn = () => enabled() && classOn("fighter") && setting("fighterReactions") !== false;
    const tools = () => globalThis.NurochReactionTools ?? {};
    const slugOfItem = (i) => i?.slug ?? classApi()?.kit?.slugOf?.(i) ?? String(i?.name ?? "").toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const hasEffect = (actor, re) => (actor?.itemTypes?.effect ?? []).some((e) => re.test(slugOfItem(e)) || re.test(e.name ?? ""));
    const shieldRaised = (actor) => !!actor?.attributes?.shield?.raised || !!actor?.system?.attributes?.shield?.raised || hasEffect(actor, /raise-a-shield|raised shield/i);
    const visibleName = (tok) => (tok?.playersCanSeeName === false ? t("ClassReactions.Unknown") : tok?.name ?? "");
    const DEGREE_NAMES = ["criticalFailure", "failure", "success", "criticalSuccess"];

    /** Whoever answers for this actor (its player, else the GM) */
    function answererFor(actor) {
        const fn = tools().responderFor;
        if (fn) return fn(actor);
        return game.users.find((u) => u.active && !u.isGM && actor.testUserPermission(u, "OWNER")) ?? game.users.activeGM;
    }

    /**
     * Ask the fighter's player; their screen also carries out what they pick (a Strike, a Disarm, an Athletics check).
     * Resolves to { pick, degree } or null.
     */
    async function askFighter(actor, data) {
        const user = answererFor(actor);
        if (!user) return null;
        if (user.isSelf) return fighterPrompt({ ...data, actor: actor.uuid });
        try {
            return await user.query(Q_FIGHTER, { ...data, actor: actor.uuid }, { timeout: 60_000 });
        } catch {
            return null;
        }
    }

    async function fighterPrompt(data) {
        const actor = fromUuidSync(data.actor);
        const target = data.target ? fromUuidSync(data.target) : null;
        if (!actor) return null;
        const DialogV2 = foundry.applications?.api?.DialogV2;
        const pick = await DialogV2?.wait({
            window: { title: data.title, icon: "fa-solid fa-bolt" },
            content: `<p>${esc(data.question)}</p>${data.hint ? `<p class="nga-muted">${esc(data.hint)}</p>` : ""}`,
            buttons: [...data.options.map((o, i) => ({ action: `o${i}`, label: o.label, default: i === 0, callback: () => o.value })), { action: "no", label: t("ClassReactions.NotNow"), callback: () => null }],
            rejectClose: false,
            modal: false,
        }).catch(() => null);
        if (!pick) return null;
        try {
            if (target?.object && pick !== "yes") target.object.setTarget(true, { releaseOthers: true, groupSelection: false });
        } catch {
            /* no map */
        }
        let degree = null;
        if (pick === "strike-melee" || pick === "strike-ranged") {
            await tools().strikeAt?.(actor, data.target, pick === "strike-melee" ? "melee" : "ranged");
        } else if (["disarm", "shove", "trip"].includes(pick)) {
            const action = game.pf2e?.actions?.get?.(pick);
            if (action?.use) await action.use({ actors: [actor] });
            else await game.pf2e?.actions?.[pick]?.({ actors: [actor] });
        } else if (pick === "athletics" && data.dc) {
            const roll = await actor.skills?.athletics?.roll?.({ dc: { value: data.dc }, extraRollOptions: ["rock-the-boat"] });
            degree = roll?.degreeOfSuccess ?? roll?.options?.degreeOfSuccess ?? null;
        } else if (pick === "raise-shield") {
            await (game.pf2e?.actions?.raiseAShield?.({ actors: [actor] }) ?? game.pf2e?.actions?.get?.("raise-a-shield")?.use?.({ actors: [actor] }));
        }
        return { pick, degree };
    }

    /** Would this AC bonus change the attack's result? */
    function changesResult(message, bonus) {
        const ctx = message.flags?.pf2e?.context;
        const roll = message.rolls?.[0];
        const dc = ctx?.dc?.value;
        if (!roll || typeof dc !== "number") return false;
        const die = (roll.dice ?? []).find((d) => d.faces === 20)?.total ?? roll.dice?.[0]?.total ?? null;
        const now = DEGREE_NAMES.indexOf(ctx.outcome);
        const degreeFor = tools().degreeFor ?? ((total, d, n) => {
            let x = total >= d + 10 ? 3 : total >= d ? 2 : total <= d - 10 ? 0 : 1;
            if (n === 20) x = Math.min(3, x + 1);
            else if (n === 1) x = Math.max(0, x - 1);
            return x;
        });
        return degreeFor(roll.total, dc + bonus, die) !== now;
    }

    async function adjust(message, bonus, why) {
        const fn = tools().adjustCheck;
        if (fn) return fn(message, { dcDelta: bonus, why });
        return false;
    }

    function heldWeapons(actor) {
        return (actor?.itemTypes?.weapon ?? []).filter((w) => (w.system?.equipped?.carryType ?? w.system?.equipped?.carry) === "held");
    }

    /** The GM: an attack roll. Fighter reactions that answer it */
    async function fighterOnAttack(message) {
        if (!ftrOn() || !isActiveGM()) return;
        const ctx = message.flags?.pf2e?.context;
        if (ctx?.type !== "attack-roll" || !ctx.target?.token) return;
        const K = classApi().kit;
        const target = fromUuidSync(ctx.target.token);
        const attacker = message.actor;
        const attackerToken = message.token ?? tokenOfActor(attacker);
        if (!target?.actor || !attacker) return;
        const options = ctx.options ?? [];
        const domains = ctx.domains ?? [];
        const spell = options.includes("item:type:spell") || domains.includes("spell-attack-roll") || message.item?.type === "spell";
        const melee = !spell && (options.includes("item:melee") || options.includes("melee") || domains.includes("melee-strike-attack-roll") || !!message.item?.isMelee);
        const ranged = !spell && !melee;
        const hit = ["success", "criticalSuccess"].includes(ctx.outcome);
        const reachOf = tools().reachOf ?? (() => 5);
        const scene = target.parent;

        // The target's own reactions
        const me = target.actor;
        if (K.isEnemyOf(me, attacker) && (reactionAvailable(me) || reactionAvailable(me, "dueling-riposte") || reactionAvailable(me, "twin-riposte"))) {
            const name = visibleName(attackerToken);
            const inReach = attackerToken && K.distanceBetween(target, attackerToken) <= reachOf(me);
            const choices = [];
            // Reactive Shield is asked by the Shield Block prompt (main.js), with its own pools
            if (featOf(me, "cut-from-the-air") && ranged && !me.hasCondition?.("off-guard") && changesResult(message, 4)) choices.push({ slug: "cut-from-the-air", bonus: 4, label: t("ClassReactions.CutFromTheAir") });
            if (featOf(me, "think-twice") && attacker.hasCondition?.("frightened") && changesResult(message, 4)) choices.push({ slug: "think-twice", bonus: 4, label: t("ClassReactions.ThinkTwice") });
            if (ctx.outcome === "criticalFailure" && melee && inReach) {
                if (featOf(me, "dueling-riposte") && hasEffect(me, /dueling-parry/)) choices.push({ slug: "dueling-riposte", options: ["strike-melee", "disarm"], label: t("ClassReactions.DuelingRiposte") });
                if (featOf(me, "twin-riposte") && hasEffect(me, /twin-parry/)) choices.push({ slug: "twin-riposte", options: ["strike-melee", "disarm"], label: t("ClassReactions.TwinRiposte") });
                if (featOf(me, "knights-retaliation") && (attacker.system?.traits?.value ?? []).includes("undead")) choices.push({ slug: "knights-retaliation", options: ["disarm", "shove", "trip"], label: t("ClassReactions.KnightsRetaliation") });
            }
            if (ctx.outcome === "criticalFailure" && spell && featOf(me, "mirror-shield") && shieldRaised(me)) choices.push({ slug: "mirror-shield", options: ["strike-ranged"], label: t("ClassReactions.MirrorShield") });
            for (const c of choices) {
                if (!reactionAvailable(me, c.slug)) continue;
                const opts = c.options ? c.options.map((o) => ({ label: t(`ClassReactions.Do.${o}`), value: o })) : [{ label: c.slug === "reactive-shield" ? t("ClassReactions.Do.raise-shield") : t("ClassReactions.Use"), value: c.slug === "reactive-shield" ? "raise-shield" : "yes" }];
                const question = c.bonus ? t("ClassReactions.AcQuestion", { attacker: name, bonus: c.bonus }) : t("ClassReactions.CounterQuestion", { attacker: name });
                const answer = await askFighter(me, { title: c.label, question, options: opts, target: attackerToken?.uuid ?? null });
                if (!answer) continue;
                await spendReaction(me, c.label, c.slug);
                if (c.bonus) await adjust(message, c.bonus, c.label);
                if (c.slug === "mirror-shield") await K.postNote(`<div class="nga-note-title">${esc(c.label)}</div><ul class="nga-lines"><li>${esc(t("ClassReactions.MirrorShieldNote", { name }))}</li></ul>`, { actor: me });
                return;
            }
        }

        // Guardian's Deflection: an ally in reach is hit, and +2 AC would change that
        if (!hit) return;
        for (const tok of scene?.tokens ?? []) {
            const guard = tok.actor;
            if (!guard || guard === me || guard === attacker || !featOf(guard, "guardians-deflection-fighter") || K.isEnemyOf(guard, me) || !K.isEnemyOf(guard, attacker)) continue;
            if (!reactionAvailable(guard) || K.distanceBetween(tok, target) > reachOf(guard)) continue;
            const held = heldWeapons(guard);
            if (held.length !== 1 || (held[0].system?.equipped?.handsHeld ?? 1) !== 1 || guard.heldShield || !changesResult(message, 2)) continue;
            const answer = await askFighter(guard, { title: t("ClassReactions.GuardiansDeflection"), question: t("ClassReactions.DeflectQuestion", { ally: visibleName(target), attacker: visibleName(attackerToken) }), options: [{ label: t("ClassReactions.Use"), value: "yes" }] });
            if (!answer) continue;
            await spendReaction(guard, t("ClassReactions.GuardiansDeflection"));
            await adjust(message, 2, t("ClassReactions.GuardiansDeflection"));
            return;
        }
    }

    /** Shield Wall: an adjacent ally Raises a Shield while yours is raised */
    async function shieldWall(message) {
        if (!ftrOn() || !isActiveGM()) return;
        const item = message.item;
        if (!item || slugOfItem(item) !== "raise-a-shield" || message.flags?.pf2e?.context?.type) return;
        const K = classApi().kit;
        const ally = message.actor;
        const allyToken = message.token ?? tokenOfActor(ally);
        if (!ally || !allyToken) return;
        for (const tok of allyToken.parent?.tokens ?? []) {
            const me = tok.actor;
            if (!me || me === ally || !featOf(me, "shield-wall") || K.isEnemyOf(me, ally) || !shieldRaised(me) || !reactionAvailable(me)) continue;
            if (K.distanceBetween(tok, allyToken) > 5) continue;
            const answer = await askFighter(me, { title: t("ClassReactions.ShieldWall"), question: t("ClassReactions.ShieldWallQuestion", { ally: allyToken.name }), options: [{ label: t("ClassReactions.Use"), value: "yes" }] });
            if (!answer) continue;
            await spendReaction(me, t("ClassReactions.ShieldWall"));
            const cover = await fromUuid("Compendium.pf2e.other-effects.Item.I9lfZUiCwMiGogVi").catch(() => null);
            if (cover) {
                for (const a of [me, ally]) {
                    const source = cover.toObject();
                    foundry.utils.setProperty(source, "flags.system.rulesSelections.cover", { bonus: 2, level: "standard" });
                    source.name = `${source.name} (${t("ClassReactions.ShieldWall")})`;
                    source.system.duration = { value: 1, unit: "rounds", expiry: "turn-start", sustained: false };
                    await a.createEmbeddedDocuments("Item", [source]).catch((err) => warn("Shield Wall", err));
                }
            }
            return;
        }
    }

    /** Reflecting Riposte: a critical success on a save against an opponent's spell */
    async function reflectingRiposte(message) {
        if (!ftrOn() || !isActiveGM()) return;
        const ctx = message.flags?.pf2e?.context;
        if (ctx?.type !== "saving-throw" || ctx.outcome !== "criticalSuccess") return;
        const me = message.actor;
        if (!featOf(me, "reflecting-riposte") || !reactionAvailable(me)) return;
        if (!shieldRaised(me) && !hasEffect(me, /dueling-parry|twin-parry/)) return;
        const options = ctx.options ?? [];
        if (!options.some((o) => o === "item:type:spell" || o.startsWith("origin:item:type:spell") || o === "origin:item:spell")) return;
        const answer = await askFighter(me, { title: t("ClassReactions.ReflectingRiposte"), question: t("ClassReactions.ReflectingQuestion"), options: [{ label: t("ClassReactions.Use"), value: "yes" }] });
        if (!answer) return;
        await spendReaction(me, t("ClassReactions.ReflectingRiposte"));
        await classApi().kit.postNote(`<div class="nga-note-title">${esc(t("ClassReactions.ReflectingRiposte"))}</div><ul class="nga-lines"><li>${esc(t("ClassReactions.ReflectingNote"))}</li></ul>`, { actor: me });
    }

    /** Rock the Boat: knocked prone by a creature within reach (the GM sees the condition arrive) */
    async function rockTheBoat(item) {
        if (!ftrOn() || !isActiveGM() || item.type !== "condition" || slugOfItem(item) !== "prone") return;
        const me = item.parent;
        if (!featOf(me, "rock-the-boat") || !reactionAvailable(me)) return;
        const K = classApi().kit;
        const myToken = tokenOfActor(me);
        // Who did it: the latest check or Strike against me in the last few seconds, by a creature within reach
        const recent = game.messages.contents.slice(-10).reverse().find((m) => {
            const ctx = m.flags?.pf2e?.context;
            if (!ctx || Date.now() - (m.timestamp ?? 0) > 15_000) return false;
            const tgt = ctx.target?.token ? fromUuidSync(ctx.target.token) : null;
            return tgt?.actor === me && m.actor && K.isEnemyOf(me, m.actor);
        });
        const culprit = recent?.token ?? tokenOfActor(recent?.actor);
        const reachOf = tools().reachOf ?? (() => 5);
        if (!culprit || !myToken || K.distanceBetween(myToken, culprit) > reachOf(me)) return;
        const dc = culprit.actor?.saves?.reflex?.dc?.value ?? culprit.actor?.system?.saves?.reflex?.dc ?? (10 + (culprit.actor?.system?.saves?.reflex?.value ?? 0));
        const answer = await askFighter(me, { title: t("ClassReactions.RockTheBoat"), question: t("ClassReactions.RockQuestion", { name: visibleName(culprit), dc }), options: [{ label: t("ClassReactions.Do.athletics"), value: "athletics" }], dc });
        if (!answer) return;
        await spendReaction(me, t("ClassReactions.RockTheBoat"));
        if (answer.degree >= 2) {
            await culprit.actor.toggleCondition?.("prone", { active: true }).catch?.(() => {});
            if (!culprit.actor.hasCondition?.("prone")) await culprit.actor.increaseCondition?.("prone").catch(() => {});
            await K.postNote(`<div class="nga-note-title">${esc(t("ClassReactions.RockTheBoat"))}</div><ul class="nga-lines"><li>${esc(t("ClassReactions.RockDone", { name: visibleName(culprit) }))}</li></ul>`, { actor: me });
        }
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
        reg("commanderReactions");
        reg("fighterReactions");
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

    Hooks.on("createChatMessage", (message) => {
        commanderOnAttack(message).catch((err) => warn("Commander reaction", err));
        fighterOnAttack(message).catch((err) => warn("Fighter reaction", err));
        shieldWall(message).catch((err) => warn("Shield Wall", err));
        reflectingRiposte(message).catch((err) => warn("Reflecting Riposte", err));
    });
    Hooks.on("createItem", (item) => {
        rockTheBoat(item).catch((err) => warn("Rock the Boat", err));
        desperateRevivalOnDown(item).catch((err) => warn("Desperate Revival", err));
    });
    Hooks.on("updateChatMessage", (message) => {
        desperateRevivalSaves(message).catch((err) => warn("Desperate Revival", err));
    });
    Hooks.once("init", () => {
        CONFIG.queries ??= {};
        CONFIG.queries[Q_FIGHTER] = (data) => fighterPrompt(data);
    });

    globalThis.NurochClassReactions = { commanderOnAttack, degreeAgainst, fighterOnAttack, shieldWall, reflectingRiposte, rockTheBoat, fighterPrompt, desperateRevivalOnDown, desperateRevivalSaves, kineticistAfterDamage, inevitableReturnOnDeath, bloodPoolOnDeath, finalSpiteOnDeath, boneBurstOnMove, boneBurstOnMessage, poisonDrinker };
})();
