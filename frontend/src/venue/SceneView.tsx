import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { Flower2 } from "lucide-react";
import type { VenueModel } from "@/venue/adapter";
import type { CandidateScenePlan, VenueApi } from "@/venue/scene";

export interface SceneViewHandle {
  zoom: (factor: number) => void;
  resetCamera: (presetKey?: string) => void;
  focusTable: (id: string) => boolean;
  focusTables: (ids: string[]) => boolean;
}

interface SceneViewProps {
  model: VenueModel;
  selectedId: string | null;
  viewPreset: string;
  mood: "morning" | "dusk";
  halos: boolean;
  labelMode: "minimal" | "compact" | "off";
  activeRuleId: string | null;
  candidatePlan: CandidateScenePlan | null;
  onSelect: (id: string) => void;
  onFallback: (reason: string) => void;
}

export const SceneView = forwardRef<SceneViewHandle, SceneViewProps>(function SceneView(
  props,
  ref,
) {
  const {
    model,
    selectedId,
    viewPreset,
    mood,
    halos,
    labelMode,
    activeRuleId,
    candidatePlan,
    onSelect,
    onFallback,
  } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<VenueApi | null>(null);
  const [ready, setReady] = useState(false);
  const latest = useRef(props);
  latest.current = props;
  const callbacks = useRef({ onSelect, onFallback });
  callbacks.current = { onSelect, onFallback };

  useImperativeHandle(
    ref,
    () => ({
      zoom: (factor: number) => apiRef.current?.zoom(factor),
      resetCamera: (presetKey?: string) => apiRef.current?.resetCamera(presetKey),
      focusTable: (id: string) => apiRef.current?.focusTable(id) ?? false,
      focusTables: (ids: string[]) => apiRef.current?.focusTables(ids) ?? false,
    }),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    let api: VenueApi | null = null;
    setReady(false);

    const fail = (reason: string) => {
      if (cancelled) return;
      callbacks.current.onFallback(reason);
    };

    import("@/venue/scene.js")
      .then(({ createVenue }) => {
        if (cancelled || !hostRef.current || !labelsRef.current) return;
        const current = latest.current;
        try {
          api = createVenue(
            hostRef.current,
            labelsRef.current,
            (id) => callbacks.current.onSelect(id),
            {
              tables: current.model.tables,
              heaters: current.model.heaters,
              entrances: current.model.entrances,
              constraints: current.model.rules,
              planVersion: current.model.eventVersion,
              selectedTableId: current.selectedId,
              onFailure: fail,
            },
          );
          apiRef.current = api;
          api.setView(current.viewPreset);
          api.setMood(current.mood);
          api.setSelection(current.selectedId ?? "");
          api.setRule(current.activeRuleId);
          api.setCandidate(current.candidatePlan);
          api.setHalos(current.halos);
          api.setLabels(current.labelMode);
          if (cancelled) {
            api.dispose();
            apiRef.current = null;
            return;
          }
          setReady(true);
        } catch (error) {
          hostRef.current.replaceChildren();
          labelsRef.current.replaceChildren();
          fail(error instanceof Error ? error.message : "WebGL is unavailable");
        }
      })
      .catch((error: unknown) => {
        fail(error instanceof Error ? error.message : "Could not load the 3D venue");
      });

    return () => {
      cancelled = true;
      api?.dispose();
      apiRef.current = null;
      hostRef.current?.replaceChildren();
      labelsRef.current?.replaceChildren();
    };
  }, [model.eventId, model.eventVersion]);

  useEffect(() => {
    if (!ready) return;
    apiRef.current?.updateTables(model.tables);
    apiRef.current?.setConstraints(model.rules);
  }, [model.tables, model.rules, ready]);

  useEffect(() => {
    if (!ready) return;
    apiRef.current?.setSelection(selectedId ?? "");
  }, [selectedId, ready]);

  useEffect(() => {
    if (!ready) return;
    apiRef.current?.setRule(activeRuleId);
  }, [activeRuleId, ready]);

  useEffect(() => {
    if (!ready) return;
    apiRef.current?.setCandidate(candidatePlan);
  }, [candidatePlan, ready]);

  useEffect(() => {
    if (!ready) return;
    apiRef.current?.setView(viewPreset);
  }, [viewPreset, ready]);

  useLayoutEffect(() => {
    if (!ready) return;
    apiRef.current?.setMood(mood);
  }, [mood, ready]);

  useEffect(() => {
    if (!ready) return;
    apiRef.current?.setHalos(halos);
  }, [halos, ready]);

  useEffect(() => {
    if (!ready) return;
    apiRef.current?.setLabels(labelMode);
  }, [labelMode, ready]);

  return (
    <>
      <div className="canvas-host" ref={hostRef} data-testid="venue-canvas" />
      <div className="labels-layer" ref={labelsRef} />
      {!ready ? (
        <div className="scene-loading" role="status">
          <Flower2 size={30} />
          <p>Preparing your winter pavilion…</p>
        </div>
      ) : null}
    </>
  );
});
