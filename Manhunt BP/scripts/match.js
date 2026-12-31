import { world, system, GameMode, HudVisibility } from "@minecraft/server";
import { state, save, reset } from "./state.js";
import { alive, blacken, effect, findPlayer, formatTime, safely, setControls, unblind, RUNNER_TAG } from "./util.js";
import { ensureCompass, recordTrails, removeCompass, runnerEntity } from "./compass.js";
import { releasePlayer, setWorldRunning, RADIUS } from "./lobby.js";
import { award } from "./advancements.js";

const STATS = "manhunt_stats";
/** Health points at or below which a runner is critical (2 points = 1 heart). */
const CRITICAL_HEALTH = 2;
const GATHER_DELAY = 100; // 5 s, lets the dragon death animation play

/** Eliminated in the current match (not a leftover from an earlier one). */
const isOut = (id) => state.runners[id]?.alive === false;

function removeSidebar() {
    if (world.scoreboard.getObjective(STATS)) world.scoreboard.removeObjective(STATS);
}

const DIMENSIONS = ["overworld", "nether", "the_end"];

/** Every loaded entity tagged "runner": players, mobs, armor stands. */
function taggedRunners() {
    /** @type {Map<string, any>} */
    const found = new Map(world.getAllPlayers().filter((p) => p.hasTag(RUNNER_TAG)).map((p) => [p.id, p]));
    for (const id of DIMENSIONS) {
        for (const entity of world.getDimension(id).getEntities({ tags: [RUNNER_TAG] })) {
            found.set(entity.id, entity);
        }
    }
    return [...found.values()];
}

/** Unique display name for a runner. */
function runnerName(entity, taken) {
    const base = entity.typeId === "minecraft:player"
        ? /** @type {any} */ (entity).name
        : entity.nameTag || entity.typeId.split(":")[1].split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} #${n}`;
    taken.add(name);
    return name;
}

export function startMatch() {
    if (state.phase === "running") {
        world.sendMessage("§cA manhunt is already running. Use /function reset to abort it.");
        return;
    }
    const players = world.getAllPlayers();
    const runners = taggedRunners();
    if (runners.length === 0) {
        world.sendMessage("§cNo runners. Use /tag <target> add runner, then try again.");
        return;
    }

    seenInside.clear();
    removeSidebar();
    reset();
    state.phase = "running";
    const taken = new Set();
    for (const entity of runners) {
        state.runners[entity.id] = {
            name: runnerName(entity, taken), isPlayer: entity.typeId === "minecraft:player",
            alive: true, kills: 0, time: 0, critical: 0, icu: 0, low: false, trail: {},
        };
    }
    for (const player of players) {
        if (!state.runners[player.id]) hunterRecord(player);
    }
    setWorldRunning(true);
    for (const player of players) {
        safely("start", () => {
            state.blinded = state.blinded.filter((id) => id !== player.id);
            unblind(player);
            releasePlayer(player);
            if (state.runners[player.id]) removeCompass(player);
            else ensureCompass(player);
            const role = state.runners[player.id] ? "§aRun. Kill the Ender Dragon." : "§cHunt the runners.";
            player.onScreenDisplay.setTitle("§6MANHUNT", { subtitle: role, fadeInDuration: 5, stayDuration: 60, fadeOutDuration: 20 });
        });
    }
    recordTrails();
    save();
    world.sendMessage(`§6Manhunt started! §fRunners: §a${[...taken].join(", ")}`);
}

/** Runners seen inside the lobby circle; leaving it afterwards starts the match. */
const seenInside = new Set();

export function checkRunnerLeft() {
    const origin = state.origin;
    if (state.phase !== "lobby" || !origin) return;
    for (const runner of taggedRunners()) {
        if (!alive(runner)) continue;
        const { x, z } = runner.location;
        const inside = runner.dimension.id === origin.dimension
            && Math.hypot(x - origin.x, z - origin.z) <= RADIUS;
        if (inside) seenInside.add(runner.id);
        else if (seenInside.has(runner.id)) {
            startMatch();
            return;
        }
    }
}

export function resetMatch() {
    seenInside.clear();
    removeSidebar();
    reset();
    setWorldRunning(false);
    save();
    world.sendMessage("§eManhunt reset. It starts on /function start or a runner's first move.");
}

function hunterRecord(player) {
    return (state.hunters[player.id] ??= { name: player.name, deaths: 0, kills: 0 });
}

/** Count how often, and for how long, each runner is nearly dead. */
export function trackHealth(ticks) {
    if (state.phase !== "running") return;
    for (const [id, runner] of Object.entries(state.runners)) {
        if (!runner.alive) continue;
        const health = runnerEntity(id)?.getComponent("minecraft:health");
        if (!health) continue;
        const current = /** @type {any} */ (health).currentValue;
        const low = current > 0 && current <= CRITICAL_HEALTH;
        if (low) {
            if (!runner.low) runner.critical++;
            runner.icu += ticks;
        }
        runner.low = low;
    }
}

