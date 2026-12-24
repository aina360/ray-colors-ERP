// A small driver for Edge or Chrome over the DevTools protocol. Nothing to download: it uses the browser
// already on the machine. It clicks and types the way a person does, through the page itself.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const BROWSERS = [
  process.env.E2E_BROWSER,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/microsoft-edge",
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// For a live showing: a box at the top right saying which step is running, who is signed in and what
// should happen. It is kept in sessionStorage, so it survives page loads.
const CAPTION = `
setInterval(() => {
  const t = sessionStorage.getItem("e2e-caption");
  let box = document.getElementById("e2e-caption");
  if (!t) { box?.remove(); return; }
  if (!document.body) return;
  if (!box) {
    box = document.createElement("div");
    box.id = "e2e-caption";
    box.style.cssText = "position:fixed;top:12px;right:16px;z-index:2147483647;max-width:440px;padding:12px 14px;border-radius:12px;" +
      "background:#2b1d55;color:#fff;font:14px/1.45 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);pointer-events:none;white-space:pre-line";
    document.body.appendChild(box);
  }
  if (box.textContent !== t) box.textContent = t;
}, 250);`;

// Runs inside the page. Finds things by the words a person sees on screen.
const IN_PAGE = `
window.__e2e = {
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  shown: (e) => !!e && e.getClientRects().length > 0,
  words: (e) => (e.innerText ?? e.textContent ?? "").replace(/\\s+/g, " ").trim(),
  dialog: () => document.querySelector("dialog[open]"),
  popover: () => [...document.querySelectorAll("[popover]")].find((p) => p.matches(":popover-open")),
  scope() { return this.popover() ?? this.dialog() ?? document; },
  button(text, root) {
    const all = [...(root ?? this.scope()).querySelectorAll("button, a, [role=radio]")].filter((e) => this.shown(e));
    return all.find((e) => this.words(e) === text || e.ariaLabel === text) ?? all.find((e) => this.words(e).startsWith(text));
  },
  field(label, root) {
    root = root ?? this.dialog() ?? document;
    const all = "input, textarea, [data-select], [data-choice]";
    const byAria = [...root.querySelectorAll(all)].find((e) => e.ariaLabel && e.ariaLabel.startsWith(label));
    if (byAria) return byAria;
    const l = [...root.querySelectorAll("label, fieldset, [data-field]")].find((x) => {
      const cap = x.querySelector(":scope > span, :scope > legend, :scope > label");
      return cap && this.words(cap).startsWith(label);
    });
    return l?.querySelector(all);
  },
  /** Opens one of the app's dropdowns and gives its choices. It is left open. */
  async open(e) {
    const list = document.getElementById(e.getAttribute("popovertarget"));
    if (!list.matches(":popover-open")) e.click();
    for (let i = 0; i < 100 && !list.querySelector("[role=listbox]"); i++) await this.sleep(20);
    return [...list.querySelectorAll("[role=option]")];
  },
  close(e) {
    document.getElementById(e.getAttribute("popovertarget")).hidePopover();
  },
  /** The choices of a dropdown in the open form, named by its label. */
  async options(label, root) {
    const e = this.field(label, root);
    if (e.matches("[data-choice]")) return [...e.querySelectorAll("[data-value]")].map((o) => ({ value: o.dataset.value, text: this.words(o) }));
    const found = (await this.open(e)).map((o) => ({ value: o.dataset.value, text: this.words(o) }));
    this.close(e);
    return found;
  },
  async put(e, v) {
    if (e.matches("[data-choice]")) {
      const all = [...e.querySelectorAll("[data-value]")];
      const o = all.find((o) => o.dataset.value === v) ?? all.find((o) => this.words(o) === v) ?? all.find((o) => this.words(o).includes(v));
      if (!o) throw new Error("No choice '" + v + "' in " + all.map((o) => this.words(o)).join(" / "));
      o.querySelector("input").click();
      await this.sleep(30);
      return;
    }
    if (e.matches("[data-select]")) {
      const all = await this.open(e);
      const o = all.find((o) => o.dataset.value === v) ?? all.find((o) => this.words(o) === v) ?? all.find((o) => this.words(o).includes(v));
      if (!o) {
        this.close(e);
        throw new Error("No choice '" + v + "' in " + all.map((o) => this.words(o)).join(" / "));
      }
      o.click();
      await this.sleep(30);
      return;
    }
    const proto = e.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(e, v);
    e.dispatchEvent(new Event("input", { bubbles: true }));
  },
  async flash(e, ms) {
    if (!ms) return;
    e.scrollIntoView({ block: "center", inline: "nearest" });
    const old = e.style.outline;
    e.style.outline = "3px solid #c53a47"; e.style.outlineOffset = "2px";
    await this.sleep(ms);
    e.style.outline = old;
  },
  row(text) {
    return [...document.querySelectorAll("main table tbody tr")].filter((r) => this.shown(r)).find((r) => this.words(r).includes(text));
  },
};`;

