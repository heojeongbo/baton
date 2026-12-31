import { LockKeyhole, ShieldAlert } from "lucide-react";
import { useCatalog } from "./catalog";
import type { Config, Step, ProviderInfo } from "./types";
import "./permissions.css";

type Mode = "read" | "write" | "auto" | "yolo";
const labels: Record<Mode, string> = {
  read: "읽기 전용",
  write: "편집 허용",
  auto: "자동 심사",
  yolo: "YOLO · CLI 승인 생략",
};

function stepMode(step?: Step): Mode {
  return step?.access === "write" ? step.permission || "write" : "read";
}

function modeDetail(mode: Mode, provider: string, service?: ProviderInfo) {
  const tag = service?.modes?.[mode] || labels[mode];
  if (mode === "yolo")
    return (
      tag +
      " · 격리된 환경에서만 사용하세요. 프로젝트 밖의 파일과 명령에 영향을 줄 수 있습니다."
    );
  if (mode === "auto")
    return (
      tag +
      " · CLI가 작업 위험을 판단합니다. 계정·모델에 따라 거부되거나 지원되지 않을 수 있습니다."
    );
  if (provider === "claude")
    return (
      tag +
      (mode === "read"
        ? " · Read, Grep, Glob만 요청합니다."
        : " · 파일 편집을 허용합니다. Bash 실행은 별도 승인이 필요할 수 있습니다.")
    );
  return (
    tag +
    (mode === "read"
      ? " · 읽기 전용 샌드박스를 요청합니다."
      : " · 작업 공간 쓰기 샌드박스를 요청합니다.")
  );
}

type Path = (string | number)[];
type Update = Partial<
  Pick<Step, "access" | "permission" | "approval" | "assistants" | "agent">
>;
export function Permissions({
  config,
  change,
}: {
  config: Config;
  change: (path: Path, fields: Update) => void;
}) {
  const { info } = useCatalog();
  return (
    <div className="permissionEditor">
      <p className="intro">
        Baton이 각 CLI에 요청하는 권한입니다. 실제 실행에는 운영체제와 조직
        정책도 적용됩니다. 사전 승인은 단계 시작 전에 Baton이 묻는 설정입니다.
      </p>
      {config.workflows.map((flow, i) => {
        const steps: { step: Step; path: Path }[] = flow.steps.map(
          (step, j) => ({ step, path: ["workflows", i, "steps", j] }),
        );
        if (flow.repair)
          steps.push({
            step: flow.repair.step,
            path: ["workflows", i, "repair", "step"],
          });
        return (
          <section key={flow.id} aria-label={flow.name + " 권한"}>
            <h3>
              {flow.name}
              <small>{flow.id}</small>
            </h3>
            {steps.map(({ step, path }) => {
              const provider = config.agents[step.agent]?.provider;
              const service = info[provider];
              const mode = stepMode(step);
              const gate = mode === "yolo";
              const title = flow.id + " " + step.id;
              return (
                <div className="permissionRow" key={step.id}>
                  <div>
                    <strong>{step.name}</strong>
                    <small>
                      {service?.name || provider} · {step.agent}
                    </small>
                  </div>
                  <select
                    aria-label={title + " 권한"}
                    value={mode}
                    onChange={(e) => {
                      const value = e.currentTarget.value as Mode;
                      change(path, {
                        access: value === "read" ? "read" : "write",
                        permission:
                          value === "auto" || value === "yolo"
                            ? value
                            : undefined,
                      });
                    }}
                  >
                    {(["read", "write", "auto", "yolo"] as const).map(
                      (m) =>
                        (m === "read" ||
                          m === "write" ||
                          service?.modes?.[m]) && (
                          <option key={m} value={m}>
                            {labels[m]}
                          </option>
                        ),
                    )}
                  </select>
                  <label>
                    <input
                      type="checkbox"
                      aria-label={title + " 사전 승인"}
                      checked={gate || !!step.approval}
                      disabled={gate}
                      onChange={(e) =>
                        change(path, { approval: e.currentTarget.checked })
                      }
                    />
                    {gate ? "매번 승인" : "사전 승인"}
                  </label>
                  <small className={gate ? "risky" : ""}>
                    {gate && <ShieldAlert size={14} />}
                    {modeDetail(mode, provider, service)}
                  </small>
                  <details className="stepTeam">
                    <summary>
                      담당 및 보조 에이전트 · {step.assistants?.length ?? 0}/4
                    </summary>
                    <div>
                      <label>
                        담당
                        <select
                          aria-label={title + " 담당 역할"}
                          value={step.agent}
                          onChange={(e) =>
                            change(path, {
                              agent: e.target.value,
                              permission: undefined,
                            })
                          }
                        >
                          {Object.keys(config.agents).map((id) => (
                            <option
                              key={id}
                              value={id}
                              disabled={step.assistants?.includes(id)}
                            >
                              {id}
                            </option>
                          ))}
                        </select>
                      </label>
                      {Object.entries(config.agents)
                        .filter(([id]) => id !== step.agent)
                        .map(([id, role]) => {
                          const members = step.assistants ?? [];
                          const checked = members.includes(id);
                          return (
                            <label
                              key={id}
                              title={
                                info[role.provider]?.name +
                                " · " +
                                (role.model || "기본 모델")
                              }
                            >
                              <input
                                type="checkbox"
                                aria-label={title + " 보조 " + id}
                                checked={checked}
                                disabled={!checked && members.length >= 4}
                                onChange={() =>
                                  change(path, {
                                    assistants: checked
                                      ? members.filter((m) => m !== id)
                                      : [...members, id],
                                  })
                                }
                              />
                              {id}
                            </label>
                          );
                        })}
                    </div>
                    <small>
                      보조 역할은 읽기 전용으로 병렬 실행됩니다. 담당 역할을
                      바꾸면 자동 심사와 YOLO는 해제됩니다.
                    </small>
                  </details>
                  {!!step.assistants?.length && (
                    <small>
                      <LockKeyhole size={13} />
                      보조 ·{" "}
                      {step.assistants
                        .map(
                          (id) =>
                            id +
                            " (" +
                            (info[config.agents[id]?.provider]?.modes?.read ||
                              "읽기 전용") +
                            ")",
                        )
                        .join(", ")}
                    </small>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
      <p>
        <LockKeyhole size={14} /> 질문과 보조 에이전트는 항상 읽기 전용입니다.
        직접 연 터미널에는 각 CLI의 설정이 적용됩니다.
      </p>
    </div>
  );
}
