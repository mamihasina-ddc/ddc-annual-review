import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { SECTIONS, QUESTIONS, ROLES, ALWAYS_SKILLS, RULES } from "./questions.js";

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
const app = document.getElementById("app");
const state = { user: null, answers: {}, step: 0, submitted: false, submittedAt: null, open: {}, bootedFor: null };
let saveTimer = null;
let retryTimer = null;

// ---------- helpers
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v == null) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "checked" || k === "disabled" || k === "selected") el[k] = true;
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const norm = (it) => (typeof it === "string" ? { label: it, key: it } : { ...it, key: it.key ?? it.label });
const groups = (opts) =>
  opts[0] && opts[0].group !== undefined
    ? opts.map((g) => ({ group: g.group, items: g.items.map(norm) }))
    : [{ group: null, items: opts.map(norm) }];
const allItems = (opts) => groups(opts).flatMap((g) => g.items);
const findItem = (q, key) => allItems(q.options).find((i) => i.key === key);
const ROLE_SKILLS = new Map(allItems(ROLES).map((r) => [r.key, r.skills || []]));
// Skills shown (and required) in the skill-level question: those linked to the chosen roles, plus the ones everybody rates.
function neededSkills() {
  const set = new Set(ALWAYS_SKILLS);
  for (const k of (A("roles") && A("roles").v) || []) (ROLE_SKILLS.get(k) || []).forEach((x) => set.add(x));
  return set;
}

let n = 0;
for (const q of QUESTIONS) if (!q.unnumbered) q.num = ++n;
const TOTAL_NUMBERED = n;

const A = (id) => state.answers[id];
function setA(id, val) {
  if (val === undefined || val === "" || val === null) delete state.answers[id];
  else state.answers[id] = val;
  touch();
}
function touch() {
  cacheLocal();
  scheduleSave();
  updateProgress();
}
const localKey = () => `ddc-review-2026-${state.user.id}`;
function cacheLocal() {
  try {
    localStorage.setItem(localKey(), JSON.stringify({ answers: state.answers, step: state.step, ts: Date.now() }));
  } catch (e) { /* storage can be unavailable; the server copy still works */ }
}

// ---------- validation
function isAnswered(q) {
  const a = A(q.id);
  switch (q.type) {
    case "stars": case "scale": case "level":
      return Number.isInteger(a) && a >= 1 && a <= 5;
    case "short": case "long":
      return !!(a && a.trim());
    case "select": case "radio": {
      if (!a || !a.v) return false;
      const it = findItem(q, a.v);
      return !(it && it.specify && !((a.spec || "").trim()));
    }
    case "checks": case "rank": {
      if (!a || !a.v || !a.v.length) return false;
      if (q.type === "rank" && (a.v.length < (q.min ?? q.n) || a.v.length > q.n)) return false;
      if (q.max && a.v.length > q.max) return false;
      return a.v.every((v) => {
        const it = findItem(q, v);
        return !(it && it.specify) || ((a.spec || {})[v] || "").trim();
      });
    }
    case "grid":
      return q.rows.every((r) => {
        const row = norm(r);
        if (row.optional) return true;
        const x = a && a.rows && a.rows[row.label];
        return !!x && Number.isInteger(x.r) && x.r >= 1 && x.r <= 5;
      });
    case "skilllevels": {
      const lv = (a && a.levels) || {};
      return [...neededSkills()].every((k) => Number.isInteger(lv[k]) && lv[k] >= 1 && lv[k] <= 5);
    }
    default:
      return true;
  }
}
// "Answered" is lenient: any real answer counts, even a partial one (two picks out of five, some sliders moved).
function hasAnswer(q) {
  const a = A(q.id);
  switch (q.type) {
    case "short": case "long": return !!(a && a.trim());
    case "pair": return q.parts.some((p) => (A(p.id) || "").trim());
    case "refs": return !!a && a.some((r) => (r.u || "").trim() || (r.n || "").trim());
    case "grid": return !!a && Object.values(a.rows || {}).some((x) => x.r);
    case "skilllevels": return !!a && Object.keys(a.levels || {}).length > 0;
    case "checks": case "rank": return !!a && !!a.v && a.v.length > 0;
    case "radio": return !!a && !!a.v;
    default: return a != null;
  }
}
const countedQs = () => QUESTIONS.filter((q) => !q.unnumbered);
// Where the person stands against the submit rules.
function status() {
  const counted = countedQs();
  const answered = counted.filter(hasAnswer);
  const mustMissing = QUESTIONS.filter((q) => q.must && !hasAnswer(q));
  const sections = SECTIONS.filter((s) => RULES.perSection[s.id]).map((s) => {
    const have = counted.filter((q) => q.section === s.id && hasAnswer(q)).length;
    return { section: s, have, min: RULES.perSection[s.id], need: Math.max(0, RULES.perSection[s.id] - have) };
  });
  const totalNeed = Math.max(0, RULES.minAnswered - answered.length);
  const canSubmit = !mustMissing.length && sections.every((x) => !x.need) && totalNeed === 0;
  return { total: counted.length, answered: answered.length, mustMissing, sections, totalNeed, canSubmit };
}

