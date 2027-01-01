/* ============================================================
   R_OHARA — MAIN APPLICATION LOGIC
   ============================================================ */

/* ---------- IndexedDB BLOB STORAGE ---------- */
const DB_NAME = 'rohara_db';
const DB_VERSION = 1;
const STORE_MEDIA = 'media';
const STORE_DATA = 'appdata';

let db = null;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const d = e.target.result;
      if (!d.objectStoreNames.contains(STORE_MEDIA)) {
        d.createObjectStore(STORE_MEDIA, { keyPath: 'key' });
      }
      if (!d.objectStoreNames.contains(STORE_DATA)) {
        d.createObjectStore(STORE_DATA, { keyPath: 'key' });
      }
    };
    req.onsuccess = (e) => { db = e.target.result; resolve(db); };
    req.onerror = (e) => reject(e.target.error);
  });
}

function idbPut(store, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = (e) => reject(e.target.error);
  });
}
function idbGet(store, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = (e) => reject(e.target.error);
  });
}
function idbDelete(store, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = (e) => reject(e.target.error);
  });
}
function idbGetAll(store) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = (e) => reject(e.target.error);
  });
}
function idbClear(store) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = (e) => reject(e.target.error);
  });
}

/* Blob URL registry (to revoke and avoid leaks) */
const blobUrls = new Map();
function makeBlobUrl(key, blob) {
  if (blobUrls.has(key)) {
    URL.revokeObjectURL(blobUrls.get(key));
    blobUrls.delete(key);
  }
  const url = URL.createObjectURL(blob);
  blobUrls.set(key, url);
  return url;
}
async function getMediaUrl(key) {
  if (!key) return null;
  if (blobUrls.has(key)) return blobUrls.get(key);
  const rec = await idbGet(STORE_MEDIA, key);
  if (!rec || !rec.blob) return null;
  return makeBlobUrl(key, rec.blob);
}

/* ---------- APP STATE ---------- */
let appState = {
  splashKey: null,
  options: [null, null, null, null], // each: { title, menuVideoKey, bgmKey }
  playMode: false,
  currentChapter: 0,
  scenesByChapter: [[], [], [], []],
  // gameplay runtime
  currentSceneIndex: 0,
  bgmPausedAt: 0,
  fitMode: 'contain', // 'contain' | 'cover'
  typing: false,
  typewriterTimer: null,
  fullDialogue: '',
  uiHidden: false,
};

const DEFAULT_OPTIONS = () => ([
  { title: 'Chapter 1', menuVideoKey: null, bgmKey: null },
  { title: 'Chapter 2', menuVideoKey: null, bgmKey: null },
  { title: 'Chapter 3', menuVideoKey: null, bgmKey: null },
  { title: 'Chapter 4', menuVideoKey: null, bgmKey: null },
]);

/* ---------- ELEMENT HELPERS ---------- */
const $ = (id) => document.getElementById(id);
const $$ = (sel, root) => (root || document).querySelectorAll(sel);

function showScreen(id) {
  $$('.screen').forEach(s => s.classList.remove('active'));
  const el = $(id);
  if (el) el.classList.add('active');
}

let toastTimer = null;
function toast(msg, ms = 2200) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

function uid(prefix = 'id') {
  return prefix + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

/* ============================================================
   PERSISTENCE
   ============================================================ */
async function saveState() {
  await idbPut(STORE_DATA, { key: 'appState', value: {
    splashKey: appState.splashKey,
    options: appState.options,
    playMode: appState.playMode,
    scenesByChapter: appState.scenesByChapter,
    fitMode: appState.fitMode,
  }});
}

async function loadState() {
  const rec = await idbGet(STORE_DATA, 'appState');
  if (rec && rec.value) {
    const v = rec.value;
    appState.splashKey = v.splashKey || null;
    appState.options = v.options || DEFAULT_OPTIONS();
    if (appState.options.length < 4) {
      while (appState.options.length < 4) appState.options.push({ title: 'Chapter ' + (appState.options.length + 1), menuVideoKey: null, bgmKey: null });
    }
    appState.playMode = !!v.playMode;
    appState.scenesByChapter = v.scenesByChapter || [[], [], [], []];
    if (appState.scenesByChapter.length < 4) {
      while (appState.scenesByChapter.length < 4) appState.scenesByChapter.push([]);
    }
    appState.fitMode = v.fitMode || 'contain';
  } else {
    appState.options = DEFAULT_OPTIONS();
    appState.scenesByChapter = [[], [], [], []];
  }
}

/* ============================================================
   SPLASH SCREEN
   ============================================================ */
async function initSplash() {
  const bg = $('splashBg');
  if (appState.splashKey) {
    const url = await getMediaUrl(appState.splashKey);
    if (url) bg.style.backgroundImage = `url("${url}")`;
  }
  // Animate loading bar
  const bar = $('loadingBar');
  let pct = 0;
  const iv = setInterval(() => {
    pct += Math.random() * 18 + 6;
    if (pct >= 100) {
      pct = 100;
      clearInterval(iv);
      $('tapToStartBtn').classList.remove('hidden');
    }
    bar.style.width = pct + '%';
  }, 180);
}

$('tapToStartBtn').addEventListener('click', async () => {
  // Unlock audio context by playing a silent tick
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') await ctx.resume();
    ctx.close();
  } catch (e) {}
  await enterMenu();
});