/** The match report as one chat message, one stat per line. */
function reportText() {
    const lines = ["§6=== MATCH REPORT ===", "§r", "§aRUNNERS"];
    for (const r of Object.values(state.runners)) {
        lines.push(
            `§a${r.name}`,
            `§7  Time survived: §f${formatTime(r.time)}`,
            `§7  Hunters killed: §f${r.kills}`,
            `§7  Critical: §f${r.critical}`,
            `§7  ICU time: §f${formatTime(r.icu)}`
        );
    }
    lines.push("§r", "§cHUNTERS");
    const hunters = Object.values(state.hunters);
    if (hunters.length === 0) lines.push("§7  None");
    for (const h of hunters) {
        lines.push(`§c${h.name}`, `§7  Deaths: §f${h.deaths}`, `§7  Runners killed: §f${h.kills}`);
    }
    return lines.join("\n");
}

function sendReport(target) {
    const message = JSON.stringify({ rawtext: [{ text: reportText() }] });
    safely("report", () => world.getDimension("overworld").runCommand(`tellraw ${target} ${message}`));
}

export function endMatch(winner) {
    if (state.phase !== "running") return;
    state.phase = "ended";
    state.winner = winner;
    state.countdown = GATHER_DELAY;
    for (const runner of Object.values(state.runners)) {
        if (runner.alive) runner.time = state.elapsed;
    }
    save();

    const names = Object.values(state.runners).map((r) => r.name).join(", ");
    const title = winner === "runners" ? "§aRUNNERS WIN" : "§cHUNTERS WIN";
    const subtitle = winner === "runners" ? `§fThe dragon is dead: ${names}` : `§fAll runners are down: ${names}`;
    for (const player of world.getAllPlayers()) {
        safely("end title", () => {
            player.onScreenDisplay.setTitle(title, { subtitle, fadeInDuration: 10, stayDuration: 100, fadeOutDuration: 20 });
        });
    }
    world.sendMessage(`${title}§r ${subtitle}`);
    sendReport("@a");
}

/** Priority: End centre > End > Overworld > Nether, preferring players on the ground. */
function rank(player) {
    const { x, z } = player.location;
    let tier = 3;
    if (player.dimension.id === "minecraft:the_end") tier = Math.hypot(x, z) <= 100 ? 0 : 1;
    else if (player.dimension.id === "minecraft:overworld") tier = 2;
    return tier * 2 + (player.isOnGround ? 0 : 1);
}

function chooseAnchor() {
    const winners = state.winner === "runners"
        ? Object.keys(state.runners).filter((id) => state.runners[id].alive).map(runnerEntity)
        : world.getAllPlayers().filter((p) => !state.runners[p.id]);
    const candidates = winners.filter((e) => e !== undefined && alive(e));
    candidates.sort((a, b) => rank(a) - rank(b));
    const best = candidates[0];
    if (!best) return null;
    const { x, y, z } = best.location;
    return { x, y, z, dimension: best.dimension.id, playerId: best.id };
}

/** Teleport everybody to the winner; keeps retrying for dead or offline players. */
function gather() {
    for (const id of [...state.pending]) {
        const player = findPlayer(id);
        if (!player || !alive(player)) continue;
        safely("gather", () => {
            if (state.blinded.includes(id)) {
                state.blinded = state.blinded.filter((other) => other !== id);
                unblind(player);
            }
            const anchor = state.anchor;
            if (anchor && anchor.playerId !== id) {
                effect(player, "resistance", 200, 4);
                effect(player, "slow_falling", 200);
                player.teleport(anchor, { dimension: world.getDimension(anchor.dimension) });
            }
            state.pending = state.pending.filter((other) => other !== id);
            save();
        });
    }
}

/** Runs every 5 ticks. */
export function matchTick() {
    if (state.phase === "running") {
        const left = Object.values(state.runners).filter((r) => r.alive).length;
        if (left === 0) endMatch("hunters");
    }

    if (state.phase === "ended") {
        if (state.countdown > 0) {
            state.countdown -= 5;
            if (state.countdown <= 0) {
                state.anchor = chooseAnchor();
                state.pending = [...new Set([...world.getAllPlayers().map((p) => p.id), ...state.blinded])];
                save();
            }
        } else {
            gather();
        }
    }

    // Eliminated runners: keep them spectating in the dark. Leftovers from an earlier match are fixed.
    for (const player of world.getAllPlayers()) {
        if (!state.blinded.includes(player.id) || !alive(player)) continue;
        safely("eliminated runner", () => {
            if (!isOut(player.id)) {
                state.blinded = state.blinded.filter((id) => id !== player.id);
                unblind(player);
                save();
            } else if (state.phase === "running" || state.countdown > 0) {
                keepBlind(player);
            }
        });
    }
}

