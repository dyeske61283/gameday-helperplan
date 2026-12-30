<script setup lang="ts">
const planStore = usePlanStore();
const { t } = useI18n();

const selected = computed({
  get: () => planStore.selectedMemberId ?? "",
  set: (memberId: string) => {
    planStore.selectedMemberId = memberId || null;
  },
});
</script>

<template>
  <label class="flex items-center gap-2 text-sm">
    <span class="sr-only">{{ t("ui.switcher.selectedPerson") }}</span>
    <UIcon name="i-lucide-user-round" class="size-4 shrink-0 text-primary" aria-hidden="true" />
    <select
      v-model="selected"
      :aria-label="$t('ui.switcher.selectedPerson')"
      class="max-w-44 rounded-full border border-neutral-300 bg-surface px-3 py-1.5 text-sm font-medium text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary dark:border-neutral-700"
    >
      <option value="">
        {{ t("ui.switcher.selectPerson") }}
      </option>
      <option v-for="member in planStore.membersList" :key="member.id" :value="member.id">
        {{ member.name }}
      </option>
    </select>
  </label>
</template>