/* ============================================================
   MAIN MENU CAROUSEL
   ============================================================ */
let carouselIndex = 0;
let cardVideos = [];

async function enterMenu() {
  await buildMenu();
  showScreen('menuScreen');
  applyPlayModeUI();
  setActiveCard(0, false);
}

async function buildMenu() {
  const track = $('carouselTrack');
  track.innerHTML = '';
  cardVideos = [];

  // Revoke old URLs
  // (kept in blobUrls map; fine)

  for (let i = 0; i < 4; i++) {
    const opt = appState.options[i];
    const card = document.createElement('div');
    card.className = 'menu-card';
    card.dataset.index = i;

    // Video
    const videoKey = opt.menuVideoKey;
    let vidUrl = null;
    if (videoKey) vidUrl = await getMediaUrl(videoKey);

    if (vidUrl) {
      const video = document.createElement('video');
      video.src = vidUrl;
      video.loop = true;
      video.playsInline = true;
      video.muted = true;
      video.preload = 'auto';
      video.setAttribute('webkit-playsinline', '');
      card.appendChild(video);
      cardVideos[i] = video;
    } else {
      const fb = document.createElement('div');
      fb.className = 'menu-card-fallback';
      fb.textContent = '🎬';
      card.appendChild(fb);
      cardVideos[i] = null;
    }

    // Title overlay
    const title = document.createElement('div');
    title.className = 'menu-card-title';
    title.textContent = opt.title || ('Chapter ' + (i + 1));
    card.appendChild(title);

    // Mute button
    const muteBtn = document.createElement('button');
    muteBtn.className = 'menu-card-mute';
    muteBtn.textContent = '🔇';
    muteBtn.dataset.muted = 'true';
    muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleCardMute(i, muteBtn);
    });
    card.appendChild(muteBtn);

    // Play button
    const playBtn = document.createElement('button');
    playBtn.className = 'menu-card-play';
    playBtn.textContent = 'PLAY ▶';
    playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      startChapter(i);
    });
    card.appendChild(playBtn);

    card.addEventListener('click', () => {
      if (carouselIndex !== i) {
        setActiveCard(i, true);
      } else {
        startChapter(i);
      }
    });

    track.appendChild(card);
  }

  // Dots
  const dots = $('carouselDots');
  dots.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const d = document.createElement('div');
    d.className = 'carousel-dot';
    if (i === 0) d.classList.add('active');
    dots.appendChild(d);
  }

  positionCarousel(0);
  initCarouselSwipe();
}

let cardMutedState = [false, false, false, false]; // user mute override

function toggleCardMute(index, btn) {
  const video = cardVideos[index];
  if (!video) return;
  const isMuted = btn.dataset.muted === 'true';
  if (isMuted) {
    // Unmute — but only allowed if this card is the active one
    if (index !== carouselIndex) {
      toast('Center this card first to unmute');
      return;
    }
    video.muted = false;
    btn.dataset.muted = 'false';
    btn.textContent = '🔊';
    cardMutedState[index] = false;
  } else {
    video.muted = true;
    btn.dataset.muted = 'true';
    btn.textContent = '🔇';
    cardMutedState[index] = true;
  }
}

function positionCarousel(index) {
  const track = $('carouselTrack');
  const cards = track.querySelectorAll('.menu-card');
  if (!cards.length) return;
  const card = cards[0];
  const cardWidth = card.offsetWidth;
  const gap = 16;
  const viewportWidth = window.innerWidth;
  const offset = (viewportWidth / 2) - (cardWidth / 2) - index * (cardWidth + gap);
  track.style.transform = `translateX(${offset}px)`;
}

function setActiveCard(index, userSwipe) {
  carouselIndex = index;
  const track = $('carouselTrack');
  const cards = track.querySelectorAll('.menu-card');
  cards.forEach((c, i) => {
    c.classList.toggle('active', i === index);
  });
  // Dots
  const dots = $('carouselDots').querySelectorAll('.carousel-dot');
  dots.forEach((d, i) => d.classList.toggle('active', i === index));

  positionCarousel(index);

  // Audio isolation: only active card plays sound, others muted
  cardVideos.forEach((v, i) => {
    if (!v) return;
    v.muted = true;
    if (i === index) {
      // Only unmute if user hasn't muted this card
      const muteBtn = cards[i].querySelector('.menu-card-mute');
      if (muteBtn && muteBtn.dataset.muted === 'false') {
        v.muted = false;
      } else {
        v.muted = true;
      }
      v.play().catch(() => {});
    } else {
      // Pause background cards? Keep playing muted for seamless loop
      v.play().catch(() => {});
    }
  });
}

let swipeStartX = 0;
let swipeStartY = 0;
let swipeTracking = false;

function initCarouselSwipe() {
  const vp = document.querySelector('.carousel-viewport');
  vp.addEventListener('touchstart', (e) => {
    swipeStartX = e.touches[0].clientX;
    swipeStartY = e.touches[0].clientY;
    swipeTracking = true;
  }, { passive: true });

  vp.addEventListener('touchend', (e) => {
    if (!swipeTracking) return;
    swipeTracking = false;
    const dx = e.changedTouches[0].clientX - swipeStartX;
    const dy = e.changedTouches[0].clientY - swipeStartY;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0 && carouselIndex < 3) {
        setActiveCard(carouselIndex + 1, true);
      } else if (dx > 0 && carouselIndex > 0) {
        setActiveCard(carouselIndex - 1, true);
      }
    }
  }, { passive: true });
}

