// Interview schedule: shown to interviewees (to confirm) and to interviewers (to see what is planned).
// The schedule itself lives in the Google Sheet and is pushed to Supabase by scripts/sheet-sync.gs.
import { h } from "./dom.js";

const ZONES = [
  ["Madagascar", "Indian/Antananarivo"],
  ["EST", "America/New_York"],
];
const localZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch (e) { return "UTC"; } };

export const safeLink = (u) => { try { const x = new URL(String(u || "").trim()); return x.protocol === "https:" ? x.href : null; } catch (e) { return null; } };
const fmtIn = (d, tz, withDate) => {
  try {
    return new Intl.DateTimeFormat("en-GB", withDate
      ? { timeZone: tz, weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZoneName: "short" }
      : { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false, timeZoneName: "short" }).format(d);
  } catch (e) { return d.toISOString(); }
};
export function timesLine(iv) {
  const d = new Date(iv.start_at);
  const mine = localZone();
  const out = [{ label: "Your time", text: fmtIn(d, mine, true), main: true }];
  for (const [label, tz] of ZONES) if (tz !== mine) out.push({ label, text: fmtIn(d, tz, false) });
  return out;
}
export const endOf = (iv) => new Date(new Date(iv.start_at).getTime() + (iv.duration_min || 45) * 60000);

