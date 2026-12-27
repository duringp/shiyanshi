'use strict';

// Keep image placement in the Markdown itself so local drafts, server drafts and edits agree.
const forumImageSizes = ['50', '75', '100'];
const forumImageAnchors = new WeakMap();
const forumPictureReady = m => m.kind === 'image' && m.url && !['uploading','cancelled'].includes(m.state);

function forumPictureToken(url, caption = '', size = '100') {
  const text = caption.replace(/[\r\n]+/g,' ').replace(/[\\[\]*_`~<>&|]/g,'\\$&');
  return `![${text}](${url} "${forumImageSizes.includes(size) ? size : '100'}%")`;
}

function forumPictureRefs(editor) {
  const files = new Map(editor.media.filter(forumPictureReady).map(m => [m.url, m]));
  const refs = [];
  if (!files.size || !editor.body) return refs;
  // Only manage local image references. Leave examples inside fenced and inline code alone.
  const token = /`+[^`\n]*`+|!\[((?:\\.|[^\]\\\n])*)\]\([ \t]*(\/media\/forum\/[\w./-]+)(?:[ \t]+(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'))?[ \t]*\)/g;
  let fence = '', offset = 0;
  for (const line of editor.body.split('\n')) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
    } else if (marker) {
      fence = marker[1];
    } else if (line.includes('![')) {
      for (const match of line.matchAll(token)) {
        const file = files.get(match[2]);
        if (!file || /(?:^|[^\\])(?:\\\\)*\\$/.test(line.slice(0,match.index))) continue;
        const start = offset + match.index;
        const width = (match[3] || match[4] || '').match(/^(50|75|100)%$/);
        refs.push({file, start, end:start + match[0].length, raw:match[0],
          caption:match[1].replace(/\\([\\[\]*_`~<>&|])/g,'$1'), size:width?.[1] || '100'});
      }
    }
    offset += line.length + 1;
  }
  return refs;
}

function forumPictureHasOtherReferences(editor, file) {
  if (!file.url) return false;
  let remaining = editor.body;
  for (const ref of forumPictureRefs(editor).reverse()) {
    if (ref.file === file) remaining = remaining.slice(0,ref.start) + remaining.slice(ref.end);
  }
  return remaining.includes(file.url);
}

function forumOrderedMedia(editor) {
  if (editor.need) return editor.media;
  const inline = new Set(forumPictureRefs(editor).map(ref => ref.file));
  return [...inline, ...editor.media.filter(m => !inline.has(m))];
}

function forumFooterMedia(post) {
  // Only an actual <img> in the sanitized article hides an attachment (never a code example).
  const used = new Set(Array.from((post.html || '').matchAll(/<img\b[^>]*?\ssrc="([^"]+)"/gi), m => m[1]));
  return post.media.filter(m => m.kind !== 'image' || !used.has(m.url));
}

// Private media is served with no-store. Reuse loaded image nodes while editing the text.
function forumRenderPreview(target, html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const selector = 'img[src^="/media/forum/"]';
  const current = Array.from(target.querySelectorAll(selector));
  for (const img of template.content.querySelectorAll(selector)) {
    const index = current.findIndex(old => old.getAttribute('src') === img.getAttribute('src'));
    if (index === -1) continue;
    const old = current.splice(index,1)[0];
    old.alt = img.alt;
    if (img.title) old.title = img.title;
    else old.removeAttribute('title');
    img.replaceWith(old);
  }
  target.replaceChildren(template.content);
}

function forumEnhancePictures(area) {
  if (area.id !== 'forum-preview' && !area.matches?.('.community-article > .f-markdown')) return;
  for (const img of area.querySelectorAll('img[src^="/media/forum/"]')) {
    if (img.closest('.f-inline-picture,a')) continue;
    const figure = document.createElement('span');
    figure.className = 'f-inline-picture';
    const width = img.title.match(/^(50|75|100)%$/);
    if (width) {
      figure.dataset.width = width[1];
      img.removeAttribute('title');
    }
    const zoom = document.createElement('button');
    zoom.type = 'button';
    zoom.dataset.action = 'task-lightbox';
    zoom.dataset.url = img.getAttribute('src');
    zoom.setAttribute('aria-label', img.alt ? '查看原图，' + img.alt : '查看原图');
    img.replaceWith(figure);
    zoom.append(img);
    figure.append(zoom);
    if (img.alt.trim()) {
      const caption = document.createElement('span');
      caption.className = 'f-picture-caption';
      caption.textContent = img.alt;
      figure.append(caption);
    }
  }
}

function forumPicturePicker() {
  return `<label class="btn forum-attach-picker f-picture-picker" title="插入到光标处，每张最多 10 MB，每篇最多 9 张">${icon('image','f-action-icon')}插入图片<input type="file" id="forum-inline-files" multiple accept=".jpg,.jpeg,.png,.gif,.webp" aria-label="插入图片"></label>`;
}

function forumPictureHint(editor) {
  return forumImageAnchors.get(editor)?.size ? '正在上传图片，完成后会自动插入' : '可以直接粘贴截图，或把图片拖到段落间';
}

function forumRefreshPictureHint(editor) {
  if (editor !== FORUM.editor) return;
  const hint = document.querySelector('#forum-image-hint');
  if (hint) hint.textContent = forumPictureHint(editor);
}

function forumPictureList(editor) {
  const images = editor.media.filter(m => m.kind === 'image');
  if (!images.length) return '';
  const refs = forumPictureRefs(editor);
  const tail = images.filter(file => !refs.some(ref => ref.file === file));
  function row(file, ref, index) {
    if (!forumPictureReady(file)) return forumMedia(file, true);
    const label = ref ? '图 ' + (index + 1) : '文末附件';
    const action = (key, text, disabled = false) => `<button type="button" data-image-action="${key}" aria-label="${text}，${label}" ${disabled ? 'disabled' : ''}>${text}</button>`;
    return `<div class="f-picture-row" data-inline-id="${esc(file.id)}" data-picture-index="${index}">
      <button type="button" class="f-picture-thumb" data-action="task-lightbox" data-url="${esc(file.url)}" aria-label="放大${label}">
        <img src="${esc(file.poster || file.url+'?thumb=1')}" alt="" loading="lazy" decoding="async">
      </button>
      <span class="f-picture-number">${label}</span>
      ${ref ? `<input data-image-caption aria-label="${label}说明" maxlength="160" placeholder="添加图片说明（选填）" value="${esc(ref.caption)}">
        <select data-image-size aria-label="${label}宽度">${forumImageSizes.map(size => `<option value="${size}" ${size === ref.size ? 'selected' : ''}>${size}%</option>`).join('')}</select>`
        : `<span class="f-picture-name">${esc(file.name)}</span>`}
      <div class="f-picture-actions">
        ${ref ? action('up','上移', index === 0) + action('down','下移', index === refs.length - 1) + action('detach','移到文末') : action('insert','插入正文')}
        ${action('remove','删除')}
      </div>
    </div>${file.state === 'failed' ? `<div class="f-picture-failure">${esc(file.error || '缩略图处理失败')} ${file.canRetry ? forumButton('重试处理','media-retry',file.id,'small') : ''}</div>` : ''}`;
  }
  return `<div class="f-picture-head"><strong>图片 <span>${images.length} / 9</span></strong><small>上移、下移可交换图片位置</small></div>
    ${refs.map((ref,i) => row(ref.file,ref,i)).join('')}${tail.map(file => row(file,null,-1)).join('')}`;
}

function forumRefreshMedia(editor) {
  if (!editor || editor !== FORUM.editor) return;
  const list = document.querySelector('#forum-upload-list');
  const attachments = editor.media.filter(m => editor.need || m.kind !== 'image');
  if (list) list.innerHTML = attachments.map(m => forumMedia(m,true)).join('');
  const summary = document.querySelector('#forum-attachment-count');
  if (summary) summary.textContent = attachments.length ? attachments.length + ' 个附件' : '按需添加';
  forumSyncPictures(editor,true);
}

// Text can change while a file is in flight. Move pending insertion points with those edits.
function forumPictureBodyChange(editor, value) {
  const anchors = forumImageAnchors.get(editor);
  const old = editor.body;
  if (!anchors?.size || old === value) return;
  let start = 0, end = old.length, next = value.length;
  while (start < Math.min(end,next) && old[start] === value[start]) start++;
  while (end > start && next > start && old[end-1] === value[next-1]) { end--; next--; }
  for (const anchor of anchors) {
    if (anchor.pos > end) anchor.pos += next - end;
    else if (anchor.pos > start) anchor.pos = next;
  }
}

function forumChangePictureText(box, start, end, text, insert = false) {
  if (box.value.length + text.length - (end-start) > box.maxLength) {
    toast('正文已达到字数上限，请缩短正文后重试。图片仍保留在附件中。', true);
    return false;
  }
  const follow = insert && box.selectionStart === start && box.selectionEnd === start;
  box.setRangeText(text, start, end, follow ? 'end' : 'preserve');
  box.dispatchEvent(new Event('input',{bubbles:true}));
  return true;
}

function forumInsertPicture(file, anchor) {
  const box = document.querySelector('#forum-body');
  const editor = FORUM.editor;
  if (!box || !editor || editor.need || !editor.media.includes(file) || !forumPictureReady(file)) return;
  let pos = Math.min(anchor.pos, box.value.length);
  // A drop inside an existing picture must not split its Markdown.
  const existing = forumPictureRefs(editor).find(ref => ref.start < pos && pos < ref.end);
  if (existing) pos = existing.end;
  const before = box.value.slice(0,pos), after = box.value.slice(pos);
  const prefix = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const suffix = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const text = prefix + forumPictureToken(file.url, file.inlineCaption, file.inlineSize) + suffix;
  if (forumChangePictureText(box,pos,pos,text,true)) {
    for (const other of forumImageAnchors.get(editor) || []) {
      if (other.pos === pos) other.pos = pos + text.length;
    }
    anchor.pos = pos + text.length;
    if (document.activeElement?.matches('#forum-inline-files,#forum-files,[data-image-action=insert]')) box.focus({preventScroll:true});
  }
}

function forumRemovePictureRefs(editor, file) {
  const refs = forumPictureRefs(editor).filter(ref => ref.file === file);
  const box = document.querySelector('#forum-body');
  if (!refs.length || !box) return;
  for (const ref of refs.reverse()) box.setRangeText('', ref.start, ref.end, 'preserve');
  box.dispatchEvent(new Event('input',{bubbles:true}));
}

function forumPictureControl(target) {
  const row = target.closest?.('#forum-image-list [data-inline-id]');
  const editor = FORUM.editor;
  const box = document.querySelector('#forum-body');
  if (!row || !editor || !box || FORUM.publishing) return;
  const file = editor.media.find(m => m.id === row.dataset.inlineId);
  if (!file) return;
  const action = target.dataset.imageAction;
  if (action === 'remove') {
    return window.FORUM_ACTIONS['forum-upload-remove'](file.id);
  }
  if (action === 'insert') {
    forumInsertPicture(file, {pos:box.selectionStart});
    return;
  }
  const refs = forumPictureRefs(editor);
  const i = Number(row.dataset.pictureIndex);
  const ref = refs[i];
  if (!ref || ref.file !== file) return;
  if (action === 'up' || action === 'down') {
    const other = action === 'up' ? i-1 : i+1;
    const first = refs[Math.min(i,other)], last = refs[Math.max(i,other)];
    if (!first || !last) return;
    forumChangePictureText(box, first.start, last.end, last.raw + box.value.slice(first.end,last.start) + first.raw);
    document.querySelector(`[data-picture-index="${other}"] [data-image-caption]`)?.focus({preventScroll:true});
  } else if (action === 'detach') {
    file.inlineCaption = ref.caption;
    file.inlineSize = ref.size;
    forumChangePictureText(box, ref.start, ref.end, '');
  } else {
    const caption = row.querySelector('[data-image-caption]');
    const size = row.querySelector('[data-image-size]');
    const text = forumPictureToken(file.url, caption.value, size.value);
    if (text === ref.raw) return;
    // Preserve the caret and IME composition in the active caption field.
    forumPictureFieldEdit = true;
    try {
      if (!forumChangePictureText(box, ref.start, ref.end, text)) {
        caption.value = ref.caption;
        size.value = ref.size;
      }
    } finally {
      forumPictureFieldEdit = false;
    }
  }
}

let forumPictureFieldEdit = false;
function forumSyncPictures(editor, force = false) {
  if (editor.need || forumPictureFieldEdit || (!force && !editor.media.some(forumPictureReady))) return;
  const list = document.querySelector('#forum-image-list');
  if (!list) return;
  const refs = forumPictureRefs(editor);
  // Ordinary typing only shifts offsets. Keep the existing thumbnails and controls mounted.
  const rows = list.querySelectorAll('[data-picture-index]:not([data-picture-index="-1"])');
  if (!force && rows.length === refs.length && refs.every((r,i) => rows[i].dataset.inlineId === r.file.id &&
      rows[i].querySelector('[data-image-caption]').value === r.caption &&
      rows[i].querySelector('[data-image-size]').value === r.size)) return;
  const active = document.activeElement;
  const editing = active?.matches('[data-image-caption]') && active.closest('[data-inline-id]');
  list.innerHTML = forumPictureList(editor);
  if (editing) {
    const replacement = Array.from(list.querySelectorAll('[data-inline-id]')).find(row =>
      row.dataset.inlineId === editing.dataset.inlineId && row.querySelector('[data-image-caption]')?.value === active.value);
    const input = replacement?.querySelector('[data-image-caption]');
    input?.focus({preventScroll:true});
    input?.setSelectionRange(active.selectionStart,active.selectionEnd);
  }
}

document.addEventListener('click', event => {
  if (event.target.dataset?.imageAction) forumPictureControl(event.target);
});
document.addEventListener('input', event => {
  if (event.target.matches?.('[data-image-caption]')) forumPictureControl(event.target);
});
document.addEventListener('change', event => {
  if (event.target.matches?.('[data-image-size]')) forumPictureControl(event.target);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.isComposing && event.target.matches?.('[data-image-caption]')) {
    event.preventDefault();
    event.target.blur();
  }
});

// Native textarea shadow content is not exposed by caretPositionFromPoint in all browsers.
// Match the textarea's layout briefly on drop, including wrapped lines and scroll offsets.
function forumPictureDropPoint(box, x, y) {
  const rect = box.getBoundingClientRect();
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return box.selectionStart;
  const mirror = document.createElement('div');
  const style = getComputedStyle(box);
  for (const key of ['font','lineHeight','letterSpacing','wordSpacing','textIndent','textAlign','tabSize',
      'padding','whiteSpace','overflowWrap','wordBreak','direction','textTransform']) mirror.style[key] = style[key];
  Object.assign(mirror.style,{position:'fixed', zIndex:'2147483647', opacity:'0', overflow:'hidden',
    boxSizing:'border-box',left:(rect.left+box.clientLeft)+'px', top:(rect.top+box.clientTop)+'px',
    width:box.clientWidth+'px', height:box.clientHeight+'px'});
  mirror.textContent = box.value + '\u200b';
  document.body.append(mirror);
  try {
    mirror.scrollTop = box.scrollTop;
    mirror.scrollLeft = box.scrollLeft;
    const caret = document.caretPositionFromPoint?.(x,y);
    if (caret?.offsetNode === mirror.firstChild) return Math.min(caret.offset,box.value.length);
    const range = document.caretRangeFromPoint?.(x,y);
    if (range?.startContainer === mirror.firstChild) return Math.min(range.startOffset,box.value.length);
    return box.selectionStart;
  } finally { mirror.remove(); }
}

document.addEventListener('dragover', event => {
  if (event.target.id !== 'forum-body' || FORUM.editor?.need || !event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  event.target.classList.add('f-picture-drag');
});
document.addEventListener('dragleave', event => {
  if (event.target.id === 'forum-body') event.target.classList.remove('f-picture-drag');
});
document.addEventListener('drop', event => {
  const box = event.target;
  if (box.id !== 'forum-body' || FORUM.editor?.need) return;
  box.classList.remove('f-picture-drag');
  const files = Array.from(event.dataTransfer?.files || []);
  if (!files.length) return;
  event.preventDefault();
  const pos = forumPictureDropPoint(box,event.clientX,event.clientY);
  box.focus({preventScroll:true});
  box.setSelectionRange(pos,pos);
  forumAddFiles(files, pos);
});
