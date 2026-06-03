/* ============================================================
   The Silent Gallery — engine
   Vanilla JS. No framework, no build. One room, one painting.
   ============================================================ */
(() => {
  "use strict";

  // ---- tunables ----
  const DURATION = 900;      // wall-to-wall, ms — weighted, deliberate
  const PARALLAX = 0.09;     // art travels slower than the walk
  const SWIPE = 42;          // px to count a touch as a swipe
  const LONGPRESS = 420;     // ms to summon metadata on touch
  const COOLDOWN = 130;      // ms after a move before the trackpad may fire again

  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const canHover = matchMedia("(hover: hover)").matches;

  // ---- elements ----
  const track = document.getElementById("track");
  const stage = document.getElementById("stage");
  const progress = document.getElementById("progress");
  const fillLine = progress.querySelector(".fill-line");
  const ticksBox = progress.querySelector(".ticks");
  const gridEl = document.getElementById("grid");
  const gridInner = gridEl.querySelector(".grid-inner");
  const helpEl = document.getElementById("help");
  const hintEl = document.getElementById("hint");

  // ---- state ----
  let works = [];
  let slides = [];           // DOM model incl. clones: {el, img, figure, isStatement, revealed}
  let total = 0;             // slides.length
  let logicalCount = 0;      // works + statement (no clones)
  let currentDom = 1;        // index into slides[] (1 = first work)
  let currentOffset = 0;     // live px offset (animated)
  let wallSize = 0;
  let axis = "x";
  let animating = false, cooling = false;
  let gridOpen = false, helpOpen = false;
  let infoLocked = false;
  let hintDone = false;
  let rafId = 0;
  let parallaxActive = new Set();
  const tickEls = [];

  // ---- cubic-bezier(0.25, 0.1, 0.25, 1) as an easing function ----
  function cubicBezier(p1x, p1y, p2x, p2y) {
    const cx = 3 * p1x, bx = 3 * (p2x - p1x) - cx, ax = 1 - cx - bx;
    const cy = 3 * p1y, by = 3 * (p2y - p1y) - cy, ay = 1 - cy - by;
    const X = t => ((ax * t + bx) * t + cx) * t;
    const Y = t => ((ay * t + by) * t + cy) * t;
    const dX = t => (3 * ax * t + 2 * bx) * t + cx;
    return x => {
      let t = x;
      for (let i = 0; i < 8; i++) {
        const e = X(t) - x;
        if (Math.abs(e) < 1e-6) return Y(t);
        const d = dX(t);
        if (Math.abs(d) < 1e-6) break;
        t -= e / d;
      }
      let lo = 0, hi = 1; t = x;
      for (let i = 0; i < 24; i++) {
        const e = X(t);
        if (Math.abs(e - x) < 1e-6) break;
        if (x > e) lo = t; else hi = t;
        t = (lo + hi) / 2;
      }
      return Y(t);
    };
  }
  const ease = cubicBezier(0.25, 0.1, 0.25, 1);

  // ---- build the room from the manifest ----
  function buildWorkWall(work) {
    const section = document.createElement("section");
    section.className = "wall";

    const figure = document.createElement("figure");
    figure.className = "artwork";

    const img = document.createElement("img");
    img.dataset.src = work.src;
    img.alt = work.title ? `${work.title} — Leila Azari` : "Untitled painting by Leila Azari";
    img.draggable = false;
    figure.appendChild(img);

    const meta = document.createElement("figcaption");
    meta.className = "meta";
    if (work.title) {
      const t = document.createElement("span");
      t.className = "title";
      t.textContent = work.title;
      meta.appendChild(t);
      meta.appendChild(document.createElement("br"));
    }
    const line2 = [work.year, work.medium || "acrylic on canvas", work.dimensions]
      .filter(s => s && String(s).trim()).join(" — ");
    if (line2) {
      const l = document.createElement("span");
      l.className = "line2";
      l.textContent = line2;
      meta.appendChild(l);
    }
    figure.appendChild(meta);
    section.appendChild(figure);

    if (canHover) {
      figure.addEventListener("mouseenter", () => { if (!infoLocked) meta.classList.add("show"); });
      figure.addEventListener("mouseleave", () => { if (!infoLocked) meta.classList.remove("show"); });
    }
    return { el: section, img, imgs: [img], figure, meta, isStatement: false, revealed: false };
  }

  // a pair / diptych: two images side by side on one wall, one caption
  function buildPairWall(wall) {
    const section = document.createElement("section");
    section.className = "wall wall--pair";

    const figure = document.createElement("figure");
    figure.className = "artwork artwork--pair";

    const row = document.createElement("div");
    row.className = "pair-imgs";
    const imgs = (wall.items || []).map(item => {
      const img = document.createElement("img");
      img.dataset.src = item.src;
      img.alt = wall.title ? `${wall.title} — Leila Azari` : "Untitled painting by Leila Azari";
      img.draggable = false;
      row.appendChild(img);
      return img;
    });
    figure.appendChild(row);

    const meta = document.createElement("figcaption");
    meta.className = "meta";
    if (wall.title) {
      const t = document.createElement("span");
      t.className = "title";
      t.textContent = wall.title;
      meta.appendChild(t);
      meta.appendChild(document.createElement("br"));
    }
    const line2 = [wall.year, wall.medium || "acrylic on canvas", wall.dimensions]
      .filter(s => s && String(s).trim()).join(" — ");
    if (line2) {
      const l = document.createElement("span");
      l.className = "line2";
      l.textContent = line2;
      meta.appendChild(l);
    }
    figure.appendChild(meta);
    section.appendChild(figure);

    if (canHover) {
      figure.addEventListener("mouseenter", () => { if (!infoLocked) meta.classList.add("show"); });
      figure.addEventListener("mouseleave", () => { if (!infoLocked) meta.classList.remove("show"); });
    }
    return { el: section, img: imgs[0], imgs, figure, meta, isStatement: false, revealed: false };
  }

  function buildStatementWall(statement, signature, contact) {
    const section = document.createElement("section");
    section.className = "wall wall--statement";
    const wrap = document.createElement("div");
    wrap.className = "statement";
    const p = document.createElement("p");
    p.textContent = statement;
    const sig = document.createElement("span");
    sig.className = "sig";
    sig.textContent = signature || "Leila Azari — studio butterfly";
    p.appendChild(sig);

    if (contact && (contact.email || contact.instagram)) {
      const c = document.createElement("span");
      c.className = "contact";
      if (contact.email) {
        const a = document.createElement("a");
        a.href = "mailto:" + contact.email;
        a.textContent = contact.email;
        c.appendChild(a);
      }
      if (contact.instagram) {
        if (contact.email) c.appendChild(document.createTextNode(" · "));
        const handle = contact.instagram.replace(/^@/, "");
        const ig = document.createElement("a");
        ig.href = "https://instagram.com/" + handle;
        ig.target = "_blank";
        ig.rel = "noopener";
        ig.textContent = "@" + handle;
        c.appendChild(ig);
      }
      p.appendChild(c);
    }

    wrap.appendChild(p);
    section.appendChild(wrap);
    return { el: section, img: null, figure: null, meta: null, isStatement: true, revealed: false };
  }

  function build(data) {
    works = data.works || [];
    logicalCount = works.length + 1; // works + statement

    const workSlides = works.map(w => w.type === "pair" ? buildPairWall(w) : buildWorkWall(w));
    const statementSlide = buildStatementWall(data.statement, data.signature, data.contact);

    // Clones for the seamless loop: [STMT', W0..Wn, STMT, W0']
    const stmtClone = { ...cloneSlide(statementSlide), isStatement: true };
    const firstClone = cloneSlide(workSlides[0]);

    slides = [stmtClone, ...workSlides, statementSlide, firstClone];
    total = slides.length;

    const frag = document.createDocumentFragment();
    slides.forEach(s => frag.appendChild(s.el));
    track.appendChild(frag);

    // progress ticks (one per work)
    works.forEach((_, k) => {
      const tick = document.createElement("span");
      tick.className = "tick";
      tick.style.top = (k / (logicalCount - 1)) * 60 + "px";
      tick.addEventListener("click", () => { if (!animating) navigateTo(k + 1); });
      ticksBox.appendChild(tick);
      tickEls.push(tick);
    });

    // grid cells (one per painting; a pair expands to two cells sharing a wall)
    let cellNum = 0;
    works.forEach((wall, k) => {
      const paintings = wall.type === "pair" ? wall.items : [wall];
      paintings.forEach((p, panel) => {
        cellNum++;
        const cell = document.createElement("div");
        cell.className = "grid-cell";
        cell.setAttribute("role", "button");
        cell.tabIndex = 0;
        cell.setAttribute("aria-label", wall.title || p.title || `Work ${cellNum}`);
        const img = document.createElement("img");
        img.loading = "lazy";
        img.src = p.thumb || p.src;
        img.alt = "";
        img.draggable = false;
        img.addEventListener("load", () => img.classList.add("is-loaded"));
        if (img.complete) img.classList.add("is-loaded");
        cell.appendChild(img);
        const pick = () => flipToRoom(k, panel, img);
        cell.addEventListener("click", pick);
        cell.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
        gridInner.appendChild(cell);
      });
    });
  }

  // cloneNode loses listeners — fine for clones (shown only transiently during the loop)
  function cloneSlide(s) {
    const el = s.el.cloneNode(true);
    const imgs = [...el.querySelectorAll("img")];
    return {
      el,
      img: imgs[0] || null,
      imgs,
      figure: el.querySelector(".artwork"),
      meta: el.querySelector(".meta"),
      isStatement: s.isStatement,
      revealed: false
    };
  }

  // ---- geometry ----
  function measure() {
    axis = matchMedia("(max-width: 768px)").matches ? "y" : "x";
    wallSize = axis === "x" ? stage.clientWidth : stage.clientHeight;
  }

  function paint(offset) {
    track.style.transform = axis === "x"
      ? `translate3d(${-offset}px,0,0)`
      : `translate3d(0,${-offset}px,0)`;

    if (reduce) return;
    const lo = Math.max(0, Math.floor(offset / wallSize) - 1);
    const hi = Math.min(total - 1, Math.ceil(offset / wallSize) + 1);
    const now = new Set();
    for (let d = lo; d <= hi; d++) {
      const s = slides[d];
      if (!s || !s.figure) continue;
      const shift = (offset - d * wallSize) * PARALLAX;
      s.figure.style.transform = axis === "x"
        ? `translate3d(${shift}px,0,0)`
        : `translate3d(0,${shift}px,0)`;
      now.add(d);
    }
    parallaxActive.forEach(d => {
      if (!now.has(d)) { const s = slides[d]; if (s && s.figure) s.figure.style.transform = ""; }
    });
    parallaxActive = now;
  }

  // dom index a clone resolves to once settled
  function realDomFor(d) {
    if (d === total - 1) return 1;          // W0' -> first work
    if (d === 0) return total - 2;          // STMT' -> statement
    return d;
  }

  function setFill(domIndex) {
    fillLine.style.height = ((domIndex - 1) / (logicalCount - 1)) * 60 + "px";
  }
  function updateActiveTick() {
    tickEls.forEach(t => t.classList.remove("active"));
    const k = currentDom - 1;
    if (k >= 0 && k < tickEls.length) tickEls[k].classList.add("active");
  }

  // ---- reveal / preload (no spinners; white persists until ready) ----
  function reveal(d) {
    const s = slides[d];
    if (!s || s.revealed) return;
    if (s.imgs && s.imgs.length) {
      let pending = 0;
      s.imgs.forEach(img => {
        if (!img.getAttribute("src")) img.src = img.dataset.src;
        if (!(img.complete && img.naturalWidth)) {
          pending++;
          img.addEventListener("load", () => {
            if (--pending <= 0) { s.figure.classList.add("is-loaded"); s.revealed = true; }
          }, { once: true });
        }
      });
      if (pending === 0) { s.figure.classList.add("is-loaded"); s.revealed = true; }
    } else {
      s.el.classList.add("is-loaded"); // statement text fades in
      s.revealed = true;
    }
  }
  function preloadAround(d) {
    for (let i = d - 2; i <= d + 2; i++) {
      if (i >= 0 && i < total) reveal(i);
    }
  }

  // ---- navigation ----
  function canStep() { return !animating && !cooling && !gridOpen && !helpOpen; }

  function navigateTo(targetDom) {
    if (animating) return;
    animating = true;
    clearMeta();
    infoLocked = false;
    hideHint();

    const startOffset = currentOffset;
    const endOffset = targetDom * wallSize;
    const settled = realDomFor(targetDom);
    setFill(settled);
    preloadAround(targetDom);
    if (settled >= 1 && settled - 1 < tickEls.length) {
      tickEls.forEach(t => t.classList.remove("active"));
      if (settled - 1 < tickEls.length && settled - 1 >= 0) tickEls[settled - 1].classList.add("active");
    } else {
      tickEls.forEach(t => t.classList.remove("active"));
    }

    const t0 = performance.now();
    const dur = reduce ? 0 : DURATION;
    cancelAnimationFrame(rafId);

    function frame(t) {
      const p = dur ? Math.min((t - t0) / dur, 1) : 1;
      currentOffset = startOffset + (endOffset - startOffset) * ease(p);
      paint(currentOffset);
      if (p < 1) rafId = requestAnimationFrame(frame);
      else onSettle(targetDom);
    }
    rafId = requestAnimationFrame(frame);
  }

  function onSettle(targetDom) {
    currentDom = targetDom;
    const settled = realDomFor(targetDom);
    if (settled !== targetDom) {        // landed on a clone — snap silently to the real slide
      currentDom = settled;
      currentOffset = settled * wallSize;
      paint(currentOffset);
    }
    animating = false;
    cooling = true;
    setTimeout(() => { cooling = false; }, COOLDOWN);
    updateActiveTick();
    preloadAround(currentDom);
  }

  function step(dir) { navigateTo(currentDom + dir); }

  function snapTo(domIndex) {            // instant, no tween (resize / FLIP)
    cancelAnimationFrame(rafId);
    animating = false;
    currentDom = domIndex;
    currentOffset = domIndex * wallSize;
    paint(currentOffset);
    setFill(realDomFor(domIndex));
    updateActiveTick();
    preloadAround(domIndex);
  }

  // ---- metadata reveal ----
  function clearMeta() {
    slides.forEach(s => { if (s.meta) s.meta.classList.remove("show"); });
  }
  function currentMeta() {
    const s = slides[currentDom];
    return s ? s.meta : null;
  }
  function toggleInfo() {
    const m = currentMeta();
    if (!m) return;
    infoLocked = !infoLocked;
    m.classList.toggle("show", infoLocked);
  }

  // ---- grid view + FLIP ----
  function openGrid() {
    if (gridOpen) return;
    gridOpen = true;
    gridEl.style.display = "block";
    void gridEl.offsetWidth;            // reflow so the fade-in plays
    gridEl.classList.add("open");
    gridEl.setAttribute("aria-hidden", "false");
    clearMeta();
  }
  function closeGrid() {
    if (!gridOpen) return;
    gridOpen = false;
    gridEl.classList.remove("open");
    gridEl.setAttribute("aria-hidden", "true");
    setTimeout(() => { if (!gridOpen) gridEl.style.display = "none"; }, 520);
  }

  function flipToRoom(k, panel, thumbImg) {
    const targetDom = k + 1;
    const first = thumbImg.getBoundingClientRect();

    snapTo(targetDom);                   // place the room behind, instantly
    const destImg = slides[targetDom].imgs[panel] || slides[targetDom].imgs[0];

    const doFlip = () => {
      const last = destImg.getBoundingClientRect();
      if (!last.width || !first.width) { closeGrid(); return; }

      const flyer = destImg.cloneNode(true);
      flyer.id = "flyer";
      flyer.classList.add("is-loaded");
      flyer.style.left = last.left + "px";
      flyer.style.top = last.top + "px";
      flyer.style.width = last.width + "px";
      flyer.style.height = last.height + "px";
      flyer.style.opacity = "1";
      flyer.style.transition = "none";
      document.body.appendChild(flyer);

      const sx = first.width / last.width;
      const sy = first.height / last.height;
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      flyer.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;

      destImg.style.visibility = "hidden";
      gridEl.style.transition = "opacity .45s var(--ease)";
      closeGrid();

      requestAnimationFrame(() => requestAnimationFrame(() => {
        flyer.style.transition = `transform ${reduce ? 0 : 620}ms var(--ease), opacity .3s ease`;
        flyer.style.transform = "translate(0,0) scale(1,1)";
      }));

      const finish = () => {
        flyer.removeEventListener("transitionend", finish);
        flyer.remove();
        destImg.style.visibility = "";
      };
      flyer.addEventListener("transitionend", finish);
      setTimeout(finish, 900); // safety
    };

    if (destImg.complete && destImg.naturalWidth) doFlip();
    else destImg.addEventListener("load", doFlip, { once: true });
  }

  // ---- help ----
  function toggleHelp() {
    helpOpen = !helpOpen;
    helpEl.setAttribute("aria-hidden", helpOpen ? "false" : "true");
    if (helpOpen) {
      helpEl.style.display = "flex";
      void helpEl.offsetWidth;
      helpEl.classList.add("open");
    } else {
      helpEl.classList.remove("open");
      setTimeout(() => { if (!helpOpen) helpEl.style.display = "none"; }, 450);
    }
  }

  // ---- first-visit hint ----
  function showHint() {
    if (hintDone) return;
    hintEl.textContent = axis === "y" ? "scroll" : "scroll →";
    hintEl.classList.add("show");
    setTimeout(hideHint, 5200);
  }
  function hideHint() {
    if (hintDone) return;
    hintDone = true;
    hintEl.classList.remove("show");
  }

  // ---- input ----
  function onWheel(e) {
    if (gridOpen) return;            // let the grid scroll natively
    e.preventDefault();
    if (!canStep()) return;
    const dx = e.deltaX, dy = e.deltaY;
    const d = Math.abs(dx) > Math.abs(dy) ? dx : dy;
    if (Math.abs(d) < 6) return;
    step(d > 0 ? 1 : -1);
  }

  function onKey(e) {
    if (e.key === "?") { e.preventDefault(); if (!gridOpen) toggleHelp(); return; }
    if (helpOpen) { if (e.key === "Escape") toggleHelp(); return; }
    if (gridOpen) { if (e.key === "Escape" || e.key === "g" || e.key === "G") closeGrid(); return; }

    switch (e.key) {
      case "ArrowRight": case "ArrowDown": case "PageDown": case " ":
        e.preventDefault(); if (!animating) step(1); break;
      case "ArrowLeft": case "ArrowUp": case "PageUp":
        e.preventDefault(); if (!animating) step(-1); break;
      case "i": case "I": toggleInfo(); break;
      case "g": case "G": openGrid(); break;
      case "Escape": clearMeta(); infoLocked = false; break;
    }
  }

  // touch: swipe to move, long-press to summon metadata
  let tStartX = 0, tStartY = 0, tMoved = false, pressTimer = 0, pressShown = false;
  function onTouchStart(e) {
    if (gridOpen || helpOpen) return;
    const t = e.touches[0];
    tStartX = t.clientX; tStartY = t.clientY; tMoved = false; pressShown = false;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      const m = currentMeta();
      if (m && !tMoved) { m.classList.add("show"); pressShown = true; }
    }, LONGPRESS);
  }
  function onTouchMove(e) {
    if (gridOpen) return;
    const t = e.touches[0];
    if (Math.abs(t.clientX - tStartX) > 10 || Math.abs(t.clientY - tStartY) > 10) {
      tMoved = true; clearTimeout(pressTimer);
    }
    e.preventDefault();
  }
  function onTouchEnd(e) {
    if (gridOpen || helpOpen) return;
    clearTimeout(pressTimer);
    if (pressShown) { const m = currentMeta(); if (m) m.classList.remove("show"); return; }
    const t = e.changedTouches[0];
    const dx = t.clientX - tStartX, dy = t.clientY - tStartY;
    const primary = axis === "y" ? dy : dx;
    if (Math.abs(primary) > SWIPE && !animating) step(primary < 0 ? 1 : -1);
  }

  function onResize() {
    measure();
    snapTo(currentDom);
  }

  // ---- boot ----
  function init(data) {
    build(data);
    gridEl.style.display = "none";       // fully out of paint until summoned
    helpEl.style.display = "none";
    measure();
    currentDom = 1;
    currentOffset = wallSize;
    paint(currentOffset);
    setFill(1);
    updateActiveTick();
    preloadAround(currentDom);

    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    stage.addEventListener("touchstart", onTouchStart, { passive: true });
    stage.addEventListener("touchmove", onTouchMove, { passive: false });
    stage.addEventListener("touchend", onTouchEnd);
    window.addEventListener("resize", onResize);
    matchMedia("(max-width: 768px)").addEventListener("change", onResize);

    setTimeout(showHint, 1100);
  }

  fetch("artworks.json")
    .then(r => r.json())
    .then(init)
    .catch(err => {
      console.error("Could not load the gallery:", err);
      document.body.innerHTML =
        '<div class="noscript">The gallery could not load its works.<br>Please run this from a web server.</div>';
    });
})();
