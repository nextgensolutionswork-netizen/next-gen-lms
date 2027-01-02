import type * as Service from './onboarding-service';
import { store } from './data-store';

async function call(path: string) {
  const response = await fetch(`/api/onboarding${path}`, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
  });
  const rawText = await response.text();
  let data: any = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }
  if (!response.ok || !data?.success) {
    const fallbackText =
      rawText && !rawText.trim().startsWith('<') ? rawText.trim().slice(0, 180) : '';
    throw new Error(
      data?.error || fallbackText || `Onboarding request failed (HTTP ${response.status}).`
    );
  }
  if (data.case) {
    store.onboardingCases = [
      data.case,
      ...store.onboardingCases.filter((c) => c.id !== data.case.id),
    ];
  }
  return data;
}

export const getOnboardingAuditLogs: typeof Service.getOnboardingAuditLogs = async (id) =>
  (await call(`/cases/${encodeURIComponent(id)}`)).auditEvents;
