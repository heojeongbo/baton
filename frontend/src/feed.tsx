import { useCatalog } from "./catalog";
import {
  Fragment,
  memo,
  useState,
  useLayoutEffect,
  useRef,
  type RefObject,
  type ReactNode,
} from "react";
import { ChevronUp, ChevronDown, ArrowDown } from "lucide-react";
import type { Message, Thread } from "./types";
import { api, errorText } from "./bridge";
import { Prose, CopyButton } from "./ui";
import { useReading, type Bookmarks } from "./reading";

export type Seek = { id: string; index: number | "latest" };
type Page = { start: number; messages: Message[] };

export function Feed({
  thread,
  reportError,
  bookmarks,
  seek,
  handled,
  pageSize,
  children,
}: {
  thread: Thread;
  reportError: (s: string) => void;
  bookmarks: RefObject<Bookmarks>;
  seek?: Seek;
  handled: () => void;
  pageSize: number;
  children: ReactNode;
}) {
  const reading = useReading(thread.id, bookmarks);
  const [hit, setHit] = useState<number>();
  const [pages, setPages] = useState<Page[]>([]);
  const [loading, setLoading] = useState(false);
  const mounted = useRef(false);
  const pending = useRef(new Set<number>()).current;
  const tail = { start: thread.older ?? 0, messages: thread.messages };
  const previous = useRef<Page>(tail);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function load(before: number) {
    if (pending.has(before)) return;
    pending.add(before);
    setLoading(true);
    try {
      const messages = await api().Previous(thread.id, before);
      if (!messages.length) throw Error("이전 메시지를 불러올 수 없습니다.");
      if (mounted.current)
        setPages((items) =>
          insertPage(items, { start: before - messages.length, messages }),
        );
    } catch (err) {
      if (mounted.current) {
        reportError(errorText(err));
        const anchor = reading.point.current;
        if (
          anchor &&
          anchor.index >= before - pageSize &&
          anchor.index < before
        )
          reading.latest();
      }
    } finally {
      pending.delete(before);
      if (mounted.current) setLoading(pending.size > 0);
    }
  }
  useLayoutEffect(() => {
    if (seek?.id === thread.id) {
      if (seek.index === "latest") {
        reading.latest();
        setHit(undefined);
      } else {
        reading.cancel();
        reading.point.current = { index: seek.index, offset: 24 };
        setHit(seek.index);
      }
      handled();
    }
    const anchor = reading.point.current;
    const prev = previous.current;
    previous.current = tail;
    // When a running job rolls a page out of the tail, keep the page being
    // read. Other pages are fetched only on explicit navigation.
    if (
      anchor &&
      anchor.index < tail.start &&
      !pages.some(
        (p) =>
          anchor.index >= p.start && anchor.index < p.start + p.messages.length,
      )
    ) {
      const start = Math.floor(anchor.index / pageSize) * pageSize;
      const offset = start - prev.start;
      if (offset >= 0 && prev.messages.length >= offset + pageSize) {
        setPages((items) =>
          insertPage(items, {
            start,
            messages: prev.messages.slice(offset, offset + pageSize),
          }),
        );
      } else void load(start + pageSize);
    }
    reading.align();
  }, [thread, pages, seek, pageSize, handled]);
  return (
    <>
      <div className="messages" ref={reading.list}>
        <Rows
          thread={thread}
          pages={pages}
          loading={loading}
          load={load}
          hit={hit}
          pageSize={pageSize}
        />
      </div>
      <div className="dock">
        <button
          className="jump"
          aria-label="최신 메시지로 이동"
          onClick={() => reading.latest(true)}
        >
          <ArrowDown size={18} />
        </button>
        {children}
      </div>
    </>
  );
}

function insertPage(pages: Page[], page: Page) {
  if (pages.some((p) => p.start === page.start)) return pages;
  return [...pages, page].sort((a, b) => a.start - b.start);
}

function Rows({
  thread,
  pages,
  hit,
  loading,
  load,
  pageSize,
}: {
  thread: Thread;
  pages: Page[];
  hit?: number;
  loading: boolean;
  load: (before: number) => Promise<void>;
  pageSize: number;
}) {
  const { names } = useCatalog();
  const entries = [
    ...pages,
    { start: thread.older ?? 0, messages: thread.messages },
  ];
  const authors = new Map(thread.activities.map((a) => [a.id, a]));
  return (
    <div className="feed" role="log" aria-label="대화 내용">
      {entries.map(({ start, messages }, i) => {
        const prev = entries[i - 1];
        const end = prev ? prev.start + prev.messages.length : 0;
        return (
          <Fragment key={start}>
            {start > end && (
              <button
                disabled={loading}
                className="earlier"
                onClick={() => void load(prev ? end + pageSize : start)}
              >
                {prev ? (
                  <>
                    <ChevronDown size={15} />
                    이후 메시지 보기
                  </>
                ) : (
                  <>
                    <ChevronUp size={15} />
                    이전 메시지 보기
                  </>
                )}
              </button>
            )}
            {messages.map((m, j) => {
              const index = start + j;
              const a =
                (m.activity ? authors.get(m.activity) : undefined) ?? m.author;
              return (
                <Row
                  key={index}
                  index={index}
                  hit={hit === index}
                  role={m.role}
                  text={m.text}
                  name={a?.name}
                  agent={a?.agent}
                  provider={a && names[a.provider]}
                />
              );
            })}
          </Fragment>
        );
      })}
    </div>
  );
}

const Row = memo(function Row({
  index,
  hit,
  role,
  text,
  name,
  agent,
  provider,
}: {
  index: number;
  hit: boolean;
  role: Message["role"];
  text: string;
  name?: string;
  agent?: string;
  provider?: string;
}) {
  const attrs = { "data-message": index, "data-hit": hit || undefined };
  if (role === "user")
    return (
      <div {...attrs} className="bubble">
        {text}
      </div>
    );
  if (role === "notice")
    return (
      <div {...attrs} className="notice">
        {text}
      </div>
    );
  return (
    <article {...attrs}>
      <header>
        <img src="/puppy.png" alt="" />
        <strong>{name || "Baton"}</strong>
        {agent && (
          <small>
            {provider} · {agent}
          </small>
        )}
      </header>
      <Prose text={text} />
      <CopyButton text={text} />
    </article>
  );
});
