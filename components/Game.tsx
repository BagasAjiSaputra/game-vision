"use client";

import React, { useRef, useState, useEffect, useMemo, useCallback } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useGLTF, Box, useAnimations, Html, CameraShake } from "@react-three/drei";
import * as THREE from "three";
import { PoseState } from "./PoseController";
import { getPerfProfile, optimizeGLTFScene } from "@/lib/perfConfig";

// Constants
const LANE_WIDTH = 2.5;
const GRAVITY = -26;
const JUMP_VELOCITY = 10.5;
const INITIAL_FORWARD_SPEED = 10;
const OBSTACLE_SPAWN_Z = -55;
const DESPAWN_Z = 12;

// Shared lightweight geometries & materials (reused across all spawned coins/obstacles)
const COIN_GEO = new THREE.CylinderGeometry(0.35, 0.35, 0.08, 10);
const COIN_MAT = new THREE.MeshLambertMaterial({
  color: "#ffd700",
  emissive: "#b45309",
  emissiveIntensity: 0.35,
});

const LOW_BAR_GEO = new THREE.BoxGeometry(2.4, 0.6, 0.3);
const LOW_POST_GEO = new THREE.CylinderGeometry(0.08, 0.08, 0.8, 8);
const HIGH_BAR_GEO = new THREE.BoxGeometry(2.4, 0.8, 0.3);
const HIGH_POST_GEO = new THREE.CylinderGeometry(0.08, 0.08, 2.0, 8);
const FULL_BLOCK_GEO = new THREE.BoxGeometry(2.4, 2.5, 0.4);
const STRIPE_GEO = new THREE.PlaneGeometry(2.2, 0.6);

const LOW_MAT = new THREE.MeshLambertMaterial({
  color: "#eab308",
  emissive: "#854d0e",
  emissiveIntensity: 0.25,
});
const HIGH_MAT = new THREE.MeshLambertMaterial({
  color: "#ef4444",
  emissive: "#991b1b",
  emissiveIntensity: 0.3,
});
const FULL_MAT = new THREE.MeshLambertMaterial({
  color: "#f97316",
  emissive: "#9a3412",
  emissiveIntensity: 0.25,
});
const POST_MAT = new THREE.MeshLambertMaterial({ color: "#374151" });
const STRIPE_MAT = new THREE.MeshBasicMaterial({ color: "#111827" });
const ROOF_MAT = new THREE.MeshLambertMaterial({ color: "#7f1d1d" });
const POLE_MAT = new THREE.MeshLambertMaterial({ color: "#64748b" });
const STORE_GLASS_MAT = new THREE.MeshLambertMaterial({
  color: "#38bdf8",
  emissive: "#0369a1",
  emissiveIntensity: 0.25,
});
const STORE_AWNING_MAT = new THREE.MeshLambertMaterial({ color: "#ef4444" });
const APT_ROOF_MAT = new THREE.MeshLambertMaterial({ color: "#334155" });

// ==========================================
// Custom FPS Counter Component
// ==========================================
function CustomFPS() {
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
}

// ==========================================
// Web Audio Sound Effects Manager
// ==========================================
class SoundManager {
  public masterVolume: number = 0.5;
  private ctx: AudioContext | null = null;

  private init() {
    if (!this.ctx && typeof window !== "undefined") {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume();
    }
  }

  playCoin() {
    this.init();
    if (!this.ctx || this.masterVolume <= 0) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(980, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1400, this.ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.25 * this.masterVolume, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.12);
  }

