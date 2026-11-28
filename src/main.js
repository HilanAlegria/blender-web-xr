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

// 1. PARÁMETROS DE NAVEGACIÓN Y CAMINATA
const VELOCIDAD_CAMINAR = 1.8;    // Metros por segundo (ajustado a escala de diorama de 6m)
const VELOCIDAD_CORRER = 3.5;
const ALTURA_OJOS = 0.45;         // Altura proporcional al modelo escalado a 6m
const GIRO_POR_PASO = 30;
const NOMBRE_MATERIAL_AGUA = 'M_Agua_Rio';

// 2. ESCENA Y NIEBLA
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x202030);
scene.fog = new THREE.Fog(0x202030, 15, 60);

// 3. CÁMARA Y JUGADOR (RIG DE USUARIO)
const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.05,
  1000
);

const jugador = new THREE.Group();
scene.add(jugador);

// 4. RENDERER CON SOPORTE WEBXR Y TONE MAPPING
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);
document.body.appendChild(VRButton.createButton(renderer));

// 5. ENTORNO DE ILUMINACIÓN PBR Y LUCES
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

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

// 7. CONTROLES (ÓRBITA Y PRIMERA PERSONA)
const orbita = new OrbitControls(camera, renderer.domElement);
orbita.enableDamping = true;
orbita.target.set(0, 1, 0);

const primeraPersona = new PointerLockControls(camera, document.body);

// 8. INTERFAZ HUD Y TOOLTIP EN PANTALLA
const hud = document.createElement('div');
hud.style.cssText = `
  position: fixed; bottom: 16px; left: 16px; z-index: 1000;
  background: rgba(15, 15, 25, 0.85); color: #fff;
  padding: 12px 16px; border-radius: 8px; font-family: sans-serif;
  font-size: 13px; max-width: 340px; border: 1px solid rgba(255,255,255,0.2);
`;
hud.innerHTML = `
  <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
    <strong id="modoTexto">Vista general (Órbita)</strong>
    <button id="botonModo" style="background:#3b82f6; color:#fff; border:none; padding:4px 10px; border-radius:4px; cursor:pointer; font-weight:bold;">
      Cambiar modo (C)
    </button>
  </div>
  <div id="ayuda" style="line-height:1.4; color:#cbd5e1;"></div>
`;
document.body.appendChild(hud);

const mira = document.createElement('div');
mira.style.cssText = `
  position: fixed; top: 50%; left: 50%; width: 8px; height: 8px;
  background: rgba(255, 255, 255, 0.85); border: 1px solid #000;
  border-radius: 50%; transform: translate(-50%, -50%);
  pointer-events: none; display: none; z-index: 1000;
`;
document.body.appendChild(mira);

const tooltip = document.createElement('div');
tooltip.style.cssText = `
  position: fixed; background: rgba(15, 15, 25, 0.85); color: #fff;
  padding: 6px 12px; border-radius: 6px; font-family: sans-serif;
  font-size: 13px; pointer-events: none; border: 1px solid rgba(255,255,255,0.2);
  display: none; z-index: 1000;
`;
document.body.appendChild(tooltip);

const textoModo = document.getElementById('modoTexto');
const ayuda = document.getElementById('ayuda');

// 9. VARIABLES DEL MODELO Y DETECCIÓN DE SUELO
let loadedModel = null;
const mallasEscena = [];
const rayoSuelo = new THREE.Raycaster();
const ABAJO = new THREE.Vector3(0, -1, 0);

const raycasterMouse = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function esGolpeCaminable(golpe) {
  if (!golpe || !golpe.object) return false;
  const obj = golpe.object;

  // Verificar si el nombre del objeto es agua
  if (obj.name.toLowerCase().includes('agua')) return false;

  // Verificar si la cara impactada usa el material del río (M_Agua_Rio)
  if (Array.isArray(obj.material) && golpe.face) {
    const mat = obj.material[golpe.face.materialIndex];
    if (mat && mat.name === NOMBRE_MATERIAL_AGUA) return false;
  } else if (obj.material && obj.material.name === NOMBRE_MATERIAL_AGUA) {
    return false;
  }

  return true;
}

function alturaSuelo(x, z) {
  if (mallasEscena.length === 0) return null;
  rayoSuelo.set(new THREE.Vector3(x, 50, z), ABAJO);
  rayoSuelo.far = 100;
  const golpes = rayoSuelo.intersectObjects(mallasEscena, false);
  if (golpes.length === 0) return null;

  const primerGolpe = golpes[0];
  if (!esGolpeCaminable(primerGolpe)) return null;
  return primerGolpe.point.y;
}

