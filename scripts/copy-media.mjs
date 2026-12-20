import fs from "node:fs";

fs.rmSync("extensions/antigravity/media", { recursive: true, force: true });
fs.cpSync("dist/web", "extensions/antigravity/media", { recursive: true });
console.log("media copied from dist/web to extensions/antigravity/media");