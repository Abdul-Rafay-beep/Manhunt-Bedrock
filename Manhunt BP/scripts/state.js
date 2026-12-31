import { world } from "@minecraft/server";

const KEY = "manhunt:state";

/** @returns {any} */
function fresh() {
    return {
        phase: "lobby",   // lobby | running | ended
        elapsed: 0,       // ticks since start
        runners: {},      // id -> { name, alive, kills, time, critical, icu, low, trail: { dimensionId: {x,y,z} } }
        hunters: {},      // id -> { name, deaths, kills }
        origin: null,     // lobby centre { x, y, z, dimension }
        winner: null,     // "runners" | "hunters"
        countdown: 0,     // ticks until everyone is gathered
        anchor: null,     // { x, y, z, dimension, playerId }
        pending: [],      // ids still to be teleported after the match
        blinded: [],      // ids of eliminated runners whose screen is not fixed yet
        advancements: {}, // id -> [keys]
    };
}

/** Shared, mutable game state. */
export const state = fresh();

export function load() {
    const raw = world.getDynamicProperty(KEY);
    if (typeof raw !== "string") return;
    try {
        Object.assign(state, JSON.parse(raw));
    } catch (error) {
        console.warn(`[Manhunt] Saved state is unreadable: ${error}`);
    }
}

export function save() {
    world.setDynamicProperty(KEY, JSON.stringify(state));
}

/** New match / lobby. Blinded players are kept so they still get restored. */
export function reset() {
    Object.assign(state, fresh(), { blinded: state.blinded });
}
