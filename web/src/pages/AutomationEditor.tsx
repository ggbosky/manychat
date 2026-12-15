import {
  addEdge, applyEdgeChanges, applyNodeChanges, Background, Controls, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type Edge, type EdgeChange, type Node, type NodeChange,
} from "@xyflow/react";
import {
  AlertCircle, AlertTriangle, ArrowLeft, Copy, FlaskConical, History, Pencil, Plus, RotateCcw, Trash2, Upload, X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Link, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { defaultNodeData, hasErrors, nodeOutputs, validateFlow, type Flow, type FlowIssue, type FlowNode, type NodeType } from "@shared/flow";
import { TRIGGER_CATALOG, type TriggerType } from "@shared/triggers";
import { RequireAccount } from "@/components/RequireAccount";
import { Badge, Button, EmptyState, ErrorState, IconButton, Spinner, Switch } from "@/components/ui";
import { Drawer, Modal, useConfirm, useToast } from "@/components/ui/overlay";
import { SimChat } from "@/features/SimChat";
import { FlowNodeCard, type CardData } from "@/features/editor/FlowNodeCard";
import { NodeProperties } from "@/features/editor/NodeProperties";
import { NODE_META, PALETTE, type Lookups } from "@/features/editor/nodeMeta";
import { newTrigger, TriggerModal, type TriggerDraft } from "@/features/TriggerEditor";
import { aApi, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmtDateTime, fmtRelative } from "@/lib/format";
import { useA, useAction, useMediaQuery } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { AutomationStatusBadge, TRIGGER_LABELS } from "./Automations";
import { runStatus } from "@/lib/format";

type RFNode = Node<{ node: FlowNode }>;
const nodeTypes = { card: FlowNodeCard };
const uid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 10)}`;

const toRF = (flow: Flow): { nodes: RFNode[]; edges: Edge[] } => ({
  nodes: flow.nodes.map((n) => ({ id: n.id, type: "card", position: n.position, data: { node: n }, deletable: n.type !== "start" })),
  edges: flow.edges.map((e) => ({ id: e.id, source: e.source, sourceHandle: e.sourceHandle ?? "out", target: e.target })),
});
const fromRF = (nodes: RFNode[], edges: Edge[]): Flow => ({
  nodes: nodes.map((n) => ({ ...n.data.node, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) } })),
  edges: edges.map((e) => ({ id: e.id, source: e.source, sourceHandle: e.sourceHandle ?? "out", target: e.target })),
});

export function AutomationEditorPage() {
  return (
    <RequireAccount>
      <ReactFlowProvider>
        <Editor />
      </ReactFlowProvider>
    </RequireAccount>
  );
}

type SaveState = "saved" | "dirty" | "saving" | "error";

function Editor() {
  const { id = "" } = useParams();
  const { account, can } = useSession();
  const canEdit = can("admin");
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const rf = useReactFlow();

  // The automation is loaded once; afterwards the editor owns the flow state.
  const q = useQuery({
    queryKey: ["a", account?.id, `/automations/${id}`],
    queryFn: () => aApi<any>(`/automations/${id}`),
    enabled: !!account,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const tags = useA<any>("/tags");
  const fields = useA<any>("/fields");
  const autos = useA<any>("/automations");

  const [nodes, setNodes] = useState<RFNode[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [loadedVersion, setLoadedVersion] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>("saved");
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [serverIssues, setServerIssues] = useState<FlowIssue[] | null>(null);
  const [panel, setPanel] = useState<"none" | "test" | "runs">("none");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [trigger, setTrigger] = useState<TriggerDraft | null>(null);
  const [name, setName] = useState("");
  const changeSeq = useRef(0);
  const fitted = useRef(false);
  const wide = useMediaQuery("(min-width: 1024px)");

  const automation = q.data?.automation;
  const triggers: any[] = q.data?.triggers ?? [];

  // Initialise local state from the server (draft has priority over the published flow).
  useEffect(() => {
    if (!automation) return;
    const key = `${automation.id}:${automation.version}`;
    if (loadedVersion === key) return;
    const { nodes, edges } = toRF(automation.draft_flow ?? automation.flow);
    setNodes(nodes);
    setEdges(edges);
    setName(automation.name);
    setLoadedVersion(key);
    setSave("saved");
    setSavedAt(automation.updated_at);
    if (!fitted.current) {
      fitted.current = true;
      requestAnimationFrame(() => rf.fitView({ padding: 0.3, maxZoom: 1 }));
    }
  }, [automation, loadedVersion, rf]);

  const flow = useMemo(() => fromRF(nodes, edges), [nodes, edges]);

  const lookups: Lookups = useMemo(
    () => ({
      tags: new Map((tags.data?.tags ?? []).map((t: any) => [t.id, { name: t.name, color: t.color }])),
      fields: new Map((fields.data?.fields ?? []).map((f: any) => [f.id, { name: f.name, key: f.key, type: f.type, options: f.options ?? [] }])),
      automations: new Map((autos.data?.automations ?? []).map((a: any) => [a.id, a.name])),
    }),
    [tags.data, fields.data, autos.data],
  );
  const refsReady = !!(tags.data && fields.data && autos.data);
  const issues = useMemo(
    () =>
      validateFlow(
        flow,
        refsReady
          ? { tagIds: new Set(lookups.tags.keys()), fieldIds: new Set(lookups.fields.keys()), automationIds: new Set(lookups.automations.keys()), selfId: id }
          : { selfId: id },
      ),
    [flow, lookups, refsReady, id],
  );
  const errorNodes = useMemo(() => new Set(issues.filter((i) => i.severity === "error" && i.nodeId).map((i) => i.nodeId!)), [issues]);

  const triggerSummary = useMemo(() => {
    if (!triggers.length) return "Žádný spouštěč – klikněte a přidejte ho";
    return triggers
      .slice(0, 4)
      .map((t) => `${t.active ? "" : "(vypnuto) "}${TRIGGER_LABELS[t.type] ?? t.type}${t.config?.keywords?.length ? `: ${t.config.keywords.slice(0, 3).join(", ")}` : ""}`)
      .join("\n");
  }, [triggers]);

  const displayNodes = useMemo(
    () =>
      nodes.map((n) => ({
        ...n,
        selected: n.id === selectedId,
        draggable: canEdit,
        data: { node: n.data.node, lookups, hasError: errorNodes.has(n.id), triggerSummary } satisfies CardData,
      })),
    [nodes, selectedId, lookups, errorNodes, triggerSummary, canEdit],
  ) as Node[];

  // ───── change handling & autosave ─────
  const markDirty = useCallback(() => {
    changeSeq.current++;
    setSave("dirty");
    setServerIssues(null);
  }, []);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const meaningful = changes.some((c) => c.type === "remove" || (c.type === "position" && !c.dragging && c.position));
      const removed = new Set(changes.filter((c) => c.type === "remove").map((c) => (c as { id: string }).id));
      for (const c of changes) if (c.type === "select" && c.selected) setSelectedId(c.id);
      setNodes((ns) => applyNodeChanges(changes.filter((c) => c.type !== "select"), ns as Node[]) as RFNode[]);
      if (removed.size) {
        setEdges((es) => es.filter((e) => !removed.has(e.source) && !removed.has(e.target)));
        setSelectedId((s) => (s && removed.has(s) ? null : s));
      }
      if (meaningful) markDirty();
    },
    [markDirty],
  );
  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      setEdges((es) => applyEdgeChanges(changes, es));
      if (changes.some((c) => c.type === "remove")) markDirty();
    },
    [markDirty],
  );
  const onConnect = useCallback(
    (c: Connection) => {
      if (!c.source || !c.target || c.source === c.target) return;
      const handle = c.sourceHandle ?? "out";
      // One edge per output handle: a new connection replaces the old one.
      setEdges((es) => addEdge({ ...c, sourceHandle: handle, id: uid("e") }, es.filter((e) => !(e.source === c.source && (e.sourceHandle ?? "out") === handle))));
      markDirty();
    },
    [markDirty],
  );

  const updateNodeData = useCallback(
    (nodeId: string, data: any) => {
      setNodes((ns) => ns.map((n) => (n.id === nodeId ? { ...n, data: { node: { ...n.data.node, data } } } : n)));
      // Drop edges whose handle no longer exists (e.g. removed quick reply / split branch).
      setEdges((es) => {
        const node = nodes.find((n) => n.id === nodeId)?.data.node;
        if (!node) return es;
        const outs = new Set(nodeOutputs({ ...node, data }));
        return es.filter((e) => e.source !== nodeId || outs.has(e.sourceHandle ?? "out"));
      });
      markDirty();
    },
    [nodes, markDirty],
  );

  const addNode = useCallback(
    (type: NodeType, at?: { x: number; y: number }) => {
      const nid = uid("n");
      const from = !at && selectedId ? nodes.find((n) => n.id === selectedId) : undefined;
      const position = at ?? (from ? { x: from.position.x, y: from.position.y + 170 } : rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }));
      const node: FlowNode = { id: nid, type, position, data: defaultNodeData(type) } as FlowNode;
      setNodes((ns) => [...ns, { id: nid, type: "card", position, data: { node } }]);
      // Convenience: connect from the selected node's free "out" handle.
      if (from && nodeOutputs(from.data.node).includes("out") && !edges.some((e) => e.source === from.id && (e.sourceHandle ?? "out") === "out")) {
        setEdges((es) => [...es, { id: uid("e"), source: from.id, sourceHandle: "out", target: nid }]);
      }
      setSelectedId(nid);
      setPaletteOpen(false);
      markDirty();
      // Keep the new block in view when it was added by click (not dropped).
      if (!at) requestAnimationFrame(() => rf.setCenter(position.x + 124, position.y + 60, { zoom: rf.getZoom(), duration: 250 }));
    },
    [nodes, edges, selectedId, rf, markDirty],
  );

  const removeNode = (nodeId: string) => {
    setNodes((ns) => ns.filter((n) => n.id !== nodeId));
    setEdges((es) => es.filter((e) => e.source !== nodeId && e.target !== nodeId));
    setSelectedId(null);
    markDirty();
  };
  const duplicateNode = (nodeId: string) => {
    const src = nodes.find((n) => n.id === nodeId);
    if (!src || src.data.node.type === "start") return;
    const nid = uid("n");
    const position = { x: src.position.x + 40, y: src.position.y + 60 };
    setNodes((ns) => [...ns, { id: nid, type: "card", position, data: { node: { ...structuredClone(src.data.node), id: nid, position } } }]);
    setSelectedId(nid);
    markDirty();
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const type = e.dataTransfer.getData("application/flowdesk-node") as NodeType;
    if (type && NODE_META[type] && canEdit) addNode(type, rf.screenToFlowPosition({ x: e.clientX - 124, y: e.clientY - 30 }));
  };

  // Debounced autosave of the draft (never touches the live flow).
  useEffect(() => {
    if (save !== "dirty" || !canEdit) return;
    const seq = changeSeq.current;
    const t = setTimeout(async () => {
      setSave("saving");
      try {
        const r = await aApi<{ savedAt: number }>(`/automations/${id}/draft`, { method: "PUT", body: { flow } });
        setSavedAt(r.savedAt);
        setSave(changeSeq.current === seq ? "saved" : "dirty");
      } catch (e) {
        setSave("error");
        toast.error(e);
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [save, flow, id, canEdit, toast]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (save === "saved") return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [save]);

  /** Refetch from the server. `reset` also replaces the local canvas (used after discarding the draft). */
  const reload = async (reset = false) => {
    if (reset) setLoadedVersion(null);
    await qc.invalidateQueries({ queryKey: ["a", account?.id, `/automations/${id}`] });
  };

  const publish = async () => {
    if (hasErrors(issues)) {
      setServerIssues(issues);
      toast.error("Scénář obsahuje chyby – opravte je před publikováním.");
      return;
    }
    await run(
      "publish",
      async () => {
        try {
          await aApi(`/automations/${id}/publish`, { body: { flow } });
        } catch (e) {
          if (e instanceof ApiError && e.code === "invalid_flow") setServerIssues(e.details?.issues ?? []);
          throw e;
        }
        changeSeq.current++;
        setSave("saved");
        await reload();
      },
      { success: automation?.status === "active" ? "Publikováno – změny jsou okamžitě aktivní." : "Publikováno. Automatizaci můžete aktivovat." },
    );
  };

  const discardDraft = async () => {
    if (!(await confirm({ title: "Zahodit koncept?", description: "Vrátí editor do poslední publikované verze. Neuložené změny se ztratí.", danger: true, confirmLabel: "Zahodit" }))) return;
    await run("discard", async () => {
      await aApi(`/automations/${id}/discard-draft`, { body: {} });
      changeSeq.current++;
      await reload(true);
    }, { success: "Koncept zahozen." });
  };

  const toggleActive = async (on: boolean) => {
    await run(
      "activate",
      async () => {
        if (on) {
          const r = await aApi<{ warning?: string }>(`/automations/${id}/activate`, { body: {} });
          if (r.warning) toast.info(r.warning);
        } else await aApi(`/automations/${id}/deactivate`, { body: {} });
        await reload();
      },
      {
        success: on ? "Automatizace je aktivní." : "Automatizace vypnuta.",
        onError: (e) => {
          if (e instanceof ApiError && e.code === "invalid_flow") setServerIssues(e.details?.issues ?? []);
          toast.error(e);
        },
      },
    );
  };

  const rename = async () => {
    const n = name.trim();
    if (!n || n === automation?.name) return setName(automation?.name ?? "");
    await run("rename", () => aApi(`/automations/${id}`, { method: "PATCH", body: { name: n } }), { success: "Název uložen." });
    qc.setQueryData(["a", account?.id, `/automations/${id}`], (old: any) => (old ? { ...old, automation: { ...old.automation, name: n } } : old));
  };

  const triggerAction = async (t: any, action: "toggle" | "delete") => {
    if (action === "delete" && !(await confirm({ title: "Smazat spouštěč?", danger: true, confirmLabel: "Smazat" }))) return;
    await run(`trig-${t.id}`, () => (action === "delete" ? aApi(`/triggers/${t.id}`, { method: "DELETE" }) : aApi(`/triggers/${t.id}`, { method: "PATCH", body: { active: !t.active } })), {
      success: action === "delete" ? "Spouštěč smazán." : undefined,
    });
  };

  if (q.isLoading) return <div className="flex h-full items-center justify-center"><Spinner className="size-6" /></div>;
  if (q.error) return <div className="p-6"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>;
  if (!automation) return null;

  const selected = nodes.find((n) => n.id === selectedId)?.data.node;
  const shownIssues = serverIssues ?? issues;
  const errCount = issues.filter((i) => i.severity === "error").length;
  const warnCount = issues.length - errCount;
  const hasDraft = save !== "saved" || !!automation.draft_flow || JSON.stringify(flow) !== JSON.stringify(automation.flow);

  const sidePanel = selected ? (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        {(() => {
          const M = NODE_META[selected.type];
          return (
            <>
              <div className="flex size-7 items-center justify-center rounded-lg" style={{ background: `${M.color}22`, color: M.color }}><M.icon className="size-4" /></div>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-semibold">{M.label}</div>
                <div className="truncate text-xs text-muted">{M.description}</div>
              </div>
            </>
          );
        })()}
        {selected.type !== "start" && canEdit && (
          <>
            <IconButton icon={Copy} label="Duplikovat blok" onClick={() => duplicateNode(selected.id)} />
            <IconButton icon={Trash2} label="Smazat blok" onClick={() => removeNode(selected.id)} />
          </>
        )}
        <IconButton icon={X} label="Zavřít" onClick={() => setSelectedId(null)} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {issues.filter((i) => i.nodeId === selected.id).map((i, k) => (
          <IssueRow key={k} issue={i} />
        ))}
        {selected.type === "start" ? (
          <TriggersPanel triggers={triggers} canEdit={canEdit} onAdd={(type) => setTrigger(newTrigger(type, id))} onEdit={(t) => setTrigger({ id: t.id, automation_id: id, type: t.type, name: t.name ?? "", config: t.config, priority: t.priority, active: t.active })} onAction={triggerAction} busy={pending} />
        ) : (
          <fieldset disabled={!canEdit} className="min-w-0">
            <NodeProperties node={selected} lookups={lookups} selfId={id} onChange={(data) => updateNodeData(selected.id, data)} />
          </fieldset>
        )}
      </div>
    </div>
  ) : (
    <IssuesPanel issues={shownIssues} onSelect={(nid) => { setSelectedId(nid); const n = nodes.find((x) => x.id === nid); if (n) rf.setCenter(n.position.x + 124, n.position.y + 60, { zoom: 1, duration: 300 }); }} />
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <header className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2 sm:px-4">
        <Link to="/automations" className="rounded-md p-1.5 text-muted hover:bg-surface-3 hover:text-fg" aria-label="Zpět na automatizace">
          <ArrowLeft className="size-4" />
        </Link>
        <div className="flex min-w-0 items-center gap-1.5">
          <Pencil className="size-3.5 shrink-0 text-muted" />
          <input
            value={name}
            disabled={!canEdit}
            onChange={(e) => setName(e.target.value.slice(0, 120))}
            onBlur={rename}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            className="min-w-0 max-w-[260px] rounded-md bg-transparent px-1 py-0.5 text-[15px] font-semibold outline-none hover:bg-surface-3 focus:bg-surface-3"
            aria-label="Název automatizace"
          />
        </div>
        <AutomationStatusBadge status={automation.status} />
        <SaveIndicator state={save} savedAt={savedAt} hasDraft={hasDraft} />
        <div className="flex-1" />
        {errCount > 0 ? (
          <Badge tone="danger"><AlertCircle className="size-3" /> {errCount} chyb</Badge>
        ) : warnCount > 0 ? (
          <Badge tone="warning"><AlertTriangle className="size-3" /> {warnCount} upozornění</Badge>
        ) : null}
        <Button size="sm" variant="ghost" icon={History} onClick={() => setPanel("runs")}>Historie</Button>
        {canEdit && <Button size="sm" variant="ghost" icon={FlaskConical} onClick={() => setPanel("test")}>Otestovat</Button>}
        {canEdit && hasDraft && automation.draft_flow && (
          <Button size="sm" variant="ghost" icon={RotateCcw} loading={pending === "discard"} onClick={discardDraft}>Zahodit koncept</Button>
        )}
        {canEdit && (
          <Button size="sm" variant="primary" icon={Upload} loading={pending === "publish"} disabled={save === "saving"} onClick={publish}>Publikovat</Button>
        )}
        {canEdit && (
          <div className="flex items-center gap-2 border-l border-line pl-3">
            <span className="text-xs text-muted">Aktivní</span>
            <Switch checked={automation.status === "active"} disabled={pending === "activate"} onChange={toggleActive} label="Aktivní" />
          </div>
        )}
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Palette */}
        {canEdit && (
          <aside className="hidden w-56 shrink-0 overflow-y-auto border-r border-line bg-surface p-3 md:block">
            <Palette onAdd={(t) => addNode(t)} />
          </aside>
        )}

        {/* Canvas */}
        <div className="relative min-w-0 flex-1" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }} onDrop={onDrop}>
          <ReactFlow
            nodes={displayNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={canEdit ? onNodesChange : (ch) => ch.forEach((c) => c.type === "select" && c.selected && setSelectedId(c.id))}
            onEdgesChange={canEdit ? onEdgesChange : undefined}
            onConnect={canEdit ? onConnect : undefined}
            onPaneClick={() => setSelectedId(null)}
            nodesConnectable={canEdit}
            deleteKeyCode={canEdit ? ["Backspace", "Delete"] : null}
            defaultEdgeOptions={{ type: "smoothstep", animated: false }}
            minZoom={0.2}
            maxZoom={1.6}
            proOptions={{ hideAttribution: true }}
            colorMode={document.documentElement.classList.contains("light") ? "light" : "dark"}
          >
            <Background gap={22} size={1.2} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable className="!hidden lg:!block" nodeColor={(n) => NODE_META[(n.data as CardData).node.type]?.color ?? "#888"} />
          </ReactFlow>
          {canEdit && (
            <Button className="absolute left-3 top-3 md:hidden" size="sm" variant="primary" icon={Plus} onClick={() => setPaletteOpen(true)}>Blok</Button>
          )}
          {!selected && shownIssues.length > 0 && (
            <button onClick={() => setSelectedId(null)} className="absolute bottom-3 left-1/2 hidden -translate-x-1/2 rounded-full border border-line bg-surface px-3 py-1 text-xs text-muted shadow-card max-lg:block">
              {errCount} chyb · {warnCount} upozornění
            </button>
          )}
        </div>

        {/* Properties (desktop) */}
        <aside className="hidden w-[360px] shrink-0 border-l border-line bg-surface lg:block">{sidePanel}</aside>
      </div>

      {/* Properties (mobile/tablet) */}
      <Drawer open={!wide && !!selected} onClose={() => setSelectedId(null)} width={420}>{sidePanel}</Drawer>

      <Modal open={paletteOpen} onClose={() => setPaletteOpen(false)} title="Přidat blok">
        <Palette onAdd={(t) => addNode(t)} />
      </Modal>

      <Drawer open={panel === "test"} onClose={() => setPanel("none")} width={460}>
        <DrawerHead title="Test automatizace" onClose={() => setPanel("none")} sub="Spouští aktuální koncept na testovacím kontaktu. Na Instagram se nic neodesílá." />
        <div className="min-h-0 flex-1">
          {save !== "saved" && <div className="border-b border-line bg-warning-soft px-4 py-2 text-xs text-warning">Ukládám poslední změny… test použije uložený koncept.</div>}
          <SimChat automationId={id} compact />
        </div>
      </Drawer>

      <Drawer open={panel === "runs"} onClose={() => setPanel("none")} width={560}>
        <DrawerHead title="Historie spuštění" onClose={() => setPanel("none")} sub={`Celkem ${automation.run_count} spuštění`} />
        <RunsPanel automationId={id} canEdit={canEdit} />
      </Drawer>

      {trigger && <TriggerModal open initial={trigger} lockType={!!trigger.id} onClose={() => setTrigger(null)} />}
    </div>
  );
}

// ───────── sub-components ─────────
function SaveIndicator({ state, savedAt, hasDraft }: { state: SaveState; savedAt: number | null; hasDraft: boolean }) {
  const text =
    state === "saving" ? "Ukládám…" : state === "dirty" ? "Neuložené změny" : state === "error" ? "Uložení selhalo" : hasDraft ? `Koncept uložen ${savedAt ? fmtRelative(savedAt) : ""}` : "Vše publikováno";
  return (
    <span className={cn("hidden items-center gap-1.5 text-xs sm:flex", state === "error" ? "text-danger" : "text-muted")}>
      <span className={cn("size-1.5 rounded-full", state === "saving" || state === "dirty" ? "bg-warning" : state === "error" ? "bg-danger" : hasDraft ? "bg-accent" : "bg-success")} />
      {text}
    </span>
  );
}

function Palette({ onAdd }: { onAdd: (t: NodeType) => void }) {
  return (
    <div className="space-y-4">
      {PALETTE.map((g) => (
        <div key={g.title}>
          <div className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{g.title}</div>
          <div className="space-y-1">
            {g.types.map((t) => {
              const M = NODE_META[t];
              return (
                <button
                  key={t}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("application/flowdesk-node", t);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onClick={() => onAdd(t)}
                  title={M.description}
                  className="flex w-full cursor-grab items-center gap-2 rounded-lg border border-transparent px-2 py-1.5 text-left text-[13px] text-fg-2 transition-colors hover:border-line hover:bg-surface-2 hover:text-fg active:cursor-grabbing"
                >
                  <span className="flex size-6 items-center justify-center rounded-md" style={{ background: `${M.color}22`, color: M.color }}><M.icon className="size-3.5" /></span>
                  {M.label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <p className="px-1 text-[11px] leading-relaxed text-muted">Přetáhněte blok na plátno, nebo klikněte – připojí se pod vybraný blok. Spojení vytvoříte tažením z výstupu do vstupu.</p>
    </div>
  );
}

function IssueRow({ issue, onClick }: { issue: FlowIssue; onClick?: () => void }) {
  const err = issue.severity === "error";
  return (
    <button
      onClick={onClick}
      disabled={!onClick}
      className={cn("mb-2 flex w-full items-start gap-2 rounded-lg border px-3 py-2 text-left text-xs", err ? "border-danger/30 bg-danger-soft text-danger" : "border-warning/30 bg-warning-soft text-warning", onClick && "hover:brightness-110")}
    >
      {err ? <AlertCircle className="mt-px size-3.5 shrink-0" /> : <AlertTriangle className="mt-px size-3.5 shrink-0" />}
      <span>{issue.message}</span>
    </button>
  );
}

function IssuesPanel({ issues, onSelect }: { issues: FlowIssue[]; onSelect: (id: string) => void }) {
  return (
    <div className="h-full overflow-y-auto p-4">
      <h3 className="mb-1 text-[13px] font-semibold">Kontrola scénáře</h3>
      <p className="mb-4 text-xs text-muted">Chyby brání publikování a aktivaci. Kliknutím na blok otevřete jeho nastavení.</p>
      {issues.length === 0 ? (
        <div className="rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-xs text-success">Scénář je v pořádku.</div>
      ) : (
        issues.map((i, k) => <IssueRow key={k} issue={i} onClick={i.nodeId ? () => onSelect(i.nodeId!) : undefined} />)
      )}
      <div className="mt-6 space-y-2 text-xs leading-relaxed text-muted">
        <p><b className="text-fg-2">Koncept vs. publikovaná verze:</b> změny se průběžně ukládají jako koncept. Živě běží až po „Publikovat“.</p>
        <p><b className="text-fg-2">24hodinové okno:</b> Instagram dovoluje odpovídat jen do 24 h od poslední zprávy uživatele.</p>
      </div>
    </div>
  );
}

function TriggersPanel({
  triggers, canEdit, onAdd, onEdit, onAction, busy,
}: {
  triggers: any[];
  canEdit: boolean;
  onAdd: (t: TriggerType) => void;
  onEdit: (t: any) => void;
  onAction: (t: any, a: "toggle" | "delete") => void;
  busy: string | null;
}) {
  const [type, setType] = useState<TriggerType>("keyword");
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">Spouštěče určují, kdy se automatizace spustí. Uplatní se jen u aktivní automatizace.</p>
      {triggers.length === 0 && <EmptyState icon={AlertTriangle} title="Žádný spouštěč" description="Bez spouštěče lze automatizaci spustit jen z jiné automatizace." />}
      {triggers.map((t) => (
        <div key={t.id} className="rounded-lg border border-line p-3">
          <div className="flex items-center gap-2">
            <span className="flex-1 text-[13px] font-medium">{TRIGGER_LABELS[t.type] ?? t.type}{t.name ? ` · ${t.name}` : ""}</span>
            <Switch checked={t.active} disabled={!canEdit || busy === `trig-${t.id}`} onChange={() => onAction(t, "toggle")} label="Aktivní" />
          </div>
          {t.config?.keywords?.length > 0 && <div className="mt-1 text-xs text-muted">{t.config.keywords.join(", ")}</div>}
          <div className="mt-1 text-[11px] text-muted">Priorita {t.priority} · spuštěno {t.match_count ?? 0}×</div>
          {canEdit && (
            <div className="mt-2 flex gap-1">
              <Button size="sm" variant="ghost" icon={Pencil} onClick={() => onEdit(t)}>Upravit</Button>
              <Button size="sm" variant="ghost" icon={Trash2} onClick={() => onAction(t, "delete")}>Smazat</Button>
            </div>
          )}
        </div>
      ))}
      {canEdit && (
        <div className="flex gap-2 pt-1">
          <select value={type} onChange={(e) => setType(e.target.value as TriggerType)} className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-2 text-[13px]">
            {TRIGGER_CATALOG.map((c) => <option key={c.type} value={c.type}>{c.label}{c.api === "limited" ? " (omezené API)" : ""}</option>)}
          </select>
          <Button size="sm" variant="secondary" icon={Plus} onClick={() => onAdd(type)}>Přidat</Button>
        </div>
      )}
    </div>
  );
}

function DrawerHead({ title, sub, onClose }: { title: string; sub?: string; onClose: () => void }) {
  return (
    <div className="flex items-start gap-3 border-b border-line px-4 py-3">
      <div className="flex-1">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}
      </div>
      <IconButton icon={X} label="Zavřít" onClick={onClose} />
    </div>
  );
}

export function RunsPanel({ automationId, canEdit }: { automationId: string; canEdit: boolean }) {
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const runs = useA<any>(`/automations/${automationId}/runs${status ? `?status=${status}` : ""}`, { refetchInterval: 15_000 });
  const detail = useA<any>(`/runs/${open}`, { enabled: !!open });
  const { run, pending } = useAction();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex gap-2 border-b border-line px-4 py-2">
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="h-8 rounded-lg border border-line bg-surface-2 px-2 text-[13px]">
          <option value="">Všechny stavy</option>
          {["completed", "failed", "waiting", "waiting_input", "retrying", "running", "cancelled"].map((s) => <option key={s} value={s}>{runStatus(s).label}</option>)}
        </select>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {runs.isLoading ? (
          <div className="p-6 text-center"><Spinner /></div>
        ) : runs.error ? (
          <div className="p-4"><ErrorState error={runs.error} onRetry={() => runs.refetch()} /></div>
        ) : !runs.data?.runs?.length ? (
          <EmptyState icon={History} title="Zatím žádná spuštění" description="Jakmile automatizace poběží, uvidíte zde každý průchod krok po kroku." />
        ) : (
          runs.data.runs.map((r: any) => {
            const s = runStatus(r.status);
            const isOpen = open === r.id;
            return (
              <div key={r.id} className="border-b border-line">
                <button onClick={() => setOpen(isOpen ? null : r.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2">
                  <Badge tone={s.tone}>{s.label}</Badge>
                  <span className="min-w-0 flex-1 truncate text-[13px]">{r.username ? `@${r.username}` : r.contact_name || "Kontakt"}{r.is_test ? " · test" : ""}</span>
                  <span className="text-xs text-muted">{fmtDateTime(r.started_at)}</span>
                </button>
                {isOpen && (
                  <div className="space-y-2 bg-surface-2/50 px-4 py-3 text-xs">
                    {r.error && <div className="rounded-md bg-danger-soft px-2 py-1.5 text-danger">{r.error}</div>}
                    {r.resume_at && ["waiting", "waiting_input", "retrying"].includes(r.status) && <div className="text-muted">Pokračuje: {fmtDateTime(r.resume_at)}</div>}
                    {detail.isLoading ? <Spinner /> : (
                      <ol className="space-y-1">
                        {(detail.data?.steps ?? []).map((st: any) => (
                          <li key={st.id} className="flex gap-2">
                            <span className={cn("mt-1 size-1.5 shrink-0 rounded-full", st.status === "ok" ? "bg-success" : st.status === "error" ? "bg-danger" : "bg-muted")} />
                            <span className="font-medium text-fg-2">{NODE_META[st.node_type as NodeType]?.label ?? st.node_type}</span>
                            <span className="min-w-0 flex-1 truncate text-muted" title={st.detail ?? ""}>{st.detail}</span>
                          </li>
                        ))}
                        {detail.data?.steps?.length === 0 && <li className="text-muted">Bez kroků (podrobnosti mohly být smazány podle retence).</li>}
                      </ol>
                    )}
                    {canEdit && (
                      <div className="flex gap-2 pt-1">
                        {r.status === "failed" && (
                          <Button size="sm" variant="secondary" loading={pending === `retry-${r.id}`} onClick={() => run(`retry-${r.id}`, () => aApi(`/runs/${r.id}/retry`, { body: {} }), { success: "Běh znovu spuštěn." })}>Zopakovat</Button>
                        )}
                        {["waiting", "waiting_input", "retrying"].includes(r.status) && (
                          <Button size="sm" variant="ghost" loading={pending === `cancel-${r.id}`} onClick={() => run(`cancel-${r.id}`, () => aApi(`/runs/${r.id}/cancel`, { body: {} }), { success: "Běh zrušen." })}>Zrušit</Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
