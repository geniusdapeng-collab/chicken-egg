import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new RangeError("端口必须在 1 至 65535 之间");
}
const assets = new Map([
  ["/", ["./demo/index.html", "text/html"]],
  ["/demo.css", ["./demo/demo.css", "text/css"]],
  ["/app.mjs", ["./demo/app.mjs", "text/javascript"]],
  ["/game.mjs", ["./game.mjs", "text/javascript"]],
  ["/scenarios.mjs", ["./scenarios.mjs", "text/javascript"]],
  ["/game-save.mjs", ["./game-save.mjs", "text/javascript"]],
  ["/simulation-worker.mjs", ["./demo/simulation-worker.mjs", "text/javascript"]],
]);

const server = createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  const file = assets.get(request.url);
  if (!file) {
    response.writeHead(404).end();
    return;
  }
  const [path, mime] = file;
  try {
    const data = await readFile(new URL(path, import.meta.url));
    response.writeHead(200, { "Content-Type": mime + "; charset=utf-8", "Content-Length": data.length });
    response.end(request.method === "HEAD" ? undefined : data);
  } catch (error) {
    console.error("无法读取试玩资源", error);
    response.writeHead(500).end();
  }
});
server.listen(port, "127.0.0.1", () => console.log("小鸡下蛋试玩：http://127.0.0.1:" + port));
