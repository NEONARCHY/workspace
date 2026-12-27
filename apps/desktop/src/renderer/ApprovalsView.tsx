import { SurfaceExit } from "./workspace-motion";
import { AnimatePresence } from "framer-motion";
import { translateText } from "@yuksalish/i18n";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { DecisionStatus } from "./TeamDecisionFrame";
import { formatRussianDateTime } from "./date-time-format";
import { TaskPersonAvatar as PersonAvatar } from "./TaskPersonAvatar";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useModalFocus } from "./useModalFocus";
import { RecordComposer, RecordSummary } from "./RecordComposer";
import { SpatialBoard, SpatialCard, SpatialLane } from "./SpatialBoard";
import { ProgressiveRecordList } from "./ProgressiveRecordList";
import { useHorizontalBoardScroll } from "./useHorizontalBoardScroll";
import { useFrameNodeChanges } from "./useFrameNodeChanges";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { PaymentCalendarEventPicker } from "./PaymentCalendarEventPicker";
import { WorkflowStageColorPicker } from "./WorkflowStageColorPicker";
import { nextAvailableStageColor, workflowStageColor } from "./workflow-stage-colors";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { WorkspaceDateTimePicker } from "./WorkspaceDateTimePicker";
import { PersonPicker } from "./PersonPicker";
import { EmployeeScopeSwitch } from "./EmployeeScopeSwitch";
import { SlidingSegmented } from "./SlidingSegmented";
import { WindowedArchiveList } from "./WindowedArchiveList";
import { useApprovalArchiveCounts } from "./useApprovalArchiveCounts";
import { employeeScope, type EmployeeScope } from "./employee-scope";

import type {
  ApprovalArchiveCounts,
  ApprovalNodeData,
  ApprovalNodeKind,
  ApprovalRequestSummary,
  CalendarEvent,
  PaymentArchiveYears,
  PaymentRequestDetails,
  PaymentProjectTargets,
  WorkflowDefinition,
  WorkspaceAttachment,
  WorkspaceDepartment,
  WorkspacePerson,
  WorkflowPosition,
} from "@yuksalish/contracts";
import {
  Badge,
  Button,
  Textarea,
  Tooltip,
} from "@fluentui/react-components";
import { Input } from "./WorkspaceInput";
import {
  Add24Regular,
  ArrowDownload24Regular,
  ArrowRedo24Regular,
  ArrowUndo24Regular,
  Attach16Regular,
  BranchFork24Regular,
  CheckmarkCircle24Regular,
  CircleEdit24Regular,
  Clock16Regular,
  Delete24Regular,
  Dismiss24Regular,
  Money24Regular,
  Open16Regular,
  Save24Regular,
  Search20Regular,
} from "@fluentui/react-icons";
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type NodeProps,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import { AttachmentPanel, PendingFilePicker } from "./AttachmentPanel";
import {
  loadPaymentArchive, loadPaymentArchiveYears, loadPaymentRequestDetail, loadPaymentProjectTargets,
  maxPaymentTitleLength, paymentTitleLengthMessage, type PaymentRequestInput,
} from "./workspace-api";
import {
  approvalCardStatusPresentation,
  approvalColumnTotals,
  approvalDeadlinePresentation,
  approvalRequestIsOverdue,
  approvalRequestNeedsAction,
  approvalStagePalette,
} from "./approval-board";
import { AnimatedAmount } from "./AnimatedAmount";
import { AnimatedInteger } from "./AnimatedInteger";
import { ConfirmActionDialog } from "./ConfirmActionDialog";
import { workspacePlatform } from "./platform-adapter";

type ApprovalNode = Node<ApprovalNodeData>;
type ApprovalMode = "requests" | "designer";
type ApprovalBoardFilter = "all" | "actionable" | "running" | "revision" | "overdue" | "finished";
export function ApprovalMoveHint({ text }: { text: string }) {
  return <span className="approval-move-hint" aria-live="polite" aria-atomic="true">{text}</span>;
}
const isTerminalApproval = (request: ApprovalRequestSummary) => ["approved", "rejected", "cancelled"].includes(request.status);
type ArchiveMode = "completed" | "cancelled" | "finished";
const paymentArchiveYearFormat = new Intl.DateTimeFormat("en", { timeZone: "Asia/Tashkent", year: "numeric" });
type ApprovalDetailTab = "overview" | "route" | "files" | "activity";
interface ApprovalEdgeData extends Record<string, unknown> {
  readonly outcome: string;
  readonly condition: Readonly<Record<string, unknown>>;
  readonly sortOrder: number;
}
type ApprovalEdge = Edge<ApprovalEdgeData>;

interface WorkflowSnapshot {
  readonly nodes: readonly ApprovalNode[];
  readonly edges: readonly ApprovalEdge[];
  readonly selectedNodeId: string;
}

const workflowHistoryLimit = 100;

interface ApprovalsViewProps {
  readonly dialogOnly?: boolean;
  readonly onDialogClose?: () => void;
  readonly focusRequestId?: string;
  readonly token: string;
  readonly createContext?: { readonly projectId: string; readonly workstreamId: string };
  readonly onCreateContextConsumed?: () => void;
  readonly canManage: boolean;
  readonly isSuperadmin: boolean;
  readonly canCreateRequest: boolean;
  readonly currentUserId: string;
  readonly people: readonly WorkspacePerson[];
  readonly departments?: readonly WorkspaceDepartment[];
  readonly positions: readonly WorkflowPosition[];
  readonly requests: readonly ApprovalRequestSummary[];
  readonly archiveCounts?: ApprovalArchiveCounts | null;
  readonly calendarEvents: readonly CalendarEvent[];
  readonly attachments: readonly WorkspaceAttachment[];
  readonly workflow?: WorkflowDefinition;
  readonly onSaveWorkflow: (workflow: WorkflowDefinition) => void | Promise<void>;
  readonly onPublishWorkflow: (
    workflow: WorkflowDefinition,
  ) => WorkflowDefinition | undefined | Promise<WorkflowDefinition | undefined>;
  readonly onCreateRequest: (
    payload: PaymentRequestInput,
    primaryFiles: readonly File[],
    additionalFiles: readonly File[],
  ) => ApprovalRequestSummary | undefined | Promise<ApprovalRequestSummary | undefined>;
  readonly onAction: (
    requestId: string,
    action: "approve" | "reject" | "return" | "clarify" | "delegate" | "resubmit" | "cancel" | "move",
    options?: {
      readonly comment?: string;
      readonly nodeKey?: string;
      readonly delegateToUserId?: string;
    },
  ) => void | Promise<void>;
  readonly onDeleteRequest: (request: ApprovalRequestSummary) => void | Promise<void>;
  readonly onReviseRequest: (
    request: ApprovalRequestSummary,
    payload: PaymentRequestInput,
    primaryFiles: readonly File[],
    additionalFiles: readonly File[],
  ) => ApprovalRequestSummary | undefined | Promise<ApprovalRequestSummary | undefined>;
  readonly onUploadAttachments: (
    request: ApprovalRequestSummary,
    files: readonly File[],
    documentRole?: "general" | "primary" | "additional",
  ) => void | Promise<void>;
  readonly onDownloadAttachment: (attachment: WorkspaceAttachment, relatedAttachments?: readonly WorkspaceAttachment[]) => void | Promise<void>;
  readonly onDeleteAttachment?: (attachment: WorkspaceAttachment) => Promise<void>;
}

const initialNodes: ApprovalNode[] = [
  {
    id: "start",
    position: { x: 40, y: 170 },
    data: { label: "Новая заявка", kind: "start", detail: "Сотрудник отправил форму" },
    className: "workflow-node node-start",
  },
  {
    id: "manager",
    position: { x: 260, y: 80 },
    data: {
      label: "Руководитель отдела",
      kind: "approval",
      detail: "Один согласующий, срок 1 день",
    },
    className: "workflow-node node-approval",
  },
  {
    id: "amount",
    position: { x: 500, y: 80 },
    data: { label: "Сумма выше 50 млн?", kind: "condition", detail: "Поле: amount" },
    className: "workflow-node node-condition",
  },
  {
    id: "finance",
    position: { x: 740, y: 20 },
    data: {
      label: "Финансовый менеджер",
      kind: "approval",
      detail: "Проверка бюджета",
    },
    className: "workflow-node node-approval",
  },
  {
    id: "director",
    position: { x: 740, y: 150 },
    data: { label: "Директор", kind: "approval", detail: "Обязательное решение" },
    className: "workflow-node node-approval",
  },
  {
    id: "approved",
    position: { x: 980, y: 80 },
    data: { label: "Оплата согласована", kind: "end", detail: "Финальный статус" },
    className: "workflow-node node-end",
  },
  {
    id: "correction",
    position: { x: 500, y: 280 },
    data: {
      label: "Вернуть на доработку",
      kind: "correction",
      detail: "Комментарий обязателен",
    },
    className: "workflow-node node-correction",
  },
];

const initialEdges: ApprovalEdge[] = [
  { id: "e1", source: "start", target: "manager", data: { outcome: "submit", condition: {}, sortOrder: 0 }, markerEnd: { type: MarkerType.ArrowClosed } },
  { id: "e2", source: "manager", target: "amount", data: { outcome: "approve", condition: {}, sortOrder: 0 }, markerEnd: { type: MarkerType.ArrowClosed } },
  {
    id: "e3",
    source: "amount",
    target: "finance",
    label: "Да",
    data: { outcome: "true", condition: { field: "amount", operator: "gt", value: 50_000_000 }, sortOrder: 0 },
    markerEnd: { type: MarkerType.ArrowClosed },
  },
  {
    id: "e4",
    source: "amount",
    target: "director",
    label: "Нет",
    data: { outcome: "false", condition: { field: "amount", operator: "lte", value: 50_000_000 }, sortOrder: 0 },
    markerEnd: { type: MarkerType.ArrowClosed },
  },
  { id: "e5", source: "finance", target: "director", data: { outcome: "approve", condition: {}, sortOrder: 0 }, markerEnd: { type: MarkerType.ArrowClosed } },
  { id: "e6", source: "director", target: "approved", data: { outcome: "approve", condition: {}, sortOrder: 0 }, markerEnd: { type: MarkerType.ArrowClosed } },
  {
    id: "e7",
    source: "manager",
    target: "correction",
    label: "Вернуть",
    data: { outcome: "return", condition: {}, sortOrder: 0 },
    markerEnd: { type: MarkerType.ArrowClosed },
  },
  { id: "e8", source: "correction", target: "start", data: { outcome: "resubmit", condition: {}, sortOrder: 0 }, markerEnd: { type: MarkerType.ArrowClosed } },
];

const kindLabels: Readonly<Record<ApprovalNodeKind, string>> = {
  start: "Старт",
  approval: "Согласование",
  condition: "Условие",
  parallel: "Параллельные ветки",
  correction: "Доработка",
  end: "Завершение",
};

function WorkflowObjectNode({ data, selected }: NodeProps<ApprovalNode>) {
  const journeyState = typeof data.journeyState === "string" ? data.journeyState : "editor";
  const statusText = typeof data.statusText === "string" ? data.statusText : data.detail;
  const assignee = typeof data.assignee === "string" ? data.assignee : "";
  return (
    <div
      className={`workflow-object-node state-${journeyState}${selected ? " is-selected" : ""}`}
      style={{ "--workflow-node-color": workflowStageColor(data.stageColor, workflowStageColor(data.displayStageColor, "#84bdb8")) } as CSSProperties}
    >
      <Handle type="target" position={Position.Left} />
      <div className="workflow-object-heading">
        <i aria-hidden="true" />
        <span>{kindLabels[data.kind]}</span>
      </div>
      <strong>{data.label}</strong>
      {statusText ? <small>{statusText}</small> : null}
      {assignee ? <em>{assignee}</em> : null}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const workflowNodeTypes: NodeTypes = { approvalObject: WorkflowObjectNode };

interface PaymentFormState {
  readonly currency: string;
  readonly budgetArticleId: string;
  readonly transferType: NonNullable<PaymentRequestDetails["transferType"]> | "";
  readonly projectName: string;
  readonly projectCode: string;
  readonly projectId: string;
  readonly workstreamId: string;
  readonly projectItemId: string;
  readonly calendarEventId: string;
  readonly sourceAccount: string;
  readonly destinationAccount: string;
  readonly requestPriority: "normal" | "urgent";
  readonly deadline: string;
  readonly comment: string;
  readonly tripPurpose: string;
  readonly tripStartDate: string;
  readonly tripEndDate: string;
  readonly employeeIds: readonly string[];
  readonly paymentPurpose: NonNullable<PaymentRequestDetails["paymentPurpose"]> | "";
  readonly paymentReason: string;
  readonly responsibleUserId: string;
}

function isSubsidyProjectSelection(projectId: string, targets: PaymentProjectTargets): boolean {
  return !!projectId && targets.projects.some((project) =>
    project.id === projectId && project.paymentApproverUserIds == null
    && project.title.trim().toLocaleLowerCase("ru-RU") === "субсидия");
}

export function emptyPaymentForm(currentUserId: string): PaymentFormState {
  return {
    currency: "UZS",
    budgetArticleId: "",
    transferType: "",
    projectName: "",
    projectCode: "",
    projectId: "",
    workstreamId: "",
    projectItemId: "",
    calendarEventId: "",
    sourceAccount: "",
    destinationAccount: "",
    requestPriority: "normal",
    deadline: "",
    comment: "",
    tripPurpose: "",
    tripStartDate: "",
    tripEndDate: "",
    employeeIds: [],
    paymentPurpose: "",
    paymentReason: "",
    responsibleUserId: currentUserId,
  };
}

interface PaymentDraft {
  readonly title: string;
  readonly amount: string;
  readonly purpose: string;
  readonly details: PaymentFormState;
}

function readPaymentDraft(raw: string, userId: string): PaymentDraft | undefined {
  try {
    const value = JSON.parse(raw) as Partial<PaymentDraft> | null;
    if (typeof value?.title !== "string" || typeof value.amount !== "string"
      || typeof value.purpose !== "string" || !value.details) return undefined;
    const details = value.details;
    // Read only known fields and check their types before passing them to form controls.
    const defaults = emptyPaymentForm(userId);
    const fields = Object.entries(defaults).map(([key, fallback]) => {
      const field = details[key as keyof PaymentFormState];
      return [key, typeof field === "string" ? field : fallback];
    });
    return {
      title: value.title, amount: value.amount, purpose: value.purpose,
      details: {
        ...Object.fromEntries(fields) as PaymentFormState,
        requestPriority: details.requestPriority === "urgent" ? "urgent" : "normal",
        employeeIds: Array.isArray(details.employeeIds)
          ? details.employeeIds.filter((id) => typeof id === "string") : [],
      },
    };
  } catch { return undefined; }
}

function formFromDetails(
  details: PaymentRequestDetails,
  responsibleUserId: string,
  calendarEventId?: string | null,
  currency = "UZS",
): PaymentFormState {
  return {
    currency,
    budgetArticleId: details.budgetArticleId ?? "",
    transferType: details.transferType ?? "",
    projectName: details.projectName,
    projectCode: details.projectCode,
    projectId: details.projectId ?? "",
    workstreamId: details.workstreamId ?? "",
    projectItemId: details.projectItemId ?? "",
    calendarEventId: details.calendarEventId ?? calendarEventId ?? "",
    sourceAccount: details.sourceAccount,
    destinationAccount: details.destinationAccount,
    requestPriority: details.requestPriority,
    deadline: details.deadline?.slice(0, 16) ?? "",
    comment: details.comment,
    tripPurpose: details.tripPurpose,
    tripStartDate: details.tripStartDate ?? "",
    tripEndDate: details.tripEndDate ?? "",
    employeeIds: details.employeeIds,
    paymentPurpose: details.paymentPurpose ?? "",
    paymentReason: details.paymentReason,
    responsibleUserId,
  };
}

function requestPayload(
  title: string,
  amount: number,
  purpose: string,
  form: PaymentFormState,
): PaymentRequestInput {
  return {
    title,
    amount,
    currency: form.currency,
    budgetArticleId: form.budgetArticleId || null,
    purpose,
    transferType: form.transferType || null,
    projectName: form.projectName,
    projectCode: form.projectCode,
    projectId: form.projectId || null,
    workstreamId: form.workstreamId || null,
    projectItemId: form.projectItemId || null,
    calendarEventId: form.calendarEventId || null,
    sourceAccount: form.sourceAccount,
    destinationAccount: form.destinationAccount,
    requestPriority: form.requestPriority,
    deadline: form.deadline ? new Date(form.deadline).toISOString() : null,
    comment: form.comment,
    tripPurpose: form.tripPurpose,
    tripStartDate: form.tripStartDate || null,
    tripEndDate: form.tripEndDate || null,
    employeeIds: form.employeeIds,
    paymentPurpose: form.paymentPurpose || null,
    paymentReason: form.paymentReason,
    responsibleUserId: form.responsibleUserId,
  };
}

function workflowNodeConfig(data: ApprovalNodeData): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(data).filter(
      ([key, value]) => !["label", "kind", "detail", "displayStageColor"].includes(key) && value !== undefined,
    ),
  );
}

