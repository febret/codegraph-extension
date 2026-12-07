import React from 'react';
import { ArrowLeft, ChevronRight, CircleDot, Folder, Home } from 'lucide-react';
import { useCanvasStore } from '../store/canvas-store';

interface BreadcrumbBarProps {
  internalCount: number;
  externalInCount: number;
  externalOutCount: number;
}

export const BreadcrumbBar: React.FC<BreadcrumbBarProps> = React.memo(
  ({ internalCount, externalInCount, externalOutCount }) => {
    const scopeStack = useCanvasStore((s) => s.scopeStack);
    const popScope = useCanvasStore((s) => s.popScope);
    const jumpToScopeIndex = useCanvasStore((s) => s.jumpToScopeIndex);

    const isRoot = scopeStack.length <= 1;

    return (
      <div className="cg-breadcrumb-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
          {!isRoot && (
            <button
              className="cg-btn"
              style={{ height: 22, padding: '0 7px', marginRight: 4 }}
              onClick={popScope}
              title="Back to parent view (Esc)"
            >
              <ArrowLeft size={11} /> Back
            </button>
          )}

          {scopeStack.map((scope, idx) => {
            const isLast = idx === scopeStack.length - 1;
            return (
              <React.Fragment key={`${scope.kind}-${idx}`}>
                {idx > 0 && <ChevronRight size={12} color="var(--cg-text-muted)" />}
                <button
                  className={`cg-crumb ${isLast ? 'active' : ''}`}
                  onClick={() => jumpToScopeIndex(idx)}
                  disabled={isLast}
                >
                  {scope.kind === 'root' && <Home size={11} />}
                  {scope.kind === 'directory' && <Folder size={11} color="#f59e0b" />}
                  {scope.kind === 'component' && <CircleDot size={11} color={scope.color} />}
                  <span>{scope.label}</span>
                </button>
              </React.Fragment>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <span className="cg-badge">{internalCount} internal</span>
          {!isRoot && externalInCount > 0 && (
            <span className="cg-badge blast">{externalInCount} ext in</span>
          )}
          {!isRoot && externalOutCount > 0 && (
            <span className="cg-badge" style={{ color: '#c084fc', borderColor: '#c084fc66' }}>
              {externalOutCount} ext out
            </span>
          )}
        </div>
      </div>
    );
  }
);

BreadcrumbBar.displayName = 'BreadcrumbBar';
