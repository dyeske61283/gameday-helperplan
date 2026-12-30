<script setup lang="ts">
import type { DutyScope } from "~/utils/helper-assignment";
import type { Role } from "~/utils/plan-types";

const props = defineProps<{
  open: boolean;
  title: string;
  scope: DutyScope;
  roles: Role[];
  roleId: string;
  error?: string;
}>();
const emit = defineEmits<{
  "update:open": [open: boolean];
  "update:roleId": [roleId: string];
  "submit": [];
}>();
const selectedRoleId = computed({
  get: () => props.roleId,
  set: value => emit("update:roleId", value),
});
</script>

<template>
  <UModal :open="props.open" :title="props.title" @update:open="emit('update:open', $event)">
    <template #body>
      <form class="space-y-3" @submit.prevent="emit('submit')">
        <p v-if="!props.roles.length" class="text-sm text-on-surface-variant">
          {{ $t(props.scope === "gameday" ? "ui.duties.noGamedayRoles" : "ui.duties.noMatchRoles") }}
        </p>
        <label v-else class="block space-y-1 text-sm font-medium">
          <span>{{ $t("ui.duties.role") }}</span>
          <select v-model="selectedRoleId" class="w-full rounded-lg border bg-surface-container-lowest p-2 text-sm text-on-surface" required>
            <option value="" disabled>
              {{ $t("ui.duties.chooseRole") }}
            </option>
            <option v-for="role in props.roles" :key="role.id" :value="role.id">
              {{ role.name }}
            </option>
          </select>
        </label>
        <p v-if="props.error" role="alert" class="text-sm text-error-text">
          {{ props.error }}
        </p>
        <div class="flex justify-end gap-2">
          <UButton type="button" variant="outline" color="neutral" @click="emit('update:open', false)">
            {{ $t("ui.common.cancel") }}
          </UButton>
          <UButton type="submit" :disabled="!props.roleId">
            {{ $t("ui.common.saveChanges") }}
          </UButton>
        </div>
      </form>
    </template>
  </UModal>
</template>
