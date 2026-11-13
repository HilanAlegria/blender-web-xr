import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// 1. ESCENA
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x202030);

// 2. CÁMARA
const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.1,
  10000
);
camera.position.set(0, 4, 7);

// 3. RENDERER (Configuración de sombras y Tone Mapping - Paso 9)
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

// Tone Mapping para rango dinámico fílmico
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.appendChild(renderer.domElement);

// 4. ENTORNO DE ILUMINACIÓN IBL (Paso 9)
// Genera un mapa de entorno procedural ligero para reflejos PBR
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

// 5. LUCES
scene.add(new THREE.AmbientLight(0xffffff, 0.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.0);
sun.position.set(15, 30, 15);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun);

// 6. REFERENCIAS VISUALES
scene.add(new THREE.GridHelper(20, 20));
scene.add(new THREE.AxesHelper(5));

// 7. CONTROLES DE ÓRBITA
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 1, 0);

// 8. CARGAR EL MODELO GLTF
const gltfLoader = new GLTFLoader();
const rutaModelo = '/models/Puente_de_van_gogh.glb';
gltfLoader.load(
  rutaModelo,
  (gltf) => { 
    const model = gltf.scene;

    model.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.visible = true;
      }
    });

    // Calcular dimensiones iniciales
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);

    // Escalar proporcionalmente a ~6 metros
    if (maxDim > 0) {
      const factor = 6 / maxDim;
      model.scale.setScalar(factor);
    }

    model.updateMatrixWorld(true);

    // Recalcular caja ya escalada para asentar en el suelo (y = 0)
    box.setFromObject(model);
    const center = box.getCenter(new THREE.Vector3());

    model.position.x = -center.x;
    model.position.y = -box.min.y;
    model.position.z = -center.z;

    scene.add(model);
    controls.update();
    console.log('Modelo cargado con iluminación PBR aplicada.');
  },
  (xhr) => {
    if (xhr.total > 0) {
      console.log(`Cargando: ${((xhr.loaded / xhr.total) * 100).toFixed(0)}%`);
    }
  },
  (error) => {
    console.error('Error al cargar el archivo GLTF:', error);
  }
);

// 9. REDIMENSIONAR VENTANA
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// 10. BUCLE DE ANIMACIÓN
function animate() {
  controls.update();
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(animate);