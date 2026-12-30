<script setup lang="ts">
import type { DutyRef, DutyScope } from "~/utils/helper-assignment";
import type { Slot } from "~/utils/plan-types";
import { isDutyOccupied } from "~/utils/plan-entities";

const props = defineProps<{
  scope: DutyScope;
  parentId: string;
  duty: Slot;
  roleName: string;
  context: string;
  /** Position among same-role duties on this parent, 1-based, so duplicate roles stay distinguishable. */
  occurrence: { index: number; total: number };
}>();
const emit = defineEmits<{ edit: [duty: DutyRef]; remove: [duty: DutyRef] }>();

const editLabelKey = computed(() => props.occurrence.total > 1 ? "ui.duties.editDutyLabelOccurrence" : "ui.duties.editDutyLabel");
const removeLabelKey = computed(() => props.occurrence.total > 1 ? "ui.duties.removeDutyLabelOccurrence" : "ui.duties.removeDutyLabel");
const labelParams = computed(() => ({
  role: props.roleName,
  context: props.context,
  index: props.occurrence.index,
  total: props.occurrence.total,
}));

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
      :aria-label="$t(editLabelKey, labelParams)"
      :disabled="isDutyOccupied(props.duty)"
      @click="edit"
    />
    <UButton
      icon="i-lucide-trash"
      size="sm"
      variant="ghost"
      color="error"
      :aria-label="$t(removeLabelKey, labelParams)"
      :disabled="isDutyOccupied(props.duty)"
      @click="remove"
    />
  </div>
</template>
