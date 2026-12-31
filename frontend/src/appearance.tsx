import { useLayoutEffect, useState } from "react";
import { Check, RotateCcw } from "lucide-react";
import { Modal } from "./ui";
import { scrollEdges } from "./scroll-edges";

const families = {
  sans: {
    name: "Inter · Pretendard",
    css: "Inter, Pretendard, -apple-system, sans-serif",
  },
  pixel: {
    name: "Geist Pixel",
    css: '"Geist Pixel", Pretendard, -apple-system, sans-serif',
  },
  system: {
    name: "시스템",
    css: "-apple-system, BlinkMacSystemFont, sans-serif",
  },
  mono: {
    name: "시스템 고정폭",
    css: '"SFMono-Regular", ui-monospace, Menlo, Pretendard, monospace',
  },
};
type Family = keyof typeof families;
type Style = { font: Family; size: number };
const groups = [
  { id: "ui", title: "인터페이스", min: 12, max: 16 },
  { id: "chat", title: "대화 · 입력창", min: 12, max: 19 },
  { id: "code", title: "코드 · YAML", min: 11, max: 18 },
] as const;
type Appearance = Record<(typeof groups)[number]["id"], Style>;
const standard: Appearance = {
  ui: { font: "sans", size: 13 },
  chat: { font: "sans", size: 14 },
  code: { font: "mono", size: 12 },
};
const storage = "baton-appearance-v1";

function read(): Appearance {
  try {
    const input = JSON.parse(localStorage.getItem(storage) || "null");
    if (
      groups.every(({ id, min, max }) => {
        const v = input?.[id];
        return (
          v &&
          typeof v.font === "string" &&
          Object.hasOwn(families, v.font) &&
          Number.isInteger(v.size) &&
          v.size >= min &&
          v.size <= max
        );
      })
    )
      return input;
  } catch {
    /* Browsing data may be disabled. */
  }
  return standard;
}

export function useAppearance() {
  const [saved, setSaved] = useState<Appearance>(read);
  const [preview, show] = useState<Appearance>();
  const view = preview ?? saved;
  useLayoutEffect(() => {
    const el = document.documentElement;
    for (const { id } of groups) {
      el.style.setProperty("--" + id + "-font", families[view[id].font].css);
      el.style.setProperty("--" + id + "-size", view[id].size + "px");
    }
  }, [view]);
  function save() {
    if (preview) {
      localStorage.setItem(storage, JSON.stringify(preview));
      setSaved(preview);
    }
    show(undefined);
  }
  return {
    open: () => show(saved),
    dialog: preview ? (
      <AppearanceDialog
        value={preview}
        change={show}
        close={() => show(undefined)}
        save={save}
      />
    ) : null,
  };
}
function AppearanceDialog({
  value,
  change,
  close,
  save,
}: {
  value: Appearance;
  change: (v: Appearance) => void;
  close: () => void;
  save: () => void;
}) {
  const [error, setError] = useState(false);
  const pixel = groups.every((g) => value[g.id].font === "pixel");
  function preset(all: boolean) {
    const next = { ...value };
    for (const { id } of groups)
      next[id] = { ...value[id], font: all ? "pixel" : standard[id].font };
    change(next);
  }
  return (
    <Modal title="글꼴과 크기" close={close}>
      <div className="modalBody appearance" ref={scrollEdges}>
        <div className="typePresets">
          <button
            aria-pressed={groups.every(
              (g) => value[g.id].font === standard[g.id].font,
            )}
            onClick={() => preset(false)}
          >
            기본 조합
          </button>
          <button aria-pressed={pixel} onClick={() => preset(true)}>
            {pixel && <Check size={14} />}전체 Geist Pixel
          </button>
        </div>
        <div className="typeSample">
          <strong>Review · Claude Code</strong>
          <p>로그인 세션과 만료 시간을 확인했어요. Ready for review.</p>
          <code>const remaining = limit - used;</code>
        </div>
        <p>
          Geist Pixel에 없는 한글은 Pretendard로 표시합니다. 크기와 글꼴은 이
          Mac의 모든 프로젝트에 적용됩니다.
        </p>
        {groups.map(({ id, title, min, max }) => {
          const item = value[id];
          function patch(delta: Partial<Style>) {
            change({ ...value, [id]: { ...item, ...delta } });
          }
          return (
            <div className="typeControl" key={id}>
              <label htmlFor={"select-" + id}>{title}</label>
              <select
                id={"select-" + id}
                value={item.font}
                onChange={(e) => patch({ font: e.target.value as Family })}
              >
                {Object.entries(families).map(([k, f]) => (
                  <option key={k} value={k}>
                    {f.name}
                  </option>
                ))}
              </select>
              <input
                aria-label={title + " 크기"}
                type="range"
                min={min}
                max={max}
                value={item.size}
                onChange={(e) => patch({ size: Number(e.target.value) })}
              />
              <output>{item.size}px</output>
            </div>
          );
        })}
        {error && (
          <p role="alert">
            설정을 저장할 수 없습니다. 앱의 로컬 저장소를 확인하세요.
          </p>
        )}
      </div>
      <div className="buttons appearanceFoot">
        <button onClick={() => change(standard)}>
          <RotateCcw size={14} />
          초기화
        </button>
        <div className="grow" />
        <button onClick={close}>취소</button>
        <button
          className="primary"
          onClick={() => {
            try {
              save();
            } catch {
              setError(true);
            }
          }}
        >
          저장
        </button>
      </div>
    </Modal>
  );
}
