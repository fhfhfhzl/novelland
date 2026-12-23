# Miette — Little pieces of life.

개인 공간을 만들고 일상, 소설, 음악, 사진, 영상을 기록하는 경량 HTML/CSS/Vanilla JS 사이트. 기존 Novel Land 저장소와 Supabase 데이터베이스를 유지한다.

## 이용
- 홈: 대칭 클래식 → 비대칭 매거진 → 갤러리.
- 공간 탐색: 공개 프로필을 방문해 사용자별 글, 소설, 이미지, 영상, 방명록을 열람.
- 내 작업실: 이메일 회원가입·로그인, 공간 개설, 작품 및 회차 작성, 게시판 글 작성·이미지 업로드, 프로필 테마·음악 주소 설정.
- 영상: YouTube 또는 HTTPS MP4/WebM/Ogg 링크를 붙여 넣는다. 재생 버튼을 누를 때만 로드한다.
- 방명록: 로그인 없이 닉네임(선택) 및 한 줄 메시지를 기록. 공간 주인/관리자 삭제 가능. 분당 12건 및 중복 제한.
- 댓글: 로그인 회원만 공개 소설 회차와 공개 게시물에 작성 가능. 자신의 댓글 수정 및 삭제, 글 주인/관리자 삭제.
- 게시글은 공개 또는 비공개로 저장. 기존 비공개 사진은 private Storage의 서명 URL 사용.
- 음악: 기존 사이트 설정의 BGM을 하단 플레이어에서 재생. 개인 공간별 오디오 URL 연결 가능.

## 연결 및 배포
GitHub Pages의 기존 주소를 유지한다. config.js의 공개용 Supabase 연결값은 유지하고, 새 DB 구조는 `miette-migration.sql`로 확장했다. 이미 연결된 프로젝트에 적용됨. 기존 `schema.sql`은 예전 신규 프로젝트용 기록이며 다시 실행하지 않는다.

Google 로그인 버튼은 Supabase OAuth를 호출한다. Google Cloud에서 OAuth 클라이언트를 만들고 Supabase Authentication > Sign In / Providers > Google에 Client ID·Secret을 등록한 뒤 GitHub Pages URL을 허용해야 동작한다. 비밀 값은 공개 저장소에 넣지 않는다.
https://supabase.com/docs/guides/auth/social-sign-in/auth-google

사용자가 개설하는 공간은 공개 프로필이며 콘텐츠 공개·비공개는 게시물/작품 단위로 설정한다. 기존 승인 대기·중지 계정은 상태를 유지한다. 기존 소설, 회차, 게시판 및 음악 설정은 삭제하지 않는다.

## 개발
`python -m http.server 8000`으로 루트에서 실행한다. 외부 SDK만 버전 고정 CDN에서 로드하며 별도의 빌드 과정은 없다. 영상 직접 파일 업로드는 초기 버전에서 제외. 익명 방명록은 DB 중복 및 속도 제한을 적용했으나 공개 유저가 많아지면 CAPTCHA 및 신고/모더레이션을 추가할 필요가 있다.
