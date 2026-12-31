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
type Style = { font: Family; size: number; spacing?: number };
const groups = [
  { id: "ui", title: "인터페이스", min: 12, max: 18 },
  { id: "sidebar", title: "사이드바", min: 11, max: 18 },
  { id: "title", title: "메인 제목", min: 18, max: 36 },
  { id: "chat", title: "대화", min: 12, max: 24 },
  { id: "composer", title: "입력창", min: 12, max: 24 },
  { id: "code", title: "코드 · YAML", min: 11, max: 24 },
  { id: "terminal", title: "터미널", min: 10, max: 22 },
  { id: "doc", title: "문서", min: 12, max: 26 },
  { id: "inspector", title: "진행 상황", min: 11, max: 18 },
  { id: "label", title: "보조 문구", min: 10, max: 16 },
  { id: "accent", title: "강조 · 숫자", min: 10, max: 18 },
] as const;
type Group = (typeof groups)[number];
type Appearance = Record<Group["id"], Style>;
const standard: Appearance = {
  ui: { font: "sans", size: 13 },
  sidebar: { font: "sans", size: 13 },
  title: { font: "sans", size: 28 },
  chat: { font: "sans", size: 14, spacing: 170 },
  composer: { font: "sans", size: 15, spacing: 155 },
  code: { font: "mono", size: 12, spacing: 175 },
  terminal: { font: "mono", size: 13, spacing: 120 },
  doc: { font: "sans", size: 14, spacing: 165 },
  inspector: { font: "sans", size: 13 },
  label: { font: "sans", size: 12 },
  accent: { font: "pixel", size: 13 },
};
const storage = "baton-appearance-v2";
function spacingRange(id: Group["id"]) {
  return id === "terminal" ? { min: 100, max: 170 } : { min: 120, max: 220 };
}

function isFamily(value: unknown): value is Family {
  return typeof value === "string" && Object.hasOwn(families, value);
}
function bounded(
  value: unknown,
  { min, max }: { min: number; max: number },
  fallback: number,
) {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : fallback;
}

function read(): Appearance {
  try {
    const saved = localStorage.getItem(storage);
    const input: unknown = JSON.parse(
      saved ?? localStorage.getItem("baton-appearance-v1") ?? "null",
    );
    if (!input || typeof input !== "object") return standard;
    const next = { ...standard };
    for (const group of groups) {
      const row = (input as Record<string, unknown>)[group.id];
      if (!row || typeof row !== "object") continue;
      const data = row as Record<string, unknown>;
      const base = standard[group.id];
      next[group.id] = {
        font: isFamily(data.font) ? data.font : base.font,
        size: bounded(data.size, group, base.size),
        spacing:
          base.spacing &&
          bounded(data.spacing, spacingRange(group.id), base.spacing),
      };
    }
    if (saved === null) {
      // In v1 these regions inherited UI settings, and the input was one pixel larger than chat.
      next.sidebar = next.inspector = next.ui;
      next.label = { font: next.ui.font, size: Math.min(next.ui.size - 1, 16) };
      next.title = { ...standard.title, font: next.ui.font };
      if (
        [next.ui, next.chat, next.code].every((style) => style.font === "pixel")
      )
        next.terminal = { ...standard.terminal, font: "pixel" };
      next.doc = {
        ...standard.doc,
        font: next.chat.font,
        size: next.chat.size,
      };
      next.composer = {
        ...standard.composer,
        font: next.chat.font,
        size: Math.min(next.chat.size + 1, 24),
      };
    }
    return next;
  } catch {
    // Storage may be disabled or contain malformed data.
    return standard;
  }
}