// ---------- screens
function showMessage(title, body, actions = []) {
  app.replaceChildren(
    h("main", { class: "center" },
      h("div", { class: "card narrow" }, brandBlock(), h("h1", {}, title), h("p", { class: "lead" }, body), h("div", { class: "actions" }, actions)))
  );
}
function brandBlock() {
  return h("div", { class: "brand" }, h("img", { class: "brand-logo", alt: "DDC", src: "assets/logo.png" }), h("span", { class: "brand-sub" }, "Annual Review 2026"));
}

function showSignIn(error) {
  state.user = null;
  state.bootedFor = null;
  app.replaceChildren(
    h("main", { class: "center hero" },
      h("div", { class: "card narrow" },
        brandBlock(),
        h("h1", {}, "Your 2026 at ", h("b", {}, "DDC")),
        h("p", { class: "lead" }, "A short review of your year, your work and your plans for 2027. It takes about 25 to 30 minutes, and your answers save automatically so you can stop and continue later."),
        error ? h("p", { class: "error" }, error) : null,
        h("p", { class: "tip" }, "For the best experience, please fill in this review on a computer."),
        h("button", { class: "btn primary big", onclick: signIn }, "Continue with Google"),
        h("p", { class: "fine" }, "Use the Google account DDC has on file for you."),
        h("div", { class: "worldmap", "aria-hidden": "true" }))));
}
async function signIn() {
  const { error } = await sb.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: window.location.origin + window.location.pathname },
  });
  if (error) showSignIn("Sign-in failed: " + error.message);
}
async function signOut() {
  await sb.auth.signOut();
  showSignIn();
}

async function boot(session) {
  if (state.bootedFor === session.user.id) return;
  state.bootedFor = session.user.id;
  state.user = session.user;
  app.replaceChildren(h("main", { class: "center" }, h("p", { class: "muted" }, "Loading…")));
  const { data: allowed, error: aErr } = await sb.rpc("is_allowed");
  if (aErr) {
    return showMessage("We could not reach the server", "Please check your connection and reload the page.", [h("button", { class: "btn", onclick: () => location.reload() }, "Reload")]);
  }
  if (!allowed) {
    return showMessage("This account is not on the list", `You are signed in as ${session.user.email}. Only the DDC core team can fill in this review. If you think this is a mistake, tell Hasina which Google account you want to use.`,
      [h("button", { class: "btn primary", onclick: signOut }, "Sign out and use another account")]);
  }
  const { data: row, error } = await sb.from("responses").select("*").eq("user_id", session.user.id).maybeSingle();
  if (error) {
    return showMessage("We could not load your answers", error.message, [h("button", { class: "btn", onclick: () => location.reload() }, "Reload")]);
  }
  state.answers = (row && row.answers) || {};
  state.step = (row && row.current_step) || 0;
  state.submitted = !!row && row.status === "submitted";
  state.submittedAt = row && row.submitted_at;
  // A newer copy saved on this device (for example after a lost connection) wins over the server copy.
  try {
    const local = JSON.parse(localStorage.getItem(localKey()) || "null");
    if (local && !state.submitted && (!row || local.ts > new Date(row.updated_at).getTime())) {
      state.answers = local.answers || state.answers;
      state.step = local.step ?? state.step;
      scheduleSave(0);
    }
  } catch (e) { /* ignore */ }
  if (!A("name") && session.user.user_metadata && session.user.user_metadata.full_name) {
    state.answers.name = session.user.user_metadata.full_name;
  }
  state.step = Math.min(Math.max(state.step, 0), SECTIONS.length);
  render();
}

// ---------- autosave
function setSaveState(kind) {
  const el = document.getElementById("savestate");
  if (!el) return;
  const t = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  el.className = "savestate " + kind;
  el.textContent = { saving: "Saving…", saved: `Saved ${t}`, offline: "Offline: kept on this device, will retry", idle: "" }[kind] ?? "";
}
function scheduleSave(delay = 1200) {
  if (state.submitted) return;
  clearTimeout(saveTimer);
  setSaveState("saving");
  saveTimer = setTimeout(save, delay);
}
// Answers as stored in the database: empty example lines dropped. On submit, the AI usage level (1 to 5) is added for the analysis.
function serialize(final = false) {
  const out = JSON.parse(JSON.stringify(state.answers));
  for (const q of QUESTIONS) {
    if (q.type === "grid" && out[q.id] && out[q.id].rows) {
      const rows = Object.fromEntries(Object.entries(out[q.id].rows).filter(([, x]) => x.r || (x.c || "").trim() || (x.spec || "").trim()));
      if (Object.keys(rows).length) out[q.id].rows = rows; else delete out[q.id];
    }
    if (q.type === "refs" && Array.isArray(out[q.id])) {
      const rows = out[q.id].filter((r) => (r.u || "").trim() || (r.n || "").trim());
      if (rows.length) out[q.id] = rows; else delete out[q.id];
    }
  }
  if (final) {
    const q = QUESTIONS.find((x) => x.id === "q15");
    const v = (out.q15 && out.q15.v) || [];
    const lv = v.map((k) => (k === q.none ? q.noneLevel : (findItem(q, k) || {}).level || 0));
    if (lv.length) out._derived = { ai_usage_level: Math.max(...lv) };
  }
  return out;
}
async function save() {
  if (state.submitted || !state.user) return;
  clearTimeout(retryTimer);
  const { error } = await sb.from("responses").upsert(
    { user_id: state.user.id, email: state.user.email, answers: serialize(), current_step: state.step, status: "draft" },
    { onConflict: "user_id" }
  );
  if (error) {
    setSaveState("offline");
    retryTimer = setTimeout(save, 15000);
  } else setSaveState("saved");
}
window.addEventListener("online", () => state.user && !state.submitted && save());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && state.user && !state.submitted) { cacheLocal(); save(); }
});

