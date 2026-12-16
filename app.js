const cfg = {...(window.NOVEL_CONFIG || {})};
const cfgDefaults = {...cfg};
const app = document.querySelector('#app');
const demo = cfg.demoMode === true;
const storeKey = 'novel-template-preview-v1';
const prefsKey = 'novel-template-reader-v1';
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
  select.onchange = () => loadTrack(Number(select.value), !audio.paused);
  prevBtn.onclick = () => loadTrack(idx - 1, !audio.paused);
  nextBtn.onclick = () => loadTrack(idx + 1, !audio.paused);
  toggleBtn.onclick = () => {
    const safeUrl = urlSafe(tracks[idx]?.url);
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
  if(['#/','#/works','#/authors','#/about'].includes(h))return h;
  try{const u=new URL(h);return u.protocol==='https:'?u.href:'';}catch{return '';}
}
const defaultMenus=[{label:'홈',href:'#/'},{label:'작품',href:'#/works'},{label:'작가',href:'#/authors'}];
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
async function home(){
  const works=await api.works();
  const feedHtml = await recentPostsFeed(works);
  return (
    '<div class="cy-home-top">' +
      '<section class="cy-box"><h2 class="cy-box-title">최근 올라온 글</h2>'+feedHtml+'</section>' +
      '<section class="cy-box"><h2 class="cy-box-title">아카이브 현황</h2><div class="cy-stat-grid"><div class="cy-stat-cell"><span>공개 작품</span><strong>'+works.length+'</strong></div><div class="cy-stat-cell"><span>작가</span><strong>'+(new Set(works.map(w=>w.author_id||'demo')).size)+'</strong></div></div></section>' +
    '</div>' +
    miniroomSection(works) +
    '<div class="section-head"><h2>작품 아카이브</h2><span class="meta">'+works.length+'개 작품</span></div>' +
    (works.length ? '<div class="library">'+works.map(w=>'<a class="book" href="#/work/'+esc(w.id)+'">'+cover(w)+'<div class="book-info"><span class="badge">'+esc(statuses[w.serial_status])+'</span><h3>'+esc(w.title)+'</h3><div class="meta">'+esc(authorDisplay(w))+' · '+esc(w.genre||'장르 미지정')+' · '+date(w.updated_at)+'</div><p class="description">'+esc(w.description)+'</p></div></a>').join('')+'</div>' : empty('아직 공개된 작품이 없습니다.'))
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
function prefs(){try{return {...{size:19,line:1.95,theme:'light'},...JSON.parse(localStorage.getItem(prefsKey)||'{}')}}catch{return {size:19,line:1.95,theme:'light'}}}
async function readPage(workId,chapterId){
  const w=await api.work(workId);if(!w)return empty('공개된 작품을 찾을 수 없습니다.');
  const cs=await api.chapters(workId);const c=await api.chapter(workId,chapterId);
  if(!c)return empty('공개된 회차를 찾을 수 없습니다.');
  try{localStorage.setItem('last:'+workId,chapterId)}catch{}
  const index=cs.findIndex(x=>x.id===chapterId);
  const link=x=>'#/read/'+esc(workId)+'/'+esc(x.id);
  return '<article class="reader">'+breadcrumb('#/work/'+esc(workId),w.title)+'<header class="reader-head"><div class="meta">'+esc(w.title)+'</div><h1>'+c.number+'화. '+esc(c.title)+'</h1><div class="meta">'+date(c.published_at)+'</div><div class="reader-settings"><button class="secondary small" data-font="-1" aria-label="글자 크기 줄이기">가−</button><button class="secondary small" data-font="1" aria-label="글자 크기 늘리기">가+</button><div class="inline-controls"><select id="line-pref" aria-label="줄 간격"><option value="1.65">좁게</option><option value="1.95">보통</option><option value="2.2">넓게</option></select><select id="theme-pref" aria-label="읽기 배경"><option value="light">밝은 배경</option><option value="sepia">따뜻한 배경</option><option value="dark">어두운 배경</option></select></div></div></header><div class="reader-sheet">'+esc(c.body)+'</div><div class="reader-nav">'+(index>0?'<a class="button secondary" href="'+link(cs[index-1])+'">이전 화</a>':'<span></span>')+'<a class="button secondary" href="#/work/'+esc(workId)+'">목록</a>'+(index>=0&&index<cs.length-1?'<a class="button" href="'+link(cs[index+1])+'">다음 화</a>':'<span></span>')+'</div></article>';
}
function bindReader(){
  const reader=$('.reader');if(!reader)return;
  let p=prefs();
  function apply(){reader.style.setProperty('--reading-size',Math.max(15,Math.min(30,Number(p.size)||19))+'px');reader.style.setProperty('--reading-line',Number(p.line)||1.95);reader.dataset.readingTheme=p.theme;$('#line-pref').value=p.line;$('#theme-pref').value=p.theme;try{localStorage.setItem(prefsKey,JSON.stringify(p))}catch{}}
  app.querySelectorAll('[data-font]').forEach(b=>b.onclick=()=>{p.size=Math.max(15,Math.min(30,Number(p.size)+Number(b.dataset.font)));apply()});
  $('#line-pref').onchange=e=>{p.line=Number(e.target.value);apply()};$('#theme-pref').onchange=e=>{p.theme=e.target.value;apply()};apply();
}
function loginPage(){
  return '<div class="editor"><h1>작가 로그인</h1><section class="panel"><form id="login" class="form"><label>이메일<input name="email" type="email" required autocomplete="username"></label><label>비밀번호<input name="password" type="password" required autocomplete="current-password"></label><button type="submit">로그인</button><div class="error" role="alert"></div></form><p class="meta">처음 방문하셨나요? 가입 후 작가 승인을 신청할 수 있습니다.</p><a class="button secondary" href="#/admin/signup">회원가입</a></section></div>';
}
function signupPage(){
  return '<div class="editor">'+breadcrumb('#/admin','로그인')+'<h1>회원가입</h1><section class="panel"><form id="signup" class="form"><label>이메일<input name="email" type="email" required autocomplete="username"></label><label>비밀번호<input name="password" type="password" minlength="8" required autocomplete="new-password"></label><p class="meta">가입 후 이메일을 인증하고 로그인하세요. 작가 승인 후 연재할 수 있습니다.</p><button type="submit">가입하기</button><div class="error" role="alert"></div><div id="signup-result" role="status"></div></form></section></div>';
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
    toast('로그인했습니다.');go('#/admin');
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
  let body=membership?.role==='pending'?'<p class="notice">작가 승인 대기 중입니다. 관리자에게 신청한 필명을 알려 주세요.</p>':membership?.role==='suspended'?'<p class="notice">현재 작가 권한이 중지되었습니다. 관리자에게 문의하세요.</p>':'<form id="member-request" class="form"><label>사용할 필명<input name="display_name" required maxlength="60"></label><p class="meta">관리자의 승인 후 작품을 등록할 수 있습니다.</p><button type="submit">작가 신청</button><div class="error" role="alert"></div></form>';
  return '<div class="editor"><div class="admin-top"><h1>나의 계정</h1><button id="logout" class="secondary small">로그아웃</button></div><section class="panel">'+body+'</section></div>';
}
function bindLogout(){
  const b=$('#logout');if(b)b.onclick=async()=>{try{checked(await db.auth.signOut());admin=false;siteAdmin=false;user=null;membership=null;go('#/admin')}catch(e){toast(formatError(e))}};
}
function bindMember(){
  bindLogout();const form=$('#member-request');if(!form)return;
  form.onsubmit=async e=>{e.preventDefault();const b=$('button',form);b.disabled=true;try{
    checked(await db.from('authors').insert({user_id:user.id,role:'pending',display_name:value('display_name',form).trim()}));
    toast('작가 신청이 접수되었습니다.');go('#/admin');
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
  return '<div class="editor">'+breadcrumb('#/admin','작가 공간')+'<h1>내 프로필</h1><section class="panel"><form id="profile-form" class="form"><label>필명<input name="display_name" required maxlength="60" value="'+esc(p?.display_name||membership?.display_name||'')+'"></label><label>프로필 사진 URL<input name="avatar_url" type="url" value="'+esc(p?.avatar_url||'')+'"></label><label>프로필 사진 업로드<input type="file" id="profile-photo" accept="image/png,image/jpeg,image/webp"></label><label>소개<textarea name="bio" rows="5" maxlength="1000">'+esc(p?.bio||'')+'</textarea></label><div class="actions"><button type="submit">프로필 저장</button></div><div class="error" role="alert"></div></form></section></div>';
}
function bindProfile(){
  const form=$('#profile-form');if(!form)return;form.oninput=()=>{dirty=true};
  form.onsubmit=async e=>{e.preventDefault();const b=$('button',form);b.disabled=true;try{
    let avatar=value('avatar_url',form).trim();
    if(avatar&&!urlSafe(avatar))throw Error('올바른 사진 주소를 입력하세요.');
    const file=$('#profile-photo').files?.[0];if(file)avatar=await api.upload(file);
    checked(await db.from('author_profiles').upsert({user_id:user.id,display_name:value('display_name',form).trim(),avatar_url:avatar,bio:value('bio',form)}));
    toast('프로필을 저장했습니다.');go('#/admin');
  }catch(err){$('.error',form).textContent=formatError(err)}finally{b.disabled=false}};
}
async function adminPage(){
  const works=await api.works(true);
  return '<div class="admin-top"><h1>작가 공간</h1>'+(demo?'<span class="badge">로컬 미리보기</span>':'<button id="logout" class="secondary small">로그아웃</button>')+'</div>'+(demo?'<p class="notice">현재 작업은 이 브라우저에만 저장됩니다. 실제 연재는 config.js의 demoMode를 false로 설정하세요.</p>':'<div class="actions"><a class="button secondary" href="#/admin/profile">내 프로필</a>'+(siteAdmin?'<a class="button secondary" href="#/admin/members">회원 관리</a><a class="button" href="#/admin/settings">사이트 꾸미기</a>':'')+'</div>')+'<div class="section-head"><h2>'+(siteAdmin&&!demo?'전체 작품 관리':'내 작품')+'</h2><a class="button" href="#/admin/work/new">새 작품</a></div>'+(works.length?'<div class="admin-list">'+works.map(w=>'<div class="admin-row"><div><h3>'+esc(w.title)+'</h3><span class="badge">'+esc(statuses[w.visibility])+'</span> <span class="meta">'+esc(statuses[w.serial_status])+' · '+date(w.updated_at)+'</span></div><div class="inline-controls"><a class="button secondary small" href="#/admin/work/'+esc(w.id)+'">작품 설정</a><a class="button small" href="#/admin/chapters/'+esc(w.id)+'">회차 관리</a></div></div>').join('')+'</div>':empty('새 작품을 등록해 연재를 시작하세요.'));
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
  return breadcrumb('#/admin','작가 공간')+'<div class="admin-top"><div><div class="meta">'+esc(w.title)+'</div><h1>회차 관리</h1></div><a class="button" href="#/admin/chapter/'+esc(workId)+'/new">새 회차</a></div>'+(w.visibility==='draft'?'<p class="notice">이 작품은 비공개 상태입니다. 회차를 발행해도 작품을 공개하기 전까지 독자는 볼 수 없습니다.</p>':'')+(cs.length?'<div class="admin-list">'+cs.map(c=>'<div class="admin-row"><div><h3>'+c.number+'화. '+esc(c.title)+'</h3><span class="badge">'+esc(statuses[c.status])+'</span> <span class="meta">'+date(c.updated_at)+'</span></div><a class="button secondary small" href="#/admin/chapter/'+esc(workId)+'/'+esc(c.id)+'">원고 편집</a></div>').join('')+'</div>':empty('아직 작성된 회차가 없습니다.'));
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
    let html, bind=()=>{};
    if(isAdmin&&!demo&&!user&&seg[1]==='signup'){html=signupPage();bind=bindSignup;}
    else if(isAdmin&&!demo&&!user){html=loginPage();bind=bindLogin;}
    else if(isAdmin&&!admin){html=memberPage();bind=bindMember;}
    else if(!seg.length)html=await home();
    else if(seg[0]==='works')html=await worksPage();
    else if(seg[0]==='authors'||seg[0]==='about')html=await authorsPage();
    else if(seg[0]==='work'&&seg[1])html=await workPage(seg[1]);
    else if(seg[0]==='read'&&seg[1]&&seg[2]){html=await readPage(seg[1],seg[2]);bind=bindReader}
    else if(isAdmin&&!seg[1]){html=await adminPage();bind=bindLogout;}
    else if(isAdmin&&seg[1]==='members'){html=await membersPage();bind=bindMembers;}
    else if(isAdmin&&seg[1]==='profile'){html=await profilePage();bind=bindProfile;}
    else if(isAdmin&&seg[1]==='settings'){html=siteAdmin&&!demo?settingsPage():empty('관리자 전용 메뉴입니다.');bind=bindSiteSettings;}
    else if(isAdmin&&seg[1]==='work'&&seg[2]){html=await workEditor(seg[2]);bind=()=>bindWork(seg[2])}
    else if(isAdmin&&seg[1]==='chapters'&&seg[2])html=await chaptersAdmin(seg[2]);
    else if(isAdmin&&seg[1]==='chapter'&&seg[2]&&seg[3]){html=await chapterEditor(seg[2],seg[3]);bind=()=>bindChapter(seg[2],seg[3])}
    else html=empty('페이지를 찾을 수 없습니다.');
    if(token!==routeCounter)return;
    show(html);coverErrors();bind();window.scrollTo(0,0);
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

function settingsPage(){
  const color=roomColor(cfg.roomColor);
  return '<div class="editor site-customizer">'+breadcrumb('#/admin','작가 공간')+'<div class="admin-top"><h1>사이트 꾸미기</h1></div><form id="site-settings-form" class="form"><section class="panel"><h2>소개 및 테마</h2><label>사이트 이름<input name="siteName" required maxlength="80" value="'+esc(cfg.siteName)+'"></label><label>소개 문구<input name="tagline" maxlength="160" value="'+esc(cfg.tagline)+'"></label><label>테마<select name="theme">'+options({paper:'밝은 테마',forest:'숲 테마',night:'어두운 테마'},cfg.theme||'paper')+'</select></label><label>글꼴<select name="fontStyle">'+options({default:'기본',serif:'명조 계열',sans:'고딕 계열'},cfg.fontStyle||'default')+'</select></label><label class="settings-check"><input name="customColors" type="checkbox" '+(cfg.customColors?'checked':'')+'> 직접 색상 선택</label><div class="form-grid"><label>강조 색상<input name="accentColor" type="color" value="'+roomColor(cfg.accentColor||'#30343c')+'"></label><label>페이지 배경<input name="pageColor" type="color" value="'+roomColor(cfg.pageColor||'#f8f8f9')+'"></label></div><p class="meta">프로필 사진과 필명은 <a class="text-link" href="#/admin/profile">내 프로필</a>에서 변경합니다.</p></section><section class="panel"><div class="section-head"><h2>메뉴 편집</h2><button type="button" class="secondary small" id="add-menu">메뉴 추가</button></div><p class="meta">작가 공간은 항상 표시됩니다. 메뉴 순서와 이름을 자유롭게 바꿔 보세요.</p><div id="menu-editor-list"></div></section><section class="panel"><h2>미니룸</h2><label>미니룸 소개<input name="miniroomCaption" maxlength="160" value="'+esc(cfg.miniroomCaption)+'"></label><div class="form-grid"><label>벽 색상<input name="roomColor" type="color" value="'+color+'"></label><label>배경 이미지 URL<input name="miniroomImage" value="'+esc(cfg.miniroomImage)+'" placeholder="https://..."></label></div><label>배경 이미지 업로드<input id="room-file" type="file" accept="image/png,image/jpeg,image/webp"></label><div id="room-editor-preview"></div><div class="inline-controls"><select id="room-prop" aria-label="소품 종류">'+Object.entries(roomProps).map(([k,v])=>'<option value="'+k+'">'+v.icon+' '+v.label+'</option>').join('')+'</select><button type="button" class="secondary small" id="add-prop">소품 추가</button><button type="button" class="secondary small" id="remove-prop" disabled>선택 소품 삭제</button></div><div class="inline-controls" id="room-nudge"><button type="button" class="secondary small" data-dx="-5" data-dy="0">왼쪽</button><button type="button" class="secondary small" data-dx="5" data-dy="0">오른쪽</button><button type="button" class="secondary small" data-dx="0" data-dy="-5">위</button><button type="button" class="secondary small" data-dx="0" data-dy="5">아래</button></div><p class="meta">소품을 선택하여 움직이거나 드래그해 위치를 바꿀 수 있습니다.</p></section><section class="panel"><div class="section-head"><h2>배경 음악</h2><button type="button" class="secondary small" id="add-track">곡 추가</button></div><p class="meta">재생 가능한 직접 오디오 주소 또는 사용 권한이 있는 음악 파일을 올릴 수 있습니다. 파일당 20MB 이하. 방문자가 직접 재생 버튼을 누릅니다.</p><div id="track-editor-list"></div></section><div class="settings-save"><button type="submit" id="save-site">사이트 설정 저장</button><span id="settings-status" role="status"></span></div><div class="error" id="settings-error" role="alert"></div></form></div>';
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
    $('#menu-editor-list').innerHTML=menus.map((m,i)=>'<div class="settings-item"><div class="form-grid"><label>메뉴 이름<input data-menu-label="'+i+'" maxlength="24" value="'+esc(m.label)+'"></label><label>이동할 페이지<select data-menu-kind="'+i+'">'+options({'#/':'홈','#/works':'작품 목록','#/authors':'작가 소개','#/about':'소개','custom':'외부 링크'},m.href.startsWith('#')?m.href:'custom')+'</select></label></div><label '+(m.href.startsWith('#')?'hidden':'')+'>외부 링크<input data-menu-url="'+i+'" type="url" placeholder="https://..." value="'+esc(m.href.startsWith('#')?'':m.href)+'"></label><div class="inline-controls"><button type="button" class="secondary small" data-menu-move="'+i+'" data-dir="-1">위로</button><button type="button" class="secondary small" data-menu-move="'+i+'" data-dir="1">아래로</button><button type="button" class="danger small" data-menu-delete="'+i+'">삭제</button></div></div>').join('');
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
  $('#add-menu').onclick=()=>{if(menus.length>=10)return toast('메뉴는 최대 10개입니다.');menus.push({label:'새 메뉴',href:'#/works'});mark();showMenus()};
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
  const name=cfg.siteName||'Novel Land';
  $('#brand-name').textContent=name;$('#footer-name').textContent=name;$('#year').textContent=new Date().getFullYear();document.documentElement.dataset.theme=['paper','forest','night'].includes(cfg.theme)?cfg.theme:'paper';
  document.documentElement.dataset.font=cfg.fontStyle||'default';
  if(cfg.customColors){const accent=roomColor(cfg.accentColor),bg=roomColor(cfg.pageColor);const rgb=accent.match(/[0-9a-f]{2}/ig).map(x=>parseInt(x,16));const l=(rgb[0]*299+rgb[1]*587+rgb[2]*114)/1000;document.documentElement.style.setProperty('--accent',accent);document.documentElement.style.setProperty('--accentText',l>155?'#151515':'#fff');document.documentElement.style.setProperty('--bg',bg);}
  initCounter();initProfileAndSurfing();initBgm();updateMenus();
  const bgmNote=$('#bgm-note');if(bgmNote)bgmNote.textContent='재생 버튼으로 배경 음악을 들을 수 있습니다.';
  if(demo){admin=true;const banner=$('#mode-banner');banner.hidden=false;banner.textContent='템플릿 미리보기 · 브라우저에만 저장 · Supabase 미연결';}
  else loadOwnerProfile();
  await render();
}
init().catch(bad);
