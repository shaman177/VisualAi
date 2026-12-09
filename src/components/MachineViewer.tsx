import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { Bounds, ContactShadows, Environment, Lightformer, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { RotateCcw } from "lucide-react";
import { MachineAssembly } from "../models/MachineAssembly";
import { DbPartSpec, StepMachineAssembly } from "../models/StepMachineAssembly";
import { SubAssemblyName } from "../models/dimensions";
import { CameraPreset, MachineId, MACHINES } from "../models/machines";
import type { HighlightTone } from "../models/materials";

export interface MachineViewerProps {
  modelKey: string;
  parts?: DbPartSpec[];
  modelUrl?: string | null;
  explode?: number;
  hidden?: Record<string, boolean>;
  isolated?: string | null;
  selected?: string | null;
  highlights?: Record<string, HighlightTone>;
  faultParts?: string[];
  visualMode?: "config" | "fault";
  onVisualModeChange?: (mode: "config" | "fault") => void;
  onSelect?: (componentId: string | null) => void;
  onExplodeChange?: (value: number) => void;
  onResetView?: () => void;
  showControls?: boolean;
  interactive?: boolean;
  height?: number | string;
  partLabels?: Record<string, string>;
}

function isWebGLAvailable(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return !!(
      window.WebGLRenderingContext &&
      (canvas.getContext("webgl2") || canvas.getContext("webgl") || canvas.getContext("experimental-webgl"))
    );
  } catch {
    return false;
  }
}

