/**
 * Core gives signed-in users no insert or update on `ols_*` tables. In live mode each client write
 * goes through the Core function that checks the caller's role and stamps the actor.
 */
type Call = { fn: string; args: Record<string, unknown> };

const INSERTS: Record<string, string> = {
  ols_cartons: "trace_create_carton_v1",
  ols_print_jobs: "trace_record_print_job_v1",
  ols_print_logs: "trace_record_print_log_v1",
  ols_scan_history: "trace_record_scan_v1",
  ols_reprint_requests: "trace_create_reprint_request_v1",
  ols_label_templates: "trace_save_label_template_v1",
  ols_audit_logs: "trace_record_audit_v1",
};

export function liveInsert(table: string, row: object): Call | null {
  const fn = INSERTS[table];
  return fn ? { fn, args: { p_row: row } } : null;
}

export function liveUpdate(table: string, id: string, patch: object): Call | null {
  const values = patch as Record<string, unknown>;
  if (table === "ols_scan_history") {
    return { fn: "trace_update_scan_sync_v1", args: { p_scan_history_id: id, p_patch: values.metadata ?? {} } };
  }
  if (table === "ols_reprint_requests" && values.status === "rejected") {
    return { fn: "trace_reject_reprint_request_v1", args: { p_request_id: id, p_reason: values.reason ?? null } };
  }
  return null;
}