function flowNodes(workflow?: WorkflowDefinition): ApprovalNode[] {
  if (workflow === undefined || !Array.isArray(workflow.nodes)) {
    return initialNodes.map((node) => ({
      ...node,
      type: "approvalObject",
      data: {
        ...node.data,
        displayStageColor: approvalStagePalette({
          key: node.id,
          kind: node.data.kind,
          label: node.data.label,
        }).background,
      },
    }));
  }
  return workflow.nodes.map((node) => ({
    id: node.id,
    type: "approvalObject",
    position: { x: node.positionX, y: node.positionY },
    data: {
      ...node.config,
      displayStageColor: approvalStagePalette({
        key: node.id,
        kind: node.kind,
        label: node.label,
        color: typeof node.config.stageColor === "string" ? node.config.stageColor : undefined,
      }).background,
      label: node.label,
      kind: node.kind,
      detail: node.detail,
    },
    className: `workflow-node node-${node.kind}`,
  }));
}

function flowEdges(workflow?: WorkflowDefinition): ApprovalEdge[] {
  if (workflow === undefined || !Array.isArray(workflow.edges)) return initialEdges;
  return workflow.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: edge.label,
    data: { outcome: edge.outcome, condition: edge.condition, sortOrder: edge.sortOrder },
    markerEnd: { type: MarkerType.ArrowClosed },
  }));
}

function cloneWorkflowNodes(nodes: readonly ApprovalNode[]): ApprovalNode[] {
  return nodes.map((node) => ({
    ...node,
    position: { ...node.position },
    data: { ...node.data },
  }));
}

function cloneWorkflowEdges(edges: readonly ApprovalEdge[]): ApprovalEdge[] {
  return edges.map((edge) => ({
    ...edge,
    data: edge.data === undefined
      ? undefined
      : { ...edge.data, condition: { ...edge.data.condition } },
  }));
}

function workflowSnapshot(
  nodes: readonly ApprovalNode[],
  edges: readonly ApprovalEdge[],
  selectedNodeId: string,
): WorkflowSnapshot {
  return {
    nodes: cloneWorkflowNodes(nodes),
    edges: cloneWorkflowEdges(edges),
    selectedNodeId,
  };
}

function workflowSnapshotKey(snapshot: WorkflowSnapshot): string {
  return JSON.stringify({
    nodes: snapshot.nodes.map((node) => ({
      id: node.id,
      position: node.position,
      data: node.data,
    })),
    edges: snapshot.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      label: typeof edge.label === "string" ? edge.label : null,
      data: edge.data,
    })),
  });
}

function latestReturnComment(request: ApprovalRequestSummary): string | undefined {
  return request.actions.slice().reverse().find(
    (action) => action.action === "return" && action.comment?.trim(),
  )?.comment ?? undefined;
}

interface ApprovalBoardColumn {
  readonly key: string;
  readonly label: string;
  readonly kind: string;
  readonly color?: string;
}

interface ApprovalAdvancePlan {
  readonly nodeKey: string;
  readonly action: "approve" | "resubmit";
  readonly targetKeys: readonly string[];
}

function approvalBoardColumns(
  workflow: WorkflowDefinition | undefined,
  requests: readonly ApprovalRequestSummary[],
): ApprovalBoardColumn[] {
  const sourceNodes = workflow?.nodes ?? initialNodes.map((node) => ({
    id: node.id,
    kind: node.data.kind,
    label: node.data.label,
  }));
  const configuredKeys = new Set(sourceNodes.map((node) => node.id));
  // Legacy runtime snapshots must not add phantom lanes, but a stage with the
  // same key remains valid when it is explicitly present in the active route.
  const hiddenLegacyKeys = new Set(
    ["manager", "finance"].filter((key) => !configuredKeys.has(key)),
  );
  const workflowNodes = sourceNodes.filter((node) => !hiddenLegacyKeys.has(node.id));
  const nodeById = new Map(workflowNodes.map((node) => [node.id, node]));
  const outgoing = new Map<string, WorkflowDefinition["edges"][number][]>();
  for (const edge of (workflow?.edges ?? initialEdges.map((edge, index) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    outcome: edge.data?.outcome ?? "approve",
    label: typeof edge.label === "string" ? edge.label : null,
    condition: edge.data?.condition ?? {},
    sortOrder: edge.data?.sortOrder ?? index,
  }))).filter((edge) => !hiddenLegacyKeys.has(edge.source) && !hiddenLegacyKeys.has(edge.target))) {
    if (["return", "reject", "resubmit"].includes(edge.outcome)) continue;
    const current = outgoing.get(edge.source) ?? [];
    outgoing.set(edge.source, [...current, edge].sort((left, right) => left.sortOrder - right.sortOrder));
  }

  const ordered: ApprovalBoardColumn[] = [];
  const visited = new Set<string>();
  const visit = (nodeKey: string) => {
    if (visited.has(nodeKey)) return;
    visited.add(nodeKey);
    const node = nodeById.get(nodeKey);
    if (node !== undefined && !["condition", "parallel"].includes(node.kind)) {
      ordered.push({
        key: node.id,
        label: node.label,
        kind: node.kind,
        color: "config" in node && typeof node.config?.stageColor === "string"
          ? node.config.stageColor
          : undefined,
      });
    }
    for (const edge of outgoing.get(nodeKey) ?? []) visit(edge.target);
  };
  const start = workflowNodes.find((node) => node.kind === "start");
  if (start !== undefined) visit(start.id);
  for (const node of workflowNodes) visit(node.id);

  const runtimeColumns = requests
    .flatMap((request) => request.activeStages)
    .filter((stage, index, stages) =>
      !hiddenLegacyKeys.has(stage.key)
      && !ordered.some((column) => column.key === stage.key)
      && stages.findIndex((candidate) => candidate.key === stage.key) === index)
    .map((stage) => ({ key: stage.key, label: stage.label, kind: stage.kind }));
  const firstCorrectionOrEnd = ordered.findIndex((column) =>
    ["correction", "end"].includes(column.kind),
  );
  const insertionIndex = firstCorrectionOrEnd === -1 ? ordered.length : firstCorrectionOrEnd;
  ordered.splice(insertionIndex, 0, ...runtimeColumns);

  const regular = ordered.filter((column) => !["correction", "end"].includes(column.kind));
  const corrections = ordered.filter((column) => column.kind === "correction");
  const ends = ordered.filter((column) => column.kind === "end");
  return [...regular, ...corrections, ...ends];
}

function requestBoardColumn(
  request: ApprovalRequestSummary,
  columns: readonly ApprovalBoardColumn[],
): string {
  if (request.status === "approved") {
    return columns.find((column) =>
      column.kind === "end" && !/отмен|отклон/i.test(column.label),
    )?.key ?? columns.at(-1)?.key ?? "";
  }
  if (["rejected", "cancelled"].includes(request.status)) {
    return columns.find((column) =>
      column.kind === "end" && /отмен|отклон/i.test(column.label),
    )?.key ?? columns.at(-1)?.key ?? "";
  }
  if (request.status === "needs_revision") {
    return request.activeStages.find((stage) => stage.kind === "correction")?.key
      ?? columns.find((column) => column.kind === "correction")?.key
      ?? request.activeNodeKeys[0]
      ?? "";
  }
  return request.activeStages.find((stage) => stage.canAct)?.key
    ?? request.activeNodeKeys[0]
    ?? columns.find((column) => column.kind === "start")?.key
    ?? "";
}

function requestConditionValue(request: ApprovalRequestSummary, field: string): unknown {
  if (field === "amount") return request.amount;
  if (field === "currency") return request.currency;
  if (field === "purpose") return request.purpose;
  if (field === "title") return request.title;
  return request.details[field as keyof PaymentRequestDetails];
}

function conditionMatches(
  condition: Readonly<Record<string, unknown>>,
  request: ApprovalRequestSummary,
): boolean {
  const field = String(condition.field ?? "");
  const actual = requestConditionValue(request, field);
  const expected = condition.value;
  if (typeof actual !== "number" || typeof expected !== "number") return false;
  if (condition.operator === "gt") return actual > expected;
  if (condition.operator === "gte") return actual >= expected;
  if (condition.operator === "lt") return actual < expected;
  if (condition.operator === "lte") return actual <= expected;
  return actual === expected;
}

function resolveVisibleTargets(
  workflow: WorkflowDefinition,
  request: ApprovalRequestSummary,
  source: string,
  outcome: string,
  visited = new Set<string>(),
): string[] {
  const visitKey = `${source}:${outcome}`;
  if (visited.has(visitKey)) return [];
  const nextVisited = new Set(visited).add(visitKey);
  const nodeById = new Map(workflow.nodes.map((node) => [node.id, node]));
  const sortedEdges = workflow.edges
    .filter((edge) => edge.source === source && edge.outcome === outcome)
    .slice()
    .sort((left, right) => left.sortOrder - right.sortOrder);

  const resolveTarget = (targetKey: string, hiddenVisited = new Set<string>()): string[] => {
    if (hiddenVisited.has(targetKey)) return [];
    const nextHiddenVisited = new Set(hiddenVisited).add(targetKey);
    const target = nodeById.get(targetKey);
    if (target === undefined) return [];
    if (target.kind === "start") {
      return resolveVisibleTargets(workflow, request, target.id, "submit", nextVisited);
    }
    if (target.kind === "condition") {
      const branch = workflow.edges
        .filter((edge) => edge.source === target.id)
        .slice()
        .sort((left, right) => left.sortOrder - right.sortOrder)
        .find((edge) => conditionMatches(edge.condition, request));
      return branch === undefined ? [] : resolveTarget(branch.target, nextHiddenVisited);
    }
    if (target.kind === "parallel") {
      return workflow.edges
        .filter((edge) => edge.source === target.id)
        .slice()
        .sort((left, right) => left.sortOrder - right.sortOrder)
        .flatMap((edge) => resolveTarget(edge.target, nextHiddenVisited));
    }
    return [target.id];
  };

  return [...new Set(sortedEdges.flatMap((edge) => resolveTarget(edge.target)))];
}

function approvalAdvancePlan(
  request: ApprovalRequestSummary,
  workflow: WorkflowDefinition | undefined,
  currentUserId: string,
): ApprovalAdvancePlan | undefined {
  if (workflow === undefined || !["running", "needs_revision"].includes(request.status)) {
    return undefined;
  }
  const activeStage = request.status === "needs_revision"
    ? request.activeStages.find((stage) => stage.kind === "correction") ?? request.activeStages[0]
    : request.activeStages.find((stage) => stage.canAct);
  if (activeStage === undefined) return undefined;
  if (
    request.status === "needs_revision"
    && request.requesterId !== currentUserId
    && !activeStage.canAct
  ) return undefined;
  const action = request.status === "needs_revision" ? "resubmit" : "approve";
  if (activeStage.key === "deputy_chair" && request.paymentApprovalRoute
    && (request.paymentApprovalStep ?? 0) + 1 < request.paymentApprovalRoute.length) return undefined;
  const targets = resolveVisibleTargets(workflow, request, activeStage.key, action);
  const waitingJoins = new Set(workflow.edges.filter((edge) => edge.outcome === "approve"
    && edge.source !== "deputy_chair" && targets.includes(edge.source)).map((edge) => edge.target));
  const targetKeys = targets.flatMap((key) => key === "deputy_chair" && request.paymentApprovalRoute?.length === 0
    ? resolveVisibleTargets(workflow, request, key, "approve").filter((target) => !waitingJoins.has(target)) : [key]);
  return targetKeys.length === 0 ? undefined : { nodeKey: activeStage.key, action, targetKeys };
}

const approvalActionLabels: Readonly<Record<string, string>> = {
  approve: "Согласовано",
  reject: "Отклонено",
  return: "Возвращено на доработку",
  clarify: "Запрошено уточнение",
  delegate: "Передано другому сотруднику",
  resubmit: "Повторно отправлено",
  edit: "Заявка изменена",
  cancel: "Отменено",
  move: "Перемещено вручную",
};

const deadlineEventLabels = {
  reminder: "Напоминание отправлено",
  overdue: "Зафиксирована просрочка",
  escalation: "Эскалация отправлена",
} as const;

const moneyFormat = new Intl.NumberFormat("ru-RU");
function formatMoney(amount: number | bigint, currency: string): string {
  return `${moneyFormat.format(amount)} ${currency}`;
}

function formatDateTime(value: string | null | undefined): string {
  return value ? formatRussianDateTime(new Date(value)) : "Не указано";
}

interface PaymentFieldsProps {
  readonly form: PaymentFormState;
  readonly targets: PaymentProjectTargets;
  readonly calendarEvents: readonly CalendarEvent[];
  readonly people: readonly WorkspacePerson[];
  readonly departments?: readonly WorkspaceDepartment[];
  readonly onChange: (form: PaymentFormState) => void;
  readonly leadSection?: ReactNode;
  readonly revision?: boolean;
}

function canPayWithoutDirection(targets: PaymentProjectTargets, projectId: string): boolean {
  return targets.projects.some((project) => project.id === projectId && project.lifecycleStatus === "completed")
    && !targets.workstreams.some((row) => row.projectId === projectId);
}