const CameraRig: React.FC<{
  preset: CameraPreset;
  machineId: MachineId;
  resetToken: number;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  onReady: (id: MachineId) => void;
}> = ({ preset, machineId, resetToken, controlsRef, onReady }) => {
  const { camera, scene } = useThree();

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      camera.position.set(...preset.pos);
      if (camera instanceof THREE.PerspectiveCamera) {
        Object.assign(camera, { fov: preset.fov });
        camera.updateProjectionMatrix();
      }
      if (controlsRef.current) {
        controlsRef.current.target.set(...preset.target);
        controlsRef.current.update();
      } else {
        camera.lookAt(...preset.target);
      }
    });
    return () => cancelAnimationFrame(id);
  }, [camera, preset, machineId, resetToken, controlsRef]);

  useEffect(() => {
    let frames = 0;
    let raf = 0;
    const tick = () => {
      frames += 1;
      if (scene.environment !== null || frames > 24) {
        onReady(machineId);
      } else {
        raf = requestAnimationFrame(tick);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [scene, machineId, onReady]);

  return null;
};

export const MachineViewer: React.FC<MachineViewerProps> = ({
  modelKey,
  parts,
  modelUrl,
  explode: controlledExplode,
  hidden,
  isolated = null,
  selected = null,
  highlights,
  faultParts,
  visualMode: controlledMode,
  onVisualModeChange,
  onSelect,
  onExplodeChange,
  onResetView,
  showControls = true,
  interactive = true,
  height = 460,
  partLabels,
}) => {
  const webglOk = useMemo(() => isWebGLAvailable(), []);
  const machineId: MachineId = modelKey in MACHINES ? (modelKey as MachineId) : "fanel_mikser";
  const machine = MACHINES[machineId];
  const preset = machine.cameraPresets.default;

  const [internalExplode, setInternalExplode] = useState(0);
  const explode = controlledExplode ?? internalExplode;
  const [internalMode, setInternalMode] = useState<"config" | "fault">("config");
  const mode = controlledMode ?? internalMode;
  const setMode = (next: "config" | "fault") => {
    if (onVisualModeChange) onVisualModeChange(next);
    else setInternalMode(next);
  };
  const [hovered, setHovered] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState(0);
  const [readyMachineId, setReadyMachineId] = useState<MachineId | null>(null);
  const ready = readyMachineId === machineId;

  const controlsRef = useRef<OrbitControlsImpl | null>(null);

  const mergedHighlights = useMemo<Record<string, HighlightTone>>(() => {
    const next: Record<string, HighlightTone> =
      mode === "fault" ? {} : { ...(highlights ?? {}) };
    if (mode === "fault" && faultParts) {
      for (const pId of faultParts) {
        next[pId] = "fault";
      }
    }
    if (hovered && hovered !== selected && !next[hovered]) {
      next[hovered] = "hover";
    }
    return next;
  }, [highlights, faultParts, mode, hovered, selected]);

  const handleExplode = (val: number) => {
    if (onExplodeChange) {
      onExplodeChange(val);
    } else {
      setInternalExplode(val);
    }
  };

  const handleReset = () => {
    handleExplode(0);
    setResetToken((t) => t + 1);
    onResetView?.();
  };

  const handleSelect = (name: string | null) => {
    if (!interactive) return;
    onSelect?.(name);
  };

  const selectedLabel = selected
    ? partLabels?.[selected] ??
      parts?.find((p) => p.component_id === selected)?.label ??
      machine.subAssemblies.find((s) => s.id === selected)?.label ??
      selected
    : null;

  if (!webglOk) {
    return (
      <div className="viewer viewer--fallback" style={{ minHeight: height }}>
        <div className="empty">
          <div className="empty__title">3D viewer unavailable</div>
          <p className="empty__desc">
            WebGL is disabled or unsupported in this browser. You can still manage all parts and
            documents from the list beside this panel.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="viewer"
      style={{
        minHeight: height,
        height: typeof height === "number" ? `${height}px` : height,
        cursor: interactive && hovered ? "pointer" : "grab",
      }}
    >
      {!ready && (
        <div className="viewer__skeleton" aria-hidden="true">
          <div className="skeleton" style={{ width: "44%", height: 18 }} />
          <div className="skeleton" style={{ width: "28%", height: 14 }} />
        </div>
      )}

      <Canvas
        shadows
        dpr={[1, 2]}
        gl={{
          antialias: true,
          preserveDrawingBuffer: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 0.92,
        }}
        camera={{
          position: preset.pos,
          fov: preset.fov,
          near: 0.02,
          far: 40,
        }}
        onPointerMissed={() => {
          if (interactive) onSelect?.(null);
        }}
      >
        <color attach="background" args={["#dfe4e9"]} />
        <ambientLight intensity={0.36} />
        <hemisphereLight args={["#f8f9fc", "#c2c5cc", 0.6]} />
        <directionalLight
          position={[-2.0, 4.0, 2.8]}
          intensity={1.05}
          color="#ffffff"
          castShadow
          shadow-mapSize={[1024, 1024]}
          shadow-camera-left={-1.5}
          shadow-camera-right={1.5}
          shadow-camera-top={1.5}
          shadow-camera-bottom={-1.5}
          shadow-bias={-0.0004}
        />
        <directionalLight position={[2.4, 2.5, 2.0]} intensity={0.8} color="#f8f9fb" />
        <directionalLight position={[0.0, 2.2, -2.6]} intensity={0.55} color="#f5f6f8" />

        <Suspense
          fallback={
            <Environment resolution={128}>
              <color attach="background" args={["#cfd1d6"]} />
              <Lightformer intensity={2.2} color="#ffffff" position={[0, 4, 2]} scale={[8, 5, 1]} rotation={[Math.PI / 2, 0, 0]} />
              <Lightformer intensity={1.8} color="#f8f9fc" position={[-4, 2, 2]} scale={[5, 5, 1]} rotation={[0, Math.PI / 2, 0]} />
              <Lightformer intensity={1.6} color="#f8f9fc" position={[4, 2, 2]} scale={[5, 5, 1]} rotation={[0, -Math.PI / 2, 0]} />
              <Lightformer intensity={1.5} color="#f5f6f9" position={[0, 2, -4]} scale={[7, 5, 1]} />
              <Lightformer intensity={1.4} color="#f5f6f9" position={[0, 2, 4]} scale={[7, 5, 1]} rotation={[0, Math.PI, 0]} />
            </Environment>
          }
        >
          <Environment preset="studio" environmentIntensity={0.72} environmentRotation={[0, 0.45, 0]} />
        </Suspense>

        <CameraRig
          preset={preset}
          machineId={machineId}
          resetToken={resetToken}
          controlsRef={controlsRef}
          onReady={setReadyMachineId}
        />

        <Bounds fit={false} observe={false} margin={1.2}>
          {machine.kind === "procedural" ? (
            <MachineAssembly
              parts={parts}
              pass="optimization"
              explode={explode}
              selectedGroup={selected as SubAssemblyName | null}
              hiddenGroups={hidden as Record<SubAssemblyName, boolean> | undefined}
              isolatedGroup={isolated as SubAssemblyName | null}
              highlights={mergedHighlights as Partial<Record<SubAssemblyName, HighlightTone>>}
              onSelectGroup={handleSelect}
              onHoverGroup={(name) => {
                if (interactive) setHovered(name);
              }}
            />
          ) : (
            <Suspense fallback={null}>
              <StepMachineAssembly
                key={machine.id}
                machine={machine}
                parts={parts}
                modelUrl={modelUrl}
                pass="optimization"
                explode={explode}
                selectedGroup={selected}
                hiddenGroups={hidden}
                isolatedGroup={isolated}
                highlights={mergedHighlights}
                onSelectGroup={handleSelect}
                onHoverGroup={(name) => {
                  if (interactive) setHovered(name);
                }}
              />
            </Suspense>
          )}
        </Bounds>

        <ContactShadows
          key={machineId}
          position={[0, 0.001, 0]}
          opacity={0.42}
          scale={machine.shadowConfig.scale}
          blur={2.1}
          far={machine.shadowConfig.far}
        />

        <OrbitControls
          ref={controlsRef}
          makeDefault
          enableDamping
          dampingFactor={0.08}
          target={preset.target}
        />
      </Canvas>

      {selectedLabel && (
        <div className="viewer__selection" role="status" aria-live="polite">
          <span>{selectedLabel}</span>
          <span className="id-chip">{selected}</span>
        </div>
      )}

      {showControls && (
        <div className="viewer__controls">
          <div style={{ display: "inline-flex", gap: 4, marginRight: 6 }} role="group" aria-label="3D highlight mode">
            <button
              type="button"
              className={`pill ${mode === "config" ? "" : ""}`}
              aria-pressed={mode === "config"}
              style={{ height: 26, padding: "0 10px", fontSize: "var(--text-xs)" }}
              onClick={() => setMode("config")}
            >
              Config
            </button>
            <button
              type="button"
              className="pill"
              data-tone="emergency"
              aria-pressed={mode === "fault"}
              style={{ height: 26, padding: "0 10px", fontSize: "var(--text-xs)" }}
              onClick={() => setMode("fault")}
            >
              Live Fault{faultParts && faultParts.length > 0 ? ` (${faultParts.length})` : ""}
            </button>
          </div>
          <label className="viewer__explode-label" htmlFor={`explode-${machineId}`}>
            Explode
          </label>
          <input
            id={`explode-${machineId}`}
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={explode}
            onChange={(e) => handleExplode(parseFloat(e.target.value))}
            aria-label="Explode view"
          />
          <span className="tabular muted" style={{ fontSize: "var(--text-xs)", minWidth: 34 }}>
            {Math.round(explode * 100)}%
          </span>
          <button type="button" className="btn btn--secondary" onClick={handleReset}>
            <RotateCcw />
            Reset view
          </button>
        </div>
      )}
    </div>
  );
};
