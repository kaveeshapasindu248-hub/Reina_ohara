const DB_NAME = "RoharaDB";
const STORE = "state";
let db, state, bgmPausedByVideo = false, typingTimer = null, fullLine = "", historyStack = [];
let currentChapter = 0, currentSceneIndex = 0, menuMuted = true, playMuted = false;

const defaultState = () => ({
  splashData: null,
  speed: 28,
  options: [0, 1, 2, 3].map((i) => ({ title: `Chapter ${i + 1}`, videoData: null, bgmData: null, scenes: [] }))
});

function openDB() {
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => { db = req.result; res(); };
    req.onerror = rej;
  });
}

const getSaved = () => new Promise((res) => {
  const tx = db.transaction(STORE, "readonly");
  const req = tx.objectStore(STORE).get("game");
  req.onsuccess = () => res(req.result || defaultState());
});

const saveState = () => new Promise((res) => {
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).put(state, "game");
  tx.oncomplete = res;
});

const fileToDataURL = (file) => new Promise((res) => {
  const r = new FileReader();
  r.onload = () => res(r.result);
  r.readAsDataURL(file);
});

const showScreen = (id) => {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  document.getElementById(id).classList.add("active");
};

function initSplash() {
  const setup = document.getElementById("splashSetup");
  const loader = document.getElementById("splashLoader");
  if (!state.splashData) {
    setup.classList.remove("hidden");
    return;
  }
  loader.classList.remove("hidden");
  document.getElementById("splashPreview").src = state.splashData;
  requestAnimationFrame(() => { document.getElementById("splashBar").style.width = "100%"; });
  setTimeout(() => { renderMenu(); showScreen("menuScreen"); }, 2500);
}

function renderMenu() {
  const track = document.getElementById("optionTrack");
  track.innerHTML = "";
  state.options.forEach((opt, idx) => {
    const card = document.createElement("div");
    card.className = "option-card";
    if (opt.videoData) {
      const vid = document.createElement("video");
      vid.src = opt.videoData;
      vid.autoplay = true;
      vid.loop = true;
      vid.playsInline = true;
      vid.muted = menuMuted;
      card.appendChild(vid);
    }
    const title = document.createElement("div");
    title.className = "option-title";
    title.textContent = opt.title;
    card.appendChild(title);
    card.onclick = () => startChapter(idx, 0);
    track.appendChild(card);
  });
}

function startChapter(chIdx, sceneIdx) {
  currentChapter = chIdx;
  currentSceneIndex = sceneIdx;
  historyStack = [];
  const ch = state.options[currentChapter];
  const bgm = document.getElementById("bgmPlayer");
  bgm.pause();
  bgm.currentTime = 0;
  bgmPausedByVideo = false;
  if (ch.bgmData) {
    bgm.src = ch.bgmData;
    bgm.muted = playMuted;
  } else {
    bgm.removeAttribute("src");
  }
  showScreen("playScreen");
  renderScene();
}

function renderScene() {
  const ch = state.options[currentChapter];
  const scenes = ch.scenes || [];
  if (!scenes.length) {
    document.getElementById("mediaLayer").innerHTML = "";
    document.getElementById("speakerName").textContent = "Info";
    document.getElementById("dialogueText").textContent = "No scenes yet. Open ⚙️ Creator Studio -> Scenes.";
    document.getElementById("choicesBox").classList.add("hidden");
    return;
  }
  const sc = scenes[currentSceneIndex] || scenes[0];
  const layer = document.getElementById("mediaLayer");
  layer.innerHTML = "";
  const bgm = document.getElementById("bgmPlayer");

  if (sc.mediaType === "video" && sc.mediaData) {
    if (ch.bgmData && !bgm.paused) { bgm.pause(); bgmPausedByVideo = true; }
    const vid = document.createElement("video");
    vid.src = sc.mediaData;
    vid.autoplay = true;
    vid.loop = true;
    vid.playsInline = true;
    vid.muted = playMuted;
    layer.appendChild(vid);
  } else {
    if (sc.mediaData) {
      const img = document.createElement("img");
      img.src = sc.mediaData;
      layer.appendChild(img);
    }
    if (ch.bgmData) {
      bgm.muted = playMuted;
      if (bgm.paused) { bgm.play().catch(() => {}); bgmPausedByVideo = false; }
    }
  }

  const sp = document.getElementById("speakerName");
  sp.textContent = sc.speaker || "Abinu";
  sp.className = (sc.speaker || "").toLowerCase() === "reina" ? "reina" : "";

  clearInterval(typingTimer);
  fullLine = sc.text || "";
  const out = document.getElementById("dialogueText");
  const choicesBox = document.getElementById("choicesBox");
  choicesBox.innerHTML = "";
  choicesBox.classList.add("hidden");

  if (Number(state.speed) === 0) {
    out.textContent = fullLine;
    showChoicesIfAny(sc);
  } else {
    out.textContent = "";
    let i = 0;
    typingTimer = setInterval(() => {
      out.textContent += fullLine[i++];
      if (i >= fullLine.length) { clearInterval(typingTimer); showChoicesIfAny(sc); }
    }, Number(state.speed));
  }
}

