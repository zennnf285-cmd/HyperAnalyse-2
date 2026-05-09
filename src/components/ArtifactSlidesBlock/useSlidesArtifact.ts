"use client";

import { useEffect, useRef, useState } from "react";

import type { StoredSlidesArtifact } from "./schema";

interface CacheEntry {
  promise?: Promise<StoredSlidesArtifact>;
  data?: StoredSlidesArtifact;
  error?: string;
}

const cache = new Map<string, CacheEntry>();

function cacheKey(artifactId: string, version: string): string {
  return `${artifactId}:${version}`;
}

interface FetchSlidesResult {
  artifact: StoredSlidesArtifact;
}

async function fetchArtifact(
  artifactId: string,
  version: string,
  signal?: AbortSignal,
): Promise<StoredSlidesArtifact> {
  const key = cacheKey(artifactId, version);
  const existing = cache.get(key);
  if (existing?.data) return existing.data;
  if (existing?.promise) return existing.promise;

  const promise = (async () => {
    const res = await fetch(
      `/api/artifact/${encodeURIComponent(artifactId)}?version=${encodeURIComponent(version)}`,
      { signal, cache: "no-store" },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(text || `Request failed: ${res.status}`);
    }
    const body = (await res.json()) as FetchSlidesResult;
    if (!body?.artifact) {
      throw new Error("Artifact response was empty");
    }
    cache.set(key, { data: body.artifact });
    return body.artifact;
  })().catch((err) => {
    // Don't pollute the cache when the request was simply cancelled — we want
    // a future caller to be able to retry rather than reading a stale abort.
    const aborted =
      (err instanceof DOMException && err.name === "AbortError") ||
      signal?.aborted === true;
    if (!aborted) {
      cache.set(key, {
        error: err instanceof Error ? err.message : String(err),
      });
    } else {
      cache.delete(key);
    }
    throw err;
  });

  cache.set(key, { promise });
  return promise;
}

export interface UseSlidesArtifactState {
  data: StoredSlidesArtifact | null;
  isLoading: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * Fetches `/api/artifact/[artifactId]?version=...` and returns
 * `{ data, isLoading, error }`. Results are cached by `${artifactId}:${version}`
 * so repeated mounts (e.g. opening the artifact panel) don't re-fetch.
 *
 * State is derived from the module-level `cache` Map plus a render-tick
 * counter — we never call `setState` synchronously inside an effect.
 */
export function useSlidesArtifact(
  artifactId: string,
  version: string,
): UseSlidesArtifactState {
  const [, setTick] = useState(0);
  const cancelRef = useRef<AbortController | null>(null);

  const key = artifactId && version ? cacheKey(artifactId, version) : null;
  const entry = key ? cache.get(key) : undefined;
  const data = entry?.data ?? null;
  const error = entry?.error ?? null;
  const isLoading = Boolean(key) && !data && !error;

  useEffect(() => {
    if (!key || data || error) return;
    cancelRef.current?.abort();
    const controller = new AbortController();
    cancelRef.current = controller;
    fetchArtifact(artifactId, version, controller.signal)
      .then(() => {
        if (!controller.signal.aborted) setTick((t) => t + 1);
      })
      .catch(() => {
        if (!controller.signal.aborted) setTick((t) => t + 1);
      });
    return () => {
      controller.abort();
    };
  }, [key, artifactId, version, data, error]);

  return {
    data,
    isLoading,
    error,
    reload: () => {
      if (key) cache.delete(key);
      setTick((t) => t + 1);
    },
  };
}
