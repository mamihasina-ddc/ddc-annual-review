/**
 * DDC Annual Review: planning sheet <-> online questionnaire.
 *
 * Paste this file into the Google Sheet (Extensions > Apps Script), set ONE script property
 * (Project settings > Script properties): SYNC_SECRET, then run setup() once and authorize.
 *
 * What it does
 *  - Sends the schedule (Interview matrix + People tab) to the questionnaire whenever the sheet is edited,
 *    and every minute as a safety net.
 *  - Brings back what happens in the questionnaire: times picked or proposed there are written into
 *    Date, Start time and Status (New York time), and the interviewees' answers (confirmed / asked for
 *    another time) go into the "Interviewee reply" and "Reply note" columns.
 *  - People tab column D "Based in Madagascar" (Yes or blank) decides which time window applies when
 *    people pick a slot (Madagascar-based: until 11:00 New York time; everyone else 8:00 to 17:00).
 *
 * Only the columns Date, Start time, Status and Video call link are read for the schedule.
 * Times are read as New York time (EST/EDT), as the column header says.
 */
const SUPABASE_URL = 'https://qvyjrnbacqhyinfdjehm.supabase.co';
// Public client key (the same one the website uses). The real protection is SYNC_SECRET.
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InF2eWpybmJhY3FoeWluZmRqZWhtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU2NDIyNzksImV4cCI6MjExMTIxODI3OX0.yq835m4405qSqukxjiZfb8zkCA7naewEFb6b6kTL_Qk';

const SHEET_MATRIX = 'Interview matrix';
const SHEET_PEOPLE = 'People';
const SHEET_SYNC = 'Sync';
const HEADER_ROW = 4, FIRST_ROW = 5, LAST_ROW = 24;
const COL = { name: 1, firstInterviewer: 3, lastInterviewer: 10, date: 12, time: 13, status: 14, link: 15, reply: 16, note: 17 };
const INTERVIEW_TZ = 'America/New_York';
const DEFAULT_MINUTES = 45;
const STATUSES = ['To schedule', 'Proposed', 'Scheduled', 'Done'];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('DDC sync').addItem('Sync now', 'syncAll').addToUi();
}

/** Run once. Creates the triggers and does a first sync. */
function setup() {
  if (!secret_()) throw new Error('Add the script property SYNC_SECRET first (Project settings > Script properties).');
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['onSheetEdit', 'syncAll'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('onSheetEdit').forSpreadsheet(SpreadsheetApp.getActive()).onEdit().create();
  ScriptApp.newTrigger('syncAll').timeBased().everyMinutes(1).create();
  syncAll();
}

function secret_() { return PropertiesService.getScriptProperties().getProperty('SYNC_SECRET'); }

/** Installable edit trigger: push right away when the schedule or the people list changes. */
function onSheetEdit(e) {
  try {
    const sh = e && e.range && e.range.getSheet().getName();
    if (sh !== SHEET_MATRIX && sh !== SHEET_PEOPLE) return;
    if (sh === SHEET_MATRIX && e.range.getColumn() >= COL.reply) return; // reply columns are written by the script
    push_();
  } catch (err) { logProblem_(err); }
}

/** Time trigger and menu: push, then pull the answers. */
function syncAll() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try { push_(); pull_(); } catch (err) { logProblem_(err); } finally { lock.releaseLock(); }
}

// ---------- reading the sheet
function people_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_PEOPLE);
  const vals = sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), 4).getValues();
  const byName = {}, byInterviewer = {}, mgByName = {};
  vals.forEach(function (r) {
    const name = String(r[0]).trim(); if (!name) return;
    const emails = String(r[1]).split(/[,;\s]+/).map(function (x) { return x.trim().toLowerCase(); }).filter(function (x) { return x.indexOf('@') > 0; });
    byName[name.toLowerCase()] = emails;
    const mg = /^(yes|y|true|oui|x)$/i.test(String(r[3]).trim());
    mgByName[name.toLowerCase()] = mg;
    const col = String(r[2]).trim();
    if (col) byInterviewer[col.toLowerCase()] = { name: col, emails: emails, mg: mg };
  });
  return { byName: byName, byInterviewer: byInterviewer, mgByName: mgByName };
}

