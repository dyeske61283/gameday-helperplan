<script setup lang="ts">
defineProps<{
  feedUrl: string | null;
  failed: boolean;
}>();
</script>

<template>
  <div class="space-y-2">
    <a v-if="feedUrl" :href="feedUrl" class="text-primary underline">{{ $t("ui.calendarFeeds.openInCalendarApp") }}</a>
    <UInput v-if="feedUrl" :model-value="feedUrl" readonly :aria-label="$t('ui.calendarFeeds.feedUrl')" />
    <p v-if="failed" role="alert" class="text-sm text-error">
      {{ $t("ui.calendarFeeds.subscriptionFailed") }}
    </p>
  </div>
</template>
