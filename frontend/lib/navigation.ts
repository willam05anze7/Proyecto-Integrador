export function safeRedirect(value: string | undefined) {
  if (!value?.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u0020]/u.test(value)) return undefined;
  const path = new URL(value, "https://autocard.invalid");
  return (["/reservar", "/mis-reservas", "/mi-perfil", "/panel"].includes(path.pathname) || /^\/panel\/[a-z]+$/.test(path.pathname)) ? path.pathname + path.search : undefined;
}
