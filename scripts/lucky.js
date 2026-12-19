/**
 * That's My Number (the reaction from the Lucky Number spell). Moved here from PF2e Nuroch's Spell Automation.
 *
 * When a d20 you roll for an attack, save or skill check shows your lucky number, you're asked whether to use your
 * reaction to reroll it; the same number again is a critical failure. Then Lucky Number ends and you're immune to it
 * until your next daily preparations. It works for saves rolled onto a card (General Automations' Saves list) too.
 * Spell Automation casts Lucky Number and rolls the number; this file reads the effect it creates.
 */
(() => {
    const MOD = "pf2e-shield-block-prompt";
    const SPELL_MOD = "pf2e-spell-auto-apply";
    const ENGINE = "nurochs-general-automations";
    const LUCKY_EFFECT = "Compendium.pf2e.spell-effects.Item.fvIlSZPwojixVvyZ";
    const LUCKY_TYPES = ["attack-roll", "saving-throw", "skill-check"];
    let pendingLucky = null;

    const t = (key, data) => (data ? game.i18n.format(`${MOD}.${key}`, data) : game.i18n.localize(`${MOD}.${key}`));
    const warn = (...args) => console.warn(`${MOD} |`, ...args);
    const setting = (key) => {
        try {
            return game.settings.get(MOD, key);
        } catch {
            return true;
        }
    };
    const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const ctxOf = (message) => message?.flags?.pf2e?.context ?? null;

    function luckyEffect(actor) {
        const effects = actor?.itemTypes?.effect ?? [];
        return effects.find((e) => typeof e.flags?.[SPELL_MOD]?.luckyNumber === "number") ?? effects.find((e) => e.sourceId === LUCKY_EFFECT) ?? null;
    }

    function luckyNumberOf(actor) {
        const effect = luckyEffect(actor);
        const number = effect?.flags?.[SPELL_MOD]?.luckyNumber ?? effect?.system?.badge?.value;
        return effect && typeof number === "number" ? { effect, number } : null;
    }

    function api() {
        return game.modules.get(MOD)?.api ?? null;
    }
    function reactionAvailable(actor) {
        const a = api();
        return a?.isReactionAvailable ? !!a.isReactionAvailable(actor, "general") : true;
    }
    async function spendReaction(actor, what) {
        const a = api();
        if (a?.markReactionUsed) await a.markReactionUsed(actor, "general", what);
    }

    function naturalD20(roll) {
        const die = (roll?.dice ?? []).find((d) => d.faces === 20);
        return die?.total ?? null;
    }

    async function ask(number) {
        return foundry.applications.api.DialogV2.confirm({
            window: { title: t("Lucky.Title"), icon: "fa-solid fa-clover" },
            content: `<p>${t("Lucky.Content", { number })}</p>`,
            yes: { label: t("Lucky.Reroll"), icon: "fa-solid fa-dice", default: true },
            no: { label: t("Lucky.Keep") },
            rejectClose: false,
            modal: false,
        }).catch(() => false);
    }

    /** Roller's client: their d20 came up as their lucky number → offer That's My Number */
    async function onLuckyCheck(message) {
        if (setting("thatsMyNumber") === false) return;
        const ctx = ctxOf(message);
        if (!LUCKY_TYPES.includes(ctx?.type) || ctx.isReroll) return;
        const actor = message.actor;
        const lucky = luckyNumberOf(actor);
        if (!lucky) return;
        if (message.blind || ctx.secret || (ctx.options ?? []).includes("secret")) return;
        if (naturalD20(message.rolls?.[0]) !== lucky.number) return;
        if (!reactionAvailable(actor)) return;
        if (!(await ask(lucky.number))) return;
        pendingLucky = { actorUuid: actor.uuid, number: lucky.number, at: Date.now() };
        await spendReaction(actor, t("Lucky.Action"));
        try {
            await game.pf2e.Check.rerollFromMessage(message, { keep: "new" });
        } catch (err) {
            warn("Could not reroll", err);
            pendingLucky = null;
            return;
        }
        await endLuckyNumber(actor);
    }

    /** The spell ends and the caster is immune until their next daily preparations */
    async function endLuckyNumber(actor) {
        const live = luckyEffect(actor);
        if (live) await live.delete();
        await actor.createEmbeddedDocuments("Item", [
            {
                type: "effect",
                name: t("Lucky.Immunity"),
                img: "icons/magic/control/buff-luck-fortune-green.webp",
                system: {
                    slug: `${SPELL_MOD}-lucky-number-immunity`,
                    description: { value: `<p>${t("Lucky.ImmunityText")}</p>` },
                    duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
                    tokenIcon: { show: false },
                    rules: [],
                },
                // Spell Automation reads this when Lucky Number is cast again
                flags: { [SPELL_MOD]: { luckyImmune: true } },
            },
        ]);
    }

    /** A save rolled without a chat card (it goes on the card's Saves list): That's My Number works the same way */
    async function luckyQuietSave(actor, save, rerollFn) {
        if (setting("thatsMyNumber") === false || !save || save.private) return save;
        const lucky = luckyNumberOf(actor);
        if (!lucky || save.die !== lucky.number || !reactionAvailable(actor)) return save;
        if (!(await ask(lucky.number))) return save;
        await spendReaction(actor, t("Lucky.Action"));
        const again = await rerollFn().catch(() => null);
        if (!again) return save;
        if (again.die === lucky.number) again.success = "criticalFailure";
        again.lucky = again.die === lucky.number ? "again" : "rerolled";
        await endLuckyNumber(actor);
        return again;
    }

    /** Same client, while the reroll's message is created: the same number again is a critical failure */
    function onLuckyReroll(message) {
        if (!pendingLucky) return;
        const ctx = ctxOf(message);
        if (!ctx?.isReroll || message.actor?.uuid !== pendingLucky.actorUuid) return;
        const { number } = pendingLucky;
        pendingLucky = null;
        const roll = message.rolls?.[0];
        if (naturalD20(roll) !== number) return;
        const rolls = message.rolls.map((r, i) => {
            const json = r.toJSON();
            if (i === 0) json.options = { ...(json.options ?? {}), degreeOfSuccess: 0 };
            return json;
        });
        message.updateSource({
            rolls,
            "flags.pf2e.context.outcome": "criticalFailure",
            flavor: `${message.flavor ?? ""}<div class="psaa-flavor"><strong>${esc(t("Lucky.Action"))}:</strong> ${esc(t("Lucky.Again", { number }))}</div>`,
        });
    }

    Hooks.once("init", () => {
        game.settings.register(MOD, "thatsMyNumber", {
            name: `${MOD}.Settings.thatsMyNumber.name`,
            hint: `${MOD}.Settings.thatsMyNumber.hint`,
            scope: "world",
            config: true,
            type: Boolean,
            default: true,
        });
    });
    Hooks.once("setup", () => {
        if (game.system?.id !== "pf2e") return;
        Hooks.on("preCreateChatMessage", (message, _data, _options, userId) => {
            if (userId === game.user.id && pendingLucky) onLuckyReroll(message);
        });
        Hooks.on("createChatMessage", (message, _options, userId) => {
            if (userId === game.user.id && LUCKY_TYPES.includes(ctxOf(message)?.type)) onLuckyCheck(message).catch((err) => warn("That's My Number", err));
        });
    });
    Hooks.once("ready", () => {
        // saves rolled onto a card by General Automations
        const engine = game.modules.get(ENGINE)?.api?.engine ?? globalThis.NurochEngine;
        engine?.quietSaveFilters?.push?.(luckyQuietSave);
    });
    // for tests and other modules
    globalThis.NurochLucky = { luckyQuietSave, onLuckyCheck, onLuckyReroll };
})();