  playJump() {
    this.init();
    if (!this.ctx || this.masterVolume <= 0) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(160, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(420, this.ctx.currentTime + 0.15);
    gain.gain.setValueAtTime(0.2 * this.masterVolume, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.18);
  }

  playSlide() {
    this.init();
    if (!this.ctx || this.masterVolume <= 0) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(320, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(130, this.ctx.currentTime + 0.2);
    gain.gain.setValueAtTime(0.2 * this.masterVolume, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.22);
  }

  playCrash() {
    this.init();
    if (!this.ctx || this.masterVolume <= 0) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(130, this.ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(30, this.ctx.currentTime + 0.35);
    gain.gain.setValueAtTime(0.4 * this.masterVolume, this.ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.001, this.ctx.currentTime + 0.4);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.4);
  }
}

const sounds = new SoundManager();

// ==========================================
// Player Component (Mutates playerPosRef — ZERO React re-renders per frame!)
// ==========================================
function Player({
  currentLane,
  isJumping,
  isSliding,
  isWalking,
  playerPosRef,
  maxTextureSize,
}: {
  currentLane: number;
  isJumping: boolean;
  isSliding: boolean;
  isWalking: boolean;
  playerPosRef: React.MutableRefObject<THREE.Vector3>;
  maxTextureSize: number;
}) {
  const group = useRef<THREE.Group>(null);
  const model = useGLTF("/models/character.glb") as any;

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
    const animName = isWalking ? "Running" : "Idle";
    const actionToPlay = actions[animName] || actions["Walking"] || Object.values(actions)[0];

    if (actionToPlay) {
      actionToPlay.reset().fadeIn(0.2).play();
      actionToPlay.setEffectiveTimeScale(isWalking ? 1.5 : 1.0);
      return () => {
        actionToPlay.fadeOut(0.2);
      };
    }
  }, [actions, isWalking]);

  const velocityY = useRef(0);
  const posY = useRef(0);
  const targetX = currentLane * LANE_WIDTH;

  const prevJumping = useRef(false);
  const prevSliding = useRef(false);

  useEffect(() => {
    if (isJumping && !prevJumping.current) sounds.playJump();
    prevJumping.current = isJumping;
  }, [isJumping]);

  useEffect(() => {
    if (isSliding && !prevSliding.current) sounds.playSlide();
    prevSliding.current = isSliding;
  }, [isSliding]);

  useFrame((state, rawDelta) => {
    if (!group.current) return;
    const delta = Math.min(rawDelta, 0.05);

    group.current.position.x = THREE.MathUtils.lerp(
      group.current.position.x,
      targetX,
      12 * delta
    );

    if (isJumping && posY.current <= 0.05) {
      velocityY.current = JUMP_VELOCITY;
    }

    if (posY.current > 0 || velocityY.current !== 0) {
      velocityY.current += GRAVITY * delta;
      posY.current += velocityY.current * delta;
      if (posY.current <= 0) {
        posY.current = 0;
        velocityY.current = 0;
      }
    }

    group.current.position.y = posY.current;

    if (isSliding && posY.current <= 0.1) {
      group.current.scale.y = THREE.MathUtils.lerp(group.current.scale.y, 0.45, 15 * delta);
      group.current.rotation.x = THREE.MathUtils.lerp(group.current.rotation.x, 0.35, 15 * delta);
    } else {
      group.current.scale.y = THREE.MathUtils.lerp(group.current.scale.y, 1.0, 15 * delta);
      group.current.rotation.x = THREE.MathUtils.lerp(group.current.rotation.x, 0.0, 15 * delta);
    }

    if (posY.current === 0 && !actions && isWalking) {
      group.current.position.y = Math.sin(state.clock.elapsedTime * 15) * 0.05;
    }

    // Mutate ref in-place: zero object allocation, zero React state update!
    playerPosRef.current.copy(group.current.position);
  });

  return (
    <group ref={group} position={[0, 0, 0]}>
      {model && model.scene ? (
        <primitive object={model.scene} scale={0.4} position={[0, -0.5, 0]} rotation={[0, Math.PI, 0]} />
      ) : (
        <Box args={[1, 2, 1]} position={[0, 1, 0]}>
          <meshLambertMaterial color="#3b82f6" />
        </Box>
      )}
    </group>
  );
}

