const cfg = window.NOVEL_CONFIG || {};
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
  const tracks = Array.isArray(cfg.bgmTracks) ? cfg.bgmTracks : [];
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
    toggleBtn.disabled = true;
    prevBtn.disabled = true;
    nextBtn.disabled = true;
    return;
  }
  let idx = Math.min(Number(readCyPrefs().bgmIndex) || 0, tracks.length - 1);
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
    if (!safeUrl) { toast('config.js의 bgmTracks에 오디오 URL을 먼저 넣어주세요.'); return; }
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

function updateActiveTab(isAdmin) {
  document.querySelectorAll('.cy-tab').forEach(el => {
    const active = (el.dataset.tab === 'admin') === isAdmin;
    el.classList.toggle('active', active);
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

function miniroomSection(works) {
  const roomImg = urlSafe(cfg.miniroomImage);
  const caption = cfg.miniroomCaption || (cfg.tagline || '이야기가 머무는 미니룸');
  const latestWork = works[0];
  return '<section class="cy-miniroom" aria-label="미니룸"><div class="cy-miniroom-bar"><span>Miniroom</span><span class="meta">'+esc(caption)+'</span></div><div class="cy-miniroom-stage">'+(roomImg?'<img src="'+esc(roomImg)+'" alt="미니룸 장면" loading="lazy">':'<div class="cy-room-floor"><div class="cy-room-prop">✦ '+esc(cfg.siteName||'작가의 아카이브')+'</div><p class="meta">'+(latestWork?'최근 연재: '+esc(latestWork.title):'새 이야기를 기다리는 책상')+'</p></div>')+'</div></section>';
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
  return '<div class="admin-top"><h1>작가 공간</h1>'+(demo?'<span class="badge">로컬 미리보기</span>':'<button id="logout" class="secondary small">로그아웃</button>')+'</div>'+(demo?'<p class="notice">현재 작업은 이 브라우저에만 저장됩니다. 실제 연재는 config.js의 demoMode를 false로 설정하세요.</p>':'<div class="actions"><a class="button secondary" href="#/admin/profile">내 프로필</a>'+(siteAdmin?'<a class="button secondary" href="#/admin/members">회원 관리</a>':'')+'</div>')+'<div class="section-head"><h2>'+(siteAdmin&&!demo?'전체 작품 관리':'내 작품')+'</h2><a class="button" href="#/admin/work/new">새 작품</a></div>'+(works.length?'<div class="admin-list">'+works.map(w=>'<div class="admin-row"><div><h3>'+esc(w.title)+'</h3><span class="badge">'+esc(statuses[w.visibility])+'</span> <span class="meta">'+esc(statuses[w.serial_status])+' · '+date(w.updated_at)+'</span></div><div class="inline-controls"><a class="button secondary small" href="#/admin/work/'+esc(w.id)+'">작품 설정</a><a class="button small" href="#/admin/chapters/'+esc(w.id)+'">회차 관리</a></div></div>').join('')+'</div>':empty('새 작품을 등록해 연재를 시작하세요.'));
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
    else if(seg[0]==='work'&&seg[1])html=await workPage(seg[1]);
    else if(seg[0]==='read'&&seg[1]&&seg[2]){html=await readPage(seg[1],seg[2]);bind=bindReader}
    else if(isAdmin&&!seg[1]){html=await adminPage();bind=bindLogout;}
    else if(isAdmin&&seg[1]==='members'){html=await membersPage();bind=bindMembers;}
    else if(isAdmin&&seg[1]==='profile'){html=await profilePage();bind=bindProfile;}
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
async function init(){
  const name=cfg.siteName||'Novel Land';
  $('#brand-name').textContent=name;$('#footer-name').textContent=name;$('#year').textContent=new Date().getFullYear();document.documentElement.dataset.theme=cfg.theme||'paper';
  initCounter();
  initProfileAndSurfing();
  initBgm();
  if(demo){admin=true;const banner=$('#mode-banner');banner.hidden=false;banner.textContent='템플릿 미리보기 · 브라우저에만 저장 · Supabase 미연결';}
  else {
    if(!cfg.supabaseUrl||!cfg.supabaseKey)throw Error('config.js에 Supabase URL과 공개 키를 모두 입력하세요.');
    const {createClient}=await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm');
    db=createClient(cfg.supabaseUrl,cfg.supabaseKey);
    loadOwnerProfile();
  }
  await render();
}
init().catch(bad);
