import { russianDateTimeFormatter } from "./date-time-format";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton, SkeletonBlock } from "./LoadingSkeleton";
import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { previewAIReferentLocalFile } from "./workspace-api";

const LocalFileViewer = lazy(() => import("./FileViewer").then(module => ({ default: module.LocalFileViewer })));
import { SlidingSegmented } from "./SlidingSegmented";
import { employeeDisplayName } from "./employee-display-name";
import { startVisiblePolling } from "./visible-polling";
import { AIReferentToolbarActions } from "./AIReferentToolbarActions";

import type {
  AIReferentAuthorityStatus,
  AIReferentConfiguration,
  AIReferentDocumentCheck,
  AIReferentCommentAudio,
  AIReferentAction,
  AIReferentLetter,
  AIReferentLetterInput,
  AIReferentPacketFile,
  AIReferentRegistry,
  AIReferentParticipation,
  AIReferentVisibility,
  WorkspacePerson,
  WorkspaceAttachment,
} from "@yuksalish/contracts";
import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  DialogTrigger,
  Input,
  Spinner,
  Textarea,
  useRestoreFocusTarget,
} from "@fluentui/react-components";
import {
  Add20Regular,
  ArrowClockwise20Regular,
  ArrowDownload20Regular,
  Attach20Regular,
  Checkmark20Regular,
  Dismiss20Regular,
  Document20Regular,
  Mail24Regular,
  Mail32Regular,
  MailArrowForward20Regular,
  MailInbox48Regular,
  MailMultiple32Regular,
  Open20Regular,
} from "@fluentui/react-icons";

import { WorkspaceDialog as Dialog, focusWorkspaceDialog } from "./WorkspaceDialog";
import { WorkspaceSelect as Select } from "./WorkspaceSelect";
import { AIReferentIncomingRegister } from "./AIReferentIncomingRegister";
import { AIReferentSettings } from "./AIReferentSettings";
import { AIReferentIncomingAccess } from "./AIReferentIncomingAccess";
import { AIReferentFiles, AIReferentPacketViewer, referentDownloadName, saveReferentBlob } from "./AIReferentFiles";
import { AIReferentPagination } from "./AIReferentPagination";
import { AIReferentAudioComposer, AIReferentAudioPlayer } from "./AIReferentAudioComment";
import {
  AIReferentMailingEditor,
  AIReferentMailingResults,
  emailRoute,
  isMailingRecipientAction,
  parseMailingAddresses,
  type MailingDraftRecipient,
} from "./AIReferentMailing";
import { AIReferentRecipientPicker } from "./AIReferentRecipientPicker";
import { AIReferentAddressBook } from "./AIReferentAddressBook";
import { AIReferentArchive, AIReferentTelegram } from "./AIReferentArchive";
import { AIReferentGooeySearch } from "./AIReferentGooeySearch";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { WorkspaceFileDropzone } from "./WorkspaceFileDropzone";
import {
  actOnAIReferentLetter,
  addAIReferentManualRecipient,
  deleteAIReferentLetter,
  checkAIReferentDocument,
  loadAIReferentDocumentCheck,
  loadAIReferentPacket,
  downloadAIReferentPacket,
  createAIReferentLetter,
  downloadWorkspaceAttachment,
  loadAIReferentRegistry,
  loadAIReferentLetter,
  loadAIReferentAuthority,
  loadAIReferentVisibility,
  loadAIReferentReviewers,
  updateAIReferentLetter,
  uploadWorkspaceAttachment,
} from "./workspace-api";

type RegisterKind = "incoming" | "outgoing" | "sign_only" | "settings" | "visibility" | "addresses" | "archive" | "telegram";
interface AIReferentViewProps {
  readonly dialogOnly?: boolean;
  readonly onDialogClose?: () => void;
  readonly token: string;
  readonly people: readonly WorkspacePerson[];
  readonly canCreate: boolean;
  readonly canAdmin?: boolean;
  readonly preferOutgoing?: boolean;
  readonly focusRequestId?: string;
  readonly focusIncomingId?: string;
  readonly focusRevision?: number;
  readonly onPreviewAttachment?: (attachment: WorkspaceAttachment) => void;
}

const statusLabels: Readonly<Record<AIReferentLetter["status"], string>> = {
  draft: "Черновик",
  pending_review: "На согласовании",
  needs_revision: "На доработке",
  approved: "Согласовано",
  queued: "В очереди",
  sending: "Отправляется",
  sent: "Отправлено",
  failed: "Ошибка отправки",
  cancelled: "Отменено",
  rejected: "Отклонено",
  awaiting_final_send: "Подписанный PDF · финальное решение",
  referent_review_pending: "Ожидает отправки референтом",
  delivery_unknown: "Нужно проверить доставку",
  signed: "Подписано · без отправки",
  operator_revision: "Администратор заменяет файл",
};

const actionLabels: Readonly<Record<AIReferentAction, string>> = {
  submit: "Отправить на согласование",
  approve: "Согласовать",
  return_for_revision: "Вернуть на доработку",
  reject: "Отклонить",
  cancel: "Отменить письмо",
  queue_delivery: "Подготовить подписанный PDF",
  retry_delivery: "Повторить подготовку PDF",
  retry_failed_delivery: "Повторить после ошибки",
  release_delivery: "Отправить",
  send: "Отправить письмо референтом",
  confirm_sent: "Подтвердить доставку",
  confirm_not_sent: "Подтвердить: не доставлено",
  remind: "Напомнить согласующему",
  replace_document: "Заменить письмо",
  mark_sent: "Отправлено вручную",
  prepare_replacement: "Применить замену без согласования",
  stop_mailing: "Остановить очередь",
  retry_recipient: "Повторить отправку адресату",
  confirm_recipient_sent: "Подтвердить отправку адресату",
  confirm_recipient_not_sent: "Подтвердить отсутствие отправки",
};

interface LetterForm {
  mailingRecipients?: readonly MailingDraftRecipient[];
  workflowKind: "delivery" | "sign_only";
  subject: string;
  recipientOrganization: string;
  recipientAddress: string;
  route: "exat" | "webmail";
  note: string;
  reviewerUserId: string;
  finalReviewerUserId: string;
  file?: File;
  additionalFiles?: readonly File[];
}

const emptyForm = (workflowKind: LetterForm["workflowKind"] = "delivery"): LetterForm => ({
  workflowKind,
  subject: "",
  recipientOrganization: "",
  recipientAddress: "",
  route: "exat",
  note: "",
  reviewerUserId: "",
  finalReviewerUserId: "",
});

function letterForm(letter: AIReferentLetter): LetterForm {
  return {
    workflowKind: letter.workflowKind,
    mailingRecipients: letter.mailingRecipients ?? undefined,
    subject: letter.subject,
    recipientOrganization: letter.recipientOrganization,
    recipientAddress: letter.recipientAddress,
    route: letter.route,
    note: letter.note,
    reviewerUserId: letter.finalReviewerUserId ?? letter.initialReviewerUserId ?? letter.reviewerUserId ?? "",
    finalReviewerUserId: letter.finalReviewerUserId ? (letter.initialReviewerUserId ?? letter.reviewerUserId ?? "") : "",
  };
}

function formPayload(form: LetterForm): AIReferentLetterInput {
  return {
    workflowKind: form.workflowKind,
    mailingRecipients: form.mailingRecipients?.map(({ address, organization, directoryId }) => ({
      address, organization, directoryId,
    })),
    subject: form.subject.trim(),
    recipientOrganization: form.workflowKind === "sign_only" ? "Подписание без отправки" : form.recipientOrganization.trim() || form.mailingRecipients?.[0]?.organization || "",
    recipientAddress: form.workflowKind === "sign_only" ? "" : form.mailingRecipients?.[0]?.address ?? form.recipientAddress.trim(),
    route: form.workflowKind === "sign_only" ? "exat" : form.mailingRecipients?.[0]?.route ?? addressRoute(form.recipientAddress) ?? form.route,
    note: form.note.trim(),
    reviewerUserId: (form.workflowKind === "delivery" && form.finalReviewerUserId ? form.finalReviewerUserId : form.reviewerUserId) || null,
    finalReviewerUserId: form.workflowKind === "delivery" && form.finalReviewerUserId ? form.reviewerUserId : null,
  };
}

function addressRoute(address: string): LetterForm["route"] | undefined {
  const value = address.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return undefined;
  return value.endsWith("@exat.uz") ? "exat" : "webmail";
}