function colocarJugadorEnSueloSeguro() {
  // Buscar un punto caminable fuera del río empezando en un lateral del terreno
  const candidatos = [
    { x: -1.5, z: 1.5 },
    { x: 1.5, z: 1.5 },
    { x: -1.5, z: -1.5 },
    { x: 0, z: 0 }
  ];

  for (const pos of candidatos) {
    const y = alturaSuelo(pos.x, pos.z);
    if (y !== null) {
      jugador.position.set(pos.x, y, pos.z);
      jugador.rotation.y = Math.atan2(pos.x, pos.z);
      return;
    }
  }
  jugador.position.set(0, 0, 2);
}

function intentarMover(dx, dz) {
  const nx = jugador.position.x + dx;
  const nz = jugador.position.z + dz;
  const y = alturaSuelo(nx, nz);
  if (y === null) return false;
  jugador.position.set(nx, y, nz);
  return true;
}

// 10. MODOS DE CÁMARA (ÓRBITA, PRIMERA PERSONA, VR)
let modo = 'orbita';

function ponerModo(nuevo) {
  modo = nuevo;
  tooltip.style.display = 'none';

  if (modo === 'orbita') {
    primeraPersona.unlock();
    scene.add(camera);
    camera.position.set(0, 4, 7);
    camera.rotation.set(0, 0, 0);
    orbita.target.set(0, 0.8, 0);
    orbita.enabled = true;
    orbita.update();
    textoModo.textContent = 'Vista general (Órbita)';
    ayuda.innerHTML = 'Arrastra para girar, rueda para zoom.<br><b>C</b> caminar en primera persona · Clic en objetos para cambiar color.';
    mira.style.display = 'none';
  } else if (modo === 'primera') {
    orbita.enabled = false;
    jugador.add(camera);
    camera.position.set(0, ALTURA_OJOS, 0);
    camera.rotation.set(0, 0, 0);
    textoModo.textContent = 'Primera persona';
    ayuda.innerHTML = 'Haz clic en la escena para mirar con el ratón (<b>Esc</b> soltar).<br><b>WASD</b> caminar · <b>Shift</b> correr · <b>T</b> teletransporte · <b>C</b> volver a órbita.';
    mira.style.display = 'block';
  } else if (modo === 'vr') {
    orbita.enabled = false;
    primeraPersona.unlock();
    jugador.add(camera);
    camera.position.set(0, 0, 0);
    camera.rotation.set(0, 0, 0);
    textoModo.textContent = 'Modo VR';
    ayuda.innerHTML = 'Joystick izq.: caminar · Joystick der.: girar · Gatillo: teletransporte.';
    mira.style.display = 'none';
  }
}
ponerModo('orbita');

let modoAntesDeVR = 'orbita';
renderer.xr.addEventListener('sessionstart', () => {
  modoAntesDeVR = modo;
  ponerModo('vr');
});
renderer.xr.addEventListener('sessionend', () => {
  ponerModo(modoAntesDeVR);
});

function cambiarModo() {
  if (modo === 'vr') return;
  ponerModo(modo === 'orbita' ? 'primera' : 'orbita');
}
document.getElementById('botonModo').addEventListener('click', (e) => {
  e.stopPropagation();
  cambiarModo();
});

renderer.domElement.addEventListener('click', () => {
  if (modo === 'primera') primeraPersona.lock();
});

// 11. TECLADO (WASD) Y TELETRANSPORTE CON T
const teclas = {};
window.addEventListener('keydown', (e) => {
  teclas[e.code] = true;
  if (e.code === 'KeyC') cambiarModo();
  if (e.code === 'KeyV' && modo !== 'vr') ponerModo('orbita');
  if (e.code === 'KeyT' && modo === 'primera') teletransporteMirada();
});
window.addEventListener('keyup', (e) => {
  teclas[e.code] = false;
});

const adelante = new THREE.Vector3();
const derecha = new THREE.Vector3();

function moverConTeclado(dt) {
  let f = 0;
  let s = 0;
  if (teclas.KeyW || teclas.ArrowUp) f += 1;
  if (teclas.KeyS || teclas.ArrowDown) f -= 1;
  if (teclas.KeyD || teclas.ArrowRight) s += 1;
  if (teclas.KeyA || teclas.ArrowLeft) s -= 1;
  if (!f && !s) return;

  const vel = (teclas.ShiftLeft || teclas.ShiftRight) ? VELOCIDAD_CORRER : VELOCIDAD_CAMINAR;
  camera.getWorldDirection(adelante);
  adelante.y = 0;
  adelante.normalize();
  derecha.crossVectors(adelante, THREE.Object3D.DEFAULT_UP).normalize();

  const largo = Math.hypot(f, s);
  const dx = ((adelante.x * f + derecha.x * s) / largo) * vel * dt;
  const dz = ((adelante.z * f + derecha.z * s) / largo) * vel * dt;

  if (!intentarMover(dx, dz)) {
    intentarMover(dx, 0) || intentarMover(0, dz);
  }
}

