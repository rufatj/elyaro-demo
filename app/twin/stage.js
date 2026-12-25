/* Səhnə: renderer, kamera, işıqlar, gecə/gündüz, post-effektlər (ambient occlusion, bloom, ACES), avtomatik keyfiyyət, kamera uçuşları. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* Duman yalnız üfüqü yumşaldır: bina və yaxın ərazi (kamera ən uzaqda 420 m) dumansız qalır */
const SKY = {
  day: { top: '#5d8fd0', horizon: '#dfe8f0', ground: '#3a4636', fog: '#d3dde6', fogNear: 480, fogFar: 1500, exposure: 0.8 },
  night: { top: '#03060d', horizon: '#18233a', ground: '#06080c', fog: '#0b1220', fogNear: 380, fogFar: 1250, exposure: 1.0 }
};
/* Təkər / touchpad zoom: bir "çıqqıltı" (deltaY ≈ 100) məsafəni ~8% dəyişir, hərəkət hamardır */
const WHEEL_ZOOM_PER_PIXEL = 0.0008;
const WHEEL_DELTA_LIMIT = 120;
const WHEEL_ZOOM_EASE = 11;

/* Keyfiyyət pillələri: FPS düşəndə ardıcıl aşağı salınır */
const QUALITY_LEVELS = [
  { name: 'Ən yüksək (AO)', pixelRatio: 2, ambientOcclusion: true, bloom: true, antialias: 4 },
  { name: 'Yüksək', pixelRatio: 1.5, ambientOcclusion: false, bloom: true, antialias: 2 },
  { name: 'Orta', pixelRatio: 1, ambientOcclusion: false, bloom: true, antialias: 2 },
  /* PERF-10: "Aşağı" pillədə bloom da sönür. Bloom açıq olanda bütün kompozitor zənciri işləyir; 1366×768-də 44 → 55 FPS.
     Avtomatik keyfiyyət yalnız FPS düşəndə bu pilləyə enir, yəni zəif noutbukda real addım olur. */
  { name: 'Aşağı', pixelRatio: 1, ambientOcclusion: false, bloom: false, antialias: 0 },
  /* PERF-5: ən aşağı pillədə post-effekt zənciri (HalfFloat hədəf + OutputPass) tamamilə keçilir: birbaşa ekrana render */
  { name: 'Ən aşağı', pixelRatio: 0.85, ambientOcclusion: false, bloom: false, antialias: 0, direct: true }
];

export class Stage {
  constructor(host) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    /* Səhnə əsasən statikdir: kölgə xəritəsi yalnız dəyişiklik olanda yenilənir */
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.info.autoReset = false;
    host.appendChild(this.renderer.domElement);

    this.labelRenderer = new CSS2DRenderer();
    Object.assign(this.labelRenderer.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
    host.appendChild(this.labelRenderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.5, 2000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.07, autoRotate: false, autoRotateSpeed: 0.45, maxPolarAngle: Math.PI * 0.485, minDistance: 6, maxDistance: 420, screenSpacePanning: true, zoomToCursor: true });
    /* W1-4: təkər kursora doğru yaxınlaşdırır (r160 OrbitControls.zoomToCursor). Sürüşdürmə hədəfi ərazidən
       çıxmasın və kamera yerin altına düşməsin: hər dəyişiklikdən sonra yumşaq sərhəd */
    this.panLimits = { radius: 260, minTargetY: -14, maxTargetY: 120, minCameraY: 0.8 };
    this.controls.addEventListener('change', () => this.clampCamera());
    /* r160 OrbitControls təkər deltasını (devicePixelRatio | 0)-a bölür: brauzer miqyası 100%-dən az olanda bu 0 olur və
       kamera bir çıqqıltıdan ən yaxına / ən uzağa "atılır" (touchpad-da gedib-gəlir). Təkəri özümüz idarə edirik:
       delta normallaşdırılır və məhdudlaşdırılır, zoom kursorun altındakı nöqtəyə doğru və hamar olur.
       Toxunma ekranında iki barmaq (pinch) OrbitControls-da qalır. */
    this.wheelZoom = null;
    host.addEventListener('wheel', (event) => this.onWheel(event), { capture: true, passive: false });

