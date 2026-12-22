// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import type { CourseEntry, CourseStart } from '@/api/types';
import HomeView from './HomeView.vue';

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

function mount(courses: CourseEntry[], presence: 'absent' | 'connected' = 'absent') {
  const start = vi.fn<(course: CourseStart) => Promise<boolean>>(() => Promise.resolve(true));
  const open = vi.fn<(slug: string) => Promise<boolean>>(() => Promise.resolve(true));
  app = createApp(HomeView, { courses, presence, start, open });
  const root = document.createElement('div');
  document.body.append(root);
  app.mount(root);
  return { root, start, open };
}

function entry(slug: string, problem: string | null = null): CourseEntry {
  return {
    slug,
    title: `The ${slug}`,
    status: problem ? null : 'running',
    updated: problem ? null : '2026-01-01T00:00:00Z',
    problem,
  };
}

describe('the home page', () => {
  it('sends the course once, and only with a subject', async () => {
    const { root, start } = mount([]);
    const send = root.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const form = root.querySelector('form')!;
    expect(send.disabled).toBe(true);
    form.dispatchEvent(new Event('submit'));
    expect(start).not.toHaveBeenCalled();

    const subject = root.querySelector<HTMLInputElement>('input[type="text"]')!;
    subject.value = '  Raft ';
    subject.dispatchEvent(new Event('input'));
    root.querySelector<HTMLInputElement>('input[value="complete"]')!.click();
    await nextTick();
    expect(send.disabled).toBe(false);
    form.dispatchEvent(new Event('submit'));
    form.dispatchEvent(new Event('submit'));

    expect(start.mock.calls).toEqual([
      [{ subject: 'Raft', goal: '', level: 'new', length: 'complete', quizMode: 'mixed' }],
    ]);
  });

  it('opens a course of the list, and none that cannot be read', () => {
    const { root, open } = mount([
      entry('raft'),
      entry('paxos', 'its course.json is not readable'),
    ]);
    const [raft, paxos] = root.querySelectorAll<HTMLButtonElement>('.home-course');

    paxos.click();
    expect(paxos.textContent).toContain('Cannot open: its course.json is not readable');
    raft.click();

    expect(open.mock.calls).toEqual([['raft']]);
  });

  it('says what to run while no agent listens', () => {
    expect(mount([]).root.textContent).toContain('/qlearn');
    app?.unmount();
    expect(mount([], 'connected').root.textContent).toContain('Your agent is connected');
  });
});
