import { createProductionWithAuthoritativeIds } from "@/lib/productionCreate";
import type { CreateProductionBatchInput, CreateProductionLabelInput } from "@/lib/productionCreate";
import { executeGovernedPrintBatch } from "@/lib/governedPrint";
import { buildProductionLabelPayload } from "@/lib/labelPayloads";
import type { ProductionLabel } from "@/lib/types";
import { errorMessage } from "@/lib/utils";

type GovernedPrintRequest = Parameters<typeof executeGovernedPrintBatch>[0][number];

export type ProductionSavePrintSuccess = {
  status: "success";
  batchNo: string;
  labels: ProductionLabel[];
};

export type ProductionSavePrintPrintFailed = {
  status: "print_failed";
  message: string;
  batchNo: string;
  labels: ProductionLabel[];
  pendingRequests: GovernedPrintRequest[];
  idempotencyKey: string;
};

export type ProductionSavePrintSaveFailed = {
  status: "save_failed";
  message: string;
};

export type ProductionSavePrintOutcome =
  | ProductionSavePrintSuccess
  | ProductionSavePrintPrintFailed
  | ProductionSavePrintSaveFailed;

export async function createProductionThenPrint(opts: {
  batchInput: CreateProductionBatchInput;
  labelInputs: CreateProductionLabelInput[];
  idempotencyKey: string;
  printContext: {
    mfgDate: string;
    shelfLifeDays: string;
    netWeight: string;
    grossWeight: string;
    productName?: string;
    sku?: string;
    actorId?: string;
    actorName?: string;
  };
}): Promise<ProductionSavePrintOutcome> {
  let created: ProductionLabel[];
  let batchNo: string;
  try {
    const result = await createProductionWithAuthoritativeIds(
      opts.batchInput,
      opts.labelInputs,
      opts.idempotencyKey,
    );
    created = result.labels;
    batchNo = result.batch.batch_no;
  } catch (err: unknown) {
    return { status: "save_failed", message: errorMessage(err, "Failed to save production labels") };
  }

  const governedRequests: GovernedPrintRequest[] = created.map(label => ({
    surface: "production_label" as const,
    refId: label.id,
    barcodeIdentity: label.label_no,
    payload: buildProductionLabelPayload({
      productName: opts.printContext.productName,
      sku: opts.printContext.sku,
      batchNo,
      mfgDate: opts.printContext.mfgDate,
      shelfLifeDays: opts.printContext.shelfLifeDays,
      netWeight: opts.printContext.netWeight,
      grossWeight: opts.printContext.grossWeight,
      labelNo: label.label_no,
    }),
    actorId: opts.printContext.actorId,
    actorName: opts.printContext.actorName,
  }));

  try {
    const governedBatch = await executeGovernedPrintBatch(governedRequests);
    const failures = governedBatch.results
      .map((result, index) => ({
        result,
        identity: created.at(index)?.label_no ?? `item-${index + 1}`,
        request: governedRequests.at(index),
      }))
      .filter(entry => entry.result.ok === false);

    if (failures.length > 0) {
      const identities = failures.map(f => f.identity).join(", ");
      const firstFailure = failures.at(0);
      const firstMessage = firstFailure?.result.ok === false ? firstFailure.result.message : "Unknown command failure";
      const failedRequests = failures
        .map(f => f.request)
        .filter((request): request is GovernedPrintRequest => Boolean(request));
      return {
        status: "print_failed",
        message: `Labels saved, but ${failures.length} of ${created.length} label print commands failed: ${identities}. ${firstMessage}`,
        batchNo,
        labels: created,
        pendingRequests: failedRequests.length > 0 ? failedRequests : governedRequests,
        idempotencyKey: opts.idempotencyKey,
      };
    }
  } catch (printErr: unknown) {
    const printMessage = errorMessage(printErr, "Label print commands could not be recorded");
    return {
      status: "print_failed",
      message: `Labels saved, but label print commands failed: ${printMessage}`,
      batchNo,
      labels: created,
      pendingRequests: governedRequests,
      idempotencyKey: opts.idempotencyKey,
    };
  }

  return { status: "success", batchNo, labels: created };
}