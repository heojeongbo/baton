import { test, expect } from "@playwright/test";
import { parse } from "yaml";
import { readFileSync } from "node:fs";
import type { State, Thread, Activity, Project } from "../src/types";

const raw = readFileSync("../workflows/default.yaml", "utf8");
const config = parse(raw);
test.beforeEach(async ({ page }) => {
  page.on("pageerror", (e) => {
    throw e;
  });
  await page.exposeFunction("parseSavedConfig", (source: string) =>
    parse(source),
  );
  await page.addInitScript(
    ({ config, raw }) => {
      const parseSavedConfig = (value: string) =>
        (
          window as unknown as {
            parseSavedConfig: (source: string) => Promise<typeof config>;
          }
        ).parseSavedConfig(value);
      const state: State = {
        page_size: 24,
        projects: [],
        threads: [],
        providers: { claude: true, codex: true },
        catalog: {
          codex: {
            name: "Codex",
            interactive: true,
            plugins: true,
            chrome: "devtools",
            modes: {
              read: "read-only",
              write: "workspace-write",
              auto: "approve-for-me",
              yolo: "dangerously-bypass-approvals-and-sandbox",
            },
            levels: ["low", "medium", "high", "xhigh", "max", "ultra"],
          },
          claude: {
            name: "Claude Code",
            interactive: true,
            plugins: true,
            chrome: "extension",
            modes: {
              read: "plan",
              write: "acceptEdits",
              auto: "auto",
              yolo: "bypassPermissions",
            },
            statusLine: true,
            levels: ["low", "medium", "high", "xhigh", "max"],
            models: ["opus", "sonnet", "haiku"],
          },
        },
        config_dir: "/data",
      };
      let defaultRaw = raw;
      const configs = new Map<string, string>();
      let selected = 0;
      window.runtime = {
        EventsOn: () => () => {},
        ClipboardSetText: async () => true,
      };
      const terminals: import("../src/bridge").TerminalInfo[] = [];
      let nextTerm = 0;
      const sources = {
        folders: [] as string[],
        files: {
          "@ABCDEFGHIJKLMNOPQRSTUVWXYZ/SKILL.md": "/Personal/Review/SKILL.md",
        },
      };
      const installed = new Map<string, boolean>([["helper@demo", true]]);
      window.go = {
        main: {
          App: {
            PluginPage: async (provider, full, q) => {
              const entries: import("../src/bridge").Plugin[] = (
                provider === "claude"
                  ? ["helper@demo", "second@tools"]
                  : ["chrome@openai-bundled"]
              ).map((id) => {
                const active = provider === "codex" || installed.has(id);
                return {
                  id,
                  installed: active,
                  enabled: provider === "codex" || !!installed.get(id),
                  actions:
                    provider === "codex"
                      ? null
                      : active
                        ? [installed.get(id) ? "disable" : "enable", "remove"]
                        : ["install"],
                };
              });
              const items = entries.filter(
                (v) => (full || v.installed) && v.id.includes(q),
              );
              return {
                items,
                connector: "system",
                package: "chrome-devtools-mcp@1.17.0",
                total: items.length,
                installed: entries.filter((v) => v.installed).length,
              };
            },
            ChangePlugin: async (provider, id, action) => {
              if (provider !== "claude") throw Error("Wrong CLI");
              if (!window.confirm(id)) return false;
              if (action === "remove") installed.delete(id);
              else installed.set(id, action !== "disable");
              return true;
            },
            RoleFolderEntries: async (_, dir) => ({
              items:
                dir === "."
                  ? [{ name: "design", directory: true }]
                  : [{ name: "SKILL.md", directory: false }],
              partial: false,
            }),
            AttachRoleFile: async () => ({
              sources: { ...sources },
              skills: ["@ABCDEFGHIJKLMNOPQRSTUVWXYZ/SKILL.md"],
              context: [],
            }),
            RoleSources: async () => ({ ...sources }),
            ChooseRoleFolder: async () => {
              sources.folders = ["/Personal/Review"];
              return { ...sources };
            },
            UnlinkRoleFolder: async () => {
              sources.folders = [];
              return { ...sources };
            },
            ChooseRoleFiles: async (_, folder) => ({
              sources: { ...sources },
              context: folder ? [] : ["docs/plan.md"],
              skills: folder ? ["@ABCDEFGHIJKLMNOPQRSTUVWXYZ/SKILL.md"] : [],
            }),
            RoleFiles: async () => ({
              context: ["docs/plan.md"],
              skills: ["review-skill"],
            }),
            DocumentEntries: async (_, folder) => ({
              partial: false,
              items:
                folder === "."
                  ? [
                      { name: "guides", directory: true },
                      { name: "README.md", directory: false },
                      { name: "design.mmd", directory: false },
                    ]
                  : [{ name: "guide.md", directory: false }],
            }),
            ReadDocument: async (_, path) => {
              if (path === "README.md")
                return "# Example\n\n[See guide](guides/guide.md)\n\n- [x] Done\n\n| A | B |\n|--|--|\n| 1 | 2 |\n\n$E=mc^2$\n\n```mermaid\nflowchart LR\nA-->B\n```\n\n![remote](https://example.invalid/remote)\n<script>throw Error()</script>";
              if (path === "design.mmd") return "bad syntax";
              return "## Guide\n\n[Escape](../../private.md)";
            },
            Terminals: async () => [...terminals],
            OpenTerminal: async (project, kind) => {
              const tab = {
                project,
                kind,
                exited: false,
                id: "s" + ++nextTerm,
              };
              terminals.push(tab);
              return tab;
            },
            ReadTerminal: async (id, offset) => ({
              data: offset ? "" : btoa("Session " + id),
              offset: 10,
              truncated: false,
              exited: false,
            }),
            WriteTerminal: async () => {},
            ResizeTerminal: async () => {},
            CloseTerminal: async (id) => {
              terminals.splice(
                terminals.findIndex((t) => t.id === id),
                1,
              );
            },
            ProviderStatus: async (id) =>
              id === "codex"
                ? {
                    windows: [
                      {
                        scope: "Shared",
                        label: "7 days",
                        remaining: 76,
                        observed: Date.now() / 1000,
                        reset: Date.now() / 1000 + 4500,
                        source: "Codex CLI",
                      },
                    ],
                    models: [
                      { id: "example-model", levels: ["medium", "high"] },
                    ],
                  }
                : { reason: "awaiting_report", note: "No recent limits." },
            Snapshot: async (id) =>
              JSON.stringify({
                ...state,
                threads: state.threads.map((t) =>
                  t.id === id ? t : { ...t, messages: [], stages: [] },
                ),
              }),
            Previous: async () => [{ role: "user", text: "이전 질문" }],
            Search: async (query) =>
              state.threads
                .map((t) => ({
                  id: t.id,
                  index: t.messages
                    .map((m) =>
                      m.text.toLowerCase().includes(query.trim().toLowerCase()),
                    )
                    .lastIndexOf(true),
                }))
                .filter((hit) => hit.index >= 0),
            ChooseProject: async () => {
              const p: Project = {
                id: "p" + selected,
                name: ["Atlas", "Orbit"][selected++],
                branch: "main",
                path: "~/Developer/" + (selected === 1 ? "atlas" : "orbit"),
              };
              configs.set(p.id, defaultRaw);
              state.projects.push(p);
              return p.id;
            },
            CreateWorktree: async (id, name) => {
              const p = {
                id: "work-" + name,
                name,
                path: "~/Trees/" + name,
                branch: "baton/" + name,
              };
              configs.set(p.id, configs.get(id) || raw);
              state.projects.push(p);
              return p.id;
            },
            RemoveProject: async (id) => {
              state.projects = state.projects.filter((p) => p.id !== id);
            },
            Settings: async (id) => ({
              raw: configs.get(id) || raw,
              config: await parseSavedConfig(configs.get(id) || raw),
              path: "/data/config.yaml",
            }),
            DefaultConfig: async () => raw,
            DefaultSettings: async () => ({
              raw: defaultRaw,
              config,
              path: "/data/default.yaml",
            }),
            SaveDefault: async (value) => {
              defaultRaw = value;
            },
            PreviewGitRules: async (_, value) =>
              value.includes("ExampleRule")
                ? "## ExampleRule\n- 적용됩니다"
                : "## 규칙",
            Validate: async (value) => {
              if (value === "broken") throw Error("YAML 구문 오류");
              return config;
            },
            SaveConfig: async (id, value) => {
              if (value === "broken") throw Error("YAML 구문 오류");
              configs.set(id, value);
            },
            Start: async (project, _thread, workflow, message) => {
              const primary: Activity = {
                id: "a",
                step: "plan",
                name: "계획",
                usage: { input_tokens: 1337, output_tokens: 304 },
                started: Date.now() - 62000,
                ended: Date.now() - 22000,
                status: "completed",
                provider: "codex",
                agent: "planner",
                effort: "high",
                model: "",
                detail: "",
                report: "인증 상태 로직을 분리하고 만료 시점을 테스트합니다.",
              };
              const run: Thread = {
                id: "t" + project,
                older: message === "이전 기록 테스트" ? 1 : 0,
                project,
                title: message,
                workflow,
                status: "running",
                updated: Date.now(),
                reason: "",
                pause_requested: false,
                stages: ["계획", "구현", "리뷰", "검증"],
                activities: [
                  primary,
                  {
                    ...primary,
                    id: "b",
                    name: "구현",
                    step: "implement",
                    tests: "not_run",
                    agent: "developer",
                  },
                  {
                    ...primary,
                    usage: undefined,
                    report: "",
                    id: "c",
                    step: "review",
                    name: "리뷰",
                    provider: "claude",
                    agent: "reviewer",
                    model: "opus",
                    status: "running",
                    started: Date.now() - 2000,
                    ended: 0,
                    detail: "서브에이전트 분석 중",
                  },
                  {
                    ...primary,
                    usage: undefined,
                    report: "",
                    parent: "c",
                    name: "리뷰",
                    step: "review",
                    id: "sub",
                    started: Date.now() - 1800,
                    agent: "security",
                    status: "running",
                    ended: 0,
                    detail: "파일 읽기",
                  },
                ],
                messages: [
                  { role: "user", text: message },
                  {
                    role: "assistant",
                    activity: "a",
                    text:
                      "## 인증 흐름 개선\n" +
                      primary.report +
                      "\n\n- 세션 만료 경계값 확인\n- 중복 요청 방지",
                  },
                  {
                    role: "assistant",
                    activity: "b",
                    text: "인증 만료 처리 로직을 추가했습니다.\n\n```ts\nconst expired = now >= session.expiresAt;\n```",
                  },
                ],
              };
              state.threads.push(run);
              return run.id;
            },
            Control: async (id, action) => {
              const t = state.threads.find((t) => t.id === id);
              if (t && action === "pause")
                t.activities.forEach((a) => {
                  a.status = "completed";
                  a.ended = Date.now();
                });
              if (t)
                t.status =
                  action === "stop"
                    ? "stopped"
                    : action === "pause"
                      ? "paused"
                      : "running";
            },
            Changes: async (_, expanded) => ({
              branch: "main",
              truncated: false,
              files: [
                {
                  path: "src/auth.ts",
                  kind: "modified",
                  added: 1,
                  removed: 1,
                  patch: !expanded.includes("src/auth.ts")
                    ? ""
                    : "@@ -1,3 +1,3 @@\n function valid(now: number) {\n-  return true;\n+  return now < expiresAt;\n }",
                },
              ],
            }),
          },
        },
      };
    },
    { config, raw },
  );
  await page.goto("/");
});
test("project switching and live inspector", async ({ page }, info) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const box = page.getByRole("textbox", { name: "메시지" });
  await expect(
    page.getByRole("heading", { name: "어디에서 시작할까요?" }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("empty.png") });
  await button("새 프로젝트").click();
  await expect(button("Atlas").first()).toBeVisible();
  await expect(button("워크플로 선택")).toBeEnabled();
  await page.screenshot({ path: info.outputPath("home.png") });
  await box.fill("로그인 세션 만료 오류를 수정해줘");
  await box.press("Enter");
  await expect(
    page.getByText("서브에이전트 분석 중", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".codebox .line")).toBeVisible();
  await expect(page.getByText("에이전트 보고 · 테스트 미실행")).toBeVisible();
  await page.screenshot({ path: info.outputPath("running.png") });
  await button("일시정지").click();
  await expect(button("질문하기")).toBeDisabled();
  await box.fill("진행 상황을 알려줘");
  await expect(button("질문하기")).toBeEnabled();
  await box.clear();
  await button("승인하고 계속").click();
  await page.locator(".tabs").getByText("변경 사항").click();
  await button("src/auth.ts 크게 보기").click();
  await expect(page.locator("dialog .line.plus")).toContainText("expiresAt");
  await page.getByLabel("변경 후 2행 검토").click();
  await expect(button("변경 후 2행 ×")).toBeVisible();
  await page.screenshot({ path: info.outputPath("code.png") });
  await page.keyboard.press("Escape");
  await button("커밋 · PR 초안").click();
  await expect(page.getByLabel("PR 본문")).toHaveValue(/src\/auth.ts/);
  await page.keyboard.press("Escape");
  await button("새 프로젝트").click();
  await box.fill("두 번째 프로젝트 작업");
  await box.press("Enter");
  await page.getByText("실행 현황").first().click();
  await expect(page.locator(".overview")).toHaveCount(2);
  await page.locator(".overview").filter({ hasText: "Atlas" }).click();
  await button("중지").click();
  await page.getByText("실행 현황").first().click();
  await expect(page.locator(".overview")).toHaveCount(1);
});
test("YAML validation and editor", async ({ page }, info) => {
  await page.getByLabel("새 프로젝트", { exact: true }).click();
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await page.getByLabel("developer 담당").selectOption("claude");
  await page.getByLabel("developer 모델").fill("sonnet");
  await page.getByLabel("developer effort").selectOption("high");
  await expect(page.getByLabel("fixer 담당")).toHaveValue("codex");
  await page.screenshot({ path: info.outputPath("settings.png") });
  await page.getByText("워크플로 YAML", { exact: true }).click();
  const editor = page.getByLabel("YAML", { exact: true });
  await expect(editor).toHaveValue(/sonnet/);
  await editor.fill("broken");
  await expect(page.getByRole("alert")).toHaveText("YAML 구문 오류");
  await page.getByText("초기화").click();
  await page.getByText("확인", { exact: true }).click();
  await expect(editor).toHaveValue(/restart_at/);
  await page.getByText("저장", { exact: true }).click();
  await expect(page.locator("dialog")).toHaveCount(0);
});

