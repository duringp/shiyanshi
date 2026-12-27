/* 具身智能实验室官网脚本（源码入仓：原 index.html 两段内联 <script> 拼接）*/
  // ═══ Toast ═══
  const toast = document.getElementById('toast');
  let toastTimer = null;
  function showToast(msg) {
    toast.textContent = msg; toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
  }
  // ═══ 媒体灯箱：配图/视频点击查看大图，Esc / 点击遮罩关闭 ═══
  const lightbox = document.getElementById('lightbox');
  const lightboxImg = document.getElementById('lightboxImg');
  const lightboxVideo = document.getElementById('lightboxVideo');
  const introFilm = document.getElementById('introFilm');
  const filmFinish = document.getElementById('filmFinish');
  const filmError = document.getElementById('filmError');
  const music = document.getElementById('bgm');
  let resumeMusic = false;
  // 正片在点击时才选源，旋转屏幕不切源或重置进度。无对话框支持时保留原生链接。
  if (typeof lightbox.showModal === 'function') {
    introFilm.setAttribute('aria-haspopup', 'dialog');
    introFilm.addEventListener('click', e => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      openLightbox(introFilm);
    });
  }
  function openLightbox(el) {
    if (!lightbox || !el) return;
    const film = el === introFilm;
    const video = film || el.tagName === 'VIDEO';
    if (video) {
      lightboxImg.style.display = 'none';
      const v = lightboxVideo;
      if (film) {
        resumeMusic = !music.paused;
        music.pause();
        lightbox.classList.add('is-film');
        lightbox.setAttribute('aria-label', '实验室短片《换个教室，它还能跑吗？》');
        v.src = matchMedia('(orientation: portrait)').matches ? el.dataset.portrait : el.href;
        filmError.querySelector('a').href = v.src;
      } else {
        v.src = el.currentSrc || el.src || el.dataset.lazySrc;
      }
      v.defaultMuted = v.muted = !film;
      v.style.display = 'block';
    } else {
      if (lightboxVideo) { lightboxVideo.pause(); lightboxVideo.removeAttribute('src'); lightboxVideo.style.display = 'none'; }
      lightboxImg.style.display = 'block';
      lightboxImg.src = el.currentSrc || el.src || el.dataset.src;
      lightboxImg.alt = el.alt || '';
    }
    lightbox.showModal();
    lightbox.querySelector('.lb-close').focus();
    syncMedia();
    // 同一次用户手势启动有声播放。若浏览器拦截，仍可使用原生播放控件。
    if (video) lightboxVideo.play().catch(() => {});
  }
  lightboxVideo.addEventListener('ended', () => {
    if (!lightbox.classList.contains('is-film')) return;
    lightboxVideo.style.display = 'none';
    filmFinish.hidden = false;
    filmFinish.querySelector('a').focus();
  });
  filmFinish.querySelector('a').onclick = () => lightbox.close();
  filmFinish.querySelector('button').onclick = () => {
    filmFinish.hidden = true;
    lightboxVideo.style.display = 'block';
    lightboxVideo.currentTime = 0;
    lightboxVideo.focus();
    lightboxVideo.play().catch(() => {});
  };
  lightboxVideo.addEventListener('error', () => {
    if (!lightbox.classList.contains('is-film')) return;
    lightboxVideo.style.display = 'none';
    filmError.hidden = false;
  });
  lightbox.addEventListener('close', () => {
    lightbox.classList.remove('is-film');
    lightbox.setAttribute('aria-label', '媒体查看');
    filmFinish.hidden = filmError.hidden = true;
    lightboxVideo.pause();
    lightboxVideo.removeAttribute('src');
    lightboxVideo.load();
    if (resumeMusic) music.play().catch(displayMusic);
    resumeMusic = false;
    syncMedia();
  });
  lightbox.addEventListener('click', e => {
    if (e.target === lightbox || e.target.closest('.lb-close')) lightbox.close();
  });
  function enableZoom(root) {
    root.querySelectorAll('.lightboxable').forEach(el => {
      if (el.closest('.zoom-target')) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'zoom-target';
      const title = el.alt || el.getAttribute('aria-label') || '作品';
      button.setAttribute('aria-label', (el.tagName === 'VIDEO' ? '播放视频，' : '放大查看，') + title);
      button.setAttribute('aria-haspopup', 'dialog');
      el.replaceWith(button);
      button.append(el);
      button.onclick = () => openLightbox(el);
    });
  }

  const burger = document.getElementById('navBurger');
  const mobileMenu = document.getElementById('mobileMenu');
  function setMenu(open) {
    mobileMenu.classList.toggle('open', open);
    burger.setAttribute('aria-expanded', String(open));
    burger.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单');
  }
  burger.onclick = () => setMenu(!mobileMenu.classList.contains('open'));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && mobileMenu.classList.contains('open')) {
      setMenu(false);
      burger.focus();
    }
  });
  document.addEventListener('click', e => {
    if (!burger.contains(e.target)) setMenu(false);
  });
  document.addEventListener('focusin', e => {
    if (!mobileMenu.contains(e.target) && e.target !== burger) setMenu(false);
  });

  // ═══ 静音内联：iOS Safari 判"能否自动播放"看的是 muted/playsinline 这两个内容属性 ═══
  // el.muted = true 只改运行态（property），按 HTML 规范不会写回 muted 内容属性
  // （实测 defaultMuted 仍为 false），iOS 因此认定"带声"而拒播 → 只剩封面。
  // 必须显式 setAttribute，旧 WebView 还要 webkit-playsinline。
  function markInlineMuted(v) {
    v.muted = true; v.defaultMuted = true;
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
  }

  // 观察首屏本身。固定背景即使被正文完全覆盖也会与视口相交。
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  // 部分安卓浏览器会把静音背景交给系统播放器。返回网页会再触发
  // visibilitychange 和可见性观察，不能在这些回调中调用 play()。
  const manualVideo = navigator.userAgentData?.platform === 'Android' || /\bAndroid\b/i.test(navigator.userAgent);
  const hero = document.getElementById('top');
  const heroPlay = document.getElementById('heroPlay');
  const visible = new Set();
  let playHero = !motion.matches;
  let heroVideo;
  // Let the poster and initial page assets finish before the automatic video stream competes for bandwidth.
  let heroReady = document.readyState === 'complete';
  if (!heroReady) addEventListener('load', () => {
    heroReady = true;
    syncMedia();
  }, {once:true});
  function updateVideo(video) {
    const isHero = video === heroVideo;
    const active = visible.has(isHero ? hero : video) && !document.hidden && !lightbox.open;
    if (!active) {
      video.pause();
      return;
    }
    if (isHero) {
      if (manualVideo || !heroReady) return;
      if (!playHero) {
        video.pause();
        return;
      }
    } else if (motion.matches || manualVideo) {
      // 安卓和减弱动效模式只获取作品首帧，点击放大后再播放。
      video.pause();
      if (!video.hasAttribute('src')) {
        video.preload = 'metadata';
        video.src = video.dataset.lazySrc + '#t=0.1';
      }
      return;
    }
    startPreview(video);
  }
  function startPreview(video) {
    const source = video.dataset.lazySrc;
    if (source && video.getAttribute('src') !== source) video.src = source;
    if (source && video.paused) video.play().catch(error => {
      if (video === heroVideo && error.name !== 'AbortError') {
        playHero = false;
        renderHeroButton();
        if (manualVideo) showToast('背景视频暂时无法播放');
      }
    });
  }
  function renderHeroButton() {
    heroPlay.hidden = !heroVideo;
    const playing = manualVideo ? !!heroVideo && !heroVideo.paused && !heroVideo.ended : playHero;
    heroPlay.setAttribute('aria-pressed', String(playing));
    heroPlay.title = heroPlay.querySelector('span').textContent = playing ? '暂停背景' : '播放背景';
  }
  function syncMedia() {
    if (heroVideo) updateVideo(heroVideo);
    renderHeroButton();
    visible.forEach(el => { if (el !== hero) updateVideo(el); });
  }
  heroPlay.onclick = () => {
    if (!heroVideo) return;
    if (manualVideo) {
      if (heroVideo.paused) startPreview(heroVideo);
      else heroVideo.pause();
      renderHeroButton();
      return;
    }
    playHero = !playHero;
    syncMedia();
  };
  motion.addEventListener('change', () => {
    if (manualVideo && motion.matches) heroVideo?.pause();
    playHero = !motion.matches;
    syncMedia();
  });
  if (manualVideo) {
    const stopBackground = () => heroVideo?.pause();
    addEventListener('pagehide', stopBackground);
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement) stopBackground();
    });
    hero.addEventListener('webkitendfullscreen', stopBackground, true);
    hero.addEventListener('x5videoexitfullscreen', stopBackground, true);
    for (const event of ['play', 'pause', 'ended']) {
      hero.addEventListener(event, renderHeroButton, true);
    }
  }
  document.addEventListener('visibilitychange', syncMedia);
  const vio = new IntersectionObserver(entries => {
    entries.forEach(({target, isIntersecting, intersectionRatio}) => {
      if (isIntersecting && intersectionRatio >= 0.001) visible.add(target);
      else {
        visible.delete(target);
        if (target !== hero) target.pause();
      }
    });
    syncMedia();
  }, {threshold:0.001});
  vio.observe(hero);
  function lazyVideo(video, url) {
    markInlineMuted(video);
    video.loop = !manualVideo;
    video.preload = 'none';
    video.dataset.lazySrc = url;
    vio.observe(video);
    updateVideo(video);
  }
  const imagesNear = new IntersectionObserver(entries => {
    entries.forEach(({target, isIntersecting}) => {
      if (!isIntersecting) return;
      target.src = target.dataset.src;
      imagesNear.unobserve(target);
    });
  }, {rootMargin:'180px'});
  const musicButton = document.getElementById('bgmBtn');
  function displayMusic() {
    const playing = !music.paused;
    musicButton.setAttribute('aria-pressed', String(playing));
    musicButton.querySelector('.ic-on').style.display = playing ? '' : 'none';
    musicButton.querySelector('.ic-off').style.display = playing ? 'none' : '';
    musicButton.title = musicButton.querySelector('span').textContent = playing ? '关闭音乐' : '开启音乐';
  }
  music.addEventListener('playing', displayMusic);
  music.addEventListener('pause', displayMusic);
  musicButton.onclick = () => {
    if (music.paused) music.play().catch(() => showToast('音乐暂时无法播放'));
    else music.pause();
  };
  displayMusic();

  // ═══ 滚动渐入（进入视口 15% 且过底部 6% 缓冲才触发，动效更可见） ═══
  const io = new IntersectionObserver(entries => {
    entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('visible'); io.unobserve(e.target); } });
  }, { threshold: 0.15, rootMargin: '0px 0px -6% 0px' });
  // 动态配图逐张错峰浮现
  document.querySelectorAll('.news-photos').forEach(g => {
    [...g.querySelectorAll('img')].forEach((el, i) => {
      el.classList.add('reveal');
      el.style.transitionDelay = i * 0.12 + 's';
    });
  });
  document.querySelectorAll('.reveal').forEach(el => io.observe(el));

  // ═══ 板块内容错峰渐入 ═══
  document.querySelectorAll('.research-grid, .team-grid, .gallery-masonry, .charts-row, .showcase-track').forEach(grid => {
    [...grid.querySelectorAll('.reveal')].forEach((el, i) => {
      el.style.transitionDelay = (i % 6) * 0.08 + 's';
    });
  });

  // ═══ 数字滚动（≥10 自动带 + 号） ═══
  const cio = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (!e.isIntersecting) return; cio.unobserve(e.target);
      if (motion.matches) { e.target.textContent = e.target.dataset.count; return; }
      const target = +e.target.dataset.count, t0 = performance.now(), dur = 1200;
      (function tick(t) {
        const p = Math.min((t - t0) / dur, 1), ease = 1 - Math.pow(1 - p, 3);
        e.target.textContent = Math.round(target * ease) + (p < 1 ? '' : (target >= 10 ? '+' : ''));
        if (p < 1) requestAnimationFrame(tick);
      })(t0);
    });
  }, { threshold: 0.6 });
  document.querySelectorAll('[data-count]').forEach(el => cio.observe(el));

  // 采用浏览器原生滑动，键盘和触屏使用同一套定位逻辑。
  const track = document.getElementById('sc-track');
  const cards = Array.from(track.children);
  const prev = document.getElementById('sc-prev');
  const next = document.getElementById('sc-next');
  let current = 0;
  function slideOffset(i) { return cards[i].offsetLeft - cards[0].offsetLeft; }
  function updateSlides() {
    const offset = track.scrollLeft;
    current = cards.reduce((best, _, i) =>
      Math.abs(slideOffset(i)-offset) < Math.abs(slideOffset(best)-offset) ? i : best, 0);
    prev.disabled = offset < 1;
    next.disabled = offset + track.clientWidth >= track.scrollWidth - 1;
    const label = document.getElementById('sc-count');
    label.hidden = track.clientWidth >= 768;
    const counter = (current + 1) + ' / ' + cards.length;
    if (label.textContent !== counter) label.textContent = counter;
  }
  function goSlide(i) {
    if (cards[i]) track.scrollTo({left:slideOffset(i), behavior:motion.matches ? 'instant' : 'smooth'});
  }
  track.addEventListener('click', e => {
    const caption = e.target.closest('.v-tag');
    if (caption) caption.closest('.showcase-card').querySelector('.zoom-target')?.click();
  });
  prev.onclick = () => goSlide(current - 1);
  next.onclick = () => goSlide(current + 1);
  track.addEventListener('scroll', updateSlides, {passive:true});
  addEventListener('resize', updateSlides);
  updateSlides();

