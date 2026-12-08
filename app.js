const $ = (id) => document.getElementById(id);
// Settings live in this browser only.
const store = {
  async get(keys) { const o = {}; try { keys.forEach((k) => { const v = localStorage.getItem("gemini-" + k); if (v) o[k] = v; }); } catch (e) {} return o; },
  async set(obj) { try { Object.entries(obj).forEach(([k, v]) => localStorage.setItem("gemini-" + k, v)); } catch (e) {} }
};
let lastFiles = [];
function saveFile(f) {
  const a = document.createElement("a");
  a.href = f.url; a.download = f.name;
  document.body.appendChild(a); a.click(); a.remove();
}
async function saveAll() {
  for (const f of lastFiles) { saveFile(f); await sleep(350); }
}
const WORKFLOW = "gemini.yml";
let cfg = { token: "", repo: "TehilaCohen2/pilpilon-dl" };

// ---------- setup ----------
function showSetup(show) {
  $("setup").hidden = !show;
  $("form").hidden = show;
  $("openSetup").hidden = show;
}

async function gh(path, opts = {}) {
  const res = await fetch("https://api.github.com" + path, {
    ...opts,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: "Bearer " + cfg.token,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(opts.headers || {})
    }
  });
  if (!res.ok) {
    const err = new Error("GitHub " + res.status);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

$("saveSetup").addEventListener("click", async () => {
  const token = $("token").value.trim();
  const repo = $("repo").value.trim();
  $("setup-err").textContent = "";
  if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    $("setup-err").textContent = "צריך להדביק מפתח גישה ושם מאגר בצורה בעלים/מאגר.";
    return;
  }
  cfg = { token, repo };
  $("saveSetup").disabled = true;
  try {
    await gh(`/repos/${repo}/actions/workflows/${WORKFLOW}`);
    await store.set(cfg);
    showSetup(false);
  } catch (e) {
    $("setup-err").textContent = e.status === 401
      ? "המפתח לא תקין או שפג תוקפו."
      : e.status === 404
        ? "המפתח לא רואה את המאגר. צריך לבחור בו את המאגר pilpilon-dl ולתת הרשאת Actions."
        : "לא הצלחתי להתחבר ל-GitHub. כדאי לנסות שוב.";
  } finally {
    $("saveSetup").disabled = false;
  }
});

$("openSetup").addEventListener("click", () => {
  $("token").value = "";
  $("repo").value = cfg.repo;
  showSetup(true);
  $("token").focus();
});

