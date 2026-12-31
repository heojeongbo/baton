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
  await page.addInitScript(
    ({ config, raw }) => {
      const state: State = {
        projects: [],
        threads: [],
        providers: { claude: true, codex: true },
        catalog: {
          codex: {
            name: "Codex",
            levels: ["low", "medium", "high", "xhigh", "max", "ultra"],
          },
          claude: {
            name: "Claude Code",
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
      window.go = {
        main: {
          App: {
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
                .filter((t) => t.messages.some((m) => m.text.includes(query)))
                .map((t) => t.id),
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
              config,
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
  await expect(page.locator(".typeSample code")).toHaveCSS("font-size", "18px");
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
  await expect(page.locator(".codebox .line")).toHaveCSS("font-size", "18px");
  await page.locator(".tabs").getByText("변경 사항").click();
  await btn("src/auth.ts 크게 보기").click();
  await expect(page.locator(".bigDiff .line.plus")).toHaveCSS(
    "font-size",
    "18px",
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