function parseTime_(display) {
  const m = String(display).trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
  if (!m) return null;
  let h = parseInt(m[1], 10); const min = m[2];
  if (m[3]) { const pm = m[3].toLowerCase() === 'pm'; if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
  if (h > 23) return null;
  return ('0' + h).slice(-2) + ':' + min;
}

function buildRows_() {
  const ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(SHEET_MATRIX), p = people_();
  const n = LAST_ROW - FIRST_ROW + 1, width = COL.note;
  const range = sh.getRange(FIRST_ROW, 1, n, width);
  const vals = range.getValues(), shown = range.getDisplayValues();
  const heads = sh.getRange(HEADER_ROW, COL.firstInterviewer, 1, COL.lastInterviewer - COL.firstInterviewer + 1).getValues()[0];
  const tz = ss.getSpreadsheetTimeZone();
  const rows = [];
  vals.forEach(function (r, i) {
    const name = String(r[COL.name - 1]).trim(); if (!name) return;
    const interviewers = [], interviewerEmails = [];
    let mgCount = p.mgByName[name.toLowerCase()] ? 1 : 0, otherCount = p.mgByName[name.toLowerCase()] ? 0 : 1;
    heads.forEach(function (hd, k) {
      if (r[COL.firstInterviewer - 1 + k] === true) {
        const info = p.byInterviewer[String(hd).trim().toLowerCase()];
        interviewers.push(String(hd).trim());
        if (info) { if (info.mg) mgCount++; else otherCount++; }
        if (info) info.emails.forEach(function (x) { if (interviewerEmails.indexOf(x) < 0) interviewerEmails.push(x); });
      }
    });
    let startAt = null;
    const d = r[COL.date - 1], t = parseTime_(shown[i][COL.time - 1]);
    if (d instanceof Date && !isNaN(d) && t) {
      const ymd = Utilities.formatDate(d, tz, 'yyyy-MM-dd');
      startAt = Utilities.parseDate(ymd + ' ' + t, INTERVIEW_TZ, 'yyyy-MM-dd HH:mm').toISOString();
    }
    const status = STATUSES.indexOf(String(r[COL.status - 1]).trim()) >= 0 ? String(r[COL.status - 1]).trim() : 'To schedule';
    const link = String(r[COL.link - 1]).trim();
    rows.push({
      name: name, emails: p.byName[name.toLowerCase()] || [], interviewers: interviewers, interviewer_emails: interviewerEmails,
      start_at: startAt, duration_min: DEFAULT_MINUTES, link: /^https:\/\//i.test(link) ? link : '', status: status,
      mg: mgCount > 0, other: otherCount > 0
    });
  });
  return rows;
}

// ---------- talking to the questionnaire
function rpc_(fn, body) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/' + fn, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + SUPABASE_ANON_KEY },
    payload: JSON.stringify(body)
  });
  if (res.getResponseCode() >= 300) throw new Error(fn + ' failed (' + res.getResponseCode() + '): ' + res.getContentText().slice(0, 200));
  return JSON.parse(res.getContentText());
}

function push_(force) {
  const rows = buildRows_();
  const props = PropertiesService.getScriptProperties();
  const hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(rows)));
  if (!force && props.getProperty('LAST_PUSH') === hash) return;
  const out = rpc_('sync_interviews_push', { p_secret: secret_(), p_rows: rows });
  props.setProperty('LAST_PUSH', hash);
  setSync_(4, new Date()); setSync_(6, (out && out.rows) || rows.length); setSync_(8, '');
}

function pull_() {
  const res = rpc_('sync_interviews_pull', { p_secret: secret_() });
  const answers = (res && res.rows) || [];
  const asof = res && res.asof;
  const ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(SHEET_MATRIX), tz = ss.getSpreadsheetTimeZone();
  const n = LAST_ROW - FIRST_ROW + 1;
  const names = sh.getRange(FIRST_ROW, COL.name, n, 1).getValues();
  const byName = {}; answers.forEach(function (a) { byName[String(a.name).trim().toLowerCase()] = a; });
  // 1. Times and statuses booked in the questionnaire go into the matrix (New York time).
  const applied = [];
  names.forEach(function (r, i) {
    const a = byName[String(r[0]).trim().toLowerCase()];
    if (!a || !a.pending || !a.start_at) return;
    const row = FIRST_ROW + i, d = new Date(a.start_at);
    const ymd = Utilities.formatDate(d, INTERVIEW_TZ, 'yyyy-MM-dd');
    const hh = parseInt(Utilities.formatDate(d, INTERVIEW_TZ, 'H'), 10), mm = parseInt(Utilities.formatDate(d, INTERVIEW_TZ, 'm'), 10);
    sh.getRange(row, COL.date).setValue(Utilities.parseDate(ymd, tz, 'yyyy-MM-dd'));
    sh.getRange(row, COL.time).setNumberFormat('h:mm AM/PM').setValue((hh * 60 + mm) / 1440);
    if (a.status && STATUSES.indexOf(a.status) >= 0) sh.getRange(row, COL.status).setValue(a.status);
    applied.push(String(r[0]).trim());
  });
  // 2. Replies.
  const out = names.map(function (r) {
    const a = byName[String(r[0]).trim().toLowerCase()];
    if (!a || !a.reply) return ['', ''];
    return [a.reply === 'confirmed' ? 'Confirmed' : 'Asked for another time', a.note || ''];
  });
  const range = sh.getRange(FIRST_ROW, COL.reply, n, 2);
  if (JSON.stringify(range.getValues()) !== JSON.stringify(out)) range.setValues(out);
  // 3. Tell the questionnaire the bookings are now in the sheet, then re-send so both sides match.
  if (applied.length) { rpc_('sync_interviews_ack', { p_secret: secret_(), p_names: applied, p_asof: asof }); push_(true); }
  setSync_(5, new Date());
  setSync_(7, out.filter(function (r) { return r[0]; }).length);
}

// ---------- status tab
function setSync_(row, value) {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_SYNC); if (!sh) return;
  sh.getRange(row, 2).setValue(value);
  if (row === 4) sh.getRange(2, 1).setValue('Connected. Edits in the sheet reach the online form within seconds; times booked in the form and answers come back about every minute (or use the DDC sync menu > Sync now).');
}
function logProblem_(err) {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_SYNC);
  if (sh) sh.getRange(8, 2).setValue(new Date().toISOString() + ' ' + String(err && err.message || err));
}
