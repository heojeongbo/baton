import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useRef,
  useCallback,
  type ReactNode,
} from "react";
import {
  Type,
  Puzzle,
  PanelLeft,
  BookOpen,
  SquareTerminal,
  Folder,
  FolderPlus,
  SquarePen,
  Search,
  Settings2,
  GitBranch,
  PanelsTopLeft,
  GitCompareArrows,
  ChevronDown,
  ChevronRight,
  Activity as Pulse,
  ArrowUp,
  ArrowDown,
  Square,
  Pause,
  Play,
  MessageCircle,
  ClipboardList,
  CodeXml,
  ScanSearch,
  Trash2,
  Check,
  FolderOpen,
  SlidersHorizontal,
  RefreshCw,
  X,
} from "lucide-react";
import type { State, Project, Thread, Settings, Workflow } from "./types";
import { api, snapshot, errorText, busy } from "./bridge";
import { Worktree, Overview } from "./workspace";
import { useAppearance } from "./appearance";
import { CatalogRoot, UsageButton, UsageModal } from "./catalog";
import { Feed } from "./feed";
import { Modal, StatusIcon } from "./ui";
import { Inspector, type Panel } from "./inspector";
import { scrollEdges } from "./scroll-edges";
import { ProjectGroups } from "./groups";
import { TerminalDock, useTerminals } from "./terminals";
import "./reader.css";
const Plugins = lazy(() => import("./plugins"));
const Documents = lazy(() => import("./documents"));
const ConfigEditor = lazy(() =>
  import("./settings").then((m) => ({ default: m.ConfigEditor })),
);

type View = { project: string; thread: string };
const localActions = new Map([
  ["/terminal", "터미널 열기"],
  ["/docs", "프로젝트 문서 열기"],
  ["/usage", "사용량과 한도 열기"],
  ["/plugins", "플러그인과 Chrome 열기"],
  ["/status", "실행 현황 열기"],
  ["/settings", "설정 열기"],
  ["/font", "글꼴과 크기 열기"],
  ["/help", "사용 방법 열기"],
]);
const empty: View = { project: "", thread: "" };
const icon = "/puppy.png";
const newKey = (v: View) => v.project + "/" + v.thread;
function initialView(): View {
  try {
    return JSON.parse(localStorage.getItem("baton-view") || "null") || empty;
  } catch {
    return empty;
  }
}
const presets = [
  { icon: CodeXml, label: "개발", id: "build", text: "" },
  { icon: ClipboardList, label: "계획만", id: "plan", text: "" },
  {
    icon: ScanSearch,
    label: "리뷰만",
    id: "review",
    text: "현재 변경 사항을 리뷰해줘.",
  },
  { icon: MessageCircle, label: "질문", id: "chat", text: "" },
];
function sorted(list: Thread[]) {
  return [...list].sort((x, y) => y.updated - x.updated);
}
function SidebarProject({
  project,
  threads,
  view,
  go,
  remove,
  create,
}: {
  project: Project;
  threads: Thread[];
  view: View;
  go: (v: View) => void;
  remove: () => void;
  create: () => void;
}) {
  const [open, setOpen] = useState(true);
  const active = threads.filter((t) => busy(t.status));
  return (
    <div className="project">
      <div
        className={
          "projectRow " +
          (project.id === view.project && !view.thread ? "selected" : "")
        }
      >
        <button
          className="twisty"
          aria-label={open ? "접기" : "펼치기"}
          onClick={() => setOpen(!open)}
        >
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        <button
          className="pick"
          title={project.path}
          onClick={() => {
            go({ project: project.id, thread: "" });
            setOpen(true);
          }}
        >
          <Folder size={17} />
          <span>{project.name}</span>
          {active.length > 0 && (
            <small className="liveCount">{active.length}</small>
          )}
        </button>
        {project.branch && (
          <button
            className="icon mini reveal"
            title="작업 트리 만들기"
            aria-label={project.name + " 작업 트리 만들기"}
            onClick={create}
          >
            <GitBranch size={14} />
          </button>
        )}
        <button
          className="icon mini reveal"
          title="새 대화"
          aria-label={project.name + " 새 대화"}
          onClick={() => {
            setOpen(true);
            go({ project: project.id, thread: "" });
          }}
        >
          <SquarePen size={14} />
        </button>
        <button
          className="icon mini reveal"
          title="목록에서 제거"
          aria-label={project.name + " 제거"}
          onClick={remove}
        >
          <Trash2 size={14} />
        </button>
      </div>
      {open &&
        threads.map((t) => (
          <button
            key={t.id}
            className={"thread " + (t.id === view.thread ? "selected" : "")}
            onClick={() => go({ project: t.project, thread: t.id })}
            title={t.title}
          >
            <span>{t.title}</span>
            {(busy(t.status) ||
              t.status === "failed" ||
              t.status === "blocked") && (
              <StatusIcon status={t.status} size={14} />
            )}
          </button>
        ))}
    </div>
  );
}

