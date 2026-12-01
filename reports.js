// Screens built from insights.js: a person's review (with optional comparison) and the team insights.
import { h } from "./dom.js";
import { levelLabel, personReview, compare, teamStats, hasContent, skillRows, RATINGS, LEVEL_NAMES, CONF } from "./insights.js";
import { buildXlsx, downloadBlob } from "./xlsx.js";

const stamp = () => new Date().toISOString().slice(0, 10);
const slug = (s) => String(s || "review").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "review";
const sign = (d) => (d > 0 ? `+${d}` : String(d));
const bar = (v, max = 5) => h("span", { class: "mbar", "aria-hidden": "true" }, h("span", { style: `width:${Math.max(0, Math.min(100, (v / max) * 100))}%` }));
const printBtn = () => h("button", { type: "button", class: "btn", onclick: () => window.print() }, "Print or save as PDF");
const table = (head, rows, cls = "") => h("div", { class: "rtbl-wrap" }, h("table", { class: "rtbl " + cls },
  h("thead", {}, h("tr", {}, head.map((x) => h("th", {}, x)))),
  h("tbody", {}, rows.map((r) => h("tr", {}, r.map((c) => h("td", {}, c)))))));
const lv = (v) => h("span", {}, levelLabel(v));
const diffTag = (d) => (d == null ? "" : h("span", { class: "diff " + (d > 0.4 ? "up" : d < -0.4 ? "down" : "same") }, d > 0.4 ? `${Math.abs(d)} above` : d < -0.4 ? `${Math.abs(d)} below` : "in line"));

// ---------- one person
export function personSheets(name, ans, cmp, answerRows, mine = true) {
  const rev = personReview(ans, mine);
  const sk = cmp ? cmp.skills : rev.skills;
  const sheets = [
    { name: "Summary", widths: [26, 110], rows: [["Item", "Detail"], ["Name", name], ["Date", stamp()], ...rev.sentences.map((s, i) => [i ? "" : "Highlights", s]),
      ...(cmp ? [["Comparison", `Compared with ${cmp.n} colleague${cmp.n === 1 ? "" : "s"} with answers.`]] : [])] },
    { name: "2027 learning targets", widths: [26, 44, 12, 26, 12, 26, 10, 10, 40, ...(cmp ? [8, 12, 12, 8, 36] : [])],
      rows: [["Area", "Skill", "2026 (0-5)", "2026 level", "2027 (0-5)", "2027 level", "Change", "Can coach", "Comment", ...(cmp ? ["Others rated", "Avg 2026", "Avg 2027", "Rank", "Possible coaches"] : [])],
        ...[...sk].sort((a, b) => b.gap - a.gap).map((s) => [s.area, s.name, s.c, levelLabel(s.c), s.t, levelLabel(s.t), s.gap, s.teach ? "yes" : "", s.note, ...(cmp ? [s.n, s.avgC, s.avgT, s.rank ? `${s.rank} of ${s.of}` : "", (s.coaches || []).join(", ")] : [])])] },
    { name: "Ratings", widths: [50, 12, 12, ...(cmp ? [10, 12] : [])],
      rows: [["Question", "Group", "Rating", ...(cmp ? ["Others rated", "Average"] : [])],
        ...(cmp ? cmp.metrics.map((m) => [m.label, m.group, m.value, m.n, m.avg]) : Object.values(rev.metrics).map((m) => [m.label, m.group, m.value]))] },
  ];
  if (answerRows) sheets.push({ name: "All answers", widths: [60, 100], rows: [["Question", "Answer"], ...answerRows] });
  return sheets;
}
export function reviewPanel({ name, ans, cohort, answerRows, who = "you" }) {
  const mine = who === "you";
  const rev = personReview(ans, mine);
  const cmp = cohort ? compare(ans, cohort) : null;
  const sk = cmp ? cmp.skills : rev.skills;
  const poss = mine ? { you: "You", your: "Your" } : { you: "They", your: "Their" };
  if (!rev.skills.length && !Object.keys(rev.metrics).length) return h("section", { class: "card review" }, h("h2", { class: "sub" }, "Automatic review"), h("p", { class: "muted" }, "There is not enough in the answers yet for a review."));
  const growth = sk.filter((s) => s.gap >= 0.25).sort((a, b) => b.gap - a.gap);
  const steady = sk.filter((s) => s.gap < 0.25);
  const targets = !sk.length ? null : h("div", {},
    h("h3", {}, mine ? "Your learning targets for 2027" : "Learning targets for 2027"),
    growth.length ? table(["Skill", "Level in 2026", "Level in 2027", "Progress", ...(cmp ? ["Colleagues (avg 2026 / 2027)", "Possible coaches"] : [])],
      growth.map((s) => [h("b", {}, s.name), lv(s.c), lv(s.t), h("span", {}, bar(s.gap, 3), ` +${pp(s.gap)}`), ...(cmp ? [s.n ? `${s.avgC} / ${s.avgT} (${s.n})` : "no one else", s.coaches && s.coaches.length ? s.coaches.join(", ") : s.stronger && s.stronger.length ? `${s.stronger.join(", ")} (already at that level)` : ""] : [])])) : h("p", { class: "muted" }, "No skill with a planned progress of half a level or more."),
    steady.length ? h("details", { class: "grp" }, h("summary", {}, h("span", { class: "gname" }, "Skills you keep at the same level"), h("span", { class: "gcount" }, steady.length)),
      table(["Skill", "Level in 2026", "Level in 2027", ...(cmp ? ["Colleagues (avg 2026)", "Rank"] : [])], steady.map((s) => [s.name, lv(s.c), lv(s.t), ...(cmp ? [s.n ? `${s.avgC} (${s.n})` : "", s.rank ? `${s.rank} of ${s.of}` : ""] : [])]))) : null);
  const ratings = (cmp ? cmp.metrics : Object.values(rev.metrics).map((m) => ({ ...m, n: 0 }))).filter((m) => m.group !== "DDC workflow" || cmp);
  const snap = ratings.length ? h("div", {},
    h("h3", {}, "Ratings"),
    table(["", "Rating", ...(cmp ? ["Colleagues (avg)", ""] : [])], ratings.map((m) => [m.label, `${m.value} / 5`, ...(cmp ? [m.n ? `${m.avg} (${m.n})` : "", diffTag(m.diff)] : [])]))) : null;
  const discuss = [
    ...rev.low.map((m) => `${m.label}: rated ${m.value} / 5.`),
    ...rev.lower.map((s) => `${s.name}: ${mine ? "you aim" : "aims"} for a lower level than today.`),
  ];
  return h("section", { class: "card review" },
    h("h2", { class: "sub" }, "Automatic review"),
    h("p", { class: "fine" }, `Generated automatically from ${mine ? "your" : "the"} answers, with fixed rules. It is a summary to help prepare the conversation, not an evaluation.`),
    h("ul", { class: "bul" }, rev.sentences.map((s) => h("li", {}, s))),
    targets, snap,
    discuss.length ? h("div", {}, h("h3", {}, "To talk about"), h("ul", { class: "bul" }, discuss.map((s) => h("li", {}, s)))) : null,
    cmp ? h("p", { class: "fine" }, `Comparison with ${cmp.n} ${cmp.n === 1 ? "colleague" : "colleagues"} whose answers you can see. Blank answers are left out.`) : null,
    h("div", { class: "actions noprint" }, printBtn(),
      h("button", { type: "button", class: "btn", onclick: () => downloadBlob(buildXlsx(personSheets(name, ans, cmp, answerRows, mine)), `ddc-review-2026-${slug(name)}.xlsx`) }, "Download Excel")));
}
const r1 = (x) => Math.round(x * 10) / 10;
const pp = (x) => Math.round((Number(x) || 0) / 5 * 100) + "%";

