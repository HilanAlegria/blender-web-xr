import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import GUI from 'lil-gui';
import Stats from 'three/addons/libs/stats.module.js';

// ============================================================================
// 1. PARÁMETROS DE ESCALA HUMANA Y MODO DE RENDER
// ============================================================================
const VELOCIDAD_CAMINAR = 0.75;
const VELOCIDAD_CORRER = 1.5;
let alturaOjos = 0.14;
let procesado = false; // false = Modo Normal (por defecto), true = Modo Procesado (Atmósfera Diurna)

// ============================================================================
// 2. ESCENA, CÁMARA Y RIG DE USUARIO (WebXR + Primera Persona)
// ============================================================================
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x262b36);
scene.fog = null;

const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.02,
  1000
);
camera.position.set(-2.6, 2.2, 3.8);

const rig = new THREE.Group();
rig.name = 'UserRig';
rig.add(camera);
scene.add(rig);

// ============================================================================
// 3. RENDERER CON SOPORTE WEBXR (local-floor) Y TONE MAPPING
// ============================================================================
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = false; // Desactivado en Modo Normal por defecto
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');

document.body.appendChild(renderer.domElement);
document.body.appendChild(VRButton.createButton(renderer));

// ============================================================================
// 4. ILUMINACIÓN DUAL (Modo Normal vs Modo Procesado)
// ============================================================================
const pmrem = new THREE.PMREMGenerator(renderer);
const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environment = envTexture;

const ambientLight = new THREE.AmbientLight(0xffffff, 1.4);
scene.add(ambientLight);

const hemiLight = new THREE.HemisphereLight(0x9ad4f5, 0x5d6e42, 0.85);
hemiLight.visible = false;
scene.add(hemiLight);

const sun = new THREE.DirectionalLight(0xffffff, 1.0);
sun.position.set(12, 18, 10);
sun.castShadow = false;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 0.5;
sun.shadow.camera.far = 60;
const shadowExtent = 7;
sun.shadow.camera.left = -shadowExtent;
sun.shadow.camera.right = shadowExtent;
sun.shadow.camera.top = shadowExtent;
sun.shadow.camera.bottom = -shadowExtent;
sun.shadow.bias = -0.0005;
scene.add(sun);

// ============================================================================
// 5. REFERENCIAS VISUALES
// ============================================================================
const gridHelper = new THREE.GridHelper(16, 16, 0x5c667a, 0x3b4252);
gridHelper.visible = false;
scene.add(gridHelper);

const axesHelper = new THREE.AxesHelper(3);
axesHelper.visible = false;
scene.add(axesHelper);

// ============================================================================
// 6. CONTROLES (Órbita + Primera Persona)
// ============================================================================
const orbitControls = new OrbitControls(camera, renderer.domElement);
orbitControls.enableDamping = true;
orbitControls.target.set(0, 0.5, 0);
orbitControls.maxPolarAngle = Math.PI * 0.49;

const fpControls = new PointerLockControls(camera, renderer.domElement);
let navMode = 'orbit'; // 'orbit' | 'fp'
const keys = { w: false, a: false, s: false, d: false, shift: false };

// ============================================================================
// 7. HUD, BOTONES (C y P), MIRA CENTRAL Y TOOLTIP
// ============================================================================
const hud = document.createElement('div');
hud.id = 'hud-panel';
hud.innerHTML = `
  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
    <strong id="hud-mode-label">Vista: Órbita · Modo Normal</strong>
  </div>
  <div class="hud-buttons">
    <button id="hud-view-btn" type="button">Primera Persona (C)</button>
    <button id="hud-proc-btn" type="button">Activar Procesado (P)</button>
  </div>
  <div id="hud-help">
    Arrastra para orbitar · Rueda para zoom · Pasa el cursor sobre objetos para ver su nombre.
  </div>
`;
document.body.appendChild(hud);

const modeLabel = document.getElementById('hud-mode-label');
const viewBtn = document.getElementById('hud-view-btn');
const procBtn = document.getElementById('hud-proc-btn');
const hudHelp = document.getElementById('hud-help');

const crosshair = document.createElement('div');
crosshair.id = 'crosshair';
document.body.appendChild(crosshair);