// ---------- layout
function render() {
  if (state.submitted) return renderDone();
  const isReview = state.step >= SECTIONS.length;
  const steps = h("ol", { class: "steps" },
    [...SECTIONS.map((s) => s.title), "Review"].map((title, i) =>
      h("li", { class: i === state.step ? "on" : i < state.step ? "past" : "" },
        h("button", { type: "button", onclick: () => goTo(i), "aria-current": i === state.step ? "step" : false }, h("span", {}, i + 1), h("em", {}, title)))));
  app.replaceChildren(
    h("header", { class: "top" },
      h("div", { class: "top-in" },
        brandBlock(),
        h("div", { class: "who" }, h("span", { class: "email" }, state.user.email), h("button", { class: "linkbtn", onclick: signOut }, "Sign out"))),
      h("div", { class: "bar" }, h("div", { id: "barfill", class: "barfill" })),
      h("div", { class: "top-in sub" }, h("span", { id: "progtext", class: "muted" }), h("span", { id: "savestate", class: "savestate" }))),
    h("main", { class: "wrap" }, steps, isReview ? reviewNode(false) : sectionNode(SECTIONS[state.step]), navNode(isReview)));
  updateProgress();
  window.scrollTo({ top: 0 });
}
function goTo(i, qid) {
  state.step = i;
  cacheLocal();
  scheduleSave(300);
  render();
  if (qid) document.getElementById("q-" + qid)?.scrollIntoView({ behavior: "smooth", block: "center" });
}
function updateProgress() {
  const all = countedQs();
  const done = all.filter(hasAnswer).length;
  const fill = document.getElementById("barfill");
  const txt = document.getElementById("progtext");
  if (fill) fill.style.width = Math.round((done / all.length) * 100) + "%";
  if (txt) txt.textContent = `${done} of ${all.length} questions answered`;
}
function navNode(isReview) {
  return h("div", { class: "nav" },
    state.step > 0 ? h("button", { class: "btn", onclick: () => goTo(state.step - 1) }, "Back") : h("span"),
    isReview ? null : h("button", { class: "btn primary", onclick: () => goTo(state.step + 1) }, state.step === SECTIONS.length - 1 ? "Review my answers" : "Next"));
}
function sectionNode(s) {
  return h("section", { class: "card" },
    h("h1", {}, s.title),
    s.id === "about" ? h("p", { class: "lead" }, `Today is ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}. Your answers save automatically.`) : null,
    s.id === "about" ? h("p", { class: "tip only-small" }, "For the best experience, please fill in this review on a computer.") : null,
    s.intro ? h("p", { class: "lead" }, s.intro) : null,
    QUESTIONS.filter((q) => q.section === s.id).map(questionNode));
}

// ---------- question rendering
function rerender(q) {
  const old = document.getElementById("q-" + q.id);
  if (old) old.replaceWith(questionNode(q));
}
function tagFor(q) {
  if (q.type === "short" || q.type === "long" || q.type === "pair" || q.type === "refs") return h("span", { class: "tag" }, q.optional ? "Optional" : "Recommended");
  if (q.optional) return h("span", { class: "tag" }, "Optional");
  return q.must ? h("span", { class: "tag req" }, "Required") : null;
}
function textInput(id, { long = false, placeholder = "", label } = {}) {
  const common = {
    class: long ? "ta" : "tx", placeholder, "aria-label": label || placeholder || "Answer",
    oninput: (e) => setA(id, e.target.value),
  };
  if (long) { const t = h("textarea", { ...common, rows: 4 }); t.value = A(id) || ""; return t; }
  const i = h("input", { ...common, type: "text" }); i.value = A(id) || ""; return i;
}
function specifyInput(value, onInput) {
  const i = h("input", { class: "tx spec", type: "text", placeholder: "Please specify", "aria-label": "Please specify", oninput: (e) => onInput(e.target.value) });
  i.value = value || "";
  return i;
}