// ---------- team
export function teamSheets(entries) {
  const st = teamStats(entries);
  return [
    { name: "Skills summary", widths: [24, 24, 44, 10, 10, 10, 10, 12, 12, 10],
      rows: [["Group", "Area", "Skill", "Rated by", "Avg 2026", "Avg 2027", "Avg change", "Want +0.5 or more", "Confident or above", "Can coach"],
        ...st.skills.slice().sort((a, b) => a.group.localeCompare(b.group) || b.n - a.n).map((s) => [s.group, s.area, s.name, s.n, s.avgC, s.avgT, s.avgGap, s.growing, s.confident, s.coaches])] },
    { name: "Skills by person", widths: [28, 24, 24, 44, 10, 26, 10, 26, 10, 40],
      rows: [["Person", "Group", "Area", "Skill", "2026", "2026 level", "2027", "2027 level", "Can coach", "Comment"],
        ...entries.filter((e) => hasContent(e.answers)).flatMap((e) => skillRows(e.answers).map((s) => [e.answers.name || e.email, s.group, s.area, s.name, s.c, levelLabel(s.c), s.t, levelLabel(s.t), s.teach ? "yes" : "", s.note]))] },
    { name: "Ratings", widths: [50, 10, 10],
      rows: [["Question", "Answered by", "Average"], ...st.ratings.map((r) => [r.label, r.n, r.avg]), ...st.workflow.map((r) => ["Workflow: " + r.label, r.n, r.avg]), ...st.wellbeing.map((r) => ["Well-being: " + r.label, r.n, r.avg])] },
  ];
}
const stat = (n, label) => h("div", { class: "stat" }, h("b", {}, n), h("span", {}, label));
const barRow = (label, v, n, max = 5, extra) => h("div", { class: "brow" }, h("span", { class: "bl" }, label), bar(v, max), h("span", { class: "bv" }, `${v}`, h("small", {}, ` n=${n}`)), extra || null);

