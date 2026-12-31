import { useCatalog } from "./catalog";
import { scrollEdges } from "./scroll-edges";
import { useEffect, useState, useMemo } from "react";
import { parseDocument } from "yaml";
import {
  Check,
  ChevronDown,
  FileCode,
  GitPullRequest,
  Users,
  RotateCcw,
  Download,
  Bookmark,
  ShieldCheck,
} from "lucide-react";
import type { Settings, Project, Config } from "./types";
import { api, errorText } from "./bridge";
import { Modal, CopyButton, Prose } from "./ui";

function roleNames(config: Config, id: string) {
  const labels = new Set<string>();
  for (const flow of config.workflows) {
    for (const s of [
      ...flow.steps,
      ...(flow.repair ? [flow.repair.step] : []),
    ]) {
      if (s.agent === id) labels.add(s.name);
      if (s.assistants?.includes(id)) labels.add(s.name + " 보조");
    }
  }
  if (config.chat === id) labels.add("질문");
  return [...labels].join(" · ") || "미지정";
}

export function ConfigEditor({
  initial,
  project,
  close,
  saved,
}: {
  initial: Settings;
  project?: Project;
  close: () => void;
  saved: () => void;
}) {
  const { names: providerText, info, status } = useCatalog();
  const [raw, setRaw] = useState(initial.raw);
  const [tab, setTab] = useState(
    initial.config.version === 1 ? "agents" : "yaml",
  );
  const [error, setError] = useState("");
  const [valid, setValid] = useState<Config>();
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState<
    "reset" | "close" | "load" | "makeDefault"
  >();
  const [preview, setPreview] = useState<string>();
  const [feedback, setFeedback] = useState("");
  const [actionError, setActionError] = useState("");
  useEffect(() => {
    setPreview(undefined);
    setFeedback("");
    setActionError("");
  }, [raw, tab]);
  async function showRules() {
    setActionError("");
    try {
      setPreview(
        project
          ? await api().PreviewGitRules(project.id, raw)
          : parsed?.git.rules || "",
      );
    } catch (e) {
      setActionError(errorText(e));
    }
  }
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      api()
        .Validate(raw)
        .then((c) => {
          if (active) {
            setValid(c);
            setError("");
          }
        })
        .catch((e) => {
          if (active) {
            setValid(undefined);
            setError(errorText(e));
          }
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [raw]);
  const { doc, parsed } = useMemo(() => {
    const doc = parseDocument(raw);
    let parsed: Config | undefined;
    try {
      if (!doc.errors.length)
        parsed = doc.toJS({ maxAliasCount: 32 }) as Config;
    } catch {
      parsed = undefined;
    }
    return { doc, parsed };
  }, [raw]);
  const structured = parsed?.version === 1 && !!parsed.agents && !!parsed.git;
  function patch(entries: [string[], string | number | string[]][]) {
    for (const [path, value] of entries) doc.setIn(path, value);
    setValid(undefined);
    setRaw(doc.toString({ lineWidth: 0 }));
  }
  async function save() {
    setPending(true);
    try {
      if (project) await api().SaveConfig(project.id, raw);
      else await api().SaveDefault(raw);
      saved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPending(false);
    }
  }
  async function applyAction() {
    if (confirm === "close") {
      close();
      return;
    }
    setPending(true);
    setActionError("");
    try {
      if (confirm === "makeDefault") {
        await api().SaveDefault(raw);
        setFeedback("기본 설정으로 저장했습니다");
      } else {
        const value =
          confirm === "load"
            ? (await api().DefaultSettings()).raw
            : await api().DefaultConfig();
        await api().Validate(value);
        setRaw(value);
      }
      setConfirm(undefined);
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal
      wide
      title={project ? project.name + " 설정" : "새 프로젝트 기본 설정"}
      close={() => (initial.raw !== raw ? setConfirm("close") : close())}
    >
      <div className="settings">
        {!project && (
          <div className="scopeNote">
            새로 등록하는 프로젝트에 복사됩니다. 기존 프로젝트 설정은
            유지됩니다.
          </div>
        )}
        <div className="settingsTabs">
          {[
            { id: "agents", name: "에이전트", Icon: Users },
            { id: "git", name: "Git 규칙", Icon: GitPullRequest },
            { id: "yaml", name: "워크플로 YAML", Icon: FileCode },
          ].map(({ id, name, Icon }) => (
            <button
              key={id}
              className={tab === id ? "selected" : ""}
              onClick={() => setTab(id)}
              disabled={
                id !== "yaml" && (!structured || (!valid && tab === "yaml"))
              }
            >
              <Icon size={16} />
              {name}
            </button>
          ))}
        </div>
        <div key={tab} ref={scrollEdges} className="configArea">
          {tab === "yaml" && (
            <div className="yaml">
              <div className="path">
                <span>{initial.path}</span>
                <CopyButton text={initial.path} />
              </div>
              <textarea
                ref={scrollEdges}
                spellCheck={false}
                aria-label="YAML"
                value={raw}
                onChange={(e) => {
                  setValid(undefined);
                  setRaw(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Tab" && !e.shiftKey) {
                    e.preventDefault();
                    e.currentTarget.setRangeText(
                      "  ",
                      e.currentTarget.selectionStart,
                      e.currentTarget.selectionEnd,
                      "end",
                    );
                    setValid(undefined);
                    setRaw(e.currentTarget.value);
                  }
                }}
              />
            </div>
          )}
          {tab === "agents" && structured && parsed && (
            <>
              <p className="intro">
                역할별로 CLI와 추론 강도를 선택하세요. 모델을 비우면 CLI 기본
                설정을 따릅니다.
              </p>
              <div className="agentForm captions">
                <span>단계 및 역할</span>
                <span>담당 CLI</span>
                <span>모델 ID</span>
                <span>추론 강도</span>
              </div>
              {Object.entries(parsed.agents).map(([id, agent]) => {
                const path = ["agents", id];
                const label = roleNames(parsed, id);
                const service = info[agent.provider];
                const suggestions = status[agent.provider]?.models || [];
                const selected = suggestions.find((m) => m.id === agent.model);
                const effortOptions = selected?.levels?.length
                  ? selected.levels
                  : (service?.levels ?? []);
                const mismatch =
                  agent.effort && !effortOptions.includes(agent.effort);
                const modelList = Array.from(
                  new Set([
                    ...suggestions.map((m) => m.id),
                    ...(service?.models ?? []),
                    ...Object.values(parsed.agents)
                      .filter((a) => a.provider === agent.provider && a.model)
                      .map((a) => a.model || ""),
                  ]),
                );
                return (
                  <div className="agentForm" key={id}>
                    <div className="agentLabel">
                      <b title={label}>{label}</b>
                      <small title={id}>{id}</small>
                    </div>
                    <div className="selectWrap">
                      <select
                        aria-label={id + " 담당"}
                        value={agent.provider}
                        onChange={(e) =>
                          patch([
                            [[...path, "provider"], e.target.value],
                            [[...path, "model"], ""],
                            [[...path, "effort"], ""],
                          ])
                        }
                      >
                        {Object.entries(providerText).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={14} />
                    </div>
                    <input
                      aria-label={id + " 모델"}
                      value={agent.model ?? ""}
                      list={"models-" + id}
                      placeholder="CLI 기본값"
                      onChange={(e) =>
                        patch([[[...path, "model"], e.target.value]])
                      }
                    />
                    <datalist id={"models-" + id}>
                      {modelList.map((model) => (
                        <option key={model} value={model} />
                      ))}
                    </datalist>
                    <div className="selectWrap">
                      <select
                        aria-label={id + " effort"}
                        value={agent.effort ?? ""}
                        onChange={(e) =>
                          patch([[[...path, "effort"], e.target.value]])
                        }
                      >
                        <option value="">기본값</option>
                        {mismatch && (
                          <option value={agent.effort}>{agent.effort} ⚠</option>
                        )}
                        {effortOptions.map((l) => (
                          <option key={l}>{l}</option>
                        ))}
                      </select>
                      <ChevronDown size={14} />
                    </div>
                    {mismatch && (
                      <small className="modelWarning">
                        현재 모델 목록에서 {agent.effort} 지원을 확인할 수
                        없습니다. 기본값을 권장합니다.
                      </small>
                    )}
                  </div>
                );
              })}
              <p className="intro">
                <ShieldCheck size={15} />
                단계 순서와 역할, 승인 조건, 수정 횟수는 워크플로 YAML에서
                변경하세요.
              </p>
            </>
          )}
          {tab === "git" && structured && parsed && (
            <>
              <div className="ruleHeading">
                <strong>에이전트 지침</strong>
                <button
                  type="button"
                  onClick={() =>
                    preview === undefined
                      ? void showRules()
                      : setPreview(undefined)
                  }
                >
                  {preview === undefined ? "미리보기" : "편집"}
                </button>
              </div>
              <p className="ruleHint">
                모든 단계와 서브에이전트에 전달됩니다. 커밋과 PR은 초안만
                만듭니다.
              </p>
              {preview !== undefined ? (
                <section className="mdPreview" aria-label="Git 규칙 미리보기">
                  <Prose text={preview || "작성한 규칙이 없습니다."} />
                  {!project && parsed.git.rules_file && (
                    <small>파일 규칙은 각 프로젝트에서 불러옵니다.</small>
                  )}
                </section>
              ) : (
                <>
                  <textarea
                    ref={scrollEdges}
                    className="mdEdit"
                    aria-label="Git 규칙 Markdown"
                    rows={7}
                    spellCheck={false}
                    placeholder={
                      "## 커밋 규칙\n- 변경 목적을 한 줄로 설명한다."
                    }
                    value={parsed.git.rules ?? ""}
                    onChange={(e) =>
                      patch([[["git", "rules"], e.target.value]])
                    }
                  />
                  <label className="field fileEntry">
                    추가 Markdown 파일{" "}
                    <input
                      aria-label="Git 규칙 파일"
                      placeholder="선택 사항 · docs/git-rules.md"
                      value={parsed.git.rules_file ?? ""}
                      onChange={(e) =>
                        patch([[["git", "rules_file"], e.target.value]])
                      }
                    />
                    <small>
                      프로젝트 폴더 기준 상대 경로 · UTF-8 · 64 KiB 이하
                    </small>
                  </label>
                </>
              )}
              <h3 className="templateTitle">커밋 · PR 초안</h3>
              <p className="ruleHint">
                {"{type} {title} {branch} {summary} {checks} {files}"}를 사용할
                수 있습니다.
              </p>
              {(
                [
                  ["commit", "커밋 메시지"],
                  ["pr_title", "PR 제목"],
                  ["pr_body", "PR 본문"],
                ] as const
              ).map(([field, label]) => (
                <label className="field" key={field}>
                  {label}
                  <textarea
                    ref={scrollEdges}
                    rows={field === "pr_body" ? 6 : 2}
                    value={parsed.git[field]}
                    onChange={(e) => patch([[["git", field], e.target.value]])}
                  />
                </label>
              ))}
              <small>
                허용 유형과 제목 길이, 필수 섹션은 YAML의 git 항목에서
                지정합니다.
              </small>
            </>
          )}
        </div>
        {(error || actionError) && (
          <div className="warning" role="alert" ref={scrollEdges}>
            {actionError || error}
          </div>
        )}
        <div className="settingsFoot">
          {confirm ? (
            <>
              <span>
                {confirm === "reset"
                  ? "앱의 출고 설정으로 바꿀까요? 저장 전에는 적용되지 않습니다."
                  : confirm === "load"
                    ? "현재 편집 내용을 개인 기본 설정으로 바꿀까요? 저장 전에는 적용되지 않습니다."
                    : confirm === "makeDefault"
                      ? "지금 편집한 내용으로 새 프로젝트의 기본값을 덮어쓸까요? 현재 프로젝트는 따로 저장해야 합니다."
                      : "저장하지 않고 닫을까요?"}
              </span>
              <div className="grow" />
              <button onClick={() => setConfirm(undefined)}>취소</button>
              <button
                className="primary"
                disabled={pending}
                onClick={() => void applyAction()}
              >
                확인
              </button>
            </>
          ) : (
            <>
              <button onClick={() => setConfirm("reset")}>
                <RotateCcw size={14} />
                초기화
              </button>
              {project && (
                <>
                  <button onClick={() => setConfirm("load")}>
                    <Download size={14} />
                    기본 설정 불러오기
                  </button>
                  <button onClick={() => setConfirm("makeDefault")}>
                    <Bookmark size={14} />
                    기본 설정으로 저장
                  </button>
                </>
              )}
              <div className="grow" />
              {valid && !error && (
                <small>
                  <Check size={13} />
                  {feedback || "유효한 설정"}
                </small>
              )}
              <button
                disabled={pending}
                className="primary"
                onClick={() => void save()}
              >
                저장
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
