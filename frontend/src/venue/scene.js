import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export function createVenue(container, labelsLayer, onSelect, config) {
    const VISUAL_HEATER_POSITIONS = [
      new THREE.Vector3(-6.95, 0, -5.4978571429),
      new THREE.Vector3(6.95, 0, -5.4978571429),
    ];
    const HEATER_POSITIONS = (config.heaters ?? []).map(
      (h, index) => VISUAL_HEATER_POSITIONS[index] ?? new THREE.Vector3(h.x, 0, h.z),
    );
    const entranceConfig = config.entrances?.[0] ?? { id: 'E01', label: 'Open Lawn Entrance', x: 0, z: 11.2 };
    const ENTRANCE_POS = new THREE.Vector3(entranceConfig.x, 0, entranceConfig.z);

    let CONSTRAINTS = (config.constraints ?? []).map((rule) => ({
      id: rule.id,
      title: rule.label,
      meta: rule.meta,
      hard: rule.strength === 'hard',
      enabled: true,
      tables: [...(rule.tableIds ?? [])],
      pairArc: rule.pairArc ?? null,
    }));

    const state = {
      tables: (config.tables ?? []).map((table) => ({
        ...table,
        parties: (table.parties ?? []).map((party) => ({ ...party, wc: party.wheelchair_count ?? party.wc ?? 0 })),
      })),
      mode: 'active',
      planVersion: config.planVersion ?? 1,
      chaosCap: config.chaosCap ?? null,
      selectedTableId: config.selectedTableId ?? config.tables?.[0]?.id ?? null,
      hoveredTableId: null,
      activeConstraintId: null,
      hoveredConstraintId: null,
      focusedDiffTables: null,
      candidate: null,
      showHalos: true,
      labelMode: 'minimal',
      activeCameraPreset: 'glasshouse',
      lightingMood: 'morning',
    };

    function createLawnTextures() {
      const size = 512;
      const albedoCanvas = document.createElement('canvas');
      albedoCanvas.width = albedoCanvas.height = size;
      const actx = albedoCanvas.getContext('2d');
      const bumpCanvas = document.createElement('canvas');
      bumpCanvas.width = bumpCanvas.height = size;
      const bctx = bumpCanvas.getContext('2d');
      actx.fillStyle = '#f7f8f4';
      actx.fillRect(0, 0, size, size);
      bctx.fillStyle = '#808080';
      bctx.fillRect(0, 0, size, size);
      for (let y = 0; y < size; y += 32) {
        actx.fillStyle = (y / 32) % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(96,102,96,0.022)';
        actx.fillRect(0, y, size, 32);
      }
      let seed = 1947;
      const rnd = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      for (let i = 0; i < 9200; i++) {
        const x = rnd() * size;
        const y = rnd() * size;
        const len = 2 + rnd() * 5;
        const lean = (rnd() - 0.5) * 2.4;
        const light = rnd() > 0.52;
        actx.strokeStyle = light
          ? `rgba(255,255,255,${(0.08 + rnd() * 0.14).toFixed(3)})`
          : `rgba(92,98,92,${(0.055 + rnd() * 0.1).toFixed(3)})`;
        actx.lineWidth = 0.7 + rnd() * 0.8;
        actx.beginPath();
        actx.moveTo(x, y);
        actx.lineTo(x + lean, y - len);
        actx.stroke();
        const shade = Math.floor(108 + rnd() * 54);
        bctx.strokeStyle = `rgba(${shade},${shade},${shade},${(0.2 + rnd() * 0.28).toFixed(3)})`;
        bctx.lineWidth = 0.8 + rnd() * 1.2;
        bctx.beginPath();
        bctx.moveTo(x, y);
        bctx.lineTo(x + lean, y - len);
        bctx.stroke();
      }
      for (let i = 0; i < 2400; i++) {
        const x = rnd() * size;
        const y = rnd() * size;
        const shade = Math.floor(96 + rnd() * 108);
        bctx.fillStyle = `rgba(${shade},${shade},${shade},0.22)`;
        bctx.fillRect(x, y, 1 + rnd() * 1.6, 1 + rnd() * 1.6);
      }
      const map = new THREE.CanvasTexture(albedoCanvas);
      map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.repeat.set(58, 50);
      map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      const bumpMap = new THREE.CanvasTexture(bumpCanvas);
      bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
      bumpMap.repeat.set(58, 50);
      bumpMap.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
      return { map, bumpMap };
    }

    function createContactSkirtTexture(edge) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext('2d');
      const gradient =
        edge === 'top' ? ctx.createLinearGradient(0, 0, 0, 64)
          : edge === 'bottom' ? ctx.createLinearGradient(0, 64, 0, 0)
            : edge === 'left' ? ctx.createLinearGradient(0, 0, 64, 0)
              : ctx.createLinearGradient(64, 0, 0, 0);
      gradient.addColorStop(0, 'rgba(43,37,32,0.26)');
      gradient.addColorStop(0.42, 'rgba(43,37,32,0.10)');
      gradient.addColorStop(1, 'rgba(43,37,32,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 64, 64);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    }

    function createFlagstoneTexture() {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 768;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, 256, 768);
      let seed = 731;
      const rnd = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      const tones = ['#cdbca4', '#c8b69c', '#d2c2aa', '#c2ae94', '#cfbea5'];
      const rows = 10;
      const margin = 16;
      const gap = 2.4;
      const rowH = (768 - margin * 2) / rows;
      for (let row = 0; row < rows; row++) {
        const top = margin + row * rowH + gap / 2;
        const height = rowH - gap;
        const split = 0.4 + rnd() * 0.2;
        const x0 = margin;
        const x1 = margin + (256 - margin * 2) * split;
        const x2 = 256 - margin;
        const widths = row % 2 === 0
          ? [[x0, x1 - gap / 2], [x1 + gap / 2, x2]]
          : [[x0, x1 + gap * 0.8], [x1 + gap * 1.8, x2]];
        widths.forEach(([left, right]) => {
          ctx.fillStyle = tones[Math.floor(rnd() * tones.length)];
          ctx.fillRect(left, top, Math.max(0, right - left), height);
          ctx.strokeStyle = 'rgba(82,68,52,0.3)';
          ctx.lineWidth = 1.6;
          ctx.strokeRect(left + 0.8, top + 0.8, Math.max(0, right - left - 1.6), height - 1.6);
        });
      }
      ctx.globalCompositeOperation = 'source-atop';
      for (let i = 0; i < 1400; i++) {
        const x = rnd() * 256;
        const y = rnd() * 768;
        const light = rnd() > 0.5;
        ctx.fillStyle = light ? 'rgba(255,250,240,0.08)' : 'rgba(88,72,54,0.07)';
        ctx.fillRect(x, y, 1 + rnd() * 2.2, 1 + rnd() * 2.2);
      }
      ctx.globalCompositeOperation = 'source-over';
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
      return texture;
    }

    const scene = new THREE.Scene();
    const bgMorning = new THREE.Color(0xEAE2D6);
    const bgDusk = new THREE.Color(0x2E2622);
    scene.background = bgMorning.clone();
    // Fog sits far behind the pavilion and only dissolves the outer lawn horizon.
    scene.fog = new THREE.Fog(0xEAE2D6, 150, 230);

    const camera = new THREE.PerspectiveCamera(36, container.clientWidth / container.clientHeight, 0.1, 160);
    camera.position.set(17.85, 22.03, 27.06);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.94;
    container.appendChild(renderer.domElement);

    let disposed = false;
    let contextLost = false;
    const handleContextLost = (event) => {
      event.preventDefault();
      if (disposed || contextLost) return;
      contextLost = true;
      config.onFailure?.('WebGL context was lost');
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost, false);

    // Museum-grade reflections via PMREMGenerator + RoomEnvironment
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnvironment = new RoomEnvironment();
    const envTex = pmremGenerator.fromScene(roomEnvironment, 0.04).texture;
    roomEnvironment.dispose();
    scene.environment = envTex;
    scene.environmentIntensity = 0.40;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.zoomToCursor = true; controls.zoomSpeed = 0.7;
    controls.enablePan = true; controls.screenSpacePanning = true;
    controls.rotateSpeed = 0.65; controls.panSpeed = 0.85;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI / 2 - 0.10;
    controls.minPolarAngle = 0.015;
    controls.minDistance = 11;
    controls.maxDistance = 120;
    controls.target.set(0, 0.5, 0.6);

    const GLASSHOUSE_TARGET = new THREE.Vector3(0, 0.5, 0.6);
    const GLASSHOUSE_OFFSET = new THREE.Vector3(17.85, 21.53, 26.46);
    const CAMERA_PRESETS = {
      glasshouse: { pos: GLASSHOUSE_TARGET.clone().add(GLASSHOUSE_OFFSET), target: GLASSHOUSE_TARGET.clone() },
      aisle:      { pos: new THREE.Vector3(2.4, 5.4, 15.6),    target: new THREE.Vector3(0, 1.0, -4.8) },
      top:        { pos: new THREE.Vector3(0, 78.0, 2.1),     target: new THREE.Vector3(0, 0, 0.5) },
      mandap:     { pos: new THREE.Vector3(1.8, 2.15, 1.0),    target: new THREE.Vector3(0, 1.0, -10.2) },
    };
    let cameraLerp = null;
    let cameraModified = false;
    controls.addEventListener('start', () => { cameraLerp = null; cameraModified = true; });

    function goToCamera(presetKey) {
      const p = CAMERA_PRESETS[presetKey];
      if (!p) return;
      state.activeCameraPreset = presetKey;
      cameraModified = false;
      cameraLerp = { targetPos: p.pos.clone(), targetLook: p.target.clone() };
    }

    function resetCamera(presetKey) {
      const requested = presetKey && CAMERA_PRESETS[presetKey] ? presetKey : state.activeCameraPreset;
      goToCamera(CAMERA_PRESETS[requested] ? requested : 'glasshouse');
    }

    function focusCameraOnTables(ids) {
      const wanted = new Set((ids ?? []).filter(Boolean));
      const tables = state.tables.filter((table) => wanted.has(table.id));
      if (!tables.length) return false;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const table of tables) {
        minX = Math.min(minX, table.x); maxX = Math.max(maxX, table.x);
        minZ = Math.min(minZ, table.z); maxZ = Math.max(maxZ, table.z);
      }
      const spread = Math.max(maxX - minX, maxZ - minZ);
      const distance = Math.min(30, Math.max(13.2, 10.6 + spread * 0.82));
      const target = new THREE.Vector3((minX + maxX) / 2, 0.85, (minZ + maxZ) / 2);
      const direction = new THREE.Vector3(0.54, 0.84, 0.78).normalize();
      cameraLerp = {
        targetPos: target.clone().addScaledVector(direction, distance),
        targetLook: target,
      };
      cameraModified = true;
      return true;
    }

    function zoomCamera(factor) {
      if (!Number.isFinite(factor) || factor <= 0) return;
      const basePos = cameraLerp ? cameraLerp.targetPos : camera.position;
      const baseTarget = cameraLerp ? cameraLerp.targetLook : controls.target;
      const offset = basePos.clone().sub(baseTarget);
      if (offset.lengthSq() < 1e-6) return;
      const distance = THREE.MathUtils.clamp(
        offset.length() * factor,
        controls.minDistance,
        controls.maxDistance,
      );
      cameraLerp = {
        targetPos: baseTarget.clone().add(offset.setLength(distance)),
        targetLook: baseTarget.clone(),
      };
      cameraModified = true;
    }

    // Core Lights (Smoothly interpolated between Daylight & Golden Dusk)
    const hemiLight = new THREE.HemisphereLight(0xFFF7EC, 0xD8C9B6, 0.78);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xFFF3DF, 1.32);
    sunLight.position.set(16, 30, 14);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    sunLight.shadow.camera.near = 5;
    sunLight.shadow.camera.far = 70;
    const sd = 24;
    sunLight.shadow.camera.left = -sd;
    sunLight.shadow.camera.right = sd;
    sunLight.shadow.camera.top = sd;
    sunLight.shadow.camera.bottom = -sd;
    sunLight.shadow.bias = -0.0004; sunLight.shadow.normalBias = 0.025;
    scene.add(sunLight);

    const fillLight = new THREE.DirectionalLight(0xE9DCCB, 0.24);
    fillLight.position.set(-18, 14, -12);
    scene.add(fillLight);

    // Dusk key is warm, shadowless, and fades in only as the daylight sun fades out.
    const duskKeyLight = new THREE.DirectionalLight(0xFFE2BE, 0);
    duskKeyLight.position.set(-10, 15, 14);
    duskKeyLight.castShadow = false;
    scene.add(duskKeyLight);

    // Golden Mandap canopy hero light; zero shadow cost and warmer only at Dusk.
    const stageWarmLight = new THREE.PointLight(0xFFB96E, 1.6, 26, 1.5);
    stageWarmLight.position.set(0, 4.85, -7.3);
    stageWarmLight.castShadow = false;
    scene.add(stageWarmLight);

    const wallWashLights = [];
    [-14.1, 14.1].forEach((wx) => {
      const wash = new THREE.PointLight(0xFF9E4F, 0, 10, 2.0);
      wash.position.set(wx, 1.65, -10.55);
      wash.castShadow = false;
      scene.add(wash);
      wallWashLights.push(wash);
    });

    // =========================================================================
    // 4. CLASSIC ARCHITECTURAL PAVILION & ROYAL RUNNER AISLE
    // =========================================================================
    const pavilionGroup = new THREE.Group();
    scene.add(pavilionGroup);

    const matTravertine = new THREE.MeshStandardMaterial({ color: 0xCCBBA3, roughness: 0.62, metalness: 0.05 });
    const matArrivalStep = new THREE.MeshStandardMaterial({ color: 0xCBB9A0, roughness: 0.86, metalness: 0.01 });
    const matMarbleStage = new THREE.MeshStandardMaterial({ color: 0xF8F2E8, roughness: 0.35, metalness: 0.06 });
    const matPlinthSide = new THREE.MeshStandardMaterial({ color: 0xD0BDA7, roughness: 0.78, metalness: 0.03 });
    const matWallCream = new THREE.MeshStandardMaterial({ color: 0xF0E5D6, roughness: 0.62, metalness: 0.03 });
    const matBrass = new THREE.MeshStandardMaterial({ color: 0xC99A4E, roughness: 0.26, metalness: 0.82 });
    const matGlass = new THREE.MeshPhysicalMaterial({
      color: 0xFFFFFF, transparent: true, opacity: 0.22, roughness: 0.1, metalness: 0.05,
    });

    const floorW = 32.5;
    const floorD = 23.6;
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(floorW, 0.75, floorD), matPlinthSide);
    plinth.position.set(0, -0.38, 0.5);
    plinth.receiveShadow = true;
    pavilionGroup.add(plinth);

    const floorTop = new THREE.Mesh(new THREE.BoxGeometry(floorW - 0.5, 0.08, floorD - 0.5), matTravertine);
    floorTop.position.set(0, 0.0, 0.5);
    floorTop.receiveShadow = true;
    pavilionGroup.add(floorTop);

    // Winter lawn with a procedural neutral albedo + grayscale bump, tinted by mood.
    const lawnTextures = createLawnTextures();
    const lawnMap = lawnTextures.map;
    const lawnBump = lawnTextures.bumpMap;
    const matLawn = new THREE.MeshStandardMaterial({
      color: 0x7B8E69,
      map: lawnMap,
      bumpMap: lawnBump,
      bumpScale: 0.18,
      roughness: 0.96,
      metalness: 0.0,
    });
    const lawn = new THREE.Mesh(new THREE.PlaneGeometry(420, 360), matLawn);
    lawn.rotation.x = -Math.PI / 2;
    lawn.position.set(0, -0.785, 0.5);
    lawn.receiveShadow = true;
    lawn.castShadow = false;
    pavilionGroup.add(lawn);

    // Three sandstone arrival steps lead from the flagstone path up to the pavilion deck.
    for (let i = 0; i < 3; i++) {
      const top = -0.02 - i * 0.18;
      const bottom = -0.78;
      const height = top - bottom;
      const step = new THREE.Mesh(
        new THREE.BoxGeometry(4.8 + i * 0.32, height, 0.5),
        matArrivalStep
      );
      step.position.set(ENTRANCE_POS.x, bottom + height / 2, 12.55 + i * 0.43);
      step.castShadow = false;
      step.receiveShadow = true;
      pavilionGroup.add(step);
    }

    // Flat sandstone flagstone path with faint joints, laid into the lawn.
    const flagstoneTexture = createFlagstoneTexture();
    flagstoneTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const matFlagstone = new THREE.MeshStandardMaterial({
      color: 0xFFFFFF,
      map: flagstoneTexture,
      transparent: true,
      alphaTest: 0.06,
      depthWrite: false,
      roughness: 0.9,
      metalness: 0.0,
    });
    const flagstonePath = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 8.2), matFlagstone);
    flagstonePath.rotation.x = -Math.PI / 2;
    flagstonePath.position.set(ENTRANCE_POS.x, -0.767, 17.65);
    flagstonePath.castShadow = false;
    flagstonePath.receiveShadow = true;
    pavilionGroup.add(flagstonePath);

    // Gentle studio contact shadow beneath the floating pavilion slab.
    const baseShadowTex = createRadialTexture(
      'rgba(43,37,32,0.22)',
      'rgba(43,37,32,0.08)',
      'rgba(43,37,32,0)'
    );
    const baseShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(floorW + 9, floorD + 9),
      new THREE.MeshBasicMaterial({ map: baseShadowTex, transparent: true, depthWrite: false })
    );
    baseShadow.rotation.x = -Math.PI / 2;
    baseShadow.position.set(0, -0.777, 0.5);
    pavilionGroup.add(baseShadow);

    // Soft baked contact-shadow skirt tucked under all four plinth edges.
    const skirtTextures = {
      top: createContactSkirtTexture('top'),
      bottom: createContactSkirtTexture('bottom'),
      left: createContactSkirtTexture('left'),
      right: createContactSkirtTexture('right'),
    };
    const skirtDepth = 2.8;
    const skirtMat = (map) => new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
    const frontSkirt = new THREE.Mesh(new THREE.PlaneGeometry(floorW - 0.4, skirtDepth), skirtMat(skirtTextures.top));
    frontSkirt.rotation.x = -Math.PI / 2;
    frontSkirt.position.set(0, -0.772, 13.45);
    pavilionGroup.add(frontSkirt);
    const rearSkirt = new THREE.Mesh(new THREE.PlaneGeometry(floorW - 0.4, skirtDepth), skirtMat(skirtTextures.bottom));
    rearSkirt.rotation.x = -Math.PI / 2;
    rearSkirt.position.set(0, -0.772, -12.45);
    pavilionGroup.add(rearSkirt);
    const leftSkirt = new THREE.Mesh(new THREE.PlaneGeometry(skirtDepth, floorD - 0.4), skirtMat(skirtTextures.right));
    leftSkirt.rotation.x = -Math.PI / 2;
    leftSkirt.position.set(-17.45, -0.772, 0.5);
    pavilionGroup.add(leftSkirt);
    const rightSkirt = new THREE.Mesh(new THREE.PlaneGeometry(skirtDepth, floorD - 0.4), skirtMat(skirtTextures.left));
    rightSkirt.rotation.x = -Math.PI / 2;
    rightSkirt.position.set(17.45, -0.772, 0.5);
    pavilionGroup.add(rightSkirt);

    // Brass inlaid floor border trim
    const borderMat = new THREE.MeshStandardMaterial({ color: 0xC99A4E, roughness: 0.3, metalness: 0.75 });
    const b1 = new THREE.Mesh(new THREE.BoxGeometry(floorW - 1.4, 0.02, 0.07), borderMat);
    b1.position.set(0, 0.045, -10.4);
    pavilionGroup.add(b1);
    const b2 = b1.clone(); b2.position.z = 11.4; pavilionGroup.add(b2);
    const b3 = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.02, floorD - 1.4), borderMat);
    b3.position.set(-15.5, 0.045, 0.5); pavilionGroup.add(b3);
    const b4 = b3.clone(); b4.position.x = 15.5; pavilionGroup.add(b4);

    // Central Woven Ivory-and-Terracotta Royal Runner Aisle leading to Mandap
    const RUNNER_WIDTH = 2.4;
    const RUNNER_LENGTH = 16.5;
    const RUNNER_TRIM_X = RUNNER_WIDTH / 2 - 0.115;
    const runnerIvory = new THREE.Mesh(
      new THREE.BoxGeometry(RUNNER_WIDTH, 0.025, RUNNER_LENGTH),
      new THREE.MeshStandardMaterial({ color: 0xFAF3E8, roughness: 0.88 })
    );
    runnerIvory.position.set(0, 0.05, 2.6);
    runnerIvory.receiveShadow = true;
    pavilionGroup.add(runnerIvory);

    const runnerTrimMat = new THREE.MeshStandardMaterial({ color: 0xCF633C, roughness: 0.75 });
    [-RUNNER_TRIM_X, RUNNER_TRIM_X].forEach((rx) => {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.03, RUNNER_LENGTH), runnerTrimMat);
      strip.position.set(rx, 0.052, 2.6);
      pavilionGroup.add(strip);
    });

    // Cutaway Glasshouse Conservatory Walls with Fluted Pilasters
    function addWall(x, y, z, w, h, d, isGlass = false) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), isGlass ? matGlass : matWallCream);
      m.position.set(x, y, z);
      if (!isGlass) { m.castShadow = true; m.receiveShadow = true; }
      pavilionGroup.add(m);
    }

    // Back Conservatory Wall
    addWall(0, 0.55, -11.1, floorW - 0.5, 1.1, 0.36);
    addWall(0, 2.45, -11.1, floorW - 1.2, 2.7, 0.08, true);
    addWall(0, 3.85, -11.1, floorW - 0.5, 0.22, 0.42);
    for (let x = -15.6; x <= 15.6; x += 3.9) {
      addWall(x, 1.95, -11.1, 0.28, 3.9, 0.42);
    }

    // Left Cutaway Wall
    addWall(-16.05, 0.55, 0.5, 0.36, 1.1, floorD - 0.5);
    addWall(-16.05, 1.75, 0.5, 0.08, 1.3, floorD - 1.2, true);
    for (let z = -10.8; z <= 11.4; z += 4.4) {
      addWall(-16.05, 1.25, z, 0.32, 2.5, 0.32);
    }

    // Right Cutaway Wall (with Open Lawn Entrance Gap at bottom-right)
    addWall(16.05, 0.55, -2.0, 0.36, 1.1, 18.0);
    addWall(16.05, 1.75, -2.0, 0.08, 1.3, 17.4, true);
    for (let z = -10.8; z <= 6.8; z += 4.4) {
      addWall(16.05, 1.25, z, 0.32, 2.5, 0.32);
    }

    // Perimeter-framed roof arches: two slender front/back ribs tied by a ridge and side purlins.
    // The central canopy stays clear so Candidate swap arcs read without obstruction.
    const TRUSS_Z = [-10.25, 10.45];
    const matRoof = new THREE.MeshStandardMaterial({ color: 0xBFA476, roughness: 0.42, metalness: 0.55 });
    const ROOF_SPRING = 2.5, ROOF_APEX = 6.2, ROOF_HALF_SPAN = 16.05, PURLIN_X = 14.6;
    const roofY = (x) => ROOF_SPRING + (ROOF_APEX - ROOF_SPRING) * Math.sqrt(Math.max(0, 1 - (x / ROOF_HALF_SPAN) ** 2));
    TRUSS_Z.forEach((tz) => {
      [-ROOF_HALF_SPAN, ROOF_HALF_SPAN].forEach((sx) => {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.32, ROOF_SPRING, 0.32), matWallCream);
        leg.position.set(sx, ROOF_SPRING / 2, tz);
        leg.castShadow = false;
        leg.receiveShadow = true;
        pavilionGroup.add(leg);
      });
      const pts = [];
      for (let i = 0; i <= 64; i++) {
        const a = Math.PI * (i / 64);
        const x = Math.cos(a) * ROOF_HALF_SPAN;
        pts.push(new THREE.Vector3(x, roofY(x), tz));
      }
      const archCurve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      const arch = new THREE.Mesh(new THREE.TubeGeometry(archCurve, 128, 0.055, 10, false), matRoof);
      arch.castShadow = false;
      pavilionGroup.add(arch);
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.26, 16), matBrass);
      collar.position.set(0, ROOF_APEX, tz); pavilionGroup.add(collar);
      [-ROOF_HALF_SPAN, ROOF_HALF_SPAN].forEach((sx) => {
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.1, 0.44), matBrass);
        cap.position.set(sx, ROOF_SPRING + 0.02, tz); pavilionGroup.add(cap);
        const shoe = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 0.2, 12), matBrass);
        shoe.position.set(sx, ROOF_SPRING + 0.14, tz); shoe.castShadow = false; pavilionGroup.add(shoe);
      });
    });
    const roofLength = TRUSS_Z[TRUSS_Z.length - 1] - TRUSS_Z[0] + 0.9, roofMidZ = (TRUSS_Z[0] + TRUSS_Z[TRUSS_Z.length - 1]) / 2;
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, roofLength), matRoof);
    ridge.position.set(0, ROOF_APEX, roofMidZ); pavilionGroup.add(ridge);
    [-PURLIN_X, PURLIN_X].forEach((px) => {
      const purlin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, roofLength), matRoof);
      purlin.position.set(px, roofY(px), roofMidZ); pavilionGroup.add(purlin);
    });

    // Smooth sheer ivory canopy sheet stretched over the roof ribs; no shadow or depth blocking.
    const matRoofSheer = new THREE.MeshStandardMaterial({
      color: 0xFAF3E8,
      transparent: true,
      opacity: 0.08,
      roughness: 0.9,
      metalness: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const sheetCols = 36;
    const sheetRows = 8;
    const sheetPositions = [];
    const sheetUvs = [];
    const sheetIndices = [];
    for (let row = 0; row <= sheetRows; row++) {
      const tz = THREE.MathUtils.lerp(TRUSS_Z[0], TRUSS_Z[1], row / sheetRows);
      for (let col = 0; col <= sheetCols; col++) {
        const sx = THREE.MathUtils.lerp(-ROOF_HALF_SPAN, ROOF_HALF_SPAN, col / sheetCols);
        sheetPositions.push(sx, roofY(sx) + 0.045, tz);
        sheetUvs.push(col / sheetCols, row / sheetRows);
        if (col < sheetCols && row < sheetRows) {
          const a = row * (sheetCols + 1) + col;
          const b = a + 1;
          const c = a + sheetCols + 1;
          const d = c + 1;
          sheetIndices.push(a, c, b, b, c, d);
        }
      }
    }
    const sheetGeo = new THREE.BufferGeometry();
    sheetGeo.setAttribute('position', new THREE.Float32BufferAttribute(sheetPositions, 3));
    sheetGeo.setAttribute('uv', new THREE.Float32BufferAttribute(sheetUvs, 2));
    sheetGeo.setIndex(sheetIndices);
    sheetGeo.computeVertexNormals();
    const roofSheer = new THREE.Mesh(sheetGeo, matRoofSheer);
    roofSheer.castShadow = false;
    pavilionGroup.add(roofSheer);

    // Low-opacity canopy seams keep the pavilion roof legible from above without solid fill.
    const matRoofSeam = new THREE.LineBasicMaterial({
      color: 0x8F7250,
      transparent: true,
      opacity: 0.10,
      depthWrite: false,
    });
    const roofSeamPoints = [];
    const seamRows = [0.2, 0.4, 0.6, 0.8].map((f) => THREE.MathUtils.lerp(TRUSS_Z[0], TRUSS_Z[1], f));
    seamRows.forEach((z) => {
      for (let i = 0; i < 40; i++) {
        const x0 = THREE.MathUtils.lerp(-ROOF_HALF_SPAN, ROOF_HALF_SPAN, i / 40);
        const x1 = THREE.MathUtils.lerp(-ROOF_HALF_SPAN, ROOF_HALF_SPAN, (i + 1) / 40);
        roofSeamPoints.push(new THREE.Vector3(x0, roofY(x0) + 0.075, z));
        roofSeamPoints.push(new THREE.Vector3(x1, roofY(x1) + 0.075, z));
      }
    });
    [-11.2, -5.6, 5.6, 11.2].forEach((x) => {
      const y = roofY(x) + 0.075;
      roofSeamPoints.push(new THREE.Vector3(x, y, TRUSS_Z[0]), new THREE.Vector3(x, y, TRUSS_Z[1]));
    });
    const roofSeams = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(roofSeamPoints),
      matRoofSeam,
    );
    roofSeams.renderOrder = 2;
    pavilionGroup.add(roofSeams);

    // Mandap canopy trim and seam grid stay visible at low opacity, even from Top View.
    const matMandapSeam = new THREE.MeshBasicMaterial({
      color: 0x9A7A52,
      transparent: true,
      opacity: 0.10,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mandapSeams = new THREE.Group();
    mandapSeams.position.set(0, 4.101, -8.5);
    [-2.64, -1.32, 0, 1.32, 2.64].forEach((x) => {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.012, 2.86), matMandapSeam);
      strip.position.set(x, 0, 0);
      strip.castShadow = false;
      mandapSeams.add(strip);
    });
    [-0.72, 0, 0.72].forEach((z) => {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(8.72, 0.012, 0.024), matMandapSeam);
      strip.position.set(0, 0, z);
      strip.castShadow = false;
      mandapSeams.add(strip);
    });
    [[-4.36, 0, 0.04, 3.0], [4.36, 0, 0.04, 3.0], [0, 1.46, 8.72, 0.04], [0, -1.46, 8.72, 0.04]].forEach(([x, z, w, d]) => {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(w, 0.014, d), matMandapSeam);
      strip.position.set(x, 0.002, z);
      strip.castShadow = false;
      mandapSeams.add(strip);
    });
    pavilionGroup.add(mandapSeams);

    // Warm fairy-light strands swagged between three high ceiling stations; Dusk only.
    const stringLights = new THREE.Group();
    scene.add(stringLights);
    const stringWireMat = new THREE.LineBasicMaterial({ color: 0x8B7355, transparent: true, opacity: 0 });
    const stringBulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 0.86, 0.3), transparent: true, opacity: 0 });
    const BULBS_PER_STRAND = 13;
    const strands = [];
    const STRING_Z = [-10.0, -0.1, 10.25];
    for (let bay = 0; bay < STRING_Z.length - 1; bay++) {
      const z0 = STRING_Z[bay], z1 = STRING_Z[bay + 1], y = roofY(PURLIN_X) - 0.08;
      strands.push([new THREE.Vector3(-PURLIN_X, y, z0), new THREE.Vector3(PURLIN_X, y, z1)]);
      strands.push([new THREE.Vector3(PURLIN_X, y, z0), new THREE.Vector3(-PURLIN_X, y, z1)]);
    }
    const stringBulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.066, 10, 8), stringBulbMat, strands.length * BULBS_PER_STRAND);
    const bulbMatrix = new THREE.Matrix4();
    strands.forEach(([a, b], si) => {
      const swag = (t) => { const v = a.clone().lerp(b, t); v.y -= (si % 2 ? 0.7 : 0.55) * 4 * t * (1 - t); return v; };
      const wire = [];
      for (let i = 0; i <= 32; i++) wire.push(swag(i / 32));
      stringLights.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(wire), stringWireMat));
      for (let i = 0; i < BULBS_PER_STRAND; i++) {
        const v = swag((i + 1) / (BULBS_PER_STRAND + 1)); v.y -= 0.07;
        stringBulbs.setMatrixAt(si * BULBS_PER_STRAND + i, bulbMatrix.makeTranslation(v.x, v.y, v.z));
      }
    });
    stringLights.add(stringBulbs);
    let warmupFrames = 2;

    // 3 Miniature Brass-and-Crystal Chandeliers suspended from the ridge above the central aisle
    const chandelierLights = [];
    const matCrystal = new THREE.MeshPhysicalMaterial({
      color: 0xFFF7E8, emissive: 0xFFCE78, emissiveIntensity: 0.45,
      roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.9,
    });
    // Slender chandeliers hang over the aisle; the cutaway stays open to the sky.
    const CHANDELIER_Z = [-6.0, -0.4, 5.2];

    CHANDELIER_Z.forEach((cz) => {
      const cg = new THREE.Group();
      cg.position.set(0, 4.9, cz);
      pavilionGroup.add(cg);

      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.3, 8), matBrass);
      rod.position.y = 0.65;
      cg.add(rod);

      const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.03, 10, 24), matBrass);
      ring1.rotation.x = Math.PI / 2;
      cg.add(ring1);

      const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.025, 10, 20), matBrass);
      ring2.rotation.x = Math.PI / 2;
      ring2.position.y = -0.25;
      cg.add(ring2);

      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const drop = new THREE.Mesh(new THREE.OctahedronGeometry(0.08, 0), matCrystal);
        drop.position.set(Math.cos(a) * 0.55, -0.1, Math.sin(a) * 0.55);
        cg.add(drop);
      }

      const pt = new THREE.PointLight(0xFFD596, 1.0, 12, 1.8);
      pt.position.set(0, 4.5, cz);
      pt.castShadow = false;
      scene.add(pt);
      chandelierLights.push(pt);
    });

    // =========================================================================
    // 5. LIVELY, CLASSIC MANDAP STAGE DIORAMA
    // =========================================================================
    const mandapGroup = new THREE.Group();
    mandapGroup.position.set(0, 0.04, -8.5);
    pavilionGroup.add(mandapGroup);

    // 2-Tier Cream Marble Stage + Centered Broad Steps
    const stage1 = new THREE.Mesh(new THREE.BoxGeometry(11.4, 0.34, 4.2), matMarbleStage);
    stage1.position.y = 0.17;
    stage1.castShadow = true; stage1.receiveShadow = true;
    mandapGroup.add(stage1);

    const stage2 = new THREE.Mesh(new THREE.BoxGeometry(9.8, 0.30, 3.5), matMarbleStage);
    stage2.position.y = 0.49;
    stage2.castShadow = true; stage2.receiveShadow = true;
    mandapGroup.add(stage2);

    // Broad Front Steps
    const stepFront = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.18, 0.9), matMarbleStage);
    stepFront.position.set(0, 0.09, 2.45);
    stepFront.receiveShadow = true;
    mandapGroup.add(stepFront);

    // Brass Stage Trim
    const stageTrim = new THREE.Mesh(new THREE.BoxGeometry(9.88, 0.05, 0.08), matBrass);
    stageTrim.position.set(0, 0.62, 1.75);
    mandapGroup.add(stageTrim);

    // 4 Carved Champagne-Brass Pillars + Curved Silk Drapery & Marigold/Rose Torans
    const pillarGeo = new THREE.CylinderGeometry(0.11, 0.14, 3.35, 16);
    [[-4.1, -1.25], [4.1, -1.25], [-4.1, 1.25], [4.1, 1.25]].forEach(([px, pz]) => {
      const p = new THREE.Mesh(pillarGeo, matBrass);
      p.position.set(px, 2.3, pz);
      p.castShadow = true;
      mandapGroup.add(p);
    });

    const matCanopy = new THREE.MeshStandardMaterial({ color: 0xFAF2E8, roughness: 0.78 });
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.22, 3.0), matCanopy);
    canopy.position.set(0, 3.95, 0);
    canopy.castShadow = true;
    mandapGroup.add(canopy);

    // Floral Toran Garlands (Marigold + Blush Rose clusters along front cornice)
    const matMarigold = new THREE.MeshStandardMaterial({ color: 0xE89B3C, roughness: 0.65 });
    const matBlushRose = new THREE.MeshStandardMaterial({ color: 0xE2A699, roughness: 0.7 });
    const toranGeo = new THREE.SphereGeometry(0.14, 10, 8);
    for (let tx = -4.1; tx <= 4.1; tx += 0.34) {
      const sag = Math.abs(Math.sin((tx / 4.1) * Math.PI * 1.5)) * 0.24;
      const flower = new THREE.Mesh(toranGeo, (Math.round(tx * 3) % 2 === 0) ? matMarigold : matBlushRose);
      flower.position.set(tx, 3.74 - sag, 1.48);
      mandapGroup.add(flower);
    }

    // Twinkling Warm-White Fairy-Light Curtain behind the Mandap (InstancedMesh)
    const curtainCols = 22;
    const curtainRows = 6;
    const curtainTotal = curtainCols * curtainRows;
    const fairyGeo = new THREE.SphereGeometry(0.048, 6, 6);
    const fairyMat = new THREE.MeshBasicMaterial({ color: 0xFFE5AD });
    const fairyCurtain = new THREE.InstancedMesh(fairyGeo, fairyMat, curtainTotal);
    const dummy = new THREE.Object3D();
    const fairyPhases = [];
    let fi = 0;
    for (let cx = 0; cx < curtainCols; cx++) {
      for (let cy = 0; cy < curtainRows; cy++) {
        dummy.position.set(-4.4 + cx * 0.42, 0.95 + cy * 0.48, -1.65);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        fairyCurtain.setMatrixAt(fi, dummy.matrix);
        fairyPhases.push(Math.random() * Math.PI * 2);
        fi++;
      }
    }
    mandapGroup.add(fairyCurtain);

    // Ornate Champagne-Velvet Royal Loveseat + Bolsters + Side Ottomans
    const matVelvet = new THREE.MeshStandardMaterial({ color: 0xF2E2CC, roughness: 0.72 });
    const sofaBase = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.38, 0.95), matVelvet);
    sofaBase.position.set(0, 0.83, -0.35);
    sofaBase.castShadow = true;
    mandapGroup.add(sofaBase);

    const sofaBack = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.85, 0.22), matVelvet);
    sofaBack.position.set(0, 1.28, -0.78);
    sofaBack.castShadow = true;
    mandapGroup.add(sofaBack);

    const sofaCrest = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.04, 8, 20, Math.PI), matBrass);
    sofaCrest.position.set(0, 1.65, -0.75);
    mandapGroup.add(sofaCrest);

    // Flanking Ottomans & Brass Floor Candelabras
    [-2.1, 2.1].forEach((ox) => {
      const ott = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.34, 16), matVelvet);
      ott.position.set(ox, 0.81, 0.15);
      ott.castShadow = true;
      mandapGroup.add(ott);

      const cand = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.14, 1.25, 12), matBrass);
      cand.position.set(ox * 1.45, 1.26, -0.55);
      mandapGroup.add(cand);
      const flame = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), new THREE.MeshBasicMaterial({ color: 0xFFCC70 }));
      flame.position.set(ox * 1.45, 1.94, -0.55);
      mandapGroup.add(flame);
    });

    // Brass Urlis flanking the Mandap Steps (Water + Floating Marigolds + Flickering Diyas)
    const diyaFlames = [];
    [-2.25, 2.25].forEach((ux) => {
      const ug = new THREE.Group();
      ug.position.set(ux, 0.04, 2.35);
      mandapGroup.add(ug);

      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.28, 0.24, 20), matBrass);
      bowl.position.y = 0.12;
      bowl.castShadow = true;
      ug.add(bowl);

      const water = new THREE.Mesh(
        new THREE.CircleGeometry(0.41, 20),
        new THREE.MeshStandardMaterial({ color: 0x8A7968, roughness: 0.12, metalness: 0.35 })
      );
      water.rotation.x = -Math.PI / 2;
      water.position.y = 0.245;
      ug.add(water);

      for (let m = 0; m < 5; m++) {
        const a = (m / 5) * Math.PI * 2;
        const fl = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), matMarigold);
        fl.position.set(Math.cos(a) * 0.24, 0.26, Math.sin(a) * 0.24);
        ug.add(fl);
      }

      const dFlame = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.14, 8), new THREE.MeshBasicMaterial({ color: 0xFFBA52 }));
      dFlame.position.set(0, 0.32, 0);
      ug.add(dFlame);
      diyaFlames.push(dFlame);
    });

    // Four slender brass urli pedestals flanking the Mandap dais, with warm Dusk lights.
    const urliPedestalLights = [];
    const urliPedestalFlames = [];
    const urliFlameMat = new THREE.MeshBasicMaterial({ color: 0xFFCB78 });
    [[-5.15, 0.86], [5.15, 0.86], [-5.15, -0.86], [5.15, -0.86]].forEach(([ux, uz], index) => {
      const pg = new THREE.Group();
      pg.position.set(ux, 0.34, uz);
      mandapGroup.add(pg);

      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.11, 0.5, 12), matBrass);
      stem.position.y = 0.25; stem.castShadow = false; pg.add(stem);

      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.11, 0.12, 16), matBrass);
      bowl.position.y = 0.55; bowl.castShadow = false; pg.add(bowl);

      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.2, 8), urliFlameMat);
      flame.position.y = 0.73; pg.add(flame);
      urliPedestalFlames.push(flame);

      const light = new THREE.PointLight(0xFFC77A, 0, 4.8, 1.9);
      light.position.set(ux, 1.12, uz);
      light.castShadow = false;
      mandapGroup.add(light);
      urliPedestalLights.push(light);
    });

    // Stylized Architectural Porcelain-and-Terracotta Figures (Bride, Groom, 2 Relatives, Musician)
    function createStylizedFigure(bodyColor, accentColor, seated = false) {
      const fg = new THREE.Group();
      const matBody = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.45, metalness: 0.08 });
      const matAccent = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.35, metalness: 0.55 });
      const matHead = new THREE.MeshStandardMaterial({ color: 0xF3E6D8, roughness: 0.4 });

      const torsoH = seated ? 0.52 : 0.78;
      const torso = new THREE.Mesh(new THREE.ConeGeometry(seated ? 0.22 : 0.19, torsoH, 14), matBody);
      torso.position.y = torsoH / 2;
      torso.castShadow = true;
      fg.add(torso);

      const stole = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.032, 8, 16), matAccent);
      stole.rotation.x = Math.PI / 2.3;
      stole.position.y = torsoH * 0.78;
      fg.add(stole);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 12), matHead);
      head.position.y = torsoH + 0.11;
      head.castShadow = true;
      fg.add(head);

      return fg;
    }

    const brideFig = createStylizedFigure(0xCF633C, 0xC99A4E, true);
    brideFig.position.set(-0.48, 0.96, -0.30);
    mandapGroup.add(brideFig);

    const groomFig = createStylizedFigure(0xFAF4EA, 0xC99A4E, true);
    groomFig.position.set(0.48, 0.96, -0.30);
    mandapGroup.add(groomFig);

    // 2 Greeting Relatives near stage front
    const rel1 = createStylizedFigure(0xD99B72, 0xC99A4E, false);
    rel1.position.set(-2.9, 0.64, 0.95);
    mandapGroup.add(rel1);

    const rel2 = createStylizedFigure(0xC2846B, 0xFAF2E8, false);
    rel2.position.set(-2.35, 0.64, 1.15);
    mandapGroup.add(rel2);

    // Miniature Acoustic Shehnai/Musician Corner on right stage wing
    const musician = createStylizedFigure(0xE8C89B, 0xCF633C, true);
    musician.position.set(3.55, 0.64, 0.65);
    mandapGroup.add(musician);
    const shehnai = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.05, 0.36, 8), matBrass);
    shehnai.rotation.z = Math.PI / 3;
    shehnai.position.set(3.32, 1.12, 0.65);
    mandapGroup.add(shehnai);

    // =========================================================================
    // 6. THERMAL MICRO-CLIMATE (PATIO HEATERS + LAWN ENTRANCE + BOKEH)
    // =========================================================================
    const thermalHalosGroup = new THREE.Group();
    pavilionGroup.add(thermalHalosGroup);

    function createRadialTexture(innerRgba, midRgba, outerRgba) {
      const c = document.createElement('canvas');
      c.width = 256; c.height = 256;
      const ctx = c.getContext('2d');
      const g = ctx.createRadialGradient(128, 128, 6, 128, 128, 126);
      g.addColorStop(0, innerRgba);
      g.addColorStop(0.55, midRgba);
      g.addColorStop(1, outerRgba);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 256, 256);
      return new THREE.CanvasTexture(c);
    }

    function createDraughtFanTexture() {
      const w = 256, h = 512;
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      const image = ctx.createImageData(w, h);
      const data = image.data;
      for (let y = 0; y < h; y++) {
        const t = 1 - y / (h - 1); // 0 at threshold near the steps, 1 fanning inward
        const halfWidth = 0.22 + 0.70 * Math.pow(t, 0.85);
        const fadeIn = Math.min(1, t / 0.08);
        const fadeOut = Math.pow(Math.max(0, 1 - t), 1.35);
        for (let x = 0; x < w; x++) {
          const u = (x / (w - 1) - 0.5) * 2;
          const edge = Math.max(0, 1 - Math.abs(u) / halfWidth);
          const softEdge = edge * edge * (3 - 2 * edge);
          const alpha = Math.min(0.68, fadeIn * fadeOut * softEdge * 0.76);
          const core = Math.pow(edge, 4) * fadeOut * 0.14;
          const i = (y * w + x) * 4;
          data[i] = Math.round(174 + core * 52);
          data[i + 1] = Math.round(222 + core * 28);
          data[i + 2] = Math.round(249 + core * 6);
          data[i + 3] = Math.round(Math.min(1, alpha + core) * 255);
        }
      }
      ctx.putImageData(image, 0, 0);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    }
    const draughtFanTex = createDraughtFanTexture();

    const warmHaloTex = createRadialTexture(
      'rgba(245, 158, 62, 0.76)', 'rgba(220, 108, 40, 0.40)', 'rgba(214, 97, 42, 0.0)'
    );

    const heaterPoolTex = createRadialTexture(
      'rgba(255, 194, 80, 0.96)', 'rgba(244, 148, 48, 0.74)', 'rgba(232, 118, 32, 0.0)'
    );
    const heaterLights = [];
    const heaterHaloMaterials = [];
    const heaterPoolMaterials = [];
    HEATER_POSITIONS.forEach((hPos) => {
      const hg = new THREE.Group();
      hg.position.copy(hPos);
      pavilionGroup.add(hg);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.46, 16), matBrass);
      base.position.y = 0.24; base.castShadow = true; hg.add(base);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.25, 12), matBrass);
      pole.position.y = 1.5; pole.castShadow = true; hg.add(pole);

      const core = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.18, 0.42, 16),
        new THREE.MeshBasicMaterial({ color: 0xFFAE52 })
      );
      core.position.y = 2.7; hg.add(core);

      const dome = new THREE.Mesh(new THREE.ConeGeometry(0.7, 0.24, 22), matBrass);
      dome.position.y = 3.04; dome.castShadow = true; hg.add(dome);

      const pt = new THREE.PointLight(0xFFA84C, 4.6, 16, 1.6);
      pt.position.set(hPos.x, 2.75, hPos.z);
      pt.castShadow = false;
      scene.add(pt);
      heaterLights.push(pt);

      const discMat = new THREE.MeshBasicMaterial({ map: warmHaloTex, transparent: true, opacity: 0.92, depthWrite: false });
      heaterHaloMaterials.push(discMat);
      const disc = new THREE.Mesh(new THREE.PlaneGeometry(15.8, 15.8), discMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(hPos.x + (hPos.x < 0 ? 1.8 : -1.8), 0.055, hPos.z + (hPos.z < 0 ? 1.6 : -1.2));
      thermalHalosGroup.add(disc);

      // Soft amber pool on the floor directly beneath the heater
      const poolMat = new THREE.MeshBasicMaterial({ map: heaterPoolTex, transparent: true, opacity: 1, depthWrite: false });
      heaterPoolMaterials.push(poolMat);
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(9.2, 9.2), poolMat);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(hPos.x, 0.062, hPos.z);
      thermalHalosGroup.add(pool);
    });

    // Low sandstone-and-brass threshold bollards flank the entrance steps.
    const thresholdSlab = new THREE.Mesh(new THREE.BoxGeometry(2.64, 0.07, 0.34), matArrivalStep);
    thresholdSlab.position.set(ENTRANCE_POS.x, 0.075, ENTRANCE_POS.z + 0.56);
    thresholdSlab.castShadow = false;
    thresholdSlab.receiveShadow = true;
    pavilionGroup.add(thresholdSlab);
    [-1.38, 1.38].forEach((offset) => {
      const bg = new THREE.Group();
      bg.position.set(ENTRANCE_POS.x + offset, 0.04, ENTRANCE_POS.z + 0.62);
      pavilionGroup.add(bg);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 0.48, 14), matArrivalStep);
      base.position.y = 0.24; base.castShadow = false; base.receiveShadow = true; bg.add(base);
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.045, 16), matBrass);
      collar.position.y = 0.50; collar.castShadow = false; bg.add(collar);
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.078, 12, 10), matBrass);
      finial.position.y = 0.60; finial.castShadow = false; bg.add(finial);
    });

    // Feathered directional frost-blue fan pulling gently inward from the front steps.
    const draughtFanMat = new THREE.MeshBasicMaterial({
      map: draughtFanTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const draughtFan = new THREE.Mesh(new THREE.PlaneGeometry(7.4, 10.4), draughtFanMat);
    draughtFan.rotation.x = -Math.PI / 2;
    draughtFan.position.set(ENTRANCE_POS.x, 0.066, ENTRANCE_POS.z + 0.6 - 5.2);
    draughtFan.renderOrder = 1;
    thermalHalosGroup.add(draughtFan);

    const breezeRibbons = [];
    for (let i = 0; i < 3; i++) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(ENTRANCE_POS.x + (i - 1) * 0.65, 0.45 + i * 0.26, ENTRANCE_POS.z + 0.2),
        new THREE.Vector3(ENTRANCE_POS.x + (i - 1) * 0.4, 0.55 + i * 0.22, ENTRANCE_POS.z - 1.1),
        new THREE.Vector3(ENTRANCE_POS.x + (i - 1) * 0.22, 0.36 + i * 0.16, ENTRANCE_POS.z - 2.7),
        new THREE.Vector3(ENTRANCE_POS.x + (i - 1) * 0.12, 0.24 + i * 0.12, ENTRANCE_POS.z - 4.3),
      ]);
      const ribbon = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 28, 0.038, 8, false),
        new THREE.MeshBasicMaterial({ color: 0x96D6FA, transparent: true, opacity: 0.34 })
      );
      thermalHalosGroup.add(ribbon);
      breezeRibbons.push(ribbon);
    }

    // Floating Golden Warm Bokeh Dust Motes above Mandap
    const moteCount = 55;
    const motePos = new Float32Array(moteCount * 3);
    const moteSeeds = [];
    for (let i = 0; i < moteCount; i++) {
      motePos[i * 3]     = (Math.random() - 0.5) * 14;
      motePos[i * 3 + 1] = 1.2 + Math.random() * 3.8;
      motePos[i * 3 + 2] = -9.5 + Math.random() * 5.0;
      moteSeeds.push(Math.random() * Math.PI * 2);
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    const goldenMotes = new THREE.Points(
      moteGeo,
      new THREE.PointsMaterial({ color: 0xFFD98E, size: 0.14, transparent: true, opacity: 0.62 })
    );
    pavilionGroup.add(goldenMotes);

    // =========================================================================
    // 7. 40 SCULPTED 3D BANQUET TABLES + INSTANCED TEA-LIGHT CANDLES
    // =========================================================================
    const tablesGroup = new THREE.Group();
    pavilionGroup.add(tablesGroup);

    const tableMeshes = new Map();
    const pickableMeshes = [];

    const matLinenBase = new THREE.MeshStandardMaterial({ color: 0xFBF7F0, roughness: 0.76, metalness: 0.02 });
    const matChairOcc = new THREE.MeshStandardMaterial({ color: 0xDFCCB6, roughness: 0.68 });
    const matChairEmpty = new THREE.MeshStandardMaterial({ color: 0xEFE7DB, transparent: true, opacity: 0.42, roughness: 0.82 });
    const matSatinDisc = new THREE.MeshStandardMaterial({ color: 0xE7CFA4, roughness: 0.35, metalness: 0.35 });

    // Frost's Chiavari-style brass frames, scaled to the existing banquet layout.
    const at = (geometry, x, y, z) => { geometry.translate(x, y, z); return geometry; };
    const frameParts = [];
    for (const x of [-0.19, 0.19]) {
      frameParts.push(at(new THREE.CylinderGeometry(0.02, 0.016, 0.45, 8), x, 0.225, -0.19));
      frameParts.push(at(new THREE.CylinderGeometry(0.02, 0.016, 1, 8), x, 0.5, 0.2));
    }
    frameParts.push(at(new THREE.BoxGeometry(0.44, 0.03, 0.44), 0, 0.44, 0));
    frameParts.push(at(new THREE.BoxGeometry(0.44, 0.045, 0.035), 0, 1, 0.2));
    frameParts.push(at(new THREE.BoxGeometry(0.4, 0.025, 0.025), 0, 0.6, 0.2));
    for (const x of [-0.1, 0, 0.1]) frameParts.push(at(new THREE.CylinderGeometry(0.01, 0.01, 0.4, 6), x, 0.8, 0.2));
    const chairFrameGeo = mergeGeometries(frameParts.map(g => g.toNonIndexed()));
    const chairSeatGeo = mergeGeometries([
      at(new THREE.CylinderGeometry(0.24, 0.24, 0.07, 20), 0, 0.49, 0).toNonIndexed(),
      at(new THREE.BoxGeometry(0.36, 0.3, 0.05), 0, 0.82, 0.17).toNonIndexed(),
    ]);
    frameParts.forEach(g => g.dispose());
    const plateGeo = new THREE.CylinderGeometry(0.115, 0.09, 0.018, 16);
    const plateMat = new THREE.MeshStandardMaterial({ color: 0xF7F5F0, roughness: 0.25, metalness: 0.1 });
    const vaseGeo = new THREE.CylinderGeometry(0.045, 0.07, 0.3, 10);
    const bloomGeo = new THREE.IcosahedronGeometry(0.085, 1);
    const bloomMats = [0xFFF9EE, 0xEDD7CC, 0xE4BC91].map(color => new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
    const tableContactTex = createRadialTexture(
      'rgba(54, 38, 23, 0.58)', 'rgba(54, 38, 23, 0.32)', 'rgba(54, 38, 23, 0.0)'
    );
    const tableContactMat = new THREE.MeshBasicMaterial({
      map: tableContactTex,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    const tableContactGeo = new THREE.PlaneGeometry(3.5, 3.5);

    const teaLightGeo = new THREE.SphereGeometry(0.05, 8, 8);
    const teaLightMat = new THREE.MeshBasicMaterial({ color: 0xFFD17A });
    const teaLightsInstanced = new THREE.InstancedMesh(teaLightGeo, teaLightMat, state.tables.length);
    pavilionGroup.add(teaLightsInstanced);

    state.tables.forEach((t, index) => {
      const root = new THREE.Group();
      root.position.set(t.x, 0.04, t.z);
      tablesGroup.add(root);
      const g = new THREE.Group();
      const clusterScale = 0.89;
      g.scale.setScalar(clusterScale);
      root.add(g);

      const radius = t.capacity === 12 ? 0.86 : (t.capacity === 10 ? 0.78 : 0.70);

      const contact = new THREE.Mesh(tableContactGeo, tableContactMat);
      contact.rotation.x = -Math.PI / 2;
      contact.position.y = 0.004;
      contact.renderOrder = 0;
      root.add(contact);

      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.06, 20), matBrass);
      foot.position.y = 0.03; g.add(foot);
      const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.66, 12), matBrass);
      pedestal.position.y = 0.39; g.add(pedestal);

      // Pleated cream tablecloth
      const clothGeo = new THREE.CylinderGeometry(radius, radius * 1.06, 0.62, 64, 4);
      const positions = clothGeo.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        const x = positions.getX(i), z = positions.getZ(i);
        const ripple = 1 + 0.012 * Math.cos(Math.atan2(z, x) * 32);
        positions.setXYZ(i, x * ripple, positions.getY(i), z * ripple);
      }
      clothGeo.computeVertexNormals();
      const cloth = new THREE.Mesh(clothGeo, matLinenBase.clone());
      cloth.position.y = 0.44;
      cloth.castShadow = true; cloth.receiveShadow = true;
      cloth.userData.tableId = t.id;
      g.add(cloth);
      pickableMeshes.push(cloth);

      // Champagne-gold satin centerpiece runner disc
      const runner = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.44, radius * 0.44, 0.015, 24), matSatinDisc);
      runner.position.y = 0.765;
      g.add(runner);

      // Miniature marigold centerpiece
      const vase = new THREE.Mesh(vaseGeo, matBrass);
      vase.position.y = 0.9; g.add(vase);
      for (let j = 0; j < 9; j++) {
        const a = j * 2.4;
        const floral = new THREE.Mesh(bloomGeo, bloomMats[j % 3]);
        floral.position.set(Math.cos(a) * 0.14, 1.08 + (j % 3) * 0.04, Math.sin(a) * 0.14);
        g.add(floral);
      }

      // Metallic rim ring
      const rimMat = new THREE.MeshStandardMaterial({ color: 0xD8C7AF, roughness: 0.34, metalness: 0.55 });
      const rim = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.01, 0.028, 10, 32), rimMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.y = 0.76;
      g.add(rim);

      // Floor status ring: accessible blue when relevant, otherwise reserved for constraint highlighting.
      const haloRingMat = new THREE.MeshBasicMaterial({
        color: t.accessible ? 0x3E8FB8 : 0xCF633C,
        transparent: true,
        opacity: t.accessible ? 0.42 : 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const haloRadius = (radius + 0.58) * clusterScale;
      const haloRing = new THREE.Mesh(
        new THREE.RingGeometry(haloRadius - 0.07, haloRadius, 44),
        haloRingMat,
      );
      haloRing.rotation.x = -Math.PI / 2;
      haloRing.position.y = 0.018;
      root.add(haloRing);
      if (t.accessible) haloRing.userData.accessible = true;

      // Unmistakable terracotta + gold selection halo directly beneath the active table.
      const selectionHalo = new THREE.Group();
      selectionHalo.position.y = 0.022;
      selectionHalo.visible = false;
      const selRadius = (radius + 0.80) * clusterScale;
      const selMat = new THREE.MeshBasicMaterial({
        color: 0xE0703C,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      const selRing = new THREE.Mesh(
        new THREE.RingGeometry(selRadius - 0.105, selRadius, 56),
        selMat,
      );
      selRing.rotation.x = -Math.PI / 2;
      selectionHalo.add(selRing);
      const selGoldMat = new THREE.MeshBasicMaterial({
        color: 0xF2C57A,
        transparent: true,
        opacity: 0.68,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      const selGold = new THREE.Mesh(
        new THREE.RingGeometry(selRadius + 0.025, selRadius + 0.06, 56),
        selGoldMat,
      );
      selGold.rotation.x = -Math.PI / 2;
      selectionHalo.add(selGold);
      selectionHalo.userData.baseScale = 1;
      root.add(selectionHalo);

      // Sculpted Banquet Chairs
      const chairDist = radius + 0.34;
      for (let i = 0; i < t.capacity; i++) {
        if (t.accessible && i === 0) continue; // Wheelchair clearance gap
        const angle = (i / t.capacity) * Math.PI * 2;
        const cg = new THREE.Group();
        cg.position.set(Math.cos(angle) * chairDist, 0, Math.sin(angle) * chairDist);
        cg.rotation.y = -angle + Math.PI / 2;
        cg.scale.setScalar(0.9);

        const cMat = i < t.seated ? matChairOcc : matChairEmpty;
        const seat = new THREE.Mesh(chairSeatGeo, cMat); seat.userData.seatIndex = i;
        seat.castShadow = true; cg.add(seat);
        const frameMesh = new THREE.Mesh(chairFrameGeo, matBrass);
        cg.add(frameMesh);
        g.add(cg);
        const plate = new THREE.Mesh(plateGeo, plateMat);
        plate.position.set(Math.cos(angle) * radius * 0.77, 0.773, Math.sin(angle) * radius * 0.77);
        g.add(plate);
      }

      // Position instanced tea-light candle
      dummy.position.set(t.x + 0.25 * clusterScale, 0.04 + 0.85 * clusterScale, t.z + 0.12 * clusterScale);
      dummy.scale.setScalar(clusterScale);
      dummy.updateMatrix();
      teaLightsInstanced.setMatrixAt(index, dummy.matrix);

      tableMeshes.set(t.id, {
        group: g,
        root,
        cloth,
        rim,
        haloRing,
        selectionHalo,
        baseY: 0.04,
        index,
      });
    });

    // =========================================================================
    // 8. 3D GLOWING SWAP ARCS & CONSTRAINT HIGHLIGHTING
    // =========================================================================
    const arcsGroup = new THREE.Group();
    pavilionGroup.add(arcsGroup);
    let animatedArcOrbs = [];
    let lastArcsKey = '';

    function clearArcs() {
      [...arcsGroup.children].forEach((child) => {
        child.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
        arcsGroup.remove(child);
      });
      animatedArcOrbs = [];
    }

    function buildArc(fromId, toId, colorHex, height = 3.2, isPair = false) {
      const t1 = state.tables.find((t) => t.id === fromId);
      const t2 = state.tables.find((t) => t.id === toId);
      if (!t1 || !t2) return;

      const start = new THREE.Vector3(t1.x, 1.05, t1.z);
      const end = new THREE.Vector3(t2.x, 1.05, t2.z);
      const mid = start.clone().add(end).multiplyScalar(0.5);
      mid.y += height;

      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      if (!isPair) {
        const halo = new THREE.Mesh(
          new THREE.TubeGeometry(curve, 44, 0.27, 8, false),
          new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.20, depthWrite: false })
        );
        arcsGroup.add(halo);
      }
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 44, isPair ? 0.045 : 0.095, 10, false),
        new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: isPair ? 0.65 : 0.96 })
      );
      arcsGroup.add(tube);

      const orbCount = isPair ? 1 : 2;
      for (let i = 0; i < orbCount; i++) {
        const orb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 12), new THREE.MeshBasicMaterial({ color: 0xFFF9EE }));
        const halo = new THREE.Mesh(
          new THREE.SphereGeometry(0.25, 12, 12),
          new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.45 })
        );
        orb.add(halo);
        arcsGroup.add(orb);
        animatedArcOrbs.push({ mesh: orb, curve, t: i / orbCount, speed: isPair ? 0.26 : 0.42 });
      }
    }

    function syncVisualHighlights() {
      const scenario = state.candidate;
      const isCandidate = !!scenario;
      const focusedConstraintId = state.hoveredConstraintId || state.activeConstraintId;
      const activeConstraint = CONSTRAINTS.find((c) => c.id === focusedConstraintId && c.enabled);

      // Arcs are rebuilt only when what they connect changes, so hovering never restarts them.
      const arcsKey = isCandidate ? 'c:' + scenario.moves.map((move) => move.from + move.to).join(',')
        : (activeConstraint && activeConstraint.pairArc ? 'r:' + activeConstraint.id : '');
      if (arcsKey !== lastArcsKey) {
        lastArcsKey = arcsKey;
        clearArcs();
        if (isCandidate) scenario.moves.forEach((move, i) => buildArc(move.from, move.to, 0xCD5F3B, 3.3 + (i % 3) * 0.75, false));
        else if (arcsKey) buildArc(activeConstraint.pairArc[0], activeConstraint.pairArc[1], 0xCF633C, 3.6, true);
      }

      state.tables.forEach((t) => {
        const tm = tableMeshes.get(t.id);
        if (!tm) return;

        const isSelected = state.selectedTableId === t.id;
        const isHovered = state.hoveredTableId === t.id;
        const isNew = isCandidate && scenario.addedTables.includes(t.id);
        const isDisplaced = isCandidate && !isNew && scenario.movedTables.includes(t.id);
        const isConstraintHit = activeConstraint && activeConstraint.tables.includes(t.id);
        const isDiffFocused = state.focusedDiffTables && state.focusedDiffTables.includes(t.id);

        let clothColor = 0xFBF7F0;
        let rimColor = t.zone === 'Warm' ? 0xD8B47C : (t.zone === 'Draught' ? 0x9BBAD0 : 0xD8C7AF);
        let ringColor = t.accessible ? 0x3E8FB8 : 0xCF633C;
        let ringOpacity = t.accessible ? 0.42 : 0.0;
        let targetY = tm.baseY;

        if (isCandidate && !isNew && !isDisplaced && !isSelected) {
          clothColor = 0xEFEAE2;
        }
        if (isNew) {
          clothColor = 0xF7D89F; rimColor = 0xC18A36; ringColor = 0xE0A43A; ringOpacity = 0.88; targetY = tm.baseY + 0.14;
        } else if (isDisplaced) {
          clothColor = 0xF1C0AA; rimColor = 0xB85535; ringColor = 0xCD5F3B; ringOpacity = 0.84; targetY = tm.baseY + 0.10;
        } else if (isConstraintHit) {
          clothColor = 0xFDF2E6; rimColor = 0xCF633C; ringColor = 0xCF633C; ringOpacity = 0.68; targetY = tm.baseY + 0.09;
        }

        if (isDiffFocused) { ringOpacity = 0.96; targetY = tm.baseY + 0.18; }
        if (isSelected) {
          rimColor = t.accessible ? 0x3E8FB8 : 0x8A4228;
          ringColor = t.accessible ? 0x3E8FB8 : 0xCF633C;
          ringOpacity = 0.74;
          targetY = tm.baseY + 0.15;
        } else if (isHovered) {
          rimColor = 0xCF633C;
          targetY = Math.max(targetY, tm.baseY + 0.08);
        }

        tm.cloth.material.color.setHex(clothColor);
        tm.rim.material.color.setHex(rimColor);
        tm.haloRing.material.color.setHex(ringColor);
        tm.haloRing.material.opacity = ringOpacity;
        tm.selectionHalo.visible = isSelected;
        tm.selectionHalo.userData.selected = isSelected;
        // Color and floor rings highlight the plan; furniture never levitates.
        tm.group.userData.targetY = tm.baseY;
      });
    }

    // =========================================================================
    // 9. PROJECTED FLOATING HTML TABLE MARKERS
    // =========================================================================
    
    const labelElements = new Map();
    state.tables.forEach((t) => {
      const el = document.createElement('div');
      el.dataset.testid = `table-${t.id}`;
      el.dataset.tableId = t.id;
      const button = document.createElement('button');
      const id = document.createElement('span');
      const detail = document.createElement('span');
      id.textContent = t.id;
      detail.className = 'detail';
      button.append(id, detail);
      button.onclick = () => { state.selectedTableId = t.id; onSelect(t.id); syncVisualHighlights(); refreshLabelMarkup(); };
      el.appendChild(button);
      labelsLayer.appendChild(el);
      labelElements.set(t.id, { el, button, detail });
    });

    // Quiet "T01" tags by default. Occupancy appears for the table being hovered, selected,
    // highlighted by a rule or part of a candidate plan.
    function refreshLabelMarkup() {
      const c = state.candidate;
      const rule = CONSTRAINTS.find((x) => x.id === state.activeConstraintId);
      state.tables.forEach(t => {
        const { el, button, detail } = labelElements.get(t.id);
        const isNew = !!c && c.addedTables.includes(t.id);
        const inPlan = isNew || (!!c && c.movedTables.includes(t.id));
        const expanded = state.labelMode === 'compact' || state.selectedTableId === t.id || state.hoveredTableId === t.id
          || inPlan || !!rule?.tables.includes(t.id) || !!state.focusedDiffTables?.includes(t.id);
        el.style.display = state.labelMode === 'off' ? 'none' : 'block';
        el.className = 'table-label' + (state.selectedTableId === t.id ? ' selected' : '') + (t.accessible ? ' accessible' : '')
          + (expanded ? ' expanded' : '') + (isNew ? ' plan-new' : inPlan ? ' plan-moved' : '');
        detail.textContent = ' ' + t.seated + '/' + t.capacity + (t.accessible ? ' ♿' : '');
        button.setAttribute('aria-label', 'Select table ' + t.id + ', ' + t.seated + ' of ' + t.capacity + ' seated');
      });
    }

    // Two kinds of thermal markers that explain the winter trade-off at a glance.
    const zoneChips = [
      ...HEATER_POSITIONS.map((h, index) => ({ pos: new THREE.Vector3(h.x * 0.97, 4.65, h.z * 0.97), text: config.heaters?.[index]?.label ?? 'Heater', kind: 'warm' })),
      { pos: new THREE.Vector3(ENTRANCE_POS.x, 3.05, ENTRANCE_POS.z), text: entranceConfig.label, kind: 'frost' },
    ].map((chip) => {
      const el = document.createElement('div');
      el.className = 'zone-chip ' + chip.kind;
      el.textContent = chip.text;
      labelsLayer.appendChild(el);
      return { el, pos: chip.pos };
    });

    const projVec = new THREE.Vector3();
    function place(el, w, h) {
      if (projVec.z > 1) { el.style.opacity = '0'; return; }
      el.style.left = `${(projVec.x * 0.5 + 0.5) * w}px`;
      el.style.top = `${(-projVec.y * 0.5 + 0.5) * h}px`;
      el.style.opacity = '1';
    }
    function updateProjectedLabels() {
      const w = container.clientWidth, h = container.clientHeight;
      zoneChips.forEach((chip) => {
        chip.el.style.display = state.showHalos ? 'block' : 'none';
        if (!state.showHalos) return;
        projVec.copy(chip.pos).project(camera);
        place(chip.el, w, h);
      });
      if (state.labelMode === 'off') return;
      state.tables.forEach((t) => {
        const el = labelElements.get(t.id)?.el;
        const tm = tableMeshes.get(t.id);
        if (!el || !tm) return;
        projVec.set(t.x, tm.group.position.y + 1.15, t.z).project(camera);
        place(el, w, h);
      });
    }

    // =========================================================================
    // 10. RAYCASTING & INTERACTIVE HUD
    // =========================================================================
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    renderer.domElement.addEventListener('pointermove', (e) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(pickableMeshes, false);
      const hitId = hits.length > 0 ? hits[0].object.userData.tableId : null;
      if (hitId !== state.hoveredTableId) {
        state.hoveredTableId = hitId;
        renderer.domElement.style.cursor = hitId ? 'pointer' : 'grab';
        syncVisualHighlights(); refreshLabelMarkup();
      }
    });

    renderer.domElement.addEventListener('pointerdown', (e) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    });

    renderer.domElement.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(pickableMeshes, false);
      if (hits.length > 0) {
        state.selectedTableId = hits[0].object.userData.tableId;
        onSelect(state.selectedTableId);
        syncVisualHighlights();
        refreshLabelMarkup();
      }
    });

    const handleTableDoubleClick = (e) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(pickableMeshes, false);
      const tableId = hits[0]?.object?.userData?.tableId;
      if (!tableId) return;
      state.selectedTableId = tableId;
      onSelect(tableId);
      syncVisualHighlights();
      refreshLabelMarkup();
      focusCameraOnTables([tableId]);
    };
    renderer.domElement.addEventListener('dblclick', handleTableDoubleClick);


    const texCanvas = document.createElement('canvas'); texCanvas.width = texCanvas.height = 256;
    const ctx = texCanvas.getContext('2d'); ctx.fillStyle = '#eee6d9'; ctx.fillRect(0,0,256,256);
    for (let i=0;i<6500;i++) { ctx.fillStyle = i%2 ? 'rgba(130,103,71,.035)' : 'rgba(255,255,255,.1)'; ctx.fillRect((i*37)%256,(i*71)%256,2,2); }
    const floorTexture = new THREE.CanvasTexture(texCanvas); floorTexture.colorSpace = THREE.SRGBColorSpace;
    floorTexture.wrapS = floorTexture.wrapT = THREE.RepeatWrapping; floorTexture.repeat.set(12,9); matTravertine.map = floorTexture;
    const timer = new THREE.Timer();
    const sunColorMorning = new THREE.Color(0xFFF3DF);
    const sunColorDusk = new THREE.Color(0xFFB86C);
    const hemiSkyMorning = new THREE.Color(0xFFF7EC);
    const hemiSkyDusk = new THREE.Color(0x78655B);
    const hemiGroundMorning = new THREE.Color(0xD8C9B6);
    const hemiGroundDusk = new THREE.Color(0x4A382A);
    const floorMorningColor = new THREE.Color(0xCCBBA3);
    const floorDuskColor = new THREE.Color(0x7E644D);
    const stepMorningColor = new THREE.Color(0xCBB9A0);
    const stepDuskColor = new THREE.Color(0xB39679);
    const flagMorningColor = new THREE.Color(0xFFFFFF);
    const flagDuskColor = new THREE.Color(0xB79B7E);
    const lawnMorningColor = new THREE.Color(0x7B8E69);
    const lawnDuskColor = new THREE.Color(0x1E2A1E);
    const stageMorningColor = new THREE.Color(0xF8F2E8);
    const stageDuskColor = new THREE.Color(0xB79370);
    const plinthMorningColor = new THREE.Color(0xD0BDA7);
    const plinthDuskColor = new THREE.Color(0x6A5240);
    const wallMorningColor = new THREE.Color(0xF0E5D6);
    const wallDuskColor = new THREE.Color(0xD2BBA4);
    const fairyDayColor = new THREE.Color(0xF2D49A);
    const fairyDuskColor = new THREE.Color().setRGB(1.55, 0.98, 0.38);
    const MOOD_TRANSITION_SECONDS = 0.7;
    const reduceMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let reduceMotion = Boolean(reduceMotionQuery?.matches);
    let moodBlend = state.lightingMood === 'dusk' ? 1 : 0;
    let lastMoodTime = performance.now();
    let lastElapsed = 0;

    function applyMoodVisuals(elapsed) {
      const target = state.lightingMood === 'dusk' ? 1 : 0;
      const m = moodBlend;
      scene.background.copy(bgMorning).lerp(bgDusk, m);
      scene.fog.color.copy(scene.background);
      renderer.toneMappingExposure = THREE.MathUtils.lerp(0.94, 1.15, m);
      sunLight.color.copy(sunColorMorning).lerp(sunColorDusk, m);
      sunLight.intensity = THREE.MathUtils.lerp(1.32, 0.06, m);
      duskKeyLight.color.set(0xFFE2BE);
      duskKeyLight.intensity = THREE.MathUtils.lerp(0, 0.75, m);
      hemiLight.color.copy(hemiSkyMorning).lerp(hemiSkyDusk, m);
      hemiLight.groundColor.copy(hemiGroundMorning).lerp(hemiGroundDusk, m);
      hemiLight.intensity = THREE.MathUtils.lerp(0.78, 0.95, m);
      fillLight.intensity = THREE.MathUtils.lerp(0.24, 0.16, m);
      scene.environmentIntensity = THREE.MathUtils.lerp(0.40, 0.36, m);
      stageWarmLight.intensity = THREE.MathUtils.lerp(1.6, 9.4, m);
      wallWashLights.forEach((lt) => {
        lt.intensity = m * 6.2;
      });
      chandelierLights.forEach((lt) => {
        lt.intensity = THREE.MathUtils.lerp(1.0, 5.0, m);
      });
      heaterLights.forEach((lt, idx) => {
        lt.intensity = THREE.MathUtils.lerp(4.8, 8.2, m) + Math.sin(elapsed * 2.6 + idx * 1.5) * 0.38;
      });
      heaterHaloMaterials.forEach((mat) => {
        mat.opacity = THREE.MathUtils.lerp(0.80, 0.92, m);
      });
      heaterPoolMaterials.forEach((mat) => {
        mat.opacity = THREE.MathUtils.lerp(0.86, 0.93, m);
      });
      draughtFanMat.opacity = THREE.MathUtils.lerp(0.32, 0.68, m);
      urliPedestalLights.forEach((lt, idx) => {
        lt.intensity = m * (3.2 + Math.sin(elapsed * 5.2 + idx * 1.3) * 0.32);
      });
      urliFlameMat.color.setRGB(
        THREE.MathUtils.lerp(0.95, 1.85, m),
        THREE.MathUtils.lerp(0.64, 1.08, m),
        THREE.MathUtils.lerp(0.28, 0.42, m),
      );
      urliPedestalFlames.forEach((flame, idx) => {
        const s = 0.94 + Math.sin(elapsed * 7.2 + idx * 1.7) * 0.1;
        flame.scale.set(1, s, 1);
      });
      matCrystal.emissiveIntensity = THREE.MathUtils.lerp(0.36, 1.22, m);
      fairyMat.color.copy(fairyDayColor).lerp(fairyDuskColor, m);
      stringBulbMat.color.setRGB(
        THREE.MathUtils.lerp(1.18, 1.72, m),
        THREE.MathUtils.lerp(0.68, 0.98, m),
        THREE.MathUtils.lerp(0.25, 0.38, m),
      );
      goldenMotes.material.opacity = THREE.MathUtils.lerp(0.3, 0.78, m);
      matTravertine.color.copy(floorMorningColor).lerp(floorDuskColor, m);
      matArrivalStep.color.copy(stepMorningColor).lerp(stepDuskColor, m);
      matFlagstone.color.copy(flagMorningColor).lerp(flagDuskColor, m);
      matLawn.color.copy(lawnMorningColor).lerp(lawnDuskColor, m);
      matRoofSheer.opacity = THREE.MathUtils.lerp(0.08, 0.18, m);
      matRoofSeam.opacity = THREE.MathUtils.lerp(0.10, 0.18, m);
      matMandapSeam.opacity = THREE.MathUtils.lerp(0.10, 0.18, m);
      matMarbleStage.color.copy(stageMorningColor).lerp(stageDuskColor, m);
      matPlinthSide.color.copy(plinthMorningColor).lerp(plinthDuskColor, m);
      matWallCream.color.copy(wallMorningColor).lerp(wallDuskColor, m);
      diyaFlames.forEach((flame) => {
        flame.material.color.setRGB(
          THREE.MathUtils.lerp(0.95, 1.85, m),
          THREE.MathUtils.lerp(0.66, 1.12, m),
          THREE.MathUtils.lerp(0.26, 0.42, m),
        );
      });
      stringLights.visible = m > 0.01 || warmupFrames > 0;
      stringBulbMat.opacity = m * (0.94 + Math.sin(elapsed * 1.7) * 0.05);
      stringWireMat.opacity = m * 0.55;
      return m === target ? (target === 1 ? 'dusk' : 'day') : null;
    }

    function syncMoodSettledAttribute() {
      const settled = moodBlend === (state.lightingMood === 'dusk' ? 1 : 0)
        ? (state.lightingMood === 'dusk' ? 'dusk' : 'day')
        : null;
      if (settled) container.dataset.moodSettled = settled;
      else delete container.dataset.moodSettled;
    }

    const onReduceMotionChange = (event) => {
      reduceMotion = event.matches;
      if (reduceMotion) {
        moodBlend = state.lightingMood === 'dusk' ? 1 : 0;
        lastMoodTime = performance.now();
        applyMoodVisuals(lastElapsed);
        syncMoodSettledAttribute();
      }
    };
    reduceMotionQuery?.addEventListener?.('change', onReduceMotionChange);

    function animate() {
      frame = requestAnimationFrame(animate);
      timer.update();
      const dt = Math.min(timer.getDelta(), 0.05);
      const elapsed = timer.getElapsed();
      lastElapsed = elapsed;

      // Wall-clock mood transition: 700ms at any frame rate, snapped for reduced motion.
      const now = performance.now();
      const moodDt = Math.max(0, (now - lastMoodTime) / 1000);
      lastMoodTime = now;
      const targetMood = state.lightingMood === 'dusk' ? 1 : 0;
      if (reduceMotion) {
        moodBlend = targetMood;
      } else if (moodDt > 0 && moodBlend !== targetMood) {
        const step = moodDt / MOOD_TRANSITION_SECONDS;
        moodBlend = targetMood > moodBlend
          ? Math.min(targetMood, moodBlend + step)
          : Math.max(targetMood, moodBlend - step);
      }
      applyMoodVisuals(elapsed);
      if (moodBlend === targetMood) {
        container.dataset.moodSettled = targetMood === 1 ? 'dusk' : 'day';
      } else {
        delete container.dataset.moodSettled;
      }

      // Smooth Camera Preset Lerp
      if (cameraLerp) {
        camera.position.lerp(cameraLerp.targetPos, 0.075);
        controls.target.lerp(cameraLerp.targetLook, 0.075);
        if (camera.position.distanceTo(cameraLerp.targetPos) < 0.08) cameraLerp = null;
      }
      controls.update();

      // Smooth Table Elevation + gentle selection halo pulse
      tableMeshes.forEach((tm) => {
        const ty = tm.group.userData.targetY ?? tm.baseY;
        tm.group.position.y += (ty - tm.group.position.y) * 0.14;
        if (tm.selectionHalo.visible) {
          const pulse = 0.94 + Math.sin(elapsed * 3.2) * 0.06;
          tm.selectionHalo.scale.setScalar(pulse);
        }
      });

      // Lively Mandap: Subtle Figure Motion + Diya Flicker + Twinkling Fairy Curtain
      brideFig.rotation.z = Math.sin(elapsed * 1.4) * 0.03;
      groomFig.rotation.z = Math.sin(elapsed * 1.4 + 1.1) * 0.025;
      musician.rotation.z = Math.sin(elapsed * 2.4) * 0.04;
      diyaFlames.forEach((f, idx) => {
        const s = 0.92 + Math.sin(elapsed * 9.0 + idx * 2.1) * 0.14;
        f.scale.set(1, s, 1);
      });

      // Twinkle fairy-light curtain
      let fi = 0;
      for (let cx = 0; cx < curtainCols; cx++) {
        for (let cy = 0; cy < curtainRows; cy++) {
          const twinkle = 0.72 + Math.sin(elapsed * 2.5 + fairyPhases[fi]) * 0.35;
          dummy.position.set(-4.4 + cx * 0.42, 0.95 + cy * 0.48, -1.65);
          dummy.scale.setScalar(twinkle * THREE.MathUtils.lerp(0.9, 1.25, moodBlend));
          dummy.updateMatrix();
          fairyCurtain.setMatrixAt(fi, dummy.matrix);
          fi++;
        }
      }
      fairyCurtain.instanceMatrix.needsUpdate = true;

      // Floating Golden Bokeh Motes
      const mAttr = goldenMotes.geometry.attributes.position;
      for (let i = 0; i < moteCount; i++) {
        let my = mAttr.getY(i) + dt * 0.18;
        if (my > 5.0) my = 1.1;
        mAttr.setY(i, my);
      }
      mAttr.needsUpdate = true;

      // Animated Draught Breeze Ribbons
      if (state.showHalos) {
        draughtFanMat.opacity = THREE.MathUtils.lerp(0.32, 0.68, moodBlend)
          + Math.sin(elapsed * 1.9) * 0.035;
        breezeRibbons.forEach((r, i) => {
          r.material.opacity = 0.26 + Math.sin(elapsed * 2.2 + i * 1.2) * 0.07;
        });
      }

      // Glowing Light Beads Travelling Along 3D Swap Arcs
      animatedArcOrbs.forEach((item) => {
        item.t = (item.t + dt * item.speed) % 1;
        item.curve.getPointAt(item.t, item.mesh.position);
      });

      composer.render();
      if (container.dataset.venueReady !== "true") container.dataset.venueReady = "true";
      updateProjectedLabels();
      container.dataset.sceneReady = "1";
    }


    function fit() {
      const w = container.clientWidth, h = container.clientHeight;
      camera.aspect = w / h;
      // On wide stages the picture shifts left and up a little, so the pavilion sits clear of the table card.
      if (w >= 900) camera.setViewOffset(w, h, Math.min(150, w * 0.11), 26, w, h); else camera.clearViewOffset();
      camera.updateProjectionMatrix(); renderer.setSize(w, h); composer.setSize(w, h);
      if (state.activeCameraPreset === 'glasshouse') {
        const factor = Math.max(1.36, 1.52 / camera.aspect);
        CAMERA_PRESETS.glasshouse.pos
          .copy(CAMERA_PRESETS.glasshouse.target)
          .addScaledVector(GLASSHOUSE_OFFSET, factor);
        if (!cameraModified && !cameraLerp) camera.position.copy(CAMERA_PRESETS.glasshouse.pos);
      }
    }

    // Batch static wedding decorations and all chairs to keep a detailed scene inexpensive.
    const chairRefs = [];
    function batchGeometry(predicate) {
      scene.updateMatrixWorld(true);
      const groups = new Map();
      scene.traverse(o=>{if(o.isMesh && !o.isInstancedMesh && predicate(o)) {const key=o.geometry.type + ':' + JSON.stringify(o.geometry.parameters) + ':' + o.material.uuid; const arr=groups.get(key)||[]; arr.push(o); groups.set(key,arr);}});
      for(const meshes of groups.values()) {
        if(meshes.length<10) continue;
        const first=meshes[0]; const material=first.userData.seatIndex!==undefined ? new THREE.MeshStandardMaterial({color:0xffffff,roughness:.7}) : first.material;
        const instances=new THREE.InstancedMesh(first.geometry,material,meshes.length);
        meshes.forEach((o,i)=>{
          instances.setMatrixAt(i,o.matrixWorld);
          if(o.userData.seatIndex!==undefined) {
            instances.setColorAt(i,new THREE.Color(o.material===matChairOcc ? 0xdfccb6 : 0xf3ece2));
            let ancestor=o.parent; while(ancestor && !ancestor.userData.tableId) ancestor=ancestor.parent;
            chairRefs.push({instances,index:i,seat:o.userData.seatIndex,table:ancestor?.userData.tableId});
          }
          o.removeFromParent();
        });
        instances.castShadow=false; instances.receiveShadow=true; scene.add(instances);
      }
    }
    tablesGroup.children.forEach(g=>{const t=state.tables.find(t=>Math.abs(t.x-g.position.x)<.01 && Math.abs(t.z-g.position.z)<.01);g.userData.tableId=t?.id;});
    batchGeometry(o=>o.userData.seatIndex!==undefined || o.geometry===chairFrameGeo || o.geometry===plateGeo || o.geometry===vaseGeo || o.geometry===bloomGeo || (o.geometry.type==='CylinderGeometry' && [matBrass,matSatinDisc].includes(o.material)) || ['SphereGeometry','OctahedronGeometry'].includes(o.geometry.type));
    // Merge fixed pavilion details by material. Animated figures and table inspection remain independent.
    scene.updateMatrixWorld(true);
    const staticGroups=new Map();
    pavilionGroup.traverse(o=>{
      if(!o.isMesh || o.isInstancedMesh || Array.isArray(o.material) || o.material.transparent) return;
      let p=o.parent; while(p && p!==pavilionGroup){if([tablesGroup,mandapGroup,thermalHalosGroup,arcsGroup].includes(p))return;p=p.parent;}
      const list=staticGroups.get(o.material)||[];list.push(o);staticGroups.set(o.material,list);
    });
    for(const [material,meshes] of staticGroups) {
      if(meshes.length<3)continue;
      const geometries=meshes.map(o=>{const g=o.geometry.clone();g.applyMatrix4(o.matrixWorld);return g;});
      const merged=mergeGeometries(geometries); if(merged){const m=new THREE.Mesh(merged,material);m.receiveShadow=true;scene.add(m);meshes.forEach(o=>o.removeFromParent());} geometries.forEach(g=>g.dispose());
    }
    thermalHalosGroup.traverse(o=>{if(o.material){o.material.polygonOffset=true;o.material.polygonOffsetFactor=-3;o.material.polygonOffsetUnits=-3;o.renderOrder=1;}});
    matPlinthSide.map=floorTexture; matPlinthSide.needsUpdate=true; matWallCream.map=floorTexture; matWallCream.needsUpdate=true;
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene,camera));
    const bloom=new UnrealBloomPass(new THREE.Vector2(container.clientWidth,container.clientHeight),.095,.28,1.08);
    composer.addPass(bloom); composer.addPass(new OutputPass());
    // Lower the bloom resolution, preserving crisp table tags as HTML.
    const observer = new ResizeObserver(fit); observer.observe(container); fit();
    let frame = 0;
    syncVisualHighlights(); refreshLabelMarkup(); animate();
    return {
      setView: goToCamera,
      setMood(mood) {
        if (state.lightingMood !== mood) lastMoodTime = performance.now();
        state.lightingMood = mood;
        if (reduceMotion) {
          moodBlend = mood === 'dusk' ? 1 : 0;
          applyMoodVisuals(lastElapsed);
          syncMoodSettledAttribute();
        }
      },
      setSelection(id) { state.selectedTableId=id; syncVisualHighlights(); refreshLabelMarkup(); },
      setRule(id) { state.activeConstraintId=id; syncVisualHighlights(); refreshLabelMarkup(); },
      // plan: { addedTables, movedTables, moves: [{from, to}] } for a candidate under review, or null
      setCandidate(plan) {
        state.focusedDiffTables = null;
        if (!plan) {
          state.candidate = null;
        } else {
          const moves = plan.moves ?? [];
          const addedTables = plan.addedTables ?? (plan.newTable ? [plan.newTable] : []);
          const movedTables = plan.movedTables ?? [...new Set(moves.flatMap((m) => [m.from, m.to]))];
          state.candidate = { addedTables, movedTables, moves };
        }
        syncVisualHighlights(); refreshLabelMarkup();
      },
      setFocus(ids) { state.focusedDiffTables = ids; syncVisualHighlights(); refreshLabelMarkup(); },
      setHalos(show) { state.showHalos=show; thermalHalosGroup.visible=show; },
      setLabels(mode) { state.labelMode=mode; refreshLabelMarkup(); },
      setConstraints(rules) {
        CONSTRAINTS = (rules ?? []).map((rule) => ({
          id: rule.id,
          title: rule.label,
          meta: rule.meta,
          hard: rule.strength === 'hard',
          enabled: true,
          tables: [...(rule.tableIds ?? [])],
          pairArc: rule.pairArc ?? null,
        }));
        if (!CONSTRAINTS.some((rule) => rule.id === state.activeConstraintId)) state.activeConstraintId = null;
        syncVisualHighlights();
        refreshLabelMarkup();
      },
      updateTables(tables) { tables.forEach(t => { const old=state.tables.find(x=>x.id===t.id); if(old) { old.seated=t.seated; old.parties=(t.parties ?? []).map((party) => ({ ...party, wc: party.wheelchair_count ?? party.wc ?? 0 })); const tm=tableMeshes.get(t.id); tm?.group.traverse(o=>{if(o.userData.seatIndex !== undefined) o.material=o.userData.seatIndex<t.seated ? matChairOcc : matChairEmpty;}); } }); chairRefs.forEach(c=>{const t=state.tables.find(t=>t.id===c.table);if(t){c.instances.setColorAt(c.index,new THREE.Color(c.seat<t.seated ? 0xdfccb6 : 0xf3ece2));c.instances.instanceColor.needsUpdate=true;}}); syncVisualHighlights(); refreshLabelMarkup(); },
      zoom(factor) { zoomCamera(factor); },
      resetCamera(presetKey) { resetCamera(presetKey); },
      focusTable(id) { return focusCameraOnTables([id]); },
      focusTables(ids) { return focusCameraOnTables(ids); },
      dispose() {
        if (disposed) return;
        disposed = true;
        cancelAnimationFrame(frame);
        observer.disconnect();
        reduceMotionQuery?.removeEventListener?.('change', onReduceMotionChange);
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('dblclick', handleTableDoubleClick);
        controls.dispose();
        const textures = new Set([
          floorTexture, envTex, warmHaloTex, draughtFanTex, heaterPoolTex, tableContactTex,
          lawnMap, lawnBump, flagstoneTexture, ...Object.values(skirtTextures),
        ]);
        const geometries = new Set();
        const materials = new Set();
        scene.traverse((object) => {
          if (object.geometry) geometries.add(object.geometry);
          if (object.material) {
            const list = Array.isArray(object.material) ? object.material : [object.material];
            for (const material of list) {
              materials.add(material);
              for (const value of Object.values(material)) {
                if (value && value.isTexture) textures.add(value);
              }
            }
          }
        });
        geometries.forEach((geometry) => geometry.dispose());
        materials.forEach((material) => material.dispose());
        textures.forEach((texture) => texture.dispose());
        composer.dispose();
        bloom.dispose();
        pmremGenerator.dispose();
        controls.target.set(0, 0, 0);
        renderer.renderLists.dispose();
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
        labelsLayer.replaceChildren();
        delete container.dataset.sceneReady;
        delete container.dataset.venueReady;
        delete container.dataset.moodSettled;
      }
    };
}
