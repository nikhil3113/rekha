import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Widget } from 'openalgo-charts/widget';

type ToolIconName =
  | 'select'
  | 'trend'
  | 'ray'
  | 'brush'
  | 'date'
  | 'price'
  | 'both'
  | 'up'
  | 'down'
  | 'undo'
  | 'redo'
  | 'delete'
  | 'magnet';

type ToolDefinition = {
  id: string | null;
  label: string;
  title: string;
  icon: ToolIconName;
};

const TOOLS: ToolDefinition[] = [
  { id: null, label: 'Select', title: 'Select and move drawings', icon: 'select' },
  { id: 'trend-line', label: 'Trend', title: 'Trendline', icon: 'trend' },
  { id: 'horizontal-ray', label: 'H-Ray', title: 'Horizontal ray', icon: 'ray' },
  { id: 'brush', label: 'Brush', title: 'Brush', icon: 'brush' },
  { id: 'date-range', label: 'Date', title: 'Date range', icon: 'date' },
  { id: 'price-range', label: 'Price', title: 'Price range', icon: 'price' },
  { id: 'measure', label: 'D+P', title: 'Date and price range', icon: 'both' },
  { id: 'arrow-up', label: 'Up', title: 'Arrow mark up', icon: 'up' },
  { id: 'arrow-down', label: 'Down', title: 'Arrow mark down', icon: 'down' },
];

function ToolIcon({ name }: { name: ToolIconName }) {
  const common = {
    width: 19,
    height: 19,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };

  const paths: Record<ToolIconName, ReactNode> = {
    select: <path d="m5 3 14 8.2-6.1 1.3L10 19 5 3Z" />,
    trend: (
      <>
        <path d="M4.5 18.5 19.5 5.5" />
        <circle cx="4.5" cy="18.5" r="1.7" fill="currentColor" stroke="none" />
        <circle cx="19.5" cy="5.5" r="1.7" fill="currentColor" stroke="none" />
      </>
    ),
    ray: (
      <>
        <path d="M3 12h17" />
        <path d="m17 8 4 4-4 4" />
        <circle cx="4.2" cy="12" r="1.7" fill="currentColor" stroke="none" />
      </>
    ),
    brush: (
      <>
        <path d="M4 20c3.1-.5 4.2-2.8 5.1-5.1L18.5 5.5a1.8 1.8 0 0 1 2.5 2.5l-9.4 9.4C9.3 18.8 7 19.9 4 20Z" />
        <path d="m14.8 8.8 2.4 2.4" />
      </>
    ),
    date: (
      <>
        <path d="M7 4v16M17 4v16" />
        <path d="M7 7h10M7 17h10" opacity=".45" />
        <path d="M9 7h6v10H9z" fill="currentColor" opacity=".16" stroke="none" />
      </>
    ),
    price: (
      <>
        <path d="M4 8h16M4 16h16" />
        <path d="M7 8v8M17 8v8" opacity=".45" />
        <path d="M7 10h10v4H7z" fill="currentColor" opacity=".16" stroke="none" />
      </>
    ),
    both: (
      <>
        <path d="M5 5h14v14H5z" opacity=".55" />
        <path d="m8 16 8-8" />
        <path d="M11 8h5v5" />
      </>
    ),
    up: (
      <>
        <path d="M12 20V5" />
        <path d="m6 11 6-6 6 6" />
      </>
    ),
    down: (
      <>
        <path d="M12 4v15" />
        <path d="m6 13 6 6 6-6" />
      </>
    ),
    undo: (
      <>
        <path d="M9 7H4v5" />
        <path d="M4.5 12a7.5 7.5 0 1 0 2-5" />
      </>
    ),
    redo: (
      <>
        <path d="M15 7h5v5" />
        <path d="M19.5 12a7.5 7.5 0 1 1-2-5" />
      </>
    ),
    delete: (
      <>
        <path d="M4 7h16M9 7V5h6v2" />
        <path d="m6.5 7 1 13h9l1-13" />
        <path d="M10 11v5M14 11v5" opacity=".55" />
      </>
    ),
    magnet: (
      <>
        <path d="M6 4v8a6 6 0 0 0 12 0V4" />
        <path d="M6 8h4M14 8h4" />
        <path d="M6 4h4M14 4h4" opacity=".45" />
      </>
    ),
  };

  return <svg {...common}>{paths[name]}</svg>;
}