function dateTime(value: string): string {
  return russianDateTimeFormatter({
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

export function AIReferentView({ token, people, canCreate, canAdmin = false, preferOutgoing = false, focusRequestId, focusIncomingId, focusRevision, onPreviewAttachment, dialogOnly = false, onDialogClose }: AIReferentViewProps) {
  const [letterPreview, setLetterPreview] = useState<{ readonly ownerId: string; readonly file: AIReferentPacketFile }>();
  const letterPreviewFocusTarget = useRestoreFocusTarget();
  const [localPreview, setLocalPreview] = useState<File>();
  const loadLocalOffice = useCallback((file: File, sheet: number, offset: number, signal?: AbortSignal) =>
    previewAIReferentLocalFile(token, file, sheet, offset, signal), [token]);
  const [registerKind, setRegisterKind] = useState<RegisterKind>(preferOutgoing ? "outgoing" : "incoming");
  const [participation, setParticipation] = useState<AIReferentParticipation>(preferOutgoing ? "mine" : "all");
  const participationHintId = useId();
  const participationHint = participation === "mine" ? "Письма, где вы автор или согласующий" : "Все исходящие письма, доступные вам по правам";
  const [visibility, setVisibility] = useState<AIReferentVisibility>();
  const [visibilityError, setVisibilityError] = useState("");
  const [visibilityAttempt, setVisibilityAttempt] = useState(0);
  const canIncoming = visibility !== undefined && visibility.incomingMode !== "none";

  useEffect(() => {
    return startVisiblePolling(signal => loadAIReferentVisibility(token, signal), next => {
        setVisibility(next); setVisibilityError("");
        setRegisterKind((current) => (current === "incoming" && next.incomingMode === "none")
          || (current === "archive" && !next.canViewJournals)
          || (current === "visibility" && !next.canManageVisibility) ? "outgoing" : current);
      }, reason => {
          setVisibility(undefined);
          setVisibilityError(reason instanceof Error ? reason.message : "Не удалось проверить видимость писем.");
          setRegisterKind(current => current === "incoming" ? "outgoing" : current);
      }, 15000);
  }, [token, visibilityAttempt]);
  const [reviewerConfig, setReviewerConfig] = useState<AIReferentConfiguration>();
  const [reviewersLoading, setReviewersLoading] = useState(true);
  const [reviewersError, setReviewersError] = useState("");
  const [reviewersAttempt, setReviewersAttempt] = useState(0);
  const [registry, setRegistry] = useState<AIReferentRegistry>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState("");
  const [registryError, setRegistryError] = useState("");
  const [authority, setAuthority] = useState<AIReferentAuthorityStatus>();
  const [authorityError, setAuthorityError] = useState("");
  const [query, setQuery] = useState("");
  const [registerToolbarTarget, setRegisterToolbarTarget] = useState<HTMLDivElement | null>(null);
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<"all" | AIReferentLetter["status"]>("all");
  const [selectedId, setSelectedId] = useState("");
  const detailSurface = useRef<HTMLDivElement>(null);
  const [detailRetry, setDetailRetry] = useState(0);
  const [detail, setDetail] = useState<AIReferentLetter>();
  const [detailTab, setDetailTab] = useState<"overview" | "files" | "history">("overview");
  const editRevision = useRef(1);
  const saveOperation = useRef("");
  const requestSequence = useRef(0);
  const registryRead = useRef<{ key: string; controller: AbortController; promise: Promise<void> } | undefined>(undefined);
  const savedMetadata = useRef<{ readonly id: string; readonly fingerprint: string } | undefined>(undefined);
  const uploadedFiles = useRef(new Set<File>());
  const [confirmAction, setConfirmAction] = useState<AIReferentAction>();
  const returnActionRef = useRef<HTMLButtonElement>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [editingLetter, setEditingLetter] = useState<AIReferentLetter>();
  const [form, setForm] = useState<LetterForm>(emptyForm);
  const [mailingDraft, setMailingDraft] = useState<readonly MailingDraftRecipient[] | undefined>();
  const [manualRecipientChoice, setManualRecipientChoice] = useState<"hidden" | "ask" | "declined" | "saved">("hidden");
  const [manualRecipientBusy, setManualRecipientBusy] = useState(false);
  const [manualRecipientError, setManualRecipientError] = useState("");
  const [decisionComment, setDecisionComment] = useState("");
  const [decisionAudio, setDecisionAudio] = useState<{ letterId: string; revision: number; audio: AIReferentCommentAudio }>();
  const [documentCheck, setDocumentCheck] = useState<{ file: File; result?: AIReferentDocumentCheck; error?: string }>();
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [replacement, setReplacement] = useState<{ letterId: string; file: File }>();
  const replacementFile = replacement?.letterId === selectedId ? replacement.file : undefined;

  const selected = detail?.id === selectedId ? detail : registry?.letters.find((letter) => letter.id === selectedId);
  const selectedReviewRoute = selected ? [...new Set([
    reviewerConfig?.reviewers.find((reviewer) => reviewer.userId === selected.initialReviewerUserId)?.fullName,
    ...[...selected.events].sort((first, second) => first.createdAt.localeCompare(second.createdAt))
      .filter((event) => event.eventType === "letter.approve").map((event) => event.actorName),
    selected.reviewerName, selected.finalReviewerName,
  ].filter(Boolean))].join(" → ") : "";
  const selectedAudio = decisionAudio?.letterId === selected?.id && decisionAudio?.revision === selected?.revision ? decisionAudio?.audio : undefined;
  const activeCheck = documentCheck?.file === form.file ? documentCheck : undefined;
  const checkingFile = Boolean(form.file && (!activeCheck?.result || ["pending", "checking"].includes(activeCheck.result.status)));
  const reviewers = reviewerConfig?.reviewers.flatMap((item) =>
    item.canApprove && item.userId ? [{ id: item.userId, name: employeeDisplayName(item.fullName) }] : []) ?? [];
  const boburId = reviewerConfig?.reviewers.find((item) => item.key === "bobur" && item.canApprove)?.userId;
  // Search and counts use the same server-side selection across all pages.
  const visibleLetters = registry?.letters ?? [];
  const personalOutgoing = registerKind === "outgoing" && participation === "mine";
  const readOnly = authority?.writable !== true;
  const parsedAddresses = parseMailingAddresses(form.recipientAddress);
  const addressListInput = /[,;\r\n]/.test(form.recipientAddress.trim())
    || (form.recipientAddress.includes("@") && /\s/.test(form.recipientAddress.trim()));
  const autoMailing = !form.mailingRecipients && addressListInput && !parsedAddresses.invalid && parsedAddresses.addresses.length >= 2;
  const singleAddress = addressListInput && !parsedAddresses.invalid && parsedAddresses.addresses.length === 1 ? parsedAddresses.addresses[0] ?? "" : form.recipientAddress.trim();
  const requiredRoute = addressRoute(singleAddress);
  const needsManualRecipientChoice = manualRecipientChoice === "ask" && Boolean(requiredRoute)
    && !form.mailingRecipients && form.recipientOrganization.trim().length >= 2;
  const savedPrimary = editingLetter?.attachments.find((attachment) => attachment.documentRole === "primary");
  const savedAdditional = editingLetter?.attachments.filter((attachment) => attachment.documentRole !== "primary") ?? [];
  const signerKey = reviewerConfig?.reviewers.find((reviewer) => reviewer.userId === form.reviewerUserId)?.key;
  const formSignatureMismatch = Boolean(form.file && activeCheck?.result?.status === "passed"
    && signerKey && !activeCheck.result.reviewerKeys.includes(signerKey));

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    const reload = () => {
      setReviewersLoading(true);
      void loadAIReferentReviewers(token, controller.signal).then((result) => {
        if (alive) { setReviewerConfig(result); setReviewersError(""); }
      }).catch((reason: unknown) => {
        if (alive) setReviewersError(reason instanceof Error ? reason.message : "Не удалось загрузить согласующих.");
      }).finally(() => { if (alive) setReviewersLoading(false); });
    };
    reload();
    return () => { alive = false; controller.abort(); };
  }, [token, formOpen, reviewersAttempt]);

  useEffect(() => {
    return startVisiblePolling(signal => loadAIReferentAuthority(token, signal), result => {
          setAuthority(result); setAuthorityError("");
      }, reason => {
          setAuthority(undefined);
          setAuthorityError(reason instanceof Error ? reason.message : "Не удалось проверить режим AI Referent.");
      }, 5000);
  }, [token]);

  useEffect(() => {
    if (!readOnly) return;
    queueMicrotask(() => {
      setConfirmAction(undefined);
      setDeleteConfirmation("");
    });
  }, [readOnly]);

  useEffect(() => {
    const file = form.file;
    if (!formOpen || !file || readOnly) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fail = (reason: unknown) => { if (alive) setDocumentCheck({ file, error: reason instanceof Error ? reason.message : "Проверка недоступна. Повторите попытку." }); };
    const accept = (result: AIReferentDocumentCheck) => {
      if (!alive) return;
      setDocumentCheck({ file, result });
      if (result.status === "pending" || result.status === "checking") {
        timer = setTimeout(() => { void loadAIReferentDocumentCheck(token, result.id).then(accept).catch(fail); }, 2500);
      }
    };
    void checkAIReferentDocument(token, file, form.workflowKind).then(accept).catch(fail);
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [token, form.file, form.workflowKind, formOpen, checkAttempt, readOnly]);

  const selectDocument = (file?: File) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".docx") || file.size > 20 * 1024 * 1024) {
      setError("Основной документ должен быть DOCX размером до 20 МБ."); return;
    }
    setError(""); setDocumentCheck(undefined);
    setForm((current) => ({ ...current, file }));
    setCheckAttempt((attempt) => attempt + 1);
  };

  const refresh = useCallback(async (quiet = false) => {
    const key = JSON.stringify([token, query, filter, page, registerKind, participation]);
    if (quiet && registryRead.current?.key === key) return registryRead.current.promise;
    registryRead.current?.controller.abort();
    const controller = new AbortController();
    const sequence = ++requestSequence.current;
    const entry = { key, controller, promise: Promise.resolve() }; registryRead.current = entry;
    if (!quiet) { setLoading(true); setRegistryError(""); }
    entry.promise = (async () => { try {
      const next = await loadAIReferentRegistry(token, { query, status: filter === "all" ? undefined : filter, offset: page * 50, workflowKind: registerKind === "sign_only" ? "sign_only" : "delivery", participation: registerKind === "outgoing" ? participation : undefined }, controller.signal);
      if (registerKind === "outgoing" && participation === "mine" && next.participation !== "mine") {
        throw new Error("Сервер пока не поддерживает режим «Мои». Обновите сервер или выберите «Все» для просмотра доступного общего списка.");
      }
      if (sequence === requestSequence.current) { setRegistry(next); setRegistryError(""); }
    } catch (reason) {
      if (!controller.signal.aborted && sequence === requestSequence.current) setRegistryError(reason instanceof Error ? reason.message : "Не удалось загрузить письма.");
    } finally {
      if (registryRead.current === entry) registryRead.current = undefined;
      if (sequence === requestSequence.current) setLoading(false);
    } })();
    return entry.promise;
  }, [token, query, filter, page, registerKind, participation]);

  useEffect(() => {
    if (registerKind !== "outgoing" && registerKind !== "sign_only") return;
    const debounce = setTimeout(() => { void refresh(); }, 250);
    const timer = setInterval(() => { if (!busyRef.current && !document.hidden) void refresh(true); }, 15000);
    const visibility = () => { if (!document.hidden && !busyRef.current) void refresh(true); else if (document.hidden) { registryRead.current?.controller.abort(); registryRead.current = undefined; requestSequence.current += 1; } };
    document.addEventListener("visibilitychange", visibility);
    return () => { clearTimeout(debounce); clearInterval(timer); requestSequence.current += 1; registryRead.current?.controller.abort(); registryRead.current = undefined; document.removeEventListener("visibilitychange", visibility); };
  }, [refresh, registerKind]);

  useEffect(() => {
    if (!focusRequestId) return;
    queueMicrotask(() => { setRegisterKind("outgoing"); setSelectedId(focusRequestId); });
  }, [focusRequestId, focusRevision]);
  useEffect(() => {
    if (focusIncomingId) queueMicrotask(() => setRegisterKind("incoming"));
  }, [focusIncomingId, focusRevision]);

  useEffect(() => {
    if (!selectedId) return;
    return startVisiblePolling(signal => loadAIReferentLetter(token, selectedId, signal), letter => {
          setDetail((current) => current?.id === letter.id && current.revision > letter.revision ? current : letter);
          if (letter.workflowKind === "sign_only") setRegisterKind("sign_only");
      }, reason => setError(reason instanceof Error ? reason.message : "Письмо недоступно."), 10000, () => busyRef.current);
  }, [token, selectedId, detailRetry]);

  const replaceLetter = (updated: AIReferentLetter) => {
    requestSequence.current += 1; registryRead.current?.controller.abort(); registryRead.current = undefined; setLoading(false);
    setDetail(updated);
    setRegistry((current) => current ? {
      ...current,
      letters: current.letters.map((letter) => letter.id === updated.id ? updated : letter),
    } : current);
  };

  const openCreate = (workflowKind: LetterForm["workflowKind"] = "delivery") => {
    if (readOnly) return;
    savedMetadata.current = undefined;
    uploadedFiles.current.clear();
    saveOperation.current = crypto.randomUUID();
    setEditingId("");
    setEditingLetter(undefined);
    setForm(emptyForm(workflowKind));
    setMailingDraft(undefined);
    setManualRecipientChoice("hidden");
    setManualRecipientError("");
    setError("");
    setFormOpen(true);
  };

  const openEdit = (letter: AIReferentLetter) => {
    if (readOnly) return;
    savedMetadata.current = undefined;
    uploadedFiles.current.clear();
    editRevision.current = letter.revision;
    saveOperation.current = crypto.randomUUID();
    setEditingId(letter.id);
    setEditingLetter(letter);
    setForm(letterForm(letter));
    setMailingDraft(letter.mailingRecipients ?? undefined);
    setManualRecipientChoice("hidden");
    setManualRecipientError("");
    setError("");
    setSelectedId("");
    setFormOpen(true);
  };

  const save = async (submit = false) => {
    if (readOnly) { setError("AI Referent временно доступен только для просмотра."); return; }
    if (busyRef.current) return;
    let effectiveForm = form;
    if (form.workflowKind === "delivery" && !form.mailingRecipients && addressListInput) {
      if (parsedAddresses.invalid) { setError(`Проверьте адрес ${parsedAddresses.invalid}.`); return; }
      if (parsedAddresses.addresses.length > 50) { setError("В рассылке может быть до 50 адресатов."); return; }
      if (parsedAddresses.addresses.length >= 2) {
        if (!authority?.mailingEnabled) { setError("Рассылка временно недоступна."); return; }
        effectiveForm = { ...form, recipientAddress: parsedAddresses.addresses[0] ?? "", recipientOrganization: form.recipientOrganization.trim() || parsedAddresses.addresses[0] || "", mailingRecipients: parsedAddresses.addresses.map((address) => ({
          address, organization: form.recipientOrganization.trim() || address, route: emailRoute(address),
        })) };
      } else if (parsedAddresses.addresses.length === 1) {
        effectiveForm = { ...form, recipientAddress: parsedAddresses.addresses[0] ?? "" };
      }
    }
    if (form.mailingRecipients && form.mailingRecipients.length < 2) {
      setError("Добавьте хотя бы двух получателей рассылки."); return;
    }
    if (needsManualRecipientChoice) {
      setError("Выберите, сохранять ли новый адрес в общий справочник."); return;
    }
    if (form.file && activeCheck?.result?.status !== "passed") { setError("Дождитесь успешной проверки DOCX роботом."); return; }
    if (form.workflowKind === "delivery" && form.reviewerUserId === boburId && !form.finalReviewerUserId) { setError("Выберите предварительного согласующего перед Бобуром."); return; }
    if (submit) {
      if (formSignatureMismatch) { setError("В DOCX не найдено место для подписи выбранного руководителя. Проверьте документ или выбор согласующего."); return; }
      if (reviewersLoading || reviewersError) { setError("Дождитесь загрузки списка согласующих или повторите её."); return; }
      if (!reviewers.some((person) => person.id === form.reviewerUserId)) { setError("Выберите согласующего."); return; }
      if (form.workflowKind === "delivery" && !effectiveForm.mailingRecipients && (!form.recipientOrganization.trim() || !effectiveForm.recipientAddress.trim())) { setError("Укажите организацию и адрес получателя."); return; }
      if (!form.file && !editingId) { setError("Приложите основной документ DOCX."); return; }
    }
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const existing = Boolean(editingId);
      const fingerprint = JSON.stringify(formPayload(effectiveForm));
      const saved = savedMetadata.current?.fingerprint === fingerprint
        ? await loadAIReferentLetter(token, savedMetadata.current.id)
        : existing
        ? await updateAIReferentLetter(token, editingId, { ...formPayload(effectiveForm), operationId: saveOperation.current }, editRevision.current)
        : await createAIReferentLetter(token, { ...formPayload(effectiveForm), operationId: saveOperation.current });
      savedMetadata.current = { id: saved.id, fingerprint };
      editRevision.current = saved.revision;
      saveOperation.current = crypto.randomUUID();
      if (!editingId) {
        setEditingId(saved.id);
        setRegistry((current) => current ? {
          ...current,
          totalCount: current.totalCount + 1,
          letters: [saved, ...current.letters],
        } : { letters: [saved], totalCount: 1, pendingReviewCount: 0, readyCount: 0, sentCount: 0, signedCount: 0 });
      }
      if (form.file && !uploadedFiles.current.has(form.file)) {
        await uploadWorkspaceAttachment(
          token,
          "ai_referent_letter",
          saved.id,
          form.file,
          "primary",
          undefined,
          saved.revision,
        );
        uploadedFiles.current.add(form.file);
        const uploaded = await loadAIReferentLetter(token, saved.id);
        editRevision.current = uploaded.revision;
        setEditingLetter(uploaded);
        replaceLetter(uploaded);
      } else if (existing) {
        replaceLetter(saved);
      }
      for (const file of form.additionalFiles ?? []) {
        if (uploadedFiles.current.has(file)) continue;
        await uploadWorkspaceAttachment(token, "ai_referent_letter", saved.id, file, "additional", undefined, editRevision.current);
        uploadedFiles.current.add(file);
        const uploaded = await loadAIReferentLetter(token, saved.id);
        editRevision.current = uploaded.revision;
        setEditingLetter(uploaded);
      }
      const completed = await loadAIReferentLetter(token, saved.id);
      replaceLetter(completed);
      editRevision.current = completed.revision;
      setRegisterKind(form.workflowKind === "sign_only" ? "sign_only" : "outgoing");
      setFilter("all");
      setPage(0);
      setSelectedId(saved.id);
      setFormOpen(false);
      savedMetadata.current = undefined;
      if (submit) {
        if (!completed.availableActions.includes("submit")) {
          setError(completed.submissionBlockReason || "Черновик сохранён. Проверьте документ, получателя и согласующего перед отправкой.");
        } else {
          const submitted = await actOnAIReferentLetter(token, completed, "submit", "", crypto.randomUUID());
          replaceLetter(submitted);
          void refresh();
        }
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить письмо.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const act = async (
    letter: AIReferentLetter, action: AIReferentAction, recipientId?: string, comment = decisionComment,
  ) => {
    if (readOnly) { setError("AI Referent временно доступен только для просмотра."); return false; }
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const updated = await actOnAIReferentLetter(
        token, letter, action, comment, crypto.randomUUID(),
        action === "return_for_revision" ? selectedAudio?.id : undefined,
        ...(recipientId ? [recipientId] as const : []),
      );
      replaceLetter(updated);
      setDecisionComment("");
      setDecisionAudio(undefined);
      setConfirmAction(undefined);
      void refresh();
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось выполнить действие.");
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const download = async (attachmentId: string, fileName: string) => {
    setError("");
    try {
      const blob = await downloadWorkspaceAttachment(token, attachmentId);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось скачать файл.");
    }
  };

  const selectedAdditionalFiles = form.additionalFiles ?? [];
  const primaryDocument = selected?.attachments.find((attachment) => attachment.documentRole === "primary");
  const showFinalPdf = async (letter: AIReferentLetter, mode: "preview" | "download") => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError("");
    try {
      const packet = await loadAIReferentPacket(token, "outgoing", letter.id);
      const pdf = packet.files.find(entry => entry.id === letter.finalPdfFileId && entry.source === "packet");
      if (!pdf) throw new Error("Итоговый PDF ещё недоступен. Обновите письмо.");
      if (mode === "preview") setLetterPreview({ ownerId: letter.id, file: pdf });
      else saveReferentBlob(await downloadAIReferentPacket(token, "outgoing", letter.id, pdf), referentDownloadName(letter.displayNumber || letter.subject || "Подписанное письмо", "pdf"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось открыть PDF.");
    } finally { busyRef.current = false; setBusy(false); }
  };
  const visibleDocumentCount = selected?.workflowKind === "delivery" && selected.finalPdfFileId
    ? 1 + (selected.attachments.filter((attachment) => attachment.documentRole !== "primary").length)
    : selected?.attachments.length ?? 0;
  const registerOptions: { key: RegisterKind; label: string }[] = [
    { key: "outgoing", label: "Исходящие" }, { key: "sign_only", label: "На подпись" },
  ];
  if (canAdmin) registerOptions.push({ key: "settings", label: "Согласующие" });
  if (visibility?.canManageVisibility) registerOptions.push({ key: "visibility", label: "Видимость писем" });
  if (canAdmin) registerOptions.push({ key: "addresses", label: "Адресная книга" });
  if (visibility?.canViewJournals) registerOptions.push({ key: "archive", label: "Архив и журналы" });
  if (canIncoming) {
    const incoming = { key: "incoming" as const, label: "Входящие" };
    if (preferOutgoing) registerOptions.push(incoming); else registerOptions.unshift(incoming);
  }
  registerOptions.push({ key: "telegram", label: "Мой Telegram" });
  const selectRegister = (next: RegisterKind) => {
    setRegisterKind(next);
    if (next === "outgoing" || next === "sign_only") { setFilter("all"); setPage(0); }
  };
  return (
    <section data-dialog-only={dialogOnly || undefined} className="workspace-view workspace-queue ai-referent-view" aria-label="AI Referent">
{!dialogOnly && <>
      <header className="ai-referent-header ws-illustrated-header ws-section-header">
        <div className="ws-illustrated-header-copy">
          <span className="view-kicker">Единая корреспонденция</span>
          <h1>AI Referent</h1>
          <p>Письма, согласования и архив — в одном рабочем пространстве.</p>
        </div>
        {canCreate && !readOnly ? <div className="ai-referent-register-actions">
          <Button className="ai-referent-register-action primary" appearance="primary" aria-label="Новое письмо" icon={<Add20Regular />} onClick={() => openCreate("delivery")}><span className="ai-referent-create-full">Новое письмо</span><span className="ai-referent-create-short" aria-hidden="true">Письмо</span></Button>
          <Button className="ai-referent-register-action secondary" appearance="secondary" icon={<Document20Regular />} onClick={() => openCreate("sign_only")}>На подпись</Button>
        </div> : null}
        <div className="ai-referent-header-art ws-illustrated-header-art" aria-hidden="true">
          <MailInbox48Regular className="ai-referent-header-mail mail-inbox" />
          <Mail32Regular className="ai-referent-header-mail mail-main" />
          <MailMultiple32Regular className="ai-referent-header-mail mail-stack" />
          <MailArrowForward20Regular className="ai-referent-header-mail mail-forward" />
          <Mail24Regular className="ai-referent-header-mail mail-edge" />
        </div>
      </header>

      {readOnly ? <WorkspaceNotice tone="info" className="ai-referent-readonly" role="status">
        {authorityError ? `Режим только для просмотра: ${authorityError}` : authority?.detail || "Проверяем связь с роботом. Пока изменения недоступны."}
      </WorkspaceNotice> : null}

      {(registerKind !== "incoming" || visibility || visibilityError) && <div className="ai-referent-register-bar">
        <SlidingSegmented className="ai-referent-register-tabs" role="tablist" aria-label="Реестры корреспонденции">
          {registerOptions.map(option => <button key={option.key} type="button" role="tab" aria-selected={registerKind === option.key}
            className={registerKind === option.key ? "active" : ""} onClick={() => selectRegister(option.key)}>{option.label}</button>)}
        </SlidingSegmented>
        <label className="ai-referent-register-select"><span className="sr-only">Раздел AI Referent</span>
          <select aria-label="Раздел AI Referent" value={registerKind} onChange={event => {
            const next = registerOptions.find(option => option.key === event.target.value); if (next) selectRegister(next.key);
          }}>{registerOptions.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}</select>
        </label>
        <div ref={setRegisterToolbarTarget} className="ai-referent-register-tools" />
      </div>}

      {visibilityError ? <WorkspaceNotice tone="error" className="ai-referent-feedback" role="alert" actions={<><Button onClick={() => setVisibilityAttempt((value) => value + 1)}>Повторить проверку доступа</Button></>}>{visibilityError} </WorkspaceNotice> : null}
      {registerKind === "settings" && canAdmin ? <AIReferentSettings token={token} people={people} readOnly={readOnly} /> :
        registerKind === "visibility" && visibility?.canManageVisibility ? <AIReferentIncomingAccess token={token} people={people} /> :
        registerKind === "addresses" && canAdmin ? <AIReferentAddressBook token={token} readOnly={readOnly} /> :
        registerKind === "archive" && visibility?.canViewJournals ? <AIReferentArchive token={token} toolbarTarget={registerToolbarTarget} /> :
        registerKind === "telegram" ? <AIReferentTelegram token={token} /> :
        registerKind === "incoming" ? (canIncoming ? <>
          {visibility?.incomingMode === "assigned" ? <WorkspaceNotice tone="info" className="ai-referent-readonly">Здесь только письма, назначенные вам роботом Exat. Общий журнал скрыт.</WorkspaceNotice> : null}
          <AIReferentIncomingRegister key={`${visibility?.incomingMode}:${visibility?.revision}:${focusRevision}`} token={token} focusLetterId={focusIncomingId} toolbarTarget={registerToolbarTarget} />
        </> : <LoadingSkeleton layout="lines" rows={1} label="Проверяем доступ к входящим" />) : (
        <div className="ai-referent-page ai-referent-outgoing-page" key={registerKind}>

      <section className="ai-referent-summary" aria-label={registerKind === "sign_only" ? "Сводка заявок на подпись" : "Сводка исходящих писем"}>
        <button type="button" className="primary" aria-pressed={filter === "pending_review"} onClick={() => { setFilter("pending_review"); setPage(0); }}>
          <span>Ожидают решения</span><strong>{registry ? registry.pendingReviewCount : <SkeletonBlock width="32px" height="1em" />}</strong>
          <small>Открыть очередь согласования</small>
        </button>
        <button type="button" aria-pressed={filter === "all"} onClick={() => { setFilter("all"); setPage(0); }}>
          <strong>{registry ? registry.totalCount : <SkeletonBlock width="32px" height="1em" />}</strong><span>{registerKind === "sign_only" ? "пакетов на подпись" : "всего писем"}</span>
        </button>
        <button type="button" aria-pressed={filter === (registerKind === "sign_only" ? "queued" : "approved")} onClick={() => { setFilter(registerKind === "sign_only" ? "queued" : "approved"); setPage(0); }}>
          <strong>{registry ? registry.readyCount : <SkeletonBlock width="32px" height="1em" />}</strong><span>{registerKind === "sign_only" ? "готовятся роботом" : "готовы к отправке"}</span>
        </button>
        <button type="button" aria-pressed={filter === (registerKind === "sign_only" ? "signed" : "sent")} onClick={() => { setFilter(registerKind === "sign_only" ? "signed" : "sent"); setPage(0); }}>
          <strong>{registry ? (registerKind === "sign_only" ? registry.signedCount ?? 0 : registry.sentCount ?? 0) : <SkeletonBlock width="32px" height="1em" />}</strong><span>{registerKind === "sign_only" ? "подписано" : "отправлено"}</span>
        </button>
      </section>

      <div className={`ai-referent-toolbar ${registerKind === "outgoing" ? "ai-referent-outgoing-toolbar" : ""}`}>
      {registerKind === "outgoing" ? <div className="ai-referent-participation-bar" title={participationHint}>
        <SlidingSegmented className="ai-referent-filters ai-referent-participation-switch" role="group" aria-label="Участие в исходящих письмах" aria-describedby={participationHintId}>
          {([ ["mine", "Мои"], ["all", "Все"] ] as const).map(([value, label]) =>
            <button type="button" key={value} className={participation === value ? "active" : ""}
              aria-pressed={participation === value} onClick={() => {
                if (value === participation) return;
                requestSequence.current += 1;
                setRegistry(undefined); setRegistryError(""); setLoading(true);
                setParticipation(value); setPage(0);
              }}>{label}</button>)}
        </SlidingSegmented>
        <span className="sr-only" id={participationHintId}>{participationHint}</span>
      </div> : null}
        <AIReferentGooeySearch
          ariaLabel={registerKind === "sign_only" ? "Поиск пакетов на подпись" : "Поиск исходящих писем"}
          placeholder="Номер, тема, организация или сотрудник"
          value={query}
          onValueChange={(value) => { setQuery(value); setPage(0); }}
        />
        <div className="ai-referent-toolbar-actions">
          <div className="ai-referent-filters" role="group" aria-label="Фильтр писем">
            {([
              ["all", registerKind === "outgoing" ? "Все статусы" : "Все"],
              ["draft", "Черновики"],
              ["pending_review", "На согласовании"],
              ["needs_revision", "Доработка"],
              [registerKind === "sign_only" ? "signed" : "sent", registerKind === "sign_only" ? "Подписанные" : "Отправленные"],
            ] as const).map(([key, label]) => (
              <button
                type="button"
                key={key}
                className={filter === key ? "active" : ""}
                aria-pressed={filter === key}
                onClick={() => { setFilter(key); setPage(0); }}
              >
                {label}
              </button>
            ))}
          </div>
          <AIReferentToolbarActions target={registerToolbarTarget}><Button
            appearance="subtle"
            icon={<ArrowClockwise20Regular />}
            disabled={loading || busy}
            onClick={() => void refresh()}
          >
            Обновить
          </Button></AIReferentToolbarActions>
        </div>
      </div>

      <div className="ai-referent-list-bar">
        <span className="ai-referent-list-count">{registry ? `Найдено ${registry.totalCount}` : loading ? "Загружаем письма…" : "—"}</span>
        <AIReferentPagination label="Страницы исходящих писем" page={page} loading={loading}
          hasNext={(registry?.letters.length ?? 0) >= 50} onPageChange={setPage} />
      </div>
      {registryError ? <WorkspaceNotice tone="error" className="ai-referent-feedback" role="alert">{registryError}</WorkspaceNotice> : null}
      {error ? <WorkspaceNotice tone="error" className="ai-referent-feedback" role="alert">{error}</WorkspaceNotice> : null}
      {loading && !registry ? <LoadingSkeleton className="ai-referent-list" layout="custom" label="Загружаем письма" delayed={false}>
        {Array.from({ length: 7 }, (_, index) => <div className="ai-referent-row" key={index}>
          <SkeletonBlock width="90%" height="24px" />
          <span className="ai-referent-row-main ws-skeleton-copy"><SkeletonBlock width="78%" /><SkeletonBlock width="60%" /></span>
          <span className="ai-referent-row-person ws-skeleton-copy"><SkeletonBlock width="40%" /><SkeletonBlock width="80%" /></span>
          <span className="ai-referent-row-person ws-skeleton-copy"><SkeletonBlock width="65%" /><SkeletonBlock width="80%" /></span>
          <span className="ai-referent-row-number ws-skeleton-copy"><SkeletonBlock width="80%" /><SkeletonBlock width="65%" /></span>
          <SkeletonBlock width="20px" height="20px" />
        </div>)}
      </LoadingSkeleton> : null}
      {registry && !registryError && visibleLetters.length === 0 ? (
        <div className="ai-referent-empty">
          <Mail24Regular />
          <h2>{query || filter !== "all" ? "Письма не найдены" : personalOutgoing ? "Писем с вашим участием пока нет" : "Исходящих писем пока нет"}</h2>
          <p>{query || filter !== "all" ? "Попробуйте другой запрос или фильтр." : personalOutgoing ? "Здесь появятся письма, где вы автор или согласующий. Выберите «Все», чтобы посмотреть доступный общий список." : "Создайте первое письмо, чтобы начать согласование."}</p>
        </div>
      ) : null}
      {visibleLetters.length > 0 ? (
        <div className="ai-referent-list" role="region" aria-label="Исходящие письма" tabIndex={0} aria-busy={loading}>
          {visibleLetters.map((letter) => (
            <button
              type="button"
              key={letter.id}
              className="ai-referent-row"
              onClick={() => { setSelectedId(letter.id); setDetailTab("overview"); setDecisionComment(""); setError(""); }}
            >
              <span className={`ai-referent-status status-${letter.status}`}>
                {letter.mailingRecipients && letter.status === "failed" && letter.finalPdfFileId ? "Завершено с исключениями" : statusLabels[letter.status]}
              </span>
              <span className="ai-referent-row-main">
                <strong>{letter.subject}</strong>
                <small>{letter.workflowKind === "sign_only" ? "Без отправки адресату · каждая страница — отдельный PDF" : letter.recipientOrganization}</small>
              </span>
              <span className="ai-referent-row-person">
                <small>Автор</small><EmployeeProfileLink
                  userId={letter.createdByUserId}
                  personName={letter.createdByName}
                >{letter.createdByName}</EmployeeProfileLink>
              </span>
              <span className="ai-referent-row-person">
                <small>Согласующий</small><EmployeeProfileLink
                  userId={letter.reviewerUserId ?? undefined}
                  personName={letter.reviewerName ?? "Не назначен"}
                >{letter.reviewerName ?? "Не назначен"}</EmployeeProfileLink>
              </span>
              <span className="ai-referent-row-number">
                <strong>{letter.displayNumber ?? (letter.workflowKind === "sign_only" ? "На подпись" : "Без номера")}</strong>
                <small>{dateTime(letter.updatedAt)}</small>
              </span>
              <Open20Regular aria-hidden="true" />
            </button>
          ))}
        </div>
      ) : null}
        </div>
      )}


</>}
      <Dialog open={formOpen} onAfterClose={() => { if (dialogOnly && !selectedId) onDialogClose?.(); }} onOpenChange={(_event, data) => { if (!busy && !manualRecipientBusy) setFormOpen(data.open); }}>
        <DialogSurface className="ai-referent-form-dialog">
          <DialogBody>
            <DialogTitle
              action={(
                <DialogTrigger action="close" disableButtonEnhancement>
                  <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Закрыть" />
                </DialogTrigger>
              )}
            >
              {form.workflowKind === "sign_only" ? (editingId ? "Редактировать заявку на подпись" : "Подписать без отправки") : (editingId ? "Редактировать письмо" : "Новое исходящее письмо")}
            </DialogTitle>
            <DialogContent>
              <div className="ai-referent-form">
                <label>Тема письма (необязательно)<Input maxLength={300} placeholder="Если пропустить — исходящий номер" value={form.subject} onChange={(_e, d) => setForm((current) => ({ ...current, subject: d.value }))} /></label>
                <small>Оставьте пустой — робот использует исходящий номер. Введённая тема уйдёт без добавления номера.</small>
                {form.workflowKind === "sign_only" ? <p className="ai-referent-sign-hint">Загрузите DOCX, выберите одного согласующего. После его решения робот вернёт каждый лист отдельным подписанным PDF. Адресатам письма не отправляются.</p> : null}
                {form.workflowKind === "delivery" && authority?.mailingEnabled && !editingId && !form.mailingRecipients ? <Button appearance="subtle" disabled={busy || manualRecipientBusy} onClick={() => {
                  if (parsedAddresses.invalid && form.recipientAddress.trim()) { setError(`Проверьте адрес ${parsedAddresses.invalid}.`); return; }
                  const current = parsedAddresses.addresses.map((address) => ({ address, organization: form.recipientOrganization.trim() || address, route: emailRoute(address) }));
                  const existing = mailingDraft ?? [];
                  const seen = new Set(existing.map((item) => item.address.toLowerCase()));
                  const recipients = [...existing, ...current.filter((item) => !seen.has(item.address.toLowerCase()))];
                  setMailingDraft(recipients);
                  setForm((value) => ({ ...value, mailingRecipients: recipients }));
                  setError("");
                }}>Добавить адресатов из справочника</Button> : null}
                {mailingDraft ? <div hidden={!form.mailingRecipients}><AIReferentMailingEditor
                  token={token}
                  recipients={mailingDraft}
                  onChange={(mailingRecipients) => { setMailingDraft(mailingRecipients); setForm((current) => ({ ...current, mailingRecipients })); }}
                  disabled={busy || readOnly}
                /></div> : null}
                {form.workflowKind === "delivery" && form.mailingRecipients && !editingId ? <Button appearance="subtle" disabled={busy || manualRecipientBusy} onClick={() => setForm((current) => ({ ...current, mailingRecipients: undefined }))}>Вернуться к обычному вводу</Button> : null}
                {form.workflowKind === "delivery" && !form.mailingRecipients && mailingDraft?.length ? <small>Список из редактора сохранён в форме, но не входит в это письмо. Чтобы использовать его, откройте редактор адресатов.</small> : null}
                {form.workflowKind === "delivery" ? <div hidden={Boolean(form.mailingRecipients)}><AIReferentRecipientPicker
                  token={token}
                  organization={form.recipientOrganization}
                  address={form.recipientAddress}
                  onSelect={(recipient) => { setManualRecipientChoice("hidden"); setManualRecipientError(""); setForm((current) => ({
                    ...current,
                    recipientOrganization: recipient.addressBookOrganization || recipient.name,
                    recipientAddress: recipient.addresses[0] || "",
                    route: addressRoute(recipient.addresses[0] || "") ?? recipient.route,
                  })); }}
                  onManualChange={(recipientOrganization, recipientAddress) => { setManualRecipientChoice(canCreate ? "ask" : "declined"); setManualRecipientError(""); setForm((current) => ({
                    ...current, recipientOrganization, recipientAddress,
                    route: addressRoute(recipientAddress) ?? current.route,
                  })); }}
                /></div> : null}
                {form.workflowKind === "delivery" && autoMailing ? <small aria-live="polite">Рассылка · адресатов: {parsedAddresses.addresses.length}</small> : null}
                {form.workflowKind === "delivery" && autoMailing ? <small>Канал отправки определяется по адресу каждого получателя.</small> : null}
                {form.workflowKind === "delivery" && !form.mailingRecipients && manualRecipientChoice !== "hidden" && requiredRoute && form.recipientOrganization.trim().length >= 2 ? <div className="ai-referent-manual-save" role="group" aria-label="Сохранение нового адресата">
                  <strong>Сохранить введённый адрес в справочник?</strong>
                  <small>«{form.recipientOrganization.trim()}» · {singleAddress} — будет доступен всем сотрудникам и в Telegram-боте после синхронизации.</small>
                  {manualRecipientChoice === "ask" ? <div>
                    <Button size="small" appearance="primary" disabled={manualRecipientBusy || readOnly} onClick={() => {
                      setManualRecipientBusy(true); setManualRecipientError("");
                      void addAIReferentManualRecipient(token, { name: form.recipientOrganization.trim(), address: singleAddress, categoryKey: "other" })
                        .then(() => setManualRecipientChoice("saved"))
                        .catch((reason: unknown) => setManualRecipientError(reason instanceof Error ? reason.message : "Не удалось добавить адрес."))
                        .finally(() => setManualRecipientBusy(false));
                    }}>{manualRecipientBusy ? "Сохраняем…" : "Да, сохранить для всех"}</Button>
                    <Button size="small" disabled={manualRecipientBusy} onClick={() => { setManualRecipientChoice("declined"); setManualRecipientError(""); }}>Нет, только для письма</Button>
                  </div> : <span role="status">{manualRecipientChoice === "saved" ? "Адрес сохранён в общем справочнике." : "Адрес останется только в этом письме."}</span>}
                  {manualRecipientError ? <span role="alert">{manualRecipientError}</span> : null}
                </div> : null}
                <div className="ai-referent-form-grid">
                  {form.workflowKind === "delivery" && !form.mailingRecipients && !autoMailing ? <div className="ai-referent-select-field"><span id="referent-route-label">Канал отправки</span><Select aria-labelledby="referent-route-label" value={requiredRoute ?? form.route} onChange={(event) => setForm((current) => ({ ...current, route: requiredRoute ?? event.target.value as LetterForm["route"] }))}><option value="exat" disabled={requiredRoute === "webmail"}>E-XAT</option><option value="webmail" disabled={requiredRoute === "exat"}>Webmail</option></Select></div> : null}
                  <div className="ai-referent-select-field"><span id="referent-reviewer-label">Согласующий</span><Select aria-labelledby="referent-reviewer-label" disabled={busy || reviewersLoading || Boolean(reviewersError)} value={form.reviewerUserId} onChange={(event) => setForm((current) => ({ ...current, reviewerUserId: event.target.value, finalReviewerUserId: "" }))}><option value="">{reviewersLoading ? "Загружаем согласующих…" : "Не назначен"}</option>{reviewers.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}</Select></div>
                </div>
                {form.workflowKind === "delivery" && !form.mailingRecipients && requiredRoute ? <small>Канал определён адресом: {requiredRoute === "exat" ? "адреса @exat.uz принимаются через E-XAT." : "этот адрес принимает письма через Webmail."}</small> : null}
                {reviewersError || (!reviewersLoading && reviewers.length === 0) ? <WorkspaceNotice tone="warning" className="ai-referent-preflight" role="alert" actions={<><Button disabled={reviewersLoading} onClick={() => setReviewersAttempt((attempt) => attempt + 1)}>Обновить согласующих</Button></>}><span>{reviewersError || "Нет доступных согласующих. Попросите администратора проверить их настройки."}</span></WorkspaceNotice> : null}
                {form.workflowKind === "delivery" && boburId && form.reviewerUserId === boburId ? <div className="ai-referent-select-field"><span id="referent-preliminary-label">Предварительный согласующий — до Бобура · обязательно</span><Select aria-labelledby="referent-preliminary-label" required value={form.finalReviewerUserId} onChange={(event) => setForm((current) => ({ ...current, finalReviewerUserId: event.target.value }))}><option value="" disabled>Выберите предварительного согласующего</option>{reviewers.filter((person) => person.id !== boburId).map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}</Select></div> : null}
                <label>Служебная заметка<Textarea resize="vertical" value={form.note} onChange={(_e, d) => setForm((current) => ({ ...current, note: d.value }))} /></label>
                <WorkspaceFileDropzone
                  label="Основной документ"
                  hint={savedPrimary ? "Прежнее письмо сохранено. Выбирайте новый DOCX только для замены." : "Письмо в формате DOCX"}
                  actionLabel={form.file || savedPrimary ? "Заменить DOCX" : "Выбрать DOCX"}
                  files={form.file ? [form.file] : []}
                  showSelectedFiles={false}
                  accept=".docx"
                  disabled={busy}
                  emphasized
                  icon={<Document20Regular aria-hidden="true" />}
                  ariaLabel="Выбрать основной документ DOCX"
                  onFiles={(files) => selectDocument(files[0])}
                />
                {form.file ? <ul className="ai-referent-attachments" aria-label="Выбранное письмо"><li>
                  <Button appearance="subtle" className="ai-referent-file-name" title={form.file.name} disabled={busy} onClick={() => setLocalPreview(form.file)} aria-label={`Открыть выбранное письмо ${form.file.name}`}>{form.file.name}</Button>
                  <Button appearance="subtle" icon={<Open20Regular />} disabled={busy} onClick={() => setLocalPreview(form.file)} aria-label={`Просмотреть выбранное письмо ${form.file.name}`} />
                </li></ul> : null}
                {savedPrimary ? <ul className="ai-referent-attachments" aria-label="Сохранённое письмо"><li>
                  <span title={savedPrimary.fileName}>{savedPrimary.fileName}<small>{form.file ? "Будет заменено выбранным DOCX после сохранения." : "Прикреплено к черновику — повторная загрузка не нужна."}</small></span>
                  {onPreviewAttachment && <Button disabled={busy} onClick={() => onPreviewAttachment(savedPrimary)} aria-label={`Открыть ${savedPrimary.fileName}`}>Открыть</Button>}
                  <Button disabled={busy} icon={<ArrowDownload20Regular />} onClick={() => void download(savedPrimary.id, savedPrimary.fileName)} aria-label={`Скачать ${savedPrimary.fileName}`}>Скачать</Button>
                </li></ul> : null}
                {form.file ? <WorkspaceNotice className="ai-referent-preflight" role="status" aria-live="polite"
                  tone={activeCheck?.error || activeCheck?.result?.status === "failed" ? "error" : checkingFile ? "info" : formSignatureMismatch ? "warning" : "success"}
                  icon={checkingFile ? <Spinner size="tiny" /> : undefined}>
                  {activeCheck?.error || activeCheck?.result?.status === "failed" ? <><p>{activeCheck.error || activeCheck.result?.detail}</p><Button onClick={() => { setDocumentCheck(undefined); setCheckAttempt((attempt) => attempt + 1); }}>Повторить проверку</Button></> : checkingFile ? <span>Подождите: робот проверяет форматирование и место для подписи.<small>Проверка выполняется на ПК референта. Если он выключен, письмо останется в ожидании.</small></span> : formSignatureMismatch ? <span>Форматирование проверено, но подпись не соответствует выбранному руководителю.</span> : <span>С письмом всё в порядке.<small>Место для подписи найдено. Соответствие выбранному руководителю проверяется перед согласованием.</small></span>}
                </WorkspaceNotice> : null}
                {formSignatureMismatch ? <WorkspaceNotice tone="error" className="ai-referent-feedback" role="alert">В DOCX не найдено место для подписи выбранного руководителя. Проверьте документ или выбор согласующего.</WorkspaceNotice> : null}
                {form.workflowKind === "delivery" ? <><WorkspaceFileDropzone
                  label="Дополнительные вложения"
                  hint="Приложения, таблицы и сопроводительные файлы"
                  actionLabel={selectedAdditionalFiles.length ? "Добавить ещё" : "Добавить файлы"}
                  files={[]}
                  multiple
                  disabled={busy}
                  icon={<Attach20Regular aria-hidden="true" />}
                  ariaLabel="Выбрать дополнительные вложения"
                  onFiles={(files) => setForm((current) => ({ ...current, additionalFiles: [...(current.additionalFiles ?? []), ...files] }))}
                />{savedAdditional.length ? <ul className="ai-referent-attachments" aria-label="Сохранённые вложения">{savedAdditional.map((attachment) => <li key={attachment.id}>
                  <span title={attachment.fileName}>{attachment.fileName}<small>Прикреплено к черновику</small></span>
                  {onPreviewAttachment && <Button disabled={busy} onClick={() => onPreviewAttachment(attachment)} aria-label={`Открыть ${attachment.fileName}`}>Открыть</Button>}
                  <Button disabled={busy} icon={<ArrowDownload20Regular />} onClick={() => void download(attachment.id, attachment.fileName)} aria-label={`Скачать ${attachment.fileName}`}>Скачать</Button>
                </li>)}</ul> : null}{selectedAdditionalFiles.length ? <ul className="ai-referent-attachments" aria-label="Добавленные вложения">{selectedAdditionalFiles.map((file, index) => <li key={`${file.name}-${file.lastModified}-${index}`}>
                  <Button appearance="subtle" className="ai-referent-file-name" title={file.name} disabled={busy} onClick={() => setLocalPreview(file)} aria-label={`Открыть выбранное вложение ${file.name}`}>{file.name}</Button>
                  <Button appearance="subtle" icon={<Open20Regular />} disabled={busy} onClick={() => setLocalPreview(file)} aria-label={`Просмотреть выбранное вложение ${file.name}`} />
                  <label className="ai-referent-attachment-action">Заменить<input type="file" disabled={busy} aria-label={`Заменить вложение ${file.name}`} onChange={(event) => { const replacement = event.currentTarget.files?.[0]; if (replacement) setForm((current) => ({ ...current, additionalFiles: (current.additionalFiles ?? []).map((item, position) => position === index ? replacement : item) })); event.currentTarget.value = ""; }} /></label>
                  <button type="button" disabled={busy} onClick={() => setForm((current) => ({ ...current, additionalFiles: (current.additionalFiles ?? []).filter((_, position) => position !== index) }))} aria-label={`Удалить вложение ${file.name}`}>Удалить</button>
                </li>)}</ul> : null}</> : null}
              </div>
            </DialogContent>
            <DialogActions className="ai-referent-form-actions">
              {error ? <WorkspaceNotice tone="error" className="ai-referent-feedback" role="alert">{error}</WorkspaceNotice> : null}
              <Button appearance="secondary" disabled={busy || manualRecipientBusy} onClick={() => setFormOpen(false)}>Отмена</Button>
              <Button appearance="secondary" disabled={readOnly || busy || manualRecipientBusy || needsManualRecipientChoice || Boolean(form.file && activeCheck?.result?.status !== "passed")} onClick={() => void save()}>{busy ? "Сохраняем…" : "Сохранить черновик"}</Button>
              <Button appearance="primary" icon={<Checkmark20Regular />} disabled={readOnly || busy || manualRecipientBusy || needsManualRecipientChoice || reviewersLoading || Boolean(reviewersError) || formSignatureMismatch || Boolean(form.file && activeCheck?.result?.status !== "passed")} onClick={() => void save(true)}>Отправить на согласование</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <Dialog open={Boolean(selectedId)} onAfterOpen={() => focusWorkspaceDialog(detailSurface.current)} onAfterClose={() => { if (!formOpen) onDialogClose?.(); }} onOpenChange={(_event, data) => { if (!data.open && !busy) { setSelectedId(""); setLetterPreview(undefined); } }}>
        <DialogSurface ref={detailSurface} className="ai-referent-detail-dialog">
          {selected ? (
            <DialogBody>
              <DialogTitle
                action={(
                  <DialogTrigger action="close" disableButtonEnhancement>
                    <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Закрыть" />
                  </DialogTrigger>
                )}
              >
                <span className="ai-referent-detail-number">{selected.displayNumber ?? (selected.workflowKind === "sign_only" ? "Подпись без отправки" : "Черновик без номера")}</span>
                {selected.subject || selected.displayNumber || "Тема — исходящий номер"}
              </DialogTitle>
              <DialogContent className="ai-referent-detail-content">
                {readOnly ? <WorkspaceNotice tone="info" className="ai-referent-readonly" role="status">
                  {authorityError ? `Режим только для просмотра: ${authorityError}` : authority?.detail || "Проверяем связь с роботом. Пока изменения недоступны."}
                </WorkspaceNotice> : null}
                <div className="ai-referent-detail-status">
                  <span className={`ai-referent-status status-${selected.status}`}>{selected.mailingRecipients && selected.status === "failed" && selected.finalPdfFileId ? "Завершено с исключениями" : statusLabels[selected.status]}</span>
                  <span>{selected.mailingRecipients ? "Рассылка" : selected.workflowKind === "sign_only" ? "Только подпись · без доставки" : selected.route === "exat" ? "E-XAT" : "Webmail"}</span>
                  <span>Источник: {selected.source === "telegram" ? "Telegram" : selected.source === "import" ? "Архив" : "Workspace"}</span>
                </div>
                {selected.documentCheck && selected.canEdit && !selected.submissionBlockReason && selected.documentCheck.status !== "passed" ? <WorkspaceNotice tone="warning" className="ai-referent-preflight" role="status">{selected.documentCheck.detail || "Робот проверяет DOCX. Согласование станет доступно после успешной проверки."}</WorkspaceNotice> : null}
                {selected.canEdit && selected.submissionBlockReason ? <WorkspaceNotice tone="warning" className="ai-referent-preflight" role="status">{selected.submissionBlockReason}</WorkspaceNotice> : null}
                <SlidingSegmented className="ai-referent-detail-tabs" role="tablist" aria-label="Разделы письма">
                  {([ ["overview", "Обзор"], ["files", `Документы · ${visibleDocumentCount}`], ["history", `История · ${selected.events.length}`] ] as const).map(([key, label]) =>
                    <button type="button" role="tab" key={key} aria-selected={detailTab === key} className={detailTab === key ? "active" : ""} onClick={() => setDetailTab(key)}>{label}</button>)}
                </SlidingSegmented>
                {detailTab === "overview" ? <>
                {selected.finalPdfFileId ? <section className="ai-referent-detail-card"><h3>Письмо · подписанный PDF</h3><p>Это актуальная версия письма. Вложения доступны в пакете документов.</p><Button {...letterPreviewFocusTarget} disabled={busy} onClick={() => void showFinalPdf(selected, "preview")}>Открыть в Workspace</Button><Button disabled={busy} icon={<ArrowDownload20Regular />} onClick={() => void showFinalPdf(selected, "download")}>Скачать подписанное письмо</Button></section> : primaryDocument ? <section className="ai-referent-detail-card"><h3>Письмо · {primaryDocument.fileName}</h3><p>Пока письмо не подписано, доступен исходный документ. После подписи его заменит PDF.</p><Button {...letterPreviewFocusTarget} disabled={busy} onClick={() => setLetterPreview({ ownerId: selected.id, file: { id: primaryDocument.id, name: primaryDocument.fileName, byteSize: primaryDocument.byteSize, sha256: primaryDocument.sha256, createdAt: primaryDocument.createdAt, source: "attachment" } })}>Открыть в Workspace</Button><Button disabled={busy} icon={<ArrowDownload20Regular />} onClick={() => void download(primaryDocument.id, primaryDocument.fileName)}>Скачать письмо</Button></section> : null}
                {selected.mailingRecipients ? <AIReferentMailingResults
                  key={selected.id}
                  recipients={selected.mailingRecipients}
                  actions={readOnly ? [] : selected.availableActions}
                  disabled={busy || readOnly}
                  onAction={(action, recipientId, comment) => act(selected, action, recipientId, comment)}
                /> : selected.workflowKind === "delivery" ? <section className="ai-referent-detail-card ai-referent-recipient">
                  <h3>Получатель</h3>
                  <strong>{selected.recipientOrganization}</strong>
                  <p>{selected.recipientAddress || "Адрес будет уточнён перед отправкой"}</p>
                </section> : null}
                <section className="ai-referent-detail-people">
                  <div><small>Автор</small><EmployeeProfileLink
                    userId={selected.createdByUserId}
                    personName={selected.createdByName}
                  ><strong>{selected.createdByName}</strong></EmployeeProfileLink></div>
                  <div><small>Согласующий</small><EmployeeProfileLink
                    userId={selected.reviewerUserId ?? undefined}
                    personName={selected.reviewerName ?? "Не назначен"}
                  ><strong>{selected.reviewerName ?? "Не назначен"}</strong></EmployeeProfileLink></div>
                </section>
                <section className="ai-referent-detail-card"><h3>Маршрут согласования</h3><p>{selectedReviewRoute || "Согласующий не назначен"}{selected.workflowKind === "delivery" ? " → отправитель (финальная отправка)" : ""}</p></section>
                {selected.note ? <section className="ai-referent-detail-card"><h3>Заметка</h3><p>{selected.note}</p></section> : null}
                </> : null}
                {detailTab === "files" ?
                <section className="ai-referent-detail-section">
                  <h3>Пакет письма <span>{visibleDocumentCount}</span></h3>
                  <p className="ai-referent-muted">Письмо и приложения в одном месте. После подписи исходный DOCX заменяется итоговым PDF.</p>
                  <AIReferentFiles token={token} kind="outgoing" ownerId={selected.id} letterLabel={`${selected.displayNumber ?? (selected.workflowKind === "sign_only" ? "Подпись" : "Черновик")} — ${selected.subject}`} details={[
                    { label: "Получатель", value: selected.recipientOrganization || "Не указан" },
                    { label: "Автор", value: selected.createdByName },
                    { label: "Согласующий", value: selected.reviewerName || "Не назначен" },
                    { label: "Канал", value: selected.workflowKind === "sign_only" ? "Только подпись" : selected.mailingRecipients ? "По списку адресатов" : selected.route === "exat" ? "E-XAT" : "Webmail" },
                    { label: "Статус", value: statusLabels[selected.status] },
                  ]} />
                </section> : null}
                {detailTab === "history" ?
                <section className="ai-referent-detail-section">
                  <h3>Активность</h3>
                  <div className="ai-referent-timeline">
                    {selected.events.map((event) => (
                      <div key={event.id}><i aria-hidden="true" /><span><EmployeeProfileLink
                        userId={event.actorUserId ?? undefined}
                        personName={event.actorName}
                      ><strong>{event.actorName}</strong></EmployeeProfileLink><small>{dateTime(event.createdAt)}</small>
                        {event.recipientId ? <strong>{selected.mailingRecipients?.find((recipient) => recipient.id === event.recipientId)?.address}</strong> : null}
                        <p>{event.comment || statusLabels[event.toStatus ?? selected.status]}</p>{event.audio ? <AIReferentAudioPlayer key={event.audio.id} token={token} audio={event.audio} /> : null}</span></div>
                    ))}
                  </div>
                </section> : null}
                {selected.deliveryError ? <WorkspaceNotice tone="error" role="alert">{selected.deliveryError}</WorkspaceNotice> : null}
                {selected.retryBlockReason ? <WorkspaceNotice tone="warning">{selected.retryBlockReason}</WorkspaceNotice> : null}
                {selected.availableActions.includes("retry_failed_delivery") ? <section className="ai-referent-detail-card">
                  <h3>Повтор без нового согласования</h3>
                  <p>Номер, получатель и согласование сохранятся. Перед повтором проверьте папку отправленных и журнал E-XAT/Webmail: один статус ошибки не доказывает, что адресат не получил письмо.</p>
                  <label className="ai-referent-decision-comment">Результат проверки доставки<Textarea value={decisionComment} disabled={busy} placeholder="Где проверили и как убедились, что письмо не отправлено" onChange={(_e, d) => setDecisionComment(d.value)} /></label>
                </section> : null}
                {selected.canReplaceDocument && !readOnly ? <section className="ai-referent-detail-card">
                  <h3>Замена администратором</h3>
                  <p>Без нового согласования. DOCX получит прежний номер и подпись; готовый PDF будет использован как есть. Проверьте номер, подпись и содержимое.</p>
                  <WorkspaceFileDropzone key={selected.id} label="Новый документ" hint="DOCX или готовый PDF" actionLabel={replacementFile ? "Заменить" : "Выбрать файл"} files={replacementFile ? [replacementFile] : []} accept=".docx,.pdf" icon={<Document20Regular aria-hidden="true" />} ariaLabel="Новый документ администратора" onFiles={(files) => { const file = files[0]; setReplacement(file ? { letterId: selected.id, file } : undefined); }} />
                  <Button disabled={busy || !replacementFile} onClick={() => {
                    if (!replacementFile || busyRef.current) return;
                    busyRef.current = true; setBusy(true); setError("");
                    void uploadWorkspaceAttachment(token, "ai_referent_letter", selected.id, replacementFile, "primary", undefined, selected.revision)
                      .then(() => loadAIReferentLetter(token, selected.id))
                      .then((letter) => { replaceLetter(letter); setReplacement(undefined); })
                      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Не удалось загрузить замену."))
                      .finally(() => { busyRef.current = false; setBusy(false); });
                  }}>Загрузить замену</Button>
                </section> : null}
                {selected.status === "rejected" ? <WorkspaceNotice tone="warning">
                  <strong>Письмо отклонено. Согласование завершено.</strong>
                  <p>{[...selected.events].reverse().find((event) => event.eventType === "letter.reject")?.comment}</p>
                </WorkspaceNotice> : null}
                {!selected.availableActions.includes("retry_failed_delivery") && selected.availableActions.some((action) => ["return_for_revision", "reject", "confirm_sent", "confirm_not_sent"].includes(action)) ? (
                  <label className="ai-referent-decision-comment">Комментарий к решению<Textarea value={decisionComment} onChange={(_e, d) => setDecisionComment(d.value)} /></label>
                ) : null}
                {selected.availableActions.includes("return_for_revision") && !readOnly ? <AIReferentAudioComposer key={`${selected.id}:${selected.revision}`} token={token} letter={selected} disabled={busy} value={selectedAudio} onChange={(audio) => setDecisionAudio(audio ? { letterId: selected.id, revision: selected.revision, audio } : undefined)} /> : null}
                {error && confirmAction !== "retry_failed_delivery" && confirmAction !== "return_for_revision" ? <WorkspaceNotice tone="error" className="ai-referent-feedback" role="alert">{error}</WorkspaceNotice> : null}
                </DialogContent>
                <DialogActions className="ai-referent-detail-actions">
                  {selected.canEdit && !readOnly ? <Button appearance="secondary" onClick={() => openEdit(selected)}>Редактировать</Button> : null}
                  {selected.canDelete && !readOnly ? <Button disabled={busy} onClick={() => setDeleteConfirmation(selected.id)}>Удалить письмо из базы</Button> : null}
                  {selected.canEdit && !readOnly && !selected.availableActions.includes("submit") ? <Button appearance="primary" disabled title={selected.submissionBlockReason || "Заполните письмо и дождитесь проверки DOCX."}>Отправить на согласование</Button> : null}
                  {!readOnly ? selected.availableActions.filter((action) => !isMailingRecipientAction(action)).map((action) => (
                    <Button
                      key={action}
                      ref={action === "return_for_revision" ? returnActionRef : undefined}
                      appearance={action === "approve" || action === "queue_delivery" || action === "submit" ? "primary" : "secondary"}
                      icon={action === "approve" ? <Checkmark20Regular /> : undefined}
                      disabled={busy || (action === "retry_failed_delivery" && decisionComment.trim().length < 12) || (["reject", "confirm_sent", "confirm_not_sent"].includes(action) && decisionComment.trim().length < 3)}
                      onClick={() => (selected.mailingRecipients && action === "release_delivery") || ["return_for_revision", "reject", "send", "cancel", "stop_mailing", "confirm_sent", "confirm_not_sent", "mark_sent", "replace_document", "prepare_replacement", "retry_failed_delivery"].includes(action) ? setConfirmAction(action) : void act(selected, action)}
                    >
                      {selected.workflowKind === "sign_only" ? ({ submit: "Отправить на подпись", approve: "Одобрить подпись", retry_delivery: "Повторить подпись", cancel: "Отменить заявку" } as Partial<Record<AIReferentAction, string>>)[action] ?? actionLabels[action] : selected.mailingRecipients && action === "release_delivery" ? "Подтвердить PDF рассылки" : actionLabels[action]}
                    </Button>
                  )) : null}
                </DialogActions>
                <div className="ai-referent-detail-confirmations">
                {!readOnly && deleteConfirmation === selected.id ? <section className="ai-referent-detail-card" aria-label="Подтверждение удаления"><p>Удалить письмо из общей базы Workspace, Telegram и локального журнала Exat? Для подготовленного письма робот сначала завершит очистку. Удаление записи не отзывает уже доставленное письмо у адресата. Журнал удаления и резервные файлы сохранятся.</p><Button disabled={busy} onClick={() => {
                  if (busyRef.current) return;
                  busyRef.current = true; setBusy(true); setError("");
                  void deleteAIReferentLetter(token, selected).then(() => { setSelectedId(""); setDeleteConfirmation(""); void refresh(); })
                    .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Не удалось удалить письмо."))
                    .finally(() => { busyRef.current = false; setBusy(false); });
                }}>Подтвердить удаление</Button><Button disabled={busy} onClick={() => setDeleteConfirmation("")}>Не удалять</Button></section> : null}
                {!readOnly && confirmAction && selected.availableActions.includes(confirmAction) ? <div className="ai-referent-detail-card" role="group" aria-label="Подтверждение действия">
                  {["retry_failed_delivery", "return_for_revision"].includes(confirmAction) && error ? <WorkspaceNotice tone="error" role="alert">{error}</WorkspaceNotice> : null}
                  {confirmAction === "return_for_revision" ? <>
                    <p id="ai-referent-return-hint">Укажите причину возврата: не менее 3 символов или голосовой комментарий. Автор получит письмо на доработку, после исправления согласование начнётся заново.</p>
                    <label className="ai-referent-decision-comment">Причина возврата на доработку<Textarea autoFocus value={decisionComment} disabled={busy} maxLength={2000} aria-describedby="ai-referent-return-hint" onChange={(_e, d) => setDecisionComment(d.value)} /></label>
                  </> : <>
                  <p>{confirmAction === "stop_mailing" ? "Остановить отправки, которые ещё стоят в очереди?" : confirmAction === "release_delivery" ? "Подтвердить итоговый PDF, приложения и список адресатов для отправки референтом?" : confirmAction === "send" && selected.mailingRecipients ? "Поставить в очередь отдельную отправку каждому адресату утверждённого списка?" : confirmAction === "reject" ? "Отклонить письмо окончательно? Согласование завершится без отправки и возврата на доработку. Автор получит уведомление с указанной причиной." : confirmAction === "retry_failed_delivery" ? `Повторить подготовку отправки письма ${selected.displayNumber ?? ""} для ${selected.recipientOrganization} (${selected.recipientAddress}) без нового согласования? Проверка: ${decisionComment.trim().replace(/[.!?]+$/, "")}. Если подписанный PDF уже готов и на ПК референта включена отправка, робот может отправить письмо адресату. При неизвестном результате повтор будет запрещён.` : confirmAction === "send" ? "Робот отправит письмо внешнему получателю. Подтверждаете?" : confirmAction === "prepare_replacement" ? "Применить замену без повторного согласования? Номер сохранится. Готовый PDF используется как есть — проверьте подпись и содержимое." : confirmAction === "replace_document" ? "Робот закроет подготовленное окно. Затем вы сможете заменить документ без повторного согласования." : confirmAction === "mark_sent" ? "Подтверждаете, что письмо уже отправлено вручную? Робот запишет результат без повторной отправки." : "Подтвердите изменение состояния письма."}</p>
                  </>}
                  <div className={confirmAction === "return_for_revision" ? "ai-referent-return-actions" : undefined}>
                  <Button appearance="primary" disabled={busy || (confirmAction === "return_for_revision" && decisionComment.trim().length < 3 && !selectedAudio) || (confirmAction === "reject" && decisionComment.trim().length < 3) || (confirmAction === "retry_failed_delivery" && decisionComment.trim().length < 12)} onClick={() => void act(selected, confirmAction)}>{confirmAction === "return_for_revision" ? "Подтвердить возврат" : "Подтвердить"}</Button><Button disabled={busy} onClick={() => { setConfirmAction(undefined); if (confirmAction === "return_for_revision") returnActionRef.current?.focus(); }}>Отмена</Button>
                  </div>
                </div> : null}
                </div>
                {letterPreview?.ownerId === selected.id ? <AIReferentPacketViewer token={token} kind="outgoing" ownerId={letterPreview.ownerId} file={letterPreview.file} onClose={() => setLetterPreview(undefined)} /> : null}
            </DialogBody>
          ) : <DialogBody>
            <DialogTitle action={<Button appearance="subtle" aria-label="Закрыть письмо" onClick={() => setSelectedId("")}>Закрыть</Button>}>{error ? "Письмо недоступно" : "Открываем письмо"}</DialogTitle>
            <DialogContent>{error ? <WorkspaceNotice tone="error" role="alert" actions={<Button onClick={() => { setError(""); setDetailRetry((value) => value + 1); }}>Повторить</Button>}>{error}</WorkspaceNotice> : <p role="status">Загружаем документ и доступные решения…</p>}</DialogContent>
          </DialogBody>}
        </DialogSurface>
      </Dialog>
      {formOpen && localPreview && <Suspense fallback={<span role="status">Открываем выбранный документ…</span>}>
        <LocalFileViewer key={`${localPreview.name}:${localPreview.lastModified}:${localPreview.size}`} file={localPreview}
          files={[...(form.file ? [form.file] : []), ...selectedAdditionalFiles]}
          onClose={() => setLocalPreview(undefined)} onLoadOffice={loadLocalOffice} />
      </Suspense>}
    </section>
  );
}
