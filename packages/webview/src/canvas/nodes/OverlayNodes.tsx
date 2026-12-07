import React from 'react';
import { NodeResizer, type NodeProps } from '@xyflow/react';
import { Trash2 } from 'lucide-react';
import type { CanvasNote, CustomGroup } from '@codegraph/shared';
import { useCanvasStore } from '../../store/canvas-store';

export const CustomGroupNode: React.FC<NodeProps> = React.memo(({ data, selected }) => {
  const group = (data as { group: CustomGroup }).group;
  return (
    <div
      className="cg-group-node"
      style={{
        width: '100%',
        height: '100%',
        borderColor: group.color ?? 'var(--cg-accent)',
      }}
    >
      <NodeResizer isVisible={selected} minWidth={180} minHeight={120} />
      <div style={{ fontWeight: 700, fontSize: 12, color: group.color ?? 'var(--cg-accent)' }}>
        {group.label}
      </div>
    </div>
  );
});
CustomGroupNode.displayName = 'CustomGroupNode';

export const NoteNode: React.FC<NodeProps> = React.memo(({ data, selected }) => {
  const note = (data as { note: CanvasNote }).note;
  const updateNote = useCanvasStore((s) => s.updateNote);
  const removeNote = useCanvasStore((s) => s.removeNote);

  return (
    <div className="cg-note-node" style={{ width: note.width ?? 220, minHeight: note.height ?? 90 }}>
      <NodeResizer isVisible={selected} minWidth={160} minHeight={70} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <span style={{ fontSize: 10, fontWeight: 700, opacity: 0.7 }}>NOTE</span>
        <button
          style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 2 }}
          onClick={() => removeNote(note.id)}
          title="Delete note"
        >
          <Trash2 size={11} color="#92400e" />
        </button>
      </div>
      <textarea
        className="nodrag"
        value={note.markdown}
        onChange={(e) => updateNote(note.id, e.target.value)}
        rows={3}
        style={{
          width: '100%',
          background: 'transparent',
          border: 'none',
          outline: 'none',
          resize: 'none',
          fontSize: 11,
          color: '#1f2937',
          fontFamily: 'inherit',
        }}
      />
    </div>
  );
});
NoteNode.displayName = 'NoteNode';
