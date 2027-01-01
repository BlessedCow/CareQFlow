import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "../../utils/cn";

const recordTabs = [
  { id: "overview", label: "Overview" },
  { id: "timeline", label: "Timeline" },
  { id: "assessments", label: "Clinical Assessments" },
  { id: "documents", label: "Documents" },
  { id: "decisions", label: "Decision History" },
] as const;

export type RecordTab = (typeof recordTabs)[number]["id"];

interface AuthorizationRecordTabsProps {
  header: ReactNode;
  initialTab?: RecordTab;
  panels: Record<Exclude<RecordTab, "assessments">, ReactNode> & {
    assessments: (active: boolean) => ReactNode;
  };
}

export function AuthorizationRecordTabs({
  header,
  initialTab = "overview",
  panels,
}: AuthorizationRecordTabsProps) {
  const instanceId = useId();
  const [activeTab, setActiveTab] = useState<RecordTab>(initialTab);
  const [openedTabs, setOpenedTabs] = useState<ReadonlySet<RecordTab>>(
    () => new Set<RecordTab>([initialTab])
  );
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const tabId = (id: RecordTab) => `${instanceId}-${id}-tab`;
  const panelId = (id: RecordTab) => `${instanceId}-${id}-panel`;

  const activateTab = (id: RecordTab) => {
    setOpenedTabs((previous) =>
      previous.has(id) ? previous : new Set([...previous, id])
    );
    setActiveTab(id);
  };

  const handleTabKey = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    let nextIndex: number;
    switch (event.key) {
      case "ArrowRight":
        nextIndex = (index + 1) % recordTabs.length;
        break;
      case "ArrowLeft":
        nextIndex = (index + recordTabs.length - 1) % recordTabs.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = recordTabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    activateTab(recordTabs[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <section
      aria-label="Authorization record"
      data-walkthrough="authorization-record"
      className="min-w-0 rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border)] bg-[var(--cqf-surface)]"
    >
      <div className="rounded-t-[var(--cqf-radius-md)] border-b border-[var(--cqf-border)] bg-[var(--cqf-surface)] lg:[@media(min-height:720px)]:sticky lg:top-0 lg:z-10">
        {header}
        <div
          role="tablist"
          aria-label="Authorization sections"
          className="flex gap-1 overflow-x-auto border-t border-[var(--cqf-border)] px-2"
        >
          {recordTabs.map((tab, index) => (
            <button
              key={tab.id}
              ref={(element) => {
                tabRefs.current[index] = element;
              }}
              type="button"
              role="tab"
              data-walkthrough={`record-${tab.id}`}
              id={tabId(tab.id)}
              aria-controls={panelId(tab.id)}
              aria-selected={activeTab === tab.id}
              tabIndex={activeTab === tab.id ? 0 : -1}
              onClick={() => activateTab(tab.id)}
              onKeyDown={(event) => handleTabKey(event, index)}
              className={cn(
                "min-h-11 shrink-0 whitespace-nowrap border-b-2 px-3 py-2.5 text-[13px] font-medium sm:min-h-0",
                "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--cqf-focus)]",
                activeTab === tab.id
                  ? "border-[var(--cqf-accent)] bg-[var(--cqf-accent-subtle)] text-[color:var(--cqf-accent)]"
                  : "border-transparent text-[color:var(--cqf-text-secondary)] hover:bg-[var(--cqf-surface-hover)]"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>
      {recordTabs.map((tab) => (
        <div
          key={tab.id}
          id={panelId(tab.id)}
          role="tabpanel"
          aria-labelledby={tabId(tab.id)}
          hidden={activeTab !== tab.id}
          tabIndex={activeTab === tab.id ? 0 : -1}
          className="min-w-0 p-3 sm:p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--cqf-focus)]"
        >
          {openedTabs.has(tab.id) &&
            (tab.id === "assessments"
              ? panels.assessments(activeTab === "assessments")
              : panels[tab.id])}
        </div>
      ))}
    </section>
  );
}
