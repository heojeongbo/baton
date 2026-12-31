import { useLayoutEffect, useRef, type RefObject } from "react";
import { scrollEdges } from "./scroll-edges";

export type Bookmark = { index: number; offset: number };
export type Bookmarks = Map<string, Bookmark>;

// Track the first visible row, so prepending history and delayed Markdown
// layout can move preceding rows without shifting the reader's position.
function visibleRow(node: HTMLElement): Bookmark | undefined {
  const top = node.getBoundingClientRect().top;
  const rows = node.querySelectorAll<HTMLElement>("[data-message]");
  let lo = 0,
    hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].getBoundingClientRect().bottom <= top) lo = mid + 1;
    else hi = mid;
  }
  const row = rows[lo];
  if (row)
    return {
      index: Number(row.dataset.message),
      offset: row.getBoundingClientRect().top - top,
    };
}

export function useReading(id: string, bookmarks: RefObject<Bookmarks>) {
  const list = useRef<HTMLDivElement>(null);
  const point = useRef<Bookmark | undefined>(undefined);
  const animation = useRef(0);
  // A scroll event can arrive a frame after a programmatic adjustment, by
  // which time Markdown or the composer may have changed the layout again.
  const written = useRef<number | undefined>(undefined);
  function move(node: HTMLElement, top: number) {
    node.scrollTop = top;
    written.current = node.scrollTop;
  }
  function cancel() {
    cancelAnimationFrame(animation.current);
    animation.current = 0;
  }
  function track() {
    const node = list.current;
    if (!node || animation.current) return;
    if (node.scrollTop === written.current) return;
    written.current = undefined;
    point.current =
      node.scrollHeight - node.scrollTop - node.clientHeight <= 4
        ? undefined
        : visibleRow(node);
  }
  function align() {
    const node = list.current;
    if (!node || animation.current) return;
    const mark = point.current;
    if (!mark) {
      move(node, node.scrollHeight);
      return;
    }
    const row = node.querySelector<HTMLElement>(
      `[data-message="${mark.index}"]`,
    );
    if (row) {
      const delta =
        row.getBoundingClientRect().top -
        node.getBoundingClientRect().top -
        mark.offset;
      if (Math.abs(delta) >= 1) move(node, node.scrollTop + delta);
    }
  }
  function latest(smooth = false) {
    const node = list.current;
    if (!node) return;
    cancel();
    point.current = undefined;
    if (
      document.hidden ||
      !smooth ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      align();
      return;
    }
    const from = node.scrollTop,
      start = performance.now();
    function tick(now: number) {
      if (!node) return;
      const progress = Math.min(1, Math.max(0, now - start) / 280);
      move(
        node,
        from +
          (node.scrollHeight - node.clientHeight - from) *
            (1 - (1 - progress) ** 3),
      );
      animation.current = progress < 1 ? requestAnimationFrame(tick) : 0;
    }
    animation.current = requestAnimationFrame(tick);
  }
  useLayoutEffect(() => {
    const node = list.current;
    if (!node) return;
    const saved = bookmarks.current;
    point.current = saved.get(id);
    align();
    const edges = scrollEdges(node);
    const observer = new ResizeObserver(align);
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    function interrupt() {
      if (animation.current) {
        cancel();
        written.current = undefined;
        track();
      }
    }
    // WebKit suspends animation frames for an occluded window.
    function settle() {
      if (document.hidden && animation.current) latest();
    }
    document.addEventListener("visibilitychange", settle);
    node.addEventListener("scroll", track, { passive: true });
    node.addEventListener("wheel", interrupt, { passive: true });
    node.addEventListener("touchstart", interrupt, { passive: true });
    node.addEventListener("pointerdown", interrupt);
    node.addEventListener("keydown", interrupt);
    return () => {
      cancel();
      saved.delete(id);
      if (point.current) saved.set(id, point.current);
      if (saved.size > 40) saved.delete(saved.keys().next().value!);
      edges?.();
      observer.disconnect();
      document.removeEventListener("visibilitychange", settle);
      node.removeEventListener("scroll", track);
      node.removeEventListener("wheel", interrupt);
      node.removeEventListener("touchstart", interrupt);
      node.removeEventListener("pointerdown", interrupt);
      node.removeEventListener("keydown", interrupt);
    };
  }, [id, bookmarks]);
  return { list, point, align, latest, cancel };
}
