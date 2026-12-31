import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Folder, MessageCircle, SquareTerminal } from "lucide-react";
import { api, errorText, type TerminalInfo } from "./bridge";
import { Modal } from "./ui";
import { scrollEdges } from "./scroll-edges";
import type { State } from "./types";

type Target = {
  project: string;
  thread: string;
  index?: number;
  terminal?: string;
};
type Result = { key: string; title: string; detail: string; target: Target };

export function QuickOpen({
  state,
  terminals,
  open,
  close,
}: {
  state: State;
  terminals: TerminalInfo[];
  open: (target: Target) => void;
  close: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, select] = useState("");
  const [history, setHistory] = useState<{
    query: string;
    hits: Map<string, number>;
    error?: string;
  }>();
  const term = query.trim().toLowerCase();
  const restore = useRef(true);
  function choose(target: Target) {
    restore.current = false;
    open(target);
  }
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!term) return;
    let active = true;
    const timer = setTimeout(() => {
      api()
        .Search(term)
        .then((rows) => {
          if (active)
            setHistory({
              query: term,
              hits: new Map(rows.map((row) => [row.id, row.index])),
            });
        })
        .catch((err) => {
          if (active)
            setHistory({ query: term, hits: new Map(), error: errorText(err) });
        });
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [term]);
  const result = term && history?.query === term ? history : undefined;
  const matches = (...values: string[]) =>
    values.some((value) => value.toLowerCase().includes(term));
  const projects = new Map(state.projects.map((p) => [p.id, p]));
  const rows: Result[] = [];
  for (const t of [...state.threads].sort((a, b) => b.updated - a.updated)) {
    const p = projects.get(t.project);
    if (!p) continue;
    const index = result?.hits.get(t.id);
    if (index === undefined && !matches(t.title, p.name)) continue;
    rows.push({
      key: "chat/" + t.id,
      title: t.title,
      detail: p.name + (index === undefined ? "" : " · 본문 " + (index + 1)),
      target: { project: t.project, thread: t.id, index },
    });
  }
  const serial = new Map<string, number>();
  for (const tab of terminals) {
    const p = projects.get(tab.project);
    if (!p) continue;
    const n = (serial.get(p.id) ?? 0) + 1;
    serial.set(p.id, n);
    const name =
      tab.kind === "shell"
        ? "셸"
        : (state.catalog[tab.kind.replace(/-chrome$/, "")]?.name ?? tab.kind) +
          (tab.kind.endsWith("-chrome") ? " · Chrome" : "");
    const title = name + " " + n + (tab.exited ? " · 종료됨" : "");
    if (matches(title, p.name, tab.kind, "터미널"))
      rows.push({
        key: "term/" + tab.id,
        title,
        detail: p.name + " · 터미널",
        target: { project: p.id, thread: "", terminal: tab.id },
      });
  }
  for (const p of projects.values()) {
    if (matches(p.name, p.branch, p.path))
      rows.push({
        key: "project/" + p.id,
        title: p.name,
        detail: p.branch || p.path,
        target: { project: p.id, thread: "" },
      });
  }
  const current = rows.findIndex((r) => r.key === selected);
  const active = rows[Math.max(0, current)];
  useLayoutEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [active?.key, current]);
  return (
    <Modal title="대화 검색" close={close} restoreFocus={restore}>
      <div className="modalBody quickOpen">
        <input
          autoFocus
          className="search"
          role="combobox"
          aria-label="대화, 프로젝트, 터미널 검색"
          aria-controls="jump-results"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-activedescendant={active ? "jump-" + active.key : undefined}
          placeholder="프로젝트 또는 대화 내용 검색"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            select("");
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || !active)
              return;
            if (e.key === "Enter") {
              e.preventDefault();
              choose(active.target);
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const n =
                (Math.max(0, current) +
                  (e.key === "ArrowDown" ? 1 : -1) +
                  rows.length) %
                rows.length;
              select(rows[n].key);
            }
          }}
        />
        <div ref={scrollEdges} className="quickResults">
          <div
            ref={list}
            role="listbox"
            id="jump-results"
            aria-label="검색 결과"
          >
            {rows.map((row) => {
              const Icon = row.target.terminal
                ? SquareTerminal
                : row.target.thread
                  ? MessageCircle
                  : Folder;
              return (
                <button
                  id={"jump-" + row.key}
                  className="result"
                  key={row.key}
                  role="option"
                  tabIndex={-1}
                  aria-selected={row === active}
                  title={row.title + " · " + row.detail}
                  onClick={() => choose(row.target)}
                >
                  <Icon size={16} />
                  <span>{row.title}</span>
                  <small>{row.detail}</small>
                </button>
              );
            })}
          </div>
        </div>
        <div className="searchHint" role="status">
          {result?.error
            ? "대화 본문 검색 실패 · " + result.error
            : term && !result
              ? "본문 검색 중…"
              : rows.length
                ? "↑ ↓ 선택　↵ 열기　·　대화, 프로젝트, 터미널"
                : "일치하는 결과가 없습니다."}
        </div>
      </div>
    </Modal>
  );
}
