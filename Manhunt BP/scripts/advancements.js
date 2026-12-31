import { world, system, EquipmentSlot } from "@minecraft/server";
import { state, save } from "./state.js";
import { alive, safely } from "./util.js";

const SOUND = "random.toast";
const SOUND_OPTIONS = { volume: 0.6, pitch: 1.0 };

/** @type {Record<string, [string, string[]]>} title and the items that unlock it */
const ITEMS = {
    stone_age: ["Stone Age", ["cobblestone", "cobbled_deepslate", "blackstone"]],
    upgrade: ["Getting an Upgrade", ["stone_pickaxe"]],
    iron: ["Acquire Hardware", ["iron_ingot"]],
    iron_pick: ["Isn't It Iron Pick", ["iron_pickaxe"]],
    lava: ["Hot Stuff", ["lava_bucket"]],
    obsidian: ["Ice Bucket Challenge", ["obsidian"]],
    diamonds: ["Diamonds!", ["diamond"]],
    blaze: ["Into Fire", ["blaze_rod"]],
    skull: ["Spooky Scary Skeleton", ["wither_skeleton_skull"]],
    debris: ["Hidden in the Depths", ["ancient_debris"]],
    breath: ["You Need a Mint", ["dragon_breath"]],
    elytra: ["Sky's the Limit", ["elytra"]],
    onions: ["Who is Cutting Onions?", ["crying_obsidian"]],
    hoe: ["Serious Dedication", ["netherite_hoe"]],
    tactical: ["Tactical Fishing", ["cod_bucket", "salmon_bucket", "tropical_fish_bucket", "pufferfish_bucket"]],
    axolotl: ["The Cutest Predator", ["axolotl_bucket"]],
    sniffer: ["Smells Interesting", ["sniffer_egg"]],
};

const OTHER = {
    suit_up: "Suit Up",
    diamond_armor: "Cover Me with Diamonds",
    netherite_armor: "Cover Me in Debris",
    fishy: "Fishy Business",
    nether: "We Need to Go Deeper",
    the_end: "The End?",
    fortress: "A Terrible Fortress",
    stronghold: "Eye Spy",
    bastion: "Those Were the Days",
    end_city: "The City at the End of the Game",
    trial: "Minecraft: Trial(s) Edition",
    getaway: "Remote Getaway",
    bubble: "Subspace Bubble",
    great_view: "Great View From Up Here",
    sleep: "Sweet Dreams",
    seedy: "A Seedy Place",
    lodestone: "Country Lode, Take Me Home",
    wax: "Wax On",
    glow: "Glow and Behold!",
    vault: "Under Lock and Key",
    beacon: "Bring Home the Beacon",
    wither: "Withering Heights",
    monster: "Monster Hunter",
    ghast: "Uneasy Alliance",
    fireball: "Return to Sender",
    deflect: "Not Today, Thank You",
    aim: "Take Aim",
    sniper: "Sniper Duel",
    betsy: "Ol' Betsy",
    bullseye: "Bullseye",
    dragon: "Free the End",
};

const ARMOR = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet];
const short = (typeId) => typeId.replace("minecraft:", "");
const has = (player, key) => state.advancements[player.id]?.includes(key) ?? false;
const active = (entity) =>
    state.phase === "running" && entity?.isValid && entity.typeId === "minecraft:player"
    && !state.blinded.includes(entity.id);

/** Players with a sound already on the way. */
const chiming = new Set();

/** Several advancements in the same moment play one sound. */
function chime(player) {
    if (chiming.has(player.id)) return;
    chiming.add(player.id);
    system.runTimeout(() => {
        safely("sound", () => {
            if (player.isValid) player.playSound(SOUND, SOUND_OPTIONS);
        });
        // Stay quiet until the first sound has finished.
        system.runTimeout(() => chiming.delete(player.id), 30);
    }, 2);
}

export function award(player, key) {
    if (state.blinded.includes(player.id)) return;
    const earned = (state.advancements[player.id] ??= []);
    if (earned.includes(key)) return;
    earned.push(key);
    save();
    const title = ITEMS[key]?.[0] ?? OTHER[key];
    const message = { rawtext: [{ text: `${player.name} has made the advancement §a[${title}]` }] };
    for (const other of world.getAllPlayers()) {
        if (!state.blinded.includes(other.id)) other.sendMessage(message);
    }
    chime(player);
}

// ---- Structures: scripts cannot ask "which structure is this?", so look around. ----