test("scroll hints track overflow in dark mode", async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 960, height: 610 });
  await page.getByLabel("새 프로젝트", { exact: true }).click();
  const box = page.getByRole("textbox", { name: "메시지" });
  await expect(page.locator(".projects")).toHaveAttribute("data-edges", "");
  await page.screenshot({ path: info.outputPath("dark.png") });
  await box.fill(
    "응답이 늦는 원인을 확인해줘.\n" +
      "인증 상태와 만료 시간 경계를 테스트해줘.\n".repeat(28),
  );
  await box.press("Enter");
  const messages = page.locator(".messages");
  await expect(page.locator(".codebox .line")).toBeVisible();
  await messages.evaluate((el) => (el.scrollTop = 0));
  await expect(messages).toHaveAttribute("data-edges", "bottom");
  await expect(messages).toHaveCSS("mask-image", /linear-gradient/);
  const jump = page.getByRole("button", { name: "최신 메시지로 이동" });
  await expect(jump).toBeVisible();
  const panel = page.locator(".panelScroll");
  await expect(panel).toHaveAttribute("data-edges", /bottom/);
  await expect(panel).toHaveCSS("mask-image", /linear-gradient/);
  await page.screenshot({ path: info.outputPath("overflow.png") });
  await jump.click();
  await expect(messages).toHaveAttribute("data-edges", "top");
  await expect(jump).toBeHidden();
  await panel.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(panel).toHaveAttribute("data-edges", "top");
  await page.screenshot({ path: info.outputPath("end.png") });
  const composer = await page.locator(".composer").boundingBox();
  const inspector = await page.locator(".inspector").boundingBox();
  expect(composer!.x + composer!.width).toBeLessThan(inspector!.x);
  await page.getByRole("button", { name: "설정", exact: true }).first().click();
  await page.getByText("워크플로 YAML", { exact: true }).click();
  const yaml = page.getByLabel("YAML", { exact: true });
  await expect(yaml).toHaveAttribute("data-edges", "bottom");
  await yaml.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(yaml).toHaveAttribute("data-edges", "top");
  await yaml.fill("version: 1");
  await expect(yaml).toHaveAttribute("data-edges", "");
  await expect(yaml).toHaveCSS("mask-image", "none");
});

