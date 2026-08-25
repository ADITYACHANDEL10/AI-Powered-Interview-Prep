import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Eraser, Plus, Sparkles } from 'lucide-react';
import { NODE_CATALOG, DRAG_TYPE, buildExample, paletteKey } from './nodeCatalog.js';
import { nodeTypes } from './ArchitectureNode.jsx';
import { Button } from '../ui/Button.jsx';
import { Eyebrow } from '../ui/Panel.jsx';
import { clsx } from '../ui/clsx.js';

/**
 * SystemDesignCanvas — the architecture editor.
 *
 * Graph state lives here in React and is serialised to plain {nodes, edges}
 * for grading. Nothing about the layout is sent to an LLM to "look at"; the
 * server runs deterministic rules over the graph structure, so a diagram is
 * graded on what it actually connects rather than on how it is described.
 *
 * Wrapped in ReactFlowProvider at the bottom of this file because the palette
 * and the nodes both call useReactFlow.
 */

let idCounter = 0;
const nextId = (kind) => `${kind}-${Date.now().toString(36)}-${(idCounter += 1)}`;

const EDGE_OPTIONS = {
  type: 'smoothstep',
  animated: true,
  style: { stroke: '#33424D', strokeWidth: 1.5 },
};

function CanvasInner({ onGraphChange, flaggedNodeIds = [], className }) {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const wrapperRef = useRef(null);
  const { screenToFlowPosition } = useReactFlow();
  const [draggingKind, setDraggingKind] = useState(null);

  // Decorate nodes with the grader's flags without storing derived state:
  // flaggedNodeIds arrives from the last review and must not survive an edit.
  const decoratedNodes = useMemo(
    () =>
      nodes.map((node) =>
        flaggedNodeIds.includes(node.id)
          ? { ...node, data: { ...node.data, flagged: true } }
          : node.data.flagged
            ? { ...node, data: { ...node.data, flagged: false } }
            : node,
      ),
    [nodes, flaggedNodeIds],
  );

  /**
   * Publish the serialisable graph upward.
   *
   * Done in an effect rather than inside the setState updaters: an updater must
   * be a pure function of previous state, and React 18 StrictMode invokes it
   * twice. Calling the parent's setState from in there fired onGraphChange
   * twice per edit and could publish a stale edge list alongside fresh nodes.
   * Deriving from committed state instead means the payload is always coherent.
   */
  const graph = useMemo(
    () => ({
      nodes: nodes.map(({ id, type, position, data }) => ({
        id,
        type,
        position,
        // Strip `flagged` — it is a rendering concern, not part of the design.
        data: { kind: data.kind, label: data.label, ...(data.role ? { role: data.role } : {}) },
      })),
      edges: edges.map(({ id, source, target }) => ({ id, source, target })),
    }),
    [nodes, edges],
  );

  useEffect(() => {
    onGraphChange?.(graph);
  }, [graph, onGraphChange]);

  const onConnect = useCallback(
    (connection) => {
      setEdges((current) => {
        // Reject self-loops: they are always a mis-drag, never a design.
        if (connection.source === connection.target) return current;
        return addEdge({ ...connection, ...EDGE_OPTIONS }, current);
      });
    },
    [setEdges],
  );

  const addNode = useCallback(
    (entry, position) => {
      const id = nextId(entry.kind);
      setNodes((current) => [
        ...current,
        {
          id,
          type: 'architecture',
          position:
            position ?? {
              // Fan out placement so repeated clicks don't stack invisibly.
              x: 120 + (current.length % 5) * 190,
              y: 100 + Math.floor(current.length / 5) * 110,
            },
          data: { kind: entry.kind, label: entry.label, ...(entry.presetData || {}) },
        },
      ]);
    },
    [setNodes],
  );

  /* ------------------------------ drag and drop --------------------------- */

  const onDragStart = (event, entry) => {
    event.dataTransfer.setData(DRAG_TYPE, paletteKey(entry));
    event.dataTransfer.effectAllowed = 'move';
    setDraggingKind(paletteKey(entry));
  };

  const onDragOver = useCallback((event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const onDrop = useCallback(
    (event) => {
      event.preventDefault();
      setDraggingKind(null);
      const key = event.dataTransfer.getData(DRAG_TYPE);
      if (!key) return;
      const entry = NODE_CATALOG.find((e) => paletteKey(e) === key);
      if (!entry) return;

      // screenToFlowPosition accounts for pan and zoom, so the box lands under
      // the cursor even on a zoomed-out, scrolled canvas.
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      addNode(entry, position);
    },
    [screenToFlowPosition, addNode],
  );

  /* -------------------------------- actions ------------------------------ */

  const clear = useCallback(() => {
    setNodes([]);
    setEdges([]);
  }, [setNodes, setEdges]);

  const loadExample = useCallback(() => {
    const { nodes: exNodes, edges: exEdges } = buildExample();
    setNodes(exNodes);
    setEdges(exEdges.map((e) => ({ ...e, ...EDGE_OPTIONS })));
  }, [setNodes, setEdges]);

  return (
    <div className={clsx('flex h-full flex-col gap-3 lg:flex-row', className)}>
      {/* ------------------------------ palette ----------------------------- */}
      <aside className="panel shrink-0 lg:w-56">
        <div className="border-b border-console-600 px-3 py-2.5">
          <Eyebrow>Components</Eyebrow>
        </div>
        <ul className="space-y-1.5 p-2.5">
          {NODE_CATALOG.map((entry) => {
            const Icon = entry.icon;
            const key = paletteKey(entry);
            return (
              <li key={key}>
                <button
                  type="button"
                  draggable
                  onDragStart={(e) => onDragStart(e, entry)}
                  onDragEnd={() => setDraggingKind(null)}
                  onClick={() => addNode(entry)}
                  title={entry.hint}
                  className={clsx(
                    'flex w-full cursor-grab items-center gap-2.5 rounded-panel border px-2.5 py-2 text-left transition-colors active:cursor-grabbing',
                    draggingKind === key
                      ? 'border-signal bg-signal/10'
                      : 'border-console-600 bg-console-700/40 hover:border-console-500 hover:bg-console-700',
                  )}
                >
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-panel"
                    style={{ backgroundColor: `${entry.accent}1F`, color: entry.accent }}
                    aria-hidden="true"
                  >
                    <Icon size={13} strokeWidth={2.25} />
                  </span>
                  <span className="min-w-0 flex-1 truncate font-display text-xs font-semibold uppercase tracking-[0.05em] text-chalk-dim">
                    {entry.label}
                  </span>
                  <Plus size={12} className="shrink-0 text-chalk-faint" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
        <div className="space-y-1.5 border-t border-console-600 p-2.5">
          <Button icon={Sparkles} onClick={loadExample} className="w-full !text-xs">
            Load example
          </Button>
          <Button
            icon={Eraser}
            onClick={clear}
            disabled={nodes.length === 0}
            className="w-full !text-xs"
          >
            Clear
          </Button>
          <p className="pt-1 font-mono text-[0.625rem] leading-relaxed text-chalk-faint">
            Drag onto the canvas, or click to drop one in. Connect the dots on each box.
          </p>
        </div>
      </aside>

      {/* ------------------------------- canvas ----------------------------- */}
      <div
        ref={wrapperRef}
        className="panel relative min-h-[420px] flex-1 overflow-hidden"
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        <ReactFlow
          nodes={decoratedNodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          nodeTypes={nodeTypes}
          defaultEdgeOptions={EDGE_OPTIONS}
          fitView
          minZoom={0.2}
          maxZoom={1.8}
          proOptions={{ hideAttribution: false }}
          className="bg-console-900"
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#222D35" />
          <Controls
            showInteractive={false}
            className="!border !border-console-600 !bg-console-800 [&_button]:!border-console-600 [&_button]:!bg-console-800 [&_button]:!fill-chalk-dim [&_button:hover]:!bg-console-700"
          />
          <MiniMap
            pannable
            zoomable
            className="!border !border-console-600 !bg-console-800"
            maskColor="rgba(11,15,18,0.75)"
            nodeColor="#33424D"
          />
        </ReactFlow>

        {nodes.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <p className="max-w-xs text-center text-sm leading-relaxed text-chalk-faint">
              Empty canvas. Drag components in from the left, then connect them to describe
              the request path.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

export function SystemDesignCanvas(props) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

export default SystemDesignCanvas;
