import Markdown from "react-markdown";
import gfm from "remark-gfm";
import { CopyButton, Code } from "./ui";
export default function Prose({ text }: { text: string }) {
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={[gfm]}
        components={{
          img: () => null,
          a: ({ children }) => <span className="linkLabel">{children}</span>,
          pre: ({ children }) => <div>{children}</div>,
          code: ({ children, className }) => {
            const value = String(children).replace(/\n$/, "");
            const language = className?.replace("language-", "") || "text";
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
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
