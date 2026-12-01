"use client";

import React, { useRef, useState, useEffect, useMemo, useCallback } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { useGLTF, Box, useAnimations, Sparkles, Html, Cloud, Clouds, CameraShake } from "@react-three/drei";
import * as THREE from "three";
import { HeliPoseState } from "./HeliPoseController";
import { getPerfProfile, optimizeGLTFScene } from "@/lib/perfConfig";

// Constants
const LANE_WIDTH = 3;
const FORWARD_SPEED = 10;
const OBSTACLE_SPAWN_Z = -80;
const DESPAWN_Z = 20;
const OBSTACLE_POOL_SIZE = 6;
const SPAWN_INTERVAL_SEC = 1.2;

// Stable cloud bounds & positions so drei <Cloud> never re-randomizes on re-render
const CLOUD_BOUNDS: [number, number, number] = [10, 2, 2];
const SPARKLE_POS: [number, number, number] = [0, 5, -20];
const CLOUD_POS_1: [number, number, number] = [0, -5, -40];
const CLOUD_POS_2: [number, number, number] = [-15, 0, -60];
const CLOUD_POS_3: [number, number, number] = [15, 5, -50];
const CLOUD_POS_4: [number, number, number] = [0, -10, 0];

// Memoized Sky & Clouds — isolated from poseState/lane/shake updates with fixed deterministic seeds
const SkyScenery = React.memo(function SkyScenery({
  cloudSegments,
  sparkleCount,
}: {
  cloudSegments: number;
  sparkleCount: number;
}) {
  return (
    <>
      <Sparkles
        count={sparkleCount}
        scale={50}
        size={4}
        speed={0.4}
        opacity={0.35}
        color="#ffffff"
        position={SPARKLE_POS}
      />
      <Clouds material={THREE.MeshBasicMaterial} limit={cloudSegments * 4 + 8}>
        <Cloud seed={101} segments={cloudSegments} bounds={CLOUD_BOUNDS} volume={10} color="white" position={CLOUD_POS_1} />
        <Cloud seed={202} segments={cloudSegments} bounds={CLOUD_BOUNDS} volume={10} color="white" position={CLOUD_POS_2} />
        <Cloud seed={303} segments={cloudSegments} bounds={CLOUD_BOUNDS} volume={10} color="white" position={CLOUD_POS_3} />
        <Cloud seed={404} segments={cloudSegments} bounds={CLOUD_BOUNDS} volume={10} color="white" position={CLOUD_POS_4} />
      </Clouds>
    </>
  );
});

// ==========================================
// Custom FPS Counter Component
// ==========================================
const CustomFPS = React.memo(function CustomFPS() {
  const fpsRef = useRef<HTMLDivElement>(null);
  const frameCount = useRef(0);
  const lastTime = useRef(performance.now());

  useFrame(() => {
    frameCount.current++;
    const now = performance.now();
    if (now - lastTime.current >= 1000) {
      if (fpsRef.current) {
        fpsRef.current.innerText = `FPS: ${Math.round((frameCount.current * 1000) / (now - lastTime.current))}`;
      }
      frameCount.current = 0;
      lastTime.current = now;
    }
  });

  return (
    <Html fullscreen style={{ pointerEvents: "none", zIndex: 100 }}>
      <div
        ref={fpsRef}
        style={{
          position: "absolute",
          top: "20px",
          right: "30px",
          fontSize: "28px",
          fontWeight: "900",
          color: "#00ffcc",
          textShadow: "2px 2px 4px rgba(0,0,0,0.8)",
          pointerEvents: "none",
          fontFamily: "monospace",
        }}
      >
        FPS: 60
      </div>
    </Html>
  );
});

