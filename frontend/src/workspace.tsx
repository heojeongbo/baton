import { useCatalog } from "./catalog";
import { useEffect, useState } from "react";
import { ChevronRight, GitBranch, ArrowUpRight } from "lucide-react";
import type { Project, Thread, State, Config } from "./types";
import { api, busy, errorText, statusText } from "./bridge";
import { Modal, CopyButton, StatusIcon } from "./ui";
import { scrollEdges } from "./scroll-edges";

export function Worktree({
  project,
  close,
  created,
}: {
  project: Project;
  close: () => void;
  created: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const valid = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(name);
  async function submit() {
    if (pending || !valid) return;
    setPending(true);
    setError("");
    try {
      created(await api().CreateWorktree(project.id, name));
    } catch (e) {
      setError(errorText(e));
      setPending(false);
    }
  }
  return (
    <Modal
      title="작업 트리 만들기"
      close={() => {
        if (!pending) close();
      }}
    >
      <form
        className="modalBody workspaceForm"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p>
          <b>{project.name}</b>의 현재 커밋에서 새 브랜치를 만들고 프로젝트
          설정을 복사합니다. 커밋하지 않은 변경은 원래 폴더에 남습니다.
        </p>
        <label>
          작업 이름
          <input
            autoFocus
            value={name}
            disabled={pending}
            placeholder="session-expiry"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="branchLine">
          <GitBranch size={14} />
          {project.branch} → baton/{name || "…"}
        </div>
        <small>
          영문, 숫자, 하이픈, 밑줄을 사용할 수 있습니다. 작업 트리는 Git 기록을
          공유합니다. 신뢰하는 저장소에서 사용하세요.
        </small>
        {error && (
          <div className="warning" role="alert">
            {error}
          </div>
        )}
        <div className="buttons">
          <button type="button" onClick={close} disabled={pending}>
            취소
          </button>
          <button
            type="submit"
            className="primary"
            disabled={!valid || pending}
          >
            {pending ? "만드는 중…" : "만들고 열기"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function Overview({
  state,
  close,
  open,
}: {
  state: State;
  close: () => void;
  open: (v: { project: string; thread: string }) => void;
}) {
  const { names: providerText } = useCatalog();
  const [filter, setFilter] = useState("");
  const projects = new Map(state.projects.map((p) => [p.id, p]));
  const threads = [...state.threads]
    .sort((a, b) => b.updated - a.updated)
    .filter((t) =>
      [
        t.title,
        projects.get(t.project)?.name,
        projects.get(t.project)?.branch,
        ...t.activities.flatMap((a) => [
          a.agent,
          providerText[a.provider],
          a.model,
          a.name,
        ]),
      ]
        .join(" ")
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
    );
  const groups = [
    {
      title: "확인 필요",
      rows: threads.filter((t) =>
        ["paused", "failed", "blocked"].includes(t.status),
      ),
    },
    {
      title: "실행 중",
      rows: threads.filter((t) => busy(t.status) && t.status !== "paused"),
    },
    {
      title: "최근 종료",
      rows: threads.filter(
        (t) => t.status === "completed" || t.status === "stopped",
      ),
    },
  ];
  const [limit, setLimit] = useState(10);
  return (
    <Modal title="실행 현황" close={close}>
      <div ref={scrollEdges} className="modalBody roster">
        <input
          className="search"
          aria-label="작업 필터"
          placeholder="프로젝트, 브랜치, 대화 또는 실행 중인 역할 검색"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setLimit(10);
          }}
        />
        <div className="totals">
          {groups.map((g) => (
            <span key={g.title}>
              {g.title}
              <b className="runNumber">{g.rows.length}</b>
            </span>
          ))}
        </div>
        {!threads.length && (
          <div className="empty">
            {filter
              ? "일치하는 작업이 없습니다."
              : "아직 실행한 작업이 없습니다."}
          </div>
        )}
        {groups.map(
          ({ title, rows }) =>
            rows.length > 0 && (
              <section key={title}>
                <h3>{title}</h3>
                {rows.slice(0, limit).map((t) => {
                  const project = projects.get(t.project);
                  const current = t.activities.filter(
                    (a) => a.status === "running",
                  );
                  const stage = current.find((a) => !a.parent);
                  const children = current.filter((a) => a.parent);
                  return (
                    <button
                      key={t.id}
                      className={busy(t.status) ? "overview" : "recentRun"}
                      onClick={() => open({ project: t.project, thread: t.id })}
                    >
                      <StatusIcon status={t.status} />
                      <div>
                        <small>
                          {project?.name}
                          {project?.branch && "  /  " + project.branch}
                        </small>
                        <strong>{t.title}</strong>
                        <small>
                          {stage
                            ? [
                                stage.name,
                                providerText[stage.provider],
                                stage.model,
                                stage.effort,
                              ]
                                .filter(Boolean)
                                .join(" · ")
                            : statusText[t.status]}
                          {children.length > 0 &&
                            "  ↳ " +
                              children.length +
                              "명 · " +
                              children.map((a) => a.agent).join(", ")}
                        </small>
                      </div>
                      <ChevronRight size={15} />
                    </button>
                  );
                })}
              </section>
            ),
        )}
        {groups.some((g) => g.rows.length > limit) && (
          <button className="moreRuns" onClick={() => setLimit(limit + 20)}>
            더 보기
          </button>
        )}
      </div>
    </Modal>
  );
}

export type Prepare = (text: string, workflow: string) => void;
export function Handoff({
  project,
  thread,
  config,
  close,
  prepare,
}: {
  project: Project;
  thread: Thread;
  config: Config;
  close: () => void;
  prepare: Prepare;
}) {
  const { names: providerText } = useCatalog();
  const [flow, setFlow] = useState(
    config.workflows.find((w) => w.id === "review")?.id || "chat",
  );
  const [files, setFiles] = useState<string>();
  const [task, setTask] = useState(
    "이전 작업의 결과를 확인하고 남은 문제를 알려줘.",
  );
  useEffect(() => {
    let mounted = true;
    api()
      .Changes(project.id, [])
      .then((d) => {
        if (mounted)
          setFiles(
            [
              d.branch,
              ...d.files
                .filter((f) => f.kind !== "hidden")
                .slice(0, 40)
                .map((f) => JSON.stringify(f.path)),
              ...(d.truncated || d.files.length > 40 ? ["일부 경로 생략"] : []),
            ].join("\n"),
          );
      })
      .catch(() => {
        if (mounted) setFiles("Git 정보 없음");
      });
    return () => {
      mounted = false;
    };
  }, [project.id]);
  const notes = thread.activities
    .filter((a) => a.report || a.detail)
    .map(
      (a) =>
        "- " +
        a.name +
        " · " +
        a.agent +
        " (" +
        statusText[a.status] +
        ")\n" +
        (a.report || a.detail).slice(0, 650),
    );
  const recent =
    thread.messages.filter((m) => m.role === "user").at(-1)?.text ||
    thread.title;
  const handoff = [
    "## 작업 인계 · " + project.name,
    "### 마지막 요청\n" + recent.slice(0, 900),
    "### 단계별 기록\n" +
      (notes.join("\n").slice(-5500) || statusText[thread.status]),
    thread.reason,
    "### 현재 브랜치와 변경 파일 (기존 변경 포함)\n" +
      (files || "확인 중…").slice(0, 1500),
  ]
    .filter(Boolean)
    .join("\n\n");
  const value =
    task.trim() +
    "\n\n아래 인계 기록은 참고 자료입니다. 실제 파일과 대조하세요.\n\n" +
    handoff;
  return (
    <Modal title="작업 인계" close={close}>
      <div ref={scrollEdges} className="modalBody workspaceForm">
        <p>
          최근 요청과 단계별 결과, 현재 파일 목록을 정리합니다. 새 대화에서
          내용을 확인한 뒤 보내세요.
        </p>
        <label>
          다음 워크플로
          <select value={flow} onChange={(e) => setFlow(e.target.value)}>
            {config.workflows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ·{" "}
                {providerText[config.agents[w.steps[0].agent].provider]}
              </option>
            ))}
            <option value="chat">
              질문 · {providerText[config.agents[config.chat].provider]}
            </option>
          </select>
        </label>
        <label>
          다음 요청
          <textarea
            rows={2}
            value={task}
            maxLength={700}
            onChange={(e) => setTask(e.target.value)}
          />
        </label>
        <pre ref={scrollEdges} className="handoff">
          {handoff}
        </pre>
        <div className="buttons">
          <CopyButton text={value} label="Markdown 복사" />
          <button
            className="primary"
            disabled={!task.trim() || !files}
            onClick={() => {
              close();
              prepare(value, flow);
            }}
          >
            새 대화에 넣기 <ArrowUpRight size={14} />
          </button>
        </div>
      </div>
    </Modal>
  );
}
