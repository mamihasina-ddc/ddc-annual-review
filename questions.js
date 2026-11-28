// All questionnaire content lives here. Edit lists and wording in this file only.
// Types: stars, scale, radio, checks, rank, grid, level, skillplan, teach, refs, short, long, pair
// "optional: true" marks questions that were optional in the draft (text questions only).
// Text questions that are not marked optional show "Recommended" to respondents.

export const SECTIONS = [
  { id: "about", title: "About you", intro: "Please confirm your name." },
  { id: "year", title: "Your year at DDC" },
  { id: "work", title: "How we work" },
  { id: "skills", title: "Your skills and growth" },
  {
    id: "well",
    title: "Well-being and personal life",
    intro: "Share only what you are comfortable with in the written answers. Please answer at least one question on this page.",
  },
  { id: "ahead", title: "Looking ahead to 2027" },
];

// Who can read the answers (shown on the first page). Keep in step with the access levels in the database.
export const ACCESS_NOTE = "Who can read your answers: the administrators (Hasina, Colby and Jack) can read all answers. The managers (Luis and Natalia) can read the answers of the rest of the team, but not those of the administrators or of the other manager.";

const SPECIFY = (label) => ({ label, specify: true });
const byName = (a, b) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });

// Projects: sections and items in alphabetical order ("Others" last). The stored value is "Section: Item".
const project = (group, names, specify) => ({
  group,
  items: [
    ...[...names].sort(byName).map((n) => ({ label: n, key: `${group}: ${n}` })),
    ...(specify ? [{ label: specify, key: `${group}: ${specify}`, specify: true }] : []),
  ],
});
export const PROJECTS = [
  project("Anthropic", [], "Anthropic (please specify)"),
  project("J&J", [], "J&J (please specify)"),
  project("NASTAD", ["WW Oakland", "WW NYC", "WW Holler"]),
  project("RTSL", ["Caribbean", "Zambia"]),
  project("Slack", ["Box", "Gozney", "Mr Beast", "NSMBW", "HQ"], "Slack, other (please specify)"),
  project("UFS", ["UFS"]),
  project("Undivided and IA", ["Undivided Social", "Undivided Black Austin", "Rising with Manpreet", "IA Next 250", "IA Event Coverage", "IA FSC (Catholic)", "IA FSC (Sikh)", "IA FSC (Jewish)", "IA FSC (Black Christian)"]),
  project("WOAH", ["HPAI Argentina", "HPAI", "Colombia", "Chile", "Jordan", "Tanzania", "Thailand", "AMR", "Nicaragua SIMEX", "Argentina", "A Day in the Life of Veterinarians"]),
  project("Others", ["Temu", "FOL We the People", "Possible Worlds", "DDC Mada’s short stories"], "Other (please specify)"),
];

// Skill names, shared by the skills list and by the role-to-skill links below.
const S = {
  negotiation: "Client negotiation", techProposal: "Technical proposal writing", budget: "Budgeting and financial proposals",
  creativeDir: "Creative direction", clientRel: "Client relationship management", coord: "Project and team coordination", writing: "Creative content writing",
  planning: "Planning, logistics and permits", hiring: "Freelancer hiring",
  camera: "Camera and lighting", sound: "Sound recording", interview: "Interviewing", photo: "Photography",
  supervision: "Post-production supervision", media: "Media and library management (ingest, backup, archiving)", aroll: "A-roll and storytelling",
  edit: "Video editing", mix: "Sound editing and mix", color: "Color grading", graphics: "Graphic design",
  aiContent: "AI content generation/editing", licensing: "External content licensing", assist: "Production assistance (transcription, translation, subtitling…)",
  files: "Files and deliverables", wrapbook: "Wrapbook and project accountability", archiving: "Project archiving",
  unit: "Unit management", system: "System management (workflow and storage)", gear: "Production gear management",
  rnd: "Research and development (AI and new tools)", marketing: "Marketing and brand", admin: "Admin and finance",
  english: "English", aiProd: "AI for productivity",
};
const WRAP = "Wrap book (accountability and traceability)";
// Shown with every wrap book item, so that everybody sees it is a 2027 requirement.
export const WRAP_NOTE = {
  title: "Wrap book: a 2027 requirement",
  text: "From 2027, a wrap book becomes a main deliverable of every project. It means keeping track of the project from pre-production to final delivery: a master list of crew and participants, freelancer contracts, invoices, W-9 / W-8BEN tax forms, expense records and more. We plan to build an app that centralizes this and guides the team through it. For now, we simply want everybody to be aware of it. We will explain more in the individual interviews.",
};
const wrapKey = (phase) => `${WRAP} [${phase}]`;
const wrapSkill = (phase) => ({ label: WRAP, key: wrapKey(phase), wrap: true });

