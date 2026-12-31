// Callback refs work for nested scroll surfaces and release observers on unmount.
export function scrollEdges(
  element: HTMLElement | null,
): (() => void) | undefined {
  if (!element) return;
  const node = element;
  function measure() {
    const extra = node.scrollHeight - node.clientHeight;
    const above = node.scrollTop > 1;
    const below = extra - node.scrollTop > 1;
    const next = [above ? "top" : "", below ? "bottom" : ""].join(" ").trim();
    if (node.dataset.edges !== next) node.dataset.edges = next;
  }
  const resize = new ResizeObserver(measure);
  function watch() {
    resize.disconnect();
    resize.observe(node);
    for (const child of node.children) resize.observe(child);
    measure();
  }
  const mutations = new MutationObserver(watch);
  mutations.observe(node, { childList: true });
  node.addEventListener("scroll", measure, { passive: true });
  node.addEventListener("input", measure);
  watch();
  return () => {
    resize.disconnect();
    mutations.disconnect();
    node.removeEventListener("scroll", measure);
    node.removeEventListener("input", measure);
  };
}