function macro(st, scopeText) {
  const topNeeds = st.needs.slice(0, 8);
  return h("div", {},
    h("div", { class: "stats" }, stat(st.people, st.people === 1 ? "person with answers" : "people with answers"), stat(st.submitted, "submitted"), stat(st.skills.length, "skills rated"),
      stat(st.ratings[0].avg ?? "–", "average rating of the year")),
    h("p", { class: "fine" }, scopeText + " Only non-blank answers are counted; n is the number of people who answered."),
    h("h3", {}, "How the team feels"),
    st.ratings.filter((r) => r.n).map((r) => barRow(r.label, r.avg, r.n)),
    st.wellbeing.length ? [h("h3", {}, "Well-being"), st.wellbeing.map((r) => barRow(r.label, r.avg, r.n))] : null,
    st.workflow.length ? [h("h3", {}, "DDC workflow, as rated by the team"), st.workflow.slice().sort((a, b) => a.avg - b.avg).map((r) => barRow(r.label, r.avg, r.n))] : null,
    h("h3", {}, "Skills by area"),
    table(["Area", "Skills rated", "Ratings", "Average progress planned"], st.groups.map((g) => [g.group, g.skills, g.ratings, h("span", {}, bar(Math.max(0, g.avgGap), 3), ` +${pp(g.avgGap)}`)])),
    h("h3", {}, "Where the team wants to grow, and who can coach"),
    topNeeds.length ? table(["Skill", "Rated by", "Want to grow", "Confident or above", "Can coach", "Avg 2026 to 2027"],
      topNeeds.map((s) => [h("b", {}, s.name), s.n, s.growing, s.confident, s.coaches, `${s.avgC} to ${s.avgT}`])) : h("p", { class: "muted" }, "No planned progress yet."),
    h("p", { class: "fine" }, "“Want to grow” counts people who plan to gain half a level or more. A skill where many want to grow and few can coach is a candidate for training or an outside coach."),
    st.ai.n ? [h("h3", {}, "AI"), barRow("Own AI literacy (1 to 5)", st.ai.avgSelf, st.ai.n), st.ai.avgUsage ? barRow("What people already do with AI (level 1 to 5)", st.ai.avgUsage, st.people) : null] : null);
}
function bySkill(st, state) {
  const groupsList = [...new Set(st.skills.map((s) => s.group))];
  return h("div", {}, groupsList.map((g) => {
    const list = st.skills.filter((s) => s.group === g).sort((a, b) => b.n - a.n || b.avgGap - a.avgGap);
    const k = "sk|" + g;
    const d = h("details", { class: "grp", open: state.open[k] ?? false },
      h("summary", {}, h("span", { class: "gname" }, g), h("span", { class: "gcount" }, `${list.length} skills`)),
      list.map((s) => h("details", { class: "skrow" },
        h("summary", {}, h("span", { class: "sname2" }, s.name), h("span", { class: "sinfo" }, `${s.n} ${s.n === 1 ? "person" : "people"} · ${s.avgC} to ${s.avgT}${s.coaches ? ` · ${s.coaches} can coach` : ""}`)),
        table(["Person", "2026", "2027", "Coach", "Comment"], s.people.map((p) => [p.name, lv(p.c), lv(p.t), p.teach ? "yes" : "", p.note])))));
    d.addEventListener("toggle", () => { state.open[k] = d.open; });
    return d;
  }));
}
function byQuestion(st) {
  return h("div", {},
    st.choices.map((c) => h("details", { class: "grp" },
      h("summary", {}, h("span", { class: "gname" }, c.text), h("span", { class: "gcount" }, `${c.n} answered`)),
      c.items.map((i) => h("div", { class: "brow" }, h("span", { class: "bl" }, i.label), bar(i.count, c.n), h("span", { class: "bv" }, `${i.count}`, h("small", {}, ` of ${c.n}`)),
        h("span", { class: "who" }, i.names.join(", ")))))),
    st.texts.map((t) => h("details", { class: "grp" },
      h("summary", {}, h("span", { class: "gname" }, t.text), h("span", { class: "gcount" }, `${t.items.length} answered`)),
      h("ul", { class: "voices" }, t.items.map((i) => h("li", {}, h("b", {}, i.name), h("span", {}, i.text)))))));
}
export function teamInsightsNode(entries, ui, scopeText, rerender) {
  const st = teamStats(entries);
  const tab = ui.tab || "macro";
  const tabs = [["macro", "Overview"], ["skills", "By skill"], ["questions", "By question"]];
  return h("section", { class: "card insights" },
    h("h1", {}, "Team insights"),
    !st.people ? h("p", { class: "muted" }, "Nobody you can see has answered yet.") : [
      h("div", { class: "tabs noprint", role: "tablist" }, tabs.map(([k, l]) => h("button", { type: "button", role: "tab", class: "tab" + (tab === k ? " on" : ""), "aria-selected": tab === k ? "true" : "false", onclick: () => { ui.tab = k; rerender(); } }, l))),
      tab === "macro" ? macro(st, scopeText) : tab === "skills" ? bySkill(st, ui) : byQuestion(st),
      h("div", { class: "actions noprint" }, printBtn(), h("button", { type: "button", class: "btn", onclick: () => downloadBlob(buildXlsx(teamSheets(entries)), `ddc-team-insights-2026-${stamp()}.xlsx`) }, "Download Excel"))]);
}