window.addEventListener('resize', () => {
  positionCarousel(carouselIndex);
});

/* ============================================================
   CHAPTER / GAMEPLAY ENGINE
   ============================================================ */
let activeBgm = null; // the audio element
let currentBgmKey = null;

async function startChapter(chapterIndex) {
  appState.currentChapter = chapterIndex;
  appState.currentSceneIndex = 0;

  // Stop menu videos (silence all)
  cardVideos.forEach(v => { if (v) { try { v.pause(); } catch(e){} } });

  // Stop any previous BGM
  const bgmEl = $('bgmAudio');
  bgmEl.pause();
  bgmEl.currentTime = 0;

  await setupChapterBgm(chapterIndex);

  showScreen('gameScreen');
  appState.uiHidden = false;
  $('gameScreen').classList.remove('ui-hidden');
  $('tapRestoreZone').classList.add('hidden');

  // Apply saved fit mode
  applyFitMode();

  await renderScene(appState.currentSceneIndex, true);
}

async function setupChapterBgm(chapterIndex) {
  const bgmEl = $('bgmAudio');
  const opt = appState.options[chapterIndex];
  const key = opt.bgmKey;
  currentBgmKey = key;
  if (key) {
    const url = await getMediaUrl(key);
    if (url) {
      bgmEl.src = url;
      bgmEl.loop = true;
      bgmEl.volume = 0.85;
    } else {
      bgmEl.removeAttribute('src');
    }
  } else {
    bgmEl.removeAttribute('src');
  }
}

/* Render a scene */
async function renderScene(sceneIndex, firstTime = false) {
  const chapter = appState.currentChapter;
  const scenes = appState.scenesByChapter[chapter] || [];
  if (sceneIndex < 0 || sceneIndex >= scenes.length) {
    toast('End of chapter');
    return;
  }
  appState.currentSceneIndex = sceneIndex;
  const scene = scenes[sceneIndex];

  // Clear previous typewriter
  stopTypewriter();

  // Clear choices
  const choicesEl = $('choicesContainer');
  choicesEl.innerHTML = '';
  choicesEl.classList.add('hidden');

  // Media handling
  const bgLayer = $('bgLayer');
  const fgImage = $('fgImage');
  const fgVideo = $('fgVideo');
  const bgmEl = $('bgmAudio');

  // Determine media
  const mediaKey = scene.mediaKey;
  let mediaUrl = null;
  if (mediaKey) mediaUrl = await getMediaUrl(mediaKey);

  const isVideo = scene.mediaType === 'video';

  if (mediaUrl) {
    if (isVideo) {
      // Video scene
      // Pause BGM, save timestamp
      if (!bgmEl.paused) {
        appState.bgmPausedAt = bgmEl.currentTime;
        bgmEl.pause();
      }
      // Show video
      fgImage.classList.add('hidden');
      fgVideo.classList.remove('hidden');
      fgVideo.src = mediaUrl;
      fgVideo.loop = true;
      fgVideo.muted = false;
      fgVideo.play().catch(() => {});
      // Blurred background from video is hard; use a dark bg
      bgLayer.style.backgroundImage = 'none';
      bgLayer.style.background = '#000';
    } else {
      // Image scene
      fgVideo.pause();
      fgVideo.classList.add('hidden');
      fgVideo.removeAttribute('src');
      fgImage.classList.remove('hidden');
      fgImage.src = mediaUrl;
      // Background layer blurred
      bgLayer.style.background = '';
      bgLayer.style.backgroundImage = `url("${mediaUrl}")`;
      bgLayer.style.backgroundSize = 'cover';
      bgLayer.style.backgroundPosition = 'center';
      // Resume BGM
      if (currentBgmKey && bgmEl.src) {
        try {
          bgmEl.currentTime = appState.bgmPausedAt || 0;
        } catch (e) {}
        bgmEl.play().catch(() => {});
      }
    }
  } else {
    // No media
    fgVideo.pause();
    fgVideo.classList.add('hidden');
    fgVideo.removeAttribute('src');
    fgImage.classList.add('hidden');
    fgImage.removeAttribute('src');
    bgLayer.style.background = 'linear-gradient(135deg, #12121c, #1e1e34)';
    bgLayer.style.backgroundImage = '';
    // Resume BGM
    if (currentBgmKey && bgmEl.src) {
      try { bgmEl.currentTime = appState.bgmPausedAt || 0; } catch (e) {}
      bgmEl.play().catch(() => {});
    }
  }

  // Speaker
  const speakerEl = $('speakerName');
  const textEl = $('dialogueText');
  const sp = scene.speaker || 'narrator';
  speakerEl.className = 'speaker-name ' + sp;
  if (sp === 'reina') speakerEl.textContent = 'Reina';
  else if (sp === 'abinu') speakerEl.textContent = 'Abinu';
  else speakerEl.textContent = 'Narrator';

  // Text with typewriter
  const text = scene.text || '';
  if (scene.type === 'decision') {
    // Decision scene — show text fully, then choices
    textEl.textContent = text;
    $('dialogueHint') && 0;
    // Build choices
    buildChoices(scene);
  } else {
    // Dialogue scene — typewriter
    typewrite(text, textEl);
  }

  // Dialogue hint visibility
  const hint = document.querySelector('.dialogue-hint');
  if (scene.type === 'decision') {
    hint.style.display = 'none';
  } else {
    hint.style.display = 'block';
  }
}