function showChoicesIfAny(sc) {
  if (sc.type === "choice" && Array.isArray(sc.choices) && sc.choices.length) {
    const box = document.getElementById("choicesBox");
    box.classList.remove("hidden");
    sc.choices.forEach((c) => {
      const btn = document.createElement("button");
      btn.textContent = c.label || "Next";
      btn.onclick = (e) => {
        e.stopPropagation();
        historyStack.push(currentSceneIndex);
        currentSceneIndex = Math.max(0, (Number(c.target) || 1) - 1);
        renderScene();
      };
      box.appendChild(btn);
    });
  }
}

function renderStudio() {
  document.getElementById("speedSelect").value = String(state.speed);
  const optEditors = document.getElementById("optionEditors");
  optEditors.innerHTML = "";
  const chSelect = document.getElementById("chapterSelect");
  chSelect.innerHTML = "";

  state.options.forEach((opt, i) => {
    const o = document.createElement("option");
    o.value = i;
    o.textContent = `Option ${i + 1}: ${opt.title}`;
    chSelect.appendChild(o);

    const wrap = document.createElement("div");
    wrap.className = "scene-item";
    wrap.innerHTML = `<label>Option ${i + 1} Title</label><input value="${opt.title}" data-idx="${i}" class="opt-title-input" /><label>Loop Video</label><input type="file" accept="video/*" data-idx="${i}" class="opt-vid-input" />`;
    optEditors.appendChild(wrap);
  });
  chSelect.value = String(currentChapter);

  document.querySelectorAll(".opt-title-input").forEach((inp) => {
    inp.onchange = async () => { state.options[inp.dataset.idx].title = inp.value; await saveState(); renderMenu(); };
  });
  document.querySelectorAll(".opt-vid-input").forEach((inp) => {
    inp.onchange = async () => {
      if (!inp.files[0]) return;
      state.options[inp.dataset.idx].videoData = await fileToDataURL(inp.files[0]);
      await saveState(); renderMenu();
    };
  });
  renderSceneList();
}

function renderSceneList() {
  const chIdx = Number(document.getElementById("chapterSelect").value || 0);
  const list = document.getElementById("sceneList");
  list.innerHTML = "";
  const scenes = state.options[chIdx].scenes;

  scenes.forEach((sc, idx) => {
    const item = document.createElement("div");
    item.className = "scene-item";
    item.innerHTML = `
      <strong>Scene ${idx + 1}</strong>
      <select class="sc-speaker">
        <option ${sc.speaker === "Abinu" ? "selected" : ""}>Abinu</option>
        <option ${sc.speaker === "Reina" ? "selected" : ""}>Reina</option>
        <option ${sc.speaker === "Narrator" ? "selected" : ""}>Narrator</option>
      </select>
      <select class="sc-type">
        <option value="normal" ${sc.type !== "choice" ? "selected" : ""}>Standard</option>
        <option value="choice" ${sc.type === "choice" ? "selected" : ""}>Decision</option>
      </select>
      <textarea class="sc-text" placeholder="Dialogue...">${sc.text || ""}</textarea>
      <input type="file" accept="image/*,video/*" class="sc-media" />
      <div style="display:flex;gap:6px">
        <button class="tiny-btn up">Up</button>
        <button class="tiny-btn down">Down</button>
        <button class="tiny-btn test">Test</button>
        <button class="tiny-btn del">Delete</button>
      </div>`;
    item.querySelector(".sc-speaker").onchange = async (e) => { sc.speaker = e.target.value; await saveState(); };
    item.querySelector(".sc-type").onchange = async (e) => {
      sc.type = e.target.value;
      if (sc.type === "choice" && !sc.choices) sc.choices = [{ label: "Path A", target: idx + 2 }, { label: "Path B", target: idx + 2 }];
      await saveState();
    };
    item.querySelector(".sc-text").oninput = async (e) => { sc.text = e.target.value; await saveState(); };
    item.querySelector(".sc-media").onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      sc.mediaType = f.type.startsWith("video/") ? "video" : "image";
      sc.mediaData = await fileToDataURL(f);
      await saveState();
    };
    item.querySelector(".up").onclick = async () => { if (idx > 0) { [scenes[idx - 1], scenes[idx]] = [scenes[idx], scenes[idx - 1]]; await saveState(); renderSceneList(); } };
    item.querySelector(".down").onclick = async () => { if (idx < scenes.length - 1) { [scenes[idx + 1], scenes[idx]] = [scenes[idx], scenes[idx + 1]]; await saveState(); renderSceneList(); } };
    item.querySelector(".del").onclick = async () => { scenes.splice(idx, 1); await saveState(); renderSceneList(); };
    item.querySelector(".test").onclick = () => { document.getElementById("studioModal").classList.add("hidden"); startChapter(chIdx, idx); };
    list.appendChild(item);
  });
}

