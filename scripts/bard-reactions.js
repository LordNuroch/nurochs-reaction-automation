/**
 * Bard reactions (with PF2e Nuroch's Class Automation, its Bard switch on).
 *
 * After a save is rolled: Counter Performance (the better of Performance and the save), Double Take, Emotional Push,
 *   Just a Flesh Wound (basic saves).
 * Before saves are rolled: Inspiring Resilience, Educate Allies.
 * Attacks: Pirouette (+2 AC; Step on a miss, damage reduced on a hit), Just a Flesh Wound (critical hits).
 * Spells and checks: Accompany (an ally's spell paid for), Loremaster's Etude (Recall Knowledge rolled twice).
 * Damage: Reverberate, Resounding Finale, All in My Head.
 * Dying: Ode to Ouroboros. Turns: Ringmaster's Introduction.
 * Reflexive Courage is offered by the general prompter (reactions.js) when the anthem is on you.
 * Pack Performance is left to the table: nothing tells when a spell is disrupted or counteracted.
 */
(() => {
    const MOD = "pf2e-shield-block-prompt";
    const CLASS = "pf2e-nuroch-class-automation";
    const ENGINE = "nurochs-general-automations";
    const Q_BARD = `${MOD}.bardReact`;
    const OFF_GUARD = "Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg";
    const QUICKENED = "Compendium.pf2e.conditionitems.Item.nlCjDvLMf2EkV2dl";
    const FX = {
        inspiring: "Compendium.pf2e.feat-effects.Item.qM4bQfcwZ0EOS2M9",
        educate: "Compendium.pf2e.feat-effects.Item.WrWSieH9Acy6XuzV",
    };
    const DEG = ["criticalFailure", "failure", "success", "criticalSuccess"];

    const t = (key, data) => (data ? game.i18n.format(`${MOD}.Bard.${key}`, data) : game.i18n.localize(`${MOD}.Bard.${key}`));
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
    const classApi = () => (game.modules.get(CLASS)?.active ? game.modules.get(CLASS).api ?? null : null);
    const ownApi = () => game.modules.get(MOD)?.api ?? null;
    const engine = () => globalThis.NurochEngine ?? game.modules.get(ENGINE)?.api?.engine ?? null;
    const on = () => setting("enabled") !== false && !!classApi()?.enabled?.() && classApi()?.classOn?.("bard") !== false && setting("bardReactions") !== false;
    const K = () => classApi().kit;
    const slugOf = (i) => i?.slug ?? i?.system?.slug ?? K()?.slugOf?.(i) ?? String(i?.name ?? "").toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const featOf = (actor, slug) => (actor?.itemTypes?.feat ?? []).find((f) => slugOf(f) === slug) ?? null;
    const spellOf = (actor, slug) => (actor?.itemTypes?.spell ?? []).find((s) => slugOf(s) === slug) ?? null;
    const tokenOfActor = (actor) => actor?.token ?? actor?.getActiveTokens?.(false, true)?.[0] ?? null;
    const docOf = (tok) => tok?.document ?? tok ?? null;
    const feet = (a, b) => (a && b ? K().distanceBetween(docOf(a), docOf(b)) : Infinity);
    const visibleName = (tok) => (tok?.playersCanSeeName === false ? t("Unknown") : tok?.name ?? "");
    const focusOf = (actor) => actor?.system?.resources?.focus?.value ?? 0;
    const effectOf = (actor, re) => (actor?.itemTypes?.effect ?? []).find((e) => re.test(slugOf(e)) || re.test(e.name ?? ""));

    function reactionAvailable(actor) {
        const api = ownApi();
        return api?.isReactionAvailable ? !!api.isReactionAvailable(actor, "general") : true;
    }
    async function spend(actor, what) {
        const api = ownApi();
        if (api?.markReactionUsed) await Promise.resolve(api.markReactionUsed(actor, "general", what)).catch(() => {});
    }
    async function spendFocus(actor) {
        const v = focusOf(actor);
        if (v > 0) await actor.update({ "system.resources.focus.value": v - 1 }).catch(() => {});
    }
    async function usedOncePerDay(feat) {
        if (feat?.system?.frequency) await feat.update({ "system.frequency.value": Math.max(0, (feat.system.frequency.value ?? 1) - 1) }).catch(() => {});
    }
    const leftToday = (feat) => (feat?.system?.frequency ? (feat.system.frequency.value ?? 1) > 0 : true);
    const note = (title, lines, actor) => K().postNote(`<div class="nga-note-title">${esc(title)}</div><ul class="nga-lines">${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`, { actor });

    function degreeFor(total, dc, die) {
        let d = total >= dc + 10 ? 3 : total >= dc ? 2 : total <= dc - 10 ? 0 : 1;
        if (die === 20) d = Math.min(3, d + 1);
        else if (die === 1) d = Math.max(0, d - 1);
        return d;
    }

    /** Bards on the scene (with the given feat or focus spell) */
    function bards(scene, has) {
        return (scene?.tokens ?? []).filter((tk) => tk.actor && !tk.actor.isDead && !tk.actor.hasCondition?.("unconscious") && has(tk.actor));
    }

    /* -------------------------------------------- */
    /*  Asking the bard's player                    */
    /* -------------------------------------------- */

    function answererFor(actor) {
        const fn = globalThis.NurochReactionTools?.responderFor;
        if (fn) return fn(actor);
        return game.users.find((u) => u.active && !u.isGM && actor.testUserPermission(u, "OWNER")) ?? game.users.activeGM;
    }

    /** Ask; the player's screen rolls what's needed. Resolves to { pick, total, die, degree } or null */
    async function askBard(actor, data) {
        const user = answererFor(actor);
        if (!user) return null;
        if (user.isSelf) return bardPrompt({ ...data, actor: actor.uuid });
        try {
            return await user.query(Q_BARD, { ...data, actor: actor.uuid }, { timeout: 60_000 });
        } catch {
            return null;
        }
    }

    async function bardPrompt(data) {
        const actor = fromUuidSync(data.actor);
        if (!actor) return null;
        const DialogV2 = foundry.applications?.api?.DialogV2;
        const pick = await DialogV2?.wait({
            window: { title: data.title, icon: "fa-solid fa-music" },
            classes: ["pnca-prompt"],
            content: `<p>${esc(data.question)}</p>${data.hint ? `<p class="nga-muted">${esc(data.hint)}</p>` : ""}`,
            buttons: [...(data.options ?? [{ label: t("Use"), value: "yes" }]).map((o, i) => ({ action: `o${i}`, label: o.label, default: i === 0, callback: () => o.value })), { action: "no", label: t("NotNow"), callback: () => null }],
            rejectClose: false,
            modal: false,
        }).catch(() => null);
        if (!pick) return null;
        const out = { pick, total: null, die: null, degree: null };
        if (data.roll) {
            const stat = actor.skills?.[data.roll.skill] ?? actor.getStatistic?.(data.roll.skill);
            const roll = await stat?.roll?.({ dc: data.roll.dc ? { value: data.roll.dc } : undefined, extraRollOptions: data.roll.options ?? [], skipDialog: true, label: data.roll.label }).catch(() => null);
            if (roll) {
                out.total = roll.total;
                out.die = roll.dice?.[0]?.total ?? null;
                const d = typeof roll.degreeOfSuccess === "number" ? roll.degreeOfSuccess : roll.options?.degreeOfSuccess;
                out.degree = typeof d === "number" ? d : data.roll.dc ? degreeFor(roll.total, data.roll.dc, out.die) : null;
            }
        }
        return out;
    }

    /* -------------------------------------------- */
    /*  Saves: what the card is, who saved          */
    /* -------------------------------------------- */

    /** The traits of the effect a card asks saves against */
    function cardTraits(message) {
        const item = message.item ?? (message.flags?.[ENGINE]?.saveRequests?.[0]?.itemUuid ? fromUuidSync(message.flags[ENGINE].saveRequests[0].itemUuid) : null);
        const traits = new Set(item?.system?.traits?.value ?? []);
        for (const o of message.flags?.pf2e?.context?.options ?? []) {
            const m = String(o).match(/^(?:origin:)?item:trait:([a-z-]+)$/);
            if (m) traits.add(m[1]);
        }
        return { item, traits, isSpell: item?.type === "spell" };
    }
    const isBasic = (message) => (message.flags?.[ENGINE]?.saveRequests ?? []).some((r) => r.basic) || !!message.item?.system?.defense?.save?.basic;

    const asked = new Set();
    const once = (key) => {
        if (asked.has(key)) return false;
        asked.add(key);
        return true;
    };

    /** The GM: saves were stored on a card (General Automations' Saves list) */
    async function onCardUpdate(message, changes) {
        if (!on() || !isActiveGM()) return;
        const changed = changes?.flags?.[ENGINE]?.saves;
        if (changed) {
            const stored = message.flags?.[ENGINE]?.saves ?? {};
            for (const tokenId of Object.keys(changed)) {
                const entry = stored[tokenId];
                if (!entry?.success || entry.counterPerformance || entry.adjusted) continue;
                const tok = fromUuidSync(entry.token) ?? message.token?.parent?.tokens?.get?.(tokenId) ?? canvas?.scene?.tokens?.get?.(tokenId);
                if (!tok?.actor) continue;
                await afterSave({ message, tok, entry }).catch((err) => warn("Bard save reaction", err));
            }
        }
        if (changes?.flags?.[ENGINE]?.targets) await beforeSaves(message).catch((err) => warn("Bard save reaction", err));
    }

    async function onCardCreate(message) {
        if (!on() || !isActiveGM()) return;
        if (message.flags?.[ENGINE]?.targets?.length) await beforeSaves(message).catch((err) => warn("Bard save reaction", err));
    }

    /** A save came in for one creature */
    async function afterSave({ message, tok, entry }) {
        const { traits, isSpell, item } = cardTraits(message);
        const caster = message.actor ?? item?.actor ?? null;
        const outcome = entry.success;
        const scene = tok.parent ?? canvas?.scene;
        // Counter Performance already used on this card: later saves in its area take the better result
        const cp = message.flags?.[MOD]?.counterPerformance;
        if (cp) await applyCounter(message, tok, entry, cp);
        else if (traits.has("auditory") || traits.has("visual")) await counterPerformance(message, tok, entry, scene, traits);

        const me = tok.actor;
        // Double Take: you failed (not critically) against a visual effect
        const dt = featOf(me, "double-take");
        if (dt && outcome === "failure" && traits.has("visual") && reactionAvailable(me) && leftToday(dt) && once(`dt|${message.id}|${me.uuid}`)) {
            const a = await askBard(me, { title: dt.name, question: t("DoubleTakeAsk", { name: item?.name ?? "" }) });
            if (a) {
                await spend(me, dt.name);
                await usedOncePerDay(dt);
                await me.createEmbeddedDocuments("Item", [{ type: "effect", name: t("DoubleTakeEffect", { name: item?.name ?? "" }), img: dt.img, system: { description: { value: `<p>${esc(t("DoubleTakeText"))}</p>` }, duration: { value: 1, unit: "rounds", expiry: "turn-start", sustained: false }, tokenIcon: { show: true }, rules: [] }, flags: { [MOD]: { doubleTake: message.id } } }]).catch(() => {});
                await note(dt.name, [t("DoubleTakeNote", { name: me.name, effect: item?.name ?? "" })], me);
            }
        }
        // Emotional Push: an enemy failed its save against an emotion spell
        if (isSpell && traits.has("emotion") && ["failure", "criticalFailure"].includes(outcome)) {
            for (const btok of bards(scene, (a) => !!featOf(a, "emotional-push") && K().isEnemyOf(a, me))) {
                const bard = btok.actor;
                if (!reactionAvailable(bard) || !once(`ep|${message.id}|${me.uuid}|${bard.uuid}`)) continue;
                const feat = featOf(bard, "emotional-push");
                const a = await askBard(bard, { title: feat.name, question: t("PushAsk", { name: visibleName(tok) }) });
                if (!a) continue;
                await spend(bard, feat.name);
                await bard.createEmbeddedDocuments("Item", [{
                    type: "effect", name: t("PushEffect", { name: tok.name }), img: feat.img,
                    system: { description: { value: `<p>${esc(t("PushText"))}</p>` }, duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false }, tokenIcon: { show: true },
                        rules: [{ key: "TokenMark", slug: "pnsb-pushed", uuid: tok.uuid }, { key: "EphemeralEffect", affects: "target", selectors: ["attack-roll"], predicate: ["target:mark:pnsb-pushed"], uuid: OFF_GUARD }] },
                    flags: { [MOD]: { emotionalPush: tok.uuid } },
                }]).catch(() => {});
                await note(feat.name, [t("PushNote", { name: visibleName(tok), bard: bard.name })], bard);
                break;
            }
        }
        // Just a Flesh Wound: you critically failed a basic save against an enemy's spell or effect
        const jfw = featOf(me, "just-a-flesh-wound");
        if (jfw && outcome === "criticalFailure" && isBasic(message) && caster && K().isEnemyOf(me, caster) && reactionAvailable(me) && leftToday(jfw) && once(`jfw|${message.id}|${me.uuid}`)) {
            await fleshWound(me, jfw, caster, { message, tok, entry });
        }
    }

    /* -------------------------------------------- */
    /*  Counter Performance                         */
    /* -------------------------------------------- */

    async function counterPerformance(message, tok, entry, scene, traits) {
        if (["criticalSuccess"].includes(entry.success)) return;
        for (const btok of bards(scene, (a) => !!spellOf(a, "counter-performance") && focusOf(a) > 0)) {
            const bard = btok.actor;
            if (bard !== tok.actor && (K().isEnemyOf(bard, tok.actor) || feet(btok, tok) > 60)) continue;
            if (!reactionAvailable(bard) || !once(`cp|${message.id}|${bard.uuid}`)) continue;
            const spell = spellOf(bard, "counter-performance");
            const kind = traits.has("auditory") ? "auditory" : "visual";
            const a = await askBard(bard, {
                title: spell.name,
                question: t("CounterAsk", { name: tok.name, outcome: game.i18n.localize(`PF2E.Check.Result.Degree.Check.${entry.success}`), kind: t(`Kind.${kind}`) }),
                hint: t("CounterHint"),
                options: [{ label: t("CounterRoll"), value: "yes" }],
                roll: { skill: "performance", options: ["action:counter-performance", kind, "fortune", "mental"], label: spell.name },
            });
            if (!a || !Number.isFinite(a.total)) return;
            await spend(bard, spell.name);
            await spendFocus(bard);
            const cp = { bard: bard.uuid, token: btok.uuid, total: a.total, die: a.die };
            await message.update({ [`flags.${MOD}.counterPerformance`]: cp });
            // Everyone in the area who has already saved takes the better result
            const stored = message.flags?.[ENGINE]?.saves ?? {};
            for (const [id, e] of Object.entries(stored)) {
                const other = fromUuidSync(e.token) ?? scene?.tokens?.get?.(id);
                if (other?.actor && e.success) await applyCounter(message, other, e, cp);
            }
            await note(spell.name, [t("CounterNote", { name: bard.name, total: a.total })], bard);
            return;
        }
    }

    async function applyCounter(message, tok, entry, cp) {
        const bard = fromUuidSync(cp.bard);
        const btok = fromUuidSync(cp.token) ?? tokenOfActor(bard);
        if (!bard || !tok?.actor) return;
        if (tok.actor !== bard && (K().isEnemyOf(bard, tok.actor) || feet(btok, tok) > 60)) return;
        if (!Number.isFinite(entry.dc) || !Number.isFinite(cp.total) || cp.total <= (entry.value ?? -Infinity)) return;
        const better = DEG[degreeFor(cp.total, entry.dc, cp.die)];
        if (DEG.indexOf(better) <= DEG.indexOf(entry.success)) return;
        const eng = engine();
        if (!eng?.writeTargetHelperSave) return;
        await eng.writeTargetHelperSave(message, null, tok.id, { ...entry, value: cp.total, success: better, adjusted: true, counterPerformance: true, adjustedFrom: entry.adjustedFrom ?? { value: entry.value, success: entry.success } }, null, { replace: true });
    }

    /* -------------------------------------------- */
    /*  Before the saves: Inspiring Resilience, Educate Allies */
    /* -------------------------------------------- */

    async function beforeSaves(message) {
        const targets = (message.flags?.[ENGINE]?.targets ?? []).map((u) => fromUuidSync(u)).filter((tk) => tk?.actor);
        if (!targets.length) return;
        const { traits, item } = cardTraits(message);
        const stored = message.flags?.[ENGINE]?.saves ?? {};
        const scene = targets[0].parent ?? canvas?.scene;
        // Inspiring Resilience: you and at least one other are targeted by an emotion, fear or mental effect, before your save
        if (["emotion", "fear", "mental"].some((x) => traits.has(x))) {
            for (const btok of bards(scene, (a) => !!featOf(a, "inspiring-resilience"))) {
                const bard = btok.actor;
                const me = targets.find((tk) => tk.actor === bard);
                if (!me || stored[me.id]?.success || targets.length < 2 || !reactionAvailable(bard) || !once(`ir|${message.id}|${bard.uuid}`)) continue;
                const feat = featOf(bard, "inspiring-resilience");
                const a = await askBard(bard, { title: feat.name, question: t("ResilienceAsk", { name: item?.name ?? "" }) });
                if (!a) continue;
                await spend(bard, feat.name);
                const allies = (scene?.tokens ?? []).filter((tk) => tk.actor && tk.actor !== bard && !K().isEnemyOf(bard, tk.actor) && feet(btok, tk) <= 30);
                for (const tk of allies) await K().addEffectFromUuid(tk.actor, FX.inspiring, { origin: bard, originToken: btok, token: tk }).catch(() => {});
                await note(feat.name, [t("ResilienceNote", { names: allies.map((x) => x.name).join(", ") || t("NoOne") })], bard);
            }
        }
        // Educate Allies: an ally benefiting from your composition is subject to an auditory, illusion, linguistic, sonic or visual effect
        if (["auditory", "illusion", "linguistic", "sonic", "visual"].some((x) => traits.has(x))) {
            for (const btok of bards(scene, (a) => !!featOf(a, "educate-allies"))) {
                const bard = btok.actor;
                const benefiting = (scene?.tokens ?? []).filter((tk) => tk.actor && !K().isEnemyOf(bard, tk.actor) && compositionFrom(tk.actor, bard));
                if (!benefiting.some((tk) => targets.includes(tk) && tk.actor !== bard) || !reactionAvailable(bard) || !once(`ea|${message.id}|${bard.uuid}`)) continue;
                const feat = featOf(bard, "educate-allies");
                const a = await askBard(bard, { title: feat.name, question: t("EducateAsk", { name: item?.name ?? "" }) });
                if (!a) continue;
                await spend(bard, feat.name);
                for (const tk of [...new Set([btok, ...benefiting])]) await K().addEffectFromUuid(tk.actor, FX.educate, { origin: bard, originToken: btok, token: tk }).catch(() => {});
                await note(feat.name, [t("EducateNote", { names: benefiting.map((x) => x.name).join(", ") })], bard);
            }
        }
    }

    /** A composition effect on this creature from this bard */
    function compositionFrom(actor, bard) {
        return (actor?.itemTypes?.effect ?? []).find((e) => {
            const origin = e.system?.context?.origin?.actor ?? null;
            if (origin !== bard.uuid) return false;
            const slug = slugOf(e);
            return /courageous-anthem|rallying-anthem|song-of-strength|triple-time|dirge-of-doom|uplifting-overture|silvers-refrain|hymn-of-healing|allegro|song-of-marching|composition/.test(slug) || /anthem|composition/i.test(e.name ?? "");
        }) ?? null;
    }

    /* -------------------------------------------- */
    /*  Attacks: Pirouette, Just a Flesh Wound      */
    /* -------------------------------------------- */

    const pending = new Map(); // actor uuid -> { from, half, reduce, until }

    async function onAttack(message) {
        if (!on() || !isActiveGM()) return;
        const ctx = message.flags?.pf2e?.context;
        if (ctx?.type !== "attack-roll" || !ctx.target?.token) return;
        const target = fromUuidSync(ctx.target.token);
        const me = target?.actor;
        const attacker = message.actor;
        if (!me || !attacker || !K().isEnemyOf(me, attacker)) return;
        const options = ctx.options ?? [];
        const strike = !options.includes("item:type:spell") && message.item?.type !== "spell";
        // Pirouette: in Masquerade of Seasons Stance, an enemy's Strike
        const pir = featOf(me, "pirouette");
        if (pir && strike && reactionAvailable(me) && effectOf(me, /masquerade/i) && once(`pir|${message.id}`)) {
            const a = await askBard(me, { title: pir.name, question: t("PirouetteAsk", { name: visibleName(message.token ?? tokenOfActor(attacker)) }) });
            if (a) {
                await spend(me, pir.name);
                const adjust = globalThis.NurochReactionTools?.adjustCheck;
                if (adjust) await adjust(message, { dcDelta: 2, why: pir.name });
                const now = message.flags?.pf2e?.context?.outcome ?? ctx.outcome;
                if (["success", "criticalSuccess"].includes(now)) {
                    pending.set(me.uuid, { from: attacker.uuid, reduce: Math.floor((me.level ?? 1) / 2), until: Date.now() + 120_000, why: pir.name });
                    await note(pir.name, [t("PirouetteHit", { n: Math.floor((me.level ?? 1) / 2) })], me);
                } else await note(pir.name, [t("PirouetteMiss", { name: me.name })], me);
                return;
            }
        }
        // Just a Flesh Wound: an enemy's Strike critically hits you
        const jfw = featOf(me, "just-a-flesh-wound");
        if (jfw && strike && (message.flags?.pf2e?.context?.outcome ?? ctx.outcome) === "criticalSuccess" && reactionAvailable(me) && leftToday(jfw) && once(`jfw|${message.id}|${me.uuid}`)) {
            await fleshWound(me, jfw, attacker, { attack: message });
        }
    }

    async function fleshWound(me, feat, enemy, { message = null, tok = null, entry = null, attack = null } = {}) {
        const etok = tokenOfActor(enemy);
        const dc = enemy.perception?.dc?.value ?? enemy.system?.perception?.dc ?? 10 + (enemy.system?.perception?.value ?? enemy.system?.attributes?.perception?.value ?? 0);
        const a = await askBard(me, { title: feat.name, question: t("FleshAsk", { name: visibleName(etok) }), options: [{ label: t("FleshRoll"), value: "yes" }], roll: { skill: "performance", dc, options: ["action:lie", "just-a-flesh-wound"], label: feat.name } });
        if (!a || typeof a.degree !== "number") return;
        await spend(me, feat.name);
        await usedOncePerDay(feat);
        const lines = [];
        if (a.degree === 3 && entry && message) {
            // The save is a failure instead
            await engine()?.writeTargetHelperSave?.(message, null, tok.id, { ...entry, success: "failure", adjusted: true, adjustedFrom: { value: entry.value, success: entry.success } }, null, { replace: true });
            lines.push(t("FleshSaveFail"));
        } else if (a.degree === 3 && attack) {
            const adjust = globalThis.NurochReactionTools?.adjustCheck;
            if (adjust) await adjust(attack, { setOutcome: "success", why: feat.name });
            lines.push(t("FleshStrikeHit"));
        } else if (a.degree === 2) {
            // Damage as if one step better; the rest applies as rolled
            pending.set(me.uuid, { from: enemy.uuid, half: true, until: Date.now() + 120_000, why: feat.name });
            lines.push(t("FleshHalf"));
        } else {
            lines.push(t("FleshNothing"));
            if (a.degree === 0) {
                await me.createEmbeddedDocuments("Item", [{
                    type: "effect", name: t("FleshOffGuard", { name: visibleName(etok) }), img: feat.img,
                    system: { duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false }, tokenIcon: { show: true }, rules: [{ key: "RollOption", option: "pnsb-flesh-wound" }] },
                    flags: { [MOD]: { fleshWound: enemy.uuid } },
                }]).catch(() => {});
                await K().asGM({ action: "bardOffGuardTo", enemy: enemy.uuid, me: tokenOfActor(me)?.uuid ?? null }).catch?.(() => {});
                lines.push(t("FleshOffGuardNote", { name: visibleName(etok) }));
            }
        }
        await note(feat.name, lines, me);
    }

    /* -------------------------------------------- */
    /*  After damage                                */
    /* -------------------------------------------- */

    async function afterDamage({ actor, token, damage, params, lost }) {
        if (!on() || !(lost > 0) || !actor) return;
        const K2 = K();
        const inst = K2.instancesOf(damage);
        const attacker = K2.attackerFrom(params);
        const item = params?.item ?? null;
        const source = attacker.actor ?? item?.actor ?? null;
        // A reduction waiting from Pirouette or Just a Flesh Wound
        const wait = pending.get(actor.uuid);
        if (wait && Date.now() < wait.until && (!wait.from || wait.from === source?.uuid)) {
            pending.delete(actor.uuid);
            const back = wait.half ? Math.floor(lost / 2) : Math.min(lost, wait.reduce ?? 0);
            if (back > 0) {
                await K2.asGM({ action: "heal", token: token?.uuid ?? tokenOfActor(actor)?.uuid, amount: back });
                await note(wait.why, [t("Reduced", { name: actor.name, n: back })], actor);
            }
            return;
        }
        const sonic = inst.filter((i) => i.type === "sonic").reduce((a, i) => a + i.total, 0);
        // Resounding Finale: you or an ally benefiting from your composition would take sonic damage
        if (sonic > 0) {
            for (const btok of bards(token?.parent ?? canvas?.scene, (a) => !!featOf(a, "resounding-finale"))) {
                const bard = btok.actor;
                const comp = compositionFrom(actor, bard);
                if (!comp || !reactionAvailable(bard)) continue;
                const feat = featOf(bard, "resounding-finale");
                const resist = 2 * Math.ceil((bard.level ?? 1) / 2);
                const a = await askBard(bard, { title: feat.name, question: t("FinaleAsk", { name: actor.name, n: resist }) });
                if (!a) continue;
                await spend(bard, feat.name);
                // The composition ends for everyone; this damage is resisted
                for (const tk of btok.parent?.tokens ?? []) {
                    const c = compositionFrom(tk.actor, bard);
                    if (c) await c.delete().catch(() => {});
                }
                const back = Math.min(sonic, resist, lost);
                if (back > 0) await K2.asGM({ action: "heal", token: token?.uuid, amount: back });
                await note(feat.name, [t("FinaleNote", { name: actor.name, n: back })], bard);
                return;
            }
        }
        // Reverberate: sonic damage to you
        const rev = featOf(actor, "reverberate");
        if (rev && sonic > 0 && source && reactionAvailable(actor)) {
            const isSpell = item?.type === "spell";
            const will = source.saves?.will?.dc?.value ?? null;
            const spellDC = isSpell ? (source.spellcasting?.contents ?? []).map((e) => e.statistic?.dc?.value).filter(Number.isFinite).sort((a, b) => a - b)[0] ?? null : null;
            const dc = source.isOfType?.("hazard") ? source.saves?.fortitude?.dc?.value : Math.min(...[will, spellDC].filter(Number.isFinite));
            if (Number.isFinite(dc)) {
                const a = await askBard(actor, { title: rev.name, question: t("ReverberateAsk", { n: sonic }), options: [{ label: t("ReverberateRoll"), value: "yes" }], roll: { skill: "performance", dc, options: ["reverberate"], label: rev.name } });
                if (a && typeof a.degree === "number") {
                    await spend(actor, rev.name);
                    const cap = a.degree === 3 ? 4 * actor.level : a.degree === 2 ? 2 * actor.level : 0;
                    const back = Math.min(cap, sonic, lost);
                    if (back > 0) {
                        await K2.asGM({ action: "heal", token: token?.uuid, amount: back });
                        const stok = tokenOfActor(source);
                        if (stok) await K2.rollAndApply(`${back}[sonic]`, docOf(stok), { origin: actor, originToken: token, flavor: rev.name });
                    }
                    await note(rev.name, [back > 0 ? t("ReverberateNote", { n: back, name: visibleName(tokenOfActor(source)) }) : t("ReverberateFail")], actor);
                    return;
                }
            }
        }
        // All in My Head: damage from a Strike or a spell (not death) becomes mental and nonlethal
        const head = featOf(actor, "all-in-my-head");
        const traits = item?.system?.traits?.value ?? [];
        if (head && (attacker.isStrike || item?.type === "spell") && !traits.includes("death") && reactionAvailable(actor) && !actor.attributes?.immunities?.some?.((i) => ["mental", "mental-damage"].includes(i.type))) {
            const a = await askBard(actor, { title: head.name, question: t("HeadAsk", { n: lost }) });
            if (!a) return;
            await spend(actor, head.name);
            await K2.asGM({ action: "heal", token: token?.uuid, amount: lost });
            await K2.rollAndApply(`${lost}[mental]`, docOf(token ?? tokenOfActor(actor)), { origin: source, flavor: `${head.name} (${t("Nonlethal")})` });
            // Nonlethal: knocked out, not dying
            if ((actor.system?.attributes?.hp?.value ?? 1) <= 0) {
                const dying = (actor.itemTypes?.condition ?? []).filter((c) => slugOf(c) === "dying").map((c) => c.id);
                if (dying.length) await actor.deleteEmbeddedDocuments("Item", dying).catch(() => {});
                if (!actor.hasCondition?.("unconscious")) await actor.toggleCondition?.("unconscious", { active: true }).catch?.(() => {});
            }
            await note(head.name, [t("HeadNote", { name: actor.name, n: lost })], actor);
        }
    }

    /* -------------------------------------------- */
    /*  Spells and checks                           */
    /* -------------------------------------------- */

    const levelDC = (level) => [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50][Math.max(0, Math.min(25, level ?? 0))];

    /** Accompany: an ally within 30 feet Casts a Spell */
    async function accompany(message) {
        if (!on() || !isActiveGM()) return;
        const api = classApi();
        if (!api?.kit?.isSpellCastMessage?.(message)) return;
        const spell = api.kit.spellOf(message);
        const ally = message.actor ?? spell?.actor;
        const traits = spell?.system?.traits?.value ?? [];
        if (!spell || !ally || traits.includes("cantrip")) return;
        const rank = Number(message.flags?.pf2e?.casting?.rank ?? spell.rank ?? spell.system?.level?.value ?? 1);
        const focus = traits.includes("focus");
        const atok = message.token ?? tokenOfActor(ally);
        for (const btok of bards(atok?.parent ?? canvas?.scene, (a) => !!featOf(a, "accompany"))) {
            const bard = btok.actor;
            if (bard === ally || K().isEnemyOf(bard, ally) || feet(btok, atok) > 30 || !reactionAvailable(bard) || !once(`acc|${message.id}|${bard.uuid}`)) continue;
            const slots = focus ? (focusOf(bard) > 0 ? [{ label: t("AccompanyFocus"), value: "focus" }] : []) : slotsFrom(bard, rank + 1);
            if (!slots.length) continue;
            const feat = featOf(bard, "accompany");
            const dc = levelDC(ally.level ?? 1) + 5;
            const a = await askBard(bard, { title: feat.name, question: t("AccompanyAsk", { name: ally.name, spell: spell.name, dc }), options: slots, roll: { skill: "performance", dc, options: ["accompany"], label: feat.name } });
            if (!a) continue;
            await spend(bard, feat.name);
            await payWith(bard, a.pick);
            if (a.degree >= 2) {
                await refund(ally, message, spell, rank, focus);
                await note(feat.name, [t("AccompanyPaid", { name: ally.name, spell: spell.name })], bard);
            } else await note(feat.name, [t("AccompanyFailed", { name: ally.name })], bard);
            return;
        }
    }

    /** Spell slots the bard could spend (at least this rank) */
    function slotsFrom(bard, minRank) {
        const out = [];
        for (const entry of bard.spellcasting?.contents ?? []) {
            const slots = entry.system?.slots ?? {};
            for (let r = Math.max(1, minRank); r <= 10; r++) {
                const s = slots[`slot${r}`];
                if (!s) continue;
                if (entry.isSpontaneous || entry.system?.prepared?.value === "spontaneous") {
                    if ((s.value ?? 0) > 0) out.push({ label: t("AccompanySlot", { rank: r, n: s.value }), value: `spont|${entry.id}|${r}` });
                } else {
                    const open = Object.entries(s.prepared ?? {}).find(([, p]) => p?.id && !p.expended);
                    if (open) out.push({ label: t("AccompanyPrepared", { rank: r }), value: `prep|${entry.id}|${r}|${open[0]}` });
                }
            }
        }
        return out.slice(0, 4);
    }
    async function payWith(bard, pick) {
        if (pick === "focus") return spendFocus(bard);
        const [kind, entryId, rank, slotId] = String(pick).split("|");
        const entry = bard.spellcasting?.get?.(entryId) ?? bard.items.get(entryId);
        if (!entry) return;
        if (kind === "spont") await entry.update({ [`system.slots.slot${rank}.value`]: Math.max(0, (entry.system.slots[`slot${rank}`].value ?? 1) - 1) }).catch(() => {});
        else await entry.update({ [`system.slots.slot${rank}.prepared.${slotId}.expended`]: true }).catch(() => {});
    }
    /** The ally's spell didn't cost them anything */
    async function refund(ally, message, spell, rank, focus) {
        if (focus) {
            const f = ally.system?.resources?.focus;
            if (f) await ally.update({ "system.resources.focus.value": Math.min(f.max, (f.value ?? 0) + 1) }).catch(() => {});
            return;
        }
        const entryId = message.flags?.pf2e?.casting?.id ?? spell.system?.location?.value;
        const entry = ally.spellcasting?.get?.(entryId) ?? ally.items.get(entryId);
        const slot = entry?.system?.slots?.[`slot${rank}`];
        if (!entry || !slot) return;
        if (entry.isSpontaneous || entry.system?.prepared?.value === "spontaneous") await entry.update({ [`system.slots.slot${rank}.value`]: Math.min(slot.max ?? 99, (slot.value ?? 0) + 1) }).catch(() => {});
        else {
            const used = Object.entries(slot.prepared ?? {}).find(([, p]) => p?.id === spell.id && p.expended);
            if (used) await entry.update({ [`system.slots.slot${rank}.prepared.${used[0]}.expended`]: false }).catch(() => {});
        }
    }

    /** Loremaster's Etude: you or an ally within 30 feet attempts Recall Knowledge */
    async function etude(message) {
        if (!on() || !isActiveGM()) return;
        const ctx = message.flags?.pf2e?.context;
        if (ctx?.type !== "skill-check" || !(ctx.options ?? []).includes("action:recall-knowledge") || ctx.isReroll) return;
        const roller = message.actor;
        const rtok = message.token ?? tokenOfActor(roller);
        for (const btok of bards(rtok?.parent ?? canvas?.scene, (a) => !!spellOf(a, "loremasters-etude") && focusOf(a) > 0)) {
            const bard = btok.actor;
            if (K().isEnemyOf(bard, roller) || (bard !== roller && feet(btok, rtok) > 30) || !once(`etude|${message.id}|${bard.uuid}`)) continue;
            const spell = spellOf(bard, "loremasters-etude");
            const a = await askBard(bard, { title: spell.name, question: t("EtudeAsk", { name: roller.name }) });
            if (!a) continue;
            await spendFocus(bard);
            await game.pf2e?.Check?.rerollFromMessage?.(message, { keep: "higher" })?.catch?.((err) => warn("Loremaster's Etude", err));
            await note(spell.name, [t("EtudeNote", { name: roller.name })], bard);
            return;
        }
    }

    /* -------------------------------------------- */
    /*  Dying: Ode to Ouroboros                     */
    /* -------------------------------------------- */

    async function ode(item) {
        if (!on() || !isActiveGM() || item.type !== "condition" || slugOf(item) !== "dying") return;
        const victim = item.parent;
        const max = victim?.system?.attributes?.dying?.max ?? 4;
        const value = item.system?.value?.value ?? item.value ?? 0;
        if (!victim || value < max) return;
        const vtok = tokenOfActor(victim);
        for (const btok of bards(vtok?.parent ?? canvas?.scene, (a) => !!spellOf(a, "ode-to-ouroboros") && focusOf(a) > 0)) {
            const bard = btok.actor;
            if (K().isEnemyOf(bard, victim) || feet(btok, vtok) > 60 || !reactionAvailable(bard) || !once(`ode|${victim.uuid}|${game.time?.worldTime ?? 0}`)) continue;
            const spell = spellOf(bard, "ode-to-ouroboros");
            const a = await askBard(bard, { title: spell.name, question: t("OdeAsk", { name: victim.name }) });
            if (!a) continue;
            await spend(bard, spell.name);
            await spendFocus(bard);
            await item.update({ "system.value.value": max - 1 }).catch(() => {});
            await victim.toggleStatusEffect?.("dead", { active: false }).catch?.(() => {});
            const combatant = game.combat?.combatants?.find?.((c) => c.actor === victim);
            if (combatant?.defeated) await combatant.update({ defeated: false }).catch(() => {});
            await note(spell.name, [t("OdeNote", { name: victim.name, n: max - 1 })], bard);
            return;
        }
    }

    /* -------------------------------------------- */
    /*  Turns: Ringmaster's Introduction            */
    /* -------------------------------------------- */

    const hadTurn = new Map(); // combat id -> Set of combatant ids
    async function onTurn(combat) {
        if (!on() || !isActiveGM() || !combat?.started) return;
        const seen = hadTurn.get(combat.id) ?? new Set();
        hadTurn.set(combat.id, seen);
        const c = combat.combatant;
        if (!c?.actor || seen.has(c.id)) return;
        seen.add(c.id);
        const ally = c.actor;
        const atok = c.token ?? tokenOfActor(ally);
        for (const btok of bards(atok?.parent ?? canvas?.scene, (a) => !!featOf(a, "ringmasters-introduction"))) {
            const bard = btok.actor;
            if (bard === ally || K().isEnemyOf(bard, ally) || !reactionAvailable(bard)) continue;
            const feat = featOf(bard, "ringmasters-introduction");
            const a = await askBard(bard, { title: feat.name, question: t("RingmasterAsk", { name: ally.name }) });
            if (!a) continue;
            await spend(bard, feat.name);
            await ally.createEmbeddedDocuments("Item", [{
                type: "effect", name: feat.name, img: feat.img,
                system: { description: { value: `<p>${esc(t("RingmasterText"))}</p>` }, duration: { value: 0, unit: "rounds", expiry: "turn-end", sustained: false }, tokenIcon: { show: true }, rules: [{ key: "GrantItem", uuid: QUICKENED, onDeleteActions: { grantee: "restrict" } }] },
            }]).catch((err) => warn("Ringmaster's Introduction", err));
            await note(feat.name, [t("RingmasterNote", { name: ally.name })], bard);
            return;
        }
    }

    /* -------------------------------------------- */
    /*  Wiring                                      */
    /* -------------------------------------------- */

    Hooks.once("init", () => {
        game.settings.register(MOD, "bardReactions", { name: `${MOD}.Settings.bardReactions.name`, hint: `${MOD}.Settings.bardReactions.hint`, scope: "world", config: true, type: Boolean, default: true });
        CONFIG.queries ??= {};
        CONFIG.queries[Q_BARD] = (data) => bardPrompt(data);
    });
    Hooks.once("setup", () => {
        const api = classApi();
        if (!api) return;
        api.afterDamageHandlers?.push((info) => Promise.resolve(afterDamage(info)).catch((err) => warn("Bard damage reaction", err)));
        api.kit?.onGM?.("bardOffGuardTo", async ({ enemy, me }) => {
            const e = fromUuidSync(enemy);
            if (!e || !me) return false;
            await e.createEmbeddedDocuments("Item", [{ type: "effect", name: t("FleshEnemyEffect"), img: "icons/svg/daze.svg", system: { duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false }, tokenIcon: { show: false }, rules: [{ key: "TokenMark", slug: "pnsb-flesh", uuid: me }, { key: "EphemeralEffect", affects: "target", selectors: ["attack-roll"], predicate: ["target:mark:pnsb-flesh"], uuid: OFF_GUARD }] } }]).catch(() => {});
            return true;
        });
    });
    Hooks.on("createChatMessage", (message) => {
        onAttack(message).catch((err) => warn("Bard reaction", err));
        accompany(message).catch((err) => warn("Accompany", err));
        etude(message).catch((err) => warn("Loremaster's Etude", err));
        onCardCreate(message).catch((err) => warn("Bard reaction", err));
    });
    Hooks.on("updateChatMessage", (message, changes) => {
        onCardUpdate(message, changes).catch((err) => warn("Bard reaction", err));
    });
    Hooks.on("createItem", (item) => {
        ode(item).catch((err) => warn("Ode to Ouroboros", err));
    });
    Hooks.on("updateItem", (item) => {
        ode(item).catch((err) => warn("Ode to Ouroboros", err));
    });
    Hooks.on("updateCombat", (combat, changes) => {
        if ("turn" in (changes ?? {}) || "round" in (changes ?? {})) onTurn(combat).catch((err) => warn("Ringmaster's Introduction", err));
    });

    globalThis.NurochBardReactions = { afterSave, onCardUpdate, beforeSaves, onAttack, afterDamage, accompany, etude, ode, onTurn, bardPrompt, applyCounter, degreeFor, pending, asked };
})();
