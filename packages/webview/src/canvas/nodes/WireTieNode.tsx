import React from 'react';
import type { NodeProps } from '@xyflow/react';
import { RotateCw, X } from 'lucide-react';
import type { WireTie } from '@codegraph/shared';
import { useCanvasStore } from '../../store/canvas-store';

export interface WireTieNodeData {
  tie: WireTie;
  [key: string]: unknown;
}

export const WireTieNode: React.FC<NodeProps> = React.memo(({ data, selected }) => {
  const { tie } = data as WireTieNodeData;
  const isHovered = useCanvasStore((s) => s.hoveredTieId === tie.id);
  const setHoveredTieId = useCanvasStore((s) => s.setHoveredTieId);
  const rotateWireTie = useCanvasStore((s) => s.rotateWireTie);
  const removeWireTie = useCanvasStore((s) => s.removeWireTie);

  const spacing = tie.strandSpacing ?? 7;
  const strapLen = Math.max(28, tie.edgeIds.length * spacing + 14);
  const isActive = Boolean(selected) || isHovered;

  return (
    <div
      className={`cg-wire-tie-wrap ${isActive ? 'active' : ''}`}
      onMouseEnter={() => setHoveredTieId(tie.id)}
      onMouseLeave={() => setHoveredTieId(null)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        removeWireTie(tie.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        removeWireTie(tie.id);
      }}
      title={`Wire Tie (${tie.edgeIds.length} wires) — drag to route bundle, double-click or right-click to delete`}
    >
      <div
        className="cg-wire-tie-strap"
        style={{
          width: 12,
          height: strapLen,
          transform: `rotate(${tie.angle}deg)`,
          borderColor: tie.color ?? 'var(--cg-accent)',
        }}
      >
        <span className="cg-wire-tie-count">{tie.edgeIds.length}</span>
      </div>

      {isActive && (
        <div className="cg-wire-tie-controls nodrag">
          <button
            className="cg-btn"
            style={{ width: 20, height: 20, padding: 0, justifyContent: 'center' }}
            onClick={(e) => {
              e.stopPropagation();
              rotateWireTie(tie.id, 15);
            }}
            title="Rotate wire tie 15°"
          >
            <RotateCw size={10} />
          </button>
          <button
            className="cg-btn"
            style={{ width: 20, height: 20, padding: 0, justifyContent: 'center' }}
            onClick={(e) => {
              e.stopPropagation();
              removeWireTie(tie.id);
            }}
            title="Release wires (delete tie)"
          >
            <X size={10} />
          </button>
        </div>
      )}
    </div>
  );
});

WireTieNode.displayName = 'WireTieNode';
