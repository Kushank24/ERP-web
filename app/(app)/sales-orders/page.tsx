"use client";

import { useState, useEffect, useCallback, useMemo, FormEvent, useRef } from "react";
import { api, apiFormData } from "@/lib/api";
import { useSortedData } from "@/lib/useSortedData";
import { SortHeader } from "@/components/SortHeader";
import { RoundOffControl, RoundOffMode, roundOffDelta } from "@/components/RoundOffControl";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

type DeliveryStatus = "in_process" | "delivered";

type SORow = {
  id: number;
  invoice_number: string;
  company_name: string | null;
  total_amount: number;
  /** @deprecated conflated column — kept only for old rows. Use payment_status. */
  status: number;
  payment_status: number | null;
  dispatch_status: number;
  delivery_status: DeliveryStatus;
  sales_date: string | null;
  payment_received?: boolean;
  payment_amount: number | null;
  email_last_sent_at: string | null;
};

type SOLine = {
  id: number;
  finished_good_id: number | null;
  product_name: string;
  product_code: string | null;
  quantity_sold: number;
  dispatched_qty: number;
  unit_price: number;
  total_price: number;
  notes: string | null;
};

type AdditionalCost = { label: string; amount: number };

type SODetail = {
  id: number;
  invoice_number: string;
  company_name: string | null;
  company_location: string | null;
  company_contact: string | null;
  company_gstin: string | null;
  sales_date: string | null;
  delivery_date: string | null;
  gst_rate: number;
  notes: string | null;
  /** @deprecated conflated column — kept only for old rows. Use payment_status. */
  status: number;
  payment_status: number | null;
  dispatch_status: number;
  delivery_status: DeliveryStatus;
  payment_received: boolean;
  payment_amount: number | null;
  total_amount: number;
  additional_costs: AdditionalCost[];
  /** Signed delta applied to the grand total, in (-1, 1). */
  round_off: number;
  round_off_mode: RoundOffMode;
  lines: SOLine[];
  invoice_document: SODocument | null;
  eway_bill_document: SODocument | null;
  lr_copy_document: SODocument | null;
};

/**
 * Identity metadata for a Cloudinary-hosted document — deliberately not a
 * URL. These upload with type="authenticated" (compliance-sensitive GST
 * documents), so there is no permanent URL to store; a fresh signed one is
 * requested from GET /sales-orders/{id}/documents/{doc_type}/url every time
 * the file is opened, and expires shortly after.
 */
type SODocument = {
  public_id: string;
  resource_type: string;
  format: string;
  original_filename: string;
  bytes?: number;
};

type SODocKind = "invoice" | "eway_bill" | "lr_copy";

type SendEmailResponse = {
  status: "sent" | "missing_documents";
  missing?: string[];
  attached?: string[];
};

type FinishedGood = {
  id: number;
  product_name: string;
  product_code: string | null;
  quantity_in_stock: number;
};

type Company = {
  company_name: string;
  company_location: string | null;
  company_contact: string | null;
  company_gstin: string | null;
};

type DraftLine = {
  lineId: number | null;
  finished_good_id: string;
  product_name: string;
  product_code: string;
  quantity_sold: string;
  unit_price: string;
  notes: string;
};

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const SO_LINE_HEADERS = ["Product Name", "Product Code", "Qty", "Unit Price", "Line Total", "Notes", ""];
const PAYMENT_STATUS_OPTS = [
  { value: 1, label: "Not Received", activeClass: "border-red-500/50 bg-red-500/15 text-red-400" },
  { value: 2, label: "Partially Received", activeClass: "border-amber-500/50 bg-amber-500/15 text-amber-400" },
  { value: 3, label: "Received", activeClass: "border-green-500/50 bg-green-500/15 text-green-400" },
];

const STATUS_MAP: Record<number, { label: string; classes: string }> = {
  1: {
    label: "Not Received",
    classes: "bg-red-500/15 text-red-400 border-red-500/30",
  },
  2: {
    label: "Partially Received",
    classes: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  },
  3: {
    label: "Received",
    classes: "bg-green-500/15 text-green-400 border-green-500/30",
  },
};

const DELIVERY_STATUS_OPTS: { value: DeliveryStatus; label: string; activeClass: string }[] = [
  { value: "in_process", label: "In Process", activeClass: "border-blue-500/50 bg-blue-500/15 text-blue-400" },
  { value: "delivered", label: "Delivered", activeClass: "border-green-500/50 bg-green-500/15 text-green-400" },
];

const DELIVERY_STATUS_MAP: Record<DeliveryStatus, { label: string; classes: string }> = {
  in_process: {
    label: "In Process",
    classes: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  },
  delivered: {
    label: "Delivered",
    classes: "bg-green-500/15 text-green-400 border-green-500/30",
  },
};

const BLANK_LINE: DraftLine = {
  lineId: null,
  finished_good_id: "",
  product_name: "",
  product_code: "",
  quantity_sold: "",
  unit_price: "",
  notes: "",
};

// ─────────────────────────────────────────────────────────────────────────────
// Inline helper components
// ─────────────────────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: number | null }) {
  const s = (status == null ? undefined : STATUS_MAP[status]) ?? {
    label: "Not recorded",
    classes: "bg-slate-500/15 text-slate-400 border-slate-500/30",
  };
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${s.classes}`}
    >
      {s.label}
    </span>
  );
}

function DeliveryBadge({ status }: { status: DeliveryStatus | null | undefined }) {
  const s = (status ? DELIVERY_STATUS_MAP[status] : undefined) ?? DELIVERY_STATUS_MAP.in_process;
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${s.classes}`}
    >
      {s.label}
    </span>
  );
}

function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded bg-surface-border/40 ${className}`}
    />
  );
}

function fmt(n: number): string {
  return `₹${n.toFixed(2)}`;
}

function fmtDate(d: string | null | undefined): string {
  if (!d) return "—";
  const parsed = new Date(d);
  if (isNaN(parsed.getTime())) return d;
  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function ErrorAlert({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-3 text-sm text-red-400"
    >
      <span className="mt-px shrink-0 text-base leading-none">⚠</span>
      <span className="leading-snug">{message}</span>
    </div>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
      {children}
    </h3>
  );
}

function FormField({
  label,
  required,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs text-slate-400">
        {label}
        {required && <span className="ml-0.5 text-red-400">*</span>}
        {hint && <span className="ml-1 text-slate-600">({hint})</span>}
      </label>
      {children}
    </div>
  );
}

function Input({
  className = "",
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full rounded-lg border border-surface-border bg-[#0f1419] px-3 py-2 text-sm text-white placeholder-slate-600 outline-none transition focus:border-accent/70 focus:ring-1 focus:ring-accent/20 ${className}`}
    />
  );
}

function Textarea({
  className = "",
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={`w-full rounded-lg border border-surface-border bg-[#0f1419] px-3 py-2 text-sm text-white placeholder-slate-600 outline-none transition focus:border-accent/70 focus:ring-1 focus:ring-accent/20 ${className}`}
    />
  );
}

function DetailField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="mb-0.5 text-[10px] uppercase tracking-wider text-slate-500">
        {label}
      </p>
      <p className="text-sm font-medium text-white">{children || "—"}</p>
    </div>
  );
}

/**
 * Rows rendered at once. The whole list is still fetched and filtered, so the
 * column filters and sort keep covering every order; this only caps how much
 * of the result reaches the DOM. Each row is ~17 elements, so rendering a full
 * list of a thousand orders meant mounting ~17,000 of them on every load.
 */
const PAGE_SIZE = 50;

// ─────────────────────────────────────────────────────────────────────────────
// Main page component
// ─────────────────────────────────────────────────────────────────────────────

