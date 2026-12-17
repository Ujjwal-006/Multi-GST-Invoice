export interface User {
  id: number;
  email: string;
  full_name: string;
  role: "admin" | "reviewer" | "uploader" | string;
  is_active: boolean;
  created_at: string;
}

export interface FinancialYear {
  id: number;
  client_id: number;
  label: string;
  start_date: string;
  end_date: string;
}

export interface Client {
  id: number;
  code: string;
  legal_name: string;
  gstin: string;
  state_code: string;
  tally_company_name: string;
  financial_years: FinancialYear[];
}

export interface DocumentMeta {
  id: number;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  source: string;
  extraction_method: string;
  ocr_confidence: string | null;
  raw_text: string | null;
  created_at: string;
}

export interface LineItem {
  id: number;
  line_no: number;
  description: string;
  hsn_sac: string | null;
  quantity: string;
  rate: string;
  taxable_value: string;
  gst_rate: string;
  cgst_amount: string;
  sgst_amount: string;
  igst_amount: string;
  line_total: string;
}

export interface LineItemPatch {
  line_no: number;
  description: string;
  hsn_sac: string | null;
  quantity: string;
  rate: string;
  taxable_value: string;
  gst_rate: string;
  cgst_amount: string;
  sgst_amount: string;
  igst_amount: string;
  line_total: string;
}

export interface ValidationResult {
  id: number;
  rule_code: string;
  severity: "ERROR" | "WARNING" | string;
  field_name: string | null;
  message: string;
  is_resolved: boolean;
  created_at: string;
}

export interface InvoiceSummary {
  id: number;
  client_id: number;
  fy_id: number;
  status: string;
  supplier_name: string | null;
  supplier_gstin: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  grand_total: string;
  error_message: string | null;
  created_at: string;
}

export interface InvoiceDetail {
  id: number;
  document_id: number;
  client_id: number;
  fy_id: number;
  status: string;
  supplier_name: string | null;
  supplier_gstin: string | null;
  buyer_gstin: string | null;
  invoice_number: string | null;
  normalized_invoice_no: string | null;
  invoice_date: string | null;
  place_of_supply_code: string | null;
  reverse_charge: boolean;
  taxable_total: string;
  cgst_total: string;
  sgst_total: string;
  igst_total: string;
  cess_total: string;
  round_off: string;
  grand_total: string;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  document: DocumentMeta;
  line_items: LineItem[];
  validation_results: ValidationResult[];
}

export interface ReviewQueueItem {
  id: number;
  client_id: number;
  fy_id: number;
  status: string;
  supplier_name: string | null;
  supplier_gstin: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  grand_total: string;
  original_filename: string;
  extraction_method: string;
  ocr_confidence: string | null;
  error_count: number;
  warning_count: number;
  created_at: string;
}

export interface InvoicePatchPayload {
  supplier_name: string | null;
  supplier_gstin: string | null;
  buyer_gstin: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  place_of_supply_code: string | null;
  reverse_charge: boolean;
  taxable_total: string;
  cgst_total: string;
  sgst_total: string;
  igst_total: string;
  cess_total: string;
  round_off: string;
  grand_total: string;
  line_items: LineItemPatch[];
}

export interface BulkApproveResult {
  approved_ids: number[];
  skipped: Array<{ id: number; reason: string }>;
}

export interface DashboardSummary {
  status_counts: {
    QUEUED: number;
    EXTRACTING: number;
    NEEDS_REVIEW: number;
    READY_TO_APPROVE: number;
    APPROVED: number;
    REJECTED: number;
    FAILED: number;
    total: number;
  };
  financial_totals: {
    approved: {
      taxable_total: string;
      cgst_total: string;
      sgst_total: string;
      igst_total: string;
      grand_total: string;
    };
    pending: {
      taxable_total: string;
      cgst_total: string;
      sgst_total: string;
      igst_total: string;
      grand_total: string;
    };
  };
  top_validation_errors: Array<{
    rule_code: string;
    severity: string;
    count: number;
  }>;
  recent_activity: Array<{
    id: number;
    client_id: number;
    invoice_id: number | null;
    invoice_number: string | null;
    action: string;
    field_name: string | null;
    old_value: string | null;
    new_value: string | null;
    created_at: string;
  }>;
}

export interface ExportPreview {
  approved_count: number;
  taxable_total: string;
  cgst_total: string;
  sgst_total: string;
  igst_total: string;
  cess_total: string;
  grand_total: string;
  invoices: InvoiceSummary[];
}

