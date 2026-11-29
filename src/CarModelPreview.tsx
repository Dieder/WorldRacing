/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

interface CarModelPreviewProps {
  modelUrl: string;
  accentHex: string;
  carName: string;
}

const modelTemplateCache = new Map<string, THREE.Group>();
const gltfLoader = new GLTFLoader();

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.08,
      size / 2,
      size / 2,
      size * 0.48
    );
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
    grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.32)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function loadCarTemplate(url: string): Promise<THREE.Group> {
  const cached = modelTemplateCache.get(url);
  if (cached) {
    return Promise.resolve(cached.clone(true));
  }
  return new Promise((resolve, reject) => {
    gltfLoader.load(
      url,
      (gltf) => {
        const root = gltf.scene;
        // Center horizontally and ground bottom-center at y = 0
        const box = new THREE.Box3().setFromObject(root);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const targetScale = 2.6 / maxDim;

        const wrapper = new THREE.Group();
        root.position.set(-center.x, -box.min.y, -center.z);
        wrapper.add(root);
        wrapper.scale.setScalar(targetScale);

        wrapper.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            mesh.castShadow = true;
            mesh.receiveShadow = true;

            const oldMat = mesh.material as THREE.MeshStandardMaterial | undefined;
            if (oldMat && oldMat.name === 'CarPaint') {
              mesh.material = new THREE.MeshPhysicalMaterial({
                name: 'CarPaint',
                color: oldMat.color.clone(),
                metalness: 0.78,
                roughness: 0.2,
                clearcoat: 1.0,
                clearcoatRoughness: 0.07,
                reflectivity: 1.0,
              });
              oldMat.dispose();
            } else if (oldMat && oldMat.name === 'CockpitGlass') {
              mesh.material = new THREE.MeshPhysicalMaterial({
                name: 'CockpitGlass',
                color: new THREE.Color(0x0b1220),
                metalness: 0.22,
                roughness: 0.05,
                clearcoat: 1.0,
                clearcoatRoughness: 0.04,
                transparent: true,
                opacity: 0.88,
              });
              oldMat.dispose();
            }
          }
        });

        modelTemplateCache.set(url, wrapper);
        resolve(wrapper.clone(true));
      },
      undefined,
      reject
    );
  });
}

function disposeObjectResources(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat) continue;
        const std = mat as THREE.MeshStandardMaterial;
        std.map?.dispose();
        std.normalMap?.dispose();
        std.roughnessMap?.dispose();
        std.metalnessMap?.dispose();
        mat.dispose();
      }
    }
  });
}

export const CarModelPreview: React.FC<CarModelPreviewProps> = ({
  modelUrl,
  accentHex,
  carName,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneCtxRef = useRef<{
    scene: THREE.Scene;
    carAnchor: THREE.Group;
    ringMat: THREE.MeshBasicMaterial;
    activeCar: THREE.Object3D | null;
  } | null>(null);
  const dragRef = useRef<{ dragging: boolean; lastX: number; yawOffset: number }>({
    dragging: false,
    lastX: 0,
    yawOffset: 0.65,
  });
  const [loadingModel, setLoadingModel] = useState<boolean>(true);
  const [modelError, setModelError] = useState<boolean>(false);

  // Initialize Three.js showroom scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const width = Math.max(240, container.clientWidth || 380);
    const height = Math.max(120, container.clientHeight || 148);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    camera.position.set(0, 1.38, 3.85);
    camera.lookAt(0, 0.34, 0);

    // Warm/cool 3-point studio lighting rig
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff4e0, 1.9);
    keyLight.position.set(3.5, 5.2, 3.8);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(512, 512);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 14;
      keyLight.shadow.camera.left = -2.2;
      keyLight.shadow.camera.right = 2.2;
      keyLight.shadow.camera.top = 2.2;
      keyLight.shadow.camera.bottom = -2.2;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.25);
    rimLight.position.set(-3.8, 2.4, -3.2);
    scene.add(rimLight);

    // Showroom turntable plinth + contact shadow
    const plinthGeo = new THREE.CylinderGeometry(1.55, 1.68, 0.06, 48);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.42,
      metalness: 0.65,
    });
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.y = -0.035;
    plinth.receiveShadow = true;
    scene.add(plinth);

    const ringGeo = new THREE.RingGeometry(1.48, 1.54, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(accentHex),
      transparent: true,
      opacity: 0.72,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.y = -0.002;
    scene.add(ringMesh);

    const shadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(2.8, 2.8);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.7,
    });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.position.y = 0.003;
    scene.add(shadowPlane);

    const carAnchor = new THREE.Group();
    scene.add(carAnchor);

    sceneCtxRef.current = {
      scene,
      carAnchor,
      ringMat,
      activeCar: null,
    };

    const resizeObserver = new ResizeObserver(() => {
      if (!mountRef.current) return;
      const w = Math.max(200, mountRef.current.clientWidth);
      const h = Math.max(110, mountRef.current.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let disposed = false;
    let frameId = 0;
    let lastTime = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      if (!dragRef.current.dragging) {
        dragRef.current.yawOffset += dt * 0.62;
      }
      carAnchor.rotation.y = dragRef.current.yawOffset;

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();

      if (sceneCtxRef.current?.activeCar) {
        disposeObjectResources(sceneCtxRef.current.activeCar);
      }
      plinthGeo.dispose();
      plinthMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      sceneCtxRef.current = null;
    };
  }, []);

  // Swap car model & accent ring whenever selected car changes
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;

    let cancelled = false;
    ctx.ringMat.color.set(accentHex);
    setLoadingModel(true);
    setModelError(false);

    loadCarTemplate(modelUrl)
      .then((carObj) => {
        if (cancelled || !sceneCtxRef.current) return;
        if (sceneCtxRef.current.activeCar) {
          sceneCtxRef.current.carAnchor.remove(sceneCtxRef.current.activeCar);
          disposeObjectResources(sceneCtxRef.current.activeCar);
        }
        sceneCtxRef.current.carAnchor.add(carObj);
        sceneCtxRef.current.activeCar = carObj;
        setLoadingModel(false);
      })
      .catch((err) => {
        console.warn('Failed to load car preview model:', modelUrl, err);
        if (!cancelled) {
          setLoadingModel(false);
          setModelError(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [modelUrl, accentHex]);

  return (
    <div
      className="relative w-full h-36 rounded-xl bg-gradient-to-b from-slate-900/95 via-slate-950 to-black border border-white/10 overflow-hidden select-none cursor-grab active:cursor-grabbing"
      onPointerDown={(e) => {
        dragRef.current.dragging = true;
        dragRef.current.lastX = e.clientX;
      }}
      onPointerMove={(e) => {
        if (!dragRef.current.dragging) return;
        const dx = e.clientX - dragRef.current.lastX;
        dragRef.current.lastX = e.clientX;
        dragRef.current.yawOffset += dx * 0.015;
      }}
      onPointerUp={() => {
        dragRef.current.dragging = false;
      }}
      onPointerLeave={() => {
        dragRef.current.dragging = false;
      }}
      title={`Drag to rotate ${carName}`}
    >
      <div ref={mountRef} className="w-full h-full" />

      {loadingModel && !modelError && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-slate-400">
          Loading 3D car...
        </div>
      )}

      {modelError && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-rose-300">
          3D preview unavailable
        </div>
      )}

      <div className="pointer-events-none absolute bottom-2 right-2.5 text-[10px] font-medium text-slate-400/90">
        Drag to rotate
      </div>
    </div>
  );
};
