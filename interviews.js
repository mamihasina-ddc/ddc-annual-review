// Interview schedule: view, confirm and book interviews from the form.
// The planning sheet and the form stay in sync through scripts/sheet-sync.gs.
import { h } from "./dom.js";

// Booking rules. Madagascar-based people are free until 11:00 New York time; everyone else works 8:00 to 17:00 New York time. Weekdays only (in both time zones).
export const RULES = { stepMin: 30, minNoticeHours: 6, horizonDays: 21, otherFrom: 8, otherTo: 17, mgFrom: 8, mgUntilEST: 11 };
const NY = "America/New_York", MG = "Indian/Antananarivo";
const localZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch (e) { return "UTC"; } };

export const safeLink = (u) => { try { const x = new URL(String(u || "").trim()); return x.protocol === "https:" ? x.href : null; } catch (e) { return null; } };

// ---------- time helpers
const fmts = {};
function parts(d, tz) {
  const f = fmts[tz] || (fmts[tz] = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" }));
  const o = {}; for (const p of f.formatToParts(d)) o[p.type] = p.value;
  return { wd: o.weekday, key: `${o.year}-${o.month}-${o.day}`, time: `${o.hour}:${o.minute}`, mins: +o.hour * 60 + +o.minute, tzn: o.timeZoneName, date: `${o.weekday} ${o.day} ${o.month}`, year: o.year };
}
const isWeekday = (p) => p.wd !== "Sat" && p.wd !== "Sun";
export function timesLine(iv) {
  const d = new Date(iv.start_at), mine = localZone();
  const a = parts(d, mine);
  const out = [{ label: "Your time", text: `${a.date} ${a.year}, ${a.time} ${a.tzn}`, main: true }];
  for (const [label, tz] of [["Madagascar", MG], ["EST", NY]]) if (tz !== mine) { const p = parts(d, tz); out.push({ label, text: `${p.time} ${p.tzn}${p.key !== a.key ? " (" + p.date + ")" : ""}` }); }
  return out;
}
export const endOf = (iv) => new Date(new Date(iv.start_at).getTime() + (iv.duration_min || 45) * 60000);

// Free start times for an interview, in the next RULES.horizonDays days.
export function openSlots(iv, busy, now = new Date(), R = RULES) {
  const dur = (iv.duration_min || 45) * 60000, step = R.stepMin * 60000;
  const mg = !!iv.involves_mg, other = !!iv.involves_other || !mg;
  const busyR = (busy || []).map((b) => [Date.parse(b.start_at), Date.parse(b.start_at) + (b.duration_min || 45) * 60000]);
  const first = Math.ceil((now.getTime() + R.minNoticeHours * 3600000) / step) * step, last = now.getTime() + R.horizonDays * 86400000;
  const out = [];
  for (let t = first; t < last; t += step) {
    const s = new Date(t), e = new Date(t + dur);
    const ny = parts(s, NY), nye = parts(e, NY), m = parts(s, MG), me = parts(e, MG);
    if (!isWeekday(ny) || !isWeekday(nye) || !isWeekday(m) || !isWeekday(me) || ny.key !== nye.key) continue;
    if (other && !(ny.mins >= R.otherFrom * 60 && nye.mins <= R.otherTo * 60)) continue;
    if (mg && !(m.mins >= R.mgFrom * 60 && m.key === me.key && nye.mins <= R.mgUntilEST * 60)) continue;
    if (busyR.some(([a, b]) => t < b && t + dur > a)) continue;
    out.push(s);
  }
  return out;
}

// ---------- calendar files
const pad = (n) => String(n).padStart(2, "0");
const utc = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
const esc = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
export function icsFor(iv) {
  const link = safeLink(iv.link), who = (iv.interviewer_names || []).join(", ");
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//DDC//Annual review//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT",
    `UID:${iv.id}@ddc-annual-review`, `DTSTAMP:${utc(new Date())}`, `DTSTART:${utc(new Date(iv.start_at))}`, `DTEND:${utc(endOf(iv))}`,
    `SUMMARY:${esc("DDC annual review interview")}`, `DESCRIPTION:${esc("Interview with " + who + (link ? "\nVideo call: " + link : ""))}`,
    link ? `LOCATION:${esc(link)}` : null, link ? `URL:${esc(link)}` : null, "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean).join("\r\n") + "\r\n";
}
export function googleCalUrl(iv) {
  const link = safeLink(iv.link);
  return "https://calendar.google.com/calendar/render?" + new URLSearchParams({
    action: "TEMPLATE", text: "DDC annual review interview", dates: `${utc(new Date(iv.start_at))}/${utc(endOf(iv))}`,
    details: "Interview with " + (iv.interviewer_names || []).join(", ") + (link ? "\nVideo call: " + link : ""), location: link || "" }).toString();
}
function downloadIcs(iv) {
  const url = URL.createObjectURL(new Blob([icsFor(iv)], { type: "text/calendar" }));
  const a = h("a", { href: url, download: "ddc-interview.ics" });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------- slot picker (a dialog)
// ctx: { getBusy(iv) -> [{start_at,duration_min}], onBook(iv, isoStart) -> error text or null, onDone() }
export function openPicker(iv, ctx) {
  const dlg = h("dialog", { class: "slotdlg" });
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  const mine = localZone();
  let byDay = null, day = null, pick = null, busy = false;
  const note = iv.involves_mg && iv.involves_other ? `Only times that suit everyone are shown: weekdays, and before ${RULES.mgUntilEST}:00 EST for the Madagascar side.`
    : iv.involves_mg ? "Madagascar team: weekdays, until 11:00 EST." : "Weekdays only, between 8:00 and 17:00 EST.";
  const draw = (msg) => {
    const dayBtns = byDay ? [...byDay.keys()].map((k) => h("button", { type: "button", class: "chip day" + (k === day ? " on" : ""), onclick: () => { day = k; pick = null; draw(); } }, byDay.get(k)[0].p.date)) : [];
    const times = byDay && day ? byDay.get(day).map((s) => h("button", { type: "button", class: "chip slot" + (pick === s ? " on" : ""), title: `${parts(s.d, MG).time} Madagascar · ${parts(s.d, NY).time} EST`, onclick: () => { pick = s; draw(); } }, s.p.time)) : [];
    const sel = pick ? parts(pick.d, mine) : null;
    dlg.replaceChildren(
      h("h2", {}, "Pick a time"),
      h("p", { class: "muted" }, `With ${(iv.interviewer_names || []).join(" and ") || "your interviewers"} · ${iv.duration_min || 45} minutes. ${note}`),
      !byDay ? h("p", { class: "muted" }, "Looking for free times…")
        : !dayBtns.length ? h("p", { class: "muted" }, "No free time in the next three weeks. Please tell Natalia or Hasina.")
        : h("div", {}, h("div", { class: "chips" }, dayBtns), h("div", { class: "chips slots" }, times.length ? times : h("span", { class: "muted" }, "Choose a day"))),
      sel ? h("p", { class: "ivpick" }, h("strong", {}, `${sel.date}, ${sel.time} ${sel.tzn}`), `  ·  ${parts(pick.d, MG).time} Madagascar  ·  ${parts(pick.d, NY).time} EST`) : null,
      h("p", { class: "error", role: "alert" }, msg || ""),
      h("div", { class: "actions" },
        h("button", { class: "btn primary", disabled: !pick || busy, onclick: async () => {
          busy = true; draw();
          const err = await ctx.onBook(iv, pick.d.toISOString());
          busy = false;
          if (err) { draw(err); return; }
          dlg.close(); ctx.onDone && ctx.onDone();
        } }, busy ? "Booking…" : iv.__asInterviewee ? "Book this time" : "Propose this time"),
        h("button", { class: "btn", onclick: () => dlg.close() }, "Cancel")),
      h("p", { class: "fine" }, `Times are shown in your time zone (${mine.replace("_", " ")}).`));
  };
  draw();
  dlg.showModal();
  Promise.resolve(ctx.getBusy(iv)).catch(() => []).then((b) => {
    const slots = openSlots(iv, b), map = new Map();
    for (const d of slots) { const p = parts(d, mine); if (!map.has(p.key)) map.set(p.key, []); map.get(p.key).push({ d, p }); }
    byDay = map; day = [...map.keys()][0] || null; draw();
  });
}

// ---------- the respondent's own card
const REPLY_TEXT = { other_time: "You asked for another time." };
const timesNode = (iv) => h("div", { class: "ivtimes" }, timesLine(iv).map((t) => h("div", { class: t.main ? "ivmain" : "ivalt" }, h("span", { class: "ivlab" }, t.label), " ", t.text)));
const linkBtn = (iv, cls = "btn primary small", label = "Open video call") => { const l = safeLink(iv.link); return l ? h("a", { class: cls, href: l, target: "_blank", rel: "noopener noreferrer" }, label) : null; };
const calNode = (iv) => h("span", { class: "ivcal" }, h("button", { class: "linkbtn", onclick: () => downloadIcs(iv) }, "Add to calendar (.ics)"), " · ", h("a", { class: "linkbtn", href: googleCalUrl(iv), target: "_blank", rel: "noopener noreferrer" }, "Google Calendar"));

// ctx: { onReply(iv, reply, note), onBook, getBusy, onDone }
export function myInterviewCard(iv, ctx) {
  iv.__asInterviewee = true;
  const box = h("section", { class: "card ivcard" });
  const draw = (noteOpen) => {
    const scheduled = !!iv.start_at && iv.status !== "To schedule";
    const note = h("textarea", { rows: 3, maxlength: 500, placeholder: "None of the times suit me. Here is what would work:" }); note.value = iv.reply === "other_time" ? iv.reply_note || "" : "";
    const msg = h("p", { class: "error", role: "alert" });
    const reply = async (r, n) => { msg.textContent = ""; const err = await ctx.onReply(iv, r, n); if (err) msg.textContent = "Could not send your answer: " + err; else { ctx.onDone && ctx.onDone(); draw(false); } };
    const pickBtn = (label, primary) => h("button", { class: "btn" + (primary ? " primary" : ""), onclick: () => openPicker(iv, { ...ctx, onDone: () => { ctx.onDone && ctx.onDone(); draw(false); } }) }, label);
    const who = h("p", { class: "muted" }, "With ", h("strong", {}, (iv.interviewer_names || []).join(" and ")), " · about ", String(iv.duration_min || 45), " minutes");
    let body;
    if (iv.status === "Done") body = [timesNode(iv), h("p", { class: "muted" }, "This interview is done. Thank you.")];
    else if (!scheduled) body = [h("p", {}, "Your interview is not scheduled yet. Pick a time that suits you."), h("div", { class: "actions" }, pickBtn("Pick a time", true), h("button", { class: "linkbtn", onclick: () => draw(true) }, "No time works for me"))];
    else if (iv.status === "Proposed" && iv.reply !== "confirmed") body = [timesNode(iv), h("div", { class: "actions" }, linkBtn(iv)), h("p", {}, "This time was proposed for you. Does it work?"),
      h("div", { class: "actions" }, h("button", { class: "btn primary", onclick: () => reply("confirmed", "") }, "Yes, this works"), pickBtn("Pick another time")), h("button", { class: "linkbtn", onclick: () => draw(true) }, "No time works for me")];
    else body = [timesNode(iv), h("div", { class: "actions" }, linkBtn(iv) || h("span", { class: "fine nomargin" }, "The video call link will appear here once it is added."), pickBtn("Change time")), h("p", { class: "ivok" }, "You are booked for this time."), calNode(iv)];
    if (iv.reply === "other_time") body.push(h("p", { class: "ivwarn" }, REPLY_TEXT.other_time + (iv.reply_note ? " “" + iv.reply_note + "”" : "")));
    if (noteOpen) body.push(h("div", { class: "ivreply" }, h("p", {}, "Tell us what would work for you and we will find a time."), note, h("div", { class: "actions" }, h("button", { class: "btn small", onclick: () => reply("other_time", note.value.trim()) }, "Send"), h("button", { class: "linkbtn", onclick: () => draw(false) }, "Cancel")), msg));
    else body.push(msg);
    box.replaceChildren(h("h2", {}, "Your interview"), who, ...body, h("p", { class: "fine" }, "Times are shown in your device's time zone, with Madagascar and EST for reference."));
  };
  draw(false);
  return box;
}

// ---------- the interviews page: compact chips in chronological order
const STATUS_CLASS = { "To schedule": "todo", Proposed: "prop", Scheduled: "sched", Done: "done" };
// Interviews that overlap in time and share a person (interviewer or interviewee).
export function findClashes(rows) {
  const who = (iv) => new Set([...(iv.interviewer_emails || []), ...(iv.interviewee_emails || []), ...(iv.interviewer_names || []).map((n) => "n:" + n)].map((x) => String(x).toLowerCase()));
  const live = rows.filter((r) => r.start_at && r.status !== "Done"), bad = new Map();
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const a = live[i], b = live[j];
    const a0 = Date.parse(a.start_at), a1 = a0 + (a.duration_min || 45) * 60000, b0 = Date.parse(b.start_at), b1 = b0 + (b.duration_min || 45) * 60000;
    if (a0 >= b1 || b0 >= a1) continue;
    const wa = who(a); if (![...who(b)].some((x) => wa.has(x))) continue;
    for (const [x, y] of [[a, b], [b, a]]) { if (!bad.has(x.id)) bad.set(x.id, []); bad.get(x.id).push(y.interviewee_name); }
  }
  return bad;
}
function chip(iv, ctx, clash) {
  const scheduled = !!iv.start_at, mine = localZone();
  const p = scheduled ? parts(new Date(iv.start_at), mine) : null;
  const mgp = scheduled ? parts(new Date(iv.start_at), MG) : null, nyp = scheduled ? parts(new Date(iv.start_at), NY) : null;
  const replyTag = iv.reply === "confirmed" ? h("span", { class: "rtag ok", title: "Confirmed by the interviewee" }, "✓ confirmed")
    : iv.reply === "other_time" ? h("span", { class: "rtag warn", title: iv.reply_note || "Asked for another time" }, "↻ other time")
    : iv.status === "Proposed" ? h("span", { class: "rtag", title: "Waiting for the interviewee" }, "waiting") : null;
  return h("div", { class: "ivchip " + (STATUS_CLASS[iv.status] || "") + (clash ? " clash" : ""), title: clash ? "Time conflict with " + clash.join(", ") : "" },
    h("div", { class: "ivc-top" }, h("strong", { class: "ivc-name", title: iv.interviewee_name }, iv.interviewee_name), h("span", { class: "dot", title: iv.status })),
    scheduled ? h("div", { class: "ivc-when" }, `${p.date} · ${p.time}`, h("small", {}, " " + p.tzn)) : h("div", { class: "ivc-when muted" }, "Not scheduled"),
    h("div", { class: "ivc-sub", title: (iv.interviewer_names || []).join(", ") }, scheduled ? `${mgp.time} MG · ${nyp.time} EST · ` : "", (iv.interviewer_names || []).join(", ")),
    iv.reply === "other_time" && iv.reply_note ? h("div", { class: "ivc-note", title: iv.reply_note }, "“" + iv.reply_note + "”") : null,
    h("div", { class: "ivc-act" },
      replyTag,
      linkBtn(iv, "ivbtn go", "Join"),
      scheduled ? h("button", { class: "ivbtn", title: "Download .ics", onclick: () => downloadIcs(iv) }, "+ cal") : null,
      iv.status !== "Done" ? h("button", { class: "ivbtn", onclick: () => openPicker({ ...iv, __asInterviewee: false }, ctx) }, scheduled ? "Change" : "Schedule") : null));
}
export function interviewsPage(rows, { all, ctx }) {
  const when = (iv) => (iv.start_at ? new Date(iv.start_at).getTime() : Infinity);
  const sorted = rows.slice().sort((a, b) => when(a) - when(b) || a.interviewee_name.localeCompare(b.interviewee_name));
  const planned = sorted.filter((iv) => iv.start_at), unplanned = sorted.filter((iv) => !iv.start_at);
  const clashes = findClashes(rows);
  const count = (s) => rows.filter((r) => r.status === s).length;
  const summary = ["To schedule", "Proposed", "Scheduled", "Done"].map((s) => `${count(s)} ${s.toLowerCase()}`).join(" · ");
  return h("section", {},
    h("div", { class: "card" }, h("h1", {}, all ? "All interviews" : "My interviews"),
      h("p", { class: "muted" }, all ? "Every interview, in chronological order. " : "The interviews you take part in, in chronological order. ", summary, clashes.size ? h("span", { class: "ivwarn" }, ` · ${clashes.size} chips overlap (glowing)`) : null)),
    planned.length ? h("div", { class: "ivgrid" }, planned.map((iv) => chip(iv, ctx, clashes.get(iv.id)))) : null,
    unplanned.length ? [h("h3", { class: "ivhead2" }, "Not scheduled yet"), h("div", { class: "ivgrid" }, unplanned.map((iv) => chip(iv, ctx, clashes.get(iv.id))))] : null,
    !rows.length ? h("p", { class: "muted" }, "Nothing here yet. Interviews appear as soon as Natalia sets them up in the planning sheet.") : null);
}