function buildChoices(scene) {
  const choicesEl = $('choicesContainer');
  choicesEl.innerHTML = '';
  choicesEl.classList.remove('hidden');
  const choices = scene.choices || [];
  choices.forEach((ch) => {
    const btn = document.createElement('button');
    btn.className = 'choice-btn';
    btn.textContent = ch.text || 'Choice';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const target = (ch.target || 1) - 1; // 1-based to 0-based
      jumpToScene(target);
    });
    choicesEl.appendChild(btn);
  });
}

function typewrite(text, el) {
  stopTypewriter();
  appState.fullDialogue = text;
  appState.typing = true;
  el.textContent = '';
  let i = 0;
  const speed = getTypeSpeed();
  appState.typewriterTimer = setInterval(() => {
    if (i >= text.length) {
      stopTypewriter();
      appState.typing = false;
      return;
    }
    el.textContent += text[i];
    i++;
  }, speed);
}

function stopTypewriter() {
  if (appState.typewriterTimer) {
    clearInterval(appState.typewriterTimer);
    appState.typewriterTimer = null;
  }
  appState.typing = false;
}

function getTypeSpeed() {
  const s = localStorage.getItem('typeSpeed') || '30';
  return parseInt(s, 10);
}

function finishTypewriter() {
  if (!appState.typing) return;
  stopTypewriter();
  $('dialogueText').textContent = appState.fullDialogue;
  appState.typing = false;
}

/* Advance dialogue on tap */
$('gameScreen').addEventListener('click', (e) => {
  if (appState.uiHidden) return;
  if (e.target.closest('.hud-btn')) return;
  if (e.target.closest('.choice-btn')) return;
  if (e.target.closest('.dialogue-box')) {
    // Tapping dialogue box also advances
  }
  advanceDialogue();
});

function advanceDialogue() {
  const chapter = appState.currentChapter;
  const scenes = appState.scenesByChapter[chapter] || [];
  const scene = scenes[appState.currentSceneIndex];
  if (!scene) return;
  if (scene.type === 'decision') {
    // Must pick a choice
    return;
  }
  if (appState.typing) {
    finishTypewriter();
    return;
  }
  jumpToScene(appState.currentSceneIndex + 1);
}

async function jumpToScene(index) {
  const chapter = appState.currentChapter;
  const scenes = appState.scenesByChapter[chapter] || [];
  if (index < 0 || index >= scenes.length) {
    toast('End of chapter');
    return;
  }
  await renderScene(index);
}

/* ---------- HUD CONTROLS ---------- */
$('homeBtn').addEventListener('click', () => {
  stopAllGameplayAudio();
  enterMenu();
});

function stopAllGameplayAudio() {
  const bgmEl = $('bgmAudio');
  bgmEl.pause();
  bgmEl.currentTime = 0;
  const fgVideo = $('fgVideo');
  fgVideo.pause();
  fgVideo.removeAttribute('src');
  stopTypewriter();
}

$('backBtn').addEventListener('click', () => {
  const idx = appState.currentSceneIndex;
  if (idx > 0) {
    jumpToScene(idx - 1);
  } else {
    toast('Already at first scene');
  }
});

$('fitToggleBtn').addEventListener('click', () => {
  appState.fitMode = appState.fitMode === 'contain' ? 'cover' : 'contain';
  applyFitMode();
  saveState();
  toast(appState.fitMode === 'contain' ? 'Fit (Uncropped)' : 'Fill (Full Screen)');
});

function applyFitMode() {
  const fgLayer = $('fgLayer');
  const btn = $('fitToggleBtn');
  if (appState.fitMode === 'cover') {
    fgLayer.classList.add('cover-mode');
    btn.textContent = '🔳';
    btn.title = 'Switch to Fit';
  } else {
    fgLayer.classList.remove('cover-mode');
    btn.textContent = '🔲';
    btn.title = 'Switch to Fill';
  }
}

$('eyeBtn').addEventListener('click', () => {
  appState.uiHidden = true;
  $('gameScreen').classList.add('ui-hidden');
  $('tapRestoreZone').classList.remove('hidden');
});

$('tapRestoreZone').addEventListener('click', () => {
  appState.uiHidden = false;
  $('gameScreen').classList.remove('ui-hidden');
  $('tapRestoreZone').classList.add('hidden');
});

/* ============================================================
   CREATOR STUDIO — TABS
   ============================================================ */
$('menuSettingsBtn').addEventListener('click', () => openSettings());
$('closeSettingsBtn').addEventListener('click', () => closeSettings());

function openSettings() {
  $('settingsModal').classList.remove('hidden');
  renderSplashTab();
  renderAudioTab();
  renderScenesTab();
  // Sync play mode toggle
  $('playModeToggle').checked = appState.playMode;
}

function closeSettings() {
  $('settingsModal').classList.add('hidden');
  saveState();
  if ($('menuScreen').classList.contains('active')) {
    // Refresh menu to reflect changes
    buildMenu().then(() => setActiveCard(carouselIndex, false));
  }
}

