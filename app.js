import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { h } from "./dom.js";
import { levelLabel, LEVEL_NAMES } from "./insights.js";
import { reviewPanel, teamInsightsNode } from "./reports.js";
import { myInterviewCard, interviewsPage } from "./interviews.js";
import { SECTIONS, QUESTIONS, RULES, SKILL_LEVELS, CONFIDENT, WRAP_NOTE, ACCESS_NOTE } from "./questions.js";

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
const app = document.getElementById("app");
const state = { role: null, view: "form", user: null, answers: {}, step: 0, submitted: false, submittedAt: null, open: {}, bootedFor: null };
let saveTimer = null;
let retryTimer = null;

// ---------- helpers
const norm = (it) => (typeof it === "string" ? { label: it, key: it } : { ...it, key: it.key ?? it.label });
const groups = (opts) =>
  opts[0] && opts[0].group !== undefined
    ? opts.map((g) => ({ group: g.group, intro: g.intro, items: g.items.map(norm) }))
    : [{ group: null, items: opts.map(norm) }];
const allItems = (opts) => groups(opts).flatMap((g) => g.items);
const findItem = (q, key) => allItems(q.options).find((i) => i.key === key);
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
    case "skillplan": return !!a && Object.keys(a.skills || {}).length > 0;
    case "teach": return !!a && !!a.v && a.v.length > 0;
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
  try { const { data: role } = await sb.rpc("my_role"); state.role = role || "member"; } catch (e) { state.role = "member"; }
  try { const { data: ia } = await sb.rpc("is_interview_admin"); state.ivAdmin = !!ia; } catch (e) { state.ivAdmin = false; }
  await loadInterviews();
  await loadNotes();
  const { data: row, error } = await sb.from("responses").select("*").eq("user_id", session.user.id).maybeSingle();
  if (error) {
    return showMessage("We could not load your answers", error.message, [h("button", { class: "btn", onclick: () => location.reload() }, "Reload")]);
  }
  state.answers = (row && row.answers) || {};
  state.base = JSON.parse(JSON.stringify(state.answers)); // what the server held when this tab last synced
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
    const d = {};
    const q = QUESTIONS.find((x) => x.id === "q15");
    const v = (out.q15 && out.q15.v) || [];
    const lv = v.map((k) => (k === q.none ? q.noneLevel : (findItem(q, k) || {}).level || 0));
    if (lv.length) d.ai_usage_level = Math.max(...lv);
    const sk = (out.q11 && out.q11.skills) || {};
    const sp = (out.q11 && out.q11.spec) || {};
    const gap = Object.fromEntries(Object.entries(sk).map(([k, x]) => [k.startsWith("custom|") ? `${k.split("|")[1]}: ${sp[k] || "Another skill"}` : k, Math.round((x.t - x.c) * 100) / 100]));
    if (Object.keys(gap).length) d.skill_growth_2027 = gap;
    if (Object.keys(d).length) out._derived = d;
  }
  return out;
}
// Before writing, fetch what the server holds. Anything another tab or device saved since this tab last synced
// is kept, unless this tab changed that same answer. This way an older open tab can no longer wipe newer answers.
async function mergeWithServer() {
  const { data: srv, error } = await sb.from("responses").select("answers,status").eq("user_id", state.user.id).maybeSingle();
  if (error) throw error;
  if (srv && srv.status === "submitted") return "submitted";
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const server = (srv && srv.answers) || {}, base = state.base || {}, mine = serialize();
  const merged = {};
  for (const k of new Set([...Object.keys(server), ...Object.keys(mine), ...Object.keys(base)])) {
    if (k === "_derived") continue;
    const takeServer = same(mine[k], base[k]) && !same(server[k], base[k]); // this tab did not touch it, the server has a newer value
    const v = takeServer ? server[k] : mine[k];
    if (takeServer) { if (v === undefined) delete state.answers[k]; else state.answers[k] = JSON.parse(JSON.stringify(v)); state.pulled = true; }
    if (v !== undefined) merged[k] = v;
  }
  return merged;
}
async function save() {
  if (state.submitted || !state.user) return;
  clearTimeout(retryTimer);
  let merged;
  try { merged = await mergeWithServer(); } catch (e) { setSaveState("offline"); retryTimer = setTimeout(save, 15000); return; }
  if (merged === "submitted") { const el = document.getElementById("savestate"); if (el) { el.className = "savestate offline"; el.textContent = "Already submitted in another window. Please reload."; } return; }
  const { error } = await sb.from("responses").upsert(
    { user_id: state.user.id, email: state.user.email, answers: merged, current_step: state.step, status: "draft" },
    { onConflict: "user_id" }
  );
  if (!error) state.base = JSON.parse(JSON.stringify(merged));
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
// ---------- interviews (schedule comes from the planning sheet)
const meEmail = () => (state.user && state.user.email ? state.user.email.toLowerCase() : "");
async function loadInterviews() {
  try {
    const { data, error } = await sb.from("interviews").select("*").order("start_at", { ascending: true, nullsFirst: false });
    state.interviews = error ? (state.interviews || []) : data || [];
  } catch (e) { state.interviews = state.interviews || []; }
  return state.interviews;
}
const myInterviewsAsInterviewee = () => (state.interviews || []).filter((iv) => (iv.interviewee_emails || []).includes(meEmail()));
const myInterviewsAsInterviewer = () => (state.interviews || []).filter((iv) => state.ivAdmin || (iv.interviewer_emails || []).includes(meEmail()));
async function getBusy(iv) { const { data, error } = await sb.rpc("interview_busy", { p_id: iv.id }); if (error) throw error; return data || []; }
async function bookInterview(iv, iso) {
  const { error } = await sb.rpc("interview_schedule", { p_id: iv.id, p_start: iso });
  return error ? error.message : null;
}
async function afterInterviewChange() {
  await loadInterviews();
  if (state.view === "interviews") renderInterviews(true);
  else if (state.view === "form" && state.submitted) renderDone();
}
const ivCtx = () => ({ onReply: replyToInterview, onBook: bookInterview, getBusy, onDone: afterInterviewChange });
async function replyToInterview(iv, reply, note) {
  const { error } = await sb.rpc("interview_reply", { p_id: iv.id, p_reply: reply, p_note: note || null });
  if (error) return error.message;
  iv.reply = reply; iv.reply_note = note || null; iv.replied_at = new Date().toISOString();
  return null;
}
function renderInterviews(noReload) {
  app.replaceChildren(
    h("header", { class: "top" }, h("div", { class: "top-in" }, brandBlock(),
      h("div", { class: "who" }, h("span", { class: "email" }, state.user.email), teamLink(), h("button", { class: "linkbtn", onclick: () => { state.view = "form"; render(); } }, state.submitted ? "My submitted review" : "My questionnaire"), h("button", { class: "linkbtn", onclick: signOut }, "Sign out")))),
    h("main", { class: "wrap" }, interviewsPage(myInterviewsAsInterviewer(), { all: !!state.ivAdmin, ctx: ivCtx() })));
  window.scrollTo({ top: 0 });
  if (noReload) return;
  loadInterviews().then(() => { if (state.view === "interviews" && !document.activeElement?.closest?.("textarea")) { const y = window.scrollY; renderInterviews(true); window.scrollTo({ top: y }); } });
}
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible" || !state.user) return;
  const before = JSON.stringify(state.interviews || []);
  await loadInterviews();
  if (before === JSON.stringify(state.interviews || [])) return;
  if (document.activeElement && document.activeElement.tagName === "TEXTAREA") return;
  if (state.view === "interviews") renderInterviews(true);
  else if (state.view === "form" && state.submitted) renderDone();
});

