import { checkBytes, checkedRows } from "./common.js";
const quote = (value) => JSON.stringify(String(value));
const objectExpr = (name) =>
  "get(" + quote(name) + ", envir=.GlobalEnv, inherits=FALSE)";

async function withR(task) {
  const session = window.denr.session;
  if (session.status !== "ready")
    throw Error("Wait for DENR to finish running R, then try again.");
  return session.withR(async (webR) => {
    if (!webR) throw Error("Start the R session first.");
    return task(webR);
  });
}

async function ensure(webR, pkg) {
  const p = quote(pkg);
  await webR.evalRVoid(
    "if (!requireNamespace(" + p + ", quietly=TRUE)) webr::install(" + p + ")",
  );
}
export function objects() {
  return withR((r) =>
    r.evalRRaw(
      "local({ n <- ls(.GlobalEnv); n[vapply(n, function(k) is.data.frame(get(k, .GlobalEnv)), logical(1))] })",
      "string[]",
    ),
  );
}
export function describe(name) {
  return withR(async (r) => {
    const x = objectExpr(name);
    const geometry = await r.evalRBoolean("inherits(" + x + ', "sf")');
    const names = await r.evalRRaw(
      "local({d <- " +
        x +
        '; names(d)[!vapply(d, inherits, logical(1), "sfc")]})',
      "string[]",
    );
    const numeric = await r.evalRRaw(
      "local({d <- " + x + "; names(d)[vapply(d, is.numeric, logical(1))]})",
      "string[]",
    );
    return { names, numeric, geometry };
  });
}

export async function readObject(name, geometry, useParquet = false) {
  return withR(async (r) => {
    const ext = useParquet ? ".parquet" : geometry ? ".geojson" : ".json";
    const path = "/tmp/bridge-" + crypto.randomUUID() + ext;
    try {
      const count = await r.evalRNumber("nrow(" + objectExpr(name) + ")");
      checkedRows(count);
      if (useParquet) {
        await ensure(r, "nanoparquet");
        if (geometry) await ensure(r, "sf");
        const writer = geometry
          ? 'if (!inherits(x,"sf") || is.na(sf::st_crs(x))) stop("Choose an sf object with a known coordinate reference system."); x <- sf::st_transform(x,"OGC:CRS84"); wkb <- sf::st_as_binary(sf::st_geometry(x), EWKB=FALSE); df <- sf::st_drop_geometry(x); df$geometry <- unclass(wkb); nanoparquet::write_parquet(df, path, compression="snappy")'
          : 'nanoparquet::write_parquet(as.data.frame(x), path, compression="snappy")';
        await r.evalRVoid(
          "local({ x <- " +
            objectExpr(name) +
            "; path <- " +
            quote(path) +
            '; if (anyDuplicated(names(x))) stop("Give each column a unique name."); if (any(vapply(x,function(v) (is.list(v) || is.matrix(v)) && !inherits(v,"sfc"),logical(1)))) stop("Expand list or matrix columns before sending."); ' +
            writer +
            " })",
        );
        const bytes = new Uint8Array(await r.FS.readFile(path));
        checkBytes(bytes.byteLength, true);
        return { format: "parquet", parquet: bytes };
      }
      await ensure(r, geometry ? "sf" : "jsonlite");
      const writer = geometry
        ? 'if (!inherits(x,"sf") || is.na(sf::st_crs(x))) stop("Choose an sf object with a known coordinate reference system."); sf::st_write(sf::st_transform(x,"OGC:CRS84"),path,driver="GeoJSON",quiet=TRUE,layer_options="COORDINATE_PRECISION=15")'
        : 'jsonlite::write_json(x,path,dataframe="rows",na="null",digits=NA,Date="ISO8601",POSIXt="ISO8601",auto_unbox=TRUE)';
      await r.evalRVoid(
        "local({ x <- " +
          objectExpr(name) +
          "; path <- " +
          quote(path) +
          '; if (anyDuplicated(names(x))) stop("Give each column a unique name."); if (any(vapply(x,function(v) (is.list(v) || is.matrix(v)) && !inherits(v,"sfc"),logical(1)))) stop("Expand list or matrix columns before sending."); ' +
          writer +
          " })",
      );
      const bytes = await r.FS.readFile(path);
      checkBytes(bytes.byteLength, false);
      return { format: "json", data: JSON.parse(new TextDecoder().decode(bytes)) };
    } finally {
      await r.FS.unlink(path).catch(() => {});
    }
  });
}

export async function receiveObject(payload) {
  const { text, parquet, kind, name, count } = payload;
  const isParquet = parquet instanceof Uint8Array || ArrayBuffer.isView(parquet);
  if (
    !/^[A-Za-z][A-Za-z0-9._]*$/.test(name) ||
    !["table", "geometry"].includes(kind) ||
    (!isParquet && typeof text !== "string")
  )
    throw Error("Invalid R transfer.");
  const bytes = isParquet
    ? new Uint8Array(parquet.buffer, parquet.byteOffset, parquet.byteLength)
    : new TextEncoder().encode(text);
  checkBytes(bytes.byteLength, isParquet);
  checkedRows(count);
  const assigned = await withR(async (r) => {
    const ext = isParquet ? ".parquet" : kind === "geometry" ? ".geojson" : ".json";
    const path = "/tmp/bridge-" + crypto.randomUUID() + ext;
    try {
      await r.FS.writeFile(path, bytes);
      let reader;
      if (isParquet) {
        await ensure(r, "nanoparquet");
        if (kind === "geometry") {
          await ensure(r, "sf");
          reader =
            'local({ df <- as.data.frame(nanoparquet::read_parquet(path)); gc <- intersect(c("geometry","geom","wkb_geometry"), names(df))[1]; if (is.na(gc)) stop("Parquet geometry column not found."); g <- sf::st_as_sfc(structure(as.list(df[[gc]]), class="WKB"), EWKB=FALSE); df[[gc]] <- NULL; sf::st_sf(df, geometry=g, crs=4326) })';
        } else {
          reader = "as.data.frame(nanoparquet::read_parquet(path))";
        }
      } else {
        await ensure(r, kind === "geometry" ? "sf" : "jsonlite");
        reader =
          kind === "geometry"
            ? "sf::st_read(path, quiet=TRUE)"
            : "jsonlite::fromJSON(path, simplifyDataFrame=TRUE)";
      }
      return await r.evalRString(
        "local({ path <- " +
          quote(path) +
          "; x <- " +
          reader +
          "; if (!is.data.frame(x) || nrow(x) != " +
          Number(count) +
          ') stop("The incoming file did not reproduce the expected row count."); base <- ' +
          quote(name) +
          '; nm <- base; i <- 1L; while(exists(nm, .GlobalEnv, inherits=FALSE)) { i <- i+1L; nm <- paste0(base,"_",i) }; assign(nm,x,.GlobalEnv); nm })',
      );
    } finally {
      await r.FS.unlink(path).catch(() => {});
    }
  });
  await window.denr.env.refresh(true);
  const receipt =
    "Created " +
    assigned +
    " in DENR · " +
    count.toLocaleString() +
    " rows" +
    (isParquet ? " (Parquet)" : "");
  window.denr.consoleView.system(receipt);
  return receipt;
}