export const SKILLS = [
  { group: "Project management", items: [S.creativeDir, S.clientRel, S.coord, S.writing, wrapSkill("Project management")] },
  { group: "Contract management", items: [S.negotiation, S.techProposal, S.budget] },
  { group: "Pre-production", items: [S.planning, S.hiring, wrapSkill("Pre-production")] },
  { group: "Field production", items: [S.camera, S.sound, S.interview, S.photo, wrapSkill("Field production")] },
  { group: "Post-production", items: [S.supervision, S.media, S.aroll, S.edit, S.mix, S.color, S.graphics, S.aiContent, S.licensing, S.assist, wrapSkill("Post-production")] },
  { group: "Delivery", items: [S.files, { label: S.wrapbook, wrap: true }, S.archiving] },
  { group: "Company or unit-wide", items: [S.unit, S.system, S.gear, S.rnd, S.marketing, S.admin] },
  { group: "Other", items: [S.english, S.aiProd, SPECIFY("Other (please specify)")] },
];

// Skill levels: a slider runs from 0 to 5 and may sit between two levels.
export const SKILL_LEVELS = [
  { name: "No experience", desc: "I have not done this yet." },
  { name: "Basic", desc: "I can do simple tasks, with some guidance." },
  { name: "Confident", desc: "I work on my own on standard tasks." },
  { name: "Advanced", desc: "I handle complex cases and colleagues come to me for help." },
  { name: "Expert", desc: "One of the strongest at DDC; I solve unusual problems." },
  { name: "Master", desc: "A reference even beyond DDC; I push this skill forward." },
];
// From this level up (in 2026) a skill appears in the "could teach" question.
export const CONFIDENT = 2;

const PROJECT_TYPES = [
  "Social media shorts", "Short-form documentaries and docuseries", "Long-form documentaries and docuseries",
  "Character-driven portrait videos", "Creative explainer videos", "Corporate and program videos",
  "Training or capacity-building projects", "Vlogs", "Social and behavior change (SBCC) edutainment videos",
  "Fiction", "Animation", SPECIFY("Other (please specify)"),
];

const ROW = (label, hint) => ({ label, hint });
const WORKFLOW_ROWS = [
  ROW("Contract management and proposals", "How good DDC is at winning contracts: negotiation, technical and financial proposals."),
  ROW("Our portfolio of projects", "How strong and satisfying are our videos, from your perspective."),
  ROW("Project management", "How well we plan, assign and run projects, including assignments and deadlines."),
  ROW("Creative process", "How we develop ideas, stories and creative direction."),
  ROW("Internal communication", "How well information flows inside DDC: between units, teams and countries."),
  ROW("Teamwork and spirit", "Collaboration, mutual support and morale."),
  ROW("Pre-production", "Planning, logistics, permits and hiring before a shoot."),
  ROW("Field production", "How shoots are prepared and run on location."),
  ROW("Cinematography", "Camera, lighting and sound quality in the field."),
  ROW("Equipment", "The gear we have and how well it is managed."),
  ROW("Post-production workflow (system, media management, storage, backup and archiving)", "Includes file sharing and handover between teams."),
  ROW("Editing style", "The look, rhythm and storytelling of our edits."),
  ROW("Finishing (color, sound mix)", "Quality of the color grading and the sound mix."),
  ROW("Client relationship and satisfaction", "How well we handle clients, feedback and review rounds, and how satisfied they are."),
  ROW("Delivery", "Files, formats and deadlines when we hand over to the client."),
  ROW("Wrap book (accountability and traceability)", "A main deliverable of every project from 2027, with traceability from pre-production to delivery (crew list, contracts, invoices, tax forms, expenses). How well is this documented and traceable today?"),
  ROW("Marketing and brand identity", "How well DDC presents itself: website, social media, showreels."),
  ROW("Admin and payments", "Contracts, invoices, payments and paperwork."),
  { label: "Other (please specify)", specify: true, optional: true },
];