export interface AuditLogEntry {
  id: number;
  client_id: number;
  invoice_id: number | null;
  invoice_number: string | null;
  user_id: number | null;
  user_email: string | null;
  user_full_name: string | null;
  action: string;
  field_name: string | null;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") return body.detail;
    if (body?.detail?.message) return body.detail.message;
    return JSON.stringify(body);
  } catch {
    return `${res.status} ${res.statusText}`;
  }
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    credentials: "include",
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export function formatInr(value: string | number): string {
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function fetchMe(): Promise<User> {
  return apiFetch<User>("/api/auth/me");
}

export function fetchUsers(): Promise<User[]> {
  return apiFetch<User[]>("/api/users");
}

export function login(email: string, password: string): Promise<User> {
  return apiFetch<User>("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
}

export function logout(): Promise<{ status: string }> {
  return apiFetch<{ status: string }>("/api/auth/logout", { method: "POST" });
}

export function fetchClients(): Promise<Client[]> {
  return apiFetch<Client[]>("/api/clients");
}

export function fetchInvoices(
  clientId: number,
  fyId?: number,
  statusFilter?: string
): Promise<InvoiceSummary[]> {
  const params = new URLSearchParams();
  if (fyId !== undefined) params.set("fy_id", String(fyId));
  if (statusFilter) params.set("status", statusFilter);
  const qs = params.toString() ? `?${params.toString()}` : "";
  return apiFetch<InvoiceSummary[]>(`/api/clients/${clientId}/invoices${qs}`);
}

export function fetchInvoiceDetail(clientId: number, invoiceId: number): Promise<InvoiceDetail> {
  return apiFetch<InvoiceDetail>(`/api/clients/${clientId}/invoices/${invoiceId}`);
}

export function uploadInvoiceFiles(
  clientId: number,
  fyId: number,
  files: File[]
): Promise<InvoiceSummary[]> {
  const form = new FormData();
  form.append("fy_id", String(fyId));
  for (const file of files) {
    form.append("files", file);
  }
  return apiFetch<InvoiceSummary[]>(`/api/clients/${clientId}/invoices/upload`, {
    method: "POST",
    body: form,
  });
}

export function fetchReviewQueue(clientId: number, fyId?: number): Promise<ReviewQueueItem[]> {
  const qs = fyId !== undefined ? `?fy_id=${fyId}` : "";
  return apiFetch<ReviewQueueItem[]>(`/api/clients/${clientId}/review-queue${qs}`);
}

export function patchInvoice(
  clientId: number,
  invoiceId: number,
  payload: InvoicePatchPayload
): Promise<InvoiceDetail> {
  return apiFetch<InvoiceDetail>(`/api/clients/${clientId}/invoices/${invoiceId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function approveInvoice(
  clientId: number,
  invoiceId: number,
  confirmWarnings = true
): Promise<InvoiceDetail> {
  return apiFetch<InvoiceDetail>(`/api/clients/${clientId}/invoices/${invoiceId}/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirm_warnings: confirmWarnings }),
  });
}

export function rejectInvoice(
  clientId: number,
  invoiceId: number,
  reason?: string
): Promise<InvoiceDetail> {
  return apiFetch<InvoiceDetail>(`/api/clients/${clientId}/invoices/${invoiceId}/reject`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason: reason || null }),
  });
}

export function bulkApproveInvoices(
  clientId: number,
  invoiceIds: number[]
): Promise<BulkApproveResult> {
  return apiFetch<BulkApproveResult>(`/api/clients/${clientId}/invoices/bulk-approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ invoice_ids: invoiceIds }),
  });
}

export function fetchDashboardSummary(
  clientId?: number | null,
  fyId?: number | null
): Promise<DashboardSummary> {
  const params = new URLSearchParams();
  if (clientId !== undefined && clientId !== null) params.set("client_id", String(clientId));
  if (fyId !== undefined && fyId !== null) params.set("fy_id", String(fyId));
  const qs = params.toString() ? `?${params.toString()}` : "";
  return apiFetch<DashboardSummary>(`/api/dashboard/summary${qs}`);
}

export function fetchExportPreview(
  clientId: number,
  fyId?: number | null,
  month?: string
): Promise<ExportPreview> {
  const params = new URLSearchParams();
  if (fyId !== undefined && fyId !== null) params.set("fy_id", String(fyId));
  if (month) params.set("month", month);
  const qs = params.toString() ? `?${params.toString()}` : "";
  return apiFetch<ExportPreview>(`/api/clients/${clientId}/exports/preview${qs}`);
}

export function fetchAuditLogs(
  clientId: number,
  filters: { userId?: number; action?: string; invoiceNumber?: string }
): Promise<AuditLogEntry[]> {
  const params = new URLSearchParams();
  if (filters.userId !== undefined) params.set("user_id", String(filters.userId));
  if (filters.action) params.set("action", filters.action);
  if (filters.invoiceNumber) params.set("invoice_number", filters.invoiceNumber);
  const qs = params.toString() ? `?${params.toString()}` : "";
  return apiFetch<AuditLogEntry[]>(`/api/clients/${clientId}/audit-logs${qs}`);
}

export function invoiceFileUrl(clientId: number, invoiceId: number): string {
  return `/api/clients/${clientId}/invoices/${invoiceId}/file`;
}

export function exportDownloadUrl(
  clientId: number,
  endpoint: "csv" | "tally-xml" | "tally-masters-xml" | "monthly-register",
  fyId?: number | null,
  month?: string,
  format?: "xlsx" | "csv"
): string {
  const params = new URLSearchParams();
  if (fyId !== undefined && fyId !== null) params.set("fy_id", String(fyId));
  if (month) params.set("month", month);
  if (format) params.set("format", format);
  const qs = params.toString() ? `?${params.toString()}` : "";
  return `/api/clients/${clientId}/exports/${endpoint}${qs}`;
}