    const environmentGenerator = new THREE.PMREMGenerator(this.renderer);
    this.dayEnvironment = environmentGenerator.fromScene(new RoomEnvironment(this.renderer), 0.04).texture;

    this.hemisphere = new THREE.HemisphereLight('#dbe8ff', '#3b4433', 0.55);
    this.scene.add(this.hemisphere);
    this.sun = new THREE.DirectionalLight('#fff1dc', 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target);
    this.fill = new THREE.DirectionalLight('#a9c8ff', 0.45);
    this.fill.position.set(-80, 50, -60);
    this.scene.add(this.fill);

    this.skyUniforms = { topColor: { value: new THREE.Color() }, horizonColor: { value: new THREE.Color() }, groundColor: { value: new THREE.Color() } };
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(1200, 32, 16), new THREE.ShaderMaterial({
      uniforms: this.skyUniforms, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec3 vWorld; void main(){ vWorld = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 topColor; uniform vec3 horizonColor; uniform vec3 groundColor; varying vec3 vWorld;
        void main(){ float h = vWorld.y; vec3 c = h > 0.0 ? mix(horizonColor, topColor, pow(smoothstep(0.0, 0.65, h), 0.8)) : mix(horizonColor, groundColor, smoothstep(0.0, 0.08, -h)); gl_FragColor = vec4(c, 1.0); }`
    }));
    skyDome.renderOrder = -10;
    this.scene.add(skyDome);
    this.stars = this.createStars();
    this.scene.add(this.stars);
    this.sunBody = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), new THREE.MeshBasicMaterial({ color: '#fff3a6', fog: false, depthTest: false, toneMapped: false }));
    this.moonBody = new THREE.Mesh(new THREE.SphereGeometry(8, 24, 16), new THREE.MeshBasicMaterial({ color: '#dbe7ff', fog: false, depthTest: false, toneMapped: false }));
    this.sunBody.renderOrder = -1;
    this.moonBody.renderOrder = -1;
    this.scene.add(this.sunBody, this.moonBody);

    /* Post-effektlər: MSAA-lı HDR hədəf → AO → bloom → ACES + sRGB */
    const renderTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, renderTarget);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.ambientOcclusionPass = new GTAOPass(this.scene, this.camera, 1, 1);
    this.ambientOcclusionPass.output = GTAOPass.OUTPUT.Default;
    this.ambientOcclusionPass.blendIntensity = 0.85;
    this.ambientOcclusionPass.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.4, thickness: 1.2, scale: 1.0, samples: 8 });
    this.ambientOcclusionPass.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, rings: 2, samples: 8 });
    this.composer.addPass(this.ambientOcclusionPass);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.45, 0.9);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.effectsEnabled = true;
    this.isNight = false;
    /* ?quality=0..4 — keyfiyyəti sabitləyir (təqdimat və ekran şəkilləri üçün), avtomatik endirmə söndürülür */
    const fixedQuality = new URLSearchParams(window.location.search).get('quality');
    this.autoQuality = fixedQuality === null;
    this.qualityIndex = fixedQuality === null ? 1 : Math.min(Math.max(Number(fixedQuality) || 0, 0), QUALITY_LEVELS.length - 1);
    this.frameTimes = [];
    this.failedLevels = new Set();
    this.lastQualityChange = 0;
    this.fps = 60;
    this.cameraFlight = null;
    this.onQualityChange = null;
    this.setNight(false);
    this.applyQuality();
    this.resize();
    new ResizeObserver(() => this.scheduleResize()).observe(host);
  }

  createStars() {
    const count = 900;
    const positions = new Float32Array(count * 3);
    let seed = 3;
    function random() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
    for (let index = 0; index < count; index += 1) {
      const theta = random() * Math.PI * 2;
      const phi = Math.acos(0.15 + random() * 0.85);
      positions[index * 3] = 1000 * Math.sin(phi) * Math.cos(theta);
      positions[index * 3 + 1] = 1000 * Math.cos(phi);
      positions[index * 3 + 2] = 1000 * Math.sin(phi) * Math.sin(theta);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const stars = new THREE.Points(geometry, new THREE.PointsMaterial({ color: '#cfd8ff', size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.8 }));
    /* Ulduzlar həmişə səhnədədir və gündüz yalnız opacity 0 olur: ilk gecədə şeyder kompilyasiyası (~80 ms) olmur */
    stars.material.opacity = 0;
    return stars;
  }

  fitShadowToBuilding(width, depth, height) {
    const span = Math.max(width, depth, height) * 0.85 + 20;
    const shadowCamera = this.sun.shadow.camera;
    shadowCamera.left = -span; shadowCamera.right = span; shadowCamera.top = span; shadowCamera.bottom = -span;
    shadowCamera.near = 1; shadowCamera.far = span * 5;
    shadowCamera.updateProjectionMatrix();
    this.sunDistance = span * 2;
    this.positionSun();
  }
  positionSun() {
    const distance = this.sunDistance || 150;
    if (this.isNight) { this.sun.position.set(-distance * 0.5, distance * 0.9, distance * 0.35); }
    else { this.sun.position.set(distance * 0.55, distance * 0.95, distance * 0.6); }
    this.sun.target.position.set(0, 0, 0);
    const direction = this.sun.position.clone().normalize().multiplyScalar(700);
    this.sunBody.position.copy(direction);
    this.moonBody.position.copy(direction).multiplyScalar(-1);
    this.sunBody.visible = !this.isNight;
    this.moonBody.visible = this.isNight;
  }

  setNight(isNight) {
    this.isNight = isNight;
    const palette = isNight ? SKY.night : SKY.day;
    this.skyUniforms.topColor.value.set(palette.top);
    this.skyUniforms.horizonColor.value.set(palette.horizon);
    this.skyUniforms.groundColor.value.set(palette.ground);
    this.scene.fog = new THREE.Fog(palette.fog, palette.fogNear, palette.fogFar);
    this.renderer.toneMappingExposure = palette.exposure;
    this.setEnvironmentLight(!isNight);
    this.stars.material.opacity = isNight ? 0.8 : 0;
    this.sun.color.set(isNight ? '#8fa8ff' : '#fff1dc');
    this.sun.intensity = isNight ? 0.55 : 1.9;
    this.hemisphere.color.set(isNight ? '#2a3a66' : '#dbe8ff');
    this.hemisphere.groundColor.set(isNight ? '#0a0c10' : '#3b4433');
    this.hemisphere.intensity = isNight ? 0.6 : 0.4;
    this.fill.intensity = isNight ? 0.12 : 0.45;
    this.bloomPass.strength = isNight ? 0.55 : 0.35;
    this.bloomPass.threshold = isNight ? 0.8 : 1.15;
    this.positionSun();
    this.renderer.shadowMap.needsUpdate = true;
  }

  /* Real günəş mövqeyi (playback): səma, işıq, duman, ekspozisiya və kölgələr günəşin hündürlüyünə görə hamar dəyişir.
     altitude/azimuth — dərəcə (azimut şimaldan saat əqrəbi ilə); northOffset — binanın şimal istiqaməti (−z oxuna nisbətən, dərəcə) */
  /* Gündüz IBL işığı. scene.environment-i null ⇄ xəritə arasında dəyişmək bütün MeshStandardMaterial-ların
     şeyderini yenidən kompilyasiya edirdi (gün dövrü sürgüsündə ~2 s donma). Xəritə həmişə qalır; gecə yalnız
     envMapIntensity = 0 olur (uniform, kompilyasiya yoxdur). r160-da scene.environmentIntensity yoxdur. */
  setEnvironmentLight(on) {
    if (!this.dayEnvironment) { return; }
    if (this.scene.environment !== this.dayEnvironment) { this.scene.environment = this.dayEnvironment; this.environmentOn = undefined; }
    if (this.environmentOn === on) { return; }
    this.environmentOn = on;
    this.scene.traverse((object) => {
      const materials = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
      for (const material of materials) {
        if (!('envMapIntensity' in material)) { continue; }
        if (material.userData.dayEnvMapIntensity === undefined) { material.userData.dayEnvMapIntensity = material.envMapIntensity; }
        material.envMapIntensity = on ? material.userData.dayEnvMapIntensity : 0;
      }
    });
  }
  setSolar(altitude, azimuth, northOffset = 0) {
    const day = Math.max(0, Math.min(1, (altitude + 6) / 12));
    const t = day * day * (3 - 2 * day);
    const twilight = Math.max(0, 1 - Math.abs(altitude) / 7);
    const mix = (from, to, amount) => new THREE.Color(from).lerp(new THREE.Color(to), amount);
    const top = mix(SKY.night.top, SKY.day.top, t);
    const horizon = mix(SKY.night.horizon, SKY.day.horizon, t).lerp(new THREE.Color('#f2a35e'), twilight * 0.65);
    this.skyUniforms.topColor.value.copy(top);
    this.skyUniforms.horizonColor.value.copy(horizon);
    this.skyUniforms.groundColor.value.copy(mix(SKY.night.ground, SKY.day.ground, t));
    const fogColor = mix(SKY.night.fog, SKY.day.fog, t).lerp(new THREE.Color('#d9a27a'), twilight * 0.35);
    if (this.scene.fog) {
      this.scene.fog.color.copy(fogColor);
      this.scene.fog.near = SKY.night.fogNear + (SKY.day.fogNear - SKY.night.fogNear) * t;
      this.scene.fog.far = SKY.night.fogFar + (SKY.day.fogFar - SKY.night.fogFar) * t;
    }
    this.renderer.toneMappingExposure = SKY.night.exposure + (SKY.day.exposure - SKY.night.exposure) * t;
    this.setEnvironmentLight(t > 0.35);
    this.stars.material.opacity = 0.8 * (1 - t);
    /* Günəş yuxarıdadırsa — günəş işığı (aşağıda isti rəng), gecə — zəif ay işığı */
    const sunUp = altitude > -2;
    const angle = (azimuth + northOffset) * Math.PI / 180;
    const elevation = Math.max(altitude, 4) * Math.PI / 180;
    const distance = this.sunDistance || 150;
    if (sunUp) {
      this.sun.position.set(Math.sin(angle) * Math.cos(elevation) * distance, Math.sin(elevation) * distance, -Math.cos(angle) * Math.cos(elevation) * distance);
      this.sun.color.copy(mix('#ffb36b', '#fff1dc', Math.min(1, Math.max(0, altitude / 25))));
      this.sun.intensity = 0.25 + 1.65 * t;
    } else {
      this.sun.position.set(-distance * 0.5, distance * 0.9, distance * 0.35);
      this.sun.color.set('#8fa8ff');
      this.sun.intensity = 0.55;
    }
    const bodyElevation = altitude * Math.PI / 180;
    const sunDirection = new THREE.Vector3(Math.sin(angle) * Math.cos(bodyElevation), Math.sin(bodyElevation), -Math.cos(angle) * Math.cos(bodyElevation)).multiplyScalar(700);
    this.sunBody.position.copy(sunDirection);
    this.moonBody.position.copy(sunDirection).multiplyScalar(-1);
    this.sunBody.visible = altitude > -5;
    this.moonBody.visible = altitude < 5;
    const horizonScale = 1 + Math.max(0, 1 - Math.abs(altitude) / 10) * 0.35;
    this.sunBody.scale.setScalar(horizonScale);
    this.moonBody.scale.setScalar(1.05);
    this.sun.target.position.set(0, 0, 0);
    this.hemisphere.color.copy(mix('#2a3a66', '#dbe8ff', t));
    this.hemisphere.groundColor.copy(mix('#0a0c10', '#3b4433', t));
    this.hemisphere.intensity = 0.6 - 0.2 * t;
    this.fill.intensity = 0.12 + 0.33 * t;
    this.bloomPass.strength = 0.55 - 0.2 * t;
    this.bloomPass.threshold = 0.8 + 0.35 * t;
    this.isNight = t < 0.35;
    const key = Math.round(altitude * 2) + '|' + Math.round(azimuth * 2);
    if (key !== this.lastSolarKey) { this.lastSolarKey = key; this.renderer.shadowMap.needsUpdate = true; }
    return { daylight: t, isNight: this.isNight };
  }

  clampCamera() {
    const { target } = this.controls;
    const camera = this.camera.position;
    const limits = this.panLimits;
    const horizontal = Math.hypot(target.x, target.z);
    if (horizontal > limits.radius) {
      const factor = limits.radius / horizontal;
      const shiftX = target.x * factor - target.x; const shiftZ = target.z * factor - target.z;
      target.x += shiftX; target.z += shiftZ; camera.x += shiftX; camera.z += shiftZ;
    }
    if (target.y < limits.minTargetY) { const shift = limits.minTargetY - target.y; target.y += shift; camera.y += shift; }
    if (target.y > limits.maxTargetY) { const shift = limits.maxTargetY - target.y; target.y += shift; camera.y += shift; }
    if (camera.y < limits.minCameraY) { const shift = limits.minCameraY - camera.y; camera.y += shift; target.y += shift; }
  }
  setEffectsEnabled(enabled) {
    this.effectsEnabled = enabled;
    this.applyQuality();
  }
  /* Parametrlər → Effektlər (settings.js): istifadəçinin seçimi keyfiyyət pilləsinin üstündə "tavan"dır.
     Kölgə və parıltı pillə icazə verəndə və istifadəçi açıq saxlayanda işləyir; AO yalnız istifadəçi açanda (pillə ≤ 2). */
  setFeatures(features) {
    this.features = { ...(this.features || {}), ...features };
    if (this.stars) { this.stars.material.visible = this.features.stars !== false; }
    this.applyQuality();
  }
  applyQuality() {
    const level = QUALITY_LEVELS[this.qualityIndex];
    const effects = this.effectsEnabled;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, effects ? level.pixelRatio : 1));
    const features = this.features || {};
    this.ambientOcclusionPass.enabled = effects && (features.ambientOcclusion === undefined ? level.ambientOcclusion : features.ambientOcclusion && this.qualityIndex <= 2);
    this.bloomPass.enabled = effects && level.bloom && features.bloom !== false;
    const samples = effects ? level.antialias : 0;
    for (const target of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (target.samples !== samples) { target.samples = samples; target.dispose(); }
    }
    /* Kölgələr keyfiyyət pilləsindən ASILI DEYİL: onları açıb-söndürmək bütün şeyderləri yenidən yığdırır (Vega 10-da
       ~6 saniyə donma). Yalnız istifadəçinin özü söndürəndə (Parametrlər / effektlər) dəyişir. */
    const shadows = effects && features.shadows !== false;
    if (this.renderer.shadowMap.enabled !== shadows) {
      this.renderer.shadowMap.enabled = shadows;
      this.sun.castShadow = shadows;
      this.scene.traverse((object) => { if (object.material && object.material.isMaterial) { object.material.needsUpdate = true; } });
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.resize();
    if (this.onQualityChange) { this.onQualityChange(this.qualityLabel()); }
  }
  qualityLabel() { return this.effectsEnabled ? QUALITY_LEVELS[this.qualityIndex].name : 'Effektlər sönülü'; }

  /* Avtomatik keyfiyyət: son 2 saniyənin orta FPS-i 40-dan aşağıdırsa bir pillə endir, 58-dən yuxarıdırsa (uzun müddət) qaldır */
  markActivity() { this.lastActivity = performance.now(); }
  trackFrame(now, deltaSeconds) {
    /* Kamera uçuşu və səhnənin yenidən qurulması zamanı qısa düşüşlər keyfiyyət qərarına təsir etməsin */
    if (this.cameraFlight || now - (this.lastActivity || 0) < 1500) { return; }
    this.frameTimes.push(deltaSeconds);
    if (this.frameTimes.length > 120) { this.frameTimes.shift(); }
    const sorted = [...this.frameTimes].sort((first, second) => first - second);
    const median = sorted[Math.floor(sorted.length / 2)];
    this.fps = 1 / Math.max(median, 1e-4);
    if (now - this.lastQualityChange > 45000) { this.failedLevels.clear(); }
    if (!this.autoQuality || !this.effectsEnabled || this.frameTimes.length < 90 || now - this.lastQualityChange < 2500 || document.hidden) { return; }
    if (this.fps < 40 && this.qualityIndex < QUALITY_LEVELS.length - 1) {
      this.failedLevels.add(this.qualityIndex);
      this.qualityIndex += 1; this.lastQualityChange = now; this.frameTimes = []; this.applyQuality();
    } else if (this.fps > 57 && this.qualityIndex > 0 && !this.failedLevels.has(this.qualityIndex - 1) && now - this.lastQualityChange > 10000) {
      this.qualityIndex -= 1; this.lastQualityChange = now; this.frameTimes = []; this.applyQuality();
    }
  }

  /* Panel yığılıb-açılanda ölçü bir neçə dəfə dəyişir. GPU buferlərini (MSAA, parıltı) hər dəfə yenidən qurmaq donma
     yaradırdı: əvvəl kadr yalnız CSS ilə uyğunlaşdırılır, buferlər ölçü dayanandan sonra BİR dəfə qurulur. Gizli tabda
     (ölçü 0) buferlər saxlanılır. */
  scheduleResize() {
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    clearTimeout(this.resizeTimer);
    if (width < 2 || height < 2) { return; }
    if (!(this.bufferWidth > 1)) { this.resize(); return; }              /* ilk görünüş: dərhal */
    this.markActivity();                                                 /* avtomatik keyfiyyət buna görə enməsin */
    this.renderer.domElement.style.width = width + 'px';
    this.renderer.domElement.style.height = height + 'px';
    this.labelRenderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (width === this.bufferWidth && height === this.bufferHeight) { return; }
    this.resizeTimer = setTimeout(() => { this.markActivity(); this.resize(); }, 220);
  }

  resize() {
    const width = Math.max(this.host.clientWidth, 1);
    const height = Math.max(this.host.clientHeight, 1);
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = width + 'px';
    this.renderer.domElement.style.height = height + 'px';
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(width, height);
    this.labelRenderer.setSize(width, height);
    this.bufferWidth = width;
    this.bufferHeight = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  flyTo(position, target, durationMs) {
    this.wheelZoom = null;
    this.cameraFlight = { fromPosition: this.camera.position.clone(), fromTarget: this.controls.target.clone(), toPosition: position.clone(), toTarget: target.clone(), start: performance.now(), duration: durationMs || 1300 };
  }
  isFlying() { return Boolean(this.cameraFlight); }

  onWheel(event) {
    if (!this.controls.enabled || !this.controls.enableZoom) { return; }
    event.preventDefault();
    event.stopPropagation();
    let delta = event.deltaY;
    if (event.deltaMode === 1) { delta *= 33; } else if (event.deltaMode === 2) { delta *= 400; }
    if (event.ctrlKey) { delta *= 2; }                       /* touchpad pinch: kiçik deltalar */
    delta = Math.max(-WHEEL_DELTA_LIMIT, Math.min(WHEEL_DELTA_LIMIT, delta));
    if (!delta) { return; }
    this.cameraFlight = null;
    this.controls.autoRotate = false;
    this.markActivity();
    const distance = this.camera.position.distanceTo(this.controls.target);
    const goal = (this.wheelZoom ? this.wheelZoom.goal : distance) * Math.exp(delta * WHEEL_ZOOM_PER_PIXEL);
    /* Yaxınlaşma kursora doğru, uzaqlaşma isə mərkəzdən: bina kadrdan "qaçmır" */
    const anchor = delta < 0 ? this.cursorAnchor(event) : this.controls.target.clone();
    this.wheelZoom = { goal: Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, goal)), anchor };
  }

  /* Kursorun altındakı nöqtə (hədəfdən keçən, baxışa perpendikulyar müstəvidə): zoom bu nöqtəyə doğru gedir */
  cursorAnchor(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(pointer, this.camera);
    const normal = this.camera.getWorldDirection(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, this.controls.target);
    const anchor = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    return anchor || this.controls.target.clone();
  }

  applyWheelZoom(deltaSeconds) {
    const zoom = this.wheelZoom;
    const distance = this.camera.position.distanceTo(this.controls.target);
    const next = distance + (zoom.goal - distance) * (1 - Math.exp(-WHEEL_ZOOM_EASE * deltaSeconds));
    if (Math.abs(zoom.goal - next) < 0.02) { this.wheelZoom = null; }
    const scale = next / distance;
    /* Kamera və hədəf lövbər nöqtəsinə nisbətən eyni miqyasla: kursorun altındakı yer yerində qalır */
    this.camera.position.sub(zoom.anchor).multiplyScalar(scale).add(zoom.anchor);
    this.controls.target.sub(zoom.anchor).multiplyScalar(scale).add(zoom.anchor);
    this.clampCamera();
  }

  update(now) {
    const deltaSeconds = Math.min(((now - (this.lastUpdate || now)) / 1000) || 0.016, 0.1);
    this.lastUpdate = now;
    if (this.wheelZoom && !this.cameraFlight) { this.applyWheelZoom(deltaSeconds); }
    if (this.cameraFlight) {
      const flight = this.cameraFlight;
      const progress = Math.min((now - flight.start) / flight.duration, 1);
      const eased = progress < 0.5 ? 4 * progress ** 3 : 1 - Math.pow(-2 * progress + 2, 3) / 2;
      this.camera.position.lerpVectors(flight.fromPosition, flight.toPosition, eased);
      /* Uzun uçuşlarda kamera bir az yuxarı qalxır — "uçuş" hissi */
      const arc = Math.sin(progress * Math.PI) * flight.fromPosition.distanceTo(flight.toPosition) * 0.12;
      this.camera.position.y += arc;
      this.controls.target.lerpVectors(flight.fromTarget, flight.toTarget, eased);
      if (progress >= 1) { this.cameraFlight = null; }
    }
    this.controls.update();
  }

  render() {
    if (this.host.clientWidth === 0 || this.host.clientHeight === 0) { return; }
    /* PERF-9: AO və bloom sönülüdürsə ("Zəif kompüter", avtomatik endirmə, Parıltı sönülü) kompozitor heç bir effekt əlavə etmir,
       amma HalfFloat MSAA hədəf + OutputPass kadra ~5–7 ms qatır. Onda birbaşa ekrana render: görüntü eynidir (tone mapping
       və sRGB rendererin özündədir, kətan antialias-lıdır). */
    const postEffects = this.ambientOcclusionPass.enabled || this.bloomPass.enabled;
    if (this.effectsEnabled && !QUALITY_LEVELS[this.qualityIndex].direct && postEffects) { this.composer.render(); } else { this.renderer.render(this.scene, this.camera); }
    /* PERF-8: CSS2D etiketləri hər çağırışda bütün səhnəni (~6 000 obyekt) gəzir və DOM-u yeniləyir: 2,5–4 ms. İndi iki kadrdan
       birində (60 FPS-də 30 dəfə/s): gözlə görünən fərq yoxdur, kadr vaxtı ~1,5–2 ms azalır. */
    this.labelFrame = (this.labelFrame || 0) + 1;
    if (this.labelFrame % 2 === 1) { this.labelRenderer.render(this.scene, this.camera); }
  }
}
