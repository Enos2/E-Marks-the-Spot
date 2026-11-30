/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/hooks.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Small reusable React hooks and helpers used by many pages: loading data with a spinner and error message (useAsync), repeating a task
 *   on a timer (useInterval), and reading the visitor's GPS position from the browser (getBrowserPosition).
 *
 * DETAILED EXPLANATION:
 *   useAsync(loader, deps): runs `loader()` when the page opens and whenever `deps` change, and returns { data, error, loading, reload }.
 *     - Results of an outdated request are ignored (if the visitor navigates away quickly, nothing is set on a closed page).
 *     - `error` is already a friendly sentence (describeError); `reload()` runs the loader again.
 *   useInterval(callback, delayMs): calls `callback` every delayMs; pass null to pause. Always uses the latest callback.
 *   getBrowserPosition(): asks the browser for the current location ONLY when it is called (privacy: nothing is read in the background),
 *   with high accuracy and a 15-second limit. Failures become plain sentences ("Location permission was refused. ..."), never raw codes.
 *   Browsers only allow location on https:// pages or on localhost.
 *
 * AI NOTE: Never call getBrowserPosition() automatically on page load; only after the visitor presses a button that explains why.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { describeError } from "./api";

export interface GeoPoint {
  lat: number;
  lng: number;
  accuracy: number;
}

function geolocationMessage(code: number): string {
  if (code === 1) return "Location permission was refused. Allow location for this site in your browser settings and try again.";
  if (code === 2) return "Your location could not be determined. Check that GPS or location services are on.";
  if (code === 3) return "Finding your location took too long. Move to a spot with a better signal and try again.";
  return "Your location could not be read.";
}

export function getBrowserPosition(options?: PositionOptions): Promise<GeoPoint> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      reject(new Error("Your browser cannot share your location."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({ lat: position.coords.latitude, lng: position.coords.longitude, accuracy: position.coords.accuracy }),
      (error) => reject(new Error(geolocationMessage(error.code))),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 10_000, ...options },
    );
  });
}

interface AsyncState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

export function useAsync<T>(loader: () => Promise<T>, deps: readonly unknown[]): AsyncState<T> & { reload: () => void } {
  const [state, setState] = useState<AsyncState<T>>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((previous) => ({ data: previous.data, error: null, loading: true }));
    loader()
      .then((data) => {
        if (!cancelled) setState({ data, error: null, loading: false });
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ data: null, error: describeError(err), loading: false });
      });
    return () => {
      cancelled = true;
    };
    // The caller decides when to reload through `deps`; `loader` is intentionally not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { ...state, reload };
}

export function useInterval(callback: () => void, delayMs: number | null): void {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  }, [callback]);

  useEffect(() => {
    if (delayMs === null) return;
    const id = setInterval(() => saved.current(), delayMs);
    return () => clearInterval(id);
  }, [delayMs]);
}

// File: web/src/lib/hooks.ts
// End of file