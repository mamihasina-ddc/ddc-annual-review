// Analysis of the answers: one person's review, comparison with colleagues, and team statistics.
// Pure functions: no DOM and no network. Blank answers are ignored everywhere.
import { QUESTIONS, SKILLS, SKILL_LEVELS, CONFIDENT } from "./questions.js";

export const LEVEL_NAMES = SKILL_LEVELS.map((l) => l.name);
export function levelLabel(v) {
  const last = LEVEL_NAMES.length - 1;
  const low = (i) => LEVEL_NAMES[i].toLowerCase();
  const b = Math.min(Math.floor(v + 1e-9), last);
  const f = v - b;
  if (b >= last || f < 0.15) return LEVEL_NAMES[b];
  if (f < 0.4) return b === 0 ? "Very little experience" : `A little beyond ${low(b)}`;
  if (f < 0.6) return `Between ${low(b)} and ${low(b + 1)}`;
  if (f < 0.85) return `Almost ${low(b + 1)}`;
  return LEVEL_NAMES[b + 1];
}
export const CONF = CONFIDENT - 0.15;   // "Confident" or above in 2026
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const avg = (a) => (a.length ? a.reduce((t, x) => t + x, 0) / a.length : null);
const Q = (id) => QUESTIONS.find((q) => q.id === id);

// ---- skill catalogue: key -> label, group and area
const CAT = new Map();
for (const g of SKILLS) {
  let area = g.group;
  for (const raw of g.items) {
    if (raw.heading) { area = raw.heading; continue; }
    const it = typeof raw === "string" ? { label: raw, key: raw } : { ...raw, key: raw.key ?? raw.label };
    CAT.set(it.key, { label: it.label, group: g.group, area, specify: !!it.specify });
  }
}
export const skillGroups = () => SKILLS.map((g) => g.group);
export function skillName(key, spec = {}) {
  if (key.startsWith("custom|")) return spec[key] || "Another skill";
  const c = CAT.get(key);
  if (!c) return key;
  return c.specify ? spec[key] || c.label : c.label;
}
export function skillGroup(key) {
  if (key.startsWith("custom|")) return key.split("|")[1] || "Other";
  return (CAT.get(key) || {}).group || "Other";
}
export function skillArea(key) {
  if (key.startsWith("custom|")) return key.split("|")[1] || "Other";
  return (CAT.get(key) || {}).area || "Other";
}

