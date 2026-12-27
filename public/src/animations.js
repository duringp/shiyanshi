'use strict';
// 界面动效（克制版）：卡片浮现，统计数值首帧直接显示。
// - 位移 ≤24px、时长 ≤0.6s、单次播放不循环
// - 尊重 prefers-reduced-motion：系统开启减动效时完全跳过
// - 元素超过 60 个时降级为无动画（低性能设备）
function initAnimations() {
  if (typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return;
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  } catch (e) {
    return;
  }
  const TARGETS = '.panel, .member-card, .task-card, .contest-card, .news-card, .competition-brief';
  const seen = new WeakSet();
  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const el = en.target;
        el.classList.add('in');
        io.unobserve(el);
      }
    },
    { threshold: 0.01 },
  );
  // Only inspect newly inserted elements. Separate geometry reads from class writes.
  function collect(roots) {
    const pending = new Set();
    for (const root of roots) {
      if (root.nodeType !== 1 || !root.isConnected || root.closest('dialog,.forum-page')) continue;
      if (root.matches(TARGETS)) pending.add(root);
      for (const el of root.querySelectorAll(TARGETS)) {
        if (!seen.has(el)) pending.add(el);
        if (pending.size > 60) return;
      }
    }
    const measured = [];
    for (const el of pending) {
      if (seen.has(el) || el.closest('dialog,.forum-page')) continue;
      seen.add(el);
      measured.push([el, el.getBoundingClientRect().height > window.innerHeight * .7]);
    }
    for (const [el, large] of measured) {
      if (large) { el.classList.add('in'); continue; }
      el.classList.add('anim-target');
      io.observe(el);
    }
  }
  const root = document.querySelector('#app') || document.body;
  if (!root || !root.querySelectorAll) return;
  collect([root]);
  const mo = new MutationObserver(records => {
    const roots = new Set();
    for (const entry of records) {
      if (entry.target !== root && !entry.target.closest?.('#content')) continue;
      for (const node of entry.addedNodes) if (node.nodeType === 1) roots.add(node);
    }
    if (roots.size) collect(roots);
  });
  mo.observe(root, { childList: true, subtree: true });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAnimations, { once: true });
else initAnimations();
