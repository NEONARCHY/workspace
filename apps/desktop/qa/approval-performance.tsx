import { useState } from "react";
import { createRoot } from "react-dom/client";
import { FluentProvider } from "@fluentui/react-components";
import type { ApprovalRequestSummary, TripRequest, WorkspaceAttachment, WorkspacePerson } from "@yuksalish/contracts";
import { WorkspaceSectionContent } from "../src/renderer/WorkspaceSectionContent";
import { useQaTheme } from "./color-theme";

import { ProgressiveRecordList } from "../src/renderer/ProgressiveRecordList";
import { SpatialBoard, SpatialCard, SpatialLane } from "../src/renderer/SpatialBoard";

const handoffRows = Array.from({length: 1500}, (_, i) => ({id: `qa-received-${i}`}));
const focusedRecord = {id: "qa-moved"};
function HandoffBench() {
  const theme = useQaTheme();
  const [moved, setMoved] = useState(false);
  return <FluentProvider theme={theme}><SpatialBoard canDrop={(id,lane) => id === focusedRecord.id && lane === "next"} onMove={() => setMoved(true)}>
    <div style={{display:'grid', gridTemplateColumns:'300px 300px', gap:30, height: 700}}>
      <SpatialLane id="start" className="approval-column">{!moved && <SpatialCard lane="start" id={focusedRecord.id} label="Перенос за пределами окна"><button>Открыть запись</button></SpatialCard>}</SpatialLane>
      <SpatialLane id="next" className="approval-column"><ProgressiveRecordList items={moved ? [...handoffRows, focusedRecord] : handoffRows}
        className="approval-column-stack" resetKey="all" focusSelector=".qa-open-item" boardLane="next">
          {record => <SpatialCard key={record.id} lane="next" id={record.id} label={record.id} disabled style={{height: 80}}>
            <button className="qa-open-item">{record.id === focusedRecord.id ? "Открыть запись" : record.id}</button>
          </SpatialCard>}
        </ProgressiveRecordList></SpatialLane>
    </div>
    <button id="qa-leave">Выйти фокусом</button>
  </SpatialBoard></FluentProvider>;
}
const params = new URLSearchParams(location.search);
const stylesEntry = "/qa/approval-performance-styles.js";
await import(/* @vite-ignore */ stylesEntry);
const baseline = params.get("baseline");
if (baseline && !/^approval-baseline-[a-z0-9]+$/i.test(baseline)) throw new Error("Invalid QA baseline");
const { ApprovalsView }: typeof import("../src/renderer/ApprovalsView") = baseline
  ? await import(/* @vite-ignore */ `./${baseline}/ApprovalsView.tsx`) : await import("../src/renderer/ApprovalsView");
const { TripApprovalsView }: typeof import("../src/renderer/TripApprovalsView") = baseline
  ? await import(/* @vite-ignore */ `./${baseline}/TripApprovalsView.tsx`) : await import("../src/renderer/TripApprovalsView");
const section = params.get("section") === "trips" ? "trips" : "payments";
const total = Number(params.get("total") ?? 2000);
const people: WorkspacePerson[] = Array.from({ length: 96 }, (_, i) => ({
  id: `qa-user-${i}`, name: `Исполнитель Тестовый ${i}`, initials: "ИТ", role: "employee",
  color: "#293A55", avatarVersion: "v1",
}));
const requests: ApprovalRequestSummary[] = Array.from({ length: total }, (_, i) => {
  const review = i < 81;
  const stageKey = review ? "qa_review" : "start";
  const stageLabel = review ? "Проверка заявок" : "Новая заявка";
  const responsibleUserId = people[i % people.length]!.id;
  return {
    id: `qa-payment-${i}`, number: String(1001 + i), title: `Заявка на оплату ${i + 1}`,
    amount: 1000, currency: i % 2 === 0 ? "UZS" : "USD", purpose: "Проверка исходного рендера",
    status: "running", statusLabel: "Ожидает решения", stageLabel, activeNodeKeys: [stageKey],
    activeStages: [{ key: stageKey, label: stageLabel, kind: review ? "approval" : "start", canAct: false }],
    requesterId: people[0]!.id, responsibleUserId,
    details: { transferType: "Другие услуги", projectName: "Тестовый проект", projectCode: "QA", sourceAccount: "Основной счёт", destinationAccount: "Счёт поставщика",
      requestPriority: "normal", deadline: null, comment: "", tripPurpose: "", tripStartDate: null, tripEndDate: null, employeeIds: [], paymentPurpose: "Оплата за услуги", paymentReason: "Рабочие расходы", responsibleUserId },
    createdAt: "2026-10-07T10:00:00Z", updatedAt: "2026-10-07T10:00:00Z", revision: 1, versions: [], actions: [],
  };
});
const attachments: WorkspaceAttachment[] = requests.map(request => ({
  id: `qa-attachment-${request.id}`, ownerType: "approval_request", ownerId: request.id, fileName: "Счёт.pdf",
  contentType: "application/pdf", byteSize: 16, sha256: "qa", uploadedByUserId: people[0]!.id, createdAt: request.createdAt,
}));
const trips: TripRequest[] = Array.from({ length: total }, (_, i) => ({
  id: `qa-trip-${i}`, number: `TR-QA-${i + 1}`, requesterUserId: people[0]!.id,
  purpose: "Проверка высоты колонок", destination: `Командировка ${i + 1}`,
  startDate: "2026-10-20", endDate: "2026-10-22", employeeIds: Array.from({length: 3}, (_, p) => people[(i + p) % people.length]!.id),
  stage: i < 81 ? "approved" : "manager_approval", stageLabel: i < 81 ? "Утверждено" : "Утверждение руководителем",
  status: i < 81 ? "approved" : "running", statusLabel: i < 81 ? "Утверждена" : "На согласовании",
  canEdit: false, allowedActions: [], actions: [], createdAt: "2026-10-19T09:00:00Z", updatedAt: "2026-10-19T09:00:00Z",
}));
const noChange = async () => undefined;
function Bench() {
  const theme = useQaTheme();
  const [open, setOpen] = useState(false);
  return <FluentProvider theme={theme} className="app-provider"><div className="app-shell browser-compact"><div className="app-stage">
    <WorkspaceSectionContent authorityKey="qa-board-performance" section={open ? section : "home"}>
      {!open ? <button type="button" id="qa-open" onClick={() => setOpen(true)}>Открыть раздел</button>
      : section === "payments"
      ? <ApprovalsView token="qa-only" canManage={false} canCreateRequest={false} isSuperadmin={false} currentUserId={people[0]!.id} people={people} positions={[]} requests={requests}
          calendarEvents={[]} attachments={attachments} onSaveWorkflow={noChange} onPublishWorkflow={noChange} onCreateRequest={noChange} onAction={noChange}
          onDeleteRequest={noChange} onReviseRequest={noChange} onUploadAttachments={noChange} onDownloadAttachment={noChange} />
      : <TripApprovalsView token="qa-only" requests={trips} people={people} currentUser={people[0]!} onCreate={noChange} onUpdate={noChange} onAction={noChange} />}
    </WorkspaceSectionContent>
  </div></div></FluentProvider>;
}
document.documentElement.classList.add("web-platform");
createRoot(document.getElementById("root")!).render(params.has("handoff") ? <HandoffBench /> : <Bench />);