function questionNode(q) {
  const box = h("section", { class: "q", id: "q-" + q.id });
  box.append(h("div", { class: "qhead" }, q.num ? h("span", { class: "qnum" }, q.num) : null, h("h3", {}, q.text, tagFor(q))));
  if (q.hint) box.append(h("p", { class: "hint" }, q.hint));
  switch (q.type) {
    case "stars": box.append(starsNode(q)); break;
    case "scale": box.append(scaleNode(q)); break;
    case "radio": box.append(radioNode(q)); break;
    case "checks": box.append(checksNode(q)); break;
    case "rank": box.append(rankNode(q)); break;
    case "grid": box.append(gridNode(q)); break;
    case "level": box.append(q.bar ? levelBarNode(q) : levelNode(q)); break;
    case "skilllevels": box.append(skillLevelsNode(q)); break;
    case "refs": box.append(refsNode(q)); break;
    case "short": box.append(textInput(q.id, { placeholder: q.placeholder || "", label: q.text })); break;
    case "long": box.append(textInput(q.id, { long: true, label: q.text })); break;
    case "pair":
      box.append(h("div", { class: "pair" }, q.parts.map((p) => h("label", {}, h("span", {}, p.label), textInput(p.id, { label: p.label })))));
      break;
  }
  if (q.follow) {
    box.append(h("label", { class: "follow" }, h("span", {}, q.follow.text, h("span", { class: "tag" }, "Recommended")), textInput(q.follow.id, { label: q.follow.text })));
  }
  return box;
}

function starsNode(q) {
  const cur = A(q.id) || 0;
  return h("div", { class: "stars", role: "group", "aria-label": q.text },
    [1, 2, 3, 4, 5].map((i) =>
      h("button", { type: "button", class: "star" + (cur >= i ? " on" : ""), "aria-label": `${i} out of 5`, "aria-pressed": cur === i ? "true" : "false", onclick: () => { setA(q.id, i); rerender(q); } }, "★")),
    h("span", { class: "muted score" }, cur ? `${cur} / 5` : "1 = lowest, 5 = highest"));
}
function scaleNode(q) {
  const cur = A(q.id) || 0;
  return h("div", { class: "scale-wrap" },
    h("div", { class: "scale", role: "group", "aria-label": q.text },
      [1, 2, 3, 4, 5].map((i) => h("button", { type: "button", class: "sbtn" + (cur === i ? " on" : ""), "aria-pressed": cur === i ? "true" : "false", onclick: () => { setA(q.id, i); rerender(q); } }, i))),
    h("div", { class: "ends" }, h("span", {}, "1 · " + q.low), h("span", {}, "5 · " + q.high)));
}
function radioNode(q) {
  const a = A(q.id) || {};
  return h("div", { class: "opts" }, allItems(q.options).map((it) =>
    h("div", {},
      h("label", { class: "opt" + (a.v === it.key ? " on" : "") },
        h("input", { type: "radio", name: q.id, checked: a.v === it.key, onchange: () => { setA(q.id, { v: it.key, spec: "" }); rerender(q); } }), h("span", {}, it.label)),
      a.v === it.key && it.specify ? specifyInput(a.spec, (v) => setA(q.id, { ...A(q.id), spec: v })) : null)));
}

