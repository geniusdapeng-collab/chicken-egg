import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { gameArt } from "./demo/art-assets.mjs";

const port = Number(process.argv[2] ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new RangeError("端口必须在 1 至 65535 之间");
}
const assets = new Map([
  ["/", ["./demo/index.html", "text/html"]],
  ["/demo.css", ["./demo/demo.css", "text/css"]],
  ["/visuals.css", ["./demo/visuals.css", "text/css"]],
  ["/visuals.mjs", ["./demo/visuals.mjs", "text/javascript"]],
  ["/story.css", ["./demo/story.css", "text/css"]],
  ["/story-content.mjs", ["./demo/story-content.mjs", "text/javascript"]],
  ["/trap-lessons.mjs", ["./demo/trap-lessons.mjs", "text/javascript"]],
  ["/pastoral.css", ["./demo/pastoral.css", "text/css"]],
  ["/shop-journey.mjs", ["./demo/shop-journey.mjs", "text/javascript"]],
  ["/transfer.css", ["./demo/transfer.css", "text/css"]],
  ["/transfer-practice.mjs", ["./demo/transfer-practice.mjs", "text/javascript"]],
  ["/transfer-study.mjs", ["./transfer-study.mjs", "text/javascript"]],
  ["/market-first.mjs", ["./market-first.mjs", "text/javascript"]],
  ["/market-first-ui.mjs", ["./demo/market-first-ui.mjs", "text/javascript"]],
  ["/market-first.css", ["./demo/market-first.css", "text/css"]],
  ["/first-week.mjs", ["./first-week.mjs", "text/javascript"]],
  ["/first-week-study.mjs", ["./first-week-study.mjs", "text/javascript"]],
  ["/first-week-ui.mjs", ["./demo/first-week-ui.mjs", "text/javascript"]],
  ["/first-week-study-ui.mjs", ["./demo/first-week-study-ui.mjs", "text/javascript"]],
  ["/first-week.css", ["./demo/first-week.css", "text/css"]],
  ["/sounds.mjs", ["./demo/sounds.mjs", "text/javascript"]],
  ["/app.mjs", ["./demo/app.mjs", "text/javascript"]],
  ["/game.mjs", ["./game.mjs", "text/javascript"]],
  ["/scenarios.mjs", ["./scenarios.mjs", "text/javascript"]],
  ["/game-save.mjs", ["./game-save.mjs", "text/javascript"]],
  ["/simulation-worker.mjs", ["./demo/simulation-worker.mjs", "text/javascript"]],
  ...Object.entries(gameArt).map(([url, file]) => [url, [file, "image/webp"]]),
]);

const server = createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  const file = assets.get(request.url.split("?", 1)[0]);
  if (!file) {
    response.writeHead(404).end();
    return;
  }
  const [path, mime] = file;
  try {
    const data = await readFile(new URL(path, import.meta.url));
    const contentType = mime.startsWith("text/") ? mime + "; charset=utf-8" : mime;
    response.writeHead(200, { "Content-Type": contentType, "Content-Length": data.length });
    response.end(request.method === "HEAD" ? undefined : data);
  } catch (error) {
    console.error("无法读取试玩资源", error);
    response.writeHead(500).end();
  }
});
server.listen(port, "127.0.0.1", () => console.log("小鸡下蛋试玩：http://127.0.0.1:" + port));
