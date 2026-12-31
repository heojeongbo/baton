import { useState, type ReactNode } from "react";
import {
  ChevronDown,
  ChevronRight,
  FolderPlus,
  FolderTree,
  Pencil,
  Plus,
  Search,
  Star,
  X,
} from "lucide-react";
import { busy } from "./bridge";
import { scrollEdges } from "./scroll-edges";
import type { Project, Thread } from "./types";
import { Modal } from "./ui";
import "./groups.css";

type Folder = { id: string; name: string; members: string[] };
type Layout = {
  folders: Folder[];
  favorite: string[];
  folded: string[];
  byParent: boolean;
};
type Props = {
  projects: Project[];
  threads: Thread[];
  selected: string;
  add: () => void;
  renderProject: (project: Project) => ReactNode;
};

const storage = "baton-sidebar-v1";
const other = "other";
function readLayout(): Layout {
  const ids = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every((v) => typeof v === "string");
  try {
    const value = JSON.parse(
      localStorage.getItem(storage) || "null",
    ) as Layout | null;
    if (
      value &&
      typeof value.byParent === "boolean" &&
      ids(value.favorite) &&
      ids(value.folded) &&
      Array.isArray(value.folders) &&
      value.folders.every(
        (f) =>
          f &&
          typeof f.id === "string" &&
          typeof f.name === "string" &&
          ids(f.members),
      )
    )
      return value;
  } catch {
    /* Use an empty layout if the saved preferences cannot be read. */
  }
  return { folders: [], favorite: [], folded: [], byParent: false };
}

function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
}
function saveFolder(folders: Folder[], next: Folder) {
  const assigned = new Set(next.members);
  const rows = folders.map((f) =>
    f.id === next.id
      ? next
      : { ...f, members: f.members.filter((id) => !assigned.has(id)) },
  );
  if (!folders.some((f) => f.id === next.id)) rows.push(next);
  return rows;
}
function parentOf(path: string) {
  return path.slice(0, path.lastIndexOf("/")) || "/";
}

type Section = {
  id: string;
  name: string;
  path?: string;
  folder?: Folder;
  projects: Project[];
};
function sections(layout: Layout, projects: Project[]): Section[] {
  const rows = new Map<string, Section>();
  const owner = new Map<string, string>();
  if (!layout.byParent) {
    for (const folder of layout.folders) {
      rows.set(folder.id, {
        id: folder.id,
        name: folder.name,
        folder,
        projects: [],
      });
      for (const id of folder.members) owner.set(id, folder.id);
    }
  }
  const rest: Section = { id: other, name: "미분류", projects: [] };
  for (const project of projects) {
    if (layout.byParent) {
      const path = parentOf(project.path);
      const id = "parent:" + path;
      if (!rows.has(id))
        rows.set(id, {
          id,
          name: path.split("/").at(-1) || "/",
          path,
          projects: [],
        });
      rows.get(id)?.projects.push(project);
    } else
      (rows.get(owner.get(project.id) ?? "") ?? rest).projects.push(project);
  }
  if (!layout.byParent) rows.set(other, rest);
  const result = [...rows.values()];
  if (layout.byParent) {
    const counts = new Map<string, number>();
    for (const row of result)
      counts.set(row.name, (counts.get(row.name) ?? 0) + 1);
    for (const row of result) {
      if (row.path && (counts.get(row.name) ?? 0) > 1)
        row.name = row.path.split("/").slice(-2).join("/");
    }
  }
  return result;
}