function keepBlind(player) {
    if (player.getGameMode() !== GameMode.Spectator) player.setGameMode(GameMode.Spectator);
    setControls(player, false, false);
    player.onScreenDisplay.setHudVisibility(HudVisibility.Hide);
    blacken(player);
    player.onScreenDisplay.setActionBar("§cYou are out. Wait for the match to end.");
}

/** Armor stand runner id -> last player who hit it (removal reports no killer). */
const lastHit = new Map();
world.afterEvents.entityHitEntity.subscribe(({ damagingEntity, hitEntity }) => {
    if (state.phase === "running" && hitEntity.typeId === "minecraft:armor_stand" && state.runners[hitEntity.id]) {
        lastHit.set(hitEntity.id, damagingEntity);
    }
});

function eliminate(id, killer = lastHit.get(id)) {
    const runner = state.runners[id];
    if (!runner?.alive) return;
    if (killer?.isValid && killer.typeId === "minecraft:player" && !state.runners[killer.id]) {
        hunterRecord(killer).kills++;
    }
    runner.alive = false;
    runner.time = state.elapsed;
    if (runner.isPlayer !== false) state.blinded.push(id);
    const left = Object.values(state.runners).filter((r) => r.alive).length;
    world.sendMessage(`§c${runner.name} is out. §fRunners left: ${left}`);
    save();
}

// Breaking an armor stand does not always count as a death, so also watch removal.
world.beforeEvents.entityRemove.subscribe(({ removedEntity }) => {
    if (state.phase !== "running" || removedEntity.typeId !== "minecraft:armor_stand") return;
    const id = removedEntity.id;
    if (!state.runners[id]?.alive) return;
    const location = removedEntity.location;
    const dimension = removedEntity.dimension;
    system.runTimeout(() => {
        // Still loaded but gone means destroyed, not merely unloaded.
        if (state.phase === "running" && !world.getEntity(id) && dimension.isChunkLoaded(location)) eliminate(id);
    }, 40);
});

world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
    if (state.phase !== "running") return;
    const killer = damageSource.damagingEntity;
    const killerIsPlayer = killer?.typeId === "minecraft:player";

    if (deadEntity.typeId === "minecraft:ender_dragon") {
        if (killerIsPlayer) award(/** @type {any} */ (killer), "dragon");
        endMatch("runners");
        return;
    }
    if (deadEntity.typeId === "minecraft:player" && !state.runners[deadEntity.id]) {
        hunterRecord(/** @type {any} */ (deadEntity)).deaths++;
        save();
    }
    // Mobs that are not runners: nothing to score here.
    if (deadEntity.typeId !== "minecraft:player" && !state.runners[deadEntity.id]) return;
    if (state.runners[deadEntity.id]?.alive) {
        eliminate(deadEntity.id, killer);
    } else if (!state.runners[deadEntity.id] && killer && !deadEntity.hasTag(RUNNER_TAG)) {
        const killerRunner = state.runners[killer.id];
        if (killerRunner?.alive) {
            killerRunner.kills++;
            save();
        }
    }
});

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    system.run(() => {
        if (!player.isValid || state.phase === "lobby") return;
        safely("spawn", () => {
            if (state.blinded.includes(player.id) && isOut(player.id)) {
                if (state.phase === "running" || state.countdown > 0) keepBlind(player);
                return;
            }
            if (initialSpawn) {
                releasePlayer(player);
                if (state.phase === "ended") sendReport(`"${player.name}"`);
            }
            if (state.runners[player.id]) {
                removeCompass(player);
            } else {
                if (state.phase === "running") hunterRecord(player);
                ensureCompass(player);
            }
        });
    });
});

// The match begins with a runner's first move.
function firstMove(entity) {
    if (state.phase === "lobby" && entity?.isValid && entity.hasTag(RUNNER_TAG)) startMatch();
}
world.afterEvents.playerBreakBlock.subscribe(({ player }) => firstMove(player));
world.afterEvents.playerPlaceBlock.subscribe(({ player }) => firstMove(player));
world.afterEvents.playerInteractWithBlock.subscribe(({ player }) => firstMove(player));
world.afterEvents.playerInteractWithEntity.subscribe(({ player }) => firstMove(player));
world.afterEvents.itemUse.subscribe(({ source }) => firstMove(source));
world.afterEvents.entityHitEntity.subscribe(({ damagingEntity }) => firstMove(damagingEntity));
world.afterEvents.entityHurt.subscribe(({ damageSource }) => firstMove(damageSource.damagingEntity));

// Eliminated runners may not change their own game mode.
world.beforeEvents.playerGameModeChange.subscribe((event) => {
    const locked = state.phase === "running" || state.countdown > 0;
    if (locked && isOut(event.player.id) && state.blinded.includes(event.player.id) && event.toGameMode !== GameMode.Spectator) {
        event.cancel = true;
    }
});