function teletransporteMirada() {
  if (mallasEscena.length === 0) return;
  rayoSuelo.setFromCamera(new THREE.Vector2(0, 0), camera);
  rayoSuelo.far = 100;
  const golpe = rayoSuelo.intersectObjects(mallasEscena, false)[0];
  if (golpe && esGolpeCaminable(golpe)) {
    jugador.position.copy(golpe.point);
  }
}

// 12. MANDOS VR: ARCO DE TELETRANSPORTE Y JOYSTICKS
const fabricaModelos = new XRControllerModelFactory();
const controlesVR = [];

const PUNTOS_ARCO = 40;
const arcoGeo = new THREE.BufferGeometry();
arcoGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PUNTOS_ARCO * 3), 3));
const arcoMat = new THREE.LineBasicMaterial({ color: 0x55ff88 });
const arco = new THREE.Line(arcoGeo, arcoMat);
arco.frustumCulled = false;
arco.visible = false;
scene.add(arco);

const marcador = new THREE.Mesh(
  new THREE.RingGeometry(0.12, 0.18, 32).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x55ff88, side: THREE.DoubleSide })
);
marcador.visible = false;
scene.add(marcador);

for (let i = 0; i < 2; i++) {
  const control = renderer.xr.getController(i);
  control.userData.apuntando = false;

  control.addEventListener('selectstart', () => {
    control.userData.apuntando = true;
  });

  control.addEventListener('selectend', () => {
    control.userData.apuntando = false;
    if (control.userData.destino) teletransportarA(control.userData.destino);
    control.userData.destino = null;
  });

  jugador.add(control);

  const agarre = renderer.xr.getControllerGrip(i);
  agarre.add(fabricaModelos.createControllerModel(agarre));
  jugador.add(agarre);

  controlesVR.push(control);
}

const origen = new THREE.Vector3();
const velocidad = new THREE.Vector3();
const giroControl = new THREE.Quaternion();
const p0 = new THREE.Vector3();
const p1 = new THREE.Vector3();
const segmento = new THREE.Vector3();
const GRAVEDAD = new THREE.Vector3(0, -9.8, 0);

function actualizarArco(control) {
  control.getWorldPosition(origen);
  control.getWorldQuaternion(giroControl);
  velocidad.set(0, 0, -1).applyQuaternion(giroControl).multiplyScalar(6);

  const pos = arcoGeo.attributes.position;
  let destino = null;
  let valido = false;

  p0.copy(origen);
  for (let i = 0; i < PUNTOS_ARCO; i++) {
    if (destino) {
      pos.setXYZ(i, destino.x, destino.y, destino.z);
      continue;
    }
    const t = i * 0.04;
    p1.copy(origen).addScaledVector(velocidad, t).addScaledVector(GRAVEDAD, 0.5 * t * t);

    if (i > 0 && mallasEscena.length > 0) {
      segmento.subVectors(p1, p0);
      const largo = segmento.length();
      rayoSuelo.set(p0, segmento.normalize());
      rayoSuelo.far = largo;
      const golpe = rayoSuelo.intersectObjects(mallasEscena, false)[0];
      if (golpe) {
        destino = golpe.point.clone();
        valido = esGolpeCaminable(golpe);
        p1.copy(destino);
      }
    }
    pos.setXYZ(i, p1.x, p1.y, p1.z);
    p0.copy(p1);
  }
  pos.needsUpdate = true;

  const color = valido ? 0x55ff88 : 0xff5555;
  arcoMat.color.setHex(color);
  marcador.material.color.setHex(color);
  arco.visible = true;
  marcador.visible = !!destino;
  if (destino) marcador.position.set(destino.x, destino.y + 0.01, destino.z);
  control.userData.destino = valido ? destino : null;
}

const cabeza = new THREE.Vector3();
function teletransportarA(destino) {
  renderer.xr.getCamera().getWorldPosition(cabeza);
  jugador.position.x += destino.x - cabeza.x;
  jugador.position.z += destino.z - cabeza.z;
  jugador.position.y = destino.y;
}

