<script setup lang="ts">
import type { DutyRef, DutyScope } from "~/utils/helper-assignment";
import type { Slot } from "~/utils/plan-types";
import { isDutyOccupied } from "~/utils/plan-entities";

const props = defineProps<{ scope: DutyScope; parentId: string; duty: Slot }>();
const emit = defineEmits<{ edit: [duty: DutyRef]; remove: [duty: DutyRef] }>();

function edit() {
  emit("edit", { scope: props.scope, parentId: props.parentId, dutyId: props.duty.id });
}

function remove() {
  emit("remove", { scope: props.scope, parentId: props.parentId, dutyId: props.duty.id });
}
</script>

<template>
  <div role="group" :aria-label="$t('ui.duties.dutyActions')" class="flex shrink-0 gap-1">
    <UButton
      icon="i-lucide-pencil"
      size="sm"
      variant="ghost"
      color="neutral"
      :aria-label="$t('ui.duties.editDuty')"
      :disabled="isDutyOccupied(props.duty)"
      @click="edit"
    />
    <UButton
      icon="i-lucide-trash"
      size="sm"
      variant="ghost"
      color="error"
      :aria-label="$t('ui.duties.removeDuty')"
      :disabled="isDutyOccupied(props.duty)"
      @click="remove"
    />
  </div>
</template>
