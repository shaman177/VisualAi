import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { Bounds, ContactShadows, Environment, Lightformer, OrbitControls, OrthographicCamera } from "@react-three/drei";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { MachineAssembly, QualityPass } from "./models/MachineAssembly";
import { StepMachineAssembly } from "./models/StepMachineAssembly";
import { SubAssemblyName } from "./models/dimensions";
import { CameraPreset, MACHINE_LIST, MachineId, MACHINES } from "./models/machines";

const CameraRig: React.FC<{
  preset: CameraPreset;
  presetKey: string;
  machineId: MachineId;
  resetToken: number;
  waitForEnv: boolean;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
}> = ({ preset, presetKey, machineId, resetToken, waitForEnv, controlsRef }) => {
  const { camera, gl, scene } = useThree();

  useEffect(() => {
    camera.position.set(...preset.pos);
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.fov = preset.fov;
      camera.updateProjectionMatrix();
    }
    if (controlsRef.current) {
      controlsRef.current.target.set(...preset.target);
      controlsRef.current.update();
    } else {
      camera.lookAt(...preset.target);
    }
  }, [camera, preset, machineId, resetToken, controlsRef]);

  useEffect(() => {
    let framesAfterEnv = 0;
    let totalFrames = 0;
    let raf = 0;
    const markReady = () => {
      totalFrames += 1;
      const envReady = !waitForEnv || scene.environment !== null || totalFrames > 90;
      if (envReady) {
        framesAfterEnv += 1;
      }
      if (framesAfterEnv >= 8) {
        (window as unknown as Record<string, unknown>).__RENDER_READY = true;
        (window as unknown as Record<string, unknown>).__RENDER_STATS = {
          machineId,
          calls: gl.info.render.calls,
          triangles: gl.info.render.triangles,
          geometries: gl.info.memory.geometries,
          programs: gl.info.programs?.length ?? 0,
          hasEnvironment: scene.environment !== null,
        };
      } else {
        raf = requestAnimationFrame(markReady);
      }
    };
    (window as unknown as Record<string, unknown>).__RENDER_READY = false;
    raf = requestAnimationFrame(markReady);
    return () => cancelAnimationFrame(raf);
  }, [gl, scene, presetKey, machineId, resetToken, waitForEnv]);

  return null;
};