export function App() {
  const appearance = useAppearance();
  const [state, setState] = useState<State>();
  const [view, setView] = useState(initialView);
  const selectedView = useRef(view);
  const editRevision = useRef(0);
  function selectView(next: View) {
    selectedView.current = next;
    setView(next);
  }
  const [side, setSide] = useState(true);
  const [panel, setPanel] = useState<Panel>();
  const [selectedRole, selectRole] = useState<string>();
  const [modal, setModal] = useState<
    | "search"
    | "settings"
    | "defaults"
    | "help"
    | "usage"
    | "documents"
    | "plugins"
  >();
  const [tree, setTree] = useState<Project>();
  const [remove, setRemove] = useState<Project>();
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState(new Set<string>());
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    setMatches(new Set());
    if (modal !== "search" || !query.trim()) {
      setSearching(false);
      return;
    }
    let current = true;
    setSearching(true);
    const timer = setTimeout(() => {
      api()
        .Search(query)
        .then((ids) => {
          if (current) setMatches(new Set(ids));
        })
        .catch((err) => {
          if (current) setError(errorText(err));
        })
        .finally(() => {
          if (current) setSearching(false);
        });
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [modal, query]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [defaults, setDefaults] = useState<Settings>();
  useEffect(() => {
    if (modal !== "settings") selectRole(undefined);
    if (modal !== "defaults") return;
    let active = true;
    api()
      .DefaultSettings()
      .then((d) => {
        if (active) setDefaults(d);
      })
      .catch((e) => {
        if (active) {
          setModal(undefined);
          setError(errorText(e));
        }
      });
    return () => {
      active = false;
      setDefaults(undefined);
    };
  }, [modal]);
  const [settings, setSettings] = useState<{ id: string; value: Settings }>();
  const [reload, setReload] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [menu, setMenu] = useState<"project" | "workflow">();
  const input = useRef<HTMLTextAreaElement>(null);
  const observeInput = useCallback((node: HTMLTextAreaElement | null) => {
    input.current = node;
    const disconnect = scrollEdges(node);
    return () => {
      disconnect?.();
      input.current = null;
    };
  }, []);
  const list = useRef<HTMLDivElement>(null);
  const observeFeed = useCallback((node: HTMLDivElement | null) => {
    list.current = node;
    const disconnect = scrollEdges(node);
    const resize = new ResizeObserver(() => {
      if (node && pinned.current) node.scrollTop = node.scrollHeight;
    });
    if (node?.firstElementChild) resize.observe(node.firstElementChild);
    return () => {
      resize.disconnect();
      disconnect?.();
      list.current = null;
    };
  }, []);
  const pinned = useRef(true);
  const sequence = useRef(0);
  const refresh = useCallback(
    async (selected = view.thread) => {
      const ticket = ++sequence.current;
      try {
        const s = await snapshot(selected);
        if (ticket === sequence.current) setState(s);
      } catch (e) {
        setError(errorText(e));
      }
    },
    [view.thread],
  );
  const project =
    state?.projects.find((p) => p.id === view.project) ?? state?.projects[0];
  const pid = project?.id ?? "";
  const terminals = useTerminals(pid);
  const terminalActive = terminals.shown && !!pid;
  const visiblePanel = terminalActive ? undefined : panel;
  const thread = state?.threads.find(
    (t) => t.id === view.thread && t.project === pid,
  );
  const key = newKey({ project: pid, thread: thread?.id ?? "" });
  const draft = drafts[key] || "";
  function setDraft(text: string) {
    editRevision.current++;
    setDrafts((prev) => ({ ...prev, [key]: text }));
  }
  function clearSentDraft() {
    setDrafts((prev) => (prev[key] === draft ? { ...prev, [key]: "" } : prev));
  }
  const config = settings?.id === pid ? settings?.value.config : undefined;
  const flows = Array.isArray(config?.workflows) ? config.workflows : [];
  const selection = choices[key] ?? thread?.workflow;
  const workflow =
    selection && (selection === "chat" || flows.some((w) => w.id === selection))
      ? selection
      : (flows[0]?.id ?? "build");
  const shortcuts = [
    ...presets.map((p) => ({
      ...p,
      text: flows.find((w) => w.id === p.id)?.shortcut || p.text,
    })),
    ...flows
      .filter((w) => w.shortcut && !presets.some((p) => p.id === w.id))
      .map((w) => ({
        icon: ClipboardList,
        label: w.name,
        id: w.id,
        text: w.shortcut || "",
      })),
  ];
  const chosen = flows.find((w) => w.id === workflow);
  const flowName = workflow === "chat" ? "질문" : (chosen?.name ?? "개발");
  const active = busy(thread?.status);
  const paused = thread?.status === "paused";
  const live = state?.threads.filter((t) => busy(t.status)) || [];
  const [overview, setOverview] = useState(false);

  useEffect(() => {
    let timeout: number | undefined;
    function request() {
      if (document.hidden) return;
      if (!timeout)
        timeout = window.setTimeout(() => {
          timeout = undefined;
          void refresh();
        }, 75);
    }
    void refresh();
    const off = window.runtime?.EventsOn("baton:changed", request);
    window.addEventListener("focus", request);
    document.addEventListener("visibilitychange", request);
    return () => {
      off?.();
      clearTimeout(timeout);
      window.removeEventListener("focus", request);
      document.removeEventListener("visibilitychange", request);
    };
  }, [refresh]);
  useEffect(() => {
    if (!pid) return;
    let stopped = false;
    api()
      .Settings(pid)
      .then((value) => {
        if (!stopped) setSettings({ id: pid, value });
      })
      .catch((e) => {
        if (!stopped) setError(errorText(e));
      });
    return () => {
      stopped = true;
    };
  }, [pid, reload]);
  useEffect(() => {
    if (!state) return;
    localStorage.setItem("baton-view", JSON.stringify(view));
  }, [view, state !== undefined]);
  useEffect(() => {
    const element = input.current;
    if (!element || terminalActive) return;
    const measure = () => {
      element.style.height = "auto";
      element.style.height = Math.min(172, element.scrollHeight) + "px";
    };
    measure();
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width !== element.clientWidth) {
        width = element.clientWidth;
        measure();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [draft, key, appearance.view.composer, terminalActive]);
  useEffect(() => {
    pinned.current = true;
    input.current?.focus();
  }, [key, terminalActive]);
  useEffect(() => {
    if (pinned.current)
      list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [thread?.messages.length, thread?.status, key]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (menu) {
          setMenu(undefined);
          return;
        }
        if (!document.querySelector("dialog[open]")) setPanel(undefined);
      }
      if (!e.metaKey || document.querySelector("dialog[open]")) return;
      if (pid && e.key.toLowerCase() === "o") {
        e.preventDefault();
        setModal("documents");
        return;
      }
      if (pid && e.key.toLowerCase() === "j") {
        e.preventDefault();
        terminals.show((v) => !v);
        return;
      }
      if (e.key.toLowerCase() === "u" && e.shiftKey) {
        e.preventDefault();
        setModal("usage");
        return;
      }
      if (e.key.toLowerCase() === "u") {
        e.preventDefault();
        setOverview(true);
      }
      if (e.key === "k") {
        e.preventDefault();
        setQuery("");
        setModal("search");
      }
      if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        go({ project: pid, thread: "" });
      }
      if (e.key === "b") {
        e.preventDefault();
        if (panel && matchMedia("(max-width:1040px)").matches) {
          setPanel(undefined);
          setSide(true);
        } else setSide((v) => !v);
      }
      if (e.key === ",") {
        e.preventDefault();
        setModal(pid ? "settings" : "defaults");
      }
    }
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, [pid, panel, menu]);
  useEffect(
    () =>
      window.runtime?.EventsOn("baton:open", (project, thread) => {
        if (document.querySelector("dialog[open]")) return;
        if (thread.startsWith("terminal/")) {
          go({ project, thread: "" });
          terminals.pick(thread.slice("terminal/".length), project);
          terminals.show(true);
        } else go({ project, thread });
      }),
    [],
  );
  function go(v: View) {
    terminals.show(false);
    selectView(v);
    setError("");
    setModal(undefined);
    setMenu(undefined);
    setOverview(false);
    setPanel(v.thread ? "activity" : undefined);
    input.current?.focus();
  }
  async function add() {
    try {
      setMenu(undefined);
      const id = await api().ChooseProject();
      if (!id) return;
      await refresh();
      if (!pid && draft) {
        setDrafts((prev) => ({ ...prev, [key]: "", [id + "/"]: draft }));
      }
      go({ project: id, thread: "" });
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function action(kind: string, text = "") {
    if (!thread || pending) return;
    setPending(true);
    setError("");
    try {
      await api().Control(thread.id, kind, text);
      if (text) clearSentDraft();
      await refresh(selectedView.current.thread);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPending(false);
    }
  }
  function pick(id: string) {
    editRevision.current++;
    setChoices((p) => ({ ...p, [key]: id }));
    setMenu(undefined);
    input.current?.focus();
  }
  function prepare(text: string, flow: string) {
    const next = { project: pid, thread: "" };
    const target = newKey(next);
    setDrafts((prev) => ({
      ...prev,
      [target]: [prev[target], text].filter(Boolean).join("\n\n"),
    }));
    setChoices((prev) => ({ ...prev, [target]: flow }));
    go(next);
  }
  async function send(intent: "message" | "approve" = "message") {
    const text = draft.trim();
    if (pending || thread?.status === "stopping") return;
    if (!text && intent !== "approve") return;
    if (text.startsWith("/")) {
      setError("");
      switch (text) {
        case "/docs":
        case "/terminal":
          if (!pid) {
            setError("먼저 프로젝트를 선택하세요.");
            return;
          }
          if (text === "/docs") setModal("documents");
          else terminals.show(true);
          break;
        case "/plugins":
          setModal("plugins");
          break;
        case "/usage":
          setModal("usage");
          break;
        case "/status":
          setOverview(true);
          break;
        case "/settings":
          setModal(pid ? "settings" : "defaults");
          break;
        case "/font":
          appearance.open();
          break;
        case "/help":
          setModal("help");
          break;
        default:
          setError(
            "알 수 없는 명령입니다. /help로 사용 가능한 명령을 확인하세요.",
          );
          return;
      }
      setDraft("");
      return;
    }
    if (!pid) {
      await add();
      return;
    }
    if (active) {
      await action(paused && intent === "approve" ? "resume" : "ask", draft);
      return;
    }
    if (!chosen && workflow !== "chat") {
      setModal("settings");
      return;
    }
    setPending(true);
    setError("");
    setMenu(undefined);
    try {
      const revision = editRevision.current;
      const id = await api().Start(pid, thread?.id || "", workflow, draft);
      clearSentDraft();
      // A slow launch must not take over a different chat or hide a new draft.
      const stillHere = () =>
        selectedView.current === view && editRevision.current === revision;
      await refresh(stillHere() ? id : selectedView.current.thread);
      if (!stillHere()) return;
      const next = { project: pid, thread: id };
      setChoices((p) => ({ ...p, [newKey(next)]: workflow }));
      pinned.current = true;
      selectView(next);
      if (workflow !== "chat") setPanel("activity");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPending(false);
    }
  }
  const toggle = (p: Panel) => {
    terminals.show(false);
    setPanel(visiblePanel === p ? undefined : p);
  };
  function flowButton(w: Pick<Workflow, "id" | "name" | "steps">) {
    return (
      <button key={w.id} onClick={() => pick(w.id)}>
        <span>
          <strong>{w.name}</strong>
          <small>
            {w.id === "chat"
              ? "읽기 전용 대화"
              : w.steps.map((s) => s.name).join(" → ")}
          </small>
        </span>
        {workflow === w.id && <Check size={16} />}
      </button>
    );
  }
  const current = thread?.activities.filter((a) => !a.parent).at(-1);
  const command = localActions.get(draft.trim());
  const slash = draft.trimStart().startsWith("/");
  const role = workflow === "chat" ? config?.chat : chosen?.steps?.[0]?.agent;
  const owner = role ? config?.agents?.[role] : undefined;
  const initialStep = chosen?.steps?.[0];
  const access =
    initialStep?.access === "write"
      ? initialStep.permission || "write"
      : "read";
  const modes = owner && state?.catalog?.[owner.provider]?.modes;
  const elevated =
    chosen &&
    [...chosen.steps, ...(chosen.repair ? [chosen.repair.step] : [])].some(
      (s) => s.permission === "yolo",
    );
  const yoloGate = paused && thread?.reason?.startsWith("YOLO ·");
  const roleSummary = owner
    ? [
        ...(chosen && chosen.steps.length > 1
          ? [chosen.steps[0].name + "부터 " + chosen.steps.length + "단계"]
          : []),
        ...(elevated ? ["YOLO 단계 포함 · 실행 전 승인"] : []),
        state?.catalog?.[owner.provider]?.name ?? owner.provider,
        owner.model || "기본 모델",
        owner.effort || "기본 강도",
        "자료 " +
          ((owner.skills?.length ?? 0) + (owner.context?.length ?? 0)) +
          "개",
        access === "yolo"
          ? "YOLO"
          : modes?.[access] || (access === "read" ? "읽기 전용" : "편집 허용"),
      ].join(" · ")
    : "";
  const sendLabel =
    command ??
    (slash
      ? "명령 확인"
      : paused
        ? yoloGate
          ? "YOLO 승인"
          : "승인하고 계속"
        : active
          ? "질문 보내기"
          : "보내기");
  const composer = (
    <div className="composeWrap">
      {thread?.reason && (
        <div ref={scrollEdges} className={"reason " + thread.status}>
          <StatusIcon status={thread.status} />
          {thread.reason}
        </div>
      )}
      {active && (
        <div className="controls">
          <span>
            <StatusIcon status={thread?.status ?? "running"} />
            {paused
              ? "질문하거나 승인하고 계속하세요"
              : thread?.pause_requested
                ? "현재 단계 후 대기"
                : (current?.name || "시작 중") +
                  " · " +
                  (current?.detail || "진행 중")}
          </span>
          {!paused && (
            <button
              onClick={() =>
                void action(thread?.pause_requested ? "unpause" : "pause")
              }
              disabled={pending}
            >
              {thread?.pause_requested ? (
                <Play size={14} />
              ) : (
                <Pause size={14} />
              )}{" "}
              {thread?.pause_requested ? "대기 해제" : "일시정지"}
            </button>
          )}
          {paused && !slash && (
            <button
              className="ask"
              disabled={!draft.trim() || pending}
              title="계속하기 전에 읽기 전용으로 질문합니다"
              onClick={() => void send()}
            >
              <MessageCircle size={14} />
              질문하기
            </button>
          )}
          <button onClick={() => void action("stop")} disabled={pending}>
            <Square size={12} fill="currentColor" />
            중지
          </button>
        </div>
      )}
      <div className="composer" onClick={() => input.current?.focus()}>
        <textarea
          ref={observeInput}
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label="메시지"
          placeholder={
            !pid
              ? "요청을 입력하거나 /help로 사용법을 확인하세요"
              : paused
                ? "Enter로 질문하거나 계속 버튼으로 승인하세요"
                : active
                  ? "진행 중인 작업에 대해 질문하세요"
                  : workflow === "chat"
                    ? "코드에 대해 질문하세요"
                    : "무엇이든 요청하세요"
          }
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229
            ) {
              e.preventDefault();
              void send();
            }
          }}
        />
        {slash ? (
          <div role="status" className="dispatchHint">
            {command ? command + " · 로컬 명령" : "알 수 없는 명령 · /help"} ·
            모델에 전송되지 않습니다
          </div>
        ) : (
          !!draft.trim() &&
          !active &&
          role &&
          roleSummary && (
            <button
              type="button"
              className="dispatchHint"
              title={roleSummary}
              aria-label={role + " 설정 열기 · " + roleSummary}
              onClick={(e) => {
                e.stopPropagation();
                selectRole(role);
                setModal("settings");
              }}
            >
              <Settings2 size={13} />
              <span>{roleSummary}</span>
              <ChevronRight size={13} />
            </button>
          )
        )}
        <div className="composeBar">
          <div className="anchor">
            <button
              className="choice contextChoice"
              aria-label="작업 프로젝트 선택"
              aria-expanded={menu === "project"}
              disabled={active}
              onClick={() =>
                setMenu(menu === "project" ? undefined : "project")
              }
              title={project?.path}
            >
              <FolderOpen size={17} />
              <span>{project?.name || "프로젝트 선택"}</span>
              <ChevronDown size={13} />
            </button>
            {menu === "project" && (
              <div ref={scrollEdges} className="menu">
                {state?.projects.map((p) => (
                  <button
                    key={p.id}
                    title={p.path}
                    onClick={() => go({ project: p.id, thread: "" })}
                  >
                    {p.name}
                    {p.id === pid && <Check size={15} />}
                  </button>
                ))}
                <button onClick={() => void add()}>
                  <FolderPlus size={16} />
                  프로젝트 추가
                </button>
              </div>
            )}
          </div>
          <div className="grow" />
          <div className="anchor">
            <button
              className="choice flowChoice"
              aria-expanded={menu === "workflow"}
              aria-label="워크플로 선택"
              onClick={() =>
                setMenu(menu === "workflow" ? undefined : "workflow")
              }
              disabled={active || !pid}
            >
              <SlidersHorizontal size={15} />
              <span>{flowName}</span>
              <ChevronDown size={13} />
            </button>
            {menu === "workflow" && (
              <div ref={scrollEdges} className="menu right">
                {flows.map(flowButton)}
                {flowButton({ id: "chat", name: "질문", steps: [] })}
                <hr />
                <button
                  onClick={() => {
                    setMenu(undefined);
                    setModal("settings");
                  }}
                >
                  <Settings2 size={16} />
                  워크플로 설정
                </button>
              </div>
            )}
          </div>
          <button
            className={"send " + (paused && !slash ? "resume" : "")}
            style={
              yoloGate && !slash
                ? { background: "var(--bad)", color: "#fff" }
                : undefined
            }
            aria-label={sendLabel}
            title={sendLabel}
            disabled={
              pending ||
              (!draft.trim() && !paused) ||
              thread?.status === "stopping"
            }
            onClick={() => void send(paused ? "approve" : "message")}
          >
            {paused && !slash ? (
              <>
                <Play fill="currentColor" size={13} />
                {yoloGate ? "YOLO 승인" : "계속"}
              </>
            ) : (
              <ArrowUp size={20} strokeWidth={2.6} />
            )}
          </button>
        </div>
      </div>
    </div>
  );

  let body: ReactNode;
  if (!state) body = <div className="empty">Baton을 시작하는 중…</div>;
  else if (!thread)
    body = (
      <div className="landing">
        <img className="puppy" src={icon} alt="Baton" />
        <h1>{pid ? "무엇을 만들까요?" : "어디에서 시작할까요?"}</h1>
        {composer}
        {!pid ? (
          <button className="primary introAdd" onClick={() => void add()}>
            <FolderPlus size={17} />
            프로젝트 추가
          </button>
        ) : (
          <div ref={scrollEdges} className="quick">
            {shortcuts
              .filter(
                (p) => p.id === "chat" || flows.some((w) => w.id === p.id),
              )
              .map(({ icon: Icon, label, id, text }) => (
                <button
                  key={id}
                  aria-pressed={id === workflow}
                  className={id === workflow ? "current" : ""}
                  onClick={() => {
                    pick(id);
                    if (draft === "" || shortcuts.some((p) => p.text === draft))
                      setDraft(text);
                  }}
                >
                  <Icon size={16} />
                  {label}
                </button>
              ))}
          </div>
        )}
      </div>
    );
  else
    body = (
      <>
        <div
          key={thread.id + "/" + (thread.older || 0)}
          className="messages"
          ref={observeFeed}
          onScroll={(e) => {
            const el = e.currentTarget;
            pinned.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 88;
          }}
        >
          <Feed
            key={thread.id + "/" + (thread.older || 0)}
            thread={thread}
            container={list}
            reportError={setError}
          />
        </div>
        <div className="dock">
          <button
            className="jump"
            aria-label="최신 메시지로 이동"
            onClick={() => {
              const feed = list.current;
              if (feed)
                feed.scrollTo({
                  top: feed.scrollHeight,
                  behavior: matchMedia("(prefers-reduced-motion: reduce)")
                    .matches
                    ? "instant"
                    : "smooth",
                });
            }}
          >
            <ArrowDown size={18} />
          </button>
          {composer}
          <small>
            {paused
              ? "Enter는 질문만 보냅니다. 추가 지시와 함께 승인하려면 계속을 누르세요."
              : active
                ? "질문을 보내면 현재 단계가 끝난 뒤 답하고 다음 단계를 기다립니다."
                : "Enter로 보내기 · Shift + Enter로 줄바꿈"}
          </small>
        </div>
      </>
    );
  return (
    <CatalogRoot catalog={state?.catalog}>
      <div
        className={
          "shell " +
          (side ? "" : "collapsed ") +
          (visiblePanel ? "withInspector" : "")
        }
      >
        {menu && <div className="dismiss" onClick={() => setMenu(undefined)} />}
        {side && (
          <aside className="sidebar">
            <div className="traffic drag">
              <button
                aria-label="사이드바 접기"
                className="icon"
                title="사이드바 접기  ⌘B"
                onClick={() => setSide(false)}
              >
                <PanelLeft />
              </button>
            </div>
            <nav>
              <button onClick={() => go({ project: pid, thread: "" })}>
                <SquarePen />새 대화<kbd>⌘N</kbd>
              </button>
              <button
                onClick={() => {
                  setModal("search");
                  setQuery("");
                }}
              >
                <Search />
                대화 검색<kbd>⌘K</kbd>
              </button>
              <button onClick={() => setOverview(true)}>
                <PanelsTopLeft />
                실행 현황
                {live.length > 0 && (
                  <small className="liveCount">{live.length}</small>
                )}
              </button>
            </nav>
            {state && (
              <ProjectGroups
                projects={state.projects}
                selected={pid}
                threads={state.threads}
                add={() => void add()}
                renderProject={(p) => (
                  <SidebarProject
                    key={p.id}
                    project={p}
                    view={{ project: pid, thread: thread?.id || "" }}
                    threads={sorted(
                      state.threads.filter((t) => t.project === p.id),
                    )}
                    go={go}
                    remove={() => setRemove(p)}
                    create={() => setTree(p)}
                  />
                )}
              />
            )}
            <button
              className="pluginLauncher"
              onClick={() => setModal("plugins")}
            >
              <Puzzle size={16} />
              플러그인과 Chrome
              <ChevronRight size={14} />
            </button>
            <UsageButton open={() => setModal("usage")} />
            <div className="sideFooter">
              <button
                className="identity"
                title="사용 방법"
                onClick={() => setModal("help")}
              >
                <img src={icon} alt="" />
                <span>
                  <b className="wordmark">Baton</b>
                  <small>개인 워크스페이스</small>
                </span>
              </button>
              <button
                aria-label="글꼴과 크기"
                title="글꼴과 크기"
                className="icon"
                onClick={appearance.open}
              >
                <Type size={17} />
              </button>
              <button
                className="icon"
                aria-label="새 프로젝트 기본 설정"
                title="새 프로젝트 기본 설정"
                onClick={() => setModal("defaults")}
              >
                <Settings2 />
              </button>
            </div>
          </aside>
        )}
        <main>
          <div className="top drag">
            {(!side || visiblePanel) && (
              <button
                className={"icon " + (side ? "compactOpen" : "")}
                aria-label="사이드바 열기"
                title="사이드바 열기  ⌘B"
                onClick={() => {
                  if (matchMedia("(max-width:1040px)").matches)
                    setPanel(undefined);
                  setSide(true);
                }}
              >
                <PanelLeft />
              </button>
            )}
            <div className="heading">
              <strong
                className={thread ? "" : "wordmark"}
                title={thread?.title}
              >
                {thread?.title || "Baton"}
              </strong>
              {project?.branch && (
                <small title={project.path}>
                  <GitBranch size={13} />
                  {project.branch}
                </small>
              )}
            </div>
            <div className="grow" />
            {pid && (
              <>
                <button
                  className="icon"
                  aria-label="프로젝트 문서"
                  title="프로젝트 문서  ⌘O"
                  onClick={() => setModal("documents")}
                >
                  <BookOpen size={17} />
                </button>
                <button
                  className="icon termToggle"
                  aria-label="터미널"
                  aria-pressed={terminalActive}
                  title="터미널  ⌘J"
                  onClick={() => terminals.show((v) => !v)}
                >
                  <SquareTerminal size={17} />
                  {!!terminals.tabs.length && (
                    <small>{terminals.tabs.length}</small>
                  )}
                </button>
                <button
                  className={
                    "topButton " +
                    (visiblePanel === "activity" ? "selected" : "")
                  }
                  title="단계별 진행 상황"
                  onClick={() => toggle("activity")}
                >
                  <Pulse size={17} />
                  진행 상황
                </button>
                <button
                  className={
                    "topButton " + (visiblePanel === "diff" ? "selected" : "")
                  }
                  title="파일별 변경 사항"
                  onClick={() => toggle("diff")}
                >
                  <GitCompareArrows size={17} />
                  변경 사항
                </button>
                <div className="divider" />
                <button
                  className="icon"
                  aria-label="설정"
                  title="프로젝트 설정"
                  onClick={() => setModal("settings")}
                >
                  <Settings2 />
                </button>
              </>
            )}
          </div>
          {config && !config.version && (
            <div className="warning">
              YAML 설정이 올바르지 않습니다.{" "}
              <button onClick={() => setModal("settings")}>설정 열기</button>
            </div>
          )}
          {terminalActive && project ? (
            <TerminalDock key={pid} project={project} control={terminals} />
          ) : (
            body
          )}
        </main>
        {visiblePanel && project && (
          <Inspector
            key={key}
            panel={visiblePanel}
            setPanel={setPanel}
            thread={thread}
            project={project}
            config={config}
            workflow={chosen}
            edit={() => setModal("settings")}
            usageOpen={() => setModal("usage")}
            prepare={prepare}
          />
        )}
        {appearance.dialog}
        {modal === "documents" && project && (
          <Suspense fallback={<div className="toast">문서 열기…</div>}>
            <Documents
              key={pid}
              project={project}
              close={() => setModal(undefined)}
            />
          </Suspense>
        )}
        {modal === "plugins" && (
          <Suspense fallback={<div className="toast">플러그인 열기…</div>}>
            <Plugins
              close={() => setModal(undefined)}
              project={project?.name}
              launch={(kind) => {
                setModal(undefined);
                terminals.show(true);
                void terminals.launch(kind);
              }}
            />
          </Suspense>
        )}
        {modal === "usage" && (
          <UsageModal thread={thread} close={() => setModal(undefined)} />
        )}
        {modal === "defaults" && defaults && (
          <Suspense
            fallback={<div className="toast">기본 설정 불러오는 중…</div>}
          >
            <ConfigEditor
              initial={defaults}
              close={() => setModal(undefined)}
              saved={() => setModal(undefined)}
            />
          </Suspense>
        )}
        {modal === "settings" && project && settings?.id === pid && (
          <Suspense fallback={<div className="toast">설정 불러오는 중…</div>}>
            <ConfigEditor
              initial={settings.value}
              selectedRole={selectedRole}
              project={project}
              close={() => setModal(undefined)}
              saved={() => {
                setReload((v) => v + 1);
                setModal(undefined);
              }}
            />
          </Suspense>
        )}
        {modal === "search" && (
          <Modal title="대화 검색" close={() => setModal(undefined)}>
            <div ref={scrollEdges} className="modalBody">
              <input
                autoFocus
                className="search"
                placeholder="프로젝트 또는 대화 내용 검색"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {sorted(state?.threads ?? [])
                .filter(
                  (t) =>
                    matches.has(t.id) ||
                    [
                      state?.projects.find((p) => p.id === t.project)?.name ??
                        "",
                      t.title,
                    ].some((s) =>
                      s.toLowerCase().includes(query.toLowerCase()),
                    ),
                )
                .map((t) => (
                  <button
                    className="result"
                    key={t.id}
                    onClick={() => go({ project: t.project, thread: t.id })}
                  >
                    <MessageCircle size={16} />
                    <span>{t.title}</span>
                    <small>
                      {state?.projects.find((p) => p.id === t.project)?.name}
                    </small>
                  </button>
                ))}
              <div className="noResults">
                {searching ? "검색 중…" : "일치하는 대화가 없습니다."}
              </div>
            </div>
          </Modal>
        )}
        {overview && state && (
          <Overview state={state} close={() => setOverview(false)} open={go} />
        )}
        {tree && (
          <Worktree
            project={tree}
            close={() => setTree(undefined)}
            created={(id) => {
              setTree(undefined);
              void refresh().then(() => go({ project: id, thread: "" }));
            }}
          />
        )}
        {remove && (
          <Modal title="프로젝트 제거" close={() => setRemove(undefined)}>
            <div ref={scrollEdges} className="modalBody">
              <p>
                {remove.name} 프로젝트와 대화 기록을 목록에서 제거합니다. 작업
                폴더와 YAML 파일은 유지됩니다.
              </p>
              <div className="buttons">
                <button onClick={() => setRemove(undefined)}>취소</button>
                <button
                  className="danger"
                  onClick={async () => {
                    try {
                      await api().RemoveProject(remove.id);
                      if (remove.id === pid) go(empty);
                      await refresh();
                    } catch (e) {
                      setError(errorText(e));
                    } finally {
                      setRemove(undefined);
                    }
                  }}
                >
                  제거
                </button>
              </div>
            </div>
          </Modal>
        )}
        {modal === "help" && (
          <Modal title="Baton 사용 방법" close={() => setModal(undefined)}>
            <div ref={scrollEdges} className="modalBody help">
              <p>
                프로젝트 목록에서 폴더를 만들거나 상위 디렉터리로 묶을 수
                있습니다. 별표로 자주 쓰는 프로젝트를 상단에 고정하세요.
              </p>
              <p>
                ⌘O 또는 /docs로 Markdown·Mermaid·설정 파일을 읽고, ⌘J 또는
                /plugins에서 플러그인을 관리하거나 Chrome 전용 탭을 열 수
                있습니다. 프로젝트 설정의 권한 탭에서 단계별 실행 모드와 사전
                승인을 바꿀 수 있습니다. /terminal로 셸·Codex·Claude Code 탭을
                여세요. 앱을 종료하면 터미널도 종료됩니다.
              </p>
              <p>
                각 역할의 지침 및 자료에서 Markdown과 스킬을 연결합니다.
                신뢰하는 문서만 추가하세요.
              </p>
              <p>
                왼쪽 아래 설정에서 새 프로젝트의 기본값을 정하세요. 오른쪽 위
                설정은 선택한 프로젝트에만 적용됩니다.
              </p>
              <p>
                메뉴 막대의 강아지를 누르면 실행 중인 단계와 보조 작업 수를
                확인하거나 작업 알림을 켤 수 있습니다. 창을 닫아도 계속 실행되며
                ⌘Q로 종료합니다.
              </p>
              <p>
                신뢰하는 프로젝트 폴더를 추가하고 작업을 입력하세요. 개발은
                파일을 변경할 수 있습니다. 질문은 읽기 전용입니다.
              </p>
              <p>
                왼쪽 아래에서 새 프로젝트의 기본값을, 오른쪽 위에서 현재
                프로젝트의 에이전트, 단계, Git 규칙을 바꿀 수 있습니다.
              </p>
              <p>
                프로젝트 이름에 마우스를 올리고 브랜치 아이콘을 누르면 별도의
                작업 트리를 만들 수 있습니다. 진행 상황의 작업 인계로 다음
                대화를 준비하세요.
              </p>
              <p>
                작업 중에 질문하면 현재 단계가 끝난 뒤 답합니다. 계속 버튼으로
                다음 단계를 시작하세요. 중지해도 파일 변경은 유지됩니다.
              </p>
              <p>
                각 CLI로 요청, 관련 파일, 이전 대화와 단계 결과가 전달될 수
                있습니다. 민감한 정보는 입력하지 마세요.
              </p>
              <p>
                ⌘⇧U 사용량과 한도 · /usage · /status · /font · /settings · /help
              </p>
              <p>⌘N 새 대화　⌘K 검색　⌘U 실행 현황　⌘B 사이드바　⌘, 설정</p>
              {state &&
                Object.entries(state.providers).map(([key, ok]) => (
                  <p key={key}>
                    <b>{key}</b>　{ok ? "CLI 설치됨" : "CLI를 찾을 수 없음"}
                  </p>
                ))}
              <small>{state?.config_dir}</small>
            </div>
          </Modal>
        )}
        {(error || state?.warning) && (
          <div role="alert" className="toast">
            {error || state?.warning}
            <button
              aria-label="다시 확인"
              onClick={() => {
                setError("");
                void refresh();
              }}
            >
              <RefreshCw size={14} />
            </button>
            <button aria-label="알림 닫기" onClick={() => setError("")}>
              <X size={15} />
            </button>
          </div>
        )}
      </div>
    </CatalogRoot>
  );
}
