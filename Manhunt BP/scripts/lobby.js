import { world, system } from "@minecraft/server";
import { state, save } from "./state.js";
import { alive, effect, safely, setControls, RUNNER_TAG } from "./util.js";
import { removeCompass } from "./compass.js";

export const RADIUS = 10;
const BOSSES = new Set(["minecraft:ender_dragon", "minecraft:wither"]);
const waiting = () => state.phase === "lobby";
const isRunner = (entity) => entity.hasTag(RUNNER_TAG);
const restricted = (player) => waiting() && !isRunner(player);

/** id -> last position inside the lobby circle */
const lastInside = new Map();

export function setWorldRunning(running) {
    world.gameRules.doDayLightCycle = running;
    world.gameRules.doWeatherCycle = running;
    world.gameRules.doMobSpawning = running;
    world.gameRules.pvp = true; // runners must be able to strike first
}

/** Called once a second while waiting for a runner to make the first move. */
export function holdPlayer(player) {
    setControls(player, true);
    removeCompass(player);
    effect(player, "resistance", 60, 255);
    effect(player, "saturation", 60, 0);
    if (isRunner(player)) player.removeEffect("weakness");
    else effect(player, "weakness", 60, 255); // no damage from attacks
}

export function releasePlayer(player) {
    setControls(player, true);
    for (const id of ["resistance", "weakness", "saturation"]) player.removeEffect(id);
}

/** Invisible lobby: keep everyone but runners within 10 blocks of the origin. */
export function keepInLobby() {
    if (!waiting()) return;
    const players = world.getAllPlayers();
    if (!state.origin) {
        const first = players[0];
        if (!first || !alive(first)) return;
        const { x, y, z } = first.location;
        state.origin = { x, y, z, dimension: first.dimension.id };
        lastInside.clear();
        save();
    }
    const origin = state.origin;
    for (const player of players) {
        if (!alive(player) || isRunner(player) || state.blinded.includes(player.id)) continue;
        safely("lobby border", () => {
            const { x, y, z } = player.location;
            const inside = player.dimension.id === origin.dimension
                && Math.hypot(x - origin.x, z - origin.z) <= RADIUS;
            if (inside) {
                lastInside.set(player.id, { x, y, z });
                return;
            }
            player.teleport(lastInside.get(player.id) ?? origin, { dimension: world.getDimension(origin.dimension) });
            player.onScreenDisplay.setActionBar("§eStay near the start until the match begins.");
        });
    }
}

// Spawners and the like. Runner and named entities are left alone, after a short
// delay so another pack has time to tag what it spawns.
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
    if (!waiting()) return;
    system.runTimeout(() => {
        safely("block spawn", () => {
            if (!waiting() || !entity.isValid || BOSSES.has(entity.typeId)) return;
            if (isRunner(entity) || entity.nameTag) return;
            if (entity.getComponent("minecraft:type_family")?.hasTypeFamily("monster")) entity.remove();
        });
    }, 20);
});

world.beforeEvents.playerBreakBlock.subscribe((event) => {
    if (restricted(event.player)) event.cancel = true;
});
world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    if (restricted(event.player)) event.cancel = true;
});
world.beforeEvents.playerInteractWithEntity.subscribe((event) => {
    if (restricted(event.player)) event.cancel = true;
});
world.beforeEvents.itemUse.subscribe((event) => {
    if (restricted(event.source)) event.cancel = true;
});
