import { ROOT, openChannel, options, panel } from "./common.js";
import { guessKey } from "./model.js";
import { objects, describe, readObject, receiveObject } from "./r-session.js";

let cleanup;
export function connect(room) {
  const denr = window.denr;
  if (!denr?.env?.tools || !denr?.session?.withR)
    throw Error("Open the helper in the DENR desktop workspace.");
  cleanup?.();
  let css = document.getElementById("rumb-bridge-style");
  if (!css) {
    css = document.createElement("link");
    css.id = "rumb-bridge-style";
    css.rel = "stylesheet";
    css.href = ROOT + "bridge.css";
    document.head.append(css);
  }
  const button = document.createElement("button");
  button.className = "denr-bridge-trigger";
  button.textContent = "Send to RUMB";
  button.disabled = true;
  denr.env.tools.append(button);
  denr.shell.show("env");
  const ui = panel("Send to RUMB", "Send to RUMB");
  const obj = ui.field("R data frame or sf object"),
    field = ui.field("Map field");
  const target = ui.field("RUMB boundary layer"),
    from = ui.field("R join key"),
    to = ui.field("Map join key");
  const name = ui.field("Layer name", "input");
  name.required = true;
  const mode = ui.field("When this object and layer name already exist");
  options(
    mode,
    [
      ["update", "Update existing bridge layer"],
      ["new", "Send as a new layer"],
    ],
    "update",
  );
  let catalog,
    meta,
    epoch = 0;
  const channel = openChannel(
    room,
    "denr",
    async (action, value) => {
      if (action !== "object") throw Error("Unknown DENR action.");
      return receiveObject(value);
    },
    (online) => {
      button.disabled = !online;
      button.title = online
        ? "Choose an R object to map"
        : "Open the paired RUMB bridge page.";
    },
  );
  cleanup = () => {
    epoch++;
    channel.close();
    ui.dialog.remove();
    button.remove();
  };
  function keys() {
    const l = catalog.list.find((l) => l.id === target.value);
    if (!l) return;
    const preferred = l.fields.includes(from.value) ? from.value : l.defaultKey;
    options(
      to,
      [
        [JSON.stringify(null), "Feature ID"],
        ...l.fields.map((k) => [JSON.stringify(k), k]),
      ],
      JSON.stringify(preferred),
    );
  }
  async function showObject() {
    const ticket = ++epoch;
    ui.submit.disabled = true;
    meta = null;
    const info = await describe(obj.value);
    if (ticket !== epoch) return;
    meta = info;
    name.value = obj.value;
    options(
      field,
      [["", "Single symbol"], ...info.names.map((k) => [k, k])],
      info.numeric.find((k) => !/(^id$|geoid|fips|_id$)/i.test(k)) || "",
    );
    for (const s of [target, from, to]) s.parentElement.hidden = info.geometry;
    options(
      from,
      info.names.map((k) => [k, k]),
      guessKey(info.names),
    );
    keys();
    ui.status(
      info.geometry
        ? "The object’s geometry will be mapped in longitude and latitude."
        : "Join keys must identify one feature per row. Text keys preserve leading zeros.",
    );
    ui.submit.disabled = false;
  }
  const fail = (e) => {
    ui.status(e.message, true);
    ui.submit.disabled = true;
  };
  obj.onchange = () => showObject().catch(fail);
  target.onchange = from.onchange = keys;
  button.onclick = async () => {
    ui.dialog.showModal();
    ui.submit.disabled = true;
    ui.status("Reading the R session and map layers…");
    try {
      const [names, layers] = await Promise.all([
        objects(),
        channel.request("targets"),
      ]);
      catalog = layers;
      options(
        target,
        layers.list.map((l) => [l.id, l.name]),
        layers.preferred,
      );
      const previous = obj.value;
      options(
        obj,
        names.map((n) => [n, n]),
        previous,
      );
      if (!names.length)
        throw Error(
          "Create a data frame or sf object in DENR, then reopen this form.",
        );
      await showObject();
    } catch (e) {
      fail(e);
    }
  };
  ui.handle(async () => {
    if (!meta || !name.value.trim())
      throw Error("Choose an object and enter a layer name.");
    const payload = {
      object: obj.value,
      name: name.value.trim(),
      mode: mode.value,
      field: field.value,
      numeric: meta.numeric.includes(field.value),
      region: catalog.region,
      kind: meta.geometry ? "geometry" : "table",
      target: meta.geometry ? null : target.value,
      key: from.value,
      mapKey: meta.geometry ? null : JSON.parse(to.value),
    };
    ui.status("Preparing the R object and sending it to RUMB…");
    const useParquet = !!(
      channel.peerCapabilities?.parquet && catalog?.capabilities?.parquet
    );
    const encoded = await readObject(payload.object, meta.geometry, useParquet);
    if (encoded.parquet) payload.parquet = encoded.parquet;
    else payload.data = encoded.data;
    const receipt = await channel.request("layer", payload);
    denr.consoleView.system(receipt);
    ui.dialog.close();
  });
  return true;
}
