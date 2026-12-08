<template>
  <footer class="border-t border-neutral-200 dark:border-neutral-800">
    <div class="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4 py-4 text-xs text-on-surface-muted">
      <NuxtLink to="/guide" class="hover:text-primary">
        {{ $t("nav.guide") }}
      </NuxtLink>
      <NuxtLink to="/support" class="hover:text-primary">
        {{ $t("footer.support") }}
      </NuxtLink>
      <NuxtLink to="/imprint" class="hover:text-primary">
        {{ $t("footer.imprint") }}
      </NuxtLink>
      <NuxtLink to="/privacy" class="hover:text-primary">
        {{ $t("footer.privacy") }}
      </NuxtLink>
      <span class="w-full text-center sm:w-auto">
        {{ $t("footer.rights") }}
      </span>
    </div>
  </footer>
</template>