// Long lists: one collapsible block per section. Sections with answers open by themselves.
function groupedList(q, selected, renderItem, bodyClass) {
  const gs = groups(q.options);
  if (!gs[0].group) return [h("div", { class: bodyClass }, gs[0].items.map(renderItem))];
  const gkey = (g) => `${q.id}|grp|${g.group}`;
  const setAll = (open) => { gs.forEach((g) => { state.open[gkey(g)] = open; }); rerender(q); };
  const ctrl = h("div", { class: "grpctl" },
    h("button", { type: "button", class: "linkbtn", onclick: () => setAll(true) }, "Expand all"), " · ",
    h("button", { type: "button", class: "linkbtn", onclick: () => setAll(false) }, "Collapse all"));
  return [ctrl, ...gs.map((g) => {
    const cnt = g.items.filter((it) => selected.includes(it.key)).length;
    const d = h("details", { class: "grp", open: state.open[gkey(g)] ?? false },
      h("summary", {}, h("span", { class: "gname" }, g.group), cnt ? h("span", { class: "gcount" }, `${cnt} selected`) : null),
      h("div", { class: bodyClass }, g.items.map(renderItem)));
    d.addEventListener("toggle", () => { state.open[gkey(g)] = d.open; });
    return d;
  })];
}
function checksNode(q) {
  const a = A(q.id) || { v: [], spec: {} };
  const v = a.v || [];
  const full = q.max && v.length >= q.max;
  const toggle = (key, on) => {
    let next = v.filter((x) => x !== key);
    if (on) next = key === q.none ? [key] : [...next.filter((x) => x !== q.none), key];
    setA(q.id, next.length ? { v: next, spec: { ...(a.spec || {}) } } : undefined);
    rerender(q);
  };
  const row = (it) => h("div", {},
    h("label", { class: "opt" + (v.includes(it.key) ? " on" : "") },
      h("input", { type: "checkbox", checked: v.includes(it.key), disabled: !v.includes(it.key) && full && it.key !== q.none, onchange: (e) => toggle(it.key, e.target.checked) }),
      h("span", {}, it.label)),
    v.includes(it.key) && it.specify ? specifyInput((a.spec || {})[it.key], (t) => setA(q.id, { v: A(q.id).v, spec: { ...(A(q.id).spec || {}), [it.key]: t } })) : null);
  return h("div", { class: "opts" },
    q.max ? h("p", { class: "counter" }, `${v.length} of ${q.max} chosen`) : null,
    groupedList(q, v, row, "items"),
    q.none ? h("div", { class: "items none" }, row({ label: q.none, key: q.none })) : null);
}
// Ranking: a numbered leaderboard on top. Add a choice by tapping it or dragging it into a slot; reorder by dragging or with the arrows.
function rankNode(q) {
  const a = A(q.id) || { v: [], spec: {} };
  const v = a.v || [];
  const isNone = !!q.none && v[0] === q.none;
  const picks = isNone ? [] : v;
  const full = isNone || picks.length >= q.n;
  const save = (next) => {
    const spec = (A(q.id) || a).spec || {};
    setA(q.id, next.length ? { v: next, spec: { ...spec } } : undefined);
    rerender(q);
  };
  const add = (key, at) => {
    if (picks.includes(key) || full) return;
    const arr = [...picks]; arr.splice(Math.min(at ?? arr.length, arr.length), 0, key); save(arr);
  };
  const move = (key, to) => {
    const arr = picks.filter((x) => x !== key); arr.splice(Math.max(0, Math.min(to, arr.length)), 0, key); save(arr);
  };
  const remove = (key) => save(picks.filter((x) => x !== key));
  const shown = (k) => { const it = findItem(q, k); return it ? it.key : k; };

  const board = h("ol", { class: "board", "aria-label": "Your ranking" }, Array.from({ length: q.n }, (_, i) => {
    const key = picks[i];
    const li = h("li", { class: "slot" + (key ? " filled" : "") }, h("span", { class: "rank" }, i + 1));
    li.addEventListener("dragover", (e) => { e.preventDefault(); li.classList.add("over"); });
    li.addEventListener("dragleave", () => li.classList.remove("over"));
    li.addEventListener("drop", (e) => {
      e.preventDefault(); li.classList.remove("over");
      try {
        const d = JSON.parse(e.dataTransfer.getData("text/plain"));
        if (d.from === "board") move(d.key, i); else add(d.key, i);
      } catch (err) { /* not one of ours */ }
    });
    if (key) {
      const it = findItem(q, key) || {};
      li.setAttribute("draggable", "true");
      li.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", JSON.stringify({ key, from: "board" })); e.dataTransfer.effectAllowed = "move"; li.classList.add("drag"); });
      li.addEventListener("dragend", () => li.classList.remove("drag"));
      li.append(...[
        h("span", { class: "grip", "aria-hidden": "true" }, "⠿"),
        h("span", { class: "sname" }, shown(key)),
        h("span", { class: "slotbtns" },
          h("button", { type: "button", class: "iconbtn", "aria-label": `Move ${shown(key)} up`, disabled: i === 0, onclick: () => move(key, i - 1) }, "↑"),
          h("button", { type: "button", class: "iconbtn", "aria-label": `Move ${shown(key)} down`, disabled: i === picks.length - 1, onclick: () => move(key, i + 1) }, "↓"),
          h("button", { type: "button", class: "iconbtn", "aria-label": `Remove ${shown(key)}`, onclick: () => remove(key) }, "×")),
        it.specify ? h("div", { class: "gfull" }, specifyInput((a.spec || {})[key], (t) => setA(q.id, { v: A(q.id).v, spec: { ...(A(q.id).spec || {}), [key]: t } }))) : null,
      ].filter(Boolean));
    } else {
      li.append(h("span", { class: "ph" }, i < (q.min ?? q.n) ? "Drag a choice here, or tap one below" : "Optional"));
    }
    return li;
  }));

  const chip = (it) => {
    const r = picks.indexOf(it.key) + 1;
    const off = !r && full;
    const el = h("div", { class: "chip" + (r ? " on" : "") + (off ? " disabled" : ""), role: "button", tabindex: off ? "-1" : "0", "aria-pressed": r ? "true" : "false", "aria-disabled": off ? "true" : "false" },
      r ? h("b", { class: "badge" }, r) : null, it.label);
    const act = () => (r ? remove(it.key) : add(it.key));
    el.addEventListener("click", () => { if (!off) act(); });
    el.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && !off) { e.preventDefault(); act(); } });
    if (!r && !off) {
      el.setAttribute("draggable", "true");
      el.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", JSON.stringify({ key: it.key, from: "list" })); e.dataTransfer.effectAllowed = "copy"; });
    }
    return el;
  };
  return h("div", { class: "opts" },
    h("p", { class: "counter" }, "Your ranking: tap a choice below to add it, or drag it into a slot. Drag to reorder, or use the arrows."),
    board,
    picks.length ? h("button", { type: "button", class: "linkbtn", onclick: () => save([]) }, "Clear my ranking") : null,
    groupedList(q, picks, chip, "chips"),
    q.none ? h("div", { class: "items none" }, h("label", { class: "opt" + (isNone ? " on" : "") },
      h("input", { type: "checkbox", checked: isNone, onchange: (e) => { setA(q.id, e.target.checked ? { v: [q.none], spec: {} } : undefined); rerender(q); } }), h("span", {}, q.none))) : null);
}
const levelName = (t) => (typeof t === "string" ? t : t.name);
function levelNode(q) {
  const cur = A(q.id);
  return h("div", { class: "opts" }, q.levels.map((t, i) =>
    h("label", { class: "opt" + (cur === i + 1 ? " on" : "") },
      h("input", { type: "radio", name: q.id, checked: cur === i + 1, onchange: () => { setA(q.id, i + 1); rerender(q); } }),
      h("span", {}, h("b", {}, `${i + 1}. `), typeof t === "string" ? t : [h("b", {}, t.name), ` – ${t.desc}`]))));
}