$$('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    $$('.tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    $$('.tab-panel').forEach(p => p.classList.remove('active'));
    const panel = $(btn.dataset.tab);
    if (panel) panel.classList.add('active');
  });
});

/* ---------- PLAY MODE ---------- */
$('playModeToggle').addEventListener('change', (e) => {
  appState.playMode = e.target.checked;
  applyPlayModeUI();
  saveState();
  if (appState.playMode) {
    toast('Clean Play Mode enabled');
    closeSettings();
  } else {
    toast('Creator Mode unlocked');
  }
});

function applyPlayModeUI() {
  if (appState.playMode) {
    document.body.classList.add('play-mode');
  } else {
    document.body.classList.remove('play-mode');
  }
}

/* Subtle corner unlock (long-press or tap) */
$('cornerUnlockBtn').addEventListener('click', () => {
  if (appState.playMode) {
    appState.playMode = false;
    applyPlayModeUI();
    saveState();
    toast('Creator Mode unlocked 🔓');
  } else {
    openSettings();
  }
});
$('cornerUnlockBtn').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (appState.playMode) {
    appState.playMode = false;
    applyPlayModeUI();
    saveState();
    toast('Creator Mode unlocked 🔓');
  }
});

/* ============================================================
   TAB 1: SPLASH & MENU EDITOR
   ============================================================ */
async function renderSplashTab() {
  // Splash preview
  const prev = $('splashPreview');
  prev.innerHTML = '';
  if (appState.splashKey) {
    const url = await getMediaUrl(appState.splashKey);
    if (url) {
      const img = document.createElement('img');
      img.src = url;
      prev.appendChild(img);
    }
  } else {
    prev.innerHTML = '<p class="hint-text">No splash image uploaded.</p>';
  }

  // Menu cards editor
  const editor = $('menuCardsEditor');
  editor.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const opt = appState.options[i];
    const item = document.createElement('div');
    item.className = 'card-edit-item';

    const label = document.createElement('div');
    label.className = 'card-label';
    label.textContent = `Option ${i + 1}`;
    item.appendChild(label);

    // Title input
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.placeholder = 'Option title';
    titleInput.value = opt.title || '';
    titleInput.addEventListener('input', () => {
      appState.options[i].title = titleInput.value;
      saveState();
    });
    item.appendChild(titleInput);

    // Video preview
    if (opt.menuVideoKey) {
      const url = await getMediaUrl(opt.menuVideoKey);
      if (url) {
        const vid = document.createElement('video');
        vid.src = url;
        vid.muted = true;
        vid.loop = true;
        vid.playsInline = true;
        vid.autoplay = true;
        item.appendChild(vid);
        vid.play().catch(() => {});
      }
    }

    // Upload row
    const row = document.createElement('div');
    row.className = 'row';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'video/*';
    fileInput.addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const key = uid('menuvid');
      await idbPut(STORE_MEDIA, { key, blob: f, name: f.name, type: f.type });
      appState.options[i].menuVideoKey = key;
      await saveState();
      renderSplashTab();
      toast('Menu video uploaded');
    });
    row.appendChild(fileInput);

    const removeBtn = document.createElement('button');
    removeBtn.className = 'btn-danger';
    removeBtn.textContent = 'Remove Video';
    removeBtn.addEventListener('click', async () => {
      if (appState.options[i].menuVideoKey) {
        await idbDelete(STORE_MEDIA, appState.options[i].menuVideoKey);
        appState.options[i].menuVideoKey = null;
        await saveState();
        renderSplashTab();
        toast('Menu video removed');
      }
    });
    row.appendChild(removeBtn);

    item.appendChild(row);
    editor.appendChild(item);
  }
}

$('splashFileInput').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const key = uid('splash');
  await idbPut(STORE_MEDIA, { key, blob: f, name: f.name, type: f.type });
  if (appState.splashKey) {
    try { await idbDelete(STORE_MEDIA, appState.splashKey); } catch (e) {}
  }
  appState.splashKey = key;
  await saveState();
  renderSplashTab();
  toast('Splash image uploaded');
});

$('removeSplashBtn').addEventListener('click', async () => {
  if (appState.splashKey) {
    await idbDelete(STORE_MEDIA, appState.splashKey);
    appState.splashKey = null;
    await saveState();
    renderSplashTab();
    toast('Splash image removed');
  }
});

/* ============================================================
   TAB 2: AUDIO & BGM
   ============================================================ */
