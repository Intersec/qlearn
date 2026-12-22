// The shapes that cross the wire, as `roadmap/design.md` names them.
//
// Written by hand. One insta snapshot per route pins the Rust side, in
// crates/qlearn/src/api/snapshots, so a struct that drifts from this file
// turns a Rust test red. Read the snapshot before you change a type here.

export type QuizMode = 'mixed' | 'current';
export type CourseStatus = 'new' | 'running' | 'finished';
export type PageKind = 'lesson' | 'checkpoint' | 'followup';
export type PageState = 'planned' | 'taught' | 'answered' | 'debriefed';

export interface Course {
  version: 1;
  slug: string;
  /** The subject, as the learner named it. */
  title: string;
  /** Markdown. */
  goal: string;
  /** Markdown: the background and the level of the learner. */
  profile: string;
  quizMode: QuizMode;
  status: CourseStatus;
  /** A date, YYYY-MM-DD. */
  followUp: string | null;
  parts: Part[];
  findings: Finding[];
  /** The page that the learner opened last: a course opens on it again. */
  reading: string | null;
  /** RFC 3339. */
  created: string;
  updated: string;
}

/** A course with no parts is one implicit part with no title. */
export interface Part {
  title: string;
  pages: PageRef[];
}

export interface PageRef {
  /** `1`, `7a`, `c1`, `f1`. */
  id: string;
  kind: PageKind;
  title: string;
  state: PageState;
  score: Score | null;
}

export interface Score {
  /** In steps of 0.5: a partial result counts half. */
  right: number;
  total: number;
}

export interface Finding {
  id: string;
  /** Plain text, one line. */
  title: string;
  /**
   * The page gets the HTML that the server writes from the Markdown of the
   * agent, as for a comment.
   */
  body: string;
  /** False reads "to check". */
  checked: boolean;
}

/** A course of `.learn/`, as the home page lists it. */
export interface CourseEntry {
  slug: string;
  /** The slug, when the course cannot be read. */
  title: string;
  status: CourseStatus | null;
  /** RFC 3339. */
  updated: string | null;
  /** Why the course cannot open, or null. */
  problem: string | null;
}

export type Level = 'new' | 'theory' | 'code';
export type Length = 'short' | 'complete';

/** What `POST /api/courses` takes: a new course, as the learner describes it. */
export interface CourseStart {
  subject: string;
  goal: string;
  level: Level;
  length: Length;
  quizMode: QuizMode;
}

/** What the home page gets for a course that it started or opened. */
export interface StartedCourse {
  slug: string;
  title: string;
  goal: string;
  profile: string;
  quizMode: QuizMode;
  status: CourseStatus;
}

/** What `GET /api/session` answers. */
export interface Session {
  /** Null on the home page, before the learner opens a course. */
  course: Course | null;
  /** The courses of `.learn/`, on the home page only. */
  courses?: CourseEntry[];
  /** The page that the agent pushed last, or null before the first push. */
  current: string | null;
  /** The release and the commit under it, as `qlearn --version` says. */
  version: string;
  /**
   * The choices that name no page, open or answered, in the order that the
   * agent asked them. An open one shows above the page, an answered one in
   * the syllabus column.
   */
  choices: Choosing[];
  /**
   * Why the server cannot read `choices.json`, or null. The choices then
   * show nowhere, and only the routes of the choices refuse.
   */
  choicesError: string | null;
  /** The id of this server, as its events carry it. */
  server: string;
}

/**
 * A block of a page. The server writes the HTML from a short list of tags,
 * and the page still passes it through DOMPurify.
 */
export interface TextBlock {
  id: string;
  kind: 'text';
  html: string;
}

/** The marker on the first line of a callout, such as `[!hook]`. */
export type Marker = 'hook' | 'teaser' | 'pitfall' | 'note';

/** A quote that opens with a marker. The HTML holds no marker: the page draws it. */
export interface CalloutBlock {
  id: string;
  kind: 'callout';
  marker: Marker;
  html: string;
}

/** Lines of the repository, read by the server at the push. */
export interface ExcerptBlock {
  id: string;
  kind: 'excerpt';
  excerpt: Excerpt;
}

/**
 * A Mermaid source, as the agent wrote it. The page draws it, because the
 * server cannot run Mermaid, and reports a source that Mermaid refuses.
 */
export interface DiagramBlock {
  id: string;
  kind: 'diagram';
  source: string;
}

/** A bar or a line chart, checked by the server. The page draws it in SVG. */
export interface ChartBlock {
  id: string;
  kind: 'chart';
  chart: Chart;
}

/** A state that changes over time, played step by step (section 4.5 of the design). */
export interface StepsBlock {
  id: string;
  kind: 'steps';
  steps: Steps;
}

/**
 * An image of the repository or of the notes of the course, read by the
 * server at the push and copied into `media/` (section 4.6 of the design).
 * The page draws it from an `<img>`, so an SVG runs no script.
 */