// Horizontal bar with five labeled levels (tap a level; the bar fills up to it).
function levelBarNode(q) {
  const cur = A(q.id) || 0;
  return h("div", { class: "lvbar", role: "radiogroup", "aria-label": q.text }, q.levels.map((t, i) =>
    h("button", { type: "button", role: "radio", "aria-checked": cur === i + 1 ? "true" : "false", class: "lvseg" + (cur >= i + 1 ? " fill" : "") + (cur === i + 1 ? " on" : ""),
      onclick: () => { setA(q.id, cur === i + 1 ? undefined : i + 1); rerender(q); } },
      h("span", { class: "lvtrack" }), h("span", { class: "lvname" }, levelName(t)))));
}

// Skill levels: tap 1 to 5 next to each skill, grouped in sections that start open.
function skillLevelsNode(q) {
  const need = neededSkills();
  const showAll = !!state.open[q.id + "|all"];
  const names = q.levelNames;
  const cur = () => A(q.id) || { levels: {}, spec: {} };
  const setLevel = (key, val) => {
    const c = cur();
    const levels = { ...(c.levels || {}) };
    if (val == null) delete levels[key]; else levels[key] = val;
    setA(q.id, Object.keys(levels).length || Object.keys(c.spec || {}).length ? { levels, spec: c.spec || {} } : undefined);
  };
  const levels = cur().levels || {};
  const blocks = [];
  for (const g of groups(q.options)) {
    const items = g.items.filter((it) => showAll || need.has(it.key) || it.specify);
    if (!items.length) continue;
    const rateable = items.filter((it) => !it.specify);
    const rated = rateable.filter((it) => Number.isInteger(levels[it.key])).length;
    const rows = items.map((it) => {
      const val = levels[it.key];
      return h("div", { class: "srow" },
        h("span", { class: "sname" }, it.label),
        h("div", { class: "gbtns" }, [1, 2, 3, 4, 5].map((i) =>
          h("button", { type: "button", class: "gbtn" + (val === i ? " on" : ""), title: names[i - 1], "aria-pressed": val === i ? "true" : "false",
            "aria-label": `${it.label}: level ${i} of 5, ${names[i - 1]}`, onclick: () => { setLevel(it.key, val === i ? null : i); rerender(q); } }, i))),
        it.specify ? h("div", { class: "gfull" }, specifyInput((cur().spec || {})[it.key], (t) => { const c = cur(); setA(q.id, { levels: c.levels || {}, spec: { ...(c.spec || {}), [it.key]: t } }); })) : null);
    });
    const gkey = `${q.id}|grp|${g.group}`;
    const d = h("details", { class: "grp", open: state.open[gkey] ?? true },
      h("summary", {}, h("span", { class: "gname" }, g.group),
        h("span", { class: "gcount" + (rateable.length && rated === rateable.length ? " done" : "") }, rateable.length ? `${rated} of ${rateable.length} rated` : "")),
      h("div", { class: "items sl" }, rows));
    d.addEventListener("toggle", () => { state.open[gkey] = d.open; });
    blocks.push(d);
  }
  return h("div", { class: "opts" },
    h("p", { class: "legend" }, names.map((n, i) => h("span", {}, h("b", {}, i + 1), " " + n))),
    h("div", { class: "grpctl" },
      h("button", { type: "button", class: "linkbtn", onclick: () => { state.open[q.id + "|all"] = !showAll; rerender(q); } }, showAll ? "Show only the skills linked to my roles" : "My skills are not all listed: show every skill")),
    blocks);
}

// Examples of videos people like: any number of lines, each with a link and a short note.
function refsNode(q) {
  const stored = A(q.id);
  const rows = stored && stored.length ? stored : [{ u: "", n: "" }];
  const commit = () => setA(q.id, rows.length === 1 && !rows[0].u && !rows[0].n ? undefined : rows);
  const list = h("div", { class: "refs" });
  rows.forEach((r, i) => list.append(h("div", { class: "ref" },
    h("input", { class: "tx", type: "text", value: r.u, placeholder: "Link (YouTube, Vimeo, Instagram…)", "aria-label": `Example ${i + 1}: link`, oninput: (e) => { r.u = e.target.value; commit(); } }),
    h("input", { class: "tx", type: "text", value: r.n, placeholder: "What you like about it (type of video, style…)", "aria-label": `Example ${i + 1}: what you like`, oninput: (e) => { r.n = e.target.value; commit(); } }),
    rows.length > 1 ? h("button", { type: "button", class: "iconbtn", "aria-label": `Remove example ${i + 1}`, onclick: () => { rows.splice(i, 1); commit(); rerender(q); } }, "×") : h("span"))));
  return h("div", {}, list, h("button", { type: "button", class: "btn small", onclick: () => { rows.push({ u: "", n: "" }); setA(q.id, rows); rerender(q); } }, "+ Add another example"));
}

