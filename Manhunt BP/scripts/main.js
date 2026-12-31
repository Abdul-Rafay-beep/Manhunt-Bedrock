import { world, system } from "@minecraft/server";
import { state, load, save } from "./state.js";
import { safely } from "./util.js";
import { recordTrails, updateCompass } from "./compass.js";
import { holdPlayer, keepInLobby, setWorldRunning } from "./lobby.js";
import { scanAdvancements, watchShield } from "./advancements.js";
import { checkRunnerLeft, matchTick, resetMatch, startMatch, trackHealth } from "./match.js";

system.afterEvents.scriptEventReceive.subscribe(({ id }) => {
    if (id === "manhunt:start") startMatch();
    else if (id === "manhunt:reset") resetMatch();
});

function startLoops() {
    load();
    if (state.phase === "lobby") setWorldRunning(false);

    // Compass (hunters only), lobby border, shield blocks
    system.runInterval(() => {
        safely("border", keepInLobby);
        safely("runner left", checkRunnerLeft);
        if (state.phase === "lobby") return;
        if (state.phase === "running") {
            safely("trails", recordTrails);
            safely("health", () => trackHealth(2));
        }
        for (const player of world.getAllPlayers()) {
            if (state.blinded.includes(player.id)) continue;
            if (state.phase === "running") safely("shield", () => watchShield(player));
            if (!state.runners[player.id]) safely("compass", () => updateCompass(player));
        }
    }, 2);

    // Game rules, eliminated runners, end of match
    system.runInterval(() => safely("match", matchTick), 5);

    // Lobby freeze, advancements, clock, autosave
    system.runInterval(() => {
        const players = world.getAllPlayers();
        if (state.phase === "lobby") {
            for (const player of players) safely("lobby", () => holdPlayer(player));
        } else if (state.phase === "running") {
            for (const player of players) safely("advancements", () => scanAdvancements(player));
        }
    }, 20);

    let last = system.currentTick;
    system.runInterval(() => {
        const now = system.currentTick;
        if (state.phase === "running") {
            state.elapsed += now - last;
            save();
        }
        last = now;
    }, 20);
}

world.afterEvents.worldLoad.subscribe(startLoops);
