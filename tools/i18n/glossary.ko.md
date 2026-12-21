# Song Editor glossary: Korean (ko)

Extends the game's Korean glossary (`tools/localization/glossary.ko.md` in the game repo), which wins on any conflict:
formal polite register (instructions -하세요, statements -합니다 / -됩니다, offers -하시겠습니까?, questions about the
user's setup -나요?), never 당신 ("your" = 내 or left out), buttons as short nouns ("곡 저장", "트랙 추가"), button
names inside a sentence in ‘…’, song data in “…”, stem / note / section names in Latin, Latin punctuation only. No
particle that depends on the last sound right after a `{placeholder}` (을/를, 이/가, 은/는, 와/과, 으로/로): use
의 / 에 / 에서 / 도 / 만 / 까지 / 부터, put a noun after it ("“{track}” 트랙을", "{file} 파일을", "‘{action}’ 기능을"), or end
with a colon ("합친 트랙 위에서 연주할 파트: {parts}."). Counters attach to the number ("트랙 {count}개", "{count}마디").
Plurals (vue-i18n): one form, no `|`. First pass 2026-11-20 (AI); a native-speaker review is still wanted.

| English | Korean | Note |
|---|---|---|
| Part (playable part from tabs) | 파트 | as in the game; "파트 가져오기", "파트 편집" |
| Audio track | 오디오 트랙; short: 트랙 | "오디오 트랙 추가"; lane button "트랙 추가" |
| Song (being edited) / project | 곡 / 프로젝트 | 프로젝트 only in technical errors |
| Sync / sync point | 싱크 / 싱크 포인트 | buttons "싱크 추가", "싱크 지우기 ({count})"; "Sync first" = 먼저 싱크 맞추기 |
| Lane (row of the track view) | 레인 | "왼쪽 레인에서" |
| Section caption PARTS / AUDIO / LYRICS / LIGHTS | 파트 / 오디오 / 가사 / 조명 | no capitals in Hangul: quoted as ‘파트’ 영역 when a sentence names it |
| Stems / split into stems | 스템 / 스템으로 분리 | stem names stay English (Drums, Bass, Vocals, Guitar, Piano, Other) |
| Stem separation / stem engine | 스템 분리 / 스템 분리 엔진 | "the track splitter" = 트랙 분리 엔진 |
| Split (audio into tracks: stems, guitars, by notes) | 분리 | "파트별로 기타 분리", "노트 기준 분리", "다시 분리" |
| Split (a light / preset block at the playhead) | 분할 | "재생 위치에서 분할 (S)" |
| Merge tracks | 트랙 합치기 | "트랙 {count}개 합치기" |
| Full mix | 전체 믹스 | |
| Checklist / step | 체크리스트 / 단계 | "곡 체크리스트", "필수 단계 {count} 완료", optional = 선택 |
| Stage lights / lights | 무대 조명 / 조명 | lanes and blocks: 조명 레인, 조명 블록; light cue = 조명 큐 |
| Primary / Secondary / Accent (light channels) | 메인 / 서브 / 악센트 | |
| Light behaviours Steady / Pulse / On the beat / Follows a track / Off | 고정 / 펄스 / 박자에 맞춰 / 트랙 따라가기 / 꺼짐 | fade at 0 "cut" = 즉시 |
| Song colours | 곡 색상 | |
| Sheet / score / notation | 악보 | never 점수 (that is a game result); score file = 악보 파일; "Notes file" step = 악보 파일 |
| Note (of a part) | 노트 | as in the game |
| Bar / bar grid | 마디 / 마디 그리드 | "마디 {bar}", "마디 {from}–{to}", "{count}마디" |
| Beat | 박 | "매 박", "1박과 3박", "마디의 첫 박", "이동 (박)" |
| Metronome / click | 메트로놈 / 클릭 | volume chip CLICK = 클릭 |
| Play (transport, playback) | 재생 | "재생 (Space)", "재생 / 일시 정지"; playing an instrument stays 연주 |
| Playhead / cursor | 재생 위치 / 커서 | |
| Import / export | 가져오기 / 내보내기 | "PSARC 가져오기", "Songsterr 가져오기" |
| Preview (clip in the song list, part preview, listen) | 미리 듣기 | "커버와 미리 듣기", "미리 듣기 만들기" |
| Cover | 커버 | "커버 이미지", "커버 찾기" |
| Tuning / tuning preset / Custom | 튜닝 / 튜닝 프리셋 / 사용자 지정 | "String {n}" = {n}번 줄 |
| A4 of the recording | 녹음의 A4 | retune = 튜닝 변경 (game) |
| Capo | 카포 | |
| Preset / factory preset / bypass | 프리셋 / 기본 제공 프리셋 / 바이패스 | Rocksmith "tones" = 톤; "Copy as Text" = ‘텍스트로 복사’ (game) |
| Effect / effect chain | 이펙트 / 이펙트 체인 | |
| Sound (preset list label) | 사운드 | |
| Shift (move by beats / seconds) / offset | 이동 / 오프셋 | "트랙 이동", "레벨 오프셋" |
| Trim the end | 끝 자르기 | "자르기" |
| Fade in / fade out | 페이드인 / 페이드아웃 | |
| Lyrics / lyrics track / line / syllable | 가사 / 가사 트랙 / 줄 / 음절 | vocal audio = 보컬 오디오 |
| Loudness / loudness curve | 라우드니스 / 라우드니스 곡선 | avg = 평균; LUFS stays |
| Timestamp (preset switch time) | 시점 | "켜지는 시점 (초)" |
| Hands / right / left / no hand | 손 / 오른손 / 왼손 / 없음 (손 지정 없음) | "Split by pitch" = 음높이로 나누기; middle C = 가운데 C |
| Guitar techniques | as the game: 벤딩, 하모닉스, 팜 뮤트, 트레몰로 피킹, 슬라이드, 비브라토, 해머링 온 / 풀링 오프, 태핑, 슬랩 / 팝, 렛 링, 데드 노트 | grace note = 꾸밈음; dynamics marks = 셈여림표 |
| Song info / artist / credits | 곡 정보 / 아티스트 / 크레딧 | in a sentence: ‘곡 정보’ |
| Draft | 초안 | "초안 저장" |
| Light / Full edition | Light 버전 / Full 버전 | edition names stay Latin; "데스크톱 (Full) 앱" |
| Installer | 설치 프로그램 | updater |
| Editor (in prose) | 에디터 | product names Louditude Song Editor, Song Editor stay Latin |
| Untitled song | 제목 없는 곡 | |
| Other (Songsterr track kind) | 그 외 | never 기타 (= guitar) |
| Backing track / isolated part / playthrough (YouTube clip kinds) | 반주 트랙 / 단독 파트 / 연주 영상 | |
| Remove (a file from a list) | 빼기 | as the game; delete = 삭제 |
| Durations | 약 {minutes}분 / 약 {hours}시간 / 1분 미만 | seconds: {value}초 |
| Percent | {value}% / {value} % | as the source writes it |
| Play a Song (game mode, in the hands help) | ‘곡 연주’ | the game's Korean menu name, not the English one |
