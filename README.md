# RUMB + DENR

[Open the desktop bridge](https://jossammil.github.io/rumb-denr-bridge/). Use one tab for the RUMB map inside the bridge and one tab for DENR. The bridge exchanges data frames and simple features between them on your device.

## Connect the two tabs

1. Open the bridge and choose **Open DENR with helper**. To reuse an existing DENR tab, choose **Copy setup link** and paste it into that tab’s address bar.
2. In DENR, choose **Add to this workspace**. Open the newly added `rumb_bridge.R` and run the script. If DENR already has a file with that name it adds a number to the new copy.
3. Look for **DENR connected** above the map and **Send to RUMB** in DENR’s **Environment** panel. Keep both tabs in the same desktop browser profile. After reloading the bridge, use the fresh setup link.

## Use the bridge

**Map to R.** Select features or activate a whole vector layer. Choose **Send to DENR**, the features to transfer, an R object name, and either a data frame or an `sf` object. A numeric suffix protects an existing R object with the same name. Table transfers include each feature’s attributes and a text `rumb_id` when that field is available to add. Geometry uses map-layer coordinates in longitude and latitude. Built-in display boundaries can be generalized. For imported SQL layers marked as display-simplified, the bridge requests their full shapes.

**R to map.** In DENR’s Environment panel choose **Send to RUMB**. Select an R object and the field to map. Numeric fields use graduated colors. Categorical fields use categories, and **Single symbol** draws all features alike. For a table, choose a loaded boundary layer and its matching key. Keep geographic codes as character strings. Each input key must match one feature; the resulting layer draws the matched subset. For an `sf` object with a known CRS, the bridge converts the geometry to longitude and latitude. Points, lines, polygons, and their multi-part forms are supported.

**Refresh or compare.** Re-send the same R object and layer name with **Update existing bridge layer** to refresh it in place. Choose **Send as a new layer** to keep another copy. Bridge layers are available in RUMB’s layer tree, attribute table and project save. The data travels with a saved project or an exported layer.

### Try a round trip

Open the default Mississippi map, select two tracts, then send their attributes to DENR as `tracts`. Run this in DENR:

```r
results <- data.frame(
  GEOID = as.character(tracts$GEOID),
  poverty_gap_pp = tracts$poverty_pct - median(tracts$poverty_pct, na.rm = TRUE)
)
```

Choose **Send to RUMB**, select `results`, set the map field to `poverty_gap_pp`, and match `GEOID` to `GEOID` on the tract layer. The field is the difference in percentage points from the median of the tracts you sent.

To try a spatial operation, send the selected tract polygons to DENR as an `sf` object named `areas`. Run the following and send `points` to RUMB:

```r
points <- areas |>
  sf::st_transform(5070) |>
  sf::st_point_on_surface() |>
  sf::st_transform(4326)
```

## Operation and limits

GitHub Pages serves static code on the same origin as both upstream apps. A session-specific DENR share link carries the short R helper. Running it loads the bridge module into the open DENR page. A browser BroadcastChannel pairs that session with the map tab. The helper offers fixed transfer actions. User rows, geometries, and R objects stay within the browser. Share a link to the bridge homepage when inviting someone else; the generated setup link belongs to the current session. Data sent into RUMB or DENR follows the destination app’s normal local persistence rules.

The first table transfer from R or into R may download the webR build of `nanoparquet` (for binary Parquet+WKB transfers when paired with updated RUMB/DENR builds, up to 128 MiB) or `jsonlite` (JSON fallback, up to 32 MiB). Geometry uses the webR build of `sf` and its dependencies. There is a limit of 50,000 features per transfer. Expand nested R columns before sending. The bridge handles loaded vector features; streamed tiles, raster layers, and unavailable source geometry require a vector export first. Return messages report completion or an actionable error.

When RUMB exposes its versioned `window.rumb.bridge` API, the bridge uses it automatically (falling back to the legacy adapter for older builds). Updated RUMB and DENR tabs can also pair directly without an iframe via **Analysis ▸ Connect to DENR…** (`Ctrl+Alt+D`) in RUMB or **Connect to RUMB** in DENR's command palette. This repository contains only the bridge launcher. The upstream projects are [RUMB](https://github.com/jossammil/rumb) and [DENR](https://github.com/jossammil/denr).

## Development and verification

Use Node 20 or newer and run `npm ci` followed by `npm test`. Runtime files are plain HTML, CSS and JavaScript. GitHub Pages serves the root of the main branch.

With desktop Google Chrome installed, run `npm run test:browser`. Chrome exercises the checkout by intercepting bridge requests in a disposable browser profile and using the deployed DENR and RUMB apps. Add `--live` to check the published bridge. For the desktop WebKit check, install the matching browser with `npx playwright install webkit` and run `npm run test:browser -- --webkit`. WebKit uses the published bridge so its service-worker-controlled DENR tab loads the real helper modules. Opening the bridge on localhost alone cannot pair with the production apps because their browser origins differ.
