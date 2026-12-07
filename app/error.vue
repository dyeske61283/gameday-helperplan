<script setup lang="ts">
import type { NuxtError } from "#app";

const props = defineProps<{ error: NuxtError }>();

const isNotFound = computed(() => props.error.statusCode === 404);
</script>

<template>
  <UApp>
    <div class="min-h-screen flex flex-col items-center justify-center gap-4 bg-surface p-6 text-center">
      <h1 class="text-3xl font-bold text-on-surface">
        {{ isNotFound ? $t("ui.error.notFound") : $t("ui.error.generic") }}
      </h1>
      <p class="max-w-md text-on-surface-muted">
        {{ isNotFound ? $t("ui.error.notFoundDescription") : error.statusMessage }}
      </p>
      <UButton @click="clearError({ redirect: '/' })">
        {{ $t("common.back_to_home") }}
      </UButton>
    </div>
  </UApp>
</template>