// ---- one person
export function skillRows(ans) {
  const plan = (ans.q11 && ans.q11.skills) || {};
  const spec = (ans.q11 && ans.q11.spec) || {};
  const teach = new Set(((ans.q13 && ans.q13.v) || []));
  const order = [...CAT.keys()];
  return Object.entries(plan).filter(([, x]) => x && typeof x.c === "number" && typeof x.t === "number").map(([key, x]) => ({
    key, name: skillName(key, spec), group: skillGroup(key), area: skillArea(key),
    c: x.c, t: x.t, gap: r2(x.t - x.c), note: x.note || "", teach: teach.has(key),
  })).sort((a, b) => (order.indexOf(a.key) < 0 ? 1e6 : order.indexOf(a.key)) - (order.indexOf(b.key) < 0 ? 1e6 : order.indexOf(b.key)));
}
export const RATINGS = [
  { id: "q1", label: "Overall rating of the year" },
  { id: "q2", label: "Would recommend DDC as a place to work" },
  { id: "q9", label: "Organization of work by Units" },
  { id: "q21", label: "Confidence in a future at DDC" },
];
function gridRows(ans, id) {
  const q = Q(id);
  const rows = (ans[id] && ans[id].rows) || {};
  const out = {};
  for (const [label, x] of Object.entries(rows)) {
    if (!x || !Number.isInteger(x.r)) continue;
    const row = q.rows.map((r) => (typeof r === "string" ? { label: r } : r)).find((r) => r.label === label);
    out[row && row.specify ? `Other: ${x.spec || "unspecified"}` : label] = { r: x.r, comment: x.c || "" };
  }
  return out;
}
// Every numeric rating of a person as {key: {label, group, value}}.
export function metrics(ans) {
  const m = {};
  for (const r of RATINGS) if (Number.isInteger(ans[r.id])) m[r.id] = { label: r.label, group: "Overall", value: ans[r.id] };
  for (const [l, x] of Object.entries(gridRows(ans, "q8"))) m["q8:" + l] = { label: l, group: "DDC workflow", value: x.r };
  for (const [l, x] of Object.entries(gridRows(ans, "q17"))) m["q17:" + l] = { label: l, group: "Well-being", value: x.r };
  if (Number.isInteger(ans.ai_self)) m.ai_self = { label: "Own AI literacy", group: "AI", value: ans.ai_self };
  return m;
}
export function aiUsageLevel(ans) {
  const q = Q("q15");
  const v = (ans.q15 && ans.q15.v) || [];
  if (!v.length) return null;
  const lv = v.map((k) => (k === q.none ? q.noneLevel : ((q.options.map((o) => (typeof o === "string" ? { label: o } : o)).find((o) => o.label === k) || {}).level || 0)));
  return Math.max(...lv);
}
export function hasContent(ans) {
  return !!ans && Object.keys(ans).some((k) => k !== "name" && k !== "_derived" && ans[k] != null && ans[k] !== "" && !(typeof ans[k] === "object" && !Object.keys(ans[k]).length));
}
export function personReview(ans, mine = true) {
  const You = mine ? "You" : "They", Your = mine ? "Your" : "Their", you = mine ? "you" : "they";
  const skills = skillRows(ans);
  const strengths = skills.filter((s) => s.c >= 3 - 0.15).sort((a, b) => b.c - a.c);
  const teach = skills.filter((s) => s.teach);
  const growth = skills.filter((s) => s.gap >= 0.5).sort((a, b) => b.gap - a.gap);
  const steady = skills.filter((s) => s.gap < 0.25 && s.gap > -0.15 && s.c >= CONF);
  const lower = skills.filter((s) => s.gap <= -0.5);
  const byArea = {};
  for (const s of skills) { (byArea[s.area] = byArea[s.area] || { area: s.area, group: s.group, n: 0, gain: 0 }); byArea[s.area].n++; byArea[s.area].gain += Math.max(0, s.gap); }
  const areas = Object.values(byArea).sort((a, b) => b.gain - a.gain);
  const m = metrics(ans);
  const low = Object.entries(m).filter(([k, x]) => x.value <= 2 && k !== "ai_self").map(([, x]) => x);
  const high = Object.entries(m).filter(([k, x]) => x.value >= 5 && k !== "ai_self").map(([, x]) => x);
  const sentences = [];
  if (skills.length) sentences.push(`${You} rated ${skills.length} ${skills.length === 1 ? "skill" : "skills"}${areas.length > 1 ? ` across ${areas.length} areas` : ""}.`);
  if (strengths.length) sentences.push(`${Your} strongest skills today: ${strengths.slice(0, 5).map((s) => `${s.name} (${levelLabel(s.c).toLowerCase()})`).join("; ")}.`);
  if (growth.length) sentences.push(`${Your} biggest planned progress for 2027: ${growth.slice(0, 5).map((s) => `${s.name} (${levelLabel(s.c).toLowerCase()} to ${levelLabel(s.t).toLowerCase()})`).join("; ")}.`);
  if (areas.length && areas[0].gain >= 0.5) sentences.push(`Most of ${you === "you" ? "your" : "their"} growth ambition sits in ${areas[0].area.toLowerCase()}.`);
  if (teach.length) sentences.push(`${You} would be comfortable coaching colleagues in ${teach.length} ${teach.length === 1 ? "skill" : "skills"}: ${teach.map((s) => s.name).join("; ")}.`);
  return { skills, strengths, teach, growth, steady, lower, areas, metrics: m, low, high, sentences, aiSelf: ans.ai_self || null, aiUsage: aiUsageLevel(ans) };
}

// ---- comparison with colleagues. cohort: [{ name, answers }], without the person.
export function compare(ans, cohort) {
  const rev = personReview(ans);
  const pool = cohort.filter((c) => hasContent(c.answers));
  const cm = pool.map((c) => ({ name: c.name, m: metrics(c.answers), skills: skillRows(c.answers) }));
  const metricRows = Object.entries(rev.metrics).map(([k, x]) => {
    const vals = cm.map((c) => c.m[k] && c.m[k].value).filter((v) => typeof v === "number");
    const a = avg(vals);
    return { label: x.label, group: x.group, value: x.value, n: vals.length, avg: a == null ? null : r1(a), diff: a == null ? null : r1(x.value - a) };
  }).filter((r) => r.n > 0);
  const skillRowsCmp = rev.skills.map((s) => {
    const others = cm.map((c) => ({ name: c.name, s: c.skills.find((x) => x.key === s.key) })).filter((o) => o.s);
    const cs = others.map((o) => o.s.c), ts = others.map((o) => o.s.t);
    const rank = cs.length ? 1 + cs.filter((v) => v > s.c + 1e-9).length : null;
    return {
      ...s, n: others.length, avgC: cs.length ? r1(avg(cs)) : null, avgT: ts.length ? r1(avg(ts)) : null,
      rank, of: others.length + 1,
      coaches: others.filter((o) => o.s.teach).map((o) => o.name),
      stronger: others.filter((o) => o.s.c >= s.t - 0.15 && o.s.c > s.c).map((o) => o.name),
    };
  });
  return { n: pool.length, metrics: metricRows, skills: skillRowsCmp };
}