function render() {
  if (state.view === "insights") return renderInsights();
  if (state.view === "interviews") return renderInterviews();
  if (state.view !== "form") return renderTeam();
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
        h("div", { class: "who" }, h("span", { class: "email" }, state.user.email), teamLink(), h("button", { class: "linkbtn", onclick: signOut }, "Sign out"))),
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
    s.id === "about" ? h("p", { class: "lead" }, "Plan about 30 minutes if you mostly rate and choose, and 45 to 60 minutes if you also write detailed answers. You do not need to comment on every question, and you can stop and come back: your answers save automatically.") : null,
    s.id === "about" ? h("p", { class: "lead" }, "Your answers should reflect your own experience and your own words. It is fine to use tools such as AI voice notes or transcription to help you express yourself, as long as the content comes from you. Short, plain answers are welcome.") : null,
    s.id === "about" ? h("p", { class: "tip only-small" }, "For the best experience, please fill in this review on a computer.") : null,
    s.id === "about" ? h("p", { class: "fine" }, ACCESS_NOTE) : null,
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

// ---------- notes on the questions (administrators and managers only)
const canNote = () => state.role === "admin" || state.role === "manager";
async function loadNotes() {
  state.notes = {}; state.staff = [];
  if (!canNote()) return;
  try {
    const { data } = await sb.from("question_comments").select("*").order("created_at");
    (data || []).forEach((c) => { (state.notes[c.question_id] = state.notes[c.question_id] || []).push(c); });
  } catch (e) { /* table not created yet: no notes */ }
  try { const { data } = await sb.rpc("staff_names"); state.staff = Array.isArray(data) ? data : []; } catch (e) { /* older database */ }
}
const firstName = (email, fallback) => {
  const f = (state.staff || []).find((x) => x.email === String(email).toLowerCase());
  if (f) return f.first;
  const raw = String(fallback || email || "").split("@")[0].split(/[ ._]/)[0];
  return raw.charAt(0).toUpperCase() + raw.slice(1);
};
const stamp = (t) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
function withMentions(text) {
  const names = (state.staff || []).map((x) => x.first).filter(Boolean);
  if (!names.length) return [text];
  const re = new RegExp("(@(?:" + names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")\\b)", "g");
  return text.split(re).map((part, i) => (i % 2 ? h("span", { class: "mention" }, part) : part));
}
function notesNode(q) {
  const all = () => (state.notes && state.notes[q.id]) || [];
  const roots = () => all().filter((c) => !c.parent_id);
  const wrap = h("div", { class: "qnotes" });
  const ui = (state.notesUi = state.notesUi || {});
  const st = (ui[q.id] = ui[q.id] || { open: false, showResolved: false, replyTo: null, editing: null, draft: "" });
  const mentionsOf = (body) => (state.staff || []).filter((x) => body.includes("@" + x.first)).map((x) => x.email);

  // one editor used for new notes, replies and edits
  const editor = ({ initial = "", cta, onSave, onCancel }) => {
    const ta = h("textarea", { rows: 3, maxlength: 2000, placeholder: "Write a note. Use @Name to tag a colleague.", "aria-label": "Note" });
    ta.value = initial;
    const msg = h("p", { class: "error", role: "alert" });
    const tags = (state.staff || []).filter((x) => x.email !== meEmail()).map((x) =>
      h("button", { type: "button", class: "tagbtn", title: "Tag " + x.first, onclick: () => { ta.value += (ta.value && !/\s$/.test(ta.value) ? " " : "") + "@" + x.first + " "; ta.focus(); } }, "@" + x.first));
    const save = h("button", { type: "button", class: "btn small", onclick: async () => {
      const body = ta.value.trim(); if (!body) { msg.textContent = "Write something first, or cancel."; return; }
      save.disabled = true; const err = await onSave(body); save.disabled = false;
      if (err) msg.textContent = "Could not save: " + err;
    } }, cta);
    return h("div", { class: "noteed" }, ta, tags.length ? h("div", { class: "tagrow" }, h("span", { class: "fine nomargin" }, "Tag:"), tags) : null, msg,
      h("div", { class: "actions" }, save, h("button", { type: "button", class: "btn small ghost", onclick: onCancel }, "Cancel")));
  };
  const done = () => { st.replyTo = null; st.editing = null; draw(); };

  const noteItem = (c, isReply) => {
    if (st.editing === c.id) return h("div", { class: "note" }, editor({ initial: c.body, cta: "Save changes", onCancel: done, onSave: async (body) => {
      const patch = { body, edited_at: new Date().toISOString(), mentions: mentionsOf(body) };
      const { error } = await sb.from("question_comments").update(patch).eq("id", c.id);
      if (error) return error.message; Object.assign(c, patch); done(); } }));
    const mine = c.author_email === meEmail();
    return h("div", { class: "note" + (isReply ? " reply" : "") },
      h("div", { class: "notemeta" }, h("strong", {}, firstName(c.author_email, c.author_name)), h("time", { datetime: c.created_at }, stamp(c.created_at)), c.edited_at ? h("em", { title: "Edited " + stamp(c.edited_at) }, "(edited)") : null),
      h("p", {}, withMentions(c.body)),
      h("div", { class: "noteact" },
        isReply ? null : h("button", { type: "button", class: "linkbtn", onclick: () => { st.replyTo = c.id; st.editing = null; draw(); } }, "Reply"),
        mine ? h("button", { type: "button", class: "linkbtn", onclick: () => { st.editing = c.id; st.replyTo = null; draw(); } }, "Edit") : null,
        mine ? h("button", { type: "button", class: "linkbtn", onclick: async () => {
          if (!window.confirm(isReply ? "Delete this reply?" : "Delete this note and its replies?")) return;
          const { error } = await sb.from("question_comments").delete().eq("id", c.id);
          if (error) { alert("Could not delete: " + error.message); return; }
          state.notes[q.id] = all().filter((x) => x.id !== c.id && x.parent_id !== c.id); draw(); } }, "Delete") : null,
        isReply ? null : h("button", { type: "button", class: "linkbtn", onclick: async () => {
          const res = !c.resolved_at; const { error } = await sb.rpc("resolve_comment", { p_id: c.id, p_resolved: res });
          if (error) { alert("Could not update: " + error.message); return; }
          c.resolved_at = res ? new Date().toISOString() : null; c.resolved_by = res ? meEmail() : null; draw(); } }, c.resolved_at ? "Reopen" : "Resolve")));
  };
  const thread = (c) => {
    const replies = all().filter((x) => x.parent_id === c.id);
    return h("div", { class: "thread" + (c.resolved_at ? " resolved" : "") },
      c.resolved_at ? h("div", { class: "resolvedtag" }, `✓ Resolved by ${firstName(c.resolved_by)} · ${stamp(c.resolved_at)}`) : null,
      noteItem(c, false), replies.map((r) => noteItem(r, true)),
      st.replyTo === c.id ? h("div", { class: "reply" }, editor({ cta: "Reply", onCancel: done, onSave: async (body) => {
        const { data, error } = await sb.from("question_comments").insert({ question_id: q.id, parent_id: c.id, body, mentions: mentionsOf(body), author_name: firstName(meEmail(), state.user.user_metadata?.full_name) }).select().single();
        if (error) return error.message; (state.notes[q.id] = state.notes[q.id] || []).push(data); done(); } })) : null);
  };
  const draw = () => {
    const openN = roots().filter((c) => !c.resolved_at).length, resN = roots().length - openN;
    const btn = h("button", { type: "button", class: "notebtn" + (openN ? " has" : ""), "aria-expanded": st.open ? "true" : "false", title: "Notes for administrators and managers",
      onclick: () => { st.open = !st.open; st.replyTo = null; st.editing = null; draw(); } },
      "💬 ", openN ? `${openN} note${openN > 1 ? "s" : ""}` : resN ? `${resN} resolved` : "Add note");
    const parts = [btn];
    if (st.open) {
      const shown = roots().filter((c) => st.showResolved || !c.resolved_at);
      parts.push(h("div", { class: "notepanel" },
        h("button", { type: "button", class: "xbtn", "aria-label": "Close notes", title: "Close", onclick: () => { st.open = false; st.replyTo = null; st.editing = null; draw(); } }, "✕"),
        shown.map(thread),
        resN ? h("button", { type: "button", class: "linkbtn", onclick: () => { st.showResolved = !st.showResolved; draw(); } }, st.showResolved ? "Hide resolved" : `Show ${resN} resolved`) : null,
        editor({ initial: st.draft, cta: "Save note", onCancel: () => { st.draft = ""; st.open = false; draw(); }, onSave: async (body) => {
          const { data, error } = await sb.from("question_comments").insert({ question_id: q.id, body, mentions: mentionsOf(body), author_name: firstName(meEmail(), state.user.user_metadata?.full_name) }).select().single();
          if (error) return error.message; (state.notes[q.id] = state.notes[q.id] || []).push(data); st.draft = ""; draw(); } })));
    }
    wrap.replaceChildren(...parts);
  };
  draw();
  return wrap;
}

