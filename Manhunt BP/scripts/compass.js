import { world, system, ItemStack, ItemLockMode, EquipmentSlot } from "@minecraft/server";
import { state } from "./state.js";
import { alive } from "./util.js";

const FRAMES = 32;
const STEP = 360 / FRAMES;
// Swapping the item in the main hand replays the equip animation, so the needle
// there moves at most once per this many ticks (20 ticks = 1 second).
const MAIN_HAND_DELAY = 30;
const idOf = (frame) => (frame === 0 ? "manhunt:compass" : `manhunt:compass${frame}`);
const COMPASS_IDS = new Set(Array.from({ length: FRAMES }, (_, i) => idOf(i)));

/** id -> frame currently shown */
const frames = new Map();
/** id -> tick when the main-hand needle last moved */
const handMoved = new Map();

function createCompass(typeId) {
    const item = new ItemStack(typeId, 1);
    // These two cannot be declared in item JSON on Bedrock.
    item.keepOnDeath = true;
    item.lockMode = ItemLockMode.inventory;
    return item;
}

/** Every compass the player has, as { item, index, set(stack) }. Offhand has index -1. */
function compassSlots(player) {
    const found = [];
    const equipment = player.getComponent("minecraft:equippable");
    const offhand = equipment?.getEquipment(EquipmentSlot.Offhand);
    if (offhand && COMPASS_IDS.has(offhand.typeId)) {
        found.push({ item: offhand, index: -1, set: (stack) => equipment.setEquipment(EquipmentSlot.Offhand, stack) });
    }
    const container = player.getComponent("minecraft:inventory").container;
    for (let i = 0; i < container.size; i++) {
        const item = container.getItem(i);
        if (item && COMPASS_IDS.has(item.typeId)) {
            found.push({ item, index: i, set: (stack) => container.setItem(i, stack) });
        }
    }
    return found;
}

const cursorCompass = (player) => {
    const item = player.getComponent("minecraft:cursor_inventory")?.item;
    return item !== undefined && COMPASS_IDS.has(item.typeId);
};

/** Runners and lobby players carry no compass. */
export function removeCompass(player) {
    for (const slot of compassSlots(player)) slot.set(undefined);
    if (cursorCompass(player)) player.getComponent("minecraft:cursor_inventory").clear();
}

/** Make sure a hunter has exactly one compass. New ones go to the offhand if it is free. */
export function ensureCompass(player) {
    const slots = compassSlots(player);
    const onCursor = cursorCompass(player);
    for (const extra of slots.slice(onCursor ? 0 : 1)) extra.set(undefined);
    if (slots.length > 0 || onCursor) return;

    const equipment = player.getComponent("minecraft:equippable");
    if (equipment && !equipment.getEquipment(EquipmentSlot.Offhand)) {
        equipment.setEquipment(EquipmentSlot.Offhand, createCompass(idOf(0)));
        return;
    }
    const container = player.getComponent("minecraft:inventory").container;
    for (let i = 0; i < container.size; i++) {
        if (!container.getItem(i)) {
            container.setItem(i, createCompass(idOf(0)));
            return;
        }
    }
    // Inventory full: move the item in the last hotbar slot to the ground.
    const moved = container.getItem(8);
    if (moved) player.dimension.spawnItem(moved, player.location);
    container.setItem(8, createCompass(idOf(0)));
}

/** The runner's entity, if it is loaded right now. */
export function runnerEntity(id) {
    const entity = world.getEntity(id);
    return entity?.isValid ? entity : undefined;
}

/** Remember where each living runner was last seen in each dimension. */
export function recordTrails() {
    for (const [id, runner] of Object.entries(state.runners)) {
        if (!runner.alive) continue;
        const entity = runnerEntity(id);
        if (entity && alive(entity)) {
            const { x, y, z } = entity.location;
            runner.trail[entity.dimension.id] = { x, y, z };
        }
    }
}

/** Nearest runner (or runner footprint) in the player's dimension. */
function findTarget(player) {
    const here = player.dimension.id;
    let best;
    for (const [id, runner] of Object.entries(state.runners)) {
        if (!runner.alive) continue;
        const entity = runnerEntity(id);
        // An offline player leaves no target; an unloaded mob keeps its footprint.
        if (!entity && runner.isPlayer !== false) continue;
        const live = entity !== undefined && entity.dimension.id === here && alive(entity);
        const location = live ? entity.location : runner.trail[here];
        if (!location) continue;
        const distance = Math.hypot(
            location.x - player.location.x,
            location.y - player.location.y,
            location.z - player.location.z
        );
        if (!best || distance < best.distance) {
            best = { location, distance };
        }
    }
    return best;
}

/**
 * Degrees anticlockwise from where the player looks.
 * Minecraft yaw: 0 = +Z, growing clockwise.
 */
function angleTo(player, location) {
    const dx = location.x - player.location.x;
    const dz = location.z - player.location.z;
    const angle = (Math.atan2(dx, dz) * 180) / Math.PI + player.getRotation().y;
    return ((angle % 360) + 360) % 360;
}

function frameFor(player, angle) {
    const current = frames.get(player.id) ?? 0;
    if (angle === undefined) return (current + 1) % FRAMES; // spin: nothing to track
    // Small dead zone so the needle does not flicker between two frames.
    const off = Math.abs(((angle - current * STEP + 540) % 360) - 180);
    return off <= STEP * 0.65 ? current : Math.round(angle / STEP) % FRAMES;
}

export function updateCompass(player) {
    if (!alive(player)) return;
    ensureCompass(player);

    const target = findTarget(player);
    const angle = target ? angleTo(player, target.location) : undefined;
    const frame = frameFor(player, angle);
    frames.set(player.id, frame);

    for (const slot of compassSlots(player)) {
        const item = slot.item;
        const selected = slot.index === player.selectedSlotIndex;
        const wanted = idOf(frame);
        const unprotected = !item.keepOnDeath || item.lockMode !== ItemLockMode.inventory;
        const waiting = selected
            && system.currentTick - (handMoved.get(player.id) ?? -MAIN_HAND_DELAY) < MAIN_HAND_DELAY;
        if (unprotected || (item.typeId !== wanted && !waiting)) {
            slot.set(createCompass(wanted));
            if (selected) handMoved.set(player.id, system.currentTick);
        }
    }
}

world.afterEvents.playerDimensionChange.subscribe(({ player, fromDimension, fromLocation }) => {
    const runner = state.runners[player.id];
    if (state.phase === "running" && runner?.alive) {
        const { x, y, z } = fromLocation;
        runner.trail[fromDimension.id] = { x, y, z };
    }
});
