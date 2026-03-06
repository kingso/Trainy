import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";

// Visual Style Configuration
const SKY_COLOR = 0x88ccff;        // Bright Sky Blue
const WATER_COLOR = 0x186e7b;      // Deep Ocean Blue (#186e7b)
const SUN_COLOR = 0xffffee;        // Warm Sunlight

export function createScene(container) {
  // 1. Renderer with Shadows
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, logarithmicDepthBuffer: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(SKY_COLOR, 1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  // 2. Scene environment
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY_COLOR);
  scene.fog = new THREE.Fog(SKY_COLOR, 2000, 12000); // Softens the horizon

  // 3. Camera (Higher angle for UK map view)
  const camera = new THREE.PerspectiveCamera(
    45,
    window.innerWidth / window.innerHeight,
    0.1,
    20000
  );
  camera.position.set(0, 3500, 2500); // x, y, z
  camera.lookAt(0, 0, 0);

  // 4. Controls
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.05;
  controls.minDistance = 100;
  controls.maxDistance = 8000;
  controls.maxPolarAngle = Math.PI / 2.1; // Prevent going below water
  controls.target.set(0, 0, 0);

  // 5. Lighting
  // Ambient Light (Fill)
  const hemiLight = new THREE.HemisphereLight(SKY_COLOR, 0x444444, 0.6);
  hemiLight.position.set(0, 500, 0);
  scene.add(hemiLight);

  // Directional Light (Sun) - Casts Shadows
  const dirLight = new THREE.DirectionalLight(SUN_COLOR, 1.2);
  dirLight.position.set(1000, 2000, 1000); 
  dirLight.castShadow = true;
  
  // Configure shadow properties for sharp, covering shadows
  const d = 4000;
  dirLight.shadow.camera.left = -d;
  dirLight.shadow.camera.right = d;
  dirLight.shadow.camera.top = d;
  dirLight.shadow.camera.bottom = -d;
  dirLight.shadow.mapSize.width = 4096;
  dirLight.shadow.mapSize.height = 4096;
  scene.add(dirLight);

  // 6. The Ocean (Infinite Plane)
  const waterGeo = new THREE.PlaneGeometry(20000, 20000);
  const waterMat = new THREE.MeshStandardMaterial({
    color: WATER_COLOR,
    roughness: 0.1,
    metalness: 0.1,
    flatShading: true,
  });
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.y = -1; // Just below the land base
  water.receiveShadow = true;
  scene.add(water);

  // 7. Post-Processing (Optional: Removed heavy bloom for cleaner low-poly look)
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));

  // Handle resize
  window.addEventListener("resize", () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
  });

  return { scene, camera, renderer, controls, composer };
}
