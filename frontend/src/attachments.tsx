import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  FolderSearch,
  FolderPlus,
  FolderOpen,
  FilePlus2,
  Folder,
  ArrowUp,
  FileText,
  Paperclip,
  Plus,
  X,
} from "lucide-react";
import { api, errorText, type RoleSelection, type RoleSources } from "./bridge";
import { scrollEdges } from "./scroll-edges";
import type { Agent } from "./types";
import "./attachments.css";

type Field = "context" | "skills";
type Props = {
  id: string;
  usage: string;
  initiallyOpen?: boolean;
  project: string;
  agent: Agent;
  attach: (selection: RoleSelection) => void;
  instructions: (text: string) => void;
  change: (field: Field, entry: string | number) => void;
};

function AttachmentList({
  id,
  field,
  items,
  options,
  files,
  change,
}: Pick<Props, "id" | "change"> & {
  field: Field;
  items: string[];
  options?: string[];
  files?: Record<string, string>;
}) {
  const [draft, setDraft] = useState("");
  const text = draft.trim();
  const label = field === "context" ? "Markdown" : "스킬";
  const hint = field === "context" ? "Markdown 경로" : "스킬 이름 또는 경로";
  const duplicate = items.includes(text);
  const choices = options?.filter(
    (value) =>
      !items.includes(value) &&
      value.toLowerCase().includes(text.toLowerCase()),
  );
  function add(value: string) {
    change(field, value);
    setDraft("");
  }
  return (
    <div className="attachmentList">
      <b>
        {label} <small>{items.length}</small>
      </b>
      {items.map((item, index) => (
        <div className="attachmentTag" key={item}>
          <span title={files?.[item] ?? item}>
            {item.startsWith("@")
              ? (files?.[item]?.split("/").slice(-2).join("/") ??
                item.split("/").pop() + " · 다시 연결")
              : item}
          </span>
          <button
            type="button"
            className="icon mini"
            title="제거"
            aria-label={id + " " + item + " 제거"}
            onClick={() => change(field, index)}
          >
            <X size={14} />
          </button>
        </div>
      ))}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (text && !duplicate) add(text);
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label={id + " " + hint}
          spellCheck={false}
          placeholder={
            field === "context"
              ? "프로젝트 상대 경로 · .md, .markdown"
              : "스킬 이름 또는 SKILL.md 경로"
          }
        />
        <button
          type="submit"
          disabled={!text || duplicate}
          aria-label={id + " " + label + " 추가"}
          title={label + " 추가"}
        >
          <Plus size={15} />
          추가
        </button>
      </form>
      {duplicate && <small>이미 추가한 항목입니다.</small>}
      {choices && (
        <div className="roleChoices" ref={scrollEdges}>
          {choices.map((option) => (
            <button
              type="button"
              key={option}
              aria-label={id + " " + option + " 추가"}
              onClick={() => add(option)}
            >
              <Plus size={13} />
              {option}
            </button>
          ))}
          {!choices.length && <small>추가할 추천 항목이 없습니다.</small>}
        </div>
      )}
    </div>
  );
}