/* 主页内容动态化：向管理平台后端拉取已发布的文案与配图并替换页面元素。
 * data-hp="<key>" 文本 / data-hp-img="<key>" 图片；接口不可用或超时时静默回退页面默认值（渐进增强）。 */
(function () {


  // 比例变量 --hp-ar 落在「框」上（卡片/格/招新图），裁切变量落在框上再继承给 img/video；
  // 其余媒体位（动态配图、二维码）的 CSS 把四个变量都读在元素自身，直接设在元素上。
  var FRAME_SEL = '.showcase-card, .g-item, .join-img';
  function applyFrame(node, m) {
    if (!m || !m.fit) return;
    var frame = (node.closest && node.closest(FRAME_SEL)) || node;
    frame.style.setProperty('--hp-fit', m.fit);
    frame.style.setProperty('--hp-focus-x', m.focus_x + '%');
    frame.style.setProperty('--hp-focus-y', m.focus_y + '%');
    frame.style.setProperty('--hp-zoom', String((Number(m.zoom) || 100) / 100));
  }
  // 配置就绪后才选择视频，避免窄屏先下载未展示的横版素材。
  const host = hero.querySelector('.hero-media');
  const base = host.querySelector('.bg');
  const narrow = matchMedia('(max-width: 767px)');
  let portrait;
  function paintHeroPortrait() {
    const showPortrait = narrow.matches && portrait && portrait.url;
    const url = showPortrait ? portrait.url : base.dataset.source;
    const tag = showPortrait && portrait.type !== 'video' ? 'IMG' : 'VIDEO';
    let el = host.querySelector('.bg');
    host.classList.toggle('has-portrait', !!showPortrait);
    if (tag !== el.tagName || el.dataset.lazySrc !== url) {
      if (el.tagName === 'VIDEO' && el.hasAttribute('src')) {
        el.pause();
        el.removeAttribute('src');
        el.load();
      }
      const fresh = document.createElement(tag.toLowerCase());
      fresh.dataset.lazySrc = url;
      if (tag === 'VIDEO') {
        markInlineMuted(fresh);
        fresh.poster = base.poster;
        fresh.loop = !manualVideo;
        fresh.preload = 'none';
      } else {
        fresh.alt = portrait.alt || '';
        fresh.src = url;
      }
      el.replaceWith(fresh);
      el = fresh;
    }
    el.className = showPortrait ? 'bg hp-portrait' : 'bg';
    if (showPortrait) applyFrame(el, portrait);
    heroVideo = tag === 'VIDEO' ? el : null;
    syncMedia();
  }
  narrow.addEventListener('change', paintHeroPortrait);
  function applyText(map) {
    if (!map) return;
    Object.keys(map).forEach(function (k) {
      var el = document.querySelector('[data-hp="' + k + '"]');
      if (el && typeof map[k] === 'string') el.textContent = map[k];
    });
    // 邮箱位（如「加入我们」的联系按钮）：可见文字与 mailto: 目标一起改，
    // 只替换 textContent 会让按钮显示新邮箱却仍然发往旧地址。
    document.querySelectorAll('[data-hp-mail]').forEach(function (a) {
      var v = map[a.getAttribute('data-hp-mail')];
      a.hidden = !v || /@example\./i.test(v);
      if (!a.hidden) a.href = 'mailto:' + v;
      else a.removeAttribute('href');
    });
  }

  // 媒体位：url/type 走 src 替换，fit/focus/zoom 走 CSS 变量（与后台预览盒同一套）
  function applyImages(map = {}) {
    portrait = map['hero.portrait'];
    paintHeroPortrait();
    document.querySelectorAll('[data-hp-img]').forEach(node => {
      const key = node.dataset.hpImg;
      const m = map[key] || {};
      const url = m.url || node.dataset.src;
      if (!url) return;
      const tag = m.type === 'video' ? 'VIDEO' : 'IMG';
      const label = m.alt || node.alt || node.getAttribute('aria-label') || key;
      if (node.tagName !== tag) {
        const fresh = document.createElement(tag.toLowerCase());
        fresh.className = 'lightboxable';
        fresh.dataset.hpImg = key;
        if (node.tagName === 'VIDEO') {
          node.pause();
          vio.unobserve(node);
          visible.delete(node);
        } else imagesNear.unobserve(node);
        (node.closest('.zoom-target') || node).replaceWith(fresh);
        node = fresh;
      }
      if (tag === 'VIDEO') {
        node.setAttribute('aria-label', label);
        lazyVideo(node, url);
      } else {
        node.alt = label;
        node.dataset.src = url;
        if (node.getAttribute('src') !== url) imagesNear.observe(node);
      }
      applyFrame(node, m);
    });
    enableZoom(document);
  }

  // 作品集：整块重渲染（顺序/增删/隐藏都由后台数据决定）；
  // 请求失败才回退静态内容，后台全部隐藏时不应再显示默认作品。
  function renderWorks(list) {
    var grid = document.getElementById('worksGrid');
    if (!grid) return;
    if (!Array.isArray(list)) {
      grid.querySelectorAll('img[data-src]').forEach(img => imagesNear.observe(img));
      return;
    }
    grid.querySelectorAll('img').forEach(img => imagesNear.unobserve(img));
    var html = '';
    list.forEach(function (w) {
      if (!w || !w.url) return;
      var u = esc(w.url);
      html += '<div class="g-item reveal"><img class="lightboxable" loading="lazy" decoding="async" data-src="' + u +
        '" alt="' + esc(w.alt || w.title || '实验室作品') + '">' +
        '<div class="v-mask"></div><div class="v-cap"><span class="name">' + esc(w.title || '') +
        '</span><span class="idx">' + esc(w.tag || '') + '</span></div></div>';
    });
    document.getElementById('gallery').hidden = !html;
    grid.innerHTML = html;
    grid.querySelectorAll('img[data-src]').forEach(img => imagesNear.observe(img));
    enableZoom(grid);
    // 新节点要重新挂入场动画观察器（io 是本文件顶层创建的）
    grid.querySelectorAll('.reveal').forEach(function (el) { io.observe(el); });
  }

  // 团队成员：老师渲染成 leader-card 卡，学生渲染成网格 member。
  // 有头像用 <img>，无头像用「姓氏 + 渐变圆」（后台的 color 已解析成渐变 CSS 下发）。
  function memberAvatar(m) {
    if (m.avatar) {
      var u = m.avatar;
      return '<img class="avatar" loading="lazy" decoding="async" src="' + esc(u) +
        '" alt="' + esc(m.alt || m.name || '') + '">';
    }
    return '<span class="avatar" style="background:' + esc(m.color || '') + '">' + esc(m.initial || '') + '</span>';
  }

  // 获奖履历：后台一行一条（与「个人介绍」分开存、分块渲染），空则不渲染这一块
  function awardsBlock(list) {
    var items = (list || []).filter(function (s) { return s && String(s).trim(); });
    if (!items.length) return '';
    var li = '';
    items.forEach(function (s) { li += '<li title="' + esc(s) + '">' + esc(s) + '</li>'; });
    return '<div class="awards-head">获奖履历</div><ul class="awards">' + li + '</ul>';
  }

  // 是否真的被裁：临时解除裁切量真实高度（-webkit-line-clamp 下 scrollHeight 不可靠）
  function isClipped(el) {
    if (!el) return false;
    el.classList.add('is-measuring');
    var full = el.scrollHeight;
    el.classList.remove('is-measuring');
    return full > el.clientHeight + 2;
  }

  // 折叠态：学生卡最多露 3 条履历、老师卡 5 条（由 CSS 的 :nth-child(n+X) 隐藏多余项）
  var AWARD_CAP = { 'leader-card': 5, member: 3 };
  function syncCollapse(root) {
    if (!root) return;
    root.querySelectorAll('.leader-card, .member').forEach(function (card) {
      var old = card.querySelector('.card-toggle');
      if (old) old.remove();
      card.classList.remove('expanded');
      var bio = card.querySelector('.bio');
      var cap = card.classList.contains('leader-card') ? AWARD_CAP['leader-card'] : AWARD_CAP.member;
      var awards = card.querySelectorAll('.awards li').length;
      var bioOver = isClipped(bio);
      if (!bioOver && awards <= cap) return;
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'card-toggle';
      b.setAttribute('aria-expanded', 'false');
      // 介绍被裁时优先提示"读全文"，否则提示还剩几条履历
      b.textContent = bioOver ? '展开全文' : '展开全部（共 ' + awards + ' 项）';
      // 老师卡是横向 flex：按钮要塞进文字列，不能直接挂到卡片上变成第三个 flex 项
      var host = card.classList.contains('leader-card') ? (card.querySelector('.leader-info') || card) : card;
      host.appendChild(b);
    });
  }

  // 展开/收起：卡片是整块重渲染的，事件委托只注册一次
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('.card-toggle') : null;
    if (!b) return;
    var card = b.closest('.leader-card, .member');
    if (!card) return;
    var on = card.classList.toggle('expanded');
    if (!b.dataset.label) b.dataset.label = b.textContent;
    b.textContent = on ? '收起' : b.dataset.label;
    b.setAttribute('aria-expanded', on ? 'true' : 'false');
  });

  // 接口一旦返回就整块接管（含"后台把人删光了"这种空数组），只有接口失败/超时才保留 HTML 静态名单
  function renderMembers(m) {
    if (!m) return;
    var leaders = document.getElementById('teamLeaders');
    var grid = document.getElementById('teamGrid');
    var teachers = (m.teachers || []).filter(t => !/示例，请替换/.test(t.name));
    var students = m.students || [];
    document.getElementById('team').hidden = !teachers.length && !students.length;
    if (leaders) {
      var lh = '';
      teachers.forEach(function (t) {
        lh += '<div class="leader-card reveal">' + memberAvatar(t) +
          '<div class="leader-info"><h3>' + esc(t.name || '') + '</h3>' +
          (t.role ? '<div class="title">' + esc(t.role) + '</div>' : '') +
          (t.bio ? '<p class="bio">' + esc(t.bio) + '</p>' : '') +
          awardsBlock(t.awards) +
          (t.email && !/@example\./i.test(t.email) ? '<a class="mail" href="mailto:' + esc(t.email) + '">' + esc(t.email) + '</a>' : '') +
          '</div></div>';
      });
      leaders.innerHTML = lh;
      syncCollapse(leaders);
      leaders.querySelectorAll('.reveal').forEach(function (el) { io.observe(el); });
    }
    if (grid) {
      var gh = '';
      students.forEach(function (s) {
        gh += '<div class="member reveal">' + memberAvatar(s) +
          '<h4>' + esc(s.name || '') + '</h4>' +
          (s.role ? '<div class="role">' + esc(s.role) + '</div>' : '') +
          (s.bio ? '<p class="bio">' + esc(s.bio) + '</p>' : '') +
          awardsBlock(s.awards) +
          '</div>';
      });
      grid.innerHTML = gh;
      syncCollapse(grid);
      grid.querySelectorAll('.reveal').forEach(function (el) { io.observe(el); });
    }
  }

  // 报名材料：后台配置的可下载文档（pdf/doc/docx）。
  // 为空 / 全部隐藏 / 未上传文件 → 整块保持 hidden，官网不出现该区域。
  function renderDocs(list) {
    var box = document.getElementById('joinDocs');
    if (!box) return;
    var host = box.querySelector('.join-docs-list');
    var html = '';
    (list || []).forEach(function (d) {
      if (!d || !d.url) return;
      // 下载名优先用后台记录的原始文件名（磁盘名可能被 Django 去重加了后缀）
      var fname = String(d.name || d.title || 'download').replace(/[\\/:*?"<>|]/g, '_');
      html += '<a class="btn-solid btn-doc" href="' + esc(d.url.split('?')[0]) +
        '" download="' + esc(fname) + '">' + esc(d.title || d.name || '下载') + '</a>';
    });
    if (host) host.innerHTML = html;
    box.hidden = !html;
  }

  // 官网与报名页同用服务端判定的状态。预览模式仍可编辑报名材料与群码。
  let joinDocs, joinTimer, joinChecked = 0;
  function renderRecruit(info) {
    const box = document.getElementById('joinStatus');
    const qr = document.querySelector('.footer-qr');
    const open = info?.state === 'open' && info.canRegister;
    const closed = info?.state === 'closed';
    const scheduled = info?.state === 'scheduled';
    if (qr) qr.hidden = !open;
    renderDocs(open ? joinDocs : []);
    if (!box) return;
    box.hidden = !info;
    if (!info) return;
    const date = scheduled ? info.opensAt : info.closesAt;
    const when = Date.parse(date) ? new Date(date).toLocaleString('zh-CN', {
      timeZone:'Asia/Shanghai', month:'long', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false
    }) : '';
    box.querySelector('strong').textContent = open ? '本期招新进行中' : closed ? '本期报名已截止' :
      scheduled ? '本期招新尚未开始' : '本期招新已结束';
    box.querySelector('p').textContent = open ? (when ? '报名截至 ' + when + '（北京时间）。' : '注册考核账号，开始你的第一次挑战。')
      : closed ? '已报名的同学仍可登录，继续完成考核。'
      : scheduled ? (when ? when + ' 开放报名（北京时间）。' : '请留意实验室后续的招新通知。')
      : '感谢你的关注与支持，期待下一次与你相遇。';
    const link = box.querySelector('a');
    link.hidden = !open && !closed;
    if (open || closed) {
      link.href = open ? '/login/#register' : '/login/';
      link.textContent = open ? '注册参加考核 ↗' : '登录考核账号 ↗';
    } else link.removeAttribute('href');
    joinChecked = Date.now();
    const changes = [info.opensAt, info.closesAt, info.endsAt].map(Date.parse).filter(t => t > joinChecked);
    clearTimeout(joinTimer);
    if (changes.length) joinTimer = setTimeout(checkRecruit, Math.min(86400000, Math.min(...changes) - joinChecked + 500));
  }
  async function checkRecruit() {
    if (document.hidden || !joinChecked) return;
    try {
      const response = await fetch('/api/recruit/status', {credentials:'omit', cache:'no-store'});
      if (response.ok) renderRecruit((await response.json()).data);
    } catch { /* 暂时断网时保留最近一次的状态，报名仍须通过服务端校验。 */ }
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // 后台「实时预览」：把正在编辑的那个位描边并滚到视野里，便于对照
  function highlightSlot(key) {
    var node = key === 'hero.portrait'
      ? document.querySelector('.hero-media')
      : document.querySelector('[data-hp-img="' + key + '"], [data-hp="' + key + '"]');
    document.querySelectorAll('.hp-hl').forEach(function (el) { el.classList.remove('hp-hl'); });
    if (!node) return;
    var frame = (node.closest && node.closest(FRAME_SEL)) || node;
    frame.classList.add('hp-hl');
    if (frame.closest('#sc-track')) {
      track.scrollTo({left:slideOffset(cards.indexOf(frame)), behavior:'instant'});
    }
    if (key === 'hero.portrait' || key === 'hero.title') window.scrollTo({top:0, behavior:'instant'});
    else frame.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  }

  // 预览态：等后台 postMessage 下发草稿（不自己拉接口，免得草稿被服务端数据覆盖）
  let previous = {};
  function paint(data) {
    applyText(data.text);
    applyImages(data.images);
    if (document.documentElement.classList.contains('hp-preview') || location.protocol === 'file:') {
      const qr = document.querySelector('.footer-qr');
      if (qr) qr.hidden = false;
      renderDocs(data.docs);
    } else {
      joinDocs = data.docs;
      renderRecruit(data.recruit);
    }
    // 拖动焦点时只更新构图，避免重复构建整墙的作品和团队。
    for (const [key, render] of [['works',renderWorks], ['members',renderMembers]]) {
      const value = JSON.stringify(data[key] ?? null);
      if (previous[key] !== value) {
        render(data[key]);
        previous[key] = value;
      }
    }
    if (data.focusKey) highlightSlot(data.focusKey);
  }
  if (new URLSearchParams(location.search).get('preview') === '1' && parent !== window) {
    document.documentElement.classList.add('hp-preview');
    addEventListener('message', e => {
      if (e.origin === location.origin && e.source === parent && e.data?.type === 'hp-preview') paint(e.data);
    });
    return;
  }
  // 本地直接打开静态首页时，使用内置内容和相邻的媒体文件。
  if (location.protocol === 'file:') {
    paint({});
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  function refreshJoin() {
    if (Date.now() - joinChecked > 20000) checkRecruit();
  }
  document.addEventListener('visibilitychange', refreshJoin);
  const joinSection = document.getElementById('join');
  if (joinSection) new IntersectionObserver(entries => {
    if (entries[0]?.isIntersecting) refreshJoin();
  }).observe(joinSection);
  const bootstrap = document.getElementById('hp-bootstrap');
  if (bootstrap) {
    let data;
    try { data = JSON.parse(bootstrap.textContent); } catch { /* use API fallback */ }
    if (data) {
      clearTimeout(timer);
      paint(data);
      return;
    }
  }
  // 仅刷新轻量配置，媒体复用服务端提供的带版本静态路径或独立上传地址。
  fetch('/api/homepage/public', {signal:controller.signal, credentials:'omit', cache:'no-store'})
    .then(r => r.ok ? r.json() : {})
    .catch(() => ({}))
    .then(data => paint(data?.data || data || {}))
    .finally(() => clearTimeout(timer));
})();