const FORTRESS = ["nether_brick", "nether_brick_fence", "nether_brick_stairs", "nether_brick_slab"];
const BASTION = ["polished_blackstone_bricks", "gilded_blackstone", "cracked_polished_blackstone_bricks"];
const END_CITY = ["purpur_block", "purpur_pillar", "purpur_stairs", "purpur_slab", "end_bricks"];
const TRIAL = ["tuff_bricks", "chiseled_tuff_bricks", "polished_tuff", "waxed_oxidized_cut_copper"];
const STRONGHOLD = ["stone_bricks", "mossy_stone_bricks", "cracked_stone_bricks", "stone_brick_stairs", "stone_brick_slab"];
const STRONGHOLD_MARKS = new Set(["mossy_stone_bricks", "cracked_stone_bricks", "infested_stone_bricks", "end_portal_frame"]);

const blockAt = (dimension, x, y, z) => {
    try {
        const block = dimension.getBlock({ x, y, z });
        return block ? short(block.typeId) : "";
    } catch {
        return ""; // unloaded or outside the world
    }
};

/** The first solid-looking block at or just under the player's feet. */
function floorUnder(player) {
    const { x, y, z } = player.location;
    for (const dy of [-0.1, -1.1]) {
        const id = blockAt(player.dimension, Math.floor(x), Math.floor(y + dy), Math.floor(z));
        if (id && id !== "air") return id;
    }
    return "";
}

function strongholdNearby(player) {
    const { x, y, z } = player.location;
    for (let dx = -4; dx <= 4; dx++) {
        for (let dy = -1; dy <= 3; dy++) {
            for (let dz = -4; dz <= 4; dz++) {
                const id = blockAt(player.dimension, Math.floor(x) + dx, Math.floor(y) + dy, Math.floor(z) + dz);
                if (STRONGHOLD_MARKS.has(id)) return true;
            }
        }
    }
    return false;
}

function scanPlace(player) {
    const floor = floorUnder(player);
    const { x, y, z } = player.location;
    const dimension = player.dimension.id;
    if (dimension === "minecraft:nether") {
        award(player, "nether");
        if (FORTRESS.includes(floor)
            || player.dimension.getEntities({ type: "minecraft:blaze", location: player.location, maxDistance: 24 }).length > 0) {
            award(player, "fortress");
        }
        if (BASTION.includes(floor)) award(player, "bastion");
    } else if (dimension === "minecraft:the_end") {
        award(player, "the_end");
        if (END_CITY.includes(floor)) award(player, "end_city");
        if (Math.hypot(x, z) > 700) award(player, "getaway");
    } else {
        if (y < 30 && TRIAL.includes(floor)) award(player, "trial");
        if (!has(player, "stronghold") && y < 50 && STRONGHOLD.includes(floor) && strongholdNearby(player)) {
            award(player, "stronghold");
        }
    }
}

/** id -> height where levitation began */
const liftStart = new Map();

/** Once a second during the match. */
export function scanAdvancements(player) {
    if (state.blinded.includes(player.id) || !alive(player)) return;
    const carried = new Set();
    const container = player.getComponent("minecraft:inventory").container;
    for (let i = 0; i < container.size; i++) {
        const item = container.getItem(i);
        if (item) carried.add(short(item.typeId));
    }
    const equipment = player.getComponent("minecraft:equippable");
    const worn = ARMOR.map((slot) => equipment?.getEquipment(slot)?.typeId ?? "");
    const offhand = equipment?.getEquipment(EquipmentSlot.Offhand)?.typeId;
    for (const id of [...worn, offhand]) if (id) carried.add(short(id));

    for (const [key, [, items]] of Object.entries(ITEMS)) {
        if (items.some((id) => carried.has(id))) award(player, key);
    }
    if (carried.has("fishing_rod") && ["cod", "salmon", "tropical_fish", "pufferfish"].some((f) => carried.has(f))) {
        award(player, "fishy");
    }
    if (worn.some((id) => id.startsWith("minecraft:iron_"))) award(player, "suit_up");
    if (worn.some((id) => id.startsWith("minecraft:diamond_"))) award(player, "diamond_armor");
    if (worn.every((id) => id.startsWith("minecraft:netherite_"))) award(player, "netherite_armor");
    if (player.isSleeping) award(player, "sleep");

    if (player.getEffect("levitation")) {
        if (!liftStart.has(player.id)) liftStart.set(player.id, player.location.y);
        if (player.location.y - liftStart.get(player.id) >= 50) award(player, "great_view");
    } else {
        liftStart.delete(player.id);
    }
    scanPlace(player);
}

// ---- Shield blocks: a raised shield that takes damage next to a projectile. ----

const PROJECTILES = new Set(["arrow", "thrown_trident", "fireball", "small_fireball", "wither_skull", "shulker_bullet", "llama_spit"]);
/** id -> damage on the raised shield last time we looked */
const shields = new Map();

