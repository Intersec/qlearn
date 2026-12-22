// `qlearn` with no slug: the learner describes the course in the page, and
// the agent gets it with its first wait.

import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PAGE_1 } from './agent.ts';
import { OLD_COURSE } from './home.ts';
import { start, type Running } from './server.ts';

let server: Running;
let complaints: string[];

test.beforeEach(async ({ page }) => {
  complaints = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      complaints.push(`${message.type()}: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => complaints.push(String(error)));
  server = await start(null);
});

test.afterEach(async ({ page }) => {
  await page.close();
  await server?.stop();
  expect(complaints).toEqual([]);
});

test('a course started in the page reaches an agent that comes later', async ({
  page,
  context,
}) => {
  const { agent } = server;
  await page.goto(server.url);
  const other = await context.newPage();
  await other.goto(server.url);
  const send = page.getByRole('button', { name: 'Start the course' });
  await expect(send).toBeDisabled();

  await page.getByLabel('What do you want to learn?').fill('Raft elections');
  await page.getByLabel('Why?').fill('Review a change');
  await page.getByRole('radio', { name: 'I know the theory' }).check();
  await page.getByRole('radio', { name: 'Complete' }).check();
  await send.click();

  // Both tabs leave the home page, and say what to do next.
  for (const tab of [page, other]) {
    await expect(tab.getByRole('heading', { level: 1 })).toHaveText('Raft elections');
    await expect(tab.locator('.empty')).toContainText('/qlearn');
  }
  await other.close();

  const { events, next } = await agent.wait(0);
  expect(events).toEqual([
    expect.objectContaining({
      kind: 'start',
      detail: {
        course: {
          slug: 'raft-elections',
          title: 'Raft elections',
          goal: 'Review a change',
          profile: '- Level: knows the theory\n- Length: complete course\n',
          quizMode: 'mixed',
          status: 'new',
        },
      },
    }),
  ]);
  // The page follows the agent while it prepares the course.
  await agent.status('Reading the election code');
  await expect(page.locator('main')).toContainText(
    'The agent prepares the first page: Reading the election code',
  );

  await agent.page('1', PAGE_1);
  void agent.wait(next);
  await expect(page.locator('article.lesson')).toContainText('The election timer');

  await page.reload();
  await expect(page.locator('article.lesson')).toContainText('The election timer');
});

test('a course of the store opens from the list', async ({ page }) => {
  const dir = join(server.fixture.repo, '.learn', OLD_COURSE.slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'course.json'), JSON.stringify(OLD_COURSE));
  const waited = server.agent.wait(0);
  await page.goto(server.url);
  await expect(page.locator('.home')).toContainText('Your agent is connected');

  await page.getByRole('button', { name: 'The event loop' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The event loop');
  const { events } = await waited;
  expect(events[0]).toMatchObject({
    kind: 'start',
    detail: { course: { slug: 'event-loop', status: 'running' } },
  });
});
