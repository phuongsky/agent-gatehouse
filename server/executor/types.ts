export type FileOperation =
  | { kind: "write_file"; path: string; content: string; expectedSha256?: string }
  | { kind: "delete_file"; path: string; expectedSha256?: string }
  | { kind: "apply_unified_diff"; path: string; patch: string };

export interface ExecutionPackage {
  schemaVersion: "1";
  packageId: string;
  taskId: string;
  projectId: string;
  planApprovalId: string;
  baseCommit: string;
  createdAt: string;
  expiresAt: string;
  summary: string;
  operations: FileOperation[];
  requestedByAgent: string;
}
