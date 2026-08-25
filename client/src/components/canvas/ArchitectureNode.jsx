import { memo } from 'react';
import { Handle, Position, useReactFlow } from '@xyflow/react';
import { Trash2 } from 'lucide-react';
import { catalogForKind } from './nodeCatalog.js';
import { clsx } from '../ui/clsx.js';

/**
 * ArchitectureNode — one box on the canvas.
 *
 * Handles are on all four sides because architecture diagrams are not
 * left-to-right trees: a cache sits above the data path, a queue hangs below
 * it, and forcing every edge out of one side produces a tangle that is harder
 * to read than the system it describes.
 *
 * Nodes flagged by the grader get a defect-coloured ring, which is how a
 * finding like "Redis is not connected to the app tier" becomes visible on the
 * diagram itself rather than only in a list underneath it.
 */
function ArchitectureNodeImpl({ id, data, selected }) {
  const entry = catalogForKind(data.kind);
  const Icon = entry.icon;
  const { setNodes, setEdges } = useReactFlow();
  const flagged = Boolean(data.flagged);

  const remove = (event) => {
    event.stopPropagation();
    setNodes((nodes) => nodes.filter((n) => n.id !== id));
    setEdges((edges) => edges.filter((e) => e.source !== id && e.target !== id));
  };

  const handleClass =
    '!h-2 !w-2 !rounded-full !border !border-console-900 !bg-console-500 hover:!bg-signal transition-colors';

  return (
    <div
      className={clsx(
        'group relative min-w-[150px] rounded-panel border bg-console-800 px-3 py-2.5 shadow-panel transition-colors',
        flagged
          ? 'border-defect ring-1 ring-defect/40'
          : selected
            ? 'border-signal'
            : 'border-console-600 hover:border-console-500',
      )}
    >
      <Handle type="target" position={Position.Left} id="l" className={handleClass} />
      <Handle type="target" position={Position.Top} id="t" className={handleClass} />

      <div className="flex items-center gap-2.5">
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-panel"
          style={{ backgroundColor: `${entry.accent}1F`, color: entry.accent }}
          aria-hidden="true"
        >
          <Icon size={15} strokeWidth={2.25} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-sm font-semibold text-chalk">
            {data.label || entry.label}
          </p>
          <p className="font-mono text-[0.625rem] uppercase tracking-wider text-chalk-faint">
            {data.role === 'replica' ? 'replica' : entry.kind}
          </p>
        </div>
      </div>

      {/* Delete affordance appears on hover/focus, so the canvas stays clean. */}
      <button
        type="button"
        onClick={remove}
        aria-label={`Delete ${data.label || entry.label}`}
        className="absolute -right-2 -top-2 hidden h-5 w-5 items-center justify-center rounded-full border border-console-600 bg-console-700 text-chalk-faint hover:border-defect hover:text-defect group-hover:flex focus:flex"
      >
        <Trash2 size={11} aria-hidden="true" />
      </button>

      <Handle type="source" position={Position.Right} id="r" className={handleClass} />
      <Handle type="source" position={Position.Bottom} id="b" className={handleClass} />
    </div>
  );
}

// Memoised: React Flow re-renders nodes on every viewport change, and without
// this a 20-node canvas repaints all 20 boxes on each pan frame.
export const ArchitectureNode = memo(ArchitectureNodeImpl);

export const nodeTypes = { architecture: ArchitectureNode };

export default ArchitectureNode;