const tooltip = document.createElement('div');
tooltip.id = 'object-tooltip';
document.body.appendChild(tooltip);

// ============================================================================
// 8. CARGA DEL MODELO GLB Y DETECCIÓN DE SUELO CAMINABLE
// ============================================================================
let loadedModel = null;
const walkableMeshes = [];
const exportedLights = [];
let solCieloMesh = null;

const raycaster = new THREE.Raycaster();
const downRaycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const DOWN = new THREE.Vector3(0, -1, 0);

function isWaterHit(hit) {
  if (!hit || !hit.object) return false;
  const name = (hit.object.name || '').toLowerCase();
  if (name.includes('agua')) return true;

  const mat = hit.object.material;
  if (Array.isArray(mat)) {
    const idx = hit.face ? hit.face.materialIndex : 0;
    const activeMat = mat[idx];
    if (activeMat && (activeMat.name || '').includes('M_Agua_Rio')) return true;
  } else if (mat && (mat.name || '').includes('M_Agua_Rio')) {
    return true;
  }
  return false;
}

function isWalkableHit(hit) {
  if (!hit || !hit.object) return false;
  if (isWaterHit(hit)) return false;
  if (hit.face) {
    const worldNormal = hit.face.normal
      .clone()
      .transformDirection(hit.object.matrixWorld)
      .normalize();
    if (worldNormal.y < 0.45) return false;
  }
  return true;
}

function sampleGroundHeight(x, z, fallbackY = 0) {
  if (!loadedModel) return { walkable: true, y: fallbackY, water: false };
  downRaycaster.set(new THREE.Vector3(x, 12, z), DOWN);
  const hits = downRaycaster.intersectObjects(walkableMeshes, false);
  if (hits.length === 0) return { walkable: false, y: fallbackY, water: false };
  const topHit = hits[0];
  if (isWaterHit(topHit)) {
    return { walkable: false, y: topHit.point.y, water: true };
  }
  return {
    walkable: isWalkableHit(topHit),
    y: topHit.point.y,
    water: false,
  };
}

function placePlayerAtSafeSpawn() {
  const candidates = [
    [-1.2, 0.2],
    [-1.5, 0.8],
    [1.2, 0.2],
    [0.0, 0.0],
  ];
  for (const [cx, cz] of candidates) {
    const sample = sampleGroundHeight(cx, cz, 0.9);
    if (sample.walkable) {
      return new THREE.Vector3(cx, sample.y, cz);
    }
  }
  return new THREE.Vector3(-1.2, 0.95, 0.2);
}

const gltfLoader = new GLTFLoader();
gltfLoader.load(
  '/models/Puente_de_van_gogh_copia.glb',
  (gltf) => {
    const model = gltf.scene;

    // Medir el diorama excluyendo sol_cielo y luces para que el escalado a 6m encuadre el terreno exacto
    const dioramaBox = new THREE.Box3();
    model.updateMatrixWorld(true);

    model.traverse((obj) => {
      if (obj.isLight) {
        // Las luces exportadas de Blender se activan solo en Modo Procesado para no sobreexponer el Modo Normal
        obj.visible = procesado;
        exportedLights.push(obj);
      } else if (obj.isMesh) {
        if ((obj.name || '').toLowerCase().includes('sol_cielo')) {
          solCieloMesh = obj;
          solCieloMesh.visible = procesado;
          solCieloMesh.castShadow = false;
          solCieloMesh.receiveShadow = false;
        } else {
          obj.castShadow = true;
          obj.receiveShadow = true;
          walkableMeshes.push(obj);
          dioramaBox.expandByObject(obj);
        }
      }
    });

    const size = dioramaBox.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    if (maxDim > 0) {
      model.scale.setScalar(6 / maxDim);
    }

    model.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3();
    for (const m of walkableMeshes) {
      scaledBox.expandByObject(m);
    }
    const center = scaledBox.getCenter(new THREE.Vector3());
    model.position.x = -center.x;
    model.position.y = -scaledBox.min.y;
    model.position.z = -center.z;

    scene.add(model);
    loadedModel = model;
    orbitControls.target.set(0, 0.7, 0);
    orbitControls.update();
  },
  undefined,
  (error) => {
    console.error('Error al cargar /models/Puente_de_van_gogh_copia.glb:', error);
  }
);