async function renderAudioTab() {
  const editor = $('bgmEditor');
  editor.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const opt = appState.options[i];
    const item = document.createElement('div');
    item.className = 'bgm-edit-item';

    const label = document.createElement('div');
    label.className = 'card-label';
    label.textContent = `${opt.title || ('Chapter ' + (i + 1))} — BGM`;
    item.appendChild(label);

    if (opt.bgmKey) {
      const url = await getMediaUrl(opt.bgmKey);
      if (url) {
        const audio = document.createElement('audio');
        audio.src = url;
        audio.controls = true;
        audio.loop = true;
        item.appendChild(audio);
      }
    }

    const row = document.createElement('div');
    row.className = 'row';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'audio/*';
    fileInput.addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const key = uid('bgm');
      await idbPut(STORE_MEDIA, { key, blob: f, name: f.name, type: f.type });
      if (appState.options[i].bgmKey) {
        try { await idbDelete(STORE_MEDIA, appState.options[i].bgmKey); } catch (e) {}
      }
      appState.options[i].bgmKey = key;
      await saveState();
      renderAudioTab();
      toast('BGM uploaded');
    });
    row.appendChild(fileInput);

    const removeBtn = document.createElement('button');
    removeBtn.className = 'btn-danger';
    removeBtn.textContent = 'Remove BGM';
    removeBtn.addEventListener('click', async () => {
      if (appState.options[i].bgmKey) {
        await idbDelete(STORE_MEDIA, appState.options[i].bgmKey);
        appState.options[i].bgmKey = null;
        await saveState();
        renderAudioTab();
        toast('BGM removed');
      }
    });
    row.appendChild(removeBtn);

    item.appendChild(row);
    editor.appendChild(item);
  }
}

/* ============================================================
   TAB 3: SCENES & STORY
   ============================================================ */
let editingChapter = 0;

async function renderScenesTab() {
  // Chapter selector
  const chSel = $('sceneChapterSelect');
  chSel.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const opt = appState.options[i];
    const o = document.createElement('option');
    o.value = i;
    o.textContent = `${opt.title || ('Chapter ' + (i + 1))}`;
    if (i === editingChapter) o.selected = true;
    chSel.appendChild(o);
  }
  chSel.onchange = () => {
    editingChapter = parseInt(chSel.value, 10);
    renderScenesTab();
  };

  const scenes = appState.scenesByChapter[editingChapter] || [];

  // Quick jump dropdown
  const jumpSel = $('sceneJumpSelect');
  jumpSel.innerHTML = '';
  if (scenes.length === 0) {
    const o = document.createElement('option');
    o.textContent = 'No scenes yet';
    o.value = '';
    jumpSel.appendChild(o);
  } else {
    scenes.forEach((s, idx) => {
      const o = document.createElement('option');
      o.value = idx;
      o.textContent = `Scene ${idx + 1} — ${s.type === 'decision' ? 'Decision' : 'Dialogue'} (${s.speaker || 'narrator'})`;
      jumpSel.appendChild(o);
    });
  }

  // Scenes list
  const list = $('scenesList');
  list.innerHTML = '';
  if (scenes.length === 0) {
    list.innerHTML = '<p class="hint-text">No scenes. Add one above.</p>';
    return;
  }

  for (let idx = 0; idx < scenes.length; idx++) {
    const scene = scenes[idx];
    const item = document.createElement('div');
    item.className = 'scene-edit-item';

    // Header
    const header = document.createElement('div');
    header.className = 'scene-edit-header';
    const num = document.createElement('div');
    num.className = 'scene-number';
    num.textContent = `Scene ${idx + 1}`;
    header.appendChild(num);

    const actions = document.createElement('div');
    actions.className = 'scene-edit-actions';

    // Clone button
    const cloneBtn = document.createElement('button');
    cloneBtn.className = 'btn-clone';
    cloneBtn.textContent = '📋 Clone';
    cloneBtn.title = 'Duplicate this scene (copies background media)';
    cloneBtn.addEventListener('click', () => {
      const newScene = JSON.parse(JSON.stringify(scene));
      newScene.id = uid('scene');
      // copy media reference — same key, so media reused
      appState.scenesByChapter[editingChapter].splice(idx + 1, 0, newScene);
      saveState();
      renderScenesTab();
      toast('Scene cloned');
    });
    actions.appendChild(cloneBtn);

    // Remove media button
    const rmMediaBtn = document.createElement('button');
    rmMediaBtn.className = 'btn-remove-media';
    rmMediaBtn.textContent = '🖼️ Remove Media';
    rmMediaBtn.addEventListener('click', () => {
      scene.mediaKey = null;
      scene.mediaType = null;
      saveState();
      renderScenesTab();
      toast('Media removed from scene');
    });
    actions.appendChild(rmMediaBtn);

    // Delete scene button
    const delBtn = document.createElement('button');
    delBtn.className = 'btn-delete-scene';
    delBtn.textContent = '🗑️ Delete';
    delBtn.addEventListener('click', () => {
      appState.scenesByChapter[editingChapter].splice(idx, 1);
      saveState();
      renderScenesTab();
      toast('Scene deleted & re-indexed');
    });
    actions.appendChild(delBtn);

    header.appendChild(actions);
    item.appendChild(header);

    // Scene type
    const typeRow = document.createElement('div');
    typeRow.className = 'row';
    const typeSel = document.createElement('select');
    typeSel.innerHTML = '<option value="dialogue">Dialogue Scene</option><option value="decision">Decision Scene</option>';
    typeSel.value = scene.type || 'dialogue';
    typeSel.addEventListener('change', () => {
      scene.type = typeSel.value;
      if (scene.type === 'decision' && (!scene.choices || scene.choices.length < 2)) {
        scene.choices = [
          { text: 'Choice 1', target: 1 },
          { text: 'Choice 2', target: 1 }
        ];
      }
      saveState();
      renderScenesTab();
    });
    typeRow.appendChild(typeSel);
    item.appendChild(typeRow);

    // Speaker
    const spRow = document.createElement('div');
    spRow.className = 'row';
    const spSel = document.createElement('select');
    spSel.innerHTML = '<option value="narrator">Narrator</option><option value="reina">Reina</option><option value="abinu">Abinu</option>';
    spSel.value = scene.speaker || 'narrator';
    spSel.addEventListener('change', () => {
      scene.speaker = spSel.value;
      saveState();
    });
    spRow.appendChild(spSel);
    item.appendChild(spRow);

    // Media preview
    if (scene.mediaKey) {
      const url = await getMediaUrl(scene.mediaKey);
      if (url) {
        if (scene.mediaType === 'video') {
          const v = document.createElement('video');
          v.src = url;
          v.className = 'scene-media-preview';
          v.muted = true;
          v.playsInline = true;
          v.controls = false;
          item.appendChild(v);
        } else {
          const img = document.createElement('img');
          img.src = url;
          img.className = 'scene-media-preview';
          item.appendChild(img);
        }
      }
    }

    // Media upload row
    const mediaRow = document.createElement('div');
    mediaRow.className = 'row';
    const mediaInput = document.createElement('input');
    mediaInput.type = 'file';
    mediaInput.accept = 'image/*,video/*';
    mediaInput.addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const isVideo = f.type.startsWith('video/');
      const key = uid(isVideo ? 'vid' : 'img');
      await idbPut(STORE_MEDIA, { key, blob: f, name: f.name, type: f.type });
      scene.mediaKey = key;
      scene.mediaType = isVideo ? 'video' : 'image';
      await saveState();
      renderScenesTab();
      toast(isVideo ? 'Video added to scene' : 'Image added to scene');
    });
    mediaRow.appendChild(mediaInput);
    item.appendChild(mediaRow);

    // Text
    const textArea = document.createElement('textarea');
    textArea.placeholder = 'Dialogue text...';
    textArea.value = scene.text || '';
    textArea.addEventListener('input', () => {
      scene.text = textArea.value;
      saveState();
    });
    item.appendChild(textArea);

    // Choices (if decision)
    if (scene.type === 'decision') {
      const chWrap = document.createElement('div');
      chWrap.className = 'choices-edit-wrap';
      const choices = scene.choices || [];
      choices.forEach((ch, ci) => {
        const row = document.createElement('div');
        row.className = 'choice-edit-row';

        const chInput = document.createElement('input');
        chInput.type = 'text';
        chInput.placeholder = `Choice ${ci + 1} text`;
        chInput.value = ch.text || '';
        chInput.addEventListener('input', () => {
          ch.text = chInput.value;
          saveState();
        });
        row.appendChild(chInput);

        const targetSel = document.createElement('select');
        // target scene selector
        const maxTarget = scenes.length;
        for (let t = 1; t <= maxTarget; t++) {
          const o = document.createElement('option');
          o.value = t;
          o.textContent = `Go to Scene ${t}`;
          if (Number(ch.target) === t) o.selected = true;
          targetSel.appendChild(o);
        }
        targetSel.value = ch.target || 1;
        targetSel.addEventListener('change', () => {
          ch.target = parseInt(targetSel.value, 10);
          saveState();
        });
        row.appendChild(targetSel);

        const rmChBtn = document.createElement('button');
        rmChBtn.textContent = '✕ Remove';
        rmChBtn.addEventListener('click', () => {
          scene.choices.splice(ci, 1);
          saveState();
          renderScenesTab();
        });
        row.appendChild(rmChBtn);

        chWrap.appendChild(row);
      });

      const addChBtn = document.createElement('button');
      addChBtn.className = 'btn-secondary';
      addChBtn.textContent = '+ Add Choice';
      addChBtn.addEventListener('click', () => {
        if (!scene.choices) scene.choices = [];
        if (scene.choices.length >= 4) {
          toast('Max 4 choices');
          return;
        }
        scene.choices.push({ text: 'Choice', target: 1 });
        saveState();
        renderScenesTab();
      });
      chWrap.appendChild(addChBtn);

      item.appendChild(chWrap);
    }

    list.appendChild(item);
  }
}