interface CoinData {
  id: number;
  lane: number;
  z: number;
  y: number;
}

// ==========================================
// Coin Item Component (Shared Geometry & Material)
// ==========================================
const CoinItem = React.memo(function CoinItem({
  id,
  lane,
  z,
  y,
  speedRef,
  onRemove,
  onCollect,
  playerPosRef,
}: {
  id: number;
  lane: number;
  z: number;
  y: number;
  speedRef: React.MutableRefObject<number>;
  onRemove: (id: number) => void;
  onCollect: (id: number) => void;
  playerPosRef: React.MutableRefObject<THREE.Vector3>;
}) {
  const ref = useRef<THREE.Group>(null);
  const doneRef = useRef(false);

  useFrame((_, rawDelta) => {
    if (!ref.current || doneRef.current) return;
    const delta = Math.min(rawDelta, 0.05);

    if (!ref.current.userData.initialized) {
      ref.current.position.set(lane * LANE_WIDTH, y, z);
      ref.current.userData.initialized = true;
    }

    ref.current.position.z += speedRef.current * delta;
    ref.current.rotation.y += 4 * delta;

    if (ref.current.position.z > DESPAWN_Z) {
      doneRef.current = true;
      onRemove(id);
      return;
    }

    if (ref.current.position.distanceToSquared(playerPosRef.current) < 1.96) {
      doneRef.current = true;
      sounds.playCoin();
      onCollect(id);
    }
  });

  return (
    <group ref={ref} userData={{ initialized: false }}>
      <mesh rotation={[Math.PI / 2, 0, 0]} geometry={COIN_GEO} material={COIN_MAT} />
    </group>
  );
});

// ==========================================
// Obstacles Component (Shared Geometries & Materials)
// ==========================================
type ObstacleType = "low" | "high" | "full";

interface ObstacleData {
  id: number;
  type: ObstacleType;
  lane: number;
  z: number;
}

const Obstacle = React.memo(function Obstacle({
  id,
  type,
  lane,
  z,
  speedRef,
  onRemove,
  onHitPlayer,
  onPass,
  playerPosRef,
  isSlidingRef,
}: {
  id: number;
  type: ObstacleType;
  lane: number;
  z: number;
  speedRef: React.MutableRefObject<number>;
  onRemove: (id: number) => void;
  onHitPlayer: (type: ObstacleType) => void;
  onPass: () => void;
  playerPosRef: React.MutableRefObject<THREE.Vector3>;
  isSlidingRef: React.MutableRefObject<boolean>;
}) {
  const ref = useRef<THREE.Group>(null);
  const hitTriggered = useRef(false);
  const passedTriggered = useRef(false);
  const removedRef = useRef(false);

  useFrame((_, rawDelta) => {
    if (!ref.current || removedRef.current) return;
    const delta = Math.min(rawDelta, 0.05);

    if (!ref.current.userData.initialized) {
      ref.current.position.set(lane * LANE_WIDTH, 0, z);
      ref.current.userData.initialized = true;
    }
    ref.current.position.z += speedRef.current * delta;

    const obZ = ref.current.position.z;
    if (obZ > DESPAWN_Z) {
      removedRef.current = true;
      onRemove(id);
      return;
    }

    const playerPos = playerPosRef.current;
    const obX = lane * LANE_WIDTH;
    const pX = playerPos.x;
    const pY = playerPos.y;

    if (!hitTriggered.current && Math.abs(obZ - playerPos.z) < 0.9 && Math.abs(obX - pX) < 1.0) {
      let isHit = false;
      if (type === "low") {
        if (pY < 1.1) isHit = true;
      } else if (type === "high") {
        if (!isSlidingRef.current && pY < 2.0) isHit = true;
      } else if (type === "full") {
        if (pY < 2.5) isHit = true;
      }

      if (isHit) {
        hitTriggered.current = true;
        sounds.playCrash();
        onHitPlayer(type);
      }
    }

    if (obZ > playerPos.z + 1.0 && !hitTriggered.current && !passedTriggered.current) {
      passedTriggered.current = true;
      onPass();
    }
  });

  return (
    <group ref={ref} userData={{ initialized: false }}>
      {type === "low" && (
        <group position={[0, 0.6, 0]}>
          <mesh geometry={LOW_BAR_GEO} material={LOW_MAT} />
          <mesh position={[-1.1, -0.4, 0]} geometry={LOW_POST_GEO} material={POST_MAT} />
          <mesh position={[1.1, -0.4, 0]} geometry={LOW_POST_GEO} material={POST_MAT} />
        </group>
      )}

      {type === "high" && (
        <group position={[0, 2.2, 0]}>
          <mesh geometry={HIGH_BAR_GEO} material={HIGH_MAT} />
          <mesh position={[-1.1, -1.0, 0]} geometry={HIGH_POST_GEO} material={POST_MAT} />
          <mesh position={[1.1, -1.0, 0]} geometry={HIGH_POST_GEO} material={POST_MAT} />
        </group>
      )}

      {type === "full" && (
        <group position={[0, 1.25, 0]}>
          <mesh geometry={FULL_BLOCK_GEO} material={FULL_MAT} />
          <mesh position={[0, 0, 0.21]} geometry={STRIPE_GEO} material={STRIPE_MAT} />
        </group>
      )}
    </group>
  );
});

