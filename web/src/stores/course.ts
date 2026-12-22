// The course on the screen, and what the agent writes to it.
//
// The page learns of each write of the agent through the events route
// (section 8.3 of the design). It reads again only what a write touches.
// The place of the learner rides in the fragment of the address (section
// 8.1), so this store writes the history of the browser too. The
// cheatsheet takes the place of the page when the learner opens it
// (section 9).

import { defineStore } from 'pinia';
import { computed, ref, toRaw } from 'vue';
import { ApiError, api, serverGone } from '@/api/client';
import type {
  Cheatsheet,
  ChosenAnswer,
  Choosing,
  Course,
  CourseEntry,
  CourseStart,
  Event,
  EventBatch,
  EventKind,
  Page,
  PageRef,
  QuizAnswer,
  Thread,
} from '@/api/types';
import { CHEATSHEET, format, parse } from '@/place';

/** The agent, as the top bar names it. The states of the terminal line. */
export type Presence = 'absent' | 'connected' | 'working' | 'left';

/**
 * What the end of the page offers. `next` asks for the next page, or opens
 * it when the agent wrote it already. `asked` waits for an agent that has
 * not taken the request yet. `preparing` says that the agent writes the
 * next page.
 */
export type Ending = 'next' | 'debriefing' | 'asked' | 'preparing';

/** How a move of the learner goes into the history of the browser. */
type Move = 'push' | 'replace';

/** How a move ends. A newer move replaced a `superseded` one. */
type Shown = 'shown' | 'failed' | 'superseded';

/**
 * The writes that change the cheatsheet: an excerpt, a result, the title
 * of a page, or a quiz, which hides the hidden line of its page again.
 */
const RECORDS = new Set<EventKind>([
  'page',
  'debrief',
  'answered',
  'answer',
  'syllabus',
  'course',
  'quiz',
]);

