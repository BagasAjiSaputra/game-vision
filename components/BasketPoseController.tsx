"use client";

import React, { useEffect, useRef, useState } from "react";
import { getPerfProfile } from "@/lib/perfConfig";

export type BasketPoseState = {
  aimX: number;
  isJumping: boolean;
  isShooting: boolean;
};

interface BasketPoseControllerProps {
  onPoseState: (state: BasketPoseState) => void;
  onSnapshot?: (snapshot: string) => void;
}

function BasketPoseControllerComponent({ onPoseState }: BasketPoseControllerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  const onPoseStateRef = useRef(onPoseState);
  useEffect(() => {
    onPoseStateRef.current = onPoseState;
  }, [onPoseState]);
  
  const lastEmittedStateRef = useRef<string>("");
  const baselineHipY = useRef<number[]>([]);
  
  useEffect(() => {
    const videoElement = videoRef.current;
    const canvasElement = canvasRef.current;
    
    if (!videoElement || !canvasElement) return;

    const canvasCtx = canvasElement.getContext("2d");
    if (!canvasCtx) return;

    let pose: any = null;
    let isActive = true;
    let animationFrameId: number;

    const initMediaPipe = async () => {
      if (!(window as any).Pose) {
        await new Promise((resolve) => {
          const script = document.createElement("script");
          script.src = "https://cdn.jsdelivr.net/npm/@mediapipe/pose/pose.js";
          script.async = true;
          script.onload = resolve;
          document.body.appendChild(script);
        });
      }

      if (!isActive) return;

      const Pose = (window as any).Pose;
      pose = new Pose({
        locateFile: (file: string) => {
          return `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${file}`;
        },
      });

      pose.setOptions({
        modelComplexity: 0,
        smoothLandmarks: true,
        enableSegmentation: false,
        smoothSegmentation: false,
        minDetectionConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });

      let wristHistory: {ly: number, ry: number, time: number}[] = [];

      pose.onResults((results: any) => {
        if (!isActive) return;
        
        canvasCtx.save();
        canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);
        
        // Flip horizontally
        canvasCtx.scale(-1, 1);
        canvasCtx.translate(-canvasElement.width, 0);
        
        canvasCtx.drawImage(
          results.image,
          0,
          0,
          canvasElement.width,
          canvasElement.height
        );

        if (results.poseLandmarks) {
          const landmarks = results.poseLandmarks;
          const leftShoulder = landmarks[11];
          const rightShoulder = landmarks[12];
          const leftWrist = landmarks[15];
          const rightWrist = landmarks[16];
          const leftHip = landmarks[23];
          const rightHip = landmarks[24];

          const drawLine = (p1: any, p2: any, color: string) => {
            if (!p1 || !p2) return;
            canvasCtx.beginPath();
            canvasCtx.moveTo(p1.x * canvasElement.width, p1.y * canvasElement.height);
            canvasCtx.lineTo(p2.x * canvasElement.width, p2.y * canvasElement.height);
            canvasCtx.strokeStyle = color;
            canvasCtx.lineWidth = 2;
            canvasCtx.stroke();
          };

          const drawJoint = (point: any, color: string, radius: number = 4) => {
            if (!point) return;
            canvasCtx.fillStyle = color;
            canvasCtx.beginPath();
            canvasCtx.arc(point.x * canvasElement.width, point.y * canvasElement.height, radius, 0, 2 * Math.PI);
            canvasCtx.fill();
          };

          // Draw body lines
          drawLine(leftShoulder, rightShoulder, "#ffffff");
          drawLine(leftShoulder, leftHip, "#ffffff");
          drawLine(rightShoulder, rightHip, "#ffffff");
          drawLine(leftHip, rightHip, "#ffffff");

          // Draw joints
          drawJoint(leftShoulder, "#ff9900");
          drawJoint(rightShoulder, "#ff9900");
          drawJoint(leftWrist, "#ff0000", 6);
          drawJoint(rightWrist, "#ff0000", 6);
          drawJoint(leftHip, "#00ffcc");
          drawJoint(rightHip, "#00ffcc");

          // --- BASKETBALL LOGIC ---
          
          let rawAimX = (leftShoulder.x + rightShoulder.x) / 2;
          let invertedX = 1.0 - rawAimX;
          
          let aimX = (invertedX - 0.2) / 0.6; 
          aimX = Math.max(0, Math.min(1, aimX)); // clamp 0 to 1

          // 2. Shooting detection (Fast upward movement of both hands)
          const now = performance.now();
          wristHistory.push({ ly: leftWrist.y, ry: rightWrist.y, time: now });
          // Keep only last 300ms of history
          wristHistory = wristHistory.filter(h => now - h.time < 300);

          let isShooting = false;
          if (wristHistory.length > 3) {
            const oldest = wristHistory[0];
            const newest = wristHistory[wristHistory.length - 1];
            const dyLeft = newest.ly - oldest.ly;
            const dyRight = newest.ry - oldest.ry;
            
            // Syarat 1: Tangan harus mulai dari posisi "siap/tengah" (di sekitar dada/pundak)
            const isStartLeftMiddle = oldest.ly > leftShoulder.y - 0.1 && oldest.ly < leftShoulder.y + 0.3;
            const isStartRightMiddle = oldest.ry > rightShoulder.y - 0.1 && oldest.ry < rightShoulder.y + 0.3;
            
            // Syarat 2: Tangan harus berakhir di atas pundak (terentang ke atas)
            const isEndLeftHigh = newest.ly < leftShoulder.y - 0.1;
            const isEndRightHigh = newest.ry < rightShoulder.y - 0.1;
            
            // Syarat 3: Gerakan ke atas harus cepat
            const isFastUpward = dyLeft < -0.15 && dyRight < -0.15;
            
            if (isStartLeftMiddle && isStartRightMiddle && isEndLeftHigh && isEndRightHigh && isFastUpward) {
              isShooting = true;
            }
          }

          // We no longer require jumping, so we just set isJumping = isShooting 
          // to satisfy the BasketGame component's trigger condition.
          const isJumping = isShooting;

          // Quantize aimX gently (2.5% steps) so micro-jitter does not spam React re-renders;
          // BasketGame still interpolates aimX smoothly at 60fps.
          const quantizedAimX = Math.round(aimX * 40) / 40;
          const stateStr = `${quantizedAimX.toFixed(3)},${isJumping},${isShooting}`;
          if (stateStr !== lastEmittedStateRef.current) {
            onPoseStateRef.current({ aimX: quantizedAimX, isJumping, isShooting });
            lastEmittedStateRef.current = stateStr;
          }
        }
        canvasCtx.restore();
      });
    };

    const startCamera = async () => {
      try {
        const perf = getPerfProfile();
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 320 },
            height: { ideal: 240 },
            frameRate: { ideal: 20, max: 24 },
            facingMode: "user",
          },
        });

        if (!isActive || !videoElement) return;
        videoElement.srcObject = stream;
        await videoElement.play();

        let lastInferTime = 0;
        let lastVideoTime = -1;
        let isProcessing = false;

        const processFrame = async (now: number) => {
          if (!isActive || !videoElement) return;

          if (
            !isProcessing &&
            videoElement.readyState >= 2 &&
            videoElement.currentTime !== lastVideoTime &&
            now - lastInferTime >= perf.poseIntervalMs
          ) {
            isProcessing = true;
            lastInferTime = now;
            lastVideoTime = videoElement.currentTime;
            try {
              await pose.send({ image: videoElement });
            } catch {
              // Ignore transient frame errors on unmount
            } finally {
              isProcessing = false;
            }
          }
          animationFrameId = requestAnimationFrame(processFrame);
        };

        animationFrameId = requestAnimationFrame(processFrame);
      } catch (err) {
        console.error("Error accessing camera:", err);
      }
    };

    initMediaPipe().then(() => {
      if (isActive) startCamera();
    });

    return () => {
      isActive = false;
      if (animationFrameId) {
        cancelAnimationFrame(animationFrameId);
      }
      if (videoElement && videoElement.srcObject) {
        const stream = videoElement.srcObject as MediaStream;
        stream.getTracks().forEach((track) => track.stop());
      }
      if (pose) {
        pose.close();
      }
    };
  }, []);

  return (
    <div className={`fixed bottom-4 right-4 z-50 bg-black/92 p-4 rounded-xl shadow-lg border border-orange-500/50 transition-all duration-300 ${isExpanded ? "w-96" : "w-72"}`}>
      <div className="flex justify-between items-center mb-2 px-1">
        <span className="text-white text-sm font-bold">Kamera Pose</span>
        <button 
          onClick={() => setIsExpanded(!isExpanded)}
          className="text-gray-300 hover:text-white bg-gray-800 hover:bg-gray-700 px-3 py-1.5 rounded text-xs font-medium transition-colors border border-gray-600 focus:outline-none"
        >
          {isExpanded ? "Kecilkan" : "Perbesar"}
        </button>
      </div>
      <div className={`relative w-full rounded-lg overflow-hidden border border-gray-700 transition-all duration-300 ${isExpanded ? "h-72" : "h-48"}`}>
        <video
          ref={videoRef}
          className="absolute top-0 left-0 w-full h-full object-cover hidden"
        ></video>
        <canvas
          ref={canvasRef}
          className="absolute top-0 left-0 w-full h-full object-cover"
          width="320"
          height="240"
        ></canvas>
      </div>
      <div className="text-white text-sm sm:text-base text-center mt-4 font-bold space-y-1">
        <p className="text-cyan-400">1. Persiapan Tangan di Dada</p>
        <p className="text-orange-400">2. Gerak Kanan / Kiri: Arahkan</p>
        <p className="text-green-400">3. Lempar Tangan ke Atas: Shoot!</p>
      </div>
    </div>
  );
}

export default React.memo(BasketPoseControllerComponent);