// ==========================================
// City Scenery Component (Optimized: 24 visible buildings, ZERO texture cloning!)
// ==========================================
interface BuildingSpec {
  isLeft: boolean;
  type: "skyscraper" | "apartment" | "store" | "house";
  width: number;
  depth: number;
  height: number;
  color: string;
  z: number;
  x: number;
}

const BuildingMesh = React.memo(function BuildingMesh({
  b,
  windowTex,
  brickTex,
}: {
  b: BuildingSpec;
  windowTex: THREE.Texture;
  brickTex: THREE.Texture;
}) {
  if (b.type === "skyscraper") {
    return (
      <group position={[b.x, 0, 0]}>
        <mesh position={[0, b.height / 2, 0]}>
          <boxGeometry args={[b.width, b.height, b.depth]} />
          <meshLambertMaterial color={b.color} map={windowTex} />
        </mesh>
        <mesh position={[0, b.height + 2, 0]} material={POLE_MAT}>
          <cylinderGeometry args={[0.2, 0.2, 4, 6]} />
        </mesh>
      </group>
    );
  }

  if (b.type === "house") {
    return (
      <group position={[b.x, 0, 0]}>
        <mesh position={[0, b.height / 2, 0]}>
          <boxGeometry args={[b.width, b.height, b.depth]} />
          <meshLambertMaterial color={b.color} map={brickTex} />
        </mesh>
        <mesh position={[0, b.height + 1.5, 0]} rotation={[0, Math.PI / 4, 0]} material={ROOF_MAT}>
          <cylinderGeometry args={[0, b.width * 0.8, 3, 4]} />
        </mesh>
      </group>
    );
  }

  if (b.type === "store") {
    return (
      <group position={[b.x, 0, 0]}>
        <mesh position={[0, b.height / 2, 0]}>
          <boxGeometry args={[b.width, b.height, b.depth]} />
          <meshLambertMaterial color={b.color} />
        </mesh>
        <mesh position={[b.isLeft ? 1 : -1, 2, 0]} material={STORE_GLASS_MAT}>
          <boxGeometry args={[b.width + 0.1, 3, b.depth - 2]} />
        </mesh>
        <mesh position={[b.isLeft ? 1 : -1, 4, 0]} material={STORE_AWNING_MAT}>
          <boxGeometry args={[b.width + 0.2, 1, b.depth - 1]} />
        </mesh>
      </group>
    );
  }

  return (
    <group position={[b.x, 0, 0]}>
      <mesh position={[0, b.height / 2, 0]}>
        <boxGeometry args={[b.width, b.height, b.depth]} />
        <meshLambertMaterial color={b.color} map={windowTex} />
      </mesh>
      <mesh position={[0, b.height + 0.5, 0]} material={APT_ROOF_MAT}>
        <boxGeometry args={[b.width + 1.5, 1, b.depth + 1.5]} />
      </mesh>
    </group>
  );
});