/* Quick jump */
$('sceneJumpBtn').addEventListener('click', () => {
  const val = $('sceneJumpSelect').value;
  if (val === '') return;
  const idx = parseInt(val, 10);
  closeSettings();
  // If currently in menu, start chapter first
  if ($('menuScreen').classList.contains('active')) {
    startChapter(editingChapter).then(() => {
      renderScene(idx);
    });
  } else if ($('gameScreen').classList.contains('active')) {
    appState.currentChapter = editingChapter;
    renderScene(idx);
  } else {
    startChapter(editingChapter).then(() => {
      renderScene(idx);
    });
  }
  toast('Jumped to Scene ' + (idx + 1));
});

/* Add scene */
$('addSceneBtn').addEventListener('click', () => {
  const type = $('newSceneType').value;
  const newScene = {
    id: uid('scene'),
    type: type,
    speaker: 'narrator',
    text: '',
    mediaKey: null,
    mediaType: null,
    choices: type === 'decision' ? [
      { text: 'Choice 1', target: 1 },
      { text: 'Choice 2', target: 1 }
    ] : undefined
  };
  appState.scenesByChapter[editingChapter].push(newScene);
  saveState();
  renderScenesTab();
  toast('New scene added');
});

/* ============================================================
   TAB 4: BACKUP
   ============================================================ */
