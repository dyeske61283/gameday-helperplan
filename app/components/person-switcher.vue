<script setup lang="ts">
import { copyToClipboard } from "~/utils/clipboard";
import { createPlanLink } from "~/utils/plan-links";

const planStore = usePlanStore();
const route = useRoute();
const { locale, setLocale, locales, t } = useI18n();
const colorMode = useColorMode();
const toast = useToast();

const selectedMember = computed(() => planStore.selectedMemberId ? planStore.members[planStore.selectedMemberId] : undefined);
const avatarText = computed(() => {
  const name = selectedMember.value?.name.trim();
  if (!name)
    return "?";
  const initials = name.split(/\s+/).filter(Boolean).map(part => part[0]).slice(0, 2).join("").toUpperCase();
  return initials || "?";
});
const planId = computed(() => planStore.plan?.id ?? (typeof route.params.planId === "string" ? route.params.planId : ""));
const shareUrl = computed(() => planId.value && planStore.key ? createPlanLink(planId.value, planStore.key) : "");

const isChooserOpen = ref(false);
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

function openChooser() {
  draftMemberId.value = planStore.selectedMemberId;
  personSearch.value = "";
  teamFilter.value = "";
  isChooserOpen.value = true;
}

function confirmSelection() {
  planStore.selectedMemberId = draftMemberId.value;
  isChooserOpen.value = false;
}

async function copyShareLink() {
  if (!shareUrl.value)
    return;
  try {
    const copied = await copyToClipboard(shareUrl.value);
    toast.add({
      title: copied ? t("ui.common.shareCopied") : t("ui.common.shareCopyFailed"),
      color: copied ? "success" : "error",
    });
  }
  catch {
    toast.add({ title: t("ui.common.shareCopyFailed"), color: "error" });
  }
}

const menuItems = computed(() => [
  ...(planStore.plan
    ? [
        { type: "label" as const, label: selectedMember.value?.name ?? t("ui.switcher.noPersonSelected") },
        { label: t("ui.switcher.changePerson"), icon: "i-lucide-user-round-cog", onSelect: openChooser },
        { type: "separator" as const },
      ]
    : []),
  { type: "label" as const, label: t("ui.preferences.language") },
  ...locales.value.map(option => ({
    label: option.name ?? option.code,
    icon: "i-lucide-languages",
    type: "checkbox" as const,
    checked: locale.value === option.code,
    onSelect: () => {
      void setLocale(option.code === "de" ? "de" : "en");
    },
  })),
  { type: "separator" as const },
  { type: "label" as const, label: t("ui.preferences.theme") },
  {
    label: t("ui.preferences.themeSystem"),
    icon: "i-lucide-monitor",
    type: "checkbox" as const,
    checked: colorMode.preference === "system",
    onSelect: () => {
      colorMode.preference = "system";
    },
  },
  {
    label: t("ui.preferences.themeLight"),
    icon: "i-lucide-sun",
    type: "checkbox" as const,
    checked: colorMode.preference === "light",
    onSelect: () => {
      colorMode.preference = "light";
    },
  },
  {
    label: t("ui.preferences.themeDark"),
    icon: "i-lucide-moon",
    type: "checkbox" as const,
    checked: colorMode.preference === "dark",
    onSelect: () => {
      colorMode.preference = "dark";
    },
  },
]);
</script>

<template>
  <div class="flex items-center gap-1">
    <UButton
      v-if="shareUrl"
      icon="i-lucide-share-2"
      color="neutral"
      variant="ghost"
      class="rounded-full"
      :aria-label="$t('ui.common.sharePlanLink')"
      @click="copyShareLink"
    />
    <UDropdownMenu :items="menuItems" :content="{ align: 'end' }">
      <UButton
        color="neutral"
        variant="outline"
        :aria-label="$t('ui.preferences.menu')"
        class="size-9 justify-center rounded-full p-0 font-bold"
      >
        <span aria-hidden="true">{{ avatarText }}</span>
      </UButton>
    </UDropdownMenu>

    <UModal v-model:open="isChooserOpen" :title="$t('ui.switcher.changePerson')">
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
          <UButton variant="outline" color="neutral" @click="isChooserOpen = false">
            {{ $t("ui.common.cancel") }}
          </UButton>
          <UButton :disabled="draftMemberId === (planStore.selectedMemberId ?? null)" @click="confirmSelection">
            {{ $t("ui.switcher.confirmSelection") }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
