import { DiagramViewer } from "./diagram";
import { terminalDiagram } from "./mermaid-source";
import { Workflow } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, errorText } from "./bridge";

const readRetryDelays = [300, 600, 1200];

function display() {
  const theme = getComputedStyle(document.documentElement);
  const value = (name: string) => theme.getPropertyValue(name).trim();
  return {
    fontFamily: value("--terminal-font") || "Menlo, monospace",
    fontSize: parseFloat(value("--terminal-size")) || 13,
    lineHeight: parseFloat(value("--terminal-line")) || 1.2,
    theme: {
      background: value("--bg"),
      foreground: value("--ink"),
      cursor: value("--blue"),
      selectionBackground: "#599af455",
    },
  };
}

// The PTY stays in Go. Only visible panes keep a renderer or request output.
export default function Console({
  id,
  rendered,
  focusRequest,
  onExit,
}: {
  id: string;
  rendered: Map<string, number>;
  focusRequest?: number;
  onExit: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const xterm = useRef<Terminal | null>(null);
  const [error, fail] = useState("");
  const [interruption, interrupt] = useState<{
    message: string;
    retry: () => void;
  }>();
  const [diagram, detect] = useState("");
  const [preview, show] = useState("");

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let live = true;
    let ended = false;
    let offset = 0;
    const historyEnd = rendered.get(id) ?? 0;
    let replaying = false;
    let reading = false;
    let failures = 0;
    let timer = 0;
    let frame = 0;
    let idle = 20;
    let pending = Promise.resolve();
    let scanTimer = 0;
    const term = new Terminal({
      ...display(),
      scrollback: 1500,
      allowProposedApi: false,
      allowTransparency: false,
      linkHandler: null,
      scrollOnUserInput: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    xterm.current = term;
    function scan() {
      scanTimer = 0;
      if (!live) return;
      const buffer = term.buffer.active;
      const lines: string[] = [];
      let length = 0;
      // Join soft wraps before interpreting Mermaid. Only scan a bounded recent
      // window after output changes, including the final chunk of an exited PTY.
      const start = Math.max(0, buffer.length - 360);
      for (let i = buffer.length - 1; i >= start && length < 48000; i--) {
        const row = buffer.getLine(i);
        if (!row) continue;
        const line = row.translateToString(!buffer.getLine(i + 1)?.isWrapped);
        lines.push((row.isWrapped ? "" : "\n") + line);
        length += line.length;
      }
      const source = terminalDiagram(lines.reverse().join(""));
      if (source) detect(source);
    }
    const report = (e: unknown) => {
      if (live && !ended) fail(errorText(e));
    };
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (live && el.clientWidth > 20 && el.clientHeight > 20) fit.fit();
      });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    const update = () => {
      term.options = display();
      resize();
    };
    const observerTheme = new MutationObserver(update);
    observerTheme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style"],
    });
    const scheme = matchMedia("(prefers-color-scheme:dark)");
    scheme.addEventListener("change", update);
    term.onResize(({ cols, rows }) => {
      if (!ended) void api().ResizeTerminal(id, cols, rows).catch(report);
    });
    // Keep command shortcuts available to macOS. Ctrl-C still interrupts the PTY.
    term.attachCustomKeyEventHandler((e) => !e.metaKey);
    function schedule(ms: number) {
      clearTimeout(timer);
      if (live && !ended && !document.hidden)
        timer = window.setTimeout(read, ms);
    }
    async function read() {
      if (!live || ended || reading || document.hidden) return;
      reading = true;
      try {
        const chunk = await api().ReadTerminal(id, offset);
        if (!live) return;
        const data = chunk.data
          ? Uint8Array.from(atob(chunk.data), (s) => s.charCodeAt(0))
          : undefined;
        if (failures) {
          failures = 0;
          term.options.disableStdin = false;
          interrupt(undefined);
        }
        offset = chunk.offset;
        if (chunk.truncated)
          term.writeln("\r\n[Earlier output was discarded]\r\n");
        if (data) {
          // xterm sends cursor and capability replies through onData. Never
          // send them twice when restoring an unmounted tab from the ring.
          const replay = Math.min(
            data.length,
            Math.max(0, historyEnd - (offset - data.length)),
          );
          if (replay) {
            replaying = true;
            await new Promise<void>((resolve) =>
              term.write(data.subarray(0, replay), resolve),
            );
            replaying = false;
          }
          if (live && replay < data.length) {
            await new Promise<void>((resolve) =>
              term.write(data.subarray(replay), resolve),
            );
            if (live) rendered.set(id, offset);
          }
          if (live && !scanTimer) scanTimer = window.setTimeout(scan, 260);
        }
        if (!live) return;
        if (chunk.exited) {
          ended = true;
          term.options.disableStdin = true;
          onExit();
          return;
        }
        idle = chunk.data ? 16 : Math.min(500, idle * 2);
        schedule(chunk.data.length > 80000 ? 0 : idle);
      } catch (e) {
        if (!live) return;
        // Do not forward commands into a session whose output is unavailable.
        term.options.disableStdin = true;
        interrupt({
          message: errorText(e),
          retry: () => {
            term.focus();
            schedule(0);
          },
        });
        const delay = readRetryDelays[failures++];
        if (delay !== undefined) schedule(delay);
      } finally {
        reading = false;
      }
    }
    term.onData((s) => {
      if (!live || ended || replaying || failures) return;
      // Preserve input order on the asynchronous bridge. Split by UTF-16 units
      // without tearing a surrogate pair. Each chunk is at most 48 KiB in UTF-8.
      pending = pending
        .then(async () => {
          for (let start = 0; start < s.length;) {
            let end = Math.min(s.length, start + 16384);
            if (end < s.length && /[\uD800-\uDBFF]/.test(s[end - 1])) --end;
            await api().WriteTerminal(id, s.slice(start, end));
            start = end;
          }
          idle = 16;
          schedule(0);
        })
        .catch(report);
    });
    const visibility = () => {
      if (document.hidden) clearTimeout(timer);
      else {
        resize();
        schedule(0);
      }
    };
    document.addEventListener("visibilitychange", visibility);
    resize();
    schedule(0);
    return () => {
      live = false;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      observer.disconnect();
      observerTheme.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      scheme.removeEventListener("change", update);
      clearTimeout(scanTimer);
      term.dispose();
      xterm.current = null;
    };
  }, [id, onExit, rendered]);
  useEffect(() => {
    if (focusRequest === undefined || document.querySelector("dialog[open]"))
      return;
    const target = document.activeElement;
    if (
      target === document.body ||
      target?.closest(
        '.termStrip, .termTools, .termToggle, .termColumn[data-active="false"] .ptyHost',
      )
    ) {
      xterm.current?.focus();
    }
  }, [focusRequest]);
  return (
    <div className="ptyPane" data-session={id}>
      {diagram && (
        <button className="diagramTrigger" onClick={() => show(diagram)}>
          <Workflow size={15} />
          Mermaid 다이어그램 보기
        </button>
      )}
      {preview && (
        <DiagramViewer
          source={preview}
          close={() => {
            show("");
            requestAnimationFrame(() => xterm.current?.focus());
          }}
        />
      )}
      <div className="ptyHost" ref={host} />
      {interruption && (
        <div className="warning interrupted" role="alert">
          출력 연결이 끊겨 입력을 중단했습니다. {interruption.message}
          <button onClick={interruption.retry}>다시 연결</button>
        </div>
      )}
      {error && (
        <div className="warning" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
