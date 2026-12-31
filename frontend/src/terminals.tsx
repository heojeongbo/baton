import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Columns2, MessageSquare, SquareTerminal, X, Plus } from "lucide-react";
import { api, errorText, type TerminalInfo, type TerminalKind } from "./bridge";
import { useCatalog } from "./catalog";
import { Modal } from "./ui";
import type { Project } from "./types";
import "./terminals.css";
const Console = lazy(() => import("./console"));

type Selection = {
  active: string;
  peer?: { id: string; side: "left" | "right" };
};
type Sessions = {
  items: TerminalInfo[];
  views: Record<string, Selection>;
};

function selectTab(previous: Selection | undefined, active: string): Selection {
  if (previous?.peer?.id !== active) return { ...previous, active };
  // Changing the focused pane must not move either renderer.
  return {
    active,
    peer: {
      id: previous.active,
      side: previous.peer.side === "left" ? "right" : "left",
    },
  };
}

function reconcileSessions(prev: Sessions, items: TerminalInfo[]): Sessions {
  const views: Sessions["views"] = {};
  for (const [project, selection] of Object.entries(prev.views)) {
    const tabs = items.filter((t) => t.project === project);
    if (!tabs.length) continue;
    const { active, peer } = selection;
    const other = tabs.find((t) => t.id === peer?.id);
    if (tabs.some((t) => t.id === active)) {
      views[project] = peer && !other ? { active } : selection;
      continue;
    }
    // Prefer the surviving pane, then the tab at the closed tab's position.
    const index = prev.items
      .filter((t) => t.project === project)
      .findIndex((t) => t.id === active);
    const next = other ?? tabs[index] ?? tabs.at(-1);
    if (next) views[project] = { active: next.id };
  }
  return { items, views };
}

export function useTerminals(pid: string) {
  const [{ items, views }, setSessions] = useState<Sessions>({
    items: [],
    views: {},
  });
  const [shown, show] = useState(false);
  const [listError, setListError] = useState("");
  const [failure, fail] = useState<{ project: string; message: string }>();
  const error = failure?.project === pid ? failure.message : listError;
  const ticket = useRef(0);
  const rendered = useRef(new Map<string, number>()).current;
  const reload = useCallback(() => {
    const next = ++ticket.current;
    api()
      .Terminals()
      .then((value) => {
        if (next !== ticket.current) return;
        setListError("");
        const items = value ?? [];
        for (const id of rendered.keys()) {
          if (!items.some((t) => t.id === id)) rendered.delete(id);
        }
        setSessions((prev) => reconcileSessions(prev, items));
      })
      .catch((e) => {
        if (next === ticket.current) setListError(errorText(e));
      });
  }, [rendered]);
  useEffect(() => {
    reload();
    const off = window.runtime?.EventsOn("baton:terminals", reload);
    return () => {
      ticket.current++;
      off?.();
    };
  }, [reload]);
  const tabs = items.filter((t) => t.project === pid);
  const selection = views[pid];
  const current = tabs.find((t) => t.id === selection?.active) ?? tabs.at(-1);
  const second = tabs.find(
    (t) => t !== current && t.id === selection?.peer?.id,
  );
  const panes =
    selection?.peer?.side === "left" ? [second, current] : [current, second];
  function pick(id: string, project = pid) {
    setSessions((prev) => ({
      ...prev,
      views: { ...prev.views, [project]: selectTab(prev.views[project], id) },
    }));
  }
  function toggleSplit() {
    if (!current) return;
    const other = tabs.filter((t) => t !== current).at(-1);
    const view: Selection = { active: current.id };
    if (!second && other) view.peer = { id: other.id, side: "right" };
    setSessions((prev) => ({ ...prev, views: { ...prev.views, [pid]: view } }));
  }
  const [opening, setOpening] = useState<string[]>([]);
  const launching = opening.includes(pid);
  async function launch(kind: TerminalKind) {
    if (launching) return;
    fail((prev) => (prev?.project === pid ? undefined : prev));
    setOpening((prev) => [...prev, pid]);
    try {
      const info = await api().OpenTerminal(pid, kind, 90, 25);
      setSessions((prev) => {
        // The bridge may announce the tab before OpenTerminal resolves.
        const view = prev.views[pid];
        if (view !== selection) return prev;
        return {
          items: prev.items.some((t) => t.id === info.id)
            ? prev.items
            : [...prev.items, info],
          views: { ...prev.views, [pid]: selectTab(view, info.id) },
        };
      });
      reload();
    } catch (e) {
      fail({ project: pid, message: errorText(e) });
    } finally {
      setOpening((prev) => prev.filter((id) => id !== pid));
    }
  }
  async function close(id: string) {
    fail((prev) => (prev?.project === pid ? undefined : prev));
    try {
      await api().CloseTerminal(id);
      reload();
    } catch (e) {
      fail({ project: pid, message: errorText(e) });
    }
  }
  return {
    items,
    rendered,
    tabs,
    shown,
    show,
    current,
    second,
    panes,
    toggleSplit,
    pick,
    error,
    launch,
    launching,
    close,
    reload,
  };
}

