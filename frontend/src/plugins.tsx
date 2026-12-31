import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Globe,
  RefreshCw,
  Search,
  SquareTerminal,
  ShieldCheck,
} from "lucide-react";
import { api, errorText, type PluginAction, type PluginPage } from "./bridge";
import { useCatalog } from "./catalog";
import { Modal } from "./ui";
import { scrollEdges } from "./scroll-edges";
import "./plugins.css";

const actions = {
  install: "설치",
  remove: "삭제",
  enable: "활성화",
  disable: "비활성화",
  update: "업데이트",
};
type Props = {
  project?: string;
  close: () => void;
  launch: (kind: string) => void;
};
const pageSize = 32;

export default function Plugins({ project, close, launch }: Props) {
  const { info } = useCatalog();
  const services = Object.keys(info)
    .filter((key) => info[key].plugins)
    .sort();
  const [provider, select] = useState(() =>
    services.includes("codex") ? "codex" : services[0],
  );
  const browser = info[provider]?.chrome;
  const [full, market] = useState(false);
  const [query, search] = useState("");
  const [offset, jump] = useState(0);
  const [revision, refresh] = useState(0);
  const [page, setPage] = useState<PluginPage>();
  const [error, fail] = useState("");
  const [notice, notify] = useState("");
  const [busy, mutating] = useState(false);
  const [loading, setLoading] = useState(true);
  const serial = useRef(Promise.resolve());
  const seen = useRef(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setPage(undefined);
    fail("");
    const timer = setTimeout(
      () => {
        serial.current = serial.current.then(async () => {
          if (!alive) return;
          try {
            const data = await api().PluginPage(
              provider,
              full,
              query,
              offset,
              seen.current !== revision,
            );
            seen.current = revision;
            if (!alive) return;
            if (offset > 0 && offset >= data.total) {
              jump(0);
              return;
            }
            setPage(data);
          } catch (e) {
            if (alive) fail(errorText(e));
          } finally {
            if (alive) setLoading(false);
          }
        });
      },
      query ? 180 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [provider, full, query, offset, revision]);
  function reset() {
    jump(0);
    notify("");
    fail("");
  }
  async function apply(
    id: string,
    verb: PluginAction,
    source: string = provider,
  ) {
    if (loading || busy) return;
    mutating(true);
    fail("");
    notify("");
    try {
      if (await api().ChangePlugin(source, id, verb)) {
        notify(
          id +
            " · " +
            actions[verb] +
            " 요청이 완료됐습니다. 변경 사항은 새 CLI 세션에서 확인하세요.",
        );
        refresh((v) => v + 1);
      }
    } catch (e) {
      fail(errorText(e));
    } finally {
      mutating(false);
    }
  }
  const locked = busy || loading;
  const extension = browser === "extension";
  const connector = page?.package ?? "";
  return (
    <Modal
      wide
      title="플러그인과 Chrome"
      close={() => {
        if (!busy) close();
      }}
      hideClose={busy}
    >
      <div className="pluginSheet">
        <div className="pluginNav">
          {services.map((id) => (
            <button
              key={id}
              disabled={busy}
              aria-pressed={provider === id}
              onClick={() => {
                select(id);
                reset();
              }}
            >
              {info[id].name}
            </button>
          ))}
          <span className="grow" />
          <button
            className="icon"
            aria-label="플러그인 새로고침"
            title="새로고침"
            disabled={locked}
            onClick={() => {
              reset();
              refresh((v) => v + 1);
            }}
          >
            <RefreshCw size={16} />
          </button>
        </div>
        {browser && (
          <div className="chromeCard">
            <Globe size={19} />
            <div>
              <strong>
                {extension ? "Claude in Chrome" : "Chrome DevTools MCP"}
              </strong>
              <p>
                {extension
                  ? "Claude 확장 프로그램과 로그인한 Chrome을 사용합니다. 새 탭에서 /chrome으로 연결과 사이트 권한을 확인하세요."
                  : page?.connector
                    ? "임시 Chrome 프로필을 사용합니다. 새 터미널에서 /mcp로 서버 연결을 확인하세요."
                    : "Codex용 임시 Chrome 프로필을 사용합니다. Baton 전용 도구를 설치하려면 npm이 필요합니다."}
              </p>
              <small>
                {extension
                  ? provider + " --chrome"
                  : page?.connector === "system"
                    ? "시스템 도구 감지"
                    : connector + (page?.connector ? " · 설치됨" : "")}{" "}
                · {project || "프로젝트를 먼저 선택하세요"}
              </small>
            </div>
            <div className="pluginActions">
              {!extension && !page?.connector ? (
                <button
                  disabled={locked || !connector}
                  className="primary"
                  onClick={() => void apply(connector, "install", "connector")}
                >
                  도구 설치
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={!project || locked}
                  onClick={() => launch(provider + "-chrome")}
                >
                  <SquareTerminal size={15} />
                  Chrome 세션 열기
                </button>
              )}
              {!extension && page?.connector === "baton" && (
                <button
                  disabled={locked}
                  onClick={() => void apply(connector, "remove", "connector")}
                >
                  도구 삭제
                </button>
              )}
            </div>
          </div>
        )}
        <div className="pluginNav filter">
          <button
            disabled={busy}
            aria-pressed={!full}
            onClick={() => {
              market(false);
              reset();
            }}
          >
            설치됨 {page?.installed}
          </button>
          <button
            disabled={busy}
            aria-pressed={full}
            onClick={() => {
              market(true);
              reset();
            }}
          >
            마켓플레이스
          </button>
          <label>
            <Search size={15} />
            <input
              type="search"
              data-initial-focus
              aria-label="플러그인 검색"
              placeholder="이름, 출처 또는 설명 검색"
              maxLength={120}
              disabled={busy}
              value={query}
              onChange={(e) => {
                search(e.target.value);
                reset();
              }}
            />
          </label>
        </div>
        {error && (
          <div className="warning" role="alert">
            {error}
          </div>
        )}
        {(notice || busy) && (
          <small role="status" className="pluginNotice">
            {busy ? "변경을 확인하고 있습니다…" : notice}
          </small>
        )}
        <div
          ref={scrollEdges}
          className="pluginResults"
          key={[provider, query, full, offset].join("/")}
          aria-busy={locked}
        >
          {loading ? (
            <p role="status">
              CLI에서 {full ? "마켓플레이스" : "설치 목록"} 불러오는 중…
            </p>
          ) : page && !page.total ? (
            <p>
              {full
                ? "검색 결과가 없습니다. 다른 검색어로 시도하세요."
                : "설치된 항목이 없습니다. 마켓플레이스에서 검색하세요."}
            </p>
          ) : (
            page?.items.map((item) => {
              const [name, source] = item.id.split("@");
              return (
                <section
                  className="pluginItem"
                  key={item.id}
                  aria-label={item.id}
                >
                  <div>
                    <strong>{name}</strong>
                    {item.installed && (
                      <span className={item.enabled ? "enabled" : ""}>
                        {item.enabled ? "활성" : "비활성"}
                      </span>
                    )}
                    <small>
                      {source}
                      {item.version ? " · " + item.version : ""}
                    </small>
                    {item.description && <p>{item.description}</p>}
                  </div>
                  <div className="pluginActions">
                    {item.actions?.length ? (
                      item.actions.map((verb) => (
                        <button
                          key={verb}
                          disabled={locked}
                          className={verb === "remove" ? "remove" : ""}
                          onClick={() => void apply(item.id, verb)}
                        >
                          {actions[verb]}
                        </button>
                      ))
                    ) : (
                      <small>CLI 관리</small>
                    )}
                  </div>
                </section>
              );
            })
          )}
        </div>
        <div className="pluginFoot">
          <ShieldCheck size={15} />
          <small>
            사용자 전체에 적용됩니다. 플러그인 활성 상태와 브라우저 연결은
            별개입니다.
          </small>
          <span className="grow" />
          {page && (
            <small>
              {page.total ? offset + 1 : 0}–{offset + page.items.length} /{" "}
              {page.total.toLocaleString()}
            </small>
          )}
          <button
            disabled={locked || !offset}
            className="icon"
            aria-label="이전 결과"
            onClick={() => jump(offset - pageSize)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            disabled={locked || offset + pageSize >= (page?.total || 0)}
            className="icon"
            aria-label="다음 결과"
            onClick={() => jump(offset + pageSize)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </Modal>
  );
}
