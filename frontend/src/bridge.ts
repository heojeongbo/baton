import type {
  Config,
  Settings,
  Diff,
  State,
  Status,
  ProviderStatus,
  Message,
} from "./types";

export type Entry = { name: string; directory: boolean };
export type TerminalKind = string;
export type PluginAction =
  "install" | "remove" | "update" | "enable" | "disable";
export type Plugin = {
  id: string;
  version?: string;
  description?: string;
  installed: boolean;
  enabled: boolean;
  actions: PluginAction[] | null;
};
export type PluginPage = {
  items: Plugin[];
  total: number;
  installed: number;
  connector?: "baton" | "system";
  package?: string;
};
export type TerminalInfo = {
  id: string;
  project: string;
  kind: TerminalKind;
  exited: boolean;
};
export type RoleSources = { folders: string[]; files: Record<string, string> };
export type RoleSelection = {
  sources: RoleSources;
  context: string[];
  skills: string[];
};
type Backend = {
  PluginPage(
    provider: string,
    full: boolean,
    query: string,
    offset: number,
    refresh: boolean,
  ): Promise<PluginPage>;
  ChangePlugin(
    provider: string,
    id: string,
    action: PluginAction,
  ): Promise<boolean>;
  RoleFolderEntries(
    path: string,
    rel: string,
  ): Promise<{ items: Entry[]; partial: boolean }>;
  AttachRoleFile(
    project: string,
    path: string,
    rel: string,
  ): Promise<RoleSelection>;
  RoleSources(): Promise<RoleSources>;
  ChooseRoleFolder(): Promise<RoleSources>;
  UnlinkRoleFolder(folder: string): Promise<RoleSources>;
  ChooseRoleFiles(id: string, folder: string): Promise<RoleSelection>;
  RoleFiles(id: string): Promise<{ context: string[]; skills: string[] }>;
  DocumentEntries(
    project: string,
    directory: string,
  ): Promise<{ items: Entry[]; partial: boolean }>;
  ReadDocument(project: string, path: string): Promise<string>;
  OpenTerminal(
    project: string,
    kind: TerminalKind,
    cols: number,
    rows: number,
  ): Promise<TerminalInfo>;
  Terminals(): Promise<TerminalInfo[]>;
  ReadTerminal(
    id: string,
    offset: number,
  ): Promise<{
    data: string;
    offset: number;
    truncated: boolean;
    exited: boolean;
  }>;
  WriteTerminal(id: string, data: string): Promise<void>;
  ResizeTerminal(id: string, cols: number, rows: number): Promise<void>;
  CloseTerminal(id: string): Promise<void>;
  ProviderStatus(id: string): Promise<ProviderStatus>;
  Snapshot(selected: string): Promise<string>;
  Previous(id: string, before: number): Promise<Message[]>;
  Search(query: string): Promise<{ id: string; index: number }[]>;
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