// Who may submit: the "must" questions answered, at least minAnswered questions answered in total,
// and at least perSection[section] answered on each page listed (the first and the review page are not listed).
export const RULES = {
  minAnswered: 20,
  perSection: { year: 2, work: 2, skills: 2, well: 1, ahead: 2 },
};

export const QUESTIONS = [
  // ---- About you (not numbered)
  { id: "name", must: true, section: "about", type: "short", unnumbered: true, text: "Your name", placeholder: "First and last name" },

  // ---- Your year at DDC
  { id: "q1", must: true, section: "year", type: "stars", text: "Overall, how would you rate your year at DDC?" },
  { id: "q2", must: true, section: "year", type: "scale", text: "How likely are you to recommend DDC as a place to work to a friend or colleague?", low: "Not at all", high: "Definitely" },
  { id: "q3", section: "year", type: "long", text: "What went well this year? Please give examples." },
  { id: "q4", section: "year", type: "long", text: "And what did not go so well? Please give examples." },
  { id: "q5", section: "year", type: "rank", n: 3, min: 1, text: "Which were your 3 favorite projects this year?", hint: "Choose up to 3, your favorite first.", options: PROJECTS, follow: { id: "q5_why", type: "short", text: "Why?" } },
  { id: "q6", section: "year", type: "rank", n: 3, min: 1, text: "Which 3 projects did you enjoy least?", hint: "Choose up to 3, the one you enjoyed least first.", options: PROJECTS, follow: { id: "q6_why", type: "short", text: "Why?" } },
  { id: "q7", section: "year", type: "checks", max: 3, text: "What kinds of projects do you want more of in 2027?", hint: "Choose up to 3.", options: PROJECT_TYPES, follow: { id: "q7_why", type: "short", text: "Why?" } },
  {
    id: "refs", section: "year", type: "refs",
    text: "Do you have examples of the types of videos you like, that you could share with us?",
    hint: "Add one line per video or type of video: a link, and a few words on what you like about it. Add as many lines as you need.",
  },

  // ---- How we work (short questions first, the long workflow rating last)
  { id: "q9", section: "work", type: "stars", text: "In 2026, we started to organize our work by Units. How do you rate this approach so far?", follow: { id: "q9_why", type: "short", text: "Why?" } },
  {
    id: "q10", section: "work", type: "radio",
    text: "For the Madagascar team, how often do you think we should meet at the office in 2027?",
    options: [
      "Half a day every day (at the office in the morning or afternoon, remote for the rest)",
      "At least 3 days a week",
      "Full time (every day)",
    ],
    follow: { id: "q10_why", type: "short", text: "Why?" },
  },
  {
    id: "q8", section: "work", type: "grid", optional: true,
    text: "Rate DDC’s workflow, from 1 (poor) to 5 (excellent).",
    hint: "This is about how DDC works as a whole, not only your own team or unit. Rate only the parts you want to rate and skip the rest. Tap a rating again to clear it.",
    rows: WORKFLOW_ROWS, commentPrompt: "Why this rating, and how could it be improved?",
  },

  // ---- Skills and growth
  {
    id: "q11", section: "skills", type: "skillplan", options: SKILLS,
    text: "Which skills do you have or want to develop, and at what level?",
    hint: "Expand the sections. Tick the skills that apply to you: the ones you use now, and the new ones you want to develop in 2027. For each skill, set your level in 2026 and the level you aim for in 2027. Feel free to comment on your answers (optional).",
    follow: { id: "q11_example", type: "short", text: "Which skill did you develop the most this year? Give one example." },
  },
  {
    id: "q13", section: "skills", type: "teach", source: "q11", none: "None for now",
    text: "Which of these skills would you be comfortable teaching or coaching your colleagues in?",
    hint: "These are the skills you rated Confident or above for 2026. Tick all that apply.",
  },
  { id: "q14", section: "skills", type: "long", optional: true, text: "Do you want to comment on your choices?" },
  {
    id: "ai_self", section: "skills", type: "level", bar: true, text: "How would you rate your own AI literacy?",
    levels: ["Non-user", "Beginner", "Intermediate", "Advanced", "Geek"],
  },
  // Each option below carries a level (1 to 5). The highest level chosen gives the "AI usage level" used in the analysis.
  {
    id: "q15", section: "skills", type: "checks", text: "What do you already do with AI?", hint: "Choose all that apply.",
    none: "I do not use AI yet", noneLevel: 1,
    options: [
      { label: "I ask AI questions and use it to adjust or translate texts", level: 2 },
      { label: "I use AI to search for and summarize information", level: 2 },
      { label: "I generate documents, decks or spreadsheets with AI", level: 3 },
      { label: "I generate images, audio or video with AI tools", level: 3 },
      { label: "I use AI in editing and post-production (transcripts, cleanup, subtitles, translation…)", level: 3 },
      { label: "I connect AI to my other tools with connectors or MCPs (Drive, Slack, Gmail…)", level: 4 },
      { label: "I have built my own reusable AI workflows (projects, skills, templates)", level: 4 },
      { label: "I build apps or tools with AI (vibe coding)", level: 5 },
      { label: "I use AI agents that carry out multi-step tasks on their own", level: 5 },
      SPECIFY("Other (please specify)"),
    ],
  },
  { id: "q16", section: "skills", type: "long", optional: true, text: "How should DDC use AI in 2027?" },

  // ---- Well-being
  {
    id: "q17", section: "well", type: "grid",
    text: "Rate each of the following, from 1 (very low) to 5 (very high).",
    rows: ["Motivation at work", "Work-life balance", "Feeling valued by the team"],
    groupComment: { id: "q17_more", text: "Tell us more." },
  },
  {
    id: "q18", section: "well", type: "checks", max: 3,
    text: "What affected your energy or motivation the most this year?", hint: "Choose up to 3.",
    options: ["Workload", "Deadlines", "Travel and long field days", "Family responsibilities", "Health", "Finances", "Transport, internet or power problems", "Relations in the team", SPECIFY("Other (please specify)")],
  },
  { id: "q19", section: "well", type: "long", optional: true, text: "Is there anything in your personal life (opportunities, challenges, projects) that we should know about, so that we can support you better in 2027?" },

  // ---- Looking ahead
  {
    id: "q20", section: "ahead", type: "rank", n: 3, text: "What matters most to you in 2027?", hint: "Choose 3, the most important first.",
    options: ["More responsibility or leadership", "More income", "Learning new skills", "International projects and travel", "Better work-life balance", "Job security", "More creative freedom", "Better team spirit", SPECIFY("Other (please specify)")],
  },
  { id: "q21", section: "ahead", type: "stars", text: "How confident are you about your future at DDC?" },
  {
    id: "q22", section: "ahead", type: "radio", text: "And where do you see yourself in two years?",
    options: ["At DDC in the same role", "At DDC with more responsibility", "Working independently, alongside DDC", "Somewhere else", "Not sure"],
  },
  { id: "q23", section: "ahead", type: "pair", text: "What are your goals for 2027?", parts: [{ id: "q23_pro", label: "Professional" }, { id: "q23_personal", label: "Personal" }] },
  { id: "q24", section: "ahead", type: "short", text: "Where do you see yourself in 5 and 10 years?" },
  { id: "q25", section: "ahead", type: "long", optional: true, text: "Is there anything else you would like to tell me or ask me?" },
];
