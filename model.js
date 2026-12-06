import { checkedRows } from "./common.js";

export const featureId = (f) => f.id ?? f.properties?.GEOID;
export function fieldsOf(rows) {
  const fields = new Set();
  for (const row of rows) for (const key of Object.keys(row)) fields.add(key);
  return [...fields];
}
export const rowsOf = (features) => features.map((f) => f.properties || {});
export function guessKey(fields) {
  return (
    fields.find((k) => /^(geoid|fips)$/i.test(k)) ||
    fields.find((k) => /^(id|tract_id|county_id)$/i.test(k)) ||
    fields[0]
  );
}
export function uniqueName(name, used) {
  if (!used.includes(name)) return name;
  let i = 2;
  while (used.includes(name + " (" + i + ")")) i++;
  return name + " (" + i + ")";
}
function key(value) {
  return value == null ? "" : String(value).trim();
}

// Only matching shapes are drawn, so a subset from R maps as a subset.
// Unmatched and duplicate inputs are surfaced before the map is changed.
export function joinTable(rows, sourceKey, target, targetKey) {
  checkedRows(rows.length);
  const index = new Map(),
    duplicates = new Set();
  for (const f of target.features) {
    const k = key(
      targetKey === null ? featureId(f) : f.properties?.[targetKey],
    );
    if (!k) continue;
    if (index.has(k)) duplicates.add(k);
    index.set(k, f);
  }
  const seen = new Set(),
    missing = [];
  const features = [];
  for (const row of rows) {
    const k = key(row[sourceKey]);
    if (!k) throw Error("The R table contains a blank join key.");
    if (seen.has(k))
      throw Error(
        "Duplicate R join key " +
          k +
          ". Choose one row per geographic feature.",
      );
    seen.add(k);
    if (duplicates.has(k))
      throw Error(
        "Multiple map features match " + k + ". Choose a unique map key.",
      );
    const match = index.get(k);
    if (!match) {
      missing.push(k);
      continue;
    }
    features.push({
      type: "Feature",
      id: featureId(match) ?? k,
      geometry: match.geometry,
      properties: { ...row },
    });
  }
  if (missing.length)
    throw Error(
      missing.length +
        " unmatched join keys (" +
        missing.slice(0, 4).join(", ") +
        "). Check the map geography, key fields and leading zeros.",
    );
  return features;
}

export function geometryFeatures(collection) {
  if (
    collection?.type !== "FeatureCollection" ||
    !Array.isArray(collection.features)
  )
    throw Error("Expected an sf feature collection.");
  checkedRows(collection.features.length);
  const used = new Set();
  return collection.features.map((f, i) => {
    if (
      ![
        "Point",
        "MultiPoint",
        "LineString",
        "MultiLineString",
        "Polygon",
        "MultiPolygon",
      ].includes(f.geometry?.type) ||
      !f.geometry.coordinates?.length
    )
      throw Error(
        "Row " +
          (i + 1) +
          " has empty or unsupported geometry. Use points, lines or polygons.",
      );
    const candidate = f.properties?.GEOID ?? f.id;
    let id =
      candidate != null && String(candidate) !== ""
        ? String(candidate)
        : "row_" + (i + 1);
    if (used.has(id)) {
      id = "row_" + (i + 1);
      while (used.has(id)) id += "_";
    }
    used.add(id);
    return { ...f, id, properties: f.properties || {} };
  });
}
