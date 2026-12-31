export type Provider = string;
export type ProviderInfo = {
  interactive?: boolean;
  plugins?: boolean;
  chrome?: "extension" | "devtools";
  modes?: { read: string; write: string; auto?: string; yolo?: string };
  name: string;
  levels: string[];
  statusLine?: boolean;
  models?: string[];
};
export type LimitWindow = {
  scope: string;
  label: string;
  remaining: number;
  observed: number;
  reset: number;
  source: string;
};
export type ProviderStatus = {
  reason?: string;
  windows?: LimitWindow[];
  models?: { id: string; default?: boolean; levels?: string[] }[];
  note?: string;
};
export type Agent = {
  provider: Provider;
  model?: string;
  effort?: string;
  instructions?: string;
  context?: string[];
  skills?: string[];
};
export type Step = {
  id: string;
  name: string;
  agent: string;
  assistants?: string[];
  prompt: string;
  access?: "read" | "write";
  permission?: "" | "auto" | "yolo";
  approval?: boolean;
  checks?: { git_diff_check?: boolean; files_exist?: string[] };
  timeout_seconds?: number;
};
export type Workflow = {
  id: string;
  name: string;
  steps: Step[];
  shortcut?: string;
  repair?: { max_attempts: number; restart_at: string; step: Step };
};
export type GitRules = {
  rules: string;
  rules_file?: string;
  types: string[];
  subject_max: number;
  commit: string;
  pr_title: string;
  pr_body: string;
  required_sections?: string[];
};
export type Config = {
  version: 1;
  context?: string[];
  instructions?: string;
  agents: Record<string, Agent>;
  workflows: Workflow[];
  chat: string;
  git: GitRules;
  timeout_seconds: number;
};
export type Project = {
  id: string;
  name: string;
  path: string;
  branch: string;
};
export type Status =
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "stopped"
  | "blocked"
  | "waiting"
  | "stopping";
export type Activity = {
  mode?: string;
  permission?: Step["permission"];
  tests?: "passed" | "failed" | "not_run" | "not_applicable";
  usage?: { input_tokens: number; output_tokens: number; model?: string };
  id: string;
  step: string;
  name: string;
  agent: string;
  provider: Provider;
  model: string;
  effort: string;
  parent?: string;
  status: Status;
  started: number;
  ended: number;
  detail: string;
  report: string;
};
export type Message = {
  role: "user" | "assistant" | "notice";
  text: string;
  activity?: string;
  author?: Pick<Activity, "name" | "provider" | "agent">;
};
export type Thread = {
  older?: number;
  id: string;
  project: string;
  title: string;
  workflow: string;
  status: Status;
  updated: number;
  activities: Activity[];
  messages: Message[];
  pause_requested: boolean;
  reason: string;
  stages: string[];
};
export type State = {
  page_size: number;
  projects: Project[];
  threads: Thread[];
  providers: Record<Provider, boolean>;
  catalog: Record<Provider, ProviderInfo>;
  config_dir: string;
  warning?: string;
};
export type Change = {
  path: string;
  patch: string;
  added: number;
  removed: number;
  kind: string;
};
export type Diff = { branch: string; files: Change[]; truncated: boolean };
export type Settings = { raw: string; config: Config; path: string };