function gridNode(q) {
  const rows = (A(q.id) && A(q.id).rows) || {};
  const setRow = (label, patch) => {
    const cur = (A(q.id) && A(q.id).rows) || {};
    setA(q.id, { rows: { ...cur, [label]: { ...(cur[label] || {}), ...patch } } });
  };
  const wrap = h("div", { class: "grid" });
  q.rows.forEach((r) => {
    const row = norm(r);
    const x = rows[row.label] || {};
    const key = q.id + "|" + row.label;
    const open = state.open[key] || !!x.c;
    const btns = [1, 2, 3, 4, 5].map((i) =>
      h("button", { type: "button", class: "gbtn" + (x.r === i ? " on" : ""), "aria-label": `${row.label}: ${i} out of 5`, "aria-pressed": x.r === i ? "true" : "false", onclick: () => { setRow(row.label, { r: x.r === i ? undefined : i }); rerender(q); } }, i));
    wrap.append(h("div", { class: "grow" },
      h("div", { class: "glabel" }, row.label,
        q.commentPrompt ? h("button", { type: "button", class: "linkbtn cmt", onclick: () => { state.open[key] = !open; rerender(q); } }, open ? "hide comment" : x.c ? "edit comment" : "+ comment") : null,
        row.hint ? h("span", { class: "ghint" }, row.hint) : null),
      h("div", { class: "gbtns" }, btns),
      row.specify ? h("div", { class: "gfull" }, specifyInput(x.spec, (t) => setRow(row.label, { spec: t }))) : null,
      open ? h("div", { class: "gfull" }, (() => { const t = h("textarea", { class: "ta", rows: 2, placeholder: q.commentPrompt, "aria-label": "Comment on " + row.label, oninput: (e) => setRow(row.label, { c: e.target.value }) }); t.value = x.c || ""; return t; })()) : null));
  });
  if (q.groupComment) {
    wrap.append(h("label", { class: "follow" }, h("span", {}, q.groupComment.text, h("span", { class: "tag" }, "Recommended")), textInput(q.groupComment.id, { long: true, label: q.groupComment.text })));
  }
  return wrap;
}

