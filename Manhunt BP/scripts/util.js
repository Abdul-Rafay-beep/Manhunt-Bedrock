import { world, system, GameMode, InputPermissionCategory, HudVisibility } from "@minecraft/server";

export const RUNNER_TAG = "runner";

export function alive(player) {
    const health = player.getComponent("minecraft:health");
    return !health || health.currentValue > 0;
}

export function findPlayer(id) {
    return world.getAllPlayers().find((p) => p.id === id);
}

export function setControls(player, movement, camera = true) {
    player.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, movement);
    player.inputPermissions.setPermissionCategory(InputPermissionCategory.Camera, camera);
}

export function formatTime(ticks) {
    const total = Math.floor(ticks / 20);
    const h = Math.floor(total / 3600);
    const m = String(Math.floor(total / 60) % 60).padStart(2, "0");
    const s = String(total % 60).padStart(2, "0");
    return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
}

export function effect(player, id, ticks, amplifier = 0) {
    player.addEffect(id, ticks, { amplifier, showParticles: false });
}

export function blacken(player) {
    player.camera.fade({
        fadeColor: { red: 0, green: 0, blue: 0 },
        fadeTime: { fadeInTime: 0, holdTime: 5, fadeOutTime: 0.5 },
    });
}

/** Undo everything done to an eliminated runner. */
export function unblind(player) {
    player.setGameMode(GameMode.Survival);
    setControls(player, true);
    player.camera.clear();
    player.camera.fade({
        fadeColor: { red: 0, green: 0, blue: 0 },
        fadeTime: { fadeInTime: 0, holdTime: 0, fadeOutTime: 0.5 },
    });
    player.onScreenDisplay.setHudVisibility(HudVisibility.Reset);
}

/** Run a task for one player without letting an error stop the others. */
export function safely(label, task) {
    try {
        task();
    } catch (error) {
        console.warn(`[Manhunt] ${label} (tick ${system.currentTick}): ${error}`);
    }
}
