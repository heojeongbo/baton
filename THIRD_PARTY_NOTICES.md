# Third-party notices

Baton is distributed under the [MIT License](LICENSE). Dependency versions and checksums are recorded in [go.mod](go.mod), [go.sum](go.sum) and the [frontend lock file](frontend/package-lock.json). Third-party components retain their own copyright and license terms.

## Direct dependencies

| Purpose | Project and license |
| --- | --- |
| macOS app | [Wails](https://github.com/wailsapp/wails/blob/v2.17.8/LICENSE) |
| Go YAML parser | [go.yaml.in/yaml/v3](https://github.com/yaml/go-yaml/blob/v3.0.6/LICENSE) and [NOTICE](https://github.com/yaml/go-yaml/blob/v3.0.6/NOTICE) |
| Interface | [React and React DOM](https://github.com/facebook/react/blob/main/LICENSE), [Lucide](https://github.com/lucide-icons/lucide/blob/main/LICENSE) |
| Markdown | [react-markdown](https://github.com/remarkjs/react-markdown/blob/main/license), [remark-gfm](https://github.com/remarkjs/remark-gfm/blob/main/license) |
| Interactive terminals | [xterm.js and Fit](https://github.com/xtermjs/xterm.js/blob/master/LICENSE), [creack/pty](https://github.com/creack/pty/blob/v1.1.24/LICENSE) and [x/sys](https://go.googlesource.com/sys/+/refs/heads/master/LICENSE) |
| Diagrams and math | [Mermaid](https://github.com/mermaid-js/mermaid/blob/develop/LICENSE), [KaTeX](https://github.com/KaTeX/KaTeX/blob/main/LICENSE), [remark-math and rehype-katex](https://github.com/remarkjs/remark-math/blob/main/license) |
| Syntax highlighting and configuration | [prism-react-renderer](https://github.com/FormidableLabs/prism-react-renderer/blob/master/LICENSE), [yaml](https://github.com/eemeli/yaml/blob/main/LICENSE) |

## Bundled fonts

- [Geist Pixel](frontend/public/GeistPixel-LICENSE.txt) — The Geist Project Authors, SIL Open Font License 1.1
- [Inter](frontend/public/Inter-LICENSE.txt) — The Inter Project Authors, SIL Open Font License 1.1
- [Pretendard](frontend/public/Pretendard-LICENSE.txt) — Kil Hyung-jin, SIL Open Font License 1.1

Fonts are bundled locally and require no runtime requests to a font server. Claude Code, Codex, Git and tmux are separate installations.
