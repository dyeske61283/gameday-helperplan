<script setup lang="ts">
const { locale, setLocale, locales, t } = useI18n();
const colorMode = useColorMode();

const menuItems = computed(() => [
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
  <UDropdownMenu :items="menuItems" :content="{ align: 'end' }">
    <UButton
      icon="i-lucide-sliders-horizontal"
      color="neutral"
      variant="ghost"
      :aria-label="$t('ui.preferences.menu')"
      class="rounded-full"
    />
  </UDropdownMenu>
</template>
