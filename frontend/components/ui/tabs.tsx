"use client";

import { useId, useState, type KeyboardEvent, type ReactNode } from "react";

export type TabItem<Key extends string> = {
  key: Key;
  label: string;
  content: ReactNode;
};

export function Tabs<Key extends string>({ label, tabs }: { label: string; tabs: readonly TabItem<Key>[] }) {
  const id = useId();
  const [active, setActive] = useState<Key>(tabs[0].key);
  const current = tabs.find((tab) => tab.key === active) ?? tabs[0];

  function move(event: KeyboardEvent<HTMLButtonElement>, direction: number) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const index = tabs.findIndex((tab) => tab.key === current.key);
    const next = tabs[(index + direction + tabs.length) % tabs.length];
    setActive(next.key);
    document.getElementById(`${id}-tab-${next.key}`)?.focus();
  }

  return <div className="tabs">
    <div className="panel-tabs" role="tablist" aria-label={label}>
      {tabs.map((tab) => {
        const selected = tab.key === current.key;
        return <button key={tab.key} type="button" role="tab" className="panel-tab"
          id={`${id}-tab-${tab.key}`} aria-selected={selected} aria-controls={`${id}-panel-${tab.key}`}
          tabIndex={selected ? 0 : -1} onClick={() => setActive(tab.key)}
          onKeyDown={(event) => move(event, event.key === "ArrowRight" ? 1 : -1)}>
          {tab.label}
        </button>;
      })}
    </div>
    <div className="stack" role="tabpanel" id={`${id}-panel-${current.key}`}
      aria-labelledby={`${id}-tab-${current.key}`} tabIndex={0}>
      {current.content}
    </div>
  </div>;
}