test("load older messages and search inactive conversations", async ({
  page,
}) => {
  await page.getByLabel("새 프로젝트", { exact: true }).click();
  const input = page.getByLabel("메시지", { exact: true });
  await input.fill("이전 기록 테스트");
  await input.press("Enter");
  await page.getByText("이전 메시지 보기").click();
  await expect(page.getByText("이전 질문", { exact: true })).toBeVisible();
  await page
    .locator("nav")
    .getByRole("button", { name: /새 대화/ })
    .click();
  await page
    .locator("nav")
    .getByRole("button", { name: /대화 검색/ })
    .click();
  await page
    .getByPlaceholder("프로젝트 또는 대화 내용 검색")
    .fill("세션 만료 경계값");
  await expect(page.locator(".result")).toContainText("이전 기록 테스트");
  await page.locator(".result").click();
  await expect(page.locator(".feed")).toContainText("인증 흐름 개선");
});

test("global settings, Markdown preview and project isolation", async ({
  page,
}, info) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("새 프로젝트 기본 설정").click();
  await page.getByLabel("developer effort").selectOption("low");
  await button("Git 규칙").click();
  await page
    .getByLabel("Git 규칙 Markdown")
    .fill("## ExampleRule\n- PR에 테스트 결과를 기록한다.");
  await button("저장").click();
  await button("새 프로젝트").click();
  await button("설정").click();
  await expect(page.getByLabel("developer effort")).toHaveValue("low");
  await page.getByLabel("developer effort").selectOption("high");
  await button("Git 규칙").click();
  await expect(page.getByLabel("Git 규칙 Markdown")).toHaveValue(/ExampleRule/);
  await page.getByLabel("Git 규칙 파일").fill("docs/git-rules.md");
  await button("미리보기").click();
  await expect(
    page.getByRole("heading", { name: "ExampleRule" }),
  ).toBeVisible();
  await button("편집").click();
  await page
    .getByLabel("Git 규칙 Markdown")
    .fill(
      "## 커밋\n- 제목은 한 줄로 작성한다.\n\n## Pull request\n- 변경 이유와 검증 결과를 적는다.",
    );
  await page.screenshot({ path: info.outputPath("git.png") });
  await button("저장").click();
  await button("새 프로젝트").click();
  await button("설정").click();
  await expect(page.getByLabel("developer effort")).toHaveValue("low");
  await button("닫기").click();
  await button("Atlas").first().click();
  await button("설정").click();
  await expect(page.getByLabel("developer effort")).toHaveValue("high");
  await button("기본 설정 불러오기").click();
  await button("확인").click();
  await expect(page.getByLabel("developer effort")).toHaveValue("low");
});

test("worktrees, handoff, file review and attention queue", async ({
  page,
}, info) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("새 프로젝트").click();
  await page.locator(".projectRow").hover();
  await btn("Atlas 작업 트리 만들기").click();
  const name = page.getByLabel("작업 이름");
  await name.fill("../bad");
  await expect(btn("만들고 열기")).toBeDisabled();
  await name.fill("expiry");
  await btn("만들고 열기").click();
  await expect(page.locator(".heading")).toContainText("baton/expiry");
  const box = page.getByLabel("메시지", { exact: true });
  await box.fill("세션 만료 확인");
  await box.press("Enter");
  await expect(page.locator(".timelineTools")).toContainText("3,282");
  await btn("일시정지").click();
  await page.keyboard.press("Meta+u");
  await expect(page.locator(".overview")).toContainText("승인 대기");
  await page.getByLabel("작업 필터").fill("expiry");
  await expect(page.locator(".overview")).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("roster.png") });
  await page.locator(".overview").click();
  await btn("작업 인계").click();
  await expect(page.locator(".handoff")).toContainText("src/auth.ts");
  await btn("새 대화에 넣기").click();
  await expect(box).toHaveValue(/작업 인계 · expiry/);
  await expect(btn("워크플로 선택")).toContainText("리뷰만");
  await box.clear();
  await page.locator(".topButton").last().click();
  await page.locator(".fileBar button").first().click();
  await btn("리뷰 요청 작성").click();
  await expect(box).toHaveValue(/src\/auth.ts/);
  await expect(page.locator(".thread")).toHaveCount(1);
});

test("provider limits, subagent details, fresh results and reported token totals", async ({
  page,
}, info) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(btn("사용량과 한도")).toContainText("76% 남음");
  await btn("새 프로젝트").click();
  const box = page.getByLabel("메시지", { exact: true });
  await box.fill("세션 만료 로직 확인");
  await box.press("Enter");
  await page.locator(".subRoster button").click();
  await expect(page.locator(".activity.child .activityRow")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await page.keyboard.press("Meta+Shift+u");
  const modal = page.getByRole("dialog");
  await expect(modal).toContainText("7 days");
  await expect(btn("사용량과 한도")).toContainText("보고 대기");
  await expect(modal).toContainText("Claude Code에서 /usage");
  await modal.getByText("Claude Code 한도 연결 방법").click();
  await expect(modal.locator(".configSnippet code")).toContainText(
    "baton statusline",
  );
  await modal.getByText("Claude Code 한도 연결 방법").click();
  await expect(modal.locator("tbody")).toContainText("2,674");
  await expect(modal.locator("tbody")).toContainText("608");
  await page.screenshot({ path: info.outputPath("usage.png") });
  await page.evaluate(() => {
    window.go.main.App.ProviderStatus = async () => ({
      windows: [
        {
          label: "5 hours",
          scope: "Shared",
          remaining: 99,
          reset: 1,
          observed: 1,
          source: "test",
        },
      ],
    });
  });
  await btn("Codex 한도 새로고침").click();
  await expect(modal).toContainText("갱신 필요");
  await expect(modal).not.toContainText("99%");
  await page.keyboard.press("Escape");
  await box.fill("/usage");
  await box.press("Enter");
  await expect(modal).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".thread")).toHaveCount(1);
});

test("appearance preview, revert, persistence and compact window", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 840, height: 600 });
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("글꼴과 크기").click();
  await btn("전체 Geist Pixel").click();
  await expect(page.locator(".typeSample code")).toHaveCSS(
    "font-family",
    /Geist Pixel/,
  );
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).not.toHaveCSS(
    "font-family",
    /Geist Pixel/,
  );
  await btn("글꼴과 크기").click();
  await btn("전체 Geist Pixel").click();
  await page.getByLabel("인터페이스 크기").press("End");
  await page.getByLabel("코드 · YAML 크기").press("End");
  await expect(page.locator(".typeSample code")).toHaveCSS("font-size", "24px");
  await expect(btn("저장")).toBeInViewport();
  await page.screenshot({ path: info.outputPath("appearance.png") });
  await btn("저장").click();
  await page.reload();
  await expect(page.locator("body")).toHaveCSS("font-family", /Geist Pixel/);
  await btn("새 프로젝트").click();
  await expect(page.getByLabel("메시지", { exact: true })).toHaveCSS(
    "font-family",
    /Geist Pixel/,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  const box = page.getByLabel("메시지", { exact: true });
  await box.fill("코드 크기 확인");
  await box.press("Enter");
  await expect(page.locator(".codebox .line")).toHaveCSS("font-size", "24px");
  await page.locator(".tabs").getByText("변경 사항").click();
  await btn("src/auth.ts 크게 보기").click();
  await expect(page.locator(".bigDiff .line.plus")).toHaveCSS(
    "font-size",
    "24px",
  );
  await page.keyboard.press("Escape");
  await btn("글꼴과 크기").click();
  await btn("초기화").click();
  await btn("저장").click();
  await expect(page.locator("body")).not.toHaveCSS(
    "font-family",
    /Geist Pixel/,
  );
});

test("model suggestions never replace custom IDs and levels follow the provider", async ({
  page,
}) => {
  await page.getByLabel("새 프로젝트", { exact: true }).click();
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await expect(
    page.locator('#models-planner option[value="example-model"]'),
  ).toHaveCount(1);
  await page.getByLabel("planner 모델").fill("example-model");
  await expect(page.getByLabel("planner effort").locator("option")).toHaveCount(
    3,
  );
  await page.getByLabel("planner 모델").fill("future/model-v9");
  await expect(page.getByLabel("planner effort").locator("option")).toHaveCount(
    7,
  );
  await page.getByText("워크플로 YAML", { exact: true }).click();
  await expect(page.getByLabel("YAML", { exact: true })).toHaveValue(
    /future\/model-v9/,
  );
});