// ============================================================================
// 9. ALTERNAR MODO NORMAL (POR DEFECTO) VS MODO PROCESADO (TECLA P)
// ============================================================================
const guiState = {
  procesado: false,
  alturaOjos,
};
let guiProcesadoCtrl = null;
let guiExposureCtrl = null;
let guiSunIntensityCtrl = null;

function actualizarEtiquetaHUD() {
  const vistaTxt = navMode === 'orbit' ? 'Órbita' : 'Primera Persona';
  const renderTxt = procesado ? 'Modo Procesado' : 'Modo Normal';
  modeLabel.textContent = `Vista: ${vistaTxt} · ${renderTxt}`;
  viewBtn.textContent = navMode === 'orbit' ? 'Primera Persona (C)' : 'Vista Órbita (C)';
  procBtn.textContent = procesado ? 'Modo Normal (P)' : 'Activar Procesado (P)';
  procBtn.classList.toggle('active-proc', procesado);
}

function aplicarModoProcesado(activar) {
  procesado = Boolean(activar);
  guiState.procesado = procesado;

  if (!procesado) {
    // MODO NORMAL (por defecto): limpio, sin niebla, sin sombras, luz uniforme
    scene.background = new THREE.Color(0x262b36);
    scene.fog = null;
    renderer.shadowMap.enabled = false;
    renderer.toneMappingExposure = 1.0;

    ambientLight.color.setHex(0xffffff);
    ambientLight.intensity = 1.4;
    hemiLight.visible = false;

    sun.color.setHex(0xffffff);
    sun.intensity = 1.0;
    sun.castShadow = false;

    if (solCieloMesh) solCieloMesh.visible = false;
    for (const l of exportedLights) l.visible = false;
  } else {
    // MODO PROCESADO: Atmósfera diurna de Blender (cielo claro, niebla, sombras suaves, sol cálido y HemisphereLight)
    scene.background = new THREE.Color(0x9ad4f5);
    scene.fog = new THREE.Fog(0xdff2fc, 10, 42);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.needsUpdate = true;
    renderer.toneMappingExposure = 1.08;

    ambientLight.color.setHex(0xffffff);
    ambientLight.intensity = 0.35;
    hemiLight.visible = true;

    sun.color.setHex(0xfff2d6);
    sun.intensity = 2.2;
    sun.castShadow = true;

    if (solCieloMesh) solCieloMesh.visible = true;
    for (const l of exportedLights) l.visible = false; // Evita doble sol con nuestra DirectionalLight controlada
  }

  // Forzar actualización de materiales para reflejar el cambio de sombras/niebla en tiempo real
  scene.traverse((obj) => {
    if (obj.isMesh && obj.material) {
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => (m.needsUpdate = true));
      } else {
        obj.material.needsUpdate = true;
      }
    }
  });

  if (guiProcesadoCtrl) guiProcesadoCtrl.updateDisplay();
  if (guiExposureCtrl) guiExposureCtrl.updateDisplay();
  if (guiSunIntensityCtrl) guiSunIntensityCtrl.updateDisplay();
  actualizarEtiquetaHUD();
}

procBtn.addEventListener('click', () => {
  aplicarModoProcesado(!procesado);
});

// ============================================================================
// 10. MODOS DE NAVEGACIÓN (TECLA C) Y TELETRANSPORTE (TECLA T)
// ============================================================================
function setNavMode(nextMode) {
  if (renderer.xr.isPresenting) return;
  navMode = nextMode;

  if (navMode === 'orbit') {
    if (fpControls.isLocked) fpControls.unlock();
    orbitControls.enabled = true;
    crosshair.style.display = 'none';
    rig.position.set(0, 0, 0);
    rig.rotation.set(0, 0, 0);
    camera.position.set(-2.6, 2.2, 3.8);
    orbitControls.target.set(0, 0.7, 0);
    orbitControls.update();
    hudHelp.textContent =
      'Arrastra para orbitar · Rueda para zoom · Pasa el cursor sobre objetos para ver su nombre.';
  } else {
    orbitControls.enabled = false;
    tooltip.style.display = 'none';
    document.body.style.cursor = 'default';
    const spawn = placePlayerAtSafeSpawn();
    rig.position.set(0, 0, 0);
    rig.rotation.set(0, 0, 0);
    camera.position.set(spawn.x, spawn.y + alturaOjos, spawn.z);
    camera.lookAt(0, spawn.y + alturaOjos, 0);
    crosshair.style.display = 'block';
    hudHelp.textContent =
      'Clic para mirar · WASD moverse · Shift correr · T teletransporte · P procesar · Esc liberar cursor.';
    fpControls.lock();
  }
  actualizarEtiquetaHUD();
}