export const useCourse = defineStore('course', () => {
  const course = ref<Course | null>(null);
  /** The courses of the home page, or null once a course is open. */
  const courses = ref<CourseEntry[] | null>(null);
  /** The version of the server, as `qlearn --version` says. */
  const version = ref('');
  /** The page that the agent pushed last. */
  const current = ref<string | null>(null);
  /** The choices that name no page: above the page, then in the column once answered. */
  const choices = ref<Choosing[]>([]);
  /** Why the server cannot read the choices. Only the learner can repair it. */
  const choicesError = ref<string | null>(null);
  /** The page on the screen. */
  const page = ref<Page | null>(null);
  /** The block whose thread the learner opened, as the address names it. */
  const focus = ref<string | null>(null);
  /** The cheatsheet, or null before the first read. */
  const cheatsheet = ref<Cheatsheet | null>(null);
  /** The cheatsheet is on the screen, in the place of the page. */
  const sheetShown = ref(false);
  /** A page that the agent pushed while the learner read another one. */
  const ready = ref<string | null>(null);
  /**
   * The Next request that the agent has not answered yet. `taken` once the
   * agent prepares a page since the request: a wait handed it over.
   */
  const asked = ref<{ page: string; taken: boolean } | null>(null);

  const agent = ref(false);
  const working = ref(false);
  /** The agent works on a Next request, where `working` may be a fix. */
  const preparing = ref(false);
  const left = ref(false);
  const status = ref<string | null>(null);
  /** The server stopped. A new server has a new token, so the page is dead. */
  const stopped = ref(false);
  const error = ref<string | null>(null);

  const presence = computed<Presence>(() => {
    if (working.value) {
      return 'working';
    }
    if (agent.value) {
      return 'connected';
    }
    return left.value ? 'left' : 'absent';
  });

  /** A choice of the column waits for the learner. */
  const choosing = computed(() => choices.value.some((choice) => choice.answers === null));

  /** The pages of the syllabus, in the order of the course. */
  const pages = computed<PageRef[]>(() => course.value?.parts.flatMap((part) => part.pages) ?? []);

  function titleOf(id: string): string | undefined {
    return pages.value.find((entry) => entry.id === id)?.title;
  }

  /**
   * The page after the one on the screen, when the agent wrote it. Next
   * then opens it: a request would ask the agent for a page that exists.
   */
  const following = computed<string | null>(() => {
    const at = pages.value.findIndex((entry) => entry.id === page.value?.id);
    if (at < 0) {
      return null;
    }
    return pages.value.slice(at + 1).find((entry) => entry.state !== 'planned')?.id ?? null;
  });

  /**
   * A quiz of the page that the learner answered waits for its debrief.
   * The debrief closes the lesson, so the next page waits for it.
   */
  const debriefing = computed(
    () =>
      page.value?.quizzes.some(
        (quiz) =>
          quiz.debrief === null &&
          (quiz.open === null || quiz.open.sent !== null) &&
          quiz.choices.every((choice) => choice.graded !== null),
      ) ?? false,
  );

  const ending = computed<Ending>(() => {
    if (debriefing.value) {
      return 'debriefing';
    }
    if (following.value) {
      return 'next';
    }
    if (preparing.value) {
      return 'preparing';
    }
    return asked.value && asked.value.page === page.value?.id ? 'asked' : 'next';
  });

  /**
   * Only the newest move shows its page. Two quick clicks are two moves
   * that overlap, and the older one must not land over the newer one.
   */
  let moves = 0;

  /**
   * How many times the agent pushed each page since this tab opened. A
   * broken block is reported once per version of its page.
   */
  const pushes = new Map<string, number>();
  const reported = new Set<string>();

  /**
   * Tell the agent that the page cannot draw a block. A page draws a
   * diagram again on a theme change or a visit, and the agent needs to
   * hear of it once per version.
   */
  async function broken(id: string, block: string, error: string) {
    const key = `${id} ${pushes.get(id) ?? 0} ${block}`;
    if (reported.has(key)) {
      return;
    }
    reported.add(key);
    try {
      await api.broken(id, block, error);
    } catch (e) {
      // A newer push took the block away: the agent has nothing to fix.
      if (e instanceof ApiError && e.code === 'notFound') {
        return;
      }
      reported.delete(key);
      fail(e);
    }
  }

  /**
   * Send a part of the answer to the quiz `n` of a page. Answers whether
   * the server took it, so the quiz keeps what the learner typed when not.
   *
   * The server answers the page with the part in place, and the right
   * options once the choices are sent. A quiz answered in full may answer
   * the page, so the syllabus reads its state again.
   */
  async function answer(id: string, n: number, sent: QuizAnswer): Promise<boolean> {
    const at = moves;
    let read: Page;
    try {
      read =
        'open' in sent ? await api.open(id, n, sent.open) : await api.choices(id, n, sent.choices);
    } catch (e) {
      fail(e);
      // Another tab sent this part, and this one missed its event: the
      // quiz moves to the step that the server holds.
      if (e instanceof ApiError && e.code === 'conflict') {
        await refresh(id);
      }
      return false;
    }
    if (at === moves && page.value?.id === id) {
      page.value = read;
      error.value = null;
    }
    const quiz = read.quizzes[n - 1];
    const done =
      quiz !== undefined &&
      (quiz.open === null || quiz.open.sent !== null) &&
      quiz.choices.every((choice) => choice.graded !== null);
    if (done) {
      try {
        await readSession();
      } catch (e) {
        fail(e);
      }
    }
    return true;
  }

  /**
   * Send a question about a block of a page, or about the whole page with
   * a null block. Answers whether the server took it, so the box keeps
   * what the learner typed when not.
   */
  async function ask(id: string, block: string | null, quote: string | null, body: string) {
    try {
      merge(await api.ask(id, block, quote, body));
    } catch (e) {
      fail(e);
      return false;
    }
    error.value = null;
    return true;
  }

  /** Write in a thread. Answers whether the server took it. */
  async function reply(thread: string, body: string) {
    try {
      merge(await api.reply(thread, body));
    } catch (e) {
      fail(e);
      return false;
    }
    error.value = null;
    return true;
  }

  /**
   * Answer a choice of the agent. Answers whether the server took it, so
   * the box keeps what the learner picked when not.
   */
  async function choose(id: string, answers: ChosenAnswer[]): Promise<boolean> {
    let read: Choosing;
    try {
      read = await api.choose(id, answers);
    } catch (e) {
      fail(e);
      // Another tab answered it: show the answer that the server holds.
      if (e instanceof ApiError && e.code === 'conflict') {
        try {
          await reload();
        } catch (again) {
          fail(again);
        }
      }
      return false;
    }
    error.value = null;
    if (read.page === null) {
      choices.value = choices.value.map((held) => (held.id === read.id ? read : held));
    } else if (page.value?.id === read.page) {
      const shown = page.value;
      page.value = {
        ...shown,
        choices: shown.choices.map((held) => (held.id === read.id ? read : held)),
      };
    }
    return true;
  }

  /**
   * Put a thread that the server answered in the page on the screen. The
   * event of the write reads the page again, in the order of the server.
   */
  function merge(thread: Thread) {
    const shown = page.value;
    if (shown?.id !== thread.page) {
      return;
    }
    const at = shown.threads.findIndex((held) => held.id === thread.id);
    const threads = [...shown.threads];
    if (at >= 0) {
      threads[at] = thread;
    } else {
      threads.push(thread);
    }
    page.value = { ...shown, threads };
  }

  /**
   * The learner opened the thread of a block of the page on the screen, or
   * the one about the page. The address says so, in place: it is no move
   * to another page.
   */
  function openThread(block: string | null) {
    focus.value = block;
    if (page.value) {
      write(page.value.id, 'replace');
    }
  }

  /**
   * Show a page. `none` leaves the address alone: the browser holds it.
   * `block` names the thread that the learner opened there.
   */
  async function show(
    id: string,
    move: Move | 'none',
    block: string | null = null,
  ): Promise<Shown> {
    const mine = (moves += 1);
    let read: Page;
    try {
      read = await api.page(id);
    } catch (e) {
      if (mine !== moves) {
        return 'superseded';
      }
      fail(e);
      return 'failed';
    }
    if (mine !== moves) {
      return 'superseded';
    }

    page.value = read;
    focus.value = block;
    sheetShown.value = false;
    error.value = null;
    if (ready.value === id) {
      ready.value = null;
    }
    if (move !== 'none') {
      write(id, move);
    }
    void remember(id);
    return 'shown';
  }

  /**
   * Tell the server the page on the screen, so that the course opens on it
   * again. The agent may push the next page before the learner reads it.
   */
  async function remember(id: string) {
    if (!course.value || course.value.reading === id) {
      return;
    }
    course.value.reading = id;
    try {
      await api.reading(id);
    } catch {
      // Only the place of a later visit is lost, and a server that stopped
      // says so in the loop of the events.
    }
  }

  /**
   * Read the page on the screen again. Not a move: it must not cancel a
   * move of the learner, and lands only if no move came since.
   */
  async function refresh(id: string) {
    const at = moves;
    let read: Page;
    try {
      read = await api.page(id);
    } catch (e) {
      if (at === moves && page.value?.id === id) {
        fail(e);
      }
      return;
    }
    if (at === moves && page.value?.id === id) {
      page.value = read;
    }
  }

  function write(id: string, move: Move) {
    writeFragment(format({ page: id, block: focus.value ?? undefined }), move);
  }

  function writeFragment(fragment: string, move: Move) {
    if (location.hash === fragment) {
      return;
    }

    // The first place of a visit takes the address that the browser
    // opened, so Back from it leaves the course, not lands on a bare one.
    if (move === 'push' && (parse(location.hash) !== null || location.hash === CHEATSHEET)) {
      history.pushState(null, '', fragment);
    } else {
      history.replaceState(null, '', fragment);
    }
  }

  function fail(e: unknown) {
    // The loop of the events finds out that the server is gone, and says
    // it once.
    if (!serverGone(e)) {
      error.value = e instanceof Error ? e.message : String(e);
    }
  }

  /**
   * Open the page that the address names. With none, open the page that
   * the learner read last, or the current page before the first read. A
   * page with no content leaves the current page in its place, with the
   * reason.
   */
  async function openAddress(move: Move | 'none') {
    if (location.hash === CHEATSHEET) {
      const at = moves;
      if (cheatsheet.value === null) {
        await readCheatsheet();
      }
      // A move of the learner during the read wins.
      if (at !== moves) {
        return;
      }
      if (openSheet(move)) {
        return;
      }
      // No cheatsheet yet: the current page takes the address.
      move = 'replace';
    }
    const place = parse(location.hash);
    const named = place?.page;
    const id = named ?? course.value?.reading ?? current.value;
    if (!id || (await show(id, move, place?.block ?? null)) !== 'failed') {
      return;
    }

    const reason = error.value;
    if (current.value && id !== current.value) {
      // The reason of a page that the address named: the learner asked for it.
      if ((await show(current.value, 'replace')) === 'shown' && named) {
        error.value = reason;
      }
    }
  }

  /**
   * Read the course, and the page on the screen, again.
   *
   * The events in the gap are lost, so a page that the agent pushed in it
   * is found by the current page of the session.
   */
  async function reload() {
    const before = current.value;
    await readSession();
    // The home page has no course to read yet.
    if (!course.value) {
      return;
    }
    await readCheatsheet();
    const shown = page.value?.id;
    if (!shown) {
      await openAddress('replace');
      return;
    }
    if (current.value && current.value !== before) {
      asked.value = null;
      if (current.value !== shown) {
        ready.value = current.value;
      }
    }
    await refresh(shown);
  }

  async function readSession() {
    const session = await api.session();
    course.value = session.course;
    courses.value = session.courses ?? null;
    current.value = session.current;
    version.value = session.version;
    choices.value = session.choices;
    choicesError.value = session.choicesError;
  }

  /**
   * Read the cheatsheet. A failure says why, and leaves the course as it
   * is: the learner still reads the pages.
   */
  async function readCheatsheet() {
    try {
      cheatsheet.value = await api.cheatsheet();
    } catch (e) {
      fail(e);
    }
  }

  /**
   * Show the cheatsheet in the place of the page, once the agent wrote it.
   * Answers whether it shows.
   */
  function openSheet(move: Move | 'none'): boolean {
    if (!cheatsheet.value?.written) {
      return false;
    }
    // A page that loads meanwhile must not land over the cheatsheet.
    moves += 1;
    sheetShown.value = true;
    focus.value = null;
    if (move !== 'none') {
      writeFragment(CHEATSHEET, move);
    }
    return true;
  }

  /** The learner opens the cheatsheet: the syllabus column, or the note of the end. */
  async function openCheatsheet() {
    const at = moves;
    await readCheatsheet();
    // A page that the learner opened during the read wins.
    if (at === moves) {
      openSheet('push');
    }
  }

  /**
   * Start a course on the home page, or open one of its list. Answers
   * whether the server took it.
   */
  async function enter(send: () => Promise<unknown>): Promise<boolean> {
    try {
      await send();
      error.value = null;
      await reload();
    } catch (e) {
      fail(e);
      // Another tab opened a course: show it.
      if (e instanceof ApiError && e.code === 'conflict') {
        await reload().catch(fail);
      }
      return false;
    }
    return true;
  }

  const startCourse = (start: CourseStart) => enter(() => api.start(start));
  const openCourse = (slug: string) => enter(() => api.openCourse(slug));

  /** The learner opens a page: a link, or Next on a page that exists. */
  async function open(id: string) {
    await show(id, 'push');
  }

  /** Back or forward: the browser already holds the address. */
  async function follow() {
    await openAddress('none');
  }

  /** Next: open the following page, or ask the agent for one. */
  async function next() {
    const shown = page.value;
    if (!shown || debriefing.value) {
      return;
    }
    if (following.value) {
      await open(following.value);
      return;
    }
    if (asked.value?.page === shown.id) {
      return;
    }

    // Asked before the answer, so a second press sends no second request.
    const request = { page: shown.id, taken: false };
    asked.value = request;
    try {
      await api.next(shown.id);
    } catch (e) {
      // The ref holds a proxy of the request.
      if (asked.value && toRaw(asked.value) === request) {
        asked.value = null;
      }
      fail(e);
    }
  }

  function hear(batch: EventBatch) {
    // The page cannot see a wait hand the request over, but the agent
    // prepares a page from then until its next wait. An idle event is no
    // sign: the wait that takes the request pushes one as it opens.
    if (asked.value) {
      if (batch.preparing && !preparing.value) {
        asked.value.taken = true;
      } else if (!batch.preparing && asked.value.taken) {
        asked.value = null;
      }
    }
    agent.value = batch.agent;
    working.value = batch.working;
    preparing.value = batch.preparing;
    left.value = batch.left;
    status.value = batch.status;
  }

  /**
   * Read again what the writes of the agent touch.
   *
   * A new page never takes the learner away from the one on the screen
   * (section 3): it is ready, and the learner opens it. Only a page that
   * shows nothing yet opens it.
   */
  async function settle(events: Event[]) {
    // The learner opened a course on the home page, maybe in another tab.
    if (!course.value) {
      if (events.some((event) => event.kind === 'start')) {
        await reload();
      }
      return;
    }
    let session = false;
    let again = false;
    let first: string | null = null;
    let fresh: string | null = null;
    let sheet = false;
    let records = false;

    for (const event of events) {
      sheet ||= event.kind === 'cheatsheet';
      records ||= RECORDS.has(event.kind);
      // A part of a quiz sent in another tab shows here too, and the
      // quiz moves to its next step.
      if (event.kind === 'answered' && event.page) {
        again ||= event.page === page.value?.id;
        continue;
      }
      // An answer in another tab may answer its page, and shows its
      // grades there.
      if (event.kind === 'answer' && event.page) {
        session = true;
        again ||= event.page === page.value?.id;
        continue;
      }
      // A thread shows under its block, and a question from another tab
      // shows here too.
      if (
        (event.kind === 'ask' || event.kind === 'thread' || event.kind === 'reply') &&
        event.page
      ) {
        again ||= event.page === page.value?.id;
        continue;
      }
      // A choice of the agent, or an answer from another tab, shows at the
      // end of its page, or in the column when it names no page.
      if (event.kind === 'choose' || event.kind === 'chosen') {
        if (event.page) {
          again ||= event.page === page.value?.id;
        } else {
          session = true;
        }
        continue;
      }
      if (event.author !== 'agent') {
        continue;
      }
      // A finding lives in the course.
      if (event.kind === 'course' || event.kind === 'syllabus' || event.kind === 'finding') {
        session = true;
      }
      // A quiz may take its page back to taught, and shows under its lesson.
      // It is no new page: it moves nothing and makes nothing ready.
      if (event.kind === 'quiz' && event.page) {
        session = true;
        again ||= event.page === page.value?.id;
        continue;
      }
      // A debrief shows under its quiz, and may change the state and the
      // score of its page. A new version of it may hold the same broken
      // diagram, which the agent must hear of again.
      if (event.kind === 'debrief' && event.page) {
        session = true;
        pushes.set(event.page, (pushes.get(event.page) ?? 0) + 1);
        again ||= event.page === page.value?.id;
        continue;
      }
      if (event.kind !== 'page' || !event.page) {
        continue;
      }

      // A pushed page joins the syllabus, with its title.
      session = true;
      pushes.set(event.page, (pushes.get(event.page) ?? 0) + 1);
      // A push of the page that the learner left fixes it, and answers no
      // Next.
      if (asked.value?.page !== event.page) {
        asked.value = null;
      }
      if (event.page === page.value?.id) {
        again = true;
      } else if (!page.value && !sheetShown.value) {
        first = event.page;
      } else {
        fresh = event.page;
      }
    }

    // The note of a ready page names it by its title, which the course holds.
    if (session) {
      await readSession();
    }
    if (sheet || (records && cheatsheet.value?.written)) {
      await readCheatsheet();
    }
    if (fresh) {
      ready.value = fresh;
    }
    if (first) {
      await show(first, 'replace');
    } else if (again && page.value) {
      await refresh(page.value.id);
    }
  }

  let listening = false;

  /**
   * Read the course, then listen to the writes of the agent until the
   * server stops.
   *
   * The number to start from is taken before the course is read, so a
   * write between the two is heard. A failure waits a little and starts
   * over, and the course is read again, since a write may have been missed.
   */
  async function listen() {
    if (listening) {
      return;
    }
    listening = true;
    let stale = true;
    /** The error of a server that answered, until the course reads again. */
    let failed: string | null = null;
    for (;;) {
      try {
        const start = await api.events();
        hear(start);
        if (stale) {
          await reload();
          stale = false;
          if (failed !== null && error.value === failed) {
            error.value = null;
          }
          failed = null;
        }
        let after = start.next;
        for (;;) {
          const batch = await api.events(after);
          after = batch.next;
          hear(batch);
          // A new server took the address: `after` counts the events of
          // the old one, and may skip some of the new one.
          if (batch.reset || batch.server !== start.server) {
            stale = true;
            break;
          }
          await settle(batch.events);
        }
      } catch (e) {
        stale = true;
        if (serverGone(e) && (await stillGone())) {
          stopped.value = true;
          return;
        }
        // A server that answers with an error, such as a file of `.learn/`
        // that it cannot read, would leave the page blank with no word.
        if (!serverGone(e)) {
          fail(e);
          failed = error.value;
        }
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
    }
  }

  /** Ask once more, a second later, before the page says the server is gone. */
  async function stillGone(): Promise<boolean> {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    try {
      await api.events();
      return false;
    } catch (e) {
      return serverGone(e);
    }
  }

  return {
    course,
    courses,
    startCourse,
    openCourse,
    version,
    current,
    choices,
    choicesError,
    choosing,
    page,
    focus,
    cheatsheet,
    sheetShown,
    ready,
    asked,
    agent,
    working,
    left,
    status,
    stopped,
    error,
    presence,
    following,
    ending,
    titleOf,
    open,
    openCheatsheet,
    follow,
    next,
    answer,
    ask,
    reply,
    choose,
    openThread,
    broken,
    listen,
  };
});