test("new projects isolate drafts and saving settings retains other workflow choices", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const box = page.getByLabel("메시지", { exact: true });
  await button("새 프로젝트").click();
  await button("계획만").click();
  await box.fill("Atlas draft");
  await button("새 프로젝트").click();
  await expect(button("작업 프로젝트 선택")).toContainText("Orbit");
  await expect(box).toHaveValue("");
  await box.fill("Orbit draft");
  await button("설정").click();
  await page.getByLabel("developer effort").selectOption("low");
  await button("저장").click();
  await button("Atlas").first().click();
  await expect(box).toHaveValue("Atlas draft");
  await expect(button("워크플로 선택")).toContainText("계획만");
  await button("Orbit").first().click();
  await expect(box).toHaveValue("Orbit draft");
});

test("Enter asks while paused and only the approval button resumes with guidance", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("새 프로젝트").click();
  const box = page.getByLabel("메시지", { exact: true });
  await box.fill("Review this project");
  await box.press("Enter");
  await button("일시정지").click();
  await expect(button("승인하고 계속")).toBeVisible();
  await page.evaluate(() => {
    const app = window.go.main.App;
    const control = app.Control;
    app.Control = async (thread, action, text) => {
      document.body.dataset.action = JSON.stringify([action, text]);
      if (action !== "ask") await control(thread, action, text);
    };
  });
  await box.press("Enter");
  await expect(page.locator("body")).not.toHaveAttribute("data-action");
  await box.fill("What changed?");
  await box.press("Enter");
  await expect(page.locator("body")).toHaveAttribute(
    "data-action",
    JSON.stringify(["ask", "What changed?"]),
  );
  await expect(button("승인하고 계속")).toBeEnabled();
  await box.fill("Include tests");
  await button("승인하고 계속").click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-action",
    JSON.stringify(["resume", "Include tests"]),
  );
  await expect(button("일시정지")).toBeVisible();
});

test("late launch responses preserve navigation and a draft retyped in flight", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("새 프로젝트").click();
  await button("새 프로젝트").click();
  await button("Atlas").first().click();
  const box = page.getByLabel("메시지", { exact: true });
  await page.evaluate(() => {
    const app = window.go.main.App;
    const start = app.Start;
    app.Start = async (...args) => {
      await new Promise<void>((resolve) =>
        window.addEventListener("finish-start", () => resolve(), {
          once: true,
        }),
      );
      return start(...args);
    };
  });
  await box.fill("Run in Atlas");
  await box.press("Enter");
  await expect(button("보내기")).toBeDisabled();
  await box.fill("");
  await box.fill("Run in Atlas");
  await button("Orbit").first().click();
  await expect(button("작업 프로젝트 선택")).toContainText("Orbit");
  await page.evaluate(() => window.dispatchEvent(new Event("finish-start")));
  await expect(page.locator(".thread")).toHaveCount(1);
  await expect(button("작업 프로젝트 선택")).toContainText("Orbit");
  await page.locator(".projectRow .pick").first().click();
  await expect(box).toHaveValue("Run in Atlas");
});

test("desktop commands work before adding a project and command typos never launch jobs", async ({
  page,
}) => {
  const box = page.getByLabel("메시지", { exact: true });
  for (const [command, title] of [
    ["/help", "Baton 사용 방법"],
    ["/usage", "사용량과 한도"],
    ["/status", "실행 현황"],
    ["/settings", "새 프로젝트 기본 설정"],
    ["/font", "글꼴과 크기"],
  ]) {
    await box.fill(command);
    await box.press("Enter");
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await expect(page.locator(".projectRow")).toHaveCount(0);
  await box.fill("First draft");
  await box.press("Enter");
  await expect(page.getByLabel("작업 프로젝트 선택")).toContainText("Atlas");
  await expect(box).toHaveValue("First draft");
  await box.fill("/usgae");
  await box.press("Enter");
  await expect(page.getByRole("alert")).toContainText("/help");
  await expect(box).toHaveValue("/usgae");
  await expect(page.locator(".thread")).toHaveCount(0);
});
test("folder lifecycle", async ({ page }) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  const group = (name: string) =>
    page.locator(".projectGroup").filter({ has: btn(name + " 폴더") });
  await page.setViewportSize({ width: 900, height: 650 });
  await btn("새 프로젝트").click();
  await btn("새 프로젝트").click();
  await btn("Orbit 즐겨찾기").click();
  await expect(page.locator(".projectRow .pick").first()).toContainText(
    "Orbit",
  );
  await btn("폴더 만들기").click();
  await page.getByLabel("폴더 이름", { exact: true }).fill("개인");
  await page.getByLabel("Atlas 선택", { exact: true }).check();
  await btn("저장").click();
  await expect(group("개인")).toContainText("Atlas");
  await expect(group("미분류")).toContainText("Orbit");
  await btn("개인 폴더").click();
  await expect(page.locator(".projectRow")).toHaveCount(1);
  await btn("프로젝트 검색").click();
  await page.getByLabel("프로젝트 필터").fill("atlas");
  await expect(page.locator(".projectRow")).toHaveCount(1);
  await expect(page.locator(".projectRow .pick").first()).toContainText(
    "Atlas",
  );
  await page.keyboard.press("Escape");
  await btn("개인 폴더").click();
  await btn("개인 폴더 편집").click();
  await page.getByLabel("폴더 이름", { exact: true }).fill("백엔드");
  await btn("저장").click();
  await page
    .locator(".projectRow .pick")
    .filter({ hasText: "Orbit" })
    .dragTo(btn("백엔드 폴더"));
  await expect(group("백엔드")).toContainText("Orbit");
  await expect(page.locator(".projectRow .pick").first()).toContainText(
    "Orbit",
  );
  await btn("상위 폴더로 묶기").click();
  await expect(group("Developer")).toContainText("Orbit");
  await btn("상위 폴더로 묶기").click();
  await btn("백엔드 폴더 편집").click();
  await btn("폴더 삭제").click();
  await btn("폴더만 삭제").click();
  await expect(page.locator(".projectRow")).toHaveCount(2);
  await expect(btn("백엔드 폴더")).toHaveCount(0);
});

test("open project Markdown, render math and diagrams, follow local files only", async ({
  page,
}, info) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  let external = false;
  page.on("request", (r) => {
    if (r.url().includes("example.invalid")) external = true;
  });
  await btn("새 프로젝트").click();
  await page.keyboard.press("Meta+o");
  await expect(page.getByLabel("문서 필터")).toBeFocused();
  await btn("README.md").click();
  const preview = page.locator(".readerText");
  await expect(preview.locator("table")).toBeVisible();
  await expect(preview.locator(".katex")).toBeVisible();
  const figure = preview.getByRole("img", { name: "Mermaid 다이어그램" });
  await expect(figure).toBeVisible();
  await expect
    .poll(() => figure.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(0);
  await expect(preview.locator("script,iframe,object,svg a")).toHaveCount(0);
  expect(external).toBe(false);
  await btn("확대").click();
  await expect(figure).toHaveAttribute("style", /125%/);
  await page.screenshot({ path: info.outputPath("reader.png") });
  await btn("원문").click();
  await expect(page.locator(".readerRaw")).toContainText("flowchart");
  await btn("미리보기").click();
  await btn("See guide").click();
  await expect(page.getByRole("heading", { name: "Guide" })).toBeVisible();
  await btn("Escape").click();
  await expect(page.getByRole("alert")).toContainText("프로젝트 밖");
  await btn("이전 위치").click();
  await btn("design.mmd").click();
  await expect(page.locator(".diagramIssue")).toBeVisible();
  await expect(page.locator(".readerPane")).toContainText("bad syntax");
});

test("terminal tabs isolate projects, split two agents and keep running when hidden", async ({
  page,
}, info) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await page.evaluate(() => {
    window.go.main.App.WriteTerminal = async (id, text) => {
      document.body.dataset.key = id + text;
    };
  });
  await btn("새 프로젝트").click();
  await btn("터미널").click();
  await btn("셸 새 탭").click();
  await expect(page.locator(".xterm-rows")).toContainText("Session s1");
  await page.keyboard.press("w");
  await expect(page.locator("body")).toHaveAttribute("data-key", "s1w");
  await btn("Claude Code 새 탭").click();
  await btn("Codex 새 탭").click();
  await btn("분할 보기").click();
  await expect(page.locator(".xterm-rows")).toHaveCount(2);
  await expect(page.locator(".termPanes")).toContainText("Session s3");
  await expect(page.locator(".termPanes")).toContainText("Session s2");
  await expect(page.locator(".termFoot")).toContainText("에이전트 2");
  await page.screenshot({ path: info.outputPath("terminal.png") });
  await btn("대화로").click();
  await expect(page.locator(".ptyHost")).toHaveCount(0);
  await btn("새 프로젝트").click();
  await page.keyboard.press("Meta+j");
  await expect(page.locator(".termEmpty")).toContainText("Orbit");
  await page.locator(".projectRow .pick").first().click();
  await btn("터미널").click();
  await expect(page.locator(".termStrip > span")).toHaveCount(3);
  await btn("Codex 3 닫기").click();
  await btn("취소").click();
  await expect(page.locator(".termStrip > span")).toHaveCount(3);
  await btn("Codex 3 닫기").click();
  await btn("종료하고 닫기").click();
  await expect(page.locator(".termStrip > span")).toHaveCount(2);
});