export async function openBrowser({ base, show = false, slow = 0, width = 1440, height = 900 }) {
  const exe = BROWSERS.find((b) => existsSync(b));
  if (!exe) throw new Error("No Edge or Chrome found. Set E2E_BROWSER to the browser's full path.");
  const profile = mkdtempSync(path.join(tmpdir(), "rc-e2e-"));
  const port = 9400 + Math.floor(Math.random() * 400);
  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", `--window-size=${width},${height + 90}`, "about:blank"];
  if (!show) args.unshift("--headless=new");
  const proc = spawn(exe, args, { stdio: "ignore" });

  let target;
  for (let i = 0; i < 80 && !target; i++) {
    await sleep(250);
    target = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((l) => l.find((t) => t.type === "page"), () => undefined);
  }
  if (!target) throw new Error("The browser did not start.");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });

  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { pending.get(d.id)?.(d); pending.delete(d.id); }
    else if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
  };
  // When the browser goes, whoever still waits for an answer is told. Browser.close is often one of them.
  let gone = false;
  ws.onclose = () => {
    gone = true;
    for (const answer of pending.values()) answer({ error: { message: "the browser closed" } });
    pending.clear();
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    if (gone) return reject(new Error(`${method}: the browser closed`));
    pending.set(++id, (d) => (d.error ? reject(new Error(`${method}: ${d.error.message}`)) : resolve(d.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });

  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: IN_PAGE });
  if (show) await send("Page.addScriptToEvaluateOnNewDocument", { source: CAPTION });
  if (!show) await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });

  /** Runs code in the page with the helpers as `$`. Throws what the page throws. */
  async function js(code, arg) {
    const r = await send("Runtime.evaluate", {
      expression: `(async ($, arg) => { ${code} })(window.__e2e, ${JSON.stringify(arg ?? null)})`,
      awaitPromise: true, returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).split("\n")[0].replace(/^Error: /, ""));
    return r.result?.value;
  }

  /** Waits until the page answers true, or gives up with the message. */
  async function until(code, what, ms = 8000) {
    const end = Date.now() + ms;
    for (;;) {
      const v = await js(code).catch(() => undefined);
      if (v) return v;
      if (Date.now() > end) throw new Error(`Gave up waiting: ${what}`);
      await sleep(150);
    }
  }

  const settled = () => until(`return document.readyState === "complete" && !!document.querySelector("main, form") && !document.querySelector("main .animate-pulse")`, "the page to load", 20000);
  const pause = () => sleep(slow);

  const b = {
    errors,
    js, until, sleep,

    /** Pretends the window is this size, as on a phone. Call with no size to go back. */
    async viewport(width, height, mobile = false) {
      if (!width) await send("Emulation.clearDeviceMetricsOverride");
      else await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
      await sleep(400);
    },

    /** Lays the page out as for printing ("print"), or back on screen (""). */
    async media(kind) {
      await send("Emulation.setEmulatedMedia", { media: kind });
      await sleep(300);
    },

    /** Shows the step box in a visible browser. Does nothing when headless. */
    async caption(text) {
      if (!show) return;
      await js(`sessionStorage.setItem("e2e-caption", arg)`, text).catch(() => {});
    },

    async goto(p) {
      await send("Page.navigate", { url: base + p });
      await sleep(300);
      await settled();
      await sleep(250);
    },

    async signIn(username, password) {
      await b.goto("/sign-in");
      await js(`await $.put(document.querySelector("#username"), arg[0]); await $.put(document.querySelector("#password"), arg[1]);`, [username, password]);
      await pause();
      await js(`document.querySelector("form button[type=submit]").click()`);
      await until(`return location.pathname !== "/sign-in" || !!document.querySelector("[role=alert]")`, "sign-in to answer", 20000);
      await sleep(400);
      await settled();
      return js(`return location.pathname === "/sign-in" ? "refused: " + $.words(document.querySelector("[role=alert]")) : "in"`);
    },

    async signOut() {
      await js(`await fetch("/api/auth/sign-out", { method: "POST" })`);
    },

    /** Clicks a button or link by its words, in an open form or menu if there is one. */
    async click(text, { within } = {}) {
      await until(`return !!$.button(${JSON.stringify(text)}${within ? `, document.querySelector(${JSON.stringify(within)})` : ""})`, `a button "${text}"`);
      await js(`const e = $.button(arg[0]${within ? `, document.querySelector(arg[1])` : ""}); await $.flash(e, arg[2]); e.click();`, [text, within, slow ? Math.min(slow, 600) : 0]);
      await sleep(350);
    },

    /** Clicks a button inside the first table row that contains the text. */
    async clickInRow(rowText, text) {
      await until(`const r = $.row(arg[0]); return !!(r && $.button(arg[1], r))`.replace("arg[0]", JSON.stringify(rowText)).replace("arg[1]", JSON.stringify(text)), `"${text}" in the row for ${rowText}`);
      await js(`const e = $.button(arg[1], $.row(arg[0])); await $.flash(e, arg[2]); e.click();`, [rowText, text, slow ? Math.min(slow, 600) : 0]);
      await sleep(350);
    },

    async has(text) {
      return js(`return !!$.button(arg)`, text);
    },

    /** Opens the "⋯" menu for a row and picks an item. */
    async menu(of, item) {
      await until(`return !!document.querySelector('main button[aria-label="More for ${of}"]')`, `the menu for ${of}`);
      await js(`const e = document.querySelector('main button[aria-label="More for ' + arg[0] + '"]'); await $.flash(e, arg[1]); e.click();`, [of, slow ? Math.min(slow, 600) : 0]);
      await sleep(250);
      await b.click(item);
    },

    async menuItems(of) {
      await js(`document.querySelector('main button[aria-label="More for ' + arg + '"]').click()`, of);
      await sleep(250);
      const items = await js(`return [...$.popover().querySelectorAll("button")].map((e) => $.words(e))`);
      await js(`$.popover()?.hidePopover()`);
      return items;
    },

    /** Fills fields in the open form by their labels. */
    async fill(values, { line } = {}) {
      for (const [label, value] of Object.entries(values)) {
        await js(`
          const root = arg[2] ? [...$.dialog().querySelectorAll("fieldset")].find((f) => $.words(f.querySelector("legend")).endsWith(" " + arg[2])) : undefined;
          const e = $.field(arg[0], root);
          if (!e) throw new Error("No field '" + arg[0] + "' in the form");
          await $.flash(e, arg[3]);
          await $.put(e, arg[1]);`, [label, String(value), line, slow ? Math.min(slow / 2, 300) : 0]);
      }
      await pause();
    },

    /** Saves the open form. Returns "saved", or the message the form shows. */
    async submit() {
      if (!(await js(`return !!$.dialog()`))) throw new Error("No form opened");
      // An alert left from an earlier try must not be read as this try's answer.
      await js(`$.dialog().querySelectorAll("[role=alert]").forEach((a) => a.setAttribute("data-stale", ""))`);
      await js(`const e = $.dialog().querySelector("button[type=submit]"); await $.flash(e, arg); e.click();`, slow ? Math.min(slow, 600) : 0);
      const result = await until(`
        if (!$.dialog()) return "saved";
        const a = $.dialog().querySelector("[role=alert]:not([data-stale])");
        if (a) return "refused: " + $.words(a);
        const f = $.dialog().querySelector("form");
        if (f && !f.checkValidity()) return "refused: a required field is empty";
        return "";`, "the form to save", 15000);
      await sleep(600);
      if (result === "saved") await settled();
      return result;
    },

    async closeForm() {
      await js(`$.dialog() && ($.button("Cancel", $.dialog()) ?? $.dialog().querySelector("button[aria-label=Close]"))?.click()`);
      await sleep(300);
    },

    /** The words of each cell of the first table row that contains the text. */
    async row(text) {
      return js(`const r = $.row(arg); return r ? [...r.children].map((c) => $.words(c)) : null`, text);
    },

    async text(selector = "main") {
      return js(`return $.words(document.querySelector(arg) ?? document.body)`, selector);
    },

    async shot(file) {
      const s = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(file, Buffer.from(s.data, "base64"));
    },

    async close() {
      await send("Browser.close").catch(() => {});
      ws.close();
      await sleep(500);
      try { proc.kill(); } catch {}
      try { rmSync(profile, { recursive: true, force: true }); } catch {}
    },
  };
  return b;
}