export function TerminalDock({
  project,
  control,
}: {
  project: Project;
  control: ReturnType<typeof useTerminals>;
}) {
  const { info } = useCatalog();
  const kinds: Record<string, string> = { shell: "셸" };
  for (const [id, provider] of Object.entries(info)) {
    if (provider.interactive) kinds[id] = provider.name;
    if (provider.chrome) kinds[id + "-chrome"] = provider.name + " · Chrome";
  }
  const { tabs, show, current, pick, error, launch, launching, close, reload } =
    control;
  const [confirm, setConfirm] = useState<TerminalInfo>();
  const { second, panes, toggleSplit } = control;
  const activeTab = useRef<HTMLSpanElement>(null);
  const [focusRequest, requestFocus] = useState(0);
  useLayoutEffect(() => {
    activeTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current?.id]);
  const active = tabs.filter((t) => !t.exited).length;
  const agents = tabs.filter((t) => !t.exited && t.kind !== "shell").length;
  const label = (t: TerminalInfo) =>
    kinds[t.kind] + " " + (tabs.indexOf(t) + 1);
  return (
    <section className="termDock" aria-label="프로젝트 터미널">
      <div className="termTools">
        <button onClick={() => show(false)}>
          <MessageSquare size={15} />
          대화로
        </button>
        <div className="grow" />
        {Object.keys(kinds)
          .filter((key) => !key.endsWith("-chrome"))
          .map((kind) => (
            <button
              key={kind}
              disabled={launching}
              aria-label={kinds[kind] + " 새 탭"}
              title={kinds[kind] + " 새 탭"}
              onClick={() => void launch(kind)}
            >
              <Plus size={14} />
              {kinds[kind]}
            </button>
          ))}
        <button
          className="icon"
          title="분할 보기"
          aria-label="분할 보기"
          aria-pressed={!!second}
          disabled={tabs.length < 2}
          onClick={() => {
            toggleSplit();
            requestFocus((n) => n + 1);
          }}
        >
          <Columns2 size={16} />
        </button>
      </div>
      {tabs.length > 0 && (
        <div className="termStrip" role="group" aria-label="터미널 탭">
          {tabs.map((t) => (
            <span
              className={
                t === current ? "current" : t === second ? "secondary" : ""
              }
              key={t.id}
              ref={t === current ? activeTab : undefined}
            >
              <button
                aria-pressed={t === current}
                title={project.path}
                onClick={() => {
                  pick(t.id);
                  requestFocus((n) => n + 1);
                }}
              >
                <i className={t.exited ? "off" : ""} />
                {label(t)}
                {t.exited ? " · 종료됨" : ""}
              </button>
              <button
                className="mini icon"
                aria-label={label(t) + " 닫기"}
                onClick={() => (t.exited ? void close(t.id) : setConfirm(t))}
              >
                <X size={14} />
              </button>
            </span>
          ))}
        </div>
      )}
      {error && (
        <div className="warning" role="alert">
          {error}
        </div>
      )}
      {current ? (
        <div className="termPanes">
          {panes.map(
            (t) =>
              t && (
                <div
                  className="termColumn"
                  data-active={t === current}
                  key={t.id}
                  role="group"
                  aria-label={label(t)}
                  onFocus={(event) => {
                    const input = event.target;
                    if (
                      t === current ||
                      !(input instanceof HTMLTextAreaElement)
                    )
                      return;
                    // A closing dialog may briefly restore focus to the old pane.
                    queueMicrotask(() => {
                      if (input.isConnected && document.activeElement === input)
                        pick(t.id);
                    });
                  }}
                >
                  {second && <small>{label(t)}</small>}
                  <Suspense fallback={<small>터미널 준비 중…</small>}>
                    <Console
                      rendered={control.rendered}
                      id={t.id}
                      focusRequest={t === current ? focusRequest : undefined}
                      onExit={reload}
                    />
                  </Suspense>
                </div>
              ),
          )}
        </div>
      ) : (
        <div className="termEmpty">
          <SquareTerminal size={34} />
          <strong>{project.name}에서 시작하기</strong>
          <p>
            위에서 셸이나 에이전트를 선택하세요. 대화로 돌아가도 탭은 계속
            실행됩니다.
          </p>
          <p>
            직접 실행한 CLI에는 워크플로의 승인 단계가 적용되지 않습니다. 같은
            파일을 동시에 수정하려면 별도 작업 트리를 사용하세요.
          </p>
        </div>
      )}
      <div className="termFoot">
        <span title={project.path}>{project.path}</span>
        <small>
          실행 {active} · 에이전트 {agents}
        </small>
      </div>
      {confirm && (
        <Modal title="터미널 닫기" close={() => setConfirm(undefined)}>
          <div className="modalBody">
            <p>
              이 탭에서 실행 중인 {kinds[confirm.kind]} 프로세스와 작업이
              중단됩니다.
            </p>
            <div className="buttons">
              <button onClick={() => setConfirm(undefined)}>취소</button>
              <button
                className="danger"
                onClick={() => {
                  void close(confirm.id);
                  setConfirm(undefined);
                }}
              >
                종료하고 닫기
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