const CityScenery = React.memo(function CityScenery({
  speedRef,
  buildingsPerSide,
}: {
  speedRef: React.MutableRefObject<number>;
  buildingsPerSide: number;
}) {
  const groupRef = useRef<THREE.Group>(null);

  const windowTex = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 256, 256);
      ctx.fillStyle = "#0f172a";
      for (let y = 16; y < 256; y += 40) {
        for (let x = 16; x < 256; x += 40) {
          ctx.fillRect(x, y, 20, 25);
          ctx.fillStyle = "#cbd5e1";
          ctx.fillRect(x + 9, y, 2, 25);
          ctx.fillRect(x, y + 12, 20, 2);
          ctx.fillStyle = "#0f172a";
        }
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 4);
    tex.anisotropy = 1;
    return tex;
  }, []);

  const brickTex = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 64, 64);
      ctx.fillStyle = "#cccccc";
      for (let y = 0; y < 64; y += 8) {
        ctx.fillRect(0, y, 64, 1);
        const offsetX = (y / 8) % 2 === 0 ? 0 : 8;
        for (let x = 0; x < 64; x += 16) {
          ctx.fillRect(x + offsetX, y, 1, 8);
        }
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
    tex.anisotropy = 1;
    return tex;
  }, []);

  useEffect(() => {
    return () => {
      windowTex.dispose();
      brickTex.dispose();
    };
  }, [windowTex, brickTex]);

  const initBuildings = useMemo(() => {
    const arr: BuildingSpec[] = [];
    let currentLeftZ = 40;
    let currentRightZ = 40;
    const colors = ["#f8fafc", "#e2e8f0", "#cbd5e1", "#fef3c7", "#e0f2fe", "#f1f5f9"];
    const types: BuildingSpec["type"][] = ["skyscraper", "apartment", "store", "house"];

    const generateBuilding = (isLeft: boolean, zStart: number): BuildingSpec => {
      const type = types[Math.floor(Math.random() * types.length)];
      let height = 20;
      let width = 10 + Math.random() * 10;
      let depth = 15 + Math.random() * 12;

      if (type === "skyscraper") {
        height = 45 + Math.random() * 45;
        width = 14 + Math.random() * 10;
        depth = 15 + Math.random() * 10;
      } else if (type === "house") {
        height = 10 + Math.random() * 5;
        width = 10 + Math.random() * 5;
      } else if (type === "store") {
        height = 12 + Math.random() * 8;
      } else {
        height = 20 + Math.random() * 28;
      }

      return {
        isLeft,
        type,
        width,
        depth,
        height,
        color: colors[Math.floor(Math.random() * colors.length)],
        z: zStart - depth / 2,
        x: isLeft ? -12 - width / 2 : 12 + width / 2,
      };
    };

    for (let i = 0; i < buildingsPerSide; i++) {
      const leftB = generateBuilding(true, currentLeftZ);
      arr.push(leftB);
      currentLeftZ -= leftB.depth;

      const rightB = generateBuilding(false, currentRightZ);
      arr.push(rightB);
      currentRightZ -= rightB.depth;
    }
    return arr;
  }, [buildingsPerSide]);

  useFrame((_, rawDelta) => {
    if (!groupRef.current) return;
    const delta = Math.min(rawDelta, 0.05);
    const speed = speedRef.current;

    if (!groupRef.current.userData.initialized) {
      groupRef.current.children.forEach((grp) => {
        grp.position.set(0, 0, grp.userData.initZ);
      });
      groupRef.current.userData.initialized = true;
    }

    if (speed <= 0) return;

    let minLeftZ = 1000;
    let minLeftDepth = 0;
    let minRightZ = 1000;
    let minRightDepth = 0;

    const children = groupRef.current.children;
    for (let i = 0; i < children.length; i++) {
      const grp = children[i];
      if (grp.userData.isLeft && grp.position.z < minLeftZ) {
        minLeftZ = grp.position.z;
        minLeftDepth = grp.userData.depth;
      } else if (!grp.userData.isLeft && grp.position.z < minRightZ) {
        minRightZ = grp.position.z;
        minRightDepth = grp.userData.depth;
      }
    }

    for (let i = 0; i < children.length; i++) {
      const grp = children[i];
      grp.position.z += speed * delta;

      if (grp.position.z - grp.userData.depth / 2 > 45) {
        if (grp.userData.isLeft) {
          grp.position.z = minLeftZ - minLeftDepth / 2 - grp.userData.depth / 2;
          minLeftZ = grp.position.z;
          minLeftDepth = grp.userData.depth;
        } else {
          grp.position.z = minRightZ - minRightDepth / 2 - grp.userData.depth / 2;
          minRightZ = grp.position.z;
          minRightDepth = grp.userData.depth;
        }
      }
    }
  });

  return (
    <group ref={groupRef} userData={{ initialized: false }}>
      {initBuildings.map((b, i) => (
        <group key={i} userData={{ isLeft: b.isLeft, depth: b.depth, initZ: b.z }}>
          <BuildingMesh b={b} windowTex={windowTex} brickTex={brickTex} />
        </group>
      ))}
    </group>
  );
});

