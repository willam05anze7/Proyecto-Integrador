"use client";

import { useEffect, useState } from "react";

export function useResource<Value>(load: () => Promise<Value>) {
  const [value, setValue] = useState<Value>();
  const [failure, setFailure] = useState<{ reason: unknown }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void load().then((result) => {
      if (active) { setValue(result); setFailure(undefined); }
    }, (reason: unknown) => {
      if (active) setFailure({ reason });
    });
    return () => { active = false; };
  }, [load, attempt]);
  return { value, failed: !!failure, error: failure?.reason, failure, retry: () => { setFailure(undefined); setAttempt((previous) => previous + 1); } };
}