const pad = (n) => String(n).padStart(2, "0");
const utc = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
const esc = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
export function icsFor(iv) {
  const link = safeLink(iv.link);
  const who = (iv.interviewer_names || []).join(", ");
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//DDC//Annual review//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT",
    `UID:${iv.id}@ddc-annual-review`, `DTSTAMP:${utc(new Date())}`, `DTSTART:${utc(new Date(iv.start_at))}`, `DTEND:${utc(endOf(iv))}`,
    `SUMMARY:${esc("DDC annual review interview")}`,
    `DESCRIPTION:${esc("Interview with " + who + (link ? "\nVideo call: " + link : ""))}`,
    link ? `LOCATION:${esc(link)}` : null, link ? `URL:${esc(link)}` : null, "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean);
  return lines.join("\r\n") + "\r\n";
}
export function googleCalUrl(iv) {
  const link = safeLink(iv.link);
  const p = new URLSearchParams({
    action: "TEMPLATE", text: "DDC annual review interview", dates: `${utc(new Date(iv.start_at))}/${utc(endOf(iv))}`,
    details: "Interview with " + (iv.interviewer_names || []).join(", ") + (link ? "\nVideo call: " + link : ""), location: link || "",
  });
  return "https://calendar.google.com/calendar/render?" + p.toString();
}
function downloadIcs(iv) {
  const url = URL.createObjectURL(new Blob([icsFor(iv)], { type: "text/calendar" }));
  const a = h("a", { href: url, download: "ddc-interview.ics" });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const REPLY_TEXT = { confirmed: "You confirmed this time.", other_time: "You asked for another time." };
const STATUS_TEXT = { Proposed: "Proposed", Scheduled: "Scheduled", Done: "Done" };
const timesNode = (iv) => h("div", { class: "ivtimes" }, timesLine(iv).map((t) => h("div", { class: t.main ? "ivmain" : "ivalt" }, h("span", { class: "ivlab" }, t.label), " ", t.text)));
const linkNode = (iv) => {
  const l = safeLink(iv.link);
  return l ? h("a", { class: "btn primary small", href: l, target: "_blank", rel: "noopener noreferrer" }, "Open video call")
           : h("span", { class: "fine nomargin" }, "The video call link will appear here once it is added.");
};
const calNode = (iv) => h("span", { class: "ivcal" },
  h("button", { class: "linkbtn", onclick: () => downloadIcs(iv) }, "Add to calendar (.ics)"), " · ",
  h("a", { class: "linkbtn", href: googleCalUrl(iv), target: "_blank", rel: "noopener noreferrer" }, "Google Calendar"));

// The respondent's own card: validate the proposed time, or ask for another one.
export function myInterviewCard(iv, onReply) {
  const box = h("section", { class: "card ivcard" });
  const draw = (editing) => {
    const note = h("textarea", { rows: 3, maxlength: 500, placeholder: "Tell us when you could do instead (optional but helpful)", value: iv.reply_note || "" });
    note.value = iv.reply_note || "";
    const msg = h("p", { class: "error", role: "alert" });
    const send = async (reply) => {
      msg.textContent = "";
      const err = await onReply(iv, reply, reply === "other_time" ? note.value.trim() : "");
      if (err) msg.textContent = "Could not send your answer: " + err; else draw(false);
    };
    box.replaceChildren(
      h("h2", {}, "Your interview"),
      h("p", { class: "muted" }, "With ", h("strong", {}, (iv.interviewer_names || []).join(" and ")), " · about ", String(iv.duration_min || 45), " minutes"),
      timesNode(iv),
      h("div", { class: "actions" }, linkNode(iv)),
      !iv.reply || editing
        ? h("div", { class: "ivreply" },
            h("p", {}, "This time was proposed for you. Does it work?"),
            h("div", { class: "actions" }, h("button", { class: "btn primary", onclick: () => send("confirmed") }, "Yes, this works"), h("button", { class: "btn", onclick: () => { note.focus(); } }, "I need another time")),
            note, h("div", { class: "actions" }, h("button", { class: "btn small", onclick: () => send("other_time") }, "Send my request for another time")), msg)
        : h("div", { class: "ivreply" },
            iv.reply ? h("p", { class: "ivok" }, REPLY_TEXT[iv.reply], iv.reply_note ? " “" + iv.reply_note + "”" : "") : h("p", { class: "muted" }, "This interview is " + (STATUS_TEXT[iv.status] || iv.status).toLowerCase() + "."),
            h("button", { class: "linkbtn", onclick: () => draw(true) }, "Change my answer")),
      calNode(iv),
      h("p", { class: "fine" }, "Times are shown in your device's time zone, with Madagascar and EST for reference.")
    );
  };
  draw(false);
  return box;
}

// Interviewers (and administrators) see what is planned for them.
export function interviewsPage(rows, { all, mineEmail }) {
  const list = rows.slice().sort((a, b) => new Date(a.start_at || 8e15) - new Date(b.start_at || 8e15));
  const tbl = h("div", { class: "ivlist" }, list.length ? list.map((iv) => {
    const when = iv.start_at ? timesNode(iv) : h("div", { class: "muted" }, "Not scheduled yet");
    const replyTxt = iv.reply === "confirmed" ? "Confirmed by interviewee" : iv.reply === "other_time" ? "Asked for another time" : iv.status === "Proposed" ? "Waiting for the interviewee" : "";
    return h("div", { class: "card ivrow" },
      h("div", { class: "ivhead" }, h("strong", {}, iv.interviewee_name), h("span", { class: "tag " + (iv.reply === "other_time" ? "warn" : iv.reply === "confirmed" ? "ok" : "") }, iv.status)),
      h("p", { class: "muted" }, "Interviewers: ", (iv.interviewer_names || []).join(", ")),
      when,
      replyTxt ? h("p", { class: iv.reply === "other_time" ? "ivwarn" : "muted" }, replyTxt, iv.reply_note ? ": “" + iv.reply_note + "”" : "") : null,
      iv.start_at ? h("div", { class: "actions" }, linkNode(iv), calNode(iv)) : null);
  }) : h("p", { class: "muted" }, "Nothing is scheduled for you yet. Natalia adds interviews in the planning sheet; they appear here within a few minutes."));
  return h("section", {}, h("div", { class: "card" }, h("h1", {}, all ? "All interviews" : "My interviews"),
    h("p", { class: "muted" }, all ? "Every interview in the planning sheet, with the interviewee's answer." : "The interviews you are part of, as planned in the sheet by Natalia.")), tbl);
}