export interface ImageBlock {
  id: string;
  kind: 'image';
  /** The text for a screen reader. Never empty. */
  alt: string;
  /** `<sha256>.<ext>`: the name that `GET /api/media/:name` takes. */
  media: string;
  /** From the top level directory, as the page writes it. */
  path: string;
  origin: 'repository' | 'notes';
  /** "" for the main repository, or the path of the submodule. Null for the notes. */
  repo: string | null;
  /** The full hash of HEAD at the push, in the repository that holds the file. Null for the notes. */
  commit: string | null;
  type: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | 'image/svg+xml';
  /** In pixels, or null when the file does not say. */
  width: number | null;
  height: number | null;
}

export type Block =
  TextBlock | CalloutBlock | ExcerptBlock | DiagramBlock | ChartBlock | StepsBlock | ImageBlock;

/**
 * Steps, as the server checked them. The texts are plain text, as the
 * agent wrote them: the page escapes them. Only `html` is HTML.
 */
export interface Steps {
  title: string;
  /** The head of each table. [] when every step holds a diagram. */
  columns: string[];
  /** 1 to 30. */
  steps: Step[];
}

/** One step: its table, or a diagram in place of the table. */
export interface Step {
  label: string;
  /** The body, written by the server from inline Markdown. */
  html: string;
  /** One cell per column. null when the step holds a diagram. */
  rows: string[][] | null;
  /** A Mermaid source. null when the step holds rows. */
  diagram: string | null;
}

/**
 * A chart (section 4.4 of the design). Every text is plain text, as the
 * agent wrote it: the page escapes it.
 */
export interface Chart {
  kind: 'bar' | 'line';
  title: string;
  /** The categories, in the order that the page draws them. */
  x: { label: string; values: string[] };
  /** `unit` is "" when the values have none, such as a count. */
  y: { label: string; unit: string };
  /** 1 to 8, each with one value per x value. null, a gap, only in a line chart. */
  series: { name: string; values: (number | null)[] }[];
}

export interface Excerpt {
  /** From the top level directory of the worktree. */
  path: string;
  /** "" for the main repository, or the path of the submodule. */
  repo: string;
  /** The full hash, in the repository that holds the file. */
  commit: string;
  from: number;
  to: number;
  /** The token that named the grammar, such as `c`, or "" for plain text. */
  lang: string;
  /** null: the hidden line, before the answer. */
  lines: (Line | null)[];
  marked: number[];
}

/** A line of code with its syntax classes. */
export interface Line {
  text: string;
  spans: Span[];
}

/** A range of a line with its syntax class, in UTF-16 code units of the line. */
export interface Span {
  start: number;
  end: number;
  /** One or two classes, such as `tok-keyword tok-control`. */
  cls: string;
}

/** What `GET /api/pages/:id` and `PUT /api/pages/:id` answer. */
export interface Page {
  id: string;
  blocks: Block[];
  /** In the order that the agent added them. Quiz `n` is at `n - 1`. */
  quizzes: Quiz[];
  /** In the order that they opened. A thread whose block is gone comes last. */
  threads: Thread[];
  /** The choices that the agent asked at the end of this page, open or answered. */
  choices: Choosing[];
}

/**
 * A choice that the agent asks the learner, in place of a dialog of its
 * terminal (section 7 of the design). It is never graded.
 */
export interface Choosing {
  /** `choice-<n>`, such as `choice-2`. */
  id: string;
  /** The page at whose end it shows, or null: above the page, then in the column. */
  page: string | null;
  questions: ChoosingQuestion[];
  /** null until the learner answers. Then one answer per question, in order. */
  answers: ChosenAnswer[] | null;
}

/** A question of a choice. Every text is plain text. */
export interface ChoosingQuestion {
  /** A short name of the question. */
  header: string;
  prompt: string;
  options: ChoosingOption[];
  /** The learner may pick several options. */
  multi: boolean;
}

export interface ChoosingOption {
  label: string;
  /** "" when the agent gave none. */
  description: string;
}

/** The answer of the learner to one question of a choice, as the page sends it. */
export interface ChosenAnswer {
  /** The options picked, from 0, in order. Empty when the free text answers alone. */
  picked: number[];
  /** The free text, or null. */
  other: string | null;
}

/** A question of the learner, or a word of the agent (section 6 of the design). */
export interface Thread {
  /** `<page>-<n>`, such as `3-2`. */
  id: string;
  page: string;
  /** null: about the whole page. */
  block: string | null;
  /** The text of the block that the learner selected. */
  quote: string | null;
  comments: Comment[];
}

export interface Comment {
  author: 'learner' | 'agent';
  /** The HTML that the server writes from the Markdown. */
  body: string;
  /** RFC 3339. */
  at: string;
}

