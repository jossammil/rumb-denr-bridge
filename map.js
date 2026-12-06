import { checkedRows, checkBytes } from "./common.js";
import {
  featureId,
  fieldsOf,
  rowsOf,
  guessKey,
  joinTable,
  geometryFeatures,
  uniqueName,
} from "./model.js";

export function usable(layer) {
  return (
    layer?.collection?.features?.length &&
    !layer.raster &&
    !layer.web?.raster &&
    !layer.meta?.tiled &&
    !layer.tiled
  );
}

export function targets(app) {
  const ids = new Set([app.ref.id, ...app.state.stack.map((e) => e.id)]);
  const list = [];
  for (const id of ids) {
    const layer = app.layerById(id);
    if (!usable(layer)) continue;
    const fields = fieldsOf(rowsOf(layer.collection.features));
    list.push({
      id,
      name: layer.name,
      fields,
      defaultKey: fields.find((f) => /^(geoid|fips)$/i.test(f)) ?? null,
    });
  }
  const active = app.layer();
  return {
    list,
    region: app.catalog.region.id,
    preferred: active?.denrBridge?.target || active?.id || app.ref.id,
  };
}

export async function putLayer(app, p) {
  if (app.editing)
    throw Error("Finish the current RUMB edit session before sending a layer.");
  if (p.region !== app.catalog.region.id)
    throw Error("The RUMB region changed. Reopen Send to RUMB.");
  const base = p.target && app.layerById(p.target);
  let features,
    reference = false;
  if (p.kind === "table") {
    if (!usable(base))
      throw Error(
        "The target layer is unavailable. Choose a loaded boundary layer.",
      );
    features = joinTable(p.data, p.key, base.collection, p.mapKey);
    reference = base.id === app.ref.id || !!base.reference;
    if (reference)
      for (const f of features) f.properties[app.ref.idField] = String(f.id);
  } else if (p.kind === "geometry") {
    features = geometryFeatures(p.data);
  } else throw Error("Unsupported transfer type.");
  const name = String(p.name || "").trim();
  if (!name) throw Error("Enter a layer name.");
  const previous =
    p.mode === "update" &&
    app.state.layers.find(
      (l) =>
        l.denrBridge?.object === p.object &&
        (l.denrBridge.requestedName ?? l.name) === name,
    );
  const displayName = previous
    ? previous.name
    : uniqueName(
        name,
        app.state.stack
          .map((e) => app.layerById(e.id)?.name)
          .concat(app.state.layers.map((l) => l.name)),
      );
  const collection = { type: "FeatureCollection", features };
  checkBytes(new Blob([JSON.stringify(collection)]).size);
  const layer = {
    id: previous?.id ?? crypto.randomUUID(),
    name: displayName,
    collection,
    reference,
    preferredMeasure: p.numeric ? p.field : "",
    source: "DENR",
    denrBridge: {
      object: p.object,
      requestedName: name,
      target: p.target || null,
    },
  };
  if (previous) {
    app.analysis.cancel();
    app.ws.graphs.delete(previous.id + "-queen");
    app.ws.graphs.delete(previous.id + "-rook");
    app.atlas.removeLayer(previous.id);
    app.store.set({
      layers: app.state.layers.map((l) => (l.id === previous.id ? layer : l)),
    });
    app.focusLayer(layer.id);
    // A refresh can change both feature identities and the geometry type.
    app.store.set({ selected: null, picks: [] });
  } else {
    app.addLayer(layer, app.state.sql);
  }
  app.store.set({
    category: (!p.numeric && p.field) || null,
    categoryStyle: null,
    symbolRules: null,
    classEdits: null,
  });
  await app.setMeasure(p.numeric ? p.field : "");
  return (
    (previous ? "Updated " : "Added ") +
    displayName +
    " · " +
    features.length.toLocaleString() +
    " features"
  );
}

export async function exportLayer(app, layer, selected, geometry) {
  if (!usable(layer))
    throw Error("Choose a vector layer with loaded features.");
  const ids = selected ? new Set(app.selection().map(String)) : null;
  let source = layer.collection.features;
  const keep = (f) => !ids || ids.has(String(featureId(f)));
  checkedRows(source.filter(keep).length);
  if (geometry && layer.simplified && layer.sql) {
    const full = await (
      await app.ws.db()
    ).mapQuery(layer.sql, { maxBytes: Infinity });
    if (full.truncated || full.collection.features.length !== source.length)
      throw Error("RUMB could not recover the full shapes for this layer.");
    source = source.map((f, i) => ({
      ...f,
      geometry: full.collection.features[i].geometry,
    }));
  }
  const features = source.filter(keep).map((f) => {
    const properties = { ...f.properties };
    if (!Object.hasOwn(properties, "rumb_id") && featureId(f) != null)
      properties.rumb_id = String(featureId(f));
    return geometry
      ? { type: "Feature", geometry: f.geometry, properties }
      : properties;
  });
  const data = geometry ? { type: "FeatureCollection", features } : features;
  const text = JSON.stringify(data);
  checkBytes(new Blob([text]).size);
  return {
    kind: geometry ? "geometry" : "table",
    text,
    count: features.length,
  };
}