viewBtn.addEventListener('click', () => {
  setNavMode(navMode === 'orbit' ? 'fp' : 'orbit');
});

renderer.domElement.addEventListener('click', () => {
  if (navMode === 'fp' && !fpControls.isLocked && !renderer.xr.isPresenting) {
    fpControls.lock();
  }
});

function teleportFirstPersonToCrosshair() {
  if (!loadedModel || navMode !== 'fp') return;
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  const hits = raycaster.intersectObjects(walkableMeshes, false);
  if (hits.length === 0) return;
  const hit = hits[0];
  if (isWalkableHit(hit)) {
    camera.position.set(hit.point.x, hit.point.y + alturaOjos, hit.point.z);
  }
}

window.addEventListener('keydown', (e) => {
  const code = e.code;
  if (code === 'KeyC') {
    setNavMode(navMode === 'orbit' ? 'fp' : 'orbit');
  } else if (code === 'KeyP') {
    aplicarModoProcesado(!procesado);
  } else if (code === 'KeyW') keys.w = true;
  else if (code === 'KeyA') keys.a = true;
  else if (code === 'KeyS') keys.s = true;
  else if (code === 'KeyD') keys.d = true;
  else if (code === 'ShiftLeft' || code === 'ShiftRight') keys.shift = true;
  else if (code === 'KeyT' && navMode === 'fp') teleportFirstPersonToCrosshair();
});

window.addEventListener('keyup', (e) => {
  const code = e.code;
  if (code === 'KeyW') keys.w = false;
  else if (code === 'KeyA') keys.a = false;
  else if (code === 'KeyS') keys.s = false;
  else if (code === 'KeyD') keys.d = false;
  else if (code === 'ShiftLeft' || code === 'ShiftRight') keys.shift = false;
});