function questionNode(q) {
  const box = h("section", { class: "q", id: "q-" + q.id });
  box.append(h("div", { class: "qhead" }, q.num ? h("span", { class: "qnum" }, q.num) : null, h("h3", {}, q.text, tagFor(q))));
  if (canNote()) box.append(notesNode(q));
  if (q.hint) box.append(h("p", { class: "hint" }, q.hint));
  switch (q.type) {
    case "stars": box.append(starsNode(q)); break;
    case "scale": box.append(scaleNode(q)); break;
    case "radio": box.append(radioNode(q)); break;
    case "checks": box.append(checksNode(q)); break;
    case "rank": box.append(rankNode(q)); break;
    case "grid": box.append(gridNode(q)); break;
    case "level": box.append(q.bar ? levelBarNode(q) : levelNode(q)); break;
    case "skillplan": box.append(skillPlanNode(q)); break;
    case "teach": box.append(teachNode(q)); break;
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

// ---------- skills: current level (2026), target level (2027), and who could teach
const SKILL_Q = () => QUESTIONS.find((x) => x.type === "skillplan");
const planOf = () => (A(SKILL_Q().id) || {}).skills || {};
const specOf = () => (A(SKILL_Q().id) || {}).spec || {};
// Name shown for a skill key. "Other" skills use what the person typed; the wrap book exists once per phase.
function skillName(key) {
  const it = findItem(SKILL_Q(), key);
  if (it && it.specify) return specOf()[key] || it.label;
  if (key.startsWith("custom|")) return specOf()[key] || "Another skill";
  const m = /^(.*) \[(.+)\]$/.exec(key);
  return m ? `${m[1]} – ${m[2]}` : (it ? it.label : key);
}
const teachable = () => Object.entries(planOf()).filter(([, x]) => x.c >= CONFIDENT - 0.15).map(([k]) => k);
function pruneTeach() {
  const t = QUESTIONS.find((x) => x.type === "teach");
  const a = A(t.id);
  if (!a) return;
  const ok = new Set(teachable());
  const v = a.v.filter((k) => k === t.none || ok.has(k));
  if (v.length !== a.v.length) setA(t.id, v.length ? { v } : undefined);
}
function savePlan(q, skills, spec) {
  setA(q.id, Object.keys(skills).length ? { skills, spec } : undefined);
  pruneTeach();
  const t = QUESTIONS.find((x) => x.type === "teach");
  rerender(q); rerender(t);
}

const wrapCallout = () => h("p", { class: "fine wrapnote" }, h("b", {}, WRAP_NOTE.title + ". "), WRAP_NOTE.text);

// One slider from 0 to 5. It stays "unset" until the person touches it.
function levelSlider(title, initial, onChange) {
  let value = initial;
  const label = h("span", { class: "lslabel" });
  const input = h("input", { type: "range", min: 0, max: 5, step: 0.05, "aria-label": title });
  const wrap = h("div", { class: "lsl" + (initial == null ? " unset" : "") });
  const show = () => {
    const v = value == null ? 2.5 : value;
    input.value = v;
    input.style.setProperty("--p", (v / 5) * 100 + "%");
    label.textContent = value == null ? "Tap or drag the bar" : levelLabel(value);
  };
  const touch = () => {
    value = Math.round(parseFloat(input.value) * 100) / 100;
    wrap.classList.remove("unset");
    show();
    onChange(value);
  };
  input.addEventListener("input", touch);
  input.addEventListener("pointerup", touch);
  input.addEventListener("keydown", () => setTimeout(touch));
  show();
  wrap.append(
    h("div", { class: "lshead" }, h("strong", {}, title), label),
    input,
    h("div", { class: "lsticks", "aria-hidden": "true" }, LEVEL_NAMES.map((n, i) =>
      h("span", { style: `left:${i * 20}%`, class: i === 0 ? "first" : i === 5 ? "last" : "" }, n))));
  return { node: wrap, get: () => value };
}

// The pop-up that asks for the two levels of one skill.
function openSkillDialog(q, it) {
  const plan = planOf();
  const existing = plan[it.key];
  const spec = { ...specOf() };
  let name = spec[it.key] || "";
  let cur = existing ? existing.c : null;
  let tgt = existing ? existing.t : null;
  const ok = h("button", { type: "button", class: "btn primary" }, "Validate");
  const check = () => { ok.disabled = !(cur != null && tgt != null && (!it.specify || name.trim())); };
  const sCur = levelSlider("Your current level (2026)", cur, (v) => { cur = v; check(); });
  const sTgt = levelSlider("How you would like to improve this skill in the coming year (2027)", tgt, (v) => { tgt = v; check(); });
  const prev = document.activeElement;
  const close = () => { overlay.remove(); document.body.classList.remove("modal-open"); document.removeEventListener("keydown", onKey); if (prev && prev.focus) prev.focus(); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  const save = (skills, sp) => { close(); savePlan(q, skills, sp); };
  ok.addEventListener("click", () => {
    if (ok.disabled) return;
    const skills = { ...planOf(), [it.key]: { ...(existing || {}), c: cur, t: tgt } };
    if (it.specify) spec[it.key] = name.trim();
    save(skills, spec);
  });
  const remove = () => {
    const skills = { ...planOf() };
    delete skills[it.key];
    delete spec[it.key];
    save(skills, spec);
  };
  const nameInput = it.specify ? h("label", { class: "dname" }, h("span", {}, "Name of the skill"),
    (() => { const i = h("input", { class: "tx", type: "text", placeholder: "Please specify", oninput: (e) => { name = e.target.value; check(); } }); i.value = name; return i; })()) : null;
  const overlay = h("div", { class: "overlay", role: "dialog", "aria-modal": "true", "aria-label": it.label },
    h("div", { class: "modal" },
      h("h2", {}, it.specify ? "Another skill" : skillName(it.key)),
      nameInput,
      it.hint ? h("p", { class: "skillhint" }, it.hint) : null,
      it.wrap ? wrapCallout() : null,
      h("p", { class: "hint0" }, "Move each bar to the level that fits. You can stop between two levels."),
      sCur.node, sTgt.node,
      h("details", { class: "lvhelp" }, h("summary", {}, "What do the levels mean?"),
        h("ul", {}, SKILL_LEVELS.map((l) => h("li", {}, h("b", {}, l.name), ` – ${l.desc}`)))),
      h("div", { class: "mactions" },
        ok,
        h("button", { type: "button", class: "btn", onclick: close }, "Cancel"),
        h("button", { type: "button", class: "linkbtn", onclick: remove }, existing ? "Remove this skill" : "Not for me, untick this skill"))));
  check();
  document.body.append(overlay);
  document.body.classList.add("modal-open");
  document.addEventListener("keydown", onKey);
  overlay.querySelector("input[type=range]").focus();
}

// Skills grouped in collapsed sections; tick a skill to set its two levels.
function skillPlanNode(q) {
  const plan = planOf();
  const comment = (key, val) => {
    const c = A(q.id) || { skills: {}, spec: {} };
    const skills = { ...c.skills, [key]: { ...c.skills[key], note: val } };
    if (!val) delete skills[key].note;
    setA(q.id, { skills, spec: c.spec || {} });
  };
  const gs = groups(q.options);
  const gkey = (g) => `${q.id}|grp|${g.group}`;
  const setAll = (open) => { gs.forEach((g) => { state.open[gkey(g)] = open; }); rerender(q); };
  const customKeys = (g) => Object.keys(plan).filter((k) => k.startsWith(`custom|${g.group}|`));
  const customItem = (g, key) => ({ label: "Another skill", key, specify: true });
  const addBtn = (g) => h("button", { type: "button", class: "linkbtn addskill", onclick: () => openSkillDialog(q, customItem(g, `custom|${g.group}|${Date.now()}`)) }, `+ Add a skill in ${g.group.toLowerCase()}`);
  const rows = (g) => [...g.items, ...customKeys(g).map((k) => customItem(g, k))].map((it) => {
    if (it.heading) return h("h4", { class: "subhead" }, it.heading);
    const x = plan[it.key];
    const nkey = `${q.id}|note|${it.key}`;
    const noteOpen = x && (state.open[nkey] || x.note);
    return h("div", { class: "prow" + (x ? " on" : "") },
      h("div", { class: "pline" },
        h("button", { type: "button", class: "pick", "aria-pressed": x ? "true" : "false", onclick: () => openSkillDialog(q, it) },
          h("span", { class: "box" }, x ? "✓" : ""),
          h("span", { class: "sname" }, it.specify && x ? skillName(it.key) : it.label, it.hint ? h("span", { class: "shint" }, it.hint) : null)),
        x ? h("span", { class: "recap" }, h("span", {}, "2026: ", h("b", {}, levelLabel(x.c).toLowerCase())), " · ", h("span", {}, "2027: ", h("b", {}, levelLabel(x.t).toLowerCase()))) : null,
        x && !noteOpen ? h("button", { type: "button", class: "linkbtn small", onclick: () => { state.open[nkey] = true; rerender(q); } }, "Add comment (optional)") : null),
      noteOpen ? h("input", { class: "tx note-in", type: "text", placeholder: "Comment (optional): your specific needs, or paste part of the description", "aria-label": `Comment on ${it.label}`, value: x.note || "", oninput: (e) => comment(it.key, e.target.value) }) : null);
  });
  return h("div", { class: "opts" },
    h("div", { class: "grpctl" },
      h("button", { type: "button", class: "linkbtn", onclick: () => setAll(true) }, "Expand all"), " · ",
      h("button", { type: "button", class: "linkbtn", onclick: () => setAll(false) }, "Collapse all")),
    gs.map((g) => {
      const cnt = g.items.filter((it) => !it.heading && plan[it.key]).length + customKeys(g).length;
      const d = h("details", { class: "grp", open: state.open[gkey(g)] ?? false },
        h("summary", {}, h("span", { class: "gname" }, g.group), cnt ? h("span", { class: "gcount" }, `${cnt} selected`) : null),
        g.intro ? h("p", { class: "gintro" }, g.intro) : null,
        h("div", { class: "items sl" }, rows(g), addBtn(g)));
      d.addEventListener("toggle", () => { state.open[gkey(g)] = d.open; });
      return d;
    }));
}

// "Could teach" depends on the skills rated Confident or above in 2026 in the question before.
function teachNode(q) {
  const keys = teachable();
  const a = A(q.id) || { v: [] };
  const v = a.v || [];
  const toggle = (key, on) => {
    let next = v.filter((x) => x !== key);
    if (on) next = key === q.none ? [key] : [...next.filter((x) => x !== q.none), key];
    setA(q.id, next.length ? { v: next } : undefined);
    rerender(q);
  };
  const opt = (key, label) => h("label", { class: "opt" + (v.includes(key) ? " on" : "") },
    h("input", { type: "checkbox", checked: v.includes(key), onchange: (e) => toggle(key, e.target.checked) }), h("span", {}, label));
  const below = Object.keys(planOf()).filter((k) => !keys.includes(k));
  const belowNote = below.length ? h("p", { class: "fine" }, `Not listed because they are below Confident for 2026: ${below.map(skillName).join("; ")}.`) : null;
  if (!keys.length) {
    return h("div", {},
      h("p", { class: "muted" }, below.length
        ? `You have rated ${below.length} ${below.length === 1 ? "skill" : "skills"}, but none is at Confident or above for 2026 yet, so nothing is listed here. Change a 2026 level in the question above if it should be higher.`
        : "Nothing to show yet. Rate your skills in the question above: the ones at Confident or above for 2026 will appear here."),
      belowNote);
  }
  return h("div", { class: "opts" },
    h("div", { class: "items" }, keys.map((k) => opt(k, skillName(k)))),
    h("div", { class: "items none" }, opt(q.none, q.none)),
    belowNote);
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
    case "skillplan": return Object.entries(a.skills || {}).map(([k, x]) => `${skillName(k)}: 2026 ${levelLabel(x.c).toLowerCase()}, 2027 ${levelLabel(x.t).toLowerCase()}${x.note ? ` (“${x.note}”)` : ""}`).join("\n") || null;
    case "teach": return (a.v || []).map(skillName).join("; ") || null;
    case "refs": return a.filter((r) => (r.u || "").trim() || (r.n || "").trim()).map((r) => [r.u, r.n].filter(Boolean).join(" – ")).join("\n") || null;
    case "checks": case "rank": return (a.v || []).map((v, i) => (q.type === "rank" && v !== q.none ? `${i + 1}. ` : "") + withSpec(v, (a.spec || {})[v])).join("; ");
    case "grid": return Object.entries(a.rows || {}).filter(([, x]) => x.r || x.c).map(([k, x]) => `${k}${x.spec ? " (" + x.spec + ")" : ""}: ${x.r ? x.r + "/5" : "no rating"}${x.c ? ` (“${x.c}”)` : ""}`).join("\n") || null;
    case "pair": return q.parts.map((p) => (A(p.id) ? `${p.label}: ${A(p.id)}` : null)).filter(Boolean).join("\n") || null;
    default: return String(a);
  }
}
// Tidier display of the two bulky answers in the review: ratings as aligned stars, skills as a table with percentages.
const pct = (v) => `${Math.round((Number(v) || 0) / (SKILL_LEVELS.length - 1) * 100)}%`;
function fmtNode(q) {
  const a = A(q.id);
  if (!a) return null;
  if (q.type === "grid") {
    const rows = Object.entries(a.rows || {}).filter(([, x]) => x.r || x.c);
    if (!rows.length) return null;
    return h("div", { class: "rgrid" }, rows.map(([k, x]) => [
      h("span", { class: "rg-l" }, k + (x.spec ? ` (${x.spec})` : "")),
      h("span", { class: "rg-s", title: x.r ? `${x.r} / 5` : "no rating", "aria-label": x.r ? `${x.r} out of 5` : "no rating" },
        x.r ? "★".repeat(x.r) + "☆".repeat(5 - x.r) : "–"),
      x.c ? h("span", { class: "rg-c" }, "“" + x.c + "”") : null,
    ]));
  }
  if (q.type === "skillplan") {
    const rows = Object.entries(a.skills || {});
    if (!rows.length) return null;
    return h("table", { class: "rskills" },
      h("thead", {}, h("tr", {}, h("th", {}, "Skill"), h("th", {}, "2026 level"), h("th", {}, "2027 goal"))),
      h("tbody", {}, rows.map(([k, x]) => [
        h("tr", {}, h("td", {}, skillName(k)), h("td", { title: levelLabel(x.c) }, pct(x.c)), h("td", { title: levelLabel(x.t) }, pct(x.t))),
        x.note ? h("tr", { class: "rs-note" }, h("td", { colspan: "3" }, "“" + x.note + "”")) : null,
      ])));
  }
  return null;
}
function reviewNode(readonly, title) {
  const st = status();
  const sec = (s) => {
    const qs = QUESTIONS.filter((q) => q.section === s.id);
    return h("div", { class: "rsec" }, h("h3", {}, s.title),
      h("dl", {}, qs.map((q) => {
        const v = fmt(q), node = fmtNode(q);
        const extra = [q.follow && A(q.follow.id) ? `${q.follow.text} ${A(q.follow.id)}` : null, q.groupComment && A(q.groupComment.id) ? A(q.groupComment.id) : null].filter(Boolean).join("\n");
        return [
          h("dt", {}, q.num ? `${q.num}. ` : "", q.text),
          h("dd", { class: v || extra ? "" : "blank" }, node ? [node, extra ? h("div", { class: "rextra" }, extra) : null] : [v, extra].filter(Boolean).join("\n") || "No answer"),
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
    h("h1", {}, title || (readonly ? "Your submitted answers" : "Review and submit")),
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
  try { const m = await mergeWithServer(); if (m === "submitted") { state.submitted = true; return renderDone(); } } catch (e) { /* offline: submit what this tab has */ }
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
const answerRows = () => QUESTIONS.map((q) => {
  const v = fmt(q);
  const extra = [q.follow && A(q.follow.id) ? `${q.follow.text} ${A(q.follow.id)}` : null, q.groupComment && A(q.groupComment.id) ? A(q.groupComment.id) : null].filter(Boolean).join("\n");
  return [(q.num ? q.num + ". " : "") + q.text, [v, extra].filter(Boolean).join("\n") || "No answer"];
});
function renderDone() {
  app.replaceChildren(
    h("header", { class: "top" }, h("div", { class: "top-in" }, brandBlock(), h("div", { class: "who" }, h("span", { class: "email" }, state.user.email), teamLink(), h("button", { class: "linkbtn", onclick: signOut }, "Sign out")))),
    h("main", { class: "wrap" },
      h("section", { class: "card thanks" }, h("h1", {}, "Thank you"), h("p", { class: "lead" }, "Your review is submitted. We will use it to set goals for 2027 and to prepare our one-to-one conversation."),
        state.showReview ? null : h("div", { class: "actions noprint" },
          h("button", { class: "btn primary", onclick: () => { state.showReview = true; renderDone(); } }, "Get my review"),
          h("span", { class: "fine" }, "A summary of your answers and your 2027 learning targets, to print as PDF or download as Excel."))),
      ...myInterviewsAsInterviewee().map((iv) => myInterviewCard(iv, ivCtx())),
      state.showReview ? reviewPanel({ name: state.answers.name || state.user.email, ans: state.answers, answerRows: answerRows(), who: "you" }) : null,
      reviewNode(true)));
}


// ---------- team answers (administrators and managers)
const withAnswers = (answers, fn) => { const keep = state.answers; state.answers = answers || {}; try { return fn(); } finally { state.answers = keep; } };
function teamLink() {
  const iv = myInterviewsAsInterviewer().length || state.ivAdmin
    ? h("button", { class: "linkbtn", onclick: () => { state.view = "interviews"; state.detail = null; render(); } }, state.ivAdmin ? "All interviews" : "My interviews") : null;
  if (state.role !== "admin" && state.role !== "manager") return iv;
  return [iv, h("button", { class: "linkbtn", onclick: () => { state.view = "team"; state.detail = null; render(); } }, "Team answers"),
    h("button", { class: "linkbtn", onclick: () => { state.view = "insights"; state.detail = null; render(); } }, "Team insights")];
}
async function loadTeam() {
  const { data, error } = await sb.from("responses").select("user_id,email,status,answers,submitted_at,updated_at").order("updated_at", { ascending: false });
  if (error) return { error };
  state.team = (data || []).filter((r) => r.user_id !== state.user.id);
  return { rows: state.team };
}
const nameOf = (r) => (r.answers && r.answers.name) || r.email;
const scopeText = () => (state.role === "admin" ? "Everyone's answers except yours." : "The answers of the team members you can see, except yours.");
async function renderInsights() {
  const main = h("main", { class: "wrap" });
  app.replaceChildren(
    h("header", { class: "top" }, h("div", { class: "top-in" }, brandBlock(),
      h("div", { class: "who" }, h("span", { class: "email" }, state.user.email), teamLink(), h("button", { class: "linkbtn", onclick: () => { state.view = "form"; render(); } }, state.submitted ? "My submitted review" : "My questionnaire"), h("button", { class: "linkbtn", onclick: signOut }, "Sign out")))),
    main);
  window.scrollTo({ top: 0 });
  main.append(h("section", { class: "card" }, h("h1", {}, "Team insights"), h("p", { class: "muted" }, "Loading…")));
  const { rows, error } = await loadTeam();
  if (error) { main.replaceChildren(h("section", { class: "card" }, h("p", { class: "error" }, "Could not load the answers: " + error.message))); return; }
  state.ui = state.ui || { open: {} };
  const draw = () => { const y = window.scrollY; main.replaceChildren(teamInsightsNode(rows.map((r) => ({ name: nameOf(r), email: r.email, status: r.status, answers: r.answers || {} })), state.ui, scopeText(), draw)); window.scrollTo({ top: y }); };
  draw();
}
async function renderTeam() {
  const back = h("button", { class: "linkbtn", onclick: () => { state.view = "form"; state.detail = null; render(); } }, state.submitted ? "My submitted review" : "My questionnaire");
  const main = h("main", { class: "wrap" });
  app.replaceChildren(
    h("header", { class: "top" }, h("div", { class: "top-in" }, brandBlock(),
      h("div", { class: "who" }, h("span", { class: "email" }, state.user.email), teamLink(), back, h("button", { class: "linkbtn", onclick: signOut }, "Sign out")))),
    main);
  window.scrollTo({ top: 0 });
  if (state.detail) {
    const r = state.detail;
    const cohort = (state.team || []).filter((x) => x.user_id !== r.user_id).map((x) => ({ name: nameOf(x), answers: x.answers || {} }));
    main.append(h("div", { class: "nav noprint", style: "margin:0 0 .8rem" }, h("button", { class: "btn", onclick: () => { state.detail = null; render(); } }, "All answers")),
      ...withAnswers(r.answers, () => [reviewPanel({ name: nameOf(r), ans: r.answers || {}, cohort, answerRows: answerRows(), who: "them" }), reviewNode(true, nameOf(r))]));
    return;
  }
  const card = h("section", { class: "card" },
    h("h1", {}, "Team answers"),
    h("p", { class: "lead" }, state.role === "admin" ? "You can read everyone's answers." : "You can read the answers of the team members. The answers of the administrators and of the other manager are not shown."),
    h("p", { class: "muted", id: "tl" }, "Loading…"));
  main.append(card);
  const { rows, error } = await loadTeam();
  const box = card.querySelector("#tl");
  if (error) { box.textContent = "Could not load the answers: " + error.message; box.className = "error"; return; }
  if (!rows.length) { box.textContent = "Nobody else has started yet."; return; }
  const total = countedQs().length;
  const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "");
  box.replaceWith(h("div", { class: "tbl" },
    h("div", { class: "trow thead" }, h("span", {}, "Name"), h("span", {}, "Status"), h("span", {}, "Answered"), h("span", {}, "Last activity")),
    rows.map((r) => {
      const done = withAnswers(r.answers, () => countedQs().filter(hasAnswer).length);
      return h("button", { type: "button", class: "trow", onclick: () => { state.detail = r; render(); } },
        h("span", { class: "tname" }, (r.answers && r.answers.name) || r.email, h("small", {}, r.email)),
        h("span", { class: "tstat " + r.status }, r.status === "submitted" ? "Submitted" : "In progress"),
        h("span", {}, `${done} of ${total}`),
        h("span", {}, fmtDate(r.status === "submitted" ? r.submitted_at : r.updated_at)));
    })));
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
