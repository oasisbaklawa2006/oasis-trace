// Company details printed on labels. The record of truth is Core's
// app_settings row "company_identity"; these values are used when it cannot
// be read, so a label never prints without them.
import { useEffect, useState } from "react";
import { supabase, supabaseConfigured } from "./supabase";

export interface CompanyIdentity {
  legalName: string;
  addressLines: string[];
  carePhone: string;
  careHours: string;
  fssai: string;
  gstin: string;
}

export const DEFAULT_COMPANY_IDENTITY: CompanyIdentity = {
  legalName: "TCF Chocolates & Gifts Pvt. Ltd.",
  addressLines: ["10/62, Kirti Nagar Industrial Area", "New Delhi - 110015, INDIA"],
  carePhone: "+91-9999792959",
  careHours: "10 AM - 6 PM, weekdays only",
  fssai: "13320007000438",
  gstin: "07AAFCT0640R1ZZ",
};

/** Field by field: anything missing or blank in Core keeps the built-in value. */
export function parseCompanyIdentity(value: unknown): CompanyIdentity {
  const row = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const text = (key: string, fallback: string) => {
    const v = row[key];
    return typeof v === "string" && v.trim() ? v.trim() : fallback;
  };
  const lines = Array.isArray(row.address_lines)
    ? row.address_lines.filter((l): l is string => typeof l === "string" && !!l.trim())
    : [];
  const d = DEFAULT_COMPANY_IDENTITY;
  return {
    legalName: text("legal_name", d.legalName),
    addressLines: lines.length ? lines : d.addressLines,
    carePhone: text("care_phone", d.carePhone),
    careHours: text("care_hours", d.careHours),
    fssai: text("fssai_licence_number", d.fssai),
    gstin: text("gstin", d.gstin),
  };
}

export async function loadCompanyIdentity(): Promise<CompanyIdentity> {
  if (!supabaseConfigured) return DEFAULT_COMPANY_IDENTITY;
  try {
    const { data, error } = await supabase!
      .from("app_settings")
      .select("setting_value")
      .eq("setting_key", "company_identity")
      .maybeSingle();
    return error ? DEFAULT_COMPANY_IDENTITY : parseCompanyIdentity(data?.setting_value);
  } catch {
    return DEFAULT_COMPANY_IDENTITY;
  }
}

/** For on-screen previews; printing calls loadCompanyIdentity itself. */
export function useCompanyIdentity(): CompanyIdentity {
  const [company, setCompany] = useState(DEFAULT_COMPANY_IDENTITY);
  useEffect(() => { void loadCompanyIdentity().then(setCompany); }, []);
  return company;
}
