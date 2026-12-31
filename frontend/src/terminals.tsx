import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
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
export function useTerminals(pid: string) {
  const [items, setItems] = useState<TerminalInfo[]>([]);
  const [shown, show] = useState(false);
  const [selected, select] = useState<Record<string, string>>({});
  const [error, fail] = useState("");
  const ticket = useRef(0);
  const rendered = useRef(new Map<string, number>()).current;
  const reload = useCallback(() => {
    const next = ++ticket.current;
    api()
      .Terminals()
      .then((value) => {
        if (next !== ticket.current) return;
        const items = value ?? [];
        for (const id of rendered.keys()) {
          if (!items.some((t) => t.id === id)) rendered.delete(id);
        }
        setItems(items);
      })
      .catch((e) => {
        if (next === ticket.current) fail(errorText(e));
      });
  }, [rendered]);
  useEffect(() => {
    reload();
    return window.runtime?.EventsOn("baton:terminals", reload);
  }, [reload]);
  useEffect(() => fail(""), [pid]);
  const tabs = items.filter((t) => t.project === pid);
  const current = tabs.find((t) => t.id === selected[pid]) ?? tabs.at(-1);
  function pick(id: string, project = pid) {
    select((v) => ({ ...v, [project]: id }));
  }
  const [launching, setLaunching] = useState(false);
  async function launch(kind: TerminalKind) {
    if (launching) return;
    fail("");
    setLaunching(true);
    try {
      const info = await api().OpenTerminal(pid, kind, 90, 25);
      pick(info.id);
      reload();
    } catch (e) {
      fail(errorText(e));
    } finally {
      setLaunching(false);
    }
  }
  async function close(id: string) {
    fail("");
    try {
      await api().CloseTerminal(id);
      reload();
    } catch (e) {
      fail(errorText(e));
    }
  }
  return {
    items,
    rendered,
    tabs,
    shown,
    show,
    current,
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
  const [pair, setPair] = useState(false);
  const second = pair
    ? tabs.filter((t) => t.id !== current?.id).at(-1)
    : undefined;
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
          onClick={() => setPair(!pair)}
        >
          <Columns2 size={16} />
        </button>
      </div>
      {tabs.length > 0 && (
        <div className="termStrip" aria-label="터미널 탭">
          {tabs.map((t) => (
            <span
              className={
                t === current ? "current" : t === second ? "secondary" : ""
              }
              key={t.id}
            >
              <button
                aria-pressed={t === current}
                title={project.path}
                onClick={() => pick(t.id)}
                ref={(el) => {
                  if (el && t === current)
                    el.scrollIntoView({ block: "nearest", inline: "nearest" });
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
          {[current, second].map(
            (t, i) =>
              t && (
                <div className="termColumn" key={t.id}>
                  {second && <small>{label(t)}</small>}
                  <Suspense fallback={<small>터미널 준비 중…</small>}>
                    <Console
                      rendered={control.rendered}
                      id={t.id}
                      focus={i === 0}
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
