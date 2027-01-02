import { nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { consumeHistoryNavigation, trackRouterHistory } from "~/utils/navigation-entry";

type InitialMatchScrollOptions = {
  ready: () => boolean;
  targetDate: () => string | null;
  findElement: (date: string) => Element | null;
  enabled?: () => boolean;
};

const SCROLL_KEYS = new Set([" ", "Spacebar", "ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End"]);

export function useInitialMatchScroll(options: InitialMatchScrollOptions) {
  const router = useRouter();
  trackRouterHistory(router);
  const mounted = ref(false);
  let handled = false;
  let userScrollIntent = false;
  let trackingScrollIntent = false;

  function markScrollIntent() {
    userScrollIntent = true;
  }

  function handleKeydown(event: KeyboardEvent) {
    if (SCROLL_KEYS.has(event.key))
      userScrollIntent = true;
  }

  function startTrackingScrollIntent() {
    if (trackingScrollIntent || typeof window === "undefined")
      return;
    trackingScrollIntent = true;
    window.addEventListener("wheel", markScrollIntent, { passive: true });
    window.addEventListener("touchmove", markScrollIntent, { passive: true });
    window.addEventListener("scroll", markScrollIntent, { passive: true });
    window.addEventListener("keydown", handleKeydown);
  }

  function stopTrackingScrollIntent() {
    if (!trackingScrollIntent || typeof window === "undefined")
      return;
    trackingScrollIntent = false;
    window.removeEventListener("wheel", markScrollIntent);
    window.removeEventListener("touchmove", markScrollIntent);
    window.removeEventListener("scroll", markScrollIntent);
    window.removeEventListener("keydown", handleKeydown);
  }

  onMounted(() => {
    startTrackingScrollIntent();
    mounted.value = true;
  });

  onUnmounted(stopTrackingScrollIntent);

  async function attemptScroll() {
    if (handled || !mounted.value || !options.ready())
      return;
    handled = true;
    stopTrackingScrollIntent();
    const fromHistory = consumeHistoryNavigation(router);
    if (fromHistory || userScrollIntent || (options.enabled && !options.enabled()))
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