export function ProjectGroups({
  projects,
  threads,
  selected,
  add,
  renderProject,
}: Props) {
  const [layout, setLayout] = useState(readLayout);
  const [editor, edit] = useState<Folder>();
  const [query, search] = useState<string>();
  const [dragged, drag] = useState("");
  const [saveError, setSaveError] = useState(false);
  function update(next: Partial<Layout>) {
    const value = { ...layout, ...next };
    setLayout(value);
    try {
      localStorage.setItem(storage, JSON.stringify(value));
      setSaveError(false);
    } catch {
      setSaveError(true);
    }
  }
  function addProject() {
    search(undefined);
    add();
  }
  const favorites = new Set(layout.favorite);
  const active = new Map<string, number>();
  for (const t of threads)
    if (busy(t.status)) active.set(t.project, (active.get(t.project) ?? 0) + 1);
  const filter = query?.trim().toLowerCase();
  const grouped = layout.byParent || layout.folders.length > 0;
  const rows = sections(layout, projects);
  function move(target: string) {
    if (!dragged || layout.byParent) return;
    const folders = layout.folders.map((f) => {
      const members = f.members.filter((id) => id !== dragged);
      if (f.id === target) members.push(dragged);
      return { ...f, members };
    });
    update({ folders, folded: layout.folded.filter((id) => id !== target) });
    drag("");
  }
  function section(row: Section) {
    const match = filter && row.name.toLowerCase().includes(filter);
    const items = row.projects
      .filter(
        (p) =>
          !filter ||
          match ||
          [p.name, p.path, p.branch].some((s) =>
            s.toLowerCase().includes(filter),
          ),
      )
      .sort(
        (a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)),
      );
    if (!items.length && (filter || (row.id === other && !dragged)))
      return null;
    const count = items.reduce((n, p) => n + (active.get(p.id) ?? 0), 0);
    const open = !!filter || !layout.folded.includes(row.id);
    return (
      <section
        className="projectGroup"
        key={row.id}
        onDragOver={(e) => {
          if (dragged) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }
        }}
        onDrop={(e) => {
          if (dragged) {
            e.preventDefault();
            move(row.id);
          }
        }}
      >
        {grouped && (
          <div className="folderHead">
            <button
              className="folderToggle"
              aria-label={row.name + " 폴더"}
              title={row.path || row.name}
              aria-expanded={open}
              onClick={() => {
                if (filter) search("");
                update({
                  folded: open
                    ? [...layout.folded.filter((id) => id !== row.id), row.id]
                    : layout.folded.filter((id) => id !== row.id),
                });
              }}
            >
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span>{row.name}</span>
              {count > 0 && (
                <small
                  className="liveCount"
                  title={"실행 중인 작업 " + count + "개"}
                >
                  {count}
                </small>
              )}
            </button>
            {row.folder && (
              <button
                className="icon mini folderEdit"
                aria-label={row.name + " 폴더 편집"}
                title="폴더 편집"
                onClick={() => edit(row.folder)}
              >
                <Pencil size={14} />
              </button>
            )}
          </div>
        )}
        {open &&
          items.map((p) => (
            <div
              key={p.id}
              className="projectSlot"
              draggable={grouped && !layout.byParent}
              onDragStart={(e) => {
                drag(p.id);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("application/x-baton-project", "move");
              }}
              onDragEnd={() => drag("")}
            >
              {renderProject(p)}
              <button
                className="icon mini starProject"
                aria-label={p.name + " 즐겨찾기"}
                aria-pressed={favorites.has(p.id)}
                title={
                  favorites.has(p.id) ? "즐겨찾기 해제" : "즐겨찾기에 추가"
                }
                onClick={() =>
                  update({ favorite: toggle(layout.favorite, p.id) })
                }
              >
                <Star
                  size={14}
                  fill={favorites.has(p.id) ? "currentColor" : "none"}
                />
              </button>
            </div>
          ))}
        {open && !items.length && (
          <small className="emptyFolder">프로젝트를 여기로 끌어오세요</small>
        )}
      </section>
    );
  }
  return (
    <>
      <div className="sectionTitle projectHeading">
        <span>프로젝트</span>
        {projects.length > 0 && (
          <>
            <button
              className="icon mini"
              aria-label="프로젝트 검색"
              aria-pressed={query !== undefined}
              title="프로젝트 검색"
              onClick={() => search(query === undefined ? "" : undefined)}
            >
              <Search size={14} />
            </button>
            <button
              className="icon mini"
              aria-label="상위 폴더로 묶기"
              aria-pressed={layout.byParent}
              title={
                layout.byParent ? "직접 만든 폴더 보기" : "상위 폴더로 묶기"
              }
              onClick={() => update({ byParent: !layout.byParent })}
            >
              <FolderTree size={15} />
            </button>
          </>
        )}
        <button
          className="icon mini"
          aria-label="폴더 만들기"
          title="폴더 만들기"
          onClick={() => edit({ id: "", name: "", members: [] })}
        >
          <FolderPlus size={15} />
        </button>
        <button
          className="icon mini"
          aria-label="새 프로젝트"
          title="프로젝트 추가"
          onClick={addProject}
        >
          <Plus size={16} />
        </button>
      </div>
      {query !== undefined && (
        <div className="projectFilter">
          <input
            aria-label="프로젝트 필터"
            autoFocus
            placeholder="이름, 경로, 브랜치"
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                search(undefined);
              }
            }}
          />
          <button
            className="icon mini"
            aria-label="프로젝트 검색 닫기"
            onClick={() => search(undefined)}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {saveError && (
        <small role="alert">폴더 설정을 이 Mac에 저장할 수 없습니다.</small>
      )}
      <div
        className={"projects" + (dragged ? " movingProject" : "")}
        ref={scrollEdges}
      >
        {!projects.length && (
          <button className="addFolder" onClick={addProject}>
            <FolderPlus size={16} />
            프로젝트 추가
          </button>
        )}
        {rows.map(section)}
        {filter && (
          <small className="projectNoMatch">
            일치하는 프로젝트가 없습니다.
          </small>
        )}
      </div>
      {editor && (
        <FolderEditor
          folder={editor}
          layout={layout}
          projects={projects}
          selected={selected}
          close={() => edit(undefined)}
          save={(folder) => {
            const id = folder?.id || editor.id;
            const folders = folder
              ? saveFolder(layout.folders, folder)
              : layout.folders.filter((f) => f.id !== editor.id);
            update({
              folders,
              byParent: false,
              folded: layout.folded.filter(
                (key) => key !== id && key !== other,
              ),
            });
            edit(undefined);
            search(undefined);
          }}
        />
      )}
    </>
  );
}
function FolderEditor({
  folder,
  layout,
  projects,
  selected,
  close,
  save,
}: {
  folder: Folder;
  layout: Layout;
  projects: Project[];
  selected: string;
  close: () => void;
  save: (folder?: Folder) => void;
}) {
  const [name, setName] = useState(folder.name);
  const [members, setMembers] = useState(folder.members);
  const [removing, remove] = useState(false);
  const duplicate =
    name.trim() === "미분류" ||
    layout.folders.some(
      (f) =>
        f.id !== folder.id &&
        f.name.toLowerCase() === name.trim().toLowerCase(),
    );
  const valid = name.trim() && !duplicate;
  return (
    <Modal title={folder.id ? "폴더 편집" : "폴더 만들기"} close={close}>
      <form
        className="folderForm"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !removing)
            save({
              id:
                folder.id ||
                "folder:" +
                  crypto.getRandomValues(new Uint32Array(2)).join("-"),
              name: name.trim(),
              members,
            });
        }}
      >
        <div className="modalBody" ref={scrollEdges}>
          {removing ? (
            <p>
              ‘{folder.name}’ 폴더를 삭제합니다. 프로젝트와 파일, 대화 기록은
              그대로 유지됩니다.
            </p>
          ) : (
            <>
              <label>
                폴더 이름
                <input
                  data-initial-focus
                  aria-label="폴더 이름"
                  maxLength={60}
                  value={name}
                  placeholder="예: 개인 프로젝트"
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              {duplicate && (
                <small role="alert">이미 사용 중인 폴더 이름입니다.</small>
              )}
              <small>
                사이드바에서만 정리합니다. 선택한 프로젝트는 기존 폴더에서
                옮겨지며 실제 파일은 이동하지 않습니다.
              </small>
              {projects.map((p) => {
                const current = layout.folders.find(
                  (f) => f.id !== folder.id && f.members.includes(p.id),
                );
                return (
                  <label key={p.id} className="folderMember">
                    <input
                      aria-label={p.name + " 선택"}
                      type="checkbox"
                      checked={members.includes(p.id)}
                      onChange={() => setMembers(toggle(members, p.id))}
                    />
                    <span>
                      {p.name}
                      {p.id === selected && <small> · 현재</small>}
                      <small title={p.path}>{p.path}</small>
                    </span>
                    {current && <small>{current.name}</small>}
                  </label>
                );
              })}
            </>
          )}
        </div>
        <div className="buttons">
          {folder.id && !removing && (
            <button
              type="button"
              className="danger"
              onClick={() => remove(true)}
            >
              폴더 삭제
            </button>
          )}
          <span className="grow" />
          <button
            type="button"
            onClick={() => (removing ? remove(false) : close())}
          >
            취소
          </button>
          {removing ? (
            <button type="button" className="danger" onClick={() => save()}>
              폴더만 삭제
            </button>
          ) : (
            <button className="primary" disabled={!valid}>
              저장
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
