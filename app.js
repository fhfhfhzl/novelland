const cfg = {...(window.NOVEL_CONFIG || {})};
const cfgDefaults = {...cfg};
const app = document.querySelector('#app');
const demo = cfg.demoMode === true;
const storeKey = 'novel-template-preview-v1';
const prefsKey = 'novel-template-reader-v2';
const cyPrefsKey = 'novel-cyworld-prefs-v1';
let db, admin = false, siteAdmin = false, membership = null, user = null, toastTimer, routeCounter = 0, dirty = false;
const $ = (s, base=document) => base.querySelector(s);
const esc = (v='') => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const id = () => crypto.randomUUID ? crypto.randomUUID() : String(Date.now())+Math.random().toString(36).slice(2);
const date = v => v ? new Date(v).toLocaleDateString('ko-KR') : '';
const now = () => new Date().toISOString();
const statuses = {ongoing:'연재 중',completed:'완결',paused:'휴재',draft:'임시저장',published:'공개'};
const value = (name, form) => String(new FormData(form).get(name) ?? '');
function urlSafe(url) {
  try { const u=new URL(url, location.href); return ['https:','http:'].includes(u.protocol)?u.href:''; } catch { return ''; }
}
function authorDisplay(work) { return work.author_profiles?.display_name || work.author_name || (demo ? cfg.authorName : '작가'); }
function cover(work) {
  const url = urlSafe(work.cover_url);
  return '<div class="cover"><div class="cover-placeholder"><span>'+esc(work.title)+'</span><small>'+esc(authorDisplay(work))+'</small></div>'+(url?'<img alt="'+esc(work.title)+' 표지" src="'+esc(url)+'" loading="lazy">':'')+'</div>';
}
function toast(m) { const el=$('#toast'); el.textContent=m; el.classList.add('visible'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove('visible'),3000); }
function formatError(err) { return err?.message || String(err); }
function checked(result) { if(result.error) throw result.error; return result.data; }
function readLocal() {
  const saved=localStorage.getItem(storeKey);
  if(saved) return JSON.parse(saved);
  const sample={
    works:[{id:'demo-work',title:'예시 작품',description:'작품 제목, 소개, 장르와 표지를 원하는 내용으로 바꿔 보세요. 이 작품은 실제 발행되지 않는 템플릿 예시입니다.',genre:'판타지',cover_url:'',serial_status:'ongoing',visibility:'published',created_at:now(),updated_at:now()}],
    chapters:[{id:'demo-chapter',work_id:'demo-work',number:1,title:'예시 회차',body:'이것은 소설 뷰어의 예시 문장입니다.\n\n관리 화면에서 실제 원고를 작성하고, 임시저장하거나 발행하는 흐름을 연습할 수 있습니다.\n\nSupabase를 연결하면 이 예시 데이터 대신 실제 데이터베이스의 작품이 표시됩니다.',status:'published',published_at:now(),created_at:now(),updated_at:now()}]
  };
  localStorage.setItem(storeKey,JSON.stringify(sample)); return sample;
}
function writeLocal(data) { localStorage.setItem(storeKey,JSON.stringify(data)); }
async function addAuthorNames(works){
  if(demo || !works.length)return works;
  const ids=[...new Set(works.map(w=>w.author_id).filter(Boolean))];
  if(!ids.length)return works;
  const profiles=checked(await db.from('author_profiles').select('user_id,display_name,avatar_url,bio').in('user_id',ids));
  const map=new Map(profiles.map(p=>[p.user_id,p]));
  return works.map(w=>({...w,author_profiles:map.get(w.author_id)}));
}
const api = {
  async works(all=false) {
    if(demo) return readLocal().works.filter(w=>all||w.visibility==='published').sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
    let q=db.from('works').select('*').order('updated_at',{ascending:false});
    if(!all) q=q.eq('visibility','published');
    else if(!siteAdmin) q=q.eq('author_id',user.id);
    return addAuthorNames(checked(await q));
  },
  async work(workId, all=false) {
    if(demo) return (await this.works(all)).find(w=>w.id===workId)||null;
    let q=db.from('works').select('*').eq('id',workId);
    if(!all) q=q.eq('visibility','published');
    else if(!siteAdmin) q=q.eq('author_id',user.id);
    const w=checked(await q.maybeSingle());
    return w ? (await addAuthorNames([w]))[0] : null;
  },
  async chapters(workId,all=false,body=false) {
    if(demo) {const d=readLocal(); if(!all&&!d.works.some(w=>w.id===workId&&w.visibility==='published'))return [];return d.chapters.filter(c=>c.work_id===workId&&(all||c.status==='published')).sort((a,b)=>a.number-b.number);}
    let q=db.from('chapters').select(body?'*':'id,work_id,number,title,status,published_at,updated_at').eq('work_id',workId).order('number');
    if(!all) q=q.eq('status','published');
    return checked(await q);
  },
  async chapter(workId,chapterId,all=false) {
    if(demo) return (await this.chapters(workId,all,true)).find(c=>c.id===chapterId)||null;
    let q=db.from('chapters').select('*').eq('work_id',workId).eq('id',chapterId);
    if(!all) q=q.eq('status','published');
    return checked(await q.maybeSingle());
  },
  async save(table,record,existing) {
    if(!admin) throw Error('작가 권한이 필요합니다.');
    if(demo) {
      const d=readLocal(), rows=d[table];
      const next={...record,id:existing||id(),updated_at:now()};
      if(table==='chapters' && rows.some(c=>c.id!==next.id&&c.work_id===next.work_id&&c.number===next.number)) throw Error('같은 회차 번호가 이미 있습니다.');
      const index=rows.findIndex(r=>r.id===next.id);
      if(index>=0) rows[index]={...rows[index],...next}; else rows.push({...next,created_at:now()});
      writeLocal(d);return next;
    }
    const q=existing?db.from(table).update(record).eq('id',existing):db.from(table).insert(table==='works'?{...record,author_id:user.id}:record);
    return checked(await q.select().single());
  },
  async remove(table,rowId) {
    if(!admin) throw Error('작가 권한이 필요합니다.');
    if(demo) {
      const d=readLocal(); d[table]=d[table].filter(r=>r.id!==rowId);
      if(table==='works') d.chapters=d.chapters.filter(c=>c.work_id!==rowId);
      writeLocal(d); return;
    }
    checked(await db.from(table).delete().eq('id',rowId).select('id').single());
  },
  async upload(file) {
    if(!admin||demo||!user) throw Error('표지 업로드는 실제 작가 로그인 후 사용할 수 있습니다.');
    const types={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'};
    if(!types[file.type]||file.size>5*1024*1024) throw Error('5MB 이하 PNG, JPG, WebP만 업로드할 수 있습니다.');
    const path=user.id+'/'+id()+'.'+types[file.type];
    checked(await db.storage.from('covers').upload(path,file,{contentType:file.type,upsert:false}));
    return db.storage.from('covers').getPublicUrl(path).data.publicUrl;
  }
};

function readCyPrefs() {
  try { return JSON.parse(localStorage.getItem(cyPrefsKey) || '{}'); } catch { return {}; }
}
function writeCyPrefs(patch) {
  try {
    const next = { ...readCyPrefs(), ...patch };
    localStorage.setItem(cyPrefsKey, JSON.stringify(next));
    return next;
  } catch { return patch; }
}

function initCounter() {
  const todayKey = 'cy-visit-' + new Date().toISOString().slice(0, 10);
  const totalKey = 'cy-total-visits';
  let total = Number(localStorage.getItem(totalKey) || '128');
  let today = Number(localStorage.getItem(todayKey) || '0');
  if (!sessionStorage.getItem(todayKey)) {
    sessionStorage.setItem(todayKey, '1');
    today += 1;
    total += 1;
    localStorage.setItem(todayKey, String(today));
    localStorage.setItem(totalKey, String(total));
  }
  $('#today-count').textContent = String(today);
  $('#total-count').textContent = String(total);
}

function initProfileAndSurfing() {
  const author = cfg.authorName || '작가';
  $('#header-tagline').textContent = cfg.tagline || '';
  $('#profile-author').textContent = author;
  $('#avatar-initial').textContent = author.slice(0, 1) || '작';
  $('#profile-bio').textContent = cfg.bioText || cfg.tagline || '개인 소설 아카이브';

  const moodSel = $('#today-mood');
  const moods = Array.isArray(cfg.todayMoods) && cfg.todayMoods.length ? cfg.todayMoods : ['집중', '설렘', '여유'];
  const savedMood = readCyPrefs().mood || cfg.defaultMood || moods[0];
  moodSel.innerHTML = moods.map(m => '<option value="'+esc(m)+'" '+(m===savedMood?'selected':'')+'>'+esc(m)+'</option>').join('');
  moodSel.onchange = () => {
    writeCyPrefs({ mood: moodSel.value });
    toast('오늘의 기분을 "'+moodSel.value+'"으로 바꿨어요.');
  };

  const surfSel = $('#surfing-select');
  const links = Array.isArray(cfg.surfingLinks) ? cfg.surfingLinks : [];
  surfSel.innerHTML = '<option value="">어디로 이동할까?</option>' + links.map(item => '<option value="'+esc(item.url)+'">'+esc(item.label)+'</option>').join('');
  surfSel.onchange = () => {
    const target = surfSel.value;
    if (!target) return;
    if (target.startsWith('#')) go(target);
    else { const safe = urlSafe(target); if (safe) window.open(safe, '_blank', 'noopener,noreferrer'); }
    surfSel.value = '';
  };
}

function initBgm() {
  const tracks = Array.isArray(cfg.bgmTracks) ? cfg.bgmTracks.filter(t=>!!t.url) : [];
  const select = $('#bgm-select');
  const titleEl = $('#bgm-title');
  const artistEl = $('#bgm-artist');
  const statusEl = $('#bgm-status');
  const toggleBtn = $('#bgm-toggle');
  const prevBtn = $('#bgm-prev');
  const nextBtn = $('#bgm-next');
  const volInput = $('#bgm-volume');
  const audio = $('#bgm-audio');
  if (!tracks.length) {
    select.innerHTML = '<option value="">등록된 BGM이 없습니다</option>';
    statusEl.textContent='READY';
    toggleBtn.disabled = true;
    prevBtn.disabled = true;
    nextBtn.disabled = true;
    return;
  }
  let idx = Math.max(0,Math.min(Number(readCyPrefs().bgmIndex) || 0, tracks.length - 1));
  toggleBtn.disabled=false;prevBtn.disabled=false;nextBtn.disabled=false;
  audio.volume = Number(readCyPrefs().bgmVolume ?? 0.5);
  volInput.value = String(audio.volume);

  function loadTrack(i, autoPlay=false) {
    idx = (i + tracks.length) % tracks.length;
    const t = tracks[idx];
    select.value = String(idx);
    titleEl.textContent = t.title || '제목 없는 곡';
    artistEl.textContent = t.artist || 'BGM';
    writeCyPrefs({ bgmIndex: idx });
    const safeUrl = urlSafe(t.url);
    if (!safeUrl) {
      audio.removeAttribute('src');
      statusEl.textContent = 'URL 미설정';
      toggleBtn.textContent = '재생';
      return;
    }
    if (audio.src !== safeUrl) {
      audio.src = safeUrl;
      audio.load();
    }
    if (autoPlay) {
      audio.play().then(() => {
        statusEl.textContent = 'PLAYING';
        toggleBtn.textContent = '일시정지';
      }).catch(() => {
        statusEl.textContent = 'PAUSED';
        toggleBtn.textContent = '재생';
        toast('오디오 재생을 시작할 수 없습니다. 주소를 확인해 주세요.');
      });
    } else {
      statusEl.textContent = audio.paused ? 'READY' : 'PLAYING';
      toggleBtn.textContent = audio.paused ? '재생' : '일시정지';
    }
  }

  select.innerHTML = tracks.map((t, i) => '<option value="'+i+'">'+esc((i+1)+'. '+(t.title||'곡'))+'</option>').join('');
  select.onchange = () => {const i=Number(select.value),playing=!audio.paused;loadTrack(i,playing);initBgm();};
  prevBtn.onclick = () => loadTrack(idx - 1, !audio.paused);
  nextBtn.onclick = () => loadTrack(idx + 1, !audio.paused);
  toggleBtn.onclick = () => {
    const safeUrl = urlSafe(audio.src||tracks[idx]?.url);
    if (!safeUrl) { toast('등록된 오디오 주소가 없습니다.'); return; }
    if (audio.paused) {
      if (!audio.src) audio.src = safeUrl;
      audio.play().then(() => {
        statusEl.textContent = 'PLAYING';
        toggleBtn.textContent = '일시정지';
      }).catch(err => toast('재생 오류: ' + formatError(err)));
    } else {
      audio.pause();
      statusEl.textContent = 'PAUSED';
      toggleBtn.textContent = '재생';
    }
  };
  volInput.oninput = () => {
    audio.volume = Number(volInput.value);
    writeCyPrefs({ bgmVolume: audio.volume });
  };
  audio.onended = () => loadTrack(idx + 1, true);
  loadTrack(idx, false);
}

function safeMenuHref(raw){
  const h=String(raw||'').trim();
  if(['#/','#/works','#/authors','#/about','#/boards'].includes(h)||/^#\/board\/(photos|diary|guestbook|videos|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(h))return h;
  try{const u=new URL(h);return u.protocol==='https:'?u.href:'';}catch{return '';}
}
const defaultMenus=[{label:'HOME',href:'#/'},{label:'사진',href:'#/board/photos'},{label:'일기',href:'#/board/diary'},{label:'방명록',href:'#/board/guestbook'}];
function menuList(){return Array.isArray(cfg.menuItems)?cfg.menuItems:defaultMenus;}
function updateMenus(){
  const nav=$('.cy-side-tabs');if(!nav)return;
  nav.innerHTML=menuList().slice(0,10).map(m=>{const href=safeMenuHref(m.href);return href?'<a class="cy-tab" href="'+esc(href)+'" '+(href.startsWith('#')?'data-route="'+esc(href)+'"':'target="_blank" rel="noopener noreferrer"')+'>'+esc(m.label)+'</a>':''}).join('')+'<a class="cy-tab" data-route="#/admin" href="#/admin">작가공간</a>';
}
function updateActiveTab(isAdmin) {
  const h=location.hash||'#/';
  document.querySelectorAll('.cy-tab').forEach(el => {
    const route=el.dataset.route;
    const active=route==='#/admin'?isAdmin:route==='#/works'?(h===route||h.startsWith('#/work/')||h.startsWith('#/read/')):h===route;
    el.classList.toggle('active',active);
  });
}

function go(hash) { dirty=false; if(location.hash===hash) render(); else location.hash=hash; }
function show(html) { app.innerHTML=html; document.title=(cfg.siteName||'Novel Land'); }
function breadcrumb(href,label){return '<a class="breadcrumb" href="'+href+'">‹ '+esc(label)+'</a>'}
function message(text) { show('<div class="empty">'+esc(text)+'</div>'); }
function bad(error){show('<div class="panel"><h1>불러오지 못했습니다</h1><p class="error">'+esc(formatError(error))+'</p><button id="retry">다시 시도</button></div>');$('#retry').onclick=render;}
function empty(text){return '<div class="empty">'+esc(text)+'</div>'}
function coverErrors(){app.querySelectorAll('.cover img').forEach(im=>{im.addEventListener('error',()=>im.remove());if(im.complete&&!im.naturalWidth)im.remove()})}

async function recentPostsFeed(works) {
  const chapterGroups = await Promise.all(works.slice(0, 6).map(async w => {
    const cs = await api.chapters(w.id);
    return cs.map(c => ({ ...c, workTitle: w.title }));
  }));
  const allChapters = chapterGroups.flat().sort((a, b) => (b.published_at || b.updated_at || '').localeCompare(a.published_at || a.updated_at || '')).slice(0, 4);
  if (!allChapters.length) {
    return '<p class="meta">아직 발행된 회차가 없습니다. 작가 공간에서 새 글을 올려보세요.</p>';
  }
  return '<ul class="cy-feed-list">' + allChapters.map(c =>
    '<li class="cy-feed-item"><a href="#/read/'+esc(c.work_id)+'/'+esc(c.id)+'"><strong>['+esc(c.workTitle)+']</strong> '+c.number+'화. '+esc(c.title)+'</a><span class="meta">'+date(c.published_at || c.updated_at)+'</span></li>'
  ).join('') + '</ul>';
}

const roomProps={
  bookshelf:{label:'책장',icon:'📚'}, plant:{label:'화분',icon:'🪴'}, chair:{label:'의자',icon:'🪑'}, lamp:{label:'조명',icon:'💡'}, cat:{label:'고양이',icon:'🐈'}, dog:{label:'강아지',icon:'🐕'}, flower:{label:'꽃',icon:'🌷'}, music:{label:'음악',icon:'🎵'}, teddy:{label:'인형',icon:'🧸'}, clock:{label:'시계',icon:'🕰️'}, moon:{label:'달',icon:'🌙'}, window:{label:'창문',icon:'🪟'}
};
const clampPos=v=>Math.max(6,Math.min(94,Number(v)||50));
function roomColor(v){return /^#[0-9a-f]{6}$/i.test(v||'')?v:'#e9e2d6';}
function roomScene(settings,edit=false){
  const img=settings.miniroomImage&&urlSafe(settings.miniroomImage);
  const objects=Array.isArray(settings.roomObjects)?settings.roomObjects.slice(0,30):[];
  return '<div class="room-scene" style="--room-color:'+roomColor(settings.roomColor)+'" '+(edit?'id="room-editor-stage" aria-label="미니룸 편집 영역"':'aria-label="미니룸"')+'>'+(img?'<img class="room-background" src="'+esc(img)+'" alt="미니룸 배경">':'<div class="room-wall" aria-hidden="true"></div><div class="room-floor" aria-hidden="true"></div>')+objects.map((o,i)=>{const p=roomProps[o.type];if(!p)return '';return (edit?'<button type="button" class="room-object" data-room-index="'+i+'" aria-label="'+esc(p.label)+'"':'<span class="room-object" title="'+esc(p.label)+'"')+' style="left:'+clampPos(o.x)+'%;top:'+clampPos(o.y)+'%">'+p.icon+(edit?'</button>':'</span>')}).join('')+'</div>';
}
function miniroomSection(works) {
  return '<section class="cy-miniroom" aria-label="미니룸"><div class="cy-miniroom-bar"><span>Miniroom</span><span class="meta">'+esc(cfg.miniroomCaption||'')+'</span></div>'+roomScene(cfg)+'</section>';
}
async function worksPage(){
  const works=await api.works();
  return '<div class="section-head"><h2>작품 아카이브</h2><span class="meta">'+works.length+'개 작품</span></div>'+(works.length?'<div class="library">'+works.map(w=>'<a class="book" href="#/work/'+esc(w.id)+'">'+cover(w)+'<div class="book-info"><span class="badge">'+esc(statuses[w.serial_status])+'</span><h3>'+esc(w.title)+'</h3><div class="meta">'+esc(authorDisplay(w))+' · '+esc(w.genre||'장르 미지정')+'</div><p class="description">'+esc(w.description)+'</p></div></a>').join('')+'</div>':empty('아직 공개된 작품이 없습니다.'));
}
async function authorsPage(){
  if(demo)return empty('실제 연결 후 작가 목록이 표시됩니다.');
  const people=checked(await db.from('author_profiles').select('user_id,display_name,avatar_url,bio').order('display_name'));
  const works=await api.works();
  return '<div class="section-head"><h2>작가 소개</h2></div><div class="admin-list">'+people.map(p=>'<div class="admin-row"><div class="author-list-info">'+(p.avatar_url&&urlSafe(p.avatar_url)?'<img src="'+esc(urlSafe(p.avatar_url))+'" alt="프로필">':'<span class="author-fallback">'+esc(p.display_name.slice(0,1))+'</span>')+'<div><h3>'+esc(p.display_name)+'</h3><p class="description">'+esc(p.bio)+'</p></div></div><div class="inline-controls">'+works.filter(w=>w.author_id===p.user_id).map(w=>'<a class="button secondary small" href="#/work/'+esc(w.id)+'">'+esc(w.title)+'</a>').join('')+'</div></div>').join('')+'</div>';
}

const boardLayouts={list:'목록형',gallery:'갤러리형',scroll:'스크롤형'};
function boardHref(b){return '#/board/'+(b.key||b.id);}
function boardCards(list){
  return list.length?'<div class="board-grid">'+list.map(b=>'<a class="board-tile" href="'+esc(boardHref(b))+'"><strong>'+esc(b.title)+'</strong><span class="meta">'+esc(boardLayouts[b.layout])+'</span>'+(b.description?'<p>'+esc(b.description)+'</p>':'')+'</a>').join('')+'</div>':empty('등록된 게시판이 없습니다.');
}
async function listPublicBoards(){
  if(demo)return [];
  return checked(await db.from('boards').select('*').eq('visibility','public').order('created_at',{ascending:true}));
}
async function getBoard(key,publicOnly=true){
  if(demo)return null;
  let q=db.from('boards').select('*').eq(['photos','diary','guestbook','videos'].includes(key)?'key':'id',key);
  if(publicOnly)q=q.eq('visibility','public');
  return checked(await q.maybeSingle());
}
async function boardDirectory(){
  const boards=await listPublicBoards();
  return '<div class="section-head"><h2>전체 게시판</h2><a class="button secondary small" href="#/admin/boards">게시판 만들기</a></div>'+boardCards(boards);
}
async function addPostNames(posts){
  if(!posts.length)return posts;
  const people=checked(await db.from('author_profiles').select('user_id,display_name').in('user_id',[...new Set(posts.map(p=>p.author_id))]));
  const names=new Map(people.map(p=>[p.user_id,p.display_name]));
  return posts.map(p=>({...p,author_name:names.get(p.author_id)||'작가'}));
}
async function imageLinks(paths){
  if(!paths?.length)return [];
  const result=await db.storage.from('board-images').createSignedUrls(paths,300);
  if(result.error){console.warn('이미지 주소를 불러오지 못했습니다',result.error);return paths.map(()=>null)}
  const map=new Map((result.data||[]).map(x=>[x.path,x.signedUrl||null]));
  return paths.map(p=>map.get(p)||null);
}
function imageMarkup(url,alt='게시물 이미지'){
  return url&&urlSafe(url)?'<img src="'+esc(url)+'" alt="'+esc(alt)+'" loading="lazy">':'<div class="post-image-placeholder">이미지를 불러올 수 없습니다.</div>';
}
function renderPostBody(post,urls){
  // Optional [사진:1] marker inserts an attached image between paragraphs.
  const used=new Set();let text=esc(post.body||'');
  text=text.replace(/\[사진:(\d+)\]/g,(m,num)=>{const i=Number(num)-1;if(i<0||i>=urls.length)return m;used.add(i);return '<figure class="post-image">'+imageMarkup(urls[i],(i+1)+'번째 이미지')+'</figure>'});
  return '<div class="post-body">'+text+'</div>'+urls.map((url,i)=>used.has(i)?'':'<figure class="post-image">'+imageMarkup(url,(i+1)+'번째 이미지')+'</figure>').join('');
}
async function communityFeed(works){
  if(demo)return recentPostsFeed(works);
  const posts=checked(await db.from('board_posts').select('id,title,created_at,board_id').eq('visibility','public').in('board_id',(await listPublicBoards()).map(b=>b.id)).order('created_at',{ascending:false}).limit(6));
  const old=await recentPostsFeed(works);
  if(!posts.length)return works.length?old:'<p class="meta">아직 올라온 게시물이 없습니다.</p>';
  return '<ul class="cy-feed-list">'+posts.map(p=>'<li class="cy-feed-item"><a href="#/post/'+esc(p.id)+'">'+esc(p.title)+'</a><span class="meta">'+date(p.created_at)+'</span></li>').join('')+'</ul>'+(works.length?old:'');
}
async function boardPage(key){
  const board=await getBoard(key);if(!board)return empty('공개된 게시판을 찾을 수 없습니다.');
  let posts=checked(await db.from('board_posts').select('id,board_id,author_id,title,body,image_paths,video_url,created_at,updated_at,visibility').eq('board_id',board.id).eq('visibility','public').order('created_at',{ascending:false}).limit(100));
  posts=await addPostNames(posts);
  const header=breadcrumb('#/boards','전체 게시판')+'<div class="section-head"><div><h2>'+esc(board.title)+'</h2><p class="description">'+esc(board.description)+'</p></div><a class="button small" href="#/admin/post/'+esc(board.id)+'/new">글 쓰기</a></div>';
  if(!posts.length)return header+empty('아직 게시물이 없습니다.');
  if(board.key==='diary')return header+'<div class="m-diary-filter"><label for="diary-month">날짜별 기록</label><input id="diary-month" type="month"><button id="diary-all" class="secondary small">전체 날짜</button></div><div id="diary-rows">'+posts.map(p=>'<article class="m-diary-row" data-month="'+esc(p.created_at.slice(0,7))+'"><time class="meta">'+date(p.created_at)+'</time><div><h3><a href="#/post/'+esc(p.id)+'">'+esc(p.title)+'</a></h3><p>'+esc((p.body||'').slice(0,100))+'</p><span class="meta">'+esc(p.author_name)+'</span></div></article>').join('')+'</div><p id="diary-empty" class="meta" hidden>해당 월에 기록이 없습니다.</p>';

  if(board.layout==='gallery'){
    const first=posts.map(p=>p.image_paths?.[0]).filter(Boolean);
    const links=await imageLinks(first);const map=new Map(first.map((p,i)=>[p,links[i]]));
    return header+'<div class="post-gallery">'+posts.map(p=>'<a class="post-gallery-card" href="#/post/'+esc(p.id)+'"><div class="post-gallery-image">'+(p.image_paths?.length?imageMarkup(map.get(p.image_paths[0])):'<span>글</span>')+'</div><div><strong>'+esc(p.title)+'</strong><p class="meta">'+esc(p.author_name)+' · '+date(p.created_at)+'</p></div></a>').join('')+'</div>';
  }
  if(board.layout==='scroll'){
    const items=await Promise.all(posts.slice(0,20).map(async p=>'<article class="board-post-preview"><a href="#/post/'+esc(p.id)+'"><h3>'+esc(p.title)+'</h3></a><p class="meta">'+esc(p.author_name)+' · '+date(p.created_at)+'</p>'+(canEditPost(p)?postActions(p,board.id,''):'')+renderPostBody(p,await imageLinks(p.image_paths))+'</article>'));
    return header+'<div class="post-scroll">'+items.join('')+'</div>'+(posts.length>20?'<p class="meta">최근 20개 게시물의 본문을 표시합니다.</p>':'');
  }
  return header+'<div class="chapter-list">'+posts.map(p=>'<a class="chapter" href="#/post/'+esc(p.id)+'"><div><strong>'+esc(p.title)+'</strong><span class="meta">'+esc(p.author_name)+' · '+date(p.created_at)+(p.image_paths?.length?' · 사진 '+p.image_paths.length+'장':'')+'</span></div></a>').join('')+'</div>';
}
function canEditPost(p){return !!(admin&&user&&p.author_id===user.id)}
function postActions(p,boardId,back){
  return '<div class="inline-controls post-owner-actions"><a class="button secondary small" href="#/admin/post/'+esc(boardId)+'/'+esc(p.id)+'">수정</a><button class="danger small" type="button" data-delete-post="'+esc(p.id)+'" data-after-delete="'+esc(back||'')+'">삭제</button></div>';
}
async function removeOwnPost(postId){
  if(!admin||!user)throw Error('로그인한 작성자만 삭제할 수 있습니다.');
  const p=checked(await db.from('board_posts').select('id,image_paths').eq('id',postId).eq('author_id',user.id).single());
  checked(await db.from('board_posts').delete().eq('id',postId).eq('author_id',user.id).select('id').single());
  if(p.image_paths?.length){try{const r=await db.storage.from('board-images').remove(p.image_paths);if(r.error)console.warn('이미지 정리 실패',r.error)}catch(e){console.warn('이미지 정리 실패',e)}}
}
function bindOwnerActions(){
  app.querySelectorAll('[data-delete-post]').forEach(b=>b.onclick=async()=>{
    if(!confirm('이 게시물을 영구 삭제할까요?'))return;
    b.disabled=true;try{await removeOwnPost(b.dataset.deletePost);toast('게시물을 삭제했습니다.');if(b.dataset.afterDelete)go(b.dataset.afterDelete);else render()}catch(e){toast(formatError(e));b.disabled=false}
  });
  app.querySelectorAll('[data-delete-chapter]').forEach(b=>b.onclick=async()=>{
    if(!confirm('이 회차를 영구 삭제할까요?'))return;
    b.disabled=true;try{await api.remove('chapters',b.dataset.deleteChapter);toast('회차를 삭제했습니다.');if(b.dataset.afterDelete)go(b.dataset.afterDelete);else render()}catch(e){toast(formatError(e));b.disabled=false}
  });
}
async function postPage(postId){
  if(demo)return empty('실제 연결 후 게시물을 볼 수 있습니다.');
  let p=checked(await db.from('board_posts').select('*').eq('id',postId).eq('visibility','public').maybeSingle());
  if(!p)return empty('공개된 게시물을 찾을 수 없습니다.');
  const b=await getBoard(p.board_id);if(!b)return empty('공개된 게시판을 찾을 수 없습니다.');
  p=(await addPostNames([p]))[0];
  const urls=await imageLinks(p.image_paths);
  return '<article class="reader">'+breadcrumb(boardHref(b),b.title)+'<header class="reader-head"><h1>'+esc(p.title)+'</h1><div class="meta">'+esc(p.author_name)+' · '+date(p.created_at)+'</div>'+(canEditPost(p)?postActions(p,b.id,boardHref(b)):'')+'</header><div class="post-detail">'+renderPostBody(p,urls)+mietteVideoMarkup(p.video_url)+'</div><div class="actions"><a class="button secondary" href="'+esc(boardHref(b))+'">목록</a></div></article>'+await mietteComments('post',postId,p.author_id).catch(e=>'<p class="notice">댓글을 불러오지 못했습니다. '+esc(formatError(e))+'</p>');
}
async function myBoards(){
  return checked(await db.from('boards').select('*').or('owner_id.is.null,owner_id.eq.'+user.id).order('created_at'));
}
async function boardManager(){
  if(demo)return empty('실제 로그인 후 게시판을 만들 수 있습니다.');
  const boards=await myBoards();
  return '<div class="admin-top"><h1>게시판 관리</h1><a class="button" href="#/admin/board/new">게시판 추가</a></div>'+breadcrumb('#/admin','작가 공간')+'<p class="notice">사진, 일기, 방명록은 공용 게시판입니다. 개인 게시판을 만들면 그 안에 글과 사진을 자유롭게 올릴 수 있습니다.</p><div class="admin-list">'+boards.map(b=>'<div class="admin-row"><div><h3>'+esc(b.title)+'</h3><span class="meta">'+esc(boardLayouts[b.layout])+' · '+(b.owner_id?'개인':'공용')+' · '+(b.visibility==='public'?'공개':'비공개')+'</span></div><div class="inline-controls">'+(b.owner_id===user.id||siteAdmin?'<a class="button secondary small" href="#/admin/board/'+esc(b.id)+'">게시판 설정</a>':'')+'<a class="button secondary small" href="#/admin/posts/'+esc(b.id)+'">내 글 관리</a><a class="button small" href="#/admin/post/'+esc(b.id)+'/new">글 쓰기</a></div></div>').join('')+'</div>';
}
async function boardEditor(boardId){
  if(demo)return empty('실제 로그인 후 이용할 수 있습니다.');
  const b=boardId==='new'?null:await getBoard(boardId,false);
  if(boardId!=='new'&&(!b||b.owner_id!==user.id&&!siteAdmin))return empty('게시판을 수정할 권한이 없습니다.');
  return '<div class="editor">'+breadcrumb('#/admin/boards','게시판 관리')+'<h1>'+(b?'게시판 설정':'게시판 추가')+'</h1><section class="panel"><form id="board-form" class="form"><label>게시판 이름<input name="title" required maxlength="80" value="'+esc(b?.title)+'"></label><label>설명<textarea name="description" rows="3" maxlength="1000">'+esc(b?.description)+'</textarea></label><label>표시 방식<select name="layout">'+options(boardLayouts,b?.layout||'list')+'</select></label><p class="meta">목록형은 글 목록, 갤러리형은 이미지 중심, 스크롤형은 본문과 이미지를 한 화면에서 이어서 표시합니다.</p>'+(b&&!b.owner_id?'<p class="notice">기본 공용 게시판은 항상 공개 상태입니다.</p>':'<label>게시판 공개 범위<select name="visibility">'+options({public:'전체 공개',private:'나만 보기'},b?.visibility||'public')+'</select></label>')+'<div class="actions"><button type="submit">저장</button>'+(b?.owner_id?'<button type="button" class="danger" id="board-delete">게시판 삭제</button>':'')+'</div><div class="error" role="alert"></div></form></section></div>';
}
function bindBoardEditor(boardId){
  const f=$('#board-form');if(!f)return;
  f.oninput=()=>{dirty=true};
  f.onsubmit=async e=>{e.preventDefault();const b=$('button[type=submit]',f);b.disabled=true;try{
    const record={title:value('title',f).trim(),description:value('description',f),layout:value('layout',f),visibility:value('visibility',f)||'public'};
    const q=boardId==='new'?db.from('boards').insert({...record,owner_id:user.id}):db.from('boards').update(record).eq('id',boardId);
    const result=checked(await q.select('id').single());toast('게시판을 저장했습니다.');go('#/admin/posts/'+result.id);
  }catch(e){$('.error',f).textContent=formatError(e);b.disabled=false}};
  const del=$('#board-delete');if(del)del.onclick=async()=>{if(!confirm('빈 게시판을 삭제할까요? 게시물이 있으면 먼저 게시물을 삭제해야 합니다.'))return;
    try{checked(await db.from('boards').delete().eq('id',boardId).select('id').single());toast('삭제했습니다.');go('#/admin/boards')}catch(e){$('.error',f).textContent='게시판에 글이 남아 있는지 확인하세요. '+formatError(e)}
  };
}
async function postManager(boardId){
  if(demo)return empty('실제 로그인 후 이용할 수 있습니다.');
  const b=await getBoard(boardId,false);if(!b||b.owner_id!==null&&b.owner_id!==user.id)return empty('접근할 수 없는 게시판입니다.');
  const posts=checked(await db.from('board_posts').select('id,title,visibility,updated_at,image_paths').eq('board_id',boardId).eq('author_id',user.id).order('created_at',{ascending:false}));
  return breadcrumb('#/admin/boards','게시판 관리')+'<div class="admin-top"><h1>'+esc(b.title)+'</h1><a class="button" href="#/admin/post/'+esc(boardId)+'/new">새 글</a></div>'+(posts.length?'<div class="admin-list">'+posts.map(p=>'<div class="admin-row"><div><h3>'+esc(p.title)+'</h3><span class="meta">'+(p.visibility==='public'?'공개':'비공개/임시저장')+' · '+date(p.updated_at)+'</span></div>'+postActions(p,boardId,'')+'</div>').join('')+'</div>':empty('내가 작성한 글이 없습니다.'));
}
let editorPost=null;
async function postEditor(boardId,postId){
  if(demo)return empty('실제 로그인 후 이용할 수 있습니다.');
  const b=await getBoard(boardId,false);if(!b||b.owner_id!==null&&b.owner_id!==user.id)return empty('이 게시판에 작성할 권한이 없습니다.');
  const p=postId==='new'?null:checked(await db.from('board_posts').select('*').eq('id',postId).eq('board_id',boardId).eq('author_id',user.id).maybeSingle());
  if(postId!=='new'&&!p)return empty('게시물을 수정할 권한이 없습니다.');
  editorPost={post:p,urls:p?await imageLinks(p.image_paths):[]};
  return '<div class="editor">'+breadcrumb('#/admin/posts/'+esc(boardId),b.title)+'<h1>'+(p?'게시물 편집':'새 게시물')+'</h1><section class="panel"><form id="post-form" class="form"><label>제목<input name="title" required maxlength="200" value="'+esc(p?.title)+'"></label><label>본문<textarea name="body" class="manuscript" maxlength="200000" placeholder="내용을 작성하세요.">'+esc(p?.body)+'</textarea></label><label>영상 주소 (선택)<input name="video_url" type="url" maxlength="2048" value="'+esc(p?.video_url)+'" placeholder="YouTube 또는 HTTPS MP4/WebM 주소"></label><div class="section-head"><h2>이미지</h2><label class="button secondary small image-add-label">사진 추가<input type="file" id="post-files" multiple accept="image/jpeg,image/png,image/webp,image/gif"></label></div><p class="meta">최대 30장, 이미지당 10MB. 순서를 변경할 수 있고, 본문에 [사진:1]처럼 입력하면 그 위치에 사진이 삽입됩니다.</p><div id="post-image-editor" class="post-image-editor"></div><label>공개 범위<select name="visibility">'+options({private:'나만 보기 / 임시저장',public:'전체 공개'},p?.visibility||'private')+'</select></label>'+(b.visibility==='private'?'<p class="notice">게시판이 비공개이므로 글을 공개로 설정해도 다른 사람에게 보이지 않습니다.</p>':'')+'<div class="actions"><button type="submit">저장</button><button type="button" id="post-draft" class="secondary">임시저장</button>'+(p?'<button type="button" id="post-delete" class="danger">삭제</button>':'')+'</div><div class="error" role="alert"></div></form></section></div>';
}
function bindPostEditor(boardId,postId){
  const f=$('#post-form');if(!f||!editorPost)return;
  let activeId=editorPost.post?.id||null, original=editorPost.post?.image_paths||[], items=original.map((path,i)=>({path,url:editorPost.urls[i],file:null}));
  const removed=new Set();let busy=false;
  const setDirty=()=>{dirty=true};
  f.oninput=setDirty;
  function draw(){
    $('#post-image-editor').innerHTML=items.map((item,i)=>'<div class="post-image-tile"><div class="post-image-thumb">'+(item.file?'<img src="'+esc(item.url)+'" alt="선택한 이미지">':imageMarkup(item.url))+'</div><strong>사진 '+(i+1)+'</strong><div class="inline-controls"><button type="button" class="secondary small" data-image-move="'+i+'" data-move="-1" aria-label="앞으로">↑</button><button type="button" class="secondary small" data-image-move="'+i+'" data-move="1" aria-label="뒤로">↓</button><button type="button" class="secondary small" data-image-insert="'+i+'">본문 삽입</button><button type="button" class="danger small" data-image-remove="'+i+'">삭제</button></div></div>').join('');
    f.querySelectorAll('[data-image-move]').forEach(b=>b.onclick=()=>{const i=+b.dataset.imageMove,j=i+Number(b.dataset.move);if(j<0||j>=items.length)return;[items[i],items[j]]=[items[j],items[i]];setDirty();draw()});
    f.querySelectorAll('[data-image-remove]').forEach(b=>b.onclick=()=>{const i=+b.dataset.imageRemove,item=items[i];if(item.path)removed.add(item.path);if(item.file)URL.revokeObjectURL(item.url);items.splice(i,1);setDirty();draw()});
    f.querySelectorAll('[data-image-insert]').forEach(b=>b.onclick=()=>{const t=$('[name=body]',f);t.setRangeText('\n[사진:'+(+b.dataset.imageInsert+1)+']\n',t.selectionStart,t.selectionEnd,'end');t.focus();setDirty()});
  }
  $('#post-files').onchange=e=>{for(const file of e.target.files||[]){if(items.length>=30){toast('이미지는 최대 30장까지 올릴 수 있습니다.');break}if(!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type)||file.size>10*1024*1024){toast('지원 이미지 형식과 10MB 제한을 확인하세요.');continue}items.push({file,url:URL.createObjectURL(file),path:null})}e.target.value='';setDirty();draw()};
  draw();
  async function save(visibility){
    if(busy)return;
    if(!f.reportValidity())return;
    busy=true;const buttons=f.querySelectorAll('button,input[type=file]');buttons.forEach(b=>b.disabled=true);$('.error',f).textContent='';
    try{
      const title=value('title',f).trim(),body=value('body',f),video_url=value('video_url',f).trim();
      if(video_url&&!mietteVideoInfo(video_url))throw Error('YouTube 또는 HTTPS 영상 파일 주소를 입력하세요.');
      if(!title)throw Error('제목을 입력하세요.');
      if(visibility==='public'&&!body.trim()&&!items.length&&!video_url)throw Error('글 또는 이미지를 한 개 이상 입력하세요.');
      if(!activeId){const draft=checked(await db.from('board_posts').insert({board_id:boardId,author_id:user.id,title,body,visibility:'private'}).select('id').single());activeId=draft.id}
      const exts={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'};
      for(const item of items){if(item.path)continue;const path=user.id+'/'+activeId+'/'+id()+'.'+exts[item.file.type];checked(await db.storage.from('board-images').upload(path,item.file,{contentType:item.file.type,upsert:false}));item.path=path;URL.revokeObjectURL(item.url);item.file=null;item.url=null;}
      const paths=items.map(i=>i.path);
      checked(await db.from('board_posts').update({title,body,video_url,image_paths:paths,visibility,updated_at:now()}).eq('id',activeId).select('id').single());
      const gone=[...removed].filter(p=>!paths.includes(p));
      if(gone.length){const r=await db.storage.from('board-images').remove(gone);if(r.error)console.warn('사용하지 않는 이미지 정리 실패',r.error);}
      toast(visibility==='public'?'게시물을 발행했습니다.':'비공개 저장했습니다.');go('#/admin/posts/'+boardId);
    }catch(e){$('.error',f).textContent=formatError(e)+(activeId?' (먼저 생성된 비공개 글은 내 글 관리에서 확인할 수 있습니다.)':'');busy=false;buttons.forEach(b=>b.disabled=false)}
  }
  f.onsubmit=e=>{e.preventDefault();save(value('visibility',f))};
  $('#post-draft').onclick=()=>save('private');
  const del=$('#post-delete');if(del)del.onclick=async()=>{if(!confirm('이 게시물을 영구 삭제할까요?'))return;try{
    await removeOwnPost(activeId);
    toast('삭제했습니다.');go('#/admin/posts/'+boardId);
  }catch(e){$('.error',f).textContent=formatError(e)}};
}

async function home(){
  const works=await api.works();
  const feedHtml = await communityFeed(works);
  const boards=demo?[]:await listPublicBoards();
  return (
    '<div class="cy-home-top">' +
      '<section class="cy-box"><h2 class="cy-box-title">최근 올라온 글</h2>'+feedHtml+'</section>' +
      '<section class="cy-box"><h2 class="cy-box-title">아카이브 현황</h2><div class="cy-stat-grid"><div class="cy-stat-cell"><span>공개 게시판</span><strong>'+boards.length+'</strong></div><div class="cy-stat-cell"><span>개인 게시판</span><strong>'+boards.filter(b=>!!b.owner_id).length+'</strong></div></div></section>' +
    '</div>' +
    miniroomSection(works) + '<div class="section-head"><h2>게시판</h2><a class="button secondary small" href="#/boards">전체 게시판</a></div>'+boardCards(boards)+(works.length?'<div class="actions"><a class="button secondary" href="#/works">기존 소설 연재 목록 ('+works.length+')</a></div>':'')
  );
}

async function workPage(workId){
  const w=await api.work(workId); if(!w)return empty('공개된 작품을 찾을 수 없습니다.');
  const cs=await api.chapters(workId);
  const first=cs[0],last=cs.at(-1);
  let saved='';try{saved=localStorage.getItem('last:'+workId)||''}catch{}
  const recent=cs.find(c=>c.id===saved);
  const link=c=>'#/read/'+esc(workId)+'/'+esc(c.id);
  return breadcrumb('#/','전체 작품')+'<section class="detail">'+cover(w)+'<div><span class="badge">'+esc(statuses[w.serial_status])+'</span><h1>'+esc(w.title)+'</h1><div class="meta">'+esc(authorDisplay(w))+' · '+esc(w.genre||'소설')+'</div>'+(w.author_profiles?'<div class="author-card" style="display:flex;align-items:center;gap:8px;margin:12px 0">'+(w.author_profiles.avatar_url&&urlSafe(w.author_profiles.avatar_url)?'<img src="'+esc(urlSafe(w.author_profiles.avatar_url))+'" alt="작가 프로필" style="width:42px;height:42px;object-fit:cover;border-radius:50%">':'')+'<span class="meta">'+esc(w.author_profiles.bio||'')+'</span></div>':'')+'<p class="description">'+esc(w.description)+'</p><div class="actions">'+(first?'<a class="button" href="'+link(first)+'">첫 화 읽기</a><a class="button secondary" href="'+link(last)+'">최신 화</a>':'')+(recent?'<a class="button secondary" href="'+link(recent)+'">이어 읽기</a>':'')+'</div></div></section><div class="section-head"><h2>연재 포스트 목록</h2><span class="meta">총 '+cs.length+'화</span></div>'+(cs.length?'<div class="chapter-list">'+cs.map(c=>'<a class="chapter" href="'+link(c)+'"><div><strong class="chapter-title">'+c.number+'화. '+esc(c.title)+'</strong><span class="meta">'+date(c.published_at)+'</span></div><span class="meta">읽기</span></a>').join('')+'</div>':empty('첫 회차를 준비 중입니다.'));
}
function prefs(){try{return {...{size:14,line:22,theme:'light'},...JSON.parse(localStorage.getItem(prefsKey)||'{}')}}catch{return {size:14,line:22,theme:'light'}}}
async function readPage(workId,chapterId){
  const w=await api.work(workId);if(!w)return empty('공개된 작품을 찾을 수 없습니다.');
  const cs=await api.chapters(workId);const c=await api.chapter(workId,chapterId);
  if(!c)return empty('공개된 회차를 찾을 수 없습니다.');
  try{localStorage.setItem('last:'+workId,chapterId)}catch{}
  const index=cs.findIndex(x=>x.id===chapterId);
  const link=x=>'#/read/'+esc(workId)+'/'+esc(x.id);
  return '<article class="reader">'+breadcrumb('#/work/'+esc(workId),w.title)+'<header class="reader-head"><div class="meta">'+esc(w.title)+'</div><h1>'+c.number+'화. '+esc(c.title)+'</h1><div class="meta">'+date(c.published_at)+'</div>'+((demo||admin&&user&&(w.author_id===user.id||siteAdmin))?'<div class="inline-controls post-owner-actions"><a class="button secondary small" href="#/admin/chapter/'+esc(workId)+'/'+esc(chapterId)+'">수정</a><button type="button" class="danger small" data-delete-chapter="'+esc(chapterId)+'" data-after-delete="#/work/'+esc(workId)+'">삭제</button></div>':'')+'<div class="reader-settings"><button class="secondary small" data-font="-1" aria-label="글자 크기 줄이기">가−</button><button class="secondary small" data-font="1" aria-label="글자 크기 늘리기">가+</button><div class="inline-controls"><select id="line-pref" aria-label="줄 간격"><option value="18">좁게</option><option value="22">보통</option><option value="28">넓게</option></select><select id="theme-pref" aria-label="읽기 배경"><option value="light">밝은 배경</option><option value="sepia">따뜻한 배경</option><option value="dark">어두운 배경</option></select></div></div></header><div class="reader-sheet">'+esc(c.body)+'</div><div class="reader-nav">'+(index>0?'<a class="button secondary" href="'+link(cs[index-1])+'">이전 화</a>':'<span></span>')+'<a class="button secondary" href="#/work/'+esc(workId)+'">목록</a>'+(index>=0&&index<cs.length-1?'<a class="button" href="'+link(cs[index+1])+'">다음 화</a>':'<span></span>')+'</div></article>'+await mietteComments('chapter',chapterId,w.author_id).catch(e=>'<p class="notice">댓글을 불러오지 못했습니다. '+esc(formatError(e))+'</p>');
}
function bindReader(){
  const reader=$('.reader');if(!reader)return;
  let p=prefs();
  function apply(){reader.style.setProperty('--reading-size',Math.max(14,Math.min(30,Number(p.size)||14))+'px');reader.style.setProperty('--reading-line',Math.round((Number(p.line)||22)*Math.max(14,Math.min(30,Number(p.size)||14))/14*100)/100+'px');reader.dataset.readingTheme=p.theme;$('#line-pref').value=p.line;$('#theme-pref').value=p.theme;try{localStorage.setItem(prefsKey,JSON.stringify(p))}catch{}}
  app.querySelectorAll('[data-font]').forEach(b=>b.onclick=()=>{p.size=Math.max(14,Math.min(30,Number(p.size)+Number(b.dataset.font)));apply()});
  $('#line-pref').onchange=e=>{p.line=Number(e.target.value);apply()};$('#theme-pref').onchange=e=>{p.theme=e.target.value;apply()};apply();
}
function loginPage(){
  return '<div class="editor"><h1>Miette 로그인</h1><section class="panel"><form id="login" class="form"><label>이메일<input name="email" type="email" required autocomplete="username"></label><label>비밀번호<input name="password" type="password" required autocomplete="current-password"></label><button type="submit">로그인</button><div class="error" role="alert"></div></form><button id="google-login" class="button secondary m-login-google" type="button">Google로 로그인</button><p class="meta">처음 방문하셨나요? 회원가입 후 나만의 공간을 만들어 보세요.</p><a class="button secondary" href="#/admin/signup">회원가입</a></section></div>';
}
function signupPage(){
  return '<div class="editor">'+breadcrumb('#/admin','로그인')+'<h1>회원가입</h1><section class="panel"><form id="signup" class="form"><label>이메일<input name="email" type="email" required autocomplete="username"></label><label>비밀번호<input name="password" type="password" minlength="8" required autocomplete="new-password"></label><p class="meta">가입 후 이메일을 인증하고 로그인하세요. 나만의 공간을 만들 수 있습니다.</p><button type="submit">가입하기</button><div class="error" role="alert"></div><div id="signup-result" role="status"></div></form></section></div>';
}
async function checkAuthor(){
  if(demo){admin=true;siteAdmin=true;return;}
  const session=checked(await db.auth.getSession()).session;
  user=session?.user||null; admin=false;siteAdmin=false;membership=null;
  if(!user)return;
  membership=checked(await db.from('authors').select('user_id,role,display_name').eq('user_id',user.id).maybeSingle());
  admin=membership?.role==='author';
  siteAdmin=checked(await db.rpc('is_site_admin'))===true;
  if(admin){
    const p=checked(await db.from('author_profiles').select('user_id').eq('user_id',user.id).maybeSingle());
    if(!p)checked(await db.from('author_profiles').upsert({user_id:user.id,display_name:membership.display_name||'작가'},{onConflict:'user_id',ignoreDuplicates:true}));
  }
}
function bindLogin(){
  const form=$('#login');if(!form)return;
  form.onsubmit=async e=>{e.preventDefault();const button=$('button',form);button.disabled=true;try{
    checked(await db.auth.signInWithPassword({email:value('email',form),password:value('password',form)}));await checkAuthor();
    toast('로그인했습니다.');go(mietteReturn());
  }catch(err){$('.error',form).textContent=formatError(err)}finally{button.disabled=false}};
}
function bindSignup(){
  const form=$('#signup');if(!form)return;
  form.onsubmit=async e=>{e.preventDefault();const b=$('button',form);b.disabled=true;try{
    const result=checked(await db.auth.signUp({email:value('email',form),password:value('password',form),options:{emailRedirectTo:location.origin+location.pathname}}));
    if(result.session){go('#/admin');return;}
    $('#signup-result').textContent='확인 메일을 열어 인증한 뒤 로그인해 주세요.';
    form.reset();
  }catch(err){$('.error',form).textContent=formatError(err)}finally{b.disabled=false}};
}
function memberPage(){
  let body=membership?.role==='pending'?'<p class="notice">작가 승인 대기 중입니다. 관리자에게 신청한 필명을 알려 주세요.</p>':membership?.role==='suspended'?'<p class="notice">현재 작가 권한이 중지되었습니다. 관리자에게 문의하세요.</p>':'<form id="member-request" class="form"><label>사용할 필명<input name="display_name" required maxlength="60"></label><p class="meta">공간을 개설하면 글, 사진, 영상과 소설을 등록할 수 있습니다.</p><button type="submit">내 공간 만들기</button><div class="error" role="alert"></div></form>';
  return '<div class="editor"><div class="admin-top"><h1>나의 계정</h1><button id="logout" class="secondary small">로그아웃</button></div><section class="panel">'+body+'</section></div>';
}
function bindLogout(){
  const b=$('#logout');if(b)b.onclick=async()=>{try{checked(await db.auth.signOut());admin=false;siteAdmin=false;user=null;membership=null;go('#/admin')}catch(e){toast(formatError(e))}};
}
function bindMember(){
  bindLogout();const form=$('#member-request');if(!form)return;
  form.onsubmit=async e=>{e.preventDefault();const b=$('button',form);b.disabled=true;try{
    checked(await db.from('authors').insert({user_id:user.id,role:'author',display_name:value('display_name',form).trim()}));
    toast('내 공간을 만들었습니다.');go('#/admin');
  }catch(err){$('.error',form).textContent=formatError(err)}finally{b.disabled=false}};
}
async function membersPage(){
  if(!siteAdmin||demo)return empty('관리자 전용 메뉴입니다.');
  const list=checked(await db.from('authors').select('user_id,display_name,role').order('display_name'));
  return breadcrumb('#/admin','작가 공간')+'<div class="section-head"><h2>회원 및 승인 관리</h2></div><p class="notice">친구가 회원가입 후 작가 신청을 하면 이 목록에 표시됩니다. 필명을 확인하고 승인하세요.</p><div class="admin-list">'+list.map(m=>'<div class="admin-row"><div><h3>'+esc(m.display_name||'이름 없음')+'</h3><span class="badge">'+(m.user_id===user.id?'관리자':({pending:'승인 대기',author:'작가',suspended:'중지'}[m.role]||'회원'))+'</span></div>'+(m.user_id===user.id?'':'<div class="inline-controls">'+(m.role==='author'?'<button class="secondary small" data-member="'+esc(m.user_id)+'" data-role="suspended">권한 중지</button>':'<button class="small" data-member="'+esc(m.user_id)+'" data-role="author">승인</button>')+'</div>')+'</div>').join('')+'</div><p class="error" id="members-error" role="alert"></p>';
}
function bindMembers(){
  app.querySelectorAll('[data-member]').forEach(b=>b.onclick=async()=>{if(!confirm(b.dataset.role==='author'?'작가 권한을 승인할까요?':'이 회원의 연재 권한을 중지할까요? 기존 공개 작품은 유지됩니다.'))return;b.disabled=true;try{
    checked(await db.from('authors').update({role:b.dataset.role}).eq('user_id',b.dataset.member).select('user_id').single());
    toast('권한을 변경했습니다.');render();
  }catch(e){$('#members-error').textContent=formatError(e);b.disabled=false}});
}
async function profilePage(){
  if(demo)return empty('실제 로그인 후 프로필을 설정할 수 있습니다.');
  const p=checked(await db.from('author_profiles').select('*').eq('user_id',user.id).maybeSingle());
  return '<div class="editor">'+breadcrumb('#/admin','작가 공간')+'<h1>내 프로필</h1><section class="panel"><form id="profile-form" class="form"><label>필명<input name="display_name" required maxlength="60" value="'+esc(p?.display_name||membership?.display_name||'')+'"></label><label>프로필 사진 URL<input name="avatar_url" type="url" value="'+esc(p?.avatar_url||'')+'"></label><label>프로필 사진 업로드<input type="file" id="profile-photo" accept="image/png,image/jpeg,image/webp"></label><label>소개<textarea name="bio" rows="5" maxlength="1000">'+esc(p?.bio||'')+'</textarea></label><label>개인 공간 테마<select name="theme">'+options(mietteThemes,p?.theme||'rococo')+'</select></label><label>나의 배경 음악 제목<input name="music_title" maxlength="100" value="'+esc(p?.music_title)+'"></label><label>재생할 오디오 주소 (HTTPS)<input name="music_url" type="url" maxlength="2048" value="'+esc(p?.music_url)+'"></label><div class="actions"><button type="submit">프로필 저장</button></div><div class="error" role="alert"></div></form></section></div>';
}
function bindProfile(){
  const form=$('#profile-form');if(!form)return;form.oninput=()=>{dirty=true};
  form.onsubmit=async e=>{e.preventDefault();const b=$('button',form);b.disabled=true;try{
    let avatar=value('avatar_url',form).trim();
    if(avatar&&!urlSafe(avatar))throw Error('올바른 사진 주소를 입력하세요.');
    const file=$('#profile-photo').files?.[0];if(file)avatar=await api.upload(file);
    checked(await db.from('author_profiles').upsert({user_id:user.id,display_name:value('display_name',form).trim(),avatar_url:avatar,bio:value('bio',form),theme:value('theme',form),music_url:value('music_url',form).trim(),music_title:value('music_title',form).trim()}));
    toast('프로필을 저장했습니다.');go('#/admin');
  }catch(err){$('.error',form).textContent=formatError(err)}finally{b.disabled=false}};
}
async function adminPage(){
  const works=await api.works(true);
  return '<div class="admin-top"><h1>작가 공간</h1>'+(demo?'<span class="badge">로컬 미리보기</span>':'<button id="logout" class="secondary small">로그아웃</button>')+'</div>'+(demo?'<p class="notice">현재 작업은 이 브라우저에만 저장됩니다. 실제 연재는 config.js의 demoMode를 false로 설정하세요.</p>':'<div class="actions"><a class="button" href="#/admin/boards">게시판 관리</a><a class="button secondary" href="#/admin/profile">내 공간 꾸미기</a><a class="button secondary" href="#/space/'+esc(user.id)+'">내 공간 방문</a>'+(siteAdmin?'<a class="button secondary" href="#/admin/members">회원 관리</a><a class="button" href="#/admin/settings">음악·사이트 설정</a>':'')+'</div>')+'<div class="section-head"><h2>'+(siteAdmin&&!demo?'전체 작품 관리':'내 작품')+'</h2><a class="button" href="#/admin/work/new">새 작품</a></div>'+(works.length?'<div class="admin-list">'+works.map(w=>'<div class="admin-row"><div><h3>'+esc(w.title)+'</h3><span class="badge">'+esc(statuses[w.visibility])+'</span> <span class="meta">'+esc(statuses[w.serial_status])+' · '+date(w.updated_at)+'</span></div><div class="inline-controls"><a class="button secondary small" href="#/admin/work/'+esc(w.id)+'">작품 설정</a><a class="button small" href="#/admin/chapters/'+esc(w.id)+'">회차 관리</a></div></div>').join('')+'</div>':empty('새 작품을 등록해 연재를 시작하세요.'));
}
function options(items,current){return Object.entries(items).map(([v,l])=>'<option value="'+v+'" '+(v===current?'selected':'')+'>'+esc(l)+'</option>').join('')}
async function workEditor(workId){
  const w=workId==='new'?null:await api.work(workId,true);if(workId!=='new'&&!w)return empty('작품이 없습니다.');
  return '<div class="editor">'+breadcrumb('#/admin','작가 공간')+'<h1>'+(w?'작품 설정':'새 작품 등록')+'</h1><section class="panel"><form class="form" id="work-form"><label>작품 제목<input name="title" required maxlength="200" value="'+esc(w?.title)+'"></label><label>작품 소개<textarea name="description" rows="6">'+esc(w?.description)+'</textarea></label><div class="form-grid"><label>장르<input name="genre" value="'+esc(w?.genre)+'" placeholder="판타지, 로맨스 등"></label><label>연재 상태<select name="serial_status">'+options({ongoing:'연재 중',completed:'완결',paused:'휴재'},w?.serial_status||'ongoing')+'</select></label></div><label>표지 이미지 URL<input name="cover_url" type="url" value="'+esc(w?.cover_url)+'" placeholder="https://..."></label>'+(demo?'<p class="meta">실제 연결 후 표지 파일 업로드도 가능합니다.</p>':'<label>표지 파일 업로드<input id="cover-file" type="file" accept="image/png,image/jpeg,image/webp"></label><p class="meta">표지는 공개 파일입니다. PNG/JPG/WebP, 5MB 이하.</p>')+'<label>공개 상태<select name="visibility">'+options({draft:'비공개',published:'공개'},w?.visibility||'draft')+'</select></label><div class="actions"><button type="submit">작품 저장</button>'+(w?'<button type="button" class="danger" id="delete-work">작품 삭제</button>':'')+'</div><div class="error" role="alert"></div></form></section></div>';
}
function bindWork(workId){
  const form=$('#work-form');if(!form)return;
  form.oninput=()=>{dirty=true};
  form.onsubmit=async e=>{e.preventDefault();let b=$('button[type=submit]',form);b.disabled=true;try{
    const record={title:value('title',form).trim(),description:value('description',form),genre:value('genre',form).trim(),cover_url:value('cover_url',form).trim(),serial_status:value('serial_status',form),visibility:value('visibility',form)};
    if(!record.title)throw Error('작품 제목을 입력하세요.');
    if(record.cover_url&&!urlSafe(record.cover_url))throw Error('http 또는 https 이미지 주소를 입력하세요.');
    const file=$('#cover-file')?.files?.[0];if(file)record.cover_url=await api.upload(file);
    let saved=await api.save('works',record,workId==='new'?null:workId);toast('작품이 저장되었습니다.');go('#/admin/chapters/'+saved.id);
  }catch(err){$('.error',form).textContent=formatError(err)}finally{b.disabled=false}};
  if($('#delete-work'))$('#delete-work').onclick=async()=>{if(!confirm('작품과 모든 회차를 영구 삭제할까요? 복구되지 않습니다.'))return;try{await api.remove('works',workId);toast('삭제했습니다.');go('#/admin')}catch(e){$('.error',form).textContent=formatError(e)}};
}
async function chaptersAdmin(workId){
  const w=await api.work(workId,true);if(!w)return empty('작품이 없습니다.');
  const cs=await api.chapters(workId,true);
  return breadcrumb('#/admin','작가 공간')+'<div class="admin-top"><div><div class="meta">'+esc(w.title)+'</div><h1>회차 관리</h1></div><a class="button" href="#/admin/chapter/'+esc(workId)+'/new">새 회차</a></div>'+(w.visibility==='draft'?'<p class="notice">이 작품은 비공개 상태입니다. 회차를 발행해도 작품을 공개하기 전까지 독자는 볼 수 없습니다.</p>':'')+(cs.length?'<div class="admin-list">'+cs.map(c=>'<div class="admin-row"><div><h3>'+c.number+'화. '+esc(c.title)+'</h3><span class="badge">'+esc(statuses[c.status])+'</span> <span class="meta">'+date(c.updated_at)+'</span></div><div class="inline-controls"><a class="button secondary small" href="#/admin/chapter/'+esc(workId)+'/'+esc(c.id)+'">수정</a><button type="button" class="danger small" data-delete-chapter="'+esc(c.id)+'">삭제</button></div></div>').join('')+'</div>':empty('아직 작성된 회차가 없습니다.'));
}
async function chapterEditor(workId,chapterId){
  const w=await api.work(workId,true);if(!w)return empty('작품이 없습니다.');
  const c=chapterId==='new'?null:await api.chapter(workId,chapterId,true);if(chapterId!=='new'&&!c)return empty('회차를 찾을 수 없습니다.');
  const cs=await api.chapters(workId,true);
  const next=cs.length?Math.max(...cs.map(x=>x.number))+1:1;
  return '<div class="editor">'+breadcrumb('#/admin/chapters/'+esc(workId),'회차 관리')+'<div class="admin-top"><div><div class="meta">'+esc(w.title)+'</div><h1>'+(c?'원고 편집':'새 회차 작성')+'</h1></div><span class="badge">'+esc(statuses[c?.status||'draft'])+'</span></div><section class="panel"><form class="form" id="chapter-form" data-status="'+esc(c?.status||'draft')+'" data-published="'+esc(c?.published_at||'')+'"><div class="form-grid"><label>회차 번호<input type="number" min="0" step="1" required name="number" value="'+(c?.number??next)+'"></label><label>회차 제목<input required maxlength="200" name="title" value="'+esc(c?.title)+'"></label></div><label>원고<textarea name="body" class="manuscript" placeholder="여기에 원고를 작성하세요.">'+esc(c?.body)+'</textarea></label><span class="meta" id="count">공백 포함 '+(c?.body||'').length+'자</span><div class="actions"><button type="submit" name="action" value="draft" class="secondary">'+(c?.status==='published'?'비공개로 전환':'임시저장')+'</button><button type="submit" name="action" value="published">'+(c?.status==='published'?'공개 원고 수정':'발행하기')+'</button><button type="button" class="secondary" id="preview">미리보기</button>'+(c?'<button type="button" class="danger" id="delete-chapter">회차 삭제</button>':'')+'</div><div class="error" role="alert"></div></form></section><section class="panel" id="chapter-preview" hidden><h2 id="preview-title"></h2><div class="reader-sheet" id="preview-body"></div></section></div>';
}
function bindChapter(workId,chapterId){
  const form=$('#chapter-form');if(!form)return;
  form.oninput=()=>{dirty=true;$('#count').textContent='공백 포함 '+value('body',form).length+'자'};
  $('#preview').onclick=()=>{$('#chapter-preview').hidden=!$('#chapter-preview').hidden;$('#preview-title').textContent=value('number',form)+'화. '+value('title',form);$('#preview-body').textContent=value('body',form);if(!$('#chapter-preview').hidden)$('#chapter-preview').scrollIntoView({behavior:'smooth'})};
  form.onsubmit=async e=>{
    e.preventDefault();
    const status=e.submitter?.value==='published'?'published':'draft';
    if(status==='draft'&&form.dataset.status==='published'&&!confirm('이 회차를 비공개로 전환할까요? 독자에게 표시되지 않습니다.'))return;
    if(status==='published'&&form.dataset.status!=='published'&&!confirm('원고를 발행할까요? 공개 작품이라면 독자에게 즉시 표시됩니다.'))return;
    const buttons=form.querySelectorAll('button');buttons.forEach(b=>b.disabled=true);
    try{
      const record={work_id:workId,number:Number(value('number',form)),title:value('title',form).trim(),body:value('body',form),status,published_at:status==='published'?(form.dataset.published||now()):null};
      if(!record.title||!Number.isInteger(record.number)||record.number<0)throw Error('올바른 회차 번호와 제목을 입력하세요.');
      if(status==='published'&&!record.body.trim())throw Error('발행하려면 원고를 입력하세요.');
      await api.save('chapters',record,chapterId==='new'?null:chapterId);toast(status==='published'?'원고를 발행했습니다.':'임시저장했습니다.');go('#/admin/chapters/'+workId);
    }catch(err){$('.error',form).textContent=formatError(err)}finally{buttons.forEach(b=>b.disabled=false)}
  };
  if($('#delete-chapter'))$('#delete-chapter').onclick=async()=>{if(!confirm('이 회차를 영구 삭제할까요?'))return;try{await api.remove('chapters',chapterId);toast('삭제했습니다.');go('#/admin/chapters/'+workId)}catch(e){$('.error',form).textContent=formatError(e)}};
}
let routeLast='';
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}});
window.addEventListener('hashchange',()=>{
  if(dirty&&!confirm('저장하지 않은 변경사항이 있습니다. 이동할까요?')){history.replaceState(null,'',routeLast||'#/');return;}
  dirty=false;render();
});
async function render(){
  const token=++routeCounter;const hash=location.hash||'#/';routeLast=hash;const seg=hash.slice(2).split('/').filter(Boolean);
  const isAdmin=seg[0]==='admin';
  updateActiveTab(isAdmin);
  try{
    if(!demo&&isAdmin)await checkAuthor();
    else if(!demo){try{await checkAuthor()}catch(e){console.warn('계정 확인 실패',e);admin=false;siteAdmin=false}}
    let html, bind=()=>{};
    if(isAdmin&&!demo&&!user&&seg[1]==='signup'){html=signupPage();bind=bindSignup;}
    else if(isAdmin&&!demo&&!user){html=loginPage();bind=()=>{bindLogin();mietteBindGoogle()};}
    else if(isAdmin&&!admin){html=memberPage();bind=bindMember;}
    else if(!seg.length)html=await mietteHome();
    else if(seg[0]==='works')html=await worksPage();
    else if(seg[0]==='boards')html=await boardDirectory();
    else if(seg[0]==='board'&&seg[1])html=await boardPage(seg[1]);
    else if(seg[0]==='post'&&seg[1])html=await postPage(seg[1]);
    else if(seg[0]==='authors'||seg[0]==='about')html=await miettePeople();
    else if(seg[0]==='space'&&seg[1]){html=await mietteSpace(seg[1]);bind=mietteBindSpace;}
    else if(seg[0]==='guestbook')html=await mietteGuestbook(seg[1]||cfg.ownerProfileId);
    else if(seg[0]==='work'&&seg[1])html=await workPage(seg[1]);
    else if(seg[0]==='read'&&seg[1]&&seg[2]){html=await readPage(seg[1],seg[2]);bind=bindReader}
    else if(isAdmin&&!seg[1]){html=await adminPage();bind=bindLogout;}
    else if(isAdmin&&seg[1]==='members'){html=await membersPage();bind=bindMembers;}
    else if(isAdmin&&seg[1]==='profile'){html=await profilePage();bind=bindProfile;}
    else if(isAdmin&&seg[1]==='settings'){html=siteAdmin&&!demo?await settingsPage():empty('관리자 전용 메뉴입니다.');bind=bindSiteSettings;}
    else if(isAdmin&&seg[1]==='boards'){html=await boardManager();}
    else if(isAdmin&&seg[1]==='board'&&seg[2]){html=await boardEditor(seg[2]);bind=()=>bindBoardEditor(seg[2]);}
    else if(isAdmin&&seg[1]==='posts'&&seg[2])html=await postManager(seg[2]);
    else if(isAdmin&&seg[1]==='post'&&seg[2]&&seg[3]){html=await postEditor(seg[2],seg[3]);bind=()=>bindPostEditor(seg[2],seg[3]);}
    else if(isAdmin&&seg[1]==='work'&&seg[2]){html=await workEditor(seg[2]);bind=()=>bindWork(seg[2])}
    else if(isAdmin&&seg[1]==='chapters'&&seg[2])html=await chaptersAdmin(seg[2]);
    else if(isAdmin&&seg[1]==='chapter'&&seg[2]&&seg[3]){html=await chapterEditor(seg[2],seg[3]);bind=()=>bindChapter(seg[2],seg[3])}
    else html=empty('페이지를 찾을 수 없습니다.');
    if(token!==routeCounter)return;
    document.documentElement.dataset.theme='rococo';$('#account-link').textContent=user?'내 작업실':'로그인 / 가입';show(html);coverErrors();bind();bindOwnerActions();mietteBindSocial();mietteBindVideos();mietteBindDiary();window.scrollTo(0,0);
  }catch(error){if(token===routeCounter)bad(error)}
}
async function loadOwnerProfile(){
  if(demo||!cfg.ownerProfileId)return;
  try{
    const p=checked(await db.from('author_profiles').select('display_name,avatar_url,bio').eq('user_id',cfg.ownerProfileId).maybeSingle());
    if(!p)return;
    $('#profile-author').textContent=p.display_name||cfg.authorName;
    $('#profile-bio').textContent=p.bio||cfg.bioText||'';
    const initial=$('#avatar-initial');initial.textContent=(p.display_name||'작가').slice(0,1);
    const url=p.avatar_url&&urlSafe(p.avatar_url);
    if(url){const img=document.createElement('img');img.src=url;img.alt='프로필 사진';img.style.cssText='width:100%;height:100%;object-fit:cover;border-radius:inherit';img.addEventListener('error',()=>{initial.textContent=(p.display_name||'작가').slice(0,1)});initial.replaceChildren(img)}
  }catch(e){console.warn('Profile loading failed',e)}
}