export function App() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const headless = params.get("headless") === "1";
  const camParam = params.get("cam") ?? "default";
  const passParam = (params.get("pass") as QualityPass) ?? "optimization";
  const explodeParam = Number(params.get("explode") ?? "0");
  const machineParam = params.get("machine");

  const initialMachineId: MachineId =
    machineParam && machineParam in MACHINES ? (machineParam as MachineId) : "fanel_mikser";

  const [machineId, setMachineId] = useState<MachineId>(initialMachineId);
  const [explode, setExplode] = useState<number>(Number.isFinite(explodeParam) ? explodeParam : 0);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [hiddenGroups, setHiddenGroups] = useState<Record<string, boolean>>({});
  const [isolatedGroup, setIsolatedGroup] = useState<string | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [resetToken, setResetToken] = useState(0);
  const [drawCalls, setDrawCalls] = useState<number>(0);

  const controlsRef = useRef<OrbitControlsImpl | null>(null);

  const activeMachine = MACHINES[machineId];
  const activePreset = activeMachine.cameraPresets[camParam] ?? activeMachine.cameraPresets.default;

  const resetInteractionState = () => {
    setExplode(0);
    setSelectedGroup(null);
    setIsolatedGroup(null);
    setHiddenGroups({});
    setDrawCalls(0);
    setResetToken((t) => t + 1);
  };

  const handleMachineChange = (nextId: MachineId) => {
    setMachineId(nextId);
    resetInteractionState();
  };

  const handleReset = () => {
    resetInteractionState();
  };

  const toggleHidden = (name: string) => {
    setHiddenGroups((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const toggleIsolate = (name: string) => {
    setIsolatedGroup((prev) => (prev === name ? null : name));
  };

  const isStudioLit =
    passParam === "material" ||
    passParam === "lighting" ||
    passParam === "interaction" ||
    passParam === "optimization";

  const selectedMeta = useMemo(
    () => activeMachine.subAssemblies.find((sub) => sub.id === selectedGroup) ?? null,
    [activeMachine, selectedGroup]
  );

  const renderMachineContent = () => {
    if (activeMachine.kind === "procedural") {
      return (
        <MachineAssembly
          pass={passParam}
          explode={explode}
          selectedGroup={selectedGroup as SubAssemblyName | null}
          hiddenGroups={hiddenGroups as Record<SubAssemblyName, boolean>}
          isolatedGroup={isolatedGroup as SubAssemblyName | null}
          onSelectGroup={setSelectedGroup}
          onDrawCallCount={setDrawCalls}
        />
      );
    }
    return (
      <Suspense fallback={null}>
        <StepMachineAssembly
          key={activeMachine.id}
          machine={activeMachine}
          pass={passParam}
          explode={explode}
          selectedGroup={selectedGroup}
          hiddenGroups={hiddenGroups}
          isolatedGroup={isolatedGroup}
          onSelectGroup={setSelectedGroup}
          onDrawCallCount={setDrawCalls}
        />
      </Suspense>
    );
  };

  return (
    <div className="app-shell">
      <div className={headless ? "viewport-full" : "viewport-main"}>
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
            position: activePreset.pos,
            fov: activePreset.fov,
            near: 0.02,
            far: 40,
          }}
          onPointerMissed={() => setSelectedGroup(null)}
        >
          <color attach="background" args={["#dadce1"]} />

          {camParam.startsWith("ortho_") && (
            <OrthographicCamera
              makeDefault
              position={activePreset.pos}
              zoom={
                camParam === "ortho_side"
                  ? activeMachine.orthoZoom.side
                  : activeMachine.orthoZoom.front
              }
              near={0.05}
              far={20}
            />
          )}

          {/* Neutral studio lighting matching reference studio renders */}
          <ambientLight intensity={isStudioLit ? 0.36 : 0.7} />
          <hemisphereLight args={["#f8f9fc", "#c2c5cc", isStudioLit ? 0.6 : 0.25]} />
          <directionalLight
            position={[-2.0, 4.0, 2.8]}
            intensity={isStudioLit ? 1.05 : 1.3}
            color="#ffffff"
            castShadow
            shadow-mapSize={[1024, 1024]}
            shadow-camera-left={-1.5}
            shadow-camera-right={1.5}
            shadow-camera-top={1.5}
            shadow-camera-bottom={-1.5}
            shadow-bias={-0.0004}
          />
          <directionalLight position={[2.4, 2.5, 2.0]} intensity={isStudioLit ? 0.8 : 0.6} color="#f8f9fb" />
          <directionalLight position={[0.0, 2.2, -2.6]} intensity={isStudioLit ? 0.55 : 0.35} color="#f5f6f8" />

          {isStudioLit && (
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
          )}

          <CameraRig
            preset={activePreset}
            presetKey={camParam}
            machineId={machineId}
            resetToken={resetToken}
            waitForEnv={isStudioLit}
            controlsRef={controlsRef}
          />

          {headless ? (
            renderMachineContent()
          ) : (
            <Bounds fit={false} observe={false} margin={1.2}>
              {renderMachineContent()}
            </Bounds>
          )}

          {!headless && (
            <ContactShadows
              key={machineId}
              position={[0, 0.001, 0]}
              opacity={0.42}
              scale={activeMachine.shadowConfig.scale}
              blur={2.1}
              far={activeMachine.shadowConfig.far}
            />
          )}

          <OrbitControls
            ref={controlsRef}
            makeDefault
            enableDamping
            dampingFactor={0.08}
            target={activePreset.target}
          />
        </Canvas>

        {!headless && selectedMeta && (
          <div className="selection-pill">
            Selected: <strong>{selectedMeta.label}</strong>{" "}
            <span className="mono">({selectedMeta.id})</span>
          </div>
        )}
      </div>

      {!headless && (
        <aside className={`dock ${dockCollapsed ? "dock-collapsed" : ""}`}>
          <div className="dock-header">
            <div>
              <div className="dock-title">{activeMachine.label}</div>
              <div className="dock-subtitle">
                {drawCalls > 0 ? `${drawCalls} draw calls` : activeMachine.subtitleFallback}
              </div>
            </div>
            <button className="btn-icon" onClick={() => setDockCollapsed((c) => !c)} title="Toggle dock">
              {dockCollapsed ? "Expand" : "Collapse"}
            </button>
          </div>

          {!dockCollapsed && (
            <div className="dock-body">
              <div className="control-block">
                <div className="control-row">
                  <label htmlFor="machine-select">Machine</label>
                </div>
                <select
                  id="machine-select"
                  className="machine-select"
                  value={machineId}
                  onChange={(e) => handleMachineChange(e.target.value as MachineId)}
                >
                  {MACHINE_LIST.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="control-block">
                <div className="control-row">
                  <label htmlFor="explode-slider">Exploded View</label>
                  <span className="mono">{Math.round(explode * 100)}%</span>
                </div>
                <input
                  id="explode-slider"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={explode}
                  onChange={(e) => setExplode(parseFloat(e.target.value))}
                />
              </div>

              <div className="control-block">
                <div className="section-title">Sub-Assemblies</div>
                <div className="group-list">
                  {activeMachine.subAssemblies.map((sub) => {
                    const isHidden = !!hiddenGroups[sub.id];
                    const isIsolated = isolatedGroup === sub.id;
                    const isSelected = selectedGroup === sub.id;
                    return (
                      <div
                        key={sub.id}
                        className={`group-item ${isSelected ? "selected" : ""}`}
                        onClick={() => setSelectedGroup(isSelected ? null : sub.id)}
                      >
                        <span className="group-name" title={sub.id}>
                          {sub.label}
                        </span>
                        <div className="group-actions" onClick={(e) => e.stopPropagation()}>
                          <button
                            className={`btn-mini ${isHidden ? "active-warn" : ""}`}
                            onClick={() => toggleHidden(sub.id)}
                            title="Toggle visibility"
                          >
                            {isHidden ? "Show" : "Hide"}
                          </button>
                          <button
                            className={`btn-mini ${isIsolated ? "active-iso" : ""}`}
                            onClick={() => toggleIsolate(sub.id)}
                            title="Isolate sub-assembly"
                          >
                            {isIsolated ? "All" : "Iso"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <button className="btn-reset" onClick={handleReset}>
                Reset Camera &amp; View
              </button>
            </div>
          )}
        </aside>
      )}
    </div>
  );
}

export default App;
