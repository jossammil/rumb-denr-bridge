export const ROOT = "https://jossammil.github.io/rumb-denr-bridge/";
export const DENR = "https://jossammil.github.io/denr/";
export const maxFeatures = 50000;
export const maxBytes = 32 * 1024 * 1024;
export const maxParquetBytes = 128 * 1024 * 1024;
export const capabilities = Object.freeze({ version: 1, parquet: true });

// Each setup link pairs one bridge page with one DENR session. Only fixed
// message types are handled. The channel never carries executable code.
export function openChannel(room, side, receive, changed) {
  if (!/^[a-f0-9-]{36}$/.test(room))
    throw Error("Open a fresh setup link from the bridge.");
  const ch = new BroadcastChannel("rumb-denr-v1-" + room);
  const id = crypto.randomUUID();
  let peer = null,
    peerCaps = {},
    lastSeen = 0,
    working = false;
  const pending = new Map();
  function post(type, rest = {}) {
    ch.postMessage({ type, side, id, ...rest });
  }
  function disconnect() {
    peer = null;
    peerCaps = {};
    for (const wait of pending.values())
      wait.reject(
        Error(
          "The other tab disconnected. Check the destination before resending.",
        ),
      );
    pending.clear();
    changed(false, peerCaps);
  }
  function hello() {
    if (peer && Date.now() - lastSeen > 150000 && !pending.size && !working)
      disconnect();
    post("hello", { to: peer, capabilities });
  }
  ch.onmessage = async ({ data: m }) => {
    if (
      !m ||
      m.side !== (side === "map" ? "denr" : "map") ||
      (m.to && m.to !== id) ||
      (peer && peer !== m.id)
    )
      return;
    if (m.type === "hello" || m.type === "ack") {
      lastSeen = Date.now();
      if (m.capabilities && typeof m.capabilities === "object")
        peerCaps = m.capabilities;
      if (!peer) {
        peer = m.id;
        changed(true, peerCaps);
      }
      if (m.type === "hello") post("ack", { to: peer, capabilities });
      return;
    }
    if (!peer) return;
    lastSeen = Date.now();
    if (m.type === "bye") return disconnect();
    if (m.type === "reply") {
      const wait = pending.get(m.req);
      if (wait) {
        pending.delete(m.req);
        m.error ? wait.reject(Error(m.error)) : wait.resolve(m.value);
      }
      return;
    }
    if (m.type !== "request") return;
    const reply = (rest) => post("reply", { to: m.id, req: m.req, ...rest });
    if (working)
      return reply({
        error: "Another transfer is running. Try again when it finishes.",
      });
    working = true;
    try {
      reply({ value: await receive(m.action, m.value) });
    } catch (e) {
      reply({ error: e.message || String(e) });
    } finally {
      working = false;
    }
  };
  const timer = setInterval(hello, 7000);
  function close() {
    clearInterval(timer);
    post("bye", { to: peer });
    ch.close();
    disconnect();
    window.removeEventListener("pagehide", close);
  }
  window.addEventListener("pagehide", close);
  hello();
  return {
    close,
    get peerCapabilities() {
      return peerCaps;
    },
    request(action, value) {
      if (!peer)
        return Promise.reject(
          Error(
            "The helper is disconnected. Open both tabs and run the setup script in DENR.",
          ),
        );
      const req = crypto.randomUUID();
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          pending.delete(req);
          reject(
            Error(
              "The transfer timed out. Check the destination before sending again.",
            ),
          );
        }, 150000);
        pending.set(req, {
          resolve: (v) => {
            clearTimeout(timeout);
            resolve(v);
          },
          reject: (e) => {
            clearTimeout(timeout);
            reject(e);
          },
        });
        try {
          post("request", { to: peer, req, action, value });
        } catch (e) {
          clearTimeout(timeout);
          pending.delete(req);
          reject(e);
        }
      });
    },
  };
}

export function options(select, items, preferred) {
  select.replaceChildren(
    ...items.map(([value, text]) => new Option(text, value)),
  );
  if (items.some(([v]) => v === preferred)) select.value = preferred;
}

// A fixed form skeleton. User-controlled labels, file names and errors are
// assigned with DOM text/value APIs.
export function panel(title, submitText) {
  const dialog = document.createElement("dialog");
  dialog.className = "bridge-dialog";
  const form = document.createElement("form");
  const heading = document.createElement("h2");
  heading.textContent = title;
  const fields = document.createElement("div");
  fields.style.display = "grid";
  fields.style.gap = ".7rem";
  const message = document.createElement("p");
  message.className = "message";
  message.setAttribute("role", "status");
  const actions = document.createElement("div");
  actions.className = "actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "Close";
  cancel.onclick = () => dialog.close();
  const submit = document.createElement("button");
  submit.className = "primary";
  submit.textContent = submitText;
  actions.append(cancel, submit);
  form.append(heading, fields, message, actions);
  dialog.append(form);
  document.body.append(dialog);
  function field(label, type = "select") {
    const wrapper = document.createElement("label");
    wrapper.textContent = label;
    const control = document.createElement(type);
    wrapper.append(control);
    fields.append(wrapper);
    return control;
  }
  function status(text, error = false) {
    message.textContent = text;
    message.dataset.error = String(error);
  }
  let busy = false;
  dialog.addEventListener("cancel", (e) => {
    if (busy) e.preventDefault();
  });
  function handle(callback) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (busy) return;
      busy = true;
      submit.disabled = cancel.disabled = true;
      fields.inert = true;
      try {
        await callback();
      } catch (err) {
        status(err.message, true);
      } finally {
        busy = false;
        submit.disabled = cancel.disabled = false;
        fields.inert = false;
      }
    };
  }
  return { dialog, field, submit, status, handle };
}

export function checkedRows(n) {
  if (!n) throw Error("There are no features or rows to transfer.");
  if (n > maxFeatures) throw Error("Choose a subset of up to 50,000 rows.");
}
export function checkBytes(n, parquet = false) {
  const limit = parquet ? maxParquetBytes : maxBytes;
  if (n > limit)
    throw Error(
      "Choose fewer features or fields. One " +
        (parquet ? "Parquet" : "JSON") +
        " transfer can carry up to " +
        Math.round(limit / 1048576) +
        " MiB.",
    );
}
