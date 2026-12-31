import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  ProviderStatus,
  ProviderInfo,
  LimitWindow,
  Thread,
  Activity,
} from "./types";
import { api } from "./bridge";
import { Modal, CopyButton } from "./ui";
import { scrollEdges } from "./scroll-edges";
import { ChartNoAxesColumn, ChevronRight, RefreshCw } from "lucide-react";

type Catalog = Record<string, ProviderInfo>;
type Readings = Record<string, ProviderStatus & { loading?: boolean }>;
type Services = {
  info: Catalog;
  names: Record<string, string>;
  status: Readings;
  refresh: (id: string) => void;
  now: number;
};
const Context = createContext<Services | null>(null);
export function useCatalog() {
  const value = useContext(Context);
  if (!value) throw Error("Provider catalog is missing");
  return value;
}

export function CatalogRoot({
  catalog,
  children,
}: {
  catalog?: Catalog;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<Readings>({});
  const [now, tick] = useState(() => Date.now() / 1000);
  const pending = useRef(new Set<string>());
  const checked = useRef(new Map<string, number>());
  const refresh = useCallback(async (id: string) => {
    if (pending.current.has(id)) return;
    pending.current.add(id);
    setStatus((prev) => ({ ...prev, [id]: { ...prev[id], loading: true } }));
    let result: ProviderStatus;
    try {
      result = await api().ProviderStatus(id);
    } catch {
      result = { note: "조회에 실패했습니다. 잠시 후 다시 시도하세요." };
    } finally {
      pending.current.delete(id);
    }
    checked.current.set(id, Date.now());
    tick(Date.now() / 1000);
    setStatus((prev) => ({ ...prev, [id]: result }));
  }, []);
  const source = JSON.stringify(catalog ?? {});
  const info = useMemo<Catalog>(() => JSON.parse(source), [source]);
  const names = useMemo(
    () =>
      Object.fromEntries(Object.entries(info).map(([id, p]) => [id, p.name])),
    [info],
  );
  useEffect(() => {
    function poll() {
      if (document.hidden) return;
      const time = Date.now();
      tick(time / 1000);
      for (const id of Object.keys(info))
        if (time - (checked.current.get(id) || 0) > 180000) void refresh(id);
    }
    const init = setTimeout(poll, 40);
    const timer = setInterval(poll, 30000);
    document.addEventListener("visibilitychange", poll);
    const off = window.runtime?.EventsOn("baton:limits", (id) => {
      if (Object.hasOwn(info, id)) void refresh(id);
    });
    return () => {
      clearTimeout(init);
      clearInterval(timer);
      off?.();
      document.removeEventListener("visibilitychange", poll);
    };
  }, [info, refresh]);
  const service = useMemo(
    () => ({ info, names, status, refresh, now }),
    [info, names, status, refresh, now],
  );
  return <Context.Provider value={service}>{children}</Context.Provider>;
}

const percent = (n: number) =>
  n > 0 && n < 0.1
    ? "<0.1%"
    : n.toLocaleString(undefined, { maximumFractionDigits: 1 }) + "%";
const time = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString("ko-KR", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const fresh = (w: LimitWindow, now: number) =>
  w.observed > now - 900 && (!w.reset || w.reset > now);
function Meter({ value }: { value: number }) {
  return (
    <span
      className={"meter " + (value <= 10 ? "low" : value <= 25 ? "warn" : "")}
      aria-hidden="true"
    >
      <span style={{ width: value + "%" }} />
    </span>
  );
}
function availability(s?: Readings[string]) {
  if (!s || s.loading) return { label: "확인 중…", hint: "사용량 확인 중…" };
  if (s.windows?.length || s.reason === "expired")
    return {
      label: "갱신 필요",
      hint: "최근 한도 기록이 만료됐습니다. 새 사용량이 보고되면 갱신됩니다.",
    };
  switch (s.reason) {
    case "awaiting_report":
      return {
        label: "보고 대기",
        hint: "아직 한도 수치가 전달되지 않았습니다. Claude Code에서 /usage로 확인하거나 아래 방법으로 상태 표시줄을 연결하세요.",
      };
    case "missing_cli":
      return {
        label: "설치 확인",
        hint: "CLI를 찾을 수 없습니다. 설치 상태와 PATH를 확인하세요.",
      };
    case "unsupported":
      return {
        label: "한도 미제공",
        hint: "이 제공자는 남은 한도를 공개하지 않습니다.",
      };
    case "unavailable":
      return {
        label: "조회 불가",
        hint: "한도를 확인하지 못했습니다. Codex에서 로그인 상태와 /status를 확인하세요.",
      };
    default:
      return { label: "조회 실패", hint: s.note || "잠시 후 다시 시도하세요." };
  }
}

export function UsageButton({ open }: { open: () => void }) {
  const { names, status, now } = useCatalog();
  return (
    <button
      className="usageButton"
      onClick={open}
      aria-label="사용량과 한도"
      title="사용량과 한도  ⌘⇧U"
    >
      <span className="usageHeading">
        <ChartNoAxesColumn size={15} />
        사용량과 한도
        <ChevronRight size={14} />
      </span>
      {Object.entries(names).map(([id, name]) => {
        const s = status[id];
        const limiting = s?.windows
          ?.filter((w) => fresh(w, now))
          .sort((a, b) => a.remaining - b.remaining)[0];
        return (
          <span
            className="usageLine"
            key={id}
            title={
              limiting
                ? limiting.scope + " · " + limiting.label
                : availability(s).hint
            }
          >
            <span>{name}</span>
            {limiting ? (
              <>
                <Meter value={limiting.remaining} />
                <b>{percent(limiting.remaining)} 남음</b>
              </>
            ) : (
              <small>{availability(s).label}</small>
            )}
          </span>
        );
      })}
    </button>
  );
}

function Account({ id }: { id: string }) {
  const { info, names, status, refresh, now } = useCatalog();
  const s = status[id];
  return (
    <section className="account">
      <header>
        <strong>{names[id]}</strong>
        <button
          className="mini icon"
          title="새로고침"
          aria-label={names[id] + " 한도 새로고침"}
          disabled={s?.loading}
          onClick={() => refresh(id)}
        >
          <RefreshCw className={s?.loading ? "status running" : ""} size={14} />
        </button>
      </header>
      {!s?.windows?.length && <p role="status">{availability(s).hint}</p>}
      {s?.windows?.map((w, i) => (
        <div key={w.scope + w.label + i} className="limitRow">
          <div>
            <span>
              {w.scope} · {w.label}
            </span>
            <strong>
              {fresh(w, now) ? percent(w.remaining) + " 남음" : "갱신 필요"}
            </strong>
          </div>
          {fresh(w, now) && <Meter value={w.remaining} />}
          <small>
            {w.reset ? time(w.reset) + " 초기화" : "초기화 시각 미제공"} ·{" "}
            {w.source} · {time(w.observed)} 확인
          </small>
        </div>
      ))}
      {info[id].statusLine && (
        <details>
          <summary>Claude Code 한도 연결 방법</summary>
          <p>
            기존 상태 표시줄이 없다면 ~/.claude/settings.json에 아래 항목을
            추가하세요. 이미 사용 중이라면 기존 설정을 유지하고 같은 JSON 입력을{" "}
            <code>baton statusline</code>에도 전달하세요.
          </p>
          <div className="configSnippet">
            <code>{statusLine}</code>
            <CopyButton text={statusLine} />
          </div>
          <p>
            연결 후 Claude Code에서 메시지를 보내고 여기서 새로고침하세요.
            계정에서 제공한 한도만 최대 15분간 표시합니다.
          </p>
        </details>
      )}
      {s?.models?.length ? (
        <details>
          <summary>사용 가능한 모델 {s.models.length}개</summary>
          {s.models.map((m) => (
            <div className="knownModel" key={m.id}>
              <code>{m.id}</code>
              <small>
                {m.default ? "기본 · " : ""}
                {m.levels?.join(", ")}
              </small>
            </div>
          ))}
        </details>
      ) : null}
    </section>
  );
}
const statusLine = JSON.stringify(
  {
    statusLine: {
      type: "command",
      command: "$HOME/.local/bin/baton statusline",
    },
  },
  null,
  2,
);

function totals(items: Activity[]) {
  const groups = new Map<
    string,
    {
      provider: string;
      model: string;
      input: number;
      output: number;
      calls: number;
      sub: number;
    }
  >();
  for (const a of items) {
    const model = a.usage?.model || a.model || "CLI 기본값";
    const key = a.provider + "/" + model;
    const g = groups.get(key) ?? {
      provider: a.provider,
      model,
      input: 0,
      output: 0,
      calls: 0,
      sub: 0,
    };
    if (a.usage) {
      g.input += a.usage.input_tokens;
      g.output += a.usage.output_tokens;
      g.calls++;
      if (a.parent) g.sub++;
    }
    groups.set(key, g);
  }
  return [...groups.values()];
}
export function UsageModal({
  thread,
  close,
}: {
  thread?: Thread;
  close: () => void;
}) {
  const { names } = useCatalog();
  const rows = totals(thread?.activities || []);
  return (
    <Modal title="사용량과 한도" close={close}>
      <div className="modalBody capacity" ref={scrollEdges}>
        <p>
          사이드바에는 각 제공자가 보고한 한도 중 가장 적게 남은 비율을
          표시합니다. 공용 한도는 여러 모델이 함께 사용합니다.
        </p>
        {Object.keys(names).map((id) => (
          <Account key={id} id={id} />
        ))}
        <h3>선택한 대화의 최근 실행</h3>
        {rows.length ? (
          <>
            <table>
              <thead>
                <tr>
                  <th>모델</th>
                  <th>응답</th>
                  <th>입력</th>
                  <th>출력</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.provider + "/" + r.model}>
                    <td>
                      {names[r.provider] || r.provider} · {r.model}
                      <small>서브에이전트 응답 {r.sub}건</small>
                    </td>
                    <td>{r.calls}</td>
                    <td>{r.calls ? r.input.toLocaleString() : "—"}</td>
                    <td>{r.calls ? r.output.toLocaleString() : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <small>
              입력과 출력은 토큰 단위입니다. 사용량을 보고한 응답만 집계하며
              실제 모델을 알 수 없을 때는 설정값을 표시합니다. 캐시 처리와 과금
              방식은 제공자마다 다릅니다.
            </small>
          </>
        ) : (
          <p>대화를 선택하면 모델별 입력과 출력 토큰을 볼 수 있습니다.</p>
        )}
      </div>
    </Modal>
  );
}
