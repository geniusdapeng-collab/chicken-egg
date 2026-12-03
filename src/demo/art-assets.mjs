const files = ["welcome", "map", "coop", "care", "chick", "egg", "father", "mother", "weasel", "pastoral-hero", "pastoral-market", "pastoral-trial", "pastoral-group"];

export const gameArt = Object.fromEntries(files.map((name) => ["/art/" + name + ".webp", "./demo/art/" + name + ".webp"]));
