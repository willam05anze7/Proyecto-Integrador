const databaseName = "auto-card-browser";
const collection = "drafts";

function openDraftDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(collection);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("draftStorage"));
  });
}

export async function saveDraft(key: string, entries: [string, FormDataEntryValue][]) {
  const database = await openDraftDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(collection, "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(new Error("draftStorage"));
      transaction.objectStore(collection).put(entries, key);
    });
  } finally { database.close(); }
}

export async function getDraft(key: string) {
  const database = await openDraftDatabase();
  try {
    return await new Promise<[string, FormDataEntryValue][]>((resolve, reject) => {
      const request = database.transaction(collection).objectStore(collection).get(key);
      request.onsuccess = () => resolve(request.result ?? []);
      request.onerror = () => reject(new Error("draftStorage"));
    });
  } finally { database.close(); }
}
