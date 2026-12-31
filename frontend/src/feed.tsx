import { useCatalog } from "./catalog";
import { memo, useState, useLayoutEffect, useRef, type RefObject } from "react";
import { ChevronUp } from "lucide-react";
import type { Message, Thread } from "./types";
import { api, errorText } from "./bridge";
import { Prose, CopyButton } from "./ui";

export const Feed = memo(function Feed({
  thread,
  container,
  reportError,
}: {
  thread: Thread;
  container: RefObject<HTMLDivElement | null>;
  reportError: (s: string) => void;
}) {
  const { names: providerText } = useCatalog();
  const [earlier, setEarlier] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const before = (thread.older || 0) - earlier.length;
  const lastHeight = useRef(0);
  async function loadEarlier() {
    setLoading(true);
    try {
      const page = await api().Previous(thread.id, before);
      lastHeight.current = container.current?.scrollHeight || 0;
      setEarlier([...page, ...earlier]);
    } catch (err) {
      reportError(errorText(err));
    } finally {
      setLoading(false);
    }
  }
  useLayoutEffect(() => {
    const node = container.current;
    if (node && lastHeight.current)
      node.scrollTop += node.scrollHeight - lastHeight.current;
    lastHeight.current = 0;
  }, [container, earlier]);
  return (
    <div className="feed" role="log" aria-label="대화 내용">
      {before > 0 && (
        <button
          disabled={loading}
          className="earlier"
          onClick={() => void loadEarlier()}
        >
          <ChevronUp size={15} />
          이전 메시지 보기
        </button>
      )}
      {[...earlier, ...thread.messages].map((m, i) => {
        const a =
          thread.activities.find((a) => a.id === m.activity) ?? m.author;
        if (m.role === "user")
          return (
            <div key={before + i} className="bubble">
              {m.text}
            </div>
          );
        if (m.role === "notice")
          return (
            <div key={before + i} className="notice">
              {m.text}
            </div>
          );
        return (
          <article key={before + i}>
            <header>
              <img src="/puppy.png" alt="" />
              <strong>{a?.name || "Baton"}</strong>
              {a && (
                <small>
                  {providerText[a.provider]} · {a.agent}
                </small>
              )}
            </header>
            <Prose text={m.text} />
            <CopyButton text={m.text} />
          </article>
        );
      })}
    </div>
  );
});
