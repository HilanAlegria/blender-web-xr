import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import GUI from 'lil-gui';
import Stats from 'three/addons/libs/stats.module.js';

// 1. ESCENA Y NIEBLA
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x202030);
scene.fog = new THREE.Fog(0x202030, 15, 60);

// 2. CÁMARA Y RIG DE USUARIO (WebXR)
const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.1,
  10000
);
camera.position.set(0, 1.6, 5);

const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);

// 3. RENDERER CON SOPORTE WEBXR Y TONE MAPPING
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);
document.body.appendChild(VRButton.createButton(renderer));

// 4. ENTORNO DE ILUMINACIÓN PBR
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

// 5. LUCES
const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
scene.add(ambientLight);

const sun = new THREE.DirectionalLight(0xffffff, 2.0);
sun.position.set(15, 30, 15);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun);

// 6. REFERENCIAS VISUALES
const gridHelper = new THREE.GridHelper(20, 20);
const axesHelper = new THREE.AxesHelper(5);
scene.add(gridHelper);
scene.add(axesHelper);

// 7. CONTROLES DE ÓRBITA
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 1, 0);

// 8. ETIQUETA FLOTANTE (TOOLTIP) PARA NOMBRES DE OBJETOS
const tooltip = document.createElement('div');
tooltip.style.position = 'fixed';
tooltip.style.background = 'rgba(15, 15, 25, 0.85)';
tooltip.style.color = '#ffffff';
tooltip.style.padding = '6px 12px';
tooltip.style.borderRadius = '6px';
tooltip.style.fontFamily = 'sans-serif';
tooltip.style.fontSize = '13px';
tooltip.style.pointerEvents = 'none';
tooltip.style.border = '1px solid rgba(255, 255, 255, 0.2)';
tooltip.style.display = 'none';
tooltip.style.zIndex = '1000';
document.body.appendChild(tooltip);

// 9. VARIABLES DE RAYCASTER Y MODELO
let loadedModel = null;
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const tempMatrix = new THREE.Matrix4();

function aplicarColorAleatorio(mesh) {
  if (mesh && mesh.material) {
    mesh.material = mesh.material.clone();
    mesh.material.color.setHex(Math.random() * 0xffffff);
  }
}

// 10. CONTROLADORES / MANDOS XR CON RAYCASTING (Sección 11.4)
const modelFactory = new XRControllerModelFactory();

for (let i = 0; i < 2; i++) {
  const controller = renderer.xr.getController(i);

  // Línea visual de láser para apuntar en VR
  const lineGeometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, -5)
  ]);
  const line = new THREE.Line(lineGeometry);
  line.name = 'line';
  controller.add(line);

  // Disparar Raycaster desde el mando al presionar el gatillo
  controller.addEventListener('selectstart', (event) => {
    const ctrl = event.target;
    tempMatrix.identity().extractRotation(ctrl.matrixWorld);
    raycaster.ray.origin.setFromMatrixPosition(ctrl.matrixWorld);
    raycaster.ray.direction.set(0, 0, -1).applyMatrix4(tempMatrix);

    if (loadedModel) {
      const hits = raycaster.intersectObject(loadedModel, true);
      if (hits.length > 0) {
        const hitMesh = hits[0].object;
        console.log(`Mando VR ${i} seleccionó:`, hitMesh.name || 'Malla sin nombre');
        aplicarColorAleatorio(hitMesh);
      }
    }
  });

  rig.add(controller);

  // Modelo 3D del mando físico
  const grip = renderer.xr.getControllerGrip(i);
  grip.add(modelFactory.createControllerModel(grip));
  rig.add(grip);
}

// 11. CARGAR EL MODELO GLTF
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

    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);

    if (maxDim > 0) {
      const factor = 6 / maxDim;
      model.scale.setScalar(factor);
    }

    model.updateMatrixWorld(true);
    box.setFromObject(model);
    const center = box.getCenter(new THREE.Vector3());

    model.position.x = -center.x;
    model.position.y = -box.min.y;
    model.position.z = -center.z;

    scene.add(model);
    loadedModel = model;
    controls.update();
  },
  undefined,
  (error) => {
    console.error('Error al cargar el archivo GLTF:', error);
  }
);

// 12. INTERACCIÓN EN ESCRITORIO: HOVER (NOMBRE) Y CLIC (COLOR)
window.addEventListener('pointermove', (e) => {
  if (renderer.xr.isPresenting || e.target.closest('.lil-gui')) {
    tooltip.style.display = 'none';
    return;
  }

  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  if (loadedModel) {
    const hits = raycaster.intersectObject(loadedModel, true);
    if (hits.length > 0) {
      const nombreObjeto = hits[0].object.name || 'Objeto sin nombre';
      tooltip.textContent = nombreObjeto;
      tooltip.style.left = `${e.clientX + 14}px`;
      tooltip.style.top = `${e.clientY + 14}px`;
      tooltip.style.display = 'block';
      document.body.style.cursor = 'pointer';
    } else {
      tooltip.style.display = 'none';
      document.body.style.cursor = 'default';
    }
  }
});

window.addEventListener('pointerdown', (e) => {
  if (renderer.xr.isPresenting || e.target.closest('.lil-gui')) return;

  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  if (loadedModel) {
    const hits = raycaster.intersectObject(loadedModel, true);
    if (hits.length > 0) {
      aplicarColorAleatorio(hits[0].object);
    }
  }
});

// 13. DEPURACIÓN Y PANEL DE CONTROL
const stats = new Stats();
document.body.appendChild(stats.dom);

const gui = new GUI({ title: 'Controles de Escena' });
gui.add(sun, 'intensity', 0, 5, 0.1).name('Intensidad Sol');
gui.add(sun.position, 'x', -50, 50, 1).name('Sol Posición X');
gui.add(renderer, 'toneMappingExposure', 0.1, 2.5, 0.05).name('Exposición');
gui.add(gridHelper, 'visible').name('Mostrar Rejilla');
gui.add(axesHelper, 'visible').name('Mostrar Ejes');

// 14. REDIMENSIONAR VENTANA
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// 15. BUCLE DE ANIMACIÓN COMPATIBLE CON XR
function animate() {
  stats.update();
  if (!renderer.xr.isPresenting) {
    controls.update();
  }
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(animate);