// Tooltip en Vista Órbita (sin alterar colores al hacer clic)
window.addEventListener('pointermove', (e) => {
  if (
    navMode !== 'orbit' ||
    renderer.xr.isPresenting ||
    e.target.closest('.lil-gui') ||
    e.target.closest('#hud-panel')
  ) {
    tooltip.style.display = 'none';
    return;
  }

  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  if (loadedModel) {
    const hits = raycaster.intersectObjects(walkableMeshes, false);
    if (hits.length > 0) {
      tooltip.textContent = hits[0].object.name || 'Objeto';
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

// ============================================================================
// 11. MODO VR (local-floor, joysticks y arco parabólico de teletransporte)
// ============================================================================
const controllerModelFactory = new XRControllerModelFactory();
let activeTeleportController = null;
let teleportTarget = null;
let teleportValid = false;

const ARC_SEGMENTS = 24;
const arcPositions = new Float32Array((ARC_SEGMENTS + 1) * 3);
const arcGeometry = new THREE.BufferGeometry();
arcGeometry.setAttribute('position', new THREE.BufferAttribute(arcPositions, 3));
const arcMaterial = new THREE.LineBasicMaterial({ color: 0x22cc66 });
const teleportArc = new THREE.Line(arcGeometry, arcMaterial);
teleportArc.visible = false;
scene.add(teleportArc);

const markerRing = new THREE.Mesh(
  new THREE.RingGeometry(0.1, 0.15, 24),
  new THREE.MeshBasicMaterial({ color: 0x22cc66, side: THREE.DoubleSide })
);
markerRing.rotation.x = -Math.PI / 2;
markerRing.visible = false;
scene.add(markerRing);

for (let i = 0; i < 2; i++) {
  const controller = renderer.xr.getController(i);
  controller.addEventListener('selectstart', () => {
    activeTeleportController = controller;
  });
  controller.addEventListener('selectend', () => {
    if (activeTeleportController === controller) {
      if (teleportValid && teleportTarget) {
        rig.position.set(teleportTarget.x, teleportTarget.y, teleportTarget.z);
      }
      activeTeleportController = null;
      teleportArc.visible = false;
      markerRing.visible = false;
      teleportTarget = null;
      teleportValid = false;
    }
  });
  rig.add(controller);

  const grip = renderer.xr.getControllerGrip(i);
  grip.add(controllerModelFactory.createControllerModel(grip));
  rig.add(grip);
}

renderer.xr.addEventListener('sessionstart', () => {
  orbitControls.enabled = false;
  if (fpControls.isLocked) fpControls.unlock();
  tooltip.style.display = 'none';
  crosshair.style.display = 'none';
  const spawn = placePlayerAtSafeSpawn();
  camera.position.set(0, 0, 0);
  rig.position.copy(spawn);
  rig.rotation.set(0, 0, 0);
});

renderer.xr.addEventListener('sessionend', () => {
  teleportArc.visible = false;
  markerRing.visible = false;
  setNavMode('orbit');
});

const tempMatrix = new THREE.Matrix4();
const arcOrigin = new THREE.Vector3();
const arcVelocity = new THREE.Vector3();
const segStart = new THREE.Vector3();
const segEnd = new THREE.Vector3();
const segDir = new THREE.Vector3();
const GRAVITY = new THREE.Vector3(0, -9.8, 0);

function updateVRTeleportArc() {
  if (!activeTeleportController || !loadedModel) {
    teleportArc.visible = false;
    markerRing.visible = false;
    return;
  }

  tempMatrix.identity().extractRotation(activeTeleportController.matrixWorld);
  arcOrigin.setFromMatrixPosition(activeTeleportController.matrixWorld);
  arcVelocity.set(0, 0, -1).applyMatrix4(tempMatrix).multiplyScalar(6.5);

  let hitFound = false;
  teleportValid = false;
  teleportTarget = null;

  const posAttr = arcGeometry.attributes.position;
  segStart.copy(arcOrigin);
  posAttr.setXYZ(0, segStart.x, segStart.y, segStart.z);

  const dt = 0.07;
  for (let s = 1; s <= ARC_SEGMENTS; s++) {
    const t = s * dt;
    segEnd
      .copy(arcOrigin)
      .addScaledVector(arcVelocity, t)
      .addScaledVector(GRAVITY, 0.5 * t * t);

    if (!hitFound) {
      segDir.subVectors(segEnd, segStart);
      const dist = segDir.length();
      if (dist > 0.0001) {
        raycaster.set(segStart, segDir.normalize());
        raycaster.far = dist;
        const hits = raycaster.intersectObjects(walkableMeshes, false);
        raycaster.far = Infinity;
        if (hits.length > 0) {
          const hit = hits[0];
          segEnd.copy(hit.point);
          hitFound = true;
          teleportTarget = hit.point.clone();
          teleportValid = isWalkableHit(hit);
        }
      }
    } else {
      segEnd.copy(teleportTarget);
    }

    posAttr.setXYZ(s, segEnd.x, segEnd.y, segEnd.z);
    segStart.copy(segEnd);
  }

  posAttr.needsUpdate = true;
  const colorHex = hitFound && teleportValid ? 0x22cc66 : 0xe53935;
  arcMaterial.color.setHex(colorHex);
  markerRing.material.color.setHex(colorHex);
  teleportArc.visible = true;

  if (hitFound && teleportTarget) {
    markerRing.position.set(teleportTarget.x, teleportTarget.y + 0.015, teleportTarget.z);
    markerRing.visible = true;
  } else {
    markerRing.visible = false;
  }
}

let snapTurnReady = true;
const vrForward = new THREE.Vector3();
const vrRight = new THREE.Vector3();

function updateVRLocomotion(delta) {
  const session = renderer.xr.getSession();
  if (!session) return;

  for (const source of session.inputSources) {
    const gp = source.gamepad;
    if (!gp || gp.axes.length < 4) continue;
    const axisX = gp.axes[2] || 0;
    const axisY = gp.axes[3] || 0;

    if (source.handedness === 'left') {
      if (Math.abs(axisX) > 0.15 || Math.abs(axisY) > 0.15) {
        camera.getWorldDirection(vrForward);
        vrForward.y = 0;
        vrForward.normalize();
        vrRight.crossVectors(vrForward, THREE.Object3D.DEFAULT_UP).normalize();

        const speed = VELOCIDAD_CAMINAR * 1.4 * delta;
        const nextX = rig.position.x + (vrRight.x * axisX - vrForward.x * axisY) * speed;
        const nextZ = rig.position.z + (vrRight.z * axisX - vrForward.z * axisY) * speed;
        const ground = sampleGroundHeight(nextX, nextZ, rig.position.y);
        if (ground.walkable) {
          rig.position.set(nextX, ground.y, nextZ);
        }
      }
    } else if (source.handedness === 'right') {
      if (Math.abs(axisX) > 0.65 && snapTurnReady) {
        const dir = axisX > 0 ? -1 : 1;
        rig.rotation.y += dir * THREE.MathUtils.degToRad(30);
        snapTurnReady = false;
      } else if (Math.abs(axisX) < 0.25) {
        snapTurnReady = true;
      }
    }
  }
}

// ============================================================================
// 12. MOVIMIENTO PRIMERA PERSONA (WASD + SHIFT + COLISIÓN CON AGUA)
// ============================================================================
const fpForward = new THREE.Vector3();
const fpRight = new THREE.Vector3();

function updateFirstPersonMovement(delta) {
  if (navMode !== 'fp' || !fpControls.isLocked) return;

  const moveZ = (keys.w ? 1 : 0) - (keys.s ? 1 : 0);
  const moveX = (keys.d ? 1 : 0) - (keys.a ? 1 : 0);
  if (moveZ === 0 && moveX === 0) return;

  camera.getWorldDirection(fpForward);
  fpForward.y = 0;
  fpForward.normalize();
  fpRight.crossVectors(fpForward, THREE.Object3D.DEFAULT_UP).normalize();

  const speed = (keys.shift ? VELOCIDAD_CORRER : VELOCIDAD_CAMINAR) * delta;
  const nextX = camera.position.x + (fpForward.x * moveZ + fpRight.x * moveX) * speed;
  const nextZ = camera.position.z + (fpForward.z * moveZ + fpRight.z * moveX) * speed;
  const ground = sampleGroundHeight(nextX, nextZ, camera.position.y - alturaOjos);

  if (ground.walkable) {
    camera.position.set(nextX, ground.y + alturaOjos, nextZ);
  }
}

// ============================================================================
// 13. STATS (FPS) Y PANEL LIL-GUI
// ============================================================================
const stats = new Stats();
document.body.appendChild(stats.dom);

const gui = new GUI({ title: 'Puente de Van Gogh' });
guiProcesadoCtrl = gui
  .add(guiState, 'procesado')
  .name('Modo Procesado (P)')
  .onChange((val) => aplicarModoProcesado(val));
guiSunIntensityCtrl = gui.add(sun, 'intensity', 0, 5, 0.1).name('Intensidad Sol');
gui.add(sun.position, 'x', -30, 30, 0.5).name('Sol Posición X');
guiExposureCtrl = gui.add(renderer, 'toneMappingExposure', 0.2, 2.2, 0.05).name('Exposición');
gui
  .add(guiState, 'alturaOjos', 0.05, 0.5, 0.01)
  .name('Altura Persona')
  .onChange((val) => {
    alturaOjos = val;
    if (navMode === 'fp') {
      const ground = sampleGroundHeight(camera.position.x, camera.position.z, 0);
      camera.position.y = ground.y + alturaOjos;
    }
  });
gui.add(gridHelper, 'visible').name('Mostrar Rejilla');
gui.add(axesHelper, 'visible').name('Mostrar Ejes');

// ============================================================================
// 14. REDIMENSIONADO Y BUCLE PRINCIPAL COMPATIBLE CON WEBXR
// ============================================================================
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const clock = new THREE.Clock();

renderer.setAnimationLoop(() => {
  const delta = Math.min(clock.getDelta(), 0.1);
  stats.update();

  if (renderer.xr.isPresenting) {
    updateVRLocomotion(delta);
    updateVRTeleportArc();
  } else if (navMode === 'orbit') {
    orbitControls.update();
  } else if (navMode === 'fp') {
    updateFirstPersonMovement(delta);
  }

  renderer.render(scene, camera);
});