test("independent font controls match preview, recalculate composer, retain compact labels", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 840, height: 600 });
  await btn("새 프로젝트").click();
  const box = page.getByLabel("메시지", { exact: true });
  await box.fill("Example text ".repeat(13));
  const before = await box.evaluate((el) => el.clientHeight);
  await btn("글꼴과 크기").click();
  await expect(page.locator(".typeControl select")).toHaveCount(11);
  await page.locator("#number-chat").fill("18");
  await page.locator("#number-chat").press("Tab");
  await expect(page.locator(".typeSample p")).toHaveCSS("font-size", "18px");
  await page.locator("#size-composer").press("End");
  await page.locator("#size-sidebar").press("End");
  await page.locator("#spacing-composer").press("End");
  await page.locator("#size-doc").press("End");
  await btn("저장").click();
  await expect(box).toHaveCSS("font-size", "24px");
  await expect
    .poll(() => box.evaluate((el) => el.clientHeight))
    .toBeGreaterThan(before);
  expect(
    await page
      .locator(".usageLine > span:first-child")
      .evaluateAll((nodes) =>
        nodes.every((n) => n.scrollWidth <= n.clientWidth + 1),
      ),
  ).toBe(true);
  await btn("프로젝트 문서").click();
  await btn("README.md").click();
  await expect(page.locator(".readerText")).toHaveCSS("font-size", "26px");
});

test("attach role references and skills without affecting sibling agents", async ({
  page,
}, info) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("새 프로젝트").click();
  await btn("설정").click();
  await btn("planner 지침 및 자료").click();
  await btn("planner 추천 목록").click();
  await btn("planner docs/plan.md 추가").click();
  await page.getByLabel("planner 스킬 이름 또는 경로").fill("review-skill");
  await btn("planner 스킬 추가").click();
  await expect(btn("planner review-skill 제거")).toBeVisible();
  await page.screenshot({ path: info.outputPath("role.png") });
  await page.getByText("워크플로 YAML", { exact: true }).click();
  const value = parse(
    await page.getByLabel("YAML", { exact: true }).inputValue(),
  );
  expect(value.agents.planner.skills).toEqual(["review-skill"]);
  expect(value.agents.planner.context).toEqual(["docs/plan.md"]);
  expect(value.agents.reviewer.skills).toBeUndefined();
});

test("pick files from a shared folder and unlink without detaching files", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("새 프로젝트").click();
  await btn("설정").click();
  await btn("planner 지침 및 자료").click();
  await btn("파일 추가").click();
  await expect(btn("planner docs/plan.md 제거")).toBeVisible();
  await btn("폴더 연결").click();
  await btn("design").click();
  await btn("SKILL.md").click();
  await expect(
    page.getByText("Review/SKILL.md", { exact: true }),
  ).toBeVisible();
  await btn("/Personal/Review 연결 해제").click();
  await expect(btn("/Personal/Review")).toHaveCount(0);
  await page.getByText("워크플로 YAML", { exact: true }).click();
  const value = parse(
    await page.getByLabel("YAML", { exact: true }).inputValue(),
  );
  expect(value.agents.planner.context).toEqual(["docs/plan.md"]);
  expect(value.agents.planner.skills).toEqual([
    "@ABCDEFGHIJKLMNOPQRSTUVWXYZ/SKILL.md",
  ]);
  expect(value.agents.reviewer.skills).toBeUndefined();
});

test("restoring a terminal never sends historical cursor reports to its process", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await page.evaluate(() => {
    const data = "Ready\x1b[6n";
    let sent = 0;
    window.go.main.App.ReadTerminal = async (_, offset) => ({
      data: offset ? "" : btoa(data),
      offset: data.length,
      exited: false,
      truncated: false,
    });
    window.go.main.App.WriteTerminal = async () => {
      document.body.dataset.replies = String(++sent);
    };
  });
  await btn("새 프로젝트").click();
  await btn("터미널").click();
  await btn("셸 새 탭").click();
  await expect(page.locator("body")).toHaveAttribute("data-replies", "1");
  await expect(page.locator(".xterm-rows")).toContainText("Ready");
  await btn("대화로").click();
  await btn("터미널").click();
  await expect(page.locator(".xterm-rows")).toContainText("Ready");
  await page.keyboard.press("w");
  await expect(page.locator("body")).toHaveAttribute("data-replies", "2");
});

test("preview the review assignment, protect drafts and route local commands", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("새 프로젝트").click();
  await btn("리뷰만").click();
  const hint = page.getByRole("button", { name: /reviewer 설정 열기/ });
  await expect(hint).toContainText("Claude Code · opus · high · 자료 0개");
  await hint.click();
  await expect(btn("reviewer 지침 및 자료")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await btn("reviewer 추천 목록").click();
  await btn("reviewer docs/plan.md 추가").click();
  await btn("닫기").click();
  await expect(btn("계속 편집")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(btn("저장하지 않고 닫기")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(btn("reviewer docs/plan.md 제거")).toBeVisible();
  await btn("닫기").click();
  await btn("저장하지 않고 닫기").click();
  await expect(hint).toContainText("자료 0개");
  await hint.click();
  await btn("reviewer 추천 목록").click();
  await btn("reviewer docs/plan.md 추가").click();
  await btn("저장").click();
  await expect(hint).toContainText("자료 1개");
  const box = page.getByLabel("메시지", { exact: true });
  await box.fill("/terminal");
  await expect(page.locator(".dispatchHint")).toContainText(
    "모델에 전송되지 않습니다",
  );
  await btn("터미널 열기").click();
  await expect(page.locator(".termEmpty")).toBeVisible();
  await expect(page.locator(".thread")).toHaveCount(0);
});

test("step access maps to CLI modes, preserves approvals and protects assistants", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("새 프로젝트").click();
  await btn("설정").click();
  await btn("권한").click();
  const mode = page.getByLabel("build implement 권한", { exact: true });
  const approval = page.getByLabel("build implement 사전 승인", {
    exact: true,
  });
  await expect(mode).toHaveValue("write");
  await expect(page.getByText(/보조 · security \(read-only\)/)).toBeVisible();
  await mode.selectOption("yolo");
  await expect(approval).toBeChecked();
  await expect(approval).toBeDisabled();
  await expect(page.getByText(/dangerously-bypass-approvals/)).toBeVisible();
  await page.getByLabel("build fix 권한", { exact: true }).selectOption("auto");
  await page.getByLabel("build verify 사전 승인").check();
  const group = page.locator(".stepTeam").nth(2);
  await group.locator("summary").click();
  await group.getByLabel("build review 보조 planner").check();
  await group.getByLabel("build review 보조 assistant").check();
  await group.getByLabel("build review 보조 tester").check();
  await expect(group.getByLabel("build review 보조 fixer")).toBeDisabled();
  await expect(
    group.getByRole("option", { name: "planner", exact: true }),
  ).toBeDisabled();
  await btn("저장").click();
  await page.getByLabel("메시지", { exact: true }).fill("Access preview");
  await expect(page.locator(".dispatchHint")).toContainText("YOLO 단계 포함");
  await btn("설정").click();
  await btn("권한").click();
  await expect(mode).toHaveValue("yolo");
  await expect(page.getByLabel("build fix 권한", { exact: true })).toHaveValue(
    "auto",
  );
  await expect(page.getByLabel("build verify 사전 승인")).toBeChecked();
  await expect(page.getByText(/security \(read-only\).*planner/)).toBeVisible();
  await mode.selectOption("read");
  await expect(approval).not.toBeChecked();
  await btn("워크플로 YAML").click();
  await expect(page.getByLabel("YAML", { exact: true })).not.toHaveValue(
    /permission: yolo/,
  );
});

test("plugin management separates CLIs, supports cancellation and opens an interactive Chrome tab", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("새 프로젝트").click();
  await btn("플러그인과 Chrome").click();
  await expect(page.getByText("openai-bundled")).toBeVisible();
  await expect(btn("삭제")).toHaveCount(0);
  await btn("Claude Code").click();
  await btn("마켓플레이스").click();
  await page.getByLabel("플러그인 검색").fill("second");
  await expect(page.getByText("tools", { exact: true })).toBeVisible();
  page.once("dialog", (dialog) => dialog.dismiss());
  await btn("설치").click();
  await expect(btn("설치")).toBeEnabled();
  for (const action of ["설치", "비활성화", "활성화", "삭제"]) {
    page.once("dialog", async (dialog) => {
      expect(dialog.message()).toBe("second@tools");
      await dialog.accept();
    });
    await btn(action).click();
  }
  await expect(btn("설치")).toBeEnabled();
  await btn("Chrome 세션 열기").click();
  await expect(btn("Claude Code · Chrome 1")).toBeVisible();
  await expect(page.locator(".thread")).toHaveCount(0);
  await btn("대화로").click();
  await page.getByLabel("메시지", { exact: true }).fill("/plugins");
  await btn("플러그인과 Chrome 열기").click();
  await btn("Chrome 세션 열기").click();
  await expect(btn("Codex · Chrome 2")).toBeVisible();
});

