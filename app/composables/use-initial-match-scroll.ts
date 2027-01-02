import { nextTick, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { consumeHistoryNavigation, trackRouterHistory } from "~/utils/navigation-entry";

type InitialMatchScrollOptions = {
  ready: () => boolean;
  targetDate: () => string | null;
  findElement: (date: string) => Element | null;
  enabled?: () => boolean;
};

export function useInitialMatchScroll(options: InitialMatchScrollOptions) {
  const router = useRouter();
  trackRouterHistory(router);
  const mounted = ref(false);
  let handled = false;

  onMounted(() => {
    mounted.value = true;
  });

  async function attemptScroll() {
    if (handled || !mounted.value || !options.ready())
      return;
    handled = true;
    const fromHistory = consumeHistoryNavigation(router);
    if (fromHistory || (options.enabled && !options.enabled()))
      return;
    const date = options.targetDate();
    if (!date)
      return;
    await nextTick();
    const element = options.findElement(date);
    if (!element)
      return;
    const reducedMotion = typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "start",
    });
  }

  watch(
    [() => options.ready(), mounted],
    () => {
      void attemptScroll();
    },
    { immediate: true, flush: "post" },
  );
}
