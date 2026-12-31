import {
  memo,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Check,
  Copy,
  X,
  LoaderCircle,
  CircleDot,
  CirclePause,
  CircleAlert,
  CircleStop,
} from "lucide-react";

import { statusText } from "./bridge";
import type { Status } from "./types";

export function StatusIcon({
  status,
  size = 16,
}: {
  status: Status;
  size?: number;
}) {
  const Icon =
    status === "completed"
      ? Check
      : status === "paused"
        ? CirclePause
        : status === "running" || status === "stopping"
          ? LoaderCircle
          : status === "failed" || status === "blocked"
            ? CircleAlert
            : status === "stopped"
              ? CircleStop
              : CircleDot;
  return (
    <Icon
      size={size}
      className={"status " + status}
      aria-label={statusText[status]}
    />
  );
}

export function Modal({
  title,
  close,
  children,
  wide = false,
  hideClose = false,
  restoreFocus,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
  hideClose?: boolean;
  restoreFocus?: RefObject<boolean>;
}) {
  const el = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = el.current;
    const previous = document.activeElement;
    d?.showModal();
    d?.querySelector<HTMLElement>(
      "input.search, [data-initial-focus], .workspaceForm input",
    )?.focus();
    return () => {
      d?.close();
      if (
        restoreFocus?.current !== false &&
        previous instanceof HTMLElement &&
        previous.isConnected
      )
        previous.focus({ preventScroll: true });
    };
  }, [restoreFocus]);
  return (
    <dialog
      ref={el}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-label={title}
      onClick={(e) => {
        if (e.currentTarget === e.target) close();
      }}
    >
      <section>
        <div className="dialogHead">
          <strong>{title}</strong>
          {!hideClose && (
            <button aria-label="닫기" className="icon" onClick={close}>
              <X />
            </button>
          )}
        </div>
        {children}
      </section>
    </dialog>
  );
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const [result, setResult] = useState("");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      if (!(await window.runtime.ClipboardSetText(text))) throw Error();
      setResult("복사됨");
    } catch {
      setResult("복사 실패");
    }
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setResult(""), 1600);
  }
  return (
    <button
      className="copy"
      aria-label={label || "복사"}
      title={result || "복사"}
      onClick={() => void copy()}
    >
      {result === "복사됨" ? <Check size={14} /> : <Copy size={14} />}
      {result || label}
    </button>
  );
}

const Highlighted = lazy(() =>
  import("./code").then((m) => ({ default: m.Code })),
);
export const Code = memo(function Code(props: {
  text: string;
  language: string;
  patch?: boolean;
  annotate?: (line: string) => void;
}) {
  return (
    <Suspense fallback={<pre className="source placeholder">{props.text}</pre>}>
      <Highlighted {...props} />
    </Suspense>
  );
});
const MarkdownView = lazy(() => import("./prose"));
export const Prose = memo(function Prose({
  text,
  openFile,
}: {
  text: string;
  openFile?: (href: string) => void;
}) {
  return (
    <Suspense fallback={<div className="prose pendingText">{text}</div>}>
      <MarkdownView text={text} openFile={openFile} />
    </Suspense>
  );
});
