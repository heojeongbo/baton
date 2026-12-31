import Markdown, { type Options } from "react-markdown";
import gfm from "remark-gfm";
import math from "remark-math";
import katex from "rehype-katex";
import "katex/dist/katex.min.css";

export default function MathMarkdown(props: Options) {
  return (
    <Markdown
      {...props}
      remarkPlugins={[gfm, math]}
      rehypePlugins={[
        [katex, { trust: false, strict: "error", maxExpand: 300, maxSize: 18 }],
      ]}
    />
  );
}
