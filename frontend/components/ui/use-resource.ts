"use client";

import { useEffect, useState } from "react";

export function useResource<Value>(load: () => Promise<Value>) {
  const [value, setValue] = useState<Value>();
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void load().then((result) => {
      if (active) { setValue(result); setFailed(false); setError(undefined); }
    }, (reason: unknown) => {
      if (active) { setFailed(true); setError(reason); }
    });
    return () => { active = false; };
  }, [load, attempt]);
  return { value, failed, error, retry: () => { setFailed(false); setAttempt((previous) => previous + 1); } };
}
