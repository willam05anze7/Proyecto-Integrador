export function readStored<Value>(key: string, fallback: Value): Value {
  if (typeof window === "undefined") return fallback;
  try {
    const value = window.localStorage.getItem(key);
    return value ? JSON.parse(value) as Value : fallback;
  } catch {
    return fallback;
  }
}

export function saveStored<Value>(key: string, value: Value) {
  window.localStorage.setItem(key, JSON.stringify(value));
}

export function clearStored(key: string) {
  window.localStorage.removeItem(key);
}