// ==========================================
// Heli Player Component (Materials simplified once for fast GPU shading)
// ==========================================
function HeliPlayer({
  currentLane,
  isFlying,
  maxTextureSize,
}: {
  currentLane: number;
  isFlying: boolean;
  maxTextureSize: number;
}) {
  const group = useRef<THREE.Group>(null);
  const model = useGLTF("/models/helicopter.glb") as any;

  useEffect(() => {
    if (model?.scene) {
      optimizeGLTFScene(model.scene, {
        maxTextureSize,
        simplifyMaterials: true,
      });
    }
  }, [model, maxTextureSize]);

  const { actions } = useAnimations(model ? model.animations : [], group);

  useEffect(() => {
    if (!actions) return;
    const actionToPlay = Object.values(actions)[0];
    if (actionToPlay) {
      actionToPlay.reset().fadeIn(0.2).play();
      actionToPlay.setEffectiveTimeScale(isFlying ? 2.0 : 0.5);
    }
  }, [actions, isFlying]);

  const { mainRotor, rearRotor } = useMemo<{
    mainRotor: THREE.Object3D | null;
    rearRotor: THREE.Object3D | null;
  }>(() => {
    let main: THREE.Object3D | null = null;
    let rear: THREE.Object3D | null = null;
    if (model?.scene) {
      model.scene.traverse((child: THREE.Object3D) => {
        if (child.name === "main_rotor__0") main = child;
        if (child.name === "rear_rotor_1") rear = child;
      });
    }
    return { mainRotor: main, rearRotor: rear };
  }, [model]);

  const targetX = currentLane * LANE_WIDTH;

  useFrame((state, rawDelta) => {
    if (!group.current) return;
    const delta = Math.min(rawDelta, 0.05);

    const rotorSpeed = isFlying ? 25 : 8;
    if (mainRotor) mainRotor.rotation.z += rotorSpeed * delta;
    if (rearRotor) rearRotor.rotation.x += rotorSpeed * delta;

    group.current.position.x = THREE.MathUtils.lerp(
      group.current.position.x,
      targetX,
      5 * delta
    );

    const bankingAngle = (group.current.position.x - targetX) * -0.2;
    group.current.rotation.z = THREE.MathUtils.lerp(
      group.current.rotation.z,
      bankingAngle,
      10 * delta
    );

    const targetPitch = isFlying ? -0.4 : 0;
    group.current.rotation.x = THREE.MathUtils.lerp(
      group.current.rotation.x,
      targetPitch,
      6 * delta
    );

    if (isFlying) {
      group.current.position.y = Math.sin(state.clock.elapsedTime * 8) * 0.2 - 1;
    } else {
      group.current.position.y = Math.sin(state.clock.elapsedTime * 3) * 0.1 - 1;
    }
  });

  return (
    <group ref={group} position={[0, -1, 0]}>
      {model && model.scene ? (
        <primitive object={model.scene} scale={0.5} position={[0, -0.5, 0]} rotation={[0, Math.PI, 0]} />
      ) : (
        <Box args={[1, 0.5, 1]} position={[0, 0, 0]}>
          <meshLambertMaterial color="blue" />
        </Box>
      )}
    </group>
  );
}

// ==========================================
// Object-Pooled Fighter Jet Obstacles
// Pre-allocates 6 optimized clones once (ZERO runtime .clone() or React re-renders!)
// ==========================================
interface PooledJetSlot {
  active: boolean;
  lane: number;
  z: number;
  hitRegistered: boolean;
  passed: boolean;
}

const FighterJetPool = React.memo(function FighterJetPool({
  isFlyingRef,
  hasStartedRef,
  playerLaneRef,
  maxTextureSize,
  onHitPlayer,
  onPass,
  onFlightTick,
}: {
  isFlyingRef: React.MutableRefObject<boolean>;
  hasStartedRef: React.MutableRefObject<boolean>;
  playerLaneRef: React.MutableRefObject<number>;
  maxTextureSize: number;
  onHitPlayer: () => void;
  onPass: () => void;
  onFlightTick: () => void;
}) {
  const model = useGLTF("/models/heli_2.glb") as any;
  const groupRefs = useRef<(THREE.Group | null)[]>([]);
  const spawnTimerRef = useRef(0);

  const slotsRef = useRef<PooledJetSlot[]>(
    Array.from({ length: OBSTACLE_POOL_SIZE }, () => ({
      active: false,
      lane: 0,
      z: OBSTACLE_SPAWN_Z,
      hitRegistered: false,
      passed: false,
    }))
  );

  // Optimize base scene once (downscales 2048px textures -> 512px & converts to Lambert)
  // then pre-clone fixed pool once on mount — ZERO cloning during gameplay!
  const pooledScenes = useMemo(() => {
    if (!model?.scene) return [];
    optimizeGLTFScene(model.scene, {
      maxTextureSize,
      simplifyMaterials: true,
    });
    return Array.from({ length: OBSTACLE_POOL_SIZE }, () => model.scene.clone(true));
  }, [model, maxTextureSize]);

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);
    const isFlying = isFlyingRef.current;
    const speed = isFlying ? FORWARD_SPEED : 0;

    // Periodic flight scoring & obstacle activation from pool
    if (hasStartedRef.current && isFlying) {
      spawnTimerRef.current += delta;
      if (spawnTimerRef.current >= SPAWN_INTERVAL_SEC) {
        spawnTimerRef.current -= SPAWN_INTERVAL_SEC;
        onFlightTick();

        const slots = slotsRef.current;
        for (let i = 0; i < slots.length; i++) {
          if (!slots[i].active) {
            const lane = Math.floor(Math.random() * 3) - 1;
            slots[i].active = true;
            slots[i].lane = lane;
            slots[i].z = OBSTACLE_SPAWN_Z;
            slots[i].hitRegistered = false;
            slots[i].passed = false;

            const grp = groupRefs.current[i];
            if (grp) {
              grp.position.set(lane * LANE_WIDTH, -1, OBSTACLE_SPAWN_Z);
              grp.visible = true;
            }
            break;
          }
        }
      }
    }

    const pX = playerLaneRef.current * LANE_WIDTH;
    const slots = slotsRef.current;

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const grp = groupRefs.current[i];
      if (!slot.active || !grp) continue;

      if (speed > 0) {
        slot.z += (speed + 14) * delta;
        grp.position.z = slot.z;
      }

      if (slot.z > DESPAWN_Z) {
        slot.active = false;
        grp.visible = false;
        continue;
      }

      const obX = slot.lane * LANE_WIDTH;
      if (!slot.hitRegistered && Math.abs(slot.z) < 2.0 && Math.abs(obX - pX) < 1.8) {
        slot.hitRegistered = true;
        onHitPlayer();
      }

      if (slot.z > 2.0 && !slot.hitRegistered && !slot.passed) {
        slot.passed = true;
        onPass();
      }
    }
  });

  return (
    <>
      {pooledScenes.map((scene, idx) => (
        <group
          key={idx}
          ref={(el) => {
            groupRefs.current[idx] = el;
          }}
          visible={false}
          position={[0, -1, OBSTACLE_SPAWN_Z]}
        >
          <primitive object={scene} scale={0.5} rotation={[0, 0, 0]} />
        </group>
      ))}
    </>
  );
});

