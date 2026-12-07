import type { WorkspaceGraphIR, DependencyEdgeIR, FileNodeIR } from './graph-ir.js';
import type { CodeGraphViewFile } from './overlay-schema.js';
import type { AgentSnapshotMeta, DiffSource, GraphDiffResult } from './diff-schema.js';

export type ThemeKind = 'dark' | 'light' | 'high-contrast';

export type HostToWebviewMessage =
  | {
      type: 'GRAPH_INIT';
      graph: WorkspaceGraphIR;
      view: CodeGraphViewFile;
      viewNames: string[];
      theme: ThemeKind;
      gitRefs: string[];
      snapshots: AgentSnapshotMeta[];
      hasGit: boolean;
    }
  | {
      type: 'GRAPH_DELTA';
      updatedFiles: FileNodeIR[];
      deletedFileIds: string[];
      graph: WorkspaceGraphIR;
    }
  | {
      type: 'LSP_ENRICHMENT_PATCH';
      updatedEdges: DependencyEdgeIR[];
    }
  | {
      type: 'FILE_CONTENT_RESPONSE';
      fileId: string;
      content: string;
      diffText?: string;
      language: string;
    }
  | {
      type: 'DIFF_RESULT';
      diff: GraphDiffResult | null;
    }
  | {
      type: 'SNAPSHOTS_LIST';
      snapshots: AgentSnapshotMeta[];
    }
  | {
      type: 'VIEW_LOADED';
      view: CodeGraphViewFile;
      viewNames: string[];
    }
  | {
      type: 'THEME_CHANGED';
      theme: ThemeKind;
    }
  | {
      type: 'FOCUS_FILE';
      fileId: string;
    }
  | {
      type: 'STATUS_NOTIFICATION';
      level: 'info' | 'warning' | 'error';
      message: string;
    };

export type WebviewToHostMessage =
  | { type: 'READY' }
  | { type: 'REFRESH_GRAPH' }
  | {
      type: 'REQUEST_FILE_CONTENT';
      fileId: string;
      diffSource?: DiffSource | null;
    }
  | {
      type: 'REQUEST_LSP_ENRICH';
      fileIds: string[];
    }
  | {
      type: 'SAVE_VIEW';
      view: CodeGraphViewFile;
      /** Silent debounced autosave from layout edits: persists without echoing VIEW_LOADED (which would reset undo history). */
      autosave?: boolean;
    }
  | {
      type: 'LOAD_VIEW';
      name: string;
    }
  | {
      type: 'SET_DIFF_SOURCE';
      source: DiffSource | null;
      blastRadiusDepth: number;
    }
  | {
      type: 'PIN_AGENT_BASELINE';
      label?: string;
    }
  | {
      type: 'DELETE_AGENT_SNAPSHOT';
      snapshotId: string;
    }
  | {
      type: 'OPEN_IN_EDITOR';
      fileId: string;
      line?: number;
      openDiff?: boolean;
      diffSource?: DiffSource | null;
    }
  | {
      type: 'EXPORT_TEXT';
      filename: string;
      content: string;
    };