// ==========================================
// Environment & Ground Component
// ==========================================
const EndlessGround = React.memo(function EndlessGround({
  speedRef,
}: {
  speedRef: React.MutableRefObject<number>;
}) {
  const runwayTex = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "#1e293b";
      context.fillRect(0, 0, 256, 256);

      for (let i = 0; i < 256; i += 32) {
        context.fillStyle = (i / 32) % 2 === 0 ? "#ef4444" : "#ffffff";
        context.fillRect(0, i, 8, 32);
        context.fillRect(248, i, 8, 32);
      }

      context.fillStyle = "#38bdf8";
      context.fillRect(82, 0, 3, 256);
      context.fillRect(170, 0, 3, 256);

      context.fillStyle = "#fbbf24";
      context.fillRect(125, 0, 6, 100);
      context.fillRect(125, 140, 6, 100);

      context.fillStyle = "rgba(255, 255, 255, 0.04)";
      for (let j = 0; j < 120; j++) {
        context.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 20);
    tex.anisotropy = 1;
    return tex;
  }, []);

  const surroundingTex = useMemo(() => {
    const loader = new THREE.TextureLoader();
    const tex = loader.load("/textures/grass.jpg");
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(20, 20);
    tex.anisotropy = 1;
    return tex;
  }, []);

  useEffect(() => {
    return () => {
      runwayTex.dispose();
      surroundingTex.dispose();
    };
  }, [runwayTex, surroundingTex]);

  useFrame((_, rawDelta) => {
    const speed = speedRef.current;
    if (speed <= 0) return;
    const delta = Math.min(rawDelta, 0.05);
    const offsetDelta = (speed / 6) * delta;
    runwayTex.offset.y += offsetDelta;
    surroundingTex.offset.y += offsetDelta;
  });

  return (
    <group position={[0, -0.5, -25]} rotation={[-Math.PI / 2, 0, 0]}>
      <mesh position={[0, 0, -0.01]}>
        <planeGeometry args={[180, 180]} />
        <meshLambertMaterial map={surroundingTex} color="#ffffff" />
      </mesh>
      <mesh position={[0, 0, 0]}>
        <planeGeometry args={[9.5, 180]} />
        <meshLambertMaterial map={runwayTex} />
      </mesh>
    </group>
  );
});

