import { Highlight, Prism, themes } from "prism-react-renderer";
import { useSyncExternalStore } from "react";
import { scrollEdges } from "./scroll-edges";

const media = matchMedia("(prefers-color-scheme:dark)");
function onTheme(fn: () => void) {
  media.addEventListener("change", fn);
  return () => media.removeEventListener("change", fn);
}
const lang: Record<string, string> = {
  go: "go",
  js: "javascript",
  jsx: "jsx",
  ts: "typescript",
  tsx: "tsx",
  rs: "rust",
  py: "python",
  yml: "yaml",
  css: "css",
  json: "json",
  html: "markup",
  sh: "bash",
  md: "markdown",
};
export function Code({
  text,
  language,
  patch = false,
  annotate,
}: {
  text: string;
  language: string;
  patch?: boolean;
  annotate?: (line: string) => void;
}) {
  const dark = useSyncExternalStore(onTheme, () => media.matches);
  // Large generated patches can otherwise produce hundreds of thousands of DOM nodes.
  if (text.length > 96000 || text.split("\n", 2001).length > 2000) {
    return (
      <pre
        ref={scrollEdges}
        className={patch ? "patch plain" : "source placeholder"}
      >
        {text}
      </pre>
    );
  }
  const lines = text.split("\n");
  let before = 0,
    after = 0;
  const counts = lines.map((line) => {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (h) {
      before = +h[1];
      after = +h[2];
      return ["", ""];
    }
    return [
      line[0] === "-" || line[0] === " " ? before++ : "",
      line[0] === "+" || line[0] === " " ? after++ : "",
    ];
  });
  const code = patch
    ? lines.map((l) => l.replace(/^[-+ ]/, "")).join("\n")
    : text;
  return (
    <Highlight
      theme={dark ? themes.vsDark : themes.github}
      code={code}
      language={
        Object.hasOwn(lang, language)
          ? lang[language]
          : /^[a-z0-9+-]{1,30}$/i.test(language) &&
              Object.hasOwn(Prism.languages, language) &&
              typeof Prism.languages[language] === "object"
            ? language
            : "text"
      }
    >
      {({ tokens, getTokenProps }) => (
        <pre ref={scrollEdges} className={patch ? "patch" : "source"}>
          <code>
            {tokens.map((line, i) => {
              const prefix = lines[i]?.[0];
              const target = counts[i]?.[1]
                ? "변경 후 " + counts[i][1] + "행"
                : counts[i]?.[0]
                  ? "변경 전 " + counts[i][0] + "행"
                  : "";
              const kind =
                prefix === "+"
                  ? "plus"
                  : prefix === "-"
                    ? "minus"
                    : prefix === "@"
                      ? "hunk"
                      : "";
              return (
                <span key={i} className={"line " + (patch ? kind : "")}>
                  {patch && (
                    <>
                      {annotate && target ? (
                        <button
                          className="lineTarget"
                          title={target + " 검토"}
                          aria-label={target + " 검토"}
                          onClick={() => annotate(target)}
                        >
                          <i>{counts[i]?.[0]}</i>
                          <i>{counts[i]?.[1]}</i>
                        </button>
                      ) : (
                        <>
                          <i>{counts[i]?.[0]}</i>
                          <i>{counts[i]?.[1]}</i>
                        </>
                      )}
                      <b>{["-", "+"].includes(prefix) ? prefix : " "}</b>
                    </>
                  )}
                  {line.map((token, j) => (
                    <span key={j} {...getTokenProps({ token })} />
                  ))}
                </span>
              );
            })}
          </code>
        </pre>
      )}
    </Highlight>
  );
}
