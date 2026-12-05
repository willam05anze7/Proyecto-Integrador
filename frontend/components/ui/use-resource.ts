"use client";

import { useEffect, useState } from "react";

export function useResource<Value>(load: () => Promise<Value>) {
  const [value, setValue] = useState<Value>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void load().then((result) => {
      if (active) { setValue(result); setFailed(false); }
    }, () => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [load, attempt]);
  return { value, failed, retry: () => { setFailed(false); setAttempt((previous) => previous + 1); } };
}
