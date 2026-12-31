import { useEffect, useRef, useState } from "react";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { Code, CopyButton, Modal } from "./ui";

// Keep diagram output in image context. SVG elements never enter the WebView DOM.
async function draw(source: string, dark: boolean) {
  if (source.length > 20000) throw Error("Diagram exceeds text budget");
  const { render } = await import("mermaid");
  const result = await render("baton", source, {
    config: {
      theme: dark ? "dark" : "default",
      securityLevel: "strict",
      linkSchemes: [],
      limits: {
        maxSourceLength: 20000,
        maxDepth: 15,
        maxNodes: 220,
        maxEdges: 350,
        maxOutputLength: 1200000,
        maxLayoutWork: 125000,
      },
    },
  });
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(result.svg);
}

export function DiagramViewer({
  source,
  close,
}: {
  source: string;
  close: () => void;
}) {
  return (
    <Modal title="Mermaid 다이어그램" close={close} wide>
      <div className="diagramViewer">
        <Diagram source={source} expanded />
      </div>
    </Modal>
  );
}

export function Diagram({
  source,
  expanded = false,
}: {
  source: string;
  expanded?: boolean;
}) {
  const [full, setFull] = useState(false);
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const [raw, setRaw] = useState(false);
  const [zoom, setZoom] = useState(100);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let epoch = 0;
    const scheme = matchMedia("(prefers-color-scheme:dark)");
    const render = () => {
      const version = ++epoch;
      draw(source, scheme.matches)
        .then((url) => {
          if (epoch === version) {
            setSrc(url);
            setFailed(false);
          }
        })
        .catch(() => {
          if (epoch === version) setFailed(true);
        });
    };
    const observer = new IntersectionObserver(
      ([item]) => {
        if (!item?.isIntersecting) return;
        observer.disconnect();
        scheme.addEventListener("change", render);
        render();
      },
      { rootMargin: "180px" },
    );
    observer.observe(root);
    return () => {
      ++epoch;
      observer.disconnect();
      scheme.removeEventListener("change", render);
    };
  }, [source]);
  return (
    <div className="codebox diagram" ref={ref}>
      <header>
        <span>Mermaid</span>
        <div className="grow" />
        {!failed && !raw && (
          <>
            <button
              className="icon mini"
              aria-label="축소"
              disabled={zoom <= 50}
              onClick={() => setZoom(zoom - 25)}
            >
              <ZoomOut size={15} />
            </button>
            <button title="원래 크기" onClick={() => setZoom(100)}>
              {zoom}%
            </button>
            <button
              className="icon mini"
              aria-label="확대"
              disabled={zoom >= 300}
              onClick={() => setZoom(zoom + 25)}
            >
              <ZoomIn size={15} />
            </button>
          </>
        )}
        {!failed && (
          <button onClick={() => setRaw(!raw)}>
            {raw ? "다이어그램" : "소스"}
          </button>
        )}
        {!expanded && !failed && (
          <button
            title="전체 보기"
            aria-label="다이어그램 전체 보기"
            onClick={() => setFull(true)}
          >
            <Maximize2 size={15} />
          </button>
        )}
        <CopyButton text={source} label="복사" />
      </header>
      {full && <DiagramViewer source={source} close={() => setFull(false)} />}
      {failed && (
        <p className="diagramIssue" role="status">
          다이어그램을 그릴 수 없어 원문을 표시합니다. 문법과 크기를 확인하세요.
        </p>
      )}
      {failed || raw ? (
        <Code text={source} language="mermaid" />
      ) : (
        <div className="diagramCanvas">
          {src ? (
            <img
              alt="Mermaid 다이어그램"
              src={src}
              style={{
                width: zoom + "%",
                ...(expanded
                  ? { height: zoom + "%", objectFit: "contain" }
                  : {}),
              }}
              onError={() => setFailed(true)}
            />
          ) : (
            <small>다이어그램 준비 중…</small>
          )}
        </div>
      )}
    </div>
  );
}