let dynamicMenuOptions={};
async function settingsPage(){
  dynamicMenuOptions=Object.fromEntries((await listPublicBoards()).map(b=>[boardHref(b),b.title]));
  const color=roomColor(cfg.roomColor);
  return '<div class="editor site-customizer">'+breadcrumb('#/admin','작가 공간')+'<div class="admin-top"><h1>사이트 꾸미기</h1></div><form id="site-settings-form" class="form"><section class="panel"><h2>소개 및 테마</h2><label>사이트 이름 (브랜드는 Miette로 고정)<input name="siteName" required maxlength="80" value="'+esc(cfg.siteName)+'"></label><label>소개 문구<input name="tagline" maxlength="160" value="'+esc(cfg.tagline)+'"></label><label>테마<select name="theme">'+options({magic:'마법소녀 테마',paper:'밝은 테마',forest:'숲 테마',night:'어두운 테마'},cfg.theme||'paper')+'</select></label><label>글꼴<select name="fontStyle">'+options({default:'기본',serif:'명조 계열',sans:'고딕 계열'},cfg.fontStyle||'default')+'</select></label><label class="settings-check"><input name="customColors" type="checkbox" '+(cfg.customColors?'checked':'')+'> 직접 색상 선택</label><div class="form-grid"><label>강조 색상<input name="accentColor" type="color" value="'+roomColor(cfg.accentColor||'#30343c')+'"></label><label>페이지 배경<input name="pageColor" type="color" value="'+roomColor(cfg.pageColor||'#f8f8f9')+'"></label></div><p class="meta">프로필 사진과 필명은 <a class="text-link" href="#/admin/profile">내 프로필</a>에서 변경합니다.</p></section><section class="panel"><div class="section-head"><h2>메뉴 편집</h2><button type="button" class="secondary small" id="add-menu">메뉴 추가</button></div><p class="meta">작가 공간은 항상 표시됩니다. 메뉴 순서와 이름을 자유롭게 바꿔 보세요.</p><div id="menu-editor-list"></div></section><section class="panel"><h2>미니룸</h2><label>미니룸 소개<input name="miniroomCaption" maxlength="160" value="'+esc(cfg.miniroomCaption)+'"></label><div class="form-grid"><label>벽 색상<input name="roomColor" type="color" value="'+color+'"></label><label>배경 이미지 URL<input name="miniroomImage" value="'+esc(cfg.miniroomImage)+'" placeholder="https://..."></label></div><label>배경 이미지 업로드<input id="room-file" type="file" accept="image/png,image/jpeg,image/webp"></label><div id="room-editor-preview"></div><div class="inline-controls"><select id="room-prop" aria-label="소품 종류">'+Object.entries(roomProps).map(([k,v])=>'<option value="'+k+'">'+v.icon+' '+v.label+'</option>').join('')+'</select><button type="button" class="secondary small" id="add-prop">소품 추가</button><button type="button" class="secondary small" id="remove-prop" disabled>선택 소품 삭제</button></div><div class="inline-controls" id="room-nudge"><button type="button" class="secondary small" data-dx="-5" data-dy="0">왼쪽</button><button type="button" class="secondary small" data-dx="5" data-dy="0">오른쪽</button><button type="button" class="secondary small" data-dx="0" data-dy="-5">위</button><button type="button" class="secondary small" data-dx="0" data-dy="5">아래</button></div><p class="meta">소품을 선택하여 움직이거나 드래그해 위치를 바꿀 수 있습니다.</p></section><section class="panel"><div class="section-head"><h2>배경 음악</h2><button type="button" class="secondary small" id="add-track">곡 추가</button></div><p class="meta">재생 가능한 직접 오디오 주소 또는 사용 권한이 있는 음악 파일을 올릴 수 있습니다. 파일당 20MB 이하. 방문자가 직접 재생 버튼을 누릅니다.</p><div id="track-editor-list"></div></section><div class="settings-save"><button type="submit" id="save-site">사이트 설정 저장</button><span id="settings-status" role="status"></span></div><div class="error" id="settings-error" role="alert"></div></form></div>';
}
async function uploadSiteMedia(file,kind){
  if(!siteAdmin||!user)throw Error('관리자 권한이 필요합니다.');
  const types={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','audio/mpeg':'mp3','audio/mp3':'mp3','audio/ogg':'ogg','audio/wav':'wav','audio/x-wav':'wav','audio/mp4':'m4a','audio/x-m4a':'m4a','audio/aac':'aac','audio/flac':'flac'};
  const mime=file.type;
  if(!types[mime]||!mime.startsWith(kind+'/'))throw Error('지원하지 않는 파일 형식입니다.');
  if(file.size>20*1024*1024)throw Error('파일 크기는 20MB 이하만 가능합니다.');
  const path=user.id+'/'+id()+'.'+types[mime];
  checked(await db.storage.from('site-media').upload(path,file,{contentType:mime,upsert:false}));
  return db.storage.from('site-media').getPublicUrl(path).data.publicUrl;
}
function bindSiteSettings(){
  const form=$('#site-settings-form');if(!form||!siteAdmin)return;
  let menus=menuList().filter(m=>m&&safeMenuHref(m.href)).slice(0,10).map(m=>({label:m.label||'',href:m.href}));
  let tracks=(Array.isArray(cfg.bgmTracks)?cfg.bgmTracks.filter(t=>t.url):[]).slice(0,12).map(t=>({title:t.title||'',artist:t.artist||'',url:t.url||'',file:null}));
  let objects=(Array.isArray(cfg.roomObjects)?cfg.roomObjects:[]).filter(o=>roomProps[o.type]).slice(0,30).map(o=>({type:o.type,x:clampPos(o.x),y:clampPos(o.y)}));
  let selected=-1,previewURL='';
  const mark=()=>{dirty=true;$('#settings-status').textContent='저장하지 않은 변경사항'};
  form.oninput=mark;
  function move(list,i,d){const j=i+d;if(j<0||j>=list.length)return;[list[i],list[j]]=[list[j],list[i]];mark();}
  function showMenus(){
    $('#menu-editor-list').innerHTML=menus.map((m,i)=>'<div class="settings-item"><div class="form-grid"><label>메뉴 이름<input data-menu-label="'+i+'" maxlength="24" value="'+esc(m.label)+'"></label><label>이동할 페이지<select data-menu-kind="'+i+'">'+options({'#/':'HOME','#/boards':'전체 게시판','#/works':'기존 연재 목록','#/authors':'작가 소개',...dynamicMenuOptions,...(m.href.startsWith('#/board/')&&!dynamicMenuOptions[m.href]?{[m.href]:m.label+' (삭제 또는 비공개)'}:{}),'custom':'외부 링크'},m.href.startsWith('#')?m.href:'custom')+'</select></label></div><label '+(m.href.startsWith('#')?'hidden':'')+'>외부 링크<input data-menu-url="'+i+'" type="url" placeholder="https://..." value="'+esc(m.href.startsWith('#')?'':m.href)+'"></label><div class="inline-controls"><button type="button" class="secondary small" data-menu-move="'+i+'" data-dir="-1">위로</button><button type="button" class="secondary small" data-menu-move="'+i+'" data-dir="1">아래로</button><button type="button" class="danger small" data-menu-delete="'+i+'">삭제</button></div></div>').join('');
    form.querySelectorAll('[data-menu-label]').forEach(el=>el.oninput=()=>{menus[+el.dataset.menuLabel].label=el.value;mark()});
    form.querySelectorAll('[data-menu-kind]').forEach(el=>el.onchange=()=>{const m=menus[+el.dataset.menuKind];m.href=el.value==='custom'?'':el.value;mark();showMenus()});
    form.querySelectorAll('[data-menu-url]').forEach(el=>el.oninput=()=>{menus[+el.dataset.menuUrl].href=el.value;mark()});
    form.querySelectorAll('[data-menu-move]').forEach(el=>el.onclick=()=>{move(menus,+el.dataset.menuMove,+el.dataset.dir);showMenus()});
    form.querySelectorAll('[data-menu-delete]').forEach(el=>el.onclick=()=>{menus.splice(+el.dataset.menuDelete,1);mark();showMenus()});
  }
  function showTracks(){
    $('#track-editor-list').innerHTML=tracks.map((t,i)=>'<div class="settings-item"><div class="form-grid"><label>곡 제목<input data-track-title="'+i+'" maxlength="100" value="'+esc(t.title)+'"></label><label>아티스트<input data-track-artist="'+i+'" maxlength="100" value="'+esc(t.artist)+'"></label></div><label>오디오 URL<input data-track-url="'+i+'" value="'+esc(t.url)+'" placeholder="https://...mp3"></label><label>음악 파일<input type="file" data-track-file="'+i+'" accept="audio/*"><span class="meta">'+(t.file?'선택됨: '+esc(t.file.name):'파일 선택 시 URL 대신 업로드합니다.')+'</span></label><div class="inline-controls"><button type="button" class="secondary small" data-track-move="'+i+'" data-dir="-1">위로</button><button type="button" class="secondary small" data-track-move="'+i+'" data-dir="1">아래로</button><button type="button" class="danger small" data-track-delete="'+i+'">삭제</button></div></div>').join('');
    for(const field of ['title','artist','url'])form.querySelectorAll('[data-track-'+field+']').forEach(el=>el.oninput=()=>{tracks[+el.getAttribute('data-track-'+field)][field]=el.value;mark()});
    form.querySelectorAll('[data-track-file]').forEach(el=>el.onchange=()=>{tracks[+el.dataset.trackFile].file=el.files?.[0]||null;mark();showTracks()});
    form.querySelectorAll('[data-track-move]').forEach(el=>el.onclick=()=>{move(tracks,+el.dataset.trackMove,+el.dataset.dir);showTracks()});
    form.querySelectorAll('[data-track-delete]').forEach(el=>el.onclick=()=>{tracks.splice(+el.dataset.trackDelete,1);mark();showTracks()});
  }
  function showRoom(){
    const image=previewURL||value('miniroomImage',form);
    // Blob previews use an object URL created locally; public rendering accepts normal URLs only.
    $('#room-editor-preview').innerHTML=roomScene({miniroomImage:previewURL?'':image,roomColor:value('roomColor',form),roomObjects:objects},true);
    const stage=$('#room-editor-stage');
    if(previewURL){const im=document.createElement('img');im.src=previewURL;im.className='room-background';im.alt='미니룸 배경 미리보기';stage.prepend(im)}
    stage.querySelectorAll('[data-room-index]').forEach(el=>{
      const i=+el.dataset.roomIndex;el.classList.toggle('selected',selected===i);
      el.addEventListener('pointerdown',e=>{
        if(e.button!==0)return;
        selected=i;stage.querySelectorAll('.room-object').forEach(x=>x.classList.toggle('selected',x===el));$('#remove-prop').disabled=false;
        const startX=e.clientX,startY=e.clientY,baseX=objects[i].x,baseY=objects[i].y;
        el.setPointerCapture(e.pointerId);
        const move=e2=>{const rect=stage.getBoundingClientRect();objects[i].x=clampPos(baseX+(e2.clientX-startX)*100/rect.width);objects[i].y=clampPos(baseY+(e2.clientY-startY)*100/rect.height);el.style.left=objects[i].x+'%';el.style.top=objects[i].y+'%';mark()};
        const end=()=>{el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',end);el.removeEventListener('pointercancel',end)};
        el.addEventListener('pointermove',move);el.addEventListener('pointerup',end);el.addEventListener('pointercancel',end);
      });
      el.onclick=()=>{selected=i;stage.querySelectorAll('.room-object').forEach(x=>x.classList.toggle('selected',x===el));$('#remove-prop').disabled=false};
    });
    $('#remove-prop').disabled=selected<0;
  }
  $('#add-menu').onclick=()=>{if(menus.length>=10)return toast('메뉴는 최대 10개입니다.');menus.push({label:'새 메뉴',href:'#/boards'});mark();showMenus()};
  $('#add-track').onclick=()=>{if(tracks.length>=12)return toast('음악은 최대 12곡입니다.');tracks.push({title:'',artist:'',url:'',file:null});mark();showTracks()};
  $('#add-prop').onclick=()=>{if(objects.length>=30)return toast('소품은 최대 30개입니다.');objects.push({type:$('#room-prop').value,x:50,y:58});selected=objects.length-1;mark();showRoom()};
  $('#remove-prop').onclick=()=>{if(selected<0)return;objects.splice(selected,1);selected=-1;mark();showRoom()};
  form.querySelectorAll('[data-dx]').forEach(b=>b.onclick=()=>{if(selected<0)return toast('먼저 소품을 선택하세요.');objects[selected].x=clampPos(objects[selected].x+Number(b.dataset.dx));objects[selected].y=clampPos(objects[selected].y+Number(b.dataset.dy));mark();showRoom()});
  $('[name=roomColor]',form).oninput=()=>{mark();showRoom()};
  $('[name=miniroomImage]',form).onchange=()=>{mark();showRoom()};
  $('#room-file').onchange=()=>{if(previewURL)URL.revokeObjectURL(previewURL);const f=$('#room-file').files?.[0];previewURL=f?URL.createObjectURL(f):'';mark();showRoom()};
  showMenus();showTracks();showRoom();
  form.onsubmit=async e=>{
    e.preventDefault();const button=$('#save-site');button.disabled=true;$('#settings-error').textContent='';$('#settings-status').textContent='저장 중…';
    try{
      if(!value('siteName',form).trim())throw Error('사이트 이름을 입력하세요.');
      const menuItems=menus.map(m=>({label:m.label.trim(),href:safeMenuHref(m.href)}));
      if(menuItems.some(m=>!m.label||!m.href))throw Error('메뉴 이름과 이동 주소를 확인해 주세요. 외부 주소는 https로 시작해야 합니다.');
      let miniroomImage=value('miniroomImage',form).trim();
      if(miniroomImage&&!urlSafe(miniroomImage))throw Error('배경 이미지 주소를 확인해 주세요.');
      const f=$('#room-file').files?.[0];if(f)miniroomImage=await uploadSiteMedia(f,'image');
      const bgmTracks=[];
      for(const t of tracks){
        if(!t.title.trim()&&!t.url.trim()&&!t.file)continue;
        if(!t.title.trim())throw Error('곡 제목을 입력하세요.');
        let url=t.url.trim();if(t.file)url=await uploadSiteMedia(t.file,'audio');
        if(!url||!urlSafe(url))throw Error('곡 '+t.title+'의 오디오 주소 또는 파일을 입력하세요.');
        bgmTracks.push({title:t.title.trim(),artist:t.artist.trim(),url});
      }
      const settings={siteName:value('siteName',form).trim(),tagline:value('tagline',form),theme:value('theme',form),fontStyle:value('fontStyle',form),customColors:!!$('[name=customColors]',form).checked,accentColor:roomColor(value('accentColor',form)),pageColor:roomColor(value('pageColor',form)),menuItems,miniroomCaption:value('miniroomCaption',form),roomColor:roomColor(value('roomColor',form)),roomObjects:objects,miniroomImage,bgmTracks};
      checked(await db.from('site_settings').update({settings,updated_at:now()}).eq('id',1).select('id').single());
      dirty=false;toast('사이트 설정을 저장했습니다.');location.reload();
    }catch(err){$('#settings-error').textContent=formatError(err);$('#settings-status').textContent='저장 실패';button.disabled=false;}
  };
}

async function loadSiteSettings(){
  const row=checked(await db.from('site_settings').select('settings').eq('id',1).single());
  const keys=['siteName','tagline','theme','fontStyle','customColors','accentColor','pageColor','menuItems','miniroomImage','miniroomCaption','roomColor','roomObjects','bgmTracks','surfingLinks'];
  for(const key of keys)if(Object.prototype.hasOwnProperty.call(row.settings||{},key))cfg[key]=row.settings[key];
}
async function init(){
  if(!demo){
    if(!cfg.supabaseUrl||!cfg.supabaseKey)throw Error('config.js에 Supabase URL과 공개 키를 모두 입력하세요.');
    const {createClient}=await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm');
    db=createClient(cfg.supabaseUrl,cfg.supabaseKey);
    try{await loadSiteSettings();}catch(e){console.warn('Site settings could not load',e)}
  }
  cfg.siteName='Miette';cfg.tagline='Little pieces of life.';const name='Miette';
  $('#brand-name').textContent=name;$('#footer-name').textContent=name;$('#year').textContent=new Date().getFullYear();document.documentElement.dataset.theme='rococo';
  initBgm();mietteMenus();updateActiveTab(false);
  if(demo){admin=true;const banner=$('#mode-banner');banner.hidden=false;banner.textContent='미리보기 · 실제 서버 미연결';}
  else {try{await checkAuthor();}catch(e){console.warn('로그인 상태 확인 실패',e);}if(user&&sessionStorage.getItem('miette-return')){location.hash=mietteReturn();return;}}
  await render();
}
// New Miette features. Existing novel, board, image and music APIs are retained.
const mietteThemes={rococo:'로코코',editorial:'일본 잡지',vintage:'빈티지',oldmoney:'올드머니',pop:'팝 & 키치',y2k:'Y2K',dreamy:'몽환'};
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mietteNav=[['홈','#/'],['다이어리','#/board/diary'],['웹소설','#/works'],['갤러리','#/board/photos'],['영상','#/board/videos'],['방명록','#/guestbook'],['더 많은 기록','#/boards']];
function mietteMenus(){
  $('.m-nav').innerHTML=mietteNav.map(([label,href])=>'<a class="cy-tab" data-route="'+href+'" href="'+href+'">'+label+'</a>').join('');
  $('#account-link').textContent=user?'내 작업실':'로그인 / 가입';
}
function mietteAvatar(p){return p.avatar_url&&urlSafe(p.avatar_url)?'<img class="m-avatar" src="'+esc(urlSafe(p.avatar_url))+'" loading="lazy" alt="">':'<span class="m-avatar">'+esc(p.display_name.slice(0,1))+'</span>';}
function mietteSection(title,href,label){return '<div class="m-section-heading"><h2>'+esc(title)+'</h2>'+(href?'<a href="'+esc(href)+'">'+esc(label||'전체 보기')+' →</a>':'')+'</div>';}
async function miettePosts(key,owner=null,limit=6){
  if(demo)return [];
  const b=await getBoard(key);if(!b)return [];
  let q=db.from('board_posts').select('id,title,body,image_paths,created_at,author_id,video_url').eq('visibility','public').eq('board_id',b.id).order('created_at',{ascending:false}).limit(limit);
  if(owner)q=q.eq('author_id',owner);
  return checked(await q);
}
function miettePostList(posts){return posts.length?'<div class="m-list-preview">'+posts.map(p=>'<a href="#/post/'+esc(p.id)+'"><span>'+esc(p.title)+'</span><span class="meta">'+date(p.created_at)+'</span></a>').join('')+'</div>':'<p class="meta">아직 공개된 기록이 없어요.</p>';}
async function mietteGallery(posts,writeHref='#/board/photos'){
  if(!posts.length)return '<div class="empty">아직 공개된 사진이 없습니다. <a class="m-link" href="'+esc(writeHref)+'">갤러리 보기</a></div>';
  const paths=posts.map(p=>p.image_paths?.[0]).filter(Boolean),urls=await imageLinks(paths),map=new Map(paths.map((p,i)=>[p,urls[i]]));
  return '<div class="m-grid">'+posts.map(p=>'<a href="#/post/'+esc(p.id)+'"><div class="m-gallery-visual">'+(p.image_paths?.[0]?imageMarkup(map.get(p.image_paths[0]),p.title):'<span>Image</span>')+'</div><h3>'+esc(p.title)+'</h3><span class="meta">'+date(p.created_at)+'</span></a>').join('')+'</div>';
}
function mietteBook(w){return '<a class="book" href="#/work/'+esc(w.id)+'">'+cover(w)+'<div class="book-info"><h3>'+esc(w.title)+'</h3><p class="meta">'+esc(authorDisplay(w))+' · '+esc(w.genre||'')+'</p></div></a>';}
async function mietteHome(){
 const [works,diaries,photos,videos]=await Promise.all([api.works(),miettePosts('diary',null,4),miettePosts('photos',null,6),miettePosts('videos',null,3)]);
 const w=works[0];
 return '<section class="m-entrance"><h1>Miette</h1><p>Little pieces of life.</p><div class="m-hero-actions"><a href="#/authors">다른 공간 둘러보기</a><a href="#/admin">나의 공간 만들기</a></div></section>'+
 '<section class="m-section">'+mietteSection('The Journal.','#/boards','모든 기록')+'<div class="m-magazine"><div class="m-feature">'+(w?'<a href="#/work/'+esc(w.id)+'">'+cover(w)+'</a><div><span class="m-label">Featured novel</span><h3><a href="#/work/'+esc(w.id)+'">'+esc(w.title)+'</a></h3><p class="description">'+esc(w.description)+'</p><a class="m-link" href="#/work/'+esc(w.id)+'">작품 읽기 →</a></div>':'<div class="cover"><div class="cover-placeholder"><span>Novels</span></div></div><div><span class="m-label">Novel</span><h3>이야기를 펼치다</h3><p>아직 공개된 작품이 없습니다.</p><a class="m-link" href="#/works">웹소설 서재 →</a></div>')+'</div><div class="m-mag-side"><article class="m-edition"><span class="m-label">Dear Diary</span>'+miettePostList(diaries)+'<a class="m-link" href="#/board/diary">다이어리 보기 →</a></article><article class="m-edition"><span class="m-label">Moving Pictures</span>'+miettePostList(videos)+'<a class="m-link" href="#/board/videos">영상 보기 →</a></article><article class="m-edition"><span class="m-label">Guestbook</span><p>방문한 공간에 짧은 인사를 남겨보세요.</p><a class="m-link" href="#/guestbook">한 줄 남기기 →</a></article></div></div></section>'+
 '<section class="m-section">'+mietteSection('The Gallery.','#/board/photos','갤러리')+await mietteGallery(photos)+'</section>';
}
async function miettePeople(){
 if(demo)return empty('실제 연결 후 개인 공간을 둘러볼 수 있습니다.');
 const people=checked(await db.from('author_profiles').select('user_id,display_name,avatar_url,bio').order('display_name').limit(100));
 return mietteSection('Spaces','#/admin','내 공간')+(people.length?'<div class="m-profile-list">'+people.map(p=>'<a class="m-person" href="#/space/'+esc(p.user_id)+'">'+mietteAvatar(p)+'<h3>'+esc(p.display_name)+'</h3><span class="meta">'+esc((p.bio||'').slice(0,90))+'</span></a>').join('')+'</div>':empty('아직 개설된 공간이 없습니다.'));
}
async function mietteSpace(owner){
 if(demo||!uuidPattern.test(owner))return empty('공간을 찾을 수 없습니다.');
 const p=checked(await db.from('author_profiles').select('*').eq('user_id',owner).maybeSingle());if(!p)return empty('공간을 찾을 수 없습니다.');
 const [works,diaries,photos,videos]=await Promise.all([api.works(),miettePosts('diary',owner,8),miettePosts('photos',owner,9),miettePosts('videos',owner,8)]);
 const own=works.filter(w=>w.author_id===owner);
 const special=checked(await db.from('boards').select('id,title,description,layout,key').eq('owner_id',owner).eq('visibility','public'));
 return '<div data-space-theme="'+esc(p.theme||'rococo')+'"><section class="m-profile">'+mietteAvatar(p)+'<h1>'+esc(p.display_name)+'</h1><p>'+esc(p.bio)+'</p><div class="actions" style="justify-content:center"><a class="button secondary" href="#/guestbook/'+esc(owner)+'">방명록</a>'+(p.music_url?'<button id="space-music" data-url="'+esc(p.music_url)+'" data-title="'+esc(p.music_title||p.display_name+'의 음악')+'">공간의 음악 듣기</button>':'')+(user?.id===owner?'<a class="button" href="#/admin/profile">공간 꾸미기</a>':'')+'</div></section><section class="m-section">'+mietteSection('Journal')+'<div class="m-magazine"><div><h3>웹소설</h3>'+(own.length?'<div class="library">'+own.slice(0,6).map(mietteBook).join('')+'</div>':empty('공개된 소설이 없습니다.'))+'</div><div><h3>다이어리</h3>'+miettePostList(diaries)+'<h3>영상</h3>'+miettePostList(videos)+'</div></div></section>'+(special.length?'<section class="m-section">'+mietteSection('Collections')+boardCards(special)+'</section>':'')+'<section class="m-section">'+mietteSection('Gallery')+await mietteGallery(photos)+'</section></div>';
}
function mietteBindSpace(){
 const el=$('[data-space-theme]');if(el&&mietteThemes[el.dataset.spaceTheme])document.documentElement.dataset.theme=el.dataset.spaceTheme;
 const b=$('#space-music');if(b)b.onclick=()=>{let u=urlSafe(b.dataset.url);if(!u||!u.startsWith('https:'))return toast('음악 주소가 올바르지 않습니다.');const a=$('#bgm-audio');a.src=u;$('#bgm-toggle').disabled=false;$('#bgm-toggle').onclick=()=>{if(a.paused)a.play().then(()=>{$('#bgm-toggle').textContent='일시정지';$('#bgm-status').textContent='PLAYING'}).catch(e=>toast(formatError(e)));else{a.pause();$('#bgm-toggle').textContent='재생';$('#bgm-status').textContent='PAUSED'}};$('#bgm-title').textContent=b.dataset.title;$('#bgm-artist').textContent='개인 공간';$('#bgm-select').selectedIndex=-1;a.play().then(()=>{$('#bgm-toggle').textContent='일시정지';$('#bgm-status').textContent='PLAYING'}).catch(()=>toast('음악을 재생할 수 없습니다.'));};
}
function mietteVideoInfo(raw){
 if(!raw)return null;
 try{const u=new URL(raw);if(u.protocol!=='https:')return null;let videoId=null;
 if(['youtube.com','www.youtube.com','m.youtube.com'].includes(u.hostname)){videoId=u.searchParams.get('v');if(!videoId&&/^\/(shorts|embed)\//.test(u.pathname))videoId=u.pathname.split('/')[2];}
 if(u.hostname==='youtu.be')videoId=u.pathname.slice(1).split('/')[0];
 if(videoId&&/^[A-Za-z0-9_-]{11}$/.test(videoId))return {type:'youtube',url:'https://www.youtube-nocookie.com/embed/'+videoId};
 if(/\.(mp4|webm|ogg)$/i.test(u.pathname))return {type:'file',url:u.href};
 return null;}catch{return null;}
}
function mietteVideoMarkup(raw){const v=mietteVideoInfo(raw);return v?'<button type="button" class="m-video-load" data-video-type="'+v.type+'" data-video-url="'+esc(v.url)+'">▶ 영상 재생</button>':'';}
function mietteBindVideos(){app.querySelectorAll('[data-video-url]').forEach(b=>b.onclick=()=>{const isYT=b.dataset.videoType==='youtube',el=document.createElement(isYT?'iframe':'video');el.className='m-video';el.src=b.dataset.videoUrl;if(isYT){el.title='YouTube 영상';el.allow='autoplay; encrypted-media; picture-in-picture';el.allowFullscreen=true;el.referrerPolicy='strict-origin-when-cross-origin';}else{el.controls=true;el.preload='metadata';}b.replaceWith(el);});}
function mietteEntryTime(t){return t?new Date(t).toLocaleString('ko-KR',{dateStyle:'medium',timeStyle:'short'}):'';}
function mietteLoginLink(){return '<a class="m-link" data-comment-login href="#/admin">로그인하고 댓글 남기기 →</a>';}
async function mietteComments(kind,target,owner){
 if(demo)return '';
 const col=kind==='post'?'post_id':'chapter_id';
 const rows=checked(await db.from('miette_comments').select('id,author_id,body,created_at').eq(col,target).order('created_at',{ascending:true}).limit(100));
 const ids=[...new Set(rows.map(r=>r.author_id))];
 const people=ids.length?checked(await db.from('author_profiles').select('user_id,display_name').in('user_id',ids)):[];
 const names=new Map(people.map(p=>[p.user_id,p.display_name]));
 return '<section class="m-interaction"><h2>Comments.</h2><p class="meta">댓글 '+rows.length+'개</p>'+(user&&!user.is_anonymous?'<form id="m-comment-form" class="form" data-target="'+esc(target)+'" data-column="'+col+'"><label>댓글<textarea name="body" rows="3" required maxlength="1000" placeholder="댓글을 남겨 주세요."></textarea></label><div class="actions"><button type="submit">댓글 등록</button></div><p class="error" role="alert"></p></form>':mietteLoginLink())+(rows.length?rows.map(r=>'<article class="m-entry"><div class="m-entry-head"><strong>'+esc(names.get(r.author_id)||'회원')+'</strong><span class="meta">'+mietteEntryTime(r.created_at)+'</span></div><p>'+esc(r.body)+'</p>'+(user?.id===r.author_id?'<button class="secondary small" data-edit-comment="'+esc(r.id)+'" data-body="'+esc(r.body)+'">수정</button> ':'')+(user&&(user.id===r.author_id||user.id===owner||siteAdmin)?'<button class="danger small" data-delete-comment="'+esc(r.id)+'">삭제</button>':'')+'</article>').join(''):'<p class="meta">첫 댓글을 남겨보세요.</p>')+'</section>';
}
async function mietteGuestbook(owner=cfg.ownerProfileId){
 if(demo)return empty('방명록은 실제 연결 후 사용할 수 있습니다.');
 if(!uuidPattern.test(owner||''))return empty('공간을 찾을 수 없습니다.');
 const p=checked(await db.from('author_profiles').select('user_id,display_name').eq('user_id',owner).maybeSingle());if(!p)return empty('방명록을 찾을 수 없습니다.');
 const rows=checked(await db.from('miette_guestbook').select('*').eq('owner_id',owner).order('created_at',{ascending:false}).limit(100));
 return '<section class="m-interaction"><h2>Guestbook.</h2><p class="meta"><a class="m-link" href="#/space/'+esc(owner)+'">'+esc(p.display_name)+'님의 공간</a> · 로그인 없이 남기는 한 줄</p><form id="m-guest-form" class="form" data-owner="'+esc(owner)+'"><label>닉네임 (선택)<input name="nickname" maxlength="40" placeholder="익명"></label><label>한 줄 남기기<input name="body" maxlength="150" required placeholder="짧은 인사를 남겨 주세요."></label><label hidden>이 항목은 비워 주세요<input name="website" tabindex="-1" autocomplete="off"></label><div class="actions"><button type="submit">흔적 남기기</button></div><p class="error" role="alert"></p></form>'+rows.map(r=>'<article class="m-entry"><div class="m-entry-head"><strong>'+esc(r.nickname)+'</strong><span class="meta">'+mietteEntryTime(r.created_at)+'</span></div><p>'+esc(r.body)+'</p>'+(user&&(user.id===owner||siteAdmin)?'<button class="danger small" data-delete-guest="'+esc(r.id)+'">삭제</button>':'')+'</article>').join('')+(!rows.length?'<p class="meta">아직 남겨진 인사가 없습니다.</p>':'')+(owner===cfg.ownerProfileId?'<p><a class="m-link" href="#/board/guestbook">기존 방명록 기록 보기</a></p>':'')+'</section>';
}
function mietteBindSocial(){
 const login=$('[data-comment-login]');if(login)login.onclick=()=>sessionStorage.setItem('miette-return',location.hash);
 const cf=$('#m-comment-form');if(cf)cf.onsubmit=async e=>{e.preventDefault();const b=$('button',cf);b.disabled=true;try{const body=value('body',cf).trim();if(!body)throw Error('댓글을 입력해 주세요.');checked(await db.from('miette_comments').insert({[cf.dataset.column]:cf.dataset.target,body}));toast('댓글을 남겼습니다.');render()}catch(e){$('.error',cf).textContent=formatError(e);b.disabled=false}};
 const gf=$('#m-guest-form');if(gf)gf.onsubmit=async e=>{e.preventDefault();const b=$('button',gf);b.disabled=true;try{if(value('website',gf))throw Error('잠시 후 다시 시도해 주세요.');const body=value('body',gf).trim(),nickname=value('nickname',gf).trim()||'익명';if(!body)throw Error('메시지를 입력해 주세요.');checked(await db.from('miette_guestbook').insert({owner_id:gf.dataset.owner,nickname,body}));toast('방명록을 남겼습니다.');render()}catch(e){$('.error',gf).textContent=formatError(e);b.disabled=false}};
 app.querySelectorAll('[data-delete-comment],[data-delete-guest]').forEach(b=>b.onclick=async()=>{if(!confirm('이 기록을 삭제할까요?'))return;b.disabled=true;try{const comment=!!b.dataset.deleteComment;checked(await db.from(comment?'miette_comments':'miette_guestbook').delete().eq('id',comment?b.dataset.deleteComment:b.dataset.deleteGuest).select('id').single());render()}catch(e){toast(formatError(e));b.disabled=false}});
 app.querySelectorAll('[data-edit-comment]').forEach(b=>b.onclick=async()=>{const body=prompt('댓글 수정 (1000자 이내)',b.dataset.body)?.trim();if(!body||body.length>1000)return;try{checked(await db.from('miette_comments').update({body}).eq('id',b.dataset.editComment).select('id').single());render()}catch(e){toast(formatError(e))}});
}
function mietteBindGoogle(){const b=$('#google-login');if(b)b.onclick=async()=>{b.disabled=true;try{checked(await db.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin+location.pathname}}));}catch(e){toast('Google 로그인 설정을 확인해 주세요. '+formatError(e));b.disabled=false}};}
function mietteReturn(){const r=sessionStorage.getItem('miette-return');sessionStorage.removeItem('miette-return');return r&&/^#\/(post|read)\//.test(r)?r:'#/admin';}

function mietteBindDiary(){const m=$('#diary-month');if(!m)return;const list=[...app.querySelectorAll('[data-month]')];const apply=()=>{for(const row of list)row.hidden=!!m.value&&row.dataset.month!==m.value;$('#diary-empty').hidden=list.some(x=>!x.hidden)};m.onchange=apply;$('#diary-all').onclick=()=>{m.value='';apply()};}
init().catch(bad);