export function PaymentFields({ form, targets, calendarEvents, people, departments, onChange, leadSection, revision = false }: PaymentFieldsProps) {
  const interfaceMessage = useInterfaceMessages();
  const [tripScope, setTripScope] = useState<EmployeeScope>(() => employeeScope(
    people.find((person) => person.id === form.employeeIds[0])?.departmentId,
    departments ?? [],
  ));
  const tripPeople = people.filter((person) => !departments || employeeScope(person.departmentId, departments) === tripScope);
  const tripPeopleIds = new Set(tripPeople.map((person) => person.id));
  const directionOptional = canPayWithoutDirection(targets, form.projectId);
  const projectBudgetArticles = (targets.budgetArticles ?? []).filter((article) => article.projectId === form.projectId);
  const update = <Key extends keyof PaymentFormState>(
    key: Key,
    value: PaymentFormState[Key],
  ) => onChange({ ...form, [key]: value });
  const prefix = revision ? translateText("Исправленные ") : "";
  return (
    <div className="payment-fields">
      <section className="payment-form-section">
        <header>
          <span>{leadSection ? "00" : "01"}</span>
          <div>
            <strong>Проект и контекст</strong>
            <small>Выберите проект, направление и приоритет заявки</small>
          </div>
        </header>
        <div className="payment-field-grid">
          <label>
            Приоритет
            <WorkspaceSelect
              aria-label={interfaceMessage("{0}приоритет заявки", [prefix])}
              variant="priority"
              value={form.requestPriority}
              onChange={(event) => update("requestPriority", event.target.value as PaymentFormState["requestPriority"])}
            >
              <option value="normal">Обычная</option>
              <option value="urgent">Срочная</option>
            </WorkspaceSelect>
          </label>
          <label>Проект · необязательно<WorkspaceSelect aria-label={interfaceMessage("{0}проект", [prefix])} value={form.projectId}
            onChange={(event) => onChange({ ...form, projectId: event.target.value, workstreamId: "", projectItemId: "", calendarEventId: "", budgetArticleId: "",
              projectName: targets.projects.find((project) => project.id === event.target.value)?.title ?? "",
              projectCode: targets.projects.find((project) => project.id === event.target.value)?.code ?? "" })}>
            <option value="">Выберите проект</option>
            {form.projectId && !targets.projects.some((project) => project.id === form.projectId) ? <option value={form.projectId}>{form.projectName || "Ранее выбранный проект"}</option> : null}
            {targets.projects.map((project) => <option value={project.id} key={project.id}>{project.code} · {project.title}{project.lifecycleStatus === "completed" ? " · Закрыт" : project.accessStatus === "closed" ? " · Закрытый доступ" : ""}</option>)}
          </WorkspaceSelect></label>
          <label>Валюта оплаты<WorkspaceSelect aria-label={interfaceMessage("{0}валюта оплаты", [prefix])} value={form.currency}
            onChange={(event) => update("currency", event.target.value)}>
            {!['UZS', 'USD', 'EUR'].includes(form.currency) ? <option>{form.currency}</option> : null}
            <option>UZS</option><option>USD</option><option>EUR</option>
          </WorkspaceSelect></label>
          <label>Бюджетная статья · необязательно<WorkspaceSelect aria-label={interfaceMessage("{0}бюджетная статья", [prefix])} value={form.budgetArticleId} disabled={!form.projectId}
            onChange={(event) => update("budgetArticleId", event.target.value)}>
            <option value="">Без статьи</option>
            {form.budgetArticleId && !targets.budgetArticles?.some((article) => article.id === form.budgetArticleId) ? <option value={form.budgetArticleId}>Ранее выбранная статья</option> : null}
            {projectBudgetArticles.map((article) => <option key={article.id} value={article.id}>
              {interfaceMessage("{0} · остаток {1} {2}", [article.title, article.remainingAmount, article.currency])}
            </option>)}
          </WorkspaceSelect></label>
          <label>Направление<WorkspaceSelect aria-label={interfaceMessage("{0}направление", [prefix])} required={!revision && !!form.projectId && !directionOptional} disabled={!form.projectId || directionOptional} value={form.workstreamId}
            onChange={(event) => onChange({ ...form, workstreamId: event.target.value, projectItemId: "", calendarEventId: "" })}>
            <option value="">{directionOptional ? "В проекте нет направлений" : "Выберите направление"}</option>
            {form.workstreamId && !targets.workstreams.some((row) => row.id === form.workstreamId) ? <option value={form.workstreamId}>Ранее выбранное направление</option> : null}
            {targets.workstreams.filter((row) => row.projectId === form.projectId).map((row) => <option value={row.id} key={row.id}>{row.title}</option>)}
          </WorkspaceSelect></label>
          <label className="payment-field-wide">Задача или мероприятие · необязательно<WorkspaceSelect aria-label={interfaceMessage("{0}задача или мероприятие", [prefix])} disabled={!form.workstreamId} value={form.projectItemId}
            onChange={(event) => update("projectItemId", event.target.value)}>
            <option value="">Без привязки к работе</option>
            {form.projectItemId && !targets.items.some((row) => row.id === form.projectItemId) ? <option value={form.projectItemId}>Ранее выбранная работа</option> : null}
            {targets.items.filter((row) => row.workstreamId === form.workstreamId).map((row) => <option value={row.id} key={row.id}>{row.kind === "task" ? "Задача" : "Мероприятие"} · {row.title}</option>)}
          </WorkspaceSelect></label>
        </div>
        {form.budgetArticleId && projectBudgetArticles.some((article) => article.id === form.budgetArticleId && article.currency !== form.currency) ? (
          <p className="payment-currency-hint">Валюта оплаты отличается от валюты плана статьи. Расход сохранится в выбранной валюте; автоматического пересчёта и уменьшения остатка плана не будет.</p>
        ) : null}
        {revision ? <p>Маршрут согласования сохранён при подаче заявки и не меняется вместе с настройками проекта.</p> : targets.projects.find((project) => project.id === form.projectId)?.paymentApproverUserIds != null ? (
          <p>{interfaceMessage("После главбуха: {0}. Остальные этапы сохраняются.", [(targets.projects.find((project) => project.id === form.projectId)?.paymentApproverUserIds ?? []).map((id) => people.find((person) => person.id === id)?.name ?? "Выбранный заместитель").concat("Председатель").join(" → ")])}</p>
        ) : isSubsidyProjectSelection(form.projectId, targets) ? (
          <p className="payment-subsidy-route-hint">Для проекта «Субсидия» этап руководства согласует первый заместитель председателя Аскар Маматханов.</p>
        ) : null}
      </section>

      {leadSection}

      <section className="payment-form-section">
        <header>
          <span>02</span>
          <div>
            <strong>Реквизиты платежа</strong>
            <small>Откуда, куда и для какой категории перечисляются средства</small>
          </div>
        </header>
        <div className="payment-field-grid">
          <label>
            Счёт или карта отправителя
            <Input aria-label={interfaceMessage("{0}счёт или карта отправителя", [prefix])} value={form.sourceAccount} onChange={(_event, data) => update("sourceAccount", data.value)} />
          </label>
          <label>
            Счёт или карта получателя
            <Input aria-label={interfaceMessage("{0}счёт или карта получателя", [prefix])} value={form.destinationAccount} onChange={(_event, data) => update("destinationAccount", data.value)} />
          </label>
          <label>
            Категория платежа
            <WorkspaceSelect
              aria-label={interfaceMessage("{0}категория платежа", [prefix])}
              value={form.paymentPurpose}
              onChange={(event) => onChange({
                ...form,
                paymentPurpose: event.target.value as PaymentFormState["paymentPurpose"],
                calendarEventId: event.target.value === "Мероприятия" ? form.calendarEventId : "",
              })}
            >
              <option value="">Не выбрана</option>
              <option value="Мероприятия">Мероприятия</option>
              <option value="Гонорары">Гонорары</option>
              <option value="Зарплаты">Зарплаты</option>
              <option value="Перелеты">Перелеты</option>
              <option value="Оплата за услуги">Оплата за услуги</option>
              <option value="Другие">Другие</option>
            </WorkspaceSelect>
          </label>
          {form.paymentPurpose === "Мероприятия" ? <PaymentCalendarEventPicker
            events={calendarEvents}
            projects={targets.projects}
            projectId={form.projectId}
            selectedEventId={form.calendarEventId}
            revision={revision}
            onSelect={(eventId, selected) => {
              const project = targets.projects.find((item) => item.id === selected?.projectId);
              onChange({
                ...form,
                calendarEventId: eventId,
                ...(project && selected?.workstreamId ? {
                  projectId: project.id,
                  budgetArticleId: project.id === form.projectId ? form.budgetArticleId : "",
                  workstreamId: selected.workstreamId,
                  projectItemId: selected.projectItemId ?? "",
                  projectName: project.title,
                  projectCode: project.code,
                } : {}),
              });
            }}
          /> : null}
        </div>
      </section>

      <section className="payment-form-section">
        <header>
          <span>03</span>
          <div>
            <strong>Срок и ответственность</strong>
            <small>Кто сопровождает заявку и к какой дате нужна оплата</small>
          </div>
        </header>
        <div className="payment-field-grid">
          <div className="scoped-person-field"><span>Ответственный</span><PersonPicker label={interfaceMessage("{0}ответственный за заявку", [prefix])} people={people} departments={departments} value={form.responsibleUserId} onChange={(id) => update("responsibleUserId", id)} /></div>
          <label>
            Срок оплаты
            <WorkspaceDateTimePicker ariaLabel={interfaceMessage("{0}срок оплаты", [prefix])} value={form.deadline} onChange={(value) => update("deadline", value)} />
          </label>
          <label className="payment-field-wide">
            Комментарий
            <Textarea aria-label={interfaceMessage("{0}комментарий к заявке", [prefix])} value={form.comment} onChange={(_event, data) => update("comment", data.value)} />
          </label>
        </div>
      </section>

      <details className="payment-trip-fields">
        <summary>Связать с командировкой <span>необязательно</span></summary>
        <div className="payment-trip-grid">
          <Input aria-label={interfaceMessage("{0}цель поездки", [prefix])} placeholder="Цель поездки" value={form.tripPurpose} onChange={(_event, data) => update("tripPurpose", data.value)} />
          <label>
            Начало
            <WorkspaceDateTimePicker mode="date" ariaLabel={interfaceMessage("{0}дата начала поездки", [prefix])} value={form.tripStartDate} onChange={(value) => update("tripStartDate", value)} />
          </label>
          <label>
            Окончание
            <WorkspaceDateTimePicker mode="date" ariaLabel={interfaceMessage("{0}дата окончания поездки", [prefix])} value={form.tripEndDate} min={form.tripStartDate} onChange={(value) => update("tripEndDate", value)} />
          </label>
          <div className="payment-trip-employees scoped-person-field">
            <span>{interfaceMessage("Сотрудники поездки · выбрано {0}", [form.employeeIds.length])}</span>
            {departments ? <EmployeeScopeSwitch value={tripScope} onChange={setTripScope} label="Группа сотрудников поездки" /> : null}
            <WorkspaceSelect
              multiple
              aria-label={interfaceMessage("{0}сотрудники поездки", [prefix])}
              value={form.employeeIds.filter((id) => tripPeopleIds.has(id))}
              onChange={(event) => update("employeeIds", [
                ...form.employeeIds.filter((id) => !tripPeopleIds.has(id)),
                ...Array.from(event.currentTarget.selectedOptions, (option) => option.value),
              ])}
            >
              {tripPeople.map((person) => (
                <option key={person.id} value={person.id}>{person.name} · {person.jobTitle ?? person.role}</option>
              ))}
            </WorkspaceSelect>
          </div>
        </div>
      </details>
    </div>
  );
}

