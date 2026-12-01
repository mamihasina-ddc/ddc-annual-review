# DDC Annual Review 2026

A static web page (no server of its own) that stores answers in Supabase. Everything runs on the free tiers of GitHub Pages and Supabase.

## Files
- `index.html`, `styles.css`, `app.js`: the page.
- `questions.js`: every question, option list and rule. Edit wording and lists here only.
- `config.js`: the Supabase address and publishable key. The key is meant to be public; access is enforced by database rules.
- `supabase/schema.sql`: the database setup (already applied).

## One-time setup (about 20 minutes)

### 1. Google sign-in (free)
1. Go to Google Cloud Console and create a project (name it "DDC Annual Review").
2. APIs and Services, then OAuth consent screen: choose External, fill in the app name and your email. Publish the app (basic sign-in needs no Google review).
3. Credentials, then Create credentials, then OAuth client ID, type Web application. Under Authorized redirect URIs add:
   `https://qvyjrnbacqhyinfdjehm.supabase.co/auth/v1/callback`
4. Copy the Client ID and Client secret.
5. In Supabase, open project "DDC Annual Review", then Authentication, then Sign In / Providers, then Google. Turn it on and paste both values.

### 2. GitHub Pages (free)
1. Create a **public** repository named `ddc-annual-review` (GitHub Free only serves Pages from public repositories).
2. Upload all files in this folder.
3. Settings, then Pages: deploy from branch `main`, folder `/ (root)`.
4. Your page will be at `https://<your-github-username>.github.io/ddc-annual-review/`.

### 3. Tell Supabase the page address
Authentication, then URL Configuration. Set Site URL to the page address above and add the same address under Redirect URLs.

### 4. Allow the team
In the Supabase SQL Editor (emails in lowercase):

```sql
insert into public.allowed_users (email, full_name, role) values
  ('your.email@gmail.com', 'Hasina', 'admin'),
  ('colleague@gmail.com', 'Colleague Name', 'member');
-- role is 'member' (default), 'manager' or 'admin'
```

Only these Google accounts can fill in the review. Each person can read and edit only their own answers until they submit. Administrators can read everyone's answers. Managers can read the answers of members only (not of administrators or other managers). They open them from the "Team answers" link at the top of the page. Each person's page shows an automatic review compared with the colleagues they can see, and "Team insights" gives team-level statistics (overview, by skill, by question) with PDF printing and Excel download. To change someone's level: `update public.allowed_users set role = 'manager' where email = '...';`

## Reading the answers
Answers are one row per person in `public.responses`: `status` (draft or submitted), `answers` (JSON), `submitted_at`. Claude can read this table through the Supabase connector to build the analysis, or export it to CSV from the Supabase dashboard.

## Free-tier notes
- Supabase pauses a free project after about a week without activity. During the review it stays active; after it ends, export the answers.
- Free projects have no automatic backups: export the answers to CSV or Sheets when the review closes.
- Limits are far above this use (500 MB database, 50,000 monthly users).
- The repository is public, so the questionnaire wording and the publishable key are visible. No answers or email addresses are stored in the repository.

## Who can submit, and the team list

- The submit rules live in `RULES` in `questions.js`: name, Q1 and Q2 answered; at least 20 questions answered in total; at least 2 on pages 2, 3, 4 and 6; at least 1 on the well-being page. Change the numbers there.
- The review page lists the questions still open and refreshes every time it is opened.
- The allowlist in Supabase (`public.allowed_users`) holds the team (3 administrators, 2 managers, the rest members). Add or remove people with SQL like the example above.

## Reviews and exports
After submitting, each person can open an automatic review of their answers (not AI: fixed rules in `insights.js`), print it as PDF and download it as Excel. `xlsx.js` writes the Excel files in the browser, no library needed. The sentence templates and thresholds are in `insights.js`; the screens are in `reports.js`.

## Interview schedule (planning sheet connected to the form)

Natalia plans the interviews in the Google Sheet "DDC Annual Review 2026 - Interview matrix" (tick the interviewers, then fill in Date, Start time in EST, Status and Video call link).
The sheet stays private. A small Google Apps Script bound to the sheet (`scripts/sheet-sync.gs`) sends the schedule to Supabase on every edit and every 5 minutes, and brings the replies back.

- **Status** controls what people see: `To schedule` is hidden, `Proposed` is shown to the interviewee to confirm or ask for another time, `Scheduled` and `Done` follow.
- **Interviewees** see a "Your interview" card after they submit: time in their own time zone (plus Madagascar and EST), the video link, Confirm / "I need another time", and Add to calendar (.ics or Google Calendar). They can return at any time.
- **Interviewers** see "My interviews" (administrators see all) with the time, link and the interviewee's answer. The answers also land in the sheet in the "Interviewee reply" and "Reply note" columns.
- Changing a time in the sheet clears the previous answer, so the interviewee is asked again.
- Times are read as New York time (EST/EDT), 45 minutes by default (`DEFAULT_MINUTES` in the script).

Setup (once): paste `scripts/sheet-sync.gs` in Extensions > Apps Script, add the script property `SYNC_SECRET` (the same value as the `sheet_sync` row of `public.app_secrets`), run `setup()` and authorize. Never commit the secret.

## Booking interviews from the form

- Apply `supabase/migration_booking.sql` once (interview admins, own-interviews-only visibility, `interview_schedule`, `interview_busy`, two-way sync functions).
- Only the emails in `public.interview_admins` see all interviews; everyone else sees interviews they are part of.
- Slot rules (`RULES` in `interviews.js`): weekdays only; Madagascar-based people until 11:00 New York time, others 8:00–17:00 New York time; 30-minute grid, 45-minute interviews, at least 6 hours notice, next 3 weeks.
- People tab column D ("Based in Madagascar") feeds those rules. Re-paste `scripts/sheet-sync.gs` and run `setup()` once to enable the two-way sync (1-minute trigger).

## Notes on questions

Administrators and managers see a "Add note" button under each question. Apply `supabase/migration_comments.sql` once. Respondents never see the notes (row-level security).
Replies, editing, tagging and resolving need `supabase/migration_comments2.sql` as well (run after `migration_comments.sql`).
