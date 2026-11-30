/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/TrailRecorder.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Records the person's footsteps in the browser while they walk, so the path can be saved with a mark ("footstep trail").
 *
 * DETAILED EXPLANATION:
 *   - "Start recording" asks the browser for location updates (the browser shows its permission pop-up). Each new position is added to the
 *     trail only when its accuracy is better than 50 m and it moved at least 5 metres from the previous point, which keeps the trail clean and small.
 *     The server later simplifies the line further before saving.
 *   - While recording the component shows the number of points, the walked distance and the elapsed time. "Stop" ends it; "Clear" throws the trail away.
 *   - A trail holds up to 5000 points (the server's limit); recording stops by itself at that number.
 *   - IMPORTANT LIMIT OF A WEBSITE: the browser pauses location updates when the tab is hidden or the screen is off. The mobile app is the
 *     better tool for long walks. The component says so.
 *   - The component only manages the list of points (the parent owns them and sends them to the server with the mark). Recording stops when the
 *     component is closed, so GPS never keeps running in the background by accident.
 *
 * CONNECTS TO: lib/geo.ts (distance), lib/endpoints.ts (TrailPoint type), components/ui.tsx (Notice).
 *
 * AI NOTE: Only start watching GPS after the person presses the button. Always clear the watch on unmount.
 */
import { useEffect, useRef, useState } from "react";
import { trailLength, haversineMeters } from "../lib/geo";
import type { TrailPoint } from "../lib/endpoints";
import { formatDistance, formatDuration } from "../lib/format";
import { Notice } from "./ui";

const MAX_POINTS = 5000;

export default function TrailRecorder({ points, onChange }: { points: TrailPoint[]; onChange: (points: TrailPoint[]) => void }) {
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const watchId = useRef<number | null>(null);
  const pointsRef = useRef<TrailPoint[]>(points);

  useEffect(() => {
    pointsRef.current = points;
  }, [points]);

  function stop() {
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
    setRecording(false);
  }

  useEffect(() => stop, []);

  function start() {
    setError(null);
    if (!("geolocation" in navigator)) {
      setError("Your browser cannot share your location.");
      return;
    }
    watchId.current = navigator.geolocation.watchPosition(
      (position) => {
        if (position.coords.accuracy > 50) return;
        const next: TrailPoint = { lat: position.coords.latitude, lng: position.coords.longitude, t: position.timestamp };
        const last = pointsRef.current[pointsRef.current.length - 1];
        if (last && haversineMeters(last, next) < 5) return;
        if (pointsRef.current.length >= MAX_POINTS) {
          stop();
          return;
        }
        const updated = [...pointsRef.current, next];
        pointsRef.current = updated;
        onChange(updated);
      },
      (err) => {
        setError(err.code === 1 ? "Location permission was refused. Allow it in your browser settings." : "Your location could not be read.");
        stop();
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
    );
    setRecording(true);
  }

  const first = points[0]?.t;
  const last = points[points.length - 1]?.t;
  const seconds = first !== undefined && last !== undefined ? (last - first) / 1000 : 0;

  return (
    <div className="stack">
      <strong>Footstep trail (optional)</strong>
      <div className="row">
        {!recording ? (
          <button type="button" className="btn btn-secondary" onClick={start} disabled={points.length >= MAX_POINTS}>
            👣 {points.length > 0 ? "Continue recording" : "Start recording"}
          </button>
        ) : (
          <button type="button" className="btn btn-danger" onClick={stop}>
            ⏹ Stop
          </button>
        )}
        {points.length > 0 && !recording ? (
          <button type="button" className="btn btn-ghost" onClick={() => onChange([])}>
            Clear trail
          </button>
        ) : null}
      </div>
      {points.length > 0 ? (
        <span className="muted small">
          {recording ? "🔴 Recording · " : ""}
          {points.length} points · {formatDistance(trailLength(points))}
          {seconds > 0 ? ` · ${formatDuration(seconds)}` : ""}
        </span>
      ) : null}
      {error ? <Notice kind="warn">{error}</Notice> : null}
      <span className="muted small">Keep this tab open and the screen on while recording. For long walks the mobile app works better.</span>
    </div>
  );
}

// File: web/src/components/TrailRecorder.tsx
// End of file