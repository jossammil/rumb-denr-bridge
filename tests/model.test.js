import test from "node:test";
import assert from "node:assert/strict";
import { joinTable, geometryFeatures, uniqueName } from "../model.js";
const geometry = { type: "Point", coordinates: [-90, 32] };
const target = {
  features: [{ id: "01001", properties: { GEOID: "01001" }, geometry }],
};
test("attribute join retains leading zeros and missing values", () => {
  const [f] = joinTable([{ id: "01001", score: null }], "id", target, "GEOID");
  assert.deepEqual(
    [f.id, f.geometry, f.properties.score],
    ["01001", geometry, null],
  );
});
test("invalid joins identify the problem before mapping", () => {
  for (const [rows, pattern] of [
    [[{ id: "1" }], /unmatched/],
    [[{ id: "" }], /blank/],
    [[{ id: "01001" }, { id: "01001" }], /Duplicate/],
  ])
    assert.throws(() => joinTable(rows, "id", target, null), pattern);
  assert.throws(
    () =>
      joinTable(
        [{ id: "01001" }],
        "id",
        { features: [...target.features, ...target.features] },
        null,
      ),
    /Multiple/,
  );
});
test("geometry layers handle duplicate feature ids and reject unmappable rows", () => {
  const collection = {
    type: "FeatureCollection",
    features: [
      { id: "a", geometry },
      { id: "a", geometry },
    ],
  };
  const features = geometryFeatures(collection);
  assert.equal(new Set(features.map((f) => f.id)).size, 2);
  assert.throws(
    () =>
      geometryFeatures({
        type: "FeatureCollection",
        features: [{ geometry: null }],
      }),
    /Row 1/,
  );
  assert.equal(uniqueName("Points", ["Points", "Points (2)"]), "Points (3)");
});
