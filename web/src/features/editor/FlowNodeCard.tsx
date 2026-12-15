import { Handle, Position, type NodeProps } from "@xyflow/react";
import { AlertCircle } from "lucide-react";
import { memo } from "react";
import { nodeOutputs, type FlowNode } from "@shared/flow";
import { cn } from "@/lib/cn";
import { handleLabel, NODE_META, nodeSummary, type Lookups } from "./nodeMeta";

export interface CardData extends Record<string, unknown> {
  node: FlowNode;
  lookups: Lookups;
  hasError: boolean;
  triggerSummary?: string;
}

/** Visual representation of any flow block. Output handles mirror `nodeOutputs()`. */
export const FlowNodeCard = memo(function FlowNodeCard({ data, selected }: NodeProps & { data: CardData }) {
  const { node, lookups, hasError, triggerSummary } = data;
  const meta = NODE_META[node.type];
  const outs = nodeOutputs(node);
  const multi = outs.length > 1 || (outs.length === 1 && outs[0] !== "out");
  const Icon = meta.icon;
  return (
    <div
      className={cn(
        "w-[248px] rounded-xl border bg-surface shadow-card transition-[border-color,box-shadow] duration-150",
        selected ? "border-accent ring-4 ring-accent/15" : hasError ? "border-danger/60" : "border-line hover:border-line-strong",
      )}
    >
      {node.type !== "start" && <Handle type="target" position={Position.Top} className="!-top-[5px]" />}
      <div className="flex items-center gap-2.5 px-3 pt-3">
        <div className="flex size-7 items-center justify-center rounded-lg" style={{ background: `${meta.color}22`, color: meta.color }}>
          <Icon className="size-4" />
        </div>
        <span className="flex-1 truncate text-[13px] font-semibold">{meta.label}</span>
        {hasError && <AlertCircle className="size-4 text-danger" />}
      </div>
      <p className="line-clamp-3 whitespace-pre-line px-3 pb-3 pt-2 text-xs leading-relaxed text-muted">{node.type === "start" ? triggerSummary || nodeSummary(node, lookups) : nodeSummary(node, lookups)}</p>
      {outs.length > 0 && !multi && <Handle type="source" position={Position.Bottom} id="out" className="!-bottom-[5px]" />}
      {multi && (
        <div className="flex border-t border-line">
          {outs.map((h) => (
            <div key={h} className="relative flex-1 border-r border-line px-1 py-1.5 text-center last:border-r-0">
              <span className="block truncate text-[10.5px] font-medium text-fg-2">{h === "out" ? "Pokračovat" : handleLabel(node, h)}</span>
              <Handle
                type="source"
                position={Position.Bottom}
                id={h}
                className={cn("!-bottom-[5px]", h === "true" && "!bg-success", h === "false" && "!bg-danger")}
                style={{ left: "50%" }}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
});
