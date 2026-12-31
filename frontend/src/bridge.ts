import type {
  Config,
  Settings,
  Diff,
  State,
  Status,
  Provider,
  Message,
} from "./types";

type Backend = {
  Snapshot(selected: string): Promise<string>;
  Previous(id: string, before: number): Promise<Message[]>;
  Search(query: string): Promise<string[]>;
  CreateWorktree(id: string, name: string): Promise<string>;
  ChooseProject(): Promise<string>;
  RemoveProject(id: string): Promise<void>;
  Start(
    project: string,
    thread: string,
    workflow: string,
    message: string,
  ): Promise<string>;
  Control(thread: string, action: string, text: string): Promise<void>;
  Settings(id: string): Promise<Settings>;
  Validate(raw: string): Promise<Config>;
  SaveConfig(id: string, raw: string): Promise<void>;
  DefaultConfig(): Promise<string>;
  DefaultSettings(): Promise<Settings>;
  SaveDefault(raw: string): Promise<void>;
  PreviewGitRules(id: string, raw: string): Promise<string>;
  Changes(id: string, expanded: string[]): Promise<Diff>;
};
declare global {
  interface Window {
    go: { main: { App: Backend } };
    runtime: {
      EventsOn: (event: string, cb: (...args: string[]) => void) => () => void;
      ClipboardSetText: (text: string) => Promise<boolean>;
    };
  }
}
export const api = (): Backend => window.go.main.App;
export const statusText: Record<Status, string> = {
  running: "진행 중",
  waiting: "대기",
  stopped: "중지됨",
  stopping: "중지 중",
  blocked: "확인 필요",
  failed: "실패",
  paused: "승인 대기",
  completed: "완료",
};
export const providerText: Record<Provider, string> = {
  codex: "Codex",
  claude: "Claude Code",
};
export function busy(status?: Status): boolean {
  return (
    !!status && ["running", "paused", "stopping", "waiting"].includes(status)
  );
}
export async function snapshot(selected: string): Promise<State> {
  return JSON.parse(await api().Snapshot(selected)) as State;
}
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
