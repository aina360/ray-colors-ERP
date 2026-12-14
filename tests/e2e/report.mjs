// Writes the end-to-end result as one page: each step, who did it, what should happen, what did, and a screenshot.
import { copyFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// title: the page heading. A step with manual: true is a check a person has to make; it is listed, not scored.
export function writeReport(dir, { steps, pageErrors, when, base, title = "End-to-end test: a day at Ray Colors" }) {
  copyFileSync(path.resolve(import.meta.dirname, "../../apps/web/public/ray-logo-white.png"), path.join(dir, "logo.png"));
  const done = steps.filter((s) => !s.heading && !s.manual);
  const manual = steps.filter((s) => s.manual).length;
  const passed = done.filter((s) => s.ok).length;
  const allOk = passed === done.length && pageErrors.length === 0;
  const stamp = when.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

  const body = steps.map((s) => s.heading
    ? `<h2>${esc(s.chapter)}</h2><p class="about">${esc(s.about)}</p>`
    : s.manual ? `<article class="manual"><div class="text"><div class="top"><span class="n">${esc(s.n)}</span><span class="badge">Check by hand</span></div>
        <h3>${esc(s.title)}</h3><dl><dt>How</dt><dd>${esc(s.expected)}</dd>${s.detail ? `<dt>Why by hand</dt><dd>${esc(s.detail)}</dd>` : ""}</dl></div></article>`
    : `<article class="${s.ok ? "ok" : "bad"}">
        <div class="text">
          <div class="top"><span class="n">${s.n}</span><span class="badge">${s.ok ? "Passed" : "Failed"}</span>${s.user ? `<span class="who">${esc(s.user)}</span>` : ""}</div>
          <h3>${esc(s.title)}</h3>
          <dl><dt>Should happen</dt><dd>${esc(s.expected)}</dd>${s.detail ? `<dt>${s.ok ? "Result" : "What went wrong"}</dt><dd>${esc(s.detail)}</dd>` : ""}</dl>
        </div>
        <a class="shot" href="${s.shot}" target="_blank"><img src="${s.shot}" alt="Screen after step ${s.n}" loading="lazy"></a>
      </article>`).join("\n");

  writeFileSync(path.join(dir, "index.html"), `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Ray Colors ERP</title>
<style>
  :root { --ink:#1f1729; --soft:#5f5670; --line:#e7e2ee; --brand:#4a3187; --good:#1d7a46; --bad:#b42318; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.5 system-ui, "Segoe UI", sans-serif; color: var(--ink); background: #f6f4f9; }
  header { background: linear-gradient(120deg, #4a3187, #943573 60%, #c53a47); color: #fff; padding: 32px 40px; display: flex; gap: 32px; align-items: center; flex-wrap: wrap; }
  header img { height: 72px; }
  header h1 { margin: 0; font-size: 28px; }
  header p { margin: 4px 0 0; opacity: .9; }
  .score { margin-left: auto; text-align: right; }
  .score b { display: block; font-size: 40px; line-height: 1; }
  main { max-width: 1200px; margin: 0 auto; padding: 8px 24px 64px; }
  h2 { margin: 40px 0 4px; font-size: 20px; color: var(--brand); }
  .about { margin: 0 0 16px; color: var(--soft); max-width: 70ch; }
  article { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: 24px; background: #fff; border: 1px solid var(--line); border-left: 5px solid var(--good); border-radius: 12px; padding: 20px; margin-bottom: 14px; }
  article.bad { border-left-color: var(--bad); }
  article.manual { border-left-color: #b6acc4; grid-template-columns: 1fr; }
  .manual .badge { background: #efe9f8; color: #3a256c; }
  .top { display: flex; gap: 8px; align-items: center; font-size: 13px; }
  .n { font-weight: 700; color: var(--soft); }
  .badge { border-radius: 99px; padding: 1px 10px; font-weight: 600; background: #e3f4ea; color: var(--good); }
  .bad .badge { background: #fde8e7; color: var(--bad); }
  .who { font-family: ui-monospace, Consolas, monospace; color: var(--soft); }
  h3 { margin: 8px 0 10px; font-size: 17px; }
  dl { margin: 0; } dt { font-size: 12px; font-weight: 600; color: var(--soft); text-transform: uppercase; letter-spacing: .03em; margin-top: 8px; } dd { margin: 2px 0 0; }
  .bad dd:last-child { color: var(--bad); font-weight: 600; }
  .shot img { width: 100%; border: 1px solid var(--line); border-radius: 8px; display: block; }
  .errors { background: #fde8e7; color: var(--bad); border-radius: 12px; padding: 16px 20px; margin-top: 24px; }
  @media (max-width: 800px) { article { grid-template-columns: 1fr; } header { padding: 24px; } }
</style></head>
<body>
<header>
  <img src="logo.png" alt="RAY Masterbatches & Compounds">
  <div><h1>${esc(title)}</h1><p>Run in a real browser on ${esc(base)} · ${esc(stamp)}</p></div>
  <div class="score"><b>${passed} / ${done.length}</b>${allOk ? "checks passed" : "checks passed, see the red ones"}${manual ? `<br>${manual} to check by hand` : ""}</div>
</header>
<main>
${pageErrors.length ? `<div class="errors"><b>Errors in the page:</b><br>${pageErrors.map(esc).join("<br>")}</div>` : ""}
${body}
</main>
</body></html>`);
}
