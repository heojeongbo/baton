import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ChevronUp,
  FileText,
  Folder,
  RefreshCw,
} from "lucide-react";
import { api, errorText, type Entry } from "./bridge";
import type { Project } from "./types";
import { Code, CopyButton, Modal, Prose } from "./ui";
import { Diagram } from "./diagram";
import { scrollEdges } from "./scroll-edges";

function relative(base: string, href: string) {
  const parts = base.split("/").slice(0, -1);
  const target = decodeURIComponent(href.split("#")[0]);
  if (!target || target.startsWith("/") || /[:\\]/.test(target))
    throw Error("프로젝트 안의 문서만 열 수 있습니다.");
  for (const part of target.split("/")) {
    if (part === "." || !part) continue;
    if (part === "..") {
      if (!parts.length) throw Error("프로젝트 밖의 경로입니다.");
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}

type Location = { dir: string; file: string };
const initial: Location = { dir: ".", file: "" };
export default function Documents({
  project,
  close,
}: {
  project: Project;
  close: () => void;
}) {
  const [history, travel] = useState<Location[]>([initial]);
  const { dir, file } = history[history.length - 1];
  const [listing, setListing] = useState<{
    items: Entry[];
    partial: boolean;
  }>();
  const [filter, setFilter] = useState("");
  const [body, setBody] = useState<string>();
  const [raw, setRaw] = useState(false);
  const [version, refresh] = useState(0);
  const [error, fail] = useState("");
  function go(next: Location) {
    fail("");
    setFilter("");
    setRaw(false);
    if (file !== next.file) setBody(undefined);
    if (dir !== next.dir) setListing(undefined);
    if (dir !== next.dir || file !== next.file)
      travel((old) => [...old.slice(-49), next]);
  }
  function open(path: string) {
    const folder = path.split("/").slice(0, -1).join("/") || ".";
    go({ dir: folder, file: path });
  }
  function back() {
    setFilter("");
    fail("");
    setRaw(false);
    setBody(undefined);
    if (history.at(-2)?.dir !== dir) setListing(undefined);
    travel((old) => old.slice(0, -1));
  }
  useEffect(() => {
    let active = true;
    api()
      .DocumentEntries(project.id, dir)
      .then((v) => {
        if (active) setListing(v);
      })
      .catch((e) => {
        if (active) {
          fail(errorText(e));
          setListing({ items: [], partial: false });
        }
      });
    return () => {
      active = false;
    };
  }, [project.id, dir, version]);
  useEffect(() => {
    if (!file) return;
    let active = true;
    api()
      .ReadDocument(project.id, file)
      .then((v) => {
        if (active) setBody(v);
      })
      .catch((e) => {
        if (active) fail(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [project.id, file, version]);
  const items = listing?.items.filter((item) =>
    item.name.toLowerCase().includes(filter.toLowerCase()),
  );
  const ext = file.split(".").at(-1)?.toLowerCase() || "";
  const diagram = ["mermaid", "mmd"].includes(ext);
  const markdown = ["md", "markdown", "mdx"].includes(ext);
  const oversized = (body?.length ?? 0) > 96000;
  return (
    <Modal title={project.name + " · 프로젝트 문서"} close={close} wide>
      <div className="reader">
        <nav>
          <div className="readerPath">
            <button
              aria-label="이전 위치"
              title="이전 위치"
              className="icon mini"
              disabled={history.length < 2}
              onClick={back}
            >
              <ArrowLeft size={16} />
            </button>
            <strong title={dir}>{dir === "." ? project.name : dir}</strong>
            <button
              aria-label="상위 폴더"
              title="상위 폴더"
              className="icon mini"
              disabled={dir === "."}
              onClick={() =>
                go({
                  dir: dir.split("/").slice(0, -1).join("/") || ".",
                  file: "",
                })
              }
            >
              <ChevronUp size={16} />
            </button>
          </div>
          <input
            className="search"
            aria-label="문서 필터"
            placeholder="이 폴더에서 찾기"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div ref={scrollEdges} className="readerList" key={dir}>
            {items?.map((item) => {
              const path = (dir === "." ? "" : dir + "/") + item.name;
              const Icon = item.directory ? Folder : FileText;
              return (
                <button
                  key={path}
                  aria-current={file === path ? "page" : undefined}
                  title={path}
                  onClick={() =>
                    item.directory ? go({ dir: path, file: "" }) : open(path)
                  }
                >
                  <Icon size={15} />
                  <span>{item.name}</span>
                </button>
              );
            })}
            <small>
              {!items
                ? "목록 불러오는 중…"
                : !items.length
                  ? "표시할 문서가 없습니다."
                  : ""}
            </small>
            {listing?.partial && (
              <small>큰 폴더의 첫 1,500개 항목만 검사했습니다.</small>
            )}
          </div>
        </nav>
        <div className="readerPane">
          <div className="readerTools">
            <strong title={file}>{file || "문서 보기"}</strong>
            {body !== undefined && (
              <>
                {(diagram || markdown) && !oversized && (
                  <button aria-pressed={raw} onClick={() => setRaw(!raw)}>
                    {raw ? "미리보기" : "원문"}
                  </button>
                )}
                <CopyButton text={body} label="복사" />
              </>
            )}
            <button
              className="icon mini"
              title="새로고침"
              aria-label="문서 새로고침"
              onClick={() => {
                fail("");
                setBody(undefined);
                refresh((n) => n + 1);
              }}
            >
              <RefreshCw size={15} />
            </button>
          </div>
          {error && (
            <div className="warning" role="alert">
              {error}
            </div>
          )}
          <div
            className="readerScroll"
            ref={scrollEdges}
            key={file + String(raw)}
          >
            {!file ? (
              <div className="readerWelcome">
                <FileText size={34} />
                <strong>열어볼 파일을 선택하세요</strong>
                <span>Markdown · Mermaid · 텍스트 · JSON · YAML · TOML</span>
                <small>읽기 전용 · UTF-8 · 최대 512 KiB</small>
              </div>
            ) : body === undefined ? (
              !error && "불러오는 중…"
            ) : !body ? (
              <div className="empty">빈 문서입니다.</div>
            ) : oversized ? (
              <>
                <small>긴 문서는 원문으로 표시합니다.</small>
                <pre className="readerRaw">{body}</pre>
              </>
            ) : !raw && markdown ? (
              <div className="readerText">
                <Prose
                  text={body}
                  openFile={(href) => {
                    try {
                      open(relative(file, href));
                    } catch (e) {
                      fail(errorText(e));
                    }
                  }}
                />
              </div>
            ) : !raw && diagram ? (
              <Diagram source={body} key={body} />
            ) : (
              <div className="readerRaw">
                <Code text={body} language={markdown ? "markdown" : ext} />
              </div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
