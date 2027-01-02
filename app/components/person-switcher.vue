<script setup lang="ts">
import { copyToClipboard } from "~/utils/clipboard";
import { createShareLink } from "~/utils/plan-links";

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
const shareUrl = computed(() => planId.value && planStore.key ? createShareLink(planId.value, planStore.key) : "");

const isChooserOpen = ref(false);

function openChooser() {
  isChooserOpen.value = true;
}

function confirmSelection(memberId: string | null) {
  planStore.selectedMemberId = memberId;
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
        :aria-label="$t('ui.preferences.avatarMenu', { initials: avatarText })"
        class="size-9 justify-center rounded-full p-0 font-bold"
      >
        <span>{{ avatarText }}</span>
      </UButton>
    </UDropdownMenu>

    <PersonChooser v-model:open="isChooserOpen" @confirm="confirmSelection" />
  </div>
</template>
