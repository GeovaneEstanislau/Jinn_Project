import { ModifiedFileRecord, inspectModifiedFile } from "../router/continuityManager";

export type TimelineChangeKind =
  | "CREATED"
  | "MODIFIED"
  | "REMOVED"
  | "UNCHANGED"
  | "INACCESSIBLE";

export interface TimelineEntry extends ModifiedFileRecord {
  taskId?: string;
  observedAt: number;
}

export interface TimelineDiff {
  path: string;
  kind: TimelineChangeKind;
  previous?: TimelineEntry;
  current: TimelineEntry;
}

export class DevelopmentTimeline {
  private readonly latestByPath = new Map<string, TimelineEntry>();
  private readonly history: TimelineEntry[] = [];

  constructor(private readonly workspaceRoot: string) {}

  async observeFile(relativePath: string, taskId?: string, now = Date.now()): Promise<TimelineDiff> {
    const record = await inspectModifiedFile(this.workspaceRoot, relativePath, now);
    const current: TimelineEntry = { ...record, taskId, observedAt: now };
    const previous = this.latestByPath.get(current.path);

    let kind: TimelineChangeKind;
    if (current.status === "INACCESSIBLE") {
      kind = "INACCESSIBLE";
    } else if (!previous || previous.status === "MISSING") {
      kind = current.status === "PRESENT" ? "CREATED" : "UNCHANGED";
    } else if (current.status === "MISSING") {
      kind = "REMOVED";
    } else if (previous.sha256 && current.sha256 && previous.sha256 !== current.sha256) {
      kind = "MODIFIED";
    } else {
      kind = "UNCHANGED";
    }

    this.latestByPath.set(current.path, current);
    this.history.push(current);
    return { path: current.path, kind, previous, current };
  }

  getLatest(relativePath: string): TimelineEntry | undefined {
    return this.latestByPath.get(relativePath.replace(/\\/g, "/"));
  }

  getHistory(): TimelineEntry[] {
    return [...this.history];
  }

  async compareWithCheckpoint(checkpointFiles: ModifiedFileRecord[] = []): Promise<TimelineDiff[]> {
    const diffs: TimelineDiff[] = [];
    for (const file of checkpointFiles) {
      const currentRecord = await inspectModifiedFile(this.workspaceRoot, file.path);
      const current: TimelineEntry = { ...currentRecord, observedAt: currentRecord.checkedAt };
      const previous: TimelineEntry = { ...file, observedAt: file.checkedAt };
      let kind: TimelineChangeKind = "UNCHANGED";
      if (current.status === "INACCESSIBLE") {
        kind = "INACCESSIBLE";
      } else if (file.status === "PRESENT" && current.status === "MISSING") {
        kind = "REMOVED";
      } else if (file.status === "MISSING" && current.status === "PRESENT") {
        kind = "CREATED";
      } else if (file.sha256 && current.sha256 && file.sha256 !== current.sha256) {
        kind = "MODIFIED";
      }
      diffs.push({ path: current.path, kind, previous, current });
    }
    return diffs;
  }
}
