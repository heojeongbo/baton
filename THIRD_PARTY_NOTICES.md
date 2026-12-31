# 외부 구성 요소

Baton의 소스에는 [MIT 라이선스](LICENSE)가 적용됩니다. 의존성의 버전과 출처는 [Go 모듈](go.mod), [체크섬](go.sum), [프런트엔드 패키지 잠금 파일](frontend/package-lock.json)에 기록합니다. 외부 구성 요소에는 각 배포본의 저작권과 이용 조건이 적용됩니다.

## 직접 사용하는 패키지

| 사용처 | 프로젝트와 라이선스 |
| --- | --- |
| macOS 앱 | [Wails](https://github.com/wailsapp/wails/blob/v2.17.8/LICENSE) |
| Go YAML 처리 | [go.yaml.in/yaml/v3](https://github.com/yaml/go-yaml/blob/v3.0.6/LICENSE) 및 [NOTICE](https://github.com/yaml/go-yaml/blob/v3.0.6/NOTICE) |
| 인터페이스 | [React와 React DOM](https://github.com/facebook/react/blob/main/LICENSE), [Lucide](https://github.com/lucide-icons/lucide/blob/main/LICENSE) |
| Markdown | [react-markdown](https://github.com/remarkjs/react-markdown/blob/main/license), [remark-gfm](https://github.com/remarkjs/remark-gfm/blob/main/license) |
| 코드 강조와 설정 편집 | [prism-react-renderer](https://github.com/FormidableLabs/prism-react-renderer/blob/master/LICENSE), [yaml](https://github.com/eemeli/yaml/blob/main/LICENSE) |

## 포함된 글꼴

- [Geist Pixel](frontend/public/GeistPixel-LICENSE.txt) — The Geist Project Authors, SIL Open Font License 1.1
- [Inter](frontend/public/Inter-LICENSE.txt) — The Inter Project Authors, SIL Open Font License 1.1
- [Pretendard](frontend/public/Pretendard-LICENSE.txt) — Kil Hyung-jin, SIL Open Font License 1.1

글꼴 파일은 앱에 포함되며 실행 중 외부 글꼴 서버로 요청을 보내지 않습니다. Claude Code, Codex, Git과 tmux는 사용자가 별도로 설치하는 프로그램입니다.