const fallbackGraph = [
  "This Mermaid diagram doesn't fit the current terminal width.",
  "flowchart LR",
  '    subgraph Before["기존"]',
  "        A[Start] --> B[Build] --> C[End]",
  "    end",
  "",
  '    subgraph After["변경 후"]',
  "        J[Start] --> D[Prepare] --> K[Build] --> E[Check] --> L[Publish] --> M[Report] --> N[End]",
  "    end",
  "",
  "    A -->|Report| O[Monitor]",
  "    J -->|Report| O",
  "",
  "    style D fill:#dcfce7,stroke:#16a34a",
  "    style E fill:#dcfce7,stroke:#16a34a",
  "    style O fill:#dbeafe,stroke:#2563eb",
];
test("terminal restores a wide Mermaid flowchart across soft wraps, ANSI colors and split reads", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 890, height: 690 });
  await page.evaluate((lines) => {
    const bytes = new TextEncoder().encode(
      "\x1b[33m" + lines.join("\r\n") + "\x1b[0m\r\n\r\n› Next request",
    );
    window.go.main.App.ReadTerminal = async (_, offset) => {
      const chunk = bytes.slice(offset, offset + 85);
      return {
        data: btoa(String.fromCharCode(...chunk)),
        offset: offset + chunk.length,
        exited: false,
        truncated: false,
      };
    };
  }, fallbackGraph);
  await btn("새 프로젝트").click();
  await btn("터미널").click();
  await btn("Codex 새 탭").click();
  await expect(page.locator(".xterm-rows")).toContainText("Next request");
  await btn("Mermaid 다이어그램 보기").click();
  const diagram = page.locator(".diagramViewer img");
  await expect(diagram).toBeVisible();
  await expect
    .poll(() => diagram.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  const svg = await diagram.evaluate((img: HTMLImageElement) =>
    decodeURIComponent(img.src),
  );
  expect(svg).toContain("Monitor");
  expect(svg).toContain("변경 후");
  expect(svg).toContain("dcfce7");
  await btn("확대").click();
  await expect(btn("125%")).toBeVisible();
  await btn("소스").click();
  const code = page.locator(".diagramViewer .source");
  await expect(code).toContainText("stroke:#2563eb");
  await expect(code).not.toContainText("Next request");
  await page.keyboard.press("Escape");
  await expect(page.locator(".xterm-rows")).toContainText("Next request");
});

test("a terminal width fallback pasted into chat opens a full diagram without swallowing the next paragraph", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("새 프로젝트").click();
  await page.evaluate((lines) => {
    const snapshot = window.go.main.App.Snapshot;
    window.go.main.App.Snapshot = async (id) => {
      const result = JSON.parse(await snapshot(id));
      if (result.threads[0]?.messages?.[1])
        result.threads[0].messages[1].text =
          lines.join("\n") + "\n\nNext paragraph.";
      return JSON.stringify(result);
    };
  }, fallbackGraph);
  await page.getByLabel("메시지", { exact: true }).fill("Visualize this");
  await btn("보내기").click();
  await expect(page.getByText("Next paragraph.")).toBeVisible();
  await btn("다이어그램 전체 보기").click();
  await expect(page.locator(".diagramViewer img")).toBeVisible();
});

test("a registered role can join the review and changing the implementation provider clears elevated access", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("새 프로젝트").click();
  await btn("설정").click();
  await page.getByLabel("새 역할 ID").fill("developer");
  await expect(btn("역할 추가")).toBeDisabled();
  await page.getByLabel("새 역할 ID").fill("observer");
  await page.getByLabel("새 역할 CLI").selectOption("claude");
  await btn("역할 추가").click();
  await expect(page.getByLabel("observer 담당", { exact: true })).toHaveValue(
    "claude",
  );
  await btn("권한").click();
  await page
    .getByLabel("build implement 권한", { exact: true })
    .selectOption("yolo");
  await page.locator(".stepTeam").nth(2).locator("summary").click();
  await page.getByLabel("build review 보조 observer").check();
  await btn("에이전트").click();
  await page
    .getByLabel("developer 담당", { exact: true })
    .selectOption("claude");
  await btn("저장").click();
  await btn("설정").click();
  await btn("권한").click();
  await expect(
    page.getByLabel("build implement 권한", { exact: true }),
  ).toHaveValue("write");
  await expect(page.getByText(/observer \(plan\)/)).toBeVisible();
});
async function openReaderFixture(page: import("@playwright/test").Page) {
  await page.getByLabel("새 프로젝트", { exact: true }).click();
  await page.evaluate(() => {
    const app = window.go.main.App;
    const snapshot = app.Snapshot;
    const rows: Thread["messages"] = Array.from({ length: 47 }, (_, i) => ({
      role: "user",
      text: "Message " + (i + 1) + "\nBuild notes\nMore context",
    }));
    let archived = 0;
    window.addEventListener(
      "roll-history",
      () => {
        rows.push({ role: "user", text: "Message 48" });
        archived = 24;
      },
      { once: true },
    );
    app.Previous = async () => rows.slice(0, archived);
    app.Snapshot = async (id) => {
      const data: State = JSON.parse(await snapshot(id));
      const selected = data.threads.find((item) => item.id === id);
      if (selected) {
        selected.messages = rows.slice(archived);
        selected.older = archived;
      }
      return JSON.stringify(data);
    };
  });
  const input = page.getByLabel("메시지", { exact: true });
  await input.fill("Review yesterday's build");
  await input.press("Enter");
  const list = page.locator(".messages");
  const distance = () =>
    list.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  await expect(page.getByText("Message 47")).toBeInViewport();
  await expect.poll(distance).toBeLessThanOrEqual(1);
  const anchor = page.getByText("Message 37");
  async function readHistory() {
    await anchor.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(page.getByLabel("최신 메시지로 이동")).toBeVisible();
  }
  return { input, distance, anchor, readHistory };
}

test("follow the latest message as the editor and window resize", async ({
  page,
}) => {
  const { input, distance } = await openReaderFixture(page);
  await input.fill("Can you explain?\n".repeat(10));
  await expect.poll(distance).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1320, height: 662 });
  await expect.poll(distance).toBeLessThanOrEqual(1);
});

test("stay on the same message across terminal and conversation switches", async ({
  page,
}) => {
  const { anchor, readHistory } = await openReaderFixture(page);
  await readHistory();
  await page.keyboard.press("Meta+j");
  await expect(page.locator(".messages")).not.toBeVisible();
  await page.keyboard.press("Meta+j");
  await expect(anchor).toBeInViewport();
  await page.keyboard.press("Meta+n");
  await expect(page.locator(".messages")).not.toBeVisible();
  await page.locator(".thread").first().click();
  await expect(anchor).toBeInViewport();
});