export function watchShield(player) {
    if (has(player, "deflect")) return;
    const equipment = player.getComponent("minecraft:equippable");
    const shield = [EquipmentSlot.Offhand, EquipmentSlot.Mainhand]
        .map((slot) => equipment?.getEquipment(slot))
        .find((item) => item?.typeId === "minecraft:shield");
    if (!shield || !player.isSneaking) {
        shields.delete(player.id);
        return;
    }
    const damage = shield.getComponent("minecraft:durability")?.damage ?? 0;
    const before = shields.get(player.id);
    shields.set(player.id, damage);
    if (before === undefined || damage <= before) return;
    const near = player.dimension.getEntities({ location: player.location, maxDistance: 6 });
    if (near.some((e) => PROJECTILES.has(short(e.typeId)))) award(player, "deflect");
}

// ---- Combat ----

world.afterEvents.projectileHitEntity.subscribe((event) => {
    const { source, projectile } = event;
    if (!active(source)) return;
    safely("projectile", () => {
        const hit = event.getEntityHit()?.entity;
        if (!hit || hit.id === source.id) return;
        if (short(projectile.typeId) === "arrow") award(source, "aim");
    });
});

world.afterEvents.projectileHitBlock.subscribe((event) => {
    const { source } = event;
    if (!active(source)) return;
    safely("target", () => {
        if (short(event.getBlockHit().block.typeId) === "target") award(source, "bullseye");
    });
});

world.afterEvents.entitySpawn.subscribe(({ entity }) => {
    if (state.phase !== "running") return;
    safely("spawned", () => {
        if (!entity.isValid) return;
        if (entity.typeId === "minecraft:wither") {
            for (const player of entity.dimension.getPlayers({ location: entity.location, maxDistance: 32 })) {
                if (active(player)) award(player, "wither");
            }
        }
        if (entity.typeId !== "minecraft:arrow") return;
        const owner = entity.getComponent("minecraft:projectile")?.owner;
        if (!active(owner)) return;
        const held = owner.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
        if (held?.typeId === "minecraft:crossbow") award(owner, "betsy");
    });
});

world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
    const killer = /** @type {any} */ (damageSource.damagingEntity);
    if (!active(killer)) return;
    safely("kill", () => {
        const dead = short(deadEntity.typeId);
        const projectile = damageSource.damagingProjectile?.isValid
            ? short(damageSource.damagingProjectile.typeId) : "";
        if (dead === "ghast") {
            if (deadEntity.dimension.id === "minecraft:overworld") award(killer, "ghast");
            if (projectile === "fireball") award(killer, "fireball");
        }
        if (dead === "skeleton" && projectile === "arrow") {
            const a = killer.location;
            const b = deadEntity.location;
            if (Math.hypot(a.x - b.x, a.z - b.z) >= 50) award(killer, "sniper");
        }
        if (deadEntity.getComponent("minecraft:type_family")?.hasTypeFamily("monster")) award(killer, "monster");
    });
});

// ---- Things done to blocks ----

world.afterEvents.playerPlaceBlock.subscribe(({ player, block }) => {
    if (active(player) && short(block.typeId) === "beacon") award(player, "beacon");
});

world.afterEvents.playerInteractWithBlock.subscribe(({ player, block, beforeItemStack }) => {
    if (!active(player) || !beforeItemStack) return;
    safely("interact", () => {
        const item = short(beforeItemStack.typeId);
        const target = short(block.typeId);
        if (target === "farmland" && /(_seeds|^carrot$|^potato$|pitcher_pod)$/.test(item)) award(player, "seedy");
        if (target === "lodestone" && item === "compass") award(player, "lodestone");
        if (item === "honeycomb" && target.includes("copper")) award(player, "wax");
        if (item === "glow_ink_sac" && target.includes("sign")) award(player, "glow");
        if (target === "vault" && item.endsWith("trial_key")) award(player, "vault");
    });
});

// Nether travel distance, for Subspace Bubble.
const netherEntry = new Map();
world.afterEvents.playerDimensionChange.subscribe(({ player, fromDimension, fromLocation, toDimension, toLocation }) => {
    if (!active(player)) return;
    if (fromDimension.id === "minecraft:overworld" && toDimension.id === "minecraft:nether") {
        netherEntry.set(player.id, fromLocation);
    } else if (fromDimension.id === "minecraft:nether" && toDimension.id === "minecraft:overworld") {
        const entry = netherEntry.get(player.id);
        if (entry && Math.hypot(toLocation.x - entry.x, toLocation.z - entry.z) >= 7000) award(player, "bubble");
    }
});