// ==========================================
// Main Heli Game Component
// ==========================================
function HeliGameComponent({
  poseState,
  onGameOver,
  onScoreUpdate,
}: {
  poseState: HeliPoseState;
  onGameOver: () => void;
  onScoreUpdate: (score: number) => void;
}) {
  const perf = useMemo(() => getPerfProfile(), []);
  const [shake, setShake] = useState(false);

  const scoreRef = useRef(0);
  const hasStartedRef = useRef(false);
  const isFlyingRef = useRef(poseState.isFlying);
  const playerLaneRef = useRef(poseState.lane);
  const onScoreUpdateRef = useRef(onScoreUpdate);

  isFlyingRef.current = poseState.isFlying;
  playerLaneRef.current = poseState.lane;
  if (poseState.isFlying && !hasStartedRef.current) {
    hasStartedRef.current = true;
  }

  useEffect(() => {
    onScoreUpdateRef.current = onScoreUpdate;
  }, [onScoreUpdate]);

  const handleFlightTick = useCallback(() => {
    scoreRef.current = Math.min(100, scoreRef.current + 2);
    onScoreUpdateRef.current(scoreRef.current);
  }, []);

  const handleHitPlayer = useCallback(() => {
    setShake(true);
    setTimeout(() => setShake(false), 500);
    scoreRef.current = Math.max(0, scoreRef.current - 8);
    onScoreUpdateRef.current(scoreRef.current);
  }, []);

  const handlePass = useCallback(() => {
    scoreRef.current = Math.min(100, scoreRef.current + 5);
    onScoreUpdateRef.current(scoreRef.current);
  }, []);

  // Keep reference so prop contract stays intact
  void onGameOver;

  return (
    <Canvas
      dpr={perf.dpr}
      camera={{ position: [0, 5, 8], fov: 60, near: 0.5, far: 110 }}
      gl={{
        preserveDrawingBuffer: true,
        antialias: !perf.isLowEnd,
        powerPreference: "high-performance",
      }}
    >
      <CustomFPS />
      {shake && (
        <CameraShake
          maxYaw={0.1}
          maxPitch={0.1}
          maxRoll={0.1}
          yawFrequency={15}
          pitchFrequency={15}
          rollFrequency={15}
        />
      )}

      {/* Dynamic Sky Environment (Lightweight lighting replaces HDRI Environment + castShadow) */}
      <color attach="background" args={["#2c3e50"]} />
      <fog attach="fog" args={["#2c3e50", 20, 80]} />

      <hemisphereLight args={["#bae6fd", "#1e293b", 1.2]} />
      <ambientLight intensity={0.65} />
      <directionalLight position={[10, 30, 5]} intensity={1.2} />

      <HeliPlayer
        currentLane={poseState.lane}
        isFlying={poseState.isFlying}
        maxTextureSize={perf.maxTextureSize}
      />

      <FighterJetPool
        isFlyingRef={isFlyingRef}
        hasStartedRef={hasStartedRef}
        playerLaneRef={playerLaneRef}
        maxTextureSize={perf.maxTextureSize}
        onHitPlayer={handleHitPlayer}
        onPass={handlePass}
        onFlightTick={handleFlightTick}
      />

      <SkyScenery cloudSegments={perf.cloudSegments} sparkleCount={perf.sparkleCount} />
    </Canvas>
  );
}

useGLTF.preload("/models/helicopter.glb");
useGLTF.preload("/models/heli_2.glb");

export default React.memo(HeliGameComponent);
