import { lazy, Suspense, Component, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import gfm from "remark-gfm";
import { CopyButton, Code } from "./ui";
import { Diagram } from "./diagram";
import { diagramMarkdown } from "./mermaid-source";
const MathMarkdown = lazy(() => import("./math"));

class Boundary extends Component<{ children: ReactNode; text: string }> {
  state = { bad: false };
  static getDerivedStateFromError() {
    return { bad: true };
  }
  componentDidUpdate(prev: { text: string }) {
    if (prev.text !== this.props.text && this.state.bad)
      this.setState({ bad: false });
  }
  render() {
    return this.state.bad ? (
      <pre className="pendingText">{this.props.text}</pre>
    ) : (
      this.props.children
    );
  }
}

export default function Prose({
  text,
  openFile,
}: {
  text: string;
  openFile?: (href: string) => void;
}) {
  const content = diagramMarkdown(text);
  const components: Components = {
    img: ({ alt }) => (alt ? <span>{alt}</span> : null),
    a: ({ children, href }) =>
      openFile &&
      href &&
      /^[^:/?#][^:?#]*\.(?:md|markdown|mdx|mermaid|mmd|txt|json|ya?ml|toml)(?:#.*)?$/i.test(
        href,
      ) ? (
        <button className="documentLink" onClick={() => openFile(href)}>
          {children}
        </button>
      ) : (
        <span className="linkLabel">{children}</span>
      ),
    pre: ({ children }) => <div>{children}</div>,
    code: ({ children, className }) => {
      const value = String(children).replace(/\n$/, "");
      const language = className?.replace("language-", "") || "text";
      if (language.toLowerCase() === "mermaid")
        return <Diagram key={value} source={value} />;
      return className || value.includes("\n") ? (
        <div className="codebox">
          <header>
            {language}
            <CopyButton text={value} label="코드 복사" />
          </header>
          <Code text={value} language={language} />
        </div>
      ) : (
        <code>{children}</code>
      );
    },
  };
  return (
    <div className="prose">
      <Boundary text={text}>
        {/\$[^$\n]+\$|\$\$|```math\b/.test(text) ? (
          <Suspense fallback={<div className="pendingText">{text}</div>}>
            <MathMarkdown components={components} skipHtml>
              {content}
            </MathMarkdown>
          </Suspense>
        ) : (
          <Markdown remarkPlugins={[gfm]} components={components} skipHtml>
            {content}
          </Markdown>
        )}
      </Boundary>
    </div>
  );
}
