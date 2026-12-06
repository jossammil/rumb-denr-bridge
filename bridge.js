import { openChannel, options, panel } from "./common.js";
import { targets, putLayer, exportLayer, usable } from "./map.js";
import { setupLink } from "./setup.js";

const $ = (id) => document.getElementById(id);
const room = crypto.randomUUID();
let paired = false;
function app() {
  const a = $("map").contentWindow?.rumb?.app;
  if (!a) throw Error("Wait for RUMB to finish opening.");
  return a;
}
function mapBridge() {
  return $("map").contentWindow?.rumb?.bridge || null;
}
function note(message, error = false) {
  $("activity").textContent = message;
  $("activity").dataset.error = String(error);
}
const channel = openChannel(
  room,
  "map",
  async (action, payload) => {
    const b = mapBridge();
    if (action === "targets") return b ? b.targets() : targets(app());
    if (action === "layer") {
      const msg = b ? (await b.putLayer(payload)).message : await putLayer(app(), payload);
      note(msg);
      return msg;
    }
    throw Error("Unknown map action.");
  },
  (online) => {
    paired = online;
    $("connection").textContent = online
      ? "DENR connected"
      : "Helper disconnected";
    $("send-to-denr").disabled = !online;
    note(
      online
        ? "Choose a layer or select features on the map to send them to DENR."
        : "Open the setup link and run its helper in DENR.",
    );
  },
);
try {
  const url = await setupLink(room);
  $("open-denr").href = url;
  $("copy-link").disabled = false;
  $("copy-link").onclick = async () => {
    try {
      await navigator.clipboard.writeText(url);
      note("Setup link copied. Paste it into your open DENR tab.");
    } catch {
      window.prompt("Copy this link into your DENR tab.", url);
    }
  };
} catch (e) {
  note("Could not create the setup link. " + e.message, true);
}
$("help").onclick = () => $("instructions").showModal();
const ui = panel("Send to DENR", "Send to DENR");
const scope = ui.field("Features");
const format = ui.field("Send as");
options(
  format,
  [
    ["table", "Data frame · attributes only"],
    ["geometry", "sf object · attributes and geometry"],
  ],
  "table",
);
const name = ui.field("R object name", "input");
name.required = true;
let layerId, region;
$("send-to-denr").onclick = () => {
  try {
    const a = app(),
      l = a.layer();
    if (!usable(l)) throw Error("Choose a vector layer with loaded features.");
    const n = a.selection().length;
    layerId = l.id;
    region = a.catalog.region.id;
    const choices = [
      [
        "all",
        "All " + l.collection.features.length.toLocaleString() + " features",
      ],
    ];
    if (n) choices.unshift(["selected", n.toLocaleString() + " selected"]);
    options(scope, choices, n ? "selected" : "all");
    name.value =
      "rumb_" +
      l.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/_+$/, "");
    ui.status(
      l.name + ". Existing R objects are kept; a new name is chosen if needed.",
    );
    ui.dialog.showModal();
  } catch (e) {
    note(e.message, true);
  }
};
ui.handle(async () => {
  const a = app(),
    l = a.layer();
  if (!paired || l.id !== layerId || region !== a.catalog.region.id)
    throw Error("The map or connection changed. Reopen this form.");
  if (!/^[A-Za-z][A-Za-z0-9._]*$/.test(name.value))
    throw Error(
      "Use a name beginning with a letter, with letters, digits, dots or underscores.",
    );
  ui.status("Sending to DENR…");
  const b = mapBridge();
  const payload = b
    ? await b.exportLayer({
        layerId,
        selected: scope.value === "selected",
        format: format.value,
        transport: "auto",
        peerParquet: !!channel.peerCapabilities?.parquet,
      })
    : await exportLayer(
        a,
        l,
        scope.value === "selected",
        format.value === "geometry",
      );
  const receipt = await channel.request("object", {
    ...payload,
    name: name.value,
  });
  ui.dialog.close();
  note(receipt);
});
