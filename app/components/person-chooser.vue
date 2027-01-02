<script setup lang="ts">
const props = defineProps<{
  open: boolean;
}>();
const emit = defineEmits<{
  "update:open": [open: boolean];
  "confirm": [memberId: string | null];
}>();

const planStore = usePlanStore();

const draftMemberId = ref<string | null>(null);
const personSearch = ref("");
const teamFilter = ref("");

const chooserMembers = computed(() => {
  const query = personSearch.value.trim().toLowerCase();
  return planStore.membersList
    .filter(member => !query || member.name.toLowerCase().includes(query))
    .filter((member) => {
      if (!teamFilter.value)
        return true;
      if (teamFilter.value === "__none__")
        return member.teamIds.length === 0;
      return member.teamIds.includes(teamFilter.value);
    })
    .sort((a, b) => a.name.localeCompare(b.name));
});

watch(() => props.open, (open) => {
  if (!open)
    return;
  draftMemberId.value = planStore.selectedMemberId;
  personSearch.value = "";
  teamFilter.value = "";
}, { immediate: true });

function close() {
  emit("update:open", false);
}

function confirmSelection() {
  emit("confirm", draftMemberId.value);
  close();
}
</script>

<template>
  <UModal :open="open" :title="$t('ui.switcher.changePerson')" @update:open="value => emit('update:open', value)">
    <template #body>
      <div class="space-y-4">
        <UInput
          v-model="personSearch"
          icon="i-lucide-search"
          :placeholder="$t('ui.switcher.chooserSearch')"
          :aria-label="$t('ui.switcher.chooserSearch')"
          class="w-full"
        />
        <label class="block space-y-1 text-sm font-medium">
          <span>{{ $t("ui.switcher.chooserTeamFilter") }}</span>
          <select
            v-model="teamFilter"
            :aria-label="$t('ui.switcher.chooserTeamFilter')"
            class="w-full rounded-lg border border-neutral-300 bg-surface-container-lowest p-2 text-sm text-on-surface dark:border-neutral-700"
          >
            <option value="">{{ $t("ui.switcher.allTeams") }}</option>
            <option v-for="team in planStore.teamsList" :key="team.id" :value="team.id">
              {{ team.name }}
            </option>
            <option value="__none__">{{ $t("ui.switcher.noTeam") }}</option>
          </select>
        </label>
        <div
          role="group"
          :aria-label="$t('ui.switcher.chooserList')"
          class="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-neutral-200 p-1 dark:border-neutral-800"
        >
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-lg p-2.5 text-left text-sm hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary dark:hover:bg-neutral-800"
            :class="draftMemberId === null ? 'bg-primary/10 font-bold text-primary' : ''"
            :aria-pressed="draftMemberId === null"
            @click="draftMemberId = null"
          >
            {{ $t("ui.switcher.noPersonSelected") }}
          </button>
          <button
            v-for="member in chooserMembers"
            :key="member.id"
            type="button"
            class="flex w-full items-center justify-between gap-2 rounded-lg p-2.5 text-left text-sm hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary dark:hover:bg-neutral-800"
            :class="draftMemberId === member.id ? 'bg-primary/10 font-bold text-primary' : ''"
            :aria-pressed="draftMemberId === member.id"
            @click="draftMemberId = member.id"
          >
            <span class="truncate">{{ member.name }}</span>
            <span v-if="member.teamIds.length" class="shrink-0 text-xs text-on-surface-muted">
              {{ member.teamIds.map(teamId => planStore.teams[teamId]?.name ?? teamId).join(", ") }}
            </span>
          </button>
          <p v-if="!chooserMembers.length" role="status" class="p-3 text-center text-sm text-on-surface-muted">
            {{ $t("ui.switcher.noMatchingPeople") }}
          </p>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton variant="outline" color="neutral" @click="close">
          {{ $t("ui.common.cancel") }}
        </UButton>
        <UButton :disabled="draftMemberId === (planStore.selectedMemberId ?? null)" @click="confirmSelection">
          {{ $t("ui.switcher.confirmSelection") }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
