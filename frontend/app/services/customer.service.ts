type Customer = {
  id_cliente: number;
  nombre: string;
  apellido: string;
  numero_documento: string;
  estado: string;
};
type Details = Customer & { email: string; telefono: string };
export type OwnProfileEdit = Pick<Details, "nombre" | "apellido" | "telefono">;

async function request<T>(path = "", edit?: OwnProfileEdit): Promise<T> {
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false") throw new Error("Clientes remotos no disponibles.");
  const response = await fetch(`/api/customers${path}`, {
    cache: "no-store",
    ...(edit ? { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(edit) } : {}),
  });
  if (!response.ok) throw new Error(`Clientes HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

export function fetchCustomers(search: string, offset: number) {
  return request<Customer[]>(`?${new URLSearchParams({ q: search, offset: String(offset), limit: "25" })}`);
}

export function fetchOwnCustomer() {
  return request<Details>("/me");
}

export function editOwnCustomer(edit: OwnProfileEdit) {
  return request<Details>("/me", edit);
}