export default function SalesOrdersPage() {
  // ── List state ─────────────────────────────────────────────────────────────
  const [rows, setRows] = useState<SORow[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [colFilters, setColFilters] = useState({ invoice: "", company: "", status: "", delivery: "" });
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);

  // ── Detail state ───────────────────────────────────────────────────────────
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<SODetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // ── UI visibility ──────────────────────────────────────────────────────────
  const [showForm, setShowForm] = useState(false);
  const [isEditing, setIsEditing] = useState(false);

  // ── Payment state ──────────────────────────────────────────────────────────
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [partialAmountInput, setPartialAmountInput] = useState("");

  // ── Delivery state ─────────────────────────────────────────────────────────
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const deliveryInFlightRef = useRef(false);
  const deliveryQueuedRef = useRef<{ id: number; status: DeliveryStatus } | null>(null);
  const deliveryConfirmedRef = useRef<Record<number, DeliveryStatus>>({});

  // ── Additional costs ──────────────────────────────────────────────────────
  const [acItems, setAcItems] = useState<AdditionalCost[]>([]);
  const [acLabelDraft, setAcLabelDraft] = useState("");
  const [acAmountDraft, setAcAmountDraft] = useState("");
  const [acDirty, setAcDirty] = useState(false);
  const [acSaving, setAcSaving] = useState(false);

  // ── Save state ─────────────────────────────────────────────────────────────
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // ── Form fields ────────────────────────────────────────────────────────────
  const [fInvoiceNumber, setFInvoiceNumber] = useState("");
  const [fCompanyName, setFCompanyName] = useState("");
  const [fCompanyLocation, setFCompanyLocation] = useState("");
  const [fCompanyContact, setFCompanyContact] = useState("");
  const [fCompanyGSTIN, setFCompanyGSTIN] = useState("");
  const [fSalesDate, setFSalesDate] = useState("");
  const [fDeliveryDate, setFDeliveryDate] = useState("");
  const [fGSTRate, setFGSTRate] = useState("18");
  const [fNotes, setFNotes] = useState("");
  const [fInvoiceDoc, setFInvoiceDoc] = useState<SODocument | null>(null);
  const [fEwayBillDoc, setFEwayBillDoc] = useState<SODocument | null>(null);
  const [fLrCopyDoc, setFLrCopyDoc] = useState<SODocument | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState<SODocKind | null>(null);
  const [docUploadError, setDocUploadError] = useState<string | null>(null);
  const invoiceFileRef = useRef<HTMLInputElement>(null);
  const ewayBillFileRef = useRef<HTMLInputElement>(null);
  const lrCopyFileRef = useRef<HTMLInputElement>(null);
  const [draftLines, setDraftLines] = useState<DraftLine[]>([
    { ...BLANK_LINE },
  ]);

  // ── Dropdown specific states ────────────────────────────────────────────────
  const [finishedGoods, setFinishedGoods] = useState<FinishedGood[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [isNewCompany, setIsNewCompany] = useState(false);

  // ── Load SO list and Dropdowns ──────────────────────────────────────────────
  const loadDropdowns = useCallback(() => {
    api<FinishedGood[]>("/api/v1/finished-goods")
      .then(setFinishedGoods)
      .catch(console.error);
    api<Company[]>("/api/v1/sales-orders/companies/list")
      .then(setCompanies)
      .catch(console.error);
  }, []);
  const loadList = useCallback(() => {
    setListLoading(true);
    setListError(null);
    const p = new URLSearchParams();
    if (dateFrom) p.set("date_from", dateFrom);
    if (dateTo) p.set("date_to", dateTo);
    const qs = p.toString() ? `?${p}` : "";
    // The endpoint returns {data, total} like the work-order list. No limit is
    // sent, so this is still the whole list: the column filters and the sort
    // below run in the browser and must see every order, not just one page.
    api<{ data: SORow[]; total: number }>(`/api/v1/sales-orders${qs}`)
      .then((res) => {
        setRows(res.data ?? []);
        setListLoading(false);
      })
      .catch((e: Error) => {
        setListError(e.message ?? "Failed to load sales orders");
        setListLoading(false);
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFrom, dateTo]);

  useEffect(() => {
    loadList();
    loadDropdowns();
  }, [loadList, loadDropdowns]);

  // ── Load SO detail ─────────────────────────────────────────────────────────
  const loadDetail = useCallback((id: number) => {
    setDetailLoading(true);
    setDetailError(null);
    setPaymentError(null);
    setDeliveryError(null);
    setDetail(null);
    api<SODetail>(`/api/v1/sales-orders/${id}`)
      .then((data) => {
        deliveryConfirmedRef.current[data.id] = data.delivery_status ?? "in_process";
        setDetail(data);
        setPartialAmountInput(data.payment_status === 2 && data.payment_amount != null ? String(data.payment_amount) : "");
        setAcItems(data.additional_costs ?? []);
        setAcDirty(false);
        setDetailLoading(false);
      })
      .catch((e: Error) => {
        setDetailError(e.message ?? "Failed to load sales order details");
        setDetailLoading(false);
      });
  }, []);

  // ── Handlers ───────────────────────────────────────────────────────────────
  function handleRowClick(id: number) {
    setSelectedId(id);
    setShowForm(false);
    setSaveError(null);
    loadDetail(id);
  }

  // ── Sales-invoice / e-way-bill upload ───────────────────────────────────────
  // Uploaded immediately on file selection, before the order itself exists —
  // same pattern the email-campaign image upload already uses: upload first,
  // hold the returned identity metadata in form state, submit it as part of
  // the create/update JSON payload. Never a URL — see SODocument's comment.
  const [viewingDoc, setViewingDoc] = useState<SODocKind | null>(null);
  const [viewDocError, setViewDocError] = useState<string | null>(null);

  // ── Send Email modal ────────────────────────────────────────────────────────
  const [emailModalRow, setEmailModalRow] = useState<SORow | null>(null);
  const [emailAddress, setEmailAddress] = useState("");
  const [emailCc, setEmailCc] = useState("");
  const [emailBcc, setEmailBcc] = useState("");
  // null = address-entry step; non-null (possibly empty array) = "some
  // documents are missing, send anyway?" confirmation step.
  const [emailMissingDocs, setEmailMissingDocs] = useState<string[] | null>(null);
  const [emailSending, setEmailSending] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSentOk, setEmailSentOk] = useState(false);
  // Tracks rows that had an email sent this session so the button turns green
  // immediately without waiting for a list reload. The source of truth is
  // email_last_sent_at on each SORow (populated from the DB).
  const [emailSentRowIds, setEmailSentRowIds] = useState<Set<number>>(new Set());

  function openSendEmailModal(row: SORow) {
    setEmailModalRow(row);
    setEmailAddress("");
    setEmailCc("");
    setEmailBcc("");
    setEmailMissingDocs(null);
    setEmailError(null);
    setEmailSentOk(false);
  }

  function closeSendEmailModal() {
    setEmailModalRow(null);
  }

  async function submitSendEmail(force: boolean) {
    if (!emailModalRow) return;
    if (!force && !emailAddress.trim()) {
      setEmailError("Enter a recipient email address.");
      return;
    }
    setEmailSending(true);
    setEmailError(null);
    try {
      const res = await api<SendEmailResponse>(
        `/api/v1/sales-orders/${emailModalRow.id}/send-email`,
        {
          method: "POST",
          json: {
            to_email: emailAddress.trim(),
            force,
            cc_emails: emailCc.trim() || null,
            bcc_emails: emailBcc.trim() || null,
          },
        },
      );
      if (res.status === "missing_documents") {
        setEmailMissingDocs(res.missing ?? []);
      } else {
        setEmailSentOk(true);
        setEmailMissingDocs(null);
        setEmailSentRowIds((prev) => new Set(prev).add(emailModalRow.id));
        // Stamp the row in local state so the button turns green immediately.
        const sentAt = new Date().toISOString();
        setRows((prev) =>
          prev.map((r) =>
            r.id === emailModalRow.id ? { ...r, email_last_sent_at: sentAt } : r,
          ),
        );
      }
    } catch (e: unknown) {
      setEmailError(e instanceof Error ? e.message : "Failed to send email");
    } finally {
      setEmailSending(false);
    }
  }

  /**
   * Fetches a fresh signed URL and opens it immediately. Never reuse a URL
   * from a previous call — it's time-limited server-side (see
   * cloudinary_service.SIGNED_URL_TTL_SECONDS) and will 401 once expired.
   */
  async function handleViewDocument(soId: number, kind: SODocKind) {
    setViewingDoc(kind);
    setViewDocError(null);
    try {
      const res = await api<{ url: string }>(
        `/api/v1/sales-orders/${soId}/documents/${kind}/url`,
      );
      window.open(res.url, "_blank", "noopener,noreferrer");
    } catch (e: unknown) {
      setViewDocError(e instanceof Error ? e.message : "Could not open document");
    } finally {
      setViewingDoc(null);
    }
  }

  async function handleDocUpload(kind: SODocKind, file: File) {
    setUploadingDoc(kind);
    setDocUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await apiFormData<{ doc_type: SODocKind; document: SODocument }>(
        `/api/v1/sales-orders/upload-document?doc_type=${kind}`,
        formData,
      );
      if (kind === "invoice") setFInvoiceDoc(res.document);
      else if (kind === "eway_bill") setFEwayBillDoc(res.document);
      else setFLrCopyDoc(res.document);
    } catch (e: unknown) {
      setDocUploadError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploadingDoc(null);
    }
  }

  function openNewForm() {
    setIsEditing(false);
    setFInvoiceNumber(""); setFCompanyName(""); setFCompanyLocation("");
    setFCompanyContact(""); setFCompanyGSTIN(""); setFSalesDate("");
    setFDeliveryDate(""); setFGSTRate("18"); setFNotes("");
    setFInvoiceDoc(null); setFEwayBillDoc(null); setFLrCopyDoc(null); setDocUploadError(null);
    setDraftLines([{ ...BLANK_LINE }]);
    setIsNewCompany(false);
    setShowForm(true);
    setSelectedId(null);
    setDetail(null);
    setDetailError(null);
    setSaveError(null);
  }

  function startEdit() {
    if (!detail) return;
    setIsEditing(true);
    setFInvoiceNumber(detail.invoice_number);
    setFCompanyName(detail.company_name || "");
    setFCompanyLocation(detail.company_location || "");
    setFCompanyContact(detail.company_contact || "");
    setFCompanyGSTIN(detail.company_gstin || "");
    setFSalesDate(detail.sales_date ? String(detail.sales_date).slice(0, 10) : "");
    setFDeliveryDate(detail.delivery_date ? String(detail.delivery_date).slice(0, 10) : "");
    setFGSTRate(String(detail.gst_rate ?? 18));
    setFNotes(detail.notes || "");
    setFInvoiceDoc(detail.invoice_document);
    setFEwayBillDoc(detail.eway_bill_document);
    setFLrCopyDoc(detail.lr_copy_document);
    setDocUploadError(null);
    setDraftLines(detail.lines.map((l) => ({
      lineId: l.id,
      finished_good_id: l.finished_good_id != null ? String(l.finished_good_id) : "",
      product_name: l.product_name,
      product_code: l.product_code || "",
      quantity_sold: String(l.quantity_sold),
      unit_price: String(l.unit_price),
      notes: l.notes || "",
    })));
    setIsNewCompany(false);
    setSaveError(null);
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setIsEditing(false);
    setSaveError(null);
  }

  async function handleDelete() {
    if (!detail) return;
    if (!confirm(`Delete sales order ${detail.invoice_number}? This cannot be undone.`)) return;
    try {
      await api("/api/v1/sales-orders/" + detail.id, { method: "DELETE" });
      setSelectedId(null);
      closeForm();
      loadList();
    } catch (e: unknown) { alert(e instanceof Error ? e.message : "Delete failed"); }
  }

  function handleCompanyNameChange(name: string) {
    setFCompanyName(name);
    const existing = companies.find((c) => c.company_name === name);
    if (existing) {
      setFCompanyLocation(existing.company_location || "");
      setFCompanyContact(existing.company_contact || "");
      setFCompanyGSTIN(existing.company_gstin || "");
    }
  }

  // ── Draft line helpers ─────────────────────────────────────────────────────
  function updateLine(idx: number, patch: Partial<DraftLine>) {
    setDraftLines((prev) =>
      prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)),
    );
  }

  function addLine() {
    setDraftLines((prev) => [...prev, { ...BLANK_LINE }]);
  }

  function removeLine(idx: number) {
    setDraftLines((prev) => prev.filter((_, i) => i !== idx));
  }

  // ── Computed totals — create form ──────────────────────────────────────────
  const formSubtotal = useMemo(
    () => draftLines.reduce((acc, l) => acc + (parseFloat(l.quantity_sold) || 0) * (parseFloat(l.unit_price) || 0), 0),
    [draftLines]
  );
  const formGSTRate = parseFloat(fGSTRate) || 0;
  const formGSTAmount = (formSubtotal * formGSTRate) / 100;
  const formGrandTotal = formSubtotal + formGSTAmount;

  // ── Computed totals — detail view ──────────────────────────────────────────
  const detailSubtotal = useMemo(
    () => detail ? detail.lines.reduce((acc, l) => acc + l.quantity_sold * l.unit_price, 0) : 0,
    [detail]
  );
  const detailExtraCosts = useMemo(() => acItems.reduce((s, c) => s + (c.amount || 0), 0), [acItems]);
  const detailGSTAmount = detail ? ((detailSubtotal + detailExtraCosts) * detail.gst_rate) / 100 : 0;
  // Base = the grand total before round-off; the stored delta is derived from
  // it server-side, so the two always add up to what the DB holds.
  const detailBaseTotal = detailSubtotal + detailExtraCosts + detailGSTAmount;
  const detailRoundOff = detail?.round_off ?? 0;
  const detailGrandTotal = detailBaseTotal + detailRoundOff;

  const preFiltered = useMemo(() => rows.filter((r) => {
    if (colFilters.invoice && !r.invoice_number.toLowerCase().includes(colFilters.invoice.toLowerCase())) return false;
    if (colFilters.company && !(r.company_name ?? "").toLowerCase().includes(colFilters.company.toLowerCase())) return false;
    if (colFilters.status && r.payment_status !== parseInt(colFilters.status)) return false;
    if (colFilters.delivery && (r.delivery_status ?? "in_process") !== colFilters.delivery) return false;
    return true;
  }), [rows, colFilters]);
  const { sorted: filteredRows, sortKey: soSortKey, sortDir: soSortDir, toggleSort: toggleSOSort } =
    useSortedData<SORow>(preFiltered, "sales_date", "desc");

  // ── Paging (display only — filtering and sorting above still see every row) ─
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const pageRows = useMemo(
    () => filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filteredRows, page],
  );
  const firstShown = filteredRows.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const lastShown = Math.min(page * PAGE_SIZE, filteredRows.length);

  // Narrowing a filter, re-sorting or changing the date range rebuilds the
  // result set, so go back to the first page rather than leaving the user on a
  // page that is now past the end.
  useEffect(() => {
    setPage(1);
  }, [colFilters, soSortKey, soSortDir, dateFrom, dateTo]);

  // Deleting the last row of the last page shrinks the list under the current
  // page; follow it back instead of rendering an empty one.
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  /** Keep the list row's total in step with the detail pane. */
  const applyRowTotal = useCallback((id: number, total: number) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, total_amount: total } : r)));
  }, []);

  // ── Update payment status (1=Not Received, 2=Partially Received, 3=Received) ──
  async function handlePaymentUpdate(paymentStatus: number, amountOverride?: number | null) {
    if (!detail) return;
    setPaymentLoading(true);
    setPaymentError(null);
    try {
      const amt = paymentStatus === 2
        ? (amountOverride !== undefined ? amountOverride : (parseFloat(partialAmountInput) || null))
        : null;
      const updated = await api<SODetail>(`/api/v1/sales-orders/${detail.id}/payment`, {
        method: "PATCH",
        json: { payment_status: paymentStatus, payment_amount: amt },
      });
      setDetail(updated);
      setPartialAmountInput(updated.payment_status === 2 && updated.payment_amount != null ? String(updated.payment_amount) : "");
      setRows((prev) =>
        prev.map((r) =>
          r.id === updated.id
            ? { ...r, status: updated.status, payment_status: updated.payment_status, dispatch_status: updated.dispatch_status, payment_amount: updated.payment_amount }
            : r,
        ),
      );
    } catch (err) {
      setPaymentError(
        err instanceof Error ? err.message : "Failed to update payment status.",
      );
    } finally {
      setPaymentLoading(false);
    }
  }

  // ── Update delivery status ('in_process' | 'delivered') ────────────────────
  // Optimistic: flips the detail pill and list badge immediately while the
  // PATCH runs in the background, queuing rapid clicks so the last choice wins.
  async function runDeliveryUpdate(soId: number, deliveryStatus: DeliveryStatus) {
    deliveryInFlightRef.current = true;
    let succeeded = false;
    try {
      const updated = await api<SODetail>(`/api/v1/sales-orders/${soId}/delivery`, {
        method: "PATCH",
        json: { delivery_status: deliveryStatus },
      });
      succeeded = true;
      deliveryConfirmedRef.current[soId] = updated.delivery_status;
      const queued = deliveryQueuedRef.current;
      if (!queued || queued.id !== soId) {
        setDetail((cur) => (cur && cur.id === updated.id ? updated : cur));
        setRows((prev) =>
          prev.map((r) =>
            r.id === updated.id
              ? { ...r, delivery_status: updated.delivery_status }
              : r,
          ),
        );
      }
    } catch (err) {
      const queued = deliveryQueuedRef.current;
      if (!queued || queued.id !== soId) {
        const rollback = deliveryConfirmedRef.current[soId] ?? "in_process";
        setDetail((cur) =>
          cur && cur.id === soId ? { ...cur, delivery_status: rollback } : cur,
        );
        setRows((prev) =>
          prev.map((r) =>
            r.id === soId ? { ...r, delivery_status: rollback } : r,
          ),
        );
        setDeliveryError(
          err instanceof Error ? err.message : "Failed to update delivery status.",
        );
      }
    } finally {
      deliveryInFlightRef.current = false;
      const follow = deliveryQueuedRef.current;
      deliveryQueuedRef.current = null;
      if (follow && (!succeeded || follow.id !== soId || follow.status !== deliveryStatus)) {
        void runDeliveryUpdate(follow.id, follow.status);
      }
    }
  }

  function handleDeliveryUpdate(deliveryStatus: DeliveryStatus) {
    if (!detail) return;
    const soId = detail.id;
    if (!(soId in deliveryConfirmedRef.current)) {
      deliveryConfirmedRef.current[soId] = detail.delivery_status ?? "in_process";
    }
    setDeliveryError(null);
    setDetail((cur) =>
      cur && cur.id === soId ? { ...cur, delivery_status: deliveryStatus } : cur,
    );
    setRows((prev) =>
      prev.map((r) =>
        r.id === soId ? { ...r, delivery_status: deliveryStatus } : r,
      ),
    );
    if (deliveryInFlightRef.current) {
      deliveryQueuedRef.current = { id: soId, status: deliveryStatus };
      return;
    }
    void runDeliveryUpdate(soId, deliveryStatus);
  }

  // ── Save sales order (create or edit) ─────────────────────────────────────
  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaveError(null);
    setSaving(true);
    try {
      let saved: SODetail;
      if (isEditing && selectedId !== null) {
        const payload = {
          company_name: fCompanyName.trim(),
          company_location: fCompanyLocation.trim() || "",
          company_contact: fCompanyContact.trim() || "",
          company_gstin: fCompanyGSTIN.trim() || null,
          sales_date: fSalesDate || new Date().toISOString().split("T")[0],
          delivery_date: fDeliveryDate || null,
          gst_rate: parseFloat(fGSTRate) || 18,
          notes: fNotes.trim() || null,
          invoice_document: fInvoiceDoc,
          eway_bill_document: fEwayBillDoc,
          lr_copy_document: fLrCopyDoc,
          lines: draftLines.map((l) => ({
            id: l.lineId,
            finished_good_id: l.finished_good_id ? parseInt(l.finished_good_id, 10) : undefined,
            product_name: l.product_name.trim(),
            product_code: l.product_code.trim() || null,
            quantity_sold: parseFloat(l.quantity_sold) || 0,
            unit_price: parseFloat(l.unit_price) || 0,
            notes: l.notes.trim() || null,
          })),
        };
        saved = await api<SODetail>(`/api/v1/sales-orders/${selectedId}`, {
          method: "PATCH",
          json: payload,
        });
      } else {
        const payload = {
          invoice_number: fInvoiceNumber.trim(),
          company_name: fCompanyName.trim(),
          company_location: fCompanyLocation.trim() || "",
          company_contact: fCompanyContact.trim() || "",
          company_gstin: fCompanyGSTIN.trim() || null,
          sales_date: fSalesDate || new Date().toISOString().split("T")[0],
          delivery_date: fDeliveryDate || null,
          gst_rate: parseFloat(fGSTRate) || 18,
          notes: fNotes.trim() || null,
          invoice_document: fInvoiceDoc,
          eway_bill_document: fEwayBillDoc,
          lr_copy_document: fLrCopyDoc,
          lines: draftLines.map((l) => ({
            finished_good_id: l.finished_good_id ? parseInt(l.finished_good_id, 10) : undefined,
            product_name: l.product_name.trim(),
            product_code: l.product_code.trim() || null,
            quantity_sold: parseFloat(l.quantity_sold) || 0,
            unit_price: parseFloat(l.unit_price) || 0,
            notes: l.notes.trim() || null,
          })),
        };
        saved = await api<SODetail>("/api/v1/sales-orders", {
          method: "POST",
          json: payload,
        });
      }

      setIsEditing(false);
      setFInvoiceNumber(""); setFCompanyName(""); setFCompanyLocation("");
      setFCompanyContact(""); setFCompanyGSTIN(""); setFSalesDate("");
      setFDeliveryDate(""); setFGSTRate("18"); setFNotes("");
      setFInvoiceDoc(null); setFEwayBillDoc(null); setFLrCopyDoc(null); setDocUploadError(null);
      setDraftLines([{ ...BLANK_LINE }]);
      setShowForm(false);
      setSelectedId(saved.id);
      setDetail(saved);
      setDetailError(null);
      loadList();
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : "Failed to save sales order. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  const panelOpen = showForm || selectedId !== null;

  function closePanel() {
    setShowForm(false);
    setSelectedId(null);
    setDetail(null);
    setDetailError(null);
    setSaveError(null);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div className="flex h-[calc(100vh-7rem)] min-h-0 gap-5">
      {/* ════════════════════════════════════════════════════════════════════
          LEFT PANEL — Sales Order List (40%)
      ════════════════════════════════════════════════════════════════════ */}
      <div className={`flex min-w-0 shrink-0 flex-col overflow-hidden rounded-xl border border-surface-border bg-surface-card transition-all duration-300 ease-in-out ${panelOpen ? "w-[38%]" : "w-full"}`}>
        {/* Panel header */}
        <div className="flex shrink-0 items-center justify-between border-b border-surface-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-white">Sales Orders</h2>
            <p className="text-[11px] text-slate-500">
              {listLoading
                ? "Loading…"
                : filteredRows.length === 0
                  ? "0 orders"
                  : `${firstShown}–${lastShown} of ${filteredRows.length}${
                      filteredRows.length !== rows.length ? ` (filtered from ${rows.length})` : ""
                    } order${filteredRows.length !== 1 ? "s" : ""}`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadList}
              disabled={listLoading}
              title="Refresh list"
              className="flex items-center gap-1.5 rounded-lg border border-surface-border px-3 py-1.5 text-[11px] text-slate-400 transition-colors hover:border-slate-500 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span
                className={`inline-block ${listLoading ? "animate-spin" : ""}`}
              >
                ↻
              </span>
              Refresh
            </button>
            <button
              type="button"
              onClick={openNewForm}
              className="flex items-center gap-1 rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-[11px] font-medium text-accent transition-colors hover:bg-accent/20"
            >
              + New
            </button>
          </div>
        </div>

        {/* List-level error */}
        {listError && (
          <div className="px-4 pt-3">
            <ErrorAlert message={listError} />
          </div>
        )}

        {/* Column filters */}
        <div className="shrink-0 border-b border-surface-border/50 bg-[#0f1419]/60 px-4 py-1.5 space-y-1.5">
          <div className={`grid items-center gap-2 ${panelOpen ? "grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6.5rem_auto_3rem]" : "grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6.5rem_8.5rem_6.5rem_3rem]"}`}>
            <input type="search" value={colFilters.invoice} placeholder="Invoice #…"
              onChange={e => setColFilters(p => ({ ...p, invoice: e.target.value }))}
              className="w-full rounded border border-surface-border/60 bg-[#0b0f14] px-2 py-1 text-[11px] text-white placeholder-slate-600 outline-none transition focus:border-accent/50" />
            <input type="search" value={colFilters.company} placeholder="Company…"
              onChange={e => setColFilters(p => ({ ...p, company: e.target.value }))}
              className="w-full rounded border border-surface-border/60 bg-[#0b0f14] px-2 py-1 text-[11px] text-white placeholder-slate-600 outline-none transition focus:border-accent/50" />
            <div />
            <select value={colFilters.status}
              onChange={e => setColFilters(p => ({ ...p, status: e.target.value }))}
              className="w-full rounded border border-surface-border/60 bg-[#0b0f14] px-1.5 py-1 text-[11px] text-slate-300 outline-none transition focus:border-accent/50">
              <option value="">All Payment</option>
              {Object.entries(STATUS_MAP).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
            {!panelOpen && (
              <select value={colFilters.delivery}
                onChange={e => setColFilters(p => ({ ...p, delivery: e.target.value }))}
                className="w-full rounded border border-surface-border/60 bg-[#0b0f14] px-1.5 py-1 text-[11px] text-slate-300 outline-none transition focus:border-accent/50">
                <option value="">All Delivery</option>
                {DELIVERY_STATUS_OPTS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            )}
            <div />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] text-slate-500">Date:</span>
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
              className="cursor-pointer rounded border border-surface-border/60 bg-[#0b0f14] px-2 py-0.5 text-[11px] text-slate-300 outline-none transition focus:border-accent/50 [color-scheme:dark]" />
            <span className="text-[10px] text-slate-600">–</span>
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
              className="cursor-pointer rounded border border-surface-border/60 bg-[#0b0f14] px-2 py-0.5 text-[11px] text-slate-300 outline-none transition focus:border-accent/50 [color-scheme:dark]" />
            {(dateFrom || dateTo) && (
              <button type="button" onClick={() => { setDateFrom(""); setDateTo(""); }}
                className="text-[10px] text-slate-500 hover:text-white">✕ Clear</button>
            )}
            {panelOpen && (
              <select value={colFilters.delivery}
                onChange={e => setColFilters(p => ({ ...p, delivery: e.target.value }))}
                className="ml-auto rounded border border-surface-border/60 bg-[#0b0f14] px-1.5 py-0.5 text-[11px] text-slate-300 outline-none transition focus:border-accent/50">
                <option value="">All Delivery</option>
                {DELIVERY_STATUS_OPTS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Column header bar */}
        <div className="shrink-0 border-b border-surface-border/50 bg-[#0f1419]/60 px-4 py-2">
          <div className={`grid items-center gap-2 text-[10px] font-semibold uppercase tracking-wider ${panelOpen ? "grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6.5rem_auto_3rem]" : "grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6.5rem_8.5rem_6.5rem_3rem]"}`}>
            <SortHeader label="Invoice #" colKey="invoice_number" currentKey={soSortKey as string} currentDir={soSortDir} onSort={k => toggleSOSort(k as keyof SORow)} />
            <SortHeader label="Company" colKey="company_name" currentKey={soSortKey as string} currentDir={soSortDir} onSort={k => toggleSOSort(k as keyof SORow)} />
            <SortHeader label="Amount" colKey="total_amount" currentKey={soSortKey as string} currentDir={soSortDir} onSort={k => toggleSOSort(k as keyof SORow)} className="justify-end" />
            <SortHeader label={panelOpen ? "Status" : "Payment"} colKey="payment_status" currentKey={soSortKey as string} currentDir={soSortDir} onSort={k => toggleSOSort(k as keyof SORow)} />
            {!panelOpen && (
              <SortHeader label="Delivery" colKey="delivery_status" currentKey={soSortKey as string} currentDir={soSortDir} onSort={k => toggleSOSort(k as keyof SORow)} />
            )}
            <span className="text-center">Email</span>
          </div>
        </div>

        {/* Scrollable row list */}
        <div className="flex-1 overflow-y-auto">
          {listLoading ? (
            /* Loading skeleton — 7 placeholder rows */
            <div className="space-y-px p-3">
              {Array.from({ length: 7 }).map((_, i) => (
                <div
                  key={i}
                  className="flex items-center gap-3 rounded-lg px-2 py-3"
                >
                  <Skeleton className="h-3.5 w-20" />
                  <Skeleton className="h-3.5 flex-1" />
                  <Skeleton className="h-3.5 w-16" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                </div>
              ))}
            </div>
          ) : filteredRows.length === 0 && !listError ? (
            <div className="flex h-40 items-center justify-center text-sm text-slate-600">
              {(colFilters.invoice || colFilters.company || colFilters.status || colFilters.delivery) ? "No orders match the active filters." : "No sales orders found."}
            </div>
          ) : (
            <ul>
              {pageRows.map((row) => {
                const isActive = row.id === selectedId;
                const wasEmailed = row.email_last_sent_at != null || emailSentRowIds.has(row.id);
                return (
                  <li key={row.id}>
                    <div
                      className={`flex items-stretch border-b border-surface-border/30 last:border-b-0 transition-colors ${
                        isActive
                          ? "border-l-2 border-l-accent bg-accent/10"
                          : "hover:bg-white/[0.025]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleRowClick(row.id)}
                        className="min-w-0 flex-1 px-4 py-3 text-left"
                      >
                        <div className={`grid items-center gap-2 ${panelOpen ? "grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6.5rem_auto]" : "grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6.5rem_8.5rem_6.5rem]"}`}>
                          <span
                            className={`truncate text-xs font-semibold ${
                              isActive ? "text-accent" : "text-white"
                            }`}
                          >
                            {row.invoice_number}
                          </span>
                          <span className="truncate text-xs text-slate-400">
                            {row.company_name ?? "—"}
                          </span>
                          <span className="text-right font-mono text-xs text-slate-300">
                            {fmt(row.total_amount)}
                          </span>
                          <div className="flex flex-col items-start gap-0.5">
                            <StatusBadge status={row.payment_status} />
                            {row.payment_status === 2 && row.payment_amount != null && (
                              <span className="text-[9px] text-amber-400/80 font-mono">{fmt(row.payment_amount)} recd.</span>
                            )}
                          </div>
                          {!panelOpen && (
                            <div className="flex items-center">
                              <DeliveryBadge status={row.delivery_status} />
                            </div>
                          )}
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-slate-600">
                          <span>
                            Date:{" "}
                            <span className="text-slate-500">
                              {fmtDate(row.sales_date)}
                            </span>
                          </span>
                          {panelOpen && (
                            <DeliveryBadge status={row.delivery_status} />
                          )}
                        </div>
                      </button>
                      <div className="flex w-12 shrink-0 items-center justify-center">
                        <button
                          type="button"
                          title={wasEmailed ? "Email sent — click to send again" : "Send Email"}
                          onClick={() => openSendEmailModal(row)}
                          className={`flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                            wasEmailed
                              ? "border-green-500/50 bg-green-500/20 text-green-400 hover:bg-green-500/30"
                              : "border-surface-border/70 bg-white/[0.02] text-slate-400 hover:border-accent/60 hover:bg-accent/10 hover:text-accent"
                          }`}
                        >
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="h-4 w-4"
                          >
                            <rect x="3" y="5" width="18" height="14" rx="2" />
                            <path d="m3.5 7 8.5 6 8.5-6" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Pager — outside the scroll area so it stays put while the list scrolls */}
        {!listLoading && totalPages > 1 && (
          <nav
            aria-label="Sales order pages"
            className="flex shrink-0 items-center justify-between gap-2 border-t border-surface-border px-4 py-2"
          >
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
              className="rounded-lg border border-surface-border px-3 py-1 text-[11px] text-slate-300 transition-colors hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-40"
            >
              ← Prev
            </button>
            <span className="text-[11px] text-slate-500" aria-live="polite">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page === totalPages}
              className="rounded-lg border border-surface-border px-3 py-1 text-[11px] text-slate-300 transition-colors hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next →
            </button>
          </nav>
        )}
      </div>

      {/* ════════════════════════════════════════════════════════════════════
          RIGHT PANEL — slides in when a row is selected or form is open
      ════════════════════════════════════════════════════════════════════ */}
      {panelOpen && (
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-surface-border bg-surface-card">
        {/* Panel header */}
        <div className="flex shrink-0 items-center justify-between border-b border-surface-border px-5 py-3">
          <div>
            <h2 className="text-sm font-semibold text-white">
              {showForm ? (isEditing ? "Edit Sales Order" : "New Sales Order") : "Sales Order Detail"}
            </h2>
            {showForm && (
              <p className="text-[11px] text-slate-500">
                {isEditing ? "Update the fields below and save." : "Fill in the details below and add product lines."}
              </p>
            )}
            {!showForm && detail && (
              <p className="text-[11px] text-slate-500">
                {detail.invoice_number}
                {detail.sales_date ? ` · ${fmtDate(detail.sales_date)}` : ""}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={closePanel}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-white/[0.06] hover:text-white"
            title="Close panel"
          >
            ✕
          </button>
        </div>

        {/* ── Scrollable panel body ── */}
        <div className="flex-1 overflow-y-auto">
          {/* ──────────────────────────────────────────────────────────────
              VIEW A: CREATE FORM
          ────────────────────────────────────────────────────────────── */}
          {showForm && (
            <form onSubmit={handleSave} className="space-y-7 p-6">
              {/* Save-level error */}
              {saveError && <ErrorAlert message={saveError} />}

              {/* ── Section: Order Information ── */}
              <section>
                <SectionHeading>Order Information</SectionHeading>
                <div className="mt-3 grid grid-cols-2 gap-4">
                  <FormField
                    label="Invoice Number"
                    required
                    hint="e.g. INV-2025-001"
                  >
                    <Input
                      value={fInvoiceNumber}
                      onChange={(e) => setFInvoiceNumber(e.target.value)}
                      placeholder="INV-2025-001"
                      required
                      disabled={isEditing}
                      className={isEditing ? "opacity-60 cursor-not-allowed" : ""}
                    />
                  </FormField>
                  <FormField label="Sales Date">
                    <Input
                      type="date"
                      value={fSalesDate}
                      onChange={(e) => setFSalesDate(e.target.value)}
                      className="[color-scheme:dark]"
                    />
                  </FormField>
                  <FormField label="Delivery Date">
                    <Input
                      type="date"
                      value={fDeliveryDate}
                      onChange={(e) => setFDeliveryDate(e.target.value)}
                      className="[color-scheme:dark]"
                    />
                  </FormField>
                  <FormField label="GST Rate (%)">
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      value={fGSTRate}
                      onChange={(e) => setFGSTRate(e.target.value)}
                      placeholder="18"
                    />
                  </FormField>
                </div>
              </section>

              {/* ── Section: Customer Information ── */}
              <section>
                <SectionHeading>Customer Information</SectionHeading>
                <div className="mt-3 grid grid-cols-2 gap-4">
                  <FormField label="Company Name" required>
                    {!isNewCompany ? (
                      <select
                        required
                        value={fCompanyName}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === "___NEW___") {
                            setIsNewCompany(true);
                            setFCompanyName("");
                          } else {
                            handleCompanyNameChange(val);
                          }
                        }}
                        className="w-full rounded-lg border border-surface-border bg-[#0f1419] px-3 py-2 text-sm text-white outline-none transition focus:border-accent/70 focus:ring-1 focus:ring-accent/20"
                      >
                        <option value="">-- Select Company --</option>
                        <option value="___NEW___">+ Add New Company</option>
                        {companies.map((c) => (
                          <option key={c.company_name} value={c.company_name}>{c.company_name}</option>
                        ))}
                      </select>
                    ) : (
                      <div className="flex items-center gap-2">
                        <Input
                          value={fCompanyName}
                          onChange={(e) => handleCompanyNameChange(e.target.value)}
                          placeholder="Company Name"
                          required
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setIsNewCompany(false);
                            setFCompanyName("");
                          }}
                          className="shrink-0 rounded p-1 text-slate-500 hover:bg-surface-border/50 hover:text-white"
                          title="Cancel new company"
                        >
                          ✕
                        </button>
                      </div>
                    )}
                  </FormField>
                  <FormField label="Location">
                    <Input
                      value={fCompanyLocation}
                      onChange={(e) => setFCompanyLocation(e.target.value)}
                      placeholder="Mumbai, MH"
                    />
                  </FormField>
                  <FormField label="Contact">
                    <Input
                      value={fCompanyContact}
                      onChange={(e) => setFCompanyContact(e.target.value)}
                      placeholder="+91 98765 43210"
                    />
                  </FormField>
                  <FormField label="GSTIN">
                    <Input
                      value={fCompanyGSTIN}
                      onChange={(e) => setFCompanyGSTIN(e.target.value)}
                      placeholder="27AAAAA0000A1Z5"
                      className="font-mono"
                    />
                  </FormField>
                </div>
              </section>

              {/* ── Section: Notes ── */}
              <section>
                <SectionHeading>Notes</SectionHeading>
                <div className="mt-3">
                  <Textarea
                    rows={3}
                    value={fNotes}
                    onChange={(e) => setFNotes(e.target.value)}
                    placeholder="Any additional notes or instructions…"
                  />
                </div>
              </section>

              {/* ── Section: Documents ── */}
              <section>
                <SectionHeading>Documents (optional)</SectionHeading>
                {docUploadError && (
                  <div className="mt-2">
                    <ErrorAlert message={docUploadError} />
                  </div>
                )}
                <div className="mt-3 grid grid-cols-3 gap-4">
                  <FormField label="Sales Invoice">
                    <input
                      ref={invoiceFileRef}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) handleDocUpload("invoice", file);
                      }}
                    />
                    <button
                      type="button"
                      disabled={uploadingDoc === "invoice"}
                      onClick={() => invoiceFileRef.current?.click()}
                      className="flex w-full items-center justify-between rounded-lg border border-surface-border bg-[#0f1419] px-3 py-2 text-sm text-slate-300 transition hover:border-accent/50 disabled:opacity-50"
                    >
                      <span className="truncate">
                        {uploadingDoc === "invoice"
                          ? "Uploading…"
                          : fInvoiceDoc
                            ? fInvoiceDoc.original_filename
                            : "Choose file…"}
                      </span>
                      {fInvoiceDoc && uploadingDoc !== "invoice" && (
                        <span className="ml-2 shrink-0 text-emerald-400">✓</span>
                      )}
                    </button>
                    {fInvoiceDoc && (
                      <button
                        type="button"
                        onClick={() => setFInvoiceDoc(null)}
                        className="mt-1 text-[11px] text-slate-500 hover:text-red-400"
                      >
                        Remove attached file
                      </button>
                    )}
                  </FormField>

                  <FormField label="E-Way Bill">
                    <input
                      ref={ewayBillFileRef}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) handleDocUpload("eway_bill", file);
                      }}
                    />
                    <button
                      type="button"
                      disabled={uploadingDoc === "eway_bill"}
                      onClick={() => ewayBillFileRef.current?.click()}
                      className="flex w-full items-center justify-between rounded-lg border border-surface-border bg-[#0f1419] px-3 py-2 text-sm text-slate-300 transition hover:border-accent/50 disabled:opacity-50"
                    >
                      <span className="truncate">
                        {uploadingDoc === "eway_bill"
                          ? "Uploading…"
                          : fEwayBillDoc
                            ? fEwayBillDoc.original_filename
                            : "Choose file…"}
                      </span>
                      {fEwayBillDoc && uploadingDoc !== "eway_bill" && (
                        <span className="ml-2 shrink-0 text-emerald-400">✓</span>
                      )}
                    </button>
                    {fEwayBillDoc && (
                      <button
                        type="button"
                        onClick={() => setFEwayBillDoc(null)}
                        className="mt-1 text-[11px] text-slate-500 hover:text-red-400"
                      >
                        Remove attached file
                      </button>
                    )}
                  </FormField>

                  <FormField label="LR Copy">
                    <input
                      ref={lrCopyFileRef}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) handleDocUpload("lr_copy", file);
                      }}
                    />
                    <button
                      type="button"
                      disabled={uploadingDoc === "lr_copy"}
                      onClick={() => lrCopyFileRef.current?.click()}
                      className="flex w-full items-center justify-between rounded-lg border border-surface-border bg-[#0f1419] px-3 py-2 text-sm text-slate-300 transition hover:border-accent/50 disabled:opacity-50"
                    >
                      <span className="truncate">
                        {uploadingDoc === "lr_copy"
                          ? "Uploading…"
                          : fLrCopyDoc
                            ? fLrCopyDoc.original_filename
                            : "Choose file…"}
                      </span>
                      {fLrCopyDoc && uploadingDoc !== "lr_copy" && (
                        <span className="ml-2 shrink-0 text-emerald-400">✓</span>
                      )}
                    </button>
                    {fLrCopyDoc && (
                      <button
                        type="button"
                        onClick={() => setFLrCopyDoc(null)}
                        className="mt-1 text-[11px] text-slate-500 hover:text-red-400"
                      >
                        Remove attached file
                      </button>
                    )}
                  </FormField>
                </div>
              </section>

              {/* ── Section: Items ── */}
              <section>
                <div className="flex items-center justify-between">
                  <SectionHeading>
                    Items
                    <span className="ml-2 rounded-full bg-surface-border px-2 py-0.5 text-[10px] font-normal text-slate-400">
                      {draftLines.length} line
                      {draftLines.length !== 1 ? "s" : ""}
                    </span>
                  </SectionHeading>
                  <button
                    type="button"
                    onClick={addLine}
                    className="flex items-center gap-1 rounded-lg border border-surface-border px-3 py-1.5 text-xs text-slate-400 transition-colors hover:border-accent hover:text-accent"
                  >
                    <span className="text-base leading-none">+</span>
                    Add Item
                  </button>
                </div>

                {/* Column header */}
                <div className="mt-3 grid grid-cols-[2fr_1.2fr_0.8fr_1fr_1.2fr_1.2fr_auto] items-center gap-2 border-b border-surface-border/50 pb-1.5">
                  {SO_LINE_HEADERS.map((h, i) => (
                    <span
                      key={i}
                      className="text-[10px] font-semibold uppercase tracking-wider text-slate-600"
                    >
                      {h}
                    </span>
                  ))}
                </div>

                {/* Draft line rows */}
                <div className="mt-2 space-y-2">
                  {draftLines.map((line, idx) => {
                    const qty = parseFloat(line.quantity_sold) || 0;
                    const price = parseFloat(line.unit_price) || 0;
                    const lineTotal = qty * price;
                    return (
                      <div
                        key={idx}
                        className="grid grid-cols-[2fr_1.2fr_0.8fr_1fr_1.2fr_1.2fr_auto] items-center gap-2 rounded-lg border border-surface-border/60 bg-[#0f1419] p-2.5"
                      >
                        {/* Product Name (Dropdown) */}
                        <select
                          required={!line.product_name}
                          value={line.finished_good_id}
                          onChange={(e) => {
                            const fgId = e.target.value;
                            const fg = finishedGoods.find((f) => f.id.toString() === fgId);
                            if (fg) {
                              updateLine(idx, {
                                finished_good_id: fgId,
                                product_name: fg.product_name,
                                product_code: fg.product_code || "",
                              });
                            } else {
                              updateLine(idx, {
                                finished_good_id: "",
                                product_name: "",
                                product_code: "",
                              });
                            }
                          }}
                          className="w-full rounded border border-surface-border/60 bg-[#0b0f14] px-2 py-1.5 text-xs text-white outline-none transition focus:border-accent/60"
                        >
                          <option value="">
                            {line.product_name ? `${line.product_name}${line.product_code ? ` (${line.product_code})` : ""} — change…` : "Select Finished Good..."}
                          </option>
                          {/* When editing, product may have 0 stock and not appear in the list */}
                          {line.finished_good_id && !finishedGoods.find((fg) => fg.id.toString() === line.finished_good_id) && (
                            <option value={line.finished_good_id}>{line.product_name}{line.product_code ? ` (${line.product_code})` : ""}</option>
                          )}
                          {finishedGoods.map((fg) => (
                            <option key={fg.id} value={fg.id}>
                              {fg.product_name} {fg.product_code ? `(${fg.product_code})` : ""} - Stock: {fg.quantity_in_stock}
                            </option>
                          ))}
                        </select>
                        {/* Product Code */}
                        <input
                          value={line.product_code}
                          onChange={(e) =>
                            updateLine(idx, { product_code: e.target.value })
                          }
                          placeholder="SKU-001"
                          className="w-full rounded border border-transparent bg-transparent px-2 py-1.5 font-mono text-xs text-white placeholder-slate-600 outline-none transition hover:border-surface-border focus:border-accent/60 focus:bg-[#0b0f14]"
                        />
                        {/* Quantity */}
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={line.quantity_sold}
                          onChange={(e) =>
                            updateLine(idx, { quantity_sold: e.target.value })
                          }
                          placeholder="0"
                          className="w-full rounded border border-transparent bg-transparent px-2 py-1.5 text-xs text-white placeholder-slate-600 outline-none transition hover:border-surface-border focus:border-accent/60 focus:bg-[#0b0f14]"
                        />
                        {/* Unit Price */}
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={line.unit_price}
                          onChange={(e) =>
                            updateLine(idx, { unit_price: e.target.value })
                          }
                          placeholder="0.00"
                          className="w-full rounded border border-transparent bg-transparent px-2 py-1.5 text-xs text-white placeholder-slate-600 outline-none transition hover:border-surface-border focus:border-accent/60 focus:bg-[#0b0f14]"
                        />
                        {/* Line Total (read-only) */}
                        <span className="text-right font-mono text-xs text-slate-300">
                          {fmt(lineTotal)}
                        </span>
                        {/* Notes */}
                        <input
                          value={line.notes}
                          onChange={(e) =>
                            updateLine(idx, { notes: e.target.value })
                          }
                          placeholder="Optional note"
                          className="w-full rounded border border-transparent bg-transparent px-2 py-1.5 text-xs text-slate-400 placeholder-slate-600 outline-none transition hover:border-surface-border focus:border-accent/60 focus:bg-[#0b0f14] focus:text-white"
                        />
                        {/* Remove line button */}
                        <button
                          type="button"
                          onClick={() => removeLine(idx)}
                          disabled={draftLines.length === 1}
                          title="Remove line"
                          className="rounded p-1.5 text-slate-600 transition-colors hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-25"
                        >
                          ✕
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Running totals panel */}
                <div className="mt-4 space-y-2 rounded-lg border border-surface-border bg-[#0f1419] p-4">
                  <div className="flex items-center justify-between text-sm text-slate-400">
                    <span>Subtotal</span>
                    <span className="font-mono">{fmt(formSubtotal)}</span>
                  </div>
                  <div className="flex items-center justify-between text-sm text-slate-400">
                    <span>
                      GST{" "}
                      <span className="text-slate-500">({formGSTRate}%)</span>
                    </span>
                    <span className="font-mono">{fmt(formGSTAmount)}</span>
                  </div>
                  <div className="flex items-center justify-between border-t border-surface-border pt-2.5 text-base font-semibold text-white">
                    <span>Grand Total</span>
                    <span className="font-mono text-accent">
                      {fmt(formGrandTotal)}
                    </span>
                  </div>
                </div>
              </section>

              {/* ── Form action buttons ── */}
              <div className="flex items-center justify-end gap-3 pb-1">
                <button
                  type="button"
                  onClick={closeForm}
                  className="rounded-lg border border-surface-border px-5 py-2 text-sm text-slate-400 transition-colors hover:border-slate-500 hover:text-white"
                >
                  Cancel
                </button>
                {isEditing && (
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="rounded-lg border border-red-500/30 px-4 py-2 text-sm text-red-400 hover:bg-red-500/10"
                  >
                    Delete
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="flex min-w-[10rem] items-center justify-center gap-2 rounded-lg bg-accent px-6 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {saving ? (
                    <>
                      <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/25 border-t-white" />
                      Saving…
                    </>
                  ) : isEditing ? (
                    "Update Sales Order"
                  ) : (
                    "Save Sales Order"
                  )}
                </button>
              </div>
            </form>
          )}

          {/* ──────────────────────────────────────────────────────────────
              VIEW B: DETAIL VIEW
          ────────────────────────────────────────────────────────────── */}
          {!showForm && selectedId !== null && (
            <div className="space-y-6 p-6">
              {/* Detail-level error */}
              {detailError && <ErrorAlert message={detailError} />}

              {detailLoading ? (
                /* Detail loading skeleton */
                <div className="space-y-5">
                  <div className="flex items-center justify-between">
                    <Skeleton className="h-6 w-44" />
                    <Skeleton className="h-5 w-20 rounded-full" />
                  </div>
                  <Skeleton className="h-28 rounded-xl" />
                  <div className="grid grid-cols-3 gap-3">
                    <Skeleton className="h-16 rounded-xl" />
                    <Skeleton className="h-16 rounded-xl" />
                    <Skeleton className="h-16 rounded-xl" />
                  </div>
                  <Skeleton className="h-40 rounded-xl" />
                  <Skeleton className="h-24 rounded-xl" />
                </div>
              ) : detail ? (
                <>
                  {/* ── Header row: Invoice number + status badge + payment toggle ── */}
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-xl font-bold text-white">
                        {detail.invoice_number}
                      </h3>
                      {detail.sales_date && (
                        <p className="mt-0.5 text-xs text-slate-500">
                          Sales date: {fmtDate(detail.sales_date)}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={startEdit}
                        className="rounded-lg border border-surface-border px-3 py-1.5 text-xs font-semibold text-slate-300 transition-colors hover:border-slate-400 hover:text-white"
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                  {paymentError && <ErrorAlert message={paymentError} />}

                  {/* ── Payment status selector ── */}
                  <div className="rounded-xl border border-surface-border bg-[#0f1419] p-4">
                    <p className="mb-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Payment Status
                    </p>
                    <div className="flex items-center gap-2">
                      {PAYMENT_STATUS_OPTS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          disabled={paymentLoading}
                          onClick={() => handlePaymentUpdate(opt.value)}
                          className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                            detail.payment_status === opt.value
                              ? opt.activeClass
                              : "border-surface-border text-slate-500 hover:border-slate-500 hover:text-slate-300"
                          }`}
                        >
                          {detail.payment_status === opt.value && "✓ "}{opt.label}
                        </button>
                      ))}
                    </div>
                    {detail.payment_status === 2 && (() => {
                      const parsed = parseFloat(partialAmountInput);
                      const exceedsTotal = !isNaN(parsed) && parsed > detail.total_amount;
                      return (
                        <div className="mt-3 border-t border-surface-border/50 pt-3">
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-slate-400 shrink-0">Amount received (₹)</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              max={detail.total_amount}
                              value={partialAmountInput}
                              onChange={(e) => setPartialAmountInput(e.target.value)}
                              placeholder="e.g. 25000"
                              className={`w-36 rounded-lg border bg-[#0b0f14] px-3 py-1.5 text-xs text-white placeholder-slate-600 outline-none transition focus:ring-1 ${
                                exceedsTotal
                                  ? "border-red-500/60 focus:border-red-500/60 focus:ring-red-500/20"
                                  : "border-surface-border focus:border-amber-500/50 focus:ring-amber-500/20"
                              }`}
                            />
                            <button
                              type="button"
                              disabled={paymentLoading || exceedsTotal}
                              onClick={() => handlePaymentUpdate(2)}
                              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-400 transition-colors hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              Save Amount
                            </button>
                            {detail.payment_amount != null && (
                              <span className="text-xs text-slate-500">Current: <span className="font-mono text-amber-400">{fmt(detail.payment_amount)}</span></span>
                            )}
                          </div>
                          {exceedsTotal && (
                            <p className="mt-1.5 text-[11px] text-red-400">
                              Amount cannot exceed the order total of {fmt(detail.total_amount)}.
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>

                  {deliveryError && <ErrorAlert message={deliveryError} />}

                  {/* ── Delivery status selector ── */}
                  <div className="rounded-xl border border-surface-border bg-[#0f1419] p-4">
                    <p className="mb-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Delivery Status
                    </p>
                    <div className="flex items-center gap-2">
                      {DELIVERY_STATUS_OPTS.map((opt) => {
                        const active = (detail.delivery_status ?? "in_process") === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => handleDeliveryUpdate(opt.value)}
                            className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                              active
                                ? opt.activeClass
                                : "border-surface-border text-slate-500 hover:border-slate-500 hover:text-slate-300"
                            }`}
                          >
                            {active && "✓ "}{opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* ── Customer information card ── */}
                  <div className="rounded-xl border border-surface-border bg-[#0f1419] p-4">
                    <p className="mb-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Customer Information
                    </p>
                    <div className="grid grid-cols-2 gap-x-8 gap-y-3">
                      <DetailField label="Company Name">
                        {detail.company_name ?? "—"}
                      </DetailField>
                      <DetailField label="Location">
                        {detail.company_location ?? "—"}
                      </DetailField>
                      <DetailField label="Contact">
                        {detail.company_contact ?? "—"}
                      </DetailField>
                      <DetailField label="GSTIN">
                        <span className="font-mono">
                          {detail.company_gstin ?? "—"}
                        </span>
                      </DetailField>
                    </div>
                  </div>

                  {/* ── Documents card ── */}
                  {(detail.invoice_document || detail.eway_bill_document || detail.lr_copy_document) && (
                    <div className="rounded-xl border border-surface-border bg-[#0f1419] p-4">
                      <p className="mb-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        Documents
                      </p>
                      {viewDocError && (
                        <div className="mb-3">
                          <ErrorAlert message={viewDocError} />
                        </div>
                      )}
                      <div className="flex flex-wrap gap-3">
                        {detail.invoice_document && (
                          <button
                            type="button"
                            disabled={viewingDoc === "invoice"}
                            onClick={() => handleViewDocument(detail.id, "invoice")}
                            className="flex items-center gap-2 rounded-lg border border-surface-border px-3 py-2 text-xs text-slate-300 transition hover:border-accent/50 hover:text-white disabled:opacity-50"
                          >
                            {viewingDoc === "invoice" ? "Opening…" : "View Sales Invoice"}
                          </button>
                        )}
                        {detail.eway_bill_document && (
                          <button
                            type="button"
                            disabled={viewingDoc === "eway_bill"}
                            onClick={() => handleViewDocument(detail.id, "eway_bill")}
                            className="flex items-center gap-2 rounded-lg border border-surface-border px-3 py-2 text-xs text-slate-300 transition hover:border-accent/50 hover:text-white disabled:opacity-50"
                          >
                            {viewingDoc === "eway_bill" ? "Opening…" : "View E-Way Bill"}
                          </button>
                        )}
                        {detail.lr_copy_document && (
                          <button
                            type="button"
                            disabled={viewingDoc === "lr_copy"}
                            onClick={() => handleViewDocument(detail.id, "lr_copy")}
                            className="flex items-center gap-2 rounded-lg border border-surface-border px-3 py-2 text-xs text-slate-300 transition hover:border-accent/50 hover:text-white disabled:opacity-50"
                          >
                            {viewingDoc === "lr_copy" ? "Opening…" : "View LR Copy"}
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ── Order dates & tax card ── */}
                  <div className="rounded-xl border border-surface-border bg-[#0f1419] p-4">
                    <p className="mb-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Order Details
                    </p>
                    <div className="grid grid-cols-3 gap-x-8 gap-y-3">
                      <DetailField label="Sales Date">
                        {fmtDate(detail.sales_date)}
                      </DetailField>
                      <DetailField label="Delivery Date">
                        {fmtDate(detail.delivery_date)}
                      </DetailField>
                      <DetailField label="GST Rate">
                        {detail.gst_rate}%
                      </DetailField>
                    </div>
                    {detail.notes && (
                      <div className="mt-3 border-t border-surface-border/50 pt-3">
                        <p className="mb-0.5 text-[10px] uppercase tracking-wider text-slate-500">
                          Notes
                        </p>
                        <p className="text-sm text-slate-300 leading-relaxed">
                          {detail.notes}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* ── Items table ── */}
                  <div>
                    <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Items{" "}
                      <span className="ml-1 rounded-full bg-surface-border px-1.5 py-0.5 font-normal text-slate-400">
                        {detail.lines.length}
                      </span>
                    </p>
                    <div className="overflow-hidden rounded-xl border border-surface-border">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-surface-border bg-[#0f1419]/80">
                          <tr>
                            {[
                              "Product",
                              "Code",
                              "Qty",
                              "Unit Price",
                              "Total",
                              "Notes",
                            ].map((h) => (
                              <th
                                key={h}
                                className="px-3 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500"
                              >
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {detail.lines.length === 0 ? (
                            <tr>
                              <td
                                colSpan={6}
                                className="px-3 py-4 text-center text-xs text-slate-600"
                              >
                                No line items found.
                              </td>
                            </tr>
                          ) : (
                            detail.lines.map((line, idx) => (
                              <tr
                                key={line.id}
                                className={`border-t border-surface-border/40 ${
                                  idx % 2 === 1 ? "bg-white/[0.015]" : ""
                                }`}
                              >
                                <td className="px-3 py-2.5 text-xs font-medium text-white">
                                  {line.product_name}
                                </td>
                                <td className="px-3 py-2.5 font-mono text-xs text-slate-400">
                                  {line.product_code ?? "—"}
                                </td>
                                <td className="px-3 py-2.5 text-xs text-slate-300">
                                  {line.quantity_sold}
                                </td>
                                <td className="px-3 py-2.5 font-mono text-xs text-slate-300">
                                  {fmt(line.unit_price)}
                                </td>
                                <td className="px-3 py-2.5 font-mono text-xs font-semibold text-white">
                                  {fmt(
                                    line.total_price ??
                                      line.quantity_sold * line.unit_price,
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-xs text-slate-500">
                                  {line.notes ?? "—"}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* ── Additional Costs ── */}
                  <div className="rounded-xl border border-surface-border bg-[#0f1419] p-4">
                    <p className="mb-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Additional Costs
                    </p>
                    <div className="space-y-2">
                      {acItems.map((c, i) => (
                        <div key={i} className="flex items-center gap-2">
                          <span className="flex-1 text-sm text-slate-300">{c.label}</span>
                          <span className="font-mono text-sm text-slate-300">{fmt(c.amount)}</span>
                          <button
                            type="button"
                            onClick={() => { setAcItems((p) => p.filter((_, j) => j !== i)); setAcDirty(true); }}
                            className="text-slate-600 hover:text-red-400 transition-colors text-xs leading-none px-1"
                          >×</button>
                        </div>
                      ))}
                      <div className="flex gap-2 pt-1">
                        <input
                          type="text"
                          placeholder="Label (e.g. Transport)"
                          value={acLabelDraft}
                          onChange={(e) => setAcLabelDraft(e.target.value)}
                          className="flex-1 rounded-lg border border-surface-border bg-transparent px-3 py-1.5 text-sm text-white placeholder-slate-600 focus:border-accent/50 focus:outline-none"
                        />
                        <input
                          type="number"
                          placeholder="Amount"
                          value={acAmountDraft}
                          onChange={(e) => setAcAmountDraft(e.target.value)}
                          className="w-28 rounded-lg border border-surface-border bg-transparent px-3 py-1.5 text-sm text-white placeholder-slate-600 focus:border-accent/50 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const label = acLabelDraft.trim();
                            const amount = parseFloat(acAmountDraft);
                            if (!label || isNaN(amount) || amount < 0) return;
                            setAcItems((p) => [...p, { label, amount }]);
                            setAcLabelDraft(""); setAcAmountDraft(""); setAcDirty(true);
                          }}
                          className="rounded-lg border border-surface-border px-3 py-1.5 text-xs font-semibold text-slate-300 hover:border-slate-400 hover:text-white transition-colors"
                        >+ Add</button>
                      </div>
                      {acDirty && (
                        <div className="flex justify-end pt-1">
                          <button
                            type="button"
                            disabled={acSaving}
                            onClick={async () => {
                              setAcSaving(true);
                              try {
                                const updated = await api<SODetail>(`/api/v1/sales-orders/${detail.id}/additional-costs`, {
                                  method: "PATCH",
                                  json: { items: acItems },
                                });
                                setDetail(updated);
                                setAcDirty(false);
                              } finally { setAcSaving(false); }
                            }}
                            className="rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-accent/80 disabled:opacity-60 transition-colors"
                          >{acSaving ? "Saving…" : "Save Changes"}</button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* ── Totals block ── */}
                  <div className="rounded-xl border border-surface-border bg-[#0f1419] p-4">
                    <p className="mb-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Order Summary
                    </p>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-sm text-slate-400">
                        <span>Subtotal</span>
                        <span className="font-mono">{fmt(detailSubtotal)}</span>
                      </div>
                      {acItems.map((c, i) => (
                        <div key={i} className="flex items-center justify-between text-sm text-slate-400">
                          <span>{c.label}</span>
                          <span className="font-mono">{fmt(c.amount)}</span>
                        </div>
                      ))}
                      <div className="flex items-center justify-between text-sm text-slate-400">
                        <span>
                          GST{" "}
                          <span className="text-slate-500">
                            ({detail.gst_rate}%)
                          </span>
                        </span>
                        <span className="font-mono">
                          {fmt(detailGSTAmount)}
                        </span>
                      </div>
                      {detailRoundOff !== 0 && (
                        <div className="flex items-center justify-between text-sm text-slate-400">
                          <span>Round Off</span>
                          <span className="font-mono">
                            {detailRoundOff < 0 ? "−" : "+"}
                            {fmt(Math.abs(detailRoundOff))}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between border-t border-surface-border pt-2.5 text-base font-semibold text-white">
                        <span>Grand Total</span>
                        <span className="font-mono text-accent">
                          {fmt(detailGrandTotal)}
                        </span>
                      </div>
                      <RoundOffControl
                        baseTotal={detailBaseTotal}
                        mode={detail.round_off_mode ?? "none"}
                        onApply={async (mode) => {
                          // Move the summary now, save in the background — the
                          // delta is the same arithmetic the server applies.
                          const delta = roundOffDelta(detailBaseTotal, mode);
                          const optimistic = {
                            ...detail,
                            round_off: delta,
                            round_off_mode: mode,
                            total_amount: Math.round((detailBaseTotal + delta) * 100) / 100,
                          };
                          setDetail(optimistic);
                          applyRowTotal(optimistic.id, optimistic.total_amount);
                          try {
                            const updated = await api<SODetail>(
                              `/api/v1/sales-orders/${detail.id}/round-off`,
                              { method: "PATCH", json: { mode } },
                            );
                            setDetail(updated);
                            applyRowTotal(updated.id, updated.total_amount);
                          } catch (err) {
                            // Put the saved figures back; the write didn't land.
                            setDetail(detail);
                            applyRowTotal(detail.id, detail.total_amount);
                            alert(
                              err instanceof Error
                                ? `Could not save the round-off: ${err.message}`
                                : "Could not save the round-off.",
                            );
                          }
                        }}
                      />
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          )}

        </div>
      </div>
      )}

      {/* ════════════════════════════════════════════════════════════════════
          SEND EMAIL MODAL
      ════════════════════════════════════════════════════════════════════ */}
      {emailModalRow && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={closeSendEmailModal}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-surface-border bg-[#0d1117] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-surface-border px-6 py-4">
              <p className="text-sm font-semibold text-white">
                Send Email — {emailModalRow.invoice_number}
              </p>
              <button
                type="button"
                onClick={closeSendEmailModal}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-white/[0.06] hover:text-white"
              >
                ×
              </button>
            </div>

            <div className="space-y-4 p-6">
              {emailSentOk ? (
                <>
                  <p className="text-sm text-emerald-400">
                    Email sent successfully to {emailAddress.trim()}.
                  </p>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={closeSendEmailModal}
                      className="rounded-lg border border-surface-border px-4 py-2 text-sm text-slate-300 transition hover:border-slate-400 hover:text-white"
                    >
                      Close
                    </button>
                  </div>
                </>
              ) : emailMissingDocs !== null ? (
                <>
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-400">
                    ⚠{" "}
                    {emailMissingDocs.length > 0
                      ? `Missing document${emailMissingDocs.length > 1 ? "s" : ""}: ${emailMissingDocs.join(", ")}.`
                      : "All documents are attached."}{" "}
                    Do you still want to send this email?
                  </div>
                  {emailError && <ErrorAlert message={emailError} />}
                  <div className="flex items-center justify-end gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setEmailMissingDocs(null)}
                      disabled={emailSending}
                      className="rounded-lg border border-surface-border px-4 py-2 text-sm text-slate-400 transition hover:border-slate-500 hover:text-white disabled:opacity-50"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      onClick={() => submitSendEmail(true)}
                      disabled={emailSending}
                      className="flex items-center gap-2 rounded-lg bg-accent px-5 py-2 text-sm font-semibold text-white transition hover:bg-accent/80 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {emailSending ? "Sending…" : "Send Anyway"}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-xs text-slate-500">
                    Sends the order&rsquo;s item list along with the Sales Invoice,
                    E-Way Bill, and LR Copy documents (whichever are attached) to
                    the recipient below.
                  </p>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Recipient Email
                    </label>
                    <input
                      type="email"
                      autoFocus
                      value={emailAddress}
                      onChange={(e) => setEmailAddress(e.target.value)}
                      placeholder="customer@company.com"
                      className="w-full rounded-lg border border-surface-border bg-[#0b0f14] px-3 py-2 text-sm text-white placeholder-slate-600 outline-none transition focus:border-accent focus:ring-1 focus:ring-accent/30"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      CC <span className="normal-case font-normal text-slate-600">(comma-separated)</span>
                    </label>
                    <input
                      type="text"
                      value={emailCc}
                      onChange={(e) => setEmailCc(e.target.value)}
                      placeholder="cc1@company.com, cc2@company.com"
                      className="w-full rounded-lg border border-surface-border bg-[#0b0f14] px-3 py-2 text-sm text-white placeholder-slate-600 outline-none transition focus:border-accent focus:ring-1 focus:ring-accent/30"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      BCC <span className="normal-case font-normal text-slate-600">(comma-separated)</span>
                    </label>
                    <input
                      type="text"
                      value={emailBcc}
                      onChange={(e) => setEmailBcc(e.target.value)}
                      placeholder="bcc1@company.com, bcc2@company.com"
                      className="w-full rounded-lg border border-surface-border bg-[#0b0f14] px-3 py-2 text-sm text-white placeholder-slate-600 outline-none transition focus:border-accent focus:ring-1 focus:ring-accent/30"
                    />
                  </div>
                  {emailError && <ErrorAlert message={emailError} />}
                  <div className="flex items-center justify-end gap-3 pt-1">
                    <button
                      type="button"
                      onClick={closeSendEmailModal}
                      disabled={emailSending}
                      className="rounded-lg border border-surface-border px-4 py-2 text-sm text-slate-400 transition hover:border-slate-500 hover:text-white disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => submitSendEmail(false)}
                      disabled={emailSending || !emailAddress.trim()}
                      className="flex items-center gap-2 rounded-lg bg-accent px-5 py-2 text-sm font-semibold text-white transition hover:bg-accent/80 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {emailSending ? "Sending…" : "Send"}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
