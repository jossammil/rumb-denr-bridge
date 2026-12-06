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

export async function readObject(name, geometry) {
  return withR(async (r) => {
    const path =
      "/tmp/bridge-" + crypto.randomUUID() + (geometry ? ".geojson" : ".json");
    try {
      const count = await r.evalRNumber("nrow(" + objectExpr(name) + ")");
      checkedRows(count);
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
      checkBytes(bytes.byteLength);
      return JSON.parse(new TextDecoder().decode(bytes));
    } finally {
      await r.FS.unlink(path).catch(() => {});
    }
  });
}

export async function receiveObject(payload) {
  const { text, kind, name, count } = payload;
  if (
    !/^[A-Za-z][A-Za-z0-9._]*$/.test(name) ||
    !["table", "geometry"].includes(kind) ||
    typeof text !== "string"
  )
    throw Error("Invalid R transfer.");
  const bytes = new TextEncoder().encode(text);
  checkBytes(bytes.byteLength);
  checkedRows(count);
  const assigned = await withR(async (r) => {
    const path =
      "/tmp/bridge-" +
      crypto.randomUUID() +
      (kind === "geometry" ? ".geojson" : ".json");
    try {
      await ensure(r, kind === "geometry" ? "sf" : "jsonlite");
      await r.FS.writeFile(path, bytes);
      const reader =
        kind === "geometry"
          ? "sf::st_read(path, quiet=TRUE)"
          : "jsonlite::fromJSON(path, simplifyDataFrame=TRUE)";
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
    "Created " + assigned + " in DENR · " + count.toLocaleString() + " rows";
  window.denr.consoleView.system(receipt);
  return receipt;
}
