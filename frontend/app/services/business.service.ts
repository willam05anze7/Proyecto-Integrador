export type Notice = { id: string; kind: string; source_id: string; created_at: string; read_at: string | null };
export type BusinessGroup = { name: string; rows: { label: string; value: string | null; detail?: string | null }[] };
export type BusinessReport = {
  branch: number; start: string; end: string; generated_at: string;
  partial: boolean; groups: BusinessGroup[]; unavailable: string[];
};

export class BusinessError extends Error {
  constructor(readonly status: number) { super(`Business HTTP ${status}`); }
}

async function request<T>(path: string, method = "GET"): Promise<T> {
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false") throw new BusinessError(404);
  const response = await fetch(`/api/business/${path}`, { method, cache: "no-store" });
  if (!response.ok) throw new BusinessError(response.status);
  return response.json() as Promise<T>;
}

export const business = {
  unread: () => request<{ count: number }>("notifications/unread-count"),
  notices: (offset: number, unread: boolean) =>
    request<Notice[]>(`notifications?offset=${offset}&limit=25&unread=${unread}`),
  read: (id: string) => request<Notice>(`notifications/${id}/read`, "POST"),
  readAll: () => request<{ updated: number }>("notifications/read-all", "POST"),
  report: (kind: string, filters: URLSearchParams) =>
    request<BusinessReport>(`reports/${kind}?${filters}`),
};