let puedeGirar = true;
function moverConJoysticks(dt) {
  const sesion = renderer.xr.getSession();
  if (!sesion) return;

  for (const fuente of sesion.inputSources) {
    const gp = fuente.gamepad;
    if (!gp || gp.axes.length < 4) continue;
    const ejeX = gp.axes[2];
    const ejeY = gp.axes[3];

    if (fuente.handedness === 'left') {
      if (Math.abs(ejeX) < 0.15 && Math.abs(ejeY) < 0.15) continue;
      renderer.xr.getCamera().getWorldDirection(adelante);
      adelante.y = 0;
      adelante.normalize();
      derecha.crossVectors(adelante, THREE.Object3D.DEFAULT_UP).normalize();

      const dx = (adelante.x * -ejeY + derecha.x * ejeX) * VELOCIDAD_CAMINAR * dt;
      const dz = (adelante.z * -ejeY + derecha.z * ejeX) * VELOCIDAD_CAMINAR * dt;
      if (!intentarMover(dx, dz)) {
        intentarMover(dx, 0) || intentarMover(0, dz);
      }
    }

    if (fuente.handedness === 'right') {
      if (Math.abs(ejeX) > 0.7 && puedeGirar) {
        girarJugador(-Math.sign(ejeX) * THREE.MathUtils.degToRad(GIRO_POR_PASO));
        puedeGirar = false;
      } else if (Math.abs(ejeX) < 0.3) {
        puedeGirar = true;
      }
    }
  }
}

function girarJugador(angulo) {
  renderer.xr.getCamera().getWorldPosition(cabeza);
  jugador.position.sub(cabeza);
  jugador.position.applyAxisAngle(THREE.Object3D.DEFAULT_UP, angulo);
  jugador.position.add(cabeza);
  jugador.rotation.y += angulo;
}

// 13. CARGAR EL MODELO GLTF
const gltfLoader = new GLTFLoader();
const rutaModelo = '/models/Puente_de_van_gogh_copia.glb';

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
    model.updateMatrixWorld(true);
    loadedModel = model;

    // Registrar mallas para colisión de suelo y agua
    mallasEscena.length = 0;
    model.traverse((obj) => {
      if (obj.isMesh) mallasEscena.push(obj);
    });

    colocarJugadorEnSueloSeguro();
    orbita.update();
  },
  undefined,
  (error) => {
    console.error('Error al cargar el archivo GLTF:', error);
  }
);

// 14. INTERACCIÓN EN MODO ÓRBITA: HOVER (NOMBRE) Y CLIC (COLOR)
function aplicarColorAleatorio(mesh) {
  if (mesh && mesh.material) {
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((m) => m.clone());
      mesh.material.forEach((m) => m.color.setHex(Math.random() * 0xffffff));
    } else {
      mesh.material = mesh.material.clone();
      mesh.material.color.setHex(Math.random() * 0xffffff);
    }
  }
}

window.addEventListener('pointermove', (e) => {
  if (modo !== 'orbita' || e.target.closest('.lil-gui')) {
    tooltip.style.display = 'none';
    return;
  }

  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycasterMouse.setFromCamera(pointer, camera);

  if (loadedModel) {
    const hits = raycasterMouse.intersectObject(loadedModel, true);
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
  if (modo !== 'orbita' || e.target.closest('.lil-gui') || e.target.closest('button')) return;

  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycasterMouse.setFromCamera(pointer, camera);

  if (loadedModel) {
    const hits = raycasterMouse.intersectObject(loadedModel, true);
    if (hits.length > 0) {
      aplicarColorAleatorio(hits[0].object);
    }
  }
});

// 15. DEPURACIÓN Y PANEL DE CONTROL
const stats = new Stats();
document.body.appendChild(stats.dom);

const gui = new GUI({ title: 'Controles de Escena' });
gui.add(sun, 'intensity', 0, 5, 0.1).name('Intensidad Sol');
gui.add(sun.position, 'x', -50, 50, 1).name('Sol Posición X');
gui.add(renderer, 'toneMappingExposure', 0.1, 2.5, 0.05).name('Exposición');
gui.add(gridHelper, 'visible').name('Mostrar Rejilla');
gui.add(axesHelper, 'visible').name('Mostrar Ejes');

// 16. REDIMENSIONAR VENTANA
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// 17. BUCLE DE ANIMACIÓN COMPATIBLE CON XR
const reloj = new THREE.Clock();

function animate() {
  const dt = Math.min(reloj.getDelta(), 0.1);
  stats.update();

  if (modo === 'orbita') {
    orbita.update();
  } else if (modo === 'primera') {
    moverConTeclado(dt);
  } else if (modo === 'vr') {
    moverConJoysticks(dt);
    const apuntando = controlesVR.find((c) => c.userData.apuntando);
    if (apuntando) {
      actualizarArco(apuntando);
    } else {
      arco.visible = false;
      marcador.visible = false;
    }
  }

  renderer.render(scene, camera);
}
renderer.setAnimationLoop(animate);