(async function boot() {
  await openDB();
  state = await getSaved();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./service-worker.js").catch(() => {});

  document.getElementById("splashInput").onchange = async (e) => {
    if (!e.target.files[0]) return;
    state.splashData = await fileToDataURL(e.target.files[0]);
    await saveState();
    location.reload();
  };
  document.getElementById("studioSplashInput").onchange = async (e) => {
    if (!e.target.files[0]) return;
    state.splashData = await fileToDataURL(e.target.files[0]);
    await saveState();
  };
  document.getElementById("speedSelect").onchange = async (e) => { state.speed = Number(e.target.value); await saveState(); };
  document.getElementById("chapterSelect").onchange = renderSceneList;
  document.getElementById("bgmInput").onchange = async (e) => {
    if (!e.target.files[0]) return;
    const chIdx = Number(document.getElementById("chapterSelect").value || 0);
    state.options[chIdx].bgmData = await fileToDataURL(e.target.files[0]);
    await saveState();
  };
  document.getElementById("addSceneBtn").onclick = async () => {
    const chIdx = Number(document.getElementById("chapterSelect").value || 0);
    state.options[chIdx].scenes.push({ speaker: "Abinu", type: "normal", text: "", mediaType: "image", mediaData: null });
    await saveState();
    renderSceneList();
  };
  document.getElementById("openStudioBtn").onclick = () => { renderStudio(); document.getElementById("studioModal").classList.remove("hidden"); };
  document.getElementById("closeStudioBtn").onclick = () => document.getElementById("studioModal").classList.add("hidden");
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll(".tab-btn,.tab-panel").forEach((el) => el.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
    };
  });
  document.getElementById("menuSoundBtn").onclick = () => {
    menuMuted = !menuMuted;
    document.getElementById("menuSoundBtn").textContent = menuMuted ? "🔇" : "🔊";
    document.querySelectorAll(".option-card video").forEach((v) => (v.muted = menuMuted));
  };
  document.getElementById("playSoundBtn").onclick = () => {
    playMuted = !playMuted;
    document.getElementById("playSoundBtn").textContent = playMuted ? "🔇" : "🔊";
    document.getElementById("bgmPlayer").muted = playMuted;
    const v = document.querySelector("#mediaLayer video");
    if (v) v.muted = playMuted;
  };
  document.getElementById("hideUiBtn").onclick = () => document.getElementById("dialogueBox").classList.toggle("hidden");
  document.getElementById("homeBtn").onclick = () => { document.getElementById("bgmPlayer").pause(); renderMenu(); showScreen("menuScreen"); };
  document.getElementById("prevSceneBtn").onclick = (e) => {
    e.stopPropagation();
    if (historyStack.length) { currentSceneIndex = historyStack.pop(); renderScene(); }
  };
  document.getElementById("playScreen").onclick = () => {
    const out = document.getElementById("dialogueText");
    if (typingTimer) {
      clearInterval(typingTimer);
      typingTimer = null;
      out.textContent = fullLine;
      showChoicesIfAny(state.options[currentChapter].scenes[currentSceneIndex]);
      return;
    }
    const sc = state.options[currentChapter].scenes[currentSceneIndex];
    if (!sc || sc.type === "choice") return;
    const next = currentSceneIndex + 1;
    if (next < state.options[currentChapter].scenes.length) {
      historyStack.push(currentSceneIndex);
      currentSceneIndex = next;
      renderScene();
    }
  };
  document.getElementById("exportBtn").onclick = () => {
    const blob = new Blob([JSON.stringify(state)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "R_ohara_backup.json";
    a.click();
  };
  document.getElementById("importInput").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    state = JSON.parse(await f.text());
    await saveState();
    location.reload();
  };

  initSplash();
})();
