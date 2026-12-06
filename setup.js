import { ROOT, DENR } from "./common.js";
export async function setupLink(room) {
  const bootstrap =
    "import(" +
    JSON.stringify(ROOT + "denr.js") +
    ").then(m => { m.connect(" +
    JSON.stringify(room) +
    "); return true; })";
  const script =
    "webr::eval_js(" + JSON.stringify(bootstrap) + ", await = TRUE)\n";
  const text = JSON.stringify({ v: 1, files: [["rumb_bridge.R", script]] });
  const packed = new Blob([text])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  const bytes = new Uint8Array(await new Response(packed).arrayBuffer());
  const payload = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  return DENR + "#share=" + payload;
}
