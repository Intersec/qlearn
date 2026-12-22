// Screenshots of the interface, for a person or an agent to look at.
//
// `make shots` writes them under e2e/.shots. They are not a test: nothing
// passes or fails here, it only makes the interface visible.

import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import config from '../playwright.config.ts';
import {
  CHOICE_LEVEL,
  CHOICE_NEXT,
  DEBRIEF_1,
  PAGE_1,
  PAGE_2,
  PAGE_CHARTS,
  PAGE_DIAGRAMS,
  PAGE_DIAGRAMS_FIXED,
  PAGE_IMAGES,
  PAGE_STEPS,
  QUIZ_1,
  QUIZ_2,
  SHEET_FULL,
  SPLIT_VOTE_SVG,
  SYLLABUS,
} from './agent.ts';
import { OLD_COURSE } from './home.ts';
import { start } from './server.ts';

const OUT = join(import.meta.dirname, '.shots');
mkdirSync(OUT, { recursive: true });

// The browser of the tests, set up as they set it up.
const browser = await chromium.launch(config.use?.launchOptions);

for (const scheme of ['light', 'dark'] as const) {
  // The home page, with a course of an earlier day.
  const home = await start(null);
  mkdirSync(join(home.fixture.repo, '.learn', 'event-loop'), { recursive: true });
  writeFileSync(
    join(home.fixture.repo, '.learn', 'event-loop', 'course.json'),
    JSON.stringify(OLD_COURSE),
  );
  const tab = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    colorScheme: scheme,
  });
  try {
    await tab.goto(home.url);
    await tab.getByLabel('What do you want to learn?').fill('Raft elections');
    await tab.screenshot({ path: join(OUT, `${scheme}-home.png`) });
    await tab.getByRole('button', { name: 'Start the course' }).click();
    await tab.locator('.empty').waitFor();
    await tab.screenshot({ path: join(OUT, `${scheme}-home-started.png`) });
  } finally {
    await tab.close();
    await home.stop();
  }

  // A server per theme: the loop moves the course forward, and each theme
  // walks it from the start.
  const server = await start();
  const { agent } = server;
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    colorScheme: scheme,
  });
  const complaints: string[] = [];
  page.on('response', (response) => {
    if (response.status() >= 400) {
      complaints.push(`${response.status()} ${response.url()}`);
    }
  });
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      complaints.push(`${message.type()}: ${message.text()}`);
    }
  });

  try {
    await agent.course('Raft elections');
    await agent.syllabus(SYLLABUS);

    // The first choice, before any page: in the middle of the screen.
    await agent.choose(CHOICE_LEVEL);
    const chosen = agent.wait(0);
    await page.goto(server.url);
    const start = page.locator('.course-choices .choice');
    await start.getByRole('radio').nth(1).check();
    await page.screenshot({ path: join(OUT, `${scheme}-choice-start.png`) });
    await start.getByRole('button', { name: 'Send' }).click();
    // Answered, it moves to the column as a summary.
    await page.locator('.syllabus .choice[data-answered="true"]').waitFor();
    const { next: afterChoice } = await chosen;

    await agent.page('1', PAGE_1);
    const waited = agent.wait(afterChoice);

    // The first page, with an agent that listens, and the summary of the
    // first choice in the column.
    await page.locator('.agent-pill', { hasText: 'Agent connected' }).waitFor();
    await page.screenshot({ path: join(OUT, `${scheme}-page.png`) });

    // An excerpt of the repository, with a marked line and a hidden one.
    const excerpt = page.locator('.excerpt');
    await excerpt.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-excerpt.png`) });

    // The callouts, each with its marker.
    await page.locator('.callout').first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-callouts.png`) });

    // The quizzes under the lesson: the open question alone, then a quiz
    // of choices only.
    await agent.quiz('1', QUIZ_1);
    await agent.quiz('1', QUIZ_2);
    const quiz = page.locator('.quiz[data-quiz="2"]');
    await quiz.waitFor();
    await page.locator('.quiz[data-quiz="1"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-quiz.png`) });
    await quiz.locator('input[type="radio"]').nth(1).check();
    await quiz.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-quiz-choices.png`) });

    // The learner answers the first quiz: the open answer, then the
    // choices with an Other box, then right or wrong at once.
    const first = page.locator('.quiz[data-quiz="1"]');
    await first.getByRole('textbox').fill('Two followers rarely time out at once.');
    await first.getByRole('button', { name: 'Send' }).click();
    await first.locator('.quiz-choices').waitFor();
    await first.getByRole('radio').first().check();
    await first.getByRole('textbox', { name: 'Other' }).fill('Unless the ids tie too');
    await first.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-quiz-step-2.png`) });
    await first.getByRole('button', { name: 'Send' }).click();
    await first.locator('.quiz-debrief').waitFor();
    const answered = await waited;
    await first.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-quiz-graded.png`) });

    // The second quiz answers the page, and the hidden line shows.
    const second = agent.wait(answered.next);
    await quiz.getByRole('radio').nth(3).check();
    await quiz.getByRole('button', { name: 'Send' }).click();
    await quiz.locator('.quiz-debrief').waitFor();
    const both = await second;
    await page.locator('.syllabus-page[data-state="answered"]').waitFor();
    await quiz.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-quiz-answered.png`) });
    await excerpt.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-excerpt-shown.png`) });

    // The agent debriefs both quizzes: each debrief shows under its quiz,
    // with the grade of the open answer, and the column shows the score
    // with its half.
    await agent.debrief('1', 1, DEBRIEF_1, { 'random-timeout': 'partial' });
    await agent.debrief(
      '1',
      2,
      '# Both right\n\nThe base sets the floor of the wait, and the random part its spread.\n',
    );
    await first.locator('.debrief .diagram-svg svg').waitFor();
    await page.locator('.syllabus-page[data-state="debriefed"]').waitFor();
    await first.locator('.debrief').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-quiz-debriefed.png`) });

    // A question of the learner on a block, with the text that it selected
    // as the quote, then the reply of the agent under it, and a thread of
    // the agent about the whole page.
    const asked = agent.wait(both.next);
    const anchor = page.locator('.thread-anchor', {
      has: page.getByRole('heading', { name: 'Why a random part' }),
    });
    await anchor.scrollIntoViewIfNeeded();
    await page.evaluate(() => {
      const wanted = 'the votes would split';
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent?.indexOf(wanted) ?? -1;
        if (at >= 0) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + wanted.length);
          getSelection()?.removeAllRanges();
          getSelection()?.addRange(range);
          return;
        }
      }
    });
    await anchor.hover();
    await anchor.getByRole('button', { name: 'Ask' }).click();
    await anchor.getByRole('textbox').fill('Why would they split *again* and again?');
    await page.screenshot({ path: join(OUT, `${scheme}-ask.png`) });
    await anchor.getByRole('button', { name: 'Send' }).click();
    const question = await asked;
    await agent.reply(
      '1-1',
      'Each follower waits the **same** time, so all of them start an election in the same ' +
        'term, and each votes for itself.',
    );
    await anchor.locator('.thread-comment[data-author="agent"]').waitFor();
    await agent.comment('1', 'We stopped at the random part. Next time: `election_timeout`.');
    await page.locator('.threads-page .thread').waitFor();
    await page.mouse.move(0, 0);
    await anchor.locator('.thread').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-thread.png`) });

    // The learner asks about the whole page, under the thread of the agent,
    // and the agent answers there.
    const pageAsked = agent.wait(question.next);
    await page.getByRole('button', { name: 'Ask about this page' }).click();
    const about = page.getByRole('region', { name: 'About this page' });
    await about
      .getByRole('textbox', { name: 'Your question' })
      .fill('Is the random part the same on each server?');
    await about.locator('.asking').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-ask-page.png`) });
    await about.locator('.asking').getByRole('button', { name: 'Send' }).click();
    const pageQuestion = await pageAsked;
    await agent.reply(
      '1-3',
      'No. Each server draws its own, so one of them times out **first** and asks for votes:\n\n' +
        '```mermaid\nflowchart LR\n  F["Follower"] -->|"times out first"| C["Candidate"]\n' +
        '  C -->|"wins the votes"| L["Leader"]\n```\n\nThe others are still waiting.',
    );
    await about.locator('.thread').nth(1).locator('.diagram-svg svg').waitFor();
    await page.getByRole('button', { name: 'Next' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-thread-page.png`) });

    // The agent pushes the page again without that sentence: its thread
    // moves to the end of the page, with its quote.
    await agent.page('1', PAGE_1.replace('the votes would split', 'the votes split'));
    const earlier = page.locator('.threads-earlier');
    await earlier.waitFor();
    await earlier.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-thread-earlier.png`) });

    // Next, and the agent at work on the page after.
    const waitedNext = agent.wait(pageQuestion.next);
    await page.locator('.agent-pill', { hasText: 'Agent connected' }).waitFor();
    await page.getByRole('button', { name: 'Next' }).click();
    const { next } = await waitedNext;
    await agent.status('Writing page 2: the vote');
    const end = page.locator('.page-end', { hasText: 'Writing page 2' });
    await end.waitFor();
    await end.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-preparing.png`) });

    // The page is ready, and the learner still reads the first one. The
    // agent waits again, as the procedure says, so the page shows it there.
    await agent.page('2', PAGE_2);
    void agent.wait(next);
    await page.locator('.ready').waitFor();
    await page.locator('.agent-pill', { hasText: 'Agent connected' }).waitFor();
    await page.screenshot({ path: join(OUT, `${scheme}-ready.png`) });

    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByRole('heading', { name: 'The vote' }).waitFor();
    await page.screenshot({ path: join(OUT, `${scheme}-page-2.png`) });

    // A diagram that Mermaid draws, and one that it refuses: the page shows
    // the error with the source, and sends it to the agent.
    await agent.page('3', PAGE_DIAGRAMS);
    await page.locator('.ready').getByRole('link', { name: 'Read it' }).click();
    await page.locator('.diagram-svg svg').waitFor();
    await page.screenshot({ path: join(OUT, `${scheme}-diagram.png`) });
    const broken = page.locator('.diagram-broken');
    await broken.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-diagram-broken.png`) });

    // The agent fixed it.
    await agent.page('3', PAGE_DIAGRAMS_FIXED);
    await broken.waitFor({ state: 'detached' });
    await page.locator('.diagram-svg svg').nth(1).scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-diagram-fixed.png`) });

    // The agent asks a choice at the end of the page. The learner answers
    // it, and it then shows read only.
    await agent.choose({ ...CHOICE_NEXT, page: '3' });
    const choice = page.locator('.lesson .choice');
    await choice.waitFor();
    await choice.getByRole('radio').first().check();
    await choice.getByRole('checkbox').nth(1).check();
    await choice.getByRole('textbox', { name: 'Other' }).nth(1).fill('and the restart');
    await choice.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-choice.png`) });
    await choice.getByRole('button', { name: 'Send' }).click();
    await page.locator('.lesson .choice[data-answered="true"]').waitFor();
    await page.screenshot({ path: join(OUT, `${scheme}-choice-answered.png`) });

    // Two findings at the bottom of the syllabus column: one that the team
    // has to check, and one that it confirmed.
    await agent.finding(
      'vote-race',
      'Two candidates can win one term',
      '`grant_vote()` reads `voted_for` before it takes the lock, so two requests of one ' +
        'term can **both** get the vote.',
    );
    await agent.finding(
      'stale-comment',
      'The comment of the timer names a gone flag',
      'The comment above `election_timeout()` names `--fast`, which no code reads.',
      true,
    );
    const findings = page.getByRole('region', { name: 'Findings' });
    await findings.locator('.findings-count', { hasText: '2' }).waitFor();
    await findings.getByRole('button', { name: /Findings/ }).click();
    await findings.locator('.finding').nth(1).scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-findings.png`) });

    // Steps: the first step, then a later step with the cells that
    // changed.
    await agent.page('4', PAGE_STEPS);
    await page.locator('.ready').getByRole('link', { name: 'Read it' }).click();
    const steps = page.locator('figure.steps');
    await steps.waitFor();
    await steps.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-steps-first.png`) });
    await steps.getByRole('button', { name: 'Next step', exact: true }).click();
    await steps.locator('td.steps-changed').first().waitFor();
    await page.screenshot({ path: join(OUT, `${scheme}-steps-changed.png`) });
    await steps.getByRole('button', { name: 'Next step', exact: true }).click();
    await steps.locator('.diagram-svg svg').waitFor();
    await page.screenshot({ path: join(OUT, `${scheme}-steps-diagram.png`) });

    // A bar chart and a line chart, then the values of an x value under
    // the pointer.
    await agent.page('5', PAGE_CHARTS);
    await page.locator('.ready').getByRole('link', { name: 'Read it' }).click();
    const charts = page.locator('.chart');
    await charts.first().waitFor();
    await charts.first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-chart-bar.png`) });
    await charts.nth(1).scrollIntoViewIfNeeded();
    await charts.nth(1).locator('.chart-hit').nth(4).hover();
    await page.screenshot({ path: join(OUT, `${scheme}-chart-line.png`) });
    await page.mouse.move(0, 0);

    // Two images of the repository, an SVG figure and a small PNG, then a
    // figure that the agent drew in the notes, each with where it comes
    // from.
    agent.note('split-vote.svg', SPLIT_VOTE_SVG);
    await agent.page('6', PAGE_IMAGES);
    await page.locator('.ready').getByRole('link', { name: 'Read it' }).click();
    const images = page.locator('.image img');
    await images.first().waitFor();
    await page.waitForFunction(() =>
      [...document.querySelectorAll<HTMLImageElement>('.image img')].every(
        (image) => image.complete && image.naturalWidth > 0,
      ),
    );
    await images.first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-image.png`) });
    await images.nth(2).scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-image-notes.png`) });

    // A narrow screen: the syllabus hides behind a button, and opens over
    // the page.
    await page.setViewportSize({ width: 420, height: 860 });
    await images.first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-narrow-image.png`) });
    await page.goBack();
    await charts.first().waitFor();
    await charts.first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-narrow-chart.png`) });
    await page.screenshot({ path: join(OUT, `${scheme}-narrow.png`) });
    await page.getByRole('button', { name: 'Syllabus' }).click();
    await page.getByRole('navigation', { name: 'Syllabus' }).waitFor();
    await page.screenshot({ path: join(OUT, `${scheme}-narrow-syllabus.png`) });

    // The end of the course: the agent writes the cheatsheet and finishes
    // the course. The note opens the sheet, then print lays it on A4.
    await page.setViewportSize({ width: 1600, height: 1000 });
    await agent.cheatsheet(SHEET_FULL);
    await agent.finish();
    const note = page.locator('.sheet-ready');
    await note.waitFor();
    await page.screenshot({ path: join(OUT, `${scheme}-cheatsheet-ready.png`) });
    await note.getByRole('link', { name: 'Open it' }).click();
    const sheet = page.locator('.cheatsheet');
    await sheet.locator('.diagram-svg svg').first().waitFor();
    await page.screenshot({ path: join(OUT, `${scheme}-cheatsheet.png`) });
    // The three exports, beside the note that deleting the course deletes
    // the sheet.
    await sheet.locator('.cheatsheet-bar').screenshot({
      path: join(OUT, `${scheme}-cheatsheet-exports.png`),
    });
    await sheet.locator('.steps-unrolled').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-cheatsheet-steps.png`) });
    await sheet.locator('.cheatsheet-section').last().scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `${scheme}-cheatsheet-end.png`) });

    // The HTML file of the sheet, opened alone, as the learner opens it
    // later: on the screen, then in print.
    const saved = page.waitForEvent('download');
    await sheet.getByRole('button', { name: 'Save as HTML' }).click();
    const file = join(OUT, `${scheme}-cheatsheet.html`);
    await (await saved).saveAs(file);
    const alone = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      colorScheme: scheme,
    });
    await alone.goto(pathToFileURL(file).href);
    await alone.screenshot({ path: join(OUT, `${scheme}-cheatsheet-file.png`), fullPage: true });
    await alone.setViewportSize({ width: 794, height: 1123 });
    await alone.emulateMedia({ media: 'print' });
    await alone.screenshot({
      path: join(OUT, `${scheme}-cheatsheet-file-print.png`),
      fullPage: true,
    });
    await alone.close();
    // The width of A4 at 96 dpi, as the print dialog lays it out.
    await page.setViewportSize({ width: 794, height: 1123 });
    await page.emulateMedia({ media: 'print' });
    await page.screenshot({ path: join(OUT, `${scheme}-cheatsheet-print.png`), fullPage: true });
    await page.emulateMedia({ media: 'screen' });
    await page.setViewportSize({ width: 420, height: 860 });
    await page.screenshot({ path: join(OUT, `${scheme}-narrow-cheatsheet.png`) });
  } finally {
    if (complaints.length) {
      console.log(`${scheme}: the page complained\n  ${complaints.join('\n  ')}`);
    }
    await page.close();
    await server.stop();
  }
}

await browser.close();
console.log(`screenshots in ${OUT}`);