test("archiving the live history page retains the message being read", async ({
  page,
}) => {
  const { anchor, readHistory } = await openReaderFixture(page);
  await readHistory();
  await page.evaluate(() => {
    window.dispatchEvent(new Event("roll-history"));
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByText("Message 48")).toBeAttached();
  await expect(anchor).toBeInViewport();
});
test("loading earlier Markdown does not shift the first visible message after lazy rendering", async ({
  page,
}) => {
  await page.getByLabel("새 프로젝트", { exact: true }).click();
  await page.evaluate(() => {
    window.go.main.App.Previous = async () =>
      Array.from({ length: 24 }, (_, i) => ({
        role: "assistant",
        text: "## History " + (i + 1) + "\n\n- first\n- second\n- third",
      }));
    const snapshot = window.go.main.App.Snapshot;
    window.go.main.App.Snapshot = async (id) => {
      const data: State = JSON.parse(await snapshot(id));
      const t = data.threads.find((item) => item.id === id);
      if (t) {
        t.older = 24;
        t.messages = Array.from({ length: 24 }, (_, i) => ({
          role: "user",
          text: "Message " + (25 + i),
        }));
      }
      return JSON.stringify(data);
    };
  });
  const input = page.getByLabel("메시지", { exact: true });
  await input.fill("Inspect the build");
  await input.press("Enter");
  await expect(page.getByText("Message 48")).toBeInViewport();
  const previous = page.getByRole("button", { name: "이전 메시지 보기" });
  await previous.scrollIntoViewIfNeeded();
  await page.locator(".messages").evaluate((el) => (el.scrollTop = 0));
  const anchor = page.getByText("Message 25");
  await expect(anchor).toBeInViewport();
  const y = () => anchor.evaluate((el) => el.getBoundingClientRect().top);
  const before = await y();
  await previous.click();
  await expect(
    page.getByRole("heading", { name: "History 24" }),
  ).toBeAttached();
  await expect.poll(async () => Math.abs((await y()) - before)).toBeLessThan(2);
});

test("splits retain pane positions and keyboard routing across project switches", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const headers = page.locator(".termColumn > small");
  const toggle = button("분할 보기");
  await page.evaluate(() => {
    window.go.main.App.WriteTerminal = async (id, text) => {
      document.body.dataset.key = id + text;
    };
  });
  await button("새 프로젝트").click();
  await button("터미널").click();
  await button("셸 새 탭").click();
  await button("Codex 새 탭").click();
  await button("Claude Code 새 탭").click();
  await toggle.click();
  await expect(headers).toHaveText(["Claude Code 3", "Codex 2"]);
  await page.keyboard.press("a");
  await expect(page.locator("body")).toHaveAttribute("data-key", "s3a");
  await button("셸 1").click();
  await button("Codex 2").click();
  await expect(headers).toHaveText(["셸 1", "Codex 2"]);
  await page.keyboard.press("b");
  await expect(page.locator("body")).toHaveAttribute("data-key", "s2b");
  await page.locator(".termColumn .xterm-screen").first().click();
  await expect(button("셸 1")).toHaveAttribute("aria-pressed", "true");
  await button("대화로").click();
  await button("새 프로젝트").click();
  await page.keyboard.press("Meta+j");
  await expect(page.locator(".termEmpty")).toContainText("Orbit");
  await page.locator(".projectRow .pick").first().click();
  await page.keyboard.press("Meta+j");
  await expect(headers).toHaveText(["셸 1", "Codex 2"]);
  await expect(button("셸 1")).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await button("셸 1").click();
  await page.keyboard.press("c");
  await expect(page.locator("body")).toHaveAttribute("data-key", "s1c");
  await button("셸 1 닫기").click();
  await button("종료하고 닫기").click();
  await expect(button("Codex 1")).toHaveAttribute("aria-pressed", "true");
});

test("refreshing another view does not scroll back to the selected terminal", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 840, height: 600 });
  await button("새 프로젝트").click();
  await button("터미널").click();
  for (let i = 0; i < 9; i++) await button("Claude Code 새 탭").click();
  const strip = page.locator(".termStrip");
  await expect(strip.locator("span")).toHaveCount(9);
  await expect
    .poll(() => strip.evaluate((el) => el.scrollLeft))
    .toBeGreaterThan(0);
  await strip.evaluate((el) => {
    el.scrollLeft = 0;
  });
  await page.keyboard.press("Meta+k");
  await expect(page.locator("input.search")).toBeFocused();
  expect(await strip.evaluate((el) => el.scrollLeft)).toBe(0);
});

test("a delayed terminal launch cannot block another project or leak its error", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await page.evaluate(() => {
    const open = window.go.main.App.OpenTerminal;
    window.go.main.App.OpenTerminal = async (...args) => {
      if (args[0] !== "p0") return open(...args);
      await new Promise<void>((resolve) =>
        window.addEventListener("reject-open", () => resolve(), { once: true }),
      );
      throw Error("Atlas launch failed");
    };
  });
  await btn("새 프로젝트").click();
  await btn("터미널").click();
  await btn("셸 새 탭").click();
  await btn("새 프로젝트").click();
  await btn("터미널").click();
  await expect(btn("셸 새 탭")).toBeEnabled();
  await btn("셸 새 탭").click();
  await expect(page.locator(".xterm-rows")).toContainText("Session s1");
  await page.evaluate(() => window.dispatchEvent(new Event("reject-open")));
  await expect(page.locator(".termDock")).not.toContainText(
    "Atlas launch failed",
  );
  await page.locator(".projectRow .pick").first().click();
  await btn("터미널").click();
  await expect(page.locator(".termDock")).toContainText("Atlas launch failed");
});

test("temporary terminal read failures recover without blind input", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await page.evaluate(() => {
    const read = window.go.main.App.ReadTerminal;
    let attempts = 0;
    const resume = new Promise<void>((resolve) =>
      window.addEventListener("resume-read", () => resolve(), { once: true }),
    );
    window.go.main.App.ReadTerminal = async (id, offset) => {
      if (++attempts === 1) throw Error("Connection interrupted");
      if (attempts === 2) await resume;
      return read(id, offset);
    };
    window.go.main.App.WriteTerminal = async (id, text) => {
      document.body.dataset.key = id + text;
    };
  });
  await btn("새 프로젝트").click();
  await btn("터미널").click();
  await btn("셸 새 탭").click();
  await expect(page.locator(".ptyPane")).toContainText(
    "Connection interrupted",
  );
  await page.keyboard.press("a");
  await page.evaluate(() => window.dispatchEvent(new Event("resume-read")));
  await expect(page.locator(".xterm-rows")).toContainText("Session s1");
  await expect(page.locator(".ptyPane .warning")).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveAttribute("data-key", "s1a");
  await page.keyboard.press("b");
  await expect(page.locator("body")).toHaveAttribute("data-key", "s1b");
});
test("quick open reaches an empty project and an existing terminal with the keyboard", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("새 프로젝트").click();
  await page.keyboard.press("Meta+j");
  await btn("셸 새 탭").click();
  await expect(page.locator(".xterm-rows")).toContainText("Session s1");
  await btn("새 프로젝트").click();
  const search = page.getByRole("combobox", {
    name: "대화, 프로젝트, 터미널 검색",
  });
  await page.keyboard.press("Meta+k");
  await search.fill("  /atlas ");
  await expect(page.getByRole("option")).toHaveCount(1);
  await search.press("Enter");
  await expect(btn("작업 프로젝트 선택")).toContainText("Atlas");
  await page.keyboard.press("Meta+k");
  await search.fill("Orbit");
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(btn("작업 프로젝트 선택")).toContainText("Orbit");
  await page.keyboard.press("Meta+k");
  await search.fill("shell");
  await expect(page.getByRole("option")).toContainText("셸 1");
  await search.press("Enter");
  await expect(page.locator(".xterm-rows")).toContainText("Session s1");
  await expect(page.locator(".projectRow.selected")).toContainText("Atlas");
});

test("quick open locates an archived hit without reading intervening pages", async ({
  page,
}) => {
  await page.getByLabel("새 프로젝트", { exact: true }).click();
  await page.evaluate(() => {
    const app = window.go.main.App;
    const original = app.Snapshot;
    app.Snapshot = async (id) => {
      const state: State = JSON.parse(await original(id));
      const t = state.threads.find((t) => t.id === id);
      if (t) {
        t.older = 2400;
        t.messages = Array.from({ length: 30 }, (_, i) => ({
          role: "user",
          text: "Recent " + i,
        }));
      }
      return JSON.stringify(state);
    };
    app.Search = async () => [{ id: "tp0", index: 31 }];
    app.Previous = async (_, end) => {
      document.body.dataset.offsets =
        (document.body.dataset.offsets || "") + end + ",";
      return Array.from({ length: 24 }, (_, i) => ({
        role: "user",
        text:
          i + end - 24 === 31 ? "archived cue" : "Archived " + (i + end - 24),
      }));
    };
  });
  const input = page.getByLabel("메시지", { exact: true });
  await input.fill("Release notes");
  await input.press("Enter");
  await expect(page.getByText("Recent 29")).toBeInViewport();
  await page.keyboard.press("Meta+n");
  await page.keyboard.press("Meta+k");
  const search = page.locator("input.search");
  await search.fill("archived cue");
  await expect(page.getByRole("option")).toContainText("Release notes");
  await search.press("Enter");
  const hit = page.getByText("archived cue", { exact: true });
  await expect(hit).toBeInViewport();
  await expect(hit).toHaveAttribute("data-hit", "true");
  await expect(page.locator("body")).toHaveAttribute("data-offsets", "48,");
  await page.getByLabel("최신 메시지로 이동").click();
  await expect(page.getByText("Recent 29")).toBeInViewport();
});

