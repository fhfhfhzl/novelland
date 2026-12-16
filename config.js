// 사이트의 이름, 필명, 소개 문구를 여기에서 바꾸세요.
// Publishable key는 웹 공개용입니다. 비밀 키와 비밀번호는 절대 저장하지 마세요.
window.NOVEL_CONFIG = {
  siteName: "레이나의 미니홈피 아카이브",
  tagline: "소설·습작·기록이 머무는 개인 작업실",
  authorName: "레이나",
  ownerProfileId: "1412d9f5-2ff3-47aa-b85a-f87847ecc35b",
  theme: "paper", // paper | forest | night
  demoMode: false, // true일 때만 로컬 미리보기 (실제 발행되지 않음)
  supabaseUrl: "https://hqcmlwpupchvawccddaz.supabase.co",
  supabaseKey: "sb_publishable_J0a7DvthWr-ogasUGog4sA_8QKc7Qao",

  // 미니홈피 커스텀 설정
  todayMoods: ["설렘", "집중", "새벽감성", "몽글", "뚝딱"],
  defaultMood: "집중",
  bioText: "조용히 이야기를 쌓아두는 개인 소설 아카이브입니다.",
  miniroomImage: "", // 예: "./assets/miniroom.png" 또는 "https://..." (비워두면 기본 미니룸 씬 표시)
  miniroomCaption: "오늘도 한 챕터씩 차곡차곡 쌓는 중",
  surfingLinks: [
    { label: "전체 소설 보기", url: "#/" },
    { label: "작가 작업실", url: "#/admin" }
  ],
  // 각 곡에 재생 가능한 오디오 URL(mp3, ogg, wav 등)을 넣어주세요.
  bgmTracks: [
    { title: "새벽 책상 위의 조용한 공기", artist: "Archive BGM 01", url: "" },
    { title: "비가 내린 뒤의 산책길", artist: "Archive BGM 02", url: "" }
  ]
};
