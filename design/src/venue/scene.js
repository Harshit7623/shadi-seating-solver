import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export function createVenue(container, labelsLayer, onSelect) {
    const ROWS = 5;
    const COLS = 8;
    const X_SPACING = 3.05;
    const Z_SPACING = 3.0;
    const AISLE_HALF_GAP = 1.05; // Clear royal runner aisle between col 3 and col 4
    const GRID_Z_START = -3.6;

    // 3 Sculpted Patio Heaters: two flanking upper warm zone + one lower-left
    const HEATER_POSITIONS = [
      new THREE.Vector3(-13.8, 0, -5.8),
      new THREE.Vector3(13.8, 0, -5.8),
      new THREE.Vector3(-13.8, 0, 8.6),
    ];
    const ENTRANCE_POS = new THREE.Vector3(13.8, 0, 9.6);

    const ACCESSIBLE_IDS = new Set(['T02', 'T07', 'T12', 'T13', 'T18', 'T21', 'T28', 'T33']);
    const LOCKED_IDS = new Set(['T01', 'T04']);

    const FAMILY_NAMES = [
      'Mehta Family', 'Kapoor Relatives', 'Agarwal Household', 'Joshi Couple',
      'Bansal Family', 'Malhotra Guests', 'Kulkarni Squad', 'Rastogi Family',
      'Khanna Relatives', 'Chopra Household', 'Sinha Family', 'Bhatia Guests',
      'Desai Family', 'Patel Cousins', 'Nair Friends', 'Iyer Family',
      'Bose Relatives', 'Chatterjee Guests', 'Tiwari Family', 'Dubey Household',
      'Mishra Relatives', 'Pandey Family', 'Saxena Guests', 'Srivastava Family',
      'Garg Household', 'Goel Relatives', 'Mittal Family', 'Singhal Guests',
      'Arora Family', 'Sethi Relatives', 'Tandon Household', 'Bajaj Family',
      'Oberoi Guests', 'Sood Family', 'Khosla Relatives', 'Nanda Family',
      'Chawla Guests', 'Gill Family', 'Sandhu Relatives', 'Bedi Household'
    ];

    function buildInitialTables() {
      const tables = [];
      let idx = 0;

      // Exact 440 seats: 24 tables of 12 (288) + 12 tables of 10 (120) + 4 tables of 8 (32) = 440
      // Exact 390 initial guests: max 2 open seats per table so K=0 is genuinely infeasible for +6 Gupta Family
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          idx++;
          const id = `T${String(idx).padStart(2, '0')}`;
          const baseX = (c - 3.5) * X_SPACING;
          const x = baseX + (c < 4 ? -AISLE_HALF_GAP : AISLE_HALF_GAP);
          const z = GRID_Z_START + r * Z_SPACING;

          let capacity = 12;
          let seated = 11;
          if (idx <= 24) {
            capacity = 12;
            seated = idx <= 14 ? 11 : 10; // 14*11 + 10*10 = 254
          } else if (idx <= 36) {
            capacity = 10;
            seated = idx <= 32 ? 9 : 8;   // 8*9 + 4*8 = 104
          } else {
            capacity = 8;
            seated = 8;                    // 4*8 = 32 -> Total = 390!
          }

          const pos = new THREE.Vector3(x, 0, z);
          const dHeat = Math.min(...HEATER_POSITIONS.map((h) => pos.distanceTo(h)));
          const dDoor = pos.distanceTo(ENTRANCE_POS);
          let comfort = Math.round(63 + Math.max(0, 36 - dHeat * 4.2) - Math.max(0, 44 - dDoor * 5.0));
          comfort = Math.max(24, Math.min(98, comfort));

          const zone = comfort >= 76 ? 'Warm' : comfort <= 42 ? 'Draught' : 'Neutral';
          const accessible = ACCESSIBLE_IDS.has(id);
          const wheelchairCapacity = accessible ? 2 : 0;
          const locked = LOCKED_IDS.has(id);

          const parties = [];
          if (id === 'T02') {
            parties.push({ name: 'Dadi & Family', size: 6, tag: 'Elderly · Wheelchair', wc: 2 });
            parties.push({ name: 'Bua Ji Household', size: seated - 6, tag: 'Close Family', wc: 0 });
          } else if (id === 'T04') {
            parties.push({ name: 'Verma Uncle & Family', size: 5, tag: 'Keep Apart · Locked', wc: 0 });
            parties.push({ name: 'Groom Colleagues', size: seated - 5, tag: 'General', wc: 0 });
          } else if (id === 'T27') {
            parties.push({ name: 'Sharma Uncle & Family', size: 5, tag: 'Keep Apart', wc: 0 });
            parties.push({ name: 'Lucknow Relatives', size: seated - 5, tag: 'General', wc: 0 });
          } else if (id === 'T18') {
            parties.push({ name: 'Verma Cousins', size: 6, tag: 'Young Squad', wc: 0 });
            parties.push({ name: 'Shah Family', size: seated - 6, tag: 'Accessible', wc: 1 });
          } else if (id === 'T19') {
            parties.push({ name: 'College Friends', size: 6, tag: 'Bride Friends', wc: 0 });
            parties.push({ name: 'Rao Couple & Kids', size: seated - 6, tag: 'General', wc: 0 });
          } else if (id === 'T32') {
            parties.push({ name: 'Nani & Cousins', size: 5, tag: 'Elderly', wc: 0 });
            parties.push({ name: 'Office Team', size: seated - 5, tag: 'General', wc: 0 });
          } else {
            const p1Size = Math.ceil(seated / 2);
            const p2Size = seated - p1Size;
            const n1 = FAMILY_NAMES[(idx * 3) % FAMILY_NAMES.length];
            const n2 = FAMILY_NAMES[(idx * 3 + 17) % FAMILY_NAMES.length];
            parties.push({ name: n1, size: p1Size, tag: accessible ? 'Accessible' : (zone === 'Warm' ? 'Elderly' : 'General'), wc: accessible ? 1 : 0 });
            if (p2Size > 0) {
              parties.push({ name: n2, size: p2Size, tag: 'General', wc: 0 });
            }
          }

          tables.push({
            id, row: r, col: c, x, z, capacity, seated, comfort, zone,
            accessible, wheelchairCapacity,
            wheelchairUsed: parties.reduce((s, p) => s + (p.wc || 0), 0),
            locked, parties,
          });
        }
      }
      return tables;
    }

    const CONSTRAINTS = [
      {
        id: 'c-keep-apart',
        title: 'Verma & Sharma — Keep Apart',
        meta: 'Hard · Different tables (T04 & T27)',
        hard: true,
        enabled: true,
        tables: ['T04', 'T27'],
        pairArc: ['T04', 'T27'],
      },
      {
        id: 'c-dadi',
        title: 'Dadi — Warm & Accessible',
        meta: 'Hard · Table T02 (95% Comfort)',
        hard: true,
        enabled: true,
        tables: ['T02'],
      },
      {
        id: 'c-locked',
        title: 'Locked Tables (2)',
        meta: 'Hard · T01 & T04 fixed assignments',
        hard: true,
        enabled: true,
        tables: ['T01', 'T04'],
      },
      {
        id: 'c-elderly',
        title: 'Elderly Warmth Priority',
        meta: 'Soft · Prefer Warm Zone (76–98)',
        hard: false,
        enabled: true,
        tables: ['T01', 'T02', 'T07', 'T08', 'T33', 'T34'],
      },
      {
        id: 'c-wheelchair',
        title: 'Wheelchair Access (12)',
        meta: 'Hard · 8 accessible aisle tables',
        hard: true,
        enabled: true,
        tables: Array.from(ACCESSIBLE_IDS),
      },
    ];


    const state = { tables: buildInitialTables(), mode:'active', planVersion:1, chaosCap:20,
      selectedTableId:'T02', hoveredTableId:null, activeConstraintId:null, hoveredConstraintId:null,
      focusedDiffTables:null, candidate:null, showHalos:true, labelMode:'minimal', activeCameraPreset:'glasshouse', lightingMood:'morning' };
    
    const scene = new THREE.Scene();
    const bgMorning = new THREE.Color(0xF5EFE6);
    const bgDusk = new THREE.Color(0xD9C7B0);
    scene.background = bgMorning.clone();
    scene.fog = new THREE.Fog(0xF5EFE6, 110, 220);

    const camera = new THREE.PerspectiveCamera(37, container.clientWidth / container.clientHeight, 0.5, 220);
    camera.position.set(19.0, 20.5, 24.0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    container.appendChild(renderer.domElement);

    // Museum-grade reflections via PMREMGenerator + RoomEnvironment
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.45;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.zoomToCursor = true; controls.zoomSpeed = 0.55;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI / 2 - 0.10;
    controls.minPolarAngle = 0.12;
    controls.minDistance = 12;
    controls.maxDistance = 110;
    controls.target.set(0, 0.6, 0.4);

    const CAMERA_PRESETS = {
      glasshouse: { pos: new THREE.Vector3(19.0, 20.5, 24.0), target: new THREE.Vector3(0, 0.6, 0.4) },
      top:        { pos: new THREE.Vector3(0, 35.0, 5.5),     target: new THREE.Vector3(0, 0, 0.8) },
      mandap:     { pos: new THREE.Vector3(-6.5, 3.4, 8.6),   target: new THREE.Vector3(0, 1.9, -8.0) },
    };
    let cameraLerp = null;
    controls.addEventListener('start', () => { cameraLerp = null; });

    function goToCamera(presetKey) {
      const p = CAMERA_PRESETS[presetKey];
      if (!p) return;
      state.activeCameraPreset = presetKey;
      cameraLerp = { targetPos: p.pos.clone(), targetLook: p.target.clone() };
      
    }

    // Core Lights (Smoothly interpolated between Winter Morning & Golden Dusk)
    const hemiLight = new THREE.HemisphereLight(0xFFFBF2, 0xDFD2C0, 0.8);
    

    const sunLight = new THREE.DirectionalLight(0xFFF6E6, 1.15);
    sunLight.position.set(17, 30, 15);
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

    const fillLight = new THREE.DirectionalLight(0xEDE3D5, 0.42);
    fillLight.position.set(-18, 14, -12);
    scene.add(fillLight);

    // Warm Mandap Stage Spotlight / PointLight
    const stageWarmLight = new THREE.PointLight(0xFFBE76, 3.2, 18, 1.5);
    stageWarmLight.position.set(0, 3.6, -7.8);
    scene.add(stageWarmLight);

    // =========================================================================
    // 4. CLASSIC ARCHITECTURAL PAVILION & ROYAL RUNNER AISLE
    // =========================================================================
    const pavilionGroup = new THREE.Group();
    scene.add(pavilionGroup);

    const matTravertine = new THREE.MeshStandardMaterial({ color: 0xE6D9C6, roughness: 0.62, metalness: 0.05 });
    const matMarbleStage = new THREE.MeshStandardMaterial({ color: 0xFAF6EE, roughness: 0.35, metalness: 0.06 });
    const matPlinthSide = new THREE.MeshStandardMaterial({ color: 0xE5DACB, roughness: 0.78, metalness: 0.03 });
    const matWallCream = new THREE.MeshStandardMaterial({ color: 0xFBF7F0, roughness: 0.62, metalness: 0.03 });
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

    // A continuous garden terrace makes the cutaway building read as grounded.
    // Its top meets the plinth underside; the lawn meets the terrace underside.
    const garden = new THREE.Group();
    scene.add(garden);
    const lawnMat = new THREE.MeshStandardMaterial({ color: 0x68745A, roughness: 1 });
    const lawnCanvas = document.createElement('canvas');
    lawnCanvas.width = lawnCanvas.height = 256;
    const lawnCtx = lawnCanvas.getContext('2d');
    lawnCtx.fillStyle = '#a2aa8c'; lawnCtx.fillRect(0, 0, 256, 256);
    let grassSeed = 19;
    for (let i = 0; i < 16000; i++) {
      grassSeed = (grassSeed * 1664525 + 1013904223) >>> 0;
      const x = grassSeed % 256;
      grassSeed = (grassSeed * 1664525 + 1013904223) >>> 0;
      lawnCtx.fillStyle = i % 2 ? '#949c80' : '#b0b69c';
      lawnCtx.fillRect(x, grassSeed % 256, 1, 2);
    }
    const lawnTexture = new THREE.CanvasTexture(lawnCanvas);
    lawnTexture.colorSpace = THREE.SRGBColorSpace;
    lawnTexture.wrapS = lawnTexture.wrapT = THREE.RepeatWrapping;
    lawnTexture.repeat.set(20, 16); lawnMat.map = lawnTexture;
    const terraceMat = new THREE.MeshStandardMaterial({ color: 0xC5B79F, roughness: 0.9 });
    const lawn = new THREE.Mesh(new THREE.BoxGeometry(58, 0.3, 48), lawnMat);
    lawn.position.set(0, -1.15, 0.5); lawn.receiveShadow = true; garden.add(lawn);
    const terrace = new THREE.Mesh(new THREE.BoxGeometry(42, 0.245, 33), terraceMat);
    terrace.position.set(0, -0.8775, 0.5); terrace.receiveShadow = true; garden.add(terrace);
    // Broad, three-riser entrance aligned with the central wedding aisle.
    for (let i = 0; i < 3; i++) {
      const height = 0.25 * (3 - i);
      const step = new THREE.Mesh(new THREE.BoxGeometry(4.2, height, 0.65), matTravertine);
      step.position.set(0, -0.755 + height / 2, 12.625 + i * 0.65);
      step.castShadow = true; step.receiveShadow = true; garden.add(step);
    }
    // Low clipped hedges frame the terrace without hiding the foundation.
    const hedgeGeo = new THREE.BoxGeometry(0.65, 0.55, 0.7);
    const hedgeMat = new THREE.MeshStandardMaterial({ color: 0x435B3C, roughness: 0.95 });
    const hedge = new THREE.InstancedMesh(hedgeGeo, hedgeMat, 92);
    const landscapeDummy = new THREE.Object3D();
    let hedgeIndex = 0;
    for (const x of [-21.5, 21.5]) for (let i = 0; i < 46; i++) {
      landscapeDummy.position.set(x, -0.725, -15.3 + i * 0.7);
      landscapeDummy.updateMatrix(); hedge.setMatrixAt(hedgeIndex++, landscapeDummy.matrix);
    }
    hedge.receiveShadow = true; garden.add(hedge);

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
    const runnerIvory = new THREE.Mesh(
      new THREE.BoxGeometry(1.75, 0.025, 16.5),
      new THREE.MeshStandardMaterial({ color: 0xFAF3E8, roughness: 0.88 })
    );
    runnerIvory.position.set(0, 0.05, 2.6);
    runnerIvory.receiveShadow = true;
    pavilionGroup.add(runnerIvory);

    const runnerTrimMat = new THREE.MeshStandardMaterial({ color: 0xCF633C, roughness: 0.75 });
    [-0.76, 0.76].forEach((rx) => {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.03, 16.5), runnerTrimMat);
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

    // 3 Miniature Brass-and-Crystal Chandeliers hanging above the central aisle
    const chandelierLights = [];
    const matCrystal = new THREE.MeshPhysicalMaterial({
      color: 0xFFF7E8, emissive: 0xFFCE78, emissiveIntensity: 0.45,
      roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.9,
    });
    // Open arched roof frame: three slender trusses spring from the side pilasters, tied by a ridge and
    // two purlins. It carries the chandeliers and the dusk string lights and keeps the cutaway view clear.
    const TRUSS_Z = [-2.0, 2.4, 6.8];
    const matRoof = new THREE.MeshStandardMaterial({ color: 0xBFA476, roughness: 0.42, metalness: 0.55 });
    const ROOF_SPRING = 2.5, ROOF_APEX = 6.2, ROOF_HALF_SPAN = 16.05, PURLIN_X = 9;
    const roofY = (x) => ROOF_SPRING + (ROOF_APEX - ROOF_SPRING) * Math.sqrt(Math.max(0, 1 - (x / ROOF_HALF_SPAN) ** 2));
    addWall(16.05, 1.25, 6.8, 0.32, 2.5, 0.32); // pilaster under the front truss on the entrance side
    TRUSS_Z.forEach((tz) => {
      const pts = [];
      for (let i = 0; i <= 48; i++) { const a = Math.PI * (i / 48); const x = Math.cos(a) * ROOF_HALF_SPAN; pts.push(new THREE.Vector3(x, roofY(x), tz)); }
      const arch = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 96, 0.085, 8, false), matRoof);
      pavilionGroup.add(arch);
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.26, 16), matBrass);
      collar.position.set(0, ROOF_APEX, tz); pavilionGroup.add(collar);
      [-ROOF_HALF_SPAN, ROOF_HALF_SPAN].forEach((sx) => {
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.1, 0.44), matBrass);
        cap.position.set(sx, ROOF_SPRING + 0.02, tz); pavilionGroup.add(cap);
      });
    });
    const roofLength = TRUSS_Z[2] - TRUSS_Z[0] + 0.9, roofMidZ = (TRUSS_Z[0] + TRUSS_Z[2]) / 2;
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, roofLength), matRoof);
    ridge.position.set(0, ROOF_APEX, roofMidZ); pavilionGroup.add(ridge);
    [-PURLIN_X, PURLIN_X].forEach((px) => {
      const purlin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, roofLength), matRoof);
      purlin.position.set(px, roofY(px), roofMidZ); pavilionGroup.add(purlin);
    });

    // Sparse warm string lights swagged between the trusses. They fade in only at Golden dusk.
    const stringLights = new THREE.Group();
    scene.add(stringLights);
    const stringWireMat = new THREE.LineBasicMaterial({ color: 0x6B5846, transparent: true, opacity: 0 });
    const stringBulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 0.86, 0.3), transparent: true, opacity: 0 });
    const BULBS_PER_STRAND = 13;
    const strands = [];
    for (let bay = 0; bay < 2; bay++) {
      const z0 = TRUSS_Z[bay], z1 = TRUSS_Z[bay + 1], y = roofY(PURLIN_X) - 0.08;
      strands.push([new THREE.Vector3(-PURLIN_X, y, z0), new THREE.Vector3(PURLIN_X, y, z1)]);
      strands.push([new THREE.Vector3(PURLIN_X, y, z0), new THREE.Vector3(-PURLIN_X, y, z1)]);
    }
    const stringBulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.075, 10, 8), stringBulbMat, strands.length * BULBS_PER_STRAND);
    const bulbMatrix = new THREE.Matrix4();
    strands.forEach(([a, b], si) => {
      const swag = (t) => { const v = a.clone().lerp(b, t); v.y -= (si % 2 ? 1.05 : 0.8) * 4 * t * (1 - t); return v; };
      const wire = [];
      for (let i = 0; i <= 32; i++) wire.push(swag(i / 32));
      stringLights.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(wire), stringWireMat));
      for (let i = 0; i < BULBS_PER_STRAND; i++) {
        const v = swag((i + 1) / (BULBS_PER_STRAND + 1)); v.y -= 0.07;
        stringBulbs.setMatrixAt(si * BULBS_PER_STRAND + i, bulbMatrix.makeTranslation(v.x, v.y, v.z));
      }
    });
    stringLights.add(stringBulbs);
    let stringGlow = 0, warmupFrames = 2;

    TRUSS_Z.forEach((cz) => {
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

      const pt = new THREE.PointLight(0xFFD596, 1.4, 12, 1.8);
      pt.position.set(0, 4.5, cz);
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
    // 6. THERMAL MICRO-CLIMATE (3 PATIO HEATERS + LAWN ENTRANCE + BOKEH)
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

    const warmHaloTex = createRadialTexture(
      'rgba(232, 168, 90, 0.42)', 'rgba(207, 99, 60, 0.15)', 'rgba(207, 99, 60, 0.0)'
    );
    const draughtHaloTex = createRadialTexture(
      'rgba(123, 169, 199, 0.42)', 'rgba(123, 169, 199, 0.16)', 'rgba(123, 169, 199, 0.0)'
    );

    const heaterPoolTex = createRadialTexture(
      'rgba(244, 164, 70, 0.82)', 'rgba(238, 150, 70, 0.26)', 'rgba(238, 150, 70, 0.0)'
    );
    const heaterLights = [];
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

      const pt = new THREE.PointLight(0xFFA84C, 3.8, 14, 1.6);
      pt.position.set(hPos.x, 2.75, hPos.z);
      scene.add(pt);
      heaterLights.push(pt);

      const disc = new THREE.Mesh(
        new THREE.PlaneGeometry(13.0, 13.0),
        new THREE.MeshBasicMaterial({ map: warmHaloTex, transparent: true, depthWrite: false })
      );
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(hPos.x + (hPos.x < 0 ? 1.8 : -1.8), 0.055, hPos.z + (hPos.z < 0 ? 1.6 : -1.2));
      thermalHalosGroup.add(disc);

      // Soft amber pool on the floor directly beneath the heater
      const pool = new THREE.Mesh(
        new THREE.PlaneGeometry(6.6, 6.6),
        new THREE.MeshBasicMaterial({ map: heaterPoolTex, transparent: true, depthWrite: false })
      );
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(hPos.x, 0.062, hPos.z);
      thermalHalosGroup.add(pool);
    });

    // Bottom-Right Lawn Entrance + Miniature Winter Cypress Trees Outside
    const doorGroup = new THREE.Group();
    doorGroup.position.set(16.0, 0.04, 9.4);
    pavilionGroup.add(doorGroup);

    const postGeo = new THREE.BoxGeometry(0.28, 2.7, 0.28);
    [-1.7, 1.7].forEach((pz) => {
      const p = new THREE.Mesh(postGeo, matWallCream);
      p.position.set(0, 1.35, pz);
      doorGroup.add(p);
    });
    const doorLeafGeo = new THREE.BoxGeometry(0.08, 2.45, 1.55);
    const leaf1 = new THREE.Mesh(doorLeafGeo, matGlass);
    leaf1.position.set(0.65, 1.25, -2.1); leaf1.rotation.y = 0.65; doorGroup.add(leaf1);
    const leaf2 = new THREE.Mesh(doorLeafGeo, matGlass);
    leaf2.position.set(0.65, 1.25, 2.1); leaf2.rotation.y = -0.65; doorGroup.add(leaf2);

    // Miniature Winter Cypress Trees outside lawn doors
    const matCypress = new THREE.MeshStandardMaterial({ color: 0x6F8572, roughness: 0.85 });
    [[1.8, -2.6, 2.4], [2.2, 2.5, 2.8], [3.0, -0.4, 2.1]].forEach(([tx, tz, th]) => {
      const tree = new THREE.Mesh(new THREE.ConeGeometry(0.48, th, 12), matCypress);
      tree.position.set(tx, th / 2, tz);
      tree.castShadow = true;
      doorGroup.add(tree);
    });

    const draughtDisc = new THREE.Mesh(
      new THREE.PlaneGeometry(11.5, 10.5),
      new THREE.MeshBasicMaterial({ map: draughtHaloTex, transparent: true, depthWrite: false })
    );
    draughtDisc.rotation.x = -Math.PI / 2;
    draughtDisc.position.set(12.6, 0.055, 8.6);
    thermalHalosGroup.add(draughtDisc);

    // Pale frost-blue threshold and inward chevrons: where the cold comes in from the lawn
    const frostMat = (opacity) => new THREE.MeshBasicMaterial({ color: 0x8FC3E3, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
    const threshold = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 3.1), frostMat(0.85));
    threshold.rotation.x = -Math.PI / 2;
    threshold.position.set(15.75, 0.064, 9.4);
    thermalHalosGroup.add(threshold);
    const chevronShape = new THREE.Shape();
    [[0.2, 0.6], [-0.3, 0], [0.2, -0.6], [0.42, -0.6], [-0.08, 0], [0.42, 0.6]].forEach(([cx, cy], i) => i ? chevronShape.lineTo(cx, cy) : chevronShape.moveTo(cx, cy));
    const chevronGeo = new THREE.ShapeGeometry(chevronShape);
    const doorChevrons = [0.85, 0.6, 0.38].map((opacity, i) => {
      const chevron = new THREE.Mesh(chevronGeo, frostMat(opacity));
      chevron.rotation.x = -Math.PI / 2;
      chevron.position.set(14.75 - i * 0.95, 0.064, 9.4);
      chevron.userData.baseOpacity = opacity;
      thermalHalosGroup.add(chevron);
      return chevron;
    });

    const breezeRibbons = [];
    for (let i = 0; i < 3; i++) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(16.6, 0.45 + i * 0.26, 8.4 + i * 0.65),
        new THREE.Vector3(13.6, 0.55 + i * 0.22, 8.2 + i * 0.50),
        new THREE.Vector3(10.6, 0.36 + i * 0.16, 7.4 + i * 0.55),
        new THREE.Vector3(8.0,  0.24 + i * 0.12, 6.6 + i * 0.45),
      ]);
      const ribbon = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 28, 0.045, 8, false),
        new THREE.MeshBasicMaterial({ color: 0x7BA9C7, transparent: true, opacity: 0.34 })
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

    const teaLightGeo = new THREE.SphereGeometry(0.05, 8, 8);
    const teaLightMat = new THREE.MeshBasicMaterial({ color: 0xFFD17A });
    const teaLightsInstanced = new THREE.InstancedMesh(teaLightGeo, teaLightMat, state.tables.length);
    pavilionGroup.add(teaLightsInstanced);

    state.tables.forEach((t, index) => {
      const g = new THREE.Group();
      g.position.set(t.x, 0.04, t.z);
      tablesGroup.add(g);

      const radius = t.capacity === 12 ? 0.86 : (t.capacity === 10 ? 0.78 : 0.70);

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

      // Floor status ring
      const haloRingMat = new THREE.MeshBasicMaterial({
        color: t.accessible ? 0x327070 : 0xCF633C,
        transparent: true,
        opacity: t.accessible ? 0.24 : 0.0,
        side: THREE.DoubleSide,
      });
      const haloRing = new THREE.Mesh(new THREE.RingGeometry(radius + 0.24, radius + 0.36, 32), haloRingMat);
      haloRing.rotation.x = -Math.PI / 2;
      haloRing.position.y = 0.02;
      g.add(haloRing);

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
      dummy.position.set(t.x + 0.25, 0.85, t.z + 0.12);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      teaLightsInstanced.setMatrixAt(index, dummy.matrix);

      tableMeshes.set(t.id, { group: g, cloth, rim, haloRing, baseY: 0.04, index });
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
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 44, isPair ? 0.045 : 0.075, 10, false),
        new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: isPair ? 0.65 : 0.90 })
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
      const arcsKey = isCandidate ? 'c:' + scenario.arcs.map((a) => a.from + a.to).join(',')
        : (activeConstraint && activeConstraint.pairArc ? 'r:' + activeConstraint.id : '');
      if (arcsKey !== lastArcsKey) {
        lastArcsKey = arcsKey;
        clearArcs();
        if (isCandidate) scenario.arcs.forEach((arc, i) => buildArc(arc.from, arc.to, arc.color, 2.8 + (i % 2) * 0.9, false));
        else if (arcsKey) buildArc(activeConstraint.pairArc[0], activeConstraint.pairArc[1], 0xCF633C, 3.6, true);
      }

      state.tables.forEach((t) => {
        const tm = tableMeshes.get(t.id);
        if (!tm) return;

        const isSelected = state.selectedTableId === t.id;
        const isHovered = state.hoveredTableId === t.id;
        const isNew = isCandidate && scenario?.feasible && scenario.newTable === t.id;
        const isDisplaced = isCandidate && scenario?.feasible && scenario.displacedTables.includes(t.id);
        const isConstraintHit = activeConstraint && activeConstraint.tables.includes(t.id);
        const isDiffFocused = state.focusedDiffTables && state.focusedDiffTables.includes(t.id);

        let clothColor = 0xFBF7F0;
        let rimColor = t.zone === 'Warm' ? 0xD8B47C : (t.zone === 'Draught' ? 0x9BBAD0 : 0xD8C7AF);
        let ringColor = t.accessible ? 0x327070 : 0xCF633C;
        let ringOpacity = t.accessible ? 0.22 : 0.0;
        let targetY = tm.baseY;

        if (isCandidate && scenario?.feasible && !isNew && !isDisplaced && !isSelected) {
          clothColor = 0xEFEAE2;
        }
        if (isNew) {
          clothColor = 0xFCEBD4; rimColor = 0xC99A4E; ringColor = 0xC99A4E; ringOpacity = 0.82; targetY = tm.baseY + 0.14;
        } else if (isDisplaced) {
          clothColor = 0xF9E0D6; rimColor = 0xCF633C; ringColor = 0xCF633C; ringOpacity = 0.78; targetY = tm.baseY + 0.10;
        } else if (isConstraintHit) {
          clothColor = 0xFDF2E6; rimColor = 0xCF633C; ringColor = 0xCF633C; ringOpacity = 0.68; targetY = tm.baseY + 0.09;
        }

        if (isDiffFocused) { ringOpacity = 0.96; targetY = tm.baseY + 0.18; }
        if (isSelected) { rimColor = 0x26201B; ringColor = 0x26201B; ringOpacity = 0.52; targetY = tm.baseY + 0.15; }
        else if (isHovered) { rimColor = 0xCF633C; targetY = Math.max(targetY, tm.baseY + 0.08); }

        tm.cloth.material.color.setHex(clothColor);
        tm.rim.material.color.setHex(rimColor);
        tm.haloRing.material.color.setHex(ringColor);
        tm.haloRing.material.opacity = ringOpacity;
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
        const isNew = !!c && c.newTable === t.id;
        const inPlan = isNew || (!!c && c.displacedTables.includes(t.id));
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
      ...HEATER_POSITIONS.map((h) => ({ pos: new THREE.Vector3(h.x, 3.55, h.z), text: 'Heater', kind: 'warm' })),
      { pos: new THREE.Vector3(16.0, 3.05, 9.4), text: 'Lawn door · cold draught', kind: 'frost' },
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


    const texCanvas = document.createElement('canvas'); texCanvas.width = texCanvas.height = 256;
    const ctx = texCanvas.getContext('2d'); ctx.fillStyle = '#eee6d9'; ctx.fillRect(0,0,256,256);
    for (let i=0;i<6500;i++) { ctx.fillStyle = i%2 ? 'rgba(130,103,71,.035)' : 'rgba(255,255,255,.1)'; ctx.fillRect((i*37)%256,(i*71)%256,2,2); }
    const floorTexture = new THREE.CanvasTexture(texCanvas); floorTexture.colorSpace = THREE.SRGBColorSpace;
    floorTexture.wrapS = floorTexture.wrapT = THREE.RepeatWrapping; floorTexture.repeat.set(12,9); matTravertine.map = floorTexture;
    const timer = new THREE.Timer();
    const sunColorMorning = new THREE.Color(0xFFF6E6);
    const sunColorDusk = new THREE.Color(0xFFBD73);

    function animate() {
      frame = requestAnimationFrame(animate);
      timer.update();
      const dt = Math.min(timer.getDelta(), 0.05);
      const elapsed = timer.getElapsed();

      // Smooth Lighting Mood Transition (Morning <-> Golden Dusk)
      const isDusk = state.lightingMood === 'dusk';
      scene.background.lerp(isDusk ? bgDusk : bgMorning, 0.05);
      scene.fog.color.copy(scene.background);
      sunLight.color.lerp(isDusk ? sunColorDusk : sunColorMorning, 0.05);
      sunLight.intensity += ((isDusk ? 0.58 : 1.15) - sunLight.intensity) * 0.05;
      hemiLight.intensity += ((isDusk ? 0.62 : 0.8) - hemiLight.intensity) * 0.05;
      scene.environmentIntensity += ((isDusk ? 0.36 : 0.45) - scene.environmentIntensity) * 0.05;
      stageWarmLight.intensity += ((isDusk ? 7.2 : 3.0) - stageWarmLight.intensity) * 0.05;

      // Chandelier & Heater glow
      chandelierLights.forEach((lt) => {
        lt.intensity += ((isDusk ? 4.2 : 1.2) - lt.intensity) * 0.05;
      });
      heaterLights.forEach((lt, idx) => {
        const base = isDusk ? 8.5 : 3.6;
        lt.intensity = base + Math.sin(elapsed * 2.8 + idx * 1.7) * 0.45;
      });

      renderer.toneMappingExposure += ((isDusk ? 0.9 : 0.95) - renderer.toneMappingExposure) * 0.05;
      // String lights belong to the evening. The first frames draw them invisibly so their shaders are ready.
      stringGlow += ((isDusk ? 1 : 0) - stringGlow) * 0.05;
      stringLights.visible = stringGlow > 0.01 || warmupFrames > 0;
      if (warmupFrames > 0) warmupFrames--;
      stringBulbMat.opacity = stringGlow * (0.9 + Math.sin(elapsed * 1.7) * 0.06);
      stringWireMat.opacity = stringGlow * 0.55;

      // Smooth Camera Preset Lerp
      if (cameraLerp) {
        camera.position.lerp(cameraLerp.targetPos, 0.075);
        controls.target.lerp(cameraLerp.targetLook, 0.075);
        if (camera.position.distanceTo(cameraLerp.targetPos) < 0.08) cameraLerp = null;
      }
      controls.update();

      // Smooth Table Elevation
      tableMeshes.forEach((tm) => {
        const ty = tm.group.userData.targetY ?? tm.baseY;
        tm.group.position.y += (ty - tm.group.position.y) * 0.14;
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
          dummy.scale.setScalar(twinkle * (isDusk ? 1.25 : 0.9));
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
        breezeRibbons.forEach((r, i) => {
          r.material.opacity = 0.22 + Math.sin(elapsed * 2.2 + i * 1.2) * 0.12;
        });
        doorChevrons.forEach((c, i) => {
          c.material.opacity = c.userData.baseOpacity * (0.72 + Math.sin(elapsed * 2.0 + i * 1.1) * 0.28);
        });
      }

      // Glowing Light Beads Travelling Along 3D Swap Arcs
      animatedArcOrbs.forEach((item) => {
        item.t = (item.t + dt * item.speed) % 1;
        item.curve.getPointAt(item.t, item.mesh.position);
      });

      composer.render();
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
        const factor = Math.max(1.2, 1.48 / camera.aspect);
        CAMERA_PRESETS.glasshouse.pos.set(19*factor,20.5*factor,24*factor);
        if (!cameraLerp) camera.position.copy(CAMERA_PRESETS.glasshouse.pos);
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
    const bloom=new UnrealBloomPass(new THREE.Vector2(container.clientWidth,container.clientHeight),.12,.35,1.1);
    composer.addPass(bloom); composer.addPass(new OutputPass());
    // Lower the bloom resolution, preserving crisp table tags as HTML.
    const observer = new ResizeObserver(fit); observer.observe(container); fit();
    let frame = 0;
    syncVisualHighlights(); refreshLabelMarkup(); animate();
    return {
      setView: goToCamera,
      setMood(mood) { state.lightingMood = mood; },
      setSelection(id) { state.selectedTableId=id; syncVisualHighlights(); refreshLabelMarkup(); },
      setRule(id) { state.activeConstraintId=id; syncVisualHighlights(); refreshLabelMarkup(); },
      // plan: { newTable, moves: [{from, to}] } for a candidate under review, or null
      setCandidate(plan) {
        state.focusedDiffTables = null;
        state.candidate = plan ? { feasible: true, newTable: plan.newTable,
          displacedTables: [...new Set(plan.moves.flatMap(m => [m.from, m.to]))].filter(id => id !== plan.newTable),
          arcs: plan.moves.map(m => ({ from: m.from, to: m.to, color: m.from === plan.newTable ? 0xCF633C : 0xC99A4E })) } : null;
        syncVisualHighlights(); refreshLabelMarkup();
      },
      setFocus(ids) { state.focusedDiffTables = ids; syncVisualHighlights(); refreshLabelMarkup(); },
      setHalos(show) { state.showHalos=show; thermalHalosGroup.visible=show; },
      setLabels(mode) { state.labelMode=mode; refreshLabelMarkup(); },
      updateTables(tables) { tables.forEach(t => { const old=state.tables.find(x=>x.id===t.id); if(old) { old.seated=t.seated; old.parties=t.parties; const tm=tableMeshes.get(t.id); tm?.group.traverse(o=>{if(o.userData.seatIndex !== undefined) o.material=o.userData.seatIndex<t.seated ? matChairOcc : matChairEmpty;}); } }); chairRefs.forEach(c=>{const t=state.tables.find(t=>t.id===c.table);if(t){c.instances.setColorAt(c.index,new THREE.Color(c.seat<t.seated ? 0xdfccb6 : 0xf3ece2));c.instances.instanceColor.needsUpdate=true;}}); refreshLabelMarkup(); },
      zoom(factor) { camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target); controls.update(); },
      dispose() { cancelAnimationFrame(frame); observer.disconnect(); controls.dispose();
        scene.traverse(o=>{ if(o.geometry) o.geometry.dispose(); if(o.material) (Array.isArray(o.material)?o.material:[o.material]).forEach(m=>m.dispose()); });
        composer.dispose(); bloom.dispose(); floorTexture.dispose(); lawnTexture.dispose(); envTex.dispose(); pmremGenerator.dispose(); renderer.dispose(); renderer.domElement.remove(); labelsLayer.replaceChildren(); }
    };
}
