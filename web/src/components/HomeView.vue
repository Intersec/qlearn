<script setup lang="ts">
// The home page, which `qlearn` with no slug opens: a new course, or one of
// `.learn/` (section 1 of the design). The agent gets the answers with its
// first wait, so the learner types them once, here.

import { computed, ref } from 'vue';
import type { CourseEntry, CourseStart, Length, Level, QuizMode } from '@/api/types';
import type { Presence } from '@/stores/course';

const props = defineProps<{
  courses: CourseEntry[];
  presence: Presence;
  /** Start a course. Answers whether the server took it. */
  start: (course: CourseStart) => Promise<boolean>;
  /** Open a course of the list. Answers whether the server took it. */
  open: (slug: string) => Promise<boolean>;
}>();

interface Option<T> {
  value: T;
  label: string;
  description?: string;
}

const LEVELS: Option<Level>[] = [
  { value: 'new', label: 'Never heard of it' },
  { value: 'theory', label: 'I know the theory' },
  { value: 'code', label: 'I know some of the code' },
];
const LENGTHS: Option<Length>[] = [
  { value: 'short', label: 'Short', description: '2 or 3 lessons: the essentials.' },
  { value: 'complete', label: 'Complete', description: 'As many lessons as the subject needs.' },
];
const MODES: Option<QuizMode>[] = [
  {
    value: 'mixed',
    label: 'Mixed',
    description:
      'Each quiz also asks one question on an earlier lesson. You remember the course longer.',
  },
  {
    value: 'current',
    label: 'Current lesson',
    description: 'Each quiz asks only about the last lesson.',
  },
];

const subject = ref('');
const goal = ref('');
const level = ref<Level>('new');
const length = ref<Length>('short');
const quizMode = ref<QuizMode>('mixed');
/** A request on its way to the server: a second press sends nothing. */
const sending = ref(false);

const ready = computed(() => subject.value.trim() !== '');
const listening = computed(() => props.presence === 'connected' || props.presence === 'working');

async function once(send: () => Promise<boolean>) {
  if (sending.value) {
    return;
  }
  sending.value = true;
  try {
    await send();
  } finally {
    sending.value = false;
  }
}

function submit() {
  if (!ready.value) {
    return;
  }
  void once(() =>
    props.start({
      subject: subject.value.trim(),
      goal: goal.value.trim(),
      level: level.value,
      length: length.value,
      quizMode: quizMode.value,
    }),
  );
}

/** The day of the last change, in the format of the learner. */
function day(updated: string): string {
  return new Date(updated).toLocaleDateString();
}
</script>

<template>
  <div class="home">
    <section v-if="courses.length" class="home-courses" aria-labelledby="home-courses">
      <h2 id="home-courses" class="home-title">Your courses</h2>
      <ul class="home-list">
        <li v-for="course in courses" :key="course.slug" :data-course="course.slug">
          <button
            type="button"
            class="home-course"
            :disabled="course.problem !== null || sending"
            @click="once(() => open(course.slug))"
          >
            <span class="home-course-title">{{ course.title }}</span>
            <span v-if="course.problem" class="home-course-note">
              Cannot open: {{ course.problem }}
            </span>
            <span v-else class="home-course-note">
              {{ course.status
              }}<template v-if="course.updated">, {{ day(course.updated) }}</template>
            </span>
          </button>
        </li>
      </ul>
    </section>

    <form class="home-new" aria-labelledby="home-new" @submit.prevent="submit">
      <h2 id="home-new" class="home-title">New course</h2>
      <label class="home-field">
        <span class="home-label">What do you want to learn?</span>
        <input
          v-model="subject"
          type="text"
          class="home-text"
          maxlength="200"
          placeholder="The leader election of our Raft"
          autofocus
        />
      </label>
      <label class="home-field">
        <span class="home-label">Why? <span class="home-optional">Optional</span></span>
        <textarea
          v-model="goal"
          class="home-text"
          rows="2"
          placeholder="Review a change, fix a bug, own the module..."
        />
      </label>

      <fieldset class="home-field">
        <legend class="home-label">Your level on this subject</legend>
        <label v-for="option in LEVELS" :key="option.value" class="choice-option">
          <input v-model="level" type="radio" name="level" :value="option.value" />
          <span class="choice-label">{{ option.label }}</span>
        </label>
      </fieldset>
      <fieldset class="home-field">
        <legend class="home-label">Length of the course</legend>
        <label v-for="option in LENGTHS" :key="option.value" class="choice-option">
          <input v-model="length" type="radio" name="length" :value="option.value" />
          <span class="choice-option-text">
            <span class="choice-label">{{ option.label }}</span>
            <span class="choice-description">{{ option.description }}</span>
          </span>
        </label>
      </fieldset>
      <fieldset class="home-field">
        <legend class="home-label">Quizzes</legend>
        <label v-for="option in MODES" :key="option.value" class="choice-option">
          <input v-model="quizMode" type="radio" name="quiz-mode" :value="option.value" />
          <span class="choice-option-text">
            <span class="choice-label">{{ option.label }}</span>
            <span class="choice-description">{{ option.description }}</span>
          </span>
        </label>
      </fieldset>

      <p class="choice-end">
        <button type="submit" class="choice-send" :disabled="!ready || sending">
          Start the course
        </button>
        <span class="choice-note">
          <template v-if="listening">Your agent is connected, and waits for the course.</template>
          <template v-else>
            Then ask your agent to teach it: <code>/qlearn</code> in Claude Code.
          </template>
        </span>
      </p>
    </form>
  </div>
</template>