// ---------- progress ----------
function step(name, state) {
  const li = document.querySelector(`[data-step="${name}"]`);
  li.classList.remove("active", "done", "fail");
  if (state) li.classList.add(state);
}
function status(text, bad) {
  $("status").textContent = text;
  $("status").classList.toggle("bad", !!bad);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function randomId(n) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return [...a].map((b) => "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 56]).join("");
}

// ---------- main flow ----------
function classify(input) {
  const t = input.trim();
  if (/googleusercontent\.com/.test(t)) return { links: t.split(/\s+/).filter((l) => /^https:\/\//.test(l)).join("\n") };
  try {
    const u = new URL(t);
    if (/(^|\.)gemini\.google(\.com)?$/.test(u.hostname) || /share\.gemini\.google$/.test(u.hostname) || (u.hostname === "g.co" && u.pathname.startsWith("/gemini"))) {
      return { share_url: u.href };
    }
  } catch (e) { /* not a URL */ }
  return null;
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const src = classify($("url").value);
  $("url-err").textContent = src ? "" : "צריך להדביק קישור שיתוף של Gemini (בלחיצה על 'שיתוף' בשיחה).";
  $("url").setAttribute("aria-invalid", src ? "false" : "true");
  if (!src) return $("url").focus();

  const name = ($("name").value.trim() || "gemini").replace(/[^\w֐-׿-]+/g, "-").slice(0, 40);
  const jobId = randomId(10);
  const password = randomId(20);

  $("go").disabled = true;
  $("thumbs").innerHTML = "";
  lastFiles.forEach((f) => URL.revokeObjectURL(f.url));
  lastFiles = [];
  $("saveAll").hidden = true;
  $("dlNote").hidden = true;
  status("");
  $("progress").hidden = false;
  ["send", "run", "fetch", "save"].forEach((s) => step(s, ""));

  let current = "send";
  try {
    // 1. start the job
    step("send", "active");
    await gh(`/repos/${cfg.repo}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: "POST",
      body: JSON.stringify({
        ref: "main",
        inputs: { job_id: jobId, name, password, share_url: src.share_url || "", links: src.links || "" }
      })
    });
    step("send", "done");

    // 2. wait for it
    current = "run";
    step("run", "active");
    let run = null;
    const started = Date.now();
    while (Date.now() - started < 6 * 60 * 1000) {
      await sleep(run ? 4000 : 3000);
      const list = await gh(`/repos/${cfg.repo}/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=10`);
      run = list.workflow_runs.find((r) => r.display_title === "gemini " + jobId) || null;
      if (run && run.status === "completed") break;
    }
    if (!run || run.status !== "completed") throw Object.assign(new Error("timeout"), { user: "ההורדה בשרת לוקחת יותר מדי זמן. כדאי לנסות שוב בעוד כמה דקות." });
    if (run.conclusion !== "success") {
      throw Object.assign(new Error("run failed"), {
        user: "לא הצלחתי למצוא תמונות בקישור. כדאי לוודא שזה קישור שיתוף ציבורי ושיש בשיחה תמונות.",
        runUrl: run.html_url
      });
    }
    step("run", "done");

    // 3. fetch the locked file
    current = "fetch";
    step("fetch", "active");
    const arts = await gh(`/repos/${cfg.repo}/actions/runs/${run.id}/artifacts`);
    const art = arts.artifacts.find((a) => a.name === "images");
    if (!art) throw new Error("no artifact");
    const res = await fetch(art.archive_download_url, { headers: { Authorization: "Bearer " + cfg.token } });
    if (!res.ok) throw new Error("artifact " + res.status);
    const outer = new Uint8Array(await res.arrayBuffer());
    step("fetch", "done");

    // 4. unlock and save
    current = "save";
    step("save", "active");
    zip.configure({ useWebWorkers: false });
    const firstOf = async (bytes, pw) => {
      const reader = new zip.ZipReader(new zip.Uint8ArrayReader(bytes), pw ? { password: pw } : {});
      const entries = await reader.getEntries();
      return { reader, entries };
    };
    const a = await firstOf(outer);
    const imagesZip = await a.entries.find((x) => x.filename === "images.zip").getData(new zip.Uint8ArrayWriter());
    const b = await firstOf(imagesZip, password);
    const pZip = await b.entries.find((x) => x.filename === "p.zip").getData(new zip.Uint8ArrayWriter(), { password });
    const c = await firstOf(pZip, password);
    const files = c.entries.filter((x) => !x.directory).sort((x, y) => x.filename.localeCompare(y.filename));

    let saved = 0;
    for (const f of files) {
      const ext = f.filename.split(".").pop().toLowerCase();
      const type = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/jpeg";
      const blob = await f.getData(new zip.BlobWriter(type), { password });
      const url = URL.createObjectURL(blob);
      lastFiles.push({ url, name: f.filename });
      const link = document.createElement("a");
      link.href = url; link.download = f.filename; link.title = "שמירת " + f.filename;
      const img = document.createElement("img");
      img.src = url;
      img.alt = f.filename;
      link.appendChild(img);
      $("thumbs").appendChild(link);
      saved++;
    }
    await Promise.all([a.reader.close(), b.reader.close(), c.reader.close()]);
    step("save", "done");
    await saveAll();
    status(`✓ ${saved} תמונות ירדו לתיקיית ההורדות`);
    $("saveAll").hidden = false;
    $("dlNote").hidden = false;

    // Clean up the run on GitHub (the images should not stay there).
    gh(`/repos/${cfg.repo}/actions/runs/${run.id}`, { method: "DELETE" }).catch(() => {});
  } catch (err) {
    step(current, "fail");
    let msg = err.user;
    if (!msg && (err.status === 401 || err.status === 403)) msg = "המפתח של GitHub לא תקין או שפג תוקפו. אפשר לעדכן אותו בהגדרות.";
    if (!msg && err.status === 404) msg = "המאגר או קובץ ההורדה לא נמצאו. כדאי לבדוק את ההגדרות.";
    status((msg || "משהו השתבש. כדאי לנסות שוב.") + (err.runUrl ? " (פרטים ב-GitHub)" : ""), true);
    console.error(err);
  } finally {
    $("go").disabled = false;
  }
});

$("saveAll").addEventListener("click", saveAll);

// ---------- init ----------
(async () => {
  const saved = await store.get(["token", "repo"]);
  if (saved.repo) cfg.repo = saved.repo;
  if (saved.token) cfg.token = saved.token;
  showSetup(!cfg.token);
  const p = new URLSearchParams(location.search).get("url");
  if (p) $("url").value = p;
  if (cfg.token) $("url").focus();
})();
