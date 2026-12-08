// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

const STORAGE_KEY = 'thunderid-console-gateway';

const listeners = new Set<() => void>();

function read(): string | undefined {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

let current: string | undefined = read();

/** The gateway the admin last chose, kept in this browser. */
export function getSelectedGatewayId(): string | undefined {
  return current;
}

/** Chooses the gateway the console works on, or with undefined, goes back to the one it would pick itself. */
export function setSelectedGatewayId(id: string | undefined): void {
  if (id === current) {
    return;
  }
  current = id;
  try {
    if (id === undefined) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, id);
    }
  } catch {
    // The choice then lasts until the page is closed.
  }
  listeners.forEach((listener) => listener());
}

export function subscribeToSelectedGateway(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