function MountedFiles({
  path,
  working,
  pick,
}: {
  path: string;
  working: boolean;
  pick: (rel: string) => void;
}) {
  const [parts, setParts] = useState<string[]>([]);
  const [error, fail] = useState("");
  const [listing, setListing] =
    useState<
      Awaited<ReturnType<ReturnType<typeof api>["RoleFolderEntries"]>>
    >();
  const relative = parts.join("/") || ".";
  useEffect(() => {
    let live = true;
    fail("");
    setListing(undefined);
    api()
      .RoleFolderEntries(path, relative)
      .then((items) => {
        if (live) setListing(items);
      })
      .catch((e) => {
        if (live) fail(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [path, relative]);
  return (
    <div className="mountBrowser">
      <header>
        <button
          className="icon mini"
          type="button"
          title="상위 폴더"
          disabled={!parts.length}
          onClick={() => setParts(parts.slice(0, -1))}
        >
          <ArrowUp size={14} />
        </button>
        <small title={path}>
          {[path.split("/").at(-1), ...parts].join(" / ")}
        </small>
      </header>
      {error ? (
        <small role="alert">{error}</small>
      ) : !listing ? (
        <small role="status">폴더 여는 중…</small>
      ) : (
        <div className="roleChoices" ref={scrollEdges}>
          {listing.items.map(({ name, directory }) => (
            <button
              key={name}
              type="button"
              disabled={working}
              onClick={() => {
                const next = [...parts, name];
                if (directory) setParts(next);
                else pick(next.join("/"));
              }}
            >
              {directory ? <Folder size={14} /> : <FileText size={14} />} {name}{" "}
              {!directory && <Plus size={14} />}
            </button>
          ))}
          {!listing.items.length && (
            <small>추가할 Markdown 파일이나 하위 폴더가 없습니다.</small>
          )}
          {listing.partial && (
            <small>
              목록 일부만 표시됩니다. 파일 선택기에서 더 찾아보세요.
            </small>
          )}
        </div>
      )}
    </div>
  );
}

export function RoleAttachments({
  id,
  usage,
  initiallyOpen = false,
  project,
  agent,
  attach,
  instructions,
  change,
}: Props) {
  const [open, setOpen] = useState(initiallyOpen);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!initiallyOpen) return;
    const frame = requestAnimationFrame(() => {
      toggle.current?.scrollIntoView({ block: "center" });
      toggle.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [initiallyOpen]);
  useLayoutEffect(() => {
    if (open)
      toggle.current?.parentElement?.scrollIntoView({ block: "nearest" });
  }, [open]);
  const [sources, setSources] = useState<RoleSources>();
  const [working, setWorking] = useState(false);
  const [sourceError, setSourceError] = useState("");
  useEffect(() => {
    if (!open) return;
    let active = true;
    const update = () =>
      api()
        .RoleSources()
        .then((s) => {
          if (active) setSources(s);
        })
        .catch((e) => {
          if (active) setSourceError(errorText(e));
        });
    void update();
    window.addEventListener("baton-role-sources", update);
    return () => {
      active = false;
      window.removeEventListener("baton-role-sources", update);
    };
  }, [open]);
  const [mount, setMount] = useState("");
  async function choose(
    kind: "files" | "folder" | "remove",
    folder = "",
    rel = "",
  ) {
    setWorking(true);
    setSourceError("");
    try {
      if (kind === "files") {
        const result = rel
          ? await api().AttachRoleFile(project, folder, rel)
          : await api().ChooseRoleFiles(project, folder);
        setSources(result.sources);
        if (!result.skills.length && !result.context.length) return;
        const existing = new Set([
          ...(agent.skills ?? []),
          ...(agent.context ?? []),
        ]);
        const total = new Set([
          ...existing,
          ...result.skills,
          ...result.context,
        ]).size;
        if (total > 8) {
          setSourceError("한 역할에는 총 8개까지 추가할 수 있습니다.");
          return;
        }
        if (total === existing.size) {
          setSourceError("이미 추가한 파일입니다.");
          return;
        }
        attach(result);
      } else {
        const result = await (kind === "folder"
          ? api().ChooseRoleFolder()
          : api().UnlinkRoleFolder(folder));
        setSources(result);
        if (kind === "folder") {
          const added = result.folders.find(
            (path) => !sources?.folders.includes(path),
          );
          if (added) setMount(added);
        } else if (mount === folder) setMount("");
      }
      window.dispatchEvent(new Event("baton-role-sources"));
    } catch (e) {
      setSourceError(errorText(e));
    } finally {
      setWorking(false);
    }
  }
  const [suggest, setSuggest] = useState(false);
  const [list, setList] = useState<Record<Field, string[]>>();
  const [error, setError] = useState("");
  const count = (agent.context?.length ?? 0) + (agent.skills?.length ?? 0);
  useEffect(() => {
    if (!open || !suggest) return;
    let active = true;
    setError("");
    setList(undefined);
    api()
      .RoleFiles(project)
      .then((data) => {
        if (active) setList(data);
      })
      .catch((e) => {
        if (active) setError(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [open, suggest, project]);
  return (
    <>
      <button
        type="button"
        className="attachmentToggle"
        ref={toggle}
        aria-label={id + " 지침 및 자료"}
        title={usage + " · 지침 및 자료"}
        aria-expanded={open}
        onClick={() => {
          if (open) setSuggest(false);
          setOpen(!open);
        }}
      >
        <Paperclip size={14} />
        {count}
        {agent.instructions?.trim() && <span title="역할 지침 있음" />}
        {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
      </button>
      {open && (
        <section className="roleAttachments" aria-label={id + " 역할 설정"}>
          <div className="roleUsage">
            <strong>
              {usage} · {id}
            </strong>
            <button
              type="button"
              aria-label={id + " 추천 목록"}
              aria-expanded={suggest}
              onClick={() => setSuggest(!suggest)}
            >
              <FolderSearch size={15} />
              {suggest ? "목록 닫기" : "추천 목록"}
            </button>
          </div>
          <div className="rolePicker">
            <button
              type="button"
              disabled={working}
              onClick={() => void choose("files")}
            >
              <FilePlus2 size={15} />
              {working ? "선택 중…" : "파일 추가"}
            </button>
            <button
              type="button"
              disabled={working}
              onClick={() => void choose("folder")}
            >
              <FolderPlus size={15} />
              폴더 연결
            </button>
            <small>{count} / 8</small>
          </div>
          <small>
            이 역할을 쓰는 단계에 선택한 파일만 전달됩니다. SKILL.md는 스킬로
            추가됩니다. 연결한 폴더는 이 Mac의 모든 프로젝트에서 바로 열 수
            있습니다.
          </small>
          {!!sources?.folders.length && (
            <div className="roleFolders" ref={scrollEdges}>
              {sources.folders.map((path) => (
                <div className="attachmentTag" key={path}>
                  <button
                    type="button"
                    disabled={working}
                    title={path}
                    aria-expanded={mount === path}
                    onClick={() => setMount(path === mount ? "" : path)}
                  >
                    <FolderOpen size={15} />
                    <span dir="auto">{path}</span>
                  </button>
                  <button
                    type="button"
                    disabled={working}
                    className="icon mini"
                    title="파일 선택기에서 열기"
                    aria-label={path + " 파일 선택기"}
                    onClick={() => void choose("files", path)}
                  >
                    <FilePlus2 size={14} />
                  </button>
                  <button
                    type="button"
                    disabled={working}
                    className="icon mini"
                    title="폴더 연결만 해제"
                    aria-label={path + " 연결 해제"}
                    onClick={() => void choose("remove", path)}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {mount && sources?.folders.includes(mount) && (
            <MountedFiles
              key={mount}
              path={mount}
              working={working}
              pick={(rel) => void choose("files", mount, rel)}
            />
          )}
          {sourceError && <small role="alert">{sourceError}</small>}
          {suggest &&
            (error ? (
              <small role="alert">{error}</small>
            ) : (
              !list && <small role="status">추천 목록을 불러오는 중…</small>
            ))}
          <div className="roleFiles">
            {(["context", "skills"] as const).map((field) => (
              <AttachmentList
                key={field}
                id={id}
                field={field}
                items={agent[field] ?? []}
                files={sources?.files}
                options={suggest && list ? (list[field] ?? []) : undefined}
                change={change}
              />
            ))}
          </div>
          <label>
            역할 지침
            <textarea
              aria-label={id + " 역할 지침"}
              ref={scrollEdges}
              value={agent.instructions ?? ""}
              onChange={(e) => instructions(e.target.value)}
              placeholder="이 역할에만 전달할 추가 지시를 입력하세요."
              rows={2}
            />
          </label>
        </section>
      )}
    </>
  );
}