// ---------- review and submit
function fmt(q) {
  const a = A(q.id);
  if (a == null) return null;
  const withSpec = (label, spec) => (spec ? `${label}: ${spec}` : label);
  switch (q.type) {
    case "stars": case "scale": return `${a} / 5`;
    case "level": return `${a}. ${levelName(q.levels[a - 1])}`;
    case "radio": return withSpec(a.v, a.spec);
    case "skilllevels": return Object.entries(a.levels || {}).map(([k, n]) => withSpec(`${k}: ${n}/5`, (a.spec || {})[k])).join("\n") || null;
    case "refs": return a.filter((r) => (r.u || "").trim() || (r.n || "").trim()).map((r) => [r.u, r.n].filter(Boolean).join(" – ")).join("\n") || null;
    case "checks": case "rank": return (a.v || []).map((v, i) => (q.type === "rank" && v !== q.none ? `${i + 1}. ` : "") + withSpec(v, (a.spec || {})[v])).join("; ");
    case "grid": return Object.entries(a.rows || {}).filter(([, x]) => x.r || x.c).map(([k, x]) => `${k}${x.spec ? " (" + x.spec + ")" : ""}: ${x.r ? x.r + "/5" : "no rating"}${x.c ? ` (“${x.c}”)` : ""}`).join("\n") || null;
    case "pair": return q.parts.map((p) => (A(p.id) ? `${p.label}: ${A(p.id)}` : null)).filter(Boolean).join("\n") || null;
    default: return String(a);
  }
}
function reviewNode(readonly) {
  const st = status();
  const sec = (s) => {
    const qs = QUESTIONS.filter((q) => q.section === s.id);
    return h("div", { class: "rsec" }, h("h3", {}, s.title),
      h("dl", {}, qs.map((q) => {
        const v = fmt(q);
        const extra = [q.follow && A(q.follow.id) ? `${q.follow.text} ${A(q.follow.id)}` : null, q.groupComment && A(q.groupComment.id) ? A(q.groupComment.id) : null].filter(Boolean).join("\n");
        return [
          h("dt", {}, q.num ? `${q.num}. ` : "", q.text),
          h("dd", { class: v || extra ? "" : "blank" }, [v, extra].filter(Boolean).join("\n") || "No answer"),
        ];
      })));
  };
  const jump = (q) => goTo(SECTIONS.findIndex((s) => s.id === q.section), q.id);
  // Questions still open, by page. Pages that still need answers come first and are opened.
  const remaining = () => {
    const blocks = SECTIONS.map((s) => {
      const qs = QUESTIONS.filter((q) => q.section === s.id && !hasAnswer(q));
      const need = (st.sections.find((x) => x.section.id === s.id) || {}).need || 0;
      return { s, qs, need };
    }).filter((b) => b.qs.length);
    blocks.sort((a, b) => (b.need > 0) - (a.need > 0));
    return h("div", { class: "remain" }, blocks.map((b) =>
      h("details", { class: "grp", open: b.need > 0 || b.qs.some((q) => q.must) },
        h("summary", {}, h("span", { class: "gname" }, b.s.title),
          h("span", { class: "gcount" + (b.need ? " need" : "") }, b.need ? `answer at least ${b.need} more` : `${b.qs.length} open`)),
        h("ul", { class: "rlist" }, b.qs.map((q) =>
          h("li", {}, h("button", { type: "button", class: "linkbtn", onclick: () => jump(q) }, (q.num ? q.num + ". " : "") + q.text),
            q.must ? h("span", { class: "tag req" }, "Required") : null))))));
  };
  const needs = [];
  st.mustMissing.forEach((q) => needs.push(h("li", {}, h("button", { type: "button", class: "linkbtn", onclick: () => jump(q) }, (q.num ? q.num + ". " : "") + q.text), " (required)")));
  st.sections.filter((x) => x.need).forEach((x) => needs.push(h("li", {}, `${x.section.title}: at least ${x.need} more ${x.need === 1 ? "answer" : "answers"}`)));
  const sectionNeed = st.sections.reduce((t, x) => t + x.need, 0);
  const extra = st.totalNeed - sectionNeed;
  if (extra > 0) needs.push(h("li", {}, `${extra} more ${extra === 1 ? "answer" : "answers"} on any page, to reach ${RULES.minAnswered} in total`));
  const left = st.total - st.answered;
  const intro = readonly ? null
    : !st.canSubmit
      ? h("div", { class: "note" },
          h("strong", {}, "Thank you for the answers you have given so far."),
          h("p", {}, `You have answered ${st.answered} of ${st.total} questions. A few more are needed before you can submit:`),
          h("ul", {}, needs))
      : left
        ? h("div", { class: "note ok" },
            h("strong", {}, `Thank you. You have answered ${st.answered} of ${st.total} questions, which is enough to submit.`),
            h("p", {}, "We appreciate it. We would still love to hear more from you, so have a look at the questions that are still open below and answer the ones you like."))
        : h("div", { class: "note ok" }, h("strong", {}, `Thank you. You have answered all ${st.total} questions.`));
  return h("section", { class: "card" },
    h("h1", {}, readonly ? "Your submitted answers" : "Review and submit"),
    intro,
    readonly || !left ? null : h("div", {}, h("h2", { class: "sub" }, "Questions still open"), remaining()),
    h("h2", { class: "sub" }, "Your answers"),
    SECTIONS.map(sec),
    readonly ? null : h("button", { class: "btn primary big", disabled: !st.canSubmit, id: "submitbtn", onclick: submit }, "Submit my review"),
    readonly ? null : h("p", { class: "fine" }, "You will not be able to change your answers after you submit."),
    h("p", { id: "submitmsg", class: "error" }));
}
async function submit() {
  if (!status().canSubmit) return;
  const btn = document.getElementById("submitbtn");
  btn.disabled = true; btn.textContent = "Submitting…";
  clearTimeout(saveTimer);
  const { error } = await sb.from("responses").upsert(
    { user_id: state.user.id, email: state.user.email, answers: serialize(true), current_step: SECTIONS.length, status: "submitted" },
    { onConflict: "user_id" }
  );
  if (error) {
    btn.disabled = false; btn.textContent = "Submit my review";
    document.getElementById("submitmsg").textContent = "Could not submit: " + error.message + ". Your answers are safe on this device. Please try again.";
    return;
  }
  state.submitted = true;
  try { localStorage.removeItem(localKey()); } catch (e) { /* ignore */ }
  renderDone();
}
function renderDone() {
  app.replaceChildren(
    h("header", { class: "top" }, h("div", { class: "top-in" }, brandBlock(), h("div", { class: "who" }, h("span", { class: "email" }, state.user.email), h("button", { class: "linkbtn", onclick: signOut }, "Sign out")))),
    h("main", { class: "wrap" },
      h("section", { class: "card thanks" }, h("h1", {}, "Thank you"), h("p", { class: "lead" }, "Your review is submitted. We will use it to set goals for 2027 and to prepare our one-to-one conversation.")),
      reviewNode(true)));
}

// ---------- start
sb.auth.onAuthStateChange((evt, session) => {
  if (evt === "SIGNED_OUT") showSignIn();
  else if (session && (evt === "SIGNED_IN" || evt === "INITIAL_SESSION")) boot(session);
});
(async () => {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) showSignIn();
  else boot(session);
  if (window.location.search.includes("code=")) history.replaceState({}, "", window.location.pathname);
})();