export function useAppearance() {
  const [saved, setSaved] = useState<Appearance>(read);
  const [preview, show] = useState<Appearance>();
  const view = preview ?? saved;
  useLayoutEffect(() => {
    const el = document.documentElement;
    for (const { id } of groups) {
      const { font, size, spacing } = view[id];
      el.style.setProperty("--" + id + "-font", families[font].css);
      el.style.setProperty("--" + id + "-size", size + "px");
      if (spacing)
        el.style.setProperty("--" + id + "-line", String(spacing / 100));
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
    view,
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

function TypeControl({
  group,
  item,
  change,
}: {
  group: Group;
  item: Style;
  change: (style: Style) => void;
}) {
  const { id, title, min, max } = group;
  const [digits, edit] = useState<string>();
  function patch(delta: Partial<Style>) {
    change({ ...item, ...delta });
  }
  return (
    <div className="typeControl">
      <label htmlFor={"select-" + id}>{title}</label>
      <select
        id={"select-" + id}
        value={item.font}
        onChange={(e) => {
          const font = e.target.value;
          if (isFamily(font)) patch({ font });
        }}
      >
        {Object.entries(families).map(([k, f]) => (
          <option key={k} value={k}>
            {f.name}
          </option>
        ))}
      </select>
      <input
        id={"size-" + id}
        aria-label={title + " 크기"}
        type="range"
        min={min}
        max={max}
        value={item.size}
        aria-valuetext={item.size + "px"}
        onChange={(e) => patch({ size: e.target.valueAsNumber })}
      />
      <div className="sizeInput">
        <input
          id={"number-" + id}
          type="number"
          aria-label={title + " 직접 입력"}
          value={digits ?? item.size}
          min={min}
          max={max}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            edit(e.target.value);
            const size = e.target.valueAsNumber;
            if (Number.isInteger(size) && size >= min && size <= max)
              patch({ size });
          }}
          onBlur={(e) => {
            const size = e.target.valueAsNumber;
            if (Number.isFinite(size) && size !== item.size)
              patch({ size: Math.min(max, Math.max(min, Math.round(size))) });
            edit(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        <span>px</span>
      </div>
      {item.spacing !== undefined && (
        <>
          <label className="spacingLabel" htmlFor={"spacing-" + id}>
            줄 간격
          </label>
          <input
            id={"spacing-" + id}
            type="range"
            aria-label={title + " 줄 간격"}
            {...spacingRange(id)}
            step={5}
            value={item.spacing}
            aria-valuetext={item.spacing + "%"}
            onChange={(e) => patch({ spacing: e.target.valueAsNumber })}
          />
          <output htmlFor={"spacing-" + id}>{item.spacing}%</output>
        </>
      )}
    </div>
  );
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
    <Modal title="글꼴과 크기" close={close} wide>
      <div className="appearance">
        <div className="typeGuide" ref={scrollEdges}>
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
            <div className="sampleProject">프로젝트 · Atlas</div>
            <strong>코드 리뷰</strong>
            <div className="sampleActivity">
              Claude Code <time>0:15</time>
            </div>
            <p>테스트를 통과했어요. Ready!</p>
            <code>return session.valid;</code>
            <div className="sampleTerminal">$ baton usage</div>
            <div className="sampleDoc">README.md · 시작하기</div>
            <div className="sampleInput">메시지 입력</div>
          </div>
          <small>
            이 Mac의 모든 프로젝트에 적용됩니다. Geist Pixel에 없는 한글은
            Pretendard로 표시합니다. 터미널은 고정폭 글꼴을 권장합니다.
          </small>
        </div>
        <div className="typeControls" ref={scrollEdges}>
          {groups.map((group) => (
            <TypeControl
              key={group.id}
              group={group}
              item={value[group.id]}
              change={(item) => change({ ...value, [group.id]: item })}
            />
          ))}
        </div>
      </div>
      <div className="buttons appearanceFoot">
        <button onClick={() => change(standard)}>
          <RotateCcw size={14} />
          초기화
        </button>
        {error && (
          <small role="alert">
            설정 저장에 실패했습니다. 로컬 저장소를 확인하세요.
          </small>
        )}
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