type ToolRailProps = {
  widget: Widget | null;
};

export function ToolRail({ widget }: ToolRailProps) {
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [selectedCount, setSelectedCount] = useState(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [magnet, setMagnet] = useState(false);

  const sync = useCallback(() => {
    if (!widget) return;
    setActiveTool(widget.draw.activeTool());
    setSelectedCount(widget.draw.selection().length);
    setCanUndo(widget.draw.canUndo());
    setCanRedo(widget.draw.canRedo());
  }, [widget]);

  useEffect(() => {
    if (!widget) return;

    sync();
    const offTool = widget.chart.on('draw:tool', (event) => {
      setActiveTool(event.tool);
    });
    const offChange = widget.chart.on('drawing:change', sync);
    const offSelect = widget.chart.on('drawing:select', sync);

    return () => {
      offTool();
      offChange();
      offSelect();
    };
  }, [sync, widget]);

  const chooseTool = (id: string | null) => {
    if (!widget) return;
    if (id === activeTool) {
      widget.draw.setTool(null);
      setActiveTool(null);
      return;
    }
    widget.draw.setTool(id);
    setActiveTool(id);
  };

  const undo = () => {
    if (!widget) return;
    widget.draw.undo();
    sync();
  };

  const redo = () => {
    if (!widget) return;
    widget.draw.redo();
    sync();
  };

  const removeSelected = () => {
    if (!widget) return;
    const ids = widget.draw.selection();
    if (ids.length === 0) return;
    widget.draw.removeMany(ids);
    sync();
  };

  const toggleMagnet = () => {
    if (!widget) return;
    const next = !magnet;
    widget.draw.setOptions({ magnet: next ? 'strong' : 'off' });
    setMagnet(next);
  };

  return (
    <aside className="tool-rail" aria-label="Drawing tools">
      <div className="tool-rail__scroll">
        {TOOLS.map((tool) => (
          <button
            key={tool.label}
            type="button"
            className={`tool-button${activeTool === tool.id ? ' is-active' : ''}`}
            data-tool={tool.id ?? 'select'}
            title={tool.title}
            aria-label={tool.title}
            aria-pressed={activeTool === tool.id}
            onClick={() => chooseTool(tool.id)}
            disabled={!widget}
          >
            <ToolIcon name={tool.icon} />
            <span>{tool.label}</span>
          </button>
        ))}

        <div className="tool-rail__spacer" />

        <button
          type="button"
          className={`tool-button tool-button--utility${magnet ? ' is-active' : ''}`}
          title="Magnet mode"
          aria-label="Magnet mode"
          aria-pressed={magnet}
          onClick={toggleMagnet}
          disabled={!widget}
        >
          <ToolIcon name="magnet" />
          <span>Magnet</span>
        </button>

        <button
          type="button"
          className="tool-button tool-button--utility"
          title="Undo"
          aria-label="Undo"
          onClick={undo}
          disabled={!widget || !canUndo}
        >
          <ToolIcon name="undo" />
          <span>Undo</span>
        </button>

        <button
          type="button"
          className="tool-button tool-button--utility"
          title="Redo"
          aria-label="Redo"
          onClick={redo}
          disabled={!widget || !canRedo}
        >
          <ToolIcon name="redo" />
          <span>Redo</span>
        </button>

        <button
          type="button"
          className="tool-button tool-button--utility tool-button--danger"
          title={selectedCount > 0 ? `Delete ${selectedCount} selected` : 'Select a drawing to delete'}
          aria-label="Delete selected drawing"
          onClick={removeSelected}
          disabled={!widget || selectedCount === 0}
        >
          <ToolIcon name="delete" />
          <span>Delete</span>
        </button>
      </div>
    </aside>
  );
}