export function ApprovalsView({
  dialogOnly = false,
  onDialogClose,
  focusRequestId,
  token,
  createContext,
  onCreateContextConsumed,
  canManage,
  isSuperadmin,
  canCreateRequest,
  currentUserId,
  people,
  departments,
  positions,
  requests,
  archiveCounts,
  calendarEvents,
  attachments,
  workflow,
  onSaveWorkflow,
  onPublishWorkflow,
  onCreateRequest,
  onAction,
  onDeleteRequest,
  onReviseRequest,
  onUploadAttachments,
  onDownloadAttachment,
  onDeleteAttachment,
}: ApprovalsViewProps) {
  const interfaceMessage = useInterfaceMessages();
  const boardScrollRef = useHorizontalBoardScroll<HTMLDivElement>();
  const [requestedMode, setMode] = useState<ApprovalMode>("requests");
  const mode = canManage ? requestedMode : "requests";
  const workflowKey = JSON.stringify(workflow);
  const loadedWorkflowKey = useRef(workflowKey);
  const [nodes, setNodes, applyNodesChange] = useNodesState<ApprovalNode>(flowNodes(workflow));
  const onNodesChange = useFrameNodeChanges(applyNodesChange);
  const [edges, setEdges, onEdgesChange] = useEdgesState<ApprovalEdge>(flowEdges(workflow));
  const [selectedNodeId, setSelectedNodeId] = useState<string>("");
  const [saved, setSaved] = useState(true);
  const [saveError, setSaveError] = useState("");
  const baselineSnapshotRef = useRef<WorkflowSnapshot>(
    workflowSnapshot(nodes, edges, selectedNodeId),
  );
  const editorStateRef = useRef({ nodes, edges, selectedNodeId });
  const undoStackRef = useRef<WorkflowSnapshot[]>([]);
  const redoStackRef = useRef<WorkflowSnapshot[]>([]);
  const dragStartSnapshotRef = useRef<WorkflowSnapshot | undefined>(undefined);
  const [historyAvailability, setHistoryAvailability] = useState({
    undo: false,
    redo: false,
  });
  useEffect(() => {
    editorStateRef.current = { nodes, edges, selectedNodeId };
  }, [edges, nodes, selectedNodeId]);
  const [creatingRequest, setCreatingRequest] = useState(Boolean(createContext));
  const [requestTitle, setRequestTitle] = useState("");
  const trimmedRequestTitle = requestTitle.trim();
  const titleTooLong = Array.from(trimmedRequestTitle).length > maxPaymentTitleLength;
  const [requestAmount, setRequestAmount] = useState("");
  const [requestPurpose, setRequestPurpose] = useState("");
  const [requestDetails, setRequestDetails] = useState<PaymentFormState>(
    { ...emptyPaymentForm(currentUserId), projectId: createContext?.projectId ?? "",
      workstreamId: createContext?.workstreamId ?? "" },
  );
  const createOpen = creatingRequest && canCreateRequest && !dialogOnly;
  const draftKey = `payment-${currentUserId}`;
  const draftStatus = useRef<"untouched" | "edited" | "cleared">("untouched");
  const [draftRestored, setDraftRestored] = useState(false);
  const [draftSaveFailed, setDraftSaveFailed] = useState(false);
  const [discardDraftOpen, setDiscardDraftOpen] = useState(false);
  const canLoadDraft = canCreateRequest && !dialogOnly;
  useEffect(() => {
    if (!canLoadDraft) return;
    let active = true;
    void workspacePlatform.loadDraft(draftKey).then((raw) => {
      if (!active || draftStatus.current !== "untouched" || raw === null) return;
      const draft = readPaymentDraft(raw, currentUserId);
      if (!draft) return;
      setRequestTitle(draft.title);
      setRequestAmount(draft.amount);
      setRequestPurpose(draft.purpose);
      setRequestDetails(draft.details);
      setDraftRestored(true);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [canLoadDraft, currentUserId, draftKey]);

  useEffect(() => {
    if (!canLoadDraft || draftStatus.current !== "edited") return;
    let active = true;
    const draft: PaymentDraft = {
      title: requestTitle, amount: requestAmount, purpose: requestPurpose, details: requestDetails,
    };
    // Web storage writes synchronously inside the platform adapter. Electron
    // serializes encrypted writes so a late save cannot recreate a cleared draft.
    void workspacePlatform.saveDraft(draftKey, JSON.stringify(draft)).then((saved) => {
      if (active) setDraftSaveFailed(!saved);
    }).catch(() => { if (active) setDraftSaveFailed(true); });
    return () => { active = false; };
  }, [canLoadDraft, draftKey, requestTitle, requestAmount, requestPurpose, requestDetails]);
  const [paymentTargets, setPaymentTargets] = useState<PaymentProjectTargets>({ projects: [], workstreams: [], items: [] });
  const [paymentTargetsError, setPaymentTargetsError] = useState("");
  const [paymentTargetsLoading, setPaymentTargetsLoading] = useState(false);
  useEffect(() => { if (createContext) onCreateContextConsumed?.(); }, [createContext, onCreateContextConsumed]);
  useEffect(() => {
    if (!canCreateRequest) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setPaymentTargetsLoading(true);
      void loadPaymentProjectTargets(token).then((targets) => {
        if (active) { setPaymentTargets(targets); setPaymentTargetsError(""); }
      }).catch(() => { if (active) setPaymentTargetsError("Не удалось загрузить проекты. Повторите попытку."); })
        .finally(() => { if (active) setPaymentTargetsLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [canCreateRequest, token]);
  const [requestFiles, setRequestFiles] = useState<readonly File[]>([]);
  const [requestAdditionalFiles, setRequestAdditionalFiles] = useState<readonly File[]>([]);
  const [createError, setCreateError] = useState("");
  const [creatingBusy, setCreatingBusy] = useState(false);
  const creatingBusyRef = useRef(false);
  const [selectedRequestId, setSelectedRequestId] = useState(focusRequestId ?? "");
  const requestsById = useMemo(() => new Map(requests.map((request) => [request.id, request])), [requests]);
  const selectedRequestIdRef = useRef(selectedRequestId);
  useEffect(() => { selectedRequestIdRef.current = selectedRequestId; }, [selectedRequestId]);
  const [archiveMode, setArchiveMode] = useState<ArchiveMode | null>(null);
  const [archiveRevision, setArchiveRevision] = useState(0);
  const [requestedArchiveYear, setRequestedArchiveYear] = useState<number>();
  const [archiveYearsRetry, setArchiveYearsRetry] = useState(0);
  const [archiveYearsSnapshot, setArchiveYearsSnapshot] = useState<{ key: string; data?: PaymentArchiveYears }>();
  const archiveYearsKey = JSON.stringify([token, archiveRevision, archiveYearsRetry]);
  const annualMode = !dialogOnly && mode === "requests" && (archiveMode === "completed" || archiveMode === "cancelled")
    ? archiveMode : null;
  const showArchiveYears = annualMode !== null;
  useEffect(() => {
    if (!showArchiveYears) return;
    const controller = new AbortController();
    void loadPaymentArchiveYears(token, controller.signal).then(data => {
      if (!controller.signal.aborted) setArchiveYearsSnapshot({ key: archiveYearsKey, data });
    }).catch(() => {
      if (!controller.signal.aborted) setArchiveYearsSnapshot({ key: archiveYearsKey });
    });
    return () => controller.abort();
  }, [showArchiveYears, archiveYearsKey, token]);
  const [detailRetry, setDetailRetry] = useState(0);
  const [detailFailureKey, setDetailFailureKey] = useState<string>();
  const detailKey = JSON.stringify([selectedRequestId, token, detailRetry]);
  const [detailSnapshot, setDetailSnapshot] = useState<{ request: ApprovalRequestSummary; attachments: readonly WorkspaceAttachment[] }>();
  const selectedRequest = detailSnapshot?.request.id === selectedRequestId
    ? detailSnapshot.request : requestsById.get(selectedRequestId);
  const [detailTab, setDetailTab] = useState<ApprovalDetailTab>("overview");
  const [actionBusy, setActionBusy] = useState(false);
  const actionBusyRef = useRef(false);
  const [actionError, setActionError] = useState("");
  const [pendingRequestDelete, setPendingRequestDelete] = useState<ApprovalRequestSummary>();
  const createPanelRef = useRef<HTMLFormElement>(null);
  const detailPanelRef = useRef<HTMLElement>(null);
  const stageRibbonRef = useRef<HTMLDivElement>(null);
  const closeCreate = () => { if (!creatingBusyRef.current) setCreatingRequest(false); };
  const openDetail = (requestId: string) => { setActionError(""); setDetailSnapshot(undefined); setDetailTab("overview"); setSelectedRequestId(requestId); };
  const closeDetail = () => { setActionError(""); setSelectedRequestId(""); setDetailSnapshot(undefined); onDialogClose?.(); };
  const removeRequest = async (request: ApprovalRequestSummary) => {
    if (!canManage || actionBusyRef.current) return;
    setPendingRequestDelete(request);
  };
  const confirmRequestDelete = async () => {
    if (!canManage || actionBusyRef.current || !pendingRequestDelete) return;
    setActionBusy(true);
    actionBusyRef.current = true;
    setActionError("");
    try {
      await onDeleteRequest(pendingRequestDelete);
      closeDetail();
      setArchiveRevision((revision) => revision + 1);
      setPendingRequestDelete(undefined);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Не удалось удалить заявку");
    } finally {
      actionBusyRef.current = false;
      setActionBusy(false);
    }
  };
  useModalFocus(createPanelRef, createOpen && !discardDraftOpen, closeCreate);
  useModalFocus(detailPanelRef, selectedRequest !== undefined, closeDetail);
  const [boardFilter, setBoardFilter] = useState<ApprovalBoardFilter>("all");
  const [presentation, setPresentation] = useState<"kanban" | "list">("kanban");
  const [requestQuery, setRequestQuery] = useState("");
  const [movingRequestId, setMovingRequestId] = useState("");
  const [editingRequestId, setEditingRequestId] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editPurpose, setEditPurpose] = useState("");
  const [editDetails, setEditDetails] = useState<PaymentFormState>(
    emptyPaymentForm(currentUserId),
  );
  const [editFiles, setEditFiles] = useState<readonly File[]>([]);
  const [editAdditionalFiles, setEditAdditionalFiles] = useState<readonly File[]>([]);
  const [editError, setEditError] = useState("");
  const [editComment, setEditComment] = useState("");
  const [returnRequestId, setReturnRequestId] = useState("");
  const [returnNodeKey, setReturnNodeKey] = useState("");
  const [returnComment, setReturnComment] = useState("");
  const [decision, setDecision] = useState<{
    readonly requestId: string;
    readonly nodeKey: string;
    readonly action: "reject" | "clarify" | "delegate";
  }>();
  const [decisionComment, setDecisionComment] = useState("");
  const [delegateToUserId, setDelegateToUserId] = useState("");

  const selectedNode = useMemo(
    () => nodes.find((node) => node.id === selectedNodeId),
    [nodes, selectedNodeId],
  );
  const usedStageColors = nodes.flatMap((node) =>
    typeof node.data.stageColor === "string" ? [node.data.stageColor] : [],
  );
  const colorsUsedByOtherStages = nodes.flatMap((node) =>
    node.id !== selectedNodeId && typeof node.data.stageColor === "string"
      ? [node.data.stageColor]
      : [],
  );
  const selectedNodeReminderHours = useMemo(() => {
    const value = selectedNode?.data.reminderHoursBefore;
    if (!Array.isArray(value)) return [24, 2];
    const normalized = value.map(Number).filter((hours) => Number.isFinite(hours) && hours >= 1);
    return normalized.length ? normalized : [24, 2];
  }, [selectedNode]);
  const boardColumns = useMemo(
    () => approvalBoardColumns(workflow, requests),
    [requests, workflow],
  );
  const activeRequests = useMemo(() => requests.filter((request) => !isTerminalApproval(request)), [requests]);
  const matchingRequests = useMemo(() => {
    const query = requestQuery.trim().toLocaleLowerCase("ru-RU");
    return activeRequests.filter(request => !query || [
      request.number,
      request.title,
      request.purpose,
      request.details.projectName,
      request.details.projectCode,
    ].some(value => value.toLocaleLowerCase("ru-RU").includes(query)));
  }, [requestQuery, activeRequests]);
  const fallbackArchiveCounts = useMemo(() => {
    if (archiveCounts !== undefined) return archiveCounts;
    const matching = requests.filter(isTerminalApproval);
    return { completed: matching.filter((request) => request.status === "approved").length, cancelled: matching.filter((request) => request.status === "rejected" || request.status === "cancelled").length };
  }, [archiveCounts, requests]);
  const { counts: loadedArchiveCounts, loading: archiveCountsLoading } = useApprovalArchiveCounts(token, "payments", requestQuery, "all", fallbackArchiveCounts, archiveRevision);
  const archiveCountValues = requestQuery.trim() && archiveCountsLoading ? undefined : loadedArchiveCounts;
  const archiveYears = archiveYearsSnapshot?.key === archiveYearsKey ? archiveYearsSnapshot : undefined;
  const currentArchiveYear = archiveYears?.data?.currentYear ?? Number(paymentArchiveYearFormat.format(new Date()));
  const annualTotals = archiveYears?.data?.totals.filter(total => total.status === annualMode) ?? [];
  const archiveYearOptions = [currentArchiveYear, ...new Set(annualTotals.map(total => total.year)
    .filter(year => year < currentArchiveYear))].sort((a, b) => b - a);
  const selectedArchiveYear = requestedArchiveYear !== undefined && archiveYearOptions.includes(requestedArchiveYear)
    ? requestedArchiveYear : currentArchiveYear;
  const selectedAnnualTotals = annualTotals.filter(total => total.year === selectedArchiveYear);
  const archivePageYear = showArchiveYears ? selectedArchiveYear : undefined;
  const loadArchivePage = useCallback((offset: number, signal: AbortSignal) => loadPaymentArchive(token, {
    status: archiveMode ?? "finished", q: requestQuery.trim() || undefined, scope: "all", offset, year: archivePageYear,
  }, signal), [token, archiveMode, requestQuery, archivePageYear]);
  const filterCounts = useMemo(() => ({
    all: matchingRequests.length,
    actionable: matchingRequests.filter(request => approvalRequestNeedsAction(request, currentUserId)).length,
    running: matchingRequests.filter(request => request.status === "running").length,
    revision: matchingRequests.filter(request => request.status === "needs_revision").length,
    overdue: matchingRequests.filter(request => approvalRequestIsOverdue(request)).length,
    finished: archiveCountValues === undefined ? undefined : archiveCountValues.completed + archiveCountValues.cancelled,
  }), [currentUserId, matchingRequests, archiveCountValues]);
  const filteredRequests = useMemo(() => {
    return matchingRequests.filter((request) => {
      if (boardFilter === "actionable") {
        return approvalRequestNeedsAction(request, currentUserId);
      }
      if (boardFilter === "running") return request.status === "running";
      if (boardFilter === "revision") return request.status === "needs_revision";
      if (boardFilter === "overdue") return approvalRequestIsOverdue(request);
      if (boardFilter === "finished") {
        return ["approved", "rejected", "cancelled"].includes(request.status);
      }
      return true;
    });
  }, [boardFilter, currentUserId, matchingRequests]);
  const boardGroups = useMemo(() => {
    const lanes = new Map<string, ApprovalRequestSummary[]>();
    for (const request of filteredRequests) {
      const key = requestBoardColumn(request, boardColumns);
      const items = lanes.get(key);
      if (items) items.push(request);
      else lanes.set(key, [request]);
    }
    return lanes;
  }, [boardColumns, filteredRequests]);
  const attachmentCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const attachment of attachments) {
      if (attachment.ownerType === "approval_request") counts.set(attachment.ownerId, (counts.get(attachment.ownerId) ?? 0) + 1);
    }
    return counts;
  }, [attachments]);
  const recordsResetKey = JSON.stringify([boardFilter, requestQuery.trim().toLocaleLowerCase("ru-RU")]);
  useEffect(() => {
    if (!selectedRequestId || (!archiveMode && requestsById.has(selectedRequestId))) return;
    const controller = new AbortController();
    void loadPaymentRequestDetail(token, selectedRequestId, controller.signal).then(snapshot => {
      if (!controller.signal.aborted) setDetailSnapshot(snapshot);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setDetailFailureKey(detailKey);
        setActionError(error instanceof Error ? error.message : "Не удалось загрузить заявку");
      }
    });
    return () => controller.abort();
  }, [selectedRequestId, requestsById, token, archiveMode, detailKey]);
  const detailAttachments = useMemo(() => {
    const merged = new Map(attachments.map((attachment) => [attachment.id, attachment]));
    for (const attachment of detailSnapshot?.attachments ?? []) merged.set(attachment.id, attachment);
    return [...merged.values()];
  }, [attachments, detailSnapshot]);
  const selectedRequestAttachments = useMemo(() => detailAttachments.filter((attachment) =>
    attachment.ownerType === "approval_request" && attachment.ownerId === selectedRequestId), [detailAttachments, selectedRequestId]);
  const canEditRequest = (request: ApprovalRequestSummary) =>
    ["running", "needs_revision"].includes(request.status) && (
      isSuperadmin || request.requesterId === currentUserId
      || (request.status === "needs_revision" && request.activeStages.some((stage) => stage.canAct))
    );
  const selectedRequestColumn = selectedRequest === undefined
    ? ""
    : requestBoardColumn(selectedRequest, boardColumns);
  const selectedRequestColumnIndex = boardColumns.findIndex(
    (column) => column.key === selectedRequestColumn,
  );
  const selectedDeadline = selectedRequest === undefined
    ? undefined
    : approvalDeadlinePresentation(selectedRequest);
  useEffect(() => {
    const ribbon = stageRibbonRef.current;
    const current = ribbon?.querySelector<HTMLElement>(".current");
    if (ribbon && current) ribbon.scrollLeft = Math.max(0, current.offsetLeft - ribbon.clientWidth / 3);
  }, [detailTab, selectedRequestColumn, selectedRequestId]);
  const peopleById = useMemo(
    () => new Map(people.map((person) => [person.id, person])),
    [people],
  );
  const personLink = (id: string | undefined, children: ReactNode, className?: string) => {
    const person = id ? peopleById.get(id) : undefined;
    return <EmployeeProfileLink userId={person?.id} personName={person?.name ?? "Сотрудник"} className={className}>{children}</EmployeeProfileLink>;
  };

  const renderRequestRow = (request: ApprovalRequestSummary) => {
    const column = boardColumns.find((candidate) => candidate.key === requestBoardColumn(request, boardColumns));
    const cardStatus = approvalCardStatusPresentation(request, currentUserId);
    const responsibleName = peopleById.get(request.responsibleUserId)?.name || "Ответственный не указан";
    return <button type="button" className="process-record-row" key={request.id} onClick={() => openDetail(request.id)}>
      <span className="process-record-primary"><small>#{request.number}</small><strong translate="no">{request.title}</strong><em>{request.details.projectName || "Без проекта"}</em></span>
      <span className={`process-record-status status-${cardStatus.tone}`}><i />{cardStatus.label}</span>
      {personLink(request.responsibleUserId, <><PersonAvatar size={28} person={peopleById.get(request.responsibleUserId)} token={token} fallbackName={responsibleName} /><span><small>Ответственный</small><strong>{responsibleName}</strong></span></>, "process-record-person")}
      <span className="process-record-fact"><small>Этап</small><strong>{column?.label || "Маршрут не назначен"}</strong></span>
      <span className="process-record-fact process-record-money"><small>Сумма</small><strong>{formatMoney(request.amount, request.currency)}</strong></span>
      <span className="process-record-arrow" aria-hidden="true">→</span>
    </button>;
  };

  const captureWorkflowSnapshot = useCallback(() => {
    const current = editorStateRef.current;
    return workflowSnapshot(current.nodes, current.edges, current.selectedNodeId);
  }, []);

  const syncHistoryAvailability = useCallback(() => {
    setHistoryAvailability({
      undo: undoStackRef.current.length > 0,
      redo: redoStackRef.current.length > 0,
    });
  }, []);

  const clearWorkflowHistory = useCallback(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    syncHistoryAvailability();
  }, [syncHistoryAvailability]);

  const restoreWorkflowSnapshot = useCallback((snapshot: WorkflowSnapshot) => {
    const restoredNodes = cloneWorkflowNodes(snapshot.nodes);
    const restoredEdges = cloneWorkflowEdges(snapshot.edges);
    const restoredSelection = restoredNodes.some((node) => node.id === snapshot.selectedNodeId)
      ? snapshot.selectedNodeId
      : restoredNodes[0]?.id ?? "";
    editorStateRef.current = {
      nodes: restoredNodes,
      edges: restoredEdges,
      selectedNodeId: restoredSelection,
    };
    setNodes(restoredNodes);
    setEdges(restoredEdges);
    setSelectedNodeId(restoredSelection);
    setSaved(
      workflowSnapshotKey(snapshot)
        === workflowSnapshotKey(baselineSnapshotRef.current),
    );
    setSaveError("");
  }, [setEdges, setNodes]);

  useEffect(() => {
    if (loadedWorkflowKey.current === workflowKey) return;
    loadedWorkflowKey.current = workflowKey;
    const snapshot = workflowSnapshot(flowNodes(workflow), flowEdges(workflow), "");
    baselineSnapshotRef.current = snapshot;
    restoreWorkflowSnapshot(snapshot);
    clearWorkflowHistory();
  }, [clearWorkflowHistory, restoreWorkflowSnapshot, workflow, workflowKey]);

  const pushUndoSnapshot = useCallback((snapshot?: WorkflowSnapshot) => {
    const entry = snapshot ?? captureWorkflowSnapshot();
    const previous = undoStackRef.current.at(-1);
    if (previous === undefined || workflowSnapshotKey(previous) !== workflowSnapshotKey(entry)) {
      undoStackRef.current = [
        ...undoStackRef.current.slice(-(workflowHistoryLimit - 1)),
        entry,
      ];
    }
    redoStackRef.current = [];
    syncHistoryAvailability();
  }, [captureWorkflowSnapshot, syncHistoryAvailability]);

  const undoWorkflowChange = useCallback(() => {
    const previous = undoStackRef.current.at(-1);
    if (previous === undefined) return;
    redoStackRef.current = [
      captureWorkflowSnapshot(),
      ...redoStackRef.current,
    ].slice(0, workflowHistoryLimit);
    undoStackRef.current = undoStackRef.current.slice(0, -1);
    restoreWorkflowSnapshot(previous);
    syncHistoryAvailability();
  }, [captureWorkflowSnapshot, restoreWorkflowSnapshot, syncHistoryAvailability]);

  const redoWorkflowChange = useCallback(() => {
    const [next, ...remaining] = redoStackRef.current;
    if (next === undefined) return;
    undoStackRef.current = [
      ...undoStackRef.current.slice(-(workflowHistoryLimit - 1)),
      captureWorkflowSnapshot(),
    ];
    redoStackRef.current = remaining;
    restoreWorkflowSnapshot(next);
    syncHistoryAvailability();
  }, [captureWorkflowSnapshot, restoreWorkflowSnapshot, syncHistoryAvailability]);

  const cancelWorkflowChanges = useCallback(() => {
    restoreWorkflowSnapshot(baselineSnapshotRef.current);
    clearWorkflowHistory();
    setSaved(true);
  }, [clearWorkflowHistory, restoreWorkflowSnapshot]);

  const handleNodesChange = useCallback((changes: NodeChange<ApprovalNode>[]) => {
    const mutatesWorkflow = changes.some((change) =>
      change.type === "add"
      || change.type === "remove"
      || change.type === "replace",
    );
    if (mutatesWorkflow) {
      pushUndoSnapshot();
      setSaved(false);
    }
    onNodesChange(changes);
  }, [onNodesChange, pushUndoSnapshot]);

  const handleEdgesChange = useCallback((changes: EdgeChange<ApprovalEdge>[]) => {
    if (changes.some((change) => change.type === "add" || change.type === "remove" || change.type === "replace")) {
      pushUndoSnapshot();
      setSaved(false);
    }
    onEdgesChange(changes);
  }, [onEdgesChange, pushUndoSnapshot]);

  const connect = useCallback(
    (connection: Connection) => {
      pushUndoSnapshot();
      const source = nodes.find((node) => node.id === connection.source);
      setEdges((current) =>
        addEdge(
          {
            ...connection,
            data: {
              outcome: source?.data.kind === "parallel" ? "branch" : "approve",
              condition: {},
              sortOrder: current.filter(
                (edge) => edge.source === connection.source,
              ).length,
            },
            markerEnd: { type: MarkerType.ArrowClosed },
          },
          current,
        ),
      );
      setSaved(false);
    },
    [nodes, pushUndoSnapshot, setEdges],
  );

  const updateSelected = (data: Partial<ApprovalNodeData>) => {
    pushUndoSnapshot();
    setNodes((current) =>
      current.map((node) =>
        node.id === selectedNodeId
          ? { ...node, data: { ...node.data, ...data } as ApprovalNodeData }
          : node,
      ),
    );
    setSaved(false);
  };

  const addNode = (kind: ApprovalNodeKind) => {
    pushUndoSnapshot();
    const id = `${kind}-${nodes.length + 1}`;
    const data: ApprovalNodeData = {
      label: kindLabels[kind],
      kind,
      detail: "Настройте правило",
      stageColor: nextAvailableStageColor(usedStageColors),
    };
    setNodes((current) => [
      ...current,
      {
        id,
        type: "approvalObject",
        position: { x: 380 + current.length * 18, y: 210 + current.length * 12 },
        data,
        className: `workflow-node node-${kind}`,
      },
    ]);
    setSelectedNodeId(id);
    setSaved(false);
  };

  const removeSelected = () => {
    if (selectedNode === undefined || selectedNode.data.kind === "start") return;
    pushUndoSnapshot();
    setNodes((current) => current.filter((node) => node.id !== selectedNode.id));
    setEdges((current) =>
      current.filter(
        (edge) => edge.source !== selectedNode.id && edge.target !== selectedNode.id,
      ),
    );
    setSelectedNodeId("start");
    setSaved(false);
  };

  const save = async () => {
    const snapshotToSave = captureWorkflowSnapshot();
    if (workflow === undefined) {
      baselineSnapshotRef.current = snapshotToSave;
      clearWorkflowHistory();
      setSaved(true);
      return;
    }
    const definition: WorkflowDefinition = {
      ...workflow,
      nodes: nodes.map((node) => ({
        id: node.id,
        kind: node.data.kind,
        label: node.data.label,
        detail: node.data.detail,
        positionX: node.position.x,
        positionY: node.position.y,
        config: workflowNodeConfig(node.data),
      })),
      edges: edges.map((edge, index) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        outcome: edge.data?.outcome ?? "approve",
        label: typeof edge.label === "string" ? edge.label : null,
        condition: edge.data?.condition ?? {},
        sortOrder: edge.data?.sortOrder ?? index,
      })),
    };
    try {
      await onSaveWorkflow(definition);
      baselineSnapshotRef.current = snapshotToSave;
      setSaved(
        workflowSnapshotKey(captureWorkflowSnapshot())
          === workflowSnapshotKey(snapshotToSave),
      );
      setSaveError("");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Не удалось сохранить маршрут");
    }
  };

  const clearPaymentDraft = () => {
    // Prevent a pending restore from bringing back a discarded or submitted draft.
    draftStatus.current = "cleared";
    setRequestTitle("");
    setRequestAmount("");
    setRequestPurpose("");
    setRequestDetails(emptyPaymentForm(currentUserId));
    setRequestFiles([]);
    setRequestAdditionalFiles([]);
    setCreateError("");
    setDraftRestored(false);
    setDraftSaveFailed(false);
    void workspacePlatform.clearDraft(draftKey).catch(() => undefined);
  };

  const createRequest = async () => {
    if (creatingBusyRef.current || !createOpen) return;
    const amount = Number(requestAmount.replace(/\s/g, ""));
    if (titleTooLong) {
      setCreateError(interfaceMessage(paymentTitleLengthMessage, [maxPaymentTitleLength]));
      return;
    }
    if (!trimmedRequestTitle || !Number.isSafeInteger(amount) || amount <= 0) {
      setCreateError("Укажите название и положительную целую сумму не более 9 007 199 254 740 991");
      return;
    }
    if ((requestDetails.projectId && !paymentTargets.projects.some((project) => project.id === requestDetails.projectId))
      || (requestDetails.projectId
        && (requestDetails.workstreamId || !canPayWithoutDirection(paymentTargets, requestDetails.projectId))
        && !paymentTargets.workstreams.some((row) => row.id === requestDetails.workstreamId && row.projectId === requestDetails.projectId))
      || (!requestDetails.projectId && (requestDetails.workstreamId || requestDetails.projectItemId))
      || (requestDetails.projectItemId && !paymentTargets.items.some((row) => row.id === requestDetails.projectItemId && row.workstreamId === requestDetails.workstreamId))) {
      setCreateError("Выберите доступный проект, его направление и при необходимости работу.");
      return;
    }
    if (requestDetails.budgetArticleId && !paymentTargets.budgetArticles?.some((article) =>
      article.id === requestDetails.budgetArticleId && article.projectId === requestDetails.projectId
    )) {
      setCreateError("Выберите бюджетную статью заново или укажите «Без статьи».");
      return;
    }
    if (requestDetails.paymentPurpose === "Мероприятия" && !calendarEvents.some((event) =>
      event.id === requestDetails.calendarEventId && event.status === "scheduled"
      && ["meeting", "general"].includes(event.eventType) && event.canEdit
      && Date.parse(event.endsAt) > Date.now()
    )) {
      setCreateError("Для категории «Мероприятия» выберите встречу или мероприятие, которое ещё не завершилось.");
      return;
    }
    setCreateError(""); creatingBusyRef.current = true; setCreatingBusy(true);
    try {
      const created = await onCreateRequest(
        requestPayload(trimmedRequestTitle, amount, requestPurpose.trim(), requestDetails),
        requestFiles,
        requestAdditionalFiles,
      );
      if (created !== undefined) {
        clearPaymentDraft();
        setCreatingRequest(false);
      } else {
        setCreateError("Сервер не подтвердил создание заявки");
      }
    } catch (error) {
      setCreateError(error instanceof Error && error.message
        ? error.message
        : "Не удалось отправить заявку. Введённые данные сохранены в форме.");
    } finally {
      creatingBusyRef.current = false;
      setCreatingBusy(false);
    }
  };

  const startRevision = (request: ApprovalRequestSummary) => {
    setEditingRequestId(request.id);
    setEditTitle(request.title);
    setEditAmount(String(request.amount));
    setEditPurpose(request.purpose);
    setEditDetails(formFromDetails(request.details, request.responsibleUserId, request.calendarEventId, request.currency));
    setEditFiles([]);
    setEditAdditionalFiles([]);
    setEditError("");
    setEditComment(request.status === "needs_revision" ? "Исправлено после возврата" : "");
  };

  const saveRevision = async (request: ApprovalRequestSummary) => {
    if (actionBusyRef.current) return;
    const amount = Number(editAmount.replace(/\s/g, ""));
    if (!editTitle.trim() || !Number.isSafeInteger(amount) || amount <= 0) {
      setEditError("Укажите название и положительную целую сумму не более 9 007 199 254 740 991");
      return;
    }
    if (request.status === "running" && !editComment.trim()) {
      setEditError("Укажите причину изменения заявки");
      return;
    }
    setEditError("");
    actionBusyRef.current = true;
    setActionBusy(true);
    try {
      const saved = await onReviseRequest(
        request,
        { ...requestPayload(editTitle.trim(), amount, editPurpose.trim(), editDetails),
          changeComment: editComment.trim() },
        editFiles,
        editAdditionalFiles,
      );
      if (saved !== undefined) { setEditingRequestId(""); setDetailSnapshot((snapshot) => snapshot?.request.id === saved.id ? { ...snapshot, request: saved } : snapshot); setArchiveRevision((revision) => revision + 1); }
      else setEditError("Сервер не подтвердил исправленную версию");
    } finally {
      actionBusyRef.current = false;
      setActionBusy(false);
    }
  };

  const performAction = async (
    requestId: string,
    action: Parameters<ApprovalsViewProps["onAction"]>[1],
    options?: Parameters<ApprovalsViewProps["onAction"]>[2],
  ): Promise<boolean> => {
    if (actionBusyRef.current) return false;
    actionBusyRef.current = true;
    setActionBusy(true);
    setActionError("");
    try {
      await onAction(requestId, action, options);
      setArchiveRevision((revision) => revision + 1);
      if (selectedRequestId === requestId) {
        try { const detail = await loadPaymentRequestDetail(token, requestId); if (selectedRequestIdRef.current === requestId) setDetailSnapshot(detail); } catch { /* The action succeeded; the parent refresh still supplies the current item. */ }
      }
      return true;
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Сервер не подтвердил действие. Проверьте заявку перед повтором.");
      return false;
    } finally {
      actionBusyRef.current = false;
      setActionBusy(false);
    }
  };

  const returnForRevision = async (requestId: string) => {
    if (!returnComment.trim()) return;
    const confirmed = await performAction(requestId, "return", {
      comment: returnComment.trim(),
      nodeKey: returnNodeKey || undefined,
    });
    if (!confirmed) return;
    setReturnRequestId("");
    setReturnNodeKey("");
    setReturnComment("");
  };

  const completeDecision = async () => {
    if (decision === undefined) return;
    if (decision.action === "reject" && !decisionComment.trim()) return;
    if (decision.action === "delegate" && !delegateToUserId) return;
    const confirmed = await performAction(decision.requestId, decision.action, {
      comment: decisionComment.trim() || undefined,
      nodeKey: decision.nodeKey,
      delegateToUserId: decision.action === "delegate" ? delegateToUserId : undefined,
    });
    if (!confirmed) return;
    setDecision(undefined);
    setDecisionComment("");
    setDelegateToUserId("");
  };

  const moveRequest = async (requestId: string, columnKey: string) => {
    const request = requestsById.get(requestId);
    const plan = request && approvalAdvancePlan(request, workflow, currentUserId);
    const target = boardColumns.find(column => column.key === columnKey);
    const targetNode = workflow?.nodes?.find((node) => node.id === columnKey);
    const canManuallyMove = !!request && !!targetNode && ["approval", "correction"].includes(targetNode.kind)
      && (canManage || request.paymentApprovalRoute == null && request.activeStages.some((stage) => stage.canAct))
      && !(columnKey === "deputy_chair" && request.paymentApprovalRoute?.length === 0);
    const canAdvance = !!plan?.targetKeys.includes(columnKey);
    if (!request || (!canAdvance && !canManuallyMove) || !target) return;
    setMovingRequestId(request.id);
    try {
      const confirmed = await performAction(
        request.id,
        canManuallyMove ? "move" : plan!.action,
        { nodeKey: canManuallyMove ? columnKey : plan!.nodeKey, comment: `Переход на этап «${target.label}» выполнен с доски` },
      );
      if (!confirmed) throw new Error("Переход не подтверждён сервером");
    }
    finally { setMovingRequestId(""); }
  };

  const publish = async () => {
    if (workflow === undefined || !saved) return;
    const nextDraft = await onPublishWorkflow(workflow);
    if (nextDraft !== undefined) {
      const publishedNodes = flowNodes(nextDraft);
      const publishedEdges = flowEdges(nextDraft);
      const publishedSnapshot = workflowSnapshot(
        publishedNodes,
        publishedEdges,
        publishedNodes.some((node) => node.id === selectedNodeId)
          ? selectedNodeId
          : publishedNodes[0]?.id ?? "",
      );
      baselineSnapshotRef.current = publishedSnapshot;
      setNodes(publishedNodes);
      setEdges(publishedEdges);
      setSelectedNodeId(publishedSnapshot.selectedNodeId);
      clearWorkflowHistory();
      setSaved(true);
      setSaveError("");
    }
  };

  useEffect(() => {
    if (mode !== "designer" || !canManage) return undefined;
    const handleHistoryShortcut = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented
        || event.isComposing
        || !event.ctrlKey
        || event.altKey
        || event.metaKey
        || event.key.toLocaleLowerCase("ru-RU") !== "z"
      ) return;
      event.preventDefault();
      if (event.shiftKey) redoWorkflowChange();
      else undoWorkflowChange();
    };
    window.addEventListener("keydown", handleHistoryShortcut, true);
    return () => window.removeEventListener("keydown", handleHistoryShortcut, true);
  }, [canManage, mode, redoWorkflowChange, undoWorkflowChange]);

  return (
    <section data-dialog-only={dialogOnly || undefined} className="workspace-view workspace-queue approvals-view workflow-process-view" aria-label="Согласования">
{dialogOnly && selectedRequestId && !selectedRequest ? <DecisionStatus loading={Boolean(token) && detailFailureKey !== detailKey}
  onClose={closeDetail} onRetry={async () => { setActionError(""); setDetailRetry(value => value + 1); }} /> : null}
{!dialogOnly && <>
      <WorkspaceSectionHeader motif="payments" className="section-toolbar approvals-toolbar workflow-hero-header">
        <div>
          <span className="view-kicker">Финансовый маршрут · Рабочая очередь</span>
          <h1>{mode === "requests" ? "Заявки на оплату" : "Маршрут согласования"}</h1>
          <p>
            {mode === "requests"
              ? "Рабочая очередь по стадиям — от запуска до оплаты"
              : "Настройка логики процесса без изменения кода"}
          </p>
        </div>
        <div className="toolbar-actions">
          <div className="approvals-tabs">
            <SlidingSegmented className="approval-mode-switch" role="group" aria-label="Разделы согласований">
              <button
                type="button"
                aria-pressed={mode === "requests"}
                aria-label="Текущие заявки"
                className={mode === "requests" ? "active" : ""}
                onClick={() => setMode("requests")}
              >
                <span className="approval-mode-label">Текущие заявки</span><span className="approval-mode-mobile-label" aria-hidden="true">Заявки</span>
              </button>
              {canManage ? (
                <button
                  type="button"
                  aria-pressed={mode === "designer"}
                  aria-label="Конструктор маршрутов"
                  className={mode === "designer" ? "active" : ""}
                  onClick={() => setMode("designer")}
                >
                  <span className="approval-mode-label">Конструктор маршрутов</span><span className="approval-mode-mobile-label" aria-hidden="true">Маршруты</span>
                </button>
              ) : null}
            </SlidingSegmented>
          </div>

      {mode === "requests" ? (
            <Button
              className="ws-section-header-primary"
              appearance="primary"
              icon={<Add24Regular />}
              disabled={!canCreateRequest}
              onClick={() => {
                setCreateError("");
                setCreatingRequest(true);
              }}
            >
              Новая заявка
            </Button>
          ) : (
            <>
              <Badge appearance="tint" color={saveError ? "danger" : saved ? "success" : "warning"}>
                {saveError || (saved ? "Черновик сохранён" : "Есть изменения")}
              </Badge>
              <div className="workflow-history-actions" role="group" aria-label="История изменений маршрута">
                <Tooltip content="Назад · Ctrl+Z" relationship="label">
                  <Button
                    appearance="subtle"
                    icon={<ArrowUndo24Regular />}
                    aria-label="Назад (Ctrl+Z)"
                    disabled={!canManage || !historyAvailability.undo}
                    onClick={undoWorkflowChange}
                  />
                </Tooltip>
                <Tooltip content="Вперёд · Ctrl+Shift+Z" relationship="label">
                  <Button
                    appearance="subtle"
                    icon={<ArrowRedo24Regular />}
                    aria-label="Вперёд (Ctrl+Shift+Z)"
                    disabled={!canManage || !historyAvailability.redo}
                    onClick={redoWorkflowChange}
                  />
                </Tooltip>
              </div>
              <Button
                appearance="subtle"
                aria-label="Отменить все изменения маршрута"
                disabled={!canManage || saved}
                onClick={cancelWorkflowChanges}
              >
                Отменить
              </Button>
              <Button
                appearance="primary"
                icon={<Save24Regular />}
                disabled={!canManage}
                onClick={() => void save()}
              >
                Сохранить
              </Button>
              <Button
                appearance="secondary"
                disabled={!canManage || !saved || workflow?.status !== "draft"}
                onClick={() => void publish()}
              >
                {interfaceMessage("Опубликовать v{0}", [workflow?.version ?? "—"])}
              </Button>
            </>
          )}
        </div>
      </WorkspaceSectionHeader>
      </>}

      {mode === "requests" ? (
        <div className="approval-workspace">
{!dialogOnly && <>
          <div className="approval-view-toolbar ws2-process-toolbar workspace-queue-toolbar">
            <div className="workspace-queue-controls">
            <SlidingSegmented className="ws2-segmented" role="group" aria-label="Вид заявок">
              <button type="button" className={!archiveMode && presentation === "kanban" ? "active" : ""} aria-pressed={!archiveMode && presentation === "kanban"} onClick={() => { setArchiveMode(null); setPresentation("kanban"); }}>Канбан</button>
              <button type="button" className={!archiveMode && presentation === "list" ? "active" : ""} aria-pressed={!archiveMode && presentation === "list"} onClick={() => { setArchiveMode(null); setPresentation("list"); }}>Список</button>
            </SlidingSegmented>
            <div className="approval-filter-row">
            <SlidingSegmented className="ws2-segmented workspace-queue-filters workspace-segmented" role="group" aria-label="Фильтр заявок">
              {([
                ["all", "Все", filterCounts.all],
                ["actionable", "Нужно моё решение", filterCounts.actionable],
                ["running", "В работе", filterCounts.running],
                ["revision", "Доработка", filterCounts.revision],
                ["overdue", "Просрочено", filterCounts.overdue],
                ["finished", "Завершённые", filterCounts.finished],
              ] as const).map(([filter, label, count]) => (
                <button
                  key={filter}
                  type="button"
                  className={(filter === "finished" ? archiveMode === "finished" : !archiveMode && boardFilter === filter) ? "active" : ""}
                  aria-label={label}
                  aria-pressed={filter === "finished" ? archiveMode === "finished" : !archiveMode && boardFilter === filter}
                  onClick={() => { if (filter === "finished") setArchiveMode("finished"); else { setArchiveMode(null); setBoardFilter(filter); } }}
                >
                  {label}<span className="approval-filter-count workspace-segmented-count" aria-hidden="true">{count ?? (archiveCountsLoading ? "…" : "—")}</span>
                </button>
              ))}
            </SlidingSegmented>
            {showArchiveYears && <div className="approval-year-summary">
              <WorkspaceSelect aria-label="Год архива" value={selectedArchiveYear}
                disabled={archiveYearOptions.length < 2} onChange={event => setRequestedArchiveYear(Number(event.target.value))}>
                {archiveYearOptions.map(year => <option key={year} value={year}>{year}</option>)}
              </WorkspaceSelect>
              {archiveYears && !archiveYears.data ? (
                <Button size="small" onClick={() => setArchiveYearsRetry(revision => revision + 1)}>Повторить загрузку суммы</Button>
              ) : <div className="approval-year-amount" aria-live="polite">
                <span>{annualMode === "completed" ? "Сумма выполненных" : "Экономия по отменённым"}</span>
                {!archiveYears ? <strong aria-label="Сумма загружается">…</strong> : selectedAnnualTotals.length
                  ? selectedAnnualTotals.map(total => <strong key={total.currency}>{formatMoney(BigInt(total.amount), total.currency)}</strong>)
                  : <strong>0</strong>}
              </div>}
            </div>}
            </div>
            <div className="approval-archive-actions" role="group" aria-label="Архив заявок">
              {([ ["completed", "Выполненные"], ["cancelled", "Отменённые"] ] as const).map(([archive, label]) => <button type="button" key={archive} className={archiveMode === archive ? "active" : ""} aria-pressed={archiveMode === archive} onClick={() => { if (archiveMode !== archive) setRequestedArchiveYear(undefined); setArchiveMode(archive); }}>{label}<span className="approval-filter-count" aria-hidden="true">{archiveCountValues?.[archive] ?? (archiveCountsLoading ? "…" : "—")}</span></button>)}
            </div>
            </div>
            <Input contentBefore={<Search20Regular />} className="approval-search" aria-label="Поиск заявок" placeholder="Номер, название или проект" value={requestQuery} onChange={(_event, data) => setRequestQuery(data.value)} />
          </div>
          {actionError && !selectedRequest ? (
            <WorkspaceNotice tone="error" className="approval-board-notice approval-action-error" role="alert" actions={<><button type="button" onClick={() => setActionError("")} aria-label="Скрыть ошибку перехода">×</button></>}>
              <span>{interfaceMessage("Переход не подтверждён. {0} Проверьте состояние заявки перед повтором.", [actionError])}</span>
            </WorkspaceNotice>
          ) : null}
          {!canCreateRequest ? (
            <WorkspaceNotice tone="warning" className="request-create-policy">Ваша должность не может создавать заявки на оплату</WorkspaceNotice>
          ) : null}

          {archiveMode ? <WindowedArchiveList<ApprovalRequestSummary>
            ariaLabel="Архив заявок"
            resetKey={`${archiveMode}:${archivePageYear ?? ""}:${requestQuery}:${archiveRevision}`}
            loadPage={loadArchivePage}
            getKey={(request) => request.id}
            renderItem={renderRequestRow}
            emptyTitle="Заявки не найдены"
          /> : presentation === "kanban" ? <SpatialBoard interactionMode="payment" canDrop={(id, target) => {
            const request = requestsById.get(id);
            if (!request || target === requestBoardColumn(request, boardColumns)) return false;
            const plan = approvalAdvancePlan(request, workflow, currentUserId);
            const canAdvance = plan?.targetKeys.includes(target) ?? false;
            const node = workflow?.nodes?.find((item) => item.id === target);
            const canManuallyMove = !!node && ["approval", "correction"].includes(node.kind)
              && (canManage || request.paymentApprovalRoute == null && request.activeStages.some((stage) => stage.canAct))
              && !(target === "deputy_chair" && request.paymentApprovalRoute?.length === 0);
            return canAdvance || canManuallyMove;
          }} onMove={moveRequest}>
          <div ref={boardScrollRef} className="approval-kanban" role="region" tabIndex={0} aria-label="Доска заявок по стадиям">
            {boardColumns.filter(column => column.kind !== "end").map((column) => {
              const columnRequests = boardGroups.get(column.key) ?? [];
              const palette = approvalStagePalette(column);
              const totals = approvalColumnTotals(columnRequests);
              return (
                <SpatialLane id={column.key}
                  key={column.key}
                  data-stage-key={column.key}
                  className={`approval-column column-${column.kind}`}
                  style={{ "--approval-stage-color": palette.background, "--approval-stage-ink": palette.foreground } as CSSProperties}
                  aria-label={interfaceMessage("{0}: {1} заявок", [column.label, columnRequests.length])}
                >
                  <header>
                    <strong title={column.label}>{column.label}</strong>
                    <AnimatedInteger className="approval-column-count" label={interfaceMessage("{0} заявок", [columnRequests.length])} value={columnRequests.length} />
                  </header>
                  <div className="approval-column-total" aria-label={interfaceMessage("Сумма в колонке «{0}»", [column.label])} title="Сумма заявок, показанных в этой колонке с текущими фильтрами. Разные валюты считаются отдельно.">
                    <span>Сумма в колонке</span>
                    {totals.map((total) => <AnimatedAmount key={total.currency} currency={total.currency} minorUnits={total.minorUnits} />)}
                  </div>
                  <ProgressiveRecordList items={columnRequests} boardLane={column.key} resetKey={recordsResetKey}
                    className="approval-column-stack" focusSelector=".approval-card-open"
                    empty={<div className="approval-column-empty">Нет заявок</div>}>
                    {(request) => {
                      const plan = approvalAdvancePlan(request, workflow, currentUserId);
                      const deadline = approvalDeadlinePresentation(request);
                      const cardStatus = approvalCardStatusPresentation(request, currentUserId);
                      const responsibleName = peopleById.get(request.responsibleUserId)?.name
                        || "Ответственный не указан";
                      const canRevise = canEditRequest(request);
                      const requestAttachments = attachmentCounts.get(request.id) ?? 0;
                      return (
                        <SpatialCard id={request.id} lane={column.key} label={request.title} disabled={(!plan && !canManage && !request.activeStages.some((stage) => stage.canAct)) || movingRequestId === request.id}
                          key={request.id}
                          className={`approval-board-card${request.routeVariant === "subsidy" ? " subsidy-route" : ""}${plan || canManage || request.activeStages.some((stage) => stage.canAct) ? " movable" : ""}${movingRequestId === request.id ? " moving" : ""}${selectedRequestId === request.id ? " selected" : ""}`}
                        >
                          <button
                            type="button"
                            className="approval-card-open"
                            aria-label={interfaceMessage("Открыть заявку №{0}: {1}", [request.number, request.title])}
                            onClick={() => openDetail(request.id)}
                          >
                            <span className="approval-card-quick-action" aria-hidden="true">
                              <Open16Regular /> Открыть
                            </span>
                            <strong translate="no" className="approval-card-title">{request.title}</strong>
                            <span className="approval-card-amount">{formatMoney(request.amount, request.currency)}</span>
                            <span className="approval-card-statusline">
                              <span className={`approval-card-status status-${cardStatus.tone}`}>
                                <i aria-hidden="true" />
                                {cardStatus.label}
                              </span>
                              {request.details.requestPriority === "urgent" ? (
                                <em className="approval-card-priority">Срочно</em>
                              ) : null}
                            </span>
                            <span className="approval-card-peopleline">
                              {personLink(request.responsibleUserId, <>
                                <PersonAvatar size={24} person={peopleById.get(request.responsibleUserId)} token={token} fallbackName={responsibleName} />
                                <span>{responsibleName}</span>
                              </>, "approval-card-owner")}
                              {request.details.deadline && cardStatus.tone !== "overdue" ? (
                                <span
                                  className={`approval-card-deadline deadline-${deadline.tone}`}
                                  title={interfaceMessage("Срок: {0}", [formatDateTime(request.details.deadline)])}
                                >
                                  <Clock16Regular /> {deadline.label}
                                </span>
                              ) : null}
                            </span>
                            <span className="approval-card-context">
                              <span className="approval-card-project" title={request.details.projectName || "Без проекта"}>
                                {request.details.projectName || "Без проекта"}
                                {request.details.projectCode ? ` · ${request.details.projectCode}` : ""}
                              </span>
                              <span className="approval-card-attachments" title={interfaceMessage("{0} вложений", [requestAttachments])}>
                                <Attach16Regular /> {requestAttachments}
                              </span>
                            </span>
                            {request.routeVariant === "subsidy" ? <span className="approval-card-route-note">Субсидия · первый заместитель председателя</span> : null}
                            <span className="approval-card-meta">
                              <span>#{request.number}</span>
                              <span>{interfaceMessage("Версия {0}{1}", [request.revision, request.sourceTaskId ? " · создана из задачи" : ""])}</span>
                            </span>
                          </button>
                          {request.activeStages.length > 1 ? (
                            <span className="approval-parallel-note">{interfaceMessage("Параллельно ещё {0}", [request.activeStages.length - 1])}</span>
                          ) : null}
                          {request.status === "needs_revision" && latestReturnComment(request) ? (
                            <span className="approval-return-note">{latestReturnComment(request)}</span>
                          ) : null}
                          {plan || canRevise ? <footer>
                            {plan ? (
                              <ApprovalMoveHint text={interfaceMessage("Перетащите → {0}", [plan.targetKeys.map((targetKey) =>
                                  boardColumns.find((candidate) => candidate.key === targetKey)?.label,
                                ).filter(Boolean).join(" / ")])} />
                            ) : (
                              <span className="approval-card-footer-context">Откройте для исправления</span>
                            )}
                            {canRevise ? (
                              <Button
                                size="small"
                                appearance="subtle"
                                onClick={() => {
                                  openDetail(request.id);
                                  startRevision(request);
                                }}
                              >
                                Исправить заявку
                              </Button>
                            ) : null}
                          </footer> : null}
                        </SpatialCard>
                      );
                    }}
                  </ProgressiveRecordList>
                </SpatialLane>
              );
            })}
            {filteredRequests.length === 0 ? (
              <div className="approval-board-empty">
                <Money24Regular />
                <strong>{requests.length === 0 ? "Заявок пока нет" : "По фильтру ничего не найдено"}</strong>
                <span>{requests.length === 0 ? "Создайте первую заявку — маршрут назначит следующий этап автоматически." : "Измените поиск или фильтр."}</span>
              </div>
            ) : null}
          </div>
          </SpatialBoard> : (
            <ProgressiveRecordList items={filteredRequests} resetKey={recordsResetKey} focusSelector=".process-record-row"
              className="process-record-list approval-record-list" aria-label="Список заявок"
              empty={<div className="process-record-empty"><Money24Regular /><strong>{requests.length ? "Заявки не найдены" : "Заявок пока нет"}</strong><span>{requests.length ? "Измените поиск или фильтр." : "Создайте первую заявку — она появится здесь и на доске."}</span></div>}>
              {renderRequestRow}
            </ProgressiveRecordList>
          )}


</>}
          <AnimatePresence>{createOpen ? (
            <div className="approval-overlay record-composer-backdrop">
              <form ref={createPanelRef} noValidate tabIndex={-1} className="approval-create-panel record-composer" role="dialog" aria-modal="true" aria-labelledby="approval-create-title" aria-busy={creatingBusy} onSubmit={(event) => { event.preventDefault(); void createRequest(); }}>
                <RecordComposer title="Подготовить оплату" titleId="approval-create-title" eyebrow="Заявки на оплату" busy={creatingBusy} error={createError} submitLabel="Отправить по маршруту" onClose={closeCreate}
                  hint="Поля сохраняются как черновик. Заявка уйдёт на согласование после отправки."
                  stages={<div className="record-stages" tabIndex={0} role="region" aria-label="Стадии процесса оплаты">{boardColumns.map((column) => {
                    const subsidy = isSubsidyProjectSelection(requestDetails.projectId, paymentTargets);
                    const deputies = paymentTargets.projects.find((project) => project.id === requestDetails.projectId)?.paymentApproverUserIds;
                    if (column.key === "deputy_chair" && deputies?.length === 0) return null;
                    return <span key={column.key} style={{ "--record-stage-color": subsidy && column.key === "deputy_chair" ? "#b78a53" : approvalStagePalette(column).background } as CSSProperties}>
                      {column.key === "deputy_chair" && deputies ? deputies.map((id) => people.find((person) => person.id === id)?.name ?? "Выбранный заместитель").join(" → ") : subsidy && column.key === "deputy_chair" ? "Утверждение первым заместителем председателя" : column.label}
                    </span>;
                  })}</div>}
                  aside={<>
                    <RecordSummary title="Сводка заявки"><div className="record-summary-title">{requestTitle.trim() || "Новая заявка"}</div>
                      <strong className="record-summary-amount">{requestAmount.trim() && Number.isFinite(Number(requestAmount.replace(/\s/g, ""))) && Number(requestAmount.replace(/\s/g, "")) > 0 ? `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(Number(requestAmount.replace(/\s/g, "")))} ${requestDetails.currency}` : "Укажите сумму"}</strong>
                      <dl className="record-summary-facts"><div><dt>Проект</dt><dd>{requestDetails.projectName || "Не указан"}</dd></div><div><dt>Ответственный</dt><dd>{personLink(requestDetails.responsibleUserId, people.find((person) => person.id === requestDetails.responsibleUserId)?.name || "Не указан")}</dd></div><div><dt>Документы</dt><dd>{requestFiles.length + requestAdditionalFiles.length}</dd></div><div><dt>Приоритет</dt><dd>{requestDetails.requestPriority === "urgent" ? "Срочная" : "Обычная"}</dd></div></dl>
                    </RecordSummary>
                    <section className="record-summary-card record-summary-note"><h3>Запуск согласования</h3><p>Проверьте реквизиты и приложите документы. Кнопка «Отправить по маршруту» создаст заявку и запустит действующий процесс согласования.</p><p>Условия и ответственных определяет маршрут. История появится после отправки.</p></section>
                  </>}>
                  {draftRestored ? <WorkspaceNotice tone="info">Восстановлен черновик заявки. Проверьте данные и добавьте документы заново.</WorkspaceNotice> : null}
                  {draftSaveFailed ? <WorkspaceNotice tone="warning">Не удалось сохранить черновик. Оставьте форму открытой, чтобы сохранить введённые данные до отправки.</WorkspaceNotice> : null}
                  {paymentTargetsLoading ? <LoadingSkeleton layout="form" rows={2} label="Загружаем проекты и направления…" /> : null}
                  {paymentTargetsError ? <WorkspaceNotice tone="error" role="alert" actions={<><Button type="button" disabled={paymentTargetsLoading} onClick={() => {
                    setPaymentTargetsLoading(true);
                    void loadPaymentProjectTargets(token).then((targets) => { setPaymentTargets(targets); setPaymentTargetsError(""); })
                      .catch(() => setPaymentTargetsError("Не удалось загрузить проекты. Повторите попытку."))
                      .finally(() => setPaymentTargetsLoading(false));
                  }}>Повторить</Button></>}>{paymentTargetsError} </WorkspaceNotice> : null}
                  <PaymentFields form={requestDetails} targets={paymentTargets} calendarEvents={calendarEvents} people={people} departments={departments} onChange={(details) => { draftStatus.current = "edited"; setRequestDetails(details); }}
                    leadSection={<section className="payment-form-section payment-form-lead">
                      <header>
                        <span>01</span>
                        <div>
                          <strong>Что оплачиваем</strong>
                          <small>Название и сумма обязательны для запуска маршрута</small>
                        </div>
                      </header>
                      <div className="payment-field-grid">
                        <label>
                          Название заявки <b>обязательно</b>
                          <Input
                            aria-label="Название заявки"
                            aria-describedby="approval-create-title-hint"
                            aria-invalid={titleTooLong || Boolean(createError && !trimmedRequestTitle)}
                            placeholder="Например, оплата услуг подрядчика"
                            value={requestTitle}
                            onChange={(_event, data) => {
                              draftStatus.current = "edited";
                              setRequestTitle(data.value);
                              setCreateError("");
                            }}
                          />
                          <small id="approval-create-title-hint">{interfaceMessage("До {0} символов. Подробности можно указать в комментарии.", [maxPaymentTitleLength])}</small>
                        </label>
                        <label>
                          {interfaceMessage("Сумма в {0} ", [requestDetails.currency])}<b>обязательно</b>
                          <Input
                            aria-label="Сумма заявки"
                            aria-invalid={Boolean(createError && Number(requestAmount.replace(/\s/g, "")) <= 0)}
                            inputMode="numeric"
                            placeholder="0"
                            value={requestAmount}
                            onChange={(_event, data) => { draftStatus.current = "edited"; setRequestAmount(data.value); }}
                          />
                        </label>
                        <label className="payment-field-wide">
                          Назначение платежа
                          <Textarea
                            aria-label="Назначение платежа"
                            placeholder="Кому, за что и почему платим"
                            value={requestPurpose}
                            onChange={(_event, data) => { draftStatus.current = "edited"; setRequestPurpose(data.value); }}
                          />
                        </label>
                      </div>
                    </section>} />
                  <section className="payment-form-section approval-documents-section">
                    <header>
                      <span>04</span>
                      <div>
                        <strong>Документы</strong>
                        <small>Основные файлы фиксируются в версии заявки, дополнительные остаются отдельно</small>
                      </div>
                    </header>
                    <PendingFilePicker files={requestFiles} onChange={setRequestFiles} label="Основные документы" />
                    <PendingFilePicker files={requestAdditionalFiles} onChange={setRequestAdditionalFiles} label="Дополнительные документы" />
                    <Button type="button" appearance="subtle" onClick={() => setDiscardDraftOpen(true)}>Очистить черновик</Button>
                  </section>
                </RecordComposer>
              </form>
              <SurfaceExit panel=".approval-create-panel" />
            </div>
          ) : null}</AnimatePresence>

          <AnimatePresence>{selectedRequest ? (
            <div
              className="approval-overlay approval-detail-overlay"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) closeDetail();
              }}
            >
              <article ref={detailPanelRef} tabIndex={-1} className="approval-detail-panel" role="dialog" aria-modal="true" aria-labelledby="approval-detail-title">
                <header className="approval-detail-header">
                  <div>
                    <span>{interfaceMessage("{0}Заявка №{1} · v{2}", [selectedRequest.details.projectCode ? `${selectedRequest.details.projectCode} · ` : "", selectedRequest.number, selectedRequest.revision])}</span>
                    <h2 id="approval-detail-title">{selectedRequest.title}</h2>
                  </div>
                  <button className="approval-detail-close" type="button" aria-label="Закрыть карточку заявки" onClick={closeDetail}>×</button>
                  <div className="approval-detail-actions">
                    <Badge
                      appearance="tint"
                      color={selectedRequest.status === "approved" ? "success" : selectedRequest.status === "rejected" ? "danger" : selectedRequest.status === "needs_revision" ? "warning" : "brand"}
                    >
                      {selectedRequest.statusLabel}
                    </Badge>
                    {canEditRequest(selectedRequest) && editingRequestId !== selectedRequest.id ? (
                      <Button
                        size="small"
                        appearance="subtle"
                        icon={<CircleEdit24Regular />}
                        disabled={actionBusy}
                        onClick={() => startRevision(selectedRequest)}
                      >
                        Исправить заявку
                      </Button>
                    ) : null}
                    {canManage ? (
                      <Button
                        className="approval-delete-button"
                        size="small"
                        appearance="subtle"
                        icon={<Delete24Regular />}
                        aria-label="Удалить заявку"
                        disabled={actionBusy}
                        onClick={() => void removeRequest(selectedRequest)}
                      >
                        Удалить
                      </Button>
                    ) : null}
                  </div>
                </header>

                <SlidingSegmented as="nav" className="approval-detail-tabs" aria-label="Разделы заявки">
                  {([
                    ["overview", "Обзор"],
                    ["route", "Маршрут"],
                    ["files", "Файлы"],
                    ["activity", "Активность"],
                  ] as const).map(([tab, label]) => (
                    <button key={tab} type="button" className={detailTab === tab ? "active" : ""}
                      aria-pressed={detailTab === tab} onClick={() => setDetailTab(tab)}>{label}</button>
                  ))}
                </SlidingSegmented>

                {detailTab === "route" ? <div ref={stageRibbonRef} className="approval-stage-ribbon detail-route" role="region" tabIndex={0} aria-label="Стадии заявки">
                  {boardColumns.map((column, index) => column.key === "deputy_chair" && selectedRequest.paymentApprovalRoute?.length === 0 ? null : (
                    <span
                      key={column.key}
                      className={
                        column.key === selectedRequestColumn
                          ? "current"
                          : selectedRequest.status === "approved" || (selectedRequestColumnIndex >= 0 && index < selectedRequestColumnIndex)
                            ? "passed"
                            : ""
                      }
                    >
                      {column.key === "deputy_chair" && selectedRequest.paymentApprovalRoute
                        ? selectedRequest.paymentApprovalRoute.map((actor) => actor.name).join(" → ")
                        : selectedRequest.routeVariant === "subsidy" && column.key === "deputy_chair" ? "Утверждение первым заместителем председателя" : column.label}
                    </span>
                  ))}
                </div> : null}

                <div className={`approval-detail-content tab-${detailTab}`} role="region" tabIndex={0} aria-label="Содержимое карточки заявки">
                  <section className="approval-detail-facts" role="region" tabIndex={0} aria-label="Сведения о заявке">
                    <div className="approval-amount-block detail-overview">
                      <span>К перечислению</span>
                      <strong>{formatMoney(selectedRequest.amount, selectedRequest.currency)}</strong>
                      <small>{selectedRequest.details.requestPriority === "urgent" ? "Срочный платёж" : "Обычный приоритет"}</small>
                    </div>
                    <dl className="approval-key-facts detail-overview">
                      <div><dt>Текущий этап</dt><dd>{selectedRequest.stageLabel}</dd></div>
                      <div><dt>Ответственный</dt><dd>{personLink(selectedRequest.responsibleUserId, <><PersonAvatar person={peopleById.get(selectedRequest.responsibleUserId)} token={token} size={28} /><span>{peopleById.get(selectedRequest.responsibleUserId)?.name ?? "Сотрудник"}</span></>, "approval-detail-person")}</dd></div>
                      <div><dt>Срок</dt><dd>{selectedDeadline?.label ?? "Без срока"}</dd></div>
                    </dl>
                    {selectedRequest.status === "needs_revision" && latestReturnComment(selectedRequest) ? (
                      <div className="approval-detail-return detail-overview">
                        <strong>Что нужно исправить</strong>
                        <span>{latestReturnComment(selectedRequest)}</span>
                      </div>
                    ) : null}
                    <section className={`approval-deadline-control detail-route deadline-${selectedDeadline?.tone ?? "neutral"}`}>
                      <header>
                        <div><span>Контроль срока</span><strong>{selectedDeadline?.label ?? "Без срока"}</strong></div>
                        <small>{selectedDeadline?.detail}</small>
                      </header>
                      {selectedRequest.details.deadline ? (
                        <dl>
                          <div><dt>Срок</dt><dd>{formatDateTime(selectedRequest.details.deadline)}</dd></div>
                          <div><dt>Следующее событие</dt><dd>{formatDateTime(selectedRequest.deadlineControl?.nextEventAt)}</dd></div>
                          <div><dt>Эскалация</dt><dd>{formatDateTime(selectedRequest.deadlineControl?.escalationAt)}</dd></div>
                          <div><dt>Правило</dt><dd>{interfaceMessage("за {0} ч.; эскалация через {1} ч.", [(selectedRequest.deadlineControl?.reminderHoursBefore ?? [24, 2]).join(" и "), selectedRequest.deadlineControl?.escalationAfterHours ?? 4])}</dd></div>
                        </dl>
                      ) : <p>Укажите срок в заявке, чтобы включить напоминания и эскалацию.</p>}
                    </section>
                    <section className="approval-fact-section detail-overview">
                      <h3>Информация по заявке</h3>
                      <dl>
                        <div><dt>Назначение</dt><dd>{selectedRequest.purpose || "Не указано"}</dd></div>
                        <div><dt>Проект</dt><dd>{selectedRequest.details.projectName || "Не указан"}</dd></div>
                        <div><dt>Код проекта</dt><dd>{selectedRequest.details.projectCode || "Не указан"}</dd></div>
                        {selectedRequest.details.workstreamId ? <div><dt>Направление</dt><dd>{paymentTargets.workstreams.find((row) => row.id === selectedRequest.details.workstreamId)?.title || "Связанное направление"}</dd></div> : null}
                        {selectedRequest.details.projectItemId ? <div><dt>Задача или мероприятие</dt><dd>{paymentTargets.items.find((row) => row.id === selectedRequest.details.projectItemId)?.title || "Связанная работа"}</dd></div> : null}
                        {selectedRequest.details.budgetArticleId ? <div><dt>Бюджетная статья</dt><dd>{selectedRequest.details.budgetArticleTitle || paymentTargets.budgetArticles?.find((row) => row.id === selectedRequest.details.budgetArticleId)?.title || "Связанная статья"}</dd></div> : null}
                        <div><dt>Категория</dt><dd>{selectedRequest.details.paymentPurpose || "Не выбрана"}</dd></div>
                        {selectedRequest.calendarEventId ? <div><dt>Событие календаря</dt><dd>{calendarEvents.find((event) => event.id === selectedRequest.calendarEventId)?.title ?? "Связанное событие"}</dd></div> : null}
                        <div><dt>Со счёта</dt><dd>{selectedRequest.details.sourceAccount || "Не указан"}</dd></div>
                        <div><dt>На счёт</dt><dd>{selectedRequest.details.destinationAccount || "Не указан"}</dd></div>
                        <div><dt>Срок оплаты</dt><dd>{formatDateTime(selectedRequest.details.deadline)}</dd></div>
                        <div><dt>Комментарий</dt><dd>{selectedRequest.details.comment || "Нет комментария"}</dd></div>
                      </dl>
                    </section>
                    <section className="approval-fact-section detail-overview approval-people-summary">
                      <h3>Ответственные</h3>
                      <dl>
                        <div><dt>Инициатор</dt><dd>{personLink(selectedRequest.requesterId, <><PersonAvatar person={peopleById.get(selectedRequest.requesterId)} token={token} size={32} /><span>{peopleById.get(selectedRequest.requesterId)?.name ?? "Сотрудник"}</span></>, "approval-detail-person")}</dd></div>
                        <div><dt>Ответственный</dt><dd>{personLink(selectedRequest.responsibleUserId, <><PersonAvatar person={peopleById.get(selectedRequest.responsibleUserId)} token={token} size={32} /><span>{peopleById.get(selectedRequest.responsibleUserId)?.name ?? "Сотрудник"}</span></>, "approval-detail-person")}</dd></div>
                        <div><dt>Текущий этап</dt><dd>{selectedRequest.stageLabel}</dd></div>
                        <div><dt>Создана</dt><dd>{formatDateTime(selectedRequest.createdAt)}</dd></div>
                      </dl>
                    </section>
                    <section className="approval-fact-section approval-detail-files detail-files">
                      <AttachmentPanel
                        title="Основные документы"
                        attachments={selectedRequestAttachments.filter((attachment) =>
                          ["primary", "general"].includes(attachment.documentRole),
                        )}
                        canUpload={canEditRequest(selectedRequest)}
                        onUpload={(files) => onUploadAttachments(selectedRequest, files, "primary")}
                        onDownload={(attachment) => onDownloadAttachment(attachment, selectedRequestAttachments)}
                        canDelete={() => canEditRequest(selectedRequest)}
                        onDelete={onDeleteAttachment}
                      />
                      <AttachmentPanel
                        title="Дополнительные документы"
                        attachments={selectedRequestAttachments.filter((attachment) =>
                          attachment.documentRole === "additional",
                        )}
                        canUpload={canEditRequest(selectedRequest)}
                        onUpload={(files) => onUploadAttachments(selectedRequest, files, "additional")}
                        onDownload={(attachment) => onDownloadAttachment(attachment, selectedRequestAttachments)}
                        canDelete={() => canEditRequest(selectedRequest)}
                        onDelete={onDeleteAttachment}
                      />
                    </section>
                  </section>

                  <aside className="approval-detail-process" tabIndex={0} aria-label="Ход согласования и действия">
                    {actionError ? <WorkspaceNotice tone="error" className="approval-action-error" role="alert">{interfaceMessage("Не удалось выполнить действие: {0}. Проверьте состояние заявки перед повтором.", [actionError])}</WorkspaceNotice> : null}
                    {selectedRequest.status === "running" && selectedRequest.activeStages.some((stage) => stage.canAct) ? (
                      <section className="approval-decision-block detail-overview">
                        <span>Нужно ваше решение</span>
                        {selectedRequest.activeStages.filter((stage) => stage.canAct).map((stage) => (
                          <div key={stage.key}>
                            <strong>{stage.label}</strong>
                            <div>
                              <Button className="approval-decision-action action-approve" appearance="primary" disabled={actionBusy} onClick={() => void performAction(selectedRequest.id, "approve", { nodeKey: stage.key })}>Согласовать</Button>
                              <Button className="approval-decision-action action-return" appearance="subtle" disabled={actionBusy} onClick={() => { setReturnRequestId(selectedRequest.id); setReturnNodeKey(stage.key); }}>Вернуть</Button>
                              <Button className="approval-decision-action action-reject" appearance="subtle" disabled={actionBusy} onClick={() => setDecision({ requestId: selectedRequest.id, nodeKey: stage.key, action: "reject" })}>Отклонить</Button>
                              <Button className="approval-decision-action action-clarify" appearance="subtle" disabled={actionBusy} onClick={() => setDecision({ requestId: selectedRequest.id, nodeKey: stage.key, action: "clarify" })}>Уточнить</Button>
                              {stage.key !== "deputy_chair" || selectedRequest.routeVariant === "subsidy" ? (
                                <Button className="approval-decision-action action-delegate" appearance="subtle" disabled={actionBusy} onClick={() => setDecision({ requestId: selectedRequest.id, nodeKey: stage.key, action: "delegate" })}>Делегировать</Button>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </section>
                    ) : null}
                    {returnRequestId === selectedRequest.id ? (
                      <div className="request-inline-editor return-editor detail-overview">
                        <Textarea autoFocus aria-label={interfaceMessage("Причина возврата заявки {0}", [selectedRequest.number])} placeholder="Что нужно исправить?" value={returnComment} onChange={(_event, data) => setReturnComment(data.value)} />
                        <Button appearance="primary" disabled={actionBusy || !returnComment.trim()} onClick={() => void returnForRevision(selectedRequest.id)}>Подтвердить возврат</Button>
                        <Button appearance="subtle" onClick={() => setReturnRequestId("")}>Отмена</Button>
                      </div>
                    ) : null}
                    {decision?.requestId === selectedRequest.id ? (
                      <div className="request-inline-editor decision-editor detail-overview">
                        {decision.action === "delegate" ? (
                          <PersonPicker label={interfaceMessage("Новый согласующий заявки {0}", [selectedRequest.number])} people={people.filter((person) => person.id !== currentUserId)} departments={departments} value={delegateToUserId} onChange={setDelegateToUserId} />
                        ) : null}
                        <Textarea aria-label={interfaceMessage("Комментарий решения по заявке {0}", [selectedRequest.number])} placeholder={decision.action === "reject" ? "Причина отклонения обязательна" : "Комментарий"} value={decisionComment} onChange={(_event, data) => setDecisionComment(data.value)} />
                        <Button appearance="primary" disabled={actionBusy || (decision.action === "reject" && !decisionComment.trim()) || (decision.action === "delegate" && !delegateToUserId)} onClick={() => void completeDecision()}>Подтвердить</Button>
                        <Button appearance="subtle" onClick={() => setDecision(undefined)}>Отмена</Button>
                      </div>
                    ) : null}
                    {editingRequestId === selectedRequest.id ? (
                      <section className="approval-revision-editor detail-overview" aria-label="Редактирование заявки">
                        <h3>Исправленная версия</h3>
                        {selectedRequest.status === "running" ? <p>Текущий этап и прежние решения сохранятся. Исправление с причиной появится в истории заявки.</p> : null}
                        <label>Название<Input aria-label="Исправленное название заявки" value={editTitle} onChange={(_event, data) => setEditTitle(data.value)} /></label>
                        <label>{interfaceMessage("Сумма в {0}", [editDetails.currency])}<Input aria-label="Исправленная сумма заявки" inputMode="numeric" value={editAmount} onChange={(_event, data) => setEditAmount(data.value)} /></label>
                        <label>Назначение<Textarea aria-label="Исправленное назначение платежа" value={editPurpose} onChange={(_event, data) => setEditPurpose(data.value)} /></label>
                        <label>{interfaceMessage("Причина изменения{0}", [selectedRequest.status === "running" ? " *" : ""])}<Textarea aria-label="Причина изменения заявки" value={editComment} onChange={(_event, data) => setEditComment(data.value)} /></label>
                        <PaymentFields form={editDetails} targets={paymentTargets} calendarEvents={calendarEvents} people={people} departments={departments} onChange={setEditDetails} revision />
                        <PendingFilePicker files={editFiles} onChange={setEditFiles} label="Добавить исправленные документы" />
                        <PendingFilePicker files={editAdditionalFiles} onChange={setEditAdditionalFiles} label="Добавить дополнительные документы" />
                        {editError ? <WorkspaceNotice tone="error" className="approval-form-error" role="alert">{editError}</WorkspaceNotice> : null}
                        <div className="approval-revision-actions">
                          <Button appearance="primary" disabled={actionBusy} onClick={() => void saveRevision(selectedRequest)}>{selectedRequest.status === "running" ? "Сохранить изменения" : "Сохранить и отправить повторно"}</Button>
                          <Button appearance="subtle" disabled={actionBusy} onClick={() => setEditingRequestId("")}>Отмена</Button>
                        </div>
                      </section>
                    ) : null}

                    {selectedRequest.deadlineControl?.events.length ? (
                      <section className="approval-deadline-events detail-activity" aria-label="Журнал контроля срока">
                        <header><span>Контроль срока</span><strong>{interfaceMessage("{0} событий", [selectedRequest.deadlineControl.events.length])}</strong></header>
                        {selectedRequest.deadlineControl.events.slice().reverse().map((event) => (
                          <div key={event.id}>
                            <span>{deadlineEventLabels[event.eventType]}</span>
                            {personLink(event.recipientUserId, <strong>{peopleById.get(event.recipientUserId)?.name ?? "Сотрудник"}</strong>)}
                            <time>{formatDateTime(event.createdAt)}</time>
                          </div>
                        ))}
                      </section>
                    ) : null}
                    <section className="approval-timeline detail-activity">
                      <header><span>Ход согласования</span><strong>{interfaceMessage("{0} событий", [selectedRequest.actions.length + 1])}</strong></header>
                      <div className="approval-timeline-event">
                        <i />
                        <div><strong>Заявка создана</strong>{personLink(selectedRequest.requesterId, <span>{peopleById.get(selectedRequest.requesterId)?.name ?? "Сотрудник"}</span>)}<time>{formatDateTime(selectedRequest.createdAt)}</time></div>
                      </div>
                      {selectedRequest.actions.map((action, index) => (
                        <div key={`${action.createdAt}-${action.nodeKey}-${index}`} className="approval-timeline-event">
                          <i />
                          <div>
                            <strong>{approvalActionLabels[action.action] ?? action.action}</strong>
                            <span>{personLink(action.actorUserId, peopleById.get(action.actorUserId)?.name ?? "Сотрудник")} · {boardColumns.find((column) => column.key === action.nodeKey)?.label ?? action.nodeKey}</span>
                            {action.comment ? <p>{action.comment}</p> : null}
                            <time>{formatDateTime(action.createdAt)}</time>
                          </div>
                        </div>
                      ))}
                    </section>
                    <section className="approval-version-list detail-activity" aria-label={interfaceMessage("История версий заявки {0}", [selectedRequest.number])}>
                      <h3>Версии</h3>
                      {selectedRequest.versions.slice().reverse().map((version) => (
                        <div key={version.version}>
                          <strong>v{version.version} · {formatMoney(version.amount, version.currency)}</strong>
                          <span>{version.changeReason === "initial" ? "Создание" : version.changeReason === "attachment_added" ? "Добавлен файл" : version.changeReason === "attachment_removed" ? "Удалён файл" : "Исправление"}{version.changeComment ? ` · ${version.changeComment}` : ""} · {peopleById.get(version.editedByUserId)?.name ?? "Сотрудник"}</span>
                        </div>
                      ))}
                    </section>
                    {selectedRequest.requesterId === currentUserId && ["draft", "running", "needs_revision"].includes(selectedRequest.status) ? (
                      <Button className="detail-overview approval-cancel-button" appearance="subtle" disabled={actionBusy} onClick={() => void performAction(selectedRequest.id, "cancel", { comment: "Отменено автором" })}>Отменить заявку</Button>
                    ) : null}
                  </aside>
                </div>
              </article>
              <SurfaceExit panel=".approval-detail-panel" to="14px 0" />
            </div>
          ) : null}</AnimatePresence>
        </div>
      ) : (
        <div className="workflow-layout">
          <aside className="workflow-library">
            <div className="workflow-template-summary">
              <span className="detail-kicker">Шаблон</span>
              <h2>{workflow?.name ?? "Заявка на оплату"}</h2>
              <p>
                {interfaceMessage("Черновик v{0} · опубликована v{1}", [workflow?.version ?? "—", workflow?.publishedVersion ?? "—"])}
              </p>
              <dl>
                <div><dt>Блоки</dt><dd>{nodes.length}</dd></div>
                <div><dt>Связи</dt><dd>{edges.length}</dd></div>
              </dl>
            </div>
            <div className="node-library">
              <strong>Новый объект маршрута</strong>
              <Button appearance="subtle" icon={<CheckmarkCircle24Regular />} onClick={() => addNode("approval")}>
                Согласование
              </Button>
              <Button appearance="subtle" icon={<BranchFork24Regular />} onClick={() => addNode("condition")}>
                Условие
              </Button>
              <Button appearance="subtle" icon={<Add24Regular />} onClick={() => addNode("parallel")}>
                Параллельные ветки
              </Button>
              <Button appearance="subtle" icon={<ArrowDownload24Regular />} onClick={() => addNode("correction")}>
                Доработка
              </Button>
            </div>
            <div className="workflow-help">
              <strong>Как работать со схемой</strong>
              <span>Перетаскивайте блоки и соединяйте точки на границах. Геометрия помогает читать маршрут, но не меняет порядок исполнения.</span>
            </div>
          </aside>

          <div className="workflow-canvas" aria-label="Дерево согласования заявки на оплату">
            <div className="workflow-canvas-heading">
              <div><span>Карта процесса</span><strong>От заявки до финального решения</strong></div>
              <div className="workflow-canvas-legend"><span>Согласование</span><span>Правило</span><span>Доработка</span></div>
            </div>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={workflowNodeTypes}
              onNodesChange={handleNodesChange}
              onEdgesChange={handleEdgesChange}
              onNodeDragStart={() => {
                dragStartSnapshotRef.current = captureWorkflowSnapshot();
              }}
              onNodeDragStop={(_event, node) => {
                const beforeDrag = dragStartSnapshotRef.current;
                dragStartSnapshotRef.current = undefined;
                const previousNode = beforeDrag?.nodes.find((candidate) => candidate.id === node.id);
                if (
                  beforeDrag !== undefined
                  && previousNode !== undefined
                  && (
                    previousNode.position.x !== node.position.x
                    || previousNode.position.y !== node.position.y
                  )
                ) {
                  pushUndoSnapshot(beforeDrag);
                  setSaved(false);
                }
              }}
              onConnect={connect}
              onNodeClick={(_event, node) => setSelectedNodeId(node.id)}
              onPaneClick={() => setSelectedNodeId("")}
              fitView
              fitViewOptions={{ padding: 0.2 }}
              minZoom={0.45}
              maxZoom={1.6}
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#c7d2df" />
              <MiniMap pannable zoomable nodeColor="#d9e8f6" maskColor="rgba(245, 247, 250, .74)" />
              <Controls showInteractive={false} />
            </ReactFlow>
          </div>

          <aside
            className={`workflow-inspector${selectedNode === undefined ? " is-empty" : ""}`}
            aria-label="Настройки выбранного блока"
          >
            {selectedNode === undefined ? (
              <div className="workflow-inspector-empty">
                <CircleEdit24Regular />
                <strong>Выберите блок</strong>
                <span>Здесь появятся исполнитель, правила перехода и контроль срока выбранного объекта.</span>
              </div>
            ) : (
              <>
                <div className="inspector-heading">
                  <CircleEdit24Regular />
                  <div><strong>Настройка блока</strong><span>{kindLabels[selectedNode.data.kind]}</span></div>
                  <Button appearance="subtle" icon={<Dismiss24Regular />} aria-label="Закрыть настройки блока" onClick={() => setSelectedNodeId("")} />
                </div>
                <label>
                  Название
                  <Input
                    value={selectedNode.data.label}
                    onChange={(_event, data) => updateSelected({ label: data.value })}
                  />
                </label>
                <label>
                  Правило или исполнитель
                  <Textarea
                    resize="vertical"
                    value={selectedNode.data.detail}
                    onChange={(_event, data) => updateSelected({ detail: data.value })}
                  />
                </label>
                <label>
                  Тип блока
                  <WorkspaceSelect
                    aria-label="Тип блока маршрута"
                    value={selectedNode.data.kind}
                    onChange={(event) => updateSelected({ kind: event.target.value as ApprovalNodeKind })}
                  >
                    {Object.entries(kindLabels).map(([kind, label]) => (
                      <option key={kind} value={kind}>{label}</option>
                    ))}
                  </WorkspaceSelect>
                </label>
                <WorkflowStageColorPicker
                  value={typeof selectedNode.data.stageColor === "string" ? selectedNode.data.stageColor : undefined}
                  usedByOtherStages={colorsUsedByOtherStages}
                  onChange={(stageColor) => updateSelected({ stageColor })}
                />
                {selectedNode.data.kind === "approval" ? (
                  <>
                    {selectedNode.id === "deputy_chair" ? (
                      <p>Обычные заявки согласует Умид Ражабов. По проекту «Субсидия» решение принимает первый заместитель председателя.</p>
                    ) : <>
                      <label>
                        Должность согласующего
                        <WorkspaceSelect
                          aria-label="Должность согласующего"
                          value={String(selectedNode.data.approverPositionId ?? "")}
                          onChange={(event) => updateSelected({
                            approverPositionId: event.target.value || undefined,
                            approverUserId: undefined,
                          })}
                        >
                          <option value="">Определяется ролью</option>
                          {positions.map((position) => (
                            <option key={position.id} value={position.id}>{position.name}</option>
                          ))}
                        </WorkspaceSelect>
                      </label>
                      <label>
                        Роль согласующего, если должность не выбрана
                        <WorkspaceSelect
                          aria-label="Роль согласующего"
                          value={String(selectedNode.data.approverRole ?? "manager")}
                          onChange={(event) => updateSelected({ approverRole: event.target.value })}
                        >
                          <option value="manager">Руководитель</option>
                          <option value="admin">Администратор</option>
                          <option value="superadmin">Суперадминистратор</option>
                          <option value="employee">Сотрудник</option>
                        </WorkspaceSelect>
                      </label>
                      <div className="scoped-person-field"><span>Конкретный сотрудник</span><PersonPicker label="Конкретный согласующий" people={people} departments={departments} value={String(selectedNode.data.approverUserId ?? "")} onChange={(id) => updateSelected({ approverUserId: id || undefined, approverPositionId: undefined })} emptyLabel="Определяется ролью" /></div>
                    </>}
                    <fieldset className="workflow-deadline-settings">
                      <legend>Сроки и эскалация</legend>
                      <div>
                        <label>Первое напоминание, ч.
                          <input type="number" min={1} max={720} value={selectedNodeReminderHours[0] ?? 24} onChange={(event) => updateSelected({ reminderHoursBefore: [Math.max(1, Number(event.target.value) || 24), selectedNodeReminderHours[1] ?? 2] })} />
                        </label>
                        <label>Повторное, ч.
                          <input type="number" min={1} max={720} value={selectedNodeReminderHours[1] ?? 2} onChange={(event) => updateSelected({ reminderHoursBefore: [selectedNodeReminderHours[0] ?? 24, Math.max(1, Number(event.target.value) || 2)] })} />
                        </label>
                      </div>
                      <label>Эскалировать после просрочки, ч.
                        <input type="number" min={1} max={720} value={Number(selectedNode.data.escalationAfterHours ?? 4)} onChange={(event) => updateSelected({ escalationAfterHours: Math.max(1, Number(event.target.value) || 4) })} />
                      </label>
                      <div className="scoped-person-field"><span>Получатель эскалации</span><PersonPicker label="Получатель эскалации" people={people} departments={departments} value={String(selectedNode.data.escalationUserId ?? "")} onChange={(id) => updateSelected({ escalationUserId: id || undefined })} emptyLabel="Владелец маршрута" /></div>
                      <small>Напоминания получают согласующие этапа. Инициатор видит просрочку отдельно.</small>
                    </fieldset>
                  </>
                ) : null}
                {selectedNode.data.kind === "start" || selectedNode.data.kind === "correction" ? (
                  <label>
                    {selectedNode.data.kind === "start"
                      ? "Должности, которые создают заявки"
                      : "Должности, которые выводят из доработки"}
                    <WorkspaceSelect
                      aria-label={selectedNode.data.kind === "start" ? "Должности создателей заявки" : "Должности для вывода из доработки"}
                      multiple
                      value={(
                        selectedNode.data.kind === "start"
                          ? selectedNode.data.creatorPositionIds
                          : selectedNode.data.approverPositionIds
                      ) as string[] | undefined}
                      onChange={(event) => {
                        const values = Array.from(
                          event.currentTarget.selectedOptions,
                          (option) => option.value,
                        );
                        updateSelected(
                          selectedNode.data.kind === "start"
                            ? { creatorPositionIds: values }
                            : { approverPositionIds: values },
                        );
                      }}
                    >
                      {positions.map((position) => (
                        <option key={position.id} value={position.id}>{position.name}</option>
                      ))}
                    </WorkspaceSelect>
                    <small>Можно выбрать одну или несколько должностей</small>
                  </label>
                ) : null}
                {selectedNode.data.kind === "parallel" ? (
                  <label>
                    Завершение параллельных веток
                    <WorkspaceSelect
                      aria-label="Завершение параллельных веток"
                      value={String(selectedNode.data.decisionMode ?? "all")}
                      onChange={(event) => updateSelected({ decisionMode: event.target.value })}
                    >
                      <option value="all">Нужны решения всех</option>
                      <option value="any">Достаточно одного решения</option>
                    </WorkspaceSelect>
                  </label>
                ) : null}
                <Tooltip content="Стартовый блок удалить нельзя" relationship="description">
                  <Button
                    appearance="subtle"
                    icon={<Delete24Regular />}
                    disabled={selectedNode.data.kind === "start"}
                    onClick={removeSelected}
                  >
                    Удалить блок
                  </Button>
                </Tooltip>
              </>
            )}
          </aside>
        </div>
      )}
      <ConfirmActionDialog
        open={createOpen && discardDraftOpen}
        title="Очистить черновик?"
        message="Заполненные поля и добавленные документы будут удалены из формы."
        confirmLabel="Очистить"
        onCancel={() => setDiscardDraftOpen(false)}
        onConfirm={() => { clearPaymentDraft(); setDiscardDraftOpen(false); }}
      />
      <ConfirmActionDialog
        open={pendingRequestDelete !== undefined}
        title="Удалить заявку?"
        message={interfaceMessage("Заявка №{0}, история согласования и документы будут удалены без возможности восстановления.", [pendingRequestDelete?.number ?? ""])}
        busy={actionBusy}
        onCancel={() => setPendingRequestDelete(undefined)}
        onConfirm={confirmRequestDelete}
      />
    </section>
  );
}