// Camera Follow Controller (Reads playerPosRef directly — ZERO React re-renders!)
function DynamicCamera({
  playerPosRef,
}: {
  playerPosRef: React.MutableRefObject<THREE.Vector3>;
}) {
  const { camera } = useThree();

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);
    const px = playerPosRef.current.x;

    camera.position.x = THREE.MathUtils.lerp(camera.position.x, px * 0.4, 5 * delta);
    camera.position.y = THREE.MathUtils.lerp(camera.position.y, 4.5, 4 * delta);
    camera.position.z = THREE.MathUtils.lerp(camera.position.z, 6.5, 4 * delta);
    camera.lookAt(px * 0.3, 1.5, -8);
  });

  return null;
}

// ==========================================
// Main Game Component
// ==========================================
function GameComponent({
  poseState,
  onGameOver,
  onScoreUpdate,
  onCoinsUpdate,
  volume = 0.5,
}: {
  volume?: number;
  poseState: PoseState;
  onGameOver: (reason: string) => void;
  onScoreUpdate: (score: number) => void;
  onCoinsUpdate: (coins: number) => void;
}) {
  const perf = useMemo(() => getPerfProfile(), []);
  const [obstacles, setObstacles] = useState<ObstacleData[]>([]);
  const [coins, setCoins] = useState<CoinData[]>([]);
  const [shake, setShake] = useState(false);

  const playerPosRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 0, 0));
  const speedRef = useRef<number>(0);
  const baseSpeedRef = useRef<number>(INITIAL_FORWARD_SPEED);
  const isSlidingRef = useRef<boolean>(false);

  const scoreRef = useRef(0);
  const coinsRef = useRef(0);
  const nextObstacleId = useRef(0);
  const nextCoinId = useRef(0);

  const onScoreUpdateRef = useRef(onScoreUpdate);
  const onCoinsUpdateRef = useRef(onCoinsUpdate);
  useEffect(() => {
    onScoreUpdateRef.current = onScoreUpdate;
    onCoinsUpdateRef.current = onCoinsUpdate;
  }, [onScoreUpdate, onCoinsUpdate]);

  useEffect(() => {
    sounds.masterVolume = volume;
  }, [volume]);

  const lane = poseState.lane;
  const isWalking = poseState.isWalking;
  const isJumping = poseState.isJumping;
  const isSliding = poseState.isSliding;

  isSlidingRef.current = isSliding;
  speedRef.current = isWalking ? baseSpeedRef.current : 0;

  // Speed acceleration over time (ref-based — zero React re-renders every second!)
  useEffect(() => {
    if (!isWalking) return;
    const accelInterval = setInterval(() => {
      baseSpeedRef.current = Math.min(18, baseSpeedRef.current + 0.1);
      speedRef.current = baseSpeedRef.current;
    }, 1000);
    return () => clearInterval(accelInterval);
  }, [isWalking]);

  // Game Loop (Spawning & Scoring berkala)
  useEffect(() => {
    if (!isWalking) return;

    const spawnInterval = setInterval(() => {
      scoreRef.current = Math.min(100, scoreRef.current + 2);
      onScoreUpdateRef.current(scoreRef.current);

      let spawnedObstacleLane: number | null = null;
      if (Math.random() > 0.15) {
        const types: ObstacleType[] = ["low", "high", "full"];
        const randomType = types[Math.floor(Math.random() * types.length)];
        const randomLane = Math.floor(Math.random() * 3) - 1;
        spawnedObstacleLane = randomLane;

        setObstacles((prev) => [
          ...prev,
          { id: nextObstacleId.current++, type: randomType, lane: randomLane, z: OBSTACLE_SPAWN_Z },
        ]);
      }

      let coinLane = Math.floor(Math.random() * 3) - 1;
      if (spawnedObstacleLane !== null) {
        while (coinLane === spawnedObstacleLane) {
          coinLane = Math.floor(Math.random() * 3) - 1;
        }
      }

      const coinY = 0.6;
      const newCoins: CoinData[] = [
        { id: nextCoinId.current++, lane: coinLane, z: OBSTACLE_SPAWN_Z, y: coinY },
        { id: nextCoinId.current++, lane: coinLane, z: OBSTACLE_SPAWN_Z - 3, y: coinY },
        { id: nextCoinId.current++, lane: coinLane, z: OBSTACLE_SPAWN_Z - 6, y: coinY },
      ];
      setCoins((prev) => [...prev, ...newCoins]);
    }, 1400);

    return () => clearInterval(spawnInterval);
  }, [isWalking]);

  const handleCollectCoin = useCallback((id: number) => {
    setCoins((prev) => prev.filter((c) => c.id !== id));
    coinsRef.current += 1;
    onCoinsUpdateRef.current(coinsRef.current);
    scoreRef.current = Math.min(100, scoreRef.current + 2);
    onScoreUpdateRef.current(scoreRef.current);
  }, []);

  const handleRemoveCoin = useCallback((id: number) => {
    setCoins((prev) => prev.filter((c) => c.id !== id));
  }, []);

  const handleRemoveObstacle = useCallback((id: number) => {
    setObstacles((prev) => prev.filter((o) => o.id !== id));
  }, []);

  const handleHitObstacle = useCallback((_type: ObstacleType) => {
    setShake(true);
    setTimeout(() => setShake(false), 500);
    scoreRef.current = Math.max(0, scoreRef.current - 10);
    onScoreUpdateRef.current(scoreRef.current);
  }, []);

  const handlePassObstacle = useCallback(() => {
    scoreRef.current = Math.min(100, scoreRef.current + 4);
    onScoreUpdateRef.current(scoreRef.current);
  }, []);

  return (
    <Canvas
      dpr={perf.dpr}
      camera={{ position: [0, 4.5, 6.5], fov: 60, near: 0.5, far: 120 }}
      gl={{
        preserveDrawingBuffer: true,
        antialias: !perf.isLowEnd,
        powerPreference: "high-performance",
      }}
    >
      <color attach="background" args={["#87ceeb"]} />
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
      <fog attach="fog" args={["#87ceeb", 20, 90]} />

      {/* Lightweight 3-point sky lighting (replaces heavy HDRI Environment + castShadow) */}
      <hemisphereLight args={["#e0f2fe", "#475569", 1.15]} />
      <ambientLight intensity={0.65} />
      <directionalLight position={[15, 25, 10]} intensity={1.25} color="#fff8e7" />

      <DynamicCamera playerPosRef={playerPosRef} />

      <Player
        currentLane={lane}
        isJumping={isJumping}
        isSliding={isSliding}
        isWalking={isWalking}
        playerPosRef={playerPosRef}
        maxTextureSize={perf.maxTextureSize}
      />

      {obstacles.map((obs) => (
        <Obstacle
          key={obs.id}
          id={obs.id}
          type={obs.type}
          lane={obs.lane}
          z={obs.z}
          speedRef={speedRef}
          onRemove={handleRemoveObstacle}
          onHitPlayer={handleHitObstacle}
          onPass={handlePassObstacle}
          playerPosRef={playerPosRef}
          isSlidingRef={isSlidingRef}
        />
      ))}

      {coins.map((coin) => (
        <CoinItem
          key={coin.id}
          id={coin.id}
          lane={coin.lane}
          z={coin.z}
          y={coin.y}
          speedRef={speedRef}
          playerPosRef={playerPosRef}
          onCollect={handleCollectCoin}
          onRemove={handleRemoveCoin}
        />
      ))}

      <CityScenery speedRef={speedRef} buildingsPerSide={perf.buildingsPerSide} />
      <EndlessGround speedRef={speedRef} />
    </Canvas>
  );
}

useGLTF.preload("/models/character.glb");

export default React.memo(GameComponent);
