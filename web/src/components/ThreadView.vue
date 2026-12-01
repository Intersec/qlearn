<script setup lang="ts">
// A thread: the quote of the learner, the comments, and a box to reply.

import { computed } from 'vue';
import type { Thread } from '@/api/types';
import { parts } from '@/comment';
import CommentBox from './CommentBox.vue';
import DiagramView from './DiagramView.vue';

const props = defineProps<{
  thread: Thread;
  /** Write in the thread. Answers whether the server took it. */
  reply: (body: string) => Promise<boolean>;
}>();

// Cut and cleaned once per thread, not at every render.
const comments = computed(() =>
  props.thread.comments.map((comment) => ({ ...comment, parts: parts(comment.body) })),
);

/** The learner wrote last: the agent owes the next comment. */
const waiting = computed(() => props.thread.comments.at(-1)?.author === 'learner');
</script>

<template>
  <section class="thread" :data-thread="thread.id" :aria-label="`Thread ${thread.id}`">
    <blockquote v-if="thread.quote" class="thread-quote">{{ thread.quote }}</blockquote>
    <article
      v-for="(comment, at) in comments"
      :key="at"
      class="thread-comment"
      :data-author="comment.author"
    >
      <p class="thread-who">{{ comment.author === 'agent' ? 'Agent' : 'You' }}</p>
      <div class="md-doc thread-body">
        <template v-for="(part, n) in comment.parts" :key="n">
          <!-- eslint-disable-next-line vue/no-v-html -- written by the server, cleaned in comment.ts -->
          <div v-if="part.kind === 'html'" v-html="part.html" />
          <!-- The agent hears of no broken diagram: a thread is not a block. -->
          <DiagramView
            v-else
            :block="{ id: `${thread.id}-${at}-${n}`, kind: 'diagram', source: part.source }"
            :reported="false"
          />
        </template>
      </div>
    </article>
    <!-- A second message before the answer would only ask again. -->
    <p v-if="waiting" class="thread-waiting preparing" role="status">
      The agent writes its answer here.
    </p>
    <CommentBox v-else label="Reply" :send="reply" />
  </section>
</template>