test("no first-keystroke layout shift, stale menu or unintentional terminal shortcut", async ({
  page,
}) => {
  await page.setViewportSize({ width: 840, height: 600 });
  await page.getByLabel("새 프로젝트", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "계획만", exact: true }),
  ).toBeVisible();
  const input = page.getByLabel("메시지", { exact: true });
  const y = () =>
    page
      .locator(".landing .puppy,.composer textarea,.composer .send")
      .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().y));
  const first = await y();
  await input.fill("a");
  expect(await y()).toEqual(first);
  await input.fill("/terminal");
  expect(await y()).toEqual(first);
  await page.getByLabel("워크플로 선택", { exact: true }).click();
  await page.keyboard.press("Meta+j");
  await expect(page.locator(".dismiss")).toHaveCount(0);
  await page.getByLabel("셸 새 탭").click();
  await expect(page.locator(".xterm-rows")).toContainText("Session s1");
  await page.keyboard.press("Meta+j");
  await expect(input).toHaveValue("/terminal");
});

test("pending launches and errors belong only to the initiating conversation", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("새 프로젝트").click();
  await btn("새 프로젝트").click();
  await page.evaluate(() => {
    const app = window.go.main.App;
    app.Start = async () => {
      await new Promise<void>((resolve) =>
        window.addEventListener("reject-launch", () => resolve(), {
          once: true,
        }),
      );
      throw Error("Orbit failed");
    };
  });
  const input = page.getByLabel("메시지", { exact: true });
  await input.fill("orbit request");
  await input.press("Enter");
  await expect(btn("보내기")).toBeDisabled();
  await page.locator(".projectRow .pick").first().click();
  await input.fill("atlas draft");
  await expect(btn("보내기")).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event("reject-launch")));
  await page.locator(".projectRow .pick").last().click();
  await expect(page.getByRole("alert")).toContainText("Orbit failed");
  await expect(input).toHaveValue("orbit request");
  await page.locator(".projectRow .pick").first().click();
  await expect(input).toHaveValue("atlas draft");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a programmatic scroll tracks new layout, respects reduced motion and stops for the user", async ({
  page,
}) => {
  const { readHistory, input, distance } = await openReaderFixture(page);
  await readHistory();
  await page.getByLabel("최신 메시지로 이동").click();
  await input.fill("Added guidance\n".repeat(10));
  await expect.poll(distance).toBeLessThanOrEqual(1);
  await readHistory();
  await page.getByLabel("최신 메시지로 이동").click();
  const list = page.locator(".messages");
  await list.dispatchEvent("wheel", { deltaY: -300 });
  await list.evaluate((el) => (el.scrollTop = 300));
  await expect.poll(distance).toBeGreaterThan(100);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByLabel("최신 메시지로 이동").click();
  expect(await distance()).toBeLessThanOrEqual(1);
});

test("quick open targets the selected split pane for keyboard input", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await page.evaluate(() => {
    window.go.main.App.WriteTerminal = async (id, text) => {
      document.body.dataset.key = id + text;
    };
  });
  await btn("새 프로젝트").click();
  await btn("터미널").click();
  await btn("셸 새 탭").click();
  await btn("Codex 새 탭").click();
  await btn("분할 보기").click();
  await expect(
    page.locator(".termColumn .xterm-helper-textarea").first(),
  ).toBeFocused();
  await page.keyboard.press("Meta+k");
  await page.locator("input.search").fill("셸 1");
  await page.keyboard.press("Enter");
  await expect(btn("셸 1")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("e");
  await expect(page.locator("body")).toHaveAttribute("data-key", "s1e");
});

async function openArchivedHistory(page: import("@playwright/test").Page) {
  await page.getByLabel("새 프로젝트", { exact: true }).click();
  await page.evaluate(() => {
    const app = window.go.main.App,
      old = app.Snapshot;
    app.Snapshot = async (id) => {
      const state: State = JSON.parse(await old(id));
      const t = state.threads.find((t) => t.id === id);
      if (t) {
        t.older = 72;
        t.messages = Array.from({ length: 25 }, (_, i) => ({
          role: "user",
          text: "Tail " + (i + 73) + "\nBuild assessment\nMore text",
        }));
      }
      return JSON.stringify(state);
    };
    app.Search = async (term) =>
      term.includes("older") ? [{ id: "tp0", index: 8 }] : [];
    app.Previous = async (_, n) => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return Array.from({ length: 24 }, (_, i) => ({
        role: "user",
        text: "Older " + (n - 23 + i) + "\nArchived assessment\nArchived text",
      }));
    };
  });
  const input = page.getByLabel("메시지", { exact: true });
  await input.fill("Assessment");
  await input.press("Enter");
  await expect(page.getByText("Tail 97")).toBeInViewport();
}
async function openArchivedHit(page: import("@playwright/test").Page) {
  await page.keyboard.press("Meta+k");
  const box = page.getByRole("combobox");
  await box.fill("Older 9");
  await expect(page.locator(".result")).toContainText("본문 9");
  await box.press("Enter");
  await expect(page.getByText("Older 9")).toBeAttached();
}
test("First ArrowDown changes selected option", async ({ page }) => {
  await openArchivedHistory(page);
  await page.keyboard.press("Meta+k");
  const box = page.getByRole("combobox");
  const options = page.getByRole("option");
  await expect(options).toHaveCount(2);
  await box.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
});
test("Open archived search result from same conversation, load bridging page", async ({
  page,
}) => {
  await openArchivedHistory(page);
  await openArchivedHit(page);
  await expect(page.getByText("Older 9")).toBeInViewport();
  const button = page.getByText("이후 메시지 보기");
  await button.click();
  await expect(page.getByText("Older 25")).toBeAttached();
  await button.click();
  await expect(page.getByText("Older 49")).toBeAttached();
  await expect(page.locator("[data-message]")).toHaveCount(97);
});
test("Return to archived page via terminal when reload is slow", async ({
  page,
}) => {
  await openArchivedHistory(page);
  await page.getByText("이전 메시지 보기").click();
  const item = page.getByText("Older 60");
  await item.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await item.evaluate(
    () =>
      new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      ),
  );
  await expect(page.locator(".jump")).toBeVisible();
  await page.keyboard.press("Meta+j");
  await expect(page.locator(".messages")).toHaveCount(0);
  await page.keyboard.press("Meta+j");
  await expect(item).toBeInViewport();
});
test("opening a terminal closes menus and keeps the inspector choice at compact widths", async ({
  page,
}) => {
  const { input } = await openReaderFixture(page);
  await page.setViewportSize({ width: 850, height: 630 });
  await expect(page.locator(".inspector")).toBeVisible();
  await page.keyboard.press("Meta+j");
  await expect(page.locator(".sidebar")).toBeVisible();
  await page.keyboard.press("Meta+b");
  await expect(page.locator(".sidebar")).toBeHidden();
  await page.keyboard.press("Meta+j");
  await expect(input).toBeVisible();
  await expect(page.locator(".inspector")).toBeVisible();
});

test("wait for the selected project's settings before dispatching a draft", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  const box = page.getByLabel("메시지", { exact: true });
  await btn("새 프로젝트").click();
  await btn("계획만").click();
  await box.fill("Plan in Atlas");
  await btn("새 프로젝트").click();
  await expect(btn("워크플로 선택")).toBeEnabled();
  await page.evaluate(() => {
    const app = window.go.main.App;
    const load = app.Settings;
    app.Settings = async (id) => {
      await new Promise<void>((resolve) =>
        window.addEventListener("settings-ready", () => resolve(), {
          once: true,
        }),
      );
      return load(id);
    };
  });
  await page.locator(".projectRow .pick").first().click();
  await expect(btn("워크플로 선택")).toContainText("계획만");
  await expect(btn("보내기")).toBeDisabled();
  await box.press("Enter");
  await page.evaluate(() => window.dispatchEvent(new Event("settings-ready")));
  await expect(btn("보내기")).toBeEnabled();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".thread")).toHaveCount(0);
  await expect(box).toHaveValue("Plan in Atlas");
  await expect(btn("워크플로 선택")).toContainText("계획만");
});
