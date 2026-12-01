const files = ["welcome", "map", "coop", "care", "chick", "egg", "father", "mother", "weasel"];

export const gameArt = Object.fromEntries(files.map((name) => ["/art/" + name + ".webp", "./demo/art/" + name + ".webp"]));