$('exportJsonBtn').addEventListener('click', () => {
  const data = {
    version: 1,
    exportedAt: new Date().toISOString(),
    splashKey: appState.splashKey,
    options: appState.options,
    playMode: false, // don't lock on import
    scenesByChapter: appState.scenesByChapter,
    fitMode: appState.fitMode
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `rohara_backup_${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  toast('JSON exported');
});

$('importJsonBtn').addEventListener('click', () => {
  $('importJsonInput').click();
});

$('importJsonInput').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data || typeof data !== 'object') throw new Error('Invalid JSON');
      appState.splashKey = data.splashKey || null;
      appState.options = data.options || DEFAULT_OPTIONS();
      appState.scenesByChapter = data.scenesByChapter || [[], [], [], []];
      appState.fitMode = data.fitMode || 'contain';
      await saveState();
      renderSplashTab();
      renderAudioTab();
      renderScenesTab();
      toast('JSON imported (media files remain in browser storage)');
    } catch (err) {
      toast('Import failed: ' + err.message);
    }
  };
  reader.readAsText(f);
  e.target.value = '';
});

/* Reset all */
$('resetAllBtn').addEventListener('click', async () => {
  if (!confirm('Delete ALL data including uploaded media? This cannot be undone.')) return;
  await idbClear(STORE_MEDIA);
  await idbClear(STORE_DATA);
  appState.splashKey = null;
  appState.options = DEFAULT_OPTIONS();
  appState.playMode = false;
  appState.scenesByChapter = [[], [], [], []];
  appState.fitMode = 'contain';
  blobUrls.forEach(u => URL.revokeObjectURL(u));
  blobUrls.clear();
  await saveState();
  applyPlayModeUI();
  renderSplashTab();
  renderAudioTab();
  renderScenesTab();
  toast('All data reset');
});

/* ============================================================
   SAVE / LOAD SLOTS
   ============================================================ */
function openSaveModal() {
  $('saveModal').classList.remove('hidden');
  renderSaveSlots();
}
function closeSaveModal() {
  $('saveModal').classList.add('hidden');
}

async function renderSaveSlots() {
  const wrap = $('saveSlots');
  wrap.innerHTML = '';
  for (let i = 1; i <= 3; i++) {
    const rec = await idbGet(STORE_DATA, 'saveSlot_' + i);
    const slot = document.createElement('div');
    slot.className = 'save-slot';

    const info = document.createElement('div');
    info.className = 'save-slot-info';
    if (rec && rec.value) {
      const v = rec.value;
      info.textContent = `Slot ${i}: Chapter ${v.chapter + 1}, Scene ${v.scene + 1} — ${new Date(v.savedAt).toLocaleString()}`;
    } else {
      info.textContent = `Slot ${i}: Empty`;
    }
    slot.appendChild(info);

    const actions = document.createElement('div');
    actions.className = 'save-slot-actions';

    const saveBtn = document.createElement('button');
    saveBtn.className = 'btn-save';
    saveBtn.textContent = 'Save';
    saveBtn.addEventListener('click', async () => {
      await idbPut(STORE_DATA, {
        key: 'saveSlot_' + i,
        value: {
          chapter: appState.currentChapter,
          scene: appState.currentSceneIndex,
          savedAt: Date.now()
        }
      });
      renderSaveSlots();
      toast('Saved to Slot ' + i);
    });
    actions.appendChild(saveBtn);

    const loadBtn = document.createElement('button');
    loadBtn.className = 'btn-load';
    loadBtn.textContent = 'Load';
    loadBtn.addEventListener('click', async () => {
      const r = await idbGet(STORE_DATA, 'saveSlot_' + i);
      if (!r || !r.value) { toast('Empty slot'); return; }
      const v = r.value;
      closeSaveModal();
      closeSettings();
      await startChapter(v.chapter);
      await renderScene(v.scene);
      toast('Loaded Slot ' + i);
    });
    actions.appendChild(loadBtn);

    const delBtn = document.createElement('button');
    delBtn.className = 'btn-del';
    delBtn.textContent = 'Del';
    delBtn.addEventListener('click', async () => {
      await idbDelete(STORE_DATA, 'saveSlot_' + i);
      renderSaveSlots();
      toast('Slot ' + i + ' cleared');
    });
    actions.appendChild(delBtn);

    slot.appendChild(actions);
    wrap.appendChild(slot);
  }
}

/* ============================================================
   INIT
   ============================================================ */
async function init() {
  try {
    await openDB();
  } catch (e) {
    console.error('DB open failed', e);
  }
  await loadState();
  applyPlayModeUI();
  await initSplash();

  // Register service worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('service-worker.js').catch(() => {});
  }
}

window.addEventListener('load', init);

/* Prevent context menu / selection on long press (mobile) */
document.addEventListener('contextmenu', (e) => {
  if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
    e.preventDefault();
  }
});

/* Prevent double-tap zoom */
let lastTouchEnd = 0;
document.addEventListener('touchend', (e) => {
  const now = Date.now();
  if (now - lastTouchEnd <= 300) {
    e.preventDefault();
  }
  lastTouchEnd = now;
}, { passive: false });

/* Orientation lock attempt (optional, graceful) */
if (screen.orientation && screen.orientation.lock) {
  screen.orientation.lock('landscape').catch(() => {});
}