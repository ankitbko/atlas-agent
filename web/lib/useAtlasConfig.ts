"use client";

// useAtlasConfig — load/persist the connection config (local vs Foundry) in localStorage.

import { useEffect, useState } from "react";
import { AtlasConfig, defaultConfig, loadConfig, saveConfig } from "./config";

export function useAtlasConfig() {
  const [config, setConfigState] = useState<AtlasConfig>(defaultConfig);
  const [ready, setReady] = useState(false);

  // Load on the client only (avoids SSR/localStorage mismatch).
  useEffect(() => {
    setConfigState(loadConfig());
    setReady(true);
  }, []);

  const setConfig = (next: AtlasConfig) => {
    setConfigState(next);
    saveConfig(next);
  };

  return { config, setConfig, ready };
}