/**
 * A quiz as the page sees it (section 5.2 of the design). The right option
 * of a choice stays on the server until the learner sends the choices.
 */
export interface Quiz {
  open: OpenQuestion | null;
  choices: Choice[];
  /** null until the agent writes it, once the learner answered the quiz. */
  debrief: Debrief | null;
}

/** What the agent says of the answers to a quiz (section 5.4 of the design). */
export interface Debrief {
  /** The blocks of its source, as the blocks of a page. No line is hidden. */
  blocks: Block[];
  /** The grade of each point of the open question, in its order. */
  points: GradedPoint[];
}

/** `partial` is an open answer that is half right. A choice is `ok` or `missed`. */
export type Grade = 'ok' | 'partial' | 'missed';

/** A point of an open question, with the grade that the agent gave it. */
export interface GradedPoint {
  id: string;
  label: string;
  result: Grade;
}

export interface OpenQuestion {
  /** Plain text. */
  prompt: string;
  /** The open answer of the learner, once sent. */
  sent: string | null;
}

/** A question with options, of which one is right. */
export interface Choice {
  /** Plain text: a short name of the question. */
  header: string;
  /** Plain text. */
  prompt: string;
  /** The HTML of each option, written by the server. */
  options: string[];
  /** null until the learner sends the choices: it holds the right option. */
  graded: GradedChoice | null;
}

/** A choice once the learner has sent the choices of its quiz. */
export interface GradedChoice {
  /** The option that the learner picked, from 0. */
  picked: number;
  /** The right option, from 0. */
  answer: number;
  ok: boolean;
  /** The text of the "Other" box, or null when the learner left it empty. */
  other: string | null;
}

/** The pick of the learner for one choice, as the page sends it. */
export interface Pick {
  /** From 0. */
  option: number;
  other: string | null;
}

/** A page as the course names it to the learner. */
export interface PageName {
  id: string;
  title: string;
}

/**
 * What `GET /api/cheatsheet` answers: the source of the agent as blocks,
 * and the two sections that the server builds from the store (section 9
 * of the design).
 */
export interface Cheatsheet {
  /** The agent wrote it. Until then, every list is empty. */
  written: boolean;
  /** A line that a page still hides is null here too. */
  blocks: Block[];
  /** Map of the code: by path, then by commit, then by line. */
  map: CodeRange[];
  /** To revisit: the missed points first, then by the date of their last result. */
  revisit: Revisit[];
}

/**
 * Lines of the repository that the course showed. Excerpts of one file at
 * one commit that overlap or touch make one range.
 */
export interface CodeRange {
  path: string;
  /** "" for the main repository, or the path of the submodule. */
  repo: string;
  /** The full hash, in the repository that holds the file. */
  commit: string;
  from: number;
  to: number;
  /** The pages that showed a part of it, in the order of the syllabus. */
  lessons: PageName[];
}

/** A point whose last result is missed or partial. */
export interface Revisit {
  /** The id of the point. */
  point: string;
  label: string;
  result: Grade;
  /** The page that taught the point. */
  lesson: string;
  /** The title of that page, or null when the syllabus does not hold it. */
  title: string | null;
}

/** A part of the answer to a quiz: the open answer, or the choices. */
export type QuizAnswer = { open: string } | { choices: Pick[] };

export type EventKind =
  | 'course'
  | 'syllabus'
  | 'page'
  | 'quiz'
  | 'debrief'
  | 'status'
  | 'thread'
  | 'reply'
  | 'choose'
  | 'finding'
  | 'cheatsheet'
  | 'idle'
  // A part of a quiz that the learner sent, for the other tabs:
  | 'answered'
  // The requests of the learner:
  | 'start'
  | 'next'
  | 'answer'
  | 'ask'
  | 'chosen'
  | 'broken';

/**
 * One write of the server. Only the agent gets the `detail` of a request,
 * so the page never reads it.
 */
export interface Event {
  seq: number;
  kind: EventKind;
  author: 'learner' | 'agent';
  page: string | null;
  /** The quiz, the thread, or the choice. */
  id: string | null;
}

/** What `GET /api/events` answers. */
export interface EventBatch {
  events: Event[];
  /** The number to ask after next time. */
  next: number;
  /** The events asked for are gone: read everything again. */
  reset: boolean;
  /** An agent is present. */
  agent: boolean;
  /** The agent works on a request, and has not waited again since. */
  working: boolean;
  /** That work holds a Next request: the agent writes a page. */
  preparing: boolean;
  /** An agent was present on this server, and is present no more. */
  left: boolean;
  /** What the agent says it does, until its next wait. */
  status: string | null;
  /**
   * The id of the server, drawn at its start. A new server numbers its
   * events from 1 again: another id is a reset.
   */
  server: string;
}

/** The body of every error of the API. */
export interface ErrorBody {
  error: { code: string; message: string };
}
