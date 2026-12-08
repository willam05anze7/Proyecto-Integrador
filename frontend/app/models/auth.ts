export type UserProfile = {
  id_perfil: number;
  nombre: string;
  email: string;
  tipo_perfil: "empleado" | "cliente";
  estado: string;
  rol: string | null;
  sucursal: string | null;
};

export type LoginCredentials = {
  email: string;
  password: string;
};

export type UserCatalogOption = {
  id: number;
  nombre: string;
};

export type ManagedUser = {
  id_usuario: number;
  nombre: string;
  usuario: string;
  email: string | null;
  estado: string;
  id_rol: number;
  id_sucursal: number;
  rol: string;
  sucursal: string;
};

export type NewUser = {
  nombre: string;
  usuario: string;
  email: string;
  id_rol: number;
  id_sucursal: number;
};

export type EmployeeChanges = Partial<Omit<NewUser, "email">>;

export type CustomerRegistration = LoginCredentials & {
  nombre: string;
  apellido: string;
  telefono: string;
  tipo_documento: "CI" | "PASAPORTE";
  numero_documento: string;
  fecha_nacimiento: string;
  tipo_cliente: "local" | "turista";
};