// ---- team statistics. entries: [{ name, email, status, answers }]
const CHOICE_Q = ["q10", "q22", "q7", "q18", "q15", "q5", "q6", "q20"];
const TEXT_Q = ["q3", "q4", "q14", "q16", "q19", "q23_pro", "q23_personal", "q24", "q25", "q11_example", "q9_why", "q5_why", "q6_why", "q7_why", "q10_why", "q17_more"];
export function teamStats(entries) {
  const people = entries.filter((e) => hasContent(e.answers));
  const nm = (e) => (e.answers && e.answers.name) || e.name || e.email;
  const out = { people: people.length, submitted: people.filter((e) => e.status === "submitted").length, entries: entries.length };
  out.ratings = RATINGS.map((r) => {
    const vals = people.map((e) => e.answers[r.id]).filter(Number.isInteger);
    const dist = [1, 2, 3, 4, 5].map((v) => vals.filter((x) => x === v).length);
    return { ...r, n: vals.length, avg: vals.length ? r1(avg(vals)) : null, dist };
  });
  const grid = (id) => {
    const q = Q(id), map = new Map();
    for (const e of people) for (const [l, x] of Object.entries(gridRows(e.answers, id))) { (map.get(l) || map.set(l, []).get(l)).push({ name: nm(e), r: x.r, comment: x.comment }); }
    const order = q.rows.map((r) => (typeof r === "string" ? r : r.label));
    return [...map.entries()].map(([label, v]) => ({ label, n: v.length, avg: r1(avg(v.map((x) => x.r))), people: v, ord: order.indexOf(label) })).sort((a, b) => (a.ord < 0 ? 99 : a.ord) - (b.ord < 0 ? 99 : b.ord));
  };
  out.workflow = grid("q8");
  out.wellbeing = grid("q17");
  const ai = people.map((e) => e.answers.ai_self).filter(Number.isInteger);
  const usage = people.map((e) => aiUsageLevel(e.answers)).filter((x) => x != null);
  out.ai = { n: ai.length, avgSelf: ai.length ? r1(avg(ai)) : null, avgUsage: usage.length ? r1(avg(usage)) : null, levels: Q("ai_self").levels, dist: [1, 2, 3, 4, 5].map((v) => ai.filter((x) => x === v).length) };
  out.choices = CHOICE_Q.map((id) => {
    const q = Q(id), counts = new Map(); let n = 0;
    for (const e of people) {
      const a = e.answers[id];
      if (!a) continue;
      const list = a.v == null ? [] : Array.isArray(a.v) ? a.v : [a.v];
      if (!list.length) continue;
      n++;
      list.forEach((v, i) => {
        const w = q.type === "rank" ? (q.n || 3) - i : 1;
        const c = counts.get(v) || { label: v, count: 0, points: 0, names: [] };
        c.count++; c.points += w; c.names.push(nm(e)); counts.set(v, c);
      });
    }
    return { id, text: q.text, type: q.type, n, items: [...counts.values()].sort((a, b) => b.points - a.points || b.count - a.count) };
  }).filter((c) => c.n);
  out.texts = TEXT_Q.map((id) => {
    const q = Q(id) || QUESTIONS.flatMap((x) => [x.follow, x.groupComment, ...(x.parts || [])]).find((x) => x && x.id === id);
    const items = people.map((e) => ({ name: nm(e), text: (e.answers[id] || "").toString().trim() })).filter((x) => x.text);
    return { id, text: q ? q.text || q.label : id, items };
  }).filter((t) => t.items.length);
  // skills
  const map = new Map();
  for (const e of people) for (const s of skillRows(e.answers)) {
    const c = map.get(s.key) || { key: s.key, names: new Set(), group: s.group, area: s.area, people: [] };
    c.names.add(s.name); c.people.push({ name: nm(e), c: s.c, t: s.t, gap: s.gap, note: s.note, teach: s.teach }); map.set(s.key, c);
  }
  out.skills = [...map.values()].map((c) => {
    const p = c.people;
    return {
      key: c.key, name: [...c.names].join(" / "), group: c.group, area: c.area, n: p.length, people: p.sort((a, b) => b.c - a.c),
      avgC: r1(avg(p.map((x) => x.c))), avgT: r1(avg(p.map((x) => x.t))), avgGap: r1(avg(p.map((x) => x.gap))),
      growing: p.filter((x) => x.gap >= 0.5).length, confident: p.filter((x) => x.c >= CONF).length, coaches: p.filter((x) => x.teach).length,
    };
  });
  const gs = new Map();
  for (const s of out.skills) { const g = gs.get(s.group) || { group: s.group, skills: 0, ratings: 0, gap: [] }; g.skills++; g.ratings += s.n; s.people.forEach((x) => g.gap.push(x.gap)); gs.set(s.group, g); }
  out.groups = skillGroups().map((g) => gs.get(g)).filter(Boolean).map((g) => ({ group: g.group, skills: g.skills, ratings: g.ratings, avgGap: r1(avg(g.gap)) }));
  // "needs": many want to grow, few can coach
  out.needs = out.skills.filter((s) => s.growing >= 1).map((s) => ({ ...s, score: s.growing - 0.5 * s.coaches })).sort((a, b) => b.score - a.score || b.growing - a.growing);
  out.strengths = out.skills.filter((s) => s.confident >= 1).sort((a, b) => b.coaches - a.coaches || b.confident - a.confident);
  return out;
